// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest';
import { begin, journalKey, persistJournal, readJournal, result, type Entry } from './journal';
import { skills } from './materials';

const skill = skills.line;
const entry: Entry = { ...begin(skill.checks[0], false, 10), draft: 'A', first: 'A', submitted: 20, completed: 30,
  choices: [[0], [1]], phase: 'review' };
const key = 'fieldbook-exam-recovery-v1:alice:' + journalKey('line');
afterEach(() => localStorage.clear());

test.each([ { phase: 'write' }, { submitted: 8 }, { completed: 12 }, { choices: [[0], [0]] },
  { choices: [[2, 0], [1]] }, { id: 'withdrawn-v0' } ] as Partial<Entry>[])('inconsistent state is not evidence %j', patch => {
  const invalid = { ...entry, ...patch };
  expect(result(invalid, skill)).toBe('pending');
  localStorage.setItem(key, JSON.stringify({ owner: 'alice', version: 1, data: { stamp: '1', current: invalid.id, entries: [invalid] } }));
  expect(readJournal('alice', 'line').damaged).toBe(true);
});

test.each(['{', 'null', '{"owner":"bob","version":1}', JSON.stringify({ version: 1, owner: 'alice',
  data: { stamp: 'a', current: entry.id, entries: [entry, entry] } })])('keeps malformed local records untouched', text => {
  localStorage.setItem(key, text);
  expect(persistJournal('alice', 'line', '', { stamp: 'b', current: entry.id, entries: [entry] })).toBe('conflict');
  expect(localStorage.getItem(key)).toBe(text);
});
