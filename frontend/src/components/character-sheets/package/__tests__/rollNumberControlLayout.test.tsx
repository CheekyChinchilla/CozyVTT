/**
 * How the control of a number that goes back after a roll fits a narrow
 * place: a sheet's cell of three columns, beside a roll button. Its box sat
 * in a column that shrank under it, so plus was drawn over the box, and the
 * bounds hint drawn in that column widened it or ran one letter a line. The
 * row now narrows its box and wraps its parts, and the hint is drawn under
 * the whole control. What a browser lays out is measured there; these hold
 * the structure and the classes that carry it, and the names a screen reader
 * hears.
 */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PackageNumberField } from '@/utils/rules/packageDefinition';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { RollNumberControl } from '../RollNumberControl';
import { PackageNumberInput } from '../PackageNumberInput';
import { ValueWithRoll } from '../fields/ValueWithRoll';
import type { SheetReading } from '../sheetValues';
import { holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const EXTRA: PackageNumberField = { id: 'extra_dice', label: 'Extra dice', type: 'number', min: 0, max: 3, default: 0, afterRoll: 'reset' };
const HINT = 'A whole number from 0 to 3';

function control(compact = false, showLabel = false) {
  render(<LayoutProvider compact={compact}><RollNumberControl field={EXTRA} value={1} onChange={vi.fn()} showLabel={showLabel} /></LayoutProvider>);
  return {
    group: screen.getByRole('group', { name: 'Extra dice' }),
    fewer: screen.getByRole('button', { name: 'One fewer: Extra dice' }),
    box: screen.getByRole('spinbutton', { name: 'Extra dice' }),
    more: screen.getByRole('button', { name: 'One more: Extra dice' }),
  };
}

const classes = (element: Element) => element.className.split(/\s+/);

describe('the parts of the control', () => {
  it('sit side by side in one row that wraps, the box beside the buttons in no column of its own', () => {
    const { fewer, box, more } = control();
    const row = box.parentElement;
    expect(row).not.toBeNull();
    expect(fewer.parentElement).toBe(row);
    expect(more.parentElement).toBe(row);
    expect([...(row?.children ?? [])]).toEqual([fewer, box, more]);
    expect(classes(row as Element)).toEqual(expect.arrayContaining(['flex', 'flex-wrap']));
  });

  it('give the box a place that narrows to 40 px and grows to 64, and keep each button its size', () => {
    const { fewer, box, more } = control();
    // 64 px where there is room, the width it had; from 40 px up in a narrow cell before its parts wrap.
    expect(classes(box)).toEqual(expect.arrayContaining(['w-16', 'basis-10', 'grow', 'min-w-10', 'max-w-16']));
    for (const button of [fewer, more]) expect(classes(button)).toContain('shrink-0');
  });

  it('keep 44 px for a finger on the phone layout', () => {
    const { fewer, box, more } = control(true);
    for (const each of [fewer, box, more]) expect(classes(each)).toContain('min-h-11');
    for (const each of [fewer, more]) expect(classes(each)).toEqual(expect.arrayContaining(['min-w-11', 'touch-target']));
  });

  it('keep the names a screen reader hears, the label above them where the control shows it', () => {
    const { group, fewer, more } = control(false, true);
    expect(group).toHaveAccessibleName('Extra dice');
    expect(within(group).getAllByRole('button')).toEqual([fewer, more]);
    expect(within(group).getByText('Extra dice')).toBeInTheDocument();
  });
});

describe('the bounds hint', () => {
  function outside() {
    const parts = control();
    fireEvent.change(parts.box, { target: { value: '9' } });
    return { ...parts, hint: screen.getByText(HINT) };
  }

  it('is drawn under the whole control, after its row and outside it, and the box still names it', () => {
    const { group, box, hint } = outside();
    const row = box.parentElement as HTMLElement;
    expect(group).toContainElement(hint);
    expect(row).not.toContainElement(hint);
    expect(row.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveAttribute('aria-describedby', hint.id);
    expect(box).toHaveAccessibleDescription(HINT);
  });

  it('takes the control\'s width and adds none of its own, and wraps between words', () => {
    const { hint } = outside();
    const place = hint.parentElement as HTMLElement;
    expect(classes(place)).toEqual(expect.arrayContaining(['contain-inline-size', 'wrap-break-word']));
  });

  it('leaves a button at a bound marked unavailable', () => {
    render(<LayoutProvider compact={false}><RollNumberControl field={EXTRA} value={3} onChange={vi.fn()} /></LayoutProvider>);
    expect(screen.getByRole('button', { name: 'One more: Extra dice' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'One fewer: Extra dice' })).not.toHaveAttribute('aria-disabled');
  });
});

describe('the editor\'s number box', () => {
  it('still draws its hint straight after the box where no host lays it out', () => {
    const { container } = render(<PackageNumberInput value={9} bounds={{ min: 0, max: 3, integer: true }} onChange={vi.fn()} aria-label="Knead rating" className="w-full" />);
    const box = screen.getByRole('spinbutton', { name: 'Knead rating' });
    const hint = screen.getByText(HINT);
    expect([...container.children]).toEqual([box, hint]);
    expect(box).toHaveAttribute('aria-describedby', hint.id);
    expect(box.className).toBe('w-full');
  });
});

describe('a number drawn as its control beside a roll button', () => {
  it('lets the roll button go under the control where the two do not fit side by side', () => {
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
    const sheet = installedEntry(EXAMPLE_ID)?.sheet;
    if (sheet === undefined || sheet === null) throw new Error('The definition was not held');
    const field: PackageNumberField = { ...EXTRA, roll: { dice: '{extra_dice}d6' } };
    const reading: SheetReading = { stored: new Map(), values: sheet.over({ extra_dice: 2 }), shown: () => true, roll: vi.fn(), numbers: null };
    render(<ValueWithRoll field={field} reading={reading}><span data-testid="control" /></ValueWithRoll>);
    const cell = screen.getByTestId('control').parentElement as HTMLElement;
    expect(within(cell).getByRole('button', { name: /^Roll / })).toBeInTheDocument();
    expect(classes(cell)).toContain('flex-wrap');
  });
});
