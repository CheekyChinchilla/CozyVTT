/**
 * The pictures a drag has just shown a member: theirs, in that campaign, and
 * for a while.
 */

import { noteCarriedPicture, wasCarriedPicture } from '../carriedPictures';

const PICTURE = '00000000-0000-4000-8000-00000000a01d';
const address = `/api/assets/tokens/${PICTURE}`;
const MINUTE = 60_000;

afterEach(() => jest.useRealTimers());

it('is told of the member and the campaign it was noted for alone', () => {
  noteCarriedPicture({ userId: 'one', campaignId: 'here' }, address);
  expect(wasCarriedPicture('one', ['elsewhere', 'here'], PICTURE)).toBe(true);
  expect(wasCarriedPicture('one', ['elsewhere'], PICTURE)).toBe(false);
  expect(wasCarriedPicture('one', [], PICTURE)).toBe(false);
  expect(wasCarriedPicture('two', ['here'], PICTURE)).toBe(false);
  expect(wasCarriedPicture('one', ['here'], PICTURE.replace('a01d', 'b3e7'))).toBe(false);
});

it('is forgotten after ten minutes, counted from the last time', () => {
  jest.useFakeTimers();
  noteCarriedPicture({ userId: 'three', campaignId: 'here' }, address);
  jest.advanceTimersByTime(6 * MINUTE);
  noteCarriedPicture({ userId: 'four', campaignId: 'here' }, address);
  noteCarriedPicture({ userId: 'three', campaignId: 'here' }, address);
  jest.advanceTimersByTime(6 * MINUTE);
  noteCarriedPicture({ userId: 'five', campaignId: 'here' }, address);
  expect(wasCarriedPicture('three', ['here'], PICTURE)).toBe(true);
  jest.advanceTimersByTime(5 * MINUTE);
  expect(wasCarriedPicture('three', ['here'], PICTURE)).toBe(false);
  expect(wasCarriedPicture('five', ['here'], PICTURE)).toBe(true);
});

it.each([undefined, null, '', 'https://pictures.example/wolf.png'])('takes no note of %p', (imageUrl) => {
  expect(() => noteCarriedPicture({ userId: 'six', campaignId: 'here' }, imageUrl)).not.toThrow();
  expect(() => noteCarriedPicture({}, address)).not.toThrow();
  expect(wasCarriedPicture('six', ['here'], PICTURE)).toBe(false);
});
