import { weakestCriterion, criterionBucket, isBandScore, type CriterionKey } from './assessment';
import type { Attempt, ErrorItem, SpeakingTopic, StudyState, WritingQuestion } from './state';
import { firstSentence, daysUntilExam, addLocalDays, dateKey, nowIso } from './utils';
import { dueVocabulary } from './vocabulary';
import type { VocabularySessionRecord } from './vocabulary/session';
import { speakingPrompts, type SpeakingPrompt } from './speaking';

export type SpeakingPlanGroup = {
  questionId: string;
  part: string;
  prompts: SpeakingPrompt[];
};

export type StudySkill = 'writing' | 'speaking' | 'reading' | 'listening' | 'vocabulary';
export type StudyPlanAction =
  | { type: 'add' | 'replace'; skill: StudySkill; practice?: string; kind?: string; estimatedMinutes?: number; dateKey?: string; questionId?: string; sectionId?: string; sentenceId?: string; bookId?: string; unitId?: string; batchIndex?: number; allowOverBudget?: boolean }
  | { type: 'resize'; estimatedMinutes: number; allowOverBudget?: boolean }
  | { type: 'reschedule' | 'duplicate'; dateKey: string; allowOverBudget?: boolean }
  | { type: 'restore'; allowOverBudget?: boolean }
  | { type: 'skip' | 'hold' | 'resume' | 'archive' | 'unarchive' }
  | { type: 'reorder'; direction: 'up' | 'down' };
export type PlanTarget =
  | { type: 'question'; skill: 'writing' | 'speaking'; questionId: string | null; part?: string; mode: string; prompts?: { promptKey: string; promptText: string; promptIndex: number; part: string }[] }
  | { type: 'section'; skill: 'reading' | 'listening'; sectionId: string | null; mode: 'practice' | 'mock'; questionIds?: string[]; questionScope?: 'full-section' }
  | { type: 'exam-review'; skill: 'reading' | 'listening'; attemptId: string }
  | { type: 'intensive'; skill: 'listening'; sectionId: string; sentenceId: string; reviewMode?: 'listening-check' }
  | { type: 'error-review'; errorIds: string[] }
  | { type: 'vocabulary'; binding?: 'dynamic' | 'frozen'; mode: 'learning-batch' | 'due-review'; assessmentMode: string; bookId?: string; unitId?: string; batchIndex?: number; batchSize?: number; selectionPolicy?: 'exact'; entryIds?: string[]; allocation?: { batchSize: number; sourceRemaining: number; dailyRemaining?: number; minutesRemaining?: number }; reviewType?: 'due' | 'wrong' | 'custom'; reviewFilter?: import('./vocabulary/types').ReviewQueueFilter; reviewReason?: string; reviewAvailableAt?: string; questionOrder?: 'source' | 'random' | 'due'; selectedMeanings?: { entryId: string; senseId: string }[]; cards: { entryId: string; senseId: string }[] };
export type StudyPlan = {
  id: string; dateKey: string; skill: StudySkill; kind: string; title: string; description: string;
  estimatedMinutes: number; origin: 'automatic' | 'manual'; status: 'pending' | 'in_progress' | 'completed' | 'skipped';
  skipReason?: 'no-longer-due' | 'merged-review' | 'replanned-learning' | 'bulk-skip' | 'user-skipped';
  originalDateKey?: string; rescheduledAt?: string; skippedAt?: string;
  onHold?: boolean; heldAt?: string; archivedAt?: string; unarchivedAt?: string;
  target: PlanTarget; completion: { type: 'attempt' | 'review' | 'assessment'; description: string };
  schemaVersion: 2; generationKey: string; startedAt: string | null; completedAt: string | null;
  linkedSessionId?: string | null;
  deskMode?: string;
  stage?: string;
  questionId?: string | null;
  driver?: string | null;
  targetErrorIds?: string[];
  sourceAssessmentId?: string | null;
  completedPromptKeys?: string[];
  speakingGroups?: Record<string, SpeakingPlanGroup | undefined>;
  targetPrompt?: Partial<SpeakingPrompt> | null;
  restoredAt?: string | null;
  manuallyEditedAt?: string | null;
  manual?: boolean;
  userModified?: boolean;
  draft?: boolean;
  sectionId?: string | null;
  sentenceId?: string | null;
  [key: string]: unknown;
};

export type PlanRecord = Partial<StudyPlan> & {
  id: string;
  status: string;
  [key: string]: unknown;
};

export type PracticeRecommendation = {
  skill: 'writing' | 'speaking';
  kind: string;
  title: string;
  description: string;
  deskMode: string;
  driver: string;
  questionId?: string | null;
  targetErrorIds?: string[];
  sourceAssessmentId?: string | null;
};

type PlansStateLike = {
  plans?: PlanRecord[];
  activePlanId?: string | null;
  questions?: Partial<WritingQuestion>[];
  speakingTopics?: Partial<SpeakingTopic>[];
  sessions?: Partial<Attempt>[];
  assessments?: Partial<StudyState['assessments'][number]>[];
  errors?: ErrorItem[];
  stories?: { id: string; topicIds?: unknown }[];
  settings?: Partial<StudyState['settings']>;
  examAttempts?: readonly { status?: string; completedAt?: string }[];
  intensiveSessions?: readonly { stage?: number; completedAt?: string; listeningReviews?: readonly { reviewedAt?: string }[] }[];
  vocabulary?: StudyState['vocabulary'];
  vocabularyStates?: StudyState['vocabularyStates'];
  vocabularySessions?: StudyState['vocabularySessions'];
  vocabularyReviews?: StudyState['vocabularyReviews'];
  vocabularyActivities?: StudyState['vocabularyActivities'];
  studyActivityDates?: string[];
};

function hasTargetPrompts(target: PlanTarget | undefined): target is Extract<PlanTarget, { type: 'question' }> & { prompts: SpeakingPrompt[] } {
  return Boolean(target && 'prompts' in target && Array.isArray(target.prompts) && target.prompts.length > 0);
}

export function bindSpeakingPlan<T extends PlanRecord | null | undefined>(
  plan: T,
  topic: Partial<SpeakingTopic> | null | undefined,
  part: string | number,
  targetedPrompt?: Partial<SpeakingPrompt> | null,
  topics: readonly Partial<SpeakingTopic>[] = [],
): T {
  if (!plan || plan.status === 'completed' || !topic) return plan;
  if (plan.kind !== 'speaking-mock' && hasTargetPrompts(plan.target)) return plan;
  const group = (source: Partial<SpeakingTopic>, resolved: string): SpeakingPlanGroup => ({
    questionId: String(source.id),
    part: resolved,
    prompts: speakingPrompts(source, resolved),
  });
  if (plan.kind === 'speaking-mock') {
    const short = String(topic.part) === '1' ? topic : topics.find(row => String(row.part) === '1' && !row.incomplete);
    const long = String(topic.part) === '2' ? topic : topics.find(row => String(row.part) === '2' && !row.incomplete);
    if (!short || !long) throw new Error('Both speaking mock topics must be available. Retry loading the bank.');
    plan.speakingGroups = plan.speakingGroups || {};
    if (short && !plan.speakingGroups.p1) plan.speakingGroups.p1 = group(short, '1');
    if (long) {
      if (!plan.speakingGroups.p2) plan.speakingGroups.p2 = group(long, '2');
      if (!plan.speakingGroups.p3) plan.speakingGroups.p3 = group(long, '3');
    }
  }
  if (hasTargetPrompts(plan.target)) return plan;
  const bound = (plan.kind === 'speaking-mock' ? plan.speakingGroups?.[plan.stage || 'p1'] : null) || group(topic, String(part));
  plan.target = {
    ...plan.target,
    type: 'question',
    skill: 'speaking',
    mode: plan.target?.type === 'question' ? plan.target.mode : 'full',
    ...bound,
    prompts: targetedPrompt?.promptKey
      ? [{
          promptKey: targetedPrompt.promptKey,
          promptText: targetedPrompt.promptText || '',
          promptIndex: targetedPrompt.promptIndex ?? 0,
          part: String(part),
        }]
      : bound.prompts,
  };
  plan.questionId = bound.questionId;
  return plan;
}

export function isProtectedPlan(plan: Partial<StudyPlan> & Record<string, unknown>): boolean {
  return plan.status !== 'pending' || Boolean(plan.startedAt || plan.completedAt || plan.manuallyEditedAt || plan.origin === 'manual' || plan.manual || plan.userModified);
}

/** Exact system reservations remain proposals until the learner commits to them. */
export function isReplannableLearningPlan(plan: Partial<StudyPlan> & Record<string, unknown>): boolean {
  return plan.schemaVersion === 2 && plan.origin === 'automatic' && !isProtectedPlan(plan)
    && !plan.onHold && !plan.archivedAt && !plan.restoredAt && !plan.draft && !plan.linkedSessionId
    && plan.target?.type === 'vocabulary' && plan.target.mode === 'learning-batch'
    && plan.target.selectionPolicy === 'exact' && Boolean(plan.target.bookId && plan.target.unitId && plan.target.entryIds?.length);
}

export function recommendationFromAssessment(
  state: PlansStateLike,
  assessment?: Partial<StudyState['assessments'][number]> | null,
): PracticeRecommendation | null {
  if (!assessment) return null;
  const skill: 'writing' | 'speaking' = assessment.skill === 'speaking' ? 'speaking' : 'writing';
  const mode = String(assessment.practiceMode || 'unknown');
  if (mode === 'full' || mode === 'timed') {
    const weakness = practiceFromWeakness(state, skill);
    if (weakness) return weakness;
  }
  const currentScores = (assessment.criteria || [])
    .filter(item => isBandScore(item.score))
    .map(item => ({ key: criterionBucket(item.name), score: Number(item.score), skill }))
    .filter((item): item is { key: CriterionKey; score: number; skill: 'writing' | 'speaking' } => item.key !== null)
    .sort((a, b) => a.score - b.score);
  if (currentScores.length && mode === 'unknown') return practiceForCriterion(state, currentScores[0]);
  if (skill === 'writing' && ['overview', 'outline', 'compare', 'body'].includes(mode)) {
    const labels: Record<'overview' | 'outline' | 'compare' | 'body', [string, string, string]> = {
      overview: ['Task 1 · Read the chart', 'Check the figures, then write only the introduction and overview.', 'overview'],
      outline: ['Task 2 · Plan', 'Question, position, and two main points.', 'outline'],
      compare: ['Task 1 · Compare', 'Write one body paragraph with at least two real comparisons.', 'compare'],
      body: ['Task 2 · Body', 'Write one full body paragraph and add an example.', 'body'],
    };
    const picked = labels[mode as 'overview' | 'outline' | 'compare' | 'body'];
    return { skill, kind: mode === 'outline' || mode === 'body' ? '2' : '1', title: picked[0], description: picked[1], deskMode: picked[2], driver: 'assessment:focused', questionId: assessment.questionId || null };
  }
  if (skill === 'speaking' && ['1', '2', '3'].includes(String(assessment.part || ''))) {
    const part = String(assessment.part);
    return { skill, kind: `speaking-p${part}`, title: `Part ${part} · Again`, description: firstSentence(assessment.nextExercise) || 'Use the last feedback and say it again.', deskMode: part === '2' ? 'speak-blind' : 'timed', driver: 'assessment:focused', questionId: assessment.questionId || null };
  }
  if (assessment.nextExercise) {
    const session = (state.sessions || []).find(item => item.id === assessment.sessionId);
    return { skill, kind: skill === 'speaking' ? `speaking-p${assessment.part || '2'}` : String(session && session.type || (assessment.task === 'Task 1' ? '1' : '2')), title: 'Use the feedback', description: firstSentence(assessment.nextExercise), deskMode: 'full', driver: 'assessment:focused', questionId: assessment.questionId || null };
  }
  return null;
}

export function syncNearestPendingPlan<T extends PlanRecord>(
  state: { plans?: T[] },
  recommendation?: PracticeRecommendation | null,
  now?: Date | string | number,
): T | null {
  if (!recommendation) return null;
  const today = dateKey(now || new Date());
  const candidates = (state.plans || []).filter(plan => {
    if (!plan || isProtectedPlan(plan) || plan.target) return false;
    if (plan.kind === 'writing-mock' || plan.kind === 'speaking-mock' || plan.kind === 'review' || plan.kind === 'vocabulary' || plan.kind === 'stories') return false;
    const skill = String(plan.kind).startsWith('speaking') ? 'speaking' : (plan.kind === '1' || plan.kind === '2' ? 'writing' : null);
    if (skill !== recommendation.skill) return false;
    return String(plan.dateKey || '') >= today;
  }).sort((a, b) => String(a.dateKey || '').localeCompare(String(b.dateKey || '')));
  const plan = candidates[0];
  if (!plan) return null;
  plan.kind = recommendation.kind;
  plan.title = recommendation.title;
  plan.description = recommendation.description;
  plan.deskMode = recommendation.deskMode || 'full';
  plan.driver = recommendation.driver;
  plan.targetErrorIds = (recommendation.targetErrorIds || []).slice();
  plan.sourceAssessmentId = recommendation.sourceAssessmentId || null;
  plan.questionId = recommendation.questionId || null;
  return plan;
}

export function latestPracticeRecommendation(state: PlansStateLike, skill?: string): PracticeRecommendation | null {
  const wanted: 'writing' | 'speaking' = skill === 'speaking' ? 'speaking' : 'writing';
  const latest = (state.assessments || []).filter(item => {
    const session = (state.sessions || []).find(attempt => attempt.id === item.sessionId);
    return (session && session.skill === 'speaking' || item.skill === 'speaking' ? 'speaking' : 'writing') === wanted;
  }).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))).pop();
  const recommendation = latest && recommendationFromAssessment(state, latest);
  if (recommendation && latest) {
    recommendation.targetErrorIds = (state.errors || []).filter(error => error.sourceAssessmentId === latest.id && !error.resolved).map(error => error.id);
    recommendation.sourceAssessmentId = latest.id;
    return recommendation;
  }
  return practiceFromWeakness(state, wanted);
}

export function startPlan<T extends PlanRecord>(
  state: { plans?: T[]; activePlanId?: string | null },
  planId: string,
  startedAt?: string,
): T | null {
  const plan = (state.plans || []).find(item => item.id === planId);
  if (!plan || plan.status === 'completed' || plan.status === 'skipped') return null;
  plan.status = 'in_progress';
  plan.startedAt = plan.startedAt || startedAt || nowIso();
  state.activePlanId = plan.id;
  return plan;
}

export function completePlan<T extends PlanRecord>(
  state: { plans?: T[]; activePlanId?: string | null },
  planId: string,
  details?: { completedAt?: string; linkedSessionId?: string | null } | null,
): T | null {
  const plan = (state.plans || []).find(item => item.id === planId);
  if (!plan) return null;
  plan.status = 'completed';
  plan.completedAt = details && details.completedAt || nowIso();
  plan.linkedSessionId = details && details.linkedSessionId || plan.linkedSessionId || null;
  if (state.activePlanId === plan.id) state.activePlanId = null;
  return plan;
}

export function planMatchesAttempt(
  plan: PlanRecord | null | undefined,
  attempt: Partial<Attempt> | null | undefined,
): boolean {
  if (!plan || !attempt) return false;
  if (plan.target) {
    if (plan.status !== 'in_progress' || !plan.startedAt || attempt.planId !== plan.id || plan.target.type !== 'question') return false;
    if (!plan.target.questionId || String(attempt.questionId) !== String(plan.target.questionId)) return false;
    if (!(Date.parse(attempt.date || '') >= Date.parse(plan.startedAt))) return false;
    const expected = plan.target.mode;
    if (attempt.practiceMode !== expected && !(['full', 'timed'].includes(expected) && ['full', 'timed'].includes(attempt.practiceMode || ''))) return false;
  }
  const kind = String(plan.kind || '');
  if (kind === 'review' || kind === 'vocabulary' || kind === 'stories') return false;
  const speaking = attempt.skill === 'speaking';
  if (kind === 'writing-mock') {
    if (speaking) return false;
    const stage = plan.stage || 'task1';
    if (stage === 'task1') return String(attempt.type) === '1';
    if (stage === 'task2') return String(attempt.type) === '2';
    return false;
  }
  if (kind === 'speaking-mock') {
    if (!speaking) return false;
    const stage = plan.stage || 'p1';
    const part = stage === 'p1' ? '1' : stage === 'p2' ? '2' : stage === 'p3' ? '3' : '';
    return String(attempt.part) === part;
  }
  if (kind === '1' || kind === '2') return !speaking && String(attempt.type) === kind;
  if (kind === 'speaking-p1') return speaking && String(attempt.part) === '1';
  if (kind === 'speaking-p2') return speaking && String(attempt.part) === '2';
  if (kind === 'speaking-p3') return speaking && String(attempt.part) === '3';
  return false;
}

export function completePlanIfMatched<T extends PlanRecord>(
  state: {
    plans?: T[];
    activePlanId?: string | null;
    questions?: Partial<WritingQuestion>[];
    speakingTopics?: Partial<SpeakingTopic>[];
    sessions?: Partial<Attempt>[];
    errors?: ErrorItem[];
  },
  planId: string,
  attempt: Partial<Attempt> | null | undefined,
): T | null {
  const plans = state.plans || [];
  const plan = plans.find(item => item.id === planId);
  if (!plan || !planMatchesAttempt(plan, attempt) || !attempt) return null;
  if (attempt.skill === 'speaking' && plan.target?.type === 'question' && plan.target.prompts?.length) {
    if (!attempt.promptKey || !plan.target.prompts.some(prompt => prompt.promptKey === attempt.promptKey) || String(plan.target.part) !== String(attempt.part)) return null;
    plan.completedPromptKeys = [...new Set([...(plan.completedPromptKeys || []), attempt.promptKey])];
    plan.linkedSessionId = attempt.id || plan.linkedSessionId;
    if (!plan.target.prompts.every(prompt => plan.completedPromptKeys?.includes(prompt.promptKey))) return plan;
  }
  if (plan.kind === 'writing-mock') {
    const stage = plan.stage || 'task1';
    if (stage === 'task1') {
      plan.stage = 'task2';
      if (plan.target) {
        const task2Pool = (state.questions || []).filter(question => String(question.type) === '2');
        const next = selectWritingQuestion(state, '2', task2Pool) || task2Pool[0];
        if (next) {
          plan.questionId = String(next.id);
          plan.target = { ...plan.target, questionId: String(next.id) } as PlanTarget;
        }
      }
      plan.status = 'in_progress';
      plan.linkedSessionId = attempt && attempt.id || plan.linkedSessionId;
      return plan;
    }
    return completePlan(state, planId, { linkedSessionId: attempt && attempt.id });
  }
  if (plan.kind === 'speaking-mock') {
    const stage = plan.stage || 'p1';
    if (stage === 'p1') {
      plan.stage = 'p2';
      if (plan.speakingGroups?.p2) {
        plan.target = { ...plan.target, ...plan.speakingGroups.p2 } as PlanTarget;
        plan.questionId = plan.target.type === 'question' ? plan.target.questionId : plan.questionId;
      } else if (plan.target) {
        const part2Pool = (state.speakingTopics || []).filter(topic => String(topic.part) === '2' && !topic.incomplete);
        const next = selectSpeakingTopic(state, '2', part2Pool) || part2Pool[0];
        if (next) {
          plan.questionId = String(next.id);
          plan.target = { ...plan.target, questionId: String(next.id), part: '2', prompts: speakingPrompts(next, '2') } as PlanTarget;
        }
      }
      plan.completedPromptKeys = [];
      plan.status = 'in_progress';
      plan.linkedSessionId = attempt && attempt.id || plan.linkedSessionId;
      return plan;
    }
    if (stage === 'p2') {
      plan.stage = 'p3';
      if (plan.speakingGroups?.p3) {
        plan.target = { ...plan.target, ...plan.speakingGroups.p3 } as PlanTarget;
        plan.questionId = plan.target.type === 'question' ? plan.target.questionId : plan.questionId;
      } else if (plan.target) {
        const currentQuestionId = plan.questionId || (plan.target.type === 'question' ? plan.target.questionId : undefined);
        const currentTopic = (state.speakingTopics || []).find(topic => String(topic.id) === String(currentQuestionId));
        const hasPairedPart3 = currentTopic && (Array.isArray(currentTopic.part3) ? currentTopic.part3.length > 0 : Boolean(currentTopic.part3));
        const part3Pool = (state.speakingTopics || []).filter(topic => String(topic.part) === '3' && !topic.incomplete);
        const next = (hasPairedPart3 ? currentTopic : null) || selectSpeakingTopic(state, '3', part3Pool) || currentTopic || (state.speakingTopics || []).find(topic => String(topic.part) === '2' && !topic.incomplete);
        if (next) {
          plan.questionId = String(next.id);
          plan.target = { ...plan.target, questionId: String(next.id), part: '3', prompts: speakingPrompts(next, '3') } as PlanTarget;
        } else {
          plan.target = { ...plan.target, part: '3' } as PlanTarget;
        }
      }
      plan.completedPromptKeys = [];
      plan.status = 'in_progress';
      plan.linkedSessionId = attempt && attempt.id || plan.linkedSessionId;
      return plan;
    }
    return completePlan(state, planId, { linkedSessionId: attempt && attempt.id });
  }
  return completePlan(state, planId, { linkedSessionId: attempt && attempt.id, completedAt: attempt?.date });
}

export function completeStoriesPlan<T extends PlanRecord>(
  state: { plans?: T[]; activePlanId?: string | null },
  details?: { completedAt?: string; linkedSessionId?: string | null } | null,
): T | null {
  const plan = (state.plans || []).find(item => item.id === state.activePlanId);
  if (!plan || plan.kind !== 'stories') return null;
  return completePlan(state, plan.id, details);
}

export function completeVocabularyPlan<T extends PlanRecord>(
  state: { plans?: T[]; activePlanId?: string | null },
  session: Partial<VocabularySessionRecord> | null | undefined,
  now?: string,
): T | null {
  const plan = (state.plans || []).find(item => item.id === session?.planId && item.kind === 'vocabulary');
  const target = plan?.target;
  if (!plan || plan.status !== 'in_progress' || target?.type !== 'vocabulary' || !session || typeof session !== 'object') return null;
  if (session.planId !== plan.id || session.status !== 'submitted' || session.mode !== target.assessmentMode || ['audio', 'production'].includes(session.mode)) return null;
  if (!(Date.parse(session.startedAt || '') >= Date.parse(plan.startedAt || '')) || !(Date.parse(session.submittedAt || '') >= Date.parse(session.startedAt || ''))) return null;
  if (plan.restoredAt && !(Date.parse(session.startedAt || '') >= Date.parse(plan.restoredAt))) return null;
  const identities = (cards?: readonly { entryId: string; senseId: string }[]) => (cards || []).map(card => JSON.stringify([card.entryId, card.senseId])).sort();
  const wanted = identities(target.cards);
  if (!wanted.length || JSON.stringify(wanted) !== JSON.stringify(identities(session.results)) || (session.results || []).some((result: { response?: string; result?: string }) => !String(result.response || '').trim() || result.result === 'pending')) return null;
  if (target.mode === 'learning-batch') {
    const selection = session.selection;
    if (selection?.kind !== 'learning-batch' || (['bookId', 'unitId', 'batchIndex', 'batchSize'] as const).some(key => selection[key] !== target[key]) || JSON.stringify(wanted) !== JSON.stringify(identities(selection.cards))) return null;
  }
  return completePlan(state, plan.id, { linkedSessionId: session.id, completedAt: session.submittedAt || now });
}

/** Mistakes this task targets that still need a review after it began, or a fix. */
export function pendingErrorReviewIds(
  state: { errors?: readonly Partial<ErrorItem>[] },
  plan?: Partial<StudyPlan> | null,
): string[] {
  const target = plan?.target;
  if (!target || target.type !== 'error-review' || !Array.isArray(target.errorIds)) return [];
  const started = Date.parse(plan.startedAt || '');
  const restored = Date.parse(plan.restoredAt || '');
  const since = Number.isFinite(started) ? Math.max(started, Number.isFinite(restored) ? restored : 0) : NaN;
  return target.errorIds.filter(id => {
    const error = (state.errors || []).find(row => row.id === id);
    return !(error && (error.resolved || Date.parse(error.lastReviewedAt || '') >= since));
  });
}

/** Every mistake this task targets was reviewed after the task began, or fixed. */
export function errorReviewSatisfied(
  state: { errors?: readonly Partial<ErrorItem>[] },
  plan?: Partial<StudyPlan> | null,
): boolean {
  return Array.isArray(plan?.target?.type === 'error-review' ? plan.target.errorIds : undefined)
    && plan?.target?.type === 'error-review'
    && plan.target.errorIds.length > 0
    && !pendingErrorReviewIds(state, plan).length;
}

export function completeReview<T extends PlanRecord>(
  state: { plans?: T[]; activePlanId?: string | null; errors?: readonly Partial<ErrorItem>[] },
  details?: { planId?: string; completedAt?: string; linkedSessionId?: string | null } | null,
): T | null {
  const plans = state.plans || [];
  const ready = (item: T) => !item.target || (item.status === 'in_progress' && item.target.type === 'error-review' && errorReviewSatisfied(state, item));
  // An explicit review task is judged on its own mistakes; it never completes some other task by accident.
  if (details?.planId) {
    const requested = plans.find(item => item.id === details.planId && item.kind === 'review');
    return requested && ready(requested) ? completePlan(state, requested.id, details) : null;
  }
  // Starting a rewrite clears the active task; a bound task still completes once its mistakes are done.
  const active = plans.find(item => item.id === state.activePlanId && item.kind === 'review');
  if (active) return ready(active) ? completePlan(state, active.id, details) : null;
  const bound = plans.find(item => item.kind === 'review' && item.status === 'in_progress' && item.target?.type === 'error-review' && errorReviewSatisfied(state, item));
  return bound ? completePlan(state, bound.id, details) : null;
}

export function reviewError(
  state: { errors: ErrorItem[] },
  errorId: string,
  reviewedAt?: string | Date | number,
  options?: { matched?: boolean },
): ErrorItem | null {
  const error = state.errors.find(item => item.id === errorId);
  if (!error) return null;
  const at = new Date(reviewedAt || nowIso());
  error.lastReviewedAt = at.toISOString();
  if (options?.matched === false) {
    error.reviewCount = 0;
    error.nextReviewAt = addLocalDays(at, 1).toISOString();
    return error;
  }
  error.reviewCount = Number(error.reviewCount || 0) + 1;
  const intervals = [1, 3, 7, 14, 30];
  const interval = intervals[Math.min(Math.max(error.reviewCount - 1, 0), intervals.length - 1)];
  error.nextReviewAt = addLocalDays(at, interval).toISOString();
  return error;
}

export function resolveError(
  state: { errors: ErrorItem[] },
  errorId: string,
  resolved?: boolean,
  resolvedAt?: string,
): ErrorItem | null {
  const error = state.errors.find(item => item.id === errorId);
  if (!error) return null;
  error.resolved = resolved !== false;
  if (error.resolved === false) error.nextReviewAt = resolvedAt || nowIso();
  return error;
}

export function dueErrors(state: { errors?: ErrorItem[] }, now?: Date | string | number): ErrorItem[] {
  const at = now ? new Date(now) : new Date();
  return (state.errors || []).filter(error => {
    if (error.resolved) return false;
    if (!error.nextReviewAt) return true;
    return new Date(error.nextReviewAt) <= at;
  }).slice().sort((left, right) => String(left.nextReviewAt || '').localeCompare(String(right.nextReviewAt || '')));
}

export function rewritePlanDescription(assessment?: { nextExercise?: string } | null, fallback?: string): string {
  return firstSentence(assessment && assessment.nextExercise) || String(fallback || '');
}

export function examPressure(
  state?: { settings?: { examDate?: string | null } } | null,
  now?: Date | string | number,
): boolean {
  const days = daysUntilExam(state && state.settings && state.settings.examDate, now);
  return days != null && days >= 0 && days <= 14;
}

export function recentQuestionIds(
  sessions?: readonly { skill?: string; questionId?: unknown }[] | null,
  skill?: string,
  limit?: number,
): string[] {
  return (sessions || []).filter(item => (item.skill === 'speaking') === (skill === 'speaking'))
    .slice(-(limit || 3)).map(item => String(item.questionId));
}

export function pickFrom<T>(list?: readonly T[] | null): T | null {
  if (!list || !list.length) return null;
  return list[Math.floor(Math.random() * list.length)];
}

export function writingTypeForError(
  error?: { code?: string } | null,
  planKind?: string,
  source?: { type?: string | number } | null,
): string {
  const code = String(error && error.code || '');
  if (/^TA(?:-|$)/.test(code)) return '1';
  if (/^CC(?:-|$)/.test(code)) return '2';
  if (/^(?:LR|GRA)(?:-|$)/.test(code) && source) return String(source.type || planKind || '2');
  return String(planKind === '1' || planKind === '2' ? planKind : (source && source.type) || '2');
}

export function selectWritingQuestion<T extends Partial<WritingQuestion>>(
  state: { errors?: ErrorItem[]; sessions?: Partial<Attempt>[] },
  planKind?: string,
  questions?: readonly T[] | null,
  now?: Date | string | number,
): T | null {
  const pool = Array.isArray(questions) ? questions.slice() : [];
  if (!pool.length) return null;
  const due = dueErrors(state, now).filter(error => {
    const session = (state.sessions || []).find(item => item.id === error.sourceSessionId);
    return !session || session.skill !== 'speaking';
  });
  const latest = (state.sessions || []).filter(item => item.skill !== 'speaking').slice(-1)[0] || null;
  const source = due[0] && due[0].sourceSessionId
    ? (state.sessions || []).find(item => item.id === due[0].sourceSessionId) || latest
    : latest;
  const wanted = writingTypeForError(due[0], planKind, source);
  const typed = pool.filter(item => String(item.type) === String(wanted));
  const candidates = typed.length ? typed : pool;
  if (due[0] && /^TA(?:-|$)/.test(String(due[0].code || '')) && source) {
    const latestQuestion = pool.find(item => String(item.id) === String(source.questionId));
    const different = candidates.filter(item => latestQuestion && item.format && item.format !== latestQuestion.format);
    if (different.length) return pickFrom(different);
  }
  const recent = recentQuestionIds(state.sessions, 'writing', 3);
  const fresh = candidates.filter(item => !recent.includes(String(item.id)));
  return pickFrom(fresh.length ? fresh : candidates) || pickFrom(pool);
}

export function selectSpeakingTopic<T extends Partial<SpeakingTopic>>(
  state: { errors?: ErrorItem[]; sessions?: Partial<Attempt>[] },
  part?: string | number,
  topics?: readonly T[] | null,
  now?: Date | string | number,
): T | null {
  const all = (Array.isArray(topics) ? topics : []).filter(item => !item.incomplete);
  if (!all.length) return pickFrom(topics);
  const due = dueErrors(state, now).filter(error => {
    const session = (state.sessions || []).find(item => item.id === error.sourceSessionId);
    return session && session.skill === 'speaking';
  });
  let wanted = String(part || '2');
  if (due[0] && /^FC(?:-|$)/.test(String(due[0].code || ''))) wanted = '1';
  let pool = all.filter(item => String(item.part) === wanted);
  if (!pool.length && wanted === '1') pool = all.filter(item => String(item.part) === '2');
  if (!pool.length) pool = all;
  const recent = recentQuestionIds(state.sessions, 'speaking', 3);
  const fresh = pool.filter(item => !recent.includes(String(item.id)));
  return pickFrom(fresh.length ? fresh : pool);
}

/** Part 2 cards that are not yet linked on any story. */
export function pickUnusedPart2ForStory(
  state: { stories?: readonly { topicIds?: unknown }[]; speakingTopics?: readonly Partial<SpeakingTopic>[] },
  topics?: readonly Partial<SpeakingTopic>[] | null,
): Partial<SpeakingTopic> | null {
  const used = new Set<string>();
  (state.stories || []).forEach((story) => {
    (Array.isArray(story.topicIds) ? story.topicIds : []).forEach((id) => used.add(String(id)));
  });
  const pool = (Array.isArray(topics) ? topics : state.speakingTopics || [])
    .filter((topic) => String(topic.part) === '2' && !topic.incomplete && !used.has(String(topic.id)));
  return pickFrom(pool);
}

/**
 * When stories exist, bind a stories plan to one unused Part 2 and a story.
 * Returns null when there is no story yet (caller should open the stories page).
 */
export function assignStoryPlanTarget(
  state: { stories?: readonly { id: string; topicIds?: unknown }[]; speakingTopics?: readonly Partial<SpeakingTopic>[] },
  topics?: readonly Partial<SpeakingTopic>[] | null,
): { storyId: string; questionId: string } | null {
  const stories = state.stories || [];
  if (!stories.length) return null;
  const topic = pickUnusedPart2ForStory(state, topics || state.speakingTopics);
  if (!topic) return null;
  const story = pickFrom(stories);
  if (!story) return null;
  return { storyId: story.id, questionId: String(topic.id) };
}

export function ensureMockPlan(
  state: { plans: PlanRecord[] },
  kind?: string,
  details?: { now?: Date | string | number } | null,
): PlanRecord {
  const wanted = kind === 'speaking-mock' ? 'speaking-mock' : 'writing-mock';
  const key = dateKey(details && details.now ? details.now : new Date());
  const existing = (state.plans || []).find(
    (plan) => plan.kind === wanted && plan.dateKey === key && plan.status !== 'completed',
  );
  if (existing) {
    if (!existing.stage) existing.stage = wanted === 'writing-mock' ? 'task1' : 'p1';
    return existing;
  }
  const plan: PlanRecord = {
    id: `plan-${wanted}-${key}`,
    dateKey: key,
    kind: wanted,
    title: wanted === 'writing-mock' ? 'Writing mock' : 'Speaking mock',
    description:
      wanted === 'writing-mock'
        ? 'Task 1 then Task 2 under exam timing.'
        : 'Part 1, Part 2, then Part 3 under exam timing.',
    deskMode: 'timed',
    stage: wanted === 'writing-mock' ? 'task1' : 'p1',
    status: 'pending',
    linkedSessionId: null,
    questionId: null,
    startedAt: null,
    completedAt: null,
    driver: null,
  };
  state.plans.push(plan);
  return plan;
}

const streakDateKeyCache = new Map<string, string | null>();
const MAX_STREAK_DATE_KEY_CACHE = 4096;
const streakSliceDateCache = new WeakMap<readonly unknown[], { length: number; version: number; keys: Set<string> }>();

function addStreakActivityDate(activity: Set<string>, value: unknown): void {
  if (typeof value !== 'string' || !value) return;
  let key = streakDateKeyCache.get(value);
  if (key === undefined) {
    key = Number.isFinite(Date.parse(value)) ? dateKey(value) : null;
    if (streakDateKeyCache.size >= MAX_STREAK_DATE_KEY_CACHE) streakDateKeyCache.clear();
    streakDateKeyCache.set(value, key);
  }
  if (key !== null) activity.add(key);
}

function addCachedVocabularyDates<T extends { occurredAt?: unknown }>(
  activity: Set<string>,
  items: readonly T[] | undefined,
): void {
  if (!items || !items.length) return;
  const cached = streakSliceDateCache.get(items);
  if (cached && cached.length === items.length) {
    for (const key of cached.keys) activity.add(key);
    return;
  }
  const keys = new Set<string>();
  for (let i = 0; i < items.length; i += 1) {
    addStreakActivityDate(keys, items[i]?.occurredAt);
  }
  streakSliceDateCache.set(items, { length: items.length, version: 0, keys });
  for (const key of keys) activity.add(key);
}

export function studyStreak(state: PlansStateLike, now?: Date | string | number): number {
  const scheduled = new Set(((state.settings && state.settings.days) || []).map(Number));
  if (!scheduled.size) return 0;
  const activity = new Set<string>();
  if (Array.isArray(state.studyActivityDates)) {
    for (let i = 0; i < state.studyActivityDates.length; i += 1) {
      addStreakActivityDate(activity, state.studyActivityDates[i]);
    }
  }
  const sessions = state.sessions;
  if (sessions) {
    for (let i = 0; i < sessions.length; i += 1) addStreakActivityDate(activity, sessions[i]?.date);
  }
  const examAttempts = state.examAttempts;
  if (examAttempts) {
    for (let i = 0; i < examAttempts.length; i += 1) {
      const item = examAttempts[i];
      if (item?.status === 'completed') addStreakActivityDate(activity, item.completedAt);
    }
  }
  const intensiveSessions = state.intensiveSessions;
  if (intensiveSessions) {
    for (let i = 0; i < intensiveSessions.length; i += 1) {
      const item = intensiveSessions[i];
      if (item?.stage === 6) addStreakActivityDate(activity, item.completedAt);
      const reviews = item?.listeningReviews;
      if (Array.isArray(reviews)) {
        for (let j = 0; j < reviews.length; j += 1) addStreakActivityDate(activity, reviews[j]?.reviewedAt);
      }
    }
  }
  const vocabularySessions = state.vocabularySessions;
  if (vocabularySessions) {
    for (let i = 0; i < vocabularySessions.length; i += 1) {
      const item = vocabularySessions[i];
      if (item?.status === 'submitted') addStreakActivityDate(activity, item.submittedAt);
    }
  }
  addCachedVocabularyDates(activity, state.vocabularyReviews);
  addCachedVocabularyDates(activity, state.vocabularyActivities);
  const cursor = now ? new Date(now) : new Date();
  cursor.setHours(0, 0, 0, 0);
  const todayDow = cursor.getDay() || 7;
  if (scheduled.has(todayDow) && !activity.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  for (let guard = 0; guard < 400; guard += 1) {
    const dow = cursor.getDay() || 7;
    if (!scheduled.has(dow)) {
      cursor.setDate(cursor.getDate() - 1);
      continue;
    }
    if (!activity.has(dateKey(cursor))) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function practiceFromWeakness(state: PlansStateLike, skill?: string): PracticeRecommendation | null {
  const weakest = weakestCriterion(state, skill);
  return practiceForCriterion(state, weakest);
}

function practiceForCriterion(
  state: PlansStateLike,
  weakest: { key: CriterionKey; skill: 'writing' | 'speaking' } | null | undefined,
): PracticeRecommendation | null {
  if (!weakest) return null;
  if (weakest.skill === 'speaking') {
    if (weakest.key === 'FC') {
      return {
        skill: 'speaking', kind: 'speaking-p1', title: 'Part 1 · Short answers',
        description: 'Fluency is the weak spot. Use short answers to steady the pace.', deskMode: 'timed', driver: 'criterion:FC',
      };
    }
    return {
      skill: 'speaking', kind: 'speaking-p2', title: 'Part 2 · Long turn',
      description: 'Vocabulary or grammar is the weak spot. Work the correction into a long turn.', deskMode: 'full', driver: `criterion:${weakest.key}`,
    };
  }
  if (weakest.key === 'TA') {
    return {
      skill: 'writing', kind: '1', title: 'Task 1 · Read the chart',
      description: 'Task achievement is the weak spot. Check the data, then write only the introduction and overview.', deskMode: 'overview', driver: 'criterion:TA',
    };
  }
  if (weakest.key === 'TR') {
    return {
      skill: 'writing', kind: '2', title: 'Task 2 · Plan',
      description: 'Task response is the weak spot. Write your position and two points first.', deskMode: 'outline', driver: 'criterion:TR',
    };
  }
  if (weakest.key === 'CC') {
    return {
      skill: 'writing', kind: '2', title: 'Task 2 · Body',
      description: 'Coherence is the weak spot. Write one body paragraph that joins the example in.', deskMode: 'body', driver: 'criterion:CC',
    };
  }
  const latest = (state.sessions || []).filter(item => item.skill !== 'speaking').slice(-1)[0];
  const kind = latest && String(latest.type) === '1' ? '1' : '2';
  return {
    skill: 'writing',
    kind,
    title: kind === '1' ? 'Task 1 · Use the correction' : 'Task 2 · Use the correction',
    description: weakest.key === 'LR' ? 'Vocabulary is the weak spot. Use the last correction in this essay.' : 'Grammar is the weak spot. Use the last correction in this essay.',
    deskMode: 'full',
    driver: `criterion:${weakest.key}`,
  };
}

export function errorsForSkill(
  state: { errors?: ErrorItem[]; sessions?: Partial<Attempt>[] },
  skill?: string,
  now?: Date | string | number,
): ErrorItem[] {
  const wanted = skill === 'speaking' ? 'speaking' : 'writing';
  return dueErrors(state, now).filter(error => {
    if (!error.sourceSessionId) return wanted === 'writing';
    const session = (state.sessions || []).find(item => item.id === error.sourceSessionId);
    if (!session) return wanted === 'writing';
    return (session.skill === 'speaking' ? 'speaking' : 'writing') === wanted;
  });
}

export function todaySession(
  state: PlansStateLike,
  now?: Date | string | number,
  skill?: string,
) {
  const wanted: 'writing' | 'speaking' = skill === 'speaking' ? 'speaking' : 'writing';
  const steps: (
    | { id: 'recall'; title: string; detail: string; count: number }
    | { id: 'practice'; title: string; detail: string; kind: string | null; driver: string | null }
    | { id: 'correction'; title: string; detail: string; errorId: string; code: string }
  )[] = [];
  const dueWords = dueVocabulary(state as Parameters<typeof dueVocabulary>[0], typeof now === 'number' ? new Date(now) : now, wanted);
  if (dueWords.length) {
    steps.push({
      id: 'recall',
      title: 'Recall due vocabulary',
      detail: dueWords.length === 1 ? '1 entry to review today.' : `${dueWords.length} entries to review today.`,
      count: dueWords.length,
    });
  }
  const practice = latestPracticeRecommendation(state, wanted);
  steps.push({
    id: 'practice',
    title: practice ? practice.title : "Today's main task",
    detail: practice ? practice.description : 'Follow the plan for this piece.',
    kind: practice ? practice.kind : null,
    driver: practice ? practice.driver : null,
  });
  const correction = errorsForSkill(state, wanted, now)[0] || null;
  if (correction) {
    const sentence = firstSentence(correction.text);
    steps.push({
      id: 'correction',
      title: 'Use the last correction',
      detail: `${correction.code}${sentence ? ` · ${sentence}` : ''}`,
      errorId: correction.id,
      code: correction.code,
    });
  }
  return { steps, practice, weakest: weakestCriterion(state, wanted) };
}

export function syncPendingPlan(
  plan: PlanRecord | null | undefined,
  recommendation: PracticeRecommendation | null | undefined,
): boolean {
  if (!plan || isProtectedPlan(plan) || plan.target || !recommendation || !recommendation.driver) return false;
  const kind = String(plan.kind || '');
  if (kind === 'writing-mock' || kind === 'speaking-mock') return false;
  const currentSkill = kind === '1' || kind === '2' || kind === 'writing-mock'
    ? 'writing'
    : (kind.startsWith('speaking') || kind === 'stories' ? 'speaking' : null);
  if (currentSkill && currentSkill !== recommendation.skill) return false;
  if (plan.driver && !String(plan.driver).startsWith('criterion:') && !String(plan.driver).startsWith('assessment:')) return false;
  const same = plan.driver === recommendation.driver
    && plan.kind === recommendation.kind
    && plan.deskMode === recommendation.deskMode
    && plan.title === recommendation.title
    && plan.description === recommendation.description
    && JSON.stringify(plan.targetErrorIds || []) === JSON.stringify(recommendation.targetErrorIds || [])
    && (plan.sourceAssessmentId || null) === (recommendation.sourceAssessmentId || null);
  if (same) return false;
  const previousDriver = plan.driver;
  plan.kind = recommendation.kind;
  plan.title = recommendation.title;
  plan.description = recommendation.description;
  plan.deskMode = recommendation.deskMode || 'full';
  plan.driver = recommendation.driver;
  plan.targetErrorIds = (recommendation.targetErrorIds || []).slice();
  plan.sourceAssessmentId = recommendation.sourceAssessmentId || null;
  if (previousDriver !== recommendation.driver || recommendation.sourceAssessmentId) plan.questionId = recommendation.questionId || null;
  return true;
}
