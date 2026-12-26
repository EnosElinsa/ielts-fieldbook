import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixture';

const USER_ID = '00000000-0000-4000-8000-000000000099';
const FIXED_NOW = '2026-11-17T10:00:00Z';
const TODAY_KEY = '2026-11-17';

const PROVENANCE = {
  sourceUrl: 'https://example.test/reading',
  sourceVersion: 'fixture',
  fetchedAt: '2026-11-17T00:00:00Z',
  contentHash: 'synthetic-reading',
  authorization: 'public fixture',
};

const EXAM_PAPER = {
  id: 'audit-paper',
  book: 21,
  test: 1,
  title: 'Cambridge IELTS 21 · Test 1',
  provenance: PROVENANCE,
};

const EXAM_SECTIONS = [
  {
    id: 'audit-reading-1',
    paperId: EXAM_PAPER.id,
    skill: 'reading',
    part: 1,
    title: 'Passage 1',
    questionTypes: ['gap'],
    questionCount: 2,
    status: 'ready',
    sentences: [],
    provenance: PROVENANCE,
  },
  {
    id: 'audit-listening-1',
    paperId: EXAM_PAPER.id,
    skill: 'listening',
    part: 1,
    title: 'Part 1',
    questionTypes: ['gap'],
    questionCount: 1,
    status: 'ready',
    sentences: [{ id: 's1', text: 'The museum opens at nine.', start: 0, end: 3, alignment: 'source' }],
    provenance: PROVENANCE,
  },
];

const EXAM_PASSAGE = {
  id: 'audit-wetlands',
  sectionId: 'audit-reading-1',
  title: 'Restoring city wetlands',
  provenance: PROVENANCE,
  paragraphs: [
    {
      id: 'A',
      text: 'Restored wetlands can store floodwater in the hours after a storm and protect nearby houses.',
    },
  ],
};

const EXAM_QUESTIONS = [
  {
    id: 'audit-reading-q1',
    sectionId: 'audit-reading-1',
    paperId: EXAM_PAPER.id,
    number: 1,
    skill: 'reading',
    type: 'gap',
    prompt: 'Wetlands can collect floodwater and protect nearby _____.',
    answer: 'houses',
    maxWords: 1,
    provenance: PROVENANCE,
  },
  {
    id: 'audit-reading-q2',
    sectionId: 'audit-reading-1',
    paperId: EXAM_PAPER.id,
    number: 2,
    skill: 'reading',
    type: 'gap',
    prompt: 'Floodwater is stored after a _____.',
    answer: 'storm',
    maxWords: 1,
    provenance: PROVENANCE,
  },
];

const EXAM_ATTEMPTS = [
  {
    id: 'audit-reading-review-1',
    skill: 'reading',
    sourceId: 'audit-reading-1',
    sectionIds: ['audit-reading-1'],
    mode: 'practice',
    status: 'completed',
    score: 1,
    total: 2,
    responses: { 'audit-reading-q1': 'houses', 'audit-reading-q2': 'rain' },
    results: { 'audit-reading-q1': true, 'audit-reading-q2': false },
    evidence: {},
    keywords: {},
    errorReasons: { 'audit-reading-q2': 'Missed paraphrase' },
    startedAt: '2026-11-16T10:00:00Z',
    updatedAt: '2026-11-16T10:20:00Z',
    completedAt: '2026-11-16T10:20:00Z',
  },
];

const RICH_PLANS = [
  {
    id: 'plan-pending',
    title: 'Writing Task 1 overview',
    skill: 'writing',
    kind: '1',
    dateKey: TODAY_KEY,
    status: 'pending',
    origin: 'auto',
    estimatedMinutes: 20,
    description: 'Write a concise overview of the main trends.',
  },
  {
    id: 'plan-progress',
    title: 'Speaking Part 2 cue card',
    skill: 'speaking',
    kind: '2',
    dateKey: TODAY_KEY,
    status: 'in_progress',
    origin: 'auto',
    estimatedMinutes: 15,
    startedAt: '2026-11-17T08:00:00Z',
    description: 'Record a full two-minute response.',
  },
  {
    id: 'plan-completed',
    title: 'Reading Passage 1 practice',
    skill: 'reading',
    kind: 'reading',
    dateKey: TODAY_KEY,
    status: 'completed',
    origin: 'auto',
    estimatedMinutes: 20,
    completedAt: '2026-11-17T07:30:00Z',
  },
  {
    id: 'plan-skipped',
    title: 'Listening Part 1 warm-up',
    skill: 'listening',
    kind: 'listening',
    dateKey: TODAY_KEY,
    status: 'skipped',
    origin: 'auto',
    estimatedMinutes: 15,
  },
];

const RICH_SESSIONS = [
  {
    id: 'sess-w1',
    skill: 'writing',
    type: '1',
    questionId: 'sample-t1-line-commute',
    name: 'Average one-way commute time',
    date: '2026-11-15T12:00:00Z',
    essay: 'The line graph illustrates commute times across four cities from 2000 to 2020.',
    words: 165,
    practiceMode: 'timed',
    assessmentId: 'assess-w1',
  },
  {
    id: 'sess-w2',
    skill: 'writing',
    type: '2',
    questionId: 'sample-t2-remote-work',
    name: 'Remote work and city centres',
    date: '2026-11-16T12:00:00Z',
    essay: 'Remote work offers flexibility while reshaping local commercial districts.',
    words: 260,
    practiceMode: 'timed',
    assessmentId: 'assess-w2',
  },
];

const RICH_ASSESSMENTS = [
  {
    id: 'assess-w1',
    sessionId: 'sess-w1',
    skill: 'writing',
    task: 'Task 1',
    date: '2026-11-15T14:00:00Z',
    overall: '6.5',
    scores: { TA: 6.5, CC: 6.5, LR: 6.0, GRA: 6.5 },
  },
  {
    id: 'assess-w2',
    sessionId: 'sess-w2',
    skill: 'writing',
    task: 'Task 2',
    date: '2026-11-16T14:00:00Z',
    overall: '7.0',
    scores: { TR: 7.0, CC: 7.0, LR: 7.0, GRA: 6.5 },
  },
];

const RICH_ERRORS = [
  {
    id: 'err-1',
    code: 'LR-COLLOC',
    text: 'makes traffic slow → slows down commuter traffic: natural collocation',
    next: 'slows down commuter traffic',
    sourceSessionId: 'sess-w1',
    date: '2026-11-15T14:00:00Z',
    reviewCount: 0,
    resolved: false,
  },
];

const RICH_VOCABULARY = [
  {
    id: 'vocab-mitigate',
    term: 'mitigate',
    category: 'word',
    meaning: 'make less severe, harmful, or painful',
    example: 'Restored wetlands help mitigate urban flood risk.',
    tags: ['environment'],
    senses: [
      {
        id: 'sense-mitigate-1',
        pos: 'verb',
        definition: 'make less severe, harmful, or painful',
        example: 'Restored wetlands help mitigate urban flood risk.',
        source: 'Personal note',
      },
    ],
    sources: [{ type: 'personal', id: 'manual', skill: 'writing' }],
    createdAt: '2026-11-10T10:00:00Z',
    updatedAt: '2026-11-10T10:00:00Z',
  },
];

const RICH_VOCABULARY_STATES = [
  {
    entryId: 'vocab-mitigate',
    senseId: 'sense-mitigate-1',
    cards: {
      definition: {
        due: '2026-11-16T10:00:00Z',
        stability: 2,
        difficulty: 5,
        elapsed_days: 1,
        scheduled_days: 1,
        reps: 2,
        lapses: 0,
        state: 2,
      },
    },
    wrong: { modes: {} },
    updatedAt: '2026-11-15T10:00:00Z',
  },
];

type FixtureOptions = {
  freshSetup?: boolean;
};

function projectRow(row: Record<string, unknown>, selectParam: string): Record<string, unknown> {
  const projected: Record<string, unknown> = { id: row.id };
  for (const part of selectParam.split(',')) {
    const trimmed = part.trim();
    const aliasMatch = /^([a-zA-Z0-9_]+):payload->>?([a-zA-Z0-9_]+)$/.exec(trimmed);
    if (aliasMatch) {
      const [, alias, field] = aliasMatch;
      projected[alias] = row[field] ?? null;
    }
  }
  return projected;
}

async function installRichWorkspaceRoutes(page: Page, options: FixtureOptions = {}) {
  const profile = options.freshSetup
    ? {
        id: USER_ID,
        settings: {
          activeSkill: 'writing',
          skillMix: 'mixed',
          dailyMinutes: 30,
          days: [1, 2, 3, 4, 5, 6],
        },
        active_plan_id: null,
        reviewed_at: null,
      }
    : {
        id: USER_ID,
        settings: {
          activeSkill: 'writing',
          skillMix: 'mixed',
          dailyMinutes: 30,
          days: [1, 2, 3, 4, 5],
          skills: ['listening', 'reading', 'writing', 'speaking'],
          examDate: '2026-12-20',
          targetBand: '7.5',
          studySetupCompletedAt: '2026-11-01T10:00:00Z',
        },
        active_plan_id: 'plan-progress',
        reviewed_at: '2026-11-16T14:00:00Z',
      };

  const tables: Record<string, Record<string, unknown>[]> = {
    profiles: [profile],
    plans: options.freshSetup ? [] : RICH_PLANS,
    sessions: options.freshSetup ? [] : RICH_SESSIONS,
    assessments: options.freshSetup ? [] : RICH_ASSESSMENTS,
    errors: options.freshSetup ? [] : RICH_ERRORS,
    stories: [],
    vocabulary: options.freshSetup ? [] : RICH_VOCABULARY,
    vocabulary_states: options.freshSetup ? [] : RICH_VOCABULARY_STATES,
    vocabulary_evidence: [],
    vocabulary_reviews: [],
    vocabulary_activities: [],
    vocabulary_sessions: [],
    vocabulary_import_batches: [],
    wordbook_progress: [],
    wordbook_enrollments: [],
    exam_papers: [EXAM_PAPER],
    exam_sections: EXAM_SECTIONS,
    exam_passages: [EXAM_PASSAGE],
    exam_questions: EXAM_QUESTIONS,
    exam_attempts: options.freshSetup ? [] : EXAM_ATTEMPTS,
    intensive_sessions: [],
    exam_assets: [],
    exam_annotations: [],
  };

  await page.route('**/rest/v1/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const name = url.pathname.replace('/rest/v1/', '');

    if (name === 'rpc/account_deletion_status') return route.fallback();
    if (name === 'rpc/load_planning_workspace') {
      const planRows = (tables.plans || []).map(payload => ({ id: String(payload.id), payload }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          profile,
          plans: planRows,
          planStamp: '0'.repeat(32),
          evidence: {},
          studyActivityDates: options.freshSetup ? [] : ['2026-11-15', '2026-11-16', TODAY_KEY],
        }),
      });
      return;
    }

    if (name === 'rpc/load_planning_history') {
      const planRows = (tables.plans || []).map(payload => ({ id: String(payload.id), payload }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          plans: planRows,
          total: planRows.length,
          offset: 0,
          planStamp: '0'.repeat(32),
        }),
      });
      return;
    }

    if (!(name in tables)) {
      await route.fallback();
      return;
    }

    const rawRows = tables[name];
    const idParam = url.searchParams.get('id');
    const filtered = rawRows.filter(row => {
      if (!idParam) return true;
      if (idParam.startsWith('in.(')) {
        return idParam.slice(4, -1).split(',').includes(String(row.id));
      }
      if (idParam.startsWith('eq.')) {
        return String(row.id) === idParam.slice(3);
      }
      return true;
    });

    if (name === 'profiles') {
      const single = req.headers().accept?.includes('application/vnd.pgrst.object+json');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': '*',
          'access-control-expose-headers': 'Content-Range',
          'content-range': filtered.length ? `0-${filtered.length - 1}/${filtered.length}` : '*/0',
        },
        body: JSON.stringify(single ? filtered[0] ?? null : filtered),
      });
      return;
    }

    const selectParam = url.searchParams.get('select') || '';
    const wantsPayload = !selectParam || selectParam.split(',').some(part => part.trim() === 'payload');
    const formatted = wantsPayload
      ? filtered.map(payload => ({
          id: String(payload.id ?? `${payload.entryId}-${payload.senseId}`),
          payload,
          updated_at: FIXED_NOW,
        }))
      : filtered.map(row => projectRow(row, selectParam));

    const single = req.headers().accept?.includes('application/vnd.pgrst.object+json');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'Content-Range',
        'content-range': formatted.length ? `0-${formatted.length - 1}/${formatted.length}` : '*/0',
      },
      body: JSON.stringify(single ? formatted[0] ?? null : formatted),
    });
  });
}

function attachConsoleErrorGuard(page: Page): () => void {
  const consoleErrors: string[] = [];
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (/\[vite\] failed to connect to websocket|WebSocket connection to 'ws:\/\/127\.0\.0\.1:5191\//.test(text)) return;
    consoleErrors.push(text);
  });
  return () => {
    expect(consoleErrors, 'Unexpected browser console.error messages').toEqual([]);
  };
}

async function assertNoSeriousAxeViolations(page: Page, contextLabel: string) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const severe = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  expect(
    severe,
    `${contextLabel}: ${JSON.stringify(severe.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target) })))}`,
  ).toEqual([]);
}

async function assertZeroHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${contextLabel} horizontal overflow: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

async function waitForPageReady(page: Page, routeLabel: string) {
  await expect(page.locator('.view.active').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  await expect
    .poll(() => page.evaluate(() => document.fonts.status), { timeout: 10_000, message: `${routeLabel} fonts` })
    .toBe('loaded');
}

function parseRgb(color: string): [number, number, number] {
  const match = /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(color);
  if (!match) throw new Error(`Unsupported color format: ${color}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fgColor: string, bgColor: string): number {
  const l1 = relativeLuminance(parseRgb(fgColor));
  const l2 = relativeLuminance(parseRgb(bgColor));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const CORE_ROUTES = [
  '/today',
  '/progress',
  '/review',
  '/planning',
  '/speak',
  '/write',
  '/settings/schedule',
  '/reading/audit-reading-1',
  '/vocabulary',
] as const;

for (const theme of ['light', 'dark'] as const) {
  for (const width of [320, 375, 768, 1440] as const) {
    test(`M5 ${theme} ${width}px: core routes pass Axe WCAG 2.1 AA, zero horizontal overflow, and zero console errors`, async ({ page }) => {
      test.setTimeout(240_000);
      const assertNoConsoleErrors = attachConsoleErrorGuard(page);
      await installRichWorkspaceRoutes(page);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addInitScript(value => localStorage.setItem('fieldbook-theme-v1', value), theme);
      await page.setViewportSize({ width, height: 900 });

      for (const route of CORE_ROUTES) {
        await page.goto(route);
        await waitForPageReady(page, `${theme} ${width}px ${route}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await assertZeroHorizontalOverflow(page, `${theme} ${width}px ${route}`);
        await assertNoSeriousAxeViolations(page, `${theme} ${width}px ${route}`);
      }

      assertNoConsoleErrors();
    });
  }
}

test('M5 mobile 320px/375px: touch targets >= 44px, weekday grid wrapping, nav/toast clearance, and drawers zero overflow', async ({ page }) => {
  test.setTimeout(180_000);
  const assertNoConsoleErrors = attachConsoleErrorGuard(page);
  await installRichWorkspaceRoutes(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 844 });

  // 1. /today: .study-overview-strip overflow, <summary> >= 44px, and mobile nav clearance above .main
  await page.goto('/today');
  await waitForPageReady(page, 'mobile /today');
  await expect(page.locator('.study-overview-strip')).toBeVisible();
  await assertZeroHorizontalOverflow(page, '320px /today .study-overview-strip');

  const todaySummaryBox = await page.locator('.study-summary-skills > summary').boundingBox();
  expect(todaySummaryBox?.height ?? 0, 'Today By skill <summary> >= 44px').toBeGreaterThanOrEqual(44);

  const navClearance = await page.evaluate(() => {
    const nav = document.querySelector('.mobile-navigation') as HTMLElement | null;
    const main = document.querySelector('.main') as HTMLElement | null;
    if (!nav || !main) return null;
    const navRect = nav.getBoundingClientRect();
    const paddingBottom = parseFloat(getComputedStyle(main).paddingBottom);
    return { navHeight: navRect.height, paddingBottom };
  });
  expect(navClearance).not.toBeNull();
  expect(navClearance!.paddingBottom, '.main padding-bottom clears .mobile-navigation').toBeGreaterThanOrEqual(navClearance!.navHeight);

  // 2. /progress: .readiness-card zero overflow at 320px
  await page.goto('/progress');
  await waitForPageReady(page, 'mobile /progress');
  await expect(page.locator('.readiness-card')).toBeVisible();
  await assertZeroHorizontalOverflow(page, '320px /progress .readiness-card');

  // 3. /review: .review-recall-drawer zero overflow & input >= 44px
  await page.goto('/review');
  await waitForPageReady(page, 'mobile /review');
  await page.getByRole('button', { name: 'Rewrite from memory' }).first().click();
  const recallDrawer = page.locator('.review-recall-drawer');
  await expect(recallDrawer).toBeVisible();
  await assertZeroHorizontalOverflow(page, '320px /review .review-recall-drawer');
  const recallInputBox = await recallDrawer.locator('input').boundingBox();
  expect(recallInputBox?.height ?? 0, '.review-recall-drawer input >= 44px').toBeGreaterThanOrEqual(44);

  // 4. /speak: navigate via SPA Practice menu so vocabularyCore remains loaded for .speaking-used-vocab, check .speaking-analytics & toast clearance
  await page.locator('.mobile-navigation').getByRole('button', { name: /Practice/i }).click();
  await page.getByRole('menuitem', { name: 'Speaking' }).click();
  await waitForPageReady(page, 'mobile /speak');
  await page.getByLabel('Speaking transcript').fill('Um wetlands help mitigate flooding in modern cities.');
  await expect(page.locator('.speaking-analytics')).toBeVisible();
  await expect(page.locator('.speaking-used-vocab')).toContainText('mitigate');
  await assertZeroHorizontalOverflow(page, '320px /speak .speaking-analytics');

  await page.getByRole('button', { name: 'Save draft' }).click();
  const toast = page.locator('#toast.show, .toast.show');
  await expect(toast).toBeVisible({ timeout: 10_000 });
  const toastClearance = await page.evaluate(() => {
    const nav = document.querySelector('.mobile-navigation') as HTMLElement | null;
    const toastEl = document.querySelector('.toast.show') as HTMLElement | null;
    if (!nav || !toastEl) return null;
    return {
      toastBottom: toastEl.getBoundingClientRect().bottom,
      navTop: nav.getBoundingClientRect().top,
    };
  });
  expect(toastClearance).not.toBeNull();
  expect(toastClearance!.toastBottom, 'Toast clears mobile navigation bar').toBeLessThanOrEqual(toastClearance!.navTop + 1);

  // 5. /write: <summary> >= 44px on mobile
  await page.setViewportSize({ width: 375, height: 844 });
  await page.goto('/write');
  await waitForPageReady(page, 'mobile /write');
  await page.getByRole('tab', { name: 'Answer' }).click();
  const writeSummaryBox = await page.locator('.writing-answer-prompt > summary').boundingBox();
  expect(writeSummaryBox?.height ?? 0, 'Writing Task prompt <summary> >= 44px').toBeGreaterThanOrEqual(44);

  // 6. /settings/schedule: 7-column weekday grid wraps below 400px without overflow
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/settings/schedule');
  await waitForPageReady(page, 'mobile /settings/schedule');
  await assertZeroHorizontalOverflow(page, '320px /settings/schedule');
  const settingsGridCols = await page.locator('.settings-weekdays').evaluate(el =>
    getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length,
  );
  expect(settingsGridCols, '.settings-weekdays wraps to <= 4 columns at 320px').toBeLessThanOrEqual(4);

  // 7. /reading/audit-reading-1: Reading question nav links >= 44px (switch to Questions panel on mobile)
  await page.setViewportSize({ width: 375, height: 844 });
  await page.goto('/reading/audit-reading-1');
  await waitForPageReady(page, 'mobile /reading/audit-reading-1');
  await page.locator('.exam-mobile-tabs button[aria-controls="exam-panel-questions"]').click();
  const readingNavBox = await page.locator('.exam-workspace-reading .exam-question-nav a').first().boundingBox();
  expect(readingNavBox?.width ?? 0, 'Reading nav link width >= 44px').toBeGreaterThanOrEqual(44);
  expect(readingNavBox?.height ?? 0, 'Reading nav link height >= 44px').toBeGreaterThanOrEqual(44);

  // 8. Compact pronunciation buttons >= 44px on wordbook group words page
  await page.goto('/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/words');
  await waitForPageReady(page, 'mobile vocabulary group words');
  const compactPlayBox = await page.locator('.vocabulary-pronunciation.is-compact .vocabulary-play-button').first().boundingBox();
  expect(compactPlayBox?.width ?? 0, 'Compact pronunciation button width >= 44px').toBeGreaterThanOrEqual(44);
  expect(compactPlayBox?.height ?? 0, 'Compact pronunciation button height >= 44px').toBeGreaterThanOrEqual(44);

  // 9. Production mode .practice-self-report select (>= 44px) & <summary> >= 44px
  await page.goto('/vocabulary/study?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-01-group-01&mode=production');
  await waitForPageReady(page, 'mobile vocabulary production setup');
  const startSession = page.getByRole('button', { name: 'Start session' });
  await expect(startSession).toBeEnabled({ timeout: 30_000 });
  await startSession.click();
  const prodTextarea = page.getByRole('textbox', { name: 'Answer 1', exact: true });
  await expect(prodTextarea).toBeVisible();
  await prodTextarea.fill('Wetlands mitigate seasonal flooding effectively.');
  const selfReportSelect = page.locator('.practice-self-report .select-field');
  await expect(selfReportSelect).toBeVisible();
  const selfReportBox = await selfReportSelect.boundingBox();
  expect(selfReportBox?.height ?? 0, '.practice-self-report select >= 44px').toBeGreaterThanOrEqual(44);
  const shortcutsSummaryBox = await page.locator('details.practice-shortcuts > summary').boundingBox();
  expect(shortcutsSummaryBox?.height ?? 0, 'Vocabulary shortcuts <summary> >= 44px').toBeGreaterThanOrEqual(44);

  assertNoConsoleErrors();
});

test('M5 fresh setup 320px: StudySetup 7-column weekday grid wraps cleanly with zero overflow', async ({ page }) => {
  test.setTimeout(90_000);
  const assertNoConsoleErrors = attachConsoleErrorGuard(page);
  await installRichWorkspaceRoutes(page, { freshSetup: true });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/today');
  await waitForPageReady(page, 'fresh setup /today');
  await expect(page.locator('.study-setup-days')).toBeVisible();
  await assertZeroHorizontalOverflow(page, '320px fresh setup .study-setup-days');
  const setupGridCols = await page.locator('.study-setup-days').evaluate(el =>
    getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length,
  );
  expect(setupGridCols, '.study-setup-days wraps to <= 4 columns at 320px').toBeLessThanOrEqual(4);
  assertNoConsoleErrors();
});

test('M5 dark mode & WCAG contrast: theme toggle, Task 1 chart backing, Progress dots, .exam-notes-toggle, status dots & speaking mark-box', async ({ page }) => {
  test.setTimeout(180_000);
  const assertNoConsoleErrors = attachConsoleErrorGuard(page);
  await installRichWorkspaceRoutes(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. Toggle dark mode in Settings -> Appearance
  await page.goto('/settings/workspace');
  await waitForPageReady(page, '/settings/workspace');
  const darkButton = page.getByRole('button', { name: 'Dark' });
  await darkButton.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(darkButton).toHaveAttribute('aria-pressed', 'true');

  // 2. Writing Task 1 chart backing stays #fff in dark mode (inline + zoom dialog)
  await page.goto('/write');
  await waitForPageReady(page, 'dark /write');
  const zoomBtn = page.getByRole('button', { name: 'Zoom task chart' });
  await expect(zoomBtn).toBeEnabled({ timeout: 20_000 });
  const inlineImgBg = await zoomBtn.locator('img').evaluate(el => getComputedStyle(el).backgroundColor);
  expect(inlineImgBg, 'Task 1 inline chart img has white backing').toBe('rgb(255, 255, 255)');
  await zoomBtn.click();
  const dialogImg = page.locator('.chart-dialog-image img');
  await expect(dialogImg).toBeVisible();
  const modalImgBg = await dialogImg.evaluate(el => getComputedStyle(el).backgroundColor);
  expect(modalImgBg, 'Task 1 modal chart img has white backing').toBe('rgb(255, 255, 255)');
  await page.keyboard.press('Escape');

  // 3. Progress trend chart dots use --sheet fill in dark mode
  await page.goto('/progress?category=writing&range=30&task=all');
  await waitForPageReady(page, 'dark /progress');
  const dotFillCheck = await page.locator('.progress-chart .recharts-line-dots circle').first().evaluate(el => {
    const dotFill = getComputedStyle(el).fill;
    const sheetBg = getComputedStyle(document.documentElement).getPropertyValue('--sheet').trim();
    const probe = document.createElement('div');
    probe.style.color = sheetBg;
    document.body.appendChild(probe);
    const resolvedSheet = getComputedStyle(probe).color;
    probe.remove();
    return { dotFill, resolvedSheet };
  });
  expect(dotFillCheck.dotFill, 'Progress trend chart dot fill matches --sheet').toBe(dotFillCheck.resolvedSheet);

  // 4. .exam-notes-toggle has opacity: 1 (never 0.45)
  await page.goto('/reading/audit-reading-1');
  await waitForPageReady(page, 'dark /reading/audit-reading-1');
  const toggleOpacity = await page.locator('.exam-notes-toggle').first().evaluate(el => getComputedStyle(el).opacity);
  expect(toggleOpacity, '.exam-notes-toggle opacity is 1').toBe('1');

  // 5. .skill-speaking .mark-box white-on-teal contrast >= 4.5:1 in dark mode
  await page.goto('/speak');
  await waitForPageReady(page, 'dark /speak');
  const speakingMarkBox = await page.locator('.skill-speaking .mark-box').evaluate(el => {
    const style = getComputedStyle(el);
    return { fg: style.color, bg: style.backgroundColor };
  });
  expect(contrastRatio(speakingMarkBox.fg, speakingMarkBox.bg), '.skill-speaking .mark-box contrast >= 4.5:1').toBeGreaterThanOrEqual(4.5);

  // 6. .study-status-dot contrast >= 3.0:1 against --sheet in both dark and light modes
  for (const theme of ['dark', 'light'] as const) {
    if (theme === 'light') {
      await page.goto('/settings/workspace');
      await waitForPageReady(page, '/settings/workspace light');
      await page.getByRole('button', { name: 'Light' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    }
    await page.goto('/today');
    await waitForPageReady(page, `${theme} /today dots`);
    const dotColors = await page.evaluate(() => {
      const sheetProbe = document.createElement('div');
      sheetProbe.style.backgroundColor = 'var(--sheet)';
      document.body.appendChild(sheetProbe);
      const sheetBg = getComputedStyle(sheetProbe).backgroundColor;
      sheetProbe.remove();
      return (['pending', 'in_progress', 'completed', 'skipped'] as const).map(status => {
        const el = document.querySelector(`.study-status-dot.${status}`) as HTMLElement | null;
        if (!el) return { status, color: '' };
        const style = getComputedStyle(el);
        return {
          status,
          color: status === 'skipped' ? style.borderTopColor : style.backgroundColor,
        };
      }).map(item => ({ ...item, sheetBg }));
    });
    for (const item of dotColors) {
      expect(item.color, `${theme} .study-status-dot.${item.status} rendered`).not.toBe('');
      expect(
        contrastRatio(item.color, item.sheetBg),
        `${theme} .study-status-dot.${item.status} contrast >= 3.0:1`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  }

  assertNoConsoleErrors();
});

test('M5 modals & keyboard-only: CommandSearch, DraftRecoveryModal, VocabularyGroupPicker, and VocabularyCollectionDialog', async ({ page }) => {
  test.setTimeout(180_000);
  const assertNoConsoleErrors = attachConsoleErrorGuard(page);
  await installRichWorkspaceRoutes(page);

  // Pre-seed local draft recovery so Recovery banner + DraftRecoveryModal are available
  await page.addInitScript(userId => {
    localStorage.setItem(
      `fieldbook-drafts-v1:${userId}`,
      JSON.stringify({
        savedAt: '2026-11-17T09:30:00Z',
        revision: 'rev-audit-1',
        drafts: {
          'sample-t1-line-commute': {
            text: 'Local unsaved draft content comparing Northport and Riverton commute times over twenty years.',
            sections: {},
          },
        },
      }),
    );
  }, USER_ID);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/today');
  await waitForPageReady(page, 'modals /today');

  // 1. CommandSearch: Ctrl+K, live role="status" count, valid role="listbox", empty state outside listbox, Escape closes
  await page.keyboard.press('Control+k');
  const searchDialog = page.getByRole('dialog', { name: 'Search Fieldbook' });
  await expect(searchDialog).toBeVisible();
  await expect.poll(() => searchDialog.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
  const combobox = page.getByRole('combobox', { name: 'Search Fieldbook' });
  await expect(combobox).toBeFocused();
  const listbox = searchDialog.locator('[role="listbox"]');
  await expect(listbox).toBeVisible();
  await expect(listbox.locator('.empty')).toHaveCount(0);

  const liveStatus = searchDialog.locator('p[role="status"]');
  await combobox.fill('Progress');
  await expect(liveStatus).toContainText(/\d+ results?/, { timeout: 10_000 });
  await assertNoSeriousAxeViolations(page, 'CommandSearch results');

  await combobox.fill('zzzz-nonexistent-query-token');
  await expect(liveStatus).toHaveText('No matching results.');
  await expect(searchDialog.locator('[role="listbox"]')).toHaveCount(0);
  await expect(searchDialog.locator('.command-results .empty')).toHaveText('No matching results.');
  await assertNoSeriousAxeViolations(page, 'CommandSearch empty');

  await page.keyboard.press('Escape');
  await expect(searchDialog).toHaveCount(0);

  // 2. DraftRecoveryModal: keyboard Tab/Escape, zero overflow at 320px, Axe WCAG 2.1 AA
  await page.setViewportSize({ width: 320, height: 844 });
  await page.getByRole('button', { name: 'Review drafts' }).click();
  const draftDialog = page.getByRole('dialog', { name: 'Review unsaved drafts' });
  await expect(draftDialog).toBeVisible();
  await expect.poll(() => draftDialog.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
  await assertZeroHorizontalOverflow(page, '320px DraftRecoveryModal');
  await assertNoSeriousAxeViolations(page, '320px DraftRecoveryModal');
  await page.keyboard.press('Tab');
  await expect(page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).resolves.toBe(true);
  await page.keyboard.press('Escape');
  await expect(draftDialog).toHaveCount(0);

  // 3. VocabularyGroupPicker: open <dialog>, keyboard Tab/Escape, Axe WCAG 2.1 AA
  await page.setViewportSize({ width: 375, height: 844 });
  await page.goto('/vocabulary/study?bookId=ielts-vocabulary');
  await waitForPageReady(page, 'VocabularyGroupPicker setup');
  await page.getByRole('button', { name: 'Choose a group' }).click();
  const pickerDialog = page.locator('dialog.vocabulary-group-picker');
  await expect(pickerDialog).toBeVisible();
  await assertNoSeriousAxeViolations(page, '375px VocabularyGroupPicker');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await expect(pickerDialog).toHaveCount(0);

  // 4. VocabularyCollectionDialog: uses <SelectField> for Type and Source skill, passes Axe & keyboard Tab/Escape
  await page.goto('/vocabulary/words');
  await waitForPageReady(page, '/vocabulary/words');
  await page.getByRole('button', { name: 'Add vocabulary' }).click();
  const collectDialog = page.getByRole('dialog', { name: 'Add vocabulary' });
  await expect(collectDialog).toBeVisible();
  await expect.poll(() => collectDialog.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
  await collectDialog.getByRole('button', { name: 'Add a personal meaning' }).click();
  await collectDialog.locator('details > summary').filter({ hasText: 'More information' }).click();
  const typeSelect = collectDialog.locator('.select-field[aria-label="Type"]');
  const skillSelect = collectDialog.locator('.select-field[aria-label="Source skill"]');
  await expect(typeSelect).toBeVisible();
  await expect(skillSelect).toBeVisible();
  await assertNoSeriousAxeViolations(page, '375px VocabularyCollectionDialog');
  await page.keyboard.press('Escape');
  await expect(collectDialog).toHaveCount(0);

  assertNoConsoleErrors();
});
