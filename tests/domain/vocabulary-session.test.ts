import { afterEach, describe, expect, test, vi } from 'vitest';
import { addVocabularyItem, getVocabularyReviewQueue, recordVocabularyReview, setVocabularyManualStatus } from '../../src/domain/vocabulary';
import { buildVocabularySessionCommit, createVocabularySession, evaluateVocabularySessionAnswer, updateVocabularySessionAnswer } from '../../src/domain/vocabulary/session';
import type { VocabularyStore } from '../../src/domain/vocabulary/types';

const fresh = (): VocabularyStore => ({ vocabulary: [], vocabularyStates: [], vocabularyEvidence: [], vocabularyReviews: [], vocabularyActivities: [], wordbookProgress: [], wordbookEnrollments: [], vocabularyImportBatches: [] });
function fixture(mode: 'dictation' | 'production' | 'distinction' = 'dictation') {
  const state = fresh();
  addVocabularyItem(state, { term: 'bank', senses: [{ id: 'money', definition: 'An institution that holds money.', example: 'The bank holds money.', pos: 'noun', synonyms: ['lender'], distinctions: ['Not a river bank.'] }, { id: 'river', definition: 'The land beside a river.', example: 'The river bank flooded.', pos: 'noun' }] });
  addVocabularyItem(state, { term: 'testword', meaning: 'A word used for testing.', example: 'A testword appears.' });
  return { state, cards: getVocabularyReviewQueue(state, { mode, dueOnly: false }) };
}

afterEach(() => vi.restoreAllMocks());

describe('vocabulary sessions', () => {
  test('whole units and retries retain every passed word while batches retain their preference cap', () => {
    const { cards } = fixture();
    const many = Array.from({ length: 235 }, (_, index) => ({ ...cards[0], id: `word-${index}:sense:dictation`, entryId: `word-${index}` }));
    const selection = { kind: 'unit' as const, bookId: 'ielts-listening-vocabulary', unitId: 'ielts-listening-vocabulary-chapter-03-group-12' };
    const unit = createVocabularySession(many, 'dictation', { sessionSize: 20 }, {}, selection);
    expect(unit.cardIds).toHaveLength(235);
    expect(unit.selection).toEqual(selection);
    expect(createVocabularySession(many, 'dictation', { sessionSize: 1 }, {}, { kind: 'retry' }).cardIds).toHaveLength(235);
    expect(createVocabularySession(many, 'dictation', { sessionSize: 500 }, {}, { kind: 'batch' }).cardIds).toHaveLength(100);
    expect(createVocabularySession(many, 'dictation', { sessionSize: 20 }).cardIds).toHaveLength(20);
  });

  test('persists flagged results and the selected unit in the committed record', () => {
    const { state, cards } = fixture();
    const session = createVocabularySession(cards, 'dictation', {}, {}, { kind: 'unit', bookId: 'book', unitId: 'unit' });
    session.answers[cards[0].id] = { response: cards[0].entry.term, durationMs: 0, answeredAt: session.startedAt, flagged: true };
    const result = buildVocabularySessionCommit(state, session, cards);
    expect(result.results[0].flagged).toBe(true);
    expect(result.sessionRecord.selection).toEqual({ kind: 'unit', bookId: 'book', unitId: 'unit' });
  });

  test('rejects malformed session selection identities', () => {
    const { cards } = fixture();
    expect(() => createVocabularySession(cards, 'dictation', {}, {}, { kind: 'unit', bookId: '', unitId: 'unit' })).toThrow();
    expect(() => createVocabularySession(cards, 'dictation', {}, {}, { kind: 'unit', bookId: 'book', unitId: '__proto__' })).toThrow();
    const session = createVocabularySession(cards, 'dictation', {});
    expect(() => buildVocabularySessionCommit(fixture().state, { ...session, selection: { kind: 'unit', bookId: '', unitId: 'unit' } }, cards)).toThrow();
  });

  test('rejects whole selections above the recovery safety bound', () => {
    const { cards } = fixture();
    const many = Array.from({ length: 10001 }, (_, index) => ({ ...cards[0], id: `word-${index}`, entryId: `word-${index}` }));
    expect(() => createVocabularySession(many, 'dictation', {}, {}, { kind: 'retry' })).toThrow();
  });
  test('takes a bounded versioned content snapshot and deduplicates dictation across senses', () => {
    const { cards } = fixture();
    const session = createVocabularySession(cards.concat(cards), 'dictation', { sessionSize: 100 }, { bookId: 'book' });
    expect(session.cardIds).toHaveLength(2);
    expect(new Set(session.cardIds.map(card => card.entryId)).size).toBe(2);
    expect(session).toMatchObject({ status: 'active', index: 0, answers: {}, filter: { bookId: 'book' } });
    expect(session.cardSnapshots?.[0].entry.senses[0].definition).toBe('An institution that holds money.');
    expect(session.contentVersion).toBeTruthy();
    expect(createVocabularySession(cards, 'dictation', { sessionSize: 1 }).cardIds).toHaveLength(1);
  });

  test('keeps non-dictation senses distinct and sorts due order before bounding', () => {
    const { cards } = fixture('production');
    cards[0].dueAt = '2030-01-01T00:00:00Z';
    cards[1].dueAt = '2020-01-01T00:00:00Z';
    cards[0].scheduledDueAt = cards[0].dueAt;
    cards[1].scheduledDueAt = cards[1].dueAt;
    const session = createVocabularySession(cards, 'production', { sessionSize: 100, order: 'due' });
    expect(session.cardIds).toHaveLength(3);
    expect(session.cardIds[0].id).toBe(cards[1].id);
  });

  test('saves edits immutably and rejects unknown cards or already submitted sessions', () => {
    const { cards } = fixture();
    const session = createVocabularySession(cards, 'dictation', {});
    const updated = updateVocabularySessionAnswer(session, session.cardIds[0].id, 'BANK', { durationMs: 750 });
    expect(updated.answers[session.cardIds[0].id]).toMatchObject({ response: 'BANK', durationMs: 750 });
    expect(session.answers).toEqual({});
    expect(() => updateVocabularySessionAnswer(session, 'missing', 'answer')).toThrow();
    expect(() => updateVocabularySessionAnswer({ ...session, status: 'submitted' }, session.cardIds[0].id, 'answer')).toThrow();
  });

  test('compares normalized objective answers and detects unfinished answers', () => {
    const { cards } = fixture();
    const card = cards.find(card => card.entry.term === 'bank')!;
    expect(evaluateVocabularySessionAnswer(card, '  BANK  ').result).toBe('success');
    expect(evaluateVocabularySessionAnswer(card, '').result).toBe('failure');
    expect(evaluateVocabularySessionAnswer(card, '').errorType).toBe('unanswered');
    expect(evaluateVocabularySessionAnswer(card, 'bak').errorType).toBe('missing letters');
  });

  test('accepts authored distinction answers and normalizes fallback synonyms', () => {
    const { cards } = fixture('distinction');
    const card = cards[0];
    expect(evaluateVocabularySessionAnswer(card, ' LENDER ').result).toBe('success');
    card.entry.senses.find(sense => sense.id === card.senseId)!.distinctionTask = { prompt: 'Choose the meaning.', options: ['money', 'land'], answer: 'money', explanation: 'This sense holds money.' };
    expect(evaluateVocabularySessionAnswer(card, ' MONEY ').result).toBe('success');
    expect(evaluateVocabularySessionAnswer(card, 'wrong').expectedAnswer).toBe('money');
    expect(evaluateVocabularySessionAnswer(card, 'lender').result).toBe('failure');
  });

  test('production stays pending unless the learner explicitly reports a result', () => {
    const { cards } = fixture('production');
    expect(evaluateVocabularySessionAnswer(cards[0], 'A bank.').result).toBe('pending');
    expect(evaluateVocabularySessionAnswer(cards[0], 'A bank.', { result: 'success' }).result).toBe('pending');
    expect(evaluateVocabularySessionAnswer(cards[0], 'A bank.', { result: 'partial', verification: 'self-reported' }).result).toBe('partial');
    expect(evaluateVocabularySessionAnswer(cards[0], '   ').result).toBe('failure');
  });

  test('prepares one atomic cloned batch without altering unpracticed dimensions or manual familiarity', () => {
    const { state, cards } = fixture();
    const bank = cards.find(card => card.entry.term === 'bank')!;
    setVocabularyManualStatus(state, bank.entryId, 'familiar');
    let session = createVocabularySession(cards, 'dictation', {});
    session = updateVocabularySessionAnswer(session, bank.id, 'bank');
    session = { ...session, submittedAt: '2026-10-10T10:00:00.000Z' };
    const commit = buildVocabularySessionCommit(state, session, cards);
    expect(state.vocabularyReviews).toHaveLength(0);
    expect(commit.state.vocabularyReviews).toHaveLength(1);
    expect(commit.summary).toEqual({ total: 2, correct: 1, incorrect: 0, pending: 0, unanswered: 1 });
    expect(commit.results.find(row => row.entryId !== bank.entryId)).toMatchObject({result:'pending', errorType:'unanswered'});
    expect(commit.state.vocabularyStates.filter(row => row.entryId !== bank.entryId)).toEqual(state.vocabularyStates.filter(row => row.entryId !== bank.entryId));
    expect(commit.sessionRecord.reviewIds).toEqual(commit.state.vocabularyReviews.map(row => row.id));
    const learning = commit.state.vocabularyStates.find(row => row.entryId === bank.entryId && row.senseId === bank.senseId)!;
    expect(learning.manualStatus).toBe('familiar');
    expect(learning.dimensions.meaning.successes).toBe(0);
    expect(learning.dimensions.listening.successes).toBe(1);
    expect(commit.sessionRecord).toMatchObject({ id: session.id, status: 'submitted', submittedAt: '2026-10-10T10:00:00.000Z' });
    expect(commit.state.vocabularyReviews[0].id).toBe(`${session.id}:${session.cardIds[0].id}`);
  });

  test('rebuilding an already persisted session keeps one review and one summary per card', () => {
    const { state, cards } = fixture();
    let session = { ...createVocabularySession(cards, 'dictation', {}), submittedAt: '2026-10-10T10:00:00.000Z' };
    for (const card of session.cardIds) session = { ...updateVocabularySessionAnswer(session, card.id, 'answer'), submittedAt: session.submittedAt };
    const first = buildVocabularySessionCommit(state, session, cards);
    const retry = buildVocabularySessionCommit(first.state, session, cards);
    expect(retry.state.vocabularyReviews).toHaveLength(2);
    expect((retry.state as any).vocabularySessions).toHaveLength(1);
    expect(retry.state.vocabularyEvidence).toHaveLength(4);
  });

  test('refuses a batch when a frozen card was removed, archived, remapped or duplicated', () => {
    const { state, cards } = fixture();
    const session = createVocabularySession(cards, 'dictation', {});
    state.vocabulary[0].tags.push('archived');
    expect(() => buildVocabularySessionCommit(state, session, cards)).toThrow();
    state.vocabulary[0].tags = [];
    state.vocabulary[0].senses = [];
    expect(() => buildVocabularySessionCommit(state, session, cards)).toThrow();
    expect(() => buildVocabularySessionCommit(state, { ...session, cardIds: [session.cardIds[0], session.cardIds[0]] }, cards)).toThrow();
    expect(state.vocabularyReviews).toHaveLength(0);
  });

  test('audio sessions record completed listening once without vocabulary mastery or wrong-word changes', () => {
    const { state, cards } = fixture();
    let session = createVocabularySession(cards, 'audio', { mode: 'audio' });
    session = updateVocabularySessionAnswer(session, session.cardIds[0].id, 'listened');
    const commit = buildVocabularySessionCommit(state, session, cards);
    expect(commit.state.vocabularyActivities).toHaveLength(1);
    expect(commit.state.vocabularyReviews).toHaveLength(0);
    expect(commit.state.vocabularyEvidence).toHaveLength(0);
    expect(commit.summary).toEqual({ total: 2, correct: 0, incorrect: 0, pending: 0, listened: 1 });
    expect(commit.sessionRecord.reviewIds).toEqual([]);
    expect(buildVocabularySessionCommit(commit.state, session, cards).state.vocabularyActivities).toHaveLength(1);
    expect(state.vocabularyActivities).toHaveLength(0);
  });

  test('batch review events retain source and session ownership and one preparation timestamp', () => {
    const { state, cards } = fixture();
    let session = { ...createVocabularySession(cards, 'dictation', {}, { bookId: 'b', unitId: 'u' }), submittedAt: '2026-10-10T11:00:00.000Z' };
    for (const card of session.cardIds) session = { ...updateVocabularySessionAnswer(session, card.id, 'answer'), submittedAt: session.submittedAt };
    const commit = buildVocabularySessionCommit(state, session, cards);
    expect(commit.state.vocabularyReviews[0]).toMatchObject({ sessionId: session.id, bookId: 'b', unitId: 'u', occurredAt: session.submittedAt });
    expect(commit.state.vocabularyEvidence[0]).toMatchObject({ sessionId: session.id, occurredAt: session.submittedAt });
    expect(commit.sessionRecord.reviewIds).toHaveLength(2);
  });

  test('validates the whole batch before recording a renamed or mismatched card', () => {
    const { state, cards } = fixture();
    const frozen = structuredClone(cards);
    const session = createVocabularySession(frozen, 'dictation', {});
    state.vocabulary.find(entry => entry.id === session.cardIds[1].entryId)!.term = 'renamed';
    expect(() => buildVocabularySessionCommit(state, session, frozen)).toThrow();
    expect(state.vocabularyReviews).toHaveLength(0);
    const mismatched = { ...session, cardIds: [{ ...session.cardIds[0], mode: 'definition' as const }] };
    expect(() => buildVocabularySessionCommit(state, mismatched, frozen)).toThrow();
  });

  test('normalizes bounds and leaves caller input arrays untouched', () => {
    const { cards } = fixture();
    const ids = cards.map(card => card.id);
    const session = createVocabularySession(cards, 'dictation', { sessionSize: 200, order: 'random' });
    expect(session.preferences.sessionSize).toBe(100);
    expect(cards.map(card => card.id)).toEqual(ids);
  });

  test('keeps the prepared preference and filter snapshot isolated from later caller edits', () => {
    const { state, cards } = fixture();
    const session = createVocabularySession(cards, 'dictation', {}, { bookId: 'original' });
    const commit = buildVocabularySessionCommit(state, session, cards);
    session.preferences.volume = 0;
    session.filter.bookId = 'changed';
    expect(commit.sessionRecord.preferences.volume).toBe(1);
    expect(commit.sessionRecord.filter.bookId).toBe('original');
  });

  test('immediate-feedback revealed answers without usedHint qualify for Rating.Easy, while usedHint persists across edits and blocks Rating.Easy', () => {
    const buildState = () => {
      const { state, cards } = fixture();
      const target = cards[0];
      recordVocabularyReview(state, { entryId: target.entryId, senseId: target.senseId, mode: 'dictation', result: 'success', occurredAt: '2026-10-01T10:00:00Z', durationMs: 8000 });
      recordVocabularyReview(state, { entryId: target.entryId, senseId: target.senseId, mode: 'dictation', result: 'success', occurredAt: '2026-10-01T10:20:00Z', durationMs: 8000 });
      return { state, cards: getVocabularyReviewQueue(state, { mode: 'dictation', dueOnly: false }) };
    };

    const fastUnassisted = buildState();
    const cardA = fastUnassisted.cards[0];
    let sessionA = createVocabularySession([cardA], 'dictation', { feedback: 'immediate' });
    sessionA = updateVocabularySessionAnswer(sessionA, cardA.id, cardA.entry.term, { durationMs: 2000 });
    sessionA = {
      ...sessionA,
      submittedAt: '2026-10-05T10:00:00.000Z',
      answers: {
        ...sessionA.answers,
        [cardA.id]: { ...sessionA.answers[cardA.id], revealed: true, result: 'success' },
      },
    };
    const commitA = buildVocabularySessionCommit(fastUnassisted.state, sessionA, [cardA]);
    const dueUnassisted = Date.parse(String(commitA.state.vocabularyStates.find(s => s.entryId === cardA.entryId && s.senseId === cardA.senseId)!.cards.dictation!.due));

    const fastHinted = buildState();
    const cardB = fastHinted.cards[0];
    let sessionB = createVocabularySession([cardB], 'dictation', { feedback: 'immediate' });
    sessionB = updateVocabularySessionAnswer(sessionB, cardB.id, '', { durationMs: 0, usedHint: true } as any);
    // Subsequent typing without usedHint in options must preserve usedHint: true
    sessionB = updateVocabularySessionAnswer(sessionB, cardB.id, cardB.entry.term, { durationMs: 2000 });
    expect((sessionB.answers[cardB.id] as any).usedHint).toBe(true);
    sessionB = {
      ...sessionB,
      submittedAt: '2026-10-05T10:00:00.000Z',
      answers: {
        ...sessionB.answers,
        [cardB.id]: { ...sessionB.answers[cardB.id], revealed: true, result: 'success' },
      },
    };
    const commitB = buildVocabularySessionCommit(fastHinted.state, sessionB, [cardB]);
    const dueHinted = Date.parse(String(commitB.state.vocabularyStates.find(s => s.entryId === cardB.entryId && s.senseId === cardB.senseId)!.cards.dictation!.due));

    expect(dueUnassisted).toBeGreaterThan(dueHinted);
  });
});
