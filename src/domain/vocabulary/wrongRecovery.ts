import type { VocabularyMode, VocabularyResult, VocabularyState } from './types';

export const WRONG_RECOVERY_SPACING_MS = 86_400_000;
export const WRONG_RECOVERY_REQUIRED_DAYS = 3;

export function refreshWrong(learning: VocabularyState): void {
  const all = Object.values(learning.wrong.modes);
  learning.wrong.active = all.some(item => item?.active);
  const active = all.filter(item => item?.active);
  learning.wrong.successesSinceFailure = active.length ? Math.min(...active.map(item => item!.successesSinceFailure)) : 0;
  learning.wrong.lastFailureAt = all.map(item => item?.lastFailureAt || '').sort().pop() || undefined;
}

export function applyWrongEvidence(
  learning: VocabularyState,
  mode: VocabularyMode,
  result: VocabularyResult,
  at: string,
): void {
  const wrong = learning.wrong.modes[mode] || { active: false, successesSinceFailure: 0 };
  learning.wrong.modes[mode] = wrong;
  if (result === 'failure') {
    Object.assign(wrong, {
      active: true,
      successesSinceFailure: 0,
      firstRecoveryAt: undefined,
      lastCountedRecoveryAt: undefined,
      resolvedAt: undefined,
      lastFailureAt: at,
    });
  } else if (wrong.active && result === 'success') {
    const anchor = wrong.lastCountedRecoveryAt || wrong.firstRecoveryAt;
    const atMs = new Date(at).getTime();
    const anchorMs = anchor ? new Date(anchor).getTime() : NaN;
    if (!anchor || !Number.isFinite(anchorMs)) {
      wrong.successesSinceFailure = (wrong.successesSinceFailure || 0) + 1;
      wrong.firstRecoveryAt = wrong.firstRecoveryAt || at;
      wrong.lastCountedRecoveryAt = at;
    } else if (Number.isFinite(atMs) && atMs - anchorMs >= WRONG_RECOVERY_SPACING_MS) {
      wrong.successesSinceFailure = (wrong.successesSinceFailure || 0) + 1;
      wrong.lastCountedRecoveryAt = at;
    }
    if (wrong.successesSinceFailure >= WRONG_RECOVERY_REQUIRED_DAYS) {
      wrong.active = false;
      wrong.resolvedAt = at;
    }
  }
  refreshWrong(learning);
}
