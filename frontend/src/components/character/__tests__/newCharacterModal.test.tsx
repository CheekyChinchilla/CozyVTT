/**
 * Create New Character.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as renderInDom, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import NewCharacterModal from '../NewCharacterModal';
import { SHEET_NAME_MAX } from '@/constants/sheetLimits';
import { GameSystem } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { Campaign } from '@/types';

const listCampaigns = vi.fn();
const getStarterSheet = vi.fn();
const createCharacter = vi.fn();
const createCharacterTemplate = vi.fn();
const getGameSystemDefinition = vi.fn();
const listGameSystems = vi.fn();

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-1', platformRole: 'USER' }, authenticated: true }) }));
vi.mock('@/services/api', () => {
  const api = {
    listCampaigns: () => listCampaigns(),
    listGameSystems: () => listGameSystems(),
    getGameSystemDefinition: (id: string) => getGameSystemDefinition(id),
    getStarterSheet: (system: string, template: string) => getStarterSheet(system, template),
    createCharacter: (body: unknown) => createCharacter(body),
    createCharacterTemplate: (body: unknown) => createCharacterTemplate(body),
  };
  return { default: api, api };
});

beforeEach(() => {
  listCampaigns.mockReset().mockResolvedValue({ campaigns: [] });
  getStarterSheet.mockReset().mockResolvedValue({ name: 'Blank', description: '', gameSystem: null, data: { sections: [] } });
  createCharacter.mockReset().mockImplementation((body: { name: string; gameSystem?: string }) =>
    Promise.resolve({ message: 'ok', character: { id: 'char-1', userId: 'user-1', campaignId: null, gameSystem: body.gameSystem ?? null, name: body.name, data: { sections: [] } } })
  );
  createCharacterTemplate.mockReset().mockResolvedValue({ id: 'tpl-1' });
  getGameSystemDefinition.mockReset().mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
  listGameSystems.mockReset().mockResolvedValue([]);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

let client: QueryClient;
const render = (node: React.ReactNode) => renderInDom(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
const show = () => render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} />);
const typeName = (name: string) => fireEvent.change(screen.getByLabelText(/Character Name/), { target: { value: name } });

describe('the character name', () => {
  it('takes as many characters as the server does', async () => {
    show();
    const name = 'A'.repeat(SHEET_NAME_MAX);
    typeName(name);
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));
    await waitFor(() => expect(createCharacter).toHaveBeenCalledWith(expect.objectContaining({ name })));
  });

  it('stops at that many', () => {
    show();
    expect(screen.getByLabelText(/Character Name/)).toHaveAttribute('maxLength', String(SHEET_NAME_MAX));
  });
});

describe('the game system', () => {
  it('goes back to Flexible when a campaign without one is chosen after one with one', async () => {
    listCampaigns.mockResolvedValue({
      campaigns: [
        { id: 'camp-lantern', name: 'Lantern Road', gameSystem: 'FIFTH_EDITION' },
        { id: 'camp-flex', name: 'Freeform', gameSystem: null },
      ],
    });
    show();
    const campaignBox = screen.getByLabelText(/^Campaign/);
    await screen.findByRole('option', { name: /Freeform/ });
    const systemBox = screen.getByLabelText(/^Game System/);

    fireEvent.change(campaignBox, { target: { value: 'camp-lantern' } });
    await waitFor(() => expect(systemBox).toHaveValue('FIFTH_EDITION'));
    fireEvent.click(screen.getByRole('radio', { name: /Level 1 Fighter/ }));

    fireEvent.change(campaignBox, { target: { value: 'camp-flex' } });
    await waitFor(() => expect(systemBox).toHaveValue(''));

    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));
    await waitFor(() => expect(createCharacter).toHaveBeenCalled());
    expect(getStarterSheet).toHaveBeenCalledWith('null', 'blank');
    expect(createCharacter.mock.calls[0][0]).toMatchObject({ campaignId: 'camp-flex', gameSystem: undefined });
  });

  // A Flexible campaign takes only Flexible characters, so the system is
  // held there as a campaign's own system is.
  it('cannot be changed once a Flexible campaign is chosen', async () => {
    listCampaigns.mockResolvedValue({ campaigns: [{ id: 'camp-flex', name: 'Freeform', gameSystem: null }] });
    show();
    await screen.findByRole('option', { name: /Freeform/ });
    fireEvent.change(screen.getByLabelText(/^Campaign/), { target: { value: 'camp-flex' } });
    await waitFor(() => expect(screen.getByLabelText(/^Game System/)).toBeDisabled());
  });
});

// A campaign stored with a system this build does not have, such as the
// value of one CozyVTT no longer supports, is played as one with none.
describe('a campaign of a system this build does not have', () => {
  it('chooses Flexible, held, and creates a Flexible character in it', async () => {
    listCampaigns.mockResolvedValue({ campaigns: [{ id: 'camp-old', name: 'Old Campaign', gameSystem: 'SOMETHING_ELSE' }] });
    show();
    await screen.findByRole('option', { name: /Old Campaign/ });
    fireEvent.change(screen.getByLabelText(/^Campaign/), { target: { value: 'camp-old' } });
    await waitFor(() => expect(screen.getByLabelText(/^Game System/)).toBeDisabled());

    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));
    await waitFor(() => expect(createCharacter).toHaveBeenCalled());
    expect(getStarterSheet).toHaveBeenCalledWith('null', 'blank');
    expect(createCharacter.mock.calls[0][0]).toMatchObject({ campaignId: 'camp-old', gameSystem: undefined });
  });
});

// A campaign on an installed package gives its package, as the server would
// on its own: the character starts from the package's starting sheet.
describe('a campaign on an installed package', () => {
  afterEach(() => clearInstalledSystems());

  const choosePackageCampaign = async () => {
    listCampaigns.mockResolvedValue({ campaigns: [{ id: 'camp-harbour', name: 'Harbour Table', gameSystem: EXAMPLE_ID }] });
    show();
    await screen.findByRole('option', { name: /Harbour Table \(Brine & Bellows\)/ });
    fireEvent.change(screen.getByLabelText(/^Campaign/), { target: { value: 'camp-harbour' } });
    await waitFor(() => expect(screen.getByLabelText(/^Game System/)).toBeDisabled());
  };

  it('chooses the package, held and named, and creates the character on it from its blank sheet', async () => {
    holdListedSystems([exampleRow()]);
    await choosePackageCampaign();
    expect(screen.getByLabelText(/^Game System/)).toHaveDisplayValue('Brine & Bellows');
    expect(screen.getByRole('radio', { name: /Blank sheet/ })).toBeChecked();

    typeName('Wren Tallow');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));
    await waitFor(() => expect(createCharacter).toHaveBeenCalled());
    expect(getStarterSheet).toHaveBeenCalledWith(EXAMPLE_ID, 'blank');
    expect(createCharacter.mock.calls[0][0]).toMatchObject({ campaignId: 'camp-harbour', gameSystem: EXAMPLE_ID });
  });

  it('says it is loading the starting sheets in a place that is on the page already', async () => {
    holdListedSystems([exampleRow()]);
    getGameSystemDefinition.mockReturnValue(new Promise(() => {}));
    listCampaigns.mockResolvedValue({ campaigns: [{ id: 'camp-harbour', name: 'Harbour Table', gameSystem: EXAMPLE_ID }] });
    show();
    await screen.findByRole('option', { name: /Harbour Table \(Brine & Bellows\)/ });
    // On the page before it says anything, which a screen reader needs to read it.
    const places = screen.getAllByRole('status');
    fireEvent.change(screen.getByLabelText(/^Campaign/), { target: { value: 'camp-harbour' } });
    await waitFor(() => expect(places.filter((at) => at.textContent === 'Loading starting sheets...')).toHaveLength(1));
  });

  it('offers the package\'s presets once its definition is held', async () => {
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    await choosePackageCampaign();
    expect(screen.getByRole('radio', { name: /Harbour pilot/ })).toBeTruthy();
  });

  it('fetches the package\'s definition, offers its presets by label and creates with the chosen one', async () => {
    holdListedSystems([exampleRow()]);
    await choosePackageCampaign();
    fireEvent.click(await screen.findByRole('radio', { name: /Harbour pilot/ }));
    expect(getGameSystemDefinition).toHaveBeenCalledWith(EXAMPLE_ID);
    expect(screen.getByText('Quick hands and a steady eye for weather.')).toBeInTheDocument();

    typeName('Wren Tallow');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));
    await waitFor(() => expect(createCharacter).toHaveBeenCalled());
    expect(getStarterSheet).toHaveBeenCalledWith(EXAMPLE_ID, 'pilot');
    expect(createCharacter.mock.calls[0][0]).toMatchObject({ campaignId: 'camp-harbour', gameSystem: EXAMPLE_ID });
  });

  it('holds the system to the campaign it is opened from, and offers its presets', async () => {
    holdListedSystems([exampleRow()]);
    const harbour = { id: 'camp-harbour', name: 'Harbour Table', gameSystem: EXAMPLE_ID } as unknown as Campaign;
    render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} campaign={harbour} preselectedGameSystem={EXAMPLE_ID} />);
    expect(await screen.findByRole('radio', { name: /Harbour pilot/ })).toBeTruthy();
    expect(screen.getByLabelText(/^Game System/)).toBeDisabled();
    expect(screen.getByLabelText(/^Game System/)).toHaveDisplayValue('Brine & Bellows');
  });
});

// Outside a campaign, the system choice offers each enabled package after
// the built-in systems; a disabled one is never offered there.
describe('the game system choice outside a campaign', () => {
  afterEach(() => clearInstalledSystems());

  it('offers an enabled package and its presets, and no disabled one', async () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    holdDefinition('tide-and-tallow', 'b'.repeat(64), { ...examplePackage(), id: 'tide-and-tallow', name: 'Tide and Tallow' });
    show();
    const systemBox = screen.getByLabelText(/^Game System/);
    const options = [...systemBox.querySelectorAll('option')].map((option) => [option.value, option.textContent]);
    expect(options.slice(1)).toEqual([
      ['FIFTH_EDITION', '5E (SRD 5.1)'],
      ['FANTASY_D20', 'Fantasy d20 (ORC)'],
      ['HORROR_D100', 'Horror d100'],
      [EXAMPLE_ID, 'Brine & Bellows'],
    ]);

    fireEvent.change(systemBox, { target: { value: EXAMPLE_ID } });
    fireEvent.click(await screen.findByRole('radio', { name: /Harbour pilot/ }));
    typeName('Wren Tallow');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));
    await waitFor(() => expect(createCharacter).toHaveBeenCalled());
    expect(getStarterSheet).toHaveBeenCalledWith(EXAMPLE_ID, 'pilot');
    expect(createCharacter.mock.calls[0][0]).toMatchObject({ gameSystem: EXAMPLE_ID });
    expect(createCharacter.mock.calls[0][0].campaignId).toBeUndefined();
  });
});

// An administrator disabled the package while the window was open: the
// server refuses it as a system it does not support, the list is fetched
// again, and the choice goes where the list no longer offers it.
describe('a package disabled while New Character is open', () => {
  afterEach(() => clearInstalledSystems());
  const REFUSED = { response: { status: 400, data: { error: 'Validation Error', message: 'CozyVTT does not support that game system.' } } };

  it('shows the server\'s message, fetches the list again and drops the package once it is no longer offered', async () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    listGameSystems.mockResolvedValue(BUILT_IN_ROWS);
    getStarterSheet.mockRejectedValue(REFUSED);
    show();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const systemBox = screen.getByLabelText(/^Game System/);
    fireEvent.change(systemBox, { target: { value: EXAMPLE_ID } });
    fireEvent.click(await screen.findByRole('radio', { name: /Harbour pilot/ }));
    typeName('Wren Tallow');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));

    expect(await screen.findByText('CozyVTT does not support that game system.')).toBeInTheDocument();
    await waitFor(() => expect(systemBox).toHaveValue(''));
    expect(listGameSystems).toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition', EXAMPLE_ID] });
    expect([...systemBox.querySelectorAll('option')].map((option) => option.value)).not.toContain(EXAMPLE_ID);
    expect(createCharacter).not.toHaveBeenCalled();
  });

  it('keeps a campaign\'s package chosen, since the campaign holds it', async () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    listGameSystems.mockResolvedValue(BUILT_IN_ROWS);
    createCharacter.mockRejectedValue(REFUSED);
    listCampaigns.mockResolvedValue({ campaigns: [{ id: 'camp-harbour', name: 'Harbour Table', gameSystem: EXAMPLE_ID }] });
    show();
    await screen.findByRole('option', { name: /Harbour Table/ });
    fireEvent.change(screen.getByLabelText(/^Campaign/), { target: { value: 'camp-harbour' } });
    await screen.findByRole('radio', { name: /Harbour pilot/ });
    typeName('Wren Tallow');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));

    expect(await screen.findByText('CozyVTT does not support that game system.')).toBeInTheDocument();
    await waitFor(() => expect(listGameSystems).toHaveBeenCalled());
    expect(screen.getByLabelText(/^Game System/)).toHaveValue(EXAMPLE_ID);
  });
});

// A campaign on a package an administrator disabled: the list leaves the
// package out, and the server still takes a character made in that
// campaign on it, with the package's definition sent to its members.
describe('a campaign on a disabled package', () => {
  afterEach(() => clearInstalledSystems());

  const chooseDisabledCampaign = async () => {
    holdListedSystems(BUILT_IN_ROWS);
    listCampaigns.mockResolvedValue({ campaigns: [{ id: 'camp-harbour', name: 'Harbour Table', gameSystem: EXAMPLE_ID }] });
    show();
    await screen.findByRole('option', { name: /Harbour Table/ });
    fireEvent.change(screen.getByLabelText(/^Campaign/), { target: { value: 'camp-harbour' } });
  };

  it('uses the campaign\'s package and offers its starting sheets', async () => {
    await chooseDisabledCampaign();
    fireEvent.click(await screen.findByRole('radio', { name: /Harbour pilot/ }));
    const systemBox = screen.getByLabelText(/^Game System/);
    expect(systemBox).toBeDisabled();
    expect(systemBox).toHaveDisplayValue('Brine & Bellows');
    expect(screen.queryByText('Flexible (No System)', { selector: 'option:checked' })).toBeNull();

    typeName('Wren Tallow');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));
    await waitFor(() => expect(createCharacter).toHaveBeenCalled());
    expect(getStarterSheet).toHaveBeenCalledWith(EXAMPLE_ID, 'pilot');
    expect(createCharacter.mock.calls[0][0]).toMatchObject({ campaignId: 'camp-harbour', gameSystem: EXAMPLE_ID });
  });

  it('says so, and offers no character, when the package\'s definition cannot be had', async () => {
    getGameSystemDefinition.mockRejectedValue({ response: { status: 404, data: { error: 'Not Found', message: 'Game system not found' } } });
    await chooseDisabledCampaign();
    expect(await screen.findByText(/game system of this campaign could not be loaded/)).toBeInTheDocument();
    typeName('Wren Tallow');
    expect(screen.getByRole('button', { name: /Create Character/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Create & Publish as Template/ })).toBeDisabled();
    expect(screen.queryAllByRole('radio')).toEqual([]);
  });
});

// The ready-made Horror d100 character is a detective, a profession of the
// open d100 rules; the server still serves it as `privateinvestigator`.
describe('the Horror d100 starting sheets', () => {
  it('offer the private detective example, asked for by its old name', async () => {
    render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} preselectedGameSystem={GameSystem.HORROR_D100} />);
    expect(screen.queryByText(/Investigator/)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /Private Detective \(Example\)/ }));
    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));
    await waitFor(() => expect(getStarterSheet).toHaveBeenCalledWith(GameSystem.HORROR_D100, 'privateinvestigator'));
  });
});

// Each system's first starting sheet is its blank one, chosen as the dialog
// opens, and Create asks the server for it by the name blank.
describe('the Blank Character Sheet', () => {
  it.each([
    ['5E', GameSystem.FIFTH_EDITION],
    ['Fantasy d20', GameSystem.FANTASY_D20],
    ['Horror d100', GameSystem.HORROR_D100],
  ])('is offered first and chosen for %s, and Create makes the character from it', async (_name, system) => {
    getStarterSheet.mockResolvedValue({ name: 'Blank', description: '', gameSystem: system, data: { from: 'the blank sheet' } });
    render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} preselectedGameSystem={system} />);
    const [first, example] = screen.getAllByRole('radio');
    expect(first).toHaveAccessibleName(/^Blank Character Sheet/);
    expect(first).toBeChecked();

    // Chosen again after the example, it is the one used.
    fireEvent.click(example);
    fireEvent.click(screen.getByRole('radio', { name: /Blank Character Sheet/ }));
    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));

    await waitFor(() => expect(createCharacter).toHaveBeenCalled());
    expect(getStarterSheet).toHaveBeenCalledTimes(1);
    expect(getStarterSheet).toHaveBeenCalledWith(system, 'blank');
    expect(createCharacter.mock.calls[0][0]).toMatchObject({ name: 'Aldra', gameSystem: system, data: { from: 'the blank sheet' } });
  });
});

describe('the note under the form', () => {
  it('says what happens after Create, which opens no editor', () => {
    show();
    expect(screen.queryByText(/redirected/)).toBeNull();
    expect(screen.getByText(/appears in your list/)).toHaveTextContent(/Choose Edit Character from its card's menu/);
  });
});

describe('Create & Publish as Template', () => {
  it('publishes nothing on a later Create Character after a failed create', async () => {
    createCharacter.mockRejectedValueOnce({ response: { status: 500, data: { message: 'Database unavailable' } } });
    show();
    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create & Publish as Template/ }));
    expect(await screen.findByText('Database unavailable')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));
    await waitFor(() => expect(createCharacter).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('Database unavailable')).toBeNull());
    expect(createCharacterTemplate).not.toHaveBeenCalled();
  });

  it('publishes the sheet as the character was stored', async () => {
    const stored = { sections: [{ id: 'sec-1', title: 'Notes', type: 'text', content: '' }], characterName: 'Aldra' };
    createCharacter.mockImplementationOnce((body: { name: string }) =>
      Promise.resolve({ message: 'ok', character: { id: 'char-1', userId: 'user-1', campaignId: null, gameSystem: null, name: body.name, data: stored } })
    );
    show();
    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create & Publish as Template/ }));

    await waitFor(() => expect(createCharacterTemplate).toHaveBeenCalled());
    expect(createCharacterTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Aldra', gameSystem: null, data: stored }));
  });

  // The failure was set as the dialog's error and the dialog then closed, so
  // nobody saw it until the dialog was next opened, where it greeted a new
  // character. The page now hears of it with the character, and says so.
  it('tells the page the template failed, and leaves no error for the next opening', async () => {
    createCharacterTemplate.mockRejectedValueOnce({ response: { status: 409, data: { message: 'A template with this name already exists' } } });
    const onSuccess = vi.fn();
    render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={onSuccess} />);
    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create & Publish as Template/ }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'char-1', name: 'Aldra' }),
      { templateFailed: true, reason: 'A template with this name already exists' },
    );
    expect(screen.queryByText(/publishing it as a template failed/)).toBeNull();
    expect(screen.queryByText('A template with this name already exists')).toBeNull();
  });

  it('tells the page nothing failed when the template is published', async () => {
    const onSuccess = vi.fn();
    render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={onSuccess} />);
    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create & Publish as Template/ }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess.mock.calls[0][1]).toBeUndefined();
  });
});

// An administrator updated the package while the character was being made:
// nothing was saved, the server says so, and the systems are fetched again.
describe('a game system updated while the character was being made', () => {
  const MESSAGE = 'This game system was updated while your change was being saved. Nothing was saved. Try again.';
  const CHANGED = { response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: MESSAGE } } };

  it('shows the server\'s message as sent and fetches the systems again', async () => {
    createCharacter.mockRejectedValueOnce(CHANGED);
    show();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const fetchQuery = vi.spyOn(client, 'fetchQuery');
    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));

    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
    expect(fetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['gameSystems'] }));
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('fetches the systems again when the template published with the character meets it', async () => {
    createCharacterTemplate.mockRejectedValueOnce(CHANGED);
    const onSuccess = vi.fn();
    render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={onSuccess} />);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const fetchQuery = vi.spyOn(client, 'fetchQuery');
    typeName('Aldra');
    fireEvent.click(screen.getByRole('button', { name: /Create & Publish as Template/ }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'char-1' }), { templateFailed: true, reason: MESSAGE }));
    expect(fetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['gameSystems'] }));
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('a character the server refuses', () => {
  it('has the reason read out', async () => {
    createCharacter.mockRejectedValue({ response: { status: 400, data: { message: 'That name is taken' } } });
    show();
    typeName('Wren Tallow');
    fireEvent.click(screen.getByRole('button', { name: /Create Character/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That name is taken');
  });
});

describe('when the campaigns cannot be loaded', () => {
  it('says why none is offered, and offers them once asked again', async () => {
    listCampaigns.mockRejectedValueOnce(new Error('no answer'));
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Your campaigns could not be loaded');
    listCampaigns.mockResolvedValue({ campaigns: [{ id: 'c1', name: 'Lantern Road', gameSystem: null }] });
    fireEvent.click(screen.getByRole('button', { name: /^Try again/ }));
    expect(await screen.findByRole('option', { name: 'Lantern Road' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
