// Isolated PostgreSQL verification for Phase 1 SQL changes; no Supabase connection or credentials are used.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');

async function main() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema public, auth to authenticated;

      -- Simulate Supabase storage.objects + storage.protect_delete blocking direct SQL deletes.
      create schema storage;
      create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
      create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
      create function storage.protect_delete_trigger() returns trigger language plpgsql as $$
      begin
        raise exception 'Direct deletion from storage tables is not allowed (storage.protect_delete)';
      end;
      $$;
      create trigger protect_delete before delete on storage.objects for each row execute function storage.protect_delete_trigger();

      create table public.profiles(id uuid primary key references auth.users(id) on delete cascade, settings jsonb, active_plan_id text, reviewed_at timestamptz, updated_at timestamptz default now());
      alter table public.profiles enable row level security;
      create policy own on public.profiles for all to authenticated using(id=auth.uid()) with check(id=auth.uid());
      grant select,insert,update on public.profiles to authenticated;

      create function public.keep_newer_row() returns trigger language plpgsql as $$ begin
        if tg_op='UPDATE' and new.updated_at<old.updated_at then return null; end if; return new; end; $$;
    `);
    for (const table of ['sessions', 'assessments', 'errors', 'plans', 'stories', 'drafts', 'lexicon', 'exam_attempts', 'intensive_sessions']) {
      await db.exec(`
        create table public.${table}(user_id uuid references auth.users(id) on delete cascade, id text, payload jsonb, updated_at timestamptz default now(), primary key(user_id,id));
        alter table public.${table} enable row level security;
        create policy own on public.${table} for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
        grant select,insert,update,delete on public.${table} to authenticated;
      `);
    }

    const migrationDir = path.resolve(__dirname, '../../supabase/migrations');
    const migrations = [
      '20260926120000_delete_own_account.sql',
      '20261010090000_unified_vocabulary.sql',
      '20261010170000_vocabulary_sessions.sql',
      '20261013120000_workspace_commits.sql',
      '20261013160000_neutral_vocabulary_identities.sql',
      '20261014120000_exam_annotations.sql',
      '20261020120000_planning_conflict_guards.sql',
      '20261020140000_planning_schedule_baseline.sql',
      '20261020220000_planning_history_pages.sql',
      '20261105120000_planning_conflict_http_status.sql',
      '20261116120000_learning_replan_history.sql',
      '20261207120000_phase1_account_and_planning.sql',
    ];
    for (const migration of migrations) {
      await db.exec(fs.readFileSync(path.join(migrationDir, migration), 'utf8'));
    }
    // Verify Phase 1 migration is idempotent when re-executed.
    await db.exec(fs.readFileSync(path.join(migrationDir, '20261207120000_phase1_account_and_planning.sql'), 'utf8'));

    const accountA = '00000000-0000-0000-0000-000000000001';
    const accountB = '00000000-0000-0000-0000-000000000002';
    await db.exec(`insert into auth.users values('${accountA}'),('${accountB}');`);
    await db.exec(`insert into storage.objects(bucket_id, name) values ('recordings', '${accountA}/rec-1.webm'), ('recordings', '${accountB}/rec-2.webm');`);

    // 1. delete_own_account() requires authentication and succeeds without touching storage.objects.
    await db.exec("set role authenticated; set request.jwt.claim.sub='';");
    await assert.rejects(() => db.query('select public.delete_own_account()'), /Sign in to delete this account/);

    await db.exec(`set request.jwt.claim.sub='${accountB}';`);
    await db.query('select public.delete_own_account()');
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from auth.users where id=$1', [accountB])).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int as n from auth.users where id=$1', [accountA])).rows[0].n, 1);

    // 2. load_planning_workspace() returns studyActivityDates across all 6 tables, handles invalid/null dates safely, and preserves planStamp.
    await db.exec(`set role authenticated; set request.jwt.claim.sub='${accountA}';`);
    const recentSessionDate = new Date(Date.now() - 1 * 86400_000).toISOString();
    const recentExamDate = new Date(Date.now() - 2 * 86400_000).toISOString();
    const recentIntensiveDate = new Date(Date.now() - 3 * 86400_000).toISOString();
    const recentIntensiveReviewDate = new Date(Date.now() - 4 * 86400_000).toISOString();
    const recentVocabSessionDate = new Date(Date.now() - 5 * 86400_000).toISOString();
    const recentVocabReviewDate = new Date(Date.now() - 6 * 86400_000).toISOString();
    const recentVocabActivityDate = new Date(Date.now() - 7 * 86400_000).toISOString();
    const ancientDate = '2010-01-01T00:00:00Z';

    await db.query('select public.commit_workspace_changes($1::jsonb)', [JSON.stringify({
      id: 'seed-activity-1',
      lists: {
        sessions: {
          upserts: [
            { id: 's-valid', payload: { id: 's-valid', date: recentSessionDate } },
            { id: 's-invalid-cal', payload: { id: 's-invalid-cal', date: '2026-02-31' } },
            { id: 's-null-date', payload: { id: 's-null-date', date: null } },
            { id: 's-ancient', payload: { id: 's-ancient', date: ancientDate } },
          ],
          deletes: [],
        },
        examAttempts: {
          upserts: [
            { id: 'ea-done', payload: { id: 'ea-done', status: 'completed', completedAt: recentExamDate } },
            { id: 'ea-active', payload: { id: 'ea-active', status: 'active', completedAt: recentExamDate } },
          ],
          deletes: [],
        },
        intensiveSessions: {
          upserts: [
            {
              id: 'is-stage6',
              payload: {
                id: 'is-stage6',
                stage: 6,
                completedAt: recentIntensiveDate,
                listeningReviews: [{ reviewedAt: recentIntensiveReviewDate }, { reviewedAt: '2026-02-30' }],
              },
            },
            {
              id: 'is-bad-reviews',
              payload: {
                id: 'is-bad-reviews',
                stage: 4,
                completedAt: recentIntensiveDate,
                listeningReviews: 'not-an-array',
              },
            },
          ],
          deletes: [],
        },
        vocabularyReviews: {
          upserts: [{ id: 'vr-1', payload: { id: 'vr-1', occurredAt: recentVocabReviewDate } }],
          deletes: [],
        },
        vocabularyActivities: {
          upserts: [{ id: 'va-1', payload: { id: 'va-1', occurredAt: recentVocabActivityDate } }],
          deletes: [],
        },
        plans: {
          upserts: [
            { id: 'plan-archived', payload: { id: 'plan-archived', dateKey: '2026-10-01', status: 'completed', skill: 'writing', origin: 'automatic', archivedAt: '2026-10-02T00:00:00Z' } },
            { id: 'plan-visible', payload: { id: 'plan-visible', dateKey: '2026-10-03', status: 'completed', skill: 'writing', origin: 'automatic' } },
            { id: 'plan-replanned', payload: { id: 'plan-replanned', dateKey: '2026-10-04', status: 'skipped', skipReason: 'replanned-learning', origin: 'automatic' } },
          ],
          deletes: [],
        },
      },
    })]);

    const vocabSessionPayload = {
      id: 'vs-submitted',
      mode: 'dictation',
      status: 'submitted',
      submittedAt: recentVocabSessionDate,
      summary: { total: 0, correct: 0, incorrect: 0, pending: 0, completed: 1 },
      results: [],
    };
    await db.query('select public.commit_vocabulary_session($1::jsonb)', [JSON.stringify({
      id: 'vs-submitted',
      session: vocabSessionPayload,
      updatedAt: recentVocabSessionDate,
      lists: {
        vocabulary: [],
        vocabularyStates: [],
        vocabularyEvidence: [],
        vocabularyReviews: [],
        vocabularyActivities: [],
        wordbookProgress: [],
        wordbookEnrollments: [],
        vocabularySessions: [{ id: 'vs-submitted', payload: vocabSessionPayload }],
      },
    })]);

    const workspace = (await db.query('select public.load_planning_workspace($1) as value', [JSON.stringify({ today: '2026-12-07' })])).rows[0].value;
    assert.match(workspace.planStamp, /^[a-f0-9]{32}$/);
    assert.ok(Array.isArray(workspace.studyActivityDates));
    const activityDays = new Set(workspace.studyActivityDates.map(ts => ts.slice(0, 10)));
    for (const expectedIso of [
      recentSessionDate,
      recentExamDate,
      recentIntensiveDate,
      recentIntensiveReviewDate,
      recentVocabSessionDate,
      recentVocabReviewDate,
      recentVocabActivityDate,
    ]) {
      assert.ok(activityDays.has(expectedIso.slice(0, 10)), `Expected activity date ${expectedIso.slice(0, 10)} in ${JSON.stringify([...activityDays])}`);
    }
    assert.ok(!activityDays.has('2010-01-01'));

    // 3. load_planning_history() preserves replanned-learning in system (excluded from skipped) and reports targetArchived.
    const systemHistory = (await db.query('select public.load_planning_history($1) as value', [JSON.stringify({ status: 'system', reason: 'replanned-learning' })])).rows[0].value;
    assert.equal(systemHistory.plans[0]?.id, 'plan-replanned');
    const skippedHistory = (await db.query('select public.load_planning_history($1) as value', [JSON.stringify({ status: 'skipped', reason: 'replanned-learning' })])).rows[0].value;
    assert.equal(skippedHistory.total, 0);

    const archivedLookup = (await db.query('select public.load_planning_history($1) as value', [JSON.stringify({ targetId: 'plan-archived' })])).rows[0].value;
    assert.equal(archivedLookup.targetArchived, true);
    assert.match(archivedLookup.planStamp, /^[a-f0-9]{32}$/);

    const visibleLookup = (await db.query('select public.load_planning_history($1) as value', [JSON.stringify({ targetId: 'plan-visible' })])).rows[0].value;
    assert.equal(visibleLookup.targetArchived, false);

    const missingLookup = (await db.query('select public.load_planning_history($1) as value', [JSON.stringify({ targetId: 'does-not-exist' })])).rows[0].value;
    assert.equal(missingLookup.targetArchived, false);

    // 4. Cross-account isolation check for load_planning_history targetArchived & workspace.
    await db.exec('reset role');
    const accountC = '00000000-0000-0000-0000-000000000003';
    await db.exec(`insert into auth.users values('${accountC}'); set role authenticated; set request.jwt.claim.sub='${accountC}';`);
    const otherLookup = (await db.query('select public.load_planning_history($1) as value', [JSON.stringify({ targetId: 'plan-archived' })])).rows[0].value;
    assert.equal(otherLookup.targetArchived, false);
    assert.equal(otherLookup.total, 0);
    const otherWorkspace = (await db.query('select public.load_planning_workspace($1) as value', [JSON.stringify({ today: '2026-12-07' })])).rows[0].value;
    assert.deepEqual(otherWorkspace.studyActivityDates, []);

    console.log('Phase 1 SQL checks passed.');
  } finally {
    await db.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
