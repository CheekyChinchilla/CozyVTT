// ============================================
// ToastContext — Global toast notification system
// Replaces per-page toast state with a single stacking context consumed from anywhere.
// ============================================

import { createContext, useContext, useState, useCallback, ReactNode } from 'react';
import type { ToastType } from '@/components/Toast';
import { noticeGone, noticeShown, takeUpMove } from '@/services/movedByApp';

// ============================================
// Types
// ============================================

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
  /** Auto-dismiss delay in ms; 0 = persist until closed manually */
  duration: number;
}

interface ToastContextValue {
  toasts: ToastItem[];
  /** Shows a message, and answers with its id for `dismissToast`. */
  showToast: (message: string, type?: ToastType, duration?: number) => string;
  dismissToast: (id: string) => void;
}

// ============================================
// Context
// ============================================

const ToastContext = createContext<ToastContextValue | null>(null);

// ============================================
// Provider
// ============================================

/** A message with an id of its own, known to a page the app loads next. */
function newToast(notice: Omit<ToastItem, 'id'>): ToastItem {
  const toast = { ...notice, id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
  noticeShown(toast);
  return toast;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>(() => takeUpMove().map(newToast));

  const showToast = useCallback((
    message: string,
    type: ToastType = 'info',
    duration = 5000
  ) => {
    const toast = newToast({ message, type, duration });
    setToasts((prev) => [...prev, toast]);
    return toast.id;
  }, []);

  const dismissToast = useCallback((id: string) => {
    noticeGone(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ toasts, showToast, dismissToast }}>
      {children}
    </ToastContext.Provider>
  );
}

// ============================================
// Hook
// ============================================

/**
 * Returns the global toast API.
 *
 * @example
 * const { showToast } = useToast();
 * showToast('Campaign created!', 'success');
 * showToast('Something went wrong', 'error');
 */
export function useToast(): Pick<ToastContextValue, 'showToast' | 'dismissToast'> {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used inside <ToastProvider>');
  }
  return { showToast: ctx.showToast, dismissToast: ctx.dismissToast };
}

/** Internal hook used only by ToastContainer */
export function useToastStack(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToastStack must be used inside <ToastProvider>');
  }
  return ctx;
}
