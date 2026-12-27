import { expect, test, vi } from 'vitest';
import { addVocabularyItem, createAttempt, emptyState } from '../domain';
import { commitAssessment, feedbackRequest } from './commitAssessment';

test('a failed vocabulary assessment cannot leak a source, review or correction into the live account', async () => {
  const state = emptyState();
  addVocabularyItem(state, { term: 'significant', meaning: 'Large enough to matter.' });
  const source = createAttempt(state, {
    skill: 'writing', type: '1', questionId: 'q', essay: 'There was a significant rise.', practiceMode: 'full',
  });
  const file = `review_contract_version: writing3
session_id: ${source.id}
question_id: q
task: Task 1
practice_mode: full
skill: writing
overall: 6

## Candidate response
${source.essay}

## Vocabulary evidence
| significant | success | a significant rise |
`;
  const ref = { current: state };
  const initial = structuredClone(state);
  const set = vi.fn();
  const request = feedbackRequest('fixture', 1, file, 'review.md');
  const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect((await commitAssessment(ref, set, save, () => true, request)).saved).toBe(false);
  expect(ref.current).toEqual(initial);
  expect(set).not.toHaveBeenCalled();
  expect((await commitAssessment(ref, set, save, () => true, request)).saved).toBe(true);
  expect(save.mock.calls[0][0].assessments).toEqual(save.mock.calls[1][0].assessments);
  expect(save.mock.calls[1][3].collections).toContain('vocabulary');
  expect(save.mock.calls[1][3].collections).not.toContain('plans');
  expect(ref.current.vocabularyReviews).toHaveLength(1);
  expect(ref.current.vocabulary[0].sources.some(row => row.id === ref.current.assessments[0].id)).toBe(true);
  expect(set).toHaveBeenCalledTimes(1);
});
