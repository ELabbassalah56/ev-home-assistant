"""Microsoft Edge online voice (for example Egyptian ar-EG-SalmaNeural). Cloud: the text goes to Microsoft.

Reads {"text": ..., "voice": ...} as JSON on stdin and writes a 24 kHz 16-bit mono WAV file to stdout.
Uses the free, unofficial Edge read-aloud service through the edge-tts package; it can stop working.
"""
import asyncio
import io
import json
import struct
import sys

import av
import edge_tts


async def mp3_bytes(text, voice):
    buf = bytearray()
    async for chunk in edge_tts.Communicate(text, voice).stream():
        if chunk["type"] == "audio":
            buf += chunk["data"]
    return bytes(buf)


def to_wav(mp3, rate=24000):
    pcm = bytearray()
    with av.open(io.BytesIO(mp3)) as box:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=rate)
        for frame in box.decode(audio=0):
            for out in resampler.resample(frame):
                pcm += bytes(out.planes[0])[: out.samples * 2]
        for out in resampler.resample(None):
            pcm += bytes(out.planes[0])[: out.samples * 2]
    header = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack(
        "<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16) + b"data" + struct.pack("<I", len(pcm))
    return header + bytes(pcm)


def main():
    req = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    mp3 = asyncio.run(mp3_bytes(req["text"], req["voice"]))
    if not mp3:
        sys.exit("no audio from the Edge voice service")
    sys.stdout.buffer.write(to_wav(mp3))


async def serve():
    """Stays running (started once by the assistant): one JSON request per line on stdin,
    {"id", "text", "voice"}; one JSON line back on stdout, {"id", "wav": base64} or {"id", "error"}.
    Saves the ~1 s Python start for every sentence, and makes several sentences at the same time."""
    import base64
    loop = asyncio.get_running_loop()
    out = sys.stdout

    async def one(req):
        try:
            mp3 = await mp3_bytes(req["text"], req["voice"])
            if not mp3:
                raise RuntimeError("no audio from the Edge voice service")
            res = {"id": req["id"], "wav": base64.b64encode(to_wav(mp3)).decode()}
        except Exception as err:  # noqa: BLE001
            res = {"id": req.get("id"), "error": str(err) or type(err).__name__}
        out.write(json.dumps(res) + "\n")
        out.flush()

    tasks = set()
    while True:
        line = await loop.run_in_executor(None, sys.stdin.buffer.readline)
        if not line:
            break
        if line.strip():
            t = asyncio.ensure_future(one(json.loads(line.decode("utf-8"))))
            tasks.add(t)
            t.add_done_callback(tasks.discard)
    if tasks:
        await asyncio.gather(*tasks)


if __name__ == "__main__":
    if "--serve" in sys.argv:
        asyncio.run(serve())
    else:
        main()
