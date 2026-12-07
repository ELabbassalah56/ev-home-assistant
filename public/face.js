// Voice mode screen: "El-Qarmouty" (القرموطي), a friendly cartoon Cairo-uncle mascot drawn on one canvas.
// app.js tells it the state; this file only draws. States: idle, listening, thinking, speaking, error.
const face = (() => {
  const $ = id => document.getElementById(id);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const TEXT = { idle: 'Tap to talk', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…', error: 'Something went wrong' };
  const STATES = ['idle', 'listening', 'thinking', 'speaking', 'error'];
  let state = 'idle', raf = 0, open = false;
  let nextBlink = 0, blinkAt = -1;
  let analyser = null, buf = null;   // set while an answer clip is playing through Web Audio
  const api = { level: 0, onClose: null, onTalk: null };   // level: live microphone loudness (0..1), set by app.js

  const lerp = (a, b, k) => a + (b - a) * k;

  // Smoothed pose values.
  let eyeO = 1, gx = 0, gy = 0, mouth = 0, glow = 1, live = 0, bL = 0, bR = 0, tL = 0, tR = 0, tilt = 0, nextTw = 0, twAt = -1;
  const OUT = '#3b2a26', SKIN = '#e9b48c', GREY = '#cfd2da', GREYD = '#8d93a3';

  // Loudness of the playing answer (0..1). Without Web Audio, a simple timed movement.
  function speechLevel(t) {
    if (analyser) {
      analyser.getByteTimeDomainData(buf);
      let sum = 0; for (const b of buf) { const v = (b - 128) / 128; sum += v * v; }
      return Math.min(1, Math.max(0, (Math.sqrt(sum / buf.length) - 0.02) * 6));
    }
    return 0.35 + 0.35 * Math.sin(t / 110) * Math.sin(t / 370);
  }

  function blink(t) {
    if (reduced || state === 'error') return 1;
    if (!nextBlink) nextBlink = t + 3000 + Math.random() * 3000;
    if (blinkAt < 0 && t > nextBlink) blinkAt = t;
    if (blinkAt < 0) return 1;
    const p = (t - blinkAt) / 190;
    if (p >= 1) { blinkAt = -1; nextBlink = t + 3000 + Math.random() * 3000; return 1; }
    return 1 - Math.sin(Math.PI * p);
  }
  // 0..1 twitch of the moustache, now and then while idle.
  function twitch(t) {
    if (reduced || state !== 'idle') { twAt = -1; return 0; }
    if (!nextTw) nextTw = t + 2500 + Math.random() * 4000;
    if (twAt < 0 && t > nextTw) twAt = t;
    if (twAt < 0) return 0;
    const p = (t - twAt) / 520;
    if (p >= 1) { twAt = -1; nextTw = t + 2500 + Math.random() * 4000; return 0; }
    return Math.sin(Math.PI * p) * (0.6 + 0.4 * Math.sin(p * 18));
  }

  function outline(c, w) { c.lineWidth = w; c.strokeStyle = OUT; c.lineJoin = 'round'; c.lineCap = 'round'; c.stroke(); }
  function ell(c, x, y, rx, ry, rot = 0) { c.beginPath(); c.ellipse(x, y, rx, ry, rot, 0, 7); }

  function drawBody(c) {
    // Jacket / shoulders.
    c.beginPath(); c.moveTo(-0.95, 1.02); c.bezierCurveTo(-0.9, 0.7, -0.6, 0.55, -0.3, 0.48); c.lineTo(0.3, 0.48); c.bezierCurveTo(0.6, 0.55, 0.9, 0.7, 0.95, 1.02); c.closePath();
    c.fillStyle = '#5b6076'; c.fill(); outline(c, 0.018);
    // Neck.
    c.beginPath(); c.moveTo(-0.2, 0.4); c.lineTo(-0.22, 0.56); c.lineTo(0.22, 0.56); c.lineTo(0.2, 0.4); c.closePath(); c.fillStyle = '#d99f78'; c.fill();
    // Scarf: grey/white with paisley pattern.
    c.save();
    c.beginPath(); c.moveTo(-0.46, 0.5); c.quadraticCurveTo(0, 0.7, 0.46, 0.5); c.lineTo(0.9, 0.86); c.lineTo(0.88, 1.02); c.lineTo(-0.88, 1.02); c.lineTo(-0.9, 0.86); c.closePath();
    c.fillStyle = '#e6e8ee'; c.fill(); c.clip();
    for (let r = 0; r < 5; r++) for (let q = -5; q <= 5; q++) {
      const x = q * 0.17 + (r & 1 ? 0.085 : 0), y = 0.6 + r * 0.1;
      c.save(); c.translate(x, y); c.rotate(-0.7);
      c.fillStyle = '#7a829c';
      c.beginPath(); c.moveTo(0, -0.04); c.bezierCurveTo(0.05, -0.02, 0.04, 0.04, 0, 0.045); c.bezierCurveTo(-0.045, 0.04, -0.04, -0.02, 0, -0.04); c.fill();
      c.fillStyle = '#e6e8ee'; ell(c, 0.003, 0.012, 0.012, 0.014); c.fill();
      c.fillStyle = '#7a829c'; c.beginPath(); c.arc(0.045, -0.05, 0.007, 0, 7); c.fill();
      c.restore();
    }
    // Fold lines in the cloth.
    c.strokeStyle = 'rgba(70,75,100,.35)'; c.lineWidth = 0.014;
    c.beginPath(); c.moveTo(-0.3, 0.6); c.quadraticCurveTo(-0.15, 0.85, -0.05, 1.05); c.moveTo(0.3, 0.6); c.quadraticCurveTo(0.15, 0.85, 0.05, 1.05); c.stroke();
    c.restore();
    c.beginPath(); c.moveTo(-0.46, 0.5); c.quadraticCurveTo(0, 0.7, 0.46, 0.5); outline(c, 0.018);
  }

  function tuft(c, s) {   // fluffy hair cloud on one side of the head
    const pts = [[0.5, -0.12, 0.1], [0.57, -0.26, 0.13], [0.52, -0.42, 0.13], [0.62, -0.5, 0.1], [0.43, -0.54, 0.1], [0.66, -0.36, 0.09], [0.45, -0.28, 0.12]];
    c.save(); c.scale(s, 1);
    for (const pass of [0, 1]) for (const [x, y, r] of pts) {
      c.beginPath(); c.arc(x, y, r, 0, 7);
      if (pass === 0) { c.lineWidth = 0.04; c.strokeStyle = OUT; c.stroke(); } else { c.fillStyle = GREY; c.fill(); }
    }
    c.strokeStyle = GREYD; c.lineWidth = 0.01; c.lineCap = 'round';
    for (const [x, y, r] of pts) { c.beginPath(); c.arc(x + r * 0.2, y + r * 0.1, r * 0.55, 0.3, 1.8); c.stroke(); }
    c.restore();
  }

  function drawBrow(c, s, raise, tiltv) {   // s: -1 left, 1 right. tiltv > 0 frowns (inner end lower)
    const cx = 0.2 * s, y = -0.27 - raise;
    const ix = cx - s * 0.15, ox = cx + s * 0.17, iy = y + tiltv, oy = y - tiltv * 0.3 + 0.015;
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(ix, iy); c.quadraticCurveTo(cx, y - 0.05, ox, oy);
    c.strokeStyle = OUT; c.lineWidth = 0.1; c.stroke();
    c.strokeStyle = GREY; c.lineWidth = 0.072; c.stroke();
    c.strokeStyle = GREYD; c.lineWidth = 0.01;
    for (let i = 0; i < 6; i++) {   // little hair strokes
      const u = (i + 0.5) / 6, px = lerp(ix, ox, u), py = lerp(iy, oy, u) - Math.sin(Math.PI * u) * 0.04;
      c.beginPath(); c.moveTo(px - s * 0.012, py + 0.022); c.lineTo(px + s * 0.012, py - 0.02); c.stroke();
    }
  }

  function drawEye(c, s, open) {
    const ex = 0.2 * s, ey = -0.1, rx = 0.098, ry = 0.075;
    const cover = open <= 0.08 ? 1 : 0.035 + (1.1 - Math.min(open, 1.2)) * 0.12;   // lid: slightly sleepy by default
    c.lineCap = 'round';
    if (cover >= 0.14) {   // closed: a gentle curve
      c.beginPath(); c.moveTo(ex - rx, ey + 0.012); c.quadraticCurveTo(ex, ey + 0.055, ex + rx, ey + 0.012);
      c.lineWidth = 0.022; c.strokeStyle = OUT; c.stroke();
      return;
    }
    const top = ey - ry + cover;
    c.save();
    ell(c, ex, ey, rx, ry); c.clip();
    c.fillStyle = '#fffaf0'; c.fillRect(ex - rx, ey - ry, rx * 2, ry * 2);
    const px = ex + gx * 0.035, py = ey + 0.01 + gy * 0.03;
    c.fillStyle = '#4a2f22'; c.beginPath(); c.arc(px, py, 0.052, 0, 7); c.fill();
    c.fillStyle = '#120a08'; c.beginPath(); c.arc(px, py, 0.03, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(px - 0.017, py - 0.018, 0.011, 0, 7); c.fill();
    // Heavy upper lid in skin tone.
    c.fillStyle = '#dca67e'; c.fillRect(ex - rx - 0.01, ey - ry - 0.02, rx * 2 + 0.02, top - (ey - ry - 0.02));
    c.restore();
    // Lid line and lower outline.
    c.beginPath(); c.moveTo(ex - rx - 0.005, top + 0.006); c.quadraticCurveTo(ex, top - 0.012, ex + rx + 0.005, top + 0.006);
    c.lineWidth = 0.02; c.strokeStyle = OUT; c.stroke();
    c.beginPath(); c.ellipse(ex, ey, rx, ry, 0, 0.15, Math.PI - 0.15); c.lineWidth = 0.011; c.stroke();
    c.beginPath(); c.moveTo(ex - rx * 0.7, ey + ry + 0.02); c.quadraticCurveTo(ex, ey + ry + 0.045, ex + rx * 0.7, ey + ry + 0.02);   // bag under the eye
    c.lineWidth = 0.008; c.strokeStyle = 'rgba(120,70,50,.45)'; c.stroke();
  }

  function drawMouth(c, m) {
    const y = 0.385, hw = 0.1 + m * 0.04, h = 0.012 + m * 0.085;
    if (m < 0.05) {   // closed: a soft smile under the moustache
      c.beginPath(); c.moveTo(-0.09, y + 0.01); c.quadraticCurveTo(0, y + 0.045, 0.09, y + 0.01); c.lineWidth = 0.02; c.strokeStyle = OUT; c.stroke();
      return;
    }
    const shape = () => { c.beginPath(); c.moveTo(-hw, y); c.quadraticCurveTo(0, y - 0.01, hw, y); c.quadraticCurveTo(hw * 0.7, y + h * 1.5, 0, y + h * 1.5); c.quadraticCurveTo(-hw * 0.7, y + h * 1.5, -hw, y); c.closePath(); };
    c.save();
    shape(); c.fillStyle = '#4b1a1c'; c.fill(); c.clip();
    c.fillStyle = '#e0707a'; ell(c, 0, y + h * 1.5, hw * 0.55, h * 0.55); c.fill();   // tongue
    c.restore();
    shape(); outline(c, 0.018);
  }

  function drawMoustache(c, lift, tw) {
    c.save();
    c.translate(0, -lift * 0.045 - tw * 0.012);
    c.scale(1 + tw * 0.03, 1);
    const half = s => {
      c.save(); c.scale(s, 1);
      c.moveTo(0, 0.185); c.bezierCurveTo(0.16, 0.16, 0.34, 0.18 - lift * 0.03, 0.43, 0.27 - lift * 0.05);
      c.bezierCurveTo(0.5, 0.33 - lift * 0.07, 0.47, 0.41, 0.4, 0.4); c.bezierCurveTo(0.33, 0.39, 0.3, 0.355, 0.22, 0.35);
      c.bezierCurveTo(0.12, 0.345, 0.05, 0.33, 0, 0.325);
      c.restore();
    };
    c.beginPath(); half(1); c.lineTo(0, 0.325); half(-1); c.closePath();
    const g = c.createLinearGradient(0, 0.17, 0, 0.4); g.addColorStop(0, '#dcdee5'); g.addColorStop(1, '#a9aebd');
    c.fillStyle = g; c.fill(); outline(c, 0.022);
    c.save(); c.clip();
    c.strokeStyle = 'rgba(70,75,95,.5)'; c.lineWidth = 0.008; c.lineCap = 'round';
    for (let i = 0; i < 9; i++) for (const s of [-1, 1]) {
      const u = i / 8, x0 = s * (0.03 + u * 0.17), y0 = 0.2 + u * 0.03;
      c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(s * (0.2 + u * 0.12), y0 + 0.07, s * (0.28 + u * 0.18), 0.3 + u * 0.1); c.stroke();
    }
    c.restore();
    c.strokeStyle = 'rgba(255,255,255,.6)'; c.lineWidth = 0.012; c.lineCap = 'round';
    c.beginPath(); c.moveTo(0.08, 0.21); c.quadraticCurveTo(0.22, 0.2, 0.32, 0.25); c.moveTo(-0.08, 0.21); c.quadraticCurveTo(-0.22, 0.2, -0.32, 0.25); c.stroke();
    c.restore();
  }

  function drawHead(c, t) {
    tuft(c, 1); tuft(c, -1);
    for (const s of [-1, 1]) { ell(c, 0.5 * s, 0, 0.065, 0.1); c.fillStyle = '#dd9f78'; c.fill(); outline(c, 0.02); }   // ears
    // Big round bald head.
    ell(c, 0, -0.1, 0.5, 0.56);
    const g = c.createRadialGradient(-0.15, -0.4, 0.05, 0, -0.1, 0.62);
    g.addColorStop(0, '#f6c9a2'); g.addColorStop(0.7, SKIN); g.addColorStop(1, '#d49871');
    c.fillStyle = g; c.fill(); outline(c, 0.024);
    c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 0.025; c.lineCap = 'round';   // shine on the bald head
    c.beginPath(); c.arc(0, -0.1, 0.43, Math.PI * 1.18, Math.PI * 1.4); c.stroke();
    for (const s of [-1, 1]) {   // cheek blush
      const bg = c.createRadialGradient(0.31 * s, 0.1, 0, 0.31 * s, 0.1, 0.13);
      bg.addColorStop(0, 'rgba(235,100,100,.5)'); bg.addColorStop(1, 'rgba(235,100,100,0)');
      c.fillStyle = bg; c.beginPath(); c.arc(0.31 * s, 0.1, 0.13, 0, 7); c.fill();
    }
    c.strokeStyle = 'rgba(150,85,60,.4)'; c.lineWidth = 0.01;   // forehead wrinkle follows the brows
    const wr = -0.42 - Math.max(bL, bR) * 0.5;
    c.beginPath(); c.moveTo(-0.14, wr); c.quadraticCurveTo(0, wr - 0.025, 0.14, wr); c.stroke();
    const b = blink(t) * eyeO;
    drawEye(c, -1, b); drawEye(c, 1, b);
    drawMouth(c, mouth);
    ell(c, 0, 0.12, 0.085, 0.07); c.fillStyle = '#e0987a'; c.fill(); outline(c, 0.018);   // round friendly nose
    c.fillStyle = 'rgba(255,255,255,.45)'; ell(c, -0.025, 0.1, 0.02, 0.012, -0.5); c.fill();
    drawMoustache(c, mouth * 0.6, twitch(t));
    drawBrow(c, -1, bL, tL); drawBrow(c, 1, bR, tR);
  }

  function bubble(c, t) {   // "..." thought bubble
    const x = 0.68, y = -0.66;
    c.fillStyle = '#fff'; c.strokeStyle = OUT; c.lineWidth = 0.014;
    for (const [bx, by, r] of [[0.52, -0.5, 0.022], [0.57, -0.56, 0.032]]) { c.beginPath(); c.arc(bx, by, r, 0, 7); c.fill(); c.stroke(); }
    ell(c, x, y, 0.2, 0.1); c.fill(); c.stroke();
    c.fillStyle = OUT;
    for (let i = 0; i < 3; i++) {
      c.globalAlpha = reduced ? 1 : 0.35 + 0.65 * Math.max(0, Math.sin(t / 260 - i * 0.9));
      c.beginPath(); c.arc(x - 0.08 + i * 0.08, y, 0.018, 0, 7); c.fill();
    }
    c.globalAlpha = 1;
  }

  function draw(t) {
    const cv = $('face'); if (!cv) return;
    const size = Math.round(cv.clientWidth * Math.min(2, window.devicePixelRatio || 1));
    if (size < 40) return;
    if (cv.width !== size) cv.width = cv.height = size;
    const k = reduced ? 1 : 0.12;
    // Targets per state.
    let o = 1, tx = 0, ty = 0, gl = 1, tbL = 0, tbR = 0, ttL = 0, ttR = 0, tt = 0;
    if (state === 'listening') { o = 1.15; tbL = tbR = 0.05; }
    else if (state === 'thinking') { tx = 0.9; ty = -0.8; tbL = 0.045; ttL = -0.005; ttR = 0.03; tt = 0.04; }
    else if (state === 'error') { o = 0; gl = 0.35; ttL = ttR = 0.015; tt = -0.03; }
    else if (state === 'idle' && !reduced) { tx = Math.sin(t / 2300) * 0.2; ty = Math.sin(t / 3100) * 0.1; }
    eyeO = lerp(eyeO, o, k); gx = lerp(gx, tx, k); gy = lerp(gy, ty, k); glow = lerp(glow, gl, k);
    bL = lerp(bL, tbL, k); bR = lerp(bR, tbR, k); tL = lerp(tL, ttL, k); tR = lerp(tR, ttR, k); tilt = lerp(tilt, tt, k);
    const want = state === 'speaking' ? (reduced ? 0.45 : speechLevel(t)) : 0;
    mouth = reduced ? want : lerp(mouth, want, want > mouth ? 0.5 : 0.25);
    const lv = state === 'listening' ? Math.min(1, api.level * 12) : state === 'speaking' ? mouth : 0;
    live = lerp(live, reduced ? 0 : lv, 0.3);
    const bob = reduced ? 0 : Math.sin(t / 1300) * 0.008 + (state === 'speaking' ? mouth * 0.014 : 0);
    const rot = reduced ? tilt : tilt + Math.sin(t / 2700) * 0.012 + (state === 'speaking' ? Math.sin(t / 380) * 0.012 : 0);
    const breath = reduced ? 0 : Math.sin(t / 1300) * 0.006;

    const c = cv.getContext('2d'), S = size / 2;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, size, size);
    c.setTransform(S, 0, 0, S, S, S);
    // Soft warm circular glow behind the head.
    const gr = 0.78 + live * 0.12;
    const hg = c.createRadialGradient(0, -0.1, 0.1, 0, -0.1, gr);
    hg.addColorStop(0, `rgba(255,196,110,${(0.5 + live * 0.35) * glow})`); hg.addColorStop(0.65, `rgba(255,170,80,${0.22 * glow})`); hg.addColorStop(1, 'rgba(255,170,80,0)');
    c.fillStyle = hg; c.beginPath(); c.arc(0, -0.1, gr, 0, 7); c.fill();
    c.save(); c.translate(0, breath); drawBody(c); c.restore();
    c.save(); c.translate(0, bob); c.translate(0, 0.45); c.rotate(rot); c.translate(0, -0.45);
    c.scale(0.95, 0.95); c.translate(0, -0.02);
    drawHead(c, t);
    c.restore();
    if (state === 'thinking') bubble(c, t);
    if (state === 'error') {
      c.fillStyle = '#e8dcc8'; c.textAlign = 'center';
      const zy = reduced ? 0 : Math.sin(t / 500) * 0.02;
      c.font = 'italic 700 0.14px system-ui, sans-serif'; c.fillText('z', 0.6, -0.5 + zy);
      c.font = 'italic 700 0.09px system-ui, sans-serif'; c.fillText('z', 0.72, -0.64 + zy);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  function loop(t) {
    const lvl = state === 'speaking' ? speechLevel(t) : 0;
    $('orb').style.setProperty('--lvl', lvl.toFixed(3));
    raf = open && !reduced && !document.hidden ? requestAnimationFrame(loop) : 0; }
  function kick() { if (!raf) raf = requestAnimationFrame(loop); }

  function setState(s, msg) {
    state = STATES.includes(s) ? s : 'idle';
    $('voiceScreen').dataset.state = state;
    $('vStatus').textContent = state === 'error' ? 'Something went wrong' : (msg || TEXT[state]);
    $('vErr').textContent = state === 'error' ? (msg || 'Please try again.') : '';
    $('vTalk').setAttribute('aria-label', state === 'listening' ? 'Tap to stop' : 'Tap to talk');
    $('vTalk').textContent = state === 'listening' ? '■' : '🎤';
    if (open) kick();
  }

  // Send each answer clip through an analyser so the mouth follows the real sound.
  function attach(audio) {
    audio.addEventListener('playing', () => setState('speaking'));
    const end = () => { if (analyser === mine) analyser = null; };
    let mine = null;
    audio.addEventListener('ended', end); audio.addEventListener('pause', end); audio.addEventListener('error', end);
    try {
      const ctx = typeof getAudioCtx === 'function' ? getAudioCtx() : null;
      // A context that is not running would silence the answer, so then play normally.
      if (!ctx || ctx.state !== 'running') return;
      const a = ctx.createAnalyser();
      a.fftSize = 512;
      ctx.createMediaElementSource(audio).connect(a);
      a.connect(ctx.destination);
      mine = analyser = a; buf = new Uint8Array(a.fftSize);
    } catch { mine = analyser = null; }   // keep playing normally
  }

  // Thinking or speaking is over: go back to idle (a listening or error state stays).
  function done() { if (state === 'thinking' || state === 'speaking') setState('idle'); }

  function badge() {
    const cloud = document.body.classList.contains('cloud');
    $('vBadge').textContent = cloud ? 'Cloud: sends data out' : 'Private: on this computer';
    $('vBadge').classList.toggle('cloud', cloud);
  }
  function text(id, t) { const el = $(id); el.textContent = t; el.hidden = !t; }

  $('vClose').onclick = () => api.onClose?.();
  $('vTalk').onclick = () => api.onTalk?.();
  $('orb').onclick = () => api.onTalk?.();   // tapping the ball also talks
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) api.onClose?.(); });
  document.addEventListener('visibilitychange', () => { if (open) kick(); });
  window.addEventListener('resize', () => { if (open && reduced) draw(performance.now()); });
  new MutationObserver(badge).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  Object.assign(api, {
    state: setState, done, attach,
    isOpen: () => open,
    show() { open = true; $('voiceScreen').hidden = false; badge(); setState('idle'); kick(); $('vTalk').focus(); },
    hide() { open = false; $('voiceScreen').hidden = true; analyser = null; },
    user(t) { text('vYou', t); text('vAi', ''); },
    answer(t) { text('vAi', t); },
  });
  text('vYou', ''); text('vAi', '');
  // Hidden debug: window.faceDebug('speaking') shows a state without using the microphone.
  window.faceDebug = (s, msg) => { if (!open) api.show(); setState(s, msg); };
  return api;
})();
