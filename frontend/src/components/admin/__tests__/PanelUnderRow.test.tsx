/**
 * A panel under an Admin row fits a phone's screen, though the table it is in
 * is wider and scrolls. A temporary password ran off to the right, and its
 * Copy button needed a sideways scroll.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import adminPage from '@/pages/AdminPage.tsx?raw';
import PanelUnderRow from '../PanelUnderRow';

describe('a panel under a row of an Admin table', () => {
  it('is as wide as what shows of the table, and stays in it', () => {
    render(<table><tbody><PanelUnderRow columns={7} className="bg-info/10">Words</PanelUnderRow></tbody></table>);
    expect(screen.getByText('Words')).toHaveClass('sticky', 'left-6', 'w-[calc(100cqw-3rem)]', 'max-w-md');
    expect(screen.getByText('Words').closest('td')).toHaveAttribute('colspan', '7');
  });

  it('is what every table of the page that has one uses, in a box it can measure', () => {
    // A cell across the whole table holds a line of text, such as the one an empty list has, and no panel.
    const across = [...adminPage.matchAll(/<td colSpan=\{\d\} className="([^"]*)"/g)].map((cell) => cell[1]);
    expect(across.length).toBeGreaterThan(0);
    for (const cell of across) expect(cell).toContain('text-center');

    const boxes = [...adminPage.matchAll(/<div className="(@container )?overflow-x-auto">([\s\S]*?)<\/table>/g)].filter((box) => box[2].includes('<PanelUnderRow'));
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect(box[1]).toBe('@container ');
  });
});
