/**
 * DrawControls
 * The drawing tools' panel: the tool, its colour, width, fill and snap,
 * whether the GM's drawing is for the GM alone, a polygon's Done and Cancel,
 * and clearing. It sets no place of its own, so whatever holds it places it:
 * the GM's tool stack, or the corner a player's panel opens in. On the
 * compact layout the same controls are DrawStrip's, a strip across the
 * map's foot; the two share the tools, the colours, the hints and the
 * questions before a clear, written once here.
 */

import { useState, type ComponentType } from 'react';
import { ArrowUpRight, Circle, Crosshair, Eraser, Minus, Pencil, Pentagon, Square, Type, X } from 'lucide-react';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { DRAWING_LIMITS } from '@/constants/drawingLimits';
import { DRAW_TOOL_KINDS, type DrawSettings, type DrawToolKind } from './map/tools/useDrawTool';

/** Each tool's name, as its button is called, and its icon. */
export const TOOLS: Record<DrawToolKind, { label: string; icon: ComponentType<{ className?: string }> }> = {
  pen: { label: 'Pen', icon: Pencil },
  line: { label: 'Line', icon: Minus },
  arrow: { label: 'Arrow', icon: ArrowUpRight },
  rect: { label: 'Rectangle', icon: Square },
  ellipse: { label: 'Ellipse', icon: Circle },
  polygon: { label: 'Polygon', icon: Pentagon },
  text: { label: 'Text label', icon: Type },
  eraser: { label: 'Eraser', icon: Eraser },
  laser: { label: 'Laser pointer', icon: Crosshair },
};

/** The named colours, by DRAWING_LIMITS.namedColors' order. */
export const COLOUR_NAMES = ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'White', 'Black'] as const;

/** What each tool does, in a line under the tools. */
export const HINTS: Record<DrawToolKind, string> = {
  pen: 'Drag to draw.',
  line: 'Drag from one end to the other.',
  arrow: 'Drag from the tail to the point.',
  rect: 'Drag from one corner to the other.',
  ellipse: 'Drag across the box it fills.',
  polygon: 'Tap or click each corner, then the first again or Done to close it.',
  text: 'Tap or click where the label goes, type it, then press Enter.',
  eraser: 'Tap or click a drawing to erase it.',
  laser: 'Drag to point. Everyone sees it fade; nothing is kept.',
};

/** The tools Snap to grid applies to, and of those the ones Fill shapes does. */
export const SHAPES = new Set<DrawToolKind>(['line', 'arrow', 'rect', 'ellipse', 'polygon']);
export const FILLABLE = new Set<DrawToolKind>(['rect', 'ellipse', 'polygon']);

/** A member with drawings on the map the GM may clear, and how many. */
export interface MemberDrawings {
  authorId: string;
  /** Null for someone no longer in the campaign. */
  name: string | null;
  count: number;
}

export interface DrawControlsProps {
  kind: DrawToolKind;
  onKindChange: (kind: DrawToolKind) => void;
  settings: DrawSettings;
  onSettingsChange: (patch: Partial<DrawSettings>) => void;
  /** The map has a grid to snap to; where it has none, Snap to grid is not offered. */
  canSnap: boolean;
  /** The GM's panel offers Only I can see this and Clear drawings; a player's, Clear mine. */
  isGM: boolean;
  /**
   * A player who may not draw now (a pause, or Players may draw off) is
   * offered only the eraser and Clear mine, for their own drawings.
   */
  onlyErase?: string | null;
  /** The corners of the polygon being drawn, for Done and Cancel. */
  polygonCorners: number;
  onPolygonDone: () => void;
  onPolygonCancel: () => void;
  /** How many drawings on the map this member may clear: their own, or for the GM every one. */
  clearable: number;
  onClear: () => void;
  /** For the GM: the other members with drawings on the map, each to clear alone. */
  members: MemberDrawings[];
  onClearMember: (authorId: string) => void;
  onClose: () => void;
}

/** "Mara's drawings", or for someone who has left, saying so. */
export const drawingsOf = (member: MemberDrawings) => (member.name === null ? 'the drawings of someone who has left' : `${member.name}'s drawings`);
const howMany = (count: number) => (count === 1 ? '1 drawing' : `${count} drawings`);

/** Whether the colour is one of the named eight, or another one picked. */
export const isNamedColour = (colour: string) => (DRAWING_LIMITS.namedColors as readonly string[]).includes(colour);

/** What the GM is asked before a clear: about every drawing on the map, or one member's. */
export type ClearAsking = 'all' | MemberDrawings | null;

interface ClearDrawingsDialogsProps {
  asking: ClearAsking;
  /** The question is answered either way, or put aside. */
  onAnswered: () => void;
  clearable: number;
  onClear: () => void;
  onClearMember: (authorId: string) => void;
}

/** The GM's questions before a clear, which cannot be undone: how many, and whose. */
export function ClearDrawingsDialogs({ asking, onAnswered, clearable, onClear, onClearMember }: ClearDrawingsDialogsProps) {
  const member = asking !== null && asking !== 'all' ? asking : null;
  return (
    <>
      <ConfirmDialog
        isOpen={asking === 'all'}
        title="Clear every drawing on this map?"
        message={`This erases all ${clearable === 1 ? '1 drawing' : `${clearable} drawings`} on this map, yours and the players', for everyone. It cannot be undone.`}
        confirmLabel="Clear drawings"
        onConfirm={() => {
          onAnswered();
          onClear();
        }}
        onCancel={onAnswered}
      />
      <ConfirmDialog
        isOpen={member !== null}
        title={member ? `Clear ${drawingsOf(member)}?` : ''}
        message={member
          ? `This erases ${member.name === null ? 'the' : `${member.name}'s`} ${howMany(member.count)}${member.name === null ? ' of someone who has left' : ''} on this map, for everyone. Nobody else's are touched. It cannot be undone.`
          : ''}
        confirmLabel={member ? `Clear ${member.name === null ? 'their drawings' : drawingsOf(member)}` : ''}
        onConfirm={() => {
          if (member) onClearMember(member.authorId);
          onAnswered();
        }}
        onCancel={onAnswered}
      />
    </>
  );
}

const toolButton = (on: boolean) =>
  `touch-target inline-flex items-center justify-center w-8 h-8 rounded border transition-colors ${
    on ? 'bg-amber-400/30 text-amber-200 border-amber-400/80 inset-ring inset-ring-amber-400/80' : 'bg-stone-700/60 text-stone-300 border-stone-400/75 hover:bg-stone-700'
  }`;

// Not kept here: it sets how the next thing is drawn, or changes the one selected at once.
export default function DrawControls({
  kind, onKindChange, settings, onSettingsChange, canSnap, isGM, onlyErase = null, polygonCorners, onPolygonDone, onPolygonCancel, clearable, onClear, members, onClearMember, onClose,
}: DrawControlsProps) {
  const [asking, setAsking] = useState<ClearAsking>(null);
  const custom = !isNamedColour(settings.color);

  return (
    <section
      aria-label="Drawing tools"
      className="focus-on-dark flex flex-col gap-2 p-2 bg-stone-800/90 rounded-lg border border-amber-400/20 w-full text-stone-300"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xs text-amber-300 font-medium uppercase tracking-wide">Draw</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Put the drawing tools away"
          title="Put the drawing tools away"
          className="touch-target inline-flex items-center justify-center w-6 h-6 rounded-sm text-stone-300 hover:text-white hover:bg-stone-700"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap gap-1">
        {DRAW_TOOL_KINDS.filter((tool) => !onlyErase || tool === 'eraser').map((tool) => {
          const { label, icon: Icon } = TOOLS[tool];
          return (
            <button
              key={tool}
              type="button"
              aria-label={label}
              aria-pressed={kind === tool}
              title={label}
              onClick={() => onKindChange(tool)}
              className={toolButton(kind === tool)}
            >
              <Icon className="w-4 h-4" />
            </button>
          );
        })}
      </div>
      <p className="text-[11px] leading-snug text-stone-300">
        {onlyErase !== null && `${onlyErase}. `}
        {HINTS[kind]}
        {kind === 'eraser' && !isGM && ' You can erase only your own.'}
      </p>

      {kind === 'polygon' && polygonCorners > 0 && (
        <div className="flex gap-1">
          <button
            type="button"
            onClick={onPolygonDone}
            disabled={polygonCorners < 3}
            className="touch-target flex-1 text-[11px] py-1 rounded border bg-amber-400/20 text-amber-200 border-amber-400/80 disabled:opacity-40"
          >
            Done
          </button>
          <button
            type="button"
            onClick={onPolygonCancel}
            className="touch-target flex-1 text-[11px] py-1 rounded border bg-stone-700/60 text-stone-300 border-stone-400/75"
          >
            Cancel
          </button>
        </div>
      )}

      {kind !== 'eraser' && (
        <>
          <div>
            <span className="text-[10px] text-stone-300 block mb-1">Colour</span>
            <div className="flex flex-wrap gap-1">
              {DRAWING_LIMITS.namedColors.map((colour, i) => (
                <button
                  key={colour}
                  type="button"
                  aria-label={COLOUR_NAMES[i]}
                  aria-pressed={settings.color === colour}
                  title={COLOUR_NAMES[i]}
                  onClick={() => onSettingsChange({ color: colour })}
                  className="touch-target inline-flex items-center justify-center w-6 h-6"
                >
                  <span
                    className={`block w-5 h-5 rounded-full border-2 ${settings.color === colour ? 'border-amber-300 scale-110' : 'border-stone-400'}`}
                    style={{ backgroundColor: colour }}
                  />
                </button>
              ))}
              <label className="touch-target inline-flex items-center justify-center w-6 h-6" title="Another colour">
                <input
                  type="color"
                  aria-label="Another colour"
                  value={settings.color}
                  onChange={(e) => {
                    const colour = e.target.value.toLowerCase();
                    if (/^#[0-9a-f]{6}$/.test(colour)) onSettingsChange({ color: colour });
                  }}
                  className={`w-5 h-5 cursor-pointer rounded-sm bg-transparent p-0 ${custom ? 'border-[3px] border-amber-300' : 'border border-stone-400'}`}
                />
              </label>
            </div>
          </div>

          {kind !== 'laser' && (
            <label className="flex flex-col gap-0.5">
              <span className="flex justify-between text-[10px] text-stone-300">
                <span>Width</span>
                <span>{settings.width}{kind === 'text' ? ` (letters ${settings.width * 4} px tall)` : ''}</span>
              </span>
              <input
                type="range"
                aria-label="Width"
                min={DRAWING_LIMITS.minWidth}
                max={DRAWING_LIMITS.maxWidth}
                step={1}
                value={settings.width}
                onChange={(e) => onSettingsChange({ width: Number(e.target.value) })}
                className="w-full accent-amber-400 touch-target"
              />
            </label>
          )}
        </>
      )}

      {(FILLABLE.has(kind) || (canSnap && SHAPES.has(kind))) && (
        <div className="flex flex-col gap-1">
          {FILLABLE.has(kind) && (
            <label className="touch-target flex items-center gap-2 text-[11px] cursor-pointer select-none">
              <input type="checkbox" checked={settings.fill} onChange={(e) => onSettingsChange({ fill: e.target.checked })} className="accent-amber-400" />
              Fill shapes
            </label>
          )}
          {canSnap && (
            <label className="touch-target flex items-center gap-2 text-[11px] cursor-pointer select-none">
              <input type="checkbox" checked={settings.snap} onChange={(e) => onSettingsChange({ snap: e.target.checked })} className="accent-amber-400" />
              Snap to grid
            </label>
          )}
        </div>
      )}

      {/* The laser pointer goes to everyone, so the box is not offered with it. */}
      {isGM && kind !== 'eraser' && kind !== 'laser' && (
        <label className="touch-target flex items-center gap-2 text-[11px] cursor-pointer select-none">
          <input type="checkbox" checked={settings.gmOnly} onChange={(e) => onSettingsChange({ gmOnly: e.target.checked })} className="accent-amber-400" />
          Only I can see this
        </label>
      )}
      {isGM && kind === 'laser' && <p className="text-[11px] text-stone-300">Everyone sees the laser pointer.</p>}

      <button
        type="button"
        onClick={() => (isGM ? setAsking('all') : onClear())}
        disabled={clearable === 0}
        className="touch-target text-[11px] py-1 rounded border bg-red-900/30 text-red-300 border-red-400 hover:bg-red-900/50 disabled:opacity-40"
      >
        {isGM ? 'Clear drawings' : 'Clear mine'}
      </button>
      {isGM && members.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-[11px] text-stone-300">Or one member's:</p>
          {members.map((member) => (
            <button
              key={member.authorId}
              type="button"
              onClick={() => setAsking(member)}
              className="touch-target text-[11px] text-left px-2 py-1 rounded border bg-red-900/20 text-red-300 border-red-400 hover:bg-red-900/40"
            >
              {`Clear ${drawingsOf(member)} (${member.count})`}
            </button>
          ))}
        </div>
      )}

      <ClearDrawingsDialogs asking={asking} onAnswered={() => setAsking(null)} clearable={clearable} onClear={onClear} onClearMember={onClearMember} />
    </section>
  );
}
