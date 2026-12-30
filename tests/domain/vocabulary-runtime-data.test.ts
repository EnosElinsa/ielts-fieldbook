import { expect, test, vi } from 'vitest';
import type { LessonRevision, VocabularyTeachingData } from '../../src/domain/vocabulary/runtimeData';

test('a passage revision requires its exact earlier text and ordered source sentences, even when packs arrive separately', async () => {
  vi.resetModules();
  const { registerVocabularyTeaching, vocabularyTeaching } = await import('../../src/domain/vocabulary/runtimeData');
  const { lessonRevisions, vocabularyCurriculumBaselines, publishedLessonSnapshot } = await import('../../src/domain/vocabulary/curriculum');
  const scope = { bookId: 'book', unitId: 'group', entryId: 'word', term: 'vegetarian' };
  const prior = { id: 'general', pos: 'adj', definition: 'Meat-free.', example: 'A vegetarian lunch.' };
  const passage = { ...scope, sense: prior, sectionId: 'part1', sentenceIds: ['1', '2'], reason: 'Listening passage' };
  const revision: LessonRevision = {
    ...passage, previousSenses: [prior], reason: 'The adjective describes a person.',
    sense: { id: 'diet', pos: 'adj', definition: 'Eating no meat.', example: 'She is vegetarian.' },
  };
  const register = (source: VocabularyTeachingData['curriculum']['source']) => registerVocabularyTeaching({
    ...vocabularyTeaching, curriculum: { ...vocabularyTeaching.curriculum, source }, lessons: [revision],
  });
  const current = () => lessonRevisions(scope.entryId, scope.bookId, scope.unitId);
  for (const source of [[], [{ ...passage, sectionId: 'part2' }], [{ ...passage, sentenceIds: ['2', '1'] }],
    [{ ...passage, sentenceIds: ['1'] }], [{ ...passage, sense: { ...prior, example: 'A vegetarian dish.' } }]]) {
    register(source);
    expect(current()).toHaveLength(0);
    expect(publishedLessonSnapshot(scope.entryId, revision.sense)).toBeUndefined();
    expect(vocabularyCurriculumBaselines(scope.entryId, revision.sense.id)).toEqual([]);
  }
  register([passage]);
  expect(current()).toEqual([revision]);
  expect(publishedLessonSnapshot(scope.entryId, revision.sense)).toBe(revision);
});

test('registerVocabularyTeaching merges incrementally in O(|incoming|) without re-scanning existing rows', async () => {
  vi.resetModules();
  const { registerVocabularyTeaching, vocabularyTeaching } = await import('../../src/domain/vocabulary/runtimeData');

  const emptyPayload = () => ({
    senseBaselines: {},
    curriculum: { common: [], topics: [], source: [], repairs: [], modern: [] },
    readiness: { core: [], corrections: [], defaults: [] },
    learning: {},
    tasks: { senseIds: {} },
    context: { version: 'context-2026-10-10.2', bindings: [], defaults: [], unresolved: [] },
  });

  let firstRowReads = 0;
  const firstRow = {
    bookId: 'book-1',
    unitId: 'unit-0',
    basis: 'theme',
    title: 'Group 0',
    sense: { id: 'sense-0', definition: 'Initial', example: 'Ex', pos: 'noun' },
  } as Record<string, unknown>;
  Object.defineProperty(firstRow, 'entryId', {
    enumerable: true,
    get() {
      firstRowReads += 1;
      return 'entry-0';
    },
  });

  const batch1 = emptyPayload();
  batch1.curriculum.topics.push(firstRow as never);
  registerVocabularyTeaching(batch1 as never);
  expect(firstRowReads).toBe(1);

  for (let i = 1; i <= 5; i += 1) {
    const batch = emptyPayload();
    batch.curriculum.topics.push({
      bookId: 'book-1',
      unitId: `unit-${i}`,
      entryId: `entry-${i}`,
      basis: 'theme',
      title: `Group ${i}`,
      sense: { id: `sense-${i}`, definition: `Def ${i}`, example: 'Ex', pos: 'noun' },
    } as never);
    registerVocabularyTeaching(batch as never);
  }

  // Incremental merge must NOT re-hash/re-read existing rows on subsequent registrations.
  expect(firstRowReads).toBe(1);
  expect(vocabularyTeaching.curriculum.topics).toHaveLength(6);

  // Updating an existing identity replaces it cleanly in place.
  const updateBatch = emptyPayload();
  updateBatch.curriculum.topics.push({
    bookId: 'book-1',
    unitId: 'unit-2',
    entryId: 'entry-2',
    basis: 'theme',
    title: 'Group 2 Updated',
    sense: { id: 'sense-2', definition: 'Def 2 Updated', example: 'Ex', pos: 'noun' },
  } as never);
  registerVocabularyTeaching(updateBatch as never);
  expect(vocabularyTeaching.curriculum.topics).toHaveLength(6);
  expect((vocabularyTeaching.curriculum.topics.find(row => row.entryId === 'entry-2') as { title?: string } | undefined)?.title).toBe('Group 2 Updated');

  // If external test setup resets the array reference, subsequent merges re-index safely.
  vocabularyTeaching.curriculum.topics = [];
  const resetBatch = emptyPayload();
  resetBatch.curriculum.topics.push({
    bookId: 'book-1',
    unitId: 'unit-new',
    entryId: 'entry-new',
    basis: 'theme',
    title: 'Fresh',
    sense: { id: 'sense-new', definition: 'Fresh', example: 'Ex', pos: 'noun' },
  } as never);
  registerVocabularyTeaching(resetBatch as never);
  expect(vocabularyTeaching.curriculum.topics).toHaveLength(1);

  // External callers capturing an unowned array reference before registration must not see it mutated in place.
  const captured = vocabularyTeaching.readiness.corrections;
  const capturedLen = captured.length;
  const corrBatch = emptyPayload();
  corrBatch.readiness.corrections.push({
    entryId: 'entry-corr',
    senseId: 'sense-corr',
    definition: 'Corr',
    example: 'Ex',
  } as never);
  registerVocabularyTeaching(corrBatch as never);
  expect(captured).toHaveLength(capturedLen);
  expect(vocabularyTeaching.readiness.corrections).toHaveLength(capturedLen + 1);
  vocabularyTeaching.readiness.corrections = captured;
  registerVocabularyTeaching(vocabularyTeaching);
  expect(vocabularyTeaching.readiness.corrections).toHaveLength(capturedLen);
});

test('public context indexes preserve order and follow late registration without touching old snapshots', async () => {
  vi.resetModules();
  const { vocabularyTeaching, registerVocabularyTeaching, contextRows } = await import('../../src/domain/vocabulary/runtimeData');
  const binding = (unitId: string, definition: string) => ({
    bookId: 'book', unitId, entryId: 'entry', status: 'reviewed' as const, contentReviewed: true,
    sense: { id: 'meaning', definition, example: 'A sample.', pos: 'noun' },
  });
  const register = (...bindings: ReturnType<typeof binding>[]) => registerVocabularyTeaching({
    ...vocabularyTeaching, context: { ...vocabularyTeaching.context, bindings },
  });
  expect(contextRows('bindings', 'entry')).toEqual([]);
  register(binding('a', 'A'), binding('b', 'B'));
  const first = contextRows('bindings', 'entry');
  register(binding('b', 'New B'));
  expect(first.map(row => row.sense.definition)).toEqual(['A', 'B']);
  expect(contextRows('bindings', 'entry').map(row => row.sense.definition)).toEqual(['A', 'New B']);
  expect(contextRows('defaults', 'entry')).toEqual([]);
});
