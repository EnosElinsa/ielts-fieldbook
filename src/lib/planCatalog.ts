import type { StudySkill } from '../domain/plans';
import type { StudySettings } from '../domain/state';
import { dateKey } from '../domain/utils';
import { dayBudget, normalizePlanning, type PlanningSkill } from '../domain/planningPreferences';
import { speakingKinds } from './format';

export type PlanTemplate = {
  kind: string;
  title: string;
  description: string;
  deskMode: string;
  driver?: string | null;
  questionId?: string | null;
  targetErrorIds?: string[];
};

export type PlanPickSignals = {
  examSoon?: boolean;
  dueErr?: number;
  dueLex?: number;
  unassessed?: number;
  recommendation?: PlanTemplate | null;
  rewrite?: PlanTemplate | null;
};

export type PlanShapeLike = {
  id?: string;
  dateKey?: string;
  order?: unknown;
  skill?: StudySkill;
  kind?: string;
  title?: string;
  description?: string;
  deskMode?: string;
  estimatedMinutes?: number | string | null;
  status?: string;
  onHold?: boolean;
  archivedAt?: string;
  target?: {
    type?: string;
    mode?: string;
    binding?: string;
    reviewType?: string;
    reviewAvailableAt?: string;
  } | null;
};

export const planTemplates: Record<'balanced' | 'task1' | 'task2', PlanTemplate[]> = {
  balanced: [
    { kind: '1', title: 'Task 1 · Read the chart', description: 'Check the figures, then write only the introduction and overview.', deskMode: 'overview' },
    { kind: '2', title: 'Task 2 · Plan', description: 'Question, position, and two main points.', deskMode: 'outline' },
    { kind: '1', title: 'Task 1 · Compare', description: 'Write one body paragraph with at least two real comparisons.', deskMode: 'compare' },
    { kind: 'review', title: 'Review · Mistakes', description: 'Go back over mistakes you have not fixed.', deskMode: 'full' },
    { kind: '2', title: 'Task 2 · Body', description: 'Write one full body paragraph and add an example.', deskMode: 'body' },
    { kind: '1', title: 'Timed writing', description: 'Write to the clock, then check your own work.', deskMode: 'timed' },
  ],
  task1: [
    { kind: '1', title: 'Task 1 · Read the chart', description: 'Check the figures and write the overview.', deskMode: 'overview' },
    { kind: '1', title: 'Task 1 · Compare', description: 'Group the trends and write a body paragraph.', deskMode: 'compare' },
    { kind: 'review', title: 'Review · Mistakes', description: 'Go back over mistakes you have not fixed.', deskMode: 'full' },
    { kind: '1', title: 'Task 1 · Timed', description: '20 minutes for a full Task 1.', deskMode: 'timed' },
    { kind: '2', title: 'Task 2 · Plan', description: 'Read the question and write two points.', deskMode: 'outline' },
    { kind: 'review', title: 'Weekly review', description: 'Look through this week’s essays and feedback.', deskMode: 'full' },
  ],
  task2: [
    { kind: '2', title: 'Task 2 · Plan', description: 'Break down the question and decide your position.', deskMode: 'outline' },
    { kind: '2', title: 'Task 2 · Body', description: 'Write one full body paragraph.', deskMode: 'body' },
    { kind: 'review', title: 'Review · Mistakes', description: 'Go back over mistakes you have not fixed.', deskMode: 'full' },
    { kind: '1', title: 'Task 1 · Overview', description: 'Write only the introduction and overview.', deskMode: 'overview' },
    { kind: '2', title: 'Task 2 · Timed', description: '40 minutes for a full Task 2.', deskMode: 'timed' },
    { kind: 'review', title: 'Weekly review', description: 'Look through this week’s essays and feedback.', deskMode: 'full' },
  ],
};

export const speakingPlanTemplates: Record<'balanced' | 'part1' | 'part2' | 'part3', PlanTemplate[]> = {
  balanced: [
    { kind: 'speaking-p1', title: 'Part 1 · Short answers', description: 'About 20–30 seconds each.', deskMode: 'full' },
    { kind: 'speaking-p2', title: 'Part 2 · Long turn', description: 'One minute of notes, then two minutes of speaking.', deskMode: 'full' },
    { kind: 'stories', title: 'A story', description: 'Write down something that actually happened to you.', deskMode: 'full' },
    { kind: 'speaking-p3', title: 'Part 3 · Follow-up', description: 'About a minute each.', deskMode: 'full' },
    { kind: 'review', title: 'Review · Last attempt', description: 'Look at attempts that have not been marked.', deskMode: 'full' },
    { kind: 'speaking-p2', title: 'Part 2 · Again', description: 'This time, no notes.', deskMode: 'speak-blind' },
  ],
  part1: [
    { kind: 'speaking-p1', title: 'Part 1 · Short answers', description: 'Answer a run of short questions.', deskMode: 'full' },
    { kind: 'speaking-p1', title: 'Part 1 · Timed', description: '20–30 seconds each.', deskMode: 'timed' },
    { kind: 'review', title: 'Review · Last attempt', description: 'Look at attempts that have not been marked.', deskMode: 'full' },
    { kind: 'speaking-p2', title: 'Part 2 · Long turn', description: 'One minute of notes, then two minutes of speaking.', deskMode: 'full' },
    { kind: 'stories', title: 'A story', description: 'Add another story you can reuse.', deskMode: 'full' },
    { kind: 'speaking-p3', title: 'Part 3 · Follow-up', description: 'Take the same topic a step further.', deskMode: 'full' },
  ],
  part2: [
    { kind: 'speaking-p2', title: 'Part 2 · Long turn', description: 'One minute of notes, then two minutes of speaking.', deskMode: 'full' },
    { kind: 'stories', title: 'A story', description: 'Write down something that actually happened to you.', deskMode: 'full' },
    { kind: 'speaking-p2', title: 'Part 2 · Again', description: 'A different long-turn topic.', deskMode: 'full' },
    { kind: 'speaking-p3', title: 'Part 3 · Follow-up', description: 'Take the same topic a step further.', deskMode: 'full' },
    { kind: 'review', title: 'Review · Last attempt', description: 'Look at attempts that have not been marked.', deskMode: 'full' },
    { kind: 'speaking-p1', title: 'Part 1 · Warm-up', description: 'A short run of questions to find the pace.', deskMode: 'full' },
  ],
  part3: [
    { kind: 'speaking-p3', title: 'Part 3 · Follow-up', description: 'About a minute each.', deskMode: 'full' },
    { kind: 'speaking-p3', title: 'Part 3 · Timed', description: 'Use the exam timing.', deskMode: 'timed' },
    { kind: 'speaking-p2', title: 'Part 2 · Long turn', description: 'One minute of notes, then two minutes of speaking.', deskMode: 'full' },
    { kind: 'stories', title: 'A story', description: 'Write down something that actually happened to you.', deskMode: 'full' },
    { kind: 'review', title: 'Review · Last attempt', description: 'Look at attempts that have not been marked.', deskMode: 'full' },
    { kind: 'speaking-p1', title: 'Part 1 · Short answers', description: 'About 20–30 seconds each.', deskMode: 'full' },
  ],
};

export const mixedPlanTemplates: PlanTemplate[] = [
  { kind: '1', title: 'Task 1 · Read the chart', description: 'Check the figures, then write only the introduction and overview.', deskMode: 'overview' },
  { kind: 'speaking-p1', title: 'Part 1 · Short answers', description: 'About 20–30 seconds each.', deskMode: 'full' },
  { kind: 'reading-practice', title: 'Reading · Find the evidence', description: 'Locate the answer, identify the paraphrase, and prove your choice.', deskMode: 'full' },
  { kind: 'listening-practice', title: 'Listening · Predict and follow', description: 'Predict the answer form, follow the recording, then check your mistakes.', deskMode: 'full' },
  { kind: '2', title: 'Task 2 · Plan', description: 'Question, position, and two main points.', deskMode: 'outline' },
  { kind: 'speaking-p2', title: 'Part 2 · Long turn', description: 'One minute of notes, then two minutes of speaking.', deskMode: 'full' },
  { kind: 'review', title: 'Review · Mistakes', description: 'Due vocabulary, or attempts still waiting for a score.', deskMode: 'full' },
  { kind: 'stories', title: 'A story', description: 'Write down something that actually happened to you.', deskMode: 'full' },
];

function skillFromKind(kind: string, mix?: string): 'reading' | 'listening' | 'writing' | 'speaking' {
  if (String(kind).startsWith('reading')) return 'reading';
  if (String(kind).startsWith('listening')) return 'listening';
  if (kind === '1' || kind === '2' || kind === 'writing-mock') return 'writing';
  if (String(kind).startsWith('speaking') || kind === 'stories') return 'speaking';
  return mix === 'speaking' ? 'speaking' : 'writing';
}

function reviewMistakesTemplate(count: number): PlanTemplate {
  return {
    kind: 'review',
    title: 'Review · Mistakes',
    description: count === 1 ? 'Review 1 mistake that is due.' : `Review ${count} mistakes that are due.`,
    deskMode: 'full',
  };
}

function reviewUnresolvedTemplate(count: number): PlanTemplate {
  return {
    kind: 'review',
    title: 'Review · Mistakes',
    description: count === 1 ? 'Review 1 mistake you have not fixed.' : `Review ${count} mistakes you have not fixed.`,
    deskMode: 'full',
  };
}

function vocabularyDueTemplate(count: number): PlanTemplate {
  return {
    kind: 'vocabulary',
    title: 'Vocabulary due',
    description: count === 1 ? '1 entry to review today.' : `${count} entries to review today.`,
    deskMode: 'full',
  };
}

function reviewWaitingTemplate(count: number): PlanTemplate {
  return {
    kind: 'review',
    title: 'Review · Waiting scores',
    description: count === 1 ? '1 attempt still waiting for a score.' : `${count} attempts still waiting for a score.`,
    deskMode: 'full',
  };
}

function examReviewTemplate(): PlanTemplate {
  return {
    kind: 'review',
    title: 'Review · Mistakes',
    description: 'Go back over mistakes you have not fixed.',
    deskMode: 'full',
  };
}

export function promoteToTimed(template: Partial<PlanTemplate>): PlanTemplate;
export function promoteToTimed(template: null | undefined): null | undefined;
export function promoteToTimed(template: Partial<PlanTemplate> | null | undefined): PlanTemplate | null | undefined {
  if (!template) return template;
  const kind = template.kind || '';
  if (kind === '1') {
    return {
      kind: '1',
      title: 'Task 1 · Timed',
      description: '20 minutes for a full Task 1.',
      deskMode: 'timed',
      driver: template.driver || null,
      questionId: template.questionId || null,
    };
  }
  if (kind === '2') {
    return {
      kind: '2',
      title: 'Task 2 · Timed',
      description: '40 minutes for a full Task 2.',
      deskMode: 'timed',
      driver: template.driver || null,
      questionId: template.questionId || null,
    };
  }
  if (String(kind).startsWith('speaking')) {
    return Object.assign({}, template, {
      kind,
      deskMode: 'timed',
      title: /Timed|限时/i.test(template.title || '') ? (template.title || '') : String(template.title || 'Speaking').replace(/\s·\s.*$/, '') + ' · Timed',
      description: template.description || 'Use the exam timing.',
    });
  }
  return {
    kind,
    title: template.title || '',
    description: template.description || '',
    deskMode: template.deskMode || 'full',
    ...(template.driver !== undefined ? { driver: template.driver } : {}),
    ...(template.questionId !== undefined ? { questionId: template.questionId } : {}),
    ...(template.targetErrorIds !== undefined ? { targetErrorIds: template.targetErrorIds } : {}),
  };
}

/**
 * Choose today's plan template from rotation, daily minutes, and exam pressure.
 * Sequence 0 still prefers due errors, due vocabulary, and unscored attempts.
 */
export function pickTemplate({
  settings,
  sequence,
  signals,
  templates,
}: {
  settings?: Partial<StudySettings>;
  sequence: number;
  signals?: PlanPickSignals;
  templates?: readonly PlanTemplate[];
}): PlanTemplate {
  const opts = signals || {};
  const list = templates && templates.length ? templates : mixedPlanTemplates;
  const base = list[sequence % list.length];
  const examSoon = Boolean(opts.examSoon);
  const dueErr = Number(opts.dueErr) || 0;
  const dueLex = Number(opts.dueLex) || 0;
  const unassessed = Number(opts.unassessed) || 0;
  const longSession = Number(settings && settings.dailyMinutes) >= 60;

  if (sequence === 0) {
    if (opts.recommendation) return opts.recommendation;
    if (examSoon && (dueErr || dueLex)) {
      return dueErr ? reviewMistakesTemplate(dueErr) : vocabularyDueTemplate(dueLex);
    }
    if (dueErr) return reviewUnresolvedTemplate(dueErr);
    if (dueLex) return vocabularyDueTemplate(dueLex);
    if (unassessed) return reviewWaitingTemplate(unassessed);
  }

  if (opts.rewrite && (sequence === 2 || sequence === 3)) return opts.rewrite;

  let template: PlanTemplate = base;

  if (examSoon) {
    if (sequence % 2 === 1) return examReviewTemplate();
    const timed = promoteToTimed(base);
    if (timed && timed.deskMode === 'timed') template = timed;
    else {
      const skill = skillFromKind(base.kind, settings && settings.skillMix);
      template = promoteToTimed(
        skill === 'speaking'
          ? { kind: 'speaking-p2', title: 'Part 2 · Timed', description: 'Use the exam timing.' }
          : settings && settings.focus === 'task2'
            ? { kind: '2' }
            : { kind: '1' },
      );
    }
  }

  if (longSession) template = promoteToTimed(template);
  return template;
}

export function inferredDeskMode(plan: Pick<PlanShapeLike, 'deskMode' | 'kind' | 'title' | 'description'> | null | undefined): string {
  if (plan && plan.deskMode) return plan.deskMode;
  const blob = `${(plan && plan.title) || ''}${(plan && plan.description) || ''}`;
  if (plan && plan.kind === 'speaking-p2' && /不看提纲|no notes/i.test(blob)) return 'speak-blind';
  if (/读图|Read the chart|Overview/i.test(blob)) return 'overview';
  if (/提纲|审题|\bPlan\b/i.test(blob)) return 'outline';
  if (/比较|Compare/i.test(blob)) return 'compare';
  if (/主体段|\bBody\b/i.test(blob)) return 'body';
  if (/限时|Timed/i.test(blob)) return 'timed';
  return 'full';
}

export function planMatchesSkill(plan: Pick<PlanShapeLike, 'kind'> | null | undefined, activeSkill: string): boolean {
  if (!plan) return false;
  if (String(plan.kind).startsWith('reading')) return activeSkill === 'reading';
  if (String(plan.kind).startsWith('listening')) return activeSkill === 'listening';
  if (activeSkill === 'reading' || activeSkill === 'listening') return false;
  if (plan.kind === 'review' || plan.kind === 'vocabulary') return true;
  if (plan.kind === 'writing-mock') return activeSkill === 'writing';
  if (plan.kind === 'speaking-mock') return activeSkill === 'speaking';
  if (activeSkill === 'speaking') return speakingKinds().includes(plan.kind || '');
  return !speakingKinds().includes(plan.kind || '');
}

const PLAN_SKILLS: readonly StudySkill[] = ['writing', 'speaking', 'reading', 'listening', 'vocabulary'];

/** The skill a task belongs to; legacy tasks without `skill` take it from their kind. */
export function planSkill(plan: Pick<PlanShapeLike, 'skill' | 'kind'> | null | undefined): StudySkill {
  if (!plan) return 'writing';
  if (plan.skill) return plan.skill;
  if (plan.kind === 'vocabulary') return 'vocabulary';
  return PLAN_SKILLS.find(skill => planMatchesSkill(plan, skill)) || 'writing';
}

/** Per-task time label; a task without an estimate counts 0 minutes and says so. */
export function planMinutesLabel(plan: { estimatedMinutes?: number | string | null } | null | undefined): string {
  const minutes = Number(plan && plan.estimatedMinutes) || 0;
  return minutes > 0 ? `${minutes} min` : 'No time estimate';
}

export function studyBudget(settings: Partial<StudySettings> | undefined, key: string | undefined = undefined) {
  return dayBudget(settings || {}, key);
}

const PLANNING_SKILL_LIST: readonly PlanningSkill[] = ['writing', 'speaking', 'reading', 'listening'];

export function selectedStudySkills(settings: Partial<StudySettings> | undefined): PlanningSkill[] {
  const s = settings || {};
  if (Array.isArray(s.skills)) {
    const chosen = s.skills;
    return PLANNING_SKILL_LIST.filter(skill => chosen.includes(skill));
  }
  return s.skillMix && (PLANNING_SKILL_LIST as readonly string[]).includes(s.skillMix)
    ? [s.skillMix as PlanningSkill]
    : [...PLANNING_SKILL_LIST];
}

export function planningSettingsKey(settings: Partial<StudySettings> | undefined): string {
  const s = settings || {};
  return JSON.stringify([
    3,
    s.days,
    studyBudget(s).daily,
    normalizePlanning(s.planning, s.dailyMinutes),
    selectedStudySkills(s),
    s.focus,
    s.speakingFocus,
    s.vocabulary?.learningBatchSize || 10,
    s.vocabulary?.mode || 'dictation',
  ]);
}

export function calendarDays(now = new Date()): string[] {
  const cursor = new Date(now);
  cursor.setHours(0, 0, 0, 0);
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(cursor);
    day.setDate(day.getDate() + index);
    return dateKey(day);
  });
}

export function compareStudyPlans(a: Pick<PlanShapeLike, 'dateKey' | 'order' | 'id'>, b: Pick<PlanShapeLike, 'dateKey' | 'order' | 'id'>): number {
  return String(a.dateKey || '').localeCompare(String(b.dateKey || ''))
    || (Number(a.order) || 0) - (Number(b.order) || 0)
    || String(a.id || '').localeCompare(String(b.id || ''));
}

export function nextUnifiedPlan<T extends PlanShapeLike>(plans: readonly T[], now = new Date()): T | null {
  const sorted = plans.filter(plan => !plan.onHold && !plan.archivedAt).slice().sort(compareStudyPlans);
  return sorted.find(plan => plan.status === 'in_progress')
    || sorted.find(plan => plan.status === 'pending' && plan.dateKey === dateKey(now) && !upcomingReviewTime(plan, now))
    || null;
}

export function upcomingReviewTime(plan: Pick<PlanShapeLike, 'status' | 'target'>, now = new Date()): Date | undefined {
  const target = plan.target;
  const at = Date.parse(target?.reviewAvailableAt ?? '');
  if (plan.status === 'pending' && target?.type === 'vocabulary' && target.mode === 'due-review'
    && !target.reviewType && target.binding !== 'frozen' && at > now.getTime()) {
    return new Date(at);
  }
  return undefined;
}
