/* ═══════════════════════════════════════════════════════════════════
   CocoAI — Preload Bridge
   Secure IPC bridge: Main ↔ Renderer for AI, Audio, and Window
   ═══════════════════════════════════════════════════════════════════ */

const { contextBridge, ipcRenderer } = require('electron');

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
  onCycleStealth: (callback) => {
    ipcRenderer.on('cycle-stealth', () => callback());
  },

  // ─── API Keys & Metadata ──────────────────────────────────────
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getApiKeys: () => ipcRenderer.invoke('get-api-keys'),
  getCerebrasModels: () => ipcRenderer.invoke('get-cerebras-models'),
  openExternal: (url) => ipcRenderer.send('open-external', url),


  // ─── Text AI (Streaming: Cerebras → Groq → Gemini) ────────────
  streamAI: (question, model, context, requestId, keys) => {
    ipcRenderer.send('ai-stream-request', { question, model, context, requestId, keys });
  },
  abortAI: () => {
    ipcRenderer.send('ai-stream-abort');
  },
  onAIChunk: (callback) => {
    ipcRenderer.on('ai-stream-chunk', (event, data) => callback(data));
  },
  onAIDone: (callback) => {
    ipcRenderer.on('ai-stream-done', (event, data) => callback(data));
  },
  onAIError: (callback) => {
    ipcRenderer.on('ai-stream-error', (event, data) => callback(data));
  },
  onAIAborted: (callback) => {
    ipcRenderer.on('ai-stream-aborted', (event, data) => callback(data));
  },
  onAIFallback: (callback) => {
    ipcRenderer.on('ai-stream-fallback', (event, data) => callback(data));
  },

  // ─── Events from Main Process ─────────────────────────────────
  // Ctrl+Shift+A: Fresh single-shot analyze (always clears buffer)
  onAnalyzeScreenFresh: (callback) => {
    ipcRenderer.on('analyze-screen-fresh', () => callback());
  },
  // Ctrl+Shift+S: Add screenshot to current problem (multi-screenshot mode)
  onAnalyzeScreenAdd: (callback) => {
    ipcRenderer.on('analyze-screen-add', () => callback());
  },
  captureScreen: () => ipcRenderer.invoke('capture-screen'),
  getSystemAudioSourceId: () => ipcRenderer.invoke('get-system-audio-source-id'),

  // ─── Auto-Update ──────────────────────────────────────────────
  onUpdateAvailable: (callback) => {
    ipcRenderer.on('update-available', (event, version) => callback(version));
  },
  onUpdateDownloaded: (callback) => {
    ipcRenderer.on('update-downloaded', (event, version) => callback(version));
  },
  installUpdateNow: () => ipcRenderer.send('install-update-now'),

  // ─── Auth Sync ────────────────────────────────────────────────
  onAuthSynced: (callback) => {
    ipcRenderer.on('auth-session-synced', (event, sessionData) => callback(sessionData));
  },

  // ─── Identify ─────────────────────────────────────────────────
  isElectron: true,
});
