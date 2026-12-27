import { FormEvent, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { InlineLoadingState } from '../components/AsyncState';
import { getSupabase, supabaseConfigured } from '../lib/supabase';
import { requestTimeout } from '../lib/requestTimeout';
import { authError, type Mode } from './errors';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { SessionOwnerContext, signedBackIn } from './sessionOwner';
import { accountSignal, beginAccountLoad } from '../storage/accountIdentity';
const LegalModal = lazy(() => import('../features/modals/LegalModal').then(module => ({ default: module.LegalModal })));

class AccountChangedError extends Error {
  constructor() {
    super('Account changed. Reload the page to continue.');
  }
}

async function checkSessionOwner(owner: string | null) {
  const { data, error } = await requestTimeout(getSupabase().auth.getSession(), 10_000);
  if (error) throw error;
  if (!owner || data.session?.user.id !== owner) throw new AccountChangedError();
}

type SessionState = 'loading' | 'in' | 'out';
type Mailbox = 'confirm' | 'reset' | null;

const ERROR_PARAMS = ['error', 'error_code', 'error_description'];
const AUTH_TOKEN_PARAMS = ['code', 'state', 'access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type', 'provider_token', 'provider_refresh_token', 'token_hash', 'type'];

function stripLocationParams(keys: string[]) {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const url = new URL(window.location.href);
  let changed = false;
  for (const key of keys) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  const rawHash = url.hash.replace(/^#/, '');
  if (rawHash && rawHash.includes('=')) {
    const hashParams = new URLSearchParams(rawHash);
    let hashChanged = false;
    for (const key of keys) {
      if (hashParams.has(key)) {
        hashParams.delete(key);
        hashChanged = true;
      }
    }
    if (hashChanged) {
      const nextHash = hashParams.toString();
      url.hash = nextHash ? `#${nextHash}` : '';
      changed = true;
    }
  }
  if (changed) {
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
}

function errorMessage(error: unknown) {
  return error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message
    : 'Something went wrong. Try again.';
}

function Aside({ title }: { title: string }) {
  return (
    <section className="auth-aside">
      <div className="mark-box" aria-hidden="true"><img src="/favicon.svg" alt="" width="32" height="32" /></div>
      <h1>IELTS Fieldbook</h1>
      <p>{title}</p>
    </section>
  );
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [sessionState, setSessionState] = useState<SessionState>(supabaseConfigured() ? 'loading' : 'out');
  const [mode, setMode] = useState<Mode>('signin');
  const [mailbox, setMailbox] = useState<Mailbox>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [sessionCheck, setSessionCheck] = useState(0);
  const [sessionCheckFailed, setSessionCheckFailed] = useState(false);
  const [legalView, setLegalView] = useState<string | null>(null);
  const [sessionOwner, setSessionOwner] = useState<string | null>(null);
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const authRevision = useRef(0);
  const previousOwnerRef = useRef<string | null>(null);
  const { theme, setTheme } = useTheme();
  const [systemDark, setSystemDark] = useState(() => Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches));
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return undefined;
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener?.('change', sync);
    return () => media.removeEventListener?.('change', sync);
  }, []);
  const darkTheme = theme === 'dark' || (theme === 'system' && systemDark);

  useEffect(() => {
    if (!supabaseConfigured()) return undefined;
    const searchParams = new URLSearchParams(window.location.search);
    const rawHash = window.location.hash.replace(/^#/, '');
    const hashParams = new URLSearchParams(rawHash.includes('=') ? rawHash : '');
    const callbackError = [
      searchParams.get('error_description') || hashParams.get('error_description'),
      searchParams.get('error_code') || hashParams.get('error_code'),
      searchParams.get('error') || hashParams.get('error'),
    ].filter(Boolean).join(' ');
    const callbackType = searchParams.get('type') || hashParams.get('type');
    if (callbackError) {
      const linkMode = callbackType === 'signup' ? 'signup' : callbackType === 'recovery' ? 'reset' : 'signin';
      setError(authError(callbackError.replace(/\+/g, ' '), linkMode));
      if (linkMode === 'reset') setMode('reset');
      stripLocationParams([...ERROR_PARAMS, 'type']);
    }
    const supabase = getSupabase();
    let cancelled = false;
    let authStateChanged = false;
    void (async () => {
      try {
        const { data, error: sessionError } = await requestTimeout(supabase.auth.getSession());
        if (cancelled || authStateChanged) return;
        if (sessionError) throw sessionError;
        setSessionCheckFailed(false);
        const owner = data.session?.user.id || null;
        previousOwnerRef.current = owner;
        setSessionOwner(owner);
        setSessionState(data.session ? 'in' : 'out');
        stripLocationParams(AUTH_TOKEN_PARAMS);
      } catch (cause) {
        if (cancelled || authStateChanged) return;
        setError(authError(errorMessage(cause), 'signin'));
        setSessionCheckFailed(true);
        setSessionState('out');
      }
    })();
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      authStateChanged = true;
      const nextOwner = session?.user.id || null;
      const previousOwner = previousOwnerRef.current;
      previousOwnerRef.current = nextOwner;
      if (previousOwner !== nextOwner || event === 'PASSWORD_RECOVERY' || event === 'SIGNED_OUT') {
        authRevision.current += 1;
        setBusy(false);
        setShowPassword(false);
        setPassword('');
        setEmail('');
        setMode('signin');
        setSessionCheckFailed(false);
        clearStatus();
      }
      if (event === 'PASSWORD_RECOVERY') {
        setRecovery(true);
        setNextPassword('');
        setConfirmPassword('');
      } else if (!session || event === 'SIGNED_OUT' || previousOwner !== nextOwner) {
        setRecovery(false);
        setNextPassword('');
        setConfirmPassword('');
      }
      if (previousOwner && previousOwner !== nextOwner) {
        // Invalidate reads synchronously, before any lazy cleanup imports.
        // React may batch A -> B -> A, so the owner alone is not a mount key.
        const generation = beginAccountLoad();
        setWorkspaceRevision(value => value + 1);
        const stillInactive = () => !cancelled && previousOwnerRef.current !== previousOwner;
        void import('../storage/accountCleanup')
          .then(({ clearAccountTabState }) => clearAccountTabState(previousOwner, stillInactive, generation))
          .catch(() => {});
      }
      setSessionOwner(nextOwner);
      setSessionState(session ? 'in' : 'out');
      if (session) stripLocationParams(AUTH_TOKEN_PARAMS);
    });
    return () => {
      cancelled = true;
      authRevision.current += 1;
      data.subscription.unsubscribe();
    };
  }, [sessionCheck]);

  function clearStatus() {
    setError('');
    setMailbox(null);
    setSent(false);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!supabaseConfigured() || busy) return;
    const revision = authRevision.current;
    setBusy(true);
    setError('');
    setSessionCheckFailed(false);
    try {
      const supabase = getSupabase();
      const address = email.trim();
      if (mode === 'reset') {
        const { error: resetError } = await requestTimeout(
          supabase.auth.resetPasswordForEmail(address, {
            redirectTo: window.location.origin,
          }),
          15_000,
        );
        if (revision !== authRevision.current) return;
        if (resetError) {
          setError(authError(resetError.message, mode));
          return;
        }
        setSent(false);
        setMailbox('reset');
        return;
      }
      const result =
        mode === 'signup'
          ? await requestTimeout(
              supabase.auth.signUp({
                email: address,
                password,
                options: { emailRedirectTo: window.location.origin },
              }),
              15_000,
            )
          : await requestTimeout(supabase.auth.signInWithPassword({ email: address, password }), 15_000);
      if (revision !== authRevision.current) return;
      if (result.error) {
        setError(authError(result.error.message, mode));
        return;
      }
      if (mode === 'signup' && !result.data.session) {
        setSent(false);
        setMailbox('confirm');
      }
    } catch (cause) {
      if (revision === authRevision.current) setError(authError(errorMessage(cause), mode));
    } finally {
      if (revision === authRevision.current) setBusy(false);
    }
  }

  async function resend() {
    if (!supabaseConfigured() || !email.trim()) return;
    const revision = authRevision.current;
    setBusy(true);
    setError('');
    try {
      const { error: resendError } = await requestTimeout(
        getSupabase().auth.resend({
          type: 'signup',
          email: email.trim(),
          options: { emailRedirectTo: window.location.origin },
        }),
        15_000,
      );
      if (revision !== authRevision.current) return;
      if (resendError) {
        setError(authError(resendError.message, 'signup'));
        return;
      }
      setSent(true);
    } catch (cause) {
      if (revision === authRevision.current) setError(authError(errorMessage(cause), 'signup'));
    } finally {
      if (revision === authRevision.current) setBusy(false);
    }
  }

  if (!supabaseConfigured()) {
    return (
      <main className="auth-screen">
        <Aside title="Add the project URL and anon key, then restart." />
        <form className="auth-card">
          <p className="kicker">Setup</p>
          <h2>Supabase is not configured</h2>
          <p>Copy .env.example to .env and set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.</p>
        </form>
      </main>
    );
  }

  if (sessionState === 'loading') {
    return (
      <main className="auth-screen auth-session-loading">
        <Aside title="Your study workspace" />
        <div className="auth-session-status">
          <InlineLoadingState message="Checking your saved session…" onRetry={() => setSessionCheck(value => value + 1)} retryLabel="Retry connection" />
        </div>
      </main>
    );
  }

  if (sessionState === 'in' && recovery) {
    return (
      <main className="auth-screen">
        <Aside title="Choose a new password for this account." />
        <form
          className="auth-card"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            const revision = authRevision.current;
            if (nextPassword.length < 6) {
              setError('Use at least 6 characters.');
              return;
            }
            if (nextPassword !== confirmPassword) {
              setError('The two passwords do not match.');
              return;
            }
            setBusy(true);
            setError('');
            try {
              await checkSessionOwner(sessionOwner);
              if (revision !== authRevision.current) return;
              const { error: updateError } = await requestTimeout(
                getSupabase().auth.updateUser({ password: nextPassword }),
                15_000,
              );
              if (revision !== authRevision.current) return;
              if (updateError) {
                setError(authError(updateError.message, 'reset'));
                return;
              }
              setRecovery(false);
              setNextPassword('');
              setConfirmPassword('');
            } catch (cause) {
              if (revision === authRevision.current) setError(authError(errorMessage(cause), 'reset'));
            } finally {
              if (revision === authRevision.current) setBusy(false);
            }
          }}
        >
          <p className="kicker">Password reset</p>
          <h2>New password</h2>
          <p>This replaces the old password. You stay signed in on this browser.</p>
          <label htmlFor="auth-next-password">New password</label>
          <input
            id="auth-next-password"
            readOnly={busy}
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            minLength={6}
            value={nextPassword}
            required
            onChange={(event) => {
              setNextPassword(event.target.value);
              if (error) setError('');
            }}
          />
          <label htmlFor="auth-confirm-password">Confirm password</label>
          <input
            id="auth-confirm-password"
            readOnly={busy}
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            minLength={6}
            value={confirmPassword}
            required
            onChange={(event) => {
              setConfirmPassword(event.target.value);
              if (error) setError('');
            }}
          />
          <button className="btn text" type="button" aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)}>
            {showPassword ? 'Hide password' : 'Show password'}
          </button>
          {error ? <p className="auth-error" role="alert">{error}</p> : null}
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save password'}
          </button>
          <button
            className="btn text"
            type="button"
            disabled={busy}
            onClick={async () => {
              if (busy) return;
              const revision = authRevision.current;
              setBusy(true);
              setError('');
              try {
                await signOut(sessionOwner, () => revision === authRevision.current);
              } catch (cause) {
                if (revision !== authRevision.current) return;
                if (cause instanceof AccountChangedError) {
                  setError(cause.message);
                  setBusy(false);
                  return;
                }
                try {
                  await checkSessionOwner(sessionOwner);
                  if (revision !== authRevision.current) return;
                  const { error: localError } = await requestTimeout(getSupabase().auth.signOut({ scope: 'local' }), 5_000);
                  if (localError) throw localError;
                } catch (localFailure) {
                  if (revision === authRevision.current) {
                    setError(authError(errorMessage(localFailure), 'signin'));
                    setBusy(false);
                  }
                  return;
                }
                try {
                  const { clearAccountLocalState } = await import('../storage/accountCleanup');
                  if (revision === authRevision.current || previousOwnerRef.current !== sessionOwner) {
                    await clearAccountLocalState(sessionOwner);
                  }
                } catch { /* Continue returning to sign-in. */ }
              }
              if (revision === authRevision.current) {
                setRecovery(false);
                setNextPassword('');
                setConfirmPassword('');
                setSessionOwner(null);
                setSessionState('out');
                setBusy(false);
              }
            }}
          >
            Cancel and sign out
          </button>
        </form>
      </main>
    );
  }

  if (sessionState === 'in') {
    return <SessionOwnerContext.Provider key={workspaceRevision} value={sessionOwner}>{children}</SessionOwnerContext.Provider>;
  }

  if (mailbox) {
    const confirming = mailbox === 'confirm';
    return (
      <main className="auth-screen">
        <Aside title={confirming ? 'Confirm your email to activate your account.' : 'Check your email for a password reset link.'} />
        <section className="auth-card">
          <p className="kicker">{confirming ? 'Check email' : 'Reset sent'}</p>
          <h2>{confirming ? 'Confirm your email' : 'Reset your password'}</h2>
          <p className="auth-address">{email.trim()}</p>
          <ol className="auth-steps">
            {confirming ? (
              <>
                <li>Open the confirmation email.</li>
                <li>Click the confirmation link.</li>
                <li>Return to IELTS Fieldbook in the tab that opens.</li>
              </>
            ) : (
              <>
                <li>Open the password reset email.</li>
                <li>Click the reset link. It returns to this site.</li>
                <li>Enter a new password on the page that opens.</li>
              </>
            )}
          </ol>
          {error ? <p className="auth-error" role="alert">{error}</p> : null}
          {confirming ? (
            sent ? (
              <p role="status">Confirmation email sent.</p>
            ) : (
              <button className="btn line" type="button" onClick={() => void resend()} disabled={busy}>
                {busy ? 'Sending…' : 'Resend confirmation'}
              </button>
            )
          ) : null}
          <button
            className="btn text"
            type="button"
            disabled={busy}
            onClick={() => {
              setMode(confirming ? 'signup' : 'reset');
              clearStatus();
            }}
          >
            Use a different email
          </button>
        </section>
      </main>
    );
  }

  const heading = mode === 'signup' ? 'Create an account' : mode === 'reset' ? 'Reset password' : 'Sign in';
  const kicker = mode === 'signup' ? 'New account' : mode === 'reset' ? 'Password' : 'Welcome back';

  return (
    <main className="auth-screen">
      <Aside title={mode === 'signup' ? 'Create an account to save your IELTS practice.' : mode === 'reset' ? 'Reset the password for your account.' : 'Sign in to continue your IELTS practice.'} />
      <form className="auth-card" onSubmit={onSubmit}>
        <p className="kicker">{kicker}</p>
        <h2>{heading}</h2>
        {mode === 'signup' ? <p>You will need to confirm your email before signing in.</p> : null}
        {mode === 'reset' ? <p>Enter your account email to request a password reset link.</p> : null}
        <label htmlFor="auth-email">Email</label>
        <input id="auth-email" readOnly={busy} type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} required onChange={(event) => { setEmail(event.target.value); if (error) setError(''); }} />
        {mode === 'reset' ? null : (
          <>
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              readOnly={busy}
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              aria-describedby={mode === 'signup' ? 'auth-password-hint' : undefined}
              minLength={6}
              value={password}
              required
              onChange={(event) => { setPassword(event.target.value); if (error) setError(''); }}
            />
            <button className="btn text" type="button" aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)}>
              {showPassword ? 'Hide password' : 'Show password'}
            </button>
            {mode === 'signup' ? <p id="auth-password-hint" className="auth-hint">At least 6 characters. You can change it later from Account.</p> : null}
          </>
        )}
        {error ? <p className="auth-error" role="alert">{error}</p> : null}
        {sessionCheckFailed ? <button className="btn line" type="button" onClick={() => { setError(''); setSessionState('loading'); setSessionCheck((value) => value + 1); }}>Retry connection</button> : null}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Sign in'}
        </button>
        {mode === 'signin' ? (
          <button
            className="btn text"
            type="button"
            disabled={busy}
            onClick={() => {
              setMode('reset');
              clearStatus();
            }}
          >
            Forgot password
          </button>
        ) : null}
        <button
          className="btn text"
          type="button"
          disabled={busy}
          onClick={() => {
            setMode((current) => (current === 'signin' ? 'signup' : 'signin'));
            clearStatus();
            setPassword('');
          }}
        >
          {mode === 'signup' ? 'I already have an account' : mode === 'reset' ? 'Back to sign in' : 'Create an account'}
        </button>
      </form>
      <footer className="auth-footer"><button type="button" onClick={() => setLegalView('privacy')}>Privacy & terms</button><button type="button" onClick={() => setLegalView('feedback')}>Feedback</button><button type="button" aria-label={darkTheme ? 'Use light theme' : 'Use dark theme'} onClick={() => setTheme(darkTheme ? 'light' : 'dark')}>{darkTheme ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</button></footer>
      {legalView ? <Suspense fallback={null}><LegalModal view={legalView} onClose={() => setLegalView(null)} /></Suspense> : null}
    </main>
  );
}

export async function signOut(ownerFallback?: string | null, isCurrent: () => boolean = () => true) {
  if (!supabaseConfigured()) return;
  const scope = accountSignal();
  const [{ accountId }, { clearAccountLocalState }] = await Promise.all([
    import('../storage/remote'), import('../storage/accountCleanup'),
  ]);
  const activeOwner = accountId();
  if (!isCurrent() || scope.aborted || (ownerFallback && activeOwner && activeOwner !== ownerFallback)) throw new AccountChangedError();
  const owner = activeOwner || ownerFallback || null;
  await checkSessionOwner(owner);
  if (!isCurrent() || scope.aborted || accountId() !== activeOwner) throw new AccountChangedError();
  const { error } = await requestTimeout(getSupabase().auth.signOut(), 15_000);
  // The SDK may emit SIGNED_OUT even if remote revocation failed. Keep work
  // when still signed in, but clear an explicitly abandoned copy on local exit.
  if (error && (!scope.aborted || await signedBackIn(owner))) throw error;
  // SIGNED_OUT aborts the scope before lazy tab cleanup resets the store.
  // Distinguish that event from a sign-in to the same account.
  if (!error && scope.aborted && accountId() === owner && await signedBackIn(owner)) return;
  await clearAccountLocalState(owner);
  if (error) throw error;
}
