# Recoverable account deletion

The database records an irreversible confirmation before any recording is removed. The Edge Function works through that request in batches. Closing a tab, losing a response or signing out leaves the request available to the scheduled worker. A failed batch can be retried. **Files already removed cannot be restored by retrying or rolling back a release.**

Local tests use synthetic accounts, PGlite and intercepted HTTP. They do not certify hosted Auth, Storage, Edge routing, Vault or cron delivery. Complete the staging rehearsal before production.

## Rollout order

1. Check the target project, current migration history and [deployment runbook](../deployment.md#release-order). Back up affected private tables and verify the recovery procedure for Storage separately. Keep private material under the ignored release backup directory, restrict access and record the retention deadline. Never use a production account for a rehearsal.
2. Prepare a separate Supabase project with the existing migrations, the private `recordings` bucket, Auth and the `pg_cron`, `pg_net` and Vault extensions. Verify the scheduler's database role can read the required Vault values and call `net.http_post`. Keep the `private` schema outside the Data API exposed schemas.
3. Generate a dedicated random worker secret per environment. Store it in the Edge Function secrets as `ACCOUNT_DELETION_WORKER_SECRET` and in Supabase Vault as `fieldbook_deletion_worker_secret`. Store the matching HTTPS project origin in Vault as `fieldbook_supabase_url`. The dispatcher accepts only the standard `https://<project-ref>.supabase.co` origin. Keep both the service role key and worker secret out of browser builds, shell history, command text and logs.
4. Check the entry point with `deno check --no-lock supabase/functions/process-account-deletion/index.ts`. Deploy `process-account-deletion` to the verified project using the repository's `supabase/config.toml`. Verify the runtime supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Gateway JWT verification is disabled for this function because the scheduled request uses a separate credential. The foreground branch calls Auth with the user's bearer token and matches the returned owner. The scheduled branch requires the matching `x-deletion-worker` header and a body containing only `{"sweep":true}`. Neither branch can register a request.
5. Apply and register [20261226120000](../../supabase/migrations/20261226120000_recoverable_account_deletion.sql) after earlier migrations. It retires direct account deletion and prevents authenticated clients, including old tabs, from removing recordings directly. Normal active accounts must still be able to upload, replace and play their own recordings. A pending or already deleted account cannot upload a new recording. No study-state version change, catalogue import or history rewrite is needed.
6. Run [schedule-account-deletion.sql](../../supabase/schedule-account-deletion.sql) as the database administrator in this project. The script queues one dispatch at commit and installs or replaces the named minute schedule. Verify the first delivery and a subsequent scheduled delivery using the checks below. The SQL transaction alone does not establish HTTP success. A worker check-in older than five minutes blocks new confirmations and leaves existing requests intact.
7. Verify the staging build against this project, complete the rehearsal, then repeat the infrastructure steps in production with separate credentials. Publish the compatible frontend through a reviewed pull request and squash merge to `master` only after the status RPC and scheduled check-ins are available. Cloudflare Pages follows `master`. An earlier client may report a deletion error during the cutover. Refresh it before continuing.

## Operator checks

Run these read-only checks as an administrator. Check the timestamp again after a minute and confirm it advances. Inspect HTTP status and cron execution logs without copying headers, credentials, paths or request bodies.

```sql
select jobname, schedule, active from cron.job
where jobname = 'fieldbook-account-deletions';

select checked_at, now() - checked_at as heartbeat_age
from private.account_deletion_worker;

select count(*) as queued, min(requested_at) as oldest_request,
       count(*) filter (where lease_until > now()) as leased,
       count(*) filter (where failures > 0) as retrying,
       max(attempts) as most_attempts
from private.account_deletion_jobs;

select has_function_privilege('authenticated', 'public.account_deletion_status(uuid)', 'EXECUTE') as can_check,
       has_function_privilege('authenticated', 'public.request_account_deletion(uuid,text)', 'EXECUTE') as can_request,
       has_function_privilege('authenticated', 'public.delete_own_account()', 'EXECUTE') as legacy_delete,
       has_function_privilege('authenticated', 'public.claim_account_deletion(uuid,uuid)', 'EXECUTE') as can_claim,
       has_function_privilege('authenticated', 'private.dispatch_account_deletions()', 'EXECUTE') as can_dispatch;
```

Expect one active minute schedule, a fresh timestamp and privilege results of `true, true, false, false, false`. A fresh heartbeat proves a worker reached the claim RPC. Monitor queue age and failed deliveries separately to detect a job that cannot finish. Protect access to the Vault view and the transient pg_net request queue, which carries the worker header.

## Disposable staging rehearsal

- Use two independently signed-in synthetic accounts. Seed one with nested recording paths spanning multiple 100-object batches and a study history. Keep one control account with its own recording and plan. Verify the ordinary upload, overwrite, download and study save paths first.
- Check that an incorrect email cannot start a request. With scheduling disabled in staging, wait for the heartbeat to expire and verify a new confirmation is refused with recordings and drafts intact. Restore scheduling and observe a fresh heartbeat.
- Confirm the first account using its current email. Interrupt the foreground response after acceptance, reload or open another tab and verify that the existing request resumes without a second confirmation or hydration of writable study state. Close all tabs and observe the scheduled worker finish.
- Verify the target Auth row, private study records, job and recording prefix are gone. Verify the control account still has its data. No personal completion receipt is retained. A still-valid token for the removed owner can read the terminal status to complete local sign-out.
- Repeat with no recordings. Exercise a temporary Storage outage and verify that the job stays queued and resumes when the dependency recovers. Check the worker continues to serve another queued account. Keep only redacted counts and delivery status as release evidence.

## Recovery and rollback

The foreground function handles one batch per call. A scheduled sweep handles up to three. Each claim has a one-minute lease. An interrupted worker yields to waiting jobs after lease expiry. Reported failures back off from one minute up to 32 minutes. An explicit retry can request the same job earlier but cannot take a live lease. The page polls status after an interruption and never automatically repeats an ambiguous confirmation.

If delivery stops, check the schedule, Vault origin, matching worker secret, Edge deployment and service configuration. After repair, run `select private.dispatch_account_deletions()` as the administrator and verify the next heartbeat and queue progress. Rotate both copies of the worker secret together. Reapplying the schedule is safe. Inspect persistent Storage or cascade errors in the restricted environment. A failed final transaction keeps its job. Resolve the underlying dependency and let the worker recheck Storage. Never remove Storage metadata through SQL, clear the job by hand, restore the retired RPC or bypass the final empty check.

To suspend **new** requests during an incident, revoke the authenticated grant on `public.request_account_deletion(uuid,text)` in a reviewed administrative change. Continue servicing accepted requests. Keep the status RPC, worker and recording policies available during frontend rollback. Restore the grant only after verifying the repaired workflow. A build predating the gate cannot reliably describe pending deletion, so prefer a compatible fix or a maintenance screen.

Treat old backups and disconnected device caches as separate retention concerns. Apply the approved expiry rules and reconcile confirmed deletions before making any restored environment accessible. A pre-deletion snapshot may contain removed personal data. Do not reinstate deleted accounts or recordings from that snapshot. Local cleanup only reaches devices that run the client. Browser cancellation stops stale reads and further UI actions, while an already issued Auth change or committed write can still complete.

## Local verification on 26 December 2026

The implementation from `2daf71d2` through `dfeb6196` passed these local checks on Windows. No hosted migration, scheduled job, Edge deployment or production account operation was performed.

| Check | Result |
| --- | --- |
| TypeScript, type safety, ESLint and Deno entry point | Passed |
| Vitest | 19,248 passed across 299 files. One optional comparison was skipped because the independent 460-file archive was unavailable. |
| Production build and bundle budget | Passed. Login JavaScript was 154,466 bytes gzipped. The largest file was the 368,212-byte chart chunk. |
| Dictionary, vocabulary quality, identities and SQL | Passed. SQL checks include repeat installation, simulated cron and Vault, expired leases, queue ordering, recording policies and cascade failure. |
| Production preview CSP and HSTS | Passed in Chromium, Firefox and WebKit |
| Playwright | 201 passed in 46.1 minutes, 67 per engine, with synthetic accounts |

The new 320-pixel deletion view checks keyboard focus, accessible status, heading association and overflow on all three engines. Playwright Firefox 159 repeatedly crashed inside axe on the live page on Windows and on the first Linux CI run. The follow-up test preserves the live interaction assertions and runs the same axe rules on a rendered copy of that document with its styles and without application scripts in Firefox. Chromium and WebKit audit the live page. The existing route audits were unchanged.

The test runner emitted a non-failing jsdom navigation diagnostic. Vite reported that static imports keep `src/domain/assessment.ts` in its current chunk despite some dynamic imports. No changes to the historical vocabulary assets or the study-state schema were required.

## Infrastructure rehearsal and rollout

On 26 December, a disposable local Supabase stack applied all 18 migrations. Three synthetic accounts exercised Auth, the Storage API, the Edge runtime and the actual Postgres policies. The rehearsal checked a wrong email, a stale heartbeat, recording overwrite and download, owner isolation, an empty account and a failed lease. Using the isolated Kong origin for local dispatch, a scheduled sweep finished 102 recordings in two batches. The account, job and recording counts all returned to zero.

Before frontend cutover, the production database and recording backups were verified. The Edge Function was deployed, migration `20261226120000` was applied and registered, and the named schedule was installed. The initial dispatch and three consecutive scheduled checks returned HTTP 200. The production queue was empty. No production account was used for the deletion rehearsal.
