import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from './fixture';

const priorId = 'sample-t2-remote-work';
const questionId = 'sample-t2-public-art';
const prior = { id: 'prior', type: '2', questionId: priorId, name: 'Remote work', skill: 'writing',
  date: '2026-11-15T20:00:00Z', words: 7, essay: 'Remote work can benefit carers.', practiceMode: 'full', attemptKind: 'original' };
const mistake = { id: 'targeted', date: '2026-11-16T10:00:00Z', code: 'TR-DEVELOP',
  text: 'Describe a specific shift worker.', next: 'Use one concrete example.', sourceSessionId: 'prior',
  sourceAssessmentId: null, reviewCount: 0, lastReviewedAt: null, resolved: false, nextReviewAt: '2026-11-16T10:00:00Z' };

async function setup(page: Page, mock = false) {
  const plan = { id: 'task', skill: 'writing', title: 'Writing task', origin: 'manual', dateKey: '2026-11-17',
    startedAt: '2026-11-17T16:00:00Z', status: 'in_progress', estimatedMinutes: 10,
    ...mock ? { kind: 'writing-mock', stage: 'task2', questionId: priorId, deskMode: 'timed',
      target: { type: 'question', skill: 'writing', questionId: priorId, mode: 'timed' } }
      : { kind: 'review', target: { type: 'error-review', errorIds: [mistake.id] } } };
  for (const [table, payload] of Object.entries({ sessions: prior, errors: mistake })) {
    await page.route('**/rest/v1/' + table + '?*', route => route.fulfill({ json: [{ id: payload.id, payload }],
      headers: { 'access-control-allow-origin': '*', 'content-range': '0-0/1' } }));
  }
  await page.route('**/rpc/load_planning_workspace', route => route.fulfill({ json: {
    profile: { settings: { skills: ['writing'], dailyMinutes: 60, activeSkill: 'writing' }, active_plan_id: plan.id },
    plans: [{ id: plan.id, payload: plan }], planStamp: '0'.repeat(32), evidence: {},
  } }));
}

async function finish(page: Page, action = 'Save only') {
  for (const box of await page.locator('.desk-check input').all()) await box.check();
  await page.getByTestId('writing-finished').click();
  const write = page.waitForRequest(request => request.url().endsWith('/rpc/commit_workspace_changes')
    && Boolean(request.postDataJSON().batch?.lists?.sessions));
  await page.getByRole('button', { name: action }).click();
  // WebKit can report the Markdown download as an aborted navigation.
  // Verify the resulting route and page independently of the download event.
  await expect(page).toHaveURL(/\/review\?skill=writing(?:&|$)/);
  await expect(page.getByRole('heading', { level: 1, name: 'Essays and scores' })).toBeVisible();
  return (await write).postDataJSON().batch.lists;
}

test('an unrelated essay cannot review another question or complete its plan', async ({ page }) => {
  await setup(page);
  await page.goto('/write?questionId=' + questionId);
  await page.getByTestId('essay-input').fill('Governments should repair roads when the alternative is an expensive sculpture. '.repeat(23).trim());
  await expect(page.locator('.correction-note')).toHaveCount(0);
  const saved = await finish(page);
  expect(saved.sessions.upserts[0].payload.targetErrorIds).toEqual([]);
  expect(saved.errors?.upserts ?? []).toHaveLength(0);
  expect(saved.plans?.upserts ?? []).toHaveLength(0);
});

test('a timed mock hides earlier scripts and cannot shuffle away its assignment', async ({ page }) => {
  await setup(page, true);
  await page.goto('/write');
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.locator('.correction-note, .question-history, .writing-plan')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Another question' })).toHaveCount(0);
});

test('a removed question cannot silently become the first available question', async ({ page }) => {
  await page.goto('/write?questionId=removed');
  await expect(page.getByRole('heading', { name: 'Question unavailable' })).toBeVisible();
  await expect(page.getByTestId('essay-input')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open question bank' }).click();
  await expect(page.getByRole('button', { name: 'Write this' }).first()).toBeVisible();
});

test('export, practise the selected edit and save a linked rewrite without changing the source', async ({ page }) => {
  await page.goto('/write/questions?task=2&lesson=opinion');
  await page.getByRole('button', { name: 'Write this' }).first().click();
  const essay = 'Art helps towns. ' + 'A council may fund public art when basic services are secure, but it should first tackle urgent local needs. '.repeat(14).trim();
  await page.getByTestId('essay-input').fill(essay);
  const download = page.waitForEvent('download');
  await finish(page, 'Save and export');
  const file = readFileSync(await (await download).path(), 'utf-8');
  const attempt = /^session_id: (.*)$/m.exec(file)?.[1];
  expect(attempt).toBeTruthy();
  expect(/^question_id: (.*)$/m.exec(file)?.[1]).toBe(questionId);
  expect(file).toContain(essay);
  await page.getByRole('button', { name: 'Import feedback' }).click();
  await page.getByLabel('Feedback text').fill([
    'review_contract_version: writing3', 'session_id: ' + attempt, 'question_id: ' + questionId, 'skill: writing',
    'task: Task 2', 'practice_mode: full', 'target_error_ids:', 'overall: 6', '', '## Candidate response', '', essay,
    '', '## Summary', 'Explain why a project matters.', '', '## Edits', '| Original issue | Revised | Reason | Error tag |',
    '|---|---|---|---|', '| Art helps towns. | A mural can make a dark underpass easier to navigate. | Specify who benefits. | TR-DEVELOP |',
  ].join('\n'));
  await page.getByRole('dialog').getByRole('button', { name: 'Import feedback' }).click();
  await page.getByText('Your script').waitFor();
  await page.getByRole('link', { name: 'Practise a related skill' }).click();
  await page.getByRole('button', { name: 'Try a new prompt' }).click();
  await page.locator('#ws-text').fill('A new topic.');
  await page.getByRole('link', { name: 'Back to feedback' }).click();
  await expect(page).toHaveURL(/\/review\/.*#edit-0/);
  await page.getByRole('button', { name: 'Rewrite', exact: true }).click();
  await expect(page.getByTestId('essay-input')).toHaveValue(essay);
  await expect(page.locator('.correction-note')).toContainText('TR-DEVELOP');
  const revision = essay.replace('Art helps towns.', 'A mural can guide visitors to a poorly marked station entrance.');
  await page.getByTestId('essay-input').fill(revision);
  const saved = await finish(page);
  const rewrite = saved.sessions.upserts.find((row: { id: string }) => row.id !== attempt).payload;
  expect(rewrite.parentSessionId).toBe(attempt);
  expect(rewrite.targetErrorIds).toHaveLength(1);
  await page.getByRole('link', { name: 'Open feedback' }).first().click();
  await expect(page.locator('.rewrite-comparison pre').first()).toHaveText(essay);
  await expect(page.locator('.rewrite-comparison pre').last()).toHaveText(revision);
});
