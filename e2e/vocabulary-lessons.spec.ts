import type { Page } from '@playwright/test';
import { expect, test } from './fixture';

test.describe.configure({ timeout: 90_000 });

test('group search accepts a regional spelling while the saved result keeps the exact lesson', async ({ page }) => {
  const path = '/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-11-group-02';
  await page.goto(path + '/words');
  const search = page.getByLabel('Search group words');
  await expect(search).toBeVisible({ timeout: 30000 });
  await search.fill('color');
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'colour', exact: true }) });
  await expect(row).toContainText('The visual quality');
  for (const width of [320, 768, 844]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 900 });
    await expect(row).toBeVisible();
    expect(await row.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    expect(await page.locator('.vocabulary-group-words-heading').evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    await expect(row.getByRole('button', { name: /pronunciation of colour/ })).toBeVisible();
  }
  await row.getByRole('link', { name: 'colour', exact: true }).click();
  await expect(page.locator('.vocabulary-primary-meaning mark').first()).toHaveText('colour');
  await start(page, /Meaning recall/);
  await expect(await submit(page, 'color', 'colour')).toContainText('The visual quality');
});

test('the sports card, details and submitted result keep the batting meaning', async ({ page }) => {
  await page.goto('/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-09-group-03/learn?word=ve-b107ee7');
  const card = page.getByRole('article', { name: 'Current learning word' });
  await expect(card).toContainText('To hit a ball into play', { timeout: 30000 });
  await expect(card.locator('mark').filter({ hasText: 'knocked' }).first()).toBeVisible();
  await page.getByRole('link', { name: /Word details/ }).click();
  await expect(page.locator('.vocabulary-primary-meaning')).toContainText('The batter knocked');
  await start(page, /Meaning recall/);
  await expect(page.getByText(/To hit a ball into play/).first()).toBeVisible();
  const save = page.waitForRequest(r => r.url().endsWith('/rpc/commit_vocabulary_session') && r.method() === 'POST');
  await expect(await submit(page, 'knock')).toContainText('The batter knocked');
  expect((await save).postDataJSON().batch.session.results[0].senseId).toBe('kaikki:511a82c9c3559a8041');
});

async function start(page: Page, mode: RegExp) {
  await page.getByRole('button', { name: 'Choose a mode' }).click();
  await page.getByRole('menuitem', { name: mode }).click();
  await page.getByRole('button', { name: 'Start session' }).click();
  await expect(page.getByRole('textbox', { name: 'Answer 1' })).toBeVisible();
}

async function submit(page: Page, response: string, term = response) {
  await page.getByRole('textbox', { name: 'Answer 1' }).fill(response);
  await page.getByRole('button', { name: 'Submit session' }).click();
  await expect(page.getByRole('heading', { name: '1 of 1 correct' })).toBeVisible({ timeout: 15000 });
  return page.getByRole('row').filter({ has: page.getByRole('link', { name: term, exact: true }) });
}

test('a new learner can practise and submit the recommended meaning from the entry', async ({ page }) => {
  const definition = 'Happening by chance or without anyone intending it.';
  await page.goto('/vocabulary/entry/ve-66a9f23b');
  await expect(page.getByText(definition).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('link', { name: 'Practise this word' })).toHaveAttribute('href', /lesson=default/);
  await start(page, /Meaning recall/);
  await expect(page.getByText(definition).first()).toBeVisible();
  const save = page.waitForRequest(request => request.url().endsWith('/rpc/commit_vocabulary_session') && request.method() === 'POST');
  const result = await submit(page, 'accidental');
  const { session } = (await save).postDataJSON().batch;
  expect(session.results[0]).toMatchObject({ definition, senseId: 'kaikki:c12d580d51a5485c23' });
  await page.route('**/rest/v1/vocabulary_sessions?*', route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get('id') !== 'eq.' + session.id) return route.fallback();
    const row = { id: session.id, payload: session };
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: route.request().headers().accept?.includes('object+json') ? row : [row],
    });
  });
  await page.reload();
  await expect(result).toContainText(definition);
  await expect(result).toContainText('The investigators concluded that the fire was accidental.');
});

test('a saved personal note remains visible and usable on the same public sense', async ({ page }) => {
  const definition = 'My reminder to compare distance with time.';
  const example = 'We measured the rate at which the water level rose.';
  const id = 've-7c790847';
  const saved = {
    id, term: 'rate', category: 'word', meaning: definition, example, tags: ['maths'],
    sources: [{ type: 'personal', id: 'personal' }],
    senses: [{ id: 'kaikki:7295cc51c0f1c64efa', definition, example, pos: 'noun', source: 'Personal note' }],
    createdAt: '2026-10-10T07:12:48Z', updatedAt: '2026-10-10T07:12:48Z',
  };
  await page.route('**/rest/v1/vocabulary?*', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range', 'content-range': '0-0/1' },
    json: [{ id, payload: saved, updated_at: saved.updatedAt }],
  }));
  await page.goto('/vocabulary/entry/' + id);
  await expect(page.locator('.vocabulary-primary-meaning')).toContainText(example, { timeout: 30000 });
  await page.getByText('Meaning source', { exact: true }).click();
  await expect(page.getByText('Your saved meaning and notes.')).toBeVisible();
  await start(page, /Meaning recall/);
  await expect(page.getByText(definition).first()).toBeVisible();
  await expect(await submit(page, 'rate')).toContainText(example);
});

test('a sentence gap uses the lesson sentence while an explicit lookup keeps its dictionary sentence', async ({ page }) => {
  const path = '/vocabulary/entry/ve-7c790847';
  await page.goto(path + '?senseId=kaikki%3A7295cc51c0f1c64efa');
  await expect(page.locator('blockquote').filter({ hasText: 'The exchange rate is 1.2 dollars to the euro.' })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('link', { name: 'Practise this word' })).not.toHaveAttribute('href', /lesson=default/);
  await page.goto(path);
  await expect(page.locator('blockquote').filter({ hasText: 'The class measured the flow rate in litres per minute.' })).toBeVisible({ timeout: 30000 });
  await start(page, /Sentence gaps/);
  await expect(page.getByText(/The class measured the flow _+ in litres per minute/)).toBeVisible();
  const result = await submit(page, 'rate');
  await expect(result).toContainText('The class measured the flow rate in litres per minute.');
});

test('the housing group, detail link and default entry keep their respective meanings on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const housing = 'A separate home in a building or group of buildings.';
  await page.goto('/vocabulary/wordbooks/ielts-listening-essentials/groups/ielts-listening-essentials-chapter-02-group-03/learn?word=ve-7c744983');
  await expect(page.getByRole('article', { name: 'Current learning word' })).toContainText(housing, { timeout: 30000 });
  await page.getByRole('link', { name: /Word details/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'unit' })).toBeVisible();
  await expect(page.getByText(housing).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Practise this word' })).toHaveAttribute('href', /unitId=ielts-listening-essentials-chapter-02-group-03/);
  await start(page, /Meaning recall/);
  await expect(page.getByText(housing).first()).toBeVisible();
  await expect(await submit(page, 'unit')).toContainText(housing);
  await page.goto('/vocabulary/entry/ve-7c744983');
  await expect(page.getByText('A standard measure of a quantity.').first()).toBeVisible({ timeout: 30000 });
});

test('the released lesson pack grades the past tense of a contextual replacement', async ({ page }) => {
  await page.goto('/vocabulary/entry/ve-fa05ec41');
  await expect(page.locator('.vocabulary-primary-meaning')).toContainText('Demand for electricity increased during the winter.', { timeout: 30000 });
  await start(page, /Synonyms/);
  await expect(page.getByText(/Replace “increased”/)).toBeVisible();
  const result = await submit(page, 'rose', 'increase');
  await expect(result).toContainText('Demand for electricity increased during the winter.');
  await expect(result).not.toContainText('Meaning in this session');
  await result.getByRole('link', { name: 'increase', exact: true }).click();
  await expect(page.locator('.vocabulary-primary-meaning')).toContainText('Demand for electricity increased during the winter.');
});
