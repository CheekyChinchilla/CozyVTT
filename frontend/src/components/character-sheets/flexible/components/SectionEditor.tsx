/**
 * Section Editor Wrapper Component
 */

import React from 'react';
import { GripVertical, Trash2 } from 'lucide-react';
import type { FlexibleSection } from '../../../../types/flexible-character-sheet';
import { SHEET_NAME_MAX } from '@/constants/sheetLimits';
import type { DragGrip } from './DragEntry';

interface SectionEditorProps {
  section: FlexibleSection;
  /** Its name for its controls, told apart from another of the same name. */
  called: string;
  /** Which of the sheet's sections it is, from 1. */
  place: number;
  onUpdate: (updates: Partial<FlexibleSection>) => void;
  onRemove: () => void;
  /** The grip a finger drags the section by (DragEntry). */
  grip: DragGrip;
  children: React.ReactNode;
}

export const SectionEditor: React.FC<SectionEditorProps> = ({
  section,
  called,
  place,
  onUpdate,
  onRemove,
  grip,
  children,
}) => {
  const updateTitle = (title: string) => {
    onUpdate({ title });
  };

  return (
    // A group of its own, as two sections may hold an entry of one name.
    <div role="group" aria-label={`Section ${called}`} className="bg-paper border border-ink/10 rounded-cozy shadow-lg overflow-hidden group">
      {/* Header with drag handle and delete */}
      <div className="flex items-center gap-3 p-3 border-b border-moss-green/20 bg-moss-green/5">
        <div
          data-drag-grip
          onPointerDown={grip.onPointerDown}
          className={`shrink-0 touch-target inline-flex items-center justify-center cursor-grab active:cursor-grabbing ${grip.className}`}
        >
          <GripVertical className="w-5 h-5 text-stone-gray" />
        </div>

        <input
          type="text"
          aria-label={`Section title, section ${place}`}
          value={section.title}
          onChange={(e) => updateTitle(e.target.value)}
          maxLength={SHEET_NAME_MAX}
          className="min-w-0 flex-1 text-lg font-semibold bg-transparent field-line text-brand-ink"
          placeholder="Section title"
        />

        <button
          onClick={onRemove}
          // Shown where nothing can hover, such as a phone, where a finger
          // never brings it up.
          className="shrink-0 touch-target inline-flex items-center justify-center p-2 rounded-sm bg-danger/10 text-danger-ink opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity hover:bg-danger/15"
          title="Remove section"
          aria-label={`Remove section ${called}`}
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Section content */}
      <div>{children}</div>
    </div>
  );
};
