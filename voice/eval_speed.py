"""Test faster VoxCPM2 settings for the owner's voice (test only).

Usage: .venv-voxcpm\Scripts\python voice\eval_speed.py
Output: data/voice-eval/speed/<variant>-<ar|en>.wav and timings in speed.json
"""
import json
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

sys.stdout.reconfigure(encoding="utf-8")
BASE = Path(__file__).resolve().parent.parent
OUT = BASE / "data" / "voice-eval" / "speed"
OUT.mkdir(parents=True, exist_ok=True)
REF = str(BASE / "voice" / "my-voice-mic" / "mic-01.wav")
REF_TEXT = (BASE / "data" / "voice-eval" / "mic-01.txt").read_text(encoding="utf-8").strip()
SENT = {
    "ar": "أهلاً وسهلاً يا صاحبي، أنا كويس الحمد لله. قولي عايز تعمل إيه النهاردة؟ معلش احنا بنتكلم",
    "en": "Good morning! Today we have three meetings, and the project deadline is on Thursday.",
}
ULTIMATE = dict(prompt_wav_path=REF, prompt_text=REF_TEXT, reference_wav_path=REF)
VARIANTS = {
    "A-now-steps10": dict(ULTIMATE, inference_timesteps=10),
    "B-steps6": dict(ULTIMATE, inference_timesteps=6),
    "C-steps4": dict(ULTIMATE, inference_timesteps=4),
    "D-refonly-steps10": dict(reference_wav_path=REF, inference_timesteps=10),
    "E-refonly-steps6": dict(reference_wav_path=REF, inference_timesteps=6),
}


def main():
    from voxcpm import VoxCPM
    model = VoxCPM.from_pretrained(str(BASE / "models" / "voxcpm2"), load_denoiser=False, optimize=False, device="cuda")
    rate = model.tts_model.sample_rate
    model.generate(text="أهلاً.", **ULTIMATE)          # warm up
    res = {}
    for name, kw in VARIANTS.items():
        for key, text in SENT.items():
            torch.cuda.synchronize()
            t = time.time()
            wav = model.generate(text=text, **kw)
            total = time.time() - t
            sf.write(OUT / f"{name}-{key}.wav", wav, rate)
            res[f"{name}-{key}"] = {"total_s": round(total, 2), "audio_s": round(len(wav) / rate, 2),
                                    "speed": round(len(wav) / rate / total, 2)}
            print(name, key, res[f"{name}-{key}"], flush=True)
    (OUT / "speed.json").write_text(json.dumps(res, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
