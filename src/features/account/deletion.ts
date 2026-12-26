import { emailsMatch } from '../../auth/email';
import { getSupabase } from '../../lib/supabase';
import { requestTimeout } from '../../lib/requestTimeout';
import { accountId } from '../../storage/accountIdentity';

export type DeletionJob = { state: 'pending'; requestId: string; remaining: number };
export type DeletionStatus = DeletionJob | { state: 'active' } | { state: 'deleted' };

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isJob(value: unknown): value is DeletionJob {
  return !!value && typeof value === 'object' && 'state' in value && value.state === 'pending'
    && 'remaining' in value && isCount(value.remaining)
    && 'requestId' in value && typeof value.requestId === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.requestId);
}

export async function deletionStatus(owner: string, scope: AbortSignal): Promise<DeletionStatus> {
  const result = await requestTimeout(signal => getSupabase().rpc('account_deletion_status', {
    p_owner: owner,
  }).abortSignal(signal), 10_000, scope);
  if (result.error) throw result.error;
  const status: unknown = result.data;
  if (isJob(status)) return status;
  if (status && typeof status === 'object' && 'state' in status
    && (status.state === 'active' || status.state === 'deleted')) return { state: status.state };
  throw new Error('Invalid account status');
}

export class ConfirmationError extends Error {}

/** Only a fresh, explicit form submission can enqueue work. A lost response
 * must be resolved by checking status, never by replaying the confirmation. */
export async function confirmDeletion(owner: string, email: string, scope: AbortSignal): Promise<DeletionJob> {
  const client = getSupabase();
  const { data, error } = await requestTimeout(client.auth.getSession(), 10_000, scope);
  if (error || !owner || owner !== accountId() || data.session?.user.id !== owner
    || !emailsMatch(email, data.session.user.email)) {
    throw new ConfirmationError('Account changed or unavailable. Check your sign-in and email.');
  }
  const result = await requestTimeout(signal => client.rpc('request_account_deletion', {
    p_owner: owner, p_email: email.trim(),
  }).abortSignal(signal), 15_000, scope);
  if (result.error?.code === 'P0001') {
    throw new ConfirmationError('Account deletion is temporarily unavailable. Try again later.');
  }
  if (result.error?.code === '42501') {
    throw new ConfirmationError('Check your current email and sign in again.');
  }
  if (result.error || !isJob(result.data)) throw new Error('Unconfirmed deletion request');
  return result.data;
}

export async function processDeletion(owner: string, job: DeletionJob, scope: AbortSignal) {
  const { data, error } = await requestTimeout(signal => getSupabase().functions.invoke<{ state: string; remaining?: number }>(
    'process-account-deletion', { body: { owner, requestId: job.requestId }, signal },
  ), 30_000, scope);
  if (error) throw error;
  if (data?.state === 'deleted' && data.remaining === 0) return { state: 'deleted' } as const;
  if (data?.state === 'busy') return { state: 'busy' } as const;
  if (data?.state === 'pending' && isCount(data.remaining)) return { ...job, remaining: data.remaining };
  throw new Error('Invalid deletion progress');
}

export async function signOutLocalSession(owner: string, scope: AbortSignal) {
  const { auth } = getSupabase();
  const { data, error } = await requestTimeout(auth.getSession(), 10_000, scope);
  if (error || data.session?.user.id !== owner || scope.aborted) throw new Error('Account changed');
  // SIGNED_OUT may unmount this gate before the SDK returns its receipt.
  const result = await requestTimeout(auth.signOut({ scope: 'local' }), 15_000);
  if (result.error) throw result.error;
}
