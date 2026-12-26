// Isolated PostgreSQL verification for Phase 2 SQL & RLS consolidation.
// No Supabase connection or credentials are used.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');

const MIGRATION_DIR = path.resolve(__dirname, '../../supabase/migrations');
const PHASE2_MIGRATION = '20261208120000_phase2_sql_and_rls_consolidation.sql';
const M1_MIGRATION = '20261215120000_plan_revision_and_trigger_hardening.sql';
const HEX32 = /^[a-f0-9]{32}$/;

const LEGACY_16_TABLES = [
  'profiles',
  'lexicon',
  'sessions',
  'drafts',
  'assessments',
  'errors',
  'plans',
  'stories',
  'vocabulary',
  'vocabulary_states',
  'vocabulary_evidence',
  'vocabulary_reviews',
  'vocabulary_activities',
  'wordbook_progress',
  'wordbook_enrollments',
  'vocabulary_import_batches',
];

async function bootstrapSchema(db, { withStorage = false } = {}) {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema public, auth to authenticated, service_role;

    create function public.keep_newer_row() returns trigger language plpgsql as $$
    begin
      if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
        return null;
      end if;
      return new;
    end;
    $$;

    create function public.handle_new_user()
    returns trigger
    language plpgsql
    security definer
    set search_path = public
    as $$
    begin
      insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
      return new;
    end;
    $$;

    create table public.profiles(
      id uuid primary key references auth.users(id) on delete cascade,
      settings jsonb not null default '{}'::jsonb,
      active_plan_id text,
      reviewed_at timestamptz,
      updated_at timestamptz not null default now()
    );
    alter table public.profiles enable row level security;
    create policy profiles_own on public.profiles for all to authenticated
      using (id = auth.uid()) with check (id = auth.uid());
    revoke all on table public.profiles from anon;
    grant select, insert, update, delete on table public.profiles to authenticated;
    grant all on table public.profiles to service_role;
    create trigger keep_newer before update on public.profiles
      for each row execute function public.keep_newer_row();
  `);

  for (const table of ['writing_questions', 'speaking_topics', 'speaking_samples']) {
    await db.exec(`
      create table public.${table}(id text primary key, payload jsonb not null default '{}'::jsonb);
      alter table public.${table} enable row level security;
      create policy ${table}_read on public.${table} for select to authenticated using (true);
      revoke all on table public.${table} from anon, authenticated;
      grant select on table public.${table} to authenticated;
      grant all on table public.${table} to service_role;
    `);
  }

  for (const table of ['sessions', 'drafts', 'assessments', 'lexicon', 'errors', 'plans', 'stories']) {
    await db.exec(`
      create table public.${table}(
        user_id uuid not null references auth.users(id) on delete cascade,
        id text not null,
        payload jsonb not null default '{}'::jsonb,
        updated_at timestamptz not null default now(),
        primary key(user_id, id)
      );
      alter table public.${table} enable row level security;
      create policy ${table}_own on public.${table} for all to authenticated
        using (user_id = auth.uid()) with check (user_id = auth.uid());
      revoke all on table public.${table} from anon, authenticated;
      grant select, insert, update, delete on table public.${table} to authenticated;
      grant all on table public.${table} to service_role;
      create trigger keep_newer before update on public.${table}
        for each row execute function public.keep_newer_row();
    `);
  }

  for (const table of ['exam_attempts', 'intensive_sessions']) {
    await db.exec(`
      create table public.${table}(
        user_id uuid not null references auth.users(id) on delete cascade,
        id text not null check (length(id) > 0),
        payload jsonb not null check (jsonb_typeof(payload) = 'object' and payload ->> 'id' is not distinct from id),
        updated_at timestamptz not null default now(),
        primary key(user_id, id)
      );
      alter table public.${table} enable row level security;
      create policy ${table}_own on public.${table} for all to authenticated
        using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
      revoke all on table public.${table} from anon, authenticated;
      grant select, insert, update, delete on table public.${table} to authenticated;
      grant all on table public.${table} to service_role;
      create trigger keep_newer before update on public.${table}
        for each row execute function public.keep_newer_row();
    `);
  }

  if (withStorage) {
    await db.exec(`
      create schema storage;
      create table storage.buckets(id text primary key, name text, public boolean);
      create table storage.objects(id serial primary key, bucket_id text, name text, owner uuid);
      alter table storage.objects enable row level security;
      create function storage.foldername(name text) returns text[] language sql immutable as $$
        select string_to_array(name, '/')
      $$;
      grant usage on schema storage to authenticated, service_role;
      grant select, insert, update, delete on storage.objects to authenticated;
      create policy recordings_select_own on storage.objects for select to authenticated
        using (bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);
      create policy recordings_insert_own on storage.objects for insert to authenticated
        with check (bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);
      create policy recordings_update_own on storage.objects for update to authenticated
        using (bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);
      create policy recordings_delete_own on storage.objects for delete to authenticated
        using (bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);
      create policy exam_assets_authenticated_read on storage.objects for select to authenticated
        using (bucket_id = 'exam-assets');
    `);
  }

  const prePhase2Migrations = [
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
  for (const migration of prePhase2Migrations) {
    await db.exec(fs.readFileSync(path.join(MIGRATION_DIR, migration), 'utf8'));
  }
}

async function main() {
  const phase2Path = path.join(MIGRATION_DIR, PHASE2_MIGRATION);
  assert.ok(fs.existsSync(phase2Path), `Missing migration: ${PHASE2_MIGRATION}`);
  const phase2Sql = fs.readFileSync(phase2Path, 'utf8');
  const m1Path = path.join(MIGRATION_DIR, M1_MIGRATION);
  assert.ok(fs.existsSync(m1Path), `Missing migration: ${M1_MIGRATION}`);
  const m1Sql = fs.readFileSync(m1Path, 'utf8');

  // 1a. Idempotency without storage.objects (to_regclass('storage.objects') guard)
  const db = new PGlite();
  try {
    await bootstrapSchema(db, { withStorage: false });
    await db.exec(phase2Sql);
    await db.exec(phase2Sql);
    await db.exec(m1Sql);
    await db.exec(m1Sql);

    // 2. All 6 internal *_rows / *_neutral_rows helper functions must be dropped.
    const droppedHelpers = [
      'public.commit_workspace_changes_rows(jsonb)',
      'public.commit_workspace_changes_neutral_rows(jsonb)',
      'public.commit_vocabulary_import_rows(jsonb)',
      'public.commit_vocabulary_import_neutral_rows(jsonb)',
      'public.commit_vocabulary_session_rows(jsonb)',
      'public.commit_vocabulary_session_neutral_rows(jsonb)',
    ];
    for (const sig of droppedHelpers) {
      const reg = (await db.query('select to_regprocedure($1) as value', [sig])).rows[0].value;
      assert.equal(reg, null, `Expected dropped helper function ${sig}`);
    }

    // 3. profiles.plan_revision + planning_state_stamp() + PT409 + missing-profile first commit
    const revCol = (await db.query(`
      select data_type, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public' and table_name = 'profiles' and column_name = 'plan_revision'
    `)).rows[0];
    assert.ok(revCol, 'profiles.plan_revision column must exist');
    assert.equal(revCol.is_nullable, 'NO');

    const account = '00000000-0000-0000-0000-000000000001';
    const other = '00000000-0000-0000-0000-000000000002';
    const freshUser = '00000000-0000-0000-0000-000000000003';
    await db.exec(`insert into auth.users values ('${account}'), ('${other}'), ('${freshUser}');`);

    // Test missing-profile first commit as freshUser
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${freshUser}';`);
    const missingProfileStampBefore = (await db.query('select public.planning_state_stamp() as value')).rows[0].value;
    assert.match(missingProfileStampBefore, HEX32);
    const firstCommit = await db.query('select public.commit_workspace_changes($1::jsonb) as value', [JSON.stringify({
      id: 'fresh-commit-1',
      lists: { plans: { upserts: [{ id: 'p-fresh-1', payload: { id: 'p-fresh-1', status: 'pending', dateKey: '2026-12-08' } }], deletes: [] } },
      profile: { settings: { activeSkill: 'writing' }, activePlanId: 'p-fresh-1', reviewedAt: null },
    })]);
    assert.equal(firstCommit.rows[0].value.alreadyCommitted, false);
    assert.match(firstCommit.rows[0].value.planStamp || '', HEX32);
    const firstCommitReplay = await db.query('select public.commit_workspace_changes($1::jsonb) as value', [JSON.stringify({
      id: 'fresh-commit-1',
      lists: { plans: { upserts: [{ id: 'p-fresh-1', payload: { id: 'p-fresh-1', status: 'pending', dateKey: '2026-12-08' } }], deletes: [] } },
      profile: { settings: { activeSkill: 'writing' }, activePlanId: 'p-fresh-1', reviewedAt: null },
    })]);
    assert.equal(firstCommitReplay.rows[0].value.alreadyCommitted, true);
    assert.equal(firstCommitReplay.rows[0].value.planStamp, firstCommit.rows[0].value.planStamp);
    const missingProfileStampAfter = (await db.query('select public.planning_state_stamp() as value')).rows[0].value;
    assert.match(missingProfileStampAfter, HEX32);
    assert.notEqual(missingProfileStampAfter, missingProfileStampBefore);
    assert.equal(firstCommit.rows[0].value.planStamp, missingProfileStampAfter);

    // Test load_planning_workspace & load_planning_history return matching 32-hex stamp
    const ws1 = (await db.query('select public.load_planning_workspace($1::jsonb) as value', [JSON.stringify({ today: '2026-12-08' })])).rows[0].value;
    assert.match(ws1.planStamp || ws1.stamp || '', HEX32);
    assert.equal(ws1.planStamp || ws1.stamp, missingProfileStampAfter);
    const hist1 = (await db.query('select public.load_planning_history($1::jsonb) as value', [JSON.stringify({})])).rows[0].value;
    assert.match(hist1.planStamp || hist1.stamp || '', HEX32);
    assert.equal(hist1.planStamp || hist1.stamp, missingProfileStampAfter);

    // Single-tab sequence: profile-only commit does NOT bump plan_revision, so subsequent baselined plan commit succeeds
    const revBeforeProfileOnly = Number((await db.query('select plan_revision from public.profiles where id = $1', [freshUser])).rows[0].plan_revision);
    const profileOnlyCommit = await db.query('select public.commit_workspace_changes($1::jsonb) as value', [JSON.stringify({
      id: 'fresh-profile-only-1',
      lists: {},
      profile: { settings: { activeSkill: 'reading' }, activePlanId: 'p-fresh-1', reviewedAt: null },
      baseline: { profile: ws1.profile ? { settings: ws1.profile.settings, activePlanId: ws1.profile.active_plan_id, reviewedAt: ws1.profile.reviewed_at } : null },
    })]);
    assert.equal(profileOnlyCommit.rows[0].value.alreadyCommitted, false);
    assert.equal(profileOnlyCommit.rows[0].value.planStamp, undefined);
    const revAfterProfileOnly = Number((await db.query('select plan_revision from public.profiles where id = $1', [freshUser])).rows[0].plan_revision);
    assert.equal(revAfterProfileOnly, revBeforeProfileOnly, 'profile-only commit must NOT bump plan_revision');
    assert.equal((await db.query('select public.planning_state_stamp() as value')).rows[0].value, ws1.planStamp);

    const baselinedPlanCommit = await db.query('select public.commit_workspace_changes($1::jsonb) as value', [JSON.stringify({
      id: 'fresh-plan-after-profile-1',
      lists: { plans: { upserts: [{ id: 'p-fresh-after-profile', payload: { id: 'p-fresh-after-profile', status: 'pending', dateKey: '2026-12-08' } }], deletes: [] } },
      baseline: { planStamp: ws1.planStamp, plans: { 'p-fresh-after-profile': null } },
    })]);
    assert.equal(baselinedPlanCommit.rows[0].value.alreadyCommitted, false);
    assert.match(baselinedPlanCommit.rows[0].value.planStamp || '', HEX32);
    assert.notEqual(baselinedPlanCommit.rows[0].value.planStamp, ws1.planStamp);
    const stampAfterBaselinedPlan = (await db.query('select public.planning_state_stamp() as value')).rows[0].value;
    assert.equal(baselinedPlanCommit.rows[0].value.planStamp, stampAfterBaselinedPlan);

    // Intervening unbaselined plans write bumps plan_revision & changes planning_state_stamp() -> stale baseline rejects with PT409
    const revBeforeWrite = Number((await db.query('select plan_revision from public.profiles where id = $1', [freshUser])).rows[0].plan_revision);
    await db.query('insert into public.plans (user_id, id, payload) values ($1, $2, $3::jsonb)', [
      freshUser,
      'p-unbaselined',
      JSON.stringify({ id: 'p-unbaselined', status: 'pending', dateKey: '2026-12-08' }),
    ]);
    const revAfterInsert = Number((await db.query('select plan_revision from public.profiles where id = $1', [freshUser])).rows[0].plan_revision);
    assert.ok(revAfterInsert > revBeforeWrite, 'plans INSERT trigger must bump plan_revision');
    const stampAfterWrite = (await db.query('select public.planning_state_stamp() as value')).rows[0].value;
    assert.match(stampAfterWrite, HEX32);
    assert.notEqual(stampAfterWrite, missingProfileStampAfter);

    await assert.rejects(
      () => db.query('select public.commit_workspace_changes($1::jsonb)', [JSON.stringify({
        id: 'stale-stamp-commit',
        lists: { plans: { upserts: [{ id: 'p-fresh-2', payload: { id: 'p-fresh-2', status: 'pending' } }], deletes: [] } },
        baseline: { planStamp: stampAfterBaselinedPlan },
      })]),
      err => { assert.equal(err.code, 'PT409'); return true; },
    );

    // Updating & deleting plans also bumps plan_revision
    await db.query(`update public.plans set payload = jsonb_set(payload, '{status}', '"completed"'::jsonb) where id = 'p-unbaselined'`);
    const revAfterUpdate = Number((await db.query('select plan_revision from public.profiles where id = $1', [freshUser])).rows[0].plan_revision);
    assert.ok(revAfterUpdate > revAfterInsert, 'plans UPDATE trigger must bump plan_revision');
    await db.query(`delete from public.plans where id = 'p-unbaselined'`);
    const revAfterDelete = Number((await db.query('select plan_revision from public.profiles where id = $1', [freshUser])).rows[0].plan_revision);
    assert.ok(revAfterDelete > revAfterUpdate, 'plans DELETE trigger must bump plan_revision');

    // delete_own_account() statement-level plans trigger safety when plans rows exist
    await db.query('select public.delete_own_account()');
    await db.exec('reset role;');
    assert.equal((await db.query('select count(*)::int as n from auth.users where id = $1', [freshUser])).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int as n from public.plans where user_id = $1', [freshUser])).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int as n from public.profiles where id = $1', [freshUser])).rows[0].n, 0);

    // 4. neutral_vocabulary_json parity & "origin"-only skip + GUC resets across multi-statement tx
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${account}';`);

    const originOnlyCanonical = {
      id: 'vs-origin-canonical',
      status: 'submitted',
      submittedAt: '2026-12-08T00:00:00Z',
      sourceSnapshot: {
        kind: 'wordbook',
        origin: '/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/learn',
      },
    };
    const originNormalized = (await db.query('select public.neutral_vocabulary_json($1::jsonb) as value', [JSON.stringify(originOnlyCanonical)])).rows[0].value;
    assert.deepEqual(originNormalized, originOnlyCanonical);

    const legacyCases = [
      [{ id: '10174', bookId: 'guixue:10174', unitId: '21795', text: '21795' }, { id: '10174', bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-01-group-01', text: '21795' }],
      [{ id: '21953', bookId: 'guixue:10177', kind: 'group' }, { id: 'ielts-listening-essentials-chapter-01-group-06', bookId: 'ielts-listening-essentials', kind: 'group' }],
      [{ unitId: 'starter:10174' }, { unitId: 'ielts-vocabulary-editorial-starter' }],
      [{ id: 'import-enrollment:guixue:10174', bookId: 'guixue:10174' }, { id: 'import-enrollment:ielts-vocabulary', bookId: 'ielts-vocabulary' }],
      [{ returnTo: '/vocabulary/wordbooks/guixue%3A10174/groups/21795/learn?bookId=guixue%3A10174&unitId=21795' }, { returnTo: '/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/learn?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-01-group-01' }],
    ];
    for (const [input, expected] of legacyCases) {
      const actual = (await db.query('select public.neutral_vocabulary_json($1::jsonb) as value', [JSON.stringify(input)])).rows[0].value;
      assert.deepEqual(actual, expected);
    }

    // Multi-statement transaction GUC reset checks for all 3 commit RPCs
    await db.exec('begin;');
    await db.query('select public.commit_workspace_changes($1::jsonb)', [JSON.stringify({
      id: 'guc-ws-1',
      lists: {
        plans: { upserts: [{ id: 'p-guc', payload: { id: 'p-guc', status: 'pending', dateKey: '2026-12-08' } }], deletes: [] },
        vocabulary: { upserts: [{ id: 'word-guc', payload: { id: 'word-guc', bookId: 'guixue:10174', unitId: '21795' } }], deletes: [] },
      },
    })]);
    const gucWs = (await db.query(`
      select
        coalesce(current_setting('fieldbook.neutral_vocabulary_normalized', true), '') as norm,
        coalesce(current_setting('fieldbook.plan_revision_bumped', true), '') as rev
    `)).rows[0];
    assert.equal(gucWs.norm, '');
    assert.equal(gucWs.rev, '');
    await db.exec('commit;');

    await db.exec('begin;');
    await db.query('select public.commit_vocabulary_session($1::jsonb)', [JSON.stringify({
      id: 'guc-vs-1',
      updatedAt: '2026-12-08T01:00:00Z',
      session: {
        id: 'guc-vs-1',
        mode: 'learn',
        status: 'submitted',
        submittedAt: '2026-12-08T01:00:00Z',
        planId: 'p-guc',
        summary: { total: 0, correct: 0, incorrect: 0, pending: 0 },
        sourceSnapshot: { origin: '/vocabulary/wordbooks/guixue%3A10174/groups/21795/learn' },
      },
      lists: {
        vocabulary: [],
        vocabularyStates: [],
        vocabularyEvidence: [],
        vocabularyReviews: [],
        vocabularyActivities: [],
        wordbookProgress: [],
        wordbookEnrollments: [],
        vocabularySessions: [{
          id: 'guc-vs-1',
          payload: {
            id: 'guc-vs-1',
            mode: 'learn',
            status: 'submitted',
            submittedAt: '2026-12-08T01:00:00Z',
            planId: 'p-guc',
            summary: { total: 0, correct: 0, incorrect: 0, pending: 0 },
            sourceSnapshot: { origin: '/vocabulary/wordbooks/guixue%3A10174/groups/21795/learn' },
          },
        }],
      },
    })]);
    const gucVs = (await db.query(`
      select
        coalesce(current_setting('fieldbook.neutral_vocabulary_normalized', true), '') as norm,
        coalesce(current_setting('fieldbook.plan_revision_bumped', true), '') as rev
    `)).rows[0];
    assert.equal(gucVs.norm, '');
    assert.equal(gucVs.rev, '');
    await db.exec('commit;');

    await db.exec('begin;');
    await db.query('select public.commit_vocabulary_import($1::jsonb)', [JSON.stringify({
      id: 'guc-imp-1',
      updatedAt: '2026-12-08T02:00:00Z',
      importBatch: { id: 'guc-imp-1' },
      lists: {
        vocabulary: [{ id: 'imp-word-1', payload: { id: 'imp-word-1', bookId: 'guixue:10174', unitId: '21795' } }],
        vocabularyStates: [],
        vocabularyEvidence: [],
        vocabularyReviews: [],
        vocabularyActivities: [],
        wordbookProgress: [],
        wordbookEnrollments: [],
        vocabularyImportBatches: [{ id: 'guc-imp-1', payload: { id: 'guc-imp-1' } }],
      },
    })]);
    const gucImp = (await db.query(`
      select
        coalesce(current_setting('fieldbook.neutral_vocabulary_normalized', true), '') as norm,
        coalesce(current_setting('fieldbook.plan_revision_bumped', true), '') as rev
    `)).rows[0];
    assert.equal(gucImp.norm, '');
    assert.equal(gucImp.rev, '');
    await db.exec('commit;');

    // 5. Up-front jsonb_typeof(batch) = 'object' rejection, isfinite(...) rejection, and keep_newer_row() search_path + skip older update
    for (const badBatch of ['[]', 'null', '"hello"', '123']) {
      await assert.rejects(() => db.query(`select public.commit_workspace_changes($1::jsonb)`, [badBatch]));
      await assert.rejects(() => db.query(`select public.commit_vocabulary_session($1::jsonb)`, [badBatch]));
      await assert.rejects(() => db.query(`select public.commit_vocabulary_import($1::jsonb)`, [badBatch]));
    }

    for (const inf of ['infinity', '-infinity']) {
      await assert.rejects(() => db.query('select public.commit_workspace_changes($1::jsonb)', [JSON.stringify({
        id: `inf-ws-profile-${inf}`,
        lists: {},
        profile: { settings: {}, activePlanId: null, reviewedAt: inf },
      })]));
      await assert.rejects(() => db.query('select public.commit_workspace_changes($1::jsonb)', [JSON.stringify({
        id: `inf-ws-${inf}`,
        lists: { sessions: { upserts: [{ id: 's-inf', payload: { id: 's-inf' }, updatedAt: inf }], deletes: [] } },
      })]));
      await assert.rejects(() => db.query('select public.commit_vocabulary_session($1::jsonb)', [JSON.stringify({
        id: `inf-vs-${inf}`,
        updatedAt: inf,
        session: { id: `inf-vs-${inf}`, mode: 'learn', status: 'submitted' },
        lists: {
          vocabulary: [], vocabularyStates: [], vocabularyEvidence: [], vocabularyReviews: [],
          vocabularyActivities: [], wordbookProgress: [], wordbookEnrollments: [], vocabularySessions: [],
        },
      })]));
      await assert.rejects(() => db.query('select public.commit_vocabulary_import($1::jsonb)', [JSON.stringify({
        id: `inf-imp-${inf}`,
        updatedAt: inf,
        importBatch: { id: `inf-imp-${inf}` },
        lists: {
          vocabulary: [], vocabularyStates: [], vocabularyEvidence: [], vocabularyReviews: [],
          vocabularyActivities: [], wordbookProgress: [], wordbookEnrollments: [],
          vocabularyImportBatches: [{ id: `inf-imp-${inf}`, payload: { id: `inf-imp-${inf}` } }],
        },
      })]));
    }

    const keepNewerProc = (await db.query(`
      select proconfig from pg_proc where oid = 'public.keep_newer_row()'::regprocedure
    `)).rows[0];
    assert.ok(Array.isArray(keepNewerProc.proconfig) && keepNewerProc.proconfig.some(c => /^search_path\s*=\s*public$/i.test(c)), `Expected keep_newer_row search_path=public, got ${JSON.stringify(keepNewerProc.proconfig)}`);

    await db.query(`
      insert into public.sessions (user_id, id, payload, updated_at)
      values ($1, 'kn-1', '{"id":"kn-1","v":2}'::jsonb, '2026-12-08T10:00:00Z')
    `, [account]);
    await db.query(`
      update public.sessions set payload = '{"id":"kn-1","v":1}'::jsonb, updated_at = '2026-12-08T09:00:00Z'
      where user_id = $1 and id = 'kn-1'
    `, [account]);
    assert.equal((await db.query(`select payload->>'v' as v from public.sessions where id = 'kn-1'`)).rows[0].v, '2');
    await db.query(`
      update public.sessions set payload = '{"id":"kn-1","v":3}'::jsonb, updated_at = '2026-12-08T11:00:00Z'
      where user_id = $1 and id = 'kn-1'
    `, [account]);
    assert.equal((await db.query(`select payload->>'v' as v from public.sessions where id = 'kn-1'`)).rows[0].v, '3');

    // 6. InitPlan (select auth.uid()) cross-account RLS isolation across all 16 legacy tables
    const policies = (await db.query(`
      select tablename, policyname, qual, with_check
      from pg_policies
      where schemaname = 'public' and tablename = any($1::text[])
      order by tablename, policyname
    `, [LEGACY_16_TABLES])).rows;
    const seenTables = new Set(policies.map(p => p.tablename));
    for (const t of LEGACY_16_TABLES) {
      assert.ok(seenTables.has(t), `Missing RLS policy on ${t}`);
    }
    for (const p of policies) {
      assert.match(p.qual || '', /select\s+auth\.uid\(\)/i, `Policy ${p.tablename}.${p.policyname} qual must use (select auth.uid()) InitPlan: ${p.qual}`);
      if (p.with_check !== null) {
        assert.match(p.with_check, /select\s+auth\.uid\(\)/i, `Policy ${p.tablename}.${p.policyname} with_check must use (select auth.uid()) InitPlan: ${p.with_check}`);
      }
    }

    // Seed account row in every one of the 16 legacy tables (as service_role where lexicon/immutable)
    await db.exec('reset role;');
    await db.query(`insert into public.profiles (id, settings) values ($1, '{"owner":"account"}'::jsonb) on conflict (id) do update set settings = excluded.settings`, [account]);
    for (const t of LEGACY_16_TABLES.filter(name => name !== 'profiles')) {
      await db.query(`
        insert into public.${t} (user_id, id, payload)
        values ($1, $2, $3::jsonb)
        on conflict (user_id, id) do nothing
      `, [account, `rls-${t}`, JSON.stringify({ id: `rls-${t}` })]);
    }

    // Verify account can read own lexicon row and cannot mutate lexicon directly
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${account}';`);
    assert.equal((await db.query(`select count(*)::int as n from public.lexicon where id = 'rls-lexicon'`)).rows[0].n, 1);
    await assert.rejects(() => db.query(`insert into public.lexicon (user_id, id, payload) values ($1, 'lex-bad', '{}'::jsonb)`, [account]));

    // Verify other user cannot read/insert/update/delete account's rows across all 16 legacy tables
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${other}';`);
    assert.equal((await db.query('select count(*)::int as n from public.profiles where id = $1', [account])).rows[0].n, 0);
    await assert.rejects(() => db.query(`insert into public.profiles (id, settings) values ($1, '{}'::jsonb)`, [account]));
    await db.query(`update public.profiles set settings = '{"hijack":true}'::jsonb where id = $1`, [account]);
    await db.query(`delete from public.profiles where id = $1`, [account]);

    for (const t of LEGACY_16_TABLES.filter(name => name !== 'profiles')) {
      assert.equal((await db.query(`select count(*)::int as n from public.${t} where user_id = $1`, [account])).rows[0].n, 0, `${t} leaked cross-account rows`);
      await assert.rejects(
        () => db.query(`insert into public.${t} (user_id, id, payload) values ($1, $2, $3::jsonb)`, [account, `hijack-${t}`, JSON.stringify({ id: `hijack-${t}` })]),
        `Expected RLS/permission denial inserting into ${t} for another user`,
      );
      if (t !== 'lexicon') {
        await db.query(`update public.${t} set payload = '{"hijack":true}'::jsonb where user_id = $1`, [account]);
      }
      if (!['lexicon', 'vocabulary_evidence', 'vocabulary_reviews', 'vocabulary_activities', 'vocabulary_import_batches'].includes(t)) {
        await db.query(`delete from public.${t} where user_id = $1`, [account]);
      }
    }
    await db.exec('reset role;');
    assert.equal((await db.query('select settings->>\'owner\' as owner from public.profiles where id = $1', [account])).rows[0].owner, 'account');

    // 7. Composite JSONB indexes + EXPLAIN index/bitmap-index scan + REVOKE prune_workspace_commit_receipts + bounded per-user expired receipt TTL pruning
    const expectedIndexes = [
      'plans_status_date_idx',
      'vocabulary_sessions_origin_idx',
      'vocabulary_sessions_plan_id_idx',
      'vocabulary_sessions_status_submitted_idx',
      'workspace_commit_receipts_committed_at_idx',
      'workspace_commit_receipts_user_committed_at_idx',
    ];
    const actualIndexes = (await db.query(`
      select indexname from pg_indexes
      where schemaname = 'public' and indexname = any($1::text[])
      order by indexname
    `, [expectedIndexes])).rows.map(r => r.indexname);
    assert.deepEqual(actualIndexes, expectedIndexes);

    // Seed rows and verify EXPLAIN uses Index Scan / Index Only Scan / Bitmap Index Scan
    for (let i = 0; i < 40; i += 1) {
      await db.query(`
        insert into public.vocabulary_sessions (user_id, id, payload)
        values ($1, $2, $3::jsonb)
      `, [
        account,
        `idx-vs-${i}`,
        JSON.stringify({
          id: `idx-vs-${i}`,
          status: 'submitted',
          submittedAt: `2026-12-${String((i % 28) + 1).padStart(2, '0')}T10:00:00Z`,
          planId: `plan-${i % 5}`,
          summary: { total: 1, correct: 1, incorrect: 0, pending: 0 },
          sourceSnapshot: { origin: i % 3 === 0 ? '/vocabulary/wordbooks/ielts-vocabulary' : '/vocabulary/review' },
        }),
      ]);
      await db.query(`
        insert into public.plans (user_id, id, payload)
        values ($1, $2, $3::jsonb)
      `, [
        account,
        `idx-plan-${i}`,
        JSON.stringify({ id: `idx-plan-${i}`, status: i % 2 === 0 ? 'completed' : 'pending', dateKey: `2026-12-${String((i % 28) + 1).padStart(2, '0')}` }),
      ]);
    }
    await db.exec('analyze public.vocabulary_sessions; analyze public.plans;');

    const explainPlan = async (sql, params, expectedIndex) => {
      await db.exec('begin; set local enable_seqscan = off;');
      const rows = (await db.query(`explain ${sql}`, params)).rows.map(r => r['QUERY PLAN']).join('\n');
      await db.exec('commit;');
      assert.match(rows, /Index Scan|Index Only Scan|Bitmap Index Scan/, `Expected index scan for query:\n${sql}\nGot:\n${rows}`);
      if (expectedIndex) {
        assert.match(rows, new RegExp(expectedIndex), `Expected index ${expectedIndex} in EXPLAIN plan:\n${rows}`);
      }
    };
    await explainPlan(
      `select id from public.vocabulary_sessions where user_id = $1 and (payload ->> 'status') = 'submitted' order by (payload ->> 'submittedAt') desc limit 10`,
      [account],
      'vocabulary_sessions_status_submitted_idx',
    );
    await explainPlan(
      `select id from public.vocabulary_sessions where user_id = $1 and (payload ->> 'planId') = 'plan-1'`,
      [account],
      'vocabulary_sessions_plan_id_idx',
    );
    await explainPlan(
      `select id from public.vocabulary_sessions where user_id = $1 and ((payload -> 'sourceSnapshot') ->> 'origin') = '/vocabulary/wordbooks/ielts-vocabulary'`,
      [account],
      'vocabulary_sessions_origin_idx',
    );
    await explainPlan(
      `select id from public.plans where user_id = $1 and (payload ->> 'status') = 'completed' and (payload ->> 'dateKey') >= '2026-12-01'`,
      [account],
      'plans_status_date_idx',
    );

    // REVOKE on global prune_workspace_commit_receipts(interval, integer) from authenticated/anon
    const hasAuthPriv = (await db.query(`
      select has_function_privilege('authenticated', 'public.prune_workspace_commit_receipts(interval, integer)', 'EXECUTE') as v
    `)).rows[0].v;
    const hasAnonPriv = (await db.query(`
      select has_function_privilege('anon', 'public.prune_workspace_commit_receipts(interval, integer)', 'EXECUTE') as v
    `)).rows[0].v;
    assert.equal(hasAuthPriv, false);
    assert.equal(hasAnonPriv, false);

    // Seed expired (>30 days) and fresh receipts across account and other
    for (let i = 0; i < 250; i += 1) {
      await db.query(`
        insert into public.workspace_commit_receipts (user_id, id, payload_hash, committed_at)
        values ($1, $2, $2, now() - interval '31 days')
      `, [account, `expired-acct-${i}`]);
    }
    for (let i = 0; i < 2; i += 1) {
      await db.query(`
        insert into public.workspace_commit_receipts (user_id, id, payload_hash, committed_at)
        values ($1, $2, $2, now() - interval '5 days')
      `, [account, `fresh-acct-${i}`]);
      await db.query(`
        insert into public.workspace_commit_receipts (user_id, id, payload_hash, committed_at)
        values ($1, $2, $2, now() - interval '31 days')
      `, [other, `expired-other-${i}`]);
    }
    await db.exec('analyze public.workspace_commit_receipts;');
    await explainPlan(
      `select id from public.workspace_commit_receipts where committed_at < now() - interval '30 days' limit 100`,
      [],
      'workspace_commit_receipts_committed_at_idx',
    );

    const noiseUser = '00000000-0000-0000-0000-000000000004';
    await db.exec(`insert into auth.users values ('${noiseUser}');`);
    for (let i = 0; i < 300; i += 1) {
      await db.query(`
        insert into public.workspace_commit_receipts (user_id, id, payload_hash, committed_at)
        values ($1, $2, $2, now() - interval '32 days')
      `, [noiseUser, `expired-noise-${i}`]);
    }
    await db.exec('analyze public.workspace_commit_receipts;');
    await explainPlan(
      `select ctid from public.workspace_commit_receipts where user_id = $1 and committed_at < now() - interval '30 days' order by committed_at asc limit 100`,
      [account],
      'workspace_commit_receipts_user_committed_at_idx',
    );
    await db.query('delete from auth.users where id = $1', [noiseUser]);
    await db.exec('analyze public.workspace_commit_receipts;');

    // Trigger EXECUTE privilege hardening across all 5 trigger functions
    const triggerFns = [
      'public.bump_plans_revision_on_upsert()',
      'public.bump_plans_revision_on_delete()',
      'public.handle_new_user()',
      'public.keep_newer_row()',
      'public.keep_vocabulary_history()',
    ];
    for (const fn of triggerFns) {
      for (const role of ['public', 'anon', 'authenticated']) {
        const hasPriv = (await db.query(
          'select has_function_privilege($1, $2, $3) as v',
          [role, fn, 'EXECUTE'],
        )).rows[0].v;
        assert.equal(hasPriv, false, `Expected ${role} NOT to have EXECUTE on ${fn}`);
      }
    }

    // Private receipt-pruning isolation & caller guard
    const publicPruneProc = (await db.query(
      "select to_regprocedure('public._prune_own_expired_workspace_receipts()') as value",
    )).rows[0].value;
    assert.equal(publicPruneProc, null, 'public._prune_own_expired_workspace_receipts() must be dropped');

    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${account}';`);
    await assert.rejects(() => db.query(`select public.prune_workspace_commit_receipts(interval '30 days', 100)`));
    await assert.rejects(
      () => db.query('select private._prune_own_expired_workspace_receipts()'),
      /Unauthorized workspace receipt prune/i,
    );

    // Confirm immutable_history trigger still fires for authenticated even without direct EXECUTE grant
    await db.query(`insert into public.vocabulary_reviews (user_id, id, payload) values ($1, 'imm-trig-1', '{"id":"imm-trig-1","v":1}'::jsonb)`, [account]);
    await assert.rejects(
      () => db.query(`update public.vocabulary_reviews set payload = '{"id":"imm-trig-1","v":2}'::jsonb where user_id = $1 and id = 'imm-trig-1'`, [account]),
      /Vocabulary history is immutable/i,
    );

    await db.query('select public.commit_workspace_changes($1::jsonb)', [JSON.stringify({ id: 'prune-trigger-1', lists: {} })]);
    const countAccountExpired = async () => (await db.query(`
      select count(*)::int as n from public.workspace_commit_receipts
      where user_id = $1 and id like 'expired-acct-%'
    `, [account])).rows[0].n;
    const afterFirstPrune = await countAccountExpired();
    assert.ok(afterFirstPrune > 0 && afterFirstPrune < 250, `Expected bounded per-commit pruning (0 < remaining < 250), got ${afterFirstPrune}`);

    // Subsequent commits finish pruning account's expired receipts while preserving fresh & other-user receipts
    for (let step = 0; step < 5 && (await countAccountExpired()) > 0; step += 1) {
      await db.query('select public.commit_workspace_changes($1::jsonb)', [JSON.stringify({ id: `prune-trigger-${step + 2}`, lists: {} })]);
    }
    assert.equal(await countAccountExpired(), 0);
    assert.equal((await db.query(`select count(*)::int as n from public.workspace_commit_receipts where user_id = $1 and id like 'fresh-acct-%'`, [account])).rows[0].n, 2);

    await db.exec('reset role;');
    assert.equal((await db.query(`select count(*)::int as n from public.workspace_commit_receipts where user_id = $1 and id like 'expired-other-%'`, [other])).rows[0].n, 2);
  } finally {
    await db.close();
  }

  // 1b. With storage.objects present: verify storage.objects InitPlan policies + idempotency + delete_own_account()
  const dbWithStorage = new PGlite();
  try {
    await bootstrapSchema(dbWithStorage, { withStorage: true });
    await dbWithStorage.exec(phase2Sql);
    await dbWithStorage.exec(phase2Sql);
    await dbWithStorage.exec(m1Sql);
    await dbWithStorage.exec(m1Sql);

    const storagePolicies = (await dbWithStorage.query(`
      select policyname, qual, with_check
      from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and policyname like 'recordings_%_own'
      order by policyname
    `)).rows;
    assert.equal(storagePolicies.length, 4);
    for (const p of storagePolicies) {
      const expr = p.qual || p.with_check || '';
      assert.match(expr, /select\s+auth\.uid\(\)/i, `storage.objects.${p.policyname} must use (select auth.uid()) InitPlan: ${expr}`);
    }

    const storageUser = '00000000-0000-0000-0000-000000000009';
    await dbWithStorage.exec(`insert into auth.users values ('${storageUser}');`);
    await dbWithStorage.query(`insert into public.profiles (id) values ($1)`, [storageUser]);
    await dbWithStorage.query(`insert into public.plans (user_id, id, payload) values ($1, 'p-del', '{"id":"p-del","status":"pending"}'::jsonb)`, [storageUser]);
    await dbWithStorage.exec(`set role authenticated; set request.jwt.claim.sub = '${storageUser}';`);
    await dbWithStorage.query('select public.delete_own_account()');
    await dbWithStorage.exec('reset role;');
    assert.equal((await dbWithStorage.query('select count(*)::int as n from auth.users where id = $1', [storageUser])).rows[0].n, 0);
    assert.equal((await dbWithStorage.query('select count(*)::int as n from public.plans where user_id = $1', [storageUser])).rows[0].n, 0);
    await require('./account-deletion-sql.cjs')(dbWithStorage);
  } finally {
    await dbWithStorage.close();
  }

  console.log('phase2-sql verification passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
