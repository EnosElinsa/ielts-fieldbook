import { afterEach, expect, test, vi } from 'vitest';
import * as MasteryModule from '../../src/domain/vocabulary/mastery';
import { getDueVocabularyReviewQueue, getLearnedVocabularyIds, vocabularyGroupProgress } from '../../src/domain/vocabulary/progress';
import { VOCABULARY_CATALOG } from '../../src/domain/vocabulary/catalog';
import type { VocabularyDimension, VocabularyEntry, VocabularyEvidence, VocabularyReview, VocabularyState, VocabularyStore } from '../../src/domain/vocabulary/types';

afterEach(() => {
  vi.useRealTimers();
});

function makeLargeStore(): VocabularyStore {
  const dimensions: VocabularyDimension[] = ['meaning', 'listening', 'spelling', 'usage'];
  const vocabulary: VocabularyEntry[] = [];
  const vocabularyStates: VocabularyState[] = [];
  const vocabularyEvidence: VocabularyEvidence[] = [];
  const vocabularyReviews: VocabularyReview[] = [];

  for (let i = 0; i < 3000; i += 1) {
    const entryId = `entry-${i}`;
    const primarySenseId = `sense-${i}-0`;
    const secondarySenseId = i % 10 === 0 ? `sense-${i}-1` : undefined;
    vocabulary.push({
      id: entryId,
      term: `term-${i}`,
      tags: [],
      sources: i % 5 === 0 ? [{ type: 'wordbook', id: `ielts-vocabulary:unit-${i % 20}:${entryId}`, bookId: 'ielts-vocabulary', unitId: `unit-${i % 20}` }] : [],
      createdAt: '2026-01-01T00:00:00Z',
      senses: [
        { id: primarySenseId, pos: 'noun', definition: `Definition ${i}`, example: `Example ${i}` },
        ...(secondarySenseId ? [{ id: secondarySenseId, pos: 'verb', definition: `Alt ${i}`, example: `Alt ex ${i}` }] : []),
      ],
    } as unknown as VocabularyEntry);

    const isManual = i % 50 === 0;
    const isWrong = i % 37 === 0;
    vocabularyStates.push({
      id: `state-${i}`,
      entryId,
      senseId: primarySenseId,
      reviewCount: (i % 6) + 1,
      manualStatus: isManual ? 'familiar' : 'new',
      statusSource: isManual ? 'manual' : 'automatic',
      wrong: {
        active: isWrong,
        modes: isWrong ? { dictation: { active: true, failures: 1 } } : {},
        lastFailureAt: isWrong ? '2026-10-10T00:00:00Z' : undefined,
      },
      dimensions: {
        meaning: { successes: 1, failures: i % 11 === 0 ? 1 : 0, nextReviewAt: '2026-10-12T00:00:00Z' },
        listening: { successes: 1, failures: 0 },
        spelling: { successes: 1, failures: 0 },
        usage: { successes: 0, failures: 0 },
      },
      cards: {
        definition: { due: '2026-10-12T00:00:00Z' },
      },
    } as unknown as VocabularyState);

    for (let e = 0; e < 5; e += 1) {
      const dim = dimensions[e % 4];
      const senseId = e === 4 && secondarySenseId ? secondarySenseId : (e === 3 && i % 7 === 0 ? undefined : primarySenseId);
      const day = 1 + e * 2;
      vocabularyEvidence.push({
        id: `ev-${i}-${e}`,
        entryId,
        ...(senseId ? { senseId } : {}),
        dimension: dim,
        mode: dim === 'usage' ? 'production' : 'definition',
        verification: dim === 'usage' ? 'assessed' : 'objective',
        result: e === 0 && i % 13 === 0 ? 'failure' : 'success',
        response: `resp-${i}-${e}`,
        occurredAt: `2026-10-${String(day).padStart(2, '0')}T10:00:00Z`,
      } as unknown as VocabularyEvidence);
    }

    vocabularyReviews.push({
      id: `rev-${i}`,
      entryId,
      senseId: primarySenseId,
      mode: 'definition',
      result: 'success',
      response: `Definition ${i}`,
      occurredAt: '2026-10-05T10:00:00Z',
    } as unknown as VocabularyReview);
  }

  return {
    vocabulary,
    vocabularyStates,
    vocabularyEvidence,
    vocabularyReviews,
    vocabularyActivities: [],
    wordbookProgress: [],
    wordbookEnrollments: [],
    vocabularyImportBatches: [],
    vocabularySessions: [],
  } as unknown as VocabularyStore;
}

test('createVocabularyMasteryIndex computes mastery in O(V+S+E+R) (<50ms for 3k/15k) and matches getVocabularyMastery byte-for-byte', () => {
  const createIndex = (MasteryModule as typeof MasteryModule & {
    createVocabularyMasteryIndex?: (store: Partial<VocabularyStore>) => {
      getMastery: (entryId: string, senseId?: string) => MasteryModule.VocabularyMastery;
    };
  }).createVocabularyMasteryIndex;

  expect(typeof createIndex).toBe('function');

  const store = makeLargeStore();

  // Warm one tiny call, then measure full 3,000-entry / 15,000-evidence build + 3,000 lookups.
  const t0 = performance.now();
  const index = createIndex!(store);
  const allMasteries = store.vocabulary.map(entry => index.getMastery(entry.id));
  const elapsedMs = performance.now() - t0;

  expect(allMasteries).toHaveLength(3000);
  expect(elapsedMs).toBeLessThan(50);

  // Verify exact deep parity across representative variants (multi-sense, sense-less evidence, manual, wrong, production, ordinary).
  const sampleIndices = [0, 1, 7, 10, 13, 14, 20, 37, 50, 74, 100, 130, 500, 999, 1500, 2999];
  for (const idx of sampleIndices) {
    const entry = store.vocabulary[idx];
    expect(allMasteries[idx]).toEqual(MasteryModule.getVocabularyMastery(store, entry.id));
    for (const sense of entry.senses) {
      expect(index.getMastery(entry.id, sense.id)).toEqual(MasteryModule.getVocabularyMastery(store, entry.id, sense.id));
    }
  }
});

test('slice invalidation honors vocabularyStates=[], ignoreVocabularyStates, vocabularySessions, wordbookProgress, catalogRevision, due time buckets, and drafts preservation', () => {
  const base = {
    vocabulary: [
      {
        id: 'w-1',
        term: 'mitigate',
        tags: [],
        sources: [{ type: 'wordbook', id: 'book:group:w-1', bookId: 'book', unitId: 'group' }],
        senses: [{ id: 's-1', pos: 'verb', definition: 'Make less severe', example: 'Mitigate risk.' }],
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'w-2',
        term: 'alleviate',
        tags: [],
        sources: [{ type: 'wordbook', id: 'book:group:w-2', bookId: 'book', unitId: 'group' }],
        senses: [{ id: 's-2', pos: 'verb', definition: 'Ease pain or difficulty', example: 'Alleviate poverty.' }],
        createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    vocabularyStates: [
      {
        id: 'st-1',
        entryId: 'w-1',
        senseId: 's-1',
        reviewCount: 1,
        manualStatus: 'familiar',
        statusSource: 'manual',
        wrong: { active: false, modes: {} },
        cards: { definition: { due: '2026-10-13T12:01:00Z' } },
      },
    ],
    vocabularyReviews: [{ id: 'r-1', entryId: 'w-1', senseId: 's-1', mode: 'definition', response: 'Make less severe', result: 'success' }],
    vocabularyEvidence: [],
    vocabularySessions: [],
    wordbookProgress: [],
    drafts: { q1: { text: 'initial' } },
  } as unknown as Partial<VocabularyStore> & { drafts?: Record<string, unknown>; catalogRevision?: number };

  // Unrelated drafts-only mutation preserves cached Set / queue reference identity.
  const learned1 = getLearnedVocabularyIds(base);
  const withDraftEdit = { ...base, drafts: { q1: { text: 'edited' } } };
  const learned2 = getLearnedVocabularyIds(withDraftEdit);
  expect(learned2).toBe(learned1);

  // { ...state, vocabularyStates: [] } invalidates mastery & due queue & manual learned state.
  expect(MasteryModule.getVocabularyMastery(base, 'w-1').effective).toBe('familiar');
  const clearedStates = { ...base, vocabularyStates: [] };
  expect(MasteryModule.getVocabularyMastery(clearedStates, 'w-1').effective).toBe('new');
  expect(getDueVocabularyReviewQueue(clearedStates, { now: '2026-10-14T00:00:00Z' })).toHaveLength(0);

  // ignoreVocabularyStates option invalidates cached queue without reusing vocabularyStates.
  const withDueNow = getDueVocabularyReviewQueue(base, { now: '2026-10-14T00:00:00Z' });
  expect(withDueNow.length).toBeGreaterThan(0);
  const ignoredStates = getDueVocabularyReviewQueue(base, { now: '2026-10-14T00:00:00Z', ignoreVocabularyStates: true } as unknown as Parameters<typeof getDueVocabularyReviewQueue>[1]);
  expect(ignoredStates).toHaveLength(0);

  // vocabularySessions invalidates learned IDs & group progress.
  const group = { id: 'group', bookId: 'book', studyEntryIds: ['w-1', 'w-2'] };
  expect(vocabularyGroupProgress(base, group)).toBe('In progress');
  const withSession = {
    ...base,
    vocabularySessions: [{
      id: 'vs-complete',
      status: 'submitted',
      mode: 'definition',
      selection: { kind: 'unit', bookId: 'book', unitId: 'group' },
      results: [{ entryId: 'w-1', response: 'Make less severe' }, { entryId: 'w-2', response: 'Ease pain' }],
    }],
  } as unknown as Partial<VocabularyStore>;
  expect(getLearnedVocabularyIds(withSession).has('w-2')).toBe(true);
  expect(vocabularyGroupProgress(withSession, group)).toBe('Studied');

  // wordbookProgress invalidates learned IDs & group progress.
  const withProgress = {
    ...base,
    wordbookProgress: [{ bookId: 'book', unitId: 'group', completedEntryIds: ['w-1', 'w-2'] }],
  } as unknown as Partial<VocabularyStore>;
  expect(getLearnedVocabularyIds(withProgress).has('w-2')).toBe(true);

  // catalogRevision / VOCABULARY_CATALOG membership addition invalidates historical attempt lookup.
  const withHistorical = {
    ...base,
    wordbookProgress: [{ bookId: 'book-cat', unitId: 'group-cat', sourceRecord: { id: 'hist-1', book_hierarchy_id: 'group-cat', correct_rate: '80' } }],
  } as unknown as Partial<VocabularyStore> & { catalogRevision?: number };
  expect(getLearnedVocabularyIds(withHistorical).has('w-catalog-new')).toBe(false);
  VOCABULARY_CATALOG.memberships.push({ id: 'book-cat:group-cat:w-catalog-new', bookId: 'book-cat', unitId: 'group-cat', entryId: 'w-catalog-new', order: 0 } as unknown as (typeof VOCABULARY_CATALOG.memberships)[number]);
  try {
    const bumped = { ...withHistorical, catalogRevision: 2 } as unknown as Partial<VocabularyStore>;
    expect(getLearnedVocabularyIds(bumped).has('w-catalog-new')).toBe(true);
  } finally {
    VOCABULARY_CATALOG.memberships.pop();
  }

  // vi.useFakeTimers() short time bucket for getDueVocabularyReviewQueue(state) without explicit `now`.
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
  expect(getDueVocabularyReviewQueue(base)).toHaveLength(0);
  vi.advanceTimersByTime(120_000); // 12:02:00Z -> past 12:01:00Z due timestamp
  expect(getDueVocabularyReviewQueue(base).map(card => card.entryId)).toEqual(['w-1']);
});
