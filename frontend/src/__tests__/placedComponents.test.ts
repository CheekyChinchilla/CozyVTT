/**
 * A component's words read on whatever it is put on: 4.5:1 or more, in every
 * theme. nestedColours.test.ts measures each file by itself, so a component
 * that names no solid fill passed there as if it stood on the page, and could
 * not be read in one of the dark panels over the map. Here each is measured on
 * the ground of every place it is used (test/placedComponents.ts).
 */

import { describe, it, expect } from 'vitest';
import { PRESET_THEMES, pageEnd, type ThemeColors } from '@/themes';
import { colourNamed } from '@/test/classColours';
import { LEAST, contrastOfDrawn } from '@/test/nestedColours';
import { isSolid, placedComponents } from '@/test/placedComponents';

const sources = import.meta.glob<string>(['/src/**/*.tsx', '/src/components/**/index.ts', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });
const app = placedComponents(sources);

/** The dark panels over the map let some of it through: a white one, or a black one. */
const DARK = /^stone-(?:[789]00|950)\//;

/** What reads too faintly in `theme` where it is put, with the places on the way there. */
function tooFaint({ drawn, groundsOf }: typeof app, theme: ThemeColors): string[] {
  const pages = [theme.bgBase, theme.bgSurface, theme.paper, pageEnd(theme)];
  const maps = ['white', 'black'].map((map) => colourNamed(map, theme));
  return [...drawn].flatMap(([component, words]) => {
    // What stands on a solid fill of its own is measured by itself.
    const onOthers = words.filter(({ fills, colour }) => !isSolid(fills[0]) || colour === null);
    return onOthers.length === 0 ? [] : groundsOf(component).flatMap((ground) => onOthers.flatMap(({ what, line, colour, fills }) => {
      const [drawnIn, on] = [colour ?? ground.colour, isSolid(fills[0]) ? fills : [...ground.fills, ...fills]];
      if (!drawnIn || ground.path.length === 0) return [];
      const lowest = Math.min(...(on.some((fill) => DARK.test(fill)) ? maps : pages).map((under) => contrastOfDrawn({ what, line, colour: drawnIn, fills: on }, under, theme)));
      return lowest < LEAST[what] ? [`${component.replace('/src/', '')}:${line} ${what} ${drawnIn} on ${on.join(' on ')}: ${lowest.toFixed(2)}, put at ${ground.path[0]}`] : [];
    }));
  });
}

describe('the words of a component on what it is put on', () => {
  it('are looked for wherever a component is used', () => {
    expect(app.uses.length).toBeGreaterThan(1200);
    expect(new Set(app.uses.map(({ component }) => component)).size).toBeGreaterThan(350);
    // The notice of an ended sign-in, in every form that keeps what is typed.
    const notice = app.uses.filter(({ component }) => / (?:SignedOutNotice|KeptWhileSignedOut)$/.test(component));
    expect(new Set(notice.map(({ file, line }) => `${file}:${line}`)).size).toBeGreaterThan(40);
    expect(notice.some(({ fills }) => fills.some((fill) => DARK.test(fill)))).toBe(true);
  });

  it.each(PRESET_THEMES.map(({ name, colors }) => [name, colors] as const))('read in %s', (_name, theme) => {
    expect(tooFaint(app, theme)).toEqual([]);
  });
});

describe('what a component is put on', () => {
  const NOTE = 'export default function Note() { return <p className="bg-danger/10 text-ink">Gone</p>; }';
  const put = (panel: string, more: Record<string, string> = {}) => placedComponents({ '/src/Note.tsx': NOTE, '/src/Panel.tsx': panel, ...more });
  const under = (read: typeof app, name = '/src/Note.tsx Note') => read.groundsOf(name).map(({ fills, colour }) => ({ fills, colour }));

  it('is the fills around it, on those around what uses it', () => {
    const read = put("import Note from './Note';\nexport const Panel = () => <div className=\"bg-ink/5\"><Note /></div>;", {
      '/src/Page.tsx': "import { Panel } from '@/Panel';\nexport default function Page() { return <main className=\"bg-stone-800/90 text-white\"><Panel /></main>; }",
    });
    expect(under(read)).toEqual([{ fills: ['stone-800/90', 'ink/5'], colour: 'white' }]);
    expect(tooFaint(read, PRESET_THEMES[0].colors)).toHaveLength(1);
  });

  it('is the fills of the component it is given to', () => {
    const read = put("import Note from './Note';\nimport { Card } from './ui';\nexport const Panel = () => <Card><Note /></Card>;", {
      '/src/ui/index.ts': "export { default as Card } from './Card';",
      '/src/ui/Card.tsx': 'export default function Card({ children }) { return <div className="bg-paper"><div className="bg-info/10">{children}</div></div>; }',
    });
    expect(under(read)).toEqual([{ fills: ['paper', 'info/10'], colour: null }]);
  });

  it('is a window\'s own fill in a window, whoever opens it', () => {
    const read = put("import Note from './Note';\nimport Win from './Win';\nexport const Panel = () => <div className=\"bg-stone-800/90\"><Win foot={<Note />} /></div>;", {
      '/src/Win.tsx': 'export default function Win({ foot, children }) { return createPortal(<div className="bg-surface/95">{children}{foot}</div>, document.body); }',
    });
    expect(under(read)).toEqual([{ fills: ['surface'], colour: 'ink' }]);
  });
});
