import { buildLearningBatch } from '../domain/vocabulary/learningBatch';
import { vocabularyLearningSource } from '../domain/vocabulary/learningSource';
import { bindSpeakingPlan, type StudyPlan, type StudySkill } from '../domain/plans';
import type { ExamAttempt, ExamCatalog } from '../domain/exam/types';
import type { SpeakingPrompt } from '../domain/speaking';
import { VOCABULARY_PRACTICE_MODES, type VocabularyPracticeMode } from '../domain/vocabulary/preferences';
import type { ReviewQueueFilter, VocabularyEntry, VocabularyState } from '../domain/vocabulary/types';
import type { PlanningEvidence } from '../domain/planningEvidence';
import { planningEvidenceView } from '../domain/planningEvidence';
import { sectionQuestionCount, sectionQuestionsComplete } from '../domain/exam/integrity';
import { displayName } from './format';

export type BankQuestionRow = {
  id: string;
  type?: string | number;
  part?: string | number;
  name?: string;
  title?: string;
  topic?: string;
  incomplete?: boolean;
  [key: string]: unknown;
};

type Sources = {
  bank: (skill: 'writing' | 'speaking') => Promise<BankQuestionRow[]>;
  catalog: (skill: 'reading' | 'listening') => Promise<ExamCatalog>;
  section: (ids: string[]) => Promise<ExamCatalog>;
  vocabulary: (bookId: string, unitId: string) => Promise<unknown>;
};

export type BindableTarget = {
  type: string;
  skill?: string;
  questionId?: string | null;
  part?: string;
  mode?: string;
  prompts?: { promptKey: string; promptText: string; promptIndex: number; part: string }[];
  sectionId?: string | null;
  questionIds?: string[];
  questionScope?: string;
  attemptId?: string;
  sentenceId?: string;
  reviewMode?: string;
  errorIds?: string[];
  binding?: string;
  assessmentMode?: string;
  bookId?: string;
  unitId?: string;
  batchIndex?: number;
  batchSize?: number;
  selectionPolicy?: string;
  entryIds?: string[];
  allocation?: { batchSize: number; sourceRemaining: number; dailyRemaining?: number; minutesRemaining?: number };
  reviewType?: string;
  reviewFilter?: ReviewQueueFilter;
  reviewReason?: string;
  reviewAvailableAt?: string;
  questionOrder?: string;
  selectedMeanings?: { entryId: string; senseId: string }[];
  cards?: readonly { entryId: string; senseId: string }[];
};

export type BindablePlan = {
  id?: string;
  status?: string;
  kind?: string;
  skill?: StudySkill;
  title?: string;
  origin?: string;
  estimatedMinutes?: number;
  startedAt?: string | null;
  originalDateKey?: string;
  linkedSessionId?: string | null;
  questionId?: string | null;
  sectionId?: string | null;
  targetLabel?: string;
  quantity?: number;
  rotationIndex?: number;
  targetPrompt?: Partial<SpeakingPrompt> | null;
  speakingGroups?: StudyPlan['speakingGroups'];
  target?: BindableTarget | null;
};

type BindableState = {
  plans: BindablePlan[];
  examAttempts?: readonly (Omit<Partial<ExamAttempt>, 'status'> & { status?: string })[];
  planningEvidence?: PlanningEvidence[];
  vocabulary?: VocabularyEntry[];
  vocabularyStates?: VocabularyState[];
};

const isVocabularyPracticeMode = (mode: unknown): mode is VocabularyPracticeMode =>
  typeof mode === 'string' && VOCABULARY_PRACTICE_MODES.some(item => item.value === mode);

export function planTaskIdFromHash(hash: string): string {
  if (!hash.startsWith('#task-')) return '';
  const suffix = hash.slice(6);
  try { return decodeURIComponent(suffix); }
  catch { return suffix; }
}

export async function bindStudyPlanTargets(state: BindableState, sources: Sources, options: { planIds?: Set<string> } = {}) {
  // A planning summary is sufficient to protect an attempt's exact scope.
  // Never persist that projection into a full account collection.
  const attempts = planningEvidenceView(state).examAttempts || [];
  const linkedPlans = new Set(attempts.map(row => row.planId).filter(Boolean));
  const catalogs = new Map<string, ExamCatalog>();
  const banks = new Map<string, BankQuestionRow[]>();
  const reserved = new Set(state.plans.map(plan => plan.target?.type === 'section' ? plan.target.sectionId : null).filter((id): id is string => Boolean(id)));
  for (const plan of state.plans) {
    if (options.planIds && (!plan.id || !options.planIds.has(plan.id))) continue;
    if (plan.status !== 'pending' || !plan.target) continue;
    const target = plan.target;
    if (target.type === 'question' && (!target.questionId || !plan.targetLabel || (target.skill === 'speaking' && !target.prompts?.length))) {
      const skill: 'writing' | 'speaking' = target.skill === 'speaking' ? 'speaking' : 'writing';
      if (!banks.has(skill)) banks.set(skill, await sources.bank(skill));
      const bankRows = banks.get(skill)!;
      const mock = plan.kind === 'writing-mock' || plan.kind === 'speaking-mock';
      const part = mock ? '1' : target.part === '3' ? '2' : target.part;
      const kind = plan.kind === 'writing-mock' ? '1' : plan.kind;
      const candidates = bankRows.filter(row => skill === 'writing' ? String(row.type) === kind : String(row.part) === part && !row.incomplete).sort((a, b) => String(a.id).localeCompare(String(b.id)));
      const selected = target.questionId ? bankRows.find(row => String(row.id) === String(target.questionId)) : candidates[Number(plan.rotationIndex || 0) % candidates.length];
      if (!selected) throw new Error(`The ${skill} question bank is unavailable. Retry your plan.`);
      if (!candidates.some(row => String(row.id) === String(selected.id))) throw new Error('The selected question does not match this practice.');
      target.questionId = String(selected.id); plan.questionId = target.questionId;
      if (mock && skill === 'speaking') target.part = '1';
      if (skill === 'speaking') bindSpeakingPlan(plan as StudyPlan, selected, target.part || (plan.kind || '').slice(-1), plan.targetPrompt, bankRows);
      plan.targetLabel = String(selected.name || selected.title || selected.topic || `Question ${selected.id}`);
      plan.quantity = skill === 'speaking' ? (plan.target.type === 'question' ? plan.target.prompts?.length || 1 : 1) : 1;
    } else if (target.type === 'section' && !plan.startedAt && !plan.linkedSessionId && !linkedPlans.has(plan.id) && (!target.sectionId || !target.questionIds?.length || target.questionScope !== 'full-section')) {
      const skill: 'reading' | 'listening' = target.skill === 'listening' ? 'listening' : 'reading';
      if (!catalogs.has(skill)) catalogs.set(skill, await sources.catalog(skill));
      const catalog = catalogs.get(skill)!;
      const tried = new Set(attempts.filter(attempt => attempt.skill === skill && attempt.status === 'completed').flatMap(attempt => attempt.sectionIds || []));
      const candidates = catalog.sections.filter(section => section.skill === skill && section.status === 'ready').sort((a, b) => a.id.localeCompare(b.id));
      const fresh = candidates.filter(section => !tried.has(section.id) && !reserved.has(section.id));
      const choices = fresh.length ? fresh : candidates;
      const selected = target.sectionId ? candidates.find(row => row.id === target.sectionId) : choices[Number(plan.rotationIndex || 0) % choices.length];
      if (!selected) throw new Error(`The ${skill} question bank is unavailable. Retry your plan.`);
      const scoped = await sources.section([selected.id]);
      // A passage/part is one source task. Its duration never cuts its questions.
      const questions = scoped.questions.filter(question => question.sectionId === selected.id).sort((a, b) => a.number - b.number);
      if (!sectionQuestionsComplete(selected, questions)) throw new Error('The selected section is incomplete. Retry your plan.');
      target.sectionId = selected.id; target.questionIds = questions.map(question => question.id); target.questionScope = 'full-section'; plan.sectionId = selected.id;
      const paper = catalog.papers?.find(row => row.id === selected.paperId);
      plan.targetLabel = `${paper?.title || selected.title} / ${skill === 'reading' ? 'Passage' : 'Part'} ${selected.part}`;
      plan.quantity = sectionQuestionCount(selected, questions); reserved.add(selected.id);
    } else if (target.type === 'intensive' && target.sectionId && target.sentenceId) {
      const scoped = await sources.section([target.sectionId]);
      if (!scoped.sections.some(row => row.skill === 'listening' && row.id === target.sectionId && row.sentences?.some(sentence => sentence.id === target.sentenceId))) throw new Error('The selected listening sentence is unavailable.');
    } else if (target.type === 'vocabulary' && target.mode === 'learning-batch' && !target.cards?.length && target.bookId && target.unitId) {
      await sources.vocabulary(target.bookId, target.unitId);
      const automatic = plan.origin === 'automatic' && !plan.startedAt && !plan.originalDateKey && target.binding !== 'frozen';
      const source = vocabularyLearningSource(state, target.bookId, target.unitId);
      // A catalog may expose only a group count until its source is published.
      // Keep that future allocation prospective; exact starts still require resources.
      if (automatic && !source.complete && !source.entryIds.length) continue;
      if (automatic && target.selectionPolicy !== 'exact' && source.complete && (target.batchIndex || 0) * (target.batchSize || 10) >= source.count) {
        // Provisional metadata can shrink once resources arrive. Only untouched,
        // unbound automatic slots may disappear; exact/manual work stays explicit.
        state.plans = state.plans.filter(row => row !== plan);
        continue;
      }
      const plannedIds = target.selectionPolicy === 'exact' ? target.entryIds : undefined;
      const exactIds = plannedIds && automatic
        ? plannedIds.filter(entryId => source.entryIds.includes(entryId) && !state.plans.some(row => row !== plan && (row.status === 'pending' || row.status === 'in_progress') && row.target?.type === 'vocabulary' && row.target.binding !== 'dynamic' && (row.target.cards || []).some(ref => ref.entryId === entryId)))
        : plannedIds;
      if (automatic && exactIds && !exactIds.length) { state.plans = state.plans.filter(row => row !== plan); continue; }
      const exact = exactIds?.map(entryId => ({ entryId, senseId: source.entries.find(entry => entry.id === entryId)?.senses[0]?.id || '' }));
      const preferredMode: VocabularyPracticeMode = isVocabularyPracticeMode(target.assessmentMode) ? target.assessmentMode : 'dictation';
      const batch = buildLearningBatch(state, target.bookId, target.unitId, target.batchIndex || 0, target.batchSize || 10, preferredMode, exact);
      if (!batch.cards.length) throw new Error('The selected word batch is unavailable. Retry your plan.');
      if (automatic) {
        const overlaps = state.plans.some(row => row !== plan && (row.status === 'pending' || row.status === 'in_progress') && row.target?.type === 'vocabulary' && row.target.binding !== 'dynamic' && row.target.assessmentMode === batch.mode && (row.target.cards || []).some(ref => batch.cards.some(card => card.entryId === ref.entryId && card.senseId === ref.senseId)));
        if (overlaps) { state.plans = state.plans.filter(row => row !== plan); continue; }
        if (batch.cards.length > (plan.estimatedMinutes || 0)) throw new Error('The loaded learning batch needs more study time. Refresh your plan.');
        plan.estimatedMinutes = batch.cards.length;
      }
      Object.assign(target, { cards: batch.selection.cards, assessmentMode: batch.mode, ...(exact ? { binding: 'frozen', entryIds: exactIds } : {}) });
      plan.quantity = batch.cards.length;
      plan.title = studyPlanTitle({ title: plan.title || 'Vocabulary - Learning batch', target: plan.target, quantity: plan.quantity, kind: plan.kind, skill: plan.skill });
    }
  }
}

export function studyPlanTitle(plan: { title: string; target?: BindableTarget | null; quantity?: number; kind?: StudyPlan['kind']; skill?: StudyPlan['skill'] }): string {
  const target = plan.target;
  const writing = (target?.type === 'question' && target.skill === 'writing') || plan.skill === 'writing' || ['1', '2'].includes(plan.kind || '');
  // Match shipped labels only: a learner's own task name remains their own.
  const generatedWriting = writing && String(plan.title || '').match(/^Task ([12]) (?:-|·) (Position and support|Chart overview|Timed writing|Read the chart|Plan|Compare|Body|Overview|Timed|Use the correction)$/);
  if (generatedWriting) return `Writing · Task ${generatedWriting[1]} · ${generatedWriting[2]}`;
  if (target?.type !== 'vocabulary' || target.mode !== 'learning-batch') return plan.title;
  const count = target.cards?.length || target.entryIds?.length || plan.quantity;
  if (count) return `Vocabulary - Learn ${count} ${count === 1 ? 'word' : 'words'}`;
  return target.batchSize ? `Vocabulary - Learn up to ${target.batchSize} ${target.batchSize === 1 ? 'word' : 'words'}` : 'Vocabulary - Learning batch';
}

export function studyTargetSummary(plan: BindablePlan): string {
  const target = plan.target;
  if (!target) return '';
  if (target.type === 'question') {
    if (!target.questionId && !plan.targetLabel) {
      return target.skill === 'speaking' ? 'Topic selected when you start' : 'Question selected when you start';
    }
    const count = plan.kind === 'speaking-mock' && plan.speakingGroups
      ? Object.values(plan.speakingGroups).reduce((sum, group) => sum + (group?.prompts?.length || 0), 0)
      : target.prompts?.length || 1;
    return `${displayName(plan.targetLabel || `Question ${target.questionId || ''}`)} · ${count} ${count === 1 ? 'response' : 'responses'}`;
  }
  if (target.type === 'section') {
    const material = plan.targetLabel || target.sectionId;
    const count = target.questionScope === 'full-section'
      ? plan.quantity || target.questionIds?.length
      : target.questionIds?.length || plan.quantity;
    const label = material || (target.skill === 'listening' ? 'Listening part' : 'Reading passage');
    if (!count) return material || `${label} selected when you start`;
    return `${label} · ${count} ${count === 1 ? 'question' : 'questions'}`;
  }
  if (target.type === 'vocabulary') {
    const count = target.cards?.length || target.entryIds?.length || plan.quantity || target.batchSize || 0;
    if (target.mode === 'learning-batch' && !target.cards?.length && !target.entryIds?.length && !plan.quantity) return `Batch ${(target.batchIndex || 0) + 1} · Up to ${count} ${count === 1 ? 'word' : 'words'}`;
    if (target.mode === 'learning-batch') return `Batch ${(target.batchIndex || 0) + 1} · ${count} selected ${count === 1 ? 'word' : 'words'}`;
    if (!target.cards?.length && target.binding !== 'frozen') return count
      ? `Review · Up to ${count} ${count === 1 ? 'prompt' : 'prompts'}`
      : 'Review · Prompts selected when you start';
    return `Review · ${count} ${count === 1 ? 'prompt' : 'prompts'}`;
  }
  if (target.type === 'intensive') return '1 listening sentence';
  if (target.type === 'exam-review') return 'Review the selected attempt';
  if (target.type === 'error-review' && target.errorIds) return `${target.errorIds.length} ${target.errorIds.length === 1 ? 'mistake' : 'mistakes'}`;
  return '';
}
