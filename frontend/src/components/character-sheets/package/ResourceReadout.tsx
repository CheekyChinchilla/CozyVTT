/**
 * A resource of an installed game system's sheet, a field's or a
 * section's: its current value against its maximum, the shared bar, and
 * its temporary points where it has them.
 *
 * The temporary points are shown as stored. The maximum is the shared
 * rules' reading: the package's number, what its formula comes to, or the
 * number the sheet stores where the package gives none; the current value
 * is the number stored, or where none is that maximum, or 0 for a resource
 * that starts empty (currentOrMaximum),
 * as the server reads hit points for the roster and the token's bar.
 */

import React from 'react';
import type { PackageResourceField, PackageResourceSection } from '@/utils/rules/packageDefinition';
import { currentOrMaximum } from '@/utils/rules/hitPoints';
import { ResourceBar } from '../ResourceBar';
import { numberText, ownKeys, storedNumber, type SheetReading } from './sheetValues';

interface ResourceReadoutProps {
  resource: PackageResourceField | PackageResourceSection;
  reading: SheetReading;
}

export const ResourceReadout: React.FC<ResourceReadoutProps> = ({ resource, reading }) => {
  const parts = ownKeys(reading.stored.get(resource.id));
  const maximum = reading.values.maximum(resource.id);
  const current = currentOrMaximum(parts.get('current'), maximum, resource.starts);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-xl font-bold text-ink">{`${numberText(current)} / ${numberText(maximum)}`}</span>
        {resource.temporary === true && (
          <span className="text-sm text-ink-secondary">{`Temporary: ${numberText(storedNumber(parts.get('temporary')))}`}</span>
        )}
      </div>
      {current !== null && maximum !== null && maximum > 0 && (
        <ResourceBar value={current} of={maximum} fillClassName="bg-brand/50" borderClassName="border-ink/20" />
      )}
    </div>
  );
};
