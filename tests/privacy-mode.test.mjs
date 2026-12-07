// Run: node tests/privacy-mode.test.mjs   (needs the assistant server on 8787, Ollama and Whisper)
// Privacy bug 2026-12-05: a page that showed Private sent "cloud" requests, and the server used Groq.
// Now the server's own switch decides: a request that asks for "cloud" while the switch is Private stays local.
// This test makes NO cloud call.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = 'http://127.0.0.1:8787';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const auditFile = path.join(root, 'data', 'audit.jsonl');
const cloudLines = () => { try { return fs.readFileSync(auditFile, 'utf8').split('\n').filter(l => /"tier":"(llm|stt|tts)-cloud"|"tier":"public"/.test(l)).length; } catch { return 0; } };
const post = (url, body, headers = {}) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

let r = await (await post('/api/mode', { mode: 'private' })).json();
assert.equal(r.mode, 'private');
assert.equal((await (await fetch(base + '/api/mode')).json()).mode, 'private');
console.log('ok switch is Private');

const before = cloudLines();
// A page (or a second window) that asks for cloud while the switch is Private.
r = await (await post('/api/chat', { messages: [{ role: 'user', content: 'What is a CPU?' }], mode: 'cloud' })).json();
assert.equal(r.by, 'local', 'chat used the cloud while the switch was Private');
r = await (await post('/api/chat', { messages: [{ role: 'user', content: 'اشرح لي ايه هو الباينزيان' }], mode: 'cloud' })).json();
assert.equal(r.by, 'local', 'Arabic chat used the cloud while the switch was Private');
const tone = Buffer.alloc(32000 * 2);
for (let i = 0; i < tone.length / 2; i++) tone.writeInt16LE(Math.round(6000 * Math.sin(i / 8) * (i % 3200 < 1600 ? 1 : 0.2)), i * 2);
const s = await (await fetch(`${base}/api/stt?lang=ar&mode=cloud`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: tone })).json();
assert.notEqual(s.by, 'scribe', 'hearing used the cloud while the switch was Private');
const t = await post('/api/tts', { text: 'Hi.', mode: 'cloud' });
assert.equal(t.status, 200);
await t.arrayBuffer();
const c = await (await fetch(`${base}/api/credit?mode=cloud`)).json();
assert.equal(c.available, false);
assert.equal(cloudLines(), before, 'an audit line shows a cloud call while the switch was Private');
console.log('ok "cloud" requests stay local while the switch is Private (chat, Arabic chat, hearing, voice, credit)');

// Another web site may not turn the cloud on.
const bad = await post('/api/mode', { mode: 'cloud' }, { origin: 'http://evil.example' });
assert.equal(bad.status, 403);
assert.equal((await (await fetch(base + '/api/mode')).json()).mode, 'private');
console.log('ok another web site can not switch to Cloud');

// The switch itself works (no cloud call is made here).
assert.equal((await (await post('/api/mode', { mode: 'cloud' })).json()).mode, 'cloud');
assert.equal((await (await post('/api/mode', { mode: 'private' })).json()).mode, 'private');
console.log('ok switch goes to Cloud and back');
console.log('ALL PASSED');
