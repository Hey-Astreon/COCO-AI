/* Zero-dependency CommonJS client for Coco AI Supabase Token Broker Edge Functions */
'use strict';

const DEFAULT_BROKER_BASE_URL = 'https://csntdpytzqcwceikdfyz.supabase.co/functions/v1';
const DEFAULT_SUPABASE_URL = 'https://csntdpytzqcwceikdfyz.supabase.co';

function trimBaseUrl(url, fallback) {
  return String(url || fallback).trim().replace(/\/+$/, '');
}

function getFetch(fetchImpl) {
  const fn = fetchImpl || globalThis.fetch;
  if (typeof fn !== 'function') {
    throw new Error('Fetch API is unavailable in this runtime.');
  }
  return fn;
}

function createBrokerError(message, status, code) {
  const err = new Error(message);
  err.name = 'BrokerError';
  if (typeof status === 'number') err.status = status;
  if (code) err.code = code;
  return err;
}

function friendlyHttpError(status, serverMessage, fallback) {
  if (status === 401) {
    return createBrokerError(
      serverMessage || 'Session expired or invalid. Please sign in again.',
      401,
      'UNAUTHORIZED',
    );
  }
  if (status === 402) {
    return createBrokerError(
      serverMessage || 'Monthly plan limit reached. Please upgrade to continue.',
      402,
      'QUOTA_EXCEEDED',
    );
  }
  if (status === 403) {
    return createBrokerError(
      serverMessage || 'Please verify your email before using Coco AI.',
      403,
      'FORBIDDEN',
    );
  }
  if (status === 429) {
    return createBrokerError(
      serverMessage || 'Too many requests. Please wait a moment and retry.',
      429,
      'RATE_LIMITED',
    );
  }
  return createBrokerError(serverMessage || fallback || `Request failed (HTTP ${status}).`, status);
}

async function readJsonSafe(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function extractErrorMessage(data) {
  if (!data || typeof data !== 'object') return '';
  if (typeof data.error === 'string' && data.error.trim()) return data.error.trim();
  if (typeof data.error_description === 'string' && data.error_description.trim()) {
    return data.error_description.trim();
  }
  if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
  return '';
}

function requireToken(value, label) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) {
    throw createBrokerError(`Missing ${label}.`, 401, 'MISSING_TOKEN');
  }
  return clean;
}

function buildAbortSignal(signal, timeoutMs) {
  if (!timeoutMs || typeof AbortSignal === 'undefined' || typeof AbortSignal.timeout !== 'function') {
    return signal;
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (signal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([signal, timeoutSignal]);
  }
  return signal || timeoutSignal;
}

/**
 * Exchange a 60s single-use desktop auth code for session tokens + authoritative profile.
 * Wire contract (session-exchange/index.ts):
 *   POST /session-exchange { code }
 *   -> { access_token, refresh_token, user: { id, email, email_verified }, profile }
 */
async function exchangeAuthCode(code, opts = {}) {
  const cleanCode = typeof code === 'string' ? code.trim() : '';
  if (!cleanCode) {
    throw createBrokerError('Sign-in code is required.', 400, 'MISSING_CODE');
  }
  const baseUrl = trimBaseUrl(opts.baseUrl, DEFAULT_BROKER_BASE_URL);
  const fetchFn = getFetch(opts.fetchImpl);
  const res = await fetchFn(`${baseUrl}/session-exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: cleanCode }),
    signal: buildAbortSignal(opts.signal, opts.timeoutMs ?? 15000),
  });
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw friendlyHttpError(res.status, extractErrorMessage(data), 'Invalid or expired sign-in code.');
  }
  if (!data || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') {
    throw createBrokerError('Incomplete sign-in response from server.', 502, 'BAD_RESPONSE');
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    user: data.user ?? null,
    profile: data.profile ?? null,
  };
}

/**
 * Load authoritative account + quota snapshot.
 * Wire contract (me/index.ts):
 *   GET /me (Authorization: Bearer <accessToken>)
 *   -> { user: { id, email, email_verified }, profile }
 */
async function fetchMe(accessToken, opts = {}) {
  const token = requireToken(accessToken, 'access token');
  const baseUrl = trimBaseUrl(opts.baseUrl, DEFAULT_BROKER_BASE_URL);
  const fetchFn = getFetch(opts.fetchImpl);
  const res = await fetchFn(`${baseUrl}/me`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    signal: buildAbortSignal(opts.signal, opts.timeoutMs ?? 15000),
  });
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw friendlyHttpError(res.status, extractErrorMessage(data), 'Unable to load account profile.');
  }
  return {
    user: data?.user ?? null,
    profile: data?.profile ?? null,
  };
}

/**
 * Request a short-lived Deepgram temporary JWT from the broker.
 * Wire contract (deepgram-token/index.ts):
 *   POST /deepgram-token (Authorization: Bearer <accessToken>)
 *   -> { access_token, ttl_seconds, granted_minutes, remaining_minutes, subscription_tier }
 */
async function requestDeepgramToken(accessToken, opts = {}) {
  const token = requireToken(accessToken, 'access token');
  const baseUrl = trimBaseUrl(opts.baseUrl, DEFAULT_BROKER_BASE_URL);
  const fetchFn = getFetch(opts.fetchImpl);
  const res = await fetchFn(`${baseUrl}/deepgram-token`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
    signal: buildAbortSignal(opts.signal, opts.timeoutMs ?? 15000),
  });
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw friendlyHttpError(
      res.status,
      extractErrorMessage(data),
      'Could not start audio transcription session.',
    );
  }
  if (!data || typeof data.access_token !== 'string' || !data.access_token.trim()) {
    throw createBrokerError('Audio service returned an invalid token.', 502, 'BAD_RESPONSE');
  }
  return {
    access_token: data.access_token.trim(),
    ttl_seconds: Number(data.ttl_seconds ?? 0),
    granted_minutes: Number(data.granted_minutes ?? 0),
    remaining_minutes: Number(data.remaining_minutes ?? 0),
    subscription_tier: data.subscription_tier ?? null,
  };
}

/**
 * Refresh a Supabase Auth access token using a refresh_token + public publishable/anon key.
 *   POST ${supabaseUrl}/auth/v1/token?grant_type=refresh_token
 */
async function refreshSessionToken(refreshToken, opts = {}) {
  const cleanRefresh = requireToken(refreshToken, 'refresh token');
  const publishableKey = typeof opts.publishableKey === 'string' ? opts.publishableKey.trim() : '';
  if (!publishableKey) {
    throw createBrokerError('Missing Supabase publishable key.', 500, 'MISSING_PUBLISHABLE_KEY');
  }
  const supabaseUrl = trimBaseUrl(opts.supabaseUrl, DEFAULT_SUPABASE_URL);
  const fetchFn = getFetch(opts.fetchImpl);
  const res = await fetchFn(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      apikey: publishableKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ refresh_token: cleanRefresh }),
    signal: buildAbortSignal(opts.signal, opts.timeoutMs ?? 15000),
  });
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw friendlyHttpError(
      res.status,
      extractErrorMessage(data),
      'Session expired. Please sign in again.',
    );
  }
  if (!data || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') {
    throw createBrokerError('Incomplete session refresh response.', 502, 'BAD_RESPONSE');
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_in: Number(data.expires_in ?? 0),
    expires_at: Number(data.expires_at ?? 0),
    user: data.user ?? null,
  };
}

function dispatchSseBlock(block, callbacks, state) {
  if (!block) return;
  const lines = block.split('\n');
  let eventName = 'message';
  const dataLines = [];

  for (const rawLine of lines) {
    if (!rawLine || rawLine.startsWith(':')) continue;
    if (rawLine.startsWith('event:')) {
      eventName = rawLine.slice(6).trim() || 'message';
    } else if (rawLine.startsWith('data:')) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) return;
  const dataText = dataLines.join('\n').trim();
  if (!dataText) return;

  if (dataText === '[DONE]') {
    state.done = true;
    if (typeof callbacks.onDone === 'function') callbacks.onDone({ provider: state.provider });
    return;
  }

  let parsed = null;
  try {
    parsed = JSON.parse(dataText);
  } catch {
    return;
  }

  if (eventName === 'chunk') {
    if (typeof parsed?.text === 'string' && parsed.text.length > 0) {
      state.emittedChars += parsed.text.length;
      if (typeof callbacks.onChunk === 'function') callbacks.onChunk(parsed.text);
    }
    return;
  }

  if (eventName === 'done') {
    state.done = true;
    state.provider = typeof parsed?.provider === 'string' ? parsed.provider : state.provider;
    if (typeof callbacks.onDone === 'function') callbacks.onDone({ provider: state.provider });
    return;
  }

  if (eventName === 'error') {
    state.errored = true;
    const msg = typeof parsed?.error === 'string' && parsed.error.trim()
      ? parsed.error.trim()
      : 'AI streaming interrupted. Please retry.';
    state.errorMessage = msg;
    if (typeof callbacks.onError === 'function') callbacks.onError(createBrokerError(msg, 502, 'STREAM_ERROR'));
    return;
  }

  if (eventName === 'fallback') {
    if (typeof callbacks.onFallback === 'function') callbacks.onFallback(parsed);
    return;
  }

  // Fallback for unnamed SSE JSON events
  if (typeof parsed?.text === 'string' && parsed.text.length > 0) {
    state.emittedChars += parsed.text.length;
    if (typeof callbacks.onChunk === 'function') callbacks.onChunk(parsed.text);
  } else if (typeof parsed?.error === 'string' && parsed.error.trim()) {
    state.errored = true;
    state.errorMessage = parsed.error.trim();
    if (typeof callbacks.onError === 'function') {
      callbacks.onError(createBrokerError(parsed.error.trim(), 502, 'STREAM_ERROR'));
    }
  }
}

/**
 * Stream text or vision completions through the authenticated broker Edge Function.
 * Wire contract (ai-stream/index.ts):
 *   POST /ai-stream { mode, prompt, systemPrompt?, model?, images?, reservedTokens? }
 *   SSE events:
 *     event: chunk   data: { text }
 *     event: done    data: { provider }
 *     event: error   data: { error }
 */
async function streamBrokerAI({
  accessToken,
  payload,
  onChunk,
  onDone,
  onError,
  onFallback,
  signal,
  baseUrl,
  fetchImpl,
  timeoutMs,
} = {}) {
  const token = requireToken(accessToken, 'access token');
  if (!payload || typeof payload !== 'object') {
    throw createBrokerError('AI request payload is required.', 400, 'INVALID_PAYLOAD');
  }
  const url = `${trimBaseUrl(baseUrl, DEFAULT_BROKER_BASE_URL)}/ai-stream`;
  const fetchFn = getFetch(fetchImpl);
  const reqSignal = buildAbortSignal(signal, timeoutMs);

  let res;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal: reqSignal,
    });
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') {
      return { aborted: true, provider: '', emittedChars: 0 };
    }
    throw err;
  }

  if (!res.ok) {
    const data = await readJsonSafe(res);
    throw friendlyHttpError(
      res.status,
      extractErrorMessage(data),
      'All AI providers are temporarily unavailable.',
    );
  }

  if (!res.body || typeof res.body.getReader !== 'function') {
    const err = createBrokerError('AI stream response body is missing.', 502, 'BAD_RESPONSE');
    if (typeof onError === 'function') onError(err);
    throw err;
  }

  const callbacks = { onChunk, onDone, onError, onFallback };
  const state = { done: false, errored: false, errorMessage: '', provider: '', emittedChars: 0 };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      if (signal?.aborted) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancel error on already-closed stream
        }
        return { aborted: true, provider: state.provider, emittedChars: state.emittedChars };
      }

      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // Normalize CRLF without splitting a lone trailing CR from an incoming LF.
      buffer = buffer.replace(/\r\n/g, '\n').replace(/\r(?!$)/g, '\n');

      let sepIdx;
      while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        dispatchSseBlock(block, callbacks, state);
      }
    }

    buffer += decoder.decode();
    buffer = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (buffer.trim()) {
      for (const block of buffer.split('\n\n')) {
        if (block.trim()) dispatchSseBlock(block, callbacks, state);
      }
    }

    if (!state.done && !state.errored && !signal?.aborted) {
      if (state.emittedChars > 0) {
        state.done = true;
        if (typeof onDone === 'function') onDone({ provider: state.provider });
      } else {
        const err = createBrokerError('AI stream closed without a response. Please retry.', 502, 'EMPTY_STREAM');
        state.errored = true;
        state.errorMessage = err.message;
        if (typeof onError === 'function') onError(err);
      }
    }

    return {
      aborted: Boolean(signal?.aborted),
      done: state.done,
      errored: state.errored,
      errorMessage: state.errorMessage,
      provider: state.provider,
      emittedChars: state.emittedChars,
    };
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') {
      return { aborted: true, provider: state.provider, emittedChars: state.emittedChars };
    }
    const streamErr = err instanceof Error ? err : createBrokerError('AI streaming interrupted.', 502, 'STREAM_ERROR');
    if (!state.errored && typeof onError === 'function') onError(streamErr);
    throw streamErr;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Lock may already be released
    }
  }
}

module.exports = {
  DEFAULT_BROKER_BASE_URL,
  DEFAULT_SUPABASE_URL,
  exchangeAuthCode,
  fetchMe,
  requestDeepgramToken,
  refreshSessionToken,
  streamBrokerAI,
};
