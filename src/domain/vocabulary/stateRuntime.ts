import { hashText, makeId, nowIso } from '../utils';
import { touchVocabularySlice, vocabularyStatusSource } from './mastery';
import { normalizeVocabularySource, normalizeVocabularySources, vocabularySourceKey } from './sources';
import { matchesDictationSpelling } from './spelling';
import { regularWordForms } from './wordForms';
import { applyWrongEvidence } from './wrongRecovery';
import type {
  DimensionState,
  VocabularyDimension,
  VocabularyEntry,
  VocabularyEvidence,
  VocabularyMode,
  VocabularySense,
  VocabularySource,
  VocabularyState,
  VocabularyStore,
} from './types';

export const vocabularyLists = [
  'vocabulary',
  'vocabularyStates',
  'vocabularyEvidence',
  'vocabularyReviews',
  'vocabularyActivities',
  'wordbookProgress',
  'wordbookEnrollments',
  'vocabularyImportBatches',
] as const;

export const VOCABULARY_MODES: VocabularyMode[] = ['dictation', 'definition', 'cloze', 'synonym', 'distinction', 'production'];
export const VOCABULARY_DIMENSIONS: VocabularyDimension[] = ['meaning', 'listening', 'spelling', 'usage'];

const han = /[\u3400-\u9fff\uf900-\ufaff]/u;
export const english = (value: unknown) => (typeof value === 'string' && !han.test(value) ? value.trim() : '');
export const englishList = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.map(english).filter(Boolean))]
    : typeof value === 'string'
      ? value.split(/[;,]/).map(english).filter(Boolean)
      : [];

export function normalizeAnswer(value: unknown) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase('en')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ');
}

export function vocabularyKey(term: unknown) {
  return normalizeAnswer(term);
}

export function validTime(value: unknown, fallback = nowIso()) {
  const date = value instanceof Date ? value : new Date(String(value || ''));
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

export function ensureStore(state: Partial<VocabularyStore>): asserts state is VocabularyStore {
  vocabularyLists.forEach(key => {
    if (!Array.isArray(state[key])) Object.assign(state, { [key]: [] });
  });
}

export function freshDimension(): DimensionState {
  return { successes: 0, failures: 0, partials: 0 };
}

export function ensureLearning(state: VocabularyStore, entry: VocabularyEntry, senseId?: string): VocabularyState {
  const sense = entry.senses.find(item => item.id === senseId) || entry.senses[0];
  const existing = state.vocabularyStates.find(item => item.entryId === entry.id && item.senseId === sense.id);
  if (existing) return existing;
  const learning: VocabularyState = {
    id: `vs-${hashText(`${entry.id}:${sense.id}`)}`,
    entryId: entry.id,
    senseId: sense.id,
    manualStatus: 'new',
    statusSource: 'automatic',
    dimensions: {
      meaning: freshDimension(),
      listening: freshDimension(),
      spelling: freshDimension(),
      usage: freshDimension(),
    },
    cards: {},
    wrong: { active: false, successesSinceFailure: 0, modes: {} },
    reviewCount: 0,
    updatedAt: nowIso(),
  };
  state.vocabularyStates.push(learning);
  touchVocabularySlice(state.vocabularyStates);
  return learning;
}

export type AddVocabularyInput = Partial<VocabularyEntry> & {
  skill?: VocabularySource['skill'];
  source?: string;
  meaning?: string;
  sourceId?: string;
  sourceType?: VocabularySource['type'];
  senseId?: string;
};

export function addVocabularyItemRuntime(
  state: Partial<VocabularyStore>,
  input: AddVocabularyInput,
  deps?: { now?: () => string; id?: () => string },
  findCatalogEntry?: (key: string) => VocabularyEntry | undefined,
): { item: VocabularyEntry; duplicate: boolean; invalid: false; reason?: undefined } | { item: null; duplicate: false; invalid: true; reason: string } {
  ensureStore(state);
  const term = english(input.term);
  if (!term) return { item: null, duplicate: false, invalid: true, reason: 'Enter an English word, expression, or pattern.' };
  const key = vocabularyKey(term);
  const catalog = findCatalogEntry?.(key);
  const timestamp = (deps?.now || nowIso)();
  let item = state.vocabulary.find(entry => vocabularyKey(entry.term) === key);
  const duplicate = Boolean(item);
  if (!item) {
    const preferredId = input.id || catalog?.id || `ve-${hashText(key)}`;
    let entryId = preferredId;
    let suffix = 1;
    while (state.vocabulary.some(entry => entry.id === entryId)) entryId = `${preferredId}-${suffix++}`;
    item = {
      id: entryId,
      term: catalog?.term || term,
      category: input.category || catalog?.category || (term.includes(' ') ? 'phrase' : 'word'),
      meaning: '',
      example: '',
      tags: [],
      sources: [],
      senses: [],
      createdAt: timestamp,
      updatedAt: timestamp,
      ...(catalog?.pronunciation ? { pronunciation: structuredClone(catalog.pronunciation) } : {}),
    };
    state.vocabulary.push(item);
  }
  const definition = english(input.meaning);
  let senses: Partial<VocabularySense>[] = input.senses?.length
    ? input.senses
    : definition
      ? [{ id: input.senseId, definition, example: english(input.example), pos: 'expression', source: 'Personal note' }]
      : catalog?.senses || [];
  if (!senses.length && !item.senses.length) senses = [{ definition: '', example: english(input.example), pos: 'expression' }];
  const addedSenseIds: string[] = [];
  const senseAliases = new Map<string, string>();
  senses.forEach(raw => {
    const cleaned = english(raw.definition);
    let sense = item!.senses.find(current => normalizeAnswer(current.definition) === normalizeAnswer(cleaned));
    if (!sense && item!.senses.length === 1 && !item!.senses[0].definition && cleaned) {
      sense = item!.senses[0];
      Object.assign(sense, {
        definition: cleaned,
        example: english(raw.example),
        pos: english(raw.pos) || 'expression',
        collocations: raw.collocations === undefined ? undefined : englishList(raw.collocations),
        usage: raw.usage === undefined ? undefined : english(raw.usage),
        synonyms: raw.synonyms === undefined ? undefined : englishList(raw.synonyms),
        antonyms: raw.antonyms === undefined ? undefined : englishList(raw.antonyms),
        distinctions: raw.distinctions === undefined ? undefined : englishList(raw.distinctions),
        source: english(raw.source) || 'Personal note',
        license: english(raw.license),
        attribution: english(raw.attribution),
        sourceUrl: english(raw.sourceUrl),
      });
    }
    if (!sense) {
      const requestedId = english(raw.id);
      let senseId = requestedId || `sense-${hashText(`${key}:${normalizeAnswer(cleaned)}`)}`;
      if (item!.senses.some(current => current.id === senseId && normalizeAnswer(current.definition) !== normalizeAnswer(cleaned))) {
        senseId = `${senseId}-${hashText(normalizeAnswer(cleaned)).slice(0, 8)}`;
      }
      sense = {
        id: senseId,
        definition: cleaned,
        example: english(raw.example),
        pos: english(raw.pos) || 'expression',
        collocations: raw.collocations === undefined ? undefined : englishList(raw.collocations),
        synonyms: raw.synonyms === undefined ? undefined : englishList(raw.synonyms),
        antonyms: raw.antonyms === undefined ? undefined : englishList(raw.antonyms),
        distinctions: raw.distinctions === undefined ? undefined : englishList(raw.distinctions),
        usage: raw.usage === undefined ? undefined : english(raw.usage),
        source: english(raw.source) || 'Personal note',
        license: english(raw.license),
        attribution: english(raw.attribution),
        sourceUrl: english(raw.sourceUrl),
      };
      item!.senses.push(sense);
    } else if (!sense.example && english(raw.example)) {
      sense.example = english(raw.example);
    }
    if (cleaned && !sense.definition) sense.definition = cleaned;
    addedSenseIds.push(sense.id);
    if (raw.id) senseAliases.set(raw.id, sense.id);
    ensureLearning(state, item!, sense.id);
  });
  item.meaning = item.senses[0]?.definition || '';
  item.example = item.senses[0]?.example || english(input.example) || item.example;
  item.enrichmentPending = item.senses.every(sense => !sense.definition);
  item.tags = [...new Set(item.tags.concat(englishList(input.tags)))];
  const sources: VocabularySource[] = input.sources?.length
    ? input.sources
    : [
        {
          type: input.sourceType || input.skill || 'personal',
          id: english(input.sourceId || input.source) || 'personal',
          ...(input.skill ? { skill: input.skill } : {}),
        },
      ];
  sources.forEach(raw => {
    const sourceSenseId =
      (raw.senseId ? senseAliases.get(raw.senseId) || raw.senseId : undefined) ||
      (addedSenseIds.length === 1 ? addedSenseIds[0] : input.senseId);
    const source = normalizeVocabularySource({
      ...raw,
      context: english(raw.context),
      id: english(raw.id) || raw.type,
      ...(sourceSenseId ? { senseId: sourceSenseId } : {}),
    });
    if (!item!.sources.some(current => vocabularySourceKey(current) === vocabularySourceKey(source))) item!.sources.push(source);
  });
  item.updatedAt = timestamp;
  senses.forEach(raw => {
    const sense = item!.senses.find(s => s.id === raw.id || normalizeAnswer(s.definition) === normalizeAnswer(raw.definition));
    if (!sense) return;
    if (raw.distinctionTask && english(raw.distinctionTask.prompt) && english(raw.distinctionTask.answer)) {
      sense.distinctionTask = {
        prompt: english(raw.distinctionTask.prompt),
        answer: english(raw.distinctionTask.answer),
        options: englishList(raw.distinctionTask.options),
        explanation: english(raw.distinctionTask.explanation),
      };
    }
    if (raw.wordFamily) sense.wordFamily = englishList(raw.wordFamily);
    if (raw.register) sense.register = english(raw.register);
    if (raw.editorial) {
      sense.editorial = {
        source: english(raw.editorial.source),
        license: english(raw.editorial.license),
        attribution: english(raw.editorial.attribution),
        ...(raw.editorial.sourceUrl && raw.editorial.example
          ? { sourceUrl: english(raw.editorial.sourceUrl), example: english(raw.editorial.example) }
          : {}),
      };
    }
  });
  if (input.pronunciation && !Array.isArray(input.pronunciation)) {
    item.pronunciation = {
      ipa: english(input.pronunciation.ipa),
      uk: english(input.pronunciation.uk),
      us: english(input.pronunciation.us),
    };
  }
  touchVocabularySlice(state.vocabulary);
  touchVocabularySlice(state.vocabularyStates);
  return { item, duplicate, invalid: false };
}

export function normalizeVocabularyCollectionsRuntime(
  source: Partial<VocabularyStore>,
  findCatalogEntry?: (key: string) => VocabularyEntry | undefined,
): VocabularyStore {
  const data = {} as VocabularyStore;
  vocabularyLists.forEach(key => Object.assign(data, { [key]: Array.isArray(source[key]) ? structuredClone(source[key]) : [] }));
  const raw = data.vocabulary;
  data.vocabulary = [];
  const states = data.vocabularyStates;
  data.vocabularyStates = [];
  const ids = new Set<string>();
  const terms = new Set<string>();
  const canonical = raw.every(entry => {
    const key = vocabularyKey(entry.term);
    if (!entry.id || !english(entry.term) || ids.has(entry.id) || terms.has(key) || !entry.senses?.length || new Set(entry.senses.map(s => s.id)).size !== entry.senses.length) {
      return false;
    }
    ids.add(entry.id);
    terms.add(key);
    return true;
  });
  if (canonical) {
    data.vocabulary = raw.map(entry => ({
      ...entry,
      term: english(entry.term),
      tags: englishList(entry.tags),
      sources: normalizeVocabularySources((entry.sources || []).map(item => ({ ...item, context: english(item.context) }))),
      senses: entry.senses.map(sense => ({
        ...sense,
        definition: english(sense.definition),
        example: english(sense.example),
        pos: english(sense.pos) || 'expression',
        collocations: sense.collocations === undefined ? undefined : englishList(sense.collocations),
        usage: sense.usage === undefined ? undefined : english(sense.usage),
        synonyms: sense.synonyms === undefined ? undefined : englishList(sense.synonyms),
        antonyms: sense.antonyms === undefined ? undefined : englishList(sense.antonyms),
        distinctions: sense.distinctions === undefined ? undefined : englishList(sense.distinctions),
        wordFamily: sense.wordFamily === undefined ? undefined : englishList(sense.wordFamily),
        register: sense.register === undefined ? undefined : english(sense.register),
        source: english(sense.source),
        license: english(sense.license),
      })),
      meaning: english(entry.senses[0].definition),
      example: english(entry.senses[0].example),
    }));
    const prior = new Map(states.map(learning => [`${learning.entryId}:${learning.senseId}`, learning]));
    data.vocabulary.forEach(entry =>
      entry.senses.forEach(sense => {
        const existing = prior.get(`${entry.id}:${sense.id}`);
        data.vocabularyStates.push({
          id: existing?.id || `vs-${hashText(`${entry.id}:${sense.id}`)}`,
          entryId: entry.id,
          senseId: sense.id,
          manualStatus: existing?.manualStatus || 'new',
          dimensions: Object.fromEntries(
            VOCABULARY_DIMENSIONS.map(d => [d, { ...freshDimension(), ...existing?.dimensions?.[d] }]),
          ) as VocabularyState['dimensions'],
          cards: existing?.cards || {},
          wrong: Object.assign({ active: false, successesSinceFailure: 0, modes: {} }, existing?.wrong),
          reviewCount: existing?.reviewCount || 0,
          updatedAt: existing?.updatedAt || entry.updatedAt || nowIso(),
          ...existing,
        });
        data.vocabularyStates[data.vocabularyStates.length - 1].statusSource = vocabularyStatusSource(existing);
      }),
    );
    data.vocabularyEvidence = data.vocabularyEvidence.map(event => ({
      ...event,
      response: english(event.response),
      context: english(event.context),
    }));
    data.vocabularyReviews = data.vocabularyReviews.map(review => ({ ...review, response: english(review.response) }));
    return data;
  }
  raw.forEach(entry => {
    const result = addVocabularyItemRuntime(data, entry, undefined, findCatalogEntry);
    if (!result.item) return;
    result.item.createdAt = entry.createdAt || result.item.createdAt;
    result.item.updatedAt = entry.updatedAt || result.item.updatedAt;
    entry.senses?.forEach(sense => {
      const existing = states.find(s => s.entryId === entry.id && s.senseId === sense.id);
      if (!existing) return;
      const current = ensureLearning(data, result.item!, sense.id);
      Object.assign(current, existing, { entryId: result.item!.id });
      current.statusSource = vocabularyStatusSource(existing);
      current.dimensions = Object.fromEntries(
        VOCABULARY_DIMENSIONS.map(dimension => [dimension, { ...freshDimension(), ...existing.dimensions?.[dimension] }]),
      ) as VocabularyState['dimensions'];
      current.cards = existing.cards || {};
      current.wrong = Object.assign({ active: false, successesSinceFailure: 0, modes: {} }, existing.wrong);
    });
  });
  data.vocabularyEvidence = data.vocabularyEvidence.map(event => ({
    ...event,
    response: english(event.response),
    context: english(event.context),
  }));
  data.vocabularyReviews = data.vocabularyReviews.map(review => ({ ...review, response: english(review.response) }));
  return data;
}

export function migrateLegacyVocabulary(
  source: Partial<VocabularyStore> & { lexicon?: Record<string, unknown>[] },
  findCatalogEntry?: (key: string) => VocabularyEntry | undefined,
): VocabularyStore {
  const data = normalizeVocabularyCollectionsRuntime(source, findCatalogEntry);
  (source.lexicon || []).forEach(old => {
    const result = addVocabularyItemRuntime(
      data,
      {
        term: english(old.term),
        category: old.category as VocabularyEntry['category'],
        meaning: english(old.meaning),
        example: english(old.example),
        tags: englishList(old.tags),
        skill: old.skill === 'speaking' ? 'speaking' : 'writing',
        source: english(old.source) || 'Legacy collection',
      },
      undefined,
      findCatalogEntry,
    );
    if (!result.item) return;
    const learning = ensureLearning(data, result.item);
    if (learning.legacyProgress) return;
    learning.reviewCount = Math.max(learning.reviewCount, Number(old.reviewCount || 0));
    learning.manualStatus = old.status === 'mastered' ? 'familiar' : old.status === 'learning' ? 'unstable' : 'new';
    learning.statusSource = learning.manualStatus === 'new' ? 'automatic' : 'manual';
    learning.nextReviewAt = old.nextReviewAt ? validTime(old.nextReviewAt) : undefined;
    learning.lastReviewedAt = old.lastReviewedAt ? validTime(old.lastReviewedAt) : undefined;
    learning.legacyProgress = {
      reviewCount: Number(old.reviewCount || 0),
      status: english(old.status),
      nextReviewAt: learning.nextReviewAt,
      lastReviewedAt: learning.lastReviewedAt,
    };
  });
  return data;
}

export function recordVocabularyEvidence(state: Partial<VocabularyStore>, input: VocabularyEvidence) {
  ensureStore(state);
  if (
    !VOCABULARY_MODES.includes(input.mode) ||
    !VOCABULARY_DIMENSIONS.includes(input.dimension) ||
    !['success', 'partial', 'failure', 'pending'].includes(input.result)
  ) {
    throw new Error('Invalid vocabulary evidence.');
  }
  const entry = state.vocabulary.find(item => item.id === input.entryId);
  if (!entry) throw new Error('Vocabulary entry not found.');
  if (Number.isNaN(new Date(input.occurredAt).getTime())) throw new Error('Evidence needs a valid date.');
  if (input.senseId && !entry.senses.some(sense => sense.id === input.senseId)) throw new Error('Vocabulary sense not found.');
  const learning = ensureLearning(state, entry, input.senseId);
  if (input.id && state.vocabularyEvidence.some(item => item.id === input.id)) return learning;
  const event: VocabularyEvidence = {
    ...input,
    id: input.id || makeId('evidence'),
    senseId: learning.senseId,
    occurredAt: new Date(input.occurredAt).toISOString(),
    response: english(input.response),
    context: english(input.context),
  };
  state.vocabularyEvidence.push(event);
  if (event.result !== 'pending') {
    const dim = learning.dimensions[input.dimension];
    if (event.result === 'success') {
      dim.successes += 1;
      dim.firstSuccessAt = dim.firstSuccessAt || event.occurredAt;
      dim.lastSuccessAt = event.occurredAt;
    }
    if (event.result === 'failure') dim.failures += 1;
    if (event.result === 'partial') dim.partials += 1;
    if (input.scheduling !== false) applyWrongEvidence(learning, input.mode, input.result, event.occurredAt);
  }
  const source: VocabularySource = {
    type: input.sourceType,
    id: input.sourceId,
    skill: input.skill,
    bookId: input.bookId,
    unitId: input.unitId,
    senseId: learning.senseId,
    context: english(input.context),
  };
  if (!entry.sources.some(s => s.type === source.type && s.id === source.id && s.senseId === source.senseId)) entry.sources.push(source);
  learning.updatedAt = event.occurredAt;
  touchVocabularySlice(state.vocabularyEvidence);
  touchVocabularySlice(state.vocabularyStates);
  touchVocabularySlice(state.vocabulary);
  return learning;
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

export function termOccurs(text: string, term: string, pos?: string, definition?: string): boolean {
  const normalizedText = normalizeAnswer(text);
  const normalizedTerm = normalizeAnswer(term);
  if (!normalizedText || !normalizedTerm) return false;
  const forms = [normalizedTerm, ...regularWordForms(normalizedTerm, pos === 'expression' ? undefined : pos)];
  const context = { pos, definition };
  const escaped = forms.map(form => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  if (new RegExp(`(^|[^a-z])(?:${escaped})(?=$|[^a-z])`, 'i').test(normalizedText)) return true;
  const termParts = normalizedTerm.split(' ').filter(Boolean);
  if (!termParts.length) return false;
  const textTokens = normalizedText.match(/[a-z0-9]+(?:['-][a-z0-9]+)*/g) || [];
  if (textTokens.length < termParts.length) return false;
  if (termParts.length === 1) {
    const uniqueTokens = new Set(textTokens);
    for (const token of uniqueTokens) {
      if (forms.some(form => matchesDictationSpelling(form, token, context))) return true;
    }
    return false;
  }
  for (let i = 0; i <= textTokens.length - termParts.length; i += 1) {
    const phrase = textTokens.slice(i, i + termParts.length).join(' ');
    if (forms.some(form => matchesDictationSpelling(form, phrase, context))) return true;
  }
  return false;
}

export function selectProductionSense(
  entry: VocabularyEntry,
  attempt: { skill?: VocabularySource['skill']; essay: string },
): VocabularySense | undefined {
  const candidates = entry.senses.filter(sense => termOccurs(attempt.essay, entry.term, sense.pos, sense.definition));
  if (candidates.length <= 1) return candidates[0];
  const termTokens = new Set(normalizeAnswer(entry.term).match(/[a-z]+/g) || []);
  const essayTokens = new Set(contentTokens(attempt.essay, termTokens));
  let best = candidates[0];
  let bestScore = -1;
  for (const sense of candidates) {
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

export function collectVocabularyProduction(
  state: VocabularyStore,
  attempt: { id: string; skill?: VocabularySource['skill']; essay: string; date: string; vocabularyTargets?: unknown[] },
) {
  ensureStore(state);
  const targets = state.vocabulary.flatMap(entry => {
    if (entry.tags.includes('archived')) return [];
    const sense = selectProductionSense(entry, attempt);
    return sense ? [{ entryId: entry.id, senseId: sense.id, term: entry.term, definition: sense.definition }] : [];
  });
  attempt.vocabularyTargets = targets;
  targets.forEach(target =>
    recordVocabularyEvidence(state, {
      id: `production:${attempt.id}:${target.entryId}`,
      entryId: target.entryId,
      senseId: target.senseId,
      skill: attempt.skill || 'writing',
      sourceType: attempt.skill || 'writing',
      sourceId: attempt.id,
      dimension: 'usage',
      mode: 'production',
      result: 'pending',
      response: attempt.essay,
      occurredAt: attempt.date,
      verification: 'pending',
    }),
  );
  return targets;
}
