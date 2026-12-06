import { z } from 'zod';

/** PATCH /api/admin/game-systems/:id: whether the pickers offer the system. Nothing else of a row is set this way. */
export const SetGameSystemEnabledSchema = z.strictObject({ enabled: z.boolean() });

export const SET_GAME_SYSTEM_ENABLED_MESSAGE = 'Send { "enabled": true } or { "enabled": false }.';

/**
 * DELETE /api/admin/game-systems/:id: `confirmId`, the system's own id, when
 * the administrator confirms the conversion of what is on it. Not needed
 * for a system nothing is on. Any other key is ignored.
 */
export const RemoveGameSystemSchema = z.object({ confirmId: z.string().optional() });

export const REMOVE_GAME_SYSTEM_MESSAGE = 'Send the id of the game system to confirm the removal as confirmId, as text.';
