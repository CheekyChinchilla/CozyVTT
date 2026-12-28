<!-- This file holds material under the ORC License, beside CozyVTT's own text under the AGPL-3.0. -->
<!-- See GAME_CONTENT_NOTICES.md for the notice and credits. -->

# CozyVTT — Adding a Game System

This guide explains how to build a new tabletop game system into CozyVTT's code, end to end. It names the files, the functions you extend and the reference systems to copy from, as the code ships them.

**To add a game system without changing any code, write a package instead.** A package is one data file an administrator installs from the **Game Systems** tab; [Game System Packages](GAME_SYSTEM_PACKAGES.md) describes it. This guide is for a system that ships with CozyVTT itself.

CozyVTT ships three built-in systems: **5E**, **Fantasy d20** and **Horror d100**. A built-in game system is four things in the code: its rules, its entry in the server's registry, its entry in the browser's registry, and its sheet. Everything else that needs to know something about a system asks one of those. The entry types are exhaustive, so each build fails until a new system has given every answer, and a test fails when a file outside the system's own names it. What neither of them catches (the tests that hold a list of systems, the documents and the credits) is in the [Full checklist](#full-checklist).

---

## Table of Contents

1. [How a game system is wired](#how-a-game-system-is-wired)
2. [Creature and NPC stat blocks](#creature-and-npc-stat-blocks)
3. [Reference systems](#reference-systems)
4. [Naming conventions](#naming-conventions)
5. [Before any code](#before-any-code)
6. [The stored value](#the-stored-value)
7. [The rules](#the-rules)
8. [The server entry](#the-server-entry)
9. [The sheet](#the-sheet)
10. [The browser entry](#the-browser-entry)
11. [Creature support (optional)](#creature-support-optional)
12. [Documentation](#documentation)
13. [Testing](#testing)
14. [Full checklist](#full-checklist)
15. [Game systems from a package](#game-systems-from-a-package)
16. [Game content sources](#game-content-sources)
17. [Files that hold ORC material](#files-that-hold-orc-material)

---

## How a game system is wired

A character's data is stored as an unstructured JSON blob on the `Character.data` column. The `Character.gameSystem` column tells the rest of the app how to interpret that blob: it holds the id of the system's row in the `InstalledGameSystem` table, or nothing for a Flexible sheet. Nothing about the JSON is enforced by the database — **the Zod schema is the single enforcement point** and runs on every character create/update.

So a game system in CozyVTT is a stored value and the four things that answer for it:

| Piece | Location | What it holds |
|---|---|---|
| The **stored value** | `BUILT_IN_SYSTEM_IDS` in `utils/rules/systemRules.ts`, the frontend's enum in `frontend/src/types/gameSystem.ts`, and the system's row in the database's `InstalledGameSystem` table | The identifier a character, campaign, template or creature is stored and sent with |
| Its **rules** | `utils/rules/systemRules.ts`, with the rules files beside it (`fifthEdition.ts`, `fantasyD20.ts`, `horrorD100.ts`, `initiative.ts`, `hitPoints.ts`). Each is the same file in `backend/src/utils/rules/` and `frontend/src/utils/rules/` | What the server and the page must both know: the sheet field that holds the character's name, the fields only the GM reads, where the sheet keeps hit points and how they change, whether it tracks hit dice, the scale of its stat blocks, and how it settles initiative |
| Its **server entry** | `backend/src/game-systems/registry.ts` | What only the server has: the Zod schema its sheets are checked by (`validators/game-systems/`), its starter templates (`utils/character-templates/`), and, for a system an older version stored sheets of, their conversion, the move of their old fields and what one looks like with no system recorded |
| Its **browser entry** | `frontend/src/game-systems/`: the system's own file, named in `registry.ts`, and its line in `sheetRolls.ts`, `sheetPages.tsx`, `sheetWindows.tsx`, `creatureRolls.ts` and `statBlocks.tsx` | What only the page has: labels, tint, credits, starting sheets, roll modes, conditions, the cone and diagonal rules, the creature model, and which sheet, rolls and stat block to draw |
| Its **sheet** | The schema (the server entry's), the type in `frontend/src/types/game-systems/`, and the view and the editor in `frontend/src/components/character-sheets/{system}/` | What a character of the system records, and how it is read and edited |

**The rules.** `utils/rules/systemRules.ts` lists the systems (`BUILT_IN_SYSTEM_IDS`) and gives one set of answers for each, and one for a character or campaign with no system. `systemRules(gameSystem)` answers a missing value, or one it does not know, as it answers no system, so asking never throws. The two projects share no package, so the file exists in both and a parity test in the backend suite fails when the copies differ.

**The server entry.** Each system's entry in `backend/src/game-systems/registry.ts` carries its rules and adds the schema and the starter templates. Server code that needs one of these asks `systemEntry(gameSystem)`, which answers a missing or unknown value with the entry of no system: the Flexible schema, no templates, no conversion.

**The browser entry.** The frontend has a registry of its own, `frontend/src/game-systems/registry.ts`, with the same `systemEntry(gameSystem)` and the same answer for no system. Its entries hold what only the page has: the system's label, short label, description and badge tint, its credits, the starting sheets New Character lists, its roll modes, the heading over a character's rolls, the conditions and effects the token editor lists, the shape of its cones, the diagonal rule a map's settings name as its default, how its creatures' numbers are written, and how a template's sheet becomes a new character's. `constants/game-systems.ts` builds its labels, tints and options from the entries. The registry is loaded with the sign-in page, so what takes more code sits in files beside it, each holding one answer for every system: the rolls of a sheet in `sheetRolls.ts`, the sheet the character page draws in `sheetPages.tsx`, the sheets the two windows draw in `sheetWindows.tsx`, the rolls of a creature's stat block in `creatureRolls.ts`, and the stat block a creature is shown in, in `statBlocks.tsx`. A value the page does not know is answered as no system; the places that show it as **Unsupported system** ask `isKnownSystem` first.

**What holds a new system to all of it.** Two things, which is why this guide lists no code point one by one:

- **The build fails until every answer is given.** Listing the value in `BUILT_IN_SYSTEM_IDS` breaks both builds until the system has its rules in `systemRules.ts`, its entry in the server's registry, and, once the frontend's enum has the value, its entry in the browser's registry and its line in each of the five files beside it. The entry types have no optional member: an answer a system does not have is written as `null`, `false` or an empty list. The backend build also fails in three places in the tests that are typed by game system: `__tests__/helpers/openContentNames.ts`, and `RULES_ELEMENTS` and `SYSTEM_NAMES` in `exampleContent.test.ts`.
- **A test fails when any other file names the system.** `describe('a game system is named only by its registry')` in `backend/src/__tests__/keepInStep.test.ts` reads every source file of both projects and fails for one that writes a system's identifier unless the file is in its `ALLOWED` list: the two `game-systems/` folders, `systemRules.ts`, the `legacy/` folders, a file whose name begins with the system's (`fantasyD20-templates.ts`, `HorrorD100StatBlockView.tsx`), a system's sheet folder under `components/character-sheets/`, the frontend's `types/gameSystem.ts` and `types/game-systems/index.ts`, and the bundled creatures in `services/creatureSeed.ts`. The same test fails when anything on the server but the registry imports `legacy/sheetConversion.ts`. So code that needs to know something new about a system adds a member to the entry type, which every system and the entry of no system then have to answer.

### Design principle: almost everything is optional

Players fill out sheets incrementally — someone may save a character with just a name. **Make the vast majority of fields optional in your Zod schema.** Require only what genuinely identifies the character (usually just the name). This is why the existing schemas are permissive; match that.

### Limits on every sheet

A sheet is shown to the whole table, so the schemas hold it to sizes a page can draw. The numbers live in `backend/src/validators/game-systems/sheetLimits.ts`, copied byte for byte as `frontend/src/constants/sheetLimits.ts` so the editors stop each box at the same place (`keepInStep.test.ts` fails when the two differ). Use them in a new system's schema and editor; do not write the numbers again.

| Limit | Constant | Where |
|---|---|---|
| The character's own name on the sheet: at most 200 characters, the `name` column's limit, since a save copies it there | `SHEET_NAME_MAX` | `sheetCharacterNameSchema` in `sheetText.ts`, used by every system's name field; the editors' name boxes stop there |
| Any other one-line text: at most 1,000 characters | `SHEET_SHORT_TEXT_MAX` | `sheetShortTextSchema` in `sheetText.ts` |
| Text that holds paragraphs (notes, descriptions, backstory, personality, a feature, which an older sheet may hold as one long line): at most 100,000 characters | `SHEET_LONG_TEXT_MAX` | `sheetLongTextSchema` in `sheetText.ts` |
| The name in Allies & Organizations (5E and Fantasy d20): the paragraph limit, since a sheet written before 1.3.0 had its whole allies paragraph moved into it | `SHEET_LONG_TEXT_MAX` | `alliesAndOrganizations.schema.ts`, imported by both schemas |
| A list on a 5E, Fantasy d20 or Horror d100 sheet (inventory or possessions, attacks, strikes or weapons, spells, cantrips, conditions, hit dice, features, feats, languages, contacts and the rest): at most 500 entries, five times what the longest real list holds | `SHEET_LIST_MAX` | `sheetList` in `sheetLists.ts`; `listLimits.test.ts` walks every system's schema and fails on a list without a maximum. The editor turns each add button off at the limit and says why (`ListLimitNote`); a comma-separated box (`ListField`, the cantrips box) turns away the entry that would pass it |
| Entries in a list inside one row (the traits of one Fantasy d20 strike): at most 50, because it multiplies by the rows around it | `SHEET_ROW_TAGS_MAX` | `fantasyD20.schema.ts`; the strike's traits box turns away the 51st |
| 5E: skills of the player's own, at most 30; further damage lines on one attack, at most 10 | `FIFTH_EDITION_CUSTOM_SKILLS_MAX`, `FIFTH_EDITION_ATTACK_DAMAGE_ROLLS_MAX` | `fifthEdition.schema.ts`; the editor's **+ Add Skill** and **+ Add Damage Roll** stop there, as above |
| 5E short fields: a proficiency box 2,000 characters; a skill's own name, a further damage line's label and its dice, and an attack's property 60; a hit die 50; a damage type 40 | `FIFTH_EDITION_PROFICIENCY_BOX_MAX`, `FIFTH_EDITION_CUSTOM_SKILL_NAME_MAX`, `FIFTH_EDITION_DAMAGE_ROLL_TEXT_MAX`, `FIFTH_EDITION_WEAPON_PROPERTY_LENGTH_MAX`, `FIFTH_EDITION_HIT_DIE_MAX`, `FIFTH_EDITION_DAMAGE_TYPE_MAX` | `fifthEdition.schema.ts`; the editor's boxes stop there |
| 5E and Fantasy d20 ability score: 1 to 30, and its modifier -5 to +10, worked out from those two scores | `SHEET_ABILITY_SCORE_MIN`, `SHEET_ABILITY_SCORE_MAX`, `SHEET_ABILITY_MODIFIER_MIN`, `SHEET_ABILITY_MODIFIER_MAX` | `abilityScoreSchema` in `fifthEdition.schema.ts` and `fantasyD20.schema.ts`; the editors' score boxes clamp to the range when left |
| Fantasy d20 item bonus (saving throws, Perception, skills, lore skills, armor class, strikes, spell attack and spell DC): -30 to +30. In the rules they run from +4 down to -2 | `FANTASY_D20_ITEM_BONUS_MIN`, `FANTASY_D20_ITEM_BONUS_MAX` | `itemBonusSchema` in `fantasyD20.schema.ts`; the editor's boxes clamp to the range when left |
| 5E and Fantasy d20 spell slots of one rank or level: 0 to 20 for the total and for the used count, and no more used than the total | `SPELL_SLOTS_MAX` | `fifthEdition.schema.ts` and `fantasyD20.schema.ts`; the 5E editor clamps a stored sheet's slots when it opens and on save, and the Spells tab writes a larger stored total as a count; the Fantasy d20 editor's boxes stop at 20, and it brings the used count within the total when a sheet opens and when the total is lowered |
| 5E manual bonuses (initiative, passive Perception, the two spellcasting adjustments): -30 to +30 | `MIN_BONUS_OVERRIDE`, `MAX_BONUS_OVERRIDE` in `utils/rules/fifthEdition.ts` | `fifthEdition.schema.ts`; the 5E editor stops its boxes there and brings a stored or read-back value within the range when it opens |
| Horror d100 ratings (each characteristic, each skill's rating, MOV, an armour value, a weapon's skill rating): whole numbers from 0 to 999. A rating is whatever the player writes, below a skill's base chance too | `HORROR_D100_VALUE_MAX` | `horrorD100Sheet.schema.ts` |
| Horror d100 Firearm and own skills lists: 503 and 504 entries. A sheet converted from the shape before 1.7.0 can hold up to 500 firearms of the player's own beside the three firearms the sheet before 1.7.0 listed, and up to 500 skills of the player's own beside the four the conversion moves to own skills, and must still save | `HORROR_D100_FIREARM_LIST_MAX`, `HORROR_D100_OWN_SKILL_LIST_MAX` | `horrorD100Sheet.schema.ts` |
| Horror d100 conversion record (`converted`): no limit but the body's. A conversion of a sheet from the shape before 1.7.0 writes it, and a request may carry one only when it creates a character (a character file exported from 1.7.0); every save keeps the stored one, and a template takes none from a request, while one an older version stored keeps the record of its own conversion (`backend/src/legacy/sheetConversion.ts`), so the length and count walks leave it out | none | `horrorD100Sheet.schema.ts` |

A sheet stored before a limit existed still loads, with every entry; its next save is refused, with the path of each field over a limit in `validationErrors`, until the list is shortened. The two sheet editors, the Character Editor page and the editor that opens over a sheet at the table or on the Characters page, turn that into one message through `refusedSaveMessage` in `frontend/src/utils/sheetSaveRefusal.ts`: "Not saved." and the first five fields with their reasons, then a count of the rest. Each path is put into words (`stats.strength.modifier` reads "Strength modifier", `hitDice.0.remaining` "Hit dice 1 remaining"), and a number's bound from the schema as "Can be at most 10" or "Must be at least 1".

### A field only the GM sees: GM's Notes

A sheet is read by the whole table, its player included, so a field meant for the GM alone has to be withheld by the server, never just hidden on the page. Horror d100 has one: the top-level `notes`, shown as **GM's Notes**. A system's rules name each such field in `gmOnlyFields` (`utils/rules/systemRules.ts`), as a top-level key of the sheet, and `backend/src/utils/gmNotes.ts` applies these rules to every key listed there:

- **Reading.** Only the GM of the character's campaign is sent it, on `GET /api/characters/:id`, every save's reply and every `character.updated` event (the character list, `GET /api/characters`, carries no sheets). The GM of a Horror d100 character is always sent it, as an empty string when nothing is written, and the editor offers the box exactly when the field arrives; anyone else, the character's owner included, never gets the key.
- **Writing.** Only the GM can change it. A save by anyone else (the owner, a script) keeps the stored value, whatever it sent for the field. A character created by anyone but the GM of the campaign it is created in is stored without it.
- **Moving.** A character entering a campaign it was not in (assigned to another campaign, or brought in when its owner accepts an invitation) loses it, and so does a copy. The notes were the last campaign's GM's, and a player who moved their character into a campaign they run would otherwise be its GM and read them.
- **Templates.** A template is read by every user, so publishing or saving one stores it without the field, whoever saves it, the GM and a template editor included. A template also never keeps the sheet's `playerName`: a character made from it is given its own owner's.

The notes stay inside the stored sheet, so an instance backup keeps them. A campaign export carries no character sheets at all, and a character's JSON export, made from `GET /api/characters/:id`, holds the notes only when the person exporting is the character's GM. To give another system such a field, name it in that system's `gmOnlyFields`; every route already goes through the helpers, which handle every key a system lists. In a system CozyVTT ships, such a field is text: its GM is sent an empty string for one not yet written. A key is one the sheet holds itself: a name every object answers to, such as `constructor`, is a key only where the sheet has it.

A [package's entry](#a-packages-registry-entry) lists every stored part marked `gmOnly`, of any kind (a text, a resource, a table), and the same rules apply to each, and to each value of the sheet's `retired` record marked `gmOnly` ([below](#what-a-package-characters-sheet-stores)): `sheetWithoutGmNotes` takes such values out of the record, so they are filtered, cleared and left out with the parts, and a save keeps the whole record as stored. Its GM is sent the sheet as stored, with nothing written in for a part not yet filled in: the package describes what an empty part is. Nothing the table reads of a package character reads such a part (the name field, hit points, initiative, and the rolls and formulas of the parts everyone sees: the reader refuses a package where one does), so the roster's hit points, `character.hp.updated`, `initiative.state` and the dice log carry none of them, and a roll of one is sent as a secret roll. A GM-only computed field is not stored, so the server has nothing of it to withhold: the page works it out for the GM alone, from the sheet and the package every reader holds, so one that reads only open parts is kept from players by the page alone. `routes/__tests__/packageGmOnlyAtTheTable.e2e.test.ts` reads each of these as the GM, the owner, another player, a spectator and someone signed out.

**A system the registry does not hold.** A row names an installed system, and the registry answers for no system, the systems CozyVTT ships and each installed package it could load (`systemIsHeld` in `registry.ts`; [how packages are loaded](#how-installed-packages-are-loaded)). For any other, a package whose stored definition could not be read, nothing says which keys are the GM's and no schema checks a sheet, so the row is closed (`sheetUnavailable` in `gmNotes.ts`):

| What | Answer |
|---|---|
| Reading a character (`GET /api/characters/:id`, a save's reply, `character.updated`) | The GM of its campaign is sent the sheet as stored; anyone else, the owner included, an empty sheet |
| Reading a template | An empty sheet, for everyone |
| Saving a sheet, by anyone, the GM included; creating a character into a campaign of that system; `GET /api/characters/:id/validate`; copying | Refused with `503` and `GAME_SYSTEM_NOT_AVAILABLE`; nothing is written |
| Assigning to a campaign, or accepting an invitation with the character | Refused the same way: entering a campaign clears the last GM's keys, which cannot be told |
| Taking it out of its campaign; a save of the name or picture alone | Works; the sheet is left as it is |
| `character.hp.update`, `character.hp.temporary`, `character.hitdice.spend` | An `error` event with the same message; nothing is written |
| The roster's hit points and initiative | None: the registry gives no hit point or initiative rule for it |

### Flexible sheets

A character or template with no game system has a **Flexible** sheet: a list of sections the player lays out. It has no enum value and no per-system files, but it is checked like the others, by `backend/src/validators/game-systems/flexible.schema.ts`, on create, update, template publish and template update (character import goes through create). The sheet must be an object, and each section's `type` decides the list its page reads:

| `type` | Holds | Limits |
|---|---|---|
| `stats` | `fields`: `{ id, name, value, modifier? }` | at most 200; `name` up to 200 characters; `value` and `modifier` numbers |
| `list` | `items`: `{ id, text, checked? }` | at most 1,000; `text` up to 1,000 characters |
| `text` | `value` | up to 100,000 characters |
| `table` | `columns`: `{ id, name, width? }`; `rows`: `{ id, cells }` | at most 50 columns and 1,000 rows; `cells` maps a column id to text of up to 1,000 characters |

Every section also has an `id` (1 to 100 characters), a `title` (up to 200) and an optional `collapsed`; a sheet holds at most 100 sections. Keys beside `sections` are stored as sent, since an import or a program may keep its own there and the editor sends them back, except `converted`: the record the server writes on a sheet it converted from a removed package ([below](#when-a-package-is-removed)), which a new character or template never takes from a request and a save keeps as stored (`flexibleWithoutRecord`, `flexibleKeepingRecord` in `backend/src/game-systems/packageConversion.ts`). A sheet stored before these checks still loads, and its next save is checked. On the page, `initializeFlexibleData` (`frontend/src/components/character-sheets/flexible/utils/section-helpers.ts`) puts each stored section into the shape its type reads before the view or the editor sees it: a section of an unknown type is left out, a missing list is empty, and a value that is not text is shown as text or as nothing, so an old malformed sheet opens and can be saved in the checked shape.

---

## Creature and NPC stat blocks

**Creatures are a separate pipeline from characters, and the steps below do not
cover them.** A player character is a `Character` row with a per-system JSON blob
validated by a per-system Zod schema. A creature is a `CreatureTemplate` row (or
a `TokenTemplate`, or a token embedded in `Map.tokens`) holding an
**`NpcStatBlock`** — one shared shape used by every system, with system-specific
fields left optional.

That difference is deliberate. Character sheets differ wildly between systems, so
each gets its own type. Monsters mostly need the same handful of things — a
defence number, hit points, some attacks — so they share a shape and branch only
where the rules genuinely diverge.

### The shared shape

`NpcStatBlock` is declared in `frontend/src/types/index.ts` and validated by
`backend/src/validators/statBlock.ts`. There is **no per-system creature type**.

| Field | Meaning |
|---|---|
| `ac`, `hpMax`, `speed`, `senses`, `languages` | Shared by every system |
| `abilities` | Ability **scores** (5E's model) |
| `attributeModifiers` | Ability **modifiers**, for systems that print modifiers instead |
| `challengeRating` | 5E's creature rating |
| `level` | Creature level, for systems that rate by level instead |
| `savingThrows`, `skills` | `Record<string, number>` of **final totals** — the value that gets rolled |
| `proficiencies` | Optional metadata saying *why* each total is what it is |
| `gameSystem` | Which system this block is written for; it sets the bounds on `abilities` and `skills` |
| `values` | A package creature's parts by id, kept only on a block that names a package with a `creatures` block ([below](#what-a-package-creatures-stat-block-stores)) |

**Totals are the storage format and are not changing.** They are what the roll
picker, the viewer, campaign export and the SRD importer all read. Proficiency
metadata sits *alongside* them, so a stat block written before it existed still
works: absent metadata means "take the totals as given".

### Derived versus printed — the important decision

Whether a creature's save and skill numbers can be *computed* is a per-system
question, and getting it wrong invents numbers the designers never intended.

- **5E derives.** A monster's proficiency bonus comes from its Challenge
  Rating on the same curve a character's comes from level, and a save or skill is
  ability modifier + proficiency (doubled for expertise). The maths lives in
  `frontend/src/utils/rules/fifthEdition.ts` (duplicated at
  `backend/src/utils/rules/fifthEdition.ts`; a parity test fails on drift). The editor
  is `npc-stat-blocks/ProficiencyEditor.tsx`.
- **Fantasy d20 does not derive *creature* stat blocks.** Its stat blocks print final modifiers
  because the game's creature guidance builds creatures from benchmarks by
  level, not from level, proficiency rank and attribute. The printed number
  *is* the rule.
  `npc-stat-blocks/FantasyD20ProficiencyEditor.tsx` therefore stores what the GM types
  and computes nothing; `fantasyD20StatBlock.ts` adds only a loose plausibility warning
  to catch typos, explicitly not a rules check.

  **Player characters are different.** A Fantasy d20 character sheet records the parts
  — proficiency rank, item bonus, Dex cap, key attribute — so Armor Class, Class
  DC, saving throws, Perception, skills (a check penalty always a penalty),
  initiative, spell attack and spell DC *are* derivable (one spellcasting rank
  for both, each its own item bonus), and `rules/fantasyD20.ts` derives them
  for the editor, the read-only sheet, the roll menu and the server's
  initiative roll alike,
  with the Bulk an inventory and purse carry (ten light items or a thousand
  coins to 1 Bulk, the rest rounded down) and its limits.
  The distinction is where the number comes from: a creature's is printed in
  its stat block, a character's is built from their own sheet.
- **Horror d100 has no equivalent.** A percentile system has neither ability
  modifiers nor a proficiency bonus, so there is nothing to derive. A creature
  rolls as a character does: 1d100 against each characteristic at five times
  its value and against each skill at its value (`horrorD100NpcRolls`), each
  written as a character's roll is (`utils/horrorD100RollText.ts`). Its
  damage is each expression its actions write, kept whole where the dice
  roller takes it (`extractDamageExpressions`), with no damage bonus added.
  The creature editors give its creatures no rating and store their scores
  and skills as typed (`creatureModel` in `npc-stat-blocks/creatureModel.ts`).
  A rating stored before is kept and shown nowhere: the Creature Library's
  list and the system's own stat block leave it out.
  A stat block whose `gameSystem` is `HORROR_D100` takes
  characteristics up to 999 and skills up to 999; every other one keeps
  5E's scores of 0 to 30 and skills of -50 to 50, and saves stay at -50 to
  50 in every system (`statBlockNumberBounds` in `validators/statBlockLimits.ts`,
  the same file as `frontend/src/constants/statBlockLimits.ts`). The editors
  name a stat block for the system it is read as when they change it
  (`statBlockEditing`, from `statBlockReading`), so a 5E creature edited
  in a Horror d100 campaign stays 5E. SIZ and EDU still have no slot (a known
  issue).

  **A derived base is not a derived value.** On a Horror d100 sheet, twice
  DEX is Dodge's *base chance*, and skill points and experience raise the
  skill like any other. The sheet stores only the rating, `skills.dodge.value`,
  which is the player's: it can be set anywhere from 0 up, below the base
  chance too, and opening a sheet never changes it. The Skills tab works the
  base chance out to show beside it. When DEX changes in the editor, Dodge
  moves by as much as its base chance moved, so the points put into it stay;
  Gaming (INT plus POW) and Language (Own) (five times INT, or EDU if higher)
  do the same. What the open d100 rules work out and the player does not type
  follows its source as that is edited: maximum hit points and power points,
  keeping the damage taken and the points spent, and maximum Sanity, from
  Knowledge (Blasphemous Lore). A stored skill moves with its base chance
  only where the sheet already had the characteristic that base comes from. The damage modifier, the major wound level and
  the experience bonus are not stored at all, and are worked out wherever they
  are shown. The rules are in `rules/horrorD100.ts` (the characteristic rolls,
  the derived attributes, and every skill with its base chance in
  `HORROR_D100_FIXED_SKILLS` and `HORROR_D100_SPECIALISED_SKILLS`;
  `horrorD100NewSkills` fills both the blank template and a sheet stored
  without skills), mirrored in both projects like the other rules modules.
  What the editor does as a sheet opens and as a characteristic or a skill
  changes is in `components/character-sheets/horror-d100/sheetForm.ts`. The
  read-only sheet shows a sheet as it is stored, as the roster card, the
  token's bar and the roll menu read it. A sheet stored without hit points or
  skills shows none: one a program made through the API, a character file
  imported as it is, or the minimal example file
  (`Examples/horror_d100_character_minimal.json`), which holds only the four
  required fields. **Edit** and **Save** fills them in from the
  characteristics. The editor invents nothing on the way: it holds the sheet
  as stored, shows each missing block worked out (`withHorrorD100MissingBlocks`)
  only once the characteristics that block needs are there, and stores it
  with the save. A characteristic the sheet lacks (the conversion of an older
  sheet that held none stores none) is an empty box, never 0, and Save names
  the missing ones and sends nothing until they are typed.
- **An installed package's creatures are none of these.** They keep the parts
  its `creatures` block lays out, under `values` (the `'package'` model; see
  [What a package creature's stat block stores](#what-a-package-creatures-stat-block-stores)).

**Where a number is derived, give it a manual bonus alongside.** The 5E sheet
derives initiative, passive Perception, spell save DC and spell attack, and each
carries an "other bonus" box. Deriving without one is a trap: a feat or an item
adjusts the total without changing either input, and the player is then left with
no way to record a character they legitimately have. Spell save DC and spell
attack get **separate** boxes, because items exist that raise the attack roll
and not the DC.

The eighteen skills and six saving throws follow the same rule. Each entry
stores its total as `bonus` and an optional `otherBonus` for what the maths
cannot know: Jack of All Trades, Aura of Protection, a Ring of Protection. The
editor keeps `bonus` equal to ability modifier, plus proficiency (doubled for a
skill with expertise, never for a save), plus `otherBonus`. The view and the
roll picker work the total out the same way, through `fifthEditionSkillBonus` and
`fifthEditionSaveBonus` in `rules/fifthEdition.ts`.

**Adding a derived field to existing sheets: read the old total back once.** A
sheet saved before `otherBonus` existed holds only a total, and that total is
what it has always rolled. Deriving over it would silently take away whatever it
included. So the editor, once as it opens and on the sheet as stored, records
`stored − derived` as the other bonus wherever the two differ
(`fifthEditionBackfilledSkillOtherBonus`, `fifthEditionBackfilledSaveOtherBonus`), and until
then the view and the dice use the stored total. Doing it once matters: reading
back a total the editor had itself just worked out from a changed score would
turn the change into a bonus. The initiative bonus was converted the same way.

**Do not let the templates seed a derived number.** They shipped spell save DC 8
and attack +0 — the base with nothing added, which no character can legitimately
have. The formulas live in `rules/fifthEdition.ts` alongside the rest of the 5E maths.

**The same pattern extends to skills a player invents.** A 5E sheet can carry
skills of its own beyond the standard eighteen — a tool proficiency, a homebrew
skill — and each records the ability it uses plus proficiency or expertise
rather than a typed total, so the bonus follows the character as their scores
and level change. `fifthEditionCustomSkillBonus` in `rules/fifthEdition.ts` computes it and it
carries an "other bonus" box for the same reason the others do. If you are
adding a system where players routinely track something the sheet does not
enumerate, this is the shape to copy: store the inputs, derive the total, and
leave one box for what the maths cannot know.

### Initiative — not every system rolls

The same per-system care applies to initiative, and it is the clearest example of
why forcing one shape onto every system produces wrong numbers. The maths lives
in `frontend/src/utils/rules/initiative.ts` (duplicated at
`backend/src/utils/rules/initiative.ts`; the parity test in
`backend/src/utils/rules/__tests__/fifthEdition.test.ts` fails on drift). Each
system's rules in `utils/rules/systemRules.ts`, duplicated the same way and held
by the same test, reach it as `characterInitiative` and `statBlockInitiative`,
which is how the server asks.

| System | Rule | Shape |
|---|---|---|
| **5E** | `d20 +` Dexterity modifier `+ initiativeBonus`; `2d20kh1` in place of the d20 when `initiativeAdvantage` is true, unless the sheet records disadvantage (below) | `roll` |
| **Fantasy d20** | `d20 +` the stat named by `initiative.usedStat` — Perception by default, or a skill the GM calls for | `roll` |
| **Horror d100** | **No roll.** Combatants are ranked in DEX order, highest first | `fixed` |
| An installed package | What its `table.initiative` says: its roll with the sheet's numbers, a field's number, or nothing; `packageInitiative` in `utils/rules/packageInitiative.ts`, duplicated the same way and held by `keepInStep.test.ts`, which the package's entry gives as `characterInitiative` ([below](#what-the-server-does-for-a-package-character)) | `roll`, `fixed` or `null` |
| Flexible / unknown | Nothing to derive | `null` — caller falls back to `1d20` |

Two consequences worth understanding before changing this code:

- **The return type admits a non-roll** (`{ kind: 'fixed', value }`) precisely
  because Horror d100 has no initiative die. An earlier version returned only
  a dice expression, which forced someone to invent a `1d10 + DEX/5` roll for Horror d100
  that appears nowhere in the rulebook. If a system does not roll, say so in the
  type rather than fabricating dice.
- **The server resolves it, not the client** — see
  `backend/src/websocket/handlers/initiative.ts`. It is the only side holding the
  character sheet, and a `fixed` result cannot be expressed as a dice expression
  a client could send. For a combatant nothing can be derived for, the GM's
  client may send an `expression`; a player's is ignored and `1d20` is rolled.
  The frontend uses the same module purely to *display* what will happen.

5E's `initiativeBonus` is a single manual field covering everything that is
not Dexterity — a feat's flat +5, Jack of All Trades, Remarkable Athlete,
subclasses that swap the ability. Those are too open-ended to enumerate, and
inventing a toggle per feature would be the same mistake as inventing Horror d100's dice.

Advantage is one box, `initiativeAdvantage`: whatever grants it, the roll is the
same, two d20s keeping the higher. `fifthEditionInitiativeAdvantage` reads it. Advantage and disadvantage together cancel to one d20, so the box gives
way when the sheet records something that always gives disadvantage on an ability
check, as initiative is a Dexterity check: an `exhaustionLevel` of 1 or more, or a
condition in `FIFTH_EDITION_CHECK_DISADVANTAGE_CONDITIONS` (`poisoned`, and `exhausted`,
which a sheet saved before exhaustion had levels can still hold), matched in any
letter case. Frightened is not
in that list, since it applies only while the source of the fear is in sight. These
give no disadvantage of their own: no roll from a sheet applies them, so they only
cancel a box the player ticked. `keepInStep.test.ts` checks that the condition
names are in the shared 5E condition list (`FIFTH_EDITION_CONDITIONS`).

### Hit points: damage, healing and temporary hit points

The rules live in `frontend/src/utils/rules/hitPoints.ts` (duplicated at
`backend/src/utils/rules/hitPoints.ts`; the parity test in
`backend/src/utils/rules/__tests__/hitPoints.test.ts` fails on drift). Which
sheet field holds a system's hit points, whether it has temporary ones and
whether current hit points stop at 0 is in its rules in
`utils/rules/systemRules.ts`, duplicated the same way and compared in
`fifthEdition.test.ts`; the server's damage, healing and temporary hit point
handlers read them there. The
server applies them to a character's sheet (the roster's damage buttons,
`character.hp.temporary`) and the token editor and the token menu to a
creature's token. Checked against the SRD 5.1 and the Fantasy d20 rules.

| System | Damage | Healing | Temporary hit points granted to a creature that has some |
|---|---|---|---|
| **5E** | Off temporary hit points first, the rest off current | Current only, up to the maximum | Never added together: the creature keeps the ones it has or takes the new ones (`grantTemporaryHitPoints`), so **Temporary HP...** offers **Keep N** and **Take M** |
| **Fantasy d20** | As 5E | As 5E | As 5E: temporary hit points come from one source at a time |
| **Horror d100** | Off current | Current only | None to grant: the open d100 rules give a character no temporary hit points, so the sheet keeps no pool, **Temporary HP...** is not offered, and Edit Token shows a creature no **Temp HP** box unless its token already holds some (`creatureTemporaryHpShown` in `frontend/src/utils/temporaryHp.ts`). Damage takes current hit points below 0, which the rules keep track of; healing stops at the maximum |
| Installed package | As 5E, on the resource `table.hitPoints` names | As 5E, up to the maximum the package gives, works out or the sheet stores | As 5E where the resource has temporary points; otherwise none to grant, **Temporary HP...** is not offered, and Edit Token shows a creature no **Temp HP** box unless its token already holds some (`creatureTemporaryHpShown`). On a creature's token both follow the campaign's package (`tokenTemporaryHp` in `frontend/src/utils/temporaryHp.ts`) |
| Flexible / unknown | As 5E on a token | As 5E on a token | No rule to follow: **Temporary HP...** is not offered |

A grant gives 1 to 99,999 (`MAX_TEMPORARY_HIT_POINTS`, which also bounds a
token's temporary hit points). Keeping the ones a creature has changes nothing,
so only taking the new ones is sent.

### Where creature code branches on system

Eight places, and every system answers in each. The two creature forms are plain conditionals on the model the system's entry in `frontend/src/game-systems/registry.ts` gives as `creatureModel`; the stat block shown and the rolls offered are in files beside the registry, one answer for every system; initiative is in the system's rules; the roll modes, the conditions and the cone are answers of the entry:

| Location | What it decides |
|---|---|
| `npc-stat-blocks/StatBlockEditor.tsx` | CR vs Level, scores vs modifiers, which saves and skills editor, by `creatureModel` (`npc-stat-blocks/creatureModel.ts`, which reads the entry's `creatureModel`) of the system the stat block is read as (`statBlockEditing`, a thin reader of `statBlockReading`): 5E's derived one, Fantasy d20's printed one, skills typed and no rating for Horror d100, or `PackageStatBlockEditor.tsx` for an installed package whose creatures the page holds. A stat block naming none, in a campaign with no system or of a package, gets 5E's and stays unnamed, and one naming a package the page does not hold is shown read-only |
| `CreatureLibrary.tsx` (`CreatureForm`) | The Creature Library's own creature form: the same choices as `StatBlockEditor` |
| `game-systems/statBlocks.tsx` (`renderStatBlock`), which `npc-stat-blocks/StatBlockViewer.tsx` draws | Which read-only stat block renderer, by `statBlockReading` (`game-systems/statBlockSystem.ts`, the one decision every creature screen asks; the server's `statBlockEntry` in `backend/src/game-systems/registry.ts` follows the same rule, held to it by the table in `frontend/src/test/fixtures/statBlockReadings.json`, the same file as `backend/src/game-systems/__tests__/fixtures/statBlockReadings.json`): the system's own where the label or a built-in campaign names it; `GenericStatBlock` where nothing names one (an unlabelled block in a campaign with no system or of a package); `PackageStatBlockView` for a package's creature, which draws the block's sections with the package sheet's `GroupSection` and `TableSection` and rolls through the host's `onRoll` (Edit Token's); and, for a package the page does not hold, `PackageStatBlockNotice`, which fetches the definition (`useInstalledSystem`) and shows a notice, the lists and the notes, never the envelope's numbers |
| `game-systems/creatureRolls.ts` (`creatureRolls`), which `buildNpcRolls` in `utils/npcRolls.ts` and the Roll picker ask with the stat block's `statBlockReading` | What can be rolled. A stat block nothing names a system for (unlabelled in a campaign with no system or of a package) is given the rolls of the system the no-system entry names as `creatureSystem`, which is 5E, and offered d20 rolls; `HORROR_D100` gives 1d100 rolls against each characteristic at five times its value and each skill at its value, written by `utils/horrorD100RollText.ts` exactly as a Horror d100 character's rolls are, and its actions' damage. The picker heads the first group with the `abilitiesTitle` of `creatureRollEntry`, the entry whose rolls these are. An installed package with a `creatures` block gives its creature's rolls, `packageCharacterRolls` over `creatureSheetDefinition` and the entry's `creatureSheet`, from the stat block's `values`, in `groups` the picker lists under the sections' titles, for a stat block labelled with it; a package the page does not hold gives none |
| The entry's `rollModes`, read by `utils/rollModes.ts` and by `creatureRollModes` in `game-systems/creatureRolls.ts` | Advantage-equivalent labels, and `null` where the system has none (the roll pickers and a character sheet's **Roll mode** and roll menu). A creature's roll modes are those of the system its stat block is read as (`statBlockReading`): an unlabelled block in a campaign with no system or of a package has the `creatureSystem`'s (5E's), a package's creature the package entry's, and one of a package the page does not hold none |
| The system's `statBlockInitiative` (`utils/rules/systemRules.ts`, and a package entry's), asked by the `initiative.roll` handler (through `creatureInitiativeIn` in `backend/src/game-systems/registry.ts`) of the entry `statBlockEntry` reads the stat block as, by the page's rule (above), except that an unlabelled block in a campaign with no system or of a value the server does not know rolls a plain d20, and so does every creature in a campaign with no system, a package's creature in a campaign not on that package, and a block whose entry's `statBlockScale` is not the campaign's; `statBlockReadings.json` holds every pair | A creature's initiative: 5E's from its Dexterity (`scoredStatBlockInitiative` in `utils/rules/initiative.ts`), Horror d100's its DEX with no roll, a package's from `creatures.initiative` over its values (`creatureInitiative`), a flat d20 in any other system |
| The entry's `conditions` and `effects`, read by `utils/conditions.ts` (`conditionsOffered`, `effectsOffered`) | The conditions the token editor lists; an empty list where the GM types their own |
| The entry's `coneRule`, read by `MapCanvas.tsx` | A cone template's shape: Fantasy d20's quarter circle, 5E's in every other system |

### Adding creature support for a new system

Optional: a system works without it, but its creatures are then handled as
5E's, d20 rolls included. See
[Creature support](#creature-support-optional).

> **Returning no roll options is a valid, correct outcome.** Offering a d20 roll
> for a d100 game is worse than offering nothing: the caller already falls back
> to a custom roll input that works for any system. Every system has an answer
> of its own in `creatureRolls.ts`, so a system that is not d20-based says so
> there.

---

## Reference systems

Copy from a system that's shaped like the one you're adding:

- **The schema and the templates ([The server entry](#the-server-entry)): copy Horror d100.** Files: `validators/game-systems/horrorD100Sheet.schema.ts`, `utils/character-templates/horrorD100-templates.ts`, and its entry in `game-systems/registry.ts`. It keeps hit points that go below 0 and ranks initiative without a roll, so for [The rules](#the-rules) copy 5E instead if your system rolls a d20.
- **The sheet ([The sheet](#the-sheet)): copy 5E, Fantasy d20 or Horror d100.** These are the complete sheets, each split into `…CharacterSheet.tsx` (mode switcher) + `…CharacterView.tsx` + `…CharacterEditor.tsx` + a `components/` folder.
- **The browser entry ([The browser entry](#the-browser-entry)): copy `frontend/src/game-systems/fifthEdition.ts`** for a system that rolls a d20, or `horrorD100.ts` for one that does not.

---

## Naming conventions

Each system has one name, written in the form the table gives for each kind of file and identifier. Pick one and use it **consistently**:

| Thing | Convention | Examples |
|-------|-----------|----------|
| Stored value / TS enum value | `SCREAMING_SNAKE` | `FIFTH_EDITION`, `HORROR_D100`: the values the database stores |
| Backend file stem | camelCase | `fifthEdition.ts`, `fantasyD20.ts`, `horrorD100.ts` |
| Character-data type | `PascalCase…CharacterData` | `FifthEditionCharacterData`, `FantasyD20CharacterData` |
| Zod schema const | `camelCase…CharacterDataSchema` | `fantasyD20CharacterDataSchema` |
| Frontend sheet folder | the file stem in kebab-case | `fifth-edition/`, `fantasy-d20/`, `horror-d100/` |
| A file that belongs to one system | its name begins with the file stem, in either case | `horrorD100-templates.ts`, `FantasyD20StatBlockView.tsx` |

> Keep your system's name the same in every file, and make the frontend folder name match the path `sheetPages.tsx` imports. A file that writes the system's identifier outside the registries has to be named for the system this way, or be in the system's sheet folder: the test of where a system is named allows those and no other ([Testing](#testing)).

This guide uses a running example system with id **`mySystem`**, folder **`my-system/`** and enum value **`MY_SYSTEM`**.

---

## Before any code

**Settle the game content.** Every condition in [Game content sources](#game-content-sources) is met before the first line is written. If one cannot be met, open an issue and stop.

**Agree the migration.** A new game system adds a row to a database table with a migration. Open an issue and agree it with the maintainer before you write it. The same goes for a new npm package, which also brings its licence entries ([CONTRIBUTING.md](CONTRIBUTING.md)).

---

## The stored value

The identifier is written in three places, which tests and the build hold equal: the list in the rules file, the frontend's enum, and the system's row in the database.

Until 1.7.0 the systems had other values; its migration renamed them, and `backend/src/legacy/gameSystemAliases.ts` reads the old ones wherever a request, archive or file still sends them. A new system needs no entry there.

### The list in the rules file

Add the value to `BUILT_IN_SYSTEM_IDS` in `utils/rules/systemRules.ts`, in both copies of that file. `backend/src/game-systems/index.ts` builds its `GameSystem` (each system under its own stored value, `GameSystem.MY_SYSTEM`) and `SUPPORTED_GAME_SYSTEMS` from that list, so the value reaches every backend file from there. The build then fails until the system has its rules ([The rules](#the-rules)) and its entry in the server's registry ([The server entry](#the-server-entry)). The request schemas take only those values. A stored row's system is text (`string | null`), so code that reads one asks `isSupportedGameSystem` before using it as one of the list, or asks `systemEntry` in `game-systems/registry.ts`, which answers a value it does not know as it answers no system.

### The row in the database

A campaign, a character, a character template and a creature each name their system in a `gameSystem` column, which holds the id of a row of `InstalledGameSystem` and refers to it: the database refuses a system that has no row, and refuses to delete a row while anything names it. So a new system needs its row, and a migration inserts it. `schema.prisma` does not change.

Make the migration's folder by hand, named with the time in UTC, and write its one statement:

```bash
cd backend
mkdir prisma/migrations/$(date -u +%Y%m%d%H%M%S)_add_my_system
```

```sql
-- prisma/migrations/<timestamp>_add_my_system/migration.sql
INSERT INTO "InstalledGameSystem" ("id", "builtIn", "updatedAt") VALUES
  ('MY_SYSTEM', true, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
```

`ON CONFLICT ... DO NOTHING` matters: the backend also inserts the row of any system in `BUILT_IN_SYSTEM_IDS` that has none before it listens (`ensureBuiltInSystems` in `src/services/builtInSystems.ts`), which is how a database laid out by `prisma db push`, such as the test database, gets its rows. `src/__tests__/installedGameSystemsMigration.test.ts` fails until the rows the migrations insert are exactly the systems the list holds.

An older release does not know the new system: it reads a character of it as one with no system. So going back to an older release once the system is in use means restoring a backup taken before the upgrade. Then:

- Check that the migrations and the schema still agree, as CI does. With `SHADOW_DATABASE_URL` set (see [Running Migrations](DEVELOPMENT.md#running-migrations)), this fails on any difference; `src/__tests__/migrationsMatchSchema.test.ts` runs the same check in the suite:

  ```bash
  npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code
  ```

- Describe the migration in `backend/DATABASE_MIGRATIONS.md`, including that going back means restoring a backup.
- Say under the changelog's **Upgrading** heading that there is a database change, made by itself on the first start.

### The frontend's enum

The frontend keeps its own copy of the types: its image is built from `frontend/` alone, so it cannot import the backend's. Add your value to the `GameSystem` enum in `frontend/src/types/gameSystem.ts`, the frontend's one copy (`types/index.ts` and `types/game-systems/index.ts` re-export it):

```typescript
export enum GameSystem {
  FIFTH_EDITION = 'FIFTH_EDITION',
  FANTASY_D20 = 'FANTASY_D20',
  HORROR_D100 = 'HORROR_D100',
  MY_SYSTEM = 'MY_SYSTEM',        // ← add
}
```

`backend/src/__tests__/keepInStep.test.ts` checks that it names exactly the values of `SUPPORTED_GAME_SYSTEMS`, in the same order. The frontend build then fails until the system has its sheet type ([The sheet](#the-sheet)) and its entry in the browser's registry ([The browser entry](#the-browser-entry)).

---

## The rules

Add the system to `BUILT_IN_RULES` in `utils/rules/systemRules.ts`. The file is the same in `backend/src/utils/rules/` and `frontend/src/utils/rules/`: edit both the same way, and the parity test in `backend/src/utils/rules/__tests__/fifthEdition.test.ts` fails on any difference. The build fails until every member is there. The server reads the rules through the system's registry entry; the page asks `systemRules(gameSystem)`.

| Member | What to give |
|---|---|
| `nameField` | The sheet field holding the character's own name, `characterName` in every system so far. Creating a character writes its name into that field, and saving the sheet copies the field back to the character's name |
| `gmOnlyFields` | The top-level sheet fields only the campaign's GM reads and writes, usually none; each one listed is kept to the GM, and in a system CozyVTT ships each is text ([GM's Notes](#a-field-only-the-gm-sees-gms-notes)) |
| `hitPoints` | Where the sheet keeps hit points and how they change, or `null` for a sheet that keeps none (below) |
| `hitPointMaximum` | The most hit points a sheet says its character has, or `null` when it says none. `hitPointsIn(field, temporary, stopsAtZero)` in the same file gives this and `hitPoints` together for a sheet that writes its maximum in the block |
| `hitDice` | Whether the sheet tracks hit dice a player spends |
| `statBlockScale` | `'standard'`, or `'percentile'` when its creatures' scores and skills are percentages |
| `characterInitiative`, `statBlockInitiative` | How initiative is settled from a sheet and from a stat block (below) |

A system without hit points or an initiative rule still works: its characters show no hit points and roll a flat `1d20` for initiative. Say so with `null`.

**Rules both projects need go in a module of their own.** A derived total or an initiative bonus that the server and the page both work out goes in `utils/rules/mySystem.ts`, written once and copied byte for byte to both `backend/src/utils/rules/` and `frontend/src/utils/rules/`. Add a parity test for it beside the others in `backend/src/utils/rules/__tests__/fifthEdition.test.ts`, which reads both files and fails on any difference. A file of this kind may import only other files that both projects hold, by the same relative path. The files below marked "two copies" follow the same rule.

**Initiative.** Write the system's rule as a function in `utils/rules/initiative.ts` (two copies) beside `fifthEditionCharacterInitiative`, returning `{ kind: 'roll', expression, label }` or `{ kind: 'fixed', value, label }` worked out from the sheet, and `null` when it is given no sheet ([Initiative](#initiative--not-every-system-rolls) explains when a system does not roll). Give it as `characterInitiative` in the system's rules; `resolveCharacterInitiative` asks them, and the server rolls what it returns. A system whose rule answers `null` has its characters roll `1d20`. `statBlockInitiative` is the same for a creature ([Creature support](#creature-support-optional)), and `() => null` until then.

**Hit points.** If the sheet keeps hit points:

- Give `hitPoints` in the system's rules: `field`, the top-level sheet key holding `{ maximum, current, temporary }`; `temporary`, whether the system has temporary hit points; and `stopsAtZero`, whether current hit points stop at 0. Write it as `...hitPointsIn('hp', true, true)`, which also gives `hitPointMaximum` as the block's `maximum`.
- `extractCharacterHp` in `utils/characterHp.ts` (two copies, in `backend/src/utils/` and `frontend/src/utils/`, compared by `backend/src/utils/__tests__/characterHp.test.ts`) takes the system's rules and reads the sheet's current and temporary hit points through `field` and `temporary`, and the maximum through `hitPointMaximum`. It feeds the roster cards, the HP bars on tokens and the `character.hp.updated` event, and reads none for a system whose rules say `hitPoints: null`. The server passes `systemEntry(gameSystem).rules`, which every entry carries.
- `applyHpDelta` in `backend/src/websocket/handlers/characters.ts`, which applies the roster's damage and healing, and `takeTemporaryHp` beside it read the sheet through the same rules, and refuse both for a system whose rules say `hitPoints: null`.
- `grantTemporaryHitPoints` in `utils/rules/hitPoints.ts` (two copies) takes the system's rules too and reads `temporary`. Where it is `false`, or the rules say `hitPoints: null`, **Temporary HP...** is not offered and the server refuses it.

Nothing in `characterHp.ts`, the handlers or `hitPoints.ts` changes for a new system. A sheet that keeps `hp` as 5E does (`{ current, maximum, temporary }`, as in the schema example below) gives the `hitPoints` 5E gives.

---

## The server entry

The entry in `backend/src/game-systems/registry.ts` names the system's schema and its starter templates, and answers for sheets an older version stored. Write the schema and the templates first; the entry does not compile without them.

### The schema

There is no separate backend type to write. The Zod schema decides what a sheet holds, and the backend takes its TypeScript type from it (`export type MySystemCharacterData = z.infer<typeof mySystemCharacterDataSchema>`), so the two cannot drift. Keep required fields minimal there; everything else optional.

Create `backend/src/validators/game-systems/mySystem.schema.ts`. This is the **real enforcement point**: it runs on every save.

```typescript
// backend/src/validators/game-systems/mySystem.schema.ts
import { z } from 'zod';
import { themeColorSchema } from './sheetChrome';
import { sheetList } from './sheetLists';
import {
  sheetCharacterNameSchema,
  sheetShortTextSchema as shortText,
  sheetLongTextSchema as longText,
} from './sheetText';

const mySystemSkillSchema = z.object({
  name: shortText.min(1),
  value: z.number().min(0).max(100).optional(),
  proficient: z.boolean().optional(),
});

export const mySystemCharacterDataSchema = z.object({
  themeColor: themeColorSchema,
  characterName: sheetCharacterNameSchema,
  playerName: shortText.optional(),

  stats: z.object({
    strength: z.number().int().optional(),
    dexterity: z.number().int().optional(),
  }).optional(),

  hp: z.object({
    current: z.number().int().optional(),
    maximum: z.number().int().min(0).optional(),
    temporary: z.number().int().min(0).optional(),
  }).optional(),

  skills: sheetList(mySystemSkillSchema).optional(),
  notes: longText.optional(),
});

export type MySystemCharacterData = z.infer<typeof mySystemCharacterDataSchema>;
```

> Every text field needs a length limit, from `sheetText.ts`: `sheetCharacterNameSchema` for the character's own name, `shortText` for a one-line box, `longText` for anything that holds paragraphs. Every list needs a count limit too: build it with `sheetList(entry)` from `sheetLists.ts`. `sheetTextLimits.test.ts` fails on a string without a limit, and `listLimits.test.ts` on a list without a maximum, in each schema in the list at the top of the file: add your schema to both lists, or neither checks it. In the editor, turn the list's add button off at the limit with `listIsFull` and `ListLimitNote` from `components/character-sheets/ListLimitNote.tsx`.
>
> Every system's schema starts with `themeColor: themeColorSchema` from `sheetChrome.ts`. The header colour the editor saves is not a game-system field, and the routes store the parsed sheet, so a key no schema declares does not survive a save.
>
> Match the permissiveness of the existing schemas: they are lenient on purpose, so partial and in-progress sheets save cleanly.
>
> Keep the schema's top-level keys indented two spaces, and close the object with `});` on a line of its own: `templateSchemaParity.test.ts` ([Starter templates](#starter-templates)) reads the keys from the source.

In `backend/src/validators/game-systems/index.ts`, import the schema and its type, and re-export both alongside the others.

### Starter templates

> **Two different things are called "templates".** This section is about the
> **hardcoded starter presets** compiled into the backend and served by
> `GET /api/characters/templates/:system/:name`. Separately, users publish
> **character templates** stored in the database (`CharacterTemplate`,
> `/api/character-templates`), browsable from the dashboard.
>
> Your system gets the user-published kind with no extra wiring once its sheet
> and its browser entry are done: that feature stores the same `data` blob a character does
> and edits it through `CharacterSheetRouter`, provided your sheet passes
> `allowTokenPicture` on to its editor ([The sheet](#the-sheet)). What it needs from this section
> is the blank template: publishing a template starts from
> `GET /api/characters/templates/<system>/blank`, so a system whose blank is
> missing or invalid cannot have templates created for it.

> **A template may only write fields the schema declares.** Every one of the
> original four had drifted: they seeded fields no reader knew about, so the
> data was stored and never shown. A 5E Fighter's Features tab was blank
> while "Second Wind" sat in the character's own row. The routes now store the
> schema's parsed sheet, and Zod drops a key the schema does not declare
> without complaint, so such a field is lost on the first save, silently. That
> is also why validating a template proves it is acceptable, not that it is
> complete.
>
> `templateSchemaParity.test.ts` compares each template's top-level keys
> against its schema and fails on any extra. It checks the systems in its
> `SYSTEMS` list, so add yours there, with the schema file and the text that
> opens the schema (`mySystemCharacterDataSchema = z.object({`). Run the suite
> after editing a template.

> **Spell a value the way the editor offers it.** A schema that takes any
> string accepts "str" as readily as "strength", but the editor compares with
> the values its own dropdowns hold. The Fantasy d20 templates abbreviated
> every attribute, so the editor found no modifier for them and the Level 1
> Fighter's Athletics was saved as +3 where the sheet said +6. The same test
> file now checks that each Fantasy d20 template names attributes,
> traditions and casting types as the editor does, and that its stored skill
> totals are the ones its own components give. The editor also accepts the
> short forms on load, through `fantasyD20AttributeName` in `rules/fantasyD20.ts`,
> so sheets made before the templates were corrected recover.

The template layer powers the "start from a preset" picker and the template API. Create `backend/src/utils/character-templates/mySystem-templates.ts` exporting **named `CharacterTemplate`s** plus two getter functions:

```typescript
// backend/src/utils/character-templates/mySystem-templates.ts
import { GameSystem } from '@prisma/client';
import type { CharacterTemplate } from './types';

export const mySystemBlankTemplate: CharacterTemplate = {
  name: 'Blank My System Character',
  description: 'A blank character sheet for My System',
  gameSystem: GameSystem.MY_SYSTEM,
  data: { characterName: 'New Character' /* …minimal defaults… */ },
};

export const mySystemExampleTemplate: CharacterTemplate = {
  name: 'Example Hero',
  description: 'A ready-made example character',
  gameSystem: GameSystem.MY_SYSTEM,
  data: { characterName: 'Example Hero' /* …fuller preset… */ },
};

export function getMySystemTemplates(): CharacterTemplate[] {
  return [mySystemBlankTemplate, mySystemExampleTemplate];
}

export function getMySystemTemplate(templateName?: string): CharacterTemplate {
  if (!templateName || templateName === 'blank') return mySystemBlankTemplate;
  if (templateName === 'example') return mySystemExampleTemplate;
  return mySystemBlankTemplate;
}
```

`CharacterTemplate`, in `types.ts` beside the template files, is `{ name, description, gameSystem, data }`. Then:

1. Name `getMySystemTemplate` and `getMySystemTemplates` as `templates` in the system's entry (below). **`getCharacterTemplate`** asks the entry, which is how `GET /api/characters/templates/MY_SYSTEM/blank` finds your blank sheet.
2. The template tests check every template the registry's entries give, through `backend/src/__tests__/helpers/builtInTemplates.ts`, so yours are checked once the entry names them.
3. Write the example in your own words. Name only rules elements (classes, ancestries, backgrounds, feats, features, spells, items, skills and their specialisations, professions, proficiencies, languages, conditions, and weapon properties or traits) that the system's open rules have, and invent every deity, place and person. Record each name in `backend/src/__tests__/helpers/openContentNames.ts` with where the open rules have it, and add your system to `RULES_ELEMENTS` in `utils/character-templates/__tests__/exampleContent.test.ts`, which says where your sheet stores those names. That test fails for a name not recorded, and holds the files in `Examples/` to the same list; the type check fails until both maps have your system.
4. List the presets in New Character: they are `starterPresets` in the system's entry in the browser's registry ([The browser entry](#the-browser-entry)), one `{ value, label, description }` per template, the blank one first, each `value` a name `getMySystemTemplate` matches (`blank`, `example`). `backend/src/__tests__/storedNames.test.ts` reads them there and fails for a name the server has no template of.

### The registry entry

In `backend/src/game-systems/registry.ts`, add `MySystemCharacterData` to the `SystemSheet` union and give the system its entry in `BUILT_IN`. The build fails until the entry is there, and the entry does not compile until the union has the type.

```typescript
// game-systems/registry.ts: the sheet type in the union, and the entry in BUILT_IN
export type SystemSheet = /* … | */ MySystemCharacterData;

MY_SYSTEM: {
  id: 'MY_SYSTEM',
  rules: systemRules('MY_SYSTEM'),      // The rules
  sheetSchema: mySystemCharacterDataSchema,
  templates: { get: getMySystemTemplate, all: getMySystemTemplates },
  sheetConversion: null,                // no sheets stored in an older shape
  oldFields: null,                      // no fields from before 1.3.0 to move
  looksLike: () => null,                // no sheets from before game systems existed
},
```

| Member | What it answers | Who asks |
|---|---|---|
| `rules` | The system's rules from `systemRules.ts` | The hit point and hit dice handlers, the initiative handler, `utils/gmNotes.ts`, the sheet's name field |
| `sheetSchema` | The schema a sheet is checked by, which decides what is stored | `validateCharacterData()` in `validators/game-systems/index.ts`, which parses a sheet with it and returns the `SystemSheet` union |
| `templates` | The starter sheets: `get(name)` and `all()` | `getCharacterTemplate` and `getBlankCharacterTemplate` |
| `sheetConversion` | The conversion of sheets an older version stored in another shape; `null` when there are none | The character, template and campaign routes, the live table's handlers, and the `migrate:sheet-fields`, `migrate:characters` and `validate:characters` scripts |
| `oldFields` | The move of fields a sheet written before 1.3.0 kept elsewhere; `null` when there are none | `migrateLegacySheetFields` in `utils/sheetFieldMigrations.ts`, and `migrate:sheet-fields` |
| `looksLike` | How far a sheet with no system recorded looks like one of this system, from its shape (`game-systems/sheetShapes.ts`) | `migrate:characters`, which is for characters stored before game systems existed |

A new system gives `null`, `null` and `() => null` for the last three: no older version stored a sheet of it. Horror d100's entry is the one with a conversion; the code that reads the older shape stays in `backend/src/legacy/`, and only the registry imports the conversion in `legacy/sheetConversion.ts`.

`getBlankCharacterTemplate`, which the tests build their sheets on, returns your system's `blank` starter sheet parsed by the schema, and throws if that sheet does not pass it. So the tests use the sheet players actually start from.

---

## The sheet

A sheet is the schema above, a type that describes it for the frontend, and the components that show and edit it.

**A sheet records everything the rules ask a player to track, and opening and saving one stores nothing different.** `frontend/src/components/character-sheets/__tests__/storedSheetUntouched.test.tsx` opens a stored sheet of each system in its editor, saves it with nothing changed, and holds what the editor sent to a committed copy in `storedSheets/saved/`. Add your editor to its list, with a sheet in `storedSheets/` that holds every field the schema takes and a minimal one in `storedSheets/minimal/`. A label or an option list can change freely; a save that rewrites a value the player did not touch cannot.

### The frontend type

1. **Character type.** Create `frontend/src/types/game-systems/mySystem.ts` describing what the system's Zod schema accepts, and have the sheet interface extend `SheetChrome`. A field the schema lets be absent, or fills in by default, is optional in the type: the server sends a sheet as it was stored, so a sheet saved before the field existed arrives without it.

2. **Register the type.** In `frontend/src/types/game-systems/index.ts`, add `export * from './mySystem'`, and add the type to `CharacterDataBySystem` and `GameSystemCharacterData`. Add it also to the `CharacterData` union in `frontend/src/types/index.ts`, which `Character.data` and every sheet's `onSave` use: an editor that passes its form to `onSave` does not compile until it is there.

3. **Pair it with the schema.** Add the pair to the list in `describe('the character sheets, as the schemas take them and the frontend types describe them')` in `backend/src/__tests__/keepInStep.test.ts`, which compares the type with the schema field by field and fails on any difference in names, optionality, `null` or values. Inside a union it compares each object member field by field too; when a union has several objects, give them a field holding a different string in each (the Flexible sections' `type`), which the check pairs them by. A field the schema runs through `z.preprocess` takes anything, so it is not compared.

### The sheet component

The router imports one file per system, `…/{system}/{System}CharacterSheet.tsx`, for the Character Editor page and the template editor. The sheet window opened at the table and on the Characters page takes the view and the editor directly. Both find them through the browser entry ([The sheets it opens](#the-sheets-it-opens)). The sheet component receives `CharacterSheetProps`:

```typescript
// frontend/src/components/character-sheets/types.ts
export interface CharacterSheetProps {
  character: Character;                 // includes character.data (the JSON blob) and character.gameSystem
  mode: 'view' | 'edit';
  onSave?: (data: CharacterData, showToast?: boolean, tokenImageUrl?: string) => Promise<void>;
  onCancel?: () => void;
  onDirtyChange?: (dirty: boolean) => void;   // fired on first edit and after each save
  onEditStart?: () => void;                   // call each time the editor opens
  allowTokenPicture?: boolean;                // false for a template's sheet: offer no picture upload
}
```

**Minimal (single file).** The smallest valid sheet is one component implementing `CharacterSheetProps`. Fine for a placeholder.

**Recommended (the 5E, Fantasy d20 and Horror d100 pattern).** Split responsibilities so view and edit stay manageable:

```
frontend/src/components/character-sheets/my-system/
  MySystemCharacterSheet.tsx    ← the file the router imports; switches on mode
  MySystemCharacterView.tsx     ← read-only display; props: { character, onEdit, onRoll, rollMode }
  MySystemCharacterEditor.tsx   ← the form; props: { character, onSave, onCancel, onDirtyChange, onDone, allowTokenPicture }
  components/                   ← reusable sub-sections (stat block, skills, etc.)
```

The `…CharacterSheet.tsx` mode switcher looks like this (taken from 5E's):

```tsx
// MySystemCharacterSheet.tsx
import React, { useEffect, useEffectEvent, useState } from 'react';
import { CharacterSheetProps } from '../types';
import type { CharacterData } from '../../../types';
import { MySystemCharacterView } from './MySystemCharacterView';
import { MySystemCharacterEditor } from './MySystemCharacterEditor';

export const MySystemCharacterSheet: React.FC<CharacterSheetProps> = (props) => {
  const { mode, character, onSave, onDirtyChange, onEditStart, allowTokenPicture } = props;
  const [currentMode, setCurrentMode] = useState<'view' | 'edit'>(mode);

  // The host takes the character passed now as the version the edit starts from.
  const editStarted = useEffectEvent(() => onEditStart?.());
  useEffect(() => {
    if (currentMode === 'edit') editStarted();
  }, [currentMode]);

  const handleSave = async (data: CharacterData, showToast?: boolean, tokenImageUrl?: string) => {
    if (onSave) await onSave(data, showToast, tokenImageUrl);
  };

  if (currentMode === 'edit') {
    return (
      <MySystemCharacterEditor
        character={character}
        onSave={handleSave}
        onCancel={() => { onDirtyChange?.(false); setCurrentMode('view'); }}
        onDirtyChange={onDirtyChange}
        onDone={() => setCurrentMode('view')}
        allowTokenPicture={allowTokenPicture}
      />
    );
  }
  return <MySystemCharacterView character={character} onEdit={() => setCurrentMode('edit')} />;
};

export default MySystemCharacterSheet;
```

Import `CharacterData` from the app's types, as here. Without the import the name is the browser's own `CharacterData` interface, and the build fails where it meets `onSave`.

**Rolling from the view.** The sheet window passes the view an `onRoll` (a `SheetRollHandler`, from `components/character-sheets/useSheetRolls.tsx`) when the person looking may roll, and a `rollMode` when the system has one ([Rolls and roll modes](#rolls-and-roll-modes)). With them, `useSheetRolls(onRoll, character.gameSystem, rollMode)` gives `rollTest` for d20 tests, `roll` for anything rolled as written, `rootProps` to spread on the sheet's root and a `menu` to render. Spread `rollTarget(expression, purpose, gameSystem)` on each element that rolls a d20 test, which gives it the right-click and press-and-hold roll menu, and `sheetRoll` on anything else that rolls (a damage roll, a percentile skill), so the roll's feedback pulses what was pressed. Horror d100's view, which has no roll menu, calls `onRoll` directly and marks each roll with `sheetRoll`. Every element that rolls is also a control for the keyboard: a `<button type="button">` where its content allows one, and otherwise `rollControl(name)` with `ROLL_FOCUS_RING` in its classes, which puts it in the tab order, names it for what it rolls ("Roll Stealth Check, +5") and clicks it on **Enter** or **Space**, so a key rolls through the same click handler as a pointer. Where one roll sits inside another, such as an attack card whose damage rolls apart, the card keeps its click and `rollControl` goes on the attack's part and on the damage, side by side, so no control that rolls is inside another; the key's click reaches the card from its attack part. The root's `onKeyDown` opens a test's roll menu for **Shift+F10** or the menu key.

**No `any`.** `@typescript-eslint/no-explicit-any` is an error in both projects
and there are none left in application code. Type the sheet's form state with
the per-system interface in `frontend/src/types/game-systems/`, which is what
those files are for. Where a value genuinely is not known, `unknown` plus a
narrowing check — never `any`.

**The editor and the view must agree on what exists.** Every field the editor
lets someone fill in has to appear when the sheet is read back, and vice versa.
This is the single most common defect in the existing sheets: Fantasy d20 was
missing six sections from its view — rituals, proficiencies, conditions,
treasure, deity and alignment — and Horror d100 displayed conditions,
appearance and GM's notes that the editor gave no way to set. Both went
unnoticed for releases.

Check it mechanically rather than by eye: list the fields the editor writes,
list the fields the view reads, and diff the two. A field declared in the type
and the Zod schema but present in neither is also a gap — it means the sheet
cannot record something the server will happily store.

**The editor must write only what the schema declares, in the shape it
declares.** The server stores the schema's parsed sheet, so a key the editor
writes and the schema does not declare is dropped on save with no error, and an
entry missing a field the schema requires makes every save fail. Both have
happened: Fantasy d20 feat descriptions were dropped, and adding a cantrip
blocked saving. Type each entry an editor creates with the sheet's interface
from `frontend/src/types/game-systems/`, which follows the schema, so a missing
field fails to compile, and give a field the editor writes a declaration in the
schema before anything else. A text box the player can clear writes an empty
string, so its field must accept one. `editorShapes.test.ts`, beside the
schemas, parses a sheet holding everything each editor writes and fails when
the schema refuses or drops any of it; add to it when an editor gains a
field.

**Derive what the sheet can work out; store what it cannot.** The 5E sheet's own
skills (`customSkills`) record a name, an ability and a proficiency level, and
nothing else — the bonus comes from `fifthEditionCustomSkillBonus`, so it follows the
character's ability scores and level instead of going stale the way a stored
`passivePerception` did. The `otherBonus` field is the escape hatch for what the
rules cannot derive, matching initiative and passive Perception. Storing a total
here would have reintroduced exactly the drift those two were fixed for.
A number nobody adjusts need not be stored at all: the 5E view works carrying
capacity out from Strength (`carryingCapacity`: the score times 15, and twice
that to push, drag or lift) each time it draws. The proficiency bonus stays a
stored box, since a table may use another, and the editor moves it with
**Level** when it was the old level's bonus, offering the level's beside one
set otherwise.

**They must also agree on what a stored value *means*.** Agreeing a field exists
is not enough if each end interprets it differently. The 5E sheet's four
proficiency boxes were flattened into one list for storage, and the read-only
view guessed the categories back from a hardcoded list of language names — a
list the editor also had, with different words in it. A player who wrote
"Thieves' Cant" or "Druidic" under Languages was shown them under Weapons.
Store what the player chose (`proficiencies`), keep the flattened list only for
older readers, and if a value has to be interpreted, put the interpretation in
one shared function rather than one per component.

**Styling.** Use the shared UI primitives and theme tokens so the sheet follows every theme:

- Inputs: the shared `input-cozy` class, or the `<Input>` / `<Field>` components in `frontend/src/components/ui/`, which carry it. The sheets written so far size and fill their own boxes and take the edge, the focus and the refused look from `field-edge` (`field-edge rounded-sm`), or from `field-line` where a value is written on a line; either is fine. Size a box's text for the desktop and leave the touch screen to `index.css`: where the pointer is coarse it draws every text box, dropdown and text area at 16 px or more, and a larger one at its own size, so Safari on an iPhone or an iPad does not zoom the page when one is tapped. `text-xs` and `text-sm` are covered; a size in pixels below 16 (`text-[11px]`) must be one the rule there names, and `touchFormControls.test.ts` fails until it is. Write a text size in px or rem: the test also fails on one it cannot read (in em, a percentage, `clamp()` or a variable) and on a font size in a style object, which no stylesheet rule can raise, unless that expression keeps 16 px on a touch screen itself (`Math.max(coarsePointer ? 16 : …, …)`).
- Numbers: `<NumberField>`, so a box can be cleared and retyped. Lists typed as text ("Common, Elven", or one per line): `<ListField>`, which keeps the text as typed while the box is in use. Splitting and joining the text on every keystroke throws away the comma, space or new line typed after a word.
- Buttons: the `<Button>` component (`frontend/src/components/ui/Button.tsx`).
- Tabs: `<SheetTabs>` (`frontend/src/components/character-sheets/SheetTabs.tsx`), given an `id` from `useId()`, the tabs, the open one and the header colour for the line over its underline; spread `sheetTabPanel(id, activeTab)` on the sheet's body, which is the tabs' panel. It is a `tablist` the arrows, Home and End move through (`utils/tabKeys.ts`, shared with the session rail and the Admin Panel). It wraps onto more rows where the tabs do not fit, so every tab stays in reach on a phone and on a tablet held upright; do not write a tab bar of your own, which `sheetTabs.test.tsx` refuses.
- Text/surfaces: theme tokens — `text-ink`, `text-ink-secondary`, `text-ink-muted`, the card `bg-paper`, inset panels a wash of ink (`bg-ink/5`, `bg-ink/10`: darker on a light paper, lighter on a dark one; the `surface` tokens invert on dark themes, so keep them off the card), borders `border-ink/10` and `border-ink/20`, focus rings `ring-brand`. **Do not** hardcode `gray-`/`slate-`/`stone-`/`sepia-` colors or a fixed hex — those break the non-default themes. This holds for every sheet, Horror d100's included, and `themeTokens.test.ts` checks it.
- Colour that means something takes its token: `danger` (hit points, damage, errors, remove), `spirit` (sanity, magic), `info`, `success`, `warning`. Text on the page uses the `-ink` variant (`text-danger-ink`), never the fill token. A panel or chip with text in it is a tint, `bg-danger/10 text-danger-ink`, with `border border-danger/30` where it needs an edge: white text fails on most of the state fills in some theme. A solid token fill is for things with no text on them, such as a bar; the one solid fill that carries text is the accent with its own label colour, `bg-accent text-accent-text`. A checkbox takes its colour from `accent-danger` and the like, not from a text colour.
- A system's own colour (5E's red, Fantasy d20's blue) is not a meaning: its buttons are `<Button>`, a selected toggle `bg-accent text-accent-text`.
- The header is the one exception: its colour is the player's (`colorPresets.ts`, or a custom hex), so its classes and the text on it do not follow the theme. Write every preset class out in full; Tailwind generates only class names it finds whole, and the test refuses one joined at runtime.
- On a phone the sheet is drawn across the whole screen, about 330 px wide on a 360 px phone, and the sheet's own layout decides whether it fits. Write the narrow layout first and the desktop's behind `sm:`, so a computer sees exactly what it did:
  - A button in the header's corner (the read-only sheet's **Edit**) is in the flow below `sm` (`ml-auto mb-3 w-fit sm:absolute sm:top-4 sm:right-4`), and the row it would cover pads clear of it from `sm` only (`sm:pr-24`).
  - A block beside the name (experience, hero points, the player) goes under it: `flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-0`. An editor's portrait goes above the name too, at 96 px (`w-24 h-24 sm:w-40 sm:h-40`, on a holder of the same width), with its caption in the flow under it (`mt-1 sm:absolute sm:top-full sm:whitespace-nowrap`).
  - A line of details wraps: `flex flex-wrap gap-x-4`. Do not space a row that may wrap with `space-x-*`, which leaves wrapped rows with no gap between them.
  - The header and the body pad `p-3 sm:p-6`, and anything between them or under the body lines up with it (`mx-3 sm:mx-6`). Give the header `data-sheet-header` and the body `data-sheet-body`, which the tests find them by.
  - What follows changes only what a phone sees. A row that wraps on a phone keeps to one line from `sm` up, as it did before (`flex flex-wrap … sm:flex-nowrap`); only a row that ran out of its column at every width wraps everywhere, such as a level's spell slot marks on the 5E sheet.
  - A grid of three or more columns gets fewer on a phone, behind the desktop's count: `grid-cols-1 sm:grid-cols-3` where a cell holds text or a label and its box, `grid-cols-2 sm:grid-cols-3` or `grid-cols-3 sm:grid-cols-5` where it holds a number. So does a grid of two whose cells hold a label beside a box (the saving throws, `grid-cols-1 sm:grid-cols-2`). A grid of three short numbers that fits (hit points' **Maximum**, **Current** and **Temporary**) stays as it is.
  - A grid with a column template of its own (`grid-cols-[…]`) has a phone template too, and a cell that does not fit goes onto a line of its own (`col-span-5 sm:col-span-1`). Write the class list once, in a constant, when a row of labels sits over the rows, so the two line up at every width.
  - A box with `flex-1` in a row takes `min-w-0`, so it shrinks beside the row's buttons and leaves them in reach. A row of more boxes than fit wraps (`flex flex-wrap gap-2 sm:flex-nowrap`), with the box that names the row on a line of its own (`basis-full sm:basis-0`) or filling the first line beside a small box (`basis-[calc(100%-4.25rem)] sm:basis-0`), and a box that matters less moved after the rest onto a line of its own (`order-last w-full sm:order-none sm:w-40`). A heading with an **Add** button beside it wraps too (`flex flex-wrap items-center justify-between gap-2`).
  - A box keeps its own width from `sm` up: add the phone's classes in front of it and leave its own where they are (`min-w-0 flex-1 sm:flex-initial w-28`). A label beside a box takes only its own width below `sm` (`sm:w-24`), so the box keeps the rest.
  - A row that needs two lines on a phone with its name and total on the first can be a grid below `sm` and its old row from `sm` up: `grid grid-cols-[minmax(0,1fr)_auto] sm:flex sm:justify-between`, the box around the middle parts `contents sm:flex`, and the total `col-start-2 row-start-1 justify-self-end` (the Fantasy d20 saves).
  - A button that removes a row (**×**) takes `touch-target inline-flex items-center justify-center`, 44 by 44 px where the pointer is coarse, and the row or the grid column it sits in leaves room for it there.
  - The sheet has no scroller of its own below `sm`: the shell scrolls the sheet, and a box sized from the screen's height (`max-h-[calc(100vh-200px)] overflow-y-auto`) inside it is a second scroller, sized from a `100vh` taller than what a phone's browser shows. Put it behind `sm:` (`sm:max-h-[…] sm:overflow-y-auto`).
  - A control or a mark that shows only while the pointer is over its row (`opacity-0 group-hover:opacity-100`, or `group-hover:opacity-60` for the dice icon beside a stat that rolls) shows where nothing can hover too (`[@media(hover:none)]:opacity-100`, `…:opacity-60`): a finger never brings it up. `rollIconsByTouch.test.tsx` refuses one without it, except the editors' portrait upload hint, which would hide the picture.
  - An entry the player drags into a new place is a `DragEntry` (`frontend/src/components/character-sheets/flexible/components/DragEntry.tsx`), which a finger drags by its grip and a mouse from anywhere but a text box. A `Reorder.Item` on its own drags from anywhere, by touch too, so a swipe that starts on it moves it and the page does not scroll.
  - `smallScreenClasses.test.ts` (in `frontend/src/components/character-sheets/__tests__/`) reads every sheet file and the two shells, and refuses two of the layouts above: a grid of four or more columns on a phone, counting a column template's tracks, whatever its `sm:` form says (a layout that keeps four or more there on purpose, such as the 5E hit dice rows, is listed by name in the test with the reason it fits); and a height taken from the screen (`vh`, `h-screen`) without `sm:` or a wider prefix. Grids of two and three columns are left to the screenshots, since some fit a phone as they are.

The editor calls `onSave(data, showToast?, tokenImageUrl?)`, and the host saves: the Character Editor page, the editor window opened over a sheet at the table or on the Characters page, or the template editor. Name the editor for all of them in [The sheets it opens](#the-sheets-it-opens); nothing else needs wiring.

**Leave edit mode through `onDone`, not when `onSave` returns.** Every field stays editable while a save is in flight, so something may have been typed in the meantime. When the save resolves, the editor compares its form with what it sent: if they match it reports `onDirtyChange(false)` and calls `onDone`, and the sheet goes back to the view; if not, it reports `onDirtyChange(true)` and stays open with the newer text. `useSheetChanges` (`frontend/src/components/character-sheets/useSheetChanges.ts`) does this for a form, its header colour and its token picture. It counts a change by comparing the sheet with the one it opened as, so make the form with its totals worked out already, as the existing editors do, or a sheet nobody touched counts as changed. A rejected `onSave` leaves the editor as it was, so throw from it whenever nothing was saved. The existing editors' `handleSubmit` shows the pattern.

**Call `onEditStart` each time the editor opens.** A save the server refuses because the character changed since the editor opened (409) is handled by the host, which carries the user's changes onto the newest version and asks before saving. It measures those changes from the character it passed when the edit started, which is how it knows.

---

## The browser entry

### The entry file

Give the system its entry in the frontend's registry. Create `frontend/src/game-systems/mySystem.ts`, exporting a `BuiltInSystemEntry` (`entry.ts` beside it declares the type), and name it in `BUILT_IN` and in `perSystem` in `frontend/src/game-systems/registry.ts`:

```typescript
export const mySystem: BuiltInSystemEntry = {
  id: GameSystem.MY_SYSTEM,
  label: 'My System (Full Name)',
  shortLabel: 'MySys',
  description: 'One-sentence pitch shown in the creation dialog.',
  tint: { bg: 'bg-warning/10', text: 'text-warning-ink', border: 'border-warning/30' },
  notice: MY_SYSTEM_NOTICE,            // its credits, from constants/gameContentNotices.ts
  starterPresets: [
    { value: 'blank', label: 'Blank Character Sheet', description: 'Start with an empty character' },
  ],
  rollModes: null,                     // or the names of Normal, Advantage and Disadvantage (Rolls and roll modes)
  abilitiesTitle: 'Abilities',         // the heading over the first group of a character's rolls
  conditions: [],                      // what the token editor lists (Creature support)
  effects: [],
  coneRule: 'width-equals-distance',   // or 'quarter-circle' (Creature support)
  diagonalRule: null,                  // or 'flat' or 'alternating': the rule Create Map and Edit Map name as the system's default
  creatureModel: 'derived',            // how a creature's numbers are written (Creature support)
  creatureScoreNames: {},              // names for a stat block's six score slots, where they differ (Creature support)
  creatureRollsModelled: false,        // whether a stat block's rolls have a structure of the system's own (Creature support)
  sheetForNewCharacter: (sheet) => sheet,
};
```

> The entry type is exhaustive, and so are `BUILT_IN` and `perSystem`, so TypeScript forces every line of this. The entry is all it takes to make the system **selectable**: `constants/game-systems.ts` builds `GAME_SYSTEM_LABELS`, `GAME_SYSTEM_SHORT_LABELS`, `GAME_SYSTEM_TINTS` and `GAME_SYSTEM_DESCRIPTIONS` from the entries, and the registry's `offeredSystems()`, the built-in entries and then each enabled installed package, is what Create Campaign, New Character, New Character Template and the Character Templates page's filter list.

The registry is loaded with the sign-in page, which names the systems in **About CozyVTT**. Keep an entry to plain values: nothing it imports may import the registry back, a component or `constants/game-systems.ts`. What an entry takes from elsewhere is in a file that imports nothing that runs, as the condition lists are (`conditionLists.ts` beside the entries) and the credits (`constants/gameContentNotices.ts`), so the registry loads whichever file a page imports first.

The game system badge (`components/common/GameSystemBadge.tsx`) and the roster read the short label and the tint from the entry. Give the system a tint no other system uses: the three so far use `danger`, `info` and `success`.

### The sheets it opens

A sheet is opened in three places, which take it from two files in `frontend/src/game-systems/`. Each holds one answer for every system and does not compile without yours.

1. **The router**, `frontend/src/components/character-sheets/CharacterSheetRouter.tsx`, used by the Character Editor page and the template editor, draws `renderSheetPage(entry, …)` with the system's entry. Add a lazy import to `SHEET_PAGES` in `sheetPages.tsx`:

   ```tsx
   [GameSystem.MY_SYSTEM]: lazy(() => import('@/components/character-sheets/my-system/MySystemCharacterSheet')),
   ```

2. **The sheet window**, `frontend/src/components/character/CharacterSheetViewerModal.tsx`, which opens a sheet from the roster, the initiative tracker, the map and the Characters page, draws `renderSheetView(entry, …)` with the system's entry. Import `MySystemCharacterView` into `sheetWindows.tsx` and add it to `VIEWS`, passing `character`, `onEdit` and `onRoll` from what the window hands over, and `rollMode` if your system has a roll mode (below). Pass only what your view takes: `SheetViewProps` also carries `onSpendHitDie`, which the 5E view takes, `showOriginalValues`, which the Horror d100 one does, and `readerIsGm`, which an installed package's does.
3. **The editor window**, `frontend/src/components/character/CharacterSheetEditorModal.tsx`, which **Edit** in the sheet window opens, draws `renderSheetEditor(entry, …)`. Import `MySystemCharacterEditor` into `sheetWindows.tsx` and add it to `EDITORS`, passing `character`, `onSave`, `onCancel`, `onDirtyChange` and `onDone`.

The sheets are apart from the registry, and the router's from the windows', so that a page naming a system loads no sheet and the Character Editor page loads one system's.

A character with no game system opens the Flexible sheet, the section-based one. Any other value goes through `InstalledSystemSheet`, in the router and the two windows alike: an installed package's sheet (`PackageCharacterSheet`, `PackageSheetView`, `PackageSheetEditor`) is drawn from its entry once the page holds its definition, with a loading state before. Under its sections it lists the sheet's `retired` record as **Values no longer on the sheet** (`package/RetiredValues.tsx`, read with `packageRetiredEntries`), in the frame the Horror d100 sheet's **Original values** use (`KeptValuesPanel.tsx`): always in the editor, and in the read-only sheet where the host passes `showRetiredValues`, which the character page does and the sheet window does for the character's owner and the campaign's GM (its `showOriginalValues`). The page never sends the record, which the server would not store and which can be as large as a request may be: the editor leaves it out (`sheetEdits.ts`), as do **Use** on a template (the entry's `sheetForNewCharacter`), **Save as Template** and a character file's import (`packageSheetWithoutRetired` in `utils/rules/packageRetired.ts`), and a stale save's reapply step leaves it out of what it compares and sends (`packageStaleSaveKeys`). That step also fetches the package's definition afresh and treats a key that it has no part for, and the newest stored sheet does not hold, as no longer on the sheet: a change of the user's to one is listed under **No longer on the sheet**, in full, and left out of what is saved (`SheetKeys.onSheet` and `Reapplied.gone` in `utils/reapplyEdits.ts`). A save that is not stale, from a page left open across an update that did not touch that character's stored sheet, still has such a key dropped by the server's schema. Otherwise the data opens in the Flexible sheet read-only, with nothing to save, under a line saying why (`UnsupportedSystemSheet`): a value no package can have is a system CozyVTT no longer supports; a package the server answers 404 for is not installed, or could not be loaded by the server; a definition that could not be fetched or read here is said so, with **Try again**.

### Rolls and roll modes

A system without rolls still works: the character roll picker lists nothing for its characters. Its rolls and its roll modes have to be given all the same, and say so with `noCharacterRolls()` and `null`.

- **Rolls from the character.** Write a function beside `fifthEditionCharacterRolls` in `frontend/src/utils/characterRolls.ts`, returning what the character can roll, and name it for your system in `SHEET_ROLLS` in `frontend/src/game-systems/sheetRolls.ts`, which does not compile without one. `getCharacterRolls` asks that file. It fills the character roll picker, opened from the character's token, roster entry or initiative entry; a system with nothing to roll answers `noCharacterRolls()`, and the picker lists nothing. An installed package needs none of this: `sheetRolls` asks its entry, and once the page holds the definition lists the sheet's rolls with `packageCharacterRolls` (`components/character-sheets/package/rolls.ts`) in `groups`, one for each section with rolls under the section's title, each roll named as the sheet's button names it (`fieldRoll`, `rowRolls`, `packageRollName`), a row's several rolls one after another. The parts for the GM alone are listed as the sheet draws them for the reader (`partsShown`, from the picker's `readerIsGm`), and a roll of one is marked `secret`, which the picker's host sends as a secret roll (`secretRoll` in `utils/secretRolls.ts`). The picker subscribes to the installed systems (`useInstalledSystems`), so it lists them when the definition arrives.
- **Roll mode.** If the system rolls a d20 twice for advantage, give `rollModes` in its entry the three names: `STANDARD_ROLL_MODE_LABELS` from `entry.ts`, or the system's own if it names the modes differently (Fantasy d20's **Fortune** and **Misfortune**). Give `null` if it does not. `systemSupportsAdvantage` and `getModeLabels` in `frontend/src/utils/rollModes.ts` read it, and decide whether a sheet shows **Roll mode** and a roll menu, and what a character's roll picker offers. A creature's roll picker asks `creatureRollModes` in `frontend/src/game-systems/creatureRolls.ts`, which reads the same answer from the entry of the system the stat block is read as (`statBlockReading`: its label's, the campaign's where CozyVTT ships it, or 5E's), and rolls through `applyRollModeWith`, the same rewrite of a leading `1d20`. An installed package's entry gives `STANDARD_ROLL_MODE_LABELS` where its definition's `dice.advantage` is true and `null` otherwise or before the definition is held (`installedSystems.ts`). Its sheet has **Roll mode** and no roll menu: the menu reads a roll's name from an attribute, and a package's text is kept out of attributes, so its buttons carry `sheetRoll` and roll through `rollTest` in the window's mode.

### Its creatures

`creatureRolls.ts` and `statBlocks.tsx` each need a line for the system too, and the entry its creature answers. [Creature support](#creature-support-optional) says what to give in each, and what to give when the system's creatures are handled as 5E's.

---

## Creature support (optional)

The build makes you answer items 1 and 2 and the entry's creature lines. Answer them as 5E does and your system's creatures are handled as 5E's: 5E's editor (Challenge Rating, ability scores, and saves and skills worked out from them) in the token editor and the Creature Library, 5E rolls in the NPC roll picker, a flat d20 for initiative and 5E's cone. For a system that is not d20-based, give no rolls in item 1, so the picker offers its custom roll input in place of d20 rolls. Add the rest when your system's creatures need a shape the shared `NpcStatBlock` does not already express, or when their rolls can be modelled.

First decide the question from
[Creature and NPC stat blocks](#creature-and-npc-stat-blocks): **are your
system's creature numbers derived from something, or printed as final values?**
Answer that from the rulebook before writing code: deriving values a system
does not derive fabricates numbers that look authoritative.

1. **Roll building.** Write the function that builds the rolls beside the others in `frontend/src/utils/npcRolls.ts` and name it for your system in `CREATURE_ROLLS` in `frontend/src/game-systems/creatureRolls.ts`, which `buildNpcRolls` asks. A system with nothing to roll from a stat block gives `noNpcRolls()` there; the picker then says so and offers its custom roll. Horror d100's (`horrorD100NpcRolls`) rolls 1d100 against the characteristics and skills the stat block holds. The entry's `creatureRollsModelled`, which `systemSupportsNpcRolls` returns, is read only by tests: keep it in step.
2. **Stat block renderer.** Name a component beside `FifthEditionStatBlock.tsx` for your system in `STAT_BLOCKS` in `frontend/src/game-systems/statBlocks.tsx`, which `StatBlockViewer.tsx` draws. `GenericStatBlock.tsx`, which a campaign with no system gets, is often good enough: name that.
3. **Editor branches.** The token editor's form (`StatBlockEditor.tsx`) and the Creature Library's (`CreatureForm` in `CreatureLibrary.tsx`) both branch on `creatureModel` in `npc-stat-blocks/creatureModel.ts`, which reads `creatureModel` from the system's entry in the frontend's registry; a campaign with no system gets 5E's. A system that prints its numbers and has no rating can give `'printed'`: no rating, the scores stored as typed under the names `scoreLabel` gives them (the entry's `creatureScoreNames`, or the slot's own), and skills typed in `PrintedSkillsEditor.tsx`. A system that needs other fields (a Level in place of a Challenge Rating, modifiers in place of scores) needs a model of its own, added to `CreatureModel` in `frontend/src/game-systems/entry.ts`, and a branch in both forms. An installed package's entry gives `'package'` once the page holds its creatures, and both forms hand such a stat block to `PackageStatBlockEditor.tsx`. Add new fields to `NpcStatBlock` as **optional**, and to `backend/src/validators/statBlock.ts`; never repurpose an existing field, since a campaign can switch systems and the data has to survive.
4. **Proficiency editor.** If saves and skills are derived, model it on `ProficiencyEditor.tsx`. If they are printed, model it on `FantasyD20ProficiencyEditor.tsx`, which computes nothing on purpose.
5. **Roll mode labels.** The entry's `rollModes` from [Rolls and roll modes](#rolls-and-roll-modes) serve the creature pickers too, through `creatureRollModes` in `creatureRolls.ts`: the map's **Roll...** and the initiative tracker's hand the picker the campaign's own system, and it asks `statBlockReading` and that function, so every path offers the same modes.
6. **Initiative.** `statBlockInitiative` in the system's rules (`utils/rules/systemRules.ts`, two copies) is what `resolveStatBlockInitiative` asks. 5E derives a creature's initiative with `scoredStatBlockInitiative` in `utils/rules/initiative.ts` (two copies), and Horror d100 places a creature at its DEX with `statBlockDexInitiative`, beside it, which reads a stat block as the system its `gameSystem` names, and one that names none as the campaign's system, where it was made. Any other creature rolls a flat d20, as does a stat block whose own `gameSystem` names a system whose `statBlockScale` is not the campaign's (`creatureInitiativeIn` in `backend/src/game-systems/registry.ts`): a percentile DEX among d20 rolls would always go first. Give your system's rules a function of their own if your stat blocks hold what initiative is worked out from.
7. **Conditions.** To list the system's conditions in the token editor, write the list in `frontend/src/game-systems/conditionLists.ts` and give it as `conditions` in the system's entry in the frontend's registry (and its effects, if it has any, as `effects`), which `conditionsOffered` and `effectsOffered` in `frontend/src/utils/conditions.ts` read. That file hands the lists on under the same names, and a sheet that ticks conditions imports its list from there. Give each a two-letter code in `CONDITION_ABBREVIATIONS`, in `utils/conditions.ts`, and add the list to the names `utils/__tests__/conditions.test.ts` checks the codes against. With an empty list the GM types each condition by hand.
8. **Area templates.** A cone is drawn Fantasy d20's way in a Fantasy d20 campaign and 5E's in every other: `coneRule` in the system's entry in the frontend's registry, which `MapCanvas.tsx` reads. Give `'quarter-circle'` there if your system's cones are Fantasy d20's.

Bounds live in `backend/src/validators/statBlock.ts`, the save and skill ones in
`STAT_BLOCK_LIMITS` (`statBlockLimits.ts`, with a frontend copy kept identical).
`minBonus` / `maxBonus` are deliberately wide (±50) because they cover every system
at once — Fantasy d20 modifiers pass +33 at high level, so a bound fitted to 5E
would reject legitimate creatures. It is a backstop against absurd data, not a
rules check; per-system sanity belongs in the editor.

---

## Documentation

A system is a feature self-hosters choose by name, so these change with it, in the same pull request:

- **This guide:** the count of systems in the first paragraph, and the system in the per-system tables (initiative, hit points). `backend/src/__tests__/documentedFacts.test.ts` fails until the count matches the entries of the frontend's registry, which `offeredSystems()` lists first.
- **`README.md`:** the **Character Sheets** list and the **Game Systems** table.
- **`docs/USER_GUIDE.md`:** a section under **Character Sheets by Game System**. **`docs/PLAYER_GUIDE.md`:** the systems table under **Step 1: Start a New Character**, and the table under **Rolling Your Own Initiative**.
- **`CHANGELOG.md`:** an **Added** entry, and the database change under **Upgrading** ([The stored value](#the-stored-value)). **`docs/api-changes/unreleased.md`**, the file for the release ahead: the new value, which a script can now send and receive as a `gameSystem`.
- **`backend/docs/API_DOCUMENTATION.yaml`:** every place it lists the game systems (search it for `HORROR_D100`), the starter template names, and the per-system sheet limits and name field. `spec-coverage.py` checks routes, not these values, so nothing catches a missed one.
- **`backend/DATABASE_MIGRATIONS.md` and `backend/prisma/README.md`** ([The stored value](#the-stored-value)). The `--system` example under `validate:characters` there names a system; the script's own help lists them from `SUPPORTED_GAME_SYSTEMS`.
- The licence's notice (see [Game content sources](#game-content-sources)).

---

## Testing

### Backend (automated)

The build holds a new system to its rules and its entry. The checks below each hold a list of the systems they cover, which the build knows nothing of, and a system missing from a list is not checked at all. Add yours to each:

- `validators/game-systems/__tests__/sheetTextLimits.test.ts` and `listLimits.test.ts`: your schema in the `it.each` list of each ([The schema](#the-schema)).
- `utils/character-templates/__tests__/templateSchemaParity.test.ts`: your system in `SYSTEMS` ([Starter templates](#starter-templates)).
- `utils/character-templates/__tests__/templates.test.ts`: a `describe` for your templates, like each system's there, and your templates in the list under `All Templates Cross-Check`.
- `utils/character-templates/__tests__/exampleContent.test.ts`: your system in `RULES_ELEMENTS`, and the names your templates use in `__tests__/helpers/openContentNames.ts` ([Starter templates](#starter-templates)).
- `validators/game-systems/__tests__/editorShapes.test.ts`: a `describe` for your editor, holding everything it writes ([The sheet component](#the-sheet-component)).
- `__tests__/keepInStep.test.ts`: your schema and type in the sheet check ([The frontend type](#the-frontend-type)); and, in `ALLOWED` in the check of where a system is named, your system's file stem in the pattern for a file named for one system and its sheet folder in the pattern beside it. Each line of `ALLOWED` gives its reason; add no file that could ask the registry.
- A parity test for each rules module of your own ([The rules](#the-rules)).

The template tests read your templates from the registry entry, which the compiler holds you to. Put tests of your own schema beside the others in `validators/game-systems/__tests__/`. There is no per-system schema test to copy; `validation.test.ts` shows the pattern:

```typescript
import { mySystemCharacterDataSchema } from '../mySystem.schema';

describe('mySystemCharacterDataSchema', () => {
  it('accepts a minimal character (name only)', () => {
    expect(() => mySystemCharacterDataSchema.parse({ characterName: 'Test' })).not.toThrow();
  });

  it('rejects an empty name', () => {
    expect(() => mySystemCharacterDataSchema.parse({ characterName: '' })).toThrow();
  });
});
```

### Frontend (automated)

The tests in `frontend/src/components/character-sheets/__tests__/` hold every sheet to the rules in [The sheet component](#the-sheet-component).

- These read every sheet file by themselves: `smallScreenClasses.test.ts`, `rollIconsByTouch.test.tsx` and `sheetTabs.test.tsx`, with `utils/__tests__/themeTokens.test.ts` and `styles/__tests__/touchFormControls.test.ts`.
- These check only the sheets they list, so add your view or editor to each: `storedSheetUntouched.test.tsx`, `typingDuringSave.test.tsx`, `characterNameLimit.test.tsx`, `themeColor.test.tsx`, `themeColourKept.test.tsx`, `headerColourDrawn.test.tsx`, `headerTextReadable.test.tsx`, `portraitNotes.test.tsx`, `sheetPaddingSmallScreens.test.tsx`, `sheetHeadersSmallScreens.test.tsx` and `editorButtonNames.test.tsx`; and, for a view with a roll menu, `sheetRollsByTouch.test.tsx` and `sheetRollPopup.test.tsx`.

### All the gates

Then run all of the gates in [DEVELOPMENT.md](DEVELOPMENT.md#everything-before-you-call-something-done), not a subset: the type check, lint, tests and build for the backend and the frontend, and the three documentation checks. The frontend tests run with `npx vitest run`; `npm test` there is watch mode, which waits for a key press and never finishes.

The build holds you to every answer of the rules and the two entries, and the test of where a system is named to keeping the system inside them. Neither knows of the tests that list their systems, the badge codes of the conditions, the documents or the credits, which is why the [Full checklist](#full-checklist) and the manual pass below matter.

### Frontend (manual)

1. Create a campaign and a character, picking your system in each dialog (the entry).
2. Confirm New Character lists your presets, and the blank one loads (the starter templates).
3. Fill fields and save; the browser's network tab shows `200` or `201` (the Zod schema accepts real input).
4. Reload; the data is still there.
5. In the campaign, open the sheet from the roster. It shows your view, not a Flexible sheet; a stat rolls and pulses; **Edit** opens your editor (the sheet, and the sheets the entry opens).
6. The roster labels the character with your system's short name and shows its hit points, and its damage and healing buttons work (the entry and the rules).
7. Roll initiative for it from the initiative tracker (the rules).
8. Publish a template from the character, and open it (the starter templates).
9. Cycle to the darkest and lightest themes and confirm the sheet has no off-palette boxes.

---

## Full checklist

The build fails until the rules and both entries answer every member, and the test of where a system is named fails when a file outside them names it, so neither is listed member by member here. The lines below are the files you create, and what no build or test asks for.

**Agreed first**

- [ ] **Game content settled first**, each condition in [Game content sources](#game-content-sources):
  - [ ] The rules are published under an open licence (condition 1)
  - [ ] A CozyVTT name for the label, the enum value and the stored keys (condition 2)
  - [ ] Content only from the open document, in our own sentences (condition 3)
  - [ ] The notice in both places (condition 4)
  - [ ] The system's names added to the names check (condition 5)
  - [ ] A changed CC BY work says so beside its credit (condition 6)
  - [ ] Every feature that expresses ORC rules offered under the ORC License (condition 7)
  - [ ] The numbers and the sheet's structure from the open document too (condition 8)
  - [ ] The licence of every source the content passes through checked (condition 9)
- [ ] The migration agreed with the maintainer in an issue, and any new npm package

**Backend**
- [ ] The stored value's row: a migration of one `INSERT INTO "InstalledGameSystem" … ON CONFLICT DO NOTHING`; `migrate diff --exit-code` clean
- [ ] The rules: `utils/rules/systemRules.ts` (two copies, kept identical), the value in `BUILT_IN_SYSTEM_IDS` and the system's rules in `BUILT_IN_RULES`; its initiative rule in `utils/rules/initiative.ts` (two copies); any rules module of your own, in both projects, with its parity test
- [ ] The schema: `validators/game-systems/mySystem.schema.ts`, every text field limited and every list a `sheetList`, with the inferred type; imported and re-exported in `validators/game-systems/index.ts`
- [ ] The templates: `utils/character-templates/mySystem-templates.ts`, with `getMySystemTemplates` and `getMySystemTemplate`
- [ ] The server entry: `game-systems/registry.ts`, the sheet type in `SystemSheet` and the system's entry in `BUILT_IN`
- [ ] Tests that list their systems: `sheetTextLimits.test.ts` and `listLimits.test.ts`, `SYSTEMS` in `templateSchemaParity.test.ts`, `templates.test.ts`, `editorShapes.test.ts`, the sheet check and `ALLOWED` in `keepInStep.test.ts`, `RULES_ELEMENTS` in `exampleContent.test.ts` and `__tests__/helpers/openContentNames.ts`

**Frontend**
- [ ] The stored value: `types/gameSystem.ts`, the `GameSystem` value, in the order of `SUPPORTED_GAME_SYSTEMS`
- [ ] The sheet's type: `types/game-systems/mySystem.ts`, extending `SheetChrome`; `export *`, `CharacterDataBySystem` and `GameSystemCharacterData` in `types/game-systems/index.ts`; the `CharacterData` union in `types/index.ts`
- [ ] The sheet: `components/character-sheets/my-system/`, the sheet, view, editor and components; the editor takes `allowTokenPicture`; the view takes `onRoll` and marks what rolls; the editor and the view agree on what exists; opening and saving a sheet stores nothing different
- [ ] The browser entry: `game-systems/mySystem.ts`, named in `BUILT_IN` and in `perSystem` in `game-systems/registry.ts`; the system's line in `sheetPages.tsx`, `sheetWindows.tsx` (the view and the editor), `sheetRolls.ts`, `creatureRolls.ts` and `statBlocks.tsx`
- [ ] `utils/characterRolls.ts`: the function giving a sheet's rolls, which `sheetRolls.ts` names
- [ ] Tests that list their sheets: your sheet in each (see Testing), `storedSheetUntouched.test.tsx` among them

**Creatures (optional, see [Creature support](#creature-support-optional))**
- [ ] Decided from the rulebook whether creature values are **derived** or **printed**
- [ ] `utils/npcRolls.ts`: the function building a stat block's rolls, which `creatureRolls.ts` names (`noNpcRolls()` for a system that is not d20-based)
- [ ] For a creature model of its own: `CreatureModel` in `game-systems/entry.ts` and branches in `StatBlockEditor.tsx` and `CreatureLibrary.tsx`
- [ ] New `NpcStatBlock` fields added as **optional**, mirrored in `validators/statBlock.ts`
- [ ] `statBlockInitiative` in the system's rules, with its function in `utils/rules/initiative.ts` (two copies), if creature initiative can be worked out
- [ ] `game-systems/conditionLists.ts`: the system's list, named as `conditions` in its entry; `utils/conditions.ts`: the list handed on by name, `CONDITION_ABBREVIATIONS` and the lists in its test

**Docs (see [Documentation](#documentation))**
- [ ] The count in this guide's first paragraph, and its per-system tables
- [ ] `README.md`: the Character Sheets list and the Game Systems table
- [ ] `docs/USER_GUIDE.md` and `docs/PLAYER_GUIDE.md`
- [ ] `CHANGELOG.md`, with the database change under Upgrading; `docs/api-changes/unreleased.md`
- [ ] `backend/docs/API_DOCUMENTATION.yaml`
- [ ] `backend/DATABASE_MIGRATIONS.md` and `backend/prisma/README.md`
- [ ] The notice in both places (condition 4), with a header in each file that holds ORC material ([Files that hold ORC material](#files-that-hold-orc-material))

**Gates**
- [ ] Every gate in DEVELOPMENT.md passes, and the manual pass is done

Nothing to do in these, which ask the registry: `validateCharacterData` and the sheet's name field in `validators/game-systems/index.ts`, `getCharacterTemplate` in `utils/character-templates/index.ts`, the hit point and hit dice handlers in `websocket/handlers/characters.ts`, `utils/sheetFieldMigrations.ts`, which moves the fields of sheets written before 1.3.0 for a system whose entry has `oldFields` and leaves any other system's sheet as it is, `utils/gmNotes.ts`, which reads the GM's fields from the system's `gmOnlyFields` ([GM's Notes](#a-field-only-the-gm-sees-gms-notes)), and the three character scripts in `scripts/`: `migrate-sheet-fields.ts`, `migrate-characters.ts` and `validate-characters.ts`. The help of `validate-characters.ts` lists the systems its `--system` option takes from `SUPPORTED_GAME_SYSTEMS`.

---

## Game systems from a package

A game system can also be described by a file, a game system package, with no code of its own. [GAME_SYSTEM_PACKAGES.md](GAME_SYSTEM_PACKAGES.md) is the guide for someone writing one; this section is for someone working on CozyVTT. A platform administrator can import a package, which stores it as a row of `InstalledGameSystem` (the routes under `/api/admin/game-systems`; [ARCHITECTURE.md](ARCHITECTURE.md#installed-packages)) and loads it into the server's registry, where `systemEntry` answers its id with the entry below. A campaign, a character and a character template can then be on the package's system: the server checks and stores their sheets, keeps the GM-only parts to the GM and serves the package's starting sheets. The page draws a package's sheet, to read and to edit, in the Character Editor, the template editor and the windows over a character, and offers the packages the server would take where a campaign, a character or a character template is made (`CreateCampaignModal`, `NewCharacterModal`, `NewCharacterTemplateModal`); a campaign on a package is offered only that package's characters. Hit points and initiative at the table are read from a package's sheet ([below](#what-the-server-does-for-a-package-character)).

### What a package character's sheet stores

A built-in system's sheet is decided by a hand-written schema. A package's is built from the package by `sheetSchemaOf` and `buildSheetSchema` in `backend/src/game-systems/packageSchema.ts`. The sheet is one flat object: a key for each part, under the part's id, which is unique in the package.

| Part of the package | What the sheet stores under its id |
|---|---|
| `text` field | Text, within `SHEET_SHORT_TEXT_MAX` (`sheetShortTextSchema`); the name field is held by `sheetCharacterNameSchema`, as every sheet's name is: 1 to `SHEET_NAME_MAX` characters |
| `longtext` field or section | Text, within `SHEET_LONG_TEXT_MAX` |
| `number` field | A finite number within the field's `min` and `max` (`PACKAGE_NUMBER_MAX` either side of zero where it has none), whole unless `integer` is false. The package reader writes `integer` into every number field and number column (`validators/systemPackage/defaults.ts`): `true` where a file leaves it out, and `false` where a stored definition does, so a stored definition keeps the meaning it was installed with |
| `boolean` field | `true` or `false` |
| `select` field | The id of one of its options |
| `computed` field | Nothing. It is worked out from the sheet and never stored; a value sent for it is dropped |
| `resource` field or section | `{ current, maximum, temporary }`, each a whole number from 0 to `PACKAGE_NUMBER_MAX` (`packageResourcePartBounds`), `current` from `-PACKAGE_NUMBER_MAX` for the hit points resource that says `belowZero`, and a `current` nothing wrote reading as the maximum, or as 0 for a resource that says `starts: 'empty'` (`currentOrMaximum` in `utils/rules/hitPoints.ts`), as the built-in sheets' hit points are whole; `current` is not held to the maximum, as theirs is not. `maximum` is stored only when the package gives the resource no `max`, and `temporary` only when the resource has temporary points (`packageResourceStores`) |
| `list` section | `[{ id, text, checked }]`, within `SHEET_LIST_MAX`; `checked` only when the list is checkable |
| `table` section, free rows | `[{ id, <column id>: value }]`, within `FLEXIBLE_MAX_ROWS`; a computed column's cell is worked out and is not stored |
| `table` section, fixed rows | `{ <row id>: { <column id>: value } }`, for the rows the package lists; a label column's cell is the package's and a computed column's is worked out, so neither is stored |

Beside these are the keys every sheet carries, `themeColor` and `playerName`. Every key is optional, in the sheet and inside each part, and a key the package gives no place for is dropped on save. A group section has no key of its own: its fields sit at the top of the sheet. The reserved ids (`PACKAGE_RESERVED_IDS`) keep a part from taking a key CozyVTT uses on a sheet.

**`retired`: values no longer on the sheet.** A package character's or template's sheet may also hold `retired`, which the schema does not name and only the server writes. Its shape is in `utils/rules/packageRetired.ts`, the same file in both projects (held by `keepInStep.test.ts`): one entry per part id, the value as the sheet stored it, the part's label, type, choices, columns and fixed rows as the version it was stored under named them, that version, when it left, `gmOnly` for a value of a part only the GM read, and `earlier` for values of the same part that left before, the latest first. `retireForDefinition` in `backend/src/game-systems/retiredValues.ts` decides it for one sheet, given the definition it was stored under and the new one: a value the new version's schema refuses, or a part whose type changed (but for a text made a long text, which keeps each value that fits), moves into the record, piece by piece for a resource's numbers, a list's ticks and a table's cells and rows, and so does each value of a part only the GM read that the new version opens to everyone, whole and marked `gmOnly`; one the record keeps comes back where the part is again of the type it was stored under, or a long text for a text, the value fits and its place is empty (a cell is recorded with its column's type, `computed` included, so neither a cell kept from a computed column nor a computed field's value, which only a character file brings, ever comes back); every other value stays the same value. What it stores is checked against the new schema before it is kept. `services/retiredSheetValues.ts` runs it over every character and template on the package inside an administrator's update or restore ([ARCHITECTURE.md](ARCHITECTURE.md#installed-packages)), so a stored sheet is always valid under the installed version. A save keeps the stored record whatever the request sends (`sheetKeepingRetired`). A create never reads the request's record. A create from a character file (one naming `packageVersion`) goes through `sheetToCreate` in `backend/src/game-systems/createdSheet.ts`, which runs `retireForDefinition` with the installed definition on both sides, so what the installed version has no place for starts the record with the file's version, under its part's label and type or its key; a GM-only part's value only where the campaign's GM creates the character, never on a template. Any other create is held to the schema. A value comes back from the record only like to like: an open one to an open part, one only the GM read to a part only the GM reads. An entry leaves only by a discard (`sheetWithoutRetiredEntry`, `DELETE /api/characters/:id/retired/:partId` and the template's), offered by the panel's **Discard** where the host passes `onDiscardRetired`: the character's owner or GM, a template's editor; a value of a GM-only part is the GM's alone to discard. The record is bounded at 1 MB of JSON text (`PACKAGE_RETIRED_MAX_BYTES`); an update that would pass it is refused.

A package's presets are held to the same schema when the package is read (`validators/systemPackage/presets.ts`): a preset that the schema would refuse, or would keep less of than it holds, refuses the package.

### What is worked out

A computed field, a resource's maximum given by a formula, a roll's target and the number a placeholder stands for are worked out from the stored sheet by `utils/rules/packageSheet.ts`, the same file in both projects. [ARCHITECTURE.md](ARCHITECTURE.md#package-sheets) describes it.

### A package's registry entry

`packageEntry(definition)` in `backend/src/game-systems/packageEntry.ts` builds the entry of a package the reader has accepted, and works the package's checksum out itself (`definitionChecksum`). It refuses a package whose formulas cannot be read, or whose hit points or initiative field name the wrong kind of part. It is the third kind of `SystemEntry` in `registry.ts`, beside a built-in system's and no system's, and `kind` (`'builtIn'`, `'none'`, `'package'`) tells them apart. It gives every answer the others give:

| Answer | Where a package's comes from |
|---|---|
| `rules.nameField` | `sheet.nameField` |
| `rules.gmOnlyFields` | The ids of the stored parts marked `gmOnly`, which are top-level keys of the sheet. A GM-only computed field is not stored and is not listed |
| `rules.hitPoints` | The resource `table.hitPoints` names: `field` is its id, `temporary` whether it has temporary points, and `stopsAtZero` is `true` unless the resource says `belowZero` (the reader allows it on that resource alone). `null` when the package names none. Read with `rules.hitPointMaximum` by `packageHitPoints` in the shared `utils/rules/packageSheet.ts`, which the page's `hitPointRules` reads a held package by too |
| `rules.hitPointMaximum` | That resource's maximum, however it is given: the package's number, what its formula comes to on the sheet rounded down, or the `maximum` the sheet stores when the package gives none. Always a whole number from 1 to `PACKAGE_NUMBER_MAX`, or `null`: a maximum of 0 leaves nothing to damage or heal, so the table answers it as no hit points |
| `rules.characterInitiative` | `table.initiative`. A roll is the package's dice with the number of each placeholder in its place (`diceFilled`, which rounds a fraction down, as the sheet's roll buttons do, writes a number added that is below zero after `+` or `-` as the other sign and the number, `1d10 - 3`, and a number of dice below zero as 0, `0d6`), and `null` where a placeholder has no number, a die's size from the sheet is below 1, or the dice roller refuses the result. A field is `{ kind: 'fixed' }` with the field's number, labelled with the field's label, and `null` unless that is a whole number no further from zero than the largest total the dice roller gives (`PACKAGE_INITIATIVE_MAX`); zero is given without a sign. None, or no `table`, is `null` |
| `rules.hitDice`, `rules.statBlockScale` | `false` and `'standard'`: a package has no hit dice |
| `rules.statBlockInitiative` | `creatures.initiative`, settled as `characterInitiative` settles `table.initiative`, over the values of a stat block whose `gameSystem` is the package's id (`creatureInitiative` in the shared `utils/rules/packageCreatures.ts`). `null` for any other stat block, one keeping no values, a package without the block or its rule, and where the values give no answer: a value out of its part's bounds reads as none |
| `sheetSchema` | `buildSheetSchema(definition)` |
| `templates` | The presets, each begun from the `default` of every number field and frozen. `get()` gives the one named `blank`, which is added, holding the defaults alone, when the package has none of that name; `get` throws for a name the package has no preset of |
| `gmOnlyDefaults` | The id and `default` of each number field marked `gmOnly` that has one, in the package's order. `sheetWithGmDefaults` in `utils/gmNotes.ts` writes each the sheet does not hold into a new character (`POST /api/characters`, after a create by anyone but the GM has dropped the GM-only parts, and the copy route) and into one entering a campaign (`clearGmNotes`), so the GM finds the default where a player made the character, or a template left the part out |
| `sheetConversion`, `oldFields` | `null`, as for a built-in system with nothing to convert |
| `sheet` | The package's formulas read (`PackageSheet`), held in memory alone |
| `creatures` | For a package with a `creatures` block: the creature as a package of its own (`creatureSheetDefinition`), its formulas read (`buildCreatureSheet`, both in the shared `utils/rules/packageCreatures.ts`) and the schema of a creature's values (`buildCreatureValuesSchema`, kept by the package's checksum). `null` for a package without the block |

Only `hitPointMaximum` was added to `SystemRules` for packages; every system answers it.

### What a package creature's stat block stores

A package's creatures are described by its `creatures` block ([GAME_SYSTEM_PACKAGES.md](GAME_SYSTEM_PACKAGES.md#creatures)). A creature keeps the shared stat block (above) with its required `ac`, `speed` and six `abilities`, and adds one key, `values`: an object of the package's creature parts by id, each stored as the same part of a package character's sheet is (the table above), except that a table whose rows the GM adds keeps at most `PACKAGE_MAX_CREATURE_ROWS` (50) rows. A computed field is never stored. Where the package fixes or works out the hit points' maximum, the page's editor writes it into the creature's `hpMax` with every change, and leaves `hpMax` out while the values give no answer; the server does not work it out again; otherwise `hpMax` is typed by the GM, as for any creature.

When the package is updated or restored, every stat block labelled with it keeps the `values` the new version takes and has the rest written into its `notes` and further `traits` under the earlier version's labels (`creatureForVersion` in `backend/src/game-systems/creatureValues.ts`, run by `services/storedCreatureValues.ts` in the update's transaction); its label and `hpMax` stay as they were, and `values` goes where nothing is kept. A campaign archive's stat blocks meet the version installed here through the same split.

`NpcStatBlockSchema` (`backend/src/validators/statBlock.ts`) checks `values` for every writer (creatures, token templates, tokens, archives): an object, and then the schema of the package the stat block's `gameSystem` names, when the registry holds that package and it has a `creatures` block, enabled or not. What that schema does not name is dropped, a key named for what every object has among it. `values` on a stat block naming a built-in system, no system, a package the registry does not hold or one without the block is refused with `STAT_BLOCK_VALUES_REFUSED`. The `values` count towards the stat block's 64 KB.

The creature editors read the block. A package entry's `creatureModel` is `'package'` once its definition, with a `creatures` block, is held (`installedSystems.ts`), and no system's before that and for a package without the block. `statBlockEditing` (`npc-stat-blocks/creatureModel.ts`) decides how a stat block is edited from how it is read (`statBlockReading`): on the `'package'` model by `PackageStatBlockEditor.tsx`, which draws the block's sections with the package sheet editor's boxes, the hit points, the lists `texts` names and notes, keeps every other key as stored, names the stat block for the package on each change, and lists each stored number outside its part's bounds above the sections. A stat block labelled with a package whose definition the page does not hold, or holding `values` for a package held without the block, is shown read-only by `StatBlockNotHeld.tsx`, which fetches the definition (`useInstalledSystem`) and says "Loading game system…" only while that is under way; the Creature Library's form then saves the creature's own fields with the stat block as stored. A new creature is `blankStatBlock`: the envelope at `ac: 0`, `speed: ''` and every score 10, the `default` of each number field, and the hit points those give. A creature's rolls, initiative and stat block read the block (above).

### How installed packages are loaded

The registry answers for a package only while it holds its entry, and `backend/src/services/loadedGameSystems.ts` is what puts entries there.

| When | What runs |
|---|---|
| Before the server listens, after the built-in rows are ensured (`start()` in `server.ts`) | `loadInstalledSystemsAtStart`: every package row, enabled or not |
| After an import, update, restore, enable, disable or removal has committed, before the route answers (`services/installedGameSystems.ts`) | `reloadAfterChange(id)`: that one row |
| After a restore has replaced the database (`routes/admin.ts`) | `forgetInstalledSystems` as soon as the load commits, then `loadInstalledSystems` once the migrations and the sheet conversion have run |

Each row is read through `readStoredPackage` (`validators/systemPackage/read.ts`), every check an import makes but those on a file's bytes, and only what the reader accepts is handed to `packageEntry`. `packageEntry` alone would take a package the reader refuses (hit points, initiative or the name on a part only the GM reads), so nothing calls it on a stored definition directly. The registry keeps the entries in a `Map`, since a package's id may be the name of a member every object has, and freezes each definition. A change puts a new `Map` in the old one's place in one step, so a request reads a package as it was or as it is; loads run one after another, each reading the database when its turn comes.

**A row that cannot be read is left out and logged**, with up to five reasons, each a place in the definition and a fixed sentence. The registry then holds nothing for it, so every character and template on it is closed as described under [A field only the GM sees](#a-field-only-the-gm-sees-gms-notes): sent empty to everyone but the GM, changed by nobody, and nothing is written to them, until an administrator updates or removes it. Neither needs the old definition: an update brings each sheet to the new one with `before: null` (`retireForDefinition`), every key the new one does not take moving to the record under its own name, and a removal converts by the sheets alone (`UnreadSource` in `packageConversion.ts`). A value is the GM's in both unless the stored definition proves its part open: it is of this server's format (`PACKAGE_FORMAT`) and the part is found in `sheet.sections` or a group's `fields` without `gmOnly: true` (`provenOpenPartIds` in `game-systems/gmOnlyMarks.ts`, held to the reader's own `openPartIds` by `keepInStep.test.ts`). An update moves every other value of a character to the record as the GM's, whole where the new version would let everyone read its part; a removal gives every value of a character in a campaign to the GM's note, and drops and counts every other unproven value, as GM-only values are where there is no GM. `storedPackage-1.8.0.json` and `readStored.test.ts` hold the reader to what 1.8.0 stored ([DEVELOPMENT.md](DEVELOPMENT.md#changing-the-package-format)). If the database cannot be read at start, no package is held and the server starts all the same.

**A check on stored packages that gets stricter needs a path for rows already stored.** Every installed package is read again by the current reader at each start. A release that makes the reader refuse something an earlier release accepted would close every character of each package that has it, on upgrade, until an administrator updates or removes the package, and both would then treat every value as the GM's unless the stored definition proves its part open. So a stricter check comes with one of these, in the same release: the reader keeps accepting the old form in a stored row (`readStoredPackage`) while refusing it in a new file (`readSystemPackage`); or a migration rewrites the stored definitions; or the check is applied on import and update alone. A test that loads a row written by the previous release's rules belongs with it.

One process holds the registry. A script run beside the server holds its own: `validate:characters` loads the packages itself before it judges a sheet.

### What the server does for a package character

Every caller that asks the registry for an entry handles a package's by its `kind`.

| Where | For a package |
|---|---|
| A sheet on create and save (`validateCharacterData`, `validateStoredSheet` in `validators/game-systems/index.ts`) | Parsed by the entry's schema; a key that is no stored part is dropped. `data` that is no object is refused |
| The character's name (`applyIdentityToSheet`, `sheetNameFor`) | Written to, and read from, the package's name field |
| GM-only parts (`utils/gmNotes.ts`) | Every key in `rules.gmOnlyFields` is filtered, kept, cleared and left out as a built-in system's is. The GM is sent them as stored |
| Starting sheets (`GET /api/characters/templates/:gameSystem/:templateName`) | `blank` and each preset by name, from the entry's `templates` |
| Joining a campaign (`systemsCompatible`) | The same id, as for every system |
| Hit points and temporary hit points at the table (`websocket/handlers/characters.ts`), the roster's hit points and a save's `character.hp.updated` (`extractCharacterHp`) | Read through the entry's `rules`: the resource `table.hitPoints` names, against `rules.hitPointMaximum`. Damage, healing and a grant write `current` and, where the resource has them, `temporary`; a maximum the package gives is never written. A package naming no hit points answers as no system does |
| Hit dice at the table | None: a package has no hit dice |
| Initiative (`websocket/handlers/initiative.ts`) | Read through the entry's `rules.characterInitiative`, as `table.initiative` says: a roll with the sheet's numbers in its placeholders, rolled and logged as a built-in system's roll is; a field's whole number, placed with no dice and no dice log entry, as Horror d100's DEX is; `none`, a roll past the dice roller's limits, or a field with no whole number roll the default, as no system does |
| A creature | Its row may name a system CozyVTT ships, none, or the package its own campaign is on, enabled or not; any other package is refused (`creatureSystemAllowed` in `routes/creatures.ts`), since a row holds its package against removal. Its stat block may keep values for the package (below) |
| A campaign archive | The export writes the package's stored definition as `system-package.json`. An import keeps the package where it is installed and enabled, whichever version, and refuses the archive before anything is written otherwise (`campaignPackage` in `services/archiveSystemPackage.ts`); stat block values the installed version does not take go into notes and traits under the archive's labels ([ARCHITECTURE.md](ARCHITECTURE.md#installed-packages)) |

**What a request may name** is decided in two steps. `GameSystemSchema` (`validators/gameSystem.ts`) lets through a system CozyVTT ships, the value an older version gave one, and the id of a package the registry holds; anything else, of any type, is refused with the one sentence that names no id. The route then asks `systemIsOffered`: a new campaign and a new template take only an enabled package, and a new character takes a disabled one only in a campaign already on it. A campaign's system is never changed to or from a package.

**A sheet saved beside an update.** An update brings every sheet on the package to the new definition in its transaction, holding each row's lock while it does. A save of a package sheet (`PUT` of a character or a template with `data`) is therefore written under the row's lock and reads the stored record at that moment, and a write of a package sheet (a create, a copy, a save) reads the row's checksum inside its transaction and is undone with `409` `GAME_SYSTEM_CHANGED` when it is not the one the sheet was checked by (`holdToLoadedPackage` in `services/gameSystemAccess.ts`): a sheet checked by the definition an update has just replaced is never stored. A save that names the version it loaded is answered `409` `CHARACTER_CHANGED` before its sheet is checked, so a page opened before an update carries its edits onto the newest sheet, and nothing the update moved comes back. A save whose `systemChecksum` names the definition an update replaced is answered `409` `GAME_SYSTEM_CHANGED` even when the character itself did not change (`drawnOn`), and the page carries its edits over the same way, a value typed into a part the new version took away listed apart (`packageStaleSaveKeys`, which also names the new checksum for the save).

### When a package is removed

An administrator may remove a package that campaigns, sheets and creatures are on, once they confirm with its id (`DELETE /api/admin/game-systems/:id` with `confirmId`; `GET .../removal` counts first). [GAME_SYSTEM_PACKAGES.md](GAME_SYSTEM_PACKAGES.md#when-a-package-is-removed) says what each part becomes; this is where it is done.

| Piece | Where |
|---|---|
| A sheet as a Flexible sheet, every value kept, within the Flexible limits and within what a save may send (`CONVERTED_SHEET_BYTES_MAX`), and its GM-only parts as text | `sheetToFlexible` in `backend/src/game-systems/packageConversion.ts`. It never cuts. The largest sheet of the largest package a request can store converts whole (`src/__tests__/helpers/largestPackageSheet.ts`); a sheet whose values sit under labels much longer than what it stores (a 453 KB sheet of choices under 200-character labels writes out to some 9 MB) is converted again with each choice written as its option's id and one legend of the labels (`choice-labels`, and the GM's in the GM's text), and only one that still does not fit keeps, all as text, as many sections as fit and a last one, `rest-of-sheet`, saying where the rest went, and answers the rest as `rest`. A sheet its definition fails to convert is converted by the sheet alone, each key labelling its value, every value to the GM's text for a character in a campaign (`every`), the parts the definition marks `gmOnly` (`gmOnlyPartIds` in `gmOnlyMarks.ts`) to it for any other |
| The GM's notes for a character's GM-only parts, the rest of a sheet, or every value | `gmNotesFor`, the same file, by `kind`: one note, or several of at most `MAX_NOTE_CONTENT_LENGTH`, titled with the character's and the package's names (and ", rest of the sheet") within `MAX_NOTE_TITLE_LENGTH`, the first saying whose values they are |
| The rest of a character's sheet in no campaign, or a template's | `furtherSheets`, the same file: Flexible sheets of the same owner or author, named "(rest of the sheet, part 2)" and on, written one at a time by the walk, each within the limits a converted sheet is held to, with the same `converted` record |
| A labelled stat block as one of no system | `creatureAsNoSystem`, the same file, through the shared `creatureValuesAsText`; `statBlockWithText` writes the lines after the notes and into further traits, within the stat block's limits, for it and for a campaign archive's import |
| The walk over everything on the package, counting or converting | `services/gameSystemRemoval.ts`, in the removal's transaction (`removeGameSystem` in `services/installedGameSystems.ts`), each row read once its lock is taken |
| The record on a converted sheet | `converted` in `flexible.schema.ts`, `FlexibleConversionRecord` in `frontend/src/types/flexible-character-sheet.ts`, held together by `keepInStep.test.ts` |
| The values no longer on the sheet | `convertRetired`, the same file: every value of each part, `earlier` included, under its label and version, choices, columns and rows by the labels the record keeps, each to the GM's text or the open section by its own `gmOnly`; an entry not shaped as the server writes one goes to the GM's text whole |
| A save of a sheet drawn on a system or a version the row has since left | The editors send the `gameSystem` and the package `checksum` the sheet was drawn with, and `drawnOn` in `services/gameSystemAccess.ts` refuses it with `409` `GAME_SYSTEM_CHANGED` before `updatedAt` is compared; a save that read the row before the conversion is refused with `409` at the write (`stillOnSystem` in the `PUT` of `routes/characters.ts` and `routes/characterTemplates.ts`), so the old sheet is never written over the converted one. The editor's reapply step (`useStaleSaveReapply`) carries nothing onto a newest version on another system, and says so |
| A hit point change at the table, and a discard of a value no longer on the sheet | Each reads the row's game system again under the row's lock (`lockedOnSystem` in `websocket/handlers/characters.ts`; the discard routes), so neither writes into a sheet converted meanwhile; a discard on a sheet not on a package answers as for a value not kept |

A removal ends as every change an administrator makes does: the registry drops the entry (`reloadAfterChange`), and the campaigns it took off the package are told at the table (`tellTables` in `routes/adminGameSystems.ts`).

## Game content sources

CozyVTT's sheets hold the structure of a game's rules (attribute names, skill lists, formulas, what a sheet records) in CozyVTT's own sentences. They hold no rulebook text, adventures, stat blocks or artwork. Every game system in CozyVTT uses rules published under an open licence, under a CozyVTT name, and shows that licence's notice.

**Settle these nine things before you write any code for a new system.** If one cannot be met, open an issue and stop.

1. **An open licence.** The system's rules are published under an open licence: one whose own text lets anyone use the rules in any software, with nothing further to ask for. Name the licence and link it in the issue and in the pull request.
2. **A CozyVTT name.** The system gets a label of CozyVTT's own, made of the rules' licence and the kind of game. Its enum value and stored keys use that name too. Add it as the `label` of the system's entry, in its own file in `frontend/src/game-systems/` ([The browser entry](#the-browser-entry)).
3. **Our own sentences.** Content comes only from the open document, and every sentence is written in CozyVTT's own words. Take the mechanics (numbers, lists of skills, formulas) and write the prose yourself. Anything the licence marks as closed or reserved stays out.
4. **Its notice is shown.** Add the licence's required notice to [`GAME_CONTENT_NOTICES.md`](../GAME_CONTENT_NOTICES.md), which links every licence in use, and to `frontend/src/constants/gameContentNotices.ts`, as a list of its own that the system's entry in the frontend's registry names as `notice`, which the **About CozyVTT** window shows. A test checks the two against each other. For rules under the ORC License, list each file that holds them in [Files that hold ORC material](#files-that-hold-orc-material) and give it the header shown there.
5. **The names check knows it.** Tracked files call a system by its CozyVTT name, and `scripts/tests/test_system_names.py` fails on a line or a path that names a game, its publisher or its setting, outside the licence attribution lines. Add the new system's names of that kind to it as a new encoded group in `GROUPS`, with samples of each name form in the test (the file stores them hex-encoded, so the list itself does not name them). Join the words of a name with `[\s_-]+`, so a file name's hyphens and underscores count, and match a name no ordinary word shares in any letter case, outside identifiers, paths and web addresses, as the existing groups do.
6. **Say what you changed.** CC BY 4.0 asks a work to say whether it changed the material. Beside the credit, on a line of its own and apart from any sentence the licensor asks for word for word, say that CozyVTT changed it, as the 5E notice's "reformatted and, in places, reworded" line does.
7. **Rules features stay open.** A feature that expresses rules under the ORC License offers those rules under the ORC License as well, as its share-alike terms ask, so it goes in the file table below like any other.
8. **The numbers and the structure too.** The numbers, formulas, skill lists, base values and the sheet's structure come from the open document too. Credit a licence only for what comes from its document.
9. **Every source checked.** Check the licence of any source the content passes through on its way to CozyVTT, such as a site or an API that serves an open document in another form, as well as the document's own.

Tracked files never write a game's, a publisher's or a setting's name, in code, comments, tests, docs, the changelog or a commit message; say "the system's publisher".

**The Horror d100 skill labels.** `frontend/src/constants/horrorD100SkillNames.ts` lists the skills for the sheet and its roll menu: the open d100 rules' six categories, each skill in its place, the name a specialty is shown under (**Knowledge (Occult)**, **Language (Latin)**, or the skill's own name while the specialty has none), and which skills take an experience check. The names and base chances themselves are in `utils/rules/horrorD100.ts`, by the key the sheet stores each skill under (`fineManipulation`, `languageOwn`, the `knowledge` list). A weapon's `skill` is free text, so `horrorD100WeaponSkillRating` there reads the names the sheet lists (**Brawl**, **Firearm (Handgun)**, **Melee Weapon (Sword)**), a specialty alone (**Sword**), an own skill's name, and the forms the sheet printed before it was rebuilt (its two groups of combat skills under their former names with the weapon in brackets, or a firearm's kind alone), so a weapon typed on an older sheet still rolls at its skill.

---

## Files that hold ORC material

These files hold material under the ORC License, beside CozyVTT's own code under the AGPL-3.0. [GAME_CONTENT_NOTICES.md](../GAME_CONTENT_NOTICES.md) has the notices, and says that CozyVTT offers the rules these files express under the ORC License. Each file starts with this header, and a backend test (`documentedFacts.test.ts`) checks that every file named here has it:

```ts
// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.
```

A guide starts with the same two lines as HTML comments, saying *text* where these say *code*, and a JSON file, which can hold no comment, is covered by this list alone. When you add rules from an ORC document to a file, add the file here and give it the header; when a file no longer holds any, take it out of both.

The Horror d100 sheet follows the open d100 rules: its characteristics and their rolls, its derived attributes, its skills with their categories and base chances, its weapons table and damage notation, three of its four conditions (Dying is CozyVTT's name for the state at 0 hit points) and its terms are that document's, written in CozyVTT's own sentences, as are the professions, weapons, wealth levels and equipment names in the example characters. The rows below list every file outside the tests that holds them; test files and their fixtures repeat the same names and numbers. The sheet's arrangement, its header colours and its titled notes are not from that document.

| System | Files | What they hold |
|---|---|---|
| Fantasy d20 | `frontend/src/components/character-sheets/fantasy-d20/FantasyD20CharacterEditor.tsx`, `frontend/src/components/character-sheets/fantasy-d20/FantasyD20CharacterView.tsx`, `frontend/src/components/character-sheets/fantasy-d20/attributeNames.ts`, `frontend/src/components/character-sheets/fantasy-d20/spellcastingEntries.ts`, `frontend/src/components/character-sheets/fantasy-d20/components/BulkTracker.tsx`, `frontend/src/components/character-sheets/fantasy-d20/components/FeatsList.tsx`, `frontend/src/components/character-sheets/fantasy-d20/components/ProficiencyIndicator.tsx`, `frontend/src/components/character-sheets/fantasy-d20/components/StrikesList.tsx` | The sheet's editor and view, and the parts they share: proficiency ranks, Bulk, feats, Strikes and spellcasting |
| Fantasy d20 | `frontend/src/types/game-systems/fantasyD20.ts`, `backend/src/validators/game-systems/fantasyD20.schema.ts` | What the sheet records |
| Fantasy d20 | `frontend/src/utils/rules/fantasyD20.ts`, `backend/src/utils/rules/fantasyD20.ts` | The sheet's arithmetic |
| Fantasy d20 | `frontend/src/components/campaign/npc-stat-blocks/fantasyD20StatBlock.ts`, `frontend/src/components/campaign/npc-stat-blocks/FantasyD20ProficiencyEditor.tsx` | Creature stat blocks: level, printed modifiers, the three saves |
| Fantasy d20 | `frontend/src/utils/rollModes.ts`, `frontend/src/game-systems/fantasyD20.ts` | Fortune and Misfortune on a d20 roll |
| Fantasy d20 | `frontend/src/components/campaign/map/aoeGeometry.ts` | A cone as a quarter circle |
| Fantasy d20 | `frontend/src/utils/geometry.ts` | Diagonal movement where every second diagonal costs double |
| Both | `frontend/src/utils/rules/hitPoints.ts`, `backend/src/utils/rules/hitPoints.ts`, `backend/src/websocket/handlers/characters.ts` | Fantasy d20: temporary hit points and damage. Horror d100: hit points that go below 0, and no temporary ones |
| Fantasy d20 | `frontend/src/utils/npcRolls.ts`, `frontend/src/utils/rollPurposes.ts` | The rolls a creature offers, its saves among them, and the names rolls carry, such as a Strike |
| Fantasy d20 | `frontend/src/constants/statBlockLimits.ts`, `backend/src/validators/statBlockLimits.ts`, `backend/src/validators/statBlock.ts` | A creature's highest values, some set from the creature-building numbers |
| Fantasy d20 | `frontend/src/constants/sheetLimits.ts`, `backend/src/validators/game-systems/sheetLimits.ts` | A sheet's highest values, some set from the rules' numbers |
| Fantasy d20 | `backend/src/utils/character-templates/fantasyD20-templates.ts`, `Examples/fantasy_d20_character.json`, `Examples/fantasy_d20_character_minimal.json` | The example characters |
| Horror d100 | `frontend/src/components/character-sheets/horror-d100/HorrorD100CharacterEditor.tsx`, `frontend/src/components/character-sheets/horror-d100/HorrorD100CharacterView.tsx`, `frontend/src/components/character-sheets/horror-d100/sheetForm.ts` | The sheet: its sections and labels in the open d100 rules' terms, such as **Profession**, **Power Points**, **Damage Modifier** and **Major Wound**, and what follows a characteristic or Knowledge (Blasphemous Lore) as it changes |
| Horror d100 | `frontend/src/components/character-sheets/horror-d100/components/CharacteristicBlock.tsx`, `frontend/src/components/character-sheets/horror-d100/components/SanityTracker.tsx`, `frontend/src/components/character-sheets/horror-d100/components/SkillsList.tsx`, `frontend/src/components/character-sheets/horror-d100/components/WeaponsList.tsx`, `frontend/src/components/character-sheets/horror-d100/components/ArmorList.tsx`, `frontend/src/components/character-sheets/horror-d100/components/OriginalValues.tsx` | The characteristic rolls, Sanity and its maximum, the skill list with its base chances and experience checks, a weapon's damage with the damage modifier, armor values, and the rules' names for the values a converted character held before |
| Horror d100 | `frontend/src/components/character-sheets/horror-d100/specialisations.ts` | The Firearm, Knowledge, Melee Weapon and Science specialties offered, with their base chances |
| Horror d100 | `frontend/src/constants/horrorD100SkillNames.ts` | The skill categories, the name each skill and specialty is listed under, such as **Drive (Automobile)**, **Research** and **Status**, and which skills take an experience check |
| Horror d100 | `backend/src/utils/rules/horrorD100.ts`, `frontend/src/utils/rules/horrorD100.ts` | The sheet's rules: the characteristic rolls, hit points, the major wound level, power points, the damage modifier table, the experience bonus, MOV, maximum Sanity, every skill with its base chance, and the weapon skill names its reader accepts, such as **Firearm (Rifle)** |
| Horror d100 | `frontend/src/types/game-systems/horrorD100Sheet.ts`, `backend/src/validators/game-systems/horrorD100Sheet.schema.ts` | What the sheet records: the characteristics and the skill list |
| Horror d100 | `backend/src/legacy/horrorD100Sheet.ts` | The conversion of a sheet from before 1.7.0, which places each old value under the open d100 rules' characteristic or skill |
| Horror d100 | `frontend/src/game-systems/conditionLists.ts`, `frontend/src/utils/conditions.ts` | The four conditions a character can be under, and their badge codes |
| Horror d100 | `backend/src/utils/character-templates/horrorD100-templates.ts`, `Examples/horror_d100_character.json`, `Examples/horror_d100_character_minimal.json` | The example characters' professions, specialties, weapons, wealth levels and equipment names |
| Both | `frontend/src/utils/rules/initiative.ts`, `backend/src/utils/rules/initiative.ts`, `backend/src/websocket/handlers/initiative.ts` | Initiative: Fantasy d20 from Perception or a skill, Horror d100 in Dexterity order |
| Both | `frontend/src/utils/characterRolls.ts` | The rolls a sheet offers: Fantasy d20 saves and skills, Horror d100 characteristic rolls and skill rolls |
| Both | `frontend/src/components/campaign/npc-stat-blocks/creatureModel.ts`, `frontend/src/components/campaign/npc-stat-blocks/StatBlockEditor.tsx`, `frontend/src/components/campaign/npc-stat-blocks/FantasyD20StatBlockView.tsx`, `frontend/src/components/campaign/npc-stat-blocks/HorrorD100StatBlockView.tsx`, `frontend/src/game-systems/horrorD100.ts`, `frontend/src/components/campaign/CreatureLibrary.tsx`, `frontend/src/types/index.ts` | How each system's creature is recorded, edited and shown |
| Both | `docs/USER_GUIDE.md`, `docs/PLAYER_GUIDE.md`, `docs/GM_GUIDE.md`, `docs/GAME_SYSTEMS.md` | The guides' descriptions of the two sheets and the open rules' terms they use |
