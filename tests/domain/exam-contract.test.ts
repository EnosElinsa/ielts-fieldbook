import { expect, test } from 'vitest';
import { createExamAttempt, gradeQuestion, gradeAttempt, exceedsWordLimit, normalizeExamStore } from '../../src/domain/exam';
import { reviewedQuestion, disputedQuestionIds } from '../../src/domain/exam/questionRevisions';
import type { ExamQuestion, ExamSection } from '../../src/domain/exam/types';
import { questionKeyAudit } from '../../src/domain/exam/answerRules';
import { examEvidence } from '../../src/domain/readiness';
import { fullMock } from './measurement';
// @ts-expect-error Node ingestion module exercised with disposable inputs.
import { validateCatalog } from '../../scripts/lib/exam-import.mjs';

const provenance = { sourceVersion: 'demo', sourceUrl: 'demo', contentHash: 'abc', fetchedAt: '2026-12-27', authorization: 'Original' };
const section: ExamSection = { id: 'demo', paperId: 'p', skill: 'listening', part: 1, title: 'Example', status: 'ready', questionTypes: ['gap'], questionCount: 1, sentences: [], provenance };
const question: ExamQuestion = { id: 'item', sectionId: section.id, paperId: 'p', number: 1, type: 'gap', skill: 'listening', answer: 'green', prompt: 'Colour', provenance };
const inspect = (item: ExamQuestion) => validateCatalog({ schemaVersion: 1, questions: [item], papers: [], sections: [section], assets: [], passages: [] });
const combined = 'ONE WORD AND/OR A NUMBER';
const one = 'ONE WORD ONLY';
const number = 'ONE NUMBER ONLY';
const trials: [string, number | undefined, string, boolean][] = [
  [combined, 1, 'room B2', false], [combined, 1, '7 10', false], [combined, 1, 'room 7', true],
  [combined, undefined, '7 10', false], [combined, undefined, '12 June', true],
  [number, undefined, 'green', false], [number, undefined, '7', true],
  [number, undefined, '08:30', true], [number, undefined, '12/06/26', true],
  [one, 1, 'green room', false], [one, 1, 'green', true],
  [one, undefined, 'green room', false], [one, undefined, 'green', true], [one, undefined, 'check-in.', true],
  ['ONE WORD OR A NUMBER', 1, 'room 7', false],
  ['NO MORE THAN TWO WORDS', 2, 'green room', true],
  ['NO MORE THAN TWO WORDS', 2, 'a green room', false],
];
test.each(trials)('%s metadata %s key %s passes %s', (instructions, maxWords, answer, valid) => {
  const row = { ...question, answer, instructions, maxWords };
  expect(exceedsWordLimit(row, answer)).toBe(!valid);
  expect(gradeQuestion(row, answer)).toBe(valid);
  const audit = inspect(row);
  expect(audit.warnings.includes('Answer conflicts with word limit item')).toBe(!valid);
  const draft = createExamAttempt([section], [row], 'practice');
  const result = gradeAttempt({ ...draft, responses: { item: answer } }, [row]);
  expect(result.total).toBe(1);
  expect(result.results?.item).toBe(valid ? true : undefined);
  expect(result.earnedPoints?.item).toBe(valid ? 1 : undefined);
});

test('a conflicting alternative is distinct from an unusable set and remains ungraded', () => {
  const row = { ...question, alternatives: ['green room'], instructions: one, maxWords: 1 };
  expect(inspect(row).warnings).toContain('Rejected alternative item');
  const draft = createExamAttempt([section], [row], 'practice');
  const result = gradeAttempt({ ...draft, responses: { item: 'green room' } }, [row]);
  expect(result).toMatchObject({ total: 1, score: 0, results: {}, pendingQuestionIds: ['item'] });
  expect(gradeAttempt(result, [question])).toBe(result);
});

test('a completed record without a key or score never receives a new verdict', () => {
  const draft = createExamAttempt([section], [question], 'practice');
  const past = { ...draft, status: 'completed' as const };
  expect(gradeAttempt(past, [question])).toBe(past);
});

test('the grader normalises supported spellings and commas without accepting unrelated numbers', () => {
  expect(gradeQuestion({ ...question, answer: 'theatre' }, 'THEATER!')).toBe(true);
  expect(gradeQuestion({ ...question, answer: 'theatre' }, 'teater')).toBe(false);
  expect(gradeQuestion({ ...question, instructions: number, answer: '1,500' }, '1500')).toBe(true);
  expect(gradeQuestion({ ...question, instructions: number, answer: '1,500' }, '15,00')).toBe(false);
  expect(gradeQuestion({ ...question, instructions: one, answer: 'red', alternatives: ['green'] }, 'GREEN')).toBe(true);
});

test('a full multiple key is one trial, partial credit counts distinct choices only', () => {
  const pool = { ...question, type: 'multiple' as const, points: 2, answer: ['A', 'B'], options: ['A', 'B', 'C'] };
  const draft = createExamAttempt([section], [pool], 'practice');
  const score = (answers: string[]) => gradeAttempt({ ...draft, responses: { item: answers } }, [pool]).score;
  expect(score(['A', 'B'])).toBe(2);
  expect(score(['A', 'A'])).toBe(1);
  expect(score(['A', 'C'])).toBe(1);
  expect(score(['A', 'B', 'C'])).toBe(0);
  expect(inspect({ ...pool, answer: ['A', 'A'] }).warnings).toContain('Invalid multiple answer set item');
});

test('new attempts keep the source category separate from the user preference', () => {
  const academic = { ...section, paperId: 'cambridge:8:2', provenance: { ...provenance, sourceVersion: 'ieltscb-2026-10' } };
  const current = createExamAttempt([academic], [{ ...question, paperId: academic.paperId }], 'mock');
  expect(current).toMatchObject({ examTrack: 'academic', hintsEnabled: false, answerRevealed: false, checkedQuestionIds: [] });
  expect(createExamAttempt([section], [question], 'mock')).not.toHaveProperty('examTrack');
});

test('hydration preserves explicit mock support and cannot invent missing help or start evidence', () => {
  const original = fullMock('reading', 'synthetic');
  const hydrate = (patch: Record<string, unknown>) => {
    const raw = { ...original, updatedAt: original.completedAt, ...patch };
    const before = JSON.stringify(raw);
    const first = normalizeExamStore({ examAttempts: [raw] });
    const again = normalizeExamStore(JSON.parse(JSON.stringify(first)));
    expect(JSON.stringify(raw)).toBe(before);
    expect(again.examAttempts[0].questionSnapshot).toEqual(original.questionSnapshot);
    return examEvidence(again.examAttempts, 'reading', 'academic')[0];
  };
  expect(hydrate({})).toMatchObject({ band: 7, support: 'independent' });
  expect(hydrate({ hintsEnabled: true })).toMatchObject({ band: null, support: 'checked' });
  for (const hintsEnabled of [undefined, null, 0, 'false']) {
    expect(hydrate({ hintsEnabled })).toMatchObject({ band: null, support: 'unknown' });
  }
  for (const startedAt of [undefined, null, '', 1, false, 'not a date']) {
    expect(hydrate({ startedAt })).toMatchObject({ band: null, label: '30/40' });
  }
});

test('an incomplete recovered clock keeps its fallback without qualifying the final mock', () => {
  const example = fullMock('listening', 'synthetic');
  const row = { ...example, status: 'paused', startedAt: undefined, updatedAt: example.startedAt, hintsEnabled: undefined };
  const [saved] = normalizeExamStore({ examAttempts: [row] }).examAttempts;
  expect(saved.startedAt).toBe(example.startedAt);
  expect(saved.startedAtEstimated).toBe(true);
  expect(saved.hintsEnabled).toBeUndefined();
  const reload = normalizeExamStore({ examAttempts: [{ ...saved, status: 'completed', hintsEnabled: false, updatedAt: example.completedAt }] });
  expect(reload.examAttempts[0].startedAt).toBe(example.startedAt);
  expect(examEvidence(reload.examAttempts, 'listening', 'academic')[0]).toMatchObject({ band: null, support: 'independent' });
  expect(normalizeExamStore({ examAttempts: [{ ...row, mode: 'practice' }] }).examAttempts[0].hintsEnabled).toBe(true);
});

test('a reviewed rule is limited to a particular source edition and never changes a saved draft', () => {
  const old: ExamQuestion = {
    ...question, id: 'question:10053', number: 5, answer: 'green room', maxWords: 1, instructions: combined,
    provenance: { ...provenance, sourceVersion: 'ieltscb-2026-10', contentHash: '37a616e2a0424f9047754df59d0978481832041d2369452e9b23a0431be4ee41' },
  };
  const fixed = reviewedQuestion(old);
  expect(fixed).toMatchObject({ruleRevision:'2026-12-r1', maxWords:2});
  expect(reviewedQuestion(fixed)).toBe(fixed);
  expect(reviewedQuestion({ ...old, provenance }).maxWords).toBe(1);
  expect(reviewedQuestion({ ...old, number:4 }).maxWords).toBe(1);
  const draft = createExamAttempt([section], [old], 'practice');
  const pending = gradeAttempt({ ...draft, responses: { [old.id]: old.answer } }, [fixed]);
  expect(pending.questionSnapshot).toEqual([old]);
  expect(disputedQuestionIds(pending)).toEqual([old.id]);
  const fresh = createExamAttempt([section], [fixed], 'practice');
  expect(gradeAttempt({ ...fresh, responses:{ [fixed.id]: fixed.answer } }, [fixed]).score).toBe(1);
});

test('misnumbered, overlapping or contradictory metadata never earn or lose marks silently',()=>{
  const pool = { ...question, type:'multiple' as const, answer:['A','B'], points:2 };
  const overlap = { ...question, id:'duplicate', number:2 };
  const mixed = { ...question, id:'mixed', number:4, maxWords:2, instructions:one };
  const invalid = { ...question, id:'typo', number:71 };
  const snapshot = [pool,overlap,mixed,invalid];
  const outcome = gradeAttempt(createExamAttempt([section],snapshot,'practice'), snapshot);
  expect(outcome.total).toBe(5);
  expect(outcome.results).toEqual({});
  expect(new Set(outcome.pendingQuestionIds)).toEqual(new Set(snapshot.map(q=>q.id)));
});

test.each([
  ['date','8th April'], ['postcode','ZY8 1PL'], ['telephone','01234 456789'], ['range','4 to 12'],
] as const)('only a reviewed %s field can accept a split form', (answerFormat,answer)=>{
  const row = { ...question, instructions:combined, maxWords:1, answer };
  expect(gradeQuestion(row,answer)).toBe(false);
  expect(gradeQuestion({ ...row,answerFormat },answer)).toBe(true);
  expect(gradeQuestion({ ...row,answerFormat },'7 10')).toBe(false);
  expect(gradeQuestion({ ...row,answerFormat },'room B2')).toBe(false);
});

test('punctuation cannot change a decimal or hide a duplicate or malformed key', () => {
  const item = {...question, instructions:number, answer:'5'};
  expect(gradeQuestion(item,'.5')).toBe(false);
  expect(gradeQuestion(item,'1,2345')).toBe(false);
  expect(gradeQuestion({...item,answer:'0.5'},'.5')).toBe(true);
  expect(questionKeyAudit({...question,type:'multiple',answer:['A','A']}).pending).toBe(true);
  expect(questionKeyAudit({...question,alternatives:42 as unknown as string[]}).pending).toBe(true);
});
