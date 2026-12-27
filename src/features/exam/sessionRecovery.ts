import type { ExamAttempt, ExamSkill } from '../../domain/exam/types';
import { mergeExamSessions } from '../../domain/exam/sessions';
import { readExamRecoveries, readExamRecovery, writeExamRecovery, clearExamRecovery } from '../../storage/examRecovery';

export function recoveredExamSessions(owner: string | null, skill: ExamSkill, saved: ExamAttempt[]) {
  const confirmed = saved.filter(row => row.skill === skill);
  const local = readExamRecoveries<ExamAttempt>(owner, skill).filter(row => row.skill === skill);
  // A local terminal checkpoint is a submission to resume. Only a confirmed
  // result can open Review or display a score in the bank.
  const finished = new Set(confirmed.filter(row => row.status === 'completed' || row.status === 'discarded').map(row => row.id));
  return mergeExamSessions(confirmed, local.filter(row => !finished.has(row.id))).map(row =>
    row.status === 'completed' && !finished.has(row.id)
      ? { ...row, status: 'paused' as const, score: undefined, total: undefined, results: undefined }
      : row);
}

export function checkpointExamSession(owner: string | null, scope: string, attempt: ExamAttempt) {
  const previous = readExamRecovery<ExamAttempt>(owner, scope);
  if (previous?.id && previous.id !== attempt.id) writeExamRecovery(owner, `${scope}:session:${previous.id}`, previous);
  const perSession = writeExamRecovery(owner, `${scope}:session:${attempt.id}`, attempt);
  const recent = writeExamRecovery(owner, scope, attempt);
  return Boolean(perSession || recent);
}

export function clearSessionCheckpoint(owner: string | null, scope: string, id: string) {
  clearExamRecovery(owner, `${scope}:session:${id}`);
  if (readExamRecovery<ExamAttempt>(owner, scope)?.id === id) clearExamRecovery(owner, scope);
}
