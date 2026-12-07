"""Make a clean reference clip for "Use my voice" from any recording (mp3, m4a, wav ...).

Usage: python voice/prepare_voice.py E:/voice-lab/clean.mp3 voice/my-voice.wav
Output: 24 kHz, 16-bit, mono WAV, loudness made even, silence at the start and end cut,
at most 30 seconds (the voice model uses up to about 30 s). The file stays on this computer.
"""
import struct
import sys

import av
import numpy as np

RATE = 24000


def load(path):
    pcm = []
    with av.open(path) as box:
        rs = av.AudioResampler(format="s16", layout="mono", rate=RATE)
        for frame in box.decode(audio=0):
            for out in rs.resample(frame):
                pcm.append(out.to_ndarray().reshape(-1))
        for out in rs.resample(None):
            pcm.append(out.to_ndarray().reshape(-1))
    return np.concatenate(pcm).astype(np.float32) / 32768


def trim_silence(x, level=0.02):
    loud = np.where(np.abs(x) > level)[0]
    if not len(loud):
        return x
    pad = int(RATE * 0.1)
    return x[max(0, loud[0] - pad): loud[-1] + pad]


def main():
    sys.stdout.reconfigure(encoding="utf-8")   # Arabic file names on the Windows console
    # Many recordings at once: python prepare_voice.py --folder E:/voice-lab voice/my-voice
    # makes one clean WAV per recording in the target folder (the voice model uses all of them).
    if sys.argv[1] == "--folder":
        import glob
        import os
        src_dir, dst_dir = sys.argv[2], sys.argv[3]
        os.makedirs(dst_dir, exist_ok=True)
        files = sorted(glob.glob(os.path.join(src_dir, "*.mp3")) + glob.glob(os.path.join(src_dir, "*.wav")))
        raw = "--raw" in sys.argv     # keep the recording exactly as it is (only the file format changes)
        for i, f in enumerate(files, 1):
            x = load(f) if raw else trim_silence(load(f))[: RATE * 30]
            write_wav(os.path.join(dst_dir, f"ref-{i:02d}.wav"), x)
            print(f"ref-{i:02d}.wav: {len(x) / RATE:.1f} s  <- {os.path.basename(f)}")
        return
    src, dst = sys.argv[1], sys.argv[2]
    x = trim_silence(load(src))[: RATE * 30]
    if "--normalize" in sys.argv:            # default: keep the recording as it is
        peak = np.abs(x).max() or 1.0
        x = x / peak * 0.9
    write_wav(dst, x)
    print(f"{dst}: {len(x) / RATE:.1f} s")


def write_wav(dst, x):
    pcm = (np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes()
    head = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack(
        "<IHHIIHH", 16, 1, 1, RATE, RATE * 2, 2, 16) + b"data" + struct.pack("<I", len(pcm))
    with open(dst, "wb") as f:
        f.write(head + pcm)


if __name__ == "__main__":
    main()
