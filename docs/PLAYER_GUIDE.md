<!-- This file holds material under the ORC License, beside CozyVTT's own text under the AGPL-3.0. -->
<!-- See GAME_CONTENT_NOTICES.md for the notice and credits. -->

# CozyVTT Player Guide

Welcome, adventurer! This guide will get you from "I got an invitation link" to "I'm rolling dice with my friends" as quickly and painlessly as possible.

No technical knowledge required. Let's go.

---

## Table of Contents

1. [Getting Your Account](#getting-your-account)
2. [Accepting a Campaign Invitation](#accepting-a-campaign-invitation)
3. [Creating Your Character](#creating-your-character)
4. [The Campaign Page](#the-campaign-page)
   - [On a phone](#on-a-phone)
   - [Leaving a campaign](#leaving-a-campaign)
5. [Chat and Dice](#chat-and-dice)
   - [Rolling from your sheet](#rolling-from-your-sheet)
6. [Moving Your Token](#moving-your-token)
   - [On a touch screen](#on-a-touch-screen)
7. [Your Own Notes](#your-own-notes)
8. [Measuring and Spell Areas](#measuring-and-spell-areas)
   - [Pointing at the Map](#pointing-at-the-map)
   - [Drawing and pointing](#drawing-and-pointing)
9. [The Initiative Tracker](#the-initiative-tracker)
10. [The Vibe Tracker](#the-vibe-tracker)
11. [Managing Your Characters](#managing-your-characters)
    - [The sheet of an installed game system](#the-sheet-of-an-installed-game-system)
12. [Your Profile](#your-profile)
13. [Quick Reference](#quick-reference)
    - [Keyboard Shortcuts](#keyboard-shortcuts)

---

## Getting Your Account

Your platform administrator sets up your account, or your game master (GM) if they're also the admin. Depending on how their instance is configured, you'll get one of two things by email.

**If you receive an invitation link** (most common):

1. Click **Accept Invitation** in the email
2. Choose your own password — nobody else ever sees it
3. Sign in with your email and that password

The link is valid for **7 days**. If it expires, ask your administrator to send another.

**If you receive a temporary password instead:**

1. Go to the CozyVTT URL
2. Sign in with your email and the temporary password
3. You'll be asked immediately to choose your own password — this is required, and until you do, the temporary one won't get you anywhere else in the app

Either way you end up with a password only you know. Pick something you'll actually remember.

If your administrator has set up an identity provider, the sign-in page also has a button to sign in through it; see [Logging In](USER_GUIDE.md#logging-in) in the User Guide.

*Screenshot pending — Login page.*

> **Tip:** Head to your [Profile](#your-profile) right away to upload a photo and set your display name. Your GM and fellow players will see it everywhere.

---

## Accepting a Campaign Invitation

Your GM invites you by typing part of your display name into a search and picking your account from the people who match. Two people can have the same display name, and your profile picture is how your GM tells you apart. Here's what happens next:

1. **Log in** to CozyVTT
2. On your **Dashboard**, a **Pending Invitations** section appears below the Your Characters, Asset Library, Documents and Character Templates cards. An invitation sent while the dashboard is open shows up when you come back to the tab, or within a minute
3. Each invitation shows the campaign name and, after **GM:**, who runs the campaign
4. Click **View Invitation →** to open it. Tick the characters you want to bring, if you have any created already, then click **Accept Invitation**. Only characters of the campaign's game system are offered, and only ones not already in a campaign: a 5E campaign takes 5E characters, and a campaign set to Flexible takes Flexible characters
5. Or click **Decline** if it's not for you. An invitation runs out after 14 days, and the GM can withdraw it before you answer; either way it leaves your dashboard

*Screenshot pending — Pending invitations section.*

If you haven't created a character yet, you can accept the invitation without one and assign a character later. Jump to [Creating Your Character](#creating-your-character) and come back.

Once you've accepted, the campaign appears under **Your Campaigns** on the dashboard. Click it anytime to enter the campaign.

---

## Creating Your Character

Before you can fully participate in a campaign, you'll want a character. On your dashboard, click **Manage** beside **Your Characters** to get to your character library.

*Screenshot pending — Characters page (empty state).*

### Step 1: Start a New Character

Click **Create Character**. A dialog pops up asking you to choose a **Game System** — this determines which character sheet you'll fill out.

Ask your GM which system you're playing:

| System | What it's for |
|--------|--------------|
| 5E (SRD 5.1) | Heroic fantasy with classes, levels and a d20 |
| Fantasy d20 (ORC) | Tactical fantasy with three actions a turn, proficiency ranks and four degrees of success |
| Horror d100 | Investigative horror on percentile dice, with Sanity and rolls from your characteristics |
| Flexible | Homebrew or rules-light systems |
| A game system your administrator installed | Listed by its name after the three above, when your administrator has installed and enabled it |

If you choose a **Campaign** in the dialog, the game system is the campaign's and cannot be changed. Each game system offers its starting sheets under **Character Template**: a blank sheet first, then any ready-made characters. For a game system your administrator installed, these are the starting sheets it comes with, listed once they have loaded. If they cannot be loaded, the dialog says so and **Create Character** stays greyed out; unless the server said it has no such game system, **Try again** fetches them again.

*Screenshot pending — New character dialog with game system options.*

### Step 2: Fill Out Your Sheet

Give your character a name and click **Create Character**. The dialog closes, **Character created successfully!** appears, and the new character is on your Characters page. Choose **Edit Character** from its card's menu (**⋮**) to open the **Character Editor**. This is your character sheet — fill it out just like you would on paper.

*Screenshot pending — Character editor (5E example).*

The sheet is split into sections depending on the system. Take your time — you can save partial work and come back. The header shows the last time you saved.

**A few things to know:**
- Click **Save** regularly. There's no auto-save and no keyboard shortcut — the header shows the time of your last save
- Leaving with unsaved changes asks you to confirm first, whether you use **Cancel**, the back arrow or your browser's Back, or close the tab. Confirm and those changes are gone
- **Export** in the editor's header saves a local JSON backup of your character

### Step 3: Add a Profile Image (Optional)

Want your token on the map to look like your character? The sheet editor has a token image: pick a picture, and it is uploaded when you save and becomes your token's art when your GM places you on the map.

### Step 4: Assign to Your Campaign

Once your character is created, you'll need to assign them to your campaign so the GM can see them in the roster and place their token on the map.

From the **Characters** page:
1. Find your character card
2. Open the card's menu (**⋮**) and choose **Assign to Campaign**
3. Select the campaign you want to assign them to

*GIF pending — Assigning a character to a campaign.*

Your GM will see the character in the campaign roster and can place your token on the map.

---

## The Campaign Page

Click your campaign from the dashboard to enter it. This is where the action happens.

*Screenshot pending — Full campaign page with labeled sections.*

On a computer, or a tablet held sideways, the page has three main areas, described below. On a phone it has a layout of its own: see [On a phone](#on-a-phone).

### Left Sidebar — Campaign Info
- Campaign name and description at the top
- The **Campaign Roster** showing all players and their characters
- A small dot beside each person shows whether they're **in session** right now — green if they're connected, grey if not. Handy for telling "thinking" apart from "their internet fell over"
- A character with hit points on its sheet shows a bar on its card, with the current and maximum beside it. On your own character you also get a row of buttons to change them: **−5**, **−** (one down), **+** (one up) and **+5**, and under them a small box that takes a whole number of hit points, such as 23, with **Damage** and **Heal** buttons that apply it as the minus and plus buttons would. Your GM has them on every character. The minus buttons are damage, so in 5E and Fantasy d20 your temporary hit points go first, and your hit points stop at 0. A Horror d100 character's hit points go below 0 when the damage is more than is left, since its rules keep track of the number. A character of a game system your administrator installed shows the hit points its game system names, such as stamina, and the buttons work on those: temporary points go first where it has them, and the value stops at 0 and at its most
- Click a character to read its sheet. Right-click one for a menu (on a touch screen, press and hold it): **View Character Sheet** for anyone's character, and for your own **Roll...**, **Temporary HP...** (see [Temporary hit points](#temporary-hit-points)), **Edit Character Sheet** and **Remove from Campaign**, which takes the character out of the campaign and keeps it in your library. From the keyboard, press **Tab** until the character has the focus, then **Enter** for its sheet, or the menu key or **Shift+F10** for its menu
- If you're curious about your fellow adventurers, it's all here
- **Your role** at the bottom of the **Campaign Info** panel, and under it **Leave Campaign**, which takes you out of the campaign after asking (see [Leaving a campaign](#leaving-a-campaign)), and **About CozyVTT**, which shows the credits for the game rules the sheets use (see [Credits](USER_GUIDE.md#credits))

### Center — The Map
This is the battle map. During a session, you'll see your token here and can move it: click it to pick it up, then click where it should go ([Moving Your Token](#moving-your-token)). On a tablet or a phone, see [On a touch screen](#on-a-touch-screen). The toolbar at its top left zooms and fits the view, and you move the view by dragging an empty part of the map ([Moving Around the Map](USER_GUIDE.md#moving-around-the-map)). The map may be a picture your GM uploaded or one they drew in CozyVTT; it works the same either way. When the GM saves a change to the map you are on, its picture changes where you are: your view, and a token you are holding, stay as they were.

### Right Sidebar — Your Tools
A tabbed panel — click a tab to switch between:
- **Chat** — Talk to everyone (an unread badge shows on the tab when messages arrive while you're on another tab)
- **Dice** — Roll your dice
- **Initiative** — See the turn order during combat
- **Notes** — Your own private notes (see [Your Own Notes](#your-own-notes))
- **Session** — The vibe and past sessions (the Live / Paused badge is in the header)

You can also drag the divider to resize the sidebar, or collapse it to give the map more room.

### The Header Bar
The top bar shows:
- Campaign name, a **Live**, **Paused** or **Inactive** badge, and the current vibe
- Connection indicator: a dot that goes green when you're connected
- A **book icon**, **Campaign documents**: the rulebooks and handouts your GM has shared with this campaign
- A **keyboard icon**, **Keyboard shortcuts**: every key the map takes (see [Keyboard Shortcuts](#keyboard-shortcuts))
- **Hide party panel** and **Hide session panel**, which fold the side columns away, and **Show party panel** and **Show session panel**, which bring them back
- Navigation controls

*Screenshot pending — Campaign header with status indicators.*

### On a phone

On a phone, on most tablets held upright and in a browser window narrower than 1,024 pixels, the map fills the screen. Above it a one-line header has the arrow back to your dashboard, the campaign's name and **Live**, **Paused** or **Inactive** (a coloured dot on a phone turned on its side). Along the bottom a bar of buttons opens everything the side panels hold:

| Button | What it opens |
|---|---|
| **Map** | Closes whatever is open, back to the map |
| **Chat** | The chat. A number on the button counts the messages that came in while it was closed |
| **Dice** | The dice roller |
| **Initiative** | The turn order |
| **Party** | The roster, opening on your own characters with their hit point buttons, then the campaign's info, **Leave Campaign** and **About CozyVTT** |
| **More** | **Notes**, **Session** (the vibe and past sessions), **Documents** (your GM's rulebooks and handouts) and **Shortcuts** |

Each opens as a sheet over the map. Chat, Dice, Initiative and Party open at half the screen's height, so you can watch the map, and pinch, pan or tap it, while you chat or roll. Tap the bar at the top of the sheet, or drag it up, for the full height. Close it with its **✕**, its button or **Map**, a drag down, or your phone's **Back**. **Back** also closes a window opened over the map, such as a character sheet; its editor asks **Discard Changes?** first if you have changed something.

In **Dice** each roll takes two lines, who rolled it, what for and when over the expression and its dice, with the total beside them in large type, so several fit in the half-height sheet. A roll with more dice than fit on one line takes more lines, so every die shows, and what a roll is for moves onto the lines below the name when it does not fit beside it, up to three of them.

A press and hold on your token opens its menu as a list from the bottom of the screen, as it does on a character in **Party**'s roster. The map's toolbar keeps **Zoom Out**, **Zoom In**, **Ping** and **Draw** in its one row; its **More** has the rest, such as **Fit to Screen**, the grid and the **Ruler**. Turn the phone on its side and the bar's buttons move into the header, with sheets and menus opening from the right. See [The campaign page on a phone or tablet](USER_GUIDE.md#the-campaign-page-on-a-phone-or-tablet) for the whole of it.

To open CozyVTT from your phone's home screen like an app, full screen, see [Adding CozyVTT to your home screen](USER_GUIDE.md#adding-cozyvtt-to-your-home-screen).

### Rulebooks and Handouts

Press the **book icon** in the header to see what your GM has shared with the campaign: a rulebook, a page of house rules, a handout for the scene. **Read** opens it in a full-screen reader over the map, and the arrow beside it opens it in a new browser tab, handy for keeping the rules up on a second screen while you play. Only Firefox on a computer shows a PDF inside the reader. In Chrome, Edge, Safari and on a phone the reader offers **Open this PDF in a new tab** instead, as the arrow does.

You can read everything on that list and nothing that is not on it. Sharing is the GM's to do, so if a rulebook you expected is missing, ask them. If your GM edits a shared document, you see the new text the next time you open it.

You can keep documents of your own too, from **Documents** on your dashboard: upload a PDF, or write text or Markdown notes and edit them later. Those are yours alone unless a GM shares one with a campaign.

### Connection Status

When you first load the campaign page, CozyVTT connects to the live session. Look for the **connection indicator** in the header — it turns green when you're successfully connected. On a phone the header shows the connection only while it is not working: a spinning icon while it connects, and an icon with a red dot when it has dropped. If you see a loading spinner, just wait a moment.

If you lose connection (WiFi hiccup, a server restart), CozyVTT keeps trying to reconnect by itself for as long as it takes: every few seconds at first, then every 30 seconds, and at once when you come back to the tab. The indicator shows **Connecting...** while it tries. When it shows **Disconnected** or **Connection Error** in red, the **Retry** button beside it tries straight away.

### If your GM hands you the game

A campaign has one GM, but that can be passed on — when a GM steps back, hands
over to a co-GM, or wants someone else to run a session. If it is passed to you,
your screen changes on the spot: you do not need to reload, and nothing about
your character changes. You keep it, and you can still play it.

What you gain is the GM's side of the campaign — the map, token, creature and
settings controls appear in the top bar, and the campaign's roster shows you as
the GM. The person who handed it over becomes an ordinary player.

**Handing it back** is the same action in reverse: **Campaign Settings →
Members**, then the crown beside their name. If the campaign was originally
theirs they can also take it back themselves, so nobody is ever stranded.

If this happens unexpectedly, it is worth asking your GM — it is a deliberate
action somebody took, not something that happens on its own.

### Leaving a campaign

If you no longer want to play or watch, you can leave a campaign yourself; you
do not need to ask the GM.

1. Open the campaign and find **Your role** at the bottom of the **Campaign
   Info** panel, in the left sidebar.
2. Click **Leave Campaign** under it. A window asks whether you are sure and
   says what happens.
3. Click **Leave Campaign** in that window. You see "You left this campaign."
   and land on your dashboard, where the campaign's card is gone.

| What | After you leave |
|---|---|
| The campaign | You stop seeing it and playing in it straight away, in every tab you have it open in |
| Your characters in it | On **My Characters**, yours as before, in no campaign |
| Your tokens on its maps | They stay where they are, with the picture they have; only the GM can move, change or remove them |
| Your place in the initiative order | It stays until the GM removes it |
| Your notes and saved rolls | Kept, and readable from your dashboard under **Notes From Campaigns You Have Left** (see [If you leave or are removed](#if-you-leave-or-are-removed)) |

To come back, ask the GM to invite you again. Your notes and saved rolls are
then in the campaign again; your characters you assign again yourself.

**If you see no Leave Campaign button,** the panel says why. The GM cannot
leave until they hand the GM seat to another member (**Campaign Settings →
Members**, then the crown beside that person, see [If your GM hands you the
game](#if-your-gm-hands-you-the-game)). Whoever owns the campaign cannot leave
it at all, since only the GM could let them back in; they can delete it
instead, on the **Danger Zone** tab of **Owner Settings** (of **Campaign
Settings** while they are the GM).

---

## Chat and Dice

Chat and dice are your two most-used tools. They each have their own tab in the right sidebar, one click apart during a session.

### The Chat Panel

*Screenshot pending — Chat panel with a few messages.*

Type your message in the input box at the bottom and press **Enter** to send; **Shift+Enter** starts a new line. The box grows as you type, up to six lines on a computer and four on a phone. Your display name appears next to your messages.

Chat is for everything: in-character dialogue, out-of-character coordination, questions for the GM, celebrations when you roll a nat 20.

**Chat tips:**
- **System notices**, a small grey line centred in the chat, announce session events like a session starting, pausing or ending
- **Dice results** appear in the **Dice** panel, the tab beside chat, not in the conversation itself
- **Whispers** reach one person only: choose them in the **To** list above the box, or start a message with `/w` or `/whisper` and their name (`/w Mara Meet me by the well`). The line under the box names who it will reach before you send it, and the **To** list goes back to **Everyone** once the whisper is sent. Only the two of you see it, marked with a lock; the GM does not see whispers between players. See [Whispering to one person](USER_GUIDE.md#whispering-to-one-person)
- Scroll up to read the history, and press **Load More** at the top for older messages. The chat holds the newest 400 at a time, and the whole log stays on the server
- A message that doesn't get through, because the connection dropped or the chat cooldown is still running, is marked **Not sent**. **Retry** sends it again, and a message that did get through after all is not posted twice if you retry within ten minutes; **Discard** removes it

### The Dice Roller

*Screenshot pending — Dice roller panel.*

Click one of the seven dice in the row under the roll list, **d20** first, then **d4**, **d6**, **d8**, **d10**, **d12** and **d100**, to roll that die. **Adv** and **Dis** roll a d20 with advantage or disadvantage, and **4d6kh3** rolls four d6 and keeps the highest three; on a computer they sit in the row under the expression, and on a phone under **More**. Your result appears in the **Dice** panel immediately, where everyone at the table can see it. A roll you make from your sheet, the roster or the map's **Roll...** menu lands there too, and a message gives you its result when you can't see the panel (see [Rolling from your sheet](#rolling-from-your-sheet)); if one doesn't go through, a message says why.

**Rolling custom expressions:**
Type directly into the expression input and press **Enter** or **Roll**. The optional **Character** and **Purpose** boxes, under **More** (in the row under the expression on a computer, beside it on a phone), put a name and a note on the roll for everyone to read, such as "Goblin" and "Scimitar damage"; while **More** is closed it counts how many of them still hold text. The circular-arrow button (**Clear all fields**), beside **Roll** on a computer and under **More** on a phone, empties all the boxes. Supported notation:

| Expression | What it does |
|-----------|-------------|
| `d20` | One d20 |
| `2d6` | Two d6s, summed |
| `d100` or `d%` | Percentile roll |
| `1d20+5` | d20 plus 5 |
| `2d6-1` | 2d6 minus 1 |
| `4d6kh3` | Four d6s, keep highest three |
| `4d6kl3` | Four d6s, keep lowest three |
| `4d6dl1` | Four d6s, drop the lowest one |
| `adv` or `dis` | Two d20s, keep the higher (advantage) or the lower (disadvantage); the same as `2d20kh1` and `2d20kl1` |
| `d20+5 adv` | `adv` or `dis` after a roll with one d20 rolls that d20 twice: here two d20s, the higher kept, plus 5. The roll before the word needs exactly one d20 |
| `6d6>=5` | Six d6s; the total is how many show 5 or more |
| `6d6<=2` | Six d6s; the total is how many show 2 or less |
| `6d6>=5 + 1` | How many of six d6s show 5 or more, plus 1 |
| `6d6=6` | Six d6s; the total is how many show 6 |
| `10d6=2,4,6x2` | Ten d6s; each die showing 2 or 4 counts one, and each 6 counts two |

**Counting successes.** The count goes straight after the dice, with no spaces: `>=` and a number, `<=` and a number, or `=` and the faces that count, with commas between them. The number, and each face, is from 1 to the size of the die; a face is written once, `x2` after it counts it twice, and up to 20 faces may follow `=`. Faces are listed one by one, so `6d6=4-6` is refused: write `6d6=4,5,6`. `>` and `<` on their own are not taken: write `6d6>=6` for "more than 5". `>=` and `<=` are two characters each; the single signs ≥ and ≤ are refused with a message saying so. One term cannot both count and keep or drop dice, so `4d6kh3>=5` is refused; `adv` and `dis` cannot follow a roll that counts; and nothing can be divided by a count, since it could be 0.

In the **Dice** panel, each die of a counting roll that counted is in bold and the others are dimmed, a die that counted twice shows **×2**, and the dice end with how many successes they made, such as "= 3 successes". A screen reader says "not counted" after each die that did not count, and "counted twice" after a die that did. A roll of no dice, such as `0d6`, says "no dice" where its dice would be.

One roll can hold up to 100 dice in all, dice of up to 1,000 sides, and numbers up to 9,999, and the expression can be 200 characters long. Its total must stay within about 2.1 billion either way, however the dice land, and it can never divide by something that could be zero, so `1d20/0` and `9999*9999*9999` are refused. Spaces are fine around `+`, `-`, `*` and `/`, but two terms need an operator between them: `1d20 5` is refused, where `1d20+5` is meant. Anything over those limits is refused with a message saying which, and a roll made while the session is paused follows exactly the same rules.

*GIF pending — Typing a dice expression and seeing the result in the Dice panel.*

**Saved rolls.** Some rolls aren't on your character sheet and never will be — a
homebrew subsystem your table invented, a recurring `2d6+3` for a house rule,
`4d6kh3` for rolling up a new character, an attack the sheet can't describe.
Rather than retyping those every session, save them: press **Saved** in the row
under the expression (on a phone, under **More**), give the roll a name and an expression, and it becomes a button of
its own in that row. Click it and it rolls, with its name as the roll's purpose (or a
purpose of its own, below), so the **Dice** panel shows "Longsword" and not
just `1d20+5`. Whatever is in the
**Character** box goes with it, as for a typed roll.

A saved roll can also have a **Character** and a **Purpose** of its own, in the
two optional boxes under the name and the expression (up to 200 characters
each). While the dice panel's **Character** box is empty, the roll is made as
the saved roll's character; when the box has a name in it, the box wins, as it
always has. A saved roll with a purpose of its own goes out with that purpose
in place of its name, so a button called "Goblin" can show "Scimitar attack" in
the **Dice** panel. The dice panel's own **Purpose** box is for rolls you type;
a saved roll leaves it alone. The character is plain text: it is not
linked to a character sheet. The **Saved** list shows each roll's character and
purpose under its name, and you can change or clear them with the pencil
button (**Edit**) beside it.

If you have just typed something into the expression box, opening **Saved**
carries it across, so naming it is the only thing left to do.

Your list of saved rolls is **yours alone** — not even your GM can see it, only
the roll you make with one, with its character and its purpose or name — and saved rolls stay
with the campaign you made them in, so one table's homebrew doesn't clutter
another game. You can rename, edit or delete them from the same **Saved** button,
and you can keep up to 50 per campaign. If an expression can't be rolled, CozyVTT
says so when you save it rather than letting you find out later with a button
that never works.

**Why everyone saw my roll:** Dice results are public by default — everyone sees what you rolled unless you tick **Secret Roll** first (see *Secret rolls* below). When your GM rolls secretly, or for a creature you can't see, nothing reaches you at all, not even a notice that they rolled. The exception is a creature in your initiative order: you see its rolls wherever it is.

**Your roll history sticks around.** The panel reads like the chat beside it — a running list, oldest at the top, newest at the bottom — so you can see several rolls at once instead of stepping through them one at a time. It's kept on the server, so refreshing the page, closing the tab and coming back, or losing your connection for a minute won't wipe it. Only the GM can clear it. When your GM rolls for a creature that you can see and others can't, the roll is in your list and not in theirs, and it stays there.

**Secret rolls.** Tick **Secret Roll** (on a phone, under **More**) and your result is hidden from the other players. It still appears in your own list, marked as secret, so you can look back at it. **Your GM can see it too** — that is deliberate, so they can settle a dispute about what was actually rolled. If you would rather not have your secret rolls cluttering the list, the **Secret** button at the top of the panel (on a phone, the eye under **More**), which appears once the list holds a secret roll, hides them; that only changes your own view, and nobody else's rolls are affected either way.

Nobody else's secret rolls ever reach you. Not hidden in the page — never sent to your browser at all.

One thing to know: if the GM has **paused** the session, your rolls from the **Dice** tab are worked out in your own browser and aren't sent anywhere. Handy for messing about between scenes, but those rolls vanish if you refresh. A roll from your sheet, the roster or the map's **Roll...** menu still goes to the table as usual.

### Rolling from your sheet

Your character's sheet rolls at the table when you open it on the campaign page, from the **Campaign Roster** for instance. Click an ability, a saving throw, a skill or an attack to roll it, or a weapon's damage to roll that. Damage the dice can't roll, such as `1d8 slashing`, stays on the sheet as text: pointing at it or clicking it says why, and nothing is rolled. On a 5E or Fantasy d20 sheet, put just the dice in the damage roll box (**Damage Roll** in 5E), such as `1d8+3`, and the type in the damage type box. The roll lands in the **Dice** panel named for what it was, such as "Dexterity Save". A small dice icon beside a stat says it rolls. A sheet opened from the **Characters** page doesn't roll, since there's no table there.

**With the keyboard.** Press **Tab** to move from one stat that rolls to the next, each outlined as it is reached, and press **Enter** or **Space** to roll it as a click would, in the sheet's **Roll mode**. An attack's damage, and a weapon's, is a stop of its own after the attack. On an ability, a saving throw, a skill or an attack, **Shift+F10** or the menu key opens the menu described below: the arrow keys move through it, **Enter** rolls the one chosen, and **Esc** closes it; either way you are back on the stat.

**The Roll... window from the keyboard.** The **Roll...** window that your token, your character in the **Campaign Roster** or your name in the initiative tracker opens lists the same rolls. On a computer it takes the focus as it opens, on its **Close** button: **Tab** moves through its rolls and stays inside the window while it is open, **Enter** rolls the one that has the focus, and **Esc** closes it. However it closes, the focus goes back to where it was before, such as the map or your name in the tracker when you opened it from the keyboard.

**Knowing it rolled.** The stat you click or tap gives a short pulse as its roll goes (with reduced motion turned on in your system, a brief highlight), and a phone that allows it, such as one with Chrome on Android, gives a short buzz; an iPhone lets no website vibrate. The sheet covers the **Dice** panel, so a message at the foot of the sheet gives the roll's result for a few seconds, such as "Longsword Attack: 17". A secret roll opens the **Secret Roll** window with its result instead. A roll that only counts successes gives its count, such as "Mend: 3 successes". A roll's message too long for two lines is cut short; the roll is in the **Dice** panel in full. An error shown there keeps its place until its time is over, whatever you roll meanwhile.

**Rolls made without a sheet open.** A roll you make from a **Roll...** window, opened from your token, the **Campaign Roster** or the initiative tracker, gives the same message at the top right of the page while the **Dice** panel is out of sight: another tab is open, or the session panel is hidden. With the **Dice** panel in view there is no message, since the roll shows there. The message is only for your own rolls, and a new roll's takes the place of the last one's. An initiative roll gives one too, with your token's name, such as "Aria Initiative: 14", unless you can see its number in the initiative tracker or the roll in the **Dice** panel.

**Advantage and Disadvantage.** Right-click an ability, a saving throw, a skill or an attack for a small menu of **Normal**, **Advantage** and **Disadvantage**, and choose one to roll. On a phone or a tablet, press and hold the stat for half a second instead: the menu opens where your finger is, and you lift your finger and tap a choice. The stat doesn't also roll as you lift, and a finger that slides scrolls the sheet as usual and opens nothing.

| Choice | What is rolled | The Dice panel says |
|---|---|---|
| **Normal** | One d20, as a click rolls it | Dexterity Save |
| **Advantage** | Two d20s, keeping the higher (`2d20kh1`) | Dexterity Save (Advantage) |
| **Disadvantage** | Two d20s, keeping the lower (`2d20kl1`) | Dexterity Save (Disadvantage) |

On a Fantasy d20 sheet the menu reads **Normal**, **Fortune** and **Misfortune**, which roll the same way. Click or tap anywhere else, or press **Esc**, to close the menu; the sheet stays open. Damage and hit dice have no menu, since the rules give advantage to ability checks, saving throws and attack rolls only. A Horror d100 sheet rolls `1d100` and has no menu. Its characteristics roll at five times their value, each under its roll's name (Effort for STR, Luck for POW and so on), and the **Dice** panel shows the chance to roll under.

**Roll mode, for a run of rolls.** When several rolls in a row have advantage, set **Roll mode** in the sheet's header to **Advantage** (or **Disadvantage**). Every ability, saving throw, skill and attack you click, tap or roll from the keyboard after that rolls that way, and the **Dice** panel says so on each one. It stays set until you change it back to **Normal** or close the sheet, starts at **Normal** each time you open the sheet, and is highlighted while it's set to anything else, so you can see it's on. Damage and hit dice still roll as written, and a choice in the menu goes for that one roll whatever **Roll mode** says. On a Fantasy d20 sheet it reads **Normal**, **Fortune** and **Misfortune**. A Horror d100 sheet has no **Roll mode**, and neither has a sheet you can't roll from, such as another player's character or a sheet opened from the **Characters** page. The sheet of an installed game system has it where the game system says its rolls can be made twice, keeping the better or the worse; there it changes only a roll whose dice start with one d20, and leaves any other roll, such as `1d100`, as written, as it does a roll that takes its number of dice or the size of its die from your sheet, or that counts successes.

---

## Moving Your Token

When the GM has placed your character's token on the map, you can move it: click the token to pick it up, move the pointer to where you want it, and click that square to put it down. Letting go of the mouse button does not put it down, so there is no need to hold it. Right-click, press **Esc**, or move the pointer off the map, to put the token back where it was. You can't move it while the session is paused or has ended; its details then say so.

**How far it has come.** While you hold your token, the bottom left of the map shows how far it is from the square you picked it up from to the square it would land on, such as "Carried 15 ft (3 sq)". It is measured as the **Ruler** measures (see [Measuring and Spell Areas](#measuring-and-spell-areas)), by the map's grid scale and its rule for diagonals, and the squares count a diagonal as one. It is in the unit your GM chose for the map, so it may read "Carried 4.5 m (3 sq)". On a map with no grid it is the straight line from where your token stood, with no squares: "Carried 17 ft". It sits beside the square under your pointer, or just above the token card when one shows there; on a phone it is at the foot of the map, inside the token card when the phone is on its side. It goes when you put the token down or back.

**Selecting a token.** Clicking a token also selects it, and a dashed light-blue ring marks it until you click empty ground or select another; dragging the map leaves it selected. You can select any token you can see, yours or not, by clicking it; a right-click selects the token too when its menu opens for you. A token that isn't yours is only selected, never picked up. A screen reader says which token is selected and on which square or hex, or, on a map with no grid, how far it is from the map's left and top edges.

**Moving from the keyboard.** Click the map first, so the keys go to it. With your token selected, the arrow keys move it one square, or five with **Shift**; if you're holding it, an arrow puts it down one square over from where it stood. **,** and **.** (or **<** and **>**) select your previous or next token, handy when you control more than one, and the map pans to keep it in sight, two squares in from the edge. **Enter** opens the selected token's menu, **D** opens a door's (see [Why parts of the map are dark](#why-parts-of-the-map-are-dark)), and **Esc** lets go of one thing at a time: the menu, then the **Ping** button if you pressed it, then a token you're holding, then the drawing tools, the ruler or the area template if you have one up, then the selection. The mouse's rules apply: no moving while the session is paused, and not onto a square someone else is standing on. The keys go to the map only while it has the keyboard: click anywhere else, such as on the chat, and they go there instead, and a window open over the map takes them too. Click the map again to take them back. A token you selected that the map no longer shows, because it has gone under fog, stays selected but the keys leave it alone. Every key is in [Keyboard Shortcuts](#keyboard-shortcuts).

**On a map with no grid.** Some maps have no squares: your GM decides that for each map. There your token goes down exactly where you click, and the part of it you picked up stays under the pointer. An arrow key moves it as far as one square would be, 5 ft on most maps, or five times that with **Shift**, and it stops at the edge of the map.

**On a hex map.** Some maps have hexes. Click the hex your token should go to. An arrow key moves it one hex, or five with **Shift**: two of the keys run straight along a row or a column, and the other two step from one to the next. A key with only half a hex to go to does nothing, as on a map one hex high or wide: click the hex you want. While you hold your token the distance counts hexes, such as "Carried 15 ft (3 hexes)". A token two hexes wide stands on the point where three hexes meet.

*GIF pending — Picking up a player token and placing it across the map.*

A token you carry with a mouse past the edge of the map is drawn at the edge, where the rest of the table sees it.

Your movement is visible to everyone in real time — your party can watch you creep around the corner (or run straight into danger).

**Turning your token.** To show which way you're facing, right-click your token (on a touch screen, press and hold it) and choose **Rotate Left** or **Rotate Right**: each turns it 45 degrees, and the menu stays open so you can keep turning. Or select it and press **[** to turn it anticlockwise or **]** clockwise. Everyone sees it turn. You can turn any token the GM has made yours to control whenever you can move it: like moving, turning waits while the session is paused or has ended.

**When you can't move your token:**
- If the session is **Paused**, moving and turning your token are disabled until the GM resumes. If the GM pauses while you are holding your token, it goes back to where it was
- If your token hasn't been placed by the GM yet, it won't appear on the map
- If the GM has handed control of your character's token to someone else, or to nobody, it is not yours to move until they set you as its controller in **Edit Token**
- If the GM has ended the session (status shows "Inactive"), movement is disabled until the next one starts

*Screenshot pending — Paused session banner blocking movement.*

If your token is missing or in the wrong place, just let your GM know in chat — they can adjust it.

### On a touch screen

On a tablet or a phone your finger does what the mouse does, and a little more:

| To | Do this |
|---|---|
| Move your token | Put your finger on it, slide it to the square and lift: it goes down where you lift, and stays selected. A second finger on the glass before you lift puts it back where it was. |
| Move it in two taps | Tap your token, then tap the square. In between it stays in your hand, drawn faded on its own square with the selection ring, its hit-point bar and its conditions, so you can move the map with one finger, or pinch, and keep hold of it. Slide the token from its own square to carry it, or tap the square it came from to put it back. |
| Put back a token you are holding | Tap **Put back** in the bar at the top of the map, which names the token. It does what **Esc** does. |
| Move the map | Slide one finger anywhere but on a token you can move. Pinch two fingers to zoom, about your fingers. |
| Read a token's details | Tap it. It is selected, and its card shows at the bottom left of the map (on a phone, across its foot), as hovering it with a mouse would (see [Pointing at a token](#pointing-at-a-token)). The card lets taps through to the map under it, except on its **✕**, which closes it until you next tap a token, the same one included. A small phone on its side leaves the card out while the map has no height for all of it. |
| Open a token's menu | Press and hold the token for half a second: the menu a right-click opens there opens, with the same items, and the token is selected. Lift your finger and tap an item. |
| Open a character's or a combatant's menu | Press and hold its row in the **Campaign Roster** or the initiative tracker for half a second: the menu a right-click opens there opens. A tap on a character still opens its sheet, and sliding your finger scrolls the panel. |
| Roll from your sheet with advantage | Tap a stat to roll it. Press and hold it for half a second for **Normal**, **Advantage** and **Disadvantage** (**Fortune** and **Misfortune** in Fantasy d20), or set **Roll mode** in the sheet's header for a run of rolls. See [Rolling from your sheet](#rolling-from-your-sheet). |
| Open or close a door | Tap it, as you would click it. Press and hold it for its menu. |
| Measure a distance | With the **Ruler** up, tap the square, or slide one finger to it; the line stays after you lift (see [Measuring and Spell Areas](#measuring-and-spell-areas)). |
| Aim a spell area | With **AoE Shape** up, slide your finger from the square it comes from towards the target (see [Measuring and Spell Areas](#measuring-and-spell-areas)). Untick **Snap to grid** to place it off the grid, as **Alt** does with a mouse. |
| Point at the map | Tap the spot twice, quickly, on empty ground: everyone sees your ping where the second tap lands, as with **Tab**. It works while no tool is up; two taps on a token do what they always do, and ping nothing. Or press and hold the spot for half a second, on empty ground or on a token that has no menu for you. Or tap **Ping** in the map's toolbar, then tap the spot; you can move the map first. Tap **Ping** again to put it away. |
| Draw on the map | With **Draw** up, one finger draws and two fingers move and pinch the map; with the eraser, the text label or the polygon, one finger moves the map too, and a tap acts. Holding a finger still opens no menu (see [Drawing and pointing](#drawing-and-pointing)). |

On a map with no grid, your token goes down exactly where you lift your finger, or where you tap. While you hold a token you tapped, a tap on the faded token puts it back; to move it only a little, slide it. The **Ruler** ends, and a spell area is placed, exactly where your finger is too, and there is no **Snap to grid** to untick.

On a hex map your token goes to the hex you lift your finger on or tap, and a tap on a token you hold puts it back.

A stylus works as a mouse, and opens no menu by holding: use a finger for that. Tap your token with it to pick it up and tap the square to put it down. On a tablet that can tell a stylus hovering just above it, the token follows the stylus meanwhile; take the stylus away and the token waits, faded, on its own square.

On a phone or a tablet some controls are bigger than on a computer, at least 44 pixels square, so a fingertip hits the one it means: the map's toolbar, **Put back**, the **AoE Shape** panel's buttons, the card's **✕**, the items of the token, door and character menus and of a character sheet's roll menu, the buttons of a sheet's **Roll mode**, the close buttons of messages, dialogs, side panels and the **Roll...** pickers, the icon buttons in the page's header, your character's hit point buttons in the party panel, and the names and your die in the initiative tracker. A menu taller than the screen scrolls. Where a row is too narrow for its buttons, they go onto a line of their own: in a narrow party panel your character's hit point buttons take two lines, **−5** and **−** beside the hit points and **+** and **+5** under them on the right. With a mouse they keep their usual size, and other controls keep the size they have on a computer.

### Two creatures can't stand in the same square

Try to finish a move on a square somebody is already standing in and the move is refused, with a note saying who is in the way. That matches the rules: you can move *past* another creature, but you can't end your move on top of one. A creature hidden from you, in the dark or under fog, usually doesn't stop your move, because your browser isn't told it is there; where it does, the note says "Someone".

On a map with no grid, the move is refused where your token would overlap another creature's. You can stand right beside it, and a very small overlap, up to a tenth of a square, is let through. If you are refused, put your token down a little further away.

On a hex map, the move is refused where your token would cover a hex another creature covers. A long token takes a round area as wide as it is long, so hexes beside its picture can be taken though they look empty. The note then says that its ground reaches there.

A creature at **zero hit points** is the exception. It's drawn faded to show it's down, and you can move onto its square — the body stays there marking where it fell without getting in the way of the fight. That only works when you can see its hit points: another player's character, or a creature whose HP bar the GM has turned on. A creature whose hit points the GM keeps hidden looks standing to you until the GM removes it.

If your token ends up underneath another one anyway — your GM can place tokens wherever they like — clicking the square still picks up **your** token, not the one drawn over it. You can always get your own token back.

### Pointing at a token

Hover any token and a card appears in the bottom-left with a large view of its picture, its name, on a map of squares the numbers of the square you are pointing at, such as (4, 7), its **HP**, any **conditions** it has, and its **Initiative** if it is in the current fight. It stays useful while you are holding a token: the card follows the square under your cursor, so you can see who is already standing where you are about to land. On a touch screen, which has no hover, tap a token instead: the card shows the token you selected, and taps on the map under it still reach the map. Close it with **✕**; it shows again the next time you tap a token.

On a map with no grid, the card also says where the token stands: "20 ft across, 76 ft down" means its centre is 20 ft from the left edge of the map and 76 ft from the top. On a map in another unit it reads in that unit, such as "6 m across, 22.9 m down".

On a hex map, the card says which hex the token is on: "Row 5, hex 4" is the fourth hex of the fifth row, counted from the top left. On a map in columns it reads "Column 5, hex 4".

You will only ever see what you are meant to. Another player's hit points come from their character sheet, which you can already read. A creature's are the GM's to reveal, and appear only once they turn its HP bar on. A grey token with a question mark is something you can see but cannot make out: the GM has obscured it, and your browser is not sent its name, picture, conditions, hit points or who controls it until they reveal it. And a token standing in unrevealed fog tells you nothing at all — no name, no picture, nothing.

### Temporary hit points

When a spell or a feature gives your character temporary hit points, right-click your token (on a touch screen, press and hold it), or your character in the **Campaign Roster**, and choose **Temporary HP...**. Type how many and press **Grant**.

Temporary hit points don't add together. If your character already has some, the window asks which to keep: **Keep 10** leaves the ones you have, **Take 12** swaps them for the new ones. Damage takes them first, healing never brings them back, and everyone at the table sees them on your roster card and your token's bar.

It's offered in 5E and Fantasy d20, on your own character, while your sheet has hit points. A Horror d100 sheet keeps no temporary hit points (its rules give a character none), so it isn't there. A character of a game system your administrator installed has it where that game system gives its hit points temporary points, named by that game system's word for them, such as **Temporary Vigor...**. If the game system is updated while the window is open, it says "This game system was just updated. Try again in a moment."; press **Grant** again a moment later. You can't give them to another player's character, or to a creature you control; ask your GM.

### Why parts of the map are dark

If your GM uses **fog of war**, most of the map starts hidden. It's how your GM keeps a dungeon from being a spoiler — you see a room when you get there, not before.

Areas open up as you explore. If your GM is using **dynamic lighting** as well, what you can see also depends on where your character is standing, which walls are in the way, and what is lit, so the view shifts as you move. Anything in bright light shows clearly. Dim light, and the dark within your character's darkvision, show half-dark. Beyond that is black, but the square you stand on is always visible, so you always know where you are. If your GM keeps **Remember Explored Areas** on for the map, places your character has already seen stay on your map, greyed and darkened, until you can see them again, so a corridor you have walked is not pitch black behind you. A light only shows you something you could actually see — a lamp burning inside a closed room tells you nothing from outside it, and whatever is in there stays hidden until you can see in.

Things worth knowing:

- **Creatures standing in hidden areas are invisible to you** — including their tokens, and including their turn marker during combat. If the initiative tracker shows a creature you can't find on the map, it is somewhere your character can't see, in the dark or behind a wall. A creature the GM has hidden, or one still under fog of war, is not listed at all until they reveal it, and neither is one on a map the GM hasn't switched to, or on the other plane when your GM uses the spirit realm.
- **You can't reveal fog yourself.** Only the GM can, so there's nothing you can accidentally break by moving around.
- **With dynamic lighting on, you see through the tokens you control.** If you control none on the map, the whole map is black and a line at its foot says **You have no token on this map to see through. Ask your GM for one.** Your GM can give you control of a token, and the line goes. In the spirit realm only a token there counts, so the line says the same about the spirit realm.
- **You open and close the doors you can see.** Click a door to open or close it, or right-click it for **Open Door** or **Close Door**. From the keyboard, press **D** on the map: the menu of the door nearest your selected token opens, with the keyboard on its first item. **D** again goes on to the next nearest door, with the menu open or closed, and **Esc** closes it. With dynamic lighting on, that means a door your character can see: one in the dark, or behind a wall, can't be clicked until you can see it. With fog of war on, it means a door beside a square the GM has revealed to you. A locked door looks like any closed door until you try it, and then you are told it is locked.

### Sound and weather on the map

Your GM can start an ambient track and lay weather over the map: rain, mist, drifting leaves, sparkles, snow or wind. Both arrive on their own when your GM sets them, and stop when your GM stops them; there is nothing for you to turn on. The time of day can carry its own music too, which changes when the GM changes the vibe.

If you hear nothing, check your browser has not blocked sound for the tab. Most browsers refuse to play audio until you have clicked something on the page, so clicking anywhere in the campaign usually starts it.

---

## Your Own Notes

The **Notes** tab is yours alone. Keep up to 200 notes for a campaign — a plan for next session, what you've worked out about the villain, who owes whom money.

**Nobody else can read them.** Not the other players, and not your GM. That's enforced by the server, not just hidden from view.

**Write in Markdown.** A `#` makes a heading, `**bold**` makes bold, a `-` starts a list, and `[text](https://…)` makes a link. The eye button switches to a preview so you can see it laid out; the pencil switches back to editing.

Notes save themselves a moment after you stop typing — there's no Save button to forget. Pick between them with the dropdown at the top, and the **+** button starts a new one.

A single note can hold about fifty pages of text, so a long campaign journal is fine. If you paste in something enormous the counter under the note turns red and it won't save until you trim it.

### If you leave or are removed

**If you leave the campaign or are removed from it,** an open campaign page says "You left this campaign." or "You were removed from this campaign." and takes you to your dashboard (if a character sheet there has unsaved changes, it stays open so you can save them first, and the page goes to your dashboard once they are saved or discarded). A page that was not connected at the time, such as one on a computer that was asleep, also goes to your dashboard when it reconnects. Within a minute of your leaving or removal it says the same as an open page, and after that "You are not a member of this campaign."; for a deleted campaign it says "This campaign does not exist. It may have been deleted." Opening a campaign you are not in does the same. Your notes and saved rolls for it are not deleted, and you can still read them. They appear on your dashboard under **Notes From Campaigns You Have Left**: press **Open** beside the campaign to read each note and see your saved rolls, with each roll's **Character** and **Purpose**, and **Download** in that window to save them all, those included, as one Markdown file (plain text you can open in any text editor). The download fetches all the notes in one go, so with many long notes it can take a few seconds. It can be used 60 times an hour; past that it says how many minutes to wait. You can no longer change them. If you are invited back, they are in the campaign's **Notes** tab and **Saved** list again. If the campaign is deleted, they are deleted with it, so download anything you want to keep.

### Catching up on last time

The **Session** tab has a **Past Sessions** list. When your GM ends a session they can write a few lines about what happened, and those notes appear here — newest first, with the date and how long you played. It's the place to look when you've forgotten whose idea the rope was.

If a session shows no notes, your GM simply didn't write any that night.

---

## Measuring and Spell Areas

Two tools in the toolbar above the map answer "can I actually reach that?" before you commit to a turn. Both are private — they draw on your screen only, so nobody sees you working out whether the fireball catches your own party.

Distances are in the unit your GM chose for the map: feet, metres, miles or kilometres. Your character sheet does not change with it: its speeds and ranges stay as they are written, in feet in 5E and Fantasy d20. On a map in metres, count in squares. At 1.5 m a square, one square is 5 ft on your sheet:

| On your sheet | Squares | On a map at 1.5 m a square |
|---|---|---|
| 5 ft | 1 | 1.5 m |
| 20 ft | 4 | 6 m |
| 30 ft | 6 | 9 m |
| 60 ft | 12 | 18 m |

**Ruler** (the ruler icon): measures from **your own token**, so there's nothing to click: turn it on and move the cursor, and the distance follows, using the map's scale and its diagonal rule, such as "15 ft (3 sq)" or "4.5 m (3 sq)". On a map with no grid it is the straight line from the middle of your token to the cursor, with no squares: "17 ft". On a hex map it counts hexes from the one your token is on: "15 ft (3 hexes)". A token two hexes wide is counted from the hex its card names, the lowest of the three it covers and, where two are as low, the one on the right, so the ruler can read one hex more or less than the distance shown while you carry it. If your GM hasn't placed your token on the map yet, the ruler has nothing to measure from and won't draw. A spectator has no token, so it measures nothing for them.

On a touch screen, which has no cursor, tap the square you want to measure to, or slide one finger to it: the line stays when you lift, and the next tap moves its end. While the ruler is up, one finger measures and two fingers move and zoom the map. A tap on your own token still picks it up and puts the ruler away, and while you hold it a tap puts it down, as it would with the ruler away. A stylus taps the same way.

Press **Esc** to put the ruler away. An end you tapped is dropped first.

**AoE Shape** (the lightning icon): draws a spell area. Pick **Circle**, **Cone**, **Line** or **Cube**, set the size in the map's unit or use one of the presets, and move the cursor to position it. The size starts at 4 squares' worth, which is 20 ft at 5 ft a square. The smallest size is one square's worth, or 5 ft on a map in feet with larger squares. A size can hold a decimal, typed with a point or a comma. A cone has your game's shape: in 5E as wide at its far end as it is long, in Fantasy d20 a quarter circle.

For a cone or a line, **click your own token first**. The square you click becomes the pivot (on a hex map, the hex), and moving the cursor swings the shape around it: the point it comes out of slides around the square's edge to follow your aim, so it always leaves that square on the side you're pointing. If your token is wider than one square or hex, click the one on the side you're aiming, or the shape crosses the rest of your token. Keep turning until you can see what the attack catches.

For something you cast at a distance rather than from yourself — a wall of fire, say — hold **Alt** while clicking, or untick **Snap to grid** in the AoE panel. That drops the grid snapping and pins the shape exactly where you clicked, and it turns about that point instead.

On a map with no grid, every shape goes exactly where you click, so there is no **Snap to grid** and no need for **Alt**. A cone or a line starts at that point: click the edge of your token on the side you are aiming.

On a touch screen, which has no cursor to aim with, put your finger on the square the cone or line comes from and slide it towards your target: the shape is pinned on that square and turns to follow your finger, and stays aimed when you lift. A tap moves a shape to the square you tap.

Press **Esc** to drop the placement, and again to put the tool away.

Shapes cover whole squares wherever the grid allows it. On a hex map they cut through hexes instead. A cone's spreading edges are at an angle so they'll still clip across squares — that's the shape, not a bug. Judge the edge cases the way you would at the table, and if it matters, ask your GM.

### Pointing at the Map

Saying "no, the *other* door" never works. Instead, click the map, put your mouse where you mean and press **Tab**. A dot appears with rings radiating out of it, in your colour and labelled with your name, and everyone at the table sees it in the same spot for a couple of seconds.

A few things worth knowing:

- **Your mouse has to be over the map's picture.** Tab does nothing if the cursor is over the chat panel, the sidebar or the empty space around the map.
- **Click the map first.** Tab pings only while the map has the keyboard, which a click on it gives. Typing in chat, or on a button or a panel divider, Tab moves between controls as usual.
- **Shift+Tab leaves the map.** Once you've clicked the map, Tab pings while the pointer is over it; **Shift+Tab** takes the keyboard back to the page's controls.
- **Anyone can ping**, players and GM alike. Your colour is assigned automatically and stays the same every session.
- Pings are just a gesture. They don't move anything, don't reveal anything, and vanish on their own.

If you ping repeatedly in quick succession, some will be quietly ignored — that's a spam guard, not a bug.

**Without a keyboard**, click or tap **Ping** in the map's toolbar, then the spot; click it again or press **Esc** to put it away without pinging. On a touch screen you can also press and hold the spot for half a second, on empty ground or on a token that has no menu for you (see [On a touch screen](#on-a-touch-screen)).

**Double tap to ping.** A tap that closes a menu does not count toward one. On a touch screen, two quick taps on empty ground ping the spot where the second lands. The taps must come within half a second of each other and land within 20 pixels of each other. The first tap still does what a tap does, such as clearing the selection, so there is no wait. A third quick tap starts again: three taps ping once, four twice. It works only while no tool is up: with **Ping**, **Draw**, the **Ruler** or **AoE Shape** up, a tap is that tool's. Two taps on a token, or on a door, do what they always do and ping nothing; to point at a creature, use **Ping**, or press and hold it if it has no menu for you. A stylus double taps the same way; a mouse's double-click pings nothing.

### Drawing and pointing

**Draw** (the pencil, after **Ping** in the map's toolbar) opens the drawing tools in the top right corner of the map, with the pen chosen; on a phone they open in a strip across the foot of the map. Sketch a plan, circle a door, label a room: everyone at the table sees it as you draw, and it stays on the map until it is erased. Click **Draw** again, the **×** on the panel (**Done** on a phone's strip), or press **Esc** to put the tools away.

| Tool | How |
|---|---|
| **Pen** | Drag to draw freehand. A click makes a dot. |
| **Line**, **Arrow** | Drag from one end to the other. |
| **Rectangle**, **Ellipse** | Drag from one corner of the box to the other. |
| **Polygon** | Click or tap each corner, then the first corner again, or **Done**, to close it. |
| **Text label** | Click or tap where it goes, type it and press **Enter**. |
| **Eraser** | Click or tap one of your own drawings to erase it. |
| **Laser pointer** | Drag to point at something. Everyone sees the trail, which fades within 3 seconds; nothing is kept. With reduced motion turned on in your system the trail does not fade: it shows whole for 3 seconds, then goes. |

Pick a colour, a width, and for shapes **Fill shapes** and **Snap to grid**. **Snap to grid** is not offered on a map with no grid. **Clear mine** erases every drawing of yours on the map. You can erase only your own drawings; the GM can erase anyone's.

While the tools are up, a click draws, so it does not pick up your token. Put them away to move it. With a mouse the right button moves the map; on a touch screen, two fingers do.

You can draw while your GM lets players draw (**Players may draw**, on unless they turn it off), except while the session is paused or has ended. Then, while the map holds drawings of yours, **Draw** offers only the eraser and **Clear mine**, so you can still tidy up, and says why; with none, it is gone from the toolbar. A spectator has no **Draw**. A ping is different: anyone can ping, a spectator too, at any time.

Drawings are the topmost layer of the map: they show over the tokens, the fog and the dark, so you can plan over ground you have not seen yet ("we'll head this way"). The laser pointer shows over everything too, as a ping does.

---

## The Initiative Tracker

The **Initiative** tab in the right sidebar shows the turn order. As the GM adds combatants they appear there, and when the GM clicks **Start Combat** the first one's turn begins.

*Screenshot pending — Initiative tracker during combat.*

You'll see:
- **The combatants in the fight**, in order, highest initiative first. A creature isn't listed while the GM has it hidden, while it is under fog of war, while it stands on a map the GM hasn't switched to, or while it is on the other plane when your GM uses the spirit realm; one that is merely out of your sight in the dark is listed. When the GM reveals one, it takes its place in the order
- **Current turn** highlighted. While a creature that isn't listed takes its turn, the round shows and nobody is highlighted, until the turn comes to someone who is listed
- **HP** for a creature once the GM has turned its HP bar on, and for any creature token you control; it follows the token as the GM changes it. Your own character's hit points are on your sheet and roster card, not in the tracker

When it's your turn, your name is highlighted. Describe your actions in chat and move your token on the map.

The GM controls when initiative advances — after your turn, they'll click **Next Turn** and the focus moves to the next combatant.

*Screenshot pending — Your name highlighted in the initiative order.*

**During combat tips:**
- Have your actions planned before your turn — it keeps things moving
- Check HP totals to gauge how the fight is going
- Use chat for action narration and out-of-character dice commentary

**Sheets and rolls from the tracker.** Click or tap a character's name in the tracker, or right-click it, and choose **View Character Sheet** to read their sheet, or, on your own character, **Roll...** for the same rolls as right-clicking your token on the map. Double-clicking a character's name opens their sheet straight away. From the keyboard, press **Tab** until the name has the focus and press **Enter**, the menu key or **Shift+F10** for the menu; the arrow keys go through it, and **Esc** closes it. Creatures have nothing to open here, and neither does a character whose token you can't see on the map, in the dark for instance: the tracker still lists them, but it offers their sheet only once their token is in your sight.

**Watch the map, too.** Whoever's turn it is gets a pulsing gold ring around their token. That's the fastest way to tell which creature is acting when the GM has several of the same monster on the board — three identical wolves look alike in the list, but only one is ringed on the map.

If a creature is out of your sight in the dark, you won't see a ring for it — the tracker will show its turn passing, but its position stays a mystery. A creature the GM has hidden, or one still under fog of war, isn't in your tracker at all, and neither is one on a map the GM hasn't switched to or on the other plane. While such a creature takes its turn, the tracker shows nobody's turn, and the round stays as it was until the next turn you are shown: something out there is acting. If nobody in the fight is someone you are shown, the tracker shows no fight.

**Not sure which wolf is which?** Hover a name in the tracker and that creature's token lights up on the map with a thin white outline. It works the other way too — hover a token on the map and its row in the turn order tints. Hovering only points; it never selects or moves anything.

**Reading conditions on the map.** A creature under a condition carries small amber badges in the lower half of its token, each a two-letter code — **PA** for Paralyzed, **PO** for Poisoned, **PR** for Prone, and so on. In 5E the GM can mark effects the same way, with codes of their own, such as **BS** for Blessed, **CO** for Concentrating and **HM** for Hunter's Mark. In a game system your administrator installed, the codes are the ones that system gives, up to four characters long. The row keeps inside the token, so a small one shows as many codes as there is room for, up to four, and counts the rest in a grey **+N** badge, always the last. Zoomed far out there is no room to read any, and none is drawn. Zoom in to see more of them; a condition typed with a "+" at the start, such as "+2 AC", stays amber. Hover the token, or tap it on a touch screen, and the card in the bottom-left (on a phone, across the foot of the map) names every condition in full, so you can tell a Paralyzed enemy from a merely Poisoned one before deciding what to do about it.

### Rolling Your Own Initiative

Once the GM has added your token to the tracker, you roll for yourself — you don't have to wait for the GM to do it for you. There are two ways, and they do the same thing:

- **In the tracker** — a dice icon 🎲 appears beside your own name. You'll only ever see it on your own row; you can't roll for other players or for the GM's monsters. Clicking your name there and choosing **Roll...** offers **Roll Initiative** too
- **On the map** — right-click your token, choose **Roll...**, and pick **Roll Initiative** at the top of the menu

Either way the result drops straight into the turn order and the roll appears in the **Dice** panel, so everyone can see what you got. With neither in view, a message gives you your number.

Roll once, before the GM clicks **Start Combat**: a second roll is refused, and once combat has started the dice icon and **Roll Initiative** are no longer offered to you. If your initiative needs changing, ask your GM. Your roll stays in the **Dice** panel after a reload. If your token's identity is obscured, the roll comes in under your token's name for you and as *Unknown creature* for everyone else; the history keeps it as *Unknown creature*, so that is how it reads after a reload.

**The option only appears once you're in the tracker.** If your token isn't in the turn order yet, there's nothing to roll for — ask your GM to add you. Rolling is how you take part in a fight you're already in; it isn't a way to add yourself to one.

Your GM can still roll for you (and re-roll, or type a value in by hand) — handy if you're away from the keyboard when combat kicks off.

**What you actually roll depends on your game system**, and it's worked out from your sheet:

| System | Initiative |
|---|---|
| **5E** | `d20 +` your Dexterity modifier, plus the **other bonus** box on your sheet; two d20s keeping the higher with **Advantage on initiative** ticked |
| **Fantasy d20** | `d20 +` whichever stat the **Uses:** dropdown names — Perception unless your GM asks for something else |
| **Horror d100** | Nothing is rolled. Characters act in DEX order, so the button reads **Set Initiative** and takes your DEX |
| **A game system your administrator installed** | What the game system says, shown beside **Roll Initiative**: a roll with numbers from your sheet in it, or a number from your sheet with no roll, where the button reads **Set Initiative** and nothing appears in the **Dice** panel. If it says neither, a plain d20 |

**5E players — the "other bonus" box.** Your Dexterity is added automatically, but plenty of things add to initiative beyond it: a feat that adds a flat +5, a Bard's Jack of All Trades or a Champion's Remarkable Athlete, subclasses that let you use a different ability. Put the total of those in **Initiative — other bonus** on the Combat tab and it's included every time; the box takes anything from -30 to +30. The Initiative number itself is worked out for you now, so there's nothing to keep in step by hand.

**5E players: advantage on initiative.** If something gives your character advantage on initiative, tick **Advantage on initiative** beside the other bonus box on the Combat tab. Initiative then rolls two d20s and keeps the higher, **Roll Initiative** shows it as `2d20kh1` plus your modifier, and the sheet says **With advantage** under Initiative.

Advantage and disadvantage cancel out, as the rules say, and one d20 is rolled. The sheet does this for you when it shows a level of exhaustion or the **Poisoned** condition, which both give disadvantage on the roll, and says **Advantage cancelled** under Initiative. A sheet saved before exhaustion had levels may show exhaustion as the **Exhausted** condition instead, and that cancels it too; on such a sheet the editor's Combat tab has an **Exhausted** box under **Conditions**, so untick it and choose a level under **Exhaustion** if one applies. Only what your sheet records counts: a condition the GM marks on your token doesn't. Frightened gives disadvantage only while you can see what frightens you, which the sheet can't tell, so ask your GM to set your initiative by hand then. Neither **Roll mode**, in the roll menu or in the sheet's header, changes initiative.

---

## The Vibe Tracker

The **Vibe Tracker**, in the **Session** tab, shows the time of day your GM has set for the scene: dawn, day, dusk and night unless your GM has named their own. When it changes, the whole map shifts colour to match over a few seconds, and the header shows the current one. If your GM edits or removes the current period, your view follows at once.

*Screenshot pending — Vibe tracker showing the current period.*

You don't control this — only the GM does. Just let it color your roleplaying.

---

## Managing Your Characters

### Your Character Library

The **Characters** page shows all your characters across every campaign and system. You can have up to 1,000 characters, copies included; past that, creating, copying or importing another says so, and deleting one you no longer need makes room.

*Screenshot pending — Characters page with multiple characters.*

**Things you can do from the Characters page:**

- **Click a character** — Open its sheet to read. **Edit** is on the sheet itself when you want to change something

The card's menu (**⋮**) holds the rest:

- **Edit Character** — Skip straight to the character editor
- **Copy/Duplicate** — Duplicate a character (handy for making variants or backups)
- **Assign to Campaign** — Add a character to a campaign. For a character already in one it reads **Reassign Campaign**, which moves it to another or unassigns it
- **Export as JSON** — Download your character as a JSON file (great for backups or sharing builds)
- **Delete Character** — Remove a character permanently (you'll be asked to confirm)

**Import**, at the top of the page, loads a previously exported character JSON.

### Editing Your Character

Clicking a character card opens its sheet to read; click **Edit** on the sheet to start changing it. **Edit Character** in the card's menu skips the reading step and goes straight to the Character Editor. Either way, make your changes and click **Save** — they take effect immediately.

If you leave the editor with changes you haven't saved, you'll be asked to confirm before they're discarded — whether you use **Cancel**, the back arrow or your browser's Back, or close the tab. Once you've saved, backing out is silent; there's nothing left to lose. If you typed something while the save was still going through, the editor stays open with it instead of closing, and you save again. Simply opening a sheet and reading it never counts as a change.

Renaming a character on its sheet renames it everywhere: the card in your library, the editor's title bar, and your GM's roster all follow.

**If your character changes while you're editing it**, say your GM takes hit points with the **−** on your roster card, your save is refused so it can't put the old numbers back. You don't lose what you typed. The editor stays open and a box headed **This character has changed** lists your changes, already put onto the new version, which keeps the hit points your GM set. Press **Save my changes** to save them, or **Keep editing** to carry on without saving. If you both changed the same thing, the box shows your value and the newer one, and you pick which to keep before saving. If your administrator updated your character's game system meanwhile and took away a field you typed into, the box lists what you typed under **No longer on the sheet**, in full, and doesn't save it; copy it if you want it. If they removed the game system, which turns its characters into Flexible sheets, a box headed **This sheet's game system has changed** says so and nothing is saved: copy what you want to keep, close the editor and open your character again. A sheet you only have open to read on the campaign page follows changes by itself. One opened from the Characters page, or the Character Editor, does not update while it is open.

> **Tip:** Update your character after each session — update HP, spell slots, inventory, and anything that changed. Your GM will thank you.

### The sheet of an installed game system

The administrator of your server can install game systems beyond the three CozyVTT comes with. A character of an installed game system has a sheet laid out by that game system:

| On the sheet | What it means |
|---|---|
| Sections and fields | In the order the game system lists them, each value under its field's name. A group of fields is laid out in columns on a wide screen and in one column on a phone. A table wider than the screen scrolls sideways inside its own box. On a phone, a sheet or an editor of six sections or more starts with a button for each section, which scrolls to it. |
| Numbers worked out for you | Some values, such as half of a score, are worked out from others by the game system and follow them. A table can have a column of them, such as a skill's total worked out from its rank, with a value in each row, which the row's dice button can add. One shows a dash while a value it needs is empty. |
| A dice button | Beside a field or a table row, it rolls at the table. A table's row can have several, such as an attack and its damage, each showing the name of its roll, in the order the game system gives them; each is read out with the row's name, such as "Roll Attack: Adze", and **Tab** reaches them row by row. A roll that needs a number the row doesn't have leaves out only its own button. Each rolls as the rest of a sheet does (see [Rolling from your sheet](#rolling-from-your-sheet)). The **Dice** panel names the roll as the game system does, a row's roll by the roll's name and the row, such as "Attack: Adze", and where the roll has a number it is held against, puts it after the name, such as "Climb - target: 45": you compare the total with it, as on a Horror d100 sheet, and CozyVTT doesn't mark the roll a success or a failure. A long name is cut short, keeping the target, so the whole is at most 300 characters. A number with a fraction goes into a roll rounded down, as it does for initiative. A roll can take its number of dice, or the size of its die, from your sheet: a number of dice of 0 or less rolls no dice, unless the game system gives that roll another to make when your sheet leaves it none, such as two dice keeping the lower, which the button then rolls under the same name. A roll has no button when it needs a number your sheet doesn't have yet, when a number it adds is above 9,999 or below -9,999, when it would roll more than 100 dice or a die of fewer than 1 or more than 1,000 sides, or when the roll written out would be longer than 200 characters or could come to a total too large for the dice roller. These rolls have no Advantage and Disadvantage menu: where the game system allows advantage, set **Roll mode** in the sheet's header, which rolls a roll that starts with one d20 twice and any other roll as written, a roll that takes its dice from your sheet among them. |
| A number that goes back after a roll | Some games add dice for one roll only, such as a die for a friend's help. The game system can give you a number for them, such as **Extra dice**, which you set before you roll, with no need to open the editor: on a sheet you can roll from it has a **−** button, its number in a box you can type in, and a **+** button, and the **Roll...** menu shows the same above its rolls. A sheet that doesn't roll, such as one opened from the **Characters** page or while you're a spectator, shows the plain number. The number changes at once and is saved to your character, and the dice the next roll uses follow it. If that save fails, a message says "Extra dice could not be changed. Please try again." and the number goes back. Once the table has made a roll that used it, from a dice button, a row's button or the **Roll...** menu, your character is saved with that number back at its starting value, usually 0, so it isn't added to your next roll by mistake. The sheet shows the new number straight away, and a screen reader hears "Extra dice set back to 0". Your GM rolling for your character sets it back too. A roll that isn't made, such as one the table refused, leaves the number as it is, and so does initiative, a roll you type into the **Dice** panel and a saved roll. An empty box counts as its starting value: the sheet shows that number, in the empty box as a hint where you can change it, a roll uses it, and nothing is saved after the roll. If the save fails, a message says so and the number stays: change it by hand before your next roll. If you have the character open in the editor in another tab at the time, saving there asks first, as after any change made at the table, and keeps the number back at its starting value unless you changed its box. |
| A bar with two numbers | A value that is spent and regained, such as stamina: what is left, then the most it can be. One nothing has been written in yet, as on a new character, is full. Where the game system says it is the character's hit points, it is also the bar on your roster card and your token, and the roster's buttons change it. |
| **GM only** | A section or field the game system keeps for the GM of the character's campaign. It is sent to them alone, so nobody else sees it. |
| **Values no longer on the sheet** | Shown to you and your GM when your administrator has updated the game system and its new version has no place for something your sheet held: a field taken away, a number outside what the field now takes, a choice no longer offered, a table's row or column taken away. A line at the top of the sheet, in the editor too, says so, and its link takes you to this box. Each value is kept here as it was, under its field's name, with the version it came from; a table's rows and a list's entries are a line each. Nothing on the sheet uses them and nobody can change them. Type one back in where it belongs if you want it, or wait: if a later version gives the field back, the value goes back into it by itself, as long as the field is still empty. To be rid of one, press **Discard** beside its name; you and your GM can, and it asks first, since a discarded value cannot be brought back. A value from a part kept for the GM is shown to the GM alone, and only the GM can discard it; a field only the GM could read until an update opened it starts empty for you, since what the GM wrote there stays theirs. On a character template, whoever may edit the template can discard. A character file you export keeps them, but a character imported from it starts without them: only values the importing server's version has no place for start there. |
| The line at the foot | The game system's name, its version and its licence, with any credit the licence asks to be shown. |

**Rolling from your token.** Right-click your token, or your character in the **Campaign Roster**, and choose **Roll...** (on a touch screen, press and hold it). The menu lists the rolls of your sheet's dice buttons under the titles of the sheet's sections, each with the dice it rolls and its target, such as "Climb (1d100, target: 45)", and the **Dice** panel names the roll as the button does. A roll that needs a number your sheet doesn't have yet is left out, as its button is. Where the game system allows advantage, the menu's **Roll mode** works as the sheet's does. A number that goes back after a roll, such as **Extra dice**, has its **−** and **+** buttons and its box above the rolls, under its name, when one of the rolls listed uses it: the dice shown beside each roll follow it, such as "Knead (5d6kh1)" after one **+** on a rating of 4, and it is saved to your character as it changes. Leave the number alone and the menu rolls as before. While the menu is open, it also shows a change made on your sheet, in another window or by your GM, once that change is saved. The rolls appear once the game system has loaded, which takes a moment the first time you open the campaign; until then the menu says "Loading game system…". If it cannot be loaded, the menu says so, with **Try again** where trying again may help; the custom roll at its foot still works.

When you edit a character of an installed game system, each field is a box of its kind, in the same order and columns:

| In the editor | What it does |
|---|---|
| A number box | Takes only the numbers the game system allows, and only whole numbers in some boxes. A number outside them is not kept: the box says which numbers it takes, and moves to the nearest one when you leave it. Empty the box to leave the value blank. |
| A list of choices | Offers the game system's choices. **Not chosen** leaves it blank. A choice the game system no longer offers shows as **(no longer offered)**, and the sheet can't be saved until you pick another or **Not chosen**. |
| Numbers worked out for you | Shown as they come to, with no box: they follow what you type, before you save. A table's worked-out column does the same in each row, and **Tab** passes over it. |
| A value that is spent and regained | You type what is left, and its temporary points where it has them. Until you type one, the box shows the most it can be. Where the game system sets the most it can be, that is shown beside it; otherwise you type it too. |
| A table | Where the game system names the rows, you fill in the boxes of each row. In any other table, **Add Row** adds a row, the arrows move a row up or down, and the bin removes it. On a phone each such row is a card, every column's name over its box with the arrows and the bin under them; from 640 pixels wide it is a row of the table. |
| A list | **Add Item** adds an entry and the bin removes one. Drag an entry by its grip to move it, or use its **Move up** and **Move down** buttons. Some lists have a tick on each entry. |
| **GM only** | Only the GM of the character's campaign sees and edits these. A save by anyone else leaves them as they were. |
| **Values no longer on the sheet** | Shown under the fields, as on the sheet, so you can copy a value back into a box. Saving never changes them. **Discard** works here as on the sheet, and what you have typed stays. |

The character's name can't be left empty: **Save** asks for one first. Otherwise **Save** and **Cancel** work as on any sheet (see [Editing Your Character](#editing-your-character)).

**If your administrator removes the game system**, your character becomes a Flexible sheet that holds every value it held, and the parts kept for the GM go to the notes of your campaign's GM (they are deleted for a character in no campaign). See [A game system your administrator installed](USER_GUIDE.md#a-game-system-your-administrator-installed) in the User Guide.

### Levelling up (5E)

Change **Level** at the top of the editor and **Proficiency Bonus** moves with it: +2 at levels 1 to 4, +3 at 5 to 8, +4 at 9 to 12, +5 at 13 to 16 and +6 at 17 to 20. Every save, skill and spell number worked out from it follows. If your table uses a different bonus, type it in the box and it stays as you set it; the sheet shows what your level gives under the box, with a button to switch back to it.

### Bonuses the sheet can't work out (5E)

Every skill and saving throw is worked out for you from your ability scores, your proficiency bonus and the Prof and Exp boxes, so it keeps up as your character grows. Some things add to them that the sheet can't know about: a Bard's **Jack of All Trades**, a Paladin's **Aura of Protection**, a **Ring of Protection**, a feat. In **Edit**, under **Stats & Skills**, each skill and saving throw has a small box beside its total. Type the extra there, `1` for +1 or `-1` for a penalty, and the total, the sheet and the dice all include it.

A character from an earlier version may have totals that already include something like this. The first time you open such a character in the editor, the difference is put in the box for you, so every total stays exactly as it was. If one of those boxes holds a number you don't recognise, the total was out of step with your ability scores; change the box to `0` to use the worked-out total.

### Skills the sheet doesn't have (5E)

Thieves' tools, a musical instrument, a vehicle, or whatever your table invented — none of these are among the eighteen printed skills, but they roll the same way. Under **Stats & Skills** there's a **Your Own Skills** section: **+ Add Skill**, type the name, choose the ability it uses, and tick **Prof** (or **Exp** for expertise).

The bonus is worked out for you from that ability and your proficiency bonus, so it keeps up as your character grows — there's nothing to re-enter when you level. The **Other** box is for anything the maths can't know about, like a +1 set of tools.

Your own skills show up with the rest on your sheet and in the right-click roll menu, so rolling them is one click.

### Spending a hit die on a short rest (5E)

At the end of a short rest you can spend hit dice to get hit points back. Your pool is on the **Combat** tab — `3/5 d10` means you have five d10 hit dice and three of them are unspent.

**Click the pool to spend one.** It rolls a single die plus your Constitution modifier and puts the result in the roll history like any other roll, and the count goes down by one. You can also reach it by right-clicking your token and choosing **Roll...**, where it sits under **Hit Dice**. If the roll doesn't go through (the connection dropped, or too many rolls at once), a message says why and the die is not spent.

It rolls **one** die, not the whole pool — spending is one die at a time, and the rules let you decide whether to spend another after seeing each result. So click again if you want a second.

**Setting your pool up.** In **Edit**, each row is labelled: **Class**, **Die**, **Left** and **Max**. Put a single die under Die — `d10` for a fighter, `d6` for a wizard — and how many you have at your level under Max. Left is how many are unspent, and it reads `Left / Max` the same way the sheet shows `3/5`. You don't repeat the count in the Die box; that's what Max is for.

**A hit die that isn't a plain die.** If your game uses something else — a homebrew class whose hit die is `2d6`, or one with a flat bonus like `1d10+1` — type that in the die box and it rolls exactly as written, with your Constitution added on top. Anything the dice roller understands works here.

**Add the hit points yourself.** CozyVTT rolls the die and keeps count of what you have left, but it doesn't change your HP for you — use the **+** button on your roster card for the amount you rolled. (If your Constitution modifier is negative and the total comes out below zero, you regain nothing rather than losing hit points.)

Once the pool is empty the number stops being clickable. Your GM can also spend one on your behalf if you're not at the table, and it comes off your sheet the same way.

**Getting them back.** A short rest is when you *spend* hit dice — it doesn't give any back. A **long rest** does: you regain all your lost hit points, plus spent hit dice up to **half your total, rounded down, and always at least one**. So a level 5 fighter with `5d10` gets two back, not five, and a level 1 character gets their single die back.

CozyVTT doesn't apply that for you yet. After a long rest, click **Edit** on your sheet and set the remaining number for each pool yourself — **Max** is there so you can see what you're counting back up towards.

### Weapons that do more than one thing

**Properties** — Finesse, Light, Thrown and the rest — are buttons on each weapon in the Combat tab. Tap the ones that apply and they appear as labels on your sheet.

The eleven buttons are the ones the rules name, not a limit. If your game has a property of its own, type it into **Add your own property** and it gets a label like any other. Your own properties show in amber while editing so you can tell them apart, and clicking one removes it.

**More than one damage roll.** A spear is 1d6 in one hand and 1d8 in two, and a spell may hit harder at higher levels. Use **Other Damage Rolls** to add each one with a note saying when it applies — "Two-handed", "At 5th level". Each gets its own line on your sheet that you can click to roll when it holds just the dice, such as `1d8+3`, so you're not doing arithmetic mid-fight.

If you already wrote a second damage die into a weapon's notes, it stays exactly as you typed it — nothing rewrites your sheet. Move it into its own row whenever you like, with just the dice in it, such as `1d8+3`, and it becomes rollable.

### Exporting and Importing

**Export:** Choose **Export as JSON** in a character card's menu, or **Export** in the Character Editor's header, to download a `.json` file. This is a complete backup of your character data.

**Import:** Click **Import** on the Characters page and upload a previously exported JSON file. The character appears in your library.

A file exported under another version of an installed game system imports too. Anything this server's version has no place for, such as a field the newer version took away or a number now outside what its field takes, is kept under **Values no longer on the sheet** at the foot of the sheet, labelled with the field's name, or its id where this version has no such field, and the file's version, and the import window says how many values went there. Copy one back into its box if it belongs somewhere new, or discard it. See [Character files of an installed game system](USER_GUIDE.md#your-character-library) for the rest.

A file exported by an older version of CozyVTT imports into a newer one, and a Horror d100 character from before version 1.7.0 is converted to the rebuilt sheet as it comes in, with its **Original values** kept. It does not work the other way: a file exported by 1.7.0 or later names its game system in a way 1.6.0 and older do not know, and they refuse it.

> **Tip:** Export your character after every few sessions as a backup. It takes five seconds and could save you hours of re-entry if something goes wrong.

---

## Your Profile

Click your avatar (the round picture at the top right of the dashboard) to reach your **Profile & Settings** page.

*Screenshot pending — Profile page.*

### Setting Up Your Profile

**Display Name:** Click **Edit** beside **Profile Information** to change it, then **Save Changes**. This is what everyone else sees, and it can be 1 to 50 characters.

**Avatar:** Click your avatar (or the placeholder), or reach it with **Tab** and press **Enter**, to upload a profile picture, a JPEG, PNG or WebP image. Use the built-in crop tool to frame it:
- Drag the image with the mouse, a finger or a pen to reposition it, or use the arrow keys (with **Shift** to move it further)
- Use the zoom slider to zoom in/out
- Click **Apply & Upload** when you're happy, or **Cancel** (or press **Esc**) to keep your avatar as it was

A new avatar replaces the old one, and the old picture is deleted. **Remove Avatar**, under your avatar, takes it away and deletes the picture, and you are shown with the placeholder again.

*GIF pending — Avatar upload and crop.*

**Bio:** Add an optional bio of up to 500 characters, with the same **Edit** button. Great for introducing your character roster or your player persona.

### Security Settings

**Change Password:** In the Security section, enter your current password and your new password (twice), then click **Change Password**. An account with no password, which only your identity provider signs in, has no **Change Password** form (see [Your Sign-in Provider](USER_GUIDE.md#your-sign-in-provider)).

**Multi-Factor Authentication (MFA):** For extra security, press **Enable** beside **Two-Factor Authentication**. You'll need an authenticator app (Google Authenticator, Authy, 1Password, etc.). Enter your current password to begin, scan the QR code shown during setup, verify the code to confirm, and save the 10 backup codes somewhere safe. Turning MFA on signs out your other devices. The Profile page then shows how many backup codes you have left, and **Backup Codes** makes new ones.

*Screenshot pending — MFA setup with QR code.*

### Themes & Fonts

The **Appearance** section of your profile lets you pick the color theme and font *you* see across the app. 16 built-in themes (warm, cool, dark, neutral, vibrant) plus 8 open-source font families. There's also a **Custom** option for picking your own primary/accent/background/text colors. Your choice saves to your account and persists across logout/login — when you sign back in, your theme is restored.

---

## Quick Reference

### Dice Notation Cheat Sheet

| Roll | Notation |
|------|---------|
| Single d20 | `d20` or `1d20` |
| Two d6 | `2d6` |
| d20 with +5 bonus | `1d20+5` |
| 4d6 drop lowest (ability scores) | `4d6kh3` |
| Percentile | `d100` |
| Count the dice showing 5 or more | `6d6>=5` |
| Advantage (5E) | `2d20kh1` (the **Adv** button) |
| Disadvantage (5E) | `2d20kl1` (the **Dis** button) |

### Session Status Indicators

| Status | What it means |
|--------|--------------|
| Preparation | No session has been run yet — you can move your token |
| 🟢 Live | Session is active — you can move your token |
| 🟡 Paused | GM paused — moving and turning tokens disabled, and your rolls from the Dice tab stay in your own browser: the GM and other players don't see them. Rolls from your sheet or a **Roll...** menu still reach the table |
| ⚫ Inactive | The last session has ended — token movement disabled |

The campaign card on the dashboard calls a **Live** campaign **Active**.

### Keyboard Shortcuts

On the map, once you've clicked it. Press `?` on the map, or click **Keyboard shortcuts** (the keyboard icon in the header, beside **Campaign documents**), to see this list on screen. It shows the keys that do something for you; the GM's also has the wall, undo and Mapmaker keys.

| Action | Shortcut |
|--------|---------|
| Select the previous or next token you can act on | `,` `.` (or `<` `>`) |
| Move the selected token one square or hex, or as far on a map with no grid | `Arrow keys` |
| Move the selected token five squares or hexes, or as far on a map with no grid | `Shift + arrow keys` |
| Turn the selected token 45 degrees anticlockwise or clockwise | `[` `]` |
| Open the selected token's menu | `Enter` |
| Open the menu of the door nearest the selected token, then the next nearest | `D` |
| Let go of one thing: the menu, the armed **Ping**, a held token, the tool, then the selection | `Esc` |
| Ping the map | `Tab` (cursor over the map) |
| Ping the map, on a touch screen, where there is no token or door and no tool is up | `Double tap` |
| Place a spell area off the grid | `Alt + click` (AoE tool) |
| Show these shortcuts | `?` |

**Shift+Tab** moves the keyboard from the map back to the page's controls.

In the chat box:

| Action | Shortcut |
|--------|---------|
| Send chat message | Enter |
| New line in chat without sending | Shift + Enter |

### Common Questions

**My token isn't on the map.** Ask your GM to place it. They drag your character onto the map from the Campaign Roster.

**I can't move my token.** Check that the session isn't Paused or Inactive, and that the token is yours to move (your GM sets that in **Edit Token**).

**CozyVTT won't open on my tablet or old computer.** It needs Chrome or Edge 111, Firefox 128 or Safari 16.4 (iPadOS 16.4 on an iPad), or newer: Chrome, Edge and Safari from 2023, Firefox from 2024. An older browser may not load the app, or may draw parts of it wrongly, so update the browser or use another device.

**I lost connection.** CozyVTT reconnects by itself; **Retry** beside the connection indicator in the header tries at once. Your session state is saved on the server.

**Someone edited my character.** Only you and your campaign's GM can edit your characters. If you have concerns, speak with your platform administrator.

**I want to stop playing in a campaign.** Click **Leave Campaign** in the **Campaign Info** panel: see [Leaving a campaign](#leaving-a-campaign).

**I need to switch characters.** From the Characters page, unassign your current character from the campaign and assign the new one. Let your GM know so they can update the token.

**I forgot my password.** Use the **Forgot password?** link on the sign-in page if your instance sends email. Otherwise contact your platform administrator — they can reset it and give you a temporary login.

---

*For a complete feature walkthrough including asset management, see the [User Guide](USER_GUIDE.md).*

*Running your own campaign? Check out the [GM Guide](GM_GUIDE.md).*
