import { createContext } from 'react';
import { requestTimeout } from '../lib/requestTimeout';
import { getSupabase } from '../lib/supabase';

/** AuthGate knows the signed-in account before the workspace has loaded. */
export const SessionOwnerContext = createContext<string | null>(null);

export async function signedBackIn(owner: string | null) {
  const latest = await requestTimeout(getSupabase().auth.getSession(), 10_000);
  return Boolean(latest.error || latest.data.session?.user.id === owner);
}
