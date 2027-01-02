/**
 * A temporary password an administrator has made for a user, shown until it
 * is closed. It names the user, and so do its buttons, as more than one can
 * show at a time.
 */
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import Button from '@/components/ui/Button';
import { useOnceSeen } from '@/hooks/useOnceSeen';

interface TemporaryPasswordProps {
  /** The user it was made for. */
  name: string;
  password: string;
  /** Copies it, and says when to show that it was copied. */
  onCopy: (setCopied: (copied: boolean) => void) => void;
  onClose: () => void;
  /** The Copy button's id, for the page to put the keyboard on. */
  copyId: string;
}

export default function TemporaryPassword({ name, password, onCopy, onClose, copyId }: TemporaryPasswordProps) {
  const [copied, setCopied] = useState(false);
  const onceSeen = useOnceSeen(password);
  return (
    <div className="max-w-md wrap-anywhere">
      <p className="text-sm font-medium text-stone-gray mb-3">
        Temporary password for <strong>{name}</strong>
      </p>
      <p className="text-xs text-warm-gray mb-2">
        Share it securely. They must change it when they next sign in.
      </p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 wrap-anywhere bg-paper border border-warm-gray/30 rounded-sm px-3 py-2 text-sm font-mono text-ink-secondary select-all">
          {password}
        </code>
        <Button
          id={copyId}
          onClick={() => onCopy(setCopied)}
          aria-label={`${copied ? 'Copied' : 'Copy'}, temporary password: ${name}`}
          variant="secondary" className="group flex items-center gap-1 text-xs py-2 px-3"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-success-ink group-hover:text-brand-text" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <button
        onClick={() => onceSeen(onClose)}
        aria-label={`Close, temporary password: ${name}`}
        className="mt-3 text-xs text-warm-gray hover:text-stone-gray"
      >
        Close
      </button>
    </div>
  );
}
