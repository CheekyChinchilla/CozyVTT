/**
 * DrawStrip
 * The drawing tools on the compact layout, as a strip across the foot of
 * the map, above the bar, with the map live above it: the finger draws
 * there, so the strip is no dialog and holds no focus. Every control of the
 * desktop's panel (DrawControls), laid out for a phone, each 44 pixels:
 *
 * - a header: Draw, then Clear… for the GM (every drawing, or one
 *   member's, each asked first) or Clear mine for a player, and Done, which
 *   puts the tools away; while a polygon is open its Cancel and Done stand
 *   there instead, so one Done shows at a time, the one the hint names;
 * - the tool's hint;
 * - the nine tools in one row that scrolls sideways (on a short screen, a
 *   phone on its side, in the header's row);
 * - the colour, a button opening the eight colours and Another colour, and
 *   the width;
 * - Fill shapes, Snap to grid and, for the GM, Only I can see this.
 *
 * It is at most half the map's height (45 percent on a short screen), its
 * header fixed and the rest scrolling under it, so the map keeps room to
 * draw on and the header's buttons stay in reach, the colours open or not.
 *
 * The map's dock places it, across the map's foot; on a tablet it is at
 * most the sheets' 672 pixels wide, centred, as they are. Its shell is
 * Paint's strip's too (compact/ToolStrip.tsx). It shares the panel's tools,
 * colours, hints and questions, so the two cannot drift.
 */

import { useId, useRef, useState } from 'react';
import ActionSheet from '@/components/campaign/compact/ActionSheet';
import ToolStrip, { CHIP, HEADER_BUTTON, squareButton } from '@/components/campaign/compact/ToolStrip';
import type { MenuItem } from '@/components/ui/menu';
import { DRAWING_LIMITS } from '@/constants/drawingLimits';
import { cn } from '@/utils/cn';
import { DRAW_TOOL_KINDS } from './map/tools/useDrawTool';
import {
  ClearDrawingsDialogs, COLOUR_NAMES, drawingsOf, FILLABLE, HINTS, isNamedColour, SHAPES, TOOLS,
  type ClearAsking, type DrawControlsProps,
} from './DrawControls';
import { PICKER, PICKER_CHOSEN, SWATCH, SWATCH_CHOSEN } from '@/components/common/swatch';
import { useSmallMenu } from '@/hooks/useSmallMenu';

// Not kept here: it sets how the next thing is drawn, or changes the one selected at once.
export default function DrawStrip({
  kind, onKindChange, settings, onSettingsChange, canSnap, isGM, onlyErase = null, polygonCorners, onPolygonDone, onPolygonCancel, clearable, onClear, members, onClearMember, onClose,
}: DrawControlsProps) {
  const [asking, setAsking] = useState<ClearAsking>(null);
  const [clearChoicesOpen, setClearChoicesOpen] = useState(false);
  const [coloursOpen, setColoursOpen] = useState(false);
  const coloursId = useId();
  const coloursRef = useRef<HTMLDivElement>(null);
  const coloursButtonRef = useRef<HTMLButtonElement>(null);
  useSmallMenu({ open: coloursOpen && kind !== 'eraser', menuRef: coloursRef, openerRef: coloursButtonRef, onClose: () => setColoursOpen(false) });
  const named = DRAWING_LIMITS.namedColors.indexOf(settings.color as (typeof DRAWING_LIMITS.namedColors)[number]);
  const colourName = isNamedColour(settings.color) ? COLOUR_NAMES[named] : 'Another colour';
  const polygonOpen = kind === 'polygon' && polygonCorners > 0;

  /** The GM's Clear…: every drawing, or one member's, as a choice when any member has drawings. */
  const clearChoices: MenuItem[] = [
    { kind: 'command', id: 'all', label: 'Clear drawings', tone: 'danger', run: () => setAsking('all') },
    ...members.map((member): MenuItem => ({
      kind: 'command', id: member.authorId, label: `Clear ${drawingsOf(member)} (${member.count})`, tone: 'danger', run: () => setAsking(member),
    })),
  ];

  // The nine tools. With no scrollbar, an end with more tools past it fades
  // under a chevron (ScrollCue.tsx): at 360 px the row stops at Text label.
  const tools = DRAW_TOOL_KINDS.filter((tool) => !onlyErase || tool === 'eraser').map((tool) => {
    const { label, icon: Icon } = TOOLS[tool];
    return (
      <button
        key={tool}
        type="button"
        aria-label={label}
        aria-pressed={kind === tool}
        title={label}
        onClick={() => onKindChange(tool)}
        className={squareButton(kind === tool)}
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
      </button>
    );
  });

  return (
    <ToolStrip
      label="Drawing tools"
      title="Draw"
      actions={polygonOpen ? (
        <>
          <button type="button" onClick={onPolygonCancel} className={cn(HEADER_BUTTON, 'text-ink-muted hover:bg-ink/5')}>
            Cancel
          </button>
          <button
            type="button"
            onClick={onPolygonDone}
            disabled={polygonCorners < 3}
            title="Close the polygon"
            className={cn(HEADER_BUTTON, 'border border-brand-ink bg-brand/15 text-brand-ink')}
          >
            Done
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => {
              if (!isGM) onClear();
              else if (members.length > 0) setClearChoicesOpen(true);
              else setAsking('all');
            }}
            disabled={clearable === 0}
            aria-haspopup={isGM ? 'dialog' : undefined}
            className={cn(HEADER_BUTTON, 'text-danger-ink hover:bg-danger/10')}
          >
            {isGM ? 'Clear…' : 'Clear mine'}
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Put the drawing tools away"
            className={cn(HEADER_BUTTON, 'border border-field-edge bg-paper text-ink hover:bg-ink/5')}
          >
            Done
          </button>
        </>
      )}
      hint={<>
        {onlyErase !== null && `${onlyErase}. `}
        {HINTS[kind]}
        {kind === 'eraser' && !isGM && ' You can erase only your own.'}
      </>}
      tools={tools}
      after={<>
        {clearChoicesOpen && (
          <ActionSheet open title="Clear drawings on this map" items={clearChoices} onClose={() => setClearChoicesOpen(false)} />
        )}
        <ClearDrawingsDialogs asking={asking} onAnswered={() => setAsking(null)} clearable={clearable} onClear={onClear} onClearMember={onClearMember} />
      </>}
    >
      {kind !== 'eraser' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pr-2">
          <button
            ref={coloursButtonRef}
            type="button"
            onClick={() => setColoursOpen((open) => !open)}
            aria-expanded={coloursOpen}
            aria-controls={coloursId}
            aria-label={`Colour: ${colourName}`}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-cozy border border-field-edge bg-paper pr-3 pl-2 text-sm text-ink transition-colors hover:bg-ink/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink"
          >
            <span aria-hidden="true" className="block size-6 rounded-full border-2 border-field-edge" style={{ backgroundColor: settings.color }} />
            {colourName}
          </button>
          {/* Straight after their button for the keyboard, and drawn on the line under the width. */}
          {coloursOpen && (
            <div ref={coloursRef} id={coloursId} role="group" aria-label="Colour" className="order-last flex w-full flex-wrap gap-1">
              {DRAWING_LIMITS.namedColors.map((colour, i) => (
                <button
                  key={colour}
                  type="button"
                  aria-label={COLOUR_NAMES[i]}
                  aria-pressed={settings.color === colour}
                  title={COLOUR_NAMES[i]}
                  onClick={() => {
                    onSettingsChange({ color: colour });
                    setColoursOpen(false);
                  }}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-full focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink"
                >
                  <span
                    aria-hidden="true"
                    className={cn('block size-7 rounded-full border-2', settings.color === colour ? SWATCH_CHOSEN : SWATCH)}
                    style={{ backgroundColor: colour }}
                  />
                </button>
              ))}
              <label
                title="Another colour"
                className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-ink [&_:focus-visible]:outline-hidden"
              >
                <input
                  type="color"
                  aria-label="Another colour"
                  value={settings.color}
                  onChange={(e) => {
                    const colour = e.target.value.toLowerCase();
                    if (/^#[0-9a-f]{6}$/.test(colour)) onSettingsChange({ color: colour });
                  }}
                  className={cn('size-7 cursor-pointer rounded-sm bg-transparent p-0', !isNamedColour(settings.color) ? PICKER_CHOSEN : PICKER)}
                />
              </label>
            </div>
          )}
          {kind !== 'laser' && (
            <label className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex justify-between text-xs text-ink-muted">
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
                className="h-11 w-full"
              />
            </label>
          )}
        </div>
      )}

      {(FILLABLE.has(kind) || (canSnap && SHAPES.has(kind)) || (isGM && kind !== 'eraser')) && (
        <div className="flex flex-wrap items-center gap-2 pr-2">
          {FILLABLE.has(kind) && (
            <label className={CHIP}>
              <input type="checkbox" checked={settings.fill} onChange={(e) => onSettingsChange({ fill: e.target.checked })} />
              Fill shapes
            </label>
          )}
          {canSnap && SHAPES.has(kind) && (
            <label className={CHIP}>
              <input type="checkbox" checked={settings.snap} onChange={(e) => onSettingsChange({ snap: e.target.checked })} />
              Snap to grid
            </label>
          )}
          {/* The laser pointer goes to everyone, so the box is not offered with it. */}
          {isGM && kind !== 'eraser' && kind !== 'laser' && (
            <label className={CHIP}>
              <input type="checkbox" checked={settings.gmOnly} onChange={(e) => onSettingsChange({ gmOnly: e.target.checked })} />
              Only I can see this
            </label>
          )}
          {isGM && kind === 'laser' && <p className="text-sm text-ink-muted">Everyone sees the laser pointer.</p>}
        </div>
      )}
    </ToolStrip>
  );
}
