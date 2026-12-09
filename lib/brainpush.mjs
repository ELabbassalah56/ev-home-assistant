// Every 30 days (owner's wish, 2026-11-24): copy the saved answers from data/learned/ into the brain wiki.
// - One wiki page per answer: wiki/learned-<name>.md, with its source and date.
// - One line per page in wiki/index.md, under "## Learned by the home assistant".
// - A git commit in the brain vault, so every push can be undone.
// - The pushed files move to data/learned-pushed/ (kept, not deleted), so they are not counted twice.
// Nothing in raw/ is touched. Existing wiki pages are never overwritten.
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileAtomic } from './safefile.mjs';

const run = promisify(execFile);
const SECTION = '## Learned by the home assistant';
const DAY = 24 * 3600 * 1000;

export async function pushLearnedToBrain({ learnedDir, wikiDir, pushedDir }) {
  let names = [];
  try { names = (await fs.readdir(learnedDir)).filter(n => n.endsWith('.md')).sort().reverse(); /* newest first */ } catch { return { pushed: 0 }; }
  if (!names.length) return { pushed: 0 };
  const vault = path.dirname(wikiDir);
  const indexFile = path.join(wikiDir, 'index.md');
  const git = async (...a) => (await run('git', ['-C', vault, ...a], { windowsHide: true })).stdout;
  const isGit = await fs.stat(path.join(vault, '.git')).then(() => true, () => false);
  // Do not mix the owner's own unsaved edits of index.md into this commit.
  const indexWasClean = isGit && !(await git('status', '--porcelain', '--', 'wiki/index.md').catch(() => 'x')).trim();

  await fs.mkdir(pushedDir, { recursive: true });
  const lines = [], written = [], seen = new Set();   // the same question twice: keep only the newest answer
  for (const file of names) {
    const text = await fs.readFile(path.join(learnedDir, file), 'utf8');
    const question = (text.match(/^Question:\s*(.+)$/m) || text.match(/^#\s+(.+)$/m) || [])[1]?.trim() || file;
    const source = (text.match(/^Source:\s*(.+)$/m) || [])[1]?.trim() || 'home assistant';
    const body = text.replace(/^#.*\n/, '').replace(/^Source:.*\n/m, '').replace(/^Question:.*\n/m, '').trim();
    const key = question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (seen.has(key)) { await fs.rename(path.join(learnedDir, file), path.join(pushedDir, file)); continue; }
    seen.add(key);
    const name = `learned-${file.replace(/\.md$/, '')}`;
    const page = `# ${question}\n\nSource: home assistant (${source})\n\n${body}\n\nRelated: [[index]]\n`;
    try {
      await fs.writeFile(path.join(wikiDir, `${name}.md`), page, { encoding: 'utf8', flag: 'wx' });
      written.push(`wiki/${name}.md`);
      lines.push(`- [[${name}]] — ${question.length > 90 ? `${question.slice(0, 87)}...` : question}`);
    } catch (err) { if (err.code !== 'EEXIST') throw err; }
    await fs.rename(path.join(learnedDir, file), path.join(pushedDir, file));
  }

  if (lines.length) {
    let index = await fs.readFile(indexFile, 'utf8').catch(() => '# Wiki index\n');
    if (!index.includes(SECTION)) index = `${index.trimEnd()}\n\n${SECTION}\n`;
    const at = index.indexOf(SECTION) + SECTION.length;
    const next = index.indexOf('\n## ', at);
    const end = next < 0 ? index.length : next;
    index = `${index.slice(0, end).trimEnd()}\n${lines.join('\n')}\n${index.slice(end)}`;
    await writeFileAtomic(indexFile, index.endsWith('\n') ? index : `${index}\n`, 'utf8');
  }

  let committed = false;
  if (isGit && written.length) {
    try {
      await git('add', '--', ...written, ...(indexWasClean ? ['wiki/index.md'] : []));
      await git('commit', '-m', `Add ${written.length} notes learned by the home assistant`, '--', ...written, ...(indexWasClean ? ['wiki/index.md'] : []));
      committed = true;
    } catch (err) { console.log(`[brain push] git commit failed: ${err.message.split('\n')[0]}`); }
  }
  return { pushed: written.length, committed };
}

// Checks once a day; pushes when 30 days passed since the last push. The first check starts the 30-day clock.
export function scheduleBrainPush({ learnedDir, wikiDir, pushedDir, stateFile, days = 30, onPushed }) {
  const check = async () => {
    try {
      const state = JSON.parse(await fs.readFile(stateFile, 'utf8').catch(() => '{}'));
      if (!state.last) { await writeFileAtomic(stateFile, JSON.stringify({ last: new Date().toISOString() })); return; }
      if (Date.now() - Date.parse(state.last) < days * DAY) return;
      const r = await pushLearnedToBrain({ learnedDir, wikiDir, pushedDir });
      await writeFileAtomic(stateFile, JSON.stringify({ last: new Date().toISOString(), lastCount: r.pushed }));
      console.log(`[brain push] ${r.pushed} saved answers copied into the brain${r.committed ? ' (git commit made)' : ''}.`);
      if (r.pushed) onPushed?.();
    } catch (err) { console.log(`[brain push] failed: ${err.message}`); }
  };
  check();
  return setInterval(check, DAY);
}
