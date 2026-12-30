import '@testing-library/jest-dom/vitest';
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SessionOwnerContext } from '../../auth/sessionOwner';
import { beginAccountLoad, resetAccountIdentity, setAccountIdentity } from '../../storage/accountIdentity';
import { AccountDeletionGate } from './AccountDeletionGate';
import { DeleteAccountForm } from './DeleteAccountForm';

const api = vi.hoisted(() => ({
  status: vi.fn(), confirm: vi.fn(), invoke: vi.fn(), signOut: vi.fn(),
  getSession: vi.fn(), clear: vi.fn(),
}));
vi.mock('../../lib/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: api.getSession, signOut: api.signOut },
    rpc: (name: string, body: unknown) => ({
      abortSignal: (scope: AbortSignal) => {
        if (name === 'account_deletion_status') return api.status(body, scope);
        if (name === 'request_account_deletion') return api.confirm(body, scope);
        throw new Error('Unexpected RPC');
      },
    }),
    functions: { invoke: api.invoke },
  }),
}));
vi.mock('../../storage/accountCleanup', () => ({ clearAccountLocalState: api.clear }));

const alice = { id: 'user-a', email: 'alice@example.test' };
const bob = { id: 'user-b', email: 'bob@example.test' };
const job = { state: 'pending', remaining: 3, requestId: '7abac4b7-dc8c-4a8e-8521-f844cb003029' };
const success = (data: unknown) => ({ data, error: null });
const session = (user = alice) => success({ session: { user } });
const active = success({ state: 'active' });
const pending = success(job);
const deleted = success({ state: 'deleted', remaining: 0 });

function tree(user = alice) {
  return <SessionOwnerContext.Provider value={user.id}>
    <AccountDeletionGate>
      <DeleteAccountForm user={user} busy={false} onBusyChange={() => {}} />
    </AccountDeletionGate>
  </SessionOwnerContext.Provider>;
}

async function confirm() {
  const input = await screen.findByLabelText('Type your email');
  fireEvent.change(input, { target: { value: alice.email } });
  fireEvent.submit(screen.getByRole('form', { name: 'Delete account' }));
}

beforeEach(() => {
  setAccountIdentity(alice.id);
  api.getSession.mockResolvedValue(session());
  api.status.mockResolvedValue(active);
  api.confirm.mockResolvedValue(pending);
  api.invoke.mockResolvedValue(deleted);
  api.signOut.mockResolvedValue({ error: null });
  api.clear.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  resetAccountIdentity();
  vi.useRealTimers();
  vi.resetAllMocks();
  localStorage.clear();
});

test('the form keeps an explicit, accessible email confirmation and rejects double submissions', async () => {
  render(tree());
  const form = await screen.findByRole('form', { name: 'Delete account' });
  const submit = screen.getByRole('button', { name: 'Delete account' });
  const input = screen.getByLabelText('Type your email');
  expect(screen.getByRole('heading', { level: 4 })).toHaveTextContent('Delete account');
  expect(input).toHaveAttribute('autocomplete', 'off');
  expect(submit).toBeDisabled();
  fireEvent.change(input, { target: { value: bob.email } });
  expect(input).toHaveAccessibleDescription('Type the email shown above.');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.submit(form);
  expect(api.confirm).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: alice.email.toUpperCase() } });
  expect(submit).toBeEnabled();
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(api.signOut).toHaveBeenCalledWith({ scope: 'local' }));
  expect(api.confirm).toHaveBeenCalledOnce();
  expect(api.confirm.mock.calls[0][0]).toEqual({ p_owner: alice.id, p_email: alice.email.toUpperCase() });
  expect(api.clear).toHaveBeenCalledWith(alice.id);
});

test.each([bob, { ...alice, email: 'changed@example.test' }])('stale form cannot register a new job for %o', async user => {
  api.getSession.mockResolvedValueOnce(session(user));
  render(tree());
  await confirm();
  expect(await screen.findByRole('alert')).toHaveTextContent('Account changed');
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.clear).not.toHaveBeenCalled();
  expect(api.invoke).not.toHaveBeenCalled();
});

test('the initial check fails closed, retries without confirmation, and never clears drafts on invalid data', async () => {
  api.status.mockResolvedValueOnce(success({ ...job, requestId: '' }));
  render(tree());
  await screen.findByRole('alert');
  expect(screen.queryByRole('form')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('form')).toBeVisible();
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.clear).not.toHaveBeenCalled();
});

test('the worker must be ready before the local recovery copy is cleared', async () => {
  api.confirm.mockResolvedValueOnce({ data: null, error: { code: 'P0001' } });
  render(tree());
  await confirm();
  expect(await screen.findByRole('alert')).toHaveTextContent('temporarily unavailable');
  expect(api.clear).not.toHaveBeenCalled();
  expect(api.invoke).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Delete account' })).toBeEnabled();
});

test('registration with an unknown outcome is reconciled by status, with no second request', async () => {
  api.confirm.mockRejectedValueOnce(new Error('lost response'));
  api.status.mockResolvedValueOnce(active).mockResolvedValueOnce(pending);
  api.invoke.mockResolvedValueOnce(success({ state: 'pending', remaining: 1 }));
  render(tree());
  await confirm();
  await waitFor(() => expect(api.signOut).toHaveBeenCalledOnce());
  expect(api.confirm).toHaveBeenCalledOnce();
  expect(api.invoke).toHaveBeenCalledTimes(2);
  expect(api.clear).toHaveBeenCalledOnce();
  for (const [name, options] of api.invoke.mock.calls) {
    expect(name).toBe('process-account-deletion');
    expect(options.body).toEqual({ owner: alice.id, requestId: job.requestId });
  }
});

test('a worker lease in another tab is checked without claiming it again after finalization', async () => {
  vi.useFakeTimers();
  api.status.mockResolvedValueOnce(pending).mockResolvedValueOnce(deleted);
  api.invoke.mockResolvedValueOnce(success({ state: 'busy' }));
  render(tree());
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByRole('status')).toHaveTextContent('Recordings left to remove: 3');
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(api.signOut).toHaveBeenCalledOnce();
  expect(api.invoke).toHaveBeenCalledOnce();
  expect(api.confirm).not.toHaveBeenCalled();
});

test('an interrupted final response verifies deletion before signing out and never signs out another owner', async () => {
  api.status.mockResolvedValueOnce(pending).mockResolvedValueOnce(deleted);
  api.invoke.mockRejectedValueOnce(new Error('interrupted'));
  api.getSession.mockResolvedValueOnce(session(bob));
  render(tree());
  expect(await screen.findByRole('alert')).toHaveTextContent('signing out');
  expect(api.clear).toHaveBeenCalledWith(alice.id);
  expect(api.signOut).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(api.signOut).toHaveBeenCalledOnce());
  expect(api.invoke).toHaveBeenCalledOnce();
});

test('a switch aborts the outstanding job check and ignores its late result', async () => {
  let finish!: (value: unknown) => void;
  api.status.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const page = render(tree());
  const signal = api.status.mock.calls[0][1];
  setAccountIdentity(bob.id);
  page.rerender(tree(bob));
  expect(signal.aborted).toBe(true);
  await act(async () => finish(pending));
  expect(await screen.findByRole('form')).toBeVisible();
  expect(api.invoke).not.toHaveBeenCalled();
  expect(api.clear).not.toHaveBeenCalled();
});

test('a workspace reload during confirmation cancels the transport and does not invent success', async () => {
  api.confirm.mockImplementationOnce(() => new Promise(() => {}));
  render(tree());
  await confirm();
  await waitFor(() => expect(api.confirm).toHaveBeenCalledOnce());
  const signal = api.confirm.mock.calls[0][1];
  act(() => { beginAccountLoad(); });
  expect(signal.aborted).toBe(true);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm');
  expect(api.clear).not.toHaveBeenCalled();
  expect(api.invoke).not.toHaveBeenCalled();
});

test('the first active workspace effect can already receive a cross-tab status hint', async () => {
  function Workspace() {
    useEffect(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'fieldbook:check-deletion:' + alice.id, newValue: 'check',
      }));
    }, []);
    return <p>Workspace ready</p>;
  }
  await act(async () => {
    render(<SessionOwnerContext.Provider value={alice.id}>
      <AccountDeletionGate><Workspace /></AccountDeletionGate>
    </SessionOwnerContext.Provider>);
  });
  expect(screen.getByText('Workspace ready')).toBeVisible();
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.clear).not.toHaveBeenCalled();
});

test('a cross-tab notification is only a hint and never authorizes a deletion', async () => {
  render(tree());
  await screen.findByRole('form');
  const key = 'fieldbook:check-deletion:' + alice.id;
  await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'check' })); });
  await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key, newValue: null })); });
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.clear).not.toHaveBeenCalled();
  api.status.mockResolvedValueOnce(pending);
  await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key, newValue: job.requestId })); });
  await waitFor(() => expect(api.clear).toHaveBeenCalledWith(alice.id));
  expect(api.confirm).not.toHaveBeenCalled();
});

test('a lost confirmation and failed status check block editing until a read succeeds', async () => {
  api.confirm.mockRejectedValueOnce(new Error('lost response'));
  api.status.mockResolvedValueOnce(active).mockRejectedValueOnce(new Error('offline'));
  render(tree());
  await confirm();
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not check');
  expect(screen.queryByRole('form')).toBeNull();
  expect(api.clear).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('form')).toBeVisible();
  expect(api.confirm).toHaveBeenCalledOnce();
  expect(api.invoke).not.toHaveBeenCalled();
});

test('paused foreground follows background progress without reissuing a worker command', async () => {
  vi.useFakeTimers();
  api.status.mockResolvedValueOnce(pending).mockResolvedValueOnce(pending)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(success({ ...job, remaining: 1 })).mockResolvedValueOnce(deleted);
  api.invoke.mockRejectedValueOnce(new Error('offline'));
  render(tree());
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByRole('alert')).toHaveTextContent('server will retry');
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(screen.getByRole('status')).toHaveTextContent('Recordings left to remove: 1');
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(api.signOut).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(api.status).toHaveBeenCalledTimes(5);
  expect(api.invoke).toHaveBeenCalledOnce();
  expect(api.clear).toHaveBeenCalledOnce();
  expect(api.confirm).not.toHaveBeenCalled();
});

test('a manual sign-out cancels foreground progress and does not double-sign out', async () => {
  api.status.mockResolvedValueOnce(pending);
  let finish!: (value: unknown) => void;
  api.invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(tree());
  await waitFor(() => expect(api.invoke).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await waitFor(() => expect(api.signOut).toHaveBeenCalledOnce());
  expect(api.invoke.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => finish(deleted));
  expect(api.signOut).toHaveBeenCalledOnce();
  expect(api.clear).toHaveBeenCalledOnce();
});

test('explicit sign-out during a failed check clears only the owner after success', async () => {
  api.status.mockRejectedValueOnce(new Error('offline'));
  api.signOut.mockResolvedValueOnce({ error: new Error('offline') });
  render(tree());
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
  await screen.findByText(/Could not sign out/);
  expect(api.clear).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await waitFor(() => expect(api.clear).toHaveBeenCalledWith(alice.id));
  expect(api.clear).toHaveBeenCalledOnce();
});
