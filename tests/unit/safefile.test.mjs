// Atomic writes and the daily data backup. Run: node --test tests/unit/   (offline, temporary folder only)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomic, backupData } from '../../lib/safefile.mjs';

test('writeFileAtomic replaces the whole file and leaves no temp file', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rafiq-safe-'));
  const f = path.join(dir, 'sub', 'state.json');
  await writeFileAtomic(f, '{"a":1}');
  await writeFileAtomic(f, '{"a":2}');
  assert.equal(await fs.readFile(f, 'utf8'), '{"a":2}');
  assert.deepEqual(await fs.readdir(path.dirname(f)), ['state.json']);
  await fs.rm(dir, { recursive: true, force: true });
});

test('backupData copies memory, notes and saved answers once a day and keeps 7 days', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'rafiq-backup-'));
  await fs.mkdir(path.join(base, 'data', 'learned'), { recursive: true });
  await fs.writeFile(path.join(base, 'config.json'), '{}');
  await fs.writeFile(path.join(base, 'data', 'memory.json'), '{"facts":[]}');
  await fs.writeFile(path.join(base, 'data', 'learned', 'q1.md'), '# Q1');
  const first = await backupData(base, { today: new Date('2026-12-01T10:00:00Z') });
  assert.equal(await fs.readFile(path.join(first, 'data', 'memory.json'), 'utf8'), '{"facts":[]}');
  assert.equal(await fs.readFile(path.join(first, 'data', 'learned', 'q1.md'), 'utf8'), '# Q1');
  assert.equal(await backupData(base, { today: new Date('2026-12-01T20:00:00Z') }), null, 'second backup on the same day');
  for (let d = 2; d <= 10; d++) await backupData(base, { today: new Date(`2026-12-${String(d).padStart(2, '0')}T10:00:00Z`) });
  const days = (await fs.readdir(path.join(base, 'data', 'backups'))).sort();
  assert.equal(days.length, 7);
  assert.equal(days[0], '2026-12-04');
  await fs.rm(base, { recursive: true, force: true });
});
