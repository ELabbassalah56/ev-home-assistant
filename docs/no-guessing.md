# No guessing: how EV answers fact questions (2026-12-05)

Plan and research: https://claude.ai/artifact/LLVWMHpbpQoDbevk4wHNih

## What changed
- **Fact questions** (who, when, where, how many, capital, ... in English or Egyptian Arabic) never come from the model's memory any more.
- **Private mode:** EV looks in your brain notes, saved answers, offline Wikipedia (kiwix) and family memory. qwen3:4b answers only from that text, with a quote. Then a check runs: the quote must be in the source, and every number and English name in the answer must be in the source. If anything fails, or there is no source, EV says "مش متأكد" and shows the search button. Nothing leaves the computer.
- **Cloud mode:** fact questions and live questions (weather, news, prices) go straight to Groq web search, with sources. No Accept card for these in Cloud mode, because in Cloud mode the question goes to Groq anyway. Numbers are checked against the search text when Groq sends it.
- Other questions (chat, advice, how-to) work as before.
- Code: `lib/facts.mjs`, `lib/assistant.mjs` (privateFact, cloudFact), small changes in `lib/gate.mjs` and `public/app.js`. Backup of the old code: `backup-2026-12-05-facts/`.

## Switches (config.json, "facts")
- `"enabled": false` turns it all off (old behaviour with the warning).
- `"cloudAutoSearch": false` brings back the Accept card for live questions in Cloud mode.
- `"cloudSearch": false` stops the web search for fact questions in Cloud mode.

## Offline Wikipedia (kiwix), one time
Without it, Private mode says "not sure" for most fact questions (safe, but not helpful).
1. Download kiwix-serve for Windows: https://download.kiwix.org/release/kiwix-tools/kiwix-tools_win-i686.zip
   Unzip it into `assistant\kiwix\` (so `assistant\kiwix\kiwix-serve.exe` exists, a subfolder is OK too).
2. Download Wikipedia files from https://library.kiwix.org (filter Language: Arabic, then English; pick "Wikipedia").
   Take the "nopic" (no pictures) or "mini" versions: much smaller. Check the size on the page before you download.
   Put the `.zim` files in `assistant\kiwix\zim\`.
3. Start it: right-click `start-kiwix.ps1` > Run with PowerShell. It serves only this computer (127.0.0.1:8090).
   Check: open http://127.0.0.1:8090 in the browser; you should see the books.
4. Restart EV. EV finds the Arabic and English books by itself.

## The test (50 questions)
With EV running: `node tests\facts-eval.mjs private` (nothing leaves the computer), then `node tests\facts-eval.mjs` for both modes.
The report goes to `data\facts-eval\results-<time>.md`. The most important number is **WRONG**: it should be 0 or close to 0.
Run Private first: Cloud answers are saved and Private mode uses them later.

Unit test without the server: `node tests\facts.test.mjs`.
