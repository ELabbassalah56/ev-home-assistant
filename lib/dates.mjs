// Today's date for web searches, so news questions search for today and not for an old "today".
// Uses this computer's time zone (or config "timeZone", for example "Africa/Cairo").
const OPT = { day: 'numeric', month: 'long', year: 'numeric' };

export function today(d = new Date(), timeZone = undefined) {
  const tz = timeZone ? { timeZone } : {};
  return {
    ar: new Intl.DateTimeFormat('ar-EG-u-nu-latn', { ...OPT, ...tz }).format(d),          // 10 ديسمبر 2026
    en: new Intl.DateTimeFormat('en-GB', { ...OPT, ...tz }).format(d),                     // 10 December 2026
    weekdayAr: new Intl.DateTimeFormat('ar-EG', { weekday: 'long', ...tz }).format(d),     // الخميس
    weekdayEn: new Intl.DateTimeFormat('en-GB', { weekday: 'long', ...tz }).format(d),     // Thursday
  };
}

// "today" words in a search query become the date. A news query with no date gets the date added.
const TODAY_WORDS = /(^|\s)(النهارده|النهاردة|النهاردا|انهارده|اليوم|دلوقتي|حاليا|حالياً)(?=$|[\s؟?.!،,])|\b(today|tonight|right now|currently)\b/gi;
const HAS_DATE = /\d{1,2}\s+\S+\s+\d{4}|\d{4}-\d{2}-\d{2}|\b20\d\d\b/;

export function datedQuery(query, { news = false, date = today(), arabic = /[؀-ۿ]/.test(query) } = {}) {
  const d = arabic ? date.ar : date.en;
  // Template placeholders such as {current_date} or {{date}} (copied from a pasted prompt) never go out.
  let q = String(query || '').replace(/\{\{?\s*[\w.-]{1,40}\s*\}\}?/g, ' ').replace(/\s+/g, ' ').trim();
  const had = TODAY_WORDS.test(q);
  TODAY_WORDS.lastIndex = 0;
  if (had) q = q.replace(TODAY_WORDS, (m, pre) => `${pre || (m.startsWith(' ') ? ' ' : '')}${d}`).replace(/\s+/g, ' ').trim();
  if (!had && news && !HAS_DATE.test(q)) q = `${q.replace(/[؟?]+$/, '')} ${d}`;
  // The same date only once ("أخبار مصر 11 ديسمبر 2026 11 ديسمبر 2026").
  const at = q.indexOf(d);
  if (at >= 0) q = (q.slice(0, at + d.length) + q.slice(at + d.length).split(d).join(' ')).replace(/\s+/g, ' ').trim();
  return q;
}
