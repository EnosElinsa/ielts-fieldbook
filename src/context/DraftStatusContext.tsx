import { createContext, useContext, useMemo } from 'react';
import { useFieldbook } from './FieldbookContext';

export type DraftScopeEntry = {
  id?: string;
  promptKey?: string;
  key?: string;
  status: string;
  stamp: string;
  generation: number;
  queued?: boolean;
};

export type DraftStatusContextValue = {
  draftStatuses: Record<string, DraftScopeEntry>;
  draftRevision: number;
  draftSaveStatus: (id: string, promptKey?: string) => string;
};

const EMPTY_DRAFT_STATUSES: Record<string, DraftScopeEntry> = {};
const DEFAULT_DRAFT_SAVE_STATUS = () => 'saved';

export const DraftStatusContext = createContext<DraftStatusContextValue | null>(null);

export function useDraftStatus(): DraftStatusContextValue {
  const split = useContext(DraftStatusContext);
  if (split) return split;
  const fb = useFieldbook();
  const draftStatuses = fb.draftStatuses ?? EMPTY_DRAFT_STATUSES;
  const draftRevision = fb.draftRevision ?? 0;
  const draftSaveStatus = fb.draftSaveStatus ?? DEFAULT_DRAFT_SAVE_STATUS;
  return useMemo<DraftStatusContextValue>(
    () => ({
      draftStatuses,
      draftRevision,
      draftSaveStatus,
    }),
    [draftStatuses, draftRevision, draftSaveStatus],
  );
}
