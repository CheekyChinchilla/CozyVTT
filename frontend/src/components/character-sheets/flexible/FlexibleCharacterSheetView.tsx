/**
 * Flexible Character Sheet View
 */

import React, { useId, useState } from 'react';
import { Edit, User } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import type { Character } from '../../../types';
import type { FlexibleSection } from '../../../types/flexible-character-sheet';
import { initializeFlexibleData, sectionCalled } from './utils/section-helpers';
import { SectionHeader } from './components/SectionHeader';
import { StatsDisplay } from './components/sections/StatsDisplay';
import { ListDisplay } from './components/sections/ListDisplay';
import { TextDisplay } from './components/sections/TextDisplay';
import { TableDisplay } from './components/sections/TableDisplay';
import Button from '@/components/ui/Button';
import { namesApart } from '@/utils/namesApart';

interface FlexibleCharacterSheetViewProps {
  character: Character;
  onEdit?: () => void;
  /** The Edit button, which has the keyboard once the editor closes. */
  editRef?: React.Ref<HTMLButtonElement>;
  /** The line under the character's name. */
  subtitle?: string;
}

export const FlexibleCharacterSheetView: React.FC<FlexibleCharacterSheetViewProps> = ({
  character,
  onEdit,
  editRef,
  subtitle = 'Flexible Character Sheet',
}) => {
  const data = initializeFlexibleData(character.data);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  // Each section's button names its body by an id made from this.
  const bodyId = useId();

  const toggleSection = (sectionId: string) => {
    const newCollapsed = new Set(collapsedSections);
    if (newCollapsed.has(sectionId)) {
      newCollapsed.delete(sectionId);
    } else {
      newCollapsed.add(sectionId);
    }
    setCollapsedSections(newCollapsed);
  };

  const sectionNames = namesApart(data.sections.map(sectionCalled));
  const renderSection = (section: FlexibleSection, index: number) => {
    const isCollapsed = collapsedSections.has(section.id);

    return (
      <div key={section.id} className="bg-paper border border-ink/10 rounded-cozy shadow-lg overflow-hidden">
        <SectionHeader
          title={section.title}
          called={sectionNames[index]}
          isCollapsed={isCollapsed}
          onToggle={() => toggleSection(section.id)}
          controls={`${bodyId}-${index}`}
        />
        <AnimatePresence>
          {!isCollapsed && (
            <motion.div
              id={`${bodyId}-${index}`}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              {section.type === 'stats' && <StatsDisplay section={section} />}
              {section.type === 'list' && <ListDisplay section={section} called={sectionNames[index]} />}
              {section.type === 'text' && <TextDisplay section={section} />}
              {section.type === 'table' && <TableDisplay section={section} />}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  return (
    <div className="bg-paper border border-ink/10 rounded-cozy shadow-lg p-3 sm:p-6">
      {/* Header; Edit goes under the name where the row is too narrow for both */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-moss-green/20 mb-6">
        <div className="flex items-center gap-3 min-w-0">
          {character.tokenImageUrl ? (
            <img
              src={character.tokenImageUrl}
              alt={character.name}
              className="w-12 h-12 rounded-full border-2 border-moss-green/30 object-cover"
            />
          ) : (
            <div className="p-2 rounded-lg bg-moss-green/10">
              <User className="w-6 h-6 text-brand-ink" />
            </div>
          )}
          <div>
            <h2 className="text-2xl font-bold text-brand-ink">{character.name}</h2>
            <p className="text-sm text-stone-gray">{subtitle}</p>
          </div>
        </div>
        {onEdit && (
          <Button ref={editRef} onClick={onEdit} icon={Edit}>
            Edit
          </Button>
        )}
      </div>

      {/* Sections */}
      {data.sections.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-stone-gray mb-4">
            This character sheet has no sections yet.
          </p>
          {onEdit && (
            <Button onClick={onEdit}>
              Add Sections
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {data.sections.map(renderSection)}
        </div>
      )}
    </div>
  );
};
