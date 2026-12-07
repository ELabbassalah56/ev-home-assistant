// Mixed Arabic + English speech: split text by script, then join the audio parts into one WAV.
import { parseWav, resample, trimSilence, makeWav } from './audio.mjs';

// Arabic punctuation and digits sit inside U+0600-06FF but are not letters: treat them as neutral.
const ARABIC_NEUTRAL = /[،؛؟٪-٭۔٠-٩۰-۹]/;
const isArabicLetter = ch => /[؀-ۿ]/.test(ch) && !ARABIC_NEUTRAL.test(ch);
const isLatinLetter = ch => /\p{Script=Latin}/u.test(ch);

export function scriptOf(ch) {
  if (isArabicLetter(ch)) return 'ar';
  if (isLatinLetter(ch)) return 'lat';
  return null; // space, punctuation, digits: goes with the run before it
}

// Returns [{ script: 'ar' | 'lat', text }]. One script only -> one run with the whole text.
export function splitRuns(text) {
  const runs = [];
  let pendingLead = ''; // neutral characters before the first letter
  for (const ch of text) {
    const s = scriptOf(ch);
    const last = runs[runs.length - 1];
    if (s === null) {
      if (last) last.text += ch; else pendingLead += ch;
    } else if (last && last.script === s) {
      last.text += ch;
    } else {
      runs.push({ script: s, text: (runs.length ? '' : pendingLead) + ch });
    }
  }
  if (!runs.length) return [{ script: 'lat', text }];
  return moveArticle(mergeTiny(runs)).map(r => ({ ...r, text: r.text.trim() })).filter(r => r.text);
}

// "الـ meeting": the Arabic article belongs to the English word. EGTTS speaks a lone "الـ" badly,
// so the English voice says it as "el" (Egyptian pronunciation): "el meeting".
function moveArticle(runs) {
  for (let i = 0; i < runs.length - 1; i++) {
    const m = runs[i].script === 'ar' && runs[i + 1].script === 'lat' && runs[i].text.match(/(^|\s)الـ?\s*$/);
    if (!m) continue;
    runs[i].text = runs[i].text.slice(0, m.index);
    runs[i + 1].text = 'el ' + runs[i + 1].text.trimStart();
  }
  return runs.filter(r => r.text.trim()).reduce((acc, r) => {
    const p = acc[acc.length - 1];
    if (p && p.script === r.script) p.text += ' ' + r.text; else acc.push(r);
    return acc;
  }, []);
}

// A run with fewer than 2 letters (like a lone "X") joins the neighbour run.
function mergeTiny(runs) {
  const letters = r => [...r.text].filter(c => scriptOf(c)).length;
  let out = runs.map(r => ({ ...r }));
  for (;;) {
    if (out.length < 2) return out;
    const i = out.findIndex(r => letters(r) < 2);
    if (i < 0) return out;
    const j = i > 0 ? i - 1 : 1; // previous run, or the next one if first
    if (j < i) out[j].text += out[i].text; else out[j].text = out[i].text + out[j].text;
    out.splice(i, 1);
    // neighbours of the same script now touch: join them
    out = out.reduce((acc, r) => {
      const p = acc[acc.length - 1];
      if (p && p.script === r.script) p.text += r.text; else acc.push(r);
      return acc;
    }, []);
  }
}

// EGTTS can ramble on a very short text (a lone "al" prefix gave 7 s). Cap each part by its letter count.
export function maxSecsFor(text) {
  return 0.4 + 0.2 * [...text].filter(c => scriptOf(c)).length;
}

// parts: [{ wav: Buffer, eg: boolean, maxSecs?: number }] -> one WAV. 24000 Hz if any part is EGTTS, else 22050.
export function joinWavs(parts, gapMs = 80) {
  const rate = parts.some(p => p.eg) ? 24000 : 22050;
  const gap = new Int16Array(Math.round(rate * gapMs / 1000));
  const pieces = parts.map(p => {
    const w = parseWav(p.wav);
    let s = trimSilence(resample(w.samples, w.rate, rate), rate);
    if (p.maxSecs && s.length > p.maxSecs * rate) s = fadeOut(s.subarray(0, Math.round(p.maxSecs * rate)), Math.round(rate * 0.02));
    return s;
  });
  let total = gap.length * (pieces.length - 1);
  for (const p of pieces) total += p.length;
  const out = new Int16Array(total);
  let pos = 0;
  pieces.forEach((p, i) => {
    if (i) pos += gap.length;
    out.set(p, pos); pos += p.length;
  });
  return makeWav(out, rate);
}

// Short fade at the end so a cut does not click.
function fadeOut(samples, n) {
  const out = Int16Array.from(samples);
  for (let i = 0; i < n && i < out.length; i++) out[out.length - 1 - i] = Math.round(out[out.length - 1 - i] * i / n);
  return out;
}
