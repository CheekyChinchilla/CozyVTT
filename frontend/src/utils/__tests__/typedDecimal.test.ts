import { describe, it, expect } from 'vitest';
import { typedDecimal } from '../typedDecimal';

describe('typedDecimal', () => {
  it.each([
    ['2.5', 2.5],
    ['2,5', 2.5],
    ['12', 12],
    ['0,25', 0.25],
    ['2.', 2],
    ['2,', 2],
    [',5', 0.5],
    ['.5', 0.5],
    [' 2 ', 2],
    [' 2,5 ', 2.5],
    ['1.000,5', 1000.5],
    ['1,000.5', 1000.5],
    ['1,000.', 1000],
    ['1,000,000', 1000000],
    ['1.000.000', 1000000],
    ['1234,567', 1234.567],
    ['0,125', 0.125],
    ['2.349', 2.349],
    ['1.000', 1],
    ['1,0000', 1],
    ['007', 7],
    ['-1', -1],
    ['-2,5', -2.5],
  ])('reads %j as %d', (text, value) => {
    expect(typedDecimal(text)).toBe(value);
  });

  // A thousand in one language and one in another.
  it.each(['1,000', '2,500', '12,345', '-1,000'])('does not guess which number %j is', (text) => {
    expect(typedDecimal(text)).toBeNull();
  });

  it.each([
    '', '  ', 'abc', '1e3', '-', '.', ',', '--1', '+1', '2.5 ft', '1 000', '1,2,3', '1.2.3', '1,00,000', '1,000,5', '1.5,000.2', '0,125,000', 'Infinity', '٣',
  ])('cannot read %j', (text) => {
    expect(typedDecimal(text)).toBeNull();
  });
});
