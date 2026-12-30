// ============================================
// Sending the page's edits of a map's walls, lights and fog. Every tool and
// panel that changes one sends it here, so that each is answered, and one that
// is not made is told of and put right (editsUnderWay.ts).
// ============================================

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EditsUnderWay } from './editsUnderWay';
import type { OwnEdits } from './ownEdits';
import type { ToolSocketSource } from './tools/types';
import { notSentWords } from '@/utils/offTable';
import { answeredWithin, NO_ANSWER_MESSAGE, refusalIn, WALL_LIGHT_ANSWER_TIMEOUT_MS } from './wallLightCaps';

/** What of a map is edited, and the event that asks for it as it is stored. */
const STORED = { walls: 'walls:request', lights: 'lights:request', fog: 'fog:request_state' } as const;
export type EditedOfMap = keyof typeof STORED;

export interface MapEdits {
  /**
   * Send an edit the page has drawn; `ids` is each wall or light it changes. A
   * refusal, or no answer, is told of, and what is stored is asked for.
   * `answered`, where it is given, is called with the refusal or null, and says
   * whether the page has seen to a refusal itself: true where it has told of it
   * and taken the edit back, 'told' where it has only told of it. One that got
   * no answer may be made yet, so that is asked about all the same.
   */
  send<T extends { mapId: string }>(of: EditedOfMap, event: string, edit: T, answered?: (refusal: string | null) => boolean | 'told', ids?: readonly string[]): void;
  /**
   * Whether an edit would reach the table now. Where it would not, whoever
   * makes it is told, so that one that cannot be taken back by itself is not
   * drawn.
   */
  canSend(): boolean;
  /** The sign-in has ended, and the table with it: every edit with no answer yet was not made. */
  signInEnded(): void;
  /** The page has taken someone else's change of a wall or a light. */
  heard(of: EditedOfMap, id: string): void;
  /** The page has taken all the walls, lights or fog there is, from the server and not from its own edit. */
  tookWhole(of: EditedOfMap): void;
}

interface MapEditsOf {
  socket: ToolSocketSource | null | undefined;
  mapId: string | undefined;
  fogEnabled: boolean;
  ownEdits: OwnEdits;
  /** Tell whoever made it why an edit was not made. */
  refuse: (message: string) => void;
}

/** Whether an edit sent now reaches the table: the client's word for it, else whether there is a connection. */
const reachesTable = (source: ToolSocketSource | null | undefined): boolean => {
  const connection = source?.getSocket();
  return !!connection && (source?.isAtTable?.() ?? connection.connected !== false);
};

export function useMapEdits({ socket, mapId, fogEnabled, ownEdits, refuse }: MapEditsOf): MapEdits {
  const latest = useRef({ socket, mapId, fogEnabled, refuse });
  useLayoutEffect(() => {
    latest.current = { socket, mapId, fogEnabled, refuse };
  });
  const [{ edits, underWay }] = useState(() => {
    const underWayOf = (of: EditedOfMap) => new EditsUnderWay(() => {
      const now = latest.current;
      const connection = now.socket?.getSocket();
      // Each rejoin asks for all of them; no fog is drawn, and none sent, where it is off.
      if (!connection || connection.connected === false || !now.mapId || (of === 'fog' && !now.fogEnabled)) return false;
      // The page's own: it asks for what is stored until it comes.
      connection.emit(STORED[of], { mapId: now.mapId });
      return true;
    }, of === 'fog');
    const each = { walls: underWayOf('walls'), lights: underWayOf('lights'), fog: underWayOf('fog') };
    const unanswered = new Set<(reply: unknown) => void>();
    const made: MapEdits = {
      canSend() {
        if (reachesTable(latest.current.socket)) return true;
        latest.current.refuse(notSentWords());
        return false;
      },
      signInEnded() {
        for (const answer of [...unanswered]) answer({ ok: false, error: notSentWords() });
      },
      send(of, event, edit, answered, ids) {
        const connection = latest.current.socket?.getSocket();
        if (!connection) return;
        // Never kept by the connection for later: it would be sent ahead of the page's join, and refused.
        if (!reachesTable(latest.current.socket)) {
          const why = notSentWords();
          if (!answered?.(why)) latest.current.refuse(why);
          return;
        }
        // The server's news of the fog is taken whoever changed it, so an edit of it needs no name.
        const tagged = of === 'fog' ? null : ownEdits.tag(edit);
        const over = each[of].sent(ids);
        const answer = answeredWithin(WALL_LIGHT_ANSWER_TIMEOUT_MS, (reply) => {
          unanswered.delete(answer);
          const why = refusalIn(reply);
          // Made after all, it is news to this page like anybody else's.
          if (why !== null && tagged) ownEdits.forget(tagged);
          const seenTo = answered?.(why) ?? false;
          over(why === null || (seenTo === true && why !== NO_ANSWER_MESSAGE));
          if (why !== null && seenTo === false) latest.current.refuse(why);
        });
        unanswered.add(answer);
        connection.emit(event, tagged ?? edit, answer);
      },
      heard: (of, id) => { each[of].heard(id); },
      tookWhole: (of) => { each[of].tookWhole(); },
    };
    return { edits: made, underWay: Object.values(each) };
  });

  useEffect(() => () => { for (const each of underWay) each.reset(); }, [underWay, mapId]);
  return edits;
}
