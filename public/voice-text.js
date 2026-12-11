// Text for the voice: what Rafiq says, and the short yes/no it listens for after asking to search.

// Clean an answer before speech: no direction marks, code, list marks, emoji, markdown or raw links.
function cleanForSpeech(t) {
  const arabic = /[؀-ۿ]/.test(t);
  return Mizaj.stripMarks(t)
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/^[ \t]*(?:[-•*▪◦]|\d{1,2}[.)])[ \t]+/gm, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[*_#`>|]/g, '')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/https?:\/\/\S+/g, arabic ? 'لينك' : 'a link');
}

// The spoken answer to "تحب أدور على النت؟" (Cloud mode only). Only a short answer made of yes words (or of no
// words) counts: "موافق", "أيوة تمام", "لأ". A longer sentence that only contains "تمام" is not an answer.
const ApprovalWords = (() => {
  const norm = t => String(t || '').toLowerCase()
    .replace(/[ًٌٍَُِّْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const YES = new Set(['موافق', 'أيوة', 'أيوه', 'ايوا', 'تمام', 'دور', 'ماشي', 'آه', 'yes', 'yeah', 'yep', 'approve', 'ok', 'okay'].map(norm));
  const NO = new Set(['لأ', 'لا', 'لاء', 'بلاش', 'الغي', 'إلغاء', 'no', 'nope', 'reject', 'cancel'].map(norm));
  // How Whisper wrote "موافق" in real tests (11 Dec): "موحف", "مو أفرق". A long yes word (5+ letters) also
  // matches with one letter wrong or missing, spaces ignored. Short words must match exactly.
  const HEARD_YES = new Set(['موحف'].map(norm));
  const LONG_YES = [...YES].filter(w => w.length >= 5);
  function oneOff(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  }
  function match(text) {
    const words = norm(text).split(' ').filter(Boolean);
    if (!words.length || words.length > 3) return null;
    if (words.every(w => YES.has(w))) return 'yes';
    if (words.every(w => NO.has(w))) return 'no';
    const joined = words.join('');
    // Never "مش موافق" / "موافقش" (Egyptian "I do not agree"): a near match must not start with مش or end in ش.
    if (/^مش|ش$/.test(joined)) return null;
    if (HEARD_YES.has(joined) || LONG_YES.some(w => oneOff(w, joined))) return 'yes';
    return null;
  }
  return { match, norm };
})();
