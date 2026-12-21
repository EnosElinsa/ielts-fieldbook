import { useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { UNSAFE_LocationContext, UNSAFE_NavigationContext } from 'react-router-dom';
import { accountId } from '../storage/remote';

export const workspacePageStateKey = (owner: string | null, key: string) => `fieldbook:page-state:v1:${JSON.stringify(owner)}:${key}`;

function matchesShape(value: unknown, initial: unknown): boolean {
  if (initial === null) return value === null;
  if (typeof initial === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (Array.isArray(initial)) return Array.isArray(value);
  if (typeof initial === 'object') return Boolean(value && typeof value === 'object' && !Array.isArray(value)) && Object.entries(initial as object).every(([key, sample]) => matchesShape((value as Record<string, unknown>)[key], sample));
  return typeof value === typeof initial;
}

export function readWorkspacePageState<T>(owner: string | null, key: string, initial: T, valid?: (value: unknown) => value is T): T {
  try {
    const row = JSON.parse(sessionStorage.getItem(workspacePageStateKey(owner, key)) || 'null');
    if (row?.version === 1 && row.owner === owner && (valid ? valid(row.value) : matchesShape(row.value, initial))) return row.value;
  } catch { /* Browser-only UI recovery is optional. */ }
  return initial;
}

function writeWorkspacePageState<T>(owner: string | null, key: string, value: T) {
  try { sessionStorage.setItem(workspacePageStateKey(owner, key), JSON.stringify({version: 1, owner, value})); } catch { /* Keep interactive UI when browser storage is blocked. */ }
}

/** UI choices only: drafts and attempts continue to use their existing stores. */
export function useWorkspacePageState<T>(key: string, initial: T | (() => T), valid?: (value: unknown) => value is T): [T, Dispatch<SetStateAction<T>>] {
  const owner = accountId();
  const storageKey = workspacePageStateKey(owner, key);
  const load = () => readWorkspacePageState(owner, key, typeof initial === 'function' ? (initial as () => T)() : initial, valid);
  const [record, setRecord] = useState(() => ({key: storageKey, value: load()}));
  const value = record.key === storageKey ? record.value : load();
  useEffect(() => { if (record.key !== storageKey) setRecord({key: storageKey, value}); }, [storageKey, record.key, value]);
  const setValue: Dispatch<SetStateAction<T>> = next => {
    if (accountId() !== owner) return;
    setRecord(previous => {
      const before = previous.key === storageKey ? previous.value : load();
      const updated = typeof next === 'function' ? (next as (before: T) => T)(before) : next;
      writeWorkspacePageState(owner, key, updated);
      return {key: storageKey, value: updated};
    });
  };
  return [value, setValue];
}

export type WorkspaceDeskContext = { skill: 'writing' | 'speaking'; id: string; mode: string; part?: string; questionIndex?: number };
const deskModes = new Set(['full', 'timed', 'overview', 'outline', 'compare', 'body', 'speak-blind', 'speak-notes', 'speak-full', 'speaking']);

/** Capture the selected desk in the actual history entry so explicit new destinations stay explicit. */
export function useWorkspaceDeskContext(context: WorkspaceDeskContext, restore: (saved: WorkspaceDeskContext) => void, exists: (id: string) => boolean, ready = true) {
  // Standalone desk previews/tests have no router; the real workspace always has one.
  const locationCtx = useContext(UNSAFE_LocationContext);
  const navigationCtx = useContext(UNSAFE_NavigationContext);
  const location = locationCtx?.location ?? null;
  const navigationType = locationCtx?.navigationType ?? null;
  const navigator = navigationCtx?.navigator ?? null;
  const basename = navigationCtx?.basename || '/';
  const owner = accountId();
  const restored = useRef<{owner: string | null; key: string} | null>(null);
  const serialized = JSON.stringify(context);
  const latestRef = useRef({ context, restore, exists });
  latestRef.current = { context, restore, exists };
  useEffect(() => {
    if (!ready || !location || !navigator) return;
    const { context: currentContext, restore: applyRestore, exists: itemExists } = latestRef.current;
    const saved = location.state?.workspaceDeskContext;
    if (restored.current?.owner !== owner || restored.current.key !== location.key) {
      restored.current = {owner, key: location.key};
      // Our own history-state replacement must not undo a newly selected question.
      const canRestore = navigationType === 'POP' || navigationType === 'PUSH' && location.state?.workspaceModuleRestore?.owner === owner;
      if (canRestore && saved?.owner === owner && saved.skill === currentContext.skill && typeof saved.id === 'string' && deskModes.has(saved.mode) && itemExists(saved.id)) {
        if (JSON.stringify({...saved, owner: undefined}) !== serialized) { applyRestore(saved); return; }
      }
    }
    const next = {...currentContext, owner};
    if (JSON.stringify(saved) === JSON.stringify(next)) return;
    const pathname = basename !== '/'
      ? (location.pathname === '/' ? basename : `${basename.replace(/\/$/, '')}${location.pathname}`)
      : location.pathname;
    navigator.replace(pathname + location.search + location.hash, {...location.state, workspaceDeskContext: next});
  }, [serialized, owner, location, navigator, basename, navigationType, ready]);
}
