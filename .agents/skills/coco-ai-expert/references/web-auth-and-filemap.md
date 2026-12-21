# Coco AI — Web Hub, Supabase, Network Gotchas & Full File Map

> Reference file for `coco-ai-expert`. Loaded on demand only.

## 1. Supabase Database & Auth (`csntdpytzqcwceikdfyz.supabase.co`)
- **Project ID:** `csntdpytzqcwceikdfyz` | **Table:** `public.user_profiles` | **Auth:** Google, GitHub, Email/Password.
- **Inactivity Auto-Pause:** Free tier pauses after 7 days zero traffic (`DNS_PROBE_FINISHED_NXDOMAIN`). Fix: restore from [supabase.com/dashboard](https://supabase.com/dashboard) (~60s, zero data lost). Desktop app continues working offline-resiliently on `runtime-keys.json`.
- **Founder Whitelist:** `website/Landing Page/src/lib/auth-context.tsx` (`playboxstation460@gmail.com`, `ayushi29507@gmail.com`).

## 2. Desktop Deep-Link Auth Sync (`cocoai://`)
- Website navbar button fires `cocoai://auth?token=...`; `main.js` parses session and emits `auth-session-synced` to `app.js`.
- Fallback: `"Copy Desktop Auth Key"` on website → `"Paste Auth Key"` in desktop app.

## 3. Windows / Indian ISP Network Gotchas
- **IPv6 Timeout Fix (`main.js`):**
  ```javascript
  require('dns').setDefaultResultOrder('ipv4first');
  app.commandLine.appendSwitch('disable-ipv6');
  ```
- **Vite Dynamic Chunk Preload Guard (`website/Landing Page/src/main.tsx`):**
  ```javascript
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    window.location.reload();
  });
  ```

## 4. Complete File Map (`Coco AI/`)
| File | Responsibility |
| :--- | :--- |
| `main.js` | Electron main process, hotkeys, `setContentProtection(true)`, `Alt+Up/Left/Right` snap, `window-bounds.json`, `runtime-keys.json` loader, 3-tier AI streaming, auto-updater, `cocoai://` handler |
| `preload.js` | Context-isolated IPC bridge |
| `app.js` | Renderer state machine, `buildVisionPrompt`, font slider (`12–18px`), smart scroll pause, answer rendering |
| `index.html` / `style.css` | Overlay HUD, `#shortcutsSection`, `#settingFontSizeSlider`, `--answer-font-size`, paused waveforms |
| `services/cerebras.js` | Optional Tier-1 Cerebras LPU driver (1h bypass on `402/401/403` or missing key) |
| `services/groq.js` | Active primary Groq LPU streaming service |
| `services/geminiText.js` | 3rd-tier Gemini text SSE fallback |
| `services/gemini.js` | Gemini vision solver (`gemini-2.5-flash` + lite chain, `12s` watchdog) |
| `services/nvidia.js` | NVIDIA NIM vision fallback (`nemotron-3.5-super-vl-120b-a12b`) |
| `services/deepgram.js` | Deepgram `nova-2` loopback + mic STT (`resumeText` decoupled from `resume()`) |
| `publish_release.ps1` / `Publish_Release.bat` | Automated git tag, temp `runtime-keys.json`, NSIS build, cleanup, GitHub Releases upload |
| `electron-builder.yml` | Build config excluding `.env*`, `website/`, `.agents/`, `*.pdf`, `*.bat` |
| `website/Landing Page/` | Vite + React 19 + TanStack Router + Supabase + Razorpay web hub |
| `LESSONS.md` | Curated ≤30-line gotchas ledger |
| `COCO_AI_MASTER_MEMORY_BACKUP.md` | Full Coco AI historical backup (426 lines) |
