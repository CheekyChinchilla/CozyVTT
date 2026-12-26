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

// A plain function, not a mock: a mock answering with a refusal fails the test that catches it (Vitest 5).
const h = vi.hoisted(() => ({ calls: 0, reply: (): Promise<ListedGameSystem[]> => Promise.resolve([]) }));
vi.mock('@/services/api', () => {
  const api = {
    listGameSystems: () => {
      h.calls += 1;
      return h.reply();
    },
  };
  return { api, default: api };
});

function choose(character: Record<string, unknown>): void {
  const body = JSON.stringify({ cozyVttVersion: '1.0', character: { name: 'Tamsin Reed', data: { grit: 40 }, ...character } });
  const input = document.getElementById('character-file-input');
  if (!(input instanceof HTMLInputElement)) throw new Error('the window has no file box');
  fireEvent.change(input, { target: { files: [new File([body], 'tamsin.json', { type: 'application/json' })] } });
}

const systemPackage = (change: Record<string, unknown> = {}) => ({ id: EXAMPLE_ID, version: '1.0.0', checksum: EXAMPLE_CHECKSUM, ...change });

beforeEach(() => {
  h.calls = 0;
  h.reply = () => Promise.resolve([]);
});
afterEach(() => clearInstalledSystems());

describe('a package character file in the import window', () => {
  it('asks the server which packages it has, then imports one installed here with no line', async () => {
    h.reply = () => Promise.resolve([...BUILT_IN_ROWS, exampleRow()]);
    const onImport = vi.fn().mockResolvedValue(undefined);
    render(<ImportCharacterModal onClose={vi.fn()} onImport={onImport} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage() });

    expect(await screen.findByText('Character Loaded Successfully')).toBeInTheDocument();
    expect(h.calls).toBe(1);
    expect(screen.queryByRole('note')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Import/ }));
    await waitFor(() => expect(onImport).toHaveBeenCalledWith({ name: 'Tamsin Reed', gameSystem: EXAMPLE_ID, data: { grit: 40 }, packageVersion: '1.0.0' }));
  });

  it('sends no values no longer on the sheet that the file holds, which the server would not store', async () => {
    h.reply = () => Promise.resolve([...BUILT_IN_ROWS, exampleRow()]);
    const onImport = vi.fn().mockResolvedValue(undefined);
    render(<ImportCharacterModal onClose={vi.fn()} onImport={onImport} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage(), data: { grit: 40, retired: { motto: { label: 'Motto', value: 'Read the water first.', version: '1.0.0', retiredAt: '2026-11-29T12:00:00.000Z', type: 'text' } } } });
    expect(await screen.findByText('Character Loaded Successfully')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Import/ }));
    await waitFor(() => expect(onImport).toHaveBeenCalledWith({ name: 'Tamsin Reed', gameSystem: EXAMPLE_ID, data: { grit: 40 }, packageVersion: '1.0.0' }));
  });

  it('previews a file of another version with a line saying so', async () => {
    h.reply = () => Promise.resolve([...BUILT_IN_ROWS, exampleRow({ version: '1.1.0', checksum: 'b'.repeat(64) })]);
    render(<ImportCharacterModal onClose={vi.fn()} onImport={vi.fn()} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage() });

    expect(await screen.findByRole('note')).toHaveTextContent(
      "This file was exported with version 1.0.0 of its game system, and this server has version 1.1.0. Any value this server's version has no place for is kept under Values no longer on the sheet.",
    );
    expect(screen.getByRole('button', { name: /^Import/ })).toBeEnabled();
  });

  it('sends the file\'s version, and says how many values the server kept off the sheet before it closes', async () => {
    h.reply = () => Promise.resolve([...BUILT_IN_ROWS, exampleRow({ version: '1.1.0', checksum: 'b'.repeat(64) })]);
    const kept = { label: 'motto', value: 'Read the water first.', version: '1.0.0', retiredAt: '2026-11-30T12:00:00.000Z' };
    const onImport = vi.fn().mockResolvedValue({ grit: 40, retired: { motto: kept, luck: { ...kept, label: 'luck', value: 2.5 } } });
    const onClose = vi.fn();
    render(<ImportCharacterModal onClose={onClose} onImport={onImport} existingCharacterNames={[]} />);
    // The window takes the focus a frame after it opens; a focus checked below must come after that.
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage(), data: { grit: 40, motto: 'Read the water first.' } });
    expect(await screen.findByText('Character Loaded Successfully')).toBeInTheDocument();
    screen.getByRole('button', { name: /^Import/ }).focus();
    // On the page before it says anything, which a screen reader needs to read it.
    const places = screen.getAllByRole('status');
    fireEvent.click(screen.getByRole('button', { name: /^Import/ }));

    const said = "2 values from the file have no place on this server's version of the sheet. They are kept under Values no longer on the sheet, at the foot of the sheet.";
    expect(await screen.findByText(said)).toBeInTheDocument();
    expect(places.filter((at) => at.textContent?.includes(said))).toHaveLength(1);
    expect(onImport).toHaveBeenCalledWith({ name: 'Tamsin Reed', gameSystem: EXAMPLE_ID, data: { grit: 40, motto: 'Read the water first.' }, packageVersion: '1.0.0' });
    expect(onClose).not.toHaveBeenCalled();
    // Import, which had the focus, has left the window with the preview.
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('stops for a package not installed here, naming its id and version', async () => {
    h.reply = () => Promise.resolve([...BUILT_IN_ROWS]);
    render(<ImportCharacterModal onClose={vi.fn()} onImport={vi.fn()} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage({ version: '2.0.0' }) });

    expect(await screen.findByText(
      `This character is for the game system package "${EXAMPLE_ID}", version 2.0.0, which is not installed on this server or is disabled.`,
    )).toBeInTheDocument();
    // It stops the import, so a screen reader is interrupted with it.
    expect(screen.getByRole('alert')).toHaveTextContent('Import Error');
    expect(screen.queryByText('Character Loaded Successfully')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Import/ })).toBeNull();
  });

  it('refuses package details that are not as CozyVTT writes them, and draws none of their text', async () => {
    h.reply = () => Promise.resolve([...BUILT_IN_ROWS, exampleRow()]);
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
    expect(h.calls).toBe(0);
  });

  // The list could not be fetched: whether the package is installed is not known, so nothing is said of it.
  it('says the check failed when the list cannot be fetched, asking once', async () => {
    h.reply = () => Promise.reject({ response: { status: 502, data: {} } });
    render(<ImportCharacterModal onClose={vi.fn()} onImport={vi.fn()} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage() });

    expect(await screen.findByText("Could not check this server's game systems. Try again.")).toBeInTheDocument();
    expect(screen.queryByText(/is not installed on this server/)).toBeNull();
    expect(screen.queryByText('Character Loaded Successfully')).toBeNull();
    expect(h.calls).toBe(1);
  });

  // A slow server: the file chosen last is the one previewed and imported.
  it('keeps the preview of a file chosen while an earlier one was being checked', async () => {
    let answer: (rows: ListedGameSystem[]) => void = () => {};
    const pending = new Promise<ListedGameSystem[]>((resolve) => { answer = resolve; });
    h.reply = () => pending;
    const onImport = vi.fn().mockResolvedValue(undefined);
    render(<ImportCharacterModal onClose={vi.fn()} onImport={onImport} existingCharacterNames={[]} />);

    choose({ name: 'Tamsin Reed', gameSystem: EXAMPLE_ID, systemPackage: systemPackage() });
    await waitFor(() => expect(h.calls).toBe(1));
    choose({ name: 'Wren Alder', gameSystem: 'FIFTH_EDITION', data: { level: 3 } });
    expect(await screen.findByText('Character Loaded Successfully')).toBeInTheDocument();
    expect(screen.getByLabelText('Character Name')).toHaveValue('Wren Alder');

    answer([...BUILT_IN_ROWS, exampleRow()]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByLabelText('Character Name')).toHaveValue('Wren Alder');

    fireEvent.click(screen.getByRole('button', { name: /^Import/ }));
    await waitFor(() => expect(onImport).toHaveBeenCalledWith({ name: 'Wren Alder', gameSystem: 'FIFTH_EDITION', data: { level: 3 } }));
  });

  // Nothing is sent while a file is read, so the window may be closed during a slow check.
  it('can be closed while a file is being checked', async () => {
    h.reply = () => new Promise(() => {});
    const onClose = vi.fn();
    render(<ImportCharacterModal onClose={onClose} onImport={vi.fn()} existingCharacterNames={[]} />);
    choose({ gameSystem: EXAMPLE_ID, systemPackage: systemPackage() });
    await waitFor(() => expect(h.calls).toBe(1));

    const close = screen.getByRole('button', { name: 'Close dialog' });
    expect(close).toBeEnabled();
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
