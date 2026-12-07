// Small client for the Wyoming protocol (used by wyoming-faster-whisper and wyoming-piper).
// Event = one JSON header line, then optional data bytes (JSON), then optional payload bytes.
import net from 'node:net';

function connect(host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    sock.setTimeout(timeoutMs, () => sock.destroy(new Error(`timeout talking to ${host}:${port}`)));
    sock.once('connect', () => resolve(sock));
    sock.once('error', reject);
  });
}

function send(sock, type, data, payload) {
  const dataBuf = data ? Buffer.from(JSON.stringify(data)) : null;
  const header = { type, version: '1.5.2' };
  if (dataBuf) header.data_length = dataBuf.length;
  if (payload) header.payload_length = payload.length;
  sock.write(JSON.stringify(header) + '\n');
  if (dataBuf) sock.write(dataBuf);
  if (payload) sock.write(payload);
}

// Calls onEvent(event) for each event until onEvent returns a value other than undefined.
function readEvents(sock, onEvent) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    let pending = null;
    const finish = (fn, v) => { sock.removeAllListeners('data'); sock.destroy(); fn(v); };
    sock.on('error', e => reject(e));
    sock.on('close', () => reject(new Error('connection closed before the answer')));
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      try {
        for (;;) {
          if (!pending) {
            const nl = buf.indexOf(0x0a);
            if (nl < 0) return;
            pending = JSON.parse(buf.subarray(0, nl).toString('utf8'));
            buf = buf.subarray(nl + 1);
          }
          const dl = pending.data_length || 0, pl = pending.payload_length || 0;
          if (buf.length < dl + pl) return;
          let data = pending.data || {};
          if (dl) data = { ...data, ...JSON.parse(buf.subarray(0, dl).toString('utf8')) };
          const payload = pl ? buf.subarray(dl, dl + pl) : null;
          buf = buf.subarray(dl + pl);
          const ev = { type: pending.type, data, payload };
          pending = null;
          const result = onEvent(ev);
          if (result !== undefined) return finish(resolve, result);
        }
      } catch (e) { finish(reject, e); }
    });
  });
}

// pcm: 16-bit little-endian mono samples.
export async function transcribe({ host, port, language }, pcm, rate = 16000) {
  const sock = await connect(host, port, 60000);
  const done = readEvents(sock, ev => (ev.type === 'transcript' ? (ev.data.text || '').trim() : undefined));
  const fmt = { rate, width: 2, channels: 1 };
  send(sock, 'transcribe', language ? { language } : {});
  send(sock, 'audio-start', fmt);
  for (let i = 0; i < pcm.length; i += 4096) send(sock, 'audio-chunk', fmt, pcm.subarray(i, i + 4096));
  send(sock, 'audio-stop', {});
  return done;
}

// Returns a WAV file buffer.
export async function synthesize({ host, port, voice }, text) {
  const sock = await connect(host, port, 60000);
  const chunks = [];
  let fmt = { rate: 22050, width: 2, channels: 1 };
  const done = readEvents(sock, ev => {
    if (ev.type === 'audio-start') fmt = { ...fmt, ...ev.data };
    else if (ev.type === 'audio-chunk' && ev.payload) chunks.push(Buffer.from(ev.payload));
    else if (ev.type === 'audio-stop') return true;
    else if (ev.type === 'error') throw new Error(ev.data.text || 'TTS error');
    return undefined;
  });
  send(sock, 'synthesize', voice ? { text, voice: { name: voice } } : { text });
  await done;
  return wav(Buffer.concat(chunks), fmt);
}

function wav(pcm, { rate, width, channels }) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * width * channels, 28); h.writeUInt16LE(width * channels, 32);
  h.writeUInt16LE(width * 8, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export function portOpen(host, port) {
  return new Promise(resolve => {
    const s = net.connect({ host, port });
    s.setTimeout(1500, () => { s.destroy(); resolve(false); });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });
}
