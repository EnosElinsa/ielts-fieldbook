import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { emptyState, STATE_VERSION } from '../../src/domain/state';

const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];

const makeQuery = () => {
  const chain: Record<string, unknown> = {
    select: () => chain,
    in: () => chain,
    eq: () => chain,
    order: () => chain,
    abortSignal: () => chain,
    range: async () => ({ data: [], error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
  };
  return chain;
};

vi.mock('../../src/lib/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: 'user-1' }, access_token: 'tok-1' } },
        error: null,
      }),
    },
    from: () => makeQuery(),
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      if (name === 'load_planning_workspace') {
        return { abortSignal: () => Promise.resolve({
          data: {
            profile: { settings: { activeSkill: 'writing' }, active_plan_id: null, reviewed_at: null },
            plans: [],
            planStamp: '0123456789abcdef0123456789abcdef',
            studyActivityDates: [],
          },
          error: null,
        }) };
      }
      if (name === 'commit_workspace_changes') {
        const batch = args.batch as {
          id: string;
          lists?: { plans?: { upserts?: unknown[]; deletes?: unknown[] } };
          baseline?: { planStamp?: string };
        };
        const plans = batch.lists?.plans;
        const plansMutated = Boolean(plans && ((plans.upserts?.length ?? 0) > 0 || (plans.deletes?.length ?? 0) > 0));
        const nextStamp = plansMutated
          ? 'fedcba9876543210fedcba9876543210'
          : batch.baseline?.planStamp;
        return Promise.resolve({
          data: {
            id: batch.id,
            alreadyCommitted: false,
            ...(nextStamp ? { planStamp: nextStamp } : {}),
          },
          error: null,
        });
      }
      if (name === 'commit_vocabulary_session' || name === 'commit_vocabulary_import') {
        const batch = args.batch as { id: string };
        return Promise.resolve({
          data: { id: batch.id, alreadyCommitted: false },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
  }),
}));

beforeEach(() => {
  rpcCalls.length = 0;
});

afterEach(async () => {
  const remote = await import('../../src/storage/remote');
  remote.resetAccountStore();
  vi.restoreAllMocks();
});

function buildTrappedState(overrides: Record<string, unknown>, allowedKeys: string[]) {
  const base = {
    ...emptyState(),
    schemaVersion: STATE_VERSION,
    ...overrides,
  } as Record<string, unknown>;
  const accessed: string[] = [];
  const allowed = new Set(['schemaVersion', ...allowedKeys]);
  const trapped: Record<string, unknown> = {};
  for (const key of Object.keys(base)) {
    const value = base[key];
    if (allowed.has(key)) {
      trapped[key] = value;
    } else {
      Object.defineProperty(trapped, key, {
        enumerable: true,
        configurable: true,
        get() {
          accessed.push(key);
          return value;
        },
      });
    }
  }
  return { state: trapped, accessed };
}

test('scoped saveState, saveVocabularySession, and saveVocabularyImport do not snapshot or clone unrelated collections', async () => {
  const remote = await import('../../src/storage/remote');
  await remote.hydrateState({ modules: [] });
  await remote.ensureAccountModule('productive');
  await remote.ensureAccountModule('vocabulary');

  // 1. Profile-only saveState must not touch any list or drafts collections.
  const profileState = buildTrappedState(
    {
      settings: { ...emptyState().settings, activeSkill: 'reading' },
      activePlanId: null,
      reviewedAt: null,
      vocabulary: [{ id: 'w1', term: 'mitigate' }],
      sessions: [{ id: 's1' }],
    },
    ['settings', 'activePlanId', 'reviewedAt'],
  );
  expect(await remote.saveState(profileState.state, undefined, { collections: ['profile'] })).toBe(true);
  expect(profileState.accessed).toEqual([]);

  // 2. Plans-only saveState must not touch sessions, assessments, vocabulary, drafts, or settings.
  const plansState = buildTrappedState(
    {
      plans: [{ id: 'plan-1', status: 'pending', dateKey: '2026-12-08' }],
      vocabulary: [{ id: 'w1', term: 'mitigate' }],
      sessions: [{ id: 's1' }],
    },
    ['plans'],
  );
  expect(await remote.saveState(plansState.state, undefined, { collections: ['plans'] })).toBe(true);
  expect(plansState.accessed).toEqual([]);
  const planRpc = rpcCalls.filter(call => call.name === 'commit_workspace_changes').at(-1)!;
  expect((planRpc.args.batch as { baseline?: { planStamp?: string } }).baseline?.planStamp).toBe('0123456789abcdef0123456789abcdef');

  // Verify the returned planStamp from step 2 is synced for the next plan save.
  const nextPlansState = buildTrappedState(
    {
      plans: [{ id: 'plan-1', status: 'completed', dateKey: '2026-12-08' }],
      vocabulary: [{ id: 'w1', term: 'mitigate' }],
      sessions: [{ id: 's1' }],
    },
    ['plans'],
  );
  expect(await remote.saveState(nextPlansState.state, undefined, { collections: ['plans'] })).toBe(true);
  expect(nextPlansState.accessed).toEqual([]);
  const followUpPlanRpc = rpcCalls.filter(call => call.name === 'commit_workspace_changes').at(-1)!;
  expect((followUpPlanRpc.args.batch as { baseline?: { planStamp?: string } }).baseline?.planStamp).toBe('fedcba9876543210fedcba9876543210');

  // 3. saveVocabularySession must not touch non-vocabulary collections or vocabularyImportBatches.
  const sessionRow = {
    id: 'vs-1',
    mode: 'learn',
    status: 'submitted',
    startedAt: '2026-12-08T00:00:00Z',
    submittedAt: '2026-12-08T00:05:00Z',
    summary: { total: 1, correct: 1, incorrect: 0, pending: 0 },
    results: [],
    entryIds: [],
    reviewIds: [],
  };
  const sessionAllowed = [
    'vocabulary',
    'vocabularyStates',
    'vocabularyEvidence',
    'vocabularyReviews',
    'vocabularyActivities',
    'wordbookProgress',
    'wordbookEnrollments',
    'vocabularySessions',
  ];
  const sessionState = buildTrappedState(
    {
      vocabularySessions: [sessionRow],
      sessions: [{ id: 's1' }],
      assessments: [{ id: 'a1', rawText: 'Essay text' }],
      plans: [{ id: 'plan-1' }],
      examAttempts: [{ id: 'ex-1' }],
      drafts: { q1: { text: 'draft' } },
      vocabularyImportBatches: [{ id: 'imp-old' }],
    },
    sessionAllowed,
  );
  expect(await remote.saveVocabularySession(sessionState.state, 'vs-1')).toBe(true);
  expect(sessionState.accessed).toEqual([]);

  // 4. saveVocabularyImport must not touch non-vocabulary collections or vocabularySessions.
  const importAllowed = [
    'vocabulary',
    'vocabularyStates',
    'vocabularyEvidence',
    'vocabularyReviews',
    'vocabularyActivities',
    'wordbookProgress',
    'wordbookEnrollments',
    'vocabularyImportBatches',
  ];
  const importState = buildTrappedState(
    {
      vocabulary: [{ id: 'w-new', term: 'alleviate' }],
      vocabularyImportBatches: [{ id: 'imp-1' }],
      vocabularySessions: [sessionRow],
      sessions: [{ id: 's1' }],
      assessments: [{ id: 'a1', rawText: 'Essay text' }],
      plans: [{ id: 'plan-1' }],
      examAttempts: [{ id: 'ex-1' }],
      drafts: { q1: { text: 'draft' } },
    },
    importAllowed,
  );
  expect(await remote.saveVocabularyImport(importState.state, 'imp-1')).toBe(true);
  expect(importState.accessed).toEqual([]);

  // 5. cloneCollections preserves reference identity for untouched collections while cloning specified ones.
  const cloneCollections = (remote as typeof remote & {
    cloneCollections?: (state: Record<string, unknown>, collections: string[]) => Record<string, unknown>;
  }).cloneCollections;
  expect(typeof cloneCollections).toBe('function');
  const untouchedSessions = [{ id: 's-keep' }];
  const untouchedVocabulary = [{ id: 'v-keep' }];
  const targetPlans = [{ id: 'p-clone', status: 'pending' }];
  const full = {
    ...emptyState(),
    sessions: untouchedSessions,
    vocabulary: untouchedVocabulary,
    plans: targetPlans,
    settings: { ...emptyState().settings, activeSkill: 'reading' },
  };
  const cloned = cloneCollections!(full, ['plans']);
  expect(cloned.plans).toEqual(targetPlans);
  expect(cloned.plans).not.toBe(targetPlans);
  expect(cloned.sessions).toBe(untouchedSessions);
  expect(cloned.vocabulary).toBe(untouchedVocabulary);
  expect(cloned.settings).toBe(full.settings);
});
