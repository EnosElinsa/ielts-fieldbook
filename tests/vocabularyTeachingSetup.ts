import { afterAll, afterEach, beforeEach, vi } from 'vitest';
import { VOCABULARY_CATALOG } from '../src/domain/vocabulary/catalog';
import { vocabularyTeaching, vocabularyTeachingRevision } from '../src/domain/vocabulary/runtimeData';
import { ensureVocabularyTeachingRegistered } from './helpers/vocabDataCache';

ensureVocabularyTeachingRegistered();

const baselineCatalog = {
  entries: VOCABULARY_CATALOG.entries,
  books: VOCABULARY_CATALOG.books,
  units: VOCABULARY_CATALOG.units,
  memberships: VOCABULARY_CATALOG.memberships,
  entriesLength: VOCABULARY_CATALOG.entries.length,
  booksLength: VOCABULARY_CATALOG.books.length,
  unitsLength: VOCABULARY_CATALOG.units.length,
  membershipsLength: VOCABULARY_CATALOG.memberships.length,
};

const baselineTeaching = {
  revision: vocabularyTeachingRevision,
  lessons: vocabularyTeaching.lessons,
  commonLength: vocabularyTeaching.curriculum.common.length,
  topicsLength: vocabularyTeaching.curriculum.topics.length,
  sourceLength: vocabularyTeaching.curriculum.source.length,
  repairsLength: vocabularyTeaching.curriculum.repairs.length,
  modernLength: vocabularyTeaching.curriculum.modern.length,
  coreLength: vocabularyTeaching.readiness.core.length,
  correctionsLength: vocabularyTeaching.readiness.corrections.length,
  defaultsLength: vocabularyTeaching.readiness.defaults.length,
  bindingsLength: vocabularyTeaching.context.bindings.length,
  contextDefaultsLength: vocabularyTeaching.context.defaults.length,
  unresolvedLength: vocabularyTeaching.context.unresolved.length,
};

function assertVocabularyGlobalsClean(phase: string): void {
  if (vi.isFakeTimers()) {
    vi.useRealTimers();
    throw new Error(`vocab-content leak (${phase}): fake timers remained active.`);
  }
  if (
    VOCABULARY_CATALOG.entries !== baselineCatalog.entries
    || VOCABULARY_CATALOG.books !== baselineCatalog.books
    || VOCABULARY_CATALOG.units !== baselineCatalog.units
    || VOCABULARY_CATALOG.memberships !== baselineCatalog.memberships
    || VOCABULARY_CATALOG.entries.length !== baselineCatalog.entriesLength
    || VOCABULARY_CATALOG.books.length !== baselineCatalog.booksLength
    || VOCABULARY_CATALOG.units.length !== baselineCatalog.unitsLength
    || VOCABULARY_CATALOG.memberships.length !== baselineCatalog.membershipsLength
    || 'sourceVerifiedAt' in VOCABULARY_CATALOG
  ) {
    throw new Error(`vocab-content leak (${phase}): VOCABULARY_CATALOG was not restored.`);
  }
  if (
    vocabularyTeachingRevision !== baselineTeaching.revision
    || vocabularyTeaching.lessons !== baselineTeaching.lessons
    || vocabularyTeaching.curriculum.common.length !== baselineTeaching.commonLength
    || vocabularyTeaching.curriculum.topics.length !== baselineTeaching.topicsLength
    || vocabularyTeaching.curriculum.source.length !== baselineTeaching.sourceLength
    || vocabularyTeaching.curriculum.repairs.length !== baselineTeaching.repairsLength
    || vocabularyTeaching.curriculum.modern.length !== baselineTeaching.modernLength
    || vocabularyTeaching.readiness.core.length !== baselineTeaching.coreLength
    || vocabularyTeaching.readiness.corrections.length !== baselineTeaching.correctionsLength
    || vocabularyTeaching.readiness.defaults.length !== baselineTeaching.defaultsLength
    || vocabularyTeaching.context.bindings.length !== baselineTeaching.bindingsLength
    || vocabularyTeaching.context.defaults.length !== baselineTeaching.contextDefaultsLength
    || vocabularyTeaching.context.unresolved.length !== baselineTeaching.unresolvedLength
  ) {
    throw new Error(`vocab-content leak (${phase}): vocabularyTeaching was mutated.`);
  }
}

beforeEach(() => {
  assertVocabularyGlobalsClean('beforeEach');
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  assertVocabularyGlobalsClean('afterAll');
});
