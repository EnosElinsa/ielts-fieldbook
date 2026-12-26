import { expect, test } from 'vitest';
import { instructionNote, lessonLabel, matchesLesson, questionLesson } from './lessonMatch';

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

// Original examples from the design review. Expected labels reflect the full instruction.
test.each([
  ['Line graph', 'The line graph shows cycling trips.', 'line'],
  ['柱状图', 'The chart shows three prices.', 'bar'],
  ['Pie charts', 'The two pie charts show destination shares.', 'pie'],
  ['Tables', 'The tables compare prices.', 'table'],
  ['Process', 'The diagram shows how old glass is recycled.', 'process'],
  ['Process', 'The diagram shows the life cycle of a beetle.', 'cycle'],
  ['Map', 'The maps show changes to a campus.', 'map'],
  ['Mixed charts', 'The bar chart and table show rail use.', 'mixed'],
  ['Bar chart and table', 'The bar chart and table show rail use.', 'mixed'],
  ['Line graph / pie chart', 'The line graph and pie chart show costs.', 'mixed'],
  ['', 'The two maps below compare a farm before and after construction.', 'map'],
  ['', 'The bar chart shows participation in sport.', 'bar'],
  ['Two charts', 'The bar chart and line graph show travel.', 'mixed'],
  ['Two charts', 'The two line graphs show temperatures.', 'line'],
  ['', 'The diagram below gives information.', undefined],
  ['', '', undefined],
])('uses explicit visual families in %s with %s', (format, prompt, primary) => {
  const row = { id: 'probe', type: 1, format, prompt };
  expect(questionLesson(row)).toBe(primary);
  expect(instructionNote(row)).toBeUndefined();
});

test.each<[string, string | undefined, RegExp?, string?]>([
  ['Discuss both views and give your own opinion.', 'discussion'],
  ['Discuss the two views and state your preference.', 'discussion'],
  ['Consider both perspectives and give your own view.', 'discussion'],
  ['To what extent do you agree or disagree?', 'opinion'],
  ['How far do you agree?', 'opinion'],
  ['Do you agree with this view?', 'opinion'],
  ['Do the benefits outweigh the costs?', 'tradeoffs', /weigh/i],
  ['Are the benefits greater than the drawbacks?', 'tradeoffs', /weigh/i],
  ['What are the advantages and disadvantages of night markets?', 'tradeoffs', /describe both/i],
  ['Discuss the benefits and drawbacks of night markets.', 'tradeoffs', /describe both/i],
  ['What problems arise? What measures could help?', 'solutions', /problems/i],
  ['What difficulties does this create? How might they be resolved?', 'solutions', /problems/i],
  ['What causes litter? How can this problem be solved?', 'solutions', /causes/i],
  ['Why does this happen? Suggest solutions.', 'solutions', /causes/i],
  ['Why is this so? Is it a positive development?', 'questions'],
  ['Why has this happened and who should pay?', 'questions'],
  ['What are the causes of this trend? What problems does it create?', 'questions'],
  ['Why is this so? To what extent do you agree?', 'questions', /agree/i, 'opinion'],
  ['Why is this happening? Do the gains outweigh the losses?', 'questions', /weigh/i, 'tradeoffs'],
  ['Is this change good? What steps could councils take?', 'questions', /measures/i, 'solutions'],
  ['Young people face higher fares.', undefined],
  ['The title reads “Where now? Who pays?”', undefined],
  ['The advantages and disadvantages of renting vary.', undefined],
  ['', undefined],
])('finds the essay obligations in %s', (prompt, primary, note, secondary) => {
  const row = { id: 'probe', type: '2', prompt };
  expect(questionLesson(row)).toBe(primary);
  if (note) expect(instructionNote(row)).toMatch(note);
  if (secondary) expect(matchesLesson(row, secondary)).toBe(true);
  if (!primary) expect(instructionNote(row)).toBeUndefined();
});

test('mixed visual search keeps all known families while single charts keep their own unit', () => {
  const both = { id: 'probe', type: '1', format: '柱状图/表格' };
  expect(questionLesson(both)).toBe('mixed');
  expect(matchesLesson(both, 'table')).toBe(true);
  expect(matchesLesson(both, 'bar')).toBe(true);
  expect(matchesLesson(both, 'pie')).toBe(false);
  expect(questionLesson({ id: 'probe', type: 1, format: 'Line graph', prompt: 'Compare fares on the cycle route.' })).toBe('line');
  expect(questionLesson({ id: 'probe', type: 1, prompt: 'This is a chart of bar staff and line managers.' })).toBeUndefined();
});

test('shared labels support discovery without inventing a verdict or dropping a second instruction', () => {
  const list = { id: 'probe', type: 2, prompt: 'Discuss both the advantages and disadvantages of sharing a flat.' };
  expect(questionLesson(list)).toBe('tradeoffs');
  expect(instructionNote(list)).toMatch(/describe both/i);
  const problem = { id: 'probe', type: 2, prompt: 'What problems can this cause and what measures can we take?' };
  expect(questionLesson(problem)).toBe('solutions');
  expect(instructionNote(problem)).toMatch(/problems/i);
  expect(matchesLesson(problem, 'questions')).toBe(true);
  const statement = { id: 'probe', type: 2, prompt: 'Some people say that the gains outweigh the risks. To what extent do you agree?' };
  expect(questionLesson(statement)).toBe('opinion');
  expect(matchesLesson(statement, 'tradeoffs')).toBe(false);
  expect(instructionNote({ id: 'probe', type: 2, prompt: 'What are the benefits and drawbacks? Do the benefits outweigh the costs?' })).toMatch(/weigh/i);
});

test('standard rubric instructions and topic headers do not become separate obligations', () => {
  const frame = (instruction: string) => ({
    id: 'frame', type: 2, prompt: 'Write about the following topic:\n\n' + instruction +
      '\n\nGive reasons for your answer and include any relevant examples from your own knowledge or experience. Write at least 250 words.',
  });
  expect(questionLesson(frame('Consider both perspectives and give your opinion.'))).toBe('discussion');
  expect(questionLesson(frame('Some residents want to ban scooters.\nDo you agree or disagree?'))).toBe('opinion');
  expect(questionLesson(frame('Do the disadvantages of this scheme outweigh its advantages?'))).toBe('tradeoffs');
  expect(questionLesson(frame('Some residents use scooters.'))).toBeUndefined();
});

test('a separate opinion instruction belongs to the discussion and missing punctuation does not erase explicit tasks', () => {
  const row = (prompt: string) => ({ id: 'sample', type: 2, prompt });
  expect(questionLesson(row('Discuss both views. Give your own opinion.'))).toBe('discussion');
  expect(questionLesson(row('To what extent\ndo you agree or disagree?'))).toBe('opinion');
  expect(questionLesson(row('Some people prefer buses\nDo you agree or disagree?'))).toBe('opinion');
  expect(questionLesson(row('Discuss both views and give your opinion'))).toBe('discussion');
  expect(instructionNote(row('What are the causes and solutions?'))).toMatch(/causes/i);
  expect(instructionNote(row('What problems can school closures cause? What steps can reduce them?'))).toMatch(/problems/i);
  expect(questionLesson(row('Why do people prefer buses? What should be done about crowding?'))).toBe('solutions');
});

test('a verdict on a development differs from the degree of agreement and can follow a separate request', () => {
  const row = (prompt: string) => ({ id: 'sample', type: 2, prompt });
  const question = 'Has this been a positive or negative development?';
  expect(questionLesson(row(question))).toBe('opinion');
  expect(instructionNote(row(question))).toMatch(/positive or negative/);
  expect(questionLesson(row('In what ways has this changed? ' + question))).toBe('questions');
  expect(questionLesson(row('Do you think this is possible?'))).toBeUndefined();
  expect(questionLesson(row('Discuss both sides and give your own opinion.'))).toBe('discussion');
  expect(questionLesson(row('What are the causes and effects of this trend?'))).toBe('questions');
});

test('keeps two skills in a combined imperative and declines to count unrelated punctuation', () => {
  const pair = { id: 'a', type: '2', prompt: 'Discuss both views and assess whether the gains outweigh the costs.' };
  expect(questionLesson(pair)).toBe('questions');
  expect(matchesLesson(pair, 'discussion')).toBe(true);
  expect(matchesLesson(pair, 'tradeoffs')).toBe(true);
  expect(instructionNote(pair)).toMatch(/both views/i);
  expect(instructionNote(pair)).toMatch(/weigh/i);
  expect(questionLesson({ ...pair, prompt: 'A sign says “What next? How soon?” Give reasons for your answer.' })).toBeUndefined();
});
