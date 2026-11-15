/**
 * A group of fields on an installed game system's sheet editor, in the
 * columns the view lays it out in. A field for the GM alone is drawn only
 * for the campaign's GM, and a group none of whose fields is drawn is not
 * drawn.
 */

import React from 'react';
import type { PackageGroupSection } from '@/utils/rules/packageDefinition';
import type { SheetEditing } from '../sheetEdits';
import { FieldInput } from '../fields/FieldInput';
import { groupColumns } from './GroupSection';
import { SectionFrame } from './SectionFrame';

export const GroupEditor: React.FC<{ section: PackageGroupSection; editing: SheetEditing }> = ({ section, editing }) => {
  const fields = section.fields.filter(editing.reading.shown);
  if (fields.length === 0) return null;
  return (
    <SectionFrame title={section.title} gmOnly={false}>
      <div className={`p-4 grid gap-3 ${groupColumns(section.columns)}`}>
        {fields.map((field) => <FieldInput key={field.id} field={field} editing={editing} />)}
      </div>
    </SectionFrame>
  );
};
