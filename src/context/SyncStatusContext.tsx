import { createContext, useCallback, useContext, useMemo } from 'react';
import { useFieldbook } from './FieldbookContext';

export type SyncStatusContextValue = {
  saveStatus: string;
  saveFailed: boolean;
  saveFailureMessage: string;
  online: boolean;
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
  const online = fb.online ?? (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  const persistNow = fb.persistNow;
  const fallbackRetry = useCallback(() => persistNow(), [persistNow]);
  const retryPendingSave = fb.retryPendingSave ?? fallbackRetry;
  return useMemo<SyncStatusContextValue>(
    () => ({
      saveStatus,
      saveFailed,
      saveFailureMessage,
      online,
      retryPendingSave,
    }),
    [saveStatus, saveFailed, saveFailureMessage, online, retryPendingSave],
  );
}
