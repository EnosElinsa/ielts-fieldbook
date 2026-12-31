import type { VocabularySense } from './types';
import type { CurriculumRow } from './curriculum';

export type VocabularyLearningPriority = 'general' | 'specialist' | 'historical' | 'proper-name';
export type VocabularyContentScope = { kind: 'dictionary-source' } | { kind: 'default' } | { kind: 'group'; bookId: string; unitId: string };
export const LESSON_EDITORIAL_SOURCE = 'Fieldbook learning examples and notes';
export const vocabularyEditableSenseFields = ['definition', 'example', 'pos', 'collocations', 'usage', 'synonyms', 'antonyms', 'distinctions', 'distinctionTask', 'wordFamily', 'register'] as const;
export type VocabularySenseContent = Pick<VocabularySense, 'id' | typeof vocabularyEditableSenseFields[number]>;
export type VocabularyContentVariant = {
  schemaVersion: 1; workItemId: string; sourceView: boolean; sourceHash: string | null;
  beforeDisplayHash: string; reviewedMaterialHash: string; afterDisplayHash: string;
  beforeContent: VocabularySenseContent; afterContent: VocabularySenseContent; scopes: VocabularyContentScope[];
};
export type VocabularyAntonymReference = { targetSenseId: string; targetSourceHash: string; sourceTerms: string[] };
export type ReadinessSupplement = { entryId: string; senseId: string; variantId?: string; contentVariant?: VocabularyContentVariant; dictionaryParentSenseId?: string; dictionarySourceAnchorSenseId?: string; definition?: string; example: string; exampleKind?: 'reading-note'; learningPriority?: VocabularyLearningPriority; meaningGroup?: { sourceGloss: string }; usageReference?: { sourceGloss: string }; antonymReference?: VocabularyAntonymReference; pos?: string; usage?: string; referenceOnly?: boolean; originalSense?: VocabularySense; previousSenses?: VocabularySense[]; contentScope?: Pick<VocabularySense, 'definition' | 'example' | 'pos'>[]; exampleCredit?: Required<NonNullable<VocabularySense['editorial']>> } & Pick<VocabularySense, 'collocations' | 'distinctions' | 'distinctionTask' | 'synonyms' | 'antonyms' | 'wordFamily' | 'register'>;
export type ReadinessDefault = { entryId: string; sense: VocabularySense; originalSense?: VocabularySense };
export type ContextBinding = { bookId?: string; unitId?: string; entryId: string; sense: VocabularySense; originalSense?: VocabularySense | null; status: 'reviewed' | 'unresolved' | 'unreviewed'; contentReviewed: boolean };
/** A scoped teaching change keeps the exact earlier public snapshot for saved cards. */
export type LessonRevision = CurriculumRow & {
  /** The original curriculum anchor, followed by superseded releases in publication order. */
  previousSenses: [VocabularySense, ...VocabularySense[]];
  /** When the transcript match changes, keep sentenceIds as the original pack anchor. */
  reviewedSentenceIds?: string[];
  readingNote?: boolean;
  form?: string;
  substitution?: { answers: string[]; explanation: string };
};
export type VocabularyTeachingData = {
  lessons?: LessonRevision[];
  senseBaselines: Record<string, VocabularySense[]>;
  curriculum: { common: CurriculumRow[]; topics: CurriculumRow[]; source: CurriculumRow[]; repairs: CurriculumRow[]; modern: CurriculumRow[] };
  readiness: { core: ReadinessSupplement[]; corrections: ReadinessSupplement[]; defaults: ReadinessDefault[] };
  learning: Record<string, VocabularySense>;
  tasks: { senseIds: Record<string, string> };
  context: { version: string; bindings: ContextBinding[]; defaults: ContextBinding[]; unresolved: { bookId: string; unitId: string; entryId: string }[] };
};

export const vocabularyTeaching: VocabularyTeachingData = {
  senseBaselines: {},
  curriculum: { common: [], topics: [], source: [], repairs: [], modern: [] },
  readiness: { core: [], corrections: [], defaults: [] },
  learning: {}, tasks: { senseIds: {} },
  context: { version: 'context-2026-10-10.2', bindings: [], defaults: [], unresolved: [] },
};
export let vocabularyTeachingRevision = 0;
const identity = (row: { entryId: string; bookId?: string; unitId?: string; senseId?: string; sense?: VocabularySense; variantId?: string }) => JSON.stringify([row.bookId, row.unitId, row.entryId, row.senseId || row.sense?.id, ...(row.variantId ? [row.variantId] : [])]);
type SectionIndex = {
  array: object[] | null;
  positions: Map<string, number>;
};
const sectionIndexes = new Map<string, SectionIndex>();
function mergeRows<T extends Parameters<typeof identity>[0]>(sectionKey: string, current: T[], incoming: T[]): T[] {
  if (!incoming.length || current === incoming) return current;
  const target = current.slice();
  let state = sectionIndexes.get(sectionKey);
  if (!state || state.array !== current) {
    const positions = new Map<string, number>();
    for (let i = 0; i < target.length; i += 1) {
      positions.set(identity(target[i]), i);
    }
    state = { array: target, positions };
    sectionIndexes.set(sectionKey, state);
  } else {
    state.array = target;
  }
  const { positions } = state;
  for (let i = 0; i < incoming.length; i += 1) {
    const row = incoming[i];
    const key = identity(row);
    const index = positions.get(key);
    if (index !== undefined) {
      target[index] = row;
    } else {
      positions.set(key, target.length);
      target.push(row);
    }
  }
  return target;
}

/** Called before scoped content is exposed to the synchronous domain resolvers. */
export function registerVocabularyTeaching(data: VocabularyTeachingData) {
  for (const key of Object.keys(vocabularyTeaching.curriculum) as (keyof VocabularyTeachingData['curriculum'])[]) {
    vocabularyTeaching.curriculum[key] = mergeRows(`curriculum:${key}`, vocabularyTeaching.curriculum[key], data.curriculum[key]);
  }
  vocabularyTeaching.readiness.core = mergeRows('readiness:core', vocabularyTeaching.readiness.core, data.readiness.core);
  vocabularyTeaching.readiness.corrections = mergeRows('readiness:corrections', vocabularyTeaching.readiness.corrections, data.readiness.corrections);
  vocabularyTeaching.readiness.defaults = mergeRows('readiness:defaults', vocabularyTeaching.readiness.defaults, data.readiness.defaults);
  if (data.lessons?.length) vocabularyTeaching.lessons = mergeRows('lessons', vocabularyTeaching.lessons || [], data.lessons);
  Object.assign(vocabularyTeaching.learning, data.learning);
  Object.assign(vocabularyTeaching.senseBaselines, data.senseBaselines);
  Object.assign(vocabularyTeaching.tasks.senseIds, data.tasks.senseIds);
  vocabularyTeaching.context.bindings = mergeRows('context:bindings', vocabularyTeaching.context.bindings, data.context.bindings);
  vocabularyTeaching.context.defaults = mergeRows('context:defaults', vocabularyTeaching.context.defaults, data.context.defaults);
  vocabularyTeaching.context.unresolved = mergeRows('context:unresolved', vocabularyTeaching.context.unresolved, data.context.unresolved);
  vocabularyTeachingRevision += 1;
}

// Public teaching packs replace their arrays as they arrive. Keep all matching
// rows in publication order, including a sense taught in several groups.
// No saved account entry or resolved learner content belongs in these indexes.
const contextIndexes = new WeakMap<ContextBinding[], Map<string, ContextBinding[]>>();
export function contextRows(section: 'bindings' | 'defaults', entryId: string): readonly ContextBinding[] {
  const rows = vocabularyTeaching.context[section];
  let index = contextIndexes.get(rows);
  if (!index) {
    index = new Map();
    for (const row of rows) {
      const bucket = index.get(row.entryId);
      if (bucket) bucket.push(row);
      else index.set(row.entryId, [row]);
    }
    contextIndexes.set(rows, index);
  }
  return index.get(entryId) || [];
}
