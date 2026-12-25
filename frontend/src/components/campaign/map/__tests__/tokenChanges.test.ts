/**
 * A token's changes sent one request at a time, the newest of each field
 * waiting, and a refusal putting back what the server last stored. Turns on
 * the map are one field; Edit Token's quick controls are several.
 */
import { describe, it, expect, vi } from 'vitest';
import { createTokenChanges, type ChangeTarget } from '../tokenChanges';

const goblin: ChangeTarget = { campaignId: 'c', mapId: 'map-a', tokenId: 'tok-goblin' };
const wolf: ChangeTarget = { campaignId: 'c', mapId: 'map-a', tokenId: 'tok-wolf' };

interface Changes { rotation?: number; name?: string }

/** A send whose answers the test gives, in order. */
function server() {
  const calls: Array<{ target: ChangeTarget; changes: Changes; resolve: () => void; reject: (e: Error) => void }> = [];
  const send = vi.fn((target: ChangeTarget, changes: Changes) =>
    new Promise<void>((resolve, reject) => { calls.push({ target, changes, resolve, reject }); }));
  return { send, calls };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('createTokenChanges', () => {
  it('sends a token\'s turns one at a time, only the newest waiting', async () => {
    const { send, calls } = server();
    const show = vi.fn();
    const turns = createTokenChanges<Changes>({ send, show, refused: vi.fn() });

    turns.change(goblin, { rotation: 45 }, { rotation: 0 });
    turns.change(goblin, { rotation: 90 }, { rotation: 45 });
    turns.change(goblin, { rotation: 135 }, { rotation: 90 });
    expect(calls.map((c) => c.changes.rotation)).toEqual([45]);
    expect(show).toHaveBeenLastCalledWith(goblin, { rotation: 135 });

    calls[0].resolve();
    await flush();
    expect(calls.map((c) => c.changes.rotation)).toEqual([45, 135]);
  });

  it('sends two tokens\' turns side by side', () => {
    const { calls, send } = server();
    const turns = createTokenChanges<Changes>({ send, show: vi.fn(), refused: vi.fn() });
    turns.change(goblin, { rotation: 45 }, { rotation: 0 });
    turns.change(wolf, { rotation: 315 }, { rotation: 0 });
    expect(calls.map((c) => [c.target.tokenId, c.changes.rotation])).toEqual([['tok-goblin', 45], ['tok-wolf', 315]]);
  });

  it('puts back the facing last stored when the last turn waiting is refused, and says so once', async () => {
    const { send, calls } = server();
    const show = vi.fn();
    const refused = vi.fn();
    const turns = createTokenChanges<Changes>({ send, show, refused });

    turns.change(goblin, { rotation: 45 }, { rotation: 0 });
    calls[0].resolve();
    await flush();
    turns.change(goblin, { rotation: 90 }, { rotation: 45 });
    turns.change(goblin, { rotation: 135 }, { rotation: 90 });
    calls[1].reject(new Error('paused'));
    await flush();
    expect(refused).not.toHaveBeenCalled();
    calls[2].reject(new Error('paused'));
    await flush();

    expect(show).toHaveBeenLastCalledWith(goblin, { rotation: 45 });
    expect(refused).toHaveBeenCalledTimes(1);
  });

  // Another member's turn reaches this page in the map sent again. A refusal
  // put back the facing from before this page's first turn, which the server
  // no longer stored.
  it("puts back another member's facing, heard while this page's turns waited, when they are refused", async () => {
    const { send, calls } = server();
    const show = vi.fn();
    const refused = vi.fn();
    const turns = createTokenChanges<Changes>({ send, show, refused });

    turns.change(goblin, { rotation: 45 }, { rotation: 0 });
    turns.change(goblin, { rotation: 90 }, { rotation: 45 });
    turns.heard(goblin, { rotation: 270 });
    calls[0].reject(new Error('paused'));
    await flush();
    calls[1].reject(new Error('paused'));
    await flush();

    expect(show).toHaveBeenLastCalledWith(goblin, { rotation: 270 });
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it('keeps no facing heard for a token with no turn waiting', async () => {
    const { send, calls } = server();
    const show = vi.fn();
    const turns = createTokenChanges<Changes>({ send, show, refused: vi.fn() });

    turns.heard(goblin, { rotation: 270 });
    turns.change(goblin, { rotation: 45 }, { rotation: 90 });
    calls[0].reject(new Error('paused'));
    await flush();

    expect(show).toHaveBeenLastCalledWith(goblin, { rotation: 90 });
  });

  it('takes the facing on screen as stored for a token with no turn waiting', async () => {
    const { send, calls } = server();
    const show = vi.fn();
    const turns = createTokenChanges<Changes>({ send, show, refused: vi.fn() });

    turns.change(goblin, { rotation: 225 }, { rotation: 180 });
    calls[0].reject(new Error('paused'));
    await flush();

    expect(show).toHaveBeenLastCalledWith(goblin, { rotation: 180 });
  });

  it('sends what waits together, the newest of each field', async () => {
    const { send, calls } = server();
    const changes = createTokenChanges<Changes>({ send, show: vi.fn(), refused: vi.fn() });

    changes.change(goblin, { rotation: 45 });
    changes.change(goblin, { name: 'Bogey' });
    changes.change(goblin, { rotation: 90 });
    changes.change(goblin, { name: 'Bog' });
    calls[0].resolve();
    await flush();

    expect(calls.map((c) => c.changes)).toEqual([{ rotation: 45 }, { rotation: 90, name: 'Bog' }]);
  });

  it('puts back a refused field at once when only another field waits', async () => {
    const { send, calls } = server();
    const show = vi.fn();
    const refused = vi.fn();
    const settled = vi.fn();
    const changes = createTokenChanges<Changes>({ send, show, settled, refused });

    changes.change(goblin, { rotation: 45 }, { rotation: 0 });
    changes.change(goblin, { name: 'Bog' }, { name: 'Goblin' });
    calls[0].reject(new Error('paused'));
    await flush();
    expect(show).toHaveBeenLastCalledWith(goblin, { rotation: 0 });
    expect(refused).toHaveBeenCalledTimes(1);
    expect(settled.mock.calls).toEqual([[goblin, ['rotation']]]);

    calls[1].reject(new Error('paused'));
    await flush();
    expect(show).toHaveBeenLastCalledWith(goblin, { name: 'Goblin' });
    expect(settled).toHaveBeenLastCalledWith(goblin, ['name']);
  });

  it('calls a field settled once its newest change is answered', async () => {
    const { send, calls } = server();
    const settled = vi.fn();
    const changes = createTokenChanges<Changes>({ send, show: vi.fn(), settled, refused: vi.fn() });

    changes.change(goblin, { rotation: 45 });
    changes.change(goblin, { rotation: 90 });
    calls[0].resolve();
    await flush();
    expect(settled).not.toHaveBeenCalled();
    calls[1].resolve();
    await flush();
    expect(settled.mock.calls).toEqual([[goblin, ['rotation']]]);
  });

  // A field settled while another still waits is a field with nothing waiting:
  // what was stored for it before must not come back over a later change.
  it('takes what is shown as stored for a field settled while another waits', async () => {
    const { send, calls } = server();
    const show = vi.fn();
    const changes = createTokenChanges<Changes>({ send, show, refused: vi.fn() });

    changes.change(goblin, { rotation: 45 }, { rotation: 0 });
    changes.change(goblin, { name: 'Bog' }, { name: 'Goblin' });
    calls[0].resolve();
    await flush();
    changes.change(goblin, { rotation: 90 }, { rotation: 270 });
    calls[1].resolve();
    await flush();
    calls[2].reject(new Error('paused'));
    await flush();

    expect(show).toHaveBeenLastCalledWith(goblin, { rotation: 270 });
  });
});
