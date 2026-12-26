import type { WritingCourse, WritingTask } from './course';
import { report } from './report';
import { bar } from './bar';
import { pie } from './pie';
import { table } from './table';
import { mixed } from './mixed';
import { process } from './process';
import { cycle } from './cycle';
import { map } from './map';
import { essay } from './essay';
import { opinion } from './opinion';
import { tradeoffs } from './tradeoffs';
import { solutions } from './solutions';
import { questions } from './questions';

export const tracks: Record<WritingTask, WritingCourse[]> = {
  '1': [report, bar, pie, table, mixed, process, cycle, map],
  '2': [essay, opinion, tradeoffs, solutions, questions],
};

export function stepLabels(course: WritingCourse) {
  return course.task === '1'
    ? ['Read', 'Features', 'Introduction', 'Overview', ...course.bodyLabels, 'Review']
    : ['Question', 'Idea', 'Introduction', ...course.bodyLabels, 'Conclusion', 'Review'];
}

export type Support = 'guided' | 'hints' | 'timed';

export function suggestedSupport(course: WritingCourse) {
  return tracks[course.task].indexOf(course) < (course.task === '1' ? 2 : 1) ? 'guided' : 'hints';
}
