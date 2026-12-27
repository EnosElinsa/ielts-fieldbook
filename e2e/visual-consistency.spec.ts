import { test, expect } from './fixture';

test('Today keeps aligned overview items and a single rule below schedule changes', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-27T19:00:00Z')); // Sunday in the fixture's time zone.
  await page.addInitScript(() => localStorage.setItem('fieldbook-theme-v1', 'dark'));
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'Rest day' })).toBeVisible();
  const overview = page.getByRole('region', { name: 'Study overview' });
  const streak = overview.getByText(/^Streak:/);
  const due = overview.getByRole('link', { name: /due vocabulary/ });
  const changes = page.locator('.study-schedule-changes');
  await expect(changes.locator('summary')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    const link = await due.boundingBox();
    expect(link?.height).toBeGreaterThanOrEqual(width === 375 ? 44 : 36);
    expect(await streak.boundingBox()).toMatchObject({ y: link!.y, height: link!.height });
    const dividerCount = await page.locator('.study-today').evaluate(today => {
      const notice = today.querySelector('.study-schedule-changes')!;
      const content = today.querySelector('.study-today-main')!;
      return [getComputedStyle(notice).borderBottomWidth, getComputedStyle(content).borderTopWidth]
        .filter(value => parseFloat(value) > 0).length;
    });
    expect(dividerCount).toBe(1);
  }
  await page.setViewportSize({ width: 375, height: 820 });
  await changes.locator('summary').click();
  await expect(changes.getByRole('list')).toBeVisible();
  await changes.locator('summary').click();
  await expect(changes.getByRole('list')).toBeHidden();
  expect((await page.getByRole('link', { name: /minute writing exercise/ }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
});

test('Planning aligns daily values when a metric label wraps', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/planning');
  const summary = page.locator('.study-day.is-today').getByRole('group', { name: 'Daily plan summary' });
  await expect(summary).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const tops = await summary.locator('dd').evaluateAll(values => values.map(value => value.getBoundingClientRect().top));
  expect(tops).toHaveLength(3);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
});

test('vocabulary practice actions stay level when just one label wraps', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto('/vocabulary/entry/ve-7c716d46?senseId=kaikki%3Ad1a2c857e0039fdb14');
  const actions = page.locator('.vocabulary-entry-practice > .btn');
  await expect(actions).toHaveCount(2, { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  for (const width of [375, 320, 390, 412, 600, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    const [primary, modes] = await actions.evaluateAll(buttons => buttons.map(button => {
      const { top, height } = button.getBoundingClientRect();
      return { top, height, overflow: button.scrollWidth - button.clientWidth };
    }));
    expect(primary.height).toBeGreaterThanOrEqual(44);
    expect(primary.overflow).toBeLessThanOrEqual(1);
    expect(modes.overflow).toBeLessThanOrEqual(1);
    expect(modes.top).toBeCloseTo(primary.top, 1);
    expect(modes.height).toBeCloseTo(primary.height, 1);
  }
  await page.getByRole('button', { name: 'Choose a mode' }).click();
  await expect(page.getByRole('menuitem', { name: /Meaning recall/ })).toBeVisible();
});

test('Daily time presets and weekly totals stay aligned beside the navigation rails', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/settings/schedule');
  const presets = page.getByRole('group', { name: 'Daily time presets' }).getByRole('button');
  await expect(presets).toHaveCount(6);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 821, 1101]) {
    await page.setViewportSize({ width, height: 820 });
    const rows = await presets.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top));
    expect(rows).toEqual([rows[0], rows[0], rows[0], rows[3], rows[3], rows[3]]);
    expect(rows[3] - rows[0]).toBeGreaterThanOrEqual(44);
    const totals = await page.locator('.settings-week-summary dd').evaluateAll(values => values.map(value => value.getBoundingClientRect().top));
    expect(totals).toEqual([totals[0], totals[0], totals[0]]);
  }
  await presets.last().click();
  await expect(page.getByRole('spinbutton', { name: 'Minutes a day' })).toHaveValue('120');
});
