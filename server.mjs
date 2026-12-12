// Home Office AI assistant: one local HTTP service.
//   GET  /                      chat page (type or speak)
//   POST /api/chat              {messages} -> {reply, route, sources, action}
//   POST /api/approve           {id, approve} -> same shape as /api/chat
//   POST /api/approval-window   {id} -> {token} for a spoken yes/no in the 3.5 s window (one use)
//   POST /api/stt               raw 16 kHz 16-bit mono PCM -> {text}
//   POST /api/tts               {text} -> audio/wav (mixed Arabic + English is joined into one WAV)
//   POST /v1/audio/speech       OpenAI-style text to speech (WAV)
//   POST /v1/audio/transcriptions  OpenAI-style speech to text (multipart, WAV only)
//   GET  /v1/audio/voices       voice ids
//   GET  /api/status            health of each part
//   GET  /api/credit?mode=cloud ElevenLabs characters used / limit (cached 60 s)
//   GET  /api/learned           titles of saved cloud answers (data/learned/)
//   GET  /api/memory            long-term facts (data/memory.json, local only)
//   POST /api/memory            {text, cloud} add | {id, cloud} change | {id, delete: true} remove
//   GET  /api/wake-words        {words} your wake words (data/wake-words.json, default يا رفيق, رفيق, Hey Rafiq)
//   POST /api/wake-words        {words: [...]} save a new list
// Mode: the page sends mode "private" or "cloud" with chat, stt, tts and approve. Missing or unknown = private (no cloud call).
//   POST /v1/chat/completions   OpenAI-compatible entry point (for Home Assistant and other front ends)
import http from 'node:http';
import fs from 'node:fs/promises';
import { mkdirSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Brain } from './lib/brain.mjs';
import { Gate } from './lib/gate.mjs';
import { stripMarks } from './lib/mizaj.mjs';
import { listLearned } from './lib/learned.mjs';
import { Assistant } from './lib/assistant.mjs';
import { ollamaStatus } from './lib/llm.mjs';
import { transcribe, synthesize, portOpen } from './lib/wyoming.mjs';
import { splitRuns, joinWavs, maxSecsFor } from './lib/mixed.mjs';
import { parseWav, resample, pcmBuffer } from './lib/audio.mjs';
import { parseMultipart } from './lib/multipart.mjs';
import { guessSpeaker } from './lib/pitch.mjs';
import { scheduleBrainPush } from './lib/brainpush.mjs';
import { kiwixBooks } from './lib/facts.mjs';
import { matchWake, setWakeWords, cleanWakeWords, DEFAULT_WAKE_WORDS } from './lib/wake.mjs';
import { Memory } from './lib/memory.mjs';
import { sameOrigin } from './lib/guard.mjs';
import { ModeSwitch } from './lib/mode.mjs';
import { backupData, writeFileAtomic } from './lib/safefile.mjs';

const baseDir = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(await fs.readFile(path.join(baseDir, 'config.json'), 'utf8'));

// Errors nobody caught go to logs/server-crash.log, so a stopped server can be explained later (the window closes).
// A failed promise is logged and the server keeps running; a thrown error stops it (start.ps1 starts it again).
function logCrash(kind, err) {
  const line = `${new Date().toISOString()} ${kind}: ${err?.stack || err}
`;
  console.error(line);
  try { mkdirSync(path.join(baseDir, 'logs'), { recursive: true }); appendFileSync(path.join(baseDir, 'logs', 'server-crash.log'), line); } catch { /* nothing more to do */ }
}
process.on('unhandledRejection', err => logCrash('unhandled promise error', err));
process.on('uncaughtException', err => { logCrash('crash', err); process.exit(1); });
// Wake words: your own list from Settings, or the default ("يا رفيق", "رفيق", "Hey Rafiq").
const wakeFile = path.join(baseDir, 'data', 'wake-words.json');
let wakeWords = cleanWakeWords(JSON.parse(await fs.readFile(wakeFile, 'utf8').catch(() => 'null'))?.words) || DEFAULT_WAKE_WORDS;
setWakeWords(wakeWords);
const brain = new Brain(cfg.brainDir);
const learnedDir = path.join(baseDir, 'data', 'learned');
await fs.mkdir(learnedDir, { recursive: true });
const learned = new Brain(learnedDir, { stripMeta: true });   // saved cloud answers, NOT the brain
const gate = new Gate(cfg, baseDir);
// Long-term memory: facts about the family, only on this computer (data/memory.json).
const memory = new Memory(path.join(baseDir, 'data', 'memory.json'));
const assistant = new Assistant({ cfg, baseDir, brain, gate, learned, memory });
await brain.ensure();
await learned.ensure();

const HALLUCINATIONS = [
  /^[\s.،,]*((ال)?(مصرية|مصريه|عامية)[\s.،,]*)+$/,   // only words from the hearing hint: it heard nothing
  /فيها كلمات English|محادثة بالعامية المصرية|دردشة مصرية فيها/,   // the hearing hint coming back instead of your words
  /^[\s\p{P}\p{S}]*$/u,          // only punctuation (\W would also match Arabic letters)
  /thank(s| you) for watching/i, /subscribe/i, /izlediğiniz için/i, /altyazı/i,
  /ترجمة\s+نانسي/, /اشتركوا في القناة/, /شكرا (لكم )?على المشاهدة/, /لا تنسى? الاشتراك/,
  /^[\s.!؟?،]*(موسيقى|موسيقي|music|\[music\]|♪+)[\s.!؟?،]*$/i,   // Whisper writes "music" for noise
  /untertitel/i, /sous-titres/i,
  /hello from the home assistant/i,   // heard in silence during the "Hey EV" test (30 Nov)
  // Video intros Whisper "hears" in noise (Pi screen, 5 Dec): "مرحبا بكم في هذا الفيديو", "welcome to this video" ...
  /(مرحب[اًٌ]*|[أا]هل[اًٌ]*)\s*(بكم|بيكم)?\s*(في|فى)\s*(هذا|هذه|ده|دا)\s*(الفيديو|الفديو|الحلقة|القناة)/,
  /(في|فى)\s*(هذا|هذه)\s*(الفيديو|الحلقة)\s*(سوف|سنتحدث|سنتعرف|نتحدث)/, /(أتمنى|نتمنى)\s*(لكم|ان)?\s*.{0,15}(مشاهدة|المشاهدة)/,
  /welcome (back )?to (this|my|our|the) (video|channel)/i, /in this video/i, /see you (in the )?next (video|time)/i,
];

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf' };

function readBody(req, limit = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); } else parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

// Whisper sometimes "hears" video subtitles in silence or noise. Drop those phrases.
function cleanTranscript(text) {
  return HALLUCINATIONS.some(h => h.test(text)) ? '' : text;
}

// "en" or "ar" as asked; anything else means the config default (auto).
function pickLanguage(lang) {
  return ['en', 'ar'].includes(lang) ? lang : cfg.stt.language;
}

// The one Private/Cloud switch (see lib/mode.mjs). Private is the default.
const modeSwitch = new ModeSwitch();
const cloudSwitchOn = () => modeSwitch.on();
const isCloud = mode => modeSwitch.allows(mode);

// GPU memory (8 GB) is full when the local model, Whisper and the Karim voice are all loaded. Then Windows moves
// data to shared memory and the voice and hearing become very slow. Cloud mode answers with Groq, so it does not
// need the local model: unload it (frees about 3 GB). Back in Private mode: load it again in the background.
let lastMode = 'private';
function noteMode(mode) {
  const m = isCloud(mode) ? 'cloud' : 'private';
  if (m === lastMode) return;
  lastMode = m;
  const keep = m === 'cloud' ? 0 : (cfg.ollama.keepAlive ?? '10m');
  console.log(m === 'cloud' ? '[gpu] Cloud mode: local model unloaded.' : '[gpu] Private mode: loading the local model.');
  // Private mode loads the Egyptian Arabic model (most questions are Arabic); Cloud mode unloads both.
  const models = m === 'cloud' ? [cfg.ollama.model, cfg.ollama.arabicModel].filter(Boolean) : [mainLocalModel()];
  for (const model of models) fetch(`${cfg.ollama.url}/api/generate`, { method: 'POST', body: JSON.stringify({ model, keep_alive: keep }) }).catch(() => {});
}
// One line per chat request in logs/requests.log: which device asked, in which mode, who answered, how long.
// No question or answer text. Used to check privacy (mode vs. cloud use) and slow or stuck answers.
function logRequest(req, info) {
  const client = (req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  const tab = String(req.headers['x-ev-tab'] || '').slice(0, 12);
  const line = JSON.stringify({ time: new Date().toISOString(), client, tab, ...info }) + '\n';
  fs.mkdir(path.join(baseDir, 'logs'), { recursive: true })
    .then(() => fs.appendFile(path.join(baseDir, 'logs', 'requests.log'), line)).catch(() => {});
  if (info.mode === 'private' && info.by && !['local', 'app'].includes(info.by) && !info.approved) console.log(`[PRIVACY] Private request answered by ${info.by}!`);
  if ((info.firstMs ?? info.totalMs) > 15000) console.log(`[slow] ${info.path} first ${info.firstMs} ms, total ${info.totalMs} ms (${info.model || info.by})`);
}

// The local model to keep ready: the Egyptian Arabic one if set, else the main one.
function mainLocalModel() { return cfg.ollama.arabicModel || cfg.ollama.model; }

// Speak with Egyptian TTS if possible, else Piper Kareem. Returns { wav, eg }.
async function speakArabic(text, name) {
  const eg = cfg.tts.egyptianTts;
  if (eg?.enabled && await portOpen(eg.host, eg.port)) {
    try { return { wav: await synthesize({ host: eg.host, port: eg.port, voice: null }, text), eg: true }; }
    catch (err) { console.log(`Egyptian TTS failed (${err.message}), using Piper Kareem.`); }
  }
  return { wav: await synthesize({ ...cfg.tts, voice: name }, text), eg: false };
}

// ---------- "Use my voice": the owner's own voice, made on this computer (XTTS / EGTTS model, GPU) ----------
// The voice model needs about 2.5 GB of GPU memory. While it runs, the local answer model switches to the
// small one (cfg.myVoice.localModel), so everything still fits in 8 GB. Nothing leaves the computer.
const MY_VOICE = 'my-voice';
const CLEAR_VOICE = 'clear';
let myVoiceProc = null;

async function myVoiceState() {
  const mv = cfg.myVoice;
  if (!mv?.enabled) return 'off';
  if (await portOpen(mv.host, mv.port)) return 'ready';
  return myVoiceProc ? 'loading' : 'off';
}

// Free GPU memory for the voice: unload the answer models, use the small one, and (VoxCPM2, which needs
// almost the whole GPU) run it and the local Whisper on the processor from now on.
let movedToCpu = false;
async function useSmallModel() {
  const mv = cfg.myVoice;
  if (mv?.localModel && cfg.ollama.model !== mv.localModel) {
    await fetch(`${cfg.ollama.url}/api/generate`, { method: 'POST', body: JSON.stringify({ model: cfg.ollama.model, keep_alive: 0 }) }).catch(() => {});
    console.log(`[my voice] local answer model: ${cfg.ollama.model} -> ${mv.localModel}`);
    cfg.ollama.model = mv.localModel;
  }
  if (mv?.engine === 'voxcpm' && !movedToCpu) {
    movedToCpu = true;
    await fetch(`${cfg.ollama.url}/api/generate`, { method: 'POST', body: JSON.stringify({ model: cfg.ollama.model, keep_alive: 0 }) }).catch(() => {});
    cfg.ollama.numGpu = 0;                      // local answers on the processor
    // start.ps1 already starts Whisper on the processor for this voice; restart it only if it is not running.
    if (!(await portOpen(cfg.stt.host, cfg.stt.port))) await whisperOnCpu();
  }
}

// Restart the local Whisper on the processor (same Egyptian model), so the GPU is free for the voice.
async function whisperOnCpu() {
  const { spawn, execFileSync } = await import('node:child_process');
  const fsSync = await import('node:fs');
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      `(Get-NetTCPConnection -LocalPort ${cfg.stt.port} -State Listen -ErrorAction SilentlyContinue).OwningProcess`]).toString().trim();
    for (const pid of out.split(/\s+/).filter(Boolean)) process.kill(Number(pid));
  } catch { /* not running */ }
  const log = fsSync.openSync(path.join(baseDir, 'logs', 'whisper.log'), 'a');
  spawn(path.join(baseDir, '.venv', 'Scripts', 'python.exe'), [
    path.join(baseDir, 'voice', 'run_wyoming.py'), 'wyoming_faster_whisper', '--uri', `tcp://${cfg.stt.host}:${cfg.stt.port}`,
    '--model', path.join(baseDir, 'models', 'whisper-egy-cs'), '--data-dir', path.join(baseDir, 'models', 'whisper'),
    '--device', 'cpu', '--compute-type', 'int8', '--vad-filter',
  ], { windowsHide: true, stdio: ['ignore', log, log], detached: true }).unref();
  console.log('[my voice] local Whisper moved to the processor');
}

async function startMyVoice() {
  const mv = cfg.myVoice;
  if (!mv?.enabled || myVoiceProc || await portOpen(mv.host, mv.port)) return;
  const { spawn } = await import('node:child_process');
  const fsSync = await import('node:fs');
  await useSmallModel();
  await fs.mkdir(path.join(baseDir, 'logs'), { recursive: true });
  const log = fsSync.openSync(path.join(baseDir, 'logs', 'my-voice.log'), 'a');
  // engine "voxcpm": VoxCPM2 + the owner's microphone recording. engine "egtts": the older XTTS fallback.
  const args = mv.engine === 'voxcpm'
    ? [path.join(baseDir, '.venv-voxcpm', 'Scripts', 'python.exe'), [path.join(baseDir, 'voice', 'voxcpm_server.py'),
        '--uri', `tcp://${mv.host}:${mv.port}`, '--prompt-wav', path.join(baseDir, mv.promptWav),
        '--prompt-text-file', path.join(baseDir, mv.promptTextFile)]]
    : [path.join(baseDir, '.venv-tts', 'Scripts', 'python.exe'), [path.join(baseDir, 'voice', 'egtts_server.py'),
        '--uri', `tcp://${mv.host}:${mv.port}`, '--model-dir', path.join(baseDir, 'models', 'egtts'),
        '--speaker-wav', path.join(baseDir, mv.speakerWav), '--device', 'cuda']];
  myVoiceProc = spawn(args[0], args[1], { windowsHide: true, stdio: ['ignore', log, log] });
  myVoiceProc.on('exit', code => { console.log(`[my voice] stopped (${code})`); myVoiceProc = null; });
  console.log('[my voice] loading (about 1.5 minutes)');
}

// One speech function for the page and the OpenAI-style endpoint. Mixed Arabic + English is spoken part by part.
async function speakWav(t, voice, mode) {
  // "Clear voice" (default): Cloud mode = Microsoft Edge (Egyptian Arabic man, or English), Private mode = Piper here.
  if (voice === CLEAR_VOICE) {
    // Natural Egyptian voice (VoiceTut "Karim"), on this computer, both modes. Backups: Edge (Cloud), Piper.
    const ev = cfg.egyptianVoice;
    if (ev?.enabled) {
      try { return await synthesize({ host: ev.host, port: ev.port, voice: null }, t); }
      catch (err) { console.log(`Egyptian voice failed (${err.message}), using the backup voice.`); }
    }
    if (isCloud(mode)) {
      const cv = cfg.clearVoice || {};
      try { return await gate.edgeSpeak(t, /[؀-ۿ]/.test(t) ? (cv.arabic || 'ar-EG-ShakirNeural') : (cv.english || 'en-US-AndrewNeural')); }
      catch (err) { console.log(`Edge voice failed (${err.message}), using the local voice.`); }
    }
    voice = cfg.tts.voice;
    mode = 'private';
  }
  // "Use my voice": local, in both modes. Until it is loaded, the normal local voice speaks.
  if (voice === MY_VOICE && cfg.myVoice?.enabled) {
    if ((await myVoiceState()) === 'ready') {
      await useSmallModel();   // the voice server may still run from before a restart of this server
      try { return await synthesize({ host: cfg.myVoice.host, port: cfg.myVoice.port, voice: null }, t); }
      catch (err) { console.log(`My voice failed (${err.message}), using the normal local voice.`); }
    } else {
      startMyVoice().catch(err => console.log(`[my voice] could not start: ${err.message}`));
    }
    voice = cfg.tts.voice;
    mode = 'private';
  }
  // Cloud voice (ElevenLabs) first in Cloud mode, when the key file exists. Local voices are the backup. Private mode never calls it.
  // Microsoft Edge voices ("edge:ar-EG-SalmaNeural"): free, no key, no credit. Cloud: the text goes to Microsoft.
  if (isCloud(mode) && String(voice || '').startsWith('edge:') && (cfg.cloudTts.voices || []).some(v => v.id === voice)) {
    try { return await gate.edgeSpeak(t, voice.slice(5)); }
    catch (err) { console.log(`Edge voice failed (${err.message}), using the local voice.`); }
  }
  if (isCloud(mode) && cfg.cloudTts?.enabled && !String(voice || '').startsWith('edge:')) {
    try {
      const cloudIds = (cfg.cloudTts.voices || []).map(v => v.id);
      const wav = await gate.cloudSpeak(t, cloudIds.includes(voice) ? voice : cfg.cloudTts.voiceId);
      if (wav) return wav;
    } catch (err) { console.log(`ElevenLabs failed (${err.message}), using the local voice.`); }
  }
  const allowed = cfg.tts.voices.map(v => v.id);
  const chosen = allowed.includes(voice) ? voice : cfg.tts.voice;
  const arabicName = chosen.startsWith('ar_') ? chosen : cfg.tts.arabicVoice;
  const englishName = chosen.startsWith('ar_') ? cfg.tts.voice : chosen;
  const runs = splitRuns(t);
  const arabicRuns = runs.filter(r => r.script === 'ar').length;
  // Same rule as before for one script: any Arabic letter or sign means the whole text is Arabic.
  if (runs.length === 1) {
    if (/[؀-ۿ]/.test(t)) return (await speakArabic(t, arabicName)).wav;
    return synthesize({ ...cfg.tts, voice: englishName }, t);
  }
  const parts = new Array(runs.length);
  const chain = async (isAr) => {
    for (let i = 0; i < runs.length; i++) {
      if ((runs[i].script === 'ar') !== isAr) continue;
      parts[i] = isAr ? { ...await speakArabic(runs[i].text, arabicName), maxSecs: maxSecsFor(runs[i].text) }
        : { wav: await synthesize({ ...cfg.tts, voice: englishName }, runs[i].text), eg: false };
    }
  };
  await Promise.all(arabicRuns ? [chain(true), chain(false)] : [chain(false)]); // two servers in parallel, one server in order
  return joinWavs(parts);
}

// Speed: short phrases ("تمام", "OK", "Done") come back often. Keep their audio in memory, so they play at once.
const ttsCache = new Map();
async function cachedSpeak(t, voice, mode) {
  if (t.length > 40) return speakWav(t, voice, mode);
  const key = `${voice}|${isCloud(mode) ? 'c' : 'p'}|${t.trim()}`;
  if (ttsCache.has(key)) return ttsCache.get(key);
  const wav = await speakWav(t, voice, mode);
  if (ttsCache.size >= 200) ttsCache.delete(ttsCache.keys().next().value);   // drop the oldest
  ttsCache.set(key, wav);
  return wav;
}

// Speed: load the model and the voice right after start, so the FIRST answer is fast too.
// Ollama and the voice server may still be starting, so try again every 10 s for 3 minutes.
async function warmUp() {
  const t0 = Date.now();
  let modelOk = false, voiceOk = false;
  while (Date.now() - t0 < 180000 && !(modelOk && voiceOk)) {
    if (!modelOk) {
      try {
        const r = await fetch(`${cfg.ollama.url}/api/generate`, { method: 'POST',
          body: JSON.stringify({ model: mainLocalModel(), keep_alive: cfg.ollama.keepAlive ?? '10m' }), signal: AbortSignal.timeout(120000) });
        if (r.ok) { modelOk = true; console.log(`[warm-up] model ${mainLocalModel()} is loaded (${((Date.now() - t0) / 1000).toFixed(0)} s).`); }
      } catch { /* Ollama not ready yet */ }
    }
    if (!voiceOk) {
      try {
        const ev = cfg.egyptianVoice;
        if (ev?.enabled) await synthesize({ host: ev.host, port: ev.port, voice: null }, 'تمام');   // Karim voice only, no backup
        voiceOk = true; if (ev?.enabled) console.log('[warm-up] voice is ready.');
      } catch { /* voice server not ready yet */ }
    }
    if (!(modelOk && voiceOk)) await new Promise(r => setTimeout(r, 10000));
  }
  if (!modelOk) console.log('[warm-up] the model did not load. The first answer will be slow.');
}

// Seconds of 20 ms frames that are clearly louder than the quiet parts of the same recording.
function voicedSeconds(pcm) {
  const s = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  const frame = 320, levels = [];
  for (let i = 0; i + frame <= s.length; i += frame) {
    let sum = 0;
    for (let j = i; j < i + frame; j++) sum += s[j] * s[j];
    levels.push(Math.sqrt(sum / frame) / 32768);
  }
  if (!levels.length) return 0;
  const quiet = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.1)];
  const limit = Math.max(0.015, quiet * 4);
  return levels.filter(l => l > limit).length * 0.02;
}

// The owner's sign-off after every answer (not after approval questions or errors). Set in config.json "tagline".
function withTagline(result) {
  const tag = cfg.tagline;
  const answer = ['brain', 'local', 'learned', 'search', 'cloud', 'home', 'action'].includes(result.route);
  if (!tag || !answer || !result.reply || result.reply.endsWith(tag)) return result;
  return { ...result, reply: `${result.reply.trimEnd()}\n${tag}` };
}

// A cloud part is "on" when it is enabled in config.json and its key file exists.
async function cloudOn(c) {
  return Boolean(c?.enabled) && await fs.access(path.resolve(baseDir, c.keyFile)).then(() => true, () => false);
}

// data/voice-log/utt-1.wav ... utt-5.wav (the oldest is overwritten). Local only, never sent anywhere.
let uttCount = 0;
async function saveUtterance(pcm) {
  const dir = path.join(baseDir, 'data', 'voice-log');
  await fs.mkdir(dir, { recursive: true });
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24);
  h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  await fs.writeFile(path.join(dir, `utt-${(uttCount++ % 5) + 1}.wav`), Buffer.concat([h, pcm]));
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function openAiReply(result, model, stream, res) {
  let content = result.reply;
  if (result.sources?.length) content += `\n\nSources: ${result.sources.map(s => s.title).join('; ')}`;
  const id = `chatcmpl-${Date.now()}`;
  const created = Math.floor(Date.now() / 1000);
  if (!stream) {
    return json(res, 200, {
      id, object: 'chat.completion', created, model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    });
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const chunk = delta => `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`;
  res.write(chunk({ role: 'assistant', content }));
  res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
  res.end('data: [DONE]\n\n');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  // Only our own page may POST (chat, approve, mode, memory ...). See lib/guard.mjs.
  if (req.method === 'POST' && !sameOrigin(req.headers)) return json(res, 403, { error: 'not allowed' });
  try {
    if (req.method === 'GET' && !url.pathname.startsWith('/api') && !url.pathname.startsWith('/v1')) {
      const name = url.pathname === '/' ? 'index.html' : path.basename(url.pathname);
      const file = path.join(baseDir, 'public', name);
      const body = await fs.readFile(file).catch(() => null);
      if (!body) return json(res, 404, { error: 'not found' });
      // no-cache: the Pi screen's browser must always get the newest page code after an update.
      res.writeHead(200, { 'content-type': TYPES[path.extname(name)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      return res.end(body);
    }

    if (req.method === 'GET' && url.pathname === '/api/status') {
      await brain.ensure();
      const eg = cfg.tts.egyptianTts;
      const [llm, stt, tts, ttsEgyptian] = await Promise.all([
        ollamaStatus(cfg.ollama), portOpen(cfg.stt.host, cfg.stt.port), portOpen(cfg.tts.host, cfg.tts.port),
        eg?.enabled ? portOpen(eg.host, eg.port) : false,
      ]);
      // Details for the status dots (read only, only to services on this computer): which models are warm,
      // the Karim voice, offline Wikipedia, and whether cloud key files exist (never the keys).
      const ev = cfg.egyptianVoice, kw = cfg.facts?.kiwix;
      const kwUrl = kw?.url ? new URL(kw.url) : null;
      const [loaded, karim, kiwixUp] = await Promise.all([
        fetch(`${cfg.ollama.url}/api/ps`, { signal: AbortSignal.timeout(2000) }).then(r => r.json()).then(j => (j.models || []).map(m => m.name)).catch(() => []),
        ev?.enabled ? portOpen(ev.host, ev.port) : null,
        kwUrl ? portOpen(kwUrl.hostname, Number(kwUrl.port) || 80) : null,
      ]);
      const kiwix = kwUrl ? { up: kiwixUp, books: kiwixUp ? Object.values(await kiwixBooks(kw)) : [] } : null;
      return json(res, 200, {
        llm: { ...llm, loaded }, karim, kiwix, brainBuiltAt: brain.builtAt || null,
        stt, tts, ttsEgyptian, brainPages: brain.docs.length,
        cloudTts: await cloudOn(cfg.cloudTts), cloudLlm: await cloudOn(cfg.cloudLlm), cloudStt: await cloudOn(cfg.cloudStt),
        myVoice: await myVoiceState(),
        homeAssistant: Boolean(cfg.homeAssistant.url), search: cfg.search.provider, learnedPages: learned.docs.length,
      });
    }

    // The one Private/Cloud switch. Every open page reads it, so all windows show the real mode.
    if (url.pathname === '/api/mode') {
      if (req.method === 'POST') {
        const origin = req.headers.origin;
        if (origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'not allowed' });
        const b = JSON.parse(await readBody(req, 1000));
        const serverMode = modeSwitch.set(b.mode);
        const client = (req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
        console.log(`[privacy] mode set to ${serverMode} by ${client}`);
        logRequest(req, { path: 'mode', mode: serverMode });
        noteMode(serverMode === 'cloud' ? 'cloud' : 'private');
      }
      return json(res, 200, { mode: cloudSwitchOn() ? 'cloud' : 'private' });
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      const { messages, stream, mode, spoken, speaker } = JSON.parse(await readBody(req));
      noteMode(mode);
      const opts = { mode: isCloud(mode) ? 'cloud' : 'private', spoken: Boolean(spoken),
        speaker: ['man', 'woman', 'child'].includes(speaker) ? speaker : 'unknown' };
      const t0 = Date.now();
      if (!stream) {
        const r = withTagline(await assistant.handle(messages || [], null, opts));
        logRequest(req, { path: 'chat', mode: opts.mode, asked: mode, by: r.by, route: r.route, totalMs: Date.now() - t0 });
        return json(res, 200, r);
      }
      // Streaming: one JSON object per line. {"delta": "..."} while the model writes, then {"done": true, ...result}.
      res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-cache' });
      let firstMs = null;
      try {
        let streamed = false;
        const result = await assistant.handle(messages || [], d => { if (firstMs === null) firstMs = Date.now() - t0; streamed = true; res.write(JSON.stringify({ delta: d }) + '\n'); }, opts);
        const final = withTagline(result);
        if (streamed && final.reply !== result.reply) res.write(JSON.stringify({ delta: final.reply.slice(result.reply.length) }) + '\n');
        res.end(JSON.stringify({ done: true, ...final }) + '\n');
        logRequest(req, { path: 'chat', mode: opts.mode, asked: mode, by: final.by, route: final.route, model: final.model, firstMs, totalMs: Date.now() - t0 });
      } catch (err) {
        res.end(JSON.stringify({ done: true, error: err.message }) + '\n');
        logRequest(req, { path: 'chat', mode: opts.mode, asked: mode, error: err.message, firstMs, totalMs: Date.now() - t0 });
      }
      return;
    }

    // The page is about to listen 3.5 s for a spoken yes/no to this card: a one-time token for that answer.
    if (req.method === 'POST' && url.pathname === '/api/approval-window') {
      const { id } = JSON.parse(await readBody(req));
      const token = assistant.openVoiceWindow(String(id || ''));
      return token ? json(res, 200, { token }) : json(res, 404, { error: 'That request is no longer open.' });
    }
    if (req.method === 'POST' && url.pathname === '/api/approve') {
      const { id, approve, mode, voice, windowToken } = JSON.parse(await readBody(req));
      const t0 = Date.now();
      // voice: the yes/no came from the 3.5 s listening window, not a tap. In Private mode it needs that window's token.
      const r = await assistant.decide(id, Boolean(approve), { cloud: isCloud(mode), byVoice: Boolean(voice), windowToken: String(windowToken || '') });
      logRequest(req, { path: 'approve', mode: cloudSwitchOn() ? 'cloud' : 'private', approved: Boolean(approve), by: r.by, route: r.route, totalMs: Date.now() - t0 });
      return json(res, 200, r);
    }

    if (req.method === 'POST' && url.pathname === '/api/stt') {
      const pcm = await readBody(req);
      if (url.searchParams.get('wake') !== '1') logRequest(req, { path: 'stt', asked: url.searchParams.get('mode'), mode: cloudSwitchOn() && url.searchParams.get('mode') === 'cloud' ? 'cloud' : 'private' });
      if (pcm.length < 3200) return json(res, 200, { text: '' });
      // Wake-word listening: the room sound ALWAYS stays on this computer (local Whisper, also in Cloud mode),
      // and it is NOT saved. Only a piece that starts with one of your wake words is used.
      // Whisper listens in the page's "I speak" language: Arabic mode writes "يا رفيق" well ("يا رفيقى، الساعة كم؟"),
      // English mode wrote it as "Yeah, Rafiq" and "Hey Rafiq" as "Hey. Roughly." (test with Rafiq's voice, 9 Dec).
      if (url.searchParams.get('wake') === '1') {
        if (voicedSeconds(pcm) < 0.2) return json(res, 200, { wake: false, rest: '', heard: '' });
        const hear = async l => { const t = await transcribe({ ...cfg.stt, language: l }, pcm, 16000); return HALLUCINATIONS.some(h => h.test(t)) ? '' : t; };
        // ONE Whisper pass only (speed). English mode writes the name well ("Hey Evie"), and it still writes
        // an Arabic command in Arabic ("Hey Evie، نور المكتب"). A second pass made each check 4-5 s slower.
        const heard = await hear(url.searchParams.get('lang') === 'en' ? 'en' : 'ar'), hit = matchWake(heard);
        const rest = hit?.rest || '';
        console.log(`[wake] ${hit ? 'WAKE' : 'no'}: "${heard.slice(0, 80)}"`);
        return json(res, 200, { wake: Boolean(hit), rest, heard, speaker: guessSpeaker(pcm, 16000) });
      }
      // Less than 0.4 s of real voice: noise or a cough. Whisper invents words from that, so skip it.
      if (voicedSeconds(pcm) < 0.4) return json(res, 200, { text: '', by: 'none', speaker: guessSpeaker(pcm, 16000) });
      // Language from the page switch: "en", "ar", or "" (auto). Auto can mistake Egyptian Arabic for Turkish.
      const lang = ['en', 'ar'].includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : cfg.stt.language;
      // Keep the last few spoken sentences on this computer, to test speech recognition with the real voice.
      await saveUtterance(pcm).catch(() => {});
      console.log(`Heard ${(pcm.length / 32000).toFixed(1)} s from microphone: "${(url.searchParams.get('mic') || 'unknown').slice(0, 80)}"`);
      // Cloud hearing (ElevenLabs Scribe) first, in Cloud mode only (the audio leaves this computer). Local Whisper is the backup.
      let text = null, by = 'local';
      if (isCloud(url.searchParams.get('mode')) && cfg.cloudStt?.enabled) {
        try { text = await gate.scribe(pcm, lang); if (text !== null) by = 'scribe'; }
        catch (err) { console.log(`Scribe failed (${err.message}), using local Whisper.`); text = null; }
      }
      if (text === null) text = await transcribe({ ...cfg.stt, language: lang }, pcm, 16000);
      // Auto may pick a wrong language (Egyptian Arabic heard as Norwegian or Turkish). We only expect Arabic or
      // English: if the text is neither, listen again as Arabic.
      if (!lang && text && !/^[\s؀-ۿ٠-٩A-Za-z0-9.,!?'"%:;()-]*$/.test(text)) {
        let again = null;
        if (by === 'scribe') { try { again = await gate.scribe(pcm, 'ar'); } catch { again = null; } }
        text = again ?? await transcribe({ ...cfg.stt, language: 'ar' }, pcm, 16000);
      }
      // Whisper sometimes "hears" video subtitles in silence or noise. Drop those phrases.
      if (HALLUCINATIONS.some(h => h.test(text))) text = '';
      // Local guess of the speaker (man, woman, child) from the voice pitch, for the grammar of the answer.
      return json(res, 200, { text, by, speaker: guessSpeaker(pcm, 16000) });
    }

    if (req.method === 'POST' && url.pathname === '/api/tts') {
      const { text, voice, mode } = JSON.parse(await readBody(req));
      const audio = await cachedSpeak(stripMarks(String(text || '')).slice(0, 2000), voice, mode);   // no direction marks to any voice engine
      res.writeHead(200, { 'content-type': 'audio/wav' });
      return res.end(audio);
    }

    // OpenAI-style speech: voice ids from config are used, any other name (like "alloy") means the default voice.
    if (req.method === 'POST' && url.pathname === '/v1/audio/speech') {
      const body = JSON.parse(await readBody(req));
      const input = String(body.input || '').slice(0, 4096);
      if (!input.trim()) return json(res, 400, { error: { message: 'input is empty' } });
      const audio = await speakWav(input, body.voice, body.mode);   // no mode = private (Piper)
      if (body.response_format === 'pcm') {
        res.writeHead(200, { 'content-type': 'audio/pcm' });
        return res.end(audio.subarray(44));
      }
      res.writeHead(200, { 'content-type': 'audio/wav' }); // other formats (mp3, opus...) are sent as WAV too
      return res.end(audio);
    }

    if (req.method === 'GET' && url.pathname === '/v1/audio/voices') {
      return json(res, 200, { voices: cfg.tts.voices.map(v => v.id), default: cfg.tts.voice });
    }

    // OpenAI-style transcription: multipart upload, WAV only.
    if (req.method === 'POST' && url.pathname === '/v1/audio/transcriptions') {
      const { fields, files } = parseMultipart(await readBody(req), req.headers['content-type']);
      const file = files.file;
      if (!file) return json(res, 400, { error: { message: 'missing "file" field' } });
      let wav;
      try { wav = parseWav(file.data); }
      catch (e) { return json(res, 415, { error: { message: `Unsupported audio: ${e.message}. Please send a WAV file (PCM 16-bit).` } }); }
      const pcm = pcmBuffer(resample(wav.samples, wav.rate, 16000));
      const text = pcm.length < 3200 ? '' : cleanTranscript(await transcribe({ ...cfg.stt, language: pickLanguage(fields.language) }, pcm, 16000));
      if (fields.response_format === 'text') {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end(text);
      }
      return json(res, 200, { text });
    }

    // ElevenLabs credit. A cloud call, so it only runs for the Cloud mode of the page.
    if (req.method === 'GET' && url.pathname === '/api/credit') {
      if (!isCloud(url.searchParams.get('mode'))) return json(res, 200, { available: false, reason: 'private mode' });
      return json(res, 200, await gate.credit(url.searchParams.get('fresh') === '1'));
    }

    // Long-term memory. The page is only served on this computer (127.0.0.1); the facts never leave it from here.
    if (req.method === 'GET' && url.pathname === '/api/memory') {
      return json(res, 200, { facts: await memory.list() });
    }
    if (req.method === 'POST' && url.pathname === '/api/memory') {
      // Only our own page may change the memory (another web site open in the browser may not).
      const origin = req.headers.origin;
      if (origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'not allowed' });
      const b = JSON.parse(await readBody(req, 10000));
      try {
        if (b.id && b.delete) await memory.remove(String(b.id));
        else if (b.id) await memory.update(String(b.id), b);
        else await memory.add(b.text, b.cloud);
        return json(res, 200, { facts: await memory.list() });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/learned') {
      return json(res, 200, { pages: await listLearned(learnedDir) });
    }

    // Stage timers from the page: one line per turn in data/timings.jsonl (speed check).
    if (req.method === 'POST' && url.pathname === '/api/timing') {
      const t = JSON.parse(await readBody(req, 10000));
      const line = JSON.stringify({ at: new Date().toISOString(), ...t }) + '\n';
      await fs.appendFile(path.join(baseDir, 'data', 'timings.jsonl'), line).catch(() => {});
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/wake-words') {
      return json(res, 200, { words: wakeWords, defaults: DEFAULT_WAKE_WORDS });
    }
    if (req.method === 'POST' && url.pathname === '/api/wake-words') {
      const words = cleanWakeWords(JSON.parse(await readBody(req, 4000)).words);
      if (!words) return json(res, 400, { error: 'Give 1 to 10 wake words, each up to 4 words.' });
      await writeFileAtomic(wakeFile, JSON.stringify({ words }, null, 2));
      wakeWords = words; setWakeWords(words);
      console.log(`[wake] new wake words: ${words.join(' | ')}`);
      return json(res, 200, { words });
    }

    if (req.method === 'GET' && url.pathname === '/api/voices') {
      // "My voice" is local, so it is offered in both lists.
      const mine = [{ id: CLEAR_VOICE, label: 'Karim — Egyptian (Arabic + English)' }, ...(cfg.myVoice?.enabled ? [{ id: MY_VOICE, label: 'My voice (local, from my recording)' }] : [])];
      return json(res, 200, {
        voices: [...mine, ...cfg.tts.voices], default: cfg.tts.voice,
        cloudVoices: [...mine, ...(cfg.cloudTts?.voices || [])], cloudDefault: cfg.cloudTts?.voiceId,
        myVoice: await myVoiceState(),
        endSilenceMs: Number(cfg.listening?.endSilenceMs) || 800,
      });
    }

    if (req.method === 'GET' && (url.pathname === '/v1' || url.pathname === '/v1/')) {
      // /v1 is a base URL for apps, not a page. Show what is here.
      return json(res, 200, {
        info: 'OpenAI-style API of the home assistant. Use this as the base URL in other apps.',
        endpoints: ['GET /v1/models', 'POST /v1/chat/completions', 'POST /v1/audio/transcriptions (WAV)',
          'POST /v1/audio/speech', 'GET /v1/audio/voices'],
      });
    }

    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return json(res, 200, { object: 'list', data: [{ id: 'home-assistant-router', object: 'model', owned_by: 'local' }] });
    }

    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
      const body = JSON.parse(await readBody(req));
      const msgs = (body.messages || []).map(m => ({
        role: m.role,
        content: Array.isArray(m.content) ? m.content.map(p => p.text || '').join(' ') : String(m.content ?? ''),
      }));
      const result = await assistant.handle(msgs, null, { mode: isCloud(body.mode) ? 'cloud' : 'private' });
      return openAiReply(result, body.model || 'home-assistant-router', Boolean(body.stream), res);
    }

    json(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(`[server] ${req.method} ${url.pathname}:`, err.message);
    if (!res.headersSent) json(res, 500, { error: err.message });
    else res.end();
  }
});

server.listen(cfg.port, cfg.host, () => {
  console.log(`Assistant is ready: http://${cfg.host}:${cfg.port}`);
  // Every 30 days the saved answers go into the brain wiki (owner's wish). See lib/brainpush.mjs.
  if (cfg.brainPush?.enabled) scheduleBrainPush({ learnedDir, wikiDir: cfg.brainDir, pushedDir: path.join(baseDir, 'data', 'learned-pushed'),
    stateFile: path.join(baseDir, 'data', 'brain-push.json'), days: cfg.brainPush.days || 30, onPushed: () => { brain.builtAt = 0; learned.builtAt = 0; } });
  // One copy a day of memory, notes, saved answers and settings in data/backups/ (newest 7 days kept).
  backupData(baseDir).then(d => d && console.log(`[backup] saved ${path.relative(baseDir, d)}`)).catch(err => console.log(`[backup] failed: ${err.message}`));
  warmUp().catch(() => {});
  gate.edgeWorker().catch(() => {});   // start the clear-voice helper now, so the first answer speaks sooner
  // The owner's own voice is the default voice: load it right away (it takes about 1.5 minutes).
  if (cfg.myVoice?.enabled) startMyVoice().catch(err => console.log(`[my voice] could not start: ${err.message}`));
});
