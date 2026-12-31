# CozyVTT — Architecture

This document describes the system architecture, data models, and key design decisions in CozyVTT.

---

## Table of Contents

1. [High-Level Overview](#high-level-overview)
2. [Backend Architecture](#backend-architecture)
3. [Frontend Architecture](#frontend-architecture)
4. [Database Schema](#database-schema)
5. [Authentication & Authorization](#authentication--authorization)
6. [WebSocket Architecture](#websocket-architecture)
7. [File Storage](#file-storage)
8. [Game Systems Architecture](#game-systems-architecture)
9. [Key Design Decisions](#key-design-decisions)

---

## High-Level Overview

CozyVTT is a monorepo containing a Node.js/Express API backend and a React SPA frontend. The backend serves the REST API, the Socket.io live connection and the uploaded files; it does not serve the built frontend. In production the Docker stack (`docker-compose.yml`) runs four containers on one internal network: `nginx` is the only one with published ports, it sends `/api/`, `/socket.io/` and `/health` to `backend` and everything else to `frontend`, which serves the built SPA, and `database` is PostgreSQL, which publishes no port and which only the backend connects to. Without Docker, a host nginx does the public `nginx` container's job and serves `frontend/dist` itself (the deployment guide's manual install). In development, a Vite dev server runs separately and proxies API/WebSocket traffic to the backend.

```mermaid
graph TB
    Browser["Browser Client"]

    subgraph Production["Production (Docker Compose)"]
        Nginx["nginx :80 / :443\nthe only published ports"]
        Frontend["frontend\nnginx serving frontend/dist"]
        Backend["backend\nExpress + Socket.io :4000"]
        Nginx -- "/api/, /socket.io/ and /health" --> Backend
        Nginx -- "everything else" --> Frontend
    end

    subgraph Development["Development (two processes)"]
        ViteDev["Vite Dev Server :3000"]
        BackendDev["Express Server :4000"]
        ViteDev -- proxies /api/* --> BackendDev
        ViteDev -- "proxies /socket.io (WebSocket)" --> BackendDev
    end

    subgraph Data["Data Layer"]
        Postgres["database\nPostgreSQL 15"]
        Uploads["uploads/\n(filesystem)"]
    end

    Browser -- "HTTP / WS" --> Nginx
    Backend -- "Prisma ORM, through pg" --> Postgres
    Backend -- "read/write" --> Uploads
```

### The bundled nginx

The Docker production stack (`docker-compose.yml`) puts two nginx servers in front of the backend. The `nginx` service is the public entry: it sends `/api/`, `/socket.io/` and `/health` to the backend and everything else to the `frontend` container, whose own nginx serves the built SPA with the page's security headers (`frontend/nginx.conf`, `frontend/security-headers.conf`). The public one is CozyVTT's proxy image, nginx with the first three files of `nginx/` copied in (`nginx/Dockerfile`), beside two folders it reads from the server:

| File | What it does |
|---|---|
| `nginx.conf` | A template the image's entrypoint renders (only the variables in `NGINX_ENVSUBST_FILTER`): body size, compression, resolver, which addresses are believed about the visitor's address and protocol, the plain-HTTP server, and last `include /etc/nginx/cozyvtt.d/*.conf` |
| `locations.conf` | The proxying rules, included by the plain-HTTP server and by the HTTPS server a self-hoster writes from the deployment guide's example |
| `trusted-proxies.envsh` | Sourced by the entrypoint before it renders the template: turns `NGINX_TRUSTED_PROXIES` from `.env` into `set_real_ip_from` lines and the `geo` list that decides whether `X-Forwarded-Proto` is believed |
| `conf.d/` | The self-hoster's own files, HTTPS among them, mounted at `/etc/nginx/cozyvtt.d`; git ignores all but its README |
| `certs/` | Their certificates; git ignores them |

The first three are in the image, so a change to one is a changed image, and Compose recreates a container whose image changed: an upgrade serves the new settings with no step of its own. The image is built from those three files alone (`nginx/.dockerignore` admits nothing else), so nothing in `conf.d/` or `certs/` reaches a builder or an image; `backend/src/__tests__/keepInStep.test.ts` holds the Dockerfile and that list to each other and the compose file to mounting no file over them, and CI plants a file in each folder and fails if the image holds it. A self-hoster who needs their own copy of one of the three mounts it over the image's path in `docker-compose.override.yml`; the override example gives the three mounts commented out, `scripts/nginx-check.py` starts nginx with a marked copy mounted at each, and its tests hold the deployment guide's block to the example's. Because nothing but `certs/` and `conf.d/` is read from the folder, the stack also runs from a folder holding only `docker-compose.yml` and `.env`, which is the install without a copy of the repository; CI starts the smoke-test stack from such a folder.

### The containers

Every service in `docker-compose.yml` runs with `no-new-privileges`, drops every Linux capability (`cap_drop: ALL`) and gets back only those its start needs as root (`cap_add`):

| Service | `cap_add` | What uses them | Filesystem |
|---|---|---|---|
| `database` | `CHOWN`, `DAC_READ_SEARCH`, `SETUID`, `SETGID` | The image's start script, which gives the data folder to the postgres user, looks inside it and switches to that user; PostgreSQL runs with none | Writable; the data is on the `postgres_data` volume |
| `backend` | `CHOWN`, `DAC_READ_SEARCH`, `FOWNER`, `SETUID`, `SETGID` | `scripts/start.sh`, which gives the `uploads`, `logs` and `backups` folders to `appuser`, makes `backups` its alone (mode 700) and switches to `appuser` through `su-exec`; the backend runs with none | Read-only; it writes only to those three bind-mounted folders and to `/tmp`, the `backend_tmp` volume |
| `frontend` | `CHOWN`, `SETUID`, `SETGID`, `NET_BIND_SERVICE` | nginx's master process, which gives its scratch folders to the nginx user, listens on port 80 and starts its workers as that user | Read-only; `/run`, `/var/cache/nginx` and `/tmp` are held in memory (`tmpfs`) |
| `nginx` | As `frontend`, and `DAC_READ_SEARCH` | The same, on ports 80 and 443, and reading a file only its owner may read, such as a TLS key in `nginx/certs` | Read-only; `/run`, `/tmp` and `/etc/nginx/conf.d` (where the entrypoint renders `nginx.conf`) in memory, and `/var/cache/nginx`, where bodies too large to hold in memory wait, on the `nginx_temp` volume |

The two volumes keep large scratch files out of memory, where they would count against the container's memory limit (`BACKEND_MEMORY_LIMIT` for the backend, 768 MB when unset; 64 MB for nginx). Root in the backend container cannot write `appuser`'s files without first taking them over, so a command run there runs as `appuser` (`docker compose exec -u appuser backend ...`). Once `start.sh` runs as `appuser`, it removes any folder a stopped backup or restore left in `/tmp` (see File Storage), waits for the database, and applies the migrations with `./node_modules/.bin/prisma migrate deploy`, the project's own Prisma, since `npx` writes to the home folder, which is read-only. Then it starts `node dist/server.js`.

---

## Backend Architecture

### Layer Structure

```
src/
├── server.ts          Entry point: reads the .env in its working directory (backend/.env in
│                      development) first, through config/loadEnvFile.ts, then builds the
│                      app, attaches Socket.io, converts any stored Horror d100 sheet still in
│                      the shape before 1.7.0 (legacy/storedHorrorD100Sheets.ts), starts listening
├── app.ts             createApp: every middleware, gate, router and error handler, in
│                      order; the integration tests build their app with it too
├── config/            Configuration loading (env vars, validation); prismaClient.ts makes every
│                      Prisma client (see Database Schema), database.ts holds the app's shared one,
│                      sharedPool.ts shares the database connections out between people
├── middleware/
│   ├── auth.ts        Session-cookie authentication: requireAuth, requireAdmin, requireRole
│   ├── rbac.ts        Campaign roles: loadCampaignMembership, requireGM, requireGMOrPlayer
│   │                  and requireCampaignMember, read from the database for the route's
│   │                  :campaignId, never from the request body
│   ├── compose.ts     The guards routes actually use, composed: authenticated, adminOnly,
│   │                  campaignMember, campaignGM
│   ├── setup.ts       The setup gate: everything but /api/setup and /health is refused
│   │                  until setup has run; asks the database only until it hears it has
│   ├── passwordChange.ts  Gates every route until an admin-issued password is replaced
│   ├── apiKeys.ts         Personal API keys: the session skipped for a key request, the key checked and
│   │                      made its owner's, and the route gate held to the key's permissions
│   │                      (services/apiKeyPermissions.ts)
│   ├── adminMfa.ts        Gates an administrator without MFA past their deadline (services/adminMfaPolicy.ts);
│   │                      re-reads the admin's role on every request
│   ├── securityHeaders.ts The security headers (helmet) of every answer, Express's and Socket.io's
│   ├── originCheck.ts     Refuses a change a browser sent from another site (HTTP and the socket handshake)
│   ├── restoreGate.ts     Refuses API requests while a backup restore replaces the database
│   ├── bodyParsers.ts     JSON body parsing and its 1 MB limit (a form-encoded body is not read), shared with the test app
│   ├── itsSenders.ts      Counts what a request has the server do as its sender's work (utils/whoseWork.ts)
│   ├── route.ts           Wraps every route's handler: a Refused (utils/refused.ts) is sent as its answer, and
│   │                      anything else is logged and answered 500, or 503 where the server was only busy
│   ├── oneAfterAnother.ts Runs a member's requests worked out from a whole map one after another
│   ├── stillAllowed.ts    Whether a request's sender may still send it once it has waited: one question, thrown or answered
│   ├── withSheetInHand.ts Runs what has a whole character sheet in hand in one of a few places for that
│   ├── bodiesArriving.ts  Counts the JSON bodies still arriving, and gives up the longest of them where there is no room
│   ├── changesUnderWay.ts Counts what a request was sent with once it is read, and refuses one where its sender, or everybody, has too much under way
│   ├── nulCharacter.ts    Refuses a request holding U+0000, which PostgreSQL cannot store, in its body or address,
│   │                      and an upload's form once it is read (validators/nulCharacter.ts)
│   ├── errorHandler.ts    The JSON error answer for anything a route did not catch
│   ├── failureLimiter.ts  The limiter on wrong passwords, codes and reset links: counts only
│   │                      wrong answers, per address (an IPv6 address by its /56 network)
│   │                      unless it is given another key, such as the account
│   ├── authLimiters.ts    The per-account sign-in limit and the signed-in password-check limit
│   ├── emailChangeLimiter.ts  How many times an hour an account may try to change its own email address
│   ├── hashingPerAddress.ts  At most two requests that hash a password running at once from one address
│   ├── invitationEmailLimiter.ts  How many invitation emails a GM may have the instance send
│   ├── leftNotesDownloadLimiter.ts  How often a user may download all the notes of a campaign they have left
│   ├── campaignArchiveLimits.ts  Per-user hourly limits on previewing, importing
│   │                  and exporting campaign archives, one archive at a time, which the
│   │                  Universal VTT map export shares (the other HTTP limiters are
│   │                  declared beside their routes, and the general /api limiter in app.ts)
│   ├── downloadOnly.ts    Refuses an export the browser is loading as part of a page
│   │                  (Sec-Fetch-Dest), so a page cannot have the server build archives
│   ├── fileValidation.ts  Content check: an upload must be a type its asset kind allows
│   └── upload.ts      Multer configuration
├── routes/            HTTP route handlers
│   ├── auth.ts        Sign-in, sign-out, registration, password reset and change, MFA,
│   │                  account deletion
│   ├── openid.ts      Signing in through an OpenID Connect provider (/api/auth/openid): the
│   │                  sign-in and its callback, confirming a change, connecting an account
│   ├── apiKeys.ts     Personal API keys (/api/api-keys): list, make, change, regenerate, revoke
│   ├── users.ts       A user's profile and preferences (their own, or anyone's for an
│   │                  admin); the user list, deletion and reset actions are admin only
│   ├── campaigns.ts   Campaign CRUD + membership
│   ├── campaignMacros.ts Saved dice macros per campaign
│   ├── leftCampaigns.ts A former member's own notes and macros (removed, or left), read only
│   ├── campaignDocuments.ts Documents shared with a campaign
│   ├── characters.ts  Character CRUD + assignment
│   ├── characterTemplates.ts Character templates every user can read and copy
│   ├── gameSystems.ts The game systems a campaign or character may choose, and an installed
│   │                  package's definition (/api/game-systems)
│   ├── maps.ts        Map and token management
│   ├── creatures.ts   Creature template CRUD, SRD seeding, favorites
│   ├── tokenTemplates.ts A campaign's token templates (GM only), copied between campaigns
│   ├── assets.ts      File upload and retrieval
│   ├── invitations.ts Campaign invitation lifecycle
│   ├── setup.ts       First-run setup wizard; asks for the setup token (services/setupToken.ts)
│   │                  and runs services/setup.ts, one transaction for the first admin and the settings
│   ├── config.ts      Public client config (upload limits, whether the instance can send email)
│   ├── admin.ts       Admin: stats, health, settings, accounts, activity log, SMTP test,
│   │                  backups and restore
│   ├── adminStorage.ts Admin: files in the uploads folder that no asset names
│   ├── adminSignIn.ts Admin: how people sign in, the OpenID Connect provider's settings and
│   │                  Autopopulate (/api/admin/sign-in)
│   └── adminGameSystems.ts Admin: list, preview, import, update, enable, disable and
│                      remove game system packages (services/installedGameSystems.ts)
├── services/          Business logic (called by routes and WebSocket handlers)
│                      builtInSystems.ts inserts the row of each built-in game system that
│                      has none, before the server listens; openid/ talks to the OpenID
│                      Connect provider and finds or makes the account it signs in;
│                      confirmIdentity.ts confirms a change with a password or the provider
├── validators/        Zod validation schemas (one per domain, incl. game-systems/)
├── websocket/
│   ├── index.ts       initializeWebSocket: the Socket.io server, the Express session
│   │                  shared with it, and the security headers of its answers
│   ├── handshake.ts   Who may open a connection, asked before it opens: the origin
│   │                  check, the sign-in, and how many one account has open
│   ├── messagesArriving.ts  Counts the messages that have not all come, and ends the
│   │                  connection that has kept one longest where there is no room
│   ├── events.ts      Connection orchestrator: auth, disconnect, ping, and
│   │                  registration of every per-domain handler module
│   ├── shared.ts      Rate limiters and the per-user socket ceilings, each
│   │                  socket's budget of events a second, the Token shape, fog helpers
│   ├── outgoingQueue.ts  What waits to be sent to each connection and each
│   │                  account, the bounds on it, and the newest whole state
│   ├── messagesUnderWay.ts  Counts each live message until its handler is done with it
│   ├── mapAccess.ts   Whether a member may act on the map an event names, asked before
│   │                  the event waits for that map; and who its sender is by the
│   │                  time it is made: their role, and whether they are signed in
│   ├── ack.ts         The answer to an event sent with an acknowledgement:
│   │                  { ok: true, ... } or { ok: false, error }
│   ├── auth.ts        The sign-in of a connection + campaign-membership authentication
│   ├── utils.ts       System-message / broadcast helpers
│   ├── signInSweep.ts Ends connections whose sign-in has ended, on a timer
│   ├── initiativeState.ts  Each campaign's combat order and round, kept in memory
│   ├── memberDepartures.ts  Why a member left or was removed, kept in memory for a
│   │                  minute, so a connection joining or reconnecting then is told why
│   ├── tokenRolls.ts  Who hears a roll the GM makes from a token, and keeps it
│   ├── opId.ts        The id a page attaches to a wall, light or drawing edit, echoed back so it
│   │                  can tell its own edit from anyone else's
│   └── handlers/      One module per domain: tokens, dice, chat, spirit,
│                      vibe, maps, atmosphere, characters, initiative,
│                      walls, fog, lights, exploration, pings, drawings
├── utils/
│   ├── rules/            Game-system rules: fifthEdition, fantasyD20, horrorD100, initiative and hitPoints
│   │                  (damage taken from temporary hit points first; grantTemporaryHitPoints, where
│   │                  temporary hit points never add together and a sheet that keeps none gets none),
│   │                  and systemRules (what each system answers about its sheet: the name field,
│   │                  the GM-only fields, hit points, hit dice, initiative), and mapGrid (how a map is
│   │                  laid out, and its scale), and hexPlaces (where the hexes of a map are, which a
│   │                  token covers and where one is free, with the table markedRuns it marks), and
│   │                  clearPlaces (the same question on a map of squares or with no grid),
│   │                  each byte-identical with the client's utils/rules/ (held by rules/__tests__)
│   ├── dice-parser.ts    Dice expression parser and roller (shared, byte-identical with the client)
│   ├── formula.ts        Formula parser and evaluator (shared, byte-identical with the client; see Formulas)
│   ├── spirit-layer.ts   Spirit-layer + dynamic-lighting token filtering
│   ├── visibilityRule.ts What a viewer makes out of a point (shared, see Vision model)
│   ├── litGround.ts      Whether what a light reaches is ground a token looks out on
│   ├── pointInSight.ts   Whether a point is in a polygon asked about many: isPointVisible's
│   │                     answer, from the few sides that pass the point's height
│   ├── outline.ts        Such a polygon as it is kept: its corners as two lists of numbers
│   ├── arrivals.ts       What has not all come yet, by whose it is, and which is given up where there is no room
│   ├── inSteps.ts        Long work done a step at a time, one long piece in the process, with
│   │                     the thread given back in between
│   ├── campaignLine.ts   The line those long pieces wait in, whoever has had least of it first
│   ├── longWork.ts       How many of them may be read, and wait with what they have read, and the
│   │                     rest begun again once there is room (over places.ts: people by turns)
│   ├── underWay.ts       How much the server has been sent and is not done with, by person and in all
│   ├── whoseWork.ts      Whose request or event the running code is for, which database it came to and whether it has
│   │                     begun something: they go with it through what it awaits
│   ├── keptInBytes.ts    What is kept to be used again, up to so many bytes, the oldest let go first
│   ├── tokenCentre.ts    The point a token sees from and is seen at, and where it fits on a map (shared)
│   ├── storedGeometry.ts Where a stored wall or light is, and how far a light or darkvision reaches (shared)
│   ├── raycasting.ts     Line-of-sight polygons (shared, byte-identical with the client)
│   ├── spatialIndex.ts   The walls near a point, on maps with many (shared)
│   ├── styleAllowlists.ts CSS-bound values the server accepts and the client re-checks (shared)
│   ├── asset-urls.ts     Asset URL normalization
│   ├── fileUtils.ts      Upload paths + MAX_*_SIZE_MB limit resolution
│   ├── sharpInput.ts     The only module that imports sharp: PNG, JPEG, WebP and GIF
│   │                     readers only (see Decoding pictures)
│   ├── thumbnails.ts     Map and token thumbnails, through sharpInput.ts, one at a time; not of a
│   │                     picture that takes too much memory (pictureUnpacked.ts)
│   ├── rowsAtOnce.ts     Reads the rows of a large column a few at a time, by how large each is
│   ├── answerInPieces.ts Sends a long list as JSON, each piece once its reader has room for it
│   ├── tokensHeld.ts     How much the tokens of one map may hold together, and what fits
│   ├── tokensInBrief.ts  Asks many maps' tokens whose they are and what picture they have,
│   │                     without reading them whole
│   ├── zipWriter.ts      Writes a backup or a campaign export ZIP, streamed, over yazl
│   ├── archive.ts        Reads a backup or campaign archive safely over yauzl (paths, entry and size caps)
│   ├── mapTokens.ts      withMapsLocked: a map's JSON columns written under its advisory lock,
│   │                     and its pages told in the same turn; tellInMapTurn: only the telling;
│   │                     positionOnMap: the position a map takes, by its grid type and size
│   ├── tokenMask.ts      What a player is sent of a token (shared)
│   ├── drawingRules.ts   Who may draw and erase, and who is sent a drawing (shared)
│   ├── totp.ts           Authenticator codes through otplib, each accepted once (see MFA)
│   ├── throttle.ts       Paces live drags: the first call at once, the last one after the
│   │                     wait, timed on a clock that cannot be set back
│   ├── serialQueue.ts    Work run one piece at a time across the server (the UVTT queue)
│   ├── backgroundWork.ts Work started without its request or event waiting for it (a map
│   │                     re-sent after a token change, explored ground written, a log line,
│   │                     the sign-in session cap, a reset link and its email), counted until
│   │                     it ends; a shutdown and the end of every test file let it finish
│   │                     before they close the database
│   ├── gmNotes.ts        Keeps a sheet's GM-only fields to its campaign's GM
│   ├── proxyLimits.ts    Proxy body-cap parsing and startup warnings
│   ├── byteRange.ts      HTTP Range header reading for audio streaming
│   ├── shutdown.ts       SIGTERM/SIGINT: stop taking requests, let an Admin Panel backup or
│   │                     restore finish (up to 10 minutes, services/backupsInProgress.ts,
│   │                     services/restoreState.ts), a deleted account's file removal
│   │                     (up to 4 seconds) and the background work (up to 2 seconds),
│   │                     close sockets, database and session store, then exit; an error nothing caught is
│   │                     logged before the process exits 1
│   └── logger.ts         Winston logger configuration
├── game-systems/      GameSystem and the three supported systems (index.ts), and
│                      registry.ts: one entry for each system, and one for no system, holding
│                      what the server knows of it (its rules from utils/rules/systemRules.ts,
│                      the sheet schema, the starter templates, the conversion of sheets an
│                      older version stored, the move of fields from before 1.3.0, and what a
│                      sheet of the system looks like with no system recorded, in
│                      sheetShapes.ts), which validation, templates, GM's Notes, the table's
│                      handlers and the character scripts ask
├── legacy/            The one place the values older versions stored and sent are read:
│                      gameSystemAliases.ts maps each old game system, and the GM's old role,
│                      message type, drawing audience and archive share, to its value since
│                      1.7.0, for every route, socket payload, archive, stat block and script
│                      that takes one; the browser holds the same file. horrorD100Sheet.ts
│                      converts a Horror d100 sheet from the shape before 1.7.0 into the one
│                      rebuilt on the open d100 rules, keyed on its content, keeping the old
│                      values in the sheet's `converted` record. It cannot tell systems apart,
│                      so sheetConversion.ts hands it only the sheets of characters and
│                      templates whose system is Horror d100 (a Flexible sheet keeps any key):
│                      every sheet a route is sent, and every stored sheet the server answers
│                      or reads, converted in memory with nothing written. A `converted` record
│                      is written only by the conversion of a stored old row, by the conversion
│                      of an old sheet a character is created with, or from the body that
│                      creates a character; an update keeps the stored one or none. A
│                      template takes none from a request; one an older version stored
│                      keeps the record of its own conversion, through every save.
│                      storedHorrorD100Sheets.ts converts every stored one, one row a
│                      transaction under `FOR UPDATE`, before the server listens, skipping
│                      in SQL a row that carries its record; an advisory lock lets one run
│                      convert at a time, waited for a minute at most;
│                      horrorD100OldSheet.schema.ts
│                      describes that old shape, which nothing saves; __fixtures__/ holds old sheets
├── scripts/           One-off data scripts: sheet and asset migrations, creature seeding
└── types/             Shared TypeScript interfaces
```

Real-time gameplay logic lives in the per-domain `websocket/handlers/*` modules; each exports a `registerXxxHandlers(io, socket)` called once per connection so per-connection state (throttles, rate-limit buckets) is preserved. `events.ts` is a thin orchestrator that wires them together.

### Request Flow

`createApp` (`app.ts`) mounts everything in the order a request meets it:

1. `trust proxy` set to one hop (the bundled nginx), so the limiters read the visitor's address and the cookie is marked Secure over HTTPS
2. The security headers (`securityHeaders.ts`), then CORS for `CORS_ORIGIN`
3. `originCheck`: a change a browser sent from another site is refused
4. `bodyParsers`: JSON up to 1 MB, 408 for one that has not arrived within a minute (`BODY_ARRIVES`) or is given up for others' sake while it arrives (`bodiesArriving.ts`), and an empty body for a request that sent none. `countBodyRead` (`changesUnderWay.ts`): 429 for one there is no room for, by its length. Then `refuseNulCharacters` (`nulCharacter.ts`): 400 for a body, key, path or query string holding U+0000, which PostgreSQL cannot store in text or jsonb, a password field of the routes that read one (`PASSWORD_FIELDS`) excepted. The upload routes run it again once their form is read, and the live table refuses such an event in `events.ts` (`socket.use`); a campaign archive's text is imported without the character
5. On `/api`, the restore gate (`restoreGate.ts`), ahead of the session lookup
6. `noteSignInRead` (`stillAllowed.ts`), which notes when the sign-in was looked up, for a change that waits and asks again, then the session (`express-session` over the PostgreSQL store), skipped for a request that sends `X-API-Key` (`skipSessionForApiKeys`)
7. The setup gate, which lets only `/health` and `/api/setup` through until setup has run
8. `GET /health`, answered here, with no rate limit
9. On `/api`, the general rate limiter (`RATE_LIMIT_MAX_REQUESTS` a minute per address, 300 by default; express-rate-limit counts an IPv6 address by its /56 network)
10. On `/api`, the API key check (`authenticateApiKey`): a request with `X-API-Key` becomes the key's owner, on a session that is never stored, or is refused. Then `countAsItsSenders` (`itsSenders.ts`): what the server does for the request from here is its sender's work, who has a part of the connections to the database
11. On `/api`, the password-change gate, then the administrator MFA gate, then `countChangesUnderWay`, which counts the request as its sender's from here until it is answered
12. The routers: setup, config, auth, users, admin (with storage and game system packages), game systems, campaigns (with macros and documents), characters, character templates, invitations, API keys, assets, and the maps, creatures and token templates nested under `/api/campaigns/:campaignId`
13. A JSON 404 for anything no router answered, then `errorHandler`: 413 for a body over the limit and 400 for one that is not valid JSON, and a JSON 500 for anything else a route throws or a promise it returns rejects with, Error or not; when the answer has already started, it logs the error and leaves Express to end the connection

Inside a router, each route names its own guards (`middleware/compose.ts`; the admin router mounts its two for every route) and any limiter of its own, then checks its body with Zod.

```mermaid
sequenceDiagram
    participant C as Client
    participant M as App middleware
    participant R as Route Handler
    participant S as Service
    participant DB as Prisma / PostgreSQL

    C->>M: HTTP Request
    M->>M: Headers, origin check, body, restore gate
    M->>M: Session, setup gate, general rate limiter
    M->>M: API key check (X-API-Key)
    M->>M: Password-change and admin MFA gates
    M->>R: Route guards (requireAuth, campaignGM, ...) and route limiters
    R->>R: Zod schema.parse(req.body)
    R->>S: business logic call
    S->>DB: Prisma query
    DB-->>S: result
    S-->>R: typed result
    R-->>C: JSON response
```

### Writing a route or a socket handler

A request or an event can wait, be refused while it waits, and take much of the
server's memory. These are the helpers for that, with what each is for. The
comment above each one in its file says the rest. Paths are under `backend/src/`.

| Helper | File | When to use it |
|---|---|---|
| `route(what, handler)` | `middleware/route.ts` | Around every route's handler. It answers what the handler throws and logs what is no `Refused`, so the handler needs no `try` for that. |
| `Refused` | `utils/refused.ts` | To refuse a request from anywhere under its route: throw it with the status and the message, and the transaction it leaves is undone. A change made for an event returns `{ refused }` before it writes (`EventRefusal` in `websocket/mapAccess.ts`). |
| `oneAfterAnother(standing, handler)`, `withSheetInHand(standing, handler)` | `middleware/` | For a route that has a whole map or a long list in hand, or a whole character sheet. `standing` is what the route's guards ask. |
| `mayStill()` | `middleware/stillAllowed.ts` | In a handler that has waited, before it answers. It sends the refusal itself and returns `false`. `oneAfterAnother` hands it to the handler, and any other makes it with `mayStillOf`. |
| `mayStill.orStop()` | the same | The same question deeper in the work: it throws the refusal. |
| `mayStill.unanswered()` | the same | The same question once the change is made: it returns `false` and answers nothing. |
| `holdToSignIn(req, tx)` | the same | In a transaction of your own, last: it throws where the sender's sign-in or API key has ended. Outside one it is given `prisma`. The changes below that ask who sent them do this too. |
| `refusalNow(req, standing)` | the same | Rarely by itself: it returns what the guards would answer now, and the four above ask it, as the next one does. |
| `holdRestoreToSignIn` | `routes/admin.ts` | For the restore of a backup alone, whose refusals say that nothing was restored. |
| `changeThatWaits(sender, change)` | `services/changeThatWaits.ts` | For a change that may need a row someone else has. It does not ask who sent it. An event passes `LIVE_CHANGE`. |
| `writeAsSender`, `writeAsMember`, `writeAsGm`, `changeCampaignAsGm`, `changeAsAdmin` | `services/gmNow.ts`, `services/platformAdmins.ts` | The same, and they ask who sent it. In order: something of the sender's own, something a member has in the campaign, something of the GM's there, the campaign's own row, and what an administrator changes. In a transaction of your own, `holdToGm` and `holdToAdmin` ask the same. Look here before `changeThatWaits`. |
| `withMapLockedFor`, `withMapsLockedForGm` | `websocket/mapAccess.ts`, `routes/maps.ts` | The map lock, for an event and for a GM's route: any change of a map or of its tokens, walls, lights, fog and drawings. Both go through `withMapsLocked` (`utils/mapTokens.ts`). A route that is not the GM's alone takes `withMapsLockedForRequest`, beside the second, and asks for the role itself (`roleNow`). |
| `UNDER_WAY` | `utils/underWay.ts` | Nothing to call: a request that brings a body or may change something, and every event, is counted before its handler has it. A change of the caps is held to the heap by `memoryLimits.test.ts`. |
| `SharedPool` | `config/sharedPool.ts` | Nothing to call: `prisma` takes its connections there, at most half of them for one person's work. |

They nest in this order, from the outside in:

1. The app says whose work it is (`countAsItsSenders`, and `asWorkOf` for an event), which the shared pool goes by, and counts what they have under way (`countChangesUnderWay`, `countMessagesUnderWay`).
2. The route's guards (`middleware/compose.ts`).
3. `oneAfterAnother` or `withSheetInHand`, where the route has one.
4. `route`. An event's handler has a `try` of its own, whose `catch` answers a change that was not made (`toldNotMade`) or whose sender is not the GM any more (`gmEventRefusal`), and logs and refuses the rest.
5. One change that waits, or the map lock. A route says who sent it with `senderOf(req)` or `whoSent(req)`, and an event with `sentOn(socket, ...)`, before it waits for anything. `changeThatWaits` may run its change again from the start, so the change does only what its transaction undoes.
6. In a transaction of your own, the locks, then the change, and last who sent it (`askedLast.test.ts`). Every query there goes through `tx`: one through `prisma` would wait for a second connection while the first is held.

---

## Frontend Architecture

### Layer Structure

```
src/
├── main.tsx           Entry point: renders App inside AppRouter
├── AppRouter.tsx      The browser router, with React Router's transitions off
├── App.tsx            Route definitions, auth guards, lazy page loading
├── contexts/
│   ├── AuthContext.tsx    User auth state, login/logout/register actions
│   ├── WebSocketContext.tsx  Socket.io connection lifecycle and event subscriptions
│   ├── CampaignContext.tsx   Per-campaign metadata (campaign, the table's map and the viewed map, vibe, session status, roster)
│   ├── LayoutContext.tsx     Which arrangement the campaign page draws (useCompactLayout)
│   ├── ThemeContext.tsx      The theme and font in force, and the instance's default
│   ├── ThemeSyncBridge.tsx   Applies the signed-in user's saved theme over the default, and clears it at sign-out
│   ├── InstalledSystemsBridge.tsx  Keeps the installed game systems fetched while signed in, and drops them at sign-out
│   └── ToastContext.tsx      The small notices the app shows
├── constants/         The limits and upload types the server holds too, each file identical to its backend
│                      copy (keepInStep.test.ts compares them), game system labels (read from the
│                      registry's entries), and the campaign
│                      page's breakpoints (layout.ts: COMPACT_LAYOUT_QUERY, SHORT_SCREEN_QUERY, SIDEWAYS_QUERY)
├── game-systems/      registry.ts: one entry for each game system, and one for no system, holding
│                      what the page knows of it (its names and badge tint, its credits, the starting
│                      sheets it offers, its roll modes, its conditions, the shape of its cones, how
│                      its creatures' numbers are written), which labels, badges, the roll pickers,
│                      the token editor, the creature screens and the map ask;
│                      conditionLists.ts holds the condition lists the entries name, and
│                      installedSystems.ts the installed packages the page holds, which the
│                      registry asks after the built-in systems. Beside it, each with one answer
│                      for every built-in system: sheetRolls.ts (the rolls of a sheet),
│                      sheetPages.tsx (the sheet the character page draws, loaded when first drawn),
│                      sheetWindows.tsx (the sheets the two windows over a character draw),
│                      creatureRolls.ts (the rolls of a creature's stat block) and statBlocks.tsx
│                      (the stat block a creature is shown in)
├── stores/
│   ├── paintStore.ts  Mapmaker's state the rest of the page reads: the map with paint open, whether it is not saved, and the map to open with Mapmaker on
│   └── gameStore.ts   Zustand store for live socket-fed session state (token positions, combat/initiative, hit points, who is online, the current map's drawings), plus the page's own hover cross-highlight, selected token, open session tab and the chat's unread count
├── lib/
│   └── queryClient.ts  React Query client configuration
├── pages/             One file per route (thin; delegates to components, contexts, and query hooks)
├── components/
│   ├── ui/            Shared UI primitives (Button, Modal, SlideOver, FloatingLayer, Input, Field, Tooltip, Switch), and the shape of a menu's items (menu.ts)
│   ├── campaign/      Campaign page panels (ChatPanel, DiceRoller, SessionSidebar, MapCanvas, etc.), the page's desktop arrangement (DesktopTable), the hosts that draw its parts once (tableHosts.tsx) and the compact arrangement and its sheets (compact/)
│   │   └── map/       MapCanvas render layers, the grid's arithmetic (coords.ts), the geometry of hexes in map pixels (hexGrid.ts, on utils/rules/hexPlaces.ts), which coords.ts asks for a hex map, the two lengths both are built on (gridUnits.ts), where the map's picture is drawn and its cut at the map's edge (picturePlacement.ts), where a token stands in words, on a map with no grid by its distance from the edges and on one of hexes by its row or column and hex (standing.ts), fog and wall selection, a fog box and explored ground sent in parts the live table reads (fogSends.ts), the wall and light caps the tools keep to before they draw and the server's answers to their adds (wallLightCaps.ts), vision cache, explored memory, preview selection, the held token (where it is drawn, the square a pointer carries it to, its release: tokenHold.ts), animation/render-loop hooks, what the console says once of a part that could not be drawn (drawFailures.ts), the canvases' size and transform at the screen's pixel ratio (layerCanvas.ts), the one pointer shape the tools read (mapPointer.ts), the touch gesture recogniser (gestures.ts), the click a long-press's lift may bring (clickSwallow.ts), the token and door menus as data (tokenMenuItems.ts, doorMenuItems.ts), the compact layout's Map controls as data (mapControlItems.ts), the drawings on the page (useMapDrawings.ts, drawingPreviews.ts, drawingGeometry.ts, drawingHitTest.ts), and a token's turns, and Edit Token's quick changes, sent one request at a time, the newest of each field waiting behind the one on its way and a refused one put back to what was last stored (tokenChanges.ts), and the places a hex map's token had at each size while Edit Token is open, to put it back exactly (sizePlaces.ts)
│   │       ├── paint/ A map drawn in CozyVTT: its size rule and tag (drawnMapSize.ts), its blank picture (blankPicture.ts), the colours offered (paintColours.ts), Room's geometry (paintRoom.ts), Select's box (paintSelection.ts), the stamps (paintStamps.ts), the textures (paintTextures.ts), Mapmaker (usePaintSurface.ts) and its drafts (paintDrafts.ts)
│   │       └── tools/ Each map tool's pointer and key handling: walls, lights, doors, fog boxes, the ruler and AoE template, and the draw tool (useDrawTool.ts)
│   ├── character-sheets/  Game system sheet renderers. horror-d100/sheetForm.ts holds what the Horror d100
│   │                  editor adds as a sheet opens and works out as a characteristic or a skill changes; the
│   │                  read-only sheet shows a sheet as it is stored. Its Original values panel shows a
│   │                  converted sheet's `converted` record, to the character's owner and the campaign's GM.
│   │                  package/ draws the sheet of an installed game system from its definition;
│   │                  ResourceBar.tsx is the bar of a value spent and regained (Sanity, a package's resource)
│   ├── common/        Reusable primitives (ToastContainer, ConfirmDialog, EmptyState, etc.)
│   ├── profile/       The Profile page's sections: API keys, the sign-in provider, and the current
│   │                  password field, which offers the provider to an account with no password
│   └── admin/         Parts of the Admin Panel (activity details, deletion blockers, the rows
│                      of the Users and Assets tables, their search box and the email that confirms a
│                      delete, each holding what is typed, the leftover files panel); the tabs themselves are in pages/AdminPage.tsx,
│                      except GameSystemsTab.tsx, loaded when opened, and its parts in
│                      game-systems/ (a package file's preview draws its blank sheet with
│                      PackageSheetView, from an entry nothing holds: previewEntry)
├── services/
│   ├── api.ts         Axios-based REST API client (singleton)
│   ├── socket.ts      Socket.io client wrapper (singleton)
│   ├── liveConnectionCheck.ts  The Admin Panel status card's check of live connections: a connection of its own, made as socket.ts makes one, that joins no campaign, reports WebSocket, polling only or down, and closes
│   ├── unsavedWork.ts What the page would lose (unsaved changes, a secret shown once): asks before a move to another page, and keeps the page when the session is lost
│   ├── signInEnded.ts Whether the server has said nobody is signed in, for a page that stays where it is (`common/SignInAgain.tsx`, and `SignedOutNotice.tsx` in an editor)
│   ├── pageLoad.ts    The full page loads the API client sends a page on with (sign in, required pages), each in place of the page it leaves
│   ├── openidErrors.ts  The sentence the sign-in and Profile pages show for each `openid_error` code
│   ├── identityConfirmed.ts  Tells the tab that asked when another tab has signed in again at the provider
│   ├── signedOut.ts   Keeps the sign-in page from going straight back to the provider after a sign-out
│   ├── signInNotice.ts  The reason a sign-in ended, carried to the sign-in page across that load
│   ├── refusedSignIn.ts   Whether a live connection was refused for want of a sign-in, as it opened or after
│   ├── sessionKeepAlive.ts  Pings the session from the game table and from editors with unsaved changes
│   ├── drawnPicture.ts  Uploads a picture made in CozyVTT into the campaign's library, tagged cozyvtt-drawn-map, or writes it over the drawn picture it replaces
│   └── auth.service.ts  Auth-specific API calls
├── hooks/
│   ├── queries/       React Query hooks wrapping the REST services (useCampaignsQuery, useCharactersQuery, useAssetsQuery,
│   │                  useGameSystemsQuery, useGameSystemDefinitionQuery, useAdminGameSystemsQuery, …)
│   ├── useInstalledSystem.ts  A sheet's system entry, with an installed package's definition fetched
│   ├── useUnsavedWorkGuard.ts  Keeps a page with something unsaved where it is when its sign-in is lost; useSignedOut.ts says whether it was
│   ├── useCampaignSystem.ts   The campaign page's game system, its package's definition fetched and held for the table
│   └── useScrollLock.ts  Keeps the page still while any window is open: one counted lock that Modal, SlideOver and
│                      the character sheet's viewer and editor hold, the scrollbar's width kept as padding
├── types/             TypeScript type definitions mirroring backend types
├── utils/             Client-side helpers (validation, formatting); utils/rules/ mirrors the
│                      backend's rules files (the game systems and mapGrid) byte for byte
├── legacy/            gameSystemAliases.ts, the backend's file of the values older versions
│                      used, byte for byte, for a character file an older version exported
├── assets/fonts/      The bundled typefaces: fonts.css, one @font-face per family and
│                      character range (and weight, where a family has no variable
│                      font), and their OFL.txt
├── index.css          Tailwind, its @theme keys, the theme variables and the shared classes
└── styles/            The atmosphere and spirit-layer effect stylesheets, and the Markdown
                       styles of notes and the document reader
```

### Router and build

`AppRouter.tsx` runs the app in React Router's `BrowserRouter` with `useTransitions={false}`. From React Router 7 on, each move between pages is wrapped in a React transition unless told otherwise, and code that changes state and then navigates, such as signing out and then opening the sign-in page, rendered once more at the old address with the new state. With transitions off the new page renders at once, and a page still loading shows the spinner. A `BrowserRouter` has no route blocker (`useBlocker` needs a data router), so work a page would lose is guarded its own way (`hooks/useLeaveGuard.ts`): it registers with `services/unsavedWork.ts`, which `AppRouter` asks before every move to another page. `AppRouter` wraps the router's navigator (`UNSAFE_NavigationContext`), the one every `Link`, `Navigate` and `navigate` uses, so a new link asks with nothing added to it (`__tests__/everyWayOut.test.tsx` presses every link and button of the app's pages); it holds a history entry as a dialog does (`compact/sheetHistory.ts`, on both layouts), beneath every sheet and dialog (`BENEATH_EVERY_SHEET`), so Back closes those first and then asks, re-holds the entry on a no and, released with `'leave'`, goes Back once more past the page on a yes; and while there is work it answers `beforeunload`, with `preventDefault` and `returnValue`. A way out that navigates releases the entry `'inPlace'` and replaces it. Either release waits for any dialog opened over the hold, its own question on a phone, to close. While a question is out the hold keeps the entry whatever happens to the work (Discard ends it in the same click that answers), and the answer releases it; a second way out pressed meanwhile is not asked again. A sheet's editor asks through `hooks/useLeaveQuestion.ts`, on the character's own page, in the editor window and in **Edit Template**, and so do the document reader, **New document** and the creature and token template forms (`campaign/libraryFormUnsaved.tsx`). In the campaign page's compact layout the browser's Back closes the window itself, which asks, so those pass `holdBack` false there. A secret shown once (a new API key, backup codes, a temporary password) is guarded by `common/ShownOnceGuard.tsx`, which is told only that one is showing; a button of the page that closes what the secret is shown in goes through its `useShownOnce`. `src/__tests__/leaveQuestions.test.ts` fails for a window that asks before typed work is lost, or a file that copies a secret, and does not hold the page.

The production build (`npm run build`, which is `vite build`) bundles with Rolldown, Vite 8's bundler, configured under `build.rolldownOptions` in `vite.config.ts`:

- `console.log`, `info`, `debug` and `trace` calls are declared pure (`treeshake.manualPureFunctions`), so the bundle leaves them out: they print chat messages, secret rolls and token details. `console.error` and `console.warn` stay. The dev server bundles nothing, so development keeps every log. A CI step fails the frontend job when a line only such a call prints is found in the bundle.
- React with React Router, framer-motion, socket.io-client, lucide-react and react-markdown each go into a named vendor chunk (`codeSplitting.groups`), which a browser keeps cached while the app's own code changes.
- No `build.target` is set, so the scripts are written for Vite's default, `baseline-widely-available`: Chrome and Edge 111, Firefox 114, and Safari 16.4 on macOS and iOS. The stylesheet asks more of Firefox: Tailwind CSS 4 is built for Firefox 128 (and the same Chrome, Edge and Safari), so that is the floor the guides give.
- Tailwind CSS 4 runs as a Vite plugin (`@tailwindcss/vite`), with no PostCSS or Tailwind config file: its settings are the `@theme` block and the `@utility` rules in `src/index.css`. That block keeps Tailwind 3's line heights in rem, and `src/styles/tailwind3-palette.css` keeps Tailwind 3's palette, so the move changed no color; gradients take the `/srgb` modifier to blend as Tailwind 3's did.

### State Management

CozyVTT uses three complementary state layers, each with a clear boundary. The rule of thumb: **React Query owns server resources, Zustand owns live socket-fed session state, and React Context owns app/session wiring — never two layers for the same datum.**

| Layer | Owns | Examples |
|-------|------|----------|
| **React Query** (`@tanstack/react-query`) | Server resources fetched over REST | Campaign lists/detail, characters, assets, map metadata |
| **Zustand** (`stores/gameStore.ts`) | Live, high-frequency state fed by WebSocket events | Token positions and list, combat/initiative, characters' hit points, who is online (`presence.state`, for the roster and the chat's To list); and two things of the page's own, fed by no socket: the hover cross-highlight, which the map and the tracker share, and the selected token (`selectedTokenId`, kept across a new token list while the list holds it, cleared when the map changes). The session rail's open tab (`sessionTab`, remembered in the browser under `cozyvtt-session-tab`) and the Chat tab's unread count (`unreadChat`) are here too, so the tab bar and the panels read one value wherever the page draws them; `clearGameState` empties the count as a page opens a campaign or leaves it. A message counts unless the chat is on screen: its tab chosen and the panels shown (`sessionShown`, always true for the desktop's rail; the compact layout sets it while its session sheet is open). Nothing else of the table's own state is lifted into the store: the map, the session panels and the Party content are drawn once for the page (see [The campaign page's arrangements](#the-campaign-pages-arrangements)), so what they hold stays in them. The current map's drawings are here too (`drawings`, replaced whole on a map switch); the previews of strokes on their way are not, since they change every frame, and live in a ref the overlay reads. Walls, fog and lights are still MapCanvas-local; walls additionally keep their own undo/redo history |
| **React Context** | App/session wiring and metadata | Auth state, socket connection, campaign metadata + vibe/session status |

**The viewed map.** `CampaignContext` holds the table's map (`currentMap`, the campaign's current map) and, while the GM prepares another map on their own page, that map (`preparedMap`, kept per tab in sessionStorage so a reload comes back to it). Everything drawn on the canvas and every edit made there is for `viewedMap`, the prepared map while there is one and the table's otherwise. The game store's tokens carry the map they are of (`tokensMapId`, written with them by `setTokens`): token events are applied through `onMapTokens` only for that map, a REST answer's `addToken`, `patchToken`, `replaceToken` or `removeToken` names the map its request did and is dropped for any other, and while a map's tokens are being fetched (`expectTokensOf`) its events are kept and applied again, in order, onto the answer, which was read before them; on the map already on screen they are applied at once as well. So no token of another map is drawn and no move made during a fetch is lost. Drag frames are not kept, since they only move where a token is drawn, and at most 2,000 events are. A `map.changed` for the map being read is newer than every event kept for it and than the read, so it drops both. An edit of a token over REST is sent to the pages too, up to 100 ms after it is stored and as the map stands then: `map.changed` for the table's map, and for any other `token:appeared` or `token:disappeared` to the GM's sockets alone (`tellOfTokensSoon`, `routes/maps.ts`). The GM's page takes that token whole, and `map:settings:updated` brings it a prepared map's new name, picture, size, type and scale. The list of maps (`campaign.maps`, which an open Map Library follows) is kept by the same events: `map:settings:updated` changes a listed map, and is how the page hears of a new one, for which it reads the list again; `map.changed` changes the table's entry and `map.deleted` removes one. `openToPrepare`, `backToTable` (which fetches the table's map again, as its events were not applied meanwhile) and `showTableMap` change the viewed map; each is numbered, and an answer superseded by a later one of them is dropped. Edits of a map on screen (`updateMap`, such as Mapmaker's save or Edit Map) are counted apart (`editSeq`): `refreshCurrentMap`, and a reconnect's read of the map being prepared, read the map again when one lands while they read (`readMapAfterEdits`), and after three such reads the edit stands, so neither puts back a picture a save has just replaced. `receiveTableMap` takes a `map.changed`, which always moves `currentMap` and moves the viewed map only when the page follows the table or the event names the prepared map; the table moving does not cancel an open or a reload's restore in flight. Every move of the table and every `map.changed` is counted (an edit of the map is not), so a read of the table's map older than one is not applied over it; Back to the table reads again where the table is, and after three moves in a row stops and says so (`TableKeptMovingError`). `updateMap` replaces either map by id and never moves the table. Anything on the page that must not lose the map on screen, such as an editor with unsaved work, registers a `ViewedMapGuard`: `mayLeave` is told what is about to happen (`ViewedMapChange`: open another, back to the table, Set Active, bring everyone here, delete), and Bring everyone here and Set Active ask it once the tokens to bring are chosen; a guard that `holds` keeps the map as a prepared one when the table is moved off it from elsewhere, live or while the page was offline. Preparing ends when the user stops being the GM and when the map is deleted, and `preparingEnded` says why, for the page to tell the GM.

A page that changes a server resource away from the page that lists it updates that list's cache itself. The characters list, for instance, is served from cache for 30 seconds, so the full-page character editor and the templates page write what they saved or created into it with `storeCharacterInList` (`hooks/queries`); otherwise the Characters page would show a new character late, or an old name. The characters list and the character template list hold no sheets (the server lists them without `data`), so a page that opens, exports, copies or edits one fetches it by id first.

The chat panel keeps its messages itself, at most 400 (`MAX_HELD_MESSAGES` in `ChatPanel.tsx`) while the reader is at the newest message, so a long session does not grow the page; the oldest go as new ones arrive. Scrolled up it keeps up to 800, or more after the reader's own **Load More**. **Load More** asks `GET /api/campaigns/:campaignId/messages` for the page before the oldest held, by the opaque cursor the server returned (`utils/messageCursor.ts`, by `createdAt` and `id`), 50 a page. Nothing is deleted on the server.

The split exists for performance. Live token movement is written to the Zustand store from **outside** React, so a `token.moved` event re-renders only the components subscribed to that token (the map canvas) — the roster, initiative tracker, and side panels don't re-render per movement frame. Characters' hit points live there for the same reason: a hit in a fight redraws that character's row in the roster and the map's health bars only. The server sends the whole initiative order for a change to one combatant, and `setCombatState` keeps the object of each whose data is the same, so only the changed rows are drawn again. All three context provider values are memoized so unrelated socket traffic doesn't cascade re-renders through the campaign subtree. After a settings or roster change the campaign is re-read in place (`refreshCampaign`); only the first load shows the page's loading screen.

### Theming

Every color in the themed UI comes from a CSS variable, so switching themes repaints the app without
re-rendering anything. `applyThemeColors` ([themes.ts](../frontend/src/themes.ts)) sets each token's
channels on the page as `--rgb-x`, such as `--rgb-brand: 74 93 78`, and the `@theme` block in
[index.css](../frontend/src/index.css) gives Tailwind each one as `--color-x: rgb(var(--rgb-x))`, which is
why opacity modifiers such as `bg-danger/10` still follow the theme. The two prefixes stay apart on
purpose: a page variable named like a Tailwind key would replace that key, and Tailwind would then
read bare channels as a color and paint nothing.

| Group | Tokens | Use for |
|---|---|---|
| Brand / accent | `brand`, `brand-dark`, `accent`, `accent-hover`, `accent-text` | Fills: buttons, borders, highlights |
| Text | `ink`, `ink-secondary`, `ink-muted` | Body, secondary and muted text |
| Surfaces | `canvas`, `surface`, `surface-light`, `surface-dark`, `paper`, `glass` | Page and panel backgrounds; `glass` is the fill of `glass-panel` |
| **Ink variants** | `brand-ink`, `accent-ink`, `spirit-ink`, `danger-ink`, `success-ink`, `warning-ink`, `info-ink` | **Text** in that color |
| States | `danger`, `success`, `warning`, `info`, `spirit` | Status fills, borders, tints |

**Five rules keep themes readable:**

1. **Use `-ink` when the color is text.** `accent` is a fill — as text it measured as low as 1.84:1.
   The `-ink` variants are derived per theme by `deriveReadableTokens`
   ([themes.ts](../frontend/src/themes.ts)) via `ensureReadable`
   ([utils/color.ts](../frontend/src/utils/color.ts)), which walks the color's lightness until it
   clears WCAG AA against that theme's surfaces, and against its own tint (a chip or alert at 15%).
   `ink-secondary` and `ink-muted` are derived the same way against a 10% wash of the ink, which
   inset panels and hovered rows use. Authored values that already pass are left alone.
   The placeholder of every text box is a softer shade, `--rgb-hint`, in italics, so that an empty
   box does not read as a filled one; a box on a sheet's header has its own (`headerInk` in
   [utils/themeColor.ts](../frontend/src/utils/themeColor.ts)). A few fills are derived too: the accent and
   brand buttons' hover, the danger button, and `glass`, which is a wash of white under dark text and
   the paper itself under light text, where a wash would bring the panel nearer to the words.
   Custom themes get the same treatment, so a user-picked palette cannot produce unreadable text.
   The first-paint defaults in index.css's `:root` are the default theme's derived values, and
   `themeVariables.test.ts` holds them to it.
2. **Tell the browser a dark theme is dark.** `applyThemeColors` sets `color-scheme` from the
   paper's lightness, so native text boxes, checkboxes and dropdown lists follow the theme.
3. **Never use a raw Tailwind palette color on a themed surface.** `bg-red-50` stays pale pink on a
   dark theme. Use the state tokens, or the `.alert-*` / `.badge-*` classes in
   [index.css](../frontend/src/index.css).
4. **Never use Tailwind's `dark:` variant.** It follows the computer's light or dark setting
   (`prefers-color-scheme`), which the theme does not set: `color-scheme` from rule 2 changes only
   the browser's own controls. The tokens already follow the theme.
5. **Use a text color whole.** `text-stone-gray/60`, or an opacity over words, undoes what rule 1
   worked out: the muted ink clears AA by little, and at 60% it falls to 2.5:1. To set a hint apart,
   use `text-ink-muted`, its size or its weight. A control that is off, and a picture beside words
   that say the same, may be paler.

Each rule is enforced by a test. `utils/__tests__/themeTokens.test.ts` fails when text uses a plain
fill token such as `text-danger` (rule 1), when raw palette colors appear outside the two exempt
areas (rule 3: the dark tool panels over the map, the GM's and the drawing tools, and each character
sheet's header colour presets, which are the player's choice), and on any `dark:` class (rule 4).
`utils/__tests__/themeColorScheme.test.ts` checks `color-scheme` for every preset and for custom
themes (rule 2), and `utils/__tests__/themes.contrast.test.ts` checks that every preset theme's text
tokens, the `-ink` ones included, meet AA on the backgrounds and tints they are used on.
`src/__tests__/partStrengthText.test.ts` holds rule 5: it lists every text color used in part, each
with why it may be, and fails on one more. `src/__tests__/wordsOnFills.test.ts` measures what the
components write: each text color on the fill in the same class list (`bg-danger/10 text-danger-ink`),
in every theme, and the words in the dark tool panels over a white map and a black one.
`src/__tests__/nestedColours.test.ts` measures each word (4.5:1) and icon (3:1) on the fills of the
elements around it, with the pointer on them and off, down to the page's far corner.
`src/__tests__/fieldEdges.test.ts` does the same for the edge of every box to type or choose in (3:1,
from outside and inside), which is drawn in one derived color, `--rgb-field-edge`, by the
`field-edge`, `field-line` and `input-cozy` classes. `src/__tests__/controlMarks.test.ts` holds the
other marks of a control to 3:1: the ring of the focus, one rule in index.css that a control's
surroundings adjust (`focus-inside`, `focus-on-dark`, `focus-on-light`, `focus-on-page`,
`focus-on-map`) or a ring of the control's own, never both; ticks and sliders, whose color is set
once in index.css; a switch; the edge of an outlined button, of one that offers a choice
(`components/common/choice.ts`) and of every button in the dark tool panels; the line under an open
tab; and the edge of each spot of color to pick (`components/common/swatch.ts`). It also fails where
a box that scrolls or clips cuts a ring off in the control's own component (`src/utils/focusInView.ts`
scrolls what a key gives the focus into view), and where a chosen button does not say that it is. A gray chip
is 10% of its text's color at most. A panel in the theme's colors over the map is solid.

### Data Flow (Campaign Page)

```mermaid
graph LR
    WS["WebSocket\nevent"]
    API["REST API\nresponse"]
    RQ["React Query\ncache"]
    GS["Zustand\ngameStore"]
    CC["CampaignContext\n(metadata)"]
    Canvas["MapCanvas"]
    Roster["Roster / Sidebar"]

    API --> RQ
    RQ --> CC
    WS --> GS
    WS --> CC
    GS --> Canvas
    CC --> Canvas
    CC --> Roster
    GS -. "token subscribers only" .-> Roster
```

### The campaign page's arrangements

The campaign page (`pages/CampaignPage.tsx`) arranges the same parts in one of two ways, and exactly one arrangement is mounted at a time: the desktop's header and three resizable columns, `components/campaign/DesktopTable.tsx`, from 1,024 px wide (64rem), and below that the compact arrangement, `components/campaign/compact/CompactTable.tsx`, on any device, a narrow desktop window included, with no way to choose the other. `contexts/LayoutContext.tsx` says which. The page asks `useMediaQuery(COMPACT_LAYOUT_QUERY)` once, outside its providers, and gives the answer to its `LayoutProvider`; a component that changes with the arrangement asks `useCompactLayout()`, which is false outside the provider, as on every other page. While the compact arrangement is up the provider sets `overscroll-behavior: none` on the page's root (and the body), since on Android a downward swipe on the header or the bar at the top of a page that does not scroll can pull to refresh, which would reload the table; the desktop arrangement keeps the browser's own, a trackpad's swipe back among it. The width is `COMPACT_LAYOUT_QUERY` (`constants/layout.ts`), written once; the Creature Library and Token Templates ask it themselves.

The parts that hold the table's state are drawn once for the page and moved between arrangements, so a change of arrangement, such as a tablet turned across that width, remounts none of them:

| Part | What a remount would lose |
|---|---|
| The map (`MapCanvas`) | A held token, a stroke or wall line in progress, wall undo, Player Preview and the view; and every request for the map's state would be sent again, which the server answers at most five times a second |
| The session panels (`SessionPanels`) | The chat's whisper recipient and unsent messages, what the dice panel was set to roll, the open note; the chat and dice history read again |
| The Party content (`CampaignInfo`, `CampaignRoster` and, for the GM, `TokenRoster`) | The roster's listeners; it also seeds the hit points the map's bars read |

`components/campaign/tableHosts.tsx` does the moving. `TableHosts` renders each part through a portal into a host element of its own, made once and styled `display: contents`, so it adds no box. An arrangement marks the element each part fills with `useTableSlot(part)`; the host is moved into that slot as the slot mounts, and into a parking box (laid out, clipped to nothing) as it unmounts, to wait for the next arrangement's slot. The portal's container never changes, so React never remounts the part, and a part is first drawn once its host is in a slot, so it is measured in place. A move keeps the keyboard focus (the browser's `moveBefore` keeps it where the browser has one; elsewhere the same element is focused again after the move), and a `ResizeObserver` goes on observing its element and reports the new size. Without `moveBefore` a move takes the part out of the page and puts it back, which scrolls every list in it to the top, and a blur handler in it may run before the focus is given back; so the hosts note where each list that scrolls stood as its part leaves a slot and put it back after the move, a list read to its end (the chat's) at its end in its new box. React events from a part bubble through `TableHosts`, not through the slot, so a slot takes no React handlers meant for what is in it; DOM listeners, the panel library's among them, see the part where it is drawn. A slot with no `TableHosts` above it says so (`hosted: false`), and its component draws the part itself, as the session rail does when a test draws it alone.

What else an arrangement change must keep stays above both arrangements, in the page: its socket listeners, every window and slide-over and whether it is open, and the token quick editor. The open session tab and the Chat tab's unread count are in the game store, since an arrangement's tab bar sets and shows them. Nothing else of the parts' state is lifted: they are never remounted, so the chat's draft, the map's zoom and pan and the rest stay in the components that hold them.

The compact arrangement and its pieces are in `components/campaign/compact/`, reached only where `useCompactLayout()` is true. `BottomSheet` is its panel: a sheet that rises over the map, named by its heading. At half height (50dvh) it is not modal: no backdrop and no focus trap, so the map above it stays live; Escape closes it while it is the sheet on top, no dialog is over it, nothing else has used the key and no box is being typed in (`isTypingInto`, which may cancel an edit on Escape), and its heading takes the focus as it opens, so no text box raises a phone's keyboard by itself, unless a control inside it has the focus already, as when a tablet turned to the compact layout opens the sheet its box was moved into. At full height it is modal: a backdrop that closes it, a place on the focus-trap stack (`useFocusTrap`), and a menu on the screen (`menuShown`, `components/ui/openMenus.ts`), so the tap that closes it is not the first of a double tap. A half sheet made full keeps the focus where it was (`useFocusTrap`'s `keepFocusInside`). Its handle closes it on a drag down past 30 percent of its height, and with `onHeightChange` switches it to full height on a drag up, back to half on a short drag down, and either way on a tap or Enter. The browser's Back (Android's button) closes the sheet or the dialog opened last. On the compact layout every focus trap but a sheet's own holds the entry as a sheet does (`useFocusTrap` calls `dialogOpened`, unless told `closesOnBack: false`), with a sheet under it or none: a row of More or of an action sheet closes its sheet and opens a window in one press, or a moment later, and the window keeps the entry or gets one. Back closes a sheet at once and a dialog through its own close, the one Escape calls, so an editor that asks before closing asks, and the entry stays while the dialog does. The holds are kept in the order the sheets and traps opened (`nextOpening`, which a trap takes as it opens on either layout), so when the layout turns compact with one dialog inside another, and React takes the inner one's hold again first, Back still closes the one on top. `sheetHistory.ts` puts one history entry on while any sheet or such dialog is open, the page's own entry with a mark added at the same address, so the router sees no navigation, and takes it back off when the last of them closes another way. It waits until the task that closed the sheet has ended, so a sheet swapped for another in one moment keeps the entry, and it takes off only a marked entry, so a sheet closing because the page is being left leaves the history alone. The page's own ways out replace a marked entry with the page they go to (`onSheetEntry`): the compact header's back button, and leaving or losing the campaign (`useAccessRevoked` always replaces), so Back from the dashboard comes straight to the table and is never a press that does nothing; the address bar and a lost sign-in, which loads the sign-in page, still leave the entry. A sheet may stay mounted while closed, its content laid out, inert and hidden once it has slid away; with reduced motion it fades in place (`utils/motion.ts`). Sheets and their backdrops are z-50 and drawn on the body through `FloatingLayer`, the layer of a `Modal`'s base and of a `SlideOver`'s panel; on the compact layout a `SlideOver`'s backdrop takes that layer too (z-40 elsewhere, under its panel). So among them the one later in the body is in front: a dialog or a sheet opened from a sheet mounts after it and covers it, backdrop and all. An arrangement passes `edges`, so its own sheets, and a full one's backdrop, stop under its header and above its bar and leave both to be pressed, the bar's buttons in the header on a short screen wider than it is tall included. On a tablet a sheet is at most 672 px wide, centred; on a screen under 500 px tall and wider than it is tall, such as a phone on its side, it comes from the right at full height with no handle. That screen is `SIDEWAYS_QUERY` (`constants/layout.ts`): `SHORT_SCREEN_QUERY`, which `constants/__tests__/layout.test.ts` holds to the stylesheet's `short:` variant, in landscape. A short window narrower than it is tall keeps the bar at its foot and its sheets from the bottom.

`ActionSheet` is a menu as a sheet: the same `MenuItem`s the popovers draw (`components/ui/menu.ts`), as rows at least 52 px tall (`SheetMenuRows`), under a header naming what the menu is on and over a separate **Cancel**, with a submenu's choices as a second page under the submenu's name, and a row back to the first named for the sheet ("Back to Goblin"). It shares the sheet's parts (`useSheet`): modal, so the focus trap gives it Escape and puts the focus on its first item, which a held Enter that opened it does not press (the popover's guard), the backdrop and **Cancel** close it, Back closes it, and it is a menu on the screen. It rises from the foot of the screen, and on a phone on its side (`SIDEWAYS_QUERY`) comes from the right as the sheets do, at most 352 px wide with its card at the foot and clear of the notch. A press on an item closes it before the item runs, unless the item keeps the menu open, as the map's popovers do. The popovers close on a click or a press anywhere in the window; a menu drawn as an action sheet leaves those closers off. Where `useCompactLayout()` is true, the map's token menu is an action sheet named by the token, with its picture and a line saying whose it is and the hit points the viewer may see (`compact/tokenSheetHeader.tsx`), and as it opens the map pans the token into the part the sheet leaves, above it or, on a phone on its side, left of it (`keepInView` given the sheet's edge, `SheetEdge`, through `onPlaced`), so a turn pressed in it is seen; the door menu is one named by its heading, the heading's pictograph shown and not read (`headedMenu`); `CharacterContextMenu` is one named by the character or the combatant; and both roll pickers are full-height sheets, with rows, custom-roll boxes and **Roll** of 44 px. Each opens from the same right-click, long-press or Enter as its popover, and the popovers on the desktop are unchanged. A menu open as the layout changes is drawn the other way, and a popover drawn so is placed again (the placing effects follow `compact`). On the compact layout the map's toolbar is one row at the top of the map, across it on a phone and as wide as its buttons from a small tablet up: Zoom Out, the zoom, Zoom In, **Ping** and **Draw** where they are offered (not while Mapmaker is on), and **More**, named "More map controls", whose action sheet, Map controls, holds what the desktop's toolbar has besides (`map/mapControlItems.ts`): Fit to Screen, the grid and its colour, the ruler and its colour and the AoE shape on a map, and for the GM **Mapmaker** where it is offered (**Put Mapmaker away** while it is on) and the spirit tokens. A row says what pressing it does now ("Hide grid", "Put the ruler away"); a colour's row keeps the sheet open so presses go round the colours. The AoE panel and **Put back** start under the band there with any pointer, since the row spans the map. For the GM, on a map, Map controls also holds **Show tools** (**Hide tools** while it shows): the GM's tool stack of Fog, Walls and Lights stays mounted and hidden while Tools is off, so its panels keep their folding and the stack its place, and it shows while Tools is on or a tool from it is armed. Hiding it, from Map controls or from **Hide tools** in its handle, puts the armed tool away with what it had begun, so no tool goes on taking presses with its **Done** and **Cancel** out of sight. A drag keeps it under the band, its height stops above the dock as tall as the dock is (Preview over the details card included), so Preview never lies over its last panels' buttons, and it and the Draw strip take turns. At the map's foot the compact layout has a dock, a column laid out from the bottom: the token's details card (or the square under a mouse), over it the GM's **Preview Player View** controls at the right, which stay on the map since they are the way back from a preview, and over those the ruler's hint to a player with no token. Each stands clear of the one below whatever its height; the dock passes presses through to the map except on its controls. While Draw is open its strip is last in the dock, across the map's foot, and the details card is left out of the dock until Draw is put away, so the map keeps room to draw on; Mapmaker's strip takes the same place while Mapmaker is on, and the GM's stack is put away meanwhile. The two strips share one shell (`compact/ToolStrip.tsx`: the header, the hint, the tools' row with the scroll cue, in the header's row on a short screen, at most half the map's height), so they cannot drift; Mapmaker's (`PaintStrip.tsx`) reads its tools, hints and colours from its panel (`PaintControls.tsx`) and opens the colours and the width in a pop-over placed over the strip, outside its scrolling part. `MoreSheet` is the compact layout's **More**, a full-height sheet of what the desktop's header and rail offer that the bar does not: **At the table** (Notes and Session, which open the session sheet on that panel, Documents and Shortcuts) for everyone, **GM tools** for the GM (every tool of the header's toolbar in its order, read from `SessionToolbar`'s `TOOL_GROUPS`), and **Owner Settings** for an owner who is not the GM, as the header offers it. A row closes More and asks the page to open what it names. The panels' names and icons are `SESSION_TAB_LOOKS` (`sessionTabs.ts`), which the rail's tabs read too. `BottomBar` is the compact layout's bar, Map, Chat, Dice, Initiative, Party and More (`CompactTab`, built on `BAR_PANELS`, the one list of the session panels the bar has a button for; More offers the rest, `MORE_PANELS`), a `nav` named "Table" of buttons 56 px tall, above the safe area, at most 672 px wide. They are buttons, not tabs: Map closes every sheet, More opens a menu and Party has no tab panel. The arrangement says which is open, which is `aria-current`, and opens what is chosen; each that opens a sheet says whether it is open (`aria-expanded`) and, once the arrangement gives the sheets' ids (`sheetIds`), which sheet (`aria-controls`); the Chat button carries the unread count, drawn as the rail's is (`unreadBadge`). `BOTTOM_BAR_HEIGHT` is its height, where the arrangement's sheets stand. On a short screen wider than it is tall (`SIDEWAYS_QUERY`) its buttons sit in the header, smaller (`placement="header"`). On the compact layout the session panels are groups, each with its own name (`aria-label`), since the bar has no tabs and none for Notes and Session; on the desktop each is a tab panel named by its tab, as before.

`compact/CompactTable.tsx` is the compact arrangement. Its header (`CompactHeader`) is one row: back to the dashboard, the campaign's name as the page's `h1`, the session's state, and the connection's state, shown only while it is not connected and kept mounted out of sight otherwise, since many screen readers say nothing of a live region added with its words in it; the state's words and the players' paused banner are `components/campaign/sessionStatus.tsx`'s, which the desktop's header reads too. The map's slot fills the screen between the header and the bar. The map's, the session panels' and the Party content's slots are marked `finger-controls`, a rule in `index.css` (outside any layer, read by `styles/__tests__/fingerControls.test.ts`) that gives every button, link, tab, list and box inside them at least 44 by 44 CSS px, and a check box's label 44 px of height, since those parts were written for a mouse in a desktop column; the desktop's columns carry no mark. Three sheets stay mounted for the arrangement's whole life, closed and laid out when not in use, so no part is ever parked across a frame (a parked part lays out at no size): the session sheet holds the session panels' slot and is named by the open panel (Chat, Dice and Initiative open it at half height from the bar, where a chat message (`ChatMessage`) starts with its sender and time on its first line; Notes and Session, from More, at full height); the Party sheet holds the Party content's slot; and More is mounted last, so it is on the body after the other two and opens over them. One sheet is open at a time; a button closes its own sheet again and Map closes any. While the session sheet is open the arrangement sets the store's `sessionShown`, so a message that arrives with it closed counts on the Chat button, and it sets it back as the arrangement goes. Taking over from the desktop arrangement with the keyboard in the rail or the Party column (`partHoldingFocus`, `tableHosts.tsx`) opens that part's sheet, so the control in use stays in sight. Its sheets get `edges`: they stop under the header (measured as it lays out) and above the bar (`BOTTOM_BAR_HEIGHT`), so the bar stays pressable beside any of them, More's included, and one press goes from More to Chat; More is modal for the keyboard and a screen reader, which leave it by its X, Escape or Back. The menus and pickers opened over the map or a panel take no edges and cover the bar. On a short screen wider than it is tall (`SIDEWAYS_QUERY`, a phone on its side) the bar's buttons move into the header and the sheets, from the right, reach the screen's foot.

---

## Database Schema

The full Prisma schema is at `backend/prisma/schema.prisma`, and the Prisma command-line tools (`generate`, `migrate deploy`, `db push`) take their settings from `backend/prisma.config.ts`. `prisma generate` writes the client (the `prisma-client-js` generator) into `node_modules/.prisma`: `npm run build` runs it before compiling, and the production image copies what it wrote. Since Prisma 7 the client has no connection engine of its own: it runs its queries through the `pg` driver, the one the session store uses through a pool of its own, by way of `@prisma/adapter-pg`. `backend/src/config/prismaClient.ts` makes every client the backend, its scripts and its tests use, and reads a `DATABASE_URL` written for Prisma into pg's terms: `?schema=` names the schema queries are qualified with and becomes the connection's `search_path` (raw queries name their tables unqualified), `?connection_limit=` becomes the pool size (pg's default otherwise, ten), and a new connection may take five seconds. The pool shares its connections out (`config/sharedPool.ts`), since a query that waits for a locked row keeps its own while it waits: one person's requests and live events have at most half of them at a time, five of ten, all people's together leave two of ten, and those are for what is nobody's, a sign-in above all. A person whose share is in use waits for one of theirs, by turns with others who wait, and the query fails after the five seconds one waits for the pool (`NoConnectionInTime`). Whose a query is goes with the work that asks it (`utils/whoseWork.ts`), as `middleware/itsSenders.ts` says for a request and `websocket/events.ts` for an event. A route answers 500 for an error it does not know (`route` in `middleware/route.ts`), or 503 with `Retry-After` where the error says that a connection was not had in time and the request had begun nothing. Whether it had goes with the work too: every transaction says so as it begins (`noteDone`, in `prismaClient.ts`), since no change is made outside one, and so does what does something outside the database, such as deleting a stored file or sending an email; `doneOutsideTheDatabase.test.ts` finds what does and has not. An exception to a check that reads the source stands in a comment beside the code, in the words the check asks for. So a transaction that asks something through the global client while it holds its own connection takes two of its person's. The driver keeps the last hundred statements it was given, for a report of what came before a failure, so each is emptied once it is made (`lettingGo` in `prismaClient.ts`): a hundred saves of a large map or a long sheet stayed in memory otherwise. Below is an entity relationship diagram of every model, with the fields that matter here. A test checks it against the schema, so a model, field or relation that does not exist cannot stay in it. The login sessions are `LoginSession`, the `session` table that `connect-pg-simple`, and `services/sessionStore.ts` with raw queries, read and write themselves (see Authentication below). It is in the schema so the migrations make it and `prisma db push` keeps it, and `@@ignore` leaves it out of the Prisma client. The `Session` below is a game session.

```mermaid
erDiagram
    User {
        string id PK
        string email
        string displayName
        PlatformRole platformRole
        bool globalAssetManager
        bool templateEditor
        bool apiKeysEnabled
        bool isApproved
        bool mfaEnabled
        bool mustChangePassword
        string avatarUrl
        string bio
    }

    PasswordResetToken {
        string id PK
        string userId FK
        datetime expiresAt
        bool used
    }

    ApiKey {
        string id PK
        string userId FK
        string keyHash
        string prefix
        json permissions
        datetime expiresAt
    }

    Campaign {
        string id PK
        string name
        string description
        string gameSystem FK
        CampaignStatus status
        string ownerId FK
        string currentMapId FK
        json vibeSettings
        string spiritLayerStyle
        bool spiritLayerEnabled
        bool chatCooldownEnabled
        bool playersMayDraw
    }

    CampaignMembership {
        string id PK
        string userId FK
        string campaignId FK
        CampaignRole role
        string[] characterIds
    }

    CampaignInvitation {
        string id PK
        string campaignId FK
        string userId FK
        InvitationStatus status
        datetime expiresAt
    }

    Character {
        string id PK
        string userId FK
        string campaignId FK
        string name
        string gameSystem FK
        json data
        string tokenImageUrl
    }

    CharacterTemplate {
        string id PK
        string name
        string description
        string gameSystem FK
        json data
        string tokenImageUrl
        string createdById FK
    }

    Map {
        string id PK
        string campaignId FK
        string name
        string imageUrl
        int width
        int height
        int gridSize
        float imageCellSize
        float imageOffsetX
        float imageOffsetY
        string gridType
        json tokens
        json wallSegments
        json lights
        json fogData
        bool lightingEnabled
        bool fogEnabled
        bool explorationEnabled
    }

    MapExploration {
        string id PK
        string mapId FK
        string userId FK
        json explored
    }

    MapDrawing {
        string id PK
        string mapId FK
        string authorId FK
        DrawingAudience audience
        DrawingLayer layer
        string kind
        string color
        string fillColor
        int width
        json points
        string text
    }

    Asset {
        string id PK
        AssetType type
        AssetScope scope
        string uploadedById FK
        string campaignId FK
        string filename
        string originalName
        int fileSize
        string mimeType
        string thumbnailPath
        string[] tags
        datetime picturesReadAt
    }

    DocumentPicture {
        string documentId PK,FK
        string pictureId PK,FK
    }

    Message {
        string id PK
        string campaignId FK
        string userId FK
        string recipientId FK
        MessageType type
        string content
        json metadata
    }

    DiceRoll {
        string id PK
        string campaignId FK
        string userId FK
        string expression
        int result
        int target
        string outcome
        bool secret
        string[] readerIds
    }

    Session {
        string id PK
        string campaignId FK
        int sessionNumber
        datetime startedAt
        datetime endedAt
        json savedState
        string notes
    }

    PersonalNote {
        string id PK
        string userId FK
        string campaignId FK
        string title
        string content
        datetime updatedAt
    }

    DiceMacro {
        string id PK
        string userId FK
        string campaignId FK
        string name
        string expression
        string characterName
        string purpose
        datetime createdAt
    }

    CreatureTemplate {
        string id PK
        string name
        string gameSystem FK
        string source
        string challengeRating
        string creatureType
        json statBlock
        json size
        string disposition
        string displayMode
        string imageUrl
        string createdById FK
        string campaignId FK
    }

    CreatureFavorite {
        string id PK
        string campaignId FK
        string userId FK
        string creatureId FK
        datetime createdAt
    }

    TokenTemplate {
        string id PK
        string campaignId FK
        string createdById FK
        string name
        string type
        json size
        json statBlock
    }

    CampaignDocument {
        string id PK
        string campaignId FK
        string assetId FK
        string linkedById FK
        datetime createdAt
    }

    InstalledGameSystem {
        string id PK
        bool builtIn
        bool enabled
        string name
        string version
        json definition
        string checksum
        string importedById FK
    }

    SignInSettings {
        int id PK
        boolean passwordSignIn
        boolean openidEnabled
        string issuerUrl
        string clientId
        string clientSecret
    }

    SystemSettings {
        string id PK
        bool setupCompleted
        string instanceName
        bool allowRegistration
        bool requireAdminApproval
        string themeId
        string fontId
        bool apiKeysEnabled
    }

    SystemLog {
        string id PK
        LogLevel level
        string message
        json context
        datetime createdAt
    }

    LoginSession {
        string sid PK
        json sess
        datetime expire
    }

    User ||--o{ Campaign : "owns"
    User ||--o{ CampaignMembership : "belongs to"
    Campaign ||--o{ CampaignMembership : "has"
    User ||--o{ CampaignInvitation : "is invited"
    Campaign ||--o{ CampaignInvitation : "has"
    User ||--o{ PasswordResetToken : "has"
    User ||--o{ ApiKey : "holds"
    User ||--o{ Character : "owns"
    User ||--o{ CharacterTemplate : "published"
    Campaign ||--o{ Character : "has assigned"
    Campaign ||--o{ Map : "has"
    Map ||--o{ Campaign : "is shown by"
    Map ||--o{ MapExploration : "remembered in"
    User ||--o{ MapExploration : "explores"
    Map ||--o{ MapDrawing : "is drawn on in"
    User ||--o{ MapDrawing : "draws"
    Campaign ||--o{ Message : "has"
    User ||--o{ Message : "writes"
    User ||--o{ Message : "receives whispers"
    Campaign ||--o{ DiceRoll : "has"
    User ||--o{ DiceRoll : "rolls"
    Campaign ||--o{ Session : "has"
    Campaign ||--o{ PersonalNote : "has"
    User ||--o{ PersonalNote : "writes"
    Campaign ||--o{ DiceMacro : "has"
    User ||--o{ DiceMacro : "saves"
    User ||--o{ Asset : "uploaded"
    Campaign ||--o{ Asset : "scoped to"
    Campaign ||--o{ CreatureTemplate : "scoped to"
    User ||--o{ CreatureTemplate : "made"
    CreatureTemplate ||--o{ CreatureFavorite : "favorited as"
    User ||--o{ CreatureFavorite : "has favorites"
    Campaign ||--o{ CreatureFavorite : "scoped to"
    User ||--o{ TokenTemplate : "made"
    Campaign ||--o{ TokenTemplate : "has"
    Campaign ||--o{ CampaignDocument : "shares"
    Asset ||--o{ CampaignDocument : "shared as"
    Asset ||--o{ DocumentPicture : "names, as a document"
    Asset ||--o{ DocumentPicture : "is named in"
    User ||--o{ CampaignDocument : "linked by"
    InstalledGameSystem ||--o{ Campaign : "is the system of"
    InstalledGameSystem ||--o{ Character : "is the system of"
    InstalledGameSystem ||--o{ CharacterTemplate : "is the system of"
    InstalledGameSystem ||--o{ CreatureTemplate : "is the system of"
    User ||--o{ InstalledGameSystem : "imported"
```

### Key Schema Notes

- **Token data is stored as JSON inside `Map.tokens`** — tokens are not a separate table. This simplifies real-time updates (the whole token list is atomically replaced on moves). As each of those reads the whole list, a map's tokens may hold 4 MB together, their notes and stat blocks included (`utils/tokensHeld.ts`). A token added, changed or moved to the map that takes them past it, or further past it on a map stored with more, is refused, and an import leaves the last ones out. The live table's own writes put one number or flag in the place of another, which counts the same, and are not asked; nor is a character's new picture, whose address has some sixty characters at most.
- **Walls, lights and fog are JSON on the map row too** (`Map.wallSegments`, `Map.lights`, `Map.fogData`). A write to any of these columns, or to `Map.tokens`, reads the whole value, changes it and writes it back, so it runs inside `withMapsLocked` (`utils/mapTokens.ts`): a transaction holding a PostgreSQL advisory lock on the map, which reads the value through the transaction after taking the lock. Edits sent together, from the socket or the REST routes, then apply one after another instead of the later write dropping the earlier change. Writers to the same map in the backend wait their turn in the process before opening the transaction, so only one of them holds a pooled connection at a time; the advisory lock still covers any other process on the same database, and the update of a game system, which locks the maps it changes without a turn. They have it in the order they came, but no account has more than three places in the line, the turn itself among them (`PLACES_IN_A_LINE` in `utils/turnQueue.ts`): the rest of an account's changes come in at the end as those are made. So a member who sends a hundred changes of a map keeps the others waiting for three of them at most. The GM's changes go in after three turns of others, whoever's those are and the one under way among them (`TURNS_BEFORE_THE_GM`), so several members together keep the GM waiting no longer than that. One person's own changes are made in the order they were sent, what the server changes on the map because of them included, such as a number cleared as a token leaves the order. A campaign's, a session's and a file's turns go round the same way. A writer asks for that lock and for the map's row for a moment at a time (`changeThatWaits`, below) and holds no connection in between, so whoever has many maps for long, such as that update or the deletion of a campaign, takes no connection from anybody however many maps are written to meanwhile. The turn and the map together are waited for seven seconds (`MAP_TURN_LIMITS`), and then the change is given up; 100 of one account and 400 in all may wait for a turn (`MAP_CHANGES_WAITING`), a refused drop that is to be put back and a pick-up behind it among them; a put-back past that is told later, as missed news is. What a route or an event reads of a map before it waits is kept for the wait, so it leaves the map's lists out. What the pages are told of a change is sent by `withMapsLocked`'s `telling`, after the commit and before the next writer has its turn, so changes are told in the order they were stored, and a token is only ever said to have gone to players who were given it. No connection or lock is held then but for its own reads. The caller is answered once the pages have been told, a first try has failed or a second has passed since the change was saved, and the telling goes on in the map's turn, which it is given 12 seconds of (`MAP_TURN_LIMITS`), besides the time spent working out what each player sees: a read that never comes back holds its map no longer than that, and what it would then have sent is not sent. A save that ends after its turn, or whose commit fails so that only its answer may be lost, is told as missed news is (`keepNews`): the pages are sent the map as it then stands. A map is waited for only by someone shown to belong to its campaign: the REST routes ask first, a character's new picture visits only the maps of campaigns its sender plays in or runs, and the socket events that name one go through `withMapLockedFor` (`websocket/mapAccess.ts`), which refuses another campaign's map, or a prepared one a player names, before it joins the line, and asks again under the lock. The sender's role is read again there too, so a GM who handed the role over while their change waited is answered as the player they now are. The helpers that ask it, for a map and for every other change, are in [Writing a route or a socket handler](#writing-a-route-or-a-socket-handler); what each kind of change asks is in the [RBAC reference](../backend/RBAC_QUICK_REFERENCE.md#4-a-change-that-waits-asks-the-role-again). Changes of one campaign's row take their turn in the process first, as a map's do, and the steps of a session take turns of their own (`changeInTurn` in `services/changeThatWaits.ts`), so a run of them asks for the row one after another. The turn and the row are waited for with one limit between them, as any change waits (below), and the turn goes to the next change a few seconds after that whatever became of the one that had it. A change that may need a row someone has for long, as the deletion of a campaign has the campaign's and its files', is made by `changeThatWaits` and holds no connection while it waits (below). Those that ask again do it one after another, so however many wait, they have one connection between them. The deletion of a campaign or an account waits so for the rows others keep for long, the campaign's and the files' first among them, within 40 seconds and half a minute; once it has those it waits in the database for the rest, so that its long work is not begun again for a row someone has for a moment. What uses a campaign's files is read before the deletion has any row, and once it has them only the rows changed since are read (`namedElsewhereSince` in `services/assetUsage.ts`, by the transaction that wrote each), so its rows are held for the deletion itself and not for that look. Every other edit of the map waits while the turn or the lock is held, so slow work belongs before it is taken, and so does any read through the global `prisma` client, which would hold a second connection while the transaction holds one. A player's door toggle, for instance, works out their line of sight first (`doorSeenBy` in `websocket/handlers/walls.ts`), then judges the door as it reads it under the lock.
- **A change that waits for a row holds no connection.** `changeThatWaits` (`services/changeThatWaits.ts`) asks for each lock for 120 ms (`ASKING`), which an ordinary save by somebody else seldom takes, on a slow disk either. It has a connection meanwhile, so the wait is short enough for the 100 changes that may wait at once to have asked, each for one lock, before any of them gives up on a connection, which an event of the live table and a change of a map do after two seconds. `keepInStep.test.ts` holds that for the ten connections the backend has by default; with a smaller `connection_limit` in `DATABASE_URL` some of so many may give up. Where somebody has the row for longer, the transaction is undone, and the change is made again from its start after a pause of 25 ms, then twice as long each time up to a second, until its time is up: 18 seconds for a request, so that its sender is answered inside the 30 seconds the page waits and the proxy's 60, and 5 for an event of the live table (`LIVE_CHANGE`). What a request does after its change is saved and may have to wait for, such as the notice in the chat or an earlier avatar's removal, keeps the answer for a second at most (`waitAMomentFor` in `utils/backgroundWork.ts`) and goes on after it; a request with two changes to wait for gives them one limit (`until`, `beforeALiveChange`). Past its time the change throws `WaitedTooLong`, which a route answers with `503`. A turn at something one change has at a time is waited for as a change is (`turnThatIsWaitedFor`). What waits is in the backend's memory meanwhile (`utils/waitingRoom.ts`): 20 changes of one account at most and 100 in all (`WAITING_AT_ONCE`), and one past either is refused with `TooManyWaiting`. The 100 are shared out evenly: where they are taken, whoever has the most waiting gives up their latest for one who has fewer, so a few accounts that flood their own table cost no other table a change. Both are a `Refused` (`utils/refused.ts`), which a route's wrapper answers with its status and message; events answer through `toldNotMade`. An account at its own limit is refused before a transaction is opened. Those that wait ask again one at a time, account after account, so one with many waiting keeps nobody else from their turn. A change that names a `line` (one member's messages in a campaign, their rolls there, their changes of one character) waits for that member's earlier ones in it and is made after them; any others are made in the order their rows come free. What a waiting change was sent with stays in memory, and counts as under way until its request is answered or its event handled (`UNDER_WAY` in `utils/underWay.ts`). The place it has to read a whole sheet in is given back while it waits and taken again for each try (`placeInHand` in `utils/longWork.ts`), as there are few of those and the maps are read in them too. A function that waits keeps everything it has a name for, so a route or a handler gives no name to a row that it does not need after the wait; `whatAWaiterKeeps.e2e.test.ts` looks for what is kept. Changes of accounts, API keys and character templates, the import of a campaign or a package, and registration are made this way too; one that no signed-in account asks for, such as a reset link, waits as the server's own (`theServerFor`), a line for each account it is for. What the server changes once a member has changed something, such as a character's new picture on each map with a token of it, or the row of a file whose save was not stored, is counted as that member's: counted as each map's or file's own, it would be as many senders with one change each, and nobody else could have them give way. Of the pictures one member saves of a character while an earlier one is being put on its tokens only the last waits (`repaintTokensSoon` in `services/characterPictures.ts`). Who sent a change is asked of it last: until it calls `waitForTheRest` no answer it has is older than one short wait, and what waits longer after that, or is a transaction of its own, asks again when all of it is written (`askedLast.test.ts` finds each in the source). A write with no limit on its wait says why beside it: nothing keeps the row it needs for long, or nobody waits for it.
- **A change that is made is answered as made.** What a route answers with is read in the change's own transaction, or before it, or is left out of the answer where it cannot be read (`readForAnswer` in `routes/maps.ts`). A read after the change that failed would have the route say that the change had. `answeredAsSaved.test.ts` finds such reads in the source, and `noConnectionInTime.e2e.test.ts` has the routes run out of connections at each step.
- **Character sheet data is stored as JSON in `Character.data`** — the schema is validated at the API layer by game-system-specific Zod schemas (a Flexible sheet, with no game system, by `flexible.schema.ts`) but stored untyped in Postgres. This allows flexible incremental saves. Every text field a sheet stores has a length limit, from `validators/game-systems/sheetLimits.ts`, which the frontend keeps an identical copy of for its editors. Counts are limited where a list could grow without bound in play: Flexible sections, stats, list entries, table rows, columns and cells; 5E spell slots (0 to 20 a level); the 5E manual bonuses (-30 to +30); every list on a 5E, Fantasy d20 or Horror d100 sheet (500 entries, `SHEET_LIST_MAX`, through `sheetList` in `sheetLists.ts`; the editors turn an add button off at the limit), with lower limits for a 5E sheet's own skills (30) and one attack's further damage lines (10); Fantasy d20 spell slots (0 to 20 a rank, no more used than the total) and item bonuses (-30 to +30); and a Horror d100 sheet's ratings, its characteristics, skills, MOV and armour values (0 to 999, `HORROR_D100_VALUE_MAX`). A Horror d100 sheet converted from the shape before 1.7.0 can hold three firearms and four skills of its own more than other lists take, so its Firearm and own skills lists take 503 and 504; its conversion record (`converted`) has no limit of its own: a conversion writes it, a request may carry one only when it creates a character, within the body limit, and an update keeps the stored one (legacy/sheetConversion.ts).
- **A Horror d100 sheet's GM's Notes are its campaign GM's alone.** They are the sheet's top-level `notes`, kept inside `Character.data`, so the schema, exports and imports are unchanged. `utils/gmNotes.ts` holds the rule: every route and event that sends a sheet passes it through `characterForReader`, which leaves the field out for anyone but the GM of the character's campaign; a save by anyone else keeps the stored notes (`sheetKeepingGmNotes`); and a character that enters another campaign has them cleared, since they were the last campaign's GM's. The rule is written for every top-level key a system's rules list in `gmOnlyFields`, so a system that lists several has each kept to the GM. A row of an installed system the registry does not hold (`systemIsHeld`) is closed: its sheet goes to its campaign's GM alone and empty to everyone else, and every request that would change, copy or judge it, or bring it into a campaign, is answered `503`.
- **`vibeSettings` and `Session.savedState` are JSON columns** — used to persist complex nested state that changes frequently. A list never selects either, nor a map's tokens or a sheet's `data`: what is asked of many of those is read a few rows at a time (`utils/rowsAtOnce.ts`), or taken out of the column by the database (`utils/tokensInBrief.ts`). A long list is written some rows at a time too (`inBatches`, `utils/writeBatches.ts`). A request that has a whole sheet in hand, to answer with it or to change it, is made in one of the places maps are read in (`inPlaceToRead` in `utils/longWork.ts`, `middleware/withSheetInHand.ts`), three in all and two for one person, and one after another for each member, as it keeps the sheet while it waits for the database. A list of creatures or token templates, whose stat blocks come to megabytes, is read and written some rows at a time (`services/libraryAnswer.ts`), and only their text is kept while its reader takes it.
- **`CreatureTemplate` uses two scopes** — SRD creatures have `campaignId = null` (global, read-only) while custom creatures have a campaign FK. The `source` field distinguishes them (`'srd'` vs `'custom'`).
- **`DiceMacro` is private to whoever saved it**, on the same terms as `PersonalNote` and enforced the same way. Its `expression` is validated when written by rolling it and discarding the result, so a stored macro is always one the roller accepts — ordered by `createdAt` rather than `updatedAt` because these are buttons, and editing one must not move it.
- **`PersonalNote` is private to its author** — every query is scoped by both `campaignId` and the signed-in `userId`, and a note belonging to someone else answers 404 rather than 403 so the response cannot confirm that it exists. Nobody reads these but the person who wrote them, the GM included. Removing a member, or their leaving, keeps both kinds of row; `GET /api/campaigns/left`, `/left/:campaignId`, `/left/:campaignId/notes` and `/left/:campaignId/notes/:noteId` let the author read their own afterwards, only while they are not a member, and deleting the campaign deletes them. The lists carry titles only. A note's text comes from `/notes/:noteId` one note at a time, or from `/left/:campaignId/notes` for all of a campaign's notes in one answer, which the Download button uses: it is written out ten notes at a time, since a campaign can hold 200 notes of 100,000 characters, and limited to 60 requests an hour per user.
- **`CreatureFavorite` is a per-campaign, per-user join table** — with a unique constraint on `(campaignId, userId, creatureId)` to prevent duplicate favorites. Cascade deletes ensure cleanup when creatures, users, or campaigns are removed.
- **`CampaignDocument` shares a document with a campaign without copying it.** A document is an ordinary `Asset` of type `DOCUMENT`; the join row, unique on `(campaignId, assetId)`, is what lets a `USER`-scoped rulebook be read by the members of every campaign it is linked to. It is the one place the asset read rule looks beyond scope: `canReadAsset` is the single function both the serving route and the linking route consult, so a GM cannot link a file they could not read themselves; and linking further requires the document to be the GM's own or `GLOBAL`, so a share into one campaign cannot be forwarded by a member of it who runs another. A GM who is a platform admin can read every document, so passes the first check, and is held to the second like anyone else: an admin links only their own documents and global ones, the rule a track for atmosphere audio follows. Unlinking revokes access; deleting the asset removes its links, and deleting the campaign leaves the document intact.

---

## Authentication & Authorization

### Session Authentication

CozyVTT uses **express-session** with **connect-pg-simple** to store sessions in PostgreSQL, through a `pg` pool of its own (`sessionPool` in `config/session.ts`), apart from the Prisma client's. The pool is built from the same reading of `DATABASE_URL` (`databaseConnectionSettings` in `config/prismaClient.ts`), so its size follows `?connection_limit=`, and the store names the schema `?schema=` gives: the sign-ins sit beside the tables, where `services/sessionStore.ts` ends them. This means sessions survive server restarts and scale to multiple processes.

Every password hash and check goes through `hashPassword` and `verifyPassword` (`services/auth.ts`), which run at most `HASH_SLOTS` (2) at once: Argon2id takes 64 MB a hash and a libuv thread, which file reads share. At most `HASH_QUEUE_MAX` (50) wait, each for at most `HASH_WAIT_MS` (10 seconds, inside the sign-in limiters' 15-second wait); past either the call throws `ServerBusyError`, which each route that hashes answers with 503, never counting it as a wrong password. The line is first come first served and a correct password is never counted, so one address could keep it full by itself: every route that hashes runs `hashingPerAddress` (`middleware/hashingPerAddress.ts`) first, which lets one address have `HASHING_PER_ADDRESS` (2) such requests running at once, keyed as the limiters key addresses, and answers a third 429 without counting it. Backup codes are hashed one after another, so a request takes one place in the line at a time, and a backup code is checked against all of an account's stored codes in one turn (`firstMatchingHash`), so a busy server refuses the check before it starts and never partway, with some codes compared and no wrong code counted. A sign-in for an email with no account is checked against a dummy hash, so it takes as long as a wrong password; `server.ts` has it made as the server starts (`makeDummyPasswordHash`, outside the line), so that sign-in takes one turn as a known email's does, and the first such sign-in makes it if that failed.

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    participant DB as PostgreSQL

    C->>S: POST /api/auth/login {email, password}
    S->>DB: Read the user (Prisma)
    DB-->>S: User record
    S->>S: Verify the argon2id hash
    S->>DB: Create session record (session store)
    S-->>C: Set-Cookie: cozyvtt.sid (httpOnly, sameSite=lax, Secure over HTTPS)

    Note over C,S: Subsequent requests
    C->>S: GET /api/campaigns (Cookie: cozyvtt.sid)
    S->>DB: Look up session
    DB-->>S: Session + user id
    S->>S: req.session.userId names the user
    S-->>C: 200 response
```

A session expires after an hour with no requests (`SESSION_MAX_AGE`; "Remember me" makes it 30 days), and each request starts the hour again. It also ends `REMEMBER_ME_MAX_AGE` (30 days) after it was made, however active: `signedInAt` is set at sign-in and checked by the guards, `GET /api/auth/me` (which shares the guards' check, `withinSignInLimitOr401`) and the socket handshake (`services/signedIn.ts`), and a session from before the field existed is stamped when next seen. A guard that refuses an aged-out sign-in also ends that sign-in's live connections. Each socket caches `signedInAt` at the handshake, and `websocket/signInSweep.ts`, started with the Socket.io server and stopped when it closes, ends every minute each socket past the limit, and every fifth minute also reads each socket's session from the store (`socketSignIn` in `websocket/auth.ts`) and ends those whose sign-in is gone, each with `campaign.access.revoked` and a disconnect. A session the store cannot read is left connected, logged once a sweep; joining a campaign treats it as ended. A live event that has waited more than a second to be made reads its sender's session too, and one whose sign-in has ended, or whose session cannot be read, changes nothing (`askSignInOf` in `websocket/auth.ts`). A request that changes a map, a campaign, what is kept in one, a file, a character, a character template, a note, a saved roll, a profile or an invitation does the same in the change's own transaction (`holdToSignIn` in `middleware/stillAllowed.ts`, by way of `senderOf` in `services/gmNow.ts` where the GM's role is asked too, of `writeAsSender` there where a write is the person's own, and of `whoSent` there for a service that is given who asks, such as `changeAsAdmin` in `services/platformAdmins.ts`), a second after its sign-in was read (`noteSignInRead`): the session from the store, which has connections of its own, or the API key on the transaction's. Taking a member out and changing a role read the database as it was when they began (`utils/serializable.ts`), so they first ask for locks on the key, its owner and the server's settings (`noticeKeyChanges` in `middleware/apiKeys.ts`): one changed since refuses its lock, and the transaction is run again. The refusal undoes the change, and is answered as a guard answers it. The routes that change an account, its API keys or the instance ask in the same way: the password, the two-factor settings, the account's deletion, and what the Admin Panel changes. A change with no transaction of its own (a sign-in lock, leftover uploads, a restore, which asks once its safety backup is made, before the database is replaced) asks just before it is made. The routes that sign somebody in or out, register them or reset a forgotten password never ask. A dice roll asks as it is stored, and explored ground, which is written up to a second after it was reported, asks for each sign-in that reported some of it. Each completed sign-in (the password step without two-factor authentication, the code step with it, the provider's, a registration that signs the person in, and the setup wizard) goes through `signIn` in `routes/auth.ts`, which makes the session on a new id, stamps the account's `lastLoginAt` (`GET /api/auth/me` stamps one still empty, for an account signed in before every sign-in was stamped) and removes the account's oldest sessions beyond 20 (`capLoginSessions`). An account can be deleted, or its password or role changed, while that waits for its row, and the guards read the session alone: so once the session is stored `signIn` asks whether the account is still there with the password that was proved and the role the session has, and where it is not it ends the session and the sign-in is answered as a wrong password. Where a restore overtook it, it ends the session and the answer is the restore's (a registration, whose account is made by then, answers that it may have been: `signInAsNew`), and so does `holdForMfa`, which stores the session of a sign-in that waits for its code: storing one waits for the session table while that is replaced, and goes on in the restored one. What ends an account's sessions does so in its own change's transaction (`destroyUserLoginSessions`), so that neither is done without the other, and once more when that has committed (`endSignInsMadeMeanwhile`), so whichever comes second finds the other. A demotion, and a sign-in through the provider that links an account or changes its role, end them only once committed, before anything is logged: their transactions are serializable, and PostgreSQL refuses one that meets a session written meanwhile, as every answered request writes its own. A sign-in that waits for its code keeps which password it proved as a keyed digest of the stored hash (`passwordMark`), and `signIn` compares that; one through the provider proves none. A session that was ended is never stored again: a request writes the session it changed as it is answered, and a sign-in writes its own a second time then, so `PgSession` in `config/session.ts` makes a row the first time a new session is stored and after that only changes it where it still is. It also ends a new session whose account was deleted before it was stored. The session row holds the user id and role, `signedInAt`, `mustChangePassword` and the MFA pending fields. Three kinds of activity make no requests, so they ping `GET /api/auth/ping` every ten minutes through `services/sessionKeepAlive.ts`: the campaign page while its live connection is up, a file on its way (`sendFile` in `services/api.ts`; the server asks the sign-in again once it has arrived), and whatever holds something typed and not saved (a character sheet editor, a form, a note, a chat message in the box or Not sent, a formula in the Dice panel, a label for the map, and Mapmaker with paint not saved), through `hooks/useUnsavedWorkGuard.ts` (at once when the changes appear too, since the hour may be nearly up). A campaign export and a restore are one long request each, and the server renews the sign-in they came with until they are over (`keepSignInFromRunningOut` in `services/signInOfRequest.ts`). When a request answers 401 on a page that needs a session, the API client's interceptor normally sends the browser to the sign-in page, carrying the page as `?next=` so signing in returns to it (`utils/returnTo.ts` follows only a path on this origin that is not a public page). While such an editor holds unsaved changes, or something shown once is on screen, it does not: `services/unsavedWork.ts` keeps the page where it is and reports the lost sign-in to `services/signInEnded.ts`, the one place that holds it, and the editor says so, with a link to sign in in a new tab. Any request that succeeds clears it, except one the server answers to anyone, which passes `forAnyone`. The session cookie is shared between tabs, so the editor's Save works once that sign-in is done. As the page is come back to, the guard asks whether the browser is signed in again (`askWhetherSignedInAgain`); then the notices go, a note is saved and the campaign page joins its table again (`WebSocketContext`). Text that is a campaign's (`ofCampaign`: a note, a roll, a chat message) does not keep a member who was taken out of it on its page, since they cannot save it any more. A form that is new and holds what somebody typed says so with one line, `components/common/KeptWhileSignedOut.tsx`, which takes the guard and shows `SignedOutNotice`, or takes the hook itself. `src/__tests__/typedWorkKept.test.ts` fails for a file with a box to type in that does neither and has no comment that says why ("Not kept here"); `signedOutKeeps*.test.tsx` sends the forms signed out, over the real API client. A form must stay as it is when it is refused: a dialog that closes on an error keeps open on this one (`signInHasEnded`). A call made with `skipAuthRedirect` reports it as well, where its 401 has the `code` of one for nobody signed in (`signInHasEnded` in `utils/errors.ts`, held to the server's codes by `keepInStep.test.ts`), which a wrong password's has not. A note is saved as its page is left (`useLeaveGuard`), and `PersonalNotes` asks only where it could not be. A sign-in that reached its age limit answers with `code: 'SIGN_IN_EXPIRED'`, and its sentence is kept in `sessionStorage` (`services/signInNotice.ts`) for the sign-in page to show once. The calls that check the current password or a code while signed in (change password, delete account, MFA disable, backup codes, MFA setup, an email change) answer 401 for a wrong one; they pass `skipAuthRedirect`, and their forms show the message; nobody signed in, they keep what was typed as any form does. Where no notice is on the page, the form shows **Sign in** beside its message (`common/SignInAgain.tsx`), which asks what holds the page before it loads the sign-in page. The sign-in check at page load treats only a refusal (a 4xx other than 408 and 429) as signed out; no answer or a server error shows "Can't reach the server" on protected pages and retries. A sign-in that succeeds meanwhile cancels the retry and clears the notice, and the answer to a check still on its way is dropped (`authEpoch` in `contexts/AuthContext.tsx`).

### Personal API keys

A script or another tool can call the REST API with a personal API key, sent as `X-API-Key: cozy_...`. The key acts as the person who made it, narrowed to the permissions they gave it; the guards, the password-change and administrator MFA gates and every handler's own checks run for it as for its owner's sign-in, so it never does more than they could. Outside the administration permissions it acts as an ordinary user whatever its owner's role.

- **Who holds keys.** Administrators, and anyone an administrator turns `User.apiKeysEnabled` on for; never an account awaiting approval. `SystemSettings.apiKeysEnabled`, off until an administrator turns it on, allows them at all: off, every key is refused and the management routes answer 403, except listing and revoking, so a leaked key can be found and revoked before keys go on again. Both are read on every key request, so taking either away stops existing keys at once (`services/apiKeys.ts`).
- **What is stored.** `cozy_` and 32 random bytes; the `ApiKey` row keeps its SHA-256 hash (unique, the lookup's index), the first 12 characters to tell keys apart, its permissions, an optional expiry and when it was last used, written at most once a minute. The key itself is in the answer that makes or replaces it and nowhere else. Keys go with their owner's account.
- **A key request never uses a session.** `skipSessionForApiKeys` wraps the session middleware, so a request that sends the header loads, saves and renews none, even beside a valid cookie, and sets no cookie. `authenticateApiKey`, on `/api` after the general limit, looks the key up and reads its owner as they are now, and gives the request a session object that is never stored, holding the owner's id and current role. Once the gate has placed a route outside the administration permissions, it sets that object's role to `USER` for the request; the MFA gate before it has seen the real one, and code that decides an administrator's power reads the role from the session. A change of a file needs the account's own role to say so too (`isAdminNow`), which can only take the power away. A key that does not exist or has expired answers 401 and is counted against the address by a failure limiter (20 in 15 minutes, then 429); only those count, and the 429 is checked only for a wrong key, so a correct key is never held back. Live connections take the session only; a key opens none.
- **The route gate.** Express runs a matched route's handlers through `Route.prototype.dispatch`; `installApiKeyRouteGate` puts a check in front of it once per process, so it sees the route Express actually matched, never the address as asked. `createApp` notes each router it mounts with its path (`recordRouterMounts`), and `registerApiKeyRoutes` gives every route its full path, as written in the code. `routeAccess` (`services/apiKeyPermissions.ts`) places that path under one permission through `ROUTE_RULES`, the first match winning; `GET` and `HEAD` need Read, every other method Read and Write, unless the rule is marked read-only. A rule that places a route names its method and path; only an exclusion covers a prefix. A route no rule names, one the table never saw, one marked `EXCLUDED`, and any route reached with the header but no checked key, are refused with 403. Router-level middleware runs before the gate, so routers mount only guards there; `apiKeyRoutes.e2e.test.ts` checks that, that every rule and permission is used, that no catch-all places a route and no administration route needs more than Read, pins every route's permission and level or exclusion in `PLACEMENTS`, and sends a key with no permissions to every route.
- **Never with a key.** Sign-in and the account's own credentials (`/api/auth/*`), setup, `/api/config` and `/health`, key management (`/api/api-keys/*`, which also refuses a key request itself, as a second lock), the admin routes that set or send someone's credentials or let them sign in, every backup route but the list, a backup's download, which holds every password hash and MFA secret, saving the settings, the test email, deleting orphaned files or an account, deleting a campaign with its `deletion-files` preview, the GM hand-over, every `/api/admin/game-systems` route and `POST /api/campaigns/import/game-system`, and the discards of kept sheet values. So the administration permissions are read only. `*` floors only the permissions marked `inEverything`, never an administration one, so a permission added later reaches existing keys only when marked. Inside routes a key may use, `assertSignedInSession` refuses a change to an email address, a role and the three permission flags; sending the stored value is no change.
- **Managing keys.** `/api/api-keys` (`routes/apiKeys.ts`). A person manages only their own; someone else's key answers 404. Listing and revoking one's own need no API keys on the account. Making, regenerating and widening a key ask for the current password (`passwordCheckLimiter`), and each change writes an activity log line, never the key. An administrator may list every account's and revoke any, written to the activity log, but cannot change or replace another's, so nobody is handed a secret for someone else's account. A backup keeps the keys, and the restore's answer says to review them. The permissions offered come from the routes: the administration ones to administrators only, and Read and Write only where a route writes; a level not offered is refused, not lowered.

### Sign-in through an OpenID Connect provider

`routes/openid.ts` sends the browser to the provider and takes it back; `routes/adminSignIn.ts` holds the settings. Neither can be reached with an API key.

- **Settings.** The `SignInSettings` row with any environment variable laid over it (`services/signInSettings.ts`). Kept apart from `SystemSettings`, whose whole row an API key with the Settings permission may read. A password always works while the provider's settings are incomplete. A provider address must be `http://` or `https://`, and in production `https://` unless its host is loopback, private or a name without a dot, the authorization endpoint unless loopback (`addressRefusal` in `utils/providerAddress.ts`, with `OPENED_BY`): the validator holds saved and pinned values to it, and `endpoints()` in `services/openid/provider.ts` refuses any that reach it anyway, discovered ones included. Autopopulate (`POST /api/admin/sign-in/discover`) has its own limiter, 20 in 15 minutes per administrator.
- **The flow.** State, nonce and PKCE verifier travel in an encrypted cookie (`utils/sealed.ts`), so nothing is kept on the server and any replica can finish a sign-in. `services/openid/provider.ts` exchanges the code, sending the client secret by HTTP Basic unless the discovery document's `token_endpoint_auth_methods_supported` lists `client_secret_post` without `client_secret_basic` (`clientAuthMethod`; the document is asked for this even when every endpoint is set by hand, and an issuer URL that gives none is not asked again for ten minutes), and checks the ID token with `jose`; its signing keys are read again when needed.
- **Accounts.** `services/openid/account.ts` finds an account by `User.oidcIssuer` and `User.oidcSubject`, links one by verified email (never an administrator's), or makes one for a verified address (or its owner connects it, `POST /api/auth/openid/connect`), and brings its role and permissions in step. `User.passwordHash` is null for an account only the provider signs in.
- **Confirming a change.** `services/confirmIdentity.ts` is what every route that asks for the current password calls, except the password change, which answers 400 `No Password` to an account without one. For an account without one it takes a fresh sign-in at the provider, once, within five minutes.

### Role-Based Authorization

Authorization is enforced at two levels, both by middleware named in the route declaration or mounted on its router:

1. **Platform level** — `requireAdmin`, after `requireAuth`, which checks the role stored in the session. The admin routers mount the pair ahead of every route they hold (`router.use` in `routes/admin.ts`, on `/orphaned-files` in `routes/adminStorage.ts` and on `/game-systems` in `routes/adminGameSystems.ts`); the admin routes of `routes/users.ts` name both, and `GET /api/campaigns/admin/all` uses `adminOnly`, the same pair from `middleware/compose.ts`
2. **Campaign level** — the guards composed in `middleware/compose.ts` (`campaignMember`, `campaignGM`). `loadCampaignMembership` reads the caller's `CampaignMembership` from the database for the `:campaignId` in the route's path, directly or through a router mounted with `mergeParams`, and never for a campaign id in the body; `requireGM` or `requireCampaignMember` then judges its role. The role comes from that row, never from the request

```typescript
// Example: a GM-only route. campaignGM is [requireAuth, loadCampaignMembership, requireGM];
// a non-member gets 403 "You are not a member of this campaign", a player or
// spectator 403 "This action requires the GM role".
router.put('/:campaignId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  // req.campaignMembership is set and has role GM
});
```

### Ownership is a separate axis from the GM role

`Campaign.ownerId` and `CampaignMembership.role === 'GM'` are different facts.
They name the same person in a campaign whose creator still runs it, which is
most of them — and that coincidence is why five call sites independently worked
out "the GM" by looking up the owner, and only diverged once the GM seat became
movable (`PUT /api/campaigns/:id/gm`).

Decide **"is this user the GM?"** from the membership, never from `ownerId`.
Ownership decides three things: only the owner (or an admin) may delete the
campaign, so that the destructive power stays with whoever created it; the
owner may always hand the GM seat on; and the owner cannot be removed from the
campaign, so a handover can never lock an owner out. Ownership moves only when
the owner's account is deleted, to the sitting GM. The frontend asks
`src/utils/campaignRoles.ts`, which exists so the answer has one home rather
than five.

### Roles are a snapshot on an open socket

`socket.role` is read once, when the socket authenticates to a campaign, and
trusted by every gated handler thereafter — the right place to read it from,
since a handler must never take a role off the wire, but it means the value
goes stale if the role changes underneath it. A GM transfer therefore updates
connected sockets in place (`applyRoleToLiveSockets`) and broadcasts
`campaign.gm.transferred`, rather than waiting for a reconnect. REST needs no
equivalent: `loadCampaignMembership` reads the membership per request.
`authenticate` takes the new campaign's room and role with nothing awaited
after its membership read, so a change made while it tells the old campaign
finds the socket in the new room, and it reads the membership once more and
applies what it finds (`settleMembership` in `websocket/events.ts`) before it
sends `authenticated`, so a state request the client makes on hearing it is
answered with the settled role.

Taking access away works the same way. Removing a member, a member
leaving (`POST /api/campaigns/:campaignId/leave`) and deleting a campaign
make the affected sockets leave the room and forget the campaign
(`clearCampaignFromLiveSockets`, through `tellTableMemberLeft` in
`services/campaignMembers.ts` for the first two, and
`clearDeletedCampaignFromLiveSockets`), and ending a sign-in closes its
sockets (`endLiveSockets`; a restore ends every socket with
`endEveryLiveSocket`). Each socket is first sent `campaign.access.revoked`
with the reason (`removed`, `left`, `campaign-deleted`, `signed-out`). A join
refused because the campaign is gone or the user is not a member
(`authenticateCampaign` in `websocket/auth.ts` says which) is answered the
same way, with `campaign-deleted` or `not-member`, after the socket has left
every campaign room. `takeMemberOut` records why the member went out, just
before the delete commits, and keeps it for a minute
(`websocket/memberDepartures.ts`, in the process's memory), so a join that
finds the membership gone, refused or caught by `settleMembership`, is told
`removed` or `left` while that is recent. On the client, `socket.ts` stops
reconnecting after it, the connection badge shows the reason, and
`hooks/useAccessRevoked.ts` on the campaign page goes to the dashboard with a
notice, or to the sign-in page, unless an editor holds unsaved changes. After a
removal, a leave or a deletion it goes once they are saved or discarded
(`onUnsavedWorkReleased` in `services/unsavedWork.ts`). What is the campaign's
alone, such as a note, can be saved no more, so it neither keeps the page nor
is asked about (`ofCampaign`, `leavePageUnasked`). The dashboard takes
the campaign's place in the browser's history, once an open sheet's own entry
is off (`offTheSheetEntry`), as it does for a campaign the server refuses
(`CampaignContext`). Back to an older entry of the campaign asks the server
again, is refused, and goes to the dashboard. A changed role and an archived
campaign keep the page.

### MFA (TOTP)

MFA uses the `otplib` library for TOTP secrets, setup links and verification. A new secret is 20 random bytes written in base32; the secrets stored before 1.5.2, made by an earlier library as 20 printable characters in base32, are read the same way. A code must be exactly six digits, and anything else is refused before it is checked. One 30-second step either side of the current one is accepted, for clock drift. Every check goes through `utils/totp.ts`, which accepts each code once: it remembers the last 30-second step accepted for each account and refuses a code from that step or an earlier one, at sign-in, when MFA is turned on and when it is turned off. That record is kept in the backend process's memory, which is sound for the single production process; a restart forgets it, and more than one backend process would need it moved to the database. The sign-in code step is rate limited per address (an IPv6 address by its /56 network) and, separately, per account. Backup codes are hashed with Argon2id, like passwords, and shown to the user only once. A code that matches is removed with one conditional `UPDATE ... array_remove` that only succeeds while that hash is still stored, so two sign-ins racing on a code cannot both use it and cannot write back a list that brings another code back.

### Administrators must use MFA

An administrator cannot turn MFA off (`POST /api/auth/mfa/disable` answers 403), and one without it has seven days to set it up (`ADMIN_MFA_GRACE_MS` in `services/adminMfaPolicy.ts`). The exception is an administrator the sign-in provider asks for the second factor instead (`providerAsksInstead`): the provider is ready, `skipTwoFactor` is on, and the account is connected to the provider and either has no password or password sign-in is off. Its `adminMfaDeadline` is null, so neither the banner nor the gate below applies. The seven days run from the latest of five moments: when the rule started on this instance, when the account was created, when it was made an administrator, when another administrator last reset its MFA, and when an invitation link set its password. All but the account's creation are read from the activity log, so the rule needs no column. The first time the rule is needed, a line is written there, and the earliest such line is its start, which gives an upgraded instance's administrators a full week. A promotion and a Reset MFA are logged with a mark that starts the account's week again, and so is an invitation link setting the password (`POST /api/auth/reset-password` with a link that lasts longer than a reset link, for an administrator with no `lastLoginAt`), since the invitation itself lasts a week. The start and each account's mark are kept in the process once read; a restore, which may put another log in their place, forgets them (`resetAdminMfaPolicyCache`).

Until the deadline, the signed-in user the server returns carries `adminMfaDeadline`, which the pages show as a banner; when it cannot be read, `clientUser` in `routes/auth.ts` leaves the field out, so a database error never fails a sign-in or `/auth/me`. After it, `middleware/adminMfa.ts`, mounted on `/api` after the password-change gate, answers every request 403 with `code: 'MFA_ENROLMENT_REQUIRED'`, except MFA setup and its verification, change password, sign-out, `/auth/me`, `/auth/ping`, `/auth/appearance` and `/config`; the API client then sends the browser to the MFA setup page. The gate reads the account once on each request a signed-in administrator makes, and ordinary users are not read. That read also refreshes the role the session holds: an administrator demoted while signed in loses the admin guards on their next request, and a session whose account is gone ends there. A database error lets the request through, so a passing fault cannot lock every administrator out. The live connection holds such an administrator to the same deadline (`pastAdminMfaDeadline`, shared with the gate): the socket handshake and every `authenticate` refuse them with `Unauthorized` and close the connection (`websocket/auth.ts`), and the page's check of its sign-in then meets the 403 and goes to the MFA setup page. A database error while the deadline is checked lets the connection through there too.

---

## WebSocket Architecture

### Connection Lifecycle

```mermaid
sequenceDiagram
    participant C as Client (socket.ts)
    participant S as Server (websocket/)

    C->>S: socket.connect() (the handshake carries the session cookie)
    S->>S: Verify the session (signInOf in handshake.ts), or refuse to open
    C->>S: joins the table, within ten seconds
    S->>S: Verify the session once more (authenticateSocket)
    S->>S: socket.join(userId)
    S-->>C: emit('connected')
    C->>S: emit('authenticate', { campaignId })
    S->>S: Verify the sign-in is still live + campaign membership
    S->>S: socket.join(campaignId), leaving any other campaign room
    S-->>C: emit('authenticated', { role })

    Note over C,S: Session active

    C->>S: emit('dice.roll', { expression, secret })
    S->>S: Parse + evaluate expression
    S-->>C: emit('dice.rolled', result) [to all in campaign]
    Note right of S: a secret roll goes as dice.rolled to the roller alone and as dice.rolled.secret to the GM's sockets, and a GM's roll from a token to those sent the token

    C->>S: socket.disconnect()
    S->>S: socket.leave all rooms
```

### Reconnecting

socket.io retries a dropped connection for as long as it takes, backing off
to 30 seconds between tries, and the client builds a new socket the same way
after the server closes one (a restart closes every socket). A socket the
server refuses before it joins (too many tabs, a sign-in it no longer
accepts) is retried only five times in a row. Leaving the campaign page
(`socketClient.disconnect()`) ends all of this: it forgets the campaign, cancels
the pending retry and the connect under way, whether or not a socket is held.
`WebSocketContext` follows
every socket from the moment it is built (`socketClient.onCreated`), counts
each `authenticated` as a join (`joinedEpoch`, which drives the catch-up
after every join, Retry included) and as connected, retries a first connect
that left no socket behind, and reconnects at once when the page becomes
visible again. The page reads the campaign, its map, the chat, the dice log and
the roster while it connects, and what changed before it had joined reached it by
no event. So whatever was read, or began to be, before a join is read again once
that read is in (`useOnRejoin`), the first join's too. The table's map is left out
where its own read began after the join.

### Answers and refusals

A request sent with an acknowledgement is answered through it, once, with
`{ ok: true, ... }` or `{ ok: false, error }` (`websocket/ack.ts`), and then
sends no `error` event: `chat.message`, `dice.roll`, `dice.clearHistory`,
`wall:add`, `wall:remove`, `wall:split`, `wall:update`, `walls:replace`, `light:add`,
`light:remove`, `light:update`, `lights:replace`, `fog:operation`, `drawing:add`, `drawing:remove`,
`drawing:clear_mine`, `drawing:clear`, `initiative.reorder` and
`atmosphere.audio.set` take one, and the web client shows the answer where the request was made
(the chat row's **Not sent**, the Dice panel's banner, `hooks/useTableRoll.ts`
for rolls from a sheet or a menu, which sends none the shared dice parser
refuses and gives its reason in the same message, the draw tool, which takes back a
refused stroke, erase or clear and shows the reason, and the wall, light, fog and door tools and their panels, which send every edit through `map/useMapEdits.ts`. After one that was refused or got no answer what is stored is asked for until it comes, and shown, `map/editsUnderWay.ts`; a whole list of walls is put back at once, `map/wallLightCaps.ts`, and a wall or a light that was only added is taken away. The initiative tracker and the Atmosphere panel go back to the order and the sound the table has). Every other refusal is an `error` event,
and the campaign page shows each one as a message (`TableRefusals.tsx`), once
the page has joined the campaign. No panel listens to `error` for itself.

A change made while nothing reaches the table is not sent, and is not kept to be
sent later. Every one goes through `services/socket.ts` (`sendChange`, or
`askFor` for one that is answered) or `map/useMapEdits.ts`, which first ask
whether this connection has joined the campaign. If it has not, the caller is
told at once and puts back what it drew, and `TableRefusals.tsx` says why in one
message, however much was tried; chat, the Dice panel and a label for the map say
it where it was typed. A change on its way as the sign-in is found to have ended
is put back in the same way.

Why something at the table cannot be done now is
worded and ordered in one place, `utils/whyNot.ts`, for every control that
shares its act with another: they only watch, the session is paused or has
ended, nothing reaches the table, it is not theirs, the GM has not allowed it.

### Room Structure

Sockets join two rooms, keyed by raw id (no prefix):

- `<campaignId>` — all connected members of a campaign
- `<userId>` — per-user room: it counts a user's open sockets, carries `invitation.received`, and is how a role change, a removal from a campaign or a leave, and an ended sign-in reach every socket of that user (`websocket/utils.ts`)

### Spirit Layer Security

Token data is filtered **per-client** before being broadcast. The server maintains two views of the token list:

- **GM view** — all tokens, both layers, all metadata including GM notes
- **Player view** — the tokens on the plane the player is on (the spirit layer once they have crossed over or the GM has revealed it to everyone, otherwise the material plane), never a hidden token, and, when dynamic lighting is on, only tokens the visibility rule says the player sees. Each token is then trimmed for that recipient by `tokenForRecipient`, which copies only the fields listed in `PLAYER_TOKEN_FIELDS` (`tokenMask.ts`), so a field added to tokens later reaches no player until it is listed: no `notes` or `statBlock`, `hp` only for their own token or one whose HP bar is on, `sightRadius` and `creatureTemplateId` only for their own, and an obscured token they do not control masked by `tokenMask.ts`

This filtering lives in `src/utils/spirit-layer.ts` and is applied before each client receives its payload: by the map fetch and the token update's reply over REST, and by the token, spirit, `map.change` and initiative handlers over the socket. The initiative order is projected per recipient through the same role filter and the map's fog (`leftByFog`, on a lit map too), so a combatant that is hidden, on the other plane, under the fog or on a map the campaign is not showing is absent, the turn with it, and a combatant's name, picture and hit points are what the map would send that player; the lighting rule is not applied to the order, so a combatant in the clear and out of a player's sight is still listed. A roll for a combatant some member's order leaves off is a secret roll (`playersToldOfRoll` in `websocket/tokenRolls.ts`); one the GM makes goes to those whose order has it too. The order is sent again when the fog crosses a combatant (`orderCrosses`, `orderCrossedBy`), and never to a player who has that very order already (`lastOrders`), which would tell them that something they are not sent had changed. While the turn is a combatant's they are not sent, the round stays that of the last turn they were, and a player whose order lists nobody is sent the state of no fight (`projectCombatState`). Its character (`characterId`, which the tracker opens a sheet from whatever map the token is on) is the one exception: it is named to a player only on a combatant whose token the map sends them, the lighting rule included, so the order tells them no more of who a combatant is than the map does. For fan-out to many players, visibility is resolved for all viewers in a fixed number of queries per event rather than one lookup per socket.

Walls are not filtered by sight, since each browser works out its own sight from them, but a lock is the GM's: `wallsSentTo` sends anyone but the GM a `door-locked` door as `door-closed` (`spirit-layer.ts`). Lights are. `lightsSentTo` sends a player, on a lit map, the lights whose reach shares ground with what one of their own tokens looks out on, and everyone but the GM none of any other map. On a map with fog, some of that ground has to be on a square their page shows, a revealed one or one under a token they are sent (`squaresShown`), since the fog covers the rest whatever lights it. Whether two such polygons share ground is asked along a net of lines, eight to a cell each way (`utils/litGround.ts`), leaving out what is no thicker than the gap a ray can slip through where two walls meet. What is looked at for one member has a ceiling (`LOOKED_AT_MOST`, `CROSSINGS_AT_MOST`), for a map made to hold the server up: a thousand tokens of one player among five thousand walls, and two hundred lights. Past it the player's later tokens are taken to see nothing more, and what an outline of very many corners encloses is asked along fewer lines. So has the casting of the rays from one token or light, counted in tests of a ray against a wall (`visibilityInSteps` in `raycasting.ts`): one that costs more, as where thousands of walls lie heaped on one spot, is cut short and sees or lights nothing. A token may cost four times what a light may, and a dungeon of 5,000 walls on a map of 500 by 500 cells comes to about a sixth of that. The page casts by the same limits (`SIGHT_LIMITS`, `map/vision.ts`), so it draws as unseen what its player is not sent, in the GM's preview of them too. Which tokens and lights those are, a warning in the log says, and `sight:limited` to the GM's pages, which show it over the map (`websocket/cutSights.ts`, `SightLimitedNotice`): whenever a player's sight was worked out and part of it given up on, the map is read again some seconds later and each GM's page sent the list where it is another than it was last sent. So a member is sent less than they would be and never more. How far it goes depends on their own tokens, the walls, the map's size and its fog, and for one light on that light, so no light or token they are not sent changes which others they are. Every path that sends walls or lights applies them: the map fetch and `map.changed` (`filterMapData`), `walls:request` and `lights:request`, the REST reads, and the live edits. A wall's edit goes out per reader through `tellingChange` (`websocket/shared.ts`), and a player is sent nothing for one that leaves their copy as it was, a closed door locked or unlocked for one (`wallChangeSentTo`, `wallsReplacedSentTo`), since the event alone would tell them something had happened there.

A light's edit goes to the GM as its own event, and to anyone else as what it made of the lights they are sent (`tellingLights` in `websocket/lightNews.ts`). `websocket/lightsHeld.ts` keeps the lights each connection was last sent, of one map, until it closes, and `tellLights` sends the difference: nothing, one light's event, or the whole list. Everything that tells a page of its lights goes through it: a light's edit, a token put down (`tellOfDrop`, ahead of the tokens it now sees), a fog operation (`tellingFogChange`, ahead of the fog), and every change that sends the page the map (`tellMap`), a wall's or a door's included. The page takes its lights from those events and its own request, and leaves them as they are when it is sent the map it has open again, so `tellMap` tells it of a difference ahead of the map. A map asked for over REST is answered outside the map's turn, so `tellLightsSince` follows the answer where the map has changed since it was read, or a page of the member's was last sent other lights: it works them out again in the map's turn and sends that member's own pages the whole list where it differs. The member's next request does not wait for that (`noteLightsAnswered`): one such telling is under way for a member and a map, and one more follows for all that was answered meanwhile. A member whose role changed is sent both whole lists, walls and lights (`MapNews.newRoles`).

On a lit map a change that made something else of what a player is sent is followed by the map (`resendSightAfterChange` in `websocket/sightResend.ts`): of a wall, to every player (`wallChangeReachesPlayers`, `playersWallsMark`), and of a light, to the connections it changed anything for. The initiative order follows that map, to those for whom it changed: which character a combatant is goes by their sight.

A whisper is a `chat.message` with a `recipientId`. The server checks the recipient is a current member of the campaign other than the sender (`whisperRecipient` in `services/permissions.ts`), stores it as a `WHISPER` with `Message.recipientId`, whatever the payload says of its type, and sends it to the sender's and the recipient's sockets in this campaign alone: never through the user room, which spans every campaign the user has open, and to the GM only when the GM is one of the two. `GET /api/campaigns/:campaignId/messages` leaves out every whisper the caller neither sent nor received. Whispers are ordinary rows, so they are in the database and its backups.

A map is read by the GM always, and by anyone else only while it is the campaign's current map (`canReadMap` in `services/permissions.ts`). The map routes, the walls, lights, fog and exploration requests and the asset reads a map's use grants all ask it, and `emitToMapReaders` sends a live edit of any other map to the GM's sockets alone, so a map the GM prepares sends players nothing until the table moves to it.

Drawings on a map are rows of `MapDrawing`, not a column of the map, so a stroke is one small write and never a rewrite of the map's lists. `websocket/handlers/drawings.ts` takes each add, erase and clear under the map's lock (`withMapsLocked`), where it reads the map, its campaign's status and **Players may draw** and counts what the add's share of the markup layer holds: the GM's, every drawing for the GM alone and the campaign's GM's own for everyone, or the players', every other, each 1,000 drawings and 100,000 points (`validators/drawingLimits.ts`, `markupLimitReached`). Who may draw and erase, and who is sent a drawing, is `utils/drawingRules.ts`, kept identical in the browser; every send of a drawing, live or over REST (`services/mapDrawings.ts`), asks `drawingSentTo`, so one the GM keeps for themselves goes to the GM's sockets alone. A preview frame of a stroke being drawn is passed on and not stored; whether its sender may draw is decided once a second for each stroke. The laser pointer is such a frame with `laser: true`: never stored, sent to everyone on the map, the GM's included, and faded 3 seconds after its last frame (`DRAWING_LIMITS.previewTtlMs`); a player may point while they may draw. Drawings for everyone reach every reader of the map whatever the fog, as walls do. Edit Map moves a map's drawings with its walls, in one `UPDATE` under the same lock (`moveDrawings`), and every reader is then sent the list again with the rest of the edit (`tellMap`), as each page of the map on screen is after a role change or a GM handover. A campaign archive carries a map's drawings in its file's `drawings`, and writes its `annotations` empty, since releases up to 1.5.4 send an archive's annotations to every member (`services/campaignExporter.ts`); an import checks each as `drawing:add` would (`campaignImportContent.ts`).

In the browser, `map/useMapDrawings.ts` asks for the map's drawings once the campaign is joined, and again on each rejoin, map and change of role, keeps them in the game store as the drawing events change them, and drops every drawing for the GM alone at once when its member's role is no longer the GM's. Events for any map but the one on screen are ignored, and a map switch drops the old map's drawings and strokes on their way. The page's own add is drawn at once, as `pending:<opId>`, until the server's echo with that `opId`, or its answer, names the stored drawing; a refused add is taken back with the reason, and an end frame for its preview drops the stroke from every other screen. `map/layers/drawDrawings.ts` draws the markup as the topmost layer of the map, on the overlay after the tokens, a player's fog and the lit darkness, so a table can plan over ground it cannot see; the ground layer's place, on the terrain under the grid, is unused: a drawn map is painted into its picture (Mapmaker, below). A drawing for the GM alone is drawn, dashed and faded, in the GM's own view and never in Player Preview. Each drawing's outline is traced once into a `Path2D`, kept by the drawing object, so a pan or a zoom strokes the same paths again, and drawings off screen are skipped. The markup is kept as pixels on a canvas of its own and copied onto the overlay at each repaint, drawn again only when the drawings, the view or the canvas's size change, or a font loads: the overlay repaints for every frame of a ping, a laser or a stroke on its way, and on a lit map for every token move. Strokes on their way are drawn over the markup, and the laser pointer and the pings over them. The server bounds a sender's frames a second, not their strokes, so a page keeps at most 4 strokes on their way from one sender and 20,000 of their points in all, the stalest going first (`map/drawingPreviews.ts`).

The draw tool (`map/tools/useDrawTool.ts`) is one of MapCanvas's pointer tools, asked after the armed Ping and before every GM tool, so while it is up it takes every left press: no token is picked up and no door opened, the right button pans as under a GM tool, and no long-press opens a menu. Opening Draw puts a GM tool, the ruler and the area template away, and each of them puts Draw away. Its press is its own from down to up, so a pen hovering over the glass draws nothing. While a stroke is drawn it sends a preview frame at most 20 times a second, and one a second while held still or between a polygon's corners, so the other screens do not fade it; on the lift a pen stroke is simplified to within 2 screen pixels and stored, carrying its preview's id. A stroke dropped by a second finger, `pointercancel`, the window's blur, Esc, a map switch or the map unmounting sends an end frame; the laser pointer's trail is left to fade. A player who may not draw now keeps the eraser and **Clear mine** while the map holds drawings of theirs, since erasing one's own asks nothing of the session or the setting. Who is offered **Draw** and what the eraser may erase are asked of `utils/drawingRules.ts`, as the server asks it. The panel, `components/campaign/DrawControls.tsx`, sets no place of its own: it heads the GM's tool stack, or a player's stack of its own in the same corner. On the compact layout the same controls are `DrawStrip.tsx`, a strip across the foot of the map in its dock (on a tablet at most a sheet's width, centred), with the map live above it to draw on: no backdrop and no focus trap. Its header holds **Draw**, **Clear…** (the GM's choice of every drawing or one member's, as an action sheet, each asked first) or **Clear mine**, and **Done**; while a polygon is open its **Cancel** and **Done** stand there instead, so one **Done** shows at a time. The strip is at most half the map's height, 45 percent on a screen under 500 px tall, with its header fixed and the rest scrolling under it, so on a phone on its side the map keeps room to draw on and the header's buttons stay in reach with the colours open; there the tools move into the header's row. The dock is a size container the map's size, so the share is the map's (`cqh`). The panel and the strip share their tools, colours, hints and the questions before a clear.

A map drawn in CozyVTT is an ordinary map whose picture the browser made; no route or column knows it was drawn, and the tag on its picture is its only mark. **Draw a map** in `CreateMapModal` works out the pixels per square the map is painted at: its squares times them within 16,777,216 pixels (`MAX_BACKING_PIXELS`) and 16,384 a side (`PICTURE_SIZE_LIMITS.maxSide`, in a file the server shares, held identical by `keepInStep.test.ts`), coming down until it fits, never below `MAP_LIMITS.minGridSize`, worked in whole numbers (`map/paint/drawnMapSize.ts`). It makes a blank picture of one pixel a square, filled with the chosen colour (`map/paint/blankPicture.ts`), which the map stretches over its grid, so nothing the painted size is made, sent or decoded before something is painted; a Universal VTT export of a drawn map not yet saved carries that picture, at one pixel a square (the exporter takes pixels per square from the picture's width), which the GM guide says: save it first. It lets go of the canvas once its PNG is made, uploads the PNG through the ordinary upload as a campaign `MAP` asset named **Drawn map** and tagged `cozyvtt-drawn-map` (`DRAWN_MAP_TAG`, in the asset limits file the server shares, held identical by `keepInStep.test.ts`; the upload route takes that tag only on a campaign `MAP`, which only the GM may upload, and a campaign archive's import leaves it out) (`services/drawnPicture.ts`, the fields in the order the upload reads them, refused before sending when over the server's map limit), and creates the map with `POST /maps` at a grid size equal to those pixels per square, so the picture's own size is the map's size in pixels. A map the server refuses has its picture deleted again, without `force`. The Map Library then opens the new map to prepare, with Mapmaker on (`stores/paintStore.ts`, `openOnMapId`).

Mapmaker (`map/paint/usePaintSurface.ts`) is the first of MapCanvas's pointer tools, before the armed Ping. It is offered to the GM on a map whose picture asset is a `MAP` of this campaign tagged exactly `cozyvtt-drawn-map` (`map/paint/mapPicture.ts`, which asks `GET /api/assets/:id` once a session for each picture and counts a 404 as no picture), and on a map with no picture, where it starts blank in parchment; never on an uploaded picture. Its canvas is the map's squares times its grid size, held to the drawn-map rule, whatever the picture's own size; the picture is drawn into it stretched. While it is on it owns the map's input (`map/inputOwner.ts`, the one value the right-button pan, the long-press, the double tap, the context menu, the roster drop and the cursor read): every left press goes to its tool, and its `key()` takes `Ctrl+Z`, `Ctrl+Y`, `[`, `]` and its tools' letters (S, B, E, L, R, O, G, C, M, P, F, T, I), with a selection `Delete`, `Backspace`, `Enter`, `Ctrl+C`, `Ctrl+X` and `Ctrl+V`, and `Ctrl+A`, and swallows the arrows, the other `Delete`, `Backspace` and `Enter`, `,` and `.`, before the wall selection and the token keys hear them. The brush and the eraser (the map's own colour, `background` on the surface, read off the picture's top-left pixel as Mapmaker opens; the second colour starts as it) are strokes; a line, a rectangle and an ellipse are dragged (`map/paint/paintShapes.ts`, with 15 degree steps and Draw's `snapToGrid`); a polygon is clicked out corner by corner (`polygonRef`, its step begun only when it is closed) and a curve is dragged, then bent by a second drag (`curveRef`), both painted through the same shape code. Putting Mapmaker away (`close`, which Done calls) closes a polygon of three corners or more and paints a curve waiting to be bent, as `Enter` does; a polygon of fewer corners is kept, unseen and leaving Esc to the other tools, and goes on when Mapmaker opens again on its map, since its corners are in map pixels and outlive the canvas; another map, the viewer no longer the GM, or Discard drops it. A room is a rectangle outlined and filled, its corners on the grid's corners (`map/paint/paintRoom.ts`); its four walls wait on the surface (`rooms`) and are added, all in one `POST /api/campaigns/:campaignId/maps/:id/walls/batch`, once Save has saved the picture, placed by the size and the walls of the map in Save's own `PUT` reply (Edit Map on another device may have changed both during the upload, before the page heard), a side two rooms share and a wall the map has already left out (`wallsToAdd`); the walls the map skips, with why, are said after the saved toast (`roomWallsNotAdded`). A selection (`map/paint/paintSelection.ts` for its box) is held apart from the picture: its pixels are copied out as it starts to move or resize, drawn on the overlay with the box they left in the map's own colour (`PaintPreview`'s `selection`), and put down as one step covering both boxes when it is let go (another press outside it, `Enter`, another tool, Save, Done, the page hidden); Undo while it is lifted lets it go and undoes nothing. Copy keeps a canvas of its pixels in the hook, which Paste puts down lifted, a square away. A history step may carry a note (`PaintStepNote` in `map/paint/paintHistory.ts`), told when an undo takes the step back and a redo makes it again: a room's marks its walls undone or live. A draft's header keeps the live walls (`walls`, checked on reading like every field), and a restored draft's walls go with the restore step. A texture (`map/paint/paintTextures.ts`, eight drawn by the code from fixed seeds in shades of the colour, a grid square on the picture's scale, kept per texture, colour and size) is a repeating pattern from the picture's top-left corner for the brush and a shape's or room's fill, and for the fill bucket the tile's pixels, each filled pixel taking the tile's at its place (`floodFillTiled`'s `texture`). A stamp (`map/paint/paintStamps.ts`, sixteen drawn by the code a square across, turned in quarters; on the grid in the middle of a square, a door on a grid line and a double door two squares long on a corner, or off it where clicked) is one step. The stamp, the fill, text and the eyedropper act on a tap or a click, and a finger's drag pans under them. The fill works tile by tile, as a pure function handed the tiles to read and write (`map/paint/floodFill.ts`, `floodFillTiled`): a tile is read as the fill reaches it, filled as far as the fill goes inside it, written back with `putImageData` and let go of, and the next tile is given the runs that touch its edge; a mask of one bit a pixel stops anything being filled twice, and a tile the fill comes back to is read again only if some of what it is given to go on from is not filled yet. It never reads the whole picture, holds one tile's pixels at a time, and hands each tile it changes to undo, as it was, before its first change; a device that cannot read it is told "This device could not fill an area that large.", and Undo takes back any part filled. The eyedropper and the map's own colour read one pixel (`map/paint/pixelColour.ts`). The picture's canvas is made `willReadFrequently`, so these reads, the fill's and undo's go straight to it with `getImageData`, in under a millisecond a tile in WebKit and Chromium (Firefox was not measured); drawing it onto another canvas to read it took tens of milliseconds a tile in WebKit. Text is painted once the app's type has loaded. Opening it puts away Draw, a GM tool, the measuring tools, the armed Ping, a held token, the selection and Player Preview, and lets go of the lighting's map-sized canvases; any of those coming up again puts Mapmaker away. The picture is one canvas at its own pixels, which the terrain layer draws in place of the loaded picture (`terrainSource`), so the grid, the tokens, the walls and the lights stay drawn over it; the GM's fog and the spirit layer are left out while Mapmaker is on. The terrain draws that canvas itself, `willReadFrequently` as it is. On its own, WebKit draws such a canvas more slowly than an ordinary one, but on the map, measured headless, a pan with Mapmaker on ran within about 10 percent of an ordinary canvas's speed on a 4,096 px square picture and faster on a 16,384 by 1,024 one, and Chromium showed no difference; an ordinary copy kept to draw from cost several hundred megabytes more in WebKit, so there is none. A stroke is gathered in map pixels, drawn on the overlay as it goes and painted into the canvas on the lift; a second finger, `pointercancel`, the window's blur or Esc drops it. Undo is by tiles (`map/paint/paintHistory.ts`): each 256 by 256 tile a stroke reaches is read as the stroke first reaches it (`begin`, `cover`) and packed there and then in the QOI image format, in plain script (`map/paint/qoi.ts`, `map/paint/canvasTileStore.ts`): about 1 KB for a tile of one colour and about 5 KB for a painted one, the same in every browser, in a fraction of a millisecond. So no tile is held as raw pixels, and the lift only paints the stroke in (`land`). No tile keeps a canvas of its own, since a canvas costs a browser far more than its pixels. The steps are held within 48 MiB of packed tiles and 50 steps, the oldest going first and never the newest (50 strokes across a whole 4,096 px picture leave at least 30, `undoDepth.test.ts`). A tile is put back by unpacking it into a buffer kept for its size and writing that with `putImageData`, at once; one whose bytes do not make up the tile exactly is left as it is, with a warning. Undo and redo run one at a time, and a stroke lifted meanwhile waits for them, so an undo never paints over it; a tile the stroke reached while one was under way, or that another change landed on since, is copied again as it lands. The canvas is kept while there is paint not saved, so Mapmaker turned off keeps the work on screen. While Mapmaker holds it, MapCanvas lets go of its own decoded picture (`holdsPicture`), so the page keeps a large picture once, as Mapmaker's canvas (the browser may keep a copy of its own to draw it from); once nothing is left to save, the page loads its picture again and Mapmaker's canvas stays on screen until that has loaded or failed, then is freed (its size set to 0), at once when another map shows or the viewer is no longer the GM. **Save** (`map/paint/savePaint.ts`, its steps passed in so each is tested alone) is asked about first, on every press, when it would write over a drawn picture (`PaintSaveQuestion` in `PaintQuestions.tsx`, naming the campaign's other maps whose picture is the same asset); the unsaved-paint question's **Save my painting** asks nothing more, its own words saying that saving overwrites the picture. It waits for any undo under way, makes the canvas a PNG and, when the map's picture is a `cozyvtt-drawn-map` picture of this campaign, writes it over that picture with `PUT /api/assets/:id/picture` (`services/drawnPicture.ts`, refused before sending over the server's map limit). The server checks the file as the map upload does, with the same middleware, requires the format of the file it replaces, copies it beside the old file (`copyBeside` in `utils/fileUtils.ts`) and renames it over it (`place`), makes the thumbnail again the same way, updates the row's size, one save of a picture at a time, and answers the picture's address with `?v=<time in ms>`. Save points the map at that address with `PUT /maps/:id { imageUrl }`, its size and grid unchanged, then each other map of the campaign naming the picture; nothing is deleted and no earlier version is kept. The version is what makes each open table load the new picture, since the picture swap, Mapmaker's own checks and the failed-picture notice key on the address, while every reader of an address reads the asset by its id: `extractAssetId` in both projects, the reference check's `isExactAssetAddress` (the version allowed only as `PICTURE_VERSION_QUERY`, in the asset limits file the two projects share), the map-picture rule, the exports and Markdown. A drawn picture and its thumbnail are served `private, no-cache` with an ETag from the file's size and modified time, so a Document showing the plain address gets the new picture too; every other picture is cached as unchanging. A campaign archive names the picture by its id, so an import's map names its copy without a version. A map with no drawn picture (none, gone, or changed elsewhere to an uploaded one) has a new one uploaded instead, and a `PUT` refused deletes that upload again. What is painted after Save is pressed stays unsaved (a revision counter). The surface keeps the address of the picture its canvas holds (`baseUrl`: the one it was made from, then each saved). When the map's address is another, the picture was changed elsewhere: the canvas is no longer the terrain's source and the page loads the new picture; with paint not saved, the GM is asked to save over it, discard it, or leave it for later (Mapmaker stays offered and asks again), and with none the canvas goes. Save reads the map with `GET` first, so a change this page was not told of (another tab's save of a map being prepared) is asked about before anything is uploaded. The map on screen takes the answer (`updateMap`), since a map being prepared is sent no `map.changed`. `stores/paintStore.ts` holds what the rest of the page reads: the map with paint open and whether it is not saved. In a development build, `window.cozyPaintStats()` reports the canvas's size and what undo holds, and each change logs the same with `console.debug`; neither is in a production build.

Paint not saved is kept as a draft in the browser's IndexedDB (`map/paint/paintDrafts.ts`, the app's only use of it, with no package over it). The history tells the surface which tiles each change, undo and redo has just painted (`onTouched`), and the surface keeps two sets: the tiles changed since the picture was made or saved, and those not yet in the draft. A write packs only the second set off the canvas (QOI, as undo's tiles), each pixel still as the picture saved had it written as nothing (all four bytes 0): the surface keeps each changed tile as the history first kept it before a change (`asSaved`, through the tile store's `capture` and `keep`), and begins them anew as Save takes the picture for its PNG (putting the old ones back if the save fails), so a draft holds only what was painted since the picture saved. It puts them with the draft's header (user, campaign, map, tab, the picture's address and size, the time), one record a tile keyed `<draft>#<column>,<row>`, so a draft is never larger than the picture packed and a write carries only what is new; the header goes with the first `DRAFT_CHUNK` (32) tiles and the rest follow in transactions of as many, so a write cut short leaves a draft with what it reached, never tiles with no header. It writes within `DRAFT_INTERVAL_MS` (10 s) of a change, at once on `visibilitychange` to hidden and on `pagehide` (a selection moved or pasted is put down first, since a lift is no change and the draft would leave it out), and as the canvas is let go of with paint not saved (another map shown, the viewer no longer the GM, the page left). Drafts are kept per tab: a tab's id is in sessionStorage (a reload keeps it), and where the browser has Web Locks (`navigator.locks`, a secure context) the tab holds a lock named by it while it is open, taken as drafts first ask for its id or the tabs open (so a player's page, which keeps none, holds no lock, which could keep it out of the back-forward cache), so a duplicated tab, finding the lock held, takes a new id, and `open()` lists the tabs open now. Mapmaker offers the newest draft of the map of this user, of this tab or of a tab not open (`newestDraft`); without Web Locks, the newest of any tab. A draft restored is put back into the new canvas as one change of the history, which Undo takes back, painting only the pixels it holds over the picture as it is (`putDraftTiles`); where the canvas is another size than the draft's (Edit Map changed the squares or the grid), each tile is stretched with the picture to its place, through a canvas of its own. It is paint not saved, written whole as this tab's own, and the one it came from is dropped once that has landed. Every write reads its header first in the same transaction: one that goes on from an earlier write and finds the draft gone (another tab's **Discard it**, site data cleared) answers so, and the surface writes the whole painting again. Every read and write of the store goes through one queue, so a write never lands after the remove that follows it. The connection is opened on first use, and again after the browser closes it under the page (`onclose`; a job that finds it lost is run again once) or a newer version opening in another tab asks for it (`onversionchange` closes it; `blocked` waits). A transaction is aborted whole when a request fails or the job throws, and fails with the request's error; a full store (`QuotaExceededError`) is told as having no room. What is read back is checked (`isDraftHeader`, the tile records), since the store outlives the code that wrote it. Mapmaker looks the map's draft up as the map is shown to the GM, and opens only once it has, or `DRAFT_LOOKUP_MS` (3 s) after the map was shown. A lookup that answers later (queued behind a large write) is offered at the next press while no canvas has been made on the map since; a canvas made before the answer checks the store at its first write, and a draft under this tab's key that it neither wrote nor was restored from is kept aside under a new tab id first (`keepDraftAside`), as a closed tab's, offered once nothing of the canvas is held, so a fresh write never takes a draft no one was asked about. A store that takes as long to answer the lookup itself, timed from its turn in the queue, turns drafts off for the page. Save takes the changed set with the PNG and clears this tab's draft when it lands, the tiles painted during the save beginning a new one; Discard clears it; the Map Library drops a deleted map's drafts, and MapCanvas drops the GM's drafts of maps no longer in the campaign once as the campaign opens, both leaving those of another tab still open, which are its live work (a painting left behind there included). Signing out (`AuthContext`'s `logout`) drops every draft of the user signing out in the same way, loading `paintDrafts.ts` for it and waiting at most 3 s for the load and the store together (`SIGN_OUT_DRAFTS_WAIT_MS`): a draft holds a picture the players have not seen, and IndexedDB outlives the sign-in. Every sign-out button is off the campaign page, so paint not saved on screen has been asked about by the leave guard before it. A store that fails turns drafts off for the page, and the GM is told once there is paint to keep. jsdom has no IndexedDB, so the surface's tests use an in-memory store (`test/memoryDraftStore.ts`) and the store's own run over a stand-in (`test/fakeIndexedDb.ts`); real engines are checked in the browser.

Paint not saved is guarded by `map/paint/usePaintGuards.ts`. It registers a `ViewedMapGuard` with the campaign page (`mayLeave` asks; `holds` is true while there is paint not saved, so a table moved from elsewhere leaves the GM on the map as a prepared one) and a leave guard (`useLeaveGuard`, holding Back except on the compact layout while preparing, where the banner's Back asks through `backToTable`), and holds `useUnsavedWorkGuard`. Every ask goes through one queue and first waits for a save under way (`whenSaved`), then asks only if paint is still not saved (`isUnsaved`, read from the surface, not from a render), so overlapping changes ask once and a guard asked after an answer is not asked again. Save my painting answers whether the save landed; Discard drops the canvas, the draft and any open question about a picture changed elsewhere (`discard`). Deleting the map asks only Discard or Not now, since a picture saved then would go with the map. Bring everyone here, and Set Active on the map on screen (`'bring-everyone'`), asks nothing: the map on screen keeps its id, so the surface, keyed by it, stays with its paint and draft; it waits only for a save under way, so the map the table is shown is read after that save. A map that leaves the screen without asking (the context's `endPreparing`, which asks no guard: the map deleted elsewhere, the GM seat gone) finds paint not saved on the surface: the draft is written and the canvas is kept as `leftover`, its history let go of, until the GM downloads it as a PNG or discards it; until then it is held as paint not saved is (the leave guard, `beforeunload`, `useUnsavedWorkGuard`), and a way out asked meanwhile stays, the leftover's own question being on screen. **Download picture** (`download`) saves the canvas as it is now as a PNG named after the map, the way out for paint that cannot be saved.

### Vision model

Dynamic lighting asks one question of every point on the map: how well does this viewer make it out? The answer is decided once, in `visibilityRule.ts`, and used on both sides:

- the **server** (`playerSightInSteps`) sends a player a token only if the rule says its centre is seen, judged from the centres of the player's own tokens, and a light only if it lights ground in their line of sight (`lightsSentTo`);
- the **client** (`drawLights.ts`, `drawWalls.ts`) draws the coverage mask in the rule's tiers, a light's glow only where the light falls and the player sees that ground, and shows a door only where the rule says the player can see it.

The client builds the mask on three canvases the size of the map in map pixels; on a map over 16,777,216 pixels (`MAX_BACKING_PIXELS`, `map/layerCanvas.ts`) they are made smaller by one factor on both sides, drawn into through that scale and drawn from at the map's size, so the darkness there is a little softer. The three are drawn again only when what they are made from changes (the sight and light polygons, each enabled light's position and radii, the viewer tokens' positions and sizes, Global Illumination, the explored cells, the map's size, or a canvas the browser gave back blank), so a pan, a ping or a ruler step reuses them; the explored-memory pass and the darkness laid over the map follow the view and are drawn every frame.

The map a member is sent is built from an allowlist: `filterMapData` (`utils/spirit-layer.ts`) takes the columns in `MAP_FIELDS_SENT_TO_EVERYONE` as stored, those in `MAP_FIELDS_FOR_THE_GM` for the GM alone (`updatedAt`, which moves with every change of what a player is not sent), and decides each one in `MAP_FIELDS_DECIDED_PER_RECIPIENT` (tokens, walls, lights, fog, the spirit layer, annotations) for the recipient, so a column in none of them never reaches a member. Four GM-only replies (`POST /maps`, `POST /maps/import-uvtt`, `PUT /maps/:id`, `POST /maps/:id/tokens`) return the stored row whole. The map list and the campaign fetch select what the member's role is sent as stored (`mapSelectFor`) and decide the spirit layer address themselves. `keepInStep.test.ts` fails while any column of `Map` is in none of the four lists.

Which of a map's tokens a member is sent is one function in the same file, `tokensAndLightsSentTo`, and everything that sends or names a token by what the map sends asks it, or the two it is made of. `filterTokensByRole` comes first: never a hidden token, nor one on the other plane. `tokenSight` then decides by where the token stands: with fog of war on, the square its centre is in has to be revealed (`leftByFog`), and on a lit map the player has to see it by the rule below (`inSight`), a member's own token apart. Sight is worked out when the first token is asked of it, so not at all for a player to whom the fog leaves nothing. A spectator has none of their own. That square is `centreCell` in `tokenCentre.ts`, which the page's `tokenFogCell` asks too, so the server withholds exactly what the page would not draw. The page's own check stays, for the moment before its fog has arrived. A change of a token is told by the same rule: `tokenNews` (`websocket/fogTokens.ts`) notes the token as it stood before, and `filterMapChange` gives the map again only to a member who was sent it otherwise than they are sent it now, so nobody learns that something they are not sent has changed, the GM's notes on a token they see included. A drop (`tellOfDrop` in `websocket/handlers/tokens.ts`) asks what each player was sent of the map before it and what they are sent after, and names no other token to them, on a lit map as well, where a player's own token takes their sight with it. A character's new token picture is told by it too: a save of the sheet is answered first, and `repaintTokensSoon` (`services/characterPictures.ts`) then writes the picture onto the character's tokens, so how long the save takes does not tell its player that there are some. A roll the GM makes from a token names it too: the page says which token (`fromToken` in `utils/secretRolls.ts`), and `playersToldOfRoll` (`websocket/tokenRolls.ts`) says who hears it. A roll someone may not hear is stored as a secret one with the ids of those who heard it, in `DiceRoll.readerIds` (`storedForTold`), and the history gives it to them and to whoever is the GM when it is read, by the query. So a reload shows each member what they were told, and showing the creature later adds nothing. A roll with no such list goes by `secret` alone. A token is looked up in the stored grid by its number, so the cost follows the tokens and not the size of the map.

`tellMap` (`websocket/shared.ts`) tells a map's pages what changed, in one fixed order: the fog that covers the map again, its walls, its lights, its drawings, its settings, fog switched on, the map itself (`map.changed`) or the tokens that moved on a prepared one, then the emptied explored areas. An edit of the map asks for several of these at once and `broadcastMapData` for the map alone. It runs in the map's turn, reads the row and everything else first, works out what each player is sent, and then sends all of it in one step, so a page has all of an edit or none. The working out is the long part, and is done in steps ahead of the sending, as told below. A read that fails is tried once more. After a second failure, or when the turn's time is up, the news is kept in memory (`keepNews`), one entry a map that names what to send and holds none of it but the walls and lights the pages last had, and the tokens as they stood that say which players the map is sent to (`TokenNews`). Each player is sent the map through the same filter whenever it goes out, at once or later. It goes with the next news of the map, in its place, so a page is never sent a map ahead of the fog that covers it, and is tried on its own after 1 second, 2, 4 and so on to a minute, counting only the tries of its own; it is dropped once told, unless more was kept while it was being told, and when nobody is connected to the campaign. Of a deleted map it is `map.deleted`, to the GM's connections, and nothing else. A list of walls or lights missed twice is sent to players where it differs from any they may have read since, and not otherwise, since that would tell them of a change that is the GM's alone. News that is kept only ever sends: the second deletion of the explored areas belongs to the edit's own turn, is made once, and puts back what players had reported and nobody had written yet where it fails. Two things are changed and told outside the map's turn: the table, by which map it is on, each member's role and who sees the spirit plane, and what a player has explored, written once a second. Whoever sends either says so (`toldApart` in `websocket/readAgain.ts`), and `tellMap` reads again where one of them changed during its read (`tellAsRead`, on `sendAsRead`), so it never puts the table back on the map it left or an older memory over a newer one, and never sends a member what their last role or plane was to see. Each such read works out what is sent in steps again, but for one made again to send what players have explored, which changes every second: that one is worked out in one go, or it might never be sent. A page that joins the campaign during a read may have loaded the map before the change (`pageJoined`). The read is made again for it once, with that page among those told, and one that joins during that read is told by itself, in a turn of its own (`tellAsRead`, and `only` of the news), so nobody can have everyone's work done over by joining again and again. A change of one wall, light, drawing or the fog, and a drop, is told by its own events (`tellingChange`, `tellingOr`), and kept as the news that says the same with whole lists. What a member is sent is worked out once, however many connections they have (`oncePerMemberInSteps`), and who sees the spirit plane from the very row that is sent (`planesOn`). Telling waits for no database lock (`tellInMapTurn`), so a map switch reaches the pages while a game system's update still holds the locks of many maps. The answer to a page's own save comes apart from that news and can be older than it, so the page keeps whichever copy of a map has the later `updatedAt` (`newerMap` in the page's `utils/newerMap.ts`). Only the GM's page saves a map and only the GM is sent `updatedAt`: a player's takes each copy as it comes.

What a player is sent of a lit map takes seconds to work out where it has thousands of walls, and the server has one thread. So the work is written in steps (`utils/inSteps.ts`): a few of a cast's rays, one token, or two pieces of ground compared. Whoever needs it done calls `workOut`, which `inRoom` or the map's turn hands them, and it gives the thread back (`givingWay`) between two steps once such work, whosever it is, has held it for 50 milliseconds since it was last given back. What is part done stays in memory, tens of megabytes on the largest map, so the long pieces go on one at a time in the whole process (`utils/campaignLine.ts`), the owners of the campaigns by how long each has had that line, all of one owner's campaigns together: whoever has had least is next. One piece can take ten seconds, on a map of many lights and thousands of walls. All its lights together have no limit, which would let the lights a player is not sent decide which others they are. So it lets whoever has had a tenth of a second less than its owner go before it between two of its steps, and goes on after them. A piece it lets by is done to its end, so two at most are part done. A piece that takes no more than 25 milliseconds, as on a map of ordinary size, waits for none of them, and those that wait for the thread have it in the order they came. One that waits keeps the map it has read and what its own first 25 milliseconds came to, such as the cast it is in the middle of and that cast's grid of walls: megabytes, and a person can ask from as many campaigns as they make. So nothing is read before there is a place to read it in, two for one owner's campaigns and three in all (`READING` in `utils/longWork.ts`), and two more may wait or be under way once they turn out to be long (`ROOMS`). Any other lets go of all it has read, waits for room with nothing in hand, the owners by turns, and is begun again from its read (`inRoom`), so whatever is given to it may be done twice and sends nothing before the last of its work. One that has had its room for five seconds gives it back between two pages' shares where an owner who has less of it waits, and is begun again in the same way, three times at most (`ROOM_KEPT`). A place is waited for no longer than 20 seconds (`LONG_WORK_LIMITS`): a request is then answered 503, and what the pages were to be told is kept as news for later. Work whose time is up, five minutes of it at most, or that nobody waits for any more, has no place from then on and stops at its next step (`leaveOff`). One cast's grid holds 300,000 entries at most (`filedOfCast` in `raycasting.ts`), ten times what the most walls a map may have come to at a few squares each: past that the cast is given up as one that costs too much is. What a player sees is let go once what they are sent by it is known. A drag alone keeps it, for the second its frames are sent by it: whoever carries tokens has one such decision made at a time, with nothing read before its turn, of those that take long one is made at a time in the whole process (`longDecisions` in `websocket/handlers/tokens.ts`), and it follows no more players once what those before see comes to 1.5 million corners. A map's pages are told in its turn. A member's requests for a map, for its lights and for a change of a token are run one after another (`middleware/oneAfterAnother.ts`): 20 may wait and the next is answered 429, a `GET` whose sender has gone is passed over, and one that waited asks again whether its sender is still signed in, or whether their key may still use the route (`keyRefusalNow`), and so does one whose own work waited more than a second, before it changes anything or answers (`MayStill`). A change of a map asks it once the map's turn has come, the GM's with their role (`withMapsLockedForGm` in `routes/maps.ts`); one that is made is answered as made whoever sent it, with the map null where they may not be sent it any more. Each request of that line holds up the next until its answer is taken, a minute at most. A member's socket events that work out sight, such as a door they try, the initiative order they ask for or the token they pick up, take turns the same way (`oneForMember` in `websocket/mapAccess.ts`): 20 may wait and the next is refused with `error`, what only answers a connection that has gone is passed over, and a change is still made. A page that has closed has none done, and one that closes meanwhile has the rest of its own left. None is done in the transaction that has a map locked: a door's toggle has it done before, and a token found under the lock to be somebody else's by then is answered for after it (`tokenOfTheirs`).

**What waits holds nothing as large as a map.** A map read whole is megabytes, and anybody can have dozens of things waiting: for a place, for a map's turn (seven seconds at most, `MAP_TURN_LIMITS`), for their own request before (20 seconds) or event before (five minutes, `TURN_WAITED` in `utils/turnQueue.ts`) or for the database. All that one request waits for comes to 20 seconds at most (`REQUEST_WAITS` in `middleware/oneAfterAnother.ts`), as the page gives up on an answer after 30 and the bundled nginx after 60: it is told that nothing was done while somebody still listens, and what they have given up on is not done after all. So each of them holds ids and a few flags, and reads the map once it goes on. A change made under the map's lock answers what its telling needs and never the row; a telling reads the row in its own attempt (`MapTelling` in `utils/mapTokens.ts`); a list of walls as it was is noted as a hash (`playersWallsMark`) and the fog as one bit a square; and the frames of a drag that wait are one, the newest. A route asks for the initiative order to be sent again and does not wait for it (`resendInitiativeSoon`). What a change was sent with is all it keeps, and that is counted: `utils/underWay.ts` adds up the requests (`middleware/changesUnderWay.ts`) and the live messages (`websocket/messagesUnderWay.ts`) that are not done. Each counts for the most it can take in memory, and 40 KB besides: a message 28 bytes for a byte of its JSON, which is what lists inside lists come to, and a request by what its JSON came to once it was read (`bytesOfBody`), three times, since its checked copy and the one the database is given are in memory with it as it is stored, and its text twice. That is 8 to 14 bytes for a byte of ordinary text, sheets or walls, and never more than the 28. The squares of a map that a live message names, 13 messages of them for one sight of the largest map, count 16 bytes each in place of their JSON: a number, and the same in the checked copy. One person may have 32 MB of that and everybody 44 MB, with 8 MB besides for those who have no more than 1 MB. Whoever is not signed in counts by address, 400 KB each, in 4 MB of their own that nobody else fills and that they cannot go past, and a body of theirs that takes more than those 400 KB is let go of before their request goes on. A request whose sender hung up may never be answered, so it stops counting 28 seconds after that (`longestChange` in `services/changeThatWaits.ts`), the longest an ordinary change goes on. A body is in memory while its sender's session is looked up, so it is counted as its address's as soon as it is read; it becomes the person's once the gates are past. While it arrives nobody knows whose it is, and the bundled nginx passes bodies on as they come under `/api/campaigns/import` and `/api/admin/backups/restore`, so all that arrive have a limit of their own, 8 MB by what has come of them (`middleware/bodiesArriving.ts`): past it the newest is let in, and of the address with the most arriving, a network for IPv6, the one that has been arriving longest is given up with 408. A message of the live table that has not all come is kept the same way for as long as its connection is open, so all of those have 6 MB (`websocket/messagesArriving.ts`, both by `utils/arrivals.ts`), by whose connection it is, which is known before it opens (`websocket/handshake.ts`); the one given up is cut off. `bytesHeld.test.ts` holds the 28 bytes, and what a body is counted to take once it is read, against V8's own memory for shapes made to be counted short, and the 16 for lists of numbers. That a body counts three times and its text twice is the formula's (`bytesOfBody`): the copies are not measured. One more is refused as it comes, with 429 where its sender's own fill their room and 503 where everybody's fill the server's, or with an `error` that says which. `heldWhileWaiting.integration.test.ts` has work wait at each of these places at ten tables, and fails where a column of a map is in memory meanwhile.

What is kept to be used again, or until somebody takes it, has a limit in bytes for the whole process, and what was kept first is let go past it (`utils/keptInBytes.ts`): what lights reach and tokens look out on, 53 MB, and the ground of each, 16 MB (`utils/spirit-layer.ts`), with which of the lights each looks out on, 4 MB (`utils/groundsMet.ts`); which of a player's tokens no more was looked through for, 2 MB (`LEFT_OUT_KEPT` in `utils/spirit-layer.ts`); who sees each token being dragged, 12 MB, with 20 drags a connection (`websocket/handlers/tokens.ts`); what the pages of maps have missed, 4 MB, past which a map's news is told without comparing (`UNTOLD_KEPT` in `websocket/shared.ts`); and what connections that do not read have not taken, 24 MB, past which the fullest connection of the account with most of it is cut off (`QUEUED_IN_ALL` in `websocket/outgoingQueue.ts`): what waits in engine.io, and what it has handed to the network, until the transport has written it. All of it together, with every place and room above taken by the largest ordinary map and one file of a campaign archive being read and checked, comes to less than nine tenths of what the server's heap may hold in a container of 768 MB, the default. So does the largest map whose tokens hold the 4 MB they may, in each of those places and in every read for a change. With what is outside the heap beside it, near 100 MB for the process itself and two passwords being checked, 64 MB each (`HASH_SLOTS` in `services/auth.ts`), it comes to less than the container has: the outlines and grounds above, the data files of two exports and of one import with its text, the text of one Universal VTT file and one picture whose thumbnail is made (64 MB, `utils/thumbnails.ts`). `memoryLimits.test.ts` adds the limits up, and fails where one is raised past that. A whole sheet, the entries of a library, a few campaigns of a list and the map of a Universal VTT file are counted as the places they are read in, and what an imported one of those comes to takes all of those a map is read in. An import checks a map as it takes it out of what it read, and writes it once the rest of that file has been let go of: the fullest map there may be takes less then than a file being read (`campaignImportWritten.test.ts`). Its drawings, and an archive's files, creatures and token templates, are written 25 rows at a time (`WRITE_BATCH` in `utils/writeBatches.ts`), since the client keeps 6 to 8 KB for each row of its last statements.

In none of those sums is what comes beside them for a moment: what the database client keeps of its last 25 statements or so (how one that writes many rows was put together, the values of one written as SQL, what one that failed was sent), an import's apart, which are counted; an answer that its reader has not taken, one map, sheet and part of a library or of a list of campaigns a person; what an administrator does to a game system package; the pieces of 256 KB at most that files are read in; the squares each player has reported as seen in the last second or so, no more than the map has, 10 MB on the largest (`queuedReveals` in `websocket/handlers/exploration.ts`); the text fields of an upload's form, 0.7 MB at most (`utils/multipartLimits.ts`); what the tokens of a map hold past their limit, where they were stored before there was one or a change of a package wrote values into their notes; and what the system keeps of connections nobody reads. A server that has all of that to do as well may need more than 768 MB, which `BACKEND_MEMORY_LIMIT` gives it, and one set to 512 MB runs short with every limit reached at once. Measured in the image, with what is kept and what waits filled and then every kind of large work at once, the backend had 601 to 679 MB of the 805 that 768M is, in ten runs, and one set to 512M was ended by the system each time (see [Backend memory](DEPLOYMENT.md#backend-memory)).

A request for a map or its lights takes no turn at first, on REST or as `lights:request`: it would wait there for changes of what its sender is not sent, and the wait would tell them of those. What it answers is read and worked out again where its sender was told something of the map meanwhile (`answerAsRead`), or their page would be given back a token it had just been told was gone. Every telling therefore says whom it reached (`send` of the map's turn), and a request of anybody else goes on with what it read. The third read is made and answered in the map's turn, so nobody can keep a page from its map with a stream of drawings or doors; by then its sender has been told of two changes, and the wait tells them no more. Where that read fails, or the campaign's table changed during it, or any of the three took too long or found no place in time, a `GET` is answered 503, on which the page asks again (`getMap` in the page's `services/api.ts`), and `lights:request` is answered with the map's next news. A page that gives up says so over the map, with a button to try again (`MapLoadNotice`). `fog:request_state` does wait for the turn, since a token covered between its read and its answer would be given back by it. With one thread, how long any answer takes still depends on all the server is doing: a player who measures it can tell that it is busy, and not with what.

A map's picture follows the map. A player or a spectator is listed and served a campaign asset that a map of the campaign names as its picture, base layer or spirit layer, and any map picture of the campaign, only while a table they sit at shows it to them: the campaign's current map, or the current map of another campaign of theirs where the picture's uploader sits too. A picture is also shown to the campaign's members while a handout of the campaign's current GM, written in the campaign or shared with it from the GM's own library or the global one (a document of another campaign linked to it does not count, as that campaign's later GM could rewrite it), names it, and what they uploaded themselves always is (`mapPictureHidden`, `services/permissions.ts`). What each document names is read from its text when it is uploaded (`POST /api/assets/upload`), written (`POST /api/assets/documents`) or saved (`PUT /api/assets/documents/:id/content`, within the document's turn): its first 1 MiB, at most 200 addresses, each naming an asset that exists, kept as rows of `DocumentPicture` in the change that stores the document or puts its new text in place (`services/sharedDocumentPictures.ts`). A save first marks the document unread, in a change of its own. Of a document not read, a row shows a player its picture only while the text on the disk names it too, so whatever becomes of the save after that, players are shown nothing the text there does not name. The rows it had stay until the new ones replace them together with the text, and a delete or a move of a picture goes by them. A save given up while the disk holds its rename may still put its text in the place of a later one's, so for ten minutes a later save keeps what it names and leaves the document unread. The asset list and the file routes ask the database, in a fixed number of statements that each read one table, and never read a file: a statement joining the documents' pictures to the documents was planned from statistics PostgreSQL gathers now and then, and stale ones made it read every handout's pictures for every candidate. A document stored before those rows were kept, with `Asset.picturesReadAt` null, is read by the requests that ask, five at a time, those of the campaigns asked about first, each once, until none is left; a record that fails leaves it null, to be read again. A request that reads them so does not wait in the database for a document, or a picture it names, whose row someone else has, as the deletion of a campaign has its files': it asks five times, 50 ms apart, holding no connection in between, keeps what its documents name one document at a time, and leaves one it cannot have unread, for a later request. Where that request is about a delete, it then reads the text of each document it knows of that is still unread, those that others were reading or saving included, and what they name counts for its answer (`NamedUnkept`), so no picture a document shows is deleted unasked. It fails where the disk does not give those texts within ten seconds. The one predicate decides `GET /api/assets` and every file route, which all ask `canReadAsset`, so a picture is listed exactly when it opens; the GM and a platform admin are not held to it.

The rule, in order: walls first, always (nothing outside a viewer's line of sight is seen, lit or not); then the map's **Global Illumination** flag (everything in sight is bright); then darkvision and light, which add up the way the mask is composited: bright is 1.0, dim is 0.5, so dim + dim is bright and darkvision in dim light is bright. A viewer's own square is always dim: you know where you stand. Explored memory is never an input: the map image is already in every client, so what to grey in is a rendering concern; token positions are not.

Three files exist once in each package and must stay byte-identical: `visibilityRule.ts`, `raycasting.ts` (the line-of-sight polygons, with perimeter samples so a capped view is a disc) and `spatialIndex.ts`. So must `tokenMask.ts`, the obscured-token mask the server applies and the GM's preview reuses. `backend/src/utils/__tests__/visionParity.test.ts` fails if any copy drifts (it holds `vibeAudio.ts`, the rule for which track a vibe period names, `doorFog.ts`, `drawingRules.ts`, who may draw and erase on a map and who is sent a drawing, and `dice-parser.ts` in step too), the same way `characterHp.ts` and `styleAllowlists.ts` are held in step. Both sides take a token's centre from `tokenCentre.ts`, kept identical by `keepInStep.test.ts`: a token covers its height in rows upward from its grid position, so its centre is half that height below its top edge. Where a token fits on a map is there too (`footprintOf`, a part of a cell counted as the whole, and `clampTokenPosition`), so the position the page offers is the one the server stores. Where a stored wall, door or light is, and how far a light or a token's darkvision reaches, is read by `storedGeometry.ts`, kept identical by the same test. Those are JSON columns nothing checks as they are read, so a number may be there as text or null: `readWalls`, `readLights` and `readFog` in `backend/src/utils/prisma-json.ts` hand every reader the numbers, and what gives none has no place on the map. The rule takes its point-in-polygon test as a parameter, so it depends on neither side's raycaster module.

A fifth shared file, `__fixtures__/vision-scenarios.json`, holds worked scenarios (a torch's rings, a sealed lit room, an open door, two viewers combining, no viewer at all, a Huge token against a wall). The backend suite checks which tokens each scenario sends; the frontend suite checks the tier at each sample point and that a token is seen exactly when it is sent. A scenario the two sides answer differently fails one of them. `__fixtures__/fog-scenarios.json` does the same for fog of war alone: which tokens are sent, and which the page draws, for tokens of several sizes, between squares, on the map's edge and with no place on it.

### WebSocket Event Reference

See [`backend/docs/WEBSOCKET_DOCUMENTATION.md`](../backend/docs/WEBSOCKET_DOCUMENTATION.md) for the handshake, the payloads and the generated inventory of every event.

---

## File Storage

Uploaded files are stored on the local filesystem under `backend/uploads/`:

```
uploads/
  maps/         global/{uuid}.{ext}                  Global and personal maps
                global/thumb_{uuid}.{ext}            Thumbnail, longest edge 512 px
                campaigns/{campaignId}/{uuid}.{ext}  A campaign's own, thumbnails beside them
  tokens/       global/…, campaigns/{campaignId}/…   As maps
  audio/        global/…, campaigns/{campaignId}/…   No thumbnails
  avatars/      {uuid}.{ext}
  documents/    global/…, campaigns/{campaignId}/…   No thumbnails
  temp/         campaign-imports/: campaign imports still in progress (the archive and a staging folder)
    uvtt/       Universal VTT uploads waiting their turn (one is read at a time across the server, its picture written beside it, then removed)
```

`Asset.filePath` and `Asset.thumbnailPath` record where each file is. Nothing
else refers to a file on disk.

Instance backups (`backup-{timestamp}.zip`) are kept outside this tree, in
`backend/backups/` or `BACKUP_DIR`, which may not point inside the uploads
directory (`backend/src/utils/backupDir.ts`). A backup is written as
`<name>.partial` and renamed once complete; the backup list removes a partial
file that no backup is writing. Its database dump waits in a folder of its own
in the system's temporary directory (`cozyvtt-db-…`, made by `mkdtemp`, so only
the backend's user can open it), and a restore unpacks the archive into another
(`cozyvtt-restore-…`). Each is removed when its work ends. Under Docker that
directory is `/tmp`, the `backend_tmp` volume, which outlives the container, so
`scripts/start.sh` also removes any that a stopped backend left.

A backup and a campaign export are written by `utils/zipWriter.ts`, which
streams the archive and opens each file only when its turn comes, so tens of
thousands of uploads hold one file open at a time; its time grows with the
square of the entries (about 18 seconds for 40,000 files). The uploads go in
stored, not compressed. A backup leaves out a symbolic link and anything else
that is not a file or a folder, and a name the restore would refuse (one with
`..` or a backslash), and logs each. Create Backup then reads the backup
against the restore's limits (`services/backupLimits.ts`: 4 GB, 100,000 files,
10 GiB unpacked) and keeps one past them with a warning. Restores and imports
read archives through `utils/archive.ts`.

An export has one map of its campaign in hand at a time, however many there
are. `services/campaignExporter.ts` goes through the archive's data files twice
(`services/campaignArchiveData.ts` gives each in pieces): to add up what the
archive would come to before anything is sent, holding none of it, and to write
them, each read again once the one before it has been taken. Both read a map in
a place among everybody's (`utils/longWork.ts`). What has been read waits in
memory for whoever downloads it, so `services/exportsAtOnce.ts` lets two exports
at once be at their data, for five minutes each, and 10 be under way in all, for
three hours each; pictures and sounds are read from the disk as they are taken.
Whoever downloads may take their time, so somebody who has no place is given that
of the export that has had one longest, which is ended, once its reader has kept
it waiting for long (`EXPORTS.keptWhileOthersWait`).

A read that waits is judged again when its wait is over. A guard asks who sent a
request as it comes, and a turn or a place can take 20 seconds after that, so
`oneAfterAnother` and `withSheetInHand` take what the route's guards ask as their
first argument (`askedAfterTheWait.test.ts` holds the two together) and ask it,
and the sign-in, once more (`refusalNow` in `middleware/stillAllowed.ts`, which
says what the guards would answer now). A change throws that from its transaction
(`holdToSignIn`), a handler with a wait of its own asks through
`MayStill`, and one that answers with one part after another asks before each: a
list (`services/libraryAnswer.ts`) and a campaign export, which can be on its way
for many minutes. `askedAfterTheWait.test.ts` finds the routes that wait in the
source too, by what their handlers call, so one that begins to wait fails there
until it asks. An answer that says what others have, found by going through every map
or every sheet, takes as long as the server is large and is judged again too:
`stillAsJudged` (`services/assetGrounds.ts`) before a delete or a move is refused
with what uses the file, `readAsAdmin` (`services/platformAdmins.ts`) before a
game system's preview is sent. `answeredAfterALook.e2e.test.ts` finds those routes.

An import has one data file in hand at a time, and `services/importsAtOnce.ts`
lets one archive be read at a time in the whole process, a preview included.
What a file comes to in memory has little to do with its size: 10 MB of brackets
takes 270 MB. So `utils/bytesOnceRead.ts` adds it up from the text, before
anything parses it, and a file over `MAX_JSON_BYTES_ONCE_READ` is left unread.

A restore runs one at a time, and `services/restoreState.ts` knows whether
one is running and whether it has started replacing the database. From then
until it ends, nothing may reach the database: the restore has already closed
every socket, `websocket/events.ts` refuses a new connection, and
`middleware/restoreGate.ts`, mounted on `/api` ahead of the session
middleware, answers every request 503. A write waiting behind the load's locks
would otherwise land on the restored rows. One that came before the load asks
as it begins, and again once its work is done, whether the database it was
asked of has been replaced (`services/changeThatWaits.ts`), and is undone and
answered 503 where it has. A save over a stored file asks just before the new
one is in place, and not after, since its transaction does not undo that
(`saveAsJudged` in `services/assetGrounds.ts`). A load that failed counts as
having replaced the database too, unless psql undid it, never ran or never connected
(`loadCertainlyFailed` in `utils/pgRestore.ts`). What the backend keeps in
memory of the old database goes with it (`leaveTheDatabaseBefore` in
`routes/admin.ts`): the fights, the explored ground not yet stored, the
`clientId`s of the chat messages that were, whether the instance was set up, the
start of the two-factor rule and the game system packages. Anything new that is
kept there needs its line. Just before the load the
restore asks again that whoever sent it is an administrator and that their
sign-in is still in the session store, and renews that sign-in
until the restore ends (`services/signInOfRequest.ts`: an upload may take longer than one lasts without
another request). Its upload waits in the backups
folder as `restore-temp-<uuid>.zip`; one a stopped backend left is removed at
start, and when the backup list is read with no restore running.

### Upload Pipeline

1. **Multer** writes the upload to `maps/global/` under a new UUID name, up to the largest per-type limit: the asset's type and scope are fields of the same multipart body, so they are not known yet
2. **Request check**: the type, the scope, the caller's right to place the asset there (`canPlaceAssetAtScope`) and its name, description and tags; a refused upload's file is deleted
3. **Size limit check**: the asset type's own limit, configurable per asset type via environment variables
4. **Content check** (`file-type` library, `middleware/fileValidation.ts`): the file's own bytes decide its type, and that type must be one the asset's kind allows (a map picture is PNG, JPEG or WebP, whatever the browser declared or the name says). Only a file `file-type` cannot identify falls through to a per-format check, and that check is positive rather than by extension: an audio upload named `.mp3` must start with an ID3 tag or an MPEG frame sync, and a document named `.txt` or `.md` must decode as UTF-8 with no NUL or control bytes. Anything else it cannot identify is refused, so an executable renamed `.md` fails here. The stored file's extension is changed to match the detected type, and must be one the asset's kind allows too: MPEG layer 1 and 2 audio is `audio/mpeg` like an MP3, but would be stored as `.mp1` or `.mp2`, which the audio route does not serve, so it is refused. The detected type is the MIME type the `Asset` row records. A map, token or avatar picture is then held to the picture limits read from its header (`utils/pictureLimits.ts`).
5. The file is moved to the folder its type and scope call for (`relocateUpload` in `utils/fileUtils.ts`; a move that fails leaves it where it is)
6. **Sharp** makes a thumbnail beside it in the picture's own format (for maps and tokens), through `openPicture` (see [Decoding pictures](#decoding-pictures)). `GET /api/assets/maps|tokens/:id/thumbnail` serves it to the Asset Library's cards, the pickers and the Map Manager, by the full picture's read rule, and sends the full picture for an asset that has none, such as a very large one of a kind that is only unpacked whole
7. The `Asset` row is created in the database, a document's with what it names; if that fails, the file and its thumbnail are removed

Editing a text or Markdown document never writes over the file. The new text
goes to a temporary file in the same folder, which is flushed to disk
(`writeBeside` in `backend/src/utils/fileUtils.ts`) and then renamed over the
original (`place`), so a crash leaves the old text or the new. The file is
written before the change's transaction opens, which holds a database
connection for the rename and never for the disk's writing; a save that is
refused by then, or finds the row deleted, removes what it wrote. A document's
saves take turns in the backend process (`saveInTurn` in
`backend/src/services/fileSaves.ts`, keyed by the asset and shared with a drawn
picture's), so its file and its recorded size come from the same save. A save
has 38 seconds for its turn, for the disk, and for whoever has a row it needs
(`FILE_SAVE_LIMITS`); after them it gives its turn back and puts nothing in
place. A document's save makes two changes of the row, and either save writes
the row once more by itself, with the new size, where the transaction fails
once the file is in place. They wait on no connection (`changeThatWaits` in
`backend/src/services/changeThatWaits.ts`), and have what is left of the 38
seconds between them, so no save is at its file after its turn. A document is
stored, or its new text put in place, together with all it names: one that
names a picture somebody is deleting waits for that too (`keepEveryName` in
`backend/src/services/sharedDocumentPictures.ts`).

### Leftover files

A file can still end up with no row: an asset delete removes the row first and
the file second (`services/filesOfDeletedRows.ts`), so a file that cannot be
removed is left, and so is one whose deletion a restore overtakes; a restore copies the
backup's files over the uploads folder whatever the restored database names;
a crash can fall between a file being written and its row. `services/orphanedFiles.ts`
finds them for the Admin Panel (`GET /api/admin/orphaned-files`). It walks the
five asset folders (not `temp/`, nor anything else in the uploads folder) and
lists each regular file whose name is not the file name of any row's
`filePath` or `thumbnailPath`. Stored names are generated UUIDs, and matching on
the name alone keeps a file whose row was written under another uploads path,
as a restored backup's rows can be. Files changed in the last hour are left
out: an upload lands in `maps/global/` before its type is known and is moved
and recorded after, and an import writes its files before its rows commit. Listing changes
nothing; `DELETE /api/admin/orphaned-files` takes the paths the admin saw and
deletes each one only if a fresh scan still lists it. Between the scan and the
first delete it asks for the administrator's role again, which can wait for
their account's row, so it reads what the rows name once more after that. It
deletes nothing while a restore runs (`restoreRunning`), which it asks before
each file, since a restore can bring back the row of a file that has none now.

### Security Headers

Two policies, because two different servers answer.
`backend/src/middleware/securityHeaders.ts` (helmet) covers what the backend
sends, which in the production stack is `/api` and `/socket.io`. Socket.io
answers `/socket.io` ahead of Express, so the one step is used twice: `app.ts`
mounts it in front of every route, and `websocket/index.ts` runs it for each
HTTP request under `/socket.io` and each WebSocket that opens. A WebSocket
refused before it opens has none of the headers: Socket.io writes that answer,
a fixed line of text, straight to the connection. The app page comes from the frontend container, so its
headers live in `frontend/security-headers.conf` and travel with it, including
when a self-hoster removes the bundled proxy and points their own at that
container. A Content-Security-Policy on a JSON response governs nothing, which
is why the page had no protection until the second file existed.

The page's policy is the wider of the two, since it also covers the page's
stylesheets, fonts and the document reader's frame. Nothing it allows is on
another site: `connect-src` names the live connection's `ws://` and `wss://`
on the page's own host, any port, because `'self'` alone does not match them
in every supported browser and the proxy's `Host` carries no port; the typefaces are part of the app
(`frontend/src/assets/fonts`, one `@font-face` per family and character range, and per weight where a family
has no variable font, so a browser fetches only
what the page uses), and the build inlines the smallest as `data:` addresses.
It is strict where it counts, `script-src 'self'` with no
`unsafe-inline`, which the built page allows because Vite emits no inline
script. It deliberately omits `upgrade-insecure-requests`, since CozyVTT is
commonly served over plain HTTP on a home network and that directive would
break such an instance.

nginx does not inherit `add_header` into a location that sets one of its own,
and `try_files` routes `/` through the `= /index.html` block, so the headers
are included per location rather than declared once at server level. A test
asserts that per block.

`/manifest.webmanifest`, which lets the app go on a home screen, has a
location of its own that gives it its type, `application/manifest+json`, which
the image's types do not name, and has it revalidated on every load.

The app page's fallback is `try_files $uri /index.html` with no `$uri/`, and a
request that names a folder of the build is rewritten to `/index.html` first.
The build keeps its scripts and styles in a folder called `assets/`, which is
also the address of the Asset Library page: `$uri/` matched that folder and
nginx refused to list it, so reloading `/assets` gave `403 Forbidden`.
`frontend/src/__tests__/spaFallback.test.ts` walks the config for such paths.

### Serving Audio

Ambient audio is not relayed through the server. The GM's choice is broadcast as
a URL and each player's browser fetches the file itself, so a track must be
readable by every member while it plays. `canReadAsset` grants exactly that: the
asset id recorded in the campaign's `vibeSettings.atmosphereAudio` is readable by
that campaign's members for as long as it is recorded. Because setting a track is
therefore an act of sharing, the socket handler checks the GM can read it first,
and never as an admin. It is also the only writer of that setting that takes an
id from a client: the campaign settings routes carry the stored value through
untouched, because they cannot make that check. A campaign import never keeps
the archive's id either. It names only the copy of the track it has just
imported into the new campaign, an asset of that campaign uploaded by the
importer, or no track. The route sends the `Content-Type` from the file's
validated extension, never the uploader-supplied `mimeType`, with `nosniff` on
both whole-file and range responses.

### Serving Documents

The server never parses a document, and the image library is never handed one (see [Decoding pictures](#decoding-pictures)); the defence is in how it is served. `GET /api/assets/documents/:id` chooses the `Content-Type` from the validated extension, never from the stored `mimeType` the uploader supplied, and sends Markdown and text as `text/plain` so a browser never renders a document as HTML. The response carries `X-Content-Type-Options: nosniff` and a `default-src 'none'; sandbox` Content-Security-Policy. The reader renders Markdown with `react-markdown` (raw HTML disabled, `javascript:` and `data:` links stripped, images from any origin but this instance replaced by their alt text so a shared document cannot make readers' browsers call out to another host) and shows PDFs in an `<iframe sandbox="allow-scripts">`, which gives the frame a null origin: it cannot reach the session cookie or call the API. "Open in a new tab" shows a PDF in the browser's own viewer at the app's origin, with the isolation that viewer provides and nothing more; that is the same trust every site with a PDF link extends, and the reason the in-app reader uses a sandboxed frame instead. A read the caller is not allowed answers 404, not 403, so the response cannot confirm the document exists. Text documents are served `Cache-Control: private, no-cache` with an ETag taken from the file, because they can be edited in place; the immutable caching the other asset routes use would hand a reader the old text.

### Serving Images

Maps, tokens and avatars are served with an explicit `Content-Type` from a small
whitelist of image types (and a PDF, kept for maps stored as one before PDF maps were refused), keyed on the file's extension,
with `X-Content-Type-Options: nosniff`. Anything whose extension is not on that
list goes out as `application/octet-stream`, which a browser downloads rather
than renders. This matters because the extension is not trusted on its own: the
upload accepts a file by its bytes, so a genuine image can arrive named
`evil.html`, or a GIF whose header is also valid JavaScript named `x.js`. Two
things stop that reaching a browser as a page or a script. The upload renames
the stored file to the extension its validated content calls for, so nothing but
a real image extension is ever written. And the serving routes send the safe
type above, so a file already on disk under a bad name is still served as bytes,
never executed. Both are needed: the first for new uploads, the second for
anything already stored.

### Pictures a map may name

A map's picture and spirit layer may name only an asset uploaded as a map
picture (`isMapPicture` in `backend/src/services/permissions.ts`, asked by the
map routes after `canReferenceAsset` decides whether the GM may use the asset
at all). It reads the asset row's own type: an address gives its asset by id,
whatever folder it names, and a bare id is stored under `/api/assets/maps/`,
so an address cannot say what it points at. The address already stored on the
map passes unchanged, so a map stored before the rule keeps its picture. A
campaign import drops a map's picture or spirit layer that names an asset it
did not import as MAP, and says so in the import's warnings.

A token's picture may name only an asset uploaded as a token picture
(`isTokenPicture`, beside it), by the same reading of the asset's type and
with the same exception for the address already stored. It is asked wherever
a request names a token's picture: the token routes, the token template and
creature routes, and a character's and a character template's
`tokenImageUrl`, since each becomes a token's picture on the map. An
animated map picture may hold 200 million pixels across its frames, a token
picture 50 million, and every member at the table draws a token's picture.
A copy the server makes of a record it
already holds (duplicating a creature, copying a character, moving a token
to another map) names nothing new and is not asked. A campaign import drops
a token's, a creature's or a token template's picture that names an asset it
did not import as TOKEN, and says so in the import's warnings.

### Decoding pictures

sharp, over libvips, is what the backend decodes pictures with: a thumbnail
at upload and at Universal VTT import, and the picture's size for the
Universal VTT import and export and for a map being lined up with its picture. libvips has readers for far more than a CozyVTT picture
can be, SVG through librsvg, TIFF and HEIF among them, and picks one by the
bytes it is handed. `backend/src/utils/sharpInput.ts`, the only module that
imports sharp (a test holds it to that), keeps it to PNG, JPEG, WebP and GIF
in two ways:

- When it loads, it switches off every libvips reader for the whole process
  (`sharp.block`) and switches back on only the PNG, JPEG, WebP and GIF
  readers, from a file and from bytes (`ALLOWED_LIBVIPS_READERS`). Anything
  else handed to sharp fails as an unsupported format. The names are
  libvips's own; one it does not know switches nothing on, so the tests read
  each of the four formats from a file and from bytes, and check that SVG,
  TIFF and AVIF are refused.
- `openPicture`, which every call goes through, identifies the bytes with
  `file-type` and refuses anything but those four formats before sharp sees
  it, so a caller gets an error it can answer. `file-type` calls anything that
  starts with the letters `GIF` a GIF, and libvips reads only what starts
  `GIF87a` or `GIF89a` as one, so a GIF's header is checked in full.

The checks sit where the bytes are read because a stored row can name any
file, a map stored before the rule above included. The export answers such a
map 422; a thumbnail that cannot be made is left out, as before.

libvips reads most pictures a few rows at a time, however large they are.
Some can only be unpacked whole, and a file of a megabyte may come to a
gigabyte: an interlaced PNG, a progressive JPEG (or any other whose picture
comes in several passes), a GIF, and a WebP that is lossless or has
see-through parts. `bytesUnpackedWhole` (`utils/pictureUnpacked.ts`) works out
from the header what one comes to, and `generateThumbnail` makes none past
64 MB (`THUMBNAILS.unpackedAtMost`): the thumbnail route then sends the full
picture. Thumbnails are made one at a time in the whole process, by turns
among those who upload. One that waits longer than 20 seconds, or takes longer
than that to make, is left out too, so that an upload is answered inside the
time the proxy waits. sharp's cache of what it has unpacked is off.

### Universal VTT imports

A Universal VTT file is JSON with its picture inside it as base64, over 70 MB
for the largest. Imports are read one at a time across the server
(`uvttImportQueue` in `services/uvttImportQueue.ts`, over
`utils/serialQueue.ts`), and a user may have only one under way. Each upload
waits its turn on disk in `uploads/temp/uvtt/` and is removed when its import
ends, however it ends. The queue always moves on:

- An import that runs past 30 seconds is answered 503, is stopped at its next
  step, removes what it had saved, and the next one starts.
- An import that cannot start within 20 seconds is refused with 503 and
  `Retry-After`. Waiting and running together then stay under the 60 seconds
  the bundled nginx gives an API request, so the GM sees the reason.
- An import whose request has closed while it waits is dropped without being
  read.

Neither the file nor its picture is ever held whole. `services/uvttScan.ts`
goes through the file a piece at a time, writes the picture beside it as it is
decoded, and keeps the rest of the text, which may be 8 MB. The picture is
checked and measured on the disk, and moved into the campaign's folder once the
file has become a map. The rest is read as JSON (`contentsOfUVTT` in
`services/uvttParser.ts`) and made into a map (`mapFromUVTT`) in every one of the
places maps are read in at once (`inEveryPlaceToRead` in `utils/longWork.ts`), as
it may come to as much as those hold together; it is refused unread where its
text says it would come to more. `mapFromUVTT` lines the grid up
with the picture where the file's square size, times its number of squares,
comes to the size read from the picture itself, and leaves the picture stretched
anywhere else. The numbers go through the checks a map's placement has on
every path, and the map's size is worked out as the map forms do
(`squaresToHold` in `utils/picturePlacement.ts`, held to the page's by
`keepInStep.test.ts`).

An export (`services/uvttExporter.ts`) never has the picture in memory. The map
is read, and all the file says beside its picture made into text, in one of the
places maps are read in; then the picture goes from its file into the answer as
base64, 48 KB at a time (`pictureAsText`), as fast as the caller takes it.

### Asset Scoping

Assets have three scopes:

| Scope | Who can see/use it | Who can upload |
|-------|--------------------|----------------|
| `GLOBAL` | All users on the platform | Admins and Global Asset Managers |
| `USER` | The uploading user only, plus members of any campaign that is *using* the asset: a map on the table, the art of a token of it they are sent, a character's, or the track it is currently playing, and for a document, one shared with it | Any user |
| `CAMPAIGN` | All campaign members, except that a player or spectator sees a map picture only while a table they sit at shows it (see [Vision model](#vision-model)); the GM always | Campaign GM, players (tokens only) |

Rewriting a document's text follows `mayChangeAsset` in
`services/permissions.ts`. An admin may change any asset. A `GLOBAL` asset may
also be changed by its uploader while they still manage global assets, a
`USER` asset by its uploader, and a `CAMPAIGN` asset by its uploader while they
are still a member, or by the campaign's GM. A campaign asset with no campaign
recorded is an admin's alone.

Deleting an asset and moving it out of its scope follow `mayRemoveAsset`
(`services/assetRemoval.ts`), one rule for both routes, so a right the delete
route takes away cannot be kept through the move. It is `mayChangeAsset`
narrowed for a campaign asset's uploader who does not run the campaign: they
may delete or move it only while nothing but their own characters, the tokens
they control and their own documents use it (`usedByOthersThan` in
`services/assetUsage.ts`). A GM who handed the seat over therefore cannot
delete the pictures the new GM's maps use.

A delete of an asset in use is answered with where it is used, and that list
is read from what the caller may see alone (`assetUsageFor`). Every use is
looked at only where that finds nothing, and then the answer says that there
is one and no more (`USED_OUT_OF_SIGHT`). So a player who asks over and over
about a picture their own character has is told nothing when a creature under
the fog takes it up. Only a delete that would otherwise succeed, or a move,
can still show that something they are not sent uses a picture.

---

## Game Systems Architecture

### Adding a Game System

See [GAME_SYSTEMS.md](GAME_SYSTEMS.md) for the guide.

### How It Works

Every question the app asks about a game system is answered by a registry: one entry for each system, and one for a character, template or campaign with no system. Code that needs to know something about a system asks its entry and compares no identifier itself. The registry has three layers:

| Layer | Where | What it answers |
|---|---|---|
| The rules | `utils/rules/systemRules.ts`, the same file in both projects | What the server and the page must agree on: the sheet field that holds the character's name, the fields only the GM reads, where the sheet keeps hit points and how they change, the most hit points a sheet says its character has, whether it tracks hit dice, the scale of its stat blocks, and how initiative is settled for a character and for a creature. It also lists the systems (`BUILT_IN_SYSTEM_IDS`) |
| The server's entries | `backend/src/game-systems/registry.ts` | What only the server has: the Zod schema a sheet is checked by, the starter templates, the conversion of sheets an older version stored, the move of fields from before 1.3.0, and what a sheet of the system looks like with no system recorded. Each entry carries its system's rules |
| The browser's entries | `frontend/src/game-systems/`: `registry.ts`, one file for each system, `installedSystems.ts` for the installed packages the page holds, and five files that each hold one answer for every built-in system (`sheetRolls.ts`, `sheetPages.tsx`, `sheetWindows.tsx`, `creatureRolls.ts`, `statBlocks.tsx`); `sheetPages.tsx` and `sheetWindows.tsx` draw an installed package's sheet from its entry | What only the page has: labels, badge tint, credits, starting sheets, roll modes, conditions, the cone and diagonal rules, the creature model, and which sheet, rolls and stat block to draw. The page asks `systemRules` for the rules |

**Asking.** `systemEntry(gameSystem)` in each registry and `systemRules(gameSystem)` take whatever a stored row or a payload holds and never throw. For `null`, `undefined` or a value CozyVTT does not know they answer as no system: a Flexible sheet's schema, no templates, no hit point rule and no initiative rule (the caller then rolls a flat d20), and on the page the creature editor and rolls of the system the entry names as `creatureSystem`, which is 5E. The entry of no system is written out like any other, so what the app does without a system is in one place. A value from before 1.7.0 is read as its new one first, by `legacy/gameSystemAliases.ts`, wherever a request, an archive or a file can still carry one; the registries are asked with a stored value or one already read this way. The frontend's `isKnownSystem` tells a system (a built-in one or an installed package the page holds) from a value it does not know where the page shows the latter as **Unsupported system**; `isBuiltInSystem` tells a built-in system where an answer is kept for each of those alone.

**Files both projects hold.** The two projects share no package, so what both need is the same file in each, and a test in the backend suite compares the copies byte for byte:

| File, in `backend/src/` and `frontend/src/` | Compared in |
|---|---|
| `utils/rules/systemRules.ts`, `fifthEdition.ts`, `fantasyD20.ts`, `horrorD100.ts`, `initiative.ts` | `backend/src/utils/rules/__tests__/fifthEdition.test.ts` |
| `utils/rules/hitPoints.ts` | `backend/src/utils/rules/__tests__/hitPoints.test.ts` |
| `utils/rules/mapGrid.ts`, the kinds of grid a map may have, its units of distance, the rounding of a token's position on a map with no grid (`roundPosition`) and a map's scale (`mapScale`) | `backend/src/utils/rules/__tests__/mapGrid.test.ts` |
| `utils/rules/hexPlaces.ts`, where the hexes of a map are, which of them a token covers and where one more is free to stand, and `utils/rules/markedRuns.ts`, the table that search marks | `backend/src/utils/rules/__tests__/hexPlaces.test.ts` |
| `utils/rules/clearPlaces.ts`, whether a token is in another's way on a map of squares or with no grid, and the nearest place where none is | `backend/src/utils/rules/__tests__/clearPlaces.test.ts` |
| `utils/characterHp.ts` | `backend/src/utils/__tests__/characterHp.test.ts` |
| `legacy/gameSystemAliases.ts`, `legacy/retiredGameSystem.ts` | `backend/src/__tests__/keepInStep.test.ts` |
| `utils/formula.ts` (see [Formulas](#formulas)) | `backend/src/__tests__/keepInStep.test.ts` |
| `utils/rules/packageSheet.ts` (see [Package sheets](#package-sheets)), with its tests as `utils/formula.ts` has them | `backend/src/__tests__/keepInStep.test.ts` |
| `utils/rules/packageInitiative.ts`, how a package settles a character's initiative (`packageInitiative`), which the server's entry rolls by and the roll picker shows | `backend/src/__tests__/keepInStep.test.ts` |
| `utils/rules/packageRetired.ts`, the shape of a package sheet's record of values no longer on the sheet (`retired`) and the reader of a stored one, which the server writes and filters and the page shows | `backend/src/__tests__/keepInStep.test.ts` |
| `utils/rules/conditionNames.ts`, the name a condition is known by (`conditionKey`), which the package reader compares a package's conditions by and the page matches a condition to its badge and its listed spelling by | `backend/src/__tests__/keepInStep.test.ts` |
| `utils/rules/packageDefinition.ts`, the type of a game system package. The build fails when a required key, a member of a union or the type of a value differs from what the schema of the package file parses (`validators/systemPackage/schema.ts`); `keepInStep.test.ts` compares the two key by key and catches the rest, such as an optional key only one of them has | `backend/src/__tests__/keepInStep.test.ts` |

The list of systems is written in `BUILT_IN_SYSTEM_IDS`, which the backend's `GameSystem` is built from (`game-systems/index.ts`), and in the frontend's `GameSystem` enum; `keepInStep.test.ts` fails when the frontend's differs. In the database each system is a row of `InstalledGameSystem`, which a campaign, a character, a template and a creature name by its id in `gameSystem`, a foreign key that refuses the delete of a system in use. The rows of the built-in systems come from the migrations, held to the list by `installedGameSystemsMigration.test.ts`, and `ensureBuiltInSystems` (`services/builtInSystems.ts`) inserts any that is missing before the server listens. The table also has the columns an imported package's row will hold.

**What keeps it so.** The entry types have no optional member, so a new answer added to one fails the build until every system and the entry of no system give it. `describe('a game system is named only by its registry')` in `backend/src/__tests__/keepInStep.test.ts` reads every source file of both projects and fails for one that writes a system's identifier outside its list of allowed files, each with its reason: the two `game-systems/` folders, `systemRules.ts`, the `legacy/` folders, a file named for the one system it belongs to, a system's sheet folder, the frontend's enum and its map of sheet types, and the bundled creatures. It also fails when anything on the server but the registry imports the conversion of older sheets (`legacy/sheetConversion.ts`).

The files of one system, in each project (see [GAME_SYSTEMS.md](GAME_SYSTEMS.md) for what goes in each):

```
Backend                              Frontend
─────────────────────────────────   ────────────────────────────────────
validators/game-systems/            types/game-systems/{system}.ts
  {system}.schema.ts                  The sheet's TypeScript type, which
  Zod schema: decides what is         keepInStep.test.ts compares with
  stored, and the backend's type      the schema field by field
  (z.infer)
                                    components/character-sheets/{system}/
utils/character-templates/            {System}CharacterSheet.tsx  ← the sheet
  {system}-templates.ts               (optionally split into a
  Named starting templates             …View / …Editor / components/ set)

prisma/migrations/                  game-systems/registry.ts
  The system's row in                 The system's entry: labels, tint,
  InstalledGameSystem                 credits, starting sheets, roll modes,
                                      conditions, cone rule and creature
game-systems/registry.ts              model, which constants/game-systems.ts
  The system's entry: its rules,      builds the labels and the
  schema and templates                creation-dropdown options from

utils/rules/systemRules.ts          game-systems/sheetRolls.ts,
  The system's rules                  sheetPages.tsx, sheetWindows.tsx,
                                      creatureRolls.ts, statBlocks.tsx
                                      The system's rolls and sheets, and
                                      its creatures' rolls and stat blocks

                                    types/gameSystem.ts
                                      The frontend's GameSystem enum

                                    utils/rules/systemRules.ts
                                      The system's rules, the same file
                                      as the backend's
```

Character data round-trips as JSON:

```
User edits sheet → editor calls onSave(data, showToast?, tokenImageUrl?)
→ CharacterEditorPage sends PUT /api/characters/:id { data, updatedAt, gameSystem, systemChecksum }
  (the system the sheet was drawn on and, for a package, the checksum of its definition)
→ Backend refuses with 409 GAME_SYSTEM_CHANGED a sheet drawn on a package since
  removed or with a version since replaced (drawnOn in services/gameSystemAccess)
→ Backend moves any pre-1.3.0 fields into the ones the sheet reads (utils/sheetFieldMigrations)
→ Backend validates data against the game-system Zod schema (mostly optional fields),
  or the Flexible layout when the character has no game system
→ The parsed sheet is stored as character.data in PostgreSQL, so a key the schema
  does not declare is dropped; a stale updatedAt (the character changed since the
  sheet was loaded) is refused with 409 and nothing is written
→ On a 409 the editor stays open: the host fetches the newest version, carries the
  user's changes onto it (utils/reapplyEdits, the difference between the version
  the editor opened and what it sent), shows them, and saves only on confirmation
  (components/character/StaleSaveDialog); a newest version on another game system
  is not carried onto, and the dialog says so
→ On load: GET /api/characters/:id returns character.data
→ CharacterSheetRouter asks game-systems/sheetPages.tsx for the sheet of character.gameSystem and hydrates it
```

### Formulas

`utils/formula.ts` reads and works out formulas such as `floor((brawn - 10) / 2)`: a small language for writing a sheet's computed values as data, so that a value's rule can be stored and checked as text and is never code. `utils/rules/packageSheet.ts` reads a game system package's formulas with it (see [Package sheets](#package-sheets)). It treats every formula as written by a stranger.

- **Two copies, no dependency.** The file is in `backend/src/utils/` and `frontend/src/utils/`, byte for byte, so the server and the page cannot read a formula differently. It imports nothing and uses no package: the whole language is the one file. Its tests are in each project's `utils/__tests__/formula.test.ts`, the frontend's being the backend's under one line importing Vitest. `keepInStep.test.ts` compares both pairs. It also reads the file's code for the usual ways text gets run or a member read by name (`eval`, `Function`, a regular expression, `Reflect`, the `in` operator, a timer, a square bracket anywhere but a short list of number indexes) and fails on one. That is a check of the text for slips, and no proof: an index under a listed name passes whatever it holds, so a change to the file is still read by a person.
- **What a formula may hold.** Numbers; references (`brawn`, `hp.current`, `skills.climb.value`: a lower-case name, or two or three joined by dots); `+ - * / %`, brackets and a leading minus; `< <= > >= == !=`, which do not chain; `and`, `or`, `not`; and the functions `if`, `min`, `max`, `floor`, `ceil`, `round`, `abs`, `clamp` and `lookup(table, value)`. From loosest to tightest: `or`, `and`, `not`, a comparison, `+ -`, `* / %`, a leading minus. There is no text literal, no assignment, no reading a part off a value and no other call. A function's name is found with `Map.get` in a fixed table, and a reference is only ever handed, as text, to the caller's scope.
- **Reading.** `parseFormula(source)` answers a `Formula` or a refusal: a fixed sentence and a position, never the text it refused. `FORMULA_LIMITS` caps a formula at 500 characters, 100 tokens and 20 levels of brackets, calls and leading signs, checked as the text is read, so the parser's recursion is bounded. The tree is kept inside the module and found by the `Formula` object itself; an object from anywhere else (a copy, parsed JSON) is not a formula and comes to null. The `Formula` type carries a mark only `parseFormula` gives, and `isFormula(value)` answers the same of any value.
- **Working out.** `evaluateFormula(formula, scope)` asks the scope for each reference (`scope.value`) and each lookup (`scope.lookup`) and answers a number, a boolean, a text or null. It never throws and always ends: a division or remainder by zero, a number too large, a missing value, a value of the wrong kind and a scope that throws all give null. Text comes only from the scope, passes through `if`, and gives null in any arithmetic or comparison. A condition is a boolean or a number, where any but zero is true. `if` works out only the branch it takes. A true side settles `or` and a false side settles `and`, even beside a value that is missing; the left side is worked out first, and the right only when the left does not settle it.
- **Order.** `formulaReferences(formula)` lists the fields and lookup tables a formula reads. `orderFormulas(formulas)` takes formulas keyed by the reference their answer is read by (`brawn_mod`, `hp.maximum`) and gives the order to work them out in, each after what it reads, or names a cycle. A formula reads another only where one of its references is that key, whole. It uses a queue and no recursion, in time that grows with the number of formulas and references. It never throws: what is not a `Map` counts as an empty one.
- **What the caller checks with.** `FORMULA_WORDS` lists `and`, `or` and `not`: written alone each is a sign, so nothing a formula is to read can be named one. `formulaMayBeText(formula, sources)` answers whether a formula may come to a text, given which of its references and lookup tables may: text passes through a reference, a lookup and the branches of `if`, and nowhere else. It never throws, and an answer from `sources` that throws counts as text. `formulaMayBeNumber(formula, sources)` answers whether it may come to a number: a comparison, `and`, `or` and `not` come to true or false only, and so does a reference or lookup the sources say holds no number, or an `if` whose two branches can come to none. An answer that throws counts as a number.

### Package sheets

`utils/rules/packageSheet.ts` reads the formulas of a game system package (its type is `utils/rules/packageDefinition.ts`) and works out what they come to over a character's sheet. Both files are the same in both projects and import nothing but each other and `utils/formula.ts`, so the server and the page work a sheet out alike.

- **Building.** `buildPackageSheet(definition)` answers a `PackageSheet` or the issues that refuse the package's formulas, each a place in the package and a fixed sentence that repeats nothing of the package but an id, at most 50 of them and never fewer than one for a refused package, whatever limit it is handed. It refuses: a formula `parseFormula` refuses, with that reason and the character it stopped at; a reference that names nothing a formula can read; a lookup the package does not have; a section, field, column, fixed row or lookup with the id `and`, `or` or `not`; formulas that read each other in a circle, which it names; a formula outside a GM-only part that reads a GM-only part, which also covers reading one through a computed field, since that field would have to be GM-only itself; and a roll's target or a resource's maximum that can come to text, or can only come to true or false. `mayBeText` and `mayBeNumber` say the same of each computed field, for the package reader's placeholders and initiative field. With `stored: true`, which the server's `readStoredPackage` and `packageEntry` and the page's store of installed packages pass, it refuses none of the rules added after packages could be installed (a formula of only true or false where a number is needed, a maximum reading its own resource's current value): a rule added later applies to imports and updates only. It never throws.
- **What a reference reads.** A `number` or `boolean` field, or a `computed` field, by its id; a part of a resource as `<id>.current`, `<id>.maximum` or `<id>.temporary`, the temporary points only when the resource has them (`packageResourceReads`, which the package reader's check of dice placeholders asks too) and the maximum however it is given: the package's number, what its formula comes to, or the one the sheet stores; a number or boolean cell of a table with fixed rows as `<table>.<row>.<column>`; and, in a row roll's target or a computed column's formula, a number, boolean or computed column of that row, by the column's id. A cell of a computed column is never read from outside its table. Text, a select, a list, a whole resource and a whole table are refused. A placeholder names less than a formula: a number or computed field, a part of a resource or a number or computed column of its row, as the reader's check allows, and a test holds the reader and the sheet to the same answer for each.
- **Order.** Formulas are keyed by the reference others read them by: a computed field's id, and `<id>.maximum` for a maximum given by a formula. `order` lists those keys, each after what it reads; a table's computed columns are ordered among themselves the same way. A roll's target is read by nothing and is worked out last.
- **Working out.** `over(data)` works a sheet out once and answers any number of questions about it afterwards, which is what code asking several (a roll's placeholders and its target) uses; the methods below that take `data` are each `over(data)` and one question. `compute(data)` gives every keyed value. `rollTarget(part, data, row?, at?)` gives the number a field's roll, or a table row's roll, is held against, `at` being the roll's place in the table's rolls for each row (`packageRowRolls`: its `rowRoll` as a list of one, or its `rowRolls`), the first where it is left out, and `placeholder(reference, data, row?)` the whole number a placeholder in a roll's dice stands for, a fraction rounded down; each is null where there is no number. `value(reference, data, row?)` gives whatever a formula naming the reference would read, and `maximum(resource, data)` a resource's maximum however it is given: the package's number, what its formula comes to, or the one the sheet stores when the package gives none (`packageResourceStores` says which parts of a resource a sheet stores). A stored value is read only when it is of the kind its field holds and within the field's bounds (`packageNumberBounds`, `packageNumberFits`, and whole numbers from 0 up for the parts of a resource, a maximum a formula gives being rounded down to one), and is null otherwise, with two exceptions: a boolean that holds nothing (no key, or null) reads false, and a number with `afterRoll` that holds nothing reads as its default, or 0. A lookup gives the result of the first row that holds the number.
- **Names from a stranger.** The parts of the package are put into `Map`s as it is read, and each object of a sheet is read through a `Map` made from its own keys (`Object.entries`), once per object. What each reference of the package's own formulas reads is found once and kept; a reference asked for afterwards that the package does not name is worked out each time and kept nowhere, so the sheet's memory is bounded by the package. No name from a package or a sheet indexes an object, so `hp.constructor` or a sheet key named `__proto__` reads nothing, and a value an object inherits is not a value of the sheet.
- **Numbers set back after a roll.** `resets(part, at?)` names the `number` fields with `"afterRoll": "reset"` that a roll reads, by a placeholder of its dice or its `zeroPool` or by its target, directly or through computed fields, formula maximums and computed columns, each reference read as the roll reads it, and the value each goes back to. It is found once as the package is read, a row of bits for each formula joined in the order the formulas are worked out, so its cost is the package's references times one word for every 32 such fields. The page (`components/character-sheets/package/resetAfterRoll.ts`) sets them back once the table has made the roll, from the sheet's buttons and the roll picker: it reads the character again and saves it through `PUT /api/characters/:id` with its `updatedAt`, each field set back only where it still holds the number the roll read, one character's resets one after another. The same module changes such a number where the roll is made (`changeRollNumber`), for a reader the host says may save the character: the sheet draws it as `RollNumberControl.tsx` (one fewer, a box, one more), and the **Roll...** picker draws the same control above its rolls for each such number a listed roll reads. While it is open the picker follows the character, as the sheet's window does: it takes the sheet `character.updated` carries for it (the copy without a sheet, sent to a campaign that only holds a token for the character, is skipped) and fetches the character again on `character.hp.updated`, keeping the owner it loaded; of the copies heard it keeps the newest by `updatedAt`, and only of the character it follows (a fetch that answers once it follows another is dropped), and of the character it was opened with, its own last save and that copy, the newest by `updatedAt` is the one read. Its rows are keyed by the roll each is (`components/campaign/rollRows.ts`, a package roll's `key`: its field, or its row and place), so a roll that comes or goes moves no other roll under the keyboard's focus, and a focused row that goes leaves the focus on the dialog; the creature picker, whose token and held numbers change its list while open, does the same. `useRollNumbers.ts` shows the number wanted at once, so the rolls listed and the roll made read it and the roll's reset is handed the sheet as it read it, and saves it in the resets' queue: the character read again, only that field written, `updatedAt` and the system's checksum sent, a stale save tried again. The latest number wanted for each character and field is kept until a save takes it, so quick presses make one save and no timer is lost when the picker closes, and a save that fails before taking it drops it, so the rest of the burst saves nothing; a failure puts the stored number back, in the control's box too over anything typed (`RollNumbers.failures`, which `PackageNumberInput` hears as `dropTyped`), and is said as a failed reset is. A creature's `number` fields may have the key too: its sheet is built by the same rules (`buildCreatureSheet`), so `resets` answers for its rolls, and `npc-stat-blocks/useCreatureRollNumbers.ts` is the counterpart of `useRollNumbers.ts` with no save. The NPC roll picker and a package creature's stat block with roll buttons (`PackageStatBlockView` with `onRoll`) draw the same control; the number changed is held by the picker or the stat block alone, the rolls listed and made read the stat block's values with it in place, and once the table has made a roll that read it, it is let go where it still holds the number the roll read, and the stat block's own number shows again. Nothing writes the stat block or the token: a stat block is saved whole, with no guard against a change made in between. `rollNumbers.ts` holds what the two share: the `RollNumbers` shape the control asks, the values with the numbers shown in place, and which numbers a picker offers above its rolls.
- **Nothing parsed is stored.** A `Formula` lives only inside the built `PackageSheet`. The package keeps each formula as the text its file gave, and it is read again whenever a sheet is built.
- **Cost.** A package of the largest size the format allows (1,000 fields, 2,000 formulas of 97 tokens, a chain of 952 computed fields, 50 lookups of 200 rows read to their last row) builds in about 40 ms and works a sheet out in about 6 ms; the tests hold these to 500 ms, and to 250 ms for a sheet worked out four times.

---

### Game system packages

A game system package is one JSON file that describes a game system as data ([GAME_SYSTEM_PACKAGES.md](GAME_SYSTEM_PACKAGES.md) is the authors' guide). A platform administrator imports one through the routes under `/api/admin/game-systems` (see [Installed packages](#installed-packages) below), which store it as a row of `InstalledGameSystem`, and the server loads every stored package into its registry (see [The registry at run time](#the-registry-at-run-time) below), so a campaign, a character and a character template can be on a package's system. The page draws a package's sheet from its definition (see [The registry in the browser](#the-registry-in-the-browser) below). Every file goes through the reader, in `backend/src/validators/systemPackage/`, which turns a file's bytes into a package or the reasons it is refused.

`readSystemPackage(bytes)` treats the file as hostile whoever uploads it and never throws. Its stages run in this order, each only on what the one before let through:

| Stage | Where | What it holds the file to |
|---|---|---|
| Size, encoding, nesting, a first count | `read.ts`, `utils/jsonDepth.ts` | 1 MB, UTF-8, 32 levels, and no more commas than 200,000 values need, all before anything parses it |
| Keys written twice | `read.ts`, `utils/jsonRepeatedKeys.ts` | No object writes a key twice. Looked for in the text, since `JSON.parse` keeps the last value and drops the rest; a key is compared as it is read, escapes decoded |
| Parsing and an exact count | `read.ts` | Readable JSON, one object, 200,000 values, no list or object larger than any the format has |
| Keys and text no package may hold | `read.ts` | No key named `__proto__`, `constructor` or `prototype`, and none that holds a backslash; no control or invisible format characters; no number too large to read |
| The format | `shape.ts`, `schema.ts` | The strict Zod schema, checked a part at a time so a file of many wrong values cannot make Zod build an issue for each |
| What one part says of another | `check.ts` | Ids used once, the name field a text field, hit points a resource, every placeholder of a dice text standing as a number added, a number of dice or a die's size (`dicePlaceholderUses`, the sheet's own reading), every dice text one the dice roller takes with each number of dice at 1 and again at 0, each die size at 1 and every other placeholder at 0, a roll's `zeroPool` held to the same as a dice text of its own (`parts.ts` lists it after its `dice`), written only beside dice whose every term takes its number of dice from the sheet and with no placeholder of its own beside a d, nothing the table reads being for the GM only; the same of the package's creatures, as a sheet of their own |
| Formulas | `formulas.ts`, `utils/rules/packageSheet.ts`, `utils/rules/packageCreatures.ts` | Every formula read by the formula language and held to what it may name (see [Package sheets](#package-sheets)), the creatures' over their own parts alone, and no placeholder or initiative field naming a computed field that can come to text or only to true or false |
| Starting sheets | `presets.ts`, `game-systems/packageSchema.ts` | Each preset holds only what a sheet of the package stores: it passes the sheet's schema and loses nothing to it, checked a key and a row at a time |

A refusal lists at most 50 issues, each a path and a fixed sentence (`issues.ts`): a reason repeats nothing of the file but an id, and a key of the file's own is written into a path in quotes, in a few safe characters and cut short. An accepted file answers with the package, its canonical text (`canonical.ts`: keys sorted, no white space) and the SHA-256 of that text. The package holds each formula as the text the file gave; the formula stage reads them to prove they can be read and keeps nothing.

#### The hostile file: each defence and its test

Whoever uploads a package, its author is a stranger. This is every defence against the file, with the test file that holds it, so a change to one can be checked against the other. Paths are under `backend/src/`. A test (`validators/systemPackage/__tests__/defences.test.ts`) fails when a file named here does not exist, or when a test file of the reader is not named.

| Defence | Where | Held by |
|---|---|---|
| Only a platform administrator, with two-factor authentication within its deadline, reaches a route; a refused caller's file is never read | `routes/adminGameSystems.ts`, `middleware/auth.ts` | `routes/__tests__/adminGameSystems.e2e.test.ts` |
| The upload stops at 1 MB, is held in memory and never written to disk; a larger body is not handed to the reader | `routes/adminGameSystems.ts` (multer) | `routes/__tests__/adminGameSystems.e2e.test.ts` |
| One file per administrator is read at a time, a stalled upload included; a form holding the null character and a request from another site are refused | `utils/oneAtATime.ts`, `middleware/nulCharacter.ts` | `utils/__tests__/oneAtATime.test.ts`, `routes/__tests__/adminGameSystems.e2e.test.ts` |
| Size, UTF-8, 32 levels of nesting and a first count of values, all on the bytes and text before anything parses them | `validators/systemPackage/read.ts`, `utils/jsonDepth.ts` | `utils/__tests__/jsonDepth.test.ts`, `validators/systemPackage/__tests__/read.test.ts` |
| A key written twice in one object is refused, found in the text in one pass with no recursion, holding at most 32 levels of twice 1,100 keys | `utils/jsonRepeatedKeys.ts` | `utils/__tests__/jsonRepeatedKeys.test.ts` (against what a generator wrote and against `JSON.parse`), `validators/systemPackage/__tests__/read.test.ts` |
| 200,000 values, no list over 1,000 entries, no object over 1,100 keys, counted with a list of its own before any stage that costs by the value | `validators/systemPackage/read.ts` | `validators/systemPackage/__tests__/read.test.ts` ("a file built to exhaust the reader": each refused within 1 s and 28 MB) |
| No key named `__proto__`, `constructor` or `prototype`, none holding a backslash, no control or invisible format characters, no half surrogate pair, no number read as infinite | `validators/systemPackage/read.ts` | `validators/systemPackage/__tests__/read.test.ts`, with the refused files in `validators/systemPackage/__fixtures__/refused/cases.ts` |
| The strict format, a part at a time, so a file of many wrong values makes at most 50 issues; the whole schema then agrees | `validators/systemPackage/shape.ts`, `schema.ts` | `validators/systemPackage/__tests__/read.test.ts` (the part-wise and whole checks compared over the refused files and 3,000 changed ones) |
| Ids: a package id is not a built-in system's value in any spelling, nor a word the app reads otherwise, nor `constructor` or `prototype`; no part takes an id the sheet or an object keeps | `validators/systemPackage/schema.ts`, `check.ts` | `validators/systemPackage/__tests__/read.test.ts`, `validators/systemPackage/__tests__/guide.test.ts` |
| A refusal is at most 50 issues, each a path and a fixed sentence: nothing of the file reaches a reason but an id, and a key of the file's own is quoted, reduced to a few safe characters and cut. Two things of the file are shown, to the administrator who sent it and never logged: up to 40 characters around the first mistake of a text that is not JSON, found by a scanner that reads the text once with no recursion, and the titles and ids of the sections and parts an issue is in (its `place`), each only where a label may hold it; in both, any character a person cannot see is a question mark | `validators/systemPackage/issues.ts`, `reasons.ts`, `places.ts`, `utils/jsonSyntax.ts`, `utils/unseenText.ts` | `validators/systemPackage/__tests__/read.test.ts` (every reason held to printable text and a length, over random bytes, random JSON and the refused files), `validators/systemPackage/__tests__/places.test.ts`, `utils/__tests__/jsonSyntax.test.ts` |
| The reader never throws, whatever it is handed | `validators/systemPackage/read.ts` | `validators/systemPackage/__tests__/read.test.ts`, `validators/systemPackage/__tests__/readStored.test.ts` |
| Formulas are read by one closed grammar with limits on length, tokens and depth, name only parts of the sheet, and are never evaluated as code | `utils/formula.ts`, `validators/systemPackage/formulas.ts`, `utils/rules/packageSheet.ts` | `utils/__tests__/formula.test.ts`, `validators/systemPackage/__tests__/formulas.test.ts`, `utils/__tests__/packageSheet.test.ts` |
| Dice texts are the dice roller's own grammar and limits, with placeholders that name numbers of the sheet | `validators/systemPackage/check.ts`, `parts.ts`, `utils/dice-parser.ts` | `validators/systemPackage/__tests__/read.test.ts` |
| A package's creatures are a small sheet of their own: group and table sections only, no long text, resource or part for the GM only, at most 20 sections, 200 fields, 10 columns and 100 fixed rows a table, their formulas and dice naming only their own parts and the package's lookups, their formulas and options counted with the sheet's | `validators/systemPackage/schema.ts`, `check.ts`, `parts.ts`, `formulas.ts`, `utils/rules/packageCreatures.ts` | `validators/systemPackage/__tests__/read.test.ts` (with the refused files in `validators/systemPackage/__fixtures__/refused/cases.ts` and the largest creatures within the bound below), `utils/__tests__/packageCreatures.test.ts` |
| Starting sheets hold only what a sheet of the package stores, checked a key and a row at a time | `validators/systemPackage/presets.ts` | `validators/systemPackage/__tests__/presets.test.ts` |
| One canonical text and checksum for one package, whatever its key order, spacing or way of writing a number; a checksum is worked out from the package, never taken from a caller | `validators/systemPackage/canonical.ts` | `validators/systemPackage/__tests__/canonical.test.ts` |
| The sheet's schema, the schema of a creature's values and the registry entry look nothing up on a plain object by a key of the file's; the largest package and the largest creatures build within a bound | `game-systems/packageSchema.ts`, `game-systems/packageEntry.ts` | `game-systems/__tests__/packageSchema.test.ts`, `game-systems/__tests__/packageEntry.test.ts` |
| The largest legal file costs a bounded time and memory: read within 4 s and 128 MB, and previewed, imported and updated within 10 s and 200 MB a request (about 0.4 s and 1.2 s on a developer's machine) | the reader and `services/installedGameSystems.ts` | `validators/systemPackage/__tests__/read.test.ts` ("a file as large as a package can be"), `routes/__tests__/adminGameSystems.e2e.test.ts` |
| A stored row is read again by every stage that reads a parsed value before it is compared, and a row written by hand is listed with each value held to its type and length; a definition never leaves through the list | `validators/systemPackage/read.ts` (`readStoredPackage`), `services/installedGameSystems.ts` | `validators/systemPackage/__tests__/readStored.test.ts`, `routes/__tests__/adminGameSystems.e2e.test.ts` |
| An update or a restore moves each value a stored sheet holds that the new version has no place for into the sheet's `retired` record, in the same transaction for every sheet on the system, and brings back those it gives a place again; nothing else of a sheet changes, and one sheet that cannot be written leaves everything as it was. A value of a part only the GM read reaches nobody else, a part the new version opens to everyone included: each character's value of it moves to the record as the GM's. Every creature template, token template and token labelled with the system keeps the values the new version takes and has the rest written into its notes, in the same transaction and time, nothing dropped, and a stat block saved meanwhile is held to the package or brought by the change | `game-systems/retiredValues.ts`, `services/retiredSheetValues.ts`, `game-systems/creatureValues.ts`, `services/storedCreatureValues.ts`, `services/statBlockWalk.ts`, `services/statBlockInCampaign.ts`, `game-systems/packageChanges.ts`, `services/installedGameSystems.ts`, `utils/gmNotes.ts` | `game-systems/__tests__/retiredValues.test.ts`, `game-systems/__tests__/creatureValues.test.ts`, `routes/__tests__/packageUpdateRetired.e2e.test.ts`, `routes/__tests__/packageUpdateManySheets.e2e.test.ts`, `routes/__tests__/packageUpdateCreatures.e2e.test.ts`, `routes/__tests__/statBlockSaveGuard.e2e.test.ts`, `routes/__tests__/packageUpdateManyCreatures.e2e.test.ts`, `game-systems/__tests__/packageChanges.test.ts`, `routes/__tests__/adminGameSystems.e2e.test.ts` |
| A refused file leaves only the paths of its issues in the server log, and nothing in the activity log | `routes/adminGameSystems.ts` | `routes/__tests__/adminGameSystems.e2e.test.ts` |
| What the authors' guide says of the format is what the reader does | `docs/GAME_SYSTEM_PACKAGES.md` | `validators/systemPackage/__tests__/guide.test.ts` |

Two things the list leans on. `JSON.parse` in some Node versions (seen in 24, and in 26 up to 26.11 at least; 26.13 reads them right) can read a key written with an escape as an earlier object's key in the same place, when that earlier key holds a backslash. CozyVTT runs on any Node 26, and a production image built earlier holds an earlier one, so the reader below keeps every supported version safe. JSON text from outside is read by `parseJsonExactly` (`utils/jsonExact.ts`), which hands `JSON.parse` a text with no escaped key and puts each key back as it is written: a package, a request body (`middleware/bodyParsers.ts`, only one holding a backslash is read again), a campaign archive's data files and a Universal VTT file. The live table's messages are read by the socket library's own parser; a sender can come out there only with a key they could have written plainly, and the web client writes no escaped key. The walk for repeated keys reads the text itself. And a check that gets stricter can refuse a package already installed: a stored row the reader no longer accepts cannot be compared, so it is replaced only while no sheet is on it.

**The sheet's schema.** `game-systems/packageSchema.ts` builds the Zod schema a package character's sheet is checked by, as a built-in system has a hand-written one. A sheet is one flat object keyed by the ids of the package's parts, beside the keys every sheet carries (`SHEET_CHROME` in `validators/game-systems/sheetChrome.ts`: `themeColor` and `playerName`). Every key is optional and a key with no place is dropped, a computed field's among them. What each part stores is in [GAME_SYSTEMS.md](GAME_SYSTEMS.md#game-systems-from-a-package). Every limit is one the other sheets have (`sheetLimits.ts`), and a number is stored exactly when a formula would read it, since the schema and `packageSheet.ts` take a field's bounds from the same function. Option ids and row ids are held in `Set`s, never as the keys of an object that is indexed. `buildSheetSchema(definition)` keeps the last 32 schemas by the checksum of the package's canonical text, which it works out from the package itself and remembers for that object (`definitionChecksum` in `canonical.ts`), so no caller can name another package's checksum; `sheetSchemaOf(definition)` builds one without keeping it, and also gives the schema of each key and of one row, which is how the reader checks presets. The largest package 1 MB holds (1,000 fields, 95 tables of 50 columns) builds its schema in about 30 ms, and a full sheet of it, about 900 kB, is checked in 30 to 80 ms; the tests hold these to 500 ms and 1 s.

**The entry.** `game-systems/packageEntry.ts` builds a package's registry entry, the third kind of `SystemEntry` (`kind: 'package'`) beside a built-in system's and no system's: its rules read from the package (hit points and initiative held to whole numbers, as the built-in sheets hold theirs), the schema above, its presets as starting sheets, and the package's formulas read into a `PackageSheet` that lives only in the entry. A package with a `creatures` block also has its creatures in the entry (`creatures`): the creature as a package of its own and its formulas read, by `utils/rules/packageCreatures.ts` (the same file in both projects, which the page's entry reads too), and the schema of the values a stat block keeps for one, built by `packageSchema.ts` (`buildCreatureValuesSchema`) and kept by the package's checksum as the sheet's schema is. A package without the block has none, and its other answers and its checksum are what they were. [GAME_SYSTEMS.md](GAME_SYSTEMS.md#a-packages-registry-entry) lists where each answer comes from. `systemEntry` answers with it for the id of a package the registry holds.

#### Installed packages

`routes/adminGameSystems.ts` holds the administrator's nine routes and `services/installedGameSystems.ts` what each decides. The upload is one multipart file taken by multer's memory storage with the package's 1 MB as its `fileSize`, so a larger body stops being read at the limit and nothing is written to disk; a file over the limit is answered with the reader's own size issue. `readPackageFile` runs the reader and then builds the registry entry (`packageEntry`), so whatever is stored is a package the registry can hold. One file per administrator is read at a time (`oneAtATime`).

A row holds the definition the reader gave (`definition`), the checksum of its canonical text, and the name and version; an update moves the replaced definition to `previousDefinition`. The list never selects a definition: the authors, licence name and description are read from it inside the database (`definition->'authors'` and so on). A row may have been written by hand, so the query holds each to its JSON type and the format's limits (20 authors, 200 characters for an author and a licence name, 1,000 for a description) and nothing larger leaves the database; a value of another type is answered as none, and the row's own name, version and checksum are cut to their lengths.

**What an update changes.** `game-systems/packageChanges.ts` compares two packages part by part, by id, and reports the parts added, the parts removed and the parts whose stored shape differs, each with the label the sheet shows for it and the title of its group (the new version's, but for a part taken away, which has the installed one's), and each choice, column and row a change names as `{ id, label }`, so that the page words the preview by labels and shows no id or type name of the format, where "stored shape" is what `packageSchema.ts` makes of the part: another type, a number with narrower bounds or one that must now be whole, choices taken from a select, columns or fixed rows taken from a table, a table changing between fixed and free rows, a resource that stores its maximum or temporary points where it did not or no longer does, a list losing its ticks, a text becoming the name. A computed field stores nothing, so one taken away is listed with `stored: false`. `packageChanges.test.ts` holds each kind to the two schemas: a sheet the old package stores as it is, which the new one would drop from or refuse, must be reported. The report errs towards naming a change (a text made a long text is one). It also names, under `widened`, the parts of the same type that take more than they did (wider bounds, choices, stored columns or fixed rows added, ticks, a current value below zero, a text that is no longer the name), where a value the record keeps can come back; `packageChanges.test.ts` holds that to `retireForDefinition` by moving a value out under a narrower version and bringing it back, and checks that every value that comes back comes back to a part the report names. A creature's parts have no `widened`, since a value written into its notes never comes back. The report is what the administrator reads; what happens to each sheet is decided by `retireForDefinition` (`game-systems/retiredValues.ts`) from the two definitions and the sheet itself. `updateGameSystem`, and `restoreGameSystem` with the row's `previousDefinition`, go through `replaceDefinition`: under the row's lock it reads the installed definition, and `retireStoredSheets` (`services/retiredSheetValues.ts`) reads every character and character template on the system twenty at a time by id (each can be a 1 MB sheet with a record of as much), each under its own lock (`FOR UPDATE`), runs it through `retireForDefinition`, and writes each sheet that changes, which moves its `updatedAt` on so that a page that loaded it before is answered `409` when it saves. A value the new version has no place for moves to the sheet's `retired` record and one the record keeps that fits again comes back ([GAME_SYSTEMS.md](GAME_SYSTEMS.md#what-a-package-characters-sheet-stores)); the counts come back as `retiredValues`, which the preview works out by the same run without writing. A sheet whose record would pass 1 MB is counted, the first 20 named with a character's owner (`overLimitSheets`), and the transaction is undone (`RetiredFull`) and the update refused. One that cannot be written fails the whole transaction. The transaction is given 40 seconds after up to 5 seconds' wait for a connection (`REPLACING_TRANSACTION`), ending 15 seconds inside the 60 the bundled nginx waits for an answer under `/api/` (`BUNDLED_PROXY_ANSWER_MS`, held to `nginx/locations.conf` by `keepInStep.test.ts`), so the page is answered and never shows a proxy error while the change commits; the page leaves these requests to the proxy (`timeout: 0`). 5,000 characters take about 5.5 s, about 1.2 ms each, so some 30,000 fit. One ended for running past it is answered as such (`timedOut`), with nothing kept. A save of a package sheet is written under the row's lock and checks the row's checksum (`holdToLoadedPackage`), so nothing checked by the replaced definition is stored after the update. A part that stops being for the GM only refuses nothing: `retireForDefinition` moves each character's value of it whole to the record, marked `gmOnly`, though it fits, so the opened part starts empty and what a GM wrote there is sent to the GM alone (`sheetWithoutGmOnlyRetired`) and comes back only to a part that is the GM's again. A template keeps its value, since a template saves no GM-only part. A part that becomes the GM's alone keeps its values. The only refusal left is a record past its limit. A restore keeps the definition it replaces as the previous one, so a second restore goes forward again. The parts of a creature (`creatures`, read as a sheet of its own by `creatureSheetDefinition`) are compared the same way into the report's `creatures`. Where the update removes or changes one (`changesStoredCreatures`), or the installed definition cannot be read, `moveStoredCreatureValues` (`services/storedCreatureValues.ts`) walks every stat block labelled with the system after the sheets, in the same transaction and on the same deadline and pace, by the walk a removal takes too (`walkStatBlocks`, `services/statBlockWalk.ts`): creature templates whose row or stat block names it and token templates, 200 at a time by id, each batch read in the statement that locks it (`FOR UPDATE`), and tokens on any map (an archive keeps them in campaigns on other systems), read only from the maps a JSONB containment test finds holding one, in two steps so a map's advisory lock, which is held to the commit, is held through the writing alone: each map's tokens are read and brought with no lock, then each map is locked and written where a digest of its tokens (`md5`) shows nothing wrote them meanwhile, or read and brought again under the lock. What it holds at once is bounded by the maps' sizes (`mapSteps`, `MAP_LIMITS`), a map past a share of it brought by itself under its lock; maps are locked in id order, and one found later below a map held is tried without waiting, the change ending as busy rather than waiting in a ring with a two-map move (`MapNotTaken`). A write of the live table to the first map locked waits about 0.45 s behind an update of 5,000 tokens on 50 maps (0.8 s when the maps were brought under their locks). Writing, the walk then goes over the tables again for any row or map it has not seen, until a pass finds none, so a row or a token written by something that does not hold to the package while it ran is brought too. `creatureForVersion` (`game-systems/creatureValues.ts`, the split an archive import uses too) keeps the `values` the new version takes, checks them against the new version's values schema (a stat block it would not take as kept undoes the whole change), and writes the rest after the stat block's notes, under a line naming both versions and the day (`valuesMovedLine`), and into further traits numbered on from any an earlier change wrote (`statBlockWithText`), under the replaced version's labels, a row's cell after the text the row is known by, and any piece those labels cannot name by its stored key; the label and `hpMax` stay, and a stat block cut past its 64 KB is counted, as is each of the last tokens of a map that get nothing written into them, because the map's tokens would come to more than 1 MB past what they may hold together (`planMap`, `WRITTEN_PAST_TOKENS_LIMIT`). The walk counts the carriers (`creatures`, `tokenTemplates`, `creatureTokens`) and what moved (`creatureValues`); an update that leaves the creatures alone walks nothing and answers null counts. 5,000 tokens on 50 maps take about 1 s to update and 0.5 s to preview (`packageUpdateManyCreatures.e2e.test.ts`). A restore runs the same walk back, and takes nothing out of the notes. A write of a stat block labelled with its campaign's package holds to the package as a sheet's save does (`holdToPackage`, `services/statBlockInCampaign.ts`): in its transaction, before any map's lock (`withMapsLocked` runs it first), it takes the package row's share lock, which the change holding the row waits for and the other way about, so the two always take the row before a map and never wait on each other, and a save waiting for the row holds back none of the live table's writes to the map; and it is refused `409 GAME_SYSTEM_CHANGED` where the row is no longer the one the request was checked against. A save names the checksum of the definition its editor drew the stat block with (`systemChecksum`) and the fingerprint of the stat block as the editor took it (`drawnFrom`, `utils/rules/statBlockFingerprint.ts`, the same file in both projects), and is refused where the checksum is not the package's now. Whatever it names, it is refused where it would lose a value: one the package has no part for, or, over a stored stat block and unless it was drawn from that stat block as stored now, one it holds and the save leaves out, the lines an update wrote after its notes, or a "Values (part N)" trait (`refuseDrawnEarlier` as the request comes in, `refuseLosing` on the row as read once the package is held). That catches a page holding the new definition and still the table's copy from before the update, and lets a GM take out what an update wrote once they have copied it back. The editors then read the stat block again and list what the GM had changed (`components/campaign/npc-stat-blocks/statBlockReload.tsx`). A duplicate and a copy to another campaign read their source again holding the package, and a move between maps takes the share lock of each package its tokens' stat blocks name before the maps. A write takes the row with `NOWAIT` after its map's turn; where a change holds it, the transaction is undone and the write tried again from outside (`untilPackageFree`), so a write waiting for a package holds no connection and no map's turn. A write waits a few seconds at most for the row (`PACKAGE_ROW`), and its transaction is given room for three such waits in a row (`GUARDED_TRANSACTION_MS`, which `keepInStep.test.ts` holds to that); a wait that runs out, and a deadlock, which this order leaves no way to, are answered as the change being busy, by the helper the change answers it by (`lockWaitRanOut`, `utils/errors.ts`, and `GAME_SYSTEM_BUSY`). The pages answer a refusal of a stat block placed or copied from what they read before the update by reading the list or the map again (`readAgainAfterUpdate`). `gameSystem.changed` goes to each campaign on the package and to each other campaign whose creature, token template or map the walk wrote. The file already installed is recognised by its checksum, before the stored definition is looked at. Otherwise the installed definition is read again with `readStoredPackage` (`read.ts`), the reader's entry for a package that is already parsed: every stage but those about a file's bytes and text, since a package's text written out again can be longer than its file was (`1e8` becomes `100000000`), with the nesting and the count of values held on the value instead. One the reader no longer accepts cannot be compared, and the update goes ahead from nothing (`before: null`): each value the new version has no place for moves under its stored key, as the GM's unless the stored definition proves its part open ([GAME_SYSTEMS.md](GAME_SYSTEMS.md#how-installed-packages-are-loaded)).

**Locks.** An update, an enable or disable and a removal each take the row's lock at the start of their transaction (`lockSystem`), and count and write inside it. A row that starts to name the system takes a key-share lock on the same row for its foreign key, which waits for that lock, so no character can appear between the count and the write, and two updates cannot both keep the same previous definition. The other way about, an open transaction that has made such a row holds the lock off, and a campaign's import may hold one for minutes: `lockSystem` asks with `FOR UPDATE SKIP LOCKED`, which never waits and raises no error, every 100 ms for 3 seconds, and then the route answers 409 and says to try again. A transaction the database client ends for running past its 33 seconds (Prisma's `P2028`, raised at its next query or at commit, with everything rolled back) is answered the same way (`changeHoldingLock`); an update's, a restore's and a removal's have their own time and answer (above). Each of them starts with `SET LOCAL lock_timeout` (`REPLACING_LOCK`, 5 seconds): Prisma ends a transaction past its time only at its next statement, so a statement still waiting on a character's row lock or a map's advisory lock would otherwise carry the request past the proxy. A wait that runs out (SQLSTATE `55P03`) rolls back and answers `busy`, as a lock `lockSystem` could not take does. Each ends by asking that whoever sent it still is an administrator (`keptForAdmin`; last, so the row of their account is held for a moment only), and is rolled back and answered 403 where they are none. An update or a restore that full sheets refuse asks it before it is rolled back (`RetiredFull`), since its answer counts what is on the system. Every walk over a package's sheets and creatures, the previews' included (`readingAsOfNow`), calls `services/walkPace.ts` before each row: it gives the thread back with `setImmediate`, so players' requests are answered during a long walk, and stops the walk at its transaction's end (`WalkTimedOut`, answered as the timeout). A timed-out answer names the ten accounts holding the most on the package by stored size, to one who still is an administrator and signed in (`heaviestAccountsOn`: their role, their sign-in and one aggregate query, asked in a transaction of its own that ends the two queries at 2 seconds between them; a role that is gone is answered 403 and a sign-in that has ended 401, and where either cannot be read the answer names nobody and the server logs why); `keepInStep.test.ts` holds the slowest path (a file read and checked, the connection wait, the transaction's time and one lock wait) inside the proxy's 60 seconds with 2 to spare. An id that is not installed and a system CozyVTT ships are answered by a plain read before any of this (`installedPackage` in the router, ahead of the upload, and again in the service), so the row of a built-in system is never locked and nothing made on one waits for these routes. Of two imports of one id, the primary key lets one through and the other answers 409. A write that names a system whose row is gone is refused by the foreign key, which each route that writes a system a request names answers as 400 (`game-systems/unknownSystem.ts`). The one exception is the SRD creature import (`POST /api/campaigns/:campaignId/creatures/seed`): it writes a built-in system the caller did not choose, so a missing row there is the server's fault and stays a 500.

**Removing a package something is on.** `removeGameSystem` removes a package nothing is on as soon as it holds the lock. When anything is on it (a campaign, a character, a template, a creature template by its row or its stat block's label, a token template or a token labelled with it: `somethingOn`), it answers what is on it and changes nothing, unless the administrator sent the package's id as `confirmId`. Then `services/gameSystemRemoval.ts` converts everything in the same transaction, given the time an update is given (`REPLACING_TRANSACTION`: 40 seconds after up to 5 seconds' wait for a connection, inside the bundled nginx's 60 for `/api/`, which `keepInStep.test.ts` holds to `nginx/locations.conf`), and the row is deleted last. It walks characters and character templates in batches of 20 by id (a sheet can be 1 MB), creature templates and token templates in batches of 200, each batch read once `SELECT … FOR UPDATE` holds its rows, and the maps whose tokens hold a labelled stat block (the same containment test as above) under each map's advisory lock, the one every write to a map's tokens takes. A sheet becomes a Flexible sheet with the `converted` record (`sheetToFlexible` in `game-systems/packageConversion.ts`, [GAME_SYSTEMS.md](GAME_SYSTEMS.md#when-a-package-is-removed)); the GM-only parts of a character in a campaign become personal notes of the campaign's GM (the GM seated first, or the owner where no one holds the seat), written with `createMany` per character, and are never written to the sheet; a sheet that does not fit is tried again with its choices written as ids and one legend; what a Flexible sheet still cannot hold goes, whole, to another note of that GM, or for a character in no campaign or a template onto further Flexible characters or templates of the same owner (`furtherSheets`), each sheet's notes and further sheets written before the next sheet is converted, so no sheet holds a removal back; a labelled stat block loses its label and values, written into its notes and past them into further traits (`statBlockWithText`), cut only past the stat block's 50 traits or 64 KB, or on the last tokens of a map whose tokens would come to more than 1 MB past what they may hold together. A save of a sheet that read the row before the conversion waits for its lock and is then refused, since it writes only while the row is still on the system it checked against. Any failure or a timeout rolls the whole of it back, and the answer says nothing was changed. The same walk without writing counts for `GET …/removal` (`previewRemoval`, in one repeatable-read transaction), so the confirmation's counts are what the removal converts; 5,000 characters with GM-only parts in 20 campaigns, 200 templates, 500 creatures and 5,000 labelled tokens on 50 maps count in about half a second and convert in about five (`gameSystemRemovalTiming.e2e.test.ts`). After the commit the registry drops the package, and each converted campaign's live table is sent `campaign.settings.updated` with no system, then `gameSystem.changed` with the package's id and `change: removed` (`tellTables` in the router), on which a page reads again the game systems, the campaign, its roster, the map on screen and an open sheet (`CampaignContext`, `CampaignRoster`, `CharacterSheetViewerModal`). An update and a restore that change the package send the same event to every campaign on it, with `change: updated` or `restored` (`tellCampaignsOn`).

**Campaign archives.** `services/campaignExporter.ts` writes the stored definition of a package campaign's system into its archive as `system-package.json` (`ARCHIVE_PACKAGE_FILE`). An import reads that file through `readPackageFile`, within the package's 1 MB, and never installs it (`services/archiveSystemPackage.ts`): `campaignPackage` refuses, before anything is written, a campaign whose package is not installed and enabled here, and says in the report when the file was not read or is another version or copy. Characters never travel in an archive, so only stat blocks meet a version difference: `services/campaignImportContent.ts` cuts each text and list to its limit, then keeps the `values` the installed version takes and writes the rest into notes and traits under the labels of the archive's copy (`statBlockWithText`). The split is `splitCreatureValues` in `game-systems/creatureValues.ts`, a character sheet's split (`splitValue` in `retiredValues.ts`) part by part and cell by cell: a cell outside its column's bounds leaves alone and the rest of its table stays, and a part of another type in the archive's copy leaves whole. `creatureValuesText` writes what leaves under those labels and anything they cannot name by its stored key, so no value is dropped. The write is held to the checksum the campaign was checked by, so an update or disable during the import answers `409` `GAME_SYSTEM_CHANGED`. The tenth route, `POST /api/campaigns/import/game-system` in `routes/campaigns.ts` (administrators only, under the import prefix so a proxy lets an archive's size through), answers the archive's `system-package.json` as text (`packageFileOfArchive` in `services/campaignImporter.ts`), which the Game Systems tab then previews and installs through the routes above.

Each import, update, restore, enable, disable and removal writes a `SystemLog` entry with the administrator, the package's id, version and checksum; an update's and a restore's also count the characters and templates with values moved and brought back, and the creatures, token templates and tokens with values written into their notes and how many of those were cut, and a removal that converted what was on the package adds every count. A refused file is noted in the server log with the paths of its issues alone.

#### The registry at run time

`game-systems/registry.ts` holds the entry of each installed package beside the built-in systems', in a `Map` by id, with whether the package is enabled. `services/loadedGameSystems.ts` fills it: every package row before the server listens, the one row an administrator changed once that change has committed and before its route answers, and every row again after a restore, which first empties the registry so that nothing of the replaced database answers for the restored one. A stored definition is read by `readStoredPackage` before `packageEntry` builds from it. A row that cannot be read is logged and left out, and its characters and templates are closed until an administrator updates or removes it, both of which go ahead without the old definition ([GAME_SYSTEMS.md](GAME_SYSTEMS.md#how-installed-packages-are-loaded)). The registry swaps its `Map` whole, so a request sees a package as it was or as it is, and loads run one after another.

```mermaid
flowchart LR
    A[Administrator's route] -->|commits| DB[(InstalledGameSystem)]
    A -->|reloadAfterChange| L[loadedGameSystems.ts]
    S[server.ts start] -->|loadInstalledSystemsAtStart| L
    R[Restore] -->|forget, then load| L
    DB --> L
    L -->|readStoredPackage, packageEntry| REG[registry.ts]
    REG -->|systemEntry| V[Sheet validation, GM-only filter, starting sheets]
    REG -->|heldPackages| C[GET /api/game-systems and the definition route]
```

**What reads it.** The character and template routes check a package's sheet by its entry's schema, write the name to its name field and keep its GM-only parts to the GM, as they do for a built-in system; the live table's hit point and initiative handlers read the entry's rules ([GAME_SYSTEMS.md](GAME_SYSTEMS.md#what-the-server-does-for-a-package-character)). `validators/gameSystem.ts` decides which values a request may name, and `systemIsOffered` whether a new campaign, character or template may take a package: only an enabled one, except a character joining a campaign already on a disabled one.

**For the page.** `routes/gameSystems.ts` answers two routes from the registry alone, for any signed-in user: `GET /api/game-systems`, the built-in systems and the enabled packages with what a picker shows, and `GET /api/game-systems/:id/definition`, a package's definition with its checksum as the `ETag`, answered `304` to a reader that already holds it. A disabled package's definition goes only to those with a character or a campaign on it and to administrators (`services/gameSystemAccess.ts`); to anyone else it is answered as a package that is not installed.

#### The registry in the browser

The page holds installed packages in two layers. The list (`GET /api/game-systems`) gives what a badge, a picker and **About CozyVTT** need: a package's name, tint, description, licence and checksum. The definition (`GET /api/game-systems/:id/definition`) is fetched when something needs the sheet. Both are held in `frontend/src/game-systems/installedSystems.ts`, a store that `registry.ts` asks after the built-in entries and before the entry of no system, as the server's registry does; it imports only the entry type's file, the entry of no system and the shared rules files, so the registry still loads with the sign-in page. A package's entry (`kind: 'package'`) answers from the list until its definition is held, its formulas read into a `PackageSheet` by the same `utils/rules/packageSheet.ts` the server uses, and from the definition alone for a package the list leaves out (a disabled one, whose characters still open for those the server sends it to). Its short label is its name up to 12 characters, otherwise the first letters of its first three words; its tint is one of the theme's tokens (red, blue and green are the built-in systems' own, amber the warning token, purple the accent), or plain for none.

React Query fills the store (`hooks/queries/index.ts`): the list under `['gameSystems']`, fetched once signed in and again when the page regains focus (`contexts/InstalledSystemsBridge.tsx` keeps it mounted and empties the store on signing out), and each definition under `['gameSystemDefinition', id, checksum]`. A new checksum in the list is a new key and drops the definition held for the old one, so a package updated while the page is open is fetched again before its next sheet. No `If-None-Match` is sent by hand: the server answers `no-cache` with the checksum as the `ETag`, so the browser revalidates, and a `304` reaching axios would be thrown. A definition sent under a newer checksum than the list's (an administrator updated the package after the page fetched the list) has the list fetched again, and is held once the list names that checksum. `useInstalledSystem(id)` gives a sheet its entry, an `unsupported` one for a package id the page holds nothing for (never the entry of no system, which would draw it as Flexible), and whether the definition is loading, missing (a `404` alone, which the sheet shows as an unsupported system's) or failed (any other failure, or a definition the page cannot read).

```mermaid
flowchart LR
    L[GET /api/game-systems] -->|useGameSystemsQuery| S[installedSystems.ts]
    D[GET /api/game-systems/:id/definition] -->|useGameSystemDefinitionQuery| S
    S --> R[registry.ts systemEntry]
    R --> B[Badge, roster, gallery, guards in constants/game-systems.ts]
```

`components/character-sheets/package/PackageSheetView.tsx` draws a package's sheet from its entry, read-only: the sections in the definition's order, one display for each field type and each section type, a group in its `columns` from 640 px up and in one below. A value is shown as stored and a computed one as the entry's `PackageSheet` reads it (`over(data)`), so the page and the server cannot disagree; nothing from the package is set as markup or an attribute but text and `aria-label`. A roll fills its dice's `{id}` placeholders with `values.placeholder` and is offered only when every one has a number and the dice parser takes the result (`package/rolls.ts`); one whose dice take a number of dice or a die's size from the sheet, or count successes (`countsSuccesses` in the shared dice parser), has `rollMode` false and is rolled as written in any roll mode, from the sheet's button and, through `supportsAdvantage`, from the roll pickers. `withAdvantage` and `withDisadvantage` (`utils/characterRolls.ts`), through which every roll mode is applied, leave an expression that counts successes as it is, whatever asked them. The placeholders are found and filled by `diceFilled` in the shared `utils/rules/packageSheet.ts`, as the server's package reader and its initiative roll find and fill them: `dicePlaceholderUses` there says where each stands, as a number added, a number of dice (`{rating}d6`) or a die's size (`1d{die}`), judged by the characters on either side of it, and `diceFilled` writes a number of dice below zero as 0 and gives no roll where a die's size is below 1 or a placeholder stands in none of the three places. A button fills its roll with `rollFilled`, which fills the roll's `zeroPool` in place of its dice where every number of dice they take from the sheet comes to 0 or less; such a roll keeps `rollMode` false whichever text is rolled. The server sends a GM-only part to the campaign's GM alone, as stored. With `readerIsGm`, which the host sets from the campaign role, every GM-only part is drawn, one nothing is written in yet too; without it a GM-only section or field is drawn when its key is in the sheet the server sent, and a GM-only computed field when any GM-only key is. The windows over a character draw it (`game-systems/sheetWindows.tsx`), the Character Editor through `PackageCharacterSheet.tsx` (`game-systems/sheetPages.tsx`), and the Admin Panel's preview draws a package file's blank sheet with it.

`package/PackageSheetEditor.tsx` edits that sheet, with Save, Cancel and the token picture as every editor has, and reports unsaved changes and `onDone` as the others do. It works on the stored sheet itself (`package/sheetEdits.ts`): each box writes its own key, so every key the editor does not draw goes back as it was, for the server's schema to keep or drop, and a save leaves out the computed fields and every GM-only part the editor does not draw. It draws one as the view does (`partsShown`), where `readerIsGm` is set or the sheet it was handed holds the key: the server sends those keys to the campaign's GM alone, and a GM's save replaces the whole sheet, so one left out would be deleted. Each box is held to what `buildSheetSchema` takes for its part: a number to `packageNumberBounds`, a resource to its `packageResourceStores` parts, a select to one of its options, told apart by their places so no package id is written into the page. Free tables add, move and remove rows; lists use the Flexible `ListEditor`. `backend/src/validators/game-systems/__tests__/editorShapes.test.ts` reads what the editor's test saved, and drops no key of it. A stale save names a package's parts by their labels when the host passes `packagePathLabels(definition)` to `describePath` (`utils/reapplyEdits.ts`). The same hosts as the view's draw the editor. `package/RetiredValues.tsx` lists the sheet's `retired` record under the sections of both, with **Discard** where the host passes `onDiscardRetired`.

What answers for a package: its name and tint wherever a system is named, Use and Save as Template, which campaigns take its characters, and New Character, which in a campaign on a package offers that package's starting sheets, a disabled one's included. Its sheet is drawn by the view and the editor above once its definition is held; until then, and where the server answers 404 for the definition, it opens read-only (`UnsupportedSystemSheet`, with the reason). A creature's stat block is read as `statBlockReading` in `game-systems/statBlockSystem.ts` decides, and the Creature Library's list is limited to the campaign's package once the page holds it (`playedGameSystem`). Edit Token's **Temp HP** box on a creature is hidden where the campaign's hit points have no temporary points, a package's once its definition is held (`creatureTemporaryHpShown` in `utils/temporaryHp.ts`). A character file of a package character carries `systemPackage` (`id`, `version`, `checksum`): `utils/character-export.ts` takes them from the list, else from the held definition, else from `GET /api/game-systems/:id/definition`, and writes the id alone when that answers 404. On import, `ImportCharacterModal` fetches the list again (`fetchGameSystemsNow`) before `validateImportedCharacter` reads the file against it: a package not listed stops the import, another checksum adds a line to the preview, and a list that cannot be fetched stops it with a message saying so; the server checks the sheet against its installed package as for any write. The campaign page holds its campaign's definition (`useCampaignSystem`, which asks `useInstalledSystem`), so the table can answer for its package: a package character's hit points arrive from the server like any character's, and `hitPointRules(system)` in `game-systems/hitPointRules.ts` gives the page a package's hit point rules, read by `packageHitPoints` in the shared `utils/rules/packageSheet.ts` as the server's entry reads them, so **Temporary HP...** is offered on a package character whose hit points have temporary points. What the table calls hit points comes from `game-systems/hitPointWords.ts`: HP for a built-in system and for none, and a package's own word once its definition is held, for a character the label of the resource `table.hitPoints` names and for a creature the campaign's package's `creatures.hitPoints.label`, whatever its stat block, so the GM's page and a player's, which is sent no stat block, say the same word. The roster, the token's card and menu, the initiative order, Edit Token, the temporary hit points window, the Token Manager, token templates and Remove token ask it. The server settles a package character's initiative by `packageInitiative` in the shared `utils/rules/packageInitiative.ts`, and `characterInitiative(system, data)` in `game-systems/initiativeRules.ts` gives the roll picker the same answer for its label. The token editor lists a held package's conditions (the entry's `conditions`, through `conditionsOffered`), and the map draws each condition's badge by `conditionAbbreviation(condition, entry)` with the campaign's entry: the package's abbreviation once its definition is held, and the first two letters for a name it does not list. Both subscribe to the installed systems (`useInstalledSystems`), so they answer as no system until the definition arrives, and again while an update has dropped it. The server keeps a token's conditions as free text for every system.

## Key Design Decisions

### Why express-session instead of JWT?

JWTs are stateless, which makes revocation difficult — a compromised token stays valid until expiry. For a self-hosted platform where admins need to be able to force-logout users, session-based auth with a server-side store is simpler and more secure.

### Why Zustand + React Query alongside React Context?

Each tool owns what it's good at. React Query handles server resources — caching, deduping, and refetch-on-reconnect for campaigns, characters, and assets — so pages don't hand-roll `useEffect` + loading/error state. Zustand holds live, high-frequency socket state (token positions, combat/initiative) because it can be written from **outside** React, so a token move updates only its subscribers instead of re-rendering the whole campaign tree through a context provider. React Context is kept for genuinely app-wide wiring (auth, the socket connection) and slow-changing campaign metadata. The boundary rule — one layer per datum — keeps the three from fighting over the same state.

### Why store tokens in `Map.tokens` JSON instead of a separate table?

Token positions change at up to 60fps during movement. The frames of a drag (`token.move`) are relayed to the table without being stored, and only the drop (`token.move.end`) is written, as one read and one write of `Map.tokens` inside `withMapsLocked` (see Key Schema Notes). Normalizing into a separate table would require frequent individual row updates or complex batch upserts. Stored as JSON on the map row, the whole token list is replaced in a single write.

### Why no client-side campaignId on WebSocket events?

Early in development, the client passed `campaignId` in every WebSocket event payload. This was removed: the server now takes the campaign from the socket itself (`socket.campaignId`, set by `authenticate` once the membership is checked). This eliminates a class of campaign-spoofing attacks where a player could send events to a campaign they're not a member of.

### Why HTML Canvas instead of a SVG or DOM-based map renderer?

Canvas provides the best performance for the use case: pan, zoom, token rendering, and real-time movement at 60fps with potentially hundreds of tokens. SVG struggles at scale, and DOM-based approaches add layout overhead that compounds with zoom transforms. The map draws on three stacked canvases (terrain / tokens / overlay) coordinated by a single animation-frame loop, so dragging a token repaints only the token layer (and the overlay, for a viewer whose map is lit or has fog), and vision polygons are memoized so panning re-raycasts nothing. The token layer (`map/layers/drawTokens.ts`) draws every token with its rings in the map's order, and then their hit point bars and badges, so those stay readable where a later token beside one reaches over its rim; one whose middle is under a later token's picture, turned as that is drawn, is drawn whole before it, its bar and badges too. Each layer draws between a save and a restore that always runs, and fails alone: the loop logs a layer's error once and draws the other layers. Within the overlay, a player's fog is drawn in a `finally` after the lighting, walls, measurements and selections. When one of those throws, the overlay is reset first (`resetLayer`: `ctx.reset()`, or the canvas's width set again) and holds the fog alone for that frame, over the whole map, so a clip, a transform or saves the step left behind cannot cut the fog short. The fog covers what stands beneath it, so a token whose centre is on clear ground and that reaches into a hidden cell, by its turned picture too (`drawnBox`), is drawn once more on those cells, over the fog (`map/layers/drawTokensOverFog.ts`). It is drawn by `drawTokens` from the state the token layer is drawn from (`tokenDrawState`), so no token shows there that the token layer leaves out, and it is read where it is drawn that frame, so one carried or on its way through the fog stays covered. On a lit map it is masked by the coverage the darkness is cut from, and is as dark there as beside the fog.

Each canvas holds its CSS size times the screen's pixel ratio in pixels and keeps its CSS size, so a phone or a high-density display gets one canvas pixel per screen pixel (`map/layerCanvas.ts`). The ratio is the browser's `devicePixelRatio`, read again on every resize (the browser's zoom) and when a `(resolution: …dppx)` media query stops matching (a window moved to another screen); it is capped at 3 and lowered so no canvas holds more than 16,777,216 pixels, the largest Safari on iOS draws, but never below 1 on a screen of ratio 1 or more. Every layer clears with `clearLayer` and draws through one transform, `applyViewport`: the zoom and the pan, multiplied by the ratio. At ratio 1 that is the same matrix as the old translate then scale. The viewport, hit testing, `screenToGrid` and every tool stay in CSS pixels; only the pixel store and that transform know the ratio. The explored-memory pass, which works on screen-sized scratch canvases, builds its mask through the same transform, and the darkness's blur is given in canvas pixels, so it is multiplied by the ratio too.

The grid's arithmetic is in one module, `map/coords.ts`. A map's `width`, `height` and `gridSize` become a `MapGrid` there (`mapGrid`: the kind of grid, a cell's side in map pixels, columns and rows), and its functions answer from it: the position under a pointer (`positionAt`, which `screenToGrid` asks, and `exactPositionAt` for the very point on a map of squares too), where a carried token is put down (`carriedPosition`), one arrow step (`stepFrom`), a position kept on the map (`keptOnMap`), the rectangle a token covers (`tokenRectPx`), the fog cell it is judged by (`tokenFogCell`), the middle of a square (`cellCentrePx`), the point a position stands for (`positionPx`), a length in squares as pixels (`gridSquaresToPx`), and the part of the grid a point is snapped to (`snapPx`: a corner, the middle of its square or hex, or the nearer; `snapToSquaresPx` is the same on squares whatever the map's kind, for Mapmaker, and `gridLineWithin` and `squareCentreWithin` keep its rooms and stamps on the map). A token's position counts y from the bottom row; pixels, walls, lights, drawings and fog count from the top left, and the turn between the two is made there and nowhere else. Every layer is handed the grid on its `Viewport` (`map/layers/types.ts`: `viewportOf` makes one from a map, `viewportGrid` gives its `MapGrid`). The kinds of grid are declared once, as `GridType` in `utils/rules/mapGrid.ts`, a file the server holds a copy of: `'square'`, `'none'`, `'hex-rows'` and `'hex-columns'`. A stored kind or unit that is none of the lists there, as a later version may leave, is read as squares and as feet (`gridTypeOf`, `distanceUnitOf`). Four functions in `map/coords.ts` say what a kind means, and the map's other files ask them, never the kind itself: `takesFractions` (a position is kept to a thousandth of a cell by `roundPosition`, where on squares it is a whole one: no grid and hexes), `standsAnywhere` (a token goes exactly where it is put: no grid alone), `hasGridLines` (there are lines to draw and to snap to, and switches for them: squares and hexes) and `isHex`. With no grid a cell is still the map's unit: sizes, sight, lights, fog and an arrow's step are counted in it. `squareOf` gives the whole cell a position is in, `droppedPosition` centres a new token under the pointer, `besidePosition` places a copy beside its original, or in the nearest place clear of the layer's other tokens (`tokensOnLayer` in `map/viewCentre.ts`; the request carries `keepClear`, and `placeKeptClear` in the server's `utils/tokenPlacement.ts` asks again by the tokens there are then, so two tabs copying at once put no copy on the other), `measuredFrom` says where a player's ruler starts and `measuredAt` what an end of a ruler is brought to (on hexes the middle of the hex, on any other map the position as it is), `middleOf` and `fromEdges` say where a token is from the map's edges (`map/standing.ts` puts that in words, or on a map of hexes the row and the hex), `cellsUnder` lists the cells a token covers, and `footprintsOverlap` decides whether two tokens are in each other's way: the same square on a map of squares, more than a tenth of a cell both ways on one without (`boxesOverlap` in `utils/rules/clearPlaces.ts`, a file the server holds a copy of). `resizedPosition` places a token on hexes whose size changes; on any other map the server keeps its bottom left corner. Which token a pointer is on is `map/tokenHitTest.ts`'s to say, by the squares or hexes each covers. A Full Art picture that is turned covers what it is drawn over (`turnOffItsBox` in `map/tokenPicture.ts`, which the token layer asks what to draw, and `isOnTurned` in `utils/tokenRotation.ts`, by which that layer also decides whose bar and badges a picture hides). A token's centre is `tokenCentre` (`utils/tokenCentre.ts`), the file the server holds a copy of. `map/__tests__/gridArithmetic.test.ts` fails when any other file of the map multiplies or divides by a cell's size or turns a row over by hand; the few that may, for the fog's own raster and for a picture's own pixels, are listed in it with their reason.

A hex map is a map of free positions. `utils/rules/hexPlaces.ts` knows where its hexes are, a file the server holds a copy of; `map/hexGrid.ts` turns it into map pixels, and `map/coords.ts` asks that: a token put down goes to the middle of a hex, or to a corner for an even size (`standWithin`; the way no hex leaves it whole on the map, as for a token larger than the map, the map's edge holds it a little off its hex, which `centreOn` works out), an arrow goes from hex to hex (`standAfterSteps`), two tokens are in each other's way when they cover a hex between them (`shareHex`), and a distance is a count of hexes (`hexSteps`, which `utils/geometry.ts` asks). A token added with no drop is sent by `map/viewCentre.ts` to the nearest free place (`nearestFreeStand`), and the server keeps it there while it is free (`isFreePlace`), and otherwise, as after two adds at once, puts it on the nearest place that is (`nearestFreePlace`, asked by `placeWithNoDrop` in `utils/tokenPlacement.ts`, and for a copy by `placeKeptClear`). The page asks the same two functions. A place is free when no hex is under the token and another on its layer, and neither stands on the other (`standsOnOther` in `utils/tokenCentre.ts`), which one left between hexes may without sharing one. The server asks while the map is locked, so the search compares no token with a place: it marks what each token takes as a run on each line near it, and then asks about each place once. Everywhere else the server stores a position as it is sent, and works out sight, light and fog in cells as on a map with no grid. The offset of a picture is counted by how far the grid goes before it repeats (`GRID_REPEAT` in `utils/rules/mapGrid.ts`). `keepInStep.test.ts` asks `hexGrid.ts` and the server about the same crowded maps. `map/layers/drawHexGrid.ts` counts the hexes in view for as much of the map as fits in it at that zoom, wherever the map is moved to. The lines of more than 5,000 are stroked on a canvas a few repeats larger than that part of the map at the second frame of a zoom, so none is sized for each step of a wheel or a pinch, and copied from it by whole repeats while the map is moved; fewer are stroked each time. Where that canvas would hold more than `MAX_BACKING_PIXELS`, as on a large screen of two pixels to one, it holds half the height or less and is copied once for each piece, at the screen's own pixels, so the lines are as sharp. The canvas is let go of when there are no such lines to keep (they are hidden, left out, too few or too many for it) and when the map is left. The first frame of a new zoom strokes the lines without it and leaves it as it is, and the second sizes it again for them. None are drawn at a zoom where more than 30,000 hexes are in view, or where they are under 4 pixels across, which goes for squares and for the preview in the map forms too.

A distance on a map is worked out and written in one place too. `mapScale(map)` (`utils/rules/mapGrid.ts`) gives how far one cell is and in which unit: `distancePerCell` where it is set, `feetPerSquare` otherwise. Every save writes the two in step, `feetPerSquare` as `feetBesideDistance` gives it, so where it is another number a version that knows no decimal scale changed it later, and it is the scale (`scaleInStep`, in the same file). The server sends, exports and imports a map through `scaleInStep`, and `PUT /maps/:id` stores what it gives. `gridMeasure` (`utils/geometry.ts`) measures between two positions by it and the map's diagonal rule, for the ruler and for the readout of how far a held token has come, so the two agree (`map/__tests__/oneDistanceRule.test.ts`): the squares crossed and what they come to on a map of squares, the hexes and what they come to on a map of hexes, where the diagonal rule is not asked, and the straight line alone with no grid. The ruler goes from the middle of one hex to the middle of another. A carried token is measured from the place it stood on to the one it would stand on, so the two say the same of a token that stands on a hex, and may differ by one of a token two wide, which stands on a corner and whose ruler starts from one of its three hexes. `utils/distance.ts` writes a distance in its unit: to two decimal places at most where it is counted in squares or hexes, and a straight line to the nearest whole foot or to one decimal place in the other units (`straightDistance`). The spell area tool puts a shape on the grid by `map/aoeGeometry.ts`: on squares a cube is fitted to whole ones (`cubeRect`), on hexes it is centred on one at its true size, and a cone or a line leaves its square or its hex by that cell's own outline (`exitPoint`). Its presets, smallest and largest size, and what a size becomes on another map are worked out from the scale in `map/aoeSize.ts`; `MapScaleField` is the unit and scale of Create Map and Edit Map, whose usual scales for each unit, and what choosing another unit does, are in `mapScaleChoice.ts`; `DistanceBox` is the box a distance is typed in, there and for a spell area, which keeps what is typed until it is left and gives its owner a number inside the limits at every key. `map/__tests__/gridArithmetic.test.ts` fails when anything outside `mapGrid.ts` reads one of a map's scale fields, and when a campaign screen writes feet by hand; a creature's own speed and senses are listed there as allowed.

How a map's picture lies under its grid is three columns: `imageCellSize`, the size of one cell in the picture's own pixels, null for a picture stretched across the map, and `imageOffsetX` and `imageOffsetY`, where the first whole cell starts in it. `validators/maps.ts` checks them for every path that stores a map, the offsets against the cell size and the kind of grid. `PUT /maps/:id` moves what stands on the picture when an edit draws it elsewhere. `pictureMove` (`utils/picturePlacement.ts`) gives the factor and the shift for each side, from the row read under the map's lock; the walls in `wallMoved`, the lights in `lightMoved`, the tokens in `tokenWithPicture` and the drawings in `moveDrawings` all go by it, and `tokenOnMap` then says where the map takes each token. A wall that would reach more than 500 squares past the map (`aroundMap` in `validators/maps.ts`) is shortened along its own line, so its way across the map never changes. Between stretched and lined up it needs the picture's size in pixels, which no column holds: the route reads the stored file's header before the edit takes its turn for the map, so edits keep the order they came in, and again if the map has another picture once it has the lock. A request that changes the picture itself leaves everything on its cells (`cellsKept`).

Fog and explored areas are squares of the grid, and stay on them while the map keeps its width and height and the picture moves by less than one square. `movedASquare`, in the same file, says whether any corner of it moves by one or more, across or down, which takes the picture's size where the cell size changes. Otherwise the save clears the stored fog, which reads as fully covered (`loadFogState`), and deletes the explored areas, and the route tells the pages: the covered fog first, so no page draws the picture where it now is under the squares it had, and the emptied memory last (`deleteExplored` and `deleteExploredNow` in `websocket/handlers/exploration.ts`, which the GM's **Reset explored areas** goes through too), since a page reports what it sees of the map as it was until the new one arrives. A report says which map it was drawn from (`drawnMapOf` in the page's `map/picturePlacement.ts`), and one of a map that has changed since is dropped, so a page that slept through the edit adds nothing either. A `fog:operation` says the same and goes through the same check (`isOfMapAsItIs` in `validators/walls.ts`), and so does the REST fog operation, which answers 409. The socket does not apply one either, and sends the page it came from the fog and the map as they are (`sendMapToGm` in `websocket/mapNews.ts`), read under the same lock: that page had drawn the operation already and may have missed the edit. Hiding the whole map is applied whatever map it was drawn from (`fogOperationFits`).

The page draws the picture by the same rule, in `map/picturePlacement.ts`: `placementOf` reads the three stored fields, and gives a stretched picture for any that make no sense; `pictureArea` gives the rectangle of the map the picture covers; `movedASquare` gives the server's answer again, for Edit Map to say what a save does to the fog; and `drawPictureOver` draws the picture there and cuts it at the map's edge. Fog and darkness cover the map and nothing past it, so everything that draws a map's picture draws it through that function: the map, the spirit layer (over the rectangle the map's own picture covers, whatever its own size) and Mapmaker's copy, which is the size of the map and is saved as a stretched picture. A picture still on screen while a new one loads keeps the placement it had. `backend/src/__tests__/keepInStep.test.ts` compiles that file and asks it and `utils/picturePlacement.ts` about the same maps.

Create Map and Edit Map work a placement out in `components/campaign/`. `useMapPicture` loads the chosen picture once for the whole form, `useGridDetection` looks for a printed grid in it (`utils/detectMapGrid.ts`: the size of its squares, how certain that is, and its best guess at the first lines where it has one) and remembers, by the picture's address, which suggestions are settled, and `useLineUp` holds the size of a square, or a hex, and the two offsets, which belong to the picture they were entered for, and gives the squares the map then needs (`utils/mapSize.ts`). An offset is brought back to the first line by how far the kind of grid chosen goes before it repeats (`GRID_REPEAT`), and what was entered for one kind is kept while another is looked at. A grid is looked for on a map of squares alone: hexes are measured by hand. `MapLineUpField` and `MapPreviewPanel` show them, in the words of `mapFormWords.ts`. Edit Map's form holds only what the GM changed in it, less what was since saved elsewhere with the same value, and shows and compares everything else with the map as the campaign's list has it now, which follows the GM's other tabs. While the GM has changed nothing of how the picture lies, `useLineUp` starts again from each new placement; otherwise theirs is kept, any open question is closed and the form says the map was changed (`CHANGED_ELSEWHERE`). A save sends the map's width, height and the three columns together or not at all, since one of them alone would be stored beside what another tab saved a moment before. It asks before it saves the same picture lying otherwise, since the server then moves what stands on it, and before it saves another width or height, since the server then resets the fog and the explored areas; it asks that on every map, as it is not told what was revealed or explored.

Input reaches the map through its tools (`MapTool`, `map/tools/types.ts`), listed in `pointerTools` in `MapCanvas.tsx`. MapCanvas owns the pointer and keyboard listeners and offers each event to the tools in a fixed order until one takes it: Mapmaker while it is on (`map/paint/usePaintSurface.ts`), the armed Ping (the toolbar's **Ping** button, which takes the next click or tap), Draw, walls, lights, doors, the fog boxes, the ruler and AoE template (each a hook in `map/tools/`), and last tokens and panning, which with the Ping tool are written in `MapCanvas.tsx`. That order is what decides a click when two tools are up, since the ruler or the AoE template can stay up beside a GM tool. Escape asks them in its own order, the most transient thing first. An Escape that a picker, a menu or a dialog has already used never reaches them: the roll pickers and the character menu call `preventDefault` on the Escape they close on, a focus trap stops it, and the map's listener returns on `defaultPrevented`.

The keyboard listener is one `keydown` on the window. Tab (the ping), Escape and the GM's wall and undo keys keep the guard they always had, `isTypingInto` alone, so they still work after a tool button is clicked. The token keys (`map/keyboard.ts`) are the map's only while its focus stop, or the token menu, has the keyboard, and then not on a control that takes keys of its own or while a dialog's focus trap is open (`isAnyTrapOpen`); `preventDefault` is called only for a key the map used, so an arrow pressed after a click on the chat log scrolls the log. **D** opens a door's menu through the same guard: `offeredDoorsInOrder` (`map/doorAccess.ts`) lists the doors a right-click would offer this viewer, nearest the selected token first, and each press goes on to the next until the token moves, from the door menu it opened as well, which is an action sheet on the compact layout. They act on the selection only while the screen draws it (`drawnTokens`, which the ring and the announcement also read). The map's focus stop is the canvases' wrapper (`role="application"`, named "Map"), which a press on the map focuses without scrolling; the panels over the map are outside it. Escape lets go of one thing a press: a menu open on the map, then the armed Ping, then a held token, then the tools in their order, then the selected token. An arrow moves the selected token through the same `putDown` a click uses, the occupied-square check included, and sends `token.move.start` first for a token that is not held, so a drop the server refuses is put back on the mover's screen; the GM's arrows reach the wall selection first. A quick run of arrow presses works from the last square sent while the server's echoes are on their way, and the page's own echo of an earlier square is not drawn (`settleArrowEcho` in `map/selection.ts`); a put-back, someone else's move of the token, a refusal, a map switch or a rejoin ends the wait. A held arrow moves at most once per 120 ms; a held `[`, `]`, `,` or `.` acts once. `MAP_SHORTCUTS` in the same module lists every key the map takes, for the window `?` opens, which the campaign page holds; the player and GM guides' Keyboard Shortcuts tables are held to its keys and who each is for by `documentedFacts.test.ts`, which counts every row, and so is the map's screen-reader hint, `MAP_KEYS_HINT`, which names the token keys in words. `MapCanvasKeysBothLayouts.test.tsx` presses each of them on both layouts and fails for one it does not know. A new tool is one more entry in that list.

Every pointer reaches a tool as one shape, `MapPointer` (`map/mapPointer.ts`), whose fields are `MouseEvent`'s, with `PointerAt.via` saying whether a mouse, a tap or a drag brought it. A mouse and a pen reach the tools as they happen. The mouse is never captured, so a press that leaves the canvas stops a pan at the edge and a window `pointerup` listener finishes it; a second button pressed or released mid-drag arrives as a `pointermove` and is routed as the press or release it is; and MapCanvas counts clicks itself, since a pointer event's `detail` is 0. A finger is captured and goes through the gesture recogniser above the tools (`map/gestures.ts`, pure and tested with fake timers), which turns touch into taps, long-presses, drags and pinches. A tap is delivered as a down and an up, a drag as a down at the point the finger landed, its moves and an up, and a second finger as `cancel()` to every tool before the pinch zooms through `useMapControls.pinchBy`. Until a press is a tap or a drag, every tool is told where it landed with `press(at)`, read off the recogniser's `pressing()` after each sample, and `press(null)` once it is anything else or over; Mapmaker's stamp shows there, where a tap would paint it. While a pen is down, fingers are ignored. A held token that `token:disappeared` takes out of this player's sight, or that a `map.changed` for the map it was picked up on no longer carries (the GM removed it, hid it or moved it away), is let go with nothing sent; a token list replaced for another map is left to the map switch, which puts the token back on the map it came from. In the token tool, a finger's drag that starts on a token the viewer may move carries it from its down and puts it down at the lift through the same `putDown` a click uses; the carry is kept in a ref, since a drag's down and first move arrive in one event, and `cancel()` (a second finger, `pointercancel`, the window's `blur`) puts it back. With a token held by a tap, a drag from that token's own square carries it and any other drag pans, leaving it held. A held token is drawn where `heldDrawnAt` (`map/tokenHold.ts`) says: under the pointer carrying it, a mouse, a hovering pen or a dragging finger, and otherwise on its own square as the store has it, so a token held by a tap stays on screen after the finger lifts. While a finger or a pen holds one still, `HeldTokenBar` names it, in Player Preview only as the preview draws it, with **Put back**, the Esc path; a mouse's hold goes back as the pointer leaves the map, so it has none. The details card (`TokenDetailsCard`) shows the hovered token, and, when the last press on the map was a finger's or a pen's and no hover card shows, the selection as `selectedShown()` finds it, so a token the screen does not draw (under fog, hidden on the spirit plane, left out of a preview) shows none; it lets presses through to the map except on its close button, which hides it until another token is selected or a token is tapped again. A long-press reaches no tool: `openMenuAt`, which a right-click calls too, opens the token menu or the door menu at the point, so a finger is offered exactly what a mouse is, and where neither opens the map is pinged there, within the map's bounds. A double tap pings too. A finger's tap, or a pen's press that lifts without moving the map, is counted as it lifts, after the tools have had it, by a second click counter at `DOUBLE_TAP_PX` (20 pixels, `map/mapPointer.ts`) and the counter's 500 ms; the second one pings at its landing point through `pingAt`, as a long-press does. A tap counts only when, as it landed, no tool was up (`noToolUp`: the armed Ping, Draw, a GM tool, the ruler, the area template), no menu was on the screen (read on the window in the capture phase as each press begins, before anything on the page hears it) and no token was held, and the token tool took it and found no token there (`pressedGround`); asking only which tool took the press is not enough, since the ruler of a player with no token and a fog tool before the fog arrives pass a tap on to the token tool. Any other tap, a drag's or a pinch's start, a long-press, a mouse press, `pointercancel` of a pen or of a finger while no pen is down (a palm the browser cancels beside a pen leaves the pen's taps alone), `dropGestures` and a map switch start the count again; a mouse's double-click never pings. The two menus are data: `map/tokenMenuItems.ts` and `map/doorMenuItems.ts` build their items (`MenuItem`, `components/ui/menu.ts`) from the token or the door and what the viewer may do, and `MapMenuRows` draws them in the popover. These two popovers, the character menu, the roll pickers and a sheet's roll menu are drawn on the body through `FloatingLayer` (`components/ui/FloatingLayer.tsx`): the page's panel group takes a press in a divider's strip whenever the pressed element is inside the group, and an element outside it that is drawn in front keeps its press. A right-click, a long-press or Enter opens the token menu only when its list holds something, so none of them can offer a menu the others do not. The roster's and the initiative tracker's character menu (`CharacterContextMenu`) draws the same items, with an icon each, and a combatant's row has a menu only when its list holds something. Its opening closes the map's token or door menu (`components/ui/openMenus.ts`): those close on a click in the window, and the right-click or long-press that opens it sends none. The same module knows whether a menu is on the screen: the map's two menus, the character menu and both roll pickers call `menuShown` while they are drawn, and the map asks `anyMenuShown` as each press lands, so the tap that closes a menu, on its `pointerdown` or on the `mousedown` or `click` that follow, is not the first of a double tap. A map switch closes them too, and the **Roll...** pickers the token menu opens, since each holds the token or door it was opened on. Android sends its own `contextmenu` for a long press, often before the recogniser's 500 ms: one arriving while the recogniser is timing a finger's press, whatever its `pointerType` says, calls `gestures.hold(id)`, which holds the press as the timer would, and whichever of the two comes second does nothing (`gestures.isHeld(id)`); with any other touch on the glass, such as a palm the recogniser ignores beside a stylus, a right-click stays a right-click. A `contextmenu` while a stylus's tip is down opens nothing, since some browsers turn a stylus held still into a right-click; its barrel button's right-click opens the menu. The click and the mousedown iOS may send as a long-pressing finger lifts are swallowed once (`map/clickSwallow.ts`), unless a new press comes first, a second has passed since the lift or the window loses focus, and a click from the keyboard (a click count of 0) never is. Under a wall, fog or light tool there is no long-press at all (the recogniser's `longPressAt`), so a press held still stays the tool's, and a pen makes none. A finger gives the map the keys when its gesture reaches it, a tap, a drag's start or a long-press, never on the raw down, so a pinch while typing in the chat keeps the on-screen keyboard. The ruler ends at the hovered square for a mouse; a finger or a pen, which has no hover, pins its end (`rulerEnd` in `map/tools/useMeasureTools.ts`): the GM's taps cycle start, end and a new start, a drag measures from where it lands to its lift, and a player's tap or drag sets the end, except on a token they may move, which the token tool still takes. While a token is held, every press goes past the ruler to the token tool, which puts it down. With neither an end nor a hover, a start a finger or a pen tapped is drawn alone (`rulerStartByTouch`), so the first tap shows.

The side panels' rows that open a menu, the **Campaign Roster**'s characters and the initiative tracker's combatants, long-press through `hooks/useLongPress.ts`, which is built on the same recogniser and the same swallow, so a finger is offered there exactly what a right-click opens. A row's `contextmenu` handler asks the hook first: while a finger is down on the row it is the browser's own long-press, which the hook cancels and turns into one open per press, as the map does; otherwise it is a mouse's right button or the keyboard's menu key and the row opens its menu itself. On a coarse primary pointer (`useCoarsePointer`, the query Tailwind's `pointer-coarse:` variant asks) the GM drags a row by its grip (`data-drag-grip`) only, which takes no long-press, and the rest of the row and its picture are not `draggable`, so an iPad's own drag lift cannot meet the long-press; with a mouse the whole row drags, and a drag begun on the grip still shows the whole row (`utils/rowDrag.ts`). The rows select no text and open no callout; the tracker's value input stays selectable.

A character sheet that rolls, the 5E and Fantasy d20 views, takes the same long-press once, at its root (`components/character-sheets/useSheetRolls.tsx`). It gives the hook `within: '[data-roll]'`, so only a press that lands in a row carrying `rollTarget`'s attributes, a d20 test's Normal roll and its purpose, is timed, and the hook hands back that row; a press anywhere else opens nothing and swallows nothing. The root's `contextmenu` handler opens the same menu (`SheetRollPopup`) for a right-click on such a row and leaves every other right-click and long-press to the browser. Its `keydown` handler opens it for **Shift+F10** or the menu key on the focused control of such a row, under that control, and the `contextmenu` the browser may send after the key finds the menu already open for that row and opens nothing more. Each row is in the tab order (`rollControl`, which clicks the element on **Enter** or **Space**, so the keyboard reaches the same click handler as the pointer), and the menu's focus trap gives the focus back to it as the menu closes. The menu applies its choice with `applyRollMode` (`utils/rollModes.ts`), and a click applies the sheet's **Roll mode**, which `CharacterSheetViewerModal` holds for as long as the sheet is open and never stores. Either way the server is sent an ordinary dice expression, `2d20kh1+5`, that anyone may type in the **Dice** panel.
