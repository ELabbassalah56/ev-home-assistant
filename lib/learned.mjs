// Saved cloud answers: one Markdown file per answer in data/learned/ (NOT the brain).
// Every 30 days lib/brainpush.mjs copies them into the brain wiki (owner's wish) and moves them to data/learned-pushed/.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

// ASCII slug from the question. Arabic (or no usable letters) gives a short hash instead.
export function slugFor(question) {
  const words = question.toLowerCase().match(/[a-z0-9]+/g) || [];
  const hasArabic = /[؀-ۿ]/.test(question);
  if (hasArabic || !words.length) return crypto.createHash('sha1').update(question).digest('hex').slice(0, 8);
  return words.slice(0, 6).join('-').slice(0, 40);
}

// Saves one answer. Returns the file name.
export async function saveLearned(dir, { question, answer, model }) {
  await fs.mkdir(dir, { recursive: true });
  const now = new Date();
  const base = `${now.toISOString().slice(0, 10)}-${slugFor(question)}`;
  const q = question.replace(/\s+/g, ' ').trim();
  const body = `# ${q}\nSource: ${model}, ${now.toISOString()}\nQuestion: ${q}\n\n${answer.trim()}\n`;
  for (let i = 1; i < 20; i++) {
    const name = `${base}${i > 1 ? `-${i}` : ''}.md`;
    try { await fs.writeFile(path.join(dir, name), body, { encoding: 'utf8', flag: 'wx' }); return name; }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  throw new Error('too many files with the same name');
}

// Titles and dates of the saved answers, newest first.
export async function listLearned(dir) {
  let names = [];
  try { names = (await fs.readdir(dir)).filter(n => n.endsWith('.md')); } catch { return []; }
  const out = [];
  for (const file of names) {
    const text = await fs.readFile(path.join(dir, file), 'utf8').catch(() => '');
    out.push({
      file,
      title: (text.match(/^#\s+(.+)$/m) || [])[1] || file,
      date: (text.match(/^Source:.*,\s*(\S+)\s*$/m) || [])[1] || file.slice(0, 10),
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
