import { expect, test } from 'vitest';
import { addVocabularyItem, collectVocabularyProduction, createAttempt, importAssessmentText, migrateState, recordVocabularyReview, syncProductionVocabularyEvidence, termOccurs } from '../../src/domain';

test('saving an essay records pending usage and only quoted feedback awards success', () => {
  const state = migrateState({});
  const entry = addVocabularyItem(state, { term: 'significant', meaning: 'Large enough to matter.' }).item!;
  const attempt = createAttempt(state, { questionId: 'q', essay: 'There was a significant increase in enrolment.', skill: 'writing' }, { id: () => 'essay-1', now: () => '2026-10-10T00:00:00Z' });
  expect(attempt.vocabularyTargets).toHaveLength(1);
  expect(state.vocabularyEvidence[0].result).toBe('pending');
  expect(state.vocabularyStates[0].dimensions.usage.successes).toBe(0);
  const file = `session_id: essay-1\noverall: 6\n\n## Summary\n\nGood wording.\n\n## Vocabulary evidence\n\n| Expression | Result | Evidence |\n|---|---|---|\n| significant | success | a significant increase in enrolment |`;
  importAssessmentText(state, file, 'score.md', { id: () => 'score-1', now: () => '2026-10-11T00:00:00Z' });
  expect(state.vocabularyStates.find(s => s.entryId === entry.id)!.dimensions.usage.successes).toBe(1);
  importAssessmentText(state, file, 'score.md');
  expect(state.vocabularyStates.find(s => s.entryId === entry.id)!.dimensions.usage.successes).toBe(1);
});

test('legacy rehydration retains newer manual familiarity and FSRS cards', () => {
  const raw = { lexicon: [{ term: 'account for', status: 'learning', reviewCount: 2 }] };
  const state = migrateState(raw);
  const entry = state.vocabulary[0];
  state.vocabularyStates[0].manualStatus = 'mastered';
  recordVocabularyReview(state, { entryId: entry.id, mode: 'dictation', result: 'success', occurredAt: '2026-10-10T00:00:00Z' });
  const hydrated = migrateState({ ...state, ...raw });
  expect(hydrated.vocabularyStates[0].manualStatus).toBe('mastered');
  expect(hydrated.vocabularyStates[0].cards.dictation!.reps).toBe(1);
});

test('termOccurs matches regular inflections and UK/US regional spelling variants', () => {
  expect(termOccurs('Governments implemented stricter policies.', 'implement')).toBe(true);
  expect(termOccurs('Several policies changed last year.', 'policy')).toBe(true);
  expect(termOccurs('The artist chose a vibrant color scheme.', 'colour')).toBe(true);
  expect(termOccurs('Teams must organize the data.', 'organise')).toBe(true);
});

test('a regional spelling only supplies production evidence for a compatible sense', () => {
  const state = migrateState({});
  const entry = addVocabularyItem(state, {
    term: 'story',
    senses: [
      { id: 'narrative', pos: 'noun', definition: 'An account of events.', example: 'Tell a story.' },
      { id: 'floor', pos: 'noun', definition: 'A floor of a building.', example: 'A two-story house.' },
    ],
  }).item!;
  addVocabularyItem(state, { term: 'practice', senses: [{ id: 'noun', pos: 'noun', definition: 'Repeated exercise.', example: '' }] });
  const attempt = { id: 'essay-floor', skill: 'writing' as const, essay: 'People practise on the top storey.', date: '2026-10-12T00:00:00Z' };
  const targets = collectVocabularyProduction(state, attempt);
  expect(targets).toEqual([expect.objectContaining({ entryId: entry.id, senseId: 'floor' })]);
  expect(termOccurs('We practise safety checks.', 'practice', 'verb')).toBe(true);
  expect(termOccurs('We practise safety checks.', 'practice', 'noun')).toBe(false);
  expect(termOccurs('We had a safety cheque.', 'safety check', 'noun')).toBe(false);
  const report = {
    id: 'feedback', date: '2026-10-13T00:00:00Z',
    vocabularyEvidenceRows: [{ term: 'story', result: 'success', evidence: 'top storey' }],
  };
  syncProductionVocabularyEvidence(state, report, { ...attempt, vocabularyTargets: [{ ...targets[0], senseId: 'narrative', definition: entry.senses[0].definition }] });
  expect(state.vocabularyReviews).toHaveLength(0);
  syncProductionVocabularyEvidence(state, report, { ...attempt, vocabularyTargets: targets });
  expect(state.vocabularyReviews).toEqual([expect.objectContaining({ senseId: 'floor', result: 'success' })]);
});

test('collectVocabularyProduction picks the context-matching sense instead of hardcoding senses[0]', () => {
  const state = migrateState({});
  const entry = addVocabularyItem(state, {
    term: 'bank',
    senses: [
      { id: 'river', pos: 'noun', definition: 'Land alongside a river.', example: 'We walked along the river bank.', collocations: ['river bank'] },
      { id: 'finance', pos: 'noun', definition: 'A financial institution that accepts deposits.', example: 'The central bank raised interest rates.', collocations: ['central bank', 'commercial bank'] },
    ],
  }).item!;
  const attempt = { id: 'essay-bank', skill: 'writing' as const, essay: 'The central bank adjusted interest rates to curb inflation.', date: '2026-10-12T00:00:00Z' };
  const targets = collectVocabularyProduction(state, attempt);
  expect(targets).toHaveLength(1);
  expect(targets[0]).toMatchObject({ entryId: entry.id, senseId: 'finance' });
});

test('syncProductionVocabularyEvidence normalizes whitespace, smart quotes, and dashes when verifying quotes', () => {
  const state = migrateState({});
  const entry = addVocabularyItem(state, { term: 'resilient', meaning: 'Able to recover quickly.' }).item!;
  const attempt = {
    id: 'essay-quote',
    skill: 'writing' as const,
    essay: 'City planners’   long–term goal is a “resilient” economy.',
    date: '2026-10-12T00:00:00Z',
    vocabularyTargets: [{ entryId: entry.id, senseId: entry.senses[0].id, term: 'resilient' }],
  };
  syncProductionVocabularyEvidence(
    state,
    {
      id: 'assess-quote',
      date: '2026-10-13T00:00:00Z',
      vocabularyEvidenceRows: [{ term: 'resilient', result: 'success', evidence: 'planners\' long-term goal is a "resilient" economy' }],
    },
    attempt,
  );
  expect(state.vocabularyStates.find(s => s.entryId === entry.id)!.dimensions.usage.successes).toBe(1);
});
