import { expect, test } from 'vitest';
import { lessonLabel, matchesLesson, questionLesson } from './lessonMatch';

test.each([
  ['折线图', 'line'], ['bar', 'bar'], ['Pie charts', 'pie'], ['表格', 'table'],
  ['Mixed charts', 'mixed'], ['地图', 'map'], ['流程图', 'process'], ['Life cycle', 'cycle'],
])('matches the %s report format across catalogue and sample data', (format, id) => {
  const question = { id: 'test', type: 1, format };
  expect(matchesLesson(question, id)).toBe(true);
  expect(lessonLabel('1', id)).toBeTruthy();
  expect(lessonLabel('2', id)).toBeUndefined();
  expect(matchesLesson({ ...question, type: '2' }, id)).toBe(false);
});

test('uses the process prompt to separate cycles from production', () => {
  const diagram = { id: 'test', type: '1', format: '流程图' };
  expect(questionLesson({ ...diagram, prompt: 'The diagram shows the life cycle of a frog.' })).toBe('cycle');
  expect(questionLesson({ ...diagram, prompt: 'The diagram shows how paper is recycled.' })).toBe('process');
  expect(questionLesson({ ...diagram, format: 'Line graph', prompt: 'Compare cycling trips.' })).toBe('line');
});

test.each([
  ['Discuss both these views and give your opinion.', 'discussion'],
  ['To what extent do you agree\nor disagree?', 'opinion'],
  ['Do the benefits outweigh these costs?', 'tradeoffs'],
  ['What are the advantages and disadvantages of renting?', 'tradeoffs'],
  ['What problems arise? What measures could help?', 'solutions'],
  ['What causes congestion? How can this problem be solved?', 'solutions'],
  ['Why has this changed? Is it a positive development?', 'questions'],
])('uses the instruction in %s', (prompt, id) => {
  const question = { id: 'test', type: '2', format: '社会类', prompt };
  expect(matchesLesson(question, id)).toBe(true);
  expect(lessonLabel('2', id)).toBeTruthy();
  expect(lessonLabel('1', id)).toBeUndefined();
});

test('ignores invalid and inherited keys and leaves ambiguous prompts unclassified', () => {
  expect(lessonLabel('all', 'discussion')).toBeUndefined();
  expect(lessonLabel('1', 'constructor')).toBeUndefined();
  expect(lessonLabel('2', 'unknown')).toBeUndefined();
  expect(questionLesson({ id: 'test', type: '2', name: 'discussion', prompt: 'Libraries have changed.' })).toBeUndefined();
  expect(matchesLesson({ id: 'test' }, '')).toBe(false);
});
