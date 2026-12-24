/**
 * The widths of the desktop table's three columns, with the real panel
 * library: the map's smallest share, the arrangement a browser remembers and
 * what a double-click on a divider puts back.
 *
 * jsdom lays nothing out, so the test answers what the library asks the
 * browser: each column is as wide as its share of the row, and the columns
 * and dividers stand side by side. The library does the rest.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, createEvent, cleanup } from '@testing-library/react';
import { CampaignStatus } from '@/types';
import type { Campaign } from '@/types';
import DesktopTable from '../DesktopTable';

vi.mock('@/hooks/useLeaveGuard', () => ({ useLeavePage: () => () => undefined }));
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ userRole: 'PLAYER' }) }));
vi.mock('@/components/campaign/SessionSidebar', () => ({ default: () => null }));
vi.mock('@/components/ConnectionStatus', () => ({ default: () => null }));

/** Where the panel library's `useDefaultLayout` keeps the table's arrangement. */
const STORED_LAYOUT = 'react-resizable-panels:cozyvtt-session-layout';
const DIVIDER = 6;
const HEIGHT = 700;
/** The row's width: the narrowest at which the page draws this table. */
let rowWidth = 1024;

/**
 * A column's share of the row, in per cent. The library's flex-grow values
 * are shares on a scale of its own, so each is read against their sum.
 */
function share(id: 'party' | 'map' | 'rail'): number {
  const grow = (column: string) => Number(document.getElementById(column)!.style.flexGrow);
  return (grow(id) / (grow('party') + grow('map') + grow('rail'))) * 100;
}

/** Where an element of the row is, from the shares the library has given. */
function box(element: Element): { left: number; width: number } {
  const row = element.parentElement;
  const isItem = element.hasAttribute('data-panel') || element.hasAttribute('data-separator');
  if (!row || !isItem) {
    return { left: 0, width: element.querySelector(':scope > [data-panel]') ? rowWidth : 0 };
  }
  const items = [...row.children];
  const panels = items.filter((item): item is HTMLElement => item instanceof HTMLElement && item.hasAttribute('data-panel'));
  const room = rowWidth - DIVIDER * (items.length - panels.length);
  // A column with no share yet, before the first measurement, takes a third.
  const grow = (panel: HTMLElement) => (panel.style.flexGrow === '' ? 100 / panels.length : Number(panel.style.flexGrow));
  const total = panels.reduce((sum, panel) => sum + grow(panel), 0);
  const widthOf = (item: Element) =>
    item instanceof HTMLElement && item.hasAttribute('data-panel') ? (room * grow(item)) / total : DIVIDER;
  const left = items.slice(0, items.indexOf(element)).reduce((sum, item) => sum + widthOf(item), 0);
  return { left, width: widthOf(element) };
}

const measured = ['offsetWidth', 'offsetHeight', 'offsetLeft'] as const;

beforeAll(() => {
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
});

beforeEach(() => {
  rowWidth = 1024;
  window.localStorage.clear();
  const answers: Record<(typeof measured)[number], (element: Element) => number> = {
    offsetWidth: (element) => box(element).width,
    offsetHeight: () => HEIGHT,
    offsetLeft: (element) => box(element).left,
  };
  for (const name of measured) {
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) { return answers[name](this); },
    });
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const { left, width } = box(this);
    return new DOMRect(left, 0, width, HEIGHT);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const name of measured) Reflect.deleteProperty(HTMLElement.prototype, name);
});

function openTable() {
  render(
    <DesktopTable
      campaign={{ id: 'c1', name: 'Test', status: CampaignStatus.ACTIVE } as Campaign}
      isOwner={false}
      openTools={{ maps: false, tokens: false, creatures: false, templates: false, spirit: false, atmosphere: false, settings: false }}
      onOpenTool={() => undefined}
      onOpenDocuments={() => undefined}
      onOpenShortcuts={() => undefined}
    />,
  );
  const [besideParty, besideRail] = document.querySelectorAll<HTMLElement>('[data-separator]');
  return { besideParty, besideRail };
}

/** A mouse press on a divider, carried to `to` pixels from the row's left. */
function drag(divider: HTMLElement, to: number) {
  const from = box(divider).left + DIVIDER / 2;
  const send = (element: Element, type: 'pointerDown' | 'pointerMove' | 'pointerUp', clientX: number) =>
    fireEvent(element, createEvent[type](element, {
      pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0,
      buttons: type === 'pointerUp' ? 0 : 1, clientX, clientY: 100,
    }));
  send(divider, 'pointerDown', from);
  send(divider, 'pointerMove', to);
  send(divider, 'pointerUp', to);
}

function doubleClick(divider: HTMLElement) {
  fireEvent.dblClick(divider, { clientX: box(divider).left + DIVIDER / 2, clientY: 100 });
}

describe("the map's smallest width", () => {
  it('is kept when the divider beside the party panel is dragged all the way across', () => {
    const { besideParty } = openTable();
    drag(besideParty, rowWidth);
    expect(share('map')).toBeCloseTo(30, 1);
  });

  it('is kept when End is pressed on the divider beside the party panel', () => {
    const { besideParty } = openTable();
    fireEvent.keyDown(besideParty, { key: 'End' });
    expect(share('map')).toBeCloseTo(30, 1);
  });

  it('is kept when Home is pressed on the divider beside the session rail', () => {
    const { besideRail } = openTable();
    fireEvent.keyDown(besideRail, { key: 'Home' });
    expect(share('map')).toBeCloseTo(30, 1);
  });

  it('is given back to a remembered arrangement that has the map below it', () => {
    window.localStorage.setItem(STORED_LAYOUT, JSON.stringify({ party: 97, map: 3, rail: 0 }));
    openTable();
    expect(share('map')).toBeCloseTo(30, 1);
    expect(share('party')).toBeCloseTo(70, 1);
    expect(share('rail')).toBe(0);
  });
});

describe('a double-click on a divider', () => {
  // Wide enough that no column's usual share is under its smallest width.
  beforeEach(() => { rowWidth = 1920; });

  it('puts the party panel back to its usual share, beside it', () => {
    const { besideParty } = openTable();
    drag(besideParty, 800);
    expect(share('party')).toBeGreaterThan(35);
    doubleClick(besideParty);
    expect(share('party')).toBeCloseTo(20, 1);
  });

  it('puts the map back to its usual share, beside the session rail', () => {
    const { besideRail } = openTable();
    drag(besideRail, 1100);
    expect(share('map')).toBeLessThan(45);
    doubleClick(besideRail);
    expect(share('map')).toBeCloseTo(55, 1);
  });
});

it('opens with the usual shares where there is room for them', () => {
  rowWidth = 1920;
  openTable();
  expect(share('party')).toBeCloseTo(20, 1);
  expect(share('map')).toBeCloseTo(55, 1);
  expect(share('rail')).toBeCloseTo(25, 1);
});
