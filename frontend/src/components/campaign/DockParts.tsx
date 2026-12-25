// ============================================
// What the compact layout's dock holds over the map's foot, one part under
// another. Where the map is too low for all of them, a part shows whole or
// not at all: cut to a strip a few pixels tall it said nothing, and what is
// under it ran off the screen. The parts are kept by rank, and one left out
// can have a smaller one shown in its place.
//
// A part left out stays mounted, hidden, so its height is known and it comes
// back as soon as there is room; its visibility keeps it from the keyboard and a
// screen reader meanwhile.
// ============================================

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface DockPart {
  name: string;
  /** Which parts are kept where not all fit: the lowest first. Rank 0 always shows. */
  rank: number;
  content: ReactNode;
  /** Shown only while the part of this name, whose rank is lower, is left out. */
  insteadOf?: string;
}

interface DockPartsProps {
  /** From the top down; null for one there is nothing of. */
  parts: readonly (DockPart | null)[];
  /** The height there is for them, in pixels; null while that is not known, or no limit. */
  room: number | null;
}

/** The gap between two parts (`gap-2`), in pixels. */
const GAP = 8;

/** The names of the parts that are shown in `room`. */
function kept(parts: readonly DockPart[], heights: Readonly<Record<string, number>>, room: number | null): Set<string> {
  const shown = new Set<string>();
  let used = -GAP;
  for (const part of [...parts].sort((a, b) => a.rank - b.rank)) {
    if (part.insteadOf !== undefined && shown.has(part.insteadOf)) continue;
    const needed = used + GAP + (heights[part.name] ?? 0);
    if (part.rank > 0 && room !== null && needed > room) continue;
    shown.add(part.name);
    used = needed;
  }
  return shown;
}

export default function DockParts({ parts, room }: DockPartsProps) {
  const present = parts.filter((part) => part !== null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState<Readonly<Record<string, number>>>({});
  const names = present.map((part) => part.name).join(' ');

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const elements = Array.from(box.children).filter((el) => el instanceof HTMLElement);
    const measure = () => {
      const next = Object.fromEntries(elements.map((el) => [el.dataset.dockPart ?? '', el.offsetHeight]));
      setHeights((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [names]);

  const shown = kept(present, heights, room);
  return (
    <div ref={boxRef} className="relative flex flex-col gap-2">
      {present.map((part) => (
        <div
          key={part.name}
          data-dock-part={part.name}
          // As wide hidden as shown, so it is as tall.
          className={`flex flex-col gap-2${shown.has(part.name) ? '' : ' absolute inset-x-0 bottom-0'}`}
          style={shown.has(part.name) ? undefined : { visibility: 'hidden' }}
        >
          {part.content}
        </div>
      ))}
    </div>
  );
}
