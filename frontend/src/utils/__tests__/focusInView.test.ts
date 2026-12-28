/**
 * What the keyboard reaches is brought wholly into view, with its ring.
 *
 * Tab onto a tool half past the end of a phone's tool row left it there, its
 * ring 18 to 32 px past the edge and the fade of the row's end over it. jsdom
 * lays nothing out, so each box is given its place here.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bringIntoView, keepFocusInView } from '../focusInView';

/** A box that scrolls at 0, 0, `view` px wide and 60 tall, holding buttons 44 px wide, 48 px apart. */
function row({ buttons = 10, view = 300, fades = false } = {}) {
  const box = document.createElement('div');
  box.style.overflowX = 'auto';
  if (fades) box.className = '[mask-image:linear-gradient(to_left,transparent,black_4rem)]';
  const width = buttons * 48 - 4;
  let left = 0;
  const give = (el: HTMLElement, name: string, get: () => number) => Object.defineProperty(el, name, { get, configurable: true });
  give(box, 'scrollWidth', () => width);
  give(box, 'clientWidth', () => view);
  give(box, 'offsetWidth', () => view);
  Object.defineProperty(box, 'scrollLeft', { get: () => left, set: (to: number) => { left = Math.max(0, Math.min(width - view, to)); }, configurable: true });
  box.getBoundingClientRect = () => new DOMRect(0, 0, view, 60);
  const items = Array.from({ length: buttons }, (_, i) => {
    const button = document.createElement('button');
    button.getBoundingClientRect = () => new DOMRect(i * 48 - left, 8, 44, 44);
    box.append(button);
    return button;
  });
  document.body.append(box);
  const seen = (i: number) => { const { left: from, right } = items[i].getBoundingClientRect(); return { before: from, after: view - right }; };
  return { box, items, seen };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('bringIntoView', () => {
  it('scrolls to one half past the end, with room for its ring', () => {
    const { items, seen } = row();
    // The seventh stands at 288 to 332 in 300.
    bringIntoView(items[6]);
    expect(seen(6).after).toBe(6);
  });

  it('scrolls back to one before the start', () => {
    const { box, items, seen } = row();
    box.scrollLeft = 100;
    bringIntoView(items[2]);
    expect(seen(2).before).toBe(6);
  });

  it('keeps it clear of the fade of either end', () => {
    const { box, items, seen } = row({ fades: true });
    bringIntoView(items[5]);
    expect(seen(5).after).toBe(64);
    box.scrollLeft = 150;
    bringIntoView(items[3]);
    expect(seen(3).before).toBe(64);
  });

  it('goes to the very end for the last, where nothing fades', () => {
    const { box, items } = row({ fades: true });
    bringIntoView(items[9]);
    expect(box.scrollLeft).toBe(476 - 300);
  });

  it('puts it in the middle of a row too narrow for both fades', () => {
    const { items, seen } = row({ fades: true, view: 120 });
    bringIntoView(items[4]);
    expect(seen(4)).toEqual({ before: 38, after: 38 });
  });

  it('leaves one in view where it is, and one bigger than the box', () => {
    const { box, items } = row();
    bringIntoView(items[2]);
    expect(box.scrollLeft).toBe(0);
    items[3].getBoundingClientRect = () => new DOMRect(144, 8, 500, 44);
    bringIntoView(items[3]);
    expect(box.scrollLeft).toBe(0);
  });

  it('does not count the room a scrollbar takes', () => {
    const { box, items } = row();
    // As a box that scrolls down does: 15 px of its width are the bar's.
    box.getBoundingClientRect = () => new DOMRect(0, 0, 315, 60);
    Object.defineProperty(box, 'offsetWidth', { get: () => 315, configurable: true });
    bringIntoView(items[6]);
    expect(items[6].getBoundingClientRect().right).toBe(294);
  });

  it('moves no box that does not scroll', () => {
    const { box, items } = row();
    box.style.overflowX = 'hidden';
    bringIntoView(items[6]);
    expect(box.scrollLeft).toBe(0);
  });
});

describe('keepFocusInView', () => {
  let stop: () => void;
  beforeEach(() => { stop = keepFocusInView(); });
  afterEach(() => { stop(); vi.restoreAllMocks(); });
  const key = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));

  it('brings what a key gives the focus into view, and not what a press does', () => {
    const { box, items } = row();
    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    items[6].focus();
    expect(box.scrollLeft).toBe(0);
    key();
    items[7].focus();
    expect(box.scrollLeft).toBe(7 * 48 + 44 + 6 - 300);
  });

  it('stops when it is told to', () => {
    const { box, items } = row();
    stop();
    key();
    items[7].focus();
    expect(box.scrollLeft).toBe(0);
  });
});
