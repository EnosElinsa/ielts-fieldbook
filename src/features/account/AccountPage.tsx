import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSafeSignOut } from '../../context/SignOutGuard';
import { emailsMatch } from '../../auth/email';
import { authError } from '../../auth/errors';
import { useAuthUser } from '../../auth/useAuthUser';
import { displayNameOf } from '../../lib/identity';
import { formatAccountDate } from '../../lib/format';
import { requestTimeout } from '../../lib/requestTimeout';
import { getSupabase } from '../../lib/supabase';
import { accountGeneration, accountId, accountSignal } from '../../storage/accountIdentity';
import { DeleteAccountForm } from './DeleteAccountForm';
import { AccountMark } from './AccountMark';
import '../../styles/account.css';

type AccountAction = 'name' | 'password' | 'out' | 'resend' | 'email';
type AccountUser = ReturnType<typeof useAuthUser>;
type AccountAuth = ReturnType<typeof getSupabase>['auth'];

export function AccountPage() {
  const user = useAuthUser();
  const scope = accountSignal();
  // The account scope changes even when the same account reloads.
  const subscribe = useCallback((notify: () => void) => {
    scope.addEventListener('abort', notify);
    return () => scope.removeEventListener('abort', notify);
  }, [scope]);
  const current = useSyncExternalStore(subscribe, accountSignal);
  const activeUser = user && user.id === accountId() ? user : null;
  return <AccountForms key={JSON.stringify([activeUser?.id, accountGeneration()])} user={activeUser} scope={current} />;
}

function AccountForms({ user, scope }: { user: AccountUser; scope: AbortSignal }) {
  const owner = user?.id;
  const signOut = useSafeSignOut();
  const navigate = useNavigate();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const storedName = displayNameOf(user);
  const [name, setName] = useState(storedName);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [nameNote, setNameNote] = useState('');
  const [passwordNote, setPasswordNote] = useState('');
  const [nameError, setNameError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [resendError, setResendError] = useState('');
  const [sent, setSent] = useState(false);
  const [nextEmail, setNextEmail] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const [busy, setBusy] = useState<AccountAction | null>(null);
  const actionBusy = deleting || Boolean(busy) || !owner;
  const confirmed = Boolean(user?.email_confirmed_at);
  const pendingVisible = Boolean(pendingEmail) && !emailsMatch(user?.email, pendingEmail);

  useEffect(() => {
    setName(storedName);
  }, [storedName]);

  function isCurrent() {
    return mounted.current && !scope.aborted && owner === accountId();
  }

  async function updateAccount(
    action: Exclude<AccountAction, 'out'>,
    request: (auth: AccountAuth) => Promise<{ error: { message: string } | null }>,
    onSuccess: () => void,
    onError: (message: string) => void,
  ) {
    if (actionBusy || !isCurrent()) return;
    setBusy(action);
    onError('');
    const mode = action === 'name' ? 'signin' : action === 'password' ? 'reset' : 'signup';
    try {
      const auth = getSupabase().auth;
      const session = await requestTimeout(auth.getSession(), 15_000, scope);
      if (!isCurrent()) return;
      if (session.error) throw session.error;
      if (session.data.session?.user.id !== owner) {
        onError('Account changed. Sign in again to continue.');
        return;
      }
      const { error } = await requestTimeout(request(auth), 15_000, scope);
      if (!isCurrent()) return;
      if (error) onError(authError(error.message, mode));
      else onSuccess();
    } catch (cause) {
      if (isCurrent()) onError(authError(cause instanceof Error ? cause.message : '', mode));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  function saveName(event: FormEvent) {
    event.preventDefault();
    if (actionBusy) return;
    const next = name.trim();
    setNameNote('');
    if (!next) {
      setNameError('Enter a name.');
      return;
    }
    void updateAccount('name', auth => auth.updateUser({ data: { display_name: next } }),
      () => setNameNote('Name saved.'), setNameError);
  }

  function savePassword(event: FormEvent) {
    event.preventDefault();
    if (actionBusy) return;
    setPasswordNote('');
    if (password.length < 6) {
      setPasswordError('Use at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      setPasswordError('The two passwords do not match.');
      return;
    }
    void updateAccount('password', auth => auth.updateUser({ password }), () => {
      setPassword('');
      setConfirm('');
      setShowPassword(false);
      setPasswordNote('Password updated.');
    }, setPasswordError);
  }

  function resendConfirmation() {
    const address = user?.email?.trim();
    if (!address || confirmed) return;
    void updateAccount('resend', auth => auth.resend({
      type: 'signup',
      email: address,
      options: { emailRedirectTo: window.location.origin },
    }), () => setSent(true), setResendError);
  }

  function saveEmail(event: FormEvent) {
    event.preventDefault();
    if (actionBusy) return;
    const next = nextEmail.trim();
    if (!next) {
      setEmailError('Enter an email.');
      return;
    }
    if (emailsMatch(next, user?.email)) {
      setEmailError('');
      setPendingEmail('');
      return;
    }
    void updateAccount('email',
      auth => auth.updateUser({ email: next }, { emailRedirectTo: window.location.origin }),
      () => {
        setPendingEmail(next);
        setNextEmail('');
      }, setEmailError);
  }

  async function leave() {
    if (actionBusy || !isCurrent()) return;
    setBusy('out');
    setSignOutError('');
    try {
      if (await signOut(owner ?? null, isCurrent) && isCurrent()) navigate('/');
    } catch {
      if (isCurrent()) setSignOutError('Could not sign out. Try again.');
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  return (
    <div className="account">
      <div className="account-id">
        <AccountMark user={user} />
        <h4>{displayNameOf(user)}</h4>
      </div>

      <div className="metrics">
        <div className="metric">
          <span className="metric-label">Email</span>
          <strong>{user?.email || '—'}</strong>
          <span className={confirmed ? 'account-email-status is-confirmed' : 'account-email-status is-pending'}>
            <span>{confirmed ? 'Confirmed' : 'Not confirmed'}</span>
            {!confirmed && user?.email ? (
              sent ? (
                ' · Confirmation sent.'
              ) : (
                <button
                  className="account-resend"
                  type="button"
                  onClick={resendConfirmation}
                  disabled={actionBusy}
                >
                  {busy === 'resend' ? 'Sending…' : 'Resend'}
                </button>
              )
            ) : null}
          </span>
          {resendError ? <p className="auth-error" role="alert">{resendError}</p> : null}
        </div>
        <div className="metric">
          <span className="metric-label">Joined</span>
          <strong>{formatAccountDate(user?.created_at)}</strong>
        </div>
        <div className="metric">
          <span className="metric-label">Last sign-in</span>
          <strong>{formatAccountDate(user?.last_sign_in_at)}</strong>
        </div>
      </div>

      <div className="split">
        <form className="panel" aria-labelledby="account-name-heading" aria-busy={busy === 'name' || undefined} onSubmit={saveName}>
          <h4 id="account-name-heading">Name</h4>
          <p className="account-note">Your display name does not change your sign-in email.</p>
          <div className="field">
            <label htmlFor="account-name">Display name</label>
            <input
              id="account-name"
              autoComplete="name"
              readOnly={busy === 'name'}
              value={name}
              maxLength={40}
              aria-invalid={Boolean(nameError) || undefined}
              aria-describedby={nameError ? 'account-name-error' : undefined}
              onChange={(event) => {
                setName(event.target.value);
                if (nameError) setNameError('');
                if (nameNote) setNameNote('');
              }}
            />
          </div>
          {nameError ? <p id="account-name-error" className="auth-error" role="alert">{nameError}</p> : null}
          {nameNote ? <p className="auth-notice" role="status">{nameNote}</p> : null}
          <div className="modal-foot">
            <button className="btn primary" type="submit" disabled={actionBusy}>
              {busy === 'name' ? 'Saving…' : 'Save name'}
            </button>
          </div>
        </form>

        <form className="panel" aria-labelledby="account-password-heading" aria-busy={busy === 'password' || undefined} onSubmit={savePassword}>
          <h4 id="account-password-heading">Password</h4>
          <p className="account-note">You stay signed in on this browser.</p>
          <div className="field">
            <label htmlFor="account-password">New password</label>
            <input
              id="account-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={6}
              readOnly={busy === 'password'}
              value={password}
              aria-invalid={Boolean(passwordError) || undefined}
              aria-describedby={passwordError ? 'account-password-error' : undefined}
              onChange={(event) => {
                setPassword(event.target.value);
                if (passwordError) setPasswordError('');
                if (passwordNote) setPasswordNote('');
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="account-confirm">Confirm password</label>
            <input
              id="account-confirm"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={6}
              readOnly={busy === 'password'}
              value={confirm}
              aria-invalid={Boolean(passwordError) || undefined}
              aria-describedby={passwordError ? 'account-password-error' : undefined}
              onChange={(event) => {
                setConfirm(event.target.value);
                if (passwordError) setPasswordError('');
                if (passwordNote) setPasswordNote('');
              }}
            />
          </div>
          <button className="btn text account-password-toggle" type="button" aria-pressed={showPassword} onClick={() => setShowPassword(current => !current)}>
            {showPassword ? 'Hide password' : 'Show password'}
          </button>
          {passwordError ? <p id="account-password-error" className="auth-error" role="alert">{passwordError}</p> : null}
          {passwordNote ? <p className="auth-notice" role="status">{passwordNote}</p> : null}
          <div className="modal-foot">
            <button className="btn primary" type="submit" disabled={actionBusy}>
              {busy === 'password' ? 'Updating…' : 'Update password'}
            </button>
          </div>
        </form>
      </div>

      <form className="panel" aria-labelledby="account-email-heading" aria-busy={busy === 'email' || undefined} onSubmit={saveEmail}>
        <h4 id="account-email-heading">Email address</h4>
        <p className="account-note">Continue using your current email until you confirm the new address.</p>
        <div className="field">
          <label htmlFor="account-email">New email</label>
          <input
            id="account-email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            readOnly={busy === 'email'}
            value={nextEmail}
            aria-invalid={Boolean(emailError) || undefined}
            aria-describedby={emailError ? 'account-email-error' : undefined}
            onChange={(event) => {
              setNextEmail(event.target.value);
              if (emailError) setEmailError('');
            }}
          />
        </div>
        {emailError ? <p id="account-email-error" className="auth-error" role="alert">{emailError}</p> : null}
        {pendingVisible ? <p className="auth-notice" role="status">Confirmation sent. {pendingEmail}</p> : null}
        <div className="modal-foot">
          <button className="btn primary" type="submit" disabled={actionBusy}>
            {busy === 'email' ? 'Saving…' : 'Save email'}
          </button>
        </div>
      </form>

      <DeleteAccountForm user={user} busy={actionBusy} onBusyChange={setDeleting} />

      <section className="panel account-leave" aria-busy={busy === 'out' || undefined}>
        <div>
          <h4>Sign out</h4>
          <p className="account-note">Your saved study data will remain in your account.</p>
          {signOutError ? <p className="auth-error" role="alert">{signOutError}</p> : null}
        </div>
        <button className="btn warn" type="button" onClick={() => void leave()} disabled={actionBusy}>
          {busy === 'out' ? 'Signing out…' : 'Sign out'}
        </button>
      </section>
    </div>
  );
}
