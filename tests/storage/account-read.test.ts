import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { connectionFetch } from '../../src/lib/connectionFetch';
import { accountRead } from '../../src/storage/accountRead';
import { accountSignal, beginAccountLoad, resetAccountIdentity, setAccountIdentity } from '../../src/storage/accountIdentity';

beforeEach(() => {
  beginAccountLoad();
  setAccountIdentity('account-a');
});
afterEach(() => {
  resetAccountIdentity();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test.each(['switch', 'reload', 'deadline'])('Supabase receives an abort on %s and a retry uses a fresh signal', async action => {
  vi.useFakeTimers();
  const stalled = vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
    const signal = init!.signal!;
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  vi.stubGlobal('fetch', stalled);
  const client = createClient('https://example.test', 'synthetic-public-key', {
    auth: { storageKey: crypto.randomUUID(), persistSession: false, autoRefreshToken: false },
    global: { fetch: connectionFetch },
  });
  const read = () => accountRead(signal => client.from('plans').select('id').abortSignal(signal));
  const pending = read();
  const rejected = expect(pending).rejects.toThrow(action === 'deadline' ? 'Loading took too long' : 'Account load superseded');
  await vi.advanceTimersByTimeAsync(1);
  expect(stalled).toHaveBeenCalledOnce();
  const transport = stalled.mock.calls[0][1]!.signal!;
  expect(transport.aborted).toBe(false);
  if (action === 'switch') setAccountIdentity('account-b');
  else if (action === 'reload') beginAccountLoad();
  else await vi.advanceTimersByTimeAsync(15_000);
  await rejected;
  expect(transport.aborted).toBe(true);
  expect(transport.reason.name).toBe('AbortError');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(stalled).toHaveBeenCalledOnce();
  stalled.mockResolvedValueOnce(new Response('[{"id":"new"}]', { headers: { 'Content-Type': 'application/json' } }));
  await expect(read()).resolves.toMatchObject({ data: [{ id: 'new' }], error: null });
  expect(stalled.mock.calls[1][1]!.signal!.aborted).toBe(false);
});

test('a captured account scope prevents fetching a later page after switching away and back', async () => {
  const initial = accountSignal();
  setAccountIdentity('account-a');
  expect(accountSignal()).toBe(initial);
  setAccountIdentity('account-b');
  setAccountIdentity('account-a');
  const nextPage = vi.fn(() => Promise.resolve([]));
  await expect(accountRead(nextPage, initial)).rejects.toThrow('Account load superseded');
  expect(nextPage).not.toHaveBeenCalled();
});
