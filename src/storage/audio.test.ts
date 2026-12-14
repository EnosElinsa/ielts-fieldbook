import { afterEach, expect, test, vi } from 'vitest';
import { beginAccountLoad, resetAccountIdentity, setAccountIdentity } from './accountIdentity';
import { deleteAllUserAudio, putAudio } from './audio';
const mocks = vi.hoisted(() => ({
  session: null as Promise<any> | null,
  upload: vi.fn().mockResolvedValue({ error: null }),
  list: vi.fn().mockResolvedValue({ data: [], error: null }),
  remove: vi.fn().mockResolvedValue({ data: [], error: null }),
}));
vi.mock('../lib/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    auth: { getSession: () => mocks.session },
    storage: { from: () => ({ upload: mocks.upload, list: mocks.list, remove: mocks.remove }) },
  }),
}));
afterEach(() => {
  vi.useRealTimers();
  mocks.upload.mockReset().mockResolvedValue({ error: null });
  mocks.list.mockReset().mockResolvedValue({ data: [], error: null });
  mocks.remove.mockReset().mockResolvedValue({ data: [], error: null });
  resetAccountIdentity();
});
test('raw audio cannot upload under a new owner after delayed auth lookup', async () => {
  resetAccountIdentity(); setAccountIdentity('owner-a'); beginAccountLoad();
  let release!: (result: any) => void; mocks.session = new Promise(resolve => { release = resolve; });
  const upload = putAudio('audio', new Blob(['private recording']), 'owner-a');
  setAccountIdentity('owner-b'); beginAccountLoad();
  release({ data: { session: { user: { id: 'owner-b' } } } });
  await expect(upload).rejects.toThrow('Account changed');
  expect(mocks.upload).not.toHaveBeenCalled();
});
test('stalled audio upload rejects after the timeout instead of locking recording controls', async () => {
  vi.useFakeTimers();
  setAccountIdentity('owner-a'); beginAccountLoad();
  mocks.session = Promise.resolve({ data: { session: { user: { id: 'owner-a' } } } });
  mocks.upload.mockImplementationOnce(() => new Promise(() => {}));
  const upload = putAudio('audio', new Blob(['private recording']), 'owner-a');
  const assertion = expect(upload).rejects.toThrow(/took too long/i);
  await vi.advanceTimersByTimeAsync(30_000);
  await assertion;
});

test('deleteAllUserAudio paginates, recurses into nested folders, and removes every recording path', async () => {
  setAccountIdentity('owner-a');
  mocks.session = Promise.resolve({ data: { session: { user: { id: 'owner-a' } } } });
  const pageOne = Array.from({ length: 100 }, (_, i) => ({ name: `root-${i}.webm`, id: `id-${i}`, metadata: { size: 10 } }));
  mocks.list
    .mockResolvedValueOnce({ data: [...pageOne], error: null })
    .mockResolvedValueOnce({ data: [{ name: 'nested-dir', id: null, metadata: null }, { name: 'root-last.m4a', id: 'id-last', metadata: { size: 12 } }], error: null })
    .mockResolvedValueOnce({ data: [{ name: 'clip.webm', id: 'id-nested', metadata: { size: 20 } }], error: null });

  await deleteAllUserAudio('owner-a');

  expect(mocks.list).toHaveBeenCalledWith('owner-a', expect.objectContaining({ offset: 0 }));
  expect(mocks.list).toHaveBeenCalledWith('owner-a', expect.objectContaining({ offset: 100 }));
  expect(mocks.list).toHaveBeenCalledWith('owner-a/nested-dir', expect.objectContaining({ offset: 0 }));
  const removedPaths = mocks.remove.mock.calls.flatMap(call => call[0]);
  expect(removedPaths).toHaveLength(102);
  expect(removedPaths).toContain('owner-a/root-0.webm');
  expect(removedPaths).toContain('owner-a/root-last.m4a');
  expect(removedPaths).toContain('owner-a/nested-dir/clip.webm');
});

test('deleteAllUserAudio throws on list or remove error and rejects mismatched owners', async () => {
  setAccountIdentity('owner-a');
  mocks.session = Promise.resolve({ data: { session: { user: { id: 'owner-a' } } } });
  mocks.list.mockResolvedValueOnce({ data: null, error: new Error('List failed') });
  await expect(deleteAllUserAudio('owner-a')).rejects.toThrow('List failed');

  mocks.list.mockResolvedValueOnce({ data: [{ name: 'clip.webm', id: 'id-1', metadata: { size: 10 } }], error: null });
  mocks.remove.mockResolvedValueOnce({ data: null, error: new Error('Remove failed') });
  await expect(deleteAllUserAudio('owner-a')).rejects.toThrow('Remove failed');

  setAccountIdentity('owner-b');
  await expect(deleteAllUserAudio('owner-a')).rejects.toThrow('Account changed');
});
