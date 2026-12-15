import { learningTask } from './content';
import { isVocabularyPracticeReference } from './readiness';
import { resolveVocabularyLearningContext } from './context';
import { createVocabularyMasteryIndex, getVocabularySliceVersion, touchVocabularySlice, vocabularyStatusSource } from './mastery';
import { matchesVocabularySource, vocabularySourceKey, normalizeVocabularySource, normalizeVocabularySources } from './sources';
import { matchesDictationSpelling } from './spelling';
import { regularWordForms } from './wordForms';
import { applyWrongEvidence } from './wrongRecovery';
export { createVocabularyMasteryIndex, deriveAutomaticStatusFromState, deriveProductiveUseStatus, getVocabularyMastery, vocabularyStatusSource } from './mastery';
export type { ProductiveUseStatus, VocabularyMastery, VocabularyMasteryIndex } from './mastery';
export { recommendedTargetRetention } from './preferences';
export { applyWrongEvidence } from './wrongRecovery';
export { resolveVocabularyLearningContext, VOCABULARY_CONTEXT_VERSION } from './context';
export type { VocabularyLearningContext, VocabularyContextRequest, ResolvedVocabularyLearningContext } from './context';
import { createEmptyCard, fsrs, Rating, State, type Card } from 'ts-fsrs';
import { hashText, makeId, nowIso } from '../utils';
import { VOCABULARY_CATALOG } from './catalog';
import type { DimensionState, ReviewCard, ReviewQueueFilter, VocabularyDimension, VocabularyEntry, VocabularyEvidence, VocabularyMode, VocabularyResult, VocabularySense, VocabularySource, VocabularyState, VocabularyStatus, VocabularyStore } from './types';
export type * from './types';

export const vocabularyLists = ['vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularyImportBatches'] as const;
export const VOCABULARY_MODES: VocabularyMode[] = ['dictation', 'definition', 'cloze', 'synonym', 'distinction', 'production'];
export const VOCABULARY_DIMENSIONS: VocabularyDimension[] = ['meaning', 'listening', 'spelling', 'usage'];
export const VOCABULARY_STATUSES: VocabularyStatus[] = ['new', 'unfamiliar', 'unstable', 'active', 'familiar', 'mastered'];
export const LEECH_LAPSE_THRESHOLD = 5;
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

export function createVocabularyScheduler(requestRetention?: number) {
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
  const dimFailures = Object.values(state.dimensions || {}).reduce(
    (max, dim) => Math.max(max, Number(dim?.failures || 0)),
    0,
  );
  let evidenceFailures = 0;
  if (snapshot?.vocabularyEvidence && state.entryId) {
    const seenEvidenceReviews = new Set<string>();
    for (const event of snapshot.vocabularyEvidence) {
      if (
        event.entryId !== state.entryId
        || (event.senseId && state.senseId && event.senseId !== state.senseId)
        || event.result !== 'failure'
      ) {
        continue;
      }
      const suffix = `:${event.dimension}`;
      const reviewKey = event.id
        ? (event.id.endsWith(suffix) ? event.id.slice(0, -suffix.length) : event.id)
        : `${event.sessionId || event.sourceId || ''}:${event.mode}:${event.occurredAt}`;
      seenEvidenceReviews.add(reviewKey);
    }
    evidenceFailures = seenEvidenceReviews.size;
  }
  const reviewFailures = snapshot?.vocabularyReviews && state.entryId
    ? snapshot.vocabularyReviews.filter(
        review =>
          review.entryId === state.entryId
          && (!state.senseId || review.senseId === state.senseId)
          && review.result === 'failure',
      ).length
    : 0;
  const totalFailures = Math.max(dimFailures, evidenceFailures, reviewFailures);
  return Boolean(state.wrong?.active && totalFailures >= LEECH_LAPSE_THRESHOLD);
}
const han = /[\u3400-\u9fff\uf900-\ufaff]/u;
const english = (value: unknown) => typeof value === 'string' && !han.test(value) ? value.trim() : '';
const englishList = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.map(english).filter(Boolean))] : typeof value === 'string' ? value.split(/[;,]/).map(english).filter(Boolean) : [];
export function normalizeAnswer(value: unknown) { return String(value || '').normalize('NFKC').trim().toLocaleLowerCase('en').replace(/[\u2018\u2019]/g, "'").replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, ' '); }
export function vocabularyKey(term: unknown) { return normalizeAnswer(term); }
function validTime(value: unknown, fallback = nowIso()) { const date = new Date(String(value || '')); return Number.isNaN(date.getTime()) ? fallback : date.toISOString(); }

function ensureStore(state: Partial<VocabularyStore>): asserts state is VocabularyStore {
  vocabularyLists.forEach(key => { if (!Array.isArray(state[key])) Object.assign(state, { [key]: [] }); });
}
function freshDimension(): DimensionState { return { successes: 0, failures: 0, partials: 0 }; }
function ensureLearning(state: VocabularyStore, entry: VocabularyEntry, senseId?: string): VocabularyState {
  const sense = entry.senses.find(item => item.id === senseId) || entry.senses[0];
  const existing = state.vocabularyStates.find(item => item.entryId === entry.id && item.senseId === sense.id);
  if (existing) return existing;
  const learning: VocabularyState = {
    id: `vs-${hashText(`${entry.id}:${sense.id}`)}`, entryId: entry.id, senseId: sense.id, manualStatus: 'new', statusSource: 'automatic',
    dimensions: { meaning: freshDimension(), listening: freshDimension(), spelling: freshDimension(), usage: freshDimension() },
    cards: {}, wrong: { active: false, successesSinceFailure: 0, modes: {} }, reviewCount: 0, updatedAt: nowIso(),
  };
  state.vocabularyStates.push(learning);
  touchVocabularySlice(state.vocabularyStates);
  return learning;
}

export function addVocabularyItem(state: Partial<VocabularyStore>, input: Partial<VocabularyEntry> & { skill?: VocabularySource['skill']; source?: string; meaning?: string; sourceId?: string; sourceType?: VocabularySource['type']; senseId?: string }, deps?: { now?: () => string; id?: () => string }) {
  ensureStore(state);
  const term = english(input.term);
  if (!term) return { item: null, duplicate: false, invalid: true, reason: 'Enter an English word, expression, or pattern.' };
  const key = vocabularyKey(term);
  const catalog = VOCABULARY_CATALOG.entries.find(item => vocabularyKey(item.term) === key) as unknown as VocabularyEntry | undefined;
  const timestamp = (deps?.now || nowIso)();
  let item = state.vocabulary.find(entry => vocabularyKey(entry.term) === key);
  const duplicate = Boolean(item);
  if (!item) {
    const preferredId = input.id || catalog?.id || `ve-${hashText(key)}`;
    let entryId = preferredId; let suffix = 1;
    while (state.vocabulary.some(entry => entry.id === entryId)) entryId = `${preferredId}-${suffix++}`;
    item = {
      id: entryId, term: catalog?.term || term,
      category: input.category || catalog?.category || (term.includes(' ') ? 'phrase' : 'word'),
      meaning: '', example: '', tags: [], sources: [], senses: [], createdAt: timestamp, updatedAt: timestamp,
      ...(catalog?.pronunciation ? { pronunciation: structuredClone(catalog.pronunciation) } : {}),
    };
    state.vocabulary.push(item);
  }
  const definition = english(input.meaning);
  let senses: Partial<VocabularySense>[] = input.senses?.length ? input.senses : definition ? [{ id: input.senseId, definition, example: english(input.example), pos: 'expression', source: 'Personal note' }] : catalog?.senses || [];
  if (!senses.length && !item.senses.length) senses = [{ definition: '', example: english(input.example), pos: 'expression' }];
  const addedSenseIds: string[] = [];
  const senseAliases = new Map<string, string>();
  senses.forEach(raw => {
    const cleaned = english(raw.definition);
    let sense = item!.senses.find(current => normalizeAnswer(current.definition) === normalizeAnswer(cleaned));
    if (!sense && item!.senses.length === 1 && !item!.senses[0].definition && cleaned) {
      sense = item!.senses[0];
      Object.assign(sense, { definition: cleaned, example: english(raw.example), pos: english(raw.pos) || 'expression', collocations: raw.collocations===undefined?undefined:englishList(raw.collocations), usage: raw.usage===undefined?undefined:english(raw.usage), synonyms: raw.synonyms===undefined?undefined:englishList(raw.synonyms), antonyms: raw.antonyms===undefined?undefined:englishList(raw.antonyms), distinctions: raw.distinctions===undefined?undefined:englishList(raw.distinctions), source: english(raw.source) || 'Personal note', license: english(raw.license), attribution: english(raw.attribution), sourceUrl: english(raw.sourceUrl) });
    }
    if (!sense) {
      const requestedId = english(raw.id);
      let senseId = requestedId || `sense-${hashText(`${key}:${normalizeAnswer(cleaned)}`)}`;
      if (item!.senses.some(current => current.id === senseId && normalizeAnswer(current.definition) !== normalizeAnswer(cleaned))) senseId = `${senseId}-${hashText(normalizeAnswer(cleaned)).slice(0, 8)}`;
      sense = {
        id: senseId, definition: cleaned,
        example: english(raw.example), pos: english(raw.pos) || 'expression',
        collocations: raw.collocations===undefined?undefined:englishList(raw.collocations), synonyms: raw.synonyms===undefined?undefined:englishList(raw.synonyms), antonyms: raw.antonyms===undefined?undefined:englishList(raw.antonyms), distinctions: raw.distinctions===undefined?undefined:englishList(raw.distinctions),
        usage: raw.usage===undefined?undefined:english(raw.usage), source: english(raw.source) || 'Personal note', license: english(raw.license), attribution: english(raw.attribution), sourceUrl: english(raw.sourceUrl),
      };
      item!.senses.push(sense);
    } else if (!sense.example && english(raw.example)) sense.example = english(raw.example);
    if (cleaned && !sense.definition) sense.definition = cleaned;
    addedSenseIds.push(sense.id);
    if (raw.id) senseAliases.set(raw.id, sense.id);
    ensureLearning(state, item!, sense.id);
  });
  item.meaning = item.senses[0]?.definition || '';
  item.example = item.senses[0]?.example || english(input.example) || item.example;
  item.enrichmentPending = item.senses.every(sense => !sense.definition);
  item.tags = [...new Set(item.tags.concat(englishList(input.tags)))];
  const sources: VocabularySource[] = input.sources?.length ? input.sources : [{ type: input.sourceType || input.skill || 'personal', id: english(input.sourceId || input.source) || 'personal', ...(input.skill ? { skill: input.skill } : {}) }];
  sources.forEach(raw => {
    const sourceSenseId = (raw.senseId ? senseAliases.get(raw.senseId) || raw.senseId : undefined) || (addedSenseIds.length === 1 ? addedSenseIds[0] : input.senseId);
    const source = normalizeVocabularySource({ ...raw, context: english(raw.context), id: english(raw.id) || raw.type, ...(sourceSenseId ? { senseId: sourceSenseId } : {}) });
    if (!item!.sources.some(current => vocabularySourceKey(current) === vocabularySourceKey(source))) item!.sources.push(source);
  });
  item.updatedAt = timestamp;
  senses.forEach(raw => {
    const sense = item!.senses.find(s => s.id === raw.id || normalizeAnswer(s.definition) === normalizeAnswer(raw.definition));
    if (!sense) return;
    if (raw.distinctionTask && english(raw.distinctionTask.prompt) && english(raw.distinctionTask.answer)) sense.distinctionTask = { prompt: english(raw.distinctionTask.prompt), answer: english(raw.distinctionTask.answer), options: englishList(raw.distinctionTask.options), explanation: english(raw.distinctionTask.explanation) };
    if (raw.wordFamily) sense.wordFamily = englishList(raw.wordFamily);
    if (raw.register) sense.register = english(raw.register);
    if (raw.editorial) sense.editorial = { source: english(raw.editorial.source), license: english(raw.editorial.license), attribution: english(raw.editorial.attribution),
      ...(raw.editorial.sourceUrl && raw.editorial.example ? {sourceUrl: english(raw.editorial.sourceUrl), example: english(raw.editorial.example)} : {}) };
  });
  if (input.pronunciation && !Array.isArray(input.pronunciation)) item.pronunciation = { ipa: english(input.pronunciation.ipa), uk: english(input.pronunciation.uk), us: english(input.pronunciation.us) };
  touchVocabularySlice(state.vocabulary);
  touchVocabularySlice(state.vocabularyStates);
  return { item, duplicate, invalid: false };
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

export function recordVocabularyEvidence(state: Partial<VocabularyStore>, input: VocabularyEvidence) {
  ensureStore(state);
  if (!VOCABULARY_MODES.includes(input.mode) || !VOCABULARY_DIMENSIONS.includes(input.dimension) || !['success', 'partial', 'failure', 'pending'].includes(input.result)) throw new Error('Invalid vocabulary evidence.');
  const entry = state.vocabulary.find(item => item.id === input.entryId); if (!entry) throw new Error('Vocabulary entry not found.');
  if (Number.isNaN(new Date(input.occurredAt).getTime())) throw new Error('Evidence needs a valid date.');
  if (input.senseId && !entry.senses.some(sense => sense.id === input.senseId)) throw new Error('Vocabulary sense not found.');
  const learning = ensureLearning(state, entry, input.senseId);
  if (input.id && state.vocabularyEvidence.some(item => item.id === input.id)) return learning;
  const event: VocabularyEvidence = { ...input, id: input.id || makeId('evidence'), senseId: learning.senseId, occurredAt: new Date(input.occurredAt).toISOString(), response: english(input.response), context: english(input.context) };
  state.vocabularyEvidence.push(event);
  if (event.result !== 'pending') {
    const dim = learning.dimensions[input.dimension];
    if (event.result === 'success') { dim.successes += 1; dim.firstSuccessAt = dim.firstSuccessAt || event.occurredAt; dim.lastSuccessAt = event.occurredAt; }
    if (event.result === 'failure') dim.failures += 1;
    if (event.result === 'partial') dim.partials += 1;
    if (input.scheduling !== false) applyWrongEvidence(learning, input.mode, input.result, event.occurredAt);
  }
  const source: VocabularySource = { type: input.sourceType, id: input.sourceId, skill: input.skill, bookId: input.bookId, unitId: input.unitId, senseId: learning.senseId, context: english(input.context) };
  if (!entry.sources.some(s => s.type === source.type && s.id === source.id && s.senseId === source.senseId)) entry.sources.push(source);
  learning.updatedAt = event.occurredAt;
  touchVocabularySlice(state.vocabularyEvidence);
  touchVocabularySlice(state.vocabularyStates);
  touchVocabularySlice(state.vocabulary);
  return learning;
}

export type RecordVocabularyReviewOptions = {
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

export function supportsMode(entry: VocabularyEntry, sense: VocabularySense, mode: VocabularyMode) {
  if (!sense.definition.trim()) return false;
  if (isVocabularyPracticeReference(entry.id, sense)) return false;
  if (mode === 'definition') return Boolean(sense.definition);
  if (mode === 'cloze' || mode === 'synonym') return Boolean(learningTask(entry, sense, mode));
  if (mode === 'distinction') return Boolean(learningTask(entry, sense, mode) || (sense.source === 'Personal note' && sense.synonyms?.length && sense.distinctions?.length));
  return true;
}
export function getVocabularyReviewQueue(state: Partial<VocabularyStore>, filter: ReviewQueueFilter = {}): ReviewCard[] {
  const at = new Date(filter.now || new Date()).getTime(); const cards: ReviewCard[] = [];
  const index = createVocabularyMasteryIndex(state);
  (state.vocabulary || []).filter(entry => !entry.tags.includes('archived') && (!filter.entryId || entry.id === filter.entryId)).forEach(raw => {
    const resolved = resolveVocabularyLearningContext(raw, filter);
    const entry = resolved.entry;
    const selectedOnly = Boolean(filter.senseId || filter.bookId && filter.unitId);
    const senses = selectedOnly ? (resolved.sense ? [resolved.sense] : []) : entry.senses;
    senses.forEach(sense => {
    if (filter.senseId && sense.id !== filter.senseId) return;
    if (filter.scheduledOnly && (!raw.senses.some(saved=>saved.id===sense.id) || !sense.definition.trim())) return;
    const sources = entry.sources.filter(s => matchesVocabularySource(s, filter, sense.id));
    if ((filter.bookId || filter.unitId || filter.skill || filter.sourceType || filter.sourceId) && !sources.length) return;
    const learning = index.statesByKey.get(`${entry.id}\0${sense.id}`);
    const modes = filter.mode ? [filter.mode] : filter.modes || VOCABULARY_MODES;
    modes.forEach(mode => {
      if (!supportsMode(entry, sense, mode) || (filter.dimension && !modeDimensions[mode].includes(filter.dimension))) return;
      if (filter.scheduledOnly || filter.dueOnly === true) {
        // Legacy progress has no mode identity. Preserve it as history, but do
        // not invent schedules for every practice mode from that one date.
        const due = learning?.cards[mode]?.due;
        if (!due || !Number.isFinite(due instanceof Date ? due.getTime() : Date.parse(String(due)))) return;
      }
      const dueAt = validTime(learning?.cards[mode]?.due || learning?.legacyProgress?.nextReviewAt || entry.createdAt);
      if (filter.dueOnly !== false && new Date(dueAt).getTime() > at) return;
      const cardContext = sense.id === resolved.sense?.id ? resolved.context : resolveVocabularyLearningContext(raw, { ...filter, senseId: sense.id }).context;
      const rawSchedule=learning?.cards[mode]?.due;
      const schedule=rawSchedule instanceof Date?rawSchedule.toISOString():typeof rawSchedule==='string'?rawSchedule:null;
      cards.push({ id: `${entry.id}:${sense.id}:${mode}`, entryId: entry.id, senseId: sense.id, entry, mode, dimension: modeDimensions[mode][0], dueAt, scheduledDueAt:schedule&&Number.isFinite(Date.parse(schedule))?schedule:null, sources, task: learningTask(entry, sense, mode), contentVersion: resolved.contentVersion, context: cardContext });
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
export function resolveWrongWord(state: VocabularyStore, entryId: string, reason: string, senseId?: string) {
  const entry = state.vocabulary.find(e => e.id === entryId); if (!entry) return null;
  const learning = ensureLearning(state, entry, senseId); const at = nowIso();
  Object.values(learning.wrong.modes).forEach(wrong => { if (wrong) { wrong.active = false; wrong.resolvedAt = at; } });
  Object.assign(learning.wrong, { active: false, resolvedAt: at, reason: english(reason) || 'Manually resolved' }); learning.updatedAt = at;
  touchVocabularySlice(state.vocabularyStates);
  return learning;
}
export function recordAudioActivity(state: VocabularyStore, entryId: string, occurredAt?: string) {
  if (!state.vocabulary.some(e => e.id === entryId)) return null;
  const at = validTime(occurredAt); const item = { id: makeId('audio-activity'), entryId, mode: 'audio' as const, occurredAt: at, updatedAt: at }; state.vocabularyActivities.push(item); return item;
}
export function enrollWordbook(state: VocabularyStore, bookId: string) {
  ensureStore(state);
  const book = VOCABULARY_CATALOG.books.find(b => b.id === bookId); if (!book) return null;
  if (!state.wordbookEnrollments.some(row => row.bookId === bookId)) state.wordbookEnrollments.push({ id: `enroll-${bookId}`, bookId, updatedAt: nowIso() });
  VOCABULARY_CATALOG.memberships.filter(m => m.bookId === bookId).forEach(membership => {
    const entry = VOCABULARY_CATALOG.entries.find(e => e.id === membership.entryId); if (!entry) return;
    addVocabularyItem(state, { ...(entry as unknown as VocabularyEntry), sources: [{ type: 'wordbook', id: `${bookId}:${membership.unitId}:${entry.id}`, bookId, unitId: membership.unitId, skill: book.skill as VocabularySource['skill'] }] });
  });
  return book;
}
export function markWordbookUnitComplete(state: VocabularyStore, bookId: string, unitId: string) {
  const unit = VOCABULARY_CATALOG.units.find(u => u.id === unitId && u.bookId === bookId);
  if (!unit) return null;
  const entryIds: string[] = [...new Set([
    ...(unit.entryIds || []),
    ...VOCABULARY_CATALOG.memberships.filter(m => m.bookId === bookId && m.unitId === unitId).map(m => m.entryId),
    ...state.vocabulary.filter(e => e.sources.some(s => s.bookId === bookId && s.unitId === unitId)).map(e => e.id),
  ])];
  const progress = state.wordbookProgress.find(p => p.bookId === bookId && p.unitId === unitId);
  if (!entryIds.length || !progress || entryIds.some(id => !progress.completedEntryIds.includes(id))) return null;
  progress.status = 'completed'; progress.updatedAt = nowIso();
  touchVocabularySlice(state.wordbookProgress);
  return progress;
}

export function normalizeVocabularyCollections(source: Partial<VocabularyStore>): VocabularyStore {
  const data = {} as VocabularyStore;
  vocabularyLists.forEach(key => Object.assign(data, { [key]: Array.isArray(source[key]) ? structuredClone(source[key]) : [] }));
  const raw = data.vocabulary; data.vocabulary = []; const states = data.vocabularyStates; data.vocabularyStates = [];
  const ids=new Set();const terms=new Set();
  const canonical=raw.every(entry=>{
    const key=vocabularyKey(entry.term);
    if(!entry.id||!english(entry.term)||ids.has(entry.id)||terms.has(key)||!entry.senses?.length||new Set(entry.senses.map(s=>s.id)).size!==entry.senses.length)return false;
    ids.add(entry.id);terms.add(key);return true;
  });
  if(canonical){
    data.vocabulary=raw.map(entry=>({...entry,term:english(entry.term),tags:englishList(entry.tags),sources:normalizeVocabularySources((entry.sources||[]).map(source=>({...source,context:english(source.context)}))),senses:entry.senses.map(sense=>({...sense,definition:english(sense.definition),example:english(sense.example),pos:english(sense.pos)||'expression',collocations:sense.collocations===undefined?undefined:englishList(sense.collocations),usage:sense.usage===undefined?undefined:english(sense.usage),synonyms:sense.synonyms===undefined?undefined:englishList(sense.synonyms),antonyms:sense.antonyms===undefined?undefined:englishList(sense.antonyms),distinctions:sense.distinctions===undefined?undefined:englishList(sense.distinctions),wordFamily:sense.wordFamily === undefined ? undefined : englishList(sense.wordFamily),register:sense.register === undefined ? undefined : english(sense.register),source:english(sense.source),license:english(sense.license)})),meaning:english(entry.senses[0].definition),example:english(entry.senses[0].example)}));
    const prior=new Map(states.map(learning=>[`${learning.entryId}:${learning.senseId}`,learning]));
    data.vocabulary.forEach(entry=>entry.senses.forEach(sense=>{
      const existing=prior.get(`${entry.id}:${sense.id}`);
      data.vocabularyStates.push({id:existing?.id||`vs-${hashText(`${entry.id}:${sense.id}`)}`,entryId:entry.id,senseId:sense.id,manualStatus:existing?.manualStatus||'new',dimensions:Object.fromEntries(VOCABULARY_DIMENSIONS.map(d=>[d,{...freshDimension(),...existing?.dimensions?.[d]}])) as VocabularyState['dimensions'],cards:existing?.cards||{},wrong:Object.assign({active:false,successesSinceFailure:0,modes:{}},existing?.wrong),reviewCount:existing?.reviewCount||0,updatedAt:existing?.updatedAt||entry.updatedAt||nowIso(),...existing});
      data.vocabularyStates[data.vocabularyStates.length - 1].statusSource = vocabularyStatusSource(existing);
    }));
    data.vocabularyEvidence=data.vocabularyEvidence.map(event=>({...event,response:english(event.response),context:english(event.context)}));
    data.vocabularyReviews=data.vocabularyReviews.map(review=>({...review,response:english(review.response)}));
    return data;
  }
  raw.forEach(entry => {
    const result = addVocabularyItem(data, entry);
    if (!result.item) return;
    result.item.createdAt = entry.createdAt || result.item.createdAt;
    result.item.updatedAt = entry.updatedAt || result.item.updatedAt;
    entry.senses?.forEach(sense => {
      const existing = states.find(s => s.entryId === entry.id && s.senseId === sense.id); if (!existing) return;
      const current = ensureLearning(data, result.item!, sense.id);
      Object.assign(current, existing, { entryId: result.item!.id });
      current.statusSource = vocabularyStatusSource(existing);
      current.dimensions = Object.fromEntries(VOCABULARY_DIMENSIONS.map(dimension => [dimension, { ...freshDimension(), ...existing.dimensions?.[dimension] }])) as VocabularyState['dimensions'];
      current.cards = existing.cards || {}; current.wrong = Object.assign({ active: false, successesSinceFailure: 0, modes: {} }, existing.wrong);
    });
  });
  data.vocabularyEvidence = data.vocabularyEvidence.map(event => ({ ...event, response: english(event.response), context: english(event.context) }));
  data.vocabularyReviews = data.vocabularyReviews.map(review => ({ ...review, response: english(review.response) }));
  return data;
}
export function migrateLegacyVocabulary(source: Partial<VocabularyStore> & { lexicon?: Record<string, unknown>[] }): VocabularyStore {
  const data = normalizeVocabularyCollections(source);
  (source.lexicon || []).forEach(old => {
    const result = addVocabularyItem(data, { term: english(old.term), category: old.category as VocabularyEntry['category'], meaning: english(old.meaning), example: english(old.example), tags: englishList(old.tags), skill: old.skill === 'speaking' ? 'speaking' : 'writing', source: english(old.source) || 'Legacy collection' });
    if (!result.item) return;
    const learning = ensureLearning(data, result.item);
    if (learning.legacyProgress) return;
    learning.reviewCount = Math.max(learning.reviewCount, Number(old.reviewCount || 0));
    learning.manualStatus = old.status === 'mastered' ? 'familiar' : old.status === 'learning' ? 'unstable' : 'new';
    learning.statusSource = learning.manualStatus === 'new' ? 'automatic' : 'manual';
    learning.nextReviewAt = old.nextReviewAt ? validTime(old.nextReviewAt) : undefined;
    learning.lastReviewedAt = old.lastReviewedAt ? validTime(old.lastReviewedAt) : undefined;
    learning.legacyProgress = { reviewCount: Number(old.reviewCount || 0), status: english(old.status), nextReviewAt: learning.nextReviewAt, lastReviewedAt: learning.lastReviewedAt };
  });
  return data;
}

const PRODUCTION_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'was', 'were', 'are', 'have', 'has', 'had', 'been',
  'will', 'would', 'can', 'could', 'may', 'might', 'into', 'onto', 'upon', 'about', 'over', 'under',
  'between', 'through', 'after', 'before', 'during', 'not', 'but', 'our', 'their', 'his', 'her', 'its',
  'you', 'they', 'she', 'some', 'such', 'more', 'most', 'very', 'than', 'then', 'when', 'where', 'which',
  'who', 'what', 'how', 'all', 'any', 'each', 'other', 'one', 'two', 'also', 'only',
]);

function contentTokens(text: string, exclude: Set<string>): string[] {
  return [...new Set((normalizeAnswer(text).match(/[a-z]{3,}/g) || []).filter(token => !PRODUCTION_STOPWORDS.has(token) && !exclude.has(token)))];
}

function selectProductionSense(entry: VocabularyEntry, attempt: { skill?: VocabularySource['skill']; essay: string }): VocabularySense | undefined {
  if (entry.senses.length <= 1) return entry.senses[0];
  const termTokens = new Set(normalizeAnswer(entry.term).match(/[a-z]+/g) || []);
  const essayTokens = new Set(contentTokens(attempt.essay, termTokens));
  let best = entry.senses[0];
  let bestScore = -1;
  for (const sense of entry.senses) {
    let score = 0;
    for (const collocation of sense.collocations || []) {
      if (collocation.trim() && termOccurs(attempt.essay, collocation, sense.pos)) score += 10 + collocation.trim().split(/\s+/).length;
    }
    for (const source of entry.sources || []) {
      if (source.senseId === sense.id) {
        if (attempt.skill && source.skill === attempt.skill) score += 5;
        if (source.context) {
          for (const token of contentTokens(source.context, termTokens)) {
            if (essayTokens.has(token)) score += 2;
          }
        }
      }
    }
    for (const token of contentTokens(sense.example || '', termTokens)) {
      if (essayTokens.has(token)) score += 3;
    }
    for (const token of contentTokens(sense.definition || '', termTokens)) {
      if (essayTokens.has(token)) score += 2;
    }
    for (const item of [...(sense.synonyms || []), ...(sense.wordFamily || [])]) {
      if (item.trim() && termOccurs(attempt.essay, item)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = sense;
    }
  }
  return best;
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

export function termOccurs(text: string, term: string, pos?: string) {
  const normalizedText = normalizeAnswer(text);
  const normalizedTerm = normalizeAnswer(term);
  if (!normalizedText || !normalizedTerm) return false;
  const forms = [normalizedTerm, ...regularWordForms(normalizedTerm, pos)];
  const escaped = forms.map(form => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  if (new RegExp(`(^|[^a-z])(?:${escaped})(?=$|[^a-z])`, 'i').test(normalizedText)) return true;
  const termParts = normalizedTerm.split(' ').filter(Boolean);
  if (!termParts.length) return false;
  const textTokens = normalizedText.match(/[a-z0-9]+(?:['-][a-z0-9]+)*/g) || [];
  if (textTokens.length < termParts.length) return false;
  if (termParts.length === 1) {
    const uniqueTokens = new Set(textTokens);
    for (const token of uniqueTokens) {
      if (forms.some(form => matchesDictationSpelling(form, token))) return true;
    }
    return false;
  }
  for (let i = 0; i <= textTokens.length - termParts.length; i += 1) {
    const phrase = textTokens.slice(i, i + termParts.length).join(' ');
    if (forms.some(form => matchesDictationSpelling(form, phrase))) return true;
  }
  return false;
}
export function collectVocabularyProduction(state: VocabularyStore, attempt: { id: string; skill?: VocabularySource['skill']; essay: string; date: string; vocabularyTargets?: unknown[] }) {
  ensureStore(state);
  const matches = state.vocabulary.filter(entry => !entry.tags.includes('archived') && termOccurs(attempt.essay, entry.term));
  const targets = matches.flatMap(entry => {
    const sense = selectProductionSense(entry, attempt);
    return sense ? [{ entryId: entry.id, senseId: sense.id, term: entry.term, definition: sense.definition }] : [];
  });
  attempt.vocabularyTargets = targets;
  targets.forEach(target => recordVocabularyEvidence(state, { id: `production:${attempt.id}:${target.entryId}`, entryId: target.entryId, senseId: target.senseId, skill: attempt.skill || 'writing', sourceType: attempt.skill || 'writing', sourceId: attempt.id, dimension: 'usage', mode: 'production', result: 'pending', response: attempt.essay, occurredAt: attempt.date, verification: 'pending' }));
  return targets;
}
export function syncProductionVocabularyEvidence(state: VocabularyStore, assessment: { id: string; date: string; vocabularyEvidenceRows?: { term: string; result: string; evidence: string }[] }, attempt: { id: string; essay: string; skill?: VocabularySource['skill']; vocabularyTargets?: { entryId: string; senseId: string; term: string }[] }) {
  const normalizedEssay = normalizeQuoteText(attempt.essay).toLocaleLowerCase('en');
  (assessment.vocabularyEvidenceRows || []).forEach(row => {
    const target = attempt.vocabularyTargets?.find(target => normalizeAnswer(target.term) === normalizeAnswer(row.term));
    const quote = row.evidence.trim();
    const normalizedQuote = normalizeQuoteText(quote);
    if (!target || !normalizedQuote || !normalizedEssay.includes(normalizedQuote.toLocaleLowerCase('en')) || !termOccurs(normalizedQuote, target.term) || !['success', 'partial', 'failure'].includes(row.result)) return;
    recordVocabularyReview(state, { id: `assessed:${assessment.id}:${target.entryId}`, entryId: target.entryId, senseId: target.senseId, skill: attempt.skill || 'writing', mode: 'production', result: row.result as VocabularyResult, response: quote, sourceType: 'assessment', sourceId: assessment.id, occurredAt: assessment.date, verification: 'assessed' });
  });
}

export function parseVocabularySuggestions(text: string) {
  return text.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('|')).map(line => line.split('|').slice(1, -1).map(cell => cell.trim())).filter(cells => cells.length >= 5 && cells[0] && !/^[-:]+$/.test(cells[0]) && !/^(type|category|\u7c7b\u578b)$/i.test(cells[0])).map(cells => ({ category: ['word', 'phrase', 'sentence'].includes(cells[0].toLowerCase()) ? cells[0].toLowerCase() : 'phrase', term: english(cells[1]), meaning: english(cells[2]), example: english(cells[3]), tags: englishList(cells[4]) })).filter(item => item.term);
}
