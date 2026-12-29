# CozyVTT WebSocket Documentation

> **This is not a public API.** These events are the ones CozyVTT's own web
> client sends and receives. They are not versioned, carry no compatibility
> promise, and may change shape or disappear in a point release. A program
> *can* use them: signing in with `POST /api/auth/login` returns a session
> cookie that authenticates the Socket.io connection as that user, with that
> user's permissions and no stability promise.

## Table of Contents

1. [Overview](#overview)
2. [Connection Setup](#connection-setup)
3. [Authentication](#authentication)
4. [Event Reference](#event-reference)
5. [Token Movement — a worked example](#token-movement--a-worked-example)
6. [Fog, lighting and explored memory](#fog-lighting-and-explored-memory)
7. [Drawings on the map](#drawings-on-the-map)
8. [Error Handling](#error-handling)
9. [Client Examples](#client-examples)
10. [Testing](#testing)
11. [Event Inventory](#event-inventory)

---

## Overview

CozyVTT uses Socket.io for real-time bidirectional communication between clients and server. WebSocket connections enable features like:

- Real-time token movement
- Dice roll synchronization (public and secret rolls)
- In-game chat, whispers to one member included
- Map switching (the GM's `map.change`)
- Wall segment management (add, remove, bulk operations) and doors
- Light sources, manual fog of war and explored memory
- Map pings
- Drawing on the map, the previews of strokes on their way and the laser pointer
- Spirit layer control and per-token visibility
- Initiative tracker (combat state, turn advancement)
- Announcements of the session lifecycle (`session.started`, `session.paused`, `session.resumed`, `session.ended`)
- Vibe tracker updates
- Atmosphere effects and ambient audio
- Character HP updates

Five things people expect on the socket are not there:

- **Creating, editing and deleting a token** are REST calls (`POST`, `PUT` and
  `DELETE` under `/api/campaigns/{campaignId}/maps/{id}/tokens`). There is no
  token event for them: when the map is the one the campaign is showing, each
  route sends `map.changed` (the event `map.change` sends) to the GM, and to
  each member to whom what they are sent of the token changed, with the map as
  they may see it, and the initiative order to those for whom it changed. The
  map goes up to 100 ms after the change, at most once in that time for each
  map and each user who changes its tokens, and as it stands then, so a burst
  of one user's changes arrives as one map. A script needs to send nothing more, and a player's edit
  to a token they control reaches the table the same way. Moving a token is the
  one token change with socket events of its own (below).
- **Starting, pausing, resuming and ending a session** are REST calls too
  (`POST /api/campaigns/{campaignId}/sessions`, then `PUT .../sessions/{sessionId}/pause`,
  `PUT /api/campaigns/{campaignId}/resume` and `PUT .../sessions/{sessionId}/end`). The
  socket only carries the `session.*` announcements the server broadcasts when
  one of them happens.
- **Saving the vibe periods** is a REST call (`PUT /api/campaigns/{campaignId}/vibe`,
  or `vibeSettings` in `PUT /api/campaigns/{campaignId}`, which saves them the same way);
  switching period is `vibe.update`. The save sends every connected member
  `vibe.settings.updated` with `campaignId`, the stored `vibeSettings`,
  `currentVibe`, `updatedBy` and `timestamp`. `currentVibe` is the period in
  force under the spelling it was saved with, or `null` once that period was
  renamed or deleted. When the period in force has a new track,
  `atmosphere.audio.updated` follows with it if the table was playing the old
  one or nothing; when the vibe ends while its track plays, with none. A track
  the GM put on over the vibe is left playing.
- **Saving Campaign Settings** is a REST call (`PUT /api/campaigns/{campaignId}`).
  When the save carries the name, description, game system, chat cooldown or
  **Players may draw**, changed or not, every connected member is sent
  `campaign.settings.updated` with `campaignId`, `name`, `description`,
  `gameSystem`, `chatCooldownEnabled`, `chatCooldownSeconds` and
  `playersMayDraw` as stored. `gameSystem` is the id the campaign stores:
  one of the three systems CozyVTT ships, the id of an installed game
  system package, or `null`. A refused save sends nothing.
- **A game system package changing** under a campaign is told with
  `gameSystem.changed`, with `{ campaignId, gameSystem, change }`:
  `gameSystem` is the package's id and `change` says what happened. It is
  sent to every connected member of each campaign on the package, and of
  each other campaign whose creature, token template or map token labelled
  with the package the change wrote, once the change is committed, and a
  page answers it by reading again what the
  package decides: the list of game systems and the package's definition,
  the campaign with its characters, the roster, the map on screen and an
  open character sheet. Three changes send it. `removed`, when a
  platform administrator removes the package
  (`DELETE /api/admin/game-systems/{id}` with `confirmId`), which converts
  the campaign, its characters and its creatures to no game system: the
  campaigns that were on it are sent `campaign.settings.updated` with
  `gameSystem: null` and their other settings as stored first, then
  `gameSystem.changed`. `updated` and `restored`, when an administrator
  updates the package (`PUT /api/admin/game-systems/{id}`) or restores
  its previous version (`POST /api/admin/game-systems/{id}/restore`) and
  the definition changes, which may move values on its characters' sheets
  and its creatures' stat blocks. A campaign that is not on the package is
  sent only `gameSystem.changed`, and only where the change wrote one of
  its creatures. Edit Token drops a stat block change still waiting to be
  saved when the event names the package that stat block is labelled with.
- **Handing the GM's seat to another member** is a REST call
  (`PUT /api/campaigns/{campaignId}/gm`, also answered at `.../dm`, the path
  versions before 1.7.0 gave it). The campaign is then sent
  `campaign.gm.transferred` with `campaignId`, `previousGmId` and `newGmId`.
  1.7.0 also sent the payload as `campaign.dm.transferred`, and both with
  `previousDmId` and `newDmId`; 1.8.0 sends neither the old name nor the old
  fields.

### Architecture

```
┌─────────────────┐         WebSocket         ┌─────────────────┐
│                 │ ◄─────────────────────────► │                 │
│  Client A (GM)  │         Socket.io          │  CozyVTT Server │
│                 │ ◄─────────────────────────► │                 │
└─────────────────┘                             └─────────────────┘
                                                         ▲
                                                         │
                                                         │
                                                         ▼
                                                ┌─────────────────┐
                                                │  Client B       │
                                                │  (Player)       │
                                                └─────────────────┘
```

### Room Structure

**User Rooms:**
- Each user has a personal room (userId), holding every socket of theirs in every campaign they have open
- The server uses it to reach all of them at once: `invitation.received`, a role change, a removal or a leave, an ended sign-in
- A whisper does not go through it: it goes to the sender's and the recipient's sockets in the campaign it was sent in

**Campaign Rooms:**
- Each campaign has a room (campaignId)
- Members join via `authenticate` event
- One campaign per connection: authenticating a connection into another
  campaign leaves every other campaign room first, and each of those gets
  `user.left` and a fresh `presence.state`. `authenticate` events on one
  connection are handled one at a time, so two sent together end with the
  connection in the last campaign only
- Every broadcast that reads a connection's role skips a connection whose
  campaign is not the room being broadcast to
- Deleting a campaign empties its room: every connection in it gets
  `campaign.access.revoked` with reason `campaign-deleted` ("This campaign was
  deleted.") and forgets the campaign
- Used for broadcasting game events. A map's own events reach only those who
  may read the map: every member for the campaign's current map, the GM's
  sockets for any other (see **A map a player may read is the campaign's
  current one** under Fog, lighting and explored memory)

---

## Connection Setup

### Client-Side Connection

```javascript
import io from 'socket.io-client';

// IMPORTANT: Must be logged in via REST API first
// Session cookie required for authentication

const socket = io('http://localhost:4000', {
  withCredentials: true,  // Send session cookie
  transports: ['websocket', 'polling']
});

// Connection established
socket.on('connect', () => {
  console.log('Connected:', socket.id);
});

// Server acknowledges connection
socket.on('connected', (data) => {
  console.log('User ID:', data.userId);
  console.log('Timestamp:', data.timestamp);
});

// Connection errors
socket.on('connect_error', (error) => {
  console.error('Connection failed:', error.message);
});

// Disconnection
socket.on('disconnect', (reason) => {
  console.log('Disconnected:', reason);
});
```

**The longest message the server reads is 1,000,000 bytes** (Socket.IO's `maxHttpBufferSize`, counted as the client sends the event: its packet types, then the event's name and payload as JSON). A longer one is not read: the connection closes, and the client has to connect and authenticate again. The web client sends a fog box that would be longer in parts (see **Manual fog of war** below).

### Prerequisites

1. **Login via REST API:**
```javascript
const response = await fetch('http://localhost:4000/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  credentials: 'include', // Important!
  body: JSON.stringify({
    email: 'you@example.com',
    password: 'your-own-password'
  })
});
```

2. **Obtain session cookie:**
- Cookie name: `cozyvtt.sid`
- Automatically sent with WebSocket handshake if `withCredentials: true`

3. **Connect to WebSocket:**
```javascript
const socket = io('http://localhost:4000', {
  withCredentials: true
});
```

A handshake a browser marks as made from another site (`Sec-Fetch-Site` of
`same-site` or `cross-site`) is refused unless its `Origin` is exactly
`CORS_ORIGIN`, as the HTTP API refuses such a request. A program that is not
a browser sends no such header and connects as above. The client's
`connect_error` fires, as for every handshake the server refuses.

The handshake accepts a sign-in with no two-factor step left to finish, made
less than 30 days ago (`REMEMBER_ME_MAX_AGE`, 30 days unless set otherwise),
whose account still exists, has no password change due and is not an
administrator past their 7 days without two-factor authentication. Anything else is refused as
the connection opens: a session that has passed
the password step but not the code, a sign-in older than 30 days, one whose
account must set a new password, must set up two-factor authentication or no
longer exists, one that has ended, and a
connection with no session cookie at all. An API key opens none. The client sees
`connect_error`, never `connect`. Over polling the answer is `403` with
`{ "code": 4, "message": "Unauthorized" }`; a WebSocket is answered `400` with
the text `Unauthorized`, which a browser does not show to a page. So that a page
is told, let it try polling after the WebSocket
(`transports: ['websocket', 'polling'], tryAllTransports: true`), and read
`description` (the status) and `context.responseText` of the error inside the
`connect_error` handler: the text is gone after it.

The sign-in is asked once more as the client joins the table, which it has ten
seconds to do once the connection is open, or the connection is closed; Socket.io's
client does it at once. A connection refused then sees `connect`, the event
`error { message: 'Unauthorized' }`, and `disconnect` with the reason
`io server disconnect`, and never `connected`. Every
`authenticate` reads the sign-in from the session store again (still there,
past the two-factor step, under 30 days old, and the same user's) and the
account's two-factor deadline, so a sign-in that ends later (signing out,
expiry, a password change elsewhere) cannot join a campaign, nor can an
administrator whose 7 days ran out while the connection was open. A database
error while the deadline is checked lets the connection through, as the HTTP
API lets the request through. An open connection is also checked on a timer:
every minute it is ended once its sign-in is past the 30 days, and every five
minutes once its sign-in has left the session store, or its administrator
has run out of days, each with `campaign.access.revoked` (reason `signed-out`)
and then a disconnect.

While an administrator restores a backup, from the moment the database starts
being replaced until the restore ends, every open connection is sent
`campaign.access.revoked` with reason `signed-out` and the message "The instance is being
restored from a backup. Sign in again once it has finished." and closed, and a new connection is refused as one with no sign-in is, with the message "The instance
is being restored from a backup. Try again in a minute; everyone signs in again
once it has finished." A connection whose handshake was still
under way as the database began to be replaced, and that got in regardless, is
ended the same way once the backup is loaded, with the message "The instance was restored from
a backup. Sign in again." The restored database holds no sign-ins, so a client
signs in again afterwards, and the initiative order kept in memory is cleared.
The HTTP API answers 503 for the same span.

---

## Authentication

### Campaign Authentication

Before sending/receiving game events, authenticate to a campaign. Send
`authenticate` once `connected` has arrived: the server registers a
connection's event handlers only after the handshake's sign-in check, which
reads the database, so an `authenticate` sent on `connect` can reach it first
and is then dropped without an answer. The server sends `connected` on every
new connection, an automatic reconnect included, so that is also where a client
joins again.

```javascript
socket.on('connected', () => {
  socket.emit('authenticate', {
    campaignId: 'campaign-uuid-here'
  });
});

// Success
socket.on('authenticated', (data) => {
  console.log('Authenticated to campaign:', data.campaignId);
  console.log('Your role:', data.role); // GM, PLAYER, or SPECTATOR
});

// Error
socket.on('error', (data) => {
  console.error('Authentication failed:', data.message);
});
```

### Authentication Flow

```
1. Client emits 'authenticate' with campaignId
2. Server validates:
   - `campaignId` is given, as text ("Campaign ID required" otherwise)
   - The sign-in the connection was opened under is still signed in: still
     in the session store, past the two-factor step and under 30 days old
     (checked on every `authenticate`, not only when the connection opened);
     if not, the server answers `error` "Unauthorized" and closes the connection
   - The account is not an administrator past their 7 days without two-factor
     authentication; if it is, the same "Unauthorized" and close
   - The campaign exists and the user is a member of it. If not, the socket
     is sent 'campaign.access.revoked' (reason 'campaign-deleted', or
     'removed' or 'left' within a minute of a removal or a leave, otherwise
     'not-member'), leaves every campaign room it is in and gets no
     'authenticated'
3. In one step after that check, the socket leaves every other campaign room
   it is in, joins the campaign room and takes the campaignId and role
4. Each campaign left gets 'user.left' and a fresh 'presence.state'. A
   removal from the new campaign made meanwhile ends the join here: the
   socket is sent 'campaign.access.revoked' and no 'authenticated'
5. The server reads the membership once more: if it is gone the socket is
   sent 'campaign.access.revoked' (reason 'removed' or 'left', as the removal
   or the leave said, or 'not-member' when the server has no record of which
   from the last minute), leaves the campaign and gets no 'authenticated'; if
   the role changed, the socket takes the new one
6. Server emits 'authenticated' to client, with the role from step 5, so a
   state request sent on hearing it is answered for that role
7. If the socket was already in this campaign with the same role (a re-join),
   the server sends 'presence.state' to that socket alone; nobody else is
   told. Otherwise it broadcasts 'user.joined' to the other campaign members,
   then 'presence.state' to the whole campaign
```

### Permission Checks

All game events require campaign authentication:
- Token movement
- Dice rolls
- Chat messages
- Map changes

Specific events also check role:
- GM can move any token
- Player can only move tokens they control
- Spectator can send chat messages, whispers among them, and map pings but cannot roll dice, roll initiative, move tokens, open or close doors, draw on the map or erase a drawing, or change a character's hit points or hit dice

A change of a map waits for the changes of that map ahead of it, and one of the campaign (its vibe, its spirit layer, its dice history) for a change of the campaign being made. Its sender's role is read again when it is made. One who may do less by then (a GM who handed the role over, a player made a spectator or removed) is answered as that role is, and nothing is changed; one who may do more is held to the role they sent it with. One who has been removed is answered `Not authenticated to a campaign`, and so is one whose sign-in has ended by the time an event that waited for more than a second is made; one who only closed the page has their last change made. A player's drop of a token, and their initiative roll for it, are judged again by who controls the token and which map the table is on by then, and a drop by whether the session is paused.

`chat.message` and `dice.roll` are judged the same way, once they are stored. A message of a GM who is a player by then is a player's, and a whisper to someone who has left is refused as one to anyone outside the campaign is. An `initiative.roll` whose sender became a spectator or left just after its number was stored keeps the number; it is not put in the dice log, and nobody is sent a `dice.rolled` for it.

A change of a map (the `wall:*`, `walls:*`, `light:*`, `lights:*` and `drawing:*` events that change one, `fog:operation`, `spirit_layer.token.toggle`, `token.move.end`, `initiative.roll` and `initiative.set`) waits seven seconds at most, for the changes of that map ahead of it and for whoever else has the map, such as an update of its game system. After that the answer is `Someone else is changing this, so your change was not made. Try again in a moment.`, and a token that was carried is put back where it stands. Changes that wait for one map are made in the order they came, but for an account with more than three there, whose others go behind everyone else's, and for the GM's, which wait for three of the others' at most. An account may have 100 of these waiting, over REST and here together, and all accounts together 400, shared out, limited in size and answered as below.

`chat.message`, `dice.roll`, `dice.clearHistory`, `character.hp.update`, `character.hp.temporary`, `character.hitdice.spend`, `vibe.update`, `atmosphere.effect.set`, `atmosphere.audio.set`, `spirit_layer.toggle` and `exploration:reset` wait five seconds at most for a row that something else has, such as a campaign's while it is being deleted. After that the answer is `Someone else is changing this, so your change was not made. Try again in a moment.` Any of these, and a change of a map, that has no connection to the database in time is answered `The server is busy with other requests, so your change was not made. Try again in a moment.` One member's messages in a campaign, their rolls there and their changes of one character are made in the order the server received them. An account may have 20 changes waiting, over REST and here together: one more is answered `You have too many changes waiting already. This one was not made: try again in a moment.`, as an `error` once in ten seconds for each event or through the acknowledgement each time. All accounts together may have 100. Where all those places are taken, the account with the most waiting gives up its latest, which is answered so, for one from an account with fewer; where none has more, the one sent is answered `The server has too many changes waiting already. This one was not made: try again in a moment.` The changes an account has waiting may take 8 MB of the server's memory between them, by what they were sent with, and those of all accounts 16 MB; one alone is taken whatever its size. One past either is answered `This change is too large to wait for others just now, so it was not made. Try again in a moment.`, and so is the largest change of whoever keeps the most where all of it is taken and a change comes from an account that keeps less.

An event that changes something and whose `mapId`, `tokenId`, `segmentId`, `lightId` or `characterId` is not a string is refused as one without it is.

An event belongs to the campaign its connection was in when the server received it. Where the connection joins another campaign while the event waits, the change is still made in the first one, by the role its sender has there, and only that campaign is told of it. A connection that has left the campaign is sent nothing more of it but an `error` or an acknowledgement.

---

## Event Reference

The connection, authentication and presence events, with their payloads.
For every other event, see the [Event Inventory](#event-inventory).

### Connection Events

#### `connected`
**Direction:** Server → Client
**When:** After successful WebSocket connection, once the sign-in and the per-account connection limit have been checked; on every new connection, a reconnect included. Send `authenticate` after it
**Payload:**
```typescript
{
  userId: string;      // Your user ID
  timestamp: string;   // ISO 8601 timestamp
}
```

#### `disconnect`
**Direction:** Server → Client (automatic)
**When:** Connection lost
**Reason:** String explaining why (e.g., "transport close", "client namespace disconnect")

---

### Authentication Events

#### `authenticate`
**Direction:** Client → Server
**Purpose:** Join a campaign room
**Payload:**
```typescript
{
  campaignId: string;  // UUID of campaign to join
}
```
**Response:** `authenticated`, `campaign.access.revoked` or `error`. `error` "Unauthorized", followed by the server closing the connection, means the sign-in this connection was opened under has ended (signed out, expired, older than 30 days, or ended by a password change), or the account is an administrator past their 7 days without two-factor authentication, who must set it up first; sign in again. A campaign that does not exist, or one the user is not a member of, is answered with [`campaign.access.revoked`](#campaignaccessrevoked) (reason `campaign-deleted`; `removed` or `left` within a minute of the user's removal or leave; otherwise `not-member`), and the connection leaves every campaign room it was in. The other refusals are an `error` and leave the connection open: "Campaign ID required", and "Failed to join the campaign. Reload the page to try again." for a failure inside the server. A socket that joins the campaign it is already in, with the same role, is answered (`authenticated`, then `presence.state` to it alone) without the table being told again. Joins are under a flood ceiling; see [Flood ceilings](#fog-lighting-and-explored-memory).

#### `authenticated`
**Direction:** Server → Client
**When:** Successfully joined campaign
**Payload:**
```typescript
{
  userId: string;
  campaignId: string;
  role: 'GM' | 'PLAYER' | 'SPECTATOR';
  timestamp: string;
}
```

#### `campaign.access.revoked`
**Direction:** Server → Client
**When:** This connection may no longer use its campaign, or may not join the one it asked for: the GM removed the member, the member left the campaign (`POST /api/campaigns/:campaignId/leave`, every one of their connections to it, the one that asked included), the owner deleted the campaign, or the sign-in the connection was opened under ended (signed out, a password changed or reset, two-factor authentication turned on or off from another device, a platform role changed, the account deleted, or the instance restored from a backup), or an `authenticate` named a campaign that does not exist or one the user is not a member of. A sign-in that reaches its 30 days is told so within a minute ("Your sign-in has reached its 30-day limit. Sign in again.", or at once when a request of that sign-in is refused for it); one that expires, or is removed to keep the account at 20 sign-ins, within five minutes ("Your sign-in has ended. Sign in again."). Either way the server then closes the connection
**Payload:**
```typescript
{
  campaignId: string | null;  // the campaign the connection was in, or the one it asked to join; null if it had not joined one
  reason: 'removed' | 'left' | 'campaign-deleted' | 'signed-out' | 'not-member';
  message: string;            // a sentence for the person, e.g. "You were removed from this campaign."
}
```

What follows depends on the reason:

| `reason` | The connection afterwards | What a client should do |
| --- | --- | --- |
| `removed` | Stays open, but has left the campaign's room and is no longer authenticated to any campaign: it hears nothing from the table, and every campaign event it sends is refused. A connection that asks to join the campaign within a minute of the removal (one that was joining at the time, or reconnects) is answered the same way | Stop, show `message`, leave the campaign |
| `left` | The same as `removed`; `message` is "You left this campaign." The HTTP answer to the leave carries the same sentence, so the tab that asked may show whichever arrives first, once | The same |
| `campaign-deleted` | The same, for every connection that was in the campaign. A join of a campaign that does not exist is answered the same way, with "This campaign does not exist. It may have been deleted." | The same |
| `not-member` | The same, for a join of a campaign the user is not a member of: one they were never in, or one they left or were removed from more than a minute before. The minute is kept in the backend process's memory, so a restart starts it again with no record. `message` is "You are not a member of this campaign." and names no campaign | The same |
| `signed-out` | The server closes it straight after (`disconnect` with reason `io server disconnect`) | Do not reconnect: a new connection would be refused. Sign in again |

Before this event existed the server sent an `error` with the reason instead ("You are no longer a member of this campaign", "This campaign was deleted", or the sign-in's reason); it no longer does.

#### `user.joined`
**Direction:** Server → All Campaign Members (except sender)
**When:** User authenticates to campaign
**Payload:**
```typescript
{
  userId: string;
  timestamp: string;
}
```

#### `user.left`
**Direction:** Server → All Campaign Members
**When:** User disconnects, or authenticates the same connection into another campaign
**Payload:**
```typescript
{
  userId: string;
  timestamp: string;
}
```

> **Note:** neither `user.joined` nor `user.left` writes a chat message any more.
> They used to, and because they fire on every socket authentication and every
> disconnect — so on each page load, refresh and momentary drop — the chat log
> filled with notices. Presence is reported by `presence.state` instead.

#### `presence.state`
**Direction:** Server → All Campaign Members
**When:** Anyone joins or leaves, a member is removed or leaves the campaign, and in reply to `presence.request`
**Payload:**
```typescript
{
  campaignId: string;
  onlineUserIds: string[];   // distinct users with at least one live socket
}
```

The **whole set** is sent rather than a join/leave delta, so a client that missed
an event cannot drift out of step. A user may hold several sockets at once (two
tabs); they appear once in the list and stay in it until their last socket goes,
which is why this is derived from room membership rather than a counter.

#### `presence.request`
**Direction:** Client → Server
**Purpose:** Ask for the current set — for a view that mounted after the last
push and would otherwise show everyone offline until somebody moved.
**Payload:** None. The reply goes to the requesting socket alone.

---

### Heartbeat Events

The web client relies on Socket.io's own heartbeat and does not send `ping`. A script may send it to check that its connection still answers; the answer does not check the session. It is answered at most 10 times a second per user (see [Flood ceilings](#fog-lighting-and-explored-memory)).

#### `ping`
**Direction:** Client → Server
**Purpose:** Check connection health
**Payload:** None

#### `pong`
**Direction:** Server → Client
**Purpose:** Respond to ping
**Payload:**
```typescript
{
  timestamp: string;
}
```

---

### Error Events

#### `error`
**Direction:** Server → Client
**When:** Any operation fails
**Payload:**
```typescript
{
  message: string;  // Human-readable error message
}
```

**Common Errors:**
- "Unauthorized" - The sign-in has ended or is older than 30 days, or the account is an administrator past the two-factor deadline; the server then closes the connection. A connection with no usable sign-in is refused before it opens, with `connect_error` (see [Prerequisites](#prerequisites))
- "Not authenticated to a campaign" - Must call `authenticate` first. Also said of an event whose sender left the campaign, was taken out of it or signed out while it waited, which changed nothing
- "You do not have permission to move this token" - Permission denied
- "Token not found" - No token of the map has this id, or it is one the map would not send you and you do not control (hidden, under the fog, out of your sight or on the other plane); `token.move.start`, `token.move.end` and `initiative.roll` answer both alike
- "Token position out of bounds" - Invalid coordinates
- "Map not found" - Invalid map ID
- "Light x must be given", "Light dim radius can be at most 100" and the like - A field of the payload has a value of the wrong type or size: the field in words, then what it can be
- "Too many … at once. …" - A flood ceiling was reached; sent once, then further refusals are silent for ten seconds (see [Flood ceilings](#fog-lighting-and-explored-memory))
- "The server is busy with other requests, so this one was not made. Try again in a moment." - The event waited five minutes behind the user's own events and nothing was changed. One sent with an acknowledgement is answered through it
- "You have too many requests waiting already. This one was not made: try again in a moment." - The user has too much under way (see [What is under way](#fog-lighting-and-explored-memory)), or 20 of the user's events that need what somebody sees of a map worked out were waiting for one before them, over all the user's connections: a player's `wall:update` (the door as it stands comes after it), every `token.move.start` and `token.move.end`, the GM's too, `initiative.roll`, `initiative.request_state` (sent once in ten seconds), and the GM's `dice.roll` for a token, which answers its acknowledgement with it. A `token.move.start` is looked at twice, for whether its sender may move the token and then for who sees it carried, and is refused at either: nobody else is sent anything of the drag. A `token.move.end` that is refused for another reason may have this message in its place
- "Failed to add wall segment. Try again in a moment.", and the like for every event - Something went wrong in the server while it carried out the event: what failed, then what to do next. One sent with an acknowledgement is answered with it there. A failed join says "Failed to join the campaign. Reload the page to try again."
- "Rate limit exceeded: too many dice rolls at once. Wait a few seconds, then roll again." - The `dice.roll` ceiling was reached; sent once in the same way
- "Too many CozyVTT tabs or devices are open on this account at once (the most is 40). Close one, then reload this page." - The user already holds 40 open sockets; the server then closes this connection
- "The instance is being restored from a backup. Try again in a minute; …" - A connection that opened just before a backup began to be restored; the server closes it. One made during the restore is refused before it opens (see [Prerequisites](#prerequisites)), and those already at the table are sent `campaign.access.revoked` instead
- "Text cannot contain the null character (U+0000)." - The event's payload holds U+0000 somewhere, in any text or key, which the database cannot store. Every event is checked before its handler reads it, and one holding the character is not carried out. An event sent with an acknowledgement is answered `{ ok: false, error }` with this message through it every time, and sends no `error`; without one, `error` is sent once in ten seconds for the connection, and further refusals are silent until then, as for a flood ceiling

`error` only goes from the server to the client. Socket.io does not reserve the name, so a client can emit an event called `error`; the server ignores it, answers nothing, and writes none of its payload to the log.

---

## Token Movement — a worked example

The one subsystem documented end to end, kept because the three-event
start/move/end flow is the pattern the others follow. It is not the only
subsystem; see the [Event Inventory](#event-inventory) for the full list.

### Event Flow

```
┌─────────────────────────────────────────────────────────────┐
│                 Token Movement Lifecycle                     │
└─────────────────────────────────────────────────────────────┘

1. token.move.start
   ↓
   Client begins dragging token
   Server validates permission
   Server broadcasts to others

2. token.move (many times, throttled to 60fps)
   ↓
   Client sends position updates
   Server validates bounds
   Server broadcasts to others

3. token.move.end
   ↓
   Client finishes dragging
   Server validates permission & bounds
   Server updates database
   Server sends the final position as token.moved: on an unlit map to
   everyone the map fetch would send the token to: on a lit map to the GM
   and to each player who can see it, and on a map with fog of war only
   where the token stands on a revealed square, followed by token:appeared;
   a player who had the token and may not have it there is sent
   token:disappeared, and one who did not have it nothing; a hidden token's
   position reaches GMs only
```

### token.move.start

**Direction:** Client → Server
**Purpose:** Signal that user is starting to drag a token
**Payload:**
```typescript
{
  tokenId: string;  // UUID of token
  mapId: string;    // UUID of map
}
```

**Permission:**
- GM can move any token
- Player can move tokens where `controlledBy === userId`
- Spectator cannot move tokens, including one still named in a token's
  `controlledBy` from before they were demoted
- Nobody but the GM while the session is paused or has ended (campaign
  status `PAUSED` or `INACTIVE`): a player's `token.move.start` and
  `token.move.end` answer `error`, and their `token.move` frames are dropped.
  A refused `token.move.end` is also answered with a `token.moved` carrying
  the token's stored position and `movedBy: null`, to the sender and to
  everyone the drag's frames went to, since a pause can land mid-drag after
  those screens have drawn the frames and the drop. So is a drop refused
  because the sender may not move the token or act on its plane, whether
  that changed after the drag began or the drag's own `token.move.start`
  was refused too; when the sender has no accepted `token.move.start` for
  the token, only the sender is sent the correction. The correction goes
  only to those the map fetch would send the token to now, sight on a lit
  map and the fog of war included, so a token hidden or moved to the other plane since the
  drag began is not placed on anyone's screen. On a lit map, a screen whose
  frames took the token away is sent `token:appeared` with it first, and
  one whose frames brought the token into sight but cannot see where it
  stands is sent `token:disappeared`
- One connection's `token.move.start` and `token.move.end` for the same
  token are handled one after the other, in the order they arrive, so a
  drop sent right behind its pick-up (as the web client's arrow keys send
  the two) is judged after the pick-up, and the pick-up's broadcast reaches
  others before the drop's. Events for different tokens do not wait for
  each other. A `token.move.start` that has to wait for the drop before it is
  one of the sender's changes that wait for a map, refused as those are

**Validation:**
- `tokenId` and `mapId` must be non-empty strings (`error` "tokenId and mapId required" otherwise)

**Broadcast:** `token.move.start` to the members the map fetch would send this token to (every GM; a player only if the token is visible and on a plane they can see), the sender excluded; on a lit map, only to those who can see the token where the drag begins, and on a map with fog of war, lit or not, only to its controller and, where it stands on a revealed square, the rest. Who may be sent the drag at all, and on a lit map each player's line of sight, gets decided on this event or the first frame, and the drag's frames reuse it; it is decided again at least once a second, and at once after a change of the map's fog, of a light or a wall (a door opened or closed) that players are sent, of the map's tokens by the GM (one hidden, shown, edited, moved to the other plane, deleted, or sent to another map), of where a player's own token stands on a lit map, or of the spirit layer, shown or hidden: the frame that follows the change, one the server was still working on included, is judged by the map as it is, and carries the token as it is. A member whose role changes is sent no frame by their old role: the next one passes them by, and those after it go by the new role. Where such changes come faster than the server can decide, the drag goes on to the GM's sockets alone, and is decided for the rest again a quarter of a second later at the earliest; the drop reaches everyone it should as always. So it does where the players' tokens look out on so much together, dozens of them on a map with thousands of walls, that the server follows only the first of the players: the others are sent nothing of the drag. Each frame's position is tested against the sight decided last. `movedBy` names the mover; while the token is obscured it is null for anyone but the GM and the mover, since its controller is part of what obscuring hides.
**Broadcast Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  movedBy: string | null;
}
```

**Example:**
```javascript
socket.emit('token.move.start', {
  tokenId: 'token-123',
  mapId: 'map-456'
});

// Other clients receive:
socket.on('token.move.start', (data) => {
  console.log(`${data.movedBy} started moving token ${data.tokenId}`);
  // Show drag indicator on UI
});
```

---

### token.move

**Direction:** Client → Server
**Purpose:** Update token position during drag
**Throttling:** the server passes on at most one `token.move` per 16 ms (about 60 a second) from each connection; frames that arrive inside that window are merged into the last one, without an answer. Those that arrive while the server is working out who sees the token, which takes seconds on a lit map with thousands of walls, wait for it, and only the newest of them is passed on. A user's frames are also held to 150 a second across all their connections, dropped without an answer past that (see [Flood ceilings](#fog-lighting-and-explored-memory)). The web client sends no more than one frame every 16 ms.
**Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  x: number;        // Column, in cells from the left edge (whole numbers from the web client on a square map)
  y: number;        // Row, in cells from the bottom edge (whole numbers from the web client on a square map)
}
```

**Only inside a drag:** a frame is passed on only while its drag goes on, which
is from the connection's `token.move.start` for that token to its next
`token.move.end` for it, as the server receives them. A frame sent with no
`token.move.start` before it, one sent after the drop, and one the drop
overtook while the server was still reading it are dropped without an answer,
so no frame of a drag follows its drop's `token.moved`, a refused drop's
included. Any `token.move.end` that names the token ends the drag, even one
refused for its `mapId` or for being past its flood ceiling. Past the ceiling
nothing else of it is read: the token stays where it is stored, and is put back
as after any [refused drop](#tokenmoveend). A `token.move.start` that was
refused still opens the drag, and the frames are then judged by their own
checks: a player who picked a token up while the session was paused is let
through once it resumes. It opens none when it was past its flood ceiling, or
named a map the sender may not read, a token that is not on that map, or one
the sender is not sent and does not control. A drag also ends when one of its
frames finds the token gone from the map, when a frame read before its
`token.move.start` has been judged names a token the sender does not control,
when its connection has picked up 20 others since, the most one connection may
be dragging (the token goes back to where it is stored, on every page its drag
reached), and when its connection closes or leaves the campaign, so after a
reconnect send `token.move.start` again before more frames, once `authenticated` has
arrived. The web client does so for a token held through the reconnect.

**In order:** a drag's frames go out in the order they were sent. One the server
is still reading when a later frame of the same drag goes out is dropped without
an answer, so it never leaves other clients showing an earlier position.

**Permission:** the same as `token.move.start`, and checked again here on every
event, since control can be taken away during a drag.
- GM can move any token
- Player can move tokens where `controlledBy === userId`
- Spectator cannot move tokens

Once the position is on the map (see Validation), a move the sender is not
allowed to make is dropped without an `error`, because this fires up to 60 times
a second and one error per frame would be its own problem. `token.move.end`
answers properly. One that names a token the sender does not control ends the
drag, as one that names no token does: the frames after it are outside a drag.

**Validation:**
- Coordinates must be finite numbers, counted in grid squares. A fraction is passed on as it is sent, on a map of any type: the drop decides what is stored
- X must be >= 0 and < map.width (the map's width in squares)
- Y must be >= 0 and < map.height (the map's height in squares)
- A position off the map is answered with `error` "Token position out of bounds" on every frame that arrives once the drag's `token.move.start` has been judged, and this check comes before the permission check, so a sender who may not move the token gets it too. Other invalid data (a frame outside a drag, a missing id, a coordinate that is not a finite number, a map the sender may not read) is ignored without an answer, and nobody is sent the frame

**Broadcast:** `token.moved` to the members the map fetch would send this token to (every GM; a player only if the token is visible and on a plane they can see), the sender excluded. On a lit map each frame goes to the GM and to the players whose tokens can see the token at that frame's position, tested against the line of sight decided for the drag (see `token.move.start`). A player who had the token and cannot see the frame's position is sent `token:disappeared` instead, once, and no frames while it stays out of their sight. A player who does not have the token and can see the frame's position is sent `token:appeared` first, with the token at that position and only the fields they may have, then the frame; this is also how a cancelled drag's last frame gives the token back to a player who lost sight of it on the way. On a map with fog of war the same holds by the fog, on a lit map beside their sight: a frame whose position puts the token's centre on a covered square goes to the GM and the token's controller, the frame that takes the token under the fog is `token:disappeared` to everyone else who had it, and the one that brings it out is `token:appeared` and then the frame. The drop (`token.move.end`) then decides as before.
**Broadcast Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  x: number;
  y: number;
  dragging: true;          // always set on a frame; absent on the drop
  movedBy: string | null;
}
```

**Throttling Implementation:**

Frames sent faster than one every 16 ms are not all passed on: the first goes
out at once, then at most one every 16 ms, always the latest one sent, so the
last frame of a drag is never lost.

```typescript
// Server-side (utils/throttle.ts), one per connection
const handleTokenMove = throttle(async (socket, data, drag) => {
  // Validate, and broadcast while `drag` still goes on
}, 16); // 16ms = ~60fps

socket.on('token.move', (data) => {
  const drag = carrying.get(data.tokenId); // set by token.move.start, cleared by token.move.end
  if (drag) handleTokenMove(socket, data, drag);
});
```

**Client-Side Best Practice:**

> A frame is marked `dragging: true`, and the drop's `token.moved` is not. Treat a frame as where the token is being carried: draw it there, but keep the token's position, and so the sight, lighting and explored memory that follow from it, where it was until the drop arrives. A frame that returns the token to its own position ends the hold.
>
> A cancelled drag must send one more `token.move` back to the square the token was picked up from. The server writes nothing for a cancel, and without that frame every other client keeps showing the last position it received.

```javascript
// Positions are grid squares, not pixels. pointerToMapPixels stands for
// whatever undoes the canvas's pan and zoom; gridSize is pixels per square.
function toSquare(event) {
  const { px, py } = pointerToMapPixels(event);
  // Pixels count down from the top, rows up from the bottom.
  return { x: Math.floor(px / currentMap.gridSize), y: currentMap.height - 1 - Math.floor(py / currentMap.gridSize) };
}

// Send updates as the pointer moves, at most one every 16 ms. The server
// passes on no more than that from one connection and merges the rest into
// the latest, so frames sent faster are bandwidth for nothing.
let lastFrameAt = 0;
function onMouseMove(event) {
  const now = performance.now();
  if (now - lastFrameAt < 16) return;
  lastFrameAt = now;

  const { x, y } = toSquare(event);

  socket.emit('token.move', {
    tokenId: currentToken.id,
    mapId: currentMap.id,
    x,
    y
  });
}

// Receive updates. The sender is left out of drag frames, so apply every
// token.moved: one naming yourself confirms your drop, and one after a refused
// drop puts the token back.
socket.on('token.moved', (data) => {
  updateTokenPosition(data.tokenId, data.x, data.y);
});
```

---

### token.move.end

**Direction:** Client → Server
**Purpose:** Finalize token position and save to database
**Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  x: number;        // Final column, in cells from the left edge: a whole number on a square map
  y: number;        // Final row, in cells from the bottom edge: a whole number on a square map
}
```

**Permission:**
- Same as `token.move.start`
- GM can move any token
- Player can only move assigned tokens

**Validation:**
- `tokenId` and `mapId` must be non-empty strings (`error` "Invalid token move data" otherwise)
- On a map whose `gridType` is `square` the coordinates must be whole numbers. On a map of any other type they may hold a fraction, and are stored to a thousandth of a cell (3.12345 as 3.123). On every map they must be finite numbers. A drop that breaks this answers `error` "Invalid token move data", and the token is put back as below. The map's type is the one it has as the drop is stored
- Position must be within map bounds
- Token must exist
- User must have permission
- A drop whose footprint (the token's `size`) would hang off the far edge is moved back until it fits, as the client does before sending; the stored position and every `token.moved` carry the corrected `x` and `y`

**A refused drop:** a drop refused for control, for the spirit layer, for a paused session, for a position off the map or for one the map does not take (a fraction on a `square` map, or a coordinate that is not a finite number) is answered with `error`, and then with a `token.moved` giving the token's stored `x` and `y`, with `movedBy` null since nobody moved it. No frame of the drag follows it. Who is told is the sender, whose screen has drawn the drop, and every connection the drag's frames reached, each judged by the token as it stands: its plane, whether it is hidden and, on a lit map, the connection's sight, and with fog of war the square it stands on. A connection that may have the token there is sent the `token.moved`, with `token:appeared` first if a frame had carried the token out of its view. One that may not is sent `token:disappeared` if it still had the token, and the sender is sent nothing more than the `error`. A map the GM made smaller during a drag is how a drop the client checked ends up off the map; the position sent back is the one the map holds at that moment. A drop past the event's flood ceiling, one refused because 20 of the sender's events wait already, one whose `mapId` is missing, empty or no text, and one that fails ("Failed to finalize token movement. Try again in a moment.") are not stored, and the token is put back in the same way: on every page the drag's frames reached where the drop ended a drag, and otherwise on the sender's own, on the map the drop or its pick-up names. The sender is told so at most 10 times a second for drops that ended no drag. A drop refused because the sender has too much under way (see **What is under way** below) is the one that puts nothing back: the server has not looked at it, so the drag goes on, and the next `token.move.end` for the token ends it.

**Database Update:**
- Updates `Map.tokens` JSON array
- Persists final position

**Broadcast:** `token.moved` to the members the map fetch would send this token to (every GM; a player only if the token is visible and on a plane they can see), the sender included. On a lit map the GM's sockets get `token.moved`, and each of those players is tested against their sight where the token stopped: one who sees it gets `token.moved` and then `token:appeared` (with the token as that player is sent it: never notes or a stat block, hit points only when its bar is on or the token is theirs, darkvision only for their own, and an obscured token as a shape with no identity), one who does not and had it (they saw it where it stood, or a frame of the drag had given it to them) gets `token:disappeared`, and one who neither sees it nor had it gets nothing. When the token is one of that player's own, whoever moved it, their sight has moved with it, so they are also sent `token:appeared` for every other token it now shows them, and `token:disappeared` for each they had that it no longer does. On a map with fog of war the GM and the token's controller get `token.moved` wherever it stops. Everyone else gets `token.moved` and then `token:appeared` where its centre is on a revealed square, and on a lit map in their sight too; elsewhere they get `token:disappeared` if they had the token where it stood before, or a frame of the drag had given it to them, and nothing otherwise. A player told it has gone by the frame that took it from their page is not told again by the drop, unless what they are sent of the map has changed or they have read or been sent the map or a token since, when their page may have it back. A hidden token's final position reaches GMs only. `movedBy` is null for anyone but the GM and the mover while the token is obscured. A token whose stored position had a side that is no finite number was the GM's alone, so when the drop puts it down on the map the table is on, players are sent `map.changed` as well.
**Broadcast Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  x: number;
  y: number;
  movedBy: string | null;
}
```

**Why broadcast to sender?**
Provides confirmation that database update succeeded. Client can use this to:
- Remove "saving..." indicator
- Revert if position doesn't match expected
- Handle optimistic UI updates

**Example:**
```javascript
// Client finishes drag
function onMouseUp(event) {
  const { x: finalX, y: finalY } = toSquare(event);  // whole squares, as above

  socket.emit('token.move.end', {
    tokenId: currentToken.id,
    mapId: currentMap.id,
    x: finalX,
    y: finalY
  });

  // Show "Saving..." indicator
  showSavingIndicator();
}

// Receive confirmation
socket.on('token.moved', (data) => {
  // Remove "Saving..." indicator
  hideSavingIndicator();

  // Update UI with final position
  setTokenPosition(data.tokenId, data.x, data.y);

  console.log('Token saved:', data);
});
```

A carried token's release comes from its carrier. When a socket disconnects
partway through a drag, or leaves the campaign while its connection stays open
(its member removed or leaving, or the socket authenticating into another campaign),
every socket its frames reached is sent `token.moved`
with the token's stored position and `movedBy: null`, or `token:disappeared`
where that socket would not be sent the token now (decided from the map as it
is then, so a token the GM has since hidden or moved to the other plane is not
given away), and no screen keeps drawing it at the last frame.

---

## Fog, lighting and explored memory

Three things decide what a player's map shows, and each has one source of truth.

**Flood ceilings.** Every event below has a per-user ceiling, counted across all of that user's sockets, so opening more connections does not multiply it. They are abuse ceilings. Every event whose row says "`error` once", and `exploration:reveal`, has a ceiling at least five times the busiest real use of that event, from the web client at a fast table or from the community MCP bridge, so nobody playing reaches one; a test plays that use and fails if one drops below five times it. The silent ceilings are not all held to that: `token.move` allows 150 frames a second against about 60 a second from one drag, `drawing:preview` 60 frames a second against the draw tool's 20, and `map.ping` is kept low on purpose, since a ping is a deliberate gesture. An event past its ceiling changes nothing. Where the table says "`error` once", the socket that sent it gets one `error` saying so (the text says what was refused and what to do: most start "Too many", and the dice refusal starts "Rate limit exceeded"), and any further refusals of that event on that socket in the next ten seconds are silent. Nothing is logged per refusal, so a flood fills neither the socket nor the log. A `dice.roll` is counted before its contents are checked, so a malformed roll, or one from a spectator, uses the allowance as a valid one does.

| Event | Ceiling per user | Past it |
| --- | --- | --- |
| `authenticate` | 50 every ten seconds; a page joins once per socket and again after each reconnect | `error` once |
| `chat.message` | 50 a second and 300 a minute; the campaign's chat cooldown, when the GM turns it on, applies as well, and only a message that was stored starts it | `error` once; a message sent with an acknowledgement is refused through it, every time |
| `character.hp.update` | 50 a second | `error` once |
| `character.hp.temporary` | 20 a second | `error` once |
| `character.hitdice.spend` | 50 a second | `error` once |
| `token.move.start` | 30 a second | `error` once |
| `token.move.end` | 30 a second, a budget of its own | `error` once |
| The GM's events: `map.change`, `atmosphere.effect.set`, `atmosphere.audio.set`, `vibe.update`, `spirit_layer.toggle`, `spirit_layer.style_change`, `spirit_layer.token.toggle`, `initiative.add`, `initiative.remove`, `initiative.set`, `initiative.reorder`, `initiative.start`, `initiative.next`, `initiative.end`, the GM's own `initiative.roll`, `dice.clearHistory`, `exploration:reset` | 50 a second, each | `error` once; `dice.clearHistory`, `initiative.reorder` and `atmosphere.audio.set` are refused through the acknowledgement, every time, when there is one |
| `drawing:add` | 20 a second and 300 a minute; each is a write under the map's lock | `error` once; an add sent with an acknowledgement is refused through it, every time |
| `drawing:remove` | 20 a second | `error` once; through the acknowledgement when there is one |
| `drawing:clear_mine` | 5 every ten seconds | `error` once; through the acknowledgement when there is one |
| `drawing:clear` | 5 every ten seconds, a budget of its own | `error` once; through the acknowledgement when there is one |
| `token.move` (drag frames) | 150 a second; the server also passes on at most one frame per 16 ms per socket | dropped silently |
| `dice.roll` | 50 a second and 200 a minute; a spectator's roll is counted, then refused before its fields are read. A player's `initiative.roll` counts against the same budget, before anything in it is checked | `error` once, starting "Rate limit exceeded"; a roll sent with an acknowledgement is refused through it, every time, which the web client's dice panel waits out |
| Wall and light edits (`wall:add`, `wall:remove`, `wall:split`, `wall:update`, `walls:replace`, `light:add`, `light:remove`, `light:update`, `lights:replace`) | 40 a second between them; a player's edit is counted before it is refused as the GM's, so a player is told "Only GMs can …" at most 40 times a second | dropped silently; refused through the acknowledgement, every time, when there is one |
| `fog:operation` | 10 a second | dropped silently; refused through the acknowledgement, every time, when there is one |
| `exploration:reveal` | 65 a second, five times the 13 reports one sight of the largest map is sent in, so four tabs of one player seeing it at once are all taken; what they report is written at most once a second per map and user | dropped silently |
| `map.ping` | 10 every ten seconds | dropped silently |
| `ping` | 10 a second; the web client never sends it | `error` once |
| `drawing:preview` (preview frames and the laser pointer) | 60 a second, every stroke and socket together; the draw tool sends at most 20 | dropped silently |
| The requests a client makes when it opens a map or reconnects (`walls:request`, `lights:request`, `fog:request_state`, `exploration:request`, `drawings:request`, `presence.request`, `initiative.request_state`) | 5 a second, each; a client sends each once per load | dropped silently |

An `initiative.request_state` from the GM while nothing is in the order is answered from memory without any database work. A player's or a spectator's is answered after the same reads as during a fight, so how long the answer takes does not tell no fight from one whose combatants they are not sent. For the same reason a change of a map, its fog or its tokens, a member's new role and a character's new picture do not wait for the `initiative.state` they set off: it is sent on its own, before or after the change's answer and its other events, one read of the order at a time for a campaign, and once more after it for every change made meanwhile. One that cannot be read is tried twice more, a second apart.

**Connections per user.** One user may hold at most 40 sockets open at once, in every campaign together; each campaign page is one, and a connection that dropped without closing counts until its heartbeat times out, up to 85 seconds later. The next one is answered with `error` ("Too many CozyVTT tabs or devices are open on this account at once …") and closed before it can join anything. Ten connections more may be open that have not joined the table yet, which each has ten seconds to do; the server closes one past those at once. Every fan-out to a campaign is worked out per socket, so this bounds how far one account can multiply what everyone else's events cost.

**Every event from one socket.** Besides each event's own ceiling, one socket may send at most 500 events a second, every event together, those no handler takes included; a page at a fast table sends under 80. Past that, an event is dropped before any handler reads it, and one sent with an acknowledgement is not answered; the socket gets one `error` ("Too many messages at once from this page, so some were dropped. …") and any further ones in the next ten seconds are silent. This is counted per socket, and the ceilings above per user. `authenticate` and the requests a page sends to load a map (`walls:request`, `lights:request`, `fog:request_state`, `exploration:request`, `drawings:request`, `presence.request`, `initiative.request_state`) are neither counted nor dropped, since socket.io sends them after whatever a page queued while its connection was down; their own ceilings bound them.

**What is under way.** The server keeps what each event was sent with until it has carried it out and told the pages, or given it up, and counts that together with the user's REST requests that change something and are not answered yet. One user's may come to 8 MB as the server holds it, with the checked copy a change is made from: four to six times the length of the JSON for a list of walls or text, and up to fifty times for a list of empty objects; 2 MB more are let in of what a page cannot do without (`token.move.end`, `authenticate` and the requests that load a map). Everybody's together may come to 16 MB, of which one user has at most half of what the others leave, with 6 MB besides for those who have no more than 256 KB under way. One event that would take more than 8 MB by itself is refused with "That is too large to send in one request." An event past it is refused before its handler has it, with "You have too many requests waiting already. This one was not made: try again in a moment.", through its acknowledgement every time and as `error` once in ten seconds. A client that waits for the answer to a large edit before it sends the next never comes to it.

**Messages that arrive slowly.** What has come of a message is kept until the rest has. All that is kept so, everybody's together, may come to 6 MB: past it, the connection that has kept one longest is cut off, of the account that has the most, and the next, until there is room. A message that comes in more than 512 WebSocket frames, or in more than 10,000 pieces of the network, ends its connection too. Socket.io's own clients send a message in one frame, and a browser splits a megabyte into a few dozen.

**A client that does not read.** The server holds what it cannot send yet to a socket whose client is not reading, and ends that connection once more than 10,000 packets, or 16 MiB of them, wait, or once the account has more than 20 MiB waiting over all its connections together; the connection whose send takes it past is the one ended. Where more than 24 MiB wait for everybody together, the fullest connection of the account with the most waiting is ended, and the next, until there is room. It is counted as the server holds it: two bytes for each character that waits, 1,000 for each packet besides, and what was handed to the network until the client has taken it. The connection is cut off, without a closing message. A page that far behind reconnects and asks for the table again, as after any dropped connection. A whole state (`fog:updated`, `fog:cells`, `walls:replaced`, `lights:replaced`, `drawings:state` and `exploration:state`, for one map, and one member's memory) still waiting for a socket, with nothing but other whole states queued after it, is dropped when a newer one of the same is sent: the page gets the newest alone. One with anything else queued after it stays, so the two arrive in order.

**A chat message can be answered.** `chat.message` takes `content` (text, up to 2000 characters before it is trimmed), `type` (`PLAYER` or `GM`, and `DM`, the GM's type as versions before 1.7.0 sent it, is read as `GM`; only the GM's choice counts, and a player's message is always `PLAYER`), `clientId` and `recipientId`. Pass an acknowledgement function as the last argument and the server answers it once: `{ ok: true, id }` with the stored message's id, or `{ ok: false, error }` with the refusal (`Message content required`, `Message too long. Maximum 2000 characters.`, `Rate limit: wait <n>s between messages.` from the campaign's cooldown, the flood ceiling's message, and the rest), and sends no `error` event for that message. Without one, a refusal is an `error` event, as for every other event. `clientId` is the sender's own name for the message, 1 to 64 letters, digits, hyphens or underscores: it comes back on the sender's own copy of the broadcast, so a client can match the copy it showed while sending, and a message sent again with the same `clientId` within 10 minutes is not stored or sent again, and is answered with the first message's id, unless a backup was restored since: it is then a new message. The broadcast is sent to each member's sockets one by one; every member is sent a message to everyone.

**A whisper goes to two people.** `chat.message` with `recipientId`, the user id of a member of the campaign, is a whisper to them: it is stored as type `WHISPER` naming them, whatever `type` was sent, and the broadcast, which then carries `recipientId` and `recipientName` too, is sent to the sender's sockets and the recipient's sockets in this campaign and to nobody else. The GM is sent a whisper only when they are one of the two, and a connection the recipient has open to another campaign is not sent it. Any member may whisper, spectators too, to any current member but themselves. A whisper to yourself is refused with `You cannot whisper to yourself`; one to someone who is not a member of the campaign, or with a `recipientId` that names nobody or is not a user id, with `That person is not in this campaign`. Nothing is stored for a refused whisper, and it does not use up the sender's chat cooldown; a whisper that is sent counts against the cooldown and the flood ceiling as any message does. A resent `clientId` is answered with the first message's id even if the recipient has left since. The chat history (`GET /api/campaigns/:campaignId/messages`) follows the same rule.

**A dice roll and a clear of the history can be answered.** Pass an acknowledgement function with `dice.roll` and the server answers it once: `{ ok: true, id }` with the stored roll's id, or `{ ok: false, error }` with the refusal (the ones below, `Spectators cannot roll dice`, `Invalid dice expression: …`, the flood ceiling's "Rate limit exceeded" message), and sends no `error` event for it. `dice.clearHistory` takes one the same way and answers `{ ok: true }` or `{ ok: false, error }` (`Only the GM can clear roll history`). Without one, refusals are `error` events. The web client sends every roll with one, so a refusal shows where the roll was made, and spends a hit die (`character.hitdice.spend`) only after its roll is answered `ok`. A roll that waited more than a second to be stored, and whose sender has signed out by then, is refused with `Not authenticated to a campaign`, and is neither stored nor sent. An `initiative.roll` in that place has put its number in the order by then, which stands: its roll is left out of the history, and the sender is sent the same `error`.

**A character's hit points and hit dice.** `character.hp.update` takes `characterId` and `delta`, a whole number from -100000 to 100000 (anything else answers `error` with `delta must be a whole number of hit points from -100000 to 100000`); `character.hitdice.spend` takes `characterId` and the pool's `index`. Both act only on a character of the socket's campaign, as the REST routes judge it: the character names the campaign and its owner is still a member (otherwise `Character is not in this campaign`). For 5E and Fantasy d20 a negative `delta` is damage and takes temporary hit points first; the `character.hp.updated` it sends carries the new `temp`, and the hit points stop at 0 and at the maximum. A Horror d100 character's stop at the maximum alone: damage greater than what is left takes them below 0, and `hp.current` is then a negative number. `character.hp.temporary` takes `characterId` and `temporary`, a whole number from 1 to 99,999 (otherwise `temporary must be a whole number of hit points from 1 to 99,999`), and gives a 5E or Fantasy d20 character that many temporary hit points in place of any it has: they never add together, and keeping the ones it has is sending nothing. It acts on the same characters, for the same people, as `character.hp.update`, and sends `character.hp.updated` the same way. A Horror d100 character, whose sheet keeps no temporary hit points a grant could add to, answers `This game system keeps no temporary hit points`, a character of a system with no hit points `Temporary hit points are not tracked for this game system`, and a sheet with no maximum hit points `Character does not have HP tracking`. A character of an installed game system package keeps its hit points in the resource the package's `table.hitPoints` names, and both events act on it as on a 5E character's: damage takes temporary points first where the resource has them, and current points stop at 0 and at the maximum. A resource that says `belowZero` stops at the maximum alone, as a Horror d100 character's hit points do: damage greater than what is left takes `hp.current` below 0, no further than -999,999,999. The maximum is the package's number, what its formula comes to, or the one the sheet stores, and one that is missing or 0 is answered `Character does not have HP tracking`; only the parts the sheet stores are written. A resource without temporary points answers `character.hp.temporary` with `This game system keeps no temporary hit points`, and a package that names no hit points is answered as a character with no game system is. Either event made while an administrator's update of the package is being loaded is answered `This game system was updated while your change was being saved. Nothing was saved. Try again.`, with nothing written; so is any of the three events whose character was moved to another game system while it waited for the character, as the removal of its package converts it to a Flexible sheet. `character.hitdice.spend` answers `Hit dice are not tracked for this game system` for any package character.

**What a dice roll may carry.** `dice.roll` takes `expression` (text; the dice parser allows up to 200 characters), `characterName` (up to 200 characters), `purpose` (up to 300, since the sheets build it from a name, as in "<attack name> Damage (Versatile)") `secret` (true or false), and `tokenId` with `mapId`, the token the roll is made from and the map it is on, both or neither; all after the expression may be left out. One of these fields of the wrong type or over its length is answered with `error` naming it, and nothing is stored or sent; any other field is ignored. `initiative.roll` refuses an `expression` that is not text the same way. The server reads `expression` with its own dice parser before anything is stored, and an expression the parser refuses is answered through the acknowledgement, or with `error` where none was passed, as "Invalid dice expression: " and the parser's reason. Besides sums, keeps and drops (`4d6kh3`) and `adv` or `dis` after a roll, a dice term may count successes: `6d6>=5` counts the dice showing 5 or more, `6d6<=2` those showing 2 or less, and `10d6=2,4,6x2` those showing a listed face, a face with `x2` counting two. In `dice.rolled` and `dice.rolled.secret`, an `initiative.roll`'s among them, such a term's entry in `breakdown.rolls` carries `compare` (`>=`, `<=` or `=`), with `threshold` for `>=` and `<=` or `faces` (a list of `{ face, counts }`) for `=`; its `kept` is each die that counted, once each, in the order rolled, and its `total` the count.

**A secret roll goes to its roller and the GM.** Every roll is stored. One with `secret: true` is sent as `dice.rolled` to the socket that rolled it alone, and as `dice.rolled.secret` (the same roll with `originalRoller` and `isAuditView: true`) to every other socket of a GM, so a GM's own secret roll is on the other pages they have open too. A player's reaches the page it was rolled on and the GM's. Any other roll goes to the whole campaign as `dice.rolled`, the sender included.

**A GM's roll from a token goes to whoever is sent that token.** With `tokenId` and `mapId` on a GM's `dice.roll` that does not ask to be `secret`, the server decides who hears it: a player or a spectator does while they are sent the token as `map.changed` would send it, or while the token is in the initiative order and their `initiative.state` lists it. When that is every one of them the roll is an open one. Otherwise it is stored as a secret roll with the ids of the members who may hear it, and sent as one, and each of those members is sent it as `dice.rolled` with `secret` false; the GM's copies then carry `heardBySome: true`. A token that is hidden, under fog of war, on a map the table is not on, or that is not there is one nobody is sent. While the campaign has no player or spectator, the roll is an open one where one with no token there would hear it, and otherwise a secret one. The stored roll keeps to those members and whoever is a GM when it is read, whatever the token does later: `GET /api/campaigns/:campaignId/dice-rolls` gives it to nobody else. A player's `dice.roll` is as they send it, and the token it names is not looked at.

**A map a player may read is the campaign's current one.** `walls:request`, `lights:request`, `fog:request_state` and `exploration:request` answer a player or spectator only for the map the campaign is showing (`currentMapId`); for any other map of the campaign they answer nothing, exactly as for a map outside it. The GM is answered for any map of the campaign. Token moves follow the same rule: a drag or drop on any other map reaches the GM's sockets only. Writes do too: a player's `token.move.start`, `token.move.end`, `wall:update` door toggle and `initiative.roll` on a map other than the current one answer `error` ("Map not found"), and their `token.move` frames, `exploration:reveal` reports and `map.ping`s there are dropped without an answer, even for a token they control; a `map.ping` naming a map outside the campaign is dropped for anyone, as is one whose `x` or `y` is not a number within 250,000 pixels of the map's corner either way (the bound on walls and lights), before it counts against the sender's ten pings. So do a map's live edits: `wall:added`, `wall:removed`, `wall:updated`, `walls:replaced`, `light:added`, `light:removed`, `light:updated`, `lights:replaced`, `fog:cells`, `map:settings:updated`, `map.pinged` and `exploration:state` from a reset reach every member for the current map and only the GM's sockets for any other. Some of them also come from the REST map routes, under the same rule: the wall routes send the `wall:*` events and `walls:replaced` (the batch add, `POST .../walls/batch`, sends one `walls:replaced` for all the walls it added, and nothing when it added none), the light routes the `light:*` events and `lights:replaced`, the map update and lighting routes `map:settings:updated`, and the fog operation the fog events. Every path follows the rule, so a map the GM has prepared but not switched to is the GM's alone. `map.change` from the GM is likewise refused (with `error`) for any map but the current one, because `map.changed` puts every client onto the map it carries; moving tokens between maps (`POST .../tokens/move`) sends `map.changed` for whichever of the two maps is current, so no client has to ask.

**Once the table leaves a map, players stop being sent its events.** Who is sent a map's events is decided as each is sent, from the campaign's current map at that moment. An event already past that check when the switch commits, such as a drag frame being worked out, can still go out within a few milliseconds of it; it carries nothing of the map the players were not just shown.

- An edit of a map over REST can move its tokens: one made smaller, one with no grid or of hexes made one of squares, or one whose picture is moved under its grid. On the campaign's current map the one `map.changed` carries where they stand. On any other map each of the GM's sockets is sent `token.moved` for every token that moved, with `movedBy` null as for a put-back, and no `dragging`; players are sent nothing.
- An edit of a map the campaign is not showing (`PUT /api/campaigns/:campaignId/maps/:id`) sends each of the GM's sockets `map:settings:updated` when it carries a flag or changes what the map is drawn from. For such a map the event holds, beside `mapId` and the four flags, `name`, `imageUrl`, `baseLayerUrl`, `spiritLayerUrl`, `width`, `height`, `gridSize`, `imageCellSize`, `imageOffsetX`, `imageOffsetY`, `gridType`, `distanceUnit`, `distancePerCell`, `feetPerSquare` and `diagonalRule` as they now are, and `updatedAt`, when the map was last changed: an answer to `PUT /maps/:id` with an earlier `updatedAt` than the event's is of an older map. For the map the campaign is showing it holds the flags and `updatedAt` alone, sent when the request carries a flag, and `map.changed` carries the rest.
- What one edit of a map changes is sent together, in one order, with no other change of its walls, lights, fog, drawings, settings or stored tokens in between (drag frames, strokes on their way, pings and a member's own explored memory can come at any time): the covered fog, `walls:replaced`, `lights:replaced`, `drawings:state`, `map:settings:updated`, fog that was switched on, then `map.changed` or the `token.moved` of a prepared map, then the cleared `exploration:state`, each only where the edit changed it. A wall, light, fog or drawing change, over the socket or REST, a token dropped, put back after a drag, or shown or hidden with `spirit_layer.token.toggle` is sent before or after them, in the order the changes were stored. So a client that applies them as they come holds what the server holds. When the server cannot read what it is to send, it sends none of it and tries once more a quarter of a second later, with the map's other changes waiting behind it. When that fails too, or 12 seconds have passed besides the time it takes to work out what each player sees, the other changes go on, and what was missed is sent later as the map then stands, in the same order: `walls:replaced`, `lights:replaced` or `drawings:state` with the whole list for a change to one of them, the whole fog for a fog operation, and for a token dropped, put back, shown or hidden `map.changed`, or `token:appeared` or `token:disappeared` to the GM on a prepared map. It goes with the next change of the map, or on its own after 1 second, then 2, 4 and so on up to a minute apart, however many changes are missed meanwhile. Where the edit cleared the explored areas, every client that may read the map is sent the empty `exploration:state` and then the memory stored by then for the player it shows; the same two follow `exploration:reset`. Neither is ever older than a memory sent before it, and no `map.changed` puts a client back on a map the table has left. Once the map is deleted nothing more of it is sent but `map.deleted`, and nothing at all once nobody is connected to the campaign; a client that connects again meanwhile reads the map as it is.
- A map made (`POST /api/campaigns/:campaignId/maps`, or `/maps/import-uvtt`) is announced to each of the GM's sockets by that same `map:settings:updated`, with all those columns, once it is stored. A `mapId` a client does not hold is a new map: the event has no `createdAt`, `drawnBackground` or tokens, so a client that lists maps reads the list again. Players and spectators are sent nothing.
- A token added, changed or deleted over REST, or sent to another map, is announced by map. The current map is sent again (`map.changed`) to the GM's sockets and to each member to whom what they are sent of the token is not what it was. To anyone else, for whom it is hidden, on the other plane, out of their sight on a lit map or under the fog, or changed only in a field they are not sent (its notes, its stat block, hit points whose bar is off), nothing is sent: nothing they are sent has changed (a map's `updatedAt` is the GM's alone), and the map arriving would tell them that something had. A burst is sent to everyone any one of its changes is told to. For any other map each of the GM's sockets is sent `token:appeared` (`token`, `mapId`) with the whole token as it is stored, new or changed, and `token:disappeared` (`tokenId`, `mapId`) for one deleted or sent away. A client that holds the token takes the one sent in its place. Both go up to 100 ms after the change, as the map stands then, so a burst is sent once for each token. Players are sent nothing, the token's controller included.
- `map.changed` only ever carries the campaign's current map. A resend of a map the table has left since it was asked for is sent to nobody, the GM included, so it can never put a page back on that map. It carries the map as it stands when it is sent, not as the change that asked for it left it, so of two changes made close together the map that arrives last is always the later one. The change itself is stored and answered whether or not the map could be sent.
- A drag's `token.moved` frames stop reaching players at a switch: its audience is otherwise kept for up to a second, and a frame for a map that is no longer current goes to the GM's sockets only. When the carrier lets go afterwards (a disconnect, or a move into another campaign), players are sent no `token.moved` or `token:disappeared` for it either.
- `map.deleted` (`mapId`) goes to the GM's sockets when the GM deletes a map, which is never the current one (`DELETE /api/campaigns/:campaignId/maps/:id`), so a page preparing that map can go back to the table's. It comes after everything told of the map before, and later, as above, when the server cannot tell it then.
- `exploration:state` with a member's explored memory of a map reaches that member's own sockets only while the map is current; the GM sockets whose Player Preview shows them get it for any map. A GM's `exploration:reveal` naming another member (`userId`) on a map that is not current is dropped without an answer and stores nothing, as a preview shows the table's map.

**Manual fog of war** is per map, switched by `Map.fogEnabled`. While it is on, `fog:request_state` answers a GM with `fog:updated` (the full grid) and everyone else with `fog:cells` (their revealed cell indices plus the grid dimensions). A `fog:cells` payload with an empty `revealedCells` means fog is on and nothing is revealed. While fog is off the handlers answer nothing and refuse `fog:operation`; a client that gets no reply draws no fog. A request from a socket that has not yet authenticated is dropped the same silent way, so a client sends `fog:request_state` only after `authenticated`, and again after a reconnect; the web client waits for that. Switching fog on for a map (`PUT /api/campaigns/:campaignId/maps/:id` with `fogEnabled: true`) pushes the map's fog to every member at once, `fog:updated` to each of the GM's sockets and `fog:cells` to everyone else's, so no client has to ask. So does an edit that changes the map's width or height, or moves its picture by a square or more under its grid, while fog is on: the fog is covered again, and the push, with nothing revealed, goes out before the edit's other events. A `fog:operation` may carry, beside `mapId` and `operation`, the `width`, `height`, `imageCellSize`, `imageOffsetX` and `imageOffsetY` of the map the GM's client drew, compared as those of an `exploration:reveal` are (below): one that names a value the map no longer has is not applied, `reveal_all` included, a value no map can have answers `error`, and a value left out is not compared. The socket that sent one not applied, and no other, is sent the true state: `fog:updated` with the fog as it is, then the map as it is, `map.changed` for the map the campaign is showing and `map:settings:updated` with all its columns for any other. So a client that missed the edit draws both again and its next operation is of the map as it is. `hide_all` is applied whatever map it says, as it hides every square of any, and its sender is sent the map too when it said another. The web client sends all five, and a GM's asks for the fog again when any of them changes. The REST fog operation takes the same five and compares them the same way, but answers a value the map no longer has with 409 and `code: MAP_CHANGED`. It broadcasts through the same code as the socket one, so a reveal reaches the table the same way whichever path made it. Fog also decides which tokens a player or spectator is *sent*: one whose centre is on a revealed square, and with `lightingEnabled` on only where it is in the player's sight too, and a player's own (`tokensAndLightsSentTo` in `utils/spirit-layer.ts`). It decides which lights they are sent on a map with `lightingEnabled` on, too (**A locked door and a light out of sight are the GM's** below), so where an operation makes those others they are told of it ahead of its `fog:cells`. After the `fog:cells` of an operation, each of them is sent `token:appeared` for every token it uncovered that they are now sent, as the map fetch gives it to them, and `token:disappeared` for every one it covered that they had; the GM, who has every token, is sent neither. An operation is told before the next one of the map is applied, so a hide right after a reveal names no token the reveal had not given them, and a token changed over REST a moment before is left to the `map.changed` on its way for it, which leaves it out. On every map with fog, lit or not, an operation that uncovers or covers a combatant is followed by the initiative order, which leaves off one under the fog. After the `fog:cells` that answers `fog:request_state`, they are sent `token:appeared` for each token they may have, since one uncovered between a page's map fetch and its joining the table was told to everyone else alone; a client that holds the token takes the one sent in its place. Switching fog on or off sends every member the map again (`map.changed`), after the fog. A `reveal` or `hide` names at most 250,000 cells, the most grid squares any map has; `fog:operation` answers a longer one with `error` ("A fog operation can name at most 250,000 cells. Use reveal_all or hide_all for the whole map.") and stores nothing, and the REST route answers it with 400 and the same message. A message naming more than about 142,000 cells of six digits is past the longest message the server reads, so the web client sends a box over the whole map as `reveal_all` or `hide_all`, and any other box too long for one message as several `reveal` or `hide` operations, each one message. Fog is one cell per grid square, and a map with more than 250,000 squares (500 by 500, the largest a map can now be made) is too large for it; only a map stored before that limit can be. For such a map `fog:request_state` and `fog:operation` answer `error` with a message saying to make the map smaller, and nothing is sent or stored.

**Dynamic lighting** decides which tokens a player is *sent*, of those the fog leaves them. The rule lives in `utils/visibilityRule.ts`, shared byte for byte with the client: walls first (nothing outside a controlled token's line of sight is sent, lit or not), then the map's `globalIllumination` flag, then darkvision, the token's own square and light. Sight is judged from the centre of each of the player's tokens, and a token is seen when its centre is; both centres come from `utils/tokenCentre.ts`, shared byte for byte with the client too. A player's own tokens are always in their sight. A player who is sent none of their own tokens on a lit map is sent no other token there, and neither is a spectator, who controls none. Token moves apply the same plane and hidden-token rules as the map fetch before line of sight, so a player never receives on a move what opening the map would not have given them. The frames of a drag (`token.moved` from `token.move`) go, on a lit map, to the GM's sockets and to the players whose tokens can see each frame's position, with `token:disappeared` to a player at the frame that takes the token out of their sight and `token:appeared` at the frame that brings it into it; `token.move.end` then decides, per player, who is sent where it stopped. Any per-map flag change is broadcast as one `map:settings:updated` event carrying every flag, with the map's `updatedAt` to the GM, and for a map the campaign is not showing, which goes to the GM's sockets alone, what the map is drawn from. A change to `lightingEnabled`, `globalIllumination` or `fogEnabled` on the map the campaign is showing also re-sends `map.changed` to every member with the map as they can now see it, the same event a map switch or a spirit-realm crossing sends, since those three flags decide which tokens a player is sent. So does a wall or door change on a lit map the campaign is showing, over the socket or the REST routes, to players only (the GM is sent every token already), and a light change there to the players whose lights it changed: one `map.changed` per map, 150 ms after the first change of a burst, for every change made by then; a later one starts the next. Until it has gone out, a fog change or a drop on that map sends no `token:disappeared` for a token it takes from a player, but for one a drag's frames have shown them: the `map.changed` leaves the token out, and a player who was never sent it is not told of it. A change that sends players no event (see **A locked door and a light out of sight are the GM's** below) sends them no `map.changed` either: it changes nothing they can see, and the map arriving would tell them that something had just changed. Revealing or hiding one token with `spirit_layer.token.toggle` works the same way: `spirit_layer.token.toggled`, which carries the token, goes to the GM's own sockets only, and when the token is on the map the campaign is showing, the GM and each member who was sent it before the change or is sent it after then receives `map.changed` with the map as they may see it.

**A character sheet in `character.updated` is sent as each member may read it.** The event goes to the character's campaign after a sheet save over REST and after `character.hitdice.spend`. Its `tokensChanged` is `false`. Where the save gave the character a new picture, its tokens take it after the answer, and once they have, the GM of each campaign with such a token is sent a second `character.updated` with only `characterId` and `tokensChanged: true`, and no sheet. Nobody else is, so no event, nor how soon the sheet's comes, says that the character has a token they are not sent. A player or spectator who is sent one of those tokens on the table's map is sent that map again with the new picture (`map.changed`), as for any other change of a token. A Horror d100 sheet's top-level `notes` (GM's Notes) is in the copy sent to the campaign's GM, always (an empty string when nothing is written), and left out of everyone else's, the character's owner included. Every part an installed game system package marks for the GM only is kept from everyone else the same way, and sent to the GM as stored. So is each value of a package sheet's `retired` record (values an update of the package gave no place, `Character.data` in `API_DOCUMENTATION.yaml`) that was in such a part: everyone else's copy of the record leaves it out. The hit point events change only the hit point block and keep the record as stored. A character of an installed game system the server cannot read at the moment (a package whose stored definition it could not load) is sent with its sheet to the GM alone and with `data: {}` to everyone else, and `character.hp.update`, `character.hp.temporary` and `character.hitdice.spend` for it are answered with an `error` event, "This game system is not available on this server right now.", and change nothing. The same rule applies to the REST reads; see `Character.data` in `API_DOCUMENTATION.yaml`.

**Walls and lights stay near their map.** `wall:add`, `wall:split`, the GM's `wall:update`, `walls:replace`, `light:add`, `light:update` and `lights:replace` answer `error` and store nothing for a wall end or light more than 250,000 pixels from the map's corner either way, or more than 500 of the map's grid squares outside its edges. A wall or light already stored outside the second bound, before it existed, is kept when sent back with the same id and position (both ends, for a wall), whatever its other fields say, so a list holding one still saves. The REST wall and light routes apply the same bounds. Ids are unique within a map's list: `wall:add` and `light:add` answer `error` for an id already on the map, `walls:replace` and `lights:replace` for a list that repeats one, and `wall:split` for either.

**A wall is split in one change.** `wall:split` takes `mapId`, `segmentId` and `segments`: one to three walls (`A wall is split into 1 to 3 walls`), each as `wall:add` takes it, which are stored in the place of the wall `segmentId` names, or not at all. The web client sends it for the **Split** tool, and for a door or a window drawn on a wall. Where any of the walls is refused, or the map does not have the one they replace (`Wall segment not found`), nothing changes. Every member who may read the map is sent `walls:replaced` with the walls as they are after it, once.

**A locked door and a light out of sight are the GM's.** Every member who may read a map is sent all of its walls, since a browser works out its own sight from them, but anyone other than the GM is sent a door of type `door-locked` as `door-closed`. Of the lights a player is sent, on a map with `lightingEnabled` on, only those that light ground one of their own tokens has in its line of sight (`lightsSentTo` in `utils/spirit-layer.ts`): the light is on, and what it reaches, stopped by walls and closed doors and ending at its `dimRadius`, shares ground with what a token they control, and are sent, looks out on. On a map with `fogEnabled` on, some of that ground has to be where the client shows it, on a revealed square or on one a token they are sent covers any of. Such a light is sent whole, however little of its reach they see. A spectator, a player with no such token, and everyone but the GM on a map with `lightingEnabled` off, is sent none. What a player's tokens see is looked at up to a limit (`LOOKED_AT_MOST` in the same file), which only a player with many tokens on a map with thousands of walls comes to: at least the first 6 of their tokens are looked through, and more than a hundred on most maps, and a light or another token that only the later ones see is not sent. One token's look, and one light's reach, have a limit too: a token or a light with thousands of walls heaped on one spot near it, or on a map where thousands of them each run from one side to the other, sees or lights nothing. This holds on every path: `walls:replaced` and `lights:replaced` (the answers to `walls:request` and `lights:request`, the bulk edits, and `wall:split`), `wall:added`, `wall:updated`, `light:added`, the map in `map.changed`, and the REST reads. A light the GM adds, changes or deletes where a player does not see its light, or while it is off, reaches that player not at all. Nor does a `wall:updated` that would leave their copy as it was, such as a closed door locked or unlocked, on the socket or the REST route. Nor does a `walls:replaced` from a bulk edit (`walls:replace`, or the REST `PUT` of the list) that leaves the list they are sent as it was, in the same order, as closed doors locked or unlocked do. The GM is sent the event, with its `opId`, either way. On a lit map none of these is followed by `map.changed` for them. A player's `wall:update` refused because the door is locked or out of their sight, or because the segment is not a door, is answered with `error` and then a `wall:updated` carrying the segment as that player may see it and no `opId`, so a page that drew the door open puts it back.

**What anyone but the GM hears of a map's lights is what became of the ones they are sent.** The server keeps the lights each connection was last sent, and after any change sends it only a difference, whichever edit made it: nothing where they are the same, `light:added`, `light:updated` or `light:removed` where one is another, and `lights:replaced` with their whole list where more are. So a `lights:replace` may reach a player as `light:updated`, a `light:update` that moves a light into their sight as `light:added`, and a client must take all four at any time; each that follows a light's edit carries its `opId`. They come without one, too: as a token of theirs is put down (`token.move.end`), ahead of the `token.moved`, for the lights it now sees and no longer sees, while the frames of a drag change none; and ahead of the `map.changed` that follows a wall or door change, a token of theirs added, hidden, changed or given to somebody else, a crossing to the other plane, a map resized, or `lightingEnabled` or `fogEnabled` switched; and ahead of the `fog:cells` of a fog operation. Those that come with dynamic lighting are sent before the `map:settings:updated` that says it is on, and those that go with it after the one that says it is off. `lights:request` is answered with the whole list every time; from anyone but the GM, one sent again before one for the same map is answered on that connection is answered by that one. It is answered without waiting for a change of the map that is being saved or told, unless news of the map has reached the client twice while the lights were being read: it then takes its turn after the changes ahead of it, as a change of the client's own would, so that it is always answered. So the answer may hold a light as a change left it whose event is yet to come: the event is then not sent to that connection, and the `map.changed` that goes with it is. Where the lights cannot be read, the list comes with the map's next news. A request over REST (`GET /api/campaigns/:campaignId/maps/:id` and `GET /api/campaigns/:campaignId/maps/:id/lights`) that was answered with other lights than the member has once it is answered, or than a connection of theirs was last sent, is followed by `lights:replaced` with their whole list on their own connections, so that a client that goes by the answer keeps no light that is no longer sent to it. The GM is told of every change by its own event. A member whose role has changed is sent `walls:replaced` and then `lights:replaced`, as their new role is sent them, ahead of `map.changed`: a new GM is given the locks and the lights that are off, and a former one is left without them.

**A player opens or closes only a door they can see.** A player's `wall:update` is a door toggle and nothing else: the segment must be a door (`Players may only toggle doors`), on a lit map one of their tokens must see its middle, by the visibility rule nudged 2 px toward each token as the client's door filter does (`You cannot see that door`, asked before whether it is locked, so a door in the dark tells nothing), under manual fog a square revealed to them must lie beside its middle (`utils/doorFog.ts`, shared byte for byte with the client's door filter; the same `You cannot see that door`, also asked before the lock), it must have a place on the map (one stored with an end that gives no number is drawn nowhere, and answered the same way), and it must not be locked (`That door is locked`). The player's sight is worked out before the map's lock is taken, and the door is judged as it stands under the lock: one the GM moved out of that sight or locked in the meantime is refused. Each of those refusals answers `error`, then `wall:updated` with the door as that player may see it and no `opId`. A segment that is not on the map answers `Wall segment not found`, and a map the player may not read `Map not found`, with no `wall:updated`. A spectator's toggle answers `Spectators cannot open or close doors`. On a map with neither dynamic lighting nor manual fog a player may toggle any unlocked door.

**An edit that changes nothing is not passed on.** `wall:remove` of an id the map does not have answers `error` with `Wall segment not found` and writes nothing, as the REST route answers 404. A `light:update` that sets a light to the values it already has is stored and echoed to the GM, and anyone else is sent nothing, nor the map again.

**The GM is told whose sight was given up on.** `sight:limited` goes to the GM's sockets alone, for the map the table is on, where a player's token sees nothing or a light lights nothing for the limit on what one look or one reach may cost, or a token of a player who has many is not looked through (above). It carries `mapId`, `tokens` (each with its `id` and `name`) and `lights` (each with its `id`, `x` and `y`): all of them as the map stands, so each takes the place of the one before, and two empty lists say that none is left. It is worked out apart from what players are sent, from one to about ten seconds after a player's sight was, and sent only where the lists are not what that socket was last sent, however often the tokens move. A socket that was sent another map's lists since is sent this one's again when the table comes back to it. A GM's socket that joins later is sent it within the same time. A token or a light no player's sight was asked of yet is in neither list. A player or a spectator is never sent it.

**Wall and light edits carry an operation id.** `wall:add`, `wall:remove`, `wall:split`, `wall:update`, `walls:replace`, `light:add`, `light:remove`, `light:update` and `lights:replace` take an optional `opId`, a string of 1 to 64 letters, digits, dashes and underscores (the web client sends a random UUID). The broadcast that follows (`wall:added`, `wall:removed`, `wall:updated`, `walls:replaced`, `light:added`, `light:removed`, `light:updated`, `lights:replaced`) carries the same `opId`, to every recipient. The sending page has already drawn its own change, so it skips an event carrying an id it sent and applies every other one; that is how the GM's page sees a player's door toggle without undoing its own newer edits. An edit sent without an `opId`, or with anything else in that field, is stored and broadcast without one, so a client that never sends ids sees no difference. The REST wall and light routes and the answers to `walls:request` and `lights:request` carry no `opId`, so they are never anyone's own echo. Each of these edits, and `fog:operation`, reads and writes the map's stored list (or fog grid) under the map's lock, so edits sent together apply one after another and none is lost.

**The edits of walls, lights and fog can be answered.** `wall:add`, `wall:remove`, `wall:split`, `wall:update`, `walls:replace`, `light:add`, `light:remove`, `light:update`, `lights:replace` and `fog:operation` take an acknowledgement function as their last argument and answer it once: `{ ok: true }` once the edit is stored, or `{ ok: false, error }` with the refusal (`Maximum 5000 wall segments per map`, `Maximum 200 light sources per map`, `Map not found`, a wall or light outside the map, a field that does not validate, `Only GMs can add wall segments`, and the rest), and send no `error` event for it. One past the edit ceiling below is answered `{ ok: false, error: "Too many wall and light edits at once. Wait a moment, then try again." }`, and a fog operation past its own `{ ok: false, error: "Too many fog changes at once. Wait a moment, then try again." }`, where each is dropped silently without one. A fog operation left out because the map has changed since is answered `{ ok: false, error: "The map has changed since you drew this, so the fog was left as it was. Draw it again." }`, after the fog and the map as they are; without an acknowledgement it is told of by those alone. Without one, any other refusal is an `error` event, as before. A player's refused `wall:update` is followed by the door as it is (`wall:updated`) either way. The web client sends all of them with one. What it drew and the server refused, or did not answer in ten seconds, is put back as the server has it, unless a later `walls:replace` it sent, which carried the change, is stored. After a refused fog operation, or an edit with no answer, which may have been made all the same, it asks for what is stored (`fog:request_state`, `lights:request` or `walls:request`), once its other edits of that are answered and every five seconds until it is sent, so a GM is not left looking at ground they covered that the players still see.

**So can the initiative order and the playing track.** `initiative.reorder` and `atmosphere.audio.set` take an acknowledgement too and answer it once, `{ ok: true }` or `{ ok: false, error }`, with no `error` event. The web client shows the new order, volume or loop before it is made, and goes back to what the table has where it is refused. The new order has each combatant once, in the place its id is first sent for, and those whose id is not sent after them, as they stood.

**Initiative** is kept in memory per campaign and sent as `initiative.state` to each member as they may see it. The GM gets every combatant with its token as it is now; a player gets only the combatants the role filter keeps for them and the fog leaves them: a hidden token, one on the other plane, one on a map the campaign is not showing, or one whose centre is on a covered square of a map with `fogEnabled` on, their own apart, is absent, and the turn pointer with it, so `currentTokenId` is null for them while such a combatant has the turn. `round` then stays that of the last turn they were sent, and moves on with the next one. The server keeps it for the member, so a connection made then is sent the same round, or a later one in which a combatant they are given had its turn while they were away. A member who knows of no turn in this round or the one before is sent the round of the last turn in the order that would have been theirs to see. One given no combatant at all is sent the state of no fight (`active` false, `round` 0, no `combatants`), whatever the GM's fight does. The lighting rule is not applied, so a combatant in the clear and out of their sight on a lit map is still listed. They get each with the name, portrait, hit points and character exactly as that token is sent to them, so a creature's hit points appear only once its bar is on or they control the token. Each combatant carries `characterId`, its token's character, or `null` for a token bound to none. A member who is not the GM is sent it only where the map sends them that token: on a lit map, a combatant out of their sight is listed with `characterId` `null`, and a spectator, who sees from no token there, gets `null` on every one; an obscured token's is `null` for everyone but its controller and the GM, as its name is. The tracker opens that character's sheet from it, through `GET /api/characters/:id` and its own read rule, whatever map the token is on; a GM's entry for a token since deleted keeps the character it had when it joined. The order is sent again whenever a token in it changes, over REST or a spirit-plane toggle, so the tracker follows the token, and whenever a member's view of it can change: a map switch, the fog uncovering or covering a combatant (a fog operation, a drop that takes it across the edge, or an edit of the map), the map's fog or lighting switched, on a lit map a change of its walls, doors or lights that players see by, a plane crossing through any token of theirs, a role change, or a bound character's new picture; a deleted token or map leaves the order. A frame of a drag changes nothing in it. A connection of a player's or a spectator's is not sent the order it was last sent again, since its arriving would say that something they are not sent had changed, such as a hidden creature's roll; an `initiative.request_state` is always answered, and a GM is sent it each time. A change of a token that is not in the order sends none, unless a player controls it, it is shown, and it is on the spirit plane or on a lit map, where it decides what they see. A send that a later send to the campaign overtakes is dropped, whether the later one was started by a change to the order or by a change to a combatant's token (its hit points, or hiding it), so the newest state always arrives last. The server settles what `initiative.roll` rolls from the token's character sheet, by the rules of its game system. An `initiative.roll` that throws dice is stored in the dice history like any roll, and its `dice.rolled` entry carries the stored `id`. When every member who is not a GM is sent the token's place in the order (it is visible, on the material plane, on the map the campaign is showing and not under its fog) the roll is public and goes to everyone; otherwise it is stored and sent as a secret roll: `dice.rolled` with `secret: true` to every socket of a player who rolled it, their own token hidden from them included, and to the one socket a GM rolled it on, and `dice.rolled.secret` to every other socket of a GM. One a GM rolls also goes to the members whose order lists the token, and stays in their history, as a GM's roll from a token does (above). The server names it: an obscured token as "Unknown creature", in the history and for everyone but the roller, whose copies carry the token's name; the `characterName` a client sends along is not used. No entry is made when no dice are thrown, as for a Horror d100 character or creature, whose initiative is their Dexterity, or a package character or creature whose initiative is a field's number. A player rolls once for a token each time it joins the order: another roll is refused with `You have rolled initiative for this fight already. Ask your GM to change it.`, until the token leaves the order or the fight ends. A roll for a token deleted while it was worked out is refused with `Token not found` and adds nothing to the order. A token bound to a character rolls from that character's sheet only when the character belongs to the campaign the roll is made in. The server chooses what is rolled, in `utils/rules/initiative.ts`: a 5E sheet rolls `1d20` plus its initiative modifier, or `2d20kh1` plus it when `initiativeAdvantage` is true and the sheet has no exhaustion level and no `poisoned` or `exhausted` condition; a Fantasy d20 sheet `1d20` plus the stat it names; a Horror d100 sheet throws no dice and takes its DEX. A character of an installed game system package is settled as the package's `table.initiative` says: a roll throws its `expression` with each placeholder replaced by the sheet's number (rounded down; a placeholder with no number rolls as a character with no game system does); a field throws no dice and takes that field's number, when it is a whole number; `none` rolls as a character with no game system does. A roll whose numbers take it past the dice roller's limits, or a field with no whole number, also rolls as no game system. A token with no such sheet rolls from its stat block, by the rules of the game system the stat block is read as: the one its `gameSystem` names when that is a built-in system (an older version's value read as its new one), in any campaign; the package it names when the server holds that package with a `creatures` block; 5E when it names a package held without the block and keeps no `values`; no game system when it names any other package; and, for a stat block naming no game system, the campaign's when that is a built-in system, 5E in a package campaign, and no game system otherwise. A 5E stat block rolls `1d20` plus its `abilities.dex` modifier; a Horror d100 one throws no dice and takes its `abilities.dex`, when that is a number; a package's creature is settled as the `creatures` block's `initiative` says, from the stat block's `values`, in the same way as a package character (a value out of its part's bounds counts as none), and one keeping no `values` rolls as no game system. Anything else rolls the `expression` the GM sent, or `1d20`; a player's `expression` is never used.

**Explored memory** is per user, per map, switched by `Map.explorationEnabled`. A client reports the cells its vision has covered with `exploration:reveal`, at most 20,000 cells a report (a longer report answers `error` and stores none of it; the web client sends what one sight covers in reports of at most that many); the report also says which map it was drawn from, below; the server unions them with what it holds, stores them in the fog grid's shape, and sends the user's whole memory as `exploration:state` to that user's sockets in the campaign and to the GM sockets previewing that user, so a GM's Player Preview follows a player's memory as it grows. The reports that arrive within a second are written together, at most once a second per map and user, so the memory a client is sent can trail its reports by up to a second, and what was reported under a sign-in that has ended by the time it is written is left out; reports that add no cell the server does not already hold are neither written nor answered. A GM socket is previewing the user its last `exploration:request` named; one that has named nobody is sent no one else's memory, and the web client asks once more naming nobody when a preview closes. A GM may name another member in `exploration:reveal` and write that player's memory on their behalf, which is what Player Preview does as the previewed token moves; anyone else may only write their own. A GM's report naming nobody, or naming the GM, is dropped without an answer: the web client never sends one, and the GM has no memory of their own. A report for a map the sender may not write to, or one whose memory is off, is dropped without an `error`: the client sends reports on its own, and one can cross a map switch or the GM turning memory off. A report's cells are numbered row by row, so it carries the `width`, `height`, `imageCellSize`, `imageOffsetX` and `imageOffsetY` of the map the client drew as it saw them: one that names a value the map no longer has is dropped without an `error`, since its cells are other places by now. Any of the five may be left out and is then not compared, so a report with none is taken as of the map as it is, which is what a page from before 1.10.0 sends. A value no map can have answers `error`, and nothing of the report is stored. The web client also lets go of the memory it holds, and asks again, when any of the five changes. `exploration:request` returns a user's own memory (a GM may name another user, for Player Preview, and from then on follows that user's), and `exploration:reset` lets the GM forget everyone's memory of a map: those who may read the map are sent `exploration:state` with a null `userId` and no cells, and a client empties whichever memory it holds. An edit that changes the map's width or height, or moves its picture by a square or more, forgets it the same way, and sends the event after the edit's `map.changed`. On a map too large for fog (see above), `exploration:request` answers `error` with the same message and `exploration:reveal` is dropped without one. **The server never reads explored memory when deciding which tokens to send.** It only greys in map artwork every client already holds, so a forged reveal can show a player nothing they were not already given.

## Drawings on the map

A drawing is a stroke, a shape or a text label on a map, stored as one row and sent to everyone who may read the map. Who may draw, erase and be sent one is decided by `utils/drawingRules.ts`, and the limits are in `validators/drawingLimits.ts`; both files are shared byte for byte with the client, which offers what they allow.

**Who may draw.** The GM, on any map of the campaign, at any time. A player, on the map the campaign is showing, while the campaign's **Players may draw** is on (`playersMayDraw`, on by default; see `PUT /api/campaigns/:campaignId`), except while the session is paused or has ended (status `PAUSED` or `INACTIVE`), the rule a player's token moves follow. A spectator never. `drawing:add` refuses with the first that holds of `Spectators cannot draw on the map`, `Players cannot draw while the session is paused or ended` and `The GM has turned off drawing for players`, and a player's add on any map but the current one with `Map not found`, as for a map of another campaign or an id that names nothing. The same rule decides `drawing:preview`, the laser pointer included.

**What a drawing is.** `drawing:add` takes `mapId`, `drawing`, and optionally `opId` (as on wall and light edits) and `previewId` (the stroke's preview, below). `drawing` has these fields; any other, an `id` or an `authorId` included, is ignored, since the server makes the id and takes the author from the connection:

| Field | What it takes |
| --- | --- |
| `kind` | `pen`, `line`, `arrow`, `rect`, `ellipse`, `polygon` or `text` |
| `points` | `[[x, y], ...]` in whole map pixels from the map's top-left corner, as walls and lights are: within 250,000 of the corner either way, and no more than 500 of the map's squares past its edges (`A drawing reaches too far outside the map. …`). A `pen` has 2 to 2,000 points, a `polygon` 3 to 2,000 corners, a `line`, an `arrow`, a `rect` and an `ellipse` exactly 2, and a `text` label exactly 1 |
| `color` | `#rrggbb` |
| `fillColor` | `#rrggbb`, or `null`, the default; only a `rect`, an `ellipse` or a `polygon` may be filled |
| `width` | a whole number of map pixels, 1 to 64 |
| `text` | a `text` label's words: 1 to 200 characters once control characters and direction marks are removed and the ends trimmed; left out, or `null`, for every other kind |
| `audience` | `ALL`, the default, or `GM`, for the GM alone (`DM`, as versions before 1.7.0 sent it, is read as `GM`); a player's drawing is stored as `ALL` whatever they send; anything else is refused with `A drawing's audience must be ALL or GM` |
| `layer` | `MARKUP`, the default and the only layer drawn on so far; anything else is refused with `Drawings can only be made on the MARKUP layer` |
| `rotation` | whole degrees, 0 to 359, default 0 |
| `sortKey` | a whole number from -1,000,000 to 1,000,000, default 0. Drawings are drawn, and sent, in `sortKey` order, then in the order they were made, then by `id` |

A field outside these is refused with a message saying what is wrong, such as `A polygon needs at least 3 corners`, and nothing is stored.

**What a map holds.** A map's markup layer has two shares, each with room of its own: the GM's, every drawing for the GM alone, whoever wrote it, and those for everyone whose author is the campaign's GM as an add is counted (the GM seated first, should an older version have left two), and the players', every other drawing for everyone (a player's, a former GM's, a removed member's, one whose author's account is gone). Each holds at most 1,000 drawings, and 100,000 points across them, so one player filling the players' share never stops the GM drawing; both full, a full fog and 5,000 walls fit in the 10 MB one map file of a campaign archive may hold (about 5 MB), with room beside them for about 800 tokens carrying the longest stat block in the SRD; the export refuses a map whose file would pass 10 MB, and says so. An add past its share's room is refused with `The players' share of this map's drawing is full. Erase some first.`, or for the GM `Your share of this map's drawing is full. Erase some first.`; neither gives a count, and a player's names only the players' share, which holds only drawings a player is sent, so it tells them nothing they cannot count. A share is counted under the map's lock with the add, so adds sent together cannot pass it, and every other drawing write, and Edit Map, takes the same lock. Its drawings are counted first; their points are added up only once it holds enough drawings for its budget to be within reach, fifty of the longest strokes, since that reads every drawing's points.

**Answers.** `drawing:add`, `drawing:remove`, `drawing:clear_mine` and `drawing:clear` take an acknowledgement function as their last argument and answer it once: `drawing:add` with `{ ok: true, id, opId }`, `id` being the new drawing's, and the others with `{ ok: true, opId }`; a refusal is `{ ok: false, error }`, with no `error` event. Without one, a refusal is an `error` event, as for every other event.

**Who is sent what.** `drawing:added` carries `mapId`, `drawing` (the fields above, with `id`, `authorId`, which is null once that account is deleted, and `createdAt`), and the `opId` and `previewId` the add was sent with. It goes to every socket that may read the map, the whole campaign for the map it is showing and the GM's sockets for any other, the sender's included; a drawing whose `audience` is `GM` goes to the GM's sockets alone. Every path follows that rule: `drawing:removed`, `drawings:cleared`, `drawings:state`, the previews, and the REST read, `GET /api/campaigns/:campaignId/maps/:id/drawings`. A drawing for everyone reaches every player who may read the map whatever the fog, as walls and doors do, and the app draws it over their fog and darkness, the topmost layer of the map; a drawing to keep from players is one for the GM alone.

**Erasing.** `drawing:remove` takes `mapId` and `drawingId`. The GM may erase any drawing. A player may erase only their own drawings for everyone (`You can erase only your own drawings`), at any time, during a pause or with **Players may draw** off too; a drawing for the GM alone goes with the GM's seat, so one who has left it cannot erase those they wrote in it, which they are no longer sent. A spectator may erase none, their own from before a demotion included (`Spectators cannot erase drawings`). A drawing that is not on the map named, or one the sender is not sent, is answered `Drawing not found`, as an id that names nothing is. `drawing:removed` (`mapId`, `drawingId`, `opId`) goes to the readers who had the drawing. `drawing:clear_mine` takes `mapId` and erases every drawing of the sender's on the map's markup layer that the same rule lets them erase: all of them for the GM, those for everyone for a player. `drawing:clear`, the GM's alone (`Only the GM can clear the drawings`), takes `mapId` and `layer` (`MARKUP`, the default) and erases every drawing on it; with `authorId`, a member's user id, it erases only that member's drawings for everyone, as their own `drawing:clear_mine` would (one for the GM alone they wrote in the GM's seat stays with the seat), or every drawing of the GM's own when it names the GM. An `authorId` with no drawing on the map erases nothing; one that is not a user id is refused with `authorId must be a member's id`. Both send `drawings:cleared` (`mapId`, `layer`, `opId`, and the member's id as `authorId` from `drawing:clear_mine` or a `drawing:clear` that names one) to the readers who had any of the drawings erased, and nothing when there were none.

**Previews and the laser pointer.** While a stroke is drawn, the draw tool sends `drawing:preview` with `mapId` and `preview`: `previewId` (1 to 64 letters, digits, hyphens or underscores, the stroke's own label), `kind`, `color`, `width`, `audience`, `laser` (true for the laser pointer, whose stroke is never stored), `points` (at most 64 a frame; a stroke sends the points it added since its last frame) and `end` (true on a stroke's last frame, kept or cancelled, so other screens drop it at once). Nothing is stored. `drawing:previewed` (`mapId`, the sender's `userId`, `preview`) goes to every other socket that may read the map, never back to the socket that sent it (the sender's other tabs are sent it); a player's frames and the laser pointer's are for everyone, the GM's for the GM alone when its `audience` says so. Whether the sender may draw there, and which map the campaign is showing, is decided at most once a second for each stroke, so a pause or **Players may draw** turned off reaches a stroke already under way within a second; a map switch reaches it at its next frame. A frame past the 60 a second one user may send, a refused one and a malformed one are dropped without an answer. An add may carry its stroke's `previewId`, which `drawing:added` echoes, so the other screens put the stored drawing in the preview's place. The app's draw tool sends in each frame of a `pen` stroke, a `polygon` and the laser pointer the points added since the last, and in each frame of a `line`, an `arrow`, a `rect` or an `ellipse` its two points whole, which a page draws in place of the last; a stroke held still, and a polygon between its corners, sends a frame a second (with no points, or the laser's point again), and a page fades a stroke whose frames stop. A polygon whose frames stopped long enough for that ends its preview and starts again under a new `previewId`, every corner in its first frames.

**Asking for a map's drawings.** `drawings:request` with `mapId` is answered with `drawings:state` (`mapId`, `drawings` in drawing order), the drawings the sender may be sent, for a map they may read; for any other map it answers nothing, as `walls:request` does. The server also sends `drawings:state` by itself, to every socket that may read the map and with the drawings each may have, so a page replaces its list: after `PUT /api/campaigns/:campaignId/maps/:id` draws the map's picture at another size or place and so moves its drawings (each x and y that moves to where the picture takes it, rounded to a whole pixel and kept within 500 squares of the edited map's edges and 250,000 pixels of its corner, or on the map where that is larger, and each width by the mean of the two factors, kept to 1 to 64), and, for the map the campaign is showing, after a member's role changes or the GM's seat is handed over, so a page never keeps a drawing for the GM alone once its role may not have it. That list is read and sent under the map's lock, so a drawing added or erased meanwhile is in it or arrives after it.

## Error Handling

### Connection Errors

A connection with no usable sign-in is refused as it opens, with `connect_error`.
So is one from another site, and one the network fails. Socket.io tries again by
itself after each of them, so a client that finds it has no sign-in stops it.

```javascript
const signIn = () => {
  // Not logged in - sign in again over REST, then connect again
  socket.disconnect();
  window.location.href = '/auth/login';
};

// The connection could not be made. Tried by polling last, a refusal says why.
socket.on('connect_error', (error) => {
  const answer = error.description === 403 ? error.context?.responseText : undefined;
  if (answer?.includes('"Unauthorized"')) signIn();
  else showConnectionError();
});

// The sign-in ended while the connection was open: told first, then disconnected.
socket.on('error', (data) => {
  if (data.message === 'Unauthorized') signIn();
});
```

### Permission Errors

```javascript
socket.on('error', (data) => {
  switch (data.message) {
    case 'You do not have permission to move this token':
      alert('You can only move your own tokens');
      break;
    case 'Spectators cannot move tokens':
      alert('Spectators cannot move tokens');
      break;
    case 'Not authenticated to a campaign':
      // Re-authenticate
      socket.emit('authenticate', { campaignId: currentCampaignId });
      break;
    default:
      console.error('Error:', data.message);
  }
});
```

### Validation Errors

```javascript
socket.on('error', (data) => {
  if (data.message === 'Token position out of bounds') {
    // Revert to last valid position
    revertTokenPosition(currentToken);
  }
});
```

### Disconnection Handling

```javascript
// Removed, left, the campaign deleted, or the sign-in ended: told why first.
let accessRevoked = false;
socket.on('campaign.access.revoked', ({ reason, message }) => {
  accessRevoked = true;
  showNotice(message);
  if (reason === 'signed-out') window.location.href = '/auth/login';
  else leaveCampaign();
});

socket.on('disconnect', (reason) => {
  if (accessRevoked) return; // nothing to reconnect to
  if (reason === 'io server disconnect') {
    // The server closed the connection, after an `error` saying why.
    // socket.io does not reconnect by itself after this: check the sign-in
    // over REST, then call socket.connect() if it is still good
    checkSignIn();
  } else {
    // Network issue - auto-reconnect
    showReconnectingIndicator();
  }
});

// Every new connection, a reconnect included, starts with `connected`: join
// the campaign again there. socket.io-client 4 reports reconnects on the
// manager (socket.io.on('reconnect')), never on the socket itself.
socket.on('connected', () => {
  socket.emit('authenticate', { campaignId: currentCampaignId });
  hideReconnectingIndicator();
});
```

---

## Client Examples

### React Hook Example

```typescript
import { useEffect, useState } from 'react';
import io, { Socket } from 'socket.io-client';

export function useWebSocket(campaignId: string) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

  useEffect(() => {
    const newSocket = io('http://localhost:4000', {
      withCredentials: true
    });

    newSocket.on('connect', () => {
      setConnected(true);
    });

    // Authenticate to campaign once the server is listening; it sends
    // `connected` again after every reconnect
    newSocket.on('connected', () => {
      newSocket.emit('authenticate', { campaignId });
    });

    newSocket.on('authenticated', (data) => {
      console.log('Authenticated as', data.role);
      setAuthenticated(true);
    });

    newSocket.on('disconnect', () => {
      setConnected(false);
      setAuthenticated(false);
    });

    setSocket(newSocket);

    return () => {
      newSocket.close();
    };
  }, [campaignId]);

  return { socket, connected, authenticated };
}
```

### Token Movement Hook

```typescript
export function useTokenMovement(socket: Socket | null, mapId: string) {
  const moveToken = useCallback((tokenId: string, x: number, y: number) => {
    if (!socket) return;

    socket.emit('token.move', {
      tokenId,
      mapId,
      x,
      y
    });
  }, [socket, mapId]);

  const startMove = useCallback((tokenId: string) => {
    if (!socket) return;

    socket.emit('token.move.start', {
      tokenId,
      mapId
    });
  }, [socket, mapId]);

  const endMove = useCallback((tokenId: string, x: number, y: number) => {
    if (!socket) return;

    socket.emit('token.move.end', {
      tokenId,
      mapId,
      x,
      y
    });
  }, [socket, mapId]);

  // Listen for token movements from others
  useEffect(() => {
    if (!socket) return;

    socket.on('token.moved', (data) => {
      if (data.dragging) {
        // A drag frame: draw the token where it is being carried
        updateTokenPosition(data.tokenId, data.x, data.y);
      } else {
        // A drop, or a correction after a refused one: where it now stands
        confirmTokenPosition(data.tokenId, data.x, data.y);
      }
    });

    return () => {
      socket.off('token.moved');
    };
  }, [socket]);

  return { startMove, moveToken, endMove };
}
```

---

## Testing

### A scripted client

There is no test page. A program signs in over REST like the web client does,
keeps the session cookie from the answer, and sends it with the socket
handshake. This needs Node 20 or later and `npm install socket.io-client`. Put
your own address, email and password in place of the ones shown, and use an
account you can also sign in to in the browser. The browser's own developer
console cannot do this: the app's pages refuse to load a script from another
address.

```javascript
import { io } from 'socket.io-client';

const base = 'http://localhost'; // your instance's address

// 1. Sign in over REST and keep the session cookie.
const login = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'you@example.com', password: 'your-own-password' })
});
if (!login.ok) throw new Error(`Sign-in refused: ${login.status}`);
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

// 2. Connect with that cookie.
const socket = io(base, { extraHeaders: { cookie } });
socket.on('error', (data) => console.error('Error:', data.message));
socket.on('token.moved', (data) => console.log('Moved:', data));

// 3. Join a campaign you are a member of.
socket.on('connected', () => socket.emit('authenticate', { campaignId: 'your-campaign-id' }));

// 4. Once joined, move a token. The positions are grid squares.
socket.on('authenticated', (data) => {
  console.log('Joined as', data.role);
  const move = { mapId: 'map-id', tokenId: 'token-id' };
  socket.emit('token.move.start', move);
  socket.emit('token.move', { ...move, x: 10, y: 12 });
  socket.emit('token.move.end', { ...move, x: 10, y: 12 });
});
```

An account with two-factor authentication on answers the sign-in with
`{ "mfaRequired": true }` and needs the `POST /api/auth/mfa/verify-login` step
before the cookie is good for anything. Too many wrong passwords lock the
account (see [API_REFERENCE.md](../../docs/API_REFERENCE.md)), so do not retry
a refused sign-in in a loop.

### Multi-Tab Testing

Tabs of one browser share one session cookie, so two tabs cannot be signed in
as two people at once. Use two browsers, or one browser and a private window
of it.

1. Window 1: Login as GM
2. Window 2: Login as Player
3. Both: Open the same campaign (the page connects and authenticates)
4. Window 1: Move token → Window 2 should see update
5. Window 2: Try to pick up a token the player does not control → the page
   does not let them; a scripted `token.move.start` for it answers `error`
   "You do not have permission to move this token"
6. Window 2: Move own token → Window 1 should see update (a player cannot
   move tokens while the session is paused or has ended)

---

## Best Practices

### Client-Side

1. **Always check socket exists before emitting:**
```javascript
if (socket && socket.connected) {
  socket.emit('event', data);
}
```

2. **Handle reconnection:**
```javascript
// `connected` arrives on the first connection and after every reconnect
socket.on('connected', () => {
  // Re-authenticate to campaign
  socket.emit('authenticate', { campaignId });
});

socket.on('authenticated', () => {
  // Re-sync game state
  fetchCurrentGameState();
});
```

3. **Throttle rapid input yourself:**
```javascript
// The server passes on at most one token.move per 16 ms from a connection and
// merges the rest into the latest; past 150 a second from one user it drops
// frames without an answer. Send no more than about 60 a second.
let lastFrameAt = 0;
function onMouseMove(event) {
  const now = performance.now();
  if (now - lastFrameAt < 16) return;
  lastFrameAt = now;
  socket.emit('token.move', { tokenId, mapId, x: square.x, y: square.y });
}
```

4. **Optimistic UI updates:**
```javascript
function dropToken(tokenId, x, y) {
  // Update UI immediately
  updateTokenPositionLocally(tokenId, x, y);

  // Send to server
  socket.emit('token.move.end', { tokenId, mapId, x, y });

  // The drop's token.moved comes back to the sender too, with the stored
  // position. Drag frames (token.move) are never sent back to their sender.
}
```

5. **Clean up listeners:**
```javascript
useEffect(() => {
  socket.on('event', handler);

  return () => {
    socket.off('event', handler);
  };
}, []);
```

### Server-Side

1. **Always validate permissions, from the socket and the database, never from the payload:**
```typescript
import { canControlToken, canReadMap } from '../services/permissions';

// socket.campaignId, socket.role and socket.userId were set by the server
// when the socket authenticated. Take them before the first await: while a
// handler waits, the connection may join another campaign or its role change.
// Afterwards ask roleSince, roleIn or, under a lock, roleNow (websocket/mapAccess.ts).
// sentOn is called there too: after a second of waiting, roleSince and roleNow
// ask whether the sender is signed in still.
const { campaignId, userId, role: sentAs } = socket;
const sender = sentOn(socket, { campaignId, role: sentAs });
const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: true } });
const role = await roleSince(socket, sender);

// A player may read only the campaign's current map, and a spectator
// controls nothing, even a token still naming them.
if (!map || role === undefined || !canReadMap(role, mapId, map.campaign.currentMapId)) {
  socket.emit('error', { message: 'Map not found' });
  return;
}
if (!canControlToken(role, token.controlledBy, userId)) {
  socket.emit('error', { message: 'You do not have permission to move this token' });
  return;
}
```

2. **Validate data:**
```typescript
// token.move.end asks the map, as read under its lock, what position it takes
// (utils/mapTokens.ts). A drop it does not take gets an error and is put back.
// A drag frame is dropped without an answer, since it can arrive 60 times a second.
const { position, problem } = positionOnMap(map, { x, y }, token.size);
if (problem) {
  socket.emit('error', { message: 'Invalid token move data' });
  return;
}
```

3. **Use throttling for rapid events:**
```typescript
import { throttle } from '../../utils/throttle';

const handler = throttle((socket, data) => {
  // Process event
}, 16); // 60fps
```

4. **Broadcast patterns:**
```typescript
// Exclude sender
socket.to(campaignId).emit('event', data);

// Include sender
io.to(campaignId).emit('event', data);
```

---

## Event Inventory

Every event the server listens for or emits. **This table is generated** from
the handlers in `backend/src/websocket/` — do not edit it by hand:

```bash
python3 scripts/websocket-events.py --write     # refresh it
python3 scripts/websocket-events.py --check     # fail if it is behind
```

It exists because the hand-written catalogue this replaced fell about half a
protocol behind: fog, walls, lights and map pings had no entry at all, while
token movement had two hundred lines. The sections above cover the handshake
and one subsystem in depth; this covers everything, shallowly.

Payload shapes are not generated. For those, read the handler named in the
right-hand column.

Three names are left out of the table: `ping`, which the client may send,
`error`, which the server sends, and `disconnect`. They belong to the
connection itself and are described under [Heartbeat Events](#heartbeat-events),
[Error Events](#error-events) and [Connection Events](#connection-events).

<!-- BEGIN GENERATED EVENTS -->

_Who may send it is read from the shared permission predicates each handler calls; the handler itself is authoritative._

### Client → server

| Event | Who may send it | What it does |
| --- | --- | --- |
| `atmosphere.audio.set` | GM only | GM queues or stops ambient audio for all players. |
| `atmosphere.effect.set` | GM only | GM sets a visual particle overlay on the map canvas. |
| `authenticate` | Any member | — |
| `character.hitdice.spend` | GM, or the character's owner, never a spectator | spend one 5E hit die. |
| `character.hp.temporary` | GM, or the character's owner, never a spectator | CHARACTER.HP.TEMPORARY: the character takes `temporary` temporary hit points in place of any it has. |
| `character.hp.update` | GM, or the character's owner, never a spectator | — |
| `chat.message` | Any member | User sends chat message. |
| `dice.clearHistory` | GM only | GM clears dice roll history (GM-only). |
| `dice.roll` | GM and players | User rolls dice Validates expression, calculates result, saves to database, and broadcasts. |
| `drawing:add` | GM, or a player while **Players may draw** is on and the session is live | Draw on a map: the GM, or a player while Players may draw is on and the session is live. |
| `drawing:clear` | GM only | GM erases every drawing on one layer of a map, the markup layer so far, or one member's. |
| `drawing:clear_mine` | GM, or the drawing's player | Erase every drawing of the sender's on a map's markup layer, at any time; never a spectator. |
| `drawing:preview` | GM, or a player while **Players may draw** is on and the session is live | One frame of a stroke on its way, or of the laser pointer, from someone who may draw there now; nothing is stored. |
| `drawing:remove` | GM, or the drawing's player | Erase one drawing: the GM any, a player their own, at any time. |
| `drawings:request` | Any member | Any campaign member asks for a map's drawings, on (re)join and on opening a map. |
| `exploration:request` | Any member | what this user has explored on a map. |
| `exploration:reset` | GM only | GM forgets every player's explored areas on a map. |
| `exploration:reveal` | Any member | a player's vision covered these cells; remember them (a GM names a player with userId to record theirs). |
| `fog:operation` | GM only | GM applies a fog operation (reveal/hide cells). |
| `fog:request_state` | Any member | Any campaign member requests current fog state on (re)join. |
| `initiative.add` | GM only | GM adds a token to the combatant list. |
| `initiative.end` | GM only | GM ends combat and clears all state, the numbers on the combatants' tokens included. |
| `initiative.next` | GM only | GM advances to the next combatant. |
| `initiative.remove` | GM only | GM removes a token from the combatant list. |
| `initiative.reorder` | GM only | GM drags combatants into a custom order. |
| `initiative.request_state` | Any member | Client requests current state on (re)connect. |
| `initiative.roll` | GM, or the token's player: once the GM has put it in the order, before the fight starts, once each time it joins the order | roll initiative for a token using a dice expression. |
| `initiative.set` | GM only | GM manually sets a token's initiative value. |
| `initiative.start` | GM only | GM begins combat (round 1, first combatant active). |
| `light:add` | GM only | GM places a single light source. |
| `light:remove` | GM only | GM removes a light source by id. |
| `light:update` | GM only | GM updates a light source (position, radius, color, enabled, etc.). |
| `lights:replace` | GM only | GM bulk-replaces all light sources. |
| `lights:request` | Any member | Any campaign member requests current light sources on (re)join. |
| `map.change` | GM only | GM switches to a different map. |
| `map.ping` | Any member | user points at a location. |
| `presence.request` | Any member | — |
| `spirit_layer.style_change` | GM only | GM changes the realm atmosphere style. |
| `spirit_layer.toggle` | GM only | GM toggles spirit layer visibility for the campaign. |
| `spirit_layer.token.toggle` | GM only | GM toggles visibility of a specific token. |
| `token.move` | GM, or the token's player while the session is live | — |
| `token.move.end` | GM, or the token's player while the session is live | User finishes dragging (final position) Updates database and broadcasts to campaign |
| `token.move.start` | GM, or the token's player while the session is live | User begins dragging a token Validates permission and broadcasts to campaign |
| `vibe.update` | GM only | GM changes the current vibe period and its audio follows. |
| `wall:add` | GM only | GM adds a single wall segment. |
| `wall:remove` | GM only | GM removes a wall segment by id. |
| `wall:split` | GM only | GM puts up to three walls in the place of one: a wall split where it is clicked, or a door or a window put in it. |
| `wall:update` | GM; a player may toggle an unlocked door (on a lit map, one their tokens see; under manual fog, one beside a square revealed to them) | Update a wall segment; a player may only open or close an unlocked door, and cannot move it. |
| `walls:replace` | GM only | GM bulk-replaces all wall segments. |
| `walls:request` | Any member | Any campaign member requests current wall segments on (re)join. |

### Server → client

_Sent to: map readers are every member while the map is the one the campaign is showing, and only the GM's sockets for any other map. Members the handler picks are chosen one by one, by what each may be sent. The sender is the socket whose event is being answered, or the one that has just connected; one socket is a single connection a helper is handed, such as one being signed out._

| Event | Sent to | Emitted from |
| --- | --- | --- |
| `atmosphere.audio.updated` | The campaign | `atmosphereAudio.ts` |
| `atmosphere.effect.updated` | The campaign | `atmosphere.ts` |
| `authenticated` | The sender | `events.ts` |
| `campaign.access.revoked` | One socket | `utils.ts` |
| `campaign.gm.transferred` | The campaign | `campaigns.ts` |
| `campaign.role.changed` | The campaign | `campaigns.ts` |
| `campaign.settings.updated` | The campaign | `adminGameSystems.ts`, `campaigns.ts` |
| `character.hp.updated` | The campaign | `characters.ts` |
| `character.updated` | Members the handler picks | `utils.ts` |
| `chat.message` | Members the handler picks | `chat.ts` |
| `chat.system` | The campaign | `utils.ts` |
| `connected` | The sender | `events.ts` |
| `dice.historyCleared` | The campaign | `dice.ts` |
| `dice.rolled` | Members the handler picks; the campaign; the sender | `dice.ts`, `initiative.ts` |
| `dice.rolled.secret` | Members the handler picks | `dice.ts`, `initiative.ts` |
| `drawing:added` | Map readers, as their role sees it | `drawings.ts` |
| `drawing:previewed` | Members the handler picks | `drawings.ts` |
| `drawing:removed` | Map readers, as their role sees it | `drawings.ts` |
| `drawings:cleared` | Map readers, as their role sees it | `drawings.ts` |
| `drawings:state` | Map readers, as their role sees it; the sender | `drawings.ts`, `shared.ts` |
| `exploration:state` | Map readers, as their role sees it; members the handler picks; the sender | `exploration.ts`, `shared.ts` |
| `fog:cells` | Map readers, as their role sees it; one socket | `shared.ts` |
| `fog:updated` | Map readers, as their role sees it; one socket | `shared.ts` |
| `gameSystem.changed` | The campaign | `adminGameSystems.ts` |
| `initiative.state` | Members the handler picks | `initiative.ts` |
| `invitation.received` | One user's sockets | `campaigns.ts` |
| `light:added` | Map readers, as each may see it; members the handler picks | `lights.ts`, `lightsHeld.ts`, `maps.ts` |
| `light:removed` | Map readers, as each may see it; members the handler picks | `lights.ts`, `lightsHeld.ts`, `maps.ts` |
| `light:updated` | Map readers, as each may see it; members the handler picks | `lights.ts`, `lightsHeld.ts`, `maps.ts` |
| `lights:replaced` | Map readers, as each may see it; members the handler picks; the sender | `lightNews.ts`, `lights.ts`, `lightsHeld.ts`, `maps.ts`, `shared.ts` |
| `map.changed` | Members the handler picks; one socket | `mapNews.ts`, `shared.ts` |
| `map.deleted` | Map readers, as their role sees it | `shared.ts` |
| `map.pinged` | Map readers | `pings.ts` |
| `map:settings:updated` | Map readers, as their role sees it; one socket | `mapNews.ts`, `shared.ts` |
| `pong` | The sender | `events.ts` |
| `presence.state` | The campaign; the sender | `events.ts`, `utils.ts` |
| `roster.updated` | The campaign | `characters.ts`, `invitations.ts`, `utils.ts` |
| `session.ended` | The campaign | `campaigns.ts` |
| `session.paused` | The campaign | `campaigns.ts` |
| `session.resumed` | The campaign | `campaigns.ts` |
| `session.started` | The campaign | `campaigns.ts` |
| `sight:limited` | Members the handler picks | `cutSights.ts` |
| `spirit_layer.style_changed` | The campaign | `spirit.ts` |
| `spirit_layer.toggled` | The campaign | `spirit.ts` |
| `spirit_layer.token.toggled` | Members the handler picks | `spirit.ts` |
| `token.move.start` | Members the handler picks | `tokens.ts` |
| `token.moved` | Map readers, as their role sees it; members the handler picks | `shared.ts`, `tokens.ts` |
| `token:appeared` | Map readers, as their role sees it; members the handler picks | `fogTokens.ts`, `shared.ts`, `tokens.ts` |
| `token:disappeared` | Map readers, as their role sees it; members the handler picks | `fogTokens.ts`, `shared.ts`, `tokens.ts` |
| `user.joined` | The campaign but the sender | `events.ts` |
| `user.left` | The campaign but the sender | `events.ts` |
| `vibe.settings.updated` | The campaign | `vibeSave.ts` |
| `vibe.updated` | The campaign | `vibe.ts` |
| `wall:added` | Map readers, as their role sees it | `maps.ts`, `walls.ts` |
| `wall:removed` | Map readers, as their role sees it | `maps.ts`, `walls.ts` |
| `wall:updated` | Map readers, as their role sees it; the sender | `maps.ts`, `walls.ts` |
| `walls:replaced` | Map readers, as their role sees it; the sender | `shared.ts`, `walls.ts` |

<!-- END GENERATED EVENTS -->

---


## Troubleshooting

### Connection Issues

**Problem:** `connect_error` with status 403 (polling) or 400 (WebSocket) and the message "Unauthorized"
**Solution:** Sign in via REST first and send the session cookie with the handshake; the sign-in may also have ended or the account may still have a two-factor step or a password change to finish, or, as an administrator past their 7 days, two-factor authentication to set up

**Problem:** Socket connects but can't authenticate to campaign
**Solution:** Verify user is a member of the campaign

**Problem:** Events not received
**Solution:** Check that you've authenticated to the campaign first, and that `authenticate` was sent after `connected` arrived: one sent earlier can be dropped without an answer

### Performance Issues

**Problem:** Token movement is laggy
**Solution:** The server passes on at most one frame per 16 ms from a connection, and drops frames past 150 a second from a user. Send about 60 a second at most, and check network latency.

**Problem:** Too many reconnection attempts
**Solution:** Check server logs for disconnection reason

### Permission Issues

**Problem:** "You do not have permission" errors
**Solution:** Check user's role in campaign and token's `controlledBy` field

---

## Reference Links

- [Socket.io Client API](https://socket.io/docs/v4/client-api/)
- [OpenAPI Spec](API_DOCUMENTATION.yaml) — Full REST API and WebSocket event comments
- [API Reference](../../docs/API_REFERENCE.md) — Human-readable API reference

---

**For bugs or issues:** Check server logs and browser console for error messages
