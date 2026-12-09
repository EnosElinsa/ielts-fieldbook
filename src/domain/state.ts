// @ts-nocheck
/* eslint-disable @typescript-eslint/no-explicit-any */
import { normalizeStory, dedupeStories } from './stories';
import { collectVocabularyProduction, migrateLegacyVocabulary } from './vocabulary/stateRuntime';
import { DEFAULT_VOCABULARY_PREFERENCES, normalizeVocabularyPreferences } from './vocabulary/preferences';
import { normalizeExamStore } from './exam/store';
import { ensureLegacyVocabularyIdentities, normalizeVocabularyIdentities } from './vocabulary/identities';
import { yieldToBrowser } from '../lib/yieldToBrowser';
import { DEFAULT_PLANNING, normalizePlanning } from './planningPreferences';
import { normalizeWritingQuestion } from './writingQuestions';
import type { ExamAttempt, IntensiveSession } from './exam/types';
import type { ExamAnnotation } from './exam/annotations';
import { wordCount, hashText, dateKey, makeId, nowIso, clone } from './utils';

export const STATE_VERSION = 13;
export const EXAM_COLLECTIONS = ['examAttempts', 'intensiveSessions', 'examAnnotations'];
export const VOCABULARY_COLLECTIONS = [
  'vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews',
  'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularyImportBatches',
  'vocabularySessions',
];
export const PRACTICE_MODES = ['unknown', 'overview', 'outline', 'compare', 'body', 'timed', 'full', 'speak-blind'];
export const BANK_CACHE_KEY = 'ielts-fieldbook-bank-cache';
export const LEGACY_STORES = ['ielts-writing-fieldbook-v3', 'ielts-writing-fieldbook-v2', 'ielts-writing-fieldbook-v1'];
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
  examPractice?: { layoutBySkill?: Partial<Record<'reading' | 'listening', 'integrated' | 'split'>> };
};

export type Attempt = {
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
  planId: string | null;
  skill: 'writing' | 'speaking';
  part: string;
  notes: string;
  audioId: string | null;
  audioAssessed?: boolean;
  promptKey?: string;
  promptText?: string;
  promptIndex?: number;
  practiceMode: string;
  targetErrorIds: string[];
};

export function normalizeDraft(raw) {
  if (raw == null || typeof raw === 'boolean') {
    return { text: raw == null ? '' : String(raw), transcript: '', notes: '', parentSessionId: null, practiceMode: 'unknown', targetErrorIds: [] };
  }
  if (typeof raw === 'string' || typeof raw === 'number') {
    return { text: String(raw), transcript: '', notes: '', parentSessionId: null, practiceMode: 'unknown', targetErrorIds: [] };
  }
  const source = typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const draft = {
    text: String(source.text || ''),
    transcript: String(source.transcript || ''),
    notes: String(source.notes || ''),
    parentSessionId: source.parentSessionId || null,
    practiceMode: PRACTICE_MODES.includes(source.practiceMode) ? source.practiceMode : 'unknown',
    targetErrorIds: Array.isArray(source.targetErrorIds)
      ? source.targetErrorIds.map(value => String(value)).filter(Boolean)
      : [],
  };
  if (source.sections != null && typeof source.sections === 'object' && !Array.isArray(source.sections)) {
    const keys = ['intro', 'overview', 'position', 'pointA', 'pointB', 'paragraph'];
    const sections = {};
    keys.forEach((key) => {
      sections[key] = String(source.sections[key] || '');
    });
    draft.sections = sections;
  }
  if (source.promptKey) {
    draft.promptKey = String(source.promptKey);
    draft.promptText = String(source.promptText || '');
    draft.promptIndex = Number.isInteger(source.promptIndex) && source.promptIndex >= 0 ? source.promptIndex : 0;
    draft.part = ['1', '2', '3'].includes(String(source.part)) ? String(source.part) : '';
  }
  if (source.responses && typeof source.responses === 'object' && !Array.isArray(source.responses)) {
    draft.responses = Object.fromEntries(Object.entries(source.responses).filter(([key, value]) => key && value && typeof value === 'object' && !Array.isArray(value)).map(([key, value]) => [key, normalizeDraft({ ...value, promptKey: key, responses: undefined })]));
  }
  if (source.targetPrompt && typeof source.targetPrompt === 'object' && source.targetPrompt.promptKey) {
    draft.targetPrompt = { promptKey: String(source.targetPrompt.promptKey), promptText: String(source.targetPrompt.promptText || ''), promptIndex: Number.isInteger(source.targetPrompt.promptIndex) ? source.targetPrompt.promptIndex : 0, part: String(source.targetPrompt.part || '') };
  }
  return draft;
}

export function draftText(draft, skill) {
  const normalized = normalizeDraft(draft);
  if (skill === 'speaking') return normalized.transcript || normalized.text;
  return normalized.text;
}

export function migrateDrafts(source) {
  const incoming = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  const drafts = {};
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

export function assessmentHasStructure(item) {
  return Boolean(item && item.overall && item.summary && Array.isArray(item.criteria) && item.criteria.length);
}

function migrateAssessmentVocabulary(item) {
  const source = item || {};
  const suggestions = Array.isArray(source.vocabularySuggestionsList) ? source.vocabularySuggestionsList : Array.isArray(source.lexiconSuggestions) ? source.lexiconSuggestions : [];
  const english = value => typeof value === 'string' && !/[\u3400-\u9fff\uf900-\ufaff]/u.test(value) ? value.trim() : '';
  const result = Object.assign({}, source, {
    vocabularySuggestionsList: suggestions.map(row => ({
      category: ['word', 'phrase', 'sentence'].includes(row.category) ? row.category : 'phrase',
      term: english(row.term), meaning: english(row.meaning), example: english(row.example),
      tags: Array.isArray(row.tags) ? row.tags.map(english).filter(Boolean) : [],
    })).filter(row => row.term),
  });
  delete result.lexiconSuggestions;
  return result;
}

export function persistShape(state) {
  const payload = Object.assign({}, state, { schemaVersion: STATE_VERSION });
  delete payload.lexicon;
  delete payload.questions;
  delete payload.speakingTopics;
  delete payload.planningEvidence;
  delete payload.studyActivityDates;
  payload.assessments = (state.assessments || []).map(migrateAssessmentVocabulary);
  return normalizeVocabularyIdentities(payload);
}

export function compactAssessmentsForQuota(state) {
  const withRaw = (state.assessments || []).filter(item => item && item.rawText).slice()
    .sort((left, right) => String(left.date || '').localeCompare(String(right.date || '')));
  if (!withRaw.length) return { stripped: 0 };
  delete withRaw[0].rawText;
  return { stripped: 1 };
}

export function slimSpeakingTopic(topic) {
  const source = topic || {};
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

export function bankCacheShape(input) {
  const source = input || {};
  return {
    writing: Array.isArray(source.writing) ? source.writing : [],
    speakingTopicsSlim: (source.speakingTopics || []).map(slimSpeakingTopic),
    cachedAt: source.cachedAt || nowIso(),
  };
}

export function clearLegacyStores(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  LEGACY_STORES.forEach(key => storage.removeItem(key));
}

export function emptyState() {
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

export function migrateState(raw) {
  const source = normalizeVocabularyIdentities(raw && typeof raw === 'object' ? raw : {});
  return migrateNormalizedState(source);
}

/** Remote workspaces can contain years of evidence. Normalize bounded batches before migration. */
export async function migrateStateAsync(raw) {
  await ensureLegacyVocabularyIdentities(raw);
  const source = {};
  let deadline=performance.now()+8;
  for(const [key,value] of Object.entries(raw && typeof raw==='object' ? raw : {})) {
    if(Array.isArray(value)) {
      source[key]=[];
      for(let offset=0;offset<value.length;offset+=100) {
        source[key].push(...normalizeVocabularyIdentities({[key]:value.slice(offset,offset+100)})[key]);
        if(performance.now()>=deadline) {await yieldToBrowser();deadline=performance.now()+8;}
      }
    } else Object.assign(source,normalizeVocabularyIdentities({[key]:value}));
  }
  await yieldToBrowser();
  return migrateNormalizedState(source);
}

function migrateNormalizedState(source) {
  const state = Object.assign(emptyState(), source);
  Object.assign(state, migrateLegacyVocabulary(source));
  Object.assign(state, normalizeExamStore(source));
  delete state.lexicon;
  state.schemaVersion = STATE_VERSION;
  state.questions = Array.isArray(source.questions) ? source.questions.map(q => normalizeWritingQuestion(Object.assign({}, q, { id: String(q.id) }))) : [];
  state.sessions = Array.isArray(source.sessions) ? source.sessions.map((item, index) => {
    const session = Object.assign({}, item);
    session.id = session.id || `legacy-session-${index}`;
    session.questionId = String(session.questionId ?? session.question_id ?? '');
    session.essay = String(session.essay ?? session.candidateResponse ?? '');
    session.date = session.date || nowIso();
    session.planDate = session.planDate || dateKey(session.date);
    session.words = Number(session.words) || wordCount(session.essay);
    session.attemptKind = session.attemptKind || (session.parentSessionId ? 'rewrite' : 'original');
    session.parentSessionId = session.parentSessionId || null;
    session.assessmentId = session.assessmentId || null;
    session.practiceMode = PRACTICE_MODES.includes(session.practiceMode) ? session.practiceMode : 'unknown';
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
    return session;
  }) : [];
  state.assessments = Array.isArray(source.assessments) ? source.assessments.map((item, index) => Object.assign({
    id: `legacy-assessment-${index}`,
    date: nowIso(),
    filename: 'Score',
    sessionId: null,
    questionId: '',
    overall: '',
    criteria: [],
    rawText: item && item.text ? item.text : '',
    missingEssay: false,
  }, item, { rawText: item && (item.rawText || item.text) || '' })).map(item => Object.assign(item, {
    contentHash: item.contentHash || hashText(item.rawText || ''),
    practiceMode: PRACTICE_MODES.includes(item.practiceMode) ? item.practiceMode : 'unknown',
    targetErrorIds: Array.isArray(item.targetErrorIds) ? item.targetErrorIds.map(value => String(value)).filter(Boolean) : [],
  })).map(migrateAssessmentVocabulary) : [];
  const assessmentsByContent = new Map();
  state.assessments.forEach(assessment => {
    const key = assessment.contentHash || assessment.id;
    const existing = assessmentsByContent.get(key);
    if (!existing || (!existing.sessionId && assessment.sessionId) || Boolean(existing.sessionId) === Boolean(assessment.sessionId)) assessmentsByContent.set(key, assessment);
  });
  state.assessments = Array.from(assessmentsByContent.values());
  state.errors = Array.isArray(source.errors) ? source.errors.map((item, index) => {
    const error = Object.assign({
      id: `legacy-error-${index}`,
      code: 'REVIEW',
      text: '',
      sourceSessionId: null,
      sourceAssessmentId: null,
      reviewCount: 0,
      lastReviewedAt: null,
      resolved: false,
    }, item);
    if (!error.nextReviewAt) error.nextReviewAt = error.resolved ? (error.lastReviewedAt || null) : nowIso();
    return error;
  }) : [];
  state.plans = Array.isArray(source.plans) ? source.plans.map((item, index) => Object.assign({
    id: `legacy-plan-${index}`,
    status: 'pending',
    linkedSessionId: null,
    startedAt: null,
    completedAt: null,
    driver: null,
    targetErrorIds: [],
  }, item, item && item.kind === 'lexicon' ? { kind: 'vocabulary' } : {})) : [];
  state.drafts = migrateDrafts(source.drafts);
  state.stories = dedupeStories(Array.isArray(source.stories) ? source.stories.map(normalizeStory) : []);
  state.speakingTopics = Array.isArray(source.speakingTopics) ? source.speakingTopics.map(item => Object.assign({}, item)) : [];
  state.settings = Object.assign({}, DEFAULT_SETTINGS, source.settings || {});
  state.settings.planning = normalizePlanning(source.settings?.planning, source.settings?.dailyMinutes);
  state.settings.vocabulary = normalizeVocabularyPreferences(source.settings?.vocabulary);
  state.settings.days = Array.isArray(state.settings.days) && state.settings.days.length ? state.settings.days.map(Number) : clone(DEFAULT_SETTINGS.days);
  if (!['writing', 'speaking', 'reading', 'listening'].includes(state.settings.activeSkill)) state.settings.activeSkill = 'writing';
  if (!['writing', 'speaking', 'reading', 'listening', 'mixed'].includes(state.settings.skillMix)) state.settings.skillMix = 'mixed';
  if (!['balanced', 'part1', 'part2', 'part3'].includes(state.settings.speakingFocus)) state.settings.speakingFocus = 'balanced';
  if (state.settings.examTrack !== undefined && !['academic', 'general-training'].includes(state.settings.examTrack)) {
    state.settings.examTrack = 'academic';
  }
  return state;
}

export function createAttempt(state, input, deps) {
  const services = Object.assign({ id: () => makeId('session'), now: nowIso }, deps || {});
  const attempt = {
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
    ...(input.promptKey ? { promptKey: String(input.promptKey), promptText: String(input.promptText || ''), promptIndex: Number.isInteger(input.promptIndex) ? input.promptIndex : 0 } : {}),
    practiceMode: PRACTICE_MODES.includes(input.practiceMode) ? input.practiceMode : 'full',
    targetErrorIds: Array.isArray(input.targetErrorIds)
      ? input.targetErrorIds.map(value => String(value)).filter(Boolean)
      : [],
  };
  state.sessions.push(attempt);
  collectVocabularyProduction(state, attempt);
  return attempt;
}
