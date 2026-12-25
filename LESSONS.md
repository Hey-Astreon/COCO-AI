# Coco AI — Curated Lessons Ledger (Max 30 Active Rules)

> Format: `- [Area] Symptom -> Root Cause -> Permanent Guard [verified:YYYY-MM | test:<path> | prose-only]`
> Optional Case-Study: `- [Area/Case] Constraint -> Failed Naive Path -> Winning Invariant [verified:YYYY-MM | test:<path> | prose-only]`

- [Deepgram] Mic pause worked, resume failed -> Instance property `this.resume` shadowed `DeepgramService.prototype.resume()` -> Keep resume text in `this.resumeText`; guard socket events with `this.ws !== ws`. `[prose-only]`
- [Deepgram] WebSocket failed with oversized resume context -> Query string exceeded URL limits -> Enforce `MAX_URL_LEN=1850` and `MAX_KEYWORDS=65` URI budget. `[prose-only]`
- [AI/Failover] Empty HTTP 200 stream hung live interview -> Providers closed streams with 0 tokens -> Detect empty streams in `cerebras.js` / `groq.js` and cascade immediately; bypass Cerebras for 1h on `402/401/403` (or missing key). `[prose-only]`
- [Vision] Stalled vision model blocked `Ctrl+Shift+A` -> Missing idle timeout -> Keep `12s` idle-stream watchdog on `gemini.js`/`geminiText.js` and `15s` timeout + `reasoning_content` heartbeat on `nvidia.js`. `[prose-only]`
- [Packaging] Packaged desktop app lacked keys or risked leaking `GH_TOKEN` -> `.env` excluded from ASAR -> `publish_release.ps1` packs only allowlisted client AI/STT keys into temp `runtime-keys.json` (NEVER `GH_TOKEN`) and deletes it immediately in `finally`; verify ASAR + disk hygiene after every release. `[prose-only]`
- [HUD/Bounds] Compact mode overwrote Full window width -> Saved bounds regardless of mode -> Persist `userData/window-bounds.json` preserving Full width `>= 700` during Compact mode; keep `workArea`-aware `Alt+Up/Left/Right`. `[prose-only]`
- [HUD/Scroll] Streaming tokens hijacked user scrolling back up -> Unconditional `scrollToBottom` -> Pause auto-scroll (`streamScrollPaused`) when `#answersFeed` is `>48px` from bottom. `[prose-only]`
- [AutoUpdater] Silent updates return `404` -> Private GitHub repo -> `Hey-Astreon/COCO-AI` MUST stay **Public**. `[prose-only]`
- [Handles] Stale `@Silenttears-cloud` leaked across docs & landing page -> Renamed handle -> Run `audit-skills.cjs` after doc updates. `[verified:2026-12 | test:.agents/skills/suite-execution-kernel/scripts/audit-skills.cjs]`
- [Build/Lint] `npm run lint` cannot run -> `eslint` missing from `devDependencies` and no `test` script exists -> Track 0 must add `eslint` + `node:test` tests before claiming lint/test green. `[prose-only]`
