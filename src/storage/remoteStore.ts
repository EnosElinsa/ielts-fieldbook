import type { SupabaseClient } from '@supabase/supabase-js';
import { emptyState, persistShape, type StudyState } from '../domain/state';
import { normalizeVocabularyIdentities } from '../domain/vocabulary/identities';
import { getSupabase } from '../lib/supabase';
import { requestTimeout } from '../lib/requestTimeout';
import { clearReadCache } from '../lib/readCache';
import { accountGeneration, accountId, resetAccountIdentity } from './accountIdentity';
import { emptyCollectionStatuses, type AccountModule, type CollectionStatuses } from './accountModules';
import { profileStamp, USER_LISTS, type UserListKey } from './sync';

export const PAGE = 1000;

export type Snapshot = {
  lists: Record<UserListKey, unknown[]>;
  drafts: Record<string, unknown>;
  profile: string;
};

export type AccountState = StudyState & {
  planningRows?: unknown[];
};

export type AccountModuleResult = {
  data: Record<string, unknown>;
  statuses: CollectionStatuses;
};

export type StorageRow = {
  id: string;
  payload?: Record<string, unknown> | null;
  updated_at?: string;
};

export type RpcFilterBuilder = PromiseLike<{ data: unknown; error: unknown }> & {
  setHeader?: (name: string, value: string) => RpcFilterBuilder;
  abortSignal?: (signal: AbortSignal) => RpcFilterBuilder;
};

export type CatalogFilterQuery = {
  eq: (column: string, value: unknown) => CatalogFilterQuery;
  range: (from: number, to: number) => PromiseLike<{ data: StorageRow[] | null; error: { message?: string } | null }>;
};

export type PendingCommit = {
  stamp: string;
  batch: { id: string } & Record<string, unknown>;
};

export type ModuleRowEntry = {
  generation: number;
  owner: string | null;
  promise: Promise<unknown[]>;
  prefetched: boolean;
};

export const remoteStore = {
  snapshot: null as Snapshot | null,
  profileBaseline: null as unknown,
  planBaselines: new Map<string, unknown>(),
  planStamp: null as string | null,
  accountReady: false,
  planningLoaded: false,
  statuses: emptyCollectionStatuses() as CollectionStatuses,
  accountState: emptyState() as AccountState,
  moduleLoads: new Map<AccountModule, Promise<AccountModuleResult>>(),
  moduleRows: new Map<AccountModule, ModuleRowEntry>(),
  pendingCommit: null as PendingCommit | null,
};

export function getCollectionStatuses(): CollectionStatuses {
  return { ...remoteStore.statuses };
}

export function resetAccountStore() {
  remoteStore.planningLoaded = false;
  remoteStore.profileBaseline = null;
  remoteStore.planBaselines.clear();
  remoteStore.planStamp = null;
  resetAccountIdentity();
  remoteStore.snapshot = null;
  remoteStore.accountReady = false;
  remoteStore.statuses = emptyCollectionStatuses();
  remoteStore.accountState = emptyState();
  remoteStore.moduleLoads.clear();
  remoteStore.moduleRows.clear();
  remoteStore.pendingCommit = null;
  clearReadCache();
}

export function assertAccount(generation: number, id: string | null) {
  if (generation !== accountGeneration() || id !== accountId()) throw new Error('Account load superseded');
}

export function accountRpc<T = unknown>(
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
  return remoteStore.accountReady;
}

export function emptySnapshot(): Snapshot {
  return {
    lists: Object.fromEntries(USER_LISTS.map(key => [key, []])) as unknown as Record<UserListKey, unknown[]>,
    drafts: {},
    profile: profileStamp({}),
  };
}

export function takeSnapshot(state: Partial<StudyState> & Record<string, unknown>, collections?: Set<string> | readonly string[]): Snapshot {
  if (!collections) {
    const shaped = structuredClone(persistShape(state)) as Record<string, unknown>;
    return {
      lists: Object.fromEntries(USER_LISTS.map(key => [key, Array.isArray(shaped[key]) ? shaped[key] as unknown[] : []])) as unknown as Record<UserListKey, unknown[]>,
      drafts: (shaped.drafts && typeof shaped.drafts === 'object' ? shaped.drafts : {}) as Record<string, unknown>,
      profile: profileStamp(shaped),
    };
  }
  const selected = collections instanceof Set ? collections : new Set(collections);
  const base = remoteStore.snapshot || emptySnapshot();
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

export async function selectAll(table: string): Promise<StorageRow[]> {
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

export async function selectCatalog(table: string): Promise<StorageRow[]> {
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

export async function mapBounded<T, R>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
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
