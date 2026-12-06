/**
 * A long text section of an installed game system's sheet editor: a box of
 * several lines named by the section's title, whose text is stored as it is
 * typed and shown as plain text, never as formatting.
 */

import React from 'react';
import type { PackageLongTextSection } from '@/utils/rules/packageDefinition';
import { SHEET_LONG_TEXT_MAX } from '@/constants/sheetLimits';
import { storedText } from '../sheetValues';
import type { SheetEditing } from '../sheetEdits';
import { BOX } from '../editorBoxes';
import { SectionFrame } from './SectionFrame';

export const LongTextSectionEditor: React.FC<{ section: PackageLongTextSection; editing: SheetEditing }> = ({ section, editing }) => (
  <SectionFrame title={section.title} gmOnly={section.gmOnly === true}>
    <div className="p-4">
      <textarea
        aria-label={section.title}
        rows={6}
        value={storedText(editing.reading.stored.get(section.id))}
        maxLength={SHEET_LONG_TEXT_MAX}
        onChange={(event) => {
          const text = event.target.value;
          editing.change(section.id, () => text);
        }}
        className={`${BOX} resize-y`}
      />
    </div>
  </SectionFrame>
);
