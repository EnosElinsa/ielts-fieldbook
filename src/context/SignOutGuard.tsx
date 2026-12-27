import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { signOut } from '../auth/AuthGate';
import { SessionOwnerContext, signedBackIn } from '../auth/sessionOwner';
import { ModalFrame } from '../components/ModalFrame';
import type { StudyState } from '../domain/state';
import { hasGuardedPractice } from '../lib/practiceNavigation';
import { requestTimeout } from '../lib/requestTimeout';
import { accountSignal } from '../storage/accountIdentity';
import { downloadDeviceWork, hasDeviceWork } from '../storage/deviceWork';
import { downloadFile } from '../storage/downloadFile';
import { examWorkForExit, readExamRecovery } from '../storage/examRecovery';
import { captureDraftRecovery, readDraftRecovery } from '../storage/recovery';
import { accountId } from '../storage/remote';
import { joinWorkspaceTabs } from '../storage/signOutBarrier';
import { DraftStatusContext } from './DraftStatusContext';
import { useCoreFieldbook } from './useCoreFieldbook';

type Exit = {
  owner: string;
  scope: AbortSignal;
  current: () => boolean;
  finish: (left: boolean) => void;
  fail: (error: unknown) => void;
  reviewed?: string;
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
  const exam = examWorkForExit(owner);
  return !reviews || Object.keys(reviews).length > 0 || captureDraftRecovery(owner).size > 0 ||
    exam.unreadable || exam.answers.length > 0;
}

// An explicit discard only covers the copy shown to the learner. Another
// tab may have written a different revision while the dialog was open.
function deviceRevision(owner: string) {
  try {
    const copies = [...captureDraftRecovery(owner)];
    const prefix = 'fieldbook-exam-recovery-v1:' + owner + ':';
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) copies.push([key, localStorage.getItem(key) ?? '']);
    }
    return JSON.stringify(copies.sort(([a], [b]) => a.localeCompare(b)));
  } catch { return undefined; }
}

export function SignOutGuard({ children, confirmDrafts, drafts }: {
  children: ReactNode;
  confirmDrafts: () => Promise<boolean>;
  drafts: () => StudyState['drafts'];
}) {
  const pending = useRef<Exit | null>(null);
  const [phase, setPhase] = useState<'saving' | 'leaving' | 'review' | 'blocked'>();
  const [device, setDevice] = useState(false);
  const [risk, setRisk] = useState(false);
  const [error, setError] = useState('');
  const lastInput = useRef<HTMLElement | null>(null);
  const sessionOwner = useContext(SessionOwnerContext);
  const { getRecoveryVersions } = useCoreFieldbook();
  const recovery = useRef(getRecoveryVersions);
  recovery.current = getRecoveryVersions;
  const statuses = useContext(DraftStatusContext)?.draftStatuses;
  const latestStatuses = useRef(statuses);
  latestStatuses.current = statuses;
  const tabs = useRef<ReturnType<typeof joinWorkspaceTabs> | null>(null);
  const [tabState, setTabState] = useState<'paused' | 'editing' | 'unsupported'>('editing');
  const busy = phase === 'leaving';
  const active = (exit: Exit) => pending.current === exit && !exit.scope.aborted && exit.current() && accountId() === exit.owner;

  useLayoutEffect(() => {
    if (!sessionOwner) return;
    const root = document.getElementById('root');
    let mounted = true;
    let paused = false;
    let composing = false;
    const start = () => { composing = true; };
    const end = () => { composing = false; };
    const apply = (state: typeof tabState) => {
      if (!mounted) return;
      paused = state === 'paused';
      if (root) root.inert = paused;
      setTabState(state);
    };
    const canPause = () => !pending.current && !composing && !hasGuardedPractice() &&
      !Object.values(latestStatuses.current || {}).some(row => row.status !== 'saved');
    document.addEventListener('compositionstart', start, true);
    document.addEventListener('compositionend', end, true);
    try {
      if (!navigator.locks || typeof BroadcastChannel === 'undefined') apply('unsupported');
      else {
        // A newly opened tab must also wait for a pending exclusive sign-out.
        if (root) root.inert = true;
        tabs.current = joinWorkspaceTabs(sessionOwner, canPause, state => {
          if (paused && state === 'editing') {
            const scope = accountSignal();
            void signedBackIn(sessionOwner).then(current => {
              if (current && !scope.aborted) apply('editing');
            }).catch(() => { if (!scope.aborted) apply('unsupported'); });
          } else apply(state);
        });
      }
    } catch { apply('unsupported'); }
    return () => {
      mounted = false;
      document.removeEventListener('compositionstart', start, true);
      document.removeEventListener('compositionend', end, true);
      tabs.current?.close();
      tabs.current = null;
      if (root) root.inert = false;
    };
  }, [sessionOwner]);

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
      (discard ? exit.reviewed === deviceRevision(exit.owner) :
        !recovery.current().length && !unresolvedCopies(exit.owner) && !hasDeviceWork(exit.owner));
    try {
      if (tabs.current && tabState !== 'unsupported') {
        const submitted = await tabs.current.signOut(exit.scope, () => signOut(exit.owner, unchanged));
        if (!submitted) {
          if (!active(exit)) return close(exit);
          setPhase('blocked');
          return;
        }
      } else await signOut(exit.owner, unchanged);
      close(exit, true);
    } catch (cause) {
      if (!active(exit)) return close(exit);
      if (!unchanged()) {
        setRisk(true);
        setDevice(hasDeviceWork(exit.owner));
        exit.reviewed = deviceRevision(exit.owner);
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
    const unresolved = !saved || !!recovery.current().length || unresolvedCopies(exit.owner);
    if (!unresolved && !local && tabState !== 'unsupported') return leave(exit);
    exit.reviewed = deviceRevision(exit.owner);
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
  const exam = exit && phase === 'review' && active(exit) ? examWorkForExit(exit.owner) : undefined;
  const download = (lessons: boolean) => {
    if (!exit || !active(exit)) return;
    try {
      if (lessons) downloadDeviceWork(exit.owner);
      else {
        const saved = readDraftRecovery(exit.owner);
        downloadFile('fieldbook-drafts.json', JSON.stringify({
          version: 1, owner: exit.owner, drafts: drafts(), recovery: saved?.drafts,
          recoveryCopies: saved?.copies, versions: recovery.current(), reviewNotes: pendingReviewNotes(exit.owner),
          examAnswers: examWorkForExit(exit.owner).answers,
        }, null, 2), 'application/json');
      }
    } catch {
      setError('Download failed. Cancel and copy your work before signing out.');
    }
  };
  return <ExitContext.Provider value={request}>
    {children}
    {tabState === 'paused' && <ModalFrame open size="sm" busy onClose={() => {}}
      title="Signing out in another tab" description="Editing is paused until sign-out finishes.">{null}</ModalFrame>}
    {exit && <ModalFrame open size="sm" busy={busy} onClose={() => close(exit)}
      title={busy ? 'Signing out…' : phase === 'saving' ? 'Checking your drafts…' :
        phase === 'blocked' ? 'Check your other Fieldbook tabs' : 'Keep your work before signing out'}
      description={phase === 'blocked' ? 'Another tab has unfinished work or could not respond. Save or download your work there, then retry here.'
        : phase === 'review'
        ? 'Signing out clears local copies for this account. Downloads contain private study content. Save recordings separately.'
        : 'Waiting for your account to confirm the latest changes.'}
      footer={<>
        {!busy && <button className="btn line" type="button" onClick={() => close(exit)}>Cancel</button>}
        {(phase === 'review' && risk || phase === 'blocked') && <button className="btn primary" type="button" onClick={() => void check(exit)}>Retry save</button>}
        {phase === 'review' && <button className="btn danger" type="button" onClick={() => void leave(exit, true)}>Discard local work and sign out</button>}
      </>}>
      {phase === 'review' && <>
        {tabState === 'unsupported' && <p role="alert">This browser cannot pause editing in other tabs. Save your work and close the other Fieldbook tabs before signing out.</p>}
        {risk && <><p role="alert">Some work is unconfirmed or still on this device. Cancel to save notes in Review. Downloading a copy does not sync your work.</p>
          {Boolean(exam?.answers.length) && <p>Reading or listening answers are stored here. Cancel and reopen the session to save or retry submission. Download drafts includes your responses and notes only.</p>}
          {exam?.unreadable && <p role="alert">Some exam copies could not be read and cannot be downloaded. Cancel and check the original session before leaving.</p>}
          <button className="btn line" type="button" onClick={() => download(false)}>Download drafts</button></>}
        {device && <><p>Lesson work and short practice are on this device only. They are separate from your account backup.</p>
          <button className="btn line" type="button" onClick={() => download(true)}>Download practice package</button></>}
        {error && <p role="alert">{error}</p>}
      </>}
    </ModalFrame>}
  </ExitContext.Provider>;
}
