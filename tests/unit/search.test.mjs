// Web search upgrade (owner's choices 9 Dec): date in queries, spoken search answers, no repeats on follow-ups,
// speech cleanup, Cloud-only voice yes/no, and a server that never approves Private outbound cards by voice.
// Run: node --test tests/unit/   (offline: the gate is fake)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { today, datedQuery } from '../../lib/dates.mjs';
import { searchPrompt } from '../../lib/gate.mjs';
import { Assistant, previousAnswer } from '../../lib/assistant.mjs';

const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const page = new Function(`${read('../../public/bidi.js')}\n${read('../../public/voice-text.js')}\nreturn { cleanForSpeech, ApprovalWords };`)();
const D = today(new Date('2026-12-10T10:00:00Z'), 'Africa/Cairo');

test('today words in a search query become the date; news without a date gets it', () => {
  assert.equal(D.ar, '10 ديسمبر 2026');
  assert.equal(datedQuery('إيه اللي بيحصل في مصر النهارده؟', { news: true, date: D }), 'إيه اللي بيحصل في مصر 10 ديسمبر 2026؟');
  assert.equal(datedQuery('آخر أخبار مصر اليوم', { news: true, date: D }), 'آخر أخبار مصر 10 ديسمبر 2026');
  assert.equal(datedQuery('آخر أخبار مصر', { news: true, date: D }), 'آخر أخبار مصر 10 ديسمبر 2026');
  assert.equal(datedQuery("what's going on in Egypt today", { news: true, date: D }), "what's going on in Egypt 10 December 2026");
  assert.equal(datedQuery('عاصمة مصر', { news: false, date: D }), 'عاصمة مصر');
  assert.equal(datedQuery('أخبار مصر 9 ديسمبر 2026', { news: true, date: D }), 'أخبار مصر 9 ديسمبر 2026');
});

test('the search prompt has the date, the spoken style, and the previous answer for follow-ups', () => {
  const p = searchPrompt(true, D, 'OLD NEWS');
  for (const part of ['10 December 2026', '40 to 70 words', 'last 48 hours', 'date of each event', 'student applicants', 'no links', 'OLD NEWS', 'Do not repeat'])
    assert.ok(p.includes(part), part);
  assert.ok(!searchPrompt(true, D).includes('Do not repeat'));
  const history = [
    { role: 'user', content: 'إيه اللي بيحصل في مصر النهارده؟' },
    { role: 'assistant', content: 'الحكومة وافقت على مشروع علم الروم.' },
    { role: 'user', content: 'هل دي كل الأخبار؟' },
  ];
  assert.equal(previousAnswer(history, 'هل دي كل الأخبار؟', 'search'), 'الحكومة وافقت على مشروع علم الروم.');
  assert.equal(previousAnswer(history.slice(0, 1), 'إيه اللي بيحصل في مصر النهارده؟', 'search'), '');
  // An answer from brain notes, memory or the local model never goes out as "already heard".
  for (const route of ['brain', 'local', 'learned', '']) assert.equal(previousAnswer(history, 'هل دي كل الأخبار؟', route), '', route);
});

test('speech text has no list marks or raw links; Arabic says لينك', () => {
  const said = page.cleanForSpeech('- أول خبر\n• تاني خبر\n1. تالت خبر\nالتفاصيل هنا https://example.com/a');
  assert.ok(!/^[-•]|^1\./m.test(said), said);
  assert.ok(said.includes('لينك') && !said.includes('http'));
  assert.ok(page.cleanForSpeech('Details: https://example.com').includes('a link'));
  assert.equal(page.cleanForSpeech('الإصدار v2.4.1 جاهز.'), 'الإصدار v2.4.1 جاهز.');
});

test('the voice yes/no matcher takes only short answers', () => {
  const m = page.ApprovalWords.match;
  for (const t of ['موافق', 'أيوة.', 'ايوه', 'آه', 'تمام', 'دور', 'ماشي', 'Yes.', 'OK', 'أيوة تمام']) assert.equal(m(t), 'yes', t);
  for (const t of ['لأ', 'لا', 'بلاش', 'الغي', 'No.', 'cancel']) assert.equal(m(t), 'no', t);
  for (const t of ['', 'Thank you.', 'تمام بس ابعتلي الملف الأول', 'لأ موافق', 'موافق على إيه؟ ده كلام كتير']) assert.equal(m(t), null, t);
});

function setup() {
  const calls = [];
  const gate = { groqSearch: async (query, arabic, opts) => { calls.push({ query, opts }); return { answer: 'خبر قصير.', sources: [] }; } };
  const cfg = { search: { provider: 'groq' }, ollama: { url: 'http://127.0.0.1:9', model: 'none' }, cloudLlm: { enabled: false }, privateNames: [], facts: { enabled: false } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rafiq-search-'));
  const none = { docs: [], ensure: async () => {}, search: () => [] };
  const a = new Assistant({ cfg, baseDir: dir, brain: none, gate, learned: none });
  const card = () => a.propose({ type: 'search', summary: 'Search', detail: 'أخبار مصر 10 ديسمبر 2026', payload: { query: 'أخبار مصر 10 ديسمبر 2026', question: 'إيه الأخبار؟', previous: 'OLD' } });
  return { a, calls, card, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('Private mode: a spoken yes works only inside this card\'s listening window, once', async () => {
  const s = setup();
  const c = s.card(), id = c.action.id;
  const other = s.a.propose({ type: 'search', summary: 'Search', detail: 'x', payload: { query: 'x', question: 'x' } });
  const refused = async (ctx, why) => {
    const r = await s.a.decide(id, true, { cloud: false, byVoice: true, ...ctx });
    assert.match(r.reply, /لازم تدوس/, why);
    assert.ok(s.a.pending.has(id), `card still open: ${why}`);
  };
  await refused({}, 'no token');
  await refused({ windowToken: s.a.openVoiceWindow(other.action.id) }, 'token of another card');
  const t0 = Date.now();
  await refused({ windowToken: s.a.openVoiceWindow(id, t0), now: t0 + 19_000 }, 'window too old');
  const t = s.a.openVoiceWindow(id);
  await refused({ windowToken: 'made-up' }, 'wrong token');
  await refused({ windowToken: t }, 'a token is used up by any try');
  assert.equal(s.calls.length, 0);
  const typed = await s.a.handle([{ role: 'user', content: 'موافق' }], null, { mode: 'private' });
  assert.match(typed.reply, /لازم تدوس/, 'typed yes in Private');
  const ok = await s.a.decide(id, true, { cloud: false, byVoice: true, windowToken: s.a.openVoiceWindow(id) });
  assert.equal(ok.route, 'search');
  assert.equal(s.calls.length, 1);
  s.done();
});

test('Private mode: a voice yes without a window never runs a search; the card stays open for a tap', async () => {
  const s = setup();
  const c = s.card();
  const r = await s.a.decide(c.action.id, true, { cloud: false, byVoice: true });
  assert.equal(s.calls.length, 0);
  assert.match(r.reply, /لازم تدوس/);
  assert.ok(s.a.pending.has(c.action.id), 'card still open');
  const tap = await s.a.decide(c.action.id, true, { cloud: false });
  assert.equal(tap.route, 'search');
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].opts.previous, 'OLD');
  s.done();
});

test('Cloud mode: a voice yes runs the search, a typed "دور" approves, "بلاش" rejects with nothing sent', async () => {
  const s = setup();
  const r = await s.a.decide(s.card().action.id, true, { cloud: true, byVoice: true });
  assert.equal(r.route, 'search');
  s.card();
  const typed = await s.a.handle([{ role: 'user', content: 'دور' }], null, { mode: 'cloud' });
  assert.equal(typed.route, 'search');
  s.card();
  const no = await s.a.handle([{ role: 'user', content: 'بلاش' }], null, { mode: 'cloud' });
  assert.equal(no.route, 'rejected');
  assert.equal(s.calls.length, 2);
  s.done();
});

test('the page shows a clear message when the server cannot be reached', () => {
  const src = read('../../public/app.js');
  const fn = src.slice(src.indexOf('function friendlyError'), src.indexOf('\n}', src.indexOf('function friendlyError')) + 2);
  const friendlyError = new Function(`${fn}\nreturn friendlyError;`)();
  assert.match(friendlyError(new TypeError('Failed to fetch')), /restarting/);
  assert.equal(friendlyError(new Error('model not found')), 'model not found');
});

test('a {placeholder} from a pasted prompt never goes into a search query, and the date appears once', () => {
  const D11 = today(new Date('2026-12-11T08:00:00Z'), 'Africa/Cairo');
  assert.equal(datedQuery('أخبار مصر 11 ديسمبر 2026 {current_date}', { news: true, date: D11 }), 'أخبار مصر 11 ديسمبر 2026');
  assert.equal(datedQuery('أخبار مصر {{date}} النهارده', { news: true, date: D11 }), 'أخبار مصر 11 ديسمبر 2026');
});

test('the query writer does not read a long pasted prompt; the newest message is always kept', async () => {
  const s = setup();
  let seen = '';
  s.a.chat = async msgs => { seen = msgs.at(-1).content; return { text: 'أخبار مصر', by: 'cloud' }; };
  const paste = 'You are Rafiq. Today is {current_date}. ' + 'Rule. '.repeat(120);
  await s.a.searchQuery([{ role: 'user', content: paste }, { role: 'user', content: 'ما هي الأخبار اليوم في مصر؟' }], { cloud: true });
  assert.ok(!seen.includes('current_date') && !seen.includes('Rule.'), seen);
  assert.ok(seen.includes('ما هي الأخبار اليوم في مصر؟'));
  s.done();
});

test('an unchecked answer to a news question is not shown to the model again (the replay bug of 10 Dec)', async () => {
  const s = setup();
  s.a.cfg.ollama.arabicModel = 'nile';
  let sent = null;
  s.a.chat = async msgs => { sent = msgs; return { text: 'تمام.', by: 'local', model: 'nile' }; };
  const bad = 'أهلا يا حبيبتي! النهاردة في مصر ماتش كبير بين الأهلي والزمالك وحفلة لعمرو دياب.';
  const kept = 'الـGPU كارت الشاشة.';
  await s.a.handle([
    { role: 'user', content: 'إيه اللي بيحصل في مصر النهارده؟' },
    { role: 'assistant', content: bad, route: 'local', unverified: true },
    { role: 'user', content: 'يعني إيه GPU' },
    { role: 'assistant', content: kept, route: 'local', unverified: true },
    { role: 'user', content: 'ماذا أبس؟ ماذا أبس؟' },
  ], null, { mode: 'private', speaker: 'man' });
  const text = sent.map(m => m.content).join('\n');
  assert.ok(!text.includes('عمرو دياب'), 'the made-up news answer went back to the model');
  assert.ok(text.includes(kept), 'a normal earlier answer stays for follow-ups');
  assert.ok(text.includes('المستخدم راجل'), 'Address me as: Man reaches the Arabic model');
  assert.ok(sent.every(m => Object.keys(m).join() === 'role,content'), 'only role and text go to the model');
  s.done();
});
