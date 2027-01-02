/**
 * A single roll in the dice panel.
 *
 * `breakdown` is a JSON column. Its TypeScript type says `rolls` is a required
 * array, but nothing enforces that at runtime — the type is erased, and the row
 * could have been written by an older version, restored from another instance's
 * backup, or imported. When one arrived without `rolls`, this component threw on
 * `breakdown.rolls.some(...)`, and because the error boundary sits at the page
 * level a single malformed row took down the **entire campaign** for everyone in
 * it: no map, no roster, no chat, just "Something went wrong".
 *
 * A roll that cannot be drawn in full should degrade to what it does know — the
 * expression and the total, which is the part people actually read.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import DiceResult from '../DiceResult';
import type { DiceRolledEvent } from '@/types';

// The animation wrapper contributes nothing to what is being checked here, and
// its props would land on a real DOM node and warn.
vi.mock('framer-motion', () => ({
  useReducedMotionConfig: () => false,
  motion: new Proxy({}, {
    get: () => ({ children, ...rest }: { children?: unknown }) =>
      createElement('div', rest, children as never),
  }),
}));

/** A well-formed roll, as the dice handler actually writes one. */
const wellFormed = (): DiceRolledEvent => ({
  id: 'roll-1',
  userId: 'u1',
  userName: 'Mara Voss',
  characterName: 'Bramble Nettlefoot',
  expression: '1d20+6',
  result: 24,
  purpose: 'Dexterity save',
  timestamp: '2026-01-01T12:00:00.000Z',
  secret: false,
  breakdown: {
    expression: '1d20+6',
    formula: '18 + 6',
    total: 24,
    rolls: [
      { type: 'dice', notation: '1d20', count: 1, sides: 20, results: [18], total: 18 },
      { type: 'modifier', total: 6 },
    ],
  },
}) as DiceRolledEvent;

/** Strip a field the type insists on, the way a real stored row can lack it. */
const without = (roll: DiceRolledEvent, key: string): DiceRolledEvent => {
  const breakdown = { ...roll.breakdown } as Record<string, unknown>;
  delete breakdown[key];
  return { ...roll, breakdown } as unknown as DiceRolledEvent;
};

describe('DiceResult', () => {
  // A deleted account's rolls stay in the history with no one attached.
  it('names a roll whose roller has deleted their account', () => {
    const orphan = { ...wellFormed(), userId: null, userName: null };
    render(<DiceResult roll={orphan} isCurrentUser={false} />);
    expect(screen.getByText(/rolled by a deleted account/)).toBeInTheDocument();
    expect(screen.queryByText(/null/)).not.toBeInTheDocument();

    render(<DiceResult roll={{ ...orphan, characterName: null }} isCurrentUser={false} />);
    expect(screen.getByText('A deleted account')).toBeInTheDocument();
  });

  it('shows a well-formed roll', () => {
    render(<DiceResult roll={wellFormed()} isCurrentUser={false} />);
    expect(screen.getByText('1d20+6')).toBeInTheDocument();
    expect(screen.getByText('24')).toBeInTheDocument();
    expect(screen.getByText('1d20:')).toBeInTheDocument();
  });

  // A GM's own secret roll said "your GM can still see it", to the GM.
  it('says who a secret roll of your own is hidden from: the other players for a player, the players for the GM', () => {
    const secret = { ...wellFormed(), secret: true };
    const { unmount } = render(<DiceResult roll={secret} isCurrentUser />);
    expect(screen.getByTitle('Hidden from the other players - your GM can still see it')).toBeInTheDocument();
    unmount();
    render(<DiceResult roll={secret} isCurrentUser rollerIsGM />);
    expect(screen.getByTitle('Hidden from the players')).toBeInTheDocument();
    expect(screen.queryByTitle(/your GM/)).toBeNull();
  });

  it('says that the players who are sent the token heard the GM\'s roll from it, where only some are', () => {
    render(<DiceResult roll={{ ...wellFormed(), secret: true, heardBySome: true }} isCurrentUser rollerIsGM />);
    expect(screen.getByTitle('Shown only to the players who could see this creature')).toBeInTheDocument();
    expect(screen.queryByTitle('Hidden from the players')).toBeNull();
  });

  // The GM's seat can go to another member, and the rolls of the one who had it are in the new GM's log.
  it.each<[string, { heardBySome?: true; rollerIsGM: boolean }, string]>([
    ['one some players heard, of a GM', { heardBySome: true, rollerIsGM: true }, 'Shown only to the players who could see this creature'],
    ['one some players heard, of a former GM', { heardBySome: true, rollerIsGM: false }, 'Shown only to the players who could see this creature'],
    ['one no player heard, of a GM', { rollerIsGM: true }, 'Hidden from the players'],
    ['one of a player, or of a former GM', { rollerIsGM: false }, 'Rolled secretly; you see it as GM'],
  ])('tells a GM who reads another\'s secret roll whose eyes it is for: %s', (_which, { rollerIsGM, ...heard }, title) => {
    render(<DiceResult roll={{ ...wellFormed(), secret: true, ...heard }} isCurrentUser={false} rollerIsGM={rollerIsGM} />);
    expect(screen.getByText(/Secret/).closest('[title]')).toHaveAttribute('title', title);
  });

  it('marks a natural 20 as a critical', () => {
    const crit = wellFormed();
    crit.breakdown.rolls[0].results = [20];
    render(<DiceResult roll={crit} isCurrentUser={false} />);
    expect(screen.getByText('20')).toBeInTheDocument();
  });

  describe('a stored roll the type promised but the database did not deliver', () => {
    it('renders when breakdown has no rolls array', () => {
      render(<DiceResult roll={without(wellFormed(), 'rolls')} isCurrentUser={false} />);
      // The two things worth reading survive.
      expect(screen.getByText('1d20+6')).toBeInTheDocument();
      expect(screen.getByText('24')).toBeInTheDocument();
    });

    it('renders when rolls is not an array at all', () => {
      const odd = wellFormed();
      (odd.breakdown as unknown as Record<string, unknown>).rolls = 'not an array';
      render(<DiceResult roll={odd} isCurrentUser={false} />);
      expect(screen.getByText('24')).toBeInTheDocument();
    });

    it('renders when breakdown has no formula', () => {
      render(<DiceResult roll={without(wellFormed(), 'formula')} isCurrentUser={false} />);
      expect(screen.getByText('24')).toBeInTheDocument();
    });

    it('renders when breakdown is missing entirely', () => {
      const bare = { ...wellFormed() } as unknown as Record<string, unknown>;
      delete bare.breakdown;
      render(<DiceResult roll={bare as unknown as DiceRolledEvent} isCurrentUser={false} />);
      expect(screen.getByText('24')).toBeInTheDocument();
    });

    it('renders when breakdown is null', () => {
      const nulled = { ...wellFormed(), breakdown: null } as unknown as DiceRolledEvent;
      render(<DiceResult roll={nulled} isCurrentUser={false} />);
      expect(screen.getByText('24')).toBeInTheDocument();
    });
  });

  /**
   * Who a roll is *for* versus who pressed the button.
   *
   * The panel used to head every entry with the roller's display name, so a GM
   * rolling for an NPC or covering for an absent player produced a list of
   * rolls that all read as the GM's own. The character or token is the subject
   * of the roll; the person is context.
   */
  describe('attribution', () => {
    it('heads the entry with the character rather than the person', () => {
      render(<DiceResult roll={wellFormed()} isCurrentUser={false} />);
      expect(screen.getByText('Bramble Nettlefoot')).toBeInTheDocument();
      // The person is named only inside the attribution, never as the heading —
      // this is the half that was wrong, so assert it rather than the presence
      // of the character name, which the old "as {name}" line also satisfied.
      expect(screen.queryByText('Mara Voss')).not.toBeInTheDocument();
    });

    it('says the GM rolled it when the GM rolled for someone else', () => {
      render(<DiceResult roll={wellFormed()} isCurrentUser={false} rollerIsGM />);
      expect(screen.getByText('Bramble Nettlefoot')).toBeInTheDocument();
      expect(screen.getByText('(GM rolled)')).toBeInTheDocument();
    });

    it('says you rolled it, not that you are the character', () => {
      // A GM rolling for a player sees this on their own screen. "(You)" beside
      // a character name would claim they are that character.
      render(<DiceResult roll={wellFormed()} isCurrentUser rollerIsGM />);
      expect(screen.getByText('(you rolled)')).toBeInTheDocument();
      expect(screen.queryByText('(You)')).not.toBeInTheDocument();
      expect(screen.queryByText('(GM rolled)')).not.toBeInTheDocument();
    });

    it('still says (You) on a plain roll with no character', () => {
      const bare = { ...wellFormed(), characterName: null } as unknown as DiceRolledEvent;
      render(<DiceResult roll={bare} isCurrentUser />);
      expect(screen.getByText('(You)')).toBeInTheDocument();
    });

    it('names the roller when another player rolled the character', () => {
      render(<DiceResult roll={wellFormed()} isCurrentUser={false} />);
      expect(screen.getByText('(rolled by Mara Voss)')).toBeInTheDocument();
    });

    it('falls back to the person when the roll has no character', () => {
      const bare = { ...wellFormed(), characterName: null } as unknown as DiceRolledEvent;
      render(<DiceResult roll={bare} isCurrentUser={false} />);
      expect(screen.getByText('Mara Voss')).toBeInTheDocument();
      expect(screen.queryByText('(rolled by Mara Voss)')).not.toBeInTheDocument();
    });
  });
});
