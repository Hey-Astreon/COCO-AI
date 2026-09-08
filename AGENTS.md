# COCO AI — PROJECT RULES

> Inherits root `../AGENTS.md` (identity, Hindi/Hinglish care for **Ayushi**, execution contract, token budget, BCA Developer Title Law). Use this file for **Coco AI-specific invariants only**.

## Active Pipeline (Verified December 2026)
- **Text LLM (`main.js`):** Groq (`openai/gpt-oss-120b` → `qwen/qwen3.8-27b` → `openai/gpt-oss-20b`, active primary) → GeminiText (`gemini-2.5-flash` → `3.1-flash-lite-preview` → `3.1-flash-lite` → `flash-lite-latest`). Optional Cerebras bypassed cleanly when key absent or `402/401/403`.
- **Vision (`Ctrl+Shift+A` / `Ctrl+Shift+S`):** Gemini Vision (`services/gemini.js`, `12s` watchdog) → NVIDIA NIM (`services/nvidia.js`: `nvidia/nemotron-3.5-super-vl-120b-a12b` → `nemotron-3-nano-omni-30b-a3b-reasoning`).
- **Audio STT (`services/deepgram.js`):** Deepgram `nova-2` (`16kbps` Opus, `100ms` frames, `MAX_URL_LEN=1850`, `MAX_KEYWORDS=65`, `resumeText` decoupled from `resume()`).

## Critical Invariants
1. **Public Repo Required:** `Hey-Astreon/COCO-AI` MUST stay **Public** for silent `electron-updater` delivery.
2. **Release & Secret Isolation:** Use `Publish_Release.bat` / `publish_release.ps1`. It packs only allowlisted client AI/STT keys into temp `runtime-keys.json` (NEVER `GH_TOKEN`), builds NSIS installer, removes `runtime-keys.json`, and uploads assets. Verify `DISK_RUNTIME_KEYS_LEFT=False` & `ASAR_GH_TOKEN_IN_RUNTIME_KEYS=False`.
3. **Hardware Stealth & Settings Surface:** NEVER disable `setContentProtection(true)`. Keep manual API key inputs removed from Settings UI; keep `#shortcutsSection`, `12px–18px` font slider (`Ctrl+=/−/0`), smart auto-scroll pause, `Alt+Up/Left/Right` snap, and `userData/window-bounds.json`.
4. **Founder Whitelist & Supabase:** `playboxstation460@gmail.com` & `ayushi29507@gmail.com` retain Developer tier (`1.5M` tokens, `2,000` mins). Supabase project `csntdpytzqcwceikdfyz` auto-pauses after 7d idle (desktop app runs offline-resiliently via `runtime-keys.json`).
5. **Memory & Skill Links:** Check [`LESSONS.md`](LESSONS.md) and [`COCO_AI_MASTER_MEMORY_BACKUP.md`](COCO_AI_MASTER_MEMORY_BACKUP.md) (426 lines) + `.agents/skills/coco-ai-expert/SKILL.md`.
