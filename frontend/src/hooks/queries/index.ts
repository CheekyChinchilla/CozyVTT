// ============================================
// react-query hooks — REST resource layer
//
// Thin wrappers around the EXISTING service functions (axios instance
// and interceptors in services/api.ts are untouched). Adopted
// per-endpoint; pages migrate as they're touched.
//
// BOUNDARY RULE: react-query owns server resources fetched over REST
// (campaign lists, characters, invitations, assets, map metadata).
// Live socket-fed session state (tokens, walls, fog, lights,
// initiative) belongs to the zustand game store. CampaignContext keeps
// campaign-level metadata. Never represent the same datum in two.
//
// Hooks are suffixed with `Query` to avoid colliding with the
// CampaignContext `useCampaign()` hook.
// ============================================

import { useEffect } from 'react';
import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import campaignService from '@/services/campaign.service';
import characterService from '@/services/character.service';
import { api } from '@/services/api';
import { adminService } from '@/services/admin.service';
import { useAuth } from '@/contexts/AuthContext';
import { holdDefinition, holdListedSystems, listedSystem } from '@/game-systems/installedSystems';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { forgetGonePage } from '@/services/gonePage';
import { apiErrorStatus } from '@/utils/errors';
import { isGameSystemChanged } from '@/utils/staleCharacter';
import { canNamePackage } from '@/constants/game-systems';
import type { AssetScope, AssetType, Character, CharacterSummary, PersonalNoteSummary, User } from '@/types';

export const queryKeys = {
  campaigns: ['campaigns'] as const,
  characters: ['characters'] as const,
  pendingInvitations: ['invitations', 'pending'] as const,
  assets: (params: AssetListParams) => ['assets', params] as const,
  characterTemplates: (params: CharacterTemplateListParams) =>
    ['character-templates', params] as const,
  serverConfig: ['server-config'] as const,
  gameSystems: ['gameSystems'] as const,
  /** Every system the instance holds, with what is on each: the Admin Panel's Game Systems tab. */
  adminGameSystems: ['admin', 'gameSystems'] as const,
  /** A package's definition under the checksum the list names for it; null for a package the list leaves out. */
  gameSystemDefinition: (id: string | null, checksum: string | null) => ['gameSystemDefinition', id, checksum] as const,
  leftCampaigns: ['left-campaigns'] as const,
  leftCampaignNote: (campaignId: string, noteId: string, updatedAt: string) =>
    ['left-campaign-note', campaignId, noteId, updatedAt] as const,
};

/** An administrator who must set up two-factor authentication before the server answers anything else. */
const pastMfaDeadline = (user: User | null | undefined) =>
  !!user && !user.mfaEnabled && !!user.adminMfaDeadline && Date.parse(user.adminMfaDeadline) <= Date.now();

/**
 * Server-enforced upload limits. Changes only when the server restarts with new
 * MAX_*_SIZE_MB values, so it is cached for the session; callers fall back to
 * DEFAULT_UPLOAD_LIMITS (utils/uploadLimits.ts) while it loads or if the
 * endpoint is unavailable (e.g. an older backend).
 */
export function useServerConfigQuery() {
  return useQuery({
    queryKey: queryKeys.serverConfig,
    queryFn: () => api.getServerConfig(),
    staleTime: Infinity,
    retry: 1,
  });
}

/**
 * The game systems a new campaign or character may choose (GET
 * /api/game-systems), held in the registry's store
 * (game-systems/installedSystems.ts) as they arrive. Fetched once signed in,
 * and again whenever the page regains focus, so a package an administrator
 * imported, updated or disabled meanwhile is seen without a reload. App.tsx
 * keeps one of these mounted while signed in.
 */
export function useGameSystemsQuery() {
  const { authenticated, mustChangePassword, user } = useAuth();
  const query = useQuery({
    queryKey: queryKeys.gameSystems,
    queryFn: fetchListedSystems,
    // The server refuses it until a password an administrator gave is changed,
    // and to an administrator who has two-factor authentication still to set up.
    enabled: authenticated && !mustChangePassword && !pastMfaDeadline(user),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  // The cached list, held again after the store was emptied on signing out.
  const { data } = query;
  useEffect(() => {
    if (data) holdListedSystems(data);
  }, [data]);
  return query;
}

/** Whether the list useGameSystemsQuery keeps has never come and its last fetch failed, and how to ask again. */
export function useListedSystemsFailure(): { failed: boolean; retry: () => Promise<unknown> } {
  const { isError, data, refetch } = useQuery({ queryKey: queryKeys.gameSystems, queryFn: fetchListedSystems, enabled: false });
  return { failed: isError && data === undefined, retry: refetch };
}

/** The list of systems, fetched and held in the registry's store. */
async function fetchListedSystems() {
  const systems = await api.listGameSystems();
  holdListedSystems(systems);
  return systems;
}

/**
 * Fetches the list of systems again, and the definition of `systemId` when
 * it names a package, so the pickers and the sheets show what the server
 * has now. Resolves once the list is held, for the caller to see whether a
 * system is still offered; a list that cannot be fetched is fetched again
 * when the page regains focus.
 */
export async function refetchGameSystems(client: QueryClient, systemId: string | null | undefined): Promise<void> {
  if (canNamePackage(systemId)) void client.invalidateQueries({ queryKey: ['gameSystemDefinition', systemId] });
  try {
    await client.fetchQuery({ queryKey: queryKeys.gameSystems, queryFn: fetchListedSystems, staleTime: 0 });
  } catch {
    // Left for the next fetch: the caller shows the server's refusal either way.
  }
}

/**
 * Fetches the list of systems now and holds it, for a caller that acts on
 * whether a package is listed: true once the list is held, false when it
 * could not be fetched, so the caller says nothing about a package it does
 * not know. Asked once, with no retry, so the wait is one request.
 */
export async function fetchGameSystemsNow(client: QueryClient): Promise<boolean> {
  try {
    await client.fetchQuery({ queryKey: queryKeys.gameSystems, queryFn: fetchListedSystems, staleTime: 0, retry: false });
    return true;
  } catch {
    return false;
  }
}

/**
 * After the server refused a create, copy or template on `systemId`,
 * fetches the systems again (`refetchGameSystems`) when the system is a
 * package, which may have been disabled meanwhile (answered as a system the
 * server does not support), or when the answer was GAME_SYSTEM_CHANGED
 * (utils/staleCharacter.ts). Any other refusal is left alone. The caller
 * shows the server's message.
 */
export async function refetchGameSystemsAfterRefusal(client: QueryClient, err: unknown, systemId: string | null | undefined): Promise<void> {
  if (isGameSystemChanged(err) || canNamePackage(systemId)) await refetchGameSystems(client, systemId);
}

/**
 * Every system the instance holds (GET /api/admin/game-systems), with how
 * many campaigns, characters, templates and creatures are on each. For the
 * Admin Panel's Game Systems tab; fetched again after each change made there
 * (`refetchAfterGameSystemChange`).
 */
export function useAdminGameSystemsQuery() {
  return useQuery({
    queryKey: queryKeys.adminGameSystems,
    queryFn: () => adminService.listGameSystems(),
  });
}

/**
 * After an administrator imported, updated, enabled, disabled or removed a
 * package: the tab's list, and the list every picker reads with the
 * package's definition, so this page offers what the server now does.
 */
export async function refetchAfterGameSystemChange(client: QueryClient, systemId: string): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.adminGameSystems }),
    refetchGameSystems(client, systemId),
  ]);
}

/**
 * A definition the server sent that the page cannot hold: of another id,
 * with formulas it cannot read, or under a checksum the list does not name
 * even when fetched again.
 */
export class UnreadableDefinitionError extends Error {
  constructor() {
    super('The game system could not be read.');
    this.name = 'UnreadableDefinitionError';
  }
}

/**
 * An installed package's definition (GET /api/game-systems/:id/definition),
 * held in the registry's store with its formulas read. Keyed by the checksum
 * the list names, so a package updated since is fetched again and the old
 * definition is dropped. A package the list leaves out (a disabled one) is
 * asked for by its id alone; the server answers it to those whose sheets
 * need it, and 404 to anyone else.
 *
 * A definition under another checksum than the list's is one an
 * administrator updated since the list was fetched: the list is fetched
 * again, and the definition held once the list names its checksum, under
 * the key that checksum gives. A 404 and a definition the page cannot read
 * are not tried again.
 */
export function useGameSystemDefinitionQuery(id: string | null) {
  const { authenticated } = useAuth();
  const client = useQueryClient();
  useInstalledSystems();
  const checksum = id === null ? null : listedSystem(id)?.checksum ?? null;
  return useQuery({
    queryKey: queryKeys.gameSystemDefinition(id, checksum),
    queryFn: async () => {
      if (id === null) throw new UnreadableDefinitionError();
      const reply = await api.getGameSystemDefinition(id);
      if (reply.id !== id) throw new UnreadableDefinitionError();
      const listedChecksum = listedSystem(id)?.checksum;
      if (listedChecksum !== undefined && listedChecksum !== reply.checksum) {
        // Put under the key the new checksum gives first, so the list naming it fetches it no second time.
        client.setQueryData(queryKeys.gameSystemDefinition(id, reply.checksum), reply);
        await client.fetchQuery({ queryKey: queryKeys.gameSystems, queryFn: fetchListedSystems, staleTime: 0 });
      }
      if (!holdDefinition(id, reply.checksum, reply.definition)) throw new UnreadableDefinitionError();
      return reply;
    },
    enabled: authenticated && id !== null,
    // A checksum names one definition for good; one fetched by id alone is asked for again as any list is.
    ...(checksum !== null ? { staleTime: Infinity } : {}),
    retry: (failures, error) => failures < 1 && !(error instanceof UnreadableDefinitionError) && apiErrorStatus(error) !== 404,
  });
}

export function useCampaignsQuery() {
  return useQuery({
    queryKey: queryKeys.campaigns,
    queryFn: async () => {
      const campaigns = await campaignService.getCampaigns();
      // One the person was taken out of and is in again can be opened by Back too.
      campaigns.forEach(({ id }) => forgetGonePage(`/campaigns/${id}`));
      return campaigns;
    },
  });
}

/** Campaigns the user has left that still hold their notes or dice macros. */
export function useLeftCampaignsQuery() {
  return useQuery({
    queryKey: queryKeys.leftCampaigns,
    queryFn: async () => (await api.listLeftCampaigns()).campaigns,
  });
}

/**
 * One note, with its text, from a campaign the user has left. Nobody can edit
 * it while they are out of the campaign, and the key carries its last edit, so
 * a fetched note is kept and a Download reuses it. No retry: a refusal for too
 * many requests is shown, and a retry would only add to them.
 */
export function leftCampaignNoteQuery(campaignId: string, note: Pick<PersonalNoteSummary, 'id' | 'updatedAt'>) {
  return queryOptions({
    queryKey: queryKeys.leftCampaignNote(campaignId, note.id, note.updatedAt),
    queryFn: async () => (await api.getLeftCampaignNote(campaignId, note.id)).note,
    staleTime: Infinity,
    retry: false,
  });
}

export function useCharactersQuery() {
  return useQuery({
    queryKey: queryKeys.characters,
    queryFn: () => characterService.getCharacters(),
  });
}

/** A character as the cached list holds it: without its sheet, as the server lists it. */
export function toCharacterSummary(character: Character): CharacterSummary {
  const { data: _sheet, ...summary } = character;
  return summary;
}

/**
 * Put a character the server has just stored into the cached list that the
 * Characters page and the dashboard read, then mark that list for a refetch.
 *
 * A page that saves or creates a character outside the Characters page has to
 * do this. The list is otherwise served from cache when it was fetched less
 * than 30 seconds ago, so a new character would be missing from it and a
 * renamed one would show its old name. Writing the character first covers
 * that window; the refetch then picks up anything else that changed. The list
 * holds no sheets: the Characters page fetches a character's sheet by id each
 * time it opens or exports one.
 */
export function storeCharacterInList(client: QueryClient, stored: Character): void {
  const listed = toCharacterSummary(stored);
  client.setQueryData<CharacterSummary[]>(queryKeys.characters, (list) =>
    list && (list.some((c) => c.id === stored.id)
      ? list.map((c) => (c.id === stored.id ? listed : c))
      : [listed, ...list])
  );
  void client.invalidateQueries({ queryKey: queryKeys.characters });
}

/**
 * Mark the dashboard's lists for a refetch once the user is out of a
 * campaign: the campaigns (its card goes), their characters (the ones that
 * were in it now name none) and the campaigns they have left (where its
 * notes now are). A list fetched less than 30 seconds earlier would
 * otherwise be shown from the cache, the campaign still in it.
 */
export function refreshAfterLeavingCampaign(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: queryKeys.campaigns });
  void client.invalidateQueries({ queryKey: queryKeys.characters });
  void client.invalidateQueries({ queryKey: queryKeys.leftCampaigns });
}

/**
 * The player's invitations. The dashboard has no live connection to hear one
 * arrive, so this list alone is fetched again whenever the page regains focus
 * and every minute while it is in view; the app's other queries stay still.
 */
export function usePendingInvitationsQuery() {
  return useQuery({
    queryKey: queryKeys.pendingInvitations,
    queryFn: () => api.getPendingInvitations(),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });
}

export interface AssetListParams {
  page: number;
  limit: number;
  type?: AssetType;
  scope?: AssetScope;
  /** A name in part or a tag whole, searched by the server across every page. */
  search?: string;
  /** Newest first when left out. */
  sort?: 'name' | 'size';
}

export function useAssetsQuery(params: AssetListParams) {
  return useQuery({
    queryKey: queryKeys.assets(params),
    queryFn: () => api.listAssets(params),
  });
}

export interface CharacterTemplateListParams {
  search?: string;
  /** A GameSystem value, or 'flexible' for the system-agnostic ones. */
  gameSystem?: string;
  mine?: boolean;
}

export function useCharacterTemplatesQuery(params: CharacterTemplateListParams = {}) {
  return useQuery({
    queryKey: queryKeys.characterTemplates(params),
    queryFn: () => api.listCharacterTemplates({ ...params, limit: 100 }),
  });
}
