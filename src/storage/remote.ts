import type { SupabaseClient } from '@supabase/supabase-js';
import { emptyState, migrateState, migrateStateAsync, persistShape, STATE_VERSION, type StudyState } from '../domain/state';
import { dateKey } from '../domain/utils';
import { ensureLegacyVocabularyIdentities, normalizeVocabularyIdentities, normalizeVocabularyScope } from '../domain/vocabulary/identities';
import type { VocabularyStore } from '../domain/vocabulary/types';
import { normalizeWritingQuestion } from '../domain/writingQuestions';
import { getSupabase, supabaseConfigured } from '../lib/supabase';
import { requestTimeout } from '../lib/requestTimeout';
import { yieldForLargeData } from '../lib/yieldToBrowser';
import { cachedRead, clearReadCache, readCacheKey, readSnapshot, subscribeRead } from '../lib/readCache';
import { accountId, accountGeneration, beginAccountLoad, resetAccountIdentity, setAccountIdentity } from './accountIdentity';
import { ACCOUNT_MODULES, emptyCollectionStatuses, type AccountCollection, type AccountModule, type CollectionStatuses } from './accountModules';
import { PLANNING_FIELDS, type PlanningEvidence, type PlanningEvidenceKey } from '../domain/planningEvidence';
export { accountId } from './accountIdentity';
export type { AccountCollection, AccountModule, CollectionStatus, CollectionStatuses } from './accountModules';
import { USER_LISTS, USER_TABLES, VOCABULARY_LISTS, diffDrafts, diffList, profileStamp, rowsToDrafts, rowsToList, type RowDiff, type UserListKey } from './sync';

const PAGE = 1000;
export const VOCABULARY_IMPORT_LISTS = VOCABULARY_LISTS.filter(key => key !== 'vocabularySessions');
export const VOCABULARY_SESSION_LISTS = VOCABULARY_LISTS.filter(key => key !== 'vocabularyImportBatches');

export function cloneCollections<T extends Record<string, unknown>, K extends keyof T>(state: T, collections: readonly K[]): T {
  const next = Object.defineProperties(
    Object.create(Object.getPrototypeOf(state)),
    Object.getOwnPropertyDescriptors(state),
  ) as T;
  for (const key of collections) {
    if (Object.prototype.hasOwnProperty.call(state, key)) {
      Object.defineProperty(next, key, {
        value: structuredClone(state[key]),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return next;
}

type Snapshot = {
  lists: Record<UserListKey, unknown[]>;
  drafts: Record<string, unknown>;
  profile: string;
};

type AccountState = StudyState & {
  planningRows?: unknown[];
};

export type AccountModuleResult = {
  data: Record<string, unknown>;
  statuses: CollectionStatuses;
};

type StorageRow = {
  id: string;
  payload?: Record<string, unknown> | null;
  updated_at?: string;
};

type RpcFilterBuilder = PromiseLike<{ data: unknown; error: unknown }> & {
  setHeader?: (name: string, value: string) => RpcFilterBuilder;
  abortSignal?: (signal: AbortSignal) => RpcFilterBuilder;
};

type CatalogFilterQuery = {
  eq: (column: string, value: unknown) => CatalogFilterQuery;
  range: (from: number, to: number) => PromiseLike<{ data: StorageRow[] | null; error: { message?: string } | null }>;
};

let snapshot: Snapshot | null = null;
let profileBaseline: unknown = null;
let planBaselines = new Map<string, unknown>();
let planStamp: string | null = null;
let accountReady = false;
let planningLoaded = false;
let statuses: CollectionStatuses = emptyCollectionStatuses();
let accountState: AccountState = emptyState();
const moduleLoads = new Map<AccountModule, Promise<AccountModuleResult>>();
const moduleRows = new Map<AccountModule, { generation: number; owner: string | null; promise: Promise<unknown[]>; prefetched: boolean }>();
let pendingCommit: { stamp: string; batch: { id: string } & Record<string, unknown> } | null = null;
export function getCollectionStatuses(): CollectionStatuses { return { ...statuses }; }
export function resetAccountStore() {
  planningLoaded = false;
  profileBaseline = null; planBaselines.clear(); planStamp = null;
  resetAccountIdentity(); snapshot = null; accountReady = false; statuses = emptyCollectionStatuses();
  accountState = emptyState(); moduleLoads.clear(); moduleRows.clear(); pendingCommit = null;
  clearReadCache();
}

function assertAccount(generation: number, id: string | null) {
  if (generation !== accountGeneration() || id !== accountId()) throw new Error('Account load superseded');
}

function accountRpc<T = unknown>(
  supabase: SupabaseClient,
  name: string,
  args: Record<string, unknown>,
  session: { access_token?: string },
  deadline = false,
): Promise<{ data: T | null; error: unknown }> {
  let request = supabase.rpc(name, args) as unknown as RpcFilterBuilder;
  // Pin the verified session across an auth switch while the request starts.
  request = session.access_token && typeof request.setHeader === 'function'
    ? request.setHeader('Authorization', `Bearer ${session.access_token}`)
    : request;
  if (!deadline) return Promise.resolve(request) as Promise<{ data: T | null; error: unknown }>;
  const controller = new AbortController();
  if (typeof request.abortSignal === 'function') request = request.abortSignal(controller.signal);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const abort = () => reject(new Error('Workspace save timeout'));
    controller.signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(request).then(value => {
      if (!controller.signal.aborted) resolve(value as { data: T | null; error: unknown });
    }, error => { if (!controller.signal.aborted) reject(error); }).finally(() => {
      clearTimeout(timeout); controller.signal.removeEventListener('abort', abort);
    });
  });
}

export function accountStoreAvailable() {
  return accountReady;
}

function emptySnapshot(): Snapshot {
  return {
    lists: Object.fromEntries(USER_LISTS.map(key => [key, []])) as unknown as Record<UserListKey, unknown[]>,
    drafts: {},
    profile: profileStamp({}),
  };
}

function takeSnapshot(state: Partial<StudyState> & Record<string, unknown>, collections?: Set<string> | readonly string[]): Snapshot {
  if (!collections) {
    const shaped = structuredClone(persistShape(state)) as Record<string, unknown>;
    return {
      lists: Object.fromEntries(USER_LISTS.map(key => [key, Array.isArray(shaped[key]) ? shaped[key] as unknown[] : []])) as unknown as Record<UserListKey, unknown[]>,
      drafts: (shaped.drafts && typeof shaped.drafts === 'object' ? shaped.drafts : {}) as Record<string, unknown>,
      profile: profileStamp(shaped),
    };
  }
  const selected = collections instanceof Set ? collections : new Set(collections);
  const base = snapshot || emptySnapshot();
  const lists = {} as Record<UserListKey, unknown[]>;
  for (const key of USER_LISTS) {
    if (selected.has(key)) {
      const scoped = key === 'assessments'
        ? persistShape({ assessments: structuredClone(state.assessments || []) }).assessments
        : (normalizeVocabularyIdentities({ [key]: structuredClone(state[key] || []) })[key] as unknown[]);
      lists[key] = scoped || [];
    } else {
      lists[key] = base.lists[key];
    }
  }
  const drafts = selected.has('drafts')
    ? (normalizeVocabularyIdentities({ drafts: structuredClone(state.drafts || {}) }).drafts || {})
    : base.drafts;
  const profile = selected.has('profile')
    ? profileStamp(normalizeVocabularyIdentities({
      settings: structuredClone(state.settings || {}),
      activePlanId: state.activePlanId ?? null,
      reviewedAt: state.reviewedAt ?? null,
    }))
    : base.profile;
  return { lists, drafts, profile };
}

async function selectAll(table: string): Promise<StorageRow[]> {
  const supabase = getSupabase();
  const rows: StorageRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await requestTimeout(Promise.resolve(supabase.from(table).select('id, payload, updated_at').order('id', { ascending: true }).range(from, from + PAGE - 1)), 15_000);
    if (error) throw error;
    const pageRows = (data || []) as StorageRow[];
    rows.push(...pageRows);
    if (pageRows.length < PAGE) break;
  }
  return rows;
}

async function selectCatalog(table: string): Promise<StorageRow[]> {
  const supabase = getSupabase();
  const rows: StorageRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await requestTimeout(Promise.resolve(supabase.from(table).select('id, payload').range(from, from + PAGE - 1)), 15_000);
    if (error) throw error;
    const pageRows = (data || []) as StorageRow[];
    rows.push(...pageRows);
    if (pageRows.length < PAGE) break;
  }
  return rows;
}

export async function loadVocabularyCatalog(options: { bookId?: string; unitId?: string; entryIds?: string[]; term?: string; limit?: number; offset?: number } = {}) {
  options = normalizeVocabularyScope(options);
  if (!supabaseConfigured()) throw new Error('Vocabulary catalog is unavailable offline.');
  const supabase = getSupabase();
  const limit = Math.min(1000, Math.max(1, Math.floor(Number(options.limit) || 100)));
  const offset = Math.max(0, Math.floor(Number(options.offset) || 0));
  async function page(table: string, filter?: (query: CatalogFilterQuery) => CatalogFilterQuery): Promise<Record<string, unknown>[]> {
    let query = supabase.from(table).select('id, payload').order('id', { ascending: true }) as unknown as CatalogFilterQuery;
    if (filter) query = filter(query);
    const { data, error } = await requestTimeout(Promise.resolve(query.range(offset, offset + limit - 1)), 15_000);
    if (error) throw new Error(`Could not load vocabulary catalog (${table}): ${error.message || 'request failed'}`);
    const rows = (data || []).map(row => Object.assign({}, row.payload || {}, { id: String(row.id) })) as Record<string, unknown>[];
    await ensureLegacyVocabularyIdentities(rows);
    return rows.map(row => normalizeVocabularyIdentities(row));
  }
  if (options.term?.trim()) {
    const term = options.term.normalize('NFKC').trim().toLocaleLowerCase('en').replace(/\s+/g, ' ');
    const entries = await page('word_entries', query => query.eq('payload->>term', term));
    return { entries, books: [], units: [], memberships: [], nextOffset: entries.length === limit ? offset + limit : null };
  }
  if (options.entryIds?.length) {
    const ids = [...new Set(options.entryIds.map(String))];
    const entries = (await Promise.all(Array.from({ length: Math.ceil(ids.length / 80) }, async (_, index) => {
      const chunk = ids.slice(index * 80, index * 80 + 80);
      const { data, error } = await requestTimeout(Promise.resolve(supabase.from('word_entries').select('id, payload').in('id', chunk).range(0, chunk.length - 1)), 15_000);
      if (error) throw error;
      return ((data || []) as StorageRow[]).map(row => ({ ...(row.payload || {}), id: String(row.id) }));
    }))).flat();
    return { entries, books: [], units: [], memberships: [], nextOffset: null };
  }
  if (options.bookId) {
    const bookId = String(options.bookId);
    const [books, units, memberships] = await Promise.all([
      page('wordbooks', query => query.eq('id', bookId)),
      page('wordbook_units', query => query.eq('payload->>bookId', bookId)),
      page('wordbook_memberships', query => {
        const scoped = query.eq('payload->>bookId', bookId);
        return options.unitId ? scoped.eq('payload->>unitId', String(options.unitId)) : scoped;
      }),
    ]);
    const ids = [...new Set(memberships.map(row => row.entryId).filter((id): id is string => typeof id === 'string' && Boolean(id)))];
    // The membership page bounds the entry fetch; the whole public catalogue is never loaded.
    const entries = ids.length ? (await Promise.all(Array.from({ length: Math.ceil(ids.length / 80) }, async (_, index) => {
      const chunk = ids.slice(index * 80, index * 80 + 80);
      const { data, error } = await requestTimeout(Promise.resolve(supabase.from('word_entries').select('id, payload').in('id', chunk).order('id', { ascending: true }).range(0, chunk.length - 1)), 15_000);
      if (error) throw new Error(`Could not load vocabulary catalog (word_entries): ${error.message || 'request failed'}`);
      return ((data || []) as StorageRow[]).map(row => Object.assign({}, row.payload || {}, { id: String(row.id) }));
    }))).flat() : [];
    return { entries, books, units, memberships, nextOffset: memberships.length === limit ? offset + limit : null };
  }
  const books = await page('wordbooks');
  return { entries: [], books, units: [], memberships: [], nextOffset: books.length === limit ? offset + limit : null };
}

export type QuestionBankRow = { id: string; [key: string]: unknown };
export type QuestionBankSnapshot = { rows?: QuestionBankRow[]; error?: unknown; loading: boolean };
const questionBankTable = (skill: 'writing' | 'speaking') => skill === 'writing' ? 'writing_questions' : 'speaking_topics';
const questionBankKey = (skill: 'writing' | 'speaking') => readCacheKey(accountId(), String(STATE_VERSION), questionBankTable(skill), accountGeneration());
const questionBankRows = (skill: 'writing' | 'speaking', rows: QuestionBankRow[]) => structuredClone(rows).map(row => skill === 'writing' ? normalizeWritingQuestion(row) : row);

/** Subscribe before reading to receive cached rows and subsequent background updates. */
export function subscribeQuestionBank(skill: 'writing' | 'speaking', listener: (snapshot: QuestionBankSnapshot) => void): () => void {
  const generation = accountGeneration();
  const id = accountId();
  const key = questionBankKey(skill);
  const publish = () => {
    if (generation !== accountGeneration() || id !== accountId()) return;
    const { data, error, loading } = readSnapshot<QuestionBankRow[]>(key);
    listener({ rows: data === undefined ? undefined : questionBankRows(skill, data), error, loading });
  };
  const unsubscribe = subscribeRead(key, publish);
  publish();
  return unsubscribe;
}

export async function ensureQuestionBank(skill: 'writing' | 'speaking', options: { force?: boolean } = {}) {
  const generation = accountGeneration();
  const id = accountId();
  const table = questionBankTable(skill);
  const data = await cachedRead(questionBankKey(skill), async () =>
    (await selectCatalog(table)).map(row => ({ ...(row.payload || {}), id: String(row.id) })), options);
  assertAccount(generation, id);
  return questionBankRows(skill, data);
}

export async function ensureSpeakingSample(topicId: string, options: { force?: boolean } = {}) {
  const generation = accountGeneration();
  const id = accountId();
  const sample = await cachedRead(readCacheKey(id, String(STATE_VERSION), 'speaking_samples', [generation, topicId]), async () => {
    const { data, error } = await requestTimeout(Promise.resolve(getSupabase().from('speaking_samples').select('id, payload').eq('id', topicId).maybeSingle()), 15_000);
    if (error) throw error;
    const row = data as StorageRow | null;
    return row ? { ...(row.payload || {}), id: String(row.id) } : null;
  }, { staleWhileRevalidate: false, force: options.force });
  assertAccount(generation, id);
  return sample;
}

function accountModuleCollections(module: AccountModule): AccountCollection[] {
  const keys = ACCOUNT_MODULES[module];
  if (!keys) throw new Error('Unknown account module');
  return module.startsWith('vocabulary') ? [...keys, 'lexicon'] : module === 'productive' ? [...keys, 'drafts'] : [...keys];
}

function readAccountModuleRows(module: AccountModule, generation: number, owner: string | null, consume = false): Promise<unknown[]> {
  const existing = moduleRows.get(module);
  if (existing?.generation === generation && existing.owner === owner) {
    if (consume && existing.prefetched) {
      existing.prefetched = false;
      return existing.promise.catch(() => {
        assertAccount(generation, owner);
        if (moduleRows.get(module) === existing) moduleRows.delete(module);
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
    : Promise.all(collections.map(key => selectAll(key === 'lexicon' || key === 'drafts' ? key : USER_TABLES[key as UserListKey]))))
    .then(rows => { assertAccount(generation, owner); return rows; });
  const pending = { generation, owner, promise, prefetched: !consume };
  moduleRows.set(module, pending);
  // Prefetch failure must not reject an otherwise usable base workspace.
  void promise.catch(() => { if (moduleRows.get(module) === pending) moduleRows.delete(module); });
  return promise;
}

async function readPlanningEvidence(generation: number, owner: string | null): Promise<PlanningEvidence[]> {
  return Promise.all((Object.keys(PLANNING_FIELDS) as PlanningEvidenceKey[]).filter(key =>
    key !== 'vocabularySessions' && statuses[key] !== 'ready',
  ).map(async key => {
    const fields = PLANNING_FIELDS[key];
    const projection = ['id', ...fields.map(field => `${field}:payload->${field}`)].join(',');
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await requestTimeout(Promise.resolve(getSupabase().from(USER_TABLES[key]).select(projection).order('id', { ascending: true }).range(offset, offset + PAGE - 1)), 15_000);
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
  const projection = ['id', ...PLANNING_FIELDS.vocabularySessions.map(field => `${field}:payload->${field}`)].join(',');
  const rows: Record<string, unknown>[] = [];
  for (let start = 0; start < ids.length; start += 40) {
    const batch = ids.slice(start, start + 40);
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await requestTimeout(Promise.resolve(getSupabase().from(USER_TABLES.vocabularySessions)
        .select(projection).in('payload->>planId', batch).eq('payload->>status', 'submitted').order('id', { ascending: true }).range(offset, offset + PAGE - 1)), 15_000);
      assertAccount(generation, owner);
      if (error) throw error;
      const pageRows = (data || []) as unknown as Record<string, unknown>[];
      rows.push(...pageRows.map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value != null))));
      if (pageRows.length < PAGE) break;
    }
  }
  await ensureLegacyVocabularyIdentities(rows);
  assertAccount(generation, owner);
  return [{ id: 'vocabularySessions', rows: normalizeVocabularyIdentities({ vocabularySessions: rows }).vocabularySessions }];
}

async function mapBounded<T, R>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  if (!items.length) return [];
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (!failed) {
        const index = next++;
        if (index >= items.length) return;
        try {
          results[index] = await worker(items[index]);
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    }),
  );
  return results;
}

async function readVocabularyGroupAttempts(generation: number, id: string | null): Promise<VocabularyStore['vocabularyGroupAttempts']> {
  const attempts: unknown[] = [];
  for (let offset = 0; ; offset += PAGE) {
    // Progress needs the attempt's scope, not frozen cards or answers.
    // Reviews already loaded by vocabularyCore supply the answered IDs.
    const { data, error } = await requestTimeout(Promise.resolve(getSupabase().from('vocabulary_sessions').select('id,mode:payload->>mode,status:payload->>status,selection:payload->selection,filter:payload->filter').eq('payload->>status', 'submitted').order('id', { ascending: true }).range(offset, offset + PAGE - 1)), 15_000);
    assertAccount(generation, id); if (error) throw error;
    const pageRows = data || [];
    await ensureLegacyVocabularyIdentities(pageRows);
    assertAccount(generation, id);
    attempts.push(...normalizeVocabularyIdentities(pageRows));
    if (pageRows.length < PAGE) break;
  }
  return attempts as VocabularyStore['vocabularyGroupAttempts'];
}

export async function ensureAccountModule(module: AccountModule): Promise<AccountModuleResult> {
  const keys = ACCOUNT_MODULES[module];
  if (!keys) throw new Error('Unknown account module');
  if (!accountReady || !accountId()) throw new Error('Sign in to load account records.');
  const result = async (): Promise<AccountModuleResult> => {
    const generation = accountGeneration(), owner = accountId(), data: Record<string, unknown> = {};
    const stateRecord = accountState as unknown as Record<string, unknown>;
    const resultKeys: string[] = [...keys, ...(module === 'productive' ? ['drafts'] : []), ...(planningLoaded ? ['planningEvidence'] : []), ...(module === 'vocabularyCore' ? ['vocabularySessions', 'vocabularyGroupAttempts'] : [])];
    const values = resultKeys.map(key => [key, stateRecord[key] || (key === 'drafts' ? {} : [])] as const);
    for (const [key, value] of values) {
      data[key] = structuredClone(value);
      await yieldForLargeData({ [key]: value }); assertAccount(generation, owner);
    }
    return { data, statuses: getCollectionStatuses() };
  };
  if (module === 'planning') {
    if (planningLoaded) return result();
    const existingLoad = moduleLoads.get(module);
    if (existingLoad) return existingLoad;
    const generation = accountGeneration(), owner = accountId();
    const request = Promise.all([
      readAccountModuleRows(module, generation, owner, true) as Promise<[PlanningEvidence[]]>,
      readPlanningVocabularyEvidence(accountState.plans, generation, owner),
    ]).then(([[rows], vocabularyEvidence]) => {
      assertAccount(generation, owner);
      accountState.planningEvidence = [...rows.filter(row => statuses[row.id] !== 'ready'), ...vocabularyEvidence]; planningLoaded = true;
      return result();
    }).finally(() => { if (generation === accountGeneration() && owner === accountId()) moduleLoads.delete(module); });
    moduleLoads.set(module, request); return request;
  }
  if (keys.every(key => statuses[key] === 'ready') && (module !== 'productive' || statuses.drafts === 'ready')) return result();
  const existingLoad = moduleLoads.get(module);
  if (existingLoad) return existingLoad;
  const generation = accountGeneration();
  const id = accountId();
  const collections = accountModuleCollections(module);
  const loadVocabularySessionsMeta = module === 'vocabularyCore' && statuses.vocabularySessions !== 'ready';
  collections.forEach(key => { statuses[key] = 'loading'; });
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
      const activeSnapshot = snapshot || (snapshot = emptySnapshot());
      const stateMutable = accountState as unknown as Record<string, unknown>;
      const normalizedRecord = normalized as unknown as Record<string, unknown>;
      for (const key of keys) {
        stateMutable[key] = normalizedRecord[key] || [];
        // Preserve raw vocabulary baselines so legacy migrations are persisted.
        activeSnapshot.lists[key] = structuredClone(module.startsWith('vocabulary') ? (raw[key] as unknown[]) || [] : (normalizedRecord[key] as unknown[]) || []);
        await yieldForLargeData({ [key]: raw[key] }); assertAccount(generation, id);
      }
      if (module === 'productive') {
        accountState.drafts = normalized.drafts || {};
        activeSnapshot.drafts = structuredClone(accountState.drafts);
      }
      if (planningLoaded) accountState.planningEvidence = (accountState.planningEvidence || []).filter(row => !(keys as readonly string[]).includes(row.id));
      if (groupAttempts !== null) {
        accountState.vocabularyGroupAttempts = groupAttempts;
      }
      if (loadVocabularySessionsMeta) {
        const failed = new Set((normalized.vocabularyStates || []).flatMap(row => Object.entries(row.wrong?.modes || {}).filter(([, value]) => value?.active && value.lastFailureAt).map(([mode, value]) => JSON.stringify([row.entryId, row.senseId, mode, value.lastFailureAt]))));
        const ids = [...new Set((normalized.vocabularyEvidence || []).filter(row => row.sessionId && failed.has(JSON.stringify([row.entryId, row.senseId, row.mode, row.occurredAt]))).map(row => row.sessionId as string))];
        if (ids.length) {
          const chunks: string[][] = [];
          for (let offset = 0; offset < ids.length; offset += 80) chunks.push(ids.slice(offset, offset + 80));
          const batches = await mapBounded(chunks, 4, async chunk => {
            const { data, error } = await requestTimeout(Promise.resolve(getSupabase().from('vocabulary_sessions').select('id,payload').in('id', chunk).range(0, 79)), 15_000);
            assertAccount(generation, id); if (error) throw error;
            return ((data || []) as StorageRow[]).map(row => ({ ...(row.payload || {}), id: String(row.id) })) as StudyState['vocabularySessions'];
          });
          const combined = new Map((accountState.vocabularySessions || []).map(row => [row.id, row]));
          for (const batch of batches) {
            for (const row of batch) combined.set(row.id, row);
          }
          accountState.vocabularySessions = [...combined.values()];
          activeSnapshot.lists.vocabularySessions = structuredClone(accountState.vocabularySessions);
        }
      }
      await yieldForLargeData(raw);
      assertAccount(generation, id);
      collections.forEach(key => { statuses[key] = 'ready'; });
      return result();
    } catch (error) {
      if (generation === accountGeneration() && id === accountId()) collections.forEach(key => { statuses[key] = 'error'; });
      throw error;
    } finally {
      if (generation === accountGeneration() && id === accountId()) moduleLoads.delete(module);
    }
  })();
  moduleLoads.set(module, promise);
  return promise;
}

export async function ensureCompleteAccount(): Promise<AccountState> {
  const generation = accountGeneration();
  const id = accountId();
  await Promise.all(['productive', 'vocabulary', 'receptive'].map(module => ensureAccountModule(module as AccountModule)));
  assertAccount(generation, id);
  const complete = await readPlanningWorkspace(true);
  assertAccount(generation, id);
  if (planStamp && complete.planStamp !== planStamp) throw new Error('Your schedule changed on another device. Refresh planning before exporting or replacing account data.');
  const studyActivityDates = Array.isArray(complete.studyActivityDates) ? complete.studyActivityDates.filter((value): value is string => typeof value === 'string') : accountState.studyActivityDates;
  return { ...structuredClone(accountState), ...(Array.isArray(studyActivityDates) ? { studyActivityDates } : {}), plans: migrateState({ ...emptyState(), plans: rowsToList(complete.plans) }).plans, planningRows: complete.plans };
}

type PlanningWorkspacePayload = {
  profile: { settings?: unknown; active_plan_id?: string | null; reviewed_at?: string | null } | null;
  plans: { id: string; payload: unknown }[];
  planStamp: string;
  studyActivityDates?: unknown[];
};

async function readPlanningWorkspace(full = false): Promise<PlanningWorkspacePayload> {
  const { data, error } = await requestTimeout(Promise.resolve(getSupabase().rpc('load_planning_workspace', { options: { today: dateKey(new Date()), full } })), 15_000);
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
  if (!owner || !accountReady) throw new Error('Sign in to load planning history.');
  const { data, error } = await requestTimeout(Promise.resolve(getSupabase().rpc('load_planning_history', { options: { ...options, limit: Math.min(100, Math.max(1, Math.floor(options.limit || 20))), offset: Math.max(0, Math.floor(options.offset || 0)) } })), 15_000);
  assertAccount(generation, owner); if (error) throw error;
  const payload = data as { planStamp?: string; plans?: { id: string; payload: unknown }[]; total?: number; offset?: number; ids?: string[] | null; targetArchived?: boolean } | null;
  if (planStamp && payload?.planStamp !== planStamp) throw new Error('Your schedule changed on another device. Refresh planning and review the latest tasks.');
  if (!payload || !Array.isArray(payload.plans) || !Number.isSafeInteger(payload.total) || !Number.isSafeInteger(payload.offset)) throw new Error('Invalid planning history response. Retry loading history.');
  return { ...payload, total: payload.total as number, offset: payload.offset as number, rows: payload.plans, plans: migrateState({ ...emptyState(), plans: rowsToList(payload.plans) }).plans };
}

/** Accept only after the owning context merges these rows; a read alone is never writable. */
export function rememberPlanningRows(rows: { id: string; payload: unknown }[]) {
  const normalized = migrateState({ ...emptyState(), plans: rowsToList(rows) }).plans;
  const activeSnapshot = snapshot || (snapshot = emptySnapshot());
  for (const row of rows) {
    if (planBaselines.has(row.id)) continue;
    const plan = normalized.find(item => item.id === String(row.id));
    if (!plan) continue;
    planBaselines.set(row.id, structuredClone(row.payload));
    activeSnapshot.lists.plans.push(structuredClone(plan)); accountState.plans.push(structuredClone(plan));
  }
}

export async function loadPlanningRows(ids: string[]) {
  const owner = accountId(), generation = accountGeneration();
  if (!owner || !accountReady) throw new Error('Sign in to load these tasks.');
  const chunks: string[][] = [];
  for (let offset = 0; offset < ids.length; offset += 80) chunks.push(ids.slice(offset, offset + 80));
  const batches = await mapBounded(chunks, 4, async chunk => {
    const { data, error } = await requestTimeout(Promise.resolve(getSupabase().from('plans').select('id,payload').in('id', chunk).range(0, 79)), 15_000);
    assertAccount(generation, owner); if (error) throw error;
    return (data || []) as { id: string; payload: unknown }[];
  });
  const rows = batches.flat();
  return { rows, plans: migrateState({ ...emptyState(), plans: rowsToList(rows) }).plans };
}

/** History rows omit frozen questions/answers. Fetch those only for one result. */
export async function loadVocabularyHistoryPage(options: { offset?: number; limit?: number; source?: string; mode?: string } = {}) {
  const owner = accountId(), generation = accountGeneration();
  if (!owner || !accountReady) throw new Error('Sign in to load vocabulary history.');
  const limit = Math.min(100, Math.max(1, Math.floor(options.limit || 20)));
  const offset = Math.max(0, Math.floor(options.offset || 0));
  let query = getSupabase().from('vocabulary_sessions').select('id,submittedAt:payload->>submittedAt,mode:payload->>mode,summary:payload->summary,selection:payload->selection,filter:payload->filter,sourceSnapshot:payload->sourceSnapshot,planId:payload->>planId', { count: 'exact' });
  if (options.source === 'self-directed') query = query.is('payload->>planId', null);
  if (options.source === 'planned') query = query.not('payload->>planId', 'is', null);
  if (options.source === 'automatic' || options.source === 'manual') query = query.eq('payload->sourceSnapshot->>origin', options.source);
  if (options.mode && options.mode !== 'all') query = query.eq('payload->>mode', options.mode);
  const { data, count, error } = await requestTimeout(Promise.resolve(query.order('payload->>submittedAt', { ascending: false }).order('id', { ascending: true }).range(offset, offset + limit - 1)), 15_000);
  assertAccount(generation, owner);
  if (error) throw error;
  return { rows: data || [], total: count || 0, offset, limit };
}

export async function loadVocabularySession(id: string) {
  const owner = accountId(), generation = accountGeneration();
  if (!owner || !accountReady) throw new Error('Sign in to load this result.');
  const existing = accountState.vocabularySessions?.find(row => row.id === id);
  if (existing) return structuredClone(existing);
  const { data, error } = await requestTimeout(Promise.resolve(getSupabase().from('vocabulary_sessions').select('id,payload').eq('id', id).maybeSingle()), 15_000);
  assertAccount(generation, owner);
  if (error) throw error;
  if (!data) return null;
  const storageRow = data as StorageRow;
  const row = { ...(storageRow.payload || {}), id: String(storageRow.id) } as StudyState['vocabularySessions'][number];
  // A partial read never marks the collection ready. General workspace saves
  // therefore cannot turn the unseen result history into deletions.
  const activeSnapshot = snapshot || (snapshot = emptySnapshot());
  accountState.vocabularySessions = [...(accountState.vocabularySessions || []).filter(item => item.id !== id), row];
  activeSnapshot.lists.vocabularySessions = [...(activeSnapshot.lists.vocabularySessions as { id?: string }[]).filter(item => item.id !== id), structuredClone(row)];
  return structuredClone(row);
}

/** Rebase only planning after a conflict, preserving other page drafts. */
export async function refreshPlanningState() {
  const owner = accountId(), generation = accountGeneration();
  if (!owner || !accountReady) throw new Error('Sign in to refresh planning.');
  const workspace = await readPlanningWorkspace(); const { profile, plans } = workspace;
  assertAccount(generation, owner);
  const raw = { settings: profile?.settings || {}, activePlanId: profile?.active_plan_id || null, reviewedAt: profile?.reviewed_at || null, plans: rowsToList(plans) };
  const normalized = migrateState({ ...emptyState(), ...raw });
  const vocabularyEvidence = await readPlanningVocabularyEvidence(normalized.plans, generation, owner);
  assertAccount(generation, owner); planStamp = workspace.planStamp;
  profileBaseline = profile ? { settings: raw.settings, activePlanId: raw.activePlanId, reviewedAt: raw.reviewedAt } : null;
  planBaselines = new Map(plans.map(row => [row.id, structuredClone(row.payload)]));
  const activeSnapshot = snapshot || (snapshot = emptySnapshot());
  pendingCommit = null; activeSnapshot.profile = profileStamp(normalized); activeSnapshot.lists.plans = structuredClone(normalized.plans);
  const studyActivityDates = Array.isArray(workspace.studyActivityDates) ? workspace.studyActivityDates.filter((value): value is string => typeof value === 'string') : accountState.studyActivityDates;
  Object.assign(accountState, { settings: normalized.settings, activePlanId: normalized.activePlanId, reviewedAt: normalized.reviewedAt, plans: normalized.plans, ...(Array.isArray(studyActivityDates) ? { studyActivityDates } : {}) });
  if (planningLoaded || vocabularyEvidence.length) {
    accountState.planningEvidence = [...(accountState.planningEvidence || []).filter(row => row.id !== 'vocabularySessions'), ...vocabularyEvidence];
  }
  return structuredClone({ settings: normalized.settings, activePlanId: normalized.activePlanId, reviewedAt: normalized.reviewedAt, plans: normalized.plans, ...(Array.isArray(studyActivityDates) ? { studyActivityDates } : {}), ...(accountState.planningEvidence ? { planningEvidence: accountState.planningEvidence } : {}) });
}

export async function hydrateState(options?: { modules?: AccountModule[]; prefetchModules?: AccountModule[]; prefetchBanks?: ('writing' | 'speaking')[] }): Promise<StudyState> {
  const generation = beginAccountLoad();
  clearReadCache();
  accountState = emptyState();
  planningLoaded = false;
  statuses = emptyCollectionStatuses(); moduleLoads.clear(); moduleRows.clear(); pendingCommit = null; snapshot = null; accountReady = false; planStamp = null; planBaselines.clear();
  if (!supabaseConfigured()) {
    setAccountIdentity(null);
    accountReady = false;
    snapshot = emptySnapshot();
    return emptyState();
  }
  const supabase = getSupabase();
  const { data: sessionData, error: sessionError } = await requestTimeout(supabase.auth.getSession());
  if (sessionError) throw sessionError;
  const session = sessionData.session;
  if (generation !== accountGeneration()) throw new Error('Account load superseded');
  setAccountIdentity(session?.user.id || null);
  if (!session) {
    accountReady = false;
    snapshot = emptySnapshot();
    return emptyState();
  }
  const base = readPlanningWorkspace(!options);
  for (const module of new Set(options?.prefetchModules || [])) readAccountModuleRows(module, generation, session.user.id);
  for (const skill of new Set(options?.prefetchBanks || [])) void ensureQuestionBank(skill).catch(() => {});
  const workspace = await base; const { profile, plans } = workspace;
  assertAccount(generation, session.user.id);
  planStamp = workspace.planStamp;
  profileBaseline = profile ? { settings: profile.settings || {}, activePlanId: profile.active_plan_id || null, reviewedAt: profile.reviewed_at || null } : null;
  planBaselines = new Map(plans.map(row => [row.id, structuredClone(row.payload)]));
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
  snapshot = takeSnapshot(state);
  accountState = state;
  statuses.profile = statuses.plans = 'ready';
  accountReady = true;
  await Promise.all((options?.modules || (options ? [] : ['productive', 'vocabulary', 'receptive'])).map(module => ensureAccountModule(module as AccountModule)));
  if (!options) {
    const [writing, topics, samples] = await Promise.all([ensureQuestionBank('writing'), ensureQuestionBank('speaking'), selectCatalog('speaking_samples')]);
    assertAccount(generation, session.user.id);
    const samplesById = Object.fromEntries(samples.map(row => [String(row.id), row.payload || {}]));
    accountState.questions = writing;
    accountState.speakingTopics = topics.map(topic => ({ ...topic, ...samplesById[topic.id] }));
  }
  assertAccount(generation, session.user.id);
  return structuredClone(accountState);
}

export type SaveErrorCode =
  | 'PLANNING_CONFLICT'
  | 'SETTINGS_CONFLICT'
  | 'AUTH_EXPIRED'
  | 'OFFLINE'
  | 'NETWORK'
  | 'VALIDATION'
  | 'UNKNOWN';

export type SaveErrorDetail = { code: SaveErrorCode; message: string };

export function classifySaveError(error: unknown): SaveErrorDetail {
  const source = (error && typeof error === 'object' ? error : {}) as Record<string, unknown>;
  const code = String(source.code || '');
  const status = Number(source.status || 0);
  const message = error instanceof Error ? error.message : String(source.message ?? (typeof error === 'string' ? error : ''));

  if (code === 'SETTINGS_CONFLICT') {
    return {
      code: 'SETTINGS_CONFLICT',
      message: 'Settings or tasks changed on another device. Reload the latest account state and review the updated plan before saving again. Your local changes are retained.',
    };
  }
  if (code === 'PT409' || code === '40001' || status === 409 || code === 'PLANNING_CONFLICT' || /Planning baseline conflict|changed on another device|baseline conflict/i.test(message)) {
    return {
      code: 'PLANNING_CONFLICT',
      message: 'Settings or tasks changed on another device. Reload the latest account state and review the updated plan before saving again. Your local changes are retained.',
    };
  }
  if (code === '57014' || /statement timeout/i.test(message)) {
    return {
      code: 'NETWORK',
      message: 'The account server took too long to save. Your changes are still here. Retry saving.',
    };
  }
  if (/Sign in|not loaded|session.*expired|jwt/i.test(message) || ['PGRST301', 'PGRST302', 'PGRST303'].includes(code) || status === 401) {
    return {
      code: 'AUTH_EXPIRED',
      message: 'Your sign-in session has expired. Sign in again to save.',
    };
  }
  if (code === '42501' || status === 403) {
    return {
      code: 'AUTH_EXPIRED',
      message: 'Your account could not authorize this save. Reload and try again.',
    };
  }
  if (globalThis.navigator?.onLine === false || /\boffline\b/i.test(message)) {
    return {
      code: 'OFFLINE',
      message: 'Could not reach your account. Check your connection and retry.',
    };
  }
  if (/fetch|network|timeout|connection|abort/i.test(message)) {
    return {
      code: 'NETWORK',
      message: 'Could not reach your account. Check your connection and retry.',
    };
  }
  if (['22P02', '23502', '23503', '23505', '23514'].includes(code) || status === 400 || status === 422 || /invalid|validation|check constraint/i.test(message)) {
    return {
      code: 'VALIDATION',
      message: message || 'Could not save invalid data. Review your changes and try again.',
    };
  }
  return {
    code: 'UNKNOWN',
    message: 'Could not save to your account. Try again.',
  };
}

type WorkspaceChanges = {
  lists: Partial<Record<UserListKey, RowDiff>>;
  drafts?: RowDiff;
  profile?: { settings: unknown; activePlanId: unknown; reviewedAt: unknown };
  baseline?: Record<string, unknown>;
};

export async function saveState(
  state: Partial<StudyState> & Record<string, unknown>,
  onQuotaToast?: (message: string) => void,
  options?: { collections?: AccountCollection[]; onDraftsCommitted?: (ids: string[]) => void; onErrorDetail?: (detail: SaveErrorDetail) => void },
) {
  const expectedAccount = accountId();
  const generation = accountGeneration();
  const collections = new Set<AccountCollection>(options?.collections || (Object.keys(statuses) as AccountCollection[]).filter(key => statuses[key] === 'ready'));
  if (!supabaseConfigured()) {
    const message = 'Add Supabase keys before study records can be saved.';
    if (onQuotaToast) onQuotaToast(message);
    options?.onErrorDetail?.({ code: 'VALIDATION', message });
    return false;
  }
  const supabase = getSupabase();
  try {
    if (!expectedAccount || !accountReady) throw new Error('Account is not loaded');
    const { data: sessionData, error: sessionError } = await requestTimeout(supabase.auth.getSession());
    if (sessionError) throw sessionError;
    assertAccount(generation, expectedAccount);
    if (sessionData.session?.user.id !== expectedAccount) throw new Error('Sign in to save');
    const next = takeSnapshot(state, collections);
    const previous = snapshot || emptySnapshot();
    const changes: WorkspaceChanges = { lists: {} };
    for (const key of USER_LISTS) {
      if (!collections.has(key) || statuses[key] !== 'ready') continue;
      const diff = diffList(previous.lists[key], next.lists[key]);
      if (diff.upserts.length || diff.deletes.length) changes.lists[key] = diff;
    }
    if (collections.has('drafts') && statuses.drafts === 'ready') {
      const diff = diffDrafts(previous.drafts, next.drafts);
      if (diff.upserts.length || diff.deletes.length) changes.drafts = diff;
    }
    if (collections.has('profile') && statuses.profile === 'ready' && previous.profile !== next.profile) {
      const shaped = normalizeVocabularyIdentities({
        settings: structuredClone(state.settings || {}),
        activePlanId: state.activePlanId ?? null,
        reviewedAt: state.reviewedAt ?? null,
      });
      changes.profile = { settings: shaped.settings || {}, activePlanId: shaped.activePlanId || null, reviewedAt: shaped.reviewedAt || null };
    }
    if (!Object.keys(changes.lists).length && !changes.drafts && !changes.profile) return true;
    const baseline: Record<string, unknown> = {
      ...(changes.profile ? { profile: profileBaseline } : {}),
      ...(changes.lists.plans
        ? {
            ...(planStamp ? { planStamp } : { planSet: Object.fromEntries(planBaselines) }),
            plans: Object.fromEntries([...changes.lists.plans.upserts.map(row => row.id), ...changes.lists.plans.deletes].map(id => [id, planBaselines.get(id) || null])),
          }
        : {}),
    };
    if (Object.keys(baseline).length) changes.baseline = baseline;
    const stamp = JSON.stringify(changes);
    const batch = pendingCommit?.stamp === stamp ? pendingCommit.batch : { id: crypto.randomUUID(), ...changes };
    pendingCommit = { stamp, batch };
    const { data: receipt, error } = await accountRpc<{ id?: string; alreadyCommitted?: boolean; planStamp?: string }>(supabase, 'commit_workspace_changes', { batch }, sessionData.session, true);
    if (error) throw error;
    assertAccount(generation, expectedAccount);
    if (receipt?.id !== batch.id || typeof receipt.alreadyCommitted !== 'boolean') throw new Error('Invalid workspace acknowledgement');
    if (changes.lists.plans && planStamp && (typeof receipt.planStamp !== 'string' || !/^[a-f0-9]{32}$/.test(receipt.planStamp))) {
      throw new Error('Invalid planning acknowledgement');
    }
    const updated = snapshot || emptySnapshot();
    const stateMutable = accountState as unknown as Record<string, unknown>;
    for (const key of Object.keys(changes.lists) as UserListKey[]) {
      updated.lists[key] = next.lists[key];
      stateMutable[key] = structuredClone(next.lists[key]);
    }
    if (changes.drafts) { updated.drafts = next.drafts; accountState.drafts = structuredClone(next.drafts) as StudyState['drafts']; }
    if (changes.profile) {
      profileBaseline = structuredClone(changes.profile);
      updated.profile = next.profile;
      Object.assign(accountState, changes.profile);
    }
    if (typeof receipt.planStamp === 'string' && /^[a-f0-9]{32}$/.test(receipt.planStamp)) {
      planStamp = receipt.planStamp;
    } else if (changes.lists.plans) {
      planStamp = null;
    }
    if (changes.lists.plans) {
      for (const row of changes.lists.plans.upserts) planBaselines.set(row.id, structuredClone(row.payload));
      for (const id of changes.lists.plans.deletes) planBaselines.delete(id);
    }
    snapshot = updated;
    pendingCommit = null;
    if (changes.drafts) options?.onDraftsCommitted?.(changes.drafts.upserts.map(row => row.id));
    return true;
  } catch (error) {
    const detail = classifySaveError(error);
    if (onQuotaToast) onQuotaToast(detail.message);
    options?.onErrorDetail?.(detail);
    return false;
  }
}

export async function saveVocabularyImport(state: Partial<StudyState> & Record<string, unknown>, batchId: string, onError?: (message: string) => void) {
  const expectedAccount = accountId();
  const generation = accountGeneration();
  if (!supabaseConfigured() || !expectedAccount || !accountReady) {
    onError?.('Sign in to import vocabulary.');
    return false;
  }
  const supabase = getSupabase();
  try {
    const { data, error: sessionError } = await requestTimeout(supabase.auth.getSession());
    if (sessionError) throw sessionError;
    if (!data.session || data.session.user.id !== expectedAccount || accountId() !== expectedAccount || generation !== accountGeneration()) return false;
    if (!VOCABULARY_LISTS.every(key => statuses[key] === 'ready')) throw new Error('Vocabulary is not loaded');
    const next = takeSnapshot(state, VOCABULARY_IMPORT_LISTS);
    const previous = snapshot || emptySnapshot();
    const importBatch = (next.lists.vocabularyImportBatches as { id?: string }[]).find(row => row && row.id === batchId);
    if (!batchId || !importBatch) throw new Error('Missing import batch');
    const lists = Object.fromEntries(VOCABULARY_IMPORT_LISTS.map(key => [key, diffList(previous.lists[key], next.lists[key]).upserts])) as Record<(typeof VOCABULARY_IMPORT_LISTS)[number], RowDiff['upserts']>;
    const { data: commitResult, error } = await accountRpc<{ alreadyCommitted?: boolean }>(supabase, 'commit_vocabulary_import', {
      batch: { id: batchId, lists, importBatch, updatedAt: new Date().toISOString() },
    }, data.session, true);
    if (error) throw error;
    if (accountId() !== expectedAccount || generation !== accountGeneration()) return false;
    // A replay acknowledges the earlier transaction, not edits added since it.
    if (commitResult?.alreadyCommitted) return true;
    // The import RPC acknowledges upserts only; deletions remain pending.
    const updated = snapshot || emptySnapshot();
    const stateMutable = accountState as unknown as Record<string, unknown>;
    VOCABULARY_IMPORT_LISTS.forEach(key => {
      const rows = new Map(((updated.lists[key] || []) as { id?: string }[]).map(row => [row.id, row as unknown]));
      lists[key].forEach(row => { rows.set(row.id, row.payload); });
      if (key === 'vocabularyImportBatches') rows.set(batchId, importBatch);
      updated.lists[key] = Array.from(rows.values());
      stateMutable[key] = structuredClone(updated.lists[key]);
    });
    snapshot = updated;
    return true;
  } catch {
    onError?.('Could not import vocabulary to your account. Try again.');
    return false;
  }
}

export async function saveVocabularySession(state: Partial<StudyState> & Record<string, unknown>, sessionId: string, onError?: (message: string) => void) {
  const expectedAccount = accountId();
  const generation = accountGeneration();
  if (!supabaseConfigured() || !expectedAccount || !accountReady) {
    onError?.('Sign in to save vocabulary practice.');
    return false;
  }
  const supabase = getSupabase();
  try {
    const { data, error: sessionError } = await requestTimeout(supabase.auth.getSession());
    if (sessionError) throw sessionError;
    if (!data.session || data.session.user.id !== expectedAccount || accountId() !== expectedAccount || generation !== accountGeneration()) return false;
    if (!ACCOUNT_MODULES.vocabularyCore.every(key => statuses[key] === 'ready')) throw new Error('Vocabulary is not loaded');
    const next = takeSnapshot(state, VOCABULARY_SESSION_LISTS);
    const previous = snapshot || emptySnapshot();
    const completedSession = (next.lists.vocabularySessions as { id?: string; status?: string; summary?: unknown }[]).find(row => row && row.id === sessionId);
    if (!sessionId || !completedSession || completedSession.status !== 'submitted' || !completedSession.summary || typeof completedSession.summary !== 'object' || Array.isArray(completedSession.summary)) {
      throw new Error('Missing completed vocabulary session');
    }
    const lists = Object.fromEntries(VOCABULARY_SESSION_LISTS.map(key => [key, diffList(previous.lists[key], next.lists[key]).upserts])) as Record<(typeof VOCABULARY_SESSION_LISTS)[number], RowDiff['upserts']>;
    // Only this session is acknowledged by the transaction's completion marker.
    lists.vocabularySessions = lists.vocabularySessions.filter(row => row.id === sessionId);
    // A replay can leave older immutable rows outside the local snapshot. They
    // belong to their own completion marker and must not enter this session RPC.
    for (const key of ['vocabularyReviews', 'vocabularyEvidence', 'vocabularyActivities'] as const) {
      lists[key] = lists[key].filter(row => {
        const payload = row.payload && typeof row.payload === 'object' ? row.payload as { sessionId?: string } : {};
        return !payload.sessionId || payload.sessionId === sessionId;
      });
    }
    const { data: commitResult, error } = await accountRpc<{ id?: string; alreadyCommitted?: boolean }>(supabase, 'commit_vocabulary_session', {
      batch: { id: sessionId, session: completedSession, lists, updatedAt: new Date().toISOString() },
    }, data.session, true);
    if (error) throw error;
    if (accountId() !== expectedAccount || generation !== accountGeneration()) return false;
    if (commitResult?.id !== sessionId || typeof commitResult.alreadyCommitted !== 'boolean') throw new Error('Invalid vocabulary session acknowledgement');
    // A replay confirms the earlier transaction, not the new diff supplied now.
    if (commitResult.alreadyCommitted) return true;
    const updated = snapshot || emptySnapshot();
    const stateMutable = accountState as unknown as Record<string, unknown>;
    VOCABULARY_SESSION_LISTS.forEach(key => {
      const rows = new Map(((updated.lists[key] || []) as { id?: string }[]).map(row => [row.id, row as unknown]));
      lists[key].forEach(row => { rows.set(row.id, row.payload); });
      if (key === 'vocabularySessions') rows.set(sessionId, completedSession);
      updated.lists[key] = Array.from(rows.values());
      stateMutable[key] = structuredClone(updated.lists[key]);
    });
    snapshot = updated;
    return true;
  } catch {
    onError?.('Could not save vocabulary practice to your account. Try again.');
    return false;
  }
}
