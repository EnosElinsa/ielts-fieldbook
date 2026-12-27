import { dueErrors, isProtectedPlan, isReplannableLearningPlan, practiceFromWeakness, type StudyPlan, type StudySkill } from '../domain/plans';
import type { StudySettings, StudyState } from '../domain/state';
import { dateKey } from '../domain/utils';
import { dueIntensive } from '../domain/exam/store';
import { schedulableMistakes } from '../domain/exam/questionRevisions';
import { dayBudget, normalizePlanning, type PlanningSkill } from '../domain/planningPreferences';
import { planningEvidenceView } from '../domain/planningEvidence';
import { buildLearningBatch } from '../domain/vocabulary/learningBatch';
import { vocabularyLearningSource } from '../domain/vocabulary/learningSource';
import { getVocabularyPlanningCandidates, getVocabularyPlanningCandidatesAsync, type ScheduleCandidate } from '../domain/vocabulary/planning';
import { VOCABULARY_CATALOG } from '../domain/vocabulary/catalog';
import { getLearnedVocabularyIds, vocabularyGroupProgress } from '../domain/vocabulary/progress';
import { calendarDays, compareStudyPlans, planMatchesSkill, planningSettingsKey, planSkill, selectedStudySkills, studyBudget } from './planCatalog';
import { isListeningCheckPlan, receptivePlanTemplates, retireInactiveSentenceReviews } from './receptivePlans';
import { recoverCompletedPlans, type BoundPlanningEvidence } from './planningCompletion';
import { isAssessedReviewMode, vocabularyReviewTask } from './vocabularyReviewTask';

type VocabularyTarget = Extract<StudyPlan['target'], { type: 'vocabulary' }>;
type QuestionTarget = Extract<StudyPlan['target'], { type: 'question' }>;
type SectionTarget = Extract<StudyPlan['target'], { type: 'section' }>;

const isLearningBatchTarget = (target: StudyPlan['target'] | null | undefined): target is VocabularyTarget & { mode: 'learning-batch' } =>
  Boolean(target && 'mode' in target && target.mode === 'learning-batch');

const isDueReviewTarget = (target: StudyPlan['target'] | null | undefined): target is VocabularyTarget & { mode: 'due-review' } =>
  Boolean(target && 'mode' in target && target.mode === 'due-review');

export type GeneratedTask = {
  skill: StudySkill;
  kind: string;
  title: string;
  description: string;
  deskMode?: string;
  estimatedMinutes: number;
  questionId?: string | null;
  sectionId?: string | null;
  sentenceId?: string | null;
  attemptId?: string;
  targetErrorIds?: string[];
  sourceAssessmentId?: string | null;
  driver?: string | null;
  quantity?: number;
  reviewReason?: string;
  target: StudyPlan['target'];
  completion: StudyPlan['completion'];
};

export function deterministicQuestion(state: Pick<StudyState, 'questions' | 'speakingTopics'>, skill: string, kind: string, sequence: number): string | null {
  const part = kind.slice(-1) === '3' ? '2' : kind.slice(-1);
  if (skill === 'writing') {
    const pool = (state.questions || [])
      .filter(row => String(row.type) === kind)
      .slice()
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    return pool.length ? String(pool[sequence % pool.length].id) : null;
  }
  const pool = (state.speakingTopics || [])
    .filter(row => String(row.part) === part && !row.incomplete)
    .slice()
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return pool.length ? String(pool[sequence % pool.length].id) : null;
}

export function skillTask(
  state: StudyState,
  skill: PlanningSkill | StudySkill,
  minutes: number,
  sequence = 0,
  useEvidence = true,
): GeneratedTask {
  state = planningEvidenceView(state);
  let template: {
    kind: string;
    title: string;
    description: string;
    deskMode: string;
    questionId?: string | null;
    driver?: string | null;
    targetErrorIds?: string[];
    sourceAssessmentId?: string | null;
  };
  if (skill === 'writing') {
    const task2 = state.settings.focus === 'task2' || (state.settings.focus !== 'task1' && sequence % 2 === 1);
    const full = minutes >= (task2 ? 40 : 20);
    template = {
      kind: task2 ? '2' : '1',
      title: full ? `Writing · Task ${task2 ? '2' : '1'} · Timed writing` : task2 ? 'Writing · Task 2 · Position and support' : 'Writing · Task 1 · Chart overview',
      description: full ? 'Complete the response and save your attempt.' : task2 ? 'Write your position and two supporting points.' : 'Write the introduction and overview.',
      deskMode: full ? 'timed' : task2 ? 'outline' : 'overview',
    };
  } else if (skill === 'speaking') {
    const part = state.settings.speakingFocus === 'part3' ? '3' : state.settings.speakingFocus === 'part2' ? '2' : state.settings.speakingFocus === 'part1' ? '1' : String((sequence % 3) + 1);
    template = {
      kind: `speaking-p${part}`,
      title: `Speaking - Part ${part}`,
      description: 'Record your response and save the attempt.',
      deskMode: 'full',
    };
  } else {
    const receptiveSkill = skill === 'listening' ? 'listening' : 'reading';
    template = { ...receptivePlanTemplates[receptiveSkill][0], deskMode: minutes >= 20 ? 'timed' : 'full' };
  }
  const weak = useEvidence && (skill === 'writing' || skill === 'speaking') ? practiceFromWeakness(state, skill) : null;
  if (weak) {
    const required = weak.deskMode === 'full' || weak.deskMode === 'timed' ? (weak.kind === '2' ? 40 : weak.kind === '1' ? 20 : 5) : 1;
    const focus = skill === 'writing' ? state.settings.focus : state.settings.speakingFocus;
    const matchesFocus = !focus || focus === 'balanced' || weak.kind === (skill === 'writing' ? (focus === 'task1' ? '1' : '2') : `speaking-p${focus === 'part1' ? '1' : focus === 'part2' ? '2' : '3'}`);
    const keepFullWriting = skill === 'writing' && state.settings.planning?.multipleTasks !== false && state.settings.planning?.preferFullTasks && template.deskMode === 'timed';
    if (minutes >= required && matchesFocus && (!keepFullWriting || ['full', 'timed'].includes(weak.deskMode))) {
      template = { ...template, ...weak };
    }
  }
  const questionId = template.questionId || deterministicQuestion(state, skill, template.kind, sequence);
  const target: QuestionTarget | SectionTarget = skill === 'writing' || skill === 'speaking'
    ? { type: 'question', skill, questionId, mode: template.deskMode, ...(skill === 'speaking' ? { part: template.kind.slice(-1) } : {}) }
    : { type: 'section', skill: skill === 'listening' ? 'listening' : 'reading', sectionId: null, mode: 'practice' };
  return {
    ...template,
    skill,
    estimatedMinutes: minutes,
    questionId,
    target,
    completion: {
      type: 'attempt',
      description: skill === 'reading' || skill === 'listening'
        ? 'Submit the selected section.'
        : 'Save a response for this question and practice mode.',
    },
  };
}

function reviewTask(state: StudyState, skills: readonly PlanningSkill[], now: Date, minutes: number): GeneratedTask | null {
  const due = dueErrors(state, now).filter(error => {
    const session = (state.sessions || []).find(row => row.id === error.sourceSessionId);
    return skills.includes(session?.skill === 'speaking' ? 'speaking' : 'writing');
  });
  if (due.length) {
    const first = due[0];
    const source = (state.sessions || []).find(row => row.id === first.sourceSessionId);
    return {
      skill: source?.skill === 'speaking' ? 'speaking' : 'writing',
      kind: 'review',
      title: 'Review - Due mistakes',
      description: first.text,
      deskMode: 'full',
      estimatedMinutes: minutes,
      target: { type: 'error-review', errorIds: [first.id] },
      targetErrorIds: [first.id],
      completion: { type: 'review', description: 'Review the selected mistake and save the correction.' },
    };
  }
  const sentence = dueIntensive(state.intensiveSessions || [], now)[0];
  if (skills.includes('listening') && sentence) {
    return {
      skill: 'listening',
      kind: 'listening-intensive',
      title: 'Listening - Due sentence',
      description: 'Listen without the transcript, rate your understanding, and choose whether to keep reviewing.',
      deskMode: 'full',
      estimatedMinutes: minutes,
      sectionId: sentence.sectionId,
      sentenceId: sentence.sentenceId,
      target: { type: 'intensive', skill: 'listening', sectionId: sentence.sectionId, sentenceId: sentence.sentenceId, reviewMode: 'listening-check' },
      completion: { type: 'review', description: 'Complete the selected sentence listening review.' },
    };
  }
  const attempt = (state.examAttempts || [])
    .filter(row => skills.includes(row.skill) && row.status === 'completed' && schedulableMistakes(row)
      .some(id => !row.errorReasons?.[id]?.trim() || (row.skill === 'reading' && !row.evidence?.[id]?.trim())))
    .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)))[0];
  if (attempt) {
    return {
      skill: attempt.skill,
      kind: `${attempt.skill}-review`,
      title: `${attempt.skill === 'reading' ? 'Reading' : 'Listening'} - Review mistakes`,
      description: 'Save the evidence and diagnosis for each missed answer.',
      deskMode: 'full',
      estimatedMinutes: minutes,
      attemptId: attempt.id,
      target: { type: 'exam-review', skill: attempt.skill, attemptId: attempt.id },
      completion: { type: 'review', description: 'Save proof and a diagnosis for every missed answer.' },
    };
  }
  return null;
}

export function evidenceTargetKey(task: {
  target?: StudyPlan['target'] | null;
  driver?: string | null;
  skill?: StudySkill;
  kind?: string;
  deskMode?: string;
}): string | null {
  if (task.target?.type === 'intensive') {
    return JSON.stringify(['intensive', task.target.skill, task.target.sectionId, task.target.sentenceId, isListeningCheckPlan(task)]);
  }
  if (task.target && ['error-review', 'intensive', 'exam-review'].includes(task.target.type)) {
    return JSON.stringify(task.target);
  }
  return typeof task.driver === 'string' && task.driver.startsWith('criterion:')
    ? JSON.stringify([task.skill, task.driver, task.kind, task.deskMode])
    : null;
}

export function clearPlanBinding(plan: StudyPlan): void {
  for (const field of ['target', 'targetLabel', 'quantity', 'questionId', 'sectionId', 'sentenceId', 'attemptId', 'sourceAssessmentId', 'targetErrorIds', 'driver', 'stage', 'speakingGroups', 'completedPromptKeys', 'targetPrompt', 'reviewReason', 'waitingReason']) {
    delete (plan as Record<string, unknown>)[field];
  }
  plan.linkedSessionId = null;
  plan.completedAt = null;
}

function replaceAutomaticTarget(plan: StudyPlan, task: Partial<StudyPlan>): void {
  clearPlanBinding(plan);
  Object.assign(plan, task);
}

function reviewPlacement(
  state: StudyState, keys: readonly string[], skills: readonly PlanningSkill[],
  now: Date, previous: ReadonlyMap<string, StudyPlan>,
) {
  const candidates = state.plans
    .filter(plan => keys.includes(plan.dateKey) && plan.schemaVersion === 2 && plan.origin === 'automatic' && !protectedSchedulePlan(plan) && plan.skill !== 'vocabulary' && plan.kind !== 'vocabulary')
    .slice()
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.id.localeCompare(b.id));
  const review = reviewTask(state, skills, now, 1);
  const reviewKey = review && evidenceTargetKey(review);
  const alreadyScheduled = Boolean(reviewKey && state.plans.some(plan => plan.status !== 'skipped' && plan.status !== 'completed' && (keys.includes(plan.dateKey) || plan.status === 'in_progress') && evidenceTargetKey(plan) === reviewKey));
  const reviewSlot = review ? candidates.find(plan => studyDaySkills(state.settings, plan.dateKey, skills).includes(review.skill as PlanningSkill)) : undefined;
  const earlierSkill = reviewSlot && previous.get(reviewSlot.id);
  const crossSkill = Boolean(earlierSkill && review && planSkill(earlierSkill) !== review.skill);
  return { candidates, review, alreadyScheduled, reviewSlot, crossSkill };
}

export function suggestedReviewId(
  state: StudyState, keys: readonly string[], skills: readonly PlanningSkill[],
  now: Date, previous: ReadonlyMap<string, StudyPlan>,
) {
  const { crossSkill, alreadyScheduled, reviewSlot } = reviewPlacement(state, keys, skills, now, previous);
  return crossSkill && !alreadyScheduled ? reviewSlot?.id : undefined;
}

export function refreshEvidenceTargets(
  state: StudyState,
  keys: readonly string[],
  skills: readonly PlanningSkill[],
  now: Date,
  previous: ReadonlyMap<string, StudyPlan>,
  approvedId?: string,
): string | undefined {
  const { candidates, review, alreadyScheduled, reviewSlot, crossSkill } = reviewPlacement(state, keys, skills, now, previous);
  if (review && !alreadyScheduled && reviewSlot && (!crossSkill || approvedId === reviewSlot.id)) {
    const plan = reviewSlot;
    const shortReview = review.target?.type === 'intensive' && review.target.reviewMode === 'listening-check';
    const minutes = shortReview ? Math.min(5, plan.estimatedMinutes) : plan.estimatedMinutes;
    const remaining = plan.estimatedMinutes - minutes;
    const practice = shortReview && studyBudget(state.settings, plan.dateKey).planning.multipleTasks && remaining >= (plan.skill === 'reading' ? 2 : 1) ? { ...plan } : null;
    replaceAutomaticTarget(plan, { ...review, estimatedMinutes: minutes });
    plan.order = -1;
    if (crossSkill) plan.manuallyEditedAt = now.toISOString();
    if (practice) {
      const base = `${plan.id}-practice`;
      let id = base;
      let index = 2;
      while (state.plans.some(row => row.id === id)) id = `${base}-${index++}`;
      clearPlanBinding(practice);
      const rotationIndex = typeof practice.rotationIndex === 'number' ? practice.rotationIndex : 0;
      Object.assign(practice, skillTask(state, practice.skill, remaining, Math.floor(rotationIndex / skills.length)), { id });
      // The approved replacement keeps the displaced practice time; regeneration must not drop it.
      if (crossSkill) practice.manuallyEditedAt = now.toISOString();
      state.plans.push(practice);
    }
  }
  for (const plan of candidates) {
    if (['error-review', 'intensive', 'exam-review'].includes(plan.target?.type)) continue;
    const rotationIndex = typeof plan.rotationIndex === 'number' ? plan.rotationIndex : 0;
    const task = skillTask(state, plan.skill, plan.estimatedMinutes, Math.floor(rotationIndex / skills.length));
    // Ordinary targets may already have a concrete question/section bound by the context.
    if (evidenceTargetKey(task) !== evidenceTargetKey(plan)) replaceAutomaticTarget(plan, task);
  }
  return crossSkill && !alreadyScheduled ? reviewSlot?.id : undefined;
}

export const isVocabularyPlan = (plan: { skill?: StudySkill; kind?: string }) => plan.skill === 'vocabulary' || plan.kind === 'vocabulary';
export const startedPlan = (plan: { status?: string; startedAt?: string | null }) => plan.status === 'in_progress' || Boolean(plan.startedAt);
export const frozenVocabularyPlan = (plan: { target?: StudyPlan['target'] | null }) => plan.target?.type === 'vocabulary' && (plan.target.binding === 'frozen' || (plan.target.binding !== 'dynamic' && (plan.target.cards?.length ?? 0) > 0));
export const protectedSchedulePlan = (plan: StudyPlan) =>
  isProtectedPlan(plan)
  || Boolean(plan.onHold || plan.archivedAt || plan.draft || plan.restoredAt || plan.linkedSessionId)
  || (!isReplannableLearningPlan(plan) && (Boolean(plan.originalDateKey) || frozenVocabularyPlan(plan)));

const cardIdentity = (card: { entryId: string; senseId: string; mode?: string }, mode = card.mode) => JSON.stringify([card.entryId, card.senseId, mode]);
const taskMinutes = (plan: { estimatedMinutes?: unknown; quantity?: unknown }) => Math.max(1, Number(plan.estimatedMinutes) || Number(plan.quantity) || 1);
export const needsCarryoverConfirmation = (plan: StudyPlan) => isProtectedPlan(plan) || frozenVocabularyPlan(plan) || Boolean(plan.draft || plan.restoredAt || plan.linkedSessionId);

export const dayMinutes = (plans: readonly StudyPlan[], key: string, excluded: ReadonlySet<string>) =>
  plans.filter(row => !excluded.has(row.id) && row.dateKey === key && row.status !== 'skipped' && !row.onHold && !row.archivedAt).reduce((n, row) => n + Number(row.estimatedMinutes || 0), 0);

/**
 * A task the user places on a day takes priority over untouched automatic practice there.
 * Manual, edited, started, held, completed and frozen tasks are never displaced.
 */
export function reclaimAutomaticSlots(
  draft: { plans: StudyPlan[]; settings: StudySettings },
  key: string,
  incoming: number,
  excluded: ReadonlySet<string>,
  reasons: Map<string, string>,
  title: string,
  allowOverBudget?: boolean,
  // Other selected tasks still consume capacity but must survive the preview.
  protectedIds: ReadonlySet<string> = excluded,
): void {
  const need = dayMinutes(draft.plans, key, excluded) + incoming - studyBudget(draft.settings, key).daily;
  if (need <= 0) return;
  const slots = draft.plans
    .filter(plan => plan.dateKey === key && !excluded.has(plan.id) && !protectedIds.has(plan.id) && plan.origin === 'automatic' && plan.status === 'pending' && !startedPlan(plan) && !protectedSchedulePlan(plan) && !isVocabularyPlan(plan))
    .sort((a, b) => compareStudyPlans(b, a));
  const reclaimable = slots.reduce((n, plan) => n + Number(plan.estimatedMinutes || 0), 0);
  // Without consent to run over budget, displace nothing unless the move will actually fit.
  if (reclaimable < need && !allowOverBudget) return;
  let remaining = need;
  for (const slot of slots) {
    if (remaining <= 0) break;
    draft.plans.splice(draft.plans.indexOf(slot), 1);
    remaining -= Number(slot.estimatedMinutes || 0);
    reasons.set(slot.id, `Removed to make room for ${title}.`);
  }
}

/** Automatic allocation never spends the reserved vocabulary share on old skill work. */
export function remainingCapacity(state: Pick<StudyState, 'plans' | 'settings'>, key: string) {
  const budget = studyBudget(state.settings, key);
  const rows = state.plans.filter(plan => plan.dateKey === key && plan.status !== 'skipped' && !plan.onHold && !plan.archivedAt);
  const total = rows.reduce((sum, plan) => sum + taskMinutes(plan), 0);
  const vocabulary = rows.filter(isVocabularyPlan).reduce((sum, plan) => sum + taskMinutes(plan), 0);
  return {
    total: Math.max(0, budget.daily - total),
    vocabulary: Math.max(0, Math.min(budget.vocabulary - vocabulary, budget.daily - total)),
    skill: Math.max(0, Math.min(budget.skill - (total - vocabulary), budget.daily - total)),
  };
}

export function suggestedCarryoverDate(state: Pick<StudyState, 'plans' | 'settings'>, plan: StudyPlan, keys = calendarDays()): string | undefined {
  return keys.find(key => {
    const capacity = remainingCapacity(state, key);
    const budget = studyBudget(state.settings, key);
    const carried = state.plans.filter(row => row.id !== plan.id && row.dateKey === key && row.originalDateKey && row.status !== 'skipped' && !row.archivedAt && !row.onHold).reduce((sum, row) => sum + taskMinutes(row), 0);
    const minutes = taskMinutes(plan);
    return minutes + carried <= Math.floor(budget.daily * budget.planning.carryoverPercent / 100)
      && minutes <= capacity.total && minutes <= capacity[isVocabularyPlan(plan) ? 'vocabulary' : 'skill'];
  });
}

export function suggestWaitingTaskDate(state: Pick<StudyState, 'plans' | 'settings'>, plan: StudyPlan, now = new Date()): string | undefined {
  const keys = calendarDays(now);
  const fixed = state.plans.filter(row => !keys.includes(row.dateKey) || protectedSchedulePlan(row) || (row.origin !== 'automatic' && !/^plan-/.test(row.id)));
  return suggestedCarryoverDate({ ...state, plans: fixed }, plan, keys);
}

function carryBacklog(
  state: StudyState,
  keys: readonly string[],
  now: Date,
  selectedIds?: ReadonlySet<string>,
  previousDates: ReadonlyMap<string, string> = new Map(),
): void {
  const today = keys[0];
  const backlog = state.plans
    .filter(plan => plan.dateKey < today && ['pending', 'in_progress'].includes(plan.status) && !plan.onHold && !plan.archivedAt && (!selectedIds || selectedIds.has(plan.id)))
    .sort((a, b) => Number(startedPlan(b)) - Number(startedPlan(a)) || String(a.originalDateKey || a.dateKey).localeCompare(String(b.originalDateKey || b.dateKey)) || a.id.localeCompare(b.id));
  for (const plan of backlog) {
    if (!selectedIds && needsCarryoverConfirmation(plan)) continue;
    if (plan.origin === 'automatic' && isDueReviewTarget(plan.target) && !protectedSchedulePlan(plan)) {
      plan.previousStatus = plan.status;
      plan.status = 'skipped';
      plan.skipReason = 'merged-review';
      plan.skippedAt = new Date(now).toISOString();
      if (state.activePlanId === plan.id) state.activePlanId = null;
      continue;
    }
    const key = suggestedCarryoverDate(state, plan, [...keys]);
    if (key) {
      delete plan.waitingReason;
      plan.originalDateKey = plan.originalDateKey || plan.dateKey;
      plan.dateKey = key;
      if (previousDates.get(plan.id) !== key) plan.rescheduledAt = new Date(now).toISOString();
      if (selectedIds && needsCarryoverConfirmation(plan)) plan.manuallyEditedAt = now.toISOString();
    } else {
      plan.waitingReason = 'No study day in the next seven days has room for this whole task within both the carryover limit and the module budget. Choose a date, increase the limit or keep it waiting.';
    }
  }
}

// Local to one synchronous allocation. Group evidence and teaching cannot change
// during that pass, but reservations, rotation and capacity change after every task.
type LearningInputs = {
  learned?: Set<string>;
  sources: Map<string, ReturnType<typeof vocabularyLearningSource> | null>;
};

export function nextLearningTarget(
  state: Pick<StudyState, 'settings' | 'wordbookEnrollments' | 'plans' | 'vocabulary' | 'vocabularyStates' | 'vocabularySessions' | 'wordbookProgress'>,
  reserved: ReadonlySet<string> = new Set(),
  frozenCards: readonly { entryId: string; senseId?: string; mode?: string }[] = [],
  capacity?: number,
  lastBookId?: string,
  asOf?: string,
  inputs: LearningInputs = { sources: new Map() },
): VocabularyTarget | null {
  const settings = state.settings || {};
  const batchSize = settings.vocabulary?.learningBatchSize || 10;
  const assessmentMode = ['audio', 'production'].includes(settings.vocabulary?.mode || '') ? 'definition' : settings.vocabulary?.mode || 'dictation';
  const preferences = normalizePlanning(settings.planning, settings.dailyMinutes);
  let enrollments = (state.wordbookEnrollments || []).filter(row => !preferences.pausedWordbooks.includes(row.bookId)).slice();
  const order = new Map(preferences.wordbookOrder.map((id, index) => [id, index]));
  enrollments.sort((a, b) => (order.get(a.bookId) ?? Infinity) - (order.get(b.bookId) ?? Infinity));
  if (preferences.wordbookMode === 'round-robin' && enrollments.length) {
    const latest = [...(state.plans || [])]
      .filter((plan): plan is StudyPlan & { target: VocabularyTarget } => plan.status !== 'skipped' && isLearningBatchTarget(plan.target) && (!asOf || plan.dateKey <= asOf))
      .sort(compareStudyPlans)
      .at(-1);
    const latestBookId = latest?.target.bookId;
    const last = enrollments.findIndex(row => row.bookId === (lastBookId || latestBookId));
    if (last >= 0) enrollments = [...enrollments.slice(last + 1), ...enrollments.slice(0, last + 1)];
  }
  const learned = inputs.learned ??= getLearnedVocabularyIds(state);
  const frozenIds = new Set(frozenCards.map(card => card.entryId));
  for (const enrollment of enrollments) {
    const groups = VOCABULARY_CATALOG.units
      .filter(unit => unit.bookId === enrollment.bookId && unit.kind !== 'chapter')
      .slice()
      .sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.id).localeCompare(String(b.id)));
    for (const group of groups) {
      const groupKey = JSON.stringify([group.bookId, group.id]);
      let source = inputs.sources.get(groupKey);
      if (source === undefined) {
        source = vocabularyGroupProgress(state, group, learned) === 'Studied'
          ? null : vocabularyLearningSource(state, group.bookId, group.id);
        inputs.sources.set(groupKey, source);
      }
      if (!source) continue;
      const ids = source.entryIds;
      if (capacity !== undefined) {
        const limit = Math.min(batchSize, Math.max(0, Math.floor(capacity)));
        const eligible = ids.filter(id => !learned.has(id) && !frozenIds.has(id));
        const available = eligible.slice(0, limit);
        if (!available.length) continue;
        // Never freeze sense IDs from saved account entries before this group's memberships
        // and curriculum teaching have loaded; leave them dynamic for bindStudyPlanTargets/startPlan.
        const cards = source.membersLoaded
          ? available.map(id => {
              const entry = source.entries.find(row => row.id === id);
              return entry?.senses[0] ? { entryId: id, senseId: entry.senses[0].id } : null;
            }).filter((card): card is { entryId: string; senseId: string } => Boolean(card))
          : [];
        const frozen = source.membersLoaded && cards.length === available.length;
        return {
          type: 'vocabulary',
          mode: 'learning-batch',
          assessmentMode,
          bookId: group.bookId,
          unitId: group.id,
          batchIndex: Math.floor(ids.indexOf(available[0]) / batchSize),
          batchSize,
          selectionPolicy: 'exact',
          entryIds: available,
          allocation: { batchSize, sourceRemaining: eligible.length },
          binding: frozen ? 'frozen' : 'dynamic',
          cards: frozen ? cards : [],
        };
      }
      const answered = new Set<string>();
      for (const session of state.vocabularySessions || []) {
        const selection = session.selection;
        if (session.status !== 'submitted' || ['audio', 'production'].includes(session.mode) || selection?.kind !== 'learning-batch' || selection.bookId !== group.bookId || selection.unitId !== group.id) continue;
        session.results
          .filter(result => String(result.response || '').trim() && selection.cards.some(ref => ref.entryId === result.entryId && ref.senseId === result.senseId))
          .forEach(result => answered.add(result.entryId));
      }
      for (let index = 0; index < Math.ceil(source.count / batchSize); index++) {
        const batchIds = ids.slice(index * batchSize, (index + 1) * batchSize);
        if (batchIds.length && batchIds.every(id => answered.has(id))) continue;
        const key = JSON.stringify([group.bookId, group.id, index, batchSize]);
        if (reserved instanceof Set ? reserved.has(key) : reserved.has(key)) continue;
        if (frozenCards.some(ref => ids.includes(ref.entryId))) {
          // Resolve the same contextual senses and mode fallback as the binder. If resources
          // are not loaded yet, defer the overlapping batch rather than inventing identities.
          try {
            const batch = buildLearningBatch(state, group.bookId, group.id, index, batchSize, assessmentMode);
            if (!batch.cards.length || batch.cards.some(card => frozenCards.some(ref => ref.entryId === card.entryId && ref.senseId === card.senseId && ref.mode === batch.mode))) continue;
          } catch {
            continue;
          }
        }
        if (reserved instanceof Set) reserved.add(key);
        return { type: 'vocabulary', mode: 'learning-batch', assessmentMode, bookId: group.bookId, unitId: group.id, batchIndex: index, batchSize, cards: [] };
      }
    }
    if (!groups.length && capacity === undefined) {
      let index = 0;
      while (reserved.has(JSON.stringify([enrollment.bookId, null, index, batchSize]))) index++;
      if (reserved instanceof Set) reserved.add(JSON.stringify([enrollment.bookId, null, index, batchSize]));
      return { type: 'vocabulary', mode: 'learning-batch', assessmentMode, bookId: enrollment.bookId, batchIndex: index, batchSize, cards: [] };
    }
  }
  return null;
}

/** Home follows today's task contract, or the same remaining budget used by Planning. */
export function nextHomeLearning(state: StudyState, now = new Date()): { target: VocabularyTarget; plan: StudyPlan | null } | null {
  const today = dateKey(now);
  const plans = state.plans || [];
  const eligible = plans.filter(
    (plan): plan is StudyPlan & { target: VocabularyTarget } =>
      plan.dateKey === today && !plan.onHold && !plan.archivedAt && ['pending', 'in_progress'].includes(plan.status) && isLearningBatchTarget(plan.target),
  );
  const plan = eligible.sort((a, b) => Number(startedPlan(b)) - Number(startedPlan(a)) || compareStudyPlans(a, b))[0];
  if (plan) return { target: plan.target, plan };
  const settings = state.settings || {};
  const budget = studyBudget(settings, today);
  const rows = plans.filter(row => row.dateKey === today && row.status !== 'skipped' && !row.onHold && !row.archivedAt);
  const retainedNew = rows
    .filter((row): row is StudyPlan & { target: VocabularyTarget } => isLearningBatchTarget(row.target))
    .reduce((sum, row) => sum + (row.target.cards?.length || row.target.entryIds?.length || Number(row.quantity) || row.target.batchSize || 0), 0);
  const remaining = remainingCapacity({ ...state, settings, plans }, today).vocabulary;
  const desired = Math.min(Math.max(0, budget.planning.newWordsPerDay - retainedNew), remaining);
  if (desired <= 0) return null;
  const existingReview = rows.some(row => isDueReviewTarget(row.target));
  const preferredMode = state.settings.vocabulary?.mode === 'audio' ? undefined : state.settings.vocabulary?.mode;
  const candidates = existingReview ? [] : getVocabularyPlanningCandidates(state, now, preferredMode, endOfStudyDay(today));
  const capacity = Math.min(desired, remaining - reviewReservation(candidates, remaining));
  if (capacity <= 0) return null;
  const reserved = plans
    .filter((row): row is StudyPlan & { target: VocabularyTarget } => ['pending', 'in_progress'].includes(row.status) && isLearningBatchTarget(row.target))
    .flatMap(row => row.target.cards?.length ? row.target.cards : (row.target.entryIds || []).map(entryId => ({ entryId })));
  const target = nextLearningTarget({ ...state, plans: plans.filter(row => row.dateKey <= today) }, new Set(), reserved, capacity);
  return target ? { target, plan: null } : null;
}

function hasVocabularyBudget(state: Pick<StudyState, 'settings'>, now: Date): boolean {
  return calendarDays(now).some(key => studyBudget(state.settings, key).vocabulary > 0);
}

function endOfStudyDay(key: string): Date {
  return new Date(`${key}T23:59:59.999`);
}

function reviewReservation(candidates: readonly ScheduleCandidate[], minutes: number): number {
  const priorityCount = candidates.filter(row => ['error', 'recovery', 'due'].includes(row.reason)).length;
  return Math.min(priorityCount, Math.ceil(minutes / 2));
}

export function studyDaySkills(settings: Partial<StudySettings>, key: string, skills: readonly PlanningSkill[]): PlanningSkill[] {
  const budget = studyBudget(settings, key);
  if (budget.focus !== 'balanced' && skills.includes(budget.focus)) return [budget.focus];
  return skills.filter(skill => budget.planning.weights[skill] > 0);
}

function allocateStudyBlocks(
  skills: readonly PlanningSkill[],
  budget: ReturnType<typeof dayBudget>,
  minutes: number,
  sequence: number,
  writingFocus?: string,
): { skill: PlanningSkill; minutes: number }[] {
  const { planning } = budget;
  let candidates = skills.filter(skill => planning.weights[skill] > 0);
  if (budget.focus !== 'balanced' && skills.includes(budget.focus)) candidates = [budget.focus];
  candidates.sort((a, b) => planning.weights[b] - planning.weights[a] || ((skills.indexOf(a) - (sequence % skills.length) + skills.length) % skills.length) - ((skills.indexOf(b) - (sequence % skills.length) + skills.length) % skills.length));
  candidates = candidates.slice(0, Math.max(1, Math.floor(minutes / 10)));
  if (!candidates.length) return [];
  const total = candidates.reduce((sum, skill) => sum + Math.max(1, planning.weights[skill]), 0);
  const shares = candidates.map(skill => ({ skill, minutes: Math.floor((minutes * Math.max(1, planning.weights[skill])) / total) }));
  let remainder = minutes - shares.reduce((sum, row) => sum + row.minutes, 0);
  for (let index = 0; remainder > 0; index = (index + 1) % shares.length, remainder--) shares[index].minutes++;
  const blocks: { skill: PlanningSkill; minutes: number }[] = [];
  for (const row of shares) {
    const fullWriting = planning.preferFullTasks && row.skill === 'writing';
    const size = fullWriting ? Math.max(planning.blockMinutes, writingFocus === 'task1' ? 20 : 40) : planning.blockMinutes;
    const count = Math.max(1, Math.ceil(row.minutes / size));
    for (let index = 0; index < count; index++) {
      const duration = fullWriting ? Math.min(size, row.minutes - index * size) : Math.floor(row.minutes / count) + (index < row.minutes % count ? 1 : 0);
      // Keep a few spare minutes with the response rather than creating a token drill.
      if (fullWriting && index === count - 1 && index > 0 && duration < 10) {
        blocks[blocks.length - 1].minutes += duration;
        continue;
      }
      if (duration >= (row.skill === 'reading' ? 2 : 1)) blocks.push({ skill: row.skill, minutes: duration });
    }
  }
  return blocks;
}

const getRotationIndex = (plan: StudyPlan): number | undefined =>
  typeof plan.rotationIndex === 'number' && Number.isInteger(plan.rotationIndex) ? plan.rotationIndex : undefined;

/** Browser entry point: yield during the expensive read-only scan, then apply the schedule atomically. */
export async function ensureUnifiedPlansAsync(
  state: StudyState,
  now = new Date(),
  readCandidates: (state: StudyState, now: Date, mode: Parameters<typeof getVocabularyPlanningCandidatesAsync>[2], through: Date) => Promise<ScheduleCandidate[]> = getVocabularyPlanningCandidatesAsync,
  completionEvidence?: BoundPlanningEvidence,
): Promise<StudyPlan[]> {
  const days = calendarDays(now);
  const preferredMode = state.settings.vocabulary?.mode === 'audio' ? undefined : state.settings.vocabulary?.mode;
  const candidates = hasVocabularyBudget(state, now)
    ? await readCandidates(state, now, preferredMode, endOfStudyDay(days[days.length - 1]))
    : [];
  return ensureUnifiedPlans(state, undefined, now, undefined, candidates, completionEvidence);
}

export function ensureUnifiedPlans(
  state: StudyState,
  persistIfChanged?: (() => void) | null,
  now = new Date(),
  recoveryIds?: ReadonlySet<string>,
  preparedCandidates?: ScheduleCandidate[],
  completionEvidence?: BoundPlanningEvidence,
): StudyPlan[] {
  const writable = state;
  state = planningEvidenceView(state);
  const before = persistIfChanged && JSON.stringify(state.plans);
  const recovery = completionEvidence ? { ...state, ...completionEvidence } : state;
  recoverCompletedPlans(recovery);
  state.activePlanId = recovery.activePlanId;
  retireInactiveSentenceReviews(state, now);
  const previous = (state.plans || []).slice();
  const previousById = new Map(previous.map(plan => [plan.id, { ...plan }]));
  const keys = calendarDays(now);
  const today = keys[0];
  const generationKey = planningSettingsKey(state.settings);
  // Retire missed proposals before carryover and reservations are calculated.
  // Their words remain unlearned and join the current daily allocation again.
  for (const plan of previous) {
    if (isReplannableLearningPlan(plan) && (plan.originalDateKey || plan.dateKey) < today && (!recoveryIds || recoveryIds.has(plan.id))) {
      plan.previousStatus = plan.status;
      plan.status = 'skipped';
      plan.skipReason = 'replanned-learning';
      plan.skippedAt = new Date(now).toISOString();
      if (state.activePlanId === plan.id) state.activePlanId = null;
    }
  }
  // Reclaim only untouched generated slots, before allocating carryover.
  state.plans = previous.filter(plan => plan.dateKey < today || protectedSchedulePlan(plan) || !(plan.origin === 'automatic' || plan.schemaVersion === 2 || /^plan-(?:(?:reading|listening)-)?\d{4}-\d{2}-\d{2}$/.test(plan.id || '')));
  const previousDates = new Map<string, string>();
  if (!recoveryIds) {
    for (const plan of state.plans) {
      if (plan.originalDateKey && plan.originalDateKey < today && plan.dateKey >= today && plan.status === 'pending' && !isProtectedPlan(plan) && !frozenVocabularyPlan(plan)) {
        previousDates.set(plan.id, plan.dateKey);
        plan.dateKey = plan.originalDateKey;
      }
    }
  }
  carryBacklog(state, keys, now, recoveryIds, previousDates);
  const skills = selectedStudySkills(state.settings);
  const reserved = new Set(
    state.plans
      .filter((plan): plan is StudyPlan & { target: VocabularyTarget } => isLearningBatchTarget(plan.target) && plan.status !== 'skipped')
      .map(plan => JSON.stringify([plan.target.bookId, plan.target.unitId || null, plan.target.batchIndex, plan.target.batchSize])),
  );
  const frozenCards: { entryId: string; senseId: string; mode: string }[] = state.plans
    .filter((plan): plan is StudyPlan & { target: VocabularyTarget } => ['pending', 'in_progress'].includes(plan.status) && plan.target?.type === 'vocabulary')
    .flatMap(plan =>
      (plan.target.cards?.length ? plan.target.cards : (plan.target.entryIds || []).map(entryId => ({ entryId, senseId: '' }))).map(card => ({
        ...card,
        mode: plan.target.assessmentMode,
      })),
    );
  const identities = new Set(frozenCards.map(card => cardIdentity(card)));
  const preferredMode = state.settings.vocabulary?.mode === 'audio' ? undefined : state.settings.vocabulary?.mode;
  const candidateRows = preparedCandidates ?? (hasVocabularyBudget(state, now) ? getVocabularyPlanningCandidates(state, now, preferredMode, endOfStudyDay(keys[keys.length - 1])) : []);
  const candidateIdentities = new Map(candidateRows.map(({ card }) => [card, cardIdentity(card)]));
  let candidates = candidateRows.filter(({ card }) => !identities.has(candidateIdentities.get(card)!));
  const historical = previous
    .filter(plan => (plan.originalDateKey || plan.dateKey) < today && getRotationIndex(plan) !== undefined)
    .sort((a, b) => String(a.originalDateKey || a.dateKey).localeCompare(String(b.originalDateKey || b.dateKey)) || (getRotationIndex(a) || 0) - (getRotationIndex(b) || 0))
    .pop();
  let sequence = historical ? (getRotationIndex(historical) || 0) + 1 : 0;
  const add = (key: string, task: GeneratedTask, id: string, order: number, rotationIndex?: number) => {
    if (state.plans.some(plan => plan.id === id && plan.status === 'skipped')) return;
    let unique = id;
    let index = 2;
    while (state.plans.some(plan => plan.id === unique)) unique = `${id}-${index++}`;
    const old = previous.find(plan => plan.id === unique && !protectedSchedulePlan(plan));
    if (old && old.generationKey === generationKey && !isVocabularyPlan(task) && !isVocabularyPlan(old)
      && old.skill !== task.skill && studyDaySkills(state.settings, key, skills).includes(old.skill as PlanningSkill)
      && (old.skill !== 'reading' || task.estimatedMinutes >= 2)) {
      task = skillTask(state, old.skill, task.estimatedMinutes, Math.floor((getRotationIndex(old) || 0) / skills.length));
    }
    const proposed: StudyPlan = {
      id: unique,
      dateKey: key,
      ...task,
      order,
      ...(rotationIndex === undefined ? {} : { rotationIndex }),
      schemaVersion: 2,
      generationKey,
      origin: 'automatic',
      status: 'pending',
      startedAt: null,
      completedAt: null,
      linkedSessionId: null,
    };
    // Preserve resource bindings when an otherwise unchanged automatic task is regenerated.
    if (old && old.generationKey === generationKey && old.skill === proposed.skill && old.kind === proposed.kind && old.deskMode === proposed.deskMode && old.estimatedMinutes === proposed.estimatedMinutes && evidenceTargetKey(old) === evidenceTargetKey(proposed) && !isVocabularyPlan(old)) {
      proposed.target = old.target;
      proposed.questionId = old.questionId;
      for (const field of ['targetLabel', 'quantity', 'sectionId', 'driver', 'title', 'description', 'completion'] as const) {
        const value = (old as Record<string, unknown>)[field];
        if (value !== undefined) (proposed as Record<string, unknown>)[field] = value;
      }
    }
    if (old) {
      for (const field of Object.keys(old)) delete (old as Record<string, unknown>)[field];
      Object.assign(old, proposed);
      state.plans.push(old);
    } else {
      state.plans.push(proposed);
    }
  };
  const learningInputs: LearningInputs = { sources: new Map() };
  for (const key of keys) {
    const budget = studyBudget(state.settings, key);
    if (!budget.daily) continue;
    const retainedRotation = previous
      .filter(plan => plan.dateKey === key && !plan.originalDateKey && getRotationIndex(plan) !== undefined)
      .sort((a, b) => (getRotationIndex(a) || 0) - (getRotationIndex(b) || 0))[0];
    if (retainedRotation) sequence = getRotationIndex(retainedRotation) || 0;
    let remaining = remainingCapacity(state, key).vocabulary;
    const vocabularyTasks: GeneratedTask[] = [];
    const retainedNew = state.plans
      .filter((plan): plan is StudyPlan & { target: VocabularyTarget } => plan.dateKey === key && plan.status !== 'skipped' && !plan.onHold && !plan.archivedAt && isLearningBatchTarget(plan.target))
      .reduce((sum, plan) => sum + (plan.target.cards?.length || plan.target.entryIds?.length || Number(plan.quantity) || plan.target.batchSize || 0), 0);
    let dailyNewRemaining = Math.max(0, budget.planning.newWordsPerDay - retainedNew);
    const dayEnd = endOfStudyDay(key).getTime();
    let eligibleReviews = candidates.filter(row => !row.availableAt || row.availableAt <= dayEnd);
    const reservedReviewMinutes = reviewReservation(eligibleReviews, remaining);
    let newAllowance = Math.min(remaining - reservedReviewMinutes, dailyNewRemaining);
    let lastBookId: string | undefined;
    while (newAllowance > 0) {
      const target = nextLearningTarget(state, reserved, frozenCards, newAllowance, lastBookId, key, learningInputs);
      if (!target) break;
      target.allocation = {
        batchSize: target.allocation?.batchSize ?? target.batchSize ?? 10,
        sourceRemaining: target.allocation?.sourceRemaining ?? 0,
        dailyRemaining: dailyNewRemaining,
        minutesRemaining: remaining - reservedReviewMinutes,
      };
      lastBookId = target.bookId;
      const count = target.entryIds?.length || target.cards?.length || Math.min(target.batchSize || 10, newAllowance);
      if (!count) break;
      const refs = target.cards?.length ? target.cards : (target.entryIds || []).map(entryId => ({ entryId, senseId: '' }));
      frozenCards.push(...refs.map(ref => ({ ...ref, mode: target.assessmentMode })));
      vocabularyTasks.push({
        skill: 'vocabulary',
        kind: 'vocabulary',
        title: `Vocabulary - Learn ${count} words`,
        description: 'Learn the selected words, then submit their recall answers.',
        estimatedMinutes: count,
        quantity: count,
        deskMode: target.assessmentMode,
        target,
        completion: { type: 'assessment', description: 'Submit an answer for every selected word. Accuracy is tracked separately.' },
      });
      newAllowance -= count;
      remaining -= count;
      dailyNewRemaining -= count;
    }
    while (remaining > 0 && eligibleReviews.length) {
      const { reason, card: { mode } } = eligibleReviews[0];
      const words = new Set<string>();
      const chosen: ScheduleCandidate[] = [];
      const forecastOnly = eligibleReviews[0].availableAt !== undefined;
      for (const candidate of eligibleReviews) {
        if (candidate.reason === reason && candidate.card.mode === mode && (candidate.availableAt !== undefined) === forecastOnly && !words.has(candidate.card.entryId) && chosen.length < Math.min(remaining, budget.planning.blockMinutes)) {
          chosen.push(candidate);
          words.add(candidate.card.entryId);
        }
      }
      if (!chosen.length) break;
      const reviewMode = isAssessedReviewMode(mode) ? mode : 'definition';
      const task = vocabularyReviewTask(reviewMode, chosen.length);
      const availableAt = Math.max(...chosen.map(row => row.availableAt ?? -Infinity));
      const forecast = Number.isFinite(availableAt) ? { reviewAvailableAt: new Date(availableAt).toISOString() } : {};
      vocabularyTasks.push({
        ...task,
        skill: 'vocabulary',
        target: { ...(task.target as VocabularyTarget), reviewReason: reason, ...forecast },
        completion: { type: 'assessment', description: task.completion.description },
        reviewReason: reason,
      });
      remaining -= chosen.length;
      const consumed = new Set(chosen.map(({ card }) => candidateIdentities.get(card)));
      eligibleReviews = eligibleReviews.filter(({ card }) => !consumed.has(candidateIdentities.get(card)));
      candidates = candidates.filter(({ card }) => !consumed.has(candidateIdentities.get(card)));
    }
    vocabularyTasks.forEach((task, index) => add(key, task, `study-${key}-vocabulary${index ? `-${index + 1}` : ''}`, index));
    const vocabularyOrder = state.plans.filter(plan => plan.dateKey === key && plan.status !== 'skipped' && !plan.onHold && !plan.archivedAt && isVocabularyPlan(plan)).length;
    // Unused vocabulary time remains available for new ordinary practice, but never for carryover.
    const available = remainingCapacity(state, key).total;
    const daySkills = studyDaySkills(state.settings, key, skills);
    if (available > 0 && daySkills.length) {
      if (budget.planning.multipleTasks) {
        allocateStudyBlocks(skills, budget, available, sequence, state.settings.focus).forEach(({ skill, minutes }, index) => {
          add(key, skillTask(state, skill, minutes, sequence + index), `study-${key}-slot-${index + 1}`, index + vocabularyOrder, sequence + index);
        });
      } else if (!state.plans.some(plan => plan.dateKey === key && plan.status !== 'skipped' && !plan.onHold && !plan.archivedAt && !isVocabularyPlan(plan))) {
        const weighted = daySkills.flatMap(skill => Array<PlanningSkill>(Math.max(1, budget.planning.weights[skill])).fill(skill));
        const task = skillTask(state, weighted[sequence % weighted.length], available, Math.floor(sequence / skills.length));
        if (task.skill !== 'reading' || available >= 2) add(key, task, `study-${key}-skill`, vocabularyOrder, sequence);
      }
    }
    sequence++;
  }
  refreshEvidenceTargets(state, keys, skills, now, previousById);
  // Retained frozen tasks and regenerated slots share one stable display order.
  state.plans.sort(compareStudyPlans);
  if (state.activePlanId && !state.plans.some(plan => plan.id === state.activePlanId && !['completed', 'skipped'].includes(plan.status) && !plan.onHold && !plan.archivedAt)) {
    state.activePlanId = null;
  }
  writable.plans = state.plans;
  writable.activePlanId = state.activePlanId;
  if (persistIfChanged && JSON.stringify(state.plans) !== before) persistIfChanged();
  return state.plans.filter(plan => keys.includes(plan.dateKey)).slice().sort(compareStudyPlans);
}

export function ensurePlans(state: StudyState, activeSkill: string, persistIfChanged?: (() => void) | null): StudyPlan[] {
  return ensureUnifiedPlans(state, persistIfChanged).filter(plan => planMatchesSkill(plan, activeSkill));
}
