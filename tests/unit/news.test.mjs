// News routing: questions about what is happening now must go to the web-search card, not a guess.
// Run: node --test tests/unit/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCurrent } from '../../lib/assistant.mjs';

test('current-events questions are caught', () => {
  for (const q of [
    'ماذا يحدث اليوم في إيجيبت؟',
    'إيه اللي بيحصل في مصر النهارده؟',
    "what's going on in Egypt today?",
    'what is happening in the world right now',
    'إيه الأخبار؟',
  ]) assert.ok(isCurrent(q), q);
});

test('normal fact questions are not news', () => {
  for (const q of [
    'ما هي عاصمة مصر؟',
    'what is the capital of Egypt?',
    'how many legs does a spider have',
    'اكتب لي إيميل لصاحبي',
  ]) assert.ok(!isCurrent(q), q);
});
