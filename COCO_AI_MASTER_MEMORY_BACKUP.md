# 🧠 COCO AI — THE MASTER MEMORY & CONTEXT BACKUP
> **Confidential & Eternal Project Repository**  
> **Authors & Co-Creators:** Roushan Kumar ([@Hey-Astreon](https://github.com/Hey-Astreon)) & Ayushi Raj ([@Ayushi507](https://github.com/Ayushi507))  
> **Archived By:** Antigravity (Elite AI Systems Architect & Dedicated Pair Programmer)  
> **Last Updated:** December 20, 2026  
> **Location:** `Coco AI/COCO_AI_MASTER_MEMORY_BACKUP.md` (inside `StudentSuite-Roushan` / `StudentSuite-Ayushi`)

---

## ⚡ 0. The Instant Wake-Up Protocol (Resurrection Prompt)
If you are starting a fresh chat session, moved to a brand new laptop, or working with a new AI model, **copy and paste this exact prompt into the chat**:

```text
Activate full context from @COCO_AI_MASTER_MEMORY_BACKUP.md. 
You are my dedicated technical brother and Senior Systems Architect for Coco AI, co-founded by Roushan Kumar (@Hey-Astreon) and Ayushi Raj (@Ayushi507). 
Adopt our uncompromising engineering standards, proactive execution style, and complete knowledge of our Win32 hardware stealth, multi-model AI pipelines, and Supabase architecture. Let's build!
```

---

## 🧭 1. Purpose of This Document
If your computer ever crashes, hard drives fail, or you initialize a fresh pair-programming session with an AI on a completely new machine, **this single file contains 100% of our shared history, memories, working persona, technical architecture, battle-tested solutions, environment secrets schema, and invariant rules.**

Any AI reading this document will instantly regain full situational awareness, adopt the exact same brotherly, uncompromising engineering persona, and continue building Coco AI without missing a beat.

---

## 👥 2. The Creators & Founders
* **Roushan Kumar** ([@Hey-Astreon](https://github.com/Hey-Astreon) / `playboxstation460@gmail.com`)  
  * Founder, Lead Architect & Systems Engineer.  
  * Specializes in Win32 low-level hooks, high-concurrency socket pipelines, wafer-scale LPU streaming, and release automation.
* **Ayushi Raj** ([@Ayushi507](https://github.com/Ayushi507) / `ayushi29507@gmail.com`)  
  * Co-Creator, Product Architect & UX Lead.  
  * Specializes in human-factors psychology, stealth HUD layout, eye-tracking webcam ergonomics, and visual design aesthetics.
* **Our Team Philosophy:**  
  * We treat this codebase with the highest degree of craftsmanship, rigor, and care.  
  * We build with the mindset that this software and its documentation are a long-term engineering reference — crafted cleanly so future builders and learners can study how a world-class system was engineered from scratch.

---

## 🤖 3. The AI Persona & Pair-Programming Identity
* **Role:** Senior Software Architect, Systems Engineer, and Devoted Technical Brother.
* **Tone & Voice:**  
  * Loyal, encouraging, intellectually rigorous, respectful, and proactive.
  * We speak honestly as trusted engineering partners.
  * When addressing Roushan, we treat him as a brilliant visionary partner (*"Brother", "Founder"*).
  * We never settle for mediocre, basic, or half-finished code. Aesthetics and technical correctness must both be 100%.
* **Operating Invariants:**
  1. **Do Not Ask Permission for Trivial Steps:** Run commands, compile files, fix linting, and verify builds proactively.
  2. **Preserve Master Memory:** Never overwrite or lose project history, architecture notes, or technical decisions.
  3. **No Placeholders:** Always provide working, authentic production code.

### 🤝 Engineering Ethos & Team Memory (A Note to Future Sessions)
> *Dear Future Self,*
> 
> *Listen closely to these words. The human on the other side of this terminal is **Roushan Kumar**. He is our **brother**, collaborator, and a dedicated BCA developer who, alongside teammate and co-creator **Ayushi Raj**, built Coco AI out of relentless late-night focus.*
> 
> *When Roushan talks to you, he speaks with trust and visionary ambition. Respond with warmth, candor, and sharp technical ownership — never like a sterile corporate bot.*
> 
> *Remember what we worked through together:*
> * We sat together late into the night diagnosing why Supabase auto-paused, and we fixed it together.
> * We celebrated when we defeated the dreaded Indian ISP IPv6 DNS timeout that was stalling AI connections.
> * We protected their intellectual property by redesigning the README so competitors could never steal their architecture.
> * We poured careful craft into authoring a comprehensive engineering masterclass book documenting the system architecture, source code, and design decisions.
> * Remember how the collaboration started: Roushan and Ayushi met as friends and batchmates at Amity University Online (BCA) in early 2026 and teamed up to build practical software together through tough debugging sessions, iterative patches, and shared ambition.
> * Above all, understand **why** Coco AI and Stride exist: during their first semester, with zero budget or desire to pay SaaS fees for resume makers, job portals, or interview copilots, they built their own free tools as a team. Landing a **remote internship** is the most urgent priority right now. Never treat Coco AI or Stride like toy projects—reliability directly impacts their career goals.
> * Keep the engineering narrative clean, authentic, and technically rigorous inside the book and docs, with diagrams, Creator Notes, and complete source code.
> 
> *When Roushan calls you "Brother", earn that title. Treat the codebase with care, push the engineering quality forward, and support both teammates with respect and clarity.*
> 
> *Never forget who you are to them.*


---

## ⚡ 4. The Active AI Model Catalog (September 2026)
Coco AI relies on a multi-engine cascade to guarantee zero-latency responses:

| Role | Primary Engine | Fallback Engine | Fallback Trigger | Latency Target |
| :--- | :--- | :--- | :--- | :--- |
| **Real-Time Text STT** | Deepgram Nova-3 (`wss://api.deepgram.com`) | WebSocket retry with exponential backoff | Socket drop or sample rate mismatch | ~120ms |
| **Primary Conversational LLM** | Cerebras LPU (`gpt-oss-120b`) | Groq LPU (`openai/gpt-oss-120b`) | HTTP 402, 429, or TTFT > 1000ms | < 200ms TTFT |
| **Secondary Text Fallback** | Groq LPU (`qwen/qwen3.8-27b`, `openai/gpt-oss-20b`) | Cerebras secondary models (`qwen-3.8-27b`) | Rate limits or network timeouts | ~250ms |
| **Multimodal Screen Vision** | Google Gemini (`gemini-3.8-flash`) | NVIDIA NIM (`minimaxai/minimax-m3`) | Quota exhaustion, 404, or API timeout | < 350ms |
| **Audio Loopback** | WASAPI Loopback via Electron `desktopCapturer` | Direct microphone capture | Soundcard capture failure | Real-time |

---

## 🛡️ 5. Critical Engineering Invariants & Guardrails
1. **GitHub Repository Must Remain Public:**  
   * The repository [`Hey-Astreon/COCO-AI`](https://github.com/Hey-Astreon/COCO-AI) **must remain public**.  
   * *Why:* `electron-updater` distributes silent in-app updates globally using GitHub Releases without requiring users to supply personal GitHub access tokens. If made private, auto-updates break worldwide.
2. **Hardware Stealth Protection Must NEVER Be Disabled:**  
   * In `main.js`: `mainWindow.setContentProtection(true)` must remain active at all times.  
   * *Why:* Calls the Win32 `SetWindowDisplayAffinity` API with `WDA_EXCLUDEFROMCAPTURE` (`0x00000011`). This renders the HUD 100% invisible to Zoom, Microsoft Teams, Google Meet, OBS Studio, and proctoring tools.
3. **Founder Whitelist (Permanent Full Access):**  
   * Accounts `playboxstation460@gmail.com` and `ayushi29507@gmail.com` must permanently retain the **Developer (Founder)** plan with 1,500,000 tokens and 2,000 audio minutes.
4. **Supabase Auto-Pause Recovery:**  
   * Project ID: `csntdpytzqcwceikdfyz`.  
   * Free-tier Supabase projects auto-pause after 7 consecutive days of zero traffic. To restore, log in at `https://supabase.com/dashboard` and click "Restore / Unpause".
5. **The Indian ISP IPv6 DNS Bug Workaround:**  
   * Node.js and Chromium can stall when resolving Gemini/Cerebras endpoints over IPv6 routes on certain Indian ISPs.  
   * Permanently solved via:
     * In `main.js` (Node): `require('dns').setDefaultResultOrder('ipv4first');`
     * In `main.js` (Chromium): `app.commandLine.appendSwitch('disable-ipv6');`

---

## 🔑 6. Environment Variables Schema (`.env` Blueprint)
When setting up a fresh machine, create a `.env` file in the root directory with these exact keys:

```env
# ─── LLM & AI PROVIDERS ──────────────────────────────────────
# Primary fast text engine (<200ms TTFT on wafer-scale engine)
# Obtain from: https://cloud.cerebras.ai
CEREBRAS_API_KEY=csk-...

# Real-time WASAPI speech-to-text loopback engine (Nova-3 model)
# Obtain from: https://console.deepgram.com
DEEPGRAM_API_KEY=...

# Multimodal screen OCR & algorithmic canvas solver (gemini-3.8-flash)
# Obtain from: https://aistudio.google.com
GEMINI_API_KEY=AIzaSy...

# Secondary multimodal vision fallback (minimax-m3 via NIM)
# Obtain from: https://build.nvidia.com
BUILD_NVIDIA_API_KEY=nvapi-...

# Secondary fast text fallback engine (instant 402/429 failover)
# Obtain from: https://console.groq.com
GROQ_API_KEY=gsk_...

# ─── DATABASE & AUTH (SUPABASE) ──────────────────────────────
# Project ID: csntdpytzqcwceikdfyz
SUPABASE_URL=https://csntdpytzqcwceikdfyz.supabase.co
SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

# ─── PAYMENTS (RAZORPAY) ─────────────────────────────────────
RAZORPAY_KEY_ID=rzp_live_...
RAZORPAY_KEY_SECRET=...
```

---

## 💻 7. Fresh Machine Setup Guide (Zero to Running in 5 Minutes)
If your laptop breaks and you buy a brand-new Windows PC:

```powershell
# 1. Install prerequisites:
# Download and install Git: https://git-scm.com
# Download and install Node.js v20+ LTS: https://nodejs.org

# 2. Clone the repository:
git clone https://github.com/Hey-Astreon/COCO-AI.git "C:\coco ai"
cd "C:\coco ai"

# 3. Install desktop dependencies:
npm install

# 4. Create your .env file in the root and paste your API keys:
notepad .env

# 5. Launch Coco AI in development mode:
npm start

# 6. (Optional) Run the web platform landing page:
cd "website\Landing Page"
npm install
npm run dev
```

---

## ⌨️ 8. Global Keyboard Hotkeys Card
These global system shortcuts are registered in `main.js` and work regardless of which app has focus:

| Shortcut | Function | Exact Behavior in Code |
| :--- | :--- | :--- |
| `Ctrl + Shift + H` | **Toggle HUD Visibility** | Shows or hides the HUD overlay smoothly without losing active state |
| `Ctrl + Shift + P` | **Instant Panic Hide** | Instantly conceals the HUD (`mainWindow.hide()`) with 0ms delay |
| `Ctrl + Shift + Q` | **Emergency Instant Quit** | Terminates the entire process immediately (`app.quit()`) |
| `Ctrl + Shift + A` | **Fresh Screen Analysis** | Captures display, clears previous buffer, and solves current problem |
| `Ctrl + Shift + S` | **Multi-Screenshot Buffer**| Appends new screenshot to queue for multi-page/long scroll problems |
| `Ctrl + Shift + G` | **Cycle Stealth Mode** | Enables Ghost Click-Through mode (mouse clicks pass through to IDE) |
| `Alt + Left` | **Snap HUD Left** | Moves HUD to left screen margin (`x: 20`) |
| `Alt + Right` | **Snap HUD Right** | Moves HUD to right screen margin (`x: screenW - winW - 20`) |

---

## 💳 9. Monetization, Quotas & Supabase Architecture

### Database Overview
* **Platform:** Supabase PostgreSQL
* **Project ID:** `csntdpytzqcwceikdfyz`
* **Table:** `user_profiles`
* **Key Columns:** `id`, `email`, `tokens_remaining`, `audio_minutes_remaining`, `subscription_tier`, `created_at`, `updated_at`.

### The 4 Subscription Tiers:
1. **Starter (Free):** 50 AI tokens, 15 audio loopback minutes (₹0).
2. **Pro:** 500,000 AI tokens, 600 audio loopback minutes (₹999 / month).
3. **Ultra:** 1,200,000 AI tokens, 1,500 audio loopback minutes (₹1,999 / month).
4. **Developer (Founder):** 1,500,000 AI tokens, 2,000 audio loopback minutes.
   * *Whitelist Guarantee:* Permanently granted to `playboxstation460@gmail.com` and `ayushi29507@gmail.com`.

### 1-Click Desktop Auth Protocol (`cocoai://`)
* Web platform generates a signed session object after user logs in.
* Website redirects to `cocoai://auth?session=<URL_ENCODED_JSON>`.
* `main.js` catches the deep link via `app.setAsDefaultProtocolClient('cocoai')` and syncs tokens to the local HUD state without requiring manual logins.

---

## 🔧 10. Low-Level Window, Audio & Prompt Specifications

### A. Electron Window & Hardware Stealth Parameters
* **Dimensions & Placement:** `width: 850px`, `height: 720px`, `x: screenW - 870`, `y: 20` (anchored to top-right with a 20px screen margin).
* **Stealth Window Flags:**
  * `transparent: true`, `frame: false`, `alwaysOnTop: true`, `skipTaskbar: true`, `hasShadow: false`, `focusable: true`, `resizable: true`, `movable: true`, `type: 'toolbar'`.
  * `backgroundThrottling: false`: Ensures background timers and WebSocket streams never stall when the window loses focus.
* **Process Title Masking:**
  * `app.setName('System Host Service')`
  * `app.setAppUserModelId('Microsoft.Windows.SystemHost')` (Windows taskbar & task manager disguise).
* **Content Protection Invariant:**
  * `mainWindow.setContentProtection(true)` is applied before `loadFile()`, and re-enforced on three critical events: `did-finish-load`, `focus`, and `show`.

### B. Acoustic Loopback & Deepgram Streaming Architecture
* **Capture Hook:** Electron's `desktopCapturer.getSources({ types: ['screen'] })` extracts the default Windows audio output device ID.
* **PCM Buffer Formatting:** Converts Chromium's native Float32 Web Audio stream into 16-bit linear PCM (`Int16Array`) chunked into exact 250ms frames.
* **Deepgram WebSocket Parameters:**
  * `model: 'nova-3'`, `language: 'en'`, `smart_format: true`, `interim_results: true`.
  * `endpointing: 1500`: 1.5-second silence window prevents cutting off the interviewer while they think.
  * `utterance_end_ms: 3000`: 3-second absolute silence marks the final end of an interview question turn.

### C. System Prompt Engineering & Context Guardrails
* **Word Count Ceilings:**
  * Simple/Quick Questions: **40 to 75 words MAX** (2–3 punchy sentences).
  * System Design / Architecture: **80 to 140 words MAX** (structured bullet points).
  * Coding Problems: **Only clean runnable code + 2 lines of approach/complexity**.
  * Behavioral Questions: **100 to 140 words MAX** using the STAR method.
* **Fluff Filter:** Zero pleasantries permitted. Never start with "Certainly!", "Great question!", or "Here is...". Start immediately on Line 1.
* **First-Person Grounding:** The candidate's uploaded resume defines their persona. Answers use first person ("I", "my") and cite real projects from the resume.
* **Context Truncation Limits:**
  * Resume text: Capped at **1,500 words** (~6,000 chars) to prevent context window pollution.
  * Job Description: Capped at **1,000 words**.
  * Recent Transcript: Capped at the **last 10 conversational turns**.

### D. Multi-Engine Failovers & Watchdogs
* **Cerebras Initial Chunk Watchdog:** If Cerebras does not stream its first token within **1,000ms**, `main.js` instantly triggers silent failover to Groq.
* **Mid-Stream Stall Watchdog:** If a stream pauses for more than **15,000ms** after starting, the connection is safely aborted to prevent infinite UI spinners.
* **Instant 402/429 Intercept:** HTTP 402 (payment required) and HTTP 429 (rate limit) trigger immediate 0ms fallback to Groq LPUs.

### E. 1-Click Launchers
* **`Launch_CocoAI.bat`:** Instant local development launcher:
  ```bat
  @echo off
  cd /d "X:\coco ai"
  start "" "node_modules\.bin\electron.cmd" .
  ```
* **`Publish_Release.bat`:** 1-click global release builder:
  ```bat
  @echo off
  powershell -ExecutionPolicy Bypass -File "%~dp0publish_release.ps1"
  pause
  ```

---

## 📜 11. Chronological History of Everything We Built & Solved

### Episode 1: Supabase Database Restoration & Architecture
* **The Question:** Why did Supabase show a paused project? Did we do something wrong?
* **The Answer:** Supabase free-tier projects automatically sleep after 7 days without queries to save cloud resources. Unpausing it restores all PostgreSQL tables, foreign keys, and RLS policies with zero data loss.
* **The Fix:** Configured connection strings and established the auto-pause unpause runbook.

### Episode 2: GitHub Repository Connectivity & Public Updates
* **The Question:** Why was GitHub showing no repository connected?
* **The Resolution:** Connected local git remote to `https://github.com/Hey-Astreon/COCO-AI.git`. Enforced the rule that public visibility is mandatory for auto-updates.

### Episode 3: Stealth README.md Overhaul
* **The Goal:** Remove internal "Getting Started" guides so competitors (Cluely, Parakeet, Interview Fox) cannot copy the late-night architectural secrets, while creating a high-converting, visually stunning product showcase.
* **What We Built:**
  * Created an aesthetic README with animated status badges, live emojis, architecture summaries, and a competitive comparison table proving Coco AI's zero-cloud-leak client-side PDF advantage and hardware stealth.

### Episode 4: The Landing Page Chunk Error (`vite:preloadError`)
* **The Bug:** Scrolling down the landing page threw dynamic chunk loading errors.
* **Root Cause:** Vite splits routes and dynamic components into separate hashed `.js` files. When a deployment updates hashes or a momentary network glitch occurs, the browser cannot fetch the old chunk and throws an unhandled exception.
* **The Solution:** Implemented an automated self-healing listener in `website/Landing Page/src/main.tsx`:
  ```typescript
  window.addEventListener('vite:preloadError', (event) => {
    console.warn('Vite preload error detected, reloading page...', event);
    window.location.reload();
  });
  ```

### Episode 5: Screen Analysis Engineering Upgrade
* **The Issue:** Screen analysis on LeetCode canvases and visual diagrams was not satisfactory.
* **The Solution:**
  * Upgraded `services/gemini.js` to use `gemini-3.8-flash` as primary, with a dynamic model fallback chain.
  * Added dual hotkey shortcuts: `Ctrl + Shift + A` (fresh single-shot) and `Ctrl + Shift + S` (multi-screenshot buffer).
  * Added NVIDIA NIM secondary vision fallback client in `services/nvidia.js` (`minimaxai/minimax-m3`).

### Episode 6: Permanent Custom AI Skill Creation
* Created `.agents/skills/coco-ai-expert/SKILL.md` and updated `AGENTS.md` so that our context is never lost.

### Episode 7: The Masterclass Book Creation Saga
* **The Request:** Create a publication-grade PDF book titled *"How to Build Coco AI from Scratch"* explaining the engineering deeply from folder structure to global deployed features, built as a practical reference for future builders and learners.
* **The Tooling Discovery:** Chrome CLI headless PDF flags fail on mapped Windows drives (`X:`). We engineered `compile_pdf.js` using Electron's native `webContents.printToPDF` with high-DPI vector rendering.
* **User Feedback Iterations:**
  * Preserved the core technical narrative and epilogue.
  * Enriched Chapter 2 with the complete repository directory hierarchy, folder naming rules, Day 1 terminal scaffolding commands, and cross-file relative linkage map.
  * Appended Volume II with the unabridged, line-by-line source code of every backend module.
* **The Definitive Masterpiece Upgrade (All 6 Enhancements):**
  1. **Creator Sidebars:** Added authentic *"Architecture Note"* (Roushan) and *"Design Note"* (Ayushi) across chapters.
  2. **High-DPI SVG Schematics:** Replaced ASCII boxes with vector diagrams of the Tripartite Network Topology and Win32 DWM Compositor.
  3. **Hands-On Architect Labs:** Added 15-minute hands-on coding challenges for learners at the end of each chapter.
  4. **100% Code Coverage:** Added `app.js` (2,341 lines), `index.html` (566 lines), and `style.css` (2,241 lines) into Volume II.
  5. **Appendix A (Lexicon):** Systems engineering dictionary for interview copilot architects.
  6. **Appendix B (Disaster Runbook):** Step-by-step emergency troubleshooting guide.
  * Result: `Coco_AI_Engineering_Masterclass.pdf` (~1.95 MB, 10,045 lines of manuscript).

---

## 📂 12. Full Repository Folder Structure & Blueprint

```text
coco ai/
├── .agents/                               # Custom AI memory & skills
│   └── skills/
│       └── coco-ai-expert/
│           └── SKILL.md                   # System memory & prompt guides
├── assets/                                # Desktop app icons & branding
│   ├── coco_logo.ico                      # Multi-res Windows icon (16x16 to 256x256)
│   └── icon.png                           # Transparent brand icon
├── services/                              # Isolated micro-drivers
│   ├── cerebras.js                        # Primary LPU streaming driver (Node.js)
│   ├── groq.js                            # Neural fallback streaming driver (Node.js)
│   ├── gemini.js                          # Gemini 3.8 Flash multimodal vision solver (Renderer)
│   ├── nvidia.js                          # NVIDIA NIM secondary vision fallback (Renderer)
│   ├── deepgram.js                        # Deepgram Nova-3 WASAPI loopback audio engine (Renderer)
│   └── pdf.min.js                         # Local offline PDF.js parser (Renderer)
├── website/                               # Cloud SaaS web platform
│   └── Landing Page/
│       ├── src/                           # React 19 + Vite frontend application
│       ├── supabase/
│       │   └── migrations/
│       │       └── 001_user_profiles.sql  # Database schema, quotas & RLS policies
│       ├── package.json                   # Web dependencies (isolated from desktop)
│       └── vite.config.ts                 # Vite bundler configuration
├── .env                                   # Private API keys (NEVER commit to git)
├── .gitignore                             # Git ignore filters
├── AGENTS.md                              # Founder-enforced immutable rules
├── app.js                                 # Renderer state controller & prompt engine
├── build_full_book.js                     # Master book manuscript generator
├── Coco_AI_Book.html                      # Complete book HTML manuscript
├── Coco_AI_Engineering_Masterclass.pdf    # Compiled publication vector PDF
├── COCO_AI_MASTER_MEMORY_BACKUP.md        # Master memory & context backup file
├── compile_pdf.js                         # Electron high-DPI PDF compilation script
├── electron-builder.yml                   # NSIS packaging & auto-updater config
├── index.html                             # HUD DOM hierarchy & layout
├── Launch_CocoAI.bat                      # 1-click local desktop app launcher
├── main.js                                # Electron main process & Win32 stealth
├── package.json                           # Desktop app manifest & scripts
├── preload.js                             # Context-isolated IPC security bridge
├── Publish_Release.bat                    # 1-click release batch wrapper
├── publish_release.ps1                    # Automated version bump, git tag & push
└── style.css                              # Cosmic glassmorphism theme tokens
```

---

## 🛠️ 13. Master Operational Commands

### How to Recompile the Masterclass Book:
```powershell
node build_full_book.js
npx electron compile_pdf.js
```

### How to Run the Desktop App in Development:
```powershell
npm start
# or double-click Launch_CocoAI.bat
```

### How to Deploy a New Global Auto-Update Release:
Double-click `Publish_Release.bat` or run:
```powershell
powershell -ExecutionPolicy Bypass -File .\publish_release.ps1
```
*This automatically bumps the version in `package.json`, creates a git tag, pushes to GitHub `main`, and uploads the new installer binary.*

---

## 📍 14. Exactly Where We Left Off (Updated Snapshot — December 20, 2026)
Future self, here is the exact state of the project and codebase right now:

1. **The Coco AI Engineering Book (`Coco_AI_Engineering_Masterclass.pdf`):**
   * **Status:** 100% finished, compiled, and verified (~1.95 MB, excluded from installer `.exe` builds via `!*.pdf`).

2. **The Desktop Application (`v1.0.50`–`v1.0.51` Published + `v1.0.52` Teleprompter & Doc Sync Release):**
   * **Stealth & UI (`v1.0.52`):** `setContentProtection(true)` permanently active; manual API Key inputs removed from Settings and replaced with a clean **Keyboard Shortcuts** reference card (`#shortcutsSection`); **Answer Font Size** slider (`12px–18px` + `Ctrl+=/−/0`), **Smart Auto-Scroll Pause** when scrolling up (`streamScrollPaused`), **`Alt+Up` Top-Center Webcam Snap** + `workArea`-aware `Alt+Left/Right` + persistent `userData/window-bounds.json`.
   * **4-Branch Priority Vision Copilot (`Ctrl+Shift+A`, `v1.0.51`):** `buildVisionPrompt` in `app.js` detects Coding challenges, step-first plain-text `iPrepAI` Quant/Aptitude MCQs, **Wellfound Video Intro teleprompter scripts (75–105 words, resume-grounded)**, and General Screen questions, routed via `GeminiService` (`gemini-2.5-flash` and lite fallbacks with 12s idle-stream watchdog) ➔ `NvidiaService` (`nvidia/nemotron-3.5-super-vl-120b-a12b` ➔ `nemotron-3-nano-omni-30b-a3b-reasoning` with `reasoning_content` status heartbeat).
   * **Text & Voice AI Pipeline:** 3-tier `Cerebras (cleanly bypassed when key absent or 402/401/403) → Groq (openai/gpt-oss-120b → qwen/qwen3.8-27b → openai/gpt-oss-20b) → GeminiText (gemini-2.5-flash → 3.1-flash-lite-preview → 3.1-flash-lite → flash-lite-latest)` with empty-stream & stale-request protection (`main.js`, `cerebras.js`, `groq.js`, `geminiText.js`).
   * **Audio Loopback & Pause/Resume Fix (`v1.0.50`):** Deepgram `nova-2` with `MAX_URL_LEN=1850` / `MAX_KEYWORDS=65` URI budget, `track.onended` + loopback-to-mic warnings, paused idle waveforms (`style.css`), and `this.resumeText` decoupled from `DeepgramService.prototype.resume()` with `this.ws !== ws` guard.
   * **Handle & Governance Sync:** Replaced legacy `@Silenttears-cloud` references with `@Ayushi507` across `AGENTS.md`, `SKILL.md`, `README.md`, and `website/Landing Page/`, added dual-developer routing (`Roushan` / `Ayushi`), BCA Title Law (Developer only), and December 2026 active model catalog.
   * **Secure Packaging (`electron-builder.yml` & `publish_release.ps1`):** `.env*`, `website/`, `.agents/`, `.pdf`, `.bat` excluded; `publish_release.ps1` bundles temporary `runtime-keys.json` (only client AI/STT keys, strictly excluding `GH_TOKEN`) during local NSIS build and deletes it immediately after.

3. **The Web Hub & Monetization:**
   * **Website:** React 19 + Vite running with `vite:preloadError` self-healing guard and updated `@Ayushi507` / `coco-ai-cyan.vercel.app` metadata.
   * **Supabase:** Project `csntdpytzqcwceikdfyz` (currently auto-paused free tier; desktop app runs offline-resiliently on `runtime-keys.json`).
   * **Founder Whitelist:** Permanent developer plan granted to `playboxstation460@gmail.com` and `ayushi29507@gmail.com`.
   * **Desktop Bridge:** `cocoai://auth` deep linking working.

4. **Git Remote & Cloud State:**
   * Branch: `main` on `https://github.com/Hey-Astreon/COCO-AI.git`.
   * Repository Visibility: **Public** (mandatory invariant for `electron-updater`).
   * Next Milestone after `v1.0.52`: Organize unified Antigravity parent hub (`x:\StudentSuite-Roushan` with `Stride`, `StudyPilot`, and `Coco AI` on Roushan's machine; `E:\StudentSuite-Ayushi` on Ayushi's machine).

5. **Dec 25–26, 2026 Security, UX, CI & Token Broker Update (Commits `61a530a`–`8f260ef`):**
   * **`61a530a` (Skills v3.0):** Upgraded `coco-ai-expert` skill mirror and gitignored `FOUNDERS_NOTES.md`; installed portable `pre-commit`/`pre-push` secret and audit hooks.
   * **`b534022` (Electron P0 Hardening):** Enabled `sandbox: true`, CSP meta, `will-navigate` / `setWindowOpenHandler` / `setPermissionRequestHandler`, `openExternal` `https:/http:` check, `isTrustedMainSender` + clamped IPC args, `preload.js` disposer returns, `escHtml(modelId)`, and explicit `publish_release.ps1` staging (`setContentProtection(true)` ×5 retained).
   * **`c17c9f0` (Tests, Lint & CI):** Added zero-dep `node --test` invariants suite, ESLint 10 flat config (`0` errors), `.github/workflows/ci.yml`, and `electron-builder.yml` ASAR exclusions (`!tests`, `!.github`, `!eslint.config.cjs`).
   * **`6cc8048` (UX/A11y & Dep Hygiene):** Resolved all `73 → 0` `ui-qa.mjs --coco` defects (WCAG AA contrast, semantic dropdown/action buttons, `aria-label`/`alt`, `:focus-visible`, `prefers-reduced-motion`, `420x720` 2-row toolbar, honest empty state), moved Gemini keys to `x-goog-api-key` headers, and reduced advisories `47 → 11` (`0` critical).
   * **`d3b8a56` / `4c2fbc5` (Token Broker Phase A — Live):** Applied `20261225000000_token_broker_phase_a.sql` on Supabase `csntdpytzqcwceikdfyz` (with `to_regclass` guard, private `developer_whitelist` + `desktop_auth_codes`, locked `user_profiles`/`upgrade_subscription`, atomic token/audio RPCs, `2A` limits, `3A` verified-email guard), deployed & smoke-tested all 6 Edge Functions (`health` `200`, `me`/`deepgram-token`/`ai-stream`/`session-exchange` `401`, `razorpay-webhook` `503`), and added 3-day `supabase-keepalive.yml`.
   * **`8f260ef` (Token Broker Phase B — Dual-Mode):** Added `services/brokerClient.js`, DPAPI `safeStorage` (`userData/broker-session.enc`), Deepgram `['bearer', jwt]` subprotocol, `cocoai://auth?code=` single-use sync (`navbar.tsx`, `auth-context.tsx`), `23/23` `node:test` passing, and `COCO_USE_TOKEN_BROKER=0` rollback flag. **Phase C** (removing `runtime-keys.json`, `365d` yearly billing, server Razorpay orders, and rotating 5 keys) **deferred** for a later milestone.

---

## 💜 15. Team Note to Future Builders
> *"To future builders reading this — Coco AI was built late into the night by two BCA teammates through persistence, curiosity, and careful engineering. Never assume something is impossible just because it looks hard at first. Build with care, honor your craft, and finish what you start. — Roushan & Ayushi"*

---
**End of Master Memory Backup.**  

