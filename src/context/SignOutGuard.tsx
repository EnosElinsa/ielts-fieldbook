import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { signOut } from '../auth/AuthGate';
import { ModalFrame } from '../components/ModalFrame';
import type { StudyState } from '../domain/state';
import { requestTimeout } from '../lib/requestTimeout';
import { accountSignal } from '../storage/accountIdentity';
import { downloadDeviceWork, hasDeviceWork } from '../storage/deviceWork';
import { downloadFile } from '../storage/downloadFile';
import { readExamRecovery } from '../storage/examRecovery';
import { captureDraftRecovery, readDraftRecovery } from '../storage/recovery';
import { accountId } from '../storage/remote';

type Exit = {
  owner: string;
  scope: AbortSignal;
  current: () => boolean;
  finish: (left: boolean) => void;
  fail: (error: unknown) => void;
};
type ExitAction = (owner: string | null, current?: () => boolean) => Promise<boolean>;
const ExitContext = createContext<ExitAction>(async (owner, current) => {
  if (current) await signOut(owner, current);
  else await signOut(owner);
  return true;
});
export const useSafeSignOut = () => useContext(ExitContext);

function pendingReviewNotes(owner: string) {
  const prefix = 'fieldbook-exam-recovery-v1:' + owner + ':review:';
  const entries: [string, unknown][] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      entries.push([id, readExamRecovery(owner, 'review:' + id)]);
    }
    return Object.fromEntries(entries);
  } catch { return null; }
}

function unresolvedCopies(owner: string) {
  const reviews = pendingReviewNotes(owner);
  return !reviews || Object.keys(reviews).length > 0 || captureDraftRecovery(owner).size > 0;
}

export function SignOutGuard({ children, confirmDrafts, drafts }: {
  children: ReactNode;
  confirmDrafts: () => Promise<boolean>;
  drafts: () => StudyState['drafts'];
}) {
  const pending = useRef<Exit | null>(null);
  const [phase, setPhase] = useState<'saving' | 'leaving' | 'review'>();
  const [device, setDevice] = useState(false);
  const [risk, setRisk] = useState(false);
  const [error, setError] = useState('');
  const lastInput = useRef<HTMLElement | null>(null);
  const busy = phase === 'leaving';
  const active = (exit: Exit) => pending.current === exit && !exit.scope.aborted && exit.current() && accountId() === exit.owner;

  useEffect(() => {
    const remember = (event: FocusEvent) => {
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) lastInput.current = event.target;
    };
    document.addEventListener('focusin', remember);
    return () => {
      document.removeEventListener('focusin', remember);
      pending.current?.finish(false);
      pending.current = null;
    };
  }, []);

  function close(exit: Exit, left = false) {
    if (pending.current !== exit) return;
    pending.current = null;
    setPhase(undefined);
    exit.finish(left);
    if (!left) requestAnimationFrame(() => {
      if (!exit.scope.aborted && lastInput.current?.isConnected && !pending.current) lastInput.current.focus();
    });
  }

  async function leave(exit: Exit, discard = false) {
    if (!active(exit)) return close(exit);
    setPhase('leaving');
    const snapshot = drafts();
    const unchanged = () => active(exit) && drafts() === snapshot &&
      (discard || (!unresolvedCopies(exit.owner) && !hasDeviceWork(exit.owner)));
    try {
      await signOut(exit.owner, unchanged);
      close(exit, true);
    } catch (cause) {
      if (!active(exit)) return close(exit);
      if (!unchanged()) {
        setRisk(true);
        setDevice(hasDeviceWork(exit.owner));
        setPhase('review');
        setError('Work changed while signing out. Check the latest version and retry.');
        return;
      }
      pending.current = null;
      setPhase(undefined);
      exit.fail(cause);
    }
  }

  async function check(exit: Exit) {
    if (!active(exit)) return close(exit);
    setPhase('saving');
    setError('');
    const saved = await requestTimeout(confirmDrafts(), 12_000, exit.scope).catch(() => false);
    if (!active(exit)) return close(exit);
    const local = hasDeviceWork(exit.owner);
    const unresolved = !saved || unresolvedCopies(exit.owner);
    if (!unresolved && !local) return leave(exit);
    setRisk(unresolved);
    setDevice(local);
    setPhase('review');
  }
  const request: ExitAction = (owner, current = () => true) => new Promise((finish, fail) => {
    const id = owner || accountId();
    if (!id || pending.current || id !== accountId()) return finish(false);
    const exit = { owner: id, current, finish, fail, scope: accountSignal() };
    pending.current = exit;
    void check(exit);
  });
  const exit = pending.current;
  const download = (lessons: boolean) => {
    if (!exit || !active(exit)) return;
    try {
      if (lessons) downloadDeviceWork(exit.owner);
      else downloadFile('fieldbook-drafts.json', JSON.stringify({
        version: 1, owner: exit.owner, drafts: drafts(), recovery: readDraftRecovery(exit.owner)?.drafts,
        reviewNotes: pendingReviewNotes(exit.owner),
      }, null, 2), 'application/json');
    } catch {
      setError('Download failed. Cancel and copy your work before signing out.');
    }
  };
  return <ExitContext.Provider value={request}>
    {children}
    {exit && <ModalFrame open size="sm" busy={busy} onClose={() => close(exit)}
      title={busy ? 'Signing out…' : phase === 'saving' ? 'Checking your drafts…' : 'Keep your work before signing out'}
      description={phase === 'review'
        ? 'Signing out clears local copies for this account. Downloads contain private study content. Save recordings separately.'
        : 'Waiting for your account to confirm the latest changes.'}
      footer={<>
        {!busy && <button className="btn line" type="button" onClick={() => close(exit)}>Cancel</button>}
        {phase === 'review' && risk && <button className="btn primary" type="button" onClick={() => void check(exit)}>Retry save</button>}
        {phase === 'review' && <button className="btn danger" type="button" onClick={() => void leave(exit, true)}>Discard local work and sign out</button>}
      </>}>
      {phase === 'review' && <>
        {risk && <><p role="alert">Some drafts or review notes are unconfirmed or still on this device. Download a copy of your latest text. To sync notes, cancel and save them in Review. A download does not sync drafts.</p>
          <button className="btn line" type="button" onClick={() => download(false)}>Download drafts</button></>}
        {device && <><p>Lesson work and short practice are on this device only. They are separate from your account backup.</p>
          <button className="btn line" type="button" onClick={() => download(true)}>Download practice package</button></>}
        {error && <p role="alert">{error}</p>}
      </>}
    </ModalFrame>}
  </ExitContext.Provider>;
}
