/**
 * Names the server requires, cleared in the Horror d100 editor.
 *
 * Clearing the character's name, the profession, the era or the name of a
 * weapon or a piece of armor sent a sheet the server refused, and the player
 * saw only that the save failed. Save now stops, lists what to fill in, marks
 * the box and opens the tab it is on, as the other editors do.
 */
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { HorrorD100CharacterEditor } from '../HorrorD100CharacterEditor';
import type { CharacterData } from '../../../../types';
import { horrorD100Character } from './sheetFixture';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

function open(overrides: Parameters<typeof horrorD100Character>[0] = {}) {
  const onSave = vi.fn<(data: CharacterData) => Promise<void>>().mockResolvedValue(undefined);
  render(<HorrorD100CharacterEditor character={horrorD100Character(overrides)} onSave={onSave} onCancel={vi.fn()} />);
  return onSave;
}

it.each(['Character name', 'Profession', 'Era'])('refuses a cleared %s, says so and marks the box', (label) => {
  const onSave = open();
  const box = screen.getByLabelText(label);
  expect(box).toBeValid();
  for (const empty of ['', ' ']) {
    fireEvent.change(box, { target: { value: empty } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(`${label} is required`);
    expect(box).toBeInvalid();
    expect(box).toHaveClass('border-2');
  }
  expect(screen.getAllByRole('textbox', { name: /^(?:Character name|Profession|Era)$/ }).filter((one) => one.getAttribute('aria-invalid') === 'true')).toEqual([box]);
});

it('refuses a weapon with no name and opens its tab', () => {
  const onSave = open({ weapons: [{ name: '', skill: 'Brawl', skillValue: 25, damage: '1d3', range: 'Short', attacks: 1 }] });
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
  expect(onSave).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('Name this weapon, or remove it');
  expect(screen.getByLabelText('Name of weapon 1')).toBeInTheDocument();
});

it('refuses a piece of armor with no name, opens its tab and marks the box', () => {
  const onSave = open({ armor: [{ name: 'Coat' }, { name: ' ' }] });
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
  expect(onSave).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('Name this armor, or remove it');
  expect(screen.getByLabelText('Name of armor 2')).toBeInvalid();
  expect(screen.getByLabelText('Name of armor 1')).toBeValid();
});

it('saves once the name is filled in', async () => {
  const onSave = open({ armor: [{ name: '' }] });
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
  fireEvent.change(screen.getByLabelText('Name of armor 1'), { target: { value: 'Coat' } });
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
  await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each(['Character name', 'Profession', 'Era'])('takes the mark off the box for the %s as soon as it holds something', (label) => {
  open();
  const box = screen.getByLabelText(label);
  fireEvent.change(box, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
  fireEvent.change(box, { target: { value: ' ' } });
  expect(box).toBeInvalid();
  fireEvent.change(box, { target: { value: 'A' } });
  expect(box).toBeValid();
  expect(box).not.toHaveClass('border-danger-ink');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('takes the mark off a piece of armor as it is named, and leaves the others', () => {
  open({ armor: [{ name: '' }, { name: '' }] });
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
  fireEvent.change(screen.getByLabelText('Name of armor 1'), { target: { value: 'Coat' } });
  expect(screen.getByLabelText('Name of armor 1')).toBeValid();
  expect(screen.getByLabelText('Name of armor 2')).toBeInvalid();
  expect(screen.getByRole('alert')).toHaveTextContent('Name this armor, or remove it');
});
