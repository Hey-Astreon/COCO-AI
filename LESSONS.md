# Coco AI — Curated Lessons Ledger (Max 30 Active Rules)

> Format: `- [Area] Symptom -> Root Cause -> Permanent Guard`

- [Deepgram] Mic pause worked, resume failed -> Instance property `this.resume` shadowed `DeepgramService.prototype.resume()` -> Keep resume text in `this.resumeText`; guard socket events with `this.ws !== ws`.
- [Deepgram] WebSocket failed with oversized resume context -> Query string exceeded URL limits -> Enforce `MAX_URL_LEN=1850` and `MAX_KEYWORDS=65` URI budget.
- [AI/Failover] Empty HTTP 200 stream hung live interview -> Providers closed streams with 0 tokens -> Detect empty streams in `cerebras.js` / `groq.js` and cascade immediately; bypass Cerebras for 1h on `402/401/403` (or missing key).
- [Vision] Stalled vision model blocked `Ctrl+Shift+A` -> Missing idle timeout -> Keep `12s` idle-stream watchdog on `gemini.js`/`geminiText.js` and `15s` timeout + `reasoning_content` heartbeat on `nvidia.js`.
- [Packaging] Packaged desktop app lacked keys or risked leaking `GH_TOKEN` -> `.env` excluded from ASAR -> `publish_release.ps1` packs only allowlisted client AI/STT keys into temp `runtime-keys.json` (NEVER `GH_TOKEN`) and deletes it immediately in `finally`; verify ASAR + disk hygiene after every release.
- [HUD/Bounds] Compact mode overwrote Full window width -> Saved bounds regardless of mode -> Persist `userData/window-bounds.json` preserving Full width `>= 700` during Compact mode; keep `workArea`-aware `Alt+Up/Left/Right`.
- [HUD/Scroll] Streaming tokens hijacked user scrolling back up -> Unconditional `scrollToBottom` -> Pause auto-scroll (`streamScrollPaused`) when `#answersFeed` is `>48px` from bottom.
- [AutoUpdater] Silent updates return `404` -> Private GitHub repo -> `Hey-Astreon/COCO-AI` MUST stay **Public**.
- [Handles] Stale `@Silenttears-cloud` leaked across docs & landing page -> Renamed to `@Ayushi507` -> Run `audit-skills.cjs` after doc updates.
- [Git/DualFounder] Ayushi's zip keeps `Hey-Astreon` `.git/config` initially -> Never push/publish from `StudentSuite-Ayushi` without asking for her `@Ayushi507` repo URLs first.
