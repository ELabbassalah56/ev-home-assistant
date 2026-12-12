// Mizaj display fixer and speech cleaning. Run: node --test tests/unit/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripMarks, MIZAJ_LITE } from '../../lib/mizaj.mjs';

const Mizaj = new Function(`${fs.readFileSync(new URL('../../public/bidi.js', import.meta.url), 'utf8')}\nreturn Mizaj;`)();
const MARKS = /[‎‏؜‪-‮⁦-⁩]/;
const SAMPLES = [
  'السعر $5,000 شامل الـVAT، والإصدار v2.4.1 جاهز.',
  'افتح localhost:3000 بعد npm run dev، والمساحة 9.8 GB من 10 GB.',
  'الـWi-Fi بطيء؟ جرب تعمل restart للـrouter.',
];

test('the page wraps English runs in Arabic text, and leaves English-only text alone', () => {
  const shown = Mizaj.wrapBidi(SAMPLES[0]);
  assert.ok(shown.includes('⁦$5,000⁩') && shown.includes('⁦v2.4.1⁩'));
  for (const s of SAMPLES) {
    const w = Mizaj.wrapBidi(s);
    assert.equal(w.split('⁦').length, w.split('⁩').length, 'balanced isolates');
  }
  assert.equal(Mizaj.wrapBidi('Version v2.4.1, price $5.'), 'Version v2.4.1, price $5.');
});

test('speech text has no direction marks (page and server)', () => {
  for (const s of SAMPLES) {
    const marked = Mizaj.wrapBidi(s) + '‎‏‫';
    assert.ok(!MARKS.test(Mizaj.stripMarks(marked)));
    assert.ok(!MARKS.test(stripMarks(marked)));
    assert.equal(stripMarks(Mizaj.wrapBidi(s)), s);
  }
});

test('the mizaj-lite rules stay short (about 150 tokens)', () => {
  assert.ok(MIZAJ_LITE.length < 700, `rules are ${MIZAJ_LITE.length} characters`);
  assert.ok(!MARKS.test(MIZAJ_LITE));
});

test('the page strips marks before speaking and loads the fixer', () => {
  const speechText = fs.readFileSync(new URL('../../public/voice-text.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
  assert.ok(speechText.includes('return Mizaj.stripMarks(t)'));
  assert.ok(html.indexOf('bidi.js') > 0 && html.indexOf('bidi.js') < html.indexOf('voice-text.js') && html.indexOf('voice-text.js') < html.indexOf('app.js'));
});
