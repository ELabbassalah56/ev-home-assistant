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
  let q = String(query || '').trim();
  const had = TODAY_WORDS.test(q);
  TODAY_WORDS.lastIndex = 0;
  if (had) q = q.replace(TODAY_WORDS, (m, pre) => `${pre || (m.startsWith(' ') ? ' ' : '')}${d}`).replace(/\s+/g, ' ').trim();
  if (!had && news && !HAS_DATE.test(q)) q = `${q.replace(/[؟?]+$/, '')} ${d}`;
  return q;
}
