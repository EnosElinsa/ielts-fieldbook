-- Round 2 Phase 1 (M1):
-- 1. Bump profiles.plan_revision in commit_workspace_changes(jsonb) ONLY when plans_mutated = true,
--    and persist/return planStamp whenever next_stamp is non-null.
-- 2. Move _prune_own_expired_workspace_receipts() out of public into private schema, guarded by
--    fieldbook.plan_revision_bumped = 'on', and add composite index (user_id, committed_at).
-- 3. Revoke default PUBLIC/anon/authenticated EXECUTE privileges on all 5 trigger functions.

-- ---------------------------------------------------------------------------
-- 1. Private receipt-pruning function & schema isolation
-- ---------------------------------------------------------------------------

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

drop function if exists public._prune_own_expired_workspace_receipts();

create or replace function private._prune_own_expired_workspace_receipts()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if current_setting('fieldbook.plan_revision_bumped', true) is distinct from 'on' then
    raise exception 'Unauthorized workspace receipt prune';
  end if;

  if uid is null then
    return;
  end if;

  delete from public.workspace_commit_receipts
  where ctid in (
    select ctid
    from public.workspace_commit_receipts
    where user_id = uid
      and committed_at < now() - interval '30 days'
    order by committed_at asc
    limit 100
  );
end;
$$;

revoke all on function private._prune_own_expired_workspace_receipts() from public, anon;
grant execute on function private._prune_own_expired_workspace_receipts() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Composite index on public.workspace_commit_receipts
-- ---------------------------------------------------------------------------

create index if not exists workspace_commit_receipts_user_committed_at_idx
  on public.workspace_commit_receipts (user_id, committed_at);

-- ---------------------------------------------------------------------------
-- 3. Fix public.commit_workspace_changes(jsonb)
-- ---------------------------------------------------------------------------

create or replace function public.commit_workspace_changes(batch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  normalized_batch jsonb;
  operation_id text;
  operation_hash text;
  prior_hash text;
  saved_stamp text;
  committed_at timestamptz;
  profile_reviewed_at timestamptz;
  has_baseline_stamp boolean := false;
  current_stamp text;
  next_stamp text;
  plans_mutated boolean := false;
  list_key text;
  table_name text;
  changes jsonb;
  immutable boolean;
  row_id text;
  row_payload jsonb;
begin
  if uid is null then
    raise exception 'Sign in to save';
  end if;
  if batch is null
    or jsonb_typeof(batch) is distinct from 'object'
    or jsonb_typeof(batch -> 'id') is distinct from 'string'
    or coalesce(length(batch ->> 'id'), 0) = 0
    or jsonb_typeof(batch -> 'lists') is distinct from 'object' then
    raise exception 'Invalid workspace batch';
  end if;
  if exists (
    select 1 from jsonb_object_keys(batch) k
    where k not in ('id', 'lists', 'drafts', 'profile', 'baseline')
  ) then
    raise exception 'Unknown workspace batch field';
  end if;

  normalized_batch := public.neutral_vocabulary_batch(batch);
  operation_id := normalized_batch ->> 'id';
  operation_hash := encode(sha256(convert_to((normalized_batch - 'id')::text, 'UTF8')), 'hex');

  perform pg_advisory_xact_lock(hashtextextended(uid::text || ':workspace', 0));
  committed_at := clock_timestamp();
  if not isfinite(committed_at) then
    raise exception 'Invalid workspace commit timestamp';
  end if;

  select payload_hash, plan_stamp
    into prior_hash, saved_stamp
  from public.workspace_commit_receipts
  where user_id = uid and id = operation_id;

  if prior_hash is not null then
    if prior_hash is distinct from operation_hash then
      raise exception 'Workspace operation id has different content';
    end if;
    return jsonb_build_object('id', operation_id, 'alreadyCommitted', true)
      || case when saved_stamp is not null then jsonb_build_object('planStamp', saved_stamp) else '{}'::jsonb end;
  end if;

  if normalized_batch ? 'baseline' then
    if jsonb_typeof(normalized_batch -> 'baseline') is distinct from 'object' then
      raise exception 'Invalid planning baseline';
    end if;
    if (normalized_batch -> 'baseline') ? 'profile' and normalized_batch ? 'profile' then
      if (
        select jsonb_build_object('settings', coalesce(settings, '{}'::jsonb), 'activePlanId', active_plan_id)
        from public.profiles
        where id = uid
      ) is distinct from (nullif(normalized_batch -> 'baseline' -> 'profile', 'null'::jsonb) - 'reviewedAt')
      or (
        select reviewed_at
        from public.profiles
        where id = uid
      ) is distinct from nullif(normalized_batch -> 'baseline' -> 'profile' ->> 'reviewedAt', '')::timestamptz then
        raise exception 'Planning baseline conflict: settings changed on another device' using errcode = 'PT409';
      end if;
    end if;
    if (normalized_batch -> 'baseline') ? 'planStamp' then
      has_baseline_stamp := true;
      if jsonb_typeof(normalized_batch -> 'baseline' -> 'planStamp') is distinct from 'string' then
        raise exception 'Invalid schedule stamp';
      end if;
      current_stamp := public.planning_state_stamp();
      if current_stamp is distinct from (normalized_batch -> 'baseline' ->> 'planStamp') then
        raise exception 'Planning baseline conflict: schedule changed on another device' using errcode = 'PT409';
      end if;
    end if;
    if (normalized_batch -> 'baseline') ? 'planSet' then
      if jsonb_typeof(normalized_batch -> 'baseline' -> 'planSet') is distinct from 'object' then
        raise exception 'Invalid schedule baseline';
      end if;
      if coalesce((select jsonb_object_agg(id, payload) from public.plans where user_id = uid), '{}'::jsonb)
        is distinct from (normalized_batch -> 'baseline' -> 'planSet') then
        raise exception 'Planning baseline conflict: schedule changed on another device' using errcode = 'PT409';
      end if;
    end if;
    if (normalized_batch -> 'baseline') ? 'plans' then
      if jsonb_typeof(normalized_batch -> 'baseline' -> 'plans') is distinct from 'object' then
        raise exception 'Invalid planning baseline';
      end if;
      for row_id, row_payload in select key, value from jsonb_each(normalized_batch -> 'baseline' -> 'plans') loop
        if (select payload from public.plans where user_id = uid and id = row_id)
          is distinct from nullif(row_payload, 'null'::jsonb) then
          raise exception 'Planning baseline conflict: task changed on another device' using errcode = 'PT409';
        end if;
      end loop;
    end if;
  end if;

  if normalized_batch ? 'profile' then
    if jsonb_typeof(normalized_batch -> 'profile') is distinct from 'object'
      or jsonb_typeof(normalized_batch -> 'profile' -> 'settings') is distinct from 'object' then
      raise exception 'Invalid workspace profile';
    end if;
    if (normalized_batch -> 'profile') ? 'reviewedAt'
      and nullif(normalized_batch -> 'profile' ->> 'reviewedAt', '') is not null then
      profile_reviewed_at := (normalized_batch -> 'profile' ->> 'reviewedAt')::timestamptz;
      if not isfinite(profile_reviewed_at) then
        raise exception 'Invalid profile reviewedAt timestamp';
      end if;
    else
      profile_reviewed_at := null;
    end if;
  end if;

  perform set_config('fieldbook.neutral_vocabulary_normalized', 'on', true);
  perform set_config('fieldbook.plan_revision_bumped', 'on', true);

  if normalized_batch ? 'profile' then
    insert into public.profiles (id, settings, active_plan_id, reviewed_at, updated_at)
    values (
      uid,
      normalized_batch -> 'profile' -> 'settings',
      normalized_batch -> 'profile' ->> 'activePlanId',
      profile_reviewed_at,
      committed_at
    )
    on conflict (id) do update set
      settings = excluded.settings,
      active_plan_id = excluded.active_plan_id,
      reviewed_at = excluded.reviewed_at,
      updated_at = greatest(excluded.updated_at, public.profiles.updated_at);
  end if;

  for list_key, changes in
    select key, value from jsonb_each(normalized_batch -> 'lists')
    union all select 'drafts', normalized_batch -> 'drafts' where normalized_batch ? 'drafts'
  loop
    table_name := case list_key
      when 'sessions' then 'sessions'
      when 'assessments' then 'assessments'
      when 'errors' then 'errors'
      when 'plans' then 'plans'
      when 'stories' then 'stories'
      when 'vocabulary' then 'vocabulary'
      when 'vocabularyStates' then 'vocabulary_states'
      when 'vocabularyEvidence' then 'vocabulary_evidence'
      when 'vocabularyReviews' then 'vocabulary_reviews'
      when 'vocabularyActivities' then 'vocabulary_activities'
      when 'wordbookProgress' then 'wordbook_progress'
      when 'wordbookEnrollments' then 'wordbook_enrollments'
      when 'vocabularyImportBatches' then 'vocabulary_import_batches'
      when 'vocabularySessions' then 'vocabulary_sessions'
      when 'examAttempts' then 'exam_attempts'
      when 'intensiveSessions' then 'intensive_sessions'
      when 'examAnnotations' then 'exam_annotations'
      when 'drafts' then 'drafts'
    end;
    if table_name is null or (list_key = 'drafts' and (normalized_batch -> 'lists') ? 'drafts') then
      raise exception 'Unknown workspace collection: %', list_key;
    end if;
    if jsonb_typeof(changes) is distinct from 'object'
      or jsonb_typeof(changes -> 'upserts') is distinct from 'array'
      or jsonb_typeof(changes -> 'deletes') is distinct from 'array' then
      raise exception 'Invalid workspace collection: %', list_key;
    end if;
    immutable := list_key = any(array['vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities', 'vocabularyImportBatches', 'vocabularySessions']);
    if immutable and jsonb_array_length(changes -> 'deletes') > 0 then
      raise exception 'Vocabulary history is immutable';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(changes -> 'upserts') as e(val)
      where jsonb_typeof(e.val) is distinct from 'object'
        or jsonb_typeof(e.val -> 'id') is distinct from 'string'
        or coalesce(length(e.val ->> 'id'), 0) = 0
        or jsonb_typeof(e.val -> 'payload') is distinct from 'object'
        or (list_key <> 'drafts' and (e.val -> 'payload' ->> 'id') is distinct from (e.val ->> 'id'))
    ) then
      raise exception 'Invalid workspace row in %', list_key;
    end if;

    if exists (
      select 1
      from jsonb_array_elements(changes -> 'upserts') as e(val)
      where e.val ? 'updatedAt'
        and nullif(e.val ->> 'updatedAt', '') is not null
        and not isfinite((e.val ->> 'updatedAt')::timestamptz)
    ) then
      raise exception 'Invalid workspace row timestamp in %', list_key;
    end if;

    if exists (
      select 1
      from jsonb_array_elements(changes -> 'deletes') as e(val)
      where jsonb_typeof(e.val) is distinct from 'string'
        or length(e.val #>> '{}') = 0
    ) then
      raise exception 'Invalid workspace deletion';
    end if;

    if jsonb_array_length(changes -> 'upserts') > 0 then
      execute format(
        'insert into public.%I (user_id, id, payload, updated_at)
         select $1, u.id, u.payload, $3
         from (
           select distinct on (e.val ->> ''id'')
             e.val ->> ''id'' as id,
             e.val -> ''payload'' as payload
           from jsonb_array_elements($2) with ordinality as e(val, ord)
           order by e.val ->> ''id'', e.ord desc
         ) u
         on conflict (user_id, id) do update
           set payload = excluded.payload,
               updated_at = greatest(excluded.updated_at, public.%I.updated_at)',
        table_name, table_name
      ) using uid, changes -> 'upserts', committed_at;
      if list_key = 'plans' then
        plans_mutated := true;
      end if;
    end if;

    if jsonb_array_length(changes -> 'deletes') > 0 then
      execute format(
        'delete from public.%I
         where user_id = $1
           and id = any(array(select e.val #>> ''{}'' from jsonb_array_elements($2) as e(val)))',
        table_name
      ) using uid, changes -> 'deletes';
      if list_key = 'plans' then
        plans_mutated := true;
      end if;
    end if;
  end loop;

  if plans_mutated then
    insert into public.profiles (id, plan_revision)
    values (uid, 1)
    on conflict (id) do update
      set plan_revision = public.profiles.plan_revision + 1
    returning md5(id::text || ':' || plan_revision::text) into next_stamp;
  elsif has_baseline_stamp then
    next_stamp := current_stamp;
  end if;

  insert into public.workspace_commit_receipts (user_id, id, payload_hash, committed_at, plan_stamp)
  values (
    uid,
    operation_id,
    operation_hash,
    committed_at,
    case when next_stamp is not null then next_stamp else null end
  );

  perform private._prune_own_expired_workspace_receipts();
  perform set_config('fieldbook.neutral_vocabulary_normalized', '', true);
  perform set_config('fieldbook.plan_revision_bumped', '', true);

  return jsonb_build_object('id', operation_id, 'alreadyCommitted', false)
    || case when next_stamp is not null then jsonb_build_object('planStamp', next_stamp) else '{}'::jsonb end;
end;
$$;

revoke all on function public.commit_workspace_changes(jsonb) from public, anon;
grant execute on function public.commit_workspace_changes(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Revoke default PUBLIC EXECUTE privileges on all 5 trigger functions
-- ---------------------------------------------------------------------------

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.bump_plans_revision_on_upsert()',
    'public.bump_plans_revision_on_delete()',
    'public.handle_new_user()',
    'public.keep_newer_row()',
    'public.keep_vocabulary_history()'
  ] loop
    if to_regprocedure(fn) is not null then
      execute format('revoke all on function %s from public, anon, authenticated', fn);
    end if;
  end loop;
end;
$$;
