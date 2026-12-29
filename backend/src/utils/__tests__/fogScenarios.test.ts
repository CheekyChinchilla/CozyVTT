/**
 * The shared fog scenarios, run against what the server sends.
 *
 * The same file runs in the frontend suite against what a player's page
 * draws of the same tokens. A scenario added to one copy fails the parity
 * test until it is added to the other, and one the two packages answer
 * differently fails here or there: a token that a page would hide is one
 * that the server does not send.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { atOnce } from '../inSteps';
import { tokensAndLightsSentTo, type MapTokenSight } from '../spirit-layer';

interface ScenarioToken { id: string; x: number; y: number; controlledBy?: string; size?: { width: number; height: number } }
interface Scenario { name: string; revealed: number[] | 'all'; tokens: ScenarioToken[]; expectVisible: string[] }
interface Fixture { map: { width: number; height: number; gridSize: number }; viewer: string; scenarios: Scenario[] }

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../__fixtures__/fog-scenarios.json'), 'utf8')) as Fixture;
const { width, height, gridSize } = fixture.map;

const toToken = (t: ScenarioToken) => ({
  id: t.id, name: t.id, imageUrl: '', position: { x: t.x, y: t.y }, size: t.size ?? { width: 1, height: 1 },
  layer: 'token', visible: true, controlledBy: t.controlledBy ?? null, rotation: 0, conditions: [], metadata: {},
});

const revealing = (revealed: Scenario['revealed']) => ({
  fogCols: width, fogRows: height, cellPx: gridSize,
  revealed: Array.from({ length: width * height }, (_, cell) => revealed === 'all' || revealed.includes(cell)),
});

/** A map with fog on and no dynamic lighting, holding what a scenario says. */
const foggedMap = (s: Scenario, over: Partial<MapTokenSight> = {}): MapTokenSight => ({
  id: 'map', width, height, gridSize, tokens: s.tokens.map(toToken), fogEnabled: true, fogData: revealing(s.revealed),
  lightingEnabled: false, globalIllumination: false, wallSegments: [], lights: [], ...over,
});

const idsSent = (map: MapTokenSight, role: string, userId: string | undefined) => atOnce(tokensAndLightsSentTo(map, role, false, userId)).tokens.map((t) => t.id).sort();

describe('fog scenarios (server: which tokens are sent)', () => {
  it.each(fixture.scenarios.map((s) => [s.name, s] as const))('%s', (_name, s) => {
    expect(idsSent(foggedMap(s), 'PLAYER', fixture.viewer)).toEqual([...s.expectVisible].sort());
  });

  // With dynamic lighting on, of those in sight the fog leaves the same ones.
  it.each(fixture.scenarios.map((s) => [s.name, s] as const))('the same on a lit map, in their sight: %s', (_name, s) => {
    const viewer = toToken({ id: 'viewer', x: 0, y: 0, controlledBy: fixture.viewer });
    const lit = foggedMap(s, { lightingEnabled: true, globalIllumination: true, tokens: [viewer, ...s.tokens.map(toToken)] });
    const seen = idsSent({ ...lit, fogEnabled: false }, 'PLAYER', fixture.viewer);
    expect(idsSent(lit, 'PLAYER', fixture.viewer)).toEqual(seen.filter((id) => id === 'viewer' || s.expectVisible.includes(id)));
    expect(idsSent({ ...lit, tokens: [toToken({ id: 'theirs', x: 0, y: 0, controlledBy: 'p9' })] }, 'PLAYER', fixture.viewer)).toEqual([]);
  });

  it.each(fixture.scenarios.map((s) => [s.name, s] as const))('sends the GM every token: %s', (_name, s) => {
    expect(idsSent(foggedMap(s), 'GM', 'gm')).toEqual(s.tokens.map((t) => t.id).sort());
  });

  it.each(fixture.scenarios.map((s) => [s.name, s] as const))('sends every token once fog is off: %s', (_name, s) => {
    expect(idsSent(foggedMap(s, { fogEnabled: false }), 'PLAYER', fixture.viewer)).toEqual(s.tokens.map((t) => t.id).sort());
  });
});

describe('fog of war', () => {
  const token = (id: string, x: number, over: Record<string, unknown> = {}) => ({ ...toToken({ id, x, y: 2 }), ...over });
  const scenario = (revealed: Scenario['revealed']): Scenario => ({ name: '', revealed, tokens: [], expectVisible: [] });
  const tokens = [
    token('shown', 4), token('covered', 5), token('own, covered', 6, { controlledBy: 'p1' }),
    token('hidden by the GM', 4, { visible: false }), token('on the spirit plane', 4, { layer: 'spirit' }), token('nowhere', 4, { position: null }),
  ];
  const map = foggedMap(scenario([54]), { tokens });

  it('leaves out what the GM hid and what is on the other plane, revealed square or not', () => {
    expect(idsSent(map, 'PLAYER', 'p1')).toEqual(['own, covered', 'shown']);
    expect(atOnce(tokensAndLightsSentTo(map, 'PLAYER', true, 'p1')).tokens.map((t) => t.id)).toEqual(['on the spirit plane']);
  });

  it('sends a spectator the revealed squares alone, whatever a token still says of them', () => {
    expect(idsSent(map, 'SPECTATOR', 'p1')).toEqual(['shown']);
  });

  it('sends someone unnamed the revealed squares alone, and nothing of a lit map', () => {
    expect(idsSent(map, 'PLAYER', undefined)).toEqual(['shown']);
    expect(idsSent({ ...map, lightingEnabled: true, globalIllumination: true }, 'PLAYER', undefined)).toEqual([]);
  });

  it('goes by sight as well once the map has dynamic lighting', () => {
    const lit = { ...map, lightingEnabled: true, globalIllumination: true };
    expect(idsSent(lit, 'PLAYER', 'p1')).toEqual(['own, covered', 'shown']);
    // In the dark, with no light and no darkvision, one on a revealed square is not sent either.
    expect(idsSent({ ...lit, globalIllumination: false }, 'PLAYER', 'p1')).toEqual(['own, covered']);
  });

  it.each([
    ['none stored', null],
    ['no grid', { fogCols: 10, fogRows: 8, cellPx: 50 }],
    ['a grid of another width', { ...revealing('all'), fogCols: 8, fogRows: 10 }],
    ['fewer squares than the map has', { ...revealing('all'), revealed: new Array(79).fill(true) }],
    ['squares stored as what is not revealed', { ...revealing([]), revealed: new Array(80).fill('false') }],
  ])('hides every token with %s', (_name, fogData) => {
    expect(idsSent({ ...map, fogData }, 'PLAYER', 'p1')).toEqual(['own, covered']);
  });

  it.each([true, 1, 'true'])('shows a square stored as %p', (open) => {
    expect(idsSent({ ...map, fogData: { ...revealing([]), revealed: new Array(80).fill(open) } }, 'PLAYER', 'p1')).toEqual(['covered', 'own, covered', 'shown']);
  });

  it('hides every token on a map too large for fog, which no page is sent the fog of', () => {
    const side = 501;
    const huge = foggedMap(scenario([]), {
      width: side, height: side, tokens: [token('covered', 5)],
      fogData: { fogCols: side, fogRows: side, cellPx: 50, revealed: new Array(side * side).fill(true) },
    });
    expect(idsSent(huge, 'PLAYER', 'p1')).toEqual([]);
  });
});
