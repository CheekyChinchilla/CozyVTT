// ============================================
// The GM's light tools: Place drops a light with the panel's settings where
// the map is clicked, and Select picks the nearest light up to edit it or
// drag it somewhere else, sending it once when it is let go.
//
// The lights themselves stay with MapCanvas, which draws them and keeps them
// in step with the server.
// ============================================

import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { LightSource } from '@/types/walls';
import type { LightToolMode, LightPlacementDefaults } from '@/components/campaign/GmLightControls';
import { randomId } from '@/utils/uuid';
import { TOO_MANY_LIGHTS_MESSAGE } from '@/constants/mapLimits';
import type { OwnEdits } from '../ownEdits';
import { answeredWithin, atLightCap, refusalIn, WALL_LIGHT_ANSWER_TIMEOUT_MS } from '../wallLightCaps';
import { HeldByServer, REFUSED } from '../heldByServer';
import type { MapLayer } from '../useRenderLoop';
import type { MapControls, MapTool, PointerAt, ToolSocketSource } from './types';

interface UseLightToolArgs {
  isGM: boolean;
  /** A player-view preview hides the light markers, so Select stays idle. */
  previewing: boolean;
  mapId: string | undefined;
  lightMode: LightToolMode;
  setLightMode: (mode: LightToolMode) => void;
  lightSources: LightSource[];
  setLightSources: Dispatch<SetStateAction<LightSource[]>>;
  /** The lights as they are now, for the release that ends a drag. */
  lightSourcesRef: RefObject<LightSource[]>;
  socket: ToolSocketSource | null | undefined;
  ownEdits: OwnEdits;
  mapControls: MapControls;
  /** Set while the right button pans the map under a GM tool. */
  rightPanActiveRef: RefObject<boolean>;
  markDirty: (...layers: MapLayer[]) => void;
  /** Tell the GM why a light was not placed, or was put back. */
  refuse: (message: string) => void;
}

/** One light as a change finds it and leaves it: null before for a new one, and after for one taken away. */
interface LightChange { id: string; before: LightSource | null; after: LightSource | null }

/** The lights with each of `held` put as the server has it, null for gone. */
function withLightsAsHeld(lights: LightSource[], held: ReadonlyMap<string, LightSource | null>): LightSource[] {
  const missing = new Map(held);
  const there = lights.flatMap((light) => {
    const now = held.get(light.id);
    missing.delete(light.id);
    return now === undefined ? [light] : now === null ? [] : [now];
  });
  return [...there, ...[...missing.values()].filter((light) => light !== null)];
}

export function useLightTool({
  isGM, previewing, mapId, lightMode, setLightMode, lightSources, setLightSources, lightSourcesRef,
  socket, ownEdits, mapControls, rightPanActiveRef, markDirty, refuse,
}: UseLightToolArgs) {
  const [selectedLightId, setSelectedLightId] = useState<string | null>(null);
  const [lightPlacementDefaults, setLightPlacementDefaults] = useState<LightPlacementDefaults>({
    brightRadius: 4, dimRadius: 8, color: '#ffcc66',
  });
  // Drag-to-move state for lights in select mode: the light, and where it
  // stood when it was picked up, to put it back if the drag is cancelled.
  const draggingLightRef = useRef<{ id: string; startX: number; startY: number } | null>(null);
  /** The lights changed on this page and not answered for, as the server has them. */
  const [heldLights] = useState(() => new HeldByServer<LightSource>());
  // An answer from the server changes the lights only while its map is on screen.
  const mapIdRef = useRef(mapId);
  mapIdRef.current = mapId;

  // A new map has none of the last one's lights to have selected or in hand.
  useEffect(() => {
    setSelectedLightId(null);
    draggingLightRef.current = null;
    heldLights.reset();
  }, [mapId, heldLights]);

  /**
   * Send a change of lights that is drawn already. If the server refuses it,
   * each light is put back as the server has it, and the GM is told why.
   */
  const send = useCallback((event: string, payload: object, changes: LightChange[]) => {
    const socketInstance = socket?.getSocket();
    if (!socketInstance || !mapId) return;
    for (const { id, before } of changes) heldLights.sent(id, before);
    socketInstance.emit(event, ownEdits.tag({ mapId, ...payload }), answeredWithin(WALL_LIGHT_ANSWER_TIMEOUT_MS, (reply) => {
      if (mapIdRef.current !== mapId) return;
      const why = refusalIn(reply);
      const held = new Map<string, LightSource | null>();
      for (const { id, after } of changes) {
        const now = heldLights.answered(id, why === null ? after : REFUSED);
        if (now !== undefined) held.set(id, now);
      }
      if (held.size > 0) {
        setLightSources((prev) => withLightsAsHeld(prev, held));
        setSelectedLightId((selected) => (selected !== null && held.get(selected) === null ? null : selected));
      }
      if (why !== null) refuse(why);
    }));
  }, [socket, mapId, ownEdits, heldLights, setLightSources, refuse]);

  /** Someone else changed a light, or took it away (null): a change refused after that, or a cancelled drag, leaves it as they did. */
  const hearLight = useCallback((id: string, now: LightSource | null) => {
    heldLights.heard(id, now);
    const drag = draggingLightRef.current;
    if (now && drag?.id === id) Object.assign(drag, { startX: now.x, startY: now.y });
  }, [heldLights]);
  /** The same for every light of the map, from its whole list. */
  const hearLights = useCallback((lights: LightSource[]) => heldLights.heardAll(lights), [heldLights]);

  /** Change a light from the panel, for everyone. */
  const updateLight = (light: LightSource) => {
    const before = lightSources.find((l) => l.id === light.id);
    setLightSources((prev) => prev.map((l) => (l.id === light.id ? light : l)));
    if (before) send('light:update', { light }, [{ id: light.id, before, after: light }]);
  };
  const deleteSelectedLight = () => {
    const light = lightSources.find((l) => l.id === selectedLightId);
    setSelectedLightId(null);
    if (!light) return;
    setLightSources((prev) => prev.filter((l) => l.id !== light.id));
    send('light:remove', { lightId: light.id }, [{ id: light.id, before: light, after: null }]);
  };
  const clearLights = () => {
    setLightSources([]);
    setSelectedLightId(null);
    send('lights:replace', { lights: [] }, lightSources.map((before) => ({ id: before.id, before, after: null })));
  };

  const tool: MapTool = {
    // Light tool: place or select/drag
    down({ mapPx }: PointerAt) {
      if (!(lightMode && isGM)) return false;
      if (lightMode === 'light-place') {
        if (atLightCap(lightSources.length)) {
          refuse(TOO_MANY_LIGHTS_MESSAGE);
          return true;
        }
        const newLight: LightSource = {
          id: randomId(),
          x: Math.round(mapPx.x),
          y: Math.round(mapPx.y),
          brightRadius: lightPlacementDefaults.brightRadius,
          dimRadius: lightPlacementDefaults.dimRadius,
          color: lightPlacementDefaults.color,
          enabled: true,
        };
        // Drawn at once and sent; a refusal takes it back and says why.
        setLightSources((prev) => [...prev, newLight]);
        setSelectedLightId(newLight.id);
        send('light:add', { light: newLight }, [{ id: newLight.id, before: null, after: newLight }]);
        return true;
      }
      // Placing a light while previewing shows its effect as a player sees it;
      // selecting one does nothing there, with no markers to show what is hit.
      if (previewing) return false;
      const hitR = 16 / mapControls.zoom;
      let closest: LightSource | null = null;
      let closestDist = Infinity;
      for (const l of lightSources) {
        const dx = mapPx.x - l.x;
        const dy = mapPx.y - l.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d <= hitR && d < closestDist) { closest = l; closestDist = d; }
      }
      if (closest) {
        setSelectedLightId(closest.id);
        // Start drag-to-move
        draggingLightRef.current = { id: closest.id, startX: closest.x, startY: closest.y };
      } else {
        setSelectedLightId(null);
      }
      return true;
    },
    // Light mode: handle right-pan and drag-to-move
    move({ e, mapPx }: PointerAt) {
      if (!(lightMode && isGM)) return false;
      if (rightPanActiveRef.current) mapControls.handleDrag(e);
      // Drag-to-move: update light position in real time
      if (draggingLightRef.current && (e.buttons & 1)) {
        const dragId = draggingLightRef.current.id;
        setLightSources((prev) => prev.map((l) =>
          l.id === dragId ? { ...l, x: Math.round(mapPx.x), y: Math.round(mapPx.y) } : l
        ));
        markDirty('overlay');
      }
      return true;
    },
    // Commit light drag-to-move
    up() {
      if (!draggingLightRef.current) return;
      const { id: dragId, startX, startY } = draggingLightRef.current;
      draggingLightRef.current = null;
      const movedLight = lightSourcesRef.current.find((l) => l.id === dragId);
      if (movedLight) send('light:update', { light: movedLight }, [{ id: dragId, before: { ...movedLight, x: startX, y: startY }, after: movedLight }]);
    },
    // A cancelled drag puts the light back where it was; nothing was sent.
    cancel() {
      const drag = draggingLightRef.current;
      if (!drag) return;
      draggingLightRef.current = null;
      setLightSources((prev) => prev.map((l) => (l.id === drag.id ? { ...l, x: drag.startX, y: drag.startY } : l)));
      markDirty('overlay');
    },
    escape() {
      if (!lightMode) return false;
      setLightMode(null);
      setSelectedLightId(null);
      return true;
    },
  };

  return {
    tool,
    selectedLightId, setSelectedLightId,
    updateLight, deleteSelectedLight, clearLights, hearLight, hearLights,
    lightPlacementDefaults, setLightPlacementDefaults,
    draggingLightRef,
  };
}
