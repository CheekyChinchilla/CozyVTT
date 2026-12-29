/**
 * The gallery card offers Edit only where the save would be accepted. An
 * owner who is a spectator in the character's campaign may read the sheet
 * but not change it; the page works that out (canEditCharacterIn) and the
 * card leaves Edit out.
 */

import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, fireEvent } from '@testing-library/react';
import CharacterCard from '../CharacterCard';
import { expectFolds } from '@/test/foldingHeading';
import type { Character } from '@/types';

const character = {
  id: 'c1', userId: 'me', name: 'Aria', gameSystem: 'FIFTH_EDITION', campaignId: 'camp', data: {},
  tokenImageUrl: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as Character;
const noop = () => undefined;

function openMenu(canEdit?: boolean) {
  render(
    <CharacterCard
      character={character} called={character.name} campaign={null} onView={noop} onEdit={noop} canEdit={canEdit}
      onCopy={noop} onDelete={noop} onAssign={noop} onExport={noop}
    />
  );
  fireEvent.click(screen.getByLabelText(/^Character actions for /));
}

describe('the character card menu', () => {
  it('offers Edit by default', () => {
    openMenu();
    expect(screen.getByText('Edit Character')).toBeInTheDocument();
  });

  it('leaves Edit out when the page says the save would be refused', () => {
    openMenu(false);
    expect(screen.queryByText('Edit Character')).not.toBeInTheDocument();
    expect(screen.getByText('Copy/Duplicate')).toBeInTheDocument();
  });
});

it('tells a screen reader whether the card menu is open', async () => {
  render(
    <CharacterCard
      character={character} called={character.name} campaign={null} onView={noop} onEdit={noop}
      onCopy={noop} onDelete={noop} onAssign={noop} onExport={noop}
    />
  );
  await expectFolds('Character actions for Aria', () => screen.getByText('Copy/Duplicate'), false);
});

describe('the character card menu from the keyboard', () => {
  function card() {
    const [onView, onCopy] = [vi.fn(), vi.fn()];
    render(
      <>
        <CharacterCard
          character={character} called={character.name} campaign={null} onView={onView} onEdit={noop}
          onCopy={onCopy} onDelete={noop} onAssign={noop} onExport={noop}
        />
        <button type="button">After</button>
      </>
    );
    const button = screen.getByRole('button', { name: 'Character actions for Aria' });
    button.focus();
    return { onView, onCopy, button, isOpen: () => button.getAttribute('aria-expanded') === 'true' };
  }

  it.each(['{Enter}', ' '])('opens with %j on its button, and not the sheet', async (key) => {
    const { onView, isOpen } = card();
    await userEvent.keyboard(key);
    expect(isOpen()).toBe(true);
    expect(onView).not.toHaveBeenCalled();
  });

  it('runs an item with Enter, with the keyboard back on its button', async () => {
    const { onView, onCopy, button, isOpen } = card();
    await userEvent.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Copy/Duplicate' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onView).not.toHaveBeenCalled();
    expect(isOpen()).toBe(false);
    expect(button).toHaveFocus();
  });

  it('closes on Escape, with the keyboard back on its button, and when Tab leaves it', async () => {
    const { button, isOpen } = card();
    await userEvent.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Copy/Duplicate' }).focus();
    await userEvent.keyboard('{Escape}');
    expect(isOpen()).toBe(false);
    expect(button).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Delete Character' }).focus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    expect(isOpen()).toBe(false);
  });

  it('opens the sheet once with Enter or Space on the card, and with a press anywhere on it', async () => {
    const { onView } = card();
    screen.getByRole('button', { name: 'Aria' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onView).toHaveBeenCalledTimes(1);
    await userEvent.keyboard(' ');
    expect(onView).toHaveBeenCalledTimes(2);
    await userEvent.click(screen.getByText('Not assigned to any campaign'));
    expect(onView).toHaveBeenCalledTimes(3);
  });

  it('is reached after the card, which it does not stand inside', async () => {
    const { button } = card();
    const open = screen.getByRole('button', { name: 'Aria' });
    expect(open).not.toContainElement(button);
    open.focus();
    await userEvent.tab();
    expect(button).toHaveFocus();
    // The keyboard's button lets the pointer through to what it covers, as a cut name's title.
    expect(open).toHaveClass('pointer-events-none', 'absolute');
  });
});

// A name too long for the card was cut with nothing to show the rest.
describe('the character card name', () => {
  it('shows the whole name as a title while it is cut, and none while it fits', () => {
    render(
      <CharacterCard
        character={character} called={character.name} campaign={null} onView={noop} onEdit={noop}
        onCopy={noop} onDelete={noop} onAssign={noop} onExport={noop}
      />
    );
    const name = screen.getByRole('heading', { name: 'Aria' });
    Object.defineProperty(name, 'clientWidth', { configurable: true, value: 100 });
    Object.defineProperty(name, 'scrollWidth', { configurable: true, value: 180 });
    fireEvent.mouseEnter(name);
    expect(name).toHaveAttribute('title', 'Aria');

    Object.defineProperty(name, 'scrollWidth', { configurable: true, value: 100 });
    fireEvent.mouseEnter(name);
    expect(name).not.toHaveAttribute('title');
  });
});
