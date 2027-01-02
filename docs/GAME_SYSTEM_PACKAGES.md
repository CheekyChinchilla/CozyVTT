# CozyVTT — Game System Packages

A game system package is one file that describes a game system to CozyVTT: what is on its character sheet, which numbers are worked out from others, what its roll buttons roll, and what the table needs to know about it (where hit points are, how initiative is settled, which conditions a token can have).

This guide is for someone writing such a file. It describes the file and nothing else. You need a text editor and patience with punctuation; you do not need to be a programmer.

Three things to know before you start:

- **A package is data.** It holds no program code and no pictures, and nothing in it is fetched or run. Every name and label in it is plain text.
- **A package is its author's content.** CozyVTT ships none: the only packages in this repository are two examples for games invented to show the format, the one on this page, with a new version of it and a character to [try it with](#try-it), and [a small pool game](#a-pool-game-to-start-from).
- **The administrator who installs a package is responsible for having the right to use it** on their CozyVTT instance.

---

## Table of Contents

1. [The file](#the-file)
2. [A first look](#a-first-look)
3. [What a package cannot do yet](#what-a-package-cannot-do-yet)
4. [Recipes](#recipes)
5. [Reading a refusal](#reading-a-refusal)
6. [The keys of a package](#the-keys-of-a-package)
7. [Ids](#ids)
8. [Sections](#sections)
9. [Fields](#fields)
10. [Tables](#tables)
11. [Rolls](#rolls)
12. [Formulas](#formulas)
13. [What the table needs: `table`](#what-the-table-needs-table)
14. [Lookups](#lookups)
15. [Presets](#presets)
16. [Creatures](#creatures)
17. [A new version of a package](#a-new-version-of-a-package)
18. [When a package is removed](#when-a-package-is-removed)
19. [Campaigns moved between servers](#campaigns-moved-between-servers)
20. [Before you publish](#before-you-publish)
21. [Limits](#limits)
22. [The whole example](#the-whole-example)
23. [Try it](#try-it)

---

## The file

A package is a single text file in **JSON**, a common way to write structured data: `{ }` around a set of named values (an *object*), `[ ]` around a list, `"double quotes"` around every name and every text, and commas between entries. A JSON file has no comments.

| Rule | What breaks it |
|---|---|
| The file is JSON, saved as UTF-8 (the usual encoding; most editors use it unless told otherwise) | A missing comma or quote, a comma after the last entry of a list, text saved in another encoding |
| The file is one object | A file that is a list, or a bare text |
| No object writes the same key twice | `"label": "Grit", "label": "Might"` in one object. A key written with an escape is the key it spells, so `"\u006cabel"` beside `"label"` is the same key twice |
| It is no larger than 1 MB | Pasting whole rulebooks into it |
| Objects and lists sit at most 32 levels inside one another | Not something a real package comes near |
| Every key is one this guide names, spelled and capitalised the same way | `"Label"` for `"label"`, a key from another tool, a note to yourself |
| No key anywhere is named `__proto__`, `constructor` or `prototype` | These three names are never allowed |
| No key anywhere holds a backslash (`\`) | Not something a real package has: every key is one this guide names, or an id |
| Text holds no control characters other than line breaks and tabs, and no invisible format characters (marks that change the direction of text, zero width spaces, soft hyphens and the like) or invisible line breaks. The two joiners that some scripts and many emoji are written with are allowed | Text pasted from a terminal, a broken export, a web page, or a document that mixes left-to-right and right-to-left writing |
| Numbers are ordinary numbers | `1e999`, which is too large to read |

A file that is not JSON is refused with the line and the column of its first mistake, counted from 1, and the few characters of that line around it, such as `The first mistake is on line 24 at column 11: {` where the comma before that `{` is missing. Most editors show the line and column you are on.

The format is strict on purpose: a file with a key CozyVTT does not know is not a valid package, so a typing mistake is found at once instead of being ignored.

The order of the keys does not matter, and neither do spaces or line breaks between them. Two files that differ only in those are the same package.

Where this guide gives a limit in characters, a character is one Unicode symbol: an accented letter written as one symbol counts as one, and so does an emoji made of one symbol. The one exception is a condition's name, noted under [Limits](#limits).

## A first look

The smallest useful package: a sheet with a name and one number, and a roll button on the number.

```json
{
  "cozyVttPackage": 1,
  "id": "one-stat",
  "name": "One Stat",
  "version": "1.0.0",
  "licence": { "name": "CC0 1.0" },
  "sheet": {
    "nameField": "name",
    "sections": [
      {
        "id": "basics",
        "type": "group",
        "title": "Basics",
        "fields": [
          { "id": "name", "label": "Name", "type": "text" },
          { "id": "pluck", "label": "Pluck", "type": "number", "min": 1, "max": 10, "roll": { "dice": "1d20 + {pluck}" } }
        ]
      }
    ]
  }
}
```

[The whole example](#the-whole-example) at the end of this guide uses every part of the format.

## What a package cannot do yet

A package is read by a fixed set of rules, so some things a game asks for cannot be written in one yet. Each is in CozyVTT's [list of future features](FUTURE_FEATURES.md#user-facing).

| What | What you can do today |
|---|---|
| Dice kept as text on the sheet, such as "2d8" in a `text` field or column, rolled from a button | Keep the number of dice and the size of the die in two `number` fields or columns and write the roll as `{dice}d{die}` (see [Rolls](#rolls)); or leave the text for the player to type into the dice roller |
| A count of successes whose number or faces come from the sheet, a face that takes a success away, or a face that is rolled again | Write the number or the faces into the roll, as `{pool}d6>=5` (see [Counting successes](#counting-successes)); the dice log shows every die, so the table reads the rest by eye |
| Exploding dice, rolled again on their highest face | None: the dice roller does not roll them |
| A formula outside a table that reads a cell of its `computed` column, and more than one roll on a field | A `computed` field that works the value out again from what the column reads, such as `trades.caulk.value + floor(grit / 10)`; for several rolls, a table whose rows each have them, with [`rowRolls`](#several-rolls-on-a-row), or a second field with a `roll` of its own |
| A formula that reads a `select`, or adds up the rows of a `free` table or the entries of a list | A `number` field the player sets, such as the hit die a choice gives or the weight carried, or a `boolean` for each choice a formula needs |
| A section shown only for some characters | Say in the section's title who it is for |
| Pictures: a cover, a badge or token art | None: a package names its badge's colour |

## Recipes

Eight common shapes, each ready to paste into the `sections` list of your `sheet`, with a comma between it and the section before. Change the ids, labels and rows to your game's.

### A d20 skill list

A table with a row for each skill, a box for the player's bonus and a roll button on each row, which rolls a d20 and adds that row's bonus:

```json
{
  "id": "skills",
  "type": "table",
  "title": "Skills",
  "rows": "fixed",
  "columns": [
    { "id": "skill", "label": "Skill", "type": "label" },
    { "id": "trained", "label": "Trained", "type": "boolean" },
    { "id": "bonus", "label": "Bonus", "type": "number", "min": -10, "max": 30 }
  ],
  "fixedRows": [
    { "id": "climb", "labels": { "skill": "Climb" } },
    { "id": "notice", "labels": { "skill": "Notice" } },
    { "id": "sneak", "labels": { "skill": "Sneak" } },
    { "id": "talk", "labels": { "skill": "Talk" } }
  ],
  "rowRoll": { "dice": "1d20 + {bonus}" }
}
```

The player works each bonus out and types it in. For a total the sheet works out, see [A skill list with worked-out totals](#a-skill-list-with-worked-out-totals).

### A skill list with worked-out totals

The same table with a `computed` column that adds a training bonus, set once for the sheet, to each trained skill. The roll button on each row adds the row's total:

```json
{
  "id": "training",
  "type": "group",
  "title": "Training",
  "fields": [
    { "id": "proficiency", "label": "Training bonus", "type": "number", "min": 0, "max": 6, "default": 2 }
  ]
},
{
  "id": "skills",
  "type": "table",
  "title": "Skills",
  "rows": "fixed",
  "columns": [
    { "id": "skill", "label": "Skill", "type": "label" },
    { "id": "trained", "label": "Trained", "type": "boolean" },
    { "id": "bonus", "label": "Bonus", "type": "number", "min": -5, "max": 10 },
    { "id": "total", "label": "Total", "type": "computed", "formula": "if(trained, bonus + proficiency, bonus)" }
  ],
  "fixedRows": [
    { "id": "climb", "labels": { "skill": "Climb" } },
    { "id": "notice", "labels": { "skill": "Notice" } },
    { "id": "sneak", "labels": { "skill": "Sneak" } },
    { "id": "talk", "labels": { "skill": "Talk" } }
  ],
  "rowRoll": { "dice": "1d20 + {total}" }
}
```

With a Training bonus of 2, Climb with a Bonus of 3 and Trained ticked has a Total of 5, and its button rolls `1d20 + 5`. Untick Trained and the Total is 3. The player types only the Bonus; a row's Total and its button appear once its Bonus has a number. See [A column worked out](#a-column-worked-out) for what such a column may read.

### A percentile skill list

A table of skills rolled on a d100 against their value, with a tick for the skills improved this session:

```json
{
  "id": "skills",
  "type": "table",
  "title": "Skills",
  "rows": "fixed",
  "columns": [
    { "id": "skill", "label": "Skill", "type": "label" },
    { "id": "value", "label": "Value", "type": "number", "min": 0, "max": 99 },
    { "id": "improved", "label": "Improved", "type": "boolean" }
  ],
  "fixedRows": [
    { "id": "climb", "labels": { "skill": "Climb" } },
    { "id": "notice", "labels": { "skill": "Notice" } },
    { "id": "sneak", "labels": { "skill": "Sneak" } },
    { "id": "talk", "labels": { "skill": "Talk" } }
  ],
  "rowRoll": { "dice": "1d100", "target": "value" }
}
```

The dice log names each roll with the row's value as its target, such as "Climb - target: 45", and the players compare the total with it.

### A weapon list that rolls to hit and for damage

A table the player adds a row to for each weapon carried, with two roll buttons on each row: one rolls a d20 and adds the weapon's attack bonus, the other rolls the weapon's damage dice and adds its damage bonus:

```json
{
  "id": "weapons",
  "type": "table",
  "title": "Weapons",
  "rows": "free",
  "columns": [
    { "id": "weapon", "label": "Weapon", "type": "text" },
    { "id": "attack", "label": "Attack", "type": "number", "min": -5, "max": 15 },
    { "id": "dice", "label": "Dice", "type": "number", "min": 1, "max": 4 },
    { "id": "die", "label": "Die", "type": "number", "min": 2, "max": 12 },
    { "id": "bonus", "label": "Bonus", "type": "number", "min": -5, "max": 10 }
  ],
  "rowRolls": [
    { "dice": "1d20 + {attack}", "label": "Attack" },
    { "dice": "{dice}d{die} + {bonus}", "label": "Damage" }
  ]
}
```

With a Hand axe at an Attack of 4, Dice 1, Die 6 and Bonus 2, its **Attack** button rolls `1d20 + 4` and its **Damage** button rolls `1d6 + 2`. Each button appears once the boxes its roll reads have numbers, so a row with an Attack and no damage dice has only **Attack**. See [Several rolls on a row](#several-rolls-on-a-row).

### A 2d6 move

Three stats, each with a move that rolls 2d6 and adds the stat, a count of bruises that starts at 0, and a move that adds a stat and takes the bruises off:

```json
{
  "id": "stats",
  "type": "group",
  "title": "Stats",
  "columns": 2,
  "fields": [
    { "id": "nerve", "label": "Nerve", "type": "number", "min": -3, "max": 3, "default": 0, "roll": { "dice": "2d6 + {nerve}", "label": "Face danger" } },
    { "id": "wits", "label": "Wits", "type": "number", "min": -3, "max": 3, "default": 0, "roll": { "dice": "2d6 + {wits}", "label": "Read a room" } },
    { "id": "heart", "label": "Heart", "type": "number", "min": -3, "max": 3, "default": 0, "roll": { "dice": "2d6 + {heart}", "label": "Reach out" } },
    { "id": "push", "label": "Push through", "type": "computed", "formula": "nerve - bruises.current", "roll": { "dice": "2d6 + {push}" } }
  ]
},
{
  "id": "bruises",
  "type": "resource",
  "title": "Bruises",
  "max": 6,
  "starts": "empty"
}
```

With Nerve at -1, **Face danger** rolls `2d6 - 1`. The dice log shows the total, and the table reads it against your game's results, such as 10 or more.

### A pool read by its highest die

A table with a row for each action, a box for the player's rating in it and a roll button on each row, which rolls as many six-sided dice as the rating and keeps the highest, or two dice keeping the lower when there are none. An **Extra dice** box above the table holds dice added for one roll, such as a die for a friend's help: the player sets it before the roll with its plus and minus buttons, on the sheet or in the **Roll...** menu, a `computed` column adds it to the rating, and it goes back to 0 after the roll:

```json
{
  "id": "this_roll",
  "type": "group",
  "title": "This roll",
  "fields": [
    { "id": "added_dice", "label": "Extra dice", "type": "number", "min": 0, "max": 3, "default": 0, "afterRoll": "reset" }
  ]
},
{
  "id": "ratings",
  "type": "table",
  "title": "Ratings",
  "rows": "fixed",
  "columns": [
    { "id": "action", "label": "Action", "type": "label" },
    { "id": "rating", "label": "Rating", "type": "number", "min": 0, "max": 4 },
    { "id": "pool", "label": "Pool", "type": "computed", "formula": "rating + added_dice" }
  ],
  "fixedRows": [
    { "id": "climb", "labels": { "action": "Climb" } },
    { "id": "notice", "labels": { "action": "Notice" } },
    { "id": "sneak", "labels": { "action": "Sneak" } },
    { "id": "talk", "labels": { "action": "Talk" } }
  ],
  "rowRoll": { "dice": "{pool}d6kh1", "zeroPool": "2d6kl1" }
}
```

With Sneak at 3 and no extra dice, its button rolls `3d6kh1`, and the highest die showing is the result. The dice log shows every die rolled, the others struck through, so the table can see when two dice show the highest face. With Sneak at 0, the button rolls `2d6kl1`: two dice, keeping the lower (see [A pool with no dice](#a-pool-with-no-dice)). With Sneak at 2 and Extra dice at 1, the button rolls `3d6kh1`, and Extra dice is back at 0 for the next roll (see [A number that goes back after a roll](#a-number-that-goes-back-after-a-roll)). A rating's button appears once a number is written in its box, 0 included. An empty Extra dice box counts as 0, its starting value, so a sheet made before the box was added rolls Sneak at 3 as `3d6kh1` too, and saves nothing after the roll.

### A pool that counts successes

A table with a row for each craft, a box for the number of dice the player has in it and a roll button on each row, which rolls that many six-sided dice and counts the dice showing 5 or 6:

```json
{
  "id": "crafts",
  "type": "table",
  "title": "Crafts",
  "rows": "fixed",
  "columns": [
    { "id": "craft", "label": "Craft", "type": "label" },
    { "id": "pool", "label": "Dice", "type": "number", "min": 0, "max": 10 }
  ],
  "fixedRows": [
    { "id": "carve", "labels": { "craft": "Carve" } },
    { "id": "forge", "labels": { "craft": "Forge" } },
    { "id": "stitch", "labels": { "craft": "Stitch" } },
    { "id": "weave", "labels": { "craft": "Weave" } }
  ],
  "rowRoll": { "dice": "{pool}d6>=5" }
}
```

With Forge at 4, its button rolls `4d6>=5`, and the total is how many of the four dice show 5 or 6. The dice log marks each die that counted and dims the others. With Forge at 0, the button rolls `0d6>=5`: no dice, so no successes, and the total is 0. Where your game rolls something else for an empty pool, give the roll a `zeroPool` (see [A pool with no dice](#a-pool-with-no-dice)). A craft's button appears once a number is written in its box, 0 included.

A success that does not come from the dice, such as one for good tools, is added after the count, with spaces around the plus: with `"rowRoll": { "dice": "{pool}d6>=5 + 1" }` and Forge at 4, the button rolls `4d6>=5 + 1`, and the total is the dice that show 5 or 6, plus one.

The number the dice are counted against is written into the roll. The table under [What a package cannot do yet](#what-a-package-cannot-do-yet) still lists a count whose number comes from the sheet, a face that takes a success away and a face that is rolled again.

### A pool that counts some faces

The same kind of table, for a game where some faces count and one counts twice: each die showing 2 or 4 counts one success, each die showing 6 counts two, and 1, 3 and 5 count nothing:

```json
{
  "id": "charms",
  "type": "table",
  "title": "Charms",
  "rows": "fixed",
  "columns": [
    { "id": "charm", "label": "Charm", "type": "label" },
    { "id": "pool", "label": "Dice", "type": "number", "min": 0, "max": 10 }
  ],
  "fixedRows": [
    { "id": "beckon", "labels": { "charm": "Beckon" } },
    { "id": "hush", "labels": { "charm": "Hush" } },
    { "id": "ward", "labels": { "charm": "Ward" } }
  ],
  "rowRoll": { "dice": "{pool}d6=2,4,6x2" }
}
```

With Ward at 5, its button rolls `5d6=2,4,6x2`. Dice showing 2, 6, 3, 4 and 6 count 1, 2, 0, 1 and 2, so the total is 6, and the dice log marks each 6 as counted twice. With Ward at 0 the button rolls no dice, and the total is 0.

The faces are listed one by one, in any order, with `x2` after a face that counts twice. A range such as `=4-6` is refused: a game that counts 4, 5 and 6 writes `{pool}d6=4,5,6`. The table under [What a package cannot do yet](#what-a-package-cannot-do-yet) still lists faces that come from the sheet and a face that takes a success away.

Dice added for one roll work as in [A pool read by its highest die](#a-pool-read-by-its-highest-die): an **Extra dice** field with `"afterRoll": "reset"`, the `pool` column renamed `rating`, and a `computed` column `pool` with the formula `rating + added_dice`, so the roll stays `{pool}d6=2,4,6x2` and Extra dice goes back to 0 after it.

## Reading a refusal

**Preview** lists every reason a file is refused, up to 50 at a time. Each one says where it is and what is wrong:

```text
Makings (makings) › Grit (grit) › default: This must be a whole number, since integer is not false.
Path: sheet.sections.1.fields.0.default
```

| Part | How to read it |
|---|---|
| The first line, before the colon | Where the mistake is: each section and part by its title and its id, then the key inside it, here the `default` of the field `grit` in the section `makings`. A list entry with no title is counted from 1 (`entry 2`), and a section or part whose title and id cannot be shown is named by its list and its position from 1 (`sections 2`) |
| After the colon | What is wrong there |
| `Path` | The same place as the keys that lead to it, with dots between them. A list position here counts from 0, so `sections.1` is the second section. A key of your own, such as a lookup's id, is written in quotes |
| The whole file | The mistake is in the file as a whole, such as JSON that cannot be read, which names the line and column of its first mistake |

Fix the first few, preview again, and repeat: one mistake can cause others further on, and a later check runs only once the earlier ones pass.

## The keys of a package

These are the keys at the top of the file. A key marked *required* must be there; the others may be left out.

| Key | | What it holds |
|---|---|---|
| `cozyVttPackage` | required | The number `1`: the version of this format. |
| `id` | required | The package's own id: 3 to 40 lowercase letters, digits and hyphens, starting with a letter or a digit, such as `brine-and-bellows`. It cannot be the name CozyVTT stores for one of its built-in game systems, nor differ from one only by letter case, hyphens and underscores (the id of a built-in system written as one word is refused too). Nine words CozyVTT uses for other things are also refused: `null`, `undefined`, `none`, `flexible`, `preview`, `true`, `false`, `constructor` and `prototype`. |
| `name` | required | The game system's name as people see it. Up to 200 characters, and not blank. |
| `version` | required | The version of your package: three numbers of up to five digits each with dots between them, such as `1.0.0`. |
| `licence` | required | An object with `name` (required, up to 200 characters), the licence your package is under, and `notice` (up to 5,000 characters), the credit or notice that licence asks to be shown. Anyone signed in sees both in **About CozyVTT** while the package is enabled, as plain text with its line breaks kept: no Markdown, no HTML, and web addresses are not made links. |
| `sheet` | required | An object with `nameField` (required), the id of the text field that holds the character's name, and `sections` (required), the list of the sheet's [sections](#sections), 1 to 100 of them. The name field cannot be for the GM alone. |
| `authors` | | A list of up to 20 names, each up to 200 characters. |
| `description` | | A line or two about the game. Up to 1,000 characters. |
| `tint` | | The colour of the system's badge, by name: one of `red`, `blue`, `green`, `amber`, `purple`. A package names a colour and cannot define one. |
| `dice` | | An object with `check`, one of `d20-high` or `d100-under`, and `advantage`, `true` or `false`; either may be left out, and so may the whole object. See [Rolls](#rolls). |
| `table` | | See [What the table needs](#what-the-table-needs-table). |
| `lookups` | | See [Lookups](#lookups). |
| `presets` | | See [Presets](#presets). |
| `creatures` | | See [Creatures](#creatures). |

## Ids

Every section, field, table column, fixed row, select option, lookup and preset has an id: the name the file itself uses for it, which players never see. An id is 1 to 40 lowercase letters, digits and underscores, and starts with a letter: `grit`, `gm_notes`, `skill_2`.

| Rule | Example |
|---|---|
| The ids of sections, fields and lookups are unique across the whole package | A field and a section cannot both be `notes` |
| The ids of a table's columns are unique within that table, and so are the ids of its fixed rows | Two tables can each have a column `value` |
| A column's id is not the id of any section, field or lookup | With a field `grit`, no table can have a column `grit` |
| The ids of a select's options are unique within that select | Two selects can each have an option `none` |
| The names of presets are unique among presets | Two presets cannot both be `blank` |
| CozyVTT keeps these ids for its own use, so nothing in a package can take them | `retired`, `converted`, `sections`, `id`, `constructor`, `prototype` |
| A [formula](#formulas) reads these three as words of its own, so no section, field, column, fixed row or lookup can have one as its id | `and`, `or`, `not` |

Choose ids you will not want to change: other parts of the package refer to a field by its id, and every sheet keeps its values under them (see [Before you publish](#before-you-publish)).

## Sections

A sheet is a list of sections, shown in the order the file lists them. Every section has an `id`, a `title` (up to 200 characters) and a `type`.

| `type` | What it is | Its other keys |
|---|---|---|
| `group` | A titled group of [fields](#fields) | `fields` (required): a list of at least one field. `columns`: how many columns the group is laid out in, a whole number from 1 to 4. |
| `table` | A table | See [Tables](#tables). |
| `list` | A list the player adds lines to | `checkable`: `true` for a checkbox on each line. |
| `longtext` | A large box for text | |
| `resource` | A value that is spent and regained, with a current value and a maximum | `max`, `temporary`, `belowZero` and `starts`, as for a [resource field](#fields). |

A `table`, `list`, `longtext` or `resource` section may also have `"gmOnly": true`, which marks it as for the GM alone. See [For the GM alone](#for-the-gm-alone).

A title, like every name and label in a package, cannot be blank: it has something to show once white space, the two joiners and the letters that are drawn as a blank are taken away. A formula cannot be only white space.

## Fields

A field is one entry of a `group`. Every field has an `id`, a `label` (up to 200 characters) and a `type`.

| `type` | What it is | Its other keys |
|---|---|---|
| `text` | One line of text | |
| `longtext` | A large box for text | |
| `number` | A number | `min`, `max`: the lowest and highest value. `default`: the value a new sheet starts with, within `min` and `max`. `integer`: `false` lets it take fractions as well; without it a number field takes whole numbers only, and its `min`, `max` and `default` are whole numbers too. A placeholder in a roll reads a fraction rounded down. `roll`: a [roll button](#rolls). `afterRoll`: `"reset"` sets the number back to its `default`, or 0, after a roll that reads it *(CozyVTT 1.9.0 and later)*; see [A number that goes back after a roll](#a-number-that-goes-back-after-a-roll). |
| `boolean` | A checkbox | A formula reads a checkbox nobody has ticked or unticked as unticked. |
| `select` | A choice from a list | `options` (required): 1 to 200 choices, each written as `{ "id": "pilot", "label": "Pilot" }`. The label, up to 200 characters, is what people read; the id is what a sheet holds for the choice. |
| `computed` | A number or text worked out from other fields, which the player cannot type into | `formula` (required): a [formula](#formulas). `roll`: a [roll button](#rolls). |
| `resource` | A value that is spent and regained | `max`: the maximum, as a whole number from 0 up or as `{ "formula": "..." }`. Left out, the player types the maximum. A resource's numbers are whole: what a `max` formula comes to is rounded down, and if that is less than 0 or more than 999,999,999 there is no maximum. `temporary`: `true` if the resource also has temporary points. `belowZero`: `true` on the resource `table.hitPoints` names, and on no other, lets damage take its current value below 0, as games that count how far past 0 a character has gone do; without it hit points stop at 0. `starts`: `"full"` (the default) or `"empty"`. A current value nothing has written yet, as on a new character, reads as the maximum where the resource starts full, and as 0 where it starts empty: on the sheet, in a formula or a placeholder, on the roster and on the token's bar. A resource that counts up from 0, such as strain, says `"starts": "empty"`. Hit points always start full, so the resource `table.hitPoints` names cannot start empty. A `max` formula cannot read its own resource's current value. |

Every field may also have `"gmOnly": true`, which marks it as for the GM alone.

### A number that goes back after a roll

*(CozyVTT 1.9.0 and later)* Some games add dice to one roll only, such as a die for a friend's help or for a risk taken. A `number` field can hold them, on the sheet or in [`creatures`](#creatures): the player, or the GM for a creature, sets it before the roll, where the roll is made and without opening the editor, and `"afterRoll": "reset"` sets it back once the roll is made, so the dice are not added to the next roll by mistake.

```json
{ "id": "extra_dice", "label": "Extra dice", "type": "number", "min": 0, "max": 5, "default": 0, "afterRoll": "reset" }
```

A roll reads the field by a placeholder or a formula, directly or through other parts. In a table of ratings with a `computed` column `pool` of `rating + extra_dice` and the roll `{pool}d6kh1`, a player with Sneak at 2 presses Extra dice's plus button once, so it shows 1, and presses Sneak's button: it rolls `3d6kh1`, and Extra dice is back at 0 for the next roll.

| | |
|---|---|
| Changing it | On the sheet the field is a minus button, its number in a box that can be typed in, and a plus button, for whoever may save the character and roll from it at the table. The character's **Roll...** menu shows the same above its rolls, under the field's label, for each such field that one of the rolls it lists reads, and the dice it shows beside each roll follow the number. A change is shown at once and saved to the character with nothing else changed, and a roll made straight after it rolls the number shown. The number stays within the field's `min` and `max`, and whole unless `integer` is `false`; an emptied box stores nothing, as in the editor. If the save fails, a short message says so, such as "Extra dice could not be changed. Please try again.", and the field shows its saved number again. Anyone else sees the number as on any field. The editor changes it too |
| On a creature | Changed where the creature's roll is made, for that roll alone: the stat block and the token are never written. The creature's **Roll...** menu shows the same control above its rolls, under the field's label, for each such field that one of the rolls it lists reads, and a stat block with roll buttons, as in **Edit Token**, draws the field as the control. It starts at the stat block's number, or the field's starting value where the stat block holds none, and the dice listed and the roll made follow the number shown. Once a roll that read it is made, it is back at the stat block's number, and on the stat block a screen reader hears "Extra dice set back to 1" where the stat block holds 1. The menu closes as it rolls, and opened again it starts from the stat block's number. Closing the menu or the stat block lets the change go. A stat block with no roll buttons, as in the Creature Library, shows the plain number, and the creature editors change the stat block's own number as any other |
| What it goes back to | Its `default`, or 0 where it has none. A field with no `default` whose `min` is above 0, or whose `max` is below 0, is refused, since 0 is outside them |
| Which rolls set it back | A roll that reads it in its `dice`, its `zeroPool` or its `target`, by a placeholder or a formula, directly or through any `computed` field or `computed` column that reads it. In a table's roll a column of the row is read first, as for any placeholder. A roll that reads a resource's `current` or `maximum` reads whatever the formula of its maximum reads, where the package gives one. A roll that reads none of these fields sets none back, and on a row with several rolls only the rolls that read it set it back |
| When | Once the server has made the roll and it is in the dice log. A roll that is refused, or that cannot be sent, sets nothing back. Each roll sets it back once, in any **Roll mode**, as a secret roll, a roll that counts successes or a roll of its `zeroPool` |
| From where | The sheet's roll buttons, a row's buttons and the character's **Roll...** list, for whoever may roll from them at the table. For a creature, its **Roll...** menu and its stat block's roll buttons, as the GM rolls from them |
| How, on a character | The character is saved with each such field back at its starting value and nothing else changed, as any save of the character is, and refused for the same people. The sheet shows the new value without being opened again, and a screen reader hears "Extra dice set back to 0". If the save fails, a short message says so and the field keeps its value |
| An empty box | Reads as its starting value wherever a roll, a formula, a `computed` field or column, or initiative reads it, as on a sheet made before the package had the field; the sheet shows that value, and the editor and the sheet's own box show it in the empty box as a hint. Nothing is stored for it, and a roll that read it saves nothing, as for a field already at its starting value |
| No save at all | A roll that sets back only fields already at their starting value saves nothing; a roll that sets back several fields saves the character once |

Some things do not set it back:

| What | Why |
|---|---|
| Initiative | It is rolled by the server from the sheet, even where `table.initiative` reads the field |
| A roll typed into the dice roller, or a saved roll | It is no roll of the sheet |

Two rolls made one straight after the other may both read the field before it is set back; it is then set back once. Someone who saved the character in the meantime keeps their change: the field is set back on the character as they saved it, and a field they changed themselves keeps the value they gave it. A character open in an editor at the moment of the roll, in another tab or on another device, keeps what is typed there: saving it carries the typed changes onto the character as it is now, as after any change made at the table, so the field stays at its starting value unless the player changed its box.

`afterRoll` stores nothing on a sheet or a stat block. A new version of a package that adds it or takes it away, on the sheet or in `creatures`, moves no value, and **Preview** does not list it as a change. A [preset](#presets) may set the field to any number the field takes, as for any number field.

These are refused, with these reasons:

| Refused | Reason |
|---|---|
| `afterRoll` with any value but `"reset"` | "This must be one of: reset." |
| `afterRoll` on anything but a `number` field, of the sheet or of `creatures`: a `computed` field, a resource, a table or its column, a text, checkbox or choice field | "The format has no key of this name." |
| A field with `afterRoll` and no `default`, whose `min` is above 0 or whose `max` is below 0 | "This number goes back to 0 after a roll, which is outside its min and max, so it needs a default." |

An older CozyVTT refuses a package that writes the key, at **Preview**, with this reason: "The format has no key of this name." Say in your package's description that it needs CozyVTT 1.9.0.

### For the GM alone

A file is not a valid package when one of these reads a part marked `gmOnly`:

| Rule |
|---|
| `sheet.nameField` does not name a GM-only field |
| `table.hitPoints` does not name a GM-only resource |
| `table.initiative` does not name a GM-only field, and the `expression` of its roll has no placeholder for one |
| The `dice` of a roll on a field or table that is not GM-only has no placeholder for a GM-only field or resource |
| A [formula](#formulas) on a part that is not GM-only names no GM-only field, resource or table: the `formula` of a computed field, the formula of a resource's `max`, the `target` of a roll, and the `formula` of a computed column in a table that is not GM-only |

On a field, resource or table that is itself GM-only, the `dice` of a roll may have a placeholder for anything and a formula may name anything. A computed field that reads a GM-only part must therefore be GM-only too, and a computed column that does belongs to a GM-only table.

A GM-only computed field is shown to the GM alone, but the server sends nothing of it: each reader's browser works it out from the package and the sheet. Every player has the package and the open parts of a sheet, so a GM-only computed field that reads only open parts can be worked out by any player who looks. A computed field whose value must stay with the GM should read a GM-only part.

A number the package writes (`min`, `max`, `default`, a fixed `max`) can be at most 999,999,999 either side of zero.

## Tables

Beside its `id`, `title` and `type`, a `table` section has these keys:

| Key | | What it holds |
|---|---|---|
| `rows` | required | Whether the package or the player decides the rows; see below. |
| `columns` | required | The table's columns, 1 to 50 of them. |
| `fixedRows` | | The rows, when the package decides them. |
| `rowRoll` | | A [roll button](#rolls) for each row. |
| `rowRolls` | | Several roll buttons for each row, 1 to 6 of them, in place of `rowRoll` *(CozyVTT 1.9.0 and later)*. See [Several rolls on a row](#several-rolls-on-a-row). |

`rows` is one of:

| `rows` | Meaning | What it needs |
|---|---|---|
| `fixed` | The package decides the rows, such as a list of skills, and the player fills in the other columns | `fixedRows` (1 to 500 rows), and at least one `label` column |
| `free` | The player adds and removes rows, such as a list of weapons | No `fixedRows`, and no `label` column |

Each column has an `id`, a `label` (its heading) and a `type`:

| Column `type` | What it is | Its other keys |
|---|---|---|
| `label` | Text the package gives each fixed row, which the player cannot change | |
| `text` | One line of text | |
| `number` | A number | `min`, `max`, `integer`, as for a number field |
| `boolean` | A checkbox | A formula reads a checkbox nobody has ticked or unticked as unticked. |
| `select` | A choice from a list | `options` (required), as for a select field |
| `computed` | A number or text worked out for each row, which the player cannot type into *(CozyVTT 1.9.0 and later)* | `formula` (required): a [formula](#formulas); see [A column worked out](#a-column-worked-out) |

Each fixed row is an object with an `id` and `labels`: an object with one text for each `label` column, under that column's id. Every label column has a text, and `labels` has no other key.

```json
"fixedRows": [
  { "id": "caulk", "labels": { "trade": "Caulk" } },
  { "id": "rig", "labels": { "trade": "Rig" } }
]
```

### A column worked out

*(CozyVTT 1.9.0 and later)* A `computed` column gives each row a value worked out by a [formula](#formulas), as a `computed` field does for the sheet. A sheet stores nothing for it: the value is worked out each time the sheet is read, and a value sent for it when a sheet is saved is left out. It may stand in a table with `fixed` rows or `free` rows, beside `label` columns, and in a creature's table. Its id follows the rules for every column's: used once in its table, and by no section, field or lookup.

```json
{ "id": "total", "label": "Total", "type": "computed", "formula": "if(practised, value + floor(grit / 10), value)" }
```

This is the Total column of the example's Trades table. It gives the row Caulk, with a Value of 30, Practised ticked and a Grit of 41, a Total of 34.

The sheet, its editor, a creature's stat block and the creature editors show what the column comes to in each row as text, and a dash where a value it reads is empty. Nobody can type into it: in an editor it follows what is typed in the boxes it reads, before anything is saved.

Its formula reads, for the row it is worked out for:

| Written | What it reads |
|---|---|
| `value` | The `number` or `boolean` column `value` of the same row |
| `double` | What another `computed` column of the same row comes to |
| `grit`, `strain.current`, `trades.caulk.value`, `lookup(strain_table, grit)` | Anything a roll's `target` reads: a field, a part of a resource, a cell of a table with `fixed` rows and a lookup (see [What a formula can name](#what-a-formula-can-name)) |

Columns of one table may read each other in any order, but not in a circle, and a file whose columns do is not a valid package. A column of a table that is not GM-only reads no GM-only field, resource or table (see [For the GM alone](#for-the-gm-alone)).

It is read by:

| What | Reads the column |
|---|---|
| The table's `rowRoll`, or each roll of its `rowRolls` | A placeholder, as in `1d20 + {total}`, and its `target`, as in `"target": "total"`, read what it comes to in the row being rolled |
| Another `computed` column of the table | It reads what the column comes to in the same row |
| Anything outside the table: a `computed` field, a resource's `max`, a field's roll and `table.initiative` | Nothing: a formula that names a cell of it, such as `trades.caulk.total`, is refused, as a cell of a `text` column is |

A column whose formula can come to text, from a [lookup](#text-from-a-lookup), shows the text. The table's rolls cannot have it as a placeholder or as a `target`, since a roll needs a number, and the file is not a valid package.

An older CozyVTT does not read a worked-out column. Its **Preview** refuses the package and names the column, with this reason: "This must be one of: label, text, number, boolean, select." Say in your package's description that it needs CozyVTT 1.9.0.

## Rolls

A roll button is written as `roll` on a `number` or `computed` field, and as `rowRoll` on a table, or as a list of them, `rowRolls`, where each row has several (see [Several rolls on a row](#several-rolls-on-a-row)). It is an object with these keys:

| Key | | What it holds |
|---|---|---|
| `dice` | required | What is rolled. |
| `zeroPool` | | What is rolled in its place when the sheet leaves `dice` with no dice. See [A pool with no dice](#a-pool-with-no-dice). |
| `target` | | A formula for the number the roll is held against. |
| `label` | | What the roll is called. Up to 200 characters. |

**`dice`** is what CozyVTT's dice roller is asked to roll, up to 200 characters: dice such as `1d20`, `2d6` or `1d100`, whole numbers, and `+`, `-`, `*` and `/` between them. `4d6kh3` keeps the highest three dice, `2d20kl1` the lowest one, and `4d6dl1` drops the lowest one. `6d6>=5` counts the dice showing 5 or more, `6d6<=2` those showing 2 or less, and `10d6=2,4,6x2` those showing one of the faces listed, a face with `x2` counting twice (see [Counting successes](#counting-successes)). The roller takes at most 100 dice in one roll, dice of at most 1,000 sides and plain numbers of at most 9,999. Letter case does not matter: `1D20` is `1d20`. The roller's shorthand words `adv` and `dis` cannot be written in a package's dice text, though a placeholder may name a field called `adv` or `dis`; the package's `dice.advantage` says whether the game rolls twice.

A **placeholder** in the dice text stands for a number from the character's sheet. It is written in braces:

| Placeholder | Stands for |
|---|---|
| `{grit}` | The value of the `number` or `computed` field `grit` |
| `{stamina.current}` | A part of the resource `stamina`: `current`; `maximum`, whether the package gives it or the player types it; `temporary` if the resource has `"temporary": true` |
| `{edge}` in a `rowRoll` or a roll of `rowRolls` | The value of the `number` column `edge` in the row being rolled, or what the `computed` column `edge` comes to there |

A placeholder cannot name a `computed` field or column that can come to text, or only to true or false (see [Text from a lookup](#text-from-a-lookup)).

A placeholder stands for a whole number, in one of three places:

| Where it stands | Example | What the number is |
|---|---|---|
| With an operator or nothing on each side | `1d20 + {grit}` | A number added, taken away, multiplied by or divided by |
| Straight before the `d` of a dice term | `{rating}d6kh1` | The number of dice rolled |
| Straight after the `d` of a dice term | `1d{die}` | The size of the die |

One dice term may take both from the sheet: `{dice}d{die}`. Nothing else may touch a placeholder, so `2{grit}d6`, `{a}{b}d6`, `1d6{grit}` and `4d6kh{grit}` are not allowed.

A number with a fraction is rounded down, as `floor` does, on the sheet's roll button and in initiative alike, so `{grit_half}` stands for 20 where `grit_half` comes to 20.5, and -3 where it comes to -2.5. Where a placeholder has no number on the sheet, the roll has no button, and initiative rolls a plain d20.

**Dice from the sheet** *(CozyVTT 1.9.0 and later)*. A placeholder beside `d` rolls a pool sized by a rating, or a die chosen on the sheet. What the roll does depends on the number the sheet holds:

| The placeholder is | The sheet's number | What happens |
|---|---|---|
| A number of dice | 1 or more | That many dice are rolled. With `rating` at 3, `{rating}d6kh1` rolls `3d6kh1` |
| A number of dice | 0 or below | No dice are rolled and the dice term comes to 0. With `rating` at 0 or at -2, `{rating}d6kh1` rolls `0d6kh1`, which shows 0. A roll may say what to roll then: see [A pool with no dice](#a-pool-with-no-dice) |
| A number of dice | So many that the whole roll has more than 100 dice | The roll has no button |
| The size of a die | 1 to 1,000 | A die of that size is rolled. With `die` at 8, `1d{die}` rolls `1d8` |
| The size of a die | Below 1, or more than 1,000 | The roll has no button |
| A number of dice or the size of a die | So large that the whole roll's total could be too large for the dice roller, as `1d{die} * 9999 * 300` is with `die` past 715 | The roll has no button, and initiative rolls a plain d20 |

A number of dice below zero is never taken away: with `extra` at -2, `1d20 + {extra}d6` rolls `1d20 + 0d6`. Give the field or column a `min` and a `max`, such as 0 and 10 for a rating, so that a player cannot type a pool the roller will not take.

A roll that takes a number of dice or a die size from the sheet is rolled as written whatever the **Roll mode**, even where it comes to one d20.

An older CozyVTT does not read a placeholder beside `d`. Its **Preview** refuses the package and names the roll, with this reason: "A placeholder stands for a whole number, with an operator or nothing on each side." Say in your package's description that it needs CozyVTT 1.9.0.

The dice text must also be one the dice roller would take with each number of dice at 0 and at 1, each die size at 1 and every other placeholder at 0. So `1d20 / {grit}` and `1d20 / {rating}d6` are not allowed, because each could divide by zero.

A number below zero after a `+` or a `-` is written as a subtraction or an addition, which comes to the same total: with `grit` at -3, `1d20 + {grit}` rolls `1d20 - 3`, and `1d20 - {grit}` rolls `1d20 + 3`. The dice log shows the roll written that way.

**`target`** is a [formula](#formulas) for the number the roll is held against. It is written without braces: `"target": "grit"`. In a `rowRoll` or a roll of `rowRolls`, the target names columns of the row being rolled: `"target": "value"`.

At the table, the roll's name in the dice log carries the target after it, such as "Climb - target: 45", and the players compare the total with it. CozyVTT shows the target and does not judge the roll: no roll is marked a success or a failure. A roll whose target comes to no number on a character's sheet is named without one. A roll on a field or a table marked `gmOnly` is always a secret roll, which the dice log shows to the GM alone, since its name and dice carry that part's numbers. The roll's name is its `label`, or the field's label where it has none; a `rowRoll`'s is its `label` and the row, such as "Strike: Adze", or the row alone, and each roll of `rowRolls` is named by its `label` and the row the same way.

`dice.check` may say how your game reads a total against its target. CozyVTT reads nothing from it today: it is kept for marking a roll a success or a failure, so a package that writes it describes its game for that. Leave it out where neither value describes your game:

| `check` | Meaning |
|---|---|
| `d20-high` | The game reads a roll as better the higher it is. |
| `d100-under` | The game reads a roll as a success when its total is at or below the target. |

`"advantage": true` says the game has rolls that are made twice, keeping the better or the worse result. At the table it offers **Roll mode** (**Normal**, **Advantage** and **Disadvantage**) on a character's sheet and in the roll picker. A mode changes only a roll whose dice start with one d20, `1d20` followed by nothing, a space or a sign: with `grit` at 41, `1d20 + {grit}` is rolled as `2d20kh1 + 41` with advantage and `2d20kl1 + 41` with disadvantage, and the dice log adds "(Advantage)" or "(Disadvantage)" to the roll's name. Any other roll, a `1d100` roll and a roll that [counts successes](#counting-successes) among them, is rolled as written whatever the mode.

### Several rolls on a row

*(CozyVTT 1.9.0 and later)* A row may need more than one roll, such as a weapon's attack and its damage. A table says so with `rowRolls`, a list of rolls, in place of `rowRoll`:

```json
"rowRolls": [
  { "dice": "1d20 + {skill}", "label": "Attack" },
  { "dice": "{dice}d{die} + {bonus}", "label": "Damage" }
]
```

The example's Weapons table has two, **Strike** and **Damage**. Each roll of the list is a roll as above, with the same keys (`dice`, `zeroPool`, `target` and `label`) held to the same checks, and it reads the row being rolled as a `rowRoll` does.

| A `rowRolls` list | |
|---|---|
| Holds | 1 to 6 rolls |
| Each roll needs | A `label`, which no other roll of the same table has. No two are the same, whatever their letter case, spaces at either end or kind of apostrophe (' or ’), so `Attack` and `attack ` are one label |
| Belongs to | A table that has no `rowRoll`: a table has one or the other. A creature's table may have one too |

On the sheet each row has a button for each roll, in the order of the list, and each button shows its roll's `label`, such as **Attack** and **Damage**. A list of one roll draws the dice button alone, as a `rowRoll` does. A screen reader reads each button as "Roll" and the roll's name, such as "Roll Attack: Adze". The dice log, the roll picker and a creature's **Roll** list name each roll by its `label` and the row, as for a `rowRoll` with a label: "Attack: Adze" and "Damage: Adze". Where a roll cannot be made on a row, because a number it needs is empty, that roll has no button there, and the row's other rolls keep theirs. The **Roll mode** changes each roll on its own: with advantage, the attack above rolls two d20 and keeps the higher, and the damage is rolled as written.

Every `dice`, `zeroPool` and `target` of the list is checked as a `rowRoll`'s is, and each `target` counts as one formula towards the 2,000. A refusal names the roll by its place in the list, counting from 0, such as `sheet.sections.5.rowRolls.1.dice` for the second roll.

These are refused, with these reasons:

| Refused | Reason |
|---|---|
| A table with both `rowRoll` and `rowRolls` | "A table has rowRoll or rowRolls, one of the two." |
| Two rolls of one table with the same `label` | "An earlier roll of this table has this label." |
| A roll of the list with no `label` | "This key is missing." |
| An empty list, or more than 6 rolls | "This list needs at least 1 entry." or "This list can hold at most 6 entries." |

A new version of a package may change `rowRoll` to `rowRolls` or back, and add, take away, reorder or relabel rolls: no value on any sheet or creature moves, since a roll stores nothing.

An older CozyVTT does not read `rowRolls`. Its **Preview** refuses the package and names the key, with this reason: "The format has no key of this name." Say in your package's description that it needs CozyVTT 1.9.0.

### A pool with no dice

*(CozyVTT 1.9.0 and later)* Some games give a roll of its own to a character whose pool has no dice, such as two dice keeping the lower. A roll says so with `zeroPool`, a second dice text beside `dice`:

```json
{ "id": "tinker", "label": "Tinker", "type": "number", "min": 0, "max": 4,
  "roll": { "dice": "{tinker}d6kh1", "zeroPool": "2d6kl1" } }
```

| `tinker` on the sheet | What the button rolls |
|---|---|
| 2 | `2d6kh1` |
| 0, or below 0 | `2d6kl1` |

The `zeroPool` is rolled when every number of dice in `dice` comes to 0 or less. Where `dice` has two pools, as `{tinker}d6 + {helpers}d6` does, it is rolled only when both are empty; with `tinker` at 0 and `helpers` at 2 the roll is `0d6 + 2d6`. The roll keeps its name, its `target` and its place on the sheet either way, and the dice log shows which dice were rolled.

| A `zeroPool` | |
|---|---|
| Belongs to | A `roll`, a `rowRoll` or a roll of `rowRolls` whose every dice term takes its number of dice from the sheet. `{rating}d6kh1` may have one; `1d20 + {grit}` and `2d6 + {rating}d6` may not, since they always roll dice. Initiative has none |
| May hold | Anything `dice` may hold, up to 200 characters, with placeholders for numbers added, as in `2d6kl1 + {edge}` |
| May not hold | A placeholder beside a `d`: its dice are written out |
| Is checked as | `dice` is: each placeholder names a number the sheet has, nothing for the GM alone unless the roll is, and a roll the dice roller takes with every placeholder at 0 |

A roll with no `zeroPool` rolls no dice when its pool is empty, and shows 0. That is right for a game that counts what its dice show, where no dice count for nothing.

An older CozyVTT refuses a package that writes the key, at **Preview**, with this reason: "The format has no key of this name." Say in your package's description that it needs CozyVTT 1.9.0.

### Counting successes

*(CozyVTT 1.9.0 and later)* Some games count the dice that show a high face, or certain faces, and do not add them up. A dice term counts when a comparison follows it, with no spaces. It rolls its dice once and stands in the roll as how many counted:

| Written | What counts |
|---|---|
| `6d6>=5` | Each die showing 5 or more |
| `6d6<=2` | Each die showing 2 or less |
| `6d6=6` | Each die showing 6 |
| `10d6=2,4,6x2` | Each die showing 2 or 4 counts one, and each die showing 6 counts two |

The number after `>=` or `<=` is a whole number from 1 to the size of the die. After `=`, the faces are separated by commas, in any order; each is a whole number from 1 to the size of the die and is written once, and there are at most 20. `x2` after a face counts it twice; no other number may follow the `x`. Faces are listed one by one: a range such as `=4-6` is refused, so write `=4,5,6`. To take a number off a list's count, put spaces around the minus, as in `{hammer}d6=5,6 - 1`. `>` and `<` on their own are not taken: write `>=6` for "more than 5".

The number of dice may come from the sheet, as for any pool:

```json
{ "id": "hammer", "label": "Hammer", "type": "number", "min": 0, "max": 10,
  "roll": { "dice": "{hammer}d6>=5", "label": "Mend" } }
```

| `hammer` on the sheet | What **Mend** rolls |
|---|---|
| 4 | `4d6>=5`: four dice, and the total is how many show 5 or 6 |
| 0 | `0d6>=5`: no dice, and the total is 0 |

A count is a number like any other in the roll, so `{hammer}d6>=5 + 1` adds a success that was not rolled, and `{hammer}d6=4,5,6x2` counts a 4 or a 5 once and a 6 twice. A `zeroPool` works beside a count as beside any pool: `{ "dice": "{hammer}d6>=5", "zeroPool": "1d6>=6" }` rolls one die, and counts it only on a 6, when Hammer is 0.

These are refused:

| Refused | Example | Write instead |
|---|---|---|
| A placeholder inside the count | `{hammer}d6>={grit}`, `{hammer}d6=2,{face}`, `{hammer}d6=6x{twice}` | The number and the faces written out, as `{hammer}d6>=5` |
| A die size from the sheet in a term that counts | `{hammer}d{die}>=5` | A die of fixed size, as `{hammer}d6>=5` |
| A term that both counts and keeps or drops dice | `{hammer}d6kh3>=5` | One or the other |
| A count something is divided by | `1d20 / {hammer}d6>=5` | A roll that divides by a number: a count can be 0 |

The first two are refused with the reason "A placeholder stands for a whole number: it has an operator or nothing on each side, or stands beside the d of a dice term."; the last two with "The dice roller does not take this roll with each number of dice at 0 or at 1, each die size at 1 and every other placeholder at 0."

A roll that counts is rolled as written whatever the **Roll mode**, even where it has a d20 beside the count, as `1d20 + {hammer}d6>=5` does.

An older CozyVTT does not read a count. Its **Preview** refuses the package and names the roll, with this reason: "The dice roller does not take this roll, with 0 in place of each placeholder." Where the number of dice comes from the sheet, the reason is the one under **Dice from the sheet** above. Say in your package's description that it needs CozyVTT 1.9.0.

## Formulas

A formula is a line of arithmetic over the sheet, written as text. A package holds formulas in four places:

| Where | What it gives |
|---|---|
| `formula` on a `computed` field | The field's value |
| `formula` on a `computed` column | The column's value in each row *(CozyVTT 1.9.0 and later)* |
| `max` on a resource, as `{ "formula": "..." }` | The resource's maximum |
| `target` on a `roll`, a `rowRoll` or a roll of `rowRolls` | The number the roll is held against |

```json
{ "id": "grit_half", "label": "Grit, hard going", "type": "computed", "formula": "floor(grit / 2)" }
```

A package can hold at most 2,000 formulas. One formula is at most 500 characters long, holds at most 100 numbers, names and signs, and nests brackets, functions, `not` and leading minus signs at most 20 deep. A file with a formula CozyVTT cannot read is not a valid package, and the refusal says which formula and at which character.

### What a formula can name

| Written | What it reads |
|---|---|
| `grit` | The `number` field `grit`. In the same way, a `boolean` field (true or false) and a `computed` field (what its own formula comes to) |
| `strain.current` | A part of the resource `strain`: `current`; `maximum`, whether the package gives it or the player types it; `temporary` if the resource has `"temporary": true` |
| `trades.caulk.value` | One cell of a table with `fixed` rows: the table's id, the row's id, and the id of a `number` or `boolean` column |
| `value`, in the `target` of a `rowRoll` or a roll of `rowRolls` | The `number` or `boolean` column `value` of the row being rolled, or what the `computed` column `value` comes to there |
| `value`, in the `formula` of a `computed` column | The same, for the row the column is worked out for (see [A column worked out](#a-column-worked-out)) |
| `lookup(strain_table, strain.current)` | The [lookup](#lookups) `strain_table`, asked about the number after the comma |

A formula cannot name a `text`, `longtext` or `select` field, a list, a whole resource or a whole table, nor a cell of a `computed` column from outside its table. The rows a player adds to a `free` table can be read only by that table's own rolls and `computed` columns. A name that is none of the above makes the file an invalid package, and so does a lookup the package does not have.

Formulas may read computed fields wherever they are in the file, and a table's `computed` columns may read each other, but not in a circle: a formula cannot read its own value, directly or by way of other formulas.

### What a formula can do

| Written | Meaning |
|---|---|
| `7`, `2.5` | A number |
| `+`, `-`, `*`, `/` | Add, subtract, multiply, divide |
| `%` | The remainder of a division: `7 % 3` is 1. It has the sign of the number on the left, so `-7 % 3` is -1 |
| `(` and `)` | Brackets: what is inside is worked out first |
| `-grit` | A minus in front of a value |
| `<`, `<=`, `>`, `>=`, `==`, `!=` | Less than, at most, more than, at least, equal to, not equal to. Each gives true or false |
| `and`, `or`, `not` | Both are true, either is true, the opposite |
| `if(condition, a, b)` | `a` when the condition is true, `b` when it is false |
| `min(a, b)`, `max(a, b)` | The smallest, or the largest, of two or more values |
| `floor(a)`, `ceil(a)` | `a` rounded down, or up, to a whole number |
| `round(a)` | `a` rounded to the nearest whole number. A half rounds away from zero: `round(2.5)` is 3 and `round(-2.5)` is -3 |
| `abs(a)` | `a` without its minus sign |
| `clamp(a, low, high)` | `a`, but no lower than `low` and no higher than `high` |
| `lookup(table, a)` | What the [lookup](#lookups) `table` gives for `a` |

Without brackets, `*`, `/` and `%` are worked out before `+` and `-`, those before a comparison, a comparison before `not`, `not` before `and`, and `and` before `or`. Signs of the same rank are worked out from left to right.

| Rule | Example |
|---|---|
| Comparisons do not chain | `1 < grit < 10` is refused. Write `1 < grit and grit < 10` |
| Names are written in lowercase, exactly as the ids are | `Grit` is refused |
| A formula holds no text | `"high"` is refused. Text comes only from a lookup |
| A single `=` is not part of a formula | `grit = 5` is refused. `==` compares |
| A number used as a condition is true unless it is 0 | `if(luck, 1, 2)` is 2 when `luck` is 0 |
| A function's name can also be an id | With a field `min`, `min + 1` reads the field and `min(1, 2)` calls the function |

Some examples, for a sheet where `grit` is 41, `knack` is 65, the checkbox `veteran` is true and the resource `strain` has 5 as its current value:

| Formula | Comes to |
|---|---|
| `floor(grit / 2)` | 20 |
| `grit % 10` | 1 |
| `round(grit / 2)` | 21 |
| `max(grit, knack) - min(grit, knack)` | 24 |
| `clamp(grit + knack, 0, 99)` | 99 |
| `if(veteran, grit + 10, grit)` | 51 |
| `if(grit >= 40 and knack >= 40, 2, 1)` | 2 |
| `lookup(strain_table, strain.current)` | Tired |

The last one uses the lookup shown under [Lookups](#lookups).

### When a formula has no answer

A formula never stops a sheet from working. Where it has no answer it comes to nothing, and so does every formula that reads it. These have no answer:

| What | Example |
|---|---|
| A field that holds no value yet | Grit, on a sheet where it is still empty |
| A stored value its field does not allow: below `min`, above `max`, or with a fraction where `integer` is not `false` | A Grit of 150 when `max` is 99 |
| A division or a remainder by zero | `grit / 0` |
| `clamp` with `low` above `high` | `clamp(grit, 10, 1)` |
| A result too large to be a number | |
| Arithmetic on true, false or text, a function given one, and a comparison where either side is not a number. `==` and `!=` also compare two true-or-false values | `veteran + 1` |
| A lookup with no row for the number | |

A checkbox always has an answer. One nobody has ticked or unticked yet reads as unticked, as the sheet shows it, so `if(trained, bonus + 2, bonus)` comes to the Bonus on a row whose Trained box was never touched.

Three things do not pass the lack of an answer on. `if` works out only the branch it takes. `or` is true when either side is true, and `and` is false when either side is false, whatever the other side is.

### Text from a lookup

A [lookup](#lookups) may give text, so a computed field or column may come to text, as `strain_level` does in the example. Text can be passed on by `if` and by naming the field in another formula, and nothing else: arithmetic or a comparison on it has no answer.

A number is needed in four places, so a formula that can come to text is refused in each, and so is one that can only come to true or false: a comparison, `and`, `or`, `not`, a checkbox, or an `if` whose two branches are among these, such as `grit > 40`:

| Place | What is refused |
|---|---|
| The `target` of a `roll`, a `rowRoll` or a roll of `rowRolls` | A target that can come to text, or only to true or false |
| The `max` of a resource | A maximum that can come to text, or only to true or false |
| A placeholder in a roll's `dice`, the initiative roll included | A placeholder for a computed field, or a row's computed column, that can come to text, or only to true or false |
| `table.initiative`, as `{ "kind": "field", ... }` | A computed field that can come to text, or only to true or false |

A package already installed keeps working when CozyVTT is upgraded, even where a later version checks files more strictly: a new check is made when a file is imported or updated.

## What the table needs: `table`

The optional `table` key tells CozyVTT what the game table needs to know about a character. Each of its keys is optional.

| Key | What it holds |
|---|---|
| `hitPoints` | The id of the `resource` that is the character's hit points, whatever your game calls them. The table names them by the resource's label: on the roster's buttons, the token's card, the initiative order and **Temporary HP...**, which becomes **Temporary** and the label. Without `hitPoints` they are HP there. |
| `initiative` | How turn order is settled: `{ "kind": "roll", "expression": "1d10 + {knack_tens}" }` for a roll, written as the `dice` of a [roll](#rolls); `{ "kind": "field", "field": "speed" }` for the value of a `number` or `computed` field, which settles a character's turn only when it is a whole number; `{ "kind": "none" }` when the package gives no initiative rule, and the tracker rolls a plain d20. In the roll, each placeholder's number is rounded down, and a placeholder with no number on a character's sheet makes the character roll a plain d20. |
| `conditions` | The game's conditions: a list of up to 100 objects, each with a `name` (up to 60 characters) and an `abbreviation` (up to 4 characters). No two names are the same, whatever their letter case, spaces at either end or kind of apostrophe (' or ’). At the table, the GM's token editor offers the names in a campaign of your game, and a token's badge shows the abbreviation, so keep it short enough to read at a glance. A condition is only a name: CozyVTT applies no rule for it, and the GM can still type any condition the list leaves out, which shows by its first two letters. |

## Lookups

A lookup is a small table a formula can consult: a number goes in, a result comes out. `lookups` is an object whose keys are the lookups' ids. A package can have up to 50, each with 1 to 200 rows.

Each row is a list of three: the lowest number, the highest number, and the result for any number from the lowest to the highest. The lowest cannot be above the highest. The result is a number, or a text of up to 200 characters. Where rows overlap, the first row that holds the number is the one read.

```json
"lookups": {
  "strain_table": [
    [0, 3, "Fresh"],
    [4, 7, "Tired"],
    [8, 10, "Spent"]
  ]
}
```

## Presets

A preset is a starting sheet a new character can begin from. `presets` is a list of up to 20 objects:

| Key | | What it holds |
|---|---|---|
| `name` | required | The preset's own id, written like any other [id](#ids). |
| `label` | required | Its name as people see it. Up to 200 characters. |
| `description` | | A line about it. Up to 1,000 characters. |
| `data` | required | An object with the values the sheet starts with; see below. `{}` gives no values. |

A starting sheet begins with the `default` of every `number` field that has one, and then takes the values of the preset's `data`, so a preset only has to hold what differs. A package with no preset named `blank` still has a blank starting sheet: one that holds the defaults and nothing else, so every resource on it starts as its `starts` says, full or empty. A `number` field marked `gmOnly` starts at its `default` on every new character, whoever makes it and from whatever starting sheet or template, and again when the character joins another campaign, since the last GM's value is cleared then; only the GM is sent it.

### What a preset's `data` holds

`data` has a key for each part of the sheet it gives a value to, under the part's id: the id of a field, or of a `table`, `list`, `longtext` or `resource` section. Any part may be left out, and so may any value inside one.

| Part | Its value is written as | Example |
|---|---|---|
| `text` field | Text of up to 1,000 characters; 1 to 200 for the field `sheet.nameField` names, which cannot be empty | `"motto": "Read the water first."` |
| `longtext` field or section | Text of up to 100,000 characters | `"story": "Came down the coast in the autumn."` |
| `number` field | A number within the field's `min` and `max`, and whole unless `integer` is `false` | `"grit": 40` |
| `boolean` field | `true` or `false` | `"veteran": true` |
| `select` field | The `id` of one of its options | `"calling": "pilot"` |
| `computed` field | Nothing: it is worked out, and a preset cannot give it a value | |
| `resource` field or section | An object with `current`; with `maximum` only if the resource has no `max`; with `temporary` only if it has `"temporary": true`. Each is a whole number from 0 up | `"strain": { "current": 2 }` |
| `list` section | A list of up to 500 entries, each an object with an `id`, a `text` of up to 1,000 characters and, if the list is `checkable`, `checked` as `true` or `false` | `"cargo": [{ "id": "a", "text": "Tar", "checked": false }]` |
| `table` section with `free` rows | A list of up to 1,000 rows, each an object with an `id` and a value for any column that is not a `computed` column, under the column's id | `"tools": [{ "id": "a", "tool": "Adze", "condition": "sound", "edge": 3 }]` |
| `table` section with `fixed` rows | An object with a key for any of the rows, under the row's id, each an object with a value for any column that is not a `label` or `computed` column | `"trades": { "caulk": { "value": 30, "practised": true } }` |

A cell of a table is written as a field of the same type is: text of up to 1,000 characters in a `text` column, a number within `min` and `max` in a `number` column, `true` or `false` in a `boolean` column, an option's `id` in a `select` column.

The `id` of a list entry or of a row in a `free` table is text of 1 to 100 characters that tells the entries apart, so give each its own: `"a"`, `"b"` and so on will do.

Text in a preset is counted as everywhere in this guide: an emoji made of one symbol is one character.

Beside the parts, `data` may hold `themeColor`, the colour of the sheet's header, as a colour written like `#336699`.

A file is not a valid package when a preset holds anything else: a key that is no part of the sheet, a value of the wrong kind or outside what its part allows, a row a `fixed` table does not have, a cell for a column the table does not have or for a `label` or `computed` column, or a part of a resource that the resource does not keep. A preset holds exactly what a character's sheet would keep. A preset cannot set a part marked `gmOnly`, whatever its kind (a field, a resource, a list, a table or a long text section): a starting sheet is shown to everyone who may read the package, and what is for the GM only is kept from everyone else.

## Creatures

The optional `creatures` key describes the creatures of your game: what a creature's stat block holds beside the hit points, notes and lists of traits and actions every stat block has. A creature is written as a small sheet of its own, with the same sections, fields, tables, rolls and formulas as the character sheet, and fewer of them.

```json
"creatures": {
  "sections": [
    {
      "id": "makings",
      "type": "group",
      "title": "Makings",
      "columns": 3,
      "fields": [
        { "id": "grit", "label": "Grit", "type": "number", "min": 1, "max": 300, "default": 50, "roll": { "dice": "1d100", "target": "grit" } },
        { "id": "nerve", "label": "Nerve", "type": "number", "min": 1, "max": 300, "default": 50 },
        { "id": "nerve_tens", "label": "Steadiness", "type": "computed", "formula": "floor(nerve / 10)" }
      ]
    }
  ],
  "hitPoints": { "label": "Stamina", "max": { "formula": "floor((grit + nerve) / 10)" } },
  "initiative": { "kind": "roll", "expression": "1d10 + {nerve_tens}" },
  "texts": [{ "list": "actions", "title": "Attacks" }]
}
```

| Key | | What it holds |
|---|---|---|
| `sections` | required | The creature's sections, 1 to 20 of them, shown in the order the file lists them. Each is a `group` or a `table`, written as on the sheet. |
| `hitPoints` | | An object with `label`, what your game calls a creature's hit points (up to 200 characters), and `max`: a whole number from 1 to 99,999, or `{ "formula": "..." }` over the creature's parts. Without `label` they are called hit points, and HP at the table; with it, the token's card, **Edit Token**, the initiative order, the **Token Manager** and **Token Templates** use it too, for every creature on the table of a campaign that uses your game system. Without `max` the GM types the maximum. |
| `initiative` | | How a creature's turn order is settled, written as `table.initiative` is (see [What the table needs](#what-the-table-needs-table)), over the creature's parts. |
| `texts` | | The lists of names and descriptions your creatures use, up to 5: each an object with `list`, one of `traits`, `actions`, `bonusActions`, `reactions` or `legendaryActions`, and `title`, the heading the list is shown under (up to 200 characters). Each list is named once. Left out, a creature uses none of them. |

A file is not a valid package when its creatures break one of these:

| Rule | Example |
|---|---|
| A creature's fields are `text`, `number`, `boolean`, `select` or `computed` fields | A `longtext` or `resource` field: a creature's wounds are its hit points |
| Nothing in `creatures` has `gmOnly` | A stat block is the GM's already, and no player is sent one |
| `afterRoll` stands only on a creature's `number` fields, as on the sheet's *(CozyVTT 1.9.0 and later)* | `afterRoll` on a creature's `computed` field or on a column of its table (see [A number that goes back after a roll](#a-number-that-goes-back-after-a-roll)) |
| The ids of a creature's sections and fields are unique among the creature's, and none is the id of a lookup. They may be the ids of the sheet's parts: the two are kept apart | The example's creature has a `grit` of its own beside the character's |
| A creature's columns, fixed rows and options follow the rules for the sheet's | A column's id is not the id of a section or field of the creature |
| A creature's formulas, the `target` of its rolls and its hit points' `max` name only the creature's own parts and the package's lookups | A creature's formula cannot read the character's `luck` |
| A placeholder in a creature's dice names only its own `number` and `computed` fields, or a `number` or `computed` column of the row being rolled | `1d6 + {haul}` on a creature, where only the sheet has `haul` |
| A creature has at most 200 fields over all its groups, and a creature's table at most 10 columns and 100 fixed rows | |
| A creature's formulas count towards the package's 2,000, and its options towards the 5,000 | |

Everything else is as on the sheet: the bounds of a number, the dice a roll may roll, no formula that reads itself, and no text where a target, a maximum, a placeholder or an initiative field needs a number. A creature's table may have a [column worked out](#a-column-worked-out) *(CozyVTT 1.9.0 and later)*, which reads its own row and the creature's parts.

A creature's values are kept in its stat block, under the ids of its parts, as a character's sheet keeps them (see [What a preset's `data` holds](#what-a-presets-data-holds)), except that a table whose rows the GM adds keeps at most 50 rows. A computed field or column is worked out and never kept there. Hit points whose `max` the package gives are kept as the creature's hit points, worked out by the GM's editor each time the creature is changed, and left out while its values give no answer.

A package without `creatures` is never refused for lacking it, but the creatures of a campaign of your game are then 5E creatures: made and shown with the 5E stat block, rolled as 5E's, and rolling a d20 and their Dexterity modifier for initiative. If your game's creatures are not shaped like that, give the package a `creatures` block, even a small one.

CozyVTT checks the block when the package is installed and keeps a creature's values when they are sent. The GM's creature editors (the Creature Library's form, **Edit Token** and a token template's stat block) lay a creature out as the block does: its sections, its hit points under their `label` (shown and not typed where `max` is given), the lists `texts` names under their titles, and notes. A new creature starts from the `default` of each `number` field of its groups. A creature counts as your game's only when its stat block names your package, as every creature made in that editor does. A stat block names your package only in a campaign on it: a token template copied to a campaign of another game system, or a creature imported into one, names none, its values written into its notes by the ids of their parts (`grit: 60`). One labelled with another game system, such as a 5E one, keeps that system's editor, stat block and rolls, and one that names no game system, made in the campaign before the package had a `creatures` block, stays a 5E one. A creature's initiative is settled from its values as `initiative` says, as a character's is from its sheet: in a roll, each placeholder's number is rounded down, and a placeholder with no number, or a field that holds no whole number, rolls a plain d20. A value an update of the package no longer accepts counts as none. A creature that keeps no values rolls a plain d20, and so does your creature anywhere but a campaign of your game. A Horror d100 creature in your game's campaign rolls a plain d20 for initiative: CozyVTT counts your game's numbers as on the scale of 5E's, and a DEX of up to 99 among rolls of a d20 would always go first. A creature's **Roll...** lists its roll buttons' rolls as a character's **Roll...** lists the sheet's, under the titles of its sections, with its values in the placeholders and its target in the roll's name; a roll that needs a value it does not hold is left out, and a roll mode changes only a roll that starts with `1d20`, where `dice.advantage` is true, and never one that takes its number of dice or the size of its die from the stat block or counts successes. A `number` field with `afterRoll` is changed for one roll above the rolls of **Roll...** and on a stat block with roll buttons, and the stat block is never written (see [A number that goes back after a roll](#a-number-that-goes-back-after-a-roll)). A creature's stat block shows its sections as the sheet shows a character's, with a roll button on each roll, its hit points under `hitPoints.label`, the lists `texts` names under their titles, and its notes; the AC, speed and six scores every stat block keeps are not shown.

### A new version of a package with creatures

A new version of your file (see [A new version of a package](#a-new-version-of-a-package)) may change your creatures' parts as freely as the sheet's while creatures carry your package. Every stat block labelled with it (a creature in a Creature Library, a token template, or a token on a map of any campaign) is brought to the new version as it is installed, in the same step as the sheets:

| What the new version changes | What happens to a value a stat block keeps there |
|---|---|
| A creature's section or field taken away, or the whole `creatures` block | It is written into the creature's notes |
| A field or column of another type | It is written there, even where it would fit the new type |
| A `number` whose lowest value is higher, whose highest is lower, or which must now be whole | A number outside the new bounds, or not whole, is written there |
| A `select` that loses an option | A creature holding that choice has it written there |
| A table's column taken away, or made a `computed` column, or a fixed row taken away | Those cells are written there; every other cell of the table stays |
| A table's `number` column whose bounds narrow, or a `select` column that loses an option | Each cell outside them is written there; every other cell stays |
| A table whose `rows` change between `fixed` and `free` | The whole table is written there |

The field, or the cell, then starts empty, and every other value stays exactly as it was. Labels, titles, the order of anything, formulas, rolls, hit points, `initiative`, `texts`, wider bounds and anything added change no value.

A creature saved after the update from an editor that still showed the version before is refused, and the editor reads the creature again. A save that does not say which version it was made on, such as a script's, is taken where it holds a cell for a column the new version works out, and the cell is left out, as a value for a `computed` field is *(CozyVTT 1.9.0 and later)*.

The values are written after what the creature's notes held, a blank line between, under a line saying where they came from, such as "Values from version 1.0.0 that version 1.1.0 has no place for (2026-11-30):", each as a line under the label the version it was stored under gave its part: a field as "Grit: 150", a table's row by its cells ("Knacks: Knack Climb rigging, Value 75"), a cell whose row stays after the text the row is known by ("Knacks, Climb rigging: Value 75"), a fixed row's cell under its row ("Senses, Smell: Keenness 38"), a choice by its option's label. A piece that label cannot name (a key the version had no part for, a value of a kind its part does not hold) is written after them under the key it is stored by, so none is left out. What the notes' 5,000 characters cannot hold goes into further traits named "Values (part 2)" and on, after the creature's own, numbered on from any an earlier update wrote; they show under **Traits** even where `texts` lists no traits. Only what a stat block's 50 traits and 64 KB cannot hold is cut, and, on a map whose tokens would come to well past what a map's may hold together, what would go into the last of them. The update's preview and its answer say how many creatures, token templates and tokens that happens to. If the server cannot read the version installed before (one a later version of CozyVTT installed, for example), each value is written under the key it is stored by, and a part of another type keeps a value that fits it. The creature keeps your package's label: it is still your game's creature, and a GM can copy a value back into a field from its notes.

Hit points whose `max` is a formula are not worked out again by the update: the creature keeps the most hit points it had, and its editor shows what the new formula comes to and stores it the next time the GM changes the creature. A token already on a map keeps its own hit points.

**Restore version** gives a creature's parts back as it gives the sheet's, but empty: what an update wrote into a creature's notes stays in its notes, and a GM copies back the values they want.

## A new version of a package

An administrator installs a new version of your file with **Update** (see [Game systems](USER_GUIDE.md#game-systems-admins) in the User Guide). Keep the package's `id`, and give the new file a higher `version`. Every character and character template already on your package is brought to the new version as it is installed, whether the package is enabled or not:

| What the new version changes | What happens to a value a sheet holds there |
|---|---|
| A part taken away, or made a `computed` field | It moves to the sheet's values no longer on the sheet |
| A part of another type, such as a `number` made a `text` | It moves there, even where it would fit the new type |
| A `text` field made a `longtext` | Nothing moves: every text fits a long text |
| A `longtext` made a `text` field | A text field takes one line, so a text of one line of at most 1,000 characters (200 for the `nameField`) stays as it is. A text of several lines is cut to its first line, even where the whole would fit the length, and a line longer than the limit is cut there; the whole text moves there, so nothing is lost |
| A `number` whose lowest value is higher, whose highest is lower, or which must now be whole | A number outside the new bounds, or not whole, moves there |
| A `select` that loses an option | A sheet holding that choice has it moved there |
| A table's fixed row taken away | The row's cells move there |
| A table's column taken away, or made a column of another type | That column's cells move there, from every row |
| A table's column made a `computed` column | That column's cells move there, from every row, under the column's label, as for a column taken away |
| A `computed` column made a column of another type | Nothing moves, since the column held nothing: it starts empty, but for a cell an earlier version moved off the sheet, which comes back as below |
| A table's `number` column whose lowest value is higher, whose highest is lower, or which must now be whole | Each cell outside the new bounds, or not whole, moves there |
| A table's `select` column that loses an option | Each cell holding that choice moves there |
| A table whose `rows` change between `fixed` and `free` | The whole table moves there |
| A `resource` given a `max` where it had none, or no longer `temporary` | The maximum, or the temporary points, the sheet stored move there; the current value stays |
| A `resource` whose `max` your file gave, taken away or made one the player types, on a sheet where nothing wrote its current value | The sheet showed it full, so its maximum then moves there as its current value, as a removal of the package keeps it |
| A `resource` whose `starts` changes, on a sheet where nothing wrote its current value | Nothing moves: what the sheet showed, its maximum or 0, is written in as the current value, so the sheet shows what it did |
| A `list` that is no longer `checkable` | Each entry's tick moves there; the entries stay |
| A `text` field made the `nameField` | A text that cannot be a name, such as one longer than 200 characters, moves there |
| A part marked `gmOnly` that the new version makes open to everyone | Every value of it on a character moves there whole, as the GM's alone, even where it fits: a GM may have written there for themselves. The part starts empty for everyone |

The field, or the piece of it, then starts empty, and the sheet can be saved at once. Every other value stays exactly as it was. Labels, titles, the order of anything, formulas, rolls, lookups, conditions, presets, defaults, wider bounds and anything added change no value.

A value that moves is listed under **Values no longer on the sheet** at the foot of the character's sheet, read-only, for its owner and the GM, either of whom can discard one (see [The sheet of an installed game system](PLAYER_GUIDE.md#the-sheet-of-an-installed-game-system)). It keeps the label your version gave its part, the choice's label for a `select`, the column and row labels for a table, and the version it was stored under. A value of a part marked `gmOnly` stays the GM's alone.

**A value comes back.** When a later version gives its part back with the same id and the type it had (or a `longtext` where it was a `text`), the value fits the part, and the field is still empty, the value goes back into the field. A value of a part marked `gmOnly` comes back only to a part marked `gmOnly`, and any other value only to a part that is not. So does an administrator's **Restore version** on the package's row, which puts back the version the last update replaced, as an update to it held to the same rules; the version it replaced is then the one a restore puts back. A value a character file held for a `computed` field or column, kept there when the character was imported, never comes back into a field or column: it was worked out, never stored.

**A part opened to everyone.** The value a part marked `gmOnly` held is shown to the GM alone under **Values no longer on the sheet**, and the GM may copy back what is safe for the player to read, or discard it. It never comes back into the opened part by itself, since a value of a part marked `gmOnly` comes back only to a part marked `gmOnly`; a later version that marks the part `gmOnly` again brings it back while the field is empty. A character template holds no value of a part marked `gmOnly` (one is left out when the template is saved), so a value it holds there was written while the part was open, and stays. The other way about, a part the new version marks `gmOnly` keeps every value it holds, and from then on only the GM is sent them.

**What is still refused** while characters or character templates are on your package: a new version that would take a sheet's values no longer on the sheet past 1 MB, the most a sheet keeps; only a sheet given many versions that each took away large texts comes near it, and discarding values makes room. What happens to creatures is under [A new version of a package with creatures](#a-new-version-of-a-package-with-creatures).

## When a package is removed

An administrator can remove your package while campaigns, characters and creatures are on it (see [Game systems](USER_GUIDE.md#game-systems-admins) in the User Guide). Nothing is deleted: everything on it is converted to what CozyVTT keeps without a game system, in one step that either finishes or changes nothing.

Each character and character template becomes a **Flexible** sheet, the sheet a player lays out themselves, holding every value it held:

| On your sheet | On the Flexible sheet |
|---|---|
| A `group` | A stats section of its `number` fields and resources, then a text section of the rest, both under the group's title |
| A `number` field | A stat |
| A `resource` | A stat for what it holds now, one for its maximum (your number, what your formula comes to, or the one the player typed) and one for its temporary points. One nothing was written in holds its maximum, as the sheet showed it |
| A `text`, `longtext`, `select` or `boolean` field | A line of the group's text section, "Label: value": a choice by its option's label, a checkbox as Yes or No |
| A `table` | A table with your columns but its `computed` ones, every cell as text; a table with `fixed` rows keeps every row, with its labels |
| A `list` | A list |
| A `longtext` section | A text section |
| A `resource` section | A stats section: Current, Maximum and Temporary |
| A `computed` field or column, a formula, a roll | Nothing: these are worked out from your package, which is gone |

A part the sheet holds nothing for is left out. A Flexible sheet has limits of its own (100 sections, 200 stats a section), and a converted sheet is kept small enough for its owner to save again (a save sends at most 1 MB). When a sheet would pass either, its text sections are written together, each part under its title; then its stats become lines of that text; then its lists are written together; then as few tables as it takes, from the last, become lines of the text (a header and a row a line); then its lists too. A sheet that does not fit even then is written again with each choice as its option's short `id` and the labels once, in a text section **Choices** (long option labels are the usual cause, since a choice is stored as its `id` and written out as its `label`). One that does not fit even so keeps, all as text, as many sections as fit, and ends with a section called "The rest of this sheet" saying where the rest went: for a character in a campaign, a personal note of that campaign's GM titled with the character's name and your package's name and ", rest of the sheet"; for a character in no campaign or a character template, further sheets named after it for the same owner, "(rest of the sheet, part 2)" and on. Nothing is cut, and no sheet holds the removal back.

If the server cannot read your package's stored definition when it is removed (one a later version of CozyVTT installed, for example), each value is written as text under its stored key instead of your labels, and a character in a campaign keeps none of its values on the sheet: they all go to the GM's note, since which were `gmOnly` cannot be told for certain. Elsewhere a value stays only where the stored definition is of this format and shows its part without `gmOnly`; any other is treated as `gmOnly` and deleted.

A part marked `gmOnly` is never written to the Flexible sheet, which its owner reads. For a character in a campaign it becomes a personal note of that campaign's GM, titled with the character's name and your package's name. A character in no campaign has no GM, and a character template keeps no GM's values, so the GM-only values either holds are deleted, and the administrator is told how many before removing anything.

The sheet's values no longer on the sheet, which earlier updates of your package moved off it, are kept too: every value of each part, the oldest included, as a line under the label and the version it was stored under, a choice by its option's label and a table's cells by their columns and rows. Each goes to the text section **Values no longer on the sheet**, or to the GM's note when it was in a part marked `gmOnly` in its own version, whatever the part was in the others.

Campaigns on your package become campaigns with no game system. A creature, token template or token labelled with your package names no game system afterwards: every value is written into its notes as "Label: value" lines (one your package's labels cannot name, by the key it is stored by), and what the notes' 5,000 characters cannot hold into further traits named "Values (part 2)" and on (only what a stat block's 50 traits and 64 KB cannot hold is cut, or the tokens of a map well past what they may hold together, and the administrator is told how many that happens to), and its stat block is read as a creature of a campaign with no game system is.

## Campaigns moved between servers

A GM's campaign archive of a campaign on your package carries a copy of the package as the server had it (see [Campaigns on an installed game system](GM_GUIDE.md#campaigns-on-an-installed-game-system) in the GM Guide). Another server's administrator can install your package from that archive, through the same preview, import and update as your file. A GM's import never installs it: the campaign is imported only where your package is installed and enabled, whichever version.

On a server with another version of your package, the campaign is imported on that version. Characters never travel in an archive, so only creatures are affected: a creature keeps the values that version accepts, and any it does not, such as those of a part it took away, a column it no longer has, a part of another type or a number outside its new bounds, are written into the creature's notes, and past them into its traits, under the labels of the version the archive carries and the line an update writes before them. A table keeps every cell that fits; only the cells that do not are written. A creature none of whose values that version accepts keeps naming your package, every value in its notes, as an update leaves one. An update on one server brings the creatures stored there to the new version the same way (see [A new version of a package with creatures](#a-new-version-of-a-package-with-creatures)), so an archive exported before an update and imported after it arrives as the update left its creatures.

## Before you publish

Once a package is installed and played, characters and creatures keep values under its ids, and each later version is judged against what they keep. A few choices cost nothing before you publish and something after:

- **An id is forever.** A sheet keeps each value under its part's id, so a part given a new id is a part taken away and a new one added: an update moves every value of the old id off the sheets, and the new part starts empty. Change a `label` instead, which moves nothing.
- **Choose each part's type and bounds with room to spare.** A part given another type moves its values off the sheets, and so does a number whose bounds narrow or a choice taken away, for the values outside them. Wider bounds and new options move nothing. [A new version of a package](#a-new-version-of-a-package) lists each change.
- **Know where an update puts what it moves.** A character's values go to **Values no longer on the sheet** at the foot of its sheet, a creature's into its notes, and the values of a part only the GM read, when a new version opens it to everyone, to the GM alone. Nothing is lost, but each is copied back by hand.
- **A resource that counts up from 0 says `"starts": "empty"`.** Every starting sheet then starts it at 0, the blank one included, so no preset is needed for it.
- **A game whose creatures are not shaped like 5E's has a `creatures` block.** See [Creatures](#creatures).
- **Try it on a server nobody plays on.** Install the package there, make a campaign, a character and a creature, and press every roll button. Before you publish a new version, install the one before it there, fill in a sheet and a creature, then **Update**, and read what the preview says moves.
- **Keep the file of every version you publish.** **Restore version** goes back one version only. The files let you compare two versions, and let an administrator install an older one again with **Update**.

## Limits

| What | The most |
|---|---|
| The file | 1 MB |
| Objects and lists inside one another | 32 levels |
| Values in the whole file, of every kind | 200,000 |
| Entries of any one list | 1,000 |
| Keys of any one object | 1,100 |
| A name, title, label, option, author or licence name | 200 characters |
| The description of a package or a preset | 1,000 characters |
| A licence notice | 5,000 characters |
| Authors | 20 |
| Sections | 100 |
| Fields, over all groups | 1,000 |
| Columns a group is laid out in | 4 |
| Options of one select | 200 |
| Options, over all selects | 5,000 |
| Columns of one table | 50 |
| Fixed rows of one table | 500 |
| Rolls in one table's `rowRolls` | 6 |
| Formulas | 2,000 |
| A number the package writes | 999,999,999 either side of zero |
| A roll's dice text, and its `zeroPool` | 200 characters each |
| Conditions | 100 |
| A condition's name | 60 characters, counting a symbol outside the common ranges, such as an emoji, as two |
| A condition's abbreviation | 4 characters |
| Lookup tables | 50 |
| Rows of one lookup table | 200 |
| Presets | 20 |
| A creature's sections | 20 |
| A creature's fields, over all its groups | 200 |
| Columns of one table of a creature | 10 |
| Fixed rows of one table of a creature | 100 |
| Rows a creature keeps in a table whose rows the GM adds | 50 |
| Lists of names and descriptions a creature uses | 5 |
| A creature's maximum hit points | 99,999 |

Each formula counts once towards the 2,000: a `computed` field's or column's, a resource's `max` and a roll's `target`, each roll of a `rowRolls` list included, a creature's among them.

## The whole example

Brine & Bellows is a game invented for this guide: harbour smiths who mend ships between storms. Its package uses every field type, a table with fixed rows and two with free rows, a column worked out, a row with two rolls, a lookup, a resource whose maximum is a formula, a section for the GM alone, both kinds of roll button, a pool of dice with a roll of its own for when it is empty, a pool that counts successes, a number that goes back after a roll, conditions, presets and creatures.

```json
{
  "cozyVttPackage": 1,
  "id": "brine-and-bellows",
  "name": "Brine & Bellows",
  "version": "1.0.0",
  "authors": ["The CozyVTT project"],
  "licence": {
    "name": "AGPL-3.0",
    "notice": "Brine & Bellows is an invented game that shows the package format. It is part of CozyVTT's documentation, under CozyVTT's own licence."
  },
  "description": "A small game of harbour smiths who mend ships between storms.",
  "tint": "blue",
  "dice": { "check": "d100-under", "advantage": false },
  "sheet": {
    "nameField": "name",
    "sections": [
      {
        "id": "identity",
        "type": "group",
        "title": "Identity",
        "columns": 2,
        "fields": [
          { "id": "name", "label": "Name", "type": "text" },
          {
            "id": "calling",
            "label": "Calling",
            "type": "select",
            "options": [
              { "id": "shipwright", "label": "Shipwright" },
              { "id": "chandler", "label": "Chandler" },
              { "id": "pilot", "label": "Pilot" }
            ]
          },
          { "id": "motto", "label": "Motto", "type": "text" },
          { "id": "veteran", "label": "Sailed through a great storm", "type": "boolean" }
        ]
      },
      {
        "id": "makings",
        "type": "group",
        "title": "Makings",
        "columns": 3,
        "fields": [
          { "id": "grit", "label": "Grit", "type": "number", "min": 1, "max": 99, "default": 50, "roll": { "dice": "1d100", "target": "grit" } },
          { "id": "knack", "label": "Knack", "type": "number", "min": 1, "max": 99, "default": 50, "roll": { "dice": "1d100", "target": "knack" } },
          { "id": "nerve", "label": "Nerve", "type": "number", "min": 1, "max": 99, "default": 50, "integer": false, "roll": { "dice": "1d100", "target": "nerve" } },
          { "id": "grit_half", "label": "Grit, hard going", "type": "computed", "formula": "floor(grit / 2)", "roll": { "dice": "1d100", "target": "grit_half", "label": "Hard going" } },
          { "id": "knack_tens", "label": "Quickness", "type": "computed", "formula": "floor(knack / 10)" },
          { "id": "haul", "label": "Haul", "type": "computed", "formula": "floor(grit / 20)", "roll": { "dice": "1d6 + {haul}" } },
          { "id": "tinker", "label": "Tinker", "type": "number", "min": 0, "max": 4, "default": 0, "roll": { "dice": "{tinker}d6kh1", "zeroPool": "2d6kl1" } },
          { "id": "hammer", "label": "Hammer", "type": "number", "min": 0, "max": 10, "default": 0, "roll": { "dice": "{hammer}d6>=5", "label": "Mend" } },
          { "id": "extra_dice", "label": "Extra dice", "type": "number", "min": 0, "max": 3, "default": 0, "afterRoll": "reset" },
          { "id": "heave", "label": "Heave", "type": "computed", "formula": "haul + extra_dice", "roll": { "dice": "{heave}d6kh1", "zeroPool": "2d6kl1" } }
        ]
      },
      {
        "id": "wear",
        "type": "group",
        "title": "Wear",
        "columns": 2,
        "fields": [
          { "id": "strain", "label": "Strain", "type": "resource", "max": 10, "starts": "empty" },
          { "id": "strain_level", "label": "How it shows", "type": "computed", "formula": "lookup(strain_table, strain.current)" },
          { "id": "luck", "label": "Luck", "type": "number", "min": 0, "max": 99 },
          { "id": "debts", "label": "Debts", "type": "longtext" }
        ]
      },
      {
        "id": "stamina",
        "type": "resource",
        "title": "Stamina",
        "max": { "formula": "floor((grit + nerve) / 10)" },
        "temporary": false
      },
      {
        "id": "trades",
        "type": "table",
        "title": "Trades",
        "rows": "fixed",
        "columns": [
          { "id": "trade", "label": "Trade", "type": "label" },
          { "id": "value", "label": "Value", "type": "number", "min": 0, "max": 99 },
          { "id": "practised", "label": "Practised", "type": "boolean" },
          { "id": "total", "label": "Total", "type": "computed", "formula": "if(practised, value + floor(grit / 10), value)" }
        ],
        "fixedRows": [
          { "id": "caulk", "labels": { "trade": "Caulk" } },
          { "id": "rig", "labels": { "trade": "Rig" } },
          { "id": "haggle", "labels": { "trade": "Haggle" } },
          { "id": "forecast", "labels": { "trade": "Forecast" } },
          { "id": "swim", "labels": { "trade": "Swim" } }
        ],
        "rowRoll": { "dice": "1d100", "target": "value" }
      },
      {
        "id": "tools",
        "type": "table",
        "title": "Tools",
        "rows": "free",
        "columns": [
          { "id": "tool", "label": "Tool", "type": "text" },
          {
            "id": "condition",
            "label": "Condition",
            "type": "select",
            "options": [
              { "id": "worn", "label": "Worn" },
              { "id": "sound", "label": "Sound" },
              { "id": "fine", "label": "Fine" }
            ]
          },
          { "id": "edge", "label": "Edge", "type": "number", "min": 0, "max": 20 }
        ],
        "rowRoll": { "dice": "1d6 + {edge}" }
      },
      { "id": "cargo", "type": "list", "title": "Cargo", "checkable": true },
      { "id": "story", "type": "longtext", "title": "Story so far" },
      { "id": "gm_notes", "type": "longtext", "title": "GM's notes", "gmOnly": true },
      {
        "id": "weapons",
        "type": "table",
        "title": "Weapons",
        "rows": "free",
        "columns": [
          { "id": "weapon", "label": "Weapon", "type": "text" },
          { "id": "skill", "label": "Skill", "type": "number", "min": 0, "max": 99 },
          { "id": "dice", "label": "Dice", "type": "number", "min": 1, "max": 4 },
          { "id": "die", "label": "Die", "type": "number", "min": 2, "max": 12 },
          { "id": "bonus", "label": "Bonus", "type": "number", "min": 0, "max": 5 }
        ],
        "rowRolls": [
          { "dice": "1d100", "target": "skill", "label": "Strike" },
          { "dice": "{dice}d{die} + {bonus}", "label": "Damage" }
        ]
      }
    ]
  },
  "table": {
    "hitPoints": "stamina",
    "initiative": { "kind": "roll", "expression": "1d10 + {knack_tens}" },
    "conditions": [
      { "name": "Soaked", "abbreviation": "SK" },
      { "name": "Winded", "abbreviation": "WD" },
      { "name": "Rattled", "abbreviation": "RT" }
    ]
  },
  "lookups": {
    "strain_table": [
      [0, 3, "Fresh"],
      [4, 7, "Tired"],
      [8, 10, "Spent"]
    ]
  },
  "presets": [
    { "name": "blank", "label": "Blank sheet", "data": {} },
    {
      "name": "pilot",
      "label": "Harbour pilot",
      "description": "Quick hands and a steady eye for weather.",
      "data": { "calling": "pilot", "grit": 40, "knack": 65, "nerve": 55 }
    }
  ],
  "creatures": {
    "sections": [
      {
        "id": "makings",
        "type": "group",
        "title": "Makings",
        "columns": 3,
        "fields": [
          { "id": "grit", "label": "Grit", "type": "number", "min": 1, "max": 300, "default": 50, "roll": { "dice": "1d100", "target": "grit" } },
          { "id": "knack", "label": "Knack", "type": "number", "min": 1, "max": 300, "default": 50, "roll": { "dice": "1d100", "target": "knack" } },
          { "id": "nerve", "label": "Nerve", "type": "number", "min": 1, "max": 300, "default": 50 },
          { "id": "knack_tens", "label": "Quickness", "type": "computed", "formula": "floor(knack / 10)" }
        ]
      },
      {
        "id": "knacks",
        "type": "table",
        "title": "Knacks",
        "rows": "free",
        "columns": [
          { "id": "knack_name", "label": "Knack", "type": "text" },
          { "id": "value", "label": "Value", "type": "number", "min": 0, "max": 999 }
        ],
        "rowRoll": { "dice": "1d100", "target": "value" }
      }
    ],
    "hitPoints": { "label": "Stamina", "max": { "formula": "floor((grit + nerve) / 10)" } },
    "initiative": { "kind": "roll", "expression": "1d10 + {knack_tens}" },
    "texts": [
      { "list": "traits", "title": "Habits" },
      { "list": "actions", "title": "Attacks" }
    ]
  }
}
```

## Try it

The `Examples/` folder of the CozyVTT download holds three files for Brine & Bellows, so an administrator can see an import, a character and an update on an instance of their own:

| File | What it is |
|---|---|
| [`game_system_package.json`](../Examples/game_system_package.json) | Version 1.0.0, the package printed above |
| [`game_system_package_character.json`](../Examples/game_system_package_character.json) | A character on version 1.0.0, in the file the app writes when a character is exported, with every part of the sheet filled in but the GM's notes |
| [`game_system_package_update.json`](../Examples/game_system_package_update.json) | Version 1.1.0, which changes one thing of each kind an update handles, so the preview has something to say |

1. In the Admin Panel's **Game Systems** tab, import the first file (see [Game systems](USER_GUIDE.md#game-systems-admins)). Brine & Bellows joins the list.
2. On the **Characters** page, click **Import** and choose the character file. The character appears on Brine & Bellows.
3. Back in the **Game Systems** tab, click **Update** on Brine & Bellows, choose the 1.1.0 file and click **Preview**. The preview lists what moves: Luck is taken away, Motto becomes a long text, a Calling and a Knack the character holds no longer fit, the Swim row and the Edge column are taken away, the GM's notes open to everyone, and Home harbour is added. It also lists the Sail row added to Trades, since a value kept for that row in Values no longer on the sheet would come back. Creatures lose Nerve and take a lower Grit. The file also adds the Fouled condition; the preview leaves that out, since it changes nothing a sheet stores.
4. Make a backup first, as the preview asks, then click **Update**. The values the character holds in the parts that went appear under **Values no longer on the sheet**.

To go back to where you started, click **Restore version 1.0.0** on the package's row, or remove the package.

### A pool game to start from

A fourth file in `Examples/`, [`game_system_package_dice_pool.json`](../Examples/game_system_package_dice_pool.json), is a package of its own: Kettle & Crumb, a game of rival bakers invented to show a sheet that rolls pools of six-sided dice. It is short enough to read in a minute, and a game of that kind can be started from a copy of it. Import it as you did the first file and make a character from its **Stallholder** starting sheet, which has a rating in every craft and two labours, so every row has its dice button. A character made from the blank sheet shows a row's button once the row has a rating, 0 included.

| Part of the sheet | What it shows |
|---|---|
| **Extra dice** | A number that goes back to 0 after a roll that used it ([`afterRoll`](#a-number-that-goes-back-after-a-roll)), for dice added to one roll, set with its plus and minus buttons on the sheet or in the **Roll...** menu |
| **Crafts**, a table with fixed rows | A [`computed` column](#tables) that adds Extra dice to each row's rating, and one roll for each row that keeps the highest die, `{pool}d6kh1`, with `2d6kl1` as its [`zeroPool`](#a-pool-with-no-dice) |
| **Labours**, a table whose rows the player adds | Two rolls on each row ([`rowRolls`](#several-rolls-on-a-row)) that [count successes](#counting-successes): `{pool}d6=2,4,6x2`, where a 2 or a 4 counts once and a 6 twice, and `{pool}d6>=5` |
| **Rival baker**, the stat block of the package's [creatures](#creatures) | A Stall, Extra dice for one roll as on the sheet, which the GM sets in the creature's **Roll...** menu or on its stat block in **Edit Token** and which is never saved to the stat block, and a Crafts table of Knead and Bluff rolled as the sheet's |

The Stallholder's Bluff is 0, so its button rolls the `zeroPool`. Its description says it needs CozyVTT 1.9.0, as yours should if it uses any of these parts.
