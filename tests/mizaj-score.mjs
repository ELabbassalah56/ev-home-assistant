// Scores one answer with the mizaj checks (eval/report.py in github.com/ELabbassalah56/mizaj). Lower risk is better.
//   glued_al:    "الAPI" (ال glued to an English word; mizaj wants الـAPI)
//   ascii_punct: ASCII , ; ? that close an Arabic clause (should be ، ؛ ؟)
//   risky_raw:   English runs with digits or symbols that the model left without direction marks
//   risky_shown: the same after the page's display fixer (public/bidi.js); should always be 0
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../public/bidi.js', import.meta.url), 'utf8');
export const Mizaj = new Function(`${src}\nreturn Mizaj;`)();

const AR = '[؀-ۿ]';
const GLUED_AL = new RegExp(`(?:^|[^${'؀-ۿ'}])(?:ال|لل|بال|وال)[A-Za-z]`, 'g');

function asciiPunct(text) {
  let n = 0;
  const re = /[,;?]/g; let m;
  while ((m = re.exec(text)) !== null) {
    const before = text.slice(0, m.index).replace(/[\s\u2066\u2069\u200e]+$/, '').slice(-1);
    const after = text.slice(m.index + 1).replace(/^[\s\u2066\u2069\u200e]+/, '').slice(0, 1);
    if ((new RegExp(AR).test(before) || new RegExp(AR).test(after)) && !(/\d/.test(before) && /\d/.test(after))) n++;
  }
  return n;
}

function riskyRuns(text) {
  const prot = [];
  Mizaj.PROTECTED.lastIndex = 0; let m;
  while ((m = Mizaj.PROTECTED.exec(text)) !== null) prot.push([m.index, m.index + m[0].length]);
  let n = 0;
  Mizaj.RUN.lastIndex = 0;
  while ((m = Mizaj.RUN.exec(text)) !== null) {
    if (prot.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const { run } = Mizaj.trimRun(m[0]);
    if (!run || !Mizaj.worthWrapping(run)) continue;
    const next = text.slice(m.index + m[0].indexOf(run) + run.length).slice(0, 1);
    if (/[0-9%$/:#+&@_().-]/.test(run) || ',;?!:()'.includes(next) && next) n++;
  }
  return n;
}

export function score(text) {
  const arabic = new RegExp(AR).test(text);
  const s = {
    arabic,
    glued_al: (text.match(GLUED_AL) || []).length,
    ascii_punct: asciiPunct(text),
    risky_raw: arabic ? riskyRuns(text) : 0,
    risky_shown: arabic ? riskyRuns(Mizaj.wrapBidi(text)) : 0,
  };
  s.risk = s.glued_al + s.ascii_punct + s.risky_raw;
  return s;
}

// Words from other dialects or formal Arabic inside an Egyptian answer (mizaj: one dialect only).
const NOT_EGYPTIAN = /(?:^|[^\u0600-\u06FF])(كلشي|برشا|كيما|هيك|هلق|بدي|بدك|شو|ليش|وايد|زين|هال[\u0600-\u06FF]+|سوف|لن|لم|ليس|هذا|هذه|الذي|التي|علّي)(?=$|[^\u0600-\u06FF])/g;
// English tech words written in Arabic letters (mizaj: keep them in English).
const TRANSLITERATED = /(ستورج|ستوريج|باك ?اب|لاب ?توب|راوتر|ريستارت|ترمنال|تيرمنال|باكجات|ميتينغ|ميتنج|فولدر|داتابيز|سيرفر|ابديت|سيتينج|لوجين)/g;

export function language(text) {
  return { dialect_slips: (text.match(NOT_EGYPTIAN) || []).length, transliterated: (text.match(TRANSLITERATED) || []).length };
}
