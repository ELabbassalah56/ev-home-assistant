// Run: node tests/mixed-tts.test.mjs   (needs the assistant server on 8787 and the speech services)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitRuns } from '../lib/mixed.mjs';
import { parseWav } from '../lib/audio.mjs';

const base = 'http://127.0.0.1:8787';   // no mode sent = private: Piper only, 22050 Hz, no cloud call
const samples = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'samples');
const compact = runs => runs.map(r => `${r.script}:${r.text}`);

// --- splitter (no server needed) ---
let r = splitRuns('بص يا سيدي، هنعمل الـ meeting بكره الساعة عشرة على Zoom.');
assert.deepEqual(compact(r), ['ar:بص يا سيدي، هنعمل', 'lat:el meeting', 'ar:بكره الساعة عشرة على', 'lat:Zoom.']);
r = splitRuns('الـ deadline بتاع الـ project يوم الخميس.');
assert.deepEqual(compact(r), ['lat:el deadline', 'ar:بتاع', 'lat:el project', 'ar:يوم الخميس.']);
assert.equal(splitRuns('Hello, how are you?').length, 1);
assert.equal(splitRuns('مرحبا كيف حالك؟').length, 1);
assert.equal(splitRuns('12:30').length, 1);
r = splitRuns('هنقابل X بكره الصبح'); // a lone letter merges into the Arabic run
assert.equal(r.length, 1);
r = splitRuns('"Hello" ثم مرحبا');
assert.deepEqual(compact(r), ['lat:"Hello"', 'ar:ثم مرحبا']);
console.log('ok splitter');

// --- speech ---
async function tts(text, voice) {
  const t0 = Date.now();
  const res = await fetch(base + '/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, voice }) });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  const w = parseWav(buf);
  assert.equal(buf.readUInt32LE(4), buf.length - 8, 'RIFF size');
  assert.equal(buf.readUInt32LE(40), buf.length - 44, 'data size');
  return { buf, rate: w.rate, secs: w.samples.length / w.rate, ms: Date.now() - t0 };
}

fs.mkdirSync(samples, { recursive: true });
const m1 = await tts('بص يا سيدي، هنعمل الـ meeting بكره الساعة عشرة على Zoom.');
assert.equal(m1.rate, 22050); assert.ok(m1.secs > 2, `duration ${m1.secs}`);
fs.writeFileSync(path.join(samples, 'mixed-1.wav'), m1.buf);
console.log(`ok mixed-1 ${m1.secs.toFixed(2)} s, ${m1.ms} ms`);

const m2 = await tts('الـ deadline بتاع الـ project يوم الخميس.');
assert.equal(m2.rate, 22050); assert.ok(m2.secs > 1.5 && m2.secs < 6, `duration ${m2.secs}`);
fs.writeFileSync(path.join(samples, 'mixed-2.wav'), m2.buf);
console.log(`ok mixed-2 ${m2.secs.toFixed(2)} s, ${m2.ms} ms`);

const en = await tts('Hello, this is a plain English sentence.', 'en_US-ryan-high');
assert.equal(en.rate, 22050); assert.ok(en.secs > 1);
console.log(`ok english ${en.secs.toFixed(2)} s, ${en.ms} ms`);

const ar = await tts('أهلا، إزيك النهارده؟');
assert.equal(ar.rate, 22050); assert.ok(ar.secs > 0.5);
console.log(`ok arabic ${ar.secs.toFixed(2)} s, ${ar.ms} ms`);

// Arabic voice chosen, English text: must still use an English voice.
const en2 = await tts('Good morning.', 'ar_JO-kareem-medium');
assert.equal(en2.rate, 22050);
console.log('ok english with arabic voice selected');
console.log('ALL PASSED');
