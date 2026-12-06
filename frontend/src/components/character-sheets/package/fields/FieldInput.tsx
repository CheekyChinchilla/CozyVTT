/**
 * A field of a group on an installed game system's sheet editor, by its
 * type. A value a formula works out is read out as the view shows it,
 * following what is typed, and has no box: the server works it out again
 * and stores none.
 */

import React, { useId, type ReactNode } from 'react';
import type { PackageField } from '@/utils/rules/packageDefinition';
import type { SheetEditing } from '../sheetEdits';
import { FieldEditCard } from './FieldEditCard';
import { ComputedFieldDisplay } from './ComputedFieldDisplay';
import { TextFieldInput } from './TextFieldInput';
import { LongTextFieldInput } from './LongTextFieldInput';
import { NumberFieldInput } from './NumberFieldInput';
import { BooleanFieldInput } from './BooleanFieldInput';
import { SelectFieldInput } from './SelectFieldInput';
import { ResourceFieldInput } from './ResourceFieldInput';

/** The field's box, and whether its label names that one box. */
function boxOf(field: PackageField, editing: SheetEditing, boxId: string): { box: ReactNode; labelsBox: boolean } {
  switch (field.type) {
    case 'text': return { box: <TextFieldInput field={field} editing={editing} boxId={boxId} />, labelsBox: true };
    case 'longtext': return { box: <LongTextFieldInput field={field} editing={editing} boxId={boxId} />, labelsBox: true };
    case 'number': return { box: <NumberFieldInput field={field} editing={editing} boxId={boxId} />, labelsBox: true };
    case 'boolean': return { box: <BooleanFieldInput field={field} editing={editing} boxId={boxId} />, labelsBox: true };
    case 'select': return { box: <SelectFieldInput field={field} editing={editing} boxId={boxId} />, labelsBox: true };
    case 'resource': return { box: <ResourceFieldInput field={field} editing={editing} />, labelsBox: false };
    case 'computed': return { box: <ComputedFieldDisplay field={field} reading={editing.reading} />, labelsBox: false };
    default: return { box: null, labelsBox: false };
  }
}

export const FieldInput: React.FC<{ field: PackageField; editing: SheetEditing }> = ({ field, editing }) => {
  const boxId = useId();
  const { box, labelsBox } = boxOf(field, editing, boxId);
  return (
    <FieldEditCard label={field.label} gmOnly={field.gmOnly === true} boxId={labelsBox ? boxId : undefined}>
      {box}
    </FieldEditCard>
  );
};
