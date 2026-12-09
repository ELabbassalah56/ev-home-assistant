// Safe file helpers. Nothing here leaves this computer.
import fs from 'node:fs/promises';
import path from 'node:path';

// Write a new file next to the target, then rename it: a crash or power cut never leaves a half-written file.
export async function writeFileAtomic(file, data, encoding = 'utf8') {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmp, data, encoding);
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

// What the owner would hate to lose: memory, notes, saved answers, settings. Not the models or audio.
export const BACKUP_ITEMS = ['config.json', 'data/memory.json', 'data/notes.md', 'data/learned', 'data/brain-push.json', 'data/wake-words.json'];

// Copies BACKUP_ITEMS into <backupDir>/<YYYY-MM-DD>/, at most once a day, and keeps the newest `keep` days.
// Returns the folder it wrote, or null when today's backup is already there.
export async function backupData(baseDir, { backupDir = path.join(baseDir, 'data', 'backups'), keep = 7, today = new Date() } = {}) {
  const day = today.toISOString().slice(0, 10);
  const target = path.join(backupDir, day);
  if (await fs.stat(target).then(() => true, () => false)) return null;
  const tmp = `${target}.tmp`;
  await fs.rm(tmp, { recursive: true, force: true });
  await fs.mkdir(tmp, { recursive: true });
  for (const item of BACKUP_ITEMS) {
    const from = path.join(baseDir, item);
    if (!(await fs.stat(from).then(() => true, () => false))) continue;
    await fs.cp(from, path.join(tmp, item), { recursive: true });
  }
  await fs.rename(tmp, target);   // a half-done backup never looks like a good one
  const days = (await fs.readdir(backupDir)).filter(n => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort();
  for (const old of days.slice(0, Math.max(0, days.length - keep))) await fs.rm(path.join(backupDir, old), { recursive: true, force: true });
  return target;
}
