import { createContext, useContext, useMemo } from 'react';
import { useFieldbook } from './FieldbookContext';

export type ToastContextValue = {
  toastMessage: string;
  toastVisible: boolean;
  toastRevision: number;
  toast: (message: string) => void;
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
  const clearToast = fb.clearToast ?? NOOP_CLEAR_TOAST;
  return useMemo<ToastContextValue>(
    () => ({
      toastMessage,
      toastVisible,
      toastRevision,
      toast: fb.toast,
      clearToast,
    }),
    [toastMessage, toastVisible, toastRevision, fb.toast, clearToast],
  );
}
