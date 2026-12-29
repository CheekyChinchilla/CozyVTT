/**
 * A reason given for what cannot be done at the table is the one that holds.
 *
 * Several things can stand in the way of the same act, so those that share
 * one are ordered and worded in one place (utils/whyNot.ts), and no part of
 * the table writes such a reason itself. What is left is a reason with a
 * single cause, which cannot be the wrong one. Each is listed here with its
 * cause; a new one fails until it is asked of utils/whyNot.ts or listed.
 */

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SOURCES = Object.entries(import.meta.glob<string>([
  '/src/components/campaign/**/*.{ts,tsx}', '/src/hooks/**/*.{ts,tsx}', '/src/contexts/**/*.{ts,tsx}',
  '/src/services/socket.ts', '/src/utils/{whyNot,offTable,drawingRules}.ts', '!/src/**/__tests__/**',
], { query: '?raw', import: 'default', eager: true }))
  .filter(([file]) => !/\.test\.tsx?$/.test(file))
  .map(([file, text]) => ts.createSourceFile(file.replace('/src/', '').replace('components/campaign/', ''), text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));

const SAYS_NOT = /\b(?:cannot|can(?:'|’|&apos;)t|may not|not yours|(?:is|are) off\b|turned off|not connected|(?:is|was) paused|is disabled|signed out|connection to the table|only the gm|spectators? (?:watch|can)|have no token|place your|place at least|no longer|already active)/i;
/** Said of an act that is done, or of what follows it. */
const NOT_A_REASON = /cannot be undone|until you sign in again|disabled:|:not\(/i;

/** The reasons that share an act, in their one place. */
const ORDERED = ['utils/whyNot.ts', 'utils/offTable.ts', 'utils/drawingRules.ts'];

/** Every other one, by the start of its words, with its one cause. */
const OF_ONE_CAUSE: Record<string, string> = {
  'CampaignDeletionFiles.tsx: They are removed from the server': 'what a deletion does',
  'CampaignSettingsModal.tsx: Campaign name cannot be empty': 'the name is empty',
  'CampaignSettingsModal.tsx: Players can draw on the map': 'what a setting does',
  "CharacterRollPicker.tsx: This game system could not be loaded": 'the system was not loaded',
  "CharacterRollPicker.tsx: This game system isn't available here": 'the system is not on this server',
  'ChatPanel.tsx: (no longer in the campaign)': 'the person has left',
  'ChatPanel.tsx: ${goesTo.name} is no longer in the campaign.': 'the person has left',
  'ConfigureVibeModal.tsx: Cannot remove the only period': 'it is the only one',
  'GmFogControls.tsx: Fog is off.': 'how the map is set',
  'GmLightControls.tsx: Dynamic lighting is off.': 'how the map is set',
  'GmLightControls.tsx: No lights placed and Global Illumination is off': 'how the map is set',
  'GmWallControls.tsx: Place at least three corners first': 'fewer than three corners are placed',
  'InvitePlayerModal.tsx: No one by that name can be invited.': 'the server found nobody to invite, and does not say which cause it was',
  'LeaveCampaign.tsx: You own this campaign, so you cannot leave it.': 'they own it',
  'MapCanvas.tsx: You have no token on this map to see through.': 'a player controls no token on the plane shown',
  'MapCanvas.tsx: You have no token in the spirit realm to see through.': 'a player controls no token on the plane shown',
  'MapCanvas.tsx: Preview Player View is off': 'the GM prepares another map',
  'MapCanvas.tsx: \u26a0\ufe0f Cannot emit token.move.': 'for the console: the page has no connection of its own at all',
  'MapManager.tsx: Already active': 'the map is the active one',
  'MapManager.tsx: Cannot delete the active map': 'the map is the active one',
  'NpcQuickEditor.tsx: (no longer a player)': 'the person given the token is not a player now',
  'NpcQuickEditor.tsx: no longer a player here': 'the person given the token is not a player now',
  'PaintControls.tsx: Save the picture as it is now on this device': 'what the button does',
  'PaintStrip.tsx: Save the picture as it is now on this device': 'what the button does',
  'PaintQuestions.tsx: You are no longer the GM': 'they left the seat',
  'PaintQuestions.tsx: ${leftover.mapName} is no longer on your screen': 'the map was changed',
  "PreparingBanner.tsx: You are no longer the GM": 'they left the seat',
  "SessionControls.tsx: Players can't move tokens.": 'what a pause does',
  'SpiritLayerControls.tsx: The spirit realm image overlay is set per map': 'where a setting is',
  'TokenManager.tsx: No longer a player in this campaign': 'the person given the token is not a player now',
  'VibeTracker.tsx: The vibe tracker is off for this campaign.': 'the campaign has no periods',
  'map/paint/paintDrafts.ts: This browser cannot keep a draft': 'the browser keeps nothing',
  'map/paint/paintDrafts.ts: Drafts cannot be kept': 'the browser keeps nothing',
  'map/paint/usePaintSurface.ts: ${mapFull ?': 'the map holds as many walls as it can, asked where it is said',
  'mapFormWords.ts: The picture did not load': 'the picture did not load',
  'mapFormWords.ts: ${what} ${CANNOT_UNDO}': 'what follows a save',
  'mapFormWords.ts: ${fogReset(moves)} ${CANNOT_UNDO}': 'what follows a save',
  "mapFormWords.ts: Saving moves this map's walls": 'what follows a save',
  "npc-stat-blocks/StatBlockNotHeld.tsx: This creature's stat block can't be edited here": 'the system is not on this server, or describes no creatures',
  'sessionStatus.tsx: Session is paused.': 'what a pause does',
  'services/socket.ts: Not connected': 'chat, whose message keeps its words and says why it was not sent',
};

/** Every such sentence of the table, as `<file>: <words>`. */
function reasons(): string[] {
  const found = new Set<string>();
  for (const source of SOURCES) {
    const visit = (node: ts.Node): void => {
      const text = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node) ? node.text
        : ts.isTemplateExpression(node) ? node.getText().slice(1, -1) : null;
      const words = text?.replace(/\s+/g, ' ').trim() ?? '';
      if (/\s/.test(words) && SAYS_NOT.test(words) && !NOT_A_REASON.test(words)) found.add(`${source.fileName}: ${words}`);
      if (!ts.isTemplateExpression(node)) ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...found];
}

describe('a reason given at the table', () => {
  const all = reasons();
  const isOrdered = (reason: string) => ORDERED.some((file) => reason.startsWith(`${file}: `));

  it('is asked of the one place that orders them, or has a single cause and is listed', () => {
    expect(all.filter((reason) => !isOrdered(reason) && !Object.keys(OF_ONE_CAUSE).some((start) => reason.startsWith(start)))).toEqual([]);
    expect(Object.keys(OF_ONE_CAUSE).filter((start) => !all.some((reason) => reason.startsWith(start)))).toEqual([]);
  });

  it('is ordered where it shares its act with another', () => {
    expect(all.filter(isOrdered).map((reason) => reason.split(': ')[0]).sort()).toEqual(expect.arrayContaining(ORDERED));
    const askers = SOURCES.filter(({ text }) => /from '@\/utils\/whyNot'/.test(text)).map(({ fileName }) => fileName);
    expect(askers.sort()).toEqual(['DiceRoller.tsx', 'MapCanvas.tsx']);
  });
});
