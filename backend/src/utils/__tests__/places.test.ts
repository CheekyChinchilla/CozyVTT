/** So many places, for one owner and in all, given by turns to whoever waits for one, for so long. */

import { NoPlaceInTime, placesFor } from '../places';

const soon = () => new Promise<void>((resolve) => { setTimeout(resolve, 5); });

it('gives an owner so many and no more, and so many in all', () => {
  const places = placesFor({ ofOwner: 2, inAll: 3 });
  const first = places.take('ash');
  expect(first).not.toBeNull();
  expect(places.take('ash')).not.toBeNull();
  expect(places.take('ash')).toBeNull();
  expect(places.take('elm')).not.toBeNull();
  expect(places.take('fir')).toBeNull();
  first?.();
  first?.();
  expect(places.take('fir')).not.toBeNull();
  expect(places.take('oak')).toBeNull();
});

it('gives one that comes free to whoever has fewest, in the order they asked', async () => {
  const places = placesFor({ ofOwner: 2, inAll: 2 });
  const [one] = [places.take('ash'), places.take('ash')];
  const given: string[] = [];
  const asked = ['ash', 'elm', 'fir'].map((owner) => places.wait(owner, 1000).then((giveBack) => { given.push(owner); return giveBack; }));
  expect(places.waiting()).toBe(3);
  expect(places.isWantedByOthers('ash')).toBe(true);
  one?.();
  await soon();
  expect(given).toEqual(['elm']);
  (await asked[1])();
  await soon();
  expect(given).toEqual(['elm', 'fir']);
  (await asked[2])();
  await soon();
  expect(given).toEqual(['elm', 'fir', 'ash']);
  expect([places.waiting(), places.isWantedByOthers('ash')]).toEqual([0, false]);
});

it('gives up after so long, and then has no place kept for it', async () => {
  const places = placesFor({ ofOwner: 1, inAll: 1 });
  const giveBack = places.take('ash');
  const began = performance.now();
  await expect(places.wait('elm', 40)).rejects.toThrow(NoPlaceInTime);
  expect(performance.now() - began).toBeGreaterThanOrEqual(35);
  expect(places.waiting()).toBe(0);
  giveBack?.();
  expect(places.take('fir')).not.toBeNull();
});

it('leaves some for owners who have none, however many the others ask for', async () => {
  const places = placesFor({ ofOwner: 3, inAll: 6, forOthers: 2 });
  const ash = [places.take('ash'), places.take('ash'), places.take('ash')];
  const elm = [places.take('elm')];
  expect([...ash, ...elm]).not.toContain(null);
  // Two are free, and both of these have one.
  expect([places.take('ash'), places.take('elm')]).toEqual([null, null]);
  const more = places.wait('elm', 1000);
  const fir = places.take('fir');
  expect(fir).not.toBeNull();
  expect(places.isWantedByOthers('ash')).toBe(true);
  // One given back is kept for owners with none; the second goes to who waits.
  let hasMore = false;
  void more.then(() => { hasMore = true; });
  ash[0]?.();
  await soon();
  expect(hasMore).toBe(false);
  ash[1]?.();
  await soon();
  expect(hasMore).toBe(true);
});
