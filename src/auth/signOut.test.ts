import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { signOut } from './AuthGate';
import { beginAccountLoad } from '../storage/accountIdentity';
import { clearAccountLocalState, clearAccountTabState } from '../storage/accountCleanup';
const m = vi.hoisted(() => ({ owner: 'account-a', authSignOut: vi.fn(), getSession: vi.fn(), reset: vi.fn(), discard: vi.fn(), vocabulary: vi.fn(), exam: vi.fn(), audio: vi.fn().mockResolvedValue(true), sessionDrafts: vi.fn().mockResolvedValue(true) }));
vi.mock('../lib/supabase', () => ({ supabaseConfigured: () => true, getSupabase: () => ({ auth: { signOut: m.authSignOut, getSession: m.getSession } }) }));
vi.mock('../storage/remote', () => ({ accountId: () => m.owner, resetAccountStore: m.reset }));
vi.mock('../storage/recovery', () => ({ discardDraftRecovery: m.discard }));
vi.mock('../storage/vocabularyDrafts', () => ({ clearVocabularyDraft: m.vocabulary }));
vi.mock('../storage/examRecovery', () => ({ clearAccountExamRecovery: m.exam }));
vi.mock('../storage/pendingAudio', () => ({ clearPendingAudioAccount: m.audio }));
vi.mock('../storage/vocabularySessionDrafts', () => ({ vocabularySessionDrafts: { clearAccount: m.sessionDrafts } }));
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  m.owner = 'account-a';
  m.authSignOut.mockResolvedValue({ error: null });
  m.getSession.mockResolvedValue({ data: { session: { user: { id: 'account-a' } } }, error: null });
});
afterEach(() => { vi.useRealTimers(); });
test('finishing audio cleanup does not reset a newly loaded account', async () => {
  m.audio.mockImplementationOnce(async () => { m.owner = 'account-b'; });
  await signOut();
  expect(m.discard).toHaveBeenCalledWith('account-a');
  expect(m.reset).not.toHaveBeenCalled();
});
test('sign out clears the captured owner’s recovery, session storage, vocabulary queues and pending recordings even if account state resets during auth', async () => {
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-a"', '{"version":1}');
  sessionStorage.setItem('fieldbook:history-scroll:v1:"account-a"', '{"version":1}');
  sessionStorage.setItem('fieldbook:page-state:v1:"account-a":desk', '{"version":1}');
  sessionStorage.setItem('fieldbook:vocabulary-position:account-a:/vocabulary', '{"y":12}');
  sessionStorage.setItem('fieldbook:session-position:account-a:s1:all', '{"y":24}');
  localStorage.setItem('fieldbook:vocabulary-learning-pending:account-a:b1:u1', '{}');
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-b"', '{"version":1}');
  localStorage.setItem('fieldbook:vocabulary-learning-pending:account-b:b1:u1', '{}');
  m.authSignOut.mockImplementation(async () => { m.owner = ''; return { error: null }; });
  await signOut();
  expect(m.discard).toHaveBeenCalledWith('account-a');
  expect(m.vocabulary).toHaveBeenCalledWith('account-a');
  expect(m.exam).toHaveBeenCalledWith('account-a');
  expect(m.audio).toHaveBeenCalledWith('account-a');
  expect(m.sessionDrafts).toHaveBeenCalledWith('account-a');
  expect(m.reset).toHaveBeenCalledOnce();
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-a"')).toBeNull();
  expect(sessionStorage.getItem('fieldbook:history-scroll:v1:"account-a"')).toBeNull();
  expect(sessionStorage.getItem('fieldbook:page-state:v1:"account-a":desk')).toBeNull();
  expect(sessionStorage.getItem('fieldbook:vocabulary-position:account-a:/vocabulary')).toBeNull();
  expect(sessionStorage.getItem('fieldbook:session-position:account-a:s1:all')).toBeNull();
  expect(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-a:b1:u1')).toBeNull();
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-b"')).not.toBeNull();
  expect(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-b:b1:u1')).not.toBeNull();
});
test('failed sign out preserves recoverable recordings, drafts and session state', async () => {
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-a"', '{"version":1}');
  m.authSignOut.mockResolvedValue({ error: new Error('offline') });
  await expect(signOut()).rejects.toThrow('offline');
  expect(m.audio).not.toHaveBeenCalled();
  expect(m.exam).not.toHaveBeenCalled();
  expect(m.sessionDrafts).not.toHaveBeenCalled();
  expect(m.reset).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-a"')).not.toBeNull();
});
test('stalled sign out times out and preserves local drafts and session state', async () => {
  vi.useFakeTimers();
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-a"', '{"version":1}');
  m.authSignOut.mockImplementationOnce(() => new Promise(() => {}));
  const pending = signOut();
  const assertion = expect(pending).rejects.toThrow(/took too long/i);
  await vi.advanceTimersByTimeAsync(15_000);
  await assertion;
  expect(m.reset).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-a"')).not.toBeNull();
});
test('sign out uses owner fallback when account store identity is not populated yet', async () => {
  m.owner = '';
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-a"', '{"version":1}');
  await signOut('account-a');
  expect(m.discard).toHaveBeenCalledWith('account-a');
  expect(m.sessionDrafts).toHaveBeenCalledWith('account-a');
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-a"')).toBeNull();
});
test('clearAccountTabState clears per-tab session keys and resets only matching owner without wiping durable drafts', async () => {
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-a"', '{"version":1}');
  localStorage.setItem('fieldbook:vocabulary-learning-pending:account-a:b1:u1', '{}');
  await clearAccountTabState('account-a');
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-a"')).toBeNull();
  expect(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-a:b1:u1')).not.toBeNull();
  expect(m.discard).not.toHaveBeenCalled();
  expect(m.reset).toHaveBeenCalledOnce();

  m.reset.mockClear();
  m.owner = 'account-b';
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-a"', '{"version":1}');
  await clearAccountTabState('account-a');
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-a"')).toBeNull();
  expect(m.reset).not.toHaveBeenCalled();
});
test('clearAccountTabState does not half-wipe sessionStorage if shouldClear becomes false during async import resolution', async () => {
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-a"', '{"version":1}');
  let checks = 0;
  await clearAccountTabState('account-a', () => {
    checks += 1;
    return checks === 1;
  });
  expect(checks).toBe(2);
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-a"')).toBe('{"version":1}');
  expect(m.reset).not.toHaveBeenCalled();
});

test('a stale sign-out action cannot sign out a different active owner', async () => {
  m.owner = 'account-b';
  await expect(signOut('account-a')).rejects.toThrow('Account changed');
  expect(m.authSignOut).not.toHaveBeenCalled();
  expect(m.discard).not.toHaveBeenCalled();
});

test('a session switch before workspace hydration cannot sign out a new account', async () => {
  m.owner = '';
  m.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'account-b' } } }, error: null });
  await expect(signOut('account-a')).rejects.toThrow('Account changed');
  expect(m.authSignOut).not.toHaveBeenCalled();
  expect(m.discard).not.toHaveBeenCalled();
});

test('a same-owner reload during session verification cancels a stale sign-out', async () => {
  m.getSession.mockImplementationOnce(async () => {
    beginAccountLoad();
    return { data: { session: { user: { id: 'account-a' } } }, error: null };
  });
  await expect(signOut('account-a')).rejects.toThrow('Account changed');
  expect(m.authSignOut).not.toHaveBeenCalled();
  expect(m.discard).not.toHaveBeenCalled();
});

test('a same-owner sign-in before sign-out returns keeps the new session’s drafts', async () => {
  m.authSignOut.mockImplementationOnce(async () => {
    beginAccountLoad();
    return { error: null };
  });
  await signOut('account-a');
  expect(m.discard).not.toHaveBeenCalled();
  expect(m.reset).not.toHaveBeenCalled();
});

test('a delayed cleanup cannot erase the same owner after A → B → A', async () => {
  const previous = clearAccountLocalState('account-a');
  m.owner = 'account-b';
  beginAccountLoad();
  m.owner = 'account-a';
  beginAccountLoad();
  await previous;
  expect(m.discard).not.toHaveBeenCalled();
  expect(m.exam).not.toHaveBeenCalled();
  expect(m.audio).not.toHaveBeenCalled();
  expect(m.reset).not.toHaveBeenCalled();
});

test('a synchronous SIGNED_OUT event still clears drafts before the lazy store reset', async () => {
  m.authSignOut.mockImplementationOnce(async () => {
    beginAccountLoad();
    m.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    return { error: null };
  });
  await signOut('account-a');
  expect(m.discard).toHaveBeenCalledWith('account-a');
});

test('an auth error after SIGNED_OUT still clears an explicitly abandoned local copy', async () => {
  m.authSignOut.mockImplementationOnce(async () => {
    beginAccountLoad();
    m.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    return { error: new Error('Remote logout failed') };
  });
  await expect(signOut('account-a')).rejects.toThrow('Remote logout failed');
  expect(m.discard).toHaveBeenCalledWith('account-a');
});

test('unmounting after a successful sign-out still clears the original user’s draft storage', async () => {
  let mounted = true;
  m.authSignOut.mockImplementationOnce(async () => {
    mounted = false;
    return { error: null };
  });
  await signOut('account-a', () => mounted);
  expect(m.discard).toHaveBeenCalledWith('account-a');
  expect(m.audio).toHaveBeenCalledWith('account-a');
});
