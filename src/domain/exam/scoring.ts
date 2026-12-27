import { distinctChoices, gradeQuestion, normalizeAnswer } from './answerRules.ts';
export { answerLimit, exceedsWordLimit, gradeQuestion, normalizeAnswer, permitsAnswerNumber, questionKeyAudit } from './answerRules.ts';
import { disputedQuestionIds } from './questionRevisions.ts';
export { disputedQuestionIds, hasDisputedQuestions } from './questionRevisions.ts';
import { alignWordLcs, splitLcsWords } from './lcs.ts';
import { isQuestionAnswered } from './questionSlots.ts';
import type { ExamTrack } from '../state';
import type { ExamAttempt, ExamQuestion, ExamSkill } from './types';

const LISTENING_BAND_TABLE: readonly [number, number][] = [
  [39, 9.0], [37, 8.5], [35, 8.0], [32, 7.5], [30, 7.0], [26, 6.5],
  [23, 6.0], [18, 5.5], [16, 5.0], [13, 4.5], [11, 4.0], [8, 3.5],
  [6, 3.0], [4, 2.5], [2, 2.0], [1, 1.0], [0, 0],
];

const ACADEMIC_READING_BAND_TABLE: readonly [number, number][] = [
  [39, 9.0], [37, 8.5], [35, 8.0], [33, 7.5], [30, 7.0], [27, 6.5],
  [23, 6.0], [19, 5.5], [15, 5.0], [13, 4.5], [10, 4.0], [8, 3.5],
  [6, 3.0], [4, 2.5], [2, 2.0], [1, 1.0], [0, 0],
];

const GT_READING_BAND_TABLE: readonly [number, number][] = [
  [40, 9.0], [39, 8.5], [37, 8.0], [36, 7.5], [34, 7.0], [32, 6.5],
  [30, 6.0], [27, 5.5], [23, 5.0], [19, 4.5], [15, 4.0], [12, 3.5],
  [9, 3.0], [6, 2.5], [4, 2.0], [2, 1.5], [1, 1.0], [0, 0],
];

export function rawScoreToBand(
  raw: number,
  skill: ExamSkill,
  track: ExamTrack = 'academic',
  total = 40,
): { band: number; scaledRaw: number; estimated: boolean } {
  if (!Number.isFinite(raw) || !Number.isFinite(total) || total <= 0) {
    return { band: 0, scaledRaw: 0, estimated: total !== 40 };
  }
  const clampedRaw = Math.max(0, Math.min(total, raw));
  const scaledRaw = total === 40
    ? Math.round(clampedRaw)
    : Math.max(0, Math.min(40, Math.round((clampedRaw / total) * 40)));
  const estimated = total < 40;
  const table = skill === 'listening'
    ? LISTENING_BAND_TABLE
    : track === 'general-training'
      ? GT_READING_BAND_TABLE
      : ACADEMIC_READING_BAND_TABLE;
  const match = table.find(([min]) => scaledRaw >= min);
  return { band: match ? match[1] : 0, scaledRaw, estimated };
}

export function roundOverallBand(bands: number[]): number | null {
  const valid = bands.filter(band => typeof band === 'number' && Number.isFinite(band));
  if (!valid.length) return null;
  const avg = valid.reduce((sum, band) => sum + band, 0) / valid.length;
  return Math.min(9, Math.max(0, Math.round((avg + 1e-9) * 2) / 2));
}

export function weightedWritingBand(
  task1Band: number | null,
  task2Band: number | null,
): { band: number | null; estimated: boolean } {
  const hasT1 = task1Band !== null && Number.isFinite(task1Band);
  const hasT2 = task2Band !== null && Number.isFinite(task2Band);
  if (hasT1 && hasT2) {
    return { band: roundOverallBand([(task1Band / 3) + ((2 * task2Band) / 3)]), estimated: false };
  }
  if (hasT1) return { band: roundOverallBand([task1Band]), estimated: true };
  if (hasT2) return { band: roundOverallBand([task2Band]), estimated: true };
  return { band: null, estimated: false };
}

export function gradeAttempt(attempt: ExamAttempt, questions: ExamQuestion[], now = new Date().toISOString()): ExamAttempt {
  if (attempt.status === 'completed' || attempt.status === 'discarded') return attempt;
  const selected = (attempt.questionSnapshot ?? questions).filter(question => attempt.sectionIds.includes(question.sectionId) && question.skill === attempt.skill);
  const pending = new Set(disputedQuestionIds({ ...attempt, questionSnapshot: selected }));
  const results: Record<string, boolean> = {};
  const questionTypes: NonNullable<ExamAttempt['questionTypes']> = {};
  const earnedPoints: Record<string, number> = {};
  let score = 0;
  let total = 0;
  for (const question of selected) {
    const points = question.points !== undefined && question.points > 0 ? question.points : 1;
    questionTypes[question.id] = question.type;
    total += points;
    if (pending.has(question.id)) continue;
    results[question.id] = gradeQuestion(question, attempt.responses[question.id]);
    let earned = results[question.id] ? points : 0;
    if (question.type === 'multiple' && points > 1) {
      const expected = distinctChoices(question.answer), actual = distinctChoices(attempt.responses[question.id]);
      earned = actual.length > expected.length || expected.length === 0 ? 0 : Math.min(points, actual.filter(choice => expected.includes(choice)).length);
    }
    earnedPoints[question.id] = earned;
    score += earned;
  }
  return { ...attempt, ...(pending.size ? { pendingQuestionIds: [...pending] } : {}), results, earnedPoints, questionTypes,
    questionIds: selected.map(question => question.id),
    unansweredQuestionIds: selected.filter(question => !isQuestionAnswered(question, attempt.responses[question.id])).map(question => question.id),
    questionSnapshot: structuredClone(selected), score, total,
    status: 'completed', completedAt: attempt.completedAt || now, updatedAt: now };
}

export type DictationToken = { kind: 'equal' | 'omission' | 'extra' | 'replacement'; expected?: string; actual?: string };

/** Word LCS keeps repeated words aligned. Pair unmatched runs to show substitutions. */
export function diffDictation(expected: string, actual: string): DictationToken[] {
  const steps = alignWordLcs(splitLcsWords(expected), splitLcsWords(actual), normalizeAnswer, 'left');
  const result: DictationToken[] = [];
  const omitted: string[] = [];
  const added: string[] = [];
  const flush = () => {
    const count = Math.max(omitted.length, added.length);
    for (let k = 0; k < count; k += 1) {
      if (omitted[k] !== undefined && added[k] !== undefined) result.push({ kind: 'replacement', expected: omitted[k], actual: added[k] });
      else if (omitted[k] !== undefined) result.push({ kind: 'omission', expected: omitted[k] });
      else result.push({ kind: 'extra', actual: added[k] });
    }
    omitted.length = 0;
    added.length = 0;
  };
  for (const step of steps) {
    if (step.kind === 'match') {
      flush();
      result.push({ kind: 'equal', expected: step.left, actual: step.right });
    } else if (step.kind === 'left') {
      omitted.push(step.left);
    } else {
      added.push(step.right);
    }
  }
  flush();
  return result;
}
