/* ═══════════════════════════════════════════════════════════════════
   CocoAI — Gemini Text Streaming Service (3rd-Tier AI Failover)
   Streams text completions via Google Gemini REST SSE when Cerebras
   and Groq are unavailable or rate-limited.
   ═══════════════════════════════════════════════════════════════════ */

const https = require('https');
const { buildSystemPrompt } = require('./groq');

const GEMINI_TEXT_MODELS = [
  'gemini-2.5-flash',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
];

/**
 * Stream a text completion from Gemini API with automatic model fallback.
 * Matches the { abort() } contract of cerebras.js and groq.js.
 */
function streamCompletion(apiKey, question, options = {}) {
  const {
    context = {},
    onChunk = () => {},
    onDone = () => {},
    onError = () => {},
  } = options;

  const control = {
    aborted: false,
    settled: false,
    req: null,
  };

  const finishDone = (text) => {
    if (control.aborted || control.settled) return;
    control.settled = true;
    onDone(text);
  };

  const finishError = (err) => {
    if (control.aborted || control.settled) return;
    control.settled = true;
    onError(err);
  };

  const systemPrompt = buildSystemPrompt(context);
  const payload = JSON.stringify({
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      { role: 'user', parts: [{ text: question }] },
    ],
    generationConfig: {
      temperature: 0.5,
      maxOutputTokens: 1024,
    },
  });

  function runAttempt(modelIdx) {
    if (control.aborted || control.settled) return;
    if (modelIdx >= GEMINI_TEXT_MODELS.length) {
      finishError(new Error('All Gemini text fallback models failed.'));
      return;
    }

    const model = GEMINI_TEXT_MODELS[modelIdx];
    const req = https.request({
      hostname: 'generativelanguage.googleapis.com',
      path: `/v1beta/models/${model}:streamGenerateContent?alt=sse`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream',
        'x-goog-api-key': apiKey,
      },
    }, (res) => {
      if (res.statusCode !== 200) {
        let errBody = '';
        res.on('data', (c) => { errBody += c.toString(); });
        res.on('end', () => {
          console.warn(`⚠️ Gemini text ${model} HTTP ${res.statusCode} — trying next model...`);
          if (modelIdx + 1 < GEMINI_TEXT_MODELS.length) {
            runAttempt(modelIdx + 1);
          } else {
            finishError(new Error(`Gemini text error ${res.statusCode}: ${errBody.slice(0, 200)}`));
          }
        });
        res.on('error', (err) => finishError(err));
        return;
      }

      let buffer = '';
      let fullText = '';

      const processLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data: ')) return;
        const raw = trimmed.slice(6);
        try {
          const parsed = JSON.parse(raw);
          const parts = Array.isArray(parsed.candidates?.[0]?.content?.parts)
            ? parsed.candidates[0].content.parts
            : [];
          const textDelta = parts
            .filter((p) => p && !p.thought && typeof p.text === 'string' && p.text.length > 0)
            .map((p) => p.text)
            .join('');
          if (textDelta && !control.aborted && !control.settled) {
            fullText += textDelta;
            onChunk(textDelta, fullText);
          }
        } catch (_) {}
      };

      res.on('data', (chunk) => {
        if (control.aborted || control.settled) return;
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) processLine(line);
      });

      res.on('end', () => {
        if (control.aborted || control.settled) return;
        if (buffer.trim()) processLine(buffer);
        if (fullText) {
          finishDone(fullText);
        } else if (modelIdx + 1 < GEMINI_TEXT_MODELS.length) {
          runAttempt(modelIdx + 1);
        } else {
          finishError(new Error('Gemini text stream ended with empty response'));
        }
      });

      res.on('error', (err) => {
        if (fullText) {
          finishDone(fullText);
        } else if (modelIdx + 1 < GEMINI_TEXT_MODELS.length) {
          runAttempt(modelIdx + 1);
        } else {
          finishError(err);
        }
      });
    });

    control.req = req;
    req.setTimeout(12000, () => {
      if (!control.aborted && !control.settled) {
        req.destroy(new Error(`Gemini text ${model} timeout (>12s)`));
      }
    });

    req.on('error', (err) => {
      if (control.aborted || control.settled) return;
      if (modelIdx + 1 < GEMINI_TEXT_MODELS.length) {
        runAttempt(modelIdx + 1);
      } else {
        finishError(err);
      }
    });

    req.write(payload);
    req.end();
  }

  runAttempt(0);

  return {
    abort: () => {
      control.aborted = true;
      if (control.req) {
        try { control.req.destroy(); } catch (_) {}
      }
    },
  };
}

module.exports = {
  streamCompletion,
  GEMINI_TEXT_MODELS,
};
