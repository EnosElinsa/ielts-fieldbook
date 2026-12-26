import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixture';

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

const INTENSIVE_SESSIONS = [
  {
    id: 'audit-intensive-due-1',
    sectionId: 'audit-listening-1',
    sentenceId: 's1',
    completedAt: '2026-11-15T10:00:00Z',
    nextReviewAt: '2026-11-16T10:00:00Z',
    dictationResult: 'wrong',
    errorReasons: ['Weak forms'],
  },
];

async function installSyntheticExamRoutes(page: Page) {
  const tables: Record<string, Record<string, unknown>[]> = {
    exam_papers: [EXAM_PAPER],
    exam_sections: EXAM_SECTIONS,
    exam_passages: [EXAM_PASSAGE],
    exam_questions: EXAM_QUESTIONS,
    exam_attempts: EXAM_ATTEMPTS,
    intensive_sessions: INTENSIVE_SESSIONS,
    exam_assets: [],
  };
  await page.route('**/rest/v1/*', async route => {
    const url = new URL(route.request().url());
    const tableName = url.pathname.split('/').at(-1) || '';
    if (!(tableName in tables)) {
      await route.fallback();
      return;
    }
    const rows = tables[tableName].filter(row => {
      const ids = url.searchParams.get('id');
      return !ids?.startsWith('in.(') || ids.slice(4, -1).split(',').includes(String(row.id));
    });
    await route.fulfill({
      json: rows.map(payload => ({ id: payload.id, payload })),
      headers: { 'access-control-allow-origin': '*' },
    });
  });
}

async function assertNoSeriousAxeViolations(page: Page, contextLabel: string) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const severe = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  expect(
    severe,
    `${contextLabel}: ${JSON.stringify(severe.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })))}`,
  ).toEqual([]);
}

async function assertZeroHorizontalOverflow(page: Page, contextLabel: string) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(fits, `${contextLabel} must have zero horizontal overflow`).toBe(true);
}

test('pre-paint theme script eliminates dark-mode FOUC, emits zero CSP violations, and suppresses transitions under reduced motion', async ({ page }) => {
  const cspReports: string[] = [];
  page.on('request', req => {
    if (new URL(req.url()).pathname === '/api/diagnostics' && req.method() === 'POST') {
      const body = req.postData() || '';
      if (/csp-report|violated-directive|csp\.violation/i.test(body)) cspReports.push(body);
    }
  });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('fieldbook-theme-v1', 'dark');
    const win = window as unknown as {
      __prePaintTheme?: { theme: string | undefined; colorScheme: string; rootChildren: number };
    };
    const capture = () => {
      const rootEl = document.documentElement;
      if (!win.__prePaintTheme && rootEl?.dataset?.theme) {
        win.__prePaintTheme = {
          theme: rootEl.dataset.theme,
          colorScheme: rootEl.style.colorScheme,
          rootChildren: document.getElementById('root')?.childElementCount ?? 0,
        };
      }
    };
    capture();
    new MutationObserver(capture).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/today');
  await expect(page.locator('.view.active').first()).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30000 });

  const prePaint = await page.evaluate(
    () => (window as unknown as { __prePaintTheme?: { theme?: string; colorScheme: string; rootChildren: number } }).__prePaintTheme,
  );
  expect(prePaint).toEqual({ theme: 'dark', colorScheme: 'dark', rootChildren: 0 });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  const motionCheck = await page.evaluate(() => {
    const selectors = ['.shell', '.toast', '.rail-foot', '.btn', '.fill'];
    return selectors.map(selector => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        selector,
        transitionDuration: style.transitionDuration,
        animationName: style.animationName,
      };
    }).filter((entry): entry is { selector: string; transitionDuration: string; animationName: string } => entry !== null);
  });
  expect(motionCheck.length).toBeGreaterThan(0);
  for (const item of motionCheck) {
    expect(item.transitionDuration, `${item.selector} transitionDuration`).toBe('0s');
    expect(item.animationName, `${item.selector} animationName`).toBe('none');
  }

  const htmlResponse = await page.request.get('/today');
  const htmlText = await htmlResponse.text();
  const inlineScripts = [...htmlText.matchAll(/<script(?![^>]*\bsrc\b)[^>]*>([\s\S]*?)<\/script>/gi)].map(
    match => match[1],
  );
  expect(inlineScripts.length).toBeLessThanOrEqual(2);
  if (inlineScripts.length === 2) {
    expect(inlineScripts.some(body => body.includes('/@react-refresh'))).toBe(true);
    expect(inlineScripts.some(body => body.includes('fieldbook-theme-v1'))).toBe(true);
  }
  const htmlLines = htmlText.split(/\r?\n/);
  const viteRefreshLine = htmlLines.findIndex(line => line.includes('/@react-refresh')) + 1;
  let excludedUnnumberedViteReport = false;
  const nonViteReports = cspReports.filter(raw => {
    try {
      const parsed = JSON.parse(raw) as {
        'csp-report'?: {
          'blocked-uri'?: string;
          'effective-directive'?: string;
          'violated-directive'?: string;
          'line-number'?: number;
        };
      };
      const report = parsed['csp-report'];
      const directive = report?.['effective-directive'] || report?.['violated-directive'] || '';
      const isInlineScriptViolation =
        viteRefreshLine > 0 &&
        report?.['blocked-uri'] === 'inline' &&
        directive.startsWith('script-src');
      if (!isInlineScriptViolation) return true;
      if (typeof report?.['line-number'] === 'number') {
        return report['line-number'] !== viteRefreshLine;
      }
      if (!excludedUnnumberedViteReport) {
        excludedUnnumberedViteReport = true;
        return false;
      }
      return true;
    } catch {
      return true;
    }
  });
  expect(nonViteReports).toEqual([]);
});

test('unauthenticated Login screen meets WCAG AA contrast and responsive layout in light and dark modes', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('sb-fieldbook-audit-auth-token');
  });
  await page.route('**/auth/v1/user', route => route.fulfill({ status: 401, json: { message: 'Unauthorized' } }));

  for (const theme of ['light', 'dark'] as const) {
    await page.addInitScript(value => localStorage.setItem('fieldbook-theme-v1', value), theme);
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      await page.goto('/');
      await expect(page.locator('.auth-card')).toBeVisible({ timeout: 20000 });
      await expect.poll(() => page.evaluate(() => document.fonts.status), { timeout: 10000 }).toBe('loaded');
      await assertZeroHorizontalOverflow(page, `login ${theme} ${width}px`);
      await assertNoSeriousAxeViolations(page, `login ${theme} ${width}px`);
    }
  }
});

test('pending deletion exposes status, retry and sign-out on a narrow screen', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 840 });
  await page.route('**/rest/v1/rpc/account_deletion_status', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: { state: 'pending', requestId: '00000000-0000-4000-8000-000000000042', remaining: 2 },
  }));
  await page.route('**/functions/v1/process-account-deletion', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' }, status: 503, json: { error: 'retry' },
  }));
  await page.goto('/settings/account');
  await expect(page.getByRole('button', { name: 'Retry now' })).toBeEnabled();
  await expect(page.getByRole('status')).toHaveText('Recordings left to remove: 2');
  await expect(page.getByRole('region', { name: 'Deleting your account' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Retry now' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded');
  await assertZeroHorizontalOverflow(page, 'pending deletion');
  // Firefox 159 can crash when axe traverses the live page during recovery.
  // Audit the rendered document with its styles and no running app scripts.
  if (browserName === 'firefox') {
    const html = await page.evaluate(() => {
      const root = document.documentElement.cloneNode(true) as HTMLElement;
      root.querySelectorAll('script, link[rel="modulepreload"]').forEach(node => node.remove());
      return '<!doctype html>' + root.outerHTML;
    });
    await page.route(page.url(), route => route.fulfill({ contentType: 'text/html', body: html }));
    await page.reload();
    await expect(page.getByRole('button', { name: 'Retry now' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded');
  }
  await assertNoSeriousAxeViolations(page, 'pending deletion');
});

const ROUTE_MATRIX = [
  '/today',
  '/planning',
  '/write',
  '/speak',
  '/reading',
  '/reading/review',
  '/listening/review',
  '/vocabulary',
  '/vocabulary/study',
  '/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/learn',
  '/progress',
  '/settings/account',
];

for (const theme of ['light', 'dark'] as const) {
  for (const width of [320, 375, 768, 1440] as const) {
    test(`${theme} ${width}px routes pass WCAG 2.1 AA, zero overflow, and mobile speaking word count`, async ({ page }) => {
      test.setTimeout(180_000);
      await installSyntheticExamRoutes(page);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addInitScript(value => localStorage.setItem('fieldbook-theme-v1', value), theme);
      await page.setViewportSize({ width, height: 900 });

      for (const route of ROUTE_MATRIX) {
        await page.goto(route);
        await expect(page.locator('.view.active').first()).toBeVisible({ timeout: 30000 });
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30000 });
        await expect.poll(() => page.evaluate(() => document.fonts.status), { timeout: 10000, message: `${route} fonts` }).toBe('loaded');
        await assertZeroHorizontalOverflow(page, `${theme} ${width}px ${route}`);
        await assertNoSeriousAxeViolations(page, `${theme} ${width}px ${route}`);

        if (route === '/speak' && (width === 320 || width === 375)) {
          const wordCount = page.locator('.speaking-workspace .editor-bar > .count');
          await expect(wordCount).toBeVisible();
          expect(await wordCount.evaluate(el => getComputedStyle(el).display)).not.toBe('none');
        }
      }
    });
  }
}

test('keyboard-only interactions work across Writing focus trap, Vocabulary shortcuts summary, and Exam notes textarea', async ({ page }) => {
  test.setTimeout(90_000);
  await installSyntheticExamRoutes(page);
  await page.setViewportSize({ width: 1280, height: 900 });

  // 1. Writing focus mode Tab trap + Escape restores toggle focus
  await page.goto('/write');
  const enterFocus = page.getByRole('button', { name: 'Enter focus mode' });
  await expect(enterFocus).toBeVisible({ timeout: 30000 });
  await enterFocus.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.focus-workspace')).toBeVisible();

  for (let step = 0; step < 12; step += 1) {
    await page.keyboard.press('Tab');
    const insideFocus = await page.evaluate(() => Boolean(document.activeElement?.closest('.focus-workspace')));
    expect(insideFocus, `Tab step ${step + 1} must remain inside .focus-workspace`).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.focus-workspace')).toHaveCount(0);
  await expect(enterFocus).toBeFocused();

  // 2. Vocabulary <summary>Keyboard shortcuts</summary> toggles via Space and Enter
  await page.goto('/vocabulary/study?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-01-group-01&mode=definition');
  const startButton = page.getByRole('button', { name: 'Start session' });
  await expect(startButton).toBeEnabled({ timeout: 30000 });
  await startButton.click();

  const shortcutsDetails = page.locator('details.practice-shortcuts');
  const summary = shortcutsDetails.locator('summary');
  await expect(summary).toBeVisible({ timeout: 15000 });
  await summary.focus();
  await page.keyboard.press('Space');
  await expect(shortcutsDetails).toHaveAttribute('open', '');
  await page.keyboard.press('Enter');
  await expect(shortcutsDetails).not.toHaveAttribute('open', '');

  // 3. Exam notes <textarea> ignores Ctrl/Cmd+Enter submission
  await page.goto('/reading/audit-reading-1');
  const notesToggle = page.getByRole('button', { name: 'Evidence & paraphrase for question 1' });
  await expect(notesToggle).toBeVisible({ timeout: 30000 });
  await notesToggle.click();
  const evidenceTextarea = page.getByLabel(/Evidence for question 1/i);
  await evidenceTextarea.focus();
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('dialog', { name: 'Submit with unanswered questions?' })).toHaveCount(0);
});
