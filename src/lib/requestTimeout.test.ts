import { afterEach, expect, test, vi } from 'vitest';
import { requestTimeout } from './requestTimeout';
afterEach(() => vi.useRealTimers());
test('rejects a stalled read and ignores its late success', async () => {
  vi.useFakeTimers();
  let finish!: (value: string) => void;
  const result = requestTimeout(new Promise<string>(resolve => { finish = resolve; }), 100);
  const failed = expect(result).rejects.toThrow('Loading took too long');
  await vi.advanceTimersByTimeAsync(100); await failed;
  finish('late');
  expect(await requestTimeout(Promise.resolve('retry'))).toBe('retry');
});
test('clears the timer on success or rejection', async () => {
  vi.useFakeTimers();
  expect(await requestTimeout(Promise.resolve('ready'))).toBe('ready');
  await expect(requestTimeout(Promise.reject(new Error('offline')))).rejects.toThrow('offline');
  expect(vi.getTimerCount()).toBe(0);
});

test('the deadline aborts the transport even if the request ignores cancellation', async () => {
  vi.useFakeTimers();
  let signal!: AbortSignal;
  const read = requestTimeout(current => {
    signal = current;
    return new Promise<never>(() => {});
  }, 150);
  const rejected = expect(read).rejects.toThrow('Loading took too long');
  await vi.advanceTimersByTimeAsync(150);
  await rejected;
  expect(signal.aborted).toBe(true);
  expect(signal.reason.name).toBe('AbortError');
  expect(vi.getTimerCount()).toBe(0);
});

test('upstream abort wins over a late completion and skips already cancelled work', async () => {
  vi.useFakeTimers();
  const upstream = new AbortController();
  let finish!: () => void;
  const start = vi.fn((signal: AbortSignal) => new Promise<void>(resolve => {
    finish = resolve;
    signal.addEventListener('abort', () => resolve());
  }));
  const request = requestTimeout(start, 500, upstream.signal);
  const reason = new Error('Account load superseded');
  upstream.abort(reason);
  finish();
  await expect(request).rejects.toBe(reason);
  await expect(requestTimeout(start, 500, upstream.signal)).rejects.toBe(reason);
  expect(start).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test('synchronous setup errors release the deadline and completed work stays resolved', async () => {
  vi.useFakeTimers();
  const upstream = new AbortController();
  await expect(requestTimeout(() => { throw new Error('setup'); }, 100, upstream.signal)).rejects.toThrow('setup');
  await expect(requestTimeout(() => Promise.resolve('ok'), 100, upstream.signal)).resolves.toBe('ok');
  expect(vi.getTimerCount()).toBe(0);
});
