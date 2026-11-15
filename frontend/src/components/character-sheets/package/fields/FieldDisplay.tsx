/** A field of a group on an installed game system's sheet, drawn by its type. */

import React from 'react';
import type { PackageField } from '@/utils/rules/packageDefinition';
import type { SheetReading } from '../sheetValues';
import { FieldCard } from './FieldCard';
import { TextFieldDisplay } from './TextFieldDisplay';
import { LongTextFieldDisplay } from './LongTextFieldDisplay';
import { NumberFieldDisplay } from './NumberFieldDisplay';
import { BooleanFieldDisplay } from './BooleanFieldDisplay';
import { SelectFieldDisplay } from './SelectFieldDisplay';
import { ComputedFieldDisplay } from './ComputedFieldDisplay';
import { ResourceFieldDisplay } from './ResourceFieldDisplay';

function valueOf(field: PackageField, reading: SheetReading) {
  switch (field.type) {
    case 'text': return <TextFieldDisplay field={field} reading={reading} />;
    case 'longtext': return <LongTextFieldDisplay field={field} reading={reading} />;
    case 'number': return <NumberFieldDisplay field={field} reading={reading} />;
    case 'boolean': return <BooleanFieldDisplay field={field} reading={reading} />;
    case 'select': return <SelectFieldDisplay field={field} reading={reading} />;
    case 'computed': return <ComputedFieldDisplay field={field} reading={reading} />;
    case 'resource': return <ResourceFieldDisplay field={field} reading={reading} />;
    default: return null;
  }
}

export const FieldDisplay: React.FC<{ field: PackageField; reading: SheetReading }> = ({ field, reading }) => (
  <FieldCard label={field.label} gmOnly={field.gmOnly === true}>
    {valueOf(field, reading)}
  </FieldCard>
);
