/**
 * What a person does at the table while nothing reaches it, with the
 * connection down or before the page has joined again, is not sent then or
 * later: the caller is told at once, so that it puts back what it drew, and
 * the person is told, by whoever listens for it. A change on its way as the
 * sign-in is found to have ended is told of too.
 *
 * Every event this client or the map sends is found from the code, so a new
 * change cannot be sent past this.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ts from 'typescript';
import { holdUnsavedWork, reportSignedOut } from '../unsavedWork';

class FakeSocket {
  handlers = new Map<string, Set<(data: unknown) => void>>();
  connected = false;
  sent: [event: string, ...rest: unknown[]][] = [];
  volatile = { emit: (...event: [string, ...unknown[]]) => { this.sent.push(event); return this; } };
  on(event: string, cb: (data: unknown) => void) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(cb);
  }
  off(event: string, cb?: (data: unknown) => void) {
    if (cb) this.handlers.get(event)?.delete(cb);
  }
  removeAllListeners() { this.handlers.clear(); }
  disconnect() { this.connected = false; }
  timeout() { return this; }
  emit(...event: [string, ...unknown[]]) { this.sent.push(event); }
  fire(event: string, data?: unknown) { for (const cb of [...(this.handlers.get(event) ?? [])]) cb(data); }
}

const sockets: FakeSocket[] = [];
vi.mock('socket.io-client', () => ({ io: () => { const made = new FakeSocket(); sockets.push(made); return made; } }));
vi.mock('@/services/api', () => ({ api: { listCampaigns: () => Promise.resolve([]) }, default: {} }));

import { socketClient } from '../socket';
import { isNotSent } from '@/utils/offTable';

const current = () => sockets[sockets.length - 1];

function join() {
  void socketClient.connect('c1').catch(() => undefined);
  const socket = current();
  socket.connected = true;
  socket.fire('connected');
  socket.fire('authenticated', { campaignId: 'c1' });
  socket.sent = [];
  return socket;
}

/** Every change with no answer of its own, by the event it sends. */
const CHANGES: Record<string, () => boolean> = {
  'token.move.end': () => socketClient.emitTokenMoveEnd({ tokenId: 't', mapId: 'm', x: 1, y: 1 }),
  'vibe.update': () => socketClient.emitVibeUpdate({ period: 'Dusk' }),
  'spirit_layer.toggle': () => socketClient.emitSpiritLayerToggle({ visible: true }),
  'spirit_layer.token.toggle': () => socketClient.emitSpiritLayerTokenToggle('m', 't', true),
  'spirit_layer.style_change': () => socketClient.emitSpiritLayerStyleChange('wispy'),
  'atmosphere.effect.set': () => socketClient.emitAtmosphereEffectSet({ effect: null }),
  'atmosphere.audio.set': () => socketClient.emitAtmosphereAudioSet({ assetId: null, volume: 1, loop: true }),
  'character.hp.update': () => socketClient.emitCharacterHpUpdate({ characterId: 'k', delta: -1 }),
  'character.hp.temporary': () => socketClient.emitCharacterTemporaryHp({ characterId: 'k', temporary: 3 }),
  'character.hitdice.spend': () => socketClient.emitHitDiceSpend({ characterId: 'k', index: 0 }),
  'initiative.add': () => socketClient.emitInitiativeAdd({ tokenId: 't', mapId: 'm' }),
  'initiative.remove': () => socketClient.emitInitiativeRemove({ tokenId: 't' }),
  'initiative.set': () => socketClient.emitInitiativeSet({ tokenId: 't', mapId: 'm', value: 3 }),
  'initiative.roll': () => socketClient.emitInitiativeRoll({ tokenId: 't', mapId: 'm' }),
  'initiative.start': () => socketClient.emitInitiativeStart(),
  'initiative.next': () => socketClient.emitInitiativeNext(),
  'initiative.end': () => socketClient.emitInitiativeEnd(),
  'map.ping': () => socketClient.emitMapPing({ mapId: 'm', x: 1, y: 1 }),
  'exploration:reset': () => socketClient.emitExplorationReset('m'),
};

/** Every change that is answered, by the event it sends. */
const ASKED: Record<string, () => Promise<{ ok: boolean; error?: string }>> = {
  'dice.roll': () => socketClient.rollDice({ expression: '1d20' }),
  'dice.clearHistory': () => socketClient.clearDiceHistory(),
  'atmosphere.audio.set': () => socketClient.changeAtmosphereAudio({ assetId: 'a', volume: 1, loop: true }),
  'initiative.reorder': () => socketClient.reorderInitiative({ orderedTokenIds: [] }),
  'drawing:add': () => socketClient.addDrawing({ mapId: 'm', drawing: { kind: 'line', color: '#ffffff', width: 1, points: [[0, 0]] }, opId: 'o' }),
  'drawing:remove': () => socketClient.removeDrawing({ mapId: 'm', drawingId: 'd' }),
  'drawing:clear_mine': () => socketClient.clearMyDrawings({ mapId: 'm' }),
  'drawing:clear': () => socketClient.clearDrawings({ mapId: 'm', layer: 'MARKUP' }),
};

describe('a change made while nothing reaches the table', () => {
  let told: ReturnType<typeof vi.fn<() => void>>;
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    told = vi.fn<() => void>();
    stop = socketClient.onNotSent(told);
  });
  afterEach(() => {
    stop();
    socketClient.disconnect();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(Object.entries(CHANGES))('%s is not sent, then or later, and is told of', (event, change) => {
    const socket = join();
    expect(change()).toBe(true);
    expect(socket.sent.map(([name]) => name)).toEqual([event]);

    socket.sent = [];
    socket.connected = false;
    socket.fire('disconnect', 'transport close');
    expect(change()).toBe(false);
    expect(told).toHaveBeenCalledTimes(1);

    // Back, and not joined yet: the server drops what comes before the join.
    socket.connected = true;
    expect(change()).toBe(false);
    expect(told).toHaveBeenCalledTimes(2);
    expect(socket.sent).toEqual([]);

    socket.fire('authenticated', { campaignId: 'c1' });
    expect(change()).toBe(true);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it.each(Object.entries(ASKED))('%s is refused at once, and told of', async (_event, ask) => {
    const socket = join();
    socket.connected = false;
    socket.fire('disconnect', 'transport close');
    const answer = await ask();
    expect(answer.ok).toBe(false);
    expect(isNotSent(answer.error ?? '')).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    expect(socket.sent).toEqual([]);
  });

  it('is left to a caller that says it where it was asked', async () => {
    join().connected = false;
    expect(isNotSent((await socketClient.rollDice({ expression: '1d20' }, 'caller') as { error: string }).error)).toBe(true);
    expect(told).not.toHaveBeenCalled();
  });

  it('is told of where the sign-in is found to have ended as it comes', async () => {
    const socket = join();
    const release = holdUnsavedWork();
    try {
      expect(CHANGES['token.move.end']()).toBe(true);
      const asked = socketClient.reorderInitiative({ orderedTokenIds: [] });
      reportSignedOut();
      socket.fire('campaign.access.revoked', { campaignId: 'c1', reason: 'signed-out', message: 'Your sign-in has ended.' });
      expect(told).not.toHaveBeenCalled();
      vi.runOnlyPendingTimers();
      expect(told).toHaveBeenCalledTimes(1);

      const answered = socket.sent.find(([event]) => event === 'initiative.reorder')?.slice(-1)[0];
      if (typeof answered === 'function') answered(new Error('socket has been disconnected'));
      const answer = await asked;
      expect(answer.ok === false && isNotSent(answer.error) && /signed out/.test(answer.error)).toBe(true);
    } finally {
      release();
    }
  });

  it('says nothing of a change long made, or of access that ended for another reason', () => {
    const socket = join();
    expect(CHANGES['map.ping']()).toBe(true);
    vi.advanceTimersByTime(60_000);
    socket.fire('campaign.access.revoked', { campaignId: 'c1', reason: 'signed-out', message: '' });
    vi.runOnlyPendingTimers();
    expect(told).not.toHaveBeenCalled();
  });
});

describe('every event sent', () => {
  const SOURCES = Object.entries(import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true }))
    .filter(([file]) => !/\.test\.tsx?$|^\/src\/test\//.test(file))
    .map(([file, text]) => ts.createSourceFile(file.replace('/src/', ''), text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));

  /** What is sent for the page and not for the person: it asks for state, or shows something under way, and is asked or shown again by itself. */
  const OF_THE_PAGE: ReadonlySet<string> = new Set([
    "services/socket.ts: 'authenticate'",
    "services/socket.ts: 'token.move.start'",
    "services/socket.ts: 'token.move'",
    "services/socket.ts: 'presence.request'",
    "services/socket.ts: 'initiative.request_state'",
    "services/socket.ts: 'drawing:preview'",
    "services/socket.ts: 'drawings:request'",
    "components/campaign/MapCanvas.tsx: 'exploration:reveal'",
    "components/campaign/map/useExploredMemory.ts: 'exploration:request'",
    "components/campaign/map/useFogStateRequest.ts: 'fog:request_state'",
    "components/campaign/map/useMapEdits.ts: STORED[of]",
    "components/campaign/map/useWallLightRequest.ts: 'walls:request'",
    "components/campaign/map/useWallLightRequest.ts: 'lights:request'",
  ]);
  /** The three ways a person's change is sent, each of which tells of one that is not. */
  const TELLING: ReadonlySet<string> = new Set([
    'services/socket.ts: event', // sendChange and askFor
    "services/socket.ts: 'chat.message'", // said by the message itself, which keeps its words
    'components/campaign/map/useMapEdits.ts: event',
  ]);

  it('is a change that is told of, or the page\'s own', () => {
    const sent = SOURCES.flatMap((source) => {
      const found: string[] = [];
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'emit') {
          found.push(`${source.fileName}: ${node.arguments[0]?.getText() ?? ''}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return found;
    });
    expect([...new Set(sent)].filter((place) => !OF_THE_PAGE.has(place) && !TELLING.has(place))).toEqual([]);
    expect([...OF_THE_PAGE, ...TELLING].filter((place) => !sent.includes(place))).toEqual([]);
  });

  it('is tried above, where the client sends it', () => {
    const client = SOURCES.find(({ fileName }) => fileName === 'services/socket.ts');
    const named = new Set([...(client?.text ?? '').matchAll(/this\.(?:sendChange|askFor<\w+>)\('([^']+)'/g)].map(([, event]) => event));
    expect([...named].sort()).toEqual([...new Set([...Object.keys(CHANGES), ...Object.keys(ASKED)])].sort());
  });
});
