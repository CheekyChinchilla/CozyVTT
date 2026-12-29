/**
 * Flexible Character Sheet Edit
 */

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Save, X, Plus, User, Upload } from 'lucide-react';
import { Reorder } from 'framer-motion';
import type { Character } from '../../../types';
import type { FlexibleSection, SectionTemplate } from '../../../types/flexible-character-sheet';
import { initializeFlexibleData } from './utils/section-helpers';
import { SectionEditor } from './components/SectionEditor';
import { DragEntry, type DragGrip } from './components/DragEntry';
import { AddSectionMenu } from './components/AddSectionMenu';
import { StatsEditor } from './components/sections/StatsEditor';
import { ListEditor } from './components/sections/ListEditor';
import { TextEditor } from './components/sections/TextEditor';
import { TableEditor } from './components/sections/TableEditor';
import { useServerConfigQuery } from '@/hooks/queries';
import { tokenPictureProblem, uploadTokenPicture } from '@/utils/tokenPicture';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import type { CharacterData } from '@/types';
import Button from '@/components/ui/Button';
import { FLEXIBLE_MAX_SECTIONS } from '@/constants/sheetLimits';
import ListLimitNote, { ADD_BUTTON_OFF, listIsFull } from '../ListLimitNote';
import PortraitNotes from '../PortraitNotes';
import PortraitPicker from '../PortraitPicker';
import { namesApart } from '@/utils/namesApart';

/** What the controls of a section with no title call it. */
const SECTION_NAMES: Record<FlexibleSection['type'], string> = { stats: 'Stats', list: 'List', text: 'Text', table: 'Table' };

interface FlexibleCharacterSheetEditProps {
  character: Character;
  onSave: (data: CharacterData, showToast?: boolean, tokenImageUrl?: string) => Promise<void>;
  onCancel: () => void;
  /** Whether to offer a token picture to upload; see CharacterSheetProps. */
  allowTokenPicture?: boolean;
  /** Told whenever the sheet gains or loses unsaved changes. */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Called once a save has gone through and nothing was changed while it was
   * in flight, so its host can close the editor. Otherwise the editor stays
   * open with those changes.
   */
  onDone?: () => void;
}

export const FlexibleCharacterSheetEdit: React.FC<FlexibleCharacterSheetEditProps> = ({
  character,
  onSave,
  onCancel,
  onDirtyChange,
  onDone,
  allowTokenPicture = true,
}) => {
  const initialData = initializeFlexibleData(character.data);
  const [sections, setSections] = useState<FlexibleSection[]>(initialData.sections || []);
  // Whatever the sheet stores beside its sections, from an import or a program
  // using the API, goes back with every save. Saving only the sections dropped
  // it the first time the sheet was saved.
  const [storedBeside] = useState<Record<string, unknown>>(() => {
    const stored: unknown = character.data;
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
    const { sections: _sections, ...rest } = stored as Record<string, unknown>;
    return rest;
  });
  // What the sections were when last saved, or opened. Changes are measured
  // against it.
  const [cleanSections, setCleanSections] = useState(() => JSON.stringify(sections));
  // Always the current sections, for reading once a save has finished.
  const latestSectionsRef = useRef(sections);
  latestSectionsRef.current = sections;
  const [isSaving, setIsSaving] = useState(false);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const addMenuId = useId();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [tokenImageFile, setTokenImageFile] = useState<File | null>(null);
  const [tokenImagePreview, setTokenImagePreview] = useState<string | null>(
    character.tokenImageUrl
  );
  const [tokenError, setTokenError] = useState<string>('');
  const latestPictureRef = useRef(tokenImageFile);
  latestPictureRef.current = tokenImageFile;
  const { data: serverConfig } = useServerConfigQuery();

  // Unsaved means the sections differ from what the sheet opened with, or a
  // new token picture is waiting to be uploaded.
  const dirtyRef = useRef(false);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  // As the change is drawn, as in useSheetChanges.
  useLayoutEffect(() => {
    const dirty = tokenImageFile !== null || JSON.stringify(sections) !== cleanSections;
    if (dirty !== dirtyRef.current) {
      dirtyRef.current = dirty;
      onDirtyChangeRef.current?.(dirty);
    }
  }, [sections, tokenImageFile, cleanSections]);
  // The editor closes once a save is done or the edits are discarded; either
  // way nothing it held is waiting any more.
  useEffect(() => () => {
    if (dirtyRef.current) onDirtyChangeRef.current?.(false);
  }, []);

  // Handle token image upload
  const handleTokenImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const problem = tokenPictureProblem(file, serverConfig);
      if (problem) {
        setTokenError(problem);
        return;
      }
      setTokenImageFile(file);
      setTokenError('');
      const reader = new FileReader();
      reader.onloadend = () => {
        setTokenImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSave = async () => {
    const savedSections = sections;
    const uploadedPicture = tokenImageFile;
    setIsSaving(true);
    try {
      // Upload token image if a new one was selected
      let newTokenImageUrl: string | undefined = undefined;
      if (tokenImageFile) {
        try {
          newTokenImageUrl = await uploadTokenPicture(tokenImageFile, character.name, character.campaignId);
        } catch (uploadError: unknown) {
          console.error('Error uploading token image:', errorSummary(uploadError));
          setTokenError(apiErrorMessage(uploadError) || 'Failed to upload token image. Try again.');
          setIsSaving(false);
          return;
        }
      }

      await onSave({ ...storedBeside, sections: savedSections } as CharacterData, true, newTokenImageUrl);

      // A picture that went up with this save is on the character now. Leave
      // the editor only if nothing else was changed while the save was in
      // flight; otherwise stay with those changes, still unsaved.
      const saved = JSON.stringify(savedSections);
      setCleanSections(saved);
      if (uploadedPicture) {
        setTokenImageFile((current) => (current === uploadedPicture ? null : current));
      }
      const changedMeanwhile =
        JSON.stringify(latestSectionsRef.current) !== saved || latestPictureRef.current !== uploadedPicture;
      if (!changedMeanwhile) onDone?.();
    } catch (error) {
      // Whoever hosts the sheet says why; the sections stay as typed.
      console.error('Error saving character:', errorSummary(error));
    } finally {
      setIsSaving(false);
    }
  };

  // The server keeps at most FLEXIBLE_MAX_SECTIONS sections on a sheet, so
  // Add Section turns off there.
  const sectionsFull = listIsFull(sections, FLEXIBLE_MAX_SECTIONS);
  const addSection = (template: SectionTemplate) => {
    if (sectionsFull) return;
    const newSection = template.create();
    setSections([...sections, newSection]);
    setShowAddMenu(false);
  };

  const removeSection = (sectionId: string) => {
    setSections(sections.filter((s) => s.id !== sectionId));
  };

  const updateSection = (sectionId: string, updates: Partial<FlexibleSection>) => {
    setSections(
      sections.map((s) => (s.id === sectionId ? { ...s, ...updates } as FlexibleSection : s))
    );
  };

  const sectionNames = namesApart(sections.map((section) => section.title.trim() || SECTION_NAMES[section.type]));
  const renderSectionEditor = (section: FlexibleSection, place: number, grip: DragGrip) => {
    let editor: React.ReactNode;

    switch (section.type) {
      case 'stats':
        editor = <StatsEditor section={section} called={sectionNames[place - 1]} onUpdate={(updates) => updateSection(section.id, updates)} />;
        break;
      case 'list':
        editor = <ListEditor section={section} called={sectionNames[place - 1]} onUpdate={(updates) => updateSection(section.id, updates)} />;
        break;
      case 'text':
        editor = <TextEditor section={section} called={sectionNames[place - 1]} onUpdate={(updates) => updateSection(section.id, updates)} />;
        break;
      case 'table':
        editor = <TableEditor section={section} called={sectionNames[place - 1]} onUpdate={(updates) => updateSection(section.id, updates)} />;
        break;
    }

    return (
      <SectionEditor
        key={section.id}
        section={section}
        called={sectionNames[place - 1]}
        place={place}
        onUpdate={(updates) => updateSection(section.id, updates)}
        onRemove={() => removeSection(section.id)}
        grip={grip}
      >
        {editor}
      </SectionEditor>
    );
  };

  return (
    <div className="bg-paper border border-ink/10 rounded-cozy shadow-lg p-3 sm:p-6">
      {/* Header with Save/Cancel, which go under the name where the row is
          too narrow for both */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-moss-green/20 mb-6">
        <div className="flex items-center gap-4 min-w-0">
          {/* Token Image Upload, as wide as the portrait so its caption wraps
              under it */}
          {allowTokenPicture && (
          <div className="relative group w-16 shrink-0">
            <PortraitPicker inputId="token-upload-flexible" onChange={handleTokenImageChange} disabled={isSaving} labelClassName="cursor-pointer block relative">
              {tokenImagePreview ? (
                <img
                  src={tokenImagePreview}
                  alt={character.name}
                  className="w-16 h-16 rounded-full border-2 border-moss-green/30 object-cover"
                />
              ) : (
                <div className="w-16 h-16 rounded-full border-2 border-moss-green/30 bg-moss-green/10 flex items-center justify-center">
                  <User className="w-8 h-8 text-brand-ink/40" />
                </div>
              )}
              <div className="absolute inset-0 rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <Upload className="w-6 h-6 text-white" />
              </div>
            </PortraitPicker>
            <PortraitNotes error={tokenError} personal={!character.campaignId} errorClassName="text-danger-ink" noteClassName="text-warning-ink" />
          </div>
          )}

          <div>
            <h2 className="text-2xl font-bold text-brand-ink">
              Editing: {character.name}
            </h2>
            <p className="text-sm text-stone-gray">
              Drag sections to reorder • Add, edit, or remove sections
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button onClick={handleSave} disabled={isSaving} icon={Save}>
            {isSaving ? 'Saving...' : 'Save'}
          </Button>
          <button
            onClick={onCancel}
            className="flex items-center gap-2 px-4 py-2 bg-stone-gray/10 text-stone-gray rounded-lg hover:bg-stone-gray/20 hover:text-ink transition-colors"
          >
            <X className="w-4 h-4" />
            Cancel
          </button>
        </div>
      </div>

      {/* Reorderable Sections */}
      {sections.length > 0 ? (
        <Reorder.Group axis="y" values={sections} onReorder={setSections} className="space-y-4 mb-4">
          {sections.map((section, index) => (
            <DragEntry key={section.id} value={section}>
              {(grip) => renderSectionEditor(section, index + 1, grip)}
            </DragEntry>
          ))}
        </Reorder.Group>
      ) : (
        <div className="text-center py-12 mb-4">
          <p className="text-stone-gray mb-2">No sections yet.</p>
          <p className="text-sm text-stone-gray">Click "Add Section" below to get started.</p>
        </div>
      )}

      {/* Add Section Button */}
      <div className="relative">
        <button
          ref={addButtonRef}
          onClick={() => setShowAddMenu(!showAddMenu)}
          disabled={sectionsFull}
          aria-expanded={showAddMenu && !sectionsFull}
          aria-controls={addMenuId}
          className={`flex items-center gap-2 px-4 py-2 bg-moss-green/10 text-brand-ink rounded-lg hover:bg-moss-green/15 transition-colors w-full justify-center ${ADD_BUTTON_OFF}`}
        >
          <Plus className="w-4 h-4" />
          Add Section
        </button>
        {showAddMenu && !sectionsFull && <AddSectionMenu id={addMenuId} toggleRef={addButtonRef} onSelect={addSection} onClose={() => setShowAddMenu(false)} />}
        <ListLimitNote full={sectionsFull} max={FLEXIBLE_MAX_SECTIONS} />
      </div>
    </div>
  );
};
