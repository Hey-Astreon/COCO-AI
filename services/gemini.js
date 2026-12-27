/* ═══════════════════════════════════════════════════════════════════
   CocoAI — Gemini Vision Service
   Multimodal content generation via Google Gemini API (REST)
   With retry logic, exponential backoff, and model fallback
   ═══════════════════════════════════════════════════════════════════ */

const GeminiService = {
  // Model fallback chain — live-verified active 200 OK vision models (fastest first)
  MODEL_CHAIN: [
    'gemini-2.5-flash',              // Strongest multimodal accuracy (200 OK ~1.17s)
    'gemini-3-flash-preview',        // Fast vision failover (200 OK ~1.16s)
    'gemini-flash-lite-latest',      // Latest lite alias (200 OK ~1.23s)
    'gemini-3.1-flash-lite-preview', // Ultra-fast preview failover (200 OK ~1.60s)
    'gemini-3.1-flash-lite',         // Last-resort vision fallback (slower ~9.8s)
  ],

  MAX_RETRIES: 1,
  BASE_DELAY_MS: 200,
  REQUEST_TIMEOUT_MS: 12000, // 12s timeout so stalled models fail over immediately

  async analyzeImage(apiKey, base64Images, prompt, onChunk, onStatus) {
    if (!prompt) {
      prompt = 'Identify the coding problem, question, or diagram in this screenshot and provide a clear, concise step-by-step solution with code.';
    }
    if (!apiKey) {
      throw new Error('Gemini API key is missing. Set it in the Settings panel (⚙).');
    }

    // Normalize to array
    const imageArray = Array.isArray(base64Images) ? base64Images : [base64Images];

    // Build parts: text prompt first, then all images
    const parts = [{ text: prompt }];
    for (const img of imageArray) {
      const mimeMatch = typeof img === 'string' && img.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,/i);
      const mimeType = mimeMatch
        ? (mimeMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : mimeMatch[1].toLowerCase())
        : 'image/png';
      const cleanBase64 = img.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '');
      parts.push({
        inlineData: {
          mimeType,
          data: cleanBase64
        }
      });
    }

    let lastError = null;

    for (let modelIdx = 0; modelIdx < this.MODEL_CHAIN.length; modelIdx++) {
      const model = this.MODEL_CHAIN[modelIdx];
      const generationConfig = {
        temperature: 0.1,
        maxOutputTokens: 4096
      };
      if (/^gemini-(2\.5|3)/.test(model)) {
        generationConfig.thinkingConfig = { thinkingBudget: 1024 };
      }
      const requestBody = JSON.stringify({
        contents: [{ parts }],
        generationConfig
      });

      for (let attempt = 0; attempt < this.MAX_RETRIES; attempt++) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`;

          if (onStatus && (attempt > 0 || modelIdx > 0)) {
            const msg = attempt > 0
              ? `⏳ Rate limited — retry ${attempt}/${this.MAX_RETRIES} on ${model}...`
              : `🔄 Switching to model: ${model}...`;
            onStatus(msg);
          }

          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), this.REQUEST_TIMEOUT_MS);

          let response;
          try {
            response = await fetch(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey
              },
              body: requestBody,
              signal: controller.signal
            });
          } finally {
            clearTimeout(timeoutId);
          }

          // Rate Limit (429) or Server Busy (503) — switch to next model immediately for zero-lag interview response!
          if (response.status === 429 || response.status === 503) {
            console.warn(`⚠️ Gemini ${model} returned ${response.status} — failing over to next model immediately.`);
            lastError = new Error(`Gemini ${model} ${response.status}`);
            break; // Immediately try next model in MODEL_CHAIN
          }

          // Invalid Model (404/400) or other Error — switch to next model immediately
          if (!response.ok) {
            const errText = await response.text();
            console.warn(`⚠️ Gemini ${model} returned HTTP ${response.status}: ${errText.slice(0, 150)} — switching model...`);
            lastError = new Error(`Gemini ${model} failed (${response.status})`);
            break; // try next model in MODEL_CHAIN
          }

          // ── Success: Stream Chunks with 12s rolling idle watchdog ──
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let fullText = '';
          let streamStarted = false;
          let notifiedThinking = false;
          const STREAM_IDLE_MS = 12000;

          const readWithIdleTimeout = () => {
            let idleTimer;
            const timeoutPromise = new Promise((_, reject) => {
              idleTimer = setTimeout(() => {
                try { reader.cancel(); } catch (_) {}
                reject(new Error(`Gemini ${model} stream idle timeout (>12s without chunks)`));
              }, STREAM_IDLE_MS);
            });
            return Promise.race([reader.read(), timeoutPromise]).finally(() => clearTimeout(idleTimer));
          };

          try {
            while (true) {
              const { done, value } = await readWithIdleTimeout();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });

              const lines = buffer.split('\n');
              buffer = lines.pop(); // Keep partial line in buffer

              for (const line of lines) {
                const cleanLine = line.trim();
                if (!cleanLine) continue;

                if (cleanLine.startsWith('data: ')) {
                  const dataStr = cleanLine.substring(6);
                  try {
                    const json = JSON.parse(dataStr);
                    const parts = Array.isArray(json.candidates?.[0]?.content?.parts)
                      ? json.candidates[0].content.parts
                      : [];
                    if (!streamStarted && !notifiedThinking && parts.some(p => p && p.thought)) {
                      notifiedThinking = true;
                      if (onStatus) onStatus('🧠 Verifying calculation & answer...');
                    }
                    const chunkText = parts
                      .filter(p => p && !p.thought && typeof p.text === 'string' && p.text.length > 0)
                      .map(p => p.text)
                      .join('');
                    if (chunkText) {
                      streamStarted = true;
                      fullText += chunkText;
                      if (onChunk) {
                        onChunk(chunkText);
                      }
                    }
                  } catch (e) {
                    console.warn('[Gemini] Failed to parse SSE JSON chunk:', e);
                  }
                }
              }
            }

            // Flush remaining buffer
            if (buffer.trim().startsWith('data: ')) {
              try {
                const json = JSON.parse(buffer.trim().substring(6));
                const parts = Array.isArray(json.candidates?.[0]?.content?.parts)
                  ? json.candidates[0].content.parts
                  : [];
                const chunkText = parts
                  .filter(p => p && !p.thought && typeof p.text === 'string' && p.text.length > 0)
                  .map(p => p.text)
                  .join('');
                if (chunkText) {
                  fullText += chunkText;
                  if (onChunk) onChunk(chunkText);
                }
              } catch (_) {}
            }

            if (!fullText.trim()) {
              console.warn(`⚠️ Gemini ${model} returned an empty response — trying next model...`);
              lastError = new Error(`Gemini ${model} returned empty response`);
              break;
            }

            console.log(`✨ Gemini analysis streaming succeeded on model: ${model}`);
            return fullText;

          } catch (streamErr) {
            if (streamStarted) {
              console.warn('[Gemini] Stream interrupted mid-generation. Returning partial response.', streamErr);
              return fullText;
            }
            throw streamErr;
          }

        } catch (err) {
          lastError = err;

          // If it's a non-429 API error, don't retry — break to next model
          if (err.message && err.message.includes('Gemini API error') && !err.message.includes('429')) {
            break;
          }

          // If it's a network error, retry
          if (!err.message?.includes('Gemini API error')) {
            const delay = this.BASE_DELAY_MS * Math.pow(2, attempt);
            console.warn(`⚠️ Network error on ${model}. Retrying in ${delay / 1000}s...`, err.message);
            await new Promise(r => setTimeout(r, delay));
          }
        }
      }

      // All retries exhausted for this model — move to next model in chain
      console.warn(`❌ All retries exhausted for model: ${model}. Trying next fallback...`);
    }

    // All models and retries exhausted
    throw new Error(
      lastError?.message ||
      'All Gemini models are rate-limited. Please wait 30-60 seconds and try again, or check your API key quota at https://aistudio.google.com.'
    );
  }
};

// Export for renderer scripts
window.GeminiService = GeminiService;

