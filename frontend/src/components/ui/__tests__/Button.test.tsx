/**
 * The shared button on a touch screen.
 *
 * An icon-only button was 32 pixels wide and a small one about 32 tall,
 * under the 44 by 44 a finger needs, and a regular one 40 to 42 tall. All but
 * the large size carry `touch-target` (index.css),
 * which sets that minimum only where the primary pointer is coarse, so a
 * mouse keeps their sizes. jsdom evaluates no media query: what can be
 * checked here is the class; the sizes are measured in a browser.
 */

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Pencil } from 'lucide-react';
import Button from '../Button';

const classesOf = (el: Element) => el.className.split(/\s+/);

describe('Button on a touch screen', () => {
  it('sizes an icon-only button for a finger', () => {
    render(<Button iconOnly icon={Pencil} aria-label="Edit" />);

    expect(classesOf(screen.getByRole('button', { name: 'Edit' }))).toContain('touch-target');
  });

  // The map's toolbar passes its icon as a child, which the browser lays out
  // as a block: in the wider box it would sit at the left.
  it('centres an icon passed as a child in the bigger box', () => {
    render(<Button iconOnly aria-label="Zoom In"><Pencil className="w-4 h-4" /></Button>);

    expect(classesOf(screen.getByRole('button', { name: 'Zoom In' }))).toContain('pointer-coarse:[&>svg]:mx-auto');
  });

  it('sizes a small button for a finger', () => {
    render(<Button size="sm">Put back</Button>);

    expect(classesOf(screen.getByRole('button', { name: 'Put back' }))).toContain('touch-target');
  });

  // A regular button is 40 to 42 pixels tall, and as narrow as its icon when
  // its words hide on a phone; a large one is taller than a finger needs.
  it('gives the regular size a finger\'s room too, and leaves the large size alone', () => {
    render(<><Button>Save</Button><Button size="lg">Start Combat</Button></>);

    expect(classesOf(screen.getByRole('button', { name: 'Save' }))).toContain('touch-target');
    expect(classesOf(screen.getByRole('button', { name: 'Start Combat' }))).not.toContain('touch-target');
  });
});

describe('Button at work', () => {
  it.each(['busy', 'loading'])('keeps the keyboard and does nothing more when %s', (prop) => {
    const [onClick, onSubmit] = [vi.fn(), vi.fn()];
    render(<form onSubmit={onSubmit}><Button type="submit" onClick={onClick} {...{ [prop]: true }}>Save</Button></form>);
    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();
    fireEvent.click(save);

    expect(save).toHaveFocus();
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
