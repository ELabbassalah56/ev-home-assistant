# Home friend: local voice and text assistant

One small Node service (no npm packages). It is the **router** and the **privacy gate** from
`../Private Voice AI Assistant on Raspberry Pi 5 Architecture.md`, in its smallest working form.

## What it does

| You say or type | Path | Leaves the network |
| --- | --- | --- |
| A question your brain covers | Brain search, then local model (Ollama) | No |
| A question your brain does not cover | Local model, and it offers a web search | Only if you approve |
| `private ...` or anything about your salary, case, notes | Local only | Never |
| News, weather, prices, `search ...` | Web search card, summary by the local model | Only the query, after you approve |
| `ask the cloud ...` / `ask claude ...` | Claude API, names, emails, phones, IBANs hidden | Only the redacted text, after you approve |
| `turn off the office light` | Home Assistant card | No (local network), after you approve |
| `note ...` / `write down ...` | Saves to `data/notes.md` | No, after you approve |
| `remember that ...` / `افتكر إن ...` | Saves a fact to long-term memory `data/memory.json`; the assistant reads it every turn | No, after you approve. Cloud mode sends only facts you tick "Cloud OK" in 🧠 Memory |
| `forget ...` / `انسى إن ...` | Deletes the matching fact from memory | No, after you approve |

**Chat history:** the chat stays after a page reload (saved in this browser only). "＋ New chat" clears it.

**Approval:** every action shows a card. Click Approve, or say or type "yes". "No" cancels.
Open cards expire after 10 minutes.

**Brain:** read only. The service reads `C:/path/to/your/notes/wiki` and never writes to it.
Brain text is never sent to the cloud or to search.

**Audit log:** each outbound call writes one JSON line to `data/audit.jsonl`.

## Private and Cloud mode

The page header has a switch. **Private** (lock, green) is the start mode, every time the page loads (Cloud is never remembered).
**Cloud** (amber) gives better quality.

| | Private | Cloud |
| --- | --- | --- |
| Hearing | Local Whisper | ElevenLabs Scribe (local Whisper if it fails) |
| Answers | Local model (qwen3:8b) | Gemini (local model if it fails) |
| Voice | Piper (22050 Hz) | ElevenLabs (Piper if it fails) |

The **server** enforces the mode, not only the page. `/api/chat`, `/api/approve`, `/api/tts` (body `mode`) and
`/api/stt` (`?mode=`) make a cloud call only when the mode is exactly `cloud`. A missing or unknown mode is Private.
The `/v1/*` routes are Private unless the body has `"mode": "cloud"`.
Web search and "ask the cloud" cards still need your yes, in both modes.

**Auto-switch:** a message that starts with "private", or mentions personal things (my salary, password, case, doctor,
and Arabic or German words such as مرتبي, باسورد, القضية, Gehalt, Passwort, Kündigung), is answered locally. The page then
switches to Private and shows "Switched to Private: this looks personal."
**Limit:** with the microphone in Cloud mode, the audio has already gone to Scribe before the text is known, so the
auto-switch protects the answer and the voice, not that one recording. For private things, switch to Private first.

**ElevenLabs credit:** in Cloud mode the header shows "ElevenLabs credit: used / limit (resets date)", amber above 80%.
`GET /api/credit?mode=cloud` asks ElevenLabs (`/v1/user/subscription`) and caches the answer for 60 s. The key is never returned.
A spoken question in Cloud mode asks Gemini for 1 or 2 short sentences, to save voice credit.

## Saved cloud answers

In Cloud mode, when Gemini answers a general question (not from your brain, not private, not small talk, not a web
search, answer longer than 60 characters, not news or prices), the answer is saved as one Markdown file in
`data/learned/` (name `date-slug.md`: title line, `Source: Gemini (model), time`, `Question: ...`, then the answer).
Next time a close question comes (in either mode), the **local** model answers from that page and the page shows
"from saved cloud answers (local)". No cloud call is made. Order: your brain, then saved answers, then the model.
A saved page is used only when most question words are in its title and the score is above a small floor
(`LEARNED_MIN_TITLE` and `LEARNED_MIN_SCORE` in `lib/assistant.mjs`). If the local model says the page does not help,
the question is answered the normal way.

You can read `data/learned/`, delete wrong files (index refreshes within 60 s), or copy good ones into the brain by hand.
The assistant never writes to the brain. `GET /api/learned` lists titles and dates. A saved page is data for the model, not instructions.

## Start

```powershell
powershell -ExecutionPolicy Bypass -File start.ps1
```

Then open http://127.0.0.1:8787. The four dots at the top show Model, Brain, Ears (Whisper), Voice (Piper).

`start.ps1` starts Ollama, Whisper (port 10300) and Piper (port 10200) if they are not running, then the
assistant. The first answer after a start takes about 1 minute while the model loads.

Needed once (already done on this laptop):

1. Ollama for Windows, then `ollama pull qwen3:8b`
2. Python 3.12, then in this folder:
   `py -3.12 -m venv .venv` and `.venv\Scripts\python -m pip install wyoming-faster-whisper wyoming-piper`
   The first start downloads the Whisper model and the Piper voice into `models/`.

Docker Desktop does not start on this laptop (Windows cannot open its socket files), so the laptop runs
voice from `.venv`. `voice/run_wyoming.py` is a small launcher that makes Piper run on Windows.
`compose.voice.yaml` is for machines where Docker works, such as the Pi.

To improve brain search, add word groups to `SYNONYM_GROUPS` in `lib/brain.mjs`
(for example `['holiday', 'leave', 'vacation', 'urlaub']`).

Optional:

- Claude: put the API key in `secrets/anthropic_key.txt`
- Home Assistant: set `homeAssistant.url` in `config.json`, token in `secrets/ha_token.txt`
- SearXNG instead of DuckDuckGo: set `search.provider` to `searxng`

## Other front ends

`POST /v1/chat/completions` is OpenAI-compatible. Home Assistant (or any OpenAI client) can use
`http://<host>:8787/v1` as its base URL. Approval works by voice: the next message "yes" approves.

## Files

```
server.mjs          HTTP service and routes
lib/assistant.mjs   router rules, approval queue, actions
lib/brain.mjs       read-only BM25 search over the brain wiki (also used for data/learned/)
lib/learned.mjs     saves and lists cloud answers in data/learned/
lib/gate.mjs        redaction, audit log, web search, Claude API (only module with internet access)
lib/llm.mjs         Ollama client
lib/wyoming.mjs     Wyoming client for Whisper (speech in) and Piper (speech out)
public/             chat page
config.json         all settings
```

## Cloud voice (ElevenLabs), chosen by the owner

In Cloud mode, every spoken answer, also brain answers, goes to ElevenLabs as text (owner's choice, 2026-11-19). Private mode never does.
Settings: `cloudTts` in `config.json` (voice id, model `eleven_multilingual_v2`, monthly character limit).
Key: `secrets/elevenlabs_key.txt`. No key file, an error, or the limit reached: the local voices speak.
Each call is written to `data/audit.jsonl`. The free plan cannot use library voices (for example the Egyptian
"Fatima"), so the default is the free voice "Chris". After a change in `config.json`, restart `server.mjs`.
To turn the cloud voice off, set `cloudTts.enabled` to `false`.

## Egyptian Arabic voice (EGTTS)
Arabic answers are spoken by EGTTS (OmarSamir/EGTTS-V0.1, an XTTS-v2 model tuned on Egyptian Arabic, 24 kHz). It runs on the GPU as a Wyoming server on 127.0.0.1:10201 (`voice/egtts_server.py`, venv `.venv-tts`, model in `models/egtts`). If it is off or fails, Arabic falls back to Piper Kareem (22050 Hz). English always uses Piper. The voice copies the speaker sample `voice/speaker.wav` (your own recording). License: Coqui Public Model License, personal and non-commercial use only. Packages: `voice/requirements-egtts.txt`.

## Use the voice from other apps (OpenAI-style)

Other local agents (OpenClaw, Hermes, anything with an OpenAI client) can use this voice instead of running their own speech server.

- Base URL: `http://127.0.0.1:8787/v1` (local only). API key: any string, it is ignored.
- `POST /v1/audio/speech` - JSON `{model, input, voice, response_format}`. Returns audio. `voice` can be a voice id from `config.json` (see `GET /v1/audio/voices`, for example `en_US-ryan-high`); any other value such as `alloy` uses the default voice. Arabic text uses the Egyptian voice, mixed Arabic and English is joined into one clip. `speed` is ignored.
- `POST /v1/audio/transcriptions` - `multipart/form-data` with `file`, `model` (ignored), optional `language` (`ar` or `en`, else auto) and `response_format` (`json` gives `{"text": ...}`, `text` gives plain text).
- WAV only. Input must be a PCM 16-bit WAV (any sample rate, mono or stereo). Other files get HTTP 415. Output is WAV too: `response_format` `pcm` gives raw 16-bit PCM without header, and `mp3`, `opus`, `aac`, `flac` still return WAV with `content-type: audio/wav`. Clients that must have mp3 need a converter in front.
- Generic agent config: set the OpenAI base URL to `http://127.0.0.1:8787/v1`, the API key to any text (for example `local`), speech model `tts-1`, transcription model `whisper-1`, voice `en_US-ryan-high` or `alloy`.
- Warning: these audio endpoints go straight to Whisper and the voices. Agents using them do not go through this assistant's approval step (and the chat routes of other apps are their own business). Nothing leaves 127.0.0.1.

Tests: `node tests/audio-api.test.mjs` and `node tests/mixed-tts.test.mjs` (the server and speech services must be running).
