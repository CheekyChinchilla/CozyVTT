/**
 * Initiative State Manager
 * In-memory store for per-campaign combat state.
 *
 * Why in-memory instead of DB?
 * Initiative order is ephemeral combat data that resets between combats.
 * A combatant's number is also stored on its token (token.initiative in the
 * Map.tokens JSON) while it is in the order, and cleared when it is removed
 * or the fight ends.
 * The round counter and active combatant are transient and intentionally lost
 * on server restart — the GM can simply start a new combat.
 */

import { databaseNow } from '../services/restoreState';
import { databaseCameTo } from '../utils/keptMeanwhile';

export interface CombatantEntry {
  tokenId: string;
  /** The map the token is on, so a send can look the token up as it is now. */
  mapId: string;
  name: string;
  imageUrl: string;
  initiative: number | null;
  hp: { current: number; max: number; temp: number } | null;
  type: 'player' | 'npc' | 'object';
  disposition: 'friendly' | 'neutral' | 'hostile' | null;
  /** The token's character, for the tracker to open its sheet; null for a creature. */
  characterId: string | null;
}

export interface CombatState {
  active: boolean;
  round: number;
  /** tokenId of the currently-acting combatant, null if combat not started */
  currentTokenId: string | null;
  /** Ordered list of combatants (descending by initiative) */
  combatants: CombatantEntry[];
}

const campaignStates = new Map<string, CombatState>();

/** Whether a restore has replaced the database that the event or the request this is asked in came to: the fights there are no more its to change. */
const isOfADatabaseReplaced = (): boolean => databaseCameTo() !== databaseNow();

/**
 * How many times each campaign's state has been replaced. A send reads the
 * state, then the combatants' tokens and each player's plane, before it
 * emits; a change that lands meanwhile starts its own send with the newer
 * state, and the older send checks this before emitting so it never arrives
 * after the newer one. Ending the fight is the case that bit: its send has
 * nothing to look up and finished first, and the earlier send then showed
 * every client a fight that had ended.
 */
const versions = new Map<string, number>();

function bump(campaignId: string): void {
  versions.set(campaignId, (versions.get(campaignId) ?? 0) + 1);
}

export function getVersion(campaignId: string): number {
  return versions.get(campaignId) ?? 0;
}

/**
 * Sends of the whole order to a campaign, numbered as they start. The
 * version above changes only with the order itself, but a send also carries
 * each combatant's token as it is now, and a token change (hit points, a
 * hidden creature) starts a send without changing the order. A send that a
 * later whole-campaign send has started behind is dropped, since the later
 * one reads newer tokens and reaches everyone.
 */
const sends = new Map<string, number>();

/** Number a send of the whole order to the campaign as it starts. */
export function startSend(campaignId: string): number {
  const next = (sends.get(campaignId) ?? 0) + 1;
  sends.set(campaignId, next);
  return next;
}

/** The number of the most recent whole-campaign send to have started. */
export function latestSend(campaignId: string): number {
  return sends.get(campaignId) ?? 0;
}

function defaultState(): CombatState {
  return {
    active: false,
    round: 0,
    currentTokenId: null,
    combatants: [],
  };
}

export function getState(campaignId: string): CombatState {
  return campaignStates.get(campaignId) ?? defaultState();
}

export function setState(campaignId: string, state: CombatState): void {
  if (isOfADatabaseReplaced()) return;
  campaignStates.set(campaignId, state);
  bump(campaignId);
  noteTurn(campaignId, state);
  // A combatant that has left the order may be rolled for again when it
  // comes back.
  const rolled = playerRolls.get(campaignId);
  if (rolled) {
    for (const tokenId of rolled) {
      if (!state.combatants.some((c) => c.tokenId === tokenId)) rolled.delete(tokenId);
    }
  }
}

/** Forget every campaign's combat state, after a restore replaces the database under it. */
export function clearAllState(): void {
  for (const campaignId of campaignStates.keys()) bump(campaignId);
  campaignStates.clear();
  playerRolls.clear();
  fightRounds.clear();
}

export function clearState(campaignId: string): void {
  campaignStates.delete(campaignId);
  playerRolls.delete(campaignId);
  fightRounds.delete(campaignId);
  bump(campaignId);
}

/**
 * The combatants a player has rolled initiative for, by campaign. A player
 * rolls once each time their token joins the order: rolling again until a
 * good number came up was open to anyone. The GM can still change the
 * number. Kept apart from the state, which is sent to clients as it is; a
 * combatant leaving the order, or the fight ending, forgets its roll.
 */
const playerRolls = new Map<string, Set<string>>();

/** Whether a player has rolled for this combatant in this fight. */
export function playerHasRolled(campaignId: string, tokenId: string): boolean {
  return playerRolls.get(campaignId)?.has(tokenId) ?? false;
}

/** Record a player's roll for a combatant, or take it back (`rolled` false) when it did not happen. */
export function markPlayerRolled(campaignId: string, tokenId: string, rolled = true): void {
  if (isOfADatabaseReplaced()) return;
  let marks = playerRolls.get(campaignId);
  if (!marks) {
    if (!rolled) return;
    marks = new Set();
    playerRolls.set(campaignId, marks);
  }
  if (rolled) marks.add(tokenId);
  else marks.delete(tokenId);
}

/**
 * The rounds of each campaign's fight that its members know of: the one each
 * combatant last had its turn in (`turns`, by token), and the one each player
 * or spectator was last sent (`told`, by user), which a page of theirs loaded
 * again is sent too. Kept apart from the state, as their rolls are, and
 * forgotten when the fight ends or is started again.
 */
interface FightRounds {
  now: number;
  turns: Map<string, number>;
  told: Map<string, number>;
}
const fightRounds = new Map<string, FightRounds>();

function noteTurn(campaignId: string, { active, round, currentTokenId }: CombatState): void {
  if (!active) {
    fightRounds.delete(campaignId);
    return;
  }
  let rounds = fightRounds.get(campaignId);
  if (!rounds || round < rounds.now) rounds = { now: round, turns: new Map(), told: new Map() };
  rounds.now = round;
  if (currentTokenId) rounds.turns.set(currentTokenId, round);
  fightRounds.set(campaignId, rounds);
}

/** Record the round a player or a spectator has been sent. */
export function noteRoundTold(campaignId: string, userId: string, round: number): void {
  fightRounds.get(campaignId)?.told.set(userId, round);
}

/**
 * The last round a player or a spectator knows of: the one they were last
 * sent, or a later one in which a combatant they are given, one of `tokens`,
 * had its turn. 0 where there is none.
 */
export function roundKnownTo(campaignId: string, userId: string, tokens: ReadonlyMap<string, CombatantSource>): number {
  const rounds = fightRounds.get(campaignId);
  if (!rounds) return 0;
  const theirs = getState(campaignId).combatants.filter((c) => tokens.has(c.tokenId));
  return Math.max(rounds.told.get(userId) ?? 0, ...theirs.map((c) => rounds.turns.get(c.tokenId) ?? 0));
}

/**
 * Drop the combatants `gone` names, when a token or a whole map is deleted.
 * An entry whose token is gone used to linger for the GM (the projection kept
 * the copy taken when it joined) while players no longer saw it, so the two
 * disagreed about the order. Returns whether anything was dropped.
 */
export function removeCombatants(campaignId: string, gone: (entry: CombatantEntry) => boolean): boolean {
  const next = withoutCombatants(getState(campaignId), gone);
  if (!next) return false;
  setState(campaignId, next);
  return true;
}

/**
 * The order without the combatants `gone` picks, or null when it picks none.
 * If the acting combatant is among them the turn passes on as Next would: to
 * the first one after them who stays, or round to the top of the order in a
 * new round. With nobody left the fight is over: an active round with no
 * combatants can be neither advanced nor ended, since the tracker draws
 * those controls beside a combatant and the server refuses Next and Start on
 * an empty order. The tracker's Remove and a deleted token both go through
 * this.
 */
export function withoutCombatants(state: CombatState, gone: (entry: CombatantEntry) => boolean): CombatState | null {
  const kept = state.combatants.filter((c) => !gone(c));
  if (kept.length === state.combatants.length) return null;
  if (kept.length === 0) return defaultState();
  let { currentTokenId, round } = state;
  const currentIndex = state.combatants.findIndex((c) => c.tokenId === currentTokenId);
  if (currentIndex !== -1 && gone(state.combatants[currentIndex])) {
    const after = state.combatants.slice(currentIndex + 1).find((c) => !gone(c));
    if (after) {
      currentTokenId = after.tokenId;
    } else {
      currentTokenId = kept[0].tokenId;
      if (state.active) round += 1;
    }
  }
  return { ...state, combatants: kept, currentTokenId, round };
}

/**
 * A sorted copy: descending initiative, the unrolled last. Ties keep the order
 * the combatants were added in (the sort is stable). A tie broken by name
 * would tell a player where an obscured combatant's real name falls in the
 * alphabet; the order of adding says nothing.
 */
export function sortCombatants(combatants: CombatantEntry[]): CombatantEntry[] {
  return [...combatants].sort((a, b) => {
    if (a.initiative === null) return b.initiative === null ? 0 : 1;
    if (b.initiative === null) return -1;
    return b.initiative - a.initiative;
  });
}

/** The fields of a map token a combatant is read from. */
export interface CombatantSource {
  id: string;
  name: string;
  imageUrl: string;
  hp?: { current: number; max: number; temp: number } | null;
  type?: 'player' | 'npc' | 'object';
  disposition?: 'friendly' | 'neutral' | 'hostile' | null;
  characterId?: string | null;
}

/**
 * The state as one recipient may see it. Entries follow their tokens: a
 * player is given only the combatants the role filter keeps for them, with
 * the name, picture, hit points and character exactly as that token is sent
 * to them (the filter has already dropped hidden and off-plane tokens, those
 * under the fog, the hit points they may not know, and an obscured token's
 * identity). The turn goes with its combatant: it is nobody's for a player
 * while one they are not given has it. The round is then that of the last
 * turn they were given: the one after it would say that the round had turned
 * on a combatant they are not. A player given no combatant at all is given no
 * fight, or its rounds would say that there is one. The lighting rule is not
 * applied: a combatant in the clear and out of a player's sight on a lit map
 * is still listed, and hiding the token is what keeps it out. The GM gets
 * every combatant with the token as it is now, and the copy taken when it
 * joined if the token is gone. The stored state is not changed.
 *
 * `lastRound` is the last round the recipient knows of (roundKnownTo).
 */
export function projectCombatState(
  state: CombatState,
  tokens: ReadonlyMap<string, CombatantSource>,
  isGM: boolean,
  lastRound = 0
): CombatState {
  const combatants: CombatantEntry[] = [];
  for (const entry of state.combatants) {
    const token = tokens.get(entry.tokenId);
    if (!token) {
      if (isGM) combatants.push({ ...entry });
      continue;
    }
    combatants.push({
      ...entry,
      name: token.name,
      imageUrl: token.imageUrl || '',
      hp: token.hp ?? null,
      type: token.type ?? 'npc',
      disposition: token.disposition ?? null,
      characterId: token.characterId ?? null,
    });
  }
  if (!isGM && combatants.length === 0) return defaultState();
  const currentTokenId = combatants.some((c) => c.tokenId === state.currentTokenId) ? state.currentTokenId : null;
  const round = isGM || currentTokenId !== null || !state.active ? state.round : roundOfTheTurnBefore(state, tokens, lastRound);
  return { active: state.active, round, currentTokenId, combatants };
}

/**
 * The round of the last turn that was one of `tokens`': the last the recipient
 * knows of, or by the order where they know of none, or of none since the
 * round before this one. Never before the first, and never past the fight's
 * own.
 */
function roundOfTheTurnBefore({ combatants, currentTokenId, round }: CombatState, tokens: ReadonlyMap<string, CombatantSource>, lastRound: number): number {
  if (lastRound > 0 && lastRound >= round - 1) return Math.min(lastRound, round);
  const before = combatants.slice(0, Math.max(0, combatants.findIndex((c) => c.tokenId === currentTokenId)));
  return before.some((c) => tokens.has(c.tokenId)) ? round : Math.max(1, round - 1);
}
