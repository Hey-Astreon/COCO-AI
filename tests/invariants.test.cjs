'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const readText = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('DeepgramService: resumeText does not shadow prototype resume() method', () => {
  const { DeepgramService } = require(path.join(ROOT, 'services', 'deepgram.js'));
  const svc = new DeepgramService('dg_test_key');

  assert.equal(typeof svc.resume, 'function');
  svc.setContext('Roushan Kumar FastAPI PostgreSQL', 'Backend Intern Docker Redis');
  assert.equal(typeof svc.resume, 'function');
  assert.equal(svc.resumeText, 'Roushan Kumar FastAPI PostgreSQL');
  assert.equal(svc.jobDescription, 'Backend Intern Docker Redis');
});

test('DeepgramService: WebSocket URL stays within MAX_URL_LEN=1850 and MAX_KEYWORDS=65', () => {
  const { DeepgramService } = require(path.join(ROOT, 'services', 'deepgram.js'));
  const origWs = global.WebSocket;
  const origConsoleLog = console.log;
  const capturedUrls = [];

  global.WebSocket = class FakeWebSocket {
    constructor(url) {
      capturedUrls.push(url);
    }
    close() {}
  };
  console.log = () => {};

  try {
    const svc = new DeepgramService('dg_test_key');
    const hugeWords = Array.from({ length: 220 }, (_, i) => `CustomProjectTerm${i}ExtraLong`).join(' ');
    svc.setContext(hugeWords, hugeWords);
    svc._connectWebSocket();

    assert.equal(capturedUrls.length, 1);
    const wsUrl = capturedUrls[0];
    assert.ok(wsUrl.startsWith('wss://api.deepgram.com/v1/listen?'), 'Unexpected Deepgram WS origin');
    assert.ok(wsUrl.length <= 1850, `Expected URL <= 1850 chars, got ${wsUrl.length}`);
    const parsed = new URL(wsUrl);
    const kwCount = parsed.searchParams.getAll('keywords').length;
    assert.ok(kwCount <= 65, `Expected <= 65 keywords, got ${kwCount}`);
  } finally {
    global.WebSocket = origWs;
    console.log = origConsoleLog;
  }
});

test('preload.js: all on* IPC wrappers return working unsubscribe disposers', () => {
  const preloadSrc = readText('preload.js');
  const registered = new Map();
  let exposedName = '';
  let exposedApi = null;

  const mockElectron = {
    contextBridge: {
      exposeInMainWorld(name, api) {
        exposedName = name;
        exposedApi = api;
      },
    },
    ipcRenderer: {
      send() {},
      invoke() {},
      on(channel, listener) {
        registered.set(channel, listener);
      },
      removeListener(channel, listener) {
        if (registered.get(channel) === listener) {
          registered.delete(channel);
        }
      },
    },
  };

  vm.runInNewContext(preloadSrc, {
    require(mod) {
      assert.equal(mod, 'electron', `preload.js must only require('electron') for sandbox:true, got ${mod}`);
      return mockElectron;
    },
  });

  assert.equal(exposedName, 'electronAPI');
  const listenerMethods = Object.keys(exposedApi).filter((k) => /^on[A-Z]/.test(k));
  assert.ok(listenerMethods.length >= 11, `Expected >= 11 IPC listener wrappers, found ${listenerMethods.length}`);

  const zeroArgMethods = new Set(['onCycleStealth', 'onAnalyzeScreenFresh', 'onAnalyzeScreenAdd']);
  for (const method of listenerMethods) {
    registered.clear();
    let called = false;
    let calledWith = null;
    const unsub = exposedApi[method]((arg) => {
      called = true;
      calledWith = arg;
    });
    assert.equal(typeof unsub, 'function', `${method} must return an unsubscribe function`);
    assert.equal(registered.size, 1, `${method} must register exactly one listener`);
    const [, listener] = Array.from(registered.entries())[0];
    listener({ fakeEvent: true }, 'payload-1');
    assert.equal(called, true, `${method} must invoke callback`);
    if (!zeroArgMethods.has(method)) {
      assert.equal(calledWith, 'payload-1', `${method} should forward payload without event`);
    }
    unsub();
    assert.equal(registered.size, 0, `${method} disposer must remove its listener`);

    const noop = exposedApi[method]('not-a-function');
    assert.equal(typeof noop, 'function');
    noop();
    assert.equal(registered.size, 0);
  }
});

test('cerebras.js & groq.js: export contracts and prompt length capping', () => {
  const cerebras = require(path.join(ROOT, 'services', 'cerebras.js'));
  const groq = require(path.join(ROOT, 'services', 'groq.js'));

  for (const [name, svc] of [['cerebras', cerebras], ['groq', groq]]) {
    assert.equal(typeof svc.streamCompletion, 'function', `${name}.streamCompletion missing`);
    assert.equal(typeof svc.getCompletion, 'function', `${name}.getCompletion missing`);
    assert.equal(typeof svc.buildSystemPrompt, 'function', `${name}.buildSystemPrompt missing`);
    assert.equal(typeof svc.DEFAULT_MODEL, 'string', `${name}.DEFAULT_MODEL missing`);

    const huge = Array.from({ length: 2000 }, (_, i) => `word${i}`).join(' ');
    const prompt = svc.buildSystemPrompt({ resume: huge, jobDescription: huge });
    assert.match(prompt, /\.\.\.\[truncated\]/, `${name} should truncate oversized resume/JD context`);
  }
});

test('gemini.js & geminiText.js: API key sent via x-goog-api-key header, never URL query string', async () => {
  for (const rel of ['services/gemini.js', 'services/geminiText.js']) {
    const src = readText(rel);
    assert.doesNotMatch(src, /[?&]key=/, `${rel} must not pass API key in URL query string`);
    assert.match(src, /['"]x-goog-api-key['"]\s*:\s*apiKey/, `${rel} must pass x-goog-api-key header`);
  }

  let capturedUrl = '';
  let capturedHeaders = null;
  const mockFetch = async (url, init) => {
    capturedUrl = String(url);
    capturedHeaders = init && init.headers;
    return {
      ok: false,
      status: 400,
      async text() { return 'stop'; },
    };
  };
  const win = {};
  vm.runInNewContext(readText('services/gemini.js'), {
    window: win,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    AbortController,
    fetch: mockFetch,
  });
  await assert.rejects(() => win.GeminiService.analyzeImage('AIzaTestKeyOnly', ['data:image/png;base64,AA=='], 'test'));
  assert.doesNotMatch(capturedUrl, /[?&]key=/, 'fetch URL must not include key query param');
  assert.equal(capturedHeaders['x-goog-api-key'], 'AIzaTestKeyOnly');
});

test('gemini.js & nvidia.js: watchdogs, model chains, and missing-key rejection', async () => {
  for (const [file, globalKey, expectedTimeout] of [
    ['services/gemini.js', 'GeminiService', 12000],
    ['services/nvidia.js', 'NvidiaService', 15000],
  ]) {
    const win = {};
    vm.runInNewContext(readText(file), { window: win, console, setTimeout, clearTimeout, AbortController, fetch });
    const svc = win[globalKey];
    assert.ok(svc, `${globalKey} should attach to window`);
    assert.ok(Array.isArray(svc.MODEL_CHAIN) && svc.MODEL_CHAIN.length >= 2, `${globalKey}.MODEL_CHAIN invalid`);
    assert.equal(svc.REQUEST_TIMEOUT_MS, expectedTimeout, `${globalKey} timeout drifted`);
    await assert.rejects(() => svc.analyzeImage('', ['data:image/png;base64,AA=='], 'hi'));
  }
});

test('main.js: stealth, Electron sandbox, navigation/permission/IPC guards intact', () => {
  const main = readText('main.js');
  assert.match(main, /setContentProtection\(true\)/);
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /sandbox:\s*true/);
  assert.match(main, /on\('will-navigate'/);
  assert.match(main, /setWindowOpenHandler\(\(\)\s*=>\s*\(\{\s*action:\s*'deny'\s*\}\)\)/);
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /parsed\.protocol === 'https:' \|\| parsed\.protocol === 'http:'/);
  assert.match(main, /isTrustedMainSender/);
  assert.match(main, /window-bounds\.json/);
});

test('app.js: modelId HTML-escaped and smart auto-scroll pause present', () => {
  const app = readText('app.js');
  assert.match(app, /\$\{escHtml\(modelId\)\}/);
  assert.doesNotMatch(app, /div\.innerHTML = `[^`]*\$\{modelId\}/);
  assert.match(app, /streamScrollPaused/);
});

test('index.html: restrictive CSP meta tag allows only required runtime endpoints', () => {
  const html = readText('index.html');
  const match = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(match, 'Content-Security-Policy meta tag missing');
  const csp = match[1];
  for (const required of [
    "default-src 'self'",
    'wss://api.deepgram.com',
    'https://generativelanguage.googleapis.com',
    'https://integrate.api.nvidia.com',
    'https://*.supabase.co',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ]) {
    assert.ok(csp.includes(required), `CSP missing required directive: ${required}`);
  }
});

test('publish_release.ps1: no blind git add ., secret staging guard, GH_TOKEN excluded from runtime-keys', () => {
  const ps1 = readText('publish_release.ps1');
  const activeLines = ps1
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('#') && !/never blind/i.test(line));
  assert.ok(!activeLines.some((line) => /\bgit\s+add\s+\./.test(line)), 'Found unsafe git add .');
  assert.match(ps1, /\$releaseFiles = @\("package\.json"\)/);
  assert.match(ps1, /runtime-keys\\\.json/);
  assert.match(ps1, /FOUNDERS_NOTES\\\.md/);
  const allowlistMatch = ps1.match(/\$clientKeyAllowlist\s*=\s*@\(([^)]+)\)/);
  assert.ok(allowlistMatch, '$clientKeyAllowlist missing');
  assert.ok(!/GH_TOKEN/.test(allowlistMatch[1]), 'GH_TOKEN must never be in $clientKeyAllowlist');
});

test('electron-builder.yml: excludes tests, .github, eslint config, and secrets from ASAR', () => {
  const yml = readText('electron-builder.yml');
  for (const pattern of ['"!.env"', '"!**/.env*"', '"!tests"', '"!.github"', '"!eslint.config.cjs"']) {
    assert.ok(yml.includes(pattern), `electron-builder.yml missing exclusion ${pattern}`);
  }
});
