r"""Score test clips: voice similarity to the owner's recordings, and word errors (test only).

Usage: .venv-voxcpm\Scripts\python voice\eval_score.py <folder with clips> [more folders]
Similarity: ECAPA speaker embeddings (speechbrain/spkrec-ecapa-voxceleb), cosine with each reference,
averaged over the 9 references. 1.0 = same recording; the "ceiling" is how similar the references are to each other.
Word errors: local Whisper through the assistant (/api/stt, private mode, nothing leaves the computer).
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

import numpy as np
import torch
import torchaudio

sys.stdout.reconfigure(encoding="utf-8")
BASE = Path(__file__).resolve().parent.parent
import os
REFS = sorted(Path(os.environ.get("REF_DIR", BASE / "voice" / "my-voice")).glob("*.wav"))
SENT = {
    "ar": "بص يا سيدي، الدنيا ماشية والحمد لله، بس لازم ناخد بالنا من صحتنا شوية.",
    "en": "Good morning! Today we have three meetings, and the project deadline is on Thursday.",
    "mix": "النهارده عندنا meeting مهم الساعة عشرة، وبعدها هنراجع الـ project plan مع الفريق.",
    "long": "أنا عارف إن الأسبوع ده كان طويل ومتعب، بس لو ركزنا شوية النهارده وخلصنا الحاجات المهمة الأول، "
            "هنقدر نرتاح بكرة ونقضي وقت حلو مع العيلة من غير ما نفكر في الشغل.",
    "short": "تمام، ماشي.",
}


def load16(path):
    wav, sr = torchaudio.load(str(path))
    wav = wav.mean(0, keepdim=True)
    return torchaudio.functional.resample(wav, sr, 16000)


def words(t):
    t = re.sub(r"[أإآ]", "ا", t.lower()).replace("ة", "ه").replace("ى", "ي").replace("الـ", "ال")
    return re.findall(r"[\w']+", t)


def wer(ref, hyp):
    r, h = words(ref), words(hyp)
    d = list(range(len(h) + 1))
    for i in range(1, len(r) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(h) + 1):
            cur = min(d[j] + 1, d[j - 1] + 1, prev + (r[i - 1] != h[j - 1]))
            prev, d[j] = d[j], cur
    return d[len(h)] / max(1, len(r))


def transcribe(wav16, lang):
    pcm = (wav16.squeeze(0).clamp(-1, 1) * 32767).short().numpy().tobytes()
    if os.environ.get("STT") == "groq":
        return transcribe_groq(pcm, lang)
    req = urllib.request.Request(f"http://127.0.0.1:8787/api/stt?mode=private&lang={lang}", data=pcm, method="POST")
    try:
        return json.loads(urllib.request.urlopen(req, timeout=120).read().decode("utf-8")).get("text", "")
    except Exception as err:
        return f"(stt error {err})"


def transcribe_groq(pcm, lang):
    """Groq Whisper large-v3 (used when the local assistant is not running). Same as Cloud mode hearing."""
    import io
    import wave
    import requests
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(pcm)
    key = (BASE / "secrets" / "Groq.txt").read_text().strip()
    r = requests.post("https://api.groq.com/openai/v1/audio/transcriptions", headers={"authorization": f"Bearer {key}"},
                      data={"model": "whisper-large-v3", "language": lang}, files={"file": ("a.wav", buf.getvalue(), "audio/wav")},
                      timeout=60)
    return r.json().get("text", "").strip() if r.ok else f"(stt error {r.status_code})"


def main():
    from speechbrain.inference.speaker import EncoderClassifier
    enc = EncoderClassifier.from_hparams("speechbrain/spkrec-ecapa-voxceleb",
                                         savedir=str(BASE / "models" / "ecapa"), run_opts={"device": "cuda:0"},
                                         local_strategy=__import__("speechbrain.utils.fetching", fromlist=["x"]).LocalStrategy.COPY)
    emb = lambda w: torch.nn.functional.normalize(enc.encode_batch(w.cuda()).squeeze(), dim=0).cpu()
    ref_emb = [emb(load16(r)) for r in REFS]
    pairs = [float(ref_emb[i] @ ref_emb[j]) for i in range(len(REFS)) for j in range(len(REFS)) if i < j]
    if pairs:
        print(f"ceiling (reference vs reference): mean {np.mean(pairs):.3f}, min {min(pairs):.3f}")
    rows = []
    for folder in sys.argv[1:]:
        for clip in sorted(Path(folder).glob("*.wav")):
            key = clip.stem.split("-")[-1]
            w = load16(clip)
            sim = float(np.mean([float(emb(w) @ e) for e in ref_emb]))
            text = SENT.get(key)
            hyp = transcribe(w, "en" if key == "en" else "ar") if text else ""
            row = {"clip": f"{Path(folder).name}/{clip.name}", "similarity": round(sim, 3),
                   "wer": round(wer(text, hyp), 2) if text else None, "heard": hyp}
            rows.append(row)
            print(row, flush=True)
    out = BASE / "data" / "voice-eval" / "scores.json"
    old = json.loads(out.read_text(encoding="utf-8")) if out.exists() else []
    out.write_text(json.dumps(old + rows, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
