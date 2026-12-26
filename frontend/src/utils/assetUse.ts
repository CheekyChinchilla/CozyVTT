// ============================================
// Where an asset is used, in words
//
// The server refuses to delete an asset something still names, and lists what
// does (`ASSET_IN_USE`). One line per entry, shown in the confirmation that
// asks whether to delete it anyway.
// ============================================

import type { AssetUse } from '@/types';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** One use as a line of text, e.g. `3 tokens on the map "Ambush Road" (The Hollow Crown)`. */
export function describeAssetUse(use: AssetUse): string {
  if (use.kind === null) return 'Somewhere you cannot see';

  const name = `"${use.name}"`;
  const count = use.count ?? 1;
  const where = use.campaignName && use.kind !== 'campaignSetting' ? ` (${use.campaignName})` : '';
  switch (use.kind) {
    case 'map':
      return `Map ${name}${where}`;
    case 'token':
      return `${count} ${plural(count, 'token', 'tokens')} on the map ${name}${where}`;
    case 'character':
      return `Character ${name}${where}`;
    case 'characterTemplate':
      return `Character template ${name}`;
    case 'creature':
      return `Creature ${name}${where}`;
    case 'tokenTemplate':
      return `Token template ${name}${where}`;
    case 'campaignSetting':
      return `Ambient sound of the campaign ${name}`;
    case 'vibePeriod':
      return use.name === null ? `Sound of a time of day with no name${where}` : `Sound of the time of day ${name}${where}`;
    case 'document':
      return `Document ${name}${where}`;
  }
}
