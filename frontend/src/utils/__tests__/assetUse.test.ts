import { describe, it, expect } from 'vitest';
import type { AssetUse } from '@/types';
import { describeAssetUse } from '../assetUse';
import { apiAssetInUse } from '../errors';

const use = (over: Partial<AssetUse>): AssetUse => ({
  kind: 'map', name: 'Goblin Cave', campaignId: 'c1', campaignName: 'The Hollow Crown', count: 1, ...over,
});

describe('describeAssetUse', () => {
  it.each([
    [use({}), 'Map "Goblin Cave" (The Hollow Crown)'],
    [use({ kind: 'token', name: 'Ambush Road', count: 1 }), '1 token on the map "Ambush Road" (The Hollow Crown)'],
    [use({ kind: 'token', name: 'Ambush Road', count: 3 }), '3 tokens on the map "Ambush Road" (The Hollow Crown)'],
    [use({ kind: 'character', name: 'Hannah' }), 'Character "Hannah" (The Hollow Crown)'],
    [use({ kind: 'character', name: 'Hannah', campaignId: null, campaignName: null }), 'Character "Hannah"'],
    [use({ kind: 'characterTemplate', name: 'Starter Fighter', campaignId: null, campaignName: null }), 'Character template "Starter Fighter"'],
    [use({ kind: 'creature', name: 'Boss Bat' }), 'Creature "Boss Bat" (The Hollow Crown)'],
    [use({ kind: 'tokenTemplate', name: 'Torch' }), 'Token template "Torch" (The Hollow Crown)'],
    [use({ kind: 'campaignSetting', name: 'The Hollow Crown' }), 'Ambient sound of the campaign "The Hollow Crown"'],
    [use({ kind: 'vibePeriod', name: 'Dawn' }), 'Sound of the time of day "Dawn" (The Hollow Crown)'],
    [use({ kind: 'document', name: 'The road to Thornwall' }), 'Document "The road to Thornwall" (The Hollow Crown)'],
    [use({ kind: 'document', name: 'House rules', campaignId: null, campaignName: null }), 'Document "House rules"'],
  ])('describes %j', (entry, text) => {
    expect(describeAssetUse(entry)).toBe(text);
  });

  it('says of what the viewer may not see that it is there and no more', () => {
    expect(describeAssetUse({ kind: null, name: null, campaignId: null, campaignName: null, count: null })).toBe('Somewhere you cannot see');
  });

  it('describes a time of day stored without a name', () => {
    expect(describeAssetUse(use({ kind: 'vibePeriod', name: null }))).toBe('Sound of a time of day with no name (The Hollow Crown)');
  });
});

describe('apiAssetInUse', () => {
  const refusal = (data: object, status = 409) => ({ response: { status, data } });

  it('reads the list of uses from the refusal', () => {
    const parsed = apiAssetInUse(refusal({
      code: 'ASSET_IN_USE',
      usage: [
        { kind: 'map', name: 'Cave', campaignId: 'c1', campaignName: 'Mine', count: 1 },
        { kind: 'bogus', name: 'x' },
        'not an entry',
        { kind: null, name: null, campaignId: null, campaignName: null, count: null },
        { kind: 'vibePeriod', name: 'Dawn', campaignId: 'c1', campaignName: 'Mine', count: 1 },
        { kind: 'document', name: 'Handout', campaignId: 'c1', campaignName: 'Mine', count: 1 },
      ],
      omitted: 5,
    }));
    expect(parsed).toEqual({
      usage: [
        { kind: 'map', name: 'Cave', campaignId: 'c1', campaignName: 'Mine', count: 1 },
        { kind: null, name: null, campaignId: null, campaignName: null, count: null },
        { kind: 'vibePeriod', name: 'Dawn', campaignId: 'c1', campaignName: 'Mine', count: 1 },
        { kind: 'document', name: 'Handout', campaignId: 'c1', campaignName: 'Mine', count: 1 },
      ],
      omitted: 5,
    });
  });

  it('is undefined for every other failure', () => {
    expect(apiAssetInUse(refusal({ code: 'SOMETHING_ELSE' }))).toBeUndefined();
    expect(apiAssetInUse(refusal({ message: 'Forbidden' }, 403))).toBeUndefined();
    expect(apiAssetInUse(new Error('network'))).toBeUndefined();
  });
});
