import type { StudyPlan } from '../domain/plans';
import type { StudySettings, StudyState } from '../domain/state';
import { dateKey } from '../domain/utils';
import { planningEvidenceView } from '../domain/planningEvidence';
import { calendarDays, compareStudyPlans, planningSettingsKey, selectedStudySkills, studyBudget } from './planCatalog';
import {
  dayMinutes,
  ensureUnifiedPlans,
  reclaimAutomaticSlots,
  refreshEvidenceTargets,
  suggestedReviewId,
  startedPlan,
} from './planScheduleEngine';
import { mutateStudyPlan } from './planMutations';
import { studyPlanTitle } from './planTargets';
import type { BoundPlanningEvidence } from './planningCompletion';

export type BacklogAction = {
  type: string;
  ids?: string[];
  includeStarted?: boolean;
  dateKey?: string;
  allowOverBudget?: boolean;
  allowOverBudgetDates?: string[] | Record<string, boolean>;
};

export type ScheduleChange = {
  id: string;
  title: string;
  previousTitle?: string;
  selected: boolean;
  changeType: 'added' | 'removed' | 'unchanged' | 'updated';
  from: string;
  to: string;
  fromMinutes: number;
  toMinutes: number;
  status: StudyPlan['status'];
  previousStatus?: StudyPlan['status'];
  onHold?: boolean;
  archived: boolean;
  reason?: string;
  requirementsChanged: boolean;
  waiting: boolean;
  skipReason?: StudyPlan['skipReason'];
};

export type BacklogPreview = {
  snapshot: string;
  createdAt: string;
  action: BacklogAction | { type: 'review'; id: string };
  plans: StudyPlan[];
  activePlanId: string | null;
  changes: ScheduleChange[];
  overBudget?: { dateKey: string; minutes: number }[];
};

/** A snapshot guard makes the reviewed transaction exact, including concurrent edits and midnight. */
function backlogSnapshot(state: { plans: StudyPlan[]; activePlanId: string | null; settings: StudySettings }, now: Date): string {
  return JSON.stringify([dateKey(now), state.plans, state.activePlanId, planningSettingsKey(state.settings)]);
}

const BUDGET_SHORTAGE = /exceeds the daily budget by (\d+) minutes/i;

const BACKLOG_REASONS: Record<string, string> = {
  reschedule: 'Moved by you.',
  hold: 'Held by you. It stays out of automatic planning until you return it.',
  skip: 'Skipped by you. You can restore it from History.',
  archive: 'Archived by you.',
  unarchive: 'Unarchived by you.',
};

export function previewBacklogChange(state: StudyState, action: BacklogAction, now = new Date(), evidence?: BoundPlanningEvidence): BacklogPreview {
  if (!['replan', 'skip', 'hold', 'resume', 'reschedule', 'archive', 'unarchive'].includes(action.type)) {
    throw new Error('Choose a supported task action.');
  }
  const draft: StudyState = { ...state, plans: structuredClone(state.plans || []) };
  const today = dateKey(now);
  const ids = new Set(action.ids || []);
  const history = ['archive', 'unarchive'].includes(action.type);
  const selected = draft.plans.filter(
    plan => ids.has(plan.id) && (history ? ['completed', 'skipped'].includes(plan.status) : ['pending', 'in_progress'].includes(plan.status) && (action.includeStarted || !startedPlan(plan))),
  );
  if (!selected.length) throw new Error('Select at least one eligible waiting task.');
  const selectedIds = new Set(selected.map(plan => plan.id));
  const reasons = new Map<string, string>();
  const overBudget = new Map<string, number>();
  const placed = new Set<string>();
  const allowedDates = Array.isArray(action.allowOverBudgetDates)
    ? new Set(action.allowOverBudgetDates)
    : action.allowOverBudgetDates && typeof action.allowOverBudgetDates === 'object'
      ? new Set(Object.entries(action.allowOverBudgetDates).filter(([, allowed]) => Boolean(allowed)).map(([key]) => key))
      : null;
  const isDateAllowed = (key?: string | null) => Boolean(action.allowOverBudget || (key && allowedDates?.has(key)));
  if (action.type === 'replan') {
    ensureUnifiedPlans(draft, undefined, now, selectedIds, undefined, evidence);
  } else {
    for (const plan of selected) {
      const placing = action.type === 'reschedule' ? (action.dateKey || null) : action.type === 'resume' && plan.dateKey >= today ? plan.dateKey : null;
      const dateAllowed = isDateAllowed(placing);
      if (placing && /^\d{4}-\d{2}-\d{2}$/.test(placing) && (action.type === 'reschedule' || plan.onHold)) {
        reclaimAutomaticSlots(draft, placing, Number(plan.estimatedMinutes || 0), new Set([plan.id]), reasons, studyPlanTitle(plan), dateAllowed, selectedIds);
      }
      const live = draft.plans.find(row => row.id === plan.id) || plan;
      try {
        mutateStudyPlan(
          draft,
          plan.id,
          action.type === 'reschedule'
            ? { type: 'reschedule', dateKey: action.dateKey, allowOverBudget: dateAllowed }
            : { type: action.type, allowOverBudget: dateAllowed },
          now,
        );
        if (action.type === 'skip') live.skipReason = 'bulk-skip';
        if (placing) placed.add(placing);
        if (action.type === 'resume') reasons.set(plan.id, live.dateKey >= today ? 'Returned to your schedule.' : 'Returned to Waiting.');
        else if (BACKLOG_REASONS[action.type]) reasons.set(plan.id, BACKLOG_REASONS[action.type]);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'This change is unavailable.';
        const shortage = BUDGET_SHORTAGE.exec(message);
        if (!['reschedule', 'resume'].includes(action.type) || (action.type === 'resume' && !shortage)) throw cause;
        live.waitingReason = message;
        if (shortage) {
          const key = action.type === 'reschedule' ? (action.dateKey || live.dateKey) : live.dateKey;
          overBudget.set(key, Math.max(overBudget.get(key) || 0, Number(shortage[1])));
        }
      }
    }
  }
  // Keep offering the consent control after it is ticked, with the extra time that will be kept.
  if (action.allowOverBudget || allowedDates?.size) {
    for (const key of placed) {
      if (!isDateAllowed(key)) continue;
      const over = dayMinutes(draft.plans, key, new Set()) - studyBudget(draft.settings, key).daily;
      if (over > 0) overBudget.set(key, Math.max(overBudget.get(key) || 0, over));
    }
  }
  return {
    snapshot: backlogSnapshot(state, now),
    createdAt: now.toISOString(),
    action,
    plans: draft.plans,
    activePlanId: draft.activePlanId,
    changes: describeScheduleChanges(state.plans, draft.plans, selectedIds, today, reasons),
    overBudget: [...overBudget].map(([key, minutes]) => ({ dateKey: key, minutes })),
  };
}

export function describeScheduleChanges(
  beforePlans: readonly StudyPlan[],
  afterPlans: readonly StudyPlan[],
  selectedIds: ReadonlySet<string> = new Set(),
  today = dateKey(new Date()),
  reasons: ReadonlyMap<string, string> = new Map(),
): ScheduleChange[] {
  const beforeById = new Map(beforePlans.map(plan => [plan.id, plan]));
  const afterById = new Map(afterPlans.map(plan => [plan.id, plan]));
  // Selection controls the requested action. Preview scope includes every
  // resulting schedule edit, including regenerated automatic slots.
  const changedIds = [...new Set([...selectedIds, ...beforeById.keys(), ...afterById.keys()])].filter(
    id => selectedIds.has(id) || JSON.stringify(beforeById.get(id)) !== JSON.stringify(afterById.get(id)),
  );
  return changedIds.map(id => {
    const before = beforeById.get(id);
    const after = afterById.get(id);
    const plan = (after || before)!;
    const waitingReason = typeof plan.waitingReason === 'string' ? plan.waitingReason : undefined;
    return {
      id,
      title: studyPlanTitle(plan),
      previousTitle: before ? studyPlanTitle(before) : undefined,
      selected: selectedIds.has(id),
      changeType: !before ? 'added' : !after ? 'removed' : JSON.stringify(before) === JSON.stringify(after) ? 'unchanged' : 'updated',
      from: before?.dateKey || '',
      to: after?.dateKey || '',
      fromMinutes: before?.estimatedMinutes || 0,
      toMinutes: after?.estimatedMinutes || 0,
      status: plan.status,
      previousStatus: before?.status,
      onHold: plan.onHold,
      archived: Boolean(plan.archivedAt),
      reason: waitingReason || reasons.get(id),
      requirementsChanged: Boolean(before && after && JSON.stringify([before.target, before.completion]) !== JSON.stringify([after.target, after.completion])),
      waiting: Boolean(after && after.dateKey < today && !['skipped', 'completed'].includes(after.status)),
      skipReason: after?.skipReason,
    };
  });
}

export function previewScheduleReview(state: StudyState, now = new Date()): BacklogPreview | null {
  const view = planningEvidenceView(state);
  const keys = calendarDays(now);
  const skills = selectedStudySkills(state.settings);
  const previous = new Map(state.plans.map(plan => [plan.id, plan]));
  const id = suggestedReviewId(view, keys, skills, now, previous);
  if (!id) return null;
  const draft = { ...view, plans: structuredClone(state.plans) };
  refreshEvidenceTargets(draft, keys, skills, now, previous, id);
  draft.plans.sort(compareStudyPlans);
  const reasons = new Map<string, string>([[id, 'Replaced by a due review so your mistakes are fixed first.']]);
  const known = new Set(state.plans.map(plan => plan.id));
  for (const plan of draft.plans) {
    if (!known.has(plan.id)) reasons.set(plan.id, 'The remaining time stays as practice.');
  }
  const changes = describeScheduleChanges(state.plans, draft.plans, new Set([id]), keys[0], reasons);
  return {
    snapshot: backlogSnapshot(state, now),
    createdAt: now.toISOString(),
    action: { type: 'review', id },
    plans: draft.plans,
    activePlanId: state.activePlanId,
    changes,
  };
}

export function applyBacklogPreview(state: StudyState, preview: BacklogPreview, now = new Date(), evidence?: BoundPlanningEvidence): void {
  if (backlogSnapshot(state, now) !== preview.snapshot) {
    throw Object.assign(new Error('Your schedule changed. Preview the backlog again before saving.'), { code: 'PLANNING_CONFLICT' });
  }
  if (preview.action.type === 'replan' && evidence) {
    // The plan stamp may still match if another device saved only a session.
    // Compare at the original preview time so unchanged tasks keep their timestamps.
    const current = previewBacklogChange(state, preview.action, new Date(preview.createdAt), evidence);
    if (current.activePlanId !== preview.activePlanId || JSON.stringify(current.plans) !== JSON.stringify(preview.plans)) {
      throw Object.assign(new Error('Saved practice changed. Refresh the preview before saving.'), { code: 'PLANNING_CONFLICT' });
    }
  }
  if (preview.action.type === 'review') {
    const current = previewScheduleReview(state, now);
    if (!current || JSON.stringify(current.changes) !== JSON.stringify(preview.changes)) {
      throw new Error('The review changed. Open the current suggestion and try again.');
    }
    preview = current;
  }
  state.plans = structuredClone(preview.plans);
  state.activePlanId = preview.activePlanId;
}
