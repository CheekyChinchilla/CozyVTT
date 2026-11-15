/** A checkbox of an installed game system's sheet as it reads: ticked or not, in words beside the mark. */

import React from 'react';
import { CheckCircle2, Circle } from 'lucide-react';

export const Ticked: React.FC<{ ticked: boolean }> = ({ ticked }) => (
  <span className="inline-flex items-center gap-1.5 text-base text-ink">
    {ticked
      ? <CheckCircle2 className="w-5 h-5 shrink-0 text-brand-ink" aria-hidden="true" />
      : <Circle className="w-5 h-5 shrink-0 text-stone-gray" aria-hidden="true" />}
    {ticked ? 'Yes' : 'No'}
  </span>
);
