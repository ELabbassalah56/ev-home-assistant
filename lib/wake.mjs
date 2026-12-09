// Wake word "Hey EV" (version 1): local Whisper writes down each short piece of speech,
// and this file checks if the piece STARTS with the name EV.
// No training is needed, and it understands Egyptian Arabic and English.
// Version 2 (later): a small openWakeWord model, so Whisper runs only after the wake word.

// Ways Whisper writes "EV" / "Hey EV", after normalize(). Add new ones here if EV does not wake.
const GREETING = '(?:hey|hi|hay|hei|ok|okay|ya|هاي|هيه|هي|يا|اوكي|ايه|اي)';
// Real Whisper outputs from the laptop (30 Nov): "Hey, Evie!", "AEV, what time…", "هاي إيهي، …", "إفي …".
const NAME_EN = '(?:ev|eve|evie|evy|evee|eevee|eevie|ivy|eavy|aev|ayev|evey|amy)';
const NAME_AR = '(?:ايفي|ايف|ايفيه|ايفى|يفي|ايهي|افي|ايفي)';
// "ايه" alone is NOT a name: "إيه" means "what" ("إيه إيه إيه؟" must not wake EV).
// "Hey Rafiq" (9 Dec): English only for now, and the greeting is required, so a sentence that only
// mentions Rafiq ("Rafiq is ...") does not wake it. "يا رفيق" comes after a test with the owner's voice.
const GREETING_RAFIQ = '(?:hey|hi|hay|hei|ok|okay)';
const NAME_RAFIQ = '(?:rafiq|rafik|rafeeq|rafeek|rafique|rafeq|rafic|refik)';
const WAKE = new RegExp(`^\\s*(?:(?:${GREETING}\\s+)?(?:${NAME_EN}|${NAME_AR})|${GREETING_RAFIQ}\\s+${NAME_RAFIQ})(?=\\s|$)`, 'u');

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا').replace(/[ىیئ]/g, 'ي').replace(/ک/g, 'ك').replace(/ڤ/g, 'ف').replace(/ة/g, 'ه')
    .replace(/[ً-ْـ]/g, '')            // short vowel marks and tatweel
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')                 // punctuation becomes a space
    .replace(/\s+/g, ' ').trim();
}

// Returns null (no wake word), or { rest } = the words after the wake word ("" if you only said "Hey EV").
export function matchWake(text) {
  const n = normalize(text);
  const m = n.match(WAKE);
  if (!m) return null;
  // Keep the rest in the ORIGINAL text (with its punctuation): drop as many words as the wake part had.
  const wakeWords = m[0].trim().split(' ').length;
  const rest = String(text).trim().split(/\s+/).slice(wakeWords).join(' ').replace(/^[\s,،.!?؟:;-]+/, '');
  return { rest };
}

// For "Hey EV, <command>" heard first in English: the command is written again in your language.
// Drop the wake part: the words before the first comma (if it is in the first 3 words).
export function dropLeadingWake(text) {
  const hit = matchWake(text);
  if (hit) return hit.rest;
  const m = String(text).match(/^\s*(\S+(?:\s+\S+){0,2}?)\s*[,،!.]\s*(.+)$/u);
  return m ? m[2].trim() : '';
}
