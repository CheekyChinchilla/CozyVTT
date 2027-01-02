# Contributing to CozyVTT

Thank you for your interest! CozyVTT is built with a very specific, "comfy" vision in mind. As the sole maintainer balancing this with limited hobby time, I have to be protective of the codebase and the project's direction.

**I am not accepting unsolicited ("cold") Pull Requests at this time.**

---

## How to Get Involved

### 🐞 Open an Issue

Found a bug or have a feature request? Opening an issue is the best place to start. Let's discuss the "why" and "how" there first before any code is written.

When reporting a bug, please include:
- CozyVTT version (or git commit hash)
- Browser and OS
- Steps to reproduce
- Expected vs actual behavior
- Console output or screenshots if relevant
- How it runs (Docker Compose, or installed without Docker), what is in front of it (the bundled nginx alone, a tunnel or another proxy), and whether an earlier version worked

A security problem does not go in an issue, since issues are public: follow [SECURITY.md](../SECURITY.md). Never paste your `.env`, a secret, a backup file or a session cookie into an issue.

### 🤝 Become a Collaborator

If you're a developer who wants to help build the official version of CozyVTT, I'd love to meet you. I prefer to get to know my collaborators so we can stay aligned on the project's aesthetic and architecture.

1. Reach out via the [Contact Form](https://cozyvtt.com/Tend-the-Fire/)
2. We'll chat, maybe jump on a call, and see if we're a good fit for working together

### 🍴 Fork It

Since CozyVTT is licensed under the **AGPLv3**, you are always free — and encouraged — to fork the repository, experiment with your own ideas, and host your own modified versions for your friends and community.

The images at `ghcr.io/cheekychinchilla` are published from this repository alone, by its maintainer, when a release is tagged. A fork builds its own images, with `docker compose up -d --build`, and publishes them under its own name if it publishes any.

---

## Development Standards

If you become a collaborator, here's what the codebase expects:

### Code Quality

- **TypeScript strict mode, and no `any`**: `@typescript-eslint/no-explicit-any`
  is an *error* in both packages, tests included, so a diff containing one will
  not lint. [DEVELOPMENT.md](DEVELOPMENT.md#typescript) has the settings and the
  helpers to reach for when a type resists
- **Hook dependencies** — `react-hooks/exhaustive-deps` is an *error* in the
  frontend: every hook lists what it reads. An effect that must fire on only
  part of that reads the rest through `useEffectEvent`, or carries
  `// eslint-disable-next-line react-hooks/exhaustive-deps -- <why>` above its list
- **Long lists** — a row of a list that can grow long, or that stands beside a
  box someone types in, is a component of its own in `memo`, given a handler
  through `useStableHandler` (`frontend/src/hooks/useStableHandler.ts`): a
  function made at each draw draws every row again. `markup.test.ts` fails
  on one, and `watchRowDraws` (`frontend/src/test/rowDraws.ts`) counts the rows
  drawn. A row that names an installed game system calls `useInstalledSystems` itself
- **Tests** — new features should include tests; bug fixes should include a regression test that fails before the fix. A new HTTP route fails `backend/src/routes/__tests__/routeInventory.test.ts` until it is listed there, with the file of a test that sends a request to it, and `backend/src/routes/__tests__/apiKeyRoutes.e2e.test.ts` until it is placed for API keys: its rule in `backend/src/services/apiKeyPermissions.ts` and its line in that test's `PLACEMENTS`
- **No new linter warnings** — `npm run lint` must pass cleanly in **both** `backend/` and `frontend/`; both run with `--max-warnings 0`
- **Run every gate, not a subset** — typecheck, lint, both test suites, the frontend build, and the two documentation checks with their own tests. The full list is in [DEVELOPMENT.md](DEVELOPMENT.md#everything-before-you-call-something-done). CI runs the same commands once for each commit, on a push to `dev`, `main`, a `release/…` branch or a `hotfix/…` branch and on a pull request into `dev`, and also checks the advisories in what an instance runs and builds the production images, starting them for the browser smoke tests. A pull request into `main` starts no run of its own and cannot merge until the CI jobs `main` requires pass on its branch's push; a push to `dev` is reported on, not blocked
- **A game system goes by its CozyVTT name** — 5E (SRD 5.1), Fantasy d20 (ORC) and Horror d100 in code, comments, tests, docs, the changelog and commit messages. No game, publisher or setting is named outside the licence attribution lines. An upgrade note or an API note may say once, in plain words, where a thing on a sheet before 1.7.0 went ("APP is now CHA"), so a player or a script finds it. `scripts/tests/test_system_names.py` fails on a line or a path that names one
- **A built-in game system starts with its game content**: rules published under an open licence, a CozyVTT name, our own wording, its notice shown and its names added to the names check. The nine conditions are in the [game systems guide](GAME_SYSTEMS.md#game-content-sources); settle them before writing code. They are for a system built into CozyVTT's code: a [package](#game-system-packages) is its author's own file and no part of the project
- **CozyVTT's own words**: no other company's product names a feature of ours, in code, docs, the changelog or a commit message (`scripts/tests/test_product_names.py` fails on one), and the person who runs the game is the GM, the game master, wherever a person reads it
- **One fact in one place**: a value, a type or a rule is declared once and imported. Where two copies cannot be avoided, a test holds them together: the game rules in `backend/src/utils/rules/` are kept identical in `frontend/src/utils/rules/`, and `backend/src/__tests__/keepInStep.test.ts` holds those files and the frontend's sheet types to the server's. A new pair gets its check there
- **The database changes by agreement, and an upgrade never loses data**: a change to `backend/prisma/schema.prisma` or a new migration is agreed in an issue before it is written. Self-hosters update with `git pull` and one command onto years of campaigns, so a migration keeps every row, a new setting has a safe default, and a folder or file the app needs is made on first use ([DATABASE_MIGRATIONS.md](../backend/DATABASE_MIGRATIONS.md))
- **Documentation is part of the change** — if you alter a route, an event, a sheet field or anything a user sees, update the affected document in the same commit. Anything a user sees gets its entry in `CHANGELOG.md`. A route, an event, a field, a status code, a limit or a message a script could notice goes in `backend/docs/API_DOCUMENTATION.yaml`, in `docs/API_REFERENCE.md` where it documents the endpoint, and in [`docs/api-changes/unreleased.md`](api-changes/README.md). Renaming a heading means updating every link to it; `scripts/tests/test_doc_anchors.py` fails on a link whose heading is gone
- **A dependency is agreed first and comes with its licence entry** — a new npm package is agreed in an issue before it is added. Adding, removing or moving a package to a new major version updates `THIRD_PARTY_NOTICES.txt` (every package in a project's `dependencies`, and the build tools whose own code the frontend build copies into the app, Tailwind CSS, Vite and Rolldown, by its major version line, with the licence its lockfile records) and, for a main library, `THIRD_PARTY_CREDITS.md`, in the same commit. `backend/src/__tests__/thirdPartyLicences.test.ts` fails until they match the lockfiles. A package that runs a script when it installs also needs its `allowScripts` entry ([DEVELOPMENT.md](DEVELOPMENT.md#1-install-dependencies)): npm refuses to install it without one, and `dependencySources.test.ts` checks the list against the lockfile

### Security

- Never log sensitive data (passwords, session tokens, full `DATABASE_URL`)
- Log a caught error as `logger.error('What failed', { err: error })`. The logger writes the error's message, code and stack, masks email addresses and shortens very long values; it removes nothing else, so never log a request body or a socket payload as it arrived
- Wrap each route's handler in `route('fetch stats', async (req, res) => …)` (`backend/src/middleware/route.ts`), with no `try` of its own. What it throws is logged and answered 500 with what failed and what to do next, `Failed to fetch stats. Try again in a moment.` (`failedTo`), and nothing of the reason, which is for the log. Where a second try would make a second one, give it `MAY_BE_MADE` as the second argument, which says to look first. `failureWords.test.ts` finds a message that stops at what failed
- Refuse a request from anywhere under its route by throwing `Refused` (`backend/src/utils/refused.ts`) with the status and the message: a transaction it is thrown out of is undone, and `route` sends the answer. In the handler itself, `sendRefusal(res, …)` or `res.status(…).json(…)` does too
- A request or an event that may wait, such as for a map or a campaign someone else is changing, uses the helpers in [Writing a route or a socket handler](ARCHITECTURE.md#writing-a-route-or-a-socket-handler), which say what each is for and in what order they nest. Who sent it is asked again in the transaction that makes the change
- All authorization checks happen server-side — never trust the client. An id, a role or an ownership claim the client sends is only a claim: look the resource up and check the caller against it. Socket handlers read the role and the campaign from the session, never from the payload
- Validation is the boundary: a request body, a query or a socket payload is checked by a Zod schema in `backend/src/validators/` before it is used or stored. Types protect nothing at runtime
- Filter before sending: a secret roll and a sheet's GM-only values are decided for each recipient on the server. Never send data the client is expected to hide
- Rate limits stay on, and nothing ships with an insecure default: assume the instance is on the internet and any signed-in user may be hostile
- File uploads must go through the existing magic byte validation middleware
- Any new WebSocket events that modify state must verify campaign membership server-side

### Styling and themes

CozyVTT ships 16 themes, including four dark ones, plus user-defined custom colors. Four rules keep
every screen working across all of them. `utils/__tests__/themeTokens.test.ts` enforces the first
three and `src/__tests__/partStrengthText.test.ts` the last, so breaking one fails the build:

- **Never use a raw Tailwind palette color** (`bg-red-50`, `text-stone-500`, `text-blue-600`) in
  themed UI. They keep their light-mode appearance on dark themes. Use the semantic tokens —
  `danger`, `success`, `warning`, `info`, `spirit` — or the `.alert-*` and `.badge-*` classes in
  `frontend/src/index.css`.
- **Use the `-ink` variant when the color is text**: `text-danger-ink`, not `text-danger`;
  `text-brand-ink`, not `text-moss-green`. The plain token is a fill (buttons, borders, tints); the
  `-ink` version is derived per theme to stay above WCAG AA against that theme's backgrounds.
- **Never use Tailwind's `dark:` variant.** It follows the computer's light or dark setting, which
  the app's theme does not set, so a light theme on a computer set to dark would draw those classes
  dark. The tokens already follow the theme.
- **Use a text color whole**: `text-ink-muted` for a hint, not `text-ink-muted/60` or `opacity-60`
  on the words. The themes keep the whole color above WCAG AA, and part of one falls below. What may
  be paler, such as a control that is off, is listed in the test with the reason.

Give a box to type or choose in its edge with one class from `frontend/src/index.css`: `input-cozy`
for a whole form box, `field-edge` for an outline, or `field-line` for a line to write on. Each
brings the edge's color, which every theme works out to stand 3:1 from what a box is on
(`--rgb-field-edge`), with the ring of the focus and the look of a box that is off or refused. Say
that an entry is refused with `aria-invalid`; no class for it is needed.
`src/__tests__/fieldEdges.test.ts` finds every box in the app, measures its edge from outside and
inside in every theme, and lists the few that have an edge of their own, with the reason. What an
empty box says is slanted and in the softer `--rgb-hint` with no class at all.

Every other control gets the ring of the focus from `index.css` with no class at all. What it needs
is a hint of where it stands, given once on the box around the controls: `focus-inside` where a menu,
a list of full rows or a scrolling panel leaves no room for a ring around them, `focus-on-dark` on a
fill that is dark in every theme, `focus-on-page` on a box of the theme's paper inside one of those,
and `focus-on-map` on a control that stands straight on a map's picture. A button that deletes takes
`focus-danger` itself, as `btn-danger` does. A control with a ring of its own takes
`focus:outline-hidden` with `focus-visible:ring-2 focus-visible:ring-brand-ink`, or it would have two.
Never `focus:ring-2` on a button or a link: it stays after a click. Only boxes to type or choose in show
their ring however they were reached.

What a key gives the focus is scrolled into view whole, with its ring, clear of a faded end and of a
`sticky` header or footer in the same box (`src/utils/focusInView.ts`), so a box that scrolls needs
nothing of its own for it.

A box that scrolls or clips needs 4 px of padding (`p-1`) around the controls in it, with `-m-1` where
they should stay in line, or `focus-inside`. `src/__tests__/controlMarks.test.ts` finds a box that cuts
a ring off in the component it is drawn in. The line of what is chosen lies inside its own edge, so that
it is told from the ring outside.

Never put a control inside another. A card that opens on a press anywhere is a plain box that takes the
click and holds a button of its own for the keyboard, laid over the box with `pointer-events-none`,
beside its other buttons (`components/character/CharacterCard.tsx`).
Anything a click presses needs a control of its own for the keyboard: a button, a link, or one laid over
it as on the card.

A button, box, tick or list in a list's row or on a card says which one it is for in its `aria-label`, which
starts with or holds the words on it or its label: `Set Active: Cave`, `Remove Goblin from map`,
`Quantity: Rope`. Take a row's name from `namesApart` (`src/utils/namesApart.ts`), which tells rows of one
name apart by their place, `Goblin (2 of 3)`; `src/__tests__/repeatedRows.test.tsx` draws every list of the
sheets with each row twice. The name of a group around them does not tell them apart. A button named by what
is drawn in it adds its place with `WhichOf` (`src/components/common/`).
Every other control has a name too, in each state it is drawn in: words, a label, an `aria-label` or a
`title`.

`src/__tests__/markup.test.ts` reads every component's source and holds it to these rules, one list with an
example of each, and to a main part and a title on every page.

The cross that empties a search box is `ClearSearch` (`src/components/common/`), which puts the focus in
the box as it goes, and the buttons that turn a list's pages are `Pager` there, which stays drawn while a
page is read.

A button that works for a moment after its press is `busy` (`<Button busy={saving}>`), or on a plain button
`aria-disabled` with `unlessBusy` (`src/utils/unlessBusy.ts`), so that it keeps the keyboard. `disabled` is for
a button that cannot be pressed yet. After a control has gone or turned off with its press,
`src/hooks/useFocusFallback.ts` puts the focus near it; a component that knows a better place puts it there itself.

Each page has an `h1`, which takes the focus as someone arrives there (`src/hooks/useFocusOnArrival.ts`),
unless the page puts the focus somewhere itself. What a page shows in its place, a refusal or a thing that is
gone, has one too.

A word to press in a notice (`role="alert"`, `role="status"`) is 44 by 44 pixels with `notice-target`, which
runs 12 pixels over its line above and below. Give the notice that much padding (`py-3`, or
`has-[.notice-target]:py-3` where the word is not always there), or part of the place is off the screen or
under what comes next.

A failure is told in the server's sentence (`apiErrorMessage` in `src/utils/errors.ts`) or in one of ours,
never in an error's own message, which a library or the browser worded. An error of ours with a sentence for
the person is a `SaidError`, and `messageFor` reads either. `src/__tests__/errorWords.test.ts` finds any other
message on its way to a page.
Our sentence says what failed and what to do next, `Failed to load users. Reload the page to try again.`;
the same test finds one that stops at the first part.
Where the button that asked may be out of sight of it, as under a long list or form, say it with `ErrorLine`
(`src/components/common/`), which scrolls into view as it comes. Clear it before asking the server again, so
that the same words come anew.

Something shown once, such as a new API key, has the focus on its Copy as it comes, and the button that puts
it away does so through `useOnceSeen` (`src/hooks/useOnceSeen.ts`), so a second Enter cannot lose it.
`src/__tests__/shownOnceKeys.test.tsx` finds every file that shows one and draws each. Each step of the setup
wizard goes on through it too, so a double press on **Next** cannot act on a step nobody has seen.

A small menu or box that opens over the page beside its button takes its keys from `useSmallMenu`
(`src/hooks/useSmallMenu.ts`): the arrow keys go through it, Escape and a choice put the focus back on
the button, and Tab past its end closes it. One drawn on the body with `FloatingLayer` takes them from
`useMenuOnBody` in the same file.

A window or form that asks before typed work is lost asks on every way out of the page too, through
`src/hooks/useLeaveQuestion.ts`. A secret shown once has `components/common/ShownOnceGuard.tsx` beside it, and a button that would close it goes through `useShownOnce`
in the same file.
`src/__tests__/leaveQuestions.test.ts` finds one of either that does not.

A question whose answers are buttons (`role="radio"`) takes its keys and its one tab stop from
`components/common/radioKeys.ts`.

A button that offers one of a few choices takes its look from `components/common/choice.ts`, and a
spot of color to pick from `components/common/swatch.ts`. Ticks and sliders get their color from
`index.css`. `src/__tests__/controlMarks.test.ts` finds and measures all of these. A button that stays
pressed needs a sign of it that remains under the pointer, as the ring of
`components/campaign/map/toolOn.ts` does.

Two areas are deliberately exempt from the first rule and listed in that test: the dark tool panels
that float over the map, the GM's, the drawing tools and the Mapmaker's, and each character sheet's
header colour presets (`colorPresets.ts`), which are the player's choice and not the theme's. Exempt
from theming is not exempt from being readable: `src/__tests__/wordsOnFills.test.ts` measures the
words in those panels over a white map and a black one, and `utils/__tests__/themeColor.test.ts` the
text on every preset. The first of these also measures each text color in the app on the fill its own
classes name, in every theme, and `src/__tests__/nestedColours.test.ts` each word and icon on the
fills of the elements around it, also with the pointer on them.

See [ARCHITECTURE.md → Theming](ARCHITECTURE.md#theming) for the full token list.

### Performance

- Avoid blocking the event loop in route handlers — use `async/await` with Prisma
- Map/token updates should be debounced or throttled where appropriate (follow existing patterns)
- New React components should avoid unnecessary re-renders; use `useMemo`/`useCallback` where it matters

### Adding a New Game System

A game is first a [package](#game-system-packages): one data file its author writes, with no change to CozyVTT's code. A built-in system is for openly licensed rules that need what a package cannot do, and it is agreed in an issue first. Once it is agreed, follow the guide in [docs/GAME_SYSTEMS.md](GAME_SYSTEMS.md): it covers what a system is in the code, every file you need to create and how they fit together.

### Game system packages

The project ships no game system packages. A package is its author's file: authors write and share their own, and each server's administrator installs the ones they choose. A pull request that adds a package to the repository is not taken. To write one, follow [the authors' guide](GAME_SYSTEM_PACKAGES.md). A change to the package format itself is a code change like any other: open an issue first. [Changing the package format](DEVELOPMENT.md#changing-the-package-format) says what such a change must keep working.

---

## A Note on the AGPLv3 License

By contributing to this project, you agree that your contributions will be licensed under the **GNU Affero General Public License v3.0**. This ensures that CozyVTT — and any improvements made to it — remains open and accessible to the community forever.

A contribution to game content, such as a sheet or its rules, is also offered under the licence of the content it adds to: CC BY 4.0 for the SRD 5.1's, and the ORC License for rules released under it. [GAME_CONTENT_NOTICES.md](../GAME_CONTENT_NOTICES.md) says which content is under which licence.
