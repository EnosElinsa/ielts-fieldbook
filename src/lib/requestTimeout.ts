/**
 * Use a factory for cancellable transports. Existing promises (e.g. auth SDK
 * calls) can only stop waiting. A timeout never implies a remote rollback.
 */
export function requestTimeout<T>(
  request: Promise<T> | ((signal: AbortSignal) => PromiseLike<T>),
  milliseconds = 10_000,
  upstream?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (upstream?.aborted) {
      if (typeof request !== 'function') void request.catch(() => {});
      reject(upstream.reason);
      return;
    }
    const controller = typeof request === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => cancel(new DOMException(
      'Loading took too long. Check your connection and retry.', 'AbortError',
    )), milliseconds);
    function cleanup() {
      clearTimeout(timer);
      upstream?.removeEventListener('abort', onAbort);
    }
    function cancel(reason: unknown) {
      cleanup();
      reject(reason);
      controller?.abort(reason);
    }
    function onAbort() { cancel(upstream?.reason); }
    upstream?.addEventListener('abort', onAbort, { once: true });
    try {
      const pending = typeof request === 'function' ? request(controller!.signal) : request;
      Promise.resolve(pending).then(
        value => { cleanup(); resolve(value); },
        error => { cleanup(); reject(error); },
      );
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
