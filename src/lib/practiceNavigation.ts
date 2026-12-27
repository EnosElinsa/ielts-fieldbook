import { useEffect, useLayoutEffect, useRef } from 'react';
import { registerPopStateGuard } from './popstateGuard';

export type PracticeNavigationRequest = {
  path: string;
  proceed: () => void;
};

export type PracticeNavigationGuardOptions = {
  active: boolean;
  message?: string;
  bypassRef?: { current: boolean };
  onConfirmLeave?: (proceed: () => void, destination?: string) => void;
  onBeforeUnload?: () => void;
  isBlockedPath?: (path: string) => boolean;
};

export function navigateWithPracticeGuard(path: string, proceed: () => void): boolean {
  const event = new CustomEvent<PracticeNavigationRequest>('fieldbook:before-navigate', {
    cancelable: true,
    detail: { path, proceed },
  });
  document.dispatchEvent(event);
  if (!event.defaultPrevented) proceed();
  return !event.defaultPrevented;
}

const DEFAULT_MESSAGE = 'Leave this practice session? Unsaved changes may be lost.';

// A different tab cannot answer this tab's leave dialog or download its audio.
let guardedPractices = 0;
export function hasGuardedPractice() {
  return guardedPractices > 0;
}

export function usePracticeNavigationGuard({
  active,
  message = DEFAULT_MESSAGE,
  bypassRef,
  onConfirmLeave,
  onBeforeUnload,
  isBlockedPath,
}: PracticeNavigationGuardOptions) {
  const optionsRef = useRef({ active, message, bypassRef, onConfirmLeave, onBeforeUnload, isBlockedPath });
  optionsRef.current = { active, message, bypassRef, onConfirmLeave, onBeforeUnload, isBlockedPath };

  const internalBypassRef = useRef(false);
  const restoringHistoryRef = useRef(false);
  const confirmingSyncRef = useRef(false);
  const bypassTimerRef = useRef<number | null>(null);
  const historySnapshotRef = useRef({
    state: typeof window !== 'undefined' ? window.history.state : null,
    url: typeof window !== 'undefined' ? window.location.pathname + window.location.search + window.location.hash : '/',
  });

  useLayoutEffect(() => {
    if (!active) return;
    guardedPractices++;
    return () => { guardedPractices--; };
  }, [active]);

  useLayoutEffect(() => {
    if (typeof window === 'undefined' || restoringHistoryRef.current) return;
    historySnapshotRef.current = {
      state: window.history.state,
      url: window.location.pathname + window.location.search + window.location.hash,
    };
  });

  useEffect(() => {
    if (!active) {
      internalBypassRef.current = false;
      confirmingSyncRef.current = false;
      restoringHistoryRef.current = false;
      if (bypassTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(bypassTimerRef.current);
        bypassTimerRef.current = null;
      }
    }
  }, [active]);

  useEffect(() => {
    if (!active || typeof window === 'undefined' || typeof document === 'undefined') return undefined;

    const isBypassed = () => Boolean(optionsRef.current.bypassRef?.current || internalBypassRef.current);

    const requestConfirmation = (proceed: () => void, destination?: string) => {
      if (confirmingSyncRef.current) return;
      const runProceed = () => {
        restoringHistoryRef.current = false;
        internalBypassRef.current = true;
        if (bypassTimerRef.current !== null) {
          window.clearTimeout(bypassTimerRef.current);
        }
        bypassTimerRef.current = window.setTimeout(() => {
          bypassTimerRef.current = null;
          internalBypassRef.current = false;
        }, 150);
        proceed();
      };
      const handler = optionsRef.current.onConfirmLeave;
      if (handler) {
        confirmingSyncRef.current = true;
        try {
          handler(runProceed, destination);
        } finally {
          confirmingSyncRef.current = false;
        }
        return;
      }
      runProceed();
    };

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!optionsRef.current.active || isBypassed()) return;
      optionsRef.current.onBeforeUnload?.();
      event.preventDefault();
      event.returnValue = optionsRef.current.message || '';
      return event.returnValue;
    };

    const handleBeforeNavigate = (event: Event) => {
      if (event.defaultPrevented || !optionsRef.current.active || isBypassed()) return;
      const request = (event as CustomEvent<PracticeNavigationRequest>).detail;
      if (!request) return;
      if (optionsRef.current.isBlockedPath && !optionsRef.current.isBlockedPath(request.path)) return;
      event.preventDefault();
      requestConfirmation(request.proceed, request.path);
    };

    const handleLinkClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        !optionsRef.current.active ||
        isBypassed() ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target;
      const anchor = target instanceof Element ? (target.closest('a[href]') as HTMLAnchorElement | null) : null;
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download') || anchor.hasAttribute('data-practice-navigation')) {
        return;
      }
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.protocol === 'blob:' || url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      const destPath = url.pathname + url.search;
      if (optionsRef.current.isBlockedPath && !optionsRef.current.isBlockedPath(destPath)) return;
      event.preventDefault();
      event.stopPropagation();
      const destination = url.pathname + url.search + url.hash;
      requestConfirmation(() => {
        if (anchor.isConnected) {
          anchor.click();
        } else {
          window.location.assign(url.href);
        }
      }, destination);
    };

    const handlePopState = (event: PopStateEvent): boolean => {
      if (restoringHistoryRef.current) {
        restoringHistoryRef.current = false;
        return true;
      }
      if (!optionsRef.current.active || isBypassed()) {
        historySnapshotRef.current = {
          state: window.history.state,
          url: window.location.pathname + window.location.search + window.location.hash,
        };
        return false;
      }
      const destination = window.location.pathname + window.location.search + window.location.hash;
      const destPath = window.location.pathname + window.location.search;
      if (optionsRef.current.isBlockedPath && !optionsRef.current.isBlockedPath(destPath)) {
        historySnapshotRef.current = { state: window.history.state, url: destination };
        return false;
      }
      event.stopImmediatePropagation();
      const previous = historySnapshotRef.current;
      const previousIdx = Number((previous.state as { idx?: number } | null)?.idx);
      const nextIdx = Number((event.state as { idx?: number } | null)?.idx);
      const distance = previousIdx - nextIdx;
      const usedHistoryGo = Number.isFinite(distance) && distance !== 0;
      if (usedHistoryGo) {
        restoringHistoryRef.current = true;
        window.history.go(distance);
      } else {
        window.history.replaceState(previous.state, '', previous.url);
      }
      requestConfirmation(() => {
        if (usedHistoryGo) {
          window.history.go(-distance);
        } else {
          window.history.replaceState(event.state, '', destination);
          window.dispatchEvent(new PopStateEvent('popstate', { state: event.state }));
        }
      }, destination);
      return true;
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('fieldbook:before-navigate', handleBeforeNavigate);
    document.addEventListener('click', handleLinkClick, true);
    const unregisterPopState = registerPopStateGuard(handlePopState);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('fieldbook:before-navigate', handleBeforeNavigate);
      document.removeEventListener('click', handleLinkClick, true);
      unregisterPopState();
      restoringHistoryRef.current = false;
      if (bypassTimerRef.current !== null) {
        window.clearTimeout(bypassTimerRef.current);
        bypassTimerRef.current = null;
      }
    };
  }, [active]);
}
