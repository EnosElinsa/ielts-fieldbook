import { expect, installSyntheticAccount, test } from './fixture';
import type { StudyPlan } from '../src/domain/plans';

test('a stale recovery offer cannot replace the editor or relabel it as a cloud draft', async ({ page }) => {
  const id = 'sample-t1-line-commute';
  await page.addInitScript(id => localStorage.setItem('fieldbook-draft-entry-v1:00000000-0000-4000-8000-000000000099:' + id,
    JSON.stringify({ draft: { text: 'Local recovery before reload.' }, savedAt: '2026-11-17T16:00:00Z', revision: 'v1' })), id);
  await page.route('**/rest/v1/drafts?*', route => route.fulfill({ json: [{ id, payload: { text: 'Confirmed cloud text.' } }] }));
  await page.route('**/rpc/commit_workspace_changes', route => route.fulfill({ status: 409, json: { code: 'PT409', message: 'Draft baseline conflict' } }));
  await page.goto('/write?questionId=' + id);
  const input = page.getByTestId('essay-input');
  await expect(input).toHaveValue('Confirmed cloud text.');
  await input.fill('Unconfirmed new revision.');
  await page.getByRole('button', { name: 'Restore drafts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review unsaved drafts' });
  await expect(dialog.getByRole('button', { name: 'Restore all' })).toBeDisabled();
  await expect(dialog.locator('.is-cloud pre')).toHaveText('Confirmed cloud text.');
  await expect(dialog.getByText('Unconfirmed new revision.')).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download both versions' }).click();
  let content = '';
  for await (const part of await (await download).createReadStream()) content += part.toString();
  const [row] = JSON.parse(content).versions;
  expect([row.local.text, row.cloud.text, row.current.text]).toEqual([
    'Local recovery before reload.', 'Confirmed cloud text.', 'Unconfirmed new revision.',
  ]);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(input).toHaveValue('Unconfirmed new revision.');
});

test('editing and receiving a cloud receipt keeps an unresolved recovery available after reload', async ({ page }) => {
  const id = 'sample-t1-line-commute';
  await page.addInitScript(id => {
    if (sessionStorage.getItem('seed')) return;
    sessionStorage.setItem('seed', 'done');
    localStorage.setItem('fieldbook-draft-entry-v1:00000000-0000-4000-8000-000000000099:' + id,
      JSON.stringify({ draft: { text: 'First unsaved recovery.' }, savedAt: '2026-11-17T16:00:00Z', revision: 'prior' }));
  }, id);
  let cloud = 'Confirmed cloud text.';
  await page.route('**/rest/v1/drafts?*', route => route.fulfill({ json: [{ id, payload: { text: cloud } }] }));
  await page.route('**/rpc/commit_workspace_changes', route => {
    const edit = route.request().postDataJSON().batch.drafts?.upserts?.[0];
    if (edit) cloud = edit.payload.text;
    return route.fallback();
  });
  await page.goto('/write?questionId=' + id);
  const input = page.getByTestId('essay-input');
  await expect(input).toHaveValue(cloud);
  await expect(page.getByRole('button', { name: 'Review drafts' })).toBeVisible();
  await input.fill('New confirmed editor text.');
  await expect.poll(() => cloud).toBe('New confirmed editor text.');
  await page.reload();
  await expect(input).toHaveValue(cloud);
  await page.getByRole('button', { name: 'Review drafts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review unsaved drafts' });
  await expect(dialog.locator('.is-local pre')).toHaveText('First unsaved recovery.');
  await expect(dialog.locator('.is-cloud pre')).toHaveText(cloud);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  const exit = page.getByRole('dialog', { name: 'Keep your work before signing out' });
  const download = page.waitForEvent('download');
  await exit.getByRole('button', { name: /Download drafts/ }).click();
  let content = '';
  for await (const part of await (await download).createReadStream()) content += part.toString();
  expect(content).toContain('First unsaved recovery.');
  expect(content).toContain(cloud);
  await exit.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Review drafts' }).click();
  await dialog.getByRole('button', { name: 'Keep cloud', exact: true }).last().click();
  await expect(page.getByRole('button', { name: 'Review drafts' })).toHaveCount(0);
});

for (const path of ['/today', '/planning']) test(`${path} rereads a stale schedule and recovers after an interrupted refresh`, async ({ page }) => {
  let reads = 0;
  const writes: string[] = [];
  const headers = { 'access-control-allow-origin': '*' };
  const profile = { active_plan_id: null, settings: { activeSkill: 'writing', skills: ['writing'], dailyMinutes: 30, days: [1, 2, 3, 4, 5] } };
  await page.route('**/rpc/load_planning_workspace', route => {
    reads++;
    if (reads === 2) return route.fulfill({ headers, status: 400, json: { message: 'Read failed' } });
    return route.fulfill({ headers, json: {
      profile, plans: [], planStamp: String(reads).repeat(32), evidence: {},
    } });
  });
  await page.route('**/rpc/commit_workspace_changes', route => {
    const batch = route.request().postDataJSON().batch;
    writes.push(batch.baseline.planStamp);
    expect(batch.drafts).toBeUndefined();
    expect(Object.keys(batch.lists)).toEqual(['plans']);
    if (reads < 4) return route.fulfill({ headers, status: 409, json: { code: 'PT409', message: 'Planning baseline conflict' } });
    return route.fulfill({ headers, json: { id: batch.id, alreadyCommitted: false, planStamp: '5'.repeat(32) } });
  });
  await page.goto(path);
  const retry = page.getByRole('button', { name: path === '/today' ? 'Retry plan' : 'Refresh plan' });
  await retry.click();
  await expect(page.getByRole('alert').filter({ hasText: /refresh failed/i })).toBeVisible();
  expect(reads).toBe(2);
  expect(writes).toEqual(['1'.repeat(32)]);
  await retry.click();
  await expect.poll(() => writes).toEqual(['1'.repeat(32), '3'.repeat(32)]);
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect.poll(() => writes).toEqual(['1'.repeat(32), '3'.repeat(32), '4'.repeat(32)]);
  expect(reads).toBe(4);
});

for (const delayed of ['older', 'newer']) test(`two devices retain both versions when the ${delayed} save arrives last`, async ({ page, browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, timezoneId: 'America/Phoenix' });
  await installSyntheticAccount(context);
  const second = await context.newPage();
  const errors: string[] = [];
  second.on('pageerror', error => errors.push(error.message));
  const headers = { 'access-control-allow-origin': '*' };
  const key = 'sample-t1-line-commute';
  const sentences = ['First saved revision.', 'More recent revision.'];
  const pages = [page, second];
  const loser = delayed === 'older' ? 0 : 1;
  const winner = 1 - loser;
  const sent: string[] = [];
  let cloud: { text: string } | undefined;
  let rejected = false;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    for (const [i, device] of pages.entries()) {
      await device.route('**/rest/v1/drafts?*', route => route.fulfill({ headers, json: cloud ? [{ id: key, payload: cloud }] : [] }));
      await device.route('**/rpc/commit_workspace_changes', async route => {
        const { batch, guard_drafts } = route.request().postDataJSON();
        if (!batch.drafts) return route.fallback();
        const row = batch.drafts.upserts[0];
        expect(guard_drafts).toBe(true);
        expect(row.id).toBe(key);
        sent.push(row.payload.text);
        if (i === loser) await held;
        if (JSON.stringify(batch.baseline.drafts[key]) !== JSON.stringify(cloud || null)) {
          rejected = true;
          return route.fulfill({ headers, status: 409, json: { code: 'PT409', message: 'Draft baseline conflict' } });
        }
        cloud = row.payload;
        return route.fulfill({ headers, json: { id: batch.id, alreadyCommitted: false } });
      });
      await device.goto(`/write?questionId=${key}`);
      await expect(device.getByTestId('essay-input')).toHaveValue('');
    }
    await pages[0].getByTestId('essay-input').fill(sentences[0]);
    await expect.poll(() => sent.length).toBe(1);
    await pages[1].getByTestId('essay-input').fill(sentences[1]);
    await expect.poll(() => sent.length).toBe(2);
    await expect.poll(() => cloud?.text).toBe(sentences[winner]);
    release();
    await expect.poll(() => rejected).toBe(true);
    expect(cloud?.text).toBe(sentences[winner]);
    await expect(pages[loser].getByTestId('essay-input')).toHaveValue(sentences[loser]);
    await pages[loser].reload();
    await pages[loser].getByRole('button', { name: 'Review drafts' }).click();
    const review = pages[loser].getByRole('dialog', { name: 'Review unsaved drafts' });
    await expect(review.locator('.is-cloud pre')).toHaveText(sentences[winner]);
    await expect(review.locator('.is-local pre')).toHaveText(sentences[loser]);
    const download = pages[loser].waitForEvent('download');
    await review.getByRole('button', { name: 'Download both versions' }).click();
    let content = '';
    for await (const part of await (await download).createReadStream()) content += part.toString();
    expect(JSON.parse(content).versions).toEqual([expect.objectContaining({
      id: key, local: expect.objectContaining({ text: sentences[loser] }), cloud: expect.objectContaining({ text: sentences[winner] }),
    })]);
    expect(sent).toEqual(sentences);
    expect(errors).toEqual([]);
  } finally {
    release();
    await context.close();
  }
});

for (const full of [false, true]) test(`a second device recovers exact submissions before carryover, full history = ${full}`, async ({ page, browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, timezoneId: 'America/Phoenix' });
  await installSyntheticAccount(context);
  const author = await context.newPage();
  const errors: string[] = [];
  author.on('pageerror', error => errors.push(error.message));
  await author.clock.setFixedTime(new Date('2026-11-16T19:00:00Z'));
  const startedAt = '2026-11-16T17:00:00Z', date = '2026-11-16T18:00:00Z';
  const plan = (id: string, skill: string, kind: string, target: object) => ({
    id, payload: { id, title: 'Practice ' + id, skill, kind, target, status: 'in_progress', origin: 'manual',
      startedAt, dateKey: '2026-11-16', estimatedMinutes: 8, deskMode: 'full' },
  });
  const question = { type: 'question', skill: 'writing', questionId: 'sample-t1-line-commute', mode: 'full' };
  const section = { type: 'section', skill: 'reading', sectionId: 'passage', mode: 'practice' };
  const speech = { ...question, skill: 'speaking', questionId: 'topic', part: '2' };
  const card = { entryId: 'word', senseId: 'meaning' };
  const plans = [
    plan('writing', 'writing', '1', question), plan('unrelated', 'writing', '1', question),
    plan('mock', 'writing', 'writing-mock', question), plan('speaking-mock', 'speaking', 'speaking-mock', speech),
    plan('speaking', 'speaking', 'speaking-p2', speech),
    plan('reading', 'reading', 'reading-practice', { ...section, questionIds: ['one'] }),
    plan('partial', 'reading', 'reading-practice', { ...section, questionIds: ['one', 'two'] }),
    plan('listening', 'listening', 'listening-review', { type: 'exam-review', skill: 'listening', attemptId: 'l' }),
    plan('intensive', 'listening', 'listening-intensive', { type: 'intensive', skill: 'listening', sectionId: 's', sentenceId: 'line', reviewMode: 'listening-check' }),
    plan('words', 'vocabulary', 'vocabulary', { type: 'vocabulary', mode: 'due-review', assessmentMode: 'dictation', cards: [card] }),
    plan('mistakes', 'writing', 'review', { type: 'error-review', errorIds: ['error'] }),
  ];
  const profile = { active_plan_id: 'writing', settings: { activeSkill: 'writing', skills: ['writing'], dailyMinutes: 30, days: [1, 2, 3, 4, 5] } };
  const headers = { 'access-control-allow-origin': '*' };
  const submitted = { mode: 'practice', status: 'completed', sectionIds: ['passage'], startedAt, completedAt: date, updatedAt: date,
    questionIds: ['one'], responses: { one: 'yes' }, results: { one: true }, skill: 'reading' };
  // The author saves writing through the desk. Other devices' durable, bound
  // records arrive in the same interval, with plan updates still outstanding.
  const rows: Record<string, Record<string, unknown>[]> = {
    sessions: [{ id: 'speech', skill: 'speaking', part: '2', planId: 'speaking', practiceMode: 'full', questionId: 'topic', date }],
    exam_attempts: [
      { ...submitted, id: 'r', planId: 'reading' }, { ...submitted, id: 'p', planId: 'partial' },
      { ...submitted, id: 'l', skill: 'listening', planId: 'original-listening', results: { one: false }, errorReasons: { one: 'Correction' },
        reviewBindings: [{ planId: 'listening', reviewedAt: date, questionIds: ['one'] }] },
    ],
    intensive_sessions: [{ id: 'intense', sectionId: 's', sentenceId: 'line', completedAt: startedAt, listeningReviews: [{ planId: 'intensive', reviewedAt: date }] }],
    vocabulary_sessions: [{ id: 'vocab', planId: 'words', status: 'submitted', startedAt, submittedAt: date, mode: 'dictation', results: [{ ...card, response: 'word', result: 'success' }] }],
    errors: [{ id: 'error', lastReviewedAt: date }],
  };
  const repaired = new Map<string, StudyPlan>();
  const targeted = new Set<string>();
  let sectionReads = 0;
  let writingId = '';
  try {
    for (const device of [page, author]) await device.route('**/rpc/load_planning_workspace', route => route.fulfill({
      headers, json: { profile, plans, planStamp: (writingId ? '2' : '1').repeat(32) },
    }));
    await author.route('**/rpc/commit_workspace_changes', async route => {
      const { batch } = route.request().postDataJSON();
      const writing = batch.lists.sessions?.upserts[0]?.payload;
      if (writing) {
        expect(writing.planId).toBe('writing');
        expect(writing.essay).toContain('commute');
        rows.sessions.push(writing);
        writingId = writing.id;
        plans[0].payload.estimatedMinutes = 12;
      }
      return route.fulfill({ headers, json: { id: batch.id, alreadyCommitted: false, planStamp: '2'.repeat(32) } });
    });
    await page.route(/\/rest\/v1\/(sessions|exam_attempts|intensive_sessions|vocabulary_sessions|errors)\?/, route => {
      const url = new URL(route.request().url());
      const key = url.pathname.split('/').at(-1)!;
      if (!writingId) return route.fulfill({ headers, json: [] });
      const fields = url.searchParams.get('select') || '';
      expect(fields).not.toContain('essay');
      expect(fields).toContain(':payload->');
      const byId = key === 'errors' || (key === 'exam_attempts' && url.searchParams.has('id'));
      const column = key === 'intensive_sessions' ? 'payload->>sentenceId' : byId ? 'id' : 'payload->>planId';
      const ids = url.searchParams.get(column);
      expect(ids).toMatch(/^in\.\(/);
      if (key === 'sessions') expect(ids).not.toContain('mock');
      targeted.add(key);
      const requested = ids?.slice(4,-1).split(',') || [];
      if (key === 'exam_attempts') {
        expect(fields).toContain('reviewBindings:payload->reviewBindings');
        expect(fields).not.toContain('questionSnapshot');
        // Once the reading task is reconciled, a later pass should
        // request only the still-unfinished section.
        expect([...requested].sort()).toEqual(byId ? ['l'] : sectionReads++ === 0 ? ['partial', 'reading'] : ['partial']);
      }
      const projected = rows[key].filter(row => requested.includes(String(row[column.replace('payload->>', '')]))).map(row => Object.fromEntries(fields.split(',').map(field => {
        const alias = field.split(':')[0];
        return [alias, row[alias]];
      })));
      return route.fulfill({ headers, json: projected });
    });
    await page.route('**/rpc/commit_workspace_changes', route => {
      const batch = route.request().postDataJSON().batch;
      expect(Object.keys(batch.lists)).toEqual(['plans']);
      expect(batch.drafts).toBeUndefined();
      if (!writingId) return route.fulfill({ headers, status: 409, json: { code: 'PT409', message: 'Planning baseline conflict' } });
      expect(batch.baseline.planStamp).toBe('2'.repeat(32));
      for (const row of batch.lists.plans.upserts) repaired.set(row.id, row.payload);
      return route.fulfill({ headers, json: { id: batch.id, alreadyCommitted: false, planStamp: '3'.repeat(32) } });
    });
    if (full) {
      await page.goto('/progress?category=writing&range=all');
      await expect(page.getByRole('region', { name: 'Study plans' })).toBeVisible();
      await page.getByRole('link', { name: 'Planning', exact: true }).first().click();
    } else await page.goto('/today');
    const retry = page.getByRole('button', { name: 'Retry plan' });
    await expect(retry).toBeVisible();
    await author.goto('/write');
    await author.getByTestId('essay-input').fill('The commute changed. '.repeat(60));
    for (const item of await author.locator('.desk-check input[type="checkbox"]').all()) await item.check();
    await author.getByTestId('writing-finished').click();
    await author.getByRole('dialog', { name: 'Save practice' }).getByRole('button', { name: 'Save only' }).click();
    await expect.poll(() => writingId).toBeTruthy();
    await retry.click();
    await expect.poll(() => repaired.get('writing')?.linkedSessionId).toBe(writingId);
    await expect(page.getByText(/Latest plan loaded/)).toBeVisible();
    expect(repaired.get('writing')?.estimatedMinutes).toBe(12);
    expect(sectionReads).toBeGreaterThan(0);
    expect([...targeted].sort()).toEqual(Object.keys(rows).sort());
    const completed = [...repaired.values()].filter(plan => plan.status === 'completed');
    expect(completed.map(plan => plan.id).sort()).toEqual(['intensive', 'listening', 'mistakes', 'reading', 'speaking', 'words', 'writing']);
    for (const item of completed) expect(item.dateKey).toBe('2026-11-16');
    for (const id of ['mock', 'speaking-mock']) expect(repaired.get(id)?.stage).toBeUndefined();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
