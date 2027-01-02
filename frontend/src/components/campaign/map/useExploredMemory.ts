// ============================================
// Explored memory on the client — which cells the viewer has seen before,
// asked for and kept per "whose eyes": a player's own, or the player the GM
// is previewing as.
//
// The reply carries the user it belongs to, and only that user's memory is
// kept. Both effects are keyed on `exploringAs`, so the GM switching the
// preview from one player to another asks again and compares the reply with
// the new choice, never with the one the listener was first registered under.
//
// The cells are numbered row by row, so what is held is of the map as it was
// then: once its size or its picture's place changes, the same numbers are
// other places. Nothing of it is shown from that moment, and it is asked for
// again.
// ============================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { drawnMapOf, type DrawnMap } from './picturePlacement';

export interface ExplorationState {
  mapId: string;
  /** Whose memory this is; null for a reset, which empties everyone's. */
  userId: string | null;
  cells: number[];
}

/** The slice of a socket the memory needs; the real one is socket.io's. */
export interface ExplorationSocket {
  on(event: 'exploration:state', handler: (data: ExplorationState) => void): unknown;
  off(event: 'exploration:state', handler: (data: ExplorationState) => void): unknown;
  emit(event: 'exploration:request', data: { mapId: string; userId?: string }): unknown;
}

export interface ExplorationSocketSource {
  getSocket(): ExplorationSocket | null | undefined;
}

export function useExploredMemory(
  socket: ExplorationSocketSource | null | undefined,
  map: ({ id: string } & DrawnMap) | null | undefined,
  /** Lighting and explored memory are both on for this map. */
  active: boolean,
  /** Whose memory to hold; null when this canvas explores as nobody (the GM's own view). */
  exploringAs: string | null,
  /**
   * 0 until the connection has authenticated into the campaign, and a new
   * number after each re-authentication, so a rejoin asks again. A request
   * sent before the campaign is joined is dropped by the server unanswered.
   */
  joinedEpoch: number
) {
  const mapId = map?.id;
  // What is held belongs to one map, as it is drawn now, and one person. When
  // any of it changes, it is no longer about anything, so it goes, and what
  // was held of another is not shown for even the one frame before that. A
  // rejoin is deliberately not in here: clearing on every reconnect blanked a
  // map that was perfectly good, and the reply to the fresh request puts the
  // same cells back anyway.
  const of = JSON.stringify([mapId, active, exploringAs, map && drawnMapOf(map)]);
  const [held, setHeld] = useState<{ of: string; cells: Set<number> } | null>(null);
  const exploredCells = held?.of === of ? held.cells : null;
  useEffect(() => {
    setHeld(null);
  }, [of]);

  // Ask when the map, how it is drawn, the setting or whose memory it is
  // changes, and again on each rejoin. Off, or nobody to ask for: nothing to
  // hold.
  useEffect(() => {
    if (!mapId || !active || !exploringAs || !joinedEpoch) return;
    socket?.getSocket()?.emit('exploration:request', { mapId, userId: exploringAs });
  }, [socket, of, mapId, active, exploringAs, joinedEpoch]);

  // The server sends a player's memory to the GM sockets following them, and
  // a socket follows whoever its last request named. When a preview ends,
  // ask as nobody, which stops the following: otherwise the GM went on being
  // sent that player's whole memory on every reveal.
  const followed = useRef<string | null>(null);
  useEffect(() => {
    const was = followed.current;
    followed.current = exploringAs;
    if (was === null || exploringAs !== null || !joinedEpoch) return;
    socket?.getSocket()?.emit('exploration:request', { mapId: mapId ?? '' });
  }, [socket, mapId, exploringAs, joinedEpoch]);

  // Keyed on the rejoin as well: a reconnect throws the socket away and
  // builds a new one, and the request above already follows the rejoin. The
  // listener did not, so the reply arrived with nobody listening and the
  // GM's reset or another tab's reveals never reached this canvas again.
  useEffect(() => {
    const live = socket?.getSocket();
    if (!live || !mapId) return;
    const onState = (data: ExplorationState) => {
      if (data.mapId !== mapId) return;
      if (data.userId !== null && data.userId !== exploringAs) return;
      setHeld({ of, cells: new Set<number>(data.cells) });
    };
    live.on('exploration:state', onState);
    return () => { live.off('exploration:state', onState); };
  }, [socket, of, mapId, exploringAs, joinedEpoch]);

  /** Cells this canvas has just seen for itself, added before the server echoes them. None are added to what is held of another map or person. */
  const addExplored = useCallback((fresh: readonly number[]) => {
    if (fresh.length === 0) return;
    setHeld((prev) => (prev && prev.of !== of ? prev : { of, cells: new Set<number>([...(prev?.cells ?? []), ...fresh]) }));
  }, [of]);

  return { exploredCells, addExplored };
}
