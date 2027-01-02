// ============================================
// ToastContainer — renders the stacked toast queue
// Consumes ToastContext to display multiple simultaneous notifications.
// ============================================

import { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useMotionExit } from '@/utils/motion';
import { X, CheckCircle, AlertCircle, Info, AlertTriangle } from 'lucide-react';
import { useToastStack } from '@/contexts/ToastContext';
import type { ToastItem } from '@/contexts/ToastContext';
import { TOAST_TONE } from '@/components/Toast';
import { namesApart } from '@/utils/namesApart';

// ============================================
// Individual Toast Card
// ============================================

function ToastCard({ toast, called, onDismiss }: { toast: ToastItem; called: string; onDismiss: (id: string) => void }) {
  const cardExit = useMotionExit({ opacity: 0, x: 60, scale: 0.9 });
  // Auto-dismiss timer. `onDismiss` is the provider's stable dismissToast, so
  // the timer runs once from when the card appears: a fresh function on each
  // draw restarted every card's timer whenever another message arrived.
  useEffect(() => {
    if (toast.duration <= 0) return;
    const timer = setTimeout(() => onDismiss(toast.id), toast.duration);
    return () => clearTimeout(timer);
  }, [toast.id, toast.duration, onDismiss]);

  const { icon, styles } = getToastAppearance(toast.type);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: 60, scale: 0.95 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={cardExit}
      transition={{ duration: 0.2 }}
    >
      <div
        data-notice=""
        className={`border-2 ${styles} shadow-lg rounded-lg p-4 flex items-start gap-3 min-w-[280px] max-w-sm`}
      >
        {/* The button stands outside what is announced: its name says the message too. */}
        <div role="alert" aria-live="assertive" aria-atomic="true" className="flex-1 min-w-0 flex items-start gap-3">
          <div className="shrink-0 mt-0.5" aria-hidden="true">
            {icon}
          </div>
          <p className="flex-1 min-w-0 text-sm font-medium wrap-break-word">{toast.message}</p>
        </div>
        <button
          onClick={() => onDismiss(toast.id)}
          className="shrink-0 -mr-2 notice-target hover:opacity-70 transition-opacity [--focus-ring:currentcolor] rounded-sm"
          aria-label={`Dismiss notification: ${called}`}
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </motion.div>
  );
}

// ============================================
// Appearance helpers
// ============================================

function getToastAppearance(type: ToastItem['type']) {
  switch (type) {
    case 'success':
      return {
        icon: <CheckCircle className="w-5 h-5 text-success-ink" />,
        styles: TOAST_TONE.success,
      };
    case 'error':
      return {
        icon: <AlertCircle className="w-5 h-5 text-danger-ink" />,
        styles: TOAST_TONE.error,
      };
    case 'warning':
      return {
        icon: <AlertTriangle className="w-5 h-5 text-warning-ink" />,
        styles: TOAST_TONE.warning,
      };
    default:
      return {
        icon: <Info className="w-5 h-5 text-info-ink" />,
        styles: TOAST_TONE.info,
      };
  }
}

// ============================================
// Container
// ============================================

export default function ToastContainer() {
  const { toasts, dismissToast } = useToastStack();
  const messages = namesApart(toasts.map((toast) => toast.message));

  return (
    // 16 px inside both edges of a narrow screen, such as a phone's, where a
    // card's own 384 px would reach the left edge.
    // With a character's sheet or its editor open the newest, or an error that
    // rolls came after, stands alone at its foot (data-toasts in index.css).
    <div
      aria-label="Notifications"
      data-toasts=""
      className="fixed top-4 right-[calc(1rem_+_var(--scroll-lock-gap,0px))] z-9998 max-w-[calc(100vw-2rem)] flex flex-col gap-2 pointer-events-none"
    >
      <AnimatePresence mode="sync">
        {toasts.map((toast, index) => (
          <div key={toast.id} data-toast={toast.type} className="pointer-events-auto">
            <ToastCard toast={toast} called={messages[index]} onDismiss={dismissToast} />
          </div>
        ))}
      </AnimatePresence>
    </div>
  );
}
