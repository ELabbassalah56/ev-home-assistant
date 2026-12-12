// Speed check for spoken Arabic turns in Private mode (owner's report 11 Dec: first word 8-11 s, first sound 12-15 s).
// Sends 5 turns to the running Rafiq (http://127.0.0.1:8787), as the page does, and measures:
//   first word  = time until the first streamed words (or the whole answer for cards)
//   first piece = time until the first piece the page would speak is complete (rule "old" or "new")
//   first sound = first piece + the time Karim needs to make that piece
// Run: node tests/lag-eval.mjs <label> [old|new]
import fs from 'node:fs';
const label = process.argv[2] || 'run', rule = process.argv[3] || 'new';
const BASE = 'http://127.0.0.1:8787';
const turns = ['إزيك يا رفيق؟', 'يعني إيه ذكاء اصطناعي؟', 'قولي هي أخبار مصر النهاردة و أسعار الذهب والعقارات والطقس', 'طب احكيلي نكتة', 'إيه أحسن وقت أشرب فيه قهوة؟'];
const words = t => (t.match(/[\p{L}\p{N}]+/gu) || []).length;
// The page's first piece: a sentence end, or a comma after 4 words; "new" also cuts after 8 words at a space.
function firstPiece(t) {
  const s = t.match(/^([\s\S]*?[.!?؟\n])(\s+|$)/);
  let c = null;
  for (const m of t.matchAll(/([,،;:])(\s+)/g)) { const head = t.slice(0, m.index + 1); if (words(head) >= 4) { c = head; break; } }
  let w = null;
  if (rule === 'new') { const m = t.match(/^((?:\s*[^\s]+){8})\s/u); if (m) w = m[1]; }
  return [s?.[1], c, w].filter(Boolean).sort((a, b) => a.length - b.length)[0] || null;
}
const history = [], rows = [];
for (const q of turns) {
  history.push({ role: 'user', content: q });
  const t0 = Date.now();
  const r = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: history, stream: true, mode: 'private', spoken: true, speaker: 'man' }) });
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '', shown = '', firstWord = null, pieceAt = null, piece = null, result = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
      if (msg.done) { result = msg; continue; }
      firstWord ??= Date.now() - t0;
      shown += msg.delta;
      if (!piece && (piece = firstPiece(shown))) pieceAt = Date.now() - t0;
    }
  }
  const total = Date.now() - t0;
  firstWord ??= total;
  // Not streamed (cards, rules): the page speaks sentence by sentence; "new" also cuts a long first sentence.
  if (!piece) { const all = (result?.reply || shown).trim(); const sent = all.match(/[^.!?؟\n]+[.!?؟]*/)?.[0] || all; piece = (rule === 'new' && firstPiece(sent + ' ')) || sent; pieceAt = total; }
  const s0 = Date.now();
  await (await fetch(`${BASE}/api/tts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: piece.slice(0, 300), voice: 'clear', mode: 'private' }) })).arrayBuffer();
  const tts = Date.now() - s0;
  history.push({ role: 'assistant', content: result?.reply || shown, route: result?.route });
  rows.push({ q, route: result?.route, firstWord, piece: words(piece), firstSound: pieceAt + tts, tts });
  console.log(`${q.slice(0, 30).padEnd(30)} route ${String(result?.route).padEnd(9)} first word ${(firstWord / 1000).toFixed(1)} s, first sound ${((pieceAt + tts) / 1000).toFixed(1)} s (piece ${words(piece)} words, Karim ${(tts / 1000).toFixed(1)} s)`);
}
fs.mkdirSync('data/model-eval', { recursive: true });
fs.writeFileSync(`data/model-eval/lag-${label}.json`, JSON.stringify(rows, null, 2));
