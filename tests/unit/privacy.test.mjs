// Privacy suite (Rafiq 1.1 Trust). Run: node --test tests/unit/
// Offline: no server, no Ollama, no cloud. A fake local model answers on 127.0.0.1, a fake gate records every
// outbound call, and fetch to any other host fails the test. Uses a temporary folder, never the live data/.
//
// The rule under test: in Private mode NOTHING leaves the computer unless the owner clicked Approve on a card.
// In Cloud mode brain notes and non-"Cloud OK" memory facts still never leave.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Assistant, SENDS_OUT } from '../../lib/assistant.mjs';
import { Memory } from '../../lib/memory.mjs';
import { ModeSwitch } from '../../lib/mode.mjs';
import { sameOrigin } from '../../lib/guard.mjs';

const BRAIN_SECRET = 'BRAIN-SECRET-7731 the employer contract note';
const MEMORY_SECRET = 'MEMORY-SECRET Sam has a doctor visit on Monday';
const MEMORY_CLOUD_OK = 'Sam likes football';

let ollama, ollamaUrl, dir;
const realFetch = globalThis.fetch;
const outside = [];   // every fetch to a host that is not this computer

before(async () => {
  // Fake Ollama: answers every chat with "LOCAL ANSWER" (stream and non-stream).
  ollama = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      const j = body ? JSON.parse(body) : {};
      if (j.stream) {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        res.write(JSON.stringify({ message: { content: 'LOCAL ' } }) + '\n');
        res.end(JSON.stringify({ message: { content: 'ANSWER' }, done: true }) + '\n');
      } else if (req.url === '/api/chat') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: { content: 'LOCAL ANSWER' } }));
      } else {
        res.writeHead(404); res.end();
      }
    });
  });
  await new Promise(r => ollama.listen(0, '127.0.0.1', r));
  ollamaUrl = `http://127.0.0.1:${ollama.address().port}`;
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rafiq-privacy-'));
  globalThis.fetch = (url, opts) => {
    const host = new URL(String(url)).hostname;
    if (host !== '127.0.0.1' && host !== 'localhost') {
      outside.push(String(url));
      return Promise.reject(new Error(`test blocked a call to ${host}`));
    }
    return realFetch(url, opts);
  };
});

after(async () => {
  globalThis.fetch = realFetch;
  ollama.close();
  await fs.rm(dir, { recursive: true, force: true });
});

// A gate that records every call. Every Gate method sends data out of the house (or writes the audit).
function fakeGate() {
  const calls = [];
  const gate = {
    calls,
    cloudChatStream: async (messages, onDelta) => { calls.push({ fn: 'cloudChatStream', messages }); onDelta?.('CLOUD ANSWER'); return 'CLOUD ANSWER'; },
    groqSearch: async (query) => { calls.push({ fn: 'groqSearch', query }); return { answer: 'A web answer that is long enough to look real for the test.', sources: [] }; },
    webSearch: async (query) => { calls.push({ fn: 'webSearch', query }); return []; },
    cloudAsk: async (text) => { calls.push({ fn: 'cloudAsk', text }); return 'CLOUD'; },
  };
  return gate;
}

function fakeBrain(hit) {
  return { docs: [], ensure: async () => {}, search: t => (hit && /thread|contract/i.test(t) ? [{ id: 'b1', title: 'Contract note', excerpt: BRAIN_SECRET }] : []) };
}
const noLearned = { docs: [], ensure: async () => {}, search: () => [] };

async function make({ brainHit = false, facts = false, memoryFacts = true } = {}) {
  const base = await fs.mkdtemp(path.join(dir, 'a-'));
  const memory = new Memory(path.join(base, 'memory.json'));
  if (memoryFacts) {
    await memory.add(MEMORY_SECRET, false);
    await memory.add(MEMORY_CLOUD_OK, true);
  }
  const cfg = {
    ollama: { url: ollamaUrl, model: 'fake-local', keepAlive: '1m' },
    cloudLlm: { enabled: true, provider: 'groq', model: 'fake-cloud' },
    search: { provider: 'groq' },
    privateNames: ['Sam'],
    notesFile: 'notes.md',
    facts: facts ? { enabled: true, kiwix: { url: ollamaUrl, timeoutMs: 1000 } } : { enabled: false },
  };
  const gate = fakeGate();
  const a = new Assistant({ cfg, baseDir: base, brain: fakeBrain(brainHit), gate, learned: noLearned, memory });
  return { a, gate };
}
const ask = (a, text, mode = 'private', more = []) => a.handle([...more, { role: 'user', content: text }], null, { mode });
const allSent = gate => JSON.stringify(gate.calls);

test('Private: English and Arabic chat stay on this computer', async () => {
  const { a, gate } = await make();
  for (const q of ['What is a CPU?', 'اشرح لي ايه هو الباينزيان', 'Tell me a joke']) {
    const r = await ask(a, q);
    assert.equal(r.by, 'local', q);
  }
  assert.deepEqual(gate.calls, []);
  assert.deepEqual(outside, []);
});

test('Private: any mode text except exactly "cloud" is private', async () => {
  const { a, gate } = await make();
  for (const mode of [undefined, '', 'Cloud', 'CLOUD', 'cloud ', 'private', 1, true]) await ask(a, 'What is RAM?', mode);
  assert.deepEqual(gate.calls, []);
});

test('Private: a fact question with no offline source says "not sure" and sends nothing', async () => {
  const { a, gate } = await make({ facts: true, memoryFacts: false });
  const r = await ask(a, 'What is the capital of Australia?');
  assert.deepEqual(gate.calls, []);
  assert.equal(r.unsure, true);
  assert.ok(r.offer, 'no search button');
  assert.equal(r.offer.optional, true, 'the search offer must be an optional button (a spoken yes does not start it)');
  assert.equal((await ask(a, 'yes', 'private', [{ role: 'user', content: 'What is the capital of Australia?' }, { role: 'assistant', content: r.reply }])).route === 'search', false);
  assert.deepEqual(gate.calls, []);
  assert.deepEqual(outside, []);
});

test('Private: a web search needs a CLICK; typed or spoken "yes" is not enough', async () => {
  const { a, gate } = await make();
  const card = await ask(a, 'search the web for the best laptop stand');
  assert.equal(card.route, 'approval');
  assert.ok(SENDS_OUT.has(card.action.type));
  for (const yes of ['yes', 'ok', 'اه', 'تمام', 'موافق']) {
    const r = await ask(a, yes);
    assert.notEqual(r.route, 'search', `"${yes}" started the search`);
  }
  assert.deepEqual(gate.calls, [], 'a spoken yes sent the query out');
  // The click (POST /api/approve) is the owner's approval: only the query leaves.
  const r = await a.decide(card.action.id, true, { cloud: false });
  assert.equal(r.route, 'search');
  assert.equal(gate.calls.length, 1);
  assert.equal(gate.calls[0].fn, 'groqSearch');
});

test('Approval: a rejected, used or old card does nothing', async () => {
  const { a, gate } = await make();
  const c1 = await ask(a, 'search the web for weather in Cairo');
  await a.decide(c1.action.id, false);
  assert.equal((await a.decide(c1.action.id, true)).route, 'none', 'a rejected card was approved later');
  const c2 = await ask(a, 'search the web for weather in Alexandria');
  a.pending.get(c2.action.id).created -= 11 * 60_000;   // 11 minutes old
  assert.equal((await a.decide(c2.action.id, true)).route, 'none', 'an old card still worked');
  assert.equal((await a.decide('made-up-id', true)).route, 'none');
  assert.deepEqual(gate.calls, []);
});

test('Private: names are redacted in a search query', async () => {
  const { a, gate } = await make();
  const card = await ask(a, 'search the web for Sam football club');
  assert.ok(!/\bSam\b/.test(card.action.detail), card.action.detail);
  await a.decide(card.action.id, true);
  assert.ok(!/\bSam\b/.test(allSent(gate)));
});

test('Cloud: brain notes never leave this computer', async () => {
  const { a, gate } = await make({ brainHit: true });
  const r = await ask(a, 'What does my thread note say?', 'cloud');
  assert.equal(r.by, 'local');
  assert.ok(!allSent(gate).includes('BRAIN-SECRET'), 'brain text was sent to the cloud');
});

test('Cloud: a brain answer from an earlier turn is not sent as chat history', async () => {
  const { a, gate } = await make({ brainHit: true });
  const first = await ask(a, 'What does my thread note say?', 'cloud');
  assert.equal(first.by, 'local');
  // The model may repeat the note in its answer. Here the fake answer is fixed, so put brain text in it.
  a.localOnly.add(first.reply);
  const r = await ask(a, 'Tell me a fun fact about the sea and the fish that live there', 'cloud', [
    { role: 'user', content: 'What does my thread note say?' }, { role: 'assistant', content: first.reply }]);
  assert.equal(r.by, 'groq');
  const sent = gate.calls.find(c => c.fn === 'cloudChatStream');
  assert.ok(!sent.messages.some(m => m.role === 'assistant' && m.content === first.reply), 'the brain answer went to the cloud');
});

test('Cloud: personal words switch to Private and stay local', async () => {
  const { a, gate } = await make();
  for (const q of ['how much is my salary this month', 'كلمة السر بتاعة الواي فاي', 'private: what is a GPU']) {
    const r = await ask(a, q, 'cloud');
    assert.equal(r.by, 'local', q);
  }
  assert.deepEqual(gate.calls, []);
});

test('Cloud: only "Cloud OK" memory facts go with the question', async () => {
  const { a, gate } = await make();
  const r = await ask(a, 'What sport could we watch together tonight?', 'cloud');
  assert.equal(r.by, 'groq', 'sanity: Cloud mode uses the cloud model');
  const sent = allSent(gate);
  assert.ok(sent.includes(MEMORY_CLOUD_OK), 'the Cloud OK fact was not sent');
  assert.ok(!sent.includes('MEMORY-SECRET'), 'a private memory fact was sent');
});

test('Mode switch: starts Private, "cloud" requests need the switch, 30 min idle goes back', () => {
  let t = 0;
  const m = new ModeSwitch({ now: () => t, log: () => {} });
  assert.equal(m.on(), false);
  assert.equal(m.allows('cloud'), false, 'cloud allowed while the switch is Private');
  m.set('cloud');
  assert.equal(m.allows('private'), false);
  assert.equal(m.allows('Cloud'), false);
  assert.equal(m.allows('cloud'), true);
  t += 29 * 60_000;
  assert.equal(m.allows('cloud'), true, 'use keeps it on');
  t += 31 * 60_000;
  assert.equal(m.allows('cloud'), false, 'did not go back to Private after 30 min');
  assert.equal(m.mode, 'private');
  m.set('anything');
  assert.equal(m.mode, 'private');
});

test('Origin guard: other web sites may not POST', () => {
  assert.equal(sameOrigin({ host: '127.0.0.1:8787' }), true, 'no Origin (curl, tests) is allowed');
  assert.equal(sameOrigin({ host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787' }), true);
  assert.equal(sameOrigin({ host: '192.168.1.5:8788', origin: 'http://192.168.1.5:8788' }), true, 'the Pi screen');
  assert.equal(sameOrigin({ host: '127.0.0.1:8787', origin: 'http://evil.example' }), false);
  assert.equal(sameOrigin({ host: '127.0.0.1:8787', origin: 'null' }), false);
  assert.equal(sameOrigin({ host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787.evil.example' }), false);
});

test('Nothing in this suite reached the internet', () => {
  assert.deepEqual(outside, []);
});
