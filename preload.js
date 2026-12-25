/* ═══════════════════════════════════════════════════════════════════
   CocoAI — Preload Bridge
   Secure IPC bridge: Main ↔ Renderer for AI, Audio, and Window
   ═══════════════════════════════════════════════════════════════════ */

const { contextBridge, ipcRenderer } = require('electron');

function subscribeIpc(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('electronAPI', {
  // ─── Window Management ────────────────────────────────────────
  minimizeApp: () => ipcRenderer.send('minimize-app'),
  toggleMaximizeApp: () => ipcRenderer.send('toggle-maximize-app'),
  closeApp: () => ipcRenderer.send('close-app'),
  toggleWindow: () => ipcRenderer.send('toggle-window'),
  setIgnoreMouseEvents: (ignore, options) => {
    ipcRenderer.send('set-ignore-mouse-events', ignore, options);
  },
  setOpacity: (opacity) => ipcRenderer.send('set-opacity', opacity),
  moveToEdge: (edge) => ipcRenderer.send('move-to-edge', edge),

  // ─── Stealth Mode Controls ───────────────────────────────────
  setWindowSize: (width, height) => ipcRenderer.send('set-window-size', { width, height }),
  setClickthrough: (enabled) => ipcRenderer.send('set-clickthrough', enabled),
  onCycleStealth: (callback) => subscribeIpc('cycle-stealth', () => callback()),

  // ─── API Keys & Metadata ──────────────────────────────────────
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getApiKeys: () => ipcRenderer.invoke('get-api-keys'),
  getCerebrasModels: () => ipcRenderer.invoke('get-cerebras-models'),
  openExternal: (url) => ipcRenderer.send('open-external', url),


  // ─── Text / Vision AI (Broker SSE or local fallback) ──────────
  streamAI: (question, model, context, requestId, keys, options) => {
    const payload = { question, model, context, requestId, keys };
    if (options && typeof options === 'object') {
      if (options.mode) payload.mode = options.mode;
      if (Array.isArray(options.images)) payload.images = options.images;
    }
    ipcRenderer.send('ai-stream-request', payload);
  },
  abortAI: () => {
    ipcRenderer.send('ai-stream-abort');
  },
  onAIChunk: (callback) => subscribeIpc('ai-stream-chunk', (data) => callback(data)),
  onAIDone: (callback) => subscribeIpc('ai-stream-done', (data) => callback(data)),
  onAIError: (callback) => subscribeIpc('ai-stream-error', (data) => callback(data)),
  onAIAborted: (callback) => subscribeIpc('ai-stream-aborted', (data) => callback(data)),
  onAIFallback: (callback) => subscribeIpc('ai-stream-fallback', (data) => callback(data)),

  // ─── Events from Main Process ─────────────────────────────────
  // Ctrl+Shift+A: Fresh single-shot analyze (always clears buffer)
  onAnalyzeScreenFresh: (callback) => subscribeIpc('analyze-screen-fresh', () => callback()),
  // Ctrl+Shift+S: Add screenshot to current problem (multi-screenshot mode)
  onAnalyzeScreenAdd: (callback) => subscribeIpc('analyze-screen-add', () => callback()),
  captureScreen: () => ipcRenderer.invoke('capture-screen'),
  getSystemAudioSourceId: () => ipcRenderer.invoke('get-system-audio-source-id'),

  // ─── Auto-Update ──────────────────────────────────────────────
  onUpdateAvailable: (callback) => subscribeIpc('update-available', (version) => callback(version)),
  onUpdateDownloaded: (callback) => subscribeIpc('update-downloaded', (version) => callback(version)),
  installUpdateNow: () => ipcRenderer.send('install-update-now'),

  // ─── Auth Sync & Token Broker (Phase B) ───────────────────────
  onAuthSynced: (callback) => subscribeIpc('auth-session-synced', (sessionData) => callback(sessionData)),
  brokerGetStatus: () => ipcRenderer.invoke('broker-get-status'),
  brokerRefreshProfile: () => ipcRenderer.invoke('broker-refresh-profile'),
  brokerRequestDeepgramToken: () => ipcRenderer.invoke('broker-request-deepgram-token'),
  brokerExchangeCode: (code) => ipcRenderer.invoke('broker-exchange-code', code),
  brokerSignOut: () => ipcRenderer.invoke('broker-sign-out'),

  // ─── Identify ─────────────────────────────────────────────────
  isElectron: true,
});
