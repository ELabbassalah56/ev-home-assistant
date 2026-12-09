// Cloud mode gets only chat turns asked and answered in Cloud mode. A Private turn from this same visit,
// a personal message, or an answer from brain notes never goes to the cloud as history.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const src = await fs.readFile(new URL('../../public/history.js', import.meta.url), 'utf8');
const chatHistoryFor = new Function(`${src}; return chatHistoryFor;`)();

const visit = [
  { role: 'user', content: 'PRIVATE-Q what is a GPU', mode: 'private' },
  { role: 'assistant', content: 'PRIVATE-A a graphics card', mode: 'private' },
  { role: 'user', content: 'how much is my salary', mode: 'private', personal: true },
  { role: 'assistant', content: 'PERSONAL-A', mode: 'private', personal: true },
  { role: 'user', content: 'CLOUD-Q what is my thread note', mode: 'cloud' },
  { role: 'assistant', content: 'BRAIN-A from your notes', mode: 'cloud', route: 'brain' },
  { role: 'user', content: 'RESTORED private', mode: 'private', restored: true },
  { role: 'user', content: 'CLOUD-Q2 tell me a joke', mode: 'cloud' },
  { role: 'assistant', content: 'CLOUD-A2 a joke', mode: 'cloud' },
  { role: 'user', content: 'NO-MODE old turn' },
];

test('History: Cloud mode never gets a Private turn from the same visit', () => {
  const sent = chatHistoryFor(visit, 'cloud').map(m => m.content);
  assert.deepEqual(sent, ['CLOUD-Q what is my thread note', 'CLOUD-Q2 tell me a joke', 'CLOUD-A2 a joke']);
  for (const bad of ['PRIVATE', 'PERSONAL', 'salary', 'BRAIN', 'RESTORED', 'NO-MODE'])
    assert.ok(!sent.some(t => t.includes(bad)), `${bad} went to the cloud`);
});

test('History: Private mode keeps the whole chat (it stays on this computer), only role and text', () => {
  const sent = chatHistoryFor(visit, 'private');
  assert.equal(sent.length, visit.length);
  assert.deepEqual(Object.keys(sent[0]), ['role', 'content']);
  assert.equal(chatHistoryFor(visit, 'private', 3).length, 3);
});
