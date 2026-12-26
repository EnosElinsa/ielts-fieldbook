import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { handleAccountDeletion } from '../../supabase/functions/process-account-deletion/worker';

const env = {
  SUPABASE_URL: 'https://synthetic.example.test',
  SUPABASE_ANON_KEY: 'synthetic-public',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service',
  ACCOUNT_DELETION_WORKER_SECRET: 'synthetic-worker',
};
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const db = new PGlite();

beforeAll(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create schema storage;
    create table storage.objects(bucket_id text, name text, primary key (bucket_id, name));
    create function public.delete_own_account() returns void language sql as $$ select null $$;
  `);
  await db.exec(readFileSync(new URL(
    '../../supabase/migrations/20261226120000_recoverable_account_deletion.sql', import.meta.url,
  ), 'utf8'));
}, 30_000);

afterAll(async () => { await db.close(); });

async function rpc<T>(role: 'authenticated' | 'service_role', sql: string, args: unknown[], user = owner) {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    if (role === 'authenticated') await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    return (await tx.query<{ value: T }>(`select public.${sql} as value`, args)).rows[0].value;
  });
}

function register(user = owner, email = 'owner@example.test') {
  return rpc<{ requestId: string }>('authenticated', 'request_account_deletion($1, $2)', [user, email], user);
}

function status(user = owner) {
  return rpc('authenticated', 'account_deletion_status($1)', [user], user);
}

type Fault = 'before-settle' | 'after-settle' | 'lost-storage-response' | 'partial-removal';

async function fixture(count: number) {
  await db.exec(`
    truncate auth.users, storage.objects, private.account_deletion_worker cascade;
    insert into auth.users values ('${owner}', 'owner@example.test'), ('${other}', 'other@example.test');
    insert into storage.objects values ('recordings', '${other}/nested/1.webm'), ('other', '${owner}/nested/1.webm');
  `);
  await db.query(`
    insert into storage.objects
    select 'recordings', '${owner}/nested/' || i || '.webm' from generate_series(1, $1::int) i
  `, [count]);
  const batches: string[][] = [];
  // Only the HTTP boundaries are simulated. Each RPC commits separately, as
  // it would through PostgREST, so a dropped response cannot roll it back.
  function run(requestId?: string, fault?: Fault) {
    const request = new Request(env.SUPABASE_URL + '/functions/v1/process-account-deletion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(requestId ? { authorization: 'Bearer synthetic-user' } : { 'x-deletion-worker': env.ACCOUNT_DELETION_WORKER_SECRET }),
      },
      body: JSON.stringify(requestId ? { owner, requestId } : { sweep: true }),
    });
    return handleAccountDeletion(request, env, async (url, init) => {
      if (url === env.SUPABASE_URL + '/auth/v1/user') {
        const { rows } = await db.query('select id from auth.users where id = $1', [owner]);
        return rows.length ? Response.json(rows[0]) : new Response(null, { status: 401 });
      }
      const body = JSON.parse(String(init?.body));
      switch (new URL(String(url)).pathname) {
        case '/rest/v1/rpc/claim_account_deletion':
          return Response.json(await rpc('service_role', 'claim_account_deletion($1, $2)', [
            body.p_owner, body.p_request_id,
          ]));
        case '/storage/v1/object/recordings': {
          batches.push(body.prefixes);
          const paths = fault === 'partial-removal' ? body.prefixes.slice(1) : body.prefixes;
          const { rows } = await db.query(
            "delete from storage.objects where bucket_id = 'recordings' and name = any($1::text[]) returning name",
            [paths],
          );
          if (fault === 'lost-storage-response') throw new Error('Storage response lost');
          return Response.json(rows);
        }
        case '/rest/v1/rpc/settle_account_deletion': {
          if (fault === 'before-settle') throw new Error('Interrupted before commit');
          const result = await rpc('service_role', 'settle_account_deletion($1, $2, $3, $4)', [
            body.p_owner, body.p_request_id, body.p_lease_id, body.p_succeeded,
          ]);
          if (fault === 'after-settle') throw new Error('Acknowledgement lost after commit');
          return Response.json(result);
        }
        default: throw new Error('Unexpected service route');
      }
    });
  }
  expect(await (await run()).json()).toEqual({ processed: 0 }); // Initial scheduler heartbeat.
  const { requestId } = await register();
  expect(await register()).toEqual({ state: 'pending', requestId, remaining: count });
  return { batches, run, requestId };
}

test('a scheduled worker continues a browser batch and leaves other owners and buckets untouched', async () => {
  const { batches, run, requestId } = await fixture(403);
  expect(await (await run(requestId)).json()).toEqual({ state: 'pending', remaining: 303 });
  expect(await (await run()).json()).toEqual({ processed: 3 });
  expect(await status()).toEqual({ state: 'pending', requestId, remaining: 3 });
  expect(await (await run()).json()).toEqual({ processed: 1 });
  expect(await status()).toEqual({ state: 'deleted' });
  expect(batches.map(batch => batch.length)).toEqual([100, 100, 100, 100, 3]);
  expect(new Set(batches.flat()).size).toBe(403);
  expect((await db.query('select id from auth.users')).rows).toEqual([{ id: other }]);
  expect((await db.query('select * from storage.objects order by bucket_id')).rows).toEqual([
    { bucket_id: 'other', name: owner + '/nested/1.webm' },
    { bucket_id: 'recordings', name: other + '/nested/1.webm' },
  ]);
});

test('a worker interrupted after Storage leaves a lease that a later sweep can finalize', async () => {
  const { batches, run, requestId } = await fixture(2);
  expect((await run(requestId, 'before-settle')).status).toBe(503);
  expect(await (await run(requestId)).json()).toEqual({ state: 'busy' });
  expect(await (await run()).json()).toEqual({ processed: 0 });
  await db.exec("update private.account_deletion_jobs set lease_until = now() - interval '1 second', next_attempt_at = now() - interval '1 second'");
  expect(await (await run()).json()).toEqual({ processed: 1 });
  expect(await status()).toEqual({ state: 'deleted' });
  expect(batches).toHaveLength(1);
});

test('a lost Storage response defers finalization even when all paths are gone', async () => {
  const { batches, run, requestId } = await fixture(1);
  expect((await run(requestId, 'lost-storage-response')).status).toBe(503);
  expect(await status()).toEqual({ state: 'pending', requestId, remaining: 0 });
  expect(await (await run()).json()).toEqual({ processed: 0 });
  await db.exec("update private.account_deletion_jobs set next_attempt_at = now() - interval '1 second'");
  expect(await (await run()).json()).toEqual({ processed: 1 });
  expect(await status()).toEqual({ state: 'deleted' });
  expect(batches).toHaveLength(1);
});

test('a backed-off request does not block another account or consume its recordings', async () => {
  const { batches, run, requestId } = await fixture(101);
  const second = await register(other, 'other@example.test');
  expect(await (await run(second.requestId)).json()).toEqual({ state: 'busy' });
  expect(batches).toHaveLength(0);
  expect((await run(requestId, 'lost-storage-response')).status).toBe(503);
  expect(await (await run()).json()).toEqual({ processed: 1 });
  expect(await status()).toEqual({ state: 'pending', requestId, remaining: 1 });
  expect(await status(other)).toEqual({ state: 'deleted' });
  expect(batches[1]).toEqual([other + '/nested/1.webm']);

  await db.exec("update private.account_deletion_jobs set next_attempt_at = now() - interval '1 second'");
  expect(await (await run()).json()).toEqual({ processed: 1 });
  expect(await status()).toEqual({ state: 'deleted' });
  expect(batches.map(batch => batch.length)).toEqual([100, 1, 1]);
  expect(new Set(batches.flat()).size).toBe(102);
});

test('a successful Storage response cannot finalize an account with residual files', async () => {
  const { batches, run, requestId } = await fixture(2);
  expect(await (await run(requestId, 'partial-removal')).json()).toEqual({ state: 'pending', remaining: 1 });
  expect(await status()).toEqual({ state: 'pending', requestId, remaining: 1 });
  expect(await (await run(requestId)).json()).toEqual({ state: 'deleted', remaining: 0 });
  expect(batches[1]).toEqual([batches[0][0]]);
});

test('a lost final acknowledgement can be reconciled by status without another deletion', async () => {
  const { run, requestId } = await fixture(0);
  expect((await run(requestId, 'after-settle')).status).toBe(503);
  expect(await status()).toEqual({ state: 'deleted' });
  expect((await run(requestId)).status).toBe(401);
  expect(await (await run()).json()).toEqual({ processed: 0 });
});
