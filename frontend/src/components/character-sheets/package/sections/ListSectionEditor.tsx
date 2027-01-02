/**
 * A list of an installed game system's sheet editor, edited by the Flexible
 * sheet's list editor, whose entry is the one a package list stores: an id,
 * a text and, in a list with checkboxes, a tick. It holds as many entries
 * as a sheet's list keeps. The stored list is written again only once it
 * is edited.
 */

import React from 'react';
import type { PackageListSection } from '@/utils/rules/packageDefinition';
import { SHEET_LIST_MAX } from '@/constants/sheetLimits';
import { ListEditor } from '../../flexible/components/sections/ListEditor';
import { listItems, storedItems, type SheetEditing } from '../sheetEdits';
import { SectionFrame } from './SectionFrame';

export const ListSectionEditor: React.FC<{ section: PackageListSection; editing: SheetEditing }> = ({ section, editing }) => {
  const checkable = section.checkable === true;
  const items = listItems(editing.reading.stored.get(section.id), checkable);
  return (
    <SectionFrame title={section.title} gmOnly={section.gmOnly === true}>
      <ListEditor
        called={section.title}
        section={{ id: section.id, title: section.title, type: 'list', items }}
        checkable={checkable}
        max={SHEET_LIST_MAX}
        onUpdate={(updates) => {
          const next = updates.items;
          if (next !== undefined) editing.change(section.id, () => storedItems(next, checkable));
        }}
      />
    </SectionFrame>
  );
};
