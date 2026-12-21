import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDueVocabularyReviewQueue, getLearnedVocabularyIds, getVocabularyPracticeResults, vocabularyGroupProgress } from './progress';
import { getActiveWrongWords } from './index';
import type { VocabularyStore } from './types';
vi.mock('./catalog', () => ({ VOCABULARY_CATALOG: { entries: [], memberships: [{ bookId: 'book', unitId: 'group', entryId: 'one' }] } }));
const group = { id: 'group', bookId: 'book', studyEntryIds: ['one', 'two'] };
describe('account-scoped vocabulary learning evidence', () => {
  it('recognizes a reliable historical group attempt including zero grade', () => {
    const state = { wordbookProgress: [{ bookId: 'book', unitId: 'group', sourceRecord: { id: 'attempt', book_hierarchy_id: 'group', correct_rate: '0' } }] } as unknown as Partial<VocabularyStore>;
    expect(vocabularyGroupProgress(state, group)).toBe('Studied');
    expect(getLearnedVocabularyIds(state).has('one')).toBe(true);
    expect(getLearnedVocabularyIds({}).size).toBe(0);
  });
  it('does not treat enrollment, total counts or ungraded summaries as attempts', () => {
    const state = { wordbookEnrollments: [{bookId:'book'}], wordbookProgress: [{bookId:'book',unitId:'group',status:'completed',sourceRecord:{id:'row',correct_rate:''},sourceReports:{allCount:100}}] } as unknown as Partial<VocabularyStore>;
    expect(vocabularyGroupProgress(state, group)).toBe('Not started');
    expect(getLearnedVocabularyIds(state).size).toBe(0);
  });
  it('keeps partial and specialist attempts in progress', () => {
    const state = { vocabularySessions: [{status:'submitted',mode:'dictation',selection:{kind:'batch'},results:[{entryId:'one',response:'x'}]}] };
    const storeState = state as unknown as Partial<VocabularyStore>;
    expect(vocabularyGroupProgress(storeState, group)).toBe('In progress');
    expect([...getLearnedVocabularyIds(storeState)]).toEqual(['one']);
    state.vocabularySessions[0].results.push({entryId:'two',response:'y'});
    expect(vocabularyGroupProgress(storeState, group)).toBe('In progress');
    state.vocabularySessions[0].selection={kind:'unit',bookId:'book',unitId:'group'} as { kind: string; bookId?: string; unitId?: string };
    expect(vocabularyGroupProgress(storeState, group)).toBe('Studied');
  });
  it('retains completed learning batches from light session metadata and saved reviews', () => {
    const state = {
      vocabularyGroupAttempts: [{ id: 'batch-session', status: 'submitted', mode: 'dictation', selection: { kind: 'learning-batch', bookId: 'book', unitId: 'group', cards: [{entryId:'one',senseId:'s1'},{entryId:'two',senseId:'s2'}] } }],
      vocabularyReviews: [
        { id: 'batch-session:one:s1:dictation', entryId:'one',senseId:'s1',mode:'dictation',response:'one' },
        { id: 'batch-session:two:s2:dictation', sessionId:'batch-session',entryId:'two',senseId:'s2',mode:'dictation',response:'two' },
      ],
      wordbookProgress: [{bookId:'book',unitId:'group',completedEntryIds:['one','two']}],
    };
    const storeState = state as unknown as Partial<VocabularyStore>;
    expect(vocabularyGroupProgress(storeState, group)).toBe('Studied');
    state.vocabularyReviews[1].response='';
    expect(vocabularyGroupProgress(storeState, group)).toBe('In progress');
    state.vocabularyReviews[1].response='two';
    state.vocabularyGroupAttempts[0].selection.kind='specialist';
    expect(vocabularyGroupProgress(storeState, group)).toBe('In progress');
  });
});

it('blank objective submissions do not manufacture learned evidence',()=>{const state={vocabularyReviews:[{entryId:'one',response:'',result:'failure'}],vocabularyEvidence:[{entryId:'one',response:'',mode:'dictation',verification:'objective'}],vocabularySessions:[{status:'submitted',mode:'dictation',results:[{entryId:'one',response:''}]}]} as unknown as Partial<VocabularyStore>;expect(getLearnedVocabularyIds(state).size).toBe(0);expect(vocabularyGroupProgress(state,group)).toBe('Not started');});

it('due review excludes unlearned words and respects mode and scheduled dates', () => {
  const state = {
    vocabulary: ['one', 'two'].map(id => ({ id, term: id, tags: [], sources: [], senses: [{ id: 'sense', definition: 'Meaning', example: '' }], createdAt: '2026-01-01' })),
    vocabularyReviews: [{ entryId: 'one', response: 'Meaning', result: 'success' }],
    vocabularyStates: [] as Array<Record<string, unknown>>,
  };
  const storeState = state as unknown as Partial<VocabularyStore>;
  expect(getDueVocabularyReviewQueue(storeState, { now: '2026-10-13' })).toHaveLength(0);
  state.vocabularyStates = [{ entryId: 'one', senseId: 'sense', cards: { definition: { due: '2026-10-12' }, dictation: { due: '2027-01-01' } } }];
  expect(getDueVocabularyReviewQueue(storeState, { now: '2026-10-13' }).map(card => card.mode)).toEqual(['definition']);
  expect(getDueVocabularyReviewQueue(storeState, { mode: 'dictation', now: '2026-10-13' })).toHaveLength(0);
  state.vocabularyStates = [{ entryId: 'one', senseId: 'sense', cards: { definition: { due: '2027-01-01' } } }];
  expect(getDueVocabularyReviewQueue(storeState, { mode: 'definition', now: '2026-10-13' })).toHaveLength(0);
});

it('range results exclude undated imports and do not count a review again for each dimension', () => {
  const state = {
    vocabularyReviews: [{ id: 'recent', entryId: 'one', occurredAt: '2026-10-12', mode: 'dictation' }, { id: 'old', entryId: 'two', occurredAt: '2026-01-01' }, { id: 'import', entryId: 'three', occurredAt: null, updatedAt: '2026-10-12' }],
    vocabularyEvidence: [{ id: 'recent:listening', entryId: 'one', dimension: 'listening', sourceId: 'recent', occurredAt: '2026-10-12' }, { id: 'recent:spelling', entryId: 'one', dimension: 'spelling', sourceId: 'recent', occurredAt: '2026-10-12' }, { id: 'independent', entryId: 'two', dimension: 'meaning', occurredAt: '2026-10-11' }],
  } as unknown as Partial<VocabularyStore>;
  expect(getVocabularyPracticeResults(state, Date.parse('2026-10-06')).map(row => row.id)).toEqual(['recent', 'independent']);
  expect(getVocabularyPracticeResults(state, 0)).toHaveLength(4);
});

describe('slice memoization across vocabulary progress and wrong-word selectors', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('memoizes getLearnedVocabularyIds, getDueVocabularyReviewQueue, vocabularyGroupProgress, and getActiveWrongWords across unrelated slice changes and invalidates on relevant slices', () => {
    const base = {
      vocabulary: [
        { id: 'one', term: 'one', tags: [], sources: [{ type: 'wordbook', id: 'book:group:one', bookId: 'book', unitId: 'group' }], senses: [{ id: 's1', definition: 'Meaning one', example: '' }], createdAt: '2026-01-01' },
        { id: 'two', term: 'two', tags: [], sources: [{ type: 'wordbook', id: 'book:group:two', bookId: 'book', unitId: 'group' }], senses: [{ id: 's2', definition: 'Meaning two', example: '' }], createdAt: '2026-01-01' },
      ],
      vocabularyStates: [
        {
          id: 'st-1',
          entryId: 'one',
          senseId: 's1',
          reviewCount: 1,
          wrong: { active: true, lastFailureAt: '2026-10-12T00:00:00Z', modes: { definition: { active: true, failures: 1 } } },
          cards: { definition: { due: '2026-10-12T00:00:00Z' } },
          dimensions: {},
        },
      ],
      vocabularyReviews: [{ id: 'r1', entryId: 'one', senseId: 's1', mode: 'definition', response: 'Meaning one', result: 'success' }],
      vocabularyEvidence: [],
      vocabularySessions: [],
      wordbookProgress: [],
      drafts: { q1: { text: 'initial' } },
    };
    const baseStore = base as unknown as Partial<VocabularyStore>;

    // Unrelated drafts slice mutation preserves cached Set / array references.
    const learned1 = getLearnedVocabularyIds(baseStore);
    const due1 = getDueVocabularyReviewQueue(baseStore, { now: '2026-10-13T00:00:00Z' });
    const wrong1 = getActiveWrongWords(baseStore);
    expect(vocabularyGroupProgress(baseStore, group)).toBe('In progress');

    const unrelated = { ...base, drafts: { q1: { text: 'changed' } } } as unknown as Partial<VocabularyStore>;
    expect(getLearnedVocabularyIds(unrelated)).toBe(learned1);
    expect(getDueVocabularyReviewQueue(unrelated, { now: '2026-10-13T00:00:00Z' })).toBe(due1);
    expect(getActiveWrongWords(unrelated)).toBe(wrong1);
    expect(vocabularyGroupProgress(unrelated, group)).toBe('In progress');

    // Relevant slice updates invalidate cleanly.
    const resolvedWrong = {
      ...base,
      vocabularyStates: [{ ...base.vocabularyStates[0], wrong: { active: false, modes: {} }, cards: { definition: { due: '2026-10-20T00:00:00Z' } } }],
    } as unknown as Partial<VocabularyStore>;
    expect(getActiveWrongWords(resolvedWrong)).toHaveLength(0);
    expect(getDueVocabularyReviewQueue(resolvedWrong, { now: '2026-10-13T00:00:00Z' })).toHaveLength(0);

    const completedSession = {
      ...base,
      vocabularySessions: [{
        id: 'sess-complete',
        status: 'submitted',
        mode: 'definition',
        selection: { kind: 'unit', bookId: 'book', unitId: 'group' },
        results: [{ entryId: 'one', response: 'Meaning one' }, { entryId: 'two', response: 'Meaning two' }],
      }],
    } as unknown as Partial<VocabularyStore>;
    expect(getLearnedVocabularyIds(completedSession).has('two')).toBe(true);
    expect(vocabularyGroupProgress(completedSession, group)).toBe('Studied');
  });
});
