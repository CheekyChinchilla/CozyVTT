/**
 * One field of a group on an installed game system's sheet editor: its
 * label, its box under it, and the GM-only mark beside the label for a
 * field that is for the GM alone. The label names the field's one box; a
 * field of several boxes (a resource) or of none (a worked-out value) is a
 * group the label names.
 */

import React, { useId, type ReactNode } from 'react';
import { GmOnlyTag } from '../GmOnlyTag';

interface FieldEditCardProps {
  label: string;
  gmOnly: boolean;
  /** The id of the field's one box; left out for a field of several boxes or none. */
  boxId?: string;
  children: ReactNode;
}

const LABEL = 'flex-1 min-w-0 text-sm text-stone-gray';

export const FieldEditCard: React.FC<FieldEditCardProps> = ({ label, gmOnly, boxId, children }) => {
  const labelId = useId();
  const grouped = boxId === undefined;
  return (
    <div
      role={grouped ? 'group' : undefined}
      aria-labelledby={grouped ? labelId : undefined}
      className="min-w-0 space-y-2 bg-ink/5 border border-moss-green/20 rounded-lg p-3"
    >
      <div className="flex flex-wrap items-start gap-2">
        {grouped ? <span id={labelId} className={LABEL}>{label}</span> : <label htmlFor={boxId} className={LABEL}>{label}</label>}
        {gmOnly && <GmOnlyTag />}
      </div>
      {children}
    </div>
  );
};
