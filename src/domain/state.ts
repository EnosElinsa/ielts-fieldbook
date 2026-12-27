import { normalizeStory, dedupeStories, type Story } from './stories';
import { collectVocabularyProduction, migrateLegacyVocabulary } from './vocabulary/stateRuntime';
import { DEFAULT_VOCABULARY_PREFERENCES, normalizeVocabularyPreferences } from './vocabulary/preferences';
import { normalizeExamStore } from './exam/store';
import { ensureLegacyVocabularyIdentities, normalizeVocabularyIdentities } from './vocabulary/identities';
import { yieldToBrowser } from '../lib/yieldToBrowser';
import { DEFAULT_PLANNING, normalizePlanning } from './planningPreferences';
import { normalizeWritingQuestion } from './writingQuestions';
import type { ExamAttempt, IntensiveSession } from './exam/types';
import type { ExamAnnotation } from './exam/annotations';
import type { PlanningEvidence } from './planningEvidence';
import type { StudyPlan } from './plans';
import type { VocabularyEntry, VocabularyEvidence, VocabularyReview, VocabularyState, VocabularyStore } from './vocabulary/types';
import type { VocabularySessionRecord } from './vocabulary/session';
import { wordCount, hashText, dateKey, makeId, nowIso, clone } from './utils';

export const STATE_VERSION = 13;
export const EXAM_COLLECTIONS = ['examAttempts', 'intensiveSessions', 'examAnnotations'] as const;
export const VOCABULARY_COLLECTIONS = [
  'vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews',
  'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularyImportBatches',
  'vocabularySessions',
] as const;
export const PRACTICE_MODES = ['unknown', 'overview', 'outline', 'compare', 'body', 'timed', 'full', 'speak-blind'] as const;
export type PracticeMode = (typeof PRACTICE_MODES)[number];
export const BANK_CACHE_KEY = 'ielts-fieldbook-bank-cache';
export const LEGACY_STORES = ['ielts-writing-fieldbook-v3', 'ielts-writing-fieldbook-v2', 'ielts-writing-fieldbook-v1'] as const;
export const DEFAULT_SETTINGS = {
  examDate: '',
  dailyMinutes: 30,
  days: [1, 2, 3, 4, 5, 6],
  focus: 'balanced',
  targetBand: '',
  activeSkill: 'writing',
  skillMix: 'mixed',
  speakingFocus: 'balanced',
  planning: DEFAULT_PLANNING,
  vocabulary: { ...DEFAULT_VOCABULARY_PREFERENCES },
};

export type ExamTrack = 'academic' | 'general-training';

export type StudySettings = typeof DEFAULT_SETTINGS & {
  examTrack?: ExamTrack;
  favoriteExamSectionIds?: string[];
  favoriteQuestions?: string[];
  skills?: string[];
  studySetupCompletedAt?: string;
  examPractice?: { layoutBySkill?: Partial<Record<'reading' | 'listening', 'integrated' | 'split'>> };
};

export type DraftTargetPrompt = {
  promptKey: string;
  promptText: string;
  promptIndex: number;
  part: string;
};

export type Draft = {
  text: string;
  transcript: string;
  notes: string;
  parentSessionId: string | null;
  practiceMode: PracticeMode;
  targetErrorIds: string[];
  sections?: Record<string, string>;
  promptKey?: string;
  promptText?: string;
  promptIndex?: number;
  part?: string;
  responses?: Record<string, Draft>;
  targetPrompt?: DraftTargetPrompt;
};

export type WritingQuestion = {
  id: string;
  type?: string | number;
  name?: string;
  format?: string;
  prompt?: string;
  image?: string;
  source?: string;
  incomplete?: boolean;
  [key: string]: unknown;
};

export type SpeakingTopic = {
  id: string;
  part?: string | number;
  title?: string;
  titleZh?: string;
  questions?: string[];
  cueCard?: string;
  bullets?: string[];
  part3?: string[];
  samples?: string[];
  part3Samples?: string[];
  sampleAnswer?: string;
  sampleNotes?: string[];
  incomplete?: boolean;
  [key: string]: unknown;
};

export type AssessmentCriterion = {
  name: string;
  score: string;
  evidence: string;
};

export type AssessmentEditRow = {
  original: string;
  revised: string;
  reason: string;
  tag: string;
};

export type AssessmentVocabularySuggestion = {
  category: string;
  term: string;
  meaning: string;
  example: string;
  tags: string[];
};

export type AssessmentVocabularyEvidenceRow = {
  term: string;
  result: string;
  evidence: string;
};

export type AssessmentRecord = {
  id: string;
  date: string;
  filename: string;
  sessionId: string | null;
  questionId: string;
  skill?: 'writing' | 'speaking' | string;
  part?: string | number;
  task?: string | number;
  practiceMode: PracticeMode | string;
  targetErrorIds: string[];
  reviewContractVersion?: string;
  audioAssessed?: boolean;
  inventedPronunciation?: boolean;
  overall: string;
  candidateResponse?: string;
  criteria: AssessmentCriterion[];
  summary?: string;
  priorities?: string;
  editNotes?: string;
  rewrittenResponse?: string;
  rewriteWordCount?: number;
  rewriteTooShort?: boolean;
  editRows?: AssessmentEditRow[];
  vocabularySuggestions?: string;
  vocabularySuggestionsList?: AssessmentVocabularySuggestion[];
  vocabularyEvidenceRows?: AssessmentVocabularyEvidenceRow[];
  rewriteExample?: string;
  nextExercise?: string;
  rawText?: string;
  contentHash: string;
  missingEssay: boolean;
  [key: string]: unknown;
};

export type ErrorItem = {
  id: string;
  date?: string;
  code: string;
  text: string;
  next?: string;
  sourceSessionId: string | null;
  sourceAssessmentId: string | null;
  reviewCount: number;
  lastReviewedAt: string | null;
  nextReviewAt: string | null;
  resolved: boolean;
};

export type VocabularyTargetRef = {
  entryId: string;
  senseId: string;
  term: string;
  definition: string;
};

export type Attempt = {
  mockEvidence?: { stage: string; track: ExamTrack; promptKeys?: string[] };
  id: string;
  date: string;
  planDate: string;
  questionId: string;
  name: string;
  type: string;
  words: number;
  essay: string;
  sections?: Record<string, string>;
  focus: string;
  next: string;
  attemptKind: string;
  parentSessionId: string | null;
  assessmentId: string | null;
  planId?: string | null;
  skill: 'writing' | 'speaking';
  part: string;
  notes: string;
  audioId?: string | null;
  audioAssessed?: boolean;
  promptKey?: string;
  promptText?: string;
  promptIndex?: number;
  practiceMode: string;
  targetErrorIds: string[];
  vocabularyTargets?: VocabularyTargetRef[];
};

export type StudyState = {
  schemaVersion: number;
  questions: WritingQuestion[];
  sessions: Attempt[];
  examAttempts: ExamAttempt[];
  intensiveSessions: IntensiveSession[];
  examAnnotations: ExamAnnotation[];
  drafts: Record<string, Draft>;
  errors: ErrorItem[];
  assessments: AssessmentRecord[];
  vocabulary: VocabularyEntry[];
  vocabularyStates: VocabularyState[];
  vocabularyEvidence: VocabularyEvidence[];
  vocabularyReviews: VocabularyReview[];
  vocabularyActivities: VocabularyStore['vocabularyActivities'];
  wordbookProgress: VocabularyStore['wordbookProgress'];
  wordbookEnrollments: VocabularyStore['wordbookEnrollments'];
  vocabularyImportBatches: VocabularyStore['vocabularyImportBatches'];
  vocabularySessions: VocabularySessionRecord[];
  vocabularyGroupAttempts?: VocabularyStore['vocabularyGroupAttempts'];
  plans: StudyPlan[];
  stories: Story[];
  speakingTopics: SpeakingTopic[];
  settings: StudySettings;
  activePlanId: string | null;
  reviewedAt: string | null;
  planningEvidence?: PlanningEvidence[];
  studyActivityDates?: string[];
  lexicon?: unknown[];
};

export type CreateAttemptInput = {
  planDate?: string;
  questionId: string | number;
  name?: string;
  type?: string | number;
  essay?: string;
  sections?: Record<string, unknown>;
  focus?: string;
  next?: string;
  attemptKind?: string;
  parentSessionId?: string | null;
  planId?: string | null;
  skill?: string;
  part?: string | number;
  notes?: string;
  audioId?: string | null;
  audioAssessed?: boolean;
  promptKey?: string;
  promptText?: string;
  promptIndex?: number;
  practiceMode?: string;
  targetErrorIds?: unknown[];
};

export type CreateAttemptDeps = {
  id?: () => string;
  now?: () => string;
};

function isPracticeMode(value: unknown): value is PracticeMode {
  return typeof value === 'string' && (PRACTICE_MODES as readonly string[]).includes(value);
}

export function normalizeDraft(raw: unknown): Draft {
  if (raw == null || typeof raw === 'boolean') {
    return { text: raw == null ? '' : String(raw), transcript: '', notes: '', parentSessionId: null, practiceMode: 'unknown', targetErrorIds: [] };
  }
  if (typeof raw === 'string' || typeof raw === 'number') {
    return { text: String(raw), transcript: '', notes: '', parentSessionId: null, practiceMode: 'unknown', targetErrorIds: [] };
  }
  const source = (typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const draft: Draft = {
    text: String(source.text || ''),
    transcript: String(source.transcript || ''),
    notes: String(source.notes || ''),
    parentSessionId: typeof source.parentSessionId === 'string' && source.parentSessionId ? source.parentSessionId : null,
    practiceMode: isPracticeMode(source.practiceMode) ? source.practiceMode : 'unknown',
    targetErrorIds: Array.isArray(source.targetErrorIds)
      ? source.targetErrorIds.map(value => String(value)).filter(Boolean)
      : [],
  };
  if (source.sections != null && typeof source.sections === 'object' && !Array.isArray(source.sections)) {
    const rawSections = source.sections as Record<string, unknown>;
    const keys = ['intro', 'overview', 'position', 'pointA', 'pointB', 'paragraph'];
    const sections: Record<string, string> = {};
    keys.forEach((key) => {
      sections[key] = String(rawSections[key] || '');
    });
    draft.sections = sections;
  }
  if (source.promptKey) {
    draft.promptKey = String(source.promptKey);
    draft.promptText = String(source.promptText || '');
    draft.promptIndex = typeof source.promptIndex === 'number' && Number.isInteger(source.promptIndex) && source.promptIndex >= 0 ? source.promptIndex : 0;
    draft.part = ['1', '2', '3'].includes(String(source.part)) ? String(source.part) : '';
  }
  if (source.responses && typeof source.responses === 'object' && !Array.isArray(source.responses)) {
    draft.responses = Object.fromEntries(
      Object.entries(source.responses as Record<string, unknown>)
        .filter((entry): entry is [string, Record<string, unknown>] => Boolean(entry[0] && entry[1] && typeof entry[1] === 'object' && !Array.isArray(entry[1])))
        .map(([key, value]) => [key, normalizeDraft({ ...value, promptKey: key, responses: undefined })]),
    );
  }
  if (source.targetPrompt && typeof source.targetPrompt === 'object' && !Array.isArray(source.targetPrompt)) {
    const tp = source.targetPrompt as Record<string, unknown>;
    if (tp.promptKey) {
      draft.targetPrompt = {
        promptKey: String(tp.promptKey),
        promptText: String(tp.promptText || ''),
        promptIndex: typeof tp.promptIndex === 'number' && Number.isInteger(tp.promptIndex) ? tp.promptIndex : 0,
        part: String(tp.part || ''),
      };
    }
  }
  return draft;
}

export function draftText(draft: unknown, skill?: string): string {
  const normalized = normalizeDraft(draft);
  if (skill === 'speaking') return normalized.transcript || normalized.text;
  return normalized.text;
}

export function migrateDrafts(source: unknown): Record<string, Draft> {
  const incoming = (source && typeof source === 'object' && !Array.isArray(source) ? source : {}) as Record<string, unknown>;
  const drafts: Record<string, Draft> = {};
  Object.keys(incoming).forEach(key => {
    if (key.endsWith(':notes')) return;
    drafts[key] = normalizeDraft(incoming[key]);
  });
  Object.keys(incoming).forEach(key => {
    if (!key.endsWith(':notes')) return;
    const id = key.slice(0, -6);
    const current = drafts[id] || normalizeDraft(null);
    const extra = incoming[key];
    const notes = typeof extra === 'string' ? extra : normalizeDraft(extra).notes;
    drafts[id] = Object.assign({}, current, { notes: current.notes || String(notes || '') });
  });
  return drafts;
}

export function assessmentHasStructure(item: Partial<AssessmentRecord> | null | undefined): boolean {
  return Boolean(item && item.overall && item.summary && Array.isArray(item.criteria) && item.criteria.length);
}

function migrateAssessmentVocabulary<T extends Record<string, unknown>>(item: T): T & { vocabularySuggestionsList: AssessmentVocabularySuggestion[] } {
  const source = (item || {}) as Record<string, unknown>;
  const suggestions = Array.isArray(source.vocabularySuggestionsList)
    ? source.vocabularySuggestionsList
    : Array.isArray(source.lexiconSuggestions)
      ? source.lexiconSuggestions
      : [];
  const english = (value: unknown) => (typeof value === 'string' && !/[\u3400-\u9fff\uf900-\ufaff]/u.test(value) ? value.trim() : '');
  const result = Object.assign({}, source, {
    vocabularySuggestionsList: suggestions
      .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
      .map(row => ({
        category: typeof row.category === 'string' && ['word', 'phrase', 'sentence'].includes(row.category) ? row.category : 'phrase',
        term: english(row.term),
        meaning: english(row.meaning),
        example: english(row.example),
        tags: Array.isArray(row.tags) ? row.tags.map(english).filter(Boolean) : [],
      }))
      .filter(row => row.term),
  }) as Record<string, unknown>;
  delete result.lexiconSuggestions;
  return result as T & { vocabularySuggestionsList: AssessmentVocabularySuggestion[] };
}

export function persistShape<T extends Partial<StudyState> & Record<string, unknown>>(
  state: T,
): Omit<T, 'lexicon' | 'questions' | 'speakingTopics' | 'planningEvidence' | 'studyActivityDates'> & {
  schemaVersion: number;
  assessments: AssessmentRecord[];
} {
  const payload = Object.assign({}, state, { schemaVersion: STATE_VERSION }) as Record<string, unknown>;
  delete payload.lexicon;
  delete payload.questions;
  delete payload.speakingTopics;
  delete payload.planningEvidence;
  delete payload.studyActivityDates;
  payload.assessments = (Array.isArray(state.assessments) ? state.assessments : []).map(item => migrateAssessmentVocabulary(item));
  return normalizeVocabularyIdentities(payload) as Omit<T, 'lexicon' | 'questions' | 'speakingTopics' | 'planningEvidence' | 'studyActivityDates'> & {
    schemaVersion: number;
    assessments: AssessmentRecord[];
  };
}

export function compactAssessmentsForQuota(state: { assessments?: AssessmentRecord[] }): { stripped: number } {
  const withRaw = (state.assessments || []).filter(item => item && item.rawText).slice()
    .sort((left, right) => String(left.date || '').localeCompare(String(right.date || '')));
  if (!withRaw.length) return { stripped: 0 };
  delete withRaw[0].rawText;
  return { stripped: 1 };
}

export function slimSpeakingTopic(topic?: Partial<SpeakingTopic> | null) {
  const source: Partial<SpeakingTopic> = topic || {};
  return {
    id: source.id,
    part: source.part,
    title: source.title,
    titleZh: source.titleZh,
    questions: source.questions,
    cueCard: source.cueCard,
    bullets: source.bullets,
    part3: source.part3,
    incomplete: source.incomplete,
  };
}

export function bankCacheShape(input?: { writing?: unknown; speakingTopics?: Partial<SpeakingTopic>[]; cachedAt?: string } | null) {
  const source = input || {};
  return {
    writing: Array.isArray(source.writing) ? source.writing : [],
    speakingTopicsSlim: (source.speakingTopics || []).map(slimSpeakingTopic),
    cachedAt: source.cachedAt || nowIso(),
  };
}

export function clearLegacyStores(storage?: { removeItem?: (key: string) => void } | null): void {
  if (!storage || typeof storage.removeItem !== 'function') return;
  LEGACY_STORES.forEach(key => storage.removeItem!(key));
}

export function emptyState(): StudyState {
  return {
    schemaVersion: STATE_VERSION,
    questions: [],
    sessions: [],
    examAttempts: [] as ExamAttempt[],
    intensiveSessions: [] as IntensiveSession[],
    examAnnotations: [] as ExamAnnotation[],
    drafts: {},
    errors: [],
    assessments: [],
    vocabulary: [],
    vocabularyStates: [],
    vocabularyEvidence: [],
    vocabularyReviews: [],
    vocabularyActivities: [],
    wordbookProgress: [],
    wordbookEnrollments: [],
    vocabularyImportBatches: [],
    vocabularySessions: [],
    plans: [],
    stories: [],
    speakingTopics: [],
    settings: clone(DEFAULT_SETTINGS) as StudySettings,
    activePlanId: null,
    reviewedAt: null,
  };
}

export function migrateState(raw: unknown = {}): StudyState {
  const source = normalizeVocabularyIdentities(raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return migrateNormalizedState(source);
}

/** Remote workspaces can contain years of evidence. Normalize bounded batches before migration. */
export async function migrateStateAsync(raw: unknown = {}): Promise<StudyState> {
  await ensureLegacyVocabularyIdentities(raw);
  const source: Record<string, unknown> = {};
  let deadline = performance.now() + 8;
  for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {})) {
    if (Array.isArray(value)) {
      const normalizedRows: unknown[] = [];
      source[key] = normalizedRows;
      for (let offset = 0; offset < value.length; offset += 100) {
        const batch = normalizeVocabularyIdentities({ [key]: value.slice(offset, offset + 100) });
        normalizedRows.push(...(batch[key] as unknown[]));
        if (performance.now() >= deadline) { await yieldToBrowser(); deadline = performance.now() + 8; }
      }
    } else Object.assign(source, normalizeVocabularyIdentities({ [key]: value }));
  }
  await yieldToBrowser();
  return migrateNormalizedState(source);
}

function migrateNormalizedState(source: Record<string, unknown>): StudyState {
  const state = Object.assign(emptyState(), source) as StudyState & { lexicon?: unknown };
  Object.assign(state, migrateLegacyVocabulary(source));
  Object.assign(state, normalizeExamStore(source));
  delete state.lexicon;
  state.schemaVersion = STATE_VERSION;
  state.questions = Array.isArray(source.questions)
    ? source.questions
        .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'))
        .map(q => normalizeWritingQuestion(Object.assign({}, q, { id: String(q.id) })))
    : [];
  state.sessions = Array.isArray(source.sessions) ? source.sessions.map((item, index) => {
    const rawSession = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const session = Object.assign({}, rawSession) as Record<string, unknown>;
    session.id = session.id || `legacy-session-${index}`;
    session.questionId = String(session.questionId ?? session.question_id ?? '');
    session.essay = String(session.essay ?? session.candidateResponse ?? '');
    session.date = session.date || nowIso();
    session.planDate = session.planDate || dateKey(session.date as string);
    session.words = Number(session.words) || wordCount(session.essay);
    session.attemptKind = session.attemptKind || (session.parentSessionId ? 'rewrite' : 'original');
    session.parentSessionId = session.parentSessionId || null;
    session.assessmentId = session.assessmentId || null;
    session.practiceMode = isPracticeMode(session.practiceMode) ? session.practiceMode : 'unknown';
    session.targetErrorIds = Array.isArray(session.targetErrorIds)
      ? session.targetErrorIds.map(value => String(value)).filter(Boolean)
      : [];
    session.skill = session.skill === 'speaking' ? 'speaking' : 'writing';
    if (session.skill === 'speaking') {
      const part = String(session.part ?? '');
      session.part = ['1', '2', '3'].includes(part) ? part : '';
      session.notes = String(session.notes ?? '');
      session.audioId = session.audioId || null;
      if (session.audioAssessed !== undefined) session.audioAssessed = Boolean(session.audioAssessed);
    }
    return session as Attempt;
  }) : [];
  state.assessments = Array.isArray(source.assessments) ? source.assessments.map((rawItem, index) => {
    const item = (rawItem && typeof rawItem === 'object' ? rawItem : {}) as Record<string, unknown>;
    return Object.assign({
      id: `legacy-assessment-${index}`,
      date: nowIso(),
      filename: 'Score',
      sessionId: null,
      questionId: '',
      overall: '',
      criteria: [],
      rawText: item.text ? String(item.text) : '',
      missingEssay: false,
    }, item, { rawText: String(item.rawText || item.text || '') });
  }).map(item => Object.assign(item, {
    contentHash: (item as Record<string, unknown>).contentHash ? String((item as Record<string, unknown>).contentHash) : hashText(item.rawText || ''),
    practiceMode: isPracticeMode((item as Record<string, unknown>).practiceMode) ? (item as Record<string, unknown>).practiceMode as PracticeMode : 'unknown',
    targetErrorIds: Array.isArray((item as Record<string, unknown>).targetErrorIds)
      ? ((item as Record<string, unknown>).targetErrorIds as unknown[]).map(value => String(value)).filter(Boolean)
      : [],
  })).map(item => migrateAssessmentVocabulary(item) as AssessmentRecord) : [];
  const assessmentsByContent = new Map<string, AssessmentRecord>();
  state.assessments.forEach(assessment => {
    const key = assessment.contentHash || assessment.id;
    const existing = assessmentsByContent.get(key);
    if (!existing || (!existing.sessionId && assessment.sessionId) || Boolean(existing.sessionId) === Boolean(assessment.sessionId)) assessmentsByContent.set(key, assessment);
  });
  state.assessments = Array.from(assessmentsByContent.values());
  state.errors = Array.isArray(source.errors) ? source.errors.map((rawItem, index) => {
    const item = (rawItem && typeof rawItem === 'object' ? rawItem : {}) as Record<string, unknown>;
    const error = Object.assign({
      id: `legacy-error-${index}`,
      code: 'REVIEW',
      text: '',
      sourceSessionId: null,
      sourceAssessmentId: null,
      reviewCount: 0,
      lastReviewedAt: null,
      resolved: false,
    }, item) as ErrorItem;
    if (!error.nextReviewAt) error.nextReviewAt = error.resolved ? (error.lastReviewedAt || null) : nowIso();
    return error;
  }) : [];
  state.plans = Array.isArray(source.plans) ? source.plans.map((rawItem, index) => {
    const item = (rawItem && typeof rawItem === 'object' ? rawItem : {}) as Record<string, unknown>;
    return Object.assign({
      id: `legacy-plan-${index}`,
      status: 'pending',
      linkedSessionId: null,
      startedAt: null,
      completedAt: null,
      driver: null,
      targetErrorIds: [],
    }, item, item.kind === 'lexicon' ? { kind: 'vocabulary' } : {}) as unknown as StudyPlan;
  }) : [];
  state.drafts = migrateDrafts(source.drafts);
  state.stories = dedupeStories(Array.isArray(source.stories) ? source.stories.map(normalizeStory) : []);
  state.speakingTopics = Array.isArray(source.speakingTopics)
    ? source.speakingTopics.map(item => Object.assign({}, item && typeof item === 'object' ? item : {})) as SpeakingTopic[]
    : [];
  const rawSettings = (source.settings && typeof source.settings === 'object' && !Array.isArray(source.settings) ? source.settings : {}) as Record<string, unknown>;
  state.settings = Object.assign({}, DEFAULT_SETTINGS, rawSettings) as StudySettings;
  state.settings.planning = normalizePlanning(rawSettings.planning, typeof rawSettings.dailyMinutes === 'number' ? rawSettings.dailyMinutes : undefined);
  state.settings.vocabulary = normalizeVocabularyPreferences(rawSettings.vocabulary);
  state.settings.days = Array.isArray(state.settings.days) && state.settings.days.length ? state.settings.days.map(Number) : clone(DEFAULT_SETTINGS.days);
  if (!['writing', 'speaking', 'reading', 'listening'].includes(state.settings.activeSkill)) state.settings.activeSkill = 'writing';
  if (!['writing', 'speaking', 'reading', 'listening', 'mixed'].includes(state.settings.skillMix)) state.settings.skillMix = 'mixed';
  if (!['balanced', 'part1', 'part2', 'part3'].includes(state.settings.speakingFocus)) state.settings.speakingFocus = 'balanced';
  if (state.settings.examTrack !== undefined && !['academic', 'general-training'].includes(state.settings.examTrack)) {
    state.settings.examTrack = 'academic';
  }
  return state;
}

function academicWritingSource(source: WritingQuestion) {
  try {
    const url = new URL(source.source || '');
    return url.hostname === 'www.ieltscb.com' && url.pathname === '/WriteQuestion/getPartWriteInfo' &&
      url.searchParams.get('chapters_id') === String(source.id);
  } catch { return false; }
}

export function createAttempt(state: StudyState, input: CreateAttemptInput, deps?: CreateAttemptDeps): Attempt {
  const services = Object.assign({ id: () => makeId('session'), now: nowIso }, deps || {});
  const attempt: Attempt = {
    id: services.id(),
    date: services.now(),
    planDate: input.planDate || dateKey(services.now()),
    questionId: String(input.questionId),
    name: input.name || `Question ${input.questionId}`,
    type: String(input.type || '1'),
    words: wordCount(input.essay),
    essay: String(input.essay || ''),
    ...(input.sections ? { sections: normalizeDraft({ sections: input.sections }).sections } : {}),
    focus: input.focus || '',
    next: input.next || '',
    attemptKind: input.parentSessionId ? 'rewrite' : (input.attemptKind || 'original'),
    parentSessionId: input.parentSessionId || null,
    assessmentId: null,
    planId: input.planId || null,
    skill: input.skill === 'speaking' ? 'speaking' : 'writing',
    part: ['1', '2', '3'].includes(String(input.part ?? '')) ? String(input.part) : '',
    notes: String(input.notes ?? ''),
    audioId: input.audioId || null,
    ...(input.skill === 'speaking' && input.audioAssessed ? { audioAssessed: true } : {}),
    ...(input.promptKey ? { promptKey: String(input.promptKey), promptText: String(input.promptText || ''), promptIndex: typeof input.promptIndex === 'number' && Number.isInteger(input.promptIndex) ? input.promptIndex : 0 } : {}),
    practiceMode: isPracticeMode(input.practiceMode) ? input.practiceMode : 'full',
    targetErrorIds: Array.isArray(input.targetErrorIds)
      ? input.targetErrorIds.map(value => String(value)).filter(Boolean)
      : [],
  };
  // Capture the exact active stage before the plan advances. Never infer it on hydration.
  const plan = attempt.planId && state.plans.find(p => p.id === attempt.planId);
  if (plan && plan.status === 'in_progress' && plan.startedAt && Date.parse(plan.startedAt) <= Date.parse(attempt.date) &&
      plan.kind === attempt.skill + '-mock' && plan.target?.type === 'question' &&
      plan.target.questionId === attempt.questionId && plan.target.skill === attempt.skill &&
      attempt.practiceMode === 'timed' && !attempt.parentSessionId) {
    if (attempt.skill === 'speaking' && attempt.promptKey && (plan.stage || 'p1') === 'p' + attempt.part && plan.target.part === attempt.part) {
      const promptKeys = plan.target.prompts?.map(prompt => prompt.promptKey);
      if (promptKeys?.includes(attempt.promptKey))
        attempt.mockEvidence = { stage: attempt.part, track: state.settings.examTrack ?? 'academic', promptKeys };
    } else if (attempt.skill === 'writing' && (plan.stage || 'task1') === 'task' + attempt.type) {
      const source = state.questions.find(q => String(q.id) === attempt.questionId && String(q.type) === attempt.type);
      // The built-in report and essay bank is Academic. A settings change cannot reclassify it.
      if (source && !source.incomplete && (source.examTrack === 'general-training' || source.examTrack === 'academic' ||
          academicWritingSource(source))) {
        attempt.mockEvidence = { stage: attempt.type, track: source.examTrack === 'general-training' ? 'general-training' : 'academic' };
      }
    }
  }
  state.sessions.push(attempt);
  collectVocabularyProduction(state, attempt);
  return attempt;
}
