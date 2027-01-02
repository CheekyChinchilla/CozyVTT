# CozyVTT Database Schema

Prisma schema and migrations for CozyVTT. PostgreSQL 13 or newer (15 recommended), Prisma 7. The
command-line tools read their settings, the database address included, from
[`../prisma.config.ts`](../prisma.config.ts); the app's client connects
through the `pg` driver (`src/config/prismaClient.ts`).

## Models

The schema is in [`schema.prisma`](./schema.prisma) — 27 models grouped by domain:

**User & auth**
- `User` — accounts with optional MFA, which an administrator must turn on within 7 days unless the OpenID Connect provider asks for the second factor instead (`services/adminMfaPolicy.ts`). `oidcIssuer` and `oidcSubject` name the account at the provider that signs in as this one (the issuer in its tokens and its id for the person, unique together, both null when none does), and `passwordHash` is null for an account only the provider signs in
- `PasswordResetToken` — password reset links (1 hour) and admin invitation links (7 days), stored as the SHA-256 of the token (`services/passwordResetTokens.ts`)
- `ApiKey` — a personal API key: its owner, name, the SHA-256 of the key (never the key), its first 12 characters, its permissions, an optional expiry and when it was last used. It goes with its owner's account. `User.apiKeysEnabled` is whether an administrator has given the account keys, and `SystemSettings.apiKeysEnabled` whether the instance allows them (`services/apiKeys.ts`)
- `LoginSession` — the `session` table where `connect-pg-simple` keeps sign-ins. `@@ignore` leaves it out of the Prisma client; the session store and `services/sessionStore.ts` read and write it with SQL of their own. Its migration, `20261015032229_add_login_session_table`, uses `IF NOT EXISTS`, so on an instance whose backend already made the table it changes nothing

**Campaigns & membership**
- `Campaign` — game system (`gameSystem`, the id of an `InstalledGameSystem` row, or null for none), vibe settings, spirit-layer config, status, and whether players may draw on the map (`playersMayDraw`, default on)
- `CampaignMembership` — join table with role (`GM`, `PLAYER` or `SPECTATOR`)
- `CampaignInvitation` — pending/accepted/declined invites
- `Session` — live game sessions with full state snapshots

**Game content**
- `Character` — flexible JSON-backed character sheets, optionally bound to a campaign + game system (`gameSystem`, the id of an `InstalledGameSystem` row, or null for a Flexible sheet)
- `InstalledGameSystem` — a game system this instance knows: a row for each of the three CozyVTT ships (`builtIn`, whose sheets and rules are code in `src/game-systems/registry.ts`), and later one for each package an administrator imports (`name`, `version`, the checked `definition` and its `checksum`, the definition before the last update, and who imported it, null once that account is deleted). Its `id` is the stored value: `FIFTH_EDITION`, `FANTASY_D20` or `HORROR_D100` for a built-in. `Campaign`, `Character`, `CharacterTemplate` and `CreatureTemplate` name one in `gameSystem`, and a row cannot be deleted while any of them does. The migration that made the table inserts the built-in rows; `ensureBuiltInSystems` (`src/services/builtInSystems.ts`) inserts any that is missing before the server listens, and before the test suite runs on a database `prisma db push` laid out
- `Map` — base + spirit layer, tokens, walls, lights, fog, annotations; per-map switches for fog of war, Global Illumination and explored memory (`fogEnabled`, `globalIllumination`, `explorationEnabled`, all default on so existing maps keep their behaviour); `drawnBackground`, the colour a map drawn in CozyVTT is made in (null for one made from a picture); `gridType`, how it is laid out (`square`, `none`, `hex-rows` or `hex-columns`, `square` on every map from before the column); `distanceUnit` (`ft`, `m`, `mi` or `km`, `ft` unless set) and `distancePerCell`, how far one cell is in that unit, null on a map whose scale is the whole number in `feetPerSquare`; `imageCellSize`, the size of one cell in the picture's own pixels (null on a map whose picture is stretched across it, as on every map from before the column), with `imageOffsetX` and `imageOffsetY`, where the first whole cell starts in the picture (0 unless set)
- `MapExploration` — one player's explored cells on one map; never read when deciding which tokens to send
- `MapDrawing` — one drawing on one map (a stroke, a shape or a text label): its kind, colours, width and points in whole map pixels from the top-left, who drew it (`authorId`, null once their account is deleted) and who is sent it (`audience`, `ALL` or `GM`). It goes with its map. `layer` is `MARKUP` for everything drawn so far; `GROUND`, `pattern` and `stamp` are kept for GM-drawn map art and not accepted yet
- `CreatureTemplate` — SRD bestiary + custom creatures (campaign-scoped or global). `source` says which; `createdById` is the author, null for SRD creatures and once the author's account is deleted
- `CreatureFavorite` — GM's per-campaign starred creatures
- `TokenTemplate` — reusable token configurations copyable across campaigns
- `CharacterTemplate` — shareable starter sheets any signed-in user can copy
- `PersonalNote` — a player's own Markdown notes for one campaign. **Private to
  the author, the GM included** — every route scopes its query by the session's
  own user id, and a note that is not yours answers 404 rather than 403 so the
  response cannot confirm the id exists. Not to be confused with
  `Session.notes`, which the whole campaign reads.
- `DiceMacro` — a player's saved dice rolls for one campaign, shown as buttons in
  the dice panel. **Private to whoever saved them**, scoped and answered exactly
  the way `PersonalNote` is. The `expression` column is checked against the real
  dice parser when it is written, so a stored macro is always one that can be
  rolled — see `validators/diceMacros.ts`. `characterName` and `purpose`,
  null unless set, are the character the roll is made as when the dice panel's
  Character box is empty and what it is for; the character is free text, not a
  link to a `Character`
- `CampaignDocument` — shares a `DOCUMENT` asset with one campaign. A document
  is private to its uploader until linked; the link is what lets that
  campaign's members read it, and `canReadAsset` in `services/permissions.ts`
  is where that is decided. Deleting the campaign removes the link and keeps the
  document; deleting the asset removes every link to it
- `DocumentPicture` — one asset a plain text or Markdown document names by its
  address (`/api/assets/<kind>/<id>`), read from the first 1 MiB of its text,
  at most 200 of them, when it is uploaded, written or saved
  (`services/sharedDocumentPictures.ts`). The pictures a shared handout shows
  players, and what keeps a picture from a delete that is not forced, are read
  from here, never from the files. It goes with the document and with the
  asset it names

**Assets & messages**
- `Asset` — file metadata (the actual files live in `backend/uploads/`); scoped GLOBAL / USER / CAMPAIGN. When the uploader's account is deleted, `uploadedById` becomes null on the uploads that stay (those in a campaign or the global library, and personal ones still in use or shared into a campaign); the avatar and every other personal upload are deleted, row and file (`services/accountDeletion.ts`). `picturesReadAt` is when a document's text was last read for `DocumentPicture`; it is null on every other asset, and on a document stored before those rows were kept until a request has read it
- `Message` — chat history (player, GM, system, dice rolls, character actions, whispers). A `WHISPER` is for one member, named in `recipientId`; when that account is deleted the column becomes null and the whisper stays
- `DiceRoll` — historical dice rolls with breakdowns; `userId` becomes null when the roller's account is deleted, and the roll stays. `target` and `outcome` are for a roll made against a target: the number the total was compared with, and how it was judged (`success` or `failure`, kept as text so the list can grow). Nothing writes them yet, so both are null on every roll. `readerIds` is null on a roll that `secret` alone decides; on a GM's roll for a creature not every member was sent, it holds the user ids of the other members who were told of it, which may be none, and `secret` is true

**Platform**
- `SystemLog` — admin-visible audit log. The admin MFA rule also reads its rows: the policy's start date and each administrator's 7-day restart are lines there (`services/adminMfaPolicy.ts`)
- `SignInSettings` — singleton row for how people sign in: passwords, and the OpenID Connect provider with its client secret encrypted under `SESSION_SECRET`
- `SystemSettings` — singleton row holding instance-wide config (setup state, instance name, registration policy, whether API keys are allowed, theme and branding, campaign export size limit; upload limits come from the environment)

## Enums

| Enum | Values |
|---|---|
| `PlatformRole` | `ADMIN`, `USER` |
| `CampaignStatus` | `PREPARATION`, `ACTIVE`, `PAUSED`, `INACTIVE`, `COMPLETED`, `ARCHIVED` |
| `CampaignRole` | `GM`, `PLAYER`, `SPECTATOR` |
| `AssetType` | `MAP`, `TOKEN`, `AUDIO`, `AVATAR`, `DOCUMENT`, `OTHER` |
| `AssetScope` | `GLOBAL`, `USER`, `CAMPAIGN` |
| `MessageType` | `PLAYER`, `GM`, `SYSTEM`, `DICE_ROLL`, `CHARACTER_ACTION`, `WHISPER` |
| `LogLevel` | `INFO`, `WARNING`, `ERROR`, `CRITICAL` |
| `InvitationStatus` | `PENDING`, `ACCEPTED`, `DECLINED` |
| `DrawingAudience` | `ALL`, `GM` |
| `DrawingLayer` | `MARKUP`, `GROUND` |

The game systems are not an enum: each is a row of `InstalledGameSystem`
(above), so the list can grow without a change to a database type.
`20261113200959_add_installed_game_systems` made the table and turned the
four `gameSystem` columns from the `GameSystem` enum into text that refers to
it, every stored value kept.

Until 1.7.0 the game systems and the GM's value had other names; the
`20261112013825_name_systems_and_gm_role` migration renamed every stored
one, and gave no system to the rows of an
unreleased system that never shipped. Requests, archives, character files and
scripts that still send an old value are read through
`src/legacy/gameSystemAliases.ts`.

Note: `AssetType` includes `OTHER`, but the upload route rejects it — only MAP / TOKEN / AUDIO / AVATAR / DOCUMENT are accepted from clients. `OTHER` is reserved for future use.

## Important constraints

- **Email uniqueness** — `User.email` unique index, case-folded to lowercase before insert
- **One GM per campaign** — enforced in `routes/campaigns.ts` (the hand-over and the role route) and `services/campaignMembers.ts` (a removal or a leave never takes the GM out), not by a constraint, because the GM role is a value in the membership row. The database enforces one membership per user per campaign (`@@unique([userId, campaignId])`)
- **Cascade deletions** — deleting a campaign removes its memberships, invitations, maps (and their explored memory and drawings), sessions, messages, dice rolls, creature templates and favourites, token templates, personal notes, dice macros and document links. Its campaign-scoped assets are kept: the delete route turns each into its uploader's USER asset first, and `Asset.campaignId` is `SetNull`; the exception is the files the request names in `deleteFiles`, which it deletes when only that campaign uses them and the caller may delete them
- **Unbounded text is bounded by the validator, not the column** — `PersonalNote.content` is `TEXT`, which Postgres would let grow to a gigabyte. The 100,000-character limit lives in `validators/personalNotes.ts` so the column never has to change if it is revisited, and the list endpoint does not select the column at all
- **Soft references** — `Character.campaignId` uses `SetNull` so deleting a campaign doesn't kill the player's character
- **A game system that is named cannot be deleted** — the `gameSystem` foreign keys of `Campaign`, `Character`, `CharacterTemplate` and `CreatureTemplate` use `Restrict`, so the database refuses to delete an `InstalledGameSystem` row any of them names, and refuses a `gameSystem` that has no row (Prisma's P2003). A sheet never loses its system because the system went
- **Deleting a user** keeps their chat messages, dice rolls, the uploads that stay (see `Asset` above), their published character templates and the creatures they made, with the user column set to null. Whispers sent to them stay too, with `Message.recipientId` set to null, and so does what they drew on maps, with `MapDrawing.authorId` set to null. `Campaign.ownerId` still refuses the deletion: `services/accountDeletion.ts` passes a campaign they own to its sitting GM first, and refuses while they hold the GM seat of any campaign, owned or not, or own one with nobody in the seat. It also refuses the instance's only admin

## JSON columns

Several models use Prisma's `Json` type for flexibility:

| Model.field | Shape |
|---|---|
| `Campaign.vibeSettings` | Vibe periods with color/audio config |
| `Map.tokens` | Array of token objects (position, image, HP, conditions, stat block, etc.) |
| `Map.annotations` | Shown nowhere: members are sent it as `[]`, and new maps and imports write `[]`. The session snapshot (`captureGameState` in `services/sessionState.ts`) still copies the current map's into `Session.savedState`, which nothing reads back. A map imported from an archive by 1.5.4 or earlier can still hold up to 500 records that archive carried, which the GM's replies that return the stored row whole include. Drawings are rows of `MapDrawing`, which a campaign archive carries under each map file's `drawings` (fog is `Map.fogData`) |
| `Map.wallSegments` | Wall geometry (`WallSegment[]`) |
| `Map.lights` | Light sources (`LightSource[]`) |
| `Map.fogData` | Fog-of-war reveal state |
| `MapDrawing.points` | `[[x, y], ...]` in whole map pixels from the map's top-left corner |
| `MapExploration.explored` | One player's explored cells on one map, in the fog grid's shape; never read when deciding which tokens to send |
| `Character.data` | Per-game-system sheet (validated by Zod at the route layer) |
| `Message.metadata` | Optional context (e.g. character ID for character actions) |
| `DiceRoll.breakdown` | Full roll math — individual dice, kept/dropped, modifiers |
| `Session.savedState` | Game state snapshot for resume |
| `SystemLog.context` | Free-form context object |
| `User.preferences` | Per-user theme + font choice |
| `TokenTemplate.statBlock` | NPC stat block (`NpcStatBlock`) |
| `TokenTemplate.size`, `CreatureTemplate.size` | Footprint in squares (`{ width, height }`) |
| `TokenTemplate.hp` | `{ current, max, temp }`, or null |
| `CreatureTemplate.statBlock` | The creature's stat block |
| `CharacterTemplate.data` | A published template's sheet, validated as a character's is |
| `SystemSettings.customThemeColors` | The instance's custom theme colours |
| `InstalledGameSystem.definition`, `.previousDefinition` | An imported package as checked and stored, and as it was before its last update; null for a built-in system |

## Commands

```bash
# Generate the Prisma Client into node_modules (after schema edits)
npx prisma generate

# Create + apply a new migration in dev; it no longer generates the client,
# so run prisma generate after it
npx prisma migrate dev --name <descriptive_name>

# Apply pending migrations (production — runs automatically on container start)
npx prisma migrate deploy

# Open Prisma Studio (web UI for browsing rows)
npx prisma studio

# Drop the local dev DB and rebuild it from the migrations (DESTRUCTIVE).
# It no longer seeds or generates: run npx prisma db seed (prisma/seed.ts,
# which seeds nothing yet) and npx prisma generate after it
npx prisma migrate reset
```

## Migration strategy

- Create schema migrations with Prisma's own tooling (`prisma migrate dev`, or `prisma migrate diff` where `migrate dev` refuses to run; `docs/DEVELOPMENT.md` shows both). A migration that changes rows is written by hand in SQL, and has to be safe to run twice and safe to fail half-way: `20260417000000_migrate_light_bright_dim`, which rewrites every map's lights, and `20261015033738_creature_template_author_set_null`, which clears the author of each creature whose author's account was already deleted, and `20261112013825_name_systems_and_gm_role`, which renames the game systems and the GM's value in the enums and in stat blocks' JSON, and `20261226024835_clear_campaign_of_former_members_characters`, which takes the characters of people who are no longer in a campaign out of it, are the four so far. Never edit a migration that has shipped: a database that already ran it would no longer match the file.
- Every statement of a migration goes in one `DO $$ … END $$;` block, so a failure of any of them leaves none applied and the migration can run again from its beginning: `prisma migrate deploy` may run a generated file's statements one at a time, and an explicit `BEGIN;`/`COMMIT;` makes Prisma report a failure without its cause. `src/__tests__/migrationsUndoneAsWhole.test.ts` checks each migration after `20261112013825_name_systems_and_gm_role`, 1.7.0's last; `docs/DEVELOPMENT.md` (Running Migrations) has more.
- **Production deployments** run `npx prisma migrate deploy` on backend startup — this only applies migrations that haven't run on the target DB. It never modifies existing migration history.
- `reverse/` holds the SQL that takes a database back from a migration, where one is written: [`add_installed_game_systems.sql`](./reverse/add_installed_game_systems.sql) for `20261113200959_add_installed_game_systems`. [`../DATABASE_MIGRATIONS.md`](../DATABASE_MIGRATIONS.md) says when to run it, and why the later migrations of 1.8.0, `20261117065317_add_api_keys` and `20261203190000_add_openid_sign_in`, and `20261224223123_add_map_grid_type_and_distance`, `20261225112551_add_map_picture_placement`, `20261226024835_clear_campaign_of_former_members_characters` and `20261226050706_add_dice_roll_readers` after them, need none. Prisma does not read the folder.
- The `migrations/` directory is **tracked in git**. Every PR that touches `schema.prisma` should also commit the generated migration file alongside it.
- Migrations are forward-only. There's no `prisma migrate down`. To "revert," write a new migration that undoes the previous change.

## Security notes

- **No raw queries with user input.** The application's queries go through Prisma, and its raw SQL only as tagged `$queryRaw` and `$executeRaw` templates, which parameterize; nothing outside the tests uses the `Unsafe` forms. The exceptions are the session store (`connect-pg-simple`, with its own `pg` pool) and backup and restore (`pg_dump` and `psql`).
- **Password hashing happens at the application layer**, not the database. Argon2id; see `backend/src/services/auth.ts`.
- **MFA backup codes are hashed** with Argon2id before storage (`backend/src/utils/backupCodes.ts`). Plaintext is shown to the user exactly once, at setup or when they regenerate them.
- **Session data is stored via `express-session` + `connect-pg-simple`**, in the `session` table (`LoginSession` above). The session middleware reads and writes it and makes it if it is missing; the schema describes it so that the migrations make it and `prisma db push` keeps it. Before 1.5.3 no migration made it, so `prisma migrate dev` reported drift on a database the backend had run against and offered to reset it, and `prisma db push` offered to drop the table; on a database that has applied every migration, neither does.
- **File paths are stored relatively** (e.g. `uploads/maps/global/<uuid>.png`) while `UPLOAD_DIR` is relative, as it is by default. Path-traversal mitigation lives at the upload layer.
