# How the assistant works, and the steps I used to build it

This guide explains what each part does, the steps I did on your laptop, and how to change things.

## 1. The parts

```
 Browser page (127.0.0.1:8787)
   |  text, or microphone audio (16 kHz)
   v
 server.mjs  (Node, no npm packages) ------------------------------+
   |-- /api/stt  -> Whisper   (Python, port 10300)  audio -> text   |
   |-- /api/chat -> router (lib/assistant.mjs)                      |
   |                 |- brain search (lib/brain.mjs, read only)     |
   |                 |- local model: Ollama qwen3:8b (port 11434)   |
   |                 '- actions wait for approval                   |
   |-- /api/approve -> runs ONE approved action                     |
   |                 '- web search / Claude only via lib/gate.mjs ---> internet (redacted, logged)
   '-- /api/tts  -> Piper     (Python, port 10200)  text -> audio   |
```

All ports listen on 127.0.0.1 only. Other devices on your network cannot connect.

| Part | Program | Where it runs | Language |
| --- | --- | --- | --- |
| Speech to text | faster-whisper, model `small-int8` | CPU, `.venv` | Detects English and Arabic by itself |
| Language model | Ollama, `qwen3:8b` | GPU (RTX 4070) | Answers in the language of your message |
| Text to speech | Piper | CPU, `.venv` | English voices, and `ar_JO-kareem` for Arabic |
| Brain search | BM25 ranking in `lib/brain.mjs` | Node | English pages |

## 2. What happens when you ask something

1. **Input.** You type, or you press the mic. The page records until you stop talking for 1.2 seconds,
   then sends the audio to Whisper. Whisper returns text.
2. **Router rules** (`lib/assistant.mjs`, top of file), in this order:
   - "yes" / "no" (also "نعم", "تمام", "لا") answers an open approval card.
   - `note ...` or `write down ...` makes a "save note" card.
   - `remember that ...` / `افتكر إن ...` makes a "remember this fact" card (long-term memory, `lib/memory.mjs`, `data/memory.json`). `forget ...` makes a "delete fact" card.
   - Every answer gets the memory facts in its system prompt: all facts in Private mode, only "Cloud OK" facts in Cloud mode. Answers that used facts are never saved as learned answers.
   - `turn on/off ... light/fan/...` makes a Home Assistant card.
   - `ask the cloud ...` makes a Claude card with names, emails, phone numbers and IBANs replaced.
   - `search ...`, or news, weather and prices, makes a web search card.
   - Questions about your salary, case, notes, passwords: they stay local. No card can send them out.
   - Everything else goes to step 3.
3. **Brain first.** The router searches the brain wiki. If pages match, the model gets the pages
   and must use only facts from them. The page shows the page names as sources.
4. **Not in the brain.** The model answers from its own knowledge, like a normal chat.
   For a question, a small button "Search the web for ..." appears. One click on it is your approval.
   A spoken "yes" does not start this search, so a normal "yes" in a chat is safe.
5. **Speech out.** The page splits the answer into sentences and asks Piper for each one.
   It plays sentence 1 while Piper makes sentence 2. Arabic text always uses the Arabic voice.

## 3. The steps I did on your laptop

| # | Step | Why |
| --- | --- | --- |
| 1 | Read your architecture doc and the brain folder (645 wiki pages) | To follow your design and find the brain format |
| 2 | Checked the laptop: Node 26 and an RTX 4070 were there. Python and Ollama were not | To know what to install |
| 3 | Wrote the router in Node with no packages (`server.mjs`, `lib/`) | Nothing to install, easy to copy to the Pi |
| 4 | Wrote brain search: words, title boost, prefix match (`kurzarbeit` finds `kurzarbeitergeld`), word groups (`holiday` = `leave`) | Fast, read only, no database |
| 5 | Wrote the privacy gate: redaction, audit log `data/audit.jsonl`, web search, Claude call | The only file that can reach the internet |
| 6 | Wrote the Wyoming client (`lib/wyoming.mjs`) | Whisper and Piper use the Wyoming protocol, the same one Home Assistant uses on the Pi |
| 7 | Tried Docker for Whisper and Piper. Docker cannot start: Windows cannot open its socket files | Found from the Docker logs |
| 8 | You installed Ollama, `qwen3:8b`, and Python 3.12 | My permission settings block installs |
| 9 | Made `.venv` and installed `wyoming-faster-whisper` and `wyoming-piper` with pip | Voice without Docker |
| 10 | Added `voice/run_wyoming.py` | Piper crashes on Windows without it (asyncio signal handler) |
| 11 | Tested: text, brain answers, Piper to Whisper round trip, approval cards | Proof that the loop works |
| 12 | Fixed a wrong answer (15 instead of 24 holiday days): word groups, strict prompt, lower temperature | The model must not guess numbers |
| 13 | Added Arabic: Whisper auto language, model answers in your language, Arabic voice, right-to-left text | Your request |
| 14 | Fixed repeated text: the app's own sentences went back into the model history, and the model copied them | They are now removed before the model sees the history |
| 15 | Added the voice picker and speed slider | Your request |

## 4. How to change things

**Voice and speed:** use "Voice" and "Speed" at the bottom of the page. The browser remembers them.
To add a voice, add a line to `tts.voices` in `config.json`. Voice names are listed at
https://huggingface.co/rhasspy/piper-voices. Piper downloads a new voice the first time it speaks with it.

**Arabic voice:** `tts.arabicVoice` in `config.json`. Piper has only Jordanian Arabic (`ar_JO-kareem`).
It sounds better when the text has short vowel marks; normal model text has none, so some words sound flat.

**Better speech recognition:** Whisper `small` makes small mistakes ("thread" heard as "thrid").
`medium-int8` is better and slower. Change `--model` in `start.ps1`.

**Brain search words:** add a group to `SYNONYM_GROUPS` in `lib/brain.mjs`.

**Model:** `ollama.model` in `config.json`. Run `ollama pull <name>` first.

## 5. If something does not work

| Dot is red | Check |
| --- | --- |
| Model | Run `ollama list`. Start Ollama from the Start menu |
| Ears | `logs\whisper.log`. Port 10300 must be free |
| Voice | `logs\piper.log`. Port 10200 must be free |
| Brain | `brainDir` in `config.json` |

The first answer after a start takes about 1 minute, because the model loads into the GPU.

## 6. Known limits

- The brain is in English. An Arabic question does not find brain pages yet. Ask brain questions in English.
- The page microphone works only on this laptop (`127.0.0.1`). Other devices need HTTPS or the Pi voice satellite.
- Home Assistant is not connected yet, so device commands do nothing after approval.

## Egyptian Arabic voice (EGTTS)
For Arabic, `/api/tts` first asks the EGTTS server (port 10201, XTTS-v2 fine-tuned for Egyptian Arabic, runs on the GPU). It loads the model once and computes the voice from `voice/speaker.wav` once at start. Long text is split at sentence ends (about 180 characters) and joined. If the server is off or errors, the Node server falls back to Piper Kareem on port 10200, so Arabic never goes silent. English stays on Piper. License of the model: Coqui Public Model License (personal use only).

## Mixed Arabic + English speech
Egyptians mix English words into Arabic, and one voice cannot read both. `speakWav` (server.mjs) calls `splitRuns` (`lib/mixed.mjs`) to cut the text into runs by script. Spaces, digits and punctuation stay with the run before them, so "الـ" stays on the Arabic side. A run with fewer than two letters joins its neighbour.
Arabic runs go to EGTTS (or Piper Kareem if it is off), English runs to the chosen Piper voice. The two servers work in parallel. `joinWavs` resamples all parts to 24000 Hz (22050 Hz if no EGTTS part), trims extra silence (keeps up to 60 ms), puts 80 ms of silence between parts and writes one WAV.
EGTTS can ramble on a very short text, so each Arabic part in a mixed answer is cut to a length that fits its letter count. Text with only one script follows the old path.

## 7. Cloud parts (owner's choice, 2026-11-19)

The owner chose to use the cloud for quality. Each part has a local backup and is turned off with `enabled: false` in `config.json`.

| Part | Cloud | Local backup | Key file |
| --- | --- | --- | --- |
| Hearing | ElevenLabs Scribe (`cloudStt`) | Whisper, Egyptian code-switching model | `secrets/elevenlabs_key.txt` |
| Answers | Claude (`cloudLlm`) | qwen3:8b in Ollama | `secrets/anthropic_key.txt` |
| Voice | ElevenLabs (`cloudTts`) | Piper | `secrets/elevenlabs_key.txt` |

A message that starts with "private" is always answered by the local model. Each cloud call writes one line to `data/audit.jsonl`.

```mermaid
flowchart LR
  U([You: type or speak]) --> P[Chat page]
  P -- voice --> STT{Speech to text}
  STT -- cloud --> SC[ElevenLabs Scribe]
  STT -. backup .-> WH[Local Whisper]
  P -- text --> R[Router]
  SC --> R
  WH --> R
  R -- note / device / search --> AP{{Approval card}}
  AP -- yes --> ACT[Save note · Home Assistant · Web search]
  R -- question --> B[(Brain wiki, read only)]
  B --> LLM{Answer}
  LLM -- cloud --> CL[Claude]
  LLM -. backup .-> OL[Local qwen3:8b]
  CL --> TTS{Text to speech}
  OL --> TTS
  TTS -- cloud --> EL[ElevenLabs voice]
  TTS -. backup .-> PI[Local Piper]
  EL --> SPK([Speaker])
  PI --> SPK
```

## 8. Private and Cloud mode, saved answers

The page has a Private / Cloud switch and always starts in Private. It sends `mode` with every chat, speech and approval request, and the server decides: only `mode: "cloud"` may call Scribe, Gemini or ElevenLabs; anything else uses Whisper, the local model and Piper.
Personal messages (starting with "private", or words like salary, password, مرتبي, Gehalt) are answered locally, and the page switches back to Private.
In Cloud mode the page shows the ElevenLabs credit (`/api/credit`, cached 60 s); spoken answers are kept to 1 or 2 sentences.
A Gemini answer to a general question is saved in `data/learned/` (not the brain). A close question later is answered by the local model from that file (route `learned`), in both modes, so the cloud is used less over time.
You can read, delete or copy these files into the brain by hand. Spoken audio in Cloud mode goes to Scribe before the text is known.
