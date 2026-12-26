export type WorkerEnv = {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ACCOUNT_DELETION_WORKER_SECRET?: string;
};

type Target = { owner: string; requestId: string };
type Progress = { state: 'deleted' | 'pending'; remaining: number };
type Fetcher = typeof globalThis.fetch;

const responseHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, x-region',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function respond(status: number, body: object) {
  return Response.json(body, { status, headers: responseHeaders });
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function uuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

async function readInput(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(1024);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.length > buffer.length - size) {
      await reader.cancel();
      throw new RangeError();
    }
    buffer.set(value, size);
    size += value.length;
  }
  return JSON.parse(new TextDecoder().decode(buffer.subarray(0, size)));
}

class SignInRequired extends Error {}

// Keep each deadline active through the response body. A page disconnect must
// not interrupt a storage operation between acquiring and settling its lease.
async function call(
  fetcher: Fetcher, url: string, method: 'GET' | 'POST' | 'DELETE',
  key: string, authorization: string, body?: object,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), method === 'DELETE' ? 10_000 : 4_000);
  try {
    const response = await fetcher(url, {
      method, redirect: 'error', signal: controller.signal,
      headers: { apikey: key, authorization, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (method === 'GET' && [401, 403].includes(response.status)) throw new SignInRequired();
      throw new Error();
    }
    // A scalar SQL NULL may arrive with an empty PostgREST response body.
    const payload = await response.text();
    return payload === '' ? null : JSON.parse(payload);
  } finally {
    clearTimeout(timer);
  }
}

function validPaths(paths: unknown, owner: string): paths is string[] {
  return Array.isArray(paths) && paths.length <= 100 && paths.every(path =>
    typeof path === 'string' && path.startsWith(owner + '/') && !/[\p{Cc}\\]/u.test(path)
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..'));
}

// Only SQL can choose paths and decide whether the account is ready to delete.
// A retry obtains a new lease over the objects still present in Storage.
async function processBatch(
  fetcher: Fetcher, base: string, serviceKey: string, target: Target | null,
): Promise<Progress | null> {
  const service = (endpoint: string, body: object, method: 'POST' | 'DELETE' = 'POST') =>
    call(fetcher, base + endpoint, method, serviceKey, 'Bearer ' + serviceKey, body);
  const job = await service('/rest/v1/rpc/claim_account_deletion', {
    p_owner: target?.owner ?? null, p_request_id: target?.requestId ?? null,
  });
  if (job === null) return null;
  if (!record(job) || !uuid(job.owner) || !uuid(job.requestId) || !uuid(job.leaseId)
    || (target && (job.owner !== target.owner || job.requestId !== target.requestId))) throw new Error();
  const settle = (succeeded: boolean) => service('/rest/v1/rpc/settle_account_deletion', {
    p_owner: job.owner, p_request_id: job.requestId, p_lease_id: job.leaseId, p_succeeded: succeeded,
  });
  try {
    if (!validPaths(job.paths, job.owner)) throw new Error();
    if (job.paths.length) {
      const removed = await service('/storage/v1/object/recordings', { prefixes: job.paths }, 'DELETE');
      if (!Array.isArray(removed)) throw new Error();
    }
  } catch {
    await settle(false);
    throw new Error();
  }
  // A lost acknowledgement may follow a committed deletion. Never follow a
  // successful Storage call with a second settlement for the same lease.
  const result = await settle(true);
  if (!record(result) || (result.state !== 'pending' && result.state !== 'deleted')
    || typeof result.remaining !== 'number' || !Number.isSafeInteger(result.remaining) || result.remaining < 0
    || (result.state === 'deleted' && result.remaining !== 0)) throw new Error();
  return { state: result.state, remaining: result.remaining };
}

export async function handleAccountDeletion(
  request: Request, env: WorkerEnv, fetcher: Fetcher = globalThis.fetch,
): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: responseHeaders });
  if (request.method !== 'POST') return respond(405, { error: 'method' });
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return respond(415, { error: 'content_type' });
  }
  let input: unknown;
  try {
    input = await readInput(request);
  } catch (error) {
    return respond(error instanceof RangeError ? 413 : 400, { error: 'invalid_request' });
  }
  if (!record(input)) return respond(400, { error: 'invalid_request' });
  const base = env.SUPABASE_URL?.replace(/\/+$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !serviceKey) return respond(503, { error: 'retry' });
  try {
    if (input.sweep === true && Object.keys(input).length === 1) {
      if (!env.ACCOUNT_DELETION_WORKER_SECRET
        || request.headers.get('x-deletion-worker') !== env.ACCOUNT_DELETION_WORKER_SECRET) {
        return respond(403, { error: 'forbidden' });
      }
      let processed = 0;
      while (processed < 3 && await processBatch(fetcher, base, serviceKey, null)) processed++;
      return respond(200, { processed });
    }
    if (!uuid(input.owner) || !uuid(input.requestId) || Object.keys(input).length !== 2) {
      return respond(400, { error: 'invalid_request' });
    }
    const bearer = request.headers.get('authorization');
    if (!bearer || !/^Bearer \S+$/i.test(bearer)) return respond(401, { error: 'sign_in' });
    if (!env.SUPABASE_ANON_KEY) return respond(503, { error: 'retry' });
    const user = await call(fetcher, base + '/auth/v1/user', 'GET', env.SUPABASE_ANON_KEY, bearer);
    if (!record(user) || user.id !== input.owner) return respond(403, { error: 'forbidden' });
    const result = await processBatch(fetcher, base, serviceKey, {
      owner: input.owner, requestId: input.requestId,
    });
    return respond(200, result ?? { state: 'busy' });
  } catch (error) {
    if (error instanceof SignInRequired) return respond(401, { error: 'sign_in' });
    return respond(503, { error: 'retry' });
  }
}
