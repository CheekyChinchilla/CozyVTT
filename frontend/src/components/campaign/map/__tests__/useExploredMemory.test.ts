import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useExploredMemory, type ExplorationSocket, type ExplorationState } from '../useExploredMemory';
import type { DrawnMap } from '../picturePlacement';

/** A socket that records requests and lets the test deliver state events. */
function fakeSocket() {
  const handlers = new Set<(data: ExplorationState) => void>();
  const emit = vi.fn();
  const socket: ExplorationSocket = {
    on: (_e, h) => handlers.add(h),
    off: (_e, h) => handlers.delete(h),
    emit,
  };
  return {
    source: { getSocket: () => socket },
    emit,
    deliver: (data: ExplorationState) => act(() => { for (const h of handlers) h(data); }),
    listeners: () => handlers.size,
  };
}

const MAP: { id: string } & DrawnMap = { id: 'map-1', width: 20, height: 10, imageCellSize: 70, imageOffsetX: 0, imageOffsetY: 0 };

describe('useExploredMemory', () => {
  it('asks for the memory of whoever it explores as, and keeps that reply', () => {
    const s = fakeSocket();
    const hook = renderHook(() => useExploredMemory(s.source, MAP, true, 'alice', 1));
    expect(s.emit).toHaveBeenCalledWith('exploration:request', { mapId: 'map-1', userId: 'alice' });
    s.deliver({ mapId: 'map-1', userId: 'alice', cells: [3, 4] });
    expect([...hook.result.current.exploredCells!]).toEqual([3, 4]);
  });

  it('keeps the memory of the player the GM switches the preview to', () => {
    // The GM's own view explores as nobody; the listener is registered then.
    const s = fakeSocket();
    const hook = renderHook(({ who }) => useExploredMemory(s.source, MAP, true, who, 1), {
      initialProps: { who: null as string | null },
    });
    expect(s.emit).not.toHaveBeenCalled();

    hook.rerender({ who: 'alice' });
    expect(s.emit).toHaveBeenLastCalledWith('exploration:request', { mapId: 'map-1', userId: 'alice' });
    s.deliver({ mapId: 'map-1', userId: 'alice', cells: [7] });
    expect([...hook.result.current.exploredCells!]).toEqual([7]);

    hook.rerender({ who: 'bob' });
    expect(hook.result.current.exploredCells).toBeNull();
    s.deliver({ mapId: 'map-1', userId: 'alice', cells: [7] });
    expect(hook.result.current.exploredCells).toBeNull();
    s.deliver({ mapId: 'map-1', userId: 'bob', cells: [9] });
    expect([...hook.result.current.exploredCells!]).toEqual([9]);
  });

  // The server sends a player's memory to the GM sockets following them, and
  // a socket follows whoever its last request named. Closing the preview sent
  // nothing, so the GM went on being sent that player's memory on every
  // reveal. Ending it asks as nobody, which stops the following.
  it('stops following the player when the GM closes the preview', () => {
    const s = fakeSocket();
    const hook = renderHook(({ who }) => useExploredMemory(s.source, MAP, true, who, 1), {
      initialProps: { who: 'alice' as string | null },
    });
    expect(s.emit).toHaveBeenLastCalledWith('exploration:request', { mapId: 'map-1', userId: 'alice' });

    hook.rerender({ who: null });
    expect(s.emit).toHaveBeenLastCalledWith('exploration:request', { mapId: 'map-1' });
    expect(s.emit).toHaveBeenCalledTimes(2);
  });

  it('drops another user\'s memory and another map\'s', () => {
    const s = fakeSocket();
    const hook = renderHook(() => useExploredMemory(s.source, MAP, true, 'alice', 1));
    s.deliver({ mapId: 'map-1', userId: 'bob', cells: [1] });
    s.deliver({ mapId: 'map-2', userId: 'alice', cells: [2] });
    expect(hook.result.current.exploredCells).toBeNull();
  });

  it('a reset empties the memory whoever it is', () => {
    const s = fakeSocket();
    const hook = renderHook(() => useExploredMemory(s.source, MAP, true, 'alice', 1));
    s.deliver({ mapId: 'map-1', userId: 'alice', cells: [3] });
    s.deliver({ mapId: 'map-1', userId: null, cells: [] });
    expect(hook.result.current.exploredCells?.size).toBe(0);
  });

  it('asks for nothing while memory or lighting is off, and adds fresh cells optimistically', () => {
    const s = fakeSocket();
    const hook = renderHook(() => useExploredMemory(s.source, MAP, false, 'alice', 1));
    expect(s.emit).not.toHaveBeenCalled();
    act(() => hook.result.current.addExplored([5, 6]));
    act(() => hook.result.current.addExplored([]));
    expect([...hook.result.current.exploredCells!]).toEqual([5, 6]);
  });

  it('unregisters its listener when it goes away', () => {
    const s = fakeSocket();
    const hook = renderHook(() => useExploredMemory(s.source, MAP, true, 'alice', 1));
    expect(s.listeners()).toBe(1);
    hook.unmount();
    expect(s.listeners()).toBe(0);
  });

  it('waits for the connection to join the campaign, and asks again after a rejoin', () => {
    const s = fakeSocket();
    const hook = renderHook(
      ({ joined }) => useExploredMemory(s.source, MAP, true, 'alice', joined),
      { initialProps: { joined: 0 } }
    );
    expect(s.emit).not.toHaveBeenCalled();
    hook.rerender({ joined: 1 });
    expect(s.emit).toHaveBeenCalledTimes(1);
    hook.rerender({ joined: 2 });
    expect(s.emit).toHaveBeenCalledTimes(2);
    expect(s.emit).toHaveBeenLastCalledWith('exploration:request', { mapId: 'map-1', userId: 'alice' });
  });

  // A reconnect throws the socket away and builds a new one. The re-request
  // already followed the rejoin; the listener did not, so the reply to that
  // request arrived with nobody listening and the GM's reset or another
  // tab's reveals never reached this canvas again.
  it('listens on the socket a rejoin built, and no longer on the one it replaced', () => {
    const first = fakeSocket();
    const second = fakeSocket();
    let live = first;
    const source = { getSocket: () => live.source.getSocket() };
    const hook = renderHook(({ epoch }) => useExploredMemory(source, MAP, true, 'alice', epoch), {
      initialProps: { epoch: 1 },
    });
    expect(first.listeners()).toBe(1);

    live = second;
    hook.rerender({ epoch: 2 });
    expect(second.emit).toHaveBeenCalledWith('exploration:request', { mapId: 'map-1', userId: 'alice' });
    expect(second.listeners()).toBe(1);
    expect(first.listeners()).toBe(0);
    second.deliver({ mapId: 'map-1', userId: 'alice', cells: [5] });
    expect([...hook.result.current.exploredCells!]).toEqual([5]);
  });

  it('keeps what it is showing across a rejoin, instead of blanking the map', () => {
    // The re-request was emitted before the campaign had been rejoined, so the
    // server dropped it; clearing first meant the memory stayed blank until
    // the map or the previewed player changed.
    const s = fakeSocket();
    const hook = renderHook(
      ({ joined }) => useExploredMemory(s.source, MAP, true, 'alice', joined),
      { initialProps: { joined: 1 } }
    );
    s.deliver({ mapId: 'map-1', userId: 'alice', cells: [1, 2, 3] });
    expect([...hook.result.current.exploredCells!]).toEqual([1, 2, 3]);
    hook.rerender({ joined: 2 });
    expect([...hook.result.current.exploredCells!]).toEqual([1, 2, 3]);
  });

  // Squares are numbered row by row, so of a map with other columns, or of
  // one whose picture lies otherwise, the same numbers are other places.
  it.each([
    ['its width', { width: 24 }],
    ['its height', { height: 12 }],
    ["its picture's square size", { imageCellSize: 60 }],
    ['its picture stretched', { imageCellSize: null }],
    ["its picture's offset across", { imageOffsetX: 26 }],
    ["its picture's offset down", { imageOffsetY: 10 }],
  ])('holds nothing of the map as it was from the moment it changes, and asks again: %s', (_what, change) => {
    const s = fakeSocket();
    const shown: (number[] | null)[] = [];
    const hook = renderHook(({ map }) => {
      const memory = useExploredMemory(s.source, map, true, 'alice', 1);
      shown.push(memory.exploredCells && [...memory.exploredCells]);
      return memory;
    }, { initialProps: { map: MAP } });
    s.deliver({ mapId: 'map-1', userId: 'alice', cells: [3] });
    const before = hook.result.current;
    shown.length = 0;

    hook.rerender({ map: { ...MAP, ...change } });
    expect(shown).not.toContainEqual([3]);
    expect(s.emit).toHaveBeenCalledTimes(2);
    expect(s.emit).toHaveBeenLastCalledWith('exploration:request', { mapId: 'map-1', userId: 'alice' });

    // A frame of the old map that was still being drawn adds nothing.
    act(() => before.addExplored([7]));
    expect(hook.result.current.exploredCells).toBeNull();
    s.deliver({ mapId: 'map-1', userId: 'alice', cells: [4] });
    act(() => before.addExplored([7]));
    expect([...hook.result.current.exploredCells!]).toEqual([4]);
  });

  it('keeps what it holds when anything else of the map changes', () => {
    const s = fakeSocket();
    const hook = renderHook(({ map }) => useExploredMemory(s.source, map, true, 'alice', 1), { initialProps: { map: { ...MAP, name: 'Weir' } } });
    s.deliver({ mapId: 'map-1', userId: 'alice', cells: [3] });
    hook.rerender({ map: { ...MAP, name: 'Mill' } });
    expect([...hook.result.current.exploredCells!]).toEqual([3]);
    expect(s.emit).toHaveBeenCalledTimes(1);
  });
});
