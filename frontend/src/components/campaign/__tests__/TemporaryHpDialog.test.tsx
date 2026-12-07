/**
 * Temporary HP...: how many to grant, then the rule for a second grant.
 *
 * In 5E and Fantasy d20 temporary hit points never add together: a
 * creature that already has some keeps them or takes the new ones. So with
 * none the grant is taken at once, and with some the dialog offers Keep N
 * and Take M. Keeping changes nothing.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TemporaryHpDialog from '../TemporaryHpDialog';
import { characterHitPointWords, HIT_POINT_WORDS, type HitPointWords } from '@/game-systems/hitPointWords';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

function open(current: number, system: string | null = 'FIFTH_EDITION', words: HitPointWords = characterHitPointWords(system)) {
  const onTake = vi.fn();
  const onClose = vi.fn();
  render(<TemporaryHpDialog name="Corvel" current={current} system={system} words={words} onTake={onTake} onClose={onClose} />);
  return { onTake, onClose };
}

/** The box, named by the system's word for hit points. */
const box = (word = 'hit points') => screen.getByLabelText(`Temporary ${word} for Corvel`);
const grant = (value: string, word?: string) => {
  fireEvent.change(box(word), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Grant' }));
};

describe('Temporary HP...', () => {
  it('gives a creature with none the number granted', () => {
    const { onTake, onClose } = open(0);
    grant('12');
    expect(onTake).toHaveBeenCalledWith(12);
    expect(onClose).toHaveBeenCalled();
  });

  it('offers a creature with some Keep N and Take M, never the two added', () => {
    const { onTake } = open(10);
    grant('12');
    expect(onTake).not.toHaveBeenCalled();
    expect(screen.getByText(/already has 10 temporary hit points/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep 10' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take 12' }));
    expect(onTake).toHaveBeenCalledWith(12);
  });

  it('changes nothing when the creature keeps what it has', () => {
    const { onTake, onClose } = open(10, 'FANTASY_D20');
    grant('4');
    fireEvent.click(screen.getByRole('button', { name: 'Keep 10' }));
    expect(onTake).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('takes a grant of as many as the creature has at once, with nothing to choose', () => {
    const { onTake } = open(8);
    grant('8');
    expect(onTake).toHaveBeenCalledWith(8);
  });

  it.each(['', '0', '-3', '2.5', '100000', 'ten'])('will not grant %j', (value) => {
    open(0);
    fireEvent.change(box(), { target: { value } });
    expect(screen.getByRole('button', { name: 'Grant' })).toBeDisabled();
  });

  it('says how many the creature has before asking', () => {
    open(6);
    expect(screen.getByText('They have 6 now.')).toBeInTheDocument();
  });
});

describe('on a touch screen and from the keyboard', () => {
  it('has controls a finger can hit, at every step', () => {
    open(10);
    expect(box().className.split(/\s+/)).toContain('pointer-coarse:min-h-11');
    for (const name of ['Cancel', 'Grant']) expect(screen.getByRole('button', { name }).className.split(/\s+/)).toContain('touch-target');
    grant('12');
    for (const name of ['Keep 10', 'Take 12']) expect(screen.getByRole('button', { name }).className.split(/\s+/)).toContain('touch-target');
  });

  it('puts the cursor on Take M, which says why it asks, and Enter takes it', async () => {
    const user = userEvent.setup();
    const { onTake } = open(10);
    await user.type(box(), '12{Enter}');

    const takeNew = screen.getByRole('button', { name: 'Take 12' });
    expect(document.activeElement).toBe(takeNew);
    expect(takeNew).toHaveAccessibleDescription(/Corvel already has 10 temporary hit points/);
    expect(screen.getByRole('button', { name: 'Keep 10' })).toHaveAccessibleDescription(/Corvel already has 10 temporary hit points/);
    await user.keyboard('{Enter}');
    expect(onTake).toHaveBeenCalledWith(12);
  });
});

describe("on an installed package's character", () => {
  afterEach(() => clearInstalledSystems());

  it("says an installed game system's own word for hit points once the page holds its definition", () => {
    const definition = examplePackage();
    definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Vigor', max: 12, temporary: true };
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    open(4, EXAMPLE_ID);
    expect(screen.getByRole('heading', { name: 'Temporary Vigor' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Temporary Vigor for Corvel'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Grant' }));
    expect(screen.getByText(/Corvel already has 4 temporary Vigor\. These don't add together/)).toBeInTheDocument();
  });

  it('offers Keep N and Take M where its hit points have temporary points', () => {
    const definition = examplePackage();
    definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Stamina', temporary: true };
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const { onTake } = open(10, EXAMPLE_ID);
    grant('12', 'Stamina');
    expect(screen.getByRole('button', { name: 'Keep 10' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take 12' }));
    expect(onTake).toHaveBeenCalledWith(12);
  });

  it('stays open and says so when the package was updated while it was open, until its definition is back', () => {
    const definition = examplePackage();
    definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Stamina', temporary: true };
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const { onTake, onClose } = open(0, EXAMPLE_ID);
    // An update names a new checksum, which drops the definition held for the old one.
    const updated = 'b'.repeat(64);
    holdListedSystems([exampleRow({ checksum: updated })]);
    // The dialog keeps the word it opened with.
    grant('5', 'Stamina');
    expect(screen.getByRole('alert')).toHaveTextContent('This game system was just updated. Try again in a moment.');
    expect(onTake).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // Once the new definition is held, Grant works again.
    holdDefinition(EXAMPLE_ID, updated, definition);
    fireEvent.click(screen.getByRole('button', { name: 'Grant' }));
    expect(onTake).toHaveBeenCalledWith(5);
  });
});

describe("on a package's creature", () => {
  afterEach(() => clearInstalledSystems());

  it('says the word it is given, which is the menu that opened it, though the campaign\'s characters say another', () => {
    const definition = examplePackage();
    definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Vigor', max: 12, temporary: true };
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    open(0, EXAMPLE_ID, { short: 'Heart', title: 'Heart', text: 'Heart' });
    expect(screen.getByRole('heading', { name: 'Temporary Heart' })).toBeInTheDocument();
    expect(screen.getByLabelText('Temporary Heart for Corvel')).toBeInTheDocument();
  });

  it("says HP's words for a creature whose hit points are a built-in system's in a package's campaign", () => {
    const definition = examplePackage();
    definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Vigor', max: 12, temporary: true };
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    open(0, EXAMPLE_ID, HIT_POINT_WORDS);
    expect(screen.getByRole('heading', { name: 'Temporary Hit Points' })).toBeInTheDocument();
  });
});
