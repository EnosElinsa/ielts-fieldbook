import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AccountPage } from './AccountPage';
import { beginAccountLoad, resetAccountIdentity, setAccountIdentity } from '../../storage/accountIdentity';

const { state, resend, updateUser, getSession, signOut } = vi.hoisted(() => ({
  state: {
    user: {
      id: 'user-1',
      email: 'learner@example.test',
      created_at: '2026-09-25T12:00:00',
      last_sign_in_at: '2026-09-26T12:00:00',
      email_confirmed_at: '2026-09-25T12:05:00',
      user_metadata: { display_name: 'English learner' },
    } as {
      id: string;
      email: string;
      created_at: string;
      last_sign_in_at: string;
      email_confirmed_at: string | null;
      user_metadata: { display_name: string };
    },
  },
  resend: vi.fn(),
  updateUser: vi.fn(),
  getSession: vi.fn(async () => ({ data: { session: { user: { id: 'user-1' } } } })),
  signOut: vi.fn(),
}));

vi.mock('../../auth/AuthGate', () => ({
  signOut,
}));

vi.mock('./DeleteAccountForm', () => ({
  DeleteAccountForm: ({ busy, onBusyChange }: { busy: boolean; onBusyChange: (busy: boolean) => void }) => (
    <button type="button" disabled={busy} onClick={() => onBusyChange(true)}>Start deletion</button>
  ),
}));

vi.mock('../../auth/useAuthUser', () => ({
  useAuthUser: () => state.user,
}));

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => ({ auth: { resend, updateUser, getSession } }),
  supabaseConfigured: () => true,
}));

beforeEach(() => {
  setAccountIdentity('user-1');
  getSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
});

afterEach(() => {
  cleanup();
  resetAccountIdentity();
  resend.mockReset();
  updateUser.mockReset();
  getSession.mockReset();
  signOut.mockReset();
  state.user.id = 'user-1';
  state.user.email_confirmed_at = '2026-09-25T12:05:00';
});

function Page() {
  const location = useLocation();
  return <><AccountPage /><output aria-label="Location">{location.pathname}</output></>;
}

function page() {
  return <MemoryRouter initialEntries={['/settings/account']}><Page /></MemoryRouter>;
}

function renderPage() {
  return render(page());
}

describe('AccountPage identity', () => {
  test('shows English dates, initials, and a confirmed email', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'English learner' })).toBeInTheDocument();
    expect(screen.getByText('EN')).toBeInTheDocument();
    expect(screen.getByText('25 Sept 2026')).toBeInTheDocument();
    expect(screen.getByText('26 Sept 2026')).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resend' })).not.toBeInTheDocument();
  });

  test('offers resend until the confirmation email is sent', async () => {
    state.user.email_confirmed_at = null;
    resend.mockResolvedValue({ error: null });
    renderPage();
    expect(screen.getByText('Not confirmed')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Resend' }));
    expect(resend).toHaveBeenCalledWith({
      type: 'signup',
      email: 'learner@example.test',
      options: { emailRedirectTo: window.location.origin },
    });
    expect(await screen.findByText(/Confirmation sent\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resend' })).not.toBeInTheDocument();
    expect(screen.getByText('Not confirmed')).toBeInTheDocument();
  });

  test('shows the shared rate-limit sentence when resend fails', async () => {
    state.user.email_confirmed_at = null;
    resend.mockResolvedValue({ error: { message: 'email rate limit exceeded' } });
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Resend' }));
    expect(await screen.findByText('Too many attempts. Wait a minute, then try again.')).toBeInTheDocument();
  });

  test('saves a new email with redirect options', async () => {
    updateUser.mockResolvedValue({ error: null, data: { user: state.user } });
    renderPage();
    await userEvent.type(screen.getByLabelText('New email'), 'next@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save email' }));
    expect(updateUser).toHaveBeenCalledWith(
      { email: 'next@example.com' },
      { emailRedirectTo: window.location.origin },
    );
  });

  test('renders sign-out errors only inside the leave panel and uses non-control metric labels', async () => {
    signOut.mockRejectedValueOnce(new Error('Network down'));
    const { container } = renderPage();
    expect(container.querySelectorAll('.metrics label')).toHaveLength(0);
    expect(container.querySelectorAll('.metrics .metric-label').length).toBeGreaterThanOrEqual(3);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    const leavePanel = container.querySelector('.account-leave') as HTMLElement;
    const alert = await screen.findByRole('alert');
    expect(leavePanel).toContainElement(alert);
    expect(alert).toHaveTextContent('Could not sign out. Try again.');
  });

  test('thrown network errors release busy controls and report alerts across account actions', async () => {
    state.user.email_confirmed_at = null;
    updateUser.mockRejectedValue(new TypeError('Failed to fetch'));
    resend.mockRejectedValue(new TypeError('Failed to fetch'));
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByRole('button', { name: 'Save name' })).toBeEnabled();

    await userEvent.type(screen.getByLabelText('New password'), 'secret1');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'secret1');
    await userEvent.click(screen.getByRole('button', { name: 'Update password' }));
    expect(screen.getByRole('button', { name: 'Update password' })).toBeEnabled();

    await userEvent.click(screen.getByRole('button', { name: 'Resend' }));
    expect(screen.getByRole('button', { name: 'Resend' })).toBeEnabled();

    await userEvent.type(screen.getByLabelText('New email'), 'other@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save email' }));
    expect(screen.getByRole('button', { name: 'Save email' })).toBeEnabled();

    expect(screen.getAllByRole('alert')).toHaveLength(4);
  });

  test('maps name and password update errors through authError and clears nextEmail on success', async () => {
    updateUser
      .mockResolvedValueOnce({ error: { message: 'email rate limit exceeded' }, data: null })
      .mockResolvedValueOnce({ error: { message: 'Password should be at least 6 characters' }, data: null })
      .mockResolvedValueOnce({ error: null, data: { user: state.user } });
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Too many attempts. Wait a minute, then try again.')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('New password'), 'secret1');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'secret1');
    await userEvent.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('Use at least 6 characters.')).toBeInTheDocument();

    const emailInput = screen.getByLabelText('New email');
    await userEvent.type(emailInput, 'updated@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save email' }));
    expect(await screen.findByText('Confirmation sent. updated@example.com')).toBeInTheDocument();
    expect(emailInput).toHaveValue('');
  });

  test('ignores concurrent account actions while another mutation is in flight', async () => {
    let resolveName!: (value: { error: null }) => void;
    updateUser.mockImplementationOnce(() => new Promise(resolve => { resolveName = resolve; }));
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('form', { name: 'Name' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Start deletion' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Update password' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save email' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOut).not.toHaveBeenCalled();
    resolveName({ error: null });
    expect(await screen.findByText('Name saved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save name' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });

  test('blocks other operations during deletion even if a form is submitted directly', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Start deletion' }));
    for (const name of ['Save name', 'Update password', 'Save email', 'Sign out']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    fireEvent.submit(screen.getByRole('form', { name: 'Name' }));
    expect(updateUser).not.toHaveBeenCalled();
  });

  test('does not submit a name change after the server session changes during verification', async () => {
    getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'user-2' } } } });
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Account changed');
    expect(updateUser).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save name' })).toBeEnabled();
  });

  test('unmounting during session verification prevents dispatching a pending action', async () => {
    let finish!: () => void;
    getSession.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ data: { session: { user: { id: 'user-1' } } } });
    }));
    const view = renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(getSession).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => finish());
    expect(updateUser).not.toHaveBeenCalled();
  });

  test.each(['reload', 'switch'])('a late password response cannot change the form after %s', async change => {
    let finish!: () => void;
    updateUser.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ error: null });
    }));
    const view = renderPage();
    await userEvent.type(screen.getByLabelText('New password'), 'secret1');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'secret1');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update password' }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledOnce());
    if (change === 'switch') {
      state.user.id = 'user-2';
      act(() => setAccountIdentity('user-2'));
      view.rerender(page());
    } else {
      act(() => { beginAccountLoad(); });
    }
    expect(screen.getByLabelText('New password')).toHaveValue('');
    expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Update password' })).toBeEnabled();
    await userEvent.type(screen.getByLabelText('New password'), 'secret2');
    await act(async () => finish());
    expect(screen.getByLabelText('New password')).toHaveValue('secret2');
    expect(screen.queryByText('Password updated.')).not.toBeInTheDocument();
  });

  test('a stale email action cannot release the new account’s busy controls or publish its status', async () => {
    let resolvePrevious!: () => void;
    let resolveCurrent!: () => void;
    updateUser.mockImplementationOnce(() => new Promise(resolve => {
      resolvePrevious = () => resolve({ error: null });
    })).mockImplementationOnce(() => new Promise(resolve => {
      resolveCurrent = () => resolve({ error: null });
    }));
    const view = renderPage();
    await userEvent.type(screen.getByLabelText('New email'), 'previous@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Save email' }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledOnce());
    state.user.id = 'user-2';
    getSession.mockResolvedValue({ data: { session: { user: { id: 'user-2' } } } });
    act(() => setAccountIdentity('user-2'));
    view.rerender(page());
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledTimes(2));
    await act(async () => resolvePrevious());
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.queryByText(/previous@example.test/)).not.toBeInTheDocument();
    await act(async () => resolveCurrent());
    expect(screen.getByText('Name saved.')).toBeInTheDocument();
  });

  test('a late sign-out response never redirects the next owner', async () => {
    let finish!: () => void;
    signOut.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const view = renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(signOut).toHaveBeenCalledWith('user-1', expect.any(Function)));
    state.user.id = 'user-2';
    act(() => setAccountIdentity('user-2'));
    view.rerender(page());
    await act(async () => finish());
    expect(screen.getByLabelText('Location')).toHaveTextContent('/settings/account');
  });

  test('exposes accessible form labels, level-4 headings and password visibility toggle', async () => {
    const { container } = renderPage();
    expect(container.querySelectorAll('h2, h3')).toHaveLength(0);
    expect(screen.getByRole('heading', { level: 4, name: 'English learner' })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Name' })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Password' })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Email address' })).toBeInTheDocument();
    expect(container.querySelector('section.account-leave')).not.toBeNull();
    expect(screen.queryByRole('region', { name: 'Sign out' })).not.toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'password');
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'text');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('links validation errors via aria-invalid and aria-describedby and clears them on input', async () => {
    renderPage();
    const nameInput = screen.getByLabelText('Display name');
    await userEvent.clear(nameInput);
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    expect(nameInput).toHaveAccessibleDescription('Enter a name.');
    await userEvent.type(nameInput, 'Alex');
    expect(nameInput).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText('Enter a name.')).not.toBeInTheDocument();

    const passwordInput = screen.getByLabelText('New password');
    const confirmInput = screen.getByLabelText('Confirm password');
    await userEvent.type(passwordInput, 'secret1');
    await userEvent.type(confirmInput, 'secret2');
    await userEvent.click(screen.getByRole('button', { name: 'Update password' }));
    expect(passwordInput).toHaveAttribute('aria-invalid', 'true');
    expect(confirmInput).toHaveAttribute('aria-invalid', 'true');
    expect(confirmInput).toHaveAccessibleDescription('The two passwords do not match.');
    await userEvent.type(confirmInput, 'x');
    expect(passwordInput).not.toHaveAttribute('aria-invalid');
    expect(confirmInput).not.toHaveAttribute('aria-invalid');
  });
});
