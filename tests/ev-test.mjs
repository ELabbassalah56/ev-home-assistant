// End-to-end test of "Hey EV" and the speed changes, against the RUNNING assistant (http://127.0.0.1:8787).
// Run:  node tests/ev-test.mjs        Result: data/ev-test-results.md
// It speaks test sentences with the assistant's own voice, then sends that audio to the "Hey EV" check,
// like the page does. It also measures the speed of chat and voice.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWav, resample, pcmBuffer } from '../lib/audio.mjs';
import { matchWake } from '../lib/wake.mjs';

const base = 'http://127.0.0.1:8787';
const dir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = [];
const say = (...a) => { console.log(...a); out.push(a.join(' ')); };
const post = (p, body, type = 'application/json') => fetch(base + p, { method: 'POST', headers: { 'content-type': type }, body: type === 'application/json' ? JSON.stringify(body) : body });
const secs = t0 => ((performance.now() - t0) / 1000).toFixed(2);

// 1. Unit test of the wake phrase rules (no audio).
const yes = ['Hey EV', 'Hey, EV, turn on the light.', 'هاي إيفي', 'هاي إيفي، نور المكتب', 'يا إيفي شغل المروحة', 'Hi Evie, how are you?',
  'Hey, Evie!', 'AEV, what time is it?', 'هاي إيهي، turn on the light.', 'أيه إيهي'];   // real Whisper outputs, 30 Nov
const no = ['every day is good', 'إيه في إيه', 'Eventually it works', 'TV is on', 'Heavy rain', 'هاي يا باشا', 'ايفون جديد',
  'أيه إيه؟', 'إيه إيه إيه؟', 'هي فيه نور المكتب', 'Every day I go to work.'];
let unitBad = 0;
for (const t of yes) if (!matchWake(t)) { unitBad++; say(`UNIT FAIL (should wake): ${t}`); }
for (const t of no) if (matchWake(t)) { unitBad++; say(`UNIT FAIL (should NOT wake): ${t}`); }
say(`## 1. Wake rules: ${unitBad ? `${unitBad} failed` : `all ${yes.length + no.length} passed`}`);

// 2. Is the server up?
const st = await (await fetch(base + '/api/status')).json().catch(() => null);
if (!st) { say('Server is not running on 127.0.0.1:8787. Start the assistant first.'); await save(); process.exit(1); }
say(`## 2. Status: model ${st.llm?.modelReady ? 'ready' : 'NOT ready'}, ears ${st.stt ? 'ok' : 'DOWN'}, voice ${st.tts ? 'ok' : 'DOWN'}`);

// 3. Voice speed: the same short phrase twice (2nd time comes from memory).
for (const n of [1, 2]) {
  const t0 = performance.now();
  const r = await post('/api/tts', { text: 'تمام', voice: 'clear', mode: 'private' });
  await r.arrayBuffer();
  say(`- TTS "تمام" try ${n}: ${secs(t0)} s (status ${r.status})`);
}

// 4. "Hey EV" with real audio: the assistant speaks each sentence, then the wake check hears it.
say('## 4. Hey EV with real audio (assistant voice -> local Whisper -> wake rule)');
say('| Sentence | Lang | Whisper heard | Woke? | Expected | Time |');
say('| --- | --- | --- | --- | --- | --- |');
const cases = [
  ['هاي إيفي', 'ar', true], ['هاي إيفي، نور المكتب لو سمحت', 'ar', true], ['يا إيفي، الساعة كام؟', 'ar', true],
  ['Hey EV', 'en', true], ['Hey EV, what time is it?', 'en', true], ['Hey EV, turn on the light', 'ar', true],
  ['إيه في إيه النهارده؟', 'ar', false], ['Every day I go to work.', 'en', false], ['التلفزيون شغال', 'ar', false],
];
let audioOk = 0;
for (const [text, lang, expect] of cases) {
  const tts = await post('/api/tts', { text, voice: 'clear', mode: 'private' });
  const wav = parseWav(Buffer.from(await tts.arrayBuffer()));
  const pcm = pcmBuffer(resample(wav.samples, wav.rate, 16000));
  const t0 = performance.now();
  const w = await (await post(`/api/stt?wake=1&lang=${lang}`, pcm, 'application/octet-stream')).json();
  // The server sends the heard text only on a wake. For a miss, ask normal hearing what it heard (for this report only).
  let heard = w.heard;
  if (!w.wake) heard = (await (await post(`/api/stt?lang=${lang}&mode=private&mic=ev-test`, pcm, 'application/octet-stream')).json()).text;
  const ok = w.wake === expect;
  if (ok) audioOk++;
  say(`| ${text} | ${lang} | ${heard || ''} | ${w.wake ? 'yes' : 'no'}${w.rest ? ` (rest: ${w.rest})` : ''} | ${expect ? 'yes' : 'no'} ${ok ? 'OK' : 'FAIL'} | ${secs(t0)} s |`);
}
say(`Result: ${audioOk} of ${cases.length} as expected.`);

// 5. Brain speed: time to first word and total, local model (Private mode).
say('## 5. Answer speed (Private mode, local model)');
for (const q of ['قول لي نكتة قصيرة', 'What is the capital of France? One sentence.']) {
  const t0 = performance.now();
  const r = await post('/api/chat', { messages: [{ role: 'user', content: q }], stream: true, mode: 'private', spoken: true });
  const reader = r.body.getReader();
  let first = null, text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (first === null) first = secs(t0);
    text += new TextDecoder().decode(value);
  }
  const last = JSON.parse(text.trim().split('\n').pop());
  say(`- "${q}": first word ${first} s, full answer ${secs(t0)} s, route ${last.route}: ${String(last.reply || last.error).slice(0, 80).replace(/\n/g, ' ')}`);
}

await save();
async function save() {
  const file = path.join(dir, 'data', 'ev-test-results.md');
  await fs.writeFile(file, `# EV test ${new Date().toISOString()}\n\n${out.join('\n')}\n`);
  console.log(`\nSaved: ${file}`);
}
