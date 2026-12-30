/**
 * The rules every component's markup keeps to, read from the source of the
 * whole app, each with examples that break it and that keep it.
 */
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import { SOURCES } from '@/test/caughtErrors';
import { controlsWithNoName } from '@/test/controlNames';
import { madeForMemoised } from '@/test/memoised';
import { controlsNested, pressedByNoKey } from '@/test/nestedControls';
import { parsed } from '@/test/nestedColours';
import { sameNameOnEachRow } from '@/test/rowNames';

type Files = [path: string, source: string][];
const app: Files = Object.entries(SOURCES).filter(([path]) => path.endsWith('.tsx'));

/** The files whose source `breaks` a rule. */
const filesThat = (files: Files, breaks: (source: string) => boolean) => files.filter(([, source]) => breaks(source)).map(([path]) => path);

/** Each `<main>` drawn with no title in it, in the header over it, or in a part of the app it draws. */
function untitled(files: Files): string[] {
  const found: string[] = [];
  const hasTitle = (page: string) => page.includes('<h1') || [...page.matchAll(/<([A-Z]\w+)/g)].some(([, name]) => files.some(([path, source]) => path.endsWith(`/${name}.tsx`) && source.includes('<h1')));
  // Drawn while the page loads: the title comes after.
  const isLoading = (page: string) => /Skeleton\b|animate-spin/.test(page) && !/<button|<Button/.test(page);
  for (const [path, source] of files.filter(([, text]) => text.includes('<main'))) {
    const look = (node: ts.Node, whole: string | null): void => {
      const drawn = whole ?? (ts.isJsxElement(node) || ts.isJsxFragment(node) ? node.getText() : null);
      if (drawn && ts.isJsxOpeningElement(node) && node.tagName.getText() === 'main' && !hasTitle(drawn) && !isLoading(drawn)) found.push(path);
      ts.forEachChild(node, (inner) => look(inner, drawn));
    };
    look(parsed(source), null);
  }
  return found;
}

/** The parts a rule leaves out, by the end of their path, with why. */
type Except = Record<string, string>;
/** The row rolls on the sheet that is read, and has its boxes on the one that is edited. */
const NEVER_TOGETHER: Except = {
  'horror-d100/components/CharacteristicBlock.tsx': 'isClickable is off while the sheet is edited',
  'horror-d100/components/SkillsList.tsx': 'isClickable is off while the sheet is edited',
};
const ONE_AT_A_TIME: Except = {
  'pages/AdminPage.tsx': 'the panel opened under one user or asset, which closes any other and names it',
  'admin/ConfirmByEmail.tsx': 'the panel opened under one user, which names them',
  'campaign/TokenTransferConfirmation.tsx': 'the question under one map, which names it',
  'admin/game-systems/BackupNotice.tsx': 'the same thing from every row: the Backups tab',
  'package/PackageSheetView.tsx': 'a preview of a sheet, which has no Edit',
  'package/RetiredValues.tsx': 'a preview of a sheet, which keeps no such values',
  'documents/NewDocumentDialog.tsx': 'two formats, each with its own word',
};

interface Rule { name: string; broken: (files: Files) => string[]; except?: Except; breaks: string[]; keeps: string[] }
const inRow = (drawn: string) => `const List = () => <ul>{maps.map((map) => <li key={map.id}>${drawn}</li>)}</ul>;`;

const RULES: Rule[] = [
  {
    name: 'every button, link, box and list has a name',
    broken: (files) => files.flatMap(([path, source]) => controlsWithNoName(source).map((one) => `${path}:${one}`)),
    breaks: [
      '<button onClick={next}><ChevronRight className="w-4 h-4" /></button>', '<button>×</button>', "<Button>{busy ? <Loader2 /> : 'Save'}</Button>",
      '<Link to="/"><img src={logo} alt="" /></Link>', '<div><p>Email</p><input value={email} /></div>', '<select value={scope}><option value="">All Scopes</option></select>',
    ],
    keeps: [
      '<button><X /> Close</button>', '<button aria-label="Next page"><ChevronRight /></button>', '<label>Email <input value={email} /></label>',
      '<div><label htmlFor={`${id}-email`}>Email</label><input id={`${id}-email`} /></div>', '<input placeholder="Search by name" />', '<input {...props} />',
    ],
  },
  {
    name: 'no control is inside another',
    broken: controlsNested,
    except: NEVER_TOGETHER,
    breaks: [
      '<div role="button" tabIndex={0}><span><button>Menu</button></span></div>', '<div {...rollControl("Climb")}><button>Spend</button></div>',
      '<button><Menu /></button>; const Menu = () => <p><button>Open</button></p>',
      '<Press><a href="/">Out</a></Press>; function Press({ children }) { return <button>{children}</button>; }',
    ],
    keeps: ['<label><input /></label>', '<div onClick={open}><button>Open</button><button>Menu</button></div>', '<button><Window /></button>; const Window = () => createPortal(<button>Close</button>, document.body)'],
  },
  {
    name: 'what a click presses can be pressed with a key',
    broken: pressedByNoKey,
    breaks: ['<div onClick={open}><p>Aria</p></div>', '<div role="button" tabIndex={0} onClick={open}>Aria</div>'],
    keeps: [
      '<div role="button" tabIndex={0} onClick={open} onKeyDown={onKey}>Aria</div>', '<div onClick={open}>{shown && <span><button>Open</button></span>}</div>',
      '<div onClick={(e) => e.stopPropagation()}>Aria</div>', '<div aria-hidden="true" onClick={close} />',
    ],
  },
  {
    name: 'a control in a row or on a card says which it is for',
    broken: sameNameOnEachRow,
    except: ONE_AT_A_TIME,
    breaks: [
      '<button><Check /> Set Active</button>', '<button aria-label="Edit">{map.name}</button>', '<select title="Change scope"><option>{map.name}</option></select>',
      '<textarea value={map.notes} />', '<label><input type="checkbox" checked={map.worn} /> Equip</label>',
    ].map(inRow).concat(`${inRow('<Card />')} const Card = () => <Actions />; function Actions() { return <button>Edit</button>; }`),
    keeps: [
      '<button aria-label={`Set Active: ${map.name}`}>Set Active</button>', '<button>{map.name}</button>', '<label htmlFor={map.id}>{map.name}</label><input id={map.id} />',
      '<Modal><button>Cancel</button></Modal>',
    ].map(inRow),
  },
  {
    name: 'a memoised component is given nothing made at each draw',
    broken: madeForMemoised,
    breaks: ['const Row = memo(RowInner); const List = () => <Row a={() => 1} />', 'const Row = memo(RowInner); function List() { const open = () => undefined; return <Row a={x ? open : null} />; }'],
    keeps: ['const Row = memo(RowInner); const FIXED = []; function List() { const kept = useStableHandler(open); return <Row a={kept} b={FIXED} />; }'],
  },
  {
    name: 'what fills the window has a main part, which Skip to main content finds',
    broken: (files) => filesThat(files, (source) => (/\bmin-h-page\b/.test(source) && !source.includes('<main')) || /<main\s(?![^>]*id="main-content")/.test(source)),
    breaks: ['<div className="min-h-page" />', '<main className="p-4" />'],
    keeps: ['<div className="min-h-page"><main id="main-content" /></div>'],
  },
  {
    name: 'every main part has a title',
    broken: untitled,
    breaks: ['<div><main id="main-content"><p>Refused</p><Button>Back</Button></main></div>'],
    keeps: ['<div><h1>Maps</h1><main id="main-content" /></div>', '<main id="main-content"><Loader2 className="animate-spin" /></main>'],
  },
  {
    // Text for a screen reader alone is laid out from the page in a box that is not positioned, and the page grows by the length of the sheet.
    name: 'the box a sheet scrolls in is positioned',
    broken: (files) => filesThat(files.filter(([path]) => !path.startsWith('/') || /\/character-sheets\/|\/CharacterSheet\w*\.tsx|\/PackagePreview\.tsx/.test(path)), (source) =>
      [...source.matchAll(/className="([^"]*\boverflow-(?:y-)?auto\b[^"]*)"/g)].some(([, classes]) => !/(?:^|\s)(?:relative|absolute|fixed|sticky)(?:\s|$)/.test(classes))),
    breaks: ['<div className="flex-1 overflow-y-auto" />'],
    keeps: ['<div className="relative overflow-y-auto" />'],
  },
  {
    name: 'a choice of a game system says so when the systems could not be read',
    broken: (files) => filesThat(files, (source) => /\bofferedSystems\(\)/.test(source) && !source.includes('<GameSystemsNotLoaded')),
    breaks: ['<Select>{offeredSystems().map(option)}</Select>'],
    keeps: ['<><Select>{offeredSystems().map(option)}</Select><GameSystemsNotLoaded /></>'],
  },
];

// The parser keeps what it has read, so each file is read once for all the rules.
beforeAll(() => app.forEach(([, source]) => parsed(source)));

describe.each(RULES)('$name', ({ broken, except = {}, breaks, keeps }) => {
  /** One file, as `const One = () => …;` where it is markup alone. */
  const file = (source: string): Files => [['0.tsx', /^(?:const|function) /.test(source) ? source : `const One = () => ${source};`]];

  it('in the whole app', () => {
    expect(broken(app).filter((place) => !Object.keys(except).some((end) => place.includes(`/${end}`)))).toEqual([]);
  });

  it('as its examples show', () => {
    for (const source of breaks) expect(broken(file(source)), source).toHaveLength(1);
    for (const source of keeps) expect(broken(file(source)), source).toEqual([]);
  });
});
