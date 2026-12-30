# RBAC Quick Reference Guide

_Last verified against the code on 2026-10-13: the files and helpers it names exist (a backend test checks that), and every section was read against the routes and middleware except these, which were spot-checked: what a player is sent of a token, the map broadcasts, copies and exports, the atmosphere audio import and the socket room fan-out. Re-date it only after reading those the same way. The sections on drawing, whispers, leaving a campaign and the map's field lists were added since, and were read against the code again on 2026-10-31. The sections on saving over a drawn picture, a campaign's map pictures, deleting an asset as its uploader and temporary hit points were added after that, and were read against the code on 2026-11-08, as was the section on what ends a live socket. Four paragraphs were added after that: the one on the walls batch route's guard, under Campaign GM Only; the one on the email-change cap; the one on the GM making the campaign's owner a spectator; and the one on older documents in the section on deleting an asset as its uploader. All four were read against the code on 2026-11-10, as was the sentence on a refused `authenticate` under Membership changes under open sockets. 1.8.0's sections, the API keys, the game system packages and their removal, and the paragraphs on the values versions before 1.7.0 used, were read against the code on 2026-11-30._

## Middleware Cheat Sheet

### Before the route guards

`createApp` (`app.ts`) puts every `/api` request through these gates before a
router sees it, in this order (see `docs/ARCHITECTURE.md`, Request Flow):

1. The origin check: `403` for a change a browser sent from another site (`middleware/originCheck.ts`)
2. The null-character check: `400` for a request whose body, path or query string holds U+0000, the password fields of the routes that read one excepted (`middleware/nulCharacter.ts`)
3. The restore gate: `503` while a restore replaces the database (`middleware/restoreGate.ts`)
4. The session lookup
5. The setup gate: until setup has run, `403` "Setup Required" for everything but `/health` and `/api/setup/*`; `POST /api/setup/init` also asks for the setup token (`middleware/setup.ts`, `routes/setup.ts`)
6. The general rate limiter: `429` past `RATE_LIMIT_MAX_REQUESTS` a minute per address, an IPv6 address counted by its /56 network
7. The API key check (`middleware/apiKeys.ts`): a request that sends `X-API-Key` skipped the session lookup in step 4, and here becomes the key's owner or is refused (403 "API keys are turned off on this server" while **Allow API Keys** is off, before any key is looked up; 401 for a key that does not exist or has expired, and 429 in place of the 401 once one address has sent 20 such keys in 15 minutes; 403 while the owner may hold no keys); see "API keys" below
8. The password-change gate (`middleware/passwordChange.ts`), then the admin MFA gate (`middleware/adminMfa.ts`); both are described below, and both apply to a key request as to its owner's sign-in

### Import Statement
```typescript
import { authenticated, adminOnly, campaignMember, campaignGM } from '../middleware/compose';
import { AuthenticatedRequest } from '../middleware/rbac';
```

### Route Protection Patterns

#### 1. Authenticated User Only
```typescript
router.get('/api/campaigns', authenticated, handler);
```

#### 2. Admin Only
```typescript
router.get('/api/campaigns/admin/all', adminOnly, handler);
```

#### 3. Campaign Member (Any Role)
```typescript
router.get('/api/campaigns/:campaignId', campaignMember, handler);
// Access: req.campaignMembership.role, req.campaignMembership.characterIds
```

#### 4. Campaign GM Only
```typescript
router.put('/api/campaigns/:campaignId', campaignGM, handler);
```

`src/routes/__tests__/campaignRoleGuards.e2e.test.ts` lists every route that
is the GM's alone and every route any member may use, and fails when a
route's guard differs from its list, so a new campaign route, or a guard
changed from `campaignGM` to `campaignMember`, needs that list changed too.
It then checks that each GM-only route refuses players and spectators (403),
and that every listed route refuses members of other campaigns (403) and
callers who are not signed in (401). A campaign route with neither guard must
decide in its handler and be named in that file.

The guards answer 403 to anyone not in the campaign whether or not it exists,
so they confirm nothing. A route that loads a record by its own id (a token
template, a creature, a character, an asset, an invitation) answers a record
the caller may not read with the same 404 and message as an id that names
nothing, and keeps 403 for one they may read but not change;
`src/routes/__tests__/unreadableRecords.e2e.test.ts` holds each of them to
that.

A map's walls, lights and fog are written by the GM alone: every route under
`.../maps/:id/walls`, `.../lights` and `.../fog` but the `GET`s of walls and
lights runs `campaignGM`, `POST .../maps/:id/walls/batch` (many walls in one
request, as Mapmaker's Save sends a room's) among them. A player changes a
wall only by opening or closing a door with `wall:update` (below).

#### Characters in a campaign
Any member may read a character assigned to the campaign, and the GM may edit
it, only while its owner is still a member (`mayReadCharacter` and
`ownerStillIn` in `utils/characterCampaign.ts`); anyone else is answered 404.
Removing a member, or their leaving, takes their characters out of the
campaign in the same transaction; a character left naming a campaign by a
removal from before that is its owner's alone, and its saves are not sent to
that campaign. The socket's hit point, temporary hit point and hit dice
events (`character.hp.update`, `character.hp.temporary`,
`character.hitdice.spend`) ask the same (`characterInCampaign` in
`utils/characterCampaign.ts`), through one check they share
(`characterToChange` in `websocket/handlers/characters.ts`): the character's
owner, or the GM.

Only the owner assigns a character to a campaign (`POST
/api/characters/:id/assign` with a `campaignId`). The owner, or the GM of the
campaign the character is in while its owner is still a member, may take it out
of that campaign (the same route with `campaignId` null); it stays with its
owner. A character left naming a campaign its owner is no longer in is its
owner's alone, here as for reading and editing it.

The top-level keys of a sheet that its game system's rules list in
`gmOnlyFields` belong to the GM of the character's campaign, who alone
reads and writes them, and the owner only when they are that GM; a character
in no campaign has no GM (`utils/gmNotes.ts`). Of the systems CozyVTT ships,
a `HORROR_D100` sheet has one, its `notes`, which the editor calls GM's Notes;
the rule holds for every key a system lists. Every reply that carries a sheet, and
`character.updated`, passes it through `characterForReader`, which leaves each
of them out for anyone else. A save by anyone else keeps them as stored
(`sheetKeepingGmNotes`), and a create by anyone but the GM drops
them. They are cleared when the character enters another campaign, by
`POST /api/characters/:id/assign` or by accepting an invitation with it, and
a copy has none. A template is stored and sent without them, whoever saves it.

A game system package marks parts of its sheet `gmOnly`, and each stored one
is such a key. What the table reads of a package character never reads one:
the package reader refuses a package whose name field, hit points or
initiative, or a roll or formula on a part everyone sees, reads a part for the
GM only. So the roster's hit points, `character.hp.updated`,
`initiative.state` and the dice log carry nothing of them, and the page sends
a roll of such a part as a secret roll, which reaches the roller and the GM
alone. A GM-only computed field is neither stored nor sent: the page works it
out for the GM from the sheet and the package, which every reader holds, so
one that reads only open parts is kept from players by the page alone.

A package sheet's values no longer on the sheet (its `retired` record) follow
the same rules: a value of a part only the GM read is marked `gmOnly` and sent
to the GM alone. Discarding an entry, `DELETE /api/characters/:id/retired/:partId`,
is for whoever may save the sheet: its owner (not as a spectator) and the GM
of its campaign. The owner's discard leaves the values only the GM read; the
GM's takes the whole entry. `DELETE /api/character-templates/:id/retired/:partId`
is for whoever may edit the template (its author, an admin, a template
editor), and takes the whole entry: a template keeps no value of the GM's.
Anyone else, and an entry not kept, is answered `404` alike, so nobody learns
that an entry is there.

A character of an installed game system the registry does not hold
(`systemIsHeld`) has no list of such keys, so its sheet is sent to the GM of
its campaign alone and empty to anyone else, the owner included, and a
template of one is sent empty to everyone. Nobody, the GM included, saves,
copies or validates such a sheet, creates a character of that system, or
brings one into a campaign: each is answered `503`. Taking it out of its
campaign and changing its name or picture work as for any character.

#### 5. Campaign GM or Player (Excludes Spectators)
No route guard refuses spectators alone. Where spectators are refused, the
handler does it: `dice.roll` (socket) through `canRollDice`, token control
through `canControlToken`, drawing and erasing through `canDraw` and
`canEraseDrawing` (see [Who may draw on a map](#who-may-draw-on-a-map)), and
doors through `canToggleDoor` (`wall:update`: the GM may change any wall; a player
may open or close an unlocked door and nothing else, the segment's position
and size they send being ignored, on a lit map only a door one of their
tokens can see, and under manual fog only one beside a square revealed to
them, or the answer is "You cannot see that door"). Anyone but the
GM is sent a locked door as `door-closed`, and of the lights only those that
light ground one of their own tokens sees on a lit map, out of the fog
(`lightsSentTo`).
Chat is a socket event (`chat.message`)
and spectators may send it, whispers included (see
[Who may read a whisper](#who-may-read-a-whisper)). `character.hp.update`, `character.hp.temporary`,
`character.hitdice.spend` and `PUT /api/characters/:id` refuse a spectator outright, even for a
character they own, because a token bound to it follows the sheet on every
screen. The token-image sync that route runs repaints tokens only where the
editor may: the owner's change reaches the tokens of the character in every
campaign the owner is a player or the GM of, and a GM's change to a player's
character reaches only the campaigns that GM runs. An owner who has left a
campaign, or was removed from it, changes nothing there: the save succeeds, and
the tokens left on its maps keep their picture. This is asked again once the save
has each map's lock. `controlledBy` may only name a player
(`canHoldTokens`): a token cannot be created for or handed to a spectator, a
spectator's character is placed with no controller, and what a spectator is
sent never treats a token as theirs (`viewerIdFor` in `utils/spirit-layer.ts`),
nor does crossing into the spirit realm, which `getSpiritVisibility` counts
for players only.

---

## Permission Helper Functions

### Import Statement
```typescript
import {
  canControlToken,
  canMoveTokensNow,
  canReadMap,
  canDraw,
  canEraseDrawing,
  drawingSentTo,
  canDeleteCampaign,
  canTransferGM,
  canRollDice,
  whisperRecipient,
  // ... other helpers
} from '../services/permissions';
```

### Common Patterns

#### Who may edit a character

`PUT /api/characters/:id` decides this in the route (`routes/characters.ts`), from the
character's own campaign, never from one the caller sends:

1. Load the character, then the caller's membership in **the character's** `campaignId`.
2. A spectator is refused outright, even for a character they own.
3. Otherwise the owner may edit, and so may the GM of that campaign, but only while the
   owner is still a member (`ownerStillIn`). A platform admin has no right here of their own.

#### Who may act on a token

```typescript
// The GM; a player the token names in controlledBy; never a spectator.
if (!canControlToken(role, token.controlledBy, userId)) {
  return res.status(403).json({ error: 'Forbidden' });
}
```

`canControlToken` is synchronous and takes the role you already hold (from
`req.campaignMembership` or `socket.role`). It is the one rule for
`PUT /api/campaigns/:campaignId/maps/:id/tokens/:tokenId` and for the three
`token.move*` socket events, so the two channels cannot disagree. Beside it,
`canMoveTokensNow(role, campaign.status)` holds a player's move while the
session is paused or has ended (`PAUSED`, `INACTIVE`), on the same four paths,
and their turn (`rotation`) on the REST one; the GM moves and turns tokens at
any time. A player's `conditions` are not held.

Find the token a request names with `tokenNamed(map, role, userId, tokenId)`
(`utils/spirit-layer.ts`) first. It gives a player or a spectator only a token
they control or are sent, so a hidden one, or one under the fog, answers as an
id that names nothing (404, or `error` with "Token not found").
`canControlToken` then refuses one they are sent and do not control.

A change of a map waits for the ones ahead of it, so the role read as it
arrived is read again under the map's lock (`roleNow` in
`websocket/mapAccess.ts`), and the lower of the two decides. A new write of a
map gets this by going through `withMapLockedFor` (a socket event) or
`withMapsLockedForGm` (a route in `routes/maps.ts`). A new row waits too, for
its campaign's, so whoever writes one is asked once it is written: a GM's with
`writeAsGm`, a member's note or macro with `writeAsMember` (both in
`services/gmNow.ts`), a roll with `storeRoll` (`websocket/tokenRolls.ts`) and a
message in its handler.

After a wait of more than a second both ask whether the sender is signed in
still, and refuse the change otherwise. A socket event's sender is made by
`sentOn` before the handler's first `await`, and `roleNow` and `roleSince` read
their session. The connection is not asked, since the last move of a player who
closed the tab is made. Where the session store cannot be read, the change is
refused.

The spectator clause matters: `controlledBy` is set once and is not cleared when
someone is demoted, so a spectator can still hold a token from their time as a player.
Such a token is nobody's for what the spectator is sent, too: the
per-recipient filters ask `viewerIdFor(role, userId)`, which is undefined for
anyone but a player, so they get no hit points, darkvision or obscured
identity from it and no sight on a lit map.

`controlledBy` is the whole of what makes a token a player's, on the server
and in the client alike; a token bound to one of their characters is not theirs
by that alone. A token created with a `characterId` and no `controlledBy` is
given the character's owner as controller, provided the character belongs to
the campaign and its owner is a `PLAYER` member of it (`canHoldTokens`). A
character owned by the GM or a spectator gives its token no controller.

#### Who may draw on a map

```typescript
// The GM always; a player while Players may draw is on and the session is
// live; never a spectator. Read under the map's lock, with the map.
if (!canDraw(role, map.campaign)) return { refused: drawRefusal(role, map.campaign) };
// The GM any drawing; a player their own; never a spectator.
if (!canEraseDrawing(role, userId, drawing)) return { refused: eraseRefusal(role) };
```

The drawing rules live in `utils/drawingRules.ts`, a file kept byte for byte
identical in the frontend (`visionParity.test.ts`), so the draw tool offers
what the server takes; `services/permissions.ts` re-exports them, and
`canMoveTokensNow` asks the same `sessionLetsPlayersAct` for the pause.

- `canDraw(role, { status, playersMayDraw })` decides `drawing:add` and
  `drawing:preview`, the laser pointer included: the GM always; a `PLAYER`
  while the campaign's **Players may draw** is on and the session is not
  paused or ended (`PAUSED`, `INACTIVE`), the move rule's statuses; nobody
  else. `canMoveTokensNow` alone lets a spectator through, which is why
  `canDraw` tests the role itself. `drawRefusal` gives the reason.
- `canDrawOnLayer(role, layer)`: the ground layer is the GM's. The validators
  take only the markup layer so far, so nothing reaches it yet.
- `canEraseDrawing(role, userId, drawing)` decides `drawing:remove` and
  `drawing:clear_mine`: the GM any drawing, one whose author's account is
  gone included; a `PLAYER` their own whose `audience` is `ALL`, at any
  time, a pause or the setting being off included; a spectator none, their
  own from before a demotion included. A drawing for the GM alone goes with
  the seat: a GM who hands it over, or has it taken by the owner or an
  administrator, keeps no way to erase the ones they wrote in it, and
  `drawing:clear_mine` leaves them as `drawing:remove` does. `drawing:clear`,
  every drawing on a layer or, with `authorId`, one member's, is the GM's
  alone.
- `drawingSentTo(role, drawing)` decides every send: the GM every drawing,
  anyone else those whose `audience` is `ALL`. A player's drawing is stored
  with `audience` `ALL` whatever they send, and their preview frames go to
  everyone. A drawing the sender is not sent is answered `Drawing not found`
  by `drawing:remove`, as an id that names nothing is.

Every drawing write runs under `withMapsLocked([mapId])` and reads the map,
its campaign's status, `playersMayDraw` and `currentMapId` there; the author
is `socket.userId`, never a field of the payload. **A new drawing event asks
these rules, and sends through `drawingSentTo`.**

#### Who may read a whisper

```typescript
// Any current member but the sender; null for anyone else. Asked again, with
// the transaction, once the whisper is written.
const recipient = await whisperRecipient(campaignId, socket.userId, recipientId);
if (!recipient) return refuse(WHISPER_RECIPIENT_REFUSAL);
```

A whisper is a chat message with a `recipientId`. Whoever may chat may send
one, spectators included, to any current member of the campaign but
themselves (`whisperRecipient`, a membership read; the handler refuses a
whisper to oneself first, with `WHISPER_SELF_REFUSAL`). It is stored as type
`WHISPER` with the recipient, and two people read it: its sender and its
recipient. The GM is not copied, and reads a whisper only when they are one
of the two.

Both ways a whisper is read keep to that. `chat.message` sends it to the
sender's and the recipient's sockets in the campaign (`handlers/chat.ts`),
never through a user's own room, which spans every campaign they have open.
`GET /api/campaigns/:campaignId/messages` returns it only to a reader who
sent it or is its recipient, a condition under `AND` beside the cursor's.
The type is what makes a message private: when the recipient's account is
deleted `recipientId` becomes null, and the whisper stays its sender's alone.

Whispers are stored like all chat, so whoever runs the server, and anyone
with a backup of its database, can read them.

#### Which token fields a player may change

`PUT /api/campaigns/:campaignId/maps/:id/tokens/:tokenId` is mounted on
`campaignMember`, so the route guard alone does **not** decide this. A player who
controls the token may change only where it is and what it is doing:

| A player controlling the token may set | Everything else is GM-only |
|---|---|
| `position`, `rotation`, `conditions` | `hp`, `showHpBar`, `notes`, `initiative`, `type`, `disposition`, `visible`, `name`, `imageUrl`, `layer`, `controlledBy`, `displayMode`, `statBlock`, `creatureTemplateId`, `metadata`, `sightRadius`, `size`, `obscured` |

`size` and `sightRadius` are GM-only because both decide what the server sends
that player: a token always sees half its own footprint, so a player who could
enlarge their token would enlarge their sight.

The GM-only list is `restrictedFields` in `routes/maps.ts`. **Adding a token field
means adding it there too** unless a player is meant to write it — the list is
deny-based, so a new field is player-writable by default. That is how `metadata`
came to be writable by any campaign member: it was added to the token shape and
never added to the list.

#### Which token fields a player is sent

What a player *receives* of a token is decided on the server too, in
`tokenForRecipient` (`utils/spirit-layer.ts`), which every send to a non-GM
goes through: the map fetch, the token update's reply, `map.changed`,
`token:appeared` and the initiative order (`initiative.state`). The client
has display rules for some of these, but a display rule protects nothing,
since whatever reaches the browser can be read there.

| Sent to a player | Only when |
|---|---|
| `notes`, `statBlock` | never |
| `hp` | the player controls the token, or its `showHpBar` is on |
| `sightRadius`, `creatureTemplateId` | the player controls the token |
| the identity of an `obscured` token: name, picture, conditions, metadata, HP, disposition, character and template links, controller, kind, facing, initiative and display mode (`utils/tokenMask.ts` builds the masked token from a list of what may be known) | the player controls the token |
| any of a token's fields, on a map with fog of war on | the square its centre is in is revealed, or the player controls it |
| any of a token's fields, on a map with lighting on | it is in the sight of a token the player controls, or the player controls it (with fog on too, both rows must allow it) |
| everything else on a token they may see at all | always |
| a token's move events (`token.move.start`, `token.moved`, `token:appeared`) | the map fetch would send them the token where the event puts it (visible, on a plane they can see, in their sight and out of the fog) |

The initiative order goes by the fog and not by the light.
`initiative.state` lists every combatant on the map the campaign is showing
that is neither hidden, on the other plane nor under the fog, the player's own
apart, one out of the player's sight on a lit map too, with its id, name,
picture, type, disposition, initiative and hit points as the other rows allow
them; only its `characterId` is `null` there. The dice log's entry for an
initiative roll names such a one as well. A roll for a combatant some member's
order leaves off is secret: the GM's goes to those whose order has it too, and a
player's to the player and the GM. A member whose order lists nobody is sent the
state of no fight.

Any other roll the GM makes from a token (`dice.roll` with its `tokenId` and
`mapId`) reaches the members who are sent the token, or whose order lists it
(`playersToldOfRoll` in `websocket/tokenRolls.ts`). It is stored as an open roll
only where that is all of them, or, in a campaign with no player or spectator,
where one with no token there would hear it. The page's own `secret` adds to
this and never replaces it.

A roll the GM makes for a creature that is not told to all of them, an
initiative roll included, is stored with the ids of those who are
(`storedForTold`, `DiceRoll.readerIds`).
`GET /api/campaigns/:campaignId/dice-rolls` gives it to them and to whoever has
the GM role when it is asked: not to someone shown the creature later, nor to
its roller once they are no longer the GM. Every other roll goes by `secret`
alone. No answer holds the ids.

`fogData` on a map is GM-only likewise (`filterMapData`), and so is `updatedAt`,
which moves with every change of what a player is not sent; `spiritLayerUrl` goes
to a player only while they can see the spirit layer (crossed over, or the GM
has revealed it to everyone), and the campaign overview blanks it on the same
rule. **A new token field a player must not read goes into
`tokenForRecipient`**, for the same reason a new field a player must not
write goes into `restrictedFields`.

The map itself is built from lists the same way. `filterMapData` sends each
member the columns in `MAP_FIELDS_SENT_TO_EVERYONE` as stored, sends the GM
those in `MAP_FIELDS_FOR_THE_GM` too, decides each column in
`MAP_FIELDS_DECIDED_PER_RECIPIENT` for them (tokens, walls, lights, fog, the
spirit layer, and the annotations, which members get as an empty list), and
sends nothing else. Four replies only the GM receives return the
stored row whole: `POST /maps`, `POST /maps/import-uvtt`, `PUT /maps/:id` and
`POST /maps/:id/tokens`. **A new map column goes into one of the four lists in
`spirit-layer.ts`**, `MAP_FIELDS_NEVER_SENT` being the fourth; the suite fails
until it is in one (`keepInStep.test.ts`).

#### Check Campaign Deletion Permission
```typescript
const canDelete = await canDeleteCampaign(userId, campaignId, platformRole);

if (!canDelete) {
  return res.status(403).json({ error: 'Forbidden', message: 'Only the campaign owner or admin can delete this campaign' });
}
```

---

## Request Type for TypeScript

### AuthenticatedRequest
```typescript
import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/rbac';

router.get('/:campaignId', campaignMember, async (req: AuthenticatedRequest, res: Response) => {
  // Type-safe access
  const userId = req.session.userId!;
  const role = req.campaignMembership!.role;
  const characterIds = req.campaignMembership!.characterIds;
  const campaignId = req.campaignMembership!.campaignId;
});
```

---

## Response Status Codes

| Code | Meaning | When to Use |
|------|---------|-------------|
| 401 | Unauthorized | User not logged in |
| 403 | Forbidden | User logged in but lacks permission, for a record they may read |
| 404 | Not Found | Resource doesn't exist, or the caller may not read it (see below) |
| 400 | Bad Request | Invalid input data |
| 409 | Conflict | The request conflicts with what is stored now: the last admin, a GM seat that stops an account deletion, the owner or the GM asking to leave their campaign, an asset still in use, a character changed since it was loaded, an email address already taken, a backup, restore or SRD import already running, a fog operation while fog is off, a game system package changed while a write on it was being saved (`code: 'GAME_SYSTEM_CHANGED'`), something on a game system "being saved right now", a package already installed, built in, or with no earlier version to restore, and a package update, restore, removal or their preview that ran past its time or was refused |
| 429 | Too Many Requests | A rate limit: the general `/api` limiter or a route's own; or the sender has too many changes waiting already |
| 500 | Internal Server Error | Unexpected error |
| 503 | Service Unavailable | A restore is replacing the database (the restore gate), or has replaced the one a change was asked of; a change waited too long for what someone else has, or too many wait already; a restore could not ask again who sent it; more passwords are being checked than may wait; email is needed and SMTP is not set up, a Universal VTT import could not start or finish in time, or a sheet is on a game system package the server could not load ("This game system is not available on this server right now.") |

---

## Common Middleware Combinations

### Pattern 1: Simple Authenticated Route
```typescript
router.get('/api/resource', authenticated, handler);
```

### Pattern 2: Admin-Only Route
```typescript
router.delete('/api/admin/resource', adminOnly, handler);
```

### Pattern 3: Campaign Member Route
```typescript
router.get('/api/campaigns/:campaignId/data', campaignMember, handler);
```

### Pattern 4: GM-Only Campaign Route
```typescript
router.post('/api/campaigns/:campaignId/maps', campaignGM, handler);
```

### Pattern 5: Complex Permission Check
When the rule depends on the record, load it first and take the campaign from the record, never from the request. A record the caller may not read at all is answered exactly as one that does not exist, so no reply confirms that an id is real; `403` is for a record they may read but not change:
```typescript
router.put('/api/characters/:id', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.session.userId!;
  const character = await prisma.character.findUnique({ where: { id: req.params.id } });
  if (!character || !(await mayReadCharacter(character, userId))) {
    return res.status(404).json({ error: 'Not Found', message: 'Character not found' });
  }

  // The caller's role in the character's own campaign
  const membership = character.campaignId
    ? await prisma.campaignMembership.findUnique({
        where: { userId_campaignId: { userId, campaignId: character.campaignId } },
      })
    : null;
  if (membership?.role === 'SPECTATOR') {
    return res.status(403).json({ error: 'Forbidden', message: 'Spectators cannot edit a character in this campaign' });
  }
  const allowed =
    character.userId === userId ||
    (membership?.role === 'GM' && character.campaignId !== null && (await ownerStillIn(character.userId, character.campaignId)));
  if (!allowed) {
    return res.status(403).json({ error: 'Forbidden', message: 'You do not have permission to edit this character' });
  }

  // ... proceed with update
});
```

---

## Per-user permission flags

Five booleans on `User` gate things the role system does not. `globalAssetManager`,
`templateEditor` and `apiKeysEnabled` are not carried in the session, so each is read from the
database at the point of use; do not assume `req.session` knows about them.
`mustChangePassword` is copied into the session at sign-in and the gate trusts
that copy (it reads the database only for a session from before the field
existed), and `isApproved` is read at sign-in only.

| Flag | Default | What it gates |
|---|---|---|
| `globalAssetManager` | `false` | Placing an asset at GLOBAL scope (an upload, `POST /api/assets/documents`, a move to GLOBAL): a platform ADMIN or a user with the flag (`canPlaceAssetAtScope`). Deleting a global asset, moving it out of the library or rewriting a global document: an ADMIN, or its uploader while they keep the flag (`mayChangeAsset`, `services/permissions.ts`). |
| `templateEditor` | `false` | Editing and deleting other people's shared character sheets (`PUT` and `DELETE /api/character-templates/:id`). Any signed-in user may publish one and edit or delete their own. Checked in `routes/characterTemplates.ts` (`canModifyTemplate`), as the request arrives and again as the change is made; platform ADMIN also passes. |
| `mustChangePassword` | `false` | When true, **every** endpoint returns 403 with `code: PASSWORD_CHANGE_REQUIRED` except `POST /api/auth/change-password`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/ping`, `GET /api/auth/appearance` and `GET /api/config`. WebSocket connections are refused on the same basis. Set when an admin creates an account or resets a password. |
| `isApproved` | `true` | Sign-in. An unapproved account authenticates but is refused at `routes/auth.ts`. New registrations are created unapproved when the instance requires approval. |
| `apiKeysEnabled` | `false` | Making and using personal API keys (`accountMayHoldKeys`, `services/apiKeys.ts`), read on every key request; a platform ADMIN holds keys regardless. Only an admin's signed-in session may change it. |

## API keys

A request with `X-API-Key` is the key's owner, with the owner's role as it is
now, narrowed to the key's permissions: every guard and check below runs for it
as for the owner's own sign-in. Once the gate has placed a route outside the
administration permissions, it sets the request's `req.session.platformRole`
to `USER` for that request alone, so an administrator's key acts there as an
ordinary user's; `requireAdminMfa` runs before the gate and still sees the real
role. The account grants are not touched: `globalAssetManager` and
`templateEditor` are read from the database where they are used, so a key
carries its owner's grants, including ones given after it was made. A key for
a bot on an account with `templateEditor` can rewrite or delete shared
templates, and an administrator granting either gives it to that account's
existing keys; `apiKeys.e2e.test.ts` pins this. Code that decides an administrator's power reads the role from the
session (`canPlaceAssetAtScope` takes it from its caller). A change of a file
reads the account's own role as well and needs both (`isAdminNow` in
`services/gmNow.ts`), so a key gains nothing there. On top of that, the route gate in
`middleware/apiKeys.ts` places each route under one permission
(`ROUTE_RULES` in `services/apiKeyPermissions.ts`) and refuses a key without
the level it needs (Read for `GET` and for the two import checks marked
`readOnly`, `POST /api/campaigns/import/preview` and `.../import/system-check`,
which store nothing; Read and Write otherwise), and refuses
every route no rule names. A route a key may use is named by its own method and
path; only an exclusion may cover a whole prefix. A new route therefore answers
403 to every key until someone adds its rule.
`src/routes/__tests__/apiKeyRoutes.e2e.test.ts` pins every route's permission
and level, or its exclusion, in `PLACEMENTS`, and fails for a new route until
its line is added there, and for a changed rule until its line is changed.

Never with a key, whatever it holds: `/api/auth/*`, `/api/setup/*`,
`/api/api-keys/*` (whose router also refuses a key itself), `/api/config`,
`/health`, `/api/admin/users/*`, `POST /api/users/:id/reset-password`,
`POST /api/users/:id/send-reset-link`, `POST /api/admin/backups/restore`,
`GET /api/admin/backups/:filename/download` (a backup holds every password
hash), every `/api/admin/game-systems` route, `POST /api/campaigns/import/game-system`,
and the discards `DELETE /api/characters/:id/retired/:partId` and
`DELETE /api/character-templates/:id/retired/:partId`. The administration
permissions are read only: `PUT /api/admin/settings`, `POST /api/admin/smtp/test`,
`POST /api/admin/backups`, `DELETE /api/admin/backups/:filename`,
`DELETE /api/admin/orphaned-files` and `DELETE /api/users/:id` are excluded too,
and the route test fails if a route under an administration permission needs
more than Read. So are `DELETE /api/campaigns/:campaignId`, its
`GET /api/campaigns/:campaignId/deletion-files` preview, and the GM hand-over
`PUT /api/campaigns/:campaignId/gm` (and `/dm`): a person signs in for those. `*` floors only the permissions marked `inEverything` in `PERMISSIONS`, never an administration one or an unknown id; a permission added later reaches existing `*` keys only if it is marked so.

A route a key may use that also holds a change only a person may make calls
`assertSignedInSession(req, res)` before making it, and returns if that
answered. Today: in `PUT /api/users/:id`, a change of email address,
`platformRole`, `globalAssetManager`, `templateEditor` or `apiKeysEnabled`;
in `PUT /api/admin/settings` (excluded for keys, so a second lock), a change
of `allowRegistration`, `requireAdminApproval` or `apiKeysEnabled`. Sending the stored value is no
change, so a key may save a whole form back.

Router-level middleware (`router.use`) runs before the gate, so a router puts
only guards there; the route test checks it.

## Reading a map: the current one

`canReadMap(role, mapId, campaign.currentMapId)` in `services/permissions.ts`:
the GM may read any map of the campaign; a player or spectator only the one the
campaign is showing. It gates `GET /api/campaigns/:campaignId/maps` (a player's
list holds the current map alone), `GET .../maps/:id` and its `walls` and
`lights` (404 for any other map), the `maps` array of
`GET /api/campaigns/:campaignId`, `GET .../maps/:id/drawings` (404), and the
`walls:request`, `lights:request`, `fog:request_state`, `exploration:request`
and `drawings:request` socket events (answered with nothing). It gates writes
too: a player's `PUT .../maps/:id/tokens/:tokenId`
(404), `token.move.start`, `token.move` and `token.move.end`, a door
toggled with `wall:update`, `exploration:reveal`, `initiative.roll` and the
drawing events (answered with `error`, frames dropped) all refuse
any map but the current one, even a token the player controls on it. And it
gates what is broadcast: a map's live wall, light, fog, settings, drawing and
explored-memory-reset events go through `tellingChange` and `tellMap` in
`websocket/shared.ts`, and its pings through `emitToMapReaders` in
`websocket/utils.ts`, which send
them to the whole campaign for the current map and to the GM's sockets for any
other (`drawing:previewed` applies the same rule in its own loop, which skips
the sender's socket). A map the GM has prepared but not
switched to is therefore the GM's alone, tokens left visible on it included.

## Deleting an asset, or moving it out: the uploader's own uses only

Whoever may change an asset (`mayChangeAsset`) may delete it
(`DELETE /api/assets/:id`) or move it out of its scope
(`PATCH /api/assets/:id/scope`), with one narrowing (`mayRemoveAsset`,
`services/assetRemoval.ts`): a campaign asset's uploader who does not run the
campaign may do either only while nothing but their own things use it, their
characters, the tokens they control (`controlledBy`) and the documents they
wrote (`usedByOthersThan` in `services/assetUsage.ts`). Anything else using it
makes it the campaign's GM's alone, so a GM who handed the seat over cannot,
as a player, delete a picture the new GM's maps use, `force=true` or not. The
campaign's GM and a platform admin are not narrowed, and editing a document's
text stays with `mayChangeAsset`.

A document counts by what was read from its text and kept. The ones not read
yet (those stored before 1.6.0, and one whose last save did not finish) are read
a few at a time as the table plays, so for that uploader the check first reads the campaign's other members' unread documents
(`readUnreadDocumentsBy` in `services/sharedDocumentPictures.ts`), at most
`MAX_UNREAD_DOCUMENTS_READ_FOR_REMOVAL` (100) a request, and refuses with 403
while any is still unread: past the cap, being read by another request, held
by someone's change of it or of an asset it names (it asks for a quarter of a
second), or with a file that could not be read. Such a file is tried again by every
request, so it keeps the asset the campaign's GM's until it can be read. Once
none is left unread the uses are looked at again, since any request may have
read one in the meantime.

## Reading an asset: access follows use

Putting an asset *into* a campaign's library, by uploading at CAMPAIGN scope or
by moving one there (`PATCH /api/assets/:id/scope`), is the GM's
(`canPlaceAssetAtScope`); a player may add token art, since they upload their
own character's, and a spectator adds nothing. Every route that stores a
reference to an asset checks it with `canReferenceAsset` first: map create and
update (image and spirit layer), token create and update, token and creature
templates, and a character's `tokenImageUrl`. So pointing at an asset never
grants the right to read it. A map's picture and spirit layer must also be
an asset uploaded as a map picture (`isMapPicture`, asked by the map routes
after `canReferenceAsset`). A token's, a token template's, a creature's, a
character's and a character template's picture must likewise be an asset
uploaded as a token picture (`isTokenPicture`, asked after
`canReferenceAsset`, so a picture the caller may not read answers 403 before
its type is looked at). The address a record already stores passes on that
record's own update, but every copy is held to the rule, so copying an older
record whose picture is not a token picture (Duplicate, Save as Template,
placing it from a template, a creature or a character, a character made from
a character template, a template copied to another campaign) answers 400.
An update may send back the address already
stored even if it can no longer be read, and an address naming an asset that
does not exist is accepted, since it grants nothing. So is a picture a record
of the same campaign already stores (a copy: Duplicate, Save as Template,
placing from a template), since the read grant turns on a reference existing
in the campaign and another one there grants no one anything; a copy into a
different campaign is checked in full. The check never counts a
platform admin's right to read any file: a stored reference shows the asset
to the whole table, so an admin who is a campaign's GM may reference only what
they could read as that GM. An address on this server must be exactly an
asset's own (`/api/assets/<kind>/<id>`): any other same-origin path is
refused (but for a map picture's `?v=<digits>` version, which names the same
asset), since every viewer's browser would request it with their own
session, and because an address the check read as naming nothing was read
differently by the exports. The campaign export and a map's UVTT export
include only the asset files their caller may read. A map's use counts
for a player only while it is the campaign's current map (`canReadMap`): the
artwork and token art of a prepared map stay the GM's until they switch to it.
On the current map a token's picture counts for a player or a spectator only
while they are sent a token that has it (`tokensAndLightsSentTo`), or their initiative
order lists one (`listedInOrder`); one a drag's frame has just given them may
be fetched for ten minutes more (`utils/carriedPictures.ts`), since the token
is stored where it was picked up until it is put down. So asking for a picture
never tells them that a creature they are not sent is on the map. The Creature
Library's and the token templates' pictures count for the campaign's GM alone,
who alone may read either.

### Saving over a drawn picture

`PUT /api/assets/:id/picture` (Mapmaker's **Save**) writes a new file over a
picture's own. An asset the caller may not read (`canReadAsset`) answers 404;
one that is not a drawn picture of a campaign (`isDrawnPicture` in
`validators/assets.ts`: a `MAP` tagged exactly `cozyvtt-drawn-map`, at
`CAMPAIGN` scope with a campaign) answers 400; and a caller who is not the
GM of the asset's campaign answers 403, a platform admin included. The GM
seat decides, read from the membership at the time of the request, not who
uploaded the picture: a former GM, now a player, is refused even for a
picture they drew, and the new GM may save over it. Only the upload's tag marks a
drawn picture, and only the campaign's GM may upload one (`tagsAllowedOn`),
so no other picture can be written over this way.
The list and detail
responses select the public fields only; `filePath` and `thumbnailPath` are the
server's.

### A campaign's map pictures: hidden from players until the table is there

A member of a campaign who is not its GM (a player or a spectator) is listed
and served a `CAMPAIGN` asset of that campaign unless `mapPictureHidden` in
`services/permissions.ts` keeps it from them. It keeps:

- an asset a map of the campaign names as its `imageUrl`, `baseLayerUrl` or
  `spiritLayerUrl` (read with `extractAssetId`), and
- any `MAP` asset of the campaign, used by a map or not,

unless one of these shows it to them:

- the campaign's current map: as its picture or base layer, or as its spirit
  layer while they may see the spirit plane there (`getSpiritVisibility`,
  which is what the map itself does with it);
- another table they sit at: the current map of another campaign they are a
  member of, whether they play in it or run it, with the same spirit rule (a
  GM sees their own plane), while the asset's uploader is a member of that
  campaign too. Only a table's current map counts: a map of a campaign they
  run that its table is not on keeps nothing, so a picture is not kept by
  putting it on a map of one's own. The uploader's presence is the rule
  `assetUsedInUserCampaign` already applies to non-members, and it is what
  stops a campaign of one's own from opening someone else's picture;
- a document of the asset's campaign's list (linked to it by
  `CampaignDocument`, or a `CAMPAIGN` document written or uploaded in it)
  whose text the campaign's GM now controls, as they uploaded it, and whose
  text names the asset (`/api/assets/<kind>/<id>`, its folder in any case,
  in a plain text or Markdown document; a mention counts as an embed). That is the GM choosing to
  show the picture in a handout. A document a former GM wrote while they
  held the seat (which they may still rewrite as a member), one any other
  member got there, a global document someone else uploaded that the GM
  linked, a document shared with another campaign, and a `CAMPAIGN`
  document of another campaign linked to this one (whose later GM could
  rewrite it) count for nothing.
  What a document names is read from its text when it is uploaded, written
  or saved, only its first 1 MiB and at most 200 addresses, each naming an
  asset that exists, and kept in `DocumentPicture`
  (`services/sharedDocumentPictures.ts`); the rule reads that a table at a time
  and never a file. A document stored before those rows were kept is read
  by the requests that ask, five at a time, until none is left.

An asset they uploaded themselves is never kept from them. Token art, audio,
documents and every other asset are left alone, even on a prepared map or on a
token they are not sent: a token picture in the campaign's own library is
listed to players at once, and theirs to read. One the GM keeps in their
**Personal** library is not.

The rule is final for a member: when it keeps an asset, nothing else a member
can point at opens it (a character's picture, a token, a template). A
character's picture set to a map's before pictures had to be token pictures
(`isTokenPicture` lets a record keep an address it already stores) must still
be hidden once the table leaves. Only maps, which the GM alone sets, and the
GM's shared documents count.

One predicate (`campaignMapPictures` and `mapPictureHidden`) feeds both
`GET /api/assets` (with or without `campaignId`, and with `usable=true`),
through `mapPictureAssetIdsHiddenFrom`, and `canReadAsset`'s member branch, so
a member is listed an asset exactly when its read answers 200
(`mapPicturesHidden.e2e.test.ts`, and `mapPicturesAcrossTables.e2e.test.ts`
for several tables, handouts and the spirit plane). Every file route goes through
`canReadAsset` and follows. Nothing is re-sent when the GM switches maps: each
read is decided from `currentMapId`, committed before `map.changed` goes out.

A platform admin reads every asset, a prepared map's pictures included. With
no `campaignId` an admin is listed every asset on the instance, and with one
every asset of that campaign. Only `usable=true` without `campaignId` (what
the pickers send) holds an admin to a member's rule, as `canReferenceAsset`
does.

The asset-serving routes (`/api/assets/maps/:id`, `/tokens/:id`,
`/documents/:id`, `/audio/:id` and `/:id/download`) decide read access from the
asset's **scope**; `/avatars/:userId` serves a user's avatar to anyone signed
in. `GLOBAL` is readable by anyone signed in, `CAMPAIGN` by that
campaign's members, except a map's picture, which a member who is not the GM
reads only while a map using it is current (above), and `USER` by its
uploader. A `CAMPAIGN` asset with no
campaign recorded (the foreign key nulls it when a campaign row goes) is read
as a `USER` one, so a way of removing campaigns that forgets to turn their
assets personal first cannot open them to everyone.

Scope alone is not enough for maps and tokens, because an asset can be *used*
somewhere its scope does not describe. A GM picking a map out of their own
library — which the picker offers, listing personal assets with no campaign
filter — leaves every player at that table 403ing on the battlemap. So
`routes/assets.ts` funnels the two image routes, the audio route, the document
route and `/:id/download` through one `canReadAssetFile`, which is
`canReadAsset` in `services/permissions.ts`. Beyond scope it asks two more
questions: `assetUsedInUserCampaign(assetId, userId)`, true when a map layer, a
token placed on a map, a character, a creature template, a token template, or
the track recorded in a campaign's `atmosphereAudio` setting, in one of the
caller's campaigns, points at that asset (of these, a player's use of tokens
and templates is narrower, as above); and `documentSharedWithUser`, true
when a GM has linked the document to a campaign the caller belongs to
(`CampaignDocument`). The linking route runs the same `canReadAsset` against
the GM first, so a link can only ever grant what the GM could already read,
and then requires the document to be the GM's own or `GLOBAL`, so a document
shared into one campaign cannot be passed on by a member who runs another. A
GM who is a platform admin passes the first check for every document and is
held to the second like anyone else, so may share only their own documents and
global ones.

Three things this deliberately does **not** do:

- **It does not re-scope the asset.** `Asset.scope` carries a single
  `campaignId`, and one map is commonly shared by several campaigns at once, so
  promoting it on use would break the others.
- **It grants read only.** Deleting and editing are decided by their own routes
  and are unchanged — seeing the battlemap must not mean being able to delete it.
- **It does not cover avatars.** Those have their own reference path and were
  left alone.

### Atmosphere audio

The GM picks a track and the server broadcasts its URL; it does not relay the
sound. Every player's browser then fetches
`GET /api/assets/audio/:id` with that player's own session, so the read rule is
what decides whether the table hears anything, and a personal track was silent
for everyone but the GM until `assetUsedInUserCampaign` learned about it.

Three things to keep in mind when touching this:

- **Setting a track is an act of sharing, not of reading.** It makes the file
  readable by every member of the campaign for as long as it is set, so the
  socket handler (`websocket/handlers/atmosphere.ts`) checks `canReadAsset` for
  the GM before storing it, and deliberately passes `isAdmin` as `false`: a
  platform admin may read any file, but opening one to a table is a different
  act, and a track meant for a table belongs in the global library.
- **The grant is exactly one track, and it ends when the track does.** Nothing
  lets a member list or browse the GM's audio, and clearing the setting makes
  the file private again.
- **Only the shared setter stores a track id a client chose.**
  `setCampaignAmbientAudio` (`services/atmosphereAudio.ts`) makes the check
  above, and both that handler and the vibe switch go through it. The setting
  lives in `Campaign.vibeSettings`, which the two campaign settings routes and
  campaign import also write. The settings routes cannot tell whether the
  caller may read the asset an id names, so they go through
  `preserveAtmosphereAudio` (`utils/vibe-presets.ts`), which keeps whatever is
  stored and discards the caller's value: a settings update neither opens a
  file nor stops the music. Campaign import discards the archive's id too, and
  sets the track only to the copy of that sound file it has just imported, an
  asset of the new campaign uploaded by the importer (`remapAtmosphereAudio` in
  `services/campaignImporter.ts`), or to no track when the archive does not
  hold the file.

### Documents

Documents are assets of type `DOCUMENT`, so everything above applies, plus:

- **Where one may be placed is one decision.** `canPlaceAssetAtScope(userId,
  type, scope, campaignId)` answers for both the multipart upload and
  `POST /api/assets/documents`: `GLOBAL` needs a platform admin or
  `globalAssetManager`, `CAMPAIGN` needs that campaign's GM, `USER` needs
  nothing. It returns `{ allowed, status, message }` so both routes refuse
  with the same wording, and on a yes it returns the `campaignId` the asset may
  be filed under, `null` for anything not campaign-scoped. **Store that, not the
  request's.** `Asset.campaignId` decides which campaign lists an asset, so a
  personal upload naming a campaign would otherwise put a row in that
  campaign's library without anyone there asking for it.
- **Editing follows the delete rule.** `PUT /documents/:id/content` asks
  `mayChangeAsset`, not `canReadAsset`; being able to read a shared rulebook
  must not mean being able to rewrite it for the table. `mayChangeAsset` is the
  one rule for deleting an asset, moving it out of its scope and editing a
  document: a campaign's own asset is its uploader's while still a member, the
  campaign's GM's and an admin's; a global one an admin's, or its uploader's
  while they keep `globalAssetManager`; a personal one its uploader's and an
  admin's. An admin moving someone else's personal asset into a campaign or to
  `GLOBAL` writes an activity log line naming the asset and its owner. A
  campaign asset with no campaign recorded is an admin's alone.
  A move to `USER` is its uploader's (or an admin's) alone besides: the asset
  would land in the uploader's personal library, so a GM moving a player's
  upload there would take it out of the campaign and out of their own reach.
- **Sharing and unsharing are the GM's** (`campaignGM` on the link routes),
  and sharing is limited to the GM's own documents and global ones, for a GM
  who is a platform admin too. A GM may read a document
  shared with a table they play at; they may not re-share it. Unlinking
  revokes read for the whole campaign at once.
- **Refusals are `404`, not `403`**, on the serving and edit routes, and on
  the link route for a document the GM cannot read, so no reply confirms that
  a private id exists. A document the GM can read but may not share is refused
  with `403`.

Two things to get right when adding a check of this kind:

- **Read the flag, do not trust the session.** `templateEditor` and
  `globalAssetManager` are deliberately not session fields, so a permission
  change takes effect immediately rather than after the next sign-in. This is
  also why changing one does not sign anybody out: there is nothing stale to
  clear.
- **Branch on `code`, not on the message.** The password-change gate answers with
  a machine-readable `code`; clients route on that, and changing the wording must
  not change behaviour.

### What only an admin can reach

- **Assets with no uploader.** `uploadedById` is set to null when the uploader's
  account is deleted, and a null uploader grants no one anything through
  `assetUsedInUserCampaign`. So the deletion (`services/accountDeletion.ts`)
  gives a personal asset whose every use, counting each campaign it is shared
  into, is in one campaign the account was in to that campaign (`CAMPAIGN`
  scope), where its members read it by scope. Only the account's own
  campaigns count: anyone who could read the file could name it in a campaign
  of theirs. One used in several campaigns, in a campaign the account was not
  in, or outside a campaign, stays `USER` and is named in the activity log.
  A `USER` asset in that state is movable and
  deletable by platform admins alone, and readable by them alone, except a
  document still shared into a campaign, which that campaign's members go on
  reading. `GET /api/assets?uploadedBy=none` lists every asset with no
  uploader, campaign assets among them; like any `uploadedBy` value it is
  honoured for admins only and ignored for everyone else.
- **Leftover files.** `GET /api/admin/orphaned-files` lists files in the
  uploads folder's asset folders that no asset row names, and
  `DELETE /api/admin/orphaned-files` deletes the ones named in its body that
  still are, at that moment (`services/orphanedFiles.ts`). Both sit in
  `routes/adminStorage.ts`, mounted under `/api/admin` and guarded by
  `requireAuth` and `requireAdmin`, as every `/api/admin` route is. A player
  gets `403`, someone signed out `401`. Files changed in the last hour are left
  out. The delete is refused with `409` while a backup is being restored. It
  looks each name up in a fresh scan, so a name outside the
  asset folders reaches nothing, asks after it that the sender still is an
  administrator (`403`), and writes what it deleted to the activity log.
- **Restoring a backup.** `POST /api/admin/backups/restore` asks again just
  before it replaces the database, which may be long after the request came:
  the sender must still be an administrator (`403`) and the sign-in they sent
  it with must still be in the session store and within the 30 days it may
  last from when it was made (`401`). Where either cannot be asked the restore
  is refused as well (`503`, or `429` where the sender has too many changes
  waiting). No API key reaches it. The sign-in is renewed while the restore is
  under way, so it does not run out for want of another request
  (`services/signInOfRequest.ts`).
- **Game system packages.** The nine routes under `/api/admin/game-systems`
  (list, `POST /preview`, import, `PUT /:id`, `GET /:id/restore`,
  `POST /:id/restore`, `PATCH /:id`, `DELETE /:id`, `GET /:id/removal`) sit
  in `routes/adminGameSystems.ts`, mounted under `/api/admin` and guarded by
  `requireAuth` and `requireAdmin` ahead of everything else, the upload
  included, as every `/api/admin` route is; the two-factor gate covers them
  too. A GM, a player or a spectator gets `403`, someone signed out `401`,
  and none of them has a file read. No campaign role reaches them: a GM
  cannot install a game system. A system CozyVTT ships is never updated,
  disabled or removed (`409`). An update, and a restore of the definition an
  update replaced, bring every character and character template on the
  system to the new definition in their transaction; a part only the GM
  reads that the new definition opens starts empty, and each character's
  value of it moves to the sheet's record as a value only the GM is sent
  (`game-systems/retiredValues.ts`); a removal is refused while anything is on the
  system, unless the administrator sends the system's id as `confirmId`:
  then what is on it is converted first (`services/gameSystemRemoval.ts`).
  The removal writes the GM-only parts of a character in a campaign to a
  personal note of that campaign's GM, which only that GM reads, and never
  to the Flexible sheet the owner reads (`services/gameSystemRemoval.ts`).
  Each decides holding the row's lock, so nothing comes to name the system
  in between, and an import, update, restore, enable, disable or removal is
  kept only if whoever sent it still is an administrator once it is done:
  anyone else gets `403` and nothing is changed
  (`services/platformAdmins.ts`). A value of a part only the GM read that
  leaves a sheet stays the GM's alone (`utils/gmNotes.ts`). Each import, update, restore, enable,
  disable and removal is written to the activity log, and is loaded into the
  registry before the route answers (`services/loadedGameSystems.ts`).
  `POST /api/campaigns/import/game-system` (`routes/campaigns.ts`), where
  the Game Systems tab takes the package out of a campaign archive, sits
  under the campaign import's address so a proxy lets it take an archive's
  size, and is guarded by `adminOnly` (`requireAuth`, `requireAdmin`)
  before the upload is read: a GM or a player gets `403` and someone signed
  out `401`, with nothing of the archive read. It installs nothing; the
  package it answers is installed only through the routes above. A GM's
  campaign import reads the package an archive carries and never installs
  it (`services/archiveSystemPackage.ts`).
- **An account's sign-in lock.** `GET /api/users` (admins only) gives each
  user `signInLockedUntil`, when the account's lock for wrong passwords
  (`accountLoginLimiter`) or wrong sign-in codes (`mfaAccountLimiter`, both in
  `middleware/authLimiters.ts`) ends, or null. `DELETE
  /api/admin/users/:id/sign-in-lock` forgets both counts and writes an
  activity log line; it is behind the admin router's `requireAuth` and
  `requireAdmin` and the two-factor gate. It takes a user id, never an
  address, so it cannot be used to learn which addresses have accounts; an
  unknown id answers `404`, a player `403`.
- **The SRD creature import.** `POST /api/campaigns/:campaignId/creatures/seed`
  fills the creature library every campaign shares and fetches from Open5e on
  every run, so it is guarded by `requireAuth` and a platform admin check in
  `routes/creatures.ts`, not by `campaignGM`: any user can be the GM of a
  campaign of their own. The campaign in the address plays no part, and an
  admin need not be a member of it. Anyone else gets `403` ("Only an
  administrator can import the SRD creatures…"). `GET …/creatures/seed/status`
  stays open to campaign members and says in `canSeed` whether the caller may
  run it. The command-line seed script needs shell access to the server.

### Game systems: who may read one and who may choose one

**Reading game systems.** `GET /api/game-systems` and
`GET /api/game-systems/:id/definition` (`routes/gameSystems.ts`) take
`requireAuth` alone: any signed-in user, whatever their platform or
campaign role, and nobody signed out (`401`). The list holds the systems
CozyVTT ships and the enabled packages. A disabled package is in nobody's
list, and its definition is sent only to those whose sheets are drawn from
it (`mayReadPackage` in `services/gameSystemAccess.ts`): the owner of a
character on it, a member (a spectator included) or the owner of a
campaign on it, and a platform administrator, by the session's
`platformRole`. Anyone else is answered `404`, the same answer as for an
id that is not installed, so a disabled package's id tells nothing. The
starting sheets of a package (`GET
/api/characters/templates/:gameSystem/:templateName`) and the template
list's `?gameSystem=` filter (`GET /api/character-templates`) follow the
same rule, answering `400` as for an unknown system.

**Choosing a game system.** Who may put a campaign, a character or a
template on an installed package is decided by the package's `enabled`,
never by a role: a new campaign (`POST /api/campaigns`) and a new
character template take only an enabled package; a new character takes an
enabled package anywhere, and a disabled one only when it is created in a
campaign already on that package, which the caller must be a member of. A
campaign's GM cannot change it to or from a package (`PUT
/api/campaigns/:campaignId` answers `400`). A disabled or uninstalled
package is answered `400` "CozyVTT does not support that game system."
alike. Everything already on a disabled package keeps the permissions it
had: its characters are read, saved, copied and moved by the same people.

### Platform role: the session's copy, re-read only for admins

`requireAdmin` reads `req.session.platformRole`, which is written at login.
Only `middleware/adminMfa.ts` re-reads it: on every request of a signed-in
administrator it reads the account and refreshes the session's copy, so a
demoted administrator loses the admin guards on their next request even if
ending their sessions failed. Nothing re-reads the role of anyone else.
Sessions roll on every response and the client sends a keepalive, so one that
stays in use ends only `REMEMBER_ME_MAX_AGE` (30 days) after it was made: the
guards then answer 401 with `code: SIGN_IN_EXPIRED` and destroy it
(`middleware/auth.ts`, `services/signedIn.ts`), `GET /api/auth/me` answers it
the same way (`withinSignInLimitOr401`), and the socket handshake refuses it
too. An account keeps at most 20 sign-ins (`capLoginSessions`).

`PUT /api/users/:id` therefore also calls `destroyUserLoginSessions(id)` when the role
actually changes (in the change's own transaction for a promotion, and straight
after the commit for a demotion, so that the account's own requests cannot have
the change refused), and `DELETE /api/users/:id` and `DELETE /api/auth/account` call
it too, because the session outlives the row it points at and nothing checks that
the user still exists on a non-admin's REST requests. The same
helper ends a user's other sessions on a self-service password change and on
turning MFA on or off, with `exceptSessionId` keeping the device making the
request signed in.

Re-reading the role from the database on every request, the way
`loadCampaignMembership` does for campaign roles, would make ending the sessions
unnecessary; `adminMfa.ts` does it only for administrators.

### The instance keeps an admin

`isOnlyAdmin(userId)` (`services/platformAdmins.ts`) counts the approved admins
other than that user: an admin still waiting for approval cannot sign in, and
nobody would be left to approve them. `DELETE /api/auth/account` refuses an
admin for whom it is true, and `PUT /api/users/:id` refuses setting
`platformRole` to `USER` on such an admin, both with `409` and a message to
promote someone first. Once setup has run, only another admin, or the
provider's groups when an administrators' group is named (below), grant
`ADMIN` (the first-user rule needs an empty instance), so an instance that
lost its last admin could not get one back.
`DELETE /api/users/:id` asks it too: the admin calling it is normally the
admin who remains, but not when that admin is being demoted at the same
moment.

Deleting an account is also refused, with `409`, while it holds the GM seat
of any campaign, owned or not, or owns a campaign with nobody in the GM seat
(`deleteAccount` in `services/accountDeletion.ts`). The answer names those
campaigns, and the admin route's adds each one's other members, so the seat
can be handed on first. A campaign the account owns while someone else is its
GM passes to that GM, and the documents the account shared into a campaign
stay shared, the share passing to the campaign's GM, or to its owner when the
seat is empty.

A sign-in through the provider whose groups no longer give `ADMIN` asks it
too, and keeps the role of the last approved admin (below).

Each of the three asks inside the serializable transaction that makes its
write (`inSerializableTransaction`, `utils/serializable.ts`; the account
deletions through `deleteAccount`). Two admins removed at the same moment
would otherwise each count the other and both go ahead; PostgreSQL refuses
one of two overlapping serializable transactions, which runs again, sees the
other's write and is refused with the `409`. Only serializable transactions
are checked against each other, so any new path that takes an admin away has
to ask the same way.

`PUT /api/users/:id` reads the account again inside that transaction when the
request sets `platformRole` to `USER`, and decides there whether it takes the
admin role away. The read the route makes first can be behind a promotion that
landed since, and a demotion judged from it would skip the check, the sign-out
and the activity log line. Its logging compares against the row as written.

### Signing in through the provider: the admin routes and roles from groups

The sign-in settings are admin-only: `GET /api/admin/sign-in`,
`PUT /api/admin/sign-in` and `POST /api/admin/sign-in/discover`
(`routes/adminSignIn.ts`) sit behind `requireAuth` and `requireAdmin` on the
router, and no API key reaches them (`/api/admin/sign-in/**` is excluded in
`services/apiKeyPermissions.ts`). A save that changes anything asks for the
admin's current password, or a fresh sign-in at the provider for an admin
with none (`services/confirmIdentity.ts`), and refuses with `409` a change
that could leave nobody able to sign in: turning password sign-in off before
this admin has signed in through the provider since the settings last changed,
or changing the provider while password sign-in is off. A field an `OIDC_*`
variable sets answers `400`. `discover` stores nothing, and has its own
limiter of 20 per admin in 15 minutes.

The routes under `/api/auth/openid` are for anyone: the route itself answers what the sign-in page offers, `login` and `callback`
sign a person in, `connect` (signed in, with the current password) links the
caller's own account, and `confirm` (signed in) sends the caller to the
provider to confirm their next change. The callback checks that the session
that finishes a connect or a confirm is the one that started it.

Roles from groups (`roleFromGroups` in `services/openid/account.ts`): with a
groups claim set, every sign-in through the provider sets the account's
`platformRole` from it, replacing a role set by hand in **Users**. Only the
named administrators' group gives `ADMIN`; with none named, groups give no one
`ADMIN`. The users' group (`user` when empty) gives `USER`, and someone in
neither is refused. A demotion keeps the role of the last approved admin
(`isOnlyAdmin`, in the same serializable transaction). A promotion starts the
admin two-factor grace period (`restartAdminMfaGrace`), and any change of role
ends the account's other sign-ins and sockets, as `PUT /api/users/:id` does.
With a permissions claim set, a non-admin's `apiKeysEnabled`,
`globalAssetManager` and `templateEditor` follow the claim at each sign-in,
and a non-admin without the claim is refused.

An account found by its verified email is never an admin's: that sign-in is
refused, and the admin connects from Profile.

### What a session alone cannot change

A session cookie can be stolen, so anything that decides who can sign in from
then on also asks for the current password:

| Change | Route | Password field |
|---|---|---|
| Password | `POST /api/auth/change-password` | `currentPassword` |
| Own email address | `PUT /api/users/:id` with `email`, when `:id` is the caller | `currentPassword` |
| Start MFA enrolment | `POST /api/auth/mfa/setup` | `password` |
| Turn MFA off | `POST /api/auth/mfa/disable` | `password`, and a current code in `token`; refused (403) for an admin |
| Regenerate backup codes | `POST /api/auth/mfa/backup-codes` | `password` |
| Delete own account | `DELETE /api/auth/account` | `password` |
| Make an API key | `POST /api/api-keys` | `currentPassword` |
| Give an API key a new secret | `POST /api/api-keys/:id/regenerate` | `currentPassword` |
| Widen an API key (more access or a later expiry) | `PATCH /api/api-keys/:id` | `currentPassword`, asked only when the change widens it |
| Connect the account to the OpenID Connect provider | `POST /api/auth/openid/connect` | `currentPassword` |
| Change how people sign in (admin) | `PUT /api/admin/sign-in`, when anything changes | `currentPassword` |

Every row but the first goes through `confirmIdentity`
(`services/confirmIdentity.ts`). An account with no password, which only the
provider signs in, sends no password field: it signs in again at the provider
(`GET /api/auth/openid/confirm`, asking for a fresh sign-in, with the same
provider account), and that counts for the next of these requests within five
minutes. Without it they answer 401 with `code: CONFIRM_WITH_PROVIDER`. Such
an account has no password to change: the first row answers it 400
`No Password`.

Every row asks for the password again where the change is made. It calls
`holdToPassword` (`services/confirmIdentity.ts`) in its own transaction, so a
change confirmed with a password that has been replaced by then is not made.
It answers `401` as a wrong password does, and counts as one
(`answeredReplaced`); connecting to the provider goes back to `/profile` with
`openid_error=expired` instead. A route added to this table does the same. A
new password is stored by `setPassword` (`services/setPassword.ts`), whoever
sets it, which also ends the reset links sent before it and a two-factor
setup that was not finished.

An `ADMIN` account must have MFA on, unless the sign-in provider asks for the
second factor instead: with `skipTwoFactor` on and the provider ready, an
administrator connected to it that has no password, or any connected one
while password sign-in is off, has `adminMfaDeadline` null and is not gated
(`providerAsksInstead` in `services/adminMfaPolicy.ts`). The 7-day deadline is counted from the
latest of the policy start, the account's `createdAt`, its promotion, a
Reset MFA by another admin and an invitation link setting its password; all
but `createdAt` are activity-log rows
(`services/adminMfaPolicy.ts`). Until the deadline nothing is refused, and
`GET /api/auth/me` and the sign-in reply carry `adminMfaDeadline` for the
banner. Past it, `middleware/adminMfa.ts` answers 403 with
`code: MFA_ENROLMENT_REQUIRED` to every `/api` request except
`POST /api/auth/mfa/setup` and `POST /api/auth/mfa/verify` and the paths the
password-change gate allows (`change-password`, `logout`, `me`, `ping`,
`appearance` and `/api/config`). On every admin request it re-reads the role
from the database into the session. A database error lets the request
through, so a passing fault does not lock every admin out. The live
connection applies the same deadline (`pastAdminMfaDeadline`): the socket
handshake (`websocket/handshake.ts`) and every `authenticate`
(`websocket/auth.ts`) refuse such an admin with `Unauthorized`, the first
before the connection opens and the second by closing it, and a database error while the
deadline is checked lets the connection through there too.

The admin reset routes, `POST /api/users/:id/reset-password` and
`POST /api/admin/users/:id/reset-mfa`, ask for no password because the admin
does not have the target's. Both sign the target out everywhere. They refuse the caller's own id (400), so a stolen
admin session cannot use them to get round the two rows above for its own
account. Wrong passwords on `POST /api/auth/change-password`, `DELETE /api/auth/account`, the own-email change, the three API key rows, `POST /api/auth/openid/connect` and `PUT /api/admin/sign-in` above are limited to 10 per 15 minutes per
account between them (`passwordCheckLimiter`); the two-factor routes in the table keep their
per-address limiters (`credentialLimiter` on `POST /api/auth/mfa/setup`, disable
and backup codes; `mfaSetupLimiter` on enrolment's code step,
`POST /api/auth/mfa/verify`), with no per-account count.

An admin changing someone else's email gives no password, since they do not
have it. The email check runs before the new address is looked up, so a
session without the password cannot use it to learn which addresses have
accounts. A user changing their own address is also held to 5 attempts an
hour for the account (`takeEmailChangeTurn`, `middleware/emailChangeLimiter.ts`),
so someone who knows the password cannot test address after address either.
A request counts once its display name and avatar pass their checks and its
email is a valid address other than the current one in any letter case,
whatever its answer after that: right password, wrong or none, taken address
or free. One refused before that check, including by the wrong-password limit
or the limit on password checks at once from one address, is not counted.
An admin changing someone else's address is not held to it. A new address also voids the account's unused reset and invitation
links (`voidOutstandingResetLinks`), and the old address is sent a notice when
SMTP is configured.

---

## Campaign Membership Data

After using `campaignMember` or `campaignGM` middleware:

```typescript
req.campaignMembership = {
  role: 'GM' | 'PLAYER' | 'SPECTATOR',
  characterIds: string[],
  campaignId: string
}
```

## Invitations

The campaign's GM invites (`POST /api/campaigns/:campaignId/invite`), lists
the invitations that still stand (`GET .../invitations`) and withdraws one
(`DELETE .../invitations/:invitationId`), all behind `campaignGM`. Only the
invited user accepts or declines. An invitation past its `expiresAt` counts
as none everywhere (`standingInvitation` in `utils/invitationState.ts`).
Withdrawing an invitation of another campaign answers 404, as an unknown one
does.

---

## Ownership is not the GM role

Two separate facts, and they are only the same person by default:

| Fact | Where it lives | Moves? |
| --- | --- | --- |
| Campaign owner | `Campaign.ownerId` | Only when the owner's account is deleted, to the sitting GM; a GM transfer leaves it alone |
| GM | `CampaignMembership.role === 'GM'` | Yes — see below |

Decide **"is this user the GM?"** from the membership, never from `ownerId`.
Reading ownership works right up until the seat moves, and then it refuses the
actual GM and keeps privileges with someone who no longer runs the game. In
socket handlers that means `socket.role`; in routes, `req.campaignMembership`
or the `campaignGM` middleware.

`ownerId` decides three things. Only the owner (or an admin) may delete the
campaign (`canDeleteCampaign`), which is deliberate: the destructive power
stays with whoever created it. The same check guards the list of files a
deletion could take (`GET /api/campaigns/:campaignId/deletion-files`); of
those, the deletion deletes only the ones the caller could delete in the
Asset Library anyway (`mayRemoveAsset`), so it gives no right over a file. The owner may always hand the GM seat on
(`canTransferGM`). And the owner cannot be removed from the campaign
(`DELETE /api/campaigns/:campaignId/members/:userId` answers `400`) or leave
it (`POST /api/campaigns/:campaignId/leave` answers `409`), since only the GM
can add a membership and the owner could not get back in.
The GM may still make the owner a spectator, or a player again
(`PUT /api/campaigns/:campaignId/members/:userId/role`, which the role picker
under Members offers beside every member but the GM): that changes what the
owner may do at the table, and none of the three above.

### Transferring the GM role

`PUT /api/campaigns/:campaignId/gm` with `{ userId }` (or the same body at
`/dm`, the path versions before 1.7.0 gave it) promotes a member and
demotes the sitting GM in one transaction, so the one-GM rule is never caught
half-applied. Allowed for the sitting GM, the campaign owner, or a platform
admin — `canTransferGM` in `services/permissions.ts`.

It does **not** use the `campaignGM` middleware, which loads the caller's
membership first and refuses a non-member, shutting out an admin who is not at
the table.

The generic role route still refuses to touch a GM or mint a second one. That is
intentional: transferring is the only supported way to move the seat, so there is
one atomic path rather than two.

### Leaving a campaign

`POST /api/campaigns/:campaignId/leave`, behind `campaignMember`, lets a player
or a spectator take themselves out of a campaign. It is the GM's removal asked
by the member: the same serializable transaction (`takeMemberOut` in
`services/campaignMembers.ts`) and the same notices after it
(`tellTableMemberLeft`), with reason `left` on their open connections. The
handler reads the role inside the transaction and answers `409` to the owner,
asked first ("You own this campaign, so you cannot leave it. ..."), and then to
the GM ("You run this campaign. Hand the GM seat to someone else in the
campaign's settings, then leave it."), so the campaign keeps one GM and its
owner a way back in. A caller who is no longer a member when the transaction
runs, a removal having won the race, is answered `403` "You are not a member
of this campaign", as the guard answers anyone not in the campaign.

### Membership changes under open sockets

`socket.role` and `socket.campaignId` are read once, when the socket
authenticates, and trusted by every gated handler after that. Anything that
changes a membership therefore has to reach live connections, or the person
keeps what they had until they reload. The routes below do, and all of them
are best-effort so a socket layer that is down cannot fail a change already
written:

| Route | Helper |
|---|---|
| `PUT /api/campaigns/:id/gm` (and `/dm`) | `applyRoleToLiveSockets(userId, campaignId, role)` for both seats |
| `PUT /api/campaigns/:id/members/:userId/role` | `applyRoleToLiveSockets(userId, campaignId, role)`, then `campaign.role.changed` to the campaign so every open page, the member's own included, updates its controls |
| `DELETE /api/campaigns/:id/members/:userId` | `clearCampaignFromLiveSockets(userId, campaignId, 'removed')`, then `presence.state` to the campaign (`tellTableMemberLeft` in `services/campaignMembers.ts`) |
| `POST /api/campaigns/:id/leave` | The same, with reason `left` |
| `DELETE /api/campaigns/:id` | `clearDeletedCampaignFromLiveSockets(campaignId)` for every socket in the room, then the combat state is cleared |

The routes below end a sign-in's live sockets along with it, through `endLiveSockets(userId, reason, { exceptSessionId?, onlySessionId? })` (`websocket/utils.ts`), beside `destroyUserLoginSessions`; a restore ends every socket on the instance through `endEveryLiveSocket`. Two other things end them. A guarded request or `GET /api/auth/me` that finds a sign-in past `REMEMBER_ME_MAX_AGE` ends that sign-in's sockets with it (`withinSignInLimitOr401` in `middleware/auth.ts`). And a sweep (`websocket/signInSweep.ts`) runs every minute: it ends each socket whose sign-in is past the limit, and every fifth minute it also reads each socket's session from the store and ends those whose session is gone, leaving a socket connected when the store cannot be read. A socket's sign-in is also checked against the session store when it connects and again on every `authenticate` (`socketSessionIsLive` in `websocket/auth.ts`), which refuses with `Unauthorized` and closes the connection once the sign-in has ended or its administrator is past the two-factor deadline. An event that has waited more than a second to be made asks it too (`sentOn` in `websocket/mapAccess.ts`). So a session that expires from inactivity keeps its open socket until the next store check, at most about five minutes.

| Route | Which sockets end |
|---|---|
| `POST /api/users/:id/reset-password`, `POST /api/admin/users/:id/reset-mfa`, `DELETE /api/users/:id`, `PUT /api/users/:id` (platform role changed) | every socket of that user |
| `POST /api/auth/reset-password` (emailed link) | every socket of that user; this route now also destroys their login sessions |
| `POST /api/auth/change-password`, `POST /api/auth/mfa/verify` (MFA turned on), `POST /api/auth/mfa/disable` | every socket but those of the sign-in making the change |
| `POST /api/auth/logout` | the sockets of that sign-in only |
| `DELETE /api/auth/account` | every socket of that user; its login sessions on every device end too |
| `POST /api/admin/backups/restore` | every socket on the instance, and the in-memory combat state is dropped |

Each socket is sent `campaign.access.revoked` with reason `signed-out` and a sentence saying why as its `message` (such as "You signed out." or "The instance is being restored from a backup. Sign in again once it has finished."), then disconnected. A socket records the login session it was opened under (`sessionId`, set at the handshake) so a sign-in can be singled out.

`clearCampaignFromLiveSockets` clears the cached campaign and role and leaves the
room, so the socket can neither act nor listen. Clearing `campaignId` is what
stops it acting: every handler refuses a socket that is not authenticated to a
campaign. A socket belongs to one campaign, so somebody playing elsewhere in
another tab is untouched. `authenticate` keeps a socket in one campaign room:
it handles the events one at a time per socket and leaves every other campaign
room on each success. One it refuses because the campaign is gone or the user is
not a member clears the socket's campaign and role and leaves every campaign
room, so a socket playing in one campaign that asks to join another it is not
in is out of both (`websocket/events.ts`; whether it is told it was removed,
left or is not a member comes from `websocket/memberDepartures.ts`). Every fan-out that walks a room and reads each
socket's role goes through `campaignSockets`, which skips a socket whose
`campaignId` is not that room. A fan-out that awaits anything between that
fetch and reading the roles filters again with `stillInCampaign` right before
it sends, and a drag's frames, whose recipients are decided once per drag, go
only to those still in the room, so a socket that switches campaigns mid-way
is not sent the old campaign's view under its new role.

REST needs no equivalent for campaign roles; its middleware reads the membership
per request. Platform role is a different matter, see above.

### A removed member's own notes and macros

Removing a member, or their leaving, deletes none of their `PersonalNote` or `DiceMacro` rows, and
every notes and macros route asks for membership. Four read-only routes,
guarded by `authenticated` alone, let the author still read their own
(`routes/leftCampaigns.ts`): `GET /api/campaigns/left` lists the campaigns the
caller has no membership in and still has notes or macros in,
`GET /api/campaigns/left/:campaignId` returns their note titles and macros in
one such campaign, `GET /api/campaigns/left/:campaignId/notes/:noteId`
returns one note with its text, and `GET /api/campaigns/left/:campaignId/notes`
returns all their notes in that campaign with their text, for the Download
button. Every query is scoped to the session's user id and to a campaign the
caller has no membership in, so a member is answered `404` and uses the member
routes. The last three answer `404` where the caller has nothing, so they
reveal nothing about a campaign they were never in. The lists carry titles
only. A campaign can hold 200 notes of 100,000 characters each, so the
download is written out ten notes at a time and is limited to 60 requests an
hour per user (`middleware/leftNotesDownloadLimiter.ts`, `429` past it).
Nothing lets a non-member change them. Rejoining puts them back behind the
member routes, and deleting the campaign cascades them away.

---

## Error Response Format

```typescript
// 401 Unauthorized
{
  "error": "Unauthorized",
  "code": "NOT_SIGNED_IN",
  "message": "You must be logged in to access this resource"
}

// 403 Forbidden
{
  "error": "Forbidden",
  "message": "You do not have permission to access this resource"
}

// 404 Not Found
{
  "error": "Not Found",
  "message": "Campaign not found"
}
```

---

## Testing Checklist

When implementing a new protected route:

- ✅ Test with no authentication (should return 401)
- ✅ Test with wrong role (should return 403)
- ✅ Test with correct role (should succeed)
- ✅ Test with a platform admin who is not a member: the campaign guards refuse them (403). Only a few routes let an admin through without a seat at the table, such as handing the GM seat on, deleting a campaign, reading any asset and the SRD import, and each one says so
- ✅ Test with non-member (should return 403)
- ✅ Test with campaign member but wrong role (should return 403)

---

## Common Gotchas

### 1. Middleware Order Matters
```typescript
// ✅ CORRECT - loadCampaignMembership runs after requireAuth
router.get('/', authenticated, loadCampaignMembership, requireGM, handler);

// ❌ WRONG - loadCampaignMembership runs before auth check
router.get('/', loadCampaignMembership, requireAuth, requireGM, handler);
```

### 2. Use Composed Middleware
```typescript
// ✅ CORRECT - Use pre-composed middleware
router.get('/', campaignGM, handler);

// ❌ VERBOSE - Manual composition (works but verbose)
router.get('/', requireAuth, loadCampaignMembership, requireGM, handler);
```

### 3. Campaign ID Location
`loadCampaignMembership` reads the campaign from `req.params.campaignId` only.
A `campaignId` in the request body or the query string is ignored, so a
request cannot pick which campaign it is checked against. A guarded route
needs `:campaignId` in its own path, or in the path it is mounted at with a
router created as `Router({ mergeParams: true })`; without it, the guard
answers 400 "Campaign ID is required".

```typescript
// ✅ CORRECT - campaignId in the route path
router.get('/:campaignId/notes', campaignMember, handler);

// ✅ CORRECT - campaignId in the mount path, read through mergeParams
app.use('/api/campaigns/:campaignId/maps', mapRoutes); // mapRoutes = Router({ mergeParams: true })
router.get('/', campaignMember, handler);

// ❌ WRONG - no campaignId in the path; a body campaignId is not read
router.post('/notes', campaignMember, handler); // always 400
```

### 4. A Change That Waits Asks the Role Again
A guard reads the role as the request arrives. A change that then waits, for a
lock, a queue or a package's row, asks it again in the transaction that makes
it, and the refusal undoes the transaction. A map's change goes through
`withMapsLockedForGm` (routes) or `withMapLockedFor` (events); a change of the
campaign's own row through `changeCampaignAsGm`, and any other write of the
GM's through `writeAsGm`, which asks once it is written (`services/gmNow.ts`);
a transaction of its own calls `holdToGm`. A change that may wait for long
goes through `changeThatWaits` (`services/changeThatWaits.ts`), which is given
whose change it is, since each account may have only so many waiting, as `writeAsGm`
does: it runs again from its start, so it does nothing its transaction cannot
undo. Placing a file asks
`canPlaceAssetAtScope` again (`placeAsset` in `routes/assets.ts`). A
character's owner may also change it, and a file has a rule for each scope, so
those routes run again from the start where what they were judged by has
changed (`judgedAsItIsNow` in `services/judgedAgain.ts`; `changeAsJudged` in
`services/assetGrounds.ts` for a delete, a move or a save of a file). The
deletion of a campaign asks for its owner and for `isAdminNow`
(`services/permissions.ts`) once it has the row (`deleteCampaignAndFiles`).
A change an administrator makes to someone's account, or to someone else's API
key, goes through `changeAsAdmin` (`services/platformAdmins.ts`), and its
deletion asks `holdToAdmin`. A change of how people sign in asks both that and
`holdToPassword`. An update, a restore, a switch and a removal of a game
system, and the import of the SRD creatures, ask it once their work is done,
so the row of the administrator's account is held for a moment only. What no
transaction can undo begins with `beginAsAdmin`: the restore of a backup,
which asks after the upload, the unpacking and the safety backup, just before
the database is replaced, and the deletion of leftover files, which asks once
the folders are read. One who is no administrator any more is answered as
`requireAdmin` answers them. A character template's change
asks `canModifyTemplate` again (`holdToEditor` in `routes/characterTemplates.ts`).

```typescript
// ✅ CORRECT - the role is asked once the campaign's row is held. One who is
// not the GM any more is refused with a Refused, which `route` answers.
router.put('/:campaignId', campaignGM, route('update campaign', async (req, res) => {
  const campaign = await changeCampaignAsGm(senderOf(req), (tx) => tx.campaign.update({ where: { id }, data }));
  return res.json({ campaign });
}));
```

### 5. TypeScript Types
```typescript
// ✅ CORRECT - `route` gives the handler an AuthenticatedRequest
router.get('/', campaignMember, route('fetch the maps', async (req, res) => {
  const role = req.campaignMembership!.role;  // TypeScript knows this exists
}));

// ❌ WRONG - Using generic Request
router.get('/', campaignMember, async (req: Request, res: Response) => {
  const role = req.campaignMembership.role;  // TypeScript error!
});
```

---

**Quick Summary:**
1. Use `authenticated` for routes requiring login
2. Use `adminOnly` for admin-only routes
3. Use `campaignMember` or `campaignGM` for campaign routes
4. Use the permission helpers in `services/permissions.ts` that routes already call (`canControlToken`, `canReadMap`, `canDeleteCampaign`, …) for rules the guards cannot express, and decide a record's rule from the record itself
5. Always check permissions server-side, never trust client
6. Use `AuthenticatedRequest` type for TypeScript autocomplete
