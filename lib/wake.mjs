// Wake words (version 2, 9 Dec): local Whisper writes down each short piece of speech, and this file
// checks if the piece STARTS with one of your wake words. The list is yours to edit (Settings, saved in
// data/wake-words.json). Default: "يا رفيق", "رفيق", "Hey Rafiq". "Hey EV" is gone.
// No training is needed. Version 3 (later): a small openWakeWord model, so Whisper runs only after the wake word.

export const DEFAULT_WAKE_WORDS = ['يا رفيق', 'رفيق', 'Hey Rafiq'];

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا').replace(/[ىیئ]/g, 'ي').replace(/ک/g, 'ك').replace(/ڤ/g, 'ف').replace(/ة/g, 'ه')
    .replace(/[ً-ْـ]/g, '')            // short vowel marks and tatweel
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')                 // punctuation becomes a space
    .replace(/\s+/g, ' ').trim();
}

// Ways Whisper writes a word (after normalize). Real outputs from Rafiq's own voice (9 Dec):
// Arabic mode: "يا رفيقى، الساعة كم؟", "رفيق نور المكتب", "هي رفيك"; English mode: "Yeah, Rafiq.", "Hey Rafiq".
// A word not in this table must be heard exactly (after normalize).
const RAFIQ = ['رفيق', 'رفيك', 'rafiq', 'rafik', 'rafeeq', 'rafeek', 'rafique', 'rafeq', 'rafic', 'refik'];
// Whisper sometimes joins "Hey Rafiq" into one word ("Erafik, turn on the light.", 9 Dec).
RAFIQ.push('erafik', 'erafiq', 'herafik', 'herafiq');
const ALIASES = [
  ['يا', 'ya', 'yah', 'yaa', 'yeah'],
  ['hey', 'hi', 'hay', 'hei', 'هاي', 'هي'],
  RAFIQ,
];
// After a greeting ("يا رفيقي") these spellings are fine too. Alone at the start they are normal words
// ("رفيقي في الشغل ..." = "my colleague at work ..."), so they never wake without the greeting.
const AFTER_GREETING = { رفيق: ['رفيقي', 'رفقي', 'rafiqi'] };

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function wordPattern(word, afterGreeting) {
  const group = ALIASES.find(g => g.includes(word));
  const forms = [...(group || [word])];
  if (afterGreeting && group === RAFIQ) forms.push(...AFTER_GREETING.رفيق);
  return `(?:${forms.map(esc).join('|')})`;
}

// Cleans a list from Settings: 1 to 10 entries, each 1 to 4 words and at most 40 characters, no duplicates.
export function cleanWakeWords(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const w of list) {
    const s = String(w ?? '').replace(/\s+/g, ' ').trim();
    if (!s || s.length > 40 || !normalize(s) || normalize(s).split(' ').length > 4) continue;
    if (!out.some(o => normalize(o) === normalize(s))) out.push(s);
  }
  return out.length && out.length <= 10 ? out : null;
}

// Builds the matcher for a list. Longer phrases are tried first ("يا رفيق" before "رفيق").
export function buildWake(words = DEFAULT_WAKE_WORDS) {
  const phrases = words.map(w => normalize(w).split(' ')).filter(p => p[0]).sort((a, b) => b.length - a.length);
  const alts = phrases.map(p => p.map((w, i) => wordPattern(w, i > 0)).join('\\s+'));
  return new RegExp(`^\\s*(?:${alts.join('|')})(?=\\s|$)`, 'u');
}

let current = buildWake();
export function setWakeWords(words) { current = buildWake(words); }

// Returns null (no wake word), or { rest } = the words after the wake word ("" if you only said the wake word).
export function matchWake(text, wake = current) {
  const n = normalize(text);
  const m = n.match(wake);
  if (!m) return null;
  // Keep the rest in the ORIGINAL text (with its punctuation): drop as many words as the wake part had.
  const wakeWords = m[0].trim().split(' ').length;
  const words = String(text).trim().split(/\s+/).filter(w => normalize(w));
  const rest = words.slice(wakeWords).join(' ').replace(/^[\s,،.!?؟:;-]+/, '');
  return { rest };
}

// For "<wake word>, <command>" heard first in another language: the command is written again in your language.
// Drop the wake part: the words before the first comma (if it is in the first 3 words).
export function dropLeadingWake(text) {
  const hit = matchWake(text);
  if (hit) return hit.rest;
  const m = String(text).match(/^\s*(\S+(?:\s+\S+){0,2}?)\s*[,،!.]\s*(.+)$/u);
  return m ? m[2].trim() : '';
}
