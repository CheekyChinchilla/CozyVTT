/**
 * Import Character Modal
 *
 * Allows users to import characters from JSON files
 * with validation, preview, and name conflict handling.
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { Upload, AlertCircle, CheckCircle, FileText } from 'lucide-react';
import { fileNamesPackage, GAME_SYSTEMS_UNCHECKED, readJSONFile, validateImportedCharacter } from '@/utils/character-export';
import { fetchGameSystemsNow } from '@/hooks/queries';
import { queryClient } from '@/lib/queryClient';
import GameSystemBadge from '@/components/common/GameSystemBadge';
import type { SystemId } from '@/types';
import { Button, Modal } from '@/components/ui';
import KeptWhileSignedOut from '@/components/common/KeptWhileSignedOut';
import { apiErrorMessage, errorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import type { CharacterData } from '@/types';
import { canNamePackage } from '@/constants/game-systems';
import { packageRetiredEntries, packageSheetWithoutRetired } from '@/utils/rules/packageRetired';
import { SHEET_NAME_MAX, TEMPLATE_DESCRIPTION_MAX } from '@/constants/sheetLimits';

interface ImportCharacterModalProps {
  onClose: () => void;
  /** Creates the character or template, and answers its sheet as the server stored it: its record says what was kept off the sheet. */
  onImport: (data: {
    name: string;
    gameSystem: string | null;
    data: CharacterData;
    description?: string;
    /** The version of the package a file names, which labels the values the installed version has no place for. */
    packageVersion?: string;
  }) => Promise<unknown>;
  existingCharacterNames: string[];
  /**
   * What the JSON is being imported as.
   *
   * The file format is identical either way — a character export *is* a sheet
   * plus a game system, which is exactly what a template holds. This only
   * changes the wording and, for templates, offers a description field. It
   * means a sheet exported from one instance can be published as a template on
   * another.
   */
  mode?: 'character' | 'template';
}

export default function ImportCharacterModal({
  onClose,
  onImport,
  existingCharacterNames,
  mode = 'character',
}: ImportCharacterModalProps) {
  const isTemplate = mode === 'template';
  const noun = isTemplate ? 'Template' : 'Character';

  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<{
    name: string;
    gameSystem: SystemId | null;
    data: CharacterData;
  } | null>(null);
  const [nameConflict, setNameConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [packageVersion, setPackageVersion] = useState<string | undefined>(undefined);
  // How many values of the imported sheet the server kept off it, once it has imported one that had any.
  const [keptOff, setKeptOff] = useState<number | null>(null);
  const [importName, setImportName] = useState('');
  const [importDescription, setImportDescription] = useState('');
  // Counts the files chosen, so a file still being read when another is
  // chosen (a slow check of the server's game systems) changes nothing.
  const readCount = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadedTitleRef = useRef<HTMLHeadingElement>(null);

  // A read file takes the drop area away, and the focus with it where it was
  // on Choose File. The heading of what came takes it, and a control the user
  // has moved on to keeps it.
  const loaded = previewData !== null;
  useEffect(() => {
    const title = loadedTitleRef.current;
    const focused = document.activeElement;
    if (loaded && title && (focused === null || focused.contains(title))) title.focus();
  }, [loaded]);

  // The notice of what was kept off the sheet takes the preview away, and
  // Import with it. Close, the one control left, takes the focus Import had.
  const closeRef = useRef<HTMLButtonElement>(null);
  const told = keptOff !== null;
  useEffect(() => {
    const focused = document.activeElement;
    if (told && (focused === null || focused === document.body)) closeRef.current?.focus();
  }, [told]);

  // Handle file selection
  const handleFileSelect = async (selectedFile: File) => {
    const read = ++readCount.current;
    const current = () => read === readCount.current;
    setFile(selectedFile);
    setError(null);
    setPreviewData(null);
    setNameConflict(false);
    setNotice(null);
    setPackageVersion(undefined);

    try {
      setIsLoading(true);
      const jsonData = await readJSONFile(selectedFile);
      if (!current()) return;
      // A file of an installed package is read against the packages the
      // server lists now, so one installed, updated or disabled since the
      // list was fetched is answered as the server would. The app's own
      // client, as the list is held for the whole page. When the list
      // cannot be fetched, nothing is said about the package.
      if (fileNamesPackage(jsonData)) {
        const listed = await fetchGameSystemsNow(queryClient);
        if (!current()) return;
        if (!listed) {
          setError(GAME_SYSTEMS_UNCHECKED);
          return;
        }
      }
      const validation = validateImportedCharacter(jsonData);

      if (!validation.valid) {
        setError(validation.error || 'Invalid character data');
        return;
      }

      if (validation.character) {
        setPreviewData(validation.character);
        setNotice(validation.notice ?? null);
        setPackageVersion(validation.packageVersion);

        // Check for name conflict
        const characterName = validation.character.name;
        if (existingCharacterNames.includes(characterName)) {
          setNameConflict(true);
          setImportName(`${characterName} (Imported)`);
        } else {
          setImportName(characterName);
        }
      }
    } catch (err: unknown) {
      if (current()) setError(errorMessage(err) || 'Failed to read file');
    } finally {
      if (current()) setIsLoading(false);
    }
  };

  // Handle file input change
  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      handleFileSelect(selectedFile);
    }
  };

  // Handle drag and drop
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  // Not memoized: it reads the names in use as they are at the drop.
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) {
      handleFileSelect(droppedFile);
    }
  };

  // Handle import
  const handleImport = async () => {
    if (!previewData) return;

    try {
      setIsLoading(true);
      setError(null);

      const isPackage = canNamePackage(previewData.gameSystem);
      const created = await onImport({
        name: importName,
        gameSystem: previewData.gameSystem,
        // A package sheet's values no longer on the sheet are never stored from a file: they stay in the file.
        data: isPackage ? packageSheetWithoutRetired(previewData.data) : previewData.data,
        ...(isTemplate && importDescription.trim()
          ? { description: importDescription.trim() }
          : {}),
        ...(isPackage && packageVersion !== undefined ? { packageVersion } : {}),
      });

      // The server keeps what this server's version has no place for off the sheet, in its record: say how much.
      const kept = isPackage && created ? packageRetiredEntries(created).length : 0;
      if (kept > 0) setKeptOff(kept);
      else onClose();
    } catch (err: unknown) {
      if (saidByNotice(err)) return;
      setError(
        apiErrorMessage(err) ||
          errorMessage(err) ||
          `Failed to import ${noun.toLowerCase()}`
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isTemplate ? 'Import Template' : 'Import Character'}
      icon={Upload}
      size="lg"
      // Held only while an import is being sent; reading a file sends nothing.
      closeDisabled={isLoading && previewData !== null}
    >
        {isTemplate && !previewData && (
          <p className="text-sm text-ink-secondary mb-4">
            Any character JSON works here, including one exported from another CozyVTT
            instance. Publishing it as a template makes it available for everyone here to
            copy - the original character is not affected.
          </p>
        )}
        {/* File Upload Area */}
        {!previewData && (
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`
              border-2 border-dashed rounded-lg p-12 text-center transition-all cursor-pointer
              ${isDragging ? 'border-moss-green bg-moss-green/10' : 'border-moss-green/30 hover:border-moss-green/50'}
            `}
          >
            <Upload className="w-16 h-16 text-brand-ink mx-auto mb-4" />
            <h3 className="text-lg font-semibold text-ink mb-2">
              {isDragging ? 'Drop file here' : 'Upload Character JSON'}
            </h3>
            <p className="sr-only">
              {isTemplate ? 'The file will be published as a template.' : ''}
            </p>
            <p className="text-sm text-ink mb-4">
              Drag and drop a JSON file, or click to browse
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileInputChange}
              className="hidden"
              id="character-file-input"
            />
            {/* A press is a click, which the area around it answers. */}
            <Button type="button" className="cursor-pointer">
              Choose File
            </Button>
            <p className="text-xs text-ink-muted mt-4">
              Maximum file size: 5MB
            </p>
          </div>
        )}

        {/* Loading State */}
        {isLoading && !previewData && (
          <div className="text-center py-8">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-moss-green mb-4"></div>
            <p className="text-ink">Reading file...</p>
          </div>
        )}

        <KeptWhileSignedOut typed={previewData !== null && keptOff === null} then={`then come back and press ${isTemplate ? 'Publish as Template' : 'Import Character'}.`} />
        {/* Error Display */}
        {error && (
          <div role="alert" className="bg-spirit-red/10 border border-spirit-red/30 rounded-lg p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-danger-ink shrink-0 mt-0.5" />
            <div>
              <h4 className="font-semibold text-danger-ink mb-1">Import Error</h4>
              <p className="text-sm text-ink">{error}</p>
            </div>
          </div>
        )}

        {/* What the server kept off the sheet it imported. It stays in the page, so that a screen reader reads what comes into it. */}
        <div role="status" className="empty:no-room">
          {keptOff !== null && (
            <div className="bg-moss-green/10 border border-moss-green/30 rounded-lg p-4 flex items-start gap-3">
              <CheckCircle className="w-5 h-5 text-brand-ink shrink-0 mt-0.5" />
              <div>
                <h4 className="font-semibold text-brand-ink mb-1">{isTemplate ? 'Template published' : 'Character imported'}</h4>
                <p className="text-sm text-ink">
                  {`${keptOff === 1 ? '1 value' : `${keptOff} values`} from the file ${keptOff === 1 ? 'has' : 'have'} no place on this server's version of the sheet. ${keptOff === 1 ? 'It is' : 'They are'} kept under Values no longer on the sheet, at the foot of the sheet.`}
                </p>
              </div>
            </div>
          )}
        </div>
        {keptOff !== null && (
          <div className="flex justify-end mt-4">
            <Button ref={closeRef} onClick={onClose}>Close</Button>
          </div>
        )}

        {/* Preview */}
        {previewData && keptOff === null && (
          <div className="space-y-6">
            <div className="bg-moss-green/10 border border-moss-green/30 rounded-lg p-4">
              <div className="flex items-start gap-3 mb-4">
                <CheckCircle className="w-5 h-5 text-brand-ink shrink-0 mt-0.5" />
                <div>
                  <h4 ref={loadedTitleRef} tabIndex={-1} className="font-semibold text-brand-ink mb-1">
                    {isTemplate ? 'Sheet Loaded Successfully' : 'Character Loaded Successfully'}
                  </h4>
                  <p className="text-sm text-ink">
                    {isTemplate
                      ? 'Review the details below, then publish it as a template.'
                      : 'Review the character details below before importing.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Name Conflict Warning */}
            {nameConflict && (
              <div className="bg-sunset-orange/10 border border-sunset-orange/30 rounded-lg p-4">
                <div className="flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
                  <div>
                    <h4 className="font-semibold text-accent-ink mb-1">Name Conflict</h4>
                    <p className="text-sm text-ink">
                      {isTemplate
                        ? `A template named "${previewData.name}" already exists. This one will be named "${importName}" - edit it below if you'd rather use something else.`
                        : `A character named "${previewData.name}" already exists. The imported character will be renamed to "${importName}".`}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* How the file was read, where that needs saying */}
            {notice && (
              <div role="note" className="bg-sunset-orange/10 border border-sunset-orange/30 rounded-lg p-4 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
                <p className="text-sm text-ink">{notice}</p>
              </div>
            )}

            {/* Character Preview */}
            <div className="bg-parchment rounded-lg border border-moss-green/20 p-6">
              <h3 className="text-lg font-semibold text-brand-ink mb-4 flex items-center gap-2">
                <FileText className="w-5 h-5" />
                {isTemplate ? 'Template Preview' : 'Character Preview'}
              </h3>

              <div className="space-y-4">
                {/* Name */}
                <div>
                  <label htmlFor="import-name" className="block text-sm font-medium text-ink mb-1">
                    {isTemplate ? 'Template Name' : 'Character Name'}
                  </label>
                  <input
                    id="import-name"
                    type="text"
                    value={importName}
                    onChange={(e) => setImportName(e.target.value)}
                    maxLength={SHEET_NAME_MAX}
                    className="w-full px-3 py-2 rounded-lg border border-moss-green/30 bg-paper text-ink
                             focus:outline-hidden focus:ring-2 focus:ring-moss-green/50"
                  />
                </div>

                {/* Description — templates only; characters have no such field */}
                {isTemplate && (
                  <div>
                    <label htmlFor="import-description" className="block text-sm font-medium text-ink mb-1">
                      Description <span className="text-ink-muted font-normal">(optional)</span>
                    </label>
                    <textarea
                      id="import-description"
                      value={importDescription}
                      onChange={(e) => setImportDescription(e.target.value)}
                      rows={2}
                      maxLength={TEMPLATE_DESCRIPTION_MAX}
                      placeholder="What this template is for, and who it suits."
                      className="w-full px-3 py-2 rounded-lg border border-moss-green/30 bg-paper text-ink
                               focus:outline-hidden focus:ring-2 focus:ring-moss-green/50 resize-none"
                    />
                  </div>
                )}

                {/* Game System */}
                <div>
                  <label className="block text-sm font-medium text-ink mb-2">
                    Game System
                  </label>
                  {previewData.gameSystem ? (
                    <GameSystemBadge gameSystem={previewData.gameSystem} size="lg" />
                  ) : (
                    <span className="text-sm text-ink-muted italic">Flexible (No specific system)</span>
                  )}
                </div>

                {/* Data Preview */}
                <div>
                  <label className="block text-sm font-medium text-ink mb-2">
                    {isTemplate ? 'Sheet Data' : 'Character Data'}
                  </label>
                  <div className="bg-paper rounded-sm border border-moss-green/20 p-3 max-h-48 overflow-y-auto">
                    <pre className="text-xs text-ink-muted whitespace-pre-wrap">
                      {JSON.stringify(previewData.data, null, 2)}
                    </pre>
                  </div>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex justify-end gap-3">
              <Button
                onClick={onClose}
                disabled={isLoading}
                variant="secondary"
              >
                Cancel
              </Button>
              <Button
                onClick={handleImport}
                disabled={isLoading || !importName.trim()}
                className="flex items-center gap-2"
              >
                {isLoading ? (
                  <>
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                    Importing...
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    {isTemplate ? 'Publish as Template' : 'Import Character'}
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* File Info */}
        {file && !previewData && !error && !isLoading && (
          <div className="mt-4 text-sm text-ink">
            Selected file: <span className="font-medium text-ink">{file.name}</span>
          </div>
        )}
    </Modal>
  );
}
