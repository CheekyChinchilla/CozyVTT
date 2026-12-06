/**
 * A page opened before an administrator updated its package saves a value
 * typed into a field the new version took away. The reapply step lists it
 * under its own heading, in full, so it can be copied, and does not send
 * it: the newest version has no place for it.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import type { CharacterData } from '@/types';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage } from '@/test/examplePackage';
import { useStaleSaveReapply } from '../StaleSaveDialog';
import { packageStaleSaveKeys } from '../../character-sheets/package/staleSaveKeys';

/** The example without its motto, as an update that took it away leaves it. */
function withoutMotto(): SystemPackage {
  const definition = examplePackage();
  for (const section of definition.sheet.sections) if (section.type === 'group') section.fields = section.fields.filter((field) => field.id !== 'motto');
  return definition;
}

const h = vi.hoisted(() => ({ definition: (): Promise<unknown> => Promise.reject(new Error('not set')) }));
vi.mock('@/services/api', () => {
  const api = { getGameSystemDefinition: () => h.definition() };
  return { api, default: api };
});

beforeEach(() => {
  h.definition = () => Promise.resolve({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: withoutMotto() });
});

function Host({ save }: { save: (data: CharacterData, updatedAt: string) => Promise<{ data: unknown; updatedAt: string; gameSystem: string }> }) {
  const { reapply, dialog } = useStaleSaveReapply();
  const go = () => {
    void reapply({
      refused: null,
      opened: { name: 'Wren', motto: 'Steady' } as unknown as CharacterData,
      edited: { name: 'Wren Tallow', motto: 'Mind the tide.\nAlways keep a line ashore.' } as unknown as CharacterData,
      withNewPicture: false,
      gameSystem: EXAMPLE_ID,
      sheetKeys: packageStaleSaveKeys(EXAMPLE_ID),
      fetchLatest: async () => ({
        data: { name: 'Wren', retired: { motto: { label: 'Motto', value: 'Steady', version: '1.0.0', retiredAt: '2026-11-29T12:00:00.000Z' } } },
        updatedAt: '2026-01-01T00:00:05.000Z',
        gameSystem: EXAMPLE_ID,
      }),
      save,
    });
  };
  return (
    <>
      <button type="button" onClick={go}>Save</button>
      {dialog}
    </>
  );
}

it('lists a value typed into a field the package no longer has, in full, and saves the rest without it', async () => {
  const save = vi.fn(async (data: CharacterData, updatedAt: string) => ({ data: data as unknown, updatedAt, gameSystem: EXAMPLE_ID }));
  render(<Host save={save} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
  const gone = within(dialog).getByRole('region', { name: 'No longer on the sheet' });
  expect(gone).toHaveTextContent('Mind the tide. Always keep a line ashore.');
  expect(within(dialog).getByRole('region', { name: 'Your changes' })).not.toHaveTextContent('Mind the tide');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save my changes' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][0]).toEqual({ name: 'Wren Tallow' });
});

it('without the package\'s definition, still leaves out the record and lists nothing apart', async () => {
  h.definition = () => Promise.reject(new Error('offline'));
  const keys = await packageStaleSaveKeys(EXAMPLE_ID)?.({ name: 'Wren' });
  expect(keys?.serverKeeps.has('retired')).toBe(true);
  expect(keys?.onSheet).toBeUndefined();
  expect(keys?.version).toBeUndefined();
  expect(packageStaleSaveKeys('FIFTH_EDITION')).toBeUndefined();
});
