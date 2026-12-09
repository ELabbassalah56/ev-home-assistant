// Wake words: "يا رفيق", "رفيق" (at the start) and "Hey Rafiq" wake by default, with the spellings Whisper
// really wrote for Rafiq's voice. "Hey EV" no longer wakes. "رفيق" inside a sentence does not wake.
// The list can be changed (Settings), and a bad list is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchWake, buildWake, cleanWakeWords, DEFAULT_WAKE_WORDS } from '../../lib/wake.mjs';

test('Wake: default words wake, the rest is the command', () => {
  assert.deepEqual(DEFAULT_WAKE_WORDS, ['يا رفيق', 'رفيق', 'Hey Rafiq']);
  for (const t of ['يا رفيق', 'يا رفيق!', 'رفيق', 'Hey Rafiq', 'Hey, Rafiq!', 'hi rafik', 'يا رفيقي', 'ya rafiq'])
    assert.deepEqual(matchWake(t), { rest: '' }, t);
  // Real Whisper outputs for Rafiq's own voice (9 Dec).
  assert.equal(matchWake('يا رفيقى  الساعة كم؟').rest, 'الساعة كم؟');
  assert.equal(matchWake('Yeah, Rafiq.  الساعة كم؟').rest, 'الساعة كم؟');
  assert.equal(matchWake('رفيق نور المكتب').rest, 'نور المكتب');
  assert.equal(matchWake('هي رفيك، what time is it؟').rest, 'what time is it؟');
  assert.equal(matchWake('Hey Rafiq, turn on the light.').rest, 'turn on the light.');
  assert.equal(matchWake('Erafik, turn on the light.').rest, 'turn on the light.');
  // Arabic letter forms and short vowels do not matter.
  assert.ok(matchWake('يَا رَفِيق'));
});

test('Wake: "Hey EV" and its Arabic forms no longer wake', () => {
  for (const t of ['Hey EV', 'Hey, Evie!', 'هاي إيفي', 'هاي إيفي، نور المكتب', 'يا إيفي شغل المروحة', 'AEV, what time is it?'])
    assert.equal(matchWake(t), null, t);
});

test('Wake: رفيق inside a sentence, or a similar word at the start, does not wake', () => {
  for (const t of ['قول لرفيق', 'أنا ورفيق في البيت', 'شكرا يا رفيق', 'رفيقي في الشغل طيب', 'رفيقة', 'يا رفيقة',
    'I named it rafiq', 'Tell Rafiq hello', 'Hey. Roughly.', 'Hey rafiqa', 'يا باشا', 'هاي يا باشا'])
    assert.equal(matchWake(t), null, t);
});

test('Wake: a changed list is used, and a bad list is refused', () => {
  const mine = buildWake(['يا صاحبي', 'Hey Rafiq']);
  assert.equal(matchWake('يا صاحبي، الساعة كام؟', mine).rest, 'الساعة كام؟');
  assert.equal(matchWake('رفيق نور المكتب', mine), null);
  assert.deepEqual(cleanWakeWords([' يا رفيق ', 'يا رفيق', '', 'Hey Rafiq']), ['يا رفيق', 'Hey Rafiq']);
  assert.equal(cleanWakeWords([]), null);
  assert.equal(cleanWakeWords('رفيق'), null);
  assert.equal(cleanWakeWords(['one two three four five']), null);
});
