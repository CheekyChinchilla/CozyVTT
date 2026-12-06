/**
 * The mark on a part of an installed game system's sheet that is for the GM
 * alone: drawn only for a reader the server sent that part to.
 */

import React from 'react';

export const GmOnlyTag: React.FC = () => (
  <span className="inline-block text-xs font-semibold uppercase tracking-wide text-warning-ink bg-warning/10 border border-warning/30 rounded-sm px-1.5 py-0.5">
    GM only
  </span>
);
