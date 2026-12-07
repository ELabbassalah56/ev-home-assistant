"""Test VoxCPM2 voice cloning with each of the owner's reference recordings (test only, changes nothing).

Usage: .venv-voxcpm\Scripts\python voice\eval_voxcpm.py
Output: data/voice-eval/voxcpm/<config>-<sentence>.wav and timings.json
References are read as they are (voice/my-voice/ref-XX.wav = unchanged copies of the originals).
"""
import json
import re
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

sys.stdout.reconfigure(encoding="utf-8")
BASE = Path(__file__).resolve().parent.parent
REFS = BASE / "voice" / "my-voice"
OUT = BASE / "data" / "voice-eval" / "voxcpm"
OUT.mkdir(parents=True, exist_ok=True)

SENTENCES = {
    "ar": "بص يا سيدي، الدنيا ماشية والحمد لله، بس لازم ناخد بالنا من صحتنا شوية.",
    "en": "Good morning! Today we have three meetings, and the project deadline is on Thursday.",
    "mix": "النهارده عندنا meeting مهم الساعة عشرة، وبعدها هنراجع الـ project plan مع الفريق.",
    "long": "أنا عارف إن الأسبوع ده كان طويل ومتعب، بس لو ركزنا شوية النهارده وخلصنا الحاجات المهمة الأول، "
            "هنقدر نرتاح بكرة ونقضي وقت حلو مع العيلة من غير ما نفكر في الشغل.",
    "short": "تمام، ماشي.",
}


def transcripts():
    """Read the checked transcripts: '## ref-XX.wav ...' then the text paragraph."""
    text = (BASE / "data" / "voice-eval" / "transcripts.md").read_text(encoding="utf-8")
    out = {}
    for block in re.split(r"^## ", text, flags=re.M)[1:]:
        name = block.split()[0]
        lines = [l for l in block.splitlines()[1:] if l.strip() and not l.startswith("File name:")]
        out[name] = " ".join(lines).strip()
    return out


def main():
    from voxcpm import VoxCPM
    which = sys.argv[1:] or ["each"]
    model = VoxCPM.from_pretrained(str(BASE / "models" / "voxcpm2"), load_denoiser=False, optimize=False, device="cuda")
    rate = model.tts_model.sample_rate
    texts = transcripts()
    timings = {}

    def run(config, sentences, **kw):
        for key in sentences:
            torch.cuda.synchronize()
            t = time.time()
            first = None
            chunks = []
            for chunk in model.generate_streaming(text=SENTENCES[key], **kw):
                if first is None:
                    first = time.time() - t
                chunks.append(chunk)
            wav = np.concatenate(chunks)
            total = time.time() - t
            sf.write(OUT / f"{config}-{key}.wav", wav, rate)
            timings[f"{config}-{key}"] = {"first_audio_s": round(first, 2), "total_s": round(total, 2),
                                          "audio_s": round(len(wav) / rate, 2)}
            print(config, key, timings[f"{config}-{key}"], flush=True)

    if "each" in which:
        # Each recording alone, "ultimate cloning": the recording + its exact text, also as voice reference.
        for ref in sorted(REFS.glob("ref-*.wav")):
            run(ref.stem, ["ar", "en", "mix"], prompt_wav_path=str(ref), prompt_text=texts[ref.name],
                reference_wav_path=str(ref))
    if "mic" in which:
        # The owner's microphone recording (E:/voice-lab/sample.mp3) + its exact text.
        p = BASE / "voice" / "my-voice-mic" / "mic-01.wav"
        t = (BASE / "data" / "voice-eval" / "mic-01.txt").read_text(encoding="utf-8").strip()
        run("mic-01", list(SENTENCES), prompt_wav_path=str(p), prompt_text=t, reference_wav_path=str(p))
    if "best" in which:
        for ref in sys.argv[2:]:
            p = REFS / f"{ref}.wav"
            run(f"{ref}-full", list(SENTENCES), prompt_wav_path=str(p), prompt_text=texts[p.name], reference_wav_path=str(p))
    print("peak GPU memory GB:", round(torch.cuda.max_memory_allocated() / 1e9, 2))
    path = OUT / "timings.json"
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    old.update(timings)
    path.write_text(json.dumps(old, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
