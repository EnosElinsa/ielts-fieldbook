import type { Page } from '@playwright/test';
import { expect, test } from './fixture';

const owner = '00000000-0000-4000-8000-000000000099';
const email = 'audit@example.test';
const requestId = '00000000-0000-4000-8000-000000000042';
const pending = { state: 'pending', requestId, remaining: 2 };
const deleted = { state: 'deleted', remaining: 0 };
const headers = { 'access-control-allow-origin': '*' };

async function interceptDeletion(page: Page, failure: 'confirmation' | 'worker' = 'worker') {
  const server = {
    status: { state: 'active' } as { state: string; requestId?: string; remaining?: number },
    confirmations: [] as unknown[],
    attempts: [] as unknown[],
    checks: [] as unknown[],
    workspaceLoads: 0,
    forbidden: [] as string[],
    logoutScopes: [] as (string | null)[],
  };
  await page.route('https://fieldbook-audit.supabase.co/**', route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === '/rest/v1/rpc/account_deletion_status') {
      server.checks.push(request.postDataJSON());
      return route.fulfill({ headers, json: server.status });
    }
    if (pathname === '/rest/v1/rpc/request_account_deletion') {
      server.confirmations.push(request.postDataJSON());
      server.status = pending;
      if (failure === 'confirmation') return route.fulfill({ headers, status: 502, json: { message: 'Lost response' } });
      return route.fulfill({ headers, json: pending });
    }
    if (pathname === '/functions/v1/process-account-deletion') {
      server.attempts.push(request.postDataJSON());
      if (failure === 'worker' && server.attempts.length === 1) {
        return route.fulfill({ headers, status: 503, json: { error: 'Temporarily unavailable' } });
      }
      server.status = deleted;
      return route.fulfill({ headers, json: deleted });
    }
    if (pathname === '/rest/v1/rpc/load_planning_workspace') server.workspaceLoads++;
    if (pathname === '/auth/v1/logout') server.logoutScopes.push(searchParams.get('scope'));
    if (pathname.startsWith('/storage/v1/') || pathname === '/rest/v1/rpc/delete_own_account') {
      server.forbidden.push(pathname);
    }
    return route.fallback();
  });
  return server;
}

test('deletion requires the account email and retries the existing job after a worker interruption', async ({ page }) => {
  const server = await interceptDeletion(page);
  await page.goto('/settings/account');
  const form = page.getByRole('form', { name: 'Delete account' });
  const input = form.getByRole('textbox', { name: 'Type your email' });
  const submit = form.getByRole('button', { name: 'Delete account' });
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAccessibleDescription(/cannot undo/i);
  await input.fill('other@example.test');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toHaveAccessibleDescription('Type the email shown above.');
  await expect(submit).toBeDisabled();
  await input.fill(email);
  await expect(submit).toBeEnabled();
  expect(server.confirmations).toEqual([]);
  const checksBeforeSubmit = server.checks.length;
  expect(checksBeforeSubmit).toBeGreaterThan(0);

  await submit.click();
  await expect(page.getByRole('heading', { name: 'Deleting your account' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Recordings left to remove: 2');
  await expect(page.getByRole('alert')).toContainText('server will retry');
  await expect(form).toHaveCount(0);
  expect(server.checks.length).toBeGreaterThan(checksBeforeSubmit);
  for (const check of server.checks) expect(check).toEqual({ p_owner: owner });
  expect(server.attempts).toEqual([{ owner, requestId }]);
  await page.getByRole('button', { name: 'Retry now' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  expect(server.confirmations).toEqual([{ p_owner: owner, p_email: email }]);
  expect(server.attempts).toEqual([{ owner, requestId }, { owner, requestId }]);
  expect(server.forbidden).toEqual([]);
  expect(server.logoutScopes).toEqual(['local']);
  expect(await page.evaluate(() => localStorage.getItem('sb-fieldbook-audit-auth-token'))).toBeNull();
});

test('a lost confirmation response is resolved from server status without submitting twice', async ({ page }) => {
  const server = await interceptDeletion(page, 'confirmation');
  await page.goto('/settings/account');
  await page.getByRole('textbox', { name: 'Type your email' }).fill(email);
  const checksBeforeSubmit = server.checks.length;
  await page.getByRole('button', { name: 'Delete account' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  expect(server.checks.length).toBeGreaterThan(checksBeforeSubmit);
  expect(server.confirmations).toEqual([{ p_owner: owner, p_email: email }]);
  expect(server.attempts).toEqual([{ owner, requestId }]);
  expect(server.forbidden).toEqual([]);
});

test('a pending deletion resumes on reload without opening planning or clearing other drafts', async ({ page }) => {
  const server = await interceptDeletion(page);
  server.status = { state: 'unknown' };
  await page.setViewportSize({ width: 390, height: 844 });
  const keys = [`fieldbook-drafts-v1:${owner}`, 'fieldbook-drafts-v1:other-account'];
  await page.addInitScript(keys => {
    for (const key of keys) localStorage.setItem(key, 'synthetic draft');
  }, keys);
  await page.goto('/planning');
  await expect(page.getByRole('alert')).toContainText('Could not check your account');
  expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), keys)).toEqual(['synthetic draft', 'synthetic draft']);
  expect(server.attempts).toEqual([]);
  server.status = pending;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Deleting your account' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry now' })).toBeEnabled();
  expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), keys)).toEqual([null, 'synthetic draft']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  const checksBeforeReload = server.checks.length;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  expect(server.checks.length).toBeGreaterThan(checksBeforeReload);
  expect(server.attempts).toEqual([{ owner, requestId }, { owner, requestId }]);
  expect(server.confirmations).toEqual([]);
  expect(server.workspaceLoads).toBe(0);
  expect(server.forbidden).toEqual([]);
});
