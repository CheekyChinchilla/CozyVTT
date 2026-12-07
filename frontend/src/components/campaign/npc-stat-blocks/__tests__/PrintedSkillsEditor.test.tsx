/**
 * A skill typed into the printed-skills editor is one the creature does not
 * have yet, whatever its capital letters or the spaces around it.
 */
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NpcStatBlock } from '@/types';
import PrintedSkillsEditor from '../PrintedSkillsEditor';

const creature: NpcStatBlock = {
  ac: 12,
  speed: '30 feet',
  abilities: { str: 50, dex: 50, con: 50, int: 50, wis: 50, cha: 50 },
  skills: { 'Peer Through Fog': 40 },
};

it('adds no second skill that differs only by capital letters or spaces', async () => {
  const onChange = vi.fn();
  render(<PrintedSkillsEditor statBlock={creature} onChange={onChange} gameSystem="HORROR_D100" />);
  const box = screen.getByRole('textbox', { name: 'New skill' });
  for (const typed of ['peer through fog', '  PEER THROUGH FOG  ']) {
    await userEvent.clear(box);
    await userEvent.type(box, `${typed}{Enter}`);
  }
  expect(onChange).not.toHaveBeenCalled();
});

it('adds a skill the creature does not have, trimmed', async () => {
  const onChange = vi.fn();
  render(<PrintedSkillsEditor statBlock={creature} onChange={onChange} gameSystem="HORROR_D100" />);
  await userEvent.type(screen.getByRole('textbox', { name: 'New skill' }), '  Hum Softly {Enter}');
  expect(onChange).toHaveBeenCalledWith({ ...creature, skills: { 'Peer Through Fog': 40, 'Hum Softly': 0 } });
});
