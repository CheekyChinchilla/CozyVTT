// ============================================
// MapLineUpField
// "Line the grid up" in Create Map and Edit Map: the tick box, and once it
// is ticked the size of a square, or a hex, in the picture and where the first one
// starts, each in a box with a button on either side. On a map with no grid
// it is "Set the picture's scale", with the size alone. What is held, and
// what it comes to, is useLineUp's; every word is mapFormWords'.
// ============================================

import { useId } from 'react';
import { MAP_LIMITS } from '@/constants/mapLimits';
import { PICTURE_SIZE_LIMITS } from '@/constants/pictureSizeLimits';
import type { GridType, MapScale } from '@/utils/rules/mapGrid';
import BoldNames from './BoldNames';
import DistanceBox from './DistanceBox';
import { hasGridLines } from './map/coords';
import { READING_PICTURE, lineUpWords, pictureSquaresLine, tooManySquares } from './mapFormWords';
import type { LineUp } from './useLineUp';
import type { MapPicture } from './useMapPicture';

const SIZE_STEP = 0.1;
const OFFSET_STEP = 1;

function SteppedBox({ label, name, value, min, max, by, describedBy, onChange, onStep }: {
  label: string;
  /** What the buttons call the box. */
  name: string;
  value: number;
  min: number;
  max: number;
  by: number;
  describedBy: string;
  onChange: (value: number) => void;
  onStep: (by: number) => void;
}) {
  const id = useId();
  const button = (sign: '−' | '+', change: number, says: string) => (
    <button
      type="button"
      aria-label={`${name}: ${by} ${says}`}
      onClick={() => onStep(change)}
      className="touch-target shrink-0 inline-flex items-center justify-center w-9 h-9 rounded-lg border border-moss-green/30 bg-paper-white text-stone-gray hover:border-moss-green/60 transition-colors"
    >
      {sign}
    </button>
  );
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-stone-gray/70 mb-1">{label}</label>
      <div className="flex items-center gap-2">
        {button('−', -by, 'less')}
        <DistanceBox id={id} value={value} min={min} max={max} nudge={by} onChange={onChange} className="input-cozy flex-1 min-w-0" aria-describedby={describedBy} />
        {button('+', by, 'more')}
      </div>
    </div>
  );
}

const hint = 'text-xs text-stone-gray/50 mt-1';
const note = 'mt-3 p-2.5 bg-info/10 border border-info/30 rounded-lg text-xs text-info-ink';

export default function MapLineUpField({ lineUp, picture, map, gridType, scale, tooLarge, onTick }: {
  lineUp: LineUp;
  picture: MapPicture;
  /** The size the map is saved at. */
  map: { width: number; height: number };
  gridType: GridType;
  scale: MapScale;
  tooLarge: boolean;
  onTick: () => void;
}) {
  const id = useId();
  const words = lineUpWords(gridType, scale);
  const { on, cellSize, changedPicture } = lineUp;
  return (
    <div className="space-y-3">
      <div>
        <label className="touch-target flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={on}
            onChange={(e) => (e.target.checked ? onTick() : lineUp.untick())}
            aria-label={words.tick}
            aria-describedby={`${id}-tick`}
            className="w-4 h-4 mt-0.5 shrink-0 accent-moss-green"
          />
          <span className="min-w-0">
            <span className="block text-sm text-stone-gray">{words.tick}</span>
            <span id={`${id}-tick`} className="block text-xs text-stone-gray/50">{on ? words.hint.ticked : words.hint.unticked}</span>
          </span>
        </label>
        {/* It stays in the page, as the line of the map's size below does, so that a screen reader reads what comes into it. */}
        <div role="status">
          {changedPicture && <p className={note}><BoldNames text={changedPicture === 'same size' ? words.sameSize : words.otherSize} /></p>}
        </div>
      </div>

      {on && cellSize !== null && (
        // Left, or Enter pressed: an offset past the first line is brought back to it.
        <div className="space-y-3" onBlur={lineUp.settle} onKeyDown={(e) => { if (e.key === 'Enter') lineUp.settle(); }}>
          <div>
            <SteppedBox
              label={words.cellSize}
              name={words.cellSizeName}
              value={cellSize}
              min={MAP_LIMITS.minImageCellSize}
              max={MAP_LIMITS.maxImageCellSize}
              by={SIZE_STEP}
              describedBy={`${id}-size`}
              onChange={lineUp.setCellSize}
              onStep={lineUp.stepCellSize}
            />
            <p id={`${id}-size`} className={hint}>{words.cellSizeHint}</p>
          </div>
          {hasGridLines(gridType) && (
            <div>
              <div className="space-y-3">
                {([['offsetX', 'Offset from Left'], ['offsetY', 'Offset from Top']] as const).map(([side, name]) => (
                  <SteppedBox
                    key={side}
                    label={`${name} (px)`}
                    name={name}
                    value={lineUp[side]}
                    min={0}
                    max={PICTURE_SIZE_LIMITS.maxSide}
                    by={OFFSET_STEP}
                    describedBy={`${id}-offsets`}
                    onChange={(offset) => lineUp.setOffset(side, offset)}
                    onStep={(by) => lineUp.stepOffset(side, by)}
                  />
                ))}
              </div>
              <p id={`${id}-offsets`} className={hint}>{words.offsetsHint}</p>
            </div>
          )}
        </div>
      )}

      {/* It stays in the page, so that a screen reader reads each change of it. */}
      <p role="status" className={`text-xs ${on && (picture.state === 'failed' || tooLarge) ? 'text-danger-ink' : 'text-stone-gray'}`}>
        {!on ? ''
          : lineUp.reading ? READING_PICTURE
            : picture.state === 'failed' ? words.failed
              : picture.state !== 'ready' || cellSize === null ? ''
                : tooLarge && lineUp.squares ? tooManySquares(gridType, scale, lineUp.squares)
                  : pictureSquaresLine(gridType, scale, picture, cellSize, map)}
      </p>
    </div>
  );
}
