/**
 * No control is drawn inside another. A character's card was a button that held
 * the button of its menu: a screen reader reads such a card as one control, and
 * Enter on the menu's button opened the card.
 */

import { describe, it, expect } from 'vitest';
import { controlsNested, pressedByNoKey } from '@/test/nestedControls';

const sources = Object.entries(import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true }));
const nested = controlsNested(sources);

/** Boxes in a row that rolls, by file, with how many and why: the row rolls on the sheet that is read, and has its boxes on the one that is edited. */
const NEVER_TOGETHER: Record<string, number> = {
  'horror-d100/components/CharacteristicBlock.tsx': 1,
  'horror-d100/components/SkillsList.tsx': 2,
};

it('no control of the app is inside another', () => {
  expect(sources.length).toBeGreaterThan(200);
  const isApart = (place: string) => Object.keys(NEVER_TOGETHER).some((end) => place.includes(`/${end}:`));
  expect(nested.filter((place) => !isApart(place))).toEqual([]);
  for (const [end, count] of Object.entries(NEVER_TOGETHER)) {
    expect(nested.filter((place) => place.includes(`/${end}:`)), end).toHaveLength(count);
    expect(sources.find(([file]) => file.endsWith(`/${end}`))?.[1], end).toMatch(/const isClickable = !!onRoll && !editable\b/);
  }
});

// A row of the roster opened its character's sheet by a click alone.
it('nothing that a click presses is out of the reach of the keyboard', () => {
  expect(pressedByNoKey(sources)).toEqual([]);
});

describe('the check of what a click presses', () => {
  const found = (drawn: string, ...others: string[]) => pressedByNoKey([`const Row = () => (${drawn});`, ...others].map((source, i): [string, string] => [`${i}.tsx`, source]));

  it.each([
    ['a box', '<div onClick={open}><p>Aria</p></div>'],
    ['one that answers in some cases', '<motion.li onClick={onRoll ? () => onRoll() : undefined}>Aria</motion.li>'],
    ['one with only a file box out of sight', '<div onClick={open}><input type="file" className="hidden" /></div>'],
    ['one that only says it is a button', '<div role="button" tabIndex={0} onClick={open}>Aria</div>'],
  ])('finds %s', (_what, drawn) => {
    expect(found(drawn)).toHaveLength(1);
  });

  it.each([
    ['a button', '<button onClick={open}>Aria</button>'],
    ['a box with a key that does the same', '<div role="button" tabIndex={0} onClick={open} onKeyDown={onKey}>Aria</div>'],
    ['a row that rolls', '<div onClick={roll} {...rollControl("Climb")}>Climb</div>'],
    ['a box with a button in it', '<div onClick={open}>{shown && <span><button>Open</button></span>}</div>'],
    ['what keeps a click from the box around it', '<div onClick={(e) => e.stopPropagation()}>Aria</div>'],
    ['the shade behind a window', '<div aria-hidden="true" onClick={close} />'],
  ])('leaves %s', (_what, drawn) => {
    expect(found(drawn)).toEqual([]);
  });

  it('leaves a box with a button that another component draws', () => {
    expect(found('<div onClick={open}><Press /></div>', 'const Press = () => <button>Open</button>;')).toEqual([]);
  });
});

describe('the check', () => {
  const inFile = (drawn: string, ...others: string[]) =>
    controlsNested([`const Card = () => (${drawn});`, ...others].map((source, i): [string, string] => [`${i}.tsx`, source])).map((one) => one.replace(/^0\.tsx:\d+ /, ''));

  it.each([
    ['a button in an element that acts as one', '<div role="button" tabIndex={0}><span><button>Menu</button></span></div>'],
    ['a link in a button', '<motion.button><a href="/">Out</a></motion.button>'],
    ['a box to type in in a link', '<Link to="/"><input /></Link>'],
    ['a button in a row that rolls', '<div {...rollControl("Climb")}><button>Spend</button></div>'],
    ['one in a branch of a list', '<button>{rows.map((row) => row.open && <button>Close</button>)}</button>'],
  ])('finds %s', (_what, drawn) => {
    expect(inFile(drawn)).toHaveLength(1);
  });

  it('finds one that another component draws, or draws its children in', () => {
    expect(inFile('<button><Menu /></button>', 'const Menu = () => <p><button>Open</button></p>;')).toEqual(['<Menu> in <button> at 1']);
    expect(inFile('<Press><a href="/">Out</a></Press>', 'export function Press({ children }) { return <button>{children}</button>; }')).toEqual(['<a> in <Press> at 1']);
  });

  it('finds one kept under a name', () => {
    expect(controlsNested([['0.tsx', 'const Card = () => { const menu = <button>Menu</button>; return <a href="/">{menu}</a>; };']])).toHaveLength(1);
  });

  it('leaves a box in its label, one beside another, and what is drawn on the body', () => {
    expect(inFile('<label><input /></label>')).toEqual([]);
    expect(inFile('<div onClick={open}><button>Open</button><button>Menu</button></div>')).toEqual([]);
    expect(inFile('<button><Window /></button>', 'const Window = () => createPortal(<button>Close</button>, document.body);')).toEqual([]);
  });
});
