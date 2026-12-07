// Run: node tests/facts.test.mjs   (no server, no model: a fake model, a fake kiwix and a fake web search)
// Tests the "no guessing" path: fact question detection, the checker, offline Wikipedia, Private and Cloud fact answers.
import assert from 'node:assert/strict';
import http from 'node:http';
import { isFactQuestion, checkAnswer, splitQuote, keywords, kiwixLookup, norm } from '../lib/facts.mjs';
import { Assistant } from '../lib/assistant.mjs';

let n = 0;
const ok = name => { n++; console.log(`ok ${n} ${name}`); };

// 1. Which questions are fact questions.
for (const t of ['What is the capital of Australia?', 'Who invented the telephone?', 'When did World War 2 end?', 'How many people live in Cairo?',
  'عاصمة أستراليا إيه؟', 'مين اخترع التليفون؟', 'امتى كانت حرب أكتوبر؟', 'كام عدد سكان مصر؟', 'مين أول رئيس لمصر؟', 'فين برج إيفل؟'])
  assert.equal(isFactQuestion(t), true, t);
for (const t of ['Who are you?', 'How do I cook rice?', 'Tell me a joke please', 'What should I eat today?', 'إنت عامل إيه النهارده؟',
  'إزاي أعمل مكرونة؟', 'عايز معلومات عن القطط', 'hello there', 'تنصحني أذاكر إزاي؟', 'What do you think about cats?'])
  assert.equal(isFactQuestion(t), false, t);
ok('fact questions found, chat and advice left alone');

// 2. The checker (the "refuter" without a model).
const src = 'Canberra is the capital city of Australia. It was founded in 1913. كانبرا هي عاصمة أستراليا وتأسست سنة ١٩١٣.';
assert.equal(checkAnswer({ answer: 'The capital of Australia is Canberra.', quote: 'Canberra is the capital city of Australia.', source: src }).ok, true);
assert.equal(checkAnswer({ answer: 'The capital of Australia is Adelaide.', quote: 'Adelaide is the capital of Australia.', source: src }).ok, false);
assert.equal(checkAnswer({ answer: 'It was founded in 1920.', source: src }).ok, false);
assert.equal(checkAnswer({ answer: 'اتأسست سنة 1913.', quote: 'كانبرا هي عاصمة أستراليا', source: src }).ok, true, 'Arabic digits = Western digits');
assert.equal(checkAnswer({ answer: 'عاصمة أستراليا هي أديلايد.', quote: 'أديلايد هي عاصمة أستراليا', source: src }).ok, false);
assert.equal(checkAnswer({ answer: 'Canberra.', source: '' }).ok, false, 'no source, no answer');
assert.equal(norm('إسكندرية ٢٠٢٦'), 'اسكندريه 2026');
ok('checker: right answer passes, made-up name, number or quote fails');

// 3. Model output parts and search words.
assert.deepEqual(splitQuote('QUOTE: "Canberra is the capital."\nANSWER: Canberra.'), { quote: 'Canberra is the capital.', answer: 'Canberra.' });
assert.equal(splitQuote('just text').answer, 'just text');
assert.equal(keywords('What is the capital of Australia?'), 'capital Australia');
assert.equal(keywords('عاصمة أستراليا إيه؟'), 'عاصمة أستراليا');
ok('quote/answer split and search words');

// 4. A fake kiwix-serve: search page with links, and an article.
const kiwix = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/search') {
    if (/nothing/.test(u.searchParams.get('pattern'))) return res.end('<html>No results</html>');
    res.setHeader('content-type', 'text/html');
    return res.end(`<a href="/content/${u.searchParams.get('books.name')}/A/Canberra">Canberra</a>`);
  }
  if (u.pathname === '/catalog/v2/entries') {
    return res.end('<feed><entry><name>wikipedia_ar_all</name><language>ara</language></entry><entry><name>wikipedia_en_all</name><language>eng</language></entry></feed>');
  }
  if (u.pathname.startsWith('/content/')) {
    res.setHeader('content-type', 'text/html');
    return res.end('<html><head><title>Canberra</title></head><body><p>Canberra is the capital city of Australia. It was founded in 1913 and has about 470,000 people.</p><p>Other text about the lake and the parliament building in the city.</p><script>x()</script></body></html>');
  }
  res.statusCode = 404; res.end();
});
await new Promise(r => kiwix.listen(0, '127.0.0.1', r));
const kcfg = { url: `http://127.0.0.1:${kiwix.address().port}`, books: { en: 'wikipedia_en', ar: 'wikipedia_ar' } };
const found = await kiwixLookup(kcfg, 'capital Australia', false, 'What is the capital of Australia?');
assert.equal(found.length, 1);
assert.match(found[0].text, /Canberra is the capital/);
assert.doesNotMatch(found[0].text, /x\(\)/);
assert.deepEqual(await kiwixLookup(kcfg, 'nothing here', false), []);
assert.deepEqual(await kiwixLookup({ url: 'http://127.0.0.1:1', books: { en: 'x' }, timeoutMs: 500 }, 'a', false), [], 'kiwix off: no crash');
const { kiwixBooks } = await import('../lib/facts.mjs');
assert.deepEqual(await kiwixBooks({ url: kcfg.url }), { ar: 'wikipedia_ar_all', en: 'wikipedia_en_all' });
assert.equal((await kiwixLookup({ url: kcfg.url }, 'عاصمة أستراليا', true, 'عاصمة أستراليا إيه؟')).length, 1, 'book names from the catalog');
ok('offline Wikipedia lookup (fake kiwix), book names from the catalog, and kiwix off');

// 5. The assistant with a fake model and a fake web search.
let modelReply = '', modelCalls = 0, searchCalls = 0, searchReply = null;
const make = (facts) => {
  const a = new Assistant({
    cfg: { privateNames: [], ollama: { model: 'qwen' }, cloudLlm: { enabled: true, provider: 'groq', model: 'big' }, search: { provider: 'groq' }, facts },
    baseDir: '.', brain: { ensure: async () => {}, search: () => [] }, learned: null,
    gate: { groqSearch: async () => { searchCalls++; return searchReply; } },
    memory: { load: async () => [{ text: 'Sam was born on 9 June 2012.' }], promptBlock: async () => '' },
  });
  a.chat = async () => { modelCalls++; return { text: modelReply, by: 'local', model: 'qwen' }; };
  a.learn = async () => {};
  return a;
};
const ask = (a, text, mode = 'private') => a.handle([{ role: 'user', content: text }], null, { mode });

// 5a. Private, kiwix finds the page, model answers from it: answer with a source.
let a = make({ kiwix: kcfg });
modelReply = 'QUOTE: Canberra is the capital city of Australia.\nANSWER: The capital of Australia is Canberra.';
let r = await ask(a, 'What is the capital of Australia?');
assert.equal(r.route, 'facts'); assert.equal(r.checked, true);
assert.match(r.reply, /Canberra/); assert.match(r.sources[0].title, /Wikipedia/);
// 5b. Private, model makes something up: EV says it is not sure, and offers a search.
modelReply = 'QUOTE: Adelaide is the capital of Australia.\nANSWER: The capital is Adelaide.';
r = await ask(a, 'What is the capital of Australia?');
assert.equal(r.unsure, true); assert.match(r.reply, /not sure/); assert.ok(r.offer, 'search button offered');
// 5c. Model says the source does not answer.
modelReply = 'QUOTE: none\nANSWER: NOT IN SOURCE';
r = await ask(a, 'عاصمة أستراليا إيه؟');
assert.equal(r.unsure, true); assert.match(r.reply, /مش متأكد/);
// 5d. Family memory is a source too (no kiwix).
a = make({});
modelReply = 'QUOTE: Sam was born on 9 June 2012.\nANSWER: Sam was born in 2012.';
r = await ask(a, 'When was Sam born?');
assert.equal(r.route, 'facts'); assert.equal(r.sources[0].title, 'Family memory');
// 5e. Facts off: the old path (model answer with the warning).
a = make({ enabled: false });
modelReply = 'Adelaide.';
r = await ask(a, 'What is the capital of Australia?');
assert.equal(r.route, 'local'); assert.equal(r.caution, true);
// 5f. Not a fact question: normal chat, no lookup.
a = make({ kiwix: kcfg });
modelReply = 'Rice: wash it, then cook 15 minutes.';
r = await ask(a, 'How do I cook rice?');
assert.equal(r.route, 'local');
ok('Private mode: answers only from a source, else "not sure" + search button');

// 5g. Cloud mode: a fact question goes to web search, with sources; no Accept needed (the question goes to Groq anyway).
a = make({});
searchCalls = 0;
searchReply = { answer: 'The capital of Australia is Canberra, founded in 1913.', sources: [{ title: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Canberra', text: 'Canberra ... founded in 1913' }] };
r = await ask(a, 'What is the capital of Australia?', 'cloud');
assert.equal(searchCalls, 1); assert.equal(r.route, 'search'); assert.equal(r.checked, true); assert.equal(r.sources[0].ref, 'https://en.wikipedia.org/wiki/Canberra');
// Number not in the search text: answer shown with the warning.
searchReply = { answer: 'Canberra was founded in 1920.', sources: [{ title: 'W', url: 'https://w', text: 'Canberra was founded in 1913' }] };
r = await ask(a, 'When was Canberra founded?', 'cloud');
assert.equal(r.checked, false); assert.equal(r.caution, true);
// A live question in Cloud mode: searched right away (no approval card).
searchReply = { answer: 'Today in Cairo it is 24 degrees and sunny.', sources: [{ title: 'Weather', url: 'https://weather.example', text: '' }] };
r = await ask(a, "What's the weather in Cairo today?", 'cloud');
assert.equal(r.route, 'search');
// The same live question in Private mode: still the approval card.
r = await ask(a, "What's the weather in Cairo today?", 'private');
assert.equal(r.route, 'approval');
// Search fails: the normal cloud answer runs.
searchReply = null;
modelReply = 'Canberra.';
r = await ask(a, 'What is the capital of Australia?', 'cloud');
assert.notEqual(r.route, 'search');
ok('Cloud mode: fact and live questions use web search, with sources and a number check');

kiwix.close();
console.log(`\nAll ${n} groups passed.`);
