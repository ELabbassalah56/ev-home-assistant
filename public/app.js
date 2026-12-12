// Chat page: typed or spoken input, spoken answers, approval cards.
// Private mode: audio, text and speech stay on this computer. Cloud mode: the server may use Scribe, Gemini and ElevenLabs.
const $ = id => document.getElementById(id);
const log = $('log'), input = $('input');
const history = [];
let busy = false;
// Mode: always Private when the page loads. It is never saved, so a reload always goes back to Private.
let mode = 'private';

// Each window gets a short id; the server log shows which window asked (to find a second, hidden window).
const TAB_ID = Math.random().toString(36).slice(2, 8);
const plainFetch = window.fetch.bind(window);
window.fetch = (u, o = {}) => (typeof u === 'string' && u.startsWith('/api/'))
  ? plainFetch(u, { ...o, headers: { ...(o.headers || {}), 'x-ev-tab': TAB_ID } }) : plainFetch(u, o);

// The server holds the one real Private/Cloud switch (all windows share it). The page asks the server to
// change it, and shows what the server says.
async function chooseMode(m) {
  try {
    const r = await (await fetch('/api/mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: m }) })).json();
    setMode(r.mode);
  } catch { setMode('private'); }
}
async function syncMode() {
  try {
    const r = await (await fetch('/api/mode')).json();
    if (r.mode !== mode) setMode(r.mode);
  } catch { if (mode !== 'private') setMode('private'); }
}
setInterval(syncMode, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncMode(); });

function setMode(m) {
  mode = m === 'cloud' ? 'cloud' : 'private';
  document.body.classList.toggle('cloud', mode === 'cloud');
  $('modePrivate').classList.toggle('on', mode === 'private');
  $('modeCloud').classList.toggle('on', mode === 'cloud');
  $('modeBadge').textContent = mode === 'cloud' ? 'Cloud · sends data out' : 'Private · on this computer';
  $('credit').hidden = mode !== 'cloud';
  if (mode === 'cloud') refreshCredit(); else speech.stop();
  if (typeof fillVoices === 'function') fillVoices();
}

// ElevenLabs credit, only in Cloud mode. Amber above 80% used.
async function refreshCredit(fresh = false) {
  $('credit').hidden = true; return;   // ElevenLabs is not used any more (your own voice speaks)
  try {
    const c = await (await fetch(`/api/credit?mode=cloud${fresh ? '&fresh=1' : ''}`)).json();
    if (mode !== 'cloud') return;
    const el = $('credit');
    if (!c.available) { el.textContent = 'ElevenLabs credit: not available'; el.classList.remove('high'); return; }
    const n = v => Number(v).toLocaleString('en-US');
    el.textContent = `ElevenLabs credit: ${n(c.used)} / ${n(c.limit)}${c.resetDate ? ` (resets ${c.resetDate})` : ''}`;
    el.classList.toggle('high', c.used / c.limit > 0.8);
  } catch { /* server down */ }
}

function setState(t) { $('state').textContent = t; }
// "Failed to fetch" means the page could not reach Rafiq's server (it stopped or is starting again).
function friendlyError(e) {
  return e instanceof TypeError && /fetch|network|load failed/i.test(e.message)
    ? 'Rafiq is not reachable right now. It may be restarting: wait a few seconds and try again. | رفيق مش متاح دلوقتي، ممكن يكون بيعيد التشغيل. استنى ثواني وجرب تاني.'
    : e.message;
}

// ---------- Speed check: stage timers ----------
// Each turn: end of speech -> text ready (ears) -> first word (brain) -> first sound (mouth).
// The times show under the answer and go to data/timings.jsonl on this computer.
let turn = null;
const now = () => performance.now();
function turnMark(name) { if (turn && turn[name] == null) turn[name] = now(); }
function turnReport(route) {
  if (!turn || turn.reported) return;
  turn.reported = true;
  const t0 = turn.speechEnd ?? turn.sent;
  const s = v => (v == null ? null : Math.round(v - t0) / 1000);
  const r = { input: turn.speechEnd != null ? 'voice' : 'text', mode, route,
    ears: turn.speechEnd != null && turn.sttDone != null ? Math.round(turn.sttDone - turn.speechEnd) / 1000 : null,
    firstWord: s(turn.firstWord), firstSound: s(turn.firstSound), total: s(turn.done) };
  const parts = [r.ears != null && `ears ${r.ears.toFixed(1)} s`, r.firstWord != null && `first word ${r.firstWord.toFixed(1)} s`,
    r.firstSound != null && `first sound ${r.firstSound.toFixed(1)} s`].filter(Boolean);
  const metas = log.querySelectorAll('.msg.ai .meta');
  const m = metas[metas.length - 1];
  if (m && parts.length) { const t = document.createElement('div'); t.className = 'timing'; t.textContent = '⏱ ' + parts.join(' · '); m.after(t); }
  fetch('/api/timing', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(r) }).catch(() => {});
}

// ---------- Instant sound ----------
// A short soft tone plays at once (no network, no model): "I listen" (up) and "I heard you" (down).
function earcon(up) {
  try {
    const ctx = getAudioCtx();
    const o = ctx.createOscillator(), g = ctx.createGain();
    const t = ctx.currentTime;
    o.type = 'sine';
    o.frequency.setValueAtTime(up ? 660 : 880, t);
    o.frequency.linearRampToValueAtTime(up ? 880 : 660, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g); g.connect(ctx.destination);
    o.start(t); o.stop(t + 0.2);
  } catch { /* no audio yet */ }
}

function addMsg(role, text, res = {}) {
  const div = document.createElement('div');
  div.className = `msg ${role === 'user' ? 'me' : 'ai'}`;
  div.dir = /[؀-ۿ]/.test(text) ? 'rtl' : 'ltr';
  div.textContent = Mizaj.wrapBidi(text);   // English runs shown in the right order (mizaj); Copy and Save use the plain text
  if (res.sources?.length) {
    const s = document.createElement('div');
    s.className = 'sources';
    for (const src of res.sources) {
      const el = document.createElement(src.ref.startsWith('http') ? 'a' : 'span');
      el.textContent = src.title;
      el.title = src.ref;
      if (el.tagName === 'A') { el.href = src.ref; el.target = '_blank'; el.rel = 'noopener noreferrer'; }
      s.appendChild(el);
    }
    div.appendChild(s);
  }
  // A document or diagram in the answer: save it as Markdown (open it in Obsidian to see the drawing).
  if (role !== 'user' && /```|^#{1,3} /m.test(text)) {
    const tools = document.createElement('div');
    tools.className = 'answer-tools';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'secondary';
    save.textContent = 'Save as .md file';
    save.onclick = () => {
      const md = text.replace(/^```markdown\n([\s\S]*?)\n```\s*$/m, '$1');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
      a.download = `${(text.match(/^#\s+(.+)$/m)?.[1] || 'rafiq-answer').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 50)}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
    tools.appendChild(save);
    div.appendChild(tools);
  }
  if (role !== 'user') {
    const tools = document.createElement('div');
    tools.className = 'answer-tools';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary';
    copy.textContent = 'Copy';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = 'Copied';
        setTimeout(() => { copy.textContent = 'Copy'; }, 1400);
      } catch {
        copy.textContent = 'Copy failed';
      }
    };
    tools.appendChild(copy);
    div.appendChild(tools);
  }
  if (res.route) {
    const m = document.createElement('div');
    m.className = 'meta';
    m.textContent = { brain: 'from your brain (local)', learned: 'from saved cloud answers (local)', local: 'local model (not from your brain)', search: 'web search, summarized locally',
      cloud: 'Claude (cloud, redacted)', approval: 'waiting for your approval', home: 'Home Assistant',
      action: 'action done', rejected: 'cancelled', error: 'error' }[res.route] || res.route;
    if (res.by && res.by !== 'local') { const n = res.by[0].toUpperCase() + res.by.slice(1); m.textContent = m.textContent.replace('local model', `${n} (cloud)`).replace(' (local)', `, answered by ${n} (cloud)`); }
    // No-guessing path (2026-12-05): facts only from a checked source, else "not sure".
    if (res.route === 'facts') m.textContent = res.unsure ? 'not sure: no checked source, so no guess' : 'checked against the source (local)';
    if (res.route === 'search' && res.by === 'groq') m.textContent = res.checked === false ? 'web search (Groq, cloud) · a number is not in the search results, please check' : 'web search (Groq, cloud)';
    else if (res.caution) m.textContent += ' · small local model: facts can be wrong, check with Search or Cloud';
    div.appendChild(m);
  }
  if (res.offer) {
    // Optional web search: one click is the approval. The button shows exactly what leaves the network.
    const b = document.createElement('button');
    b.className = 'offer';
    b.textContent = `Search the web for "${res.offer.detail}"`;
    b.title = res.offer.summary;
    b.onclick = () => { b.disabled = true; approve(res.offer.id, true); };
    div.appendChild(b);
  }
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

function addCard(action) {
  // The same card asked again (a late "موافق"): keep the one already shown.
  if (document.querySelector(`.card[data-id="${action.id}"]:not(.done)`)) return;
  const card = document.createElement('div');
  card.className = 'card';
  card.dataset.id = action.id;
  card.dataset.type = action.type;
  card.innerHTML = '<div class="what"></div><code></code><button class="yes">Approve</button><button class="secondary no">Reject</button>';
  card.querySelector('.what').textContent = action.summary;
  card.querySelector('code').textContent = action.detail;
  card.querySelector('.yes').onclick = () => approve(action.id, true);
  card.querySelector('.no').onclick = () => approve(action.id, false);
  log.appendChild(card);
  log.scrollTop = log.scrollHeight;
}

function closeCards() {
  document.querySelectorAll('.card:not(.done)').forEach(c => {
    c.classList.add('done');
    c.querySelectorAll('button').forEach(b => (b.disabled = true));
  });
}

async function handleResult(res, alreadySpoken = false) {
  if (res.error) res = { reply: `Error: ${res.error}`, route: 'error' };
  if (res.route !== 'approval') closeCards();
  if (res.switchToPrivate && mode === 'cloud') {
    chooseMode('private');
    const n = document.createElement('div'); n.className = 'note'; n.textContent = 'Switched to Private: this looks personal.';
    log.appendChild(n);
  }
  // A personal message is never sent to the cloud later: mark it Private.
  if (res.switchToPrivate) { const u = history.findLast(m => m.role === 'user'); if (u) { u.mode = 'private'; u.personal = true; } }
  history.push({ role: 'assistant', content: res.reply, mode, personal: Boolean(res.switchToPrivate), route: res.route, by: res.by, sources: res.sources, caution: res.caution, unsure: res.unsure, checked: res.checked });
  saveChat();
  face.answer(res.reply);
  if (res.route === 'error') face.state('error', res.reply);
  addMsg('assistant', res.reply, res);
  if (res.action) addCard(res.action);
  if (!alreadySpoken) speak(res.reply);
  await speech.finished();
  turnMark('done'); turnReport(res.route);
  if (mode === 'cloud' && $('speak').checked) refreshCredit(true);
  if (res.action) { voiceApproval(res.action); return; }
  // Wait a moment after the voice stops, so the microphone does not hear the end of the answer.
  if ($('handsfree').checked) setTimeout(startListening, 700);
}

// After Rafiq asks "تحب أدور على النت على …؟", the microphone listens 3.5 s for a short yes or no.
// Yes: the search runs. No: the card is cancelled. Silence or other talk: the card stays open, nothing is sent.
// Cloud and Private mode (owner's choices 9 and 11 Dec). In Private mode the server takes the spoken yes only
// with this window's one-time token.
const VOICE_APPROVAL_MS = 3500, VOICE_APPROVAL_MAX_MS = 6000;
async function voiceApproval(action) {
  if (!['search', 'cloud'].includes(action.type) || !$('speak').checked || !statusCache.stt) return;
  if (rec?.wake) cancelListening();
  if (rec || busy || starting) return;
  let r;
  try { r = await openRig(); await withTimeout(r.ctx.resume(), 3000, 'the audio did not start'); } catch { return; }
  if (rec || busy) return;
  // A one-time token for this card's window (Private mode only takes a spoken yes with it).
  let token = '';
  try { token = (await (await fetch('/api/approval-window', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: action.id }) })).json()).token || ''; } catch { /* no window */ }
  if (!token) { if (!rec && !keepRig()) closeRig(); return; }
  if (rec || busy) return;
  const chunks = [];
  // Voice level, as in normal listening: if you are still talking when the 3.5 s end, Rafiq keeps listening
  // until a short pause (at most 6 s), so a late or slow "موافق" is not cut in half (11 Dec: heard "موحف").
  let noise = 1, lastLoud = 0, started = 0;
  const me = { ctx: r.ctx, chunks, approval: true, onAudio: e => {
    const d = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(d));
    let sum = 0; for (const v of d) sum += v * v;
    const rms = Math.sqrt(sum / d.length);
    face.level = rms;
    noise = Math.min(noise, Math.max(rms, 0.002));
    if (rms > Math.max(0.008, noise * 3)) lastLoud = Date.now();
  } };
  rec = me;
  earcon(true); face.state('listening');
  setState('👂 قول "موافق" أو "لأ"… | Say yes or no…');
  started = Date.now();
  await new Promise(done => setTimeout(done, VOICE_APPROVAL_MS));
  while (rec === me && Date.now() - lastLoud < 500 && Date.now() - started < VOICE_APPROVAL_MAX_MS) await new Promise(done => setTimeout(done, 100));
  if (rec !== me) return;   // a tap, or another listening session, took over
  releaseRec();
  if (!document.querySelector(`.card[data-id="${action.id}"]:not(.done)`)) return;   // already tapped
  let text = '';
  try {
    setState('writing down…');
    const resp = await fetch(`/api/stt?lang=ar&mode=${mode}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: toPcm16(chunks, r.ctx.sampleRate).buffer, signal: AbortSignal.timeout(15000) });
    text = (await resp.json()).text || '';
  } catch { /* not heard: treated as no */ }
  setState('');
  if (!document.querySelector(`.card[data-id="${action.id}"]:not(.done)`)) return;
  // Owner's choice 11 Dec: only a "no" word cancels. Silence or other talk leaves the card open (nothing is sent);
  // a later "موافق" makes Rafiq ask again and listen again, or tap Approve.
  const said = ApprovalWords.match(text);
  if (said) await approve(action.id, said === 'yes', true, token);
  else setState('الكارت لسه مفتوح: قول "موافق" أو دوس عليه | The card is still open');
}

// A soft, slow two-note sound while an approved web search runs. Settings: "Thinking sound" (on by default).
// Silent when "Speak answers" is off. Made here with WebAudio: no sound file, nothing downloaded.
const thinking = {
  timer: null,
  beat() {
    try {
      const ctx = getAudioCtx(), t = ctx.currentTime;
      for (const [f, at] of [[523, 0], [659, 0.22]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + at);
        g.gain.exponentialRampToValueAtTime(0.035, t + at + 0.06);
        g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.6);
        o.connect(g); g.connect(ctx.destination);
        o.start(t + at); o.stop(t + at + 0.65);
      }
    } catch { /* no audio yet */ }
  },
  start() {
    if (this.timer || !$('speak').checked || !$('thinkSound').checked) return;
    this.beat();
    this.timer = setInterval(() => this.beat(), 1800);
  },
  stop() { clearInterval(this.timer); this.timer = null; },
};

// Streams the answer: text shows while the model writes, and each finished sentence goes to the voice at once.
async function send(text, spoken = false) {
  text = text.trim();
  if (!text || busy) return;
  if (rec?.wake) cancelListening();   // EV is working now: stop the quiet "Hey EV" listening
  busy = true; setState('thinking…'); face.state('thinking'); face.user(text);
  if (!spoken || !turn) turn = {};
  turn.sent = now();
  history.push({ role: 'user', content: text, mode });
  saveChat();
  addMsg('user', text);
  input.value = '';
  input.style.height = '42px';
  // Cloud voice: say the first sentence at once, then the rest in ONE piece (smoother, no gaps between sentences).
  let live = null, shown = '', pending = '', streamed = false, firstSaid = false, rest = '';
  // Your own voice is made slower than real time, so it speaks the whole answer as ONE clip (no gaps).
  // Cloud voices: first sentence at once, then the rest in one piece.
  const whole = $('voice').value === 'my-voice';
  // Long design answers (headings, diagrams): say only the start, then point to the screen.
  let saidChars = 0, stopped = false;
  const say = t => {
    if (stopped) return;
    if (/^\s*(#{1,4} |```|\|)/m.test(t) || saidChars > 450) {
      stopped = true;
      t = /[؀-ۿ]/.test(shown) ? 'التفاصيل والرسم على الشاشة.' : 'The details and the diagram are on the screen.';
    }
    saidChars += t.length;
    if (whole || (onePiece() && firstSaid)) rest += t + ' '; else { speech.add(t); firstSaid = true; }
  };
  const sentenceEnd = /^([\s\S]*?[.!?؟\n])(\s+|$)/;
  // Speed: the FIRST piece may end at a comma, once it has 4 words or more, so the voice starts sooner.
  const clauseEnd = /([,،;:])(\s+)/g;
  const firstClause = () => {
    if (firstSaid || whole || onePiece()) return null;
    // The first comma that comes after 4 words or more.
    for (const m of pending.matchAll(clauseEnd)) {
      const head = pending.slice(0, m.index + m[1].length);
      if ((head.match(/[\p{L}\p{N}]+/gu) || []).length >= 4) return [pending.slice(0, m.index + m[0].length), head];
    }
    // No comma yet: the first 8 words are the first piece. Karim needs about 4 s for any short piece but
    // 9 s for a long sentence, so a short first piece starts the voice sooner (owner's choice 11 Dec).
    const w = pending.match(FIRST_WORDS);
    return w ? [w[0], w[1]] : null;
  };
  const shorter = (a, b) => (!a ? b : !b ? a : (b[0].length < a[0].length ? b : a));
  try {
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: chatToSend(), stream: true, mode, spoken, speaker: whoIsTalking(spoken) }),
      signal: AbortSignal.timeout(150000) });   // never wait forever: the buttons stay blocked while busy
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '', result = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (msg.done) { result = msg; continue; }
        streamed = true;
        turnMark('firstWord');
        if (!live) { live = document.createElement('div'); live.className = 'msg ai'; log.appendChild(live); setState('answering…'); }
        shown += msg.delta; face.answer(shown);
        live.textContent = Mizaj.wrapBidi(shown);
        live.dir = /[؀-ۿ]/.test(shown) ? 'rtl' : 'ltr';
        log.scrollTop = log.scrollHeight;
        pending += msg.delta;
        let m;
        while ((m = shorter(pending.match(sentenceEnd), firstClause())) && m[1].trim().length > 1) { say(m[1]); pending = pending.slice(m[0].length); }
      }
    }
    if (!stopped && pending.trim()) say(pending);
    if (rest) speech.add(rest);
    if (live) live.remove();
    busy = false;
    turnMark('firstWord');   // no stream (rules, approval cards): the answer came in one piece
    await handleResult(result || { error: 'no answer' }, streamed);
  } catch (e) {
    busy = false;
    addMsg('assistant', `Error: ${friendlyError(e)}`); face.state('error', friendlyError(e));
  } finally { busy = false; setState(''); face.done(); }
}

// voice: the answer came from the listening window, not a tap (the server refuses it for Private outbound cards).
async function approve(id, yes, voice = false, windowToken = '') {
  if (busy) return;
  if (rec?.approval) releaseRec();   // a tap during the listening window ends the window
  const type = document.querySelector(`.card[data-id="${id}"]`)?.dataset.type;
  busy = true; setState(yes ? 'working…' : '');
  closeCards();
  if (yes && type === 'search') thinking.start();
  try {
    const r = await fetch('/api/approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, approve: yes, mode, voice, windowToken }) });
    thinking.stop();
    busy = false;
    await handleResult(await r.json());
  } catch (e) {
    addMsg('assistant', `Error: ${friendlyError(e)}`); face.state('error', friendlyError(e));
  } finally { thinking.stop(); busy = false; setState(''); }
}

// ---------- Speaking (Piper on this computer, one sentence at a time) ----------
let speakingAudio = null;

// Speech queue: Piper starts on each sentence as soon as it is added; sentences play in order.
const speech = {
  queue: [], playing: false, idle: Promise.resolve(), release: null,
  add(sentence) {
    const t = cleanForSpeech(sentence).trim();
    if (!t || !$('speak').checked || !statusCache.tts) return;
    this.queue.push(fetchTts(t));
    if (!this.playing) this.play();
  },
  async play() {
    this.playing = true;
    this.idle = new Promise(r => (this.release = r));
    setState('speaking…');
    while (this.queue.length) {
      // Your own voice needs about as long to make as to play: say so, so the page does not look stuck.
      if (!speakingAudio) face.state('thinking', $('voice').value === 'my-voice' ? 'Getting my voice ready…' : 'Thinking…');
      const blob = await this.queue.shift();
      if (!blob || !this.playing) continue;
      face.state('speaking');
      turnMark('firstSound');
      await new Promise(resolve => {
        speakingAudio = new Audio(URL.createObjectURL(blob));
        face.attach(speakingAudio);   // mouth follows this clip
        speakingAudio.preservesPitch = true;
        speakingAudio.playbackRate = Number($('rate').value);
        speakingAudio.onended = speakingAudio.onerror = speakingAudio.onpause = resolve;
        speakingAudio.play().catch(resolve);
      });
    }
    speakingAudio = null;
    this.playing = false;
    setState(''); face.done();
    this.release();
  },
  stop() { this.queue = []; if (speakingAudio) speakingAudio.pause(); },
  finished() { return this.playing ? this.idle : Promise.resolve(); },
};

// The first spoken piece ends after 8 words when there is no comma or sentence end before (see firstClause).
const FIRST_WORDS = /^((?:\s*\S+){8})\s+/u;
function speak(text) {
  if (onePiece()) return speech.add(text);   // one piece: smoother cloud voice
  const parts = cleanForSpeech(text).match(/[^.!?؟\n]+[.!?؟]*/g) || [];
  // A long first sentence: its first part (up to a comma after 4 words, or 8 words) is spoken first.
  const first = parts[0] || '';
  const comma = [...first.matchAll(/[,،;:]\s+/g)].find(m => (first.slice(0, m.index).match(/[\p{L}\p{N}]+/gu) || []).length >= 4);
  const cut = comma ? comma.index + comma[0].length : (first.match(FIRST_WORDS)?.[0].length || 0);
  if (cut && cut < first.length - 1) parts.splice(0, 1, first.slice(0, cut), first.slice(cut));
  for (const s of parts) if (s.trim()) speech.add(s);
}
async function fetchTts(text) {
  try {
    const r = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, voice: $('voice').value, mode }) });
    return r.ok ? await r.blob() : null;
  } catch { return null; }
}

// ---------- Listening (16 kHz PCM to local Whisper, stops after a pause) ----------
let rec = null;
// One audio context for the whole page, at the sound card's own rate. A context made without a click
// starts "suspended" in Chrome (no sound arrives), so it is made on the first mic click and resumed each time.
let audioCtx = null;
const getAudioCtx = () => (audioCtx = audioCtx || new AudioContext());
// wake = true: quiet listening for "Hey EV" (see the "Hey EV" part below). wake = false: listen to one command.
// The microphone and its 16 kHz audio context are opened ONCE and kept while they are needed. Before, every
// "Hey EV" piece (about once a second) opened a new microphone and audio context; on the Pi's slower Chromium
// that piled up and froze the page (5 Dec). Each listening session only connects to the open microphone.
let rig = null, rigOpening = null;
async function openRig() {
  const want = $('micDev').value || '';
  if (rig && rig.device === want && rig.stream.getAudioTracks().some(t => t.readyState === 'live') && rig.ctx.state !== 'closed') return rig;
  closeRig();
  // Echo cancellation stops the assistant from hearing its own voice. Browser noise suppression is off:
  // it removes parts of the speech that Whisper needs, and Whisper handles room noise well.
  const deviceId = want ? { deviceId: { exact: want } } : {};
  const stream = await withTimeout(navigator.mediaDevices.getUserMedia({ audio: { ...deviceId, echoCancellation: true, noiseSuppression: false, autoGainControl: false, channelCount: 1 } }), 8000, 'the microphone did not open');
  fillMics();   // names are visible only after the first microphone permission
  // Own 16 kHz context for recording. The shared one follows the speaker device: with Bluetooth headphones
  // that can be 8 kHz (phone quality), which cut off half of every word.
  const ctx = new AudioContext({ sampleRate: 16000 });
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(2048, 1, 1);
  proc.onaudioprocess = e => { if (rec?.onAudio) rec.onAudio(e); };
  src.connect(proc); proc.connect(ctx.destination);
  rig = { device: want, stream, ctx, src, proc };
  return rig;
}
function closeRig() {
  if (!rig) return;
  const r = rig; rig = null;
  try { r.proc.onaudioprocess = null; r.src.disconnect(); r.proc.disconnect(); } catch { /* already closed */ }
  r.stream.getTracks().forEach(t => t.stop());
  r.ctx.close().catch(() => {});
}
// Keep the microphone open only while "Hey EV" or the voice screen needs it.
const keepRig = () => wakeOn() || face.isOpen() || $('handsfree').checked;
function withTimeout(p, ms, msg) { return Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(msg)), ms))]); }

let starting = false;   // a start is in progress: a second start (button, hands-free, "Hey EV") must wait
async function startListening(wake = false) {
  if (rec || busy || starting) return;
  if (!statusCache.stt) { addMsg('assistant', 'Speech-to-text is not running yet. Please type.'); face.state('error', 'Speech-to-text is not running yet.'); return; }
  starting = true;
  let r;
  try {
    if (!wake) speech.stop();
    r = await (rigOpening ||= openRig().finally(() => { rigOpening = null; }));
    await withTimeout(r.ctx.resume(), 3000, 'the audio did not start');
  } catch (e) { closeRig(); throw e; }
  finally { starting = false; }
  if (rec || busy) return;   // something else started meanwhile
  const ctx = r.ctx;
  const chunks = [];
  // noise = the quietest level heard so far (the room). Speech must be clearly louder than the room.
  let heard = false, silentMs = 0, totalMs = 0, speechMs = 0, noise = 1;
  rec = { ctx, wake, chunks };
  lastMic = `${r.stream.getAudioTracks()[0]?.label || ''} @${ctx.sampleRate}Hz`;   // which microphone really records (for checking)
  if (wake) setState(`👂 Say "${wakeWords[0]}"…`);
  else { $('mic').classList.add('rec'); setState('listening…'); face.state('listening'); earcon(true); }
  const me = rec;
  rec.onAudio = e => {
    if (rec !== me) return;   // an old session: ignore
    const d = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(d));
    let sum = 0; for (const v of d) sum += v * v;
    const rms = Math.sqrt(sum / d.length);
    face.level = rms;   // live microphone level for the face
    const ms = (d.length / ctx.sampleRate) * 1000;
    totalMs += ms;
    noise = Math.min(noise, Math.max(rms, 0.002));
    const loud = rms > Math.max(0.008, noise * 3);
    if (loud) { heard = true; silentMs = 0; speechMs += ms; } else silentMs += ms;
    if (wake) {
      // Keep only the last 0.5 s before speech starts, so a long quiet time is not sent to Whisper.
      if (!heard && chunks.length > 4) chunks.splice(0, chunks.length - 4);
      // A short piece of speech ends after a short pause. Long talk (TV, a call) is cut at 6 s.
      if ((heard && speechMs > 300 && silentMs > 600) || (heard && totalMs > 5000)) stopListening(true);
      else if (!heard && totalMs > 15000) cancelListening();   // start fresh, so the room level is new
      return;
    }
    setState(`listening… ${'▮'.repeat(Math.min(10, Math.round(rms * 100)))}`);
    // Stop after 1.3 s of silence (once you said at least 0.4 s), after 30 s, or after 8 s with no speech.
    // Stop after 1.8 s of silence (once you spoke for 0.6 s): short pauses inside a sentence no longer cut it.
    // Speed: the pause that ends a turn is set in config.json, "listening": { "endSilenceMs": 800 }.
    // If EV cuts you in the middle of a sentence, make it bigger (for example 1000 or 1200).
    if ((heard && speechMs > 600 && silentMs > endSilenceMs) || totalMs > 30000 || (!heard && totalMs > 8000)) stopListening(heard);
  };
}

// Ends the listening session and gives back what it recorded (or null). The microphone stays open only if needed.
function releaseRec() {
  if (!rec) return null;
  const r = rec;
  rec = null;
  r.onAudio = null;
  if (!keepRig()) closeRig();
  $('mic').classList.remove('rec'); setState(''); face.level = 0;
  return r;
}
function cancelListening() { releaseRec(); }

async function stopListening(useIt = true) {
  if (!rec) return;
  const { ctx, chunks, wake } = releaseRec();
  if (wake) { if (useIt) checkWake(toPcm16(chunks, ctx.sampleRate), now()); return; }
  if (!useIt) { $('handsfree').checked = false; face.state('idle'); return; }
  turn = { speechEnd: now() };
  earcon(false);
  face.state('thinking');
  const pcm = toPcm16(chunks, ctx.sampleRate);
  setState('writing down…');
  try {
    const r = await fetch(`/api/stt?lang=${$('lang').value}&mode=${mode}&mic=${encodeURIComponent(lastMic)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: pcm.buffer, signal: AbortSignal.timeout(30000) });
    const { text, error, speaker } = await r.json();
    turnMark('sttDone');
    lastSpeaker = speaker?.kind || 'unknown';   // local guess from the voice pitch
    setState('');
    if (error) { face.state('error', error); return addMsg('assistant', `Speech error: ${error}`); }
    if (text && !isEcho(text)) send(text, true); else face.done();
  } catch (e) { setState(''); face.state('error', friendlyError(e)); addMsg('assistant', `Speech error: ${friendlyError(e)}`); }
}

// Join the pieces. If the browser did not give 16 kHz, resample to 16 kHz (the server expects it).
function toPcm16(chunks, rate) {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const all = new Float32Array(total);
  let k = 0; for (const c of chunks) { all.set(c, k); k += c.length; }
  const ratio = rate / 16000;
  const n = Math.floor(total / ratio);
  const pcm = new Int16Array(n);
  // Even level without clipping: scale so the loudest part is at 90%.
  let peak = 0; for (const v of all) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0.01 ? Math.min(20, 0.9 / peak) : 1;
  // Average the samples in each step (a simple low-pass), so high sounds do not fold into the speech band.
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio));
    let sum = 0; for (let j = a; j < b; j++) sum += all[j];
    pcm[i] = Math.max(-1, Math.min(1, gain * sum / (b - a))) * 0x7fff;
  }
  return pcm;
}

// ---------- Wake words ("يا رفيق", "رفيق", "Hey Rafiq" by default; edit them in Settings) ----------
// When the toggle is on, the page listens quietly. Each short piece of speech goes to LOCAL Whisper
// (never to the cloud, never saved). Only a piece that STARTS with one of your wake words wakes Rafiq.
//   "يا رفيق"                    -> tone, then Rafiq listens for your command
//   "يا رفيق، نور المكتب"         -> Rafiq acts on "نور المكتب" at once
// The list is saved on this computer (data/wake-words.json), not in the browser.
let wakeWords = ['يا رفيق'];
function showWakeWords(words) {
  wakeWords = words;
  $('wakeLabel').textContent = words[0];
  $('wakeToggle').title = `Rafiq listens locally for: ${words.join(', ')}. Nothing is saved until a wake word.`;
  $('wakeWords').value = words.join(', ');
}
fetch('/api/wake-words').then(r => r.json()).then(w => showWakeWords(w.words)).catch(() => {});
$('wakeSave').onclick = async () => {
  const words = $('wakeWords').value.split(/[,،]/).map(s => s.trim()).filter(Boolean);
  const r = await fetch('/api/wake-words', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ words }) });
  const w = await r.json().catch(() => ({}));
  if (!r.ok) { setState(w.error || 'Could not save the wake words.'); return; }
  showWakeWords(w.words);
  setState(`Wake words saved: ${w.words.join(', ')}`);
};
const wakeOn = () => $('wakeOn').checked;
let wakeBusy = false;   // one wake check at a time: room talk must not make a queue in front of Whisper
async function checkWake(pcm, endTime) {
  if (wakeBusy) return;
  wakeBusy = true;
  try {
    const r = await fetch(`/api/stt?wake=1&lang=${$('lang').value}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: pcm.buffer, signal: AbortSignal.timeout(6000) });
    const w = await r.json();
    // Show what EV heard for a short time, so a miss is easy to see.
    if (!w.wake && w.heard && wakeOn() && rec?.wake) setState(`👂 Say "${wakeWords[0]}"… (heard: ${w.heard.slice(0, 40)})`);
    if (!w.wake || !wakeOn() || busy) return;
    cancelListening();   // a new quiet listening may have started meanwhile
    lastSpeaker = w.speaker?.kind || 'unknown';
    if (w.rest && (w.rest.match(/[\p{L}\p{N}]+/gu) || []).length >= 2) {
      turn = { speechEnd: endTime, sttDone: now() };
      earcon(false);
      send(w.rest, true);
    } else {
      startListening(false).catch(() => {});   // "Hey EV" only: tone up, then listen to the command
    }
    wakeMiss = 0;
  } catch { /* server busy or too slow: skip this piece */ }
  finally {
    wakeBusy = false;
    // Room talk or TV that is not "Hey EV": wait a little longer each time (2 to 3 s, short so a real
    // "Hey EV" is not missed), so the page and Whisper are not flooded (5 Dec: 20 checks in 15 s froze the Pi page).
    wakeMiss = Math.min(wakeMiss + 1, 2);
    wakeNextAt = Date.now() + 1000 * (1 + wakeMiss);
  }
}
let wakeMiss = 0, wakeNextAt = 0;
// Watchdog: while "Hey EV" is on and EV is not busy, speaking, or in a voice conversation, quiet listening runs.
function resumeWake() {
  if (wakeOn() && !rec && !busy && !starting && !wakeBusy && !speech.playing && !document.hidden
      && !face.isOpen() && !$('handsfree').checked && Date.now() >= wakeNextAt) {
    startListening(true).catch(() => { wakeNextAt = Date.now() + 10000; });   // microphone problem: try again in 10 s
  }
}
setInterval(resumeWake, 1500);
$('wakeOn').onchange = () => {
  if (wakeOn()) { getAudioCtx().resume().catch(() => {}); resumeWake(); }
  else if (rec?.wake) cancelListening();
};

// ---------- Status ----------
const statusCache = { stt: false, tts: false };
async function refreshStatus() {
  try {
    const s = await (await fetch('/api/status')).json();
    // Each dot: green/amber/red, and on hover (or tap) what it is and, when something is wrong, how to fix it.
    const set = (id, cls, lines) => { const el = $(id); el.className = `dot ${cls}`; el.title = lines.filter(Boolean).join('\n'); };
    const restart = 'Fix: close the Rafiq window and run "Start Assistant.cmd" again.';
    const l = s.llm, warm = m => (l.loaded || []).some(n => n === m || n.startsWith(`${m}:`)) ? 'warm (loaded)' : 'cold (first answer is slower)';
    set('st-llm', l.modelReady ? 'ok' : l.running ? 'warn' : 'bad', !l.running ? ['Model: Ollama is not running.', restart] : [
      `Model: ${l.model}, ${l.modelReady ? warm(l.model) : 'NOT downloaded'}`,
      l.arabicModel && `Arabic model: ${l.arabicModel.split('/').pop()}, ${l.arabicModelReady ? warm(l.arabicModel) : 'NOT downloaded'}`,
      !l.modelReady && `Fix: run "ollama pull ${l.model}".`]);
    set('st-brain', s.brainPages ? 'ok' : 'bad', [
      `Brain: ${s.brainPages} pages of your notes (read only, never sent out)`,
      s.brainBuiltAt && `Indexed at ${new Date(s.brainBuiltAt).toLocaleTimeString()}`,
      !s.brainPages && 'Fix: check "brainDir" in config.json points to your notes folder.']);
    set('st-stt', s.stt ? 'ok' : 'bad', [s.stt ? 'Ears: local Whisper is ready (port 10300).' : 'Ears: local Whisper is not running.', !s.stt && restart]);
    const voice = s.karim ? 'Karim (local Egyptian voice, port 10202)' : s.tts ? 'Piper (backup: Karim is off)' : 'none';
    set('st-tts', s.karim ? 'ok' : s.tts ? 'warn' : 'bad', [`Voice in use: ${voice}`, `Backup: Piper ${s.tts ? 'ready' : 'off'}; in Cloud mode also Edge.`,
      !s.karim && s.karim !== null && restart]);
    if (s.kiwix) set('st-kiwix', s.kiwix.up ? 'ok' : 'bad', [s.kiwix.up ? `Offline facts: Wikipedia (Kiwix), ${s.kiwix.books.join(', ') || 'no books found'}` : 'Offline facts: Kiwix is not running.',
      !s.kiwix.up && 'Fix: run start-kiwix.ps1, or restart Rafiq.']);
    const keys = [['Answers', s.cloudLlm], ['Hearing', s.cloudStt], ['ElevenLabs voice', s.cloudTts]];
    set('st-keys', s.cloudLlm ? 'ok' : 'warn', ['Cloud key files (only used in Cloud mode; keys are never shown):',
      ...keys.map(([n, on]) => `${n}: ${on ? 'yes' : 'no'}`), !s.cloudLlm && 'Fix: put the Groq key in secrets\\Groq.txt.']);
    statusCache.stt = s.stt; statusCache.tts = s.tts;
  } catch { /* server down */ }
}

$('modePrivate').onclick = () => chooseMode('private');
// Cloud sends your words out of the house: ask first, so a wrong tap (touch screen) does not switch it.
$('modeCloud').onclick = () => {
  if (mode !== 'cloud' && !confirm('Switch to Cloud? Your questions and voice will go to Groq on the internet.')) return;
  chooseMode('cloud');
};
// A new page always starts Private, also for the server (and so for every other window).
chooseMode('private');
setInterval(() => refreshCredit(), 60000);
$('send').onclick = () => send(input.value);
input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input.value); } });
$('mic').onclick = () => {
  if (starting) { setState('opening the microphone…'); return; }
  if (rec?.wake) cancelListening();   // the button always wins over quiet "Hey EV" listening
  if (rec) return stopListening(true);
  startListening().catch(e => { addMsg('assistant', `Microphone error: ${e.message}`); face.state('error', `Microphone error: ${e.message}`); });
};

// ---------- Voice mode (full-screen face; it reuses the same listening, sending and speaking code) ----------
let handsfreeBefore = false;
function voiceListen() {
  if (rec?.wake) cancelListening();   // quiet "Hey EV" listening must not block the voice screen
  if (rec || starting) return;
  $('handsfree').checked = true;
  speech.stop();
  startListening().catch(e => face.state('error', `Microphone error: ${e.message}`));
}
function openVoice() {
  if (face.isOpen()) return;
  handsfreeBefore = $('handsfree').checked;
  face.show();
  getAudioCtx().resume().catch(() => {});   // a click, so the audio context may start
  voiceListen();
}
function closeVoice() {
  if (!face.isOpen()) return;
  speech.stop();
  stopListening(false);
  $('handsfree').checked = handsfreeBefore;
  face.hide();
  if (!rec && !keepRig()) closeRig();
}
face.onClose = closeVoice;
face.onTalk = () => (rec && !rec.wake ? stopListening(true) : voiceListen());
$('voiceBtn').onclick = openVoice;
// Voice and speed: remembered in this browser only.
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } },
                set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } } };
// Start fresh (9 Dec): voice and speed saved by older pages are dropped; new choices use "rafiq-" names.
for (const k of ['voice', 'voice-cloud', 'rate']) { try { localStorage.removeItem(k); } catch { /* private window */ } }
$('thinkSound').checked = store.get('rafiq-think-sound') !== 'off';
$('thinkSound').onchange = () => store.set('rafiq-think-sound', $('thinkSound').checked ? 'on' : 'off');
// Two voice lists: local Piper voices (Private) and ElevenLabs voices (Cloud). Each mode remembers its own choice.
let voiceLists = null;
function fillVoices() {
  if (!voiceLists) return;
  const cloud = mode === 'cloud' && voiceLists.cloudVoices.length;
  const list = cloud ? voiceLists.cloudVoices : voiceLists.voices.filter(v => !v.id.startsWith('ar_'));
  const sel = $('voice');
  sel.length = 0;
  for (const v of list) sel.add(new Option(v.label, v.id));
  const saved = store.get(cloud ? 'rafiq-voice-cloud' : 'rafiq-voice');
  const fallback = list.some(v => v.id === 'clear') ? 'clear' : (cloud ? voiceLists.cloudDefault : voiceLists.default);
  sel.value = list.some(v => v.id === saved) ? saved : fallback;
  sel.title = cloud ? 'Cloud voices speak Arabic and English.' : 'Arabic answers always use the Arabic voice.';
}
let endSilenceMs = 800;
fetch('/api/voices').then(r => r.json()).then(v => { voiceLists = v; if (v.endSilenceMs) endSilenceMs = v.endSilenceMs; fillVoices(); });
$('voice').onchange = async () => {
  store.set(mode === 'cloud' ? 'rafiq-voice-cloud' : 'rafiq-voice', $('voice').value);
  if ($('voice').value === 'my-voice') {
    // Your own voice is made on this computer. The first time, the model needs about 1.5 minutes to load.
    const s = await (await fetch('/api/voices')).json().catch(() => ({}));
    if (s.myVoice !== 'ready') {
      fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'OK', voice: 'my-voice', mode }) });   // starts loading the voice model
      addMsg('assistant', 'Loading your voice on this computer. This takes about 1.5 minutes. Until then, the normal voice speaks.');
      return;
    }
    return speak('أهلاً، ده صوتك أنت. And this is your voice in English too.');
  }
  speak(mode === 'cloud' ? 'أهلاً، ده صوتي الجديد. This is my new voice.' : 'This is my new voice.');
};
const showRate = () => ($('rateVal').textContent = `${Number($('rate').value).toFixed(2)}×`);
$('rate').value = store.get('rafiq-rate') || '1';
showRate();
$('lang').value = store.get('lang') || 'ar';
$('lang').onchange = () => store.set('lang', $('lang').value);
$('rate').oninput = () => { showRate(); store.set('rafiq-rate', $('rate').value); };

// Microphone choice. A Bluetooth headset in "hands-free" mode gives phone-quality sound, which Whisper hears badly.
async function fillMics() {
  try {
    const sel = $('micDev'), keep = sel.value || store.get('micDev') || '';
    const mics = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    sel.length = 1;
    for (const m of mics) if (m.deviceId && m.deviceId !== 'default') sel.add(new Option(m.label || 'Microphone', m.deviceId));
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : '';
    // Never a Bluetooth headset mic (phone quality, hard to understand): prefer the laptop's own microphone.
    const bad = /hands-free|headset|bluetooth|wh-1000/i;
    const cur = sel.options[sel.selectedIndex];
    if (!sel.value || bad.test(cur?.text || '')) {
      const good = [...sel.options].find(o => o.value && /microphone array|realtek|internal/i.test(o.text) && !bad.test(o.text))
        || [...sel.options].find(o => o.value && !bad.test(o.text));
      if (good) sel.value = good.value;
    }
  } catch { /* no permission yet */ }
}
$('micDev').onchange = () => store.set('micDev', $('micDev').value);
fillMics();

refreshStatus();
setInterval(refreshStatus, 10000);
// Tap a dot (touch screens have no hover): show its details in the status line.
for (const d of document.querySelectorAll('#status .dot')) d.onclick = () => setState(d.title.split('\n').join(' · '));
// ---------- Saved chat (this browser only, on this computer) ----------
// The chat stays after a page reload. "New chat" clears it.
const CHAT_KEY = 'ev.chat.v1', CHAT_MAX = 200;
function saveChat() {
  if (history.length > CHAT_MAX) history.splice(0, history.length - CHAT_MAX);
  store.set(CHAT_KEY, JSON.stringify(history));
}
// What goes to the server. Cloud mode only gets turns asked and answered in Cloud mode (see history.js).
function chatToSend() {
  return chatHistoryFor(history, mode);
}
function hello() {
  addMsg('assistant', 'Hello, I am Rafiq. Ask me anything. I look in your brain first, and I ask before I do an action or send anything out of this network.');
}
function restoreChat() {
  let saved = [];
  try { saved = JSON.parse(store.get(CHAT_KEY) || '[]'); } catch { saved = []; }
  saved = Array.isArray(saved) ? saved.filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string') : [];
  if (!saved.length) return hello();
  const n = document.createElement('div'); n.className = 'note';
  n.textContent = 'Your chat from before. Press "New chat" to start again.';
  log.appendChild(n);
  for (const m of saved) {
    history.push({ ...m, mode: m.mode === 'cloud' ? 'cloud' : 'private', restored: true });
    addMsg(m.role, m.content, m.role === 'assistant' ? { route: m.route === 'approval' ? null : m.route, by: m.by, sources: m.sources, caution: m.caution, unsure: m.unsure, checked: m.checked } : {});
  }
}
$('newChat').onclick = () => {
  if (busy) return;
  history.length = 0; saveChat();
  log.textContent = '';
  hello();
  input.focus();
};

// The composer grows with the text (up to a limit), so Arabic and multi-line messages stay comfortable.
function growInput() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(150, Math.max(42, input.scrollHeight))}px`;
}
input.addEventListener('input', growInput);
restoreChat();

// ---------- Long-term memory (data/memory.json on this computer) ----------
// Private mode uses all facts. Cloud mode uses only facts with "Cloud OK" ticked.
async function memoryCall(body) {
  const r = body ? await fetch('/api/memory', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
                 : await fetch('/api/memory');
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.facts || [];
}
function showFacts(facts) {
  const list = $('memList');
  list.textContent = '';
  if (!facts.length) { const e = document.createElement('li'); e.className = 'empty'; e.textContent = 'No facts yet. Add one below, or say "Remember that ...".'; list.appendChild(e); }
  for (const f of facts) {
    const li = document.createElement('li');
    const t = document.createElement('span'); t.className = 'fact'; t.dir = 'auto'; t.textContent = f.text;
    const c = document.createElement('label'); c.className = 'cloudOk'; c.title = 'Send this fact with Cloud-mode questions';
    const box = document.createElement('input'); box.type = 'checkbox'; box.checked = Boolean(f.cloud);
    box.onchange = async () => {
      if (box.checked && !confirm(`Send this fact to the cloud answer service with every Cloud-mode question?\n\n"${f.text}"`)) { box.checked = false; return; }
      try { showFacts(await memoryCall({ id: f.id, cloud: box.checked })); } catch (e) { alert(e.message); }
    };
    c.append(box, ' Cloud OK');
    const del = document.createElement('button'); del.className = 'secondary'; del.textContent = 'Delete';
    del.onclick = async () => { if (confirm(`Delete this fact?\n\n"${f.text}"`)) try { showFacts(await memoryCall({ id: f.id, delete: true })); } catch (e) { alert(e.message); } };
    li.append(t, c, del);
    list.appendChild(li);
  }
}
$('memoryBtn').onclick = async () => {
  try { showFacts(await memoryCall()); } catch (e) { showFacts([]); }
  $('memDlg').showModal();
};
$('memAdd').onclick = async () => {
  const text = $('memText').value.trim();
  if (!text) return;
  try { showFacts(await memoryCall({ text, cloud: false })); $('memText').value = ''; } catch (e) { alert(e.message); }
};
$('memText').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('memAdd').click(); } };
$('memClose').onclick = () => $('memDlg').close();

// Who is talking: the "Talk to me as" setting, or (Auto) the local voice-pitch guess of the last spoken message.
let lastSpeaker = 'unknown';
function whoIsTalking(spoken) {
  const set = $('who').value;
  if (set !== 'auto') return set;
  return spoken ? lastSpeaker : 'unknown';
}
$('who').value = store.get('who') || 'auto';
$('who').onchange = () => store.set('who', $('who').value);

// Cloud voices and "My voice" sound smoother when the answer is spoken in big pieces, not sentence by sentence.
function onePiece() { return $('voice').value === 'my-voice'; }   // other voices: sentence by sentence, the first one starts at once

// Answers are always spoken. Voice and Speed are in Settings and saved as "rafiq-voice", "rafiq-voice-cloud"
// and "rafiq-rate"; until you pick, it is the clear voice at 1.00x. Old "voice"/"voice-cloud"/"rate" are ignored.
function applySimple() {
  $('speak').checked = true;
}
const _fillVoices = fillVoices;
fillVoices = function () { _fillVoices(); applySimple(); };
applySimple();

// The microphone may hear the assistant's own last answer. Ignore a transcript that mostly repeats it.
function isEcho(text) {
  const last = [...history].reverse().find(m => m.role === 'assistant')?.content || '';
  const words = s => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const heard = words(text), said = new Set(words(last));
  if (!heard.length || !said.size) return false;
  const same = heard.filter(w => said.has(w)).length;
  return same / heard.length >= 0.6;
}
let lastMic = '';
