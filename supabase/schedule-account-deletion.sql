-- Install after the migration, Edge Function and Vault entries are ready.
-- Run as the database administrator. The cron command contains no credentials.
-- A worker must keep checking in for new confirmations to be accepted.
begin;

create or replace function private.dispatch_account_deletions()
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  project_url text;
  worker_secret text;
  delivery bigint;
begin
  select decrypted_secret into project_url from vault.decrypted_secrets
    where name = 'fieldbook_supabase_url';
  select decrypted_secret into worker_secret from vault.decrypted_secrets
    where name = 'fieldbook_deletion_worker_secret';
  if project_url is null or project_url !~ '^https://[a-z0-9-]+[.]supabase[.]co/?$'
    or nullif(btrim(worker_secret), '') is null then
    raise exception 'Configure the account deletion worker in Vault';
  end if;
  select net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/process-account-deletion',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-deletion-worker', worker_secret),
    body := '{"sweep":true}'::jsonb,
    timeout_milliseconds := 60000
  ) into delivery;
  return delivery;
end;
$$;
revoke all on function private.dispatch_account_deletions() from public, anon, authenticated, service_role;

-- Dispatch once on commit and replace the named schedule on subsequent installs.
select private.dispatch_account_deletions();
select cron.schedule('fieldbook-account-deletions', '* * * * *',
                     'select private.dispatch_account_deletions()');
commit;
