-- Phase 2 SQL & RLS consolidation:
-- 1. O(1) monotonic profiles.plan_revision + planning_state_stamp() + statement-level plans triggers.
-- 2. Canonical SECURITY INVOKER commit RPCs with set-based upserts/deletes, single SHA-256,
--    up-front jsonb_typeof validation, isfinite(...) timestamp checks, and dropped *_rows/*_neutral_rows helpers.
-- 3. neutral_vocabulary_json fast-path (excluding "origin" from forced rebuilds) + trigger skip GUC.
-- 4. InitPlan (select auth.uid()) RLS consolidation across 16 legacy tables + storage.objects recordings guard.
-- 5. Composite JSONB expression indexes + bounded workspace_commit_receipts TTL pruning.

-- ---------------------------------------------------------------------------
-- 1. O(1) monotonic plan_revision & planning_state_stamp()
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists plan_revision bigint not null default 0;

create or replace function public.planning_state_stamp()
returns text
language sql
stable
security invoker
set search_path = public
as $$
  select md5(
    coalesce(u.uid::text, '') || ':' ||
    coalesce((select p.plan_revision from public.profiles p where p.id = u.uid), 0)::text
  )
  from (select (select auth.uid()) as uid) u;
$$;

create or replace function public.bump_plans_revision_on_upsert()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if current_setting('fieldbook.plan_revision_bumped', true) = 'on' then
    return null;
  end if;

  insert into public.profiles (id, plan_revision)
  select distinct t.user_id, 1
  from touched t
  where exists (select 1 from auth.users u where u.id = t.user_id)
  on conflict (id) do update
    set plan_revision = public.profiles.plan_revision + 1;

  return null;
end;
$$;

create or replace function public.bump_plans_revision_on_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('fieldbook.plan_revision_bumped', true) = 'on' then
    return null;
  end if;

  update public.profiles p
  set plan_revision = coalesce(p.plan_revision, 0) + 1
  where p.id in (select distinct t.user_id from touched t);

  return null;
end;
$$;

drop trigger if exists on_plans_insert_revision on public.plans;
create trigger on_plans_insert_revision
  after insert on public.plans
  referencing new table as touched
  for each statement
  execute function public.bump_plans_revision_on_upsert();

drop trigger if exists on_plans_update_revision on public.plans;
create trigger on_plans_update_revision
  after update on public.plans
  referencing new table as touched
  for each statement
  execute function public.bump_plans_revision_on_upsert();

drop trigger if exists on_plans_delete_revision on public.plans;
create trigger on_plans_delete_revision
  after delete on public.plans
  referencing old table as touched
  for each statement
  execute function public.bump_plans_revision_on_delete();

create or replace function public.load_planning_workspace(options jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today text := coalesce(options->>'today', current_date::text);
  cutoff timestamptz := now() - interval '405 days';
  result jsonb;
begin
  if uid is null then
    raise exception 'Sign in to load planning';
  end if;
  perform today::date;
  with own as materialized (
    select id, payload
    from public.plans
    where user_id = uid
  ),
  anchors as (
    (
      select id from own
      where coalesce(payload->>'originalDateKey', payload->>'dateKey') < today
        and jsonb_typeof(payload->'rotationIndex') = 'number'
      order by coalesce(payload->>'originalDateKey', payload->>'dateKey') desc, (payload->>'rotationIndex')::numeric desc, id desc
      limit 1
    )
    union
    (
      select id from own
      where payload->>'status' is distinct from 'skipped'
        and payload->'target'->>'mode' = 'learning-batch'
        and payload->>'dateKey' <= today
      order by payload->>'dateKey' desc,
        case when payload->>'order' ~ '^-?[0-9]+([.][0-9]+)?$' then (payload->>'order')::numeric else 0 end desc,
        id desc
      limit 1
    )
  ),
  raw_activity as (
    select public.safe_timestamptz(payload->>'date') as ts
    from public.sessions
    where user_id = uid
    union all
    select public.safe_timestamptz(payload->>'completedAt') as ts
    from public.exam_attempts
    where user_id = uid
      and payload->>'status' = 'completed'
    union all
    select public.safe_timestamptz(payload->>'completedAt') as ts
    from public.intensive_sessions
    where user_id = uid
      and payload->>'stage' = '6'
    union all
    select public.safe_timestamptz(rev->>'reviewedAt') as ts
    from public.intensive_sessions
    cross join lateral jsonb_array_elements(
      case
        when jsonb_typeof(payload->'listeningReviews') = 'array' then payload->'listeningReviews'
        else '[]'::jsonb
      end
    ) as rev
    where user_id = uid
    union all
    select public.safe_timestamptz(payload->>'submittedAt') as ts
    from public.vocabulary_sessions
    where user_id = uid
      and payload->>'status' = 'submitted'
    union all
    select public.safe_timestamptz(payload->>'occurredAt') as ts
    from public.vocabulary_reviews
    where user_id = uid
    union all
    select public.safe_timestamptz(payload->>'occurredAt') as ts
    from public.vocabulary_activities
    where user_id = uid
  ),
  activity_buckets as (
    select distinct
      to_char(
        to_timestamp(floor(extract(epoch from ts)::double precision / 900.0) * 900.0) at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS"Z"'
      ) as iso_ts
    from raw_activity
    where ts is not null
      and ts >= cutoff
  )
  select jsonb_build_object(
    'profile', (
      select jsonb_build_object('settings', settings, 'active_plan_id', active_plan_id, 'reviewed_at', reviewed_at)
      from public.profiles
      where id = uid
    ),
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'payload', payload) order by id)
      from own
      where coalesce((options->>'full')::boolean, false)
        or payload->>'status' is null
        or payload->>'status' not in ('completed', 'skipped')
        or payload->>'dateKey' >= today
        or id in (select id from anchors)
        or id = (select active_plan_id from public.profiles where id = uid)
    ), '[]'::jsonb),
    'historyCount', (
      select count(*)
      from own
      where payload->>'status' in ('completed', 'skipped')
        and payload->>'archivedAt' is null
    ),
    'planStamp', public.planning_state_stamp(),
    'studyActivityDates', coalesce((
      select jsonb_agg(iso_ts order by iso_ts desc)
      from activity_buckets
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function public.load_planning_history(options jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  result jsonb;
  page_size integer := least(100, greatest(1, coalesce((options->>'limit')::integer, 20)));
  page_offset integer := greatest(0, coalesce((options->>'offset')::integer, 0));
  view_status text := coalesce(options->>'status', 'all');
  target_id text := nullif(options->>'targetId', '');
begin
  if uid is null then
    raise exception 'Sign in to load planning history';
  end if;
  if view_status not in ('all', 'completed', 'skipped', 'system', 'archived') then
    raise exception 'Invalid history status';
  end if;
  with filtered as materialized (
    select id, payload
    from public.plans
    where user_id = uid
      and payload->>'status' in ('completed', 'skipped')
      and case view_status
        when 'archived' then payload->>'archivedAt' is not null
        when 'system' then payload->>'archivedAt' is null and payload->>'skipReason' in ('merged-review', 'no-longer-due', 'replanned-learning')
        when 'skipped' then payload->>'archivedAt' is null and payload->>'status' = 'skipped' and coalesce(payload->>'skipReason', '') not in ('merged-review', 'no-longer-due', 'replanned-learning')
        when 'completed' then payload->>'archivedAt' is null and payload->>'status' = 'completed'
        else payload->>'archivedAt' is null
      end
      and (coalesce(options->>'skill', 'all') = 'all' or payload->>'skill' = options->>'skill')
      and (coalesce(options->>'origin', 'all') = 'all' or coalesce(payload->>'origin', 'automatic') = options->>'origin')
      and (coalesce(options->>'reason', 'all') = 'all' or payload->>'skipReason' = options->>'reason')
      and (coalesce(options->>'from', '') = '' or payload->>'dateKey' >= options->>'from')
      and (coalesce(options->>'to', '') = '' or payload->>'dateKey' <= options->>'to')
      and (not coalesce((options->>'skippedOnly')::boolean, false) or payload->>'status' = 'skipped')
  ),
  ranked as materialized (
    select *,
      row_number() over (
        order by payload->>'dateKey' desc,
          case when payload->>'order' ~ '^-?[0-9]+([.][0-9]+)?$' then (payload->>'order')::numeric else 0 end desc,
          id desc
      ) - 1 as position
    from filtered
  ),
  bounds as (
    select coalesce(
      (select (position / page_size) * page_size from ranked where id = target_id),
      least(page_offset, greatest(0, ((select count(*) from ranked) - 1) / page_size * page_size))
    ) as start
  )
  select jsonb_build_object(
    'total', (select count(*) from ranked),
    'offset', (select start from bounds),
    'planStamp', public.planning_state_stamp(),
    'targetArchived', (
      target_id is not null
      and exists (
        select 1
        from public.plans
        where user_id = uid
          and id = target_id
          and payload->>'status' in ('completed', 'skipped')
          and payload->>'archivedAt' is not null
      )
    ),
    'ids', case
      when coalesce((options->>'allIds')::boolean, false)
        then coalesce((select jsonb_agg(id order by position) from ranked), '[]'::jsonb)
      else null
    end,
    'plans', case
      when coalesce((options->>'allIds')::boolean, false) then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object('id', id, 'payload', payload) order by position)
        from ranked, bounds
        where position >= start and position < start + page_size
      ), '[]'::jsonb)
    end
  ) into result;
  return result;
end;
$$;

revoke all on function public.planning_state_stamp(), public.load_planning_workspace(jsonb), public.load_planning_history(jsonb) from public, anon;
grant execute on function public.planning_state_stamp(), public.load_planning_workspace(jsonb), public.load_planning_history(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. neutral_vocabulary_json fast-path & trigger skip GUC
-- ---------------------------------------------------------------------------

create or replace function public.neutral_vocabulary_json(value jsonb, field_name text default '')
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  result jsonb;
  item record;
  text_value text;
  next_value jsonb;
begin
  if field_name = any(array['sourceRecord', 'sourceReports', 'record', 'reports', 'answers', 'responses']) then
    return value;
  end if;

  if jsonb_typeof(value) in ('object', 'array')
    and field_name <> all(array['units', 'booksById', 'unitsById', 'membershipsById'])
    and (
      value::text !~ '(guixue:|guixue%3A|starter:|import-enrollment:|guixue-progress:|/vocabulary|"[0-9]+")'
      or (
        value::text !~ '"(bookId|unitId|parentId|membershipId|sourceId|returnTo|href|units|booksById|unitsById|membershipsById)"[[:space:]]*:|"id"[[:space:]]*:[[:space:]]*"(guixue:|import-enrollment:|guixue-progress:)|"type"[[:space:]]*:[[:space:]]*"wordbook"'
        and value::text !~ '/vocabulary[^"]*(guixue|starter|[?&](bookId|unitId)=[0-9]|/(wordbooks|groups)/[0-9])'
      )
    ) then
    return value;
  end if;

  if jsonb_typeof(value) = 'array' then
    select coalesce(jsonb_agg(public.neutral_vocabulary_json(v, field_name) order by n), '[]')
      into result
    from jsonb_array_elements(value) with ordinality as a(v, n);
    return result;
  elsif jsonb_typeof(value) = 'object' then
    result := '{}';
    for item in select key, val from jsonb_each(value) as e(key, val) loop
      if jsonb_typeof(item.val) in ('object', 'array')
        or item.key = any(array['bookId', 'unitId', 'parentId', 'membershipId', 'sourceId', 'returnTo', 'href', 'origin']) then
        next_value := public.neutral_vocabulary_json(item.val, item.key);
      else
        next_value := item.val;
      end if;
      if item.key = 'id' and jsonb_typeof(item.val) = 'string' then
        text_value := item.val #>> '{}';
        if text_value like 'guixue:%' and exists(select 1 from public.vocabulary_identity_aliases where old_id = text_value and kind in ('membership', 'book'))
          or (value ? 'bookId' and (value ? 'kind' or value ? 'parentId'))
          or field_name = 'units'
          or value ->> 'type' = 'wordbook'
          or text_value like 'import-enrollment:%'
          or text_value like 'guixue-progress:%' then
          next_value := to_jsonb(
            public.neutral_vocabulary_id(
              text_value,
              case when field_name = 'units' or value ? 'bookId' and (value ? 'kind' or value ? 'parentId') then 'unit' else null end
            )
          );
        end if;
      end if;
      result := result || jsonb_build_object(
        case when field_name = any(array['booksById', 'unitsById', 'membershipsById']) then public.neutral_vocabulary_id(item.key) else item.key end,
        next_value
      );
    end loop;
    return result;
  elsif jsonb_typeof(value) = 'string' then
    text_value := value #>> '{}';
    if field_name = 'bookId' then
      return to_jsonb(public.neutral_vocabulary_id(text_value, 'book'));
    elsif field_name = any(array['unitId', 'parentId']) then
      return to_jsonb(public.neutral_vocabulary_id(text_value, 'unit'));
    elsif field_name = any(array['sourceId', 'membershipId']) then
      return to_jsonb(public.neutral_vocabulary_id(text_value, 'membership'));
    elsif field_name = any(array['returnTo', 'href', 'origin']) then
      return to_jsonb(public.neutral_vocabulary_route(text_value));
    end if;
  end if;
  return value;
end;
$$;

create or replace function public.neutral_vocabulary_batch(batch jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  result jsonb;
  list_row record;
  changes jsonb;
  rows jsonb;
begin
  if batch is null or jsonb_typeof(batch) is distinct from 'object' then
    return batch;
  end if;

  result := public.neutral_vocabulary_json(batch);
  if jsonb_typeof(result -> 'lists') is distinct from 'object' then
    return result;
  end if;

  for list_row in select key, value from jsonb_each(result -> 'lists') loop
    changes := list_row.value;
    if jsonb_typeof(changes) = 'object' and jsonb_typeof(changes -> 'deletes') = 'array' then
      select coalesce(
        jsonb_agg(
          case
            when jsonb_typeof(v) = 'string' and list_row.key in ('wordbookEnrollments', 'wordbookProgress')
              then to_jsonb(public.neutral_vocabulary_id(v #>> '{}'))
            else v
          end
        ),
        '[]'
      ) into rows
      from jsonb_array_elements(changes -> 'deletes') a(v);
      result := jsonb_set(result, array['lists', list_row.key, 'deletes'], rows);
    end if;

    if list_row.key in ('wordbookEnrollments', 'wordbookProgress') then
      rows := case when jsonb_typeof(changes) = 'array' then changes when jsonb_typeof(changes) = 'object' then changes -> 'upserts' else null end;
      if jsonb_typeof(rows) = 'array' then
        select coalesce(
          jsonb_agg(
            case
              when jsonb_typeof(v) = 'object' and jsonb_typeof(v -> 'id') = 'string'
                then jsonb_set(v, '{id}', to_jsonb(public.neutral_vocabulary_id(v ->> 'id')))
              else v
            end
          ),
          '[]'
        ) into rows
        from jsonb_array_elements(rows) a(v);
        result := jsonb_set(
          result,
          case when jsonb_typeof(changes) = 'array' then array['lists', list_row.key] else array['lists', list_row.key, 'upserts'] end,
          rows
        );
      end if;
    end if;
  end loop;
  return result;
end;
$$;

create or replace function public.normalize_vocabulary_write()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_setting('fieldbook.neutral_vocabulary_normalized', true) = 'on' then
    return new;
  end if;

  if tg_table_name = 'profiles' then
    new.settings := public.neutral_vocabulary_json(new.settings);
    return new;
  end if;

  new.payload := public.neutral_vocabulary_json(new.payload);
  if tg_table_name = any(array['wordbook_enrollments', 'wordbook_progress', 'wordbooks', 'wordbook_units', 'wordbook_memberships']) then
    new.id := public.neutral_vocabulary_id(
      new.id,
      case tg_table_name
        when 'wordbook_units' then 'unit'
        when 'wordbooks' then 'book'
        when 'wordbook_memberships' then 'membership'
        else null
      end
    );
    if new.payload ? 'id' then
      new.payload := jsonb_set(new.payload, '{id}', to_jsonb(new.id));
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Bounded workspace_commit_receipts TTL pruning
-- ---------------------------------------------------------------------------

create or replace function public.prune_workspace_commit_receipts(
  retention interval default interval '30 days',
  batch_limit integer default 1000
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_count integer;
  effective_limit integer := greatest(1, least(coalesce(batch_limit, 1000), 10000));
begin
  with expired as (
    select ctid
    from public.workspace_commit_receipts
    where committed_at < now() - coalesce(retention, interval '30 days')
    order by committed_at asc
    limit effective_limit
  )
  delete from public.workspace_commit_receipts r
  using expired e
  where r.ctid = e.ctid;

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke all on function public.prune_workspace_commit_receipts(interval, integer) from public, anon, authenticated;
grant execute on function public.prune_workspace_commit_receipts(interval, integer) to service_role;

create or replace function public._prune_own_expired_workspace_receipts()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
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

revoke all on function public._prune_own_expired_workspace_receipts() from public, anon;
grant execute on function public._prune_own_expired_workspace_receipts() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Canonical SECURITY INVOKER commit RPCs & drop internal helper functions
-- ---------------------------------------------------------------------------

create or replace function public.workspace_vocabulary_timestamp(batch jsonb)
returns timestamptz
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  committed_at timestamptz;
  prior_at timestamptz;
  list_key text;
  table_name text;
  rows jsonb;
begin
  if uid is null then
    raise exception 'Sign in to save vocabulary';
  end if;
  if batch is null or jsonb_typeof(batch) is distinct from 'object' then
    raise exception 'Invalid vocabulary batch';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(uid::text || ':workspace', 0));
  committed_at := clock_timestamp();
  for list_key, table_name in select * from (values
    ('vocabulary', 'vocabulary'),
    ('vocabularyStates', 'vocabulary_states'),
    ('wordbookProgress', 'wordbook_progress'),
    ('wordbookEnrollments', 'wordbook_enrollments')
  ) as mutable_collections(collection_key, collection_table) loop
    rows := case
      when jsonb_typeof(batch -> 'lists' -> list_key) = 'array' then batch -> 'lists' -> list_key
      else '[]'::jsonb
    end;
    if jsonb_array_length(rows) > 0 then
      execute format(
        'select max(updated_at) from public.%I where user_id = $1 and id = any(array(select value ->> ''id'' from jsonb_array_elements($2)))',
        table_name
      ) into prior_at using uid, rows;
      committed_at := greatest(committed_at, prior_at);
    end if;
  end loop;
  return committed_at;
end;
$$;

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
  profile_mutated boolean := false;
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
    profile_mutated := true;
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

  if profile_mutated or plans_mutated then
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
    case when has_baseline_stamp then next_stamp else null end
  );

  perform public._prune_own_expired_workspace_receipts();
  perform set_config('fieldbook.neutral_vocabulary_normalized', '', true);
  perform set_config('fieldbook.plan_revision_bumped', '', true);

  return jsonb_build_object('id', operation_id, 'alreadyCommitted', false)
    || case when has_baseline_stamp then jsonb_build_object('planStamp', next_stamp) else '{}'::jsonb end;
end;
$$;

create or replace function public.commit_vocabulary_import(batch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  normalized_batch jsonb;
  batch_id text;
  batch_payload jsonb;
  client_updated_at timestamptz;
  committed_at timestamptz;
  list_key text;
  table_name text;
  list_rows jsonb;
  filtered_rows jsonb;
  conflict_id text;
  immutable boolean;
begin
  if uid is null then
    raise exception 'Sign in to import vocabulary';
  end if;
  if batch is null
    or jsonb_typeof(batch) is distinct from 'object'
    or jsonb_typeof(batch -> 'id') is distinct from 'string'
    or coalesce(length(batch ->> 'id'), 0) = 0 then
    raise exception 'An import batch id is required';
  end if;
  if nullif(batch ->> 'updatedAt', '') is null then
    raise exception 'Import timestamp is required';
  end if;
  client_updated_at := (batch ->> 'updatedAt')::timestamptz;
  if client_updated_at is null or not isfinite(client_updated_at) then
    raise exception 'Import timestamp is required';
  end if;

  normalized_batch := public.neutral_vocabulary_batch(batch);
  batch_id := normalized_batch ->> 'id';
  batch_payload := normalized_batch -> 'importBatch';
  if jsonb_typeof(normalized_batch -> 'lists') is distinct from 'object'
    or jsonb_typeof(batch_payload) is distinct from 'object'
    or batch_payload ->> 'id' is distinct from batch_id then
    raise exception 'Invalid vocabulary import payload';
  end if;

  for list_key in select jsonb_object_keys(normalized_batch -> 'lists') loop
    if not list_key = any(array[
      'vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews',
      'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularyImportBatches'
    ]) then
      raise exception 'Unknown vocabulary collection: %', list_key;
    end if;
  end loop;
  foreach list_key in array array[
    'vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews',
    'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularyImportBatches'
  ] loop
    if jsonb_typeof(normalized_batch -> 'lists' -> list_key) is distinct from 'array' then
      raise exception 'Vocabulary collection must be an array: %', list_key;
    end if;
  end loop;

  committed_at := public.workspace_vocabulary_timestamp(normalized_batch);
  if committed_at is null or not isfinite(committed_at) then
    raise exception 'Import timestamp is required';
  end if;

  -- Serialize retries of the same account/batch, including overlapping browser requests.
  perform pg_advisory_xact_lock(hashtextextended(uid::text || ':' || batch_id, 0));
  if exists (select 1 from public.vocabulary_import_batches where user_id = uid and id = batch_id) then
    return jsonb_build_object('id', batch_id, 'alreadyCommitted', true);
  end if;

  perform set_config('fieldbook.neutral_vocabulary_normalized', 'on', true);

  foreach list_key in array array[
    'vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews',
    'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularyImportBatches'
  ] loop
    table_name := case list_key
      when 'vocabularyStates' then 'vocabulary_states'
      when 'vocabularyEvidence' then 'vocabulary_evidence'
      when 'vocabularyReviews' then 'vocabulary_reviews'
      when 'vocabularyActivities' then 'vocabulary_activities'
      when 'wordbookProgress' then 'wordbook_progress'
      when 'wordbookEnrollments' then 'wordbook_enrollments'
      when 'vocabularyImportBatches' then 'vocabulary_import_batches'
      else 'vocabulary'
    end;
    immutable := list_key = any(array['vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities', 'vocabularyImportBatches']);
    list_rows := normalized_batch -> 'lists' -> list_key;

    if exists (
      select 1
      from jsonb_array_elements(list_rows) as e(val)
      where jsonb_typeof(e.val) is distinct from 'object'
        or coalesce(length(e.val ->> 'id'), 0) = 0
        or jsonb_typeof(e.val -> 'payload') is distinct from 'object'
        or (e.val -> 'payload' ->> 'id') is distinct from (e.val ->> 'id')
    ) then
      raise exception 'Invalid row in vocabulary collection: %', list_key;
    end if;

    if list_key = 'vocabularyImportBatches' then
      if exists (
        select 1
        from jsonb_array_elements(list_rows) as e(val)
        where (e.val ->> 'id') = batch_id
          and (e.val -> 'payload') is distinct from batch_payload
      ) then
        raise exception 'Import batch does not match its row';
      end if;
      select coalesce(jsonb_agg(e.val order by e.ord), '[]'::jsonb)
        into filtered_rows
      from jsonb_array_elements(list_rows) with ordinality as e(val, ord)
      where (e.val ->> 'id') is distinct from batch_id;
    else
      filtered_rows := list_rows;
    end if;

    if jsonb_array_length(filtered_rows) > 0 then
      if immutable then
        select u.id into conflict_id
        from (
          select distinct on (e.val ->> 'id')
            e.val ->> 'id' as id,
            e.val -> 'payload' as payload
          from jsonb_array_elements(filtered_rows) with ordinality as e(val, ord)
          order by e.val ->> 'id', e.ord asc
        ) first_u
        join (
          select distinct on (e.val ->> 'id')
            e.val ->> 'id' as id,
            e.val -> 'payload' as payload
          from jsonb_array_elements(filtered_rows) with ordinality as e(val, ord)
          order by e.val ->> 'id', e.ord desc
        ) u on u.id = first_u.id
        where u.payload is distinct from first_u.payload
        limit 1;
        if conflict_id is not null then
          raise exception 'Vocabulary history row already exists with different content: %', conflict_id;
        end if;

        execute format(
          'select u.id
           from (
             select distinct on (e.val ->> ''id'')
               e.val ->> ''id'' as id,
               e.val -> ''payload'' as payload
             from jsonb_array_elements($2) with ordinality as e(val, ord)
             order by e.val ->> ''id'', e.ord asc
           ) u
           join public.%I t on t.user_id = $1 and t.id = u.id
           where t.payload is distinct from u.payload
           limit 1',
          table_name
        ) into conflict_id using uid, filtered_rows;
        if conflict_id is not null then
          raise exception 'Vocabulary history row already exists with different content: %', conflict_id;
        end if;

        execute format(
          'insert into public.%I (user_id, id, payload, updated_at)
           select distinct on (e.val ->> ''id'')
             $1, e.val ->> ''id'', e.val -> ''payload'', $3
           from jsonb_array_elements($2) with ordinality as e(val, ord)
           order by e.val ->> ''id'', e.ord asc
           on conflict (user_id, id) do nothing',
          table_name
        ) using uid, filtered_rows, committed_at;
      else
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
                 updated_at = excluded.updated_at
             where public.%I.updated_at <= excluded.updated_at',
          table_name, table_name
        ) using uid, filtered_rows, committed_at;
      end if;
    end if;
  end loop;

  insert into public.vocabulary_import_batches (user_id, id, payload, updated_at)
  values (uid, batch_id, batch_payload, committed_at);

  perform set_config('fieldbook.neutral_vocabulary_normalized', '', true);
  return jsonb_build_object('id', batch_id, 'alreadyCommitted', false);
end;
$$;

create or replace function public.commit_vocabulary_session(batch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  normalized_batch jsonb;
  session_id text;
  session_payload jsonb;
  existing_payload jsonb;
  client_updated_at timestamptz;
  committed_at timestamptz;
  list_key text;
  table_name text;
  list_rows jsonb;
  bad_row_id text;
  immutable boolean;
begin
  if uid is null then
    raise exception 'Sign in to save vocabulary practice';
  end if;
  if batch is null
    or jsonb_typeof(batch) is distinct from 'object'
    or jsonb_typeof(batch -> 'id') is distinct from 'string'
    or coalesce(length(batch ->> 'id'), 0) = 0 then
    raise exception 'A vocabulary session id is required';
  end if;
  if nullif(batch ->> 'updatedAt', '') is null then
    raise exception 'Session timestamp is required';
  end if;
  client_updated_at := (batch ->> 'updatedAt')::timestamptz;
  if client_updated_at is null or not isfinite(client_updated_at) then
    raise exception 'Session timestamp is required';
  end if;

  normalized_batch := public.neutral_vocabulary_batch(batch);
  session_id := normalized_batch ->> 'id';
  session_payload := normalized_batch -> 'session';
  if jsonb_typeof(normalized_batch -> 'lists') is distinct from 'object'
    or jsonb_typeof(session_payload) is distinct from 'object'
    or session_payload ->> 'id' is distinct from session_id
    or session_payload ->> 'status' is distinct from 'submitted'
    or jsonb_typeof(session_payload -> 'summary') is distinct from 'object' then
    raise exception 'Invalid completed vocabulary session';
  end if;

  for list_key in select jsonb_object_keys(normalized_batch -> 'lists') loop
    if not list_key = any(array[
      'vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews',
      'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularySessions'
    ]) then
      raise exception 'Unknown vocabulary session collection: %', list_key;
    end if;
  end loop;
  foreach list_key in array array[
    'vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews',
    'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularySessions'
  ] loop
    if jsonb_typeof(normalized_batch -> 'lists' -> list_key) is distinct from 'array' then
      raise exception 'Vocabulary session collection must be an array: %', list_key;
    end if;
  end loop;

  committed_at := public.workspace_vocabulary_timestamp(normalized_batch);
  if committed_at is null or not isfinite(committed_at) then
    raise exception 'Session timestamp is required';
  end if;

  -- A deterministic account/session id serializes overlapping retries.
  perform pg_advisory_xact_lock(hashtextextended(uid::text || ':vocabulary-session:' || session_id, 0));
  select payload into existing_payload
  from public.vocabulary_sessions
  where user_id = uid and id = session_id;
  if existing_payload is not null then
    if existing_payload is distinct from session_payload then
      raise exception 'Vocabulary session already exists with different content: %', session_id;
    end if;
    return jsonb_build_object('id', session_id, 'alreadyCommitted', true);
  end if;

  perform set_config('fieldbook.neutral_vocabulary_normalized', 'on', true);

  foreach list_key in array array[
    'vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews',
    'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularySessions'
  ] loop
    table_name := case list_key
      when 'vocabulary' then 'vocabulary'
      when 'vocabularyStates' then 'vocabulary_states'
      when 'vocabularyEvidence' then 'vocabulary_evidence'
      when 'vocabularyReviews' then 'vocabulary_reviews'
      when 'vocabularyActivities' then 'vocabulary_activities'
      when 'wordbookProgress' then 'wordbook_progress'
      when 'wordbookEnrollments' then 'wordbook_enrollments'
      when 'vocabularySessions' then 'vocabulary_sessions'
    end;
    immutable := list_key = any(array['vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities', 'vocabularySessions']);
    list_rows := normalized_batch -> 'lists' -> list_key;

    if exists (
      select 1
      from jsonb_array_elements(list_rows) as e(val)
      where jsonb_typeof(e.val) is distinct from 'object'
        or jsonb_typeof(e.val -> 'id') is distinct from 'string'
        or coalesce(length(e.val ->> 'id'), 0) = 0
        or jsonb_typeof(e.val -> 'payload') is distinct from 'object'
        or (e.val -> 'payload' ->> 'id') is distinct from (e.val ->> 'id')
    ) then
      raise exception 'Invalid row in vocabulary session collection: %', list_key;
    end if;

    if list_key = 'vocabularySessions' then
      if exists (
        select 1
        from jsonb_array_elements(list_rows) as e(val)
        where (e.val ->> 'id') is distinct from session_id
          or (e.val -> 'payload') is distinct from session_payload
      ) then
        raise exception 'Vocabulary session does not match its row';
      end if;
      continue;
    end if;

    if list_key = any(array['vocabularyEvidence', 'vocabularyReviews']) then
      select e.val ->> 'id' into bad_row_id
      from jsonb_array_elements(list_rows) with ordinality as e(val, ord)
      where (e.val -> 'payload' ->> 'sessionId') is not null
        and (e.val -> 'payload' ->> 'sessionId') is distinct from session_id
      order by e.ord asc
      limit 1;
      if bad_row_id is not null then
        raise exception 'Vocabulary history row belongs to a different session: %', bad_row_id;
      end if;
    end if;

    if jsonb_array_length(list_rows) > 0 then
      if immutable then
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
                 updated_at = excluded.updated_at',
          table_name
        ) using uid, list_rows, committed_at;
      else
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
                 updated_at = excluded.updated_at
             where public.%I.updated_at <= excluded.updated_at',
          table_name, table_name
        ) using uid, list_rows, committed_at;
      end if;
    end if;
  end loop;

  insert into public.vocabulary_sessions (user_id, id, payload, updated_at)
  values (uid, session_id, session_payload, committed_at);

  perform set_config('fieldbook.neutral_vocabulary_normalized', '', true);
  return jsonb_build_object('id', session_id, 'alreadyCommitted', false);
end;
$$;

drop function if exists public.commit_workspace_changes_rows(jsonb);
drop function if exists public.commit_workspace_changes_neutral_rows(jsonb);
drop function if exists public.commit_vocabulary_import_rows(jsonb);
drop function if exists public.commit_vocabulary_import_neutral_rows(jsonb);
drop function if exists public.commit_vocabulary_session_rows(jsonb);
drop function if exists public.commit_vocabulary_session_neutral_rows(jsonb);

revoke all on function
  public.workspace_vocabulary_timestamp(jsonb),
  public.commit_workspace_changes(jsonb),
  public.commit_vocabulary_import(jsonb),
  public.commit_vocabulary_session(jsonb)
from public, anon;

grant execute on function
  public.workspace_vocabulary_timestamp(jsonb),
  public.commit_workspace_changes(jsonb),
  public.commit_vocabulary_import(jsonb),
  public.commit_vocabulary_session(jsonb)
to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. RLS (select auth.uid()) InitPlan consolidation & keep_newer_row() hardening
-- ---------------------------------------------------------------------------

create or replace function public.keep_newer_row()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;
  end if;
  return new;
end;
$$;

drop policy if exists own on public.profiles;
drop policy if exists profiles_own on public.profiles;
create policy profiles_own on public.profiles
  for all to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists own on public.lexicon;
drop policy if exists lexicon_own on public.lexicon;
drop policy if exists lexicon_legacy_read on public.lexicon;
create policy lexicon_legacy_read on public.lexicon
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'sessions', 'drafts', 'assessments', 'errors', 'plans', 'stories',
    'vocabulary', 'vocabulary_states', 'vocabulary_evidence', 'vocabulary_reviews',
    'vocabulary_activities', 'wordbook_progress', 'wordbook_enrollments', 'vocabulary_import_batches'
  ] loop
    execute format('drop policy if exists own on public.%I', table_name);
    execute format('drop policy if exists %I on public.%I', table_name || '_own', table_name);
    execute format(
      'create policy %I on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      table_name || '_own',
      table_name
    );
  end loop;
end;
$$;

do $$
begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists recordings_select_own on storage.objects;
    drop policy if exists recordings_insert_own on storage.objects;
    drop policy if exists recordings_update_own on storage.objects;
    drop policy if exists recordings_delete_own on storage.objects;

    create policy recordings_select_own on storage.objects
      for select to authenticated
      using (
        bucket_id = 'recordings'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );

    create policy recordings_insert_own on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'recordings'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );

    create policy recordings_update_own on storage.objects
      for update to authenticated
      using (
        bucket_id = 'recordings'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      )
      with check (
        bucket_id = 'recordings'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );

    create policy recordings_delete_own on storage.objects
      for delete to authenticated
      using (
        bucket_id = 'recordings'
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Composite JSONB expression indexes
-- ---------------------------------------------------------------------------

create index if not exists vocabulary_sessions_status_submitted_idx
  on public.vocabulary_sessions (user_id, (payload ->> 'status'), (payload ->> 'submittedAt'));

create index if not exists vocabulary_sessions_plan_id_idx
  on public.vocabulary_sessions (user_id, (payload ->> 'planId'));

create index if not exists vocabulary_sessions_origin_idx
  on public.vocabulary_sessions (user_id, ((payload -> 'sourceSnapshot') ->> 'origin'));

create index if not exists plans_status_date_idx
  on public.plans (user_id, (payload ->> 'status'), (payload ->> 'dateKey'));

create index if not exists workspace_commit_receipts_committed_at_idx
  on public.workspace_commit_receipts (committed_at);
