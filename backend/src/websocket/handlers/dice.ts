// ============================================
// Dice handlers: dice.roll, dice.clearHistory
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import { rollDice, parseDiceExpression, DiceParserError } from '../../utils/dice-parser';
import logger from '../../utils/logger';
import { withinCeiling } from '../shared';
import { toJson } from '../../utils/prisma-json';
import { canRollDice } from '../../services/permissions';
import { campaignSockets } from '../utils';
import { changeCampaignAsGm, gmEventRefusal, holdToSender, WAITING_TRANSACTION } from '../../services/gmNow';
import { DiceRollSchema } from '../../validators/dice';
import { ackFrom, refuseRequest } from '../ack';
import { playersToldOfRoll, storedForTold } from '../tokenRolls';
import { isRefused, NOT_IN_CAMPAIGN, oneForMember, refusalFor, roleIn, roleSince, sentOn } from '../mapAccess';

const CLEAR_GM_ONLY = 'Only the GM can clear roll history';

export function registerDiceHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * DICE.ROLL - User rolls dice
   * Validates expression, calculates result, saves to database, and broadcasts.
   * Under the per-user dice ceiling (SOCKET_CEILINGS). Answered through the
   * acknowledgement when one is passed (see ../ack.ts).
   * SECURITY: Uses server-authenticated socket.campaignId only, as it is when the roll arrives.
   */
  socket.on('dice.roll', async (data: unknown, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      const { campaignId, userId, role } = socket;
      if (!campaignId) {
        refuse(NOT_IN_CAMPAIGN);
        return;
      }
      const sender = sentOn(socket, { campaignId, role });

      // Counted before anything else is checked, so a flood of rolls that
      // would be refused (malformed, or from a spectator) is held to the
      // same ceiling and does not draw an error apiece.
      if (!withinCeiling(socket, 'dice.roll', ack)) return;

      // Spectators watch: they may talk in chat, and they may not roll.
      if (!canRollDice(role)) {
        refuse('Spectators cannot roll dice');
        return;
      }

      // TODO(play): a roll from a sheet or a roll picker made while the campaign is paused is stored and broadcast, though the Dice tab keeps a paused player's roll on their screen; a paused table should treat every roll the same way.

      // The labels are stored with the roll and sent to every member, so
      // they are bounded here (validators/dice.ts).
      const parsed = DiceRollSchema.safeParse(data);
      if (!parsed.success) {
        refuse(parsed.error.issues[0]?.message ?? 'Dice expression required');
        return;
      }
      const { expression, characterName, purpose, tokenId, mapId } = parsed.data;

      // Validate expression syntax (without rolling)
      try {
        parseDiceExpression(expression);
      } catch (error) {
        if (error instanceof DiceParserError) {
          refuse(`Invalid dice expression: ${error.message}`);
          return;
        }
        throw error;
      }

      // Roll the dice
      const rollResult = rollDice(expression);

      // Get user information
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { displayName: true },
      });

      if (!user) {
        refuse('User not found');
        return;
      }

      // SECURITY: a roll the GM makes from a token names a creature, so it goes
      // to the players who are sent that token. Where one is not, the roll is
      // a secret one, stored with who was told of it. What the page asks for
      // only adds to this. A player rolls from their own token
      // and the log names whoever rolled, so theirs is as they send it, and
      // the token it names is not looked at: no answer can tell it is there.
      //
      // This goes by the role the roll was sent with. A GM who hands the seat
      // over while it waits still rolled for a creature a player may not see.
      const asksSecret = parsed.data.secret === true;
      const fromToken = role === 'GM' && !asksSecret && tokenId !== undefined && mapId !== undefined
        ? await oneForMember(userId, () => playersToldOfRoll(campaignId, mapId, tokenId))
        : null;
      if (isRefused(fromToken)) {
        refuse(fromToken.refused);
        return;
      }
      const visibility = fromToken ? storedForTold(fromToken) : { secret: asksSecret };
      const { secret } = visibility;

      // Asked again of a member whose role or campaign changed meanwhile.
      const roleByNow = await roleSince(socket, sender);
      if (!canRollDice(roleByNow)) {
        refuse(refusalFor(roleByNow, 'Spectators cannot roll dice'));
        return;
      }

      // SECURITY: Save ALL rolls to database (including secret rolls for audit)
      // Secret rolls are marked but still saved for GM oversight and dispute resolution
      const diceRoll = await prisma.$transaction(async (tx) => {
        const stored = await tx.diceRoll.create({
          data: {
            campaignId,
            userId: userId!,
            expression,
            result: rollResult.total,
            breakdown: toJson(rollResult), // Store full RollResult
            characterName: characterName || null,
            purpose: purpose || null,
            ...visibility, // What the history goes by
          },
        });
        // It waits for whoever holds the campaign or the roller's account.
        await holdToSender(tx, sender);
        return stored;
      }, WAITING_TRANSACTION);

      // A roll is not a chat message, and no second row is written for it.
      //
      // One used to be: a Message of type DICE_ROLL whose metadata repeated the
      // expression, result, breakdown, character name, purpose and secret flag
      // that the DiceRoll row above already holds. Nothing ever read it — the
      // chat panel does not listen for rolls, and the history endpoint filters
      // the type out — so the rows accumulated with no way to reach or clear
      // them, and their presence starved the chat page they were filtered from.
      //
      // The copy was also the unsafe one: `secret` lived only inside unindexed
      // metadata, where the chat query does not filter on it. The DiceRoll table
      // is the record, with `secret` as a real column and a clear-history
      // watermark. Rolls are read from there, by the Dice panel.

      // Broadcast result with role-based filtering.
      //
      // `id` and the stored `rolledAt` are sent rather than a freshly generated
      // timestamp so that a roll arriving live and the same roll replayed from
      // history identify as one entry. Without the id the client keyed rolls by
      // user and broadcast time, which no stored roll could ever match.
      const rollData = {
        id: diceRoll.id,
        userId,
        userName: user.displayName,
        characterName: characterName || null,
        expression,
        result: rollResult.total,
        breakdown: rollResult,
        purpose: purpose || null,
        timestamp: diceRoll.rolledAt.toISOString(),
        secret,
      };

      if (secret) {
        // One from a token only some players are sent is an open roll to them.
        const told = fromToken?.told ?? new Set<string>();
        const forGm = { ...rollData, ...(told.size > 0 && { heardBySome: true }) };
        // Secret roll - send to roller, while they are still at this table
        if (roleIn(socket, campaignId) !== undefined) socket.emit('dice.rolled', forGm);

        // SECURITY: Also send to GM(s) for audit/oversight
        // Follows Spirit Layer pattern: GMs see everything, players see filtered
        for (const s of await campaignSockets(io, campaignId)) {
          // The one it was made on has it: a GM who handed the seat over may be among them by now.
          if (s.id === socket.id) continue;
          const authedSocket = s as unknown as AuthenticatedSocket;
          if (authedSocket.role !== 'GM' && authedSocket.userId && told.has(authedSocket.userId)) {
            s.emit('dice.rolled', { ...rollData, secret: false });
          }
          // Every GM's page, the roller's own others too: this event lists the
          // roll there without the window the page it was made on opens.
          if (authedSocket.role === 'GM') {
            s.emit('dice.rolled.secret', {
              ...forGm,
              originalRoller: userId,
              isAuditView: true, // Flag so GM UI can style differently
            });
          }
        }
      } else {
        // Normal roll - broadcast to all campaign members
        io.to(campaignId).emit('dice.rolled', rollData);
      }
      ack?.({ ok: true, id: diceRoll.id });

      logger.debug('dice.roll', { expression, result: rollResult.total, userId, secret, campaignId });
    } catch (error) {
      const refused = gmEventRefusal(error, NOT_IN_CAMPAIGN);
      if (refused) {
        refuse(refused);
        return;
      }
      logger.error('dice.roll failed', { err: error });
      refuse(error instanceof DiceParserError ? `Dice roll failed: ${error.message}` : 'Failed to roll dice');
    }
  });

  /**
   * DICE.CLEAR_HISTORY - GM clears dice roll history (GM-only).
   */
  socket.on('dice.clearHistory', async (ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) {
        refuse('Not authenticated to a campaign');
        return;
      }
      if (!withinCeiling(socket, 'dice.clearHistory', ack)) return;

      // Who is running the game, not who owns the campaign. These are separate
      // facts — `Campaign.ownerId` never moves, while the GM seat can — and they
      // only coincide in a campaign whose creator still runs it. Reading
      // ownership here refused the actual GM after a handover and let the former
      // GM, now a player, keep clearing the panel for everyone.
      if (socket.role !== 'GM') {
        refuse(CLEAR_GM_ONLY);
        return;
      }

      // Record the clear so it survives a reload. This used to be broadcast
      // only, which was invisible while history lived in browser memory — but
      // now that the panel loads from the database, a clear that changed
      // nothing server-side would undo itself on the next refresh.
      //
      // A watermark, not a delete: secret rolls are stored deliberately for
      // audit, and clearing the panel should not destroy that record.
      const { campaignId, userId, role } = socket;
      await changeCampaignAsGm(sentOn(socket, { campaignId, role }), (tx) =>
        tx.campaign.update({ where: { id: campaignId }, data: { rollHistoryClearedAt: new Date() } }));

      // Broadcast to all campaign members (including GM)
      io.to(campaignId).emit('dice.historyCleared');
      ack?.({ ok: true });

      logger.info('dice.clearHistory', { campaignId, userId });
    } catch (error) {
      const refused = gmEventRefusal(error, CLEAR_GM_ONLY);
      if (refused) {
        refuse(refused);
        return;
      }
      logger.error('dice.clearHistory failed', { err: error });
      refuse('Failed to clear dice history');
    }
  });
}
