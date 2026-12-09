import { useRef, useState } from 'react';

export const COALESCE_MS = 500;

export type DraftSelection = {
  field: string;
  start: number;
  end: number;
};

export type DraftHistoryEntry<T> = {
  value: T;
  selection: DraftSelection | null;
};

export type DraftPushMeta = {
  selection?: DraftSelection | null;
  prevText?: string;
  nextText?: string;
  coalesceable?: boolean;
};

type InternalEntry<T> = {
  value: T;
  selection: DraftSelection | null;
  coalesceable: boolean;
  op: 'insert' | 'delete' | null;
  timestamp: number;
};

function classifyEdit(prev: string, next: string): { kind: 'insert' | 'delete' | 'replace'; whitespace: boolean } {
  if (prev === next) return { kind: 'replace', whitespace: false };
  const diff = next.length - prev.length;
  if (diff === 1) {
    let i = 0;
    while (i < prev.length && prev[i] === next[i]) i += 1;
    if (prev.slice(i) === next.slice(i + 1)) {
      return { kind: 'insert', whitespace: /\s/.test(next[i]) };
    }
  } else if (diff === -1) {
    let i = 0;
    while (i < next.length && prev[i] === next[i]) i += 1;
    if (prev.slice(i + 1) === next.slice(i)) {
      return { kind: 'delete', whitespace: /\s/.test(prev[i]) };
    }
  }
  return { kind: 'replace', whitespace: false };
}

export function useDraftHistory<T>(initialValue: T) {
  const history = useRef<{ entries: InternalEntry<T>[]; index: number }>({
    entries: [{ value: initialValue, selection: null, coalesceable: false, op: null, timestamp: 0 }],
    index: 0,
  });
  const [, redraw] = useState(0);

  const reset = (value: T, selection: DraftSelection | null = null) => {
    history.current = {
      entries: [{ value, selection, coalesceable: false, op: null, timestamp: 0 }],
      index: 0,
    };
    redraw((n) => n + 1);
  };

  const push = (value: T, meta?: DraftPushMeta) => {
    const current = history.current;
    const active = current.entries[current.index];
    const now = Date.now();
    const selection = meta?.selection ?? null;
    const edit = meta?.coalesceable === false
      ? { kind: 'replace' as const, whitespace: false }
      : typeof meta?.prevText === 'string' && typeof meta?.nextText === 'string'
        ? classifyEdit(meta.prevText, meta.nextText)
        : { kind: 'replace' as const, whitespace: false };
    const op: 'insert' | 'delete' | null =
      edit.kind === 'insert' || edit.kind === 'delete' ? edit.kind : null;
    const sameField = (active.selection?.field ?? null) === (selection?.field ?? null);
    const canCoalesce =
      current.index > 0 &&
      active.coalesceable &&
      op !== null &&
      active.op === op &&
      now - active.timestamp <= COALESCE_MS &&
      sameField;

    const nextEntry: InternalEntry<T> = {
      value,
      selection,
      coalesceable: op !== null && !edit.whitespace,
      op,
      timestamp: now,
    };

    if (canCoalesce) {
      const entries = [...current.entries.slice(0, current.index), nextEntry];
      history.current = { entries, index: entries.length - 1 };
    } else {
      const entries = [...current.entries.slice(0, current.index + 1), nextEntry].slice(-100);
      history.current = { entries, index: entries.length - 1 };
    }
    redraw((n) => n + 1);
  };

  const move = (direction: number): DraftHistoryEntry<T> | null => {
    const current = history.current;
    const index = current.index + direction;
    if (index < 0 || index >= current.entries.length) return null;
    current.index = index;
    current.entries[index] = { ...current.entries[index], coalesceable: false };
    redraw((n) => n + 1);
    const target = current.entries[index];
    return { value: target.value, selection: target.selection };
  };

  return {
    push,
    reset,
    undo: () => move(-1),
    redo: () => move(1),
    canUndo: history.current.index > 0,
    canRedo: history.current.index < history.current.entries.length - 1,
  };
}
