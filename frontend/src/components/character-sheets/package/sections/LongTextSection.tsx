/**
 * A long text section of an installed game system's sheet: its text as it
 * was written, its line breaks kept, and never read as formatting.
 */

import React from 'react';
import type { PackageLongTextSection } from '@/utils/rules/packageDefinition';
import { storedText, type SheetReading } from '../sheetValues';
import { SectionFrame } from './SectionFrame';

export const LongTextSection: React.FC<{ section: PackageLongTextSection; reading: SheetReading }> = ({ section, reading }) => {
  const text = storedText(reading.stored.get(section.id));
  return (
    <SectionFrame title={section.title} gmOnly={section.gmOnly === true}>
      {text.trim() === '' ? (
        <p className="p-4 text-center text-stone-gray">Nothing written yet.</p>
      ) : (
        <p className="p-4 whitespace-pre-wrap text-warm-gray leading-relaxed">{text}</p>
      )}
    </SectionFrame>
  );
};
