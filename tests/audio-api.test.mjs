// Run: node tests/audio-api.test.mjs   (needs the assistant server on 8787 and the speech services)
import assert from 'node:assert/strict';
import { parseWav, resample } from '../lib/audio.mjs';
import { parseMultipart } from '../lib/multipart.mjs';

const base = 'http://127.0.0.1:8787/v1/audio';

async function speech(body) {
  const res = await fetch(base + '/speech', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { res, buf: Buffer.from(await res.arrayBuffer()) };
}

async function transcribe(wav, fields, filename = 'a.wav') {
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), filename);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const res = await fetch(base + '/transcriptions', { method: 'POST', body: form });
  return { res, text: await res.text() };
}

// --- multipart parser unit test (binary data with CRLF and dashes inside) ---
const body = Buffer.concat([
  Buffer.from('--XX\r\nContent-Disposition: form-data; name="model"\r\n\r\nwhisper-1\r\n--XX\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\nContent-Type: audio/wav\r\n\r\n'),
  Buffer.from([0, 13, 10, 255, 45, 45]), Buffer.from('\r\n--XX--\r\n'),
]);
const mp = parseMultipart(body, 'multipart/form-data; boundary=XX');
assert.equal(mp.fields.model, 'whisper-1');
assert.deepEqual([...mp.files.file.data], [0, 13, 10, 255, 45, 45]);
console.log('ok multipart parser');

const tone = new Int16Array(8000).map((_, i) => Math.round(8000 * Math.sin(i / 10)));
assert.equal(resample(tone, 8000, 16000).length, 16000);
console.log('ok resample');

// --- speech ---
let { res, buf } = await speech({ model: 'tts-1', input: 'Hello from the home assistant', voice: 'alloy' });
assert.equal(res.status, 200);
assert.equal(res.headers.get('content-type'), 'audio/wav');
let w = parseWav(buf);
assert.ok(w.samples.length / w.rate > 1);
const enWav = buf;
console.log(`ok speech english (${w.rate} Hz, ${(w.samples.length / w.rate).toFixed(2)} s)`);

({ res, buf } = await speech({ model: 'tts-1', input: 'أهلا، إزيك النهارده؟', voice: 'alloy' }));
assert.equal(res.status, 200);
w = parseWav(buf);
assert.equal(w.rate, 22050);   // private mode: Piper Kareem
const arWav = buf;
console.log('ok speech arabic 22050 Hz (private mode)');

({ res, buf } = await speech({ input: 'Hello', response_format: 'pcm' }));
assert.equal(res.headers.get('content-type'), 'audio/pcm');
assert.ok(buf.length > 1000 && buf.toString('latin1', 0, 4) !== 'RIFF');
({ res, buf } = await speech({ input: 'Hello', response_format: 'mp3', voice: 'en_GB-alan-medium' }));
assert.equal(res.headers.get('content-type'), 'audio/wav');
assert.equal(buf.toString('latin1', 0, 4), 'RIFF');
({ res } = await speech({ input: '' }));
assert.equal(res.status, 400);
console.log('ok speech pcm / mp3 gives wav / empty input');

const v = await (await fetch(base + '/voices')).json();
assert.ok(v.voices.includes('en_US-lessac-medium'));
console.log('ok voices');

// --- transcription ---
let t = await transcribe(enWav, { model: 'whisper-1', language: 'en' });
assert.equal(t.res.status, 200);
let text = JSON.parse(t.text).text.toLowerCase();
console.log('  english text:', text);
assert.ok(text.includes('hello') && text.includes('home') && text.includes('assistant'), text);
console.log('ok transcription english');

t = await transcribe(enWav, { model: 'whisper-1', response_format: 'text' });
assert.ok(t.res.headers.get('content-type').startsWith('text/plain'));
assert.ok(t.text.toLowerCase().includes('hello'), t.text);
console.log('ok transcription response_format=text');

t = await transcribe(arWav, { model: 'whisper-1', language: 'ar' });
assert.equal(t.res.status, 200);
text = JSON.parse(t.text).text;
console.log('  arabic text:', text);
assert.ok(/[؀-ۿ]/.test(text) && text.length > 3, text);
console.log('ok transcription arabic');

// stereo 44.1 kHz input is mixed down and resampled
const mono = parseWav(enWav);
const up = resample(mono.samples, mono.rate, 44100);
const st = Buffer.alloc(44 + up.length * 4);
st.write('RIFF', 0); st.writeUInt32LE(st.length - 8, 4); st.write('WAVEfmt ', 8); st.writeUInt32LE(16, 16);
st.writeUInt16LE(1, 20); st.writeUInt16LE(2, 22); st.writeUInt32LE(44100, 24); st.writeUInt32LE(44100 * 4, 28);
st.writeUInt16LE(4, 32); st.writeUInt16LE(16, 34); st.write('data', 36); st.writeUInt32LE(up.length * 4, 40);
up.forEach((s, i) => { st.writeInt16LE(s, 44 + i * 4); st.writeInt16LE(s, 46 + i * 4); });
t = await transcribe(st, { model: 'whisper-1', language: 'en' });
assert.ok(JSON.parse(t.text).text.toLowerCase().includes('assistant'), t.text);
console.log('ok transcription stereo 44.1 kHz');

// non-WAV gives 415
t = await transcribe(Buffer.from('ID3 this is not a wav file, it only pretends to be mp3. '.repeat(5)), { model: 'whisper-1' }, 'a.mp3');
assert.equal(t.res.status, 415);
assert.ok(JSON.parse(t.text).error.message.includes('WAV'));
console.log('ok non-WAV gives 415');

console.log('ALL PASSED');
