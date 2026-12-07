"""Wyoming TTS server for the Egyptian Arabic voice (OmarSamir/EGTTS-V0.1, XTTS-v2 fine-tune).

Usage: python egtts_server.py --uri tcp://127.0.0.1:10201 --model-dir models/egtts --speaker-wav voice/speaker.wav
Output: 24 kHz, 16-bit, mono. Listens on 127.0.0.1 only.
"""
import argparse
import asyncio
import logging
import re
from pathlib import Path

import numpy as np
import torch
from TTS.tts.configs.xtts_config import XttsConfig
from TTS.tts.models.xtts import Xtts
from wyoming.audio import AudioChunk, AudioStart, AudioStop
from wyoming.event import Event
from wyoming.info import Attribution, Describe, Info, TtsProgram, TtsVoice
from wyoming.server import AsyncEventHandler, AsyncServer
from wyoming.tts import Synthesize

# asyncio on Windows has no add_signal_handler; make it a no-op (Ctrl+C still stops the process).
asyncio.AbstractEventLoop.add_signal_handler = lambda self, *a, **k: None
asyncio.BaseEventLoop.add_signal_handler = lambda self, *a, **k: None

_LOGGER = logging.getLogger("egtts")
RATE = 24000
MATCH_PITCH = False
MAX_CHARS = 180
VOICE_NAME = "egtts-egyptian"


def split_text(text):
    """Split long text at sentence ends into parts of about MAX_CHARS."""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?؟!،\n])\s+", text.strip()) if s.strip()]
    parts, cur = [], ""
    for s in sentences:
        if cur and len(cur) + len(s) + 1 > MAX_CHARS:
            parts.append(cur)
            cur = s
        else:
            cur = f"{cur} {s}".strip()
    if cur:
        parts.append(cur)
    return parts or [text]


def load_mono(path):
    """Read a WAV file as float mono at RATE."""
    import librosa
    wav, _ = librosa.load(str(path), sr=RATE, mono=True)
    return wav.astype(np.float32)


def median_pitch(wav):
    """Median voice pitch in Hz of the voiced parts, or 0."""
    import librosa
    f0 = librosa.yin(wav, fmin=65, fmax=400, sr=RATE)
    rms = librosa.feature.rms(y=wav)[0]
    n = min(len(f0), len(rms))
    voiced = f0[:n][rms[:n] > 0.3 * (rms.max() or 1)]
    return float(np.median(voiced)) if len(voiced) else 0.0


ARABIC = re.compile(r"[؀-ۿ]")
LATIN = re.compile(r"[A-Za-z]")


def language_runs(text):
    """Cut mixed text into (language, text) runs: "هنعمل الـ meeting بكره" -> ar, en ("el meeting"), ar.

    A run needs at least 2 letters; smaller bits join the run before them. "الـ" before an English word
    becomes "el", the Egyptian way to say it.
    """
    # Mostly Arabic with a few English words: say the whole sentence in one go as Arabic. Cutting it into
    # small English pieces made the model stumble and repeat words ("ال .. ال ..").
    ar_letters = len(re.findall(r"[ء-ي]", text))
    en_letters = len(LATIN.findall(text))
    if ar_letters and en_letters and ar_letters >= en_letters:
        return [("ar", text.replace("الـ ", "ال").strip())]
    runs = []
    for token in re.findall(r"\S+\s*", text):
        lang = "ar" if ARABIC.search(token) else "en" if LATIN.search(token) else None
        if runs and (lang is None or lang == runs[-1][0]):
            runs[-1][1] += token
        else:
            runs.append([lang or "ar", token])
    # "الـ" alone at the end of an Arabic run, before an English run: say it as "el" in the English run.
    for i in range(len(runs) - 1):
        if runs[i][0] == "ar" and runs[i + 1][0] == "en":
            m = re.search(r"(^|\s)الـ?\s*$", runs[i][1])
            if m:
                runs[i][1] = runs[i][1][:m.start()]
                runs[i + 1][1] = "el " + runs[i + 1][1]
    merged = []
    for lang, t in runs:
        if not t.strip():
            continue
        letters = len(re.findall(r"[A-Za-zء-ي]", t))
        # One English word alone (like "Zoom.") is too short for the model: it repeats it. Say it with the Arabic part.
        lone_word = lang == "en" and len(t.split()) < 2 and not t.strip().lower().startswith("el ")
        if merged and (letters < 2 or lone_word or merged[-1][0] == lang):
            merged[-1][1] += " " + t
        else:
            merged.append([lang, t])
    return [(lang, t.strip()) for lang, t in merged if t.strip()]


class Engine:
    def __init__(self, model_dir, speaker_wav, device):
        model_dir = Path(model_dir)
        config = XttsConfig()
        config.load_json(str(model_dir / "config.json"))
        self.model = Xtts.init_from_config(config)
        self.model.load_checkpoint(
            config,
            checkpoint_dir=str(model_dir),
            vocab_path=str(model_dir / "vocab.json"),
            use_deepspeed=False,
        )
        self.device = device
        if device == "cuda":
            self.model.cuda()
        # Voice conditioning is computed once.
        # --speaker-wav may be one WAV file or a folder of WAV files. More recordings = a closer copy.
        speaker_wav = Path(speaker_wav)
        refs = sorted(speaker_wav.glob("*.wav")) if speaker_wav.is_dir() else [speaker_wav]
        _LOGGER.info("Voice references: %d file(s)", len(refs))
        # Use the whole recordings (up to 30 s each) and keep their loudness, so the copy stays close to the voice.
        self.latent, self.embedding = self.model.get_conditioning_latents(
            audio_path=[str(r) for r in refs], gpt_cond_len=30, gpt_cond_chunk_len=4, max_ref_length=30,
            sound_norm_refs=False)
        self.refs = refs
        self.lock = asyncio.Lock()
        # The model speaks higher than the owner (about 150-190 Hz against about 100 Hz). We remember the owner's
        # pitch and move each answer down (or up) to it, so it sounds like the recording.
        self.ref_pitch = float(np.median([median_pitch(load_mono(r)) for r in refs]))
        _LOGGER.info("Reference pitch: %.0f Hz", self.ref_pitch)

    def match_pitch(self, wav):
        if not self.ref_pitch:
            return wav
        own = median_pitch(wav)
        if not own:
            return wav
        steps = float(np.clip(12 * np.log2(self.ref_pitch / own), -8, 8))
        if abs(steps) < 0.5:
            return wav
        import librosa
        return librosa.effects.pitch_shift(wav, sr=RATE, n_steps=steps)

    def _run(self, text):
        out = []
        gap = np.zeros(int(RATE * 0.06), dtype=np.float32)
        for part in split_text(text):
            # Same voice for both languages: Arabic runs are spoken as "ar", English runs as "en".
            for lang, run in language_runs(part):
                # Lower temperature: less "creative" sound, closer to the reference voice.
                r = self.model.inference(run, lang, self.latent, self.embedding, temperature=0.5,
                                         repetition_penalty=5.0, top_k=40, top_p=0.8)
                out += [np.asarray(r["wav"], dtype=np.float32), gap]
        wav = np.concatenate(out) if out else np.zeros(1, dtype=np.float32)
        if MATCH_PITCH:      # off by default: pitch measuring can be wrong for rough or deep voices
            wav = self.match_pitch(wav)
        return (np.clip(wav, -1.0, 1.0) * 32767).astype(np.int16).tobytes()

    async def synth(self, text):
        async with self.lock:
            return await asyncio.to_thread(self._run, text)


class Handler(AsyncEventHandler):
    def __init__(self, info, engine, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.info_event = info.event()
        self.engine = engine

    async def handle_event(self, event: Event) -> bool:
        if Describe.is_type(event.type):
            await self.write_event(self.info_event)
            return True
        if Synthesize.is_type(event.type):
            text = Synthesize.from_event(event).text
            try:
                pcm = await self.engine.synth(text)
            except Exception:
                _LOGGER.exception("synthesis failed")
                await self.write_event(Event(type="error", data={"text": "synthesis failed", "code": "synth"}))
                return True
            await self.write_event(AudioStart(rate=RATE, width=2, channels=1).event())
            step = 4096 * 2
            for i in range(0, len(pcm), step):
                await self.write_event(AudioChunk(rate=RATE, width=2, channels=1, audio=pcm[i:i + step]).event())
            await self.write_event(AudioStop().event())
            return True
        return True


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--uri", default="tcp://127.0.0.1:10201")
    ap.add_argument("--model-dir", default="models/egtts")
    ap.add_argument("--speaker-wav", required=True)
    ap.add_argument("--device", default="cuda", choices=["cuda", "cpu"])
    ap.add_argument("--half", action="store_true", help="half precision on cuda")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO)
    if not args.uri.startswith("tcp://127.0.0.1:"):
        raise SystemExit("Only 127.0.0.1 is allowed.")

    engine = Engine(args.model_dir, args.speaker_wav, args.device)
    if args.half and args.device == "cuda":
        engine.model.half()
    info = Info(tts=[TtsProgram(
        name="egtts", description="Egyptian Arabic TTS (EGTTS-V0.1)",
        attribution=Attribution(name="OmarSamir", url="https://huggingface.co/OmarSamir/EGTTS-V0.1"),
        installed=True, version="0.1",
        voices=[TtsVoice(
            name=VOICE_NAME, description="Egyptian Arabic",
            attribution=Attribution(name="OmarSamir", url="https://huggingface.co/OmarSamir/EGTTS-V0.1"),
            installed=True, version="0.1", languages=["ar"],
        )],
    )])
    _LOGGER.info("Ready on %s (device %s)", args.uri, args.device)
    server = AsyncServer.from_uri(args.uri)
    await server.run(lambda *a, **k: Handler(info, engine, *a, **k))


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
