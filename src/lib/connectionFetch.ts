/** Release suspended connections so auth refresh and subsequent requests can recover. */
export async function connectionFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const upstream = init?.signal || (input instanceof Request ? input.signal : undefined);
  // fetch resolves at headers. Keep caller cancellation connected while the
  // SDK consumes the body, without retaining listeners on a shared account.
  const signal = upstream && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([upstream, controller.signal])
    : controller.signal;
  const relay = signal === controller.signal ? upstream : undefined;
  const abort = () => controller.abort(relay?.reason);
  if (relay?.aborted) abort();
  else relay?.addEventListener('abort', abort, { once: true });
  const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  // Media uploads can be large on a slow connection. Workspace writes already
  // have their own transaction deadline; auth and reads need a short escape.
  const deadline = ['GET', 'HEAD'].includes(method) || /\/auth\/v1\//.test(target) ? 15_000 : 120_000;
  const timer = setTimeout(() => controller.abort(new Error('Connection timeout. Check your connection and retry.')), deadline);
  try {
    return await fetch(input, { ...init, signal });
  } finally {
    clearTimeout(timer);
    relay?.removeEventListener('abort', abort);
  }
}
