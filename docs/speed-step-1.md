# Speed step 1: timers and quick wins

Date: 29 Nov 2026. This is step 1 and step 2 of ADR-001 ("Hey EV" plan).

## 1. What changed

| # | Change | File | Why |
| --- | --- | --- | --- |
| 1 | **Stage timers.** Under each answer you see `⏱ ears 0.5 s · first word 0.8 s · first sound 1.3 s`. Each turn is also saved as one line in `data\timings.jsonl`. | `public/app.js`, `server.mjs` | We measure before we change more |
| 2 | **Warm-up at start.** The server loads the answer model into the GPU and says one word with the Karim voice right after start. | `server.mjs` (`warmUp`) | The first answer does not wait about 1 minute |
| 3 | **Shorter end-of-speech pause.** 0.8 s, not 1.2 s. You can change it. | `config.json` → `listening.endSilenceMs` | 0.4 s faster on every voice turn |
| 4 | **Instant sound.** A soft tone goes up when EV listens, and goes down when EV heard you. | `public/app.js` (`earcon`) | You know at once that EV heard you |
| 5 | **First clause speaks at once.** The voice starts at the first comma after 4 or more words, not at the end of the full sentence. | `public/app.js` (`send`) | Voice starts sooner on long sentences |
| 6 | **Short phrases are kept in memory.** "تمام", "OK" and other short phrases (40 letters or less) play at once the second time. | `server.mjs` (`cachedSpeak`) | No wait for common words |

These were already in your code, so nothing changed for them:
- `keep_alive: -1` in Ollama calls (`lib/llm.mjs`).
- Thinking off: `think: false` for Qwen, and `reasoning_effort: low` for gpt-oss on Groq.

Backup copies of the old files are in `assistant\backup-2026-11-29\`.

## 2. Steps for you

1. Close the old assistant window (if it is open).
2. Double-click **Start Assistant.cmd**. Keep the window open.
3. Wait until you see `[warm-up] model ... is loaded` in the window. This takes about 1 minute the first time.
4. Open the page and talk 20 times: short commands, questions, Arabic, English and mixed.
5. Look at the `⏱` line under each answer.
6. Send me the file `assistant\data\timings.jsonl`, or tell me "check the timings". I will read it and find the slowest stage.

## 3. If something is wrong

| Problem | Fix |
| --- | --- |
| EV cuts you in the middle of a sentence | In `config.json`, set `"endSilenceMs": 1000` (or `1200`). Restart. |
| The tone is too loud or you do not want it | Tell me, and I will make it quieter or turn it off. |
| The first answer is still slow | Look in the window for `[warm-up] the model did not load`. Check that Ollama runs. |
| The page looks broken | Copy the files from `backup-2026-11-29` back to their places. Restart. |

## 4. Not done yet (next)

- **Silero VAD** (a small AI model that detects the end of speech). It needs a new library in the page, plus tests with your real microphone. The 0.8 s setting is the simple step before it. We will decide after we look at the timings.
- The "Hey EV" wake word (step 5 in ADR-001).

## Check questions

1. Which `⏱` number shows the time that you feel as "waiting"?
2. Where do you change the pause that ends your turn?
