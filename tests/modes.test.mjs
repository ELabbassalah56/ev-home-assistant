// Run: node tests/modes.test.mjs   (needs the assistant server on 8787, Ollama, Piper and Whisper)
// Cloud use in this test: 2 Gemini answers, 1 ElevenLabs voice call (3 characters), 1 ElevenLabs credit check.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWav } from '../lib/audio.mjs';

const base = 'http://127.0.0.1:8787';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const auditFile = path.join(root, 'data', 'audit.jsonl');
const learnedDir = path.join(root, 'data', 'learned');

const auditCount = tier => {
  try { return fs.readFileSync(auditFile, 'utf8').split('\n').filter(l => l.includes(`"tier":"${tier}"`)).length; } catch { return 0; }
};
const learnedFiles = () => (fs.existsSync(learnedDir) ? fs.readdirSync(learnedDir).filter(f => f.endsWith('.md')) : []);
const post = async (url, body) => (await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const chat = async (text, extra = {}) => (await post('/api/chat', { messages: [{ role: 'user', content: text }], ...extra })).json();
const sleep = ms => new Promise(r => setTimeout(r, ms));

const filesBefore = new Set(learnedFiles());
let geminiCalls = 0;
try {
  // The server's own switch (Cloud button) must be on Cloud too, or no request may use the cloud.
  await post('/api/mode', { mode: 'private' });
  // (a) Private mode: local model, no cloud answer call. A missing mode is private too.
  let llm0 = auditCount('llm-cloud');
  let r = await chat('Say hello in three words.', { mode: 'private' });
  assert.equal(r.by, 'local');
  r = await chat('What is a good name for a cat?');
  assert.equal(r.by, 'local');
  assert.equal(auditCount('llm-cloud'), llm0, 'private mode made a cloud answer call');
  console.log('ok (a) private mode answers locally, no llm-cloud line');

  // (b) Personal message in Cloud mode: local answer and switchToPrivate.
  await post('/api/mode', { mode: 'cloud' });
  llm0 = auditCount('llm-cloud');
  for (const text of ['How can I ask my boss for a higher salary?', 'private: tell me a joke', 'مرتبي قليل أعمل إيه؟', 'Wie hoch ist mein Gehalt netto?']) {
    r = await chat(text, { mode: 'cloud' });
    assert.equal(r.switchToPrivate, true, `no switch for: ${text}`);
    assert.equal(r.by, 'local', `not local for: ${text}`);
  }
  r = await chat('Say hello in three words.', { mode: 'private' });
  assert.ok(!r.switchToPrivate);
  assert.equal(auditCount('llm-cloud'), llm0, 'a private message reached the cloud');
  console.log('ok (b) private data in cloud mode: switchToPrivate and local answer');

  await post('/api/mode', { mode: 'private' });
  // (c) Private speech is Piper (22050 Hz), with no ElevenLabs line. Private hearing: no Scribe line.
  const tts0 = auditCount('tts-cloud'), stt0 = auditCount('stt-cloud');
  for (const body of [{ text: 'Hello from the private mode.', mode: 'private' }, { text: 'Hello again.' }]) {
    const res = await post('/api/tts', body);
    assert.equal(res.status, 200);
    assert.equal(parseWav(Buffer.from(await res.arrayBuffer())).rate, 22050);
  }
  const tone = Buffer.alloc(32000 * 2);
  for (let i = 0; i < tone.length / 2; i++) tone.writeInt16LE(Math.round(6000 * Math.sin(i / 8)), i * 2);
  for (const q of ['?lang=en&mode=private', '?lang=en']) {
    const sres = await fetch(`${base}/api/stt${q}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: tone });
    assert.equal((await sres.json()).by, 'local');
  }
  assert.equal(auditCount('tts-cloud'), tts0, 'private mode made a cloud voice call');
  assert.equal(auditCount('stt-cloud'), stt0, 'private mode made a Scribe call');
  console.log('ok (c) private tts is Piper 22050 Hz, private stt is local, no cloud audit lines');

  // (d) Credit: not in private mode; in cloud mode a {used, limit, reset} object (no key in it).
  let c = await (await fetch(`${base}/api/credit`)).json();
  assert.equal(c.available, false);
  await post('/api/mode', { mode: 'cloud' });
  c = await (await fetch(`${base}/api/credit?mode=cloud`)).json();
  assert.equal(typeof c.available, 'boolean');
  if (c.available) {
    assert.ok(Number.isFinite(c.used) && Number.isFinite(c.limit) && c.limit > 0, 'used and limit are numbers');
    assert.ok(Number.isFinite(c.reset), 'reset is a unix time');
    assert.ok(!JSON.stringify(c).toLowerCase().includes('xi-api-key'));
    console.log(`ok (d) credit ${c.used} / ${c.limit}, resets ${c.resetDate}`);
  } else console.log(`ok (d) credit not available (${c.error || 'no key'})`);

  await post('/api/mode', { mode: 'cloud' });
  // Cloud voice: one very short call, 24000 Hz.
  const res = await post('/api/tts', { text: 'Hi.', mode: 'cloud' });
  assert.equal(res.status, 200);
  const rate = parseWav(Buffer.from(await res.arrayBuffer())).rate;
  assert.ok([24000, 22050].includes(rate));
  console.log(`ok cloud tts (${rate} Hz${rate === 22050 ? ', fell back to Piper' : ''})`);

  // (e) Learned cache. First question: Gemini answers and the answer is saved. A close variant: local, from the saved page.
  // (If you run this twice within 60 seconds, the first question may already hit the old index. Wait a minute.)
  llm0 = auditCount('llm-cloud');
  r = await chat('What is the capital of Australia and one fact about it?', { mode: 'cloud' });
  assert.notEqual(r.by, 'local', 'Gemini did not answer (service busy or down?); the local model answered instead');
  assert.notEqual(r.route, 'learned', 'already learned from an earlier run; wait 60 s and run again');
  geminiCalls = auditCount('llm-cloud') - llm0;
  assert.equal(geminiCalls, 1);
  for (let i = 0; i < 40 && learnedFiles().filter(f => !filesBefore.has(f)).length === 0; i++) await sleep(250);
  const added = learnedFiles().filter(f => !filesBefore.has(f));
  assert.equal(added.length, 1, 'no learned file was saved');
  const page = fs.readFileSync(path.join(learnedDir, added[0]), 'utf8');
  assert.match(page, /^# What is the capital of Australia/);
  assert.match(page, /^Source: Gemini \(.+\), \d{4}-\d\d-\d\dT/m);
  assert.match(page, /^Question: /m);
  assert.match(page, /Canberra/);
  await sleep(300);
  const llm1 = auditCount('llm-cloud');
  r = await chat('Tell me the capital of Australia', { mode: 'cloud' });
  assert.equal(r.route, 'learned');
  assert.equal(r.by, 'local');
  assert.match(r.reply, /Canberra/);
  assert.ok(r.sources?.[0]?.ref.startsWith('learned/'));
  assert.equal(auditCount('llm-cloud'), llm1, 'the saved answer was not used, Gemini was called again');
  const list = await (await fetch(`${base}/api/learned`)).json();
  assert.ok(list.pages.some(p => p.file === added[0] && p.title.includes('Australia')));
  console.log(`ok (e) learned cache: saved ${added[0]}, then answered locally with route=learned`);

  // Not saved: private, small talk, short answers, an unrelated question must not match the Australia page.
  r = await chat('What is the population of Australia?', { mode: 'private' });
  assert.notEqual(r.route, 'learned');
  console.log('ok unrelated question does not use the saved page');
  console.log('ALL PASSED');
} finally {
  await post('/api/mode', { mode: 'private' }).catch(() => {});
  // Remove only the learned files this run created.
  for (const f of learnedFiles()) if (!filesBefore.has(f)) fs.rmSync(path.join(learnedDir, f), { force: true });
}
