import { afterEach, expect, test, vi } from 'vitest';
import { clearAccountExamRecovery, writeExamRecovery } from '../../storage/examRecovery';
import { reading } from './reading';
import { assist, begin, DAY, delayed, finish, keyFor, matches, persist, readBook, respond, suggest, updateBook } from './journal';

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
const lesson = reading[0];
const [guide, check, last] = lesson.items;
const initial = readBook('student', lesson).book;

test('a retry retains the original error and help history even when the correction is accurate', () => {
  const first = respond({ ...begin(lesson, check, 10), draft: 'True' }, check, 12);
  expect(first.phase).toEqual('answer');
  const next = respond(assist({ ...first, draft: 'Not Given' }, 'hint'), check, 13);
  expect(next.phase).toEqual('review');
  expect(next.answers).toEqual([{ at: 12, text: 'True', support: [] }, { at: 13, text: 'Not Given', support: ['hint'] }]);
  expect(respond(next, check, 17)).toBe(next);
  expect(finish(next, 'checked', 19)).toBe(next);
  expect(matches({ ...guide, options: undefined, accepted: ['Arctic fox'] }, ' ARCTIC  fox ')).toBe(true);
  expect(matches({ ...guide, options: undefined, accepted: ['Arctic fox'] }, 'the Arctic fox')).toBe(false);
  expect(matches({ ...guide, options: undefined }, 'some text')).toBeUndefined();
});

test('unfinished work, exposure time and exhaustion have separate meanings', () => {
  const reviewed = respond({ ...begin(lesson, guide, 12), draft: 'False' }, guide, 15);
  const done = finish({ ...reviewed, draft: 'Only staff.' }, 'checked', 20);
  const revised = finish({ ...done, draft: 'Only research staff.', phase: 'review' }, 'unsure', 35);
  const book = updateBook(initial, revised, 35);
  expect(revised.revisions).toEqual(['Only staff.', 'Only research staff.']);
  expect(suggest(lesson, book, DAY + 19).ready).toBe(false);
  expect(suggest(lesson, book, DAY + 20).ready).toBe(true);
  const early = begin(lesson, check, DAY + 19);
  const later = begin(lesson, last, DAY + 20);
  expect(delayed(early, book)).toBe(false);
  expect(delayed(later, book)).toBe(true);
  const full = updateBook(updateBook(book, early, DAY + 19), later, DAY + 20);
  expect(suggest(lesson, full, DAY * 3)).toMatchObject({ unfinished: later, ready: false, fresh: undefined });
});

test('an unseen follow-up is requested before showing the model', () => {
  const item = { ...guide, options: undefined, follow: 'Why?' };
  const first = respond({ ...begin(lesson, item, 1), draft: 'Trial' }, item, 2);
  expect(first.phase).toBe('follow');
  expect(respond(first, item, 3)).toBe(first);
  expect(respond({ ...first, draft: 'Reason' }, item, 4)).toMatchObject({ followUp: 'Reason', phase: 'review' });
});

test('owner and stale snapshot checks preserve the first tab, other accounts and unrelated recovery scopes', () => {
  const draft = updateBook(initial, begin(lesson, guide, 4), 4);
  expect(persist('student', lesson, '', draft)).toMatchObject({ book: draft });
  const snapshot = readBook('student', lesson);
  expect(persist('student', lesson, '', draft)).toBe('conflict');
  expect(readBook('other', lesson).book).toEqual(initial);
  expect(persist('other', lesson, '', draft)).toMatchObject({ book: draft });
  clearAccountExamRecovery('student');
  expect(persist('student', lesson, snapshot.token, draft)).toBe('conflict');
  expect(readBook('other', lesson).book).toEqual(draft);
  expect(readBook('student', lesson).book).toEqual(initial);
});

test('unreadable, mismatched or duplicate entries are preserved, quota errors are recoverable', () => {
  const base = begin(lesson, guide, 4);
  for (const entries of [[null], [base, base], [{ ...base, phase: 'done' }], [{ ...base, id: 'other' }], [{ ...base, answers: [1] }]]) {
    writeExamRecovery('student', keyFor(lesson), { current: guide.id, entries });
    expect(readBook('student', lesson).damaged).toBe(true);
    expect(persist('student', lesson, '', initial)).toBe('conflict');
  }
  const draft = updateBook(initial, base, 4);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
  expect(persist('other', lesson, '', draft)).toBe('failed');
  expect(persist('other', lesson, '', draft)).toMatchObject({ book: draft });
});
