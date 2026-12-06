/**
 * The boxes of a resource of an installed game system's sheet, a field's or
 * a section's: one for each part the sheet stores (packageResourceStores),
 * each a whole number from 0 up, the current value of hit points that go
 * below zero (`belowZero`) below it too. Its current value always; its maximum only
 * where the package gives none, and otherwise the package's number, or what
 * its formula comes to, read out beside the current value; its temporary
 * points where it has them. The shared bar shows how much is left. A current
 * value nothing is written in shows as the maximum, or 0 for a resource that
 * starts empty (currentOrMaximum), and stays unwritten until it is changed.
 */

import React from 'react';
import type { PackageResourceField, PackageResourceSection } from '@/utils/rules/packageDefinition';
import { PACKAGE_RESOURCE_PARTS, packageResourcePartBounds, packageResourceStores } from '@/utils/rules/packageSheet';
import { currentOrMaximum } from '@/utils/rules/hitPoints';
import { ResourceBar } from '../ResourceBar';
import { PackageNumberInput } from './PackageNumberInput';
import { numberText, ownKeys } from './sheetValues';
import { withKey, type SheetEditing } from './sheetEdits';
import { BOX } from './editorBoxes';

type ResourcePart = (typeof PACKAGE_RESOURCE_PARTS)[number];

const PART_WORDS: Readonly<Record<ResourcePart, string>> = { current: 'Current', maximum: 'Maximum', temporary: 'Temporary' };

interface ResourceInputsProps {
  resource: PackageResourceField | PackageResourceSection;
  /** The field's label or the section's title, which names each box with its part. */
  label: string;
  editing: SheetEditing;
}

export const ResourceInputs: React.FC<ResourceInputsProps> = ({ resource, label, editing }) => {
  const stores = packageResourceStores(resource);
  const parts = ownKeys(editing.reading.stored.get(resource.id));
  const maximum = editing.reading.values.maximum(resource.id);
  const current = currentOrMaximum(parts.get('current'), maximum, resource.starts);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        {PACKAGE_RESOURCE_PARTS.filter((part) => stores.has(part)).map((part) => (
          <div key={part} className="flex-1 min-w-24 space-y-1">
            <span aria-hidden="true" className="block text-xs text-stone-gray">{PART_WORDS[part]}</span>
            <PackageNumberInput
              aria-label={`${label}, ${part}`}
              value={part === 'current' ? current : parts.get(part)}
              bounds={packageResourcePartBounds(resource, part)}
              onChange={(next) => editing.change(resource.id, (stored) => withKey(stored, part, next))}
              className={BOX}
            />
          </div>
        ))}
        {!stores.has('maximum') && <span className="pb-2 text-base text-ink">{`of ${numberText(maximum)}`}</span>}
      </div>
      {current !== null && maximum !== null && maximum > 0 && (
        <ResourceBar value={current} of={maximum} fillClassName="bg-brand/50" borderClassName="border-ink/20" />
      )}
    </div>
  );
};
