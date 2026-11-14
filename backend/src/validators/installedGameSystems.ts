import { z } from 'zod';

/** PATCH /api/admin/game-systems/:id: whether the pickers offer the system. Nothing else of a row is set this way. */
export const SetGameSystemEnabledSchema = z.strictObject({ enabled: z.boolean() });

export const SET_GAME_SYSTEM_ENABLED_MESSAGE = 'Send { "enabled": true } or { "enabled": false }.';
