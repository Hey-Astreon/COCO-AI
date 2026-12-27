/* ═════════════════════════════════════════════════════════════
   CocoAI — Application Logic
   Real AI answers via Cerebras + Live audio via Deepgram
   ═════════════════════════════════════════════════════════════ */

'use strict';

// ─── State ────────────────────────────────────────────────────
const state = {
  micActive: false,
  sessionTime: 0,
  messageCount: 0,
  autoScroll: true,
  streamScrollPaused: false,
  fontSize: 12.5,
  lastAnswer: '',
  currentModel: 'gpt-oss-120b',
  apiKeys: { cerebras: '', deepgram: '', gemini: '', nvidia: '', groq: '' },
  resume: '',
  jobDescription: '',
  activeTab: 'answers',           // 'answers' | 'transcript',
  audioMode: 'interviewer', // 'interviewer' (System Audio Loopback) | 'both' | 'candidate'
  transcriptHistory: [],  // { role, text } for AI context
  deepgramService: null,
  interimTranscriptEl: null, // For updating interim results
  replayMode: false,
  savedStateBeforeReplay: null,
  stealthMode: 'full', // 'full' | 'compact' | 'ghost'
  // Multi-screenshot buffer for long scrollable problems
  screenshotBuffer: [],        // Array of base64 image data URLs
  screenshotBufferTimer: null, // Timer to auto-clear buffer after inactivity
  lastScreenshotCardId: null,  // Track the card to update with re-analysis
  isAnalyzing: false,          // Guard: prevent concurrent analyzeScreen() calls
  // Token Broker Phase B state (never stores Supabase access_token/refresh_token in renderer)
  brokerEnabled: false,
  brokerLegacyAllowed: false,
  brokerAuthenticated: false,
  brokerUser: null,
  brokerProfile: null,
};

const visionStreamCallbacks = new Map();

// ─── DOM Refs ─────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const els = {
  opacitySlider: $('opacitySlider'),
  opacityValue: $('opacityValue'),
  mainContainer: $('mainContainer'),
  answersFeed: $('answersFeed'),
  transcriptFeed: $('transcriptFeed'),
  askInput: $('askInput'),
  micBtn: $('micBtn'),
  micIcon: $('micIcon'),
  statusBadge: $('statusBadge'),
  statusDot: document.querySelector('.status-dot'),
  statusText: $('statusText'),
  autoScrollCheck: $('autoScrollCheck'),
  typingIndicator: $('typingIndicator'),
  toast: $('toast'),
  modelSelect: $('modelSelect'),
  stealthBtn: $('stealthBtn'),
  stealthLabel: $('stealthLabel'),
  // Cached audio wave bar refs — queried once to avoid 60x/sec DOM lookups
  waveBar1: null,
  waveBar2: null,
  waveBar3: null,
  audioLevelVisualizer: null,
};

// ─── Initialization ────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  // Cache audio wave bar refs once — these are queried on every audio frame
  els.waveBar1 = $('waveBar1');
  els.waveBar2 = $('waveBar2');
  els.waveBar3 = $('waveBar3');
  els.audioLevelVisualizer = $('audioLevelVisualizer');

  initOpacitySlider();
  initFontSizeSlider();
  initHotkeys();
  initAutoScroll();
  initModelSelector();
  startSessionTimer();
  await initElectronBridge();
  loadSettings();
  initDeepgram();
  initDragAndDrop();
  updateDesktopAccountUI();

  // Drawer backdrop click handlers (kept out of inline HTML div onclick for a11y)
  const drawerOverlay = $('drawerOverlay');
  if (drawerOverlay) drawerOverlay.addEventListener('click', toggleSettings);
  const profileOverlay = $('profileDrawerOverlay');
  if (profileOverlay) profileOverlay.addEventListener('click', toggleProfileDrawer);
});

// ─── Electron Bridge ──────────────────────────────────────────
async function initElectronBridge() {
  if (window.electronAPI) {
    // Load Token Broker status first (never returns access_token/refresh_token to renderer)
    if (window.electronAPI.brokerGetStatus) {
      try {
        const status = await window.electronAPI.brokerGetStatus();
        state.brokerEnabled = Boolean(status && status.enabled);
        state.brokerLegacyAllowed = Boolean(status && status.legacySessionAllowed);
        state.brokerAuthenticated = Boolean(status && status.authenticated);
        state.brokerUser = status ? (status.user || null) : null;
        state.brokerProfile = status ? (status.profile || null) : null;
        if (state.brokerAuthenticated && window.electronAPI.brokerRefreshProfile) {
          window.electronAPI.brokerRefreshProfile().then((refreshed) => {
            if (refreshed && refreshed.ok && refreshed.authenticated) {
              state.brokerUser = refreshed.user || state.brokerUser;
              state.brokerProfile = refreshed.profile || state.brokerProfile;
              updateDesktopAccountUI();
            }
          }).catch(() => {});
        }
      } catch (e) {
        console.warn('[Broker] Failed to load status:', e);
      }
    }

    // Get local fallback API keys from main process (returns empty when broker session is active)
    if (!state.brokerAuthenticated) {
      try {
        state.apiKeys = await window.electronAPI.getApiKeys();
        console.log('✨ API keys loaded:', {
          cerebras: state.apiKeys.cerebras ? '✅ Set' : '❌ Missing',
          deepgram: state.apiKeys.deepgram ? '✅ Set' : '❌ Missing',
        });
      } catch (e) {
        console.error('Failed to get API keys:', e);
      }
    } else {
      state.apiKeys = { cerebras: '', deepgram: '', gemini: '', nvidia: '', groq: '' };
    }

    if (window.electronAPI.getAppVersion) {
      try {
        const ver = await window.electronAPI.getAppVersion();
        const badge = $('appVersionBadge');
        if (badge && ver) badge.textContent = `CocoAI v${ver} (Windows)`;
      } catch (_) {}
    }

    // Listen for AI streaming events (route broker vision streams by requestId)
    window.electronAPI.onAIChunk((data) => {
      const vision = data && visionStreamCallbacks.get(data.requestId);
      if (vision) { vision.onChunk(data.chunk, data.fullText); return; }
      handleAIChunk(data);
    });
    window.electronAPI.onAIDone((data) => {
      const vision = data && visionStreamCallbacks.get(data.requestId);
      if (vision) {
        visionStreamCallbacks.delete(data.requestId);
        vision.resolve(data.fullText || '');
        return;
      }
      handleAIDone(data);
    });
    window.electronAPI.onAIError((data) => {
      const vision = data && visionStreamCallbacks.get(data.requestId);
      if (vision) {
        visionStreamCallbacks.delete(data.requestId);
        vision.reject(new Error((data && data.error) || 'Vision request failed.'));
        return;
      }
      handleAIError(data);
    });
    if (window.electronAPI.onAIAborted) {
      window.electronAPI.onAIAborted((data) => {
        const vision = data && visionStreamCallbacks.get(data.requestId);
        if (vision) {
          visionStreamCallbacks.delete(data.requestId);
          vision.reject(new Error('Vision request cancelled.'));
          return;
        }
        handleAIAborted(data);
      });
    }
    if (window.electronAPI.onAIFallback) {
      window.electronAPI.onAIFallback((data) => {
        const label = data?.engine === 'gemini' ? 'Gemini' : 'Groq';
        showToast(`⚡ Switched to ${label} fallback engine`, 'warning');
        console.warn('[AI] Fallback engine active:', data);
      });
    }

    // Ctrl+Shift+A: Fresh single-shot analyze (always clears buffer first)
    window.electronAPI.onAnalyzeScreenFresh(() => {
      analyzeScreen(true);
    });

    // Ctrl+Shift+S: Add screenshot to current problem (multi-screenshot mode)
    window.electronAPI.onAnalyzeScreenAdd(() => {
      analyzeScreen(false);
    });

    // Listen for stealth cycle from main process (global hotkey)
    if (window.electronAPI.onCycleStealth) {
      window.electronAPI.onCycleStealth(() => {
        cycleStealthMode();
      });
    }

    // ─── Auto-Update Notifications ─────────────────────────────
    if (window.electronAPI.onUpdateAvailable) {
      window.electronAPI.onUpdateAvailable((version) => {
        showToast(`🆕 Update v${version} found — downloading...`, 'success');
      });
    }
    if (window.electronAPI.onUpdateDownloaded) {
      window.electronAPI.onUpdateDownloaded((version) => {
        showToast(`✅ Update v${version} ready! Restart to apply.`, 'success');
        // Show a persistent update banner at top of answers feed
        const banner = document.createElement('div');
        banner.className = 'qa-card';
        banner.style.cssText = 'border: 1px solid #2ed573; background: rgba(46,213,115,0.08);';
        banner.innerHTML = `
          <div class="qa-answer" style="padding: 10px 14px;">
            <div class="qa-a-text" style="display: flex; align-items: center; justify-content: space-between; gap: 10px;">
              <span>🆕 <strong>Coco AI v${escHtml(String(version))}</strong> is ready to install!</span>
              <button class="btn-restart-update" onclick="triggerRestartAndUpdate(this)">
                Restart &amp; Update
              </button>
            </div>
          </div>
        `;
        els.answersFeed.prepend(banner);
      });
    }

    console.log('✨ CocoAI running in Electron (stealth mode active)');
  } else {
    console.log('✨ CocoAI running in browser (demo mode)');
  }
}

async function fetchBrokerDeepgramJwt() {
  if (!window.electronAPI || !window.electronAPI.brokerRequestDeepgramToken) {
    throw new Error('Audio token service unavailable.');
  }
  const res = await window.electronAPI.brokerRequestDeepgramToken();
  if (!res || !res.ok || !res.access_token) {
    throw new Error((res && res.error) || 'Unable to start audio session.');
  }
  if (state.brokerProfile && Number.isFinite(res.remaining_minutes)) {
    state.brokerProfile = { ...state.brokerProfile, audio_minutes_remaining: res.remaining_minutes };
    updateDesktopAccountUI();
  }
  return res.access_token;
}

function attachDeepgramCallbacks(service) {
  service.setContext(state.resume, state.jobDescription);

  // Handle transcription results — add to transcript feed & accumulate utterance
  service.onTranscript = (text, isFinal, speaker, speechFinal) => {
    if (isFinal) {
      // Final chunk — add to transcript feed
      addTranscriptEntry(speaker, text);

      // Notify badge if user is on answers tab
      if (state.activeTab !== 'transcript') {
        const badge = $('badgeTranscript');
        if (badge) badge.classList.add('visible');
      }

      // Store in history for AI context (capped at max 50 to prevent memory leaks over long sessions)
      state.transcriptHistory.push({ role: speaker, text });
      if (state.transcriptHistory.length > 50) {
        state.transcriptHistory.shift();
      }

      // Clear interim element
      if (state.interimTranscriptEl) {
        state.interimTranscriptEl.remove();
        state.interimTranscriptEl = null;
      }
    } else {
      // Interim result — show live updating text
      showInterimTranscript(text);
    }
  };

  // UtteranceEnd fires ONLY after speaker fully stops talking (2000ms silence).
  // The utterance has already passed ALL Golden Layer guards inside deepgram.js
  // (_handleTranscript gates: 4-word minimum + trailing connector word check).
  // Do NOT call isQuestion() again here — it is pre-filtered at the source.
  service.onUtteranceEnd = (fullUtterance) => {
    // Utterance is already validated — fire AI immediately, no redundant re-check
    showToast('❓ Question detected — generating answer...', 'success');
    addQACard(fullUtterance);
  };

  // Live Audio Level Visualizer — updates 3 wave bars in header matching voice volume
  service.onAudioLevel = (level) => {
    updateAudioLevelMeter(level);
  };

  // Handle status changes
  service.onStatusChange = (status) => {
    switch (status) {
      case 'connecting':
        updateStatus('connecting', 'Connecting...');
        break;
      case 'listening':
        updateStatus('listening', 'Listening');
        els.micBtn.classList.add('active');
        state.micActive = true;
        if ($('waveformBar')) $('waveformBar').classList.add('listening');
        if ($('waveformLabel')) $('waveformLabel').textContent = 'Capturing audio...';
        document.querySelectorAll('#waveformBar .wave-bar').forEach(b => b.style.animationPlayState = 'running');
        break;
      case 'paused':
        updateStatus('paused', 'Paused');
        els.micBtn.classList.remove('active');
        state.micActive = false;
        if ($('waveformBar')) $('waveformBar').classList.remove('listening');
        if ($('waveformLabel')) $('waveformLabel').textContent = 'Audio paused';
        document.querySelectorAll('#waveformBar .wave-bar').forEach(b => b.style.animationPlayState = 'paused');
        updateAudioLevelMeter(0);
        break;
      case 'error':
        updateStatus('error', 'Error');
        els.micBtn.classList.remove('active');
        state.micActive = false;
        if ($('waveformBar')) $('waveformBar').classList.remove('listening');
        if ($('waveformLabel')) $('waveformLabel').textContent = 'Audio error — check mic or key';
        document.querySelectorAll('#waveformBar .wave-bar').forEach(b => b.style.animationPlayState = 'paused');
        updateAudioLevelMeter(0);
        break;
    }
  };

  service.onWarning = (msg) => {
    showToast('⚠️ ' + msg, 'warning');
  };

  // Handle errors
  service.onError = (err) => {
    console.error('[Deepgram] Error:', err);
    let msg = err.message || 'Connection failed';
    if (msg.includes('Could not start audio source') || msg.includes('NotReadableError')) {
      msg = 'Microphone permission denied or device busy. Please check Windows Privacy Settings.';
    } else if (msg.includes('401') || msg.includes('Invalid credentials')) {
      msg = state.brokerAuthenticated
        ? 'Audio session expired. Click Mic to reconnect.'
        : 'Invalid Deepgram API Key. Please update your API Key in Settings ⚙️';
    }
    showToast('🎙 Audio error: ' + msg, 'error');
  };
}

// ─── Deepgram Audio Service ────────────────────────────────────
function initDeepgram() {
  if (typeof DeepgramService === 'undefined') {
    console.warn('[Deepgram] DeepgramService not loaded');
    return;
  }

  if (state.brokerAuthenticated) {
    // Broker mode requests a short-lived JWT on mic start/reconnect (never uses a master key).
    state.deepgramService = new DeepgramService('', {
      authMode: 'bearer',
      tokenProvider: fetchBrokerDeepgramJwt,
    });
    attachDeepgramCallbacks(state.deepgramService);
    updateStatus('idle', 'Ready');
    return;
  }

  if (!state.apiKeys.deepgram) {
    console.warn('[Deepgram] No API key — audio disabled');
    updateStatus('idle', 'No API Key');
    return;
  }

  state.deepgramService = new DeepgramService(state.apiKeys.deepgram, { authMode: 'token' });
  attachDeepgramCallbacks(state.deepgramService);
  updateStatus('idle', 'Ready');
}

function showInterimTranscript(text) {
  if (!state.interimTranscriptEl) {
    state.interimTranscriptEl = document.createElement('div');
    state.interimTranscriptEl.className = 'transcript-entry interviewer interim';
    state.interimTranscriptEl.innerHTML = `
      <div class="transcript-avatar interviewer-avatar">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
      </div>
      <div class="transcript-bubble">
        <div class="transcript-badges">
          <span class="badge badge-interviewer">Interviewer</span>
          <span class="badge badge-interim">Live</span>
        </div>
        <div class="transcript-text interim-text"></div>
      </div>
    `;
    els.transcriptFeed.appendChild(state.interimTranscriptEl);
  }

  const textEl = state.interimTranscriptEl.querySelector('.interim-text');
  if (textEl) textEl.textContent = text;
  scrollToBottom(els.transcriptFeed);
}

function updateStatus(type, text) {
  const dot = els.statusDot;
  const label = els.statusText;

  dot.className = 'status-dot ' + type;
  label.textContent = text;

  if (type === 'listening') {
    label.style.color = 'var(--accent-secondary)';
  } else if (type === 'error') {
    label.style.color = 'var(--accent-danger)';
  } else {
    label.style.color = 'var(--text-muted)';
  }
}

function triggerRestartAndUpdate(btn) {
  if (btn) {
    btn.disabled = true;
    btn.classList.add('updating');
    btn.innerHTML = '<span class="btn-restart-spinner"></span> Restarting...';
  }
  showToast('🔄 Installing update & restarting Coco AI...', 'success');
  setTimeout(() => {
    window.electronAPI?.installUpdateNow?.();
  }, 180);
  setTimeout(() => {
    if (btn && btn.disabled) {
      btn.disabled = false;
      btn.classList.remove('updating');
      btn.textContent = 'Restart & Update';
    }
  }, 8000);
}

// ─── Live Audio Level Visualizer Meter ─────────────────────────
// Uses cached refs (els.waveBar1/2/3) — avoids DOM lookup 60x/sec
function updateAudioLevelMeter(level) {
  const container = els.audioLevelVisualizer;
  const bar1 = els.waveBar1;
  const bar2 = els.waveBar2;
  const bar3 = els.waveBar3;

  if (!container || !bar1 || !bar2 || !bar3) return;

  if (state.micActive && level > 3) {
    container.classList.add('active');
    const h1 = Math.max(3, Math.min(12, Math.round(level * 0.12)));
    const h2 = Math.max(3, Math.min(14, Math.round(level * 0.16)));
    const h3 = Math.max(3, Math.min(10, Math.round(level * 0.09)));
    bar1.style.height = `${h1}px`;
    bar2.style.height = `${h2}px`;
    bar3.style.height = `${h3}px`;
  } else {
    container.classList.remove('active');
    bar1.style.height = '3px';
    bar2.style.height = '3px';
    bar3.style.height = '3px';
  }
}

// ─── 1-Click Post-Interview Session Markdown Exporter ──────────
function exportSessionMarkdown() {
  const now = new Date();
  const dateStr = now.toLocaleDateString();
  const timeStr = now.toLocaleTimeString();

  let md = `# ✨ CocoAI — Interview Session Log\n\n`;
  md += `**Date:** ${dateStr} at ${timeStr}\n`;
  md += `**AI Model Used:** ${state.currentModel || 'gpt-oss-120b'}\n`;
  md += `**Resume Context Active:** ${state.resume ? 'Yes (Parsed)' : 'No'}\n\n`;
  md += `---\n\n`;

  // 1. Q&A Solutions
  md += `## ⚡ AI Q&A Solutions & Code Blocks\n\n`;
  const cards = els.answersFeed.querySelectorAll('.qa-card');
  if (cards.length === 0) {
    md += `*No AI questions analyzed in this session.*\n\n`;
  } else {
    cards.forEach((card, index) => {
      const qText = card.querySelector('.qa-q-text')?.textContent || '';
      const aText = card.querySelector('.qa-a-text')?.innerText || '';
      const time = card.querySelector('.qa-time')?.textContent || '';

      md += `### ${index + 1}. Question (${time})\n`;
      md += `**Question:** ${qText}\n\n`;
      md += `**Solution:**\n${aText}\n\n`;
      md += `---\n\n`;
    });
  }

  // 2. Transcript Log
  md += `## 🎙️ Live Speech Transcript History\n\n`;
  const entries = els.transcriptFeed.querySelectorAll('.transcript-entry');
  if (entries.length === 0) {
    md += `*No speech transcript captured in this session.*\n\n`;
  } else {
    entries.forEach((entry) => {
      const isInterviewer = entry.classList.contains('interviewer');
      const speaker = isInterviewer ? 'Interviewer' : 'Candidate';
      const text = entry.querySelector('.transcript-text')?.textContent || '';
      const time = entry.querySelector('.transcript-time')?.textContent || '';

      md += `- **[${speaker} - ${time}]**: ${text}\n`;
    });
  }

  // Trigger browser blob download
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const fileNameDate = now.toISOString().slice(0, 10);
  a.download = `CocoAI_Interview_Session_${fileNameDate}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  showToast('📄 Session exported to Markdown!', 'success');
}

// ─── Model Selector ────────────────────────────────────────────
async function initModelSelector() {
  // Wire the hidden backing input's change event to update state
  const modelInput = $('modelSelect');
  if (modelInput) {
    modelInput.addEventListener('change', () => {
      state.currentModel = modelInput.value;
    });
  }

  // Models known to be deprecated or end-of-life — shown with a warning badge
  // and made unselectable so the user is never accidentally locked onto them.
  const DEPRECATED_MODELS = [
    'glm-4.7',
    'glm-4-7',
    'zai-glm-4.7',
    'gemma-4-31b',
  ];

  // Preferred default: best active coding/reasoning model
  const PREFERRED_DEFAULT = 'gpt-oss-120b';

  if (window.electronAPI) {
    try {
      let models = await window.electronAPI.getCerebrasModels();
      
      // Ensure active high-speed models are always present (routed seamlessly through Groq LPUs)
      const CORE_MODELS = ['gpt-oss-120b', 'qwen-3.8-27b', 'openai/gpt-oss-20b'];
      CORE_MODELS.forEach(coreModel => {
        if (!models.includes(coreModel)) {
          models.unshift(coreModel);
        }
      });

      if (models && models.length > 0) {
        const dropdown = $('modelSelectDropdown');
        if (dropdown) {
          dropdown.innerHTML = '';
          let firstActive = null;

          models.forEach((modelId) => {
            const isDeprecated = DEPRECATED_MODELS.some(d =>
              modelId.toLowerCase().includes(d.toLowerCase())
            );

            let emoji = '👾';
            if (modelId.includes('llama'))  emoji = '⚡';
            else if (modelId.includes('qwen'))   emoji = '🧠';
            else if (modelId.includes('gpt'))    emoji = '🚀';
            else if (modelId.includes('gemma'))  emoji = '💎';
            else if (modelId.includes('glm'))    emoji = '⚠️';

            const div = document.createElement('button');
            div.type = 'button';
            div.setAttribute('role', 'option');
            div.setAttribute('aria-selected', 'false');

            if (isDeprecated) {
              // Deprecated: show warning badge, disable selection
              div.className = 'custom-option deprecated';
              div.dataset.value = modelId;
              div.setAttribute('aria-disabled', 'true');
              div.title = `⚠️ ${modelId} is deprecated and will be removed soon. Do not use.`;
              div.innerHTML = `<span style="text-decoration:line-through;opacity:0.45">${emoji} ${escHtml(modelId)}</span> <span class="deprecated-badge">⚠️ Deprecated</span>`;
              // Block selection entirely
              div.onclick = (e) => {
                e.stopPropagation();
                showToast(`⚠️ ${modelId} is deprecated — please choose another model.`, 'error');
              };
            } else {
              div.className = 'custom-option';
              div.dataset.value = modelId;
              div.textContent = `${emoji} ${modelId}`;
              div.onclick = () => selectCustomOption('modelSelectWrapper', div);
              if (!firstActive) firstActive = modelId;
            }

            dropdown.appendChild(div);
          });

          // Prefer gpt-oss-120b, then fall back to first non-deprecated model
          const bestDefault = models.includes(PREFERRED_DEFAULT)
            ? PREFERRED_DEFAULT
            : firstActive || models[0];

          state.currentModel = bestDefault;
          syncCustomSelect('modelSelectWrapper', bestDefault);
          console.log(`✨ Dynamic models loaded. Active: ${state.currentModel}`);
        }
      }
    } catch (e) {
      console.warn('Failed to load Cerebras models dynamically, using defaults:', e);
    }
  }
}


// ─── Opacity Slider ────────────────────────────────────────────
function initOpacitySlider() {
  const toolbarSlider = els.opacitySlider;
  const settingsSlider = $('settingOpacitySlider');
  const settingsValue = $('settingOpacityValue');
  const sliders = [toolbarSlider, settingsSlider].filter(Boolean);
  if (sliders.length === 0) return;

  const updateSlider = (val) => {
    const pct = String(val);
    if (els.opacityValue) els.opacityValue.textContent = pct + '%';
    if (settingsValue) settingsValue.textContent = pct + '%';

    sliders.forEach((s) => {
      s.value = pct;
      s.style.setProperty('--value', pct + '%');
      s.style.background = `linear-gradient(to right,
        var(--accent-primary) 0%,
        var(--accent-primary) ${pct}%,
        rgba(255,255,255,0.15) ${pct}%
      )`;
    });

    if (window.electronAPI) {
      window.electronAPI.setOpacity(Number(pct) / 100);
    } else {
      document.body.style.opacity = (Number(pct) / 100).toFixed(2);
    }
  };

  sliders.forEach((s) => s.addEventListener('input', (e) => updateSlider(e.target.value)));
  updateSlider(toolbarSlider ? toolbarSlider.value : 85);
}

// ─── Answer Font Size Slider ───────────────────────────────────
function applyFontSize(px, persist = true) {
  const num = Math.max(12, Math.min(18, Math.round(Number(px) * 2) / 2));
  if (Number.isNaN(num)) return;
  state.fontSize = num;
  document.documentElement.style.setProperty('--answer-font-size', `${num}px`);

  const slider = $('settingFontSizeSlider');
  const valEl = $('settingFontSizeValue');
  if (slider) {
    slider.value = String(num);
    const pct = ((num - 12) / (18 - 12)) * 100;
    slider.style.setProperty('--value', `${pct}%`);
    slider.style.background = `linear-gradient(to right,
      var(--accent-primary) 0%,
      var(--accent-primary) ${pct}%,
      rgba(255,255,255,0.15) ${pct}%
    )`;
  }
  if (valEl) valEl.textContent = `${num}px`;
  if (persist) {
    try { localStorage.setItem('cocoai_font_size', String(num)); } catch (_) {}
  }
}

function initFontSizeSlider() {
  const slider = $('settingFontSizeSlider');
  const stored = parseFloat(localStorage.getItem('cocoai_font_size'));
  const initial = !Number.isNaN(stored) ? stored : 12.5;
  applyFontSize(initial, false);
  if (slider) {
    slider.addEventListener('input', (e) => applyFontSize(e.target.value, true));
  }
}

// ─── Auto-scroll ────────────────────────────────────────────────
function initAutoScroll() {
  els.autoScrollCheck.addEventListener('change', () => {
    state.autoScroll = els.autoScrollCheck.checked;
    if (state.autoScroll) {
      state.streamScrollPaused = false;
      scrollToBottom(els.answersFeed);
    }
  });

  if (els.answersFeed) {
    els.answersFeed.addEventListener('scroll', () => {
      const el = els.answersFeed;
      const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      state.streamScrollPaused = distFromBottom > 48;
    });
  }
}

function scrollToBottom(el, force = false) {
  if (!el) return;
  const pausedForFeed = (el === els.answersFeed) && state.streamScrollPaused;
  if (force || (state.autoScroll && !pausedForFeed)) {
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }
}

function autoFollowAnswers() {
  if (state.autoScroll && !state.streamScrollPaused && els.answersFeed) {
    els.answersFeed.scrollTop = els.answersFeed.scrollHeight;
  }
}

// ─── Session Timer ─────────────────────────────────────────────
let sessionTimerId = null;
function startSessionTimer() {
  if (sessionTimerId) clearInterval(sessionTimerId);
  sessionTimerId = setInterval(() => { state.sessionTime++; }, 1000);
}

function getTimestamp() {
  const m = Math.floor(state.sessionTime / 60).toString().padStart(2, '0');
  const s = (state.sessionTime % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// ─── Hotkeys ────────────────────────────────────────────────────
function initHotkeys() {
  document.addEventListener('keydown', e => {
    const ctrl = e.ctrlKey;
    const shift = e.shiftKey;
    const key = e.key.toLowerCase();

    if (!window.electronAPI) {
      if (ctrl && shift && key === 'h') {
        e.preventDefault();
        toggleVisibility();
      }
      if (ctrl && shift && key === 'a') {
        e.preventDefault();
        analyzeScreen();
      }
      if (ctrl && shift && key === 'g') {
        e.preventDefault();
        cycleStealthMode();
      }
    }
    if (ctrl && !shift && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      applyFontSize((state.fontSize || 12.5) + 1);
      showToast(`🔠 Font size: ${state.fontSize}px`, 'info', 1400);
      return;
    }
    if (ctrl && !shift && e.key === '-') {
      e.preventDefault();
      applyFontSize((state.fontSize || 12.5) - 1);
      showToast(`🔡 Font size: ${state.fontSize}px`, 'info', 1400);
      return;
    }
    if (ctrl && !shift && e.key === '0') {
      e.preventDefault();
      applyFontSize(12.5);
      showToast('↺ Font size reset: 12.5px', 'info', 1400);
      return;
    }
    if (key === 'escape') {
      const settingsDrawer = $('settingsDrawer');
      const profileDrawer = $('profileDrawer');
      if (settingsDrawer && settingsDrawer.classList.contains('open')) {
        toggleSettings();
      } else if (profileDrawer && profileDrawer.classList.contains('open')) {
        toggleProfileDrawer();
      } else if (els.askInput) {
        els.askInput.focus();
      }
    }
  });
}

// ─── Toggle Visibility ─────────────────────────────────────────
let isVisible = true;
function toggleVisibility() {
  isVisible = !isVisible;
  els.mainContainer.style.opacity = isVisible ? '1' : '0';
  els.mainContainer.style.pointerEvents = isVisible ? 'all' : 'none';
  showToast(isVisible ? '👁 Overlay visible' : '🙈 Overlay hidden', 'success');
}

// ─── Tab Switching ─────────────────────────────────────────────
function switchTab(tabName) {
  state.activeTab = tabName;

  // Update body class
  document.body.classList.remove('tab-answers', 'tab-transcript');
  document.body.classList.add(`tab-${tabName}`);

  // Update active button styles
  const btnAnswers = $('tabBtnAnswers');
  const btnTranscript = $('tabBtnTranscript');
  if (btnAnswers) btnAnswers.classList.toggle('active', tabName === 'answers');
  if (btnTranscript) btnTranscript.classList.toggle('active', tabName === 'transcript');

  // Clear the notification badge for this tab
  const badge = tabName === 'answers' ? $('badgeAnswers') : $('badgeTranscript');
  if (badge) badge.classList.remove('visible');

  // Auto-scroll if switching to transcript
  if (tabName === 'transcript' && state.autoScroll) {
    setTimeout(() => scrollToBottom(els.transcriptFeed), 50);
  }
}

// ─── Stealth Mode Cycling ──────────────────────────────────────
// Cycles: Full → Compact → Ghost → Full
const STEALTH_FULL_WIDTH = 850;
const STEALTH_COMPACT_WIDTH = 580;

function cycleStealthMode() {
  const body = document.body;
  const current = state.stealthMode;

  if (current === 'full') {
    // ── Full → Compact ──────────────────────────────────────
    state.stealthMode = 'compact';
    body.classList.add('compact-mode');
    body.classList.remove('ghost-mode');

    // Resize window via IPC
    if (window.electronAPI?.setWindowSize) {
      window.electronAPI.setWindowSize(STEALTH_COMPACT_WIDTH);
    }

    updateStealthButton('compact');
    showToast('📐 Compact Mode — transcript hidden', 'success');

  } else if (current === 'compact') {
    // ── Compact → Ghost ─────────────────────────────────────
    state.stealthMode = 'ghost';
    body.classList.add('ghost-mode');
    // Keep compact-mode class so transcript stays hidden

    // Enable click-through
    if (window.electronAPI?.setClickthrough) {
      window.electronAPI.setClickthrough(true);
    }

    updateStealthButton('ghost');
    showToast('👻 Ghost Mode — clicks pass through', 'success');

  } else {
    // ── Ghost → Full ────────────────────────────────────────
    state.stealthMode = 'full';
    body.classList.remove('compact-mode', 'ghost-mode');

    // Disable click-through
    if (window.electronAPI?.setClickthrough) {
      window.electronAPI.setClickthrough(false);
    }

    // Restore window size
    if (window.electronAPI?.setWindowSize) {
      window.electronAPI.setWindowSize(STEALTH_FULL_WIDTH);
    }

    // Reset inline opacity overrides from ghost
    els.mainContainer.style.opacity = '';
    els.mainContainer.style.pointerEvents = '';

    updateStealthButton('full');
    showToast('👁 Full Mode — all panels restored', 'success');
  }
}

function updateStealthButton(mode) {
  if (!els.stealthLabel) return;
  const labels = { full: 'Full', compact: 'Compact', ghost: 'Ghost' };
  els.stealthLabel.textContent = labels[mode] || 'Full';

  // Update the SVG icon
  const svg = document.getElementById('stealthIcon');
  if (!svg) return;

  if (mode === 'full') {
    // Eye open icon
    svg.innerHTML = `
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
      <circle cx="12" cy="12" r="3"/>
    `;
  } else if (mode === 'compact') {
    // Minimize/compress icon
    svg.innerHTML = `
      <polyline points="4 14 10 14 10 20"/>
      <polyline points="20 10 14 10 14 4"/>
      <line x1="14" y1="10" x2="21" y2="3"/>
      <line x1="3" y1="21" x2="10" y2="14"/>
    `;
  } else {
    // Ghost / invisible icon (eye with slash)
    svg.innerHTML = `
      <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94"/>
      <path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/>
      <line x1="1" y1="1" x2="23" y2="23"/>
    `;
  }
}

// ─── Ghost Mode Hot-Zone ───────────────────────────────────────
// In ghost mode, the window ignores mouse events but forwards hover.
// When hovering over the stealth button, temporarily allow clicks.
(function initGhostHotZone() {
  const stealthBtn = document.getElementById('stealthBtn');
  if (!stealthBtn) return;

  stealthBtn.addEventListener('mouseenter', () => {
    if (state.stealthMode === 'ghost' && window.electronAPI?.setClickthrough) {
      window.electronAPI.setClickthrough(false);
    }
  });

  stealthBtn.addEventListener('mouseleave', () => {
    if (state.stealthMode === 'ghost' && window.electronAPI?.setClickthrough) {
      window.electronAPI.setClickthrough(true);
    }
  });
})();

// ─── Mic Toggle ────────────────────────────────────────────────
async function toggleMic() {
  const { profile, tier } = getUserTierAndProfile();
  if (tier !== 'developer' && profile.audio_minutes_remaining !== undefined && profile.audio_minutes_remaining <= 0) {
    showToast('⚠️ Audio transcription limit reached. Please upgrade your plan on website.', 'error', 4000);
    return;
  }

  if (!state.deepgramService) {
    initDeepgram();
  }
  if (!state.deepgramService) {
    showToast('🎙 Audio service not initialized. Sign in or check API key.', 'error');
    return;
  }

  if (state.micActive || state.deepgramService.isListening || state.deepgramService._isStarting) {
    state.deepgramService.pause();
    showToast('🔇 Audio capture paused', 'success');
  } else {
    if (state.brokerAuthenticated) {
      try {
        const jwt = await fetchBrokerDeepgramJwt();
        state.deepgramService.setAuthToken(jwt, 'bearer');
      } catch (err) {
        updateStatus('idle', 'Ready');
        showToast('🎙 ' + (err.message || 'Unable to start audio session.'), 'error', 4500);
        return;
      }
    }
    state.deepgramService.startMicrophone(state.audioMode);
    
    if (state.audioMode === 'interviewer') {
      showToast('🎙️ Interviewer mode active (Mic Disabled)', 'success');
    } else if (state.audioMode === 'both') {
      showToast('🎙️ Mixed audio capture active', 'success');
    } else {
      showToast('🎙️ Microphone capture active', 'success');
    }
  }
}

// ─── Ask Input Handler ─────────────────────────────────────────
function handleAskKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    submitQuestion();
  }
}

// ─── Submit Question ───────────────────────────────────────────
function submitQuestion() {
  const { profile, tier } = getUserTierAndProfile();
  if (tier !== 'developer' && profile.tokens_remaining !== undefined && profile.tokens_remaining <= 0) {
    showToast('⚠️ Monthly token limit reached. Please upgrade your plan on website.', 'error', 4000);
    return;
  }

  const question = els.askInput.value.trim();
  if (!question) return;
  els.askInput.value = '';
  addQACard(question);
}

// ─── Generate Answer For Transcript Badge ──────────────────────
function generateForTranscript(badgeEl) {
  const bubble = badgeEl.closest('.transcript-bubble');
  const textEl = bubble.querySelector('.transcript-text');
  if (!textEl) return;
  const question = textEl.textContent;
  addQACard(question);
  showToast('⚡ Generating answer...', 'success');
}

// ═══════════════════════════════════════════════════════════════════
//  AI Q&A Card — Real Cerebras Streaming
// ═══════════════════════════════════════════════════════════════════

// Map to track active streaming cards by requestId
const activeCards = new Map();

async function addQACard(question) {
  state.streamScrollPaused = false;
  state.messageCount++;
  const requestId = `req-${state.messageCount}-${Date.now()}`;
  const timestamp = getTimestamp();

  // Notify badge if user is on transcript tab
  if (state.activeTab !== 'answers') {
    const badge = $('badgeAnswers');
    if (badge) badge.classList.add('visible');
  }

  // Remove welcome card if present
  const welcome = els.answersFeed.querySelector('.welcome-card');
  if (welcome) welcome.remove();

  // Create Q&A card immediately
  const card = document.createElement('div');
  card.className = 'qa-card';
  card.id = `card-${requestId}`;
  card.innerHTML = `
    <div class="qa-question">
      <span class="qa-q-label">Q</span>
      <span class="qa-q-text">${escHtml(question)}</span>
    </div>
    <div class="qa-answer">
      <div class="qa-a-label">⚡ CocoAI Answer</div>
      <div class="qa-a-text" id="answer-${requestId}">
        <div class="thinking-dots">
          <span></span><span></span><span></span>
        </div>
        <span class="thinking-text">Connecting to CocoAI...</span>
      </div>
    </div>
    <div class="qa-footer">
      <span class="qa-time">${timestamp}</span>
      <div class="qa-actions">
        <button class="qa-action-btn" onclick="copyAnswer(this)">Copy</button>
        <button class="qa-action-btn" onclick="regenerate(this, '${escAttr(question)}')">↻ Retry</button>
        <button class="qa-action-btn" onclick="thumbsUp(this)">👍</button>
      </div>
    </div>
  `;
  els.answersFeed.appendChild(card);
  scrollToBottom(els.answersFeed);

  // Store the answer element reference
  activeCards.set(requestId, {
    answerEl: $(`answer-${requestId}`),
    fullText: '',
  });

  // Send to AI via main process IPC (broker SSE when signed in, else local fallback)
  if (window.electronAPI && (state.brokerAuthenticated || state.apiKeys.cerebras || state.apiKeys.groq || state.apiKeys.gemini)) {
    window.electronAPI.streamAI(
      question,
      state.currentModel,
      { 
        transcript: state.transcriptHistory.slice(-10),
        resume: state.resume,
        jobDescription: state.jobDescription
      },
      requestId,
      state.brokerAuthenticated
        ? {}
        : {
            cerebras: state.apiKeys.cerebras || '',
            groq: state.apiKeys.groq || '',
            gemini: state.apiKeys.gemini || '',
          }
    );
  } else {
    // Demo mode (no API keys at all or not in Electron)
    if (window.electronAPI) {
      showToast('⚠️ Demo Mode active — AI service keys are not configured.', 'warning');
    }
    const answerEl = $(`answer-${requestId}`);
    answerEl.innerHTML = '<span class="cursor-blink"></span>';
    const demoAnswer = generateDemoAnswer(question);
    await streamText(answerEl, demoAnswer);
    state.lastAnswer = demoAnswer;
  }
}

// ─── AI Stream Handlers ────────────────────────────────────────

function handleAIChunk({ requestId, chunk, fullText }) {
  const cardData = activeCards.get(requestId);
  if (!cardData) return;

  const { answerEl } = cardData;

  // On first chunk, clear the thinking indicator
  if (!cardData.streaming) {
    answerEl.innerHTML = '';
    cardData.streaming = true;
  }

  // Append the new chunk directly as text
  cardData.fullText = fullText;

  // Batch DOM updates per animation frame to prevent CPU jank during rapid high-speed streaming
  if (!cardData.rafScheduled) {
    cardData.rafScheduled = true;
    requestAnimationFrame(() => {
      cardData.rafScheduled = false;
      if (activeCards.has(requestId)) {
        answerEl.innerHTML = formatAnswer(cardData.fullText) + '<span class="cursor-blink"></span>';
        autoFollowAnswers();
      }
    });
  }
}

function handleAIDone({ requestId, fullText }) {
  const cardData = activeCards.get(requestId);
  if (!cardData) return;

  const { answerEl } = cardData;
  answerEl.innerHTML = formatAnswer(fullText);
  state.lastAnswer = fullText;
  activeCards.delete(requestId);
  autoFollowAnswers();
  if (state.brokerAuthenticated && window.electronAPI && window.electronAPI.brokerRefreshProfile) {
    window.electronAPI.brokerRefreshProfile().then((res) => {
      if (res && res.ok && res.authenticated) {
        state.brokerProfile = res.profile || state.brokerProfile;
        updateDesktopAccountUI();
      }
    }).catch(() => {});
  }
}

function handleAIError({ requestId, error }) {
  const cardData = activeCards.get(requestId);
  if (!cardData) return;

  const { answerEl } = cardData;
  answerEl.innerHTML = `
    <div class="error-message">
      <span class="error-icon">⚠️</span>
      <span>${escHtml(error)}</span>
    </div>
  `;
  activeCards.delete(requestId);
  showToast('❌ AI Error: ' + error, 'error');
}

function handleAIAborted({ requestId }) {
  const cardData = activeCards.get(requestId);
  if (!cardData) return;

  const { answerEl, fullText } = cardData;
  if (answerEl) {
    answerEl.innerHTML = formatAnswer(fullText || '') + ' <span style="opacity:0.5;font-size:11px;font-style:italic;">(superceded)</span>';
  }
  activeCards.delete(requestId);
}

// ─── Format AI Answer (simple markdown) ────────────────────────
function createCodeBlockHtml(lang, codeText) {
  var displayLang = (lang && lang.trim()) ? lang.trim().toLowerCase() : 'code';
  var cleanCode = codeText.trim();
  return '<div class="code-container">' +
           '<div class="code-header">' +
             '<span class="code-lang-tag">' + escHtml(displayLang) + '</span>' +
             '<button class="code-copy-btn" onclick="copyCodeBlock(this)" title="Copy code to clipboard">' +
               '<svg class="copy-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect></svg> Copy Code' +
             '</button>' +
           '</div>' +
           '<pre class="code-block"><code>' + cleanCode + '</code></pre>' +
         '</div>';
}

function formatAnswer(text) {
  // Extract ALL code fences first, before any markdown regex runs.
  // This prevents print("****") from having its stars eaten by the bold regex.
  var stash = [];
  var html = escHtml(text);

  // 1a. Triple-backtick fenced blocks: ```lang\n...\n```
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, function(_m, lang, code) {
    var idx = stash.length;
    stash.push(createCodeBlockHtml(lang, code));
    return '\x00B' + idx + '\x00';
  });

  // 1b. Double-backtick blocks: ``lang\n...\n`` (some models output these)
  html = html.replace(/``(\w*)\n?([\s\S]*?)``/g, function(_m, lang, code) {
    var idx = stash.length;
    stash.push(createCodeBlockHtml(lang, code));
    return '\x00B' + idx + '\x00';
  });

  // 1c. Inline code: `text`
  html = html.replace(/`([^`]+)`/g, function(_m, code) {
    var idx = stash.length;
    stash.push('<code>' + code + '</code>');
    return '\x00B' + idx + '\x00';
  });

  // 2. Apply markdown on remaining (non-code) text.
  // Auto-detect ✅ checkmark answer text and wrap in bold
  html = html.replace(/(✅[^\n<]+)/g, '<strong>$1</strong>');

  // Use .+? (one-or-more) not .*? (zero-or-more) to avoid matching empty ** **
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  // Generate list items with distinct class markers BEFORE wrapping
  html = html.replace(/^[\-\*] (.+)$/gm, '<li class="ul-item">$1</li>');
  html = html.replace(/^\d+\. (.+)$/gm, '<li class="ol-item">$1</li>');
  // Wrap each group separately so numbered lists go into <ol>, not <ul>
  html = html.replace(/(<li class="ul-item">.*?<\/li>\n?)+/gs, m => '<ul>' + m + '</ul>');
  html = html.replace(/(<li class="ol-item">.*?<\/li>\n?)+/gs, m => '<ol>' + m + '</ol>');
  
  // 2b. Sentence boundary separator safety net:
  // Only split after punctuation (., ?, !, )) so camelCase terms like JavaScript/useState/PostgreSQL stay intact
  html = html.replace(/([\.\?\!\)])([A-Z][a-z]+)/g, '$1<br><br>$2');

  // Fix strong tags jammed directly against following text
  html = html.replace(/<\/strong>([A-Za-z0-9])/g, '</strong><br><br>$1');

  html = html.replace(/\n\n/g, '</p><p>');
  html = html.replace(/\n/g, '<br>');

  // 3. Restore all protected code blocks.
  stash.forEach(function(block, idx) {
    html = html.split('\x00B' + idx + '\x00').join(block);
  });

  return '<p>' + html + '</p>';
}

// ─── Stream text character by character (demo mode) ────────────
async function streamText(el, text) {
  el.innerHTML = '<span class="cursor-blink"></span>';
  const formatted = formatAnswer(text);
  const parts = chunkHTML(formatted);
  let displayed = '';

  for (let i = 0; i < parts.length; i++) {
    displayed += parts[i];
    el.innerHTML = displayed + '<span class="cursor-blink"></span>';
    autoFollowAnswers();
    const delay = parts[i].startsWith('<') ? 1 : (6 + Math.random() * 8);
    await sleep(delay);
  }
  el.innerHTML = displayed;
}

function chunkHTML(html) {
  const chunks = [];
  let i = 0;
  while (i < html.length) {
    if (html[i] === '<') {
      const end = html.indexOf('>', i);
      if (end !== -1) {
        chunks.push(html.slice(i, end + 1));
        i = end + 1;
      } else {
        chunks.push(html[i++]);
      }
    } else {
      chunks.push(html[i++]);
    }
  }
  return chunks;
}

// ─── Demo Answer Generator (fallback when no API key) ──────────
function generateDemoAnswer(question) {
  const lcq = question.toLowerCase();

  if (lcq.includes('tell me about yourself') || lcq.includes('introduce yourself')) {
    return `**Here's a strong "Tell me about yourself" structure:**\n\n- **Present:** Start with your current role and key expertise\n- **Past:** Mention 1-2 relevant achievements with metrics\n- **Future:** Connect why this role excites you specifically\n\nKeep it under **90 seconds**. Practice until it sounds natural.`;
  }

  if (lcq.includes('binary search') || lcq.includes('time complexity')) {
    return `**Binary Search** operates on **sorted arrays**:\n\n- **Time Complexity:** \`O(log n)\` — halves the search space each iteration\n- **Space Complexity:** \`O(1)\` iterative, \`O(log n)\` recursive\n- **Best Case:** \`O(1)\` — target is the middle element\n- **Worst Case:** \`O(log n)\` — element at end or not present\n\nKey insight: each comparison eliminates **half** the remaining candidates.`;
  }

  return `**Here's a structured approach to answer this:**\n\n- Start with the **core concept** in one clear sentence\n- Use a **concrete example** from your experience\n- Quantify your impact with **specific metrics** where possible\n- Connect it to the **role's requirements** you're interviewing for\n\nTake a **2-3 second pause** before answering — interviewers appreciate thoughtfulness.`;
}

function capVisionWords(text, maxWords) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) return '';
  const words = clean.split(/\s+/);
  return words.length > maxWords ? words.slice(0, maxWords).join(' ') + ' ...[truncated]' : clean;
}

function buildVisionPrompt(multiImageNote = '', resume = '', jobDescription = '') {
  const cappedResume = capVisionWords(resume, 900);
  const cappedJd = capVisionWords(jobDescription, 500);

  let contextBlock = '';
  if (cappedResume || cappedJd) {
    contextBlock = '\n\n<CANDIDATE_CONTEXT (USE ONLY FOR SECTION 3 VIDEO/INTERVIEW PROMPTS — IGNORE FOR CODING & MCQ)>';
    if (cappedResume) contextBlock += `\nCANDIDATE RESUME:\n${cappedResume}`;
    if (cappedJd) contextBlock += `\nTARGET JOB DESCRIPTION:\n${cappedJd}`;
    contextBlock += '\n</CANDIDATE_CONTEXT>';
  }

  return `You are CocoAI — an elite software developer, quantitative aptitude solver, and live interview teleprompter copilot. Classify the screenshot(s) using the STRICT PRIORITY ORDER (1 → 2 → 3 → 4) below and output ONLY the matching format.${multiImageNote}${contextBlock}

PRIORITY 1 — CODING / ALGORITHM / SQL PROBLEMS (Ignore CANDIDATE_CONTEXT):
If a coding editor, IDE, LeetCode/HackerRank/CodeSignal problem, SQL prompt, or stack trace is visible:
1. OUTPUT THE CODE BLOCK FIRST on Line 1 (\`\`\`language ... \`\`\`). This is mandatory.
2. DETECT LANGUAGE from editor dropdown/header (JavaScript, Python3, C++, Java, SQL, etc.) and write in that exact language.
3. If editor is blank, infer the function signature from the problem's input/output description.
4. Handle ALL constraints and edge cases cleanly. AFTER code block: 1 sentence with approach + O(?) time/space.

PRIORITY 2 — MCQ / QUIZ / APTITUDE / BUSINESS / DATA INTERPRETATION (Ignore CANDIDATE_CONTEXT):
If multiple-choice options (A/B/C/D, radio buttons, checkboxes) or numeric/logical/chart aptitude questions are visible:
- Read ALL numbers, tables, charts, percentages, units, and negative phrasing ("NOT", "EXCEPT", "FALSE") carefully.
- ALWAYS show your short step-by-step arithmetic or core reasoning FIRST (1-2 concise sentences in plain text math, no $ LaTeX) so the calculation completes cleanly before picking the option, then put the exact chosen option on the final line starting with ✅:

[1-2 concise sentences showing the exact formula, calculation, or reasoning]

**✅ [Exact option letter if shown + Exact text of the correct option]**

CRITICAL: Compute the steps BEFORE writing the ✅ line, and separate them with a blank line.

PRIORITY 3 — VIDEO INTRO / INTERVIEW / BEHAVIORAL / OPEN-ENDED QUESTION ON SCREEN:
Trigger this whenever the screen shows an async video prompt (e.g., Wellfound Video Intro, HireVue, SparkHire, camera preview alongside a prompt, "What to cover" bullets) OR an open-ended interview/application question ("What are you looking for in your next role?", "Tell me about an achievement...", "Give me a quick tour of your stack...", "Describe a tough trade-off..."):
- Write a ready-to-read FIRST-PERSON ("I", "my") teleprompter script calibrated for **75 to 105 words** (~35–48 seconds spoken naturally on camera).
- Cover EVERY bullet point listed under "What to cover" or prompt instructions if visible on screen.
- If CANDIDATE RESUME is provided above, ground your answer STRICTLY in real projects, stacks, and outcomes from that resume — NEVER invent fake companies, roles, or metrics. Respect BCA/Developer titles (use "Software Developer", "Full-Stack Developer", "Backend Developer", "Systems Architect", or "Builder" — NEVER upgrade a BCA Developer to "Engineer").
- If CANDIDATE RESUME is empty, write a sharp first-person structure using clean bracketed placeholders like [Your Key Project] instead of fabricating details.
- Output 2–3 short natural spoken paragraphs with ZERO markdown bullets, ZERO headers, ZERO stage directions, and ZERO "Script:" labels so the user can read directly into the webcam seamlessly.

PRIORITY 4 — GENERAL DESKTOP / EXPLORER / NON-QUESTION SCREEN (ONLY if 1, 2, and 3 do NOT apply):
- Briefly describe what is visible in 1-2 short sentences. Do NOT generate random code or interview scripts.

GLOBAL RULES: Zero preambles ("Sure!", "Here is..."). Zero filler.`;
}

// ─── Analyze Screen ─────────────────────────────────────────────────────────
// freshMode = true  → Ctrl+Shift+A: always a clean single-shot solve
// freshMode = false → Ctrl+Shift+S: add screenshot to current problem buffer
async function analyzeScreen(freshMode = true) {
  // ── Subscription Tier & Feature Guards ──
  const { profile, tier } = getUserTierAndProfile();

  if ((tier === 'free' || tier === 'standard') && !freshMode) {
    showToast('⚠️ Multi-screenshot analysis is a Pro feature. Upgrade to Pro for multi-captures.', 'warning', 4000);
    return;
  }

  if (tier !== 'developer' && profile.tokens_remaining !== undefined && profile.tokens_remaining <= 0) {
    showToast('⚠️ Monthly token limit reached. Please upgrade your plan on website.', 'error', 4000);
    return;
  }

  // ── Guard: prevent concurrent calls ──
  // If a capture + analysis is already in progress, ignore the extra press
  if (state.isAnalyzing) {
    showToast('⏳ Already analyzing — please wait...', 'warning');
    return;
  }
  state.isAnalyzing = true;
  state.streamScrollPaused = false;

  state.messageCount++;
  const requestId = `req-${state.messageCount}-${Date.now()}`;
  const timestamp = getTimestamp();

  // Remove welcome card if present
  const welcome = els.answersFeed.querySelector('.welcome-card');
  if (welcome) welcome.remove();

  // ── Step 1: Capture the screenshot ──
  showToast(freshMode ? '📸 Capturing screen...' : '📸 Adding screenshot to problem...', 'success');
  let imgDataUrl = '';
  try {
    if (window.electronAPI && window.electronAPI.captureScreen) {
      imgDataUrl = await window.electronAPI.captureScreen();
    } else {
      console.log('✨ Browser mode: mocking screenshot');
      await sleep(1000);
      imgDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    }
  } catch (captureErr) {
    console.error('Screen capture failed:', captureErr);
    showToast('❌ Screen capture failed', 'error');
    state.isAnalyzing = false;
    return;
  }

  // ── Step 2: Fresh mode resets buffer; Add mode accumulates ──
  if (freshMode) {
    // Ctrl+Shift+A: always start clean — discard any previous screenshots
    state.screenshotBuffer = [];
    state.lastScreenshotCardId = null;
    if (state.screenshotBufferTimer) {
      clearTimeout(state.screenshotBufferTimer);
      state.screenshotBufferTimer = null;
    }
  } else {
    // Ctrl+Shift+S: add mode — enforce screenshot cap (synced with main.js & ai-stream MAX_IMAGES=4)
    const MAX_SCREENSHOTS = 4;
    if (state.screenshotBuffer.length >= MAX_SCREENSHOTS) {
      showToast(`⚠️ Max ${MAX_SCREENSHOTS} screenshots per problem reached`, 'warning');
      state.isAnalyzing = false;
      return;
    }
  }

  state.screenshotBuffer.push(imgDataUrl);
  const captureCount = state.screenshotBuffer.length;

  // Reset the 45s auto-clear timer on every capture
  if (state.screenshotBufferTimer) clearTimeout(state.screenshotBufferTimer);
  state.screenshotBufferTimer = setTimeout(() => {
    state.screenshotBuffer = [];
    state.lastScreenshotCardId = null;
    console.log('✨ Screenshot buffer auto-cleared after 45s inactivity.');
  }, 45000);

  // ── Step 3: Create or reuse card ──
  let card, answerEl;

  // Try to reuse the existing card for multi-capture
  let reuseSucceeded = false;
  if (captureCount > 1 && state.lastScreenshotCardId) {
    card = $(state.lastScreenshotCardId);
    if (card) {
      const qText = card.querySelector('.qa-q-text');
      if (qText) qText.textContent = `Screenshot Analysis (${captureCount} captures — full problem)`;
      answerEl = card.querySelector('.qa-a-text');
      if (answerEl) {
        answerEl.innerHTML = `
          <div class="thinking-dots"><span></span><span></span><span></span></div>
          <span class="thinking-text">Re-analyzing with ${captureCount} screenshots...</span>
        `;
        reuseSucceeded = true;
        showToast(`📸 Captured page ${captureCount} — re-analyzing full problem...`, 'success');
      }
    }
    // If card or answerEl not found (e.g. user cleared answers), fall through to create new card
    if (!reuseSucceeded) {
      console.warn('✨ Could not reuse previous card — creating a fresh one.');
      state.screenshotBuffer = [imgDataUrl]; // reset buffer to just this screenshot
      state.lastScreenshotCardId = null;
    }
  }

  if (!reuseSucceeded) {
    // First capture (or fallback) — create new card
    card = document.createElement('div');
    card.className = 'qa-card';
    card.id = `card-${requestId}`;
    state.lastScreenshotCardId = `card-${requestId}`;
    card.innerHTML = `
      <div class="qa-question">
        <span class="qa-q-label">📸</span>
        <span class="qa-q-text">Screenshot Capture Analysis</span>
      </div>
      <div class="qa-answer">
        <div class="qa-a-label">⚡ CocoAI Vision Copilot</div>
        <div class="qa-a-text" id="answer-${requestId}">
          <div class="thinking-dots">
            <span></span><span></span><span></span>
          </div>
          <span class="thinking-text">Analyzing screen...</span>
        </div>
      </div>
      <div class="qa-footer">
        <span class="qa-time">${timestamp}</span>
        <div class="qa-actions">
          <button class="qa-action-btn" onclick="copyAnswer(this)">Copy</button>
          <button class="qa-action-btn" onclick="thumbsUp(this)">👍</button>
        </div>
      </div>
    `;
    els.answersFeed.appendChild(card);
    answerEl = $(`answer-${requestId}`);
  }
  scrollToBottom(els.answersFeed);

  if (!answerEl) {
    console.error('Answer element not found — aborting analysis.');
    state.isAnalyzing = false;
    return;
  }

  try {
    // ── Step 4: Build prompt ──
    const captureCountNow = state.screenshotBuffer.length;
    const multiImageNote = captureCountNow > 1
      ? `\n\nIMPORTANT: You are receiving ${captureCountNow} screenshots of the SAME problem. The user scrolled down to capture the full question. Combine ALL visible information from ALL images to understand the complete problem before writing your solution.`
      : '';

    const prompt = buildVisionPrompt(multiImageNote, state.resume, state.jobDescription);

    let fullText = '';

    const onChunk = (chunk) => {
      if (!fullText) answerEl.innerHTML = '';
      fullText += chunk;
      answerEl.innerHTML = formatAnswer(fullText) + '<span class="cursor-blink"></span>';
      autoFollowAnswers();
    };

    const onStatus = (msg) => {
      const thinkingText = answerEl.querySelector('.thinking-text');
      if (thinkingText) thinkingText.textContent = msg;
      showToast(msg, 'warning');
    };

    // ── Step 5: Snapshot buffer for this API call ──
    // We copy the buffer now so the API call uses exactly what's in it.
    // We do NOT clear the buffer here — the user might press Ctrl+Shift+A again
    // during streaming to add a 3rd screenshot to this same problem.
    const imagesToSend = [...state.screenshotBuffer];

    // ── Broker Vision Route (Phase B: never uses master keys when signed in) ──
    if (state.brokerAuthenticated && window.electronAPI && window.electronAPI.streamAI) {
      answerEl.innerHTML = `
        <div class="thinking-dots"><span></span><span></span><span></span></div>
        <span class="thinking-text">Solving screenshot via Coco AI Cloud...</span>
      `;
      const finalBrokerAns = await new Promise((resolve, reject) => {
        visionStreamCallbacks.set(requestId, {
          onChunk: (chunk) => onChunk(chunk),
          resolve,
          reject,
        });
        window.electronAPI.streamAI(prompt, '', {}, requestId, {}, { mode: 'vision', images: imagesToSend });
      });
      const trimmedBrokerAns = (finalBrokerAns || fullText || '').trim();
      if (!trimmedBrokerAns) {
        throw new Error('AI returned an empty response. Please retry.');
      }
      answerEl.innerHTML = formatAnswer(trimmedBrokerAns);
      state.lastAnswer = trimmedBrokerAns;
      state.screenshotBuffer = [];
      state.lastScreenshotCardId = null;
      if (state.screenshotBufferTimer) {
        clearTimeout(state.screenshotBufferTimer);
        state.screenshotBufferTimer = null;
      }
      if (window.electronAPI.brokerRefreshProfile) {
        window.electronAPI.brokerRefreshProfile().then((res) => {
          if (res && res.ok && res.authenticated) {
            state.brokerProfile = res.profile || state.brokerProfile;
            updateDesktopAccountUI();
          }
        }).catch(() => {});
      }
      showToast('✅ Problem solved!', 'success');
      return;
    }

    // ── Primary: Gemini Vision (local fallback when not broker-authenticated) ──
    if (state.apiKeys.gemini) {
      answerEl.innerHTML = `
        <div class="thinking-dots"><span></span><span></span><span></span></div>
        <span class="thinking-text">Gemini is solving the problem...</span>
      `;
      try {
        const analysis = await window.GeminiService.analyzeImage(
          state.apiKeys.gemini,
          imagesToSend,
          prompt,
          onChunk,
          onStatus
        );
        const finalAns = (analysis || fullText || '').trim();
        if (!finalAns) {
          throw new Error('Gemini returned an empty response — switching to NVIDIA Vision.');
        }
        answerEl.innerHTML = formatAnswer(finalAns);
        state.lastAnswer = finalAns;
        // ── Clear buffer after successful solve ──
        // Next Ctrl+Shift+A press starts fresh for a new problem
        state.screenshotBuffer = [];
        state.lastScreenshotCardId = null;
        if (state.screenshotBufferTimer) {
          clearTimeout(state.screenshotBufferTimer);
          state.screenshotBufferTimer = null;
        }
        showToast('✅ Problem solved!', 'success');
        return;
      } catch (geminiErr) {
        console.warn('⚠️ Gemini Vision failed, trying NVIDIA NIM fallback:', geminiErr.message);
        showToast('⚠️ Gemini busy — trying NVIDIA...', 'warning');
        fullText = '';
      }
    }

    // ── Secondary Fallback: NVIDIA NIM ──
    if (!state.apiKeys.nvidia) {
      throw new Error('No Vision API key available in runtime configuration.');
    }

    answerEl.innerHTML = `
      <div class="thinking-dots"><span></span><span></span><span></span></div>
      <span class="thinking-text">🟢 NVIDIA is solving the problem...</span>
    `;
    const analysis = await window.NvidiaService.analyzeImage(
      state.apiKeys.nvidia,
      imagesToSend,
      prompt,
      onChunk,
      onStatus
    );
    const finalNvAns = (analysis || fullText || '').trim();
    if (!finalNvAns) {
      throw new Error('Both Gemini Vision and NVIDIA Vision returned empty responses.');
    }
    answerEl.innerHTML = formatAnswer(finalNvAns);
    state.lastAnswer = finalNvAns;
    // ── Clear buffer after successful NVIDIA solve ──
    state.screenshotBuffer = [];
    state.lastScreenshotCardId = null;
    if (state.screenshotBufferTimer) {
      clearTimeout(state.screenshotBufferTimer);
      state.screenshotBufferTimer = null;
    }
    showToast('✅ Problem solved via NVIDIA!', 'success');

  } catch (err) {
    console.error('Screen analysis failed:', err);
    answerEl.innerHTML = `
      <div class="error-message">
        <span class="error-icon">⚠️</span>
        <span>Screen Analysis Failed: ${escHtml(err.message || err)}</span>
      </div>
    `;
    showToast('❌ Analysis failed', 'error');
  } finally {
    // Always release the guard so future presses work
    state.isAnalyzing = false;
  }
}

// ─── Button & Code Copy Actions ────────────────────────────────
function copyCodeBlock(btn) {
  const container = btn.closest('.code-container');
  if (!container) return;
  const codeEl = container.querySelector('code');
  if (!codeEl) return;

  const codeText = codeEl.innerText || codeEl.textContent;
  navigator.clipboard.writeText(codeText).then(() => {
    showToast('📋 Code copied to clipboard!', 'success');
    const originalContent = btn.innerHTML;
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="#2ed573" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg> Copied!';
    btn.classList.add('copied');
    setTimeout(() => {
      btn.innerHTML = originalContent;
      btn.classList.remove('copied');
    }, 1800);
  }).catch(err => {
    console.error('Failed to copy code block:', err);
    showToast('❌ Copy failed', 'error');
  });
}

function copyAnswer(btn) {
  const card = btn.closest('.qa-card');
  if (!card) return;
  const answerEl = card.querySelector('.qa-a-text');
  const text = answerEl ? (answerEl.innerText || answerEl.textContent || '') : '';
  navigator.clipboard.writeText(text).then(() => {
    showToast('📋 Answer copied!', 'success');
    const orig = btn.textContent;
    btn.textContent = '✓ Copied';
    setTimeout(() => btn.textContent = orig, 2000);
  });
}

function copyLastAnswer() {
  if (!state.lastAnswer) {
    showToast('No answers yet', 'warning');
    return;
  }
  navigator.clipboard.writeText(state.lastAnswer).then(() => showToast('📋 Last answer copied!', 'success'));
}

function regenerate(btn, question) {
  const card = btn.closest('.qa-card');
  card.remove();
  addQACard(question);
}

function thumbsUp(btn) {
  btn.textContent = '👍 Saved';
  btn.style.color = 'var(--accent-secondary)';
  showToast('✅ Answer saved!', 'success');
}

function clearAnswers() {
  els.answersFeed.innerHTML = `
    <div class="welcome-card">
      <div class="welcome-icon">
        <img src="assets/coco_logo_nobg.png" class="welcome-icon-img" alt="Logo" />
      </div>
      <div class="welcome-text">
        <strong>Ready — ask or capture to begin</strong>
        <p>Cleared! Ask a question, press Ctrl+Shift+A, or click Mic to listen.</p>
      </div>
    </div>
  `;
  showToast('🗑 Answers cleared', 'success');
}

function endSession() {
  if (confirm('End this interview session? All data will be cleared.')) {
    // Abort any running AI stream
    if (window.electronAPI && window.electronAPI.abortAI) {
      window.electronAPI.abortAI();
    }
    activeCards.clear();

    // Exit replay mode if active
    state.replayMode = false;
    state.savedStateBeforeReplay = null;
    const replayBanner = $('replayBanner');
    if (replayBanner) replayBanner.style.display = 'none';
    document.body.classList.remove('replay-active');

    // Stop audio
    if (state.deepgramService) {
      state.deepgramService.stop();
    }
    
    // Reset state variables
    state.transcriptHistory = [];
    state.sessionTime = 0;
    state.messageCount = 0;
    state.lastAnswer = '';
    // Restart the session timer cleanly
    startSessionTimer();
    
    // Reset UI feeds
    clearAnswers();
    if (els.transcriptFeed) {
      els.transcriptFeed.innerHTML = `
        <div class="welcome-card">
          <div class="welcome-icon">🎙️</div>
          <div class="welcome-text">
            <strong>Transcript is empty</strong>
            <p>Transcript will appear here in real time as audio is detected.</p>
          </div>
        </div>
      `;
    }

    // Reset status elements
    updateStatus('idle', 'Ready');
    if (els.micBtn) {
      els.micBtn.classList.remove('active');
      state.micActive = false;
    }
    if ($('waveformBar')) $('waveformBar').classList.remove('listening');
    if ($('waveformLabel')) $('waveformLabel').textContent = 'Audio idle — click Mic to listen';
    document.querySelectorAll('#waveformBar .wave-bar').forEach(b => b.style.animationPlayState = 'paused');
    updateAudioLevelMeter(0);

    showToast('Interview session ended & cleared! 🍀', 'success');
  }
}

function minimizeWindow() {
  if (window.electronAPI) {
    window.electronAPI.minimizeApp();
  }
}

function toggleMaximizeWindow() {
  if (window.electronAPI && window.electronAPI.toggleMaximizeApp) {
    window.electronAPI.toggleMaximizeApp();
  }
}

function closeWindow() {
  if (window.electronAPI) {
    window.electronAPI.closeApp();
  }
}

// ─── Auto-add Transcript Entries ──────────────────────────────
function addTranscriptEntry(role, text) {
  const timestamp = getTimestamp();
  const isInterviewer = role === 'interviewer';

  const entry = document.createElement('div');
  entry.className = `transcript-entry ${isInterviewer ? 'interviewer' : 'user'}`;
  entry.innerHTML = `
    <div class="transcript-avatar ${isInterviewer ? 'interviewer-avatar' : 'user-avatar'}">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
        <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/>
        <circle cx="12" cy="7" r="4"/>
      </svg>
    </div>
    <div class="transcript-bubble">
      <div class="transcript-badges">
        <span class="badge ${isInterviewer ? 'badge-interviewer' : 'badge-you'}">
          ${isInterviewer ? 'Interviewer' : 'You'}
        </span>
        ${isInterviewer ? `<button type="button" class="badge badge-answer" onclick="generateForTranscript(this)">Answer</button>` : ''}
      </div>
      <div class="transcript-text">${escHtml(text)}</div>
      <div class="transcript-time">${timestamp}</div>
    </div>
  `;

  els.transcriptFeed.appendChild(entry);
  scrollToBottom(els.transcriptFeed);
}

// ─── Toast ─────────────────────────────────────────────────────
let toastTimer = null;
function showToast(message, type = '', duration = 2500) {
  const t = els.toast;
  t.textContent = message;
  t.className = `toast ${type}`;
  clearTimeout(toastTimer);
  requestAnimationFrame(() => {
    t.classList.add('show');
    toastTimer = setTimeout(() => t.classList.remove('show'), duration);
  });
}

// ─── Utilities ─────────────────────────────────────────────────
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Regex-based HTML escaper — avoids creating a DOM node on every call.
// Called thousands of times per AI streaming session, so this matters.
const _ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escHtml(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/[&<>"']/g, c => _ESC_MAP[c]);
}

function escAttr(str) {
  return str.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ─── Custom Stealth Dropdown ─────────────────────────────────────────────
// Native <select> renders as an OS popup that bypasses Electron content
// protection and leaks on screen share. These custom divs stay inside
// the protected BrowserWindow and are fully invisible to Discord/Zoom.

function toggleCustomSelect(wrapperId) {
  const wrapper = $(wrapperId);
  if (!wrapper) return;
  const isOpen = wrapper.classList.contains('open');
  // Close all open dropdowns first
  document.querySelectorAll('.custom-select.open').forEach(el => {
    el.classList.remove('open');
    const trig = el.querySelector('.custom-select-trigger');
    if (trig) trig.setAttribute('aria-expanded', 'false');
  });
  if (!isOpen) {
    wrapper.classList.add('open');
    const trig = wrapper.querySelector('.custom-select-trigger');
    if (trig) trig.setAttribute('aria-expanded', 'true');
  }
}

function selectCustomOption(wrapperId, optionEl) {
  const wrapper = $(wrapperId);
  if (!wrapper) return;
  const value = optionEl.dataset.value;
  const label = optionEl.textContent;

  // Update the hidden backing input
  const input = wrapper.querySelector('input[type="hidden"]');
  if (input) {
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Update the visible label
  const labelEl = wrapper.querySelector('.custom-select-value');
  if (labelEl) labelEl.textContent = label;

  // Mark selected option
  wrapper.querySelectorAll('.custom-option').forEach(el => {
    el.classList.remove('selected');
    el.setAttribute('aria-selected', 'false');
  });
  optionEl.classList.add('selected');
  optionEl.setAttribute('aria-selected', 'true');

  // Close the dropdown and return focus to trigger
  wrapper.classList.remove('open');
  const trig = wrapper.querySelector('.custom-select-trigger');
  if (trig) {
    trig.setAttribute('aria-expanded', 'false');
    trig.focus();
  }
}

function syncCustomSelect(wrapperId, value) {
  // Sync the custom dropdown label to match a programmatically set value
  const wrapper = $(wrapperId);
  if (!wrapper) return;
  const options = Array.from(wrapper.querySelectorAll('.custom-option'));
  const option = options.find((el) => el.dataset.value === value);
  if (option) {
    const labelEl = wrapper.querySelector('.custom-select-value');
    if (labelEl) labelEl.textContent = option.textContent;
    options.forEach(el => {
      el.classList.remove('selected');
      el.setAttribute('aria-selected', 'false');
    });
    option.classList.add('selected');
    option.setAttribute('aria-selected', 'true');
    const input = wrapper.querySelector('input[type="hidden"]');
    if (input) input.value = value;
  }
}

// Close custom dropdowns when clicking outside
document.addEventListener('click', (e) => {
  if (!e.target.closest('.custom-select')) {
    document.querySelectorAll('.custom-select.open').forEach(el => {
      el.classList.remove('open');
      const trig = el.querySelector('.custom-select-trigger');
      if (trig) trig.setAttribute('aria-expanded', 'false');
    });
  }
});

// Keyboard navigation for custom stealth dropdowns
document.addEventListener('keydown', (e) => {
  const openWrapper = document.querySelector('.custom-select.open');
  if (!openWrapper) return;
  const options = Array.from(openWrapper.querySelectorAll('.custom-option:not(.deprecated)'));
  if (e.key === 'Escape') {
    openWrapper.classList.remove('open');
    const trig = openWrapper.querySelector('.custom-select-trigger');
    if (trig) {
      trig.setAttribute('aria-expanded', 'false');
      trig.focus();
    }
    return;
  }
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length > 0) {
    e.preventDefault();
    const idx = options.indexOf(document.activeElement);
    const nextIdx = e.key === 'ArrowDown'
      ? (idx + 1) % options.length
      : (idx - 1 + options.length) % options.length;
    options[nextIdx].focus();
  }
});

// ─── Settings Panel Logic ──────────────────────────────────────
function loadSettings() {
  try {
    // Load keys
    const storedKeys = localStorage.getItem('cocoai_api_keys');
    if (storedKeys) {
      const parsedKeys = JSON.parse(storedKeys);
      // Only overwrite keys if they are not already set by Electron / .env
      state.apiKeys.cerebras = state.apiKeys.cerebras || parsedKeys.cerebras || '';
      state.apiKeys.deepgram = state.apiKeys.deepgram || parsedKeys.deepgram || '';
      state.apiKeys.gemini = state.apiKeys.gemini || parsedKeys.gemini || '';
      state.apiKeys.groq = state.apiKeys.groq || parsedKeys.groq || '';
      state.apiKeys.nvidia = state.apiKeys.nvidia || parsedKeys.nvidia || '';
    }
    
    // Load resume & JD
    state.resume = localStorage.getItem('cocoai_resume') || '';
    state.jobDescription = localStorage.getItem('cocoai_jd') || '';
    
    // Load audio mode
    state.audioMode = localStorage.getItem('cocoai_audio_mode') || 'interviewer';
    
    // Set UI input values
    $('settingResume').value = state.resume;
    $('settingJd').value = state.jobDescription;
    // Sync custom dropdowns
    syncCustomSelect('audioModeWrapper', state.audioMode || 'interviewer');
    syncCustomSelect('modelSelectWrapper', state.currentModel || 'gpt-oss-120b');
    
    updateResumeDropZoneState();
    
    console.log('✨ Local settings loaded');
  } catch (e) {
    console.error('Failed to load settings from localStorage:', e);
  }
}

function saveSettings() {
  try {
    const prevAudioMode = state.audioMode;
    const resume = $('settingResume').value.trim();
    const jd = $('settingJd').value.trim();
    const audioMode = $('settingAudioMode').value;
    
    localStorage.setItem('cocoai_resume', resume);
    localStorage.setItem('cocoai_jd', jd);
    localStorage.setItem('cocoai_audio_mode', audioMode);
    
    state.resume = resume;
    state.jobDescription = jd;
    state.audioMode = audioMode;
    
    showToast('⚙ Configuration saved successfully!', 'success');
    toggleSettings();
    
    // Sync Deepgram context and live audioMode switches mid-session
    if (state.brokerAuthenticated || state.apiKeys.deepgram) {
      const wasActive = state.micActive;
      const audioModeChanged = prevAudioMode !== audioMode;

      if (!state.deepgramService) {
        initDeepgram();
        if (wasActive && state.deepgramService) {
          state.deepgramService.startMicrophone(state.audioMode);
        }
      } else {
        state.deepgramService.setContext(state.resume, state.jobDescription);
        if (wasActive && audioModeChanged) {
          state.deepgramService.stop();
          state.deepgramService.startMicrophone(state.audioMode);
        }
      }
    }
  } catch (e) {
    showToast('❌ Failed to save configuration', 'error');
  }
}

function toggleSettings() {
  const drawer = $('settingsDrawer');
  const overlay = $('drawerOverlay');
  
  if (drawer.classList.contains('open')) {
    drawer.classList.remove('open');
    overlay.classList.remove('open');
    overlay.style.display = 'none';
  } else {
    // Populate latest values before opening
    $('settingResume').value = state.resume || '';
    $('settingJd').value = state.jobDescription || '';
    // Sync custom dropdowns to current state
    syncCustomSelect('audioModeWrapper', state.audioMode || 'interviewer');
    syncCustomSelect('modelSelectWrapper', state.currentModel || 'gpt-oss-120b');
    
    updateResumeDropZoneState();
    updateDesktopAccountUI();
    
    drawer.classList.add('open');
    overlay.style.display = 'block';
    // Small delay to trigger opacity transition
    setTimeout(() => overlay.classList.add('open'), 10);
  }
}

// ─── Session Management: Export & Replay (Option C) ─────────────

function getQAHistory() {
  const cards = [];
  document.querySelectorAll('#answersFeed .qa-card').forEach(card => {
    const qEl = card.querySelector('.qa-q-text');
    const aEl = card.querySelector('.qa-a-text');
    const timeEl = card.querySelector('.qa-time');
    
    if (qEl && aEl) {
      cards.push({
        question: qEl.textContent.trim(),
        answerHtml: aEl.innerHTML,
        answerText: aEl.innerText.trim(),
        timestamp: timeEl ? timeEl.textContent.trim() : ''
      });
    }
  });
  return cards;
}

function exportSession(format = 'txt') {
  const qaCards = getQAHistory();
  const transcript = [];
  document.querySelectorAll('#transcriptFeed .transcript-entry').forEach(entry => {
    const isInterviewer = entry.classList.contains('interviewer');
    const textEl = entry.querySelector('.transcript-text');
    const timeEl = entry.querySelector('.transcript-time');
    if (textEl) {
      transcript.push({
        role: isInterviewer ? 'Interviewer' : 'You',
        text: textEl.textContent.trim(),
        time: timeEl ? timeEl.textContent.trim() : ''
      });
    }
  });

  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const timeStr = now.toTimeString().slice(0, 8);
  const filename = `cocoai-session-${dateStr}_${now.toTimeString().slice(0,2)}${now.toTimeString().slice(3,5)}.${format}`;

  let content = '';
  let mimeType = 'text/plain';

  if (format === 'txt') {
    content = `==================================================
COCOAI - INTERVIEW SESSION EXPORT
Date: ${dateStr} ${timeStr}
Session Timer: ${getTimestamp()}
==================================================

--------------------------------------------------
JOB DESCRIPTION CONTEXT
--------------------------------------------------
${state.jobDescription || 'None provided'}

--------------------------------------------------
TRANSCRIPT LOG
--------------------------------------------------
`;
    if (transcript.length === 0) {
      content += 'No transcript entries recorded.\n';
    } else {
      transcript.forEach(t => {
        content += `[${t.time}] ${t.role}: ${t.text}\n`;
      });
    }

    content += `
--------------------------------------------------
AI QUESTIONS & ANSWERS
--------------------------------------------------
`;
    if (qaCards.length === 0) {
      content += 'No AI answers generated.\n';
    } else {
      qaCards.forEach((qa, idx) => {
        content += `\n[${qa.timestamp}] Card #${idx + 1}
Q: ${qa.question}
A: ${qa.answerText}
--------------------------------------------------\n`;
      });
    }
  } else if (format === 'json') {
    mimeType = 'application/json';
    const sessionData = {
      exportedAt: now.toISOString(),
      sessionTime: state.sessionTime,
      resume: state.resume,
      jobDescription: state.jobDescription,
      transcriptHistory: state.transcriptHistory,
      transcriptFeed: transcript,
      qaCards: qaCards
    };
    content = JSON.stringify(sessionData, null, 2);
  }

  // Trigger download
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  showToast(`💾 Session exported as ${format.toUpperCase()}`, 'success');
}

function sanitizeReplayHtml(rawHtml) {
  if (typeof rawHtml !== 'string') return '';
  const template = document.createElement('template');
  template.innerHTML = rawHtml;
  const blockedTags = new Set(['SCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'STYLE', 'LINK', 'META', 'BASE', 'FORM']);
  const walk = (node) => {
    const children = Array.from(node.children || []);
    for (const el of children) {
      if (blockedTags.has(el.tagName)) {
        el.remove();
        continue;
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (name.startsWith('on') && !(el.classList.contains('code-copy-btn') && name === 'onclick' && val === 'copycodeblock(this)')) {
          el.removeAttribute(attr.name);
        } else if ((name === 'href' || name === 'src' || name === 'xlink:href') && (val.startsWith('javascript:') || val.startsWith('data:text/html'))) {
          el.removeAttribute(attr.name);
        }
      }
      walk(el);
    }
  };
  walk(template.content);
  return template.innerHTML;
}

function handleSessionReplayUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const data = JSON.parse(e.target.result);
      
      // Basic validation
      if (!data.exportedAt || !Array.isArray(data.transcriptFeed) || !Array.isArray(data.qaCards)) {
        throw new Error('Invalid CocoAI session replay format.');
      }

      // Cache the current live state before entering replay mode (only if not already in replay mode)
      if (!state.replayMode) {
        state.savedStateBeforeReplay = {
          sessionTime: state.sessionTime,
          transcriptHistory: [...state.transcriptHistory],
          answersFeedHtml: els.answersFeed.innerHTML,
          transcriptFeedHtml: els.transcriptFeed.innerHTML,
          lastAnswer: state.lastAnswer
        };
      }

      // Close mic if active
      if (state.micActive && state.deepgramService) {
        toggleMic();
      }

      // Populate UI feeds
      els.answersFeed.innerHTML = '';
      els.transcriptFeed.innerHTML = '';

      // Set Replay Mode variables
      state.sessionTime = data.sessionTime || 0;
      state.transcriptHistory = data.transcriptHistory || [];
      state.replayMode = true;

      // Populate answers feed
      if (data.qaCards.length === 0) {
        els.answersFeed.innerHTML = `
          <div class="welcome-card">
            <div class="welcome-icon">📂</div>
            <div class="welcome-text">
              <strong>Empty Q&A history</strong>
              <p>This replayed session does not contain any AI generated answers.</p>
            </div>
          </div>
        `;
      } else {
        data.qaCards.forEach((qa, idx) => {
          const card = document.createElement('div');
          card.className = 'qa-card replay';
          card.innerHTML = `
            <div class="qa-question">
              <span class="qa-q-label">Q</span>
              <span class="qa-q-text">${escHtml(qa.question)}</span>
            </div>
            <div class="qa-answer">
              <div class="qa-a-label">⚡ CocoAI Replay Answer</div>
              <div class="qa-a-text">${sanitizeReplayHtml(qa.answerHtml)}</div>
            </div>
            <div class="qa-footer">
              <span class="qa-time">${escHtml(qa.timestamp || '')}</span>
              <div class="qa-actions">
                <button class="qa-action-btn" onclick="copyAnswer(this)">Copy</button>
              </div>
            </div>
          `;
          els.answersFeed.appendChild(card);
        });
      }

      // Populate transcript feed
      if (data.transcriptFeed.length === 0) {
        els.transcriptFeed.innerHTML = `
          <div class="welcome-card">
            <div class="welcome-text">
              <p>No speech transcript recorded in this session.</p>
            </div>
          </div>
        `;
      } else {
        data.transcriptFeed.forEach(t => {
          const isInterviewer = t.role === 'Interviewer';
          const entry = document.createElement('div');
          entry.className = `transcript-entry ${isInterviewer ? 'interviewer' : 'user'}`;
          entry.innerHTML = `
            <div class="transcript-avatar ${isInterviewer ? 'interviewer-avatar' : 'user-avatar'}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/>
                <circle cx="12" cy="7" r="4"/>
              </svg>
            </div>
            <div class="transcript-bubble">
              <div class="transcript-badges">
                <span class="badge ${isInterviewer ? 'badge-interviewer' : 'badge-you'}">
                  ${isInterviewer ? 'Interviewer' : 'You'}
                </span>
              </div>
              <div class="transcript-text">${escHtml(t.text)}</div>
              <div class="transcript-time">${escHtml(t.time || '')}</div>
            </div>
          `;
          els.transcriptFeed.appendChild(entry);
        });
      }

      // Update UI Banner and classes
      const bannerDate = new Date(data.exportedAt);
      $('replayBannerText').textContent = `⚠️ Replay Mode: Viewing session from ${bannerDate.toLocaleDateString()} ${bannerDate.toLocaleTimeString()}`;
      $('replayBanner').style.display = 'flex';
      document.body.classList.add('replay-active');
      
      toggleSettings(); // Close settings drawer
      showToast('📂 Session replay loaded!', 'success');

    } catch (err) {
      console.error('Session replay load failed:', err);
      showToast('❌ Failed to load replay: ' + err.message, 'error');
    }
  };
  reader.readAsText(file);
}

function exitReplayMode() {
  if (!state.replayMode || !state.savedStateBeforeReplay) return;

  // Restore live session state
  const cached = state.savedStateBeforeReplay;
  state.sessionTime = cached.sessionTime;
  state.transcriptHistory = cached.transcriptHistory;
  state.lastAnswer = cached.lastAnswer;
  els.answersFeed.innerHTML = cached.answersFeedHtml;
  els.transcriptFeed.innerHTML = cached.transcriptFeedHtml;

  // Reset Replay Mode flags
  state.replayMode = false;
  state.savedStateBeforeReplay = null;

  // Hide Replay Banner and remove styles
  $('replayBanner').style.display = 'none';
  document.body.classList.remove('replay-active');
  $('replayFileSelector').value = '';

  showToast('👁 Returned to Live Session', 'success');
}

// ─── Resume PDF Drag-and-Drop & Parser ─────────────────────────

function initDragAndDrop() {
  const dropZone = $('resumeDropZone');
  const fileInput = $('resumeFileSelector');

  if (!dropZone || !fileInput) return;

  // Open file selector on click
  dropZone.addEventListener('click', () => fileInput.click());

  // Prevent default drag behaviors
  ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, preventDefaults, false);
    document.body.addEventListener(eventName, preventDefaults, false);
  });

  // Handle hover visual states
  ['dragenter', 'dragover'].forEach(eventName => {
    dropZone.addEventListener(eventName, () => dropZone.classList.add('drag-over'), false);
  });
  ['dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, () => dropZone.classList.remove('drag-over'), false);
  });

  // Handle dropped files
  dropZone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const files = dt.files;
    if (files.length > 0) {
      processResumeFile(files[0]);
    }
  }, false);

  // Handle file picker selection
  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
      processResumeFile(e.target.files[0]);
    }
  });

  function preventDefaults(e) {
    e.preventDefault();
    e.stopPropagation();
  }
}

function processResumeFile(file) {
  const dropZone = $('resumeDropZone');
  if (!dropZone || !file) return;
  const dropZoneText = dropZone.querySelector('.drop-zone-text');
  if (!dropZoneText) return;

  // Enforce PDF format only
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    dropZone.className = 'drop-zone error';
    dropZoneText.textContent = '❌ Only PDF format is supported';
    showToast('Failed: Resume must be a PDF file', 'error');
    return;
  }

  // Update visual UI state to loading/parsing
  dropZone.className = 'drop-zone';
  dropZoneText.textContent = `⏳ Reading ${file.name}...`;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const arrayBuffer = e.target.result;
      const text = await parsePDF(arrayBuffer);
      
      if (!text || text.trim().length === 0) {
        throw new Error('No readable text contents found in PDF');
      }

      // Populate settings textarea & auto-save immediately to state + localStorage
      const resumeTextArea = $('settingResume');
      if (resumeTextArea) {
        resumeTextArea.value = text;
      }
      state.resume = text;
      localStorage.setItem('cocoai_resume', text);

      if (state.deepgramService) {
        state.deepgramService.setContext(state.resume, state.jobDescription);
      }
      
      // Update drop zone success state
      const wordCount = text.split(/\s+/).filter(Boolean).length;
      updateResumeDropZoneState();
      showToast(`✅ PDF resume parsed & activated (${wordCount} words)!`, 'success');

    } catch (err) {
      console.error('PDF parse failed:', err);
      dropZone.className = 'drop-zone error';
      dropZoneText.textContent = `❌ Error: ${err.message}`;
      showToast('Failed to parse PDF: ' + err.message, 'error');
    }
  };

  reader.onerror = () => {
    dropZone.className = 'drop-zone error';
    dropZoneText.textContent = '❌ Failed to read file';
    showToast('Failed to read file contents', 'error');
  };

  reader.readAsArrayBuffer(file);
}

async function parsePDF(arrayBuffer) {
  const pdfjsLib = window['pdfjs-dist/build/pdf'] || window.pdfjsLib;
  if (!pdfjsLib) {
    throw new Error('PDF.js engine is loading... Please try again in a moment.');
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'services/pdf.worker.min.js';

  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  let fullText = '';

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();
    const pageText = textContent.items.map(item => item.str).join(' ');
    fullText += pageText + '\n';
  }

  return fullText;
}

function updateResumeDropZoneState() {
  const dropZone = $('resumeDropZone');
  if (!dropZone) return;
  const dropZoneText = dropZone.querySelector('.drop-zone-text');
  if (!dropZoneText) return;

  const currentResumeText = $('settingResume') ? $('settingResume').value.trim() : state.resume;

  if (currentResumeText) {
    const wordCount = currentResumeText.split(/\s+/).filter(Boolean).length;
    dropZone.className = 'drop-zone success';
    dropZoneText.textContent = `✅ Active Resume Injected (${wordCount} words)`;
  } else {
    dropZone.className = 'drop-zone';
    dropZoneText.textContent = 'Drag & drop PDF Resume or click to upload';
  }
}

// ─── Account & Auth Bridge ─────────────────────────────────────

function getUserTierAndProfile() {
  if (state.brokerAuthenticated && state.brokerUser) {
    const profile = state.brokerProfile || {};
    const tier = profile.subscription_tier || 'free';
    return { session: { user: state.brokerUser, profile }, profile, tier };
  }
  const rawSession = localStorage.getItem('cocoai_user_session');
  let session = null;
  try {
    session = rawSession ? JSON.parse(rawSession) : null;
  } catch (e) {
    session = null;
  }
  const profile = (session && session.user) ? (session.profile || {}) : {};
  const tier = profile.subscription_tier || 'free';
  return { session, profile, tier };
}

if (window.electronAPI && window.electronAPI.onAuthSynced) {
  window.electronAPI.onAuthSynced((sessionData) => {
    try {
      if (sessionData && sessionData.mode === 'broker' && sessionData.authenticated) {
        state.brokerAuthenticated = true;
        state.brokerUser = sessionData.user || null;
        state.brokerProfile = sessionData.profile || null;
        state.apiKeys = { cerebras: '', deepgram: '', gemini: '', nvidia: '', groq: '' };
        localStorage.removeItem('cocoai_user_session');
        initDeepgram();
        updateDesktopAccountUI();
        showToast('🎉 Logged in to CocoAI Desktop!', 'success');
        return;
      }
      if (sessionData && sessionData.mode === 'broker-error') {
        showToast('❌ ' + (sessionData.error || 'Sign-in code expired or invalid.'), 'error');
        return;
      }
      if (sessionData && state.brokerEnabled && sessionData.authenticated === false && sessionData.mode === 'local') {
        state.brokerAuthenticated = false;
        state.brokerUser = null;
        state.brokerProfile = null;
        updateDesktopAccountUI();
        return;
      }
      if (!state.brokerEnabled || state.brokerLegacyAllowed) {
        localStorage.setItem('cocoai_user_session', JSON.stringify(sessionData));
        updateDesktopAccountUI();
        showToast('🎉 Logged in to CocoAI Desktop!', 'success');
      }
    } catch (e) {
      console.error('Failed to save synced auth session:', e);
    }
  });
}

async function pasteAuthKeyFromClipboard() {
  try {
    const text = await navigator.clipboard.readText();
    const trimmed = (text || '').trim();
    if (!trimmed) {
      showToast('Clipboard is empty', 'error');
      return;
    }

    // Phase B: Exchange single-use broker auth code via main process (never stores tokens in renderer).
    if (
      state.brokerEnabled &&
      window.electronAPI &&
      window.electronAPI.brokerExchangeCode &&
      /^[A-Za-z0-9_-]{32,128}$/.test(trimmed)
    ) {
      const res = await window.electronAPI.brokerExchangeCode(trimmed);
      if (res && res.ok) {
        state.brokerAuthenticated = true;
        state.brokerUser = res.user || null;
        state.brokerProfile = res.profile || null;
        state.apiKeys = { cerebras: '', deepgram: '', gemini: '', nvidia: '', groq: '' };
        localStorage.removeItem('cocoai_user_session');
        initDeepgram();
        updateDesktopAccountUI();
        showToast('🎉 Account linked to CocoAI Desktop!', 'success');
      } else {
        showToast('❌ ' + ((res && res.error) || 'Invalid or expired sign-in code.'), 'error');
      }
      return;
    }

    if (state.brokerEnabled && !state.brokerLegacyAllowed) {
      showToast('❌ Paste a valid single-use Sign-In Code from the website.', 'error');
      return;
    }

    let data = null;
    try {
      data = JSON.parse(trimmed);
    } catch (e) {
      try {
        data = JSON.parse(atob(trimmed));
      } catch (err) {
        data = null;
      }
    }
    if (data && (data.user || data.session?.user || data.profile)) {
      const sessionObj = data.session || data;
      localStorage.setItem('cocoai_user_session', JSON.stringify(sessionObj));
      updateDesktopAccountUI();
      showToast('🎉 Account linked to CocoAI Desktop!', 'success');
    } else {
      showToast('❌ Invalid Auth Key in clipboard', 'error');
    }
  } catch (err) {
    showToast('Failed to read clipboard: ' + err.message, 'error');
  }
}

function toggleProfileDrawer() {
  const drawer = $('profileDrawer');
  const overlay = $('profileDrawerOverlay');
  if (!drawer || !overlay) return;

  if (drawer.classList.contains('open')) {
    drawer.classList.remove('open');
    overlay.classList.remove('open');
    overlay.style.display = 'none';
  } else {
    updateDesktopAccountUI();
    drawer.classList.add('open');
    overlay.classList.add('open');
    overlay.style.display = 'block';
  }
}

function openWebsitePricing(e) {
  if (e) e.preventDefault();
  const pricingUrl = 'https://coco-ai-cyan.vercel.app/#pricing';
  if (window.electronAPI && window.electronAPI.openExternal) {
    window.electronAPI.openExternal(pricingUrl);
  } else {
    window.open(pricingUrl, '_blank');
  }
  showToast('Opening Pricing & Upgrade page...', 'info');
}

function updateDesktopAccountUI() {
  const setTxt = (id, text) => {
    const el = $(id);
    if (el) el.textContent = text;
  };
  const setCls = (id, cls) => {
    const el = $(id);
    if (el) el.className = cls;
  };

  const { session } = getUserTierAndProfile();

  if (session && session.user) {
    const user = session.user;
    const profile = session.profile || {};
    const email = user.email || 'User';
    const displayName = profile.display_name || user.user_metadata?.full_name || email.split('@')[0];
    const tier = profile.subscription_tier || 'free';

    setTxt('userAccountEmail', email);
    setTxt('userModalEmail', email);
    setTxt('userModalDisplayName', displayName);

    // Avatar
    const avatarImg1 = $('userAvatarImg');
    const avatarBadge1 = $('userAvatarBadge');
    const avatarImg2 = $('userModalAvatarImg');
    const avatarBadge2 = $('userModalAvatarBadge');

    if (profile.avatar_url) {
      if (avatarImg1) { avatarImg1.src = profile.avatar_url; avatarImg1.style.display = 'block'; }
      if (avatarBadge1) avatarBadge1.style.display = 'none';
      if (avatarImg2) { avatarImg2.src = profile.avatar_url; avatarImg2.style.display = 'block'; }
      if (avatarBadge2) avatarBadge2.style.display = 'none';
    } else {
      const initial = (email[0] || '👤').toUpperCase();
      if (avatarBadge1) { avatarBadge1.textContent = initial; avatarBadge1.style.display = 'block'; }
      if (avatarImg1) avatarImg1.style.display = 'none';
      if (avatarBadge2) { avatarBadge2.textContent = initial; avatarBadge2.style.display = 'block'; }
      if (avatarImg2) avatarImg2.style.display = 'none';
    }

    // Badge & Limits
    let badgeText = 'Free Tier';
    let badgeCls = 'account-badge free';
    let tokensStr = `${(typeof profile.tokens_remaining === 'number' ? profile.tokens_remaining : 50000).toLocaleString()} / 50,000`;
    let audioStr = `${(typeof profile.audio_minutes_remaining === 'number' ? profile.audio_minutes_remaining : 30.0).toFixed(1)} / 30.0 mins`;

    if (tier === 'developer') {
      badgeText = '👑 Developer (Founder)';
      badgeCls = 'account-badge developer';
      const remT = (typeof profile.tokens_remaining === 'number' && profile.tokens_remaining <= 1500000) ? profile.tokens_remaining : 1500000;
      const limT = 1500000;
      const remA = (typeof profile.audio_minutes_remaining === 'number' && profile.audio_minutes_remaining <= 2000) ? profile.audio_minutes_remaining : 2000;
      const limA = 2000;
      tokensStr = `${remT.toLocaleString()} / ${limT.toLocaleString()}`;
      audioStr = `${remA.toFixed(1)} / ${limA.toFixed(1)} mins`;
    } else if (tier === 'pro') {
      badgeText = '⚡ Pro Plan';
      badgeCls = 'account-badge pro';
      const remT = (typeof profile.tokens_remaining === 'number' && profile.tokens_remaining <= 500000) ? profile.tokens_remaining : 500000;
      const limT = 500000;
      const remA = (typeof profile.audio_minutes_remaining === 'number' && profile.audio_minutes_remaining <= 300) ? profile.audio_minutes_remaining : 300;
      const limA = 300;
      tokensStr = `${remT.toLocaleString()} / ${limT.toLocaleString()}`;
      audioStr = `${remA.toFixed(1)} / ${limA.toFixed(1)} mins`;
    } else if (tier === 'standard') {
      badgeText = '🚀 Standard Plan';
      badgeCls = 'account-badge standard';
      const remT = (typeof profile.tokens_remaining === 'number' && profile.tokens_remaining <= 150000) ? profile.tokens_remaining : 150000;
      const limT = 150000;
      const remA = (typeof profile.audio_minutes_remaining === 'number' && profile.audio_minutes_remaining <= 120) ? profile.audio_minutes_remaining : 120;
      const limA = 120;
      tokensStr = `${remT.toLocaleString()} / ${limT.toLocaleString()}`;
      audioStr = `${remA.toFixed(1)} / ${limA.toFixed(1)} mins`;
    }

    setTxt('userPlanBadge', badgeText);
    setCls('userPlanBadge', badgeCls);
    setTxt('userModalPlanBadge', badgeText);
    setCls('userModalPlanBadge', badgeCls);

    setTxt('userTokensVal', tokensStr);
    setTxt('userModalTokensVal', tokensStr);
    setTxt('userAudioVal', audioStr);
    setTxt('userModalAudioVal', audioStr);

    const btnText = '🚪 Sign Out';
    const authHandler = () => handleDesktopAuthAction('logout');
    const authBtn1 = $('accountAuthBtn');
    const authBtn2 = $('userModalAuthBtn');
    if (authBtn1) { authBtn1.textContent = btnText; authBtn1.onclick = authHandler; }
    if (authBtn2) { authBtn2.textContent = btnText; authBtn2.onclick = authHandler; }

  } else {
    setTxt('userAccountEmail', 'Not Signed In');
    setTxt('userModalEmail', 'Not Signed In');
    setTxt('userModalDisplayName', 'Guest User');

    const avatarBadge1 = $('userAvatarBadge');
    const avatarImg1 = $('userAvatarImg');
    const avatarBadge2 = $('userModalAvatarBadge');
    const avatarImg2 = $('userModalAvatarImg');

    if (avatarBadge1) { avatarBadge1.textContent = '👤'; avatarBadge1.style.display = 'block'; }
    if (avatarImg1) avatarImg1.style.display = 'none';
    if (avatarBadge2) { avatarBadge2.textContent = '👤'; avatarBadge2.style.display = 'block'; }
    if (avatarImg2) avatarImg2.style.display = 'none';

    setTxt('userPlanBadge', 'Free Tier');
    setCls('userPlanBadge', 'account-badge free');
    setTxt('userModalPlanBadge', 'Free Tier');
    setCls('userModalPlanBadge', 'account-badge free');

    setTxt('userTokensVal', '50,000 / 50,000');
    setTxt('userModalTokensVal', '50,000 / 50,000');
    setTxt('userAudioVal', '30.0 / 30.0 mins');
    setTxt('userModalAudioVal', '30.0 / 30.0 mins');

    const btnText = '🔑 Sign In with Website';
    const authHandler = () => handleDesktopAuthAction('login');
    const authBtn1 = $('accountAuthBtn');
    const authBtn2 = $('userModalAuthBtn');
    if (authBtn1) { authBtn1.textContent = btnText; authBtn1.onclick = authHandler; }
    if (authBtn2) { authBtn2.textContent = btnText; authBtn2.onclick = authHandler; }
  }
}

async function handleDesktopAuthAction(action) {
  if (action === 'logout') {
    if (state.deepgramService) {
      state.deepgramService.stop();
    }
    if (window.electronAPI && window.electronAPI.brokerSignOut) {
      try { await window.electronAPI.brokerSignOut(); } catch (_) {}
    }
    state.brokerAuthenticated = false;
    state.brokerUser = null;
    state.brokerProfile = null;
    localStorage.removeItem('cocoai_user_session');
    if (window.electronAPI && window.electronAPI.getApiKeys) {
      try { state.apiKeys = await window.electronAPI.getApiKeys(); } catch (_) {}
    }
    initDeepgram();
    updateDesktopAccountUI();
    showToast('Signed out of CocoAI', 'info');
  } else {
    const loginUrl = 'https://coco-ai-cyan.vercel.app/login';
    if (window.electronAPI && window.electronAPI.openExternal) {
      window.electronAPI.openExternal(loginUrl);
    } else {
      window.open(loginUrl, '_blank');
    }
    showToast('Opening login page... Local API keys work offline anytime.', 'info');
  }
}

