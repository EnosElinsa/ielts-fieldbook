-- A confirmed request is irreversible. The worker can only advance an existing
-- request. Storage is changed through its API, never through SQL.
create schema if not exists private;

create table if not exists private.account_deletion_jobs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  request_id uuid not null unique default gen_random_uuid(),
  requested_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  attempts integer not null default 0,
  failures integer not null default 0,
  last_remaining bigint not null check (last_remaining >= 0),
  check ((lease_id is null) = (lease_until is null))
);
create index if not exists account_deletion_queue
  on private.account_deletion_jobs(next_attempt_at, requested_at);
create table if not exists private.account_deletion_worker (
  singleton boolean primary key default true check (singleton),
  checked_at timestamptz not null
);
revoke all on private.account_deletion_jobs, private.account_deletion_worker
  from public, anon, authenticated, service_role;

-- Retire the old no-argument shortcut. This migration must follow the previous
-- deletion migration. Do not leave an alternate client path past the queue.
revoke all on function public.delete_own_account() from public, anon, authenticated, service_role;

-- Older tabs used to delete recordings before calling the retired RPC. Block
-- that first step too. Only the service worker removes recording objects.
drop policy if exists recordings_deletion_guard on storage.objects;
create policy recordings_deletion_guard on storage.objects
  as restrictive for delete to authenticated using (bucket_id <> 'recordings');

-- Prevent an upload racing the final empty check. An in-flight authenticated
-- write holds this user's row until commit. Registration waits for those writes.
-- A deleted user with an unexpired session cannot recreate their folder.
create or replace function private.can_write_recordings()
returns boolean
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  perform 1 from auth.users where id = uid for key share;
  if not found then return false; end if;
  return not exists (select 1 from private.account_deletion_jobs where user_id = uid);
end;
$$;
revoke all on function private.can_write_recordings() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.can_write_recordings() to authenticated;

drop policy if exists recordings_deletion_insert_guard on storage.objects;
create policy recordings_deletion_insert_guard on storage.objects
  as restrictive for insert to authenticated
  with check (bucket_id <> 'recordings' or (select private.can_write_recordings()));
drop policy if exists recordings_deletion_update_guard on storage.objects;
create policy recordings_deletion_update_guard on storage.objects
  as restrictive for update to authenticated
  using (bucket_id <> 'recordings' or (select private.can_write_recordings()))
  with check (bucket_id <> 'recordings' or (select private.can_write_recordings()));

create or replace function public.account_deletion_status(p_owner uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  job private.account_deletion_jobs%rowtype;
begin
  if p_owner is null or p_owner is distinct from auth.uid() then
    raise exception 'Account changed' using errcode = '42501';
  end if;
  select * into job from private.account_deletion_jobs where user_id = p_owner;
  if found then
    return jsonb_build_object('state', 'pending', 'requestId', job.request_id,
                              'remaining', job.last_remaining);
  end if;
  if exists (select 1 from auth.users where id = p_owner) then
    return jsonb_build_object('state', 'active');
  end if;
  -- A final response can be lost after auth deletion. Only the same user's
  -- still-valid JWT can receive this status. No personal receipt is retained.
  return jsonb_build_object('state', 'deleted');
end;
$$;

create or replace function public.request_account_deletion(p_owner uuid, p_email text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  address text;
  job private.account_deletion_jobs%rowtype;
begin
  if p_owner is null or p_owner is distinct from auth.uid() then
    raise exception 'Account changed' using errcode = '42501';
  end if;
  select email into address from auth.users where id = p_owner for update;
  if not found or nullif(btrim(p_email), '') is null
     or lower(btrim(address)) is distinct from lower(btrim(p_email)) then
    raise exception 'Confirm the current email' using errcode = '42501';
  end if;
  select * into job from private.account_deletion_jobs where user_id = p_owner;
  if not found then
    -- Do not lock a learner into a job if the background worker is offline.
    if not exists (select 1 from private.account_deletion_worker
                   where checked_at > now() - interval '5 minutes') then
      raise exception 'Account deletion is temporarily unavailable' using errcode = 'P0001';
    end if;
    insert into private.account_deletion_jobs(user_id, last_remaining)
    select p_owner, count(*) from storage.objects
    where bucket_id = 'recordings' and name like p_owner::text || '/%'
    returning * into job;
  end if;
  return jsonb_build_object('state', 'pending', 'requestId', job.request_id,
                            'remaining', job.last_remaining);
end;
$$;
revoke all on function public.account_deletion_status(uuid),
  public.request_account_deletion(uuid,text) from public, anon, service_role;
grant execute on function public.account_deletion_status(uuid),
  public.request_account_deletion(uuid,text) to authenticated;

create or replace function public.claim_account_deletion(p_owner uuid, p_request_id uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  job private.account_deletion_jobs%rowtype;
  paths jsonb;
begin
  if (p_owner is null) <> (p_request_id is null) then
    raise exception 'Both owner and request required';
  end if;
  if p_owner is null then
    insert into private.account_deletion_worker(checked_at) values (now())
    on conflict (singleton) do update set checked_at = excluded.checked_at;
  end if;
  select * into job from private.account_deletion_jobs
  where (p_owner is null or (user_id = p_owner and request_id = p_request_id))
    and (lease_until is null or lease_until <= now())
    and (p_owner is not null or next_attempt_at <= now())
  order by next_attempt_at, requested_at
  limit 1 for update skip locked;
  if not found then return null; end if;

  update private.account_deletion_jobs
  set lease_id = gen_random_uuid(), lease_until = now() + interval '1 minute',
      -- A lost worker or a failed final transaction must yield to waiting jobs.
      next_attempt_at = now() + interval '1 minute',
      attempts = attempts + 1
  where user_id = job.user_id returning * into job;
  select coalesce(jsonb_agg(batch.name), '[]'::jsonb) into paths
  from (select name from storage.objects
        where bucket_id = 'recordings' and name like job.user_id::text || '/%'
        order by name limit 100) as batch;
  return jsonb_build_object('owner', job.user_id, 'requestId', job.request_id,
                            'leaseId', job.lease_id, 'paths', paths);
end;
$$;

create or replace function public.settle_account_deletion(
  p_owner uuid, p_request_id uuid, p_lease_id uuid, p_succeeded boolean
) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  job private.account_deletion_jobs%rowtype;
  remaining bigint;
  failed boolean;
begin
  -- Always take locks in the same order as request_account_deletion.
  perform 1 from auth.users where id = p_owner for update;
  select * into job from private.account_deletion_jobs
  where user_id = p_owner and request_id = p_request_id and lease_id = p_lease_id
    and lease_until > now() for update;
  if not found then raise exception 'Expired account deletion lease'; end if;

  select count(*) into remaining from storage.objects
  where bucket_id = 'recordings' and name like p_owner::text || '/%';
  if p_succeeded is true and remaining = 0 then
    -- This transaction also removes the job via the FK. A failed cascade
    -- rolls back the whole finalization and a new lease can retry it.
    delete from auth.users where id = p_owner;
    if not found then raise exception 'Account deletion failed'; end if;
    return jsonb_build_object('state','deleted','remaining',0);
  end if;

  failed := p_succeeded is not true or remaining >= job.last_remaining;
  update private.account_deletion_jobs
  set lease_id = null, lease_until = null, last_remaining = remaining,
      failures = case when failed then failures + 1 else 0 end,
      next_attempt_at = now() + case when failed
        then interval '1 minute' * (1 << least(failures, 5))
        else interval '0 seconds' end
  where user_id = p_owner;
  return jsonb_build_object('state','pending','remaining',remaining);
end;
$$;
revoke all on function public.claim_account_deletion(uuid,uuid),
  public.settle_account_deletion(uuid,uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.claim_account_deletion(uuid,uuid),
  public.settle_account_deletion(uuid,uuid,uuid,boolean) to service_role;
