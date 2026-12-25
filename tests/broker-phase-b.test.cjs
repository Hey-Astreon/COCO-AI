'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const readText = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const brokerClient = require(path.join(ROOT, 'services', 'brokerClient.js'));
const { DeepgramService } = require(path.join(ROOT, 'services', 'deepgram.js'));

function makeSseStream(chunks) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

function makeJsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// ─── 1. brokerClient.js behavioral tests ────────────────────────────────────

test('brokerClient.exchangeAuthCode posts { code } and rejects cleanly on 401', async () => {
  const calls = [];
  const res = await brokerClient.exchangeAuthCode('  abc123code  ', {
    baseUrl: 'https://broker.test/functions/v1/',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return makeJsonResponse(200, {
        access_token: 'at_1',
        refresh_token: 'rt_1',
        user: { id: 'u1', email: 'dev@example.com', email_verified: true },
        profile: { subscription_tier: 'free', tokens_remaining: 50000 },
      });
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://broker.test/functions/v1/session-exchange');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { code: 'abc123code' });
  assert.equal(res.access_token, 'at_1');
  assert.equal(res.refresh_token, 'rt_1');

  await assert.rejects(
    () => brokerClient.exchangeAuthCode('badcode', {
      baseUrl: 'https://broker.test/functions/v1',
      fetchImpl: async () => makeJsonResponse(401, { error: 'Invalid or expired sign-in code.' }),
    }),
    (err) => err.status === 401 && /Invalid or expired/i.test(err.message),
  );
});

test('brokerClient.fetchMe sends Bearer header and rejects cleanly on non-2xx', async () => {
  let captured = null;
  const res = await brokerClient.fetchMe('jwt_abc', {
    baseUrl: 'https://broker.test/functions/v1',
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return makeJsonResponse(200, {
        user: { id: 'u1', email: 'dev@example.com', email_verified: true },
        profile: { subscription_tier: 'pro', tokens_remaining: 450000 },
      });
    },
  });

  assert.equal(captured.url, 'https://broker.test/functions/v1/me');
  assert.equal(captured.init.method, 'GET');
  assert.equal(captured.init.headers.Authorization, 'Bearer jwt_abc');
  assert.equal(res.profile.subscription_tier, 'pro');

  await assert.rejects(
    () => brokerClient.fetchMe('jwt_bad', {
      baseUrl: 'https://broker.test/functions/v1',
      fetchImpl: async () => makeJsonResponse(500, { error: 'Server busy' }),
    }),
    (err) => err.status === 500,
  );
});

test('brokerClient.requestDeepgramToken parses exact Edge Function response and surfaces 403', async () => {
  const res = await brokerClient.requestDeepgramToken('jwt_ok', {
    baseUrl: 'https://broker.test/functions/v1',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://broker.test/functions/v1/deepgram-token');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, 'Bearer jwt_ok');
      return makeJsonResponse(200, {
        access_token: 'dg_temp_jwt',
        ttl_seconds: 600,
        granted_minutes: 10,
        remaining_minutes: 20,
        subscription_tier: 'free',
      });
    },
  });

  assert.equal(res.access_token, 'dg_temp_jwt');
  assert.equal(res.ttl_seconds, 600);
  assert.equal(res.remaining_minutes, 20);
  assert.equal(res.subscription_tier, 'free');

  await assert.rejects(
    () => brokerClient.requestDeepgramToken('jwt_unverified', {
      baseUrl: 'https://broker.test/functions/v1',
      fetchImpl: async () => makeJsonResponse(403, { error: 'Please verify your email before using Coco AI.' }),
    }),
    (err) => err.status === 403 && /verify your email/i.test(err.message),
  );
});

test('brokerClient.streamBrokerAI handles CRLF split-chunk SSE events, fallback, error, abort, and HTTP codes', async () => {
  const chunks = [];
  const fallbacks = [];
  const errors = [];
  let doneInfo = null;

  // Split right across \r\n and inside a JSON payload
  const stream = makeSseStream([
    'event: fallback\r\ndata: {"engine":"gemini"}\r',
    '\n\r\nevent: chunk\r\ndata: {"te',
    'xt":"Hello "}\r\n\r\nevent: chunk\r\ndata: {"text":"world"}\r\n\r\n',
    'event: error\r\ndata: {"error":"Transient stall"}\r\n\r\n',
    'event: done\r\ndata: {"provider":"gemini:gemini-2.5-flash"}\r\n\r\n',
  ]);

  const result = await brokerClient.streamBrokerAI({
    accessToken: 'jwt_stream',
    payload: { mode: 'text', prompt: 'Explain closures' },
    baseUrl: 'https://broker.test/functions/v1',
    onChunk: (t) => chunks.push(t),
    onFallback: (f) => fallbacks.push(f),
    onError: (e) => errors.push(e),
    onDone: (d) => { doneInfo = d; },
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://broker.test/functions/v1/ai-stream');
      assert.equal(init.headers.Authorization, 'Bearer jwt_stream');
      assert.equal(init.headers.Accept, 'text/event-stream');
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    },
  });

  assert.deepEqual(fallbacks, [{ engine: 'gemini' }]);
  assert.deepEqual(chunks, ['Hello ', 'world']);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /Transient stall/);
  assert.deepEqual(doneInfo, { provider: 'gemini:gemini-2.5-flash' });
  assert.equal(result.emittedChars, 11);
  assert.equal(result.done, true);

  // AbortSignal passthrough
  const controller = new AbortController();
  let seenSignal = null;
  const abortedResult = await brokerClient.streamBrokerAI({
    accessToken: 'jwt_stream',
    payload: { mode: 'text', prompt: 'Hi' },
    signal: controller.signal,
    baseUrl: 'https://broker.test/functions/v1',
    fetchImpl: async (_url, init) => {
      seenSignal = init.signal;
      controller.abort();
      const err = new Error('Aborted');
      err.name = 'AbortError';
      throw err;
    },
  });
  assert.equal(seenSignal, controller.signal);
  assert.equal(abortedResult.aborted, true);

  // HTTP 401, 402, 403, 429 error mapping
  for (const status of [401, 402, 403, 429]) {
    await assert.rejects(
      () => brokerClient.streamBrokerAI({
        accessToken: 'jwt_stream',
        payload: { mode: 'text', prompt: 'Hi' },
        baseUrl: 'https://broker.test/functions/v1',
        fetchImpl: async () => makeJsonResponse(status, {}),
      }),
      (err) => err.status === status && err.message.length > 0,
    );
  }
});

test('brokerClient.refreshSessionToken posts to Supabase auth refresh endpoint with apikey', async () => {
  let captured = null;
  const res = await brokerClient.refreshSessionToken('rt_old', {
    supabaseUrl: 'https://auth.test/',
    publishableKey: 'sb_publishable_demo',
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return makeJsonResponse(200, {
        access_token: 'at_new',
        refresh_token: 'rt_new',
        expires_in: 3600,
        expires_at: 2000000000,
        user: { id: 'u1' },
      });
    },
  });

  assert.equal(captured.url, 'https://auth.test/auth/v1/token?grant_type=refresh_token');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers.apikey, 'sb_publishable_demo');
  assert.deepEqual(JSON.parse(captured.init.body), { refresh_token: 'rt_old' });
  assert.equal(res.access_token, 'at_new');
  assert.equal(res.refresh_token, 'rt_new');
});

// ─── 2. DeepgramService WebSocket subprotocol behavioral tests ──────────────

test('DeepgramService opens WebSocket with bearer subprotocol for JWTs and token for master keys', () => {
  const origWs = global.WebSocket;
  const origLog = console.log;
  const captured = [];

  global.WebSocket = class FakeWebSocket {
    constructor(url, protocols) {
      captured.push({ url, protocols });
    }
    close() {}
  };
  console.log = () => {};

  try {
    const bearerSvc = new DeepgramService('dg_temp_jwt', { authMode: 'bearer' });
    bearerSvc._connectWebSocket();

    const defaultSvc = new DeepgramService('dg_master_key');
    defaultSvc._connectWebSocket();

    assert.equal(captured.length, 2);
    assert.deepEqual(captured[0].protocols, ['bearer', 'dg_temp_jwt']);
    assert.deepEqual(captured[1].protocols, ['token', 'dg_master_key']);
  } finally {
    global.WebSocket = origWs;
    console.log = origLog;
  }
});

// ─── 3. Electron Phase B integration & security invariants ──────────────────

test('main.js, preload.js, and app.js enforce safeStorage, IPC trust, rollback flag, and stealth', () => {
  const mainSrc = readText('main.js');
  const preloadSrc = readText('preload.js');
  const appSrc = readText('app.js');

  // safeStorage encryption (zero plaintext disk token writes)
  assert.match(mainSrc, /safeStorage\.encryptString/);
  assert.match(mainSrc, /safeStorage\.decryptString/);
  assert.match(mainSrc, /broker-session\.enc/);
  assert.doesNotMatch(mainSrc, /service_role/i);

  // Renderer never receives access_token/refresh_token properties or raw session spread
  const toRendererMatch = mainSrc.match(/function toRendererBrokerState\([\s\S]*?\n\}/);
  assert.ok(toRendererMatch, 'Expected toRendererBrokerState helper in main.js');
  assert.doesNotMatch(toRendererMatch[0], /\b(access_token|refresh_token)\s*:|\.\.\.session/);
  assert.match(toRendererMatch[0], /authenticated:\s*Boolean\(session && session\.access_token\)/);

  // Rollback flag + stealth/sandbox preserved
  assert.match(mainSrc, /process\.env\.COCO_USE_TOKEN_BROKER\s*!==\s*'0'/);
  assert.equal((mainSrc.match(/setContentProtection\(true\)/g) || []).length, 5);
  assert.match(mainSrc, /sandbox:\s*true/);

  // All 5 broker IPC handlers guarded by isTrustedMainSender
  const brokerChannels = [
    'broker-get-status',
    'broker-exchange-code',
    'broker-refresh-profile',
    'broker-request-deepgram-token',
    'broker-sign-out',
  ];
  for (const ch of brokerChannels) {
    const idx = mainSrc.indexOf(`ipcMain.handle('${ch}'`);
    assert.ok(idx !== -1, `Missing ipcMain.handle('${ch}')`);
    const snippet = mainSrc.slice(idx, idx + 220);
    assert.match(snippet, /isTrustedMainSender\(event\)/, `${ch} must check isTrustedMainSender(event)`);
  }

  // preload.js stays sandbox:true safe and exposes all 5 broker methods
  let exposedApi = null;
  vm.runInNewContext(preloadSrc, {
    require(mod) {
      assert.equal(mod, 'electron');
      return {
        contextBridge: { exposeInMainWorld: (_n, api) => { exposedApi = api; } },
        ipcRenderer: { send() {}, invoke() {}, on() {}, removeListener() {} },
      };
    },
  });
  for (const fnName of [
    'brokerGetStatus',
    'brokerRefreshProfile',
    'brokerRequestDeepgramToken',
    'brokerExchangeCode',
    'brokerSignOut',
  ]) {
    assert.equal(typeof exposedApi[fnName], 'function', `preload.js missing ${fnName}`);
  }

  // app.js uses brokerRequestDeepgramToken + authMode: 'bearer'
  assert.match(appSrc, /brokerRequestDeepgramToken/);
  assert.match(appSrc, /authMode:\s*'bearer'/);
  assert.match(appSrc, /brokerExchangeCode/);
});

// ─── 4. Web Landing Page Phase B ?code= & RLS alignment invariants ──────────

test('Landing Page auth-context.tsx and navbar.tsx use single-use ?code= and drop self-promotion', () => {
  const authCtx = readText('website/Landing Page/src/lib/auth-context.tsx');
  const navbar = readText('website/Landing Page/src/components/landing/navbar.tsx');

  assert.match(authCtx, /\/functions\/v1\/session-exchange/);
  assert.match(authCtx, /action:\s*"issue"/);
  assert.match(authCtx, /cocoai:\/\/auth\?code=/);
  assert.doesNotMatch(authCtx, /cocoai:\/\/auth\?session=/);
  assert.doesNotMatch(authCtx, /\.from\("user_profiles"\)[\s\S]{0,120}\.update\(/);
  assert.doesNotMatch(authCtx, /whitelistedDevs/);

  assert.match(navbar, /launchDesktopAuthSync/);
  assert.match(navbar, /issueDesktopAuthCode/);
  assert.doesNotMatch(navbar, /cocoai:\/\/auth\?session=/);
});
