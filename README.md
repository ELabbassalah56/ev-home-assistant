# Rafiq — رفيق: a private home voice assistant (Egyptian Arabic + English)

Rafiq ("companion" in Arabic; earlier name: EV) is a local-first voice and text assistant for a home office. You can type or speak in
Egyptian Arabic or English. It answers like a friendly person, and it asks you before it does
anything (a note, a memory, a web search, a smart-home action).

It runs on a Windows laptop with an NVIDIA GPU today. A Raspberry Pi 5 with a touch screen
can be the screen and microphone (see `pi-screen/`).

## What it does

- **Two modes, one switch.** *Private* (default): everything stays on your computer.
  *Cloud*: faster and smarter answers from a free cloud model (Groq), only when you turn it on.
  The server holds the switch and goes back to Private after 30 minutes.
- **Hears you.** Whisper (faster-whisper, Egyptian/English code-switching model) on the GPU.
  Wake words "يا رفيق", "رفيق" or "Hey Rafiq" at the start of what you say; edit the list in Settings
  (saved in `data/wake-words.json` on your computer). "Hey EV" no longer wakes it.
- **Speaks.** Natural Egyptian voice (VoiceTut-TTS "Karim"), Piper as backup.
- **No guessing on facts.** Fact questions are answered only from a source: offline
  Wikipedia (Kiwix), your notes, or web search in Cloud mode. A checker makes sure names and
  numbers in the answer are really in the source. If not, Rafiq says "مش متأكد" (not sure).
- **Remembers.** Long-term memory with approve/forget cards. Chat history stays after reload.
- **Approval for every action.** Each action shows a card. You click Approve or say "yes".
- **Audit log.** Every call that leaves the computer writes one line to `data/audit.jsonl`.

## How it works

```
mic -> Whisper (STT) -> router + privacy gate (server.mjs) -> answer model -> voice (TTS) -> speaker
                                 |                    |
                     notes / memory / Kiwix     Private: Ollama (qwen3, Nile-Chat)
                                                Cloud:   Groq (after you switch)
```

One small Node service with **no npm packages**: `server.mjs` and `lib/`. The web page is in
`public/`. Voice servers are Python scripts in `voice/` that speak the Wyoming protocol.

More detail: `docs/how-it-works.md`, `docs/architecture-pi5.md`, `docs/no-guessing.md`.

The current product review, name recommendation and future engineering plan are in
`docs/ROADMAP.md`. The web interface uses the Rafiq logo in `public/logo.svg`.

## Requirements

- Windows 10/11, Node.js 22 or newer, Python 3.12, an NVIDIA GPU with 8 GB (RTX 4070 laptop tested).
- [Ollama](https://ollama.com) with `qwen3:4b-instruct`, and for Arabic
  `hf.co/mradermacher/Nile-Chat-4B-GGUF:Q4_K_M`.
- Optional: [Kiwix tools](https://download.kiwix.org/release/kiwix-tools/) and Wikipedia
  `.zim` files for offline facts.
- Optional cloud keys (free plans work): Groq, Gemini, ElevenLabs.

## Setup

1. Clone the repo.
2. Speech: `py -3.12 -m venv .venv` then
   `.venv\Scripts\python -m pip install wyoming-faster-whisper wyoming-piper`.
   Optional Egyptian voice: see `docs/assistant-guide.md`.
3. Models: `ollama pull qwen3:4b-instruct` (and the Nile-Chat model above).
4. Edit `config.json`: set `brainDir` to a folder of your Markdown notes (read only), or leave it.
5. Cloud keys (optional): put each key in its own file in `secrets/`
   (`secrets/Groq.txt`, `secrets/gemini_key.txt`, ...). The `secrets/` folder is in `.gitignore`.
   Never commit keys.
6. Offline Wikipedia (optional): put `kiwix-serve.exe` in `kiwix/` and `.zim` files in
   `kiwix/zim/`. `start.ps1` starts it on 127.0.0.1:8090.
7. Start: double-click `Start Assistant.cmd`, then open http://127.0.0.1:8787.

Every service listens on 127.0.0.1 only.

## Tests

- `node tools/doctor.mjs`: checks that every part is ready (Ollama and its models, Whisper, voices, Kiwix,
  router mode, Python venvs, key files present, GPU memory, last backup). Read only, no cloud calls, never prints a key.
- `node --test tests/unit/`: offline privacy suite. A fake model and a fake gate; any call to the internet fails
  the test. Private mode sends nothing out; a search card in Private mode needs a click (a spoken "yes" is not
  enough); old, rejected or used cards do nothing; brain notes never leave, also in Cloud mode; only "Cloud OK"
  memory facts go out in Cloud mode; other web sites can not POST to the server.
- `node tests/facts.test.mjs` and `node tests/memory.test.mjs`: unit tests, no server.
- `node tests/privacy-mode.test.mjs`: the Private/Cloud switch (no cloud calls).
- `node tests/ev-test.mjs`: end-to-end with the running server (wake phrase, voice, speed).
- `node tests/facts-eval.mjs private`: 50 fact questions; the WRONG count should be 0.

## Privacy notes

- Private mode never sends anything out. Personal topics (salary, passwords, health, ...) force Private.
- Cloud mode sends the question to Groq. Brain notes are never sent to the cloud: questions that match your
  notes are answered by the local model, also in Cloud mode.
- A card that sends data out (web search, cloud question) needs a click in Private mode. Cards close after 10 minutes.
- Only the app's own page may POST to the server (Origin check), so another web site can not use it.
- When the server starts it copies config, memory, notes and saved answers to `data/backups/<date>/` (7 days kept).
- Do not commit `data/`, `logs/`, `secrets/` or voice recordings. `.gitignore` blocks them.
- Clone a voice only with the consent of the person who owns it.

## Built with

Ollama, Qwen3, Nile-Chat, faster-whisper, Wyoming, Piper, VoiceTut-TTS (OmniVoice), Kiwix,
Microsoft Edge TTS (Cloud mode only). Each keeps its own license. Some voice models are for
non-commercial use only: check before you use them.

## License

MIT, see `LICENSE`.
