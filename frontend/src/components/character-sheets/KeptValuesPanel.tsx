/**
 * The box a sheet shows values it keeps for reference in: a title with the
 * archive mark, a sentence saying what they are, and the values beneath.
 * Read-only by its look: nothing in it is a control.
 *
 * The Horror d100 sheet's original values (horror-d100/components/
 * OriginalValues.tsx) and a package sheet's values no longer on the sheet
 * (package/RetiredValues.tsx) are drawn in it.
 */

import React, { type ReactNode } from 'react';
import { Archive } from 'lucide-react';

interface KeptValuesPanelProps {
  /** What the box is called, and the name a screen reader gives it. */
  title: string;
  /** What the values are. */
  description: ReactNode;
  children: ReactNode;
}

export const KeptValuesPanel: React.FC<KeptValuesPanelProps> = ({ title, description, children }) => (
  <section aria-label={title} className="bg-ink/5 border border-ink/20 rounded-lg p-4 space-y-4">
    <div>
      <h3 className="text-lg font-bold text-ink flex items-center space-x-2">
        <Archive className="w-5 h-5 text-ink-secondary" />
        <span>{title}</span>
      </h3>
      <p className="text-sm text-ink-secondary mt-1">{description}</p>
    </div>
    {children}
  </section>
);

export default KeptValuesPanel;
