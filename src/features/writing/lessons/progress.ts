import { readExamRecovery, writeExamRecovery } from '../../../storage/examRecovery';
import { readWorkbook, type Workbook, type WritingCourse, type WritingTask } from './course';
import { suggestedSupport, tracks, type Support } from './catalog';

export type Rewrite = {
  phase: 'ready' | 'paused' | 'review';
  seconds: number;
  text: string;
  checks: boolean[];
  revision?: string;
};
export type LessonProgress = {
  book: Workbook;
  rewrite: Rewrite;
  support: Support;
};

// Keep the original two storage keys so existing workbooks reopen in place.
function progressKey(course: WritingCourse) {
  const suffix = course.id === 'line' || course.id === 'discussion' ? course.task : course.id;
  return `writing:lessons:v1:${suffix}`;
}

export function readRewrite(course: WritingCourse, saved: Rewrite | null): Rewrite {
  const limit = course.task === '1' ? 1200 : 2400;
  const active = saved?.phase === 'paused' || saved?.phase === 'review';
  const seconds = active && Number.isInteger(saved.seconds) && saved.seconds >= 0 && saved.seconds <= limit
    ? saved.seconds : limit;
  const review = saved?.phase === 'review' || seconds === 0;
  return {
    phase: review ? 'review' : active ? 'paused' : 'ready',
    seconds,
    text: active && typeof saved.text === 'string' ? saved.text : '',
    checks: course.checks.map((_, i) => review && saved?.checks?.[i] === true),
    revision: review && typeof saved?.revision === 'string' ? saved.revision : undefined,
  };
}

export function loadProgress(owner: string | null): Record<string, LessonProgress> {
  return Object.fromEntries(Object.values(tracks).flat().map(course => {
    const key = progressKey(course);
    const support = readExamRecovery(owner, key + ':support');
    return [course.id, {
      book: readWorkbook(course, readExamRecovery(owner, key)),
      rewrite: readRewrite(course, readExamRecovery(owner, key + ':timed')),
      support: support === 'hints' || support === 'guided' || support === 'timed' ? support : suggestedSupport(course),
    }];
  }));
}

// Timer ticks must never save a stale copy of the lesson or change the selected mode.
export function saveProgress(owner: string | null, course: WritingCourse, patch: Partial<LessonProgress>) {
  const key = progressKey(course);
  const pending: Partial<LessonProgress> = {};
  if (patch.book && !writeExamRecovery(owner, key, patch.book)) pending.book = patch.book;
  if (patch.rewrite && !writeExamRecovery(owner, key + ':timed', patch.rewrite)) pending.rewrite = patch.rewrite;
  if (patch.support && !writeExamRecovery(owner, key + ':support', patch.support)) pending.support = patch.support;
  return Object.keys(pending).length ? pending : undefined;
}

export const lastTaskKey = 'writing:lessons:last';
export const lastCourseKey = (task: WritingTask) => `writing:lessons:last:${task}`;

export function resolveCourse(task: WritingTask, id: unknown) {
  return tracks[task].find(item => item.id === id) ?? tracks[task][0];
}
