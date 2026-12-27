import type { ExamAttempt } from '../../domain/exam/types';
import { reviewableMistakes } from '../../domain/exam/questionRevisions';
import { learnRoutes, reasonLesson } from './routes';
import { shortPath } from '../writing/transfer/links';
import { practiceIndex } from './practiceIndex';
import { DAY, delayed, matches, openResponse, type Book } from './journal';
import type { Lesson } from './types';

type Activity = { id: string; phase: string; updated?: number; opened?: number; finished?: number; completed?: number; reflection?: string };
export type PracticeSummary = {lesson: string; seen?:Set<string>; entries: Activity[]};

const reasons = {
  protect: 'A draft still needs confirmation. Check its save status before leaving.',
  resume: 'Finish your saved response before opening another prompt.',
  unsure: 'You marked this as uncertain. Review your reasoning and revise one point.',
  cause: 'Try the decision you selected in review.',
  due: 'At least 24 hours have passed. Try a different prompt without a hint.',
  compare: 'Both checks have been opened. Compare your responses or choose full practice.',
};

export function recentCause(rows: ExamAttempt[], skill:string) {
  for (const row of rows.filter(r => r.skill === skill && r.status === 'completed' && !r.retryOfAttemptId)
    .sort((a,b) => (b.completedAt || '').localeCompare(a.completedAt || '') || a.id.localeCompare(b.id))) {
    const reasons = Object.entries(row.errorReasons || {});
    if (!reasons.length) continue;
    const mistakes = reviewableMistakes(row);
    for (const [id, reason] of reasons) {
      if (!mistakes.includes(id) ||
        !row.questionSnapshot?.some(q => q.id === id && q.skill === skill)) continue;
      const lesson = reasonLesson(row.skill, reason);
      if (lesson) return {lesson, path:'/' + skill + '/review/' + encodeURIComponent(row.id) + '#exam-review-' + encodeURIComponent(id)};
    }
  }
}

const area = {r:'reading',l:'listening',s:'speaking',v:'vocabulary'} as const;
export function practiceRoute(lesson:string, from:'today'|'progress', search:string) {
  const info = practiceIndex[lesson];
  const areaName = area[lesson[0] as keyof typeof area];
  return { ...info, area:info.task ? 'writing' : areaName, source:from,
    route:info.task ? shortPath(from,info.task,search,undefined,lesson) : learnRoutes[areaName] + '?lesson=' + lesson };
}

export function choosePractice(books: PracticeSummary[], now: number, unsafe = false, matchedLesson?: string) {
  const action = (kind: keyof typeof reasons, lesson: string) => ({kind, lesson, reason:reasons[kind]});
  if (unsafe) return action('protect','');
  const rows = books.filter(b => b.entries.length).map(b => ({
    ...b,
    last: Math.max(...b.entries.map(e => e.updated || e.completed || e.opened || 0)),
    finished: Math.max(...b.entries.map(e => e.finished || e.completed || 0)),
    checks: new Set([...b.entries.map(e => e.id), ...b.seen ?? []].filter(id => id !== practiceIndex[b.lesson]?.guided)).size,
  })).sort((a,b) => b.last - a.last || a.lesson.localeCompare(b.lesson));
  const unfinished = rows.find(b => b.entries.some(e => e.phase !== 'done'));
  if (unfinished) return action('resume',unfinished.lesson);
  const unsure = rows.find(b => b.entries.some(e => e.reflection === 'unsure'));
  if (unsure) return action('unsure',unsure.lesson);
  if (matchedLesson && Object.hasOwn(practiceIndex,matchedLesson) && !rows.some(b => b.lesson === matchedLesson)) return action('cause',matchedLesson);
  const due = rows.find(b => b.checks < 2 && b.finished > 0 && b.last <= now && now - b.finished >= DAY);
  if (due) return action('due',due.lesson);
  const used = rows.find(b => b.checks >= 2);
  if (used) return action('compare',used.lesson);
}

export function countChecks(lesson: Lesson, book: Book, now: number, seen?:Set<string>) {
  const counts = { independent:0, correct:0, assistedCorrect:0, delayed:0, unanswered:0,
    interrupted:0, unknown:0, open:0, retried:0 };
  for (const work of book.entries) {
    const item = lesson.items.slice(1).find(i => i.id === work.id);
    if (!item) continue;
    if (openResponse(item)) { counts.open++; continue; }
    if (work.interruptedAt) counts.interrupted++;
    const first = work.answers[0];
    if (!first) { counts.unanswered++; continue; }
    if (work.answers.length > 1) counts.retried++;
    if (book.edition !== 2 || seen?.has(work.id) || work.imported || first.at > now || first.at < work.opened || first.support.includes('familiar')) {
      counts.unknown++;
      continue;
    }
    if (!first.support.length) {
      counts.independent++;
      if (matches(item, first.text)) counts.correct++;
      if (delayed(work, book)) counts.delayed++;
    }
    if (work.answers.some(a => a.support.length && matches(item,a.text))) counts.assistedCorrect++;
  }
  return counts;
}
