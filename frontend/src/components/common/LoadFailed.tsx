import { useId, useState } from 'react';
import Button from '@/components/ui/Button';
import { cn } from '@/utils/cn';

interface LoadFailedProps {
  /** What could not be loaded, and what that leaves out here. */
  children: React.ReactNode;
  /** Asks again. The line stays until the answer takes it away. */
  onRetry: () => unknown;
  className?: string;
}

/** Said in place of what a page or a window could not load as it opened, with **Try again**. */
export default function LoadFailed({ children, onRetry, className }: LoadFailedProps) {
  const [asking, setAsking] = useState(false);
  const id = useId();
  const retry = async () => {
    setAsking(true);
    try {
      await onRetry();
    } finally {
      setAsking(false);
    }
  };
  return (
    <div role="alert" className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-danger-ink', className)}>
      <p id={`${id}-what`} className="wrap-anywhere">{children}</p>
      {/* Named with what it asks for: a page may have two. Not disabled while it asks, which would take the keyboard off it. */}
      <Button id={id} aria-labelledby={`${id} ${id}-what`} type="button" variant="secondary" size="sm" aria-disabled={asking} onClick={() => { if (!asking) void retry(); }}>
        {asking ? 'Trying again…' : 'Try again'}
      </Button>
    </div>
  );
}
