// Guess the kind of speaker (man, woman, child) from the voice pitch. Runs locally, nothing is stored.
// It is only a guess: typical pitch is about 85-155 Hz for men, 165-255 Hz for women, 250-400 Hz for children,
// and the ranges overlap. The answer grammar uses it; when it is not sure, the answer stays neutral.

// pcm: Buffer with 16-bit mono samples at `rate`. Returns the median pitch in Hz, or 0 if no clear voice.
export function medianPitch(pcm, rate = 16000) {
  const s = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  const frame = Math.floor(rate * 0.04), hop = Math.floor(rate * 0.02);
  const minLag = Math.floor(rate / 450), maxLag = Math.floor(rate / 70);
  const pitches = [];
  for (let start = 0; start + frame + maxLag < s.length; start += hop) {
    let energy = 0;
    for (let i = 0; i < frame; i++) energy += s[start + i] * s[start + i];
    if (energy / frame < 300 * 300) continue;                 // too quiet: no voice in this frame
    let best = 0, bestLag = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let sum = 0, e2 = 0;
      for (let i = 0; i < frame; i++) { sum += s[start + i] * s[start + i + lag]; e2 += s[start + i + lag] ** 2; }
      const r = sum / Math.sqrt(energy * e2 + 1);
      if (r > best) { best = r; bestLag = lag; }
    }
    if (best > 0.6) pitches.push(rate / bestLag);              // a clear, voiced frame
  }
  if (pitches.length < 5) return 0;
  pitches.sort((a, b) => a - b);
  return pitches[Math.floor(pitches.length / 2)];
}

// Returns { kind: 'man' | 'woman' | 'child' | 'unknown', hz }.
export function guessSpeaker(pcm, rate = 16000) {
  const hz = Math.round(medianPitch(pcm, rate));
  let kind = 'unknown';
  if (hz >= 70 && hz < 150) kind = 'man';
  else if (hz >= 175 && hz < 245) kind = 'woman';
  else if (hz >= 275 && hz < 450) kind = 'child';
  return { kind, hz };   // between the ranges: 'unknown', so the answer stays neutral
}
