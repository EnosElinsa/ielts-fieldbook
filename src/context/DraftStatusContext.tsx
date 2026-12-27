import { createContext, useContext, useMemo, type Context } from 'react';
import * as FieldbookModule from './FieldbookContext';
import type { FieldbookContextValue } from './FieldbookContext';

export type DraftScopeEntry = {
  id?: string;
  promptKey?: string;
  key?: string;
  status: string;
  stamp: string;
  generation: number;
  queued?: boolean;
  deviceSaved?: boolean;
};

export type DraftStatusContextValue = {
  draftStatuses: Record<string, DraftScopeEntry>;
  draftRevision: number;
  draftSaveStatus: (id: string, promptKey?: string) => string;
};

const EMPTY_DRAFT_STATUSES: Record<string, DraftScopeEntry> = {};
const DEFAULT_DRAFT_SAVE_STATUS = () => 'saved';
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

export const DraftStatusContext = createContext<DraftStatusContextValue | null>(null);

export function useDraftStatus(): DraftStatusContextValue {
  const split = useContext(DraftStatusContext);
  const FieldbookCtx = readFieldbookContext();
  const fallbackCtx = useContext(split || !FieldbookCtx ? NULL_FIELDBOOK_CONTEXT : FieldbookCtx);
  let fb: Partial<FieldbookContextValue> | null = null;
  if (!split) {
    if (fallbackCtx) fb = fallbackCtx;
    else if (FieldbookCtx) throw new Error('useFieldbook requires FieldbookProvider');
    else fb = readFallbackFieldbook();
  }
  const draftStatuses = fb?.draftStatuses ?? EMPTY_DRAFT_STATUSES;
  const draftRevision = fb?.draftRevision ?? 0;
  const draftSaveStatus = fb?.draftSaveStatus ?? DEFAULT_DRAFT_SAVE_STATUS;
  const fallbackValue = useMemo<DraftStatusContextValue>(
    () => ({
      draftStatuses,
      draftRevision,
      draftSaveStatus,
    }),
    [draftStatuses, draftRevision, draftSaveStatus],
  );
  return split ?? fallbackValue;
}
