/**
 * The GM tool panels keep one width whichever section is open.
 *
 * The stack had no width of its own and grew to its widest content, so the
 * Fog of War section's notes, which did not wrap, stretched it from 200 to
 * almost 400 pixels while Walls and Lights kept it at 200. The width itself
 * can only be measured in a browser; this pins the rule that sets it.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { render, fireEvent, screen, act } from '@testing-library/react';
import { createRef, useRef } from 'react';
import GmToolPanelContainer from '../GmToolPanelContainer';
import type { TopBand } from '../map/toolbarLayout';

describe('GmToolPanelContainer', () => {
  // With a height limit on the stack, the panels shrank to fit it, cutting
  // off their lower controls, where the stack should have scrolled. Each
  // keeps its own height; the stack scrolls.
  it('keeps each panel its height, so a tall stack scrolls', () => {
    const { container } = render(
      <GmToolPanelContainer containerRef={createRef<HTMLDivElement>()}>
        <p>Fog of War</p>
      </GmToolPanelContainer>
    );
    const stack = container.firstElementChild as HTMLElement;
    expect(stack.className).toMatch(/(^|\s)overflow-y-auto(\s|$)/);
    expect(stack.className).toMatch(/(^|\s)\*:shrink-0(\s|$)/);
  });

  // The handle is the stack's first child, so it scrolled away with the
  // panels and the stack could not be moved until scrolled back up.
  it('keeps the drag handle in view while the stack scrolls', () => {
    render(
      <GmToolPanelContainer containerRef={createRef<HTMLDivElement>()}>
        <p>Fog of War</p>
      </GmToolPanelContainer>
    );
    const classes = screen.getByTitle(/Drag to move the panels/).className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['sticky', 'top-0']));
  });

  // The handle was 12 pixels tall, and a finger's drag on it scrolled the
  // stack, which cancelled the drag. On a touch screen it is 24 tall and
  // takes the touch itself; jsdom evaluates no media query, so the classes
  // are what is checked.
  it('gives the drag handle room for a finger, and keeps the touch from scrolling the stack', () => {
    render(
      <GmToolPanelContainer containerRef={createRef<HTMLDivElement>()}>
        <p>Fog of War</p>
      </GmToolPanelContainer>
    );
    const classes = screen.getByTitle(/Drag to move the panels/).className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['pointer-coarse:h-6', 'touch-none']));
  });

  // Its corner sat under the map's toolbar wherever the toolbar reached it:
  // a wrapped toolbar on a narrow map, or a touch screen's bigger buttons.
  it('starts its corner under the toolbar where the toolbar reaches it, and beside it otherwise', () => {
    const beside = { bottom: 68, buttonsRight: 503, width: 754, wrapped: false };
    const { container, rerender } = render(
      <GmToolPanelContainer containerRef={createRef<HTMLDivElement>()} band={beside}><p>Fog of War</p></GmToolPanelContainer>
    );
    const stack = container.firstElementChild as HTMLElement;
    expect(stack.style.top).toBe('3.5rem');
    expect(stack.style.right).toBe('8px');

    rerender(
      <GmToolPanelContainer containerRef={createRef<HTMLDivElement>()} band={{ ...beside, buttonsRight: 584, width: 620, bottom: 78 }}>
        <p>Fog of War</p>
      </GmToolPanelContainer>
    );
    expect(stack.style.top).toBe('86px');
    expect(stack.style.right).toBe('8px');
    // jsdom rewrites calc(); the stack's height is still reckoned from its new top.
    expect(stack.style.maxHeight).toContain('86px');
  });

  it('gives the panel stack one fixed width, so long notes wrap', () => {
    const { container } = render(
      <GmToolPanelContainer containerRef={createRef<HTMLDivElement>()}>
        <p>Forgets what every player has seen of this map. Their view now is unchanged.</p>
      </GmToolPanelContainer>
    );
    // Set from the same number the corner's reach is worked out from.
    expect((container.firstElementChild as HTMLElement).style.width).toBe('200px');
  });

  // A scrollbar with room of its own took 15 of the 200 pixels, so the stack
  // scrolled sideways and Mapmaker's heading was cut.
  // The room it has is kept while nothing scrolls: the stack moved to the left
  // by the bar's width whenever a panel opened that was taller than the map.
  it('is wider by the room of a scrollbar, kept whether it scrolls or not, so the panels keep their width and their place', () => {
    let bar = 15;
    const reports: (() => void)[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(report: () => void) { reports.push(report); }
      observe() {}
      disconnect() {}
    });
    const outer = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return parseFloat(this.style.width) || 0; });
    const inner = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return (parseFloat(this.style.width) || bar) - bar; });
    try {
      const beside = { bottom: 68, buttonsRight: 540, width: 754, wrapped: false };
      const { container } = render(<GmToolPanelContainer containerRef={createRef<HTMLDivElement>()} band={beside}><p>Mapmaker</p></GmToolPanelContainer>);
      const stack = container.firstElementChild as HTMLElement;
      expect(stack).toHaveClass('[scrollbar-gutter:stable]');
      expect(stack.style.width).toBe('215px');
      // The toolbar reaches the wider stack, so it starts under it.
      expect(stack.style.top).toBe('76px');
      // Where the browser lays its bar over the page, it has none.
      bar = 0;
      act(() => reports.forEach((report) => report()));
      expect(stack.style.width).toBe('200px');
      expect(stack.style.top).toBe('3.5rem');
    } finally {
      outer.mockRestore();
      inner.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

const classesOf = (el: Element) => el.className.split(/\s+/);

/** A box at `left, top` of `width` by `height`, as getBoundingClientRect gives it. */
const box = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

/**
 * The stack inside a map container at (100, 50) of 800 by 600 pixels, the
 * stack itself 200 by 300. `resize` changes the container's size.
 */
function renderInMap(extra: { topLimit?: number } = {}) {
  let mapBox = box(100, 50, 800, 600);
  function Map({ band, hidden = false }: { band: TopBand | null; hidden?: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    return (
      <div ref={ref} data-testid="map">
        <GmToolPanelContainer containerRef={ref} band={band} hidden={hidden} topLimit={extra.topLimit}><p>Lights</p></GmToolPanelContainer>
      </div>
    );
  }
  const { rerender } = render(<Map band={null} />);
  const setBand = (band: TopBand | null) => rerender(<Map band={band} />);
  const setHidden = (hidden: boolean) => rerender(<Map band={null} hidden={hidden} />);
  const map = screen.getByTestId('map');
  const stack = map.firstElementChild as HTMLElement;
  map.getBoundingClientRect = () => mapBox;
  stack.getBoundingClientRect = () => {
    const left = parseFloat(stack.style.left);
    const top = parseFloat(stack.style.top);
    return Number.isNaN(left) ? box(mapBox.right - 208, mapBox.top + 56, 200, 300) : box(mapBox.left + left, mapBox.top + top, 200, 300);
  };
  const handle = screen.getByTitle(/Drag to move the panels/);
  const drag = (dx: number, dy: number) => {
    fireEvent.pointerDown(handle, { clientX: 500, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 500 + dx, clientY: 200 + dy, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
  };
  const resize = (width: number, height: number) => {
    mapBox = box(100, 50, width, height);
    act(() => { window.dispatchEvent(new Event('resize')); });
  };
  return { stack, handle, drag, resize, setBand, setHidden };
}

// A dragged stack was fixed to the window: it stayed where it was dropped
// when the map moved or shrank, and could be left outside the map with no
// way back but a reload.
describe('moving the GM tool panels', () => {
  beforeAll(() => {
    // jsdom has no pointer capture
    HTMLElement.prototype.setPointerCapture = () => {};
  });

  it('keeps a dragged stack where it was dropped on the map, not on the window', () => {
    const { stack, drag } = renderInMap();
    drag(-300, 100);
    expect(stack.style.position).toBe('absolute');
    // From (692, 106) on the page, 300 left and 100 down, is (392, 206):
    // 292 and 156 from the map's corner.
    expect(stack.style.left).toBe('292px');
    expect(stack.style.top).toBe('156px');
  });

  it('keeps the stack on the map while it is dragged', () => {
    const { stack, drag } = renderInMap();
    drag(-2000, 2000);
    expect(stack.style.left).toBe('0px');
    expect(stack.style.top).toBe('300px');
  });

  it('brings the stack back onto the map when the map shrinks', () => {
    const { stack, drag, resize } = renderInMap();
    drag(0, 250);
    resize(500, 400);
    expect(stack.style.left).toBe('300px');
    expect(stack.style.top).toBe('100px');
  });

  // A map moved between two arrangements of the page waits in a box of no
  // size for a frame (tableHosts.tsx). The stack was brought "onto" it, to
  // 0,0, and stayed in the map's top left corner once the map had its size.
  it('keeps a dragged stack where it was dropped while the map has no size', () => {
    const { stack, drag, resize } = renderInMap();
    drag(-300, 100);

    resize(0, 0);
    expect(stack.style.left).toBe('292px');
    expect(stack.style.top).toBe('156px');

    resize(800, 600);
    expect(stack.style.left).toBe('292px');
    expect(stack.style.top).toBe('156px');
  });

  // Where the GM dropped it is theirs, whatever the toolbar does.
  it('keeps a dragged stack where it was dropped when the toolbar wraps', () => {
    const { stack, drag, setBand } = renderInMap();
    drag(-300, 100);
    setBand({ bottom: 130, buttonsRight: 700, width: 800, wrapped: true });
    expect(stack.style.top).toBe('156px');
  });

  it('goes back to its corner on a double-click of the handle', () => {
    const { stack, handle, drag } = renderInMap();
    drag(-300, 100);
    fireEvent.doubleClick(handle);
    expect(stack.style.left).toBe('');
    expect(stack.style.right).toBe('8px');
    expect(stack.style.top).toBe('3.5rem');
  });

  // The double-click was the only way back, which a finger rarely lands.
  it('offers Reset position once moved, which puts it back in its corner as a double-click does', () => {
    const { stack, drag } = renderInMap();
    expect(screen.queryByRole('button', { name: 'Reset position' })).toBeNull();

    drag(-300, 100);
    fireEvent.click(screen.getByRole('button', { name: 'Reset position' }));

    expect(stack.style.left).toBe('');
    expect(stack.style.right).toBe('8px');
    expect(stack.style.top).toBe('3.5rem');
    expect(screen.queryByRole('button', { name: 'Reset position' })).toBeNull();
  });

  // On a touch screen the 44-pixel button stood out of the 24-pixel bar, its
  // top cut off by the stack and its foot over the first panel's title.
  it('lets the bar grow to hold Reset position on a touch screen, and keeps it 24 pixels tall in its corner', () => {
    const { handle, drag } = renderInMap();
    expect(handle.className.split(/\s+/)).toContain('pointer-coarse:h-6');

    drag(-300, 100);

    const classes = handle.className.split(/\s+/);
    expect(classes).toContain('pointer-coarse:min-h-6');
    expect(classes).not.toContain('pointer-coarse:h-6');
  });

  it('starts no drag from Reset position, which is as big as a finger', () => {
    const { stack, drag } = renderInMap();
    drag(-300, 100);
    const reset = screen.getByRole('button', { name: 'Reset position' });

    fireEvent.pointerDown(reset, { clientX: 500, clientY: 200, pointerId: 2 });
    fireEvent.pointerMove(reset, { clientX: 400, clientY: 300, pointerId: 2 });
    fireEvent.pointerUp(reset, { pointerId: 2 });

    expect(stack.style.left).toBe('292px');
    expect(stack.style.top).toBe('156px');
    expect(reset.className.split(/\s+/)).toContain('touch-target');
  });

  // The Preview Player View button sits 5rem above the map's bottom edge; a
  // tall stack ran over it and hid the Lights panel's Place button behind it.
  it('stops above the Preview Player View button', () => {
    const { stack } = renderInMap();
    // The map's height less the stack's 3.5rem from the top and 8rem kept at
    // the bottom, never under 6rem; the style engine may fold the sum.
    expect(stack.style.maxHeight.replace(/\s+/g, '')).toMatch(/^max\(6rem,(calc\()?100%-(3\.5rem-8rem|11\.5rem)\)?\)$/);
  });

  // On the compact layout the dock at the map's foot holds Preview over the
  // details card, which 8rem did not leave room for.
  it('stops above the room it is told to leave below it', () => {
    const { container } = render(
      <GmToolPanelContainer containerRef={createRef<HTMLDivElement>()} roomBelow={218}><p>Lights</p></GmToolPanelContainer>
    );
    const maxHeight = (container.firstElementChild as HTMLElement).style.maxHeight.replace(/\s+/g, '');
    expect(maxHeight).toContain('218px');
    expect(maxHeight).not.toContain('8rem');
  });
});

// On the compact layout the stack hides behind Tools.
describe('the stack behind Tools', () => {
  beforeAll(() => {
    HTMLElement.prototype.setPointerCapture = () => {};
  });

  it('is hidden and still mounted while hidden, its panels kept', () => {
    const { container, rerender } = render(
      <GmToolPanelContainer containerRef={createRef<HTMLDivElement>()} hidden><p>Fog of War</p></GmToolPanelContainer>
    );
    const stack = container.firstElementChild as HTMLElement;
    expect(stack).toHaveAttribute('hidden');
    expect(screen.getByText('Fog of War')).toBeInTheDocument();

    rerender(<GmToolPanelContainer containerRef={createRef<HTMLDivElement>()}><p>Fog of War</p></GmToolPanelContainer>);
    expect(stack).not.toHaveAttribute('hidden');
  });

  it('offers Hide tools in its handle, 44 pixels in a handle as tall, and starts no drag from it', () => {
    const onHide = vi.fn();
    render(<GmToolPanelContainer containerRef={createRef<HTMLDivElement>()} onHide={onHide}><p>Fog of War</p></GmToolPanelContainer>);
    const handle = screen.getByTitle(/Drag to move the panels/);
    const hide = screen.getByRole('button', { name: 'Hide tools' });

    expect(handle).toContainElement(hide);
    expect(classesOf(hide)).toContain('size-11');
    expect(classesOf(handle)).toContain('min-h-11');
    expect(classesOf(handle)).not.toContain('pointer-coarse:h-6');
    fireEvent.pointerDown(hide, { clientX: 500, clientY: 200, pointerId: 3 });
    fireEvent.click(hide);
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it('offers no Hide tools without a way to hide', () => {
    render(<GmToolPanelContainer containerRef={createRef<HTMLDivElement>()}><p>Fog of War</p></GmToolPanelContainer>);
    expect(screen.queryByRole('button', { name: 'Hide tools' })).toBeNull();
  });

  // Dragged up over the compact layout's band, it covered Map controls,
  // where Tools is.
  it('keeps a dragged stack under the least top it is given', () => {
    const { stack, drag } = renderInMap({ topLimit: 62 });
    drag(0, -500);
    expect(stack.style.top).toBe('62px');
  });

  it('leaves a hidden stack where it is, and brings it onto the map once shown', () => {
    const { stack, drag, resize, setHidden } = renderInMap();
    drag(0, 250);
    setHidden(true);
    resize(500, 400);
    expect(stack.style.left).toBe('592px');
    expect(stack.style.top).toBe('300px');

    setHidden(false);
    resize(500, 400);
    expect(stack.style.left).toBe('300px');
    expect(stack.style.top).toBe('100px');
  });
});
