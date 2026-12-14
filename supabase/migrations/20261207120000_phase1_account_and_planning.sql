-- Phase 1 account deletion cleanup (Storage API handles recordings before RPC)
-- and cross-module planning streak / archived target deep-link RPC updates.

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in to delete this account';
  end if;

  delete from auth.users
  where id = uid;
end;
$$;

create or replace function public.safe_timestamptz(raw text)
returns timestamptz
language plpgsql
stable
set search_path = public
as $$
declare
  trimmed text := nullif(btrim(raw), '');
  parsed timestamptz;
begin
  if trimmed is null then
    return null;
  end if;
  parsed := trimmed::timestamptz;
  if not isfinite(parsed) then
    return null;
  end if;
  return parsed;
exception when others then
  return null;
end;
$$;

create or replace function public.load_planning_workspace(options jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  today text := coalesce(options->>'today', current_date::text);
  cutoff timestamptz := now() - interval '405 days';
  result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in to load planning';
  end if;
  perform today::date;
  with own as materialized (
    select id, payload
    from public.plans
    where user_id = auth.uid()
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
    where user_id = auth.uid()
    union all
    select public.safe_timestamptz(payload->>'completedAt') as ts
    from public.exam_attempts
    where user_id = auth.uid()
      and payload->>'status' = 'completed'
    union all
    select public.safe_timestamptz(payload->>'completedAt') as ts
    from public.intensive_sessions
    where user_id = auth.uid()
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
    where user_id = auth.uid()
    union all
    select public.safe_timestamptz(payload->>'submittedAt') as ts
    from public.vocabulary_sessions
    where user_id = auth.uid()
      and payload->>'status' = 'submitted'
    union all
    select public.safe_timestamptz(payload->>'occurredAt') as ts
    from public.vocabulary_reviews
    where user_id = auth.uid()
    union all
    select public.safe_timestamptz(payload->>'occurredAt') as ts
    from public.vocabulary_activities
    where user_id = auth.uid()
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
      where id = auth.uid()
    ),
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'payload', payload) order by id)
      from own
      where coalesce((options->>'full')::boolean, false)
        or payload->>'status' is null
        or payload->>'status' not in ('completed', 'skipped')
        or payload->>'dateKey' >= today
        or id in (select id from anchors)
        or id = (select active_plan_id from public.profiles where id = auth.uid())
    ), '[]'::jsonb),
    'historyCount', (
      select count(*)
      from own
      where payload->>'status' in ('completed', 'skipped')
        and payload->>'archivedAt' is null
    ),
    'planStamp', md5(coalesce((select jsonb_object_agg(id, payload order by id) from own), '{}'::jsonb)::text),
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
  result jsonb;
  page_size integer := least(100, greatest(1, coalesce((options->>'limit')::integer, 20)));
  page_offset integer := greatest(0, coalesce((options->>'offset')::integer, 0));
  view_status text := coalesce(options->>'status', 'all');
  target_id text := nullif(options->>'targetId', '');
begin
  if auth.uid() is null then
    raise exception 'Sign in to load planning history';
  end if;
  if view_status not in ('all', 'completed', 'skipped', 'system', 'archived') then
    raise exception 'Invalid history status';
  end if;
  with filtered as materialized (
    select id, payload
    from public.plans
    where user_id = auth.uid()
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
        where user_id = auth.uid()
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

revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;

revoke all on function public.safe_timestamptz(text), public.load_planning_workspace(jsonb), public.load_planning_history(jsonb) from public, anon;
grant execute on function public.safe_timestamptz(text), public.load_planning_workspace(jsonb), public.load_planning_history(jsonb) to authenticated;
