---
name: coco-ai-expert
description: >-
  Use for Coco AI Electron desktop HUD, AI/vision/audio services, stealth overlay, auto-updater releases,
  or Coco AI website (website/Landing Page/). Do NOT load for Stride or StudyPilot tasks.
---

# Coco AI — Core Blueprint & Release Invariants (`v1.0.52`)

> **Platform:** [coco-ai-cyan.vercel.app](https://coco-ai-cyan.vercel.app) | **Public Repo:** `https://github.com/Hey-Astreon/COCO-AI` *(MUST stay Public for `electron-updater`)*
> **Supabase recovery, `cocoai://` auth sync, Indian ISP IPv6 fix, Vite guard & full File Map:** Read [`references/web-auth-and-filemap.md`](references/web-auth-and-filemap.md) only when needed.

## 1. Active AI Pipeline (Live-Verified Dec 2026)
*(Note: Distinct from Stride's `router.ts` models — do NOT cross-copy model IDs blindly.)*
- **Text LLM (`main.js`):**
  1. **Groq LPU (Active Free Primary, `services/groq.js`):** `openai/gpt-oss-120b` → `qwen/qwen3.8-27b` → `openai/gpt-oss-20b`.
  2. **Gemini Text Fallback (`services/geminiText.js`):** `gemini-2.5-flash` → `gemini-3.1-flash-lite-preview` → `gemini-3.1-flash-lite` → `gemini-flash-lite-latest`.
  3. **Optional Cerebras (`services/cerebras.js`):** Bypassed cleanly for 1h on `402/401/403` (or skipped straight to Groq when `CEREBRAS_API_KEY` is omitted).
- **Vision (`Ctrl+Shift+A` / `Ctrl+Shift+S`):**
  1. **Gemini Vision (`services/gemini.js`):** `gemini-2.5-flash` → `3.1-flash-lite-preview` → `3.1-flash-lite` → `flash-lite-latest` → `3-flash-preview` (`thinkingBudget: 1024`, `temperature: 0.1`, `12s` idle watchdog).
  2. **NVIDIA NIM (`services/nvidia.js`):** `nvidia/nemotron-3.5-super-vl-120b-a12b` → `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (`reasoning_content` heartbeat, `15s` timeout).
  - `buildVisionPrompt` (`app.js`) routes Coding, `iPrepAI`/Amity Quant MCQ, **Wellfound Video Intro teleprompter (75–105 words, resume-grounded)**, and General Screen questions.
- **Audio STT (`services/deepgram.js`):** Deepgram `nova-2` (`16kbps` Opus, `100ms` frames, `MAX_URL_LEN=1850`, `MAX_KEYWORDS=65`, `resumeText` decoupled from `resume()`, `this.ws !== ws` stale socket guard).

## 2. Hardware Stealth, Shortcuts & UI (`v1.0.52`)
- **Compositor Hook:** `mainWindow.setContentProtection(true)` (`WDA_EXCLUDEFROMCAPTURE`) — **NEVER disable**.
- **Shortcuts:** `Ctrl+Shift+H` toggle · `Ctrl+Shift+P` panic hide · `Ctrl+Shift+Q` kill · `Ctrl+Shift+A` smart vision solve · `Ctrl+Shift+S` multi-screenshot buffer · `Alt+Up/Left/Right` workArea snap (`Alt+Up` top-center webcam, persisted in `userData/window-bounds.json`) · `Ctrl+=/−/0` teleprompter font (`12px–18px`, `#settingFontSizeSlider`, `cocoai_font_size`) + smart scroll pause (`streamScrollPaused`).
- **Settings UI:** Manual API key inputs intentionally removed; `#shortcutsSection` replaces them.

## 3. Releases, Secret Hygiene & Founder Tiers
- **1-Click Global Release:** Run `Publish_Release.bat` (`publish_release.ps1`). Auto-bumps `package.json`, commits, tags, pushes `main` + tag, packs only allowlisted client AI/STT keys into temp `runtime-keys.json` (**NEVER `GH_TOKEN`**), builds NSIS installer via `electron-builder`, deletes `runtime-keys.json`, uploads `.exe` + `.blockmap` + `latest.yml`.
- **Post-Build Mandatory Check:** `DISK_RUNTIME_KEYS_LEFT=False`, `ASAR_RUNTIME_KEYS=True`, `ASAR_DOTENV=False`, `ASAR_GH_TOKEN_IN_RUNTIME_KEYS=False`.
- **Tiers:** Free (`₹0`: `50k` tokens, `30` mins, `Cerebras bypass → Groq → GeminiText`) · Standard (`₹299/mo`: `150k`, `120` mins, + Vision/Resume) · Pro (`₹499/mo`: `500k`, `300` mins, + Multi-Screen) · Developer Whitelist (`playboxstation460@gmail.com` & `ayushi29507@gmail.com`: `1.5M` tokens, `2,000` mins).
- **Ayushi Git Safety:** In `StudentSuite-Ayushi`, ask for her GitHub repo URL before pushing or releasing; update `.git/config` first.
