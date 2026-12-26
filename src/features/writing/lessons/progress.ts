import { invalidRecovery, recoverySnapshot, writeExamRecovery } from '../../../storage/examRecovery';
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

export type SaveFailure = 'failed' | 'conflict';

// Keep each legacy payload intact. Compare its envelope (including the revision)
// separately so a timer tick cannot revert another tab's book or support choice.
export function createProgressStore(owner: string | null) {
  const versions = new Map<string, string | null | typeof invalidRecovery>();
  const pending = new Map<string, unknown>();
  const load = <T,>(key: string) => {
    const snapshot = recoverySnapshot<T>(owner, key);
    versions.set(key, snapshot === invalidRecovery ? invalidRecovery : snapshot?.raw ?? null);
    return snapshot === invalidRecovery ? null : snapshot?.data ?? null;
  };
  const initial: Record<string, LessonProgress> = Object.fromEntries(Object.values(tracks).flat().map(course => {
    const key = progressKey(course);
    const support = load(key + ':support');
    return [course.id, {
      book: readWorkbook(course, load<Workbook>(key)),
      rewrite: readRewrite(course, load<Rewrite>(key + ':timed')),
      support: support === 'hints' || support === 'guided' || support === 'timed' ? support : suggestedSupport(course),
    }];
  }));
  function save(course: WritingCourse, patch: Partial<LessonProgress>): SaveFailure | undefined {
    if (!owner) return 'failed';
    const key = progressKey(course);
    if (patch.book) pending.set(key, patch.book);
    if (patch.rewrite) pending.set(key + ':timed', patch.rewrite);
    if (patch.support) pending.set(key + ':support', patch.support);
    let failure: SaveFailure | undefined;
    for (const field of [key, key + ':timed', key + ':support']) {
      if (!pending.has(field)) continue;
      const disk = recoverySnapshot(owner, field);
      if (disk === invalidRecovery || (disk?.raw ?? null) !== versions.get(field)) {
        failure = 'conflict';
        continue;
      }
      const revision = crypto.randomUUID();
      if (!writeExamRecovery(owner, field, pending.get(field), revision)) {
        failure ??= 'failed';
        continue;
      }
      const saved = recoverySnapshot(owner, field);
      if (!saved || saved === invalidRecovery || JSON.parse(saved.raw).revision !== revision) {
        failure = 'conflict';
        continue;
      }
      versions.set(field, saved.raw);
      pending.delete(field);
    }
    return failure;
  }
  return { initial, save };
}

export const lastTaskKey = 'writing:lessons:last';
export const lastCourseKey = (task: WritingTask) => `writing:lessons:last:${task}`;

export function resolveCourse(task: WritingTask, id: unknown) {
  return tracks[task].find(item => item.id === id) ?? tracks[task][0];
}
