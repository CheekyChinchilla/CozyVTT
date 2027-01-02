/**
 * The Admin Panel's Game Systems tab: the systems the instance holds, with
 * what is on each, and the controls that import, preview, enable, disable,
 * update and remove a package. Every refusal is shown as the server sent it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AdminGameSystem, CreatureValueCounts, InstalledComparison, PackageChangeReport, PackageSummary, RemovalCounts, RetiredValueCounts } from '@/types/adminGameSystems';
import { clearInstalledSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage } from '@/test/examplePackage';
import exampleText from '@/test/fixtures/examplePackage.json?raw';
import { PACKAGE_MAX_BYTES } from '@/constants/sheetLimits';
import GameSystemsTab from '../GameSystemsTab';

/** What an update that moves no values answers for them. */
const NONE_MOVED: RetiredValueCounts = { characters: { moved: 0, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0, overLimitSheets: [] };

/** What an update that writes no creature's values into its notes answers for them. */
const NO_CREATURES_MOVED: CreatureValueCounts = { creatures: { moved: 0, cut: 0 }, tokenTemplates: { moved: 0, cut: 0 }, tokens: { moved: 0, cut: 0 } };

const adminService = vi.hoisted(() => ({
  listGameSystems: vi.fn(),
  previewGameSystem: vi.fn(),
  packageFromArchive: vi.fn(),
  importGameSystem: vi.fn(),
  updateGameSystem: vi.fn(),
  previewGameSystemRestore: vi.fn(),
  restoreGameSystem: vi.fn(),
  setGameSystemEnabled: vi.fn(),
  gameSystemRemoval: vi.fn(),
  removeGameSystem: vi.fn(),
}));
vi.mock('@/services/admin.service', () => ({ adminService }));
const listGameSystems = vi.hoisted(() => vi.fn());
vi.mock('@/services/api', () => ({ api: { listGameSystems }, default: { listGameSystems } }));
const showToast = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));

const counts = (campaigns = 0, characters = 0, characterTemplates = 0, creatures = 0) => ({ campaigns, characters, characterTemplates, creatures });

/** What GET .../removal counts: nothing, with `change` made. */
const removalCounts = (change: Partial<RemovalCounts> = {}): RemovalCounts => ({
  campaigns: 0, characters: 0, characterTemplates: 0, creatureTemplates: 0, tokenTemplates: 0, tokens: 0,
  gmOnlyToNotes: 0, gmOnlyDropped: 0, creatureValuesCut: 0, restToGmNotes: 0, restToFurtherSheets: 0, everyValueToGmNotes: 0,
  notesCreated: 0, furtherCharactersCreated: 0, furtherTemplatesCreated: 0, ...change,
});

const IN_USE = 'This game system is in use. Nothing was removed. To convert everything on it and remove it, send its id as confirmId.';

function builtIn(id: string, inUse = counts()): AdminGameSystem {
  return {
    id, builtIn: true, enabled: true, name: null, version: null, authors: [], licenceName: null, description: null, checksum: null,
    importedBy: null, importedAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', counts: inUse, previousVersion: null,
  };
}

const BUILT_INS = [builtIn('FIFTH_EDITION', counts(4, 12, 3, 40)), builtIn('FANTASY_D20'), builtIn('HORROR_D100')];

function packageRow(change: Partial<AdminGameSystem> = {}): AdminGameSystem {
  const definition = examplePackage();
  return {
    id: EXAMPLE_ID, builtIn: false, enabled: true, name: definition.name, version: definition.version,
    authors: definition.authors ?? [], licenceName: definition.licence.name, description: definition.description ?? null,
    checksum: EXAMPLE_CHECKSUM, importedBy: { id: 'admin-1', displayName: 'Root' },
    importedAt: '2026-11-14T00:00:00.000Z', updatedAt: '2026-11-14T00:00:00.000Z', counts: counts(1, 3, 2, 0), previousVersion: null, ...change,
  };
}

function summary(change: Partial<PackageSummary> = {}): PackageSummary {
  const definition = examplePackage();
  return {
    id: EXAMPLE_ID, name: definition.name, version: definition.version, authors: definition.authors ?? [],
    licenceName: definition.licence.name, description: definition.description ?? null, checksum: EXAMPLE_CHECKSUM,
    startingSheets: [
      { key: 'blank', name: 'Blank sheet', description: '', data: { name: '', grit: 50, knack: 50, nerve: 50 } },
      { key: 'pilot', name: 'Pilot', description: 'Reads the water.', data: { name: '', calling: 'pilot' } },
    ],
    installed: null,
    ...change,
  };
}

/** An error as the API client throws one for an answer that is not a success. */
function refusal(status: number, data: Record<string, unknown>) {
  return Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } });
}

const packageFile = (text = exampleText, name = 'brine.json') => new File([text], name, { type: 'application/json' });
/** A campaign archive: a ZIP file, whatever it is called, starts with the bytes "PK". */
const campaignArchive = (name = 'tide-flats-export.cozyvtt') => new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), 'rest of the archive'], name, { type: '' });

function renderTab(onOpenBackups?: () => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GameSystemsTab onOpenBackups={onOpenBackups} />
    </QueryClientProvider>
  );
}

/** The list item of a system, found by its name. */
async function rowOf(name: string): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { name });
  const row = heading.closest('li');
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

/** The value shown under a label in a row. */
function shown(row: HTMLElement, label: string): string {
  const term = [...row.querySelectorAll('dt')].find((each) => each.textContent === label);
  if (!term) throw new Error(`No ${label} in the row`);
  return term.parentElement?.querySelector('dd')?.textContent ?? '';
}

/** Chooses a file in a panel's file box. */
function choose(panel: HTMLElement, file: File) {
  const input = panel.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('No file box in the panel');
  fireEvent.change(input, { target: { files: [file] } });
}

const importPanel = () => screen.getByRole('region', { name: 'Import a game system' });

beforeEach(() => {
  vi.clearAllMocks();
  adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow()]);
  listGameSystems.mockResolvedValue([]);
});
afterEach(() => clearInstalledSystems());

describe('the Game Systems tab', () => {
  it('lists each package with its version, authors, licence and what is on it, after the built-in systems marked as part of CozyVTT', async () => {
    renderTab();
    const row = await rowOf('Brine & Bellows');
    expect(shown(row, 'Version')).toBe('1.0.0');
    expect(shown(row, 'Authors')).toBe('The CozyVTT project');
    expect(shown(row, 'Licence')).toBe('AGPL-3.0');
    expect(shown(row, 'Campaigns')).toBe('1');
    expect(shown(row, 'Characters')).toBe('3');
    expect(shown(row, 'Templates')).toBe('2');
    expect(shown(row, 'Creatures')).toBe('0');
    expect(within(row).getByText('Enabled')).toBeInTheDocument();

    const fifth = await rowOf('5E (SRD 5.1)');
    expect(within(fifth).getByText('Part of CozyVTT')).toBeInTheDocument();
    expect(shown(fifth, 'Characters')).toBe('12');
    expect(shown(fifth, 'Creatures')).toBe('40');
    expect(within(fifth).queryByRole('button')).toBeNull();

    const names = screen.getAllByRole('listitem').map((item) => item.querySelector('h4')?.textContent);
    expect(names).toEqual(['5E (SRD 5.1)', 'Fantasy d20 (ORC)', 'Horror d100', 'Brine & Bellows']);
  });

  it('shows a package\'s id on its row as text that can be selected and quoted, and none on a game system CozyVTT ships', async () => {
    renderTab();
    const row = await rowOf('Brine & Bellows');
    expect(row).toHaveTextContent(`Id: ${EXAMPLE_ID}`);
    expect(within(row).getByText(EXAMPLE_ID)).toHaveClass('select-all', 'font-mono');
    expect(await rowOf('5E (SRD 5.1)')).not.toHaveTextContent(/\bId:/);
  });

  it('shows a package\'s text as text', async () => {
    adminService.listGameSystems.mockResolvedValue([packageRow({ name: '<b>Bold</b>', authors: ['<img src=x>'] })]);
    renderTab();
    const row = await rowOf('<b>Bold</b>');
    expect(row.querySelector('b, img')).toBeNull();
    expect(shown(row, 'Authors')).toBe('<img src=x>');
  });

  it('links to the guide for writing a package', async () => {
    renderTab();
    const link = await screen.findByRole('link', { name: /How to write a game system package/ });
    expect(link).toHaveAttribute('href', 'https://github.com/CheekyChinchilla/CozyVTT/blob/main/docs/GAME_SYSTEM_PACKAGES.md');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows each issue of a refused file with its place and its path', async () => {
    adminService.previewGameSystem.mockResolvedValue({
      ok: false,
      issues: [
        { path: 'sheet.sections.1.fields.0.default', place: 'Makings (makings) \u203a Grit (grit) \u203a default', reason: 'This must be a whole number, since integer is not false.' },
        { path: 'sheet.sections.0.fields.2.id', reason: 'This id is used twice.' },
        { path: '', place: '', reason: 'The file is larger than 1 MB, the most a package can be.' },
      ],
    });
    renderTab();
    await rowOf('Brine & Bellows');
    choose(importPanel(), packageFile('{}', 'broken.json'));
    await userEvent.click(within(importPanel()).getByRole('button', { name: 'Preview' }));

    const issues = await within(importPanel()).findByRole('list', { name: 'Issues' });
    const items = within(issues).getAllByRole('listitem').map((item) => item.textContent);
    expect(items).toEqual([
      'Makings (makings) \u203a Grit (grit) \u203a default: This must be a whole number, since integer is not false.Path: sheet.sections.1.fields.0.default',
      'sheet.sections.0.fields.2.id: This id is used twice.',
      'The whole file: The file is larger than 1 MB, the most a package can be.',
    ]);
    expect(adminService.previewGameSystem.mock.calls[0][0]).toBeInstanceOf(File);
    expect(within(importPanel()).queryByRole('button', { name: 'Import' })).toBeNull();
  });

  it('draws the blank sheet of a file it accepts, read-only', async () => {
    adminService.previewGameSystem.mockResolvedValue({ ok: true, summary: summary() });
    renderTab();
    await rowOf('Brine & Bellows');
    choose(importPanel(), packageFile());
    await userEvent.click(within(importPanel()).getByRole('button', { name: 'Preview' }));

    const sheet = await within(importPanel()).findByRole('region', { name: 'Blank sheet' });
    const titles = [...sheet.querySelectorAll('h3')].map((heading) => heading.textContent);
    expect(titles).toEqual(expect.arrayContaining(['Identity', 'Makings']));
    expect(within(sheet).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(sheet.textContent).toContain('Brine & Bellows 1.0.0 · Licence: AGPL-3.0');
    expect(within(importPanel()).getByText('Pilot')).toBeInTheDocument();
  });

  it('imports the file, and the package joins the list and the systems everyone is offered', async () => {
    adminService.listGameSystems.mockResolvedValue(BUILT_INS);
    adminService.previewGameSystem.mockResolvedValue({ ok: true, summary: summary() });
    adminService.importGameSystem.mockImplementation(async () => {
      adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ counts: counts() })]);
      return { message: 'Game system imported', system: packageRow({ counts: counts() }) };
    });
    renderTab();
    await rowOf('Horror d100');
    expect(screen.queryByRole('heading', { name: 'Brine & Bellows' })).toBeNull();
    choose(importPanel(), packageFile());
    await userEvent.click(within(importPanel()).getByRole('button', { name: 'Preview' }));
    await userEvent.click(await within(importPanel()).findByRole('button', { name: 'Import' }));

    const row = await rowOf('Brine & Bellows');
    expect(shown(row, 'Characters')).toBe('0');
    expect(showToast).toHaveBeenCalledWith('Game system imported', 'success');
    await waitFor(() => expect(listGameSystems).toHaveBeenCalled());
  });

  it('shows the server\'s refusal of an import as it was sent', async () => {
    adminService.previewGameSystem.mockResolvedValue({ ok: true, summary: summary() });
    adminService.importGameSystem.mockRejectedValue(refusal(409, { error: 'Conflict', message: 'A game system with this id is already installed. Update it instead.' }));
    renderTab();
    await rowOf('Brine & Bellows');
    choose(importPanel(), packageFile());
    await userEvent.click(within(importPanel()).getByRole('button', { name: 'Preview' }));
    await userEvent.click(await within(importPanel()).findByRole('button', { name: 'Import' }));
    expect(await within(importPanel()).findByRole('alert')).toHaveTextContent('A game system with this id is already installed. Update it instead.');
  });

  it('shows "still being read" when another file of the administrator\'s is being read', async () => {
    adminService.previewGameSystem.mockRejectedValue(refusal(429, {
      error: 'Too Many Requests', message: 'Another game system package of yours is still being read. Try again when it has finished.',
    }));
    renderTab();
    await rowOf('Brine & Bellows');
    choose(importPanel(), packageFile());
    await userEvent.click(within(importPanel()).getByRole('button', { name: 'Preview' }));
    expect(await within(importPanel()).findByRole('alert'))
      .toHaveTextContent('Another game system package of yours is still being read. Try again when it has finished.');
  });

  it('disables a package and enables it again', async () => {
    adminService.setGameSystemEnabled.mockImplementation(async (_id: string, enabled: boolean) => {
      adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ enabled })]);
      return { message: enabled ? 'Game system enabled' : 'Game system disabled', system: packageRow({ enabled }) };
    });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Disable Brine & Bellows' }));
    expect(adminService.setGameSystemEnabled).toHaveBeenLastCalledWith(EXAMPLE_ID, false);
    expect(await within(row).findByText(/^Disabled/)).toBeInTheDocument();
    expect(showToast).toHaveBeenCalledWith('Game system disabled', 'success');

    await userEvent.click(await within(row).findByRole('button', { name: 'Enable Brine & Bellows' }));
    expect(adminService.setGameSystemEnabled).toHaveBeenLastCalledWith(EXAMPLE_ID, true);
    expect(await within(row).findByText('Enabled')).toBeInTheDocument();
    await waitFor(() => expect(listGameSystems).toHaveBeenCalledTimes(2));
  });

  it('shows "being saved right now" on a row as the server sent it', async () => {
    adminService.setGameSystemEnabled.mockRejectedValue(refusal(409, {
      error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.',
    }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Disable Brine & Bellows' }));
    expect(await within(row).findByRole('alert'))
      .toHaveTextContent('Something on this game system is being saved right now. Nothing was changed. Try again in a moment.');
  });

  const report: PackageChangeReport = {
    added: [{ id: 'spite', type: 'number', label: 'Spite', section: 'Identity' }],
    removed: [{ id: 'luck', type: 'number', label: 'Luck', section: 'Wear', stored: true }],
    changed: [{ id: 'calling', type: 'select', label: 'Calling', section: 'Identity', changes: [{ kind: 'optionsRemoved', options: [{ id: 'chandler', label: 'Chandler' }] }] }],
    widened: [],
    gmOnlyChanged: [{ id: 'gm_notes', label: "GM's notes", section: null, gmOnly: false }],
    creatures: { added: [], removed: [], changed: [] },
  };

  it('shows the change report a preview answers for an update, says a part the GM alone read starts empty when opened, and shows the server\'s refusal with its report', async () => {
    adminService.previewGameSystem.mockResolvedValue({
      ok: true,
      summary: summary({
        version: '1.1.0',
        installed: { version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: report, characters: 3, characterTemplates: 2, creatures: null, tokenTemplates: null, creatureTokens: null, retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null },
      }),
    });
    const message = 'This update would move values from characters or character templates on this game system into their values no longer on the sheet, and some of them already keep as many there as a sheet can. Nothing was changed.';
    adminService.updateGameSystem.mockRejectedValue(refusal(409, { error: 'Conflict', message, changes: report, characters: 3, characterTemplates: 2 }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
    choose(panel, packageFile());
    await userEvent.click(within(panel).getByRole('button', { name: 'Preview: Brine & Bellows' }));

    const changes = await within(panel).findByRole('region', { name: 'What this file changes' });
    expect(changes).toHaveTextContent('Spite is added, as a number.');
    expect(changes).toHaveTextContent('Luck is removed; what characters hold there moves to Values no longer on the sheet.');
    expect(changes).toHaveTextContent('The choice Chandler is removed from Calling; characters that chose it keep it in Values no longer on the sheet, and the choice starts empty.');
    expect(changes).toHaveTextContent("GM's notes is now shown to players. What the GM wrote there moves to the GM's Values no longer on the sheet; the field starts empty.");
    expect(changes).not.toHaveTextContent(/\bspite\b|\bluck\b|\bcalling\b|\bchandler\b|gm_notes|\(number\)|\(select\)/);
    expect(within(panel).queryByText(/the server would refuse/)).toBeNull();

    await userEvent.click(within(panel).getByRole('button', { name: 'Update' }));
    expect(adminService.updateGameSystem).toHaveBeenCalledWith(EXAMPLE_ID, expect.any(File));
    const alert = await within(panel).findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent('Luck is removed; what characters hold there moves to Values no longer on the sheet.');
    expect(alert).toHaveTextContent('3 characters and 2 character templates are on this game system.');
  });

  it('says a part opened to players starts empty and its GM\'s values move to the GM\'s, and says of a part made the GM\'s only that players no longer see it', async () => {
    const closed: PackageChangeReport = { ...report, gmOnlyChanged: [{ id: 'debts', label: 'Debts', section: 'Wear', gmOnly: true }] };
    for (const [changes, characters, expected, unexpected] of [
      [report, 0, 'the field starts empty', 'players no longer see it'],
      [closed, 3, 'Debts is now for the GM alone; players no longer see it.', 'the field starts empty'],
    ] as const) {
      adminService.previewGameSystem.mockResolvedValue({
        ok: true,
        summary: summary({
          version: '1.1.0',
          installed: { version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes, characters, characterTemplates: 2, creatures: null, tokenTemplates: null, creatureTokens: null, retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null },
        }),
      });
      const { unmount } = renderTab();
      const row = await rowOf('Brine & Bellows');
      await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
      const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
      choose(panel, packageFile());
      await userEvent.click(within(panel).getByRole('button', { name: 'Preview: Brine & Bellows' }));
      const shown = await within(panel).findByRole('region', { name: 'What this file changes' });
      expect(shown).toHaveTextContent(expected);
      expect(shown).not.toHaveTextContent(unexpected);
      unmount();
    }
  });

  it('shows what an update does to the creatures\' values, in the preview and in the answer, and nothing is refused for them', async () => {
    const creatures: PackageChangeReport = {
      added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [],
      creatures: {
        added: [{ id: 'heft', type: 'number', label: 'Heft', section: 'Makings' }],
        removed: [{ id: 'knacks', type: 'table', label: 'Knacks', section: null, stored: true }],
        changed: [{ id: 'grit', type: 'number', label: 'Grit', section: 'Makings', changes: [{ kind: 'bounds', min: 1, max: 50, integer: true }] }],
      },
    };
    const moved = { creatures: { moved: 2, cut: 0 }, tokenTemplates: { moved: 0, cut: 0 }, tokens: { moved: 5, cut: 1 } };
    adminService.previewGameSystem.mockResolvedValue({
      ok: true,
      summary: summary({
        version: '1.1.0',
        installed: {
          version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: creatures,
          characters: 0, characterTemplates: 0, creatures: 2, tokenTemplates: 0, creatureTokens: 5, retiredValues: NONE_MOVED, creatureValues: moved, updateRefused: false, refusal: null,
        },
      }),
    });
    adminService.updateGameSystem.mockResolvedValue({
      message: 'Game system updated', system: packageRow(), changes: creatures, characters: 0, characterTemplates: 0,
      creatures: 2, tokenTemplates: 0, creatureTokens: 5, retiredValues: NONE_MOVED, creatureValues: moved,
    });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
    choose(panel, packageFile());
    await userEvent.click(within(panel).getByRole('button', { name: 'Preview: Brine & Bellows' }));

    const changes = await within(panel).findByRole('region', { name: 'What this file changes' });
    expect(changes).toHaveTextContent('On creaturesKnacks is removed; what creatures hold there is written into their notes.');
    expect(changes).toHaveTextContent('Heft is added, as a number.');
    expect(changes).toHaveTextContent("2 creatures and 5 tokens use this game system's stat blocks.");
    expect(changes).toHaveTextContent('On 2 creatures and 5 tokens, values the new version has no place for are written into their notes, under the names they had; values that fit stay where they are.');
    expect(changes).toHaveTextContent('The notes and traits of 1 creature, token template or token cannot hold all of it, so the rest is cut.');
    expect(within(panel).queryByText(/the server would refuse/)).toBeNull();

    await userEvent.click(within(panel).getByRole('button', { name: 'Update' }));
    const status = await within(panel).findByRole('status');
    await waitFor(() => expect(status).toHaveTextContent('Game system updated'));
    expect(status).toHaveTextContent('On 2 creatures and 5 tokens, values the new version has no place for are written into their notes');
  });

  it('answers an update with the file already installed as the server does', async () => {
    adminService.previewGameSystem.mockResolvedValue({
      ok: true,
      summary: summary({
        installed: {
          version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } },
          characters: 3, characterTemplates: 2, creatures: null, tokenTemplates: null, creatureTokens: null, retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null,
        },
      }),
    });
    adminService.updateGameSystem.mockResolvedValue({
      message: 'This is the package already installed. Nothing was changed.', system: packageRow(),
      changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } }, characters: 3, characterTemplates: 2, creatures: null, tokenTemplates: null, creatureTokens: null,
      retiredValues: NONE_MOVED,
    });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
    choose(panel, packageFile());
    await userEvent.click(within(panel).getByRole('button', { name: 'Preview: Brine & Bellows' }));
    expect(await within(panel).findByText('Nothing this sheet or its creatures store is added, taken away or changed.')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Update' }));
    expect(await within(panel).findByRole('status')).toHaveTextContent('This is the package already installed. Nothing was changed.');
  });

  it('offers Remove on every package, and asks the server what is on it before anything is asked of the administrator', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow(), packageRow({ id: 'tidy-tables', name: 'Tidy Tables', counts: counts() })]);
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts({ campaigns: 1, characters: 3, characterTemplates: 2 }), inUse: true, unreadable: false });
    renderTab();
    const used = await rowOf('Brine & Bellows');
    expect(shown(used, 'Campaigns')).toBe('1');
    expect(within(await rowOf('Tidy Tables')).getByRole('button', { name: 'Remove Tidy Tables' })).toBeInTheDocument();
    await userEvent.click(within(used).getByRole('button', { name: 'Remove Brine & Bellows' }));
    expect(await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' })).toBeInTheDocument();
    expect(adminService.gameSystemRemoval).toHaveBeenCalledWith(EXAMPLE_ID);
    expect(adminService.removeGameSystem).not.toHaveBeenCalled();
  });

  it('removes a package nothing is on after a plain question, and shows what the server found on it when something came meanwhile', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ counts: counts() })]);
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts(), inUse: false, unreadable: false });
    adminService.removeGameSystem.mockRejectedValueOnce(refusal(409, { error: 'Conflict', message: IN_USE, counts: removalCounts({ campaigns: 1 }) }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const asked = await screen.findByRole('dialog', { name: 'Remove game system' });
    expect(asked).toHaveTextContent('Nothing is on it');
    await userEvent.click(within(asked).getByRole('button', { name: 'Remove' }));
    const alert = await within(row).findByRole('alert');
    expect(alert).toHaveTextContent(IN_USE);
    expect(alert).toHaveTextContent('1 campaign will have no game system');
    expect(adminService.removeGameSystem).toHaveBeenLastCalledWith(EXAMPLE_ID);

    adminService.removeGameSystem.mockImplementation(async () => {
      adminService.listGameSystems.mockResolvedValue(BUILT_INS);
      return null;
    });
    await userEvent.click(within(row).getByRole('button', { name: 'Remove Brine & Bellows' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove game system' })).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Brine & Bellows' })).toBeNull());
    expect(adminService.removeGameSystem).toHaveBeenLastCalledWith(EXAMPLE_ID);
    expect(showToast).toHaveBeenCalledWith('Game system removed', 'success');
  });

  it('confirms the removal of a package in use with every count in words, a backup first, and its id typed', async () => {
    adminService.gameSystemRemoval.mockResolvedValue({
      counts: removalCounts({ campaigns: 1, characters: 3, characterTemplates: 2, creatureTemplates: 4, tokenTemplates: 1, tokens: 6, gmOnlyToNotes: 2, gmOnlyDropped: 1, creatureValuesCut: 1 }),
      inUse: true,
      unreadable: false,
    });
    adminService.removeGameSystem.mockImplementation(async () => {
      adminService.listGameSystems.mockResolvedValue(BUILT_INS);
      return { message: 'Game system removed', counts: removalCounts({ campaigns: 1 }) };
    });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' });
    const said = within(within(dialog).getByRole('list', { name: 'What the removal does' })).getAllByRole('listitem').map((item) => item.textContent);
    expect(said).toEqual([
      '1 campaign will have no game system, and go on as before.',
      '3 characters and 2 character templates will become Flexible sheets: free-form sheets with no game system that hold every value. Worked-out values and roll buttons are not kept.',
      '4 creatures, 1 token template and 6 tokens will lose their game system. Their values are kept as text in their notes, and what does not fit in the notes is added to their traits.',
      "2 values that only the GM can read go into a personal note of the GM of the character's campaign.",
      '1 value that only the GM can read is on characters in no campaign or on templates, which have no GM to keep them, so it will be deleted.',
      '1 creature, token template or token holds more than its notes and traits have room for, so what does not fit will be cut.',
    ]);
    expect(dialog).toHaveTextContent('Download a backup first: a removal cannot be undone, and a backup is the only way back.');
    expect(dialog).toHaveTextContent('Restoring a backup takes the whole server back to when the backup was made, so anything done on it since is lost too.');
    expect(dialog).toHaveTextContent("Importing the package again later does not turn the Flexible sheets back into the game system's sheets, or give the campaigns and creatures their game system back.");
    expect(dialog).not.toHaveTextContent(/past them|further traits/);

    const removeButton = within(dialog).getByRole('button', { name: 'Remove' });
    expect(removeButton).toBeDisabled();
    const box = within(dialog).getByRole('textbox', { name: `Type ${EXAMPLE_ID} to confirm:` });
    await userEvent.type(box, `${EXAMPLE_ID}x`);
    expect(removeButton).toBeDisabled();
    // Compared exactly, as the server compares confirmId.
    await userEvent.clear(box);
    await userEvent.type(box, ` ${EXAMPLE_ID} `);
    expect(removeButton).toBeDisabled();
    await userEvent.clear(box);
    await userEvent.type(box, EXAMPLE_ID);
    expect(removeButton).toBeEnabled();
    await userEvent.click(removeButton);
    expect(adminService.removeGameSystem).toHaveBeenCalledWith(EXAMPLE_ID, EXAMPLE_ID);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Brine & Bellows' })).toBeNull());
    expect(showToast).toHaveBeenCalledWith('Game system removed, and what was on it converted', 'success');
  });

  it('asks for the id where the server says something is on the package, whatever the counts say', async () => {
    // The server alone decides what counts as in use; the page reads its answer.
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts(), inUse: true, unreadable: false });
    renderTab();
    await userEvent.click(within(await rowOf('Brine & Bellows')).getByRole('button', { name: 'Remove Brine & Bellows' }));
    expect(await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Remove game system' })).toBeNull();
  });

  it('leaves out every line whose count is 0', async () => {
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts({ campaigns: 1, creatureTemplates: 1, tokens: 1 }), inUse: true, unreadable: false });
    renderTab();
    await userEvent.click(within(await rowOf('Brine & Bellows')).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' });
    const said = within(within(dialog).getByRole('list', { name: 'What the removal does' })).getAllByRole('listitem').map((item) => item.textContent);
    expect(said).toEqual([
      '1 campaign will have no game system, and go on as before.',
      '1 creature and 1 token will lose their game system. Their values are kept as text in their notes, and what does not fit in the notes is added to their traits.',
    ]);
    expect(dialog).not.toHaveTextContent(/\b0 /);
    expect(dialog).not.toHaveTextContent('Flexible');
    expect(dialog).toHaveTextContent('Importing the package again later does not give the campaigns and creatures their game system back.');
  });

  it('says what turns Remove on while it is off, and stops saying it once the id matches', async () => {
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts({ characters: 3 }), inUse: true, unreadable: false });
    renderTab();
    await userEvent.click(within(await rowOf('Brine & Bellows')).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' });
    const removeButton = within(dialog).getByRole('button', { name: 'Remove' });
    const hint = within(dialog).getByText('Remove stays off until you type the id above exactly.');
    expect(removeButton).toBeDisabled();
    expect(removeButton).toHaveAccessibleDescription('Remove stays off until you type the id above exactly.');
    await userEvent.type(within(dialog).getByRole('textbox'), EXAMPLE_ID);
    expect(removeButton).toBeEnabled();
    expect(hint).not.toBeInTheDocument();
  });

  it('offers a way to the Backups tab from the confirmation, which closes it', async () => {
    const onOpenBackups = vi.fn();
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts({ characters: 1 }), inUse: true, unreadable: false });
    renderTab(onOpenBackups);
    await userEvent.click(within(await rowOf('Brine & Bellows')).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Open Backups' }));
    expect(onOpenBackups).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove Brine & Bellows' })).toBeNull());
    expect(adminService.removeGameSystem).not.toHaveBeenCalled();
  });

  it('offers Remove for sheets a Flexible sheet cannot hold whole, and says in words where the rest of each goes', async () => {
    adminService.gameSystemRemoval.mockResolvedValue({
      counts: removalCounts({ characters: 4, characterTemplates: 1, restToGmNotes: 1, restToFurtherSheets: 2, everyValueToGmNotes: 1, notesCreated: 3, furtherCharactersCreated: 2, furtherTemplatesCreated: 1 }), inUse: true, unreadable: false,
    });
    renderTab();
    await userEvent.click(within(await rowOf('Brine & Bellows')).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' });
    const said = within(within(dialog).getByRole('list', { name: 'What the removal does' })).getAllByRole('listitem').map((item) => item.textContent);
    expect(said).toEqual(expect.arrayContaining([
      "1 character in a campaign holds more than a Flexible sheet can. What does not fit will go into a personal note of the campaign's GM, and the sheet will say so; the player cannot read that note.",
      '2 characters in no campaign or character templates hold more than a Flexible sheet can. What does not fit will go onto further sheets named after each, "(rest of the sheet, part 2)" and on.',
      "The removal will write 3 personal notes for the campaigns' GMs.",
      'It will make 2 further characters for their owners and 1 further character template (which everyone sees in the template list) to hold the rest of sheets too long for one.',
      "1 character in a campaign cannot be sorted into what only the GM reads and the rest, so every value will go into a personal note of the campaign's GM.",
    ]));
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByRole('textbox')).toBeInTheDocument();
  });

  it('leaves out the lines of sheets too full where there are none', async () => {
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts({ characters: 2 }), inUse: true, unreadable: false });
    renderTab();
    await userEvent.click(within(await rowOf('Brine & Bellows')).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' });
    expect(within(dialog).queryByText(/more than a Flexible sheet can/)).toBeNull();
    expect(within(dialog).queryByText(/sorted into/)).toBeNull();
  });

  it('offers Remove where the installed package cannot be read, and says how what is on it is converted', async () => {
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts({ characters: 2, everyValueToGmNotes: 2 }), inUse: true, unreadable: true });
    renderTab();
    await userEvent.click(within(await rowOf('Brine & Bellows')).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' });
    expect(within(dialog).getByText(
      "The installed package cannot be read, so each value is kept under the name it was stored by, as there is no label to show. For a character in a campaign it cannot be told which values only the GM reads, so every value of one goes into a personal note of the campaign's GM.",
    )).toBeInTheDocument();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByRole('textbox')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('names the accounts that hold the most when counting runs out of time, and says what to do', async () => {
    adminService.gameSystemRemoval.mockRejectedValue(refusal(409, {
      error: 'Conflict', message: 'Counting what is on this game system took longer than the server allows.',
      heaviestAccounts: [{ displayName: 'Ines', email: 'ines@example.test', sheets: 1000, bytes: 650 * 1024 * 1024 }, { displayName: 'Odd', email: 7 }],
    }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const alert = await within(row).findByRole('alert');
    expect(alert).toHaveTextContent('These accounts hold the most on this game system. Ask them to trim or delete characters and templates they no longer need, or delete an account in the Users tab, then try again.');
    const listed = within(within(alert).getByRole('list', { name: 'Accounts that hold the most on this game system' })).getAllByRole('listitem').map((item) => item.textContent);
    expect(listed).toEqual(['Ines (ines@example.test): 1,000 sheets, 650 MB']);
  });

  it('shows the server\'s refusal when what is on the package cannot be counted', async () => {
    adminService.gameSystemRemoval.mockRejectedValue(refusal(409, { error: 'Conflict', message: 'Counting what is on this game system took longer than the server allows.' }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Remove Brine & Bellows' }));
    expect(await within(row).findByRole('alert')).toHaveTextContent('Counting what is on this game system took longer than the server allows.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the Game Systems tab, sending a file', () => {
  afterEach(() => vi.restoreAllMocks());
  const previewOk = (change: Partial<PackageSummary> = {}) => adminService.previewGameSystem.mockResolvedValue({ ok: true, summary: summary(change) });

  async function previewIn(panel: HTMLElement, file: File) {
    choose(panel, file);
    await userEvent.click(within(panel).getByRole('button', { name: /^Preview(?:: |$)/ }));
  }

  // The page never reads more than the server would: past the limit it sends one byte more, and the server answers its own issue.
  it('sends no more than one byte past the limit of a larger file, and shows the server\'s issue as sent', async () => {
    adminService.previewGameSystem.mockResolvedValue({ ok: false, issues: [{ path: '', reason: 'The file is larger than 1 MB, the most a package can be.' }] });
    const decode = vi.spyOn(TextDecoder.prototype, 'decode');
    renderTab();
    await rowOf('Brine & Bellows');
    await previewIn(importPanel(), packageFile('x'.repeat(PACKAGE_MAX_BYTES + 5000), 'huge.json'));

    expect(await within(importPanel()).findByRole('list', { name: 'Issues' })).toHaveTextContent('The whole file: The file is larger than 1 MB, the most a package can be.');
    const sent: File = adminService.previewGameSystem.mock.calls[0][0];
    expect(sent.size).toBe(PACKAGE_MAX_BYTES + 1);
    expect(sent.name).toBe('huge.json');
    expect(decode).not.toHaveBeenCalled();
    decode.mockRestore();
  });

  it('shows the server\'s answer when the file\'s text cannot be read in the page', async () => {
    previewOk();
    const decode = vi.spyOn(TextDecoder.prototype, 'decode').mockImplementation(() => { throw new TypeError('cannot decode'); });
    renderTab();
    await rowOf('Brine & Bellows');
    await previewIn(importPanel(), packageFile());
    expect(await within(importPanel()).findByText('The blank sheet cannot be drawn here.')).toBeInTheDocument();
    expect(within(importPanel()).getByText('Pilot')).toBeInTheDocument();
    expect(within(importPanel()).getByRole('button', { name: 'Import' })).toBeInTheDocument();
    decode.mockRestore();
  });

  it('imports the bytes it previewed, and choosing another file clears the preview', async () => {
    previewOk();
    adminService.importGameSystem.mockResolvedValue({ message: 'Game system imported', system: packageRow() });
    renderTab();
    await rowOf('Brine & Bellows');
    const chosen = packageFile();
    await previewIn(importPanel(), chosen);
    const previewed: File = adminService.previewGameSystem.mock.calls[0][0];
    expect(previewed).not.toBe(chosen);
    expect(await previewed.text()).toBe(exampleText);

    choose(importPanel(), packageFile('{"id":"other"}', 'other.json'));
    expect(within(importPanel()).queryByRole('button', { name: 'Import' })).toBeNull();
    expect(within(importPanel()).queryByRole('region', { name: 'Blank sheet' })).toBeNull();
    expect(within(importPanel()).getByText('other.json')).toBeInTheDocument();

    await previewIn(importPanel(), chosen);
    const again: File = adminService.previewGameSystem.mock.calls[1][0];
    await userEvent.click(await within(importPanel()).findByRole('button', { name: 'Import' }));
    expect(adminService.importGameSystem.mock.calls[0][0]).toBe(again);
  });

  it('says how many characters and templates an update moves values from and brings values back to', async () => {
    previewOk({
      version: '1.1.0',
      installed: {
        version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: { added: [], removed: [{ id: 'motto', type: 'text', label: 'Motto', section: 'Identity', stored: true }], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } },
        characters: 3, characterTemplates: 2, creatures: null, tokenTemplates: null, creatureTokens: null,
        retiredValues: { characters: { moved: 3, back: 1 }, characterTemplates: { moved: 1, back: 0 }, overLimit: 0, overLimitSheets: [] }, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null,
      },
    });
    adminService.updateGameSystem.mockResolvedValue({
      message: 'Game system updated', system: packageRow(), changes: null, characters: 3, characterTemplates: 2, creatures: null, tokenTemplates: null, creatureTokens: null,
      retiredValues: { characters: { moved: 3, back: 1 }, characterTemplates: { moved: 1, back: 0 }, overLimit: 0, overLimitSheets: [] },
    });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
    await previewIn(panel, packageFile());
    const changes = await within(panel).findByRole('region', { name: 'What this file changes' });
    expect(changes).toHaveTextContent('On 3 characters and 1 character template, values move to Values no longer on the sheet.');
    expect(changes).toHaveTextContent('On 1 character, values come back from Values no longer on the sheet.');
    expect(within(panel).queryByText(/the server would refuse/)).toBeNull();

    await userEvent.click(within(panel).getByRole('button', { name: 'Update' }));
    expect(await within(panel).findByRole('status')).toHaveTextContent('On 3 characters and 1 character template, values move to Values no longer on the sheet.');
  });

  /** 22 sheets past their limit, the first two named. */
  const FULL: RetiredValueCounts = {
    characters: { moved: 3, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 22,
    overLimitSheets: [
      { kind: 'character', id: 'char-1', name: 'Maren Tolk', owner: { displayName: 'Ines', email: 'ines@example.test' } },
      { kind: 'characterTemplate', id: 'tpl-1', name: 'Full start', owner: null },
    ],
  };

  it('says why an update a sheet\'s full record holds back is refused, naming the sheets', async () => {
    previewOk({
      version: '1.1.0',
      installed: {
        version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: { added: [], removed: [{ id: 'motto', type: 'text', label: 'Motto', section: 'Identity', stored: true }], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } },
        characters: 3, characterTemplates: 0, creatures: null, tokenTemplates: null, creatureTokens: null,
        retiredValues: FULL, creatureValues: NO_CREATURES_MOVED, updateRefused: true, refusal: 'retiredFull',
      },
    });
    const message = 'This update would move values from characters or character templates on this game system into their values no longer on the sheet, and some of them already keep as many there as a sheet can. Nothing was changed.';
    adminService.updateGameSystem.mockRejectedValue(refusal(409, { error: 'Conflict', message, retiredValues: FULL }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
    await previewIn(panel, packageFile());
    const changes = await within(panel).findByRole('region', { name: 'What this file changes' });
    expect(within(panel).getByText(/the server would refuse this update/))
      .toHaveTextContent('the server would refuse this update: 22 characters and character templates already keep as many values no longer on the sheet as a sheet can.');
    const listed = within(changes).getByRole('list', { name: 'Sheets that keep as many values no longer on the sheet as they can' });
    expect(within(listed).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Character: Maren Tolk, owned by Ines (ines@example.test), id char-1',
      'Character template: Full start, id tpl-1',
    ]);
    expect(changes).toHaveTextContent('and 20 more');

    await userEvent.click(within(panel).getByRole('button', { name: 'Update' }));
    const alert = await within(panel).findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent('Character: Maren Tolk, owned by Ines (ines@example.test), id char-1');
  });

  it('updates with the bytes it previewed', async () => {
    previewOk({ installed: { version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } }, characters: 0, characterTemplates: 0, creatures: null, tokenTemplates: null, creatureTokens: null, retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null } });
    adminService.updateGameSystem.mockResolvedValue({ message: 'Game system updated', system: packageRow(), changes: null, characters: 0, characterTemplates: 0, creatures: 0, tokenTemplates: 0, creatureTokens: 0, retiredValues: NONE_MOVED });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
    await previewIn(panel, packageFile());
    await userEvent.click(await within(panel).findByRole('button', { name: 'Update' }));
    expect(adminService.updateGameSystem.mock.calls[0][1]).toBe(adminService.previewGameSystem.mock.calls[0][0]);
  });

  it('tells the administrator to download a backup before an update, with a button to the Backups tab, and not before an import', async () => {
    const onOpenBackups = vi.fn();
    previewOk({ installed: { version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } }, characters: 0, characterTemplates: 0, creatures: null, tokenTemplates: null, creatureTokens: null, retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null } });
    renderTab(onOpenBackups);
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
    expect(within(panel).queryByRole('button', { name: 'Open Backups' })).toBeNull();
    await previewIn(panel, packageFile());
    expect(await within(panel).findByText('Download a backup first: an update changes what characters and creatures hold, and it cannot be undone except by restoring a backup.')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Open Backups' }));
    expect(onOpenBackups).toHaveBeenCalledTimes(1);

    adminService.previewGameSystem.mockResolvedValue({ ok: true, summary: summary({ id: 'tidy-tables', installed: null }) });
    await previewIn(importPanel(), packageFile('{}', 'new.json'));
    await within(importPanel()).findByRole('button', { name: 'Import' });
    expect(within(importPanel()).queryByText(/Download a backup first/)).toBeNull();
  });

  it('keeps Change File and Preview from being pressed while a file is being read', async () => {
    let answer: (value: unknown) => void = () => undefined;
    adminService.previewGameSystem.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    renderTab();
    await rowOf('Brine & Bellows');
    await previewIn(importPanel(), packageFile());
    expect(within(importPanel()).getByRole('button', { name: 'Change File' })).toBeDisabled();
    expect(within(importPanel()).getByRole('button', { name: 'Preview' })).toHaveAttribute('aria-disabled', 'true');
    answer({ ok: true, summary: summary() });
    expect(await within(importPanel()).findByRole('button', { name: 'Import' })).toBeInTheDocument();
    expect(within(importPanel()).getByRole('button', { name: 'Change File' })).toBeEnabled();
  });

  it('under Update, says a file of another game system is one, shows nothing of it, and offers no Update', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow(), packageRow({ id: 'tidy-tables', name: 'Tidy Tables' })]);
    previewOk({ installed: { version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: { added: [{ id: 'spite', type: 'number', label: 'Spite', section: null }], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } }, characters: 3, characterTemplates: 2, creatures: null, tokenTemplates: null, creatureTokens: null, retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: true, refusal: 'retiredFull' } });
    renderTab();
    const row = await rowOf('Tidy Tables');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Tidy Tables' }));
    const panel = within(row).getByRole('region', { name: 'Update Tidy Tables' });
    await previewIn(panel, packageFile());
    expect(await within(panel).findByText('This file is a different game system: its id is brine-and-bellows, not tidy-tables.')).toBeInTheDocument();
    expect(within(panel).queryByRole('region', { name: 'What this file changes' })).toBeNull();
    expect(within(panel).queryByText(/Spite is added/)).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Update' })).toBeNull();
  });

  it('under Import, says a file of an installed game system is installed already, and offers no Import', async () => {
    previewOk({ installed: { version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } }, characters: 0, characterTemplates: 0, creatures: null, tokenTemplates: null, creatureTokens: null, retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null } });
    renderTab();
    await rowOf('Brine & Bellows');
    await previewIn(importPanel(), packageFile());
    expect(await within(importPanel()).findByText(/is installed already, version 1\.0\.0\. Use Update on its row/)).toBeInTheDocument();
    expect(within(importPanel()).queryByRole('button', { name: 'Import' })).toBeNull();
  });

  it('takes the package out of a campaign archive on the server, previews it and imports it as the package file', async () => {
    previewOk();
    adminService.packageFromArchive.mockResolvedValue({ packageFile: exampleText });
    adminService.importGameSystem.mockResolvedValue({ message: 'Game system imported', system: packageRow() });
    renderTab();
    await rowOf('Brine & Bellows');
    const archive = campaignArchive();
    await previewIn(importPanel(), archive);

    expect(adminService.packageFromArchive).toHaveBeenCalledWith(archive);
    const previewed: File = adminService.previewGameSystem.mock.calls[0][0];
    expect(previewed.name).toBe('game-system.json');
    expect(await previewed.text()).toBe(exampleText);
    expect(await within(importPanel()).findByRole('region', { name: 'Blank sheet' })).toBeInTheDocument();
    expect(within(importPanel()).getByText('tide-flats-export.cozyvtt')).toBeInTheDocument();

    await userEvent.click(within(importPanel()).getByRole('button', { name: 'Import' }));
    expect(adminService.importGameSystem.mock.calls[0][0]).toBe(previewed);
  });

  it('updates a package from a campaign archive as from its file', async () => {
    previewOk({ installed: { version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } }, characters: 0, characterTemplates: 0, creatures: null, tokenTemplates: null, creatureTokens: null, retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null } });
    adminService.packageFromArchive.mockResolvedValue({ packageFile: exampleText });
    adminService.updateGameSystem.mockResolvedValue({ message: 'Game system updated', system: packageRow(), changes: null, characters: 0, characterTemplates: 0, creatures: 0, tokenTemplates: 0, creatureTokens: 0, retiredValues: NONE_MOVED });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
    await previewIn(panel, campaignArchive('harbour.zip'));
    await userEvent.click(await within(panel).findByRole('button', { name: 'Update' }));
    const sent: File = adminService.updateGameSystem.mock.calls[0][1];
    expect(sent).toBe(adminService.previewGameSystem.mock.calls[0][0]);
    expect(await sent.text()).toBe(exampleText);
  });

  it('shows the server\'s refusal of an archive as sent, and previews nothing', async () => {
    const message = 'This campaign archive carries no game system package. Only an archive exported from a campaign on an installed game system package has one.';
    adminService.packageFromArchive.mockRejectedValue(refusal(400, { error: 'Invalid Archive', message }));
    renderTab();
    await rowOf('Brine & Bellows');
    await previewIn(importPanel(), campaignArchive());
    expect(await within(importPanel()).findByRole('alert')).toHaveTextContent(message);
    expect(adminService.previewGameSystem).not.toHaveBeenCalled();
    expect(within(importPanel()).queryByRole('button', { name: 'Import' })).toBeNull();
  });

  it('sends a package file straight to the preview, and offers campaign archives in the file box', async () => {
    previewOk();
    renderTab();
    await rowOf('Brine & Bellows');
    const input = importPanel().querySelector<HTMLInputElement>('input[type="file"]');
    expect(input?.accept.split(',')).toEqual(expect.arrayContaining(['.json', '.cozyvtt', '.zip']));
    await previewIn(importPanel(), packageFile());
    await within(importPanel()).findByRole('button', { name: 'Import' });
    expect(adminService.packageFromArchive).not.toHaveBeenCalled();
  });

  it('does not draw the blank sheet of a file holding a key written with an escape', async () => {
    previewOk();
    renderTab();
    await rowOf('Brine & Bellows');
    await previewIn(importPanel(), packageFile(exampleText.replace('"cozyVttPackage"', '"\\u0063ozyVttPackage"')));
    expect(await within(importPanel()).findByText('The blank sheet cannot be drawn here.')).toBeInTheDocument();
    expect(within(importPanel()).queryByRole('region', { name: 'Blank sheet' })).toBeNull();
  });
});

describe('the Game Systems tab after a refusal', () => {
  it('fetches the list again after a removal refused for what is on the package, so the row shows it', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ counts: counts() })]);
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts(), inUse: false, unreadable: false });
    adminService.removeGameSystem.mockImplementation(async () => {
      adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ counts: counts(1, 0, 0, 0) })]);
      throw refusal(409, { error: 'Conflict', message: IN_USE, counts: removalCounts({ campaigns: 1 }) });
    });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Remove Brine & Bellows' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove game system' })).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(shown(row, 'Campaigns')).toBe('1'));
    expect(within(row).getByRole('alert')).toHaveTextContent(IN_USE);
    await waitFor(() => expect(listGameSystems).toHaveBeenCalled());
  });

  it('fetches the list again when a package is gone', async () => {
    adminService.setGameSystemEnabled.mockImplementation(async () => {
      adminService.listGameSystems.mockResolvedValue(BUILT_INS);
      throw refusal(404, { error: 'Not Found', message: 'Game system not found' });
    });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Disable Brine & Bellows' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Brine & Bellows' })).toBeNull());
    expect(listGameSystems).toHaveBeenCalled();
  });

  it('fetches the list again after an import refused as already installed', async () => {
    adminService.listGameSystems.mockResolvedValue(BUILT_INS);
    adminService.previewGameSystem.mockResolvedValue({ ok: true, summary: summary() });
    adminService.importGameSystem.mockImplementation(async () => {
      adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow()]);
      throw refusal(409, { error: 'Conflict', message: 'A game system with this id is already installed. Update it instead.' });
    });
    renderTab();
    await rowOf('Horror d100');
    choose(importPanel(), packageFile());
    await userEvent.click(within(importPanel()).getByRole('button', { name: 'Preview' }));
    await userEvent.click(await within(importPanel()).findByRole('button', { name: 'Import' }));
    expect(await within(importPanel()).findByRole('alert')).toHaveTextContent('A game system with this id is already installed. Update it instead.');
    expect(await rowOf('Brine & Bellows')).toBeInTheDocument();
  });
});

describe('restoring the version an update replaced', () => {
  const restoreSummary = (change: Partial<InstalledComparison> = {}): PackageSummary => summary({
    version: '0.9.0',
    installed: {
      version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true,
      changes: { added: [{ id: 'motto', type: 'text', label: 'Motto', section: null }], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } },
      characters: 3, characterTemplates: 2, creatures: null, tokenTemplates: null, creatureTokens: null,
      retiredValues: { characters: { moved: 0, back: 2 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0, overLimitSheets: [] }, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null,
      ...change,
    },
  });

  it('is offered once an update has replaced a version, and not before', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow(), packageRow({ id: 'tidy-tables', name: 'Tidy Tables', previousVersion: '0.9.0' })]);
    renderTab();
    expect(within(await rowOf('Brine & Bellows')).queryByRole('button', { name: /^Restore version/ })).toBeNull();
    expect(within(await rowOf('Tidy Tables')).getByRole('button', { name: 'Restore version 0.9.0 of Tidy Tables' })).toHaveTextContent('Restore version 0.9.0');
  });

  it('shows what the restore would change, then restores and says what it did', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ previousVersion: '0.9.0' })]);
    adminService.previewGameSystemRestore.mockResolvedValue(restoreSummary());
    adminService.restoreGameSystem.mockResolvedValue({
      message: 'Game system restored', system: packageRow({ version: '0.9.0', previousVersion: '1.0.0' }), changes: null,
      characters: 3, characterTemplates: 2, creatures: null, tokenTemplates: null, creatureTokens: null,
      retiredValues: { characters: { moved: 0, back: 2 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0, overLimitSheets: [] },
    });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Restore version 0.9.0 of Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Restore Brine & Bellows' });
    expect(adminService.previewGameSystemRestore).toHaveBeenCalledWith(EXAMPLE_ID);
    const changes = await within(panel).findByRole('region', { name: 'What restoring changes' });
    expect(changes).toHaveTextContent('Installed: version 1.0.0. Restoring: version 0.9.0.');
    expect(changes).toHaveTextContent('Motto is added, as a one-line text.');
    expect(changes).toHaveTextContent('On 2 characters, values come back from Values no longer on the sheet.');
    expect(within(panel).getByText(/^Restoring puts back version 0\.9\.0,/)).toBeInTheDocument();
    expect(adminService.restoreGameSystem).not.toHaveBeenCalled();

    await userEvent.click(within(panel).getByRole('button', { name: 'Restore Brine & Bellows' }));
    expect(adminService.restoreGameSystem).toHaveBeenCalledWith(EXAMPLE_ID);
    const status = await within(panel).findByRole('status');
    expect(status).toHaveTextContent('Game system restored');
    expect(status).toHaveTextContent('Version 0.9.0 is installed now.');
    expect(status).toHaveTextContent('On 2 characters, values come back from Values no longer on the sheet.');
    await waitFor(() => expect(adminService.listGameSystems).toHaveBeenCalledTimes(2));
    // What restoring would do belongs to the preview: after it, the versions
    // have swapped and the sentence no longer holds.
    expect(within(panel).queryByText(/Restoring puts back/)).toBeNull();
  });

  it('lists what the restore gives back: a choice, a row, a column and a wider range', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ previousVersion: '0.9.0' })]);
    adminService.previewGameSystemRestore.mockResolvedValue(restoreSummary({
      changes: {
        added: [], removed: [], changed: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] },
        widened: [
          { id: 'calling', type: 'select', label: 'Calling', section: 'Identity', widenings: [{ kind: 'optionsAdded', options: [{ id: 'chandler', label: 'Chandler' }] }] },
          { id: 'grit', type: 'number', label: 'Grit', section: 'Makings', widenings: [{ kind: 'bounds', min: 1, max: 99, integer: true }] },
          { id: 'trades', type: 'table', label: 'Trades', section: null, widenings: [
            { kind: 'columnsAdded', columns: [{ id: 'practised', label: 'Practised' }] },
            { kind: 'rowsAdded', rows: [{ id: 'swim', label: 'Swim' }] },
          ] },
        ],
      },
    }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Restore version 0.9.0 of Brine & Bellows' }));
    const changes = await within(within(row).getByRole('region', { name: 'Restore Brine & Bellows' })).findByRole('region', { name: 'What restoring changes' });
    const back = 'values kept in Values no longer on the sheet that fit come back.';
    expect(changes).toHaveTextContent(`The choice Chandler is added to Calling; ${back}`);
    expect(changes).toHaveTextContent(`Grit now takes whole numbers from 1 to 99; ${back}`);
    expect(changes).toHaveTextContent(`The column Practised now holds values in Trades; ${back}`);
    expect(changes).toHaveTextContent(`The row Swim is added to Trades; ${back}`);
    expect(changes).not.toHaveTextContent('Nothing this sheet or its creatures store is added, taken away or changed.');
  });

  it('tells the administrator to download a backup before a restore, with a button to the Backups tab', async () => {
    const onOpenBackups = vi.fn();
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ previousVersion: '0.9.0' })]);
    adminService.previewGameSystemRestore.mockResolvedValue(restoreSummary());
    renderTab(onOpenBackups);
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Restore version 0.9.0 of Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Restore Brine & Bellows' });
    expect(await within(panel).findByText('Download a backup first: a restore changes what characters and creatures hold, and it cannot be undone except by restoring a backup.')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Open Backups' }));
    expect(onOpenBackups).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['gives creature parts back', { added: [{ id: 'habitat', type: 'text' as const, label: 'Habitat', section: null }], removed: [], changed: [] }],
    ['changes no creature part it reports, such as a bound widened back', { added: [], removed: [], changed: [] }],
  ])('says that what an update wrote into creatures\' notes stays there, on a restore that %s', async (_case, creatureParts) => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ previousVersion: '0.9.0' })]);
    adminService.previewGameSystemRestore.mockResolvedValue(restoreSummary({ changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: creatureParts } }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Restore version 0.9.0 of Brine & Bellows' }));
    const changes = await within(within(row).getByRole('region', { name: 'Restore Brine & Bellows' })).findByRole('region', { name: 'What restoring changes' });
    expect(changes).toHaveTextContent('Values an earlier update wrote into the notes of creatures, token templates and tokens stay in their notes: a restore never takes them back out, and the parts they came from start empty. A GM copies back the values they want.');
  });

  it('says nothing of creatures\' notes in the preview of an update', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ previousVersion: '0.9.0' })]);
    adminService.previewGameSystem.mockResolvedValue({
      ok: true,
      summary: summary({ installed: { version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true, changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [{ id: 'habitat', type: 'text', label: 'Habitat', section: null }], removed: [], changed: [] } }, characters: 0, characterTemplates: 0, creatures: null, tokenTemplates: null, creatureTokens: null, retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null } }),
    });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Update Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Update Brine & Bellows' });
    choose(panel, packageFile());
    await userEvent.click(within(panel).getByRole('button', { name: 'Preview: Brine & Bellows' }));
    expect(await within(panel).findByRole('region', { name: 'What this file changes' })).not.toHaveTextContent('stay in their notes');
  });

  it('shows the server\'s refusal of the preview or of the restore, as sent', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ previousVersion: '0.9.0' })]);
    const full: RetiredValueCounts = { characters: { moved: 3, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 2, overLimitSheets: [] };
    adminService.previewGameSystemRestore.mockResolvedValue(restoreSummary({ updateRefused: true, refusal: 'retiredFull', retiredValues: full }));
    const message = 'This update would move values from characters or character templates on this game system into their values no longer on the sheet, and some of them already keep as many there as a sheet can. Nothing was changed.';
    adminService.restoreGameSystem.mockRejectedValue(refusal(409, { error: 'Conflict', message, characters: 3, characterTemplates: 2, retiredValues: full }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Restore version 0.9.0 of Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Restore Brine & Bellows' });
    expect(await within(panel).findByText(/the server would refuse this restore/))
      .toHaveTextContent('the server would refuse this restore: 2 characters and character templates already keep as many values no longer on the sheet as a sheet can.');
    await userEvent.click(within(panel).getByRole('button', { name: 'Restore Brine & Bellows' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent(message);

    adminService.previewGameSystemRestore.mockRejectedValue(refusal(409, { error: 'Conflict', message: 'This game system has no earlier version to restore. Nothing was changed.' }));
    await userEvent.click(within(row).getByRole('button', { name: 'Close the restore of Brine & Bellows' }));
    await userEvent.click(within(row).getByRole('button', { name: 'Restore version 0.9.0 of Brine & Bellows' }));
    expect(await within(within(row).getByRole('region', { name: 'Restore Brine & Bellows' })).findByRole('alert'))
      .toHaveTextContent('This game system has no earlier version to restore. Nothing was changed.');
  });
});

describe('the Game Systems tab for a screen reader and a finger', () => {
  it('heads each system with a level 4 heading, under the list\'s level 3', async () => {
    renderTab();
    expect(await screen.findByRole('heading', { level: 3, name: 'Installed game systems' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 4, name: 'Brine & Bellows' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'Brine & Bellows' })).toBeNull();
  });

  it('announces a preview as it is read and when it is ready', async () => {
    let answer: (value: unknown) => void = () => undefined;
    adminService.previewGameSystem.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderTab();
    await rowOf('Brine & Bellows');
    const panel = importPanel();
    expect(within(panel).getByRole('status')).toBeEmptyDOMElement();
    // Empty, it takes no room and is still on the page: a hidden one is not listened at.
    expect(within(panel).getByRole('status')).toHaveClass('empty:no-room');
    expect(within(panel).getByRole('status')).not.toHaveClass('empty:hidden');
    choose(panel, packageFile());
    await userEvent.click(within(panel).getByRole('button', { name: 'Preview' }));
    expect(within(panel).getByRole('status')).toHaveTextContent('Reading the file.');
    answer({ ok: true, summary: summary() });
    await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent('The preview is ready.'));
  });

  it('announces a file that cannot be read', async () => {
    adminService.previewGameSystem.mockResolvedValue({ ok: false, issues: [{ path: 'name', message: 'A name is required.' }] });
    renderTab();
    await rowOf('Brine & Bellows');
    choose(importPanel(), packageFile());
    await userEvent.click(within(importPanel()).getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(within(importPanel()).getByRole('status')).toHaveTextContent('The file cannot be read as a game system package.'));
  });

  it('announces a restore\'s preview as it is read and when it is ready', async () => {
    adminService.listGameSystems.mockResolvedValue([...BUILT_INS, packageRow({ previousVersion: '0.9.0' })]);
    let answer: (value: unknown) => void = () => undefined;
    adminService.previewGameSystemRestore.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Restore version 0.9.0 of Brine & Bellows' }));
    const panel = within(row).getByRole('region', { name: 'Restore Brine & Bellows' });
    expect(within(panel).getByRole('status')).toHaveTextContent('Reading the earlier version');
    answer(summary({
      version: '0.9.0',
      installed: {
        version: '1.0.0', checksum: EXAMPLE_CHECKSUM, enabled: true,
        changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } },
        characters: 0, characterTemplates: 0, creatures: null, tokenTemplates: null, creatureTokens: null,
        retiredValues: NONE_MOVED, creatureValues: NO_CREATURES_MOVED, updateRefused: false, refusal: null,
      },
    }));
    await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent('The preview is ready.'));
  });

  it('makes the box that confirms a removal 44 px high on a touch screen', async () => {
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts({ characters: 3 }), inUse: true, unreadable: false });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    await userEvent.click(within(row).getByRole('button', { name: 'Remove Brine & Bellows' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' });
    expect(within(dialog).getByRole('textbox', { name: `Type ${EXAMPLE_ID} to confirm:` })).toHaveClass('pointer-coarse:min-h-11');
  });

  it('returns focus to Remove when the removal dialog is cancelled', async () => {
    adminService.gameSystemRemoval.mockResolvedValue({ counts: removalCounts({ characters: 3 }), inUse: true, unreadable: false });
    renderTab();
    const row = await rowOf('Brine & Bellows');
    const remove = within(row).getByRole('button', { name: 'Remove Brine & Bellows' });
    await userEvent.click(remove);
    const dialog = await screen.findByRole('dialog', { name: 'Remove Brine & Bellows' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(remove).toHaveFocus();
  });
});
