// Before/after table for tests/mizaj-eval.mjs runs. Usage: node tests/mizaj-report.mjs before after
import fs from 'node:fs';
import { score, language } from './mizaj-score.mjs';

const labels = process.argv.slice(2);
const runs = labels.map(l => JSON.parse(fs.readFileSync(new URL(`../data/model-eval/mizaj-${l}.json`, import.meta.url), 'utf8')));
const cols = ['dialect_slips', 'transliterated', 'glued_al', 'ascii_punct', 'risky_raw', 'risky_shown', 'ms'];
console.log(['arm', 'run', ...cols].join('\t'));
for (const arm of ['private', 'qwen', 'cloud']) {
  runs.forEach((run, i) => {
    const rows = run.rows.filter(r => r.arm === arm);
    if (!rows.length) return;
    const t = Object.fromEntries(cols.map(c => [c, 0]));
    for (const r of rows) {
      const s = { ...score(r.reply), ...language(r.reply), ms: r.ms };
      for (const c of cols) t[c] += s[c];
    }
    t.ms = Math.round(t.ms / rows.length);
    console.log([arm, labels[i], ...cols.map(c => t[c])].join('\t'));
  });
}
