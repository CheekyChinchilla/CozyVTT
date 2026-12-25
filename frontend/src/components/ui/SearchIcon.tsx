import { Search } from 'lucide-react';
import { cn } from '@/utils/cn';

/**
 * The magnifying glass over a search box. Write it after the box, inside the
 * `relative` wrapper: a box in the shared look (input-cozy) blurs what stands
 * before it, and over the box it must let a press through.
 */
export default function SearchIcon({ className }: { className: string }) {
  return <Search aria-hidden="true" className={cn('absolute top-1/2 -translate-y-1/2 w-4 h-4 text-ink-muted pointer-events-none', className)} />;
}
