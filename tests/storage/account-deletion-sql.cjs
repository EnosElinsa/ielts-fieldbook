const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Called with the full Phase 2 fixture so the final DELETE exercises the real
// cascade triggers, immutable histories and Storage access policies.
module.exports = async function verifyAccountDeletion(db) {
  const migration = fs.readFileSync(path.resolve(__dirname,
    '../../supabase/migrations/20261226120000_recoverable_account_deletion.sql'), 'utf8');
  await db.exec('alter table auth.users add column email text; grant usage, select on sequence storage.objects_id_seq to authenticated');
  await db.exec(migration);
  await db.exec(migration);
  const owner = '80000000-0000-4000-8000-000000000011';
  const other = '80000000-0000-4000-8000-000000000012';
  const address = 'learner@example.test';
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0].v;
  const login = async (id) => {
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  };
  const service = () => db.exec('reset role; set role service_role');
  const claim = (id = null, request = null) => one('select public.claim_account_deletion($1,$2) v', [id, request]);
  const settle = (lease, success) => one('select public.settle_account_deletion($1,$2,$3,$4) v',
    [owner, lease.requestId, lease.leaseId, success]);
  const status = (id) => one('select public.account_deletion_status($1) v', [id]);
  const request = (id, email) => one('select public.request_account_deletion($1,$2) v', [id, email]);
  const add = (id, name) => db.query("insert into storage.objects(bucket_id,name) values ('recordings', $1)", [id + '/' + name]);
  await db.query("insert into auth.users (id,email) values ($1,$2), ($3,'other@example.test')", [owner,address,other]);
  await db.query("insert into public.profiles(id) values ($1), ($2)", [owner,other]);
  await db.query("insert into public.plans(user_id,id,payload) values ($1,'keep','{\"id\":\"keep\"}'),($2,'keep','{\"id\":\"keep\"}')", [owner,other]);

  await db.exec('set role anon');
  await assert.rejects(() => request(owner, address), /permission denied/);
  await assert.rejects(() => status(owner), /permission denied/);
  await login(owner);
  await assert.rejects(() => claim(), /permission denied/);
  await assert.rejects(() => one('select public.settle_account_deletion(null,null,null,true) v'), /permission denied/);
  await assert.rejects(() => db.query('select * from private.account_deletion_jobs'), /permission denied/);
  await assert.rejects(() => db.query('select public.delete_own_account()'), /permission denied/);
  await assert.rejects(() => status(other), /Account changed/);
  await assert.rejects(() => request(other,'other@example.test'), /Account changed/);
  await assert.rejects(() => request(owner,null), /Confirm the current email/);
  await assert.rejects(() => request(owner,'old@example.test'), /Confirm the current email/);
  await assert.rejects(() => request(owner,address), /temporarily unavailable/);
  assert.deepEqual(await status(owner), { state:'active' });
  await service();
  assert.equal(await claim(), null);
  await db.exec("reset role; update private.account_deletion_worker set checked_at = now() - interval '6 minutes'");
  await login(owner);
  await assert.rejects(() => request(owner,address), /temporarily unavailable/);
  await service();
  await claim();
  await login(owner);
  await add(owner,'before.webm');
  assert.equal((await db.query("delete from storage.objects where bucket_id='recordings' returning id")).rows.length,0);
  const job = await request(owner, ' LEARNER@EXAMPLE.TEST ');
  assert.equal(job.state,'pending');
  assert.equal(job.remaining,1);
  assert.deepEqual(await request(owner,address),job);
  assert.deepEqual(await status(owner),job);
  await assert.rejects(() => add(owner,'late.webm'),/row-level security/);
  assert.equal((await db.query("update storage.objects set name = name || '.new' returning id")).rows.length,0);
  await login(other);
  await add(other,'unaffected.webm');
  assert.deepEqual(await status(other), {state:'active'});
  await service();
  assert.equal(await claim(other,job.requestId),null);
  const lease = await claim(owner,job.requestId);
  assert.deepEqual(lease.paths,[owner + '/before.webm']);
  assert.equal(await claim(),null);
  assert.equal(await claim(owner,job.requestId),null);
  assert.deepEqual(await settle(lease,true),{state:'pending',remaining:1});
  await assert.rejects(() => settle(lease,true),/Expired account deletion lease/);
  assert.equal(await claim(),null);
  const retry = await claim(owner,job.requestId);
  assert.notEqual(retry.leaseId,lease.leaseId);
  await db.exec("reset role; update private.account_deletion_jobs set lease_until=now() - interval '1 second'");
  await service();
  await assert.rejects(() => settle(retry,true),/Expired account deletion lease/);
  const final = await claim(owner,job.requestId);
  await db.exec('reset role');
  await db.query("delete from storage.objects where name = $1", [owner + '/before.webm']);
  // Simulate a downstream FK/cascade failure after the objects are gone.
  await db.exec('create table public.deletion_blocker(id uuid references auth.users(id))');
  await db.query('insert into public.deletion_blocker values ($1)', [owner]);
  await service();
  await assert.rejects(() => settle(final,true), /foreign key/);
  await login(owner);
  assert.equal((await status(owner)).requestId,job.requestId);
  await db.exec('reset role; drop table public.deletion_blocker');
  await service();
  assert.deepEqual(await settle(final,true), {state:'deleted',remaining:0});
  await login(owner);
  assert.deepEqual(await status(owner),{state:'deleted'});
  await assert.rejects(() => add(owner,'after.webm'),/row-level security/);
  await db.exec('reset role');
  assert.equal(await one('select count(*)::int v from private.account_deletion_jobs'),0);
  assert.equal(await one('select count(*)::int v from public.plans where user_id=$1',[owner]),0);
  assert.equal(await one('select count(*)::int v from public.plans where user_id=$1',[other]),1);
  assert.equal(await one('select count(*)::int v from storage.objects where name=$1',[other + '/unaffected.webm']),1);
  // If finalization rolls back or the worker stops, the expired job goes
  // behind the waiting account instead of blocking every future sweep.
  await db.query(`insert into auth.users(id) values ($1)`,[owner]);
  await db.query(`insert into private.account_deletion_jobs(user_id,last_remaining,next_attempt_at)
    values ($1,0,now() - interval '4 minutes'), ($2,1,now() - interval '3 minutes')`,[owner,other]);
  assert.equal((await claim()).owner,owner);
  await db.exec(`update private.account_deletion_jobs
    set lease_until = lease_until - interval '2 minutes',
        next_attempt_at = next_attempt_at - interval '2 minutes' where lease_id is not null`);
  assert.equal((await claim()).owner,other);

  // Emulate the extension interfaces without making any network calls.
  const schedule = fs.readFileSync(path.resolve(__dirname, '../../supabase/schedule-account-deletion.sql'), 'utf8');
  await db.exec(`
    create schema vault;
    create table vault.decrypted_secrets(name text primary key, decrypted_secret text);
    create schema net;
    create table net.deliveries(id bigserial primary key, url text, headers jsonb, body jsonb, timeout_ms integer);
    create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
      returns bigint language sql as $$
        insert into net.deliveries(url,headers,body,timeout_ms) values ($1,$2,$3,$4) returning id
      $$;
    create schema cron;
    create table cron.jobs(name text primary key, schedule text, command text);
    create function cron.schedule(text,text,text) returns bigint language sql as $$
      insert into cron.jobs values ($1,$2,$3) on conflict (name) do update
        set schedule=excluded.schedule, command=excluded.command returning 1::bigint
    $$;
  `);
  await assert.rejects(() => db.exec(schedule),/Configure the account deletion worker/);
  await db.exec(`rollback;
    insert into vault.decrypted_secrets values ('fieldbook_supabase_url','https://fieldbook-audit.supabase.co/'),
      ('fieldbook_deletion_worker_secret','synthetic-worker')`);
  await db.exec(schedule);
  await db.exec(schedule);
  assert.deepEqual((await db.query('select * from cron.jobs')).rows, [{
    name:'fieldbook-account-deletions',schedule:'* * * * *',command:'select private.dispatch_account_deletions()',
  }]);
  const delivery = {
    url:'https://fieldbook-audit.supabase.co/functions/v1/process-account-deletion',
    headers:{ 'Content-Type':'application/json', 'x-deletion-worker':'synthetic-worker' },
    body:{ sweep:true }, timeout_ms:60000,
  };
  assert.deepEqual((await db.query('select url,headers,body,timeout_ms from net.deliveries')).rows,[delivery,delivery]);
  await login(other);
  await assert.rejects(() => db.query('select private.dispatch_account_deletions()'),/permission denied/);
  await db.exec("reset role; update vault.decrypted_secrets set decrypted_secret='https://unrelated.example.test' where name='fieldbook_supabase_url'");
  await assert.rejects(() => db.query('select private.dispatch_account_deletions()'),/Configure the account deletion worker/);
  console.log('Account deletion SQL verified with the full planning schema and Storage policies.');
};
