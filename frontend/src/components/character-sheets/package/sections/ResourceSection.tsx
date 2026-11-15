/** A resource section of an installed game system's sheet. */

import React from 'react';
import type { PackageResourceSection } from '@/utils/rules/packageDefinition';
import type { SheetReading } from '../sheetValues';
import { ResourceReadout } from '../ResourceReadout';
import { SectionFrame } from './SectionFrame';

export const ResourceSection: React.FC<{ section: PackageResourceSection; reading: SheetReading }> = ({ section, reading }) => (
  <SectionFrame title={section.title} gmOnly={section.gmOnly === true}>
    <div className="p-4">
      <ResourceReadout resource={section} reading={reading} />
    </div>
  </SectionFrame>
);
