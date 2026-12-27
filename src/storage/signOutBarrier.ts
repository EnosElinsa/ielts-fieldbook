type TabState = 'editing' | 'paused' | 'unsupported';

/**
 * Each live workspace holds a shared edit lock. Only the exclusive owner can
 * sign out. A broadcast asks the other tabs to yield, it never authorizes an
 * exit. Unresponsive tabs keep their lock and the exit times out safely.
 */
export function joinWorkspaceTabs(owner: string, canPause: () => boolean, show: (state: TabState) => void) {
  const name = 'fieldbook:editing:' + owner;
  const gate = name + ':sign-out';
  const lifetime = new AbortController();
  const channel = new BroadcastChannel(name);
  let release: (() => void) | undefined;

  function join() {
    if (lifetime.signal.aborted) return;
    void navigator.locks.request(name, { mode: 'shared', signal: lifetime.signal }, () => {
      if (lifetime.signal.aborted) return;
      return new Promise<void>(resolve => {
        release = () => { release = undefined; resolve(); };
        show('editing');
      });
    }).catch(() => { if (!lifetime.signal.aborted) show('unsupported'); });
  }
  join();
  channel.onmessage = ({ data }) => {
    if (typeof data?.pause !== 'string' || !release) return;
    if (!canPause()) {
      channel.postMessage({ blocked: data.pause });
      return;
    }
    // The caller synchronously suspends input before yielding. Waiting on
    // the held gate prevents a second shared reader overtaking the writer
    // while the two browser processes are still releasing their first locks.
    show('paused');
    release();
    void navigator.locks.request(gate, { mode: 'shared', signal: lifetime.signal }, join)
      .catch(() => { if (!lifetime.signal.aborted) show('unsupported'); });
  };

  return {
    async signOut(scope: AbortSignal, submit: () => Promise<void>) {
      if (!release || lifetime.signal.aborted || scope.aborted) return false;
      const request = crypto.randomUUID();
      const wait = new AbortController();
      const abort = () => wait.abort();
      const blocked = ({ data }: MessageEvent) => { if (data?.blocked === request) abort(); };
      const timeout = window.setTimeout(abort, 3000);
      scope.addEventListener('abort', abort);
      lifetime.signal.addEventListener('abort', abort);
      channel.addEventListener('message', blocked);
      let started = false;
      try {
        return await navigator.locks.request(gate, { ifAvailable: true }, async lock => {
          if (!lock || !release || wait.signal.aborted) return false;
          release();
          channel.postMessage({ pause: request });
          return navigator.locks.request(name, { signal: wait.signal }, async () => {
            if (wait.signal.aborted) return false;
            started = true;
            window.clearTimeout(timeout);
            await submit();
            return true;
          });
        });
      } catch (error) {
        if (started) throw error;
        return false;
      } finally {
        window.clearTimeout(timeout);
        scope.removeEventListener('abort', abort);
        lifetime.signal.removeEventListener('abort', abort);
        channel.removeEventListener('message', blocked);
        if (!release) join();
      }
    },
    close() {
      lifetime.abort();
      channel.close();
      release?.();
    },
  };
}
