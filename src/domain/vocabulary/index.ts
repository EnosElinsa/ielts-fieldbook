import { learningTask } from './content';
import { isVocabularyPracticeReference } from './readiness';
import { resolveVocabularyLearningContext } from './context';
import { createVocabularyMasteryIndex, getVocabularyFailureCounts, getVocabularySliceVersion, touchVocabularySlice } from './mastery';
import { matchesVocabularySource, normalizeVocabularySource, normalizeVocabularySources } from './sources';
import { applyWrongEvidence } from './wrongRecovery';
import {
  vocabularyLists,
  VOCABULARY_MODES,
  VOCABULARY_DIMENSIONS,
  english,
  englishList,
  normalizeAnswer,
  vocabularyKey,
  validTime,
  ensureStore,
  ensureLearning,
  addVocabularyItemRuntime,
  normalizeVocabularyCollectionsRuntime,
  migrateLegacyVocabulary as migrateLegacyVocabularyRuntime,
  recordVocabularyEvidence,
  termOccurs,
  collectVocabularyProduction,
  type AddVocabularyInput,
} from './stateRuntime';
export {
  vocabularyLists,
  VOCABULARY_MODES,
  VOCABULARY_DIMENSIONS,
  normalizeAnswer,
  vocabularyKey,
  recordVocabularyEvidence,
  termOccurs,
  collectVocabularyProduction,
};
export { createVocabularyMasteryIndex, deriveAutomaticStatusFromState, deriveProductiveUseStatus, getVocabularyMastery, vocabularyStatusSource } from './mastery';
export type { ProductiveUseStatus, VocabularyMastery, VocabularyMasteryIndex } from './mastery';
export { recommendedTargetRetention } from './preferences';
export { applyWrongEvidence } from './wrongRecovery';
export { resolveVocabularyLearningContext, VOCABULARY_CONTEXT_VERSION } from './context';
export type { VocabularyLearningContext, VocabularyContextRequest, ResolvedVocabularyLearningContext } from './context';
import { createEmptyCard, fsrs, Rating, State, type Card } from 'ts-fsrs';
import { hashText, makeId, nowIso } from '../utils';
import { VOCABULARY_CATALOG } from './catalog';
import type { ReviewCard, ReviewQueueFilter, VocabularyDimension, VocabularyEntry, VocabularyEvidence, VocabularyMode, VocabularyResult, VocabularySense, VocabularySource, VocabularyState, VocabularyStatus, VocabularyStore } from './types';
export type * from './types';

const VOCABULARY_STATUSES: VocabularyStatus[] = ['new', 'unfamiliar', 'unstable', 'active', 'familiar', 'mastered'];
const LEECH_LAPSE_THRESHOLD = 5;
const modeDimensions: Record<VocabularyMode, VocabularyDimension[]> = {
  dictation: ['listening', 'spelling'], definition: ['meaning'], cloze: ['meaning', 'usage'], synonym: ['meaning'], distinction: ['meaning', 'usage'], production: ['usage'],
};
export const VOCABULARY_MODE_DIMENSIONS = modeDimensions;
const MIN_TARGET_RETENTION = 0.75;
const MAX_TARGET_RETENTION = 0.97;
const DEFAULT_TARGET_RETENTION = 0.9;
const MAX_INTERVAL_DAYS = 365;
const DAY_MS = 86_400_000;

function clampTargetRetention(value?: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_TARGET_RETENTION, Math.max(MIN_TARGET_RETENTION, value))
    : DEFAULT_TARGET_RETENTION;
}

function createVocabularyScheduler(requestRetention?: number) {
  return fsrs({ request_retention: clampTargetRetention(requestRetention), maximum_interval: MAX_INTERVAL_DAYS, enable_fuzz: false });
}

function fnv1a32(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function applySeededFuzz(card: Card, entryId: string, senseId: string, mode: VocabularyMode, previousReps: number, at: string) {
  const scheduledDays = Number(card.scheduled_days || 0);
  if (card.state !== State.Review || scheduledDays < 3) return;
  const u = mulberry32(fnv1a32(`${entryId}:${senseId}:${mode}:${previousReps}`))();
  const maxDelta = Math.max(1, Math.round(scheduledDays * 0.05));
  const minDays = Math.max(3, scheduledDays - maxDelta);
  const maxDays = Math.min(MAX_INTERVAL_DAYS, scheduledDays + maxDelta);
  const fuzzedDays = Math.min(maxDays, Math.max(minDays, Math.round(scheduledDays + (u * 2 - 1) * maxDelta)));
  card.scheduled_days = fuzzedDays;
  card.due = new Date(new Date(at).getTime() + fuzzedDays * DAY_MS);
}

export function isVocabularyLeech(state?: Partial<VocabularyState>, snapshot?: Partial<VocabularyStore>): boolean {
  if (!state) return false;
  const maxCardLapses = Object.values(state.cards || {}).reduce(
    (max, card) => Math.max(max, Number(card?.lapses || 0)),
    0,
  );
  if (state.leech) {
    if (state.leech.active) return true;
    return maxCardLapses >= (state.leech.lapses || 0) + 2;
  }
  if (maxCardLapses >= LEECH_LAPSE_THRESHOLD) return true;
  if (!state.wrong?.active) return false;
  const dimFailures = Object.values(state.dimensions || {}).reduce(
    (max, dim) => Math.max(max, Number(dim?.failures || 0)),
    0,
  );
  if (dimFailures >= LEECH_LAPSE_THRESHOLD) return true;
  if (!state.entryId || (!snapshot?.vocabularyEvidence && !snapshot?.vocabularyReviews)) return false;
  const { evidenceFailures, reviewFailures } = getVocabularyFailureCounts(
    snapshot.vocabularyEvidence,
    snapshot.vocabularyReviews,
    state.entryId,
    state.senseId,
  );
  const totalFailures = Math.max(dimFailures, evidenceFailures, reviewFailures);
  return totalFailures >= LEECH_LAPSE_THRESHOLD;
}

const findCatalogEntry = (key: string): VocabularyEntry | undefined =>
  VOCABULARY_CATALOG.entries.find(item => vocabularyKey(item.term) === key) as unknown as VocabularyEntry | undefined;

export function addVocabularyItem(
  state: Partial<VocabularyStore>,
  input: AddVocabularyInput,
  deps?: { now?: () => string; id?: () => string },
) {
  return addVocabularyItemRuntime(state, input, deps, findCatalogEntry);
}

const VALID_VOCABULARY_SKILLS = new Set<VocabularySource['skill']>(['writing', 'speaking', 'listening', 'reading']);

export function updateVocabularyItem(state: VocabularyStore, entryId: string, input: Partial<VocabularyEntry> & { skill?: VocabularySource['skill'] | ''; source?: string }) {
  const item = state.vocabulary.find(entry => entry.id === entryId); if (!item) return null;
  const term = input.term === undefined ? item.term : english(input.term);
  if (!term || state.vocabulary.some(entry => entry.id !== entryId && vocabularyKey(entry.term) === vocabularyKey(term))) return null;
  if ((input.meaning !== undefined && !english(input.meaning) && input.meaning.trim()) || (input.example !== undefined && !english(input.example) && input.example.trim())) return null;
  item.term = term;
  const first = item.senses[0];
  if (input.meaning !== undefined && first) first.definition = english(input.meaning);
  if (input.example !== undefined && first) first.example = english(input.example);
  item.meaning = first?.definition || ''; item.example = first?.example || '';
  if (input.tags !== undefined) item.tags = englishList(input.tags);
  if (input.category) item.category = input.category;
  if (input.senses) input.senses.forEach((raw, index) => {
    const sense = item.senses.find(s => s.id === raw.id) || item.senses[index];
    if (!sense) return;
    Object.assign(sense, { definition: english(raw.definition), example: english(raw.example), pos: english(raw.pos) || 'expression', collocations: raw.collocations===undefined?undefined:englishList(raw.collocations), usage: raw.usage===undefined?undefined:english(raw.usage), synonyms: raw.synonyms===undefined?undefined:englishList(raw.synonyms), antonyms: raw.antonyms===undefined?undefined:englishList(raw.antonyms), distinctions: raw.distinctions===undefined?undefined:englishList(raw.distinctions), ...(raw.source === undefined ? {} : { source: english(raw.source) }) });
  });
  if (input.sources !== undefined || input.skill !== undefined) {
    const baseSources = input.sources !== undefined
      ? normalizeVocabularySources(input.sources.map(raw => normalizeVocabularySource({ ...raw, context: english(raw.context), id: english(raw.id) || raw.type })))
      : item.sources;
    if (input.skill !== undefined) {
      const trimmedSkill = String(input.skill).trim() as VocabularySource['skill'];
      const nextSkill = VALID_VOCABULARY_SKILLS.has(trimmedSkill) ? trimmedSkill : undefined;
      if (baseSources.length) {
        item.sources = normalizeVocabularySources(baseSources.map(source => {
          if (nextSkill) return { ...source, skill: nextSkill };
          const { skill: _removed, ...rest } = source;
          return rest;
        }));
      } else if (nextSkill) {
        item.sources = [{ type: 'personal', id: 'manual', skill: nextSkill }];
      } else {
        item.sources = [];
      }
    } else {
      item.sources = baseSources;
    }
  }
  item.meaning = item.senses[0]?.definition || ''; item.example = item.senses[0]?.example || '';
  item.enrichmentPending = item.senses.every(s => !s.definition);
  item.updatedAt = nowIso();
  touchVocabularySlice(state.vocabulary);
  return item;
}

export function removeVocabularyItem(state: VocabularyStore, entryId: string) {
  const entry = state.vocabulary.find(item => item.id === entryId); if (!entry) return false;
  // Archive the item; evidence remains available to backups and source history.
  entry.tags = [...new Set(entry.tags.concat('archived'))]; entry.updatedAt = nowIso();
  touchVocabularySlice(state.vocabulary);
  return true;
}

export function restoreVocabularyItem(state: VocabularyStore, entryId: string): boolean {
  const entry = state.vocabulary.find(item => item.id === entryId);
  if (!entry) return false;
  entry.tags = (entry.tags || []).filter(tag => tag !== 'archived');
  entry.updatedAt = nowIso();
  touchVocabularySlice(state.vocabulary);
  return true;
}

export function setVocabularyManualStatus(state: VocabularyStore, entryId: string, status: VocabularyStatus | 'automatic', senseId?: string) {
  const entry = state.vocabulary.find(item => item.id === entryId); if (!entry || (status !== 'automatic' && !VOCABULARY_STATUSES.includes(status))) return null;
  const learning = ensureLearning(state, entry, senseId);
  learning.statusSource = status === 'automatic' ? 'automatic' : 'manual';
  if (status !== 'automatic') learning.manualStatus = status;
  learning.updatedAt = nowIso();
  touchVocabularySlice(state.vocabularyStates);
  return learning;
}

type RecordVocabularyReviewOptions = {
  requestRetention?: number;
  rating?: 'again' | 'hard' | 'good' | 'easy';
  usedHint?: boolean;
};

export function recordVocabularyReview(
  state: VocabularyStore,
  input: { entryId: string; senseId?: string; mode: VocabularyMode; result: VocabularyResult; response?: string; occurredAt?: string; durationMs?: number; skill?: VocabularySource['skill']; sourceType?: VocabularySource['type']; sourceId?: string; bookId?: string; unitId?: string; verification?: VocabularyEvidence['verification']; id?: string } & RecordVocabularyReviewOptions,
  options?: RecordVocabularyReviewOptions,
) {
  ensureStore(state);
  if (!VOCABULARY_MODES.includes(input.mode)) throw new Error('Unknown review mode.');
  const entry = state.vocabulary.find(item => item.id === input.entryId); if (!entry) throw new Error('Vocabulary entry not found.');
  const learning = ensureLearning(state, entry, input.senseId);
  const at = validTime(input.occurredAt); const id = input.id || makeId('review');
  if (state.vocabularyReviews.some(item => item.id === id)) return learning;
  const dimensions = modeDimensions[input.mode];
  dimensions.forEach(dimension => recordVocabularyEvidence(state, {
    ...input, id: `${id}:${dimension}`, senseId: learning.senseId, sourceType: input.sourceType || 'personal', sourceId: input.sourceId || id,
    dimension, occurredAt: at, scheduling: false, verification: input.verification || (input.mode === 'production' ? 'pending' : 'objective'),
  }));
  const result = input.result;
  if (result !== 'pending') {
    const card = learning.cards[input.mode] || createEmptyCard(new Date(at))!;
    const previousReps = Number(card.reps || 0);
    const hasActiveWrong = Boolean(learning.wrong?.active || learning.wrong?.modes?.[input.mode]?.active);
    const requestRetention = options?.requestRetention ?? input.requestRetention;
    const ratingOverride = options?.rating ?? input.rating;
    const usedHint = Boolean(options?.usedHint ?? input.usedHint);
    const durationMs = typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) ? input.durationMs : undefined;
    const easyThresholdMs = input.mode === 'dictation' || input.mode === 'production' ? 7000 : 4000;
    const isFluentEasy =
      result === 'success'
      && !usedHint
      && !hasActiveWrong
      && (ratingOverride === 'easy' || (ratingOverride === undefined && durationMs !== undefined && durationMs > 0 && durationMs <= easyThresholdMs));

    let grade = result === 'failure' ? Rating.Again : result === 'partial' ? Rating.Hard : Rating.Good;
    if (ratingOverride === 'again') grade = Rating.Again;
    else if (ratingOverride === 'hard') grade = Rating.Hard;
    else if (ratingOverride === 'good') grade = result === 'failure' ? Rating.Again : result === 'partial' ? Rating.Hard : Rating.Good;
    else if (isFluentEasy) grade = Rating.Easy;

    const next = createVocabularyScheduler(requestRetention).next(card, new Date(at), grade).card;
    applySeededFuzz(next, entry.id, learning.senseId, input.mode, previousReps, at);
    learning.cards[input.mode] = JSON.parse(JSON.stringify(next));
    dimensions.forEach(dimension => {
      const earliestDue = VOCABULARY_MODES
        .filter(mode => modeDimensions[mode].includes(dimension))
        .map(mode => {
          const due = learning.cards[mode]?.due;
          const ms = due instanceof Date ? due.getTime() : typeof due === 'string' || typeof due === 'number' ? Date.parse(String(due)) : NaN;
          return Number.isFinite(ms) ? ms : null;
        })
        .filter((ms): ms is number => ms !== null)
        .sort((a, b) => a - b)[0];
      if (earliestDue !== undefined) learning.dimensions[dimension].nextReviewAt = new Date(earliestDue).toISOString();
    });
    applyWrongEvidence(learning, input.mode, result, at);
    const maxCardLapses = Object.values(learning.cards || {}).reduce(
      (max, item) => Math.max(max, Number(item?.lapses || 0)),
      0,
    );
    const dimFailures = Object.values(learning.dimensions || {}).reduce(
      (max, dim) => Math.max(max, Number(dim?.failures || 0)),
      0,
    );
    const reviewFailures = state.vocabularyReviews.filter(
      row => row.entryId === entry.id && row.senseId === learning.senseId && row.result === 'failure',
    ).length + (result === 'failure' ? 1 : 0);
    const totalFailures = Math.max(maxCardLapses, dimFailures, reviewFailures);
    if ((input.mode === 'distinction' || input.mode === 'cloze') && result === 'success') {
      if (learning.leech || isVocabularyLeech(learning, state)) {
        learning.leech = {
          active: false,
          lapses: Math.max(learning.leech?.lapses || 0, totalFailures),
          detectedAt: learning.leech?.detectedAt || at,
          remediatedAt: at,
        };
      }
    } else if (result === 'failure') {
      const priorLapses = learning.leech?.lapses || 0;
      if (learning.leech && !learning.leech.active) {
        learning.leech = {
          active: true,
          lapses: Math.max(priorLapses + 1, totalFailures),
          detectedAt: learning.leech.detectedAt || at,
        };
      } else if (
        maxCardLapses >= LEECH_LAPSE_THRESHOLD
        || (learning.wrong?.active && totalFailures >= LEECH_LAPSE_THRESHOLD)
      ) {
        learning.leech = {
          active: true,
          lapses: totalFailures,
          detectedAt: learning.leech?.detectedAt || at,
        };
      }
    }
    learning.reviewCount += 1; learning.lastReviewedAt = at;
    learning.nextReviewAt = Object.values(learning.cards).map(card => String(card?.due || '')).filter(Boolean).sort()[0];
    if (input.mode === 'production' && input.verification === 'assessed' && result === 'success') {
      const production = learning.verifiedProduction || { successes: 0 };
      production.successes += 1; production.firstSuccessAt = production.firstSuccessAt || at; production.lastSuccessAt = at; learning.verifiedProduction = production;
    }
  }
  const response = english(input.response);
  const expected = normalizeAnswer(entry.term); const actual = normalizeAnswer(response);
  const errorType = input.mode === 'dictation' && result === 'failure' ? actual.length < expected.length ? 'missing letters' : actual.length > expected.length ? 'extra letters' : 'wrong letters or word form' : undefined;
  state.vocabularyReviews.push({ id, entryId: entry.id, senseId: learning.senseId, mode: input.mode, result, response, occurredAt: at, durationMs: input.durationMs, errorType, verification: input.verification, bookId: input.bookId, unitId: input.unitId, updatedAt: at });
  if (input.bookId && input.unitId && response.trim()) {
    let progress = state.wordbookProgress.find(p => p.bookId === input.bookId && p.unitId === input.unitId);
    if (!progress) { progress = { id: `wp-${hashText(`${input.bookId}:${input.unitId}`)}`, bookId: input.bookId, unitId: input.unitId, completedEntryIds: [], status: 'in_progress', updatedAt: at }; state.wordbookProgress.push(progress); }
    progress.completedEntryIds = [...new Set(progress.completedEntryIds.concat(entry.id))]; progress.updatedAt = at;
    touchVocabularySlice(state.wordbookProgress);
  }
  learning.updatedAt = at;
  touchVocabularySlice(state.vocabularyReviews);
  touchVocabularySlice(state.vocabularyStates);
  return learning;
}

// A supported question can use the generic prompt (no authored task).
// Use false for unsupported modes so the queue only builds a task once.
function reviewTask(entry: VocabularyEntry, sense: VocabularySense, mode: VocabularyMode) {
  if (!sense.definition.trim() || isVocabularyPracticeReference(entry.id, sense)) return false;
  const task = learningTask(entry, sense, mode);
  if (task) return task;
  if (mode === 'cloze' || mode === 'synonym') return false;
  if (mode === 'distinction' && !(sense.source === 'Personal note' && sense.synonyms?.length && sense.distinctions?.length)) return false;
  return undefined;
}

export function supportsMode(entry: VocabularyEntry, sense: VocabularySense, mode: VocabularyMode) {
  if (mode === 'definition') return Boolean(sense.definition.trim()) && !isVocabularyPracticeReference(entry.id, sense);
  return reviewTask(entry, sense, mode) !== false;
}

export function getVocabularyReviewQueue(state: Partial<VocabularyStore>, filter: ReviewQueueFilter = {}): ReviewCard[] {
  const at = new Date(filter.now || new Date()).getTime(); const cards: ReviewCard[] = [];
  const index = createVocabularyMasteryIndex(state);
  const modes = filter.mode ? [filter.mode] : filter.modes || VOCABULARY_MODES;
  const needsSchedule = filter.scheduledOnly || filter.dueOnly === true;
  (state.vocabulary || []).filter(entry => !entry.tags.includes('archived') && (!filter.entryId || entry.id === filter.entryId)).forEach(raw => {
    if (needsSchedule && !index.statesByEntryId.has(raw.id)) return;
    const resolved = resolveVocabularyLearningContext(raw, filter);
    const entry = resolved.entry;
    const selectedOnly = Boolean(filter.senseId || filter.bookId && filter.unitId);
    const senses = selectedOnly ? (resolved.sense ? [resolved.sense] : []) : entry.senses;
    senses.forEach(sense => {
      if (filter.senseId && sense.id !== filter.senseId) return;
      if (filter.scheduledOnly && (!raw.senses.some(saved => saved.id === sense.id) || !sense.definition.trim())) return;
      const sources = entry.sources.filter(s => matchesVocabularySource(s, filter, sense.id));
      if ((filter.bookId || filter.unitId || filter.skill || filter.sourceType || filter.sourceId) && !sources.length) return;
      const learning = index.statesByKey.get(`${entry.id}\0${sense.id}`);
      modes.forEach(mode => {
        if (filter.dimension && !modeDimensions[mode].includes(filter.dimension)) return;
        if (needsSchedule) {
          // Legacy progress has no mode identity. Preserve it as history, but do
          // not invent schedules for every practice mode from that one date.
          const due = learning?.cards[mode]?.due;
          if (!due || !Number.isFinite(due instanceof Date ? due.getTime() : Date.parse(String(due)))) return;
        }
        const dueAt = validTime(learning?.cards[mode]?.due || learning?.legacyProgress?.nextReviewAt || entry.createdAt);
        if (filter.dueOnly !== false && new Date(dueAt).getTime() > at) return;
        const task = reviewTask(entry, sense, mode);
        if (task === false) return;
        const cardContext = sense.id === resolved.sense?.id ? resolved.context : resolveVocabularyLearningContext(raw, { ...filter, senseId: sense.id }).context;
        const rawSchedule = learning?.cards[mode]?.due;
        const schedule = rawSchedule instanceof Date ? rawSchedule.toISOString() : typeof rawSchedule === 'string' ? rawSchedule : null;
        cards.push({ id: `${entry.id}:${sense.id}:${mode}`, entryId: entry.id, senseId: sense.id, entry, mode, dimension: modeDimensions[mode][0], dueAt, scheduledDueAt: schedule && Number.isFinite(Date.parse(schedule)) ? schedule : null, sources, task, contentVersion: resolved.contentVersion, context: cardContext });
      });
    });
  });
  return cards.sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id));
}

export function dueVocabulary(state: VocabularyStore, now?: string | Date, skill?: VocabularySource['skill']) {
  const ids = new Set(getVocabularyReviewQueue(state, { now, skill, dueOnly: true }).map(card => card.entryId));
  return state.vocabulary.filter(entry => ids.has(entry.id));
}

const EMPTY_WRONG_VOCABULARY: VocabularyEntry[] = [];
const EMPTY_WRONG_STATES: VocabularyState[] = [];
const EMPTY_WRONG_EVIDENCE: VocabularyEvidence[] = [];
const EMPTY_WRONG_REVIEWS: NonNullable<VocabularyStore['vocabularyReviews']> = [];

type ActiveWrongWordRow = VocabularyState & { entry: VocabularyEntry; learningState: VocabularyState };

const activeWrongCache = new WeakMap<
  readonly VocabularyEntry[],
  WeakMap<
    readonly VocabularyState[],
    WeakMap<
      readonly VocabularyEvidence[],
      WeakMap<readonly NonNullable<VocabularyStore['vocabularyReviews']>[number][], { signature: string; rows: ActiveWrongWordRow[] }>
    >
  >
>();

function getBaseActiveWrongWords(state: Partial<VocabularyStore>): ActiveWrongWordRow[] {
  const vocabulary = state?.vocabulary || EMPTY_WRONG_VOCABULARY;
  const vocabularyStates = state?.vocabularyStates || EMPTY_WRONG_STATES;
  const vocabularyEvidence = state?.vocabularyEvidence || EMPTY_WRONG_EVIDENCE;
  const vocabularyReviews = state?.vocabularyReviews || EMPTY_WRONG_REVIEWS;
  const signature = `${vocabulary.length}:${getVocabularySliceVersion(vocabulary)}|${vocabularyStates.length}:${getVocabularySliceVersion(vocabularyStates)}|${vocabularyEvidence.length}:${getVocabularySliceVersion(vocabularyEvidence)}|${vocabularyReviews.length}:${getVocabularySliceVersion(vocabularyReviews)}`;

  let byStates = activeWrongCache.get(vocabulary);
  if (!byStates) {
    byStates = new WeakMap();
    activeWrongCache.set(vocabulary, byStates);
  }
  let byEvidence = byStates.get(vocabularyStates);
  if (!byEvidence) {
    byEvidence = new WeakMap();
    byStates.set(vocabularyStates, byEvidence);
  }
  let byReviews = byEvidence.get(vocabularyEvidence);
  if (!byReviews) {
    byReviews = new WeakMap();
    byEvidence.set(vocabularyEvidence, byReviews);
  }
  const existing = byReviews.get(vocabularyReviews);
  if (existing && existing.signature === signature) return existing.rows;

  const index = createVocabularyMasteryIndex(state);
  const rows: ActiveWrongWordRow[] = [];
  for (const learning of vocabularyStates) {
    if (!learning.wrong?.active) continue;
    const entry = index.entriesById.get(learning.entryId);
    if (!entry || entry.tags.includes('archived')) continue;
    rows.push({ ...learning, entry, learningState: learning });
  }
  rows.sort((a, b) => (b.wrong.lastFailureAt || '').localeCompare(a.wrong.lastFailureAt || ''));
  byReviews.set(vocabularyReviews, { signature, rows });
  return rows;
}

export function getActiveWrongWords(state: Partial<VocabularyStore>, filter: ReviewQueueFilter = {}) {
  const base = getBaseActiveWrongWords(state);
  if (!filter.mode && !filter.dimension && !filter.bookId && !filter.unitId && !filter.skill && !filter.sourceType && !filter.sourceId) {
    return base;
  }
  return base.filter(row => {
    const learning = row.learningState;
    if (filter.mode && !learning.wrong.modes[filter.mode]?.active) return false;
    if (filter.dimension && !Object.entries(learning.wrong.modes).some(([mode, wrong]) => wrong?.active && modeDimensions[mode as VocabularyMode].includes(filter.dimension!))) return false;
    if ((filter.bookId || filter.unitId || filter.skill || filter.sourceType || filter.sourceId) && !row.entry.sources.some(s => matchesVocabularySource(s, filter, learning.senseId))) return false;
    return true;
  });
}

export function recordAudioActivity(state: VocabularyStore, entryId: string, occurredAt?: string) {
  if (!state.vocabulary.some(e => e.id === entryId)) return null;
  const at = validTime(occurredAt); const item = { id: makeId('audio-activity'), entryId, mode: 'audio' as const, occurredAt: at, updatedAt: at }; state.vocabularyActivities.push(item); return item;
}

export function enrollWordbook(state: VocabularyStore, bookId: string) {
  ensureStore(state);
  const book = VOCABULARY_CATALOG.books.find(b => b.id === bookId); if (!book) return null;
  if (!state.wordbookEnrollments.some(row => row.bookId === bookId)) state.wordbookEnrollments.push({ id: `enroll-${bookId}`, bookId, updatedAt: nowIso() });
  // Whole-book enrolment can contain thousands of words. Index this operation
  // locally so each addition avoids rescanning the catalog and the account.
  const catalog = new Map(VOCABULARY_CATALOG.entries.map(entry => [entry.id, entry]));
  const byTerm = new Map(state.vocabulary.map(entry => [vocabularyKey(entry.term), entry]));
  const usedIds = new Set(state.vocabulary.map(entry => entry.id));
  const stateKeys = new Set(state.vocabularyStates.map(row => JSON.stringify([row.entryId, row.senseId])));
  const prepared = new Map<string, VocabularyEntry>();
  for (const { bookId: memberBook, unitId, entryId } of VOCABULARY_CATALOG.memberships) {
    if (memberBook !== bookId) continue;
    const raw = catalog.get(entryId);
    if (!raw) continue;
    let item = prepared.get(entryId);
    if (!item) {
      const key = vocabularyKey(raw.term);
      const saved = byTerm.get(key);
      let id = saved?.id ?? raw.id;
      if (!saved) {
        let suffix = 1;
        while (usedIds.has(id)) id = `${raw.id}-${suffix++}`;
      }
      // Use the same field sanitisation and initial learning records as a
      // single addition. A private scope prevents any edits to saved senses.
      const scratch: Partial<VocabularyStore> = {};
      const { item: fresh } = addVocabularyItemRuntime(scratch, { ...raw, id, sources: [] }, undefined, () => raw as VocabularyEntry);
      if (!fresh) continue;
      fresh.sources = [];
      if (!saved) {
        item = fresh;
        byTerm.set(key, item);
        usedIds.add(id);
        state.vocabulary.push(item);
      } else {
        item = saved;
        // A shared ID may have a newer lesson or a deliberately cleared note.
        // Only append genuinely absent meanings. Keep the learner's primary.
        for (const sense of fresh.senses) {
          if (!saved.senses.some(row => row.id === sense.id)) saved.senses.push(sense);
        }
        saved.tags = [...new Set([...saved.tags, ...fresh.tags])];
        saved.enrichmentPending = saved.senses.every(sense => !sense.definition);
        saved.updatedAt = fresh.updatedAt;
      }
      for (const row of scratch.vocabularyStates || []) {
        const identity = JSON.stringify([row.entryId, row.senseId]);
        if (stateKeys.has(identity)) continue;
        stateKeys.add(identity);
        state.vocabularyStates.push(row);
      }
      prepared.set(entryId, item);
    }
    // The membership is attached to the word. Its current group lesson may
    // select a different sense than the catalogue's first dictionary meaning.
    const source: VocabularySource = { type: 'wordbook', id: `${bookId}:${unitId}:${entryId}`, bookId, unitId, skill: book.skill };
    if (!item.sources.some(row => row.type === 'wordbook' && row.bookId === bookId && row.unitId === unitId && !row.senseId)) {
      item.sources.push(source);
    }
  }
  touchVocabularySlice(state.vocabulary);
  touchVocabularySlice(state.vocabularyStates);
  return book;
}

export function normalizeVocabularyCollections(source: Partial<VocabularyStore>): VocabularyStore {
  return normalizeVocabularyCollectionsRuntime(source, findCatalogEntry);
}

export function migrateLegacyVocabulary(source: Partial<VocabularyStore> & { lexicon?: Record<string, unknown>[] }): VocabularyStore {
  return migrateLegacyVocabularyRuntime(source, findCatalogEntry);
}

function normalizeQuoteText(value: unknown): string {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function syncProductionVocabularyEvidence(state: VocabularyStore, assessment: { id: string; date: string; vocabularyEvidenceRows?: { term: string; result: string; evidence: string }[] }, attempt: { id: string; essay: string; skill?: VocabularySource['skill']; vocabularyTargets?: { entryId: string; senseId: string; term: string; definition?: string }[] }) {
  const normalizedEssay = normalizeQuoteText(attempt.essay).toLocaleLowerCase('en');
  (assessment.vocabularyEvidenceRows || []).forEach(row => {
    const target = attempt.vocabularyTargets?.find(target => normalizeAnswer(target.term) === normalizeAnswer(row.term));
    const quote = row.evidence.trim();
    const normalizedQuote = normalizeQuoteText(quote);
    if (!target || !normalizedQuote || !normalizedEssay.includes(normalizedQuote.toLocaleLowerCase('en')) || !['success', 'partial', 'failure'].includes(row.result)) return;
    const sense = state.vocabulary.find(entry => entry.id === target.entryId)?.senses.find(item =>
      item.id === target.senseId && item.definition === target.definition);
    if (!termOccurs(normalizedQuote, target.term, sense?.pos, target.definition)) return;
    recordVocabularyReview(state, { id: `assessed:${assessment.id}:${target.entryId}`, entryId: target.entryId, senseId: target.senseId, skill: attempt.skill || 'writing', mode: 'production', result: row.result as VocabularyResult, response: quote, sourceType: 'assessment', sourceId: assessment.id, occurredAt: assessment.date, verification: 'assessed' });
  });
}

export function parseVocabularySuggestions(text: string) {
  return text.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('|')).map(line => line.split('|').slice(1, -1).map(cell => cell.trim())).filter(cells => cells.length >= 5 && cells[0] && !/^[-:]+$/.test(cells[0]) && !/^(type|category|\u7c7b\u578b)$/i.test(cells[0])).map(cells => ({ category: ['word', 'phrase', 'sentence'].includes(cells[0].toLowerCase()) ? cells[0].toLowerCase() : 'phrase', term: english(cells[1]), meaning: english(cells[2]), example: english(cells[3]), tags: englishList(cells[4]) })).filter(item => item.term);
}
