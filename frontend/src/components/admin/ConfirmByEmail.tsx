// ============================================
// Delete for an account, once its email address is typed
//
// It holds what is typed, so a letter draws the box and its buttons alone. The
// page around it draws every account on the instance.
// ============================================

import { useLayoutEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import Button from '@/components/ui/Button';
import { unlessBusy } from '@/utils/unlessBusy';

interface ConfirmByEmailProps {
  email: string;
  deleting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Whether something is typed. A state's setter, or as stable. */
  onTyped: (isTyped: boolean) => void;
}

// Not kept here: the page keeps it, and says so above the table.
export default function ConfirmByEmail({ email, deleting, onConfirm, onCancel, onTyped }: ConfirmByEmailProps) {
  const [typed, setTyped] = useState('');
  const isTyped = typed !== '';
  useLayoutEffect(() => {
    onTyped(isTyped);
    return () => onTyped(false);
  }, [isTyped, onTyped]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        // No shared limit: it confirms a deletion.
        type="email"
        placeholder={email}
        value={typed}
        onChange={e => setTyped(e.target.value)}
        className="input-cozy text-sm min-w-0 flex-1 max-sm:basis-full"
      />
      <button
        onClick={unlessBusy(deleting, onConfirm)}
        aria-disabled={deleting}
        disabled={typed !== email}
        className="flex items-center gap-1 px-4 py-2 rounded-lg text-sm font-medium bg-danger-fill text-white hover:bg-danger-fill disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
      >
        {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
        Delete
      </button>
      <Button onClick={onCancel} variant="secondary" className="text-sm py-2 px-4">
        Cancel
      </Button>
    </div>
  );
}
