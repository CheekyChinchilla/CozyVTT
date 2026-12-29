/**
 * What is kept of the lights of the maps looked at lately takes so many bytes
 * and no more, whatever the maps are: here one with the most lights there may
 * be, each reaching over all of it, and its walls changed again and again, so
 * that each light is worked out afresh every time.
 */

import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { atOnce } from '../inSteps';
import { CORNER_BYTES } from '../outline';
import { GROUNDS_KEPT, lightsSentTo, REACH_CORNERS_KEPT, sightsKept } from '../spirit-layer';

const [SIZE, CELL, LIGHTS, EDITS] = [100, 50, 200, 10];

/** The map after its so many-th edit. The player's token stands in a closet, and sees none of the lights. */
const afterEdit = (edit: number): Parameters<typeof lightsSentTo>[0] => ({
  id: 'map', width: SIZE, height: SIZE, gridSize: CELL, fogEnabled: false, fogData: null, lightingEnabled: true, globalIllumination: false,
  tokens: [{ id: 'mine', name: 'mine', imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: 'user-a', rotation: 0, conditions: [], metadata: {} }],
  wallSegments: [
    { id: 'shut-above', x1: 0, y1: (SIZE - 2) * CELL, x2: 2 * CELL, y2: (SIZE - 2) * CELL, type: 'wall' },
    { id: 'shut-beside', x1: 2 * CELL, y1: (SIZE - 2) * CELL, x2: 2 * CELL, y2: SIZE * CELL, type: 'wall' },
    ...Array.from({ length: 38 }, (_, i) => ({ id: `pillar${i}`, x1: (10 + (i % 8) * 11) * CELL, y1: (8 + Math.floor(i / 8) * 17) * CELL, x2: (13 + (i % 8) * 11) * CELL, y2: (11 + Math.floor(i / 8) * 17) * CELL + (i === 0 ? edit : 0), type: 'wall' })),
  ],
  lights: Array.from({ length: LIGHTS }, (_, i) => ({ id: `lamp${i}`, x: (6 + (i % 20) * 4.5) * CELL + 3, y: (4 + Math.floor(i / 20) * 8.5) * CELL + 3, brightRadius: 100, dimRadius: 100, color: '#ffcc66', enabled: true })),
});

/** What is in memory with all let go that nothing holds, typed arrays included. */
function memoryHeld(): number {
  setFlagsFromString('--expose-gc');
  runInNewContext('gc()');
  runInNewContext('gc()');
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return heapUsed + arrayBuffers;
}

it('keeps no more than its limits of a map with two hundred wide lights, whose walls are changed again and again', () => {
  const before = memoryHeld();
  const most = { reaches: 0, grounds: 0 };
  for (let edit = 0; edit < EDITS; edit += 1) {
    expect(atOnce(lightsSentTo(afterEdit(edit), 'PLAYER', false, 'user-a'))).toEqual([]);
    const now = sightsKept();
    most.reaches = Math.max(most.reaches, now.reaches);
    most.grounds = Math.max(most.grounds, now.grounds);
  }
  const grown = memoryHeld() - before;
  expect(most.grounds).toBeGreaterThan(GROUNDS_KEPT.atMostBytes / 2);
  expect(most.grounds).toBeLessThanOrEqual(GROUNDS_KEPT.atMostBytes);
  expect(most.reaches).toBeLessThanOrEqual(REACH_CORNERS_KEPT * CORNER_BYTES);
  expect(grown).toBeLessThan(GROUNDS_KEPT.atMostBytes + REACH_CORNERS_KEPT * CORNER_BYTES);
}, 60_000);
