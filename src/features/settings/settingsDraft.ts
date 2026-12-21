import { normalizeVocabularyPreferences, type VocabularyPreferences } from '../../domain/vocabulary/preferences';
import { planningSettingsKey, selectedStudySkills, ensureUnifiedPlans, calendarDays, describeScheduleChanges } from '../../lib/planTemplates';
import { normalizePlanning, type PlanningPreferences } from '../../domain/planningPreferences';
import type { StudyPlan } from '../../domain/plans';
import { emptyState, type ExamTrack, type StudySettings, type StudyState } from '../../domain/state';
import { dateKey } from '../../domain/utils';

export function settingsDraft(settings: Partial<StudySettings> = {}) {
  return {
    examDate: settings.examDate || '',
    targetBand: String(settings.targetBand || ''),
    examTrack: (settings.examTrack === 'general-training' ? 'general-training' : 'academic') as ExamTrack,
    dailyMinutes: settings.dailyMinutes ?? 30,
    days: [...(settings.days || [1])],
    skills: selectedStudySkills(settings) as string[],
    focus: settings.focus || 'balanced',
    speakingFocus: settings.speakingFocus || 'balanced',
    vocabulary: normalizeVocabularyPreferences(settings.vocabulary),
    planning: normalizePlanning(settings.planning, settings.dailyMinutes),
  };
}
export type SettingsDraft = ReturnType<typeof settingsDraft>;
export const sameSetting = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export type SettingsPatch = Partial<Omit<StudySettings, 'vocabulary' | 'planning'>> & {
  vocabulary?: Partial<VocabularyPreferences>;
  planning?: Partial<PlanningPreferences>;
  skillMix?: string;
  [key: string]: unknown;
};

/** Retain only the user's changed fields when refreshing another device's settings. */
export function rebaseSettingsDraft<T>(previous: T, edited: T, latest: T): T {
  if (sameSetting(previous, edited)) return latest;
  if (
    previous
    && edited
    && latest
    && typeof previous === 'object'
    && typeof edited === 'object'
    && typeof latest === 'object'
    && !Array.isArray(previous)
    && !Array.isArray(edited)
    && !Array.isArray(latest)
  ) {
    const prevObj = previous as Record<string, unknown>;
    const editObj = edited as Record<string, unknown>;
    const latestObj = latest as Record<string, unknown>;
    return Object.fromEntries(
      [...new Set([...Object.keys(latestObj), ...Object.keys(editObj)])].map(key => [
        key,
        rebaseSettingsDraft(prevObj[key], editObj[key], latestObj[key]),
      ]),
    ) as T;
  }
  return edited;
}

export function settingsChanges(draft: SettingsDraft, baseline: SettingsDraft): SettingsPatch {
  const changes: SettingsPatch = Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => !sameSetting(value, baseline[key as keyof SettingsDraft])),
  );
  if (changes.vocabulary) {
    changes.vocabulary = Object.fromEntries(
      Object.entries(draft.vocabulary).filter(([key, value]) => !sameSetting(value, baseline.vocabulary[key as keyof typeof draft.vocabulary])),
    ) as Partial<VocabularyPreferences>;
  }
  if (changes.skills) changes.skillMix = draft.skills.length === 1 ? draft.skills[0] : 'mixed';
  return changes;
}

export function settingsPlanPreview(
  settings: Partial<StudySettings>,
  changes: SettingsPatch,
  plans: readonly StudyPlan[],
  today?: string,
  state?: Partial<StudyState>,
) {
  const next: Partial<StudySettings> = {
    ...settings,
    ...changes,
    vocabulary: { ...settings.vocabulary, ...changes.vocabulary } as StudySettings['vocabulary'],
    planning: changes.planning
      ? normalizePlanning(
          { ...settings.planning, ...changes.planning },
          typeof (changes.dailyMinutes ?? settings.dailyMinutes) === 'number'
            ? (changes.dailyMinutes ?? settings.dailyMinutes)
            : undefined,
        )
      : settings.planning,
  };
  const rebuild = planningSettingsKey(next) !== planningSettingsKey(settings);
  // Without an explicit date use the real clock, so the preview matches what saving will generate.
  const now = today ? new Date(`${today}T12:00:00`) : new Date();
  // The planner needs the complete previous schedule for rotation, reservations and carryover.
  // Only plans and activePlanId are mutated by generation. Learning data is a
  // read-only input; avoid copying every frozen answer/media snapshot here.
  const draftSettings: StudySettings = {
    ...emptyState().settings,
    ...next,
    vocabulary: normalizeVocabularyPreferences(next.vocabulary),
    planning: normalizePlanning(next.planning, typeof next.dailyMinutes === 'number' ? next.dailyMinutes : undefined),
  };
  const draft: StudyState = rebuild
    ? { ...emptyState(), ...state, settings: draftSettings, plans: structuredClone([...plans]) }
    : { ...emptyState(), ...state, settings: draftSettings, plans: [...plans] };
  const generated: StudyPlan[] = rebuild ? ensureUnifiedPlans(draft, undefined, now) : [];
  const nextPlans = new Map(draft.plans.map(plan => [plan.id, plan]));
  const affected = rebuild ? plans.filter(plan => !sameSetting(plan, nextPlans.get(plan.id))) : [];
  const days = calendarDays(now);
  // Each existing task that changes states where it goes, how long it is and why.
  const affectedIds = new Set<string>(affected.map(plan => plan.id));
  const reasons = new Map<string, string>(affected.map(plan => [plan.id, nextPlans.has(plan.id) ? 'Rebuilt for your new settings.' : 'Removed because your new settings no longer schedule it.']));
  const scheduleChanges = rebuild ? describeScheduleChanges(plans, draft.plans, affectedIds, dateKey(now), reasons).filter(change => affectedIds.has(change.id)) : [];
  const scheduled = generated.filter(plan => plan.status !== 'skipped' && !plan.onHold && !plan.archivedAt);
  const preservedLearning = scheduled.filter(plan => ['pending', 'in_progress'].includes(plan.status) && plan.target?.type === 'vocabulary' && plan.target.mode === 'learning-batch' && (plan.target.cards?.length || plan.target.entryIds?.length) && sameSetting(plan, plans.find(previous => previous.id === plan.id)));
  const totals = Object.fromEntries(['writing', 'speaking', 'reading', 'listening', 'vocabulary'].map(skill => [skill, scheduled.filter(plan => plan.skill === skill).reduce((sum, plan) => sum + Number(plan.estimatedMinutes || 0), 0)]));
  return { rebuild, affected, changes: scheduleChanges, generated, scheduled, preservedLearning, days, totals };
}
