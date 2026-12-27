import { expect, test } from './fixture';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const editor = '/write?questionId=sample-t1-line-commute';
async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
}

for (const failure of [false, true]) test(`sign-out pauses an open editor until the response (failure ${failure})`, async ({ page, context }) => {
  const peer = await context.newPage();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let exits = 0;
  await context.route('**/auth/v1/logout**', async route => {
    exits++;
    await gate;
    if (failure) return route.fulfill({ status: 400, json: { message: 'Could not sign out' } });
    return route.fallback();
  });
  await page.goto(editor);
  await peer.goto(editor);
  if (failure) {
    await page.evaluate(() => {
      const owner = '00000000-0000-4000-8000-000000000099';
      localStorage.setItem('fieldbook-drafts-v1:' + owner, JSON.stringify({ drafts: { example: { text: 'Unsynced draft' } } }));
    });
  }
  const field = peer.getByTestId('essay-input');
  await field.focus();
  try {
    await signOut(page);
    if (failure) await page.getByRole('button', { name: 'Discard local work and sign out' }).click();
    await expect.poll(() => exits).toBe(1);
    await peer.keyboard.insertText('Late work in tab two.');
    await expect(field).toHaveValue('');
    await expect(peer.getByRole('dialog', { name: 'Signing out in another tab' })).toBeVisible();
  } finally {
    release();
  }
  // The installed auth SDK removes its session even when /logout returns 400.
  for (const tab of [page, peer]) await expect(tab.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('fieldbook-draft')))).toEqual([]);
});

test('an unsaved edit in a second tab blocks logout even without a device copy', async ({ page, context }) => {
  const peer = await context.newPage();
  let exits = 0;
  await context.route('**/rpc/commit_workspace_changes', route => route.fulfill({
    status: 409, json: { code: 'PT409', message: 'Draft baseline conflict' },
  }));
  page.on('request', req => { if (req.url().includes('/logout')) exits++; });
  await page.goto(editor);
  await peer.goto(editor);
  await peer.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('fieldbook-draft')) throw new DOMException('Full', 'QuotaExceededError');
      return write.call(this, key, value);
    };
  });
  const field = peer.getByTestId('essay-input');
  await field.fill('Unsynced in tab two.');
  await signOut(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Check your other Fieldbook tabs');
  await expect(dialog.getByRole('button', { name: /Discard/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(field).toHaveValue('Unsynced in tab two.');
  expect(exits).toBe(0);
});

test('a newer lesson revision cancels a stale discard and releases the other tab', async ({ page, context }) => {
  const peer = await context.newPage();
  let exits = 0;
  page.on('request', req => { if (req.url().includes('/logout')) exits++; });
  await page.goto(editor);
  await peer.goto('/reading/learn?lesson=r-facts');
  const panel = peer.locator('.skill-guides');
  await panel.getByRole('button', { name: 'Start guided practice' }).click();
  await panel.getByRole('radio', { name: 'False' }).check();
  await panel.getByRole('button', { name: 'Check answer' }).click();
  const note = panel.getByRole('textbox');
  await note.fill('First revision.');
  await signOut(page);
  const dialog = page.getByRole('dialog');
  const discard = dialog.getByRole('button', { name: 'Discard local work and sign out' });
  await expect(discard).toBeVisible();
  await note.fill('New work after the warning.');
  await discard.click();
  await expect(dialog).toContainText('Work changed while signing out');
  await expect(note).toHaveValue('New work after the warning.');
  await note.fill('Editing is available again.');
  expect(exits).toBe(0);
});

test('sign-out offers both the unresolved recovery and a newer confirmed edit', async ({ page }) => {
  const id = 'sample-t1-line-commute';
  const owner = '00000000-0000-4000-8000-000000000099';
  const local = 'My earlier unconfirmed draft.';
  const confirmed = 'A newer version from the editor.';
  await page.addInitScript(({ id, owner, local }) => {
    localStorage.setItem('fieldbook-draft-entry-v1:' + owner + ':' + id, JSON.stringify({
      draft: { text: local }, savedAt: '2026-11-17T15:00:00Z', revision: 'previous',
    }));
  }, { id, owner, local });
  await page.route('**/rest/v1/drafts?*', route => route.fulfill({ json: [{ id, payload: { text: 'Initial cloud version.' } }] }));
  let exits = 0;
  page.on('request', req => { if (req.url().includes('/logout')) exits++; });
  await page.goto(editor);
  const answer = page.getByTestId('essay-input');
  await expect(answer).toHaveValue('Initial cloud version.');
  await expect(page.getByRole('button', { name: 'Review drafts' })).toBeVisible();
  await answer.fill(confirmed);
  await expect(page.getByText('Draft saved to your account', { exact: true })).toBeVisible();
  await signOut(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download drafts', exact: true }).click();
  const file = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(file.drafts[id].text).toBe(confirmed);
  expect(file.recoveryCopies).toContainEqual(expect.objectContaining({
    id, draft: expect.objectContaining({ text: local }),
  }));
  expect(file.versions).toContainEqual(expect.objectContaining({
    id, local: expect.objectContaining({ text: local }), cloud: expect.objectContaining({ text: confirmed }),
  }));
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(answer).toHaveValue(confirmed);
  expect(exits).toBe(0);
});
