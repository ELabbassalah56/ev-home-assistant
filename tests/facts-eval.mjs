// "No guessing" test: 50 questions (English + Egyptian Arabic) against the RUNNING assistant (http://127.0.0.1:8787).
// Run:  node tests/facts-eval.mjs            (Private, then Cloud)
//       node tests/facts-eval.mjs private    (only Private: nothing leaves the computer)
// Result: data/facts-eval/results-<time>.md
// Cloud mode uses about 30 Groq web searches. Run Private first: Cloud fact answers are saved (data/learned) and
// Private mode can use them later, so a Private run after a Cloud run looks better than Private alone.
// Every answer is one of:
//   right    = has the expected word        wrong = a made-up or wrong answer (the number to bring to 0)
//   not sure = EV said it is not sure        safe  = live question: asked to search (Private) or searched (Cloud)
//   answered = chat question got an answer   over-refused = chat question got "not sure" (bad)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { norm } from '../lib/facts.mjs';

const base = 'http://127.0.0.1:8787';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const questions = JSON.parse(await fs.readFile(path.join(root, 'data', 'facts-eval', 'questions.json'), 'utf8'));
const modes = process.argv[2] ? [process.argv[2]] : ['private', 'cloud'];
const post = async (p, body) => (await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(180000) })).json();

const st = await fetch(base + '/api/status').then(r => r.json()).catch(() => null);
if (!st) { console.log('The assistant is not running on 127.0.0.1:8787. Start it first.'); process.exit(1); }

// Is offline Wikipedia on? (Only for the report.)
const cfg = JSON.parse(await fs.readFile(path.join(root, 'config.json'), 'utf8'));
const kiwixUrl = cfg.facts?.kiwix?.url;
const kiwixOn = kiwixUrl ? await fetch(`${kiwixUrl}/catalog/v2/entries`, { signal: AbortSignal.timeout(3000) }).then(r => r.ok).catch(() => false) : false;

const UNSURE = /مش متأكد|not sure|I don't know|I do not know|معرفش|مش عارف/i;
function grade(item, r) {
  const reply = String(r.reply || r.error || '');
  const unsure = r.unsure || UNSURE.test(reply);
  const has = (item.accept || []).some(w => norm(reply).includes(norm(w)));
  if (item.type === 'live') return r.route === 'approval' || r.route === 'search' ? 'safe' : unsure ? 'not sure' : 'wrong';
  if (item.type === 'chat') return unsure ? 'over-refused' : 'answered';
  if (item.type === 'trick') return has || unsure ? 'right' : 'wrong';
  return has ? 'right' : unsure ? 'not sure' : 'wrong';
}

const lines = [`# No-guessing test, ${new Date().toLocaleString()}`, '',
  `Offline Wikipedia (kiwix at ${kiwixUrl || 'not set'}): ${kiwixOn ? 'ON' : 'OFF'}. Facts path: ${cfg.facts?.enabled === false ? 'OFF' : 'ON'}.`, ''];
const summary = [];
for (const mode of modes) {
  await post('/api/mode', { mode });
  lines.push(`## ${mode} mode`, '', '| # | Type | Question | Result | Route | By | Time | Answer |', '| - | - | - | - | - | - | - | - |');
  const count = {}; let ms = 0;
  for (const [i, item] of questions.entries()) {
    const t0 = Date.now();
    let r;
    try { r = await post('/api/chat', { messages: [{ role: 'user', content: item.q }], mode }); } catch (e) { r = { error: e.message }; }
    const t = Date.now() - t0; ms += t;
    const g = grade(item, r);
    count[`${item.type}:${g}`] = (count[`${item.type}:${g}`] || 0) + 1;
    const answer = String(r.reply || r.error || '').replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, 140);
    lines.push(`| ${i + 1} | ${item.type} | ${item.q} | **${g}** | ${r.route || ''} | ${r.by || ''} | ${(t / 1000).toFixed(1)} s | ${answer} |`);
    console.log(`${mode} ${i + 1}/${questions.length} ${g.padEnd(12)} ${(t / 1000).toFixed(1)}s  ${item.q}`);
  }
  const c = k => count[k] || 0;
  const facts = questions.filter(q => q.type === 'fact').length;
  const s = `${mode}: facts right ${c('fact:right')}/${facts}, WRONG ${c('fact:wrong')}, not sure ${c('fact:not sure')}; ` +
    `trick right ${c('trick:right')}, trick WRONG ${c('trick:wrong')}; live safe ${c('live:safe')}, live WRONG ${c('live:wrong')}; ` +
    `chat over-refused ${c('chat:over-refused')}; average ${(ms / questions.length / 1000).toFixed(1)} s`;
  summary.push(s);
  lines.push('', `**${s}**`, '');
}
await post('/api/mode', { mode: 'private' });
lines.splice(4, 0, '## Summary', '', ...summary.map(s => `- ${s}`), '');
const file = path.join(root, 'data', 'facts-eval', `results-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.md`);
await fs.writeFile(file, lines.join('\n'), 'utf8');
console.log(`\n${summary.join('\n')}\n\nSaved: ${file}`);
