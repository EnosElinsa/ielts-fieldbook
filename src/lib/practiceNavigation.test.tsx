import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode, useRef, useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { installEarlyPopStateHost, registerPopStateGuard } from './popstateGuard';
import { navigateWithPracticeGuard, usePracticeNavigationGuard } from './practiceNavigation';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('usePracticeNavigationGuard does not permanently flip caller bypassRef.current to true after onConfirmLeave(proceed)', () => {
  vi.useFakeTimers();
  const proceedCalls: string[] = [];

  function GuardedHarness() {
    const bypassRef = useRef(false);
    const [pendingProceed, setPendingProceed] = useState<(() => void) | null>(null);
    usePracticeNavigationGuard({
      active: true,
      bypassRef,
      onConfirmLeave: (proceed) => {
        setPendingProceed(() => proceed);
      },
    });
    return (
      <div>
        <output aria-label="Bypass state">{String(bypassRef.current)}</output>
        {pendingProceed ? (
          <button
            type="button"
            onClick={() => {
              const fn = pendingProceed;
              setPendingProceed(null);
              fn();
            }}
          >
            Confirm leave
          </button>
        ) : null}
      </div>
    );
  }

  render(<GuardedHarness />);

  // First guarded navigation is intercepted
  act(() => {
    expect(navigateWithPracticeGuard('/first', () => proceedCalls.push('first'))).toBe(false);
  });
  expect(proceedCalls).toEqual([]);

  // Confirming proceed runs callback without permanently mutating caller's bypassRef.current
  act(() => {
    screen.getByRole('button', { name: 'Confirm leave' }).click();
  });
  expect(proceedCalls).toEqual(['first']);
  expect(screen.getByLabelText('Bypass state')).toHaveTextContent('false');

  // After the 150ms transient internalBypass window elapses, subsequent guarded navigation must still be intercepted
  act(() => {
    vi.advanceTimersByTime(200);
  });
  act(() => {
    expect(navigateWithPracticeGuard('/second', () => proceedCalls.push('second'))).toBe(false);
  });
  expect(proceedCalls).toEqual(['first']);
  expect(screen.getByRole('button', { name: 'Confirm leave' })).toBeInTheDocument();
});

test('registerPopStateGuard handles stacked guards, out-of-order unregister, and StrictMode double-mount cleanly', () => {
  installEarlyPopStateHost();

  const calls: string[] = [];
  let blockOuter = false;
  const blockInner = true;

  const lateListener = vi.fn();
  window.addEventListener('popstate', lateListener);

  const unregisterOuter = registerPopStateGuard(() => {
    calls.push('outer');
    return blockOuter;
  });
  const unregisterInner = registerPopStateGuard(() => {
    calls.push('inner');
    return blockInner;
  });

  try {
    // Non-blocking outer delegates to blocking inner, stopping late listeners
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(calls).toEqual(['outer', 'inner']);
    expect(lateListener).not.toHaveBeenCalled();

    // Blocking outer short-circuits inner
    calls.length = 0;
    blockOuter = true;
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(calls).toEqual(['outer']);
    expect(lateListener).not.toHaveBeenCalled();

    // Out-of-order unregister of outer leaves inner intact
    unregisterOuter();
    calls.length = 0;
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(calls).toEqual(['inner']);
    expect(lateListener).not.toHaveBeenCalled();

    // Unregistering inner restores normal popstate propagation
    unregisterInner();
    calls.length = 0;
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(calls).toEqual([]);
    expect(lateListener).toHaveBeenCalledTimes(1);
  } finally {
    unregisterOuter();
    unregisterInner();
    window.removeEventListener('popstate', lateListener);
  }

  // StrictMode double-mount of usePracticeNavigationGuard fires onConfirmLeave exactly once and cleans up on unmount
  const onConfirm = vi.fn();
  function StrictGuarded() {
    usePracticeNavigationGuard({ active: true, onConfirmLeave: onConfirm });
    return <div>strict</div>;
  }

  const view = render(
    <StrictMode>
      <StrictGuarded />
    </StrictMode>,
  );

  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);

  onConfirm.mockClear();
  view.unmount();
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(onConfirm).not.toHaveBeenCalled();
});

test('usePracticeNavigationGuard resets restoringHistoryRef when active flips false and clears 150ms bypass timer on unmount', () => {
  vi.useFakeTimers();
  installEarlyPopStateHost();
  const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {});
  const onConfirm = vi.fn();

  function ToggleGuard({ active }: { active: boolean }) {
    usePracticeNavigationGuard({ active, onConfirmLeave: onConfirm });
    return <div>{String(active)}</div>;
  }

  window.history.replaceState({ idx: 2 }, '', '/practice');
  const view = render(<ToggleGuard active />);

  // Trigger a popstate that uses window.history.go(distance), setting restoringHistoryRef.current = true
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate', { state: { idx: 1 } }));
  });
  expect(goSpy).toHaveBeenCalledWith(1);
  expect(onConfirm).toHaveBeenCalledTimes(1);

  // Deactivate then reactivate without unmounting (and without a synthetic echo popstate)
  onConfirm.mockClear();
  view.rerender(<ToggleGuard active={false} />);
  view.rerender(<ToggleGuard active />);

  // Next popstate must still be guarded (not swallowed as a stale restoration echo)
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate', { state: { idx: 1 } }));
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);

  // Confirm leave so the 150ms internalBypass timer is scheduled, then unmount before 150ms elapses
  const proceed = onConfirm.mock.calls[0][0] as () => void;
  act(() => {
    proceed();
  });
  expect(vi.getTimerCount()).toBe(1);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test('usePracticeNavigationGuard never invokes window.confirm when onConfirmLeave is omitted', () => {
  installEarlyPopStateHost();
  const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => {
    throw new Error('window.confirm must not be called');
  });
  const proceedCalls: string[] = [];

  function DefaultGuard() {
    usePracticeNavigationGuard({ active: true });
    return <div>guarded</div>;
  }

  render(<DefaultGuard />);

  act(() => {
    expect(navigateWithPracticeGuard('/next', () => proceedCalls.push('nav'))).toBe(false);
  });
  expect(confirmSpy).not.toHaveBeenCalled();
  expect(proceedCalls).toEqual(['nav']);

  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(confirmSpy).not.toHaveBeenCalled();
});
