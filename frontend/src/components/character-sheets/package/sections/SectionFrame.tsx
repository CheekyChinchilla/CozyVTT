/**
 * A section of an installed game system's sheet: a titled box, named by its
 * title for a screen reader, with the GM-only mark under the title for a
 * section that is for the GM alone. The title is the Flexible sheet's.
 */

import React, { type ReactNode } from 'react';
import { SectionHeader } from '../../flexible/components/SectionHeader';
import { GmOnlyTag } from '../GmOnlyTag';

interface SectionFrameProps {
  title: string;
  gmOnly: boolean;
  children: ReactNode;
}

export const SectionFrame: React.FC<SectionFrameProps> = ({ title, gmOnly, children }) => (
  <section aria-label={title} className="bg-paper border border-ink/10 rounded-cozy shadow-lg overflow-hidden">
    <SectionHeader title={title} showToggle={false} />
    {gmOnly && (
      <div className="px-4 pt-3">
        <GmOnlyTag />
      </div>
    )}
    {children}
  </section>
);
