// Run: node tests/memory.test.mjs   (no server, no model, no network: the model call is replaced by a fake)
// Checks: "remember" and "forget" need approval; Private mode sees all facts; Cloud mode sees only "Cloud OK" facts.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Memory } from '../lib/memory.mjs';
import { Assistant } from '../lib/assistant.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ev-memory-'));
const memory = new Memory(path.join(dir, 'memory.json'));
const cfg = { privateNames: [], notesFile: path.join(dir, 'notes.md'), cloudLlm: {}, search: {} };
const a = new Assistant({ cfg, baseDir: dir, brain: null, gate: null, learned: null, memory });

// 1. "Remember that ..." makes an approval card. Nothing is saved before approval.
let r = await a.route([{ role: 'user', content: 'Remember that my son Sam likes football' }], null, {});
assert.equal(r.route, 'approval');
assert.equal(r.action.type, 'memory');
assert.equal(r.action.detail, 'my son Sam likes football');
assert.equal((await memory.list()).length, 0);
r = await a.decide(r.action.id, true, {});
assert.equal(r.route, 'action');
assert.equal((await memory.list()).length, 1);
console.log('ok 1 remember needs approval, then saves');

// 2. Arabic form. Reject = nothing saved.
r = await a.route([{ role: 'user', content: 'افتكر إن عيد ميلاد مراتي يوم 9 يونيو' }], null, {});
assert.equal(r.action.type, 'memory');
await a.decide(r.action.id, false, {});
assert.equal((await memory.list()).length, 1);
r = await a.route([{ role: 'user', content: 'افتكر إن عيد ميلاد مراتي يوم 9 يونيو' }], null, {});
await a.decide(r.action.id, true, {});
assert.equal((await memory.list()).length, 2);
console.log('ok 2 Arabic remember, reject saves nothing');

// 3. Private sees all facts, Cloud sees only "Cloud OK" facts.
const facts = await memory.list();
await memory.update(facts[0].id, { cloud: true });
const seen = {};
a.chat = async (msgs, onDelta, ctx) => { seen[ctx.cloud ? 'cloud' : 'private'] = msgs[0].content; return { text: 'ok', by: 'test' }; };
await a.writeAnswer({ msgs: [], text: 'hi', prefix: '', hits: [], onDelta: null, ctx: { cloud: false } });
await a.writeAnswer({ msgs: [], text: 'hi', prefix: '', hits: [], onDelta: null, ctx: { cloud: true } });
assert.match(seen.private, /Sam likes football/);
assert.match(seen.private, /9 يونيو/);
assert.match(seen.cloud, /Sam likes football/);
assert.doesNotMatch(seen.cloud, /9 يونيو/, 'a private fact went to the cloud prompt');
await memory.update(facts[0].id, { cloud: false });
await a.writeAnswer({ msgs: [], text: 'hi', prefix: '', hits: [], onDelta: null, ctx: { cloud: true } });
assert.doesNotMatch(seen.cloud, /WHAT YOU KNOW/, 'cloud prompt has facts but none is Cloud OK');
console.log('ok 3 private = all facts, cloud = only Cloud OK facts');

// 4. "Forget ..." finds the fact and needs approval.
r = await a.route([{ role: 'user', content: 'forget that Sam likes football' }], null, {});
assert.equal(r.action.type, 'forget');
await a.decide(r.action.id, true, {});
assert.equal((await memory.list()).length, 1);
r = await a.route([{ role: 'user', content: 'forget the car color' }], null, {});
assert.equal(r.route, 'none');
console.log('ok 4 forget needs approval; unknown fact is not deleted');

// 5. "note ..." still goes to notes, not memory. The file survives a new Memory object (restart).
r = await a.route([{ role: 'user', content: 'note the key is in the drawer' }], null, {});
assert.equal(r.action.type, 'note');
assert.equal((await new Memory(path.join(dir, 'memory.json')).list()).length, 1);
console.log('ok 5 notes unchanged; memory file survives a restart');

// 6. "forget it" alone is normal chat (no card). The model is told it cannot save facts by itself.
a.answerLocal = async () => ({ reply: 'chat', route: 'local' });
r = await a.route([{ role: 'user', content: 'forget it' }], null, {});
assert.equal(r.reply, 'chat');
await a.writeAnswer({ msgs: [], text: 'hi', prefix: '', hits: [], onDelta: null, ctx: { cloud: true } });
assert.match(seen.cloud, /cannot save or delete facts/);
console.log('ok 6 "forget it" is chat; model knows it cannot save facts');

// 7. An answer that used facts is marked, so it is not saved as a learned answer.
const ctx7 = { cloud: false };
await a.writeAnswer({ msgs: [], text: 'hi', prefix: '', hits: [], onDelta: null, ctx: ctx7 });
assert.equal(ctx7.usedMemory, true);
console.log('ok 7 answers with facts are marked usedMemory');

// 8. The local model gets only the newest facts that fit (short context).
const big = new Memory(path.join(dir, 'big.json'));
for (let i = 0; i < 40; i++) await big.add(`fact number ${i} ${'x'.repeat(80)}`);
const block = await big.promptBlock(false);
assert.ok(block.length < 2500, `local block too long: ${block.length}`);
assert.match(block, /fact number 39 /);
assert.doesNotMatch(block, /fact number 0 /);
console.log('ok 8 local block is capped, newest facts kept');

await fs.rm(dir, { recursive: true, force: true });
console.log('all memory tests passed');
