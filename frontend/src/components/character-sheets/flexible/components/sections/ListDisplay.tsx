/**
 * List Display Component
 */

import React from 'react';
import { CheckCircle2, Circle } from 'lucide-react';
import type { ListSection } from '../../../../../types/flexible-character-sheet';

interface ListDisplayProps {
  section: ListSection;
  /** What an empty list says; the Flexible sheet's words where none is given. */
  emptyText?: string;
}

export const ListDisplay: React.FC<ListDisplayProps> = ({
  section,
  emptyText = 'No items in this list. Switch to edit mode to add items.',
}) => {
  if (section.items.length === 0) {
    return (
      <div className="p-4 text-center text-stone-gray">
        {emptyText}
      </div>
    );
  }

  return (
    <div className="p-4">
      <ul className="space-y-2">
        {section.items.map((item) => (
          <li
            key={item.id}
            className="flex items-start gap-3 p-2 hover:bg-ink/10 rounded-sm transition-colors"
          >
            {/* TODO(ui): the tick is an icon alone, so a screen reader reads a ticked
                and an unticked entry the same; it should say which, as visually
                hidden text beside the icon (or the entry as a read-only checkbox). */}
            {item.checked !== undefined && (
              <div className="shrink-0 mt-0.5">
                {item.checked ? (
                  <CheckCircle2 className="w-5 h-5 text-brand-ink" />
                ) : (
                  <Circle className="w-5 h-5 text-stone-gray" />
                )}
              </div>
            )}
            <span className="text-warm-gray flex-1">{item.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
