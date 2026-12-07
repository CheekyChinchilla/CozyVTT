/**
 * List Display Component
 */

import React, { useId } from 'react';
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
  const idPrefix = useId();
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
        {section.items.map((item, index) => {
          const textId = `${idPrefix}-entry-${index}`;
          return (
            <li
              key={item.id}
              className="flex items-start gap-3 p-2 hover:bg-ink/10 rounded-sm transition-colors"
            >
              {/* A tick is read as a checkbox named by the entry's words; it is changed in the editor. */}
              {item.checked !== undefined && (
                <span
                  role="checkbox"
                  aria-checked={item.checked}
                  aria-readonly="true"
                  aria-labelledby={textId}
                  className="shrink-0 mt-0.5"
                >
                  {item.checked ? (
                    <CheckCircle2 className="w-5 h-5 text-brand-ink" aria-hidden="true" />
                  ) : (
                    <Circle className="w-5 h-5 text-stone-gray" aria-hidden="true" />
                  )}
                </span>
              )}
              <span id={textId} className="text-warm-gray flex-1">{item.text}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
