/**
 * The read-only sheets' header text reads on the header colour.
 *
 * The 5E, Fantasy d20 and Horror d100 sheets drew their header text
 * white on any colour, so on a pale custom colour such as white, or a pale
 * preset such as Amber Gold, the name could not be read. Their editors chose
 * dark text there, so the Fantasy d20 sheet and its editor disagreed on Golden.
 */

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { FifthEditionCharacterView } from '../fifth-edition/FifthEditionCharacterView';
import { FifthEditionCharacterEditor } from '../fifth-edition/FifthEditionCharacterEditor';
import { FantasyD20CharacterView } from '../fantasy-d20/FantasyD20CharacterView';
import { FantasyD20CharacterEditor } from '../fantasy-d20/FantasyD20CharacterEditor';
import { HorrorD100CharacterView } from '../horror-d100/HorrorD100CharacterView';
import { HorrorD100CharacterEditor } from '../horror-d100/HorrorD100CharacterEditor';
import { fifthEditionCharacter } from '../fifth-edition/__tests__/fifthEditionFixture';
import { fantasyD20Character } from '../fantasy-d20/__tests__/fantasyD20Fixture';
import { horrorD100Character } from '../horror-d100/__tests__/sheetFixture';
import { headerInk, shouldUseWhiteText } from '@/utils/themeColor';
import { parseRgb, readableTextOn, relativeLuminance } from '@/utils/color';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

const header = (container: HTMLElement) => {
  const found = container.querySelector<HTMLElement>('[data-sheet-header]');
  if (!found) throw new Error('no header');
  return found;
};
const textColour = (element: HTMLElement) =>
  element.className.split(/\s+/).find((name) => name === 'text-white' || name === 'text-black');

describe.each([
  ['5E', (themeColor: string) => <FifthEditionCharacterView character={fifthEditionCharacter({ themeColor })} onEdit={vi.fn()} />],
  ['Fantasy d20', (themeColor: string) => <FantasyD20CharacterView character={fantasyD20Character({ themeColor })} onEdit={vi.fn()} />],
  ['Horror d100', (themeColor: string) => <HorrorD100CharacterView character={horrorD100Character({ themeColor })} onEdit={vi.fn()} />],
])('the %s read-only header', (_system, sheet) => {
  it('is dark on a white custom colour, its softer text and Edit button too', () => {
    const { container } = render(sheet('#ffffff'));
    const top = header(container);
    expect(textColour(top)).toBe('text-black');
    expect(top.querySelector('h2')?.className ?? '').not.toContain('text-white');
    // The empty picture is a dark circle on any header, with a pale figure.
    const paleText = [...top.querySelectorAll('[class*="text-white"]')].filter((element) => !element.closest('.bg-black\\/70'));
    expect(paleText).toEqual([]);
    const edit = screen.getByRole('button', { name: /Edit/ });
    // The fill under its label is the shared one for a pale header (headerInk).
    expect(edit.className).toContain(headerInk('#ffffff').button);
    expect(edit.className).not.toContain('text-white');
  });

  it('stays light on a dark custom colour', () => {
    const { container } = render(sheet('#111111'));
    expect(textColour(header(container))).toBe('text-white');
  });
});

const save = () => Promise.resolve();
const words = (top: HTMLElement) =>
  [...top.querySelectorAll<HTMLElement>('*')].filter((element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()));
/** What fades an element in the header: a colour in part, or an opacity, on it or on what holds it. */
const fadedBy = (element: HTMLElement, top: HTMLElement): string[] => {
  const own = element.className.split(/\s+/).filter((name) => /^(text-(white|black)\/\d+|opacity-\d+)$/.test(name) && name !== 'opacity-100');
  return element === top || !element.parentElement ? own : own.concat(fadedBy(element.parentElement, top));
};

describe.each([
  ['5E sheet', <FifthEditionCharacterView character={fifthEditionCharacter({ themeColor: 'Forest Green' })} onEdit={vi.fn()} />],
  ['Fantasy d20 sheet', <FantasyD20CharacterView character={fantasyD20Character({ themeColor: 'Teal' })} onEdit={vi.fn()} />],
  ['Horror d100 sheet', <HorrorD100CharacterView character={horrorD100Character({ themeColor: 'Dark Forest' })} onEdit={vi.fn()} />],
  ['5E editor', <FifthEditionCharacterEditor character={fifthEditionCharacter({ themeColor: 'Forest Green' })} onSave={save} onCancel={vi.fn()} />],
  ['Fantasy d20 editor', <FantasyD20CharacterEditor character={fantasyD20Character({ themeColor: 'Teal' })} onSave={save} onCancel={vi.fn()} />],
  ['Horror d100 editor', <HorrorD100CharacterEditor character={horrorD100Character({ themeColor: 'Dark Forest' })} onSave={save} onCancel={vi.fn()} />],
])('the words on the header of the %s', (_name, sheet) => {
  it('are in the whole of its text colour', () => {
    const { container } = render(sheet);
    const top = header(container);
    expect(words(top).length).toBeGreaterThan(3);
    expect(words(top).filter((element) => fadedBy(element, top).length > 0).map((element) => element.textContent)).toEqual([]);
  });
});

describe.each([
  ['5E', (themeColor: string) => <FifthEditionCharacterEditor character={fifthEditionCharacter({ themeColor })} onSave={save} onCancel={vi.fn()} />],
  ['Fantasy d20', (themeColor: string) => <FantasyD20CharacterEditor character={fantasyD20Character({ themeColor })} onSave={save} onCancel={vi.fn()} />],
  ['Horror d100', (themeColor: string) => <HorrorD100CharacterEditor character={horrorD100Character({ themeColor })} onSave={save} onCancel={vi.fn()} />],
])('the boxes on the header of the %s editor', (_system, editor) => {
  it.each(['#15803d', '#ffeecc'])('have the fill and the placeholder that read on %s', (hex) => {
    const { container } = render(editor(hex));
    const top = header(container);
    const boxes = [...top.querySelectorAll<HTMLInputElement>('input:not([type="file"]):not([type="color"])')].filter((input) => !input.closest('[role="dialog"]'));
    expect(boxes.length).toBeGreaterThan(4);
    for (const input of boxes) {
      const classes = input.className.split(/\s+/);
      expect(classes, input.getAttribute('aria-label') ?? input.id).toEqual(expect.arrayContaining([...headerInk(hex).box.split(' '), headerInk(hex).text]));
      expect(classes.filter((name) => name.startsWith('bg-'))).toHaveLength(1);
      // Its edge is the text's colour, and the only colour of edge it has.
      expect(classes.filter((name) => /^(?:focus:)?border-(?!\d)/.test(name)).sort()).toEqual([headerInk(hex).boxEdge, 'focus:border-current'].sort());
      expect(fadedBy(input, top)).toEqual([]);
    }
  });
});

describe.each([
  ['5E', <FifthEditionCharacterEditor character={fifthEditionCharacter({ themeColor: '#ffeecc', race: '' })} onSave={save} onCancel={vi.fn()} />, 'Race', 'Class'],
  ['Fantasy d20', <FantasyD20CharacterEditor character={fantasyD20Character({ themeColor: '#ffeecc', ancestry: '' })} onSave={save} onCancel={vi.fn()} />, 'Ancestry', 'Class'],
  ['Horror d100', <HorrorD100CharacterEditor character={horrorD100Character({ themeColor: '#ffeecc', profession: '' })} onSave={save} onCancel={vi.fn()} />, 'Profession', 'Era'],
])('a box the %s editor refused', (_system, editor, label, taken) => {
  it('is a box of paper in the colour of an error, apart from the others, and says it is invalid', () => {
    render(editor);
    expect(screen.getByRole('textbox', { name: label })).toHaveAttribute('aria-invalid', 'false');
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    const refused = screen.getByRole('textbox', { name: label });
    const other = screen.getByRole('textbox', { name: taken });
    const { box, boxEdge, boxRefused, text } = headerInk('#ffeecc');
    const classes = refused.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(boxRefused.split(' ')));
    // Nothing of the header's own box is left on it to argue with that.
    expect(classes).not.toContain(boxEdge);
    expect(classes).not.toContain(text);
    expect(classes).not.toContain(box.split(' ')[0]);
    expect(refused).toHaveAttribute('aria-invalid', 'true');
    expect(other.className.split(/\s+/)).toEqual(expect.arrayContaining([boxEdge, text]));
    expect(other.className).not.toContain('danger');
    expect(other).toHaveAttribute('aria-invalid', 'false');
  });
});

// With no gap between them the box for the name ran up against the experience
// at 1280 px wide.
describe.each([
  ['5E', <FifthEditionCharacterEditor character={fifthEditionCharacter()} onSave={save} onCancel={vi.fn()} />, 'Character name'],
  ['Fantasy d20', <FantasyD20CharacterEditor character={fantasyD20Character()} onSave={save} onCancel={vi.fn()} />, 'Character name'],
])('the header row of the %s editor', (_system, editor, name) => {
  it('keeps the name and the experience apart at every width', () => {
    render(editor);
    const points = screen.getByLabelText('Experience Points').parentElement!;
    const row = points.parentElement!;
    expect(row).toContainElement(screen.getByRole('textbox', { name }));
    expect(row).toHaveClass('gap-4', 'sm:flex-row');
    expect([...row.classList].filter((item) => /^(?:sm|md|lg|xl):gap/.test(item))).toEqual([]);
    // The name gives way; the points keep their width.
    expect(points).toHaveClass('shrink-0');
    expect(row.firstElementChild).toHaveClass('min-w-0');
  });
});

// The circles are drawn in the header's colours, so their text follows it.
describe('the modifiers in the 5E ability circles', () => {
  const circles = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('.w-12.h-12.rounded-full.border-2 > span')];

  it.each([
    ['Amber Gold', 'text-black'],
    ['Classic Red', 'text-white'],
    ['#ffeecc', 'text-black'],
  ])('read on %s, on the sheet and in its editor', (themeColor, expected) => {
    const view = render(<FifthEditionCharacterView character={fifthEditionCharacter({ themeColor })} />);
    expect(circles(view.container).map(textColour)).toEqual(Array(6).fill(expected));
    view.unmount();
    const editor = render(<FifthEditionCharacterEditor character={fifthEditionCharacter({ themeColor })} onSave={save} onCancel={vi.fn()} />);
    expect(circles(editor.container).map(textColour)).toEqual(Array(6).fill(expected));
  });
});

describe('the Fantasy d20 sheet and its editor', () => {
  it('choose the same header text on Golden', () => {
    const view = render(<FantasyD20CharacterView character={fantasyD20Character({ themeColor: 'Golden' })} />);
    const inView = textColour(header(view.container));
    view.unmount();
    const editor = render(
      <FantasyD20CharacterEditor character={fantasyD20Character({ themeColor: 'Golden' })} onSave={() => Promise.resolve()} onCancel={vi.fn()} />
    );
    expect(inView).toBe(textColour(header(editor.container)));
    expect(inView).toBe('text-black');
  });
});

describe('shouldUseWhiteText', () => {
  it('agrees with readableTextOn on which way the text goes', () => {
    for (let value = 0; value <= 255; value += 5) {
      for (const hex of [
        `#${value.toString(16).padStart(2, '0').repeat(3)}`,
        `#${value.toString(16).padStart(2, '0')}4080`,
        `#80${value.toString(16).padStart(2, '0')}20`,
      ]) {
        const background = parseRgb([1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(' '));
        const text = parseRgb(readableTextOn(background.join(' ')));
        expect(shouldUseWhiteText(hex), hex).toBe(relativeLuminance(text) > relativeLuminance(background));
      }
    }
  });
});
