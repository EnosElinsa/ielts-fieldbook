import { afterEach, expect, test, vi } from 'vitest';
import { beginAccountLoad, resetAccountIdentity, setAccountIdentity } from './accountIdentity';
import { getAudio, hasAudio, putAudio } from './audio';
const mocks = vi.hoisted(() => ({
  session: null as Promise<{ data: { session: { user: { id: string } } } }> | null,
  upload: vi.fn().mockResolvedValue({ error: null }),
  download: vi.fn().mockResolvedValue({ data: new Blob(['ok']), error: null }),
}));
vi.mock('../lib/supabase', () => ({
  supabaseConfigured: () => true,
  getSupabase: () => ({
    auth: { getSession: () => mocks.session },
    storage: { from: () => ({ upload: mocks.upload, download: mocks.download }) },
  }),
}));
afterEach(() => {
  vi.useRealTimers();
  mocks.upload.mockReset().mockResolvedValue({ error: null });
  mocks.download.mockReset().mockResolvedValue({ data: new Blob(['ok']), error: null });
  resetAccountIdentity();
});
test('raw audio cannot upload under a new owner after delayed auth lookup', async () => {
  resetAccountIdentity(); setAccountIdentity('owner-a'); beginAccountLoad();
  let release!: (result: { data: { session: { user: { id: string } } } }) => void; mocks.session = new Promise(resolve => { release = resolve; });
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

test('getAudio and hasAudio reject on expectedOwner mismatch or mid-flight account switch', async () => {
  setAccountIdentity('owner-a');
  beginAccountLoad();
  mocks.session = Promise.resolve({ data: { session: { user: { id: 'owner-a' } } } });

  await expect(getAudio('clip-1', 'owner-b')).rejects.toThrow('Account changed');
  await expect(hasAudio('clip-1', 'owner-b')).rejects.toThrow('Account changed');
  expect(mocks.download).not.toHaveBeenCalled();

  let releaseDownload!: (result: { data: Blob | null; error: Error | null }) => void;
  mocks.download.mockImplementationOnce(() => new Promise(resolve => { releaseDownload = resolve; }));
  const pendingRead = getAudio('clip-1', 'owner-a');
  await vi.waitFor(() => expect(mocks.download).toHaveBeenCalledTimes(1));
  const signal = mocks.download.mock.calls[0][2].signal as AbortSignal;
  expect(signal.aborted).toBe(false);
  setAccountIdentity('owner-b');
  expect(signal.aborted).toBe(true);
  beginAccountLoad();
  releaseDownload({ data: new Blob(['private']), error: null });
  await expect(pendingRead).rejects.toThrow('Account changed');
});
