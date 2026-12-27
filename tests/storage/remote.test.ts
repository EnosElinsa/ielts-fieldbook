import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { StudyState } from '../../src/domain/state';
import type { VocabularySessionRecord } from '../../src/domain/vocabulary/session';
import type { AccountCollection } from '../../src/storage/accountModules';
afterEach(() => vi.useRealTimers());

type MockRow = { id: string; payload: Record<string, unknown> };
type MockBatch = {
  id: string;
  baseline?: { planStamp?: string; planSet?: unknown };
  lists: Record<string, { upserts: MockRow[]; deletes: string[] }>;
  drafts?: { upserts: MockRow[]; deletes: string[] };
};
type MockDeferred = { promise: Promise<boolean>; resolve: (value: boolean) => void };

function makeDeferred(): MockDeferred {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>(done => { resolve = done; });
  return { promise, resolve };
}

const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, MockRow[]>,
  upserts: [] as { table: string; rows: Record<string, unknown>[] }[],
  deletes: [] as { table: string; userId: string; ids: string[] }[],
  rpcCalls: [] as { name: string; args: { batch: MockBatch; [key: string]: unknown } }[],
  headers: [] as { name: string; header: string; value: string }[],
  selects: [] as { table: string; projection?: string }[],
  reads: [] as string[],
  readPromises: {} as Record<string, PromiseLike<void> | undefined>,
  readSignals: {} as Record<string, AbortSignal>,
  readError: null as string | null,
  rpcError: null as unknown,
  rpcResult: null as unknown,
  rpcPromise: null as Promise<void> | null,
  workspaceResult: null as ((batch: MockBatch) => unknown) | Record<string, unknown> | null,
  failTable: null as string | null,
  profile: { settings: {}, active_plan_id: null, reviewed_at: null } as Record<string, unknown>,
  user: 'account-1',
  sessions: [] as { user: string; promise?: Promise<unknown> }[],
  scopedPlans: null as MockRow[] | null,
  planStamp: 'a'.repeat(32),
  historyRows: [] as MockRow[],
  signal: undefined as AbortSignal | undefined,
}));

vi.mock('../../src/lib/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    auth: { getSession: async () => {
      const next = mocks.sessions.shift();
      const id = next ? next.user : mocks.user;
      if (next && next.promise) await next.promise;
      return { data: { session: { user: { id }, access_token: `test-token-${id}` } }, error: null };
    } },
    rpc: (name: string, args: { batch: MockBatch; options?: { allIds?: boolean } }) => {
      const response = (async () => {
        if (name === 'load_planning_workspace') {
          if (mocks.readPromises.plans) await mocks.readPromises.plans;
          return { error: null, data: { profile: mocks.profile, plans: structuredClone(mocks.scopedPlans || mocks.rows.plans || []), planStamp: mocks.planStamp, historyCount: 25 } };
        }
        if (name === 'load_planning_history') {
          return { error: null, data: { plans: structuredClone(mocks.historyRows || []), total: 25, offset: 20, planStamp: mocks.planStamp, ids: args.options?.allIds ? ['history-one', 'history-two'] : null } };
        }
        mocks.rpcCalls.push({ name, args: structuredClone(args) });
        if (mocks.rpcPromise) await mocks.rpcPromise;
        if (name === 'commit_workspace_changes') {
          const tables = (await import('../../src/storage/sync')).USER_TABLES as Record<string, string>;
          const changes = { ...args.batch.lists, ...(args.batch.drafts ? { drafts: args.batch.drafts } : {}) };
          // Project the transaction request into rows to keep the existing payload assertions.
          for (const [key, diff] of Object.entries(changes)) {
            const table = tables[key] || key;
            if (diff.upserts.length) mocks.upserts.push({ table, rows: structuredClone(diff.upserts.map(row => ({ ...row, user_id: mocks.user }))) });
            if (diff.deletes.length) mocks.deletes.push({ table, userId: mocks.user, ids: [...diff.deletes] });
          }
          return { error: mocks.rpcError || (mocks.failTable ? new Error('Rejected transaction') : null), data: (typeof mocks.workspaceResult === 'function' ? mocks.workspaceResult(args.batch) : mocks.workspaceResult) || { id: args.batch.id, alreadyCommitted: false, ...(args.batch.baseline?.planStamp ? { planStamp: mocks.planStamp } : {}) } };
        }
        return { error: mocks.rpcError, data: mocks.rpcResult };
      })() as Promise<{ error: unknown; data: unknown }> & { setHeader: (header: string, value: string) => unknown; abortSignal: (signal: AbortSignal) => unknown };
      response.setHeader = (header: string, value: string) => {
        mocks.headers.push({ name, header, value });
        return response;
      };
      response.abortSignal = (signal: AbortSignal) => { mocks.signal = signal; return response; };
      return response;
    },
    from: (table: string) => ({
      select: (projection?: string) => {
        mocks.selects.push({ table, projection });
        let rows = mocks.rows[table] || [];
        const query = {
          abortSignal: (signal: AbortSignal) => { mocks.readSignals[table] = signal; return query; },
          range: async (from: number, to: number) => {
            mocks.reads.push(table);
            if (mocks.readPromises[table]) await mocks.readPromises[table];
            const page = rows.slice(from, to + 1).map(row => projection?.includes(':payload->')
              ? Object.fromEntries(projection.split(',').map(part => {
                const [alias, path] = part.split(':');
                return [alias, path ? path.replace(/^payload->>?/, '').split(/->>?/).reduce<unknown>((value, key) =>
                  value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined,
                row.payload) : (row as Record<string, unknown>)[alias]];
              }))
              : row);
            return { data: structuredClone(page), error: mocks.readError === table ? new Error('Read failed') : null };
          },
          eq: (key: string, value: unknown) => { rows = rows.filter(row => (key.startsWith('payload->>') ? row.payload?.[key.slice(10)] : (row as Record<string, unknown>)[key]) === value); return query; },
          in: (key: string, values: unknown[]) => { rows = rows.filter(row => values.includes(key.startsWith('payload->>') ? row.payload?.[key.slice(10)] : (row as Record<string, unknown>)[key])); return query; },
          order: () => { rows = rows.slice().sort((left, right) => String(left.id).localeCompare(String(right.id))); return query; },
          maybeSingle: async () => {
            mocks.reads.push(table);
            if (mocks.readPromises[table]) await mocks.readPromises[table];
            return { data: structuredClone(table === 'profiles' ? mocks.profile : rows[0] || null), error: null };
          },
        };
        return query;
      },
      upsert: async (rows: Record<string, unknown>[]) => {
        mocks.upserts.push({ table, rows: structuredClone(rows) });
        return { error: mocks.failTable === table ? new Error('Network failure') : null };
      },
      delete: () => ({ eq: (_key: string, userId: string) => ({ in: async (_field: string, ids: string[]) => { mocks.deletes.push({ table, userId, ids: [...ids] }); return { error: null }; } }) }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  }),
}));

beforeEach(() => {
  vi.resetModules();
  mocks.rows = { plans: [{ id: 'p1', payload: { id: 'p1', kind: '1', status: 'pending', title: 'Practice', targetErrorIds: ['target-1'] } }], drafts: [{ id: 'q1', payload: { text: 'Before', practiceMode: 'overview', targetErrorIds: ['target-1'] } }] };
  mocks.upserts = [];
  mocks.deletes = [];
  mocks.rpcCalls = [];
  mocks.headers = [];
  mocks.rpcError = null;
  mocks.rpcResult = null;
  mocks.rpcPromise = null;
  mocks.workspaceResult = null;
  mocks.reads = [];
  mocks.selects = [];
  mocks.readPromises = {};
  mocks.readSignals = {};
  mocks.signal = undefined;
  mocks.readError = null;
  mocks.failTable = null;
  mocks.user = 'account-1';
  mocks.sessions = [];
  mocks.scopedPlans=null;mocks.planStamp='a'.repeat(32);mocks.historyRows=[];
});

test('planning reads submitted vocabulary evidence for its started tasks without loading writable session history', async () => {
  const plan = {id:'moved-review',status:'in_progress',kind:'vocabulary',startedAt:'2026-11-19T10:00:00Z',target:{type:'vocabulary'}};
  mocks.rows.plans.push({id:plan.id,payload:plan});
  const evidence = {mode:'dictation',status:'submitted',startedAt:plan.startedAt,submittedAt:'2026-11-19T10:15:00Z',results:[{entryId:'word',senseId:'sense',response:'answer',result:'success'}]};
  mocks.rows.vocabulary_sessions = [
    {id:'linked',payload:{...evidence,planId:plan.id,cardSnapshots:[{privateSnapshot:true}]}},
    {id:'other',payload:{...evidence,planId:'unrelated'}},
  ];
  const remote = await import('../../src/storage/remote');
  await remote.hydrateState({modules:[]});
  const result = await remote.ensureAccountModule('planning');
  const data = result.data as Partial<StudyState>;
  expect(data.planningEvidence!.find(row=>row.id==='vocabularySessions')!.rows).toEqual([{id:'linked',planId:plan.id,...evidence}]);
  expect(data.vocabularySessions).toBeUndefined();
  expect(remote.getCollectionStatuses().vocabularySessions).toBe('unloaded');
});

test.each([true, false])('targeted completion reads after a second device saves, full histories loaded = %s', async full => {
  const remote = await import('../../src/storage/remote');
  const { readBoundPlanningEvidence } = await import('../../src/storage/remoteHydration');
  const { recoverCompletedPlans } = await import('../../src/lib/planningCompletion');
  const startedAt = '2026-11-16T10:00:00Z', date = '2026-11-16T10:15:00Z';
  const plan = (id: string, kind: string, target: object) => ({ id, payload: {
    id, status: 'in_progress', startedAt, kind, target, dateKey: '2026-11-16', origin: 'manual',
  } });
  const cards = [{ entryId: 'word', senseId: 'meaning' }];
  const question = { type: 'question', skill: 'writing', mode: 'full', questionId: 'q' };
  mocks.rows.plans = [
    plan('writing', '1', question),
    plan('other', '1', question),
    plan('mock', 'writing-mock', question),
    plan('reading', 'reading-practice', { type: 'section', skill: 'reading', sectionId: 'r', questionIds: ['one'], mode: 'practice' }),
    plan('partial', 'reading-practice', { type: 'section', skill: 'reading', sectionId: 'r', questionIds: ['one', 'two'], mode: 'practice' }),
    plan('listening', 'listening-review', { type: 'exam-review', skill: 'listening', attemptId: 'l' }),
    plan('speaking', 'speaking-p2', { ...question, skill: 'speaking', part: '2', questionId: 'topic' }),
    plan('vocabulary', 'vocabulary', { type: 'vocabulary', mode: 'due-review', assessmentMode: 'dictation', cards }),
    plan('intensive', 'listening-intensive', { type: 'intensive', sectionId: 's', sentenceId: 'line', reviewMode: 'listening-check' }),
    plan('mistakes', 'review', { type: 'error-review', errorIds: ['e'] }),
  ];
  const reading = { id: 'r', status: 'active', skill: 'reading', mode: 'practice', planId: 'reading', sectionIds: ['r'], startedAt, updatedAt: startedAt, responses: {}, results: {} };
  mocks.rows.exam_attempts = [{ id: 'r', payload: reading }];
  const state = await remote.hydrateState({ modules: full ? ['productive', 'receptive', 'vocabulary', 'planning'] : ['planning'] });
  const before = structuredClone(state);
  mocks.rows.sessions = [
    { id: 'w', payload: { id: 'w', planId: 'writing', skill: 'writing', type: '1', date, questionId: 'q', practiceMode: 'full', essay: 'hidden' } },
    { id: 'm', payload: { id: 'm', planId: 'mock', skill: 'writing', type: '1', date, questionId: 'q', practiceMode: 'full' } },
    { id: 's', payload: { id: 's', planId: 'speaking', skill: 'speaking', part: '2', date, questionId: 'topic', practiceMode: 'full' } },
  ];
  const submitted = { ...reading, completedAt: date, updatedAt: date, status: 'completed', questionIds: ['one'], results: { one: true }, responses: { one: 'yes' } };
  mocks.rows.exam_attempts = [
    { id: 'r', payload: submitted },
    { id: 'p', payload: { ...submitted, planId: 'partial' } },
    { id: 'l', payload: { ...submitted, skill: 'listening', planId: 'listening', results: { one: false }, errorReasons: { one: 'Correction' } } },
  ];
  mocks.rows.intensive_sessions = [{ id: 'sentence', payload: { sectionId: 's', sentenceId: 'line', completedAt: startedAt, listeningReviews: [{ planId: 'intensive', reviewedAt: date }] } }];
  mocks.rows.vocabulary_sessions = [{ id: 'v', payload: { mode: 'dictation', status: 'submitted', startedAt, submittedAt: date, planId: 'vocabulary', results: [{ ...cards[0], response: 'word', result: 'success' }] } }];
  mocks.rows.errors = [{ id: 'e', payload: { lastReviewedAt: date } }];
  mocks.selects = [];
  const evidence = await readBoundPlanningEvidence(state.plans);
  expect(evidence?.sessions?.map(row => row.id).sort()).toEqual(['s', 'w']);
  expect(mocks.selects.every(item => item.projection?.includes(':payload->') && !item.projection.includes('essay'))).toBe(true);
  expect(state).toEqual(before);
  recoverCompletedPlans({ ...state, ...evidence });
  expect(state.plans.filter(row => row.status === 'completed').map(row => row.id).sort()).toEqual(['intensive', 'listening', 'mistakes', 'reading', 'speaking', 'vocabulary', 'writing']);
  expect(state.examAttempts).toEqual(before.examAttempts);
  expect(state.planningEvidence).toEqual(before.planningEvidence);
  expect(await remote.saveState(state, undefined, { collections: ['plans', 'profile'] })).toBe(true);
  expect(Object.keys(mocks.rpcCalls[0].args.batch.lists)).toEqual(['plans']);
  expect(mocks.rpcCalls[0].args.batch.drafts).toBeUndefined();
});

test('review bindings survive a scoped reread without replacing the original submission or including unrelated rows', async () => {
  const remote = await import('../../src/storage/remote');
  const { readBoundPlanningEvidence } = await import('../../src/storage/remoteHydration');
  const { recoverCompletedPlans } = await import('../../src/lib/planningCompletion');
  const startedAt = '2026-11-16T10:00:00Z', completedAt = '2026-11-16T10:15:00Z', reviewedAt = '2026-11-16T11:00:00Z';
  const plan = (id: string, kind: string, target: object) => ({ id, payload: {
    id, status: 'in_progress', startedAt, kind, target, dateKey: '2026-11-16', origin: 'manual',
  } });
  const review = { type: 'exam-review', skill: 'listening', attemptId: 'both' };
  mocks.rows.plans = [
    plan('section', 'listening-practice', { type: 'section', skill: 'listening', sectionId: 'l', mode: 'practice', questionIds: ['q'] }),
    plan('review', 'listening-review', review),
    plan('other-review', 'listening-review', { ...review, attemptId: 'different' }),
    plan('unbound', 'listening-review', review),
  ];
  const exam = { status: 'completed', mode: 'practice', skill: 'listening', sectionIds: ['l'], questionIds: ['q'],
    responses: { q: 'wrong' }, results: { q: false }, errorReasons: { q: 'Wrong detail' }, startedAt, completedAt,
    updatedAt: '2026-11-16T11:30:00Z', questionSnapshot: [{ id: 'q', prompt: 'Do not load' }] };
  const binding = { planId: 'review', reviewedAt, questionIds: ['q'] };
  mocks.rows.exam_attempts = [
    { id: 'both', payload: { ...exam, planId: 'section', reviewBindings: [binding] } },
    { id: 'different', payload: { ...exam, planId: 'old', reviewBindings: [{ ...binding, planId: 'other-review' }] } },
    { id: 'unrelated', payload: { ...exam, planId: 'review' } },
  ];
  const state = await remote.hydrateState({ modules: ['planning'] });
  const before = structuredClone(state);
  expect(state.planningEvidence?.find(summary => summary.id === 'examAttempts')?.rows.find(row => row.id === 'both')).toMatchObject({
    planId: 'section', reviewBindings: [binding],
  });
  mocks.selects = [];
  const evidence = await readBoundPlanningEvidence(state.plans);
  expect(evidence?.examAttempts?.map(row => row.id).sort()).toEqual(['both', 'different']);
  expect(evidence?.examAttempts?.find(row => row.id === 'both')).toMatchObject({ planId: 'section', reviewBindings: [binding] });
  expect(mocks.selects.map(call => call.table)).toEqual(['exam_attempts', 'exam_attempts']);
  expect(JSON.stringify(evidence)).not.toContain('questionSnapshot');
  expect(state).toEqual(before);
  expect(remote.getCollectionStatuses().examAttempts).toBe('unloaded');
  recoverCompletedPlans({ ...state, ...evidence });
  expect(state.plans.find(plan => plan.id === 'section')).toMatchObject({ status: 'completed', linkedSessionId: 'both', completedAt });
  expect(state.plans.find(plan => plan.id === 'review')).toMatchObject({ status: 'completed', linkedSessionId: 'both', completedAt: reviewedAt });
  expect(state.plans.find(plan => plan.id === 'other-review')).toMatchObject({ status: 'completed', linkedSessionId: 'different' });
  expect(state.plans.find(plan => plan.id === 'unbound')?.status).toBe('in_progress');
  expect(state.examAttempts).toEqual(before.examAttempts);
  expect(state.planningEvidence).toEqual(before.planningEvidence);
});

test('legacy submitted sections recover ordered IDs and pooled choices from scoped scalar reads', async () => {
  const remote = await import('../../src/storage/remote');
  const { readBoundPlanningEvidence } = await import('../../src/storage/remoteHydration');
  const { recoverCompletedPlans } = await import('../../src/lib/planningCompletion');
  const startedAt = '2026-11-16T10:00:00Z', completedAt = '2026-11-16T10:15:00Z';
  const questionSnapshot = [{ id: 'q1', prompt: 'Omit from summary' }, { id: 'q2', type: 'multiple', points: 2, answer: ['A', 'B'] }];
  const patches: Record<string, object> = {
    complete: {}, reversed: { questionSnapshot: [...questionSnapshot].reverse() },
    incomplete: { responses: { q1: 'yes', q2: ['A', 'A'] } },
    blank: { responses: { q1: 'yes', q2: ['A', ' '] } },
    longer: { questionSnapshot: [...questionSnapshot, { id: 'q3' }] },
    unknown: { questionSnapshot: undefined }, retry: { retryOfAttemptId: 'prior' }, helped: { answerRevealed: true },
  };
  mocks.rows.plans = Object.keys(patches).map(id => ({ id, payload: {
    id, status: 'in_progress', startedAt, dateKey: '2026-11-16', kind: 'reading-practice',
    target: { type: 'section', skill: 'reading', sectionId: 'r', mode: 'practice', questionIds: ['q1', 'q2'] },
  } }));
  const state = await remote.hydrateState({ modules: ['planning'] });
  mocks.rows.exam_attempts = Object.entries(patches).map(([id, patch]) => ({ id, payload: {
    id, planId: id, skill: 'reading', mode: 'practice', status: 'completed', sectionIds: ['r'], startedAt, completedAt,
    results: { q1: false }, pendingQuestionIds: ['q2'], responses: { q1: 'yes', q2: ['A', 'C'] }, questionSnapshot, ...patch,
  } }));
  const before = structuredClone(mocks.rows.exam_attempts);
  mocks.selects = [];
  const evidence = await readBoundPlanningEvidence(state.plans);
  expect(mocks.selects.filter(call => call.table === 'exam_attempts')).toHaveLength(2);
  expect(mocks.selects[1].projection).toContain('q0:payload->questionSnapshot->0->>id');
  expect(JSON.stringify(evidence)).not.toContain('questionSnapshot');
  recoverCompletedPlans({ ...state, ...evidence });
  expect(state.plans.filter(row => row.status === 'completed').map(row => row.id)).toEqual(['complete']);
  expect(mocks.rows.exam_attempts).toEqual(before);
  expect(state.examAttempts).toEqual([]);
});

test('stalled module reads expire and a foreground retry can load again', async () => {
  const remote = await import('../../src/storage/remote');
  await remote.hydrateState({ modules: [] });
  vi.useFakeTimers();
  mocks.readPromises.sessions = new Promise(() => {});
  let error: unknown;
  const load = remote.ensureAccountModule('planning').catch(cause => { error = cause; });
  await vi.advanceTimersByTimeAsync(20_001);
  expect(error).toBeInstanceOf(Error);
  expect(String(error)).toMatch(/took too long|timeout/i);
  expect(mocks.readSignals.sessions.aborted).toBe(true);
  expect(mocks.readSignals.assessments.aborted).toBe(false);
  await load;
  delete mocks.readPromises.sessions;
  expect((await remote.ensureAccountModule('planning')).data.planningEvidence).toHaveLength(6);
  expect(mocks.readSignals.sessions.aborted).toBe(false);
});

test('an account reset cancels a planning RPC before the previous server responds', async () => {
  const remote = await import('../../src/storage/remote');
  mocks.readPromises.plans = new Promise<void>(() => {});
  const pending = remote.hydrateState({ modules: [] });
  const rejected = expect(pending).rejects.toThrow('Account load superseded');
  await vi.waitFor(() => expect(mocks.signal).toBeDefined());
  const signal = mocks.signal!;
  remote.resetAccountStore();
  expect(signal.aborted).toBe(true);
  await rejected;
  delete mocks.readPromises.plans;
  await remote.hydrateState({ modules: [] });
  expect(mocks.signal!.aborted).toBe(false);
});

test('account reset stops a pending save session check without notifying the next account', async () => {
  const remote = await import('../../src/storage/remote');
  const state = await remote.hydrateState({ modules: [] });
  const toast = vi.fn(), detail = vi.fn();
  mocks.sessions.push({ user: mocks.user, promise: new Promise(() => {}) });
  const saving = remote.saveState(state, toast, { onErrorDetail: detail });
  remote.resetAccountStore();
  expect(await saving).toBe(false);
  expect(mocks.rpcCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
  expect(detail).not.toHaveBeenCalled();
});

test('late vocabulary writes never report an error in a replacement session', async () => {
  const remote = await import('../../src/storage/remote');
  const state = await remote.hydrateState();
  state.vocabularySessions = [completedVocabularySession()];
  const feedback = vi.fn();
  let release!: () => void;
  mocks.rpcPromise = new Promise<void>(resolve => { release = resolve; });
  mocks.rpcError = new Error('Network error');
  const saving = remote.saveVocabularySession(state, 'practice-1', feedback);
  await vi.waitFor(() => expect(mocks.rpcCalls).toHaveLength(1));
  const signal = mocks.signal!;
  remote.resetAccountStore();
  expect(signal.aborted).toBe(false);
  release();
  expect(await saving).toBe(false);
  expect(feedback).not.toHaveBeenCalled();
});

test('a same-owner reload cancels all active history batches and skips the remaining ones', async () => {
  const remote = await import('../../src/storage/remote');
  await remote.hydrateState({ modules: [] });
  mocks.readPromises.plans = new Promise<void>(() => {});
  const reading = remote.loadPlanningRows(Array.from({ length: 401 }, (_, i) => String(i)));
  const rejected = expect(reading).rejects.toThrow('Account load superseded');
  const pending = mocks.readSignals.plans;
  expect(mocks.reads.filter(table => table === 'plans')).toHaveLength(4);
  delete mocks.readPromises.plans;
  await remote.hydrateState({ modules: [] });
  await rejected;
  expect(pending.aborted).toBe(true);
  expect(mocks.reads.filter(table => table === 'plans')).toHaveLength(4);
  expect((await remote.loadPlanningRows(['p1'])).plans[0].id).toBe('p1');
});

test('a stalled session refresh releases the save queue with retryable feedback', async () => {
  const remote = await import('../../src/storage/remote');
  const state = await remote.hydrateState({ modules: [] });
  vi.useFakeTimers();
  mocks.sessions.push({ user: mocks.user, promise: new Promise(() => {}) });
  let result: boolean | undefined;
  const feedback = vi.fn();
  const save = remote.saveState(state, feedback).then(value => { result = value; });
  await vi.advanceTimersByTimeAsync(20_001);
  expect(result).toBe(false);
  await save;
  expect(feedback).toHaveBeenCalledWith(expect.stringMatching(/connection|reach|retry/i));
  expect(await remote.saveState(state, feedback)).toBe(true);
});

test('scoped planning hydration and paged history preserve unseen identities and use compact schedule baselines',async()=>{
  const remote=await import('../../src/storage/remote');
  mocks.scopedPlans=[mocks.rows.plans[0]];
  mocks.rows.plans.push({id:'unseen-history',payload:{id:'unseen-history',status:'skipped',dateKey:'2000-01-01'}});
  const state=await remote.hydrateState({modules:[]});
  expect(state.plans.map(row=>row.id)).toEqual(['p1']);expect(mocks.reads).not.toContain('plans');
  mocks.historyRows=[{id:'history-one',payload:{id:'history-one',status:'skipped',dateKey:'2000-01-02'}}];
  const page=await remote.loadPlanningHistoryPage({offset:20});
  expect(page).toMatchObject({total:25,offset:20});expect(page.plans[0].id).toBe('history-one');
  remote.rememberPlanningRows(page.rows);
  state.plans.push(...page.plans);state.plans[0].title='Changed active task';
  expect(await remote.saveState(state)).toBe(true);
  const batch=mocks.rpcCalls.at(-1)!.args.batch;
  expect(batch.baseline!.planStamp).toBe('a'.repeat(32));expect(batch.baseline!.planSet).toBeUndefined();
  expect(batch.lists.plans.deletes).toEqual([]);expect(batch.lists.plans.upserts.map(row=>row.id)).toEqual(['p1']);
});

test('history refuses a changed remote schedule until the workspace is explicitly refreshed',async()=>{
  const remote=await import('../../src/storage/remote');await remote.hydrateState({modules:[]});
  mocks.planStamp='b'.repeat(32);
  await expect(remote.loadPlanningHistoryPage()).rejects.toThrow(/another device/);
  await remote.refreshPlanningState();
  expect((await remote.loadPlanningHistoryPage()).total).toBe(25);
});

test('ordinary vocabulary loading excludes immutable session history and partial detail reads never delete unseen results',async()=>{
  const {hydrateState,ensureAccountModule,loadVocabularySession,getCollectionStatuses,saveState}=await import('../../src/storage/remote');
  mocks.rows.vocabulary_sessions=[{id:'visible',payload:{id:'visible',mode:'dictation',status:'submitted',results:[],cardSnapshots:[{large:'frozen'}]}},{id:'unseen',payload:{id:'unseen',results:[]}}];
  const state=await hydrateState({modules:['vocabularyCore']});
  expect(mocks.selects.filter(row=>row.table==='vocabulary_sessions').map(row=>row.projection)).toEqual(['id,mode:payload->>mode,status:payload->>status,selection:payload->selection,filter:payload->filter']);
  expect(mocks.reads).not.toContain('vocabulary_activities');
  expect(mocks.reads).not.toContain('vocabulary_import_batches');
  expect(getCollectionStatuses().vocabularySessions).toBe('unloaded');
  const detail=await loadVocabularySession('visible');
  expect(detail!.cardSnapshots).toEqual([{large:'frozen'}]);
  expect(getCollectionStatuses().vocabularySessions).toBe('unloaded');
  state.vocabularySessions=[detail!];state.settings.dailyMinutes=45;
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls.at(-1)!.args.batch.lists.vocabularySessions).toBeUndefined();
  const fullData = (await ensureAccountModule('vocabulary')).data as Partial<StudyState>;
  expect(fullData.vocabularySessions!.map(row=>row.id)).toEqual(['unseen','visible']);
});

test('planning reads only scheduling evidence, never marks partial histories writable and retires summaries on full load',async()=>{
  const {hydrateState,ensureAccountModule,getCollectionStatuses,saveState}=await import('../../src/storage/remote');
  const {planningEvidenceView}=await import('../../src/domain/planningEvidence');
  mocks.rows.sessions=[{id:'writing-one',payload:{id:'writing-one',date:'2026-10-01',skill:'writing',practiceMode:'timed',questionId:'q1',planId:'saved-plan',promptKey:'saved-prompt',essay:'Private long essay',audioId:'recording'}}];
  mocks.rows.assessments=[{id:'score',payload:{id:'score',sessionId:'writing-one',date:'2026-10-01',criteria:[{name:'Grammar',score:'5'}],rawText:'Long imported markdown'}}];
  mocks.rows.exam_attempts=[{id:'reading-one',payload:{id:'reading-one',status:'paused',skill:'reading',sectionIds:['section'],responses:{one:'answer'},questionSnapshot:[{id:'one',prompt:'Large frozen question'}],answers:{one:'private'},catalogSnapshot:{large:'resource'}}}];
  mocks.rows.intensive_sessions=[{id:'sentence',payload:{id:'sentence',planId:'original-plan',listeningReviews:[{planId:'saved-plan',reviewedAt:'2026-10-12T10:00:00Z',selfRating:4}]}}];
  const state=await hydrateState({modules:['planning']});
  expect(state.sessions).toEqual([]);expect(state.examAttempts).toEqual([]);
  const view=planningEvidenceView(state);
  expect(view.sessions[0]).toMatchObject({id:'writing-one',skill:'writing',practiceMode:'timed',planId:'saved-plan',promptKey:'saved-prompt'});
  expect(view.sessions[0]).not.toHaveProperty('essay');
  expect(view.examAttempts[0]).not.toHaveProperty('catalogSnapshot');
  expect(view.examAttempts[0]).not.toHaveProperty('questionSnapshot');
  expect(view.examAttempts[0].responses).toEqual({one:'answer'});
  expect(view.intensiveSessions[0]).toMatchObject({planId:'original-plan',listeningReviews:[{planId:'saved-plan'}]});
  expect(view.examAttempts[0]).not.toHaveProperty('answers');
  expect(view.assessments[0]).not.toHaveProperty('rawText');
  expect(getCollectionStatuses()).toMatchObject({sessions:'unloaded',assessments:'unloaded',examAttempts:'unloaded',stories:'unloaded'});
  state.settings.dailyMinutes=45;
  expect(await saveState(state,undefined,{collections:['profile','sessions','examAttempts']})).toBe(true);
  expect(mocks.rpcCalls.at(-1)!.args.batch.lists).toEqual({});
  expect(mocks.deletes).toEqual([]);
  const full = await ensureAccountModule('productive');
  const fullData = full.data as Partial<StudyState>;
  expect(fullData.sessions![0].essay).toBe('Private long essay');
  expect(fullData.planningEvidence!.map(row=>row.id)).not.toContain('sessions');
  const after=planningEvidenceView({...state,...full.data,sessions:[]});
  expect(after.sessions).toEqual([]); // Deleting a fully loaded row cannot resurrect a summary.
});

test('a failed planning summary read is retryable and does not make partially read collections writable',async()=>{
  const {hydrateState,ensureAccountModule,getCollectionStatuses}=await import('../../src/storage/remote');
  await hydrateState({modules:[]});mocks.readError='assessments';
  await expect(ensureAccountModule('planning')).rejects.toThrow('Read failed');
  expect(getCollectionStatuses().sessions).toBe('unloaded');
  mocks.readError=null;
  expect((await ensureAccountModule('planning')).data.planningEvidence).toHaveLength(6);
});

test('core loads only group-attempt metadata and keeps frozen result history separate',async()=>{
  const {hydrateState,getCollectionStatuses}=await import('../../src/storage/remote');
  mocks.rows.vocabulary_sessions=[{id:'batch',payload:{id:'batch',mode:'dictation',status:'submitted',selection:{kind:'learning-batch',bookId:'book',unitId:'group',cards:[{entryId:'one',senseId:'sense'}]},filter:{bookId:'book',unitId:'group'},results:[{entryId:'one',response:'one',example:'Frozen example'}],cardSnapshots:[{large:'frozen'}]}}];
  const state=await hydrateState({modules:['vocabularyCore']});
  expect(state.vocabularyGroupAttempts).toEqual([{id:'batch',mode:'dictation',status:'submitted',selection:{kind:'learning-batch',bookId:'book',unitId:'group',cards:[{entryId:'one',senseId:'sense'}]},filter:{bookId:'book',unitId:'group'}}]);
  expect(state.vocabularySessions).toEqual([]);
  expect(getCollectionStatuses().vocabularySessions).toBe('unloaded');
});

test('database statement timeouts explain server delay without blaming the browser connection', async () => {
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState(); state.drafts.q1.text = 'recoverable';
  mocks.rpcError = { code: '57014', message: 'canceling statement due to statement timeout' };
  const feedback = vi.fn();
  expect(await saveState(state, feedback)).toBe(false);
  expect(feedback).toHaveBeenCalledWith('The account server took too long to save. Your changes are still here. Retry saving.');
});

test('draft baselines use raw payloads, survive a rejected edit and keep guarded writes off old servers', async () => {
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  const raw = structuredClone(mocks.rows.drafts[0].payload);
  state.drafts.q1.text = 'Revision';
  const onErrorDetail = vi.fn();
  mocks.rpcError = { code: 'PT409', message: 'Draft baseline conflict' };
  expect(await saveState(state, undefined, { onErrorDetail })).toBe(false);
  const first = mocks.rpcCalls[0].args;
  expect(first).toMatchObject({ guard_drafts: true, batch: { baseline: { drafts: { q1: raw } } } });
  expect(onErrorDetail).toHaveBeenCalledWith(expect.objectContaining({ code: 'DRAFT_CONFLICT' }));
  mocks.rpcError = { code: 'PGRST202', message: 'Could not find function with guard_drafts' };
  expect(await saveState(state, undefined, { onErrorDetail })).toBe(false);
  expect(mocks.rpcCalls).toHaveLength(2);
  expect(mocks.rpcCalls[1].args).toEqual(first);
  mocks.rpcError = null;
  expect(await saveState(state)).toBe(true);
  delete state.drafts.q1;
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls.at(-1)?.args).toMatchObject({
    guard_drafts: true, batch: { drafts: { deletes: ['q1'] }, baseline: { drafts: { q1: { text: 'Revision' } } } },
  });
});

test('workspace deadline aborts transport, ignores late receipts and retries the same batch', async () => {
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState(); state.drafts.q1.text = 'recoverable edit';
  vi.useFakeTimers();
  let release!: () => void; mocks.rpcPromise = new Promise<void>(resolve => { release = resolve; });
  const first = saveState(state);
  await vi.advanceTimersByTimeAsync(1);
  const batch = structuredClone(mocks.rpcCalls[0].args.batch);
  await vi.advanceTimersByTimeAsync(20000);
  expect(await first).toBe(false);
  expect(mocks.signal!.aborted).toBe(true);
  release(); await vi.advanceTimersByTimeAsync(0);
  mocks.rpcPromise = null;
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls[1].args.batch).toEqual(batch);
});

test.each([
  [{message:'Failed to fetch'},'Check your connection'],
  [{code:'PGRST301',message:'JWT expired'},'Sign in again'],
  [{code:'42501',message:'permission denied'},'authorize this save'],
])('workspace save failures distinguish recoverable account and connection errors',async(error,expected)=>{
  const {hydrateState,saveState}=await import('../../src/storage/remote');
  const state=await hydrateState();state.settings.dailyMinutes=60;
  mocks.rpcError=error;const feedback=vi.fn();
  expect(await saveState(state,feedback)).toBe(false);
  expect(feedback).toHaveBeenCalledWith(expect.stringContaining(expected));
});

test('base hydration defers productive drafts and never diffs unloaded module records', async () => {
  mocks.rows.sessions = [{ id: 'remote-session', payload: { id: 'remote-session' } }];
  const { hydrateState, saveState, getCollectionStatuses } = await import('../../src/storage/remote');
  const state = await hydrateState({ modules: [] });
  expect(mocks.reads).toEqual([]); // Planning comes from one scoped, coherent RPC.
  expect(state.drafts).toEqual({});
  expect(getCollectionStatuses()).toMatchObject({ plans: 'ready', drafts: 'unloaded', profile: 'ready', sessions: 'unloaded', vocabulary: 'unloaded', examAttempts: 'unloaded' });
  state.sessions.push({ id: 'local-unloaded' } as unknown as StudyState['sessions'][number]);
  state.plans[0].status = 'completed';
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls[0].args.batch.lists).toHaveProperty('plans');
  expect(mocks.rpcCalls[0].args.batch.lists).not.toHaveProperty('sessions');
  expect(mocks.rpcCalls[0].args.batch.drafts).toBeUndefined();
  expect(mocks.deletes).toEqual([]);
});

test('a scoped plan save does not traverse unrelated account content', async () => {
  const {hydrateState,saveState}=await import('../../src/storage/remote');
  const state=await hydrateState({modules:[]});
  state.plans[0].status='completed';
  let unrelatedReads=0;
  Object.defineProperty(state,'vocabulary',{enumerable:true,get(){unrelatedReads++;return [{id:'unrelated',term:'personal'}];}});
  expect(await saveState(state,undefined,{collections:['plans','profile']})).toBe(true);
  expect(unrelatedReads).toBe(0);
  expect(Object.keys(mocks.rpcCalls.at(-1)!.args.batch.lists)).toEqual(['plans']);
});

test('productive loading restores drafts once, establishes their save baseline and supports retries', async () => {
  const { hydrateState, ensureAccountModule, getCollectionStatuses, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState({ modules: [] });
  mocks.readError = 'drafts';
  await expect(ensureAccountModule('productive')).rejects.toThrow('Read failed');
  expect(getCollectionStatuses().drafts).toBe('error');
  state.settings.dailyMinutes = 45;
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls.at(-1)!.args.batch.drafts).toBeUndefined();
  mocks.readError = null;
  const loaded = await ensureAccountModule('productive');
  const loadedData = loaded.data as Partial<StudyState>;
  expect(loadedData.drafts!.q1.text).toBe('Before');
  expect(getCollectionStatuses().drafts).toBe('ready');
  const reads = mocks.reads.filter(table => table === 'drafts').length;
  expect((await ensureAccountModule('productive')).data.drafts).toEqual(loaded.data.drafts);
  expect(mocks.reads.filter(table => table === 'drafts')).toHaveLength(reads);
  Object.assign(state, loaded.data);
  state.drafts.q1.text = 'Changed after scoped load';
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls.at(-1)!.args.batch.drafts!.upserts[0].payload.text).toBe('Changed after scoped load');
  expect(mocks.deletes).toEqual([]);
});

test('a queued base snapshot cannot delete collections loaded after its save scope was captured', async () => {
  mocks.rows.sessions = [{ id: 'remote-session', payload: { id: 'remote-session', skill: 'writing' } }];
  const { hydrateState, ensureAccountModule, getCollectionStatuses, saveState } = await import('../../src/storage/remote');
  const queued = await hydrateState({ modules: [] });
  const collections = Object.entries(getCollectionStatuses()).filter(([, status]) => status === 'ready').map(([key]) => key as AccountCollection);
  queued.settings.dailyMinutes = 45;
  const loaded = await ensureAccountModule('productive');
  mocks.rpcError = new Error('Transient failure');
  expect(await saveState(queued, undefined, { collections })).toBe(false);
  const first = mocks.rpcCalls[0].args.batch;
  expect(first.lists).toEqual({});
  mocks.rpcError = null;
  expect(await saveState(queued, undefined, { collections })).toBe(true);
  expect(mocks.rpcCalls[1].args.batch).toEqual(first);
  expect(mocks.deletes).toEqual([]);
  const current = { ...queued, ...loaded.data };
  expect(await saveState(current)).toBe(true);
  expect(mocks.rpcCalls).toHaveLength(2);
});

test('workspace and specialized writes pin the verified account session token', async () => {
  const { hydrateState, saveState, saveVocabularyImport, saveVocabularySession } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.drafts.q1.text = 'Edited';
  expect(await saveState(state)).toBe(true);
  state.vocabularyImportBatches.push({id:'token-import'});
  expect(await saveVocabularyImport(state, 'token-import')).toBe(true);
  state.vocabularySessions.push(completedVocabularySession('token-session'));
  mocks.rpcResult = {id:'token-session', alreadyCommitted:false};
  expect(await saveVocabularySession(state, 'token-session')).toBe(true);
  expect(mocks.headers).toEqual(['commit_workspace_changes', 'commit_vocabulary_import', 'commit_vocabulary_session'].map(name => ({name, header:'Authorization', value:'Bearer test-token-account-1'})));
});

test('route prefetch overlaps blocked base hydration and later module loading reuses the same reads', async () => {
  let releaseBase!: () => void;
  mocks.readPromises.plans = new Promise<void>(resolve => { releaseBase = resolve; });
  mocks.rows.sessions = [{id:'prefetched-session', payload:{id:'prefetched-session', skill:'writing'}}];
  const { hydrateState, ensureAccountModule, getCollectionStatuses } = await import('../../src/storage/remote');
  let resolved = false;
  const base = hydrateState({modules:[], prefetchModules:['productive','productive']}).then(state => { resolved = true; return state; });
  await vi.waitFor(() => expect(mocks.reads).toContain('sessions'));
  expect(resolved).toBe(false);
  expect(getCollectionStatuses().sessions).toBe('unloaded');
  releaseBase();
  const state = await base;
  expect(state.sessions).toEqual([]);
  const loaded = await ensureAccountModule('productive');
  expect((loaded.data as Partial<StudyState>).sessions![0].id).toBe('prefetched-session');
  expect(mocks.reads.filter(table => table === 'sessions')).toHaveLength(1);
});

test('prefetched vocabulary remains excluded from saves until consumed and includes legacy lexicon', async () => {
  mocks.rows.lexicon = [{id:'legacy', payload:{id:'legacy',term:'adapt'}}];
  const { hydrateState, ensureAccountModule, saveState, getCollectionStatuses } = await import('../../src/storage/remote');
  const state = await hydrateState({modules:[],prefetchModules:['vocabulary']});
  expect(getCollectionStatuses().vocabulary).toBe('unloaded');
  state.settings.dailyMinutes = 45;
  state.vocabulary = [{id:'unloaded-local',term:'mitigate'} as unknown as StudyState['vocabulary'][number]];
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls[0].args.batch.lists).not.toHaveProperty('vocabulary');
  const { data } = await ensureAccountModule('vocabulary');
  expect((data as Partial<StudyState>).vocabulary![0].term).toBe('adapt');
  expect(mocks.reads.filter(table => table === 'lexicon')).toHaveLength(1);
});

test('prefetch rows cannot cross an account reset even if the old request finishes later', async () => {
  let release!: () => void;
  mocks.readPromises.sessions = new Promise<void>(resolve => { release = resolve; });
  mocks.rows.sessions = [{id:'old',payload:{id:'old'}}];
  const { hydrateState, ensureAccountModule, resetAccountStore } = await import('../../src/storage/remote');
  await hydrateState({modules:[],prefetchModules:['productive']});
  resetAccountStore();
  mocks.user = 'account-2';
  mocks.rows.sessions = [{id:'new',payload:{id:'new'}}];
  delete mocks.readPromises.sessions;
  await hydrateState({modules:[],prefetchModules:['productive']});
  release();
  const loaded = await ensureAccountModule('productive');
  expect((loaded.data as Partial<StudyState>).sessions!.map(row => row.id)).toEqual(['new']);
});

test('unused failed prefetch leaves base usable and module retry starts fresh reads', async () => {
  mocks.readError = 'sessions';
  const { hydrateState, ensureAccountModule, getCollectionStatuses } = await import('../../src/storage/remote');
  const state = await hydrateState({modules:[],prefetchModules:['productive']});
  expect(state.plans).toHaveLength(1);
  expect(getCollectionStatuses().sessions).toBe('unloaded');
  mocks.readError = null;
  await ensureAccountModule('productive');
  expect(mocks.reads.filter(table => table === 'sessions')).toHaveLength(2);
});

test('bank prefetch waits for verified identity, overlaps base load, and leaves base banks empty', async () => {
  let releaseSession!: () => void, releaseBase!: () => void;
  const verified = new Promise<void>(resolve => { releaseSession = resolve; });
  mocks.sessions.push({user:'account-1',promise:verified});
  mocks.readPromises.plans = new Promise<void>(resolve => { releaseBase = resolve; });
  mocks.rows.writing_questions = [{id:'q',payload:{title:'Question'}}];
  const { hydrateState, ensureQuestionBank } = await import('../../src/storage/remote');
  const loading = hydrateState({modules:[],prefetchBanks:['writing','writing']});
  await Promise.resolve();
  expect(mocks.reads).not.toContain('writing_questions');
  releaseSession();
  await vi.waitFor(() => expect(mocks.reads).toContain('writing_questions'));
  releaseBase();
  const base = await loading;
  expect(base.questions).toEqual([]);
  expect(await ensureQuestionBank('writing')).toEqual([{id:'q',title:'Question'}]);
  expect(mocks.reads.filter(table => table === 'writing_questions')).toHaveLength(1);
});

test('bank prefetch failure does not block base hydration and a later bank read retries', async () => {
  mocks.readError = 'writing_questions';
  const { hydrateState, ensureQuestionBank } = await import('../../src/storage/remote');
  const base = await hydrateState({modules:[],prefetchBanks:['writing']});
  expect(base.plans).toHaveLength(1);
  expect(base.questions).toEqual([]);
  await vi.waitFor(() => expect(mocks.reads).toContain('writing_questions'));
  await expect(ensureQuestionBank('writing')).rejects.toThrow('Read failed');
  mocks.readError = null;
  mocks.rows.writing_questions = [{id:'q',payload:{title:'Retry'}}];
  expect(await ensureQuestionBank('writing')).toEqual([{id:'q',title:'Retry'}]);
  expect(mocks.reads.filter(table => table === 'writing_questions')).toHaveLength(2);
});

test('module loads deduplicate in flight and normalize only their own collections', async () => {
  mocks.rows.sessions = [{ id: 'session', payload: { id: 'session', skill: 'writing' } }];
  const { hydrateState, ensureAccountModule } = await import('../../src/storage/remote');
  await hydrateState({ modules: [] });
  mocks.reads = [];
  const [first, second] = await Promise.all([ensureAccountModule('productive'), ensureAccountModule('productive')]);
  expect(first).toEqual(second);
  expect(Object.keys(first.data)).toEqual(['sessions', 'assessments', 'errors', 'stories', 'drafts']);
  expect((first.data as Partial<StudyState>).sessions![0].id).toBe('session');
  expect(mocks.reads).toEqual(['sessions', 'assessments', 'errors', 'stories', 'drafts']);
  await ensureAccountModule('productive');
  expect(mocks.reads).toHaveLength(5);
});

test('failed module reads remain unloaded for saving and can be retried', async () => {
  const { hydrateState, ensureAccountModule, getCollectionStatuses, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState({ modules: [] });
  mocks.readError = 'sessions';
  await expect(ensureAccountModule('productive')).rejects.toThrow('Read failed');
  expect(getCollectionStatuses().sessions).toBe('error');
  state.sessions = [{ id: 'unsafely-loaded' } as unknown as StudyState['sessions'][number]];
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls).toEqual([]);
  mocks.readError = null;
  await ensureAccountModule('productive');
  expect(getCollectionStatuses().sessions).toBe('ready');
});

test('an old module read cannot publish into a replacement account', async () => {
  const { hydrateState, ensureAccountModule, resetAccountStore, getCollectionStatuses } = await import('../../src/storage/remote');
  await hydrateState({ modules: [] });
  let resolve!: () => void;
  mocks.readPromises.sessions = new Promise<void>(done => { resolve = done; });
  const loading = ensureAccountModule('productive');
  const rejected = expect(loading).rejects.toThrow('superseded');
  resetAccountStore();
  expect(mocks.readSignals.sessions.aborted).toBe(true);
  mocks.user = 'account-2';
  await hydrateState({ modules: [] });
  resolve();
  await rejected;
  expect(getCollectionStatuses().sessions).toBe('unloaded');
});

test('only the correct transaction acknowledgement advances the snapshot', async () => {
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState({ modules: ['productive'] });
  state.drafts.q1.text = 'Changed';
  mocks.workspaceResult = { id: 'wrong-operation', alreadyCommitted: false };
  expect(await saveState(state)).toBe(false);
  const batch = mocks.rpcCalls[0].args.batch;
  mocks.workspaceResult = null;
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls[1].args.batch).toEqual(batch);
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls).toHaveLength(2);
});

test('public banks and samples deduplicate and samples load by requested topic only', async () => {
  mocks.rows.writing_questions = [{ id: 'q', payload: { title: 'Writing' } }];
  mocks.rows.speaking_samples = [{ id: 'topic-1', payload: { answer: 'One' } }, { id: 'topic-2', payload: { answer: 'Two' } }];
  const { hydrateState, ensureQuestionBank, ensureSpeakingSample } = await import('../../src/storage/remote');
  await hydrateState({ modules: [] });
  mocks.reads = [];
  expect(await ensureQuestionBank('writing')).toEqual([{ id: 'q', title: 'Writing' }]);
  await ensureQuestionBank('writing');
  expect(mocks.reads).toEqual(['writing_questions']);
  expect(await ensureSpeakingSample('topic-2')).toEqual({ id: 'topic-2', answer: 'Two' });
});

test('complete account loading includes unloaded modules and excludes public catalogs', async () => {
  mocks.rows.lexicon = [{ id: 'legacy', payload: { id: 'legacy', term: 'adapt' } }];
  const { hydrateState, ensureCompleteAccount, getCollectionStatuses } = await import('../../src/storage/remote');
  await hydrateState({ modules: [] });
  mocks.reads = [];
  const complete = await ensureCompleteAccount();
  expect(complete.vocabulary![0].term).toBe('adapt');
  expect(Object.values(getCollectionStatuses()).every(status => status === 'ready')).toBe(true);
  expect(mocks.reads).not.toContain('writing_questions');
  expect(mocks.reads).not.toContain('speaking_samples');
  expect(mocks.reads).toContain('exam_attempts');
});

test('a workspace response from the old generation never acknowledges the new account', async () => {
  const { hydrateState, resetAccountStore, saveState } = await import('../../src/storage/remote');
  const first = await hydrateState({ modules: [] });
  first.plans[0].status = 'completed';
  let resolve!: () => void;
  mocks.rpcPromise = new Promise<void>(done => { resolve = done; });
  const toast = vi.fn();
  const saving = saveState(first, toast);
  await Promise.resolve();
  await Promise.resolve();
  const write = mocks.signal!;
  resetAccountStore();
  expect(write.aborted).toBe(false);
  mocks.user = 'account-2';
  const second = await hydrateState({ modules: [] });
  resolve();
  expect(await saving).toBe(false);
  expect(toast).not.toHaveBeenCalled();
  mocks.rpcPromise = null;
  second.plans[0].status = 'completed';
  expect(await saveState(second)).toBe(true);
  expect(mocks.rpcCalls[1].args.batch.lists.plans.upserts).toHaveLength(1);
});

test('changes made while a workspace RPC is pending remain available for the next save', async () => {
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState({ modules: ['productive'] });
  state.drafts.q1.text = 'First edit';
  let resolve!: () => void;
  mocks.rpcPromise = new Promise<void>(done => { resolve = done; });
  const saving = saveState(state);
  await Promise.resolve();
  await Promise.resolve();
  state.drafts.q1.text = 'Second edit';
  resolve();
  expect(await saving).toBe(true);
  mocks.rpcPromise = null;
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls[1].args.batch.drafts!.upserts[0].payload.text).toBe('Second edit');
});

test('in-place changes after hydration produce plan and draft upserts with current metadata', async () => {
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  expect(state.schemaVersion).toBe(13);
  state.plans[0].status = 'in_progress';
  state.plans[0].startedAt = '2026-10-10T00:00:00.000Z';
  state.drafts.q1.text = 'After';
  state.drafts.q1.targetErrorIds!.push('target-2');
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts.find(call => call.table === 'plans')!.rows[0]).toMatchObject({ user_id: 'account-1', id: 'p1', payload: { status: 'in_progress', startedAt: '2026-10-10T00:00:00.000Z', targetErrorIds: ['target-1'] } });
  expect(mocks.upserts.find(call => call.table === 'drafts')!.rows[0]).toMatchObject({ user_id: 'account-1', id: 'q1', payload: { text: 'After', practiceMode: 'overview', targetErrorIds: ['target-1', 'target-2'] } });
  mocks.upserts = [];
  state.plans[0].status = 'completed';
  expect(await saveState(state)).toBe(true);
  expect((mocks.upserts.find(call => call.table === 'plans')!.rows[0].payload as Record<string, unknown>).status).toBe('completed');
});

test('exam hydration and retries persist separate account rows without creating writing sessions', async () => {
  const stamp = '2026-10-11T00:00:00.000Z';
  mocks.rows.exam_attempts = [{ id: 'exam-1', payload: { id: 'exam-1', skill: 'reading', sourceId: 'paper', sectionIds: ['section'], mode: 'practice', status: 'active', responses: { q: 'before' }, evidence: {}, keywords: {}, errorReasons: {}, startedAt: stamp, updatedAt: stamp, hintsEnabled: true, elapsedSeconds: 0 } }];
  mocks.rows.intensive_sessions = [{ id: 'intensive-1', payload: { id: 'intensive-1', sectionId: 'section', sentenceId: 'line', stage: 6, gist: '', transcriptInput: 'text', replayCount: 1, listened: true, revealed: false, dictationResult: 'correct', errorReasons: [], updatedAt: stamp, speed: 1, loop: false } }];
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  expect(state.sessions).toEqual([]);
  expect(state.examAttempts[0].responses.q).toBe('before');
  expect(state.intensiveSessions[0].stage).toBe(6);
  state.examAttempts[0].responses.q = 'after';
  state.intensiveSessions[0].replayCount = 2;
  mocks.failTable = 'intensive_sessions';
  expect(await saveState(state)).toBe(false);
  mocks.upserts = [];
  mocks.failTable = null;
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts.find(call => call.table === 'exam_attempts')!.rows[0]).toMatchObject({ user_id: 'account-1', payload: { responses: { q: 'after' } } });
  expect((mocks.upserts.find(call => call.table === 'intensive_sessions')!.rows[0].payload as Record<string, unknown>).replayCount).toBe(2);
  expect(mocks.upserts.some(call => call.table === 'sessions')).toBe(false);
  mocks.upserts = [];
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts).toEqual([]);
});

test('failed save can retry the same payload and successful duplicate save does not rewrite rows', async () => {
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.sessions.push({ id: 'attempt-1', skill: 'writing', essay: 'Candidate response.', practiceMode: 'full', targetErrorIds: ['target-1'] } as unknown as StudyState['sessions'][number]);
  state.errors.push({ id: 'attempt-1-manual-error-0', sourceSessionId: 'attempt-1', code: 'TA-DATA', text: 'Wrong figure.' } as unknown as StudyState['errors'][number]);
  state.plans[0].status = 'completed';
  mocks.failTable = 'plans';
  expect(await saveState(state)).toBe(false);
  expect(mocks.rpcCalls).toHaveLength(1);
  expect(mocks.rpcCalls[0].name).toBe('commit_workspace_changes');
  const firstBatch = structuredClone(mocks.rpcCalls[0].args.batch);
  const firstErrors = mocks.upserts.find(call => call.table === 'errors')!.rows;
  mocks.upserts = [];
  mocks.failTable = null;
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls[1].args.batch).toEqual(firstBatch);
  expect(mocks.upserts.find(call => call.table === 'errors')!.rows.map(row => row.id)).toEqual(firstErrors.map(row => row.id));
  expect(mocks.upserts.find(call => call.table === 'sessions')!.rows[0].payload).toEqual(state.sessions[0]);
  mocks.upserts = [];
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts).toEqual([]);
});

test('a queued account A save does not execute against account B after reset', async () => {
  const { hydrateState, saveState, resetAccountStore } = await import('../../src/storage/remote');
  await hydrateState();
  const stateA = { plans: [{ id: 'a', status: 'pending' }], drafts: {}, sessions: [], assessments: [], lexicon: [], errors: [], stories: [], settings: {}, activePlanId: null, reviewedAt: null } as unknown as StudyState;
  const pending = makeDeferred();
  mocks.sessions.push({ user: 'account-1', promise: pending.promise });
  let saveA: boolean | undefined;
  const runA = saveState(stateA).then(value => { saveA = value; return value; });
  mocks.user = 'account-2';
  resetAccountStore();
  await actResolve(pending, true);
  await runA;
  expect(saveA).toBe(false);
  expect(mocks.upserts).toEqual([]);
});

test('a stale hydration result cannot replace a newer account snapshot', async () => {
  const { hydrateState, resetAccountStore } = await import('../../src/storage/remote');
  const old = makeDeferred();
  mocks.sessions.push({ user: 'account-a', promise: old.promise });
  const oldLoad = hydrateState();
  const rejected = expect(oldLoad).rejects.toThrow('superseded');
  resetAccountStore();
  mocks.user = 'account-b';
  const current = await hydrateState();
  expect(current.schemaVersion).toBe(13);
  await actResolve(old, true);
  await rejected;
});

async function actResolve(deferred: MockDeferred, value: boolean) {
  deferred.resolve(value);
  await Promise.resolve();
  await Promise.resolve();
}

test('legacy hydration is saved into vocabulary tables without writing lexicon or fetching public vocabulary catalogs', async () => {
  mocks.rows.lexicon = [{ id: 'legacy-word', payload: { id: 'legacy-word', term: 'mitigate', meaning: 'reduce harm', reviewCount: 3 } }];
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  expect(state).not.toHaveProperty('lexicon');
  expect(state.vocabulary).toHaveLength(1);
  expect(mocks.reads).not.toContain('word_entries');
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts.some(call => call.table === 'vocabulary')).toBe(true);
  expect(mocks.upserts.some(call => call.table === 'lexicon')).toBe(false);
});

test('atomic import advances only vocabulary snapshot and failed import retries the full diff', async () => {
  const { hydrateState, saveVocabularyImport, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabulary.push({ id: 'word', lemma: 'mitigate', term: 'mitigate' } as unknown as StudyState['vocabulary'][number]);
  state.vocabularyImportBatches.push({ id: 'batch-1', createdAt: '2026-10-10T00:00:00Z' });
  state.plans[0].status = 'completed';
  state.drafts.q1.text = 'Edited during import';
  mocks.rpcError = new Error('Rejected transaction');
  expect(await saveVocabularyImport(state, 'batch-1')).toBe(false);
  mocks.rpcError = null;
  expect(await saveVocabularyImport(state, 'batch-1')).toBe(true);
  expect(mocks.rpcCalls[1].args.batch.lists.vocabulary).toHaveLength(1);
  expect(mocks.rpcCalls[1].args.batch.lists).not.toHaveProperty('plans');
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts.some(call => call.table === 'vocabulary')).toBe(false);
  expect((mocks.upserts.find(call => call.table === 'plans')!.rows[0].payload as Record<string, unknown>).status).toBe('completed');
  expect((mocks.upserts.find(call => call.table === 'drafts')!.rows[0].payload as Record<string, unknown>).text).toBe('Edited during import');
});

test('import acknowledges only its upserts and leaves vocabulary deletions for the workspace transaction', async () => {
  mocks.rows.vocabulary = [{ id: 'kept-word', payload: { id: 'kept-word', term: 'adapt' } }];
  const { hydrateState, saveVocabularyImport, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabulary = [{ id: 'new-word', term: 'mitigate' } as unknown as StudyState['vocabulary'][number]];
  state.vocabularyImportBatches.push({ id: 'new-import' });
  expect(await saveVocabularyImport(state, 'new-import')).toBe(true);
  expect(await saveState(state)).toBe(true);
  const workspace = mocks.rpcCalls.find(call => call.name === 'commit_workspace_changes');
  expect(workspace?.args.batch.lists.vocabulary).toEqual({ upserts: [], deletes: ['kept-word'] });
});

test('an import awaiting authentication cannot run after an account reset', async () => {
  const { hydrateState, saveVocabularyImport, resetAccountStore } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularyImportBatches.push({ id: 'batch-1' });
  const pending = makeDeferred();
  mocks.sessions.push({ user: 'account-1', promise: pending.promise });
  const importing = saveVocabularyImport(state, 'batch-1');
  resetAccountStore();
  mocks.user = 'account-2';
  await actResolve(pending, true);
  expect(await importing).toBe(false);
  expect(mocks.rpcCalls).toEqual([]);
});

test('replayed import batches do not acknowledge vocabulary edits that were not committed', async () => {
  const { hydrateState, saveVocabularyImport, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabulary.push({ id: 'new-word', term: 'mitigate' } as unknown as StudyState['vocabulary'][number]);
  state.vocabularyImportBatches.push({ id: 'existing-batch' });
  mocks.rpcResult = { id: 'existing-batch', alreadyCommitted: true };
  expect(await saveVocabularyImport(state, 'existing-batch')).toBe(true);
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts.find(call => call.table === 'vocabulary')!.rows[0].id).toBe('new-word');
});

test('legacy catalog query scopes normalize before remote reads and retain neutral row ids', async () => {
  const unitId='ielts-vocabulary-chapter-01-group-01';
  mocks.rows.wordbooks=[{id:'ielts-vocabulary',payload:{id:'ielts-vocabulary'}}];
  mocks.rows.wordbook_units=[{id:unitId,payload:{id:unitId,bookId:'ielts-vocabulary',sourceUnitId:'21795',kind:'group'}}];
  mocks.rows.wordbook_memberships=[{id:unitId+'-member-001',payload:{id:unitId+'-member-001',bookId:'ielts-vocabulary',unitId,entryId:'ve-x'}}];
  mocks.rows.word_entries=[{id:'ve-x',payload:{id:'ve-x',term:'word'}}];
  const {loadVocabularyCatalog}=await import('../../src/storage/remote');
  const result=await loadVocabularyCatalog({bookId:'guixue:10174',unitId:'21795'});
  expect(result.units[0]).toMatchObject({id:unitId,sourceUnitId:'21795'});
  expect(result.books[0].id).toBe('ielts-vocabulary');
  expect(result.memberships).toHaveLength(1);
});

test('lazy vocabulary catalog loads bounded selected book memberships and exact term matches', async () => {
  mocks.rows.wordbooks = [{ id: 'book', payload: { id: 'book', title: 'Selected book' } }, { id: 'other', payload: { id: 'other' } }];
  mocks.rows.wordbook_units = [{ id: 'unit', payload: { id: 'unit', bookId: 'book' } }];
  mocks.rows.wordbook_memberships = [{ id: 'm1', payload: { id: 'm1', bookId: 'book', entryId: 'word-1' } }, { id: 'm2', payload: { id: 'm2', bookId: 'book', entryId: 'word-2' } }, { id: 'm3', payload: { id: 'm3', bookId: 'other', entryId: 'word-3' } }];
  mocks.rows.word_entries = ['mitigate', 'adapt', 'unrelated'].map((term, index) => ({ id: `word-${index + 1}`, payload: { id: `word-${index + 1}`, term } }));
  const { loadVocabularyCatalog } = await import('../../src/storage/remote');
  const result = await loadVocabularyCatalog({ bookId: 'book', limit: 1 });
  expect(result.entries.map(row => (row as { term?: string }).term)).toEqual(['mitigate']);
  expect(result.memberships).toHaveLength(1);
  expect(result.nextOffset).toBe(1);
  expect((await loadVocabularyCatalog({ term: '  MITIGATE ' })).entries.map(row => (row as { term?: string }).term)).toEqual(['mitigate']);
  mocks.reads = [];
  expect((await loadVocabularyCatalog()).entries).toEqual([]);
  expect(mocks.reads).toEqual(['wordbooks']);
});

function completedVocabularySession(id = 'practice-1'): VocabularySessionRecord {
  return { id, status: 'submitted', mode: 'learn', submittedAt: '2026-10-10T01:00:00.000Z', summary: { completed: 1, correct: 1 } } as unknown as VocabularySessionRecord;
}

test('session completion uses one atomic RPC and retries every row after failure', async () => {
  const { hydrateState, saveVocabularySession } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularySessions = [completedVocabularySession()];
  state.vocabulary.push({ id: 'word-1', term: 'mitigate' } as unknown as StudyState['vocabulary'][number]);
  state.vocabularyStates.push({ id: 'word-1', vocabularyId: 'word-1', recognition: 1 } as unknown as StudyState['vocabularyStates'][number]);
  state.vocabularyReviews.push({ id: 'practice-1:word-1', sessionId: 'practice-1', vocabularyId: 'word-1', rating: 'good' } as unknown as StudyState['vocabularyReviews'][number]);
  state.plans[0].status = 'completed';
  mocks.rpcError = new Error('Rejected transaction');
  const onError = vi.fn();
  expect(typeof saveVocabularySession).toBe('function');
  expect(await saveVocabularySession(state, 'practice-1', onError)).toBe(false);
  expect(onError).toHaveBeenCalledOnce();
  expect(mocks.upserts).toEqual([]);
  mocks.rpcError = null;
  mocks.rpcResult = { id: 'practice-1', alreadyCommitted: false };
  expect(await saveVocabularySession(state, 'practice-1')).toBe(true);
  const { name, args } = mocks.rpcCalls[1];
  expect(name).toBe('commit_vocabulary_session');
  expect(args.batch).toMatchObject({ id: 'practice-1', session: { id: 'practice-1', status: 'submitted' } });
  expect(args.batch.lists.vocabulary).toEqual([{ id: 'word-1', payload: { id: 'word-1', term: 'mitigate' } }]);
  expect(args.batch.lists.vocabularyReviews).toHaveLength(1);
  expect(args.batch.lists).not.toHaveProperty('plans');
  expect(args.batch.lists).not.toHaveProperty('vocabularyImportBatches');
});

test('session commit acknowledges its upserts without acknowledging drafts, plans, or list deletions', async () => {
  mocks.rows.vocabulary = [{ id: 'kept-word', payload: { id: 'kept-word', term: 'adapt' } }];
  const { hydrateState, saveVocabularySession, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularySessions = [completedVocabularySession()];
  state.vocabulary = [{ id: 'new-word', term: 'mitigate' } as unknown as StudyState['vocabulary'][number]];
  state.plans[0].status = 'completed';
  state.drafts.q1.text = 'Live writing draft';
  mocks.rpcResult = { id: 'practice-1', alreadyCommitted: false };
  expect(await saveVocabularySession(state, 'practice-1')).toBe(true);
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts.some(call => call.table === 'vocabulary')).toBe(false);
  expect(mocks.upserts.some(call => call.table === 'vocabulary_sessions')).toBe(false);
  expect((mocks.upserts.find(call => call.table === 'plans')!.rows[0].payload as Record<string, unknown>).status).toBe('completed');
  expect((mocks.upserts.find(call => call.table === 'drafts')!.rows[0].payload as Record<string, unknown>).text).toBe('Live writing draft');
  expect(mocks.deletes).toEqual([{ table: 'vocabulary', userId: 'account-1', ids: ['kept-word'] }]);
});

test('session completion never runs after authentication is superseded even by the same account', async () => {
  const { hydrateState, saveVocabularySession, resetAccountStore } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularySessions = [completedVocabularySession()];
  const pending = makeDeferred();
  mocks.sessions.push({ user: 'account-1', promise: pending.promise });
  const saving = saveVocabularySession(state, 'practice-1');
  resetAccountStore();
  await hydrateState();
  await actResolve(pending, true);
  expect(await saving).toBe(false);
  expect(mocks.rpcCalls).toEqual([]);
});

test('a completed session response cannot acknowledge a replacement account snapshot', async () => {
  const { hydrateState, saveVocabularySession, resetAccountStore, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularySessions = [completedVocabularySession()];
  const pending = makeDeferred();
  mocks.rpcPromise = pending.promise as unknown as Promise<void>;
  mocks.rpcResult = { id: 'practice-1', alreadyCommitted: false };
  const saving = saveVocabularySession(state, 'practice-1');
  await Promise.resolve();
  await Promise.resolve();
  resetAccountStore();
  mocks.user = 'account-2';
  const replacement = await hydrateState();
  await actResolve(pending, true);
  expect(await saving).toBe(false);
  replacement.vocabulary.push({ id: 'account-2-word', term: 'adapt' } as unknown as StudyState['vocabulary'][number]);
  expect(await saveState(replacement)).toBe(true);
  expect(mocks.upserts.find(call => call.table === 'vocabulary')!.rows[0]).toMatchObject({ user_id: 'account-2', id: 'account-2-word' });
});

test('session replay does not acknowledge later vocabulary edits', async () => {
  const { hydrateState, saveVocabularySession, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularySessions = [completedVocabularySession()];
  state.vocabulary.push({ id: 'later-word', term: 'mitigate' } as unknown as StudyState['vocabulary'][number]);
  mocks.rpcResult = { id: 'practice-1', alreadyCommitted: true };
  expect(await saveVocabularySession(state, 'practice-1')).toBe(true);
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts.find(call => call.table === 'vocabulary')!.rows[0].id).toBe('later-word');
});

test('a replay followed by a new session never resends another session history', async () => {
  const { hydrateState, saveVocabularySession } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularySessions = [completedVocabularySession()];
  for (const key of ['vocabularyReviews', 'vocabularyEvidence', 'vocabularyActivities'] as const) {
    (state[key] as unknown[]).push({ id: `practice-1:${key}`, sessionId: 'practice-1' });
  }
  mocks.rpcError = { message: 'Response lost after commit' };
  expect(await saveVocabularySession(state, 'practice-1')).toBe(false);
  mocks.rpcError = null;
  mocks.rpcResult = { id: 'practice-1', alreadyCommitted: true };
  expect(await saveVocabularySession(state, 'practice-1')).toBe(true);
  state.vocabularySessions.push({ ...completedVocabularySession(), id: 'practice-2' });
  for (const key of ['vocabularyReviews', 'vocabularyEvidence', 'vocabularyActivities'] as const) {
    (state[key] as unknown[]).push({ id: `practice-2:${key}`, sessionId: 'practice-2' });
  }
  mocks.rpcResult = { id: 'practice-2', alreadyCommitted: false };
  expect(await saveVocabularySession(state, 'practice-2')).toBe(true);
  for (const key of ['vocabularyReviews', 'vocabularyEvidence', 'vocabularyActivities'] as const) {
    expect((mocks.rpcCalls.at(-1)!.args.batch.lists[key] as unknown as MockRow[]).map(row => row.payload.sessionId)).toEqual(['practice-2']);
  }
});

test('session completion rejects missing or unfinished session records before an RPC', async () => {
  const { hydrateState, saveVocabularySession } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularySessions = [{ id: 'practice-1', status: 'active', summary: null } as unknown as VocabularySessionRecord];
  expect(await saveVocabularySession(state, 'missing')).toBe(false);
  expect(await saveVocabularySession(state, 'practice-1')).toBe(false);
  expect(mocks.rpcCalls).toEqual([]);
});

test('adding session storage does not change the vocabulary import RPC collections', async () => {
  const { hydrateState, saveVocabularyImport } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularyImportBatches.push({ id: 'batch-1' });
  state.vocabularySessions = [completedVocabularySession()];
  expect(await saveVocabularyImport(state, 'batch-1')).toBe(true);
  expect(mocks.rpcCalls[0].args.batch.lists).not.toHaveProperty('vocabularySessions');
});

test('hydration loads submitted vocabulary history without rewriting it on an unchanged save', async () => {
  mocks.rows.vocabulary_sessions = [{ id: 'practice-1', payload: completedVocabularySession() }];
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  expect(state.vocabularySessions).toEqual([completedVocabularySession()]);
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts.some(call => call.table === 'vocabulary_sessions')).toBe(false);
});

test('an invalid session acknowledgement does not advance the account snapshot', async () => {
  const { hydrateState, saveVocabularySession, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularySessions = [completedVocabularySession()];
  state.vocabulary.push({ id: 'not-acknowledged', term: 'adapt' } as unknown as StudyState['vocabulary'][number]);
  mocks.rpcResult = { id: 'different-session', alreadyCommitted: false };
  expect(await saveVocabularySession(state, 'practice-1')).toBe(false);
  expect(await saveState(state)).toBe(true);
  expect(mocks.upserts.find(call => call.table === 'vocabulary')!.rows[0].id).toBe('not-acknowledged');
});

test('edits made while the session RPC is pending remain available for a later save', async () => {
  const { hydrateState, saveVocabularySession, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState();
  state.vocabularySessions = [completedVocabularySession()];
  state.vocabulary.push({ id: 'word-1', term: 'adapt' } as unknown as StudyState['vocabulary'][number]);
  const pending = makeDeferred();
  mocks.rpcPromise = pending.promise as unknown as Promise<void>;
  mocks.rpcResult = { id: 'practice-1', alreadyCommitted: false };
  const saving = saveVocabularySession(state, 'practice-1');
  await Promise.resolve();
  await Promise.resolve();
  state.vocabulary[0].term = 'later edit';
  await actResolve(pending, true);
  expect(await saving).toBe(true);
  expect(await saveState(state)).toBe(true);
  expect((mocks.upserts.find(call => call.table === 'vocabulary')!.rows[0].payload as Record<string, unknown>).term).toBe('later edit');
});

test('ensureSpeakingSample times out hung reads at 15s and honors force: true on retry', async () => {
  vi.useFakeTimers();
  mocks.rows.speaking_samples = [{ id: 't1', payload: { sampleAnswer: 'Cached sample' } }];
  mocks.readPromises.speaking_samples = new Promise(() => {});
  const { ensureSpeakingSample, hydrateState } = await import('../../src/storage/remote');
  await hydrateState({ modules: [] });

  const timedOut = ensureSpeakingSample('t1').catch(error => error);
  await vi.advanceTimersByTimeAsync(15_000);
  const error = await timedOut;
  expect(error).toBeInstanceOf(Error);
  expect(error.message).toMatch(/too long|timeout/i);

  delete mocks.readPromises.speaking_samples;
  const fresh = await ensureSpeakingSample('t1', { force: true });
  expect(fresh).toEqual({ id: 't1', sampleAnswer: 'Cached sample' });
  expect(mocks.reads.filter(table => table === 'speaking_samples')).toHaveLength(2);
});

test('classifySaveError treats PT409 and HTTP 409 as PLANNING_CONFLICT', async () => {
  const { classifySaveError } = await import('../../src/storage/remote');
  expect(classifySaveError({ code: 'PT409', message: 'Conflict' }).code).toBe('PLANNING_CONFLICT');
  expect(classifySaveError({ status: 409, message: 'Conflict' }).code).toBe('PLANNING_CONFLICT');
});

test('saveState syncs planStamp on valid 32-hex receipts and preserves existing stamp on profile-only saves', async () => {
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  const state = await hydrateState({ modules: [] });

  // 1. Profile-only save omitting planStamp retains the hydrated planStamp ('a'.repeat(32))
  state.settings.dailyMinutes = 45;
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls.at(-1)!.args.batch.baseline).not.toHaveProperty('planStamp');

  // 2. Non-plans save returning a valid 32-hex planStamp updates cached planStamp
  const stampB = 'b'.repeat(32);
  mocks.workspaceResult = batch => ({ id: batch.id, alreadyCommitted: false, planStamp: stampB });
  state.settings.dailyMinutes = 50;
  expect(await saveState(state)).toBe(true);

  // 3. Subsequent plan save sends the synced stampB in baseline.planStamp
  const stampC = 'c'.repeat(32);
  mocks.workspaceResult = batch => ({ id: batch.id, alreadyCommitted: false, planStamp: stampC });
  state.plans[0].title = 'Updated after non-plans planStamp sync';
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls.at(-1)!.args.batch.baseline!.planStamp).toBe(stampB);

  // 4. Subsequent plan save receives stampC
  state.plans[0].title = 'Updated again';
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls.at(-1)!.args.batch.baseline!.planStamp).toBe(stampC);
});

test('saveState ignores invalid planStamp on non-plans commits', async () => {
  const { hydrateState, saveState } = await import('../../src/storage/remote');
  mocks.planStamp = 'a'.repeat(32);
  const state = await hydrateState({ modules: [] });

  mocks.workspaceResult = batch => ({ id: batch.id, alreadyCommitted: false, planStamp: 'not-a-hex-stamp' });
  state.settings.dailyMinutes = 55;
  expect(await saveState(state)).toBe(true);

  mocks.workspaceResult = null;
  state.plans[0].title = 'After invalid non-plans stamp';
  expect(await saveState(state)).toBe(true);
  expect(mocks.rpcCalls.at(-1)!.args.batch.baseline!.planStamp).toBe('a'.repeat(32));
});

test('remote.ts and storage/index.ts use direct leaf domain imports instead of the ../domain barrel', async () => {
  const { readFileSync } = await import('node:fs');
  const remoteSrc = readFileSync('src/storage/remote.ts', 'utf8');
  const indexSrc = readFileSync('src/storage/index.ts', 'utf8');
  expect(remoteSrc).not.toMatch(/from\s+['"]\.\.\/domain['"]/);
  expect(indexSrc).not.toMatch(/from\s+['"]\.\.\/domain['"]/);
});

test('ensureAccountModule(vocabularyCore) runs table reads and vocabulary_sessions pagination concurrently and bounds failed session payload batches at 4', async () => {
  let releaseVocabulary!: () => void;
  mocks.readPromises.vocabulary = new Promise<void>(resolve => { releaseVocabulary = resolve; });

  const failedIds = Array.from({ length: 400 }, (_, i) => `vs-fail-${String(i).padStart(3, '0')}`);
  const ts = (i: number) => `2026-10-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`;
  mocks.rows.vocabulary = failedIds.map((_, i) => ({
    id: `e-${i}`,
    payload: {
      id: `e-${i}`,
      term: `term${i}`,
      category: 'word',
      meaning: 'Meaning',
      example: 'Example.',
      tags: [],
      sources: [],
      senses: [{ id: 's1', definition: 'Meaning', example: 'Example.', pos: 'noun' }],
      createdAt: ts(i),
      updatedAt: ts(i),
    },
  }));
  mocks.rows.vocabulary_states = failedIds.map((_, i) => ({
    id: `state-${i}`,
    payload: {
      id: `state-${i}`,
      entryId: `e-${i}`,
      senseId: 's1',
      wrong: { active: true, modes: { dictation: { active: true, lastFailureAt: ts(i) } } },
    },
  }));
  mocks.rows.vocabulary_evidence = failedIds.map((sessionId, i) => ({
    id: `ev-${i}`,
    payload: {
      id: `ev-${i}`,
      entryId: `e-${i}`,
      senseId: 's1',
      mode: 'dictation',
      dimension: 'spelling',
      result: 'failure',
      occurredAt: ts(i),
      sessionId,
    },
  }));
  mocks.rows.vocabulary_sessions = failedIds.map(id => ({
    id,
    payload: { id, mode: 'dictation', status: 'submitted', results: [] },
  }));

  const remote = await import('../../src/storage/remote');
  await remote.hydrateState({ modules: [] });

  const loading = remote.ensureAccountModule('vocabularyCore');
  await new Promise(resolve => setTimeout(resolve, 0));

  // vocabulary_sessions metadata pagination must start concurrently with vocabulary table reads.
  expect(mocks.reads).toContain('vocabulary');
  expect(mocks.reads).toContain('vocabulary_sessions');

  let sessionInFlight = 0;
  let sessionPeakInFlight = 0;
  let releaseSessions!: () => void;
  let markFourInFlight!: () => void;
  const fourInFlight = new Promise<void>(resolve => { markFourInFlight = resolve; });
  let sessionGate = new Promise<void>(resolve => { releaseSessions = resolve; });
  mocks.readPromises.vocabulary_sessions = {
    then<TResult1 = void, TResult2 = never>(
      onFulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
      onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      sessionInFlight += 1;
      sessionPeakInFlight = Math.max(sessionPeakInFlight, sessionInFlight);
      if (sessionInFlight === 4) markFourInFlight();
      return sessionGate.then(() => { sessionInFlight -= 1; }).then(onFulfilled, onRejected);
    },
  };

  releaseVocabulary();
  await Promise.race([
    fourInFlight,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Expected 4 concurrent vocabulary_sessions batch reads')), 5000)),
  ]);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(sessionPeakInFlight).toBe(4);
  releaseSessions();
  sessionGate = Promise.resolve();
  delete mocks.readPromises.vocabulary_sessions;

  const result = await loading;
  expect((result.data.vocabularySessions as unknown[]).length).toBe(400);
});

test('loadPlanningRows fetches 80-ID chunks with bounded concurrency of 4', async () => {
  const ids = Array.from({ length: 400 }, (_, i) => `plan-${String(i).padStart(3, '0')}`);
  mocks.rows.plans = ids.map(id => ({ id, payload: { id, status: 'completed', dateKey: '2026-10-01' } }));

  const remote = await import('../../src/storage/remote');
  await remote.hydrateState({ modules: [] });

  let inFlight = 0;
  let peakInFlight = 0;
  let releaseNext!: () => void;
  let gate = new Promise<void>(resolve => { releaseNext = resolve; });

  mocks.readPromises.plans = {
    then<TResult1 = void, TResult2 = never>(
      onFulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
      onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      return gate.then(() => { inFlight -= 1; }).then(onFulfilled, onRejected);
    },
  };

  const pending = remote.loadPlanningRows(ids);
  await new Promise(resolve => setTimeout(resolve, 0));

  expect(peakInFlight).toBe(4);
  releaseNext();
  gate = Promise.resolve();
  delete mocks.readPromises.plans;

  const loaded = await pending;
  expect(loaded.plans).toHaveLength(400);
});
