import { expect, test } from './fixture';

// Fixed pre-upgrade rows, independent of live catalogue and journal constructors.
const owner = '00000000-0000-4000-8000-000000000099';
const writingKey = 'fieldbook-exam-recovery-v1:' + owner + ':writing:skills:v1:opinion';
const vocabularyKey = 'fieldbook-exam-recovery-v1:' + owner + ':guides:v1:v-scope';
const writing = {
  stamp: 'previous-writing',
  current: 'opinion-museum-sundays-v1',
  entries: [{
    id: 'opinion-museum-sundays-v1', opened: 100, phase: 'done', draft: 'Waive the charge once per month.',
    first: 'Free admission each week.', submitted: 200, revisions: ['Waive the charge once per month.'],
    choices: [[0, 1], []], hint: true, model: false, familiar: false, reflection: 'unsure', completed: 300,
  }],
};
const vocabulary = {
  current: 'v-scope-c',
  entries: [{
    id: 'v-scope-c', opened: 400, updated: 700, support: ['hint'], plays: 0,
    playedThrough: false, notes: '', draft: '', phase: 'done', revisions: ['Cost and access differ.'],
    answers: [
      { text: 'Every visitor can enter the hall easily.', at: 500, support: ['hint'] },
      { text: 'There are places at no charge.', at: 600, support: ['hint'] },
    ],
    reflection: 'unsure', finished: 700,
  }],
};

test('pre-upgrade ordinal and literal responses replay with their original choices, revisions and help', async ({ page }) => {
  await page.goto('/today');
  await page.evaluate(({ writingKey, vocabularyKey, writing, vocabulary, owner }) => {
    localStorage.setItem(writingKey, JSON.stringify({ version: 1, owner, data: writing }));
    localStorage.setItem(vocabularyKey, JSON.stringify({ version: 1, owner, data: vocabulary }));
  }, { writingKey, vocabularyKey, writing, vocabulary, owner });
  await page.goto('/write/learn?task=2&lesson=opinion&skill=1');
  const work = page.locator('.ws-session');
  await expect(work).toContainText('Original edition');
  await expect(work.locator('.ws-versions')).toContainText(writing.entries[0].first);
  await expect(work.locator('.ws-versions')).toContainText(writing.entries[0].revisions[0]);
  await work.getByText('Review my decisions').click();
  const options = work.locator('.ws-answers li');
  await expect(options).toHaveText([
    'Each Sunday should be free to visitors. · First choice',
    'I would waive the charge on the first Sunday of each month. · Correct',
  ]);
  await expect(work).toContainText('Practice with support');
  await page.reload();
  await expect(work).toContainText('Original edition');
  await expect(work.locator('.ws-versions')).toContainText(writing.entries[0].first);
  await page.goto('/vocabulary/learn?lesson=v-scope');
  const lesson = page.locator('.skill-guides');
  await expect(lesson).toContainText('Original edition');
  await lesson.getByRole('button', { name: 'Review marked check 2' }).click();
  await expect(lesson).toContainText('Free places are available');
  await expect(lesson).toContainText('Correct on the second try');
  await expect(lesson).toContainText('First try with support · hint');
  await expect(lesson).toContainText(vocabulary.entries[0].answers[0].text);
  await expect(lesson).toContainText(vocabulary.entries[0].revisions[0]);
  await lesson.getByRole('button', { name: 'Revise a copy' }).click();
  await lesson.getByRole('textbox').fill('A free ticket says nothing about steps.');
  await lesson.getByRole('button', { name: 'Finish self-check' }).click();
  await page.reload();
  await lesson.getByRole('button', { name: 'Your work (1)' }).click();
  await lesson.getByRole('button', { name: 'Check 2 · Reviewed' }).click();
  await expect(lesson).toContainText('A free ticket says nothing about steps.');
  await expect(lesson).toContainText(vocabulary.entries[0].answers[0].text);
  const records = await page.evaluate(keys => keys.map(key => JSON.parse(localStorage.getItem(key)!).data),
    [writingKey, vocabularyKey]);
  expect(records[0]).toEqual(writing);
  expect(records[1].entries[0].answers).toEqual(vocabulary.entries[0].answers);
  expect(records[1].entries[0].finished).toBe(700);
});
