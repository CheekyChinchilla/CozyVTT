/**
 * A package file of exactly the size limit whose text grows when it is
 * written again: its numbers are written `1e8`, which JSON.stringify writes
 * `100000000`. The reader accepts the file; the package as stored, written
 * out again, is longer than the limit.
 */

import example from './examplePackage.json';
import type { JsonValue } from '../canonical';
import { PACKAGE_MAX_BYTES } from '../../game-systems/sheetLimits';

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
