import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { SessionOwnerContext, signedBackIn } from '../../auth/sessionOwner';
import { PageLoadingState } from '../../components/AsyncState';
import { clearAccountLocalState } from '../../storage/accountCleanup';
import { accountId, accountSignal } from '../../storage/accountIdentity';
import {
  ConfirmationError, confirmDeletion, deletionStatus, processDeletion, signOutLocalSession,
  type DeletionStatus,
} from './deletion';

type RequestDeletion = (owner: string, email: string) => Promise<void>;
export const RequestDeletionContext = createContext<RequestDeletion | null>(null);
const deletionNotice = 'fieldbook:check-deletion:';

export function AccountDeletionGate({ children }: { children: ReactNode }) {
  const owner = useContext(SessionOwnerContext);
  if (!owner) return children;
  return <OwnerGate key={owner} owner={owner}>{children}</OwnerGate>;
}

function OwnerGate({ owner, children }: { owner: string; children: ReactNode }) {
  const [status, setStatus] = useState<DeletionStatus | null>(null);
  const [paused, setPaused] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [exitFailed, setExitFailed] = useState(false);
  const submitting = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const cleanup = useRef<Promise<void> | null>(null);
  const notice = deletionNotice + owner;

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  // A notice is only a hint. A different tab cannot authorize a deletion.
  // Subscribe before the active workspace paints or runs its initial effects.
  useLayoutEffect(() => {
    if (status?.state !== 'active') return;
    let check: AbortController | undefined;
    function onStorage(event: StorageEvent) {
      if (event.key === notice && event.newValue) {
        check?.abort();
        check = new AbortController();
        const scope = check.signal;
        void deletionStatus(owner, scope).then(current => {
          if (!scope.aborted && current.state !== 'active') setStatus(current);
        }).catch(() => { /* A subsequent sign-in always checks the server. */ });
      }
    }
    window.addEventListener('storage', onStorage);
    return () => {
      check?.abort();
      window.removeEventListener('storage', onStorage);
    };
  }, [notice, owner, status?.state]);

  // When the foreground worker stops, watch the scheduled worker without
  // repeatedly claiming its lease or bypassing its retry backoff.
  useEffect(() => {
    if (!paused || leaving || status?.state !== 'pending') return;
    const { requestId, remaining } = status;
    const controller = new AbortController();
    const { signal } = controller;
    let timer = setTimeout(check, 30_000);
    async function check() {
      const current = await deletionStatus(owner, signal).catch(() => null);
      if (signal.aborted) return;
      if (current?.state === 'deleted') {
        setPaused(false);
        setStatus(current);
      } else if (current?.state === 'pending' && current.requestId === requestId
        && current.remaining !== remaining) {
        setStatus(current);
      } else {
        timer = setTimeout(check, 30_000);
      }
    }
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [owner, status, paused, leaving]);

  // Queue ownership is checked before mounting writable study state, including
  // on another device. Only the form can create a new deletion request.
  useEffect(() => {
    if (status?.state === 'active' || paused || leaving) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function advance() {
      try {
        if (!status) {
          const current = await deletionStatus(owner, signal);
          if (!signal.aborted) setStatus(current);
          return;
        }
        if (status.state === 'active') return;
        // The accepted job is irreversible. Clear only that account's local
        // drafts even if the page closes before the final receipt arrives.
        cleanup.current ??= clearAccountLocalState(owner).catch(error => {
          cleanup.current = null;
          throw error;
        });
        await cleanup.current;
        if (signal.aborted) return;
        if (status.state === 'deleted') {
          await signOutLocalSession(owner, signal);
          return;
        }
        const result = await processDeletion(owner, status, signal);
        if (signal.aborted) return;
        if (result.state === 'busy') {
          timer = setTimeout(() => {
            void deletionStatus(owner, signal).then(current => {
              if (signal.aborted) return;
              if (current.state === 'active') setPaused(true);
              else setStatus(current);
            }).catch(() => { if (!signal.aborted) setPaused(true); });
          }, 3000);
        } else if (result.state === 'pending' && result.remaining >= status.remaining) {
          setPaused(true);
        } else {
          setStatus(result);
        }
      } catch {
        if (signal.aborted) return;
        if (status?.state === 'pending') {
          // Storage may have succeeded despite an interrupted response.
          const current = await deletionStatus(owner, signal).catch(() => null);
          if (signal.aborted) return;
          if (current?.state === 'deleted') {
            setStatus(current);
            return;
          }
        }
        setPaused(true);
      }
    }
    void advance();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [owner, status, paused, leaving]);

  async function submit(expectedOwner: string, email: string) {
    const lifetimeSignal = lifetime.current?.signal;
    if (submitting.current || !lifetimeSignal || lifetimeSignal.aborted || owner !== expectedOwner
      || accountId() !== owner) throw new ConfirmationError('Account changed. Sign in again.');
    submitting.current = true;
    const scope = accountSignal();
    const pending = new AbortController();
    const cancel = () => pending.abort();
    lifetimeSignal.addEventListener('abort', cancel);
    scope.addEventListener('abort', cancel);
    try {
      const job = await confirmDeletion(owner, email, pending.signal);
      if (lifetimeSignal.aborted) return;
      try {
        localStorage.setItem(notice, job.requestId);
        localStorage.removeItem(notice);
      } catch { /* The queue also survives without browser storage. */ }
      setStatus(job);
    } catch (error) {
      if (lifetimeSignal.aborted) return;
      if (error instanceof ConfirmationError) throw error;
      // Resolve an ambiguous timeout by reading status, without resubmitting.
      const current = await deletionStatus(owner, lifetimeSignal).catch(() => null);
      if (lifetimeSignal.aborted) return;
      if (current?.state === 'active') {
        throw new ConfirmationError('Could not confirm deletion. Check your connection and try again.');
      }
      // Do not keep the editor open if both confirmation and reconciliation
      // failed. Retry only the read, and preserve drafts until it succeeds.
      if (!current) setPaused(true);
      setStatus(current);
    } finally {
      scope.removeEventListener('abort', cancel);
      lifetimeSignal.removeEventListener('abort', cancel);
      submitting.current = false;
    }
  }

  async function leave() {
    const signal = lifetime.current?.signal;
    if (!signal || leaving) return;
    setLeaving(true);
    setExitFailed(false);
    const scope = accountSignal();
    try {
      await signOutLocalSession(owner, signal);
      if (!cleanup.current && !(scope.aborted && accountId() === owner && await signedBackIn(owner))) {
        await clearAccountLocalState(owner);
      }
    } catch {
      if (!signal.aborted) {
        setExitFailed(true);
        setLeaving(false);
      }
    }
  }

  if (status?.state === 'active') {
    return <RequestDeletionContext.Provider value={submit}>{children}</RequestDeletionContext.Provider>;
  }
  if (!status && !paused) {
    return <main className="workspace-loading"><PageLoadingState message="Checking your account…" /></main>;
  }
  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="deletion-title">
        <h1 id="deletion-title">{!status ? 'Check your account' : status.state === 'deleted' ? 'Account deleted' : 'Deleting your account'}</h1>
        {status?.state === 'pending' && <>
          <p role="status">{status.remaining === 0 ? 'Finishing account deletion…' : `Recordings left to remove: ${status.remaining}`}</p>
          <p>You can close this page. Deletion will continue on the server and cannot be undone.</p>
        </>}
        {status?.state === 'deleted' && <p role="status">Your account and study data have been deleted.</p>}
        {paused && <>
          <p role="alert">{!status ? 'Could not check your account. Check your connection and retry.'
            : status.state === 'deleted' ? 'Could not finish signing out on this device.'
              : 'We could not confirm the latest progress. The server will retry automatically.'}</p>
          <button type="button" className="btn primary" disabled={leaving}
            onClick={() => { setPaused(false); setExitFailed(false); }}>
            {status?.state === 'pending' ? 'Retry now' : 'Retry'}
          </button>
        </>}
        {status?.state !== 'deleted' && <button className="btn line" type="button" onClick={() => void leave()} disabled={leaving}>
          {leaving ? 'Signing out…' : 'Sign out'}
        </button>}
        {exitFailed && <p role="alert">Could not sign out. Check your connection and retry.</p>}
      </section>
    </main>
  );
}
