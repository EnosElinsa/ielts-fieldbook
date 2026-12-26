import { afterEach, expect, test, vi } from 'vitest';
import { handleAccountDeletion } from '../../supabase/functions/process-account-deletion/worker';

const env = {
  SUPABASE_URL: 'https://synthetic.example.test/',
  SUPABASE_ANON_KEY: 'synthetic-public',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service',
  ACCOUNT_DELETION_WORKER_SECRET: 'synthetic-worker',
};
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const target = { owner, requestId: '00000000-0000-4000-8000-000000000003' };
const leaseId = '00000000-0000-4000-8000-000000000004';
const paths = [owner + '/attempt-1', owner + '/nested/voice.webm'];
const job = { ...target, leaseId, paths };
const complete = { state: 'deleted', remaining: 0 };
const pending = { state: 'pending', remaining: 5 };
const authorization = 'Bearer synthetic-user';
const cronHeaders = { 'x-deletion-worker': env.ACCOUNT_DELETION_WORKER_SECRET };
const endpoint = env.SUPABASE_URL + 'functions/v1/process-account-deletion';

function input(data: object = target, headers: Record<string, string> = { authorization }) {
  return new Request(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
  });
}

function fixture(...responses: unknown[]) {
  const fetcher = vi.fn<typeof fetch>();
  for (const value of responses) {
    fetcher.mockResolvedValueOnce(value instanceof Response ? value : Response.json(value));
  }
  const send = (request = input()) => handleAccountDeletion(request, env, fetcher);
  const calls = () => fetcher.mock.calls.map(([url, init]) => ({
    url: String(url), method: init?.method,
    key: new Headers(init?.headers).get('apikey'),
    authorization: new Headers(init?.headers).get('authorization'),
    body: init?.body && JSON.parse(String(init.body)),
  }));
  return { fetcher, send, calls };
}

afterEach(() => vi.useRealTimers());

test('a signed-in owner advances only one leased batch and gets the database count', async () => {
  const { send, calls } = fixture({ id: owner }, job, [], { ...pending, privateField: owner });
  const response = await send();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual(pending);
  const service = { key: env.SUPABASE_SERVICE_ROLE_KEY, authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY };
  expect(calls()).toEqual([
    { url: env.SUPABASE_URL + 'auth/v1/user', method: 'GET', key: env.SUPABASE_ANON_KEY, authorization },
    { url: env.SUPABASE_URL + 'rest/v1/rpc/claim_account_deletion', method: 'POST', ...service,
      body: { p_owner: owner, p_request_id: target.requestId } },
    { url: env.SUPABASE_URL + 'storage/v1/object/recordings', method: 'DELETE', ...service,
      body: { prefixes: paths } },
    { url: env.SUPABASE_URL + 'rest/v1/rpc/settle_account_deletion', method: 'POST', ...service,
      body: { p_owner: owner, p_request_id: target.requestId, p_lease_id: leaseId, p_succeeded: true } },
  ]);
});

test.each([null, new Response(''), new Response(null, { status: 204 })])('a busy job (%#) is distinct from a job ready for finalization with no remaining recordings', async empty => {
  const { send, calls } = fixture({ id: owner }, empty, { id: owner }, { ...job, paths: [] }, complete);
  expect(await (await send()).json()).toEqual({ state: 'busy' });
  expect(calls()).toHaveLength(2);
  expect(await (await send()).json()).toEqual(complete);
  expect(calls().map(call => call.method)).toEqual(['GET', 'POST', 'GET', 'POST', 'POST']);
});

test('only recognized browser invocations are accepted before contacting Supabase', async () => {
  const { send, fetcher } = fixture();
  const options = await send(new Request(endpoint, { method: 'OPTIONS' }));
  expect(options.status).toBe(204);
  expect(options.headers.get('Access-Control-Allow-Headers')).toContain('authorization');
  expect((await send(new Request(endpoint))).status).toBe(405);
  expect((await send(input(target, { 'Content-Type': 'text/plain' }))).status).toBe(415);
  expect((await send(input({ ...target, paths }))).status).toBe(400);
  expect((await send(input({ ...target, requestId: 'unknown' }))).status).toBe(400);
  expect((await send(input({ owner: 'a'.repeat(1025) }))).status).toBe(413);
  expect((await send(input(target, {}))).status).toBe(401);
  expect((await send(input({ sweep: true }))).status).toBe(403);
  expect((await send(input({ sweep: true, ...target }, cronHeaders))).status).toBe(400);
  expect((await handleAccountDeletion(input({ sweep: true }, cronHeaders),
    { ...env, ACCOUNT_DELETION_WORKER_SECRET: '' }, fetcher)).status).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
});

test('an expired session or account switch prevents any service request', async () => {
  const { send, calls } = fixture(new Response('private details', { status: 401 }), { id: other });
  expect((await send()).status).toBe(401);
  expect((await send()).status).toBe(403);
  expect(calls().map(call => call.method)).toEqual(['GET', 'GET']);
});

test.each([{ owner: other }, { requestId: other }, { leaseId: 'invalid' }])(
  'a mismatched claim cannot cause deletion or settlement for %j', async mismatch => {
    const { send, calls } = fixture({ id: owner }, { ...job, ...mismatch });
    expect((await send()).status).toBe(503);
    expect(calls()).toHaveLength(2);
  },
);

test.each([
  { paths: [paths[0], other + '/clip'] },
  { paths: [owner + '/'] },
  { paths: [owner + '/../clip'] },
  { paths: Array.from({ length: 101 }, (_, i) => owner + '/' + i) },
  { paths: null },
])('the whole malformed batch is refused before deletion, case $#', async invalid => {
  const { send, calls } = fixture({ id: owner }, { ...job, ...invalid }, pending);
  expect((await send()).status).toBe(503);
  expect(calls().map(call => call.method)).toEqual(['GET', 'POST', 'POST']);
  expect(calls()[2].body.p_succeeded).toBe(false);
});

test('on a partial storage failure the retry uses only the new claim and lease', async () => {
  const retry = { ...job, paths: paths.slice(1), leaseId: '00000000-0000-4000-8000-000000000005' };
  const { send, calls } = fixture(
    { id: owner }, job, new Response('private details', { status: 503 }), pending,
    { id: owner }, retry, [], complete,
  );
  const first = await send();
  expect(first.status).toBe(503);
  expect(await first.json()).toEqual({ error: 'retry' });
  expect(calls()[3].body).toMatchObject({ p_lease_id: leaseId, p_succeeded: false });
  expect(await (await send()).json()).toEqual(complete);
  expect(calls()[6].body.prefixes).toEqual(retry.paths);
  expect(calls()[7].body).toMatchObject({ p_lease_id: retry.leaseId, p_succeeded: true });
});

test('a timed-out storage call is aborted and only settled as failed', async () => {
  vi.useFakeTimers();
  const { send, fetcher, calls } = fixture({ id: owner }, job);
  fetcher.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
  })).mockResolvedValueOnce(Response.json(pending));
  const done = send();
  await vi.advanceTimersByTimeAsync(10_000);
  expect((await done).status).toBe(503);
  expect(fetcher.mock.calls[2][1]?.signal?.aborted).toBe(true);
  expect(calls()[3].body.p_succeeded).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

test('a lost settlement acknowledgement never triggers a second settlement', async () => {
  const { send, fetcher, calls } = fixture({ id: owner }, job, []);
  fetcher.mockRejectedValueOnce(new Error('response lost after commit'));
  const response = await send();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'retry' });
  expect(calls()).toHaveLength(4);
  expect(calls()[3].body.p_succeeded).toBe(true);
});

test('a scheduled sweep stops at three leases or as soon as the queue is empty', async () => {
  const batch = [{ ...job, paths: [] }, complete];
  const { send, calls } = fixture(...batch, ...batch, ...batch, null);
  expect(await (await send(input({ sweep: true }, cronHeaders))).json()).toEqual({ processed: 3 });
  expect(calls()).toHaveLength(6);
  expect(await (await send(input({ sweep: true }, cronHeaders))).json()).toEqual({ processed: 0 });
  expect(calls()).toHaveLength(7);
  for (const call of calls().filter(c => c.url.endsWith('/claim_account_deletion'))) {
    expect(call.body).toEqual({ p_owner: null, p_request_id: null });
  }
});
