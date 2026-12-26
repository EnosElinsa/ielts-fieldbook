import { useContext, useRef, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import { emailsMatch } from '../../auth/email';
import { RequestDeletionContext } from './AccountDeletionGate';
import { ConfirmationError } from './deletion';

export function DeleteAccountForm({ user, busy, onBusyChange }: {
  user: Pick<User, 'id' | 'email'> | null;
  busy: boolean;
  onBusyChange: (value: boolean) => void;
}) {
  const request = useContext(RequestDeletionContext);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const submitted = useRef(false);
  const matches = emailsMatch(email, user?.email);
  const showHint = Boolean(email.trim()) && !matches;

  async function remove(event: FormEvent) {
    event.preventDefault();
    if (!request || busy || submitted.current || !matches || !user) return;
    submitted.current = true;
    onBusyChange(true);
    setSending(true);
    setError('');
    try {
      await request(user.id, email);
    } catch (cause) {
      setError(cause instanceof ConfirmationError ? cause.message : 'Could not confirm deletion. Please try again.');
    } finally {
      submitted.current = false;
      onBusyChange(false);
      setSending(false);
    }
  }

  return (
    <form className="panel account-danger" aria-labelledby="account-delete-heading" aria-busy={sending || undefined} onSubmit={remove}>
      <h4 id="account-delete-heading">Delete account</h4>
      <p className="account-note" id="account-delete-warning">
        This permanently deletes your recordings, study data and account. Once confirmed, deletion continues even if you close this page. You cannot undo it.
      </p>
      <div className="field">
        <label htmlFor="account-delete-email">Type your email</label>
        <input
          id="account-delete-email"
          type="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          readOnly={sending}
          aria-invalid={showHint || undefined}
          aria-describedby={showHint ? 'account-delete-hint' : undefined}
          value={email}
          onChange={event => { setEmail(event.target.value); setError(''); }}
        />
      </div>
      {showHint && <p id="account-delete-hint" className="account-delete-hint">Type the email shown above.</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <div className="modal-foot">
        <button className="btn warn" type="submit" aria-describedby="account-delete-warning"
          disabled={!request || !matches || busy || sending}>
          {sending ? 'Confirming…' : 'Delete account'}
        </button>
      </div>
    </form>
  );
}
