/**
 * Text Editor Component
 */

import React, { useEffect, useRef } from 'react';
import type { TextSection } from '../../../../../types/flexible-character-sheet';
import { counted } from '@/utils/format';
import { SHEET_LONG_TEXT_MAX } from '@/constants/sheetLimits';

interface TextEditorProps {
  section: TextSection;
  /** The section's name for its controls, told apart from another of the same name. */
  called: string;
  onUpdate: (updates: Partial<TextSection>) => void;
}

export const TextEditor: React.FC<TextEditorProps> = ({ section, called, onUpdate }) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea based on content
  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = 'auto';
      textarea.style.height = `${textarea.scrollHeight}px`;
    }
  }, [section.value]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    onUpdate({ value: e.target.value });
  };

  return (
    <div className="p-4">
      <textarea
        ref={textareaRef}
        aria-label={called}
        value={section.value}
        onChange={handleChange}
        maxLength={SHEET_LONG_TEXT_MAX}
        className="w-full min-h-[150px] p-4 bg-ink/5 field-edge rounded-lg text-ink resize-none"
        placeholder="Enter text content..."
      />
      <div className="mt-2 text-sm text-stone-gray text-right">
        {counted(section.value.length, 'character')}
      </div>
    </div>
  );
};
