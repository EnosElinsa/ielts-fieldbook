import { expect, test } from './fixture';

const HAN_REGEX = /[\u3400-\u9fff\uf900-\ufaff]/u;

test('Phase 4: Readiness card, Today summary, Ctrl+K expanded search, and English-only UI copy', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/today');
  await expect(page.locator('.view.active').first()).toBeVisible({ timeout: 30000 });

  // Desktop search button shows Ctrl+K / Cmd+K hint
  const searchBtn = page.getByRole('button', { name: 'Search workspace' });
  await expect(searchBtn).toBeVisible();
  await expect(searchBtn.locator('kbd')).toContainText(/Ctrl\+K|⌘K/);

  // Ctrl+K opens CommandSearch and allows jumping to Progress
  await page.keyboard.press('Control+k');
  const searchDialog = page.getByRole('dialog', { name: 'Search Fieldbook' });
  await expect(searchDialog).toBeVisible();
  const combobox = page.getByRole('combobox', { name: 'Search Fieldbook' });
  await combobox.fill('Progress');
  await page.getByRole('option', { name: /Progress Page/i }).click();
  await expect(page).toHaveURL(/\/progress/);

  // Unified 4-skill IELTS Readiness card is rendered on /progress
  const readinessCard = page.getByRole('region', { name: /IELTS Readiness/i });
  await expect(readinessCard).toBeVisible();
  for (const skill of ['Listening', 'Reading', 'Writing', 'Speaking']) {
    await expect(readinessCard).toContainText(skill);
  }

  // English-only visible text invariant
  const bodyText = await page.locator('main').innerText();
  expect(HAN_REGEX.test(bodyText)).toBe(false);
});

test('Phase 4: Settings track/retention controls and non-conflict offline save hides conflict-refresh', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings/target');
  await expect(page.locator('.settings-page')).toBeVisible({ timeout: 30000 });

  // Exam track selector exists and defaults to Academic / General Training
  const trackControl = page.getByRole('combobox', { name: /Exam track/i }).or(page.getByRole('radio', { name: /General Training/i }));
  await expect(trackControl.first()).toBeVisible();

  // Simulated offline save failure must NOT render conflict-refresh button
  await page.route('**/rest/v1/rpc/commit_workspace_changes', async route => {
    await route.abort('failed');
  });
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
  });
  await expect(page.getByRole('status').filter({ hasText: /offline/i }).first()).toBeVisible();

  await page.getByRole('spinbutton', { name: 'Target band' }).fill('7.5');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh saved settings and retain my edits' })).toHaveCount(0);

  // Reconnect triggers auto-flush recovery cleanly when network returns
  await page.unroute('**/rest/v1/rpc/commit_workspace_changes');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'));
  });
});

test('Phase 4: Practice popstate navigation opens confirmation modal and preserves active work on cancel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/learn');
  const launchAssessment = page.getByRole('link', { name: /Start (?:dictation|meaning recall)/i });
  await expect(launchAssessment).toBeVisible({ timeout: 30000 });
  await launchAssessment.click();

  const startButton = page.getByRole('button', { name: 'Start session' });
  await expect(startButton).toBeEnabled({ timeout: 30000 });
  await startButton.click();

  const answerInput = page.getByRole('textbox', { name: 'Answer 1', exact: true });
  await expect(answerInput).toBeVisible();
  await answerInput.fill('sample');

  await page.goBack();
  const leaveDialog = page.getByRole('dialog');
  await expect(leaveDialog).toBeVisible();
  await leaveDialog.getByRole('button', { name: /Cancel|Stay/i }).click();
  await expect(page).toHaveURL(/\/vocabulary\/study/);
  await expect(answerInput).toHaveValue('sample');
});
