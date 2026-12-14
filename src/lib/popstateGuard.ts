export type PopStateGuardHandler = (event: PopStateEvent) => boolean | void;

const handlers = new Set<PopStateGuardHandler>();
let hostInstalled = false;

function dispatchPopStateGuards(event: PopStateEvent) {
  for (const handler of Array.from(handlers)) {
    if (handler(event) === true) {
      event.stopImmediatePropagation();
      return;
    }
  }
}

export function installEarlyPopStateHost() {
  if (hostInstalled || typeof window === 'undefined') return;
  hostInstalled = true;
  window.addEventListener('popstate', dispatchPopStateGuards, true);
}

export function registerPopStateGuard(handler: PopStateGuardHandler): () => void {
  installEarlyPopStateHost();
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

installEarlyPopStateHost();
