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

// The refusal said nothing: the box kept its text and Add did nothing. Now a
// line beside the box names the skill as it is listed, read out as it appears.
it('says a skill typed in other capitals is already listed, and keeps Add off', async () => {
  render(<PrintedSkillsEditor statBlock={creature} onChange={vi.fn()} gameSystem="HORROR_D100" />);
  const box = screen.getByRole('textbox', { name: 'New skill' });
  await userEvent.type(box, ' peer THROUGH fog ');

  const message = screen.getByRole('alert');
  expect(message).toHaveTextContent('Peer Through Fog is already listed.');
  expect(box).toHaveAttribute('aria-invalid', 'true');
  expect(box).toHaveAccessibleDescription('Peer Through Fog is already listed.');
  expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();

  await userEvent.type(box, 's');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(box).not.toHaveAttribute('aria-invalid');
  expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
});
