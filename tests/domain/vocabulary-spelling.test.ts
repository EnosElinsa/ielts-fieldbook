import { expect, test } from 'vitest';
import { addVocabularyItem, getVocabularyReviewQueue, recordVocabularyReview } from '../../src/domain/vocabulary';
import { matchesDictationSpelling } from '../../src/domain/vocabulary/spelling';
import { resolveRegionalSpellingWrongWords } from '../../src/domain/vocabulary/regionalWrongWords';
import { evaluateVocabularySessionAnswer } from '../../src/domain/vocabulary/session';
import type { VocabularyStore } from '../../src/domain/vocabulary/types';
import { presentVocabularySession } from '../../src/domain/vocabulary/sessionPresentation';
import type { VocabularySessionRecord } from '../../src/domain/vocabulary/session';

const fresh = (): VocabularyStore => ({ vocabulary: [], vocabularyStates: [], vocabularyEvidence: [], vocabularyReviews: [], vocabularyActivities: [], wordbookProgress: [], wordbookEnrollments: [], vocabularyImportBatches: [] });
test.each([
  ['practice', 'practise', 'noun', 'Repeated exercise.', 'failure'],
  ['practice', 'practise', 'verb', 'To rehearse a skill.', 'success'],
  ['license', 'licence', 'verb', 'To give permission.', 'failure'],
  ['license', 'licence', 'noun', 'A permit.', 'success'],
  ['tire', 'tyre', 'verb', 'To become weary.', 'failure'],
  ['story', 'storey', 'noun', 'An account of real or fictional events.', 'failure'],
  ['story', 'storey', 'noun', 'A floor of a building.', 'success'],
  ['program', 'programme', 'noun', 'Instructions for a computer.', 'failure'],
  ['check', 'cheque', 'noun', 'An inspection or examination.', 'failure'],
  ['check', 'cheque', 'noun', 'A written instruction to a bank to pay a specific amount of money.', 'success'],
])('grades %s / %s in the assessed %s sense (%s)', (term, response, pos, definition, result) => {
  const state = fresh();
  const entry = addVocabularyItem(state, { term, senses: [{ id: 'target', pos, definition, example: '' }] }).item!;
  const card = getVocabularyReviewQueue(state, { mode: 'dictation', dueOnly: false })[0];
  expect(evaluateVocabularySessionAnswer(card, response).result).toBe(result);
  expect(evaluateVocabularySessionAnswer({ ...card, mode: 'definition' }, response).result).toBe(result);
  expect(evaluateVocabularySessionAnswer({ ...card, mode: 'cloze', task: { prompt: '____', explanation: '', acceptedAnswers: [term] } }, response).result).toBe(result);
  const row = { ...evaluateVocabularySessionAnswer(card, response), result: 'failure' };
  const record = { mode: 'dictation', summary: {}, results: [row], cardSnapshots: [card] } as unknown as VocabularySessionRecord;
  expect(presentVocabularySession(record).results[0].result).toBe(result);
  expect(row.result).toBe('failure');
  recordVocabularyReview(state, { entryId: entry.id, senseId: card.senseId, mode: 'dictation', result: 'failure', response, occurredAt: '2026-01-01T12:00:00Z' });
  expect(resolveRegionalSpellingWrongWords(state)).toHaveLength(result === 'failure' ? 0 : 1);
});

test.each([
  ['colour', 'COLOR'], ['organisations', 'organizations'], ['travelling', 'traveling'],
  ['shopping centre', 'shopping center'], ['theatres', 'theaters'], ['cancelled', 'canceled'],
  ['analyse', 'analyze'], ['grey-coloured', 'gray-colored'], ['metres', 'meters'],
  ['practise', 'practice'], ['licence', 'license'], ['programmes', 'programs'],
])('dictation accepts regional spellings: %s / %s', (uk, us) => {
  expect(matchesDictationSpelling(uk, us)).toBe(true);
  expect(matchesDictationSpelling(us, uk)).toBe(true);
  const state = fresh(); addVocabularyItem(state, { term: uk, meaning: 'A term used in this spelling exercise.' });
  expect(evaluateVocabularySessionAnswer(getVocabularyReviewQueue(state, { mode: 'dictation', dueOnly: false })[0], us).result).toBe('success');
});
test.each([['colour', 'colur'], ['metre', 'metro'], ['organ', 'orgon'], ['price', 'prize'], ['advice', 'advise'], ['colour', 'colors'], ['shopping centre', 'shopping centers'], ['grey', ''], ['humorous', 'humourous']])('rejects genuine spelling or form errors: %s / %s', (word, response) => {
  expect(matchesDictationSpelling(word, response)).toBe(false);
});
test('regional equivalence preserves vocabulary identity while accepting regional variants across objective modes', () => {
  const state = fresh(); addVocabularyItem(state, { term: 'colour', meaning: 'A visual property.' }); addVocabularyItem(state, { term: 'color', meaning: 'A visual property.' });
  expect(state.vocabulary).toHaveLength(2);
  expect(evaluateVocabularySessionAnswer(getVocabularyReviewQueue(state, { mode: 'definition', dueOnly: false }).find(card => card.entry.term === 'colour')!, 'color').result).toBe('success');

  const taskState = fresh();
  addVocabularyItem(taskState, {
    term: 'analyse',
    senses: [{
      id: 'sense-analyse',
      definition: 'Examine something carefully.',
      example: 'We analyse the data.',
      pos: 'verb',
      synonyms: ['realise'],
      distinctions: ['Not guess.'],
      distinctionTask: { prompt: 'Choose the closest synonym.', options: ['realise', 'ignore'], answer: 'realise', explanation: 'Both mean understand clearly.' },
    }],
  });
  const clozeCard = { ...getVocabularyReviewQueue(taskState, { mode: 'definition', dueOnly: false })[0], mode: 'cloze' as const, task: { prompt: 'We ___ the data.', acceptedAnswers: ['analyse'], explanation: 'Examine carefully.' } };
  const synonymCard = { ...clozeCard, mode: 'synonym' as const, task: { prompt: 'Synonym of inspect:', acceptedAnswers: ['analyse'], explanation: 'Examine carefully.' } };
  const distinctionCard = getVocabularyReviewQueue(taskState, { mode: 'distinction', dueOnly: false })[0];
  expect(evaluateVocabularySessionAnswer(clozeCard, 'analyze').result).toBe('success');
  expect(evaluateVocabularySessionAnswer(synonymCard, 'analyze').result).toBe('success');
  expect(evaluateVocabularySessionAnswer(distinctionCard, 'realize').result).toBe('success');
});
test('distinction cards reject explicit regional-spelling distractors like practise for practice', () => {
  const state = fresh();
  addVocabularyItem(state, {
    term: 'practice',
    senses: [{
      id: 'sense-practice',
      definition: 'Repeated exercise to improve a skill.',
      example: 'Daily practice helps.',
      pos: 'noun',
      synonyms: ['training'],
      distinctions: ['Noun form uses -ce; verb form in British English uses -se.'],
      distinctionTask: {
        prompt: 'Choose the noun form.',
        options: ['practice', 'practise'],
        answer: 'practice',
        explanation: 'Practice is the noun.',
      },
    }],
  });
  const distinctionCard = getVocabularyReviewQueue(state, { mode: 'distinction', dueOnly: false })[0];
  expect(evaluateVocabularySessionAnswer(distinctionCard, 'practise').result).toBe('failure');
  expect(evaluateVocabularySessionAnswer(distinctionCard, 'practice').result).toBe('success');

  const taskCard = {
    ...distinctionCard,
    task: {
      prompt: 'Choose the noun form.',
      options: ['practice', 'practise'],
      acceptedAnswers: ['practice'],
      explanation: 'Practice is the noun.',
    },
  };
  expect(evaluateVocabularySessionAnswer(taskCard, 'practise').result).toBe('failure');
  expect(evaluateVocabularySessionAnswer(taskCard, 'practice').result).toBe('success');
});
test('clears only regional dictation flags and retains original histories and other modes', () => {
  const state = fresh(); const entry = addVocabularyItem(state, { term: 'colour' }).item!;
  recordVocabularyReview(state, { entryId: entry.id, mode: 'dictation', result: 'failure', response: 'color', occurredAt: '2026-01-01T00:00:00Z' });
  recordVocabularyReview(state, { entryId: entry.id, mode: 'definition', result: 'failure', response: '', occurredAt: '2026-01-02T00:00:00Z' });
  const history = JSON.stringify([state.vocabularyReviews, state.vocabularyEvidence, state.vocabularyStates[0].cards, state.vocabularyStates[0].dimensions]);
  expect(resolveRegionalSpellingWrongWords(state)).toHaveLength(1);
  expect(state.vocabularyStates[0].wrong.modes.dictation?.active).toBe(false);
  expect(state.vocabularyStates[0].wrong.active).toBe(true);
  expect(JSON.stringify([state.vocabularyReviews, state.vocabularyEvidence, state.vocabularyStates[0].cards, state.vocabularyStates[0].dimensions])).toBe(history);
  expect(resolveRegionalSpellingWrongWords(state)).toEqual([]);
});
test('leaves genuine and unknown failures in the wrong list', () => {
  const state = fresh(); const entry = addVocabularyItem(state, { term: 'colour' }).item!;
  recordVocabularyReview(state, { entryId: entry.id, mode: 'dictation', result: 'failure', response: 'colur', occurredAt: '2026-01-01T00:00:00Z' });
  recordVocabularyReview(state, { entryId: entry.id, mode: 'dictation', result: 'failure', response: 'color', occurredAt: '2026-01-02T00:00:00Z' });
  expect(resolveRegionalSpellingWrongWords(state)).toEqual([]);
  state.vocabularyReviews = []; state.vocabularyEvidence = [];
  expect(resolveRegionalSpellingWrongWords(state)).toEqual([]);
});
test('undated imported answers can prove a regional error without invented dates', () => {
  const state = fresh(); const entry = addVocabularyItem(state, { term: 'travelling' }).item!;
  const learning = state.vocabularyStates[0]; learning.wrong.active = true; learning.wrong.modes.dictation = { active: true, successesSinceFailure: 0 };
  state.vocabularyReviews.push({ id: 'imported', entryId: entry.id, senseId: learning.senseId, mode: 'dictation', result: 'failure', response: 'traveling', occurredAt: null, updatedAt: '2026-01-01', imported: true });
  state.vocabularyImportBatches.push({ id: 'batch', summaries: [{ entryId: entry.id, currentlyWrong: true, undatedHistory: [{ correct: false, response: 'traveling' }] }] });
  expect(resolveRegionalSpellingWrongWords(state)).toEqual([learning.id]);
  expect(state.vocabularyReviews[0].occurredAt).toBeNull();
});
test('historical dictation presentation corrects regional answers without changing stored submissions', () => {
  const record = { mode: 'dictation', summary: { total: 3, correct: 0, incorrect: 2, pending: 1 }, results: [
    { expectedAnswer: 'colour', term: 'colour', response: 'color', result: 'failure', errorType: 'missing letters' },
    { expectedAnswer: 'colour', term: 'colour', response: 'colur', result: 'failure' },
    { expectedAnswer: 'colour', term: 'colour', response: '', result: 'pending' },
  ] } as VocabularySessionRecord;
  const original = JSON.stringify(record);
  const shown = presentVocabularySession(record);
  expect(shown.summary).toEqual({ total: 3, correct: 1, incorrect: 1, pending: 1 });
  expect(shown.results[0]).not.toHaveProperty('errorType');
  expect(shown.results[1].result).toBe('failure');
  expect(JSON.stringify(record)).toBe(original);
  const other = { ...record, mode: 'definition' as const };
  expect(presentVocabularySession(other)).toBe(other);
});
