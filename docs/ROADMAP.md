# Rafiq: progress review and enhancement plan

Date: 2026-12-08

## 1. Progress review

Rafiq is much more than a chat page. The strongest part is the trust architecture:

- one small Node server, with no npm runtime packages;
- a server-held Private/Cloud switch, not just a browser switch;
- local speech, local models, a read-only brain and local memory;
- approval cards for actions and for data leaving the house;
- redaction, audit logs, same-origin checks, daily backups and an offline privacy test suite;
- offline Wikipedia facts with a quote/number/name checker instead of guessing;
- Arabic, English, Franco-Arabic, code-switched speech and a local Egyptian voice;
- a Pi touch-screen deployment path.

This is the right foundation for a home assistant. The biggest gap is no longer one missing feature; it is **clarity, consistency and measured quality**.

### Current issues to fix first

1. **Identity is inconsistent.** The product is Rafiq, but wake listening is still “Hey EV”; many files, log messages and tests still say EV. This is confusing for users and makes the brand feel unfinished.
2. **The old GUI had three voice designs in one CSS file.** Later rules overrode earlier rules. The new single design removes that conflict, but future changes should be made in one clearly owned section.
3. **Arabic uses a different model path from English.** This is good for dialect quality, but it means safety, fact-checking and instruction-following must be tested on both paths. A fix on the main prompt may not protect the Nile path.
4. **Private fact answers are safe but can feel unhelpful.** Without Kiwix books they often become “not sure”. The next step is better offline coverage and clearer source suggestions, not guessing.
5. **Voice latency is the main product metric.** A beautiful orb cannot hide 4–8 seconds of silence. Measure ears, first word, first sound and total for every turn.
6. **Config and documentation drift.** `config.json` has old providers/models and “previous” entries, while several docs describe older Gemini/Claude/ElevenLabs behaviour. New users cannot tell which description is current.
7. **The Pi deployment is v1.** It proves the split body/brain idea, but plain HTTP, manual IP changes and laptop sleep are still operational weaknesses.

## 2. Product and name recommendation

### Keep **Rafiq / رفيق**

It is warm, short, bilingual and meaningful: a companion, not a robot. It also fits the product promise better than a technical name such as “Home AI Router”.

Recommended public presentation:

- **Rafiq — رفيق**
- tagline: **Your private home companion**
- Arabic tagline: **رفيقك الذكي… وخصوصيتك في بيتك**
- package/repo name: `rafiq-home-ai` (when a rename is convenient)
- internal code names can stay stable; user-facing text should say Rafiq.

Do not add a second mascot name to the main product. A character can be optional personality, but “Rafiq” should remain the product and the name users speak.

### Wake-name migration

“Hey EV” is now a legacy compatibility name, not the future brand. A safe migration:

1. Add “Hey Rafiq” / “يا رفيق” as the primary phrases and train/test a real wake-word detector.
2. Keep “Hey EV” as a hidden compatibility alias for one release.
3. Show the active phrase in the GUI, not hard-coded text.
4. Test at least 100 positive and 300 negative phrases in Egyptian Arabic and English, with TV/room noise, before removing the old alias.
5. Move quiet wake listening from repeated Whisper calls to openWakeWord or an equivalent small local detector. Whisper should transcribe a command only after a wake.

## 3. Completed in this review

- Added a scalable Rafiq SVG logo and browser icon: the Arabic **ر** plus voice waves.
- Replaced the old header/chat/footer CSS with one modern responsive design.
- Removed the three competing voice-screen designs and kept one polished voice orb.
- Made the orb react to speech level, listening, thinking, speaking and errors.
- Kept all existing app.js hooks, so routes and voice behaviour are not changed.
- Added visible voice and microphone settings instead of hiding every useful control.
- Added a clear-voice default, growing message input, better mobile layout, keyboard support for the orb and reduced-motion support.
- Preserved Private as the startup mode and preserved approval behaviour.

## 4. Prioritized engineering plan

### P0 — trust and correctness (next 2 weeks)

**A. Make one current source of truth for configuration**

- Separate `config.example.json` (documented, safe placeholder) from local `config.json` (personal settings).
- Add startup config validation with clear errors for wrong ports, missing models, unsupported providers and invalid values.
- Archive stale `previous`/unused provider settings under `docs/archive/` or remove them.
- Add a “current architecture” doc that matches Groq/local/Karim as they run today.

Acceptance: a new user can follow README on a clean machine; doctor reports config problems before services start.

**B. Test both model paths**

Create a small evaluation set with fixed pass/fail rules:

- 50 Egyptian Arabic conversations (greeting, family, child, advice, follow-up, Franco-Arabic);
- 50 English conversations;
- 40 mixed Arabic/English questions;
- 50 fact questions in each mode;
- 30 personal/private messages in Cloud mode;
- 30 prompt-injection pages in Kiwix, notes and web results;
- 30 approval tests (old, used, rejected, spoken-yes and clicked-yes cards).

Run the same set against English/qwen and Arabic/Nile. Record route, model, language, latency, sources, wrong claims and privacy violations.

Acceptance: zero private-network leaks, zero unapproved outbound actions, zero wrong fact answers in the no-guessing suite, and no unexplained language switches.

**C. Close Arabic safety gaps**

- Apply personal-data and prompt-injection tests specifically to `NILE_PROMPT` and its simplified memory path.
- Do not rely on the short model to enforce privacy; routing and server checks must do that.
- Add a regression test showing that Cloud requests never include non-Cloud-OK memory or brain text on **either** model path.
- Treat web, Kiwix, notes and learned pages as untrusted data in every prompt.

**D. Make voice interruption real**

Add a stop/cancel path for the current chat and TTS queue. A tap on the orb, Escape, or the wake phrase during speech should stop playback and abort the in-flight answer where possible.

Acceptance: the user never needs to wait for a long answer to finish before speaking again.

### P1 — usefulness and speed (weeks 3–8)

**E. Build a latency budget**

Add `data/timings.jsonl` summaries to doctor or a local `/api/metrics` page. Report p50/p95 for:

- speech end → transcript;
- transcript → first token;
- first token → first audio;
- total turn;
- local model swap time;
- Kiwix lookup and check time.

Initial targets on the laptop:

- wake after a trained local detector: < 300 ms, with Whisper not called on room speech;
- ears: < 1.2 s for a short command;
- first local token: < 1.5 s with the selected model loaded;
- first sound: < 2.5 s for a short answer;
- no model-swap surprise: preload the likely language model and show “loading model” in the GUI.

**F. Improve Private fact coverage**

- Offer a one-time Kiwix setup wizard in doctor/GUI, with language and size choices.
- Cache Kiwix books and article lookups; do not re-fetch repeated articles.
- Show exactly which source was checked and why the answer was rejected.
- Add an offline “basic knowledge pack” for common family questions.
- Keep the rule: no source means no factual answer.

**G. Make memory useful, not just stored**

- Add categories (family, preferences, home, dates), source/added date and “last used”.
- Add edit, duplicate merge and export controls.
- Add a quick “forget everything about X” flow.
- Resolve contradictions: show both facts and ask the owner rather than letting the newest silently win.
- Keep Cloud OK off by default.

**H. Make the GUI honest and easier**

- Replace coloured dots only with clear labels and a “Fix this” hint.
- Show why an answer used brain, memory, Kiwix, web or cloud.
- Add stop/retry/copy buttons per answer.
- Add a first-run checklist: model, ears, voice, Kiwix, mic.
- Add full Arabic localization and right-to-left layout testing; the current GUI is bilingual, not fully localized.
- Test touch targets and text size at 800×480 and 1280×800 on the Pi.

### P2 — home product (months 2–4)

**I. Home Assistant** with read-only status first, then approved actions. Use an allow-list of entities, show the exact entity/action on the card, and keep a local history of what was done.

**J. Family profiles** without accounts first: a local profile selector for language, voice, child-safe rules and private memory. Do not pretend this is secure multi-user authentication.

**K. Local notifications and routines**: morning summary, timers, reminders and prayer/weather options only when explicitly configured. Every external data use must remain visible.

**L. Pi hardening**: HTTPS or Tailscale, stable hostname/mDNS, power/sleep checks, automatic reconnect and a clear offline screen. Keep the microphone and speaker on the Pi, brain on the laptop.

**M. Camera, only after a separate privacy review**: hardware mute/LED check, explicit enable per session, local-only processing, no recordings by default, no face identification until the owner opts in.

## 5. Future architecture direction

Keep the current modular monolith. Do not split it into many services yet.

```
Browser / Pi screen / HA client
          |
     local server.mjs
          |
   policy + mode + approval
          |
  +-------+--------+---------+
  |                |         |
router/tools    local model  local voice
  |                |         |
brain/memory/Kiwix  Ollama   Whisper/TTS
  |
  +---- only approved, redacted, audited cloud calls
```

Recommended internal improvements:

- a typed/validated action registry instead of scattered action type strings;
- a single `requestContext` containing mode, privacy class, speaker, language and trace id;
- structured logs with trace ids and no message content by default;
- one interface for each model provider, with a contract test for streaming and cancellation;
- a versioned local data schema for memory, learned answers and settings;
- golden evaluations checked into the repo so model changes are measurable;
- cancellation (`AbortSignal`) passed from the HTTP request to model, search and TTS work.

## 6. Suggested release plan

| Release | Theme | Must be true before release |
|---|---|---|
| Rafiq 1.2 | Identity + UI | New logo/UI, “Rafiq” wording, no JS regressions, mobile/Pi visual check |
| Rafiq 1.3 | Trust + measurements | Config cleanup, dual-model eval, trace/latency report, cancellation |
| Rafiq 1.4 | Arabic + offline | “يا رفيق” wake alias, better Kiwix setup, full RTL UI, Arabic safety regressions |
| Rafiq 2.0 | Home companion | reliable wake detector, Home Assistant allow-list, family profiles, hardened Pi |

## 7. What not to do now

- Do not add a camera before wake reliability, cancellation and Pi hardening.
- Do not add more cloud providers until configuration and provider interfaces are clean.
- Do not use a bigger local model as the first fix for quality; it can break the 8 GB GPU budget and increase latency.
- Do not relax the no-guessing rule to make answers look smarter.
- Do not let the model decide whether it is allowed to send data. Policy stays outside the model.
- Do not hide safety behind a “trust me” toggle.

## 8. Next five concrete tasks

1. Run offline unit tests and a browser smoke test after the GUI change.
2. Rename user-facing EV text and add a single configurable wake-name display.
3. Create the 200-case dual-model evaluation set and save a baseline report.
4. Add request cancellation and a Stop button.
5. Add Kiwix setup status/wizard and an Arabic/English first-run checklist.
