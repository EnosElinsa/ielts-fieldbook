import { createContext, useContext, useMemo } from 'react';
import { useFieldbook } from './FieldbookContext';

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

const NOOP_CLEAR_TOAST = () => {};

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const split = useContext(ToastContext);
  if (split) return split;
  const fb = useFieldbook();
  const toastMessage = fb.toastMessage ?? '';
  const toastVisible = Boolean(fb.toastVisible);
  const toastRevision = fb.toastRevision ?? 0;
  const toastAction = fb.toastAction ?? null;
  const clearToast = fb.clearToast ?? NOOP_CLEAR_TOAST;
  return useMemo<ToastContextValue>(
    () => ({
      toastMessage,
      toastVisible,
      toastRevision,
      toastAction,
      toast: fb.toast,
      clearToast,
    }),
    [toastMessage, toastVisible, toastRevision, toastAction, fb.toast, clearToast],
  );
}
