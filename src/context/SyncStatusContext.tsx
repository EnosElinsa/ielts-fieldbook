import { createContext, useCallback, useContext, useMemo } from 'react';
import { useFieldbook } from './FieldbookContext';

export type SyncStatusContextValue = {
  saveStatus: string;
  saveFailed: boolean;
  saveFailureMessage: string;
  retryPendingSave: () => Promise<boolean>;
};

export const SyncStatusContext = createContext<SyncStatusContextValue | null>(null);

export function useSyncStatus(): SyncStatusContextValue {
  const split = useContext(SyncStatusContext);
  if (split) return split;
  const fb = useFieldbook();
  const saveStatus = fb.saveStatus ?? 'saved';
  const saveFailed = Boolean(fb.saveFailed);
  const saveFailureMessage = fb.saveFailureMessage ?? '';
  const persistNow = fb.persistNow;
  const fallbackRetry = useCallback(() => persistNow(), [persistNow]);
  const retryPendingSave = fb.retryPendingSave ?? fallbackRetry;
  return useMemo<SyncStatusContextValue>(
    () => ({
      saveStatus,
      saveFailed,
      saveFailureMessage,
      retryPendingSave,
    }),
    [saveStatus, saveFailed, saveFailureMessage, retryPendingSave],
  );
}
