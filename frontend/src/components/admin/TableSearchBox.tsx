// ============================================
// The search box over a table of the Admin Panel
//
// It holds what is typed and hands it on once typing pauses, so a letter draws
// the box alone. The page draws every row of the table.
// ============================================

import { useEffect, useEffectEvent, useState } from 'react';
import ClearSearch from '@/components/common/ClearSearch';
import SearchIcon from '@/components/ui/SearchIcon';
import { useDebounce } from '@/hooks/useDebounce';
import { cn } from '@/utils/cn';

interface TableSearchBoxProps {
  id?: string;
  /** What it searches, for a screen reader. */
  label: string;
  placeholder: string;
  /** What it opens with: the search the table is showing. */
  initial: string;
  onSearch: (search: string) => void;
  /** Where the box goes and how wide it is. */
  className?: string;
}

// Not kept here: it narrows what is shown, and sends nothing.
export default function TableSearchBox({ id, label, placeholder, initial, onSearch, className }: TableSearchBoxProps) {
  const [typed, setTyped] = useState(initial);
  const settled = useDebounce(typed, 250);
  const search = useEffectEvent(onSearch);
  useEffect(() => { search(settled); }, [settled]);

  return (
    <div className={cn('relative', className)}>
      <input
        // No shared limit: what is searched for is kept nowhere.
        id={id}
        type="text"
        aria-label={label}
        placeholder={placeholder}
        value={typed}
        onChange={e => setTyped(e.target.value)}
        className="input-cozy px-9 w-full"
      />
      <SearchIcon className="left-3" />
      {typed && <ClearSearch onClear={() => setTyped('')} iconClassName="w-3.5 h-3.5" />}
    </div>
  );
}
