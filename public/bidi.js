// Mixed Arabic/English display fixer, from mizaj (https://github.com/ELabbassalah56/mizaj, script.js "BiDi fixer").
// MIT License (copyright the mizaj authors), full text in licenses/mizaj-LICENSE.
//
// Every English run with letters, digits or tech punctuation (API, v2.4.1, $5,000, 9.8 GB, localhost:3000) is
// wrapped in invisible Unicode isolates (U+2066 ... U+2069), so it shows in the right order inside Arabic text.
// Only for the screen: Copy, Save and speech use the original text, and Mizaj.stripMarks removes the marks.
const Mizaj = (() => {
  const LRI = '\u2066', PDI = '\u2069';
  // Latin-led runs and tech punctuation, stopping before Arabic letters. Digits: ASCII, Arabic-Indic and
  // Extended Arabic-Indic. A digit-group separator joins the run only between two digits.
  const DIGIT = '0-9\\u0660-\\u0669\\u06F0-\\u06F9';
  const RUN_START = `[\\$A-Za-z${DIGIT}(/]`;
  const RUN_BODY = `(?:[A-Za-z${DIGIT}_.'’+#/&%@():\\-]|(?<=[${DIGIT}])[,\\u060C\\u066B\\u066C](?=[${DIGIT}]))*`;
  const RUN = new RegExp(`${RUN_START}${RUN_BODY}(?:[ \\t]+${RUN_START}${RUN_BODY})*`, 'g');
  const PROTECTED = /(\u2066[\s\S]*?\u2069)|(```[\s\S]*?```)/g;
  const TRAILING = '.,;:!?،؛';
  const ARABIC = /[؀-ۿ]/;

  function trimRun(raw) {
    let start = 0, end = raw.length;
    while (end > 0 && TRAILING.includes(raw[end - 1])) end--;
    while (start < end && TRAILING.includes(raw[start])) start++;
    return { run: raw.slice(start, end), leading: raw.slice(0, start), trailing: raw.slice(end) };
  }
  function worthWrapping(run) {
    return /[A-Za-z]/.test(run) || run.startsWith('$') || /[%$.,/:#+&@_-]/.test(run);
  }
  function processPlain(text) {
    return text.replace(RUN, raw => {
      const p = trimRun(raw);
      return p.run && worthWrapping(p.run) ? p.leading + LRI + p.run + PDI + p.trailing : raw;
    });
  }
  // Wraps English runs. Text with no Arabic letter is returned as it is (nothing to fix).
  function wrapBidi(text) {
    text = String(text ?? '');
    if (!ARABIC.test(text)) return text;
    let out = '', pos = 0, m;
    PROTECTED.lastIndex = 0;
    while ((m = PROTECTED.exec(text)) !== null) {
      out += processPlain(text.slice(pos, m.index)) + m[0];
      pos = m.index + m[0].length;
    }
    return out + processPlain(text.slice(pos));
  }
  // Removes every direction mark: isolates, embeddings, overrides, LRM/RLM/ALM.
  function stripMarks(text) {
    return String(text ?? '').replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '');
  }
  return { wrapBidi, stripMarks, RUN, PROTECTED, trimRun, worthWrapping };
})();
