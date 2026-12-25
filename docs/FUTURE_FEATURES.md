# Future Features & Backlog

A running list of features, polish, and ideas that have been discussed or scoped but are not yet built. Use this to capture work that's not ready for the current release without losing the idea. Nothing here is promised for a release or a date: work is taken up as time allows, in the order that makes sense.

**How to use this doc:**
- New ideas go under **Backlog** with a short description and any relevant context.
- When work begins, move the entry to **In Progress** with a date and short note.
- When shipped, delete the entry. `CHANGELOG.md` is the record of what shipped;
  keeping a second list here only gives the two something to disagree about.
- When dropped, move it to **Won't Do** with a one-liner explaining why.
- Keep entries terse, and link to a longer plan or PR if more detail is needed.

---

## In Progress

_Nothing in progress._

---

## Known issues

Bugs confirmed in a released version and not fixed yet. Most are marked in the code with a `TODO(<area>)` comment at the spot. "Suspected" means read from the code and not yet reproduced. Delete an entry when its fix ships, as with the rest of this file.

### Character sheets

- **The Horror d100 Skills tab is long to edit on a phone.** Each skill takes two lines there (its name, then its base, value, notes and remove buttons), so a character with a few specialties scrolls through about eight screens, under a header and tab strip that fill the first. It needs a denser phone layout: one line a skill, or categories that fold (`horror-d100/components/SkillsList.tsx`).

- **The focus ring is faint in the Shadow Realm theme.** The ring that shows which control has the keyboard's focus is drawn in the theme's brand colour, which against a character sheet's rows in that theme has a contrast of 2.3 to 2.6:1, under the 3:1 a focus mark needs. Every other theme measured 3.85:1 or better. The theme's brand colour needs lightening, checked on each of its surfaces (`themes.ts`).

- **A player's export of a character whose game system could not be loaded holds no values.** Such a character's window says its data is kept and can be exported, but everyone except the GM is sent an empty sheet for it, so the file a player's **Export** writes has none of the character's values. The GM's export holds them, and the stored character is whole. The notice should send the player to the GM, or the player should not be offered **Export** (`constants/game-systems.ts`).

### Creatures

- **A Horror d100 creature has no SIZ or EDU.** It keeps its characteristics in the stat block's six score slots, POW in Wisdom's and CHA in Charisma's, and its percentile skills sit in the same list as 5E's skill bonuses. The work is the backlog entry **Horror d100 creature stat blocks**, under [Polish / tech debt](#polish--tech-debt).

### Game systems

- **A package the server could not load is listed as Enabled.** In the Admin Panel's **Game Systems** tab such a package looks like a working one, and only the server log says it was left out. It happens when a server is taken back to a version older than the one a package was written for. The row should say the package could not be loaded (`admin/game-systems/GameSystemRow.tsx`).

### The table

- **The roll pickers' Custom Roll boxes have no labels.** The expression box and the label box show only placeholders, so a screen reader names neither once something is typed. Each needs a label of its own (`CustomRollFooter.tsx`).

- **A dropped 1 or 20 on a d20 keeps its fumble or critical colour.** With advantage or disadvantage, the die that was dropped is struck through and still drawn red for a 1 or green for a 20, in the dice log and in the secret roll window. A dropped die should take neither colour (`DiceResult.tsx`).

- **A sheet's handle on a phone takes a press about 40 pixels tall.** Suspected. The handle is 20 pixels tall and its press area reaches 12 pixels above and below it, but the sheet clips the part above its own edge. It should take 44 (`compact/BottomSheet.tsx`).

- **The message after a roll can cover a sheet's roll buttons.** On a computer, with the Dice tab not showing, the messages that follow rolls stack at the top right of the page, over a character sheet's window, and cover its right-hand roll buttons and its Roll mode until they go. A message should sit clear of an open window's controls (`common/ToastContainer.tsx`).

- **The dice log holds about one roll on a phone while More options is open.** With the Dice sheet at its default height and **More** open in the roller, the Character and Purpose boxes leave the log 46 to 78 pixels, less than a roll with a long description. Closing **More**, or dragging the sheet to its full height, brings the log back. The newest roll should stay whole above the controls (`DiceRoller.tsx`).

- **A tie in the initiative order has no mark.** Two combatants on the same value are listed with the later roller above, and nothing says they tied. A mark beside the value would let the GM settle it (`InitiativeTracker.tsx`).

- **A roll from a sheet or a roll picker reaches the table while it is paused.** Suspected. The Dice tab keeps a paused player's roll on their own screen, but a roll from a sheet's button, the **Roll...** menu or a token's menu is stored and sent to everyone. A paused table should treat every roll the same way (`useTableRoll.ts`, and the server's `dice.roll` handler).

- **A token bound to another campaign's character offers rolls and edits the server refuses.** Suspected. The character's window decides who may roll from it and edit it by the membership of the campaign being viewed, while the server checks the character's own campaign. It should decide by the character's own campaign (`CharacterSheetViewerModal.tsx`).

### Maps

- **Every wall, window and door on the map reaches every player, fog of war or not,** so a player who reads what their browser was sent can learn the layout of rooms their screen still covers. Their browser needs the walls to work out what their characters can see, so changing it is a design question: which walls a player is sent under fog, and what their line of sight does at the edge of what they were sent (`filterMapData` in `utils/spirit-layer.ts`). The GM guide's fog section already says the walls are sent. Since 1.5.4 a player cannot open or close a door wholly under fog.
- **A polygon being clicked out in Mapmaker, or a curve not yet bent, is lost on a reload or on leaving the map.** Nothing asks first, and the draft does not keep them. They should count as paint not saved, as a selection you moved does (`paint/usePaintSurface.ts`).
- **A screen can show the walls from before a door was opened, or a wall added, at the moment Mapmaker's Save adds room walls.** The Save sends the map's whole list of walls to every page once it is stored, so a door opened or closed, or a wall added from another device, in between can reach a page first and then be undone there by the older list until the page is reloaded. The stored walls are right. It needs the list sent while the walls are still held for the Save, or a version a page can compare to refuse an older list (`routes/maps.ts`, the walls batch route).

---

## Backlog

### User-facing

- **Animated maps and tokens.** A token can be a GIF, and a WebP map or token is accepted whether or not it is animated, but on the map both stay on their first frame: in tests in Chrome 153 and Firefox 156 a canvas drew only the first frame of an animated GIF, WebP or PNG, however often it repainted, so playing one needs the browser's frame decoder (`ImageDecoder`, in Chrome and in Firefox from about 133, not in Safari) drawing each frame into the map layer, with a still picture where it is missing. An animated picture carries no script, so the guards that matter stay as they are: the content check, the image library limited to its PNG, JPEG, WebP and GIF readers (`utils/sharpInput.ts`), and the page's security policy. Since 1.5.4 an upload or import of a map, token or avatar is refused over 16,384 pixels on a side, and an animation over 1,000 frames or over 200 million pixels across its frames for a map (50 million for a token or avatar), read from the picture's header before anything is unpacked (`utils/pictureLimits.ts`). Needs: a map-layer playback hook (current frame and one ahead, frame durations, loop count, closing every frame), paused under reduced motion, in a hidden tab and by a per-viewer Pause button; a decision on tokens, whose layer would repaint at the frame rate; and, before accepting animated PNG (refused today as `image/apng`), a frame count read from its `acTL` chunk, since the image library does not report an APNG's frames and it would pass the limits unchecked. Large animated maps cost every player a lot (a 4,096-pixel frame took over 150 ms to decode in a test), so the guides would advise modest sizes. The map's layers are now drawn at the screen's pixel ratio, the rework this was waiting for. Today, animated token pictures also play forever in the Token Roster, the Token Manager and the token hover card, whatever the reduced-motion setting.
- **Sound effects.** Dice-roll and notification audio. Needs: a small library of royalty-free sounds bundled in `frontend/public/sounds/`, a `useSound()` hook, and an opt-in toggle on the profile page. The toggle was removed on 2026-04-27 because no audio existed; restore it together with this feature.
- **Browser notifications.** Desktop alerts when it's a player's turn (initiative tracker), or when chat activity happens while the tab is backgrounded. Needs: `Notification.requestPermission()` flow, a per-user opt-in toggle, server-side hooks for turn change + chat broadcast events. Removed alongside sound effects on 2026-04-27.
- **Per-user default dice color.** Surface a color in the dice picker so a player's rolls visually stand apart in the dice panel. Needs: pass the color into the dice log (`DiceRoller.tsx` and `DiceResult.tsx`) and the socket roll payload metadata, then re-add the color picker on the profile page. Removed on 2026-04-27 pending the renderer wiring.
- **Chat and dice in one view, as a per-user choice.** Chat and the dice log are separate tabs, each with its own history, and that stays the default. Some players, on a phone especially but on a computer too, would rather see both at once: the two side by side or stacked in one split panel, or one merged timeline. Needs: a per-user setting (on the profile page, or a toggle in the panel), a split or merged view in `SessionPanels` that works on the desktop and in the phone layout's sheet, and a decision on how the chat's unread count and secret rolls show when the two share a view. Both histories stay stored and loaded as they are.
- **Bulk character export as a ZIP.** The app exports one character at a time, with **Export as JSON** on the Characters page. A bulk export needs a way to pick several characters, a fetch of each one's sheet (the Characters page loads only summaries), and a ZIP library such as JSZip, which is a new dependency.
- **Merge the hardcoded starter templates into the character template library.** `backend/src/utils/character-templates/` holds two presets per system, a blank sheet and one example character, as source constants served by `GET /api/characters/templates/:gameSystem/:templateName`, and the New Character dialog lists them a second time (`NewCharacterModal.tsx`), while user-published templates live in the database. Two systems for one idea. Folding the presets in as seeded, admin-owned rows would leave one browsable list and one endpoint. `getBlankTemplate` in that directory is called only through `getBlankCharacterTemplate` in `validators/game-systems/index.ts`, which only tests call.
- **NPC chatbot / asset generation (AI).** No code yet. The `@anthropic-ai/sdk` dependency was removed before v1.0.0 launch (it was installed but unused, and shipping it left an open `npm audit` finding). When this feature work begins, re-add the current major of the SDK and introduce `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` env vars at the same time so they enter the codebase together and never sit around as dead config.
- **Show PDFs inside CozyVTT in every browser.** The document reader shows a PDF in the browser's own viewer, in a frame sandboxed without `allow-same-origin`, which keeps the session cookie away from anything the viewer runs. Only Firefox on a computer shows a PDF there. Chrome and Edge block their viewer in such a frame, Safari leaves it blank, and phones do not show a PDF inside a page at all, so since 1.5.4 the reader offers those browsers **Open this PDF in a new tab** in place of the frame (`pdfShowsInFrame` in `DocumentReader.tsx`). Needs: a viewer that renders pages itself inside the sandbox, such as PDF.js (a new dependency), measured against the Content-Security-Policy and checked in each browser, before the frame is relaxed in any way.
- **EPUB and other document formats in the library.** #39 asked for "PDF and standard e-reader formats"; the library shipped with PDF, plain text and Markdown, which a browser can show on its own. EPUB cannot: it is a zip of XHTML that needs a reader library (`epub.js` or similar), and every one of them renders the book's own HTML inside an iframe through `blob:` URLs, which means loosening the Content-Security-Policy the whole instance runs under, and trusting a third party to sanitise a file an anonymous user uploaded. That is the one genuinely risky part of the original request, and it is separable, so it waits. **Revisit if** people ask for it with real books in hand; the answer will hinge on finding a reader that renders into a sandboxed frame without `allow-same-origin`, and on measuring what the CSP change exposes.
- **Admin upload UI for instance branding (logo / favicon / mascot).** The backend already accepts `customLogoUrl` / `customFaviconUrl` / `customMascotUrl` on `SystemSettings`, as paths this instance serves, and `ThemeContext` reads them and dynamically swaps the favicon when set. What's missing is a file-upload form on the Admin → Appearance tab so an instance operator can swap branding at runtime without redeploy. Until then, operators replace the defaults at `frontend/public/default-logo.png` and `frontend/public/default-mascot.png` and rebuild.
- **A per-user storage quota, as an admin setting.** Nothing limits how much one account uploads in total; the upload rate limit slows a script, and the Admin Panel's System Overview warns once the disk holding the uploads is over 80% full. A quota would sum each user's `Asset.fileSize` before accepting an upload, with a limit set in **Admin → Settings**, off by default so no upgrade starts refusing uploads. It needs a column in `SystemSettings` (a migration), the check in the upload, typed-document and UVTT routes and in campaign import, and a clear refusal saying how much space the user has left.
- **Disable an account.** An administrator can approve an account but cannot suspend one; the choices today are deleting it, which removes its characters and notes, or resetting its password. A disabled account would keep its data and could not sign in until an administrator enables it again. A password reset would not undo it, and the automatic sign-in lock would stay a separate thing that clears itself. It needs a field on the account (a migration); the check at every way in (password sign-in, the two-factor step, existing sessions, live table connections, password reset and invitations); disabling to end the account's sessions and live connections at once; the rule that keeps an instance from losing its last administrator; a message shown only after the right password, so no one can test which accounts exist; a reset request that answers as usual and sends nothing; a decision about campaigns a disabled account runs as GM; and a line in **Admin → Activity**.
- **Disconnect an account from the identity provider.** Neither the owner nor an administrator can remove an account's link to the provider; an administrator can only delete the account. Needs a **Disconnect** in **Profile** for an account that has a password (one without would be left with no way in), and one in **Admin → Users** that ends the account's sign-ins, live connections and API keys, since removing someone at the provider stops only their next sign-in. Both write a line to the activity log.
- **Sign out at the provider too.** **Sign Out** ends the CozyVTT sign-in only, so on a shared computer the provider's button signs the last person in again. The provider's end-session endpoint (OpenID Connect RP-Initiated Logout, read from the discovery document) would end both, as an option, since some people want to stay signed in at the provider.
- **Link existing accounts by the provider's user name.** Accounts can be linked by a verified email address or connected from **Profile**. CozyVTT accounts have no unique user name (display names repeat), so this needs one first, and the same care as email linking: only a name the provider vouches for, and never an administrator's account.
- **Style the provider's button on the sign-in page.** An administrator can change its text only. A colour and an icon would make it look like the provider's own, within the instance's theme and with enough contrast in light and dark themes.
- **Sign CozyVTT's token request with a key (`private_key_jwt`).** The client secret goes to the provider by HTTP Basic, or in the request body where the provider asks for that. Some providers prefer or require a signed assertion. Needs a key pair CozyVTT keeps, a JWKS address the provider reads its public key from, and a setting to choose the method.
- **A history of character saves.** ([#41](https://github.com/CheekyChinchilla/CozyVTT/issues/41)) A save replaces the sheet, so an edit made by mistake, or a save from a page left open, cannot be taken back. Keeping earlier versions needs a table of its own (a migration), a decision on how many to keep and for how long, and a way to look at one and restore it.
- **Item and spell lists shared across a campaign or the instance.** ([#56](https://github.com/CheekyChinchilla/CozyVTT/issues/56)) Each sheet holds its own items and spells, typed in by hand.
- **The app in other languages.** ([#30](https://github.com/CheekyChinchilla/CozyVTT/issues/30)) Every word the app shows is written into its code in English. Translating it means gathering them into per-language files and choosing a library to read them. Not planned yet.
- **Each start looks through every Horror d100 sheet for one an older version stored.** The database does the looking and no sheet is loaded, so it cannot stop a start, but it took about 7 seconds over 512 MB of sheets. A stored mark that the instance has none left would skip it.
- **Maximum hit points, power points and Sanity a GM can type on a Horror d100 sheet.** The sheet works the three out (from CON and SIZ, from POW, and from Knowledge (Blasphemous Lore)) and shows them without a box, though the sheet stores them so that a GM may change them. A group using the open d100 rules' Total Hit Points option, CON plus SIZ undivided, cannot hold that maximum through the editor, and neither can a GM who rules a character's maximum up or down. It needs a box for each, a way to say the number is the GM's and no longer follows its characteristic, and the roster's hit point bar reading the same number.
- **Easy and Difficult rolls on a Horror d100 sheet.** A Horror d100 sheet has no **Roll mode**: a roll is a single d100 against the full chance. The open d100 rules double the chance of an Easy roll and halve a Difficult one, and give a special and a critical success at a fifth and a twentieth of the chance. A menu on each stat could offer the two, and the dice could say which level a roll reached. This replaces the entry for an extra tens die.
- **Mark a package roll a success or a failure in the dice log.** A roll from the sheet of a game system package carries its target in its name, and the table compares the total with it. The dice log could say **Success** or **Failure** itself, as the package's `dice.check` reads a roll. The server would work out the dice and the target from the character's sheet as it holds it, never from what a browser sends, and judge the total itself; a judged roll could be asked for only by the character's owner, the player controlling a token bound to the character, and the campaign's GM, as initiative is. A stored roll has `target` and `outcome` columns for it, which nothing writes today. Needs: a roll event that names the character and the roll, the dice log drawing the outcome, and a reading for `d20-high`, whose packages say only that higher is better. A pool needs readings of its own: one read by its highest die has bands (such as 1 to 3, 4 or 5, and 6), and a count of successes needs the number of successes a roll asks for.
- **Keep a package's GM-only computed fields from players entirely.** A GM-only computed field is shown to the GM alone, but every reader's browser holds the package, formulas included, and works the field out; one that reads only parts players see can be worked out by any player who looks. The server could leave the formulas of GM-only computed fields out of the definition it sends a player and work the values out for the GM from the sheet it holds. Needs: a definition answered per reader, the GM's values sent with the sheet, and the sheet page reading them.
- **Export a Flexible sheet as a package.** An **Export as package** button on the Flexible editor would write a package file from a sheet laid out by hand, for its author to finish: a way to start a package without writing JSON. Needs: each Flexible section matched to a package section, ids made from the labels, and the file checked by the package reader before it is offered.
- **Pictures in a package.** A package holds no pictures; a system's badge is a colour. A package archive could carry a cover and token art, read through the picture checks and limits a campaign archive's import has. Needs: a place for each picture in the package format, and the archive read as a hostile file.
- **A package installed for one campaign.** Only an administrator installs a package, for the whole server. A GM installing one for their own campaign alone needs a decision on who may install, how far its limits reach, and what happens to the campaign's archive and its characters' files elsewhere.
- **Conditional fields and modifiers in a package.** A section shown only when a field has a value, and a condition that adds to a roll. Both need new keys in the package format, read alike by the server and the page.
- **A built-in game system written as a package.** Not needed for anything; writing the simplest built-in system as a package once would show how far the format reaches.
- **Dice kept as text, rolled from a package's sheet.** A package's roll can take its number of dice and its die size from `number` fields or columns, but dice written as text, such as "2d8" in a `text` field or column, cannot be rolled from a button: weapon damage kept that way is typed into the dice roller by hand. Needs: a placeholder that stands for a whole dice text, checked by the dice roller as the sheet fills it, with a rule for text the roller refuses.
- **Exploding dice, and a count held against a number from the sheet.** The dice roller keeps or drops dice (`kh`, `kl`, `dl`) and counts successes (`6d6>=5`, `10d6=2,4,6x2`), and nothing more: no `3d6!`, no `4d6d1` for `4d6dl1`, and a package's count cannot take its number or its faces from the sheet (`6d6>={target}` is refused). Needs: the notation in the dice parser both projects share, with a security review of its own; for a number from the sheet, a fourth place a placeholder may stand, filled and checked as the sheet fills a pool's size.
- **Faces that take a success away.** Some pool games let a die showing 1 cancel a success. A count can list the faces that count, once or twice, and none that count against. Needs: a way to write such a face in the listed form, a count whose range goes below 0 for the dice roller's checks, and the dice log marking a die that took one away.
- **A worked-out cell read from outside its table, and more than one roll on a field, in a package.** A table's `computed` column is read only by its own row's rolls and columns, so a formula elsewhere on the sheet that needs a row's total works it out again; and a field has one roll, so a second roll from the same number needs a second field or a table row. Needs: an order in which the sheet's formulas and a table's rows are worked out that reads both ways without a circle, and a list of rolls on a field as a table's row has.
- **Formulas that read a choice or add up a list, in a package.** A formula cannot read a `select`, so a class cannot decide a hit die, nor add up a free table's rows or a list, such as weight carried. Needs: an option carrying a number, or a formula comparing a select with an option's id, and functions that sum or count a column.
- **A JSON Schema file for package authors' editors.** An editor given one completes keys and marks a wrong key or a missing comma as the author types. Needs: the schema written from the package format, a test holding it to the reader, and `$schema` accepted and ignored in a package file.
- **Move a campaign or a Flexible character onto a package.** A campaign's game system never changes, and a Flexible character cannot become a package's, so a group that started on Flexible while their administrator wrote a package types everything again. Needs: each Flexible section matched to the package's parts, what does not fit kept under **Values no longer on the sheet**, and a rule for the campaign's creatures.
- **Tell pages outside a campaign of a package update at once.** A campaign's pages read the game system again when it is updated or removed. The Characters page, a sheet editor opened outside a campaign and other administrators' Game Systems tab learn of it only when a save is refused or the page is loaded again. Needs: an event to each signed-in page holding the package.
- **Dice commands in chat.** `/roll 2d6+3` or `/r d20` typed in the chat is sent as text. Read as a roll, it would go to the dice log without a trip to the dice roller. Needs: the chat box handing a command to the dice roller, with the secret roll's rules.
- **A player's own volume for ambient audio.** The GM's music plays at the GM's volume, and a player can only mute the browser tab. A slider for each listener, kept in their browser, would let them turn it down.

### GM tools

- **Let the GM read whispers, as a campaign setting.** A whisper is for its two people alone, and the GM sees one only when they are one of them. Some tables may want the GM copied on whispers between players, to keep the game's secrets in one place or to watch for harassment. A **GM can read whispers** setting in **Campaign Settings**, off by default, would make the GM one more reader, on the live message (`handlers/chat.ts`) and in the chat history (`GET /api/campaigns/:campaignId/messages`), and the **To** list would then say "Only you, Mara and the GM can see this". It needs a column on `Campaign` (a migration). Build it if tables ask.
- **A light a token carries.** A torch, a lantern or a *Light* cantrip moves with whoever holds it, but every light today is placed on the map at a fixed point (`LightSource`, in map pixels), and a token has only its own darkvision (`sightRadius`). A token would carry a light of its own, with bright and dim radius, colour and on/off as a map light has, drawn at its centre and following it as it moves, kept with the token when it is saved as a template or creature. The server decides what players see by the lights (`filterTokensByLighting` in `backend/src/utils/spirit-layer.ts`, and the line-of-sight cache for lights), so a carried light has to count there too, and to move with the token when it is put down; while it is carried, the light stays where the token stands, as sight does.

- **Keep a creature's token picture from players until it is on the table.** A map's picture stays out of a player's Asset Library until the table is on a map using it (`mapPictureHidden` in `backend/src/services/permissions.ts`), but token pictures are listed to every member at once, so the picture of a creature uploaded into the campaign's library for a later scene shows there before the creature appears. Token pictures would need a rule of their own: listed for a player while a token on the current map, a character or a template in the campaign uses it, or while they uploaded it.
- **An initiative formula for a campaign with no game system.** In a campaign with no system, creatures and Flexible characters roll a plain d20 for initiative. A GM could set a formula in **Campaign Settings**, such as a d20 plus a creature's Dexterity modifier or a stat a Flexible sheet names, for the server to roll by. Needs: a column on `Campaign` (a migration), the setting and its broadcast, and the initiative rule reading it.
- **Apply a roll to a token.** Damage and healing are typed on the roster or in **Edit Token**. A button on a damage roll in the dice log could take it off the selected tokens, or heal them by it.
- **Roll initiative for every creature at once.** Each combatant's die is pressed one by one. One button could roll for every creature in the order without a value, as a secret roll where the token is hidden.
- **A Previous Turn button.** **Next Turn** cannot be taken back, so a turn passed by mistake is put right by hand.
- **Resize a token after it is placed.** **Edit Token** has no size, so an enlarged creature, or a wrong pick, is placed again.
- **Show a handout on every screen.** Each player opens a document or picture from the list themselves. A GM's **Show to everyone** could open it on each screen at once.
- **Invite by link or code.** An invitation finds an existing account by its display name. A link or a code the GM hands out would let a player join, and sign up, from it. Needs: a decision on who may sign up through one, and when it expires.
- **A creature at 0 hit points leaves the turn order.** It stays in the order, drawn faded, and its turn comes round until the GM removes it. The tracker could mark it defeated and skip it, with **Remove** one click away.
- **No window for the GM's secret rolls.** Each secret roll the GM makes, an initiative roll for a hidden creature included, opens a **Secret Roll** window to close. The roll is in the GM's dice log already, marked secret, so a short notice would do.
- **Show that a hidden-HP creature is down.** Players are sent a creature's hit points only when its HP bar is on, so a creature at 0 HP with its bar off still looks standing to them and blocks its square. A separate "down" flag the server could send without the numbers would let the body fade and be stood on.
- **GM soundboard (layered audio).** One track plays at a time today: a one-shot from the Atmosphere panel replaces the vibe's music until it ends or is stopped, and then the music returns. True layering, the vibe's bed plus one-shot effects over it, needs a second audio channel end to end: stored state, its own broadcast, a second player element with volume and fade, and the asset read rule widened to every asset in the playing set. That is the foundation of a GM soundboard and belongs with it.
- **Reveal an obscured token to one player.** Obscure Identity is all-or-nothing today. A Perception roll that lets one player make the creature out, while the others still see a shape, needs a per-player reveal kept on the server, the way explored memory is kept per user.
- **A per-token "vision on/off" switch.** A token with its vision turned off contributes nothing to what its player sees, useful when a player controls several tokens (a familiar, a mount, an unconscious character) and one of them should not see. A boolean on the token JSON, GM-only like `sightRadius`, applied where the viewer set is built (`filterTokensByLighting` on the server, the `viewerOwn` filter in `MapCanvas`) so the shared visibility rule stays untouched; it needs carrying through every place a token is created or copied, the import schemas, and the shared vision fixture. The projected-screen case it was first asked for (#67) is covered by previewing from a token instead.
- **Optionally reveal along a carried token's path.** Sight and explored memory follow a token only where it is put down, for every drag. A GM could choose instead that a player's explored areas fill in along the path as the GM drags their token, to walk a party through a map ahead of play. A per-map flag beside **Remember Explored Areas** could offer that, off by default. The drag frames already carry `dragging: true`, so the switch would be one decision in the store's `receiveTokenMove`: apply a frame as a move when the map allows it. It needs a column with a default (an additive migration), the map settings route and broadcast, the Edit Map checkbox and the GM guide. Not planned yet.
- **Wall collision (`wallsBlockMovement`).** Previously implemented and removed due to bugs. If reattempted, start fresh without reviving the old code.
- **Auto-detection of walls from map images.** LLM, contour, and trace approaches all failed previously. Treat any future attempt as new R&D, not a continuation.
- **Paint over an uploaded picture.** Mapmaker is meant only for a map drawn in CozyVTT, whose picture is tagged `cozyvtt-drawn-map`, and for a map with no picture. Adding a door or a passage to an uploaded map picture would need the picture copied into the campaign's library first, so the uploaded file is never changed, and a limit on how large a picture opens to paint on a phone.
- **Layers for Mapmaker.** A floor and a detail layer, flattened on save, so a floor's texture can be changed under what is drawn over it; only if GMs ask for it after using Mapmaker.
- **A room's walls move with it under Select.** Select moves a picture's pixels only, so a room drawn and not yet saved leaves its walls where it was drawn (the GM guide says so). The walls waiting for Save that lie inside a lifted box could move and resize with it, and go back with it on Undo.
- **Add room to a drawn map without stretching it.** Edit Map's **Width** and **Height** stretch a map's picture, a drawn one's too, and move its walls and lights with it. Growing a drawn map by squares, with the new ground blank and everything already on it left in place, needs the picture made larger in the browser and the fog of war kept for the squares that were there.
- **A token template that keeps its facing.** A token placed from a template always faces the default way, because `TokenTemplate` has no rotation column. It needs one (a migration), the template editor and the placement.
- **Hex maps, and a grid lined up with its picture.** ([#104](https://github.com/CheekyChinchilla/CozyVTT/issues/104)) A map can already have no grid: a GM sets **Grid** to **None** on it, and then tokens go exactly where they are put, distances are straight lines and spell areas go where they are clicked (see [Maps with no grid](GM_GUIDE.md#maps-with-no-grid)). Any map can also be in feet, metres, miles or kilometres, at a decimal scale (see [A map's unit and scale](GM_GUIDE.md#a-maps-unit-and-scale)). Two things remain. The grid always starts at the picture's top left corner and the picture is stretched over the whole of it, so a picture whose printed squares start further in, or stop short of its edge, cannot be lined up; that needs an offset stored on the map. A hex grid needs its own coordinates, drawing, distances and spell areas. Until then, hiding the lines with **Toggle Grid**, or a map with no grid, helps on a picture printed with hexes.
- **A key held to put one token down off the squares of a square map.** A map is one kind throughout, so a square map takes whole squares only. Letting one token stand between squares means picking, blocking, the fog of war, the ruler's start and an arrow key's step all answering for a token off its square, and the server no longer refusing such a position.
- **A token smaller than a cell.** A token's size is a whole number of cells. A smaller one needs a place inside its cell, and its size also feeds what a player is sent, placing at the nearest free square, blocking, templates, creatures, the campaign archive and the four size pickers.
- **Fog of war kept in pixels, free of the grid.** The fog is one cell per square of the map's scale, which paints squares under a hex map or a map with no grid. Fog held as a picture of its own could follow a brush, a hex or a wall, and needs its storage, the reveal by sight, the fog tools and the archive reworked.
- **A unit of distance typed freely.** A map's unit is feet, metres, miles or kilometres. A unit of the table's own ("paces", "leagues") needs a checked text field that is drawn safely wherever a distance is shown.
- **Finding a picture's grid offset automatically.** The grid detector works out the size of a picture's printed cells and not where the first one starts, so an offset would be set by hand. Finding it needs the detector to read the phase of the printed lines, with pictures to test it against.

### Polish / tech debt

- **Casts the compiler takes on trust.** No `any` is allowed and none exists, but 85 lines of application code turn one type into another with `as unknown as`, which the compiler accepts without checking. About 30 read a connected socket's user, role and campaign where the server decides who is sent what; about 25 read stored JSON as walls, lights and tokens; the others are one of a kind. Tests hold some 580 more, to build stand-ins. Needs: one checked helper for a socket's fields that refuses a socket without them, in place of each cast (a change to code that decides permissions, so reviewed as one); the stored JSON read through its Zod schema; each remaining cast replaced or given its reason; then a lint rule that fails a new one in application code.

- **The rule against ending a move in another creature's space, checked by the server.** A player's page refuses such a move (`blockingTokensAt` in `map/tokenHitTest.ts`), and the server stores it, so a script, or a player with a personal API key, can put a token on another's square. A check on the socket drop and the token update route would have to judge a player by the tokens that player is sent, since a refusal naming a hidden creature's square would give it away.

- **Creating a map refuses an unusable old field, as an edit does.** `POST /api/campaigns/:campaignId/maps` stores the default in place of a `gridSize`, `feetPerSquare` or `diagonalRule` it cannot use, and says nothing: a map sent with a `gridSize` of 70.4 is made with 50. The update route refuses the same values, and creation refuses a bad `gridType`, `distanceUnit` or `distancePerCell`. Refusing the old three would stop a script that relies on the default, so it needs a line of its own in the release's API changes.

- **Player fog as a cached raster.** A player's fog is drawn on the overlay
  layer (so walls, doors and glows sit under it), one filled rectangle per
  unrevealed cell, and the overlay repaints on every mouse move. On a very
  large, mostly fogged map that is tens of thousands of rectangles per hover.
  Not measured to be slow at the sizes maps here have; if it is, draw the fog
  once into an offscreen canvas invalidated on reveal, as the lighting mask
  already is, at one pixel per cell scaled with smoothing off.

- **Move the database to a current PostgreSQL major.** The stack runs
  `postgres:15`, chosen at 1.0.0 and supported upstream until November 2027.
  Nothing in the app needs a newer server, and the client tools in the backend
  image are pinned to the nearest major this Alpine packages so backups stay
  restorable. What makes the move its own piece of work is the upgrade path: a
  data directory is specific to its major, so a newer image refuses to start on
  an existing volume and `docker compose up -d --build` would leave every
  self-hoster down until they dumped and reloaded by hand. The move needs a
  one-shot step at container start that notices a 15 data directory, dumps it,
  initialises the new cluster, loads the dump, and deletes nothing until the new
  cluster verifies, rehearsed on a seeded instance the way 1.5.0 was. Prisma's
  supported server range has to be checked for the target major first.
  The same release is the time to make the database container's filesystem
  read-only, as the backend's, the frontend's and the proxy's are, once the
  new image's first start and the dump-and-reload step are proven to write
  nowhere but the data volume and `/var/run/postgresql`.
  **Do** before 15 leaves support; **revisit** sooner if a feature needs it.

- **Move the remaining libraries to their current major versions.** Three
  libraries are a major version behind: TypeScript 7 in both projects, and
  Prisma 8 and argon2 0.45 in the backend. Every other library
  is on its current major version; the changelog of each release says which
  moved. Dependabot opens a pull request for each new major version, apart
  from those `.github/dependabot.yml` holds back.
  **Do** Prisma 8 as a piece of work of its own: it replaces the client, the
  commands the backend starts with and the way migrations are recorded, so
  every query, the start script and the upgrade of an existing database
  change with it. **Defer** TypeScript 6.1 and 7
  until typescript-eslint supports them, and for 7 the backend's ts-jest too.
  **Defer** argon2 0.45 until its upstream bug in the order of its hashing
  parameters is fixed.

- **Small database changes to make with the next migration.** Each of these is
  a change to the database too small to be a release's only migration. The
  next release that changes the database anyway, the move to a current
  PostgreSQL major at the latest, should take them, each in a reviewed,
  data-preserving migration. 1.7.0's and 1.8.0's migrations took others this
  list held (see their changelogs) and left these:
  - `Map.baseLayerUrl`, which every create, update and import has set to the
    same address as `imageUrl` since 1.0. Its readers (who may see a picture,
    what uses an asset, the campaign export) move to `imageUrl` first.
  - Four foreign keys that no index starts with:
    `CreatureFavorite(userId)`, `CampaignDocument(linkedById)`,
    `TokenTemplate(createdById)` and `Campaign(currentMapId)`. Deleting an
    account or a map reads each of those tables in full; all four are small.
  - Four indexes that repeat the leading column or columns of a unique index
    on the same table: `MapExploration_mapId_idx`,
    `CampaignMembership_userId_idx`, `CampaignDocument_campaignId_idx` and
    `CreatureFavorite_campaignId_userId_idx`.

- **A backup of tens of thousands of uploaded files is slow to make.** yazl,
  which writes backups, looks through every entry before the one it writes
  next, so the time grows with the square of the file count: about 3 seconds
  for 10,000 files, 18 for 40,000, a minute for 80,000 and two minutes for
  100,000, the most a restore takes, against about 9 seconds for 40,000 with
  archiver, which wrote them before. Memory stays small: 275 MB at 100,000
  files, inside the backend's 512 MB. On a slower host, such as a Raspberry
  Pi, a large instance's backup could pass the 600 seconds nginx gives the
  request, and **Create Backup** would then report a failure while the
  backend finished the backup later. Remembering where the first unfinished
  entry is would make yazl's cost grow in step with the count: report it
  upstream, or write the backup with a writer that has no such cost.
  **Do** if a large instance's backups grow slow; nothing is wrong at the
  sizes seen so far.

- **Dice macros shared by the GM.** #47 asked for personal saved rolls and got
  them. A GM may well want a table-wide one, such as "Random weather, d100",
  that everyone can click without each person saving it themselves. The storage would
  take it: a nullable `userId` for campaign-wide, or an explicit `shared` flag on
  `DiceMacro`. What it really adds is a visibility axis and the permission
  question that comes with it, plus deciding what happens to a shared macro when
  the GM seat moves. **Revisit if** people ask; the personal version covers the
  cases in the original request.

- **Two or more GMs in one campaign at the same time.** Raised alongside #33,
  which asked to *move* the GM seat and got that; sharing it is a different and
  much larger job. The schema has no rule against it: one GM is kept by route
  code, which since 1.5.2 reads and changes the seat in one serializable
  transaction (`backend/src/utils/serializable.ts`). Promoting a second GM is
  refused, a hand-over steps down every GM, and a GM cannot be demoted,
  removed or have their account deleted. Relaxing those checks is the cheap
  part. The expensive part is the code that treats the GM as one person. The
  live table compares the GM role on dozens of lines and the frontend on over
  a hundred, and most of those are checks any GM would pass, but some are not: who
  controls initiative, who the fog is drawn for, which single person a "GM
  rolled" attribution names, and `campaignGmMembership` in
  `frontend/src/utils/campaignRoles.ts`, which returns one GM. Ownership would
  need rethinking too, since a hand-over leaves `Campaign.ownerId` as it was.
  **Revisit if** people actually ask to co-run games. The hand-over added for
  #33 covers the cases reported so far (handing off, stepping back, an agent GM
  narrating while the owner plays).

- **Horror d100 creature stat blocks.** A Horror d100 creature's **Roll...**
  offers 1d100 rolls against the characteristics and skills its stat block
  holds, and the damage its actions write as dice (`horrorD100NpcRolls` in
  `frontend/src/utils/npcRolls.ts`). What is left: the stat block keeps its
  characteristics in the six shared score slots, so it has no SIZ or EDU, and
  with no SIZ it cannot work out a damage bonus, which a damage roll never
  adds. Doing this fully means a creature shape of its own, with SIZ, EDU and
  the damage bonus, plus its own stat block editor and viewer, with its eight
  characteristics and percentile skills (`validators/statBlock.ts`). It has
  no SRD seed data to test against. See the "Creature and NPC stat blocks" section
  of `docs/GAME_SYSTEMS.md` for where the branch points are.

- **A shared character-sheet header / action bar.** Each system editor (5E,
  Fantasy d20, Horror d100) draws its own header: the Save and Cancel
  cluster, the palette button, the colour presets and the name and token
  picture fields, with no shared component between them. The Flexible editor
  repeats Save, Cancel and the token picture. (The colour presets are shared:
  each system's view and editor read one `colorPresets.ts`, and the header
  text colour comes from `utils/themeColor.ts`.) 1.2.2 fixed three separate
  duplicate-control bugs that all had the same shape, a page or modal drawing
  Save, Cancel or Edit that the sheet already draws, plus an overlap that had
  to be corrected in three files where one should have done. The rule that
  resolved them is worth keeping: **the sheet owns Save, Cancel and Edit;
  whatever hosts it does not repeat them.** Extracting a shared header would
  make that structural instead of a convention, and would stop the next system
  added from inheriting the same layout bugs.
  `frontend/src/components/character-sheets/types.ts` holds the props contract
  the extraction would build on.

- **Reassigning a character to a different player.** The roster's right-click
  menu carried a "Reassign to Player" entry that only ever showed "not yet
  available"; it was removed in 1.3.0 so that it no longer advertised a control
  that did not exist. There is no endpoint behind it either:
  `POST /api/characters/:id/assign` moves a character between *campaigns*, not
  between owners. Building it means a new route (GM only, target must be a
  member of the same campaign), moving the character between both memberships'
  `characterIds` as well as changing `userId`, and a player picker in the menu.

- **Fantasy d20 strikes worked out from their parts.** A strike stores its
  attack bonus as typed, beside a proficiency rank, an attribute and an item
  bonus that the editor shows only as a hint ("Rank, attribute and item give
  +7"). Deriving the bonus, as AC and skills are, needs boxes for the
  attribute and item bonus, which the editor does not edit, and would change
  every stored strike's bonus, so it waits for its own change.

- **`docs/API_REFERENCE.md` covers about half the routes.** Deliberate: it is a
  hand-written guide to the endpoints people ask about, and
  `backend/docs/API_DOCUMENTATION.yaml` is the complete list.
  `scripts/spec-coverage.py` enforces the split and prints the current counts:
  the spec must be complete, and the guide must not invent routes. Worth
  revisiting only if the guide starts being treated as exhaustive again.

- **Campaign creation is uncapped, so the per-campaign notes limit is not a real
  ceiling.** A personal note is capped at 100,000 characters and 200 notes per
  person per campaign, but nothing limits how many campaigns one account can
  create, so the storage bound can be walked around by making more of them.
  1.5.2 caps characters (1,000) and published character templates (500) per
  account, and leaves campaigns uncapped. The same holds for every
  per-campaign limit, notes included, and capping campaign creation is a
  product decision, since it would affect legitimate users, so it was left
  alone when notes were added.

- **CI holds back only pull requests into `main`.** `.github/workflows/ci.yml`
  runs once for each commit: on a push to `dev`, `main`, a `release/…` or a
  `hotfix/…` branch, and on a pull request into `dev`. A
  ruleset in the repository's settings keeps a pull request into `main` from
  merging until the Frontend, Backend, Docs, Dependency advisories and
  production images jobs pass. A push to `dev` is not held: CI only reports
  a failure there. Holding `dev` too would need a ruleset like `main`'s and
  every change landing through a pull request. **Revisit if** more people
  start pushing to `dev`.

- **Serving the frontend from a folder, like `example.com/cozyvtt/`.** Asked for
  in #36 by a Traefik user; a subdomain works today and is what the deployment
  guide now points people at. The easy 10% is Vite's `base` and a router
  `basename`. The other 90% is that asset addresses are mostly *stored in the
  database* as `/api/assets/{type}/{id}` (`backend/src/utils/asset-urls.ts`;
  token templates keep a bare id) and read raw at roughly 35 render sites.
  Writing the prefix into storage puts deployment configuration into user data:
  a backup restored onto a root-mounted instance would have every picture
  broken. It also breaks `normalizeAssetUrl`'s `startsWith('/api/assets/')`
  guard. Adding it at render time leaves a rule spread across 35 places that
  can only be violated silently, on a layout nobody here runs. Note also that
  `base` is **build-time**, so the runtime env var the issue asked for cannot
  do it, and the path would end up recorded in four or five places that fail
  as a blank page whenever two disagree. Roughly 4-6 days including browser
  tests of the prefixed layout on top of the smoke tests in `frontend/e2e/`.
  **Revisit if** more people ask, or if asset storage is reworked for another
  reason. The prerequisite is storing bare UUIDs in place of URLs, for which
  `extractAssetId` already exists on both sides (the backend's checks for a
  UUID, the frontend's takes the last part of the path) and
  `backend/src/scripts/migrate-asset-urls.ts` is the precedent, in the opposite
  direction.

- **A database role that is not a superuser.** The backend uses the role the
  PostgreSQL image creates from `DATABASE_USER`, a superuser, which can run
  programs in the database container (`COPY ... TO PROGRAM`) and read its
  files; the restore's statement checks in `backend/src/utils/pgRestore.ts`
  are not a sandbox. A role that owns the schema without being a superuser
  would close that off for a malicious backup and any future SQL injection.
  It needs an init step that creates the role on existing installs with no
  manual step, `DATABASE_URL` pointing at it, and the restore reworked to run
  without superuser rights. Recorded in `SECURITY.md`.

- **Serving the backend from a different address than the page.** `.env`
  offered `VITE_API_URL` and `VITE_SOCKET_URL` for it until 1.5.2, but only
  sign-in and the API ever worked that way: the page's Content-Security-Policy
  allowed another address for `connect-src` alone, helmet's
  `Cross-Origin-Resource-Policy: same-origin` refuses a picture loaded from
  another site, and the map canvas loads images with `crossOrigin='anonymous'`,
  which leaves the session cookie off, so every asset route answers 401. The
  offer was withdrawn in 1.5.2, and in 1.5.3 the production image stopped
  taking the two as build arguments and stopped writing them into the page's
  policy; the client code that reads them remains, for a build outside Docker.
  Making it work needs the build arguments back, the extra origin in
  `connect-src`, `img-src`, `media-src` and `frame-src`, a `same-site` or
  `cross-origin` resource policy when `CORS_ORIGIN` differs, `use-credentials`
  on canvas images, and a test that renders the policy with an address set.
  **Revisit if** someone needs it with a setup a proxy cannot cover.

- **The campaign header on an iPad on its side.** Since its
  icon buttons grew to 44 pixels for a finger, the header takes two rows on an
  iPad held sideways, about 45 pixels of the map's height. Tighter gaps between
  its icons on a touch screen would bring it back to one row, if a check on a
  real iPad finds the lost height matters.

- **Convert a very large account's package sheets in resumable steps.** An
  update, a restore or a removal of a package brings every sheet on it in one
  transaction, inside the time the bundled proxy waits for an answer. Past
  about 1,300 of the largest sheets on one server it runs out of time,
  changes nothing, and names the ten accounts holding the most, for the
  administrator to ask them to trim their sheets. Batches that each commit,
  with the package marked as changing until the last, would have no ceiling.
  Needs: a state a half-done change can be read in, and every reader of a
  sheet waiting for it or reading either version.

---

## Won't Do

- **Player Preview offering only the players' token menus.** A right-click in Player Preview on a creature hidden from the previewed player opens the GM's menu for it. The GM is still the GM while previewing and should be able to do GM things from there.
- **Obscuring tokens automatically by light.** Dim light is lightly obscured in the rules (disadvantage on Perception) and darkness is heavily obscured (effectively blinded); there is no half-seen state in between for an automatic blur to stand for. It would also fight the GM's manual switch, flicker as tokens move, and do nothing on any map that already exists, since those have Global Illumination on.
