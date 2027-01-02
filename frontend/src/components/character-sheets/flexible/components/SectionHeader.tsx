/**
 * Section Header Component
 */

import React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

interface SectionHeaderProps {
  title: string;
  /** Its name for its button, told apart from another of the same name. */
  called?: string;
  isCollapsed?: boolean;
  onToggle?: () => void;
  showToggle?: boolean;
  /** The id of the section's body, which the button opens. */
  controls?: string;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  called = title,
  isCollapsed = false,
  onToggle,
  showToggle = true,
  controls,
}) => {
  return (
    <div
      className={`flex items-center justify-between p-3 border-b border-moss-green/20 ${
        showToggle && onToggle ? 'cursor-pointer hover:bg-moss-green/5 transition-colors' : ''
      }`}
      onClick={showToggle && onToggle ? onToggle : undefined}
    >
      <h3 className="text-lg font-semibold text-brand-ink">{title}</h3>
      {showToggle && onToggle && (
        <button
          type="button"
          className="p-1 rounded-sm hover:bg-moss-green/10 transition-colors"
          aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${called} section`}
          aria-expanded={!isCollapsed}
          aria-controls={controls}
        >
          {isCollapsed ? (
            <ChevronDown className="w-5 h-5 text-brand-ink" />
          ) : (
            <ChevronUp className="w-5 h-5 text-brand-ink" />
          )}
        </button>
      )}
    </div>
  );
};
