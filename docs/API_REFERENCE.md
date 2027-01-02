# CozyVTT — API Reference

This document covers the CozyVTT REST API and WebSocket event protocol.

The backend also ships a full **OpenAPI 3.0 specification** at `backend/docs/API_DOCUMENTATION.yaml`. Load it into [Swagger UI](https://swagger.io/tools/swagger-ui/) or [Redoc](https://redocly.github.io/redoc/) for interactive documentation with request/response schemas.

---

## Table of Contents

1. [Authentication](#authentication)
2. [REST API Overview](#rest-api-overview)
3. [Auth Endpoints](#auth-endpoints)
4. [API Key Endpoints](#api-key-endpoints)
5. [Campaign Endpoints](#campaign-endpoints)
6. [Token Template Endpoints](#token-template-endpoints)
7. [Campaign Export & Import Endpoints](#campaign-export--import-endpoints)
8. [Character Endpoints](#character-endpoints)
9. [Map & Token Endpoints](#map--token-endpoints)
10. [Creature Endpoints](#creature-endpoints)
11. [Asset Endpoints](#asset-endpoints)
12. [Invitation Endpoints](#invitation-endpoints)
13. [User & Admin Endpoints](#user--admin-endpoints)
14. [Config Endpoint](#config-endpoint)
15. [Setup Endpoints](#setup-endpoints)
16. [WebSocket Events](#websocket-events)
17. [Error Responses](#error-responses)
18. [Rate Limits](#rate-limits)

---

## Authentication

CozyVTT uses **session-based authentication**. The session cookie is set on login and must be included in every subsequent request (browsers do this automatically with `credentials: 'include'`). A script can use a personal API key instead (below).

### Session Cookie

- **Cookie name:** `cozyvtt.sid`, always. It is signed with `SESSION_SECRET`, which does not change the name
- **Flags:** `httpOnly` and `sameSite: lax`. `Secure` is added only when the request reached the server over HTTPS, directly or through a proxy that sends `X-Forwarded-Proto: https`, so an install served over plain HTTP sends the cookie without it. The bundled nginx passes that header on only from a proxy listed in `NGINX_TRUSTED_PROXIES` in `.env`
- **Duration:** the session ends after `SESSION_MAX_AGE` (default 1 hour) with no request, and every request starts that count again. With "remember me" the window is `REMEMBER_ME_MAX_AGE` (default 30 days). Every session also ends `REMEMBER_ME_MAX_AGE` after it was made, however active, with 401 "Your sign-in has reached its 30-day limit. Sign in again." and `code: "SIGN_IN_EXPIRED"`; an account keeps at most 20 live sessions, and each sign-in ends those beyond 20 that are due to end soonest

### API Keys

A personal API key lets a script or another tool call these routes as the person who made it, narrowed to the permissions they gave it. Make one under **Profile → Security → API Keys**: administrators always can, and anyone else once an administrator has turned **API Keys** on for their account in the Admin Panel. The **Allow API Keys** setting, off until an administrator turns it on, allows them for the whole instance.

Send the key in a header with every request, never in the address:

```bash
curl -H "X-API-Key: cozy_..." https://vtt.example.com/api/campaigns
```

- **Acts as you.** The key is its owner, so it never does more than they could. What it makes is theirs. Outside the administration permissions it acts as an ordinary user whatever its owner's role: an administrator's key reaches only what their own account holds there, and administrator powers only through an administration permission it was given.
- **Narrowed by permission.** Each route falls under one permission (`maps`, `characters`, `campaigns` and so on); `GET` needs Read, every other method Read and Write, except the two import checks, `POST /api/campaigns/import/preview` and `POST /api/campaigns/import/system-check`, which store nothing and need Read. Each route a key may use is marked in the [OpenAPI document](../backend/docs/API_DOCUMENTATION.yaml) with `apiKeyAuth`, its `x-api-key-permission` and its `x-api-key-level`. `*` gives at least its level to every permission `GET /api/api-keys/permissions` marks `inEverything`: today every one but the administration ones, which are granted one by one. A permission added in a later version is part of it only if that version says so. A route the key lacks answers `403` with, for example, `This API key needs write access to maps (it has read)`.
- **Never a session.** A request with the header ignores any session cookie and gets none, and a key opens no live (Socket.io) connection.
- **Never sign-in or credentials.** `/api/auth/*`, `/api/setup/*`, `/api/api-keys/*`, `/api/config`, `/health`, the admin routes that set or send someone's credentials, the backup restore and a backup's download (it holds every password hash), installing, updating, restoring or removing a game system package (`/api/admin/game-systems/*` and `POST /api/campaigns/import/game-system`) and discarding a sheet's kept values (`DELETE .../retired/:partId`) answer `403` `API keys cannot be used for this endpoint`.
- **Administration is read only.** The administration permissions offer Read alone. Saving the instance settings, the test email, making or deleting a backup, deleting orphaned files and deleting an account (`PUT /api/admin/settings`, `POST /api/admin/smtp/test`, `POST /api/admin/backups`, `DELETE /api/admin/backups/:filename`, `DELETE /api/admin/orphaned-files`, `DELETE /api/users/:id`) answer `403` `API keys cannot be used for this endpoint`.
- **Some campaign actions need a person.** Deleting a campaign, its `GET /api/campaigns/:campaignId/deletion-files` preview and handing it to another GM (`PUT /api/campaigns/:campaignId/gm` and `/dm`) answer `403` `API keys cannot be used for this endpoint`. Removing a member does not.
- **Some changes need a person.** Inside the routes a key may use, changing an email address, a role or a permission flag answers `403` `This change needs a signed-in session, not an API key`; sending the stored value is no change.
- **Wrong keys.** A key that does not exist or has expired answers `401`. Past 20 of those from one address in 15 minutes, further wrong keys from it answer `429`; a correct key is never held back.

### Error Responses for Unauthenticated Requests

```json
{
  "error": "Unauthorized",
  "code": "NOT_SIGNED_IN",
  "message": "You must be logged in to access this resource"
}
```
HTTP status: `401 Unauthorized`

A sign-in that is still waiting for its two-factor code gets the same body with the message `MFA verification required. Please complete MFA login.`, and one that has reached its 30-day limit has `"code": "SIGN_IN_EXPIRED"`. A wrong password or code is answered `401` too, without either. Act on the status code and on `code`; the wording of `message` can change.

### Error Responses for Insufficient Permissions

```json
{
  "error": "Forbidden",
  "message": "You are not a member of this campaign"
}
```
HTTP status: `403 Forbidden`. `message` says what was missing, for example `This action requires the GM role`.

A change can wait for another being made: of the same map, the campaign's own settings, a session, or an update of the campaign's game system. A new note or macro waits for a campaign that is being deleted. Your role, and whether you are a member, is read again once the wait is over. A GM who handed the role over meanwhile, or a member who has left, is answered as they would be any day, and nothing is changed. Where a change of a map, of a campaign, its sessions and what is kept in it, of an asset, or of a character, a character template, a note, a saved roll, a profile or an invitation you answer comes to be made more than a second after your sign-in was read, that is asked again too, or what your key may do: one who has signed out, or whose key was taken away, is answered `401`, and nothing is changed. The same holds for making a campaign, for a change of your password, two-factor settings and API keys, for deleting your account, and for what an administrator changes. The time an upload takes to arrive counts.

---

## Scope of this document

This is a hand-written guide, not a complete catalogue. It covers the endpoints
people ask about most, with worked examples; it does **not** cover every route,
and it has drifted before — twelve endpoints in it described paths that no
longer exist, and were removed rather than corrected.

For the complete, checked list of every route the server mounts, see
[`backend/docs/API_DOCUMENTATION.yaml`](../backend/docs/API_DOCUMENTATION.yaml).
That file is verified against the code by `scripts/spec-coverage.py`, so it
cannot silently fall behind the way this one did. It is also the place to look
up the fields of a request or a response: the examples here are shortened to
show the shape. For seven of them a backend test
(`backend/src/routes/__tests__/apiReferenceShapes.e2e.test.ts`) checks that
every field shown is one the route sends: the 401 for an unauthenticated
request, `POST /api/auth/login`, `GET /api/auth/me`, `GET /api/campaigns`,
`GET /api/campaigns/:id/characters`, `GET /api/assets` and
`GET /api/setup/status`. The other examples are not checked.

These routes are also not a public API: they are not versioned and they carry no
compatibility promise, so any of them may change shape in a point release.

A program can still call them, with a personal API key or by signing in. There
are no service accounts. An API key acts as the person who made it, within the
permissions they gave it, for these routes only; signing in with a user's own
email and password returns a session cookie that authenticates both these
routes and the Socket.io connection. Either way a script acts as that user,
with no more than that user's permissions — see
[Authentication](#authentication) above.

## REST API Overview

All endpoints are prefixed with `/api`. Requests and responses use JSON (`Content-Type: application/json`) unless noted otherwise (file uploads use multipart/form-data).

A request holding U+0000, the null character, anywhere in its body, a key included, as `%00` in its path or query string, or in an upload's form field or file name, answers `400` with `{ "error": "Validation Error", "message": "Text cannot contain the null character (U+0000)." }` and changes nothing, whichever endpoint it is for: the database cannot store the character. A password is the exception, and is taken as it is sent: `password`, `newPassword` and `currentPassword` on the sign-in, registration, setup, password, account deletion and two-factor routes, and `currentPassword` on `PUT /api/users/:id` and on making, changing and regenerating an API key, each only at the top of its own route's body. The live table refuses an event holding one with the same message.

A change that needs something another request has for long, such as a campaign that is being deleted, waits for it. One that has waited too long, 18 seconds for most, answers `503` with "Someone else is changing this, so your change was not made. Try again in a moment.", and nothing is changed: that comes before the 30 seconds after which CozyVTT's own pages stop waiting. At the live table a message, a roll, a change of hit points or hit dice, a change of the vibe, the atmosphere or the spirit layer, clearing the dice history and a reset of the explored areas wait five seconds, and are then refused with a message saying that the change was not made; one member's are made in the order they were sent, for each campaign's messages, its rolls and each character. A change of a map, its walls, lights, fog, drawings and tokens included, waits seven seconds, over REST and at the live table, for the other changes of that map and for whoever else has it, such as an update of its game system; they are made in the order they came, but for an account with more than three there, whose others let everyone else's go first, and for the GM's, which wait for three of the others' at most. A save over a document or a drawn picture has 38 seconds for all it waits for, the deletion of an account half a minute, and that of a campaign 40 seconds; a deletion that gives up has deleted nothing. A request is judged again once its wait is over: what an administrator asked for is refused with `403` where they are none any more, and what a member asked for where their role does not allow it any more. A change confirmed with the account's password is answered `401`, and counts, as a wrong password does where that password was replaced meanwhile.

A request that has no connection to the server's database within five seconds answers `503` with `Retry-After: 5` and "The server is busy with other requests, so nothing was done. Try again in a moment.", or for a change "The server is busy with other requests, so your change was not made. Try again in a moment.", whichever endpoint it is for. Nothing was changed, so it can be sent again. Where part of a change was made before that the answer is `500`, and does not say that nothing was done.

One account may have 20 changes waiting at once, over REST and at the live table together. Past that, a request that could wait answers `429` with "You have too many changes waiting already. This one was not made: try again in a moment." All accounts together may have 100 waiting. Where all those places are taken, the account with the most waiting gives up its latest, which gets that `429`, for one from an account with fewer; where none has more, the one sent answers `503` with "The server has too many changes waiting already. This one was not made: try again in a moment." One that need not wait is made. At the live table the same messages are sent as an `error`, once in ten seconds for each event. Changes that wait for their turn at a map are counted apart: 100 of one account, and 400 of all accounts together, with the same answers.

Version 1.7.0 renamed the game systems to `FIFTH_EDITION`, `FANTASY_D20` and `HORROR_D100`, and the game master's role, chat message type and drawing audience to `GM`. Every request, socket event, campaign archive and character file may still give the value an older version used, and it is read as the new one; answers carry the new values. The GM's hand-over still answers at its old path, `PUT /api/campaigns/:campaignId/dm`, beside `.../gm`. Its event, `campaign.gm.transferred`, carries `previousGmId` and `newGmId`. 1.7.0 also sent that event as `campaign.dm.transferred`, both with `previousDmId` and `newDmId`, and named a pending invitation's GM as `dm` beside `gm`; 1.8.0 sends none of those.

### Base URL

| Environment | URL |
|-------------|-----|
| Development | `http://localhost:4000` |
| Production | `https://your-domain.com` |

---

## Auth Endpoints

### `POST /api/auth/login`

Authenticate a user and create a session.

**Request:**
```json
{
  "email": "user@example.com",
  "password": "your-password",
  "rememberMe": false
}
```

**Response (success):**
```json
{
  "message": "Login successful",
  "user": {
    "id": "5f0c2a8e-3b1d-4c7a-9e2f-6a4b8d1c0e93",
    "email": "user@example.com",
    "displayName": "Ada Example",
    "platformRole": "USER",
    "mfaEnabled": false,
    "mustChangePassword": false
  },
  "mustChangePassword": false
}
```

**Response (MFA required):**
```json
{
  "mfaRequired": true,
  "message": "MFA verification required. Please enter your TOTP code."
}
```
HTTP status: `200 OK` — client must follow up with `POST /api/auth/mfa/verify-login` within 5 minutes, sending the code as `token`: exactly six digits, with nothing before, after or between them, or it is answered as a wrong code. A `token` that is not text, or is longer than 64 characters, is refused with `400` instead and not counted as a wrong code.

**A script that keeps sending a wrong password locks the account.** Ten wrong
passwords in an hour for one email address, counted from every address together,
make this route answer `429` for that email, with any password and from any
address, until the oldest of the ten is an hour old. A script or bridge that is
left running after the account's password was changed keeps adding wrong
passwords, so the lock never lifts for as long as it runs, and the person cannot
sign in on any device. A browser that is already signed in carries on. Stop
the script first. Then either wait out the hour, or set a new password, which
lifts the lock at once: use **Forgot password?** on the sign-in page, ask an administrator for
a temporary password, or change it from a browser that is still signed in. Give
the script the new password before it runs again, and have it stop on a `401`
from this route in place of trying again.

A sign-in whose account is deleted or given another role, whose password is
replaced or whose two-factor sign-in is turned on while it is being made is
answered `401`, as a wrong password is, and counts as one. So is its code step
where one of the first three happens. One that a
backup restore overtakes is answered `503` with "The instance is being restored
from a backup. Try again in a minute; everyone signs in again once it has
finished.", and where that is the answer it does not count as a wrong password.
One that the restored database refuses, such as for a password that is another
there, is answered and counted as any other.
At the code step an authenticator's code answered so can be used again. A backup
code spent on it is given back once the restore has ended, where that failed and
nothing changed the account's codes meanwhile.

While an administrator has turned **Password sign-in** off, this route answers
`403` with `"error": "Password Sign-In Off"` and the message `Signing in with a
password is turned off on this server.`, whatever the email and password; a
program uses a personal API key instead.

---

### `POST /api/auth/logout`

Destroy the current session. Any open game connection made under that sign-in is
dropped with it; another sign-in of the same account (another device) is untouched.

**Response:**
```json
{ "message": "Logout successful" }
```

---

### `POST /api/auth/register`

Create a new user account. Only available when `allowRegistration` is enabled in system settings.

**Request:**
```json
{
  "email": "newuser@example.com",
  "password": "SecurePass123!",
  "displayName": "Ada Example"
}
```

**Response (success):**
```json
{
  "message": "User registered successfully",
  "user": { ... }
}
```

`user` is the account as `POST /api/auth/login` answers it, with `emailChangeAllowed` and `apiKeysAllowed` among its fields. The pending-approval answer carries no `user`, and no session is started.

Where a backup restore overtakes the sign-in of the account just made, the answer is `500` with "Failed to create the account. It may have been made all the same, so try to sign in before you register again.", and no session is started.

**Response (pending approval):**
```json
{
  "pendingApproval": true,
  "message": "Registration submitted. Your account is pending admin approval."
}
```

`displayName` is cleaned before it is stored: control and invisible formatting characters are removed (bar the joiners and flag tags that emoji and some scripts need), it is put in Unicode NFC, and angle brackets and surrounding spaces are removed. It must then be 1 to 50 characters; one left empty is refused with `400` "Display name is required".

---

### `GET /api/auth/me`

Get the currently authenticated user. `mfaBackupCodesRemaining` is how many
MFA backup codes the account has left (`null` with MFA off); only the count is
sent. `adminMfaDeadline` is set only for an administrator without MFA, and left
out when the deadline cannot be read; it is `null` for an administrator only
the OpenID Connect provider can sign in while **Leave two-factor
authentication to the provider** is on (see [Two-factor authentication
required for administrators](#two-factor-authentication-required-for-administrators)).
`hasPassword` is `false` for an account only the provider signs in, and
`providerConnected` says whether the provider signs the account in.
`emailChangeAllowed` says whether the person may change their own email
address: `false` while the provider is set up with **Link existing accounts by
email** on and they are not an admin, when `PUT /api/users/{id}` refuses the
change with `403` (see [`PUT /api/users/:id`](#put-apiusersid)). It is left out when the
server cannot read its sign-in settings.

With no sign-in it answers `401` with the message `Not authenticated`, adding
`code: "MFA_PENDING"` while a sign-in in this browser is waiting for its
two-factor code. A sign-in
that has reached its 30-day limit is answered `401` with `code: "SIGN_IN_EXPIRED"`
and ended, as on every route that needs a sign-in.

**Response:**
```json
{
  "user": {
    "id": "5f0c2a8e-3b1d-4c7a-9e2f-6a4b8d1c0e93",
    "email": "user@example.com",
    "displayName": "Ada Example",
    "platformRole": "USER",
    "bio": "Professional dungeon delver.",
    "mfaEnabled": true,
    "mfaBackupCodesRemaining": 7,
    "globalAssetManager": false,
    "templateEditor": false,
    "mustChangePassword": false,
    "adminMfaDeadline": null,
    "hasPassword": true,
    "providerConnected": false,
    "emailChangeAllowed": true,
    "createdAt": "2025-01-15T12:00:00.000Z"
  }
}
```

---

### `POST /api/auth/change-password`

Change the authenticated user's password. Every other sign-in of the account is
signed out with it, open game connections included; the session making the change stays.
Where they cannot be signed out, the answer is `500` and the password is not changed.
A reset through the emailed link (`POST /api/auth/reset-password`) signs out
every sign-in, since nobody is signed in to keep. Either way, the account's
unused reset and invitation links stop working, and a link sets the password
once even when two requests carry it at the same moment. Either way too, a
two-factor setup that was not finished ends and has to be started again;
two-factor sign-in that is on stays on.

**Request:**
```json
{
  "currentPassword": "OldPassword123",
  "newPassword": "NewPassword456!"
}
```

A wrong `currentPassword` answers `401`. Ten wrong passwords in 15 minutes for the account, counted together with `DELETE /api/auth/account` and a change of your own email, answer `429` "Too many wrong passwords, please try again later" until the oldest is 15 minutes old.

An account with no password, which only the OpenID Connect provider signs in, cannot set one here: it answers `400` with `"error": "No Password"` and the message `This account has no password: it signs in through your sign-in provider.`

---

### `DELETE /api/auth/account`

Permanently delete the authenticated user's account, with their memberships,
characters, notes and dice macros, their avatar, and every personal (`USER`
scope) upload that nothing names and no campaign shares, row and file. Chat
messages, dice rolls, what they drew on maps, campaign uploads, shared
documents and personal uploads something still names stay, with no owner, as
do the character templates they published and the token templates and
creatures they made, and whispers sent to them stay with their senders, with
no recipient. A personal upload
that only one campaign uses or shares, a campaign they were in, becomes that
campaign's.
Every sign-in of the account ends, on every device, and any open game connection
of the account is dropped. The instance's only approved admin is
refused with `409` until another approved user has been promoted to admin, and so is
anyone who sits as GM of a campaign, whether or not they own it, or owns one
with nobody in the GM seat, until they hand the seat on or delete it.

**Request:**
```json
{
  "password": "your-current-password"
}
```

An account with no password sends no `password`; see [Confirming with the provider](#confirming-with-the-provider).

---

### `GET /api/auth/appearance`

Returns the instance's appearance settings, with its name, which the browser tab shows. **No authentication required** — the login page needs this to render the correct theme.

**Response:**
```json
{
  "instanceName": "CozyVTT",
  "themeId": "cozy-default",
  "customThemeColors": null,
  "fontId": "default",
  "customLogoUrl": null,
  "customFaviconUrl": null,
  "customMascotUrl": null
}
```

### `GET /api/auth/openid`

Public. What the sign-in page offers: `passwordSignIn`, and `openid`, which is `null` unless an OpenID Connect provider is set up. `GET /api/auth/openid/login?next=/page` sends a browser to the provider. A program cannot sign in this way; use a personal API key.

### Confirming with the provider

The routes that ask for the current password (changing your own email, making, regenerating or widening an API key, turning two-factor authentication on or off, new backup codes, deleting the account, connecting the provider, and the sign-in settings) take none from an account that has no password. Such an account signs in again at the provider first, by sending the browser to `GET /api/auth/openid/confirm?next=/page`; that counts for the next of these requests within 5 minutes. Without it, they answer `401`:

```json
{
  "error": "Confirmation Required",
  "code": "CONFIRM_WITH_PROVIDER",
  "message": "Confirm it is you by signing in again, then try again."
}
```

An account that has a password and leaves it out still gets `400`.

---

## API Key Endpoints

All of these need a signed-in session; an API key can never reach them, so no key can make or widen keys. Someone else's key answers `404`, so ids cannot be probed.

Making a key, regenerating one, and a change that gives one more access or a later expiry carry the account's password as `currentPassword`. Left out it answers `400` (`Enter your current password to make an API key`, `... to regenerate an API key`, `... to widen an API key`); wrong, `401` `Current password is incorrect`. Wrong passwords share the account's allowance of 10 in 15 minutes with the password change, then answer `429` `Too many wrong passwords, please try again later`. An account with no password sends none and signs in again at the provider first, or gets `401` with `code: "CONFIRM_WITH_PROVIDER"` (see [Confirming with the provider](#confirming-with-the-provider)).

### `GET /api/api-keys`

Your keys, newest first, never the key itself:

```json
{
  "apiKeys": [
    {
      "id": "7d1c...",
      "userId": "a3f0...",
      "name": "Dice bot for our group chat",
      "prefix": "cozy_Xy3abQ9",
      "permissions": { "campaigns": "read", "characters": "write" },
      "createdAt": "2026-11-16T10:00:00.000Z",
      "lastUsedAt": null,
      "expiresAt": "2027-02-14T10:00:00.000Z",
      "expired": false
    }
  ]
}
```

An administrator adds `?all=true` for every account's keys, each with its `owner`. Your own list answers whether or not your account still holds API keys, and while keys are turned off for the instance, so a key can always be found and revoked.

### `GET /api/api-keys/permissions`

The permissions your keys can be given, each with the levels your account is offered (`["none", "read", "write"]`, or `["none", "read"]` where nothing under it writes). The administration permissions are offered to administrators only.

### `POST /api/api-keys`

```json
{ "name": "Dice bot for our group chat", "permissions": { "campaigns": "read" }, "expiresAt": "2027-02-14T10:00:00Z", "currentPassword": "..." }
```

Answers `201` with `{ "apiKey": { ... }, "key": "cozy_..." }`. This is the only time the key is shown: only its hash is stored. `expiresAt` null or left out never expires; one in the past, an unknown permission, or a level your account is not offered answers `400`.

### `PATCH /api/api-keys/:id`

Change `name`, `permissions` or `expiresAt`. An `expiresAt` left out stays; null makes the key never expire. Raising any permission's level, the `*` floor, or the expiry (a later date, or null) needs `currentPassword`, decided on the whole change before any of it is stored; renaming, lowering and an earlier expiry do not.

### `POST /api/api-keys/:id/regenerate`

`{ "currentPassword": "..." }`. A new key with the same name and permissions, shown once; the old one stops working at once. An expired key answers `400`: give it a new expiry first.

### `DELETE /api/api-keys/:id`

Revokes the key at once (`204`), also while API keys are turned off for the instance or after your account has lost API keys. An administrator may revoke anyone's, and lists every account's with `?all=true` then too.

---

## Campaign Endpoints

### `GET /api/campaigns`

List all campaigns the authenticated user is a member of, in the order they joined them.

**Response:** an object with a `campaigns` list. Each campaign carries its own
fields, its `owner` and every member in `memberships`, the one who joined first at the top, and two fields about the
caller: `userRole` (`GM`, `PLAYER` or `SPECTATOR`; there is no `role` here) and
`characterIds`, the characters they bring to it. Emails are never included, and
`vibeSettings` are not in the list; `GET /api/campaigns/:id` has them. They come
in the order you joined them, all of them, sent as they are read (no
`Content-Length` or `ETag`). The example is shortened; the OpenAPI file has the
full shapes.

```json
{
  "campaigns": [
    {
      "id": "8d3f6b2a-1c4e-4f7a-b9d2-3e5a7c9f1b04",
      "name": "The Hollow Crown",
      "description": "A ghost story in a mountain valley.",
      "gameSystem": "FIFTH_EDITION",
      "status": "ACTIVE",
      "ownerId": "5f0c2a8e-3b1d-4c7a-9e2f-6a4b8d1c0e93",
      "owner": { "id": "5f0c2a8e-3b1d-4c7a-9e2f-6a4b8d1c0e93", "displayName": "Ada Example", "avatarUrl": null },
      "memberships": [
        {
          "userId": "5f0c2a8e-3b1d-4c7a-9e2f-6a4b8d1c0e93",
          "role": "GM",
          "characterIds": [],
          "joinedAt": "2025-02-01T10:00:00.000Z",
          "user": { "id": "5f0c2a8e-3b1d-4c7a-9e2f-6a4b8d1c0e93", "displayName": "Ada Example", "avatarUrl": null }
        }
      ],
      "userRole": "GM",
      "characterIds": [],
      "createdAt": "2025-02-01T10:00:00.000Z"
    }
  ]
}
```

---

### `POST /api/campaigns`

Create a new campaign. The authenticated user becomes the GM.

**Request:**
```json
{
  "name": "The Hollow Crown",
  "description": "A ghost story in a mountain valley.",
  "gameSystem": "FIFTH_EDITION"
}
```

`gameSystem` is optional: `FIFTH_EDITION`, `FANTASY_D20`, `HORROR_D100`, the id of an enabled game system package an administrator installed ([`GET /api/game-systems`](#get-apigame-systems) lists them), or `null` for none. Anything else, a disabled package included, answers `400` with "CozyVTT does not support that game system." A campaign takes a package only here: `PUT` cannot change a campaign to or from one.

---

### `GET /api/campaigns/:id`

Get a single campaign's details. The embedded `maps` and `characters` arrays contain **metadata only** (id, name, and summary fields) — not full map token/wall/fog/light blobs or full character sheets. Fetch those on demand via `GET /api/campaigns/:campaignId/maps/:id` and `GET /api/characters/:id`. As with the map list, a player or spectator is given only the map the campaign is currently showing.

---

### `PUT /api/campaigns/:id`

Update campaign properties (GM only). Every field is optional and is validated when present: `name` (1–200 characters), `description` (up to 5000, or `null` to clear), `status` (`PREPARATION`, `COMPLETED` or `ARCHIVED`, and only while no session is running or paused; starting, pausing and ending a session set the others), `gameSystem` (or `null`), `vibeSettings`, `spiritLayerEnabled`, `spiritLayerStyle`, `chatCooldownEnabled`, `chatCooldownSeconds` (1–300), `playersMayDraw` (whether players may draw on the map; the GM always may). A bad value is a `400` whose `message` describes the first problem found and names the field, such as "Name must be text". `vibeSettings` may hold up to 64 KB of JSON beside its `periods`. A `spiritLayerEnabled` that changes what is stored is told to the live table as the GM's own switch is: `spirit_layer.toggled`, `map.changed` with the tokens each member is sent now, and their `initiative.state` where it changed.

A `gameSystem` that would change the campaign to or from an installed game system package answers `400` with "A campaign cannot be changed to or from a game system an administrator installed. Make a new campaign instead."; changes between the three systems CozyVTT ships and none work.

**Request:** Partial campaign fields.

---

### `GET /api/campaigns/:id/characters`

The campaign's roster: one entry for every member, with the characters that
member brings to the campaign. A member with no character has an empty
`characters` list. `hp` is `null` for a character whose sheet has no hit
points to read.

**Response:**
```json
{
  "roster": [
    {
      "userId": "2b7e9c41-6d8a-4f3e-a5c1-9f0d2e4b6a87",
      "userName": "Alice",
      "userAvatar": null,
      "role": "PLAYER",
      "joinedAt": "2025-02-01T10:00:00.000Z",
      "characters": [
        {
          "id": "c4a1e8f2-7b3d-4e9a-8c6f-1d2b5a7e9f30",
          "name": "Elara Moonwhisper",
          "tokenImageUrl": null,
          "gameSystem": "FIFTH_EDITION",
          "userId": "2b7e9c41-6d8a-4f3e-a5c1-9f0d2e4b6a87",
          "hp": { "current": 24, "max": 31, "temp": 0 }
        }
      ]
    }
  ]
}
```

---

### `GET /api/campaigns/:id/messages`

Get chat history for a campaign, newest first. Paging is by keyset, so new
messages arriving while someone scrolls back cannot shift the window.

**Query params:**
- `limit` — number of messages to return (default: 50, max: 100)
- `cursor` — from the previous response's `pagination.nextCursor`. Omit for the
  newest page. It is opaque; do not build one.

**Response `200`:** `{ messages, pagination }`, where `pagination` is
`{ limit, hasMore, nextCursor }`. Follow `nextCursor` until `hasMore` is false to
reach the first message in the campaign.

Dice rolls are not chat messages and never appear here — see
`GET /api/campaigns/:id/dice-rolls`, which is the only path that applies the
secret-roll rules.

A whisper (`type: "WHISPER"`) is returned only to the two people it is
between: its sender (`userId`) and its recipient (`recipientId`, with
`recipientName` and `recipient`). Whispers between other people are left out
of every page, the GM's included. Every other message has `recipientId`,
`recipientName` and `recipient` set to `null`. A whisper whose recipient's
account was deleted has `recipientId: null` and is returned to its sender
alone.

### `GET|POST /api/campaigns/:campaignId/macros`

A player's saved dice rolls for one campaign. **Requires campaign membership.**

`GET` returns your own macros, **oldest first** — that is the order they appear
as buttons, and people aim at those without looking, so an edit must not move
one. `POST` takes `{ name, expression }`, and may add `characterName` and
`purpose`: free text of up to 200 characters each, trimmed, and stored as
`null` when left out, empty or `null`. The character name names no character
record.

**They are private to whoever saved them, the GM included.** Every query is
scoped by the session's own user id; a macro belonging to someone else answers
`404` rather than `403`, so the reply cannot be used to confirm an id exists.

The expression is **rolled once when it is saved** and the result discarded. An
expression that merely looks like dice — `2d6+`, `dddd` — is refused at that
point rather than becoming a button that fails every time it is pressed. Any
roll the dice roller takes may be saved, a count of successes such as `6d6>=5`
or `10d6=2,4,6x2` included. Limited to 50 per campaign per player.

### `GET|PUT|DELETE /api/campaigns/:campaignId/macros/:macroId`

Read, edit or delete one of your own. `PUT` accepts any of `name`,
`expression`, `characterName` and `purpose`, and keeps any field it is not
sent; a body with none of them is refused so a mistake is visible. A new
expression is checked exactly as it was on creation, so an edit cannot leave a
macro unrollable. `characterName` or `purpose` sent empty or `null` clears it.


### `GET /api/campaigns/left`, `GET /api/campaigns/left/:campaignId`, `GET /api/campaigns/left/:campaignId/notes` and `GET /api/campaigns/left/:campaignId/notes/:noteId`

Removing a member, or their leaving, keeps their personal notes and dice
macros, but the notes and macros routes above answer only members. `GET /api/campaigns/left` lists the
campaigns you are no longer in and still have notes or macros in, by name, each
with your note titles (newest edit first, no text) and your macros.
`GET /api/campaigns/left/:campaignId` returns `campaign` (`id`, `name`), your
note titles and your `macros` in one such campaign, and answers `404` ("You
have not left that campaign, or have no notes or dice macros in it") for a
campaign you are a member of or have nothing in.
`GET /api/campaigns/left/:campaignId/notes/:noteId` returns one `note` with its
`content`, and answers `404` ("Note not found") for a note that is not yours or
is in a campaign you are a member of. `GET /api/campaigns/left/:campaignId/notes`
returns all your `notes` in that campaign with their `content`, newest edit
first, in one answer that can run to tens of megabytes (the Download button
uses it); it is limited to 60 an hour, answering `429` past that, and gives the
`404` of the campaign's own answer. The lists never carry note text. All four
are read only and return nothing of anyone else's. Deleting the campaign
deletes the notes and macros.

### `GET|POST /api/campaigns/:campaignId/documents`

The rulebooks and handouts a campaign's members can read. **`GET` requires
campaign membership; `POST` requires the GM role.**

`GET` returns every document the campaign can see: those uploaded or written
with `CAMPAIGN` scope inside it, and those a GM has shared from elsewhere. Each
item carries the asset fields plus `linkedAt`, `linkedBy` and a `shared`
boolean, which is what tells the two apart, so the client knows whether
"unshare" is a thing it can offer. A `canEdit` boolean says whether the
caller passes the rule for deleting the document, which is the rule
`PUT /api/assets/documents/:id/content` applies, so the client offers Edit only
then. That route edits only plain text and Markdown, so a PDF cannot be edited
whatever `canEdit` says.

`POST` takes `{ assetId }` and shares an existing document. Two checks, in
order. The asset must be of type `DOCUMENT` **and readable by the GM making the
request**, or the answer is `404`; that stops sharing from becoming a way to
hand a campaign somebody else's private file by guessing an id. Then it must be
**the GM's own upload, or `GLOBAL`**, or the answer is `403` with a message
saying so; that stops a document shared into one campaign from being passed on
by a member of it who runs another. An admin may share anything. Sharing the
same document twice is a no-op, not an error.

### `DELETE /api/campaigns/:campaignId/documents/:assetId`

Stop sharing a document with the campaign. **Requires GM role.** The document
itself is untouched; the campaign's members simply stop being able to read it.
Answers `200` with a message, or `404` if that document was not shared with
this campaign. A document that is `CAMPAIGN`-scoped inside the campaign has no
link to remove; delete the asset instead.

### `POST /api/campaigns/:campaignId/invite`

Invite a user to the campaign. **Requires GM role.**

**Body:**
- `userId` *(required)* — the user to invite. They must already have an account, approved by an administrator if the instance asks for approval; an unknown or unapproved account answers `404` "User not found"
- `sendEmail` *(optional, default `false`)* — whether to email them as well. Only an explicit `true` counts
- `expiresInDays` *(optional)* — a whole number of days, at most 365. Omitted, `null`, zero or negative means it does not expire; anything else answers `400`

**Response `201`:** `{ message, invitation, emailSent }`

The invitation is created whether or not an email goes out — it is what the invitee accepts from, on their dashboard. `emailSent` reports what actually happened: it is `false` when the caller did not ask, when the instance has no SMTP configured, and when the send failed. A failed send is logged and does not fail the request, because the invitation already exists by that point. This is deliberately unlike `POST /api/admin/users/invite`, which refuses outright without SMTP because there an email is the only way in.

On an instance with SMTP configured, each GM may make 20 invitations an hour that ask for an email, counted whether or not the email then goes out. A request with `sendEmail: true` past that answers `429` and creates no invitation; the same request without `sendEmail` goes through. Requests without an email, every request on an instance without SMTP, and requests answered with an error (`400`, `404` or `500`) are not counted.

### `PUT /api/campaigns/:campaignId/gm`

Hand the GM role to another member of the campaign. **Requires the
sitting GM, the campaign owner, or a platform admin.** Also answered at
`PUT /api/campaigns/:campaignId/dm`, the path versions before 1.7.0 gave it.

**Body:**
- `userId` *(required)* — the member who should become GM. They must already be in the campaign; any role qualifies, including a spectator

**Response `200`:** `{ message, memberships }` — the full membership list, so a client can re-derive everyone's role in one step

The named member becomes `GM` and the sitting GM becomes `PLAYER`, in a single
transaction: a campaign is never observable with two GMs or none. A campaign
still has exactly one GM — the seat moves rather than being shared. Of two
hand-overs at the same moment, the second sees the first, and a role change or
removal of a member who has just been handed the seat is refused as for any GM.
An admin whose role is taken away while the hand-over waits for another change is
answered as anyone else is.

**The campaign's owner does not change.** Ownership and the GM role are separate
facts, which is what allows an owner to hand the game to a co-GM or to an
automated account and remain at the table as an ordinary player. Deleting the
campaign stays with the owner, and so does handing the GM seat on, so an owner
sitting as a player can take the seat back; the owner also cannot be removed
from the campaign, or leave it. Everything else a GM does follows the role.

Rejected with `400` if `userId` is text that is not a user id ("A campaign
member must be named by their user id"; a missing `userId`, or one that is not
text, gets "User ID must be given" or "User ID must be text") or names the sitting GM ("That member is already the
GM"), `404` if the campaign does not exist ("Campaign not found",
checked before the caller is) or the named user is not a member ("That user is
not a member of this campaign"), and `403` if the caller is none of the three
above ("Only the GM, the campaign owner, or an admin can transfer the GM role").
Note the generic role endpoint still refuses to change a GM's role or create a
second one — this is the only supported way to move the seat, so that there is
one atomic path rather than two.

### `POST /api/campaigns/:campaignId/leave`

Leave the campaign as a player or a spectator: what the GM's removal of a
member does, asked by the member. **Requires membership of the campaign, any
role.** No body.

**Response `200`:** `{ message: "You left this campaign." }`

The caller's characters in the campaign go back to their own list (their
`campaignId` becomes null and their `updatedAt` stays as it was); their tokens, initiative entries, drawings, notes
and saved rolls stay with the campaign, and the notes and saved rolls are
listed under `GET /api/campaigns/left`. Each of the caller's live connections
to the campaign is sent `campaign.access.revoked` with reason `left` and the
same message, and leaves it; the campaign is sent `presence.state` and
`roster.updated` (`member.left`). Only the GM can invite them back.

Rejected with `409` for the campaign's owner, whatever their role ("You own
this campaign, so you cannot leave it. If you no longer want it, delete it in
the campaign's settings."), and for the GM ("You run this campaign. Hand the GM
seat to someone else in the campaign's settings, then leave it."); `403` for
anyone who is not a member ("You are not a member of this campaign"), also when
the GM removed them a moment before; `401` when not signed in. The role is read
in the same transaction as the change, so a hand-over of the seat to the caller
at the same moment is refused as for any GM.

### `DELETE /api/campaigns/:campaignId/messages/join-leave`

Remove the legacy "X has joined / has left the campaign" system messages from a campaign's chat. **Requires GM role.**

**Response `200`:** `{ message, deleted }` — `deleted` is the row count, `0` when there was nothing to clear.

These messages are no longer written: they fired on every socket authentication and every disconnect, so a page load, a refresh or a brief network drop each added a permanent row, and presence in the roster now conveys the same thing. Rows already in the database are deliberately **not** removed on upgrade — a chat log is a record of a session — so this is how a GM clears the backlog deliberately.

Matching is on `metadata.action` (`user.joined` / `user.left`), **not** on the message text: the wording is display copy that could change or be translated, while the action tag is what the writer meant. Other system messages and the conversation itself are untouched.

### `GET /api/campaigns/:campaignId/dice-rolls`

Roll history for a campaign, newest first; rolls with the same timestamp are ordered by id, so the order is the same on every request. Paging is by offset: a roll made while someone pages back moves the older rolls down by one, so the next page repeats one. **Requires campaign membership.**

**Query params:**
- `limit` — rolls to return (default: 50, max: 100)
- `offset` — rolls to skip (default: 0)

**Response `200`:** `{ rolls, pagination }`, each roll `{ id, userId, userName, characterName, expression, result, breakdown, purpose, secret, timestamp }`, with `heardBySome: true` on some of a GM's (below).

`breakdown` is what the dice parser gave when the roll was made: `{ expression, rolls, total, formula }`, with one entry in `rolls` for each dice term or number, in the order written. A dice term's entry has `notation`, `count`, `sides`, `results` (every die, in the order rolled), `kept` and `total`, and `modifier` and `modifierCount` for a keep or drop. A term that counts successes (`6d6>=5`, `6d6<=2`, `10d6=2,4,6x2`) has `compare` (`>=`, `<=` or `=`), `threshold` for `>=` and `<=`, and `faces` for `=`, a list of `{ face, counts }` with `counts` 2 for a face written with `x2`. Its `kept` is each die that counted, once each, in the order rolled, and its `total` the count, a face with `x2` counting two. A row written by an older version may lack any of these.

**Visibility is enforced here, not in the client.** A GM receives every roll in the campaign. Anyone else receives public rolls plus their *own* secret rolls, and never another user's — matching what the live `dice.rolled` socket event delivers. Filtering client-side would still have put the rolls on the wire, so the rule lives in the query. A roll the GM made for a creature that some player or spectator was not sent at the time, or did not have in their initiative order, goes by who was told of it as it was made. Those members receive it, with `secret` false as it was then. So does whoever is a GM when the history is asked for, with `secret` true, and with `heardBySome: true` where any member was told of it. Nobody else does: not one who is sent the creature or joins the campaign later, nor the GM who made the roll once they are no longer a GM. No answer says who was told. One made while the campaign had no player or spectator is a public roll where one with no token there would have been told of it, and otherwise the GM's alone.

Rolls made before the GM last cleared the history are excluded (see `Campaign.rollHistoryClearedAt`). They remain in the table: clearing hides rolls from this endpoint rather than deleting them, so the secret-roll audit trail survives an accidental Clear.

In the web client, a player's rolls while the session is **paused** are made in their own browser and never sent, so they never appear here. The GM's rolls are sent as usual, and the server takes a `dice.roll` whatever the session's state, so a script's rolls while paused are kept and listed.

---

## Token Template Endpoints

All token template endpoints are scoped under a campaign and require GM role.

An `imageUrl` naming an existing asset must name one uploaded as a token picture (type `TOKEN`), or the request answers `400` with `The token image must be a token picture from the asset library.` An update accepts the address already stored, sent back unchanged; a copy to another campaign is held to the rule.

### `GET /api/campaigns/:campaignId/token-templates`

List this campaign's token templates, ordered by name, a page at a time.

**Query params:**
- `search` — filter by name (optional)
- `type` — filter by token type: `npc`, `player`, `object` (optional; any other value is ignored)
- `limit` — templates per page (default 50, at most 100)
- `offset` — templates to skip (default 0)

**Response:** `{ templates, total, limit, offset }`, where `total` counts every match.

---

### `GET /api/campaigns/:campaignId/token-templates/:id`

Get a single token template by ID.

---

### `POST /api/campaigns/:campaignId/token-templates`

Create a new token template.

**Request:**
```json
{
  "name": "Goblin Archer",
  "imageUrl": "/api/assets/tokens/uuid",
  "type": "npc",
  "disposition": "hostile",
  "displayMode": "pog",
  "size": { "width": 1, "height": 1 },
  "hp": { "current": 12, "max": 12, "temp": 0 },
  "showHpBar": true,
  "notes": "Ranged attacker",
  "statBlock": { ... },
  "sightRadius": 12
}
```

---

### `PUT /api/campaigns/:campaignId/token-templates/:id`

Update an existing token template. Accepts partial fields.

---

### `DELETE /api/campaigns/:campaignId/token-templates/:id`

Delete a token template.

---

### `POST /api/campaigns/:campaignId/token-templates/from-token`

Save a token from the map as a new template. Accepts the same body as create, but typically populated from an existing token's properties.

---

### `POST /api/campaigns/:campaignId/token-templates/:id/copy-to/:targetCampaignId`

Copy a token template to another campaign. Requires GM role in both the source and target campaigns.

**Response:** `201` with the new token template itself, in the target campaign and created by you, in the same shape as `GET /api/campaigns/:campaignId/token-templates/:id`.

---

## Campaign Export & Import Endpoints

### `GET /api/campaigns/:campaignId/export`

Export a campaign as a `.cozyvtt` ZIP archive. Requires GM role. Each user may export 20 campaigns an hour, and run one archive operation (export, import or preview) at a time; a request past either answers `429` with a `message` saying so.

**Query params:**
- `includeAudio` — `true` to include audio assets (default: `false`): the tracks of the campaign's atmosphere periods and its ambient track. An import plays the imported copies.
- `includeTokens` — `false` to exclude tokens on maps (default: `true`)

**Response:** Binary ZIP file with `Content-Type: application/zip` and `Content-Disposition: attachment`, sent as it is made (no `Content-Length`). A campaign whose files would make an archive over 500 MB, the most an import accepts, answers `422` with `error: "Export Too Large"` and a `message` saying so. Where the server is at as many exports as it takes at once, the answer is `503` with a `message` and nothing was sent: ask again in a moment. Take the campaign's data, which comes before the pictures, within 5 minutes and the whole archive within 3 hours, or the response is cut off. While others wait to export and there is no place for them, the export that has had its place longest is cut off sooner, where it has waited for you to take what was sent or has been under way for long: ask for it again. The export keeps the session it was asked with from running out. Whether you are signed in and the campaign's GM is asked again before each file: `401` or `403` where nothing was sent yet, and a response that is cut off after that.

---

### `POST /api/campaigns/import/preview`

Upload a `.cozyvtt` archive and return its manifest preview without creating anything. The app's import window reads the manifest in the browser and uses this route only for an archive it cannot read there. Requires authentication. Each user may preview 20 archives an hour, one archive operation at a time; past either answers `429`.

**Request:** `multipart/form-data` with field `file` containing the archive, at most 500 MB; a larger one answers `413`. The bundled nginx gives this route and the import 512 MB, apart from `NGINX_MAX_BODY_SIZE`, and five minutes to answer.

**Response:**
```json
{
  "preview": {
    "formatVersion": 1,
    "exportedAt": "2026-04-18T12:00:00.000Z",
    "exportedFrom": "CozyVTT v1.10.0",
    "campaignName": "The Hollow Crown",
    "gameSystem": "FIFTH_EDITION",
    "mapCount": 5,
    "tokenCount": 42,
    "creatureCount": 12,
    "tokenTemplateCount": 8,
    "assetCount": 20,
    "includesAudio": false,
    "totalSizeBytes": 52428800
  }
}
```

---

### `POST /api/campaigns/import`

Import a `.cozyvtt` archive and create a new campaign. Requires authentication; any signed-in user may import, and becomes the new campaign's GM. Each user may import 20 campaigns an hour, one archive operation at a time; past either answers `429`.

**Request:** `multipart/form-data` with fields:
- `file` — the `.cozyvtt` archive (required)
- `campaignName` — override the campaign name (optional, string)
- `importTokens` — `false` to skip token import (optional, default `true`)

**Response:**
```json
{
  "message": "Campaign imported successfully",
  "campaignId": "uuid",
  "campaignName": "The Hollow Crown",
  "mapCount": 4,
  "tokenCount": 42,
  "creatureCount": 12,
  "tokenTemplateCount": 8,
  "warnings": ["Map \"Cellar\": shortened the notes of 1 token to 5,000 characters."],
  "skipped": [{ "kind": "map", "name": "Vast", "reason": "Map width must be a whole number from 1 to 500 squares" }]
}
```

The counts are of what was created. Everything is held to what the app's own routes store: text over its limit is cut to it and described in `warnings`, U+0000 is taken out of every text and counted in `warnings` by file, and anything that cannot be stored is left out on its own. A map, token, creature, token template or asset left out is listed in `skipped` (`kind` is `map`, `token`, `creature`, `tokenTemplate` or `asset`). Walls, doors, lights and drawings left out are counted in `warnings`, and so is a map picture or spirit layer picture that was not uploaded as a map picture: the picture is still imported into the campaign's assets, and its map arrives without it. A token's, creature's or token template's picture that was not uploaded as a token picture is left out the same way. A map is left out whole when its file is missing, it nests more than 32 levels deep or holds far more than an export writes, it is not a map at all, or its size is outside the map limits. The import is all or nothing: a refused archive answers `400` with the reason, a failure of the server's own answers `500`, and either way nothing is kept. Only where a campaign was saved and could not be removed again does it stay, with files missing; the `500`'s `message` then names it and says where to delete it. Where a backup restore has replaced the database it was saved in, the answer is the `503` of a restore. The server reads one archive at a time, whoever sent it: one whose turn does not come within two minutes answers `503`, as on the preview, with nothing read.

---

## Character Endpoints

A sheet may be as large as a request may be, so the requests that read one whole take turns: `GET` and `PUT /api/characters/:id`, `.../validate`, `.../assign`, `.../copy` and `.../retired/:partId`, `POST /api/characters`, the same of [character templates](#character-template-endpoints), and `GET /api/campaigns/:id/characters`. One user's are answered one after another, their reads apart from their changes. So are their lists of [creatures](#creature-endpoints), favorites and [token templates](#token-template-endpoints), apart from both. Up to 20 of each may wait. The next answers `429`, a `GET` with "You have too many requests waiting already. Try again in a moment." and a change, which was not made, with "You have too many changes waiting already. This one was not made: try again in a moment." The server reads a few of everybody's at a time, and one that has waited 20 seconds in all answers `503` "The server is busy with other requests, so nothing was done. Try again in a moment." One whose sign-in ended while it waited answers `401`, and one who left the campaign meanwhile, or is not its GM any more where the route is the GM's, `403`. A list asks this again before each part of it is read, and is cut off where part of it is on its way already.

### `GET /api/characters`

List all characters owned by the authenticated user, newest first, each with
its `campaign` (`{ id, name }` or null) and without its sheet: `data` is left
out. `GET /api/characters/:id` returns one character with its sheet.

---

### `POST /api/characters`

Create a new character. One account may own at most 1,000 characters, copies
included; past that this answers `400` with "You already have 1000 characters,
the most one account can. Delete one you no longer need to make room."

**Request:**
```json
{
  "name": "Hale Stonefield",
  "gameSystem": "FIFTH_EDITION",
  "data": {
    "class": "Fighter",
    "level": 1,
    "race": "Dwarf",
    "proficiencyBonus": 2,
    "stats": {
      "strength": { "score": 16, "modifier": 3 },
      "dexterity": { "score": 12, "modifier": 1 },
      "constitution": { "score": 16, "modifier": 3 },
      "intelligence": { "score": 10, "modifier": 0 },
      "wisdom": { "score": 12, "modifier": 1 },
      "charisma": { "score": 8, "modifier": -1 }
    }
  }
}
```

For a character with a game system, `name` is written into the sheet's `characterName`, and your display name into `playerName`, before the sheet is checked; a Flexible sheet (no game system) gets neither. A 5E sheet needs at least the fields above; a sheet that does not pass answers `400` with `validationErrors`, as on `PUT`.

`gameSystem` may also be the id of an installed game system package. The sheet is then one object keyed by the ids of the package's fields and sections, checked against the package: a key the package's sheet does not store is dropped, and `name` is written into the field the package names as its name field. An enabled package can be named anywhere. A disabled one only by a character created in a campaign already on it (give `campaignId`); otherwise the answer is `400` with "CozyVTT does not support that game system." If an administrator replaces the package while the character is being saved, the answer is `409` with `code: "GAME_SYSTEM_CHANGED"` and nothing is saved; send the request again.

Parts the package marks for the GM only are stored only when you are the GM of the campaign the character is created in. Each `number` part marked for the GM only that has a `default` in the package, and that the stored sheet does not hold, is stored at that default, whoever creates the character. The answer's `character` is the character as you read it, so it holds those parts only when you are the GM of its campaign.

A `tokenImageUrl` naming an existing asset must name one uploaded as a token picture (type `TOKEN`), whatever folder the address gives, or the request answers `400` with `The token image must be a token picture from the asset library.` `PUT` checks a new one the same way, and accepts the address already stored, sent back unchanged.

With a `campaignId`, the character joins that campaign. One you are not in answers `404` with `Campaign not found`, as one that does not exist does. Your membership and role are asked again as the character is stored: if you have been taken out by then the answer is that `404`, and if you are no longer the GM, nothing that is the GM's alone is stored. Where they have changed each of the five times it is about to be stored, the answer is `409` with `code: "MEMBERSHIP_CHANGED"` and nothing is created; send the request again.

---

### `GET /api/characters/:id`

Get a single character, with its sheet in `data`, its `campaign` (`{ id, name }` or null) and its owner as `user` (`{ id, displayName, avatarUrl }`). The owner may always read it, and so may any member of its campaign while the owner is still a member there; anyone else gets `404`, as for an id that names nothing. On a Horror d100 sheet the GM's Notes (`notes`) are sent only to the GM of the character's campaign, and are left out for everyone else, its owner included.

---

### `PUT /api/characters/:id`

Save a character. Every field is optional, but `data` is the **whole sheet**: it replaces the stored one. For a character with a game system it is checked against that system's sheet first, and a field the sheet does not define is dropped. A Flexible character's sheet (no game system) must be an object whose `sections` are laid out as the Flexible sheet's are; keys beside `sections` are kept. Either way a sheet that does not pass answers `400` with `validationErrors`, each giving the `path` of a field and what is wrong with it, and nothing is saved. The list holds the first 100 problems when a sheet has more. On a Horror d100 sheet, a save by anyone but the GM of the character's campaign keeps the stored `notes` (GM's Notes), whatever it sends for them.

A character that had the value of an unreleased game system before 1.7.0 now has no game system, so it saves as a Flexible sheet like any other with none.

Send `updatedAt` exactly as `GET /api/characters/:id` gave it, and the save is refused with **409 Conflict** if the character has changed since (another save, or hit points changed at the table). Nothing is written; load the character again and make the change on the new version. Leave `updatedAt` out and the save is made whatever changed in between. A successful save returns the character with its new `updatedAt`.

A save waits for another change of the same character. Where the campaign's GM has handed the role over by then, or the character has left the campaign, it is answered as if it had come then. The same goes for discarding a kept value and for assigning a character. A save that has waited 18 seconds answers `503`, and nothing is changed. One whose campaign has changed each of the five times it is about to be made is answered `409` with `code: "CHARACTER_CHANGED"`, and nothing is changed.

A new `tokenImageUrl` is also put on the character's tokens, in every campaign the caller is a player or the GM of; for a GM saving a player's character, only in campaigns that GM runs. The tokens take it a moment after the answer, which does not wait for them or mention them. Tokens left in a campaign the owner is no longer in keep their picture.

Send `gameSystem` as the sheet was loaded, and for a character on an installed game system `systemChecksum`, the `checksum` `GET /api/game-systems` lists it by, and a sheet loaded before an administrator removed or updated the system is refused with **409 Conflict**, `code` `GAME_SYSTEM_CHANGED`, before `updatedAt` is compared: removing a system turns its characters into Flexible sheets, and an update may take away a field the sheet still holds. Nothing is written; load the character again. A `gameSystem` the character was never on answers `400`, since a character keeps the system it was made with.

**Request:**
```json
{
  "data": {
    "characterName": "Hale Stonefield",
    "hp": { "current": 10, "maximum": 12, "temporary": 0 }
  },
  "updatedAt": "2026-09-28T08:15:02.117Z"
}
```

(The `data` above is cut short; a real 5E sheet also needs `class`, `level`, `race`, `proficiencyBonus` and `stats`.)

---

### `DELETE /api/characters/:id`

Delete a character. Only the owner can delete.

---

### `DELETE /api/characters/:id/retired/:partId`

Discard what a character on an installed game system keeps under `partId` in its values no longer on the sheet (`data.retired`), for good. Its owner (not as a spectator) and the GM of its campaign may; the GM's discard takes every value kept for that part, and the owner's leaves a value of a part only the GM reads. Anyone else, a part with nothing kept, and a character not on an installed game system get `404` "No such value is kept on this sheet."; a `partId` that cannot be a part's id gets `400`. The answer is `{ "message": "Value discarded", "character": … }`, the character as you read it with its new `updatedAt`, so a save sent with that `updatedAt` goes through. The campaign is sent `character.updated` as for a save.

---

### `POST /api/characters/:id/assign`

Assign a character to a campaign.

**Request:**
```json
{ "campaignId": "8d3f6b2a-1c4e-4f7a-b9d2-3e5a7c9f1b04" }
```

A character coming from another campaign, or from none, loses a Horror d100 sheet's GM's Notes and every part a package marks for the GM only: they were the last campaign's GM's. Each `number` part marked for the GM only that has a `default` in the package is then stored at that default. The answer's `character` holds those parts only when you are the GM of the campaign.

---

### `POST /api/characters/:id/copy`

Copy one of your own characters. The copy is in no campaign, and its sheet is the original's without a Horror d100 sheet's GM's Notes or any part a package marks for the GM only; each such `number` part that has a `default` in the package is stored at that default. The answer, `201` with `{ "message": "Character copied successfully", "character": … }`, is the copy as you read it: in no campaign it has no GM, so those parts are left out.

---

## Game System Endpoints

Any signed-in user may call these two; signed out, they answer `401`.

### `GET /api/game-systems`

The game systems a new campaign or character may choose: the three CozyVTT ships, then each enabled package an administrator installed, by id.

**Response:**
```json
{
  "systems": [
    { "id": "FIFTH_EDITION", "builtIn": true, "name": null, "version": null, "checksum": null, "licence": null, "description": null, "tint": null },
    { "id": "FANTASY_D20", "builtIn": true, "name": null, "version": null, "checksum": null, "licence": null, "description": null, "tint": null },
    { "id": "HORROR_D100", "builtIn": true, "name": null, "version": null, "checksum": null, "licence": null, "description": null, "tint": null },
    {
      "id": "brine-and-bellows",
      "builtIn": false,
      "name": "Brine & Bellows",
      "version": "1.0.0",
      "checksum": "<64 hex characters>",
      "licence": { "name": "AGPL-3.0", "notice": "..." },
      "description": "...",
      "tint": "blue"
    }
  ]
}
```

A disabled package is not listed, for anyone. The list never carries a definition.

### `GET /api/game-systems/:id/definition`

An installed package's definition, the file its administrator imported ([GAME_SYSTEM_PACKAGES.md](GAME_SYSTEM_PACKAGES.md) describes it). It can be about 1 MB.

**Response:** `{ "id", "checksum", "definition" }`, with the header `ETag: "<checksum>"`. Send the checksum you hold as `If-None-Match: "<checksum>"` and the answer is `304` with no body until an administrator updates the package.

| Who asks | Enabled package | Disabled package |
|---|---|---|
| Someone signed out | `401` | `401` |
| A platform administrator | `200` | `200` |
| The owner of a character on it, or a member or the owner of a campaign on it | `200` | `200` |
| Any other signed-in user | `200` | `404` |

An id that is not installed, a system CozyVTT ships (it has no definition) and a package the server could not load all answer `404` with "Game system not found", the same answer a disabled package gives someone with nothing on it.

---

## Map & Token Endpoints

### `GET /api/campaigns/:id/maps`

List the campaign's maps. The GM gets every map. Anyone else gets only the map the campaign is currently showing, or an empty list when it is showing none: a map the GM has prepared stays theirs until they switch the table to it.

`updatedAt`, when a map was last changed, is sent to the GM alone, here and wherever else a map is sent; for anyone else the field is absent.

---

### `POST /api/campaigns/:id/maps`

Create a new map (GM only).

**Request:**
```json
{
  "name": "Goblin Cave Level 1",
  "imageUrl": "uuid-of-map-asset",
  "width": 30,
  "height": 20,
  "gridSize": 70
}
```

`width` and `height` are in grid squares, each a whole number from 1 to 500; anything else answers `400`. `name` may be at most 200 characters once trimmed, or the request answers `400`. `gridSize` (pixels per square, 10 to 500) and `feetPerSquare` (1 to 100) are optional, and a value outside those ranges is replaced with the default (50 and 5). `PUT /api/campaigns/:id/maps/:mapId` applies the same limits but answers `400` instead of using a default; a name or size equal to the one already stored is accepted as it is.

Three more fields say how the map is laid out and measured. Each may be left out, and a value outside its list or limits answers `400` on both routes.

| Field | Values | Left out on create | A refused value's `message` |
|---|---|---|---|
| `gridType` | `square` (a grid of squares), `none` (no grid), `hex-rows` (hexes with a point at the top, side by side in rows, every second row half a hex to the right) or `hex-columns` (hexes with a flat side at the top, one under another in columns, every second column half a hex down). On hexes one cell is the distance between the centres of two neighbours, and the first hex touches the map's top and left edges | `square` | `Grid type must be square, none, hex-rows or hex-columns` |
| `distanceUnit` | `ft`, `m`, `mi` or `km`: the unit the map's distances are shown in, a label only | `ft` | `Distance unit must be ft, m, mi or km` |
| `distancePerCell` | How far one cell is in that unit: a number from 0.1 to 1,000, rounded to two decimal places, or `null` | `null` | `Distance per cell must be a number from 0.1 to 1000` |

`distancePerCell` and `feetPerSquare` are one scale in two fields. Where `distancePerCell` is a number it is the map's scale, and `feetPerSquare` holds the nearest whole number to it from 1 to 100, for programs written before 1.10.0. A request that sends `feetPerSquare` alone sets the scale to it and clears `distancePerCell`; one that sends both sets the scale to `distancePerCell`, and the `feetPerSquare` sent is ignored. `distancePerCell: null` on an update clears it and leaves `feetPerSquare` as it is.

A server before 1.10.0 changes `feetPerSquare` and leaves `distancePerCell` as it was. Where the two are stored so, `feetPerSquare` not the whole number that goes with `distancePerCell`, the whole number is the scale: every answer and event carries the map with `distancePerCell` `null`, and the next update of the map stores it so.

Three more fields place the map's picture under its grid. Each may be left out, and a value outside its limits answers `400` on both routes.

| Field | Values | Left out on create | A refused value's `message` |
|---|---|---|---|
| `imageCellSize` | The size of one cell in the picture's own pixels: a number from 4 to 2,000, rounded to two decimal places, or `null` for a picture stretched across the whole map | `null` | `Image cell size must be a number from 4 to 2000 pixels` |
| `imageOffsetX` | Where the first whole cell starts in the picture, from its left, in its own pixels: from 0 to less than `imageCellSize`, or on `hex-columns` to less than 1.732 times it | `0` | `Image offset (x) must be a number from 0 to less than the image cell size` |
| `imageOffsetY` | The same, from the picture's top; the longer limit is that of `hex-rows` | `0` | `Image offset (y) must be a number from 0 to less than the image cell size` |

Hexes repeat every 1.732 cells from line to line, so on that side an offset may be longer than a cell. Past it, `imageOffsetY` on `hex-rows` answers `Image offset (y) must be a number from 0 to less than 1.732 times the image cell size`, and the same with `(x)` on `hex-columns`.

An offset above 0 on a map with no `imageCellSize` answers `400` with `An image offset needs an image cell size`. `imageCellSize: null` on an update sets both offsets to 0. `gridSize` stays the size a cell is drawn at, so a picture whose cells are 70.4 pixels on a map with a `gridSize` of 70 is drawn at 70 / 70.4 of its size.

`width` and `height` are stored as sent. To hold a whole picture, a map needs its width divided by `imageCellSize`, plus `r - imageOffsetX / imageCellSize` when `imageOffsetX` is above 0, rounded up; and the same down. `r` is 1, and 1.732 for `imageOffsetX` on `hex-columns` and `imageOffsetY` on `hex-rows`. A map smaller than that shows the part of the picture that fits.

A Universal VTT import (`POST /api/campaigns/:id/maps/import-uvtt`) works out the three, and `width` and `height`, from the file. Where the file's square size does not fit its picture, `imageCellSize` is `null` and the answer's `warnings` says why.

An update that lines up a stretched map reads the size of its picture from the stored file. Where it cannot, it answers `400` with `The map's picture could not be read, so its grid cannot be lined up with it.` One that changes `imageUrl` as well reads no picture, and is not refused for it.

When an update moves the picture under the grid, walls, lights and drawings move with it, and each token goes to where it stood on the picture: the nearest whole square on a `square` map, that exact place on any other. Fog and explored areas stay on their cells while `width` and `height` stay and no corner of the picture moves by a whole cell, across or down. Where either side changes, or a corner moves that far, the map's fog is fully covered again and what every player explored of it is forgotten. An update that changes `imageUrl` keeps both while `width` and `height` stay, wherever the new picture lies.

Fog cells are numbered row by row, so the same numbers are other squares once the map changes. `POST /api/campaigns/:id/maps/:mapId/fog/operation` can carry, beside `op` and `cells`, the `width`, `height`, `imageCellSize`, `imageOffsetX` and `imageOffsetY` you read with the map, each of them optional. Where the map no longer has one of them, nothing is stored and it answers `409` with `code: "MAP_CHANGED"`: read the map and its fog again, and send the operation for the map as it is. `hide_all` is applied whatever map it says, as it hides every square of any.

An update that changes `imageUrl` on a map lined up before or after it leaves walls, lights, drawings and tokens on their cells. To swap a picture for a copy of it at another size and keep them on the same spot:

- On a map that is lined up, send the new `imageUrl` with its `imageCellSize` and offsets in one update. In two updates, the second moves them off that spot.
- On a map whose picture is stretched, send the new `imageUrl` alone, then line the map up in a second update. In one update, they keep their cells and the picture moves away under them.

A map holds at most 1,000 tokens, and its tokens at most 4,000,000 bytes together, as the server counts them: two for each character of their text, and about 1,400 for a token with nothing written on it. Adding a token, changing one or moving some onto a map answers `400` with `error: "Limit Exceeded"` where it would take the map past either, and nothing is changed. A map stored with more keeps it, and takes every change that makes its tokens hold no more.

A token's `position` is in cells from the map's bottom-left corner. On a `square` map the server accepts and stores only whole numbers for `x` and `y`. On a map of any other type they may hold a fraction, kept to a thousandth of a cell (3.12345 is stored as 3.123). On every map the whole footprint is kept inside the map: an update that sends a `size` and no `position` moves the token back from the far edge until it fits, and on a `square` map puts one that stood on a fraction on the nearest whole square. This holds for a token added, updated or moved to another map, and for a drop at the live table (`token.move.end`). `Token position x must be a whole number of squares` answers a fraction on a `square` map, and `Token position x must be a number` anything that is not a finite number, on any map; both are `400`, naming the side.

On a hex map the web page puts a token on a hex and the server does not, so a program that places one works the position out. On `hex-rows`, counting rows and hexes from 0 at the top left, hex `h` of row `r` has its centre `h + 0.5` cells from the left (`h + 1` in an odd row) and `r * 0.8660254 + 0.5773503` cells from the top. A token of size 1 or 3 stands with its middle there: its `x` is that distance less half its width, and its `y` the map's `height` less that distance less half its height. One of size 2 stands with its middle on a corner, where three hexes meet. On `hex-columns` across and down change places. With `autoPlace: true` a token added there stays at the position you send while that place is free, which is when no hex is under it and under another token of its layer. The hexes under a token are those with their centre nearer to its own than half its longer side: 1 for a token of size 1, 3 for size 2, 7 for 3 and 12 for 4. A token between hexes is counted from the hex, or the corner, it would be put on, and besides sharing no hex its middle has to be at least half the longer side of either token from the other's. Otherwise the new token goes on the nearest free place to that one, by the straight line: a hex's middle, or for an even size a corner, where it is whole on the map; of several as near, the one with the lowest `y`, then the lowest `x`. Where no hex leaves it whole one way, as when it is larger than the map or a map is one cell high, it is kept to the map's edge that way, a little off its hex, and goes along the other. With no free place it stays at the position you sent. The web page looks for a free place in the same way before it sends a token, from the middle of what is on the screen and by the tokens it has.

`keepClear: true` is for a token put beside another, as **Duplicate Token** sends it. On a map of any type the token goes at the `position` you send unless another token of its layer is in the way there, and then on the nearest place where none is; the name stays as you sent it. Two such requests at once get a place each. On a `square` map a token is in the way when both cover a square between them, on `none` when the two share more than a tenth of a square both across and up, and on a hex map as `autoPlace` counts it. The nearest place on `square` is a whole number of squares across and up from `position`, and so it is on `none`, or against an edge of the map; of several as near, the one with the highest `x`, then the highest `y`. A token larger than the map one way stays at `0` that way and goes along the other. On a hex map it is the place `autoPlace` finds. With no such place the token stays at the position you sent. Anything but `true` or `false` answers `400` with `Token keepClear must be true or false`. Where `autoPlace` is `true` as well, `keepClear` changes nothing.

An entry of the stored token list that is no token (null, text, a number, a list, or an object with no `id` or no `position`) is left out of every answer, and stays stored as it is through every change of the map and its tokens. A side of a stored token's `size` that is not a number above 0 counts as one cell wherever the token is seen from, seen or placed; the answers carry it as it is stored. A stored `sightRadius` is read as a number by the rule for a wall's ends below; one that gives none, or is below 0, is 0, no darkvision. The answers carry it as it is stored too.

A stored token whose `position` has a side that is not a finite number has no place on the map. The GM is sent it as it is stored, and no player or spectator is, its own controller included; it sees nothing on a lit map, and takes no square from a token placed at the nearest free one. A change of the map or a move to another keeps its `position` as it is stored; a `position` sent for it, or a `token.move.end`, puts it down like any other.

An entry of the stored wall or light list that is no object (null, text, a number, a list) is no wall and no light: it is left out of every answer and event, is not counted in a `total` or towards a limit, and stays stored as it is through every change of a single wall or light and of the map. A whole list sent (`PUT .../walls`, `PUT .../lights`, `walls:replace`, `lights:replace`) takes the place of everything stored.

A stored wall's `x1`, `y1`, `x2` and `y2` are read as numbers where they give one, as arithmetic reads them, and sent as those numbers. Text that is a number is that number (`"400"` is 400 and `"0x10"` is 16); null, `false`, blank text and an empty list are 0; `true` is 1; a list of one value is read as that value. A wall with an end that gives none (other text, a longer list, an object, or the field missing) has no place: that end is sent as it is stored, the wall blocks no sight and is left out of a Universal VTT export, and a door like it is opened or closed by nobody but the GM.

A stored light's `x`, `y`, `brightRadius` and `dimRadius` are read as numbers by the same rule, and sent as the numbers they are read as. A radius that gives no number, or is below 0, is 0, and so is a `brightRadius` that is missing or null. With no `dimRadius` stored, or one that is null or comes to 0, a light reaches as far as its `brightRadius`; with neither stored it reaches 3 cells. A light whose `x` or `y` gives no number has no place: that side is sent as it is stored, and the light is left out of a Universal VTT export. Such a light lights nothing, and nor does one whose radii are both 0 or whose `enabled` is not `true`. An `enabled` stored as anything but `true` or `false` is sent as `false`, and the light goes into a Universal VTT export as switched off.

Changing `gridType` to `square` moves every token on the map to the nearest whole square inside the map, in the same write. Any other change of it moves no token by itself. On a map with an `imageCellSize` it can change where the picture is drawn, and what stands on the picture then moves with it. A change that leaves an offset too long for the new type answers `400` with that offset's sentence. A smaller `width` or `height` moves every token past the new edge inside it, in the same write.

The answer's `map` carries the new positions. Who else is told depends on the map. If it is the one the table is on, every member is sent the map again, once (`map.changed`), and no `token.moved`. If it is any other, players are told nothing, and each of the GM's open pages is sent one `token.moved` for each token that moved, with its new `x` and `y` and `movedBy` null.

The GM is sent every token of a map. A player or a spectator is sent only tokens that have a place on the map, are on the plane they are on and are not hidden, a player's own among them. Of these, a map with `fogEnabled` on leaves them the ones whose centre is on a revealed square, and one with `lightingEnabled` on the ones in sight of a token the player controls; with both on, a token must be both. The player's own stay in every case. A spectator controls none, so on a lit map they are sent no token. The same goes for the map fetch, the answer to a token update, and `map.changed`, `token.move.start`, `token.moved` and `token:appeared`.

The GM is sent every light of a map. A player is sent only those that light ground one of the tokens they control has in its line of sight, on a map with `lightingEnabled` on: a light that is on and whose reach, stopped by walls and closed doors, shares ground with what the token looks out on. On a map with `fogEnabled` on, some of that ground has to be on a revealed square, or on one a token they are sent covers any of. It is sent whole, its place included, however little of its reach they see. A spectator, a player with no token on the map, and anyone but the GM on a map with `lightingEnabled` off, is sent none. The same goes for the map fetch, `GET .../lights`, the answer to a token update, `map.changed`, and every light event.

What a player's tokens see of a map with `lightingEnabled` on is looked at up to a limit, which only a player with many tokens on a map with thousands of walls comes to. Their tokens are looked through in the order `tokens` has them: at least the first 6, and more than a hundred on most maps. Another token or a light that only the later ones see is not sent. The player's own tokens always are. One token's look, and one light's reach, have a limit too: a token or a light with thousands of walls heaped on one spot near it, or on a map where thousands of them each run from one side to the other, sees or lights nothing. The GM's connections are told which tokens and lights either limit leaves out by the socket event `sight:limited`.

One user's requests to `GET /api/campaigns/:campaignId/maps/:id` and `GET .../maps/:id/lights` are answered one after another, in the order they came, whichever maps they name, and so, apart from those, are theirs to `PUT .../maps/:id/tokens/:tokenId`. Sending several at once brings no answer sooner. Up to 20 of each may wait, over all of the user's sign-ins and keys; the next answers `429`, a `GET` with "You have too many requests waiting already. Try again in a moment." and a `PUT`, which changed nothing, with "You have too many changes waiting already. This one was not made: try again in a moment." One whose sign-in ended while it waited, or whose key was taken away, answers `401`, and one whose key may not do it any more `403`, with nothing changed. That is asked again after each wait of more than a second. An answer that is not read holds up the next for a minute at most. A `PUT` is answered with the map as it is once what the caller sees of it is worked out. A change that is made always answers `200`: its `token` and `map` are both null where the map cannot be sent with it, as when the caller has signed out or left the campaign by then, the table has gone to another map, or the map could not be read in time.

Where the lights a player or a spectator is sent change while such a `GET` is answered, the live table sends their own connections `lights:replaced` with the lights as they are.

The two `GET`s answer `503` "The map could not be read just then. Try again in a moment." where the map could not be read in time, which includes 20 seconds of waiting, for the user's requests before it and while the server works out other maps, or the campaign's table (which map it is on, a role, who sees the spirit plane) changed each time it was read. Changes of the map itself do not lead to it. Ask again after a second.

A combatant whose centre is on a covered square of a map with `fogEnabled` on, lit or not, is left off the `initiative.state` of everyone but the GM and its controller, as a hidden one is. While it has the turn, their `currentTokenId` is null. A roll the GM makes for its initiative is a secret roll, told to those whose order lists it. A player or a spectator is not sent the same order twice, unless they ask with `initiative.request_state`.

Two things name a token that light or sight keeps from a player or a spectator, never one that is hidden, on the other plane or under the fog:

- `initiative.state` lists every other combatant on the map the campaign is showing, with its `tokenId`, name, picture, type, disposition, initiative, and hit points where its `showHpBar` is on; its `characterId` is `null`. An obscured one is `Unknown creature`, as on the map.
- The dice log's entry for an initiative roll carries the token's name (`Unknown creature` too), as any roll carries the `characterName` it was sent with.

A change of a token on the map the table is on sends that map again (`map.changed`) to the GM and to each member to whom what they are sent of the token is not what it was. Nobody else is sent anything for it: not a member who is not sent the token, nor one when only a field they are not sent changed, such as its notes.

A change of a map, its tokens, walls, lights and fog included, waits for the changes of that map ahead of it, and its sender's role is read again when it is made. A GM who handed the role over meanwhile, or a member who has left, is answered `403` as they would be any day, and nothing is changed. After a wait of more than a second the sign-in is asked again too, or what the key may do, and answered `401` or `403` in the same way. One that waits for the map for seven seconds answers `503` "Someone else is changing this, so your change was not made. Try again in a moment." An edit of a token also waits for the user's own before it and for the server to work out what they see, 20 seconds at most in all, and then answers `503` "The server is busy with other requests, so nothing was done. Try again in a moment." Neither changes anything. A player's change of a token is judged again too, by whether the token is one they are sent, who controls it, whether the session is paused and which map the table is on by then. A client that stops waiting for the answer sooner may have its change made after all: the live table tells its pages of it (`map.changed` and the events beside it), so ask for the map before sending it a second time. A token is safe to add again: send `POST .../maps/:id/tokens` with a `clientId` of your choosing (1 to 64 letters, digits, hyphens or underscores; a UUID will do), and the same `clientId` for the same map answers with the token the first request added, as it is by then, and adds none.

The live table is told of changes in the order they are stored. A request that changes the map itself, its walls, lights or fog is answered once it has been told, once a first try to tell it has failed, or a second after the change is stored, whichever comes first; one that adds, changes or deletes a token is answered at once, and told up to 100 ms later. So the answer can come before the event. `PUT /api/campaigns/:id/maps/:mapId` answers with the `map` as it is by then, `POST .../fog/operation` with the `fogState`, and `POST .../tokens/move` with the tokens `moved` as they stand on the other map. The first two are null, and `moved` is an empty list, where the caller is not the GM any more by then, the map has been deleted or it could not be read just then: the change was made all the same. Ask for the map again. What the server cannot tell in two tries reaches the table later as the map then stands: `walls:replaced` or `lights:replaced` with the whole list, `drawings:state`, the whole fog, `map.changed` or `map:settings:updated` (`token:appeared` or `token:disappeared` to the GM for a map the table is not on), `map.deleted`. A client that keeps a copy of a map takes these at any time.

A map the table is not on is the GM's alone, and so is what is said of it. When it is made, here or by a Universal VTT import, and after an edit of its name, picture, where that lies under the grid, size, type or scale, each of the GM's connections is sent `map:settings:updated`, with the map's four flags, everything it is drawn from as it now is, and `updatedAt`, when it was last changed. For the map the table is on, a request that carries a flag sends every member the same event with the four flags alone, and the GM `updatedAt` too. An answer with an earlier `updatedAt` than an event's is of an older map. After a token is added, changed, deleted, or sent there from another map or away from it, each is sent `token:appeared` with the whole token as it is stored, or `token:disappeared` with its `tokenId`, up to 100 ms later. Each says how the map or the token stands when it is sent, so older news never follows a later change. Players are sent none of these, a token's own controller included.

`imageUrl` and the optional `spiritLayerUrl` may not name an asset of another kind: one that is not a map picture (type `MAP`), whatever folder an address gives, answers `400` with `The map image must be a map picture from the asset library.` or `The spirit layer image must be a map picture from the asset library.` An address naming no existing asset is stored as sent. An asset the caller may not read answers `403` first. `PUT /api/campaigns/:id/maps/:mapId` checks a new picture or spirit layer the same way, and accepts the address already stored, sent back unchanged. A map picture's address may carry a version, `/api/assets/maps/:id?v=<digits>` (up to 16 digits), as a drawn map's picture does after **Save** in Mapmaker; it is stored as sent and names the same asset. Any other query answers `403`.

---

## Character Template Endpoints

Shareable starter sheets, mounted under `/api/character-templates`.

> **Not the same as `GET /api/characters/templates/:gameSystem/:templateName`.**
> That route serves the *hardcoded* starter presets compiled into the backend
> (`blank`, `fighter`, and so on). The endpoints below are user-published
> templates stored in the database.

**Visibility is not filtered.** Every template is readable by every
authenticated user — that is the point of the feature. What varies is who may
write:

| Operation | Who |
|---|---|
| List, get | any authenticated user |
| Create | any authenticated user |
| Update, delete | the author, a platform admin, or a user with `templateEditor` |

`templateEditor` is a boolean on `User`, granted by an admin through
`PUT /api/users/:id` in the same way as `globalAssetManager`. It defaults to
`false`, and is read fresh on each request rather than cached in the session, so
revoking it takes effect immediately.

### `GET /api/character-templates`

Query parameters: `search` (name contains, case-insensitive), `gameSystem`
(`FIFTH_EDITION`, `FANTASY_D20` or `HORROR_D100`, each also by the value an
older version used, or `flexible` for system-agnostic templates; anything
else answers `400`), `mine`
(`true` to return only your own), `limit` (max 100, default 50), `offset`.

**Response:** `{ templates, total, limit, offset }`. Each template includes
`createdBy: { id, displayName }` — never the author's email. Each leaves out
its sheet (`data`), which a page of 100 would otherwise carry 100 times.

### `GET /api/character-templates/:id`

One template, with its sheet in `data`. Fetch this before copying a template
into a character or editing it.

### `POST /api/character-templates`

```json
{
  "name": "Novice Fighter",
  "description": "A straightforward melee character",
  "gameSystem": "FIFTH_EDITION",
  "tokenImageUrl": "/api/assets/tokens/uuid",
  "data": { }
}
```

(`data` stands for a whole sheet here. It is checked as sent: the template's `name` is not copied into it, so a 5E template's `data` needs `characterName`, `class`, `level`, `race`, `proficiencyBonus` and `stats`, and `{}` answers `400`.)

- `name` is required; `gameSystem` may be null for a flexible template.
- `data` is validated against the game system's schema exactly as a character's
  is, and stored as the schema returns it, so a field the sheet does not define
  is dropped. Fields from a sheet written before 1.3.0 are moved to where the
  sheet reads them first, as they are for a character. A flexible template's
  `data` must be an object laid out as a Flexible sheet, as a Flexible
  character's must; anything else answers `400` with `validationErrors`, the
  first 100 problems when there are more.
- A template is stored without the sheet's `playerName`, and a Horror d100
  one without its `notes` (GM's Notes), here and on `PUT`.
- **`tokenImageUrl` must reference a `GLOBAL` asset.** A template is visible to
  everyone, so a `USER`- or `CAMPAIGN`-scoped image would 403 for other readers
  and show as broken. A non-global asset returns `400` with an explanation.
  It must be a token picture (type `TOKEN`) as well, or the answer is `400`
  with `The token image must be a token picture from the asset library.`
- One account may author at most 500 templates. Past that the request answers
  `400`: "You have already published 500 character templates, the most one
  account can. Delete one you no longer need to make room."

### `PUT /api/character-templates/:id`

Accepts `name`, `description`, `tokenImageUrl`, `data`. An empty body returns
`400`. `gameSystem` is fixed at creation, as it is for a character — the sheet
data is only meaningful against the system it was built for. A template that
had the value of an unreleased game system before 1.7.0 now has no game system;
its `data` is checked against the Flexible sheet layout. `gameSystem` and
`systemChecksum` may be sent with a save as for a character, with the same
answers: `409` `GAME_SYSTEM_CHANGED` for a sheet loaded before its system was
removed or updated, and `400` for a system the template was never on.

Send `updatedAt` exactly as `GET /api/character-templates/:id` gave it, and the
save is refused with **409 Conflict** (`code` `TEMPLATE_CHANGED`) if the
template has changed since, by someone else's save or your own from another
window. Nothing is written; load the template again and make the change on the
new version. Of two saves sent with the same `updatedAt`, only one goes
through. Leave `updatedAt` out and the save is made whatever changed in
between. A successful save returns the template with its new `updatedAt`.

### `DELETE /api/character-templates/:id/retired/:partId`

As `DELETE /api/characters/:id/retired/:partId`, for a template: whoever may edit the template may, and every value kept for the part goes. The answer is the template with its new `updatedAt`.

### `DELETE /api/character-templates/:id`

### Creating a character from a template

There is no dedicated endpoint. The client reads the template and posts its
`data`, `gameSystem` and `tokenImageUrl` to `POST /api/characters` — the
resulting character belongs to whoever made the request, not to the template's
author.

---

## Creature Endpoints

All creature endpoints are mounted under `/api/campaigns/:campaignId/creatures`.

**`imageUrl` on create and update** accepts a bare asset id, stored as `/api/assets/tokens/:id`, or
an asset's own `/api/assets/<kind>/:id` address, stored as sent. Anything else, an address on another
site included, answers `403`, as does an asset the GM may not read unless this campaign already uses
that exact address. An existing asset that is not a token picture (type `TOKEN`) answers `400` with
`The token image must be a token picture from the asset library.` Send `""` or `null` to clear it. Duplicating a creature stores a bare id it copies
as the full path, and refuses with the same `400` a creature stored before this rule whose picture is
not a token picture. Rows written before this normalisation may still hold a bare id, so clients should
tolerate both when reading.

### `GET /api/campaigns/:id/creatures`

List creature templates available in this campaign (SRD + campaign-specific custom creatures). GM only: a template carries the GM's notes, stat block and hit points.

**Query params:**
- `search` — Filter by name (case-insensitive partial match)
- `source` — Filter by `srd` or `custom`
- `cr` — Filter by challenge rating
- `gameSystem` — Filter by game system
- `limit` — Results per page (default: 50, max: 100)
- `offset` — Pagination offset (default: 0)

**Response:**
```json
{
  "creatures": [ ... ],
  "total": 325,
  "limit": 50,
  "offset": 0
}
```

---

### `GET /api/campaigns/:id/creatures/:creatureId`

Get a single creature template. GM only.

---

### `POST /api/campaigns/:id/creatures`

Create a new custom creature template (GM only).

**Request:**
```json
{
  "name": "Fire Elemental (Custom)",
  "statBlock": { "ac": 13, "hpMax": 102, ... },
  "challengeRating": "5",
  "creatureType": "elemental",
  "size": { "width": 2, "height": 2 },
  "disposition": "hostile",
  "displayMode": "pog"
}
```

`gameSystem` is optional: `FIFTH_EDITION`, `FANTASY_D20`, `HORROR_D100`, `null`, or the id of the installed package the campaign is on, enabled or disabled. Any other value, another installed package among them, answers `400` "Game system: CozyVTT does not support that game system."

---

### `PUT /api/campaigns/:id/creatures/:creatureId`

Update a custom creature template (GM only). Cannot edit SRD creatures — returns `403`.

Accepts any subset of the create fields; an empty body returns `400`.

---

### The `statBlock` object

One shape shared by every game system, with system-specific fields left optional.
Used by creature templates, token templates and map tokens alike. Validated on
every write — see [Stat block validation](#stat-block-validation).

| Field | Type | Notes |
|---|---|---|
| `ac` | number | Required. 0–99 |
| `speed` | string | Required |
| `abilities` | object | Required. `str`/`dex`/`con`/`int`/`wis`/`cha`, each 0–30, or 0–999 when `gameSystem` is `HORROR_D100`. Ability **scores** (5E's model; a Horror d100 creature keeps its characteristics here) |
| `hpMax`, `hitDice` | number, string | Optional |
| `attributeModifiers` | object | Optional. Same six keys, each −10 to +20. Ability **modifiers**, for systems that print modifiers instead of scores (Fantasy d20) |
| `challengeRating` | string | Optional, at most 10 characters; the server checks only the length. 5E's are `"0"`, `"1/8"`, `"1/4"`, `"1/2"` and `"1"` to `"30"`, and there this determines the proficiency bonus |
| `level` | number | Optional, −1 to 30. Creature level, for systems that rate by level rather than CR |
| `savingThrows` | object | Optional. Keys to **final totals**, each −50 to +50 |
| `skills` | object | Optional. Same shape as `savingThrows`, but up to 999 when `gameSystem` is `HORROR_D100` (its skills are percentages) |
| `proficiencies` | object | Optional. Why each total is what it is — see below |
| `gameSystem` | string | Optional. The system the stat block was written for; it sets the bounds on `abilities` and `skills` |
| `values` | object | Optional. A creature of an installed game system package: its parts by the ids of the package's `creatures` block. Taken only when `gameSystem` names a package the server holds that has the block, each value held to its part and anything else dropped; on any other stat block it answers `400` |

`savingThrows` and `skills` keys are **not enumerated**, because the stat block is
shared across systems: 5E uses the six ability keys (`str`…`cha`), Fantasy
d20 uses `fortitude`/`reflex`/`will`, and skills may be canonical camelCase
(`sleightOfHand`) or a custom name. Which keys are *offered* is a client concern.

**`proficiencies`** — all optional:

```json
{
  "proficiencies": {
    "bonusOverride": 4,
    "saves":  { "wis": "proficient" },
    "skills": { "perception": "expertise", "stealth": "custom" }
  }
}
```

- Levels are `"none"`, `"proficient"`, `"expertise"` or `"custom"`.
- `bonusOverride` (0–9) replaces the proficiency bonus that would be derived from
  Challenge Rating.
- `"custom"` marks a total that is set explicitly rather than derived.

The totals in `savingThrows` and `skills` remain the values that are displayed and
rolled; `proficiencies` records the reasoning behind them. **The whole object is
optional and stat blocks written before it existed are fully valid** — absent
metadata means the stored totals are taken as given.

### Stat block validation

Enforced on every creature, token, token-template and campaign-import write:

- Save and skill bonuses: integers, −50 to +50, at most 60 entries per record.
  The range is a cross-system backstop against absurd data, not a rules check —
  Fantasy d20 modifiers legitimately exceed +30 at high level, so a bound
  fitted to 5E would reject real creatures.
- Ability scores: integers 0–30. Attribute modifiers: −10 to +20.
- A stat block whose own `gameSystem` is `HORROR_D100` takes scores
  from 0 to 999 and skills from −50 to 999; its saves keep −50 to +50.
- Up to 20 unknown top-level keys are preserved, so older stat blocks survive a
  round trip; more than 20 answers `400`.
- The whole stat block, as stored, may be at most 64 KB (65,536 characters of
  JSON); a larger one answers `400`.

Failures return `400` with `{ "error": "Validation Error", "message": "..." }`.
For a creature or token template, `message` lists the problems, joined with
`; `, each naming the field it is about:
`Stat block traits 1 description can be at most 5,000 characters`. It names
the first 20 and ends `and N more` when there are more.
A campaign import applies the same limits but does not refuse: it cuts text and
lists over them down to them, leaves a stat block it cannot store off a token or
template, and leaves out a creature whose stat block it cannot store, saying so
in its `warnings` and `skipped`.

---

### `DELETE /api/campaigns/:id/creatures/:creatureId`

Delete a custom creature template (GM only). Cannot delete SRD creatures — returns `403`.

---

### `POST /api/campaigns/:id/creatures/:creatureId/duplicate`

Duplicate a creature of this campaign, or an SRD creature, as a new custom creature in this campaign (GM only); a creature of another campaign answers `404`. The duplicate gets `source: 'custom'` and ` (Custom)` appended to the name. Its stat block is checked as one sent to the create route: the duplicate holds what that check keeps, and one the check refuses, such as one stored before a check existed, is copied as it is stored, without `values`.

A creature that had the value of an unreleased game system before 1.7.0 now has no game system and is copied like any other.

**Response:** `201` with the new creature template.

---

### `GET /api/campaigns/:id/creatures/favorites/list`

List the current user's favorited creatures in this campaign. GM only, like the library it points into.

**Response:**
```json
{
  "favoriteIds": ["uuid-1", "uuid-2"],
  "creatures": [ ... ]
}
```

---

### `POST /api/campaigns/:id/creatures/:creatureId/favorite`

Toggle favorite for the current user in this campaign (GM only). If already favorited, removes the favorite; otherwise, adds it.

**Response:**
```json
{ "favorited": true }
```

---

### `GET /api/campaigns/:id/creatures/seed/status`

Check whether SRD creatures have been seeded, and whether you may run the import. Any campaign member can check.

**Response:**
```json
{
  "srdCount": 325,
  "customCount": 4,
  "seedInProgress": false,
  "canSeed": false,
  "lastSeed": null
}
```

`srdCount` counts the SRD creatures on the whole server, `customCount` the custom creatures this campaign's library shows, and `canSeed` is `true` for a platform administrator alone. `lastSeed` is how the last import that ended on this server did, for the administrator who started it, and `null` for anyone else: `{ "ok": true, "endedMsAgo": 1200, ... }` with the fields the import answers, or `{ "ok": false, "endedMsAgo": 1200, "message": "..." }`.

---

### `POST /api/campaigns/:id/creatures/seed`

Seed SRD creatures from Open5e. Administrators only: anyone else, a campaign's GM included, gets `403` with "Only an administrator can import the SRD creatures, because every campaign on this server shares them. Ask an administrator to import them." The campaign in the address plays no part, and the creatures appear in every campaign's library. Safe to call multiple times; existing SRD creatures are not duplicated. Returns `409` if seeding is already in progress, `503`, having written nothing, where something else has had what it needs for a minute, and `502`, having written nothing, when Open5e cannot be read, does not answer a page within 15 seconds, or answers something the import will not follow; the `message` says which. Your role is asked again once the creatures are written: if you are no administrator any more, the answer is that `403` and nothing is kept. A creature whose stat block the Creature Library would refuse is left out and counted in `rejected`. The import can take longer than a proxy waits, a minute for the bundled one. It goes on then, and the `seed/status` above says whether it still runs and how it ended.

SRD creatures stored before hit points were tracked are updated in place with `hpMax` and `hitDice`; only those missing keys are added, and custom creatures are never modified.

**Response:**
```json
{
  "message": "SRD creatures imported",
  "fetched": 322,
  "created": 0,
  "updated": 322,
  "skipped": 0,
  "alreadyExisted": 322,
  "rejected": 0
}
```

---

## Asset Endpoints

### `GET /api/assets`

List assets accessible to the authenticated user (Global + their own User scope + Campaign scope for their campaigns). In a campaign where you are a player or a spectator, its map pictures are left out except those you uploaded, those embedded in a plain text or Markdown handout the campaign's GM wrote or uploaded and shared with the campaign, and those the current map of a table you sit at shows you: this campaign's, or another of your campaigns' while the picture's uploader is a member of it too. The same pictures answer `404` when read.

A personal picture of someone else's that a campaign of yours uses is not listed, but `GET /api/assets/maps/:id` and `GET /api/assets/tokens/:id` serve it to you while you may see it there. For a player or a spectator that is a picture of the map the table is on, a character's, or a token's while they are sent the token, with the map or in the initiative order. The picture of a token they are not sent answers `404`.

**Query params:**
- `type` — filter by `MAP`, `TOKEN`, `AUDIO`, `AVATAR`, `DOCUMENT`. With no `type`, documents are left out: they have their own page in the app, and a rulebook does not belong among map thumbnails
- `scope` — filter by `GLOBAL`, `USER`, `CAMPAIGN`
- `search` — part of the asset's name, in any capitals. Tags are not searched
- `campaignId` — list one campaign's library. You must be a member or a platform admin (`403` otherwise)
- `page` — pagination page (default: 1)
- `limit` — items per page (default: 50, at most 100)

The newest upload comes first. There is no sort order to ask for. An
administrator can also send `uploadedBy`, a user id to list one person's
uploads or `none` to list the uploads of deleted accounts, and `usable=true`
to see only what they could put on a map. Anyone else's `uploadedBy` is
ignored.

Each asset carries a `canChange` boolean: whether the caller may delete it,
move it out of its scope, or rewrite it if it is a text or Markdown
document, by the rule those routes apply, so the client offers those
controls only then.

**Response:** the assets, shortened here, and the page they are on.

```json
{
  "assets": [
    {
      "id": "9a6c3e1f-4b2d-4d8e-b7a5-0c3f1e9d2b68",
      "type": "TOKEN",
      "scope": "USER",
      "uploadedById": "5f0c2a8e-3b1d-4c7a-9e2f-6a4b8d1c0e93",
      "campaignId": null,
      "filename": "b7e4d2c1-9a8f-4b3e-8d6c-2f1e0a9b8c7d.png",
      "originalName": "goblin.png",
      "mimeType": "image/png",
      "fileSize": 18432,
      "name": "Goblin",
      "description": null,
      "tags": [],
      "createdAt": "2025-02-01T10:00:00.000Z",
      "uploadedBy": { "id": "5f0c2a8e-3b1d-4c7a-9e2f-6a4b8d1c0e93", "displayName": "Ada Example" },
      "campaign": null,
      "canChange": true
    }
  ],
  "pagination": { "page": 1, "limit": 50, "total": 1, "totalPages": 1 }
}
```

---

### `POST /api/assets/upload`

Upload a new asset. Uses `multipart/form-data`.

**Form fields:**
- `file` — the file (required)
- `type` — `MAP`, `TOKEN`, `AUDIO`, `AVATAR` or `DOCUMENT` (required)
- `scope` — `GLOBAL`, `USER`, or `CAMPAIGN` (optional; `USER` when left out)
- `name` — display name, at most 200 characters (optional; the file's own name, cut to 200 characters, when left out)
- `description` — at most 1,000 characters (optional)
- `campaignId` — required when `scope` is `CAMPAIGN`
- `tags` — comma-separated list of tags, at most 50 of at most 50 characters each (optional)

A `name`, `description` or `tags` over its limit, or sent more than once, is refused with `400` and a message naming the field, and the file is not kept.

Whether you may place a file at that scope is asked again once it is stored. A GM who handed the role over while their file was on its way is answered `403`, one who has signed out `401`, and the file is not kept.

A request may carry at most 20 text fields. A field name is at most 100 bytes and has no `[` in it, and a field's value is at most 16 KB. The other upload routes share these limits: the campaign import and its preview, the Universal VTT import and a backup restore. A body that breaks them is refused with `400` and `error: "Upload Error"` (`"Invalid Backup"` on a restore), and so is one that is cut off or malformed, on every route but the restore. On those routes a file the server could not store answers the same way, with "Failed to save the uploaded file. Try again in a moment."; the reason is in the server log.

---

### `GET /api/assets/:id`

Get a single asset's metadata.

---

### `GET /api/assets/audio/:id`

Stream an audio file, with HTTP range requests supported so a browser can seek.

Read access is the shared `canReadAsset` rule: `GLOBAL` for anyone signed in,
`CAMPAIGN` for that campaign's members, `USER` for its uploader, **plus anyone
in a campaign that is currently playing this track** as its atmosphere, while
its uploader is a member of that campaign too. That
last clause is what lets a GM play a track from their personal library, since
the sound is fetched by each player's browser rather than relayed by the server.
It covers that one track and lasts only while it is set. Anyone else gets `404`,
not `403`.

The `Content-Type` comes from the file's validated extension, never from the
type declared at upload, and the response carries `X-Content-Type-Options:
nosniff`.

One byte range is served: `bytes=0-`, `bytes=1000-1999` or `bytes=-500` (the
last 500 bytes) answer `206` with `Content-Range`, and an end past the file is
cut to it. A range starting past the end answers `416` with
`Content-Range: bytes */<size>`. Several ranges, or a malformed header, are
ignored and the whole file is sent with `200`.

---

### `GET /api/assets/avatars/:userId`

Get the current avatar for a user. Returns the image file directly, or `404`
while the user's `avatarUrl` is null, whatever pictures are stored. Uploading
an avatar does not set `avatarUrl`; the web client sets it with
`PUT /api/users/:id` straight after the upload.

---

### `GET /api/assets/documents/:id`

Serve a document's file: a PDF, or the text of a `.txt` or `.md`. The reader
overlay and the "open in a new tab" link both use this URL.

Who may read it is one rule, `canReadAsset`, shared with the other routes that
serve an asset's file: a `GLOBAL` document is readable by everyone signed in; a
`USER` one by its uploader and by the members of any campaign it is shared
with; a `CAMPAIGN` one by that campaign's members. Anyone else gets `404`, not
`403`, so the reply cannot confirm the id exists.

The response is built not to be trusted by the browser. `Content-Type` comes
from the validated extension, never from the type the uploader declared;
Markdown and text are sent as `text/plain`, so nothing is ever rendered as
HTML; and the response carries `X-Content-Type-Options: nosniff` with a
`default-src 'none'; sandbox` Content-Security-Policy. Documents are stored
unchanged and the server never parses them.

A PDF is cached like any other asset, immutable under its id. Text and
Markdown are not, because they can be edited in place: they come back
`Cache-Control: private, no-cache` with an ETag that changes when the file
does, so a reader revalidates every time and gets a `304` when nothing has
changed.

---

### `POST /api/assets/documents`

Write a text or Markdown document without uploading a file.

**Body:**
- `name` *(required)* — up to 200 characters
- `format` *(required)* — `txt` or `md`
- `content` *(required)* — the text, up to 900 KB; must be UTF-8 plain text, with no NUL, DEL or other ASCII control character except tab, line feed, form feed and carriage return
- `scope` *(optional, default `USER`)* — `GLOBAL`, `USER` or `CAMPAIGN`
- `campaignId` — required when `scope` is `CAMPAIGN`
- `description` *(optional)*

Scope is decided by the same rule as an upload: `GLOBAL` needs a platform
admin or `globalAssetManager`, `CAMPAIGN` needs that campaign's GM. The result
is an ordinary asset of type `DOCUMENT`, and it counts against the upload
rate limit, since it creates a file on disk exactly as an upload does.

---

### `PUT /api/assets/documents/:id/content`

Replace the text of a `.txt` or `.md` document. **Whoever may delete it**:
for a campaign's own document, its uploader while still a member, the
campaign's GM, or a platform admin; for a global document, a platform admin or
its uploader while they still manage global assets; for a personal document,
its uploader or a platform admin. Anyone else gets `404`. A PDF answers `400`: only text and
Markdown can be edited in place. Takes `{ content }` under the same limits as
creation. Readers see the new text the next time they open it; there is no
live refresh. A document that changed hands while the save waited is judged as
it is by then. Saves of one document run one at a time. A save has 38 seconds
for its turn, for the server's disk, and for whoever else is changing the
document or a picture it names, such as the deletion of its campaign. One whose
file the disk has not written by then answers `500`, and one that still waits
for somebody `503`, before the bundled proxy stops waiting after 60 seconds;
another proxy may give up sooner. A `503` leaves the old text. So does a `500`,
unless the database failed once the new one was in place: read the document
again before you send it again.

---

### `PUT /api/assets/:id/picture`

Write a new picture over a picture drawn in CozyVTT, as **Save** in Mapmaker
does: a campaign map picture tagged `cozyvtt-drawn-map`. The asset keeps its
id, so every address naming it shows the new picture; no earlier version is
kept. **Only the GM of the asset's campaign**, a platform admin included in
the refusal (`403`). An asset the caller may not read answers `404`; any other
picture answers `400` with `Only a picture drawn in CozyVTT can be saved over.
Upload a new picture instead.` The multipart body carries one `file`, checked
as a map upload is (`MAX_MAP_SIZE_MB`, the type from its bytes, the picture
limits), and of the same format as the picture it replaces. A refused save
leaves the old picture as it was. Answers `{ asset, imageUrl }`, where
`imageUrl` is `/api/assets/maps/:id?v=<n>`, a version that changes on every
save: give it to the map with `PUT /api/campaigns/:id/maps/:mapId` so open
tables load the new picture. Counted against the upload rate limit. A picture
that was moved, or whose campaign has another GM, once the saves ahead of this
one are done is judged as it is by then. It has 38 seconds for all it waits for
and answers `500` or `503` after them, as for a document's text above.

---

### `DELETE /api/assets/:id`

Delete an asset and its files from disk.

Who may delete depends on the asset's scope:

| Scope | Who may delete |
|---|---|
| `GLOBAL` | A platform admin, or the uploader if they hold `globalAssetManager`. The permission covers your own global uploads — it does not let you remove another manager's |
| `USER` | The owner, or a platform admin |
| `CAMPAIGN` | Its GM, a platform admin, or the uploader while still a member of that campaign and while nothing but their own characters, the tokens they control and the documents they wrote uses it (otherwise 403: "A character template uses this asset, so only the campaign's GM can delete it" while a character template, which everyone on the instance is offered, uses it, whatever else does, and "Others in the campaign use this asset, so only the campaign's GM can delete it" for anything else) |

`globalAssetManager` is read from the database on each request rather than the
session, so revoking it takes effect immediately.

While a map, a token, a character, a character template, a creature, a token
template, a campaign's atmosphere track or the sound of one of a campaign's
times of day still uses the asset, or a text or Markdown document names it by
its address and its writer, the asset's uploader or a member of its campaign,
can read the asset now, the route
answers `409` with `code: "ASSET_IN_USE"` and a `usage` list, and deletes
nothing. Send `?force=true` to delete it anyway. The list holds what the caller
may see: an admin sees everything, anyone else sees only the
campaigns they are the GM of, their own characters, the tokens they control on
the map their table is on, shared character
templates, and documents of their own, global ones and those of campaigns they
run. Where something else uses the asset too, the answer does not say so. Where
only something else does, the list is one entry whose every field is null.
A document that someone is saving at that moment counts by the text it has.
Where the server's disk does not give that text within ten seconds, the answer
is `500` and nothing is deleted.

An uploader who does not run the campaign is answered with this `409` for what
is their own before the 403 above, which they get once they send `force=true`.

A delete that waited for another change of the asset is judged again by the
asset and your roles as they are by then, with `?force=true` too. A move
(`PATCH /api/assets/:id/scope`) and the two saves above are judged the same
way. One that found them changed five times in a row answers `409` with
`code: "ASSET_CHANGED"`, and changes nothing.

---

## Invitation Endpoints

### `GET /api/invitations`

List pending invitations for the authenticated user.

---

### `POST /api/invitations/:id/accept`

Accept a campaign invitation and optionally assign characters.

**Request:**
```json
{ "characterIds": ["c4a1e8f2-7b3d-4e9a-8c6f-1d2b5a7e9f30", "e9b2d4f6-0a1c-4b3e-9d5f-7a8c2e4b6d18"] }
```

Each character brought in loses a Horror d100 sheet's GM's Notes and every part a package marks for the GM only, and each such `number` part that has a `default` in the package is stored at that default, as `POST /api/characters/:id/assign` does.

---

### `POST /api/invitations/:id/decline`

Decline a campaign invitation. The first answer stored stands: a decline that
comes to an invitation accepted meanwhile answers `400` with `Invitation already
processed`, as an accept of one already declined does. An accept or a decline
whose invitation goes before the answer is stored gets `404` with `This
invitation was withdrawn, or its campaign was deleted.`

---

## User & Admin Endpoints

### `GET /api/users` *(Admin only)*

List all users on the platform.

---

### `POST /api/admin/users` *(Admin only)*

Create a new user account with a generated temporary password. The account is flagged
`mustChangePassword`, so that password can only be used to set a real one.

The address is trimmed and lowercased, and one holding `<` or `>` is refused with `400`.
`displayName` is checked as sign-up checks it (1 to 50 characters once invisible characters,
angle brackets and surrounding spaces are removed and it is put in Unicode NFC, or `400` with
the reason; the joiners and flag tags emoji and some scripts need are kept) and defaults to the
part of the address before `@`. An address already in use answers `409`.

**Request:**
```json
{
  "email": "newplayer@example.com",
  "displayName": "New Player",
  "platformRole": "USER"
}
```

**Response:**
```json
{
  "message": "User created. Sign-in details were emailed to newplayer@example.com.",
  "user": { "id": "…", "email": "newplayer@example.com", "…": "…" },
  "emailSent": true
}
```

`temporaryPassword` is included **only when `emailSent` is false** — that is, when SMTP is not configured or delivery failed and the admin has no other way to hand it over. When the welcome email went out, the password is withheld so the admin never holds a working credential for another account.

---

### `POST /api/admin/users/invite` *(Admin only)*

Invite a user by email. The account is created **without a usable password**; the emailed link is the only way in, and it expires in **7 days**. Nothing password-related is returned.

Requires SMTP — returns `503` when it isn't configured. If the email fails to send, the account is rolled back rather than left unreachable (`502`); where that fails too, the `502`'s `message` says that the account is still there, or, where a backup restore has replaced the database meanwhile, the answer is the `503` of a restore.

The address and display name are checked as for `POST /api/admin/users`: an address holding `<` or `>`, or a display name sign-up would refuse, answers `400`, and an address already in use answers `409`.

**Request:**
```json
{
  "email": "newplayer@example.com",
  "displayName": "New Player",
  "platformRole": "USER"
}
```

**Response:**
```json
{
  "message": "Invitation sent to newplayer@example.com",
  "user": { "id": "…", "email": "newplayer@example.com", "…": "…" },
  "expiresInDays": 7
}
```

The recipient opens `/accept-invite?token=…` and sets a password, which is completed through `POST /api/auth/reset-password` — invitations and resets share the same token machinery.

---

### `POST /api/admin/users/:id/resend-invite` *(Admin only)*

Issue a fresh invitation link, invalidating any outstanding one. Requires SMTP (`503` otherwise). Only for an account nobody has signed in to yet; one that has signed in is refused with `409`, and `POST /api/users/:id/send-reset-link` sends it a reset link instead. If the email cannot be sent, or the mail server has not taken it in ten seconds, both answer `502` with `Email Delivery Failed`, and the links sent before are void all the same.

**Response:**
```json
{
  "message": "Invitation resent to newplayer@example.com",
  "expiresInDays": 7
}
```

---

### `PUT /api/users/:id`

Update a user. Anyone may change their own `displayName`, `email`, `avatarUrl`
and `bio`; an admin may change anyone's, and only an admin may set
`platformRole`, `globalAssetManager` and `templateEditor` (403 otherwise).
Changing `platformRole` signs the user out everywhere, because the role is
carried in the session; it is written to the admins' activity log, and a user
made an admin has 7 days to set up two-factor authentication. Setting it to `USER` for the instance's only approved admin is
refused with `409` (an admin waiting for approval does not count). There is no approval field to set here.

`displayName` is cleaned as registration cleans it (invisible characters, angle
brackets and surrounding spaces removed, Unicode NFC) and must then be 1 to 50
characters of text; one left empty is refused with `400` "Display name is
required", and one that is too long or not text with `400` too.

`avatarUrl` must be `/api/assets/avatars/<id>` for the user being updated,
which is what the web client sets after uploading the picture, or `null` to
clear it. Anything else is refused with `400`. `null` also deletes the user's
avatar pictures, keeping any that a map, token or anything else still uses.

Changing **your own** `email` needs `currentPassword` in the same request (`400`
without it, `401` when it is wrong); an admin changing someone else's does not.
An account with no password confirms at the provider instead (see [Confirming
with the provider](#confirming-with-the-provider)). While the OpenID Connect
provider is set up with **Link existing accounts by email** on, only an admin
can change an address: anyone else changing their own gets `403` "Your email
address identifies you to the sign-in provider. Ask an administrator to change
it.", before the limit below counts it. The signed-in user's
`emailChangeAllowed` says beforehand whether this applies (see
[`GET /api/auth/me`](#get-apiauthme)).
A wrong one counts against 10 wrong passwords per 15 minutes for the account,
shared with `POST /api/auth/change-password` and `DELETE /api/auth/account`,
then `429` "Too many wrong passwords, please try again later". An address
another account has is refused with `400` "Email already in use".
Changing your own address is also limited to 5 attempts an hour for the
account, from every sign-in. A request counts once its display name and
avatar pass their checks and its `email` is a valid address other than yours
in any letter case: with the right password, a wrong one or none, and whether
or not the address is taken. The next is refused with `429` "You have tried to change your email
address 5 times in the last hour, the most this server allows. Please try
again later." and `Retry-After`, before the password is checked; the refusal
is not counted. Other profile changes do not count, and an admin changing
someone else's address is not limited.
When the address changes, any unused password-reset or invitation link for the
account stops working, and the old address is emailed a notice if the instance
has SMTP configured.

---

### `POST /api/users/:id/reset-password` *(Admin only)*

Generate a temporary password for a user. The account is flagged `mustChangePassword`, and **any
sessions the user currently has open are signed out** — otherwise they would keep browsing on the
old session and the forced change would only apply at their next login. Any reset or invitation
link the user has not used stops working, and a two-factor setup they had not finished ends;
two-factor sign-in that is on stays on. An admin naming their own id is refused with `400`: they
change their own password with `POST /api/auth/change-password`, which asks for the current one.

**Response:**
```json
{
  "message": "Password reset successfully",
  "temporaryPassword": "aB3d-Ef9h-Jk2m-Np4q",
  "mustChangePassword": true,
  "notice": "This temporary password will only be displayed once. The user will be required to change it on next login, and any active sessions have been signed out."
}
```

---

### `DELETE /api/users/:id` *(Admin only)*

Delete a user account. Their memberships, characters, notes and dice macros go with it, and so do their avatar and the personal uploads nothing names and no campaign shares (removed just after the answer is sent); their chat messages, dice rolls, drawings on maps, other uploads, published character templates, token templates and creatures stay with no owner, and whispers sent to them stay with their senders. A personal upload that only one campaign uses or shares, a campaign they were in, becomes that campaign's. A campaign they own passes to its sitting GM.

**409** while they sit in the GM seat of any campaign, whether or not they own it, or own a campaign whose GM seat is empty. The body lists each such campaign and its other members, so the admin can hand the GM seat over (`PUT /api/campaigns/:id/gm`, which an admin may call for any campaign) or delete the campaign, then try again. The instance's only approved admin is refused with `409` too, with no list:

```json
{
  "error": "Conflict",
  "message": "This user runs \"Friday Game\". Hand each one's GM seat to another member, or delete it, then delete the user.",
  "campaigns": [
    { "id": "…", "name": "Friday Game", "members": [{ "userId": "…", "displayName": "Bob", "role": "PLAYER" }] }
  ]
}
```

---

### `GET /api/users/:id/preferences`

Get the user's per-user appearance preferences (theme + font). Returns an empty object if the user has not customized any preferences yet — clients should fall back to the system defaults from `GET /api/auth/appearance`.

**Authorization:** users can fetch their own preferences; admins can fetch any user's.

**Response:**
```json
{
  "preferences": {
    "themeId": "obsidian-night",
    "fontId": "medieval",
    "customThemeColors": null
  }
}
```

---

### `PUT /api/users/:id/preferences`

Partial-merge update of the user's preferences. Send any subset of fields — the server merges them into the stored JSON blob.

**Authorization:** users can update their own preferences; admins can update any user's.

**Allowed fields:**
- `themeId` — one of the 16 preset theme ids (`cozy-default`, `obsidian-night`, etc.) or the sentinel `"custom"`
- `customThemeColors` — `{ primary, accent, background, text }`, each `#RRGGBB`, or `null` to clear. The server stores it whatever `themeId` is and does not require it for `"custom"`; the web client sends it with `"custom"`. Another key inside it is refused with `400`
- `fontId` — one of the 8 font ids (`default`, `medieval`, `elegant`, `modern`, `handwritten`, `clean`, `scholarly`, `gothic`)

**Request:**
```json
{
  "themeId": "obsidian-night",
  "fontId": "medieval"
}
```

**Response:**
```json
{
  "message": "Preferences updated successfully",
  "preferences": { "themeId": "obsidian-night", "fontId": "medieval" }
}
```

Unknown fields are stripped silently. Empty payloads are rejected with `400 Bad Request`.

---

### `GET /api/admin/stats` *(Admin only)*

Get platform statistics (user count, active campaigns, storage usage, etc.).

---

### `GET /api/admin/health` *(Admin only)*

Whether the database answers and the live-connection server is running, for the
**Status** card on the Admin Panel's **Dashboard** tab: `{ status, services: { api, database, websocket }, connections }`,
with `status` `healthy` only when every part is `ok`. Always `200`; the public
`GET /health` is the one for uptime monitors. The Status card no longer shows
`services.websocket` as its **WS** part, which is `ok` whenever the backend
runs: the browser checks live connections itself.

---

### `GET /api/admin/settings` *(Admin only)*

Get system configuration settings.

---

### `PUT /api/admin/settings` *(Admin only)*

Update system configuration settings.

`themeId` and `fontId` must name one of the app's themes (or `custom`) and
fonts, and `customThemeColors` is `{ primary, accent, background, text }` as
`#RRGGBB`, or `null` to clear it: the same rules as a user's own preferences.
The instance theme is painted for every visitor, the sign-in page included, so
anything else is refused with `400` and nothing is changed.

`customLogoUrl`, `customFaviconUrl` and `customMascotUrl` name a path this
instance serves, such as `/default-logo.png`. An address on another host is
refused with `400`: the app page allows images from its own origin only, and an
outside image would have every visitor's browser contact that host before they
sign in. Branding is changed by replacing the files in `frontend/public/` and
rebuilding.

The sender's role is read again as the settings are stored: one who is no
administrator by then is answered `403`, with nothing changed. A save that
waits for another is answered as any change that waits is.

---

### `GET /api/admin/backups` *(Admin only)*

List the instance backups in the backups folder, newest first.

---

### `POST /api/admin/backups` *(Admin only)*

Create a new backup: a ZIP holding a `pg_dump` of the database and every uploaded file.
When `DATABASE_URL` names a schema (`?schema=<name>`), the dump holds that schema alone.
Refused with `409` while a restore takes its upload or writes its safety backup, and with
`503` while the restore replaces the database. Backups are never deleted automatically.
Making one can take minutes, so your sign-in and role are asked again before the answer: `401` or
`403` for one who has lost either, and the backup stays in the list.

---

### `DELETE /api/admin/backups/:filename` *(Admin only)*

Delete a backup file.

---

### `POST /api/admin/backups/restore` *(Admin only)*

Restore the instance from a backup archive. **Destructive: it replaces the whole database**
(only the schema `DATABASE_URL` names, when it names one) and copies the archive's uploaded files over the existing ones. A backup of the database as
it was is written to the backup list first, and the response names it as `safetyBackup`.
Whoever asked is asked for their role and their sign-in again before that, and once more after it: one who is no
administrator any more gets `403`, one whose sign-in has ended, by signing out, a new password or its
30-day limit for example, gets `401` with `code: "NOT_SIGNED_IN"`, and nothing is replaced. Where that
cannot be asked, because something else has had their account for 18 seconds, too many changes wait
already or the server cannot read the sign-in within 5 seconds, the answer is `503`, or `429` when the changes waiting
are their own, each with `Retry-After: 5`, and nothing is replaced either. Every one of these messages
says that nothing was restored and, once the safety backup is made, that it is kept. The sign-in does not run out while
its restore is under way.

One restore runs at a time: a second sent while the first takes its upload or writes that
backup answers `409`. An administrator who is signed out before the database is replaced is
answered `401` with the database as it was; that backup, where it was written, stays in the list. A refused file answers `400` (not named `.zip`, not a ZIP archive,
more than 100,000 entries, a file name it cannot write, not a complete CozyVTT backup, a backup of a schema other than
the one `DATABASE_URL` names, or an upload that could not be read, such as one cut off) or `413` (over 4 GB, or
unpacking to more than 10 GiB), with the reason. While the database is being replaced,
live connections are closed and every other API request, a second restore included,
answers `503` with `Retry-After: 60` until the restore ends. A request from before that which was
still sending a file, fetching the SRD creatures or signing someone in, or whose change still waited for
what it needs, answers `503` with the same message, and nothing of it lands in the restored database; a
registration whose account was made by then answers as its section says. After a restore that failed
there is none, and such a request goes on.

A restore that fails answers `500`. With `error: "Restore Failed"` the database is as it was. With
`error: "Restore Incomplete"` the backup was loaded and a later step failed, or the load stopped without
saying how it ended, such as by losing its connection to the database, so the database may have been replaced.
The `message` says which, what to do, and which backup holds the database as it was.

---

### Game system packages *(Admin only)*

A game system package is one JSON file that describes a game system ([GAME_SYSTEM_PACKAGES.md](GAME_SYSTEM_PACKAGES.md)). These routes manage the packages an instance holds. Each change holds as soon as its route answers, with no restart: an imported package can be chosen for a new campaign or character at once, and [the two game system routes](#game-system-endpoints) list it and send its definition.

| Route | What it does |
|---|---|
| `GET /api/admin/game-systems` | Lists every game system: the three CozyVTT ships, then each imported package |
| `POST /api/admin/game-systems/preview` | Reads a package file and stores nothing |
| `POST /api/campaigns/import/game-system` | Takes a campaign archive (up to 500 MB, under the campaign import's address) and answers `{ "packageFile": "<text>" }`, the package file it carries, to preview and import as above. Stores nothing |
| `POST /api/admin/game-systems` | Imports a package |
| `PUT /api/admin/game-systems/:id` | Replaces an installed package with a new file of the same id |
| `GET /api/admin/game-systems/:id/restore` | What restoring the version the last update replaced would change, answered as a preview is. Stores nothing |
| `POST /api/admin/game-systems/:id/restore` | Puts that version back, as an update to it |
| `PATCH /api/admin/game-systems/:id` | Body `{ "enabled": true }` or `{ "enabled": false }`. A disabled package is no longer offered for new campaigns and characters; everything already on it keeps working |
| `GET /api/admin/game-systems/:id/removal` | What is on a package and what removing it would convert, as counts. Stores nothing |
| `DELETE /api/admin/game-systems/:id` | Removes a package; one something is on only with `{ "confirmId": "<its id>" }`, converting what is on it |

**The file.** Preview, import and update take `multipart/form-data` with the package in a part named `file`, at most 1 MB. The server reads it in memory and never writes it to disk. A file it refuses is answered with up to 50 `issues`, each a `path` (where in the file) and a `reason` (a sentence): as `400` on import and update, and as `200` with `"ok": false` on preview. One file per administrator is read at a time; another sent meanwhile answers `429`.

**A row.** The list, and the `system` of an import, update, restore or `PATCH`, look like this. A package's definition is never sent.

```json
{
  "id": "brine-and-bellows",
  "builtIn": false,
  "enabled": true,
  "name": "Brine & Bellows",
  "version": "1.0.0",
  "authors": ["The CozyVTT project"],
  "licenceName": "AGPL-3.0",
  "description": "A small game of harbour smiths who mend ships between storms.",
  "checksum": "9f2c…",
  "importedBy": { "id": "…", "displayName": "Admin" },
  "importedAt": "2026-11-13T10:00:00.000Z",
  "updatedAt": "2026-11-13T10:00:00.000Z",
  "counts": { "campaigns": 0, "characters": 0, "characterTemplates": 0, "creatures": 0 },
  "previousVersion": null
}
```

A system CozyVTT ships has `builtIn: true` and no name, version or checksum. It cannot be updated, disabled or removed: each answers `409` "This game system is part of CozyVTT and cannot be changed or removed."

**Import.** `201` with the row. `409` when a package of that id is installed ("A game system with this id is already installed. Update it instead.").

**Update.** The file's id must be the one in the address (`400` otherwise; `404` when nothing of that id is installed). The update brings every character and character template on the system to the new version in its transaction: a value the new version has no place for moves into the sheet's `retired` record (`data.retired`, read-only, which [the discard route](#delete-apicharactersidretiredpartid) empties) and its field is left empty. The answer carries `changes`: the parts of the sheet `added`, `removed`, `changed` (stored differently: another type, narrower number bounds, choices, columns or fixed rows taken away, and the like) and `widened` (taking more: wider number bounds, choices, stored columns or fixed rows added, and the like, where a value `retired` keeps comes back if it fits), and `retiredValues`, how many characters and templates had values moved and brought back. A part only the GM read that the new version opens starts empty, each character's value of it moved to `retired` as the GM's. Every creature template, token template and token whose stat block is labelled with the system keeps the `values` the new version takes and has the rest written into its notes, counted in `creatureValues`. It is refused with `409`, with the same report and nothing changed, only when a sheet's `retired` record would pass 1 MB. The definition an update replaces is kept, and `previousVersion` names it. The OpenAPI document lists every kind of change and answer.

**Restore.** `POST .../restore` takes no body and installs the kept definition through the same steps, rules and answers as an update, with "Game system restored"; the definition it replaces becomes the kept one, so a second restore goes forward again. `409` when the package was never updated, or its kept definition cannot be read.

**Preview.** `200` with `"ok": true` and a `summary`: the row's descriptive fields, the package's `startingSheets`, and `installed`, which is `null` unless a package of that id is installed. Then it gives the installed `version` and `checksum`, the `changes` and `retiredValues` an update would give, and `updateRefused` with its `refusal`.

**Remove.** A package nothing is on: `204`. Otherwise `409` with `counts` and nothing removed, unless the body is `{ "confirmId": "<the package's id>" }`: then its characters and templates become Flexible sheets, the GM-only parts of a character in a campaign become a personal note of its GM, its campaigns and creatures are left with no game system, all in one transaction, and the answer is `200` with `counts`. `GET .../removal` gives the same `counts` first, with `inUse` and `unreadable`. A sheet holding more than a Flexible sheet can keeps what fits, and the rest goes to another note of the campaign's GM, or onto further Flexible sheets of the same owner for a character in no campaign or a template; no sheet holds a removal back. A removal refused for an installed package that cannot be read answers `409`, and so does one that runs out of time; nothing changes in either case.

Your role is asked again as an import, an update, a restore, an enable or disable or a removal is made. If you are no administrator any more, the answer is `403` "You do not have permission to access this resource", with nothing changed and no counts.

An update, a restore, an enable or disable and a removal wait up to 3 seconds for anything still being saved that names the system, such as a campaign import in progress. If it has not finished they answer `409` "Something on this game system is being saved right now. Nothing was changed. Try again in a moment." An enable or a disable the database does not finish in 33 seconds, and a removal without `confirmId` not finished in 40, are answered the same way. An update or a restore not finished in 40 seconds answers `409` with a message of its own, and so does a removal with `confirmId`; `heaviestAccounts` then names up to ten accounts that hold the most on the package, when they could be counted, to one who still is an administrator; one who has signed out by then is answered `401`. Each statement of these waits at most 5 seconds for a row or a map something else holds; one that waits longer ends the change as something being saved does (`409` "Something on this game system is being saved right now. Nothing was changed. Try again in a moment."). Nothing is changed in any of these.

Every import, update, restore, enable, disable and removal is written to the activity log with the administrator, the package's id, its version and its checksum.

---

## Config Endpoint

### `GET /api/config`

Public. Returns the upload limits the server enforces, derived from the `MAX_<TYPE>_SIZE_MB` environment variables, and whether the instance can send email. The SPA reads these at runtime, so a changed limit takes effect when the backend next starts with it, with no frontend rebuild. Under Docker that is `docker compose up -d`: a plain restart keeps the environment the container was created with.

**Response:**
```json
{
  "uploadLimits": {
    "MAP": 52428800,
    "TOKEN": 5242880,
    "AUDIO": 20971520,
    "AVATAR": 2097152,
    "DOCUMENT": 52428800
  },
  "maxUploadBytes": 52428800,
  "smtp": { "configured": true }
}
```

Sizes are in bytes. `maxUploadBytes` is the largest configured limit — the cap applied while parsing an upload, before the asset type is known. See [Upload Size Limits](DEPLOYMENT.md#upload-size-limits) for the environment variables and the matching reverse-proxy setting.

`smtp.configured` is a bare boolean and deliberately nothing more — the host, port, username and TLS mode stay on the admin-only `GET /api/admin/config`. It exists so the campaign invite dialog can disable its "also email them" option on an instance with no mail server, which a campaign GM could not otherwise discover, since a GM is not necessarily a platform admin.

---

## Setup Endpoints

### `GET /api/setup/status`

Check whether the setup wizard has been completed. Public.

**Response:**
```json
{ "setupCompleted": false, "hasUsers": false, "needsSetup": true }
```

### `POST /api/setup/init`

Run the wizard: create the first administrator, apply the instance settings and mark setup complete, in one step, then sign the administrator in. Public, but it needs the setup token the backend printed in its log at start (or `SETUP_TOKEN`), as `setupToken` in the body; without it, or with the wrong one, the answer is `403 Forbidden` before the rest of the body is read. Once setup is complete, a call with the right token and a body that passes the administrator checks answers `400 Setup Already Completed`, and one whose body fails them answers `400 Validation Error`; without a token it still answers `403` first. Where the new administrator's account is deleted, or its password replaced, while they are being signed in, setup is complete and the answer is `401`, as for a wrong password. The full request and every answer are in the OpenAPI document.

---

## WebSocket Events

Described in one place rather than three:
[`backend/docs/WEBSOCKET_DOCUMENTATION.md`](../backend/docs/WEBSOCKET_DOCUMENTATION.md)
— the connection and authentication handshake, a worked example of the
token-movement flow, and a generated inventory of every event the server
listens for or emits.

## Error Responses

Most errors are JSON in this shape:

```json
{
  "error": "Short error title",
  "message": "Human-readable description of what went wrong."
}
```

Not all of them. The invitation routes (`/api/invitations/...`) send `message`
alone, except the `400` `Validation Error` for a malformed `characterIds` on
accept and the shared `401`, and the character check (`GET /api/characters/:id/validate`) answers with
`isValid` and a list of `errors`. Some errors add a `code` for a program to act on, such as
`PASSWORD_CHANGE_REQUIRED`, `MFA_ENROLMENT_REQUIRED`, `NOT_SIGNED_IN`, `SIGN_IN_EXPIRED` and `CONFIRM_WITH_PROVIDER`. Read the status code first, then `code` if there is
one, then `message`.

A `400` for a value of the wrong type or size is about the first problem found.
Where its `message` is no sentence of the route's own, it names the field in
words and says what it can be: `Name can be at most 200 characters`, or
`Lights 2 color must be text` for the second of a list. A field sent as
`dimRadius` is called "Dim radius" there. The live table's `error` and refused
acknowledgements say it the same way.

### Common HTTP Status Codes

| Code | Meaning |
|------|---------|
| `200` | Success |
| `201` | Created |
| `400` | Bad request — validation error; `message` contains details |
| `401` | Unauthenticated — no active session |
| `403` | Forbidden — insufficient permissions |
| `404` | Not found |
| `408` | The request's JSON did not all arrive within a minute, or was still arriving when the server needed the room; nothing was done with it |
| `409` | Conflict — e.g., email already in use |
| `413` | Too large: JSON over 1 MB, or an upload over its own limit on most upload routes |
| `429` | Rate limit exceeded, or too much of what you sent is not answered yet |
| `500` | Server error. `message` says what failed and what to do next: to try again, or to look first where a second try would make a second one, as a change that failed may have been made all the same. The server log has the reason |
| `502` | Upstream failure — e.g., an invitation email could not be delivered |
| `503` | Feature unavailable — e.g., an email-dependent endpoint with no SMTP configured, or an answer that could not be made just then, as of a map. Every endpoint also answers `503` with `Retry-After: 60` while a backup restore replaces the database |

### Password change required

Accounts an admin created, or whose password an admin reset, must set a new password before doing
anything else. Until they do, **every endpoint except the ones needed to change it** returns:

```json
{
  "error": "Password Change Required",
  "code": "PASSWORD_CHANGE_REQUIRED",
  "message": "You must set a new password before continuing."
}
```

Status `403`. Still reachable while in this state: `POST /api/auth/change-password`,
`POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/ping`, `GET /api/auth/appearance`, and
`GET /api/config`. WebSocket connections are refused on the same basis.

Clients should route on `code`, not the message — the web app redirects to its change-password screen
when it sees it.

### Two-factor authentication required for administrators

An administrator account must use two-factor authentication, unless only the OpenID Connect provider
can sign it in and **Leave two-factor authentication to the provider** is on: one connected to the
provider with no password, or any connected administrator while **Password sign-in** is off. Its
second factor is then the provider's. Any other administrator without it has 7 days to set it
up, given as `adminMfaDeadline` on the `user` that `GET /api/auth/me` and the sign-in replies return
(`null` for everyone else). The 7 days run from the latest of when the rule started on the instance,
the account's creation, its promotion to admin, an administrator's **Reset MFA** on it, and an invitation link
setting its password. Past the
deadline, every endpoint except `POST /api/auth/mfa/setup`, `POST /api/auth/mfa/verify`,
`POST /api/auth/change-password`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/ping`,
`GET /api/auth/appearance` and `GET /api/config` returns:

```json
{
  "error": "MFA Required",
  "code": "MFA_ENROLMENT_REQUIRED",
  "message": "Administrator accounts must use two-factor authentication. Set it up to continue."
}
```

Status `403`. The live-table connection is refused too: the handshake answers "Unauthorized" and
does not open one, and any `authenticate` on a connection opened before the deadline answers `error`
"Unauthorized" and closes it.
A script signed in as an administrator stops at the deadline until two-factor
authentication is set up on the account, and then has to send a code at every sign-in.

---

## Rate Limits

| Endpoint Group | Limit | Window | Counts |
|----------------|-------|--------|--------|
| Login, password reset, MFA changes | 5 wrong answers | 15 minutes | Wrong passwords, wrong codes and bad reset links only |
| Login, per account (from every address) | 10 wrong passwords | 1 hour | Wrong passwords only; each lock is noted in the admins' activity log |
| Two-factor code at sign-in | 5 wrong codes per address, and 5 per account | 15 minutes | Wrong codes and backup codes only |
| Checking the code when turning two-factor on | 5 failures | 15 minutes | Every answer that is not a success, but for a `429` and a `503` |
| Change password, delete account, change own email, make or change an API key, connect the sign-in provider, save the sign-in settings (per account) | 10 wrong passwords | 15 minutes | Wrong current passwords only |
| Change own email (per account) | 5 attempts | 1 hour | Every attempt to change your own address, whatever its answer; a refusal is not counted |
| Register | 10 requests | 1 hour | Every request |
| Forgot password | 5 requests | 15 minutes | Every request |
| File upload, a new typed document, Universal VTT map import (per user) | 30 requests | 1 minute | Every request |
| Campaign import, import preview, campaign export | 20 of each, per user | 1 hour | Every request but one refused for overlapping another; also one of the three at a time per user |
| Invitation emails (per GM) | 20 invitations that ask for an email | 1 hour | Invitations created with `sendEmail: true` on an instance with SMTP, whether or not the email goes out; a refused invitation is not counted |
| All the notes of a campaign you have left (per user) | 60 requests | 1 hour | Every request |
| General API | 300 requests | 1 minute | Every request |
| Dice rolls (WebSocket) | 50 rolls, and 200 | 1 second, and 1 minute | Every roll |
| Chat messages (WebSocket) | 50 messages, and 300 | 1 second, and 1 minute | Every message |
| Token drag frames (WebSocket) | 150 events | 1 second | Every event |
| Picking a token up, putting it down (WebSocket) | 30 events each | 1 second | Every event |

The **Counts** column matters. Where only wrong answers count, signing in
correctly never uses up the allowance, and neither does being refused: a
household sharing one address could otherwise lock itself out by logging in
normally. Correct passwords arriving together from one address all pass this
limit. Wrong passwords are also counted per account: 10 in an hour for one email,
from every address together, then that email is refused with 429 for an hour and
the admins' activity log gets a line; an email with no account is counted and
answered the same, and a new password (a reset link, an administrator's temporary
password or a password change) clears the account's count at once. That covers the password step of a sign-in only: the two-factor code step
(`POST /api/auth/mfa/verify-login`) keeps its own limit of 5 wrong codes per 15
minutes per address, and 5 per 15 minutes per account from any address, and it
too counts only wrong codes. Where every request counts, the success
is the thing being limited: sending a password-reset email, or creating an
account.

On top of the chat limit, a GM can switch on a cooldown of between 1 and 300
seconds between messages for their campaign; it is **off by default**, and a
message that was refused or could not be stored does not start it. The
WebSocket limits are counted per user, across every connection they have open,
and are set well above what a busy table sends. The other live table events have
limits of their own, listed in the WebSocket guide.

Every limit counted per address counts a client that connects over IPv6 by its
/56 network: every address that shares its first 56 bits shares one allowance.

The upload, campaign-archive and general-API limits are configurable with the
`ASSET_UPLOAD_RATE_LIMIT`, `CAMPAIGN_ARCHIVE_RATE_LIMIT` and
`RATE_LIMIT_MAX_REQUESTS` environment variables; the rest are fixed.

Rate limit responses return HTTP `429` with a `Retry-After` header giving the
seconds until the limit resets. Where only wrong answers count, a request that
has waited 15 seconds behind others still being checked answers `429` "Other
attempts are still being checked. Please try again in a moment." with
`Retry-After: 5`, and is not counted. The one-at-a-time refusals (a second campaign
import, preview or export while one of yours is running, and a second Universal
VTT map import while one is running) also answer `429`, with no `Retry-After`:
send the request again once the first has finished. So does a request past the 20 of
one user that may wait for a map or for a change of a token (see
[Map & Token Endpoints](#map--token-endpoints)), or for a character sheet or a
list of creatures (see [Character Endpoints](#character-endpoints)), and so does any request but a
`GET` that comes while too much of what its sender sent is not answered yet:
"You have too many changes waiting already. This one was not made: try again in
a moment." Each counts for the most it can take in the server's memory, and 40 KB
besides. A request counts for three times what its JSON takes once it is read and
twice its length, which is 8 to 14 bytes for a byte of ordinary text, sheets or
walls, and never for more than 28; a live event counts for 28 bytes for a byte of its
JSON, and the squares it names in its `cells` for 16 bytes each in place of theirs.
One user may have 32 MB of that under way, which is 2 to 4 MB of ordinary JSON
and 1.1 MB of the kind that takes the most (lists inside lists), and everybody
44 MB, with 8 MB besides for those who have no more than 1 MB. Changes sent one after another
never come to it. JSON is counted once it has arrived, before the server has
looked at who sent it, so until then it counts as that of the address it comes
from, and this refusal comes before the sign-in and
the route's own checks. Requests from somebody not signed in go on counting as
their address's, which may have 400 KB, in 4 MB kept for all who are not signed
in, and a JSON body of theirs over 12 KB is taken as an empty one. One that is
never answered, since whoever sent it hung up, counts for 28 seconds more.
A `GET` sent with JSON counts as well, and is refused
with "You have too many requests waiting already. Try again in a moment." Where
the sender's own have room left and everybody's together have none, the answer
is `503` in place of `429`: "The server has too many changes waiting already. This
one was not made: try again in a moment.", or for a `GET` "The server is busy with
other requests, so nothing was done. Try again in a moment." The WebSocket limits are not
HTTP responses: an event past its limit is dropped, or answered with one `error`
event, as the WebSocket guide lists.

One user's requests and live events use at most half of the server's connections
to its database at a time (five of ten), and everybody's together at most eight;
the rest are kept for signing in. Many slow requests sent at once wait for each other, and one
that has waited five seconds answers `503`. Send them one after another.
