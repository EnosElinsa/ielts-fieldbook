// These read-only rows are deliberately separate from writable collections.
// They cannot participate in workspace diffs or replace a full history row.
export const PLANNING_FIELDS = {
  sessions: ['skill','type','part','practiceMode','date','assessmentId','questionId','question_id','targetErrorIds','planId','promptKey'],
  assessments: ['sessionId','skill','date','criteria','overall','practiceMode','questionId','part','task','nextExercise','inventedPronunciation','audioAssessed'],
  errors: ['code','text','resolved','nextReviewAt','sourceSessionId','sourceAssessmentId','lastReviewedAt','reviewCount'],
  stories: ['topicIds'],
  examAttempts: ['skill','status','sectionIds','questionIds','pendingQuestionIds','unansweredQuestionIds','results','responses','errorReasons','evidence','completedAt','mode','sourceId','planId','reviewBindings','retryOfAttemptId','updatedAt','startedAt','elapsedSeconds','timeLimitSeconds','score','total','answerRevealed','checkedQuestionIds'],
  intensiveSessions: ['nextReviewAt','sectionId','sentenceId','stage','completedAt','dictationResult','reviewEnabled','planId','listeningReviews','graduated'],
  vocabularySessions: ['planId','mode','status','startedAt','submittedAt','selection','results'],
} as const;

export type PlanningEvidenceKey = keyof typeof PLANNING_FIELDS;
export type PlanningEvidence = { id: PlanningEvidenceKey; rows: Record<string, unknown>[] };

export function planningEvidenceView<T extends object>(state: T): T {
  const raw = state as Record<string, unknown>;
  const summaries = raw.planningEvidence as PlanningEvidence[] | undefined;
  if (!summaries?.length) return state;
  const view: Record<string, unknown> = { ...raw };
  for (const summary of summaries) {
    if (!(summary.id in PLANNING_FIELDS)) continue;
    const rows = new Map<unknown, Record<string, unknown>>(summary.rows.map(row => [row.id, row]));
    // Rows created or updated in this tab always win over a read-only summary.
    const existing = raw[summary.id] as Record<string, unknown>[] | undefined;
    for (const row of existing || []) rows.set(row.id, row);
    view[summary.id] = [...rows.values()];
  }
  return view as T;
}
