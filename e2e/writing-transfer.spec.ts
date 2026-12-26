import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixture';

for (const [task, lesson, width] of [['1', 'line', 1366], ['2', 'discussion', 375]] as const) {
  test(`Task ${task} preserves the first response, help and a different prompt`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    const bankReads: string[] = [];
    page.on('request', req => { if (/rest\/v1\/(writing_questions|sessions|assessments)\?/.test(req.url())) bankReads.push(req.url()); });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const input = page.locator('#ws-text');
    const options = page.locator('.ws-session .wl-choices button');
    await page.goto('/write/learn?task=' + task + '&lesson=' + lesson);
    await button('Practise one skill').click();
    await options.first().click();
    await expect(page.locator('.ws-session .wl-feedback')).toContainText(task === '1' ? '23%' : 'three benefits');
    await options.nth(1).click();
    await button('Write my answer').click();
    const original = task === '1' ? 'Bus use rose by 15%.' : 'The library helps the economy.';
    await input.fill(original);
    await button('Check my work').click();
    await options.first().click();
    await button('Review my writing').click();
    await button('Revise a copy').click();
    await input.fill(task === '1' ? 'The bus share grew from 20% to 35%.' : 'An evening desk would let a trainee study after work.');
    await button('Compare versions').click();
    await expect(page.locator('.ws-versions p').first()).toHaveText(original);
    await button('Try a new prompt').click();
    await expect(page.locator('.ws-answers, .ws-demo')).toHaveCount(0);
    await expect(options).toHaveCount(0);
    await expect(input).toHaveValue('');
    await button('Show a hint').click();
    await button('Hide hint').click();
    await input.fill('My attempt.');
    await page.reload();
    await expect(input).toHaveValue('My attempt.');
    await expect(page.getByText(/Help recorded/)).toBeVisible();
    await button('Check my work').click();
    await options.first().click();
    if (task === '1') { await button('Next decision').click(); await options.nth(1).click(); }
    await button('Review my writing').click();
    await expect(page.getByText(/Practice with support/)).toBeVisible();
    await expect(page.locator('vite-error-overlay')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(bankReads).toEqual([]);
    expect((await new AxeBuilder({ page }).include('.writing-lessons').analyze()).violations).toEqual([]);
  });
}
