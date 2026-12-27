import type { ExamAttempt, IntensiveSession, ExamSkill } from '../domain/exam/types';
import { dateKey } from '../domain/utils';
import { isProtectedPlan, type StudyPlan, type StudySkill } from '../domain/plans';
import { dueIntensive } from '../domain/exam/store';
import { intensiveReviewEnabled } from '../domain/exam/intensive';
import { reviewableMistakes, schedulableMistakes } from '../domain/exam/questionRevisions';
import { isQuestionAnswered } from '../domain/exam/questionSlots';

export type ReceptivePlanTarget = {
  type: string;
  skill?: string;
  sectionId?: string | null;
  sentenceId?: string;
  attemptId?: string;
  mode?: string;
  reviewMode?: string;
  questionIds?: string[];
  questionScope?: string;
};

export type ReceptivePlanLike = {
  id?: string;
  dateKey?: string;
  status?: string;
  kind?: string;
  deskMode?: string;
  skill?: StudySkill;
  origin?: string;
  schemaVersion?: number;
  driver?: string | null;
  sectionId?: string | null;
  sentenceId?: string | null;
  attemptId?: string | null;
  startedAt?: string | null;
  restoredAt?: string | null;
  completedAt?: string | null;
  linkedSessionId?: string | null;
  previousStatus?: string;
  skipReason?: string;
  skippedAt?: string;
  onHold?: boolean;
  archivedAt?: string;
  draft?: boolean;
  target?: ReceptivePlanTarget | null;
  completion?: { type?: string; description?: string } | null;
};

export function isListeningCheckPlan(plan: ReceptivePlanLike | null | undefined, sessionId?: string): boolean {
  if (!plan || plan.kind !== 'listening-intensive') return false;
  const target = plan.target;
  const reviewMode = target?.type === 'intensive' ? target.reviewMode : undefined;
  return reviewMode === 'listening-check' || (sessionId ? plan.driver === `intensive:${sessionId}` : String(plan.driver || '').startsWith('intensive:'))
    // Earlier automatic starts discarded reviewMode but retained this exact completion contract.
    || (!plan.driver && plan.origin === 'automatic' && plan.schemaVersion === 2 && target?.type === 'intensive'
      && plan.completion?.type === 'review' && plan.completion.description === 'Complete the selected sentence listening review.');
}

/** Retire untouched automatic reminders only; actual work and manual choices stay in history. */
export function retireInactiveSentenceReviews<T extends ReceptivePlanLike>(
  state: { plans: T[]; intensiveSessions?: readonly Partial<IntensiveSession>[]; activePlanId?: string | null },
  now = new Date(),
) {
  for (const plan of state.plans || []) {
    if (isProtectedPlan(plan as Record<string, unknown>) || plan.origin !== 'automatic' || plan.onHold || plan.archivedAt || plan.draft || plan.restoredAt || plan.linkedSessionId) continue;
    if (!isListeningCheckPlan(plan)) continue;
    const targetSectionId = plan.target?.type === 'intensive' ? plan.target.sectionId : undefined;
    const targetSentenceId = plan.target?.type === 'intensive' ? plan.target.sentenceId : undefined;
    const sentence = state.intensiveSessions?.find(row => row.sectionId === (targetSectionId || plan.sectionId) && row.sentenceId === (targetSentenceId || plan.sentenceId));
    if (!sentence?.completedAt || intensiveReviewEnabled({ nextReviewAt: sentence.nextReviewAt, dictationResult: sentence.dictationResult || 'pending', reviewEnabled: sentence.reviewEnabled })) continue;
    plan.previousStatus = plan.status;
    plan.status = 'skipped';
    plan.skipReason = 'no-longer-due';
    plan.skippedAt = now.toISOString();
    if (state.activePlanId === plan.id) state.activePlanId = null;
  }
}

/** Explain the actual completion rule, including for plans saved before this wording. */
export function receptivePlanCompletionDescription(plan: ReceptivePlanLike): string {
  if (plan.kind === 'listening-intensive') return isListeningCheckPlan(plan)
    ? 'Listen to the whole sentence without the transcript, rate your understanding, and save the review.'
    : 'Finish dictation, comparison, shadowing, blind replay and self-rating, then save. A perfect score is not required.';
  if (plan.kind === 'listening-review') return 'Save an error reason for every wrong answer. Retrying for a higher score is optional.';
  if (plan.kind === 'reading-review') return 'Save passage evidence and an error reason for every wrong answer. Retrying for a higher score is optional.';
  if (/^(listening|reading)-(practice|mock)$/.test(plan.kind || '')) return 'Submit and save the selected practice. Accuracy is tracked separately; mistake review is a separate task.';
  return plan.completion?.description || '';
}

export const receptivePlanTemplates = {
  reading: [
    { kind: 'reading-practice', title: 'Reading · Locate and prove', description: 'Find the passage evidence and identify the paraphrase before you answer.', deskMode: 'full' },
    { kind: 'reading-review', title: 'Reading · Review mistakes', description: 'Re-read the evidence and explain why your original choice was wrong.', deskMode: 'full' },
    { kind: 'reading-practice', title: 'Reading · Timed passage', description: 'Finish one passage, then check accuracy and time spent.', deskMode: 'timed' },
  ],
  listening: [
    { kind: 'listening-practice', title: 'Listening · Predict and follow', description: 'Predict the answer form, follow the signals, and check your spelling.', deskMode: 'full' },
    { kind: 'listening-intensive', title: 'Listening · Intensive practice', description: 'Listen blind, transcribe, compare, shadow, and listen again.', deskMode: 'full' },
    { kind: 'listening-review', title: 'Listening · Review mistakes', description: 'Return to the answer sentence and identify why you missed it.', deskMode: 'full' },
  ],
};

type ReceptiveState<T extends ReceptivePlanLike = ReceptivePlanLike> = {
  settings: { days: number[] };
  plans: T[];
  examAttempts?: readonly Partial<ExamAttempt>[];
  intensiveSessions?: readonly Partial<IntensiveSession>[];
};

export function ensureReceptivePlans(state: ReceptiveState, skill: ExamSkill, changed?: () => void) {
  const generated: ReceptivePlanLike[] = [];
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  const templates = receptivePlanTemplates[skill];
  const due = dueIntensive((state.intensiveSessions || []) as IntensiveSession[])[0];
  const latest = (state.examAttempts || [])
    .filter(a => a.skill === skill && a.status === 'completed' && schedulableMistakes(a).length > 0)
    .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))[0];
  for (let day = 0; day < 35 && generated.length < Math.max(1, state.settings.days.length); day++, cursor.setDate(cursor.getDate() + 1)) {
    if (!state.settings.days.includes(cursor.getDay() || 7)) continue;
    const date = dateKey(cursor);
    const id = `plan-${skill}-${date}`;
    let plan = state.plans.find(p => p.id === id);
    if (!plan) {
      const template = templates[generated.length % templates.length];
      const first = generated.length === 0;
      plan = { id, dateKey: date, ...template, status: 'pending', linkedSessionId: null, startedAt: null, completedAt: null, skill } as ReceptivePlanLike;
      if (first && skill === 'listening' && due) Object.assign(plan, { ...templates[1], sectionId: due.sectionId, sentenceId: due.sentenceId, driver: `intensive:${due.id}`, title: 'Listening · Recall a due sentence' });
      else if (first && latest) Object.assign(plan, { kind: `${skill}-review`, title: `${skill === 'reading' ? 'Reading' : 'Listening'} · Fix your last mistakes`, description: 'Revisit the evidence, then try the missed questions again.', attemptId: latest.id, driver: `exam:${latest.id}` });
      state.plans.push(plan);
      changed?.();
    }
    generated.push(plan);
  }
  return generated;
}

export function receptivePlanPath(plan: ReceptivePlanLike, skill: ExamSkill): string {
  const target = plan.target;
  if (target?.type === 'section' && target.sectionId) return `/${skill}/${encodeURIComponent(target.sectionId)}`;
  if (target?.type === 'exam-review' && target.attemptId) return `/${skill}/review/${encodeURIComponent(target.attemptId)}`;
  const targetSectionId = target?.type === 'intensive' ? target.sectionId : undefined;
  const targetSentenceId = target?.type === 'intensive' ? target.sentenceId : undefined;
  if (plan.kind === 'listening-intensive' && (targetSectionId || plan.sectionId)) {
    const query = new URLSearchParams();
    const sentence = targetSentenceId || plan.sentenceId;
    if (sentence) query.set('sentence', sentence);
    if (isListeningCheckPlan(plan)) query.set('review', 'sentence');
    return `/listening/intensive/${encodeURIComponent(targetSectionId || plan.sectionId || '')}${query.size ? `?${query}` : ''}`;
  }
  if (typeof plan.attemptId === 'string' && plan.attemptId) return `/${skill}/review/${encodeURIComponent(plan.attemptId)}`;
  if (plan.kind?.endsWith('review')) return `/${skill}/review`;
  if (plan.sectionId) return `/${skill}/${encodeURIComponent(plan.sectionId)}`;
  return `/${skill}`;
}

type CompletionPlan = ReceptivePlanLike & { id: string; status: string };
type CompletionState<T extends CompletionPlan = CompletionPlan> = {
  activePlanId: string | null;
  plans: T[];
  examAttempts?: readonly Partial<ExamAttempt>[];
  intensiveSessions?: readonly Partial<IntensiveSession>[];
};

/** Completing a task must be driven by work done after that task started. */
export function completeReceptivePlanIfMatched<T extends CompletionPlan>(
  state: CompletionState<T>,
  previous?: CompletionState<T> | null,
  recoverSaved = false,
): T | null {
  let completed: T | null = null;
  for (const plan of state.plans) {
    if (!plan.target && plan.id !== state.activePlanId) continue;
    completed = completeBoundReceptivePlan(state, plan, previous, recoverSaved) || completed;
  }
  return completed;
}

const COMPLETION_FIELDS = ['status', 'completedAt', 'linkedSessionId', 'sectionId', 'sentenceId'] as const;
type CompletionSnapshot = Pick<CompletionPlan, (typeof COMPLETION_FIELDS)[number]>;

/**
 * Completing a task is applied to memory before its save finishes. Capture the
 * unfinished tasks first, so a failed save can return exactly those tasks to
 * their saved state without discarding unrelated concurrent changes.
 */
export function captureReceptiveCompletion<S extends CompletionState>(state: S) {
  const before = new Map<string, CompletionSnapshot>(
    state.plans
      .filter(plan => plan.status === 'in_progress')
      .map(plan => [
        plan.id,
        {
          status: plan.status,
          completedAt: plan.completedAt,
          linkedSessionId: plan.linkedSessionId,
          sectionId: plan.sectionId,
          sentenceId: plan.sentenceId,
        },
      ]),
  );
  const activePlanId = state.activePlanId;
  return {
    completedIds(next: CompletionState): string[] {
      return next.plans.filter(plan => before.has(plan.id) && plan.status !== before.get(plan.id)!.status).map(plan => plan.id);
    },
    activePlanChanged(next: CompletionState) { return next.activePlanId !== activePlanId; },
    /** Restore only tasks whose completion this attempt applied. */
    rollback(target: S, ids: string[]): S {
      const completed = new Set(ids);
      const plans = target.plans.map(plan => {
        const prior = before.get(plan.id);
        if (!prior || !completed.has(plan.id) || plan.status !== 'completed') return plan;
        const restored = { ...plan } as Record<string, unknown>;
        for (const field of COMPLETION_FIELDS) {
          if (prior[field] === undefined) delete restored[field];
          else restored[field] = prior[field];
        }
        return restored as typeof plan;
      });
      return { ...target, plans, activePlanId: ids.length && target.activePlanId === null ? activePlanId : target.activePlanId };
    },
  };
}

function completeBoundReceptivePlan<T extends CompletionPlan>(
  state: CompletionState<T>,
  plan: T,
  previous?: CompletionState<T> | null,
  recoverSaved = false,
): T | null {
  if (plan.status !== 'in_progress') return null;
  if (!plan || !plan.startedAt || !plan.kind || !/^(reading|listening)-/.test(plan.kind)) return null;
  const startedAt = plan.startedAt;
  const skill: ExamSkill = plan.kind.startsWith('reading') ? 'reading' : 'listening';
  const afterStart = (value?: string) => Boolean(value && Date.parse(value) >= Math.max(Date.parse(startedAt), Date.parse(plan.restoredAt || startedAt)));
  const exactPlan = (row: { planId?: string }) => !plan.target || row.planId === plan.id;
  let linked: Partial<ExamAttempt> | Partial<IntensiveSession> | undefined;
  if (plan.kind === 'listening-intensive') {
    for (const row of state.intensiveSessions || []) {
      const targetSectionId = plan.target?.type === 'intensive' ? plan.target.sectionId : undefined;
      const targetSentenceId = plan.target?.type === 'intensive' ? plan.target.sentenceId : undefined;
      const sectionId = targetSectionId || plan.sectionId;
      const sentenceId = targetSentenceId || plan.sentenceId;
      if ((sectionId && row.sectionId !== sectionId) || (sentenceId && row.sentenceId !== sentenceId)) continue;
      if (!isListeningCheckPlan(plan, row.id) && row.stage === 6 && exactPlan(row) && afterStart(row.completedAt)) { linked = row; break; }
      if (row.completedAt && isListeningCheckPlan(plan, row.id)) {
        const check = row.listeningReviews?.find(item => afterStart(item.reviewedAt) && (!plan.target || item.planId === plan.id));
        if (check) { linked = { ...row, completedAt: check.reviewedAt }; break; }
      }
    }
    if (linked) {
      const sentence = linked as Partial<IntensiveSession>;
      plan.sectionId = sentence.sectionId;
      plan.sentenceId = sentence.sentenceId;
    }
  } else if (plan.kind.endsWith('-review')) {
    const targetAttemptId = (plan.target?.type === 'exam-review' ? plan.target.attemptId : undefined) || (typeof plan.attemptId === 'string' ? plan.attemptId : undefined);
    if (plan.target && (plan.target.type !== 'exam-review' || plan.target.skill !== skill || !targetAttemptId)) return null;
    let reviewedAt: string | undefined;
    linked = state.examAttempts?.find(row => {
      if (row.skill !== skill || row.status !== 'completed' || (targetAttemptId && row.id !== targetAttemptId)) return false;
      const binding = Array.isArray(row.reviewBindings) && row.reviewBindings.find(item =>
        item?.planId === plan.id && afterStart(item.reviewedAt) && Array.isArray(item.questionIds) && item.questionIds.length &&
        new Set(item.questionIds).size === item.questionIds.length && item.questionIds.every(id => row.results?.[id] === false));
      if (binding && plan.target) {
        // A saved diagnosis has its own time and scope. Later edits to the
        // working notes cannot create, extend or undo this receipt.
        const ids = reviewableMistakes(row);
        if (row.questionSnapshot && (ids.length !== binding.questionIds.length || ids.some(id => !binding.questionIds.includes(id)))) return false;
        reviewedAt = binding.reviewedAt;
        return true;
      }
      if (!exactPlan(row) || (plan.target && !afterStart(row.updatedAt))) return false;
      const before = previous?.examAttempts?.find(prior => prior.id === row.id);
      if (!before && !(recoverSaved && plan.target?.type === 'exam-review')) return false;
      const wrong = reviewableMistakes(row);
      const diagnosed = wrong.length > 0 && wrong.every(id => Boolean(row.errorReasons?.[id]?.trim()) && (skill !== 'reading' || Boolean(row.evidence?.[id]?.trim())));
      const changed = recoverSaved || (before && JSON.stringify([row.evidence, row.errorReasons, row.keywords]) !== JSON.stringify([before.evidence, before.errorReasons, before.keywords]));
      return diagnosed && changed;
    });
    if (linked && reviewedAt) linked = { ...linked, updatedAt: reviewedAt };
  } else {
    linked = state.examAttempts?.find(row => {
      if (row.skill !== skill || row.status !== 'completed' || !exactPlan(row) || !afterStart(row.completedAt) || (plan.sectionId && !row.sectionIds?.includes(plan.sectionId))) return false;
      if (row.retryOfAttemptId || row.answerRevealed || row.checkedQuestionIds?.length || row.unansweredQuestionIds?.length) return false;
      if (!plan.target) return true;
      if (plan.target.type !== 'section' || plan.target.skill !== skill) return false;
      if (row.mode !== plan.target.mode || row.sectionIds?.length !== 1 || row.sectionIds[0] !== plan.target.sectionId) return false;
      const ids: string[] | undefined = plan.target.questionIds;
      // JSONB object keys have no presentation order. A pending key still
      // identifies a submitted question, even when it has no grade yet.
      if (row.pendingQuestionIds != null && !Array.isArray(row.pendingQuestionIds)) return false;
      if (row.questionIds != null && !Array.isArray(row.questionIds)) return false;
      if (row.questionSnapshot != null && !Array.isArray(row.questionSnapshot)) return false;
      if (row.results != null && (typeof row.results !== 'object' || Array.isArray(row.results) ||
        Object.values(row.results).some(value => typeof value !== 'boolean'))) return false;
      const submitted = [...Object.keys(row.results || {}), ...(row.pendingQuestionIds || [])];
      if (!submitted.length || new Set(submitted).size !== submitted.length) return false;
      const frozen = row.questionSnapshot?.map(question => question.id);
      if (row.questionIds && frozen && JSON.stringify(frozen) !== JSON.stringify(row.questionIds)) return false;
      const actualIds = frozen || row.questionIds || (submitted.length === 1 ? submitted : []);
      if (submitted.length !== actualIds.length || submitted.some(id => !actualIds.includes(id))) return false;
      if (ids && JSON.stringify(ids) !== JSON.stringify(actualIds)) return false;
      if (!actualIds.every(id => {
        const value = row.responses?.[id];
        if (!Array.isArray(value)) return typeof value === 'string' && value.trim().length > 0;
        // A pooled answer needs either the original slot count or the
        // completeness check saved at submission. Never guess from length.
        return Boolean(frozen || Array.isArray(row.unansweredQuestionIds)) && value.length > 0 &&
          value.every(item => typeof item === 'string' && item.trim()) && new Set(value).size === value.length;
      })) return false;
      return !row.questionSnapshot?.some(question => !isQuestionAnswered(question, row.responses?.[question.id]));
    });
  }
  if (!linked) return null;
  plan.status = 'completed';
  plan.completedAt = plan.kind.endsWith('-review') ? (linked as Partial<ExamAttempt>).updatedAt || new Date().toISOString() : linked.completedAt || null;
  plan.linkedSessionId = linked.id ?? null;
  if (state.activePlanId === plan.id) state.activePlanId = null;
  return plan;
}

export type { StudyPlan };
