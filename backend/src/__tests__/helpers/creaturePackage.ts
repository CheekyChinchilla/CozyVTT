/**
 * A game system package whose creature has a part of every kind a creature
 * may hold (numbers, a choice, a checkbox, a text, a table whose rows the
 * GM adds and one whose rows the package fixes), and a creature's values in
 * every part, for the tests of what a new version of a package does to the
 * creatures already stored.
 */

import type { JsonValue } from '../../validators/systemPackage/canonical';

type Json = { [key: string]: JsonValue };

/** The creature of version 1.0.0: the example's makings with a few more fields, its knacks, and a table of senses with fixed rows. */
export function creatureBlock(): Json {
  return {
    sections: [
      {
        id: 'makings', type: 'group', title: 'Makings', columns: 3, fields: [
          { id: 'grit', label: 'Grit', type: 'number', min: 1, max: 300, default: 50, integer: true },
          { id: 'knack', label: 'Knack', type: 'number', min: 1, max: 300, default: 50, integer: true },
          { id: 'nerve', label: 'Nerve', type: 'number', min: 1, max: 300, default: 50, integer: true },
          { id: 'knack_tens', label: 'Quickness', type: 'computed', formula: 'floor(knack / 10)' },
          { id: 'reach', label: 'Reach', type: 'number', min: 0, max: 50, integer: true },
          { id: 'temper', label: 'Temper', type: 'select', options: [{ id: 'calm', label: 'Calm' }, { id: 'wild', label: 'Wild' }] },
          { id: 'venomous', label: 'Venomous', type: 'boolean' },
          { id: 'habitat', label: 'Habitat', type: 'text' },
        ],
      },
      {
        id: 'knacks', type: 'table', title: 'Knacks', rows: 'free', columns: [
          { id: 'knack_name', label: 'Knack', type: 'text' },
          { id: 'value', label: 'Value', type: 'number', min: 0, max: 999, integer: true },
        ],
      },
      {
        id: 'senses', type: 'table', title: 'Senses', rows: 'fixed', columns: [
          { id: 'sense', label: 'Sense', type: 'label' },
          { id: 'keen', label: 'Keenness', type: 'number', min: 0, max: 100, integer: true },
        ],
        fixedRows: [{ id: 'sight', labels: { sense: 'Sight' } }, { id: 'smell', labels: { sense: 'Smell' } }],
      },
    ],
    hitPoints: { label: 'Stamina', max: { formula: 'floor((grit + nerve) / 10)' } },
    initiative: { kind: 'roll', expression: '1d10 + {knack_tens}' },
    texts: [{ list: 'traits', title: 'Habits' }],
  };
}

export const creatureSection = (creatures: Json, id: string): Json => (creatures.sections as Json[]).find((section) => section.id === id)!;
export const creatureField = (creatures: Json, id: string): Json => ((creatureSection(creatures, 'makings').fields as Json[]).find((field) => field.id === id))!;
export const creatureColumn = (creatures: Json, table: string, id: string): Json => ((creatureSection(creatures, table).columns as Json[]).find((column) => column.id === id))!;

/** A change to a package file that gives it the creature above, then `change` made to that creature. */
export function withCreature(change: (creatures: Json, pkg: Json) => void = () => {}): (pkg: Json) => void {
  return (pkg) => {
    const creatures = creatureBlock();
    pkg.creatures = creatures;
    change(creatures, pkg);
  };
}

/** A creature's values under version 1.0.0, one in every part; no number is part of another. */
export const CREATURE_VALUES = (): Record<string, unknown> => ({
  grit: 61,
  knack: 42,
  nerve: 283,
  reach: 14,
  temper: 'wild',
  venomous: true,
  habitat: 'Under the pier',
  knacks: [{ id: 'row-a', knack_name: 'Climb rigging', value: 75 }, { id: 'row-b', knack_name: 'Swim', value: 906 }],
  senses: { sight: { keen: 17 }, smell: { keen: 38 } },
});

/** Every value creature values hold, by its path, a row's id left out. */
function leaves(value: unknown, path: string): [string, unknown][] {
  if (Array.isArray(value)) return value.flatMap((entry, at) => leaves(entry, `${path}.${at}`));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, inner]) => (key === 'id' ? [] : leaves(inner, `${path}.${key}`)));
  }
  return [[path, value]];
}

/** The value at `path` of `kept`, where a row is the one of the id the row at that place in `original` has; undefined for none. */
function keptAt(kept: unknown, original: unknown, path: string): unknown {
  let here = kept;
  let was = original;
  for (const step of path.split('.')) {
    if (Array.isArray(was) && Array.isArray(here)) {
      const row: unknown = was[Number(step)];
      const id = typeof row === 'object' && row !== null ? (row as { id?: unknown }).id : undefined;
      was = row;
      here = here.find((each: unknown) => typeof each === 'object' && each !== null && (each as { id?: unknown }).id === id);
    } else if (typeof here === 'object' && here !== null && typeof was === 'object' && was !== null) {
      here = (here as Record<string, unknown>)[step];
      was = (was as Record<string, unknown>)[step];
    } else {
      return undefined;
    }
  }
  return here;
}

/** A value of the values above as a note shows it: the temper's choice by its label, a checkbox as Yes or No. */
const shownInNotes = (path: string, value: unknown): string => {
  if (path === 'temper') return value === 'wild' ? 'Wild' : 'Calm';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
};

/**
 * The paths of the values of `values` that are neither kept where they
 * were nor written in `text` (a stat block's notes and traits, written
 * out): what was lost. Empty when none was.
 */
export function valuesLost(values: Record<string, unknown>, kept: unknown, text: string): string[] {
  return Object.entries(values).flatMap(([key, value]) => leaves(value, key))
    .filter(([path, value]) => keptAt(kept, values, path) !== value && !text.includes(shownInNotes(path, value)))
    .map(([path]) => path);
}

/** The changes a new version can make to a creature's parts, what each moves, and the lines that is written as. */
export const CREATURE_CHANGES: [string, (creatures: Json) => void, Record<string, unknown>, string][] = [
  [
    'a field taken away',
    (creatures) => { const makings = creatureSection(creatures, 'makings'); makings.fields = (makings.fields as Json[]).filter((field) => field.id !== 'habitat'); },
    { habitat: 'Under the pier' },
    'Habitat: Under the pier',
  ],
  [
    'a column taken away',
    (creatures) => { const knacks = creatureSection(creatures, 'knacks'); knacks.columns = (knacks.columns as Json[]).filter((column) => column.id !== 'value'); },
    { knacks: [{ id: 'row-a', value: 75 }, { id: 'row-b', value: 906 }] },
    'Knacks, Climb rigging: Value 75\nKnacks, Swim: Value 906',
  ],
  [
    'a fixed row taken away',
    (creatures) => { const senses = creatureSection(creatures, 'senses'); senses.fixedRows = (senses.fixedRows as Json[]).filter((row) => row.id !== 'smell'); },
    { senses: { smell: { keen: 38 } } },
    'Senses, Smell: Keenness 38',
  ],
  [
    'a field of another type',
    (creatures) => { const reach = creatureField(creatures, 'reach'); for (const key of ['min', 'max', 'integer']) delete reach[key]; reach.type = 'text'; },
    { reach: 14 },
    'Reach: 14',
  ],
  [
    'a column of another type',
    (creatures) => { const value = creatureColumn(creatures, 'knacks', 'value'); for (const key of ['min', 'max', 'integer']) delete value[key]; value.type = 'text'; },
    { knacks: [{ id: 'row-a', value: 75 }, { id: 'row-b', value: 906 }] },
    'Knacks, Climb rigging: Value 75\nKnacks, Swim: Value 906',
  ],
  [
    'a column made one worked out for each row, which a creature stores nothing for',
    (creatures) => {
      const value = creatureColumn(creatures, 'knacks', 'value');
      for (const key of Object.keys(value)) if (!['id', 'label'].includes(key)) delete value[key];
      Object.assign(value, { type: 'computed', formula: 'grit' });
    },
    { knacks: [{ id: 'row-a', value: 75 }, { id: 'row-b', value: 906 }] },
    'Knacks, Climb rigging: Value 75\nKnacks, Swim: Value 906',
  ],
  [
    'a number outside its narrower bounds',
    (creatures) => { creatureField(creatures, 'nerve').max = 200; },
    { nerve: 283 },
    'Nerve: 283',
  ],
  [
    'a cell outside its column\'s narrower bounds, the rest of the table kept',
    (creatures) => { creatureColumn(creatures, 'knacks', 'value').max = 500; },
    { knacks: [{ id: 'row-b', value: 906 }] },
    'Knacks, Swim: Value 906',
  ],
  [
    'a choice no longer offered',
    (creatures) => { creatureField(creatures, 'temper').options = [{ id: 'calm', label: 'Calm' }]; },
    { temper: 'wild' },
    'Temper: Wild',
  ],
  [
    'a table whose rows change from free to fixed',
    (creatures) => {
      const knacks = creatureSection(creatures, 'knacks');
      knacks.rows = 'fixed';
      knacks.columns = [{ id: 'which', label: 'Which', type: 'label' }, ...(knacks.columns as Json[])];
      knacks.fixedRows = [{ id: 'first', labels: { which: 'First' } }];
    },
    { knacks: [{ id: 'row-a', knack_name: 'Climb rigging', value: 75 }, { id: 'row-b', knack_name: 'Swim', value: 906 }] },
    'Knacks: Knack Climb rigging, Value 75\nKnacks: Knack Swim, Value 906',
  ],
];
