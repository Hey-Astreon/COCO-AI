import {
  buildCorsHeaders,
  errorResponse,
  getVerifiedUser,
} from "../_shared/broker.ts";

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES = 4;
const MAX_PROMPT_CHARS = 24000;
const MIN_RESERVE_TOKENS = 512;
const MAX_RESERVE_TOKENS = 8192;

const GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
] as const;

const GEMINI_TEXT_MODELS = [
  "gemini-2.5-flash",
  "gemini-3.1-flash-lite-preview",
  "gemini-3.1-flash-lite",
  "gemini-flash-lite-latest",
] as const;

const CEREBRAS_MODELS = [
  "gpt-oss-120b",
  "qwen-3.8-27b",
] as const;

const GEMINI_VISION_MODELS = [
  "gemini-2.5-flash",
  "gemini-3-flash-preview",
  "gemini-flash-lite-latest",
  "gemini-3.1-flash-lite-preview",
  "gemini-3.1-flash-lite",
] as const;

const NVIDIA_VISION_MODELS = [
  "nvidia/nemotron-3.5-super-vl-120b-a12b",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
] as const;

const ALLOWED_MODELS = new Set<string>([
  ...GROQ_MODELS,
  ...GEMINI_TEXT_MODELS,
  ...CEREBRAS_MODELS,
  ...GEMINI_VISION_MODELS,
  ...NVIDIA_VISION_MODELS,
]);

interface ParsedImage {
  mimeType: string;
  base64Data: string;
}

function parseDataImage(input: unknown): ParsedImage | null {
  if (typeof input !== "string" || !input.trim()) return null;
  const trimmed = input.trim();
  const match = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (match) {
    return {
      mimeType: match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase(),
      base64Data: match[2].replace(/\s+/g, ""),
    };
  }
  if (/^[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return { mimeType: "image/png", base64Data: trimmed };
  }
  return null;
}

function encodeSseEvent(event: string, data: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function consumeOpenAiCompatibleStream(
  res: Response,
  onDelta: (text: string) => void,
  signal: AbortSignal,
): Promise<boolean> {
  if (!res.body) return false;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let emitted = false;

  while (!signal.aborted) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          emitted = true;
          onDelta(delta);
        }
      } catch {
        // Ignore partial non-JSON SSE keepalives
      }
    }
  }
  return emitted;
}

async function consumeGeminiStream(
  res: Response,
  onDelta: (text: string) => void,
  signal: AbortSignal,
): Promise<boolean> {
  if (!res.body) return false;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let emitted = false;

  while (!signal.aborted) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload);
        const parts = parsed?.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (part?.thought) continue;
            if (typeof part?.text === "string" && part.text.length > 0) {
              emitted = true;
              onDelta(part.text);
            }
          }
        }
      } catch {
        // Ignore partial chunks
      }
    }
  }
  return emitted;
}

async function streamOpenAiProvider(
  url: string,
  apiKey: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
  timeoutMs: number,
  onDelta: (text: string) => void,
): Promise<boolean> {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: combined,
  });
  if (!res.ok) return false;
  return await consumeOpenAiCompatibleStream(res, onDelta, signal);
}

async function streamGeminiProvider(
  model: string,
  apiKey: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
  timeoutMs: number,
  onDelta: (text: string) => void,
): Promise<boolean> {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: combined,
  });
  if (!res.ok) return false;
  return await consumeGeminiStream(res, onDelta, signal);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req, "POST, OPTIONS") });
  }
  if (req.method !== "POST") {
    return errorResponse(req, 405, "Method not allowed.", "POST, OPTIONS");
  }

  try {
    const auth = await getVerifiedUser(req, { requireEmailVerified: true });
    if (auth.response || !auth.caller) return auth.response!;

    const declaredLen = Number(req.headers.get("content-length") || 0);
    if (declaredLen > MAX_BODY_BYTES) {
      return errorResponse(req, 413, "Request payload exceeds 8 MB limit.", "POST, OPTIONS");
    }

    const rawText = await req.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
      return errorResponse(req, 413, "Request payload exceeds 8 MB limit.", "POST, OPTIONS");
    }

    let body: {
      mode?: string;
      prompt?: string;
      question?: string;
      systemPrompt?: string;
      model?: string;
      images?: unknown[];
      reservedTokens?: number;
    };
    try {
      body = JSON.parse(rawText);
    } catch {
      return errorResponse(req, 400, "Invalid JSON payload.", "POST, OPTIONS");
    }

    const mode = body.mode === "vision" ? "vision" : "text";
    const prompt = String(body.prompt ?? body.question ?? "").trim();
    const systemPrompt =
      typeof body.systemPrompt === "string" ? body.systemPrompt.slice(0, 12000) : "";

    if (!prompt || prompt.length > MAX_PROMPT_CHARS) {
      return errorResponse(req, 400, "Prompt is required and must be <= 24,000 characters.", "POST, OPTIONS");
    }

    if (body.model && !ALLOWED_MODELS.has(body.model)) {
      return errorResponse(req, 400, "Requested model is not allowed.", "POST, OPTIONS");
    }

    const parsedImages: ParsedImage[] = [];
    if (mode === "vision") {
      if (!Array.isArray(body.images) || body.images.length === 0 || body.images.length > MAX_IMAGES) {
        return errorResponse(req, 400, "Vision requests require 1 to 4 valid images.", "POST, OPTIONS");
      }
      for (const rawImg of body.images) {
        const parsed = parseDataImage(rawImg);
        if (!parsed) {
          return errorResponse(req, 400, "Invalid image encoding.", "POST, OPTIONS");
        }
        parsedImages.push(parsed);
      }
    }

    const defaultReserve = mode === "vision" ? 3072 : 2048;
    const requestedReserve = Number(body.reservedTokens ?? defaultReserve);
    const reservedTokens = Number.isFinite(requestedReserve)
      ? Math.max(MIN_RESERVE_TOKENS, Math.min(MAX_RESERVE_TOKENS, Math.floor(requestedReserve)))
      : defaultReserve;

    const { user, admin } = auth.caller;
    const { data: reserveRows, error: reserveErr } = await admin.rpc("consume_tokens_atomic", {
      p_user_id: user.id,
      p_requested: reservedTokens,
    });
    const reserve = Array.isArray(reserveRows) ? reserveRows[0] : reserveRows;

    if (reserveErr || !reserve?.allowed) {
      if (reserveErr) console.error("[ai-stream] Reserve RPC failed:", reserveErr.message);
      return errorResponse(
        req,
        402,
        "Monthly token limit reached. Please upgrade your plan.",
        "POST, OPTIONS",
      );
    }

    const groqKey = Deno.env.get("GROQ_API_KEY")?.trim();
    const geminiKey = Deno.env.get("GEMINI_API_KEY")?.trim();
    const cerebrasKey = Deno.env.get("CEREBRAS_API_KEY")?.trim();
    const nvidiaKey = Deno.env.get("NVIDIA_API_KEY")?.trim() || Deno.env.get("BUILD_NVIDIA_API_KEY")?.trim();

    const inputTokensEstimate = Math.ceil((prompt.length + systemPrompt.length) / 4);
    const corsHeaders = buildCorsHeaders(req, "POST, OPTIONS");

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let emittedChars = 0;
        let providerUsed = "";
        let finalized = false;

        const safeEnqueue = (chunk: Uint8Array) => {
          try {
            controller.enqueue(chunk);
          } catch {
            // Stream already closed by client disconnect
          }
        };

        const onDelta = (text: string) => {
          emittedChars += text.length;
          safeEnqueue(encodeSseEvent("chunk", { text }));
        };

        try {
          let succeeded = false;

          if (mode === "text") {
            const messages = [
              ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
              { role: "user", content: prompt },
            ];

            if (!succeeded && groqKey) {
              const chain = body.model && GROQ_MODELS.includes(body.model as typeof GROQ_MODELS[number])
                ? [body.model, ...GROQ_MODELS.filter((m) => m !== body.model)]
                : [...GROQ_MODELS];
              for (const m of chain) {
                if (req.signal.aborted || succeeded) break;
                try {
                  succeeded = await streamOpenAiProvider(
                    "https://api.groq.com/openai/v1/chat/completions",
                    groqKey,
                    { model: m, messages, stream: true, temperature: 0.2 },
                    req.signal,
                    15000,
                    onDelta,
                  );
                  if (succeeded) providerUsed = `groq:${m}`;
                } catch (err) {
                  console.warn(`[ai-stream] Groq ${m} failed:`, err);
                }
              }
            }

            if (!succeeded && geminiKey && !req.signal.aborted && emittedChars === 0) {
              const geminiPrompt = systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt;
              for (const m of GEMINI_TEXT_MODELS) {
                if (req.signal.aborted || succeeded) break;
                try {
                  succeeded = await streamGeminiProvider(
                    m,
                    geminiKey,
                    {
                      contents: [{ parts: [{ text: geminiPrompt }] }],
                      generationConfig: { temperature: 0.2 },
                    },
                    req.signal,
                    15000,
                    onDelta,
                  );
                  if (succeeded) providerUsed = `gemini:${m}`;
                } catch (err) {
                  console.warn(`[ai-stream] Gemini text ${m} failed:`, err);
                }
              }
            }

            if (!succeeded && cerebrasKey && !req.signal.aborted && emittedChars === 0) {
              const chain = body.model && CEREBRAS_MODELS.includes(body.model as typeof CEREBRAS_MODELS[number])
                ? [body.model, ...CEREBRAS_MODELS.filter((m) => m !== body.model)]
                : [...CEREBRAS_MODELS];
              for (const m of chain) {
                if (req.signal.aborted || succeeded) break;
                try {
                  succeeded = await streamOpenAiProvider(
                    "https://api.cerebras.ai/v1/chat/completions",
                    cerebrasKey,
                    { model: m, messages, stream: true, temperature: 0.2 },
                    req.signal,
                    12000,
                    onDelta,
                  );
                  if (succeeded) providerUsed = `cerebras:${m}`;
                } catch (err) {
                  console.warn(`[ai-stream] Cerebras ${m} failed:`, err);
                }
              }
            }
          } else {
            if (!succeeded && geminiKey) {
              const parts: Array<Record<string, unknown>> = [{ text: prompt }];
              for (const img of parsedImages) {
                parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64Data } });
              }
              for (const m of GEMINI_VISION_MODELS) {
                if (req.signal.aborted || succeeded) break;
                try {
                  const visionGenConfig: Record<string, unknown> = {
                    temperature: 0.1,
                    maxOutputTokens: 4096,
                  };
                  if (/^gemini-(2\.5|3)/.test(m)) {
                    visionGenConfig.thinkingConfig = { thinkingBudget: 1024 };
                  }
                  succeeded = await streamGeminiProvider(
                    m,
                    geminiKey,
                    {
                      contents: [{ parts }],
                      generationConfig: visionGenConfig,
                    },
                    req.signal,
                    15000,
                    onDelta,
                  );
                  if (succeeded) providerUsed = `gemini:${m}`;
                } catch (err) {
                  console.warn(`[ai-stream] Gemini vision ${m} failed:`, err);
                }
              }
            }

            if (!succeeded && nvidiaKey && !req.signal.aborted && emittedChars === 0) {
              const content: Array<Record<string, unknown>> = [{ type: "text", text: prompt }];
              for (const img of parsedImages) {
                content.push({
                  type: "image_url",
                  image_url: { url: `data:${img.mimeType};base64,${img.base64Data}` },
                });
              }
              for (const m of NVIDIA_VISION_MODELS) {
                if (req.signal.aborted || succeeded) break;
                try {
                  succeeded = await streamOpenAiProvider(
                    "https://integrate.api.nvidia.com/v1/chat/completions",
                    nvidiaKey,
                    {
                      model: m,
                      messages: [{ role: "user", content }],
                      stream: true,
                      temperature: 0.1,
                    },
                    req.signal,
                    18000,
                    onDelta,
                  );
                  if (succeeded) providerUsed = `nvidia:${m}`;
                } catch (err) {
                  console.warn(`[ai-stream] NVIDIA vision ${m} failed:`, err);
                }
              }
            }
          }

          if (succeeded) {
            finalized = true;
            safeEnqueue(encodeSseEvent("done", { provider: providerUsed }));
          } else if (emittedChars > 0 && !req.signal.aborted) {
            safeEnqueue(
              encodeSseEvent("error", { error: "AI stream was interrupted mid-response. Please retry." }),
            );
          } else if (!req.signal.aborted) {
            safeEnqueue(
              encodeSseEvent("error", { error: "All AI providers are temporarily unavailable." }),
            );
          }
        } catch (err) {
          console.error("[ai-stream] Streaming failure:", err);
          if (!req.signal.aborted) {
            safeEnqueue(
              encodeSseEvent("error", { error: "AI streaming interrupted. Please retry." }),
            );
          }
        } finally {
          const usedTokens = finalized
            ? Math.min(reservedTokens, Math.max(1, inputTokensEstimate + Math.ceil(emittedChars / 4)))
            : Math.min(reservedTokens, Math.ceil(emittedChars / 4));
          const refundTokens = Math.max(0, reservedTokens - usedTokens);
          if (refundTokens > 0) {
            try {
              await admin.rpc("refund_tokens_atomic", {
                p_user_id: user.id,
                p_refund: refundTokens,
              });
            } catch (refundErr) {
              console.error("[ai-stream] Refund RPC failed:", refundErr);
            }
          }
          try {
            controller.close();
          } catch {
            // Stream already closed by client abort
          }
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "text/event-stream; charset=utf-8",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    console.error("[ai-stream] Unexpected error:", err);
    return errorResponse(req, 500, "Unable to start AI stream.", "POST, OPTIONS");
  }
});
