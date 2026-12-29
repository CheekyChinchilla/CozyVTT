// ============================================
// The search box over the Users table
//
// It holds what is typed and hands it on once typing pauses, so a letter draws
// the box alone. The page draws every account on the instance.
// ============================================

import { useEffect, useEffectEvent, useState } from 'react';
import SearchIcon from '@/components/ui/SearchIcon';
import { useDebounce } from '@/hooks/useDebounce';

interface UserSearchBoxProps {
  id: string;
  /** What it opens with: the search the table is showing. */
  initial: string;
  onSearch: (search: string) => void;
}

export default function UserSearchBox({ id, initial, onSearch }: UserSearchBoxProps) {
  const [typed, setTyped] = useState(initial);
  const settled = useDebounce(typed, 250);
  const search = useEffectEvent(onSearch);
  useEffect(() => { search(settled); }, [settled]);

  return (
    <div className="relative mb-4">
      <input
        id={id}
        type="text"
        placeholder="Search by name or email..."
        value={typed}
        onChange={e => setTyped(e.target.value)}
        className="input-cozy pl-9 w-full max-w-sm"
      />
      <SearchIcon className="left-3" />
    </div>
  );
}
