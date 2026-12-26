import { getSupabase, supabaseConfigured } from '../lib/supabase';
import { requestTimeout } from '../lib/requestTimeout';
import { accountGeneration, accountId, accountSignal } from './accountIdentity';

const BUCKET = 'recordings';

async function objectPath(audioId: string, expectedOwner?: string | null) {
  const generation = accountGeneration();
  const supabase = getSupabase();
  const { data } = await requestTimeout(supabase.auth.getSession(), 15_000);
  const userId = data.session?.user?.id;
  if (expectedOwner !== undefined && (userId !== expectedOwner || accountId() !== expectedOwner || generation !== accountGeneration())) throw new Error('Account changed while accessing recording');
  if (!userId) throw new Error('Sign in to store a recording');
  return `${userId}/${audioId}`;
}

export async function putAudio(audioId: string, blob: Blob, expectedOwner?: string | null): Promise<void> {
  if (!audioId || !blob || !supabaseConfigured()) throw new Error('Recording storage is unavailable');
  const supabase = getSupabase();
  const generation = accountGeneration();
  const path = await objectPath(audioId, expectedOwner);
  const { error } = await requestTimeout(
    supabase.storage.from(BUCKET).upload(path, blob, {
      upsert: true,
      contentType: blob.type || 'audio/webm',
    }),
    30_000,
  );
  if (error) throw error;
  if (expectedOwner !== undefined && (expectedOwner !== accountId() || generation !== accountGeneration())) throw new Error('Account changed while uploading recording');
}

export async function getAudio(audioId: string, expectedOwner?: string | null): Promise<Blob | null> {
  if (!audioId || !supabaseConfigured()) return null;
  const scope = accountSignal();
  const generation = accountGeneration();
  const supabase = getSupabase();
  const path = await objectPath(audioId, expectedOwner);
  const { data, error } = await requestTimeout(
    signal => supabase.storage.from(BUCKET).download(path, {}, { signal }),
    30_000, scope,
  ).catch(cause => {
    if (scope.aborted) throw new Error('Account changed while accessing recording');
    throw cause;
  });
  if (expectedOwner !== undefined && (expectedOwner !== accountId() || generation !== accountGeneration())) {
    throw new Error('Account changed while accessing recording');
  }
  if (error || !data) return null;
  return data;
}

export async function hasAudio(audioId: string, expectedOwner?: string | null): Promise<boolean> {
  const blob = await getAudio(audioId, expectedOwner);
  return Boolean(blob && blob.size);
}
