/**
 * A package file of exactly the size limit whose text grows when it is
 * written again: its numbers are written `1e8`, which JSON.stringify writes
 * `100000000`. The reader accepts the file; the package as stored, written
 * out again, is longer than the limit.
 */

import example from './examplePackage.json';
import type { JsonValue } from '../canonical';
import {
  PACKAGE_LABEL_MAX, PACKAGE_MAX_BYTES, PACKAGE_MAX_COLUMNS, PACKAGE_MAX_FIELDS, PACKAGE_MAX_LOOKUP_ROWS, PACKAGE_MAX_LOOKUPS, PACKAGE_MAX_SECTIONS,
} from '../../game-systems/sheetLimits';

type Json = { [key: string]: JsonValue };

export function largePackageFile(id: string, version = '1.0.0'): Buffer {
  const pkg = JSON.parse(JSON.stringify(example)) as Json;
  pkg.id = id;
  pkg.version = version;
  const fields: Json[] = [];
  // 24 selects of 200 choices with 200-character labels: about 1 MB.
  for (let i = 0; i < 24; i++) {
    fields.push({ id: `sel${i}`, label: 'S', type: 'select', options: Array.from({ length: 200 }, (_, k) => ({ id: `o${k}`, label: 'x'.repeat(200) })) });
  }
  for (let i = 0; i < 300; i++) fields.push({ id: `num${i}`, label: 'N', type: 'number', max: 100000000 });
  ((pkg.sheet as Json).sections as Json[]).push({ id: 'bulk', type: 'group', title: 'Bulk', fields });

  let text = JSON.stringify(pkg).replace(/"max":100000000/g, '"max":1e8');
  // Labels are cut until the file fits, then spaces fill it to the limit.
  let over = Buffer.byteLength(text) - PACKAGE_MAX_BYTES;
  if (over > 0) {
    text = text.replace(/"label":"(x{200})"/g, (whole) => {
      if (over <= 0) return whole;
      const cut = Math.min(199, over);
      over -= cut;
      return `"label":"${'x'.repeat(200 - cut)}"`;
    });
  }
  return Buffer.from(text + ' '.repeat(Math.max(0, PACKAGE_MAX_BYTES - Buffer.byteLength(text))), 'utf8');
}

/**
 * A package file of exactly the size limit, written with no white space,
 * made mostly of numbers: as many number fields and number columns as the
 * format allows, none saying `integer`, and lookups full of numbers written
 * `1e8`. The package as stored is larger than the file: `integer` is written
 * into every number field and column, and each `1e8` is written out
 * `100000000`. Its labels are padded to bring the file to the limit.
 */
export function numberPackageFile(id: string, version = '1.0.0'): Buffer {
  const pkg = JSON.parse(JSON.stringify(example)) as Json;
  pkg.id = id;
  pkg.version = version;
  const sections = (pkg.sheet as Json).sections as Json[];
  const fieldsSoFar = sections.reduce((count, section) => count + (Array.isArray(section.fields) ? section.fields.length : 0), 0);
  const fields: Json[] = Array.from({ length: PACKAGE_MAX_FIELDS - fieldsSoFar }, (_, index) => ({ id: `n${index}`, label: 'N', type: 'number', min: -1e8, max: 1e8 }));
  sections.push({ id: 'bulk', type: 'group', title: 'Bulk', fields });
  for (let table = 0; sections.length < PACKAGE_MAX_SECTIONS; table++) {
    sections.push({
      id: `t${table}`, type: 'table', title: 'T', rows: 'free',
      columns: Array.from({ length: PACKAGE_MAX_COLUMNS }, (_, column) => ({ id: `c${column}`, label: 'C', type: 'number', max: 1e8 })),
    });
  }
  const lookups = pkg.lookups as Json;
  for (let lookup = 0; Object.keys(lookups).length < PACKAGE_MAX_LOOKUPS; lookup++) {
    lookups[`l${lookup}`] = Array.from({ length: PACKAGE_MAX_LOOKUP_ROWS }, (_, row) => [row * 1e6, row * 1e6, 1e8]);
  }
  // JSON.stringify writes these out in full; the file writes each the short way.
  let text = JSON.stringify(pkg).replace(/100000000/g, '1e8').replace(/(\d)000000\b/g, '$1e6');
  // Each "label":"C" or "label":"N" of the bulk takes its share of what is left, up to a label's limit.
  let left = PACKAGE_MAX_BYTES - Buffer.byteLength(text);
  if (left < 0) throw new Error('the numbers alone are larger than a package can be');
  text = text.replace(/"label":"([CN])"/g, (_whole, letter: string) => {
    const more = Math.min(left, PACKAGE_LABEL_MAX - 1);
    left -= more;
    return `"label":"${letter}${'x'.repeat(more)}"`;
  });
  if (left > 0) throw new Error('the labels cannot bring the file to the limit');
  return Buffer.from(text, 'utf8');
}
