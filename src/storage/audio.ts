import { getSupabase, supabaseConfigured } from '../lib/supabase';
import { requestTimeout } from '../lib/requestTimeout';
import { accountGeneration, accountId } from './accountIdentity';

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
  const generation = accountGeneration();
  const supabase = getSupabase();
  const path = await objectPath(audioId, expectedOwner);
  const { data, error } = await requestTimeout(supabase.storage.from(BUCKET).download(path), 30_000);
  if (expectedOwner !== undefined && (expectedOwner !== accountId() || generation !== accountGeneration())) {
    throw new Error('Account changed while accessing recording');
  }
  if (error || !data) return null;
  return data;
}

export async function deleteAudio(audioId: string, expectedOwner?: string | null): Promise<void> {
  if (!audioId || !supabaseConfigured()) return;
  const generation = accountGeneration();
  const supabase = getSupabase();
  const path = await objectPath(audioId, expectedOwner);
  const { error } = await requestTimeout(supabase.storage.from(BUCKET).remove([path]), 15_000);
  if (expectedOwner !== undefined && (expectedOwner !== accountId() || generation !== accountGeneration())) {
    throw new Error('Account changed while deleting recording');
  }
  if (error) throw error;
}

export async function hasAudio(audioId: string, expectedOwner?: string | null): Promise<boolean> {
  const blob = await getAudio(audioId, expectedOwner);
  return Boolean(blob && blob.size);
}

const LIST_PAGE_SIZE = 100;

export async function deleteAllUserAudio(expectedOwner?: string | null): Promise<void> {
  if (!supabaseConfigured()) return;
  const generation = accountGeneration();
  if (expectedOwner !== undefined && expectedOwner !== accountId()) {
    throw new Error('Account changed while deleting recordings');
  }
  const supabase = getSupabase();
  const { data: sessionData, error: sessionError } = await requestTimeout(supabase.auth.getSession(), 15_000);
  if (sessionError) throw sessionError;
  const userId = sessionData.session?.user?.id || null;
  if (expectedOwner !== undefined && (userId !== expectedOwner || accountId() !== expectedOwner || generation !== accountGeneration())) {
    throw new Error('Account changed while deleting recordings');
  }
  if (!userId) throw new Error('Sign in to delete recordings');

  const prefixes = [userId];
  const filePaths: string[] = [];

  while (prefixes.length) {
    const prefix = prefixes.shift()!;
    for (let offset = 0; ; offset += LIST_PAGE_SIZE) {
      if (expectedOwner !== undefined && (accountId() !== expectedOwner || generation !== accountGeneration())) {
        throw new Error('Account changed while deleting recordings');
      }
      const { data, error } = await requestTimeout(
        supabase.storage.from(BUCKET).list(prefix, { limit: LIST_PAGE_SIZE, offset }),
        15_000,
      );
      if (error) throw error;
      const items = data || [];
      for (const item of items) {
        if (!item?.name || item.name === '.' || item.name === '..') continue;
        const path = `${prefix}/${item.name}`;
        if (item.id == null || !item.metadata) {
          prefixes.push(path);
        } else {
          filePaths.push(path);
        }
      }
      if (items.length < LIST_PAGE_SIZE) break;
    }
  }

  for (let i = 0; i < filePaths.length; i += LIST_PAGE_SIZE) {
    if (expectedOwner !== undefined && (accountId() !== expectedOwner || generation !== accountGeneration())) {
      throw new Error('Account changed while deleting recordings');
    }
    const batch = filePaths.slice(i, i + LIST_PAGE_SIZE);
    const { error } = await requestTimeout(supabase.storage.from(BUCKET).remove(batch), 30_000);
    if (error) throw error;
  }
}
