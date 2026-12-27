import type { StudyPlan, StudySkill } from '../domain/plans';
import type { StudySettings, StudyState } from '../domain/state';
import { dateKey } from '../domain/utils';
import { selectVocabularyPlanReview } from '../domain/vocabulary/planning';
import { normalizeReviewScope, normalizeSelectedMeanings } from '../domain/vocabulary/reviewPlanning';
import { isVocabularySessionSelection } from '../domain/vocabulary/selection';
import { compareStudyPlans, planningSettingsKey, studyBudget } from './planCatalog';
import {
  clearPlanBinding,
  frozenVocabularyPlan,
  nextLearningTarget,
  reclaimAutomaticSlots,
  skillTask,
  type GeneratedTask,
} from './planScheduleEngine';
import { studyPlanTitle } from './planTargets';
import { TASK_PRACTICES } from './planningTaskOptions';
import { isAssessedReviewMode, vocabularyReviewTask } from './vocabularyReviewTask';

export type ManualStudyTaskAction = {
  skill: StudySkill;
  practice?: string;
  kind?: string;
  estimatedMinutes?: number;
  assessmentMode?: string;
  reviewType?: string;
  binding?: string;
  cards?: { entryId: string; senseId: string }[];
  selectedMeanings?: unknown;
  reviewFilter?: unknown;
  questionOrder?: string;
  bookId?: string;
  unitId?: string;
  batchIndex?: number;
  questionId?: string;
  sectionId?: string;
  sentenceId?: string;
};

export type StudyPlanMutationAction = Partial<ManualStudyTaskAction> & {
  type: string;
  dateKey?: string;
  allowOverBudget?: boolean;
  direction?: string;
};

export function manualStudyTask(state: StudyState, action: ManualStudyTaskAction): GeneratedTask {
  const skill = action.skill;
  if (!TASK_PRACTICES[skill]) throw new Error('Choose a skill.');
  const practice = action.practice || action.kind || (skill === 'vocabulary' ? 'learning-batch' : 'recommended');
  const option = TASK_PRACTICES[skill].find(row => row.value === practice);
  if (!option) throw new Error('Choose a supported practice type.');
  const minutes = Number(action.estimatedMinutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) throw new Error('Use a task duration from 1 to 180 minutes.');
  if (minutes < option.minimum) throw new Error(`This practice needs at least ${option.minimum} minutes.`);
  if (skill === 'vocabulary') {
    if (practice === 'due-review') {
      const configuredMode = state.settings.vocabulary?.mode;
      // Audio and production are not graded recall modes; fall back to a graded one instead of failing.
      const mode = action.assessmentMode || (isAssessedReviewMode(configuredMode) ? configuredMode : 'definition');
      if (!isAssessedReviewMode(mode)) throw new Error('Choose an assessed recall mode.');
      if (action.reviewType || action.binding) {
        if (!action.reviewType || !['due', 'wrong', 'custom'].includes(action.reviewType)) throw new Error('Choose a review type.');
        if (minutes > 100) throw new Error('Schedule at most 100 questions in one review.');
        const binding: 'frozen' | 'dynamic' = action.binding === 'frozen' ? 'frozen' : 'dynamic';
        const cards = binding === 'frozen' ? (action.cards || []) : [];
        if (binding === 'frozen' && (!isVocabularySessionSelection({ kind: 'planned-review', planId: 'validate', cards }) || cards.length !== minutes)) {
          throw new Error('Select an exact word and meaning for every planned question.');
        }
        const selectedMeanings = normalizeSelectedMeanings(action.selectedMeanings);
        const questionOrder = action.questionOrder && ['source', 'random', 'due'].includes(action.questionOrder)
          ? (action.questionOrder as 'source' | 'random' | 'due')
          : 'source';
        const target: Extract<StudyPlan['target'], { type: 'vocabulary' }> = {
          type: 'vocabulary',
          mode: 'due-review',
          assessmentMode: mode,
          binding,
          batchSize: minutes,
          reviewType: action.reviewType as 'due' | 'wrong' | 'custom',
          reviewFilter: normalizeReviewScope(action.reviewFilter),
          questionOrder,
          ...(selectedMeanings ? { selectedMeanings } : {}),
          cards,
        };
        const base = vocabularyReviewTask(mode, minutes);
        return {
          ...base,
          skill: 'vocabulary',
          title: `Vocabulary · ${action.reviewType === 'due' ? 'Due review' : action.reviewType === 'wrong' ? 'Mistake recovery' : 'Selected meanings'}`,
          target,
          completion: { type: 'assessment', description: 'Answer and submit every frozen question. Incorrect answers count as completed attempts.' },
        };
      }
      const cards = selectVocabularyPlanReview(state, new Date(), mode, minutes);
      if (!cards.length) throw new Error('No learned words are due for this recall mode.');
      const base = vocabularyReviewTask(mode, minutes);
      return {
        ...base,
        skill: 'vocabulary',
        target: base.target as StudyPlan['target'],
        completion: { type: 'assessment', description: base.completion.description },
      };
    }
    const configuredMode = state.settings.vocabulary?.mode;
    const assessmentMode = !configuredMode || ['audio', 'production'].includes(configuredMode) ? 'definition' : configuredMode;
    const target = action.bookId && action.unitId
      ? {
          type: 'vocabulary' as const,
          mode: 'learning-batch' as const,
          assessmentMode,
          bookId: action.bookId,
          unitId: action.unitId,
          batchIndex: Number(action.batchIndex) || 0,
          batchSize: state.settings.vocabulary?.learningBatchSize || 10,
          cards: [],
        }
      : nextLearningTarget(state);
    if (action.batchIndex !== undefined && (!Number.isInteger(action.batchIndex) || action.batchIndex < 0)) throw new Error('Choose a valid batch number.');
    if (!target) throw new Error('Enrol in a wordbook before adding a learning batch.');
    return {
      skill,
      kind: 'vocabulary',
      title: studyPlanTitle({ title: 'Vocabulary - Learning batch', target }),
      description: 'Learn the selected batch, then submit recall answers.',
      estimatedMinutes: minutes,
      target,
      deskMode: target.assessmentMode,
      completion: { type: 'assessment', description: 'Submit the exact learning batch assessment.' },
    };
  }
  if (practice === 'writing-mock' || practice === 'speaking-mock') {
    const exact = practice === 'writing-mock' ? 60 : 15;
    if (minutes !== exact) throw new Error(`This mock needs ${exact} minutes.`);
    return {
      skill,
      kind: practice,
      title: skill === 'writing' ? 'Writing mock' : 'Speaking mock',
      description: skill === 'writing' ? 'Complete Task 1 and Task 2 under exam timing.' : 'Complete Parts 1, 2 and 3 under exam timing.',
      estimatedMinutes: exact,
      deskMode: 'timed',
      questionId: null,
      target: { type: 'question', skill, questionId: null, mode: 'timed', ...(skill === 'speaking' ? { part: '1' } : {}) },
      completion: { type: 'attempt', description: 'Save every stage of this mock.' },
      ...(skill === 'writing' ? { stage: 'task1' } : { stage: 'p1' }),
    } as GeneratedTask;
  }
  let task = skillTask(state, skill, minutes, 0, false);
  if (skill === 'writing' && practice !== 'recommended') {
    const kind = ['outline', 'body', 'task2-timed'].includes(practice) ? '2' : '1';
    const mode = practice.endsWith('-timed') ? 'timed' : practice;
    const directions: Record<string, string> = {
      overview: 'Write the introduction and overview.',
      compare: 'Write a body paragraph comparing at least two figures or trends.',
      outline: 'State your position and plan two supporting points.',
      body: 'Write one body paragraph with a supporting example.',
      timed: 'Complete the response and save your attempt.',
    };
    task = { ...task, kind, title: option.label, description: directions[mode], deskMode: mode, target: { type: 'question', skill, questionId: null, mode } };
  } else if (skill === 'speaking' && practice !== 'recommended') {
    task = { ...task, kind: practice, title: option.label, target: { type: 'question', skill, questionId: null, mode: 'full', part: practice.slice(-1) } };
  } else if (practice === 'listening-intensive') {
    if (!action.sectionId || !action.sentenceId) throw new Error('Choose a listening section and sentence.');
    task = {
      ...task,
      kind: practice,
      title: 'Listening - Sentence intensive',
      description: 'Listen, write the sentence, compare your answer and practise shadowing.',
      sectionId: action.sectionId,
      sentenceId: action.sentenceId,
      target: { type: 'intensive', skill: 'listening', sectionId: action.sectionId, sentenceId: action.sentenceId },
      completion: { type: 'review', description: 'Complete the selected sentence practice.' },
    };
  }
  if (task.target.type === 'question') {
    const questionId = action.questionId || task.target.questionId;
    const bank = skill === 'writing' ? state.questions : state.speakingTopics;
    if (action.questionId && bank?.length && !bank.some(row => String(row.id) === String(questionId) && (skill === 'writing' ? String(row.type) === task.kind : String(row.part) === (task.target.type === 'question' && task.target.part === '3' ? '2' : task.target.type === 'question' ? task.target.part : undefined)))) {
      throw new Error('The selected question does not match this practice.');
    }
    task.target.questionId = questionId || null;
    task.questionId = questionId || null;
  }
  if (task.target.type === 'section' && action.sectionId) {
    task.target.sectionId = action.sectionId;
    task.sectionId = action.sectionId;
  }
  return task;
}

function requireDayCapacity(state: { plans: StudyPlan[]; settings: StudySettings }, key: string, minutes: number, excludedId: string | null, allowed?: boolean): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || dateKey(`${key}T00:00:00`) !== key) throw new Error('Choose a valid date.');
  const used = state.plans.filter(row => row.id !== excludedId && row.dateKey === key && row.status !== 'skipped' && !row.onHold && !row.archivedAt).reduce((n, row) => n + Number(row.estimatedMinutes || 0), 0);
  const budget = studyBudget(state.settings, key).daily;
  if (used + minutes > budget && !allowed) throw new Error(`This change exceeds the daily budget by ${used + minutes - budget} minutes. Confirm to keep the extra time.`);
}

export function validatePlanDuration(
  plan: (Pick<StudyPlan, 'skill' | 'kind' | 'deskMode'> & { practice?: unknown }) | null | undefined,
  minutes: number,
): void {
  if (!plan) throw new Error('Task not found.');
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) throw new Error('Use a task duration from 1 to 180 minutes.');
  const practiceName = typeof plan.practice === 'string' ? plan.practice : undefined;
  const selected = TASK_PRACTICES[plan.skill]?.find(row => row.value === practiceName);
  const required = plan.kind === 'writing-mock' ? 60 : plan.kind === 'speaking-mock' ? 15 : plan.skill === 'writing' && ['timed', 'full'].includes(plan.deskMode || '') ? (plan.kind === '2' ? 40 : 20) : plan.skill === 'reading' ? 2 : 1;
  const minimum = Math.max(selected?.minimum || 1, required);
  if (minutes < minimum) throw new Error(`This practice needs at least ${minimum} minutes. Replace it with a shorter practice instead.`);
  if (plan.kind?.endsWith('-mock') && minutes !== minimum) throw new Error(`This mock needs ${minimum} minutes.`);
}

export function mutateStudyPlan(state: StudyState, planId: string | null | undefined, action: StudyPlanMutationAction, now = new Date()): StudyPlan {
  let plan = state.plans.find(row => row.id === planId);
  if (action.type === 'add' || action.type === 'duplicate') {
    let task: GeneratedTask & { practice?: string };
    if (action.type === 'duplicate') {
      if (!plan) throw new Error('Task not found.');
      const cloned = structuredClone(plan);
      // Retain the chosen material but discard all attempt/completion state.
      for (const key of ['id', 'startedAt', 'completedAt', 'linkedSessionId', 'completedPromptKeys', 'previousStatus', 'stage', 'speakingGroups', 'manuallyEditedAt', 'onHold', 'heldAt', 'archivedAt', 'unarchivedAt', 'skippedAt', 'skipReason', 'originalDateKey', 'rescheduledAt']) {
        delete (cloned as Record<string, unknown>)[key];
      }
      if (cloned.kind === 'writing-mock') cloned.stage = 'task1';
      if (cloned.kind === 'speaking-mock') {
        cloned.stage = 'p1';
        cloned.target = { type: 'question', skill: 'speaking', questionId: null, part: '1', mode: 'timed' };
        cloned.questionId = null;
      }
      if (cloned.kind === 'writing-mock') {
        cloned.target = { type: 'question', skill: 'writing', questionId: null, mode: 'timed' };
        cloned.questionId = null;
      }
      task = cloned;
    } else {
      const skill = (action.skill || 'writing') as StudySkill;
      task = {
        ...manualStudyTask(state, { ...action, skill }),
        practice: action.practice || action.kind || (skill === 'vocabulary' ? 'learning-batch' : 'recommended'),
      };
    }
    const key = action.dateKey || plan?.dateKey || '';
    requireDayCapacity(state, key, task.estimatedMinutes, null, action.allowOverBudget);
    let id = `manual-${new Date(now).getTime()}`;
    let index = 1;
    while (state.plans.some(row => row.id === id)) id = `manual-${new Date(now).getTime()}-${index++}`;
    plan = {
      ...task,
      id,
      dateKey: key,
      order: Math.max(-1, ...state.plans.filter(row => row.dateKey === key).map(row => Number(row.order) || 0)) + 1,
      status: 'pending',
      startedAt: null,
      completedAt: null,
      linkedSessionId: null,
      schemaVersion: 2,
      generationKey: planningSettingsKey(state.settings),
      origin: 'manual',
    };
    state.plans.push(plan);
  } else {
    if (!plan) throw new Error('Task not found.');
    if (action.type === 'hold') {
      if (!['pending', 'in_progress'].includes(plan.status)) throw new Error('Only unfinished tasks can be held.');
      plan.onHold = true;
      plan.heldAt = new Date(now).toISOString();
      if (state.activePlanId === plan.id) state.activePlanId = null;
    } else if (action.type === 'resume') {
      if (!plan.onHold) return plan;
      if (plan.dateKey >= dateKey(now)) requireDayCapacity(state, plan.dateKey, plan.estimatedMinutes, plan.id, action.allowOverBudget);
      delete plan.onHold;
    } else if (action.type === 'archive') {
      if (!['completed', 'skipped'].includes(plan.status)) throw new Error('Only history can be archived.');
      plan.archivedAt = new Date(now).toISOString();
    } else if (action.type === 'unarchive') {
      delete plan.archivedAt;
      plan.unarchivedAt = new Date(now).toISOString();
    } else if (action.type === 'skip' && plan.status !== 'completed') {
      plan.previousStatus = plan.status;
      plan.status = 'skipped';
      plan.skipReason = 'user-skipped';
      plan.skippedAt = new Date(now).toISOString();
      if (state.activePlanId === plan.id) state.activePlanId = null;
    } else if (action.type === 'restore' && plan.status === 'skipped') {
      const restoreDate = action.dateKey || plan.dateKey;
      if (restoreDate >= dateKey(now) && /^\d{4}-\d{2}-\d{2}$/.test(restoreDate)) {
        reclaimAutomaticSlots(state, restoreDate, Number(plan.estimatedMinutes || 0), new Set([plan.id]), new Map(), studyPlanTitle(plan), action.allowOverBudget);
      }
      requireDayCapacity(state, restoreDate, plan.estimatedMinutes, plan.id, action.allowOverBudget);
      if (restoreDate !== plan.dateKey) {
        plan.originalDateKey = plan.originalDateKey || plan.dateKey;
        plan.dateKey = restoreDate;
        plan.rescheduledAt = new Date(now).toISOString();
      }
      delete plan.archivedAt;
      delete plan.onHold;
      delete plan.waitingReason;
      if (plan.skipReason === 'no-longer-due' && !plan.startedAt && plan.target?.type === 'vocabulary' && plan.target.mode === 'due-review' && !plan.target.cards?.length) {
        plan.target.binding = 'dynamic';
      }
      plan.status = plan.previousStatus === 'in_progress' ? 'in_progress' : 'pending';
      delete plan.skipReason;
      delete plan.skippedAt;
      plan.restoredAt = new Date(now).toISOString();
    } else if (action.type === 'reschedule') {
      if (!['pending', 'in_progress'].includes(plan.status)) throw new Error('Only unfinished tasks can be rescheduled.');
      const nextDate = action.dateKey || '';
      requireDayCapacity(state, nextDate, plan.estimatedMinutes, plan.id, action.allowOverBudget);
      plan.originalDateKey = plan.originalDateKey || plan.dateKey;
      plan.dateKey = nextDate;
      plan.rescheduledAt = new Date(now).toISOString();
      delete plan.onHold;
      delete plan.waitingReason;
    } else if (action.type === 'resize' || action.type === 'replace') {
      if (plan.status !== 'pending' || plan.startedAt) throw new Error('Only unstarted tasks can be edited.');
      if (action.type === 'resize') {
        const minutes = Number(action.estimatedMinutes);
        validatePlanDuration(plan, minutes);
        if (frozenVocabularyPlan(plan) && plan.target?.type === 'vocabulary' && minutes < (plan.target.cards?.length || plan.target.entryIds?.length || 0)) {
          throw new Error('The exact frozen prompts need at least one minute each.');
        }
        requireDayCapacity(state, plan.dateKey, minutes, plan.id, action.allowOverBudget);
        plan.estimatedMinutes = minutes;
        if (plan.target?.type === 'vocabulary' && plan.target.mode === 'due-review' && !frozenVocabularyPlan(plan)) {
          if (plan.target.reviewType && minutes > 100) throw new Error('Schedule at most 100 questions in one review.');
          const resized = vocabularyReviewTask(isAssessedReviewMode(plan.target.assessmentMode) ? plan.target.assessmentMode : 'definition', minutes);
          plan.target = { ...plan.target, batchSize: minutes };
          plan.quantity = minutes;
          plan.description = resized.description;
        }
        if (plan.target?.type === 'section') delete (plan.target as { questionIds?: string[] }).questionIds;
      } else {
        const skill = (action.skill || plan.skill) as StudySkill;
        const minutes = action.estimatedMinutes ?? (action.kind === 'writing-mock' ? 60 : action.kind === 'speaking-mock' ? 15 : plan.estimatedMinutes || studyBudget(state.settings, plan.dateKey).skill);
        const task = {
          ...manualStudyTask(state, { ...action, skill, estimatedMinutes: minutes }),
          practice: action.practice || action.kind || (skill === 'vocabulary' ? 'learning-batch' : 'recommended'),
        };
        requireDayCapacity(state, plan.dateKey, task.estimatedMinutes, plan.id, action.allowOverBudget);
        clearPlanBinding(plan);
        Object.assign(plan, task);
      }
    } else if (action.type === 'reorder') {
      const rows = state.plans
        .filter(row => row.dateKey === plan!.dateKey && ['pending', 'in_progress'].includes(row.status) && !row.onHold && !row.archivedAt)
        .sort(compareStudyPlans);
      const index = rows.indexOf(plan);
      const next = index + (action.direction === 'up' ? -1 : 1);
      if (index < 0 || next < 0 || next >= rows.length) return plan;
      const previous = rows.slice();
      const existingOrders = rows.map(row => Number(row.order) || 0);
      const ordersAreUnique = new Set(existingOrders).size === rows.length;
      [rows[index], rows[next]] = [rows[next], rows[index]];
      rows.forEach((row, rowIndex) => {
        const order = ordersAreUnique ? existingOrders[rowIndex] : rowIndex;
        if (row === previous[rowIndex] && (Number(row.order) || 0) === order) return;
        row.order = order;
        row.manuallyEditedAt = new Date(now).toISOString();
      });
    } else {
      throw new Error('This task cannot be changed.');
    }
  }
  if (action.type === 'add' || action.type === 'duplicate') plan.origin = 'manual';
  plan.manuallyEditedAt = new Date(now).toISOString();
  return plan;
}
