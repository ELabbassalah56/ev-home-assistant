// Wake phrase: "Hey Rafiq" wakes (English, greeting required), "Hey EV" still works, and a sentence
// that only mentions Rafiq or رفيق does not wake. "يا رفيق" is not a wake phrase yet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchWake } from '../../lib/wake.mjs';

test('Wake: "Hey Rafiq" and common Whisper spellings wake, the rest is the command', () => {
  for (const t of ['Hey Rafiq', 'Hey, Rafiq!', 'hi rafik', 'OK Rafeeq.', 'hey rafeek', 'Hey Rafique', 'okay rafiq'])
    assert.deepEqual(matchWake(t), { rest: '' }, t);
  assert.equal(matchWake('Hey, Rafiq, turn on the light.').rest, 'turn on the light.');
  assert.equal(matchWake('hi rafik what time is it').rest, 'what time is it');
});

test('Wake: "Hey EV" variants still wake', () => {
  for (const t of ['Hey EV', 'Hey, EV, turn on the light.', 'Hi Evie, how are you?', 'Hey, Evie!', 'AEV, what time is it?',
    'هاي إيفي', 'هاي إيفي، نور المكتب', 'يا إيفي شغل المروحة'])
    assert.ok(matchWake(t), t);
});

test('Wake: a sentence that only mentions Rafiq or رفيق does not wake', () => {
  for (const t of ['Rafiq is my friend', 'I named it rafiq', 'Tell Rafiq hello', 'رفيق', 'رفيق جميل', 'يا رفيق', 'Hey rafiqa',
    'every day is good', 'Eventually it works', 'إيه إيه إيه؟', 'Heavy rain'])
    assert.equal(matchWake(t), null, t);
});
