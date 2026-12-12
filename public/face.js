// Voice mode screen: a living light-orb for Rafiq.
// app.js controls the state; this file only paints the orb.
const face = (() => {
  const $ = id => document.getElementById(id);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const TEXT = { idle: 'Tap to talk', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…', error: 'Something went wrong' };
  const STATES = ['idle', 'listening', 'thinking', 'speaking', 'error'];
  let state = 'idle', raf = 0, open = false;
  let analyser = null, buf = null;
  const api = { level: 0, onClose: null, onTalk: null };
  const orb = $('orb');

  function drawOrb(level) {
    const lv = Math.max(0, Math.min(1, level || 0));
    orb.style.setProperty('--lvl', lv.toFixed(3));
  }

  function setState(s, msg) {
    state = STATES.includes(s) ? s : 'idle';
    $('voiceScreen').dataset.state = state;
    $('vStatus').textContent = state === 'error' ? 'Something went wrong' : (msg || TEXT[state]);
    $('vErr').textContent = state === 'error' ? (msg || 'Please try again.') : '';
    $('vTalk').setAttribute('aria-label', state === 'listening' ? 'Tap to stop' : 'Tap to talk');
    $('vTalk').textContent = state === 'listening' ? '■' : '🎤';
    if (open) kick();
  }

  function speechLevel() {
    if (analyser) {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const b of buf) { const v = (b - 128) / 128; sum += v * v; }
      return Math.min(1, Math.max(0, (Math.sqrt(sum / buf.length) - 0.02) * 6));
    }
    return 0.3 + 0.3 * Math.sin(performance.now() / 130) * Math.sin(performance.now() / 410);
  }

  function loop(t) {
    if (state === 'speaking') drawOrb(speechLevel());
    else if (state === 'listening') drawOrb(Math.min(1, api.level * 12));
    else drawOrb(0);
    raf = open && !reduced && !document.hidden ? requestAnimationFrame(loop) : 0;
  }
  function kick() { if (!raf) raf = requestAnimationFrame(loop); }

  function attach(audio) {
    audio.addEventListener('playing', () => setState('speaking'));
    const end = () => { if (analyser === mine) analyser = null; };
    let mine = null;
    audio.addEventListener('ended', end);
    audio.addEventListener('pause', end);
    audio.addEventListener('error', end);
    try {
      const ctx = typeof getAudioCtx === 'function' ? getAudioCtx() : null;
      if (!ctx || ctx.state !== 'running') return;
      const a = ctx.createAnalyser();
      a.fftSize = 512;
      ctx.createMediaElementSource(audio).connect(a);
      a.connect(ctx.destination);
      mine = analyser = a;
      buf = new Uint8Array(a.fftSize);
    } catch { mine = analyser = null; }
  }

  function done() { if (state === 'thinking' || state === 'speaking') setState('idle'); }

  function badge() {
    const cloud = document.body.classList.contains('cloud');
    $('vBadge').textContent = cloud ? 'Cloud · sends data out' : 'Private · on this computer';
    $('vBadge').classList.toggle('cloud', cloud);
  }

  function text(id, t) { const el = $(id); el.textContent = t; el.hidden = !t; }

  $('vClose').onclick = () => api.onClose?.();
  $('vTalk').onclick = () => api.onTalk?.();
  orb.onclick = () => api.onTalk?.();
  orb.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); api.onTalk?.(); } };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) api.onClose?.(); });
  document.addEventListener('visibilitychange', () => { if (open) kick(); });
  new MutationObserver(badge).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  Object.assign(api, {
    state: setState,
    done,
    attach,
    isOpen: () => open,
    show() {
      open = true;
      $('voiceScreen').hidden = false;
      badge();
      setState('idle');
      kick();
      $('vTalk').focus();
    },
    hide() {
      open = false;
      $('voiceScreen').hidden = true;
      analyser = null;
      drawOrb(0);
    },
    user(t) { text('vYou', t); text('vAi', ''); },
    answer(t) { text('vAi', t); },
  });
  text('vYou', ''); text('vAi', '');
  window.faceDebug = (s, msg) => { if (!open) api.show(); setState(s, msg); };
  return api;
})();
