// Rafiq doctor: checks that every part is ready. Run: node tools/doctor.mjs
// Read only. It makes NO cloud calls, changes nothing, and never prints a key (only "file is there").
// Exit code 1 when a needed part fails, so start.ps1 or a person can see it at once.
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const baseDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const add = (level, part, text) => results.push({ level, part, text });
const ok = (p, t) => add('OK', p, t), warn = (p, t) => add('WARN', p, t), fail = (p, t) => add('FAIL', p, t);
const exists = f => fs.stat(f).then(() => true, () => false);
const portOpen = (port, host = '127.0.0.1') => new Promise(resolve => {
  const s = net.connect({ port, host });
  const done = v => { s.destroy(); resolve(v); };
  s.setTimeout(1500, () => done(false));
  s.on('connect', () => done(true)).on('error', () => done(false));
});
const getJson = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(3000) }); return r.json(); };

// Node
const major = Number(process.versions.node.split('.')[0]);
major >= 22 ? ok('Node.js', process.versions.node) : fail('Node.js', `${process.versions.node}: needs 22 or newer`);

// Settings
let cfg;
try { cfg = JSON.parse(await fs.readFile(path.join(baseDir, 'config.json'), 'utf8')); ok('config.json', 'reads fine'); }
catch (err) { fail('config.json', err.message); report(); }

// Local answer model (Ollama). The Windows Ollama is on 11435; the WSL one on 11434 has other models.
try {
  const tags = await getJson(`${cfg.ollama.url}/api/tags`);
  const names = (tags.models || []).map(m => m.name);
  ok('Ollama', cfg.ollama.url);
  for (const m of [cfg.ollama.model, cfg.ollama.arabicModel].filter(Boolean)) {
    names.some(n => n === m || n === `${m}:latest`) ? ok('Model', m) : fail('Model', `${m} is missing: ollama pull ${m}`);
  }
  if (/:11434\b/.test(cfg.ollama.url)) warn('Ollama', 'port 11434 can be the WSL Ollama (other models). The Windows one is on 11435.');
} catch { fail('Ollama', `no answer on ${cfg.ollama.url}. Start it with start.ps1.`); }

// Voice parts (Wyoming servers) and offline Wikipedia
(await portOpen(cfg.stt.port)) ? ok('Hearing (Whisper)', `port ${cfg.stt.port}`) : fail('Hearing (Whisper)', `nothing on port ${cfg.stt.port}`);
(await portOpen(cfg.tts.port)) ? ok('Voice (Piper)', `port ${cfg.tts.port}`) : warn('Voice (Piper)', `nothing on port ${cfg.tts.port} (backup voice)`);
if (cfg.egyptianVoice?.enabled) {
  (await portOpen(cfg.egyptianVoice.port)) ? ok('Voice (Karim)', `port ${cfg.egyptianVoice.port}`)
    : warn('Voice (Karim)', `nothing on port ${cfg.egyptianVoice.port}: Piper speaks instead. See logs/voicetut.log.`);
}
if (cfg.facts?.enabled !== false && cfg.facts?.kiwix?.url) {
  const zims = (await fs.readdir(path.join(baseDir, 'kiwix', 'zim')).catch(() => [])).filter(f => f.endsWith('.zim'));
  if (!zims.length) warn('Offline Wikipedia', 'no .zim file in kiwix/zim: fact questions say "not sure" in Private mode');
  else {
    const port = Number(new URL(cfg.facts.kiwix.url).port);
    (await portOpen(port)) ? ok('Offline Wikipedia', `${zims.length} book(s), port ${port}`) : warn('Offline Wikipedia', `nothing on port ${port}`);
  }
}

// The router itself
try {
  const m = await getJson(`http://127.0.0.1:${cfg.port}/api/mode`);
  m.mode === 'private' ? ok('Router', `running on ${cfg.port}, mode Private`) : warn('Router', `running on ${cfg.port}, mode CLOUD is on now`);
} catch { warn('Router', `not running on port ${cfg.port} (start it with "Start Assistant.cmd")`); }

// Python environments for the voice servers
for (const [venv, why] of [['.venv', 'Whisper, Piper, Edge voice'], ['.venv-voicetut', 'Karim voice']]) {
  if (venv === '.venv-voicetut' && !cfg.egyptianVoice?.enabled) continue;
  (await exists(path.join(baseDir, venv, 'Scripts', 'python.exe'))) ? ok('Python', `${venv} (${why})`) : fail('Python', `${venv} is missing (${why})`);
}

// Cloud keys: only if the cloud part is on. Shows only that the file is there; never reads it out.
for (const [name, c] of [['Cloud answers', cfg.cloudLlm], ['Cloud hearing', cfg.cloudStt], ['Cloud voice', cfg.cloudTts]]) {
  if (!c?.enabled) continue;
  const f = path.join(baseDir, c.keyFile);
  const size = (await fs.stat(f).catch(() => null))?.size || 0;
  size > 10 ? ok(name, `key file ${c.keyFile} is there (${c.provider})`) : warn(name, `no key in ${c.keyFile}: Cloud mode falls back to local`);
}

// Privacy settings
cfg.brainDir && (await exists(cfg.brainDir)) ? ok('Brain notes', 'folder found (read only, never sent out)') : warn('Brain notes', 'brainDir not found');
cfg.facts?.cloudAutoSearch === false ? ok('Privacy', 'live questions ask before a web search in Cloud mode') : ok('Privacy', 'Private mode is the default; Cloud only after the switch');

// Backups
const days = (await fs.readdir(path.join(baseDir, 'data', 'backups')).catch(() => [])).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
days.length ? ok('Backup', `newest ${days.at(-1)} (${days.length} kept)`) : warn('Backup', 'no backup yet (made when the server starts)');

// GPU memory (8 GB): the local model, Whisper and the Karim voice must all fit.
await new Promise(resolve => execFile('nvidia-smi', ['--query-gpu=name,memory.used,memory.total', '--format=csv,noheader,nounits'], { timeout: 5000 }, (err, out) => {
  if (err) { warn('GPU', 'nvidia-smi did not answer'); return resolve(); }
  const [name, used, total] = out.trim().split('\n')[0].split(',').map(s => s.trim());
  Number(used) / Number(total) > 0.92 ? warn('GPU', `${name}: ${used}/${total} MB used. Nearly full: voice and hearing get slow.`) : ok('GPU', `${name}: ${used}/${total} MB used`);
  resolve();
}));

report();

function report() {
  const icon = { OK: '✔', WARN: '!', FAIL: '✖' };
  for (const r of results) console.log(`${icon[r.level]} ${r.part.padEnd(18)} ${r.text}`);
  const fails = results.filter(r => r.level === 'FAIL').length, warns = results.filter(r => r.level === 'WARN').length;
  console.log(`\n${fails ? `${fails} problem(s)` : 'Ready'}${warns ? `, ${warns} warning(s)` : ''}.`);
  process.exit(fails ? 1 : 0);
}
