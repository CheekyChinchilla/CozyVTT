/**
 * Importing a character file of an installed game system package in the
 * window: the list of packages is fetched again before the file is read,
 * a package not installed here stops the import and is named, and a file
 * of another copy of the package is previewed with a line saying so. Every
 * value from the file is shown as text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ListedGameSystem } from '@/types';
import { clearInstalledSystems } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_CHECKSUM, EXAMPLE_ID, exampleRow } from '@/test/examplePackage';
import { SYSTEM_PACKAGE_UNREADABLE } from '@/utils/character-export';
import ImportCharacterModal from '../ImportCharacterModal';

const listGameSystems = vi.hoisted(() => vi.fn<() => Promise<ListedGameSystem[]>>());
vi.mock('@/services/api', () => {
  const api = { listGameSystems: () => listGameSystems() };
  return { api, default: api };
});

function choose(character: Record<string, unknown>): void {
  const body = JSON.stringify({ cozyVttVersion: '1.0', character: { name: 'Tamsin Reed', data: { grit: 40 }, ...character } });
  const input = document.getElementById('character-file-input');
  if (!(input instanceof HTMLInputElement)) throw new Error('the window has no file box');
  fireEvent.change(input, { target: { files: [new File([body], 'tamsin.json', { type: 'application/json' })] } });
}

const systemPackage = (change: Record<string, unknown> = {}) => ({ id: EXAMPLE_ID, version: '1.0.0', checksum: EXAMPLE_CHECKSUM, ...change });

beforeEach(() => listGameSystems.mockReset());
afterEach(() => clearInstalledSystems());

describe('a package character file in the import window', () => {
  it('asks the server which packages it has, then imports one installed here with no line', async () => {
    listGameSystems.mockResolvedValue([...BUILT_IN_ROWS, exampleRow()]);
    const onImport = vi.fn().mockResolvedValue(undefined);
    render(<ImportCharacterModal onClose={vi.fn()} onImport={onImport} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage() });

    expect(await screen.findByText('Character Loaded Successfully')).toBeInTheDocument();
    expect(listGameSystems).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('note')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Import/ }));
    await waitFor(() => expect(onImport).toHaveBeenCalledWith({ name: 'Tamsin Reed', gameSystem: EXAMPLE_ID, data: { grit: 40 } }));
  });

  it('previews a file of another version with a line saying so', async () => {
    listGameSystems.mockResolvedValue([...BUILT_IN_ROWS, exampleRow({ version: '1.1.0', checksum: 'b'.repeat(64) })]);
    render(<ImportCharacterModal onClose={vi.fn()} onImport={vi.fn()} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage() });

    expect(await screen.findByRole('note')).toHaveTextContent(
      "This file was exported with version 1.0.0 of its game system, and this server has version 1.1.0. The sheet is checked against this server's version when it is imported, so it may not match exactly.",
    );
    expect(screen.getByRole('button', { name: /^Import/ })).toBeEnabled();
  });

  it('stops for a package not installed here, naming its id and version', async () => {
    listGameSystems.mockResolvedValue([...BUILT_IN_ROWS]);
    render(<ImportCharacterModal onClose={vi.fn()} onImport={vi.fn()} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage({ version: '2.0.0' }) });

    expect(await screen.findByText(
      `This character is for the game system package "${EXAMPLE_ID}", version 2.0.0, which is not installed on this server or is disabled.`,
    )).toBeInTheDocument();
    expect(screen.queryByText('Character Loaded Successfully')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Import/ })).toBeNull();
  });

  it('refuses package details that are not as CozyVTT writes them, and draws none of their text', async () => {
    listGameSystems.mockResolvedValue([...BUILT_IN_ROWS, exampleRow()]);
    render(<ImportCharacterModal onClose={vi.fn()} onImport={vi.fn()} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage({ version: '<img src=x onerror=alert(1)>' }) });

    expect(await screen.findByText(SYSTEM_PACKAGE_UNREADABLE)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).not.toContain('onerror');
  });

  // A built-in system's file is read as before, with nothing fetched.
  it('asks the server nothing for a file of a built-in system', async () => {
    render(<ImportCharacterModal onClose={vi.fn()} onImport={vi.fn()} existingCharacterNames={[]} />);
    choose({ gameSystem: 'FIFTH_EDITION' });
    expect(await screen.findByText('Character Loaded Successfully')).toBeInTheDocument();
    expect(listGameSystems).not.toHaveBeenCalled();
  });
});
