/**
 * A small menu beside its button, by the keyboard: a list of modes, a sheet's
 * colours, a card's actions. Tab past its end left it open over the page, and
 * a choice that closed it left the keyboard nowhere.
 */

import { useRef, useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSmallMenu } from '../useSmallMenu';
import { useFocusTrap } from '../useFocusTrap';
import { waitForDialogFocus } from '@/test/dialogFocus';

function Menu() {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  useSmallMenu({ open, menuRef, openerRef, onClose: () => setOpen(false) });
  return (
    <>
      <button type="button">Before</button>
      <button ref={openerRef} type="button" aria-expanded={open} onClick={() => setOpen((was) => !was)}>Modes</button>
      {open && (
        <div ref={menuRef}>
          <button type="button" onClick={() => setOpen(false)}>One</button>
          <button type="button">Two</button>
        </div>
      )}
      <button type="button" onClick={() => setOpen(true)}>After</button>
    </>
  );
}

const button = (name: string) => screen.getByRole('button', { name });
const isOpen = () => button('Modes').getAttribute('aria-expanded') === 'true';

// A box that opens over what is below, named by the button that opens it.
it('has these keys wherever one is drawn', () => {
  const sources = Object.entries(import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true }));
  const over = sources.filter(([, source]) => /<(?:motion\.)?div\b[^>]*?\bid=\{\w+\}(?:[^>]|=>)*?className="[^"]*\babsolute\b/.test(source));
  expect(over.length).toBeGreaterThan(8);
  expect(over.filter(([, source]) => !source.includes('useSmallMenu(')).map(([file]) => file)).toEqual([]);
});

describe('a small menu', () => {
  it('stays open while Tab goes through it, and closes when Tab goes past its end', async () => {
    render(<Menu />);
    button('Modes').focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.tab();
    await userEvent.tab();
    expect(button('Two')).toHaveFocus();
    expect(isOpen()).toBe(true);
    await userEvent.tab();
    expect(button('After')).toHaveFocus();
    expect(isOpen()).toBe(false);
  });

  it('closes when Shift+Tab goes back past its button', async () => {
    render(<Menu />);
    button('Modes').focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.tab({ shift: true });
    expect(button('Before')).toHaveFocus();
    expect(isOpen()).toBe(false);
  });

  it('closes on Escape with the keyboard back on its button', async () => {
    render(<Menu />);
    button('Modes').focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.tab();
    await userEvent.keyboard('{Escape}');
    expect(isOpen()).toBe(false);
    expect(button('Modes')).toHaveFocus();
  });

  it('gives the keyboard back to its button when a choice closes it', async () => {
    render(<Menu />);
    button('Modes').focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(isOpen()).toBe(false);
    expect(button('Modes')).toHaveFocus();
  });

  // A sheet opens its colours itself, on one it cannot save, with the focus on Save.
  it('stays when Tab goes on from somewhere else, and leaves Escape to what has the keyboard', async () => {
    render(<Menu />);
    button('After').focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.tab({ shift: true });
    expect(button('Two')).toHaveFocus();
    fireEvent.pointerDown(button('After'));
    button('After').focus();
    await userEvent.tab();
    expect(button('After')).not.toHaveFocus();
    expect(isOpen()).toBe(true);
    button('After').focus();
    expect(fireEvent.keyDown(button('After'), { key: 'Escape' })).toBe(true);
    expect(isOpen()).toBe(true);
  });

  it('in a dialog, closes alone on Escape', async () => {
    const onClose = vi.fn();
    function Dialog() {
      return <div role="dialog" ref={useFocusTrap(true, onClose)}><Menu /></div>;
    }
    render(<Dialog />);
    await waitForDialogFocus();
    button('Modes').focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{Escape}');
    expect(isOpen()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
