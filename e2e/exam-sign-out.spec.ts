import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './fixture';

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
}

async function download(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Reading or listening answers');
  const file = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download drafts' }).click();
  return readFile(await (await file).path(), 'utf8');
}

for (const full of [false, true]) test(`a rejected reading submission survives sign-out review and download until retry succeeds (device full: ${full})`, async ({ page }) => {
  if (full) await page.addInitScript(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('fieldbook-exam-recovery-v1:')) throw new DOMException('Storage full', 'QuotaExceededError');
      return put.call(this, key, value);
    };
  });
  const provenance = { sourceVersion: 'fixture', contentHash: 'synthetic', sourceUrl: 'fixture', authorization: 'Synthetic', fetchedAt: '2026-11-17' };
  const tables: Record<string, { id: string, [field: string]: unknown }[]> = {
    exam_papers: [{ id: 'paper', title: 'Practice', book: 8, test: 1, provenance }],
    exam_sections: [{ id: 'garden', paperId: 'paper', title: 'Nature', skill: 'reading', status: 'ready', part: 1, questionTypes: ['gap'], questionCount: 1, sentences: [], provenance }],
    exam_passages: [{ id: 'passage', sectionId: 'garden', title: 'A garden', paragraphs: [{ id: 'A', text: 'Each plot has a fence.' }], provenance }],
    exam_questions: [{ id: 'one', sectionId: 'garden', paperId: 'paper', type: 'gap', skill: 'reading', number: 1, instructions: 'ONE WORD ONLY', prompt: 'Boundary', answer: 'fence', provenance }],
  };
  let fail = true;
  let exits = 0;
  const submissions: string[] = [];
  page.on('request', request => { if (request.url().includes('/logout')) exits++; });
  await page.route('**/rest/v1/exam_*', route => {
    const table = new URL(route.request().url()).pathname.split('/').at(-1)!;
    if (!tables[table]) return route.fallback();
    return route.fulfill({ json: tables[table].map(payload => ({ id: payload.id, payload })) });
  });
  await page.route('**/rpc/commit_workspace_changes', route => {
    const row = route.request().postDataJSON().batch.lists.examAttempts?.upserts[0]?.payload;
    if (row?.status === 'completed') {
      submissions.push(row.responses.one);
      if (fail) return route.fulfill({ status: 400, json: { message: 'Failed submission' } });
    }
    return route.fallback();
  });
  await page.goto('/reading/garden');
  await page.getByRole('textbox', { name: 'Answer 1' }).fill('hedgerow');
  await page.getByRole('button', { name: 'Submit answers' }).click();
  await expect(page.getByRole('button', { name: 'Retry submission' })).toBeEnabled();
  expect(submissions).toContain('hedgerow');
  await signOut(page);
  let exported: string;
  if (full) {
    await expect(page.getByRole('dialog')).toContainText('Leaving can lose these answers');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    const file = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download my answers' }).click();
    exported = await readFile(await (await file).path(), 'utf8');
  } else {
    expect(await download(page)).toContain('hedgerow');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    // Reload away from the editor. Its navigation guard no longer exists.
    await page.goto('/today');
    await signOut(page);
    exported = await download(page);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.goto('/reading');
    await page.getByRole('complementary', { name: 'Your recent work' }).getByRole('link', { name: /Resume/ }).first().click();
  }
  expect(exported).toContain('hedgerow');
  expect(exported).not.toMatch(/fence|questionSnapshot|earnedPoints|"results"|"score"/);
  expect(exits).toBe(0);
  fail = false;
  await page.getByRole('button', { name: 'Retry submission' }).click();
  await expect(page.getByLabel('Attempt score')).toHaveText('0 / 1');
  expect(submissions.at(-1)).toBe('hedgerow');
  await signOut(page);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(exits).toBe(1);
});

test('only the current account’s responses can leave an unfinished listening mock', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto('/today');
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  await page.evaluate(() => {
    const user = '00000000-0000-4000-8000-000000000099';
    for (const owner of [user, 'another-owner']) {
      for (const status of ['paused', 'active', 'discarded']) {
        const data = { skill: 'listening', id: status, status, mode: 'mock', updatedAt: '2026-11-17',
          questionSnapshot: [{ answer: 'concealed' }], score: 35, responses: { one: [owner === user ? 'own-' + status : 'theirs'] } };
        localStorage.setItem('fieldbook-exam-recovery-v1:' + owner + ':listening:mock:' + status, JSON.stringify({ version: 1, owner, data }));
      }
    }
  });
  await signOut(page);
  const exported = await download(page);
  expect(exported).toContain('own-paused');
  expect(exported).toContain('own-active');
  expect(exported).not.toMatch(/theirs|concealed|discarded|"score"/);
  await page.getByRole('button', { name: 'Discard local work and sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  const keys = await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('fieldbook-exam-recovery-v1:')));
  expect(keys).toHaveLength(3);
  expect(keys.every(key => key.includes('another-owner'))).toBe(true);
});
