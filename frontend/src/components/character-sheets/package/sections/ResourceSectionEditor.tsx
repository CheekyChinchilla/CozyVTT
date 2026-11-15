/** A resource section of an installed game system's sheet editor: the parts of it the sheet stores. */

import React from 'react';
import type { PackageResourceSection } from '@/utils/rules/packageDefinition';
import { ResourceInputs } from '../ResourceInputs';
import type { SheetEditing } from '../sheetEdits';
import { SectionFrame } from './SectionFrame';

export const ResourceSectionEditor: React.FC<{ section: PackageResourceSection; editing: SheetEditing }> = ({ section, editing }) => (
  <SectionFrame title={section.title} gmOnly={section.gmOnly === true}>
    <div className="p-4">
      <ResourceInputs resource={section} label={section.title} editing={editing} />
    </div>
  </SectionFrame>
);
