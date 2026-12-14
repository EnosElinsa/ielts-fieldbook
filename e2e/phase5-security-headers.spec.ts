import type { Page, Response } from '@playwright/test';
import { expect, test } from './fixture';

type CspViolationEntry = {
  violatedDirective: string;
  effectiveDirective: string;
  blockedURI: string;
};

function attachSecurityObservers(page: Page) {
  const pageErrors: string[] = [];
  const cspReports: string[] = [];

  page.on('pageerror', error => {
    pageErrors.push(error.message);
  });

  page.on('request', req => {
    if (new URL(req.url()).pathname === '/api/diagnostics' && req.method() === 'POST') {
      const body = req.postData() || '';
      if (/csp-report|csp-violation|violated-directive|effective-directive|effectiveDirective|violatedDirective/i.test(body)) {
        cspReports.push(body);
      }
    }
  });

  return {
    async init() {
      await page.addInitScript(() => {
        const win = window as unknown as { __phase5CspViolations?: CspViolationEntry[] };
        win.__phase5CspViolations = [];
        document.addEventListener('securitypolicyviolation', event => {
          win.__phase5CspViolations?.push({
            violatedDirective: event.violatedDirective,
            effectiveDirective: event.effectiveDirective,
            blockedURI: event.blockedURI,
          });
        });
      });
    },
    async assertClean(contextLabel: string) {
      const violations = await page.evaluate(
        () => (window as unknown as { __phase5CspViolations?: CspViolationEntry[] }).__phase5CspViolations || [],
      );
      expect(violations, `${contextLabel}: unexpected securitypolicyviolation events`).toEqual([]);
      expect(cspReports, `${contextLabel}: unexpected /api/diagnostics CSP reports`).toEqual([]);
      expect(pageErrors, `${contextLabel}: unexpected pageerror events`).toEqual([]);
    },
  };
}

function assertSecurityHeaders(response: Response | null, routeLabel: string) {
  expect(response, `${routeLabel}: expected document response`).not.toBeNull();
  const headers = response!.headers();
  expect(headers['content-security-policy-report-only'], `${routeLabel}: Report-Only CSP must be removed`).toBeUndefined();

  const csp = headers['content-security-policy'] || '';
  expect(csp, `${routeLabel}: enforced Content-Security-Policy must be present`).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("base-uri 'none'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("form-action 'self'");

  const scriptSrc = csp
    .split(';')
    .map(part => part.trim())
    .find(part => part.toLowerCase().startsWith('script-src'));
  expect(scriptSrc, `${routeLabel}: script-src must exist`).toBeDefined();
  expect(scriptSrc).not.toContain("'unsafe-inline'");
  expect(scriptSrc).not.toContain("'unsafe-eval'");

  const hsts = headers['strict-transport-security'] || '';
  const maxAge = /\bmax-age=(\d+)\b/i.exec(hsts);
  expect(maxAge, `${routeLabel}: Strict-Transport-Security max-age must exist`).not.toBeNull();
  expect(Number(maxAge![1])).toBeGreaterThanOrEqual(2_592_000);
  expect(hsts).not.toMatch(/\bincludeSubDomains\b/i);
}

test('unauthenticated login screen serves enforced CSP + HSTS with zero violations or errors', async ({ page }) => {
  const observer = attachSecurityObservers(page);
  await observer.init();
  await page.addInitScript(() => {
    localStorage.removeItem('sb-fieldbook-audit-auth-token');
  });
  await page.route('**/auth/v1/user', route => route.fulfill({ status: 401, json: { message: 'Unauthorized' } }));

  const response = await page.goto('/');
  assertSecurityHeaders(response, 'login /');
  await expect(page.locator('.auth-card')).toBeVisible({ timeout: 20_000 });
  await observer.assertClean('login');
});

test('lazy workspace routes, dictionary fetch, and speaking recording UI run cleanly under enforced CSP + HSTS', async ({ page }) => {
  test.setTimeout(90_000);
  const observer = attachSecurityObservers(page);
  await observer.init();

  // Synthetic silent WAV MediaRecorder so speaking recording + blob: playback exercise media-src cleanly
  await page.addInitScript(() => {
    function buildSilentWavBlob(): Blob {
      const sampleRate = 8000;
      const samples = 800;
      const dataBytes = samples * 2;
      const buffer = new ArrayBuffer(44 + dataBytes);
      const view = new DataView(buffer);
      const writeAscii = (offset: number, text: string) => {
        for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
      };
      writeAscii(0, 'RIFF');
      view.setUint32(4, 36 + dataBytes, true);
      writeAscii(8, 'WAVE');
      writeAscii(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeAscii(36, 'data');
      view.setUint32(40, dataBytes, true);
      return new Blob([buffer], { type: 'audio/wav' });
    }

    const fakeStream = {
      getTracks: () => [{ stop() {} }],
      getAudioTracks: () => [{ stop() {} }],
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => fakeStream },
    });

    class SyntheticMediaRecorder {
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'audio/wav';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;

      start() {
        this.state = 'recording';
      }

      stop() {
        if (this.state === 'inactive') return;
        this.state = 'inactive';
        const blob = buildSilentWavBlob();
        this.ondataavailable?.({ data: blob });
        queueMicrotask(() => this.onstop?.());
      }
    }
    Object.defineProperty(window, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: SyntheticMediaRecorder,
    });
  });

  const vocabResourcesFetched: { url: string; status: number }[] = [];
  page.on('response', res => {
    const pathname = new URL(res.url()).pathname;
    if (pathname.startsWith('/vocabulary-resources/')) {
      vocabResourcesFetched.push({ url: pathname, status: res.status() });
    }
  });

  for (const route of ['/today', '/progress', '/vocabulary', '/speak']) {
    const response = await page.goto(route);
    assertSecurityHeaders(response, route);
    await expect(page.locator('.view.active').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  }

  // Exercise dictionary / vocabulary resource pack fetch under CSP
  const learnResponse = await page.goto('/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/learn');
  assertSecurityHeaders(learnResponse, '/vocabulary/wordbooks/.../learn');
  await expect(page.locator('.view.active').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  expect(vocabResourcesFetched.length).toBeGreaterThan(0);
  expect(vocabResourcesFetched.every(item => item.status === 200)).toBe(true);

  // Exercise speaking recording UI and blob: media playback under CSP
  const speakResponse = await page.goto('/speak');
  assertSecurityHeaders(speakResponse, '/speak');
  const recordButton = page.getByRole('button', { name: 'Record', exact: true });
  await expect(recordButton).toBeVisible({ timeout: 30_000 });
  await recordButton.click();

  const stopButton = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stopButton).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.rec-label')).toHaveText('Recording');
  await stopButton.click();

  await expect(page.locator('.rec-label')).toHaveText('Recording ready', { timeout: 10_000 });
  await expect(page.locator('.recording-player audio')).toHaveAttribute('src', /^blob:/);

  await observer.assertClean('authenticated routes + dictionary + speaking recording');
});
