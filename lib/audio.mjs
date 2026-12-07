// Small WAV helpers: read, write, mix to mono, resample, trim. Only 16-bit PCM.

// Returns { rate, samples: Int16Array (mono) }. Throws an Error with .code = 'not-wav' or 'unsupported'.
export function parseWav(buf) {
  const bad = (code, msg) => Object.assign(new Error(msg), { code });
  if (buf.length < 44 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') {
    throw bad('not-wav', 'not a WAV file');
  }
  let pos = 12, fmt = null, data = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('latin1', pos, pos + 4);
    let size = buf.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (start + size > buf.length) size = buf.length - start; // streamed WAVs may have a wrong size
    if (id === 'fmt ') {
      fmt = { tag: buf.readUInt16LE(start), channels: buf.readUInt16LE(start + 2), rate: buf.readUInt32LE(start + 4), bits: buf.readUInt16LE(start + 14) };
    } else if (id === 'data') { data = buf.subarray(start, start + size); break; }
    pos = start + size + (size % 2);
  }
  if (!fmt || !data) throw bad('not-wav', 'WAV has no fmt or data chunk');
  if ((fmt.tag !== 1 && fmt.tag !== 0xfffe) || fmt.bits !== 16 || !fmt.channels) {
    throw bad('unsupported', 'only 16-bit PCM WAV is supported');
  }
  const frames = Math.floor(data.length / (2 * fmt.channels));
  const samples = new Int16Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < fmt.channels; c++) sum += data.readInt16LE((i * fmt.channels + c) * 2);
    samples[i] = Math.round(sum / fmt.channels);
  }
  return { rate: fmt.rate, samples };
}

// Linear interpolation resampler.
export function resample(samples, from, to) {
  if (from === to || samples.length === 0) return samples;
  const n = Math.max(1, Math.round(samples.length * to / from));
  const out = new Int16Array(n);
  const ratio = from / to;
  for (let i = 0; i < n; i++) {
    const p = i * ratio, i0 = Math.floor(p), f = p - i0;
    const a = samples[Math.min(i0, samples.length - 1)], b = samples[Math.min(i0 + 1, samples.length - 1)];
    out[i] = Math.round(a + (b - a) * f);
  }
  return out;
}

// Cut near-silence at both ends, but keep at most keepMs of it.
export function trimSilence(samples, rate, threshold = 300, keepMs = 60) {
  let first = 0, last = samples.length - 1;
  while (first < last && Math.abs(samples[first]) < threshold) first++;
  while (last > first && Math.abs(samples[last]) < threshold) last--;
  const keep = Math.round(rate * keepMs / 1000);
  return samples.subarray(Math.max(0, first - keep), Math.min(samples.length, last + 1 + keep));
}

export function pcmBuffer(samples) {
  return Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
}

export function makeWav(samples, rate) {
  const pcm = pcmBuffer(samples);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
