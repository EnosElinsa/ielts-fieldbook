import { afterEach, expect, test, vi } from 'vitest';
import {
  clearAccountExamRecovery, readExamRecovery, writeExamRecovery,
} from '../../../storage/examRecovery';
import { tracks } from './catalog';
import { readWorkbook, type WritingCourse } from './course';
import { createProgressStore, lastCourseKey, lastTaskKey, readRewrite, resolveCourse } from './progress';
import { report } from './report';

const owner = 'workbook-a';
const key = 'writing:lessons:v1:1';
const suffixes: Record<string, string> = {
  line: '1', bar: 'bar', pie: 'pie', table: 'table', mixed: 'mixed', process: 'process', cycle: 'cycle', map: 'map',
  discussion: '2', opinion: 'opinion', tradeoffs: 'tradeoffs', solutions: 'solutions', questions: 'questions',
};

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

function legacy(course: WritingCourse) {
  return {
    book: {
      step: course.lessons.length,
      answers: course.lessons.map((lesson, i) => lesson.kind === 'choice' ? { choice: lesson.correct }
        : { text: course.id + ' paragraph ' + i, compared: true, checked: true }),
      notes: course.notes.map((_, i) => course.id + ' plan ' + i),
      checks: course.checks.map(() => true),
      sentence: course.id + ' sentence',
    },
    rewrite: {
      phase: 'review' as const, seconds: course.task === '1' ? 123 : 2200, text: course.id + ' original',
      checks: course.checks.map((_, i) => i === 0), revision: course.id + ' revision',
    },
    support: 'timed' as const,
  };
}

test('all thirteen v1 workbooks, timed rewrites, support and last locations round-trip under their old keys', () => {
  const courses = Object.values(tracks).flat();
  expect(courses.map(course => course.id).sort()).toEqual(Object.keys(suffixes).sort());
  for (const course of courses) {
    const scope = 'writing:lessons:v1:' + suffixes[course.id];
    const { book, rewrite, support } = legacy(course);
    writeExamRecovery(owner, scope, book);
    writeExamRecovery(owner, scope + ':timed', rewrite);
    writeExamRecovery(owner, scope + ':support', support);
  }
  writeExamRecovery(owner, 'writing:lessons:last', '2');
  writeExamRecovery(owner, 'writing:lessons:last:1', 'map');
  writeExamRecovery(owner, 'writing:lessons:last:2', 'opinion');
  const store = createProgressStore(owner);
  expect(readExamRecovery(owner, lastTaskKey)).toBe('2');
  expect(resolveCourse('1', readExamRecovery(owner, lastCourseKey('1'))).id).toBe('map');
  expect(resolveCourse('2', readExamRecovery(owner, lastCourseKey('2'))).id).toBe('opinion');
  expect(resolveCourse('1', 'opinion')).toBe(report);
  for (const course of courses) {
    const scope = 'writing:lessons:v1:' + suffixes[course.id];
    const original = legacy(course);
    expect(store.initial[course.id]).toEqual(original);
    const book = { ...original.book, sentence: 'Second sentence' };
    const rewrite = { ...original.rewrite, revision: 'Second revision' };
    expect(store.save(course, { book, rewrite, support: 'hints' })).toBeUndefined();
    expect(readWorkbook(course, readExamRecovery(owner, scope))).toEqual(book);
    expect(readRewrite(course, readExamRecovery(owner, scope + ':timed'))).toEqual(rewrite);
    expect(readExamRecovery(owner, scope + ':support')).toBe('hints');
  }
  expect(localStorage.length).toBe(13 * 3 + 3);
});

test('two blank tabs cannot overwrite a first answer or resurrect a draft after a reset with identical contents', () => {
  const first = createProgressStore(owner);
  const stale = createProgressStore(owner);
  const { book } = legacy(report);
  expect(first.save(report, { book })).toBeUndefined();
  expect(stale.save(report, { book: { ...book, sentence: 'stale edit' } })).toBe('conflict');
  expect(first.save(report, { book: { ...book, sentence: 'intentional edit' } })).toBeUndefined();
  expect(stale.save(report, {})).toBe('conflict');
  expect(createProgressStore(owner).initial.line.book.sentence).toBe('intentional edit');
  const reset = readWorkbook(report, null);
  expect(first.save(report, { book: reset })).toBeUndefined();
  const afterReset = createProgressStore(owner);
  expect(first.save(report, { book })).toBeUndefined();
  expect(first.save(report, { book: reset })).toBeUndefined();
  expect(afterReset.save(report, { book })).toBe('conflict');
  expect(createProgressStore(owner).initial.line.book).toEqual(reset);
  expect(first.save(report, { book })).toBeUndefined();
});

test('timer ticks cannot reverse another tab’s restart or overwrite workbook and mode changes', () => {
  const { book, rewrite } = legacy(report);
  const active = { ...rewrite, phase: 'paused' as const, revision: undefined };
  writeExamRecovery(owner, key + ':timed', active);
  const other = createProgressStore(owner);
  const timer = createProgressStore(owner);
  expect(other.save(report, { book, support: 'hints' })).toBeUndefined();
  expect(timer.save(report, { rewrite: { ...active, seconds: 122 } })).toBeUndefined();
  const fresh = createProgressStore(owner);
  expect(fresh.initial.line).toMatchObject({ book, support: 'hints', rewrite: { text: active.text, seconds: 122 } });
  const reset = readRewrite(report, null);
  expect(fresh.save(report, { rewrite: reset })).toBeUndefined();
  expect(timer.save(report, { rewrite: { ...active, seconds: 121 } })).toBe('conflict');
  expect(createProgressStore(owner).initial.line).toEqual({ book, support: 'hints', rewrite: reset });
});

test('partial quota failure retries only pending scopes, keeps the latest edits and respects concurrent changes', () => {
  const { book, rewrite } = legacy(report);
  const writer = createProgressStore(owner);
  const fail = () => { throw new Error('quota'); };
  const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(fail);
  expect(writer.save(report, { book, rewrite })).toBe('failed');
  expect(readExamRecovery(owner, key)).toBeNull();
  expect(readExamRecovery(owner, key + ':timed')).toMatchObject(rewrite);
  const other = createProgressStore(owner);
  expect(other.save(report, { rewrite: readRewrite(report, null) })).toBeUndefined();
  writes.mockImplementationOnce(fail);
  expect(writer.save(report, { book: { ...book, sentence: 'newer' } })).toBe('failed');
  expect(writer.save(report, {})).toBeUndefined();
  expect(createProgressStore(owner).initial.line).toMatchObject({ book: { sentence: 'newer' }, rewrite: { phase: 'ready' } });
  writes.mockImplementationOnce(fail);
  expect(writer.save(report, { book })).toBe('failed');
  expect(createProgressStore(owner).save(report, { book: readWorkbook(report, null) })).toBeUndefined();
  expect(writer.save(report, {})).toBe('conflict');
  expect(createProgressStore(owner).initial.line.book).toEqual(readWorkbook(report, null));
});

test('owner isolation and clearing prevent an open tab from restoring deleted work', () => {
  const original = legacy(report);
  expect(createProgressStore(owner).save(report, original)).toBeUndefined();
  writeExamRecovery(owner, lastTaskKey, '1');
  const stale = createProgressStore(owner);
  const other = createProgressStore('workbook-b');
  expect(other.initial.line.book).toEqual(readWorkbook(report, null));
  expect(other.save(report, { book: { ...original.book, sentence: 'B only' } })).toBeUndefined();
  clearAccountExamRecovery(owner);
  expect(stale.save(report, original)).toBe('conflict');
  expect(createProgressStore(null).save(report, original)).toBe('failed');
  expect(localStorage.length).toBe(1);
  expect(createProgressStore('workbook-b').initial.line.book.sentence).toBe('B only');
});

test('malformed recovery and foreign owner wrappers cannot be replaced by an apparently blank draft', () => {
  const path = 'fieldbook-exam-recovery-v1:' + owner + ':' + key;
  for (const raw of ['broken', JSON.stringify({ version: 1, owner: 'someone-else', data: legacy(report).book })]) {
    localStorage.setItem(path, raw);
    const writer = createProgressStore(owner);
    expect(writer.initial.line.book).toEqual(readWorkbook(report, null));
    expect(writer.save(report, { book: legacy(report).book })).toBe('conflict');
    expect(localStorage.getItem(path)).toBe(raw);
  }
});
