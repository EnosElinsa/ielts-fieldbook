import { describe, expect, test } from 'vitest';
import { exceedsWordLimit, gradeQuestion, permitsAnswerNumber } from './scoring';
import type { ExamQuestion } from './types';

const question = (patch: Partial<ExamQuestion>) => ({ id: 'q', number: 1, type: 'gap', maxWords: 1, answer: '14 July', ...patch }) as ExamQuestion;

describe('word limits that allow a number', () => {
  test('numeric tokens are not words when the instruction allows a number', () => {
    const limited = question({ instructions: 'Write ONE WORD AND/OR A NUMBER for each answer.' });
    expect(permitsAnswerNumber(limited)).toBe(true);
    expect(exceedsWordLimit(limited, '14 July')).toBe(false);
    expect(exceedsWordLimit(limited, '10 days')).toBe(false);
    expect(exceedsWordLimit(limited, 'late July')).toBe(true);
    expect(gradeQuestion(limited, '14 July')).toBe(true);
  });

  test('plain word limits still count every token', () => {
    const limited = question({ instructions: 'Write ONE WORD ONLY.' });
    expect(permitsAnswerNumber(limited)).toBe(false);
    expect(exceedsWordLimit(limited, '14 July')).toBe(true);
    expect(exceedsWordLimit(limited, 'July')).toBe(false);
    expect(exceedsWordLimit(question({ maxWords: undefined }), 'a b c d')).toBe(false);
    expect(exceedsWordLimit(limited, ['July'])).toBe(false);
  });

  test('enforces ONE NUMBER ONLY, A NUMBER ONLY, thousands commas, and counts digit-bearing words', () => {
    const oneNumOnly = question({ instructions: 'Write ONE NUMBER ONLY.', maxWords: 0, answer: '1,500' });
    expect(permitsAnswerNumber(oneNumOnly)).toBe(true);
    expect(exceedsWordLimit(oneNumOnly, '1500')).toBe(false);
    expect(exceedsWordLimit(oneNumOnly, '15 20')).toBe(true);
    expect(exceedsWordLimit(oneNumOnly, 'fifteen')).toBe(true);
    expect(gradeQuestion(oneNumOnly, '1500')).toBe(true);
    expect(gradeQuestion({ ...oneNumOnly, answer: '1500' }, '1,500')).toBe(true);

    const aNumberOnly = question({ instructions: 'Write A NUMBER ONLY.', maxWords: undefined, answer: '25' });
    expect(permitsAnswerNumber(aNumberOnly)).toBe(true);
    expect(exceedsWordLimit(aNumberOnly, '25')).toBe(false);
    expect(exceedsWordLimit(aNumberOnly, '25 30')).toBe(true);

    const oneWordOrNum = question({ instructions: 'Write ONE WORD AND/OR A NUMBER.', maxWords: 1 });
    expect(exceedsWordLimit(oneWordOrNum, '10 20')).toBe(true);
    expect(exceedsWordLimit(oneWordOrNum, 'a1 b2')).toBe(true);
    expect(exceedsWordLimit(oneWordOrNum, '3-day tour')).toBe(true);
    expect(exceedsWordLimit(oneWordOrNum, '20th July')).toBe(true);
    expect(exceedsWordLimit(oneWordOrNum, '20 July')).toBe(false);
  });

  test('gap-fill answers accept regional UK/US spelling while option questions stay exact', () => {
    expect(gradeQuestion(question({ type: 'gap', answer: 'colour' }), 'color')).toBe(true);
    expect(gradeQuestion(question({ type: 'summary', answer: 'city centre', maxWords: 2 }), 'city center')).toBe(true);
    expect(gradeQuestion(question({ type: 'single', options: ['A', 'B'], answer: 'A' }), 'B')).toBe(false);
    expect(gradeQuestion(question({ type: 'matching', options: ['colour', 'shape'], answer: 'colour' }), 'color')).toBe(false);
    expect(gradeQuestion(question({ type: 'gap', options: ['colour', 'shape'], answer: 'colour' }), 'color')).toBe(false);
  });

  test('gap answers keep the source alternatives without guessing a different meaning', () => {
    expect(gradeQuestion(question({ answer: 'story' }), 'storey')).toBe(false);
    expect(gradeQuestion(question({ answer: 'practice' }), 'practise')).toBe(false);
    expect(gradeQuestion(question({ answer: 'practice', alternatives: ['practise'] }), 'practise')).toBe(true);
    expect(gradeQuestion(question({ answer: 'practise' }), 'practice')).toBe(true);
    expect(gradeQuestion(question({ answer: 'licence' }), 'license')).toBe(true);
    expect(gradeQuestion(question({ answer: 'programme' }), 'program')).toBe(true);
    expect(gradeQuestion(question({ answer: 'safety check', maxWords: 2 }), 'safety cheque')).toBe(false);
  });
});
