/**
 * Every button, link, box and list has a name. A list to choose the files of
 * and the arrows from page to page had none, so a screen reader said "combo
 * box" and "button" for them, and nothing of what they do.
 */

import { describe, it, expect } from 'vitest';
import { controlsWithNoName } from '@/test/controlNames';

const sources = Object.entries(import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true }));

// Reading the whole app takes more than a second on a slow machine, so it is read in parts.
const PARTS = 4;

it.each(Array.from({ length: PARTS }, (_, part) => part))('names every control in the app, part %i', (part) => {
  const read = sources.filter((_source, at) => at % PARTS === part);
  expect(read.length).toBeGreaterThan(25);
  const found = read.flatMap(([path, source]) => controlsWithNoName(source).map((one) => `${path}:${one}`));
  expect(found).toEqual([]);
});

describe('the check', () => {
  it.each([
    ['an icon alone', '<button onClick={next}><ChevronRight className="w-4 h-4" /></button>'],
    ['an icon it is given', '<Button>{icon}</Button>'],
    ['a sign a screen reader is not given', '<button><span aria-hidden="true">Close</span></button>'],
    ['a sign alone', '<button>×</button>'],
    ['words it loses while it works', "<Button>{busy ? <Loader2 /> : 'Save'}</Button>"],
    ['words it has at times', '<button><X />{open && "Close"}</button>'],
    ['an empty name', '<button aria-label=""><X /></button>'],
    ['a link round a picture with no words', '<Link to="/"><img src={logo} alt="" /></Link>'],
    ['a list', '<select value={scope}><option value="">All Scopes</option></select>'],
    ['a box beside words that are no label', '<div><p>Email</p><input value={email} /></div>'],
    ['a box whose label points elsewhere', '<div><label htmlFor="one">Email</label><input id="two" /></div>'],
    ['a tick in a label with no words', '<label><input type="checkbox" /><X /></label>'],
  ])('finds %s', (_what, drawn) => {
    expect(controlsWithNoName(`const One = () => ${drawn};`)).toHaveLength(1);
  });

  it.each([
    ['words', '<button><X /> Close</button>'],
    ['something worked out', '<button>{label}</button>'],
    ['words either way', "<Button>{busy ? <><Loader2 /> Saving</> : 'Save'}</Button>"],
    ['a name of its own', '<button aria-label="Next page"><ChevronRight /></button>'],
    ['a tooltip', '<button title={`Remove ${name}`}><X /></button>'],
    ['a picture with words', '<a href="/"><img src={logo} alt="Home" /></a>'],
    ['a label round a box', '<label>Email <input value={email} /></label>'],
    ['a label pointing to a box', '<div><label htmlFor={`${id}-email`}>Email</label><input id={`${id}-email`} /></div>'],
    ['a placeholder', '<input placeholder="Search by name" />'],
    ['a name given where it is drawn', '<input {...props} />'],
    ['a file box behind a button', '<input type="file" className="hidden" />'],
  ])('leaves %s', (_what, drawn) => {
    expect(controlsWithNoName(`const One = () => ${drawn};`)).toEqual([]);
  });
});
