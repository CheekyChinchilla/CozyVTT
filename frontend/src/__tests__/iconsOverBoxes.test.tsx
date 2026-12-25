/**
 * A box in the shared look (input-cozy) blurs what is under it, and what
 * stands before it in the page is under it: the magnifying glass drawn so
 * was a pale smudge. An icon laid over such a box stands after it, and lets
 * a press through to it.
 */

import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import SearchIcon from '@/components/ui/SearchIcon';

const sources = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true });

/** The lines of `source` with an icon laid over the input-cozy box written straight after it. */
function underTheirBox(source: string): number[] {
  const icon = /<[A-Z]\w* className="[^"]*\babsolute\b[^"]*"[^>]*\/>\s*<input\b[\s\S]*?\bclassName="([^"]*)"/g;
  return [...source.matchAll(icon)]
    .filter(([, box]) => box.split(/\s+/).includes('input-cozy'))
    .map((found) => source.slice(0, found.index).split('\n').length);
}

describe('an icon over a box', () => {
  it('is never written before a box that would blur it', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    const found = Object.entries(sources).flatMap(([file, source]) => underTheirBox(source).map((line) => `${file}:${line}`));
    expect(found).toEqual([]);
  });

  it('is found by that check when it is', () => {
    expect(underTheirBox('<div>\n<Search className="absolute left-2" />\n<input type="text" className="input-cozy pl-8" /></div>')).toEqual([2]);
    expect(underTheirBox('<Search className="absolute left-2" />\n<input className="w-full bg-paper" />')).toEqual([]);
  });

  it('lets a press through, and is nothing to a screen reader', () => {
    const { container } = render(<SearchIcon className="left-3" />);
    const icon = container.querySelector('svg');
    expect(icon).toHaveClass('absolute', 'left-3', 'pointer-events-none', 'text-ink-muted');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });
});
