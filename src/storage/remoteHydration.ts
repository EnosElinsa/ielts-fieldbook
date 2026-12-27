import { emptyState, migrateState, migrateStateAsync, STATE_VERSION, type StudyState } from '../domain/state';
import { dateKey } from '../domain/utils';
import { PLANNING_FIELDS, type PlanningEvidence, type PlanningEvidenceKey } from '../domain/planningEvidence';
import type { BoundPlanningEvidence } from '../lib/planningCompletion';
import { ensureLegacyVocabularyIdentities, normalizeVocabularyIdentities } from '../domain/vocabulary/identities';
import type { VocabularyStore } from '../domain/vocabulary/types';
import { getSupabase, supabaseConfigured } from '../lib/supabase';
import { requestTimeout } from '../lib/requestTimeout';
import { yieldForLargeData } from '../lib/yieldToBrowser';
import { clearReadCache } from '../lib/readCache';
import { accountGeneration, accountId, accountSignal, beginAccountLoad, setAccountIdentity } from './accountIdentity';
import { accountRead } from './accountRead';
import { ACCOUNT_MODULES, emptyCollectionStatuses, type AccountCollection, type AccountModule } from './accountModules';
import { profileStamp, rowsToDrafts, rowsToList, type UserListKey } from './sync';
import { ensureQuestionBank } from './remoteCatalog';
import {
  assertAccount,
  emptySnapshot,
  getCollectionStatuses,
  mapBounded,
  PAGE,
  remoteStore,
  selectCatalog,
  takeSnapshot,
  type AccountModuleResult,
  type AccountState,
  type StorageRow,
} from './remoteStore';

function accountModuleCollections(module: AccountModule): AccountCollection[] {
  const keys = ACCOUNT_MODULES[module];
  if (!keys) throw new Error('Unknown account module');
  return module.startsWith('vocabulary') ? [...keys, 'lexicon'] : module === 'productive' ? [...keys, 'drafts'] : [...keys];
}

async function readAccountCollection(table: string): Promise<StorageRow[]> {
  const scope = accountSignal();
  const rows: StorageRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await accountRead(signal => getSupabase().from(table)
      .select('id, payload, updated_at').order('id', { ascending: true })
      .abortSignal(signal).range(from, from + PAGE - 1), scope);
    if (error) throw error;
    const page = (data || []) as StorageRow[];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

function readAccountModuleRows(module: AccountModule, generation: number, owner: string | null, consume = false): Promise<unknown[]> {
  const existing = remoteStore.moduleRows.get(module);
  if (existing?.generation === generation && existing.owner === owner) {
    if (consume && existing.prefetched) {
      existing.prefetched = false;
      return existing.promise.catch(() => {
        assertAccount(generation, owner);
        if (remoteStore.moduleRows.get(module) === existing) remoteStore.moduleRows.delete(module);
        return readAccountModuleRows(module, generation, owner, true);
      });
    }
    return existing.promise;
  }
  const keys = ACCOUNT_MODULES[module];
  if (!keys) throw new Error('Unknown account module');
  const collections = accountModuleCollections(module);
  const promise: Promise<unknown[]> = (module === 'planning'
    ? readPlanningEvidence(generation, owner).then(rows => [rows])
    : Promise.all(collections.map(key => readAccountCollection(key === 'lexicon' || key === 'drafts' ? key : USER_TABLES[key as UserListKey]))))
    .then(rows => { assertAccount(generation, owner); return rows; });
  const pending = { generation, owner, promise, prefetched: !consume };
  remoteStore.moduleRows.set(module, pending);
  // Prefetch failure must not reject an otherwise usable base workspace.
  void promise.catch(() => { if (remoteStore.moduleRows.get(module) === pending) remoteStore.moduleRows.delete(module); });
  return promise;
}

import { USER_TABLES } from './sync';

async function readPlanningEvidence(generation: number, owner: string | null): Promise<PlanningEvidence[]> {
  const scope = accountSignal();
  return Promise.all((Object.keys(PLANNING_FIELDS) as PlanningEvidenceKey[]).filter(key =>
    key !== 'vocabularySessions' && remoteStore.statuses[key] !== 'ready',
  ).map(async key => {
    const fields = PLANNING_FIELDS[key];
    const projection = ['id', ...fields.map(field => `${field}:payload->${field}`)].join(',');
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await accountRead(signal => getSupabase().from(USER_TABLES[key])
        .select(projection).order('id', { ascending: true }).abortSignal(signal).range(offset, offset + PAGE - 1), scope);
      assertAccount(generation, owner); if (error) throw error;
      const pageRows = (data || []) as unknown as Record<string, unknown>[];
      rows.push(...pageRows.map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null))));
      if (pageRows.length < PAGE) break;
    }
    return { id: key, rows };
  }));
}

async function readPlanningVocabularyEvidence(plans: StudyState['plans'], generation: number, owner: string | null): Promise<PlanningEvidence[]> {
  const ids = [...new Set<string>(plans.filter(plan => plan.kind === 'vocabulary'
    && plan.status === 'in_progress' && plan.startedAt && plan.target?.type === 'vocabulary').map(plan => plan.id))];
  if (!ids.length) return [];
  const scope = accountSignal();
  const projection = ['id', ...PLANNING_FIELDS.vocabularySessions.map(field => `${field}:payload->${field}`)].join(',');
  const rows: Record<string, unknown>[] = [];
  for (let start = 0; start < ids.length; start += 40) {
    const batch = ids.slice(start, start + 40);
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await accountRead(signal => getSupabase().from(USER_TABLES.vocabularySessions)
        .select(projection).in('payload->>planId', batch).eq('payload->>status', 'submitted')
        .order('id', { ascending: true }).abortSignal(signal).range(offset, offset + PAGE - 1), scope);
      assertAccount(generation, owner);
      if (error) throw error;
      const pageRows = (data || []) as unknown as Record<string, unknown>[];
      rows.push(...pageRows.map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value != null))));
      if (pageRows.length < PAGE) break;
    }
  }
  await ensureLegacyVocabularyIdentities(rows);
  assertAccount(generation, owner);
  return [{ id: 'vocabularySessions', rows: normalizeVocabularyIdentities({ vocabularySessions: rows }).vocabularySessions as Record<string, unknown>[] }];
}

// A plan may outlive its summary or a fully loaded practice page in this tab.
// Keep this second read narrow and detached from every writable snapshot.
const completionFields = {
  sessions: ['planId', 'skill', 'date', 'questionId', 'practiceMode', 'type', 'part', 'promptKey'],
  examAttempts: ['planId', 'reviewBindings', 'skill', 'mode', 'status', 'sectionIds', 'questionIds', 'pendingQuestionIds', 'unansweredQuestionIds', 'results', 'responses', 'errorReasons', 'evidence', 'completedAt', 'updatedAt', 'retryOfAttemptId', 'answerRevealed', 'checkedQuestionIds'],
  intensiveSessions: ['planId', 'sectionId', 'sentenceId', 'stage', 'completedAt', 'listeningReviews'],
  errors: ['resolved', 'lastReviewedAt'],
} as const;

export async function readBoundPlanningEvidence(plans: StudyState['plans']): Promise<BoundPlanningEvidence | undefined> {
  const generation = accountGeneration(), owner = accountId(), scope = accountSignal();
  if (!remoteStore.accountReady || !owner) return;
  const started = plans.filter(plan => plan.status === 'in_progress' && plan.startedAt && plan.target);
  if (!started.length) return;
  async function read(key: keyof typeof completionFields, column: string, values: string[]) {
    const ids = [...new Set(values.filter(Boolean))];
    const projection = ['id', ...completionFields[key].map(field => `${field}:payload->${field}`)].join(',');
    const rows: Record<string, unknown>[] = [];
    for (let start = 0; start < ids.length; start += 40) {
      const batch = ids.slice(start, start + 40);
      for (let offset = 0; ; offset += PAGE) {
        const { data, error } = await accountRead(signal => getSupabase().from(USER_TABLES[key])
          .select(projection).in(column, batch).order('id', { ascending: true })
          .abortSignal(signal).range(offset, offset + PAGE - 1), scope);
        assertAccount(generation, owner);
        if (error) throw error;
        const page = (data || []) as unknown as Record<string, unknown>[];
        rows.push(...page.map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value != null))));
        if (page.length < PAGE) break;
      }
    }
    return rows;
  }
  const [sessions, sections, reviews, intensiveSessions, errors, vocabulary] = await Promise.all([
    read('sessions', 'payload->>planId', started.flatMap(({ id, target, kind }) =>
      target?.type === 'question' && !kind?.endsWith('-mock') ? [id] : [])),
    read('examAttempts', 'payload->>planId', started.flatMap(({ id, target }) =>
      target?.type === 'section' ? [id] : [])),
    // The attempt retains its original practice plan, even after a later review.
    read('examAttempts', 'id', started.flatMap(({ target }) =>
      target?.type === 'exam-review' && target.attemptId ? [target.attemptId] : [])),
    // A later listening check binds the review inside the original sentence row.
    read('intensiveSessions', 'payload->>sentenceId', started.flatMap(({ target }) =>
      target?.type === 'intensive' && target.sentenceId ? [target.sentenceId] : [])),
    read('errors', 'id', started.flatMap(({ target }) => target?.type === 'error-review' ? target.errorIds : [])),
    readPlanningVocabularyEvidence(started, generation, owner),
  ]);
  assertAccount(generation, owner);
  // The two projections may overlap. Prefer the newer durable record if a
  // review was saved between the two reads. Never combine fields across edits.
  const byAttempt = new Map(sections.map(row => [row.id, row]));
  for (const row of reviews) {
    const previous = byAttempt.get(row.id);
    if (!previous || !(Date.parse(String(previous.updatedAt)) > Date.parse(String(row.updatedAt)))) byAttempt.set(row.id, row);
  }
  const examAttempts = [...byAttempt.values()];
  // Older JSONB rows have no ordered ID vector. Read just the frozen IDs
  // (and slot counts for pooled choices) from the relevant submitted rows.
  // One additional index detects a longer snapshot than the task requested.
  const lengths = new Map(started.flatMap(plan => plan.target?.type === 'section'
    ? [[plan.id, plan.target.questionIds?.length || 0] as const] : []));
  const expectedLength = (row: Record<string, unknown>) => lengths.get(String(row.planId)) ||
    Object.keys(row.results || {}).length + (Array.isArray(row.pendingQuestionIds) ? row.pendingQuestionIds.length : 0);
  const legacy = examAttempts.filter(row => row.status === 'completed' && !row.questionIds && !row.retryOfAttemptId && !row.answerRevealed &&
    lengths.has(String(row.planId)) && (expectedLength(row) > 1 || Object.values(row.responses || {}).some(Array.isArray)));
  for (let from = 0; from < legacy.length; from += 40) {
    const batch = legacy.slice(from, from + 40);
    const count = Math.min(40, Math.max(...batch.map(expectedLength)));
    const indexes = Array.from({ length: count + 1 }, (_, i) => i);
    const projection = ['id', ...indexes.flatMap(i => [`q${i}:payload->questionSnapshot->${i}->>id`, `p${i}:payload->questionSnapshot->${i}->>points`])].join(',');
    const { data, error } = await accountRead(signal => getSupabase().from('exam_attempts').select(projection)
      .in('id', batch.map(row => String(row.id))).abortSignal(signal).range(0, 39), scope);
    assertAccount(generation, owner);
    if (error) throw error;
    for (const row of batch) {
      const frozen = (data as unknown as Record<string, unknown>[] | null)?.find(item => item.id === row.id);
      if (!frozen) continue;
      const expected = expectedLength(row);
      const ids = indexes.slice(0, expected).map(i => frozen['q' + i]);
      if (expected > count || frozen['q' + expected] != null || !ids.every((id): id is string => typeof id === 'string')) continue;
      row.questionIds = ids;
      const responses = row.responses as Record<string, unknown> | undefined;
      row.unansweredQuestionIds = ids.filter((id, i) => {
        const response = responses?.[id];
        const points = Number(frozen['p' + i]);
        if (!Array.isArray(response)) return points > 1;
        return !Number.isInteger(points) || points < 1 ||
          new Set(response.filter(choice => typeof choice === 'string' && choice.trim())).size < points;
      });
    }
  }
  return { sessions, examAttempts, intensiveSessions, errors, vocabularySessions: vocabulary[0]?.rows || [] };
}

async function readVocabularyGroupAttempts(generation: number, id: string | null): Promise<VocabularyStore['vocabularyGroupAttempts']> {
  const scope = accountSignal();
  const attempts: unknown[] = [];
  for (let offset = 0; ; offset += PAGE) {
    // Progress needs the attempt's scope, not frozen cards or answers.
    // Reviews already loaded by vocabularyCore supply the answered IDs.
    const { data, error } = await accountRead(signal => getSupabase().from('vocabulary_sessions')
      .select('id,mode:payload->>mode,status:payload->>status,selection:payload->selection,filter:payload->filter')
      .eq('payload->>status', 'submitted').order('id', { ascending: true }).abortSignal(signal).range(offset, offset + PAGE - 1), scope);
    assertAccount(generation, id); if (error) throw error;
    const pageRows = data || [];
    await ensureLegacyVocabularyIdentities(pageRows);
    assertAccount(generation, id);
    attempts.push(...(normalizeVocabularyIdentities(pageRows) as unknown[]));
    if (pageRows.length < PAGE) break;
  }
  return attempts as VocabularyStore['vocabularyGroupAttempts'];
}

export async function ensureAccountModule(module: AccountModule): Promise<AccountModuleResult> {
  const keys = ACCOUNT_MODULES[module];
  if (!keys) throw new Error('Unknown account module');
  if (!remoteStore.accountReady || !accountId()) throw new Error('Sign in to load account records.');
  const result = async (): Promise<AccountModuleResult> => {
    const generation = accountGeneration(), owner = accountId(), data: Record<string, unknown> = {};
    const stateRecord = remoteStore.accountState as unknown as Record<string, unknown>;
    const resultKeys: string[] = [...keys, ...(module === 'productive' ? ['drafts'] : []), ...(remoteStore.planningLoaded ? ['planningEvidence'] : []), ...(module === 'vocabularyCore' ? ['vocabularySessions', 'vocabularyGroupAttempts'] : [])];
    const values = resultKeys.map(key => [key, stateRecord[key] || (key === 'drafts' ? {} : [])] as const);
    for (const [key, value] of values) {
      data[key] = structuredClone(value);
      await yieldForLargeData({ [key]: value }); assertAccount(generation, owner);
    }
    return { data, statuses: getCollectionStatuses() };
  };
  if (module === 'planning') {
    if (remoteStore.planningLoaded) return result();
    const existingLoad = remoteStore.moduleLoads.get(module);
    if (existingLoad) return existingLoad;
    const generation = accountGeneration(), owner = accountId();
    const request = Promise.all([
      readAccountModuleRows(module, generation, owner, true) as Promise<[PlanningEvidence[]]>,
      readPlanningVocabularyEvidence(remoteStore.accountState.plans, generation, owner),
    ]).then(([[rows], vocabularyEvidence]) => {
      assertAccount(generation, owner);
      remoteStore.accountState.planningEvidence = [...rows.filter(row => remoteStore.statuses[row.id] !== 'ready'), ...vocabularyEvidence];
      remoteStore.planningLoaded = true;
      return result();
    }).finally(() => { if (generation === accountGeneration() && owner === accountId()) remoteStore.moduleLoads.delete(module); });
    remoteStore.moduleLoads.set(module, request); return request;
  }
  if (keys.every(key => remoteStore.statuses[key] === 'ready') && (module !== 'productive' || remoteStore.statuses.drafts === 'ready')) return result();
  const existingLoad = remoteStore.moduleLoads.get(module);
  if (existingLoad) return existingLoad;
  const generation = accountGeneration();
  const id = accountId();
  const collections = accountModuleCollections(module);
  const loadVocabularySessionsMeta = module === 'vocabularyCore' && remoteStore.statuses.vocabularySessions !== 'ready';
  collections.forEach(key => { remoteStore.statuses[key] = 'loading'; });
  const promise = (async (): Promise<AccountModuleResult> => {
    try {
      const [rows, groupAttempts] = await Promise.all([
        readAccountModuleRows(module, generation, id, true) as Promise<StorageRow[][]>,
        loadVocabularySessionsMeta ? readVocabularyGroupAttempts(generation, id) : Promise.resolve(null),
      ]);
      assertAccount(generation, id);
      const raw = Object.fromEntries(collections.map((key, index) => [key, key === 'drafts' ? rowsToDrafts(rows[index]) : rowsToList(rows[index])]));
      const normalized = await migrateStateAsync({ ...emptyState(), ...raw });
      await yieldForLargeData(raw);
      assertAccount(generation, id);
      const activeSnapshot = remoteStore.snapshot || (remoteStore.snapshot = emptySnapshot());
      const stateMutable = remoteStore.accountState as unknown as Record<string, unknown>;
      const normalizedRecord = normalized as unknown as Record<string, unknown>;
      for (const key of keys) {
        stateMutable[key] = normalizedRecord[key] || [];
        // Preserve raw vocabulary baselines so legacy migrations are persisted.
        activeSnapshot.lists[key] = structuredClone(module.startsWith('vocabulary') ? (raw[key] as unknown[]) || [] : (normalizedRecord[key] as unknown[]) || []);
        await yieldForLargeData({ [key]: raw[key] }); assertAccount(generation, id);
      }
      if (module === 'productive') {
        // Normalization supplies editor defaults. Compare against the original
        // JSONB row so an older, sparse draft remains editable after upgrade.
        remoteStore.draftBaselines = new Map(rows[collections.indexOf('drafts')].map(row => [row.id, structuredClone(row.payload)]));
        remoteStore.accountState.drafts = normalized.drafts || {};
        activeSnapshot.drafts = structuredClone(remoteStore.accountState.drafts);
      }
      if (remoteStore.planningLoaded) remoteStore.accountState.planningEvidence = (remoteStore.accountState.planningEvidence || []).filter(row => !(keys as readonly string[]).includes(row.id));
      if (groupAttempts !== null) {
        remoteStore.accountState.vocabularyGroupAttempts = groupAttempts;
      }
      if (loadVocabularySessionsMeta) {
        const failed = new Set((normalized.vocabularyStates || []).flatMap(row => Object.entries(row.wrong?.modes || {}).filter(([, value]) => value?.active && value.lastFailureAt).map(([mode, value]) => JSON.stringify([row.entryId, row.senseId, mode, value.lastFailureAt]))));
        const ids = [...new Set((normalized.vocabularyEvidence || []).filter(row => row.sessionId && failed.has(JSON.stringify([row.entryId, row.senseId, row.mode, row.occurredAt]))).map(row => row.sessionId as string))];
        if (ids.length) {
          const chunks: string[][] = [];
          for (let offset = 0; offset < ids.length; offset += 80) chunks.push(ids.slice(offset, offset + 80));
          const scope = accountSignal();
          const batches = await mapBounded(chunks, 4, async chunk => {
            const { data, error } = await accountRead(signal => getSupabase().from('vocabulary_sessions')
              .select('id,payload').in('id', chunk).abortSignal(signal).range(0, 79), scope);
            assertAccount(generation, id); if (error) throw error;
            return ((data || []) as StorageRow[]).map(row => ({ ...(row.payload || {}), id: String(row.id) })) as StudyState['vocabularySessions'];
          });
          assertAccount(generation, id);
          const combined = new Map((remoteStore.accountState.vocabularySessions || []).map(row => [row.id, row]));
          for (const batch of batches) {
            for (const row of batch) combined.set(row.id, row);
          }
          remoteStore.accountState.vocabularySessions = [...combined.values()];
          activeSnapshot.lists.vocabularySessions = structuredClone(remoteStore.accountState.vocabularySessions);
        }
      }
      await yieldForLargeData(raw);
      assertAccount(generation, id);
      collections.forEach(key => { remoteStore.statuses[key] = 'ready'; });
      return result();
    } catch (error) {
      if (generation === accountGeneration() && id === accountId()) collections.forEach(key => { remoteStore.statuses[key] = 'error'; });
      throw error;
    } finally {
      if (generation === accountGeneration() && id === accountId()) remoteStore.moduleLoads.delete(module);
    }
  })();
  remoteStore.moduleLoads.set(module, promise);
  return promise;
}

export async function ensureCompleteAccount(): Promise<AccountState> {
  const generation = accountGeneration();
  const id = accountId();
  await Promise.all(['productive', 'vocabulary', 'receptive'].map(module => ensureAccountModule(module as AccountModule)));
  assertAccount(generation, id);
  const complete = await readPlanningWorkspace(true);
  assertAccount(generation, id);
  if (remoteStore.planStamp && complete.planStamp !== remoteStore.planStamp) throw new Error('Your schedule changed on another device. Refresh planning before exporting or replacing account data.');
  const studyActivityDates = Array.isArray(complete.studyActivityDates) ? complete.studyActivityDates.filter((value): value is string => typeof value === 'string') : remoteStore.accountState.studyActivityDates;
  return { ...structuredClone(remoteStore.accountState), ...(Array.isArray(studyActivityDates) ? { studyActivityDates } : {}), plans: migrateState({ ...emptyState(), plans: rowsToList(complete.plans) }).plans, planningRows: complete.plans };
}

type PlanningWorkspacePayload = {
  profile: { settings?: unknown; active_plan_id?: string | null; reviewed_at?: string | null } | null;
  plans: { id: string; payload: unknown }[];
  planStamp: string;
  studyActivityDates?: unknown[];
};

async function readPlanningWorkspace(full = false): Promise<PlanningWorkspacePayload> {
  const { data, error } = await accountRead(signal => getSupabase()
    .rpc('load_planning_workspace', { options: { today: dateKey(new Date()), full } }).abortSignal(signal));
  if (error) throw error;
  const payload = data as Partial<PlanningWorkspacePayload> | null;
  if (!payload || !Array.isArray(payload.plans) || typeof payload.planStamp !== 'string' || !/^[a-f0-9]{32}$/.test(payload.planStamp)) {
    throw new Error('Invalid planning workspace response. Retry loading your account.');
  }
  return payload as PlanningWorkspacePayload;
}

export type PlanningHistoryOptions = { offset?: number; limit?: number; status?: string; skill?: string; origin?: string; reason?: string; from?: string; to?: string; targetId?: string; allIds?: boolean; skippedOnly?: boolean };
export async function loadPlanningHistoryPage(options: PlanningHistoryOptions = {}) {
  const owner = accountId(), generation = accountGeneration();
  if (!owner || !remoteStore.accountReady) throw new Error('Sign in to load planning history.');
  const { data, error } = await accountRead(signal => getSupabase().rpc('load_planning_history', {
    options: { ...options, limit: Math.min(100, Math.max(1, Math.floor(options.limit || 20))), offset: Math.max(0, Math.floor(options.offset || 0)) },
  }).abortSignal(signal));
  assertAccount(generation, owner); if (error) throw error;
  const payload = data as { planStamp?: string; plans?: { id: string; payload: unknown }[]; total?: number; offset?: number; ids?: string[] | null; targetArchived?: boolean } | null;
  if (remoteStore.planStamp && payload?.planStamp !== remoteStore.planStamp) throw new Error('Your schedule changed on another device. Refresh planning and review the latest tasks.');
  if (!payload || !Array.isArray(payload.plans) || !Number.isSafeInteger(payload.total) || !Number.isSafeInteger(payload.offset)) throw new Error('Invalid planning history response. Retry loading history.');
  return { ...payload, total: payload.total as number, offset: payload.offset as number, rows: payload.plans, plans: migrateState({ ...emptyState(), plans: rowsToList(payload.plans) }).plans };
}

/** Accept only after the owning context merges these rows; a read alone is never writable. */
export function rememberPlanningRows(rows: { id: string; payload: unknown }[]) {
  const normalized = migrateState({ ...emptyState(), plans: rowsToList(rows) }).plans;
  const activeSnapshot = remoteStore.snapshot || (remoteStore.snapshot = emptySnapshot());
  for (const row of rows) {
    if (remoteStore.planBaselines.has(row.id)) continue;
    const plan = normalized.find(item => item.id === String(row.id));
    if (!plan) continue;
    remoteStore.planBaselines.set(row.id, structuredClone(row.payload));
    activeSnapshot.lists.plans.push(structuredClone(plan));
    remoteStore.accountState.plans.push(structuredClone(plan));
  }
}

export async function loadPlanningRows(ids: string[]) {
  const owner = accountId(), generation = accountGeneration();
  if (!owner || !remoteStore.accountReady) throw new Error('Sign in to load these tasks.');
  const chunks: string[][] = [];
  for (let offset = 0; offset < ids.length; offset += 80) chunks.push(ids.slice(offset, offset + 80));
  const scope = accountSignal();
  const batches = await mapBounded(chunks, 4, async chunk => {
    const { data, error } = await accountRead(signal => getSupabase().from('plans')
      .select('id,payload').in('id', chunk).abortSignal(signal).range(0, 79), scope);
    assertAccount(generation, owner); if (error) throw error;
    return (data || []) as { id: string; payload: unknown }[];
  });
  assertAccount(generation, owner);
  const rows = batches.flat();
  return { rows, plans: migrateState({ ...emptyState(), plans: rowsToList(rows) }).plans };
}

/** History rows omit frozen questions/answers. Fetch those only for one result. */
export async function loadVocabularyHistoryPage(options: { offset?: number; limit?: number; source?: string; mode?: string } = {}) {
  const owner = accountId(), generation = accountGeneration();
  if (!owner || !remoteStore.accountReady) throw new Error('Sign in to load vocabulary history.');
  const limit = Math.min(100, Math.max(1, Math.floor(options.limit || 20)));
  const offset = Math.max(0, Math.floor(options.offset || 0));
  let query = getSupabase().from('vocabulary_sessions').select('id,submittedAt:payload->>submittedAt,mode:payload->>mode,summary:payload->summary,selection:payload->selection,filter:payload->filter,sourceSnapshot:payload->sourceSnapshot,planId:payload->>planId', { count: 'exact' });
  if (options.source === 'self-directed') query = query.is('payload->>planId', null);
  if (options.source === 'planned') query = query.not('payload->>planId', 'is', null);
  if (options.source === 'automatic' || options.source === 'manual') query = query.eq('payload->sourceSnapshot->>origin', options.source);
  if (options.mode && options.mode !== 'all') query = query.eq('payload->>mode', options.mode);
  const { data, count, error } = await accountRead(signal => query.order('payload->>submittedAt', { ascending: false })
    .order('id', { ascending: true }).abortSignal(signal).range(offset, offset + limit - 1));
  assertAccount(generation, owner);
  if (error) throw error;
  return { rows: data || [], total: count || 0, offset, limit };
}

export async function loadVocabularySession(id: string) {
  const owner = accountId(), generation = accountGeneration();
  if (!owner || !remoteStore.accountReady) throw new Error('Sign in to load this result.');
  const existing = remoteStore.accountState.vocabularySessions?.find(row => row.id === id);
  if (existing) return structuredClone(existing);
  const { data, error } = await accountRead(signal => getSupabase().from('vocabulary_sessions')
    .select('id,payload').eq('id', id).abortSignal(signal).maybeSingle());
  assertAccount(generation, owner);
  if (error) throw error;
  if (!data) return null;
  const storageRow = data as StorageRow;
  const row = { ...(storageRow.payload || {}), id: String(storageRow.id) } as StudyState['vocabularySessions'][number];
  // A partial read never marks the collection ready. General workspace saves
  // therefore cannot turn the unseen result history into deletions.
  const activeSnapshot = remoteStore.snapshot || (remoteStore.snapshot = emptySnapshot());
  remoteStore.accountState.vocabularySessions = [...(remoteStore.accountState.vocabularySessions || []).filter(item => item.id !== id), row];
  activeSnapshot.lists.vocabularySessions = [...(activeSnapshot.lists.vocabularySessions as { id?: string }[]).filter(item => item.id !== id), structuredClone(row)];
  return structuredClone(row);
}

/** Rebase only planning after a conflict, preserving other page drafts. */
export async function refreshPlanningState() {
  const owner = accountId(), generation = accountGeneration();
  if (!owner || !remoteStore.accountReady) throw new Error('Sign in to refresh planning.');
  const workspace = await readPlanningWorkspace(); const { profile, plans } = workspace;
  assertAccount(generation, owner);
  const raw = { settings: profile?.settings || {}, activePlanId: profile?.active_plan_id || null, reviewedAt: profile?.reviewed_at || null, plans: rowsToList(plans) };
  const normalized = migrateState({ ...emptyState(), ...raw });
  const vocabularyEvidence = await readPlanningVocabularyEvidence(normalized.plans, generation, owner);
  assertAccount(generation, owner);
  remoteStore.planStamp = workspace.planStamp;
  remoteStore.profileBaseline = profile ? { settings: raw.settings, activePlanId: raw.activePlanId, reviewedAt: raw.reviewedAt } : null;
  remoteStore.planBaselines = new Map(plans.map(row => [row.id, structuredClone(row.payload)]));
  const activeSnapshot = remoteStore.snapshot || (remoteStore.snapshot = emptySnapshot());
  remoteStore.pendingCommit = null;
  activeSnapshot.profile = profileStamp(normalized);
  activeSnapshot.lists.plans = structuredClone(normalized.plans);
  const studyActivityDates = Array.isArray(workspace.studyActivityDates) ? workspace.studyActivityDates.filter((value): value is string => typeof value === 'string') : remoteStore.accountState.studyActivityDates;
  Object.assign(remoteStore.accountState, { settings: normalized.settings, activePlanId: normalized.activePlanId, reviewedAt: normalized.reviewedAt, plans: normalized.plans, ...(Array.isArray(studyActivityDates) ? { studyActivityDates } : {}) });
  if (remoteStore.planningLoaded || vocabularyEvidence.length) {
    remoteStore.accountState.planningEvidence = [...(remoteStore.accountState.planningEvidence || []).filter(row => row.id !== 'vocabularySessions'), ...vocabularyEvidence];
  }
  return structuredClone({ settings: normalized.settings, activePlanId: normalized.activePlanId, reviewedAt: normalized.reviewedAt, plans: normalized.plans, ...(Array.isArray(studyActivityDates) ? { studyActivityDates } : {}), ...(remoteStore.accountState.planningEvidence ? { planningEvidence: remoteStore.accountState.planningEvidence } : {}) });
}

export async function hydrateState(options?: { modules?: AccountModule[]; prefetchModules?: AccountModule[]; prefetchBanks?: ('writing' | 'speaking')[] }): Promise<StudyState> {
  const generation = beginAccountLoad();
  clearReadCache();
  remoteStore.accountState = emptyState();
  remoteStore.planningLoaded = false;
  remoteStore.statuses = emptyCollectionStatuses();
  remoteStore.moduleLoads.clear();
  remoteStore.moduleRows.clear();
  remoteStore.pendingCommit = null;
  remoteStore.snapshot = null;
  remoteStore.accountReady = false;
  remoteStore.planStamp = null;
  remoteStore.planBaselines.clear();
  remoteStore.draftBaselines.clear();
  if (!supabaseConfigured()) {
    setAccountIdentity(null);
    remoteStore.accountReady = false;
    remoteStore.snapshot = emptySnapshot();
    return emptyState();
  }
  const supabase = getSupabase();
  const { data: sessionData, error: sessionError } = await requestTimeout(supabase.auth.getSession(), 10_000, accountSignal());
  if (sessionError) throw sessionError;
  const session = sessionData.session;
  if (generation !== accountGeneration()) throw new Error('Account load superseded');
  setAccountIdentity(session?.user.id || null);
  if (!session) {
    remoteStore.accountReady = false;
    remoteStore.snapshot = emptySnapshot();
    return emptyState();
  }
  const base = readPlanningWorkspace(!options);
  for (const module of new Set(options?.prefetchModules || [])) readAccountModuleRows(module, generation, session.user.id);
  for (const skill of new Set(options?.prefetchBanks || [])) void ensureQuestionBank(skill).catch(() => {});
  const workspace = await base; const { profile, plans } = workspace;
  assertAccount(generation, session.user.id);
  remoteStore.planStamp = workspace.planStamp;
  remoteStore.profileBaseline = profile ? { settings: profile.settings || {}, activePlanId: profile.active_plan_id || null, reviewedAt: profile.reviewed_at || null } : null;
  remoteStore.planBaselines = new Map(plans.map(row => [row.id, structuredClone(row.payload)]));
  const raw = {
    schemaVersion: STATE_VERSION,
    settings: (profile && profile.settings) || {},
    activePlanId: profile ? profile.active_plan_id : null,
    reviewedAt: profile ? profile.reviewed_at : null,
    plans: rowsToList(plans),
  };
  const state = migrateState(raw);
  if (Array.isArray(workspace.studyActivityDates)) {
    state.studyActivityDates = workspace.studyActivityDates.filter((value): value is string => typeof value === 'string');
  }
  remoteStore.snapshot = takeSnapshot(state);
  remoteStore.accountState = state;
  remoteStore.statuses.profile = remoteStore.statuses.plans = 'ready';
  remoteStore.accountReady = true;
  await Promise.all((options?.modules || (options ? [] : ['productive', 'vocabulary', 'receptive'])).map(module => ensureAccountModule(module as AccountModule)));
  if (!options) {
    const [writing, topics, samples] = await Promise.all([ensureQuestionBank('writing'), ensureQuestionBank('speaking'), selectCatalog('speaking_samples')]);
    assertAccount(generation, session.user.id);
    const samplesById = Object.fromEntries(samples.map(row => [String(row.id), row.payload || {}]));
    remoteStore.accountState.questions = writing;
    remoteStore.accountState.speakingTopics = topics.map(topic => ({ ...topic, ...samplesById[topic.id] }));
  }
  assertAccount(generation, session.user.id);
  return structuredClone(remoteStore.accountState);
}
