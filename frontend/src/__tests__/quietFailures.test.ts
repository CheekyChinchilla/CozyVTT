/**
 * Everything the pages and windows ask the server for says so when it fails.
 *
 * Upload in Documents asked for the user's campaigns as it opened and had no
 * answer to a failure: Campaign was missing from the choices, and nothing
 * said why. Every request is read here, whatever starts it, with what its
 * failure leads to: words on the page, or a place below with the reason why
 * nothing is said. A new one that says nothing fails.
 */

import { describe, it, expect } from 'vitest';
import { SOURCES } from '@/test/caughtErrors';
import { REQUESTS, queriesOf, requestsOf } from '@/test/quietFailures';

const FOLLOWS = 'keeps up with the table behind what is on screen, which stays as it is and is read again at the next change';
const FALLS_BACK = 'the page works as on a server that offers none, and the server decides again when it is used';
const LIMITS = "the server's own limits are read for their words; the ones built in stand in, and the server checks again";
const LOOKED_UP = 'only looked up: what asked goes on without it, and says what it did';

/** The requests whose failure says nothing, by file, function and method, and why. */
const QUIET: Record<string, string> = {
  'App.tsx: WelcomePage: checkSetupStatus': FALLS_BACK,
  'App.tsx: WelcomePage: getRegistrationStatus': FALLS_BACK,
  'App.tsx: WelcomePage: getSignInOptions': FALLS_BACK,
  'pages/SetupWizardPage.tsx: SetupWizardPage: checkSetupStatus': FALLS_BACK,
  'pages/auth/LoginPage.tsx: LoginPage: getRegistrationStatus': FALLS_BACK,
  'pages/auth/LoginPage.tsx: LoginPage: getSignInOptions': FALLS_BACK,
  'pages/auth/RegisterPage.tsx: RegisterPage: getRegistrationStatus': FALLS_BACK,
  'contexts/ThemeContext.tsx: loadAppearance: getAppearance': FALLS_BACK,
  'contexts/AuthContext.tsx: checkAuthentication: getCurrentUser': 'leads to the sign-in page, or asks again until there is an answer',
  'contexts/AuthContext.tsx: refreshUser: getCurrentUser': FOLLOWS,
  'contexts/AuthContext.tsx: logout: logout': 'the page is signed out all the same',
  'contexts/AuthContext.tsx: cancelMFA: logout': 'the waiting sign-in ends by itself',
  'contexts/CampaignContext.tsx: readCampaign: getCampaign': FOLLOWS,
  'contexts/CampaignContext.tsx: readMapAfterEdits: getMap': FOLLOWS,
  'contexts/CampaignContext.tsx: catchUpAfterReconnect: getMap': FOLLOWS,
  'contexts/CampaignContext.tsx: endPreparing: getMap': FOLLOWS,
  'contexts/CampaignContext.tsx: readList: getMaps': FOLLOWS,
  'components/campaign/CharacterRollPicker.tsx: handleHpUpdate: getCharacter': FOLLOWS,
  'components/character/CharacterSheetViewerModal.tsx: handleHpUpdate: getCharacter': FOLLOWS,
  'components/character/CharacterSheetViewerModal.tsx: handleSystemChanged: getCharacter': FOLLOWS,
  'components/campaign/CreatureLibrary.tsx: readAgain: listCreatureFavorites': FOLLOWS,
  'components/campaign/CreatureLibrary.tsx: handleToggleFavorite: getCreature': 'the star is on; the list of favorites is read whole at the next opening',
  'components/campaign/CampaignImportDialog.tsx: systemRefusal: checkCampaignImportSystem': LOOKED_UP,
  'components/campaign/CreateMapModal.tsx: handleDraw: deleteAsset': 'tidies up after a map not made, which is said',
  'components/campaign/NpcQuickEditor.tsx: handleSaveImageToCreature: getCreature': LOOKED_UP,
  'components/campaign/NpcQuickEditor.tsx: handleSaveImageToCreature: listCreatures': LOOKED_UP,
  'components/campaign/map/paint/mapPicture.ts: ask: getAsset': LOOKED_UP,
  'components/character-sheets/package/staleSaveKeys.ts: packageStaleSaveKeys: getGameSystemDefinition': LOOKED_UP,
  'utils/templatePicture.ts: pictureForTemplate: getAsset': LOOKED_UP,
  // openDeleteModal leaves the count empty, and the panel says it could not be made.
  'pages/AdminPage.tsx: openDeleteModal: listAssets': 'said in the panel that asks to confirm',
  // Handed whole to the pages, whose own lines read it.
  'hooks/queries/index.ts: useQuery': 'the list of game systems, whose failure useListedSystemsFailure tells beside each choice of one',
  'components/assets/AssetUploadModal.tsx: useServerConfigQuery': LIMITS,
  'components/campaign/TokenTemplateLibrary.tsx: useServerConfigQuery': LIMITS,
  'components/character-sheets/fantasy-d20/FantasyD20CharacterEditor.tsx: useServerConfigQuery': LIMITS,
  'components/character-sheets/fifth-edition/FifthEditionCharacterEditor.tsx: useServerConfigQuery': LIMITS,
  'components/character-sheets/flexible/FlexibleCharacterSheetEdit.tsx: useServerConfigQuery': LIMITS,
  'components/character-sheets/horror-d100/HorrorD100CharacterEditor.tsx: useServerConfigQuery': LIMITS,
  'components/character-sheets/package/PackageSheetEditor.tsx: useServerConfigQuery': LIMITS,
  'pages/ProfilePage.tsx: useServerConfigQuery': LIMITS,
  'pages/auth/ForgotPasswordPage.tsx: useServerConfigQuery': LIMITS,
};

const ALL = Object.entries(SOURCES)
  .filter(([path]) => !path.startsWith('/src/services/'))
  .flatMap(([path, src]) => [...requestsOf(path, src), ...queriesOf(path, src)]);

describe('a request that fails', () => {
  it('says so on the page, or is listed with why it need not', () => {
    expect(REQUESTS.size).toBeGreaterThan(150);
    expect(ALL.length).toBeGreaterThan(250);
    expect([...new Set(ALL.filter(({ told }) => !told).map(({ name }) => name))].sort()).toEqual(Object.keys(QUIET).sort());
  });

  // The list of installed game systems is asked for once, above every page.
  it('is told beside every choice of a game system', () => {
    const offering = Object.entries(SOURCES).filter(([path, src]) => path.endsWith('.tsx') && /\bofferedSystems\(\)/.test(src));
    expect(offering.length).toBeGreaterThan(3);
    expect(offering.filter(([, src]) => !src.includes('<GameSystemsNotLoaded')).map(([path]) => path)).toEqual([]);
  });

  const page = (body: string) => requestsOf('/src/a.tsx', `export default function Page() { ${body} return null; }`);
  it.each([
    ['an effect with no answer to a failure', 'useEffect(() => { api.listCampaigns().then(setAll); }, []);'],
    ['one that drops it', 'useEffect(() => { api.listCampaigns().then(setAll).catch(() => {}); }, []);'],
    ['one that only logs it', 'const load = async () => { try { setAll(await api.listCampaigns()); } catch (err) { console.error("x", errorSummary(err)); } }; useEffect(() => { void load(); }, []);'],
    ['a function an effect calls', 'const load = async () => { setAll(await api.listCampaigns()); }; useEffect(() => { void load(); }, []);'],
    ['one thrown on to such a call', 'const load = useCallback(async () => { try { setAll(await api.listCampaigns()); } catch (err) { throw err; } }, []); useEffect(() => { load().catch(() => undefined); }, []);'],
  ])('is found to say nothing in %s', (_name, body) => {
    expect(page(body)).toEqual([{ name: expect.stringContaining('listCampaigns'), told: false }]);
  });

  it.each([
    ['a state', 'useEffect(() => { api.listCampaigns().then(setAll).catch(() => setCampaignsFailed(true)); }, []);'],
    ['a message', 'const go = async () => { try { await api.listCampaigns(); } catch (err) { showToast("No", "error"); } }; return <b onClick={go} />;'],
    ['the function that called it', 'const load = async () => { await api.listCampaigns(); }; useEffect(() => { load().catch((err) => setError("No")); }, []);'],
  ])('is told by %s', (_name, body) => {
    expect(page(body)).toEqual([{ name: expect.stringContaining('listCampaigns'), told: true }]);
  });
});
