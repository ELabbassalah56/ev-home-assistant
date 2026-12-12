// Privacy gate: the ONLY module that sends data out of the local network.
// It redacts text, writes an audit line for each outbound call, and treats web text as data.
import fs from 'node:fs/promises';
import path from 'node:path';
import { today } from './dates.mjs';

const PATTERNS = [
  ['EMAIL', /[\w.+-]+@[\w-]+\.[\w.-]+/g],
  ['IBAN', /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?\b/g],
  ['PHONE', /(?:\+|00)\d[\d\s/-]{7,}\d|\b0\d{2,5}[\s/-]?\d{4,}\b/g],
  ['ADDRESS', /\b[A-ZÄÖÜ][\wäöüß-]*(?:straße|strasse|str\.|weg|gasse|platz|allee|street|road|avenue)\s+\d+[a-z]?\b/gi],
  ['NUMBER', /\b\d{6,}\b/g],
];

export function redact(text, names = []) {
  const map = [];
  let out = text;
  const put = (label, value) => {
    let i = map.findIndex(m => m.value === value);
    if (i < 0) { map.push({ value, token: `[${label}_${map.length + 1}]` }); i = map.length - 1; }
    return map[i].token;
  };
  for (const [label, re] of PATTERNS) out = out.replace(re, v => put(label, v));
  for (const name of names) {
    if (!name) continue;
    out = out.replace(new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), v => put('NAME', v));
  }
  return { text: out, map, changed: map.length > 0 };
}

export function restore(text, map) {
  let out = text;
  for (const m of map) out = out.split(m.token).join(m.value);
  return out;
}

export class Gate {
  constructor(cfg, baseDir) {
    this.cfg = cfg;
    this.baseDir = baseDir;
    this.auditFile = path.resolve(baseDir, cfg.auditFile);
  }

  async audit(entry) {
    await fs.mkdir(path.dirname(this.auditFile), { recursive: true });
    const line = JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n';
    await fs.appendFile(this.auditFile, line, 'utf8');
  }

  async cloudCallsThisMonth() {
    try {
      const month = new Date().toISOString().slice(0, 7);
      const lines = (await fs.readFile(this.auditFile, 'utf8')).split('\n');
      return lines.filter(l => l.includes('"destination":"cloud"') && l.includes(`"time":"${month}`)).length;
    } catch { return 0; }
  }

  // Public tier: only the (already redacted) query leaves the network.
  async webSearch(query) {
    const { provider, searxngUrl } = this.cfg.search;
    let results = [];
    if (provider === 'searxng') {
      await this.audit({ tier: 'public', destination: `searxng:${searxngUrl}`, text: query });
      const r = await fetch(`${searxngUrl}/search?format=json&q=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`SearXNG answered ${r.status}`);
      const j = await r.json();
      results = (j.results || []).slice(0, 5).map(x => ({ title: x.title, url: x.url, snippet: x.content || '' }));
    } else {
      await this.audit({ tier: 'public', destination: 'html.duckduckgo.com', text: query });
      const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (local-assistant)' },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`DuckDuckGo answered ${r.status}`);
      results = parseDuckDuckGo(await r.text());
    }
    return results;
  }

  // Sanitized tier: redacted text only, no history, no brain notes.
  async cloudAsk(redactedText) {
    const keyPath = path.resolve(this.baseDir, this.cfg.cloud.keyFile);
    let key;
    try { key = (await fs.readFile(keyPath, 'utf8')).trim(); } catch {
      throw new Error(`no Claude API key. Put it in ${keyPath}`);
    }
    if ((await this.cloudCallsThisMonth()) >= this.cfg.cloud.monthlyLimit) {
      throw new Error('the monthly cloud limit is reached');
    }
    await this.audit({ tier: 'sanitized', destination: 'cloud', model: this.cfg.cloud.model, text: redactedText });
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: this.cfg.cloud.model,
        max_tokens: 1024,
        system: 'Answer in short, simple English. Placeholders like [NAME_1] stand for private values; keep them unchanged.',
        messages: [{ role: 'user', content: redactedText }],
      }),
      signal: AbortSignal.timeout(60000),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`Claude API error: ${j.error?.message || r.status}`);
    return (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  }
}

async function readKey(baseDir, file) {
  try { return (await fs.readFile(path.resolve(baseDir, file), 'utf8')).trim() || null; } catch { return null; }
}

// Web search through Groq (gpt-oss with its built-in browser search). DuckDuckGo now blocks automated searches.
// Only the approved query is sent. Returns { answer, sources: [{title, url}] }, or null when there is no key.
// The system prompt for a Groq web search answer. date: today() from dates.mjs. previous: what the user already heard.
export function searchPrompt(arabic, date, previous = '') {
  const lines = [
    `Today is ${date.weekdayEn} ${date.en}. Search the web, then answer only from what you found.`,
    `Answer ${arabic ? 'in natural, everyday Egyptian colloquial Arabic' : 'in plain English'}, as ONE spoken paragraph of 40 to 70 words with the 3 or 4 most important points. No intro, no sign-off.`,
    'Give the date of each event. Prefer news from the last 48 hours; if an event is older, say when it happened.',
    'Keep names, numbers and groups exactly as the sources say them; do not generalise (for example "student applicants" stays "student applicants", not "citizens").',
    'Plain text for speech: no lists, no markdown, no links, no brackets.',
  ];
  if (previous) lines.push(`The user already heard this answer. Do not repeat these events; give other news, or say briefly that there is nothing new:\n"""${previous}"""`);
  return lines.join('\n');
}

// Answer style (owner's choice 9 Dec): one spoken paragraph of 40-70 words, each point with its date, recent news
// first, exact names and groups. opts.previous: the answer the user already heard (a follow-up must not repeat it).
Gate.prototype.groqSearch = async function groqSearch(query, arabic, opts = {}) {
  const s = this.cfg.search;
  const key = await readKey(this.baseDir, s.keyFile || this.cfg.cloudLlm.keyFile);
  if (!key) return null;
  await this.audit({ tier: 'public', destination: 'api.groq.com (browser_search)', text: query });
  const ask = model => fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model, tools: [{ type: 'browser_search' }], tool_choice: 'required', reasoning_effort: 'low',
      messages: [
        { role: 'system', content: searchPrompt(arabic, today(new Date(), this.cfg.timeZone), opts.previous) },
        { role: 'user', content: query },
      ],
    }),
    signal: AbortSignal.timeout(40000),
  });
  let r = await ask(s.model || 'openai/gpt-oss-120b');
  // Too many searches in one minute (Groq limits tokens per minute per model): try the smaller model once.
  if (r.status === 429) r = await ask(s.fallbackModel || 'openai/gpt-oss-20b');
  if (!r.ok) throw new Error(`Groq search answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const m = (await r.json()).choices?.[0]?.message || {};
  const sources = [];
  for (const t of m.executed_tools || []) for (const x of t.search_results?.results || []) {
    if (x.url && !sources.some(y => y.url === x.url)) sources.push({ title: x.title || x.url, url: x.url, text: String(x.content || x.snippet || '').slice(0, 3000) });
  }
  return { answer: String(m.content || '').replace(/\*\*/g, '').replace(/【[^】]*】/g, '').replace(/\s+([.,،])/g, '$1').trim(), sources: sources.slice(0, 5) };
};

// Cloud answers: Claude (owner's choice C). Streams text pieces to onDelta. Returns null when there is no key.
// messages: [{role: system|user|assistant, content}]. System lines become the Claude system prompt.
Gate.prototype.claudeStream = async function claudeStream(messages, onDelta) {
  const c = this.cfg.cloudLlm;
  const key = await readKey(this.baseDir, c.keyFile);
  if (!key) return null;
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  // Claude needs user/assistant turns that alternate and start with the user.
  const turns = [];
  for (const m of messages.filter(m => m.role !== 'system')) {
    const last = turns[turns.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + m.content;
    else if (turns.length || m.role === 'user') turns.push({ role: m.role, content: m.content });
  }
  await this.audit({ tier: 'llm-cloud', destination: 'api.anthropic.com', model: c.model, text: turns.at(-1)?.content });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: c.model, max_tokens: 600, system, messages: turns, stream: true }),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error(`Claude answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const dec = new TextDecoder();
  let buf = '', full = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const ev = JSON.parse(line.slice(5));
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { full += ev.delta.text; onDelta?.(ev.delta.text); }
      if (ev.type === 'error') throw new Error(ev.error?.message || 'Claude stream error');
    }
  }
  return full.trim();
};

// Cloud answers through any OpenAI-style API (Gemini, Groq, OpenRouter...). Streams pieces to onDelta.
// Returns null when there is no key. System lines are kept as system messages.
// opts.effort: 'low' (default, fast) or 'medium' (architecture brainstorm: thinks more, a few seconds slower).
Gate.prototype.openaiStream = async function openaiStream(messages, onDelta, opts = {}) {
  const c = this.cfg.cloudLlm;
  const key = await readKey(this.baseDir, c.keyFile);
  if (!key) return null;
  // Merge all system lines into one first message; some APIs accept only one.
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const rest = messages.filter(m => m.role !== 'system');
  await this.audit({ tier: 'llm-cloud', destination: new URL(c.baseUrl).hostname, model: c.model, text: rest.at(-1)?.content });
  // Free plans are often busy. Try each model in order; give each one a short time to start answering.
  const models = [c.model, ...(c.fallbackModels || [])];
  let r = null, lastErr = null;
  for (const model of models) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), (c.firstAnswerSeconds || 10) * (opts.effort === 'medium' ? 3 : 1) * 1000);
    try {
      r = await fetch(`${c.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        // gpt-oss models think first; "low" keeps them fast. Qwen3: no thinking.
        body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, ...rest], stream: true, max_tokens: opts.effort === 'medium' ? 3000 : 800, temperature: 0.4,
          ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: opts.effort || 'low' } : model.startsWith('qwen/') && c.provider === 'groq' ? { reasoning_effort: 'none' } : {}) }),
        signal: ctrl.signal,
      });
      if (r.ok) { clearTimeout(timer); break; }
      lastErr = new Error(`${c.provider} ${model} answered ${r.status}: ${(await r.text()).slice(0, 120)}`);
    } catch (err) {
      lastErr = new Error(`${c.provider} ${model}: ${err.name === 'AbortError' ? 'no answer in time' : err.message}`);
    }
    clearTimeout(timer);
    r = null;
  }
  if (!r) throw lastErr;
  const dec = new TextDecoder();
  let buf = '', full = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:') || line === 'data: [DONE]') continue;
      const piece = JSON.parse(line.slice(5)).choices?.[0]?.delta?.content;
      if (piece) { full += piece; onDelta?.(piece); }
    }
  }
  return full.trim();
};

// Picks the cloud answer API from config.json: "anthropic" or any OpenAI-style provider.
Gate.prototype.cloudChatStream = function cloudChatStream(messages, onDelta, opts = {}) {
  return this.cfg.cloudLlm.provider === 'anthropic' ? this.claudeStream(messages, onDelta) : this.openaiStream(messages, onDelta, opts);
};

// Cloud hearing: ElevenLabs Scribe. pcm = 16 kHz 16-bit mono. Returns text, or null when there is no key.
// Cloud hearing on Groq: open-source Whisper large-v3 (fast). pcm = 16 kHz 16-bit mono. Returns text.
Gate.prototype.groqStt = async function groqStt(key, pcm, language) {
  const c = this.cfg.cloudStt;
  await this.audit({ tier: 'stt-cloud', destination: 'api.groq.com', seconds: +(pcm.length / 32000).toFixed(1), text: '(audio)' });
  const form = new FormData();
  form.append('model', c.model);
  if (language === 'ar' || language === 'en') form.append('language', language);
  // A short hint about the speech style helps Whisper write Egyptian words, and English words in English.
  form.append('prompt', 'دردشة مصرية فيها كلمات English زي meeting, project, architecture, mermaid diagram, MD file, application, laptop, TV, Raspberry Pi, action.');
  form.append('response_format', 'json');
  form.append('file', new Blob([pcmToWav(pcm, 16000)], { type: 'audio/wav' }), 'speech.wav');
  const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`Groq Whisper answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()).text || '').trim();
};

Gate.prototype.scribe = async function scribe(pcm, language) {
  const c = this.cfg.cloudStt;
  const key = await readKey(this.baseDir, c.keyFile);
  if (!key) return null;
  if (c.provider === 'groq') return this.groqStt(key, pcm, language);
  await this.audit({ tier: 'stt-cloud', destination: 'api.elevenlabs.io', seconds: +(pcm.length / 32000).toFixed(1), text: '(audio)' });
  const form = new FormData();
  form.append('model_id', c.model);
  if (language) form.append('language_code', language === 'ar' ? 'ara' : language === 'en' ? 'eng' : language);
  form.append('tag_audio_events', 'false');
  form.append('file', new Blob([pcmToWav(pcm, 16000)], { type: 'audio/wav' }), 'speech.wav');
  const r = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
    method: 'POST', headers: { 'xi-api-key': key }, body: form, signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Scribe answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()).text || '').trim();
};

// Cloud voice: Microsoft Edge read-aloud (free, unofficial, no key) through voice/edge_say.py. Returns a WAV buffer.
Gate.prototype.edgeSpeak = async function edgeSpeak(text, voice) {
  await this.audit({ tier: 'tts-cloud', destination: 'speech.platform.bing.com', voice, chars: text.length, text });
  const w = await this.edgeWorker();
  const id = String(++w.next);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { w.waiting.delete(id); reject(new Error('no answer in 20 s')); }, 20000);
    w.waiting.set(id, { resolve, reject, timer });
    w.p.stdin.write(JSON.stringify({ id, text, voice }) + '\n');
  });
};

// One Python process stays running for the Edge voice (saves about 1 s for every sentence).
Gate.prototype.edgeWorker = async function edgeWorker() {
  if (this._edge && this._edge.p.exitCode === null) return this._edge;
  const { spawn } = await import('node:child_process');
  const py = path.join(this.baseDir, '.venv', 'Scripts', 'python.exe');
  const p = spawn(py, [path.join(this.baseDir, 'voice', 'edge_say.py'), '--serve'], { windowsHide: true });
  const w = { p, next: 0, waiting: new Map(), buf: '' };
  const failAll = msg => { for (const [, x] of w.waiting) { clearTimeout(x.timer); x.reject(new Error(msg)); } w.waiting.clear(); };
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', d => {
    w.buf += d;
    let nl;
    while ((nl = w.buf.indexOf('\n')) >= 0) {
      const line = w.buf.slice(0, nl); w.buf = w.buf.slice(nl + 1);
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      const x = w.waiting.get(msg.id); if (!x) continue;
      w.waiting.delete(msg.id); clearTimeout(x.timer);
      if (msg.wav) x.resolve(Buffer.from(msg.wav, 'base64')); else x.reject(new Error(msg.error || 'no audio'));
    }
  });
  p.stderr.on('data', () => {});
  p.on('error', e => failAll(e.message));
  p.on('close', code => failAll(`Edge voice process stopped (${code})`));
  this._edge = w;
  return w;
};

// Cloud voice: ElevenLabs text-to-speech. The answer text leaves the network (the user chose this).
// Returns a WAV buffer, or null when there is no key file (then the local voice speaks).
Gate.prototype.cloudSpeak = async function cloudSpeak(text, voiceId) {
  const c = { ...this.cfg.cloudTts, voiceId: voiceId || this.cfg.cloudTts.voiceId };
  let key;
  try { key = (await fs.readFile(path.resolve(this.baseDir, c.keyFile), 'utf8')).trim(); } catch { return null; }
  if (!key) return null;
  if ((await this.cloudCharsThisMonth()) + text.length > c.monthlyCharLimit) throw new Error('monthly character limit reached');
  await this.audit({ tier: 'tts-cloud', destination: 'api.elevenlabs.io', chars: text.length, text });
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${c.voiceId}?output_format=pcm_24000`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/pcm' },
    body: JSON.stringify({ text, model_id: c.model }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`ElevenLabs answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return pcmToWav(fadeEdges(Buffer.from(await r.arrayBuffer()), 24000), 24000);
};

// 10 ms fade in and out, so the joins between spoken parts do not click.
function fadeEdges(pcm, rate) {
  const s = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  const n = Math.min(Math.floor(rate / 100), Math.floor(s.length / 2));
  for (let i = 0; i < n; i++) {
    const g = i / n;
    s[i] = Math.round(s[i] * g);
    s[s.length - 1 - i] = Math.round(s[s.length - 1 - i] * g);
  }
  return pcm;
}

Gate.prototype.cloudCharsThisMonth = async function cloudCharsThisMonth() {
  try {
    const month = new Date().toISOString().slice(0, 7);
    let sum = 0;
    for (const l of (await fs.readFile(this.auditFile, 'utf8')).split('\n')) {
      if (l.includes('"tier":"tts-cloud"') && l.includes(`"time":"${month}`)) sum += JSON.parse(l).chars || 0;
    }
    return sum;
  } catch { return 0; }
};

function pcmToWav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

function decodeEntities(s) {
  return s.replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function parseDuckDuckGo(html) {
  const out = [];
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && out.length < 5) {
    let url = m[1];
    const u = url.match(/uddg=([^&]+)/);
    if (u) url = decodeURIComponent(u[1]);
    out.push({ title: decodeEntities(m[2]), url, snippet: decodeEntities(m[3]) });
  }
  return out;
}

// ElevenLabs credit: characters used this period. Cached for 60 s. The key is never returned.
// Returns { available: false } with no key or on an error.
Gate.prototype.credit = async function credit(fresh = false) {
  const c = this.cfg.cloudTts;
  const now = Date.now();
  const age = now - (this.creditCache?.at || 0);
  if (this.creditCache && age < (fresh ? 5_000 : 60_000)) return this.creditCache.value;
  const key = c ? await readKey(this.baseDir, c.keyFile) : null;
  if (!key) return { available: false };
  let value;
  try {
    await this.audit({ tier: 'credit-cloud', destination: 'api.elevenlabs.io', text: '(credit check)' });
    const r = await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`answered ${r.status}`);
    const j = await r.json();
    value = {
      available: true, used: j.character_count, limit: j.character_limit, reset: j.next_character_count_reset_unix,
      resetDate: j.next_character_count_reset_unix ? new Date(j.next_character_count_reset_unix * 1000).toISOString().slice(0, 10) : null,
    };
  } catch (err) {
    value = { available: false, error: `ElevenLabs ${err.message}` };
  }
  this.creditCache = { at: now, value };
  return value;
};
