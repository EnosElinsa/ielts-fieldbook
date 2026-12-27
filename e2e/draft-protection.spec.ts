import { expect, test } from './fixture';
import type { Page } from '@playwright/test';

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
}

for (const automatic of [false, true]) test(`sign-out waits for the exact draft receipt (automatic save ${automatic})`, async ({ page }) => {
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const sentence = 'This is the most recent sentence.';
  await page.route('**/rpc/commit_workspace_changes', async route => {
    const batch = route.request().postDataJSON().batch;
    if (!batch.drafts) return route.fallback();
    expect(Object.keys(batch.lists)).toEqual([]);
    order.push(batch.drafts.upserts[0].payload.text);
    if (batch.drafts.upserts[0].payload.text === sentence) await gate;
    await route.fulfill({ json: { id: batch.id, alreadyCommitted: false } });
    order.push('receipt');
  });
  page.on('request', request => { if (request.url().includes('/logout')) order.push('logout'); });
  await page.goto('/write');
  const answer = page.getByRole('textbox', { name: 'Writing answer' });
  await answer.fill(sentence);
  if (automatic) await expect.poll(() => order.length).toBe(1);
  await signOut(page);
  await expect.poll(() => order).toEqual([sentence]);
  release();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(order).toEqual([sentence, 'receipt', 'logout']);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('fieldbook-draft')))).toBe(false);
});

test('a failed save keeps the new draft available for export, cancellation and retry', async ({ page }) => {
  let failed = true;
  let attempts = 0;
  let exits = 0;
  await page.route('**/rpc/commit_workspace_changes', async route => {
    if (!route.request().postDataJSON().batch?.drafts) return route.fallback();
    attempts++;
    if (failed) return route.fulfill({ status: 409, json: { code: 'PT409', message: 'Draft baseline conflict' } });
    return route.fallback();
  });
  page.on('request', request => { if (request.url().includes('/logout')) exits++; });
  await page.goto('/write');
  const answer = page.getByRole('textbox', { name: 'Writing answer' });
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('fieldbook-draft')) throw new DOMException('Full', 'QuotaExceededError');
      return write.call(this, key, value);
    };
  });
  await answer.fill('Latest from memory');
  await signOut(page);
  const dialog = page.getByRole('dialog');
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download drafts' }).click();
  const file = await downloading;
  let text = '';
  for await (const chunk of await file.createReadStream()) text += chunk.toString();
  expect(text).toContain('Latest from memory');
  expect(exits).toBe(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(answer).toHaveValue('Latest from memory');
  await answer.fill('Last edit');
  await signOut(page);
  await expect(dialog.getByRole('button', { name: 'Retry save' })).toBeVisible();
  failed = false;
  await dialog.getByRole('button', { name: 'Retry save' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(exits).toBe(1);
  expect(attempts).toBeGreaterThanOrEqual(3);
});

test('an older in-flight response cannot release a newer sentence or a cancelled exit', async ({ page }) => {
  const writes: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let exits = 0;
  await page.route('**/rpc/commit_workspace_changes', async route => {
    const batch = route.request().postDataJSON().batch;
    if (!batch?.drafts) return route.fallback();
    writes.push(batch.drafts.upserts[0].payload.text);
    if (writes.length === 1) await gate;
    return route.fallback();
  });
  page.on('request', request => { if (request.url().includes('/logout')) exits++; });
  await page.goto('/write');
  const answer = page.getByRole('textbox', { name: 'Writing answer' });
  await answer.fill('First sentence');
  await expect.poll(() => writes.length).toBe(1);
  await answer.fill('A more recent sentence');
  await signOut(page);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(answer).toHaveValue('A more recent sentence');
  await answer.fill('Last revision');
  release();
  await expect.poll(() => writes).toEqual(['First sentence', 'Last revision']);
  expect(exits).toBe(0);
  await signOut(page);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(exits).toBe(1);
});

test('a full workbook keeps an unsaved introduction through Bank, Back and retry', async ({ page }) => {
  await page.goto('/write/learn?task=1&lesson=line');
  await page.getByRole('button', { name: /Share of commuters by travel method, past/ }).click();
  await page.getByRole('button', { name: 'Next step' }).click();
  await page.getByRole('button', { name: /Buses overtook cars/ }).click();
  await page.getByRole('button', { name: 'Next step' }).click();
  const area = page.locator('#wl-answer');
  await area.fill('First sentence');
  await page.reload();
  await expect(area).toHaveValue('First sentence');
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.includes('writing:lessons:v1:') && !sessionStorage.getItem('space')) throw new DOMException('Full', 'QuotaExceededError');
      return write.call(this, key, value);
    };
  });
  await area.fill('Newer sentence');
  const bank = page.getByRole('link', { name: 'Question bank' });
  await bank.click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(area).toHaveValue('Newer sentence');
  await page.getByRole('button', { name: /^Task 2/ }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.evaluate(() => sessionStorage.setItem('space', 'available'));
  await page.getByRole('button', { name: 'Retry save' }).click();
  await bank.click();
  await expect(page.getByRole('group', { name: 'Question layout' })).toBeVisible();
  await expect(area).toHaveCount(0);
  await page.goBack();
  await expect(area).toHaveValue('Newer sentence');
});
