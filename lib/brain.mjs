// Read-only search over the Markdown "second brain" (BM25 ranking).
// This module never writes to the brain folder.
import fs from 'node:fs/promises';
import path from 'node:path';

const STOP = new Set(('a an and are as at be by for from has have how i in is it its me my of on or ' +
  'that the this to was what when where which who why will with you your do does did can could should ' +
  'would about into than then there these those not no yes please tell explain give show know mean ' +
  'some any all also just get use used using one two').split(' '));

// Words that mean the same thing in questions and in the notes (one group per line). Add more as needed.
const SYNONYM_GROUPS = [
  ['holiday', 'leave', 'vacation', 'urlaub'],
  ['sick', 'illness', 'ill', 'krank'],
  ['salary', 'pay', 'wage', 'remuneration'],
  ['dismissal', 'termination', 'fired', 'kündigung'],
  ['kurzarbeit', 'short', 'kug'],
];
const SYNONYMS = new Map();
for (const g of SYNONYM_GROUPS) for (const w of g) SYNONYMS.set(w, g.filter(x => x !== w));

// Common Arabic (also Egyptian) words that carry no topic.
const STOP_AR = new Set(('في من على عن إلى الى ما ماذا مين إيه ايه هل هو هي ده دي دا انا أنا انت إنت إنتي احنا ' +
  'يعني بس كده عايز عايزة ممكن تقول قولي لي ليا عشان علشان مع او أو و ثم كان كانت اللي الذي التي كام إزاي ازاي ' +
  'تعرف اعرف عن النهارده النهاردة طب طيب').split(' '));

// Arabic: remove the article and common one-letter prefixes, and unify letter forms, so "والرواية" finds "رواية".
function normArabic(w) {
  w = w.replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  w = w.replace(/^(وال|بال|فال|كال|لل|ال)/, '');
  if (w.length > 3) w = w.replace(/^[وبفل]/, '');
  return w;
}

export function tokenize(text) {
  const latin = (text.toLowerCase().match(/[a-z0-9äöüß]+(?:\+\+|#)?/g) || [])
    .filter(w => w.length > 1 && !STOP.has(w))
    .map(w => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  const arabic = (text.match(/[ء-يـً-ْ]+/g) || [])
    .filter(w => !STOP_AR.has(w))
    .map(normArabic)
    .filter(w => w.length > 1 && !STOP_AR.has(w));
  return [...latin, ...arabic];
}

export class Brain {
  constructor(dir, { stripMeta = false } = {}) {
    this.dir = dir;
    this.stripMeta = stripMeta;   // learned pages: do not index the "Source:" and "Question:" lines
    this.docs = [];
    this.df = new Map();
    this.avgLen = 1;
    this.builtAt = 0;
  }

  async ensure() {
    if (this.docs.length && Date.now() - this.builtAt < 60_000) return;
    await this.build();
  }

  async build() {
    let names = [];
    try {
      names = await fs.readdir(this.dir, { recursive: true });
    } catch (err) {
      console.warn(`[brain] cannot read ${this.dir}: ${err.message}`);
      this.docs = [];
      this.builtAt = Date.now();
      return;
    }
    const docs = [];
    for (const rel of names) {
      if (!rel.toLowerCase().endsWith('.md') || ['index.md', 'claude.md'].includes(path.basename(rel).toLowerCase())) continue;
      const full = path.join(this.dir, rel);
      let text;
      try { text = await fs.readFile(full, 'utf8'); } catch { continue; }
      const m = text.match(/^#\s+(.+)$/m);
      const title = m ? m[1].trim() : path.basename(rel, '.md');
      const titleTokens = tokenize(title + ' ' + path.basename(rel, '.md').replace(/-/g, ' '));
      const body = this.stripMeta ? text.replace(/^(Source|Question):.*$/gm, "") : text;
      const tokens = [...titleTokens, ...titleTokens, ...titleTokens, ...tokenize(body)];
      const tf = new Map();
      for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
      docs.push({ id: rel.replace(/\\/g, '/'), title, text, tf, len: tokens.length, titleSet: new Set(titleTokens) });
    }
    const df = new Map();
    for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    this.docs = docs;
    this.df = df;
    this.avgLen = docs.reduce((s, d) => s + d.len, 0) / Math.max(docs.length, 1);
    this.builtAt = Date.now();
    console.log(`[brain] indexed ${docs.length} pages from ${this.dir}`);
  }

  // Returns the best pages. A page counts as a hit only when it covers most of the question.
  search(query, k = 4) {
    const q = [...new Set(tokenize(query))];
    if (!q.length || !this.docs.length) return [];
    // Prefix match for long words, so 'kurzarbeit' also finds 'kurzarbeitergeld'.
    const expand = new Map(q.map(t => [t, [
      ...(t.length >= 5 ? [...this.df.keys()].filter(v => v.startsWith(t)) : [t]),
      ...(SYNONYMS.get(t) || []),
    ]]));
    const N = this.docs.length;
    const k1 = 1.2, b = 0.75;
    const scored = [];
    for (const d of this.docs) {
      let score = 0, matched = 0, titleHits = 0, maxTf = 0;
      for (const t of q) {
        let f = 0, term = t;
        for (const v of expand.get(t)) {
          const fv = d.tf.get(v) || 0;
          if (fv > f || (fv && fv === f && v === t)) { f = fv; term = v; }
        }
        if (!f) continue;
        matched++;
        maxTf = Math.max(maxTf, f);
        if (d.titleSet.has(term)) titleHits++;
        const n = this.df.get(term) || 0;
        const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
        score += (term === t ? 1 : SYNONYMS.get(t)?.includes(term) ? 0.9 : 0.6) * idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / this.avgLen));
      }
      if (!matched) continue;
      const coverage = matched / q.length;
      const good = q.length === 1
        ? titleHits === 1 || maxTf >= 3
        : coverage >= 0.6 && (titleHits >= 1 || coverage >= 0.8);
      if (good) scored.push({ doc: d, score, coverage, titleCoverage: titleHits / q.length });
    }
    scored.sort((a, b2) => b2.score - a.score);
    return scored.slice(0, k).map(s => ({
      id: s.doc.id,
      title: s.doc.title,
      score: Number(s.score.toFixed(2)),
      coverage: Number(s.coverage.toFixed(2)),
      titleCoverage: Number(s.titleCoverage.toFixed(2)),
      excerpt: s.doc.text.slice(0, 1500),
    }));
  }
}
