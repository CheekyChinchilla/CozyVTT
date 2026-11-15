/**
 * One field of a group on an installed game system's sheet: its label, its
 * value under it, and the GM-only mark beside the label for a field that is
 * for the GM alone. A term and its description, so the label is what a
 * screen reader names the value by.
 */

import React, { type ReactNode } from 'react';
import { GmOnlyTag } from '../GmOnlyTag';

interface FieldCardProps {
  label: string;
  gmOnly: boolean;
  children: ReactNode;
}

export const FieldCard: React.FC<FieldCardProps> = ({ label, gmOnly, children }) => (
  <div className="min-w-0 flex flex-wrap items-start gap-x-2 gap-y-1 bg-ink/5 border border-moss-green/20 rounded-lg p-3">
    <dt className="flex-1 min-w-0 text-sm text-stone-gray">{label}</dt>
    {/* Read straight after the label; drawn on a line of its own under the label and the mark. */}
    <dd className="order-last basis-full min-w-0">{children}</dd>
    {gmOnly && (
      <dd className="shrink-0">
        <GmOnlyTag />
      </dd>
    )}
  </div>
);
