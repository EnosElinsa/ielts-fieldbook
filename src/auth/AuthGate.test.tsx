import { useContext } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { AuthGate } from './AuthGate';
import { SessionOwnerContext } from './sessionOwner';
import { accountSignal } from '../storage/accountIdentity';
import { useAuthUser } from './useAuthUser';
import { ThemeProvider } from '../context/ThemeContext';

const { updateUser, getUser, signUp, signInWithPassword, signOutMock, getSession, resend, resetPasswordForEmail, onAuthStateChange, remoteOwner, resetAccountStore } = vi.hoisted(() => {
  type AuthListener = (event: string, session: unknown) => void;
  return {
    updateUser: vi.fn(),
    getUser: vi.fn(),
    signUp: vi.fn(),
    signInWithPassword: vi.fn(),
    signOutMock: vi.fn(async () => ({ error: null })),
    getSession: vi.fn(async () => ({ data: { session: null as { user: { id: string } } | null }, error: null })),
    resend: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    onAuthStateChange: vi.fn((callback: AuthListener) => {
      void callback;
      return { data: { subscription: { unsubscribe: () => undefined } } };
    }),
    remoteOwner: { current: null as string | null },
    resetAccountStore: vi.fn(),
  };
});

vi.mock('../storage/remote', () => ({
  accountId: () => remoteOwner.current,
  resetAccountStore,
}));

vi.mock('../lib/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    auth: {
      signUp,
      resend,
      resetPasswordForEmail,
      signInWithPassword,
      signOut: signOutMock,
      updateUser, getUser,
      getSession,
      onAuthStateChange,
    },
  }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  signUp.mockReset();
  updateUser.mockReset();
  getUser.mockReset();
  signInWithPassword.mockReset();
  signOutMock.mockReset().mockResolvedValue({ error: null });
  getSession.mockReset();
  getSession.mockResolvedValue({ data: { session: null }, error: null });
  resend.mockReset();
  resetPasswordForEmail.mockReset();
  onAuthStateChange.mockClear();
  remoteOwner.current = null;
  resetAccountStore.mockReset();
  window.history.replaceState(null, '', '/');
});

test.each(['account-b', null])('late user lookup respects the latest auth event for %s', async owner => {
  let finish!: () => void;
  getUser.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ data: { user: { id: 'account-a' } } });
  }));
  const { result } = renderHook(useAuthUser);
  const listener = onAuthStateChange.mock.calls[0][0];
  act(() => listener(owner ? 'SIGNED_IN' : 'SIGNED_OUT', owner ? { user: { id: owner } } : null));
  await act(async () => finish());
  expect(result.current?.id ?? null).toBe(owner);
});

test.each(['save', 'cancel'])('late recovery %s cannot dismiss another account’s form', async action => {
  let finish!: () => void;
  const pending = new Promise<{ error: null }>(resolve => { finish = () => resolve({ error: null }); });
  const request = action === 'save' ? updateUser : signOutMock;
  request.mockReturnValueOnce(pending);
  render(<AuthGate><p>Notebook</p></AuthGate>);
  await screen.findByRole('heading', { name: 'Sign in' });
  const listener = onAuthStateChange.mock.calls[0][0];
  act(() => listener('PASSWORD_RECOVERY', { user: { id: 'account-a' } }));
  getSession.mockResolvedValue({ data: { session: { user: { id: 'account-a' } } }, error: null });
  for (const label of ['New password', 'Confirm password']) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'secret-a' } });
  }
  await userEvent.click(screen.getByRole('button', { name: action === 'save' ? 'Save password' : 'Cancel and sign out' }));
  await waitFor(() => expect(request).toHaveBeenCalled());
  act(() => listener('PASSWORD_RECOVERY', { user: { id: 'account-b' } }));
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'secret-b' } });
  await act(async () => { finish(); await pending; });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save password' })).toBeEnabled());
  expect(screen.getByLabelText('New password')).toHaveValue('secret-b');
});

test('a stalled session check offers a real retry and can reach sign-in', async () => {
  vi.useFakeTimers();
  getSession.mockImplementationOnce(() => new Promise(() => {}));
  render(<AuthGate><p>Study workspace</p></AuthGate>);
  expect(screen.getByRole('status')).toHaveTextContent('Checking your saved session');
  expect(screen.queryByRole('button', { name: 'Retry connection' })).not.toBeInTheDocument();
  await act(async () => { vi.advanceTimersByTime(10_000); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry connection' })); });
  expect(getSession).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Email')).toBeInTheDocument();
});

async function renderGate() {
  render(
    <AuthGate>
      <p>Notebook</p>
    </AuthGate>,
  );
  await screen.findByRole('heading', { name: 'Sign in' });
}

test('signup shows confirmation steps and supports resending the email', async () => {
  signUp.mockResolvedValue({ data: { session: null }, error: null });
  resend.mockResolvedValue({ error: null });
  await renderGate();
  await userEvent.click(screen.getByRole('button', { name: 'Create an account' }));
  await userEvent.type(screen.getByLabelText('Email'), 'learner@example.test');
  await userEvent.type(screen.getByLabelText('Password'), 'secret1');
  await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
  expect(signUp).toHaveBeenCalledWith({
    email: 'learner@example.test',
    password: 'secret1',
    options: { emailRedirectTo: window.location.origin },
  });
  expect(await screen.findByText('Return to IELTS Fieldbook in the tab that opens.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'I confirmed it. Sign in' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Resend confirmation' }));
  expect(resend).toHaveBeenCalledWith({
    type: 'signup',
    email: 'learner@example.test',
    options: { emailRedirectTo: window.location.origin },
  });
  expect(await screen.findByText('Confirmation email sent.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Resend confirmation' })).not.toBeInTheDocument();
});

test('the reset mailbox does not ask for a second sign-in', async () => {
  resetPasswordForEmail.mockResolvedValue({ error: null });
  await renderGate();
  await userEvent.click(screen.getByRole('button', { name: 'Forgot password' }));
  await userEvent.type(screen.getByLabelText('Email'), 'learner@example.test');
  await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
  expect(await screen.findByText('Enter a new password on the page that opens.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'I confirmed it. Sign in' })).not.toBeInTheDocument();
});

test('an expired link with no type uses the sign-in sentence', async () => {
  window.location.hash = '#error_description=Email+link+is+invalid+or+has+expired&error_code=otp_expired';
  await renderGate();
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  expect(screen.getByText('This link no longer works. Request a new email below.')).toBeInTheDocument();
});

test('an expired signup link keeps the sign-in card and the confirmation sentence', async () => {
  window.location.hash =
    '#error_description=Email+link+is+invalid+or+has+expired&error_code=otp_expired&type=signup';
  await renderGate();
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  expect(screen.getByText('This link no longer works. Send another confirmation email.')).toBeInTheDocument();
});

test('an expired recovery link opens the reset form', async () => {
  window.location.hash =
    '#error_description=Email+link+is+invalid+or+has+expired&error_code=otp_expired&type=recovery';
  render(
    <AuthGate>
      <p>Notebook</p>
    </AuthGate>,
  );
  expect(await screen.findByRole('heading', { name: 'Reset password' })).toBeInTheDocument();
  expect(screen.getByText('This link no longer works. Send another reset email.')).toBeInTheDocument();
});

test('the notebook opens when a session exists', async () => {
  await renderGate();
  const listener = onAuthStateChange.mock.calls[0][0];
  listener('SIGNED_IN', { user: { id: 'u' } });
  expect(await screen.findByText('Notebook')).toBeInTheDocument();
  expect(screen.queryByText('Confirm your email')).not.toBeInTheDocument();
});

const connectionError = 'Could not reach the sign-in service. Check your connection and try again. The service may be temporarily unavailable.';

test('a returned connection error leaves sign-in available and preserves the input', async () => {
  signInWithPassword.mockResolvedValue({ data: { session: null }, error: { message: 'Failed to fetch' } });
  await renderGate();
  await userEvent.type(screen.getByLabelText('Email'), 'learner@example.test');
  await userEvent.type(screen.getByLabelText('Password'), 'test-password');
  await userEvent.click(screen.getByRole('button', { name: /^Sign in$/ }));
  expect(await screen.findByText(connectionError)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Sign in$/ })).toBeEnabled();
  expect(screen.getByLabelText('Email')).toHaveValue('learner@example.test');
  expect(screen.getByLabelText('Password')).toHaveValue('test-password');
});

test('a thrown sign-in connection failure releases the busy state', async () => {
  signInWithPassword.mockRejectedValue(new TypeError('Failed to fetch'));
  await renderGate();
  await userEvent.type(screen.getByLabelText('Email'), 'learner@example.test');
  await userEvent.type(screen.getByLabelText('Password'), 'test-password');
  await userEvent.click(screen.getByRole('button', { name: /^Sign in$/ }));
  expect(await screen.findByText(connectionError)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Sign in$/ })).toBeEnabled();
});

test('a failed saved-session check shows a retry and recovers without clearing the session', async () => {
  getSession.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await renderGate();
  expect(await screen.findByText(connectionError)).toBeInTheDocument();
  getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'u' } } }, error: null } as never);
  await userEvent.click(screen.getByRole('button', { name: 'Retry connection' }));
  expect(await screen.findByText('Notebook')).toBeInTheDocument();
});

test('a returned saved-session error offers the same connection retry', async () => {
  getSession.mockResolvedValueOnce({ data: { session: null }, error: { message: 'Failed to fetch' } } as never);
  await renderGate();
  expect(screen.getByText(connectionError)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry connection' })).toBeEnabled();
});

test('system theme follows OS dark preference, switches to light mode, and exposes live auth roles', async () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: true,
    media: '(prefers-color-scheme: dark)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  localStorage.clear();
  signInWithPassword.mockResolvedValueOnce({ data: { session: null }, error: { message: 'Invalid login credentials' } } as never);
  signUp.mockResolvedValueOnce({ data: { session: null }, error: null } as never);
  try {
    render(<ThemeProvider><AuthGate><p>Notebook</p></AuthGate></ThemeProvider>);
    const toggle = await screen.findByRole('button', { name: 'Use light theme' });
    expect(document.documentElement.dataset.theme).toBe('dark');
    await userEvent.setup().click(toggle);
    expect(document.documentElement.dataset.theme).toBe('light');

    await userEvent.type(screen.getByLabelText('Email'), 'user@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrongpw');
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    await userEvent.type(screen.getByLabelText('Password'), 'secret1');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    resend.mockResolvedValueOnce({ error: null });
    await userEvent.click(await screen.findByRole('button', { name: 'Resend confirmation' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Confirmation email sent.');
  } finally {
    vi.unstubAllGlobals();
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  }
});

test('a stalled sign-in request times out and releases the busy button', async () => {
  vi.useFakeTimers();
  signInWithPassword.mockImplementationOnce(() => new Promise(() => {}));
  render(<AuthGate><p>Notebook</p></AuthGate>);
  await act(async () => { await Promise.resolve(); });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'learner@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret1' } });
  fireEvent.click(screen.getByRole('button', { name: /^Sign in$/ }));
  expect(screen.getByRole('button', { name: 'Please wait…' })).toBeDisabled();
  await act(async () => { vi.advanceTimersByTime(15_000); });
  expect(screen.getByRole('alert')).toHaveTextContent(/took too long/i);
  expect(screen.getByRole('button', { name: /^Sign in$/ })).toBeEnabled();
});

test('password toggle exposes aria-pressed and signup links the password requirement hint', async () => {
  await renderGate();
  const toggle = screen.getByRole('button', { name: 'Show password' });
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(toggle);
  expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: 'Create an account' }));
  expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(/At least 6 characters/);
});

test('cross-tab SIGNED_OUT clears previous owner tab session storage and resets matching account store while preserving other accounts', async () => {
  sessionStorage.clear();
  remoteOwner.current = 'account-a';
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-a"', '{"version":1}');
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-b"', '{"version":1}');
  getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'account-a' } } }, error: null } as never);
  render(<AuthGate><p>Notebook</p></AuthGate>);
  expect(await screen.findByText('Notebook')).toBeInTheDocument();
  const listener = onAuthStateChange.mock.calls[0][0];
  await act(async () => {
    listener('SIGNED_OUT', null);
  });
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  await waitFor(() => expect(resetAccountStore).toHaveBeenCalledOnce());
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-a"')).toBeNull();
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-b"')).not.toBeNull();
  sessionStorage.clear();
});

test('cross-tab cleanup does not wipe tab storage or store if the same account signs back in before async cleanup runs', async () => {
  sessionStorage.clear();
  remoteOwner.current = 'account-a';
  sessionStorage.setItem('fieldbook:module-memory:v1:"account-a"', '{"version":1}');
  getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'account-a' } } }, error: null } as never);
  render(<AuthGate><p>Notebook</p></AuthGate>);
  expect(await screen.findByText('Notebook')).toBeInTheDocument();
  const listener = onAuthStateChange.mock.calls[0][0];
  await act(async () => {
    listener('SIGNED_OUT', null);
    listener('SIGNED_IN', { user: { id: 'account-a' } });
    await new Promise(resolve => setTimeout(resolve, 20));
  });
  expect(screen.getByText('Notebook')).toBeInTheDocument();
  expect(resetAccountStore).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('fieldbook:module-memory:v1:"account-a"')).toBe('{"version":1}');
  sessionStorage.clear();
});

test('a slow initial getSession resolution or failure cannot overwrite a newer onAuthStateChange sign-in', async () => {
  let resolveSession!: (value: { data: { session: null }; error: null }) => void;
  getSession.mockImplementationOnce(() => new Promise(resolve => { resolveSession = resolve; }));
  render(<AuthGate><p>Notebook</p></AuthGate>);
  const listener = onAuthStateChange.mock.calls[0][0];
  await act(async () => {
    listener('SIGNED_IN', { user: { id: 'account-a' } });
  });
  expect(await screen.findByText('Notebook')).toBeInTheDocument();
  await act(async () => {
    resolveSession({ data: { session: null }, error: null });
    await Promise.resolve();
  });
  expect(screen.getByText('Notebook')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Sign in' })).not.toBeInTheDocument();
});

test('reads query-string OAuth errors, strips consumed URL params safely, and clears error on input edit', async () => {
  window.history.replaceState(null, '', '/?error_description=Email+link+is+invalid+or+has+expired&error_code=otp_expired&type=signup&keep=1#section');
  await renderGate();
  expect(screen.getByText('This link no longer works. Send another confirmation email.')).toBeInTheDocument();
  expect(window.location.search).toBe('?keep=1');
  expect(window.location.hash).toBe('#section');

  await userEvent.type(screen.getByLabelText('Email'), 'a');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('strips PKCE code query parameters only after session handling finishes', async () => {
  let resolveSession!: (value: { data: { session: { user: { id: string } } | null }; error: null }) => void;
  getSession.mockImplementationOnce(
    (() => new Promise<{ data: { session: { user: { id: string } } | null }; error: null }>(resolve => { resolveSession = resolve; })) as typeof getSession,
  );
  window.history.replaceState(null, '', '/today?code=pkce-secret&view=1');
  render(<AuthGate><p>Notebook</p></AuthGate>);
  expect(window.location.search).toContain('code=pkce-secret');
  await act(async () => {
    resolveSession({ data: { session: { user: { id: 'account-a' } } }, error: null });
    await Promise.resolve();
  });
  expect(await screen.findByText('Notebook')).toBeInTheDocument();
  await waitFor(() => expect(window.location.search).toBe('?view=1'));
});

test('password recovery form clears error on edit and exposes a cancel/sign-out escape hatch', async () => {
  getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'account-a' } } }, error: null } as never);
  render(<AuthGate><p>Notebook</p></AuthGate>);
  await screen.findByText('Notebook');
  const listener = onAuthStateChange.mock.calls[0][0];
  await act(async () => {
    listener('PASSWORD_RECOVERY', { user: { id: 'account-a' } });
  });
  expect(await screen.findByRole('heading', { name: 'New password' })).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('New password'), '123');
  await userEvent.type(screen.getByLabelText('Confirm password'), '123');
  await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Use at least 6 characters.');
  await userEvent.type(screen.getByLabelText('New password'), '4');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();

  getSession.mockResolvedValue({ data: { session: { user: { id: 'account-a' } } }, error: null });
  signOutMock.mockRejectedValueOnce(new Error('Network error'));
  const escapeButton = screen.getByRole('button', { name: /cancel|sign out/i });
  await userEvent.click(escapeButton);
  await waitFor(() => expect(signOutMock).toHaveBeenCalled());
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
});

test('PASSWORD_RECOVERY from signed-out opens New password, while SIGNED_OUT, null session, or account switch resets recovery state', async () => {
  render(<AuthGate><p>Notebook</p></AuthGate>);
  await screen.findByRole('heading', { name: 'Sign in' });
  const listener = onAuthStateChange.mock.calls[0][0];

  // PASSWORD_RECOVERY arriving while signed out (previousOwner === null -> 'account-a') still opens recovery form
  await act(async () => {
    listener('PASSWORD_RECOVERY', { user: { id: 'account-a' } });
  });
  expect(await screen.findByRole('heading', { name: 'New password' })).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('New password'), 'secret-a');
  await userEvent.type(screen.getByLabelText('Confirm password'), 'secret-a');

  // Account switch during recovery clears prior user's password inputs and exits recovery on SIGNED_IN
  await act(async () => {
    listener('PASSWORD_RECOVERY', { user: { id: 'account-b' } });
  });
  expect(screen.getByLabelText('New password')).toHaveValue('');
  expect(screen.getByLabelText('Confirm password')).toHaveValue('');

  await userEvent.type(screen.getByLabelText('New password'), 'secret-b');
  await userEvent.type(screen.getByLabelText('Confirm password'), 'secret-b');

  // SIGNED_OUT resets recovery and clears password inputs
  await act(async () => {
    listener('SIGNED_OUT', null);
  });
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();

  // Subsequent sign-in must enter Notebook rather than remaining trapped in recovery
  await act(async () => {
    listener('SIGNED_IN', { user: { id: 'account-b' } });
  });
  expect(await screen.findByText('Notebook')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'New password' })).not.toBeInTheDocument();

  // Re-entering PASSWORD_RECOVERY shows empty inputs, not stale 'secret-b'
  await act(async () => {
    listener('PASSWORD_RECOVERY', { user: { id: 'account-b' } });
  });
  expect(await screen.findByRole('heading', { name: 'New password' })).toBeInTheDocument();
  expect(screen.getByLabelText('New password')).toHaveValue('');
  expect(screen.getByLabelText('Confirm password')).toHaveValue('');

  // Account switch via SIGNED_IN (previousOwner !== nextOwner) also clears recovery trap
  await act(async () => {
    listener('SIGNED_IN', { user: { id: 'account-c' } });
  });
  expect(await screen.findByText('Notebook')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'New password' })).not.toBeInTheDocument();

  // Null session on TOKEN_REFRESHED / USER_UPDATED also clears recovery
  await act(async () => {
    listener('PASSWORD_RECOVERY', { user: { id: 'account-c' } });
  });
  expect(await screen.findByRole('heading', { name: 'New password' })).toBeInTheDocument();
  await act(async () => {
    listener('TOKEN_REFRESHED', null);
  });
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  await act(async () => {
    listener('SIGNED_IN', { user: { id: 'account-c' } });
  });
  expect(await screen.findByText('Notebook')).toBeInTheDocument();
});

test('provides the current session owner before workspace hydration and on direct switches', async () => {
  function Owner() {
    return <p>{useContext(SessionOwnerContext)}</p>;
  }
  getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'account-a' } } }, error: null });
  render(<AuthGate><Owner /></AuthGate>);
  expect(await screen.findByText('account-a')).toBeInTheDocument();
  act(() => onAuthStateChange.mock.calls[0][0]('SIGNED_IN', { user: { id: 'account-b' } }));
  expect(screen.getByText('account-b')).toBeInTheDocument();
  expect(screen.queryByText('account-a')).not.toBeInTheDocument();
});

test('a batched account round trip cancels old reads immediately and remounts the workspace', async () => {
  getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'account-a' } } }, error: null });
  const initial = accountSignal();
  render(<AuthGate><input aria-label="Workspace draft" /></AuthGate>);
  fireEvent.change(await screen.findByLabelText('Workspace draft'), { target: { value: 'unsaved' } });
  const listener = onAuthStateChange.mock.calls[0][0];
  act(() => {
    listener('INITIAL_SESSION', { user: { id: 'account-a' } });
    expect(initial.aborted).toBe(false);
    listener('SIGNED_IN', { user: { id: 'account-b' } });
    expect(initial.aborted).toBe(true);
    const next = accountSignal();
    listener('SIGNED_IN', { user: { id: 'account-a' } });
    expect(next.aborted).toBe(true);
  });
  expect(screen.getByLabelText('Workspace draft')).toHaveValue('');
  expect(accountSignal().aborted).toBe(false);
});

test.each(['save', 'cancel'])('recovery %s stops if another account is active before dispatch', async action => {
  await renderGate();
  const listener = onAuthStateChange.mock.calls[0][0];
  act(() => listener('PASSWORD_RECOVERY', { user: { id: 'account-a' } }));
  getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'account-b' } } }, error: null });
  for (const label of ['New password', 'Confirm password']) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'secret-a' } });
  }
  await userEvent.click(screen.getByRole('button', { name: action === 'save' ? 'Save password' : 'Cancel and sign out' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Account changed');
  expect(screen.getByRole('button', { name: 'Save password' })).toBeEnabled();
  expect(updateUser).not.toHaveBeenCalled();
  expect(signOutMock).not.toHaveBeenCalled();
});

test('returning to sign-in does not display the previous account’s credentials or reset mode', async () => {
  await renderGate();
  const listener = onAuthStateChange.mock.calls[0][0];
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'old@example.test' } });
  await userEvent.click(screen.getByRole('button', { name: 'Forgot password' }));
  act(() => listener('SIGNED_IN', { user: { id: 'account-a' } }));
  act(() => listener('SIGNED_OUT', null));
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  expect(screen.getByLabelText('Email')).toHaveValue('');
  expect(screen.getByLabelText('Password')).toHaveValue('');
});

test('a recovery switch during session verification prevents dispatching a delayed sign-out', async () => {
  await renderGate();
  const listener = onAuthStateChange.mock.calls[0][0];
  act(() => listener('PASSWORD_RECOVERY', { user: { id: 'account-a' } }));
  let finish!: () => void;
  getSession.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ data: { session: { user: { id: 'account-a' } } }, error: null });
  }));
  await userEvent.click(screen.getByRole('button', { name: 'Cancel and sign out' }));
  await waitFor(() => expect(getSession).toHaveBeenCalledTimes(2));
  act(() => listener('PASSWORD_RECOVERY', { user: { id: 'account-b' } }));
  await act(async () => finish());
  expect(signOutMock).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Save password' })).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
