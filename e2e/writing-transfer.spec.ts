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

test('a delayed check uses a different source and stays separate from the score trend', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const choose = (i: number) => page.locator('.ws-session .wl-choices button').nth(i).click();
  await page.goto('/write/learn?task=1&lesson=line');
  await button('Try a new prompt').click();
  await page.locator('#ws-text').fill('Online orders overtook shops while sales at the market changed little.');
  await button('Check my work').click();
  await choose(0);
  await button('Next decision').click();
  await choose(1);
  await button('Review my writing').click();
  await expect(page.locator('.ws-next')).toContainText('24 h');
  await page.clock.setFixedTime(new Date('2026-11-18T19:01:00Z'));
  const progress = '/progress?category=writing&range=7&task=1';
  await page.goto(progress);
  const short = page.getByRole('region', { name: 'Short writing practice' });
  await expect(short).toContainText('A day has passed');
  await short.getByRole('link', { name: /Compare shares/ }).click();
  await button('Try a new prompt').click();
  await expect(page.getByText(/Sources of water supplied/).first()).toBeVisible();
  await page.locator('#ws-text').fill('The river became the main source of water. The share supplied by wells fell by 26 points.');
  await button('Check my work').click();
  await choose(1);
  await button('Next decision').click();
  await choose(0);
  await button('Review my writing').click();
  await expect(page.locator('.ws-next')).toContainText('Both original checks have been opened');
  await expect(button('Try a new prompt')).toHaveCount(0);
  await page.getByRole('link', { name: 'Return to progress' }).click();
  await expect(page).toHaveURL(progress);
  await expect(short).toContainText('2 of 2 independent checks');
  await expect(short).toContainText('1 correct after a day');
  await expect(page.getByText('No comparable scores in this range.')).toBeVisible();
});

for (const from of ['today', 'planning']) {
  test(from + ' keeps the exact assigned task through a short exercise', async ({ page }) => {
    const questionId = 'sample-t1-line-commute';
    const plan = { id: 'exact1', kind: '1', skill: 'writing', title: 'Synthetic report', dateKey: '2026-11-17',
      status: 'pending', origin: 'manual', estimatedMinutes: 20, questionId, deskMode: 'full',
      target: { type: 'question', skill: 'writing', mode: 'full', questionId } };
    await page.route('**/rpc/load_planning_workspace', route => route.fulfill({ json: {
      profile: { settings: { skills: ['writing'], dailyMinutes: 20, activeSkill: 'writing' } },
      plans: [{ id: plan.id, payload: plan }], planStamp: '0'.repeat(32), evidence: {},
    } }));
    const path = from === 'planning' ? '/planning?view=schedule&date=2026-11-17' : '/today';
    await page.goto(path);
    const task = page.locator('#task-exact1');
    await task.getByRole('link', { name: /5-minute writing exercise/ }).click();
    const writes: string[] = [];
    page.on('request', req => {
      if (req.url().endsWith('/rpc/commit_workspace_changes') && req.postData()?.includes('exact1')) writes.push(req.url());
    });
    await page.getByRole('button', { name: 'Try a new prompt' }).click();
    await page.locator('#ws-text').fill('A short exercise only.');
    await page.getByRole('link', { name: 'Return to ' + from }).click();
    await expect(page).toHaveURL(path + '#task-exact1');
    await expect(task).toContainText('Synthetic report');
    expect(writes).toEqual([]);
    await task.getByRole('button', { name: /start/i }).first().click();
    await expect(page.locator('#writing-prompt')).toContainText('Average one-way commute time');
    await expect(page.getByTestId('essay-input')).toHaveValue('');
  });
}
