import { createContext, useCallback, useContext, useMemo, type Context } from 'react';
import * as FieldbookModule from './FieldbookContext';
import type { FieldbookContextValue } from './FieldbookContext';

export type SyncStatusContextValue = {
  saveStatus: string;
  saveFailed: boolean;
  saveFailureMessage: string;
  online: boolean;
  retryPendingSave: () => Promise<boolean>;
};

const NOOP_PERSIST = async () => false;
const NULL_FIELDBOOK_CONTEXT = createContext<Partial<FieldbookContextValue> | null>(null);

function readFieldbookContext(): Context<Partial<FieldbookContextValue> | null> | undefined {
  try {
    return 'FieldbookContext' in FieldbookModule
      ? (FieldbookModule as { FieldbookContext?: Context<Partial<FieldbookContextValue> | null> }).FieldbookContext
      : undefined;
  } catch {
    return undefined;
  }
}

function readFallbackFieldbook(): Partial<FieldbookContextValue> {
  let reader: (() => Partial<FieldbookContextValue>) | undefined;
  try {
    reader = 'useFieldbook' in FieldbookModule
      ? (FieldbookModule as { useFieldbook?: () => Partial<FieldbookContextValue> }).useFieldbook
      : undefined;
  } catch {
    reader = undefined;
  }
  if (typeof reader !== 'function') {
    throw new Error('useFieldbook requires FieldbookProvider');
  }
  return reader();
}

export const SyncStatusContext = createContext<SyncStatusContextValue | null>(null);

export function useSyncStatus(): SyncStatusContextValue {
  const split = useContext(SyncStatusContext);
  const FieldbookCtx = readFieldbookContext();
  const fallbackCtx = useContext(split || !FieldbookCtx ? NULL_FIELDBOOK_CONTEXT : FieldbookCtx);
  let fb: Partial<FieldbookContextValue> | null = null;
  if (!split) {
    if (fallbackCtx) fb = fallbackCtx;
    else if (FieldbookCtx) throw new Error('useFieldbook requires FieldbookProvider');
    else fb = readFallbackFieldbook();
  }
  const saveStatus = fb?.saveStatus ?? 'saved';
  const saveFailed = Boolean(fb?.saveFailed);
  const saveFailureMessage = fb?.saveFailureMessage ?? '';
  const online = fb?.online ?? (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  const persistNow = fb?.persistNow ?? NOOP_PERSIST;
  const fallbackRetry = useCallback(() => persistNow(), [persistNow]);
  const retryPendingSave = fb?.retryPendingSave ?? fallbackRetry;
  const fallbackValue = useMemo<SyncStatusContextValue>(
    () => ({
      saveStatus,
      saveFailed,
      saveFailureMessage,
      online,
      retryPendingSave,
    }),
    [saveStatus, saveFailed, saveFailureMessage, online, retryPendingSave],
  );
  return split ?? fallbackValue;
}
