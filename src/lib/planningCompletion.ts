import type { ExamAttempt, IntensiveSession } from '../domain/exam/types';
import { completePlan, completePlanIfMatched, completeVocabularyPlan, errorReviewSatisfied, planMatchesAttempt, type StudyPlan } from '../domain/plans';
import type { Attempt, ErrorItem, StudyState } from '../domain/state';
import { dateKey } from '../domain/utils';
import type { VocabularySessionRecord } from '../domain/vocabulary/session';
import { completeReceptivePlanIfMatched } from './receptivePlans';

export type PlanningCompletionState = {
  plans: StudyPlan[];
  activePlanId: string | null;
  sessions?: Partial<Attempt>[];
  vocabularySessions?: Partial<VocabularySessionRecord>[];
  examAttempts?: Partial<ExamAttempt>[];
  intensiveSessions?: Partial<IntensiveSession>[];
  errors?: Partial<ErrorItem>[];
  questions?: StudyState['questions'];
  speakingTopics?: StudyState['speakingTopics'];
};

/** Used only for one recovery pass. Never merge these projections into account history. */
export type BoundPlanningEvidence = Pick<PlanningCompletionState,
  'sessions' | 'examAttempts' | 'intensiveSessions' | 'errors' | 'vocabularySessions'>;

const planStatusOf = (plan: StudyPlan): StudyPlan['status'] => plan.status;

/** Replay durable, explicitly bound work before treating a task as unfinished. */
export function recoverCompletedPlans(state: PlanningCompletionState) {
  const byPlan = <T extends { planId?: string | null }>(rows: readonly T[] | undefined) => {
    const groups = new Map<string, T[]>();
    for (const row of rows || []) {
      if (row.planId) {
        if (!groups.has(row.planId)) groups.set(row.planId, []);
        groups.get(row.planId)!.push(row);
      }
    }
    return groups;
  };
  const sessions = byPlan(state.sessions);
  const vocabulary = byPlan(state.vocabularySessions);
  const exams = byPlan(state.examAttempts);
  for (const row of state.examAttempts || []) {
    for (const review of Array.isArray(row.reviewBindings) ? row.reviewBindings : []) {
      if (!review?.planId || review.planId === row.planId) continue;
      if (!exams.has(review.planId)) exams.set(review.planId, []);
      exams.get(review.planId)!.push(row);
    }
  }
  const intensive = new Map<string, Partial<IntensiveSession>[]>();
  for (const row of state.intensiveSessions || []) {
    const ids = new Set<string>([row.planId, ...(row.listeningReviews || []).map(review => review.planId)].filter((id): id is string => Boolean(id)));
    for (const id of ids) {
      if (!intensive.has(id)) intensive.set(id, []);
      intensive.get(id)!.push(row);
    }
  }
  for (const plan of state.plans || []) {
    if (plan.status !== 'in_progress' || !plan.target || !plan.startedAt) continue;
    const owned = {
      ...state,
      plans: [plan],
      errors: undefined,
      examAttempts: exams.get(plan.id) || [],
      intensiveSessions: intensive.get(plan.id) || [],
    };
    completeReceptivePlanIfMatched(owned, undefined, true);
    // A mistake review is bound to its exact mistakes and the time it began.
    if (plan.kind === 'review' && plan.target.type === 'error-review' && errorReviewSatisfied(state, plan)) {
      const reviewed = plan.target.errorIds
        .map(id => Date.parse((state.errors || []).find(error => error.id === id)?.lastReviewedAt || ''))
        .filter(Number.isFinite);
      completePlan(owned, plan.id, { completedAt: new Date(reviewed.length ? Math.max(...reviewed) : Date.parse(plan.startedAt)).toISOString() });
    }
    // Mock stages change their next target. Do not replay a prior stage into another one.
    if (!String(plan.kind || '').endsWith('-mock')) {
      const rows = [...(sessions.get(plan.id) || [])]
        .filter(row => planMatchesAttempt(plan, row) && (!plan.restoredAt || Date.parse(row.date || '') >= Date.parse(plan.restoredAt)))
        .sort((a, b) => Date.parse(a.date || '') - Date.parse(b.date || '') || String(a.id || '').localeCompare(String(b.id || '')));
      const prompts = plan.target.type === 'question' ? (plan.target.prompts || []) : [];
      const promptRecords = new Map<string, Partial<Attempt>>();
      const targetPart = plan.target.type === 'question' ? plan.target.part : undefined;
      for (const row of rows) {
        if (String(row.part) === String(targetPart) && row.promptKey && prompts.some(prompt => prompt.promptKey === row.promptKey) && !promptRecords.has(row.promptKey)) {
          promptRecords.set(row.promptKey, row);
        }
        completePlanIfMatched(owned, plan.id, row);
      }
      if (planStatusOf(plan) === 'completed' && prompts.length && prompts.every(prompt => promptRecords.has(prompt.promptKey))) {
        const last = [...promptRecords.values()].sort((a, b) => Date.parse(a.date || '') - Date.parse(b.date || '')).at(-1);
        if (last) {
          plan.completedAt = last.date ?? plan.completedAt;
          plan.linkedSessionId = last.id ?? plan.linkedSessionId;
        }
      }
    }
    for (const row of vocabulary.get(plan.id) || []) {
      if (!plan.restoredAt || Date.parse(row.startedAt || '') >= Date.parse(plan.restoredAt)) {
        completeVocabularyPlan(owned, row);
      }
    }
    if (planStatusOf(plan) !== 'completed') continue;
    if (state.activePlanId === plan.id) state.activePlanId = null;
    if (plan.completedAt) {
      const completedDay = dateKey(plan.completedAt);
      if (plan.originalDateKey && plan.rescheduledAt && Date.parse(plan.rescheduledAt) > Date.parse(plan.completedAt)
        && completedDay >= plan.originalDateKey && completedDay < plan.dateKey) {
        plan.dateKey = completedDay;
      }
    }
    delete plan.waitingReason;
  }
}
