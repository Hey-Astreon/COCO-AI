/* ═══════════════════════════════════════════════════════════════════
   CocoAI — Electron Main Process
   Multi-Layer Stealth System + AI/Audio IPC Bridge
   ═══════════════════════════════════════════════════════════════════ */

// Load environment variables FIRST
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

// Load bundled client-safe runtime AI/STT keys when running as packaged release (never includes GH_TOKEN)
try {
  const fs = require('fs');
  const runtimeKeysPath = require('path').join(__dirname, 'runtime-keys.json');
  if (fs.existsSync(runtimeKeysPath)) {
    const runtimeKeys = JSON.parse(fs.readFileSync(runtimeKeysPath, 'utf8').replace(/^\uFEFF/, ''));
    ['DEEPGRAM_API_KEY', 'GEMINI_API_KEY', 'BUILD_NVIDIA_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY'].forEach((k) => {
      if (!process.env[k] && typeof runtimeKeys[k] === 'string' && runtimeKeys[k].trim()) {
        process.env[k] = runtimeKeys[k].trim();
      }
    });
  }
} catch (_) {}

// ─── IPv4-First DNS Resolution (fixes IPv6 timeout on Indian ISPs) ──────────
// Forces Node.js https module (used by Cerebras/Groq) to prefer IPv4 addresses.
// Without this, connections to AI APIs can stall on IPv6 routes that time out.
require('dns').setDefaultResultOrder('ipv4first');

const { app, BrowserWindow, globalShortcut, ipcMain, screen, desktopCapturer, shell } = require('electron');
const path = require('path');
const { fileURLToPath } = require('url');

const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'audioCapture', 'clipboard-read', 'clipboard-sanitized-write']);
const APP_INDEX_PATH = path.resolve(__dirname, 'index.html');

function isTrustedMainSender(event) {
  return Boolean(event && mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
}

function isLocalIndexUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.startsWith('file:')) return false;
  try {
    const resolved = path.resolve(fileURLToPath(urlStr));
    return process.platform === 'win32'
      ? resolved.toLowerCase() === APP_INDEX_PATH.toLowerCase()
      : resolved === APP_INDEX_PATH;
  } catch (_) {
    return false;
  }
}

function isAllowedExternalUrl(urlStr) {
  if (typeof urlStr !== 'string') return false;
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch (_) {
    return false;
  }
}

function clampFinite(val, min, max, fallback) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

// ─── Auto-Updater (only in packaged builds) ──────────────────
let autoUpdater = null;
if (app.isPackaged) {
  try {
    autoUpdater = require('electron-updater').autoUpdater;
    autoUpdater.autoDownload = true;      // Download update in background
    autoUpdater.autoInstallOnAppQuit = true; // Install on next restart
    autoUpdater.logger = console;
  } catch (e) {
    console.warn('⚠️ electron-updater not available:', e.message);
  }
}
let cerebras = null;
try {
  cerebras = require('./services/cerebras');
} catch (e) {
  console.warn('⚠️ Cerebras service failed to load — text AI will be disabled.', e.message);
}

let groq = null;
try {
  groq = require('./services/groq');
  console.log('✅ Groq fallback engine loaded.');
} catch (e) {
  console.warn('⚠️ Groq service failed to load — fallback AI will be disabled.', e.message);
}

let geminiText = null;
try {
  geminiText = require('./services/geminiText');
  console.log('✅ Gemini text fallback engine loaded.');
} catch (e) {
  console.warn('⚠️ Gemini text service failed to load:', e.message);
}

// ─── Custom Protocol Registration (cocoai://) ────────────────────
if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('cocoai', process.execPath, [path.resolve(process.argv[1])]);
  }
} else {
  app.setAsDefaultProtocolClient('cocoai');
}

function handleDeepLinkUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return;
  try {
    if (urlStr.startsWith('cocoai://')) {
      const parsedUrl = new URL(urlStr);
      const sessionParam = parsedUrl.searchParams.get('session');
      if (sessionParam) {
        const decoded = JSON.parse(decodeURIComponent(sessionParam));
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('auth-session-synced', decoded);
        }
      }
    }
  } catch (e) {
    console.warn('Failed to parse deep link url:', e);
  }
}

// ─── Single Instance Lock ──────────────────────────────────────
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (event, commandLine) => {
    const urlArg = Array.isArray(commandLine) ? commandLine.find(arg => arg && arg.startsWith('cocoai://')) : null;
    if (urlArg) {
      handleDeepLinkUrl(urlArg);
    }
    if (mainWindow) {
      if (!isOverlayVisible) {
        mainWindow.show();
        isOverlayVisible = true;
      }
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

app.on('open-url', (event, urlStr) => {
  event.preventDefault();
  handleDeepLinkUrl(urlStr);
});

// ─── Stealth Layer 0: Process Title Disguise ────────────────────
app.setName('System Host Service');
if (process.platform === 'win32') {
  app.setAppUserModelId('Microsoft.Windows.SystemHost');
}

// ─── IPv4-First for Chromium renderer (fixes Gemini fetch() on IPv6 networks) ─
// Appended BEFORE app.whenReady() — Chromium reads CLI switches at launch time.
// This ensures fetch() calls to generativelanguage.googleapis.com use IPv4.
app.commandLine.appendSwitch('disable-ipv6');

let mainWindow;
let isOverlayVisible = true;

// Store active AI request so we can abort it cleanly
let activeAIRequest = null;
let activeRequestId = null;
let activeStreamCleanup = null;
let cerebrasBlockedUntil = 0; // Cooldown when Cerebras returns 402/401/403 so Groq handles directly at <200ms

function getBoundsFilePath() {
  return path.join(app.getPath('userData'), 'window-bounds.json');
}

function loadSavedBounds() {
  const workArea = screen.getPrimaryDisplay().workArea;
  const fallback = {
    width: 850,
    height: 720,
    x: workArea.x + Math.max(0, workArea.width - 870),
    y: workArea.y + 20,
  };
  try {
    const fs = require('fs');
    const file = getBoundsFilePath();
    if (!fs.existsSync(file)) return fallback;
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (
      typeof saved.width !== 'number' ||
      typeof saved.height !== 'number' ||
      typeof saved.x !== 'number' ||
      typeof saved.y !== 'number'
    ) {
      return fallback;
    }
    const displayArea = screen.getDisplayMatching(saved).workArea;
    const width = Math.max(520, Math.min(saved.width, displayArea.width));
    const height = Math.max(360, Math.min(saved.height, displayArea.height));
    const x = Math.max(displayArea.x, Math.min(saved.x, displayArea.x + displayArea.width - 120));
    const y = Math.max(displayArea.y, Math.min(saved.y, displayArea.y + displayArea.height - 80));
    return { width, height, x, y };
  } catch (_) {
    return fallback;
  }
}

let boundsSaveTimer = null;
function scheduleSaveBounds() {
  clearTimeout(boundsSaveTimer);
  boundsSaveTimer = setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized() || mainWindow.isMinimized()) return;
    try {
      const fs = require('fs');
      const b = mainWindow.getBounds();
      let prevWidth = 850;
      const file = getBoundsFilePath();
      if (fs.existsSync(file)) {
        try {
          const prev = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (typeof prev.width === 'number' && prev.width >= 700) prevWidth = prev.width;
        } catch (_) {}
      }
      // Preserve Full-mode width if currently in Compact (580px) stealth mode
      const toSave = {
        x: b.x,
        y: b.y,
        width: b.width >= 700 ? b.width : prevWidth,
        height: b.height,
      };
      fs.writeFileSync(file, JSON.stringify(toSave), 'utf8');
    } catch (_) {}
  }, 300);
}

function createWindow() {
  const initialBounds = loadSavedBounds();

  mainWindow = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    x: initialBounds.x,
    y: initialBounds.y,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    resizable: true,
    movable: true,
    type: 'toolbar',
    icon: path.join(__dirname, 'assets', 'coco_logo.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    }
  });

  // ─── Navigation, Popup & Permission Guards ──────────────────
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isLocalIndexUrl(navigationUrl)) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
    const isMain = Boolean(mainWindow && !mainWindow.isDestroyed() && webContents === mainWindow.webContents);
    callback(isMain && ALLOWED_PERMISSIONS.has(permission));
  });

  // ─── Stealth: Content Protection BEFORE loading content ──────
  mainWindow.setContentProtection(true);
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  mainWindow.loadFile('index.html');

  // Re-apply protection after page loads
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.setContentProtection(true);
  });

  mainWindow.on('focus', () => {
    mainWindow.setContentProtection(true);
  });

  mainWindow.on('show', () => {
    mainWindow.setContentProtection(true);
  });

  mainWindow.on('moved', scheduleSaveBounds);
  mainWindow.on('resized', scheduleSaveBounds);

  mainWindow.on('closed', () => {
    clearTimeout(boundsSaveTimer);
    mainWindow = null;
  });
}

// ═══════════════════════════════════════════════════════════════════
//  IPC HANDLERS — Window Management
// ═══════════════════════════════════════════════════════════════════

ipcMain.on('set-ignore-mouse-events', (event, ignore, options) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) win.setIgnoreMouseEvents(ignore, options);
});

ipcMain.on('minimize-app', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('toggle-maximize-app', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.on('close-app', () => {
  app.quit();
});

ipcMain.on('toggle-window', () => {
  toggleOverlay();
});

ipcMain.on('set-opacity', (event, opacity) => {
  if (!isTrustedMainSender(event)) return;
  const safeOpacity = clampFinite(Number(opacity), 0.15, 1.0, null);
  if (safeOpacity !== null) mainWindow.setOpacity(safeOpacity);
});

ipcMain.on('move-to-edge', (event, edge) => {
  if (!isTrustedMainSender(event)) return;
  const { width: screenW, height: screenH } = screen.getPrimaryDisplay().workAreaSize;
  const [winW, winH] = mainWindow.getSize();
  switch (edge) {
    case 'left':
      mainWindow.setPosition(20, Math.floor((screenH - winH) / 2));
      break;
    case 'right':
      mainWindow.setPosition(screenW - winW - 20, Math.floor((screenH - winH) / 2));
      break;
    case 'center':
      mainWindow.center();
      break;
  }
});

// ─── Stealth Mode: Window Resize ──────────────────────────────
ipcMain.on('set-window-size', (event, size) => {
  if (!isTrustedMainSender(event) || !size || typeof size !== 'object') return;
  const bounds = mainWindow.getBounds();
  const safeWidth = Math.round(clampFinite(size.width, 200, 4096, bounds.width));
  const safeHeight = Math.round(clampFinite(size.height, 200, 4096, bounds.height));
  const { width: screenW } = screen.getPrimaryDisplay().workAreaSize;
  // Re-anchor to whichever edge is closer
  const centerX = bounds.x + bounds.width / 2;
  let newX;
  if (centerX > screenW / 2) {
    // Right-anchored: keep right edge in place
    newX = bounds.x + bounds.width - safeWidth;
  } else {
    // Left-anchored: keep left edge in place
    newX = bounds.x;
  }
  mainWindow.setBounds({
    x: Math.max(0, newX),
    y: bounds.y,
    width: safeWidth,
    height: safeHeight,
  });
});

// ─── Stealth Mode: Click-Through (Ghost) ──────────────────────
ipcMain.on('set-clickthrough', (event, enabled) => {
  if (!isTrustedMainSender(event)) return;
  if (enabled) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    mainWindow.setIgnoreMouseEvents(false);
  }
});

// ═══════════════════════════════════════════════════════════════════
//  IPC HANDLERS — API Keys
// ═══════════════════════════════════════════════════════════════════

ipcMain.handle('get-app-version', () => app.getVersion());

ipcMain.handle('get-api-keys', (event) => {
  if (!isTrustedMainSender(event)) {
    return { cerebras: '', deepgram: '', gemini: '', nvidia: '', groq: '' };
  }
  return {
    cerebras: process.env.CEREBRAS_API_KEY || '',
    deepgram: process.env.DEEPGRAM_API_KEY || '',
    gemini:   process.env.GEMINI_API_KEY   || '',
    nvidia:   process.env.BUILD_NVIDIA_API_KEY || '',
    groq:     process.env.GROQ_API_KEY     || '',
  };
});

ipcMain.on('open-external', (event, url) => {
  if (!isTrustedMainSender(event)) return;
  if (isAllowedExternalUrl(url)) {
    shell.openExternal(new URL(url).toString());
  }
});

ipcMain.handle('capture-screen', async () => {
  const primaryDisplay = screen.getPrimaryDisplay();
  const scale = primaryDisplay.scaleFactor || 1;
  const width = Math.round(primaryDisplay.bounds.width * scale);
  const height = Math.round(primaryDisplay.bounds.height * scale);

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width, height } // Native 1:1 screen resolution — ultra-sharp text OCR for vision AI
  });

  if (sources.length === 0) throw new Error('No screen sources found');

  // On multi-monitor setups, match the source to the primary display
  const primarySource =
    sources.find(s => String(s.display_id) === String(primaryDisplay.id)) ||
    sources[0];

  return primarySource.thumbnail.toDataURL('image/png');
});

ipcMain.handle('get-system-audio-source-id', async () => {
  const sources = await desktopCapturer.getSources({
    types: ['screen']
  });
  
  if (sources.length > 0) {
    return sources[0].id;
  }
  throw new Error('No audio loopback screen source found');
});

ipcMain.handle('get-cerebras-models', async () => {
  if (!cerebras) return [];
  const apiKey = process.env.CEREBRAS_API_KEY;
  if (!apiKey) return [];
  return await cerebras.getModels(apiKey);
});


// ═══════════════════════════════════════════════════════════════════
//  IPC HANDLERS — Multi-Tier Streaming AI (Cerebras → Groq → Gemini)
// ═══════════════════════════════════════════════════════════════════

function abortActiveStream(sender) {
  if (typeof activeStreamCleanup === 'function') {
    try { activeStreamCleanup(); } catch (_) {}
    activeStreamCleanup = null;
  }
  if (activeAIRequest) {
    const prevId = activeRequestId;
    try { activeAIRequest.abort(); } catch (_) {}
    activeAIRequest = null;
    activeRequestId = null;
    if (prevId && sender && !sender.isDestroyed()) {
      sender.send('ai-stream-aborted', { requestId: prevId });
    }
  } else {
    activeRequestId = null;
  }
}

ipcMain.on('ai-stream-request', (event, { question, model, context, requestId, keys }) => {
  const cerebrasKey = (keys && keys.cerebras) || process.env.CEREBRAS_API_KEY;
  const groqKey     = (keys && keys.groq)     || process.env.GROQ_API_KEY;
  const geminiKey   = (keys && keys.gemini)   || process.env.GEMINI_API_KEY;

  // Always abort any still-running prior AI request so Q1/Q2 streams and timers never collide
  abortActiveStream(event.sender);
  activeRequestId = requestId;
  const isStale = () => activeRequestId !== requestId;

  // ── Tier 3: Gemini Text Streaming Fallback ────────────────────
  function tryGeminiFallback(reason) {
    if (isStale()) return;
    if (!geminiText || !geminiKey) {
      activeAIRequest = null;
      activeRequestId = null;
      activeStreamCleanup = null;
      if (!event.sender.isDestroyed()) {
        event.sender.send('ai-stream-error', { requestId, error: `AI failed (${reason}) and Gemini text fallback is unavailable.` });
      }
      return;
    }

    console.warn(`[AI] Switching to Gemini 3rd-tier text fallback (${reason})...`);
    if (!event.sender.isDestroyed()) {
      event.sender.send('ai-stream-fallback', { requestId, engine: 'gemini', reason });
    }

    let geminiWatchdog = null;
    const resetGeminiWatchdog = () => {
      clearTimeout(geminiWatchdog);
      geminiWatchdog = setTimeout(() => {
        if (isStale()) return;
        console.warn('[AI] Gemini text stall (>15s) — aborting.');
        try { activeAIRequest?.abort(); } catch (_) {}
        activeAIRequest = null;
        activeRequestId = null;
        activeStreamCleanup = null;
        if (!event.sender.isDestroyed()) {
          event.sender.send('ai-stream-error', { requestId, error: 'AI stream timed out across all providers.' });
        }
      }, 15000);
    };
    activeStreamCleanup = () => clearTimeout(geminiWatchdog);
    resetGeminiWatchdog();

    activeAIRequest = geminiText.streamCompletion(geminiKey, question, {
      context: context || {},
      onChunk: (chunk, fullText) => {
        if (isStale()) return;
        resetGeminiWatchdog();
        if (!event.sender.isDestroyed()) {
          event.sender.send('ai-stream-chunk', { requestId, chunk, fullText });
        }
      },
      onDone: (fullText) => {
        clearTimeout(geminiWatchdog);
        if (isStale()) return;
        activeAIRequest = null;
        activeRequestId = null;
        activeStreamCleanup = null;
        if (!event.sender.isDestroyed()) {
          event.sender.send('ai-stream-done', { requestId, fullText });
        }
      },
      onError: (err) => {
        clearTimeout(geminiWatchdog);
        if (isStale()) return;
        activeAIRequest = null;
        activeRequestId = null;
        activeStreamCleanup = null;
        if (!event.sender.isDestroyed()) {
          event.sender.send('ai-stream-error', { requestId, error: `AI Engine Error: ${err.message}` });
        }
      },
    });
  }

  // ── Tier 2: Groq LPU Fallback (with Tier 3 Gemini failover) ───
  function tryGroqFallback(reason, silent = false) {
    if (isStale()) return;
    if (!groq || !groqKey) {
      console.warn(`[AI] Groq fallback unavailable (${reason}) — trying Gemini text...`);
      tryGeminiFallback(reason);
      return;
    }
    if (!silent) {
      console.warn(`[AI] Cerebras failed (${reason}) — switching to Groq fallback...`);
      if (!event.sender.isDestroyed()) {
        event.sender.send('ai-stream-fallback', { requestId, engine: 'groq', reason });
      }
    }

    let groqMidStreamTimer = null;
    const resetGroqWatchdog = () => {
      clearTimeout(groqMidStreamTimer);
      groqMidStreamTimer = setTimeout(() => {
        if (isStale()) return;
        console.warn('[AI] Groq stall detected (>15s no new chunk) — failing over to Gemini text...');
        try { activeAIRequest?.abort(); } catch (_) {}
        activeAIRequest = null;
        activeStreamCleanup = null;
        tryGeminiFallback('Groq stalled for 15s');
      }, 15000);
    };
    activeStreamCleanup = () => clearTimeout(groqMidStreamTimer);
    resetGroqWatchdog();

    activeAIRequest = groq.streamCompletion(groqKey, question, {
      model: model || groq.DEFAULT_MODEL,
      context: context || {},
      onChunk: (chunk, fullText) => {
        if (isStale()) return;
        resetGroqWatchdog();
        if (!event.sender.isDestroyed()) {
          event.sender.send('ai-stream-chunk', { requestId, chunk, fullText });
        }
      },
      onDone: (fullText) => {
        clearTimeout(groqMidStreamTimer);
        if (isStale()) return;
        activeAIRequest = null;
        activeRequestId = null;
        activeStreamCleanup = null;
        if (!event.sender.isDestroyed()) {
          event.sender.send('ai-stream-done', { requestId, fullText });
        }
      },
      onError: (err) => {
        clearTimeout(groqMidStreamTimer);
        if (isStale()) return;
        activeAIRequest = null;
        activeStreamCleanup = null;
        tryGeminiFallback((err && err.message) || 'Groq error');
      },
    });
  }

  // ── Bypass blocked/missing Cerebras straight to Groq/Gemini ──
  if (!cerebras || !cerebrasKey || Date.now() < cerebrasBlockedUntil) {
    tryGroqFallback('Cerebras bypassed — direct Groq LPU', true);
    return;
  }

  // ── Tier 1: Cerebras — fallback to Groq on error or >1000ms delay ──
  let receivedFirstChunk = false;
  let midStreamTimer = null;

  let firstChunkTimer = setTimeout(() => {
    if (isStale()) return;
    if (!receivedFirstChunk && activeAIRequest) {
      console.warn('[AI] Cerebras first chunk delayed >1000ms — failing over to Groq LPUs...');
      try { activeAIRequest.abort(); } catch (_) {}
      activeAIRequest = null;
      activeStreamCleanup = null;
      tryGroqFallback('Cerebras response latency > 1000ms');
    }
  }, 1000);

  const resetMidStreamWatchdog = () => {
    clearTimeout(midStreamTimer);
    midStreamTimer = setTimeout(() => {
      if (isStale()) return;
      if (activeAIRequest) {
        console.warn('[AI] Cerebras mid-stream stall detected (>15s no new chunk) — failing over to Groq...');
        try { activeAIRequest.abort(); } catch (_) {}
        activeAIRequest = null;
        activeStreamCleanup = null;
        tryGroqFallback('Cerebras mid-stream stall >15s');
      }
    }, 15000);
  };

  activeStreamCleanup = () => {
    clearTimeout(firstChunkTimer);
    clearTimeout(midStreamTimer);
  };

  const reqObj = cerebras.streamCompletion(cerebrasKey, question, {
    model: model || cerebras.DEFAULT_MODEL,
    context: context || {},
    onChunk: (chunk, fullText) => {
      if (isStale()) return;
      receivedFirstChunk = true;
      if (reqObj) reqObj.hasStreamedTokens = true;
      clearTimeout(firstChunkTimer);
      resetMidStreamWatchdog();
      if (!event.sender.isDestroyed()) {
        event.sender.send('ai-stream-chunk', { requestId, chunk, fullText });
      }
    },
    onDone: (fullText) => {
      clearTimeout(firstChunkTimer);
      clearTimeout(midStreamTimer);
      if (isStale()) return;
      activeAIRequest = null;
      activeRequestId = null;
      activeStreamCleanup = null;
      if (!event.sender.isDestroyed()) {
        event.sender.send('ai-stream-done', { requestId, fullText });
      }
    },
    onError: (err) => {
      clearTimeout(firstChunkTimer);
      clearTimeout(midStreamTimer);
      if (isStale()) return;
      activeAIRequest = null;
      activeStreamCleanup = null;
      const errMsg = (err && err.message) || 'unknown error';
      if (/402|payment|401|403/i.test(errMsg)) {
        cerebrasBlockedUntil = Date.now() + 60 * 60 * 1000;
        tryGroqFallback(errMsg, true);
        return;
      }
      tryGroqFallback(errMsg);
    },
  });
  activeAIRequest = reqObj;
});

ipcMain.on('ai-stream-abort', (event) => {
  abortActiveStream(event.sender);
});

// ═══════════════════════════════════════════════════════════════════
//  Window Toggle & Panic
// ═══════════════════════════════════════════════════════════════════

function toggleOverlay() {
  if (!mainWindow) return;
  isOverlayVisible = !isOverlayVisible;
  if (isOverlayVisible) {
    mainWindow.show();
    mainWindow.setContentProtection(true);
    mainWindow.focus();
  } else {
    mainWindow.hide();
  }
}

function panicHide() {
  if (!mainWindow) return;
  mainWindow.hide();
  isOverlayVisible = false;
}

// ═══════════════════════════════════════════════════════════════════
//  App Lifecycle
// ═══════════════════════════════════════════════════════════════════

app.whenReady().then(() => {
  createWindow();

  // ─── Auto-Update: Check for updates silently ───────────────
  if (autoUpdater && app.isPackaged) {
    autoUpdater.on('update-available', (info) => {
      console.log(`🆕 Update available: v${info.version}`);
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('update-available', info.version);
      }
    });

    autoUpdater.on('update-downloaded', (info) => {
      console.log(`✅ Update downloaded: v${info.version} — will install on restart`);
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('update-downloaded', info.version);
      }
    });

    autoUpdater.on('error', (err) => {
      console.warn('⚠️ Auto-update error:', err.message);
    });

    // Check for updates 3 seconds after launch (non-blocking)
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(err => {
        console.warn('⚠️ Update check failed:', err.message);
      });
    }, 3000);

    // Re-check every 30 minutes while app is running
    setInterval(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 30 * 60 * 1000);
  }

  // ─── IPC: Force install update now ─────────────────────────
  ipcMain.on('install-update-now', (event) => {
    if (!isTrustedMainSender(event)) return;
    if (autoUpdater) {
      autoUpdater.quitAndInstall(false, true);
    }
  });

  // Global Hotkeys
  globalShortcut.register('CommandOrControl+Shift+H', toggleOverlay);
  globalShortcut.register('CommandOrControl+Shift+P', panicHide);

  // Ctrl+Shift+Q = Emergency instant quit / terminate app completely
  globalShortcut.register('CommandOrControl+Shift+Q', () => {
    console.log('[System] Emergency Quit shortcut triggered (Ctrl+Shift+Q)');
    app.quit();
  });

  // Ctrl+Shift+A = Fresh single-shot analyze (always clears buffer)
  globalShortcut.register('CommandOrControl+Shift+A', () => {
    if (mainWindow && mainWindow.webContents) {
      mainWindow.webContents.send('analyze-screen-fresh');
    }
  });

  // Ctrl+Shift+S = Add screenshot to current problem (multi-screenshot mode)
  globalShortcut.register('CommandOrControl+Shift+S', () => {
    if (mainWindow && mainWindow.webContents) {
      mainWindow.webContents.send('analyze-screen-add');
    }
  });

  globalShortcut.register('CommandOrControl+Shift+G', () => {
    if (mainWindow && mainWindow.webContents) {
      mainWindow.webContents.send('cycle-stealth');
    }
  });

  globalShortcut.register('Alt+Up', () => {
    if (mainWindow) {
      const workArea = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
      const [winW] = mainWindow.getSize();
      const targetX = Math.round(workArea.x + (workArea.width - winW) / 2);
      const targetY = workArea.y + 12;
      mainWindow.setPosition(targetX, targetY);
      scheduleSaveBounds();
    }
  });

  globalShortcut.register('Alt+Left', () => {
    if (mainWindow) {
      const bounds = mainWindow.getBounds();
      const workArea = screen.getDisplayMatching(bounds).workArea;
      mainWindow.setPosition(workArea.x + 20, bounds.y);
      scheduleSaveBounds();
    }
  });

  globalShortcut.register('Alt+Right', () => {
    if (mainWindow) {
      const bounds = mainWindow.getBounds();
      const workArea = screen.getDisplayMatching(bounds).workArea;
      const [winW] = mainWindow.getSize();
      mainWindow.setPosition(workArea.x + workArea.width - winW - 20, bounds.y);
      scheduleSaveBounds();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
