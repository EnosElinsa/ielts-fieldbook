import { expect, test, installSyntheticAccount } from './fixture';
import { fullMock, measurement } from '../tests/domain/measurement';
import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';

test('practice file survives sign-out and resumes on a clean device', async ({ page, browser }) => {
  await page.setViewportSize({width:320,height:720});
  await page.goto('/reading/learn?lesson=r-facts');
  const panel = page.locator('.skill-guides');
  await panel.getByText('Start guided practice').click();
  await panel.getByRole('radio',{name:'False'}).check();
  await panel.getByText('Check answer').click();
  await panel.getByRole('textbox').fill('Evidence next to only.');
  await panel.getByText('Still unsure',{exact:true}).click();
  await page.getByRole('button',{name:'Account menu'}).click();
  await page.getByRole('menuitem',{name:'Sign out'}).click();
  const dialog = page.getByRole('dialog');
  const waiting = page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Download practice package'}).click();
  const file = await waiting;
  const buffer = await readFile(await file.path());
  expect(buffer.toString()).toContain('Evidence next to only.');
  await dialog.getByRole('button',{name:'Discard local work and sign out'}).click();
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(k => k.includes('guides:v1')))).toEqual([]);
  const context = await browser.newContext({viewport:{width:320,height:720}});
  await installSyntheticAccount(context);
  const fresh = await context.newPage();
  await fresh.goto('/settings/workspace');
  const box = fresh.getByRole('region',{name:'Practice on this device'});
  const input = box.locator('input[type=file]');
  const data = {name:'practice.json',mimeType:'application/json',buffer};
  await input.setInputFiles(data);
  await expect(box).toContainText('1 new');
  expect((await new AxeBuilder({page:fresh}).include('.settings-group').analyze()).violations).toEqual([]);
  await box.getByText('Restore practice',{exact:true}).click();
  await expect(box).toContainText('Practice restored');
  await input.setInputFiles(data);
  await expect(box).toContainText('1 identical');
  await fresh.goto('/reading/learn?lesson=r-facts');
  const resumed = fresh.locator('.skill-guides');
  await resumed.getByText('Review marked guided practice').click();
  await expect(resumed).toContainText('Evidence next to only.');
  await resumed.getByText('Revise a copy').click();
  await expect(resumed.getByRole('textbox')).toHaveValue('Evidence next to only.');
  await context.close();
});

test('a retry cannot replace the original 30/40 or create a missing skill', async ({page}) => {
  await page.setViewportSize({width:390,height:840});
  const state = measurement();
  const tables = {exam_attempts: state.examAttempts, sessions: state.sessions, assessments: state.assessments};
  for (const [table,rows] of Object.entries(tables)) {
    await page.route('**/rest/v1/' + table + '?*',route => route.fulfill({
      headers:{'content-range':'0-' + (rows.length - 1) + '/' + rows.length},
      json:rows.map(payload => ({ id:payload.id,payload })),
    }));
  }
  await page.route('**/rest/v1/profiles?*',route => {
    const row = {id:'00000000-0000-4000-8000-000000000099',settings:state.settings};
    return route.fulfill({json:route.request().headers().accept?.includes('object') ? row : [row]});
  });
  await page.route('**/rpc/load_planning_workspace',route => route.fulfill({json:{
    profile:{id:'00000000-0000-4000-8000-000000000099',settings:state.settings}, plans:[],planStamp:'0'.repeat(32),evidence:{},
  }}));
  await page.goto('/progress?category=reading&range=all');
  const card = page.getByRole('region',{name:'IELTS Readiness'});
  await expect(card).toContainText('0.5 below target');
  const retry = { ...fullMock('reading','again',1,3), total:1, retryOfAttemptId:'reading-1' };
  state.examAttempts.push(retry);
  await page.reload();
  await expect(card).toContainText('0.5 below target');
  await card.locator('summary').click();
  await expect(card).toContainText('1/1');
  await expect(card.getByRole('link',{name:/30\/40/}).first()).toBeVisible();
  await expect(card.getByRole('link',{name:/1\/1/})).toHaveAttribute('href','/reading/review/again');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  state.examAttempts.push(fullMock('reading','new',35,4));
  await page.reload();
  await expect(card).toContainText('On target');
  state.sessions.splice(0,2);
  await page.reload();
  await expect(card).toContainText('needs all four skills');
  await expect(card).not.toContainText('On target');
});

test('a retained copy marks previous exposure even in another open tab', async ({ page, context }) => {
  await page.goto('/reading/learn?lesson=r-facts');
  const panel = page.locator('.skill-guides');
  await panel.getByText('Try a new prompt').click();
  await panel.getByText('Show hint').click();
  await page.goto('/settings/workspace');
  const download = page.waitForEvent('download');
  await page.getByText('Download practice package',{exact:true}).click();
  const buffer = await readFile(await (await download).path());
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.endsWith(':guides:v1:r-facts')) localStorage.removeItem(key);
  });
  await page.goto('/reading/learn?lesson=r-facts');
  await panel.getByText('Start guided practice').click();
  const settings = await context.newPage();
  await settings.goto('/settings/workspace');
  const box = settings.getByRole('region',{name:'Practice on this device'});
  await box.locator('input[type=file]').setInputFiles({name:'practice.json',mimeType:'application/json',buffer});
  await expect(box).toContainText('1 conflicting');
  await box.getByText('Restore practice',{exact:true}).click();
  await expect(panel).toContainText('A separate copy');
  await panel.getByText('Back to lesson').click();
  await panel.getByText('Try a new prompt').click();
  await expect(panel).toContainText('Cyclists paid nothing');
  await expect(panel).not.toContainText('reservoirs');
});
