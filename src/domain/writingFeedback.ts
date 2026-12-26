import type { AssessmentEditRow, AssessmentRecord, Attempt, ErrorItem } from './state';

type FeedbackSource = Pick<Partial<AssessmentRecord>, 'sessionId' | 'questionId' | 'skill' | 'task' | 'practiceMode' | 'candidateResponse' | 'reviewContractVersion' | 'missingEssay'>;
type SavedSource = { id?: string; skill?: string; questionId?: string; type?: string | number; practiceMode?: string; essay?: string };

export const normalizedScript = (value?: string) => String(value ?? '').replace(/\r\n?/g, '\n').trim();

export function supportedWritingVersion(version?: string) {
  return !version || /^(?:1|2|writing3)$/i.test(version);
}

export function focusedWriting(mode?: string, version?: string) {
  return ['overview', 'outline', 'compare', 'body'].includes(mode || '') ||
    (mode === 'unknown' && /^writing3$/i.test(version || ''));
}

export function usableCorrection(row: AssessmentEditRow) {
  return Boolean(row.original?.trim() && row.reason?.trim() && row.revised?.trim());
}

/** Current writing exports always identify a saved answer. Never trust the file as a new attempt. */
export function writingBindingError(
  assessment: FeedbackSource,
  source: SavedSource | null | undefined,
) {
  const modern = String(assessment.reviewContractVersion || '').toLowerCase() === 'writing3';
  if (!supportedWritingVersion(assessment.reviewContractVersion)) return 'Check the review version against the exported request.';
  if (!source) return 'The original attempt is missing from this account. Open Review and export the saved version again.';
  if (assessment.skill === 'speaking' || source.skill === 'speaking') return 'Writing feedback must match a writing attempt.';
  if ((modern || assessment.sessionId) && assessment.sessionId !== source.id) return 'This feedback identifies another attempt.';
  if ((modern || assessment.questionId) && String(assessment.questionId || '') !== String(source.questionId)) {
    return 'This feedback belongs to a different question. Use the request from this attempt.';
  }
  if (modern && !/^Task [12]$/.test(String(assessment.task))) return 'Include the task number from the exported request.';
  if (source.type && assessment.task && String(assessment.task).replace(/^Task /i, '') !== String(source.type)) return 'The task number differs from the original attempt.';
  if ((modern || (assessment.practiceMode && assessment.practiceMode !== 'unknown' && source.practiceMode && source.practiceMode !== 'unknown')) && assessment.practiceMode !== source.practiceMode) {
    return 'This feedback is for a different practice mode. Use the request from this attempt.';
  }
  const candidate = normalizedScript(assessment.candidateResponse);
  if ((modern || candidate) && (!candidate || candidate !== normalizedScript(source.essay))) {
    return 'The candidate response does not match the original. Ask for the exact text from the exported request.';
  }
  return '';
}

export function linkedFeedback(assessment: FeedbackSource | undefined, source?: SavedSource | null) {
  if (!source?.id || assessment?.sessionId !== source.id || assessment.missingEssay) return false;
  if (source.skill === 'speaking') return assessment.skill !== 'writing';
  return !writingBindingError(assessment, source);
}

export function matchesWritingExcerpt(
  assessment: FeedbackSource,
  source: Attempt | null | undefined,
  original?: string,
) {
  return Boolean(source && source.skill !== 'speaking' && original?.trim() && linkedFeedback(assessment, source) && normalizedScript(source.essay).includes(original.trim()));
}

/** A saved manual note is already bound to its attempt. Imported edits must still match their original row. */
export function writingErrorMatchesSource(
  error: ErrorItem,
  source: Attempt,
  report?: AssessmentRecord,
) {
  if (source.skill === 'speaking' || error.sourceSessionId !== source.id) return false;
  if (!error.sourceAssessmentId) return true;
  if (!report || error.sourceAssessmentId !== report.id) return false;
  return Boolean(report.editRows?.some((row, index) =>
    error.id === `${report.id}-error-${index}` && usableCorrection(row) && matchesWritingExcerpt(report, source, row.original)
    && error.next === row.revised && error.text.startsWith(`${row.original} → `),
  ));
}
