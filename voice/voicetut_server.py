"""Wyoming TTS server: natural Egyptian Arabic + English with VoiceTut-TTS (local, GPU).

Model: mohammedaly22/VoiceTut-TTS (Apache-2.0), in models/voicetut. Built-in voice: Karim (the owner's choice).
About 2.2 GB of graphics memory. One sentence takes about 1 to 2 s to make (faster than it plays).
Audio: 16-bit mono at the model rate (24 kHz), sent per sentence as soon as it is made.
Usage: .venv-voicetut\\Scripts\\python voice\\voicetut_server.py --uri tcp://127.0.0.1:10202 --speaker karim
"""
import argparse
import asyncio
import logging
import os
import re
import sys
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("HF_HUB_OFFLINE", "1")   # everything is already downloaded; nothing goes out

import numpy as np
from wyoming.audio import AudioChunk, AudioStart, AudioStop
from wyoming.event import Event
from wyoming.info import Attribution, Describe, Info, TtsProgram, TtsVoice
from wyoming.server import AsyncEventHandler, AsyncServer
from wyoming.tts import Synthesize

# asyncio on Windows has no add_signal_handler; make it a no-op.
asyncio.AbstractEventLoop.add_signal_handler = lambda self, *a, **k: None
asyncio.BaseEventLoop.add_signal_handler = lambda self, *a, **k: None

_LOGGER = logging.getLogger("voicetut")
BASE = Path(__file__).resolve().parent.parent
ARABIC = re.compile(r"[؀-ۿ]")


class Engine:
    def __init__(self, model_dir, speaker, steps):
        from voicetut_tts import VoiceTutTTS
        self.tts = VoiceTutTTS.from_pretrained(str(model_dir), device="cuda")
        self.rate = self.tts.sampling_rate
        self.speaker, self.steps = speaker, steps
        self.lock = asyncio.Lock()
        self.tts.synthesize("أهلاً.", speaker=speaker, num_step=steps)   # warm up once

    def chunks(self, text):
        # Egyptian Arabic for any text with Arabic letters (English words inside are fine), else English.
        lang = "arz" if ARABIC.search(text) else "en"
        for _, wav in self.tts.stream(text, speaker=self.speaker, language=lang, num_step=self.steps):
            yield (np.clip(np.asarray(wav, dtype=np.float32), -1, 1) * 32767).astype(np.int16).tobytes()


class Handler(AsyncEventHandler):
    def __init__(self, info, engine, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.info_event = info.event()
        self.engine = engine

    async def handle_event(self, event: Event) -> bool:
        if Describe.is_type(event.type):
            await self.write_event(self.info_event)
            return True
        if not Synthesize.is_type(event.type):
            return True
        text = Synthesize.from_event(event).text.strip()
        rate = self.engine.rate
        async with self.engine.lock:
            await self.write_event(AudioStart(rate=rate, width=2, channels=1).event())
            try:
                if text:
                    gen = self.engine.chunks(text)
                    while True:
                        pcm = await asyncio.to_thread(next, gen, None)
                        if pcm is None:
                            break
                        await self.write_event(AudioChunk(rate=rate, width=2, channels=1, audio=pcm).event())
            except Exception:
                _LOGGER.exception("synthesis failed")
            await self.write_event(AudioStop().event())
        return True


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--uri", default="tcp://127.0.0.1:10202")
    ap.add_argument("--model-dir", default=str(BASE / "models" / "voicetut"))
    ap.add_argument("--speaker", default="karim")
    ap.add_argument("--steps", type=int, default=32)   # 32 = best quality (about 2 s a sentence); 16 = faster
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO)
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    if not args.uri.startswith("tcp://127.0.0.1:"):
        raise SystemExit("Only 127.0.0.1 is allowed.")
    engine = Engine(args.model_dir, args.speaker, args.steps)
    attr = Attribution(name="VoiceTut-TTS (mohammedaly22)", url="https://github.com/MohammedAly22/VoiceTuT-TTS")
    info = Info(tts=[TtsProgram(
        name="voicetut", description="Egyptian Arabic + English (VoiceTut-TTS, local)", attribution=attr,
        installed=True, version="0.1.1",
        voices=[TtsVoice(name=args.speaker, description="VoiceTut built-in voice", attribution=attr,
                         installed=True, version="0.1.1", languages=["ar", "en"])],
    )])
    _LOGGER.info("Ready on %s (rate %d, voice %s)", args.uri, engine.rate, args.speaker)
    server = AsyncServer.from_uri(args.uri)
    await server.run(lambda *a, **k: Handler(info, engine, *a, **k))


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
