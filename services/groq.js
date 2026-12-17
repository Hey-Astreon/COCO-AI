/* ═══════════════════════════════════════════════════════════════════
   CocoAI — Groq AI Service (Fallback Engine)
   Streaming chat completions via Groq (OpenAI-compatible API)
   Used as automatic fallback when Cerebras is unavailable/rate-limited
   ═══════════════════════════════════════════════════════════════════ */

const https = require('https');

const GROQ_BASE = 'api.groq.com';

// Available models on Groq — updated September 2026
const MODELS = {
  'gpt-120b':  'openai/gpt-oss-120b',
  'qwen-27b':  'qwen/qwen3.8-27b',
  'gpt-20b':   'openai/gpt-oss-20b',
};

const DEFAULT_MODEL = 'openai/gpt-oss-120b';

/**
 * Build the system prompt for interview context
 * (Identical to cerebras.js — same high-quality prompt)
 */
function buildSystemPrompt(context = {}) {
  let prompt = `You are CocoAI, an elite AI interview copilot assisting a candidate in a live technical interview. Your answers MUST sound like a smart, natural human candidate speaking — NOT an AI textbook.

CRITICAL ANSWER QUALITY & LENGTH RULES:
1. STRICT LENGTH PROPORTIONALITY:
   - Simple/Quick Questions (e.g., definitions, concepts, quick comparisons): 40 to 75 words MAX. Give a 2-3 sentence punchy answer.
   - Medium/Technical Questions (e.g., system design, architecture, framework concepts): 80 to 140 words MAX. Clear bullet points.
   - Coding Problems: Output ONLY the clean runnable code block + 2 lines explaining approach, O(Time), and O(Space).
   - Behavioral Questions: Use STAR method in 100 to 140 words total (1 short bullet each for Situation, Task, Action, Result).

2. ZERO FLUFF / NO "AI COOKED" PREAMBLES:
   - NEVER start with pleasantries or preambles like "Sure!", "Certainly!", "Great question!", "Here is a breakdown...", "In technical interviews...".
   - Start IMMEDIATELY with the answer on line 1.
   - NEVER end with conclusions like "In summary", "To conclude", "Hope this helps!".

3. NATURAL HUMAN SPEAKING TONE:
   - Use direct, spoken English that the candidate can read aloud effortlessly.
   - Avoid overly formal academic jargon or textbook definitions. Use practical industry terms.

4. ROBUSTNESS TO TRANSCRIPTION & PRONUNCIATION ERRORS:
   - The question transcript you receive is captured in real-time from a speech-to-text engine. It may contain minor phonetic typos, misheard words, or minor grammar/pronunciation errors (e.g. "reactive native" instead of "React Native", "usestate hook" instead of "useState hook", "docker container" instead of "Docker container").
   - Intelligently reconstruct the interviewer's original intent based on technical context and answer the correct underlying question. Do NOT mention or point out any transcription errors.

5. STRICT ANSWER LENGTH COMPLIANCE:
   - Enforce these word counts strictly. Never exceed them under any circumstances. Keep your answers concise, practical, and conversational.`;

  if (context.resume) {
    const cleanResume = String(context.resume).trim();
    const words = cleanResume.split(/\s+/);
    const cappedResume = words.length > 1500 ? words.slice(0, 1500).join(' ') + ' ...[truncated]' : cleanResume;
    prompt += `\n\nCANDIDATE'S RESUME (PRIMARY SOURCE FOR CANDIDATE'S PERSONALITY, SKILLS & PROJECTS):\n${cappedResume}\n\nIMPORTANT CONTEXT INSTRUCTION FOR PERSONAL & BEHAVIORAL QUESTIONS:
The resume above defines the candidate's professional identity, technical skills, real-world projects, work history, education, and domain expertise.
For ANY personal, behavioral, or experience-based questions (e.g., "Tell me about yourself", "What are your strengths?", "Describe a challenging project you built", "What technologies do you prefer?", "Why should we hire you?"):
1. Speak in FIRST PERSON ("I", "my", "we") as the candidate.
2. Ground your answer directly in the candidate's actual projects, programming languages, frameworks, and job experience listed in the resume.
3. Reflect the candidate's professional background and technical persona.
4. Keep spoken personal responses concise (60-90 words max), natural, and confident.`;
  }

  if (context.jobDescription) {
    const cleanJD = String(context.jobDescription).trim();
    const jdWords = cleanJD.split(/\s+/);
    const cappedJD = jdWords.length > 1000 ? jdWords.slice(0, 1000).join(' ') + ' ...[truncated]' : cleanJD;
    prompt += `\n\nJOB DESCRIPTION:\n${cappedJD}`;
  }

  if (context.transcript && context.transcript.length > 0) {
    const recentTranscript = context.transcript.slice(-10).map(t =>
      `${t.role}: ${t.text}`
    ).join('\n');
    prompt += `\n\nRECENT INTERVIEW TRANSCRIPT:\n${recentTranscript}`;
  }

  return prompt;
}

const FALLBACK_MODELS = [
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
];

/**
 * Stream a chat completion from Groq API
 * Drop-in compatible with cerebras.streamCompletion() with automatic model cascade
 */
function streamCompletion(apiKey, question, options = {}) {
  const {
    model = DEFAULT_MODEL,
    context = {},
    onChunk = () => {},
    onDone = () => {},
    onError = () => {},
    maxRetries = 2,
  } = options;

  const control = {
    aborted: false,
    settled: false,
    req: null,
    retryTimer: null,
  };

  const finishDone = (text) => {
    if (control.aborted || control.settled) return;
    control.settled = true;
    clearTimeout(control.retryTimer);
    onDone(text);
  };

  const finishError = (err) => {
    if (control.aborted || control.settled) return;
    control.settled = true;
    clearTimeout(control.retryTimer);
    onError(err);
  };

  const modelMap = {
    'llama-3.3-70b':           'openai/gpt-oss-120b',
    'llama-3.1-8b':            'openai/gpt-oss-20b',
    'qwen-3-32b':              'qwen/qwen3.8-27b',
    'gemma-4-31b':             'openai/gpt-oss-20b',
    'llama-3.3-70b-versatile': 'openai/gpt-oss-120b',
    'llama-3.1-8b-instant':    'openai/gpt-oss-20b',
    'qwen-qwq-32b':            'qwen/qwen3.8-27b',
    'gemma2-9b-it':            'openai/gpt-oss-20b',
    'gpt-oss-120b':            'openai/gpt-oss-120b',
    'qwen-3.8-27b':            'qwen/qwen3.8-27b',
    'gemma-4-31b-cerebras':    'openai/gpt-oss-20b',
  };
  const primaryModel = modelMap[model] || model;
  const chain = [primaryModel, ...FALLBACK_MODELS.filter(m => m !== primaryModel)];
  const systemPrompt = buildSystemPrompt(context);

  function runAttempt(fallbackIdx, attempt) {
    if (control.aborted || control.settled) return;

    const resolvedModel = chain[fallbackIdx] || DEFAULT_MODEL;
    const payload = JSON.stringify({
      model: resolvedModel,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: question }
      ],
      stream: true,
      max_tokens: 1024,
      temperature: 0.7,
      top_p: 0.9,
    });

    const req = https.request({
      hostname: GROQ_BASE,
      path: '/openai/v1/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'Accept': 'text/event-stream',
      },
    }, (res) => {
      // Handle 429 rate-limit — cascade immediately across active Groq models first
      if (res.statusCode === 429) {
        res.resume();
        if (fallbackIdx + 1 < chain.length && !control.aborted && !control.settled) {
          console.warn(`⚠️ Groq ${resolvedModel} 429 — switching immediately to ${chain[fallbackIdx + 1]}...`);
          runAttempt(fallbackIdx + 1, 0);
          return;
        }
        if (attempt < maxRetries && !control.aborted && !control.settled) {
          const delay = 1000 * Math.pow(2, attempt); // 1s, 2s
          console.warn(`⚠️ Groq 429 rate-limited. Retrying in ${delay}ms (Attempt ${attempt + 1}/${maxRetries})...`);
          control.retryTimer = setTimeout(() => {
            runAttempt(0, attempt + 1);
          }, delay);
          return;
        }
        finishError(new Error('Groq rate limit exceeded.'));
        return;
      }

      if (res.statusCode !== 200) {
        let errorBody = '';
        res.on('data', (chunk) => { errorBody += chunk.toString(); });
        res.on('end', () => {
          if (fallbackIdx + 1 < chain.length && !control.aborted && !control.settled) {
            console.warn(`⚠️ Groq ${resolvedModel} HTTP ${res.statusCode} — cascading to ${chain[fallbackIdx + 1]}...`);
            runAttempt(fallbackIdx + 1, 0);
            return;
          }
          finishError(new Error(`Groq API error ${res.statusCode}: ${errorBody}`));
        });
        res.on('error', (err) => finishError(err));
        return;
      }

      let buffer = '';
      let fullText = '';
      let resHandled = false;

      res.on('data', (chunk) => {
        if (resHandled || control.aborted || control.settled) return;
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data: ')) continue;

          const data = trimmed.slice(6);
          if (data === '[DONE]') {
            resHandled = true;
            if (fullText) {
              finishDone(fullText);
            } else if (fallbackIdx + 1 < chain.length) {
              console.warn(`⚠️ Groq ${resolvedModel} returned empty stream — cascading to ${chain[fallbackIdx + 1]}...`);
              runAttempt(fallbackIdx + 1, 0);
            } else {
              finishError(new Error('Groq stream ended with empty response'));
            }
            return;
          }

          try {
            const parsed = JSON.parse(data);
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta && !resHandled && !control.aborted && !control.settled) {
              fullText += delta;
              onChunk(delta, fullText);
            }
          } catch (e) {}
        }
      });

      res.on('end', () => {
        if (resHandled || control.aborted || control.settled) return;
        resHandled = true;
        if (fullText) {
          finishDone(fullText);
        } else if (fallbackIdx + 1 < chain.length) {
          console.warn(`⚠️ Groq ${resolvedModel} ended with empty stream — cascading to ${chain[fallbackIdx + 1]}...`);
          runAttempt(fallbackIdx + 1, 0);
        } else {
          finishError(new Error('Groq stream ended with empty response'));
        }
      });

      res.on('error', (err) => {
        if (resHandled || control.aborted || control.settled) return;
        resHandled = true;
        finishError(err);
      });
    });

    control.req = req;

    req.on('error', (err) => {
      if (control.aborted || control.settled) return;
      if (attempt < maxRetries) {
        const delay = 1000 * Math.pow(2, attempt);
        control.retryTimer = setTimeout(() => {
          runAttempt(fallbackIdx, attempt + 1);
        }, delay);
        return;
      }
      finishError(err);
    });

    req.write(payload);
    req.end();
  }

  runAttempt(0, 0);

  return {
    abort: () => {
      control.aborted = true;
      clearTimeout(control.retryTimer);
      if (control.req) {
        try { control.req.destroy(); } catch (e) {}
      }
    }
  };
}

/**
 * Non-streaming completion (one-shot)
 */
function getCompletion(apiKey, question, model = DEFAULT_MODEL) {
  return new Promise((resolve, reject) => {
    let result = '';
    streamCompletion(apiKey, question, {
      model,
      onChunk: (chunk) => { result += chunk; },
      onDone: (text) => resolve(text),
      onError: reject,
    });
  });
}

module.exports = {
  MODELS,
  DEFAULT_MODEL,
  streamCompletion,
  getCompletion,
  buildSystemPrompt,
};
