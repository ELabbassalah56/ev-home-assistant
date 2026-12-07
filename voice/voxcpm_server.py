"""Wyoming TTS server: the owner's own voice with VoxCPM2 (local, GPU).

The voice comes from the owner's microphone recording plus its exact text ("ultimate cloning"):
  --prompt-wav voice/my-voice-mic/mic-01.wav --prompt-text-file data/voice-eval/mic-01.txt
No pitch change, no denoise, no normalizing: the model copies the recording as it is.
Audio is sent in chunks while it is made (streaming), 16-bit mono at the model rate (48 kHz).
Usage: .venv-voxcpm\\Scripts\\python voice\\voxcpm_server.py --uri tcp://127.0.0.1:10201
"""
import argparse
import asyncio
import logging
import sys
from pathlib import Path

import numpy as np
from wyoming.audio import AudioChunk, AudioStart, AudioStop
from wyoming.event import Event
from wyoming.info import Attribution, Describe, Info, TtsProgram, TtsVoice
from wyoming.server import AsyncEventHandler, AsyncServer
from wyoming.tts import Synthesize

# asyncio on Windows has no add_signal_handler; make it a no-op.
asyncio.AbstractEventLoop.add_signal_handler = lambda self, *a, **k: None
asyncio.BaseEventLoop.add_signal_handler = lambda self, *a, **k: None

_LOGGER = logging.getLogger("voxcpm")
STEPS = 6   # generation steps (10 = model default; 6 tested as real-time and as close to the owner's voice)
BASE = Path(__file__).resolve().parent.parent


class Engine:
    def __init__(self, model_dir, prompt_wav, prompt_text):
        from voxcpm import VoxCPM
        self.model = VoxCPM.from_pretrained(str(model_dir), load_denoiser=False, optimize=False, device="cuda")
        self.rate = self.model.tts_model.sample_rate
        self.prompt_wav, self.prompt_text = str(prompt_wav), prompt_text
        self.lock = asyncio.Lock()
        # Warm up once, so the first real answer does not wait ~10 s.
        for _ in self.model.generate_streaming(text="أهلاً.", **self.kw()):
            pass

    def kw(self):
        return dict(prompt_wav_path=self.prompt_wav, prompt_text=self.prompt_text, reference_wav_path=self.prompt_wav)

    def chunks(self, text):
        # Whole answer in one go (faster than streaming on this laptop; the page plays it as one clip).
        # 6 steps instead of 10: real-time speed, and in the test it sounded as close to the owner's voice.
        wav = self.model.generate(text=text, inference_timesteps=STEPS, **self.kw())
        pcm = (np.clip(np.asarray(wav, dtype=np.float32), -1, 1) * 32767).astype(np.int16).tobytes()
        step = 48000 * 2 // 4          # send in 0.25 s pieces
        for i in range(0, len(pcm), step):
            yield pcm[i:i + step]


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
    ap.add_argument("--uri", default="tcp://127.0.0.1:10201")
    ap.add_argument("--model-dir", default=str(BASE / "models" / "voxcpm2"))
    ap.add_argument("--prompt-wav", default=str(BASE / "voice" / "my-voice-mic" / "mic-01.wav"))
    ap.add_argument("--prompt-text-file", default=str(BASE / "data" / "voice-eval" / "mic-01.txt"))
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO)
    sys.stdout.reconfigure(encoding="utf-8")
    if not args.uri.startswith("tcp://127.0.0.1:"):
        raise SystemExit("Only 127.0.0.1 is allowed.")
    text = Path(args.prompt_text_file).read_text(encoding="utf-8").strip()
    engine = Engine(args.model_dir, args.prompt_wav, text)
    info = Info(tts=[TtsProgram(
        name="voxcpm2", description="Owner's own voice (VoxCPM2, local)",
        attribution=Attribution(name="OpenBMB", url="https://github.com/OpenBMB/VoxCPM"),
        installed=True, version="2",
        voices=[TtsVoice(name="my-voice", description="Owner's voice",
                         attribution=Attribution(name="OpenBMB", url="https://github.com/OpenBMB/VoxCPM"),
                         installed=True, version="2", languages=["ar", "en"])],
    )])
    _LOGGER.info("Ready on %s (rate %d)", args.uri, engine.rate)
    server = AsyncServer.from_uri(args.uri)
    await server.run(lambda *a, **k: Handler(info, engine, *a, **k))


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
