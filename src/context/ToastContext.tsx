import { createContext, useContext, useMemo, type Context } from 'react';
import * as FieldbookModule from './FieldbookContext';
import type { FieldbookContextValue } from './FieldbookContext';

export type ToastAction = {
  label: string;
  onAction: () => void;
};

export type ToastOptions = {
  action?: ToastAction;
};

export type ToastContextValue = {
  toastMessage: string;
  toastVisible: boolean;
  toastRevision: number;
  toastAction?: ToastAction | null;
  toast: (message: string, options?: ToastOptions) => void;
  clearToast: () => void;
};

const NOOP_TOAST = () => {};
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

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const split = useContext(ToastContext);
  const FieldbookCtx = readFieldbookContext();
  const fallbackCtx = useContext(split || !FieldbookCtx ? NULL_FIELDBOOK_CONTEXT : FieldbookCtx);
  let fb: Partial<FieldbookContextValue> | null = null;
  if (!split) {
    if (fallbackCtx) fb = fallbackCtx;
    else if (FieldbookCtx) throw new Error('useFieldbook requires FieldbookProvider');
    else fb = readFallbackFieldbook();
  }
  const toastMessage = fb?.toastMessage ?? '';
  const toastVisible = Boolean(fb?.toastVisible);
  const toastRevision = fb?.toastRevision ?? 0;
  const toastAction = fb?.toastAction ?? null;
  const toast = fb?.toast ?? NOOP_TOAST;
  const clearToast = fb?.clearToast ?? NOOP_TOAST;
  const fallbackValue = useMemo<ToastContextValue>(
    () => ({
      toastMessage,
      toastVisible,
      toastRevision,
      toastAction,
      toast,
      clearToast,
    }),
    [toastMessage, toastVisible, toastRevision, toastAction, toast, clearToast],
  );
  return split ?? fallbackValue;
}
