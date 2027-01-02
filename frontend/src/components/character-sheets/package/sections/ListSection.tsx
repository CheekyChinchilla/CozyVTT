/**
 * A list of an installed game system's sheet, drawn by the Flexible sheet's
 * list: a stored entry is an id, a text and, in a list with checkboxes, a
 * tick, which is the Flexible list's entry. An empty one says so in words
 * of its own: the sheet is read-only. An entry with no text is left
 * out; entries are told apart by their place, so two with one id are both
 * drawn.
 */

import React from 'react';
import type { PackageListSection } from '@/utils/rules/packageDefinition';
import type { ListSection as FlexibleListSection } from '@/types/flexible-character-sheet';
import { ListDisplay } from '../../flexible/components/sections/ListDisplay';
import { ownKeys, type SheetReading } from '../sheetValues';
import { SectionFrame } from './SectionFrame';

function itemsOf(section: PackageListSection, stored: unknown): FlexibleListSection['items'] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((entry: unknown, index) => {
    const parts = ownKeys(entry);
    const text = parts.get('text');
    if (typeof text !== 'string') return [];
    const id = String(index);
    return [section.checkable === true ? { id, text, checked: parts.get('checked') === true } : { id, text }];
  });
}

export const ListSection: React.FC<{ section: PackageListSection; reading: SheetReading }> = ({ section, reading }) => (
  <SectionFrame title={section.title} gmOnly={section.gmOnly === true}>
    <ListDisplay
      section={{ id: section.id, title: section.title, type: 'list', items: itemsOf(section, reading.stored.get(section.id)) }}
      called={section.title}
      emptyText="Nothing listed yet."
    />
  </SectionFrame>
);
