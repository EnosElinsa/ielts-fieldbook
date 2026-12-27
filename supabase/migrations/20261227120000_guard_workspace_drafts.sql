-- The required second argument makes old servers reject a guarded save.
-- The one-argument RPC remains available to clients released before this migration.
create or replace function public.commit_workspace_changes(batch jsonb, guard_drafts boolean)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  expected jsonb := batch #> '{baseline,drafts}';
  draft_id text;
begin
  if uid is null then
    raise exception 'Sign in to save';
  end if;
  if guard_drafts is distinct from true or jsonb_typeof(expected) is distinct from 'object' then
    raise exception 'Missing draft baseline';
  end if;
  -- The existing RPC acquires this same reentrant transaction lock. Keep the
  -- compare, mixed writes and receipt in a single critical section per owner.
  perform pg_advisory_xact_lock(hashtextextended(uid::text || ':workspace', 0));
  if not exists (
    select 1 from public.workspace_commit_receipts
    where user_id = uid and id = batch ->> 'id'
  ) then
    for draft_id in
      select value ->> 'id' from jsonb_array_elements(batch #> '{drafts,upserts}')
      union
      select value from jsonb_array_elements_text(batch #> '{drafts,deletes}')
    loop
      if not (expected ? draft_id) then
        raise exception 'Missing draft baseline';
      end if;
      if (select payload from public.drafts where user_id = uid and id = draft_id)
        is distinct from nullif(expected -> draft_id, 'null'::jsonb) then
        raise exception 'Draft baseline conflict' using errcode = 'PT409';
      end if;
    end loop;
  end if;
  -- Including the expected payloads in the existing operation hash also
  -- prevents a changed baseline from reusing somebody's earlier receipt.
  return public.commit_workspace_changes(batch);
end;
$$;

revoke all on function public.commit_workspace_changes(jsonb, boolean) from public, anon;
grant execute on function public.commit_workspace_changes(jsonb, boolean) to authenticated, service_role;
