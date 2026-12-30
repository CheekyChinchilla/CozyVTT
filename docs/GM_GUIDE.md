<!-- This file holds material under the ORC License, beside CozyVTT's own text under the AGPL-3.0. -->
<!-- See GAME_CONTENT_NOTICES.md for the notice and credits. -->

# CozyVTT GM Guide

So you're running the show as the game master, the GM for short. Welcome to the GM side of CozyVTT — where you get all the tools to build worlds, set the atmosphere, and guide your players through whatever story you have waiting for them.

This guide focuses on GM-specific features. For general platform features (character sheets, dice, chat, etc.), refer to the [User Guide](USER_GUIDE.md).

---

## Table of Contents

1. [Creating and Managing Campaigns](#creating-and-managing-campaigns)
2. [Preparing Your Maps](#preparing-your-maps)
3. [Setting Up Tokens](#setting-up-tokens)
4. [The Creature Library](#the-creature-library)
5. [Token Templates](#token-templates)
6. [Campaign Export & Import](#campaign-export--import)
7. [Managing Your Players](#managing-your-players)
8. [Running a Session](#running-a-session)
9. [Combat and Initiative](#combat-and-initiative)
10. [Fog of War](#fog-of-war)
11. [Walls & Dynamic Lighting](#walls--dynamic-lighting)
12. [The Spirit Layer](#the-spirit-layer)
13. [Atmosphere Controls](#atmosphere-controls)
14. [Session State and Continuity](#session-state-and-continuity)
15. [Tips and Best Practices](#tips-and-best-practices)

---

## Creating and Managing Campaigns

### Creating a Campaign

From the **Dashboard**, click **Create Campaign**. Fill in:

- **Campaign Name** — The title your players will see
- **Description** — A brief blurb about the campaign (optional but recommended)
- **Game System** — The ruleset you're playing under

Click **Create Campaign** and you're taken directly to the campaign page.

**A game system your administrator installed.** If the administrator of your server has installed game systems beyond the three CozyVTT comes with, each one they have enabled is listed in **Game System** by its name, after the three. Choosing one shows its badge in its colour, its description, and the line "A campaign on a game system an administrator installed keeps it: it cannot be changed to another game system later." The campaign's characters are made on that game system's sheet, from the starting sheets it offers. To play under another game system, make a new campaign.

A game system the administrator has disabled is not offered for a new campaign. A campaign already on it carries on as before: its players can still open their sheets and make new characters in it. If the game system is disabled while you have **Create Campaign** open, creating the campaign shows the server's message, "CozyVTT does not support that game system.", the list is fetched again, and **Game System** goes back to Flexible (No System) so you can choose again.

*Screenshot pending — Campaign creation modal.*

### A game system your administrator removed

An administrator can remove an installed game system that campaigns are on. Nothing on it is deleted, and you go on playing:

- **The campaign** becomes a campaign with no game system, as Flexible (No System) is.
- **Each character** becomes a Flexible sheet holding everything its sheet held: numbers and hit points as stats, text as text, its lists and its tables. Worked-out values and roll buttons go, since they came from the game system. See [When a package is removed](GAME_SYSTEM_PACKAGES.md#when-a-package-is-removed) for what each part becomes.
- **What a sheet kept for the GM alone** is not put on the Flexible sheet, which its player reads. It becomes one of your own notes in the campaign (the **Notes** tab, see [Your Own Notes](USER_GUIDE.md#your-own-notes)), which only you read, titled with the character's name and the game system's, such as "Maren Tolk (Brine & Bellows)". A very long one is split into several, "…, part 2" and so on. These notes count towards the 200 you may keep in a campaign: past 200, delete some before you start another.
- **A sheet holding more than a Flexible sheet can** keeps what fits, all of it as text, and ends with a section called **The rest of this sheet**. The rest goes to another note of yours, titled like the first with ", rest of the sheet" after it, such as "Maren Tolk (Brine & Bellows), rest of the sheet" (and ", part 2" and on). These are values the player could read on the sheet, so you may copy them back or pass them on. A player's character in no campaign, and a character template, keeps the rest on further sheets named after it instead, "Maren Tolk (rest of the sheet, part 2)" and on, which its owner finds with their other characters or templates. Before any of this, a sheet whose choices have long labels is tried with each choice written by its short id and the labels once in a section called **Choices**; most sheets then fit whole.
- **If the server could not read the game system** when it was removed, a character in your campaign keeps only a section saying so, and every value of its sheet goes to one of your notes, titled as above, each value under the name the sheet stored it by. Which were yours alone could not be told, so read them before you pass any on.
- **Creatures, token templates and tokens** of that game system keep their numbers as lines at the end of their **Notes**, and past the notes' 5,000 characters in further traits named **Values (part 2)** and on, and are edited and rolled as creatures of a campaign with no game system.

If you are at the table when it happens, the table follows: the campaign is shown with no game system, and the roster and the map are read again, with the creatures' new notes.

### A game system your administrator updated

An administrator can install a new version of a game system they installed while your campaign is on it. Nothing is deleted, and an open table reads the campaign again:

- **A value on a character that the new version has no place for**, such as one of a field taken away or a number outside what its box now takes, moves to **Values no longer on the sheet** at the foot of the sheet, and its box starts empty. See [Values no longer on the sheet](#values-no-longer-on-the-sheet).
- **A part only you read that the new version opens to everyone** starts empty for everyone, and what each character held there moves to **Values no longer on the sheet** as **GM only**, for you alone to copy back or discard.
- **A value on a creature, token template or token that the new version has no place for** is written at the end of its **Notes**, under a line naming both versions, and past the notes' 5,000 characters into traits named **Values (part 2)** and on. See [Creatures of a game system your administrator installed](#creatures-of-a-game-system-your-administrator-installed).
- **If your administrator goes back with Restore version**, a character's moved values return to their boxes while the boxes are empty; a creature's stay in its notes, for you to copy back.

### Campaign Settings

Once inside the campaign, click the **Campaign Settings** button (gear icon in the header) to open the Campaign Settings panel. It has four tabs:

- **General** — the **Campaign Name** and **Description**, saved with **Save Changes**; **Players may draw**, on in every campaign until you turn it off and saved as soon as you switch it (see [Drawing on the map](#drawing-on-the-map)); and **Export Campaign** (see [Exporting a Campaign](#exporting-a-campaign))
- **Chat** — **Enable message cooldown**, off by default, makes everyone in the chat, you included, wait between messages, for the **Cooldown duration** you set (1 to 300 seconds). While someone waits, a line under their chat box counts down, such as "Wait 5s before sending another message"
- **Members** — everyone in the campaign, the players you have invited who have not answered yet (under **Invited**, each with the date it runs out and an **×** to withdraw it), with **Invite Player**, the role picker that makes a member a **Player** or a **Spectator** (see [Changing a member's role](#changing-a-members-role)), the crown that hands the GM seat on (see [Handing the game to someone else](#handing-the-game-to-someone-else)) and the remove button (see [Removing a Player](#removing-a-player))
- **Danger Zone** — **Delete Campaign**, shown only to the campaign's owner (whether or not they are still its GM) and to administrators, once the campaign's name is typed to confirm. It deletes the maps, tokens, chat history and session records; characters stay with their owners, and each uploaded file moves to the personal library of whoever uploaded it. The last confirmation lists the files only this campaign uses, those its maps, tokens, creatures and settings use and nothing else (no character, template, document or other campaign), that you could delete in the Asset Library, with a box to delete them with it (**Also delete the 3 files only this campaign uses**, for three). Left unticked, they move as the others do

*Screenshot pending — Campaign settings panel.*

Campaign Settings and the other side panels, the Map Library, Token Manager, Spirit Layer, Atmosphere, the Creature Library, Token Templates and the token editor, close the same way: press **Escape**, click **Close** (the **×** at the top of the panel, at least 44 pixels square on a phone or a tablet) or click outside the panel. While one is open, Tab moves only among its controls. A window a panel opens, such as **Invite Player**, closes alone on Escape and leaves the panel open.

### Inviting Players

To invite a player to your campaign:

1. Click **Invite Player** in the left sidebar, or on the **Members** tab of **Campaign Settings**
2. Type at least 2 letters of their display name in **Search by display name**, then pick them from the people who match. The search finds anyone on your instance whose name contains what you typed, and who isn't already a member, already invited, or waiting for an administrator to approve their account. If their whole name is one letter, type that letter: a single letter finds only people whose name is exactly that letter. It shows at most 20 people; if there are more, it says so, and typing more of the name narrows them down. They must have an account first
3. Optionally tick **Also email them an invitation**
4. The player sees the invitation under **Pending Invitations** on their dashboard. It runs out after 14 days if they have not answered; after that, or once you withdraw it from **Campaign Settings → Members → Invited**, you can invite them again

*Screenshot pending — Invite player flow.*

**About that checkbox.** It's off by default, and the invitation reaches them either way — the dashboard is what they actually accept from. Tick it only when a nudge in their inbox is genuinely useful; if they're sitting across the table from you, it isn't. If your instance has no mail server set up the option is greyed out and says so, rather than pretending to send something.

The email's subject line names your instance and nothing else ("You have a new campaign invitation on CozyVTT"); the campaign's name, its description and your display name are in the body. Each GM can have the instance send 20 invitation emails an hour. Past that, **Send Invitation** with the box ticked says so and how many minutes to wait; untick the box and the invitation goes through at once, without the email.

The search deliberately shows display names and profile pictures and not email addresses, and lists nobody until you type, so running a campaign doesn't become a way to collect everyone's address or a list of everyone on the instance. Two people can have the same display name; their profile pictures are how to tell them apart, and if neither has one, ask your player which they are.

When a player accepts, they'll choose which of their characters to bring. Once they've joined, their character appears in the **Campaign Roster** on the left sidebar.

> **Note:** If registration is closed on your instance, the platform administrator will need to create accounts for your players before you can invite them.

**Spectators.** A member can also be a spectator: someone watching the game without a character in it. A spectator sees the map as a player with no token does, without the line telling a player they have no token to see through, can read and write in the chat and ping the map, and keeps private notes and dice macros of their own, but cannot roll dice or initiative, move or edit tokens, or edit a character sheet at the table, not even through a token that still names them from when they were a player: such a token is treated as nobody's, so they see it as any other player would and it gives them no sight on a lit map. A character they brought while a player stays in the roster, but they cannot edit it while they are a spectator; you can. They can still add one of their own characters to the roster, take one out, or delete it. Edit Token and the Token Manager offer only players as a token's controller. A token still naming someone who has since become a spectator, or left the campaign, says so in both (*not a player* in the Token Manager's list, *no longer a player* in **Controlled By**), and they cannot move it; choose a player or **Nobody (GM controls)**. Everyone you invite joins as a player; to make someone a spectator, or a spectator a player, see [Changing a member's role](#changing-a-members-role).

### The Campaign Roster

The left sidebar's **Campaign Roster** shows all players currently in your campaign along with their assigned characters. It is a quick reference during sessions for names, character names and party composition — and it is also how you get a player's character onto the map.

**Moving a token to another map.** Switching maps offers to bring tokens along, a token's right-click menu offers **Move to Map…**, and in the Token Manager the map icon (**Move to another map**) opens **Move to which map?**. A token that moves keeps everything about it: its type, who controls it, its darkvision, hit points, conditions, notes and stat block.

**Placing a character.** Drag any character from the roster onto the canvas, or right-click it and choose **Add to Map**, which puts it near the middle of what you are looking at, on the nearest free square (see [Placing Tokens on the Map](#placing-tokens-on-the-map)). On a touch screen, drag it by the grip at the start of its row, or press and hold the row for the menu. Either works whether or not the character has a token picture: one without a picture is drawn as a coloured circle with its initial, the same as a creature with no art. The token is created as a **player** token, controlled by whoever owns the character while they are a player, so they can move it themselves; a character of your own, or one a spectator owns, is placed with no controller, so you move it. Only the controller can, and the map is drawn from the controller's point of view; change it any time in **Edit Token → Controlled By**.

**Hit points and the character menu.** A character with hit points on its sheet shows a bar on its roster card. You get **−5**, **−** (one down), **+** (one up) and **+5** buttons on every character; a player has them on their own character only. The minus buttons are damage: in 5E and Fantasy d20 they take temporary hit points first, as the rules do, and only what is left comes off the character's hit points, which stop at 0. A Horror d100 character's hit points go below 0 when the damage is more than is left, since its rules keep track of the number. A character of a game system your administrator installed has the hit points its game system names, whatever it calls them: the minus buttons take its temporary points first where it has them, and stop at 0 unless the game system lets its hit points go below 0. The plus buttons heal, up to the maximum, and never add temporary hit points. Under the buttons, a small box takes a whole number of hit points, such as 23, and **Damage** and **Heal** apply it the same way the buttons do: **Damage** takes it off as the minus buttons would, **Heal** adds it as the plus buttons would. The box empties once the change is sent, and the server refuses a number past 100,000. Click a character to read its sheet, or right-click it (on a touch screen, press and hold it) for **View Character Sheet**, **Roll...**, **Temporary HP...** (see [Granting Temporary Hit Points](#granting-temporary-hit-points)), **Edit Character Sheet**, **Add to Map** and **Remove from Campaign**. From the keyboard, press **Tab** until the character has the focus, then **Enter** for the sheet, or the menu key or **Shift+F10** for the menu. Remove from Campaign takes the character out of the campaign and leaves it with its owner; you can do it to any player's character, and the player can bring it back with **Assign to Campaign** on their Characters page.

**Stacking tokens is a GM privilege.** Players are stopped from finishing a move on a square someone else is standing in, since the rules say you cannot end your move in another creature's space. You are exempt: place a rider on a mount, pile up a swarm or arrange scenery however you need to. A creature at zero hit points does not block anyone; it is drawn faded and can be stood on. Players only know a creature is down if they can see its hit points, so for them this applies to characters, their own tokens and creatures whose **Show HP bar** is on; a creature whose bar you keep off still looks standing to them, and still blocks its square, until you remove it. And if you do stack a token on top of a player's, they can still click the square and get their own token back.

**A Full Art picture hides what stands under it from your players.** When the middle of a token is under the picture and the picture is at least as large, players see nothing of that token: no ring, hit point bar, badge or edge, and pointing at the spot names only the picture. You still see it, and so does the player who controls it. What the player's own screen shows decides: a picture drawn faded there, at zero hit points, hides nothing. A creature whose **Show HP bar** is off looks standing to them, as above, so its picture is whole on their screen and still hides what is under it, though yours shows it faded. To uncover the spot, turn the bar on or remove the token; **Preview Player View** shows what they see. This keeps the map tidy and does not keep a secret: the token is still sent to the page of every player who may see it. To keep a creature secret, use [**Hide from Players**](#managing-token-visibility).

On a [map with no grid](#maps-with-no-grid) the same rule goes by the tokens themselves: a player's move is refused where their token would overlap another creature's. An overlap of up to a tenth of a square is let through, so tokens can stand shoulder to shoulder. You are exempt there too, and a creature at zero hit points blocks nobody.

On a [hex map](#hex-maps) a player's move is refused where their token would cover a hex that another creature covers. A long token covers more hexes than its picture shows (see **Larger creatures** in [Hex maps](#hex-maps)), and the note then says that its ground reaches there. The same exceptions hold.

**Who's actually here.** A small dot on each person's icon shows whether they're connected right now — green for in session, grey for not. It updates as people arrive and leave, so you can tell at a glance whether the quiet player is thinking or has dropped off. Someone with the campaign open in two tabs stays green until they close the last one.

Someone coming or going puts nothing in the chat. If your campaign's chat still holds messages that someone has joined or left, the **eraser button** at the top of the chat panel clears them for everyone. It removes only those, and leaves the rest of the conversation alone.

### Handing the game to someone else

Sometimes the person running the game needs to change: you are handing a
campaign to a co-GM, you are stepping back but the group plays on, or you want
someone else to narrate while you play a character for a session.

Open **Campaign Settings → Members** and click the **crown** next to whoever
should take over. You will be asked to confirm, because it takes effect at once.

What happens:

- **They become the GM** and get the GM's controls — maps, tokens, fog, the lot.
- **You become a player** in the same campaign. You keep your characters and
  stay at the table; you simply stop having the GM's controls.
- **It happens live.** Nobody has to reload. If you are both in the session when
  you do it, the controls move between you there and then.
- **The GM's own characters show their GM-only parts.** A sheet's GM-only
  parts (a Horror d100 sheet's **GM's Notes**, or a part a game system your
  administrator installed keeps for the GM) are sent to the campaign's GM. If
  the new GM has a character in the campaign, they can now read those parts of
  their own sheet. This is expected: they are the GM now.
- **Owning the campaign does not move.** If you created it, you still own it —
  which means you can still delete it, and you can be made GM again later.

**A campaign has exactly one GM**, so handing it over is a swap rather than an
addition. If you want two people running a game at once, that is not something
CozyVTT does yet.

> **Getting it back.** The new GM can hand it back the same way. And if the
> campaign is yours — you created it — you keep a way in regardless: an **Owner
> Settings** button appears in the top bar (on a phone, in **More**, under **Owner**), holding the two things that stay
> yours, deleting the campaign and taking the GM seat back. It sits in the same
> place the GM's own settings button occupies. So handing the
> game over can never lock you out of your own campaign. If you are *not* the owner,
> ask the new GM, or your instance's administrator can move it for you.

**Leaving a campaign you run.** The GM cannot leave a campaign, so hand the seat
to another member first; **Leave Campaign** then appears for you in the
**Campaign Info** panel, as it does for every player. Whoever owns the campaign
cannot leave it at all, since only the GM could let them back in: if it is
yours and you no longer want it, delete it from the **Danger Zone** tab of
**Campaign Settings** (**Owner Settings** once someone else is the GM).

---

## Preparing Your Maps

Good maps make great sessions. Here's how to get them into CozyVTT.

### Uploading Map Assets

Before you can use a map in your campaign, it needs to live in the **Asset Library**.

1. Open the **Asset Library** from your dashboard
2. Click **Upload Asset**
3. Choose your image file (JPEG, PNG, and WebP work great), at most 16,384 pixels on each side. An animated WebP map has limits on its frames as well (see [Asset Types](USER_GUIDE.md#asset-types) in the User Guide)
4. Set the type to **Map**
5. Set the scope to **Campaign** (shared with the campaign: its players and spectators see a map picture in the asset library only while the table is on a map using it) or **Personal** (private to you until the players are shown something that uses it)
6. Give it a descriptive name — you'll thank yourself later when you have twenty maps
7. Add tags if you like (e.g., "dungeon", "outdoor", "tavern"). The tag `cozyvtt-drawn-map` is kept for maps drawn in CozyVTT, and the window does not add it
8. Click **Upload**

*GIF pending — Uploading a map to the asset library.*

### Adding Maps to Your Campaign

Until a campaign has a map, its table says **No map loaded** and has a **Create Map** button for you, which opens the same window as **Create Map** in the **Map Library**; your players see "Your GM has not put a map on the table yet." and no button.

Once your map is in the asset library:

1. Inside your campaign, click **Map Library** (the map icon) in the header
2. The Map Library panel opens
3. Click **Create Map**, pick your uploaded image (or click **Upload New** to add one, choosing where it goes as below) and check the grid settings. **Grid** starts on **Square**, for a map played on squares; choose **None** for one where tokens go exactly where you put them (see [Maps with no grid](#maps-with-no-grid)), or one of the two **Hexes** choices for a map played on hexes (see [Hex maps](#hex-maps)). If your picture has squares or hexes printed on it, tick **Line the grid up** to lay the grid over them (see [Lining the grid up with your picture](#lining-the-grid-up-with-your-picture)). **Distance Unit** and **Grid Scale** start at 5 ft a square; a map can also be in metres, miles or kilometres (see [A map's unit and scale](#a-maps-unit-and-scale)). The diagonal rule starts on your campaign's game system's own (**Alternating** for Fantasy d20, **Flat** otherwise). Or click **Draw a map** at the top of that window to draw one in CozyVTT (see [Drawing a map](#drawing-a-map))
4. The map is now available to switch to at any time

With the campaign open in more than one tab or device, a map you create, import, rename or delete in one of them shows in the Map Library of the others at once. Your players are told nothing of it, unless it is the map they are on. An **Edit Map** window you have open follows along: a box you have not changed shows what was saved in the other tab, and one you have changed keeps what you entered, until the other tab saves the same value. If the map's picture, or how it lies on the map, was changed there while you have a change to it that is not saved, the window says so.

**Where an Upload New picture goes.** The upload window offers two places for the map picture, and for the spirit layer picture, with a line under each saying what it means. **Personal** is selected at first.

| Choice | Who can see the picture | When you leave the campaign or delete your account |
|---|---|---|
| **Personal** | You, in your own library. Players see it only once you switch to the map, and whoever is the campaign's GM sees it on every map. | It stays yours, so the table loses it. Once you leave the campaign, nobody in it can load it, the new GM included: maps using it show "Failed to load map image" until the GM picks another picture in **Edit Map**. If you delete your account after handing the GM seat over, the file is kept, owned by no one: when this campaign is the only one using it, it becomes the campaign's own and the table goes on seeing it (if you are still in the campaign); otherwise nobody in the campaign can load it, and only an administrator can open it. |
| **Campaign** | You and whoever is the campaign's GM, in the campaign's library. Players and spectators see it there only once you switch to a map using it, and no longer once the table moves on. | It stays with the campaign, for the table and whoever runs it next. |

Handing the GM seat over and staying in the campaign as a player changes nothing: the new GM and the players still see your **Personal** pictures. A **Campaign** picture you uploaded becomes the new GM's to delete or move out of the campaign once anything there uses it, such as a map, a creature or a handout; you keep that only for pictures nothing but your own characters, the tokens you control and your own documents use. If you mean to leave, move the pictures your maps use to **Campaign** in the Asset Library first, while you are still the GM.

You can change a map's **Width**, **Height** and **Grid Size** later with the **pencil** (Edit map) in the Map Library. Walls, doors and lights move with the picture, so they stay on it. A token keeps its square, unless the map is made smaller and the token would be past the new edge: it is then moved inside. A map whose grid is lined up with its picture, as most maps made from a Universal VTT file are, shows no **Width** and **Height** boxes: CozyVTT works its size out from **Square Size in Picture** and the two offsets. Change those, or untick **Line the grid up** to set the size yourself with the picture stretched. You can also line the grid up on a map you already use: its walls, lights, drawings and tokens then follow the picture (see [Lining the grid up with your picture](#lining-the-grid-up-with-your-picture)). Changing the **Width** or **Height** resets that map's fog of war to fully covered and forgets what every player has explored of it, and so does lining the grid up when it changes how many squares the map has or moves the picture by a square or more; changing only the **Grid Size** keeps both. **Edit Map** says so and asks before it saves, because putting the old numbers back later brings neither back. Whatever you change on the map on screen, its picture and name included, reaches your players at once.

**Map size limits.** A map can be:

| Setting | Smallest | Largest |
|---|---|---|
| Width and Height (grid squares) | 1 | 500 |
| Grid Size (pixels per square) | 10 | 500 |
| Square Size or Hex Size in Picture (pixels), with **Line the grid up** ticked | 4 | 2,000 |
| Distance per square (**Grid Scale**), in the map's unit | 0.1 | 1,000 |

On a map with no grid or with hexes, the width and height are in squares of the map's scale.

The preview in Create Map and Edit Map shows the whole map at first. Where that is more than 70 squares across or down, the grid's lines would be too close together to draw, so it leaves them out and says so: zoom in to see them.

Create Map and Edit Map offer nothing outside these, and applying a **Grid detected** suggestion keeps it inside them. A Universal VTT file whose map is more than 500 squares on a side is refused when you import it. A map you draw in CozyVTT has a limit of its own besides (see [Drawing a map](#drawing-a-map)).

A map holds up to **1,000 tokens**. Adding one more, or moving tokens onto a map that would take it past 1,000, is refused with a message; a map that already had more before version 1.5.1 keeps them, and you can still move, edit and remove them.

What is written on a map's tokens has a limit too, for all of them together: there is room for about 500 creatures with detailed stat blocks, or for 1,000 with a few lines of notes each. Adding a token, writing more on one or moving some onto a map is refused past it, with a message that says what you can do: shorten the notes or stat blocks of some, remove some, or put them on another map. A map that already held more keeps it. You can still play on it, and move, shorten and remove its tokens.

A map made before version 1.5.1 may be larger than this. It still opens, and Edit Map still saves changes that leave its size alone, but fog of war and explored areas cannot be turned on for a map with more than 250,000 squares (500 by 500). Turning either on there says so, and a map that already had fog on shows none. To use fog on it, make it 500 squares or fewer on each side in Edit Map.

*Screenshot pending — Map Library panel with multiple maps.*

### Lining the grid up with your picture

Many map pictures come with squares already printed on them; for hexes see [Hex maps](#lining-up-a-hex-picture). CozyVTT normally stretches a picture to fill the map, so its printed squares and CozyVTT's own grid drift apart from one side to the other. **Line the grid up**, in **Create Map** and **Edit Map**, keeps the picture at its own shape and lays the grid over the printed squares.

You need two things about the picture: how large one of its squares is, and where the first whole square starts. Both are in pixels, the dots the picture is made of.

1. Open **Create Map** and pick your picture, or open **Edit Map** (the **pencil** in the Map Library) on a map you have
2. Tick **Line the grid up**. The **Width** and **Height** boxes give way to three others, since CozyVTT now works out the map's size itself
3. If a **Grid detected** suggestion shows, click **Apply**. It fills in **Square Size in Picture**, and also **Offset from Left** and **Offset from Top** where it finds where the squares start; the suggestion says which. The percentage it gives is about the size alone. Where the squares start is its best guess, and a strong pattern on the picture, such as floor tiles, can throw it off, so check it in step 6. Printed squares a little taller than they are wide, or wider, get the size alone, since no one size fits them all the way across the picture. **Apply** also ticks **Line the grid up** when it is not ticked yet, and in **Create Map** sets a matching **Grid Size**; in **Edit Map** it leaves **Grid Size** alone. When the grid was found before you tick the box, ticking it fills in the same numbers. Once the picture has been lined up with the grid found, the suggestion does not come back for that picture, so you can change the numbers by hand. It does if you line up a picture of another size in between, whose numbers take their place. A suggestion you dismiss with its **✕** stays away for that picture until you open the window again
4. Set **Square Size in Picture** yourself if it was not filled in. Open the picture in any image program, measure across ten printed squares and divide by ten: that is closer than measuring one. The box takes decimals, such as 70.4
5. Set **Offset from Left** and **Offset from Top** if they were not filled in: how far the first whole square starts from the picture's left edge and from its top. Leave both at 0 when a square starts right in the corner
6. Check it in the preview. Click **Top left**, zoom in, and use the **−** and **+** beside each box until CozyVTT's lines sit on the printed ones. Then click **Bottom right** and check there, where a small error in the size shows most
7. Click **Create Map** or **Save Changes**

You should see one set of lines on the map. If there are two, this table says what to change:

| What you see | What to do |
|---|---|
| The lines are off by the same amount everywhere | Change the offset |
| They fit on the left, and CozyVTT's lines run further and further ahead of the printed ones to the right | **Square Size in Picture** is too large: make it a little smaller |
| They fit on the left, and CozyVTT's lines fall further and further behind to the right | It is too small: make it a little larger |

**An example.** A picture is 1,464 by 845 pixels. Ten of its squares measure 704 pixels, so one is 70.4. The first whole square starts 26 pixels from the left, and at the very top. So **Square Size in Picture** is 70.4, **Offset from Left** 26 and **Offset from Top** 0. The form then says "Your picture is 20.8 squares across and 12 down. The map will be 22 by 12 squares.": 20 whole squares, and one more column on each side for the strips of picture left over.

**The bare strip at the edge.** Nothing of your picture is cut off. Where it ends part of the way through a square, the rest of that square is bare, and shows the same plain background as the space round the map. Tokens can stand there, and fog covers it like any other square.

**Grid Size still sets how large the map is drawn.** It does not have to match the picture. A picture with squares of 140 pixels can go on a map with a **Grid Size** of 70, and is drawn at half its size.

**On a map you already use,** saving moves its walls, doors, lights and drawings with the picture. On a map with squares each token goes to the square nearest to where it stood on the picture, so two that were close together may land on the same one: look over the map afterwards. If the number of squares changes, or the picture moves by a square or more, the map's fog of war goes back to fully covered and what your players have explored is forgotten: the squares you had revealed would show other parts of the picture. Otherwise the revealed squares stay where they are in the grid, and the picture moves a little under them. The form says which, and asks before it saves, because putting the old numbers back later does not put everything back where it was.

**When you choose another picture** in **Edit Map**, one of the same size in pixels keeps the grid lined up as it was. One of another size unticks **Line the grid up**, and the form says so. Walls, lights, drawings and tokens keep their squares when the picture changes. To have them stay on the same spot of a sharper copy of the same picture: on a map that is already lined up, choose the new picture, tick **Line the grid up** again with the new square size, and save once; on a map whose picture is stretched, save the new picture first, then open **Edit Map** again and line the grid up.

**The spirit layer picture** is drawn over exactly the area the map's own picture covers, so make the two the same shape.

**On a [map with no grid](#maps-with-no-grid)** there are no lines to line up, but the picture can still keep its shape. **Line the grid up** then reads **Set the picture's scale**, with one box, such as **Picture Pixels per 5 ft**. For a picture with a scale bar, measure the bar in pixels and work out how many of them are 5 ft.

A map you drew in CozyVTT has no such setting: its picture is made on its own squares.

### A map's unit and scale

Each map has a unit its distances are shown in, and a scale that says how far one square is. Set them in **Create Map** or **Edit Map**, under **Grid Settings**. A new map is in feet, at 5 ft a square.

| Distance Unit | What Grid Scale offers |
|---|---|
| **Feet** | **5 ft**, **10 ft** or **Custom** |
| **Metres** | **1.5 m**, **2 m** or **Custom** |
| **Miles** | **1 mi**, **6 mi** or **Custom** |
| **Kilometres** | **1 km**, **10 km** or **Custom** |

**Custom** opens a box for any other scale from 0.1 to 1,000, with up to two decimal places, such as 2.5 ft or 0.25 km. Type the decimal with a point or a comma, 2.5 or 2,5, whatever language your browser is in. Type a thousand as 1000: the box does not take 1,000, which some people read as 1, and goes back to the scale it had.

**Changing the unit converts nothing.** When you choose another unit, **Grid Scale** goes to the first scale in that unit's row: a map at 5 ft a square becomes 1.5 m a square when you choose **Metres**. Check it before you save. Choosing the unit the map was saved in puts its saved scale back. Nothing on the map moves or changes size: tokens, walls, lights, fog and darkvision all count in squares.

Everyone at the table then reads the map's distances in its unit: the **Ruler**, the distance shown while a token is carried, the sizes of spell areas and, on a [map with no grid](#maps-with-no-grid), where a token stands. So do the **Diagonal Movement** choices in the form and the hint under **Darkvision**.

**Character sheets do not change.** Speeds and ranges stay as each sheet has them, in feet in 5E and Fantasy d20. For a table that plays in metres, 1.5 m a square is the scale to choose: one square is then 5 ft on a sheet and 1.5 m on the map, so a speed of 30 ft is 6 squares, or 9 m.

### Maps with no grid

A map does not need squares. Set **Grid** to **None** in **Create Map** or **Edit Map**, and tokens on that map go exactly where they are put. It suits a picture with no squares printed on it, such as a painted battlefield or a map of a whole region. Each map has its own setting, so one campaign can hold both kinds.

| What | On a map with no grid |
|---|---|
| Grid lines | None are drawn, and **Toggle Grid** and **Grid Color** are not offered |
| A grid found in the picture | The **Grid detected** suggestion is offered only while **Grid** is on **Square**. Choose **Square** again and it is back |
| The picture's size | **Line the grid up** becomes **Set the picture's scale**, with one box for how many of the picture's pixels one square of the map's scale is (see [Lining the grid up with your picture](#lining-the-grid-up-with-your-picture)) |
| Moving a token | It goes down exactly where you let it go, with a mouse or a finger |
| The arrow keys | One press moves a token as far as one square of the map's scale, 5 ft at the usual setting, and five times that with **Shift**. It stops at the edge of the map |
| Placing a token | A character dragged from the roster lands under the pointer, and a duplicate in a free place beside its original. Every other new token goes on the nearest free square of the map's scale, near the middle of what you are looking at |
| Where a player may stop | Tokens can stand side by side, but a player's token cannot end its move over another creature's (see [The Campaign Roster](#the-campaign-roster)) |
| Where a token stands | Its card says how far it is from the left and top edges of the map, such as "20 ft across, 76 ft down" |
| Fog of war | You still paint it in squares of the map's scale. A token is under fog when the square its centre is in is under fog |
| **Walls** and **Draw** | Points go exactly where you click, and **Snap to grid** is not offered. **Mapmaker** still has it, and still paints rooms and stamps on squares |
| Measuring | The **Ruler** and the distance shown while you carry a token are a straight line from point to point, such as "17 ft", with no count of squares |
| Spell areas | **AoE Shape** puts a shape exactly where you click, and **Snap to grid** is not offered |
| **Diagonal Movement** | Not offered in **Create Map** or **Edit Map**, since a straight line has no diagonal steps. A map you change to **None** keeps its rule for when you change it back |

**The map keeps its scale.** The squares are not drawn, but the map is still sized by them: a token's size, its darkvision, lights, fog and the arrow keys all count in squares. **Distance Unit** and **Grid Scale** say how far one is (see [A map's unit and scale](#a-maps-unit-and-scale)). The other boxes in the form are named after it: at 5 ft, **Grid Size** becomes **Pixels per 5 ft**, and the map's sides are in **squares of 5 ft**; at 1.5 m they are **Pixels per 1.5 m** and **squares of 1.5 m**. The [size limits](#adding-maps-to-your-campaign) are the same.

**Changing a map later.** Open **Edit Map** (the **pencil** in the Map Library) and choose another setting under **Grid**. For hexes see [Changing a map to hexes or from them](#changing-a-map-to-hexes-or-from-them).

- **From None to Square**, every token moves to the nearest whole square when you save. Two tokens that stood close together may land on the same square, so look over the map afterwards. The form tells you this before you save.
- **From Square to None**, nothing moves.

The map's walls, lights, drawings and fog stay as they are both ways. A token somebody is holding as you save goes back to its place, to be picked up again. A token you bring from a map with no grid to one with squares goes to the nearest whole square there.

### Hex maps

A map can be laid out in hexes. In **Create Map** or **Edit Map**, set **Grid** to the kind your picture has:

- **Hexes in rows (points up)**: each hex has a point at the top, and the hexes stand side by side in straight rows
- **Hexes in columns (flat sides up)**: each hex has a flat side at the top, and the hexes stand one under another in straight columns

Each map has its own setting, so a campaign can have a country on hexes and a cellar on squares.

| What | On a hex map |
|---|---|
| Moving a token | It goes to the hex you click. A player's token cannot end its move on a hex another creature covers |
| The arrow keys | One press is one hex, and with **Shift** five. Two of the keys run straight along the row or column. The other two step from one to the next, a little to one side and back, so a held key goes straight. A key with only half a hex to go to does nothing, as on a map one hex high or wide where every second column or row has no whole hex: click the hex you want |
| Placing a token | A character dragged from the roster lands on the hex under the pointer, and a duplicate on a free one beside its original. Every other new token goes on the nearest free hex to the middle of what you are looking at |
| Where a token stands | Its card says the row and the hex, such as "Row 5, hex 4", or on a map in columns "Column 5, hex 4". Both count from 1, from the top left |
| Measuring | The **Ruler** and the distance shown while you carry a token count hexes: "15 ft (3 hexes)" |
| Spell areas | With **Snap to grid** on, **AoE Shape** centres a circle or a cube on the hex you click, and starts a cone or a line on that hex's outline. The shapes cut through hexes |
| **Diagonal Movement** | Not offered: every step to a neighbouring hex is one hex |
| **Walls** and **Draw** | With **Snap to grid** on, walls go to the corners of the hexes, and drawings to a corner or the middle of one. **Mapmaker** still paints on squares |
| Fog of war | Painted in squares, not hexes (see below) |

**One hex is one step of the map's scale.** **Grid Scale** is the distance from the middle of one hex to the middle of the next: 5 ft for a battle, 6 mi for a country. Darkvision and lights are counted in the same steps.

**The map's size is in squares.** **Width** and **Height** are counted in squares of the map's scale, as on a map with no grid. Rows of hexes sit closer together than rows of squares, so a map 20 high holds 22 rows of hexes. The form says how many yours has.

**Larger creatures.** A creature one hex wide stands on a hex. One two hexes wide stands on the point where three hexes meet, and covers those three. One three hexes wide stands on a hex and covers it and the six around it. One four hexes wide stands on a point and covers 12 hexes, in rows of 3, 4, 3 and 2; one five hexes wide stands on a hex and covers 19, in rows of 3, 4, 5, 4 and 3. A token longer than it is wide takes the same round ground as a square one of its longer side: a 5×1 picture covers those 19 hexes whichever way it is turned, though the hexes on both sides of it look empty. If your game places large creatures another way, go by your game: the token shows where the creature is, and you decide what it covers.

**Fog of war is painted in squares** on every map, so the edge of what you reveal cuts through hexes. A creature shows once the square under its middle is revealed. In every second row that middle is on the line between two squares, and the left one decides; on a map in columns it is the lower one. Reveal every square a hex touches and you need not think about it.

#### Lining up a hex picture

A hex picture hardly ever fits a whole number of squares, so tick **Line the grid up** for any picture with hexes printed on it. It works as for squares (see [Lining the grid up with your picture](#lining-the-grid-up-with-your-picture)), with these differences:

1. CozyVTT does not look for printed hexes, so you measure them. For **Hex Size in Picture**, measure from the middle of one hex to the middle of the tenth one after it along a row, and divide by ten. On a map in columns, measure down a column
2. For **Offset from Left** and **Offset from Top**, choose any whole hex and measure to its left side and its top point. On a map in columns, measure to its left point and its top side
3. Check the corners in the preview as you would for squares. If the lines fit in a row and drift from row to row, look at the kind of hexes you chose first

**An example.** A picture is 1,600 by 1,100 pixels, with hexes in rows. Ten hexes measure 640 pixels, so **Hex Size in Picture** is 64. A whole hex near the corner has its left side 20 pixels from the left and its top point 90 pixels from the top, so those are the two offsets. The map is then 26 by 18 squares, with room for 20 rows of hexes.

#### Changing a map to hexes or from them

- **From hexes to Square**, every token moves to the nearest whole square when you save, and two that stood close together may land on the same one. The form says so before you save.
- **To hexes, or from hexes to None**, tokens stay where they are. On hexes each one goes onto a hex the next time it is moved.

Walls, lights, drawings and fog stay as they are. On a map whose grid is lined up, the picture can shift a little under the new grid, and what is on the map goes with it. If that changes how many squares the map has, as it usually does where an offset is set, its fog of war goes back to fully covered and what your players have explored is forgotten. The form says so, and asks first.

### Drawing a map

No map ready for the scene? Draw one in CozyVTT: a room or a clearing sketched while your players wait, or a dungeon drawn with care before the session. A drawn map is a map like any other: tokens, walls, lights, fog of war, export and import work on it as on an uploaded one.

**Making one**

1. Open the **Map Library** and click **Create Map**.
2. Click **Draw a map** at the top of the window.
3. Fill in the map's name, its **Width** and **Height** in grid squares, its **Detail (pixels per square)** (70 at first), the **Grid Settings**, and a **Background colour**: parchment at first, one of the colours offered, or any colour with **Another colour**.
4. Click **Create Map**. CozyVTT puts a blank picture of that colour in the campaign's Asset Library, and opens the new map on your screen only, as **Open to prepare** does (see [Preparing a map while the table plays](#preparing-a-map-while-the-table-plays)), with **Mapmaker** on (below). Your players stay where they are. When it is ready, click **Bring everyone here** on the banner, or **Set Active** in the Map Library.

If the picture cannot be made, the window says so and nothing is created: "This browser could not make the map's picture" means the device ran short, so choose fewer squares and try again.

**How large a drawn map can be.** It is painted at its squares times its pixels per square. So that it can be painted on any device, a phone or a tablet included, that is kept within 16,777,216 pixels (4,096 by 4,096) and within 16,384 pixels on each side. Where the squares you ask for would make it larger, the window draws it at fewer pixels a square and says so, for example "Drawn at 40 px a square so it can be edited on any device.", and the map's **Grid Size** is that number. It never goes below 10 pixels a square, so a drawn map has at most 167,772 squares; a larger one is refused with a message and **Create Map** stays greyed out.

| Squares | Drawn at |
|---|---|
| 20 by 20 | 70 pixels a square, as asked |
| 59 by 59 | 69 |
| 100 by 100 | 40 |
| 409 by 409, or 500 by 335 | 10 |
| 410 by 410, or 500 by 336 | Refused |

**Its picture in the Asset Library.** Each drawn map's picture is in the campaign's library, named **Drawn map** and tagged `cozyvtt-drawn-map`. Until what you paint is saved, it is one pixel a square of the map's colour, which the map stretches over its grid, so a new drawn map takes almost no room. So **Save** a drawn map at least once before you export it to Universal VTT: until then the export carries that one-pixel-a-square picture, and another tabletop shows a picture as many pixels across as the map has squares. As with every map picture, your players do not see it there until the table is on its map.

**Painting it**

**Mapmaker**, the paintbrush in the map's toolbar, is yours on a map you drew, and on a map with no picture, or whose picture has been deleted from the Asset Library, where it starts a blank parchment picture the map's size: that is how such a map gets a picture again. It is not offered on a map whose picture you uploaded; mark one of those up with **Draw** (see [Drawing on the map](#drawing-on-the-map)).

1. Click **Mapmaker**. Its panel opens at the top of your tool panels (on a phone, **Mapmaker** is in the map's **More**, and its tools are a strip at the foot of the map: see [On a phone](#on-a-phone)), and the map shows its material plane without your fog of war or the spirit layer, so you see the picture as you paint it. **Draw**, the ruler, the area template, **Ping** and **Preview Player View** are put away while Mapmaker is on; choosing a wall, fog or light tool puts Mapmaker away.
2. Choose a tool (below) and a colour: the earth tones first, then the drawing colours, or any colour with **Another colour**. Mapmaker has two colours: **Colour** and **Second colour** above the colours say which one the palette sets. The second colour fills a rectangle, an ellipse, a polygon, a room's floor and a stamp. Set the **Width**, from 1 to 64 pixels, for the tools that paint a line; Select, Fill and the Eyedropper have none, and a stamp has a **Size**.
3. Paint with the tool. A stroke shows as you drag, and goes into the picture when you let go.

| Tool | Key | How |
|---|---|---|
| **Select** | `S` | Drag a box around part of the picture. Drag inside it to move it, or a corner to resize it: where it was is left in the map's own colour. Click or tap outside it, press `Enter`, choose another tool, **Save** or put Mapmaker away to put it down; switching to another tab or app, or your phone's screen going off, puts it down too, so your draft keeps it (see **Drafts** below). **Undo** while it is moving puts it back. Pixels moved or pasted and not yet put down count as painting not saved, so **Save** is offered and leaving asks first. `Delete` erases the box to the map's own colour. `Ctrl + C`, `Ctrl + X` and `Ctrl + V` copy, cut and paste (a paste lands a square right and down, to move where you want it), and `Ctrl + A` selects the whole picture; the same are buttons under the tools, for a phone or a tablet. Select moves the picture only: a room's walls stay where the room was drawn, so move a room before you save it by undoing it and drawing it again, or move its walls with the wall tool after. |
| **Brush** | `B` | Drag to paint in the colour, or click or tap for a dot. With a mouse or a pen, a circle as wide as the brush shows where it would paint, half filled with the colour or the texture; on a touch screen it shows under your finger as you paint. |
| **Eraser** | `E` | Drag to erase back to the map's own colour: the one it was made in (for a map drawn before 1.6.0 kept it, the colour of the picture's top-left corner). It has no colour of its own, so the colours are hidden while it is chosen; the **Width** sets how wide it erases, and its circle under the pointer, in the map's own colour, is dashed. |
| **Line** | `L` | Drag from one end to the other. Tick **15 degree steps**, or hold `Shift` as you drag, to keep it to 15 degree steps. |
| **Rectangle**, **Ellipse** | `R`, `O` | Drag from one corner to the other. Choose **Outline** (in the colour), **Filled** (with the colour) or **Outline and fill** (outlined in the colour, filled with the second colour). |
| **Polygon** | `G` | Click or tap each corner. Click the first corner again, press `Enter` or put Mapmaker away with **Done**, to close it; `Backspace` takes the last corner back and `Esc` drops it. A polygon needs three corners: one with fewer is dropped by `Enter`, and kept by **Done** to go on with when you open Mapmaker again on that map. It is outlined, filled or both, as a rectangle is, and **Snap to grid** puts its corners on the grid. |
| **Curve** | `C` | Drag from one end to the other, then drag again anywhere to bend it towards the pointer: it is painted when that second drag ends. `Enter` or **Done** paints it straight, `Esc` drops it. |
| **Room** | `M` | Drag from one corner of the grid to another: a floor in the second colour, outlined in the colour at the **Width**, with its corners always on the grid's corners. Its four walls are added to the map when you save, as if drawn with the wall tool, so sight and fog follow them: until then they are on your screen only, **Undo** takes them back with the floor, and your draft keeps them. Once saved they are the map's walls: **Undo** after **Save** takes back the floor alone, and the walls are removed with the wall tool. A side two rooms share, or a wall the map already has, is added once. |
| **Stamp** | `P` | Click or tap to paint a stamp: **Door**, **Double door**, **Stairs**, **Pillar**, **Table**, **Chair**, **Bed**, **Chest**, **Barrel**, **Tree**, **Bush**, **Rock**, **Pool**, **Torch**, **Trap** or **Altar**, outlined in the colour and filled with the second. **Size**, in place of the width, makes it half a square to six squares across, for a boulder, a great tree or a gate: a door grows along its wall. With **Snap to grid** (on to start) a stamp an odd number of squares across sits in the middle of the square clicked and an even number on the nearest corner of the grid, a door sits on the grid line nearest the click as a door stands in a wall, and a double door spans twice its size along it; with it off, a stamp's middle is where you click. **Turn** turns the next one a quarter at a time, so a door can stand in a wall running either way. With a mouse or a pen, a see-through stamp shows where a click would put it, at its size and turn and in its colours. On a touch screen, the see-through stamp shows where your finger touches: lift it to paint the stamp there, or slide it first to move the stamp; a second finger landing first paints nothing. |
| **Fill** | `F` | Click or tap an area to fill it with the colour: it spreads side to side and up and down, not across corners. **Tolerance** (10% to start) takes in colours that far from the one clicked, so the soft edge of a stroke fills too; at 0% only the exact colour fills. On a touch screen a finger's drag moves the map under it. If the device runs short of memory for a very large area, the fill stops with "This device could not fill an area that large.", and **Undo** takes back any part it filled. |
| **Text** | `T` | Click or tap where a line of text goes, type up to 200 characters, and press `Enter`; `Esc` drops it. It is painted in the colour, its letters four times the **Width** tall, in the app's own type. A finger's drag moves the map under it. |
| **Eyedropper** | `I` | Click or tap the picture to make its colour there the colour, and go back to the tool you had. |

**Snap to grid**, for a line, a rectangle, an ellipse, a polygon and a curve, puts their ends and corners on the grid's corners and the middles of its squares, as Draw's does.

**Texture**, for the **Brush**, a **Rectangle**, **Ellipse** or **Polygon**'s fill, a **Room**'s floor and **Fill**: **Stone**, **Bricks**, **Cobbles**, **Tiles**, **Wood**, **Grass**, **Sand** or **Water**, drawn in lighter and darker shades of the colour it paints, so grey stone, red brick or blue water are a colour away. Each texture is one square of the grid across and lines up with it, so neighbouring areas join. **None** paints the plain colour. A stroke, a rectangle, an ellipse or a room shows its texture while you drag it, lined up as it will be painted; a polygon shows only its outline until you close it. A shape's outline, a line, a curve, a stamp and the eraser are never textured.

4. **Undo** and **Redo** in the panel, or `Ctrl + Z` and `Ctrl + Y`, take back a stroke, a shape (a polygon or a curve too), a room, a stamp, a fill or a moved selection and put it back.
5. Click **Done** at the top of the Mapmaker panel, press `Esc` or click **Mapmaker** again to put Mapmaker away. A first `Esc` while you drag drops that stroke instead.

While Mapmaker is on, it takes the map: a click or a tap paints, so no token is picked up, no door opened and no wall drawn, and a right-click or holding a finger opens no menu. The right mouse button, or two fingers, move and zoom the map; a second finger landing while you paint drops that stroke. Tokens, walls and lights stay drawn over the paint, and so does the grid, which **Toggle Grid** hides.

Undo keeps up to 50 changes. It keeps only the part of the picture each change touched, packed small, so even strokes across the whole map leave at least 30 to take back; on a picture with a great deal of fine detail the oldest may go sooner.

**Saving.** What you paint is on your screen only until you click **Save**, at the top of the Mapmaker panel beside **Done** (on a phone, in the strip's header). Until then it stays on the map when you put Mapmaker away, and your browser keeps a draft of it (below). The map's size and grid do not change when you save, so its tokens, walls, lights and fog stay where they are. Players on the map see the new picture as the save lands; otherwise they see it when you bring them there. What you paint while a save is under way stays to be saved next time.

**Rooms' walls.** Saving adds the walls of the rooms you painted since the last save, all in one step, once the picture is saved; players on the map then see by them. If the map refuses some of them, such as once it holds 5,000 walls, the walls it takes are added, Mapmaker says how many were not added and why, and you draw those with the wall tool. A map that is full refuses the wall tool too, so remove walls it no longer needs first; Mapmaker says so when that is the reason. Undoing a room after it is saved takes back its floor but leaves its walls: remove them with the wall tool.

**Save overwrites the picture.** Saving writes your painting over the map's picture: the same picture in the Asset Library, not a new one. So everything that shows that picture shows your newest painting: the map, a shared Document or a note that shows it by its address, and any other map using it. **No earlier version is kept**, and a save cannot be undone. That is why **Save** asks, every time you press it, "Overwrite the map's picture?": "Saving will overwrite the current picture of Crypt, and no earlier version is kept. Are you sure you want to continue?" If another map of the campaign uses the same picture, it names it, for example "Crypt by night uses the same picture and will change too.", and that map changes too. Click **Save over it** to save, or **Not now** (or press `Esc`) to keep painting with nothing saved. A map with no picture yet is given one without the question: its first save puts a new **Drawn map** picture in the campaign's Asset Library.

**To keep the picture as it was**, or to give another map a copy of its own before you paint, make the copy first:

1. Download the picture: in the Asset Library, click **Download** on the map's **Drawn map** picture, or in Mapmaker, click **Download picture** before you paint anything. Your browser saves it as a PNG file.
2. Upload it as a new picture: in the Asset Library, click **Upload Asset**, choose **Map** and **Campaign**, and pick the file. Or, to start a new map on it, use **Upload New** in **Create Map**. It shows in the Asset Library as an ordinary map picture.
3. If it is for another map, pick the uploaded picture for that map in **Edit Map**.

An uploaded picture is never painted over, so the copy stays as it is. (Mapmaker is not offered on it; mark it up with **Draw**.)

**Drafts.** While you have paint not saved, your browser keeps a draft of it: at least every 10 seconds, and at once when you switch to another tab or app or your phone's screen goes off. If the page is reloaded or closed, or your phone drops it, open the map again and click **Mapmaker**. It asks "Restore your unsaved painting from 14:05?" (the time the draft was last written, and the day if it was not today):

| Answer | What happens |
|---|---|
| **Restore my painting** | Mapmaker opens with your painting put back, not yet saved. **Undo** takes the restore back |
| **Discard it** | The draft is dropped and Mapmaker opens on the picture as it was saved |
| **Not now** (or `Esc`) | Nothing changes: the draft stays and Mapmaker stays off, until you click **Mapmaker** again |

If the map's picture was saved or changed since the draft was written, or **Edit Map** changed the map's squares or grid size, the question says the painting "was painted on an older picture of this map". **Restore it over this picture** puts back what you painted, and only that, over the picture the map has now: what the newer picture holds around your strokes stays as it is. If the map's size changed, your painting is stretched with the picture, so it lands where you painted it on the map. **Undo** takes the restore back. **Save**, **Discard my painting** and deleting the map in the Map Library clear the draft, and a draft of a map deleted from another device is dropped the next time you open the campaign.

A draft is kept in that browser only, for you and that map, and for each tab: two tabs painting one map keep a draft each, and neither touches the other's. **Mapmaker** offers the newest draft of the map from that tab, or from a tab you have closed since; a tab still open keeps its own. If **Mapmaker** opened before your browser had looked a draft up (it waits at most 3 seconds), that draft is kept, and offered once what you paint now is saved or discarded. (Over plain `http://`, unless the server is on the same computer, a browser cannot tell which tabs are open, so it offers the newest draft of any tab.) Another browser or device has its own drafts. Signing out deletes your drafts in that browser, so the next person to use it cannot find your unsaved painting there: save what you want to keep first (leaving the campaign page with paint not saved asks you first, as below). A tab still open with paint on screen keeps that paint, and keeps its draft too, except over plain `http://` with the server on another computer, where its draft is deleted with the rest and written again only after your next stroke in that tab. Clearing the browser's site data clears them too, and Safari (on a Mac, an iPhone or an iPad) may clear what a site keeps after seven days in which you have not used it, so do not leave a painting unsaved for a week. If the browser cannot keep drafts (some private windows), Mapmaker says "This browser cannot keep a draft of your painting, so save it often: what is not saved is lost if the page closes." once, and you paint on as before; if it is out of room it says "This browser has no room left to keep a draft of your painting" instead.

**Asked before paint not saved goes.** With paint not saved on the map, Mapmaker asks "Save your painting?" before anything takes it off your screen: **Open to prepare** on another map, **Back to the table** (and your phone's **Back** while you prepare a map), **Set Active** on another map, the header's way back to the dashboard, and your browser's **Back**, on a computer or a phone. On a phone, **Back** closes any sheet or window that is open first, as it always does, and asks only after that.

| Answer | What happens |
|---|---|
| **Save my painting** | It is saved over the map's picture, without the question **Save** asks (the question's own words say "Saving overwrites the map's picture."), then what you asked for happens. If the save is refused, nothing else happens and your paint stays |
| **Discard my painting** | Your paint and its draft are dropped, then what you asked for happens |
| **Not now** (or `Esc`) | Nothing happens, and your paint stays |

Deleting the map in the Map Library asks "Discard your painting?" with **Discard my painting** and **Not now** only: a picture saved then would go with the map. **Bring everyone here**, and **Set Active** on the map you are on, ask nothing: the map stays on your screen and your paint with it, not yet saved, so your players see the picture as it was last saved until you click **Save** (if a save is under way, they are brought once it has landed).

Reloading the page, closing the tab or typing another address gets your browser's own question instead, in the browser's words; if the browser does not ask, the draft keeps your painting. While you have paint not saved, CozyVTT keeps you signed in, and if you are signed out anyway the page stays where it is and the Mapmaker panel says so: sign in again in a new tab, then click **Save**.

If the table is moved to another map from somewhere else (another tab of yours, say) while you have paint not saved on its map, your screen stays on that map, as a map you are preparing, with your paint. If the map leaves your screen without asking (it is deleted from another tab or device, or someone else becomes the GM), CozyVTT says "Your painting was not saved" and offers **Download my painting**, which saves it on your device as a PNG picture, or **Discard my painting**; until you choose, leaving the page is asked about as with paint not saved.

**Download picture**, in the Mapmaker panel, saves the picture as it is now on your device, as a PNG named after the map, with what you painted and whether or not it is saved. It is the way to keep paint that cannot be saved: a picture over the server's size limit, a campaign deleted while you paint, or a sign-in that must be changed before anything else is saved.

**Painting during play.** **Mapmaker** works on the map the table is on as well as on one you are preparing, so you can add a side passage while your players play. They see none of your strokes, and keep moving their tokens meanwhile: a token moved while you paint moves on your screen too, and your stroke and your paint not yet saved stay as they are. When you click **Save**, their picture changes where they are, without moving their view or dropping a token they are holding.

A save can be refused: the picture must be within your server's size limit for a map picture (`MAX_MAP_SIZE_MB`, 50 MB unless your administrator changed it), and a painted picture of a large map with much detail can pass it, which the message says with both sizes.

A save never deletes a picture: the drawn picture is written over, and an uploaded picture is never written over. If the map's picture was changed to an uploaded one elsewhere (below) and you save your painting over it, the painting becomes a new **Drawn map** picture and the uploaded one stays as it was in the Asset Library.

**If the picture changes elsewhere.** If the map's picture is changed somewhere else while you have paint here not saved (in **Edit Map**, or by a save from another tab or device), your screen shows the new picture and asks what to do with your painting: **Save my painting over it**, **Discard my painting**, or **Not now**, which keeps it; **Mapmaker** then asks again when you press it. **Save** checks the map first, so a picture saved meanwhile from another tab is never replaced without asking. With nothing unsaved, Mapmaker simply gives way to the new picture. While a new picture is still loading on your screen, after a save from another device for instance, the picture before it stays on the map and **Mapmaker** is not offered until the new one has loaded; if it fails to load, the map says "Failed to load map image" and **Mapmaker** stays away until you reload the page. If that picture has been deleted from the Asset Library, **Mapmaker** is offered and starts a blank picture, as on a map with no picture. Mapmaker only ever opens on the map's picture as it is now, or blank.

**Deleting a drawn map.** The **Delete Map** question in the Map Library offers **Also delete its picture from the Asset Library**, unticked, for a map you drew (never for one whose picture you uploaded). Tick it and the picture goes with the map, unless something else still uses it: then it stays, and the Map Library says so. Left unticked, the picture stays in the Asset Library for you to delete there.

### Switching Maps

Open the **Map Library** and click **Set Active** on the map you want. This immediately updates the view for all connected players — no need to coordinate. When there are tokens on the map the table is on, you are first asked which to bring along. If they cannot be read (a dropped connection, say), the switch stops and the Map Library says why; click **Set Active** again. **Set Active** always takes your own screen with the table, so if you were preparing another map (below), you stop preparing it.

*GIF pending — Switching maps, showing player view update.*

When you choose a new picture for the map on screen in **Edit Map**, everyone keeps the old picture until the new one has loaded, then changes at once. If it cannot be loaded, the old one stays with "Failed to load map image" over it, and the map can still be used.

Plan your map order loosely in advance (forest → cave entrance → dungeon interior), but don't worry about locking anything in. You can switch maps freely during a session.

### Preparing a map while the table plays

You can work on any map of the campaign on your own screen while your players stay on theirs: draw its walls, place lights and creatures, hide tokens, paint fog and draw on it, then bring the table there when it is ready.

1. Open the **Map Library** and click **Open to prepare** on the map you want. Every card but the active map's has it.
2. The Map Library closes and the map opens on your screen. A banner over it reads, for example, "Preparing **Crypt**. The table is on **Village**." The map's card in the Map Library says **Preparing**.
3. Work on it as on any map. Your players are sent nothing of it: not its picture, its tokens, its walls, lights and fog, its drawings or its name, and nothing tells them you are preparing a map. One thing of yours does show: a token picture you upload into the campaign's library for a creature there is in their Asset Library at once (see **Prepare ahead** below).
4. When you are done, either:
   - click **Back to the table** to see the table's map again. The map you prepared stays as you left it; or
   - click **Bring everyone here** to make it the active map, as **Set Active** does. You are asked which of the tokens on the table's map to bring along, and everyone, you included, is then on the new map.

While you prepare a map:

| What | How it works then |
|---|---|
| The table's map | Your players keep playing on it. Their token moves, pings and drawings are not shown on your screen; **Back to the table** loads the table's map again, as it is by then |
| **Preview Player View** | Off, greyed out and marked **Off while you prepare a map**. Your players have never seen this map, so there is nothing to preview. After **Back to the table** it is offered again, and starts off |
| Rolls from its tokens | A roll from a token's **Roll...**, from its sheet, or from its row in the initiative tracker goes to you alone, as a secret roll, so the creature's name never reaches the dice log |
| The initiative tracker | Shows the table's fight. **Add Combatant** lists the tokens of the map you are preparing; your players are not sent a combatant you add there until the table comes to that map |
| The campaign's own controls | Still change every player's screen, as **What reaches the table?** on the banner says: the **Spirit Layer** (opening it, its style, who is in the realm), **Atmosphere**, the vibe and the session controls. Anything you do to the map itself (its walls, lights, fog, tokens, drawings and settings) is for the map you are preparing |
| Reloading the page | Brings you back to the map you were preparing, in that tab only. Another tab of yours stays on the table's map, unless you made it by duplicating this one, which copies what it was showing |
| Two of your tabs on one prepared map | Each shows what you do in the other as you do it: its walls, lights, fog and drawings, its tokens, and an **Edit Map** save |
| Your phone's **Back** | Takes you back to the table, as **Back to the table** does, asking first about paint not saved (see [Drawing a map](#drawing-a-map)) |
| Another tab, or a handover of the GM seat | Making the map you are preparing active from anywhere ends preparing and shows it with the table. If someone else becomes the GM, or the map is deleted, your screen goes back to the table's map and a message says why; paint not saved on it is offered to you as a picture to download |

A map picture you upload while preparing stays out of your players' Asset Library until the table is on a map using it (see **Prepare ahead** below).

### Map Best Practices

- **Resolution matters** — Maps look best at 70–100 pixels per grid square. Going higher increases load time without visible benefit at normal zoom levels.
- **Label your maps** — Use descriptive names like "Session 3 - Goblin Cave" rather than "map_final_v3.png"
- **Prepare ahead** — Load all maps you might need before the session starts so there's no fumbling during play, or prepare the next one during play with **Open to prepare** (see [Preparing a map while the table plays](#preparing-a-map-while-the-table-plays)). Players cannot see a map until you switch to it: its picture, walls, lights and tokens stay yours alone while you prepare it. A map picture stays out of your players' Asset Library until the table is on a map using it, whether it is in your **Personal** library or the campaign's, and leaves it again when the table moves on. **Upload New** in the Create Map window puts the map image, and the spirit layer image, in your **Personal** library unless you choose **Campaign** (see [Adding Maps to Your Campaign](#adding-maps-to-your-campaign) for what each choice means when you leave). Token images are not hidden: one uploaded into the campaign's library, for a creature you mean to bring in later, can be seen there at once, and neither is a picture in the **Global** library, which is everyone's. Your instance's administrators can open every picture on it, a prepared map's included
- **Keep backups** — Export important maps so you can recover them if needed
- **Your campaign's library** — In the Asset Library you can delete or move any asset in your campaign's library, the ones your players uploaded included. Only the player who uploaded one can move it to **Personal**, since that is their own library and would take it out of the campaign
- **Deleting art a map uses** — Nothing deletes art without asking. Saving a drawn map writes over its picture, after asking (see [Drawing a map](#drawing-a-map)). Delete in the Asset Library asks first. If a map, a token, a character, a template, a creature, the campaign's ambient sound or the sound of one of its times of day still uses the file, or a document that someone in the campaign who can see the picture wrote shows it by its address, a second window lists them (you see names for the campaigns you run, your own characters, your own documents, global documents, the documents of the campaigns you run and shared character templates; when only something else uses it, the list says "Somewhere you cannot see") and removes it only if you choose **Delete anyway**. A player who deletes a picture of theirs sees only the uses they may see; what is left to find out is in [What players' browsers receive](#what-players-browsers-receive). A map whose picture you delete this way shows "Failed to load map image" until you choose another in **Edit Map**, and a deleted file cannot be brought back

---

## Setting Up Tokens

Tokens are the visual representations of everyone (and everything) on the map.

### Opening the Token Manager

Click **Token Manager** (the crossed-swords icon) in the campaign header to open it.

*Screenshot pending — Token Manager panel.*

### Creating a Token

The Token Manager opens on the form for a new token. Fill in what applies, then click **Place on Map**; the token appears near the middle of what you are looking at, on a free square, ready to move into position (see [Placing Tokens on the Map](#placing-tokens-on-the-map)).

- **Token Type** — **Player**, **NPC / Creature** or **Object**
- **Character** — for a Player token, the character it stands for, listed by name with its owner in brackets. The token then opens that character's sheet and rolls with its numbers. Picking one names the token after the character if you have not typed a name, sets **Controlled by** to its owner while they are a player, and uses the character's token picture if you pick no image. **No character** leaves the token linked to nothing. Dragging a character from the roster, or **Add to Map** on it, does the same in one step
- **Token image** — Upload one, pick a token image from your library, or leave it empty for a placeholder
- **Token Name** — Shown when anyone points at the token
- **Display Mode** — Pog, Top-Down or Full Art (see below)
- **Disposition** (Friendly, Neutral or Hostile), **HP Max** (0 means no HP bar; once it is above 0, **Show HP bar to players** appears, ticked by default) and **Initiative** — for creatures
- **GM Notes** (never shown to players) and **Hidden from players on placement** — for creatures and objects
- **Size (grid cells)** — Small/Med, Large or Huge
- **Darkvision**: How far the token sees with no light, in grid squares (0 = none; at the usual 5 ft a square, 12 = 60 ft, and the hint works it out for the map's own scale and unit); not offered for Objects
- **Controlled by** — Which player may move it

*Screenshot pending — Token creation form.*

### Token Roster

The **Token Roster** (visible only to you, in the left sidebar) lists all tokens on the current map, each with its picture or, without one, its first letter in the colour the map gives it. Point at a token in the list for its actions: edit it, hide or show it, obscure or reveal its identity, duplicate it, or remove it. The buttons stay visible on a touch screen and while you tab through them. On a phone or a tablet they are bigger, at least 44 pixels square, and go on a line under the token's name when the panel is narrow; so do a combatant's die and bin in the initiative tracker, whose grip and name are as big (see the player guide's [On a touch screen](PLAYER_GUIDE.md#on-a-touch-screen)). If an action fails, a message pops up saying what went wrong. Removing a token, here, in the Token Manager, in the quick editor or with **Remove from Map** in the token's right-click menu, asks first and names the token.

The Token Manager lists the same tokens under **Tokens on Map**, each with buttons to edit it, obscure it, hide it, send it to the spirit realm, move it to another map or remove it. From the keyboard, press **Tab** to reach one and **Enter** to press it.

### Placing Tokens on the Map

Tokens aren't automatically placed on the map. Where they come from depends on what they are:

- **Player characters** — drag one from the **Campaign Roster**, or right-click a character there and choose **Add to Map**.
- **NPCs and monsters** — the **Place on Map** button on a creature in the **Creature Library**, or on a token template.
- **Anything you built yourself** — **Place on Map** in the **Token Manager**.

Everything except a character dragged from the roster lands near the middle of what you are looking at, as the map is panned and zoomed on your screen: on the nearest square that no other token on its layer covers, whatever its size, so tokens added one after another do not pile up. When the map has a token of the same name already, the new one is numbered, "Goblin 2", "Goblin 3", and so on; the creature or template it came from keeps its own name. If you add several at once from two screens, each still gets a square and a number of its own. Move it where it belongs the way you move any token: **click** it to pick it up, move the pointer to the square, and **click** that square to put it down. Letting go of the mouse button does not put a token down, so there is no need to hold it. Right-click, press **Esc**, or move the pointer off the map, to put the token back where it was. While you hold one, the bottom left of the map shows how far it has come from its square, such as "Carried 15 ft (3 sq)", measured as the ruler measures (the player guide's [Moving Your Token](PLAYER_GUIDE.md#moving-your-token) has it in full); in Player Preview it shows only for a token the preview draws. You can move any token at any time, a paused or ended session included. On a touch screen, put your finger on a token and slide it to the square, or tap it and then tap the square, as the player guide's [On a touch screen](PLAYER_GUIDE.md#on-a-touch-screen) describes; with a wall, fog or light tool or **Draw** up, your finger goes to the tool instead.

**A copy of a token.** **Duplicate Token** in a token's right-click menu, or the copy button beside it in the **Token Roster**, puts the copy beside the original. On a map of squares that is one square along and one up, or only one of the two at the map's top or right edge. When another token on its layer is there, or the original itself is, as in the map's top right corner or when it is two squares or more each way, the copy goes on the nearest free square to the original. With no grid and on hexes it goes directly to the original's right, or to its left where the map ends, and when another token is there, to the nearest free place. A token larger than the map one way hangs over its edge, and its copies go along the other way. When there is no free place, as on a full map, the copy goes beside the original all the same. Two copies made at the same moment, in two of your tabs, get a place each.

**On a map with no grid**, click exactly where the token should go, and it is put down there. The part of the token you picked it up by stays under the pointer. While you hold it, the distance shown is the straight line from where it stood, such as "Carried 17 ft". A character you drag from the roster lands centred under the pointer, and a duplicate lands in a free place beside its original. Tokens placed with **Place on Map** or **Add to Map** still go on the nearest free square of the map's scale, so they do not pile up. The arrow keys move a token as far as one square, or five with **Shift**. See [Maps with no grid](#maps-with-no-grid).

**On a [hex map](#hex-maps)**, click the hex the token should go to. Tokens placed with **Place on Map** or **Add to Map** go on the nearest free hex, so they do not pile up. A place is free when every hex the token would cover is clear of the other tokens on its layer (see **Larger creatures** in [Hex maps](#hex-maps) for the hexes each size covers).

Clicking a token also selects it, with a dashed light-blue ring, and right-clicking a token selects the one whose menu opens. A click on empty ground clears the selection; dragging the map leaves it alone. While a wall, fog or light tool, **Draw**, the ruler or the area template is up, or **Ping** is pressed, a click goes to that tool, so the selection stays as it was. Switching maps starts with nothing selected.

**From the keyboard.** Once you have clicked the map, the arrow keys move the selected token a square or a hex, or five with **Shift**, with the view following it, and **[** and **]** turn it 45 degrees. **,** and **.** (or **<** and **>**) step through every token the map shows you, hidden ones included: in the turn order during a fight, the rest row by row from the top, and the view pans to keep the selection in sight, two squares in from the edge. **Enter** opens the token's menu at the token, panning it into view first and keeping the menu inside the map. **Esc** lets go of one thing a press: the menu, the armed **Ping**, a held token, your tool, then the selection. While the wall **Select** tool holds walls, the arrow keys move the walls instead (see [Selecting and Moving Walls](#selecting-and-moving-walls)). The keys go to the map only while it has the keyboard: a click anywhere else, such as on the chat or a panel, gives them to that, a window open over the map takes them, and **Shift+Tab** takes the keyboard back to the page. A selected token your screen no longer draws, such as one in a preview that the previewed player cannot see, stays selected and the keys leave it alone.

*GIF pending — Placing a token and moving it into position.*

### Token Display Modes

Tokens support three display modes that control how they appear on the map:

| Mode | Appearance | Best for |
|------|-----------|----------|
| **Pog** | Circular token with the image cropped to a circle | Classic tabletop token style |
| **Top-Down** | Image rendered from above, no border | Overhead dungeon art, top-down tokens |
| **Full-Art** | Full rectangular image shown at token size | Character portraits, scenic tokens |

Choose the display mode in the Token Manager's **Add Token** section when you place a token. A token placed from the Creature Library or a token template takes the one set there. It can't be changed once the token is on the map.

**Colored-Letter Placeholders:** Tokens without an image show a colored circle with the first letter of the token's name. Player tokens are blue; creatures are red when hostile, teal when friendly and amber when neutral; objects and creatures with no disposition are grey — making it easy to distinguish dispositions at a glance. An obscured token keeps its color and letter on your own map, with a small **?** badge as a reminder; players who do not control it, and **Preview Player View**, see a grey circle with a question mark whatever it is.

### Editing Tokens During Play

Right-click any token on the map and choose **Edit Token**, or click the pencil beside it in the Token Roster or the Token Manager, to open the quick editor. It opens for player, NPC and object tokens; the HP, stat block and disposition sections are shown for NPCs. From here you can:

- Update HP (current, max, and temporary). The minus buttons are damage and take temporary hit points first, and only what is left comes off the creature's hit points, as on a character's roster card; the plus buttons heal and never add temporary hit points. A box under the buttons takes a whole number, such as 23, and **Damage** and **Heal** apply it as the buttons would. The **Temp HP** box follows the game system the creature's stat block was made for, as its rolls do (see [Rolling for NPC Tokens](#rolling-for-npc-tokens)): there is none on a Horror d100 creature, which has no temporary hit points, in any campaign, while a 5E creature from **Import 5E SRD** keeps it in a Horror d100 campaign. There is none on a creature of a game system your administrator installed, whose creatures keep no temporary hit points, and none on a stat block that names no game system in a campaign whose game system's hit points have no temporary points. A creature that already has some shows the box, so you can take them off. A token template of such a creature, and a token placed from one or imported in a campaign archive, holds none
- Start keeping hit points on a creature that has none, with **Enable HP tracking**, and choose whether players see its bar, with **Show HP bar to players**
- Rename the token
- Add a stat block to a creature that has none, or remove the one it has
- Set a creature's disposition: **Friendly**, **Neutral** or **Hostile**
- Type its **Initiative**
- Set its **Darkvision**, in grid squares (not for objects; see [Darkvision](#darkvision))
- Write **GM Notes**, which are never shown to players
- Choose who it is **Controlled By**: a player, who can then move it, or nobody but you
- **Remove** it from the map
- View and edit the stat block (for NPC tokens with creature template data). An edit is saved a moment after you stop typing, or straight away when you click out of the stat block, switch it back to **View** or close the editor. **View** shows it as the game system it was made for shows one (see [Rolling for NPC Tokens](#rolling-for-npc-tokens)): a creature from **Import 5E SRD** shows its 5E stat block in any campaign, and one that names no game system is shown plainly in a campaign with none or of a game system your administrator installed. A creature of a game system your administrator installed shows what that game system describes: its sections, with a dice button on each roll, one for each where a table's row has several (the roll goes to the dice log as from **Roll...**), and a number for one roll drawn with its **−** and **+** buttons, which changes the next roll and is never saved (see [Rolling for NPC Tokens](#rolling-for-npc-tokens)), its hit points under the game system's name for them, the lists it uses under its titles, and the notes; no AC, speed or ability scores. One made for a game system that is not available here says so, with **Try again** when the game system could not be loaded, and shows its lists and notes; it shows the creature once the table has loaded that game system, if it can
- **Change the token image** — click the token avatar in the editor's header to open the image picker
- **Save the image back to the creature template** — so future placements of that creature reuse the same image
- **Hide from Players** or **Show to Players**, the same switch as the eye in the roster and as **Hide from Players** / **Reveal to Players** on the right-click menu
- **Obscure Identity** or **Reveal Identity**, the same switch as on the right-click menu, in the roster and in the Token Manager (see [Obscuring a Token's Identity](#obscuring-a-tokens-identity))
- Set which way the token faces in **Facing**, in degrees clockwise (see [Turning a Token](#turning-a-token))
- Change how many squares the token covers in **Size** (see [Changing a Token's Size](#changing-a-tokens-size))
- Apply or remove conditions. A 5E campaign is offered all fifteen 5E conditions, the same set the character sheet uses, and a Horror d100 campaign the sheet's four: Major Wound, Dying, Unconscious and Temporary Insanity. A token that carries a condition offered before 1.7.0 keeps it, shown as one you typed. A campaign of a game system your administrator installed is offered the conditions that system lists, as soon as the table has loaded the system; until then, as in a campaign with no system, you type them. Its badges show the code the system gives each condition, of up to four characters; a long code's badge is up to twice as wide, and its letters are narrowed to fit. A condition the system doesn't list, one you typed or one a token kept after the system was updated, still shows, with its first two letters as its badge. Under the 5E conditions, an **Effects** group offers the states a spell, a class feature or an action leaves a creature in, which the rules do not count as conditions: **Baned**, **Blessed**, **Concentrating**, **Dodging**, **Hasted**, **Hunter's Mark**, **Raging** and **Slowed**. An effect goes on and comes off as a condition does. A token marked **Hexed** before 1.7.0 keeps it, shown as a condition of your own. In every game system you can also type a condition of your own, such as *Frightened 2* or *Marked*, and press Enter or **+** to add it; it can be up to 60 characters, and a token can carry up to 50 conditions and effects. At 50, the listed ones it doesn't carry and the **+** button are greyed out, with a note saying so, until you take one off. Typing a listed condition or effect adds the listed one, in any capitals and with a straight or a curly apostrophe, and one the token already has, spelled either way, is not added twice: a line under the box says it is already on this token, and **+** is greyed out. Click a condition above the list to take it off. Each one shows as a small amber badge above the token — a two-letter code, so **PA**ralyzed, **PO**isoned, **PE**trified and **PR**one stay distinguishable at a glance. The effects have codes of their own: **BA** Baned, **BS** Blessed, **CO** Concentrating, **DO** Dodging, **HA** Hasted, **HM** Hunter's Mark, **RG** Raging and **SL** Slowed. The row is never wider than the token: it shows as many codes as there is room for, up to four, and counts the rest in a grey **+N** badge. Zoom in, and a small token has room for more. Anyone can hover a token to read its conditions in full, or tap it on a touch screen, players included — they can't act around a condition they can't identify

If a change cannot be saved, for example while the connection is down, a message says why. A button or a list goes back to what it was; what you typed into a box (the name, initiative, notes or the stat block) stays there, so you can put it right and save it again. Changes made to the token elsewhere while the editor is open, by you in another tab or by a player on their own token, show as they arrive. If your administrator changes the campaign's game system while a stat block edit is still waiting to be saved, that edit is not saved, a message says so, the stat block shows what the change left (an update may have written some of its values into its notes), and the editor lists what you had typed until you dismiss it; check your edit there. A number still in its box is saved into the stat block as the change left it when you leave the box. **Hide from Players** and **Obscure Identity** change only once the change is saved, and always show the token as your players have it, however it was last changed.

### Granting Temporary Hit Points

Right-click a token (on a touch screen, press and hold it), or a character in the **Campaign Roster**, and choose **Temporary HP...**. Type how many, from 1 to 99,999, and press **Grant**. In a game system your administrator installed, the item and the window use that game system's word for hit points (see [An installed game system's parts for the GM](#an-installed-game-systems-parts-for-the-gm)).

Temporary hit points don't add together, in 5E or in Fantasy d20. When the creature already has some, the window offers **Keep N**, which leaves the ones it has, and **Take M**, which swaps them for the new ones. The rules let the creature decide, and whoever grants them chooses for it: you choose for the table's creatures, and for a player's character, so ask the player. With none, the new ones are given at once.

- **On a creature's token** they go on the token's own hit points, the ones **Edit Token** shows. It's offered once the token has hit points; add them in **Edit Token** first.
- **On a character's token, or a character in the roster,** they go on the character's sheet, and every token of that character shows them.
- **Players** get the item on their own characters, from the roster or from their token, but not on a creature they control or on another player's character.

A Horror d100 sheet keeps no temporary hit points, since its rules give a character none. So the item isn't offered there, nor in a campaign with no game system. On a character of a game system your administrator installed, it's offered where that game system's hit points have temporary points. On a creature's token it follows the game system the creature's stat block was made for, as **Edit Token** shows its **Temp HP** box: offered on a 5E or Fantasy d20 creature in any campaign, and not on a Horror d100 creature or a creature of a game system your administrator installed. If the administrator updates that game system while the window is open, **Grant** says "This game system was just updated. Try again in a moment." and the window stays open; press **Grant** again a moment later.

*Screenshot pending — NPC quick editor popup with image picker.*

#### Turning a Token

A token can face any direction, to show which way a creature is looking or a cart is pointing ([#89](https://github.com/CheekyChinchilla/CozyVTT/issues/89)):

- **Right-click the token** and choose **Rotate Left** or **Rotate Right** to turn it 45 degrees. The menu stays open, so press again to keep turning.
- **Select the token and press [ or ]** to turn it 45 degrees anticlockwise or clockwise, held or not.
- **For an exact angle,** open **Edit Token** and type it in **Facing**, in degrees clockwise: 0 is the picture as uploaded, 90 a quarter turn to the right. A full turn wraps round, so 405 becomes 45.

The token's picture turns, or its letter when it has no picture. Its rings, hit point bar and condition badges stay upright so they stay readable. The bar and the badges of a long picture turned on end are as wide as the picture is then, so they stay over it. A turned **Full Art** picture is what you point at: hover, click or tap it where you see it, also where it reaches over the squares beside the token. Everyone at the table sees the turn at once. Quick turns are sent one after another, so the token ends facing the way it was turned last; a turn the server refuses goes back to the facing it last stored, with a message saying why. A player can turn a token they control the same way, from its right-click menu or with **[** and **]**, whenever they can move it; while the session is paused or has ended, as with moving, they can't. Players who don't control an obscured token see it facing straight up, since which way it faces could give it away. **Duplicate Token**, **Move to Map…** and a campaign export keep the facing; a token placed from a token template starts facing up.

#### Changing a Token's Size

For a creature that is enlarged, or a size picked wrong when the token was made, open **Edit Token** and choose another under **Size**: **Small/Med** covers 1×1 squares, **Large** 2×2 and **Huge** 3×3. The choice is saved at once and everyone at the table sees it. It works for creatures, players' characters and objects, and only you can do it.

- **It grows up and to the right.** The square at the token's bottom left stays where it is. Near the top or right edge of the map, a token that would hang over is moved inside.
- **Nothing else moves.** A larger token can cover one standing beside it, so move either of them afterwards if you need to.
- **Sight and light follow the new middle.** A token sees, and is seen, from the middle of the squares it covers, so with dynamic lighting on, what its player can see may change a little. A token grown beside a wall may then see past it, because its middle can end up on the other side: check where it stands, and move it if it should not.
- **Only this token changes.** The creature or token template it came from keeps its own size, and so does every other token of the same character.

A token placed from a token template or the Creature Library can have a size of its own, up to 10×10. **Edit Token** then shows a fourth button, **Other**, with that size, so you can go back to it until you close the editor. A token larger than 10×10, left by an older version, shows its size there too, but once you choose another you cannot go back to it. A copy of such a token is made 10 on each side that is longer, and so is a template saved from it, or a token placed from a template or creature that large. A message gives the size it was made at.

On a [map with no grid](#maps-with-no-grid) the sizes are the same, counted in squares of the map's scale, and the token grows from its bottom left corner in the same way.

On a [hex map](#hex-maps) it stays where it stood as nearly as its new size allows, since a creature two hexes wide stands on a point between hexes. Choose a size it had before, and it goes back to exactly where it stood then, as long as it has not been moved in between and **Edit Token** has stayed open.

#### Changing a Token's Image

1. Right-click the token on the map and choose **Edit Token**
2. Click the token avatar (top-left of the editor) — a hover overlay with an image icon appears
3. The **Image Picker** opens, showing the token images you have access to: platform-wide assets, your own uploads, and assets from campaigns you're a member of, newest first. Type in its search box to find one by part of its name or a whole tag, or press **Load more** under the pictures for older ones
4. Select an image, or click **Upload** to upload a fresh asset
5. Click **None** to remove the image and revert to a colored-letter placeholder

The map updates immediately for everyone at the table — no one needs to refresh. This changes only that one token; to change the image every future placement uses, edit the creature template instead (see [Creature Token Images](#creature-token-images)).

A player's character carries a token picture of its own, on its sheet. When its player changes it, every token of that character follows in the campaigns they play in or run. Tokens left in a campaign where they are a spectator, or which they have left or been removed from, keep their picture. When you change it, with **Edit Character Sheet** from the roster's right-click menu, only the character's tokens on the maps of campaigns you run change; tokens it left in a campaign someone else runs keep their picture.

#### Saving an Image to a Creature Template

After setting a token's image, you can save it back to the creature template so every future placement of that creature uses the same image:

1. In the quick editor, below the token image, click **Save image to creature template**

**SRD creatures are read-only.** If the token is based on an SRD creature (imported from Open5e), CozyVTT will automatically create a custom duplicate of that creature for your campaign:

- You'll be prompted to **name the duplicate** (e.g., "Ancient Red Dragon (Fire Variant)"), then click **Create & Save Image**
- If a duplicate of that SRD creature already exists in your campaign, a warning appears asking if you want to create another
- The new custom creature gets the image, and the token is relinked to it
- Future placements from the Creature Library use the custom version with the image

### Rolling for NPC Tokens

Right-click an NPC token on the map (GM only), or its row in the initiative tracker, and choose **Roll...** to open the NPC roll picker. It surfaces every rollable option from the token's stat block, the attacks and actions first, as they are what a fight reaches for, then the rest:

- **Combat** — attack rolls (`+N to hit` parsed from action descriptions) and damage rolls (every `XdY+Z` expression extracted from each action)
- **Saving throws** — all six saves. A proficient save is marked ●, an expert one ◆
- **Skills** — the skills the stat block records a bonus for, each labelled with the ability it uses. Anything else is covered by the ability checks below
- **Ability checks** — STR, DEX, CON, INT, WIS, CHA (1d20 + ability modifier)

**The creature's game system** is the one its stat block was made for, and it decides the rolls and the roll mode the picker offers. A stat block you make in a campaign is that campaign's game system's, and editing a creature keeps the game system its stat block already names; a creature from **Import 5E SRD** is a 5E one in every campaign, so in a Horror d100 or Fantasy d20 campaign it still offers its 5E rolls with **Advantage** and **Disadvantage**. A stat block that names no game system is the campaign's, and 5E in a campaign with no game system. In a campaign of a game system your administrator installed, a creature is that game system's only when its stat block names it, as every creature made in its editor does; one that names no game system, made there before the game system described its creatures, is a 5E one, and so is a 5E creature from **Import 5E SRD**. One made for a game system that is not available here offers nothing to roll from its stat block, only the custom roll.

The picker also has a **Roll mode** list of **Normal**, **Advantage** and **Disadvantage** where the creature's game system has them, which rewrites the dice expression before rolling (`2d20kh1` / `2d20kl1`). A mode changes only a roll whose dice start with one d20, so never a damage roll, never a roll that counts successes, and never a roll of an installed game system that takes its number of dice or its die's size from the stat block. The list is the same from the map and from the initiative tracker:

| The creature's game system | **Roll mode** |
|---|---|
| 5E | **Normal**, **Advantage**, **Disadvantage** |
| Fantasy d20 | **Normal**, **Fortune**, **Misfortune** |
| Horror d100 | None |
| A game system your administrator installed | **Normal**, **Advantage**, **Disadvantage** where the game system allows advantage, once the table has loaded it; none otherwise |

**A number for one roll.** A game system your administrator installed can give its creatures a number that goes back after a roll, such as **Extra dice**. When one of the rolls listed uses it, the picker shows it above the rolls, under its name: a **−** button, its number in a box you can type in, and a **+** button. It starts at the number on the stat block, or at the game system's starting value where the stat block has none, and the dice shown beside each roll follow it, such as "Knead (3d6kh1)" after one **+** on a rating of 2. Once a roll that used it is made, it is back at the stat block's number. Nothing is saved: the stat block keeps its own number, which you change in its editor, and closing the picker lets the change go. The stat block in **Edit Token** shows the same control among its dice buttons; the Creature Library shows the plain number.

> **Rolling from a player's sheet.** You can roll from any player character's sheet, opened from the **Campaign Roster**, as its player can: a click rolls a stat, a right-click on an ability, a save, a skill or an attack (on a touch screen, press and hold it) offers **Normal**, **Advantage** and **Disadvantage** for that roll, and **Roll mode** in the sheet's header sets one of them for every such roll until you change it or close the sheet. It starts at **Normal** each time the sheet opens and is not saved. A Fantasy d20 sheet names them **Fortune** and **Misfortune**; a Horror d100 sheet has neither. The sheet of a game system your administrator installed has **Roll mode**, and no right-click menu, where the game system allows advantage, and a mode there changes only a roll whose dice start with one d20 and do not take their number or size from the sheet or count successes. The roll goes to the dice log under the character's name. A roll you make for a character of an installed game system sets back any number the game system resets after a roll, such as **Extra dice**, and saves the character, as the player's own roll does. You can change such a number with its **−** and **+** buttons on the sheet and in **Roll...**, as the player can, and a number the game system keeps for the GM alone is yours alone to change. See [Rolling from your sheet](PLAYER_GUIDE.md#rolling-from-your-sheet).

> **Tokens linked to a player's character** are the exception. They roll from the character sheet rather than from a stat block, so their menu offers the sheet's own **Roll...** and a **View Character Sheet** entry instead of the NPC picker. The menu has one **Roll...** entry. Both are offered only while the character is in this campaign: a token keeps its character after the character leaves, and then offers neither. A sheet that cannot be loaded says why. For a character of a game system your administrator installed, **Roll...** lists its sheet's rolls under the titles of the sheet's sections, each with its dice and the number it is held against, such as "Climb (1d100, target: 45)"; the dice log names the roll with its target, "Climb - target: 45", and you and the players compare the total with it, since CozyVTT doesn't mark a roll a success or a failure. A roll that needs a number the sheet doesn't have is left out. A roll of a section or field the game system keeps for the GM goes to you alone, as a secret roll, whether you roll it from the sheet or from **Roll...** and whatever map it is on, since its name and dice carry that part's numbers. See [The sheet of an installed game system](PLAYER_GUIDE.md#the-sheet-of-an-installed-game-system).

> **Spending a player's hit dice.** A 5E character's menu includes a **Hit Dice** section, and choosing one rolls a single die plus their Constitution and takes one off their pool — on *their* sheet, not a copy of it. That is deliberate, so you can cover a short rest for someone who isn't at the table, but it is a change to their character rather than just a roll. The hit points are not applied automatically; use the **+** on their roster card for the amount rolled.

> **Changing a character someone has open.** Hit points you change from the roster, and hit dice you spend, reach a sheet that player has open to read straight away. If they have it open in the editor, their next save is refused rather than putting the old values back. Their editor stays open, puts their own changes onto the new version, which keeps the hit points you set, and asks them to confirm before saving; where you both changed the same thing, they choose which to keep. The same goes the other way when you are editing a sheet the player changes, including one opened with **Edit Character Sheet** from the roster's right-click menu.

**What each system offers.** The rolls on the menu depend on the creature's game system, because not every system has something meaningful to compute from a stat block:

| System | Stat-block rolls |
|---|---|
| 5E | Full — abilities, saves, skills and combat, with bonuses derived from ability scores and Challenge Rating |
| Fantasy d20 | Full — using the modifiers printed on the stat block, with Fortitude/Reflex/Will saves |
| Horror d100 | Each characteristic at five times its value, under its roll's name, such as "Effort (STR×5, target: 60%)", and each skill the stat block lists at its value, such as "Spot - target: 45%": 1d100 rolls named as a Horror d100 character's are, and you compare the total with the target. Then the damage its actions write as dice, such as `1D8` or `1D6+1D4` as one roll. A damage bonus written in words, such as `+DB` or `+dm`, is not added: the stat block has no SIZ to work it out from, so roll it yourself |
| A game system your administrator installed | Where it describes its creatures, their rolls, as its characters' are: under the titles of the creature's sections, each with its dice and the number it is held against, such as "Grit (1d100, target: 60)", and a table row's several rolls one after another, each named by the roll and the row, such as "Attack: Adze (1d20 + 3)"; the dice log names the roll with its target. A roll that needs a number the stat block doesn't hold, or holds outside what the game system now allows, is left out. Nothing until the table has loaded the game system. One that does not describe its creatures: as 5E |

A token with no stat block says "No stat block on this token.", and a stat block with nothing in it to roll says "Nothing on this stat block can be rolled.". Either way, and with any stat block, there's a custom roll box at the bottom of the picker — type any valid dice expression (e.g. `3d8+2`) and an optional label, then click **Roll**. The result appears in the **Dice** panel for every player who is sent the token, with its name as context (e.g. *"Goblin: Scimitar Damage = 5"*); an obscured or hidden token, or one on the spirit layer, is named *Unknown creature* there. A roll from a token your players are not sent, such as a hidden one or one under fog of war, is a secret roll of yours (see [Fog and Tokens](#fog-and-tokens)).

While you can't see the **Dice** panel, because another tab is open or the session panel is hidden, a message gives you the result of each roll you make from the picker, such as "Scimitar Damage: 5". It ends with "(secret)" when only some of your players see the creature. A roll none of them is sent opens the **Secret Roll** window with its result instead of a message. A roll from the stat block in **Edit Token** always gives it, since the editor covers the panel: the message stands beside the editor, or on a phone or a tablet at the foot of the screen, where you can scroll the editor's last buttons clear of it.

On a computer the picker takes the keyboard's focus as it opens, keeps **Tab** inside it, closes on **Esc**, and gives the focus back to where it was, as a player's **Roll...** window does (see [Rolling from your sheet](PLAYER_GUIDE.md#rolling-from-your-sheet)).

*Screenshot pending — NPC roll picker with stat-block-derived options.*

### Roll History

The **Dice** tab keeps the rolls made in your campaign in a scrolling list, oldest at the top and newest at the bottom. It's stored on the server, so it survives a refresh, a navigation away and back, and a dropped connection — yours and your players'. Come back the next evening and last session's rolls are still there, initiative rolls included. An initiative roll for a token not every player has in their tracker (hidden, under fog of war, on the spirit layer, or on a map you have not switched to) is kept as a secret roll: you and whoever rolled it see it. So is any other roll you make from a token that not every player is sent. The players who do see the creature have your rolls for it too (see [Fog and Tokens](#fog-and-tokens)).

**What each person sees.** Players see the open rolls, their own secret ones, and yours for a creature they saw when others didn't. You see everything, including your players' secret rolls, marked as such — the same oversight you have live. That filtering happens on the server, so a player reloading the page never picks up a roll they weren't meant to see.

**Personal notes are the exception.** The **Notes** tab gives every member their own Markdown notes for the campaign, and those you cannot see — not through the interface, and not by any request the app will answer. It is the one place a player has that you have no window into, deliberately: unlike a secret roll, nothing about a player's private planning needs settling by you. You get the same tab for your own notes, equally private from them.

Your players are told this plainly now. The secret-roll checkbox used to read "only you can see", which was not true and set an expectation you could not keep; it reads "hidden from other players" instead, and the confirmation says your GM can still see it. Nobody is going to be surprised later that you were watching.

**Clearing it.** Only you can, using the **Clear** button (with a trash icon) at the top of the Dice panel, or on a phone under **More**, beside the expression, and confirming with **Clear History**. It empties the panel for everyone and stays empty when they reload. The rolls aren't destroyed — they're hidden from the panel from that point on, so a dispute about what someone rolled an hour ago is still settleable from the database. Ending a session does *not* clear history; if you want a clean slate, clear it yourself.

> **One exception.** While a session is **paused**, players' rolls from the **Dice** tab are worked out in their own browser and never sent to the server — that's deliberate, so a paused table can still fiddle with dice without it counting. Those rolls aren't in the history and won't survive a refresh. A roll from a character sheet, the roster or the map's **Roll...** menu still goes to the table as usual.

### Managing Token Visibility

Some tokens shouldn't be visible to players until the right moment. A token on the spirit layer is seen only by players in the spirit realm (see [The Spirit Layer](#the-spirit-layer)).

To hide a token from players entirely, right-click it on the map and choose **Hide from Players**, open **Edit Token** and choose the same, or click the eye beside it in the Token Roster. All three work for any token, whether it is a character, a creature or an object. A creature or an object can also be placed already hidden: tick **Hidden from players on placement** in the Token Manager, which is how you stage a monster in a room before the table knows it is there. A hidden token is never sent to players at all, so it cannot be found by pointing at its square or by reading the page, and it stops lending its sight to any player view or preview. **Show to Players** (**Reveal to Players** on the right-click menu) puts it back.

### Obscuring a Token's Identity

Sometimes the table should see that something is there without knowing what: a creature the party has not identified, a shape in the dark, an ally in disguise. Right-click the token and choose **Obscure Identity**, or use the same switch in **Edit Token**, the Token Roster or the Token Manager. Players who do not control the token then see a plain grey shape with a question mark where it stands, the hover card calls it an unknown creature, and so does its row in the initiative tracker. Its name, picture, conditions, hit points, disposition, facing, who controls it and what kind of token it is are not sent to their browsers at all, so nothing can be read from the page either. You keep seeing the token as it is, with a small **?** badge as a reminder, and **Preview Player View** shows you the shape the table sees. Rolls you make for it from its stat block, and its initiative roll, appear in the dice log as *Unknown creature*; the roll's label and dice still show, so when the attack's name would give the creature away, use a custom roll with a plain label. A roll a player makes from their character's sheet is headed with the character's name, with the player shown beside it as *(rolled by …)*, so obscuring a player's token hides the token, not the player or their character. **Reveal Identity** puts everything back.

Obscuring is a switch you set by hand. It does not follow the light, since the rules have no half-seen state between dim light (a creature is lightly obscured) and darkness (heavily obscured), and a player's own token is never obscured to them.

---

## The Creature Library

The Creature Library is your GM-side catalog of creature templates — stat blocks, images, and metadata ready to place on the map as NPC tokens.

### Opening the Creature Library

Click **Creature Library** (the skull icon) in the campaign header's GM toolbar to open the Creature Library panel. The toolbar's buttons are icons; point at one to see its name. The library shows all available creature templates: both **SRD creatures** (imported from Open5e) and **custom creatures** you've created for this campaign.

### SRD Creature Seeding

The first time you open the Creature Library on a new server, it may be empty. An administrator clicks **Import 5E SRD** to fetch the full 5E SRD bestiary from Open5e. This is a one-time operation that populates the library with hundreds of ready-to-use creatures, for every campaign on the server.

**Only an administrator can run the import**, because every campaign on the server shares what it adds. If you are a GM but not an administrator, the empty library says so instead of offering the button: ask your server's administrator to open the Creature Library in any campaign of theirs and import the creatures, and they appear in yours too.

- The button names the system it imports because it always seeds **5E** content, whatever system your campaign uses. It stays available in any campaign — a 5E stat block is a reasonable starting point for homebrew — but you'll be importing 5E monsters
- Seeding takes a few seconds, or a few minutes when Open5e is slow, and a progress indicator shows while it runs. If Open5e cannot be reached, or takes more than 15 seconds over a page, the import stops, says why, and adds nothing; try again later
- SRD creatures are **global** (shared across all campaigns on the instance) and **read-only**
- You can duplicate any SRD creature to create an editable custom version
- The button is offered only while no SRD creatures have been imported, so it disappears once they are in. An import that runs again adds no creature twice, and on a library seeded before CozyVTT 1.1.1 it fills in each SRD creature's hit points; custom creatures are never modified

### Browsing and Searching

The library supports:

- **Search** — Type in the search bar to filter by creature name
- **Source filter** — **SRD 5.1** for imported creatures, or **Custom / Homebrew** for your own
- **Challenge Rating filter** — Narrow down by CR. CR is a 5E rating, so the filter is offered in a 5E campaign and one with no game system; in a Fantasy d20 or Horror d100 campaign, or one on a game system your administrator installed with creatures of its own, it appears once **Game system filter** is set to **All game systems**
- **Game system filter** — Defaults to your campaign's own system, so a Horror d100 table isn't scrolling past the 5E SRD's 300 monsters. Switch it to **All game systems** to browse everything — useful when you want to adapt a stat block from another system. Creatures saved without a system recorded always appear, whichever way this is set. In a campaign on a game system your administrator installed, it's offered under that game system's short name once the table has loaded it
- **Pagination** — Results load in pages; scroll down and click **Load More** to fetch additional creatures

> **Library looks empty in a non-5E campaign?** Only 5E ships SRD content, and the library defaults to your campaign's system. The empty state offers a one-click switch to **All game systems**.

### Favorites

Star your most-used creatures for quick access. Click the **star icon** next to any creature in the library to favorite it. Favorites are stored **per-campaign, per-user** — your favorites in one campaign don't affect another.

Favorites appear in a collapsible **"Favorites"** section at the top of the Creature Library panel, above the main creature list. Expand it to see all your starred creatures with one click.

> **Note:** Favorites are per campaign — starring a creature in Campaign A does not star it in Campaign B.

### Placing Creatures on the Map

Click any creature in the library to expand its details, then click **Place on Map**. A new NPC token is created near the middle of what you are looking at, on a free square (see [Placing Tokens on the Map](#placing-tokens-on-the-map)), with:

- The creature's name, numbered if the map has a token of that name already
- Its stat block (viewable and editable in the quick editor)
- Its hit points, taken from the stat block's **HP Max** (creatures with no HP recorded start at 10 — adjust in the quick editor)
- Its HP bar **shown to players**; untick **Show HP bar to players** in Edit Token to keep its hit points secret
- Its image (if one has been associated)
- Default disposition from the template (hostile, friendly, or neutral)
- Size from the template, in grid squares
- Display mode from the template (pog, top-down, or full-art)

### Creating Custom Creatures

Click **Create Custom** at the top of the Creature Library to create a custom creature template. On a screen narrower than 1,024 pixels, such as a phone or most tablets held upright, or in a window too low to show the list and the form together, the form opens in place of the list, and **Back to the list** at its top, **Cancel** or saving takes you back to the list; on a bigger screen it opens under the list. **Edit** on a custom creature opens the same form. If you leave the form, or the page with your browser's Back, with something typed and not saved, it asks before discarding it; a reload asks too. Fill in:

- **Name** — Required
- **Stat Block** — The creature's combat stats (AC, speed, ability scores, attacks, etc.)
- **HP Max** — Hit points given to tokens placed from this creature
- **Challenge Rating** — Chosen from a list. Used for filtering, and in 5E it also sets the creature's proficiency bonus — see [Saving Throws and Skills](#saving-throws-and-skills) below
- **Saves & Skills** — Tick which ones the creature is proficient or expert in; the bonuses are worked out for you
- **Creature Type** — Optional (e.g., beast, undead, fiend)
- **Token Image** — Optional. Click **Browse Assets** to pick from token images already in your asset library, or **Upload New** to add one. See [Creature Token Images](#creature-token-images) below
- **Size**: How many squares its tokens cover: **Small/Med** (1×1, the default), **Large** (2×2) or **Huge** (3×3). A creature of any other size, such as a copy of a 4×4 SRD creature, shows it under a fourth button, **Other**
- **Disposition** — Hostile, friendly, or neutral
- **Display Mode**: How its tokens are drawn: **Pog** (the default), **Top-Down** or **Full Art** (see [Token Display Modes](#token-display-modes))

In a campaign on a game system your administrator installed that describes its own creatures, the form shows that game system's creature in place of the stat block boxes: see [Creatures of a game system your administrator installed](#creatures-of-a-game-system-your-administrator-installed). **Size**, **Disposition** and **Display Mode** are the same in every game system.

Custom creatures are scoped to your campaign and fully editable. **Delete** on a custom creature asks first, naming it; tokens already on a map keep their own copy of its stats. A custom creature belongs to the campaign: if the account that made it is deleted, it stays in the campaign's library, and whoever runs the campaign can still edit or delete it.

A stat block can hold up to 64 KB of text in all, about ten times the largest creature in the SRD (the Vampire). That is room for very long homebrew descriptions; a stat block over it is refused when you save it, with a message saying it is too large (64 KB maximum). If a very long stat block will not save, shorten its text and try again. Each box also stops at its own limit as you type:

| Box | Longest |
|---|---|
| Name, Creature Type, Speed, a trait's or action's name | 200 characters |
| Alignment | 100 characters |
| Damage Vulnerabilities, Resistances and Immunities, Condition Immunities, Senses, Languages | 500 characters each |
| A trait's or action's description, Notes | 5,000 characters |

Each list of traits, actions, bonus actions, reactions or legendary actions holds up to 50 entries. When the server refuses a creature or template for any other reason, the form shows that reason, naming the field it is about.

### Saving Throws and Skills

Rather than typing a number for each save and skill, you tick what the creature is
good at and CozyVTT works out the bonus. This applies everywhere a stat block is
edited: the Creature Library, the Token Template editor, and the quick editor on a
token already on the map.

**In 5E**, each row has two checkboxes:

- **P (Proficient)** — adds the creature's proficiency bonus
- **E (Expertise)** — doubles it. Available only once Proficient is ticked

The bonus shown beside each row is the total that gets rolled, and it is the
ability modifier plus whatever proficiency you've ticked. A commoner with Wisdom
14 who is proficient in Perception shows **+4** — +2 from Wisdom, +2 from
proficiency. Make her an expert and it becomes +6.

**Where the proficiency bonus comes from.** It's derived from Challenge Rating,
on exactly the same scale a player character's comes from level — a CR 7 monster
gets the same +3 a 7th-level character does. It's shown at the top of the section
with its source ("From CR 1/4"), and changing the CR or an ability score updates
every derived bonus immediately.

| Challenge Rating | Proficiency Bonus |
|---|---|
| 0 – 4 (including 1/8, 1/4, 1/2) | +2 |
| 5 – 8 | +3 |
| 9 – 12 | +4 |
| 13 – 16 | +5 |
| 17 – 20 | +6 |
| 21 – 24 | +7 |
| 25 – 28 | +8 |
| 29 – 30 | +9 |

**Overriding a value.** Homebrew doesn't always follow the table, and a few
published creatures don't either. Click the **pencil** on any row to type a value
directly; the **↺** button puts it back to the derived one. If an override is far
outside what the creature's abilities and CR could support, it's marked with a
warning triangle — the value is still saved, it's just flagged so a typo doesn't
pass unnoticed. You can also override the proficiency bonus itself.

**Existing creatures keep their numbers.** SRD creatures and anything you made
earlier are read, not rewritten. CozyVTT works backwards from the printed bonus to
show the right checkboxes — an SRD Goblin opens already showing Stealth as
expertise, still at its printed +6. Where a printed value doesn't fit the rules
(the Night Hag is one), it's kept exactly as published and shown as an override.
Change its Dexterity or CR and the bonuses it is proficient in follow: give that
Goblin Dexterity 16 and its Stealth becomes +7.

**Ability scores.** A creature's ability score can be from 0 to 30. A bigger
number stops at 30 when you leave the box, and a box you leave empty keeps the
score it had.

**In Fantasy d20** this section looks different, because that system works
differently: creature stat blocks print final modifiers rather than deriving them
from proficiency ranks. You'll see **Fortitude, Reflex and Will** instead of six
ability saves, a **Level** instead of a Challenge Rating, **Attribute Modifiers**
(Str +4, Dex -1) instead of ability scores, and you enter each modifier directly.
CozyVTT warns if a number looks far off for the creature's level, but never
changes it. The stat block then reads as that system prints one: its level, its
modifiers, and Fort, Ref and Will. A 5E creature used in a Fantasy d20 campaign
keeps its Challenge Rating, shown as CR.

**In Horror d100** nothing is worked out, because the rules have no
Challenge Rating or proficiency bonus. There's no Challenge Rating box, and a
rating a creature was given before 1.6.0 is kept but no longer shown. The six
score boxes are named as the stat block shows them (STR, DEX, CON, INT, POW and
CHA), and **Skills** takes each skill by name with the number the creature's
stat block prints. A characteristic can be from 0 to 999 and a skill up to 999,
enough for the largest creatures the rules describe. There's no box for SIZ or
EDU yet.

### Editing Custom Creatures

Click the **pencil icon** (Edit creature) next to any custom creature in the library to open it for editing. You can update any field — name, stat block, saving throws and skills, image, size, disposition, display mode, and all advanced stats (traits, actions, legendary actions, etc.). A new size or display mode is for the tokens you place from then on; tokens already on a map keep theirs.

SRD creatures cannot be edited directly. Duplicate them first, then edit the copy.

### Creatures of a game system your administrator installed

A game system your administrator installed may describe its own creatures. In a campaign on one that does, the Creature Library's form, the stat block in **Edit Token** and the stat block of a token template show that game system's creature instead of the 5E boxes:

| What you see | What it does |
|---|---|
| The game system's sections | Its boxes, tables and worked-out values, in its order and under its names. A worked-out value follows what you type and can't be typed over, and so does a table's worked-out column, in each row; it shows **—** while a value it needs is empty. A table you add rows to holds up to 50 rows |
| Hit points, under the game system's name for them | Worked out and shown, not typed, when the game system works them out or fixes them; they change as you type the numbers they come from, and show **—** while those numbers give none. Otherwise you type them. Tokens placed from the creature start with them, or with 10 when there are none |
| The lists the game system uses, under its titles (such as its attacks) | A name and a description each, up to 50 entries a list, as a trait or an action is |
| **Notes** | Up to 5,000 characters |

AC, speed, the six ability scores, Challenge Rating, creature type, alignment and the detail lines (senses, languages and the rest) aren't shown. Whatever a creature already held in them is kept.

- **A new creature** starts from the game system's starting numbers, and is saved as that game system's creature.
- **A creature of another game system keeps its own boxes.** A 5E creature from **Import 5E SRD**, or a duplicate of one, opens in the 5E boxes in any campaign and stays a 5E creature when you save it. A stat block that names no game system is edited as the campaign's.
- **After your administrator updates the game system**, a creature keeps every value the new version takes. A value it has no place for (a field taken away, a number outside what the field now takes, a choice no longer offered, a cell of a column taken away) is written at the end of the creature's notes under a line saying where it came from, such as "Values from version 1.0.0 that version 1.1.0 has no place for (2026-11-30):", under the name it had, such as "Grit: 150", a cell after the row it was in, such as "Knacks, Climb rigging: Value 75", and past the notes into further traits called "Values (part 2)" and on, numbered on from any an earlier update wrote; its box starts empty. Those traits show under **Traits** in the stat block and its editor even when the game system lists no traits, and so does any list a game system doesn't use that holds entries. Copy a value back into its box if it belongs there.
- **If you were editing a creature when the update came**, in the Creature Library, a token template or **Edit Token**, saving it doesn't write over what the update wrote: the editor says "The game system was updated, so this creature was reloaded and your change to its stat block was not saved.", shows the creature as the update left it, and lists what you had changed, under the names the boxes had, so you can copy it back where it still belongs; the list stays until you press **Dismiss** or close the editor. A new creature you were making in the Creature Library is redrawn on the new version instead: what you typed is kept where the new version has a place for it, anything it has no place for is listed, and **Create Creature** makes it on the new version. In **Edit Token**, a number still in its box is saved into the creature as the update left it when you leave the box. The same holds for an edit you start in the moment between the update and your map being read again.
- **If you place a creature or a token template on the map, or duplicate a token, from what your screen read before the update**, it isn't placed: the Creature Library or the token templates say "The game system was updated, so the list was refreshed. Place it again.", and a duplicate says "The game system was updated, so the map was read again. Duplicate the token again." Do it again: it goes on the map as the update left it. A Creature Library or token template list open when your screen hears of the update reads itself again. Hit points worked out from the creature's numbers show what the new version's formula comes to, and are stored the next time you change the creature; a token already on a map keeps its own. If the administrator goes back to the earlier version, the boxes come back empty and the values stay in the notes.
- **A number outside what the game system allows now**, which a creature saved at the moment of an update can still hold, is shown with what the box takes, and kept until you change it. A note at the top of the stat block lists each one; the creature can't be saved until you change them.
- **While the game system is loading**, a creature of it shows "Loading game system…" and can't be edited yet. A creature of a game system that isn't available to you, or of one that no longer describes creatures, says its stat block can't be edited here. (Removing a game system takes its creatures off it first: see [A game system your administrator removed](#a-game-system-your-administrator-removed).) Nothing is written over its numbers: in the Creature Library you can still change its name, picture, size, disposition and display mode, and its stat block is saved as it was.
- **Before the table has loaded the game system, and on one that doesn't describe creatures**, creatures are made and edited with the 5E boxes, as in a campaign with no game system.

Their rolls, their initiative and the stat block **Edit Token** shows when you're not editing follow the game system too: see [Rolling for NPC Tokens](#rolling-for-npc-tokens) and [Combat and Initiative](#combat-and-initiative).

### Creature Token Images

The **Token Image** field in the creature editor gives you two ways to set a picture:

- **Browse Assets** — opens a grid of the token images already available to you. Use the search box to filter by name, then click one to select it. Click it again to deselect.
- **Upload New** — adds a new image. The upload dialog opens pre-set to a **token** asset scoped to **this campaign**, which is what you usually want: everyone in the campaign can then use it, and it appears in Browse Assets from then on. You can change the type or scope in the dialog if you need to.

The grid only ever shows images you have access to: platform-wide assets, your own personal uploads, and assets belonging to campaigns you're a member of. Uploads are validated by their actual file contents rather than their file extension, so renaming a document to `.png` won't get it through.

*Screenshot pending — Creature editor with the token image picker expanded.*

Whatever you choose here becomes the default image for every token placed from that creature. To change the image on a single token that's already on the map without touching the template, use the quick editor instead — see [Changing a Token's Image](#changing-a-tokens-image).

### Duplicating SRD Creatures

To customize an SRD creature without modifying the original:

1. Click the creature in the library to expand it
2. Click **Duplicate**
3. A new custom copy is created with "(Custom)" appended to the name
4. Edit the duplicate freely — change stats, add an image, rename it

---

## Token Templates

Token templates let you save reusable token configurations — image, stats, HP, size, disposition, and more — so you can place them on any map without re-configuring each time.

### Opening the Token Template Library

Click **Token Templates** (the stamp icon) in the campaign header. The panel slides open from the left, like the Creature Library.

### Creating a Template

There are two ways to create a template:

1. **From the library** — Click **New Template** and fill in the form: name, image, type (NPC/player/object), disposition, display mode, size, HP, notes, and optional stat block. On a screen less than 1,024 pixels wide, or in a window too low for both, the form, and the one **Edit template** opens, take the list's place, as in the Creature Library: **Back to the list**, **Cancel** or saving takes you back. It too asks before discarding what you have not saved.
2. **From the map** — Right-click any token on the map and select **Save as Template**. This captures the token's current image, type, disposition, display mode, size, HP, notes, and stat block.

**Max HP** is the template's hit points. **Show HP Bar** only decides whether players see them, so a monster can have hit points with its bar hidden. Leave Max HP empty for something that has no hit points, such as a chest.

### Placing Templates on a Map

Expand a template in the library and click **Place on Map** to create a new token from the template on the current map, placed as under [Placing Tokens on the Map](#placing-tokens-on-the-map). The token inherits all of the template's properties.

### Editing and Deleting Templates

Expand a template and click the **pencil** (Edit template) to modify its properties, or **Delete** to remove it permanently. Delete asks first, naming the template.

**Save Changes** changes only what you edited. A template saved from a wounded token keeps its current hit points when you rename it, and changing Max HP keeps a full template full. Changing an NPC template to another type removes its stat block.

For **NPC-type templates**, the edit form includes the full stat block editor — AC, ability scores, saves, skills, traits, actions, bonus actions, reactions, and legendary actions — so you can build a complete monster once and reuse it across maps and campaigns. Saves and skills work exactly as they do in the Creature Library: tick what the creature is proficient in and the bonus is derived from its ability scores and Challenge Rating (see [Saving Throws and Skills](#saving-throws-and-skills)). The right-click NPC roll picker (see [Rolling for NPC Tokens](#rolling-for-npc-tokens)) reads from the same stat block, so a template with a well-filled-in action list gets clickable attack and damage rolls automatically.

### Copying Templates to Another Campaign

If you GM multiple campaigns, you can copy a template from one campaign to another. Expand the template, click **Copy**, and pick the target campaign from the list. A message at the top of the library names the campaign the copy went to, or says why it could not be made. You must have the GM role in both campaigns.

A template whose stat block is a creature of a game system your administrator installed stays that game system's creature only in a campaign on it. Copied to a campaign of another game system, or of none, its stat block names no game system, and its **Notes** gain a line naming that game system (such as `Game system: brine-and-bellows`) and its numbers as the stat block stored them (such as `grit: 60`), with what the notes' 5,000 characters cannot hold in further traits named **Values (part 2)** and on.

---

## Campaign Export & Import

Export your campaign as a portable `.cozyvtt` archive and import it on another CozyVTT instance — or use it as a backup.

### Exporting a Campaign

1. Open the campaign and click **Campaign Settings** (the gear icon)
2. In the **General** tab, scroll to the **Export Campaign** section
3. Optionally toggle **Include audio assets** (off by default to reduce file size). It adds the sound your atmosphere plays: the track of each time-of-day period and the ambient track
4. Click **Export Campaign**
5. In Chrome and Edge, choose where to save the file; the archive is written there as it arrives. Other browsers download it as they would any file, and save it once it has all arrived

A large campaign takes as long to export as your connection needs, up to three hours. Its maps, creatures and templates come first, and a connection too slow for them to arrive within five minutes ends the download. It keeps you signed in however long it takes. Signing out, or handing the GM seat on, before it is done ends the download too. When several people on the server export at once, you may be told that the server is busy with other exports, or a download that has taken long may end so that others get their turn: export again in a moment. An export that stops before all of it has arrived says so, and saves no file. Choose where to save within a minute or so: on a large campaign, the web proxy that comes with CozyVTT gives up on a download that nothing has taken for longer than that, and the export has to be started again.

**Size limit.** A campaign archive can hold up to **500 MB** of pictures, sound and campaign data, which is the most an import accepts. If the campaign's files add up to more, **Export Campaign** says so instead of making an archive no server could import. If leaving out audio would bring it under the limit, the message says so; otherwise remove maps or pictures the campaign no longer uses and export again. Each person can export 20 campaigns an hour, one at a time.

**What's included:**
- All maps (images, grid settings, wall segments, fog, lighting, and the drawings, those for you alone included)
- All tokens placed on maps
- Custom creatures and their stat blocks
- Token templates
- All associated asset files (map images, token images) that you can open yourself. Those in the campaign's own library and in your own **Personal** library go with their name, description and tags, so the Asset Library shows them in the imported campaign as it does here, and its search and tag chips find them as they did. A picture from another member's own library that the campaign uses, such as a player's token art, goes as its file alone, named after it in the imported campaign: what its owner called it stays theirs. A picture's or sound file's name over 255 characters, which versions of CozyVTT before 1.5.2 kept from an upload, goes shortened to 255 with its extension kept, as an upload shortens it today. A picture that has been deleted, or that someone uploaded to their own library and who has since left the campaign, is left out: the map or token that used it arrives without a picture, with everything else intact. Such a map shows "This map has no picture" until you choose one in **Edit Map**; a token without one is drawn as a plain marker until you choose one in **Edit Token**
- Campaign settings (name, description, game system, vibe settings, spirit layer, **Players may draw**)
- For a campaign on a game system your administrator installed, a copy of that game system's package as this server has it, from which the administrator of the server you take the archive to can install the same game system (see [Campaigns on an installed game system](#campaigns-on-an-installed-game-system))
- With **Include audio assets** ticked, the sound files the atmosphere uses, so each period and the ambient track play again in the imported campaign. Without it, the imported campaign's periods and ambient sound have no track, the import window says which, and you can choose new ones in the Atmosphere panel

**What's NOT included:**
- Character sheets (player privacy)
- Chat history
- Session records
- SRD creatures (they're re-imported on the target instance)
- User accounts or membership data
- A picture or sound file that is itself a symbolic link on the server; the backend log names it

### Importing a Campaign

1. From the **Dashboard**, click the **Import** button (next to Create Campaign)
2. Drop a `.cozyvtt` archive on the window, or click the drop area (or press Enter on it) to choose one
3. Review the preview: map count, creature count, token templates, asset count, and total size. The window reads these from the archive on your computer, so nothing is uploaded until you import
4. Optionally rename the campaign and toggle whether to import tokens
5. Click **Import Campaign**
6. Once complete, click **Open Campaign** to jump in

While **Importing campaign...** is showing, the window cannot be closed: Escape, a click outside it and the X do nothing, so you always see how the import ended. The window can be closed again once it says the import is complete or has failed.

An import that fails leaves nothing behind. In the rare case that the server could not clean up after itself, the window says so: the campaign is then among yours with pictures or sounds missing. Delete it under **Danger Zone** in its Campaign Settings and import the archive again.

An archive can be up to **500 MB**. Anyone with an account can import one, players included, and becomes the new campaign's GM. Each person can import 20 campaigns an hour, one at a time. If the import window says the archive is larger than the server accepts, the web proxy in front of the server has a lower size limit than CozyVTT's; whoever runs the server can raise it as the deployment guide describes.

The imported campaign is created fresh with new IDs — it does not interfere with any existing campaigns. You become the GM automatically.

An archive exported by an older version of CozyVTT imports into a newer one, with its game system and its drawings for the GM alone. It does not work the other way: 1.7.0 changed the names an archive gives the game systems and the GM, so 1.6.0 and older import an archive from 1.7.0 or later with no game system and without the drawings for the GM alone.

**What comes back as it was, what is shortened, and what is left out.** Everything in the archive is held to what CozyVTT itself can store, so whatever arrives can be opened, edited and saved again. When the import finishes, its window lists anything it had to change under **Changed to fit**, and anything it could not bring in under **Left out**, each with the reason. The map count it shows is the maps it made.

- **Kept as it was:** everything a campaign made in CozyVTT holds, up to the limits the app itself has: maps up to 500 by 500 squares with any grid size from 10 to 500, up to 1,000 tokens, 5,000 walls and doors and 200 lights on each map, and their fog. The Map Library lists the maps in the order the original did, and the campaign opens on the oldest.
- **Refused as a whole:** an archive of more than 1,000 files (one for each map and each picture or sound file), or with more than 10 MB of creatures, of token templates or of one map's data. Nothing is imported. Exporting checks the same limits and says when a campaign is over them, so a campaign that exports can be imported again.
- **Creatures and token templates past 2,000:** an archive carries up to 2,000 of each. Any after the first 2,000 are left out and listed under **Left out** as one line. Exporting a campaign with more than 2,000 custom creatures or token templates says so instead of saving an archive.
- **Shortened:** a map name over 200 characters, a token name over 200 characters, an asset's name over 200 characters or description over 1,000, token notes over 5,000 characters, and text or lists in a stat block longer than the creature editor allows (an action's description over 5,000 characters, say, or more than 50 actions). Older versions of CozyVTT stored some of these at any length, and an imported creature that kept them could not be placed on a map or saved.
- **Game system:** a campaign or creature whose game system this server does not know, from a hand-edited archive for example, is imported with none. A campaign on a game system your administrator installed is described under [Campaigns on an installed game system](#campaigns-on-an-installed-game-system).
- **A map's grid, unit and scale:** a map arrives with the grid, the unit of distance and the scale it was exported with, and its picture lies under the grid as it did. An archive from 1.9.0 or older holds none of this, so its maps arrive with squares and in feet, at the scale they had, with their pictures stretched across them. A hand-edited archive can hold a value CozyVTT cannot use. These do not keep the map out, and **Changed to fit** says which was changed:
  - A grid this server does not know becomes squares. The map's fog of war starts fully covered, since what you had revealed was on the other grid.
  - A unit this server does not know becomes feet. The number stays as it is: 1.5 of the unknown unit becomes 1.5 ft.
  - A decimal scale outside 0.1 to 1,000, or one that is not a number, is dropped, and the map takes the whole number stored beside it, in the same unit. An archive holds both for every map with a decimal scale, since older versions of CozyVTT read only the whole one: a map at 1.5 m a square also has a 2, and would arrive at 2 m.
  - A whole number that is not the one stored beside such a scale, as when only one of the two was changed by hand, is taken as the scale, and the decimal one is dropped: 1.5 with a 10 beside it arrives at 10.
  - The way its picture was lined up with its grid, when a number in it is outside what CozyVTT takes, is dropped, and the picture is stretched across the map. Its walls, lights and tokens stay on their squares. Its fog of war starts fully covered, since the squares you had revealed would show other parts of the picture.
- **Creatures of a game system your administrator installed:** a creature, token template or token whose stat block is that game system's keeps its numbers when the same game system is installed on this server and they fit it. When some fit, it keeps those and the game system, and only the rest are written into its **Notes** as below; when none fit, it keeps the game system with every number in its **Notes**, so it still opens in that game system's boxes. When the game system is not installed here, or the campaign is imported on another game system, its stat block arrives with no game system, its numbers are written into its **Notes** (under the names the archive's copy of the game system gives them, and as the archive stored them when it carries no copy), and what the notes' 5,000 characters cannot hold into further traits named **Values (part 2)** and on, and **Changed to fit** says so. A stat block names such a game system only in a campaign on it, and so does a creature in the library, which is otherwise imported with none, also listed.
- **Moved:** a token that hangs off the edge of its map is put inside it, and on a map with a square grid a token between squares is put on the nearest whole one.
- **Left out on its own:** a token that CozyVTT cannot store (one with no position, for example), and any tokens past the first 1,000 on a map or past what the tokens of one map may hold together (see [Adding Maps to Your Campaign](#adding-maps-to-your-campaign)). The rest of the map is imported. A stat block that cannot be stored even when shortened is left off its token or template, which are kept; a creature, which needs one, is left out.
- **Walls, doors and lights left behind:** a wall, door or light that CozyVTT cannot store, one more than 500 squares outside its map, and any past the first 5,000 walls and doors or the first 200 lights on a map are not imported. The rest of the map is. The window lists these under **Changed to fit**, as a note on the map they belonged to, and not under **Left out**.
- **Left out whole:** a map of more than 500 squares on a side, or with a grid size outside 10 to 500. So is a map whose whole-number scale is missing or outside 1 to 100, even when its decimal scale is a good one. **Left out** gives the reason; for the scale it is "Scale per square must be a whole number from 1 to 100". On the server the map came from, open **Edit Map**, make the map smaller or choose another **Grid Scale**, then export again and import that.
- **Files built too deeply:** a data file built far more deeply than any export writes, as a damaged or hand-made file can be, costs only what it holds. For a map, that map is left out; the creatures file leaves out every creature, and the token templates file every template, each listed under **Left out**. In the campaign's own files (its settings and the lists of what the archive holds) it stops the import, with a message naming the file.
- **Pictures and sound** that are missing from the archive, larger than an upload of their kind may be, or not a format the upload window accepts, are left out, and whatever used them arrives without them. So is a picture over the size and frame limits an upload has (see [Asset Types](USER_GUIDE.md#asset-types) in the User Guide), with the limit it is over as the reason.

An import either brings in the whole campaign or nothing at all. If it stops part-way, because the archive turns out to be damaged or the server runs into a problem of its own, no half-made campaign is left in your list and none of its pictures are left on the server. The window says what went wrong; when the problem was the server's, it says so and whoever runs the server can find the details in its log. Try again once that is sorted out.

### Campaigns on an installed game system

A campaign on a game system your administrator installed needs that game system on the server you import it to. Its archive carries a copy of the game system's package, which the import reads but never installs:

| The server you import to | What happens |
|---|---|
| Has the game system installed and enabled, the same version | The campaign, its creatures, token templates and tokens keep the game system, and nothing about it is listed |
| Has it installed and enabled, another version or another copy of the same version | The campaign is imported on the version this server has, and **Changed to fit** says so, such as *The campaign was exported with version 1.0.0 of its game system "harbour-tales", and this server has version 1.1.0, so it was imported on version 1.1.0.* A creature, token template or token keeps the numbers this version takes; any it does not, such as one for a part this version took away, go into its **Notes**, and past their 5,000 characters into traits named **Values (part 2)** and on, under the names the archive's version gave them. **Changed to fit** says so for each |
| Does not have it installed, or has it disabled | Nothing is imported: no campaign, picture or file is left. The message names the game system and its version, such as *This campaign is for the game system package "harbour-tales", version 1.0.0, which is not installed on this server or is disabled, so nothing was imported. An administrator can install it from this archive in the Admin Panel's Game Systems tab, or enable it there.* The **Import Campaign** window warns you as soon as you choose the archive, starting *Importing will be refused:*. Give your administrator the archive (see [Game systems](USER_GUIDE.md#game-systems-admins) in the User Guide), then import it again |
| Has it updated or disabled by an administrator while your import is being saved | Nothing is imported, and the window says *The campaign's game system was updated or disabled while the campaign was being imported, so nothing was imported. Try again.* Import the archive again |

An archive that names a game system without carrying a copy of it, such as one edited by hand, is checked by the game system's id alone. A copy the import cannot read, one larger than 1 MB, or a copy of another game system counts as no copy, and **Changed to fit** says so. Character sheets never go into an archive, so nothing on a player's sheet, the parts for the GM alone included, leaves the server this way.

### Security Notes

Imported archives are validated at multiple levels:
- File paths are sanitized to prevent directory traversal
- Each file inside the archive is unpacked a piece at a time and stopped as soon as it passes its limit, so a small archive that would unpack to gigabytes (a "zip bomb") is refused without harm. The limits are 10 MB for each of the campaign's data files, the upload limit of its kind for each picture or sound file (50 MB for a map picture unless your server's admin has changed it), and 500 MB for the whole archive. A picture or sound file over its limit is left out of the import; anything else over a limit stops the import with a message saying which
- An archive listing more than 1,000 files is refused before it is opened
- An archive with a file name longer than 1,024 bytes is refused before any file in it is read. An export from this version never writes one: a picture's name in the archive is its ID and its extension
- Each picture and sound file must be, by its content, a format the upload window accepts for its kind (a map picture is PNG, JPEG or WebP; a token picture PNG, JPEG, WebP or GIF; a sound file MP3, Ogg or WAV), and is stored as what it really is, whatever the archive calls it. Anything else is left out of the import
- All JSON data is validated against strict schemas with size limits, the same ones the app applies when you make or edit a map, token, creature or template. Data built more than 32 levels deep, or holding far more in one file than any export writes, leaves out the map holding it, or every creature or every template when it is in their file, and stops the import when it is in the campaign's own files
- New UUIDs are generated for all entities — nothing from the archive can reference existing data

---

## Managing Your Players

### Preparing Character Sheets Before Players Join

If your players are new to the system — or haven't accepted the invite yet — you can build sheets for them in advance and let them pick one up when they arrive.

Open **Character Templates** from the dashboard and click **New Template**, or build a character normally and use **Save as Template** in the editor. Either way the result is visible to everyone on your instance, and a player copies it with one click: they get a character of their own, fully theirs to edit, and your template is unchanged.

This is worth doing for a one-shot or a new group. Rather than talking four people through character creation at the table, publish four templates beforehand and let each player take one and rename it.

Templates are per game system, so a 5E template is only useful to a 5E character. See [Character Templates](USER_GUIDE.md#character-templates) in the user guide for the full details, including why a template's image has to be a global asset.

### Viewing the Roster

The Campaign Roster in the left sidebar gives you a real-time view of all players and their characters. During a session, you can see who's connected.

### Changing a member's role

1. Open **Campaign Settings** (the gear icon in the header) and its **Members** tab.
2. Beside the member, choose **Player** or **Spectator** in the role picker.

The change is saved as soon as you choose, and you are told so, as "Mara is now a spectator". If it is refused, for example because they have just left the campaign, the picker goes back to their role and the message says why.

**It takes effect at once**, even if they are in the session: their page changes its controls without a reload, and the map, the initiative order and the drawings are sent to them again as their new role sees them. A spectator watches: they see the map as a player with no token does, chat, whisper and ping, but cannot roll dice or initiative, move or edit tokens, draw, or edit a character (see **Spectators** under [Inviting Players](#inviting-players)). Their characters stay in the roster, and a token that names them stays theirs: they cannot move it while they are a spectator, and can again once they are a player.

The picker is beside everyone but you, the campaign's owner included. An owner you make a spectator keeps what owning the campaign gives them: **Owner Settings**, deleting the campaign and taking the GM seat back. The GM's own role does not change here: to step down, hand the seat on (see [Handing the game to someone else](#handing-the-game-to-someone-else)).

### Removing a Player

To remove a player from your campaign, open the **Members** tab of **Campaign Settings**, click the remove button (a person with a minus sign) beside them, and confirm with **Remove**. For a spectator the question is **Remove Spectator** and the message "Spectator removed from campaign". The keyboard focus then moves to the next member in the list (the one above when you removed the last), or to **Invite Player** when no other member can be changed.

**It takes effect at once**, even if they are in the session at that moment.
They stop being able to chat, roll or move anything, and stop seeing what the
rest of the table is doing, without waiting for them to close the page. Their
page says "You were removed from this campaign." and takes them to their
dashboard. Deleting a campaign does the same for everyone at its table, with
"This campaign was deleted."

**Their characters leave with them.** Each of their characters is taken out of
the campaign: it stays theirs, but you and the other players can no longer open
or edit its sheet, and nothing they change on it reaches your table. A token on
the map that was bound to one of those characters stays where it is and keeps
the picture it has, whatever picture they give the character later. Whether
someone at your table can see that picture depends on which campaign the
character was in when the picture was saved:

- **Your campaign:** the picture is in your campaign's library, and everyone at
  your table goes on seeing it.
- **No campaign:** it is the player's own file, which someone at your table can
  see only while they share a campaign with the player.
- **Another campaign:** it is that campaign's file, which someone at your table
  can see only while they share a campaign with the player, or are in that
  other campaign themselves.

So once the player is out, the token shows its placeholder on every screen that
can no longer see its picture. You can give it another in **Edit Token**.

**Their personal notes and saved rolls stay theirs.** Nothing they wrote in the
**Notes** tab or saved under **Saved** is deleted. They can still read it, and
download it, from their dashboard, and it is back in the campaign if you invite
them again. You still cannot see any of it. If you delete the campaign, their
notes and saved rolls for it are deleted with it, along with everyone else's.

**Players and spectators can also leave on their own**, with **Leave
Campaign** in their **Campaign Info** panel; you are not asked. Leaving does
what removing does: their characters leave with them, their notes and saved
rolls stay theirs, their page says "You left this campaign.", and the rest of
the table sees them go as after a removal. Their tokens stay where they are on
the map, and their entries in the initiative order stay, for you to keep or
remove. To have them back, invite them again.

Two people cannot be removed: whoever is currently the GM, and whoever owns the
campaign. If you were handed the GM seat by the owner, they stay at the table as
a player and you cannot remove them, so the remove button is not shown beside
them. Hand the seat back if you want to step away
(see [Handing the game to someone else](#handing-the-game-to-someone-else)).

### Horror d100: GM's Notes

A Horror d100 character's sheet has a **GM's Notes** box, on the **Story** tab of the sheet's editor, for you alone. Open it with **Edit Character Sheet** from the roster's right-click menu; the box says "Only you, as the GM, can see or change these." Only the GM of the campaign the character is in sees or changes the notes. The character's player and the rest of the table are never sent them, and a save by anyone else leaves them as they are.

The notes stay with your campaign. If the character is moved into another campaign, brought into one when its owner accepts an invitation, or copied, the notes are left behind, and a character in no campaign shows them to nobody. **Save as Template** leaves them behind too, since everyone on the instance can read a template, even when you are the one saving it. Notes written before version 1.5.2, including any a player typed into the box, are shown to the GM only.

**Original values.** A character made before version 1.7.0 was converted to the rebuilt sheet, and the bottom of its **Story** tab lists what it held before: the old characteristics, hit points, Sanity, Luck, MOV and every old skill value. You see it for every such character in your campaign, as its owner does, and nobody can change it, so it settles what a number was when a player asks. **Kept as written**, at its end, lists any value the rebuilt sheet had no place for, exactly as it was typed; the player or you can copy it to where it belongs. See [Horror d100](USER_GUIDE.md#horror-d100).

### An installed game system's parts for the GM

A game system your administrator installed can keep sections or fields of a character's sheet for the GM alone. You see them on every character in your campaign; its player and the rest of the table never do. As with GM's Notes, what you write there stays with your campaign: moving the character into another campaign, bringing it into one when its owner accepts an invitation, or copying it, leaves it behind. A number field kept for you starts at the value the game system gives it, on a new character whoever made it, and again when a character joins another campaign.

At the table, its hit points go by the game system's own word. A character's are named as its sheet names them, and a creature's by the game system's word for a creature's, wherever the table names them: the roster, the token's card and menu, the initiative order, **Edit Token**, the **Token Manager** and **Token Templates**. A game system that calls them Vigor offers **Temporary Vigor...**. Every creature on the campaign's table goes by that word, for you and for your players alike, even one whose stat block is of a game system CozyVTT ships; its stat block keeps its own labels. Where the game system gives no word, they are HP, as in the game systems CozyVTT ships.

### Values no longer on the sheet

When your administrator updates a game system they installed, a value a character holds that the new version has no place for, such as a field taken away or a number outside what the field now takes, moves to **Values no longer on the sheet**, at the foot of the character's sheet and of its editor. You see it for every character in your campaign, as its owner does, and nobody can change it. You and its owner can discard one with **Discard** beside its name, which asks first: a discarded value cannot be brought back. A value from a section or field the game system keeps for the GM is shown to you alone, marked **GM only**, only you can discard it, and it is left behind with the GM-only parts when the character moves into another campaign. When an update makes a part that was yours alone open to everyone, what you wrote there moves here as **GM only** and the part starts empty for the player too: copy back anything the player may read, or discard it. It never goes back into the opened part by itself. A part an update makes yours alone keeps what it holds, and from then on only you see it. Copy a value back into its box if it belongs there; if a later version gives the field back, the value goes back into it by itself while the field is empty. See [The sheet of an installed game system](PLAYER_GUIDE.md#the-sheet-of-an-installed-game-system).

### Character Assignment

Players assign their own characters to your campaign when they accept an invitation. If a player needs to swap characters (e.g., death, retirement, trying a new one), they can reassign from their Characters page, or you can coordinate with them.

### Sharing Rulebooks and Handouts

The **Campaign documents** button (the book icon to the right of the GM toolbar) opens the documents shared with this campaign. Every member sees it; what the GM sees in addition is the means to change it.

**Three ways to put a document in front of the table:**

- **Share existing** — pick one of your own documents, or a global one, from the list. It stays yours; sharing does not copy it, and if you edit it later the table reads the new version. Documents other people have shared with campaigns you play in are not on this list: reading one there does not make it yours to pass on.
- **Upload** — upload a PDF, text or Markdown file straight into the campaign. It belongs to the campaign from the start, so members can read it at once with no share step.
- **Write** — write a text or Markdown document on the spot, for a handout or the session's notes. Same as Upload: the campaign's own, readable immediately.

**Stop sharing** removes a shared document from the campaign and leaves the document itself untouched. The campaign's own documents (uploaded or written from here) have no share to remove. The bin button beside one deletes it, for everyone and for good, after asking; if something still uses the document, a second window says where and removes it only if you choose **Delete anyway**. It is also how to remove a document whose uploader has since deleted their account; such a document is listed as shared by "a deleted account".

A picture in the campaign's library, uploaded with **Campaign**, that you embed in a handout by its address as the User Guide shows, shows to every member of the campaign in that handout, even a map picture of a map the table is not on: sharing the handout is showing the picture. That holds for a handout you wrote or uploaded yourself, written in the campaign or shared with it from your own documents or the global ones, while you are the campaign's GM; a handout of another campaign of yours shared with this one does not show this one's pictures; after the GM seat is handed over, it holds for the new GM's handouts and no longer for yours. A picture in your **Personal** library is not shown this way, and nor is a global document someone else wrote. A document is read for its pictures when you upload, write or save it: only its first 1 MB, and its first 200 addresses, far more than a handout holds, so a picture named after those does not count. Take a picture out of the handout, or stop sharing it, and players see it only while the table is on a map using it again. A player sees the shared list and can read and open everything on it, and nothing else. They cannot share, unshare, or edit a document that is not theirs, and the server refuses those regardless of what the page offers. **Edit** shows in the reader only for someone who can edit that document: who can is who can delete it (see [Editing](USER_GUIDE.md#editing) in the user guide).

As the GM you can edit any of the campaign's own documents, whoever wrote them, for example a co-GM who has since left. A GM who hands the seat on and leaves the campaign can no longer edit the documents they wrote there. A document shared in from someone's own library stays theirs to edit.

**Keeping notes current.** Text and Markdown documents can be edited in place: open one and press **Edit**. This is the natural home for a running session log or a set of house rules that change as the campaign goes on, since the table always reads the latest text and you never re-upload. See [Documents](USER_GUIDE.md#documents) in the user guide for formats, sizes and what is and is not allowed.

---

## Running a Session

### Measuring and Area Templates

Two tools in the map toolbar help you work out what a spell or a move actually reaches. Both draw on your screen only — they aren't saved to the map, and nobody else sees what you're measuring.

**Your players have both tools too**, working the same way on their own screens, so a player can check their own spell's reach without asking you to measure it for them. The one difference is the ruler, below.

**Ruler** (the ruler icon): click a start point, then move the cursor to measure the distance between two squares, in the map's unit, using its scale and its diagonal rule: "15 ft (3 sq)", or "4.5 m (3 sq)" on a map at 1.5 m a square. On a map with no grid it measures the straight line from the exact point you clicked to the cursor, and shows the distance alone, such as "17 ft". On a hex map it counts hexes: "15 ft (3 hexes)". For a player there's nothing to click: their ruler always measures from their own token, and on a map with no grid from its middle. On a touch screen, tap the start, which shows as a dot, and then the end, and the line stays; the third tap starts again. Or put your finger on the start and slide it to the end. While the ruler is up a finger measures and does not move the map; use two fingers for that. While you hold a token you tapped, a tap puts it down, as it would with the ruler away. Press **Esc** to drop the start you clicked, and again to put the ruler away.

**AoE Shape** (the lightning icon): overlays a spell area on the map. Pick **Circle**, **Cone**, **Line** or **Cube**, set the size in the map's unit, and move the cursor to position it. The **Presets** are 2, 3, 4, 6 and 12 squares' worth: 10, 15, 20, 30 and 60 ft at 5 ft a square, or 3, 4.5, 6, 9 and 18 m at 1.5 m. The size starts at 4 squares' worth: 20 ft at 5 ft a square, 40 ft at 10 ft, 6 m at 1.5 m. The smallest size is one square's worth, or 5 ft on a map in feet with larger squares. A size can hold a decimal, typed with a point or a comma. Click the map to pin the shape in place; with a shape pinned, moving the cursor aims cone and line templates. Press **Esc** to drop the placement, and again to put the tool away.

**Aiming a cone or line.** Click the square the effect comes from, usually the caster's token, and that square becomes the pivot. Moving the cursor then swings the shape around it, and the point it starts from slides around that square's edge to follow: straight out the middle of an edge when you aim along a row or column, out the corner when you aim diagonally. It always leaves that square on the side you're aiming at. If the token is wider than one square or hex, click the one on that side, or the shape crosses the rest of the token. The pivot stays put however far you swing, so you can keep turning until you've found what the attack actually catches.

**Placing something away from the caster.** Some effects aren't measured from anyone — a wall of fire is a line you drop wherever you like within range. **Alt+click** places the shape freely: it ignores the grid and pins the origin exactly where you clicked, and the shape then turns about that point. Unticking **Snap to grid** in the AoE panel does the same for every click or tap until you tick it again, which is the way on a touch screen.

**On a map with no grid** every shape is placed that way: it goes exactly where you click, with no need for **Alt**, and **Snap to grid** is not offered. A circle or a cube is centred on that point, and a cone or a line starts there and turns about it. To aim one from a creature, click the edge of its token on the side it is aiming.

**On a hex map** a shape goes to the middle of the hex you click. A cone or a line leaves from that hex's edge and slides round it as you aim. A circle or a cube is centred on the hex. None of them follows the hexes' outlines, so judge a hex at the edge by how much of it is covered.

On a map of squares templates snap to the grid, so a shape covers whole squares rather than straddling them:

- **Cube** — always axis-aligned, covering exactly the squares it should. A 10 ft cube on a 5 ft grid covers 2×2 squares; a 15 ft cube covers 3×3. It doesn't rotate, because a tilted square can't line up with a square grid
- **Line** — starts at the edge of the square you pinned and is centred across its width, so a 20 ft × 5 ft line laid along a row or column covers exactly 4×1 squares. Widths that come to an *even* number of squares (10 ft on a 5 ft grid) sit half a square into the rows either side, because the line is centred on the square you pinned rather than on the line between two squares — Alt+click if you need one placed exactly
- **Cone** — its point sits on the edge of the square you pinned, so the cone leaves that square evenly. Its shape follows your campaign's system: in 5E it is as wide at its far end as it is long, and in Fantasy d20 it is a quarter circle. The spreading edges are at an angle, so they'll still cut across squares — that's the shape, not a bug. Judge affected squares by how much of each is covered, as you would at the table
- **Circle** — centred on the square under the cursor

> Sizes use the map's **Distance Unit** and **Grid Scale**, both in Edit Map, which start at 5 ft a square. If your templates look twice or half the size you expect, check those first. A spell written in feet has to be converted on a map in another unit: at 1.5 m a square, 20 ft is 4 squares, or 6 m.

### Drawing on the map

Draw is for marking up any map with a picture, and the whole table sees it live; to change a map's own picture, on a map you drew, use **Mapmaker** (see [Drawing a map](#drawing-a-map)). On a map with no picture, or one showing "Failed to load map image", **Draw** is not in the toolbar until the map has a picture again. Click **Draw** (the pencil, after **Ping** in the map's toolbar) to open the drawing tools at the top of your tool panels, with the pen chosen. What you draw shows on every screen that has the map, live as you draw it, and stays on the map until it is erased. Click **Draw** again, the **×** on the panel, or press **Esc** with nothing half-drawn to put the tools away.

| Tool | How |
|---|---|
| **Pen** | Drag to draw freehand. A click makes a dot. |
| **Line**, **Arrow** | Drag from one end to the other. An arrow's head is where you let go, and grows with the width. |
| **Rectangle**, **Ellipse** | Drag from one corner of the box to the other. |
| **Polygon** | Click or tap each corner, then the first corner again, or **Done** in the panel, to close it once it has three. **Cancel**, or **Esc**, drops it. |
| **Text label** | Click or tap where the label's top left corner goes, type up to 200 characters and press **Enter**. **Esc** drops it, and a click elsewhere on the map keeps it and starts another. Its letters are four times the width tall. |
| **Eraser** | Click or tap a drawing to erase it. |
| **Laser pointer** | Drag to point. Everyone sees the trail fade within 3 seconds of where you pointed; nothing is kept. With reduced motion turned on in your system the trail does not fade: it shows whole for 3 seconds, then goes. |

- **Colour**: one of the eight in the panel, or **Another colour** for any other.
- **Width**: from 1 to 64, in the map's own pixels, so a stroke grows and shrinks with the zoom like the map does.
- **Fill shapes**: fills a rectangle, an ellipse or a polygon with its colour, which the map shows through.
- **Snap to grid**: puts the ends of lines and arrows, and the corners of shapes and polygons, on the nearest corner or middle of a square, or on a hex map of a hex. It is not offered on a map with no grid.
- **Only I can see this**: the drawing is yours alone. On your screen it is dashed and faded, so you can tell it from what the table sees; it never reaches a player's browser, and it is left out of **Preview Player View**. The box is not offered with the laser pointer, which goes to everyone.

While the drawing tools are up a click draws: it picks up no token and opens no door. The right mouse button moves the map, and with a finger two fingers move and pinch it. One finger draws; for the eraser, the text label and the polygon a tap acts and a slide moves the map. A second finger, or **Esc**, drops a stroke you are drawing from every screen; the laser pointer's trail fades as it would.

Drawings are the topmost layer of the map: they show over the tokens, and over a player's fog and the dark of a lit map, so the table can plan over ground it cannot see yet ("we'll head this way"). A drawing for everyone shows to every player wherever it is; to keep a note from the players, tick **Only I can see this**. **Preview Player View** shows the drawings over its fog, as a player sees them, and none of yours alone.

Players can draw too, while **Players may draw** is on in Campaign Settings' **General** tab, except while the session is paused or has ended; a spectator cannot. The switch is on in every campaign until you turn it off. While a player may not draw, their **Draw** offers only the eraser and **Clear mine**, for drawings of their own on the map, and is gone when they have none. When you turn the switch off, a stroke a player is drawing fades from the other screens within about 4 seconds, and the drawings players made stay until erased. A player can erase only their own drawings, with the eraser or **Clear mine**, and you can erase anyone's. **Clear drawings** erases every drawing on the map, yours and the players', after asking. Under it, your **Draw** panel lists each other member with drawings on the map, with how many, as **Clear Mara's drawings (3)**: it erases that member's drawings alone, for everyone, after asking, and leaves everyone else's. Someone who has left the campaign is listed as **Clear the drawings of someone who has left**.

A map's drawing is shared out: your drawings, and every drawing for you alone, have room of their own, and the players' drawings share the rest, so one player cannot fill the map and stop you drawing. Each share holds 1,000 drawings, and 100,000 points between them, so that a map always fits in a campaign export. Past either, a new drawing is refused, "Your share of this map's drawing is full. Erase some first." for you and "The players' share of this map's drawing is full. Erase some first." for a player, and the stroke goes from the map. The drawings for everyone of someone who has left the GM's seat, or the campaign, count to the players' share; their drawings for the GM alone stay in yours, so the players' share holds only drawings the players can see. A pen stroke keeps only the points it needs to follow its line to within 2 pixels on screen. A campaign export carries every drawing, yours alone among them, and an import brings them back; a Universal VTT export does not carry drawings. When **Edit Map** changes a map's size or lines its grid up, its drawings move with the picture, as its walls do.

### Starting a Session

When your players are ready, click **Start Session** in the right sidebar's **Session** tab. This:

- Changes the campaign status to **Live** (green indicator in the header)
- Lets players move their tokens again if the last session had ended (a paused session is continued with **Resume Session**, below)
- Logs a system message in chat announcing the session has started
- Starts the timer beside the session number, which counts from the start, breaks included

**Start Session** is there only while no session is running or paused: a paused session is resumed or ended first, so each session has one start and one end.

*GIF pending — Starting a session and seeing the status change.*

### Pausing a Session

Need a break? Click **Pause Session**. This:

- Changes the campaign status to **Paused**
- Stops players moving and turning their tokens and drawing on the map; they can still erase their own drawings
- Shows players a banner above the map: *Session is paused. Token movement is disabled, and rolls from the Dice tab stay on your own screen.* A spectator's leaves out the rolls, as they have none

*Screenshot pending — Paused session indicator from player view.*

Click **Resume Session** when you're ready to continue. The same session carries on, and its timer still counts from when it started. Anything you change on the map during the break, such as tokens you hide, move or add, or a map you switch to, stays as you left it: the snapshot pausing takes is a record of where the break began, not something the app puts back.

### Ending a Session

Click **End Session** when the adventure is done for the night. The campaign becomes **Inactive**, so players cannot move tokens or draw until you start the next session. Nothing needs saving: token positions, fog, walls, lights, drawings, chat and the dice history are stored as you play, and a snapshot of the current map's tokens, the vibe and the spirit layer is kept with the session record as a note of where the night ended; nothing is ever restored from it. An initiative order is not part of that; it lasts only while the server is running, so end combat before you finish if you want a clean slate.

Untick **Save game state** in the dialog to take no new snapshot. If you paused during the session, the snapshot taken then stays with the record. An ended session cannot be resumed; the next game is a new session.

The dialog also offers a **Session Notes** box. Whatever you write there is kept with that session and shown to **everyone in the campaign** under **Session → Past Sessions**, newest first, with the date and how long you played. It is the recap your players read before the next game, so write it for them rather than as a private reminder — there is nowhere here that hides notes from the table.

Leaving it blank is fine; the session still appears in the list, marked as having no notes.

*Screenshot pending — End session confirmation dialog.*

### Editing or clearing a past session's notes

Under **Session → Past Sessions**, each entry has a **pencil** button that only
you can see. Click it to rewrite that session's notes, then the **tick** to save
or the **cross** to cancel. The notes of several sessions can be open at once, and
each keeps what you typed until you save or cancel it.

**To delete a recap entirely, clear the box and save.** The entry stays in the
list — it is a record that the session happened — but it goes back to reading
"No notes were written."

This exists for a specific reason. CozyVTT saved session notes long before
anything displayed them, so the first time you open Past Sessions you may find
recaps going back months that nobody has ever seen — including any you wrote as
private reminders to yourself, back when nothing showed them to anyone. Read
through them and clear anything you would rather the table did not see.

Notes are limited to 2,000 characters, the same as the box in the end-session
dialog.

### The Chat Panel (GM View)

As the GM, chat works the same as it does for players — type and hit Enter to send. Dice have their own **Dice** tab, where anyone can tick **Secret Roll** before rolling. A secret roll of yours is seen by you alone: players receive nothing, not even a notice that you rolled. A player's secret roll is hidden from the other players and shown to you, marked as secret.

This is perfect for behind-the-screen perception checks, wandering monster rolls, and dramatic reveals.

**Whispers.** Choose one member in the **To** list above the message box, or start a message with `/w` or `/whisper` and their name, and only the two of you see it (see [Whispering to one person](USER_GUIDE.md#whispering-to-one-person)). Your whispers keep the GM's shield, and players find you in a **GM** group of your own at the top of their **To** list, so nobody can pass for you by taking your name. Players can whisper to you and to each other, and a whisper between two players is theirs alone: you do not see it, live or in the chat history. Whispers are stored like all chat, so whoever runs the server can read them in its database and its backups. If someone uses whispers to harass another member, removing them from the campaign stops it at once (see [Removing a Player](#removing-a-player)).

*Screenshot pending — Secret dice roll option.*

### The Vibe Tracker

The **Vibe Tracker**, in the **Session** tab of the right sidebar, sets the time of day for the scene. A new campaign has four periods, dawn, day, dusk and night; click one to switch. Each period tints the whole map for everyone with its own colour filter, fading over a few seconds, and its name shows in the header. The gear beside the tracker opens the period editor, where you can rename periods, add or remove them, and set each one's colour and filter with sliders. Each period can also carry an **audio track**, picked from the same set the Atmosphere panel plays: switching to that period starts the track looping for everyone at the table, and switching to a period without one silences the table. Saving the period editor updates everyone's tracker at once. Edit the period in force and its new colour applies straight away, and a new track for it starts playing. Rename or delete the period in force and the vibe ends for everyone: the tint fades and its track stops, though a track you put on from the Atmosphere panel keeps playing. Pick a period to set the vibe again. Changing only the capitals of a name, such as dawn to Dawn, keeps that period in force. If the tracker has been switched off for the campaign, the panel says so in place of the periods, and saving the period editor turns it back on.

Switching the period as the story moves on, from a bright afternoon to a cold night on the road, sets the mood before you say a word.

*GIF pending — GM changing the vibe and player view updating.*

### Keyboard Shortcuts

Every key in the player guide's [Keyboard Shortcuts](PLAYER_GUIDE.md#keyboard-shortcuts) works for you too, on every token the map shows you. Press `?` on the map, or click **Keyboard shortcuts** (the keyboard icon in the header, beside **Campaign documents**), to see them all on screen. These are yours alone, for the walls (see [Selecting and Moving Walls](#selecting-and-moving-walls)) and their undo, and for **Mapmaker** (see [Drawing a map](#drawing-a-map)):

| Action | Shortcut |
|--------|---------|
| Nudge the selected walls one pixel | `Arrow keys` |
| Nudge the selected walls one square, or as far on any other map | `Shift + arrow keys` |
| Select every wall, in **Select** mode | `Ctrl + A` |
| Add a wall to the selection, or take it out | `Shift + click` |
| Delete the selected walls | `Delete` `Backspace` |
| Finish a wall line | `Double-click` |
| Undo the last wall change | `Ctrl + Z` |
| Redo a wall change | `Ctrl + Y` `Ctrl + Shift + Z` |
| Select part of the picture, while **Mapmaker** is on | `S` |
| Paint with the brush, while **Mapmaker** is on | `B` |
| Erase to the map's own colour, while **Mapmaker** is on | `E` |
| Paint a line, while **Mapmaker** is on | `L` |
| Paint a rectangle, while **Mapmaker** is on | `R` |
| Paint an ellipse, while **Mapmaker** is on | `O` |
| Paint a polygon, corner by corner, while **Mapmaker** is on | `G` |
| Paint a curve, bent by a second drag, while **Mapmaker** is on | `C` |
| Close a polygon or paint a curve as it is, while **Mapmaker** is on | `Enter` |
| Take a polygon's last corner back, while **Mapmaker** is on | `Backspace` |
| Paint a room, whose walls are added when it is saved, while **Mapmaker** is on | `M` |
| Paint a stamp into a square, while **Mapmaker** is on | `P` |
| Fill an area, while **Mapmaker** is on | `F` |
| Paint a line of text, while **Mapmaker** is on | `T` |
| Take a colour from the picture, while **Mapmaker** is on | `I` |
| Copy, cut or paste the selection, while **Mapmaker** is on | `Ctrl + C` `Ctrl + X` `Ctrl + V` |
| Select the whole picture, while **Mapmaker** is on | `Ctrl + A` |
| Erase the selection to the map's own colour, while **Mapmaker** is on | `Delete` `Backspace` |
| Put the selection down, while **Mapmaker** is on | `Enter` |
| Keep a painted line to 15 degree steps | `Shift + drag` |
| Make the brush narrower or wider, while **Mapmaker** is on | `[` `]` |
| Undo the last change to the picture, while **Mapmaker** is on | `Ctrl + Z` |
| Redo a change to the picture, while **Mapmaker** is on | `Ctrl + Y` `Ctrl + Shift + Z` |

On a Mac, use **Cmd** where it says Ctrl. The arrows go to the walls only while the **Select** wall tool holds some; otherwise they move the selected token. While **Mapmaker** is on, `[` and `]` change the brush's width and turn no token, `Ctrl + Z` undoes a stroke and no wall change, the arrows do nothing, and `Delete` and `Backspace` act only on Mapmaker's selection or the polygon you are painting, never on a token or a wall.

### On a touch screen

On a tablet, everything the player guide's [On a touch screen](PLAYER_GUIDE.md#on-a-touch-screen) describes works for you, on every token. And:

| To | Do this |
|---|---|
| Open a token's menu, for **Edit Token**, **Hide from Players** and the rest | Press and hold the token for half a second. It is the menu a right-click opens there, item for item. |
| Lock or unlock a door | Press and hold the door for its menu. A tap opens or closes it, as a click does. |
| Put a character on the map | Drag it by the grip at the start of its row in the **Campaign Roster**, or press and hold the row and choose **Add to Map**. |
| Reorder the initiative tracker | Drag a combatant by the grip at the left of its row, or tap the up and down arrows on its row to move it one place. |
| Put the tool panels back in their corner | Tap **Reset position** on the bar above them, there once you have moved them. |
| Paint a map you drew | One finger paints and a tap makes a dot; two fingers move and zoom the map, and a second finger landing while you paint drops that stroke. A stylus paints as a finger does. See [Drawing a map](#drawing-a-map). |
| Use a wall, fog or light tool, or **Draw** | Your finger is the mouse (see [The Wall Drawing Tool](#the-wall-drawing-tool) and [Drawing on the map](#drawing-on-the-map)). While one of these tools is up, holding a finger still opens no menu and pings nothing, so you can rest it on a wall's end and then drag, and a double tap pings nothing either. To finish a wall line, tap **Done** in the Walls panel. Put the tool away to open a menu by holding, or to ping by a double tap. |

A stylus never opens a menu by holding; use a finger.

### On a phone

On a phone, on most tablets held upright and in a browser window narrower than 1,024 pixels, the campaign page has its compact layout: the map across the screen, a bar of buttons along the bottom and everything else in sheets that rise over the map (see [The campaign page on a phone or tablet](USER_GUIDE.md#the-campaign-page-on-a-phone-or-tablet)). Your tools are all there:

| On the desktop | On a phone |
|---|---|
| **Owner Settings**, for the owner once someone else is the GM | **More**, under **Owner**: **Owner Settings** |
| The header's GM toolbar: **Map Library**, **Token Manager**, **Creature Library**, **Token Templates**, **Spirit Layer**, **Atmosphere**, **Campaign Settings** | **More**, under **GM tools**. Each opens the same panel, which fills the screen; the phone's **Back** closes it |
| **Campaign documents**, **Keyboard shortcuts** | **More**: **Documents**, **Shortcuts** |
| The **Session** tab (session controls, the vibe, past sessions) and **Notes** | **More**: **Session**, **Notes** |
| The left column: **Campaign Info**, the **Campaign Roster**, the **Token Roster** | **Party** |
| The **Fog of War**, **Walls** and **Lights** panels at the top right of the map | The map's **More**, then **Show tools**. The panels show at the top right, folded, as on the desktop; **Hide tools**, in the map's **More** or on the bar above the panels, puts them away and puts down the tool you had up |
| The spirit tokens button in the map's toolbar | The map's **More**: **Show spirit tokens** |
| **Draw** | **Draw**, in the map's toolbar: its tools open in a strip across the foot of the map, with the map above it to draw on. **Clear…** offers every drawing or one member's, and asks before it clears |
| **Mapmaker**, and its panel | The map's **More**: **Mapmaker** (**Put Mapmaker away** while it is on). Its tools open in a strip across the foot of the map, with the map above it to paint on: **Undo**, **Redo**, **Save** and **Done** at its top, the tools in a row that scrolls sideways (an end with more past it fades out under an arrow), the button with the two colours and, for example, **Black, 6 px** on it (a screen reader calls it **Colour and width**), which opens the two colours, the palette and the width over the strip (`Esc` or a tap elsewhere closes it), and **Download picture**. On a phone on its side the tools sit beside **Mapmaker** at the strip's top. Every control is at least 44 pixels |
| **Preview Player View** | Stays on the map, at its bottom right, so the way back is always in sight |
| The banner over a map you are preparing | The same, across the top of the map: on a phone upright its words take one row and **Back to the table**, **Bring everyone here** and **What reaches the table?** the next; on a phone on its side it is one row, with the buttons reading **Back**, **Bring everyone** and an info button. The phone's **Back** goes back to the table |

A token's menu, a door's and a character's open as a list from the bottom of the screen, item for item the menus a right-click opens on the desktop. To put a character on the map, press and hold it in **Party**'s roster and choose **Add to Map**. Turning a tablet between upright and sideways keeps everything as it was, **Preview Player View** and **Mapmaker** with what you have painted included, so a tablet propped up for the table stays in the players' view.

---

## Combat and Initiative

### Starting the Initiative Tracker

The **Initiative** tab in the right sidebar is always there, for you and your players. Add the combatants (below), roll or set their initiative, then click **Start Combat**: round one begins with the first combatant in the order. Players see each combatant in their own tracker as you add it, apart from creatures you have hidden, ones under fog of war, ones on a map you have not switched to, and ones on the other plane from the player (see [The Spirit Layer](#the-spirit-layer)).

*Screenshot pending — Initiative tracker with active combat.*

### Adding Combatants

Combatants are the tokens already on your map — you don't type names in by hand. There are two ways to add one:

- Click **Add Combatant** in the Initiative tab and pick a token from the list. It lists only tokens players can see, so add a hidden creature the second way.
- Right-click a token on the map and choose **Add to Initiative**.

Each combatant shows its token's name, portrait and HP, and follows the token: change any of them on the token and every tracker updates. A player sees a creature's HP there only when its **Show HP bar** is on or they control the token (a character's token carries no HP of its own, so a player's own hit points stay on the sheet and roster card), and never sees a hidden creature listed at all, nor one under fog of war, nor one standing on a map you have not switched to, nor one on the other plane from them, so an ambusher you add to the order before revealing it stays your secret; rolling its initiative shows in your Dice panel alone. Reveal the square it stands on, or show the token, and it takes its place in their order. Their own token is always listed for them, unless you hide it. A creature that is merely out of a player's sight in the dark is still listed, so hide a token to keep it out of the order. A combatant joins with its token's details but **not an initiative value** — a combatant joins the order showing **—** until something rolls for it. Joining the fight and having a place in it are separate steps, so a token added to tonight's fight never arrives carrying last week's result. Set a value by clicking the dash beside a combatant, or use the dice button on the row to roll one.

**Players can roll their own.** Once you've added a player's token, a dice button appears for them too — but only on their own row, and only for a token they control. They can also right-click their token on the map and pick **Roll Initiative** from the **Roll...** menu. Either way it lands in your turn order and the roll shows in the **Dice** panel. Whoever rolled, you included, gets a message with the token's name and its number while neither is in view. They roll once, and only before you click **Start Combat**; a second roll is refused, and once combat has started the option is gone for them, so only you can change their initiative. Removing their token from the order and adding it again lets them roll again.

You keep everything else: only you decide who is in the fight, drag the order around, type a value in by hand, advance the turn, or end combat. You can still roll for any combatant, players included — useful when someone is away from the keyboard as the fight starts. A player who isn't in the tracker yet has nothing to roll: the option doesn't appear until you add them.

**What gets rolled follows the game system**, worked out from the combatant's sheet or stat block rather than being a plain d20:

| System | Initiative |
|---|---|
| **5E** | `d20 +` Dexterity modifier, plus the sheet's **other bonus** box (a feat's +5, Jack of All Trades, and so on); two d20s keeping the higher when the sheet's **Advantage on initiative** box is ticked |
| **Fantasy d20** | `d20 +` the stat named by the sheet's **Uses:** dropdown — Perception by default, Stealth when someone is sneaking |
| **Horror d100** | **No roll.** Characters are ranked in DEX order, so the control reads **Set Initiative** and takes their DEX. Nothing appears in the dice log, because no dice were thrown |
| **A game system your administrator installed** | What the game system says: a roll with the numbers from the character's sheet in it, such as `1d10 + 6`, or a number from the sheet with no roll, where the control reads **Set Initiative** and nothing appears in the dice log. A game system that says neither rolls a plain d20 |

Two things worth knowing. **In Horror d100**, whatever moves a character's place for one round, such as a spell, which is cast one place later for each of its levels, depends on the round rather than the character, so click the value and type it in when it applies. And a 5E character with **Advantage on initiative** ticked rolls two d20s and keeps the higher, unless their sheet shows a level of exhaustion or the **Poisoned** condition, which cancel it ([Rolling Your Own Initiative](PLAYER_GUIDE.md#rolling-your-own-initiative)). A condition you mark on their token doesn't count, so type the value in by hand when one should.

**A creature's initiative** follows the game system its stat block was made for (see [Rolling for NPC Tokens](#rolling-for-npc-tokens)), as long as that system counts on the campaign's scale. Horror d100 ranks by DEX, up to 99; the other systems, a game system your administrator installed among them, roll about a d20.

| The creature | Its initiative |
|---|---|
| Any creature, in a campaign with no game system | A plain d20 |
| A creature of a system on another scale than the campaign's: a Horror d100 creature outside a Horror d100 campaign, or any other creature in one | A plain d20 |
| A creature of a system on the campaign's scale | That system's rule: a 5E creature rolls `d20 +` its Dexterity modifier in a 5E or Fantasy d20 campaign or one of a game system your administrator installed; a Horror d100 creature in a Horror d100 campaign takes its DEX, and nothing appears in the dice log |
| A creature of a game system your administrator installed, in a campaign of that game system | What the game system says for its creatures, from the numbers on its stat block: a roll such as `1d10 + 6`, or a number with no roll |
| The same creature in a campaign of any other game system | A plain d20 |

A creature whose stat block names no game system counts as the campaign's, and as a 5E one in a campaign of a game system your administrator installed. A plain d20 is also rolled for a Fantasy d20 creature, for one whose game system gives no rule for creatures or is not available here, for one missing the number its rule needs (such as its DEX), and for a token with no sheet or stat block.

Since values are saved on the token, you can always click a number and correct it, whatever produced it.

*GIF pending — Adding combatants and setting initiative order.*

### Managing Turn Order

Combatants are sorted by initiative automatically. You can drag and drop to reorder if there are ties or special circumstances; on a touch screen, drag a combatant by the grip at the left of its row, since holding the rest of the row opens its menu, or tap the up and down arrows beside its dice button, which move it one place, as the arrow keys below do. A browser that cannot drag by touch still has the arrows.

To reorder from the keyboard:

1. Press **Tab** until the grip at the left of a combatant's row has the focus (a screen reader calls it **Move** and the combatant's name). While one of that row's buttons has the keyboard focus, an up and a down arrow show over the combatant's picture. A click with the mouse does not show them.
2. Press the **Up** or **Down** arrow key to move that combatant one place. The focus stays on the grip, so press again to move further; a screen reader says the new place, such as "Goblin moved to 3 of 5".
3. Or press **Tab** once more for the up arrow, or twice for the down arrow, and press **Enter** or **Space**. The focus stays on that arrow, in the combatant's new place, or goes to the grip once the combatant reaches the top or the bottom. The first combatant's up arrow and the last one's down arrow are off, and **Tab** passes over them.

A screen reader calls a row's dice button **Roll initiative for** and the combatant's name, and its bin **Remove** and the combatant's name **from initiative**.

To change a value from the keyboard, Tab to the number, press **Enter**, type the new value and press **Enter** again (**Escape** leaves it as it was).

Click **Next Turn** to advance to the next combatant in the order.

The active combatant is highlighted in two places, for everyone at the table:

- **In the tracker** — the row is tinted and marked with *"[Name]'s turn"*.
- **On the map** — a pulsing gold ring is drawn around the acting token. This is the quickest way to tell which of five identical goblins is up.

The ring uses a gold band edged in black so it stays visible over any map image, light or dark. It follows the normal visibility rules: if a token is hidden from players or sitting in unexplored fog, players see no ring — so an ambusher waiting in the dark stays secret even when their turn comes around. You'll still see the ring on your own screen.

**When a creature your players are not shown has the turn**, one that is **hidden** or under fog of war, their tracker shows nobody's turn and stays on the round of the last turn they were shown, until you click **Next Turn** to someone they are shown. A pause like that tells them that something is acting and between whom it comes in the order, so roughly what it rolled; pauses in two places tell them there is more than one. It doesn't say what it is or where. While nobody in the fight is someone they are shown, their tracker shows no fight at all. Reveal the creature on its turn and it appears in their order with the turn marked and the fight's real round, so they can tell how long a fight they were not shown has been going. Your own tracker always shows everyone, and **Next Turn** goes through every combatant.

Players who have the operating system's *reduce motion* setting turned on get the same ring without the pulse.

### Finding a Combatant on the Map

Turn order and map don't always line up in your head — especially with a row of identical monsters. Hover to connect the two:

- **Hover a row in the tracker** → that token lights up on the map: a thin white ring and a slight brightening. It's quieter than the gold turn ring, and a token can show both at once.
- **Hover a token on the map** → its row in the tracker tints to match.

This works for players too, and it's read-only — hovering never selects, moves or changes anything. Like the turn ring, it respects visibility: hovering the row of a hidden or fogged creature lights it up on your screen but not on your players'.

### A Combatant's Sheet and Rolls

You can roll for a combatant, or look something up on their sheet, straight from the tracker, without finding their token on the map ([#90](https://github.com/CheekyChinchilla/CozyVTT/issues/90)):

- **Click or tap a combatant's name, or right-click its row,** for the same sheet and roll choices as right-clicking their token on the map: **View Character Sheet** for a player's character, and **Roll...**, which opens the character's rolls or, for a creature, the rolls from its stat block. On a touch screen you can also press and hold the row. The menu opens under the name.
- **Double-click a player character's row** to open their sheet at once; on the name, the menu its first click opened closes as the sheet opens. Double-clicking a creature does nothing.
- **From the keyboard**, press **Tab** until the combatant's name has the focus and press **Enter**, the menu key or **Shift+F10** to open the same menu. The arrow keys go through it, and **Esc** closes it.

**View Character Sheet** works whatever map a combatant's token is on: one on a map you are preparing, or one at the table while you prepare another. **Roll...** needs the token itself, so it is offered only for a combatant on the map on your screen; switch to its map, or open it to prepare, to roll for it. Rolls for a combatant on a map the table is not on, from **Roll...** or from its sheet, go to you alone. Players get the same menu: the sheet of any character whose token their map shows them, and rolls for their own character. On a map with lighting, a character out of a player's sight is listed in their tracker with no sheet to open, so the order never tells them who a combatant is before the map does.

### Pinging a Location

Click the map, put the cursor where you mean and press **Tab**. A dot with radiating rings appears there for everyone, in your colour with your name beside it — far quicker than describing a spot out loud.

- The cursor has to be over the map's picture; Tab does nothing over the sidebar, the chat or the empty space around the map.
- Tab pings only once you have clicked the map. While you type, or with a button or a panel divider focused, Tab moves between controls as usual, and **Shift+Tab** leaves the map.
- Everyone can ping, and each person's colour is assigned automatically and stays consistent.
- Pings are drawn above dynamic lighting on purpose, so you can point into an unlit area and players will still see the mark — pointing at somewhere dark is exactly when you need it. Note this means a ping does **not** respect fog: it marks a spot, so don't use it to gesture at something your players aren't meant to know about yet.
- Rapid repeat pings are rate-limited server-side and quietly dropped.

Without a keyboard, click or tap **Ping** in the map's toolbar, then the spot. On a touch screen you can also tap an empty part of the map twice, quickly, while no tool is up, or press and hold it for half a second; a press and hold on a token or a door opens its menu instead (see [On a touch screen](#on-a-touch-screen)). Two taps on a token pick it up and put it back, as they always have, and ping nothing, so to point at a token use **Ping** or **Tab**. The player guide's [Pointing at the Map](PLAYER_GUIDE.md#pointing-at-the-map) has the double tap in full.

### Updating HP

Change a creature's hit points on its token, in **Edit Token** or the quick editor, and the tracker follows: everyone who is allowed to see that creature's HP sees the new value at once. The same goes for its name and portrait, and for hiding it, which takes it out of the players' trackers until you reveal it again.

### Removing Combatants

Click the remove button next to any combatant to pull them from the tracker (when they flee, are defeated, or the situation changes). Their number is cleared from their token too.

### Ending Combat

Click **End combat** (the circled ✕ beside **Next Turn**) and confirm with **End Combat**. The order is cleared for everyone, and so is each combatant's number on its token (the **Initiative** box in the quick editor); the next fight starts from an empty order as you add combatants to it.

---

## Fog of War

Fog of war covers your map and lets you reveal it a piece at a time, so players discover a dungeon room by room instead of seeing the whole floor plan at once. You control it by hand — nothing is revealed until you say so.

**Under fog, players' screens show nothing at all**: not the map artwork, not the tokens standing there, not the walls, doors or light glows. The one exception is a player's own token, which is always drawn wherever it stands. You see fogged areas as a translucent tint instead, so you can keep working under it. A token under fog stays out of their browsers too, with dynamic lighting or without, and a creature there is not in their initiative tracker. So does a light whose glow they would see only under fog. The rest is sent, and only not drawn. [What players' browsers receive](#what-players-browsers-receive) below says exactly what reaches them.

> 💡 **Fog of war and dynamic lighting are two different things.** Fog is manual: you decide what has been revealed, and it stays revealed. Dynamic lighting (the next section) is automatic and depends on where each character is standing and what walls block their view. You can use either on its own, or both together.

### Turning Fog On or Off

Fog is a per-map setting, and **a new map starts with it off**. Tick **Fog of war on this map** at the top of the **Fog of War** panel, or the **Fog of War** box in **Edit Map**, to turn it on; the map is fully covered until you reveal something. Untick it to switch fog off for that map: players see the whole map at once (dynamic lighting, if on, still applies). What you had revealed is kept, so turning fog back on shows the same areas as before.

Maps made before this setting existed have fog on, exactly as they always did.

### Revealing and Hiding

Open the **Fog of War** panel, one of the GM tool panels stacked at the top right of the map, below the toolbar where the toolbar reaches that corner (each starts folded; click its title to open it, or Tab to the title and press Enter or Space, and drag the bar above them to move the stack anywhere on the map, with a finger too on a tablet; double-click the bar, or click **Reset position** on it once the stack has moved, to put it back in the corner. The stack stays on the map when the window or the side panels change its size, and a stack taller than the room left scrolls, stopping above **Preview Player View**), then pick a mode:

- **Reveal** — drag a box over the map to show that area to players
- **Hide** — drag a box to cover an area back up

**Drag a box over the area you want.** The selection snaps to whole grid squares as you drag, and the size is shown in the middle of the box as you go — so you can drag exactly `4 × 7` and get exactly those 28 squares. Release to apply.

To toggle a single square, just click it without dragging. Before you start a drag, the square under your cursor is outlined, so you always know which one a click would take.

*GIF pending — Dragging a fog reveal box across a corridor.*

Some details worth knowing:

- **Drag in any direction.** Right-to-left and bottom-to-top work exactly like dragging forward.
- **Cancel a drag** with **Esc**, or by right-dragging (which pans the map instead). On a touch screen, put a second finger down: the box is dropped and the two fingers zoom the map. None of these reveals anything. With no box being dragged, **Esc** puts the tool away.
- **Dragging off the edge is fine** — the box clamps to the map.
- Only the GM sees the fog controls and the selection box. Players just see areas appear.
- **On a map with no grid or with hexes** you still reveal and hide whole squares, of the map's scale. The square under your cursor is outlined as on any map.

### Revealing or Hiding Everything

The panel's **Reveal all** and **Hide all** buttons apply to the entire map. Both ask for a second click (**Confirm?**), since they are hard to undo by hand — **Hide all** is the quick way to reset a map you have finished exploring, ready for next time.

### Fog and Tokens

A token standing in an unrevealed area is hidden from players entirely, even if the token itself is set to visible. That is what makes fog useful for staging: you can place a room full of monsters in advance and your players will not see them until you reveal the square they are standing in.

On a map with no grid or with hexes a token can stand across several squares. The one its centre is in decides: reveal that square and the whole token shows.

**Entirely** means the details panel too. Pointing at an unrevealed square tells a player nothing — no name, no picture, no hit points, no conditions. A player's own token is the one exception, and is always shown to them wherever it stands.

A token under fog also stays out of the players' browsers: it is sent when you reveal the square its centre is in, and taken back when you cover that square again. On a map with dynamic lighting too, it is sent only to a player whose character can see it as well.

**Its rolls stay with you.** A creature under fog is missing from your players' initiative tracker, and what you roll for it is yours alone: its initiative, and any roll from **Roll...**, its sheet, its stat block or its row in the tracker. Your dice log marks such a roll **Secret**. It stays secret after you reveal the creature; the rolls you make from then on are in everyone's log. It works the same for a hidden creature.

**When only some players see it.** A creature on the spirit layer, or one that only some characters can see on a map with dynamic lighting, shares its rolls with the players who see it, its initiative included. They stay in those players' dice logs, and nobody else gets them, not even once everyone sees the creature. In your log they are marked **Secret**. If someone else becomes the GM, these rolls and the ones for creatures no player saw are in the new GM's log and no longer in yours. A creature in the initiative order is listed for every player, in their sight or not, so its rolls go to all of them, unless it is hidden, under fog or on the spirit layer.

**While you are alone in the campaign,** your rolls for a creature a player would see are in the log of everyone who joins later. For one they would not see, and for any creature on a map with dynamic lighting that is not in the initiative order, they stay yours.

A roll from the **Campaign Roster** goes to everyone, wherever the character's token stands.

A **hidden** token is never sent to anyone but you, whatever is revealed.

### What players' browsers receive

Fog is drawn over the map in each player's browser, so the picture, the walls and the drawings under it have already arrived there. A determined player can read what their browser was sent, with the browser's developer tools, even where their screen shows nothing. For the map you are showing, each player and spectator receives:

| What | What they receive |
|---|---|
| **The map picture** | The whole picture, fogged areas included. |
| **Tokens** | Every token on the plane they are on that is not **hidden**. With fog of war on, only those whose centre is on a revealed square, and the player's own. With dynamic lighting on, only the tokens their own characters can see; with both on, only those that are in sight and out of the fog. Never your token notes or stat blocks, a creature's hit points only when its HP bar is on, and an obscured token only as a shape. |
| **Token pictures** | The picture of each token they receive, and of each combatant in their initiative order. A character's picture reaches everyone in the campaign through the **Campaign Roster**, even while its token is hidden or under fog. A token picture in the campaign's own library is different: every member finds it in the Asset Library from the moment it is uploaded, so keep the picture of a surprise in your **Personal** library. |
| **The initiative order** | Every combatant on this map and on the plane they are on that is not **hidden** or under fog, even one out of their sight in the dark: its name, picture, disposition and place in the order, and its hit points only when its HP bar is on. An obscured one is listed as an unknown creature. Their own token is always listed, unless you hide it. While nobody in the fight is listed for them, they receive no fight. |
| **Your dice rolls** | Every roll you make in the **Dice** tab without **Secret Roll** ticked, and from the **Campaign Roster**. One you make from a token only while they receive that token, or it is listed in their initiative order. |
| **Walls, windows and doors** | Every one, because their browser works out what their characters can see from them. Each door arrives open or closed. A **locked** door arrives as an ordinary closed door, so the lock is not given away, and locking or unlocking a closed door sends them nothing at all, whether you change one door or a whole selection with **Change type**; a player who tries it is told it is locked. |
| **Lights** | With dynamic lighting on, each light whose glow falls on ground one of their own characters can see and no fog covers: where it is, how far it reaches and its colour, all of it even when only the edge of the glow is in view. Any other light is not sent until a character comes to see its glow, and neither is one you have switched off, so adding, moving, changing or deleting one sends them nothing at all. Without dynamic lighting, none, and none to a spectator or to a player with no token on the map. |
| **Fog** | Only which squares are revealed to them. |
| **Drawings** | Every drawing for everyone on the map, wherever it is, fog or no fog. A drawing made with **Only I can see this** is never sent. |
| **Whether something uses a picture they uploaded** | A player who deletes a picture from their **Personal** library while nothing they can see uses it is told "Somewhere you cannot see" if something of yours does, never what or where. A picture they added to the campaign cannot be deleted or moved out by them while something of anyone else's uses it, and saying so tells them that something does. For a surprise, use a picture a player did not upload. |

With dynamic lighting on, a change to a wall, a door or the fog also sends each player the lights and the tokens their characters can now see, and so does a change to a light for the players who see its glow. A change that sends them nothing in the table above, such as locking a closed door or moving a light in a room they cannot see into, does not, so nothing reaches their browser to say that anything happened.

A map you have prepared but not switched to sends them nothing at all. So, for anything that must stay secret:

- a creature or object: set its token **hidden**;
- a whole area: keep it on a separate map until the party gets there, since a map's picture arrives whole;
- a lit room: turn dynamic lighting on, and keep its door closed with no gap in its walls, or fog over it. Its lights reach nobody until a character sees their glow.

---

## Walls & Dynamic Lighting

Walls define the physical boundaries of your map — they block line of sight and control what players can see through dynamic lighting. Dynamic lighting makes every player's view depend on where their character is standing, creating genuine exploration tension.

### The Wall Drawing Tool

Open the **Walls** panel, one of the GM tool panels stacked at the top right of the map. While a wall, fog or light tool is up, the right mouse button pans the map and no right-click menu opens; press **Esc** to put the tool away first. The panel has six tool modes:

- **Draw** — Click to place wall endpoints; click again to extend the polyline; double-click, or click **Done** in the panel, to finish. Each pair of consecutive points creates a wall segment. A quick third click where you finished starts a new line there.
- **Select** — Click a wall segment to select it and change its type or delete it. Click an endpoint to select it; drag an endpoint to move it (all connected segments move together). Click **Merge point** to remove a bend point and join two segments into one.
- **Split** — Click on a wall segment to add a midpoint, splitting it into two segments.
- **Erase** — Click and drag to brush-erase wall segments.
- **Polygon** — Click to place corners of a room; click near the starting point, or click **Done** in the panel, to close the shape and create all wall segments at once. A double-click on a polygon of fewer than three corners keeps the corners you have placed.
- **Brush** — Paint over the map to trace walls; the brush stroke is automatically simplified into straight wall segments. With **Snap to grid** enabled, segments align perfectly to grid intersections.

On a touch screen every tool works with one finger: a tap is a click, and dragging a finger is dragging the mouse. Finish a line, or close a polygon once it has three corners, with a double tap on its last corner, or with **Done** in the panel. The two taps come within half a second and land within 20 pixels of each other. With **Snap to grid** on and a grid square 20 pixels across or more on screen, the second must also land on the same corner as the first, so two quick taps on neighbouring corners still add a wall between them; zoomed out further, a fingertip cannot pick out a corner, and any second tap that close ends the line. A quick third tap there starts a new line, or a new polygon, where it lands, and a double tap on a polygon of fewer than three corners keeps the corners you have placed. Nothing needs a keyboard: the panel's **Done**, **Cancel**, **Add to selection**, **Delete segment** and **Undo** do what a double-click, **Esc**, **Shift**, the **Delete** key and **Ctrl+Z** do. A finger held still is never a long-press while a tool is up, so it can rest on a wall's end before it drags. A second finger cancels a drag in progress, putting a moved wall or light back, and pinches the zoom instead. A stylus works as a mouse, and while it touches the screen your hand resting beside it does nothing.

Wall types are selected from the **Draw type** buttons in the Walls panel:

| Type | Color | Blocks Vision | Notes |
|------|-------|---------------|-------|
| Wall | Orange (customizable) | Yes | Standard blocking wall |
| Door (closed) | Purple | Yes | Clickable to open |
| Open Door | Green | No | Click to close |
| Locked (a locked door) | Red | Yes | Players cannot open it until you unlock it |
| Window | Blue | No | Transparent to light |

**Colour, snapping and clearing.** The **Wall color** swatches, and the colour box beside them, set the colour walls are drawn in on your screen. **Snap to grid** pulls new points onto the grid, on a hex map onto the corners of the hexes, and **Snap to endpoint** pulls them onto the nearest existing wall end; the second is available only while the first is off. On a map with no grid **Snap to grid** is not offered, and **Snap to endpoint** is always available. **Clear all** deletes every wall on the map, after a second click on **Confirm clear all?**.

**Locking and unlocking a door.** Right-click a door on the map, with no wall, fog or light tool in use, for its menu: **Open Door** or **Close Door**, and for you **Lock Door** or **Unlock Door**. From the keyboard, **D** on the map opens the same menu for the door nearest the selected token, or the topmost with no token selected; **D** again goes on to the next door, with the menu open or closed, and **Esc** closes it. **Change type** in the Walls panel's **Select** mode does the same for every wall selected. Players get the same menu for the doors they are offered, without the lock. A locked door reaches their browser as an ordinary closed door, so it looks like any other until they try to open it and are told it is locked.

Walls and lights can sit past the edge of the map, up to 500 grid squares beyond it, which is far more room than any drawing or imported map needs. One placed further out than that is refused with a message. Walls already further out, from before version 1.5.1, are kept and still save with the rest; only moving one of them somewhere still that far out is refused.

**How many a map holds.** A map holds at most 5,000 wall segments, doors and windows included, and 200 lights. On a full map the tools draw nothing more and say so, "Maximum 5000 wall segments per map" or "Maximum 200 light sources per map"; a door drawn along a wall, a split, a polygon or a brush stroke that would take the map past the limit is refused whole. Moving, changing and deleting walls and lights still work. A wall, a door, a polygon, a brush stroke, a move of walls or a light you place that the server refuses for another reason, such as a map deleted in another tab, is taken back, with the server's message; one that a later change of yours already carried to the server stays. An **Undo** the server refuses can be pressed again. Other refused changes, such as opening a door or moving a light, stay as you made them until the map is opened again, and a message pops up saying why.

### Polygon Drawing Mode

The **Polygon** tool lets you draw complex wall shapes by clicking corners:

1. Select **Polygon** mode from the Walls panel
2. Click to place each corner point — a preview line follows your cursor
3. To close the shape, click near your starting point (within the snap radius), double-click, or click **Done** in the Walls panel once there are three corners — all edges are committed as wall segments in one action
4. Press **Escape**, or click **Cancel** in the panel, to cancel the polygon without placing any walls
5. Press **Ctrl+Z**, or click the panel's **Undo**, to remove the last point while drawing

Polygon mode is great for tracing irregular room shapes without drawing each wall segment individually.

### Brush Drawing Mode

The **Brush** tool lets you paint over the map to quickly trace walls:

1. Select **Brush** mode from the Walls panel
2. Adjust the **Brush size** slider as needed
3. Click and drag over the map where walls should be
4. When you let go, the stroke becomes a few straight walls that follow it. Small wobbles of your hand are left out

**Tips for the brush tool:**
- Enable **Snap to grid** for straight, grid-aligned walls (recommended for dungeon maps)
- Disable snap for organic or curved wall layouts
- When snap is off, the tool uses image edge detection to refine wall placement

### Snap-to-Wall for Doors and Windows

When drawing a **door** or **window**, CozyVTT can automatically **snap to an existing wall** and replace a section of it — saving you from manually splitting walls.

**How it works:**

1. Select a door or **Window** from the **Draw type** buttons
2. Click near an existing wall to start — the starting point snaps to the nearest wall (shown as a green dot)
3. Click a second point along the **same wall** — the endpoint also snaps
4. CozyVTT automatically:
   - Removes the original wall segment between your two points
   - Creates the door or window segment in its place
   - Preserves the remaining wall stubs on either side

**Visual feedback:**
- Green snap dots appear when your cursor is near a wall
- The preview line changes color: **violet** for doors, **blue** for windows
- Both dots turn green when snapping to the same wall (confirming the replacement will work)

This reduces the old workflow (split wall twice → delete middle segment → draw door) down to just **two clicks**.

### Editing Walls

- **Select mode** — Click a segment to change its type or delete it
- **Drag endpoints** — In Select mode, click and drag any endpoint dot to reposition it; all connected segments move together
- **Merge points** — In Select mode, click an intermediate point (connecting exactly 2 same-type segments) and click **Merge point** to join them into one straight segment
- **Split** — Click on a wall segment to add a midpoint

### Selecting and Moving Walls

In **Select** mode you can pick up walls and move them, which is the way to fix
a wall set that does not line up with its artwork.

| To do this | Do that |
|---|---|
| Select one wall | Click it |
| Add or remove one | **Shift**+click, or tick **Add to selection** in the panel and click |
| Select an area | Drag a box over empty space; anything it touches comes with it. With **Shift** held, or **Add to selection** ticked, it adds to what is already selected |
| Select every wall | **Ctrl+A** (**Cmd+A** on a Mac) |
| Move what is selected | Drag any of it, or nudge with the **arrow keys** |
| Move by a whole square | **Shift** + an arrow key |
| Delete what is selected | **Delete** or **Backspace**, or the panel's **Delete segment** button (**Delete 3 segments** with three selected), whatever their types |
| Let go | **Escape** once clears the selection, again puts the tool away |

These keys, like **Ctrl+Z** and **Ctrl+Y** below, act on the map only while you
are not typing. In the chat box, a note or any other text box they type as
usual and leave the walls alone.

Changing the wall type applies to everything selected, so a boxful of walls can
become windows at once. **Ctrl+Z** undoes a move or a delete like any other wall
edit, and players see the change straight away without reloading.

> **Lining walls up with a map image.** If a map's walls sit beside the artwork
> instead of on it, usually because the file they came from was cropped, select
> them all and nudge them into place with Shift and the arrow keys.

### Drawing Walls Efficiently

1. **Use the brush with snap-to-grid** — The fastest way to trace dungeon walls
2. **Trace room boundaries first** — Outline major rooms, then add hallways and secondary walls
3. **Use doors sparingly** — Every door is an interactive element players can click; use them for actual openable doors, not decorative arches
4. **Use snap-to-wall for doors/windows** — Much faster than splitting walls manually
5. **Drag endpoints to fine-tune** — Adjust wall positions without redrawing
6. **Select and move** — Pick up a wall, a room's worth, or the lot, and move them together (see above)

> **Tip:** Maps created in tools like Dungeondraft or Dungeon Alchemist can be exported as Universal VTT (.uvtt) files, which include wall data directly — no manual wall drawing needed. Use **Import UVTT** instead.

### Importing a Universal VTT file

**Import UVTT** at the top of the Map Library takes a `.uvtt`, `.dd2vtt` or
`.df2vtt` file and makes a map from it: the picture, the walls, the doors and
any lights, all placed for you. If the file brings lights, the map starts with
dynamic lighting on; otherwise it starts off, like any new map.

**The grid lines up by itself.** The file says how large its squares are in its picture, decimals included, so the picture keeps its shape and the grid sits on its printed squares. Some files give a size that does not fit their own picture, or none. Such a picture is stretched across the map instead, the Map Library says why at the top, and you can line it up in **Edit Map** (see [Lining the grid up with your picture](#lining-the-grid-up-with-your-picture)).

**The picture goes into the campaign's library.** Import UVTT files the
map's picture as a **Campaign** asset, with the map's name. Your players and
spectators do not see it in the Asset Library until you switch to that map,
as with any map picture, so an imported map stays a surprise. There is no
option to import it as Personal; moving it to **Personal** afterwards (under
**Move to…** in the Asset Library) changes only what happens to it if you
leave the campaign (see [Adding Maps to Your Campaign](#adding-maps-to-your-campaign)).

**Size limits.** The picture inside the file must be a PNG, JPEG or WebP no larger than the map size limit (50 MB unless your host changed it), and at most 16,384 pixels on each side. An animated WebP also has the frame limits an uploaded map has (see [Asset Types](USER_GUIDE.md#asset-types) in the User Guide). A file whose picture is over a limit is refused with a message saying which, and nothing is imported. It travels inside the file as text, which makes the file about a third bigger than the picture, so the import accepts a file of up to the map limit plus a third plus 8 MB (75 MB at 50 MB). A file over that is refused straight away with a message saying so. A map holds at most 5,000 wall segments, doors included, and 200 lights; a file with more is refused before anything is imported, and if it would fit without its furniture walls the message says so. A file holding more than a million points, doors, lights and settings in all, or more than 8 MB of anything beside its picture, is refused straight away: that is far more than any map uses, even with its furniture walls left in the file. The map's name can be up to 200 characters. A PDF is not accepted as a map picture, here or anywhere else, since a PDF cannot be drawn on the map. If the file is refused although it is under these limits, the proxy in front of CozyVTT may have a smaller limit (your host can raise it; see *Upload Size Limits* in the Deployment guide).

**One import at a time.** Start the next import once the last one has finished. A second file sent while one is still being read is refused with "Another import is still running", and nothing is lost: send it again. Importing a folder of maps one after another is never slowed down. If another GM on the same server is importing a map at the same moment, yours waits until theirs has been read and then goes ahead; with very large files that can add a few seconds. While yours uploads, waits and runs, the **Import UVTT** button shows a spinning circle. Three limits keep one import from holding up everyone else's, and either way the answer comes within a minute of your file finishing its upload, in red at the top of the Map Library:

| What happens | What the Map Library shows | What to do |
|---|---|---|
| Your import would have to wait more than 20 seconds for other GMs' imports | "Another map import is running on the server. Try again in a minute." | Import the file again a minute later. Nothing was saved. |
| The server has no room to read your file within 20 seconds, because many large maps are being loaded at once | "The server is busy with other requests, so nothing was done. Try again in a moment." | Import the file again in a moment. Nothing was saved. |
| Your import takes longer than 30 seconds once it has started | "This map import took longer than 30 seconds and was stopped, so nothing was saved. Try again in a minute." | Import the file again a minute later. If it happens every time, the server may be too busy or too slow for a picture that large: export it smaller from your mapping tool. |

If you close the page or lose your connection while your import is waiting its turn, it is dropped and nothing is imported.

**One file is one map.** A Universal VTT holds a single picture, so a dungeon
with several levels comes as one file per level, and each one becomes its own
map in CozyVTT. That is how the format works everywhere, not a CozyVTT limit.

**Furniture walls.** Some tools keep the walls for furniture, pillars and
crates apart from the room walls. They block sight the same way a wall does, so
whether a table should hide what is behind it is your call: when a file has
them, the import asks, and leaving the box unticked means only the architecture
blocks sight.

**If CozyVTT asks "Some walls sit outside this map's picture".** The file
describes walls in places its own picture does not reach. That normally means
the tool that exported it cropped the picture to part of the map but wrote out
the walls for all of it, which is a fault in that tool rather than in the file
you chose or in CozyVTT. Import it and everything inside the picture works
normally; the walls beyond the edge arrive with nothing underneath them, and
they cannot block sight, because sight stops at the edge of the map. If a whole
section of your map is missing its artwork, check whether the tool you exported
from can export that section on its own, or export the map as a PNG instead and
[add it as an ordinary map](#adding-maps-to-your-campaign).

### Exporting a Universal VTT file

Open the **Map Library** and click the **download** button (**Export as .uvtt file**) on the map's card, between the pencil and the bin. Your browser saves the map as a `.uvtt` file named after it once the whole file has arrived, which for a large map picture can take a few seconds. A script or a tool built on the unsupported HTTP surface can fetch the same file (`GET /api/campaigns/{campaignId}/maps/{id}/export-uvtt`, GM only). Importing that file back gives a map that sees and lights the same way, with the limits of the format: a window is written as an open doorway, because the format has no windows and a wall in its place would block sight, so it comes back as an open door; a locked door comes back as an ordinary closed door; and a switched-off light is kept and comes back switched off, though other tools may show it lit. Tokens, fog and the spirit layer are not included.

A map whose grid you lined up is exported with its picture's own square size, so the walls sit on the picture when you import it here again. The map that comes back is as large as the whole picture, whatever part of it your map shows. A map can be at most 500 squares on each side, so a picture that is 500.5 or more of its squares across or down is exported, but importing that file here is refused. One that needs only a little more than 500 comes back with its picture stretched, and the Map Library says so. To bring such a map to another CozyVTT server, [export the campaign](#exporting-a-campaign) instead.

A map whose picture is not a PNG, JPEG, WebP or GIF image, such as a map picture an older version of CozyVTT stored as a PDF, cannot be exported: the Map Library says so, and nothing is saved. Choose a map picture for it in **Edit Map**, then export it again.

A Universal VTT file has no word for hexes. A hex map exported to one arrives in another program, or here, as a map of squares, with its walls, doors and lights in the right places on the picture. Here you can open **Edit Map**, choose the hexes again and line them up. To keep a hex map as it is, [export the campaign](#exporting-a-campaign) instead.

### Undo / Redo

Wall edits support full undo/redo:
- **Ctrl+Z** (or Cmd+Z) — Undo last wall change
- **Ctrl+Y** / **Ctrl+Shift+Z** — Redo
- The undo/redo buttons are also in the Walls panel. Like **Ctrl+Z**, the panel's **Undo** takes back the last corner of a polygon you are drawing first, then a line you are drawing, and only then the last wall change

Undo/redo applies to: placing walls, deleting walls, splitting, merging, moving walls and dragging endpoints. Opening or closing a door is not a wall edit and is not undone; click the door again. Nor is anything someone else changes: when a player opens a door, your map shows it at once, and undoing your own last edit leaves it open.

The history belongs to the map it was made on. Switching to another map starts with nothing to undo, so an undo can never put one map's walls onto another.

### Enabling Dynamic Lighting

Dynamic lighting is off on a new map, unless the map was imported from a Universal VTT file that brought lights. To enable it:

1. Open the **Map Library** and click the **pencil** (Edit map) on your map
2. In **Edit Map**, tick **Enable Dynamic Lighting**
3. Click **Save Changes**

Once enabled, players only see the areas their characters have line of sight to, and within that, only what is lit or within their darkvision. The rest of the map is black.

A player sees through the tokens they control, and nothing else. A player who controls no token on the map sees all of it black, with **Global Illumination** on or off, and a line at the foot of their map tells them they have no token to see through and to ask you for one. Give them control of a token on the map and the line goes. **Preview Player View** shows you the same line while you preview that player.

The same goes for a token while you carry it. A player sees it move only while it is somewhere they can see: carry it out of their sight and it leaves their map at that point, carry it into their sight and it appears there.

Sight is worked out from the middle of each token. A Large or Huge token sees from the centre of the squares it covers, and another token counts as seen when the middle of its squares can be seen: a large creature whose middle is behind a wall stays off a player's map even if its edge reaches past the wall.

*Screenshot pending — Map settings with Dynamic Lighting checkbox.*

### Global Illumination

**Global Illumination** is a per-map switch, in **Edit Map** and at the top of the **Lights** panel. With it on, everything in a token's line of sight counts as lit, so walls are all that limit what a player sees; lights only add glow. With it off, lights and darkvision decide: a player sees what their tokens' darkvision reaches, plus whatever a light source lights, and the square they stand on.

New maps start with it off. Maps made before it existed have it on, which is exactly how lighting always worked for them, so nothing changes at your table until you untick it. When you do, the Lights panel warns you if there are no lights on the map yet: until you place one, or give the party darkvision, players see almost nothing.

### Explored Areas

On a map with dynamic lighting, the places a player's tokens have seen stay on that player's map, greyed and darkened, until they can see them again. Each player has their own memory of a map, kept on the server, so it survives a reload and a change of device, and it is never used to decide what the server sends them: it only greys in map artwork they already had. The GM view never shows it; use **Preview Player View** to see a player's, either by picking the player or by picking a token they control. The preview keeps up with that memory as it grows, and it adds to it: move a player's token while previewing them and the ground it sees is remembered for that player, whether or not they are connected. Only where a token is put down counts: picking a player's token up and carrying it about shows the player the token moving, but reveals nothing to them and adds nothing to their memory until you put it down, and nothing at all if you put it back.

- **Remember Explored Areas** in **Edit Map** switches it per map. New maps start with it off; maps from before it existed have it on.
- **Reset explored areas** at the bottom of the **Fog of War** panel forgets what every player has seen of the map (it asks for a second click). Their view right now is unchanged; only the grey memory goes.

### Darkvision

Each token has a **Darkvision** value, in grid squares: how far it makes things out with no light at all. **0 means none**, which is what a new token starts with; 12 squares is 60 ft at the usual 5 ft a square, the common darkvision, and the field's hint works the distance out for the map's own scale, in its unit. It never limits how far a lit thing can be noticed.

Set it in the **Token Manager** when placing a token, or afterwards from **Edit Token** (right-click the token, or the pencil in the Token Roster or the Token Manager), which opens for player tokens too. Only you can change it: it decides what the server sends that token's player.

> **Tip:** With no darkvision and no lights nearby, a player sees only the square their token stands on. If that is not what you want for a map, tick **Global Illumination** in the map's settings (see above).

### Light Sources

Place light sources on the map to illuminate areas for players. Each light has two radii that match standard TTRPG light rules:

- **Bright radius** — the inner zone of full, clear visibility. Characters can see normally within this area.
- **Dim radius** — the outer zone of reduced visibility. In 5E this corresponds to "lightly obscured" (disadvantage on Perception); in Fantasy d20 it grants the "concealed" condition.

When two dim zones from different light sources overlap, the combined area is treated as bright light.

#### A light does not see for your players

A light shows a player something only where their own character could already
have seen it. Walls block sight as well as light, so a lamp burning inside a
closed room reveals nothing to someone standing outside it, and neither the lamp
nor the creatures in that room are sent to their browser at all until they can
see in. This is how
dynamic lighting works in every virtual tabletop that has it, and it is what lets
you light a building in advance without spoiling what is inside.

A token's **Darkvision** governs how far it makes things out in the dark. It
does not limit how far it can notice something that is lit: a character with
little or no darkvision still sees a bonfire across a field, provided nothing
solid is in the way.

Three practical consequences when you are building a map:

- **A room stays dark until someone can see into it.** If you want a lit room
  visible from the corridor, leave a door or a gap — a sealed room reads as
  darkness, which is usually what you want.
- **Windows are not walls.** A window segment passes light and sight, so a lit
  room behind one *is* visible from outside. That is the tool for "you can see
  the lamp burning through the shutters".
- **Stand a light clear of walls, closed doors and the map's edge.** One exactly
  on an upright or a level wall lights neither side. One exactly on a slanted
  wall lights neither, or the whole of one side, and that side can be your
  players'. One on the map's edge or past it lights nothing. A light that lights
  nothing has no glow on your players' map either. Put a lamp that hangs on a
  wall a little to the side it should light.

A player who controls very many tokens on a map with thousands of walls sees by
the first of them. The server looks through at least 6 of one player's tokens,
in the order they were put on the map, and through more than a hundred on most
maps. The others stay on that player's screen and move as before, but a creature
or a lamp that only they could see is missing there. You still see all of it,
and a line over your map names the tokens left out. Fewer, longer walls let the
server look through more of them, and so does giving some to another player.

**If a line over your map says that a token sees nothing, or a light lights
nothing,** too many walls lie close together there, as on a map whose walls were
traced in very short pieces or drawn over each other many times. Or thousands of
walls each cross the map from one side to the other, or one player has too many
tokens, as above. The player who controls the token sees nothing by it, and
**Preview Player View** shows you the same. Only you are told. Delete the walls
there and draw fewer, longer ones, or move the token or the light. Where the
walls cross the whole map, moving does not help: delete some of them. The line
goes by itself some seconds after the token sees again; **Dismiss** puts it away
until the server has another to name.

> Maps made before 1.5.0 have **Global Illumination** on, so a lit room is
> visible to everyone with line of sight into it, as it always was. Untick it
> in **Edit Map** to make lights and darkvision decide what a player sees.

#### Placing Lights

1. Open the **Lights** panel among the GM tool panels at the top right of the map
2. Click **Place**, then click on the map to drop a light
3. Choose a **preset** (Candle, Torch, Lamp, Lantern, Campfire) or dial in custom bright and dim radii
4. Pick a color from the palette, or type a hex colour such as `#ff9933` (the `#` is optional); it applies once all six digits are in

Players see the result straight away: a creature a new light shows appears on their screens, and one left in the dark when a light is moved, switched off or removed disappears. Opening or closing a door works the same way. With dynamic lighting on, a player can open or close only a door one of their characters can see, and with fog of war on only a door beside a square you have revealed to them; spectators cannot open or close doors at all.

| Preset | Bright (sq) | Dim (sq) | Typical Use |
|--------|-------------|----------|-------------|
| Candle | 1 | 2 | Desk, altar |
| Torch | 4 | 8 | Wall sconce, carried torch |
| Lamp | 3 | 6 | Oil lamp on a table |
| Lantern | 6 | 12 | Hooded lantern |
| Campfire | 8 | 16 | Outdoor fire pit |

#### Editing & Moving Lights

Switch to **Select** mode to click on a light. You can then drag it to reposition, adjust its radii and color, untick **Enabled** to put it out (an extinguished torch), or click **Delete Light**. Press **Esc** to put the light tool away.

> **Tip:** The GM always sees light icons on the map. Toggle **Preview Player View** to see how the bright/dim zones actually look to players; the icons are hidden there, as they are for players.

### Previewing the Player View

As GM you always see all walls, all tokens and the full map. To see what a player is actually seeing:

- Click **Preview Player View** at the bottom-right of the map (it appears when dynamic lighting or fog of war is on, and stays while you preview), then pick whose eyes to look through in the box beside it: a **player**, a single **token**, **All player tokens**, or **Follow my selection** (below)
- Your canvas switches to that view: the chosen tokens' darkvision, the lights they can see, the doors they can actually see (in their line of sight and lit, within their darkvision, or under Global Illumination), the fog exactly as it is revealed, and the ground that player remembers, kept up to date as their token moves. Tokens that view would not have been sent are not drawn
- Your tool panels stay, so you can place lights and walls while watching the result. The light markers are hidden, as they are for players, so to select or move a light, return to your own view first. In the same way a click picks up only a token the preview shows, so to move a hidden creature, return to your own view
- The preview is on the plane that viewer is on: a player whose token you have sent to the spirit layer is previewed in the spirit realm, with the spirit layer image, the spirit tint and only spirit-plane tokens, seeing through their spirit token, exactly as their own screen shows it. So is a single token on the spirit layer (the picker marks those *(spirit)*), and every view while the spirit layer is open to everyone. **All player tokens** stays on the material plane unless the spirit layer is open to everyone
- The preview shows exactly what that viewer is sent, the hover card and a token being moved included: a creature's hit points only once its HP bar is on, and an obscured token as the grey shape. **All player tokens** masks every obscured token, since nobody at a shared screen is its sole controller

**Follow my selection.** Pick it at the top of the box and the preview looks through whichever token you have selected, so clicking a token, or stepping with **,** and **.**, shows the table what that token sees. While you follow, **,** and **.** step through the party's tokens on the plane you are previewing, wherever each one stands, and through whatever else the preview shows, even before you have selected anything, so a split party is always in reach. A creature hidden from the players, or one the preview does not show, is never among them, and the view pans only to what the steps reach. Clearing the selection with **Esc** or a click on empty ground keeps the last token you followed on this map; until you select one, the preview shows what a player with no token would see. It never drops back to your own view, which would show the table every hidden token and the whole fog. Switching maps starts again with nothing followed.

**Running the game in person, on one projected screen?** You move every token yourself, so there are no player accounts to preview as. Pick a token to show the table what that character can see, or **All player tokens** for the whole party's view with the monsters' sight left out. Previewing one token also shows what the player who controls it remembers, so you see that character's explored ground as well as what they can see now, and moving the token while you preview it adds to that memory, so a game you run alone still builds up each player's explored ground. **All player tokens** shows none, because it is several people at once and their memories laid over each other would describe nobody.

Click **GM View**, as the button reads while you preview, to return to your own view.

### Performance Notes

- **Under 200 wall segments** — The visibility algorithm scans all walls directly. Plenty fast for typical dungeon layouts.
- **Over 200 wall segments** — A spatial grid index activates automatically to prune distant walls from the raycasting calculation. Maps with 500+ segments run at full frame rate.

---

## The Spirit Layer

The Spirit Layer is a second plane for your map, useful for games where some characters can perceive things others can't: an astral plane, an ethereal plane, or a spirit world.

It is a **separate plane, not a see-through overlay.** Someone viewing the spirit realm sees the tokens on that plane *instead of* the ordinary ones, not as well as them. You, as GM, always see both.

### Sending players to the spirit realm

There are two ways a player ends up there:

- **The whole table at once.** Click **Spirit Layer** (the ghost icon) in the campaign header and open the veil with the switch at the top of the panel. Every player is in the spirit realm until you close it again.
- **One player at a time.** Give a player control of a token that lives on the spirit layer. Any player controlling a *visible* spirit-layer token on the current map sees the spirit realm; everyone else stays on the material plane. **Hiding that token takes the player back to the material plane:** a hidden token does not count, so hide it only when you mean them to leave. A spectator is never moved by a token, only by the whole-table switch above.

*Screenshot pending — Spirit Layer control panel.*

Players in the spirit realm see a pulsing **Spirit Realm** badge in the corner of the map, so they know why the view changed.

> **A player in the spirit realm cannot see ordinary tokens — including their own.** That is the point: they have left the material plane. It has one surprising consequence, below.

### The Spirit Layer and dynamic lighting

On a map with **dynamic lighting** switched on, a player sees by their own token's line of sight. A player who is in the spirit realm but has no spirit-layer token has nothing to see with, so the map is **completely black** for them. A line at the foot of their map says they have no token in the spirit realm to see through, and to ask you for one.

If a player reports a black map, check whether the veil is open in the **Spirit Layer** panel. Either close it, or give that player a spirit-layer token to look through.

### Spirit Layer Styles

The **Spirit Layer** panel offers five looks for the spirit realm:

- **Wispy** — drifting mist, the default
- **Ethereal** — a shimmering silver-teal glow
- **Shadow** — dark and ominous
- **Dream** — shifting violet, for a fey or psychic realm
- **Custom** — your own colour (great for matching your game's lore, e.g., a sickly green necrotic haze), with one of four animations: **Particles**, **Shimmer**, **Shadow** or **Rainbow**

*Screenshot pending — Map with wispy spirit layer overlay.*

*Screenshot pending — Map with custom color spirit layer overlay.*

### Token Visibility in the Spirit Layer

Every token sits on exactly one plane: the material one, or the spirit layer. Moving a token to the spirit layer is what makes it visible to players in the spirit realm — and hides it from everyone still on the material plane. This is how you show astral or spiritual entities only to the characters with the perception to see them.

Choose the plane when you place a player or creature token (**Place on Layer** in the Token Manager; objects always go on the material plane), or move one afterwards with **Send to Spirit Realm** and **Return to Material Plane** in the Token Manager's list or on the token's right-click menu.

To clear spirit-layer tokens off your own screen, use the ghost button at the right end of the map toolbar (top left of the map). It hides them from your view and shows them again, and changes nothing for players.

*GIF pending — Sending a token to the spirit realm.*

---

## Atmosphere Controls

Set the mood with audio and visual effects — the Atmosphere panel is your toolkit for immersion.

### Opening the Atmosphere Panel

Click **Atmosphere** (the cloud icon) in the campaign header.

*Screenshot pending — Atmosphere panel.*

### Ambient Audio

Upload audio files to your Asset Library (type: **Audio**; MP3, Ogg or WAV, an Ogg file recorded in Opus included), then select them in the Atmosphere panel. All connected players hear the audio automatically.

- Set a specific audio track for the current scene
- Once a track plays, the panel shows **Now Playing** with a stop button, a volume slider with a mute button, and a **Loop track** switch. The switch starts on, so a track repeats until you change or stop it; turn it off for a sound that should play once. Volume, mute and looping change for the whole table, not only your screen
- Use ambient sounds (rain, tavern chatter, dungeon drips) to set the scene without narrating it

**Which tracks you can play.** The panel lists your own audio, anything in the global library, and audio uploaded to this campaign. Audio belonging to a *different* campaign is not offered, even one you play in, because it belongs to that table.

**Vibes carry their own music.** A track picked in the period editor starts whenever you switch to that period. The Atmosphere panel then acts as a live override: stop its track, or let a non-looping one finish, and the vibe's music comes back on its own. Stopping the vibe's own track from the panel silences the table until the next vibe switch. The return after a finished one-shot is sent by your browser, so keep your tab open while one plays.

**What your players can hear.** The sound is not relayed from your computer; each player's browser fetches the track from your CozyVTT instance. So while a track is playing, everyone in the campaign can fetch that one track, including a track from your personal library. Stop it, and it is private to you again. Nothing else in your library is exposed, and no one can browse or list your audio.

*GIF pending — Setting ambient audio and the player hearing it start.*

### Atmosphere Effects

Visual particle overlays render on top of the map to complement your audio. Choose one under **Particle Overlay** in the panel; click the active one again, or **None**, to clear it. Six effects are available:

| Effect | Description |
|--------|-------------|
| Rain | Falling rain drops with diagonal wind drift |
| Mist | Slowly drifting fog banks |
| Leaves | Autumn leaves swept across the screen |
| Sparkles | Twinkling magic particles |
| Snow | Gentle snowfall with horizontal sway |
| Wind | Horizontal wind streaks and gust clouds |

*Screenshot pending — Map with atmosphere effect applied.*

**Pro tip:** Layer effects purposefully. Spooky dungeon? Set the vibe to night and add mist. Forest ambush? Leaves with suspenseful audio. Magical temple? Sparkles with ethereal music.

---

## Session State and Continuity

CozyVTT remembers your campaign between sessions, so you can pick up exactly where you left off.

### What Gets Saved

Everything is stored as you play, so there is no save step and nothing is lost by closing the page:

- **Token positions**, fog, walls and lights: everyone stays put on the map
- **Drawings**: what you and the players drew on each map stays there until it is erased
- **Chat and dice history**: the full log is there when players rejoin
- **Map selection**: the active map remains active
- **Atmosphere settings**: audio, effects and the vibe are remembered
- **Explored areas**: each player's memory of a lit map

The one exception is an **initiative order**, which lives only while the server is running: a restart or an upgrade forgets it, though the initiative values stay on the tokens.

### Resuming a Session

When you're ready to play again, navigate to the campaign and click **Start Session**. Players will see token positions and map exactly as you left them.

*Screenshot pending — Campaign page loading with preserved state.*

### Multi-Session Campaign Tips

- **Use your Notes tab** to leave yourself reminders about where the party is and what's happening; nobody else can read it. The session notes you write when you end a session are the recap for the table.
- **Update token HP** at session end so it reflects the party's state going into the next session
- **Tidy up old join/leave notices** if your campaign is old enough to have them — the eraser at the top of the chat panel removes those and nothing else (see [The Campaign Roster](#the-campaign-roster)). There's no way to clear the conversation itself, and no need to: old chat doesn't affect gameplay, and you can scroll back through it whenever you want

---

## Tips and Best Practices

### Before the Session

1. **Upload your maps early** — Don't spend the first ten minutes of a session uploading files
2. **Pre-place tokens** — Set up the starting map and place tokens in their starting positions
3. **Queue up your audio** — Test that your ambient tracks sound right before players join
4. **Double-check the roster** — Make sure all players have their characters assigned and tokens placed
5. **Start the session a few minutes early** — Let players connect and get settled before the story begins

### During the Session

- **Use the vibe tracker** to signal tone shifts without breaking narrative immersion
- **Roll in the open** for skill checks players would witness; roll secretly for perception checks and GM rolls
- **Switch maps with confidence** — the transition is instant; use it for dramatic scene changes
- **Keep the initiative tracker visible** during combat so players always know whose turn it is
- **Update HP as it changes** — real-time HP updates make combat feel alive

### Running Multiple Campaigns

As a GM, you can run as many campaigns as you like simultaneously. Each campaign is completely isolated — separate maps, tokens, rosters, chat logs, and state. Switch between them freely from the dashboard.

### Working with the Admin

If you're on a shared CozyVTT instance, coordinate with your platform administrator for:
- Creating accounts for new players before you invite them
- Uploading assets to the Global scope (available to all GMs on the platform)
- Recovering from any platform-level issues

---

*For player-perspective features, see the [Player Guide](PLAYER_GUIDE.md).*

*For general platform features, see the [User Guide](USER_GUIDE.md).*
