/**
 * List Editor Component
 *
 * The Flexible sheet's list, and an installed game system's list, whose
 * stored entry is the same: an id, a text and, in a list with checkboxes, a
 * tick. An entry is dragged by its grip, and moved up or down by its buttons,
 * which a keyboard reaches.
 */

import React from 'react';
import { ChevronDown, ChevronUp, Plus, Trash2, GripVertical, CheckSquare, Square } from 'lucide-react';
import { Reorder } from 'framer-motion';
import { DragEntry } from '../DragEntry';
import type { ListSection } from '../../../../../types/flexible-character-sheet';
import { generateId } from '../../utils/section-helpers';
import { FLEXIBLE_MAX_ROWS, SHEET_SHORT_TEXT_MAX } from '@/constants/sheetLimits';
import ListLimitNote, { ADD_BUTTON_OFF, listIsFull } from '../../../ListLimitNote';
import { namesApart } from '@/utils/namesApart';

interface ListEditorProps {
  section: ListSection;
  /** The section's name for its controls, told apart from another of the same name. */
  called: string;
  onUpdate: (updates: Partial<ListSection>) => void;
  /** Whether each entry has a tick; true unless said otherwise. An entry added to a list without is stored with none. */
  checkable?: boolean;
  /** The most entries the server keeps in this list: a Flexible sheet's unless said otherwise. */
  max?: number;
}

const ROW_BUTTON = 'shrink-0 touch-target inline-flex items-center justify-center p-1 rounded-sm transition-colors disabled:opacity-30 disabled:cursor-not-allowed focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink';

export const ListEditor: React.FC<ListEditorProps> = ({ section, called, onUpdate, checkable = true, max = FLEXIBLE_MAX_ROWS }) => {
  // The server keeps at most `max` entries in the list, so Add Item turns
  // off there.
  const itemsFull = listIsFull(section.items, max);
  const addItem = () => {
    if (itemsFull) return;
    const newItem = checkable ? { id: generateId(), text: '', checked: false } : { id: generateId(), text: '' };
    onUpdate({ items: [...section.items, newItem] });
  };

  const removeItem = (itemId: string) => {
    onUpdate({ items: section.items.filter((i) => i.id !== itemId) });
  };

  const updateItem = (itemId: string, updates: { text?: string; checked?: boolean }) => {
    onUpdate({
      items: section.items.map((i) => (i.id === itemId ? { ...i, ...updates } : i)),
    });
  };

  const reorderItems = (newItems: typeof section.items) => {
    onUpdate({ items: newItems });
  };

  /** The list with the entry at `from` moved to `to`; as it was where either is not an entry. */
  const moveItem = (from: number, to: number) => {
    if (from < 0 || to < 0 || from >= section.items.length || to >= section.items.length) return;
    const moved = [...section.items];
    const [item] = moved.splice(from, 1);
    moved.splice(to, 0, item);
    onUpdate({ items: moved });
  };

  const itemNames = namesApart(section.items.map((item, index) => item.text.trim() || `entry ${index + 1}`));

  return (
    <div className="p-4 space-y-4">
      {section.items.length > 0 ? (
        <Reorder.Group axis="y" values={section.items} onReorder={reorderItems} className="space-y-2">
          {section.items.map((item, index) => (
            <DragEntry key={item.id} value={item}>
              {(grip) => (
                // On a phone the buttons go under the box where it has no room for both.
                <div className="flex flex-wrap items-center gap-2 p-2 bg-ink/5 border border-moss-green/20 rounded-lg group hover:bg-ink/10 transition-colors">
                  <div
                    data-drag-grip
                    onPointerDown={grip.onPointerDown}
                    className={`shrink-0 touch-target inline-flex items-center justify-center cursor-grab active:cursor-grabbing ${grip.className}`}
                  >
                    <GripVertical className="w-5 h-5 text-stone-gray" />
                  </div>

                  {checkable && (
                    <button
                      onClick={() =>
                        updateItem(item.id, { checked: !item.checked })
                      }
                      aria-label={`${itemNames[index]} done in ${called}`}
                      aria-pressed={item.checked === true}
                      className="shrink-0 touch-target inline-flex items-center justify-center rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink"
                    >
                      {item.checked ? (
                        <CheckSquare className="w-5 h-5 text-brand-ink" />
                      ) : (
                        <Square className="w-5 h-5 text-stone-gray" />
                      )}
                    </button>
                  )}

                <input
                  type="text"
                  value={item.text}
                  onChange={(e) => updateItem(item.id, { text: e.target.value })}
                  maxLength={SHEET_SHORT_TEXT_MAX}
                  aria-label={`${called}, entry ${index + 1}`}
                  className="min-w-0 flex-1 basis-32 pointer-coarse:min-h-11 px-1 bg-transparent field-line text-ink"
                  placeholder="Enter item text..."
                />

                <div className="flex items-center gap-1 ml-auto">
                  <button
                    type="button"
                    onClick={() => moveItem(index, index - 1)}
                    disabled={index === 0}
                    aria-label={`Move ${itemNames[index]} up in ${called}`}
                    title="Move up"
                    className={`${ROW_BUTTON} text-ink-secondary hover:bg-ink/5`}
                  >
                    <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveItem(index, index + 1)}
                    disabled={index === section.items.length - 1}
                    aria-label={`Move ${itemNames[index]} down in ${called}`}
                    title="Move down"
                    className={`${ROW_BUTTON} text-ink-secondary hover:bg-ink/5`}
                  >
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    onClick={() => removeItem(item.id)}
                    aria-label={`Remove ${itemNames[index]} from ${called}`}
                    className="shrink-0 touch-target inline-flex items-center justify-center p-1 rounded-sm bg-danger/10 text-danger-ink opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity hover:bg-danger/15 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink"
                    title="Remove item"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              )}
            </DragEntry>
          ))}
        </Reorder.Group>
      ) : (
        <div className="text-center py-4 text-stone-gray">
          No items yet. Add one below.
        </div>
      )}

      <button
        onClick={addItem}
        disabled={itemsFull}
        aria-label={`Add Item: ${called}`}
        className={`flex items-center gap-2 px-4 py-2 pointer-coarse:min-h-11 bg-moss-green/10 text-brand-ink rounded-lg hover:bg-moss-green/15 transition-colors w-full justify-center ${ADD_BUTTON_OFF}`}
      >
        <Plus className="w-4 h-4" />
        Add Item
      </button>
      <ListLimitNote full={itemsFull} max={max} />
    </div>
  );
};
