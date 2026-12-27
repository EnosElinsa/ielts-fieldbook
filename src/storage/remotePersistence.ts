import type { StudyState } from '../domain/state';
import { normalizeVocabularyIdentities } from '../domain/vocabulary/identities';
import { getSupabase, supabaseConfigured } from '../lib/supabase';
import { requestTimeout } from '../lib/requestTimeout';
import { accountGeneration, accountId, accountSignal } from './accountIdentity';
import { ACCOUNT_MODULES, type AccountCollection } from './accountModules';
import { diffDrafts, diffList, USER_LISTS, VOCABULARY_LISTS, type RowDiff, type UserListKey } from './sync';
import { accountRpc, assertAccount, emptySnapshot, remoteStore, takeSnapshot } from './remoteStore';

export const VOCABULARY_IMPORT_LISTS = VOCABULARY_LISTS.filter(key => key !== 'vocabularySessions');
export const VOCABULARY_SESSION_LISTS = VOCABULARY_LISTS.filter(key => key !== 'vocabularyImportBatches');

export type SaveErrorCode =
  | 'DRAFT_CONFLICT'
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

  if (code === 'DRAFT_CONFLICT' || /Draft baseline conflict/i.test(message)) {
    return {
      code: 'DRAFT_CONFLICT',
      message: 'A different draft was saved elsewhere. Copy your text first. Reload, then open Review drafts to compare both versions.',
    };
  }
  if (code === 'PGRST202' && /guard_drafts/i.test(message)) {
    return { code: 'VALIDATION', message: 'This server cannot check draft versions yet. Keep your text and download a copy before leaving.' };
  }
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
  const scope = accountSignal();
  const collections = new Set<AccountCollection>(options?.collections || (Object.keys(remoteStore.statuses) as AccountCollection[]).filter(key => remoteStore.statuses[key] === 'ready'));
  if (!supabaseConfigured()) {
    const message = 'Add Supabase keys before study records can be saved.';
    if (onQuotaToast) onQuotaToast(message);
    options?.onErrorDetail?.({ code: 'VALIDATION', message });
    return false;
  }
  const supabase = getSupabase();
  try {
    if (!expectedAccount || !remoteStore.accountReady) throw new Error('Account is not loaded');
    // Cancel the preflight on account changes. Once sent, a pinned transaction
    // may already be committed and must retain its normal receipt / retry path.
    const { data: sessionData, error: sessionError } = await requestTimeout(supabase.auth.getSession(), 10_000, scope);
    if (scope.aborted) return false;
    if (sessionError) throw sessionError;
    assertAccount(generation, expectedAccount);
    if (sessionData.session?.user.id !== expectedAccount) throw new Error('Sign in to save');
    const next = takeSnapshot(state, collections);
    const previous = remoteStore.snapshot || emptySnapshot();
    const changes: WorkspaceChanges = { lists: {} };
    for (const key of USER_LISTS) {
      if (!collections.has(key) || remoteStore.statuses[key] !== 'ready') continue;
      const diff = diffList(previous.lists[key], next.lists[key]);
      if (diff.upserts.length || diff.deletes.length) changes.lists[key] = diff;
    }
    if (collections.has('drafts') && remoteStore.statuses.drafts === 'ready') {
      const diff = diffDrafts(previous.drafts, next.drafts);
      if (diff.upserts.length || diff.deletes.length) changes.drafts = diff;
    }
    if (collections.has('profile') && remoteStore.statuses.profile === 'ready' && previous.profile !== next.profile) {
      const shaped = normalizeVocabularyIdentities({
        settings: structuredClone(state.settings || {}),
        activePlanId: state.activePlanId ?? null,
        reviewedAt: state.reviewedAt ?? null,
      });
      changes.profile = { settings: shaped.settings || {}, activePlanId: shaped.activePlanId || null, reviewedAt: shaped.reviewedAt || null };
    }
    if (!Object.keys(changes.lists).length && !changes.drafts && !changes.profile) return true;
    const baseline: Record<string, unknown> = {
      ...(changes.drafts ? {
        drafts: Object.fromEntries([...changes.drafts.upserts.map(row => row.id), ...changes.drafts.deletes]
          .map(id => [id, remoteStore.draftBaselines.get(id) ?? null])),
      } : {}),
      ...(changes.profile ? { profile: remoteStore.profileBaseline } : {}),
      ...(changes.lists.plans
        ? {
            ...(remoteStore.planStamp ? { planStamp: remoteStore.planStamp } : { planSet: Object.fromEntries(remoteStore.planBaselines) }),
            plans: Object.fromEntries([...changes.lists.plans.upserts.map(row => row.id), ...changes.lists.plans.deletes].map(id => [id, remoteStore.planBaselines.get(id) || null])),
          }
        : {}),
    };
    if (Object.keys(baseline).length) changes.baseline = baseline;
    const stamp = JSON.stringify(changes);
    const batch = remoteStore.pendingCommit?.stamp === stamp ? remoteStore.pendingCommit.batch : { id: crypto.randomUUID(), ...changes };
    remoteStore.pendingCommit = { stamp, batch };
    const args = changes.drafts ? { batch, guard_drafts: true } : { batch };
    const { data: receipt, error } = await accountRpc<{ id?: string; alreadyCommitted?: boolean; planStamp?: string }>(supabase, 'commit_workspace_changes', args, sessionData.session, true);
    if (scope.aborted) return false;
    if (error) throw error;
    assertAccount(generation, expectedAccount);
    if (receipt?.id !== batch.id || typeof receipt.alreadyCommitted !== 'boolean') throw new Error('Invalid workspace acknowledgement');
    if (changes.lists.plans && remoteStore.planStamp && (typeof receipt.planStamp !== 'string' || !/^[a-f0-9]{32}$/.test(receipt.planStamp))) {
      throw new Error('Invalid planning acknowledgement');
    }
    const updated = remoteStore.snapshot || emptySnapshot();
    const stateMutable = remoteStore.accountState as unknown as Record<string, unknown>;
    for (const key of Object.keys(changes.lists) as UserListKey[]) {
      updated.lists[key] = next.lists[key];
      stateMutable[key] = structuredClone(next.lists[key]);
    }
    if (changes.drafts) {
      for (const row of changes.drafts.upserts) remoteStore.draftBaselines.set(row.id, structuredClone(row.payload));
      for (const id of changes.drafts.deletes) remoteStore.draftBaselines.delete(id);
      updated.drafts = next.drafts;
      remoteStore.accountState.drafts = structuredClone(next.drafts) as StudyState['drafts'];
    }
    if (changes.profile) {
      remoteStore.profileBaseline = structuredClone(changes.profile);
      updated.profile = next.profile;
      Object.assign(remoteStore.accountState, changes.profile);
    }
    if (typeof receipt.planStamp === 'string' && /^[a-f0-9]{32}$/.test(receipt.planStamp)) {
      remoteStore.planStamp = receipt.planStamp;
    } else if (changes.lists.plans) {
      remoteStore.planStamp = null;
    }
    if (changes.lists.plans) {
      for (const row of changes.lists.plans.upserts) remoteStore.planBaselines.set(row.id, structuredClone(row.payload));
      for (const id of changes.lists.plans.deletes) remoteStore.planBaselines.delete(id);
    }
    remoteStore.snapshot = updated;
    remoteStore.pendingCommit = null;
    if (changes.drafts) options?.onDraftsCommitted?.(changes.drafts.upserts.map(row => row.id));
    return true;
  } catch (error) {
    if (scope.aborted) return false;
    const detail = classifySaveError(error);
    if (onQuotaToast) onQuotaToast(detail.message);
    options?.onErrorDetail?.(detail);
    return false;
  }
}

export async function saveVocabularyImport(state: Partial<StudyState> & Record<string, unknown>, batchId: string, onError?: (message: string) => void) {
  const expectedAccount = accountId();
  const generation = accountGeneration();
  const scope = accountSignal();
  if (!supabaseConfigured() || !expectedAccount || !remoteStore.accountReady) {
    onError?.('Sign in to import vocabulary.');
    return false;
  }
  const supabase = getSupabase();
  try {
    const { data, error: sessionError } = await requestTimeout(supabase.auth.getSession(), 10_000, scope);
    if (sessionError) throw sessionError;
    if (!data.session || data.session.user.id !== expectedAccount || scope.aborted || accountId() !== expectedAccount || generation !== accountGeneration()) return false;
    if (!VOCABULARY_LISTS.every(key => remoteStore.statuses[key] === 'ready')) throw new Error('Vocabulary is not loaded');
    const next = takeSnapshot(state, VOCABULARY_IMPORT_LISTS);
    const previous = remoteStore.snapshot || emptySnapshot();
    const importBatch = (next.lists.vocabularyImportBatches as { id?: string }[]).find(row => row && row.id === batchId);
    if (!batchId || !importBatch) throw new Error('Missing import batch');
    const lists = Object.fromEntries(VOCABULARY_IMPORT_LISTS.map(key => [key, diffList(previous.lists[key], next.lists[key]).upserts])) as Record<(typeof VOCABULARY_IMPORT_LISTS)[number], RowDiff['upserts']>;
    const { data: commitResult, error } = await accountRpc<{ alreadyCommitted?: boolean }>(supabase, 'commit_vocabulary_import', {
      batch: { id: batchId, lists, importBatch, updatedAt: new Date().toISOString() },
    }, data.session, true);
    if (error) throw error;
    if (scope.aborted || accountId() !== expectedAccount || generation !== accountGeneration()) return false;
    // A replay acknowledges the earlier transaction, not edits added since it.
    if (commitResult?.alreadyCommitted) return true;
    // The import RPC acknowledges upserts only; deletions remain pending.
    const updated = remoteStore.snapshot || emptySnapshot();
    const stateMutable = remoteStore.accountState as unknown as Record<string, unknown>;
    VOCABULARY_IMPORT_LISTS.forEach(key => {
      const rows = new Map(((updated.lists[key] || []) as { id?: string }[]).map(row => [row.id, row as unknown]));
      lists[key].forEach(row => { rows.set(row.id, row.payload); });
      if (key === 'vocabularyImportBatches') rows.set(batchId, importBatch);
      updated.lists[key] = Array.from(rows.values());
      stateMutable[key] = structuredClone(updated.lists[key]);
    });
    remoteStore.snapshot = updated;
    return true;
  } catch {
    if (scope.aborted) return false;
    onError?.('Could not import vocabulary to your account. Try again.');
    return false;
  }
}

export async function saveVocabularySession(state: Partial<StudyState> & Record<string, unknown>, sessionId: string, onError?: (message: string) => void) {
  const expectedAccount = accountId();
  const generation = accountGeneration();
  const scope = accountSignal();
  if (!supabaseConfigured() || !expectedAccount || !remoteStore.accountReady) {
    onError?.('Sign in to save vocabulary practice.');
    return false;
  }
  const supabase = getSupabase();
  try {
    const { data, error: sessionError } = await requestTimeout(supabase.auth.getSession(), 10_000, scope);
    if (sessionError) throw sessionError;
    if (!data.session || data.session.user.id !== expectedAccount || scope.aborted || accountId() !== expectedAccount || generation !== accountGeneration()) return false;
    if (!ACCOUNT_MODULES.vocabularyCore.every(key => remoteStore.statuses[key] === 'ready')) throw new Error('Vocabulary is not loaded');
    const next = takeSnapshot(state, VOCABULARY_SESSION_LISTS);
    const previous = remoteStore.snapshot || emptySnapshot();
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
    if (scope.aborted || accountId() !== expectedAccount || generation !== accountGeneration()) return false;
    if (commitResult?.id !== sessionId || typeof commitResult.alreadyCommitted !== 'boolean') throw new Error('Invalid vocabulary session acknowledgement');
    // A replay confirms the earlier transaction, not the new diff supplied now.
    if (commitResult.alreadyCommitted) return true;
    const updated = remoteStore.snapshot || emptySnapshot();
    const stateMutable = remoteStore.accountState as unknown as Record<string, unknown>;
    VOCABULARY_SESSION_LISTS.forEach(key => {
      const rows = new Map(((updated.lists[key] || []) as { id?: string }[]).map(row => [row.id, row as unknown]));
      lists[key].forEach(row => { rows.set(row.id, row.payload); });
      if (key === 'vocabularySessions') rows.set(sessionId, completedSession);
      updated.lists[key] = Array.from(rows.values());
      stateMutable[key] = structuredClone(updated.lists[key]);
    });
    remoteStore.snapshot = updated;
    return true;
  } catch {
    if (scope.aborted) return false;
    onError?.('Could not save vocabulary practice to your account. Try again.');
    return false;
  }
}
