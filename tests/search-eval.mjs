// Live check of news search in Cloud mode: a news question, then a follow-up.
// Usage: node tests/search-eval.mjs <label>. Sends only the two test questions (and the chat between them) to Groq.
// Uses a temporary folder, so nothing is saved in data/learned. Writes data/model-eval/search-<label>.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Assistant } from '../lib/assistant.mjs';
import { Gate } from '../lib/gate.mjs';

const label = process.argv[2] || 'run';
const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(base, 'config.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rafiq-search-'));
const noBrain = { docs: [], ensure: async () => {}, search: () => [] };
const gate = new Gate(cfg, base);
const sent = [];
const real = gate.groqSearch.bind(gate);
gate.groqSearch = (query, ...rest) => { sent.push(query); return real(query, ...rest); };
const a = new Assistant({ cfg, baseDir: tmp, brain: noBrain, gate, learned: noBrain });

const QS = ['إيه اللي بيحصل في مصر النهارده؟', 'هل دي كل الأخبار؟'];
const history = [], turns = [];
for (const q of QS) {
  history.push({ role: 'user', content: q });
  const before = sent.length, t0 = Date.now();
  const r = await a.handle([...history], null, { mode: 'cloud' });
  const reply = String(r.reply ?? '');
  history.push({ role: 'assistant', content: reply, mode: 'cloud' });
  turns.push({ q, query: sent.slice(before).join(' | ') || '(no search)', route: r.route, ms: Date.now() - t0, words: reply.split(/\s+/).filter(Boolean).length,
    dates: (reply.match(/\d{1,2}\s*(يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر)|(السبت|الأحد|الاحد|الاثنين|الإثنين|التلات|الثلاثاء|الأربع|الاربعاء|الخميس|الجمعة)|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}/g) || []).length,
    markdown: /[*#]|^\s*([-•]|\d+\.)\s/m.test(reply), links: /https?:\/\//.test(reply), reply });
}
// Repeats: 4-word phrases of the second answer that were already in the first.
const grams = t => { const w = t.replace(/[^؀-ۿA-Za-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean); return new Set(w.slice(3).map((_, i) => w.slice(i, i + 4).join(' '))); };
const g1 = grams(turns[0].reply), g2 = [...grams(turns[1].reply)];
const repeats = g2.length ? Math.round(100 * g2.filter(g => g1.has(g)).length / g2.length) : 0;
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(path.join(base, 'data', 'model-eval'), { recursive: true });
fs.writeFileSync(path.join(base, 'data', 'model-eval', `search-${label}.json`), JSON.stringify({ label, at: new Date().toISOString(), turns, repeats }, null, 2));
for (const t of turns) console.log(`${t.q}\n  query: ${t.query}\n  route ${t.route}, ${t.ms} ms, ${t.words} words, ${t.dates} dates, markdown ${t.markdown}, links ${t.links}\n  ${t.reply.replace(/\n/g, ' ')}\n`);
console.log(`repeated 4-word phrases in the follow-up: ${repeats}%`);
