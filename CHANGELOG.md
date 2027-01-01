# Changelog

All notable changes to CozyVTT will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

The notes for 1.5.4 and earlier were shortened in 1.6.0. The full notes of each release are in `CHANGELOG.md` at its tag, such as [v1.5.4](https://github.com/CheekyChinchilla/CozyVTT/blob/v1.5.4/CHANGELOG.md).

Game systems and the game master's role are called by their current names throughout.

---

## [Unreleased]

### Upgrading from 1.9.0

**This release changes your database.** The change is made on its own the first time the new version starts, and nothing you have is removed. A backup before any upgrade is still wise: see [Database Backups](docs/DEPLOYMENT.md#database-backups).

```bash
git pull origin main
docker compose up -d --build
```

Or, with the published images, `git pull origin main`, `docker compose pull`, `docker compose up -d`.

On the first start four database migrations run before CozyVTT answers anyone. Two give every map six new fields: the kind of grid it has, the unit its distances are in, a scale that can be a decimal number, and three that say how its picture lies under its grid. Every map you have stays a map of squares measured in feet, at the scale it has now, with its picture and its tokens where they are. The third takes a character out of any campaign its player is no longer a member of, as leaving a campaign does. The character stays with its player, and its tokens stay on your maps, where they now roll a plain d20 for initiative, or roll by their stat block where they have one. You can type the number in yourself, which a Horror d100 table will want to do: the character's sheet gave its DEX before. The fourth gives each dice roll a list of the players who may read it, for a roll the GM makes for a creature that only some of them see. The rolls you have get no list, and everyone who can read one now still can. If any part of a migration fails, all of that migration is undone. To see how it went:

```bash
docker compose logs backend | grep -i migrat
```

You should see `Migrations completed successfully`. If the backend keeps restarting instead, see [The backend keeps restarting, and its log says `Migration failed`](docs/DEPLOYMENT.md#the-backend-keeps-restarting-and-its-log-says-migration-failed).

There is no new setting and no manual step, and `.env` needs no change. The database keeps running while the other containers are recreated with the new version. The backend may now use 768 MB of memory, where it had 512 MB. **On a server with 1 GB of memory,** put `BACKEND_MEMORY_LIMIT=512M` in `.env` to keep it as it was (see [Backend memory](docs/DEPLOYMENT.md#backend-memory)). If your `.env` sets `BACKEND_MEMORY_LIMIT`, your value stays. An install without Docker upgrades with the commands in [Without Docker](docs/DEPLOYMENT.md#without-docker), whose `npx prisma migrate deploy` runs all four.

**This release changes `docker-compose.yml`:** the backend's memory limit is raised there. If you have never edited the file, there is nothing else to do. If you have, `git pull` stops and names it. Set your change aside, update, and put it back:

```bash
git stash
git pull origin main
git stash pop
```

If `git stash pop` reports a conflict, [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml) has the steps. An install with no copy of the repository fetches the new file as [Updating this install](docs/DEPLOYMENT.md#updating-this-install) shows.

Coming from 1.8.2 or earlier, read the **Upgrading** notes of every release in between too, oldest first. The commands are the same.

To go back, run `git checkout v1.9.0` and then `docker compose up -d --build`, or `docker compose pull` and `docker compose up -d` with the published images. No backup needs restoring: 1.9.0 does not read the new fields, and going back changes nothing that is stored. A character taken out of a campaign stays out of it there too, and its player can put it in again once they are a member. The parts of its sheet only a GM sees, such as **GM's Notes** on a Horror d100 sheet, are left behind then, as for any character that enters a campaign. To upgrade again later, run `git checkout main` before `git pull origin main`.

**If you gave a map no grid or hexes, another unit or a decimal scale and then go back,** 1.9.0 shows it as a map of squares, in feet, with its scale as the nearest whole number from 1 to 100. A token standing between squares stays there until someone drags it, which puts it on a whole square. It may take a few tries to pick up, from a little above and to the right of its middle, and the arrow keys do not move it before that. Upgrading again brings back the map's grid and unit. Its scale comes back too, decimals included, unless you changed **Grid Scale** on 1.9.0. The one you chose there is then kept, in the map's own unit: 10 ft chosen for a map in metres becomes 10 m.

**If you lined a map's grid up with its picture, or imported a Universal VTT file, and then go back,** 1.9.0 stretches the picture across the map again, so the walls, lights and tokens may no longer sit on it. Leave that map's **Width**, **Height** and picture alone there, and upgrading again puts everything back. If you do change one of them, change it back on 1.9.0 before you upgrade again. If you upgrade without that, the walls and lights stay off the picture, and you have to place them again by hand. Fog you reveal on 1.9.0 keeps its squares, which lie over other parts of the picture once you upgrade: cover that map's fog again before your players open it.

**If you rolled for a creature that only some of your players saw and then go back,** 1.9.0 shows that roll to you alone. Those players have it in their dice log again once you upgrade.

### Added

- **A map can have no grid.** ([#104](https://github.com/CheekyChinchilla/CozyVTT/issues/104)) Set **Grid** to **None** in **Create Map** or **Edit Map**, and tokens go exactly where they are put, by mouse, finger or arrow key. Every map you have keeps its squares. See [Maps with no grid](docs/GM_GUIDE.md#maps-with-no-grid).

- **A map can be laid out in hexes.** ([#104](https://github.com/CheekyChinchilla/CozyVTT/issues/104)) Set **Grid** in **Create Map** or **Edit Map** to hexes in rows or in columns, and line them up with the ones printed on your picture. Tokens stand on hexes, distances read "15 ft (3 hexes)", and fog of war is still painted in squares. See [Hex maps](docs/GM_GUIDE.md#hex-maps).

- **A grid can be lined up with the squares printed on a map's picture.** ([#104](https://github.com/CheekyChinchilla/CozyVTT/issues/104)) Tick **Line the grid up** in **Create Map** or **Edit Map**, or click **Apply** on a detected grid. What is on the map follows the picture, and a move of a square or more resets fog and explored areas. See [Lining the grid up with your picture](docs/GM_GUIDE.md#lining-the-grid-up-with-your-picture).

- **A map can be in feet, metres, miles or kilometres.** ([#104](https://github.com/CheekyChinchilla/CozyVTT/issues/104)) Choose its **Distance Unit** and **Grid Scale**, now with decimals too, in **Create Map** or **Edit Map**. The ruler, carried tokens and spell areas read in that unit, and every map you have stays in feet. See [A map's unit and scale](docs/GM_GUIDE.md#a-maps-unit-and-scale).

- **On a map with no grid, distances are a straight line, and spell areas go exactly where you click.** ([#104](https://github.com/CheekyChinchilla/CozyVTT/issues/104)) The **Ruler** and the distance shown while you carry a token read "17 ft", with no count of squares. A player's ruler starts at the middle of their token. See [Measuring and Area Templates](docs/GM_GUIDE.md#measuring-and-area-templates).

- **Edit Token changes a token's size.** Choose another under **Size**, for a creature that is enlarged or a size picked wrong when the token was made. On squares the token grows from its bottom left corner, on hexes it stays as near as it can to where it stood, and it is kept inside the map. See [Changing a Token's Size](docs/GM_GUIDE.md#changing-a-tokens-size).

- **You choose a custom creature's size and display mode.** The Creature Library's form has **Size** and **Display Mode**, which tokens placed from the creature take. One made from scratch was always 1×1 and Pog before. See [Creating Custom Creatures](docs/GM_GUIDE.md#creating-custom-creatures).

- **The Token Manager opens the token editor.** The pencil on each token in its list does what **Edit Token** on the map does, and the keyboard reaches it. See [Token Roster](docs/GM_GUIDE.md#token-roster).

- **A key opens a door's menu.** **D** on the map opens the menu of the door nearest the selected token, and **D** again goes on to the next, with the menu open or once **Esc** has closed it. See [Keyboard Shortcuts](docs/PLAYER_GUIDE.md#keyboard-shortcuts).

### Changed

- **Changes for scripts and integrations.** See [API changes in the next release](docs/api-changes/unreleased.md).

- **The backend may use up to 768 MB of memory, up from 512 MB.** Every kind of large work at the same moment fits in it. On a server with 1 GB, set `BACKEND_MEMORY_LIMIT=512M` in `.env`; a value already there is kept. See [Backend memory](docs/DEPLOYMENT.md#backend-memory).

- **The guide has an optional step for a backend run without Docker on a server with little memory.** Three settings make it hold less under heavy work. See [Optional: use less memory under heavy work](docs/DEPLOYMENT.md#optional-use-less-memory-under-heavy-work).

- **A Universal VTT map arrives with its grid lined up.** ([#104](https://github.com/CheekyChinchilla/CozyVTT/issues/104)) The import uses the square size the file gives, decimals included, where it fits the file's picture. The picture was always stretched to whole squares before, and still is where the size does not fit; the Map Library then says so. See [Importing a Universal VTT file](docs/GM_GUIDE.md#importing-a-universal-vtt-file).

- **The spell area presets follow the map's scale.** At 10 ft a square they are 20 to 120 ft, where they were 10 to 60 ft, and the tool starts at 40 ft instead of 20 ft; at 5 ft a square nothing changes. A size can now hold a decimal, such as 7.5 ft. See [Measuring and Area Templates](docs/GM_GUIDE.md#measuring-and-area-templates).

- **A player with very many tokens sees by the first of them.** On a map with dynamic lighting and thousands of walls, the server looks through at least 6 of one player's tokens, and more than a hundred on most maps. What only the others could see is missing for that player. See [A light does not see for your players](docs/GM_GUIDE.md#a-light-does-not-see-for-your-players).

- **The GM is told when a token cannot see for too many walls.** Beside thousands of walls close together, on a map that thousands of them cross, or as one of very many tokens of one player, a token can see nothing, and a light can light nothing. A line over the GM's map names them and says what to do. See [A light does not see for your players](docs/GM_GUIDE.md#a-light-does-not-see-for-your-players).

- **Two of your tabs on one map you are preparing show the same thing.** An **Edit Map** save, and a token placed, changed or removed, shows in the other tab at once. You had to open the map again there before. See [Preparing a map while the table plays](docs/GM_GUIDE.md#preparing-a-map-while-the-table-plays).

- **The Map Library and Edit Map keep up with your other tabs.** A map you create, import, rename or delete in one tab shows at once in the others, in an open Map Library too. An open **Edit Map** shows what was saved elsewhere and keeps what you have changed in it. See [Adding Maps to Your Campaign](docs/GM_GUIDE.md#adding-maps-to-your-campaign).

- **A campaign export can stop before it is done, and says so.** It keeps you signed in while it runs, and stops when you sign out or hand the GM seat on, when it takes too long, or when it has taken long and others are waiting. Nothing is saved then, so export the campaign again. See [Exporting a Campaign](docs/GM_GUIDE.md#exporting-a-campaign).

- **The Activity tab names a deleted account's files that were left behind.** The server goes on trying to delete them for five minutes, and when it starts it writes a line about any that no line has mentioned yet. Such a file has no owner, so only an administrator can see it and delete it.

- **The page names one more reason why a sign-in through your provider could not be finished.** Your account may have changed while you were at the provider, as when it is given a new password. See [When a sign-in fails](docs/OPENID_CONNECT.md#when-a-sign-in-fails).

- **The library behind the backend's security headers moved to a new major version.** The headers sent are the same.

- **The library that hashes passwords moved to its current version.** Passwords set before the upgrade still sign in, and one set after it still signs in on the version before.

- **The library that animates panels, menus and cards moved to a new major version.** Opening and closing them, and dragging rows into a new order, should look and feel as before.

### Fixed

- **Fog no longer cuts a creature that is partly in the open.** A player sees all of a large creature once the square its centre is in is revealed, and the map around it stays covered. See [Fog and Tokens](docs/GM_GUIDE.md#fog-and-tokens).

- **A large map with dynamic lighting holds up the rest of the server less.** On a map with thousands of walls, a token put down could keep every other table waiting while the server worked out what each player sees. It now does that a little at a time, and answers everyone else in between.

- **The page says so when it cannot load the map.** It showed the map without its tokens, or as it was before the connection was lost, and gave no sign that anything was missing. It now says so over the map, with a button to try again. See [I lost connection mid-session](docs/USER_GUIDE.md#i-lost-connection-mid-session).

- **Something that was saved is no longer reported as failed.** It could be for a GM hand-over, a session's notes, a character template, a file moved to another library and an invitation to the server, when the server could not look up one more thing afterwards. After such a hand-over the open pages also kept the old roles until they were reloaded.

- **The table is up to date once the page has loaded.** What changed in the moment between the page reading the map and its connection being ready was missed until you reloaded: a creature hidden or moved, fog of war switched on, another map, a message in the chat. It is now read again.

- **A new GM has the locked doors and the lights that are switched off as soon as they take the seat.** Until the page was reloaded, a locked door showed as a closed one and those lights were missing. They stayed on the map of the GM before them.

- **A token moved again straight away keeps up with you.** A second arrow key or drop within a moment of the first could leave the token drawn on its earlier square, before it jumped to the new one. See [Moving Your Token](docs/PLAYER_GUIDE.md#moving-your-token).

- **A token goes back where it was when its move could not be saved.** While the server was too busy, or after many quick moves, your screen could keep it where you dropped it until you reloaded the page. It now returns to its place on every screen, and a message says so.

- **What you do at the table while you are not connected is put back.** A token you moved stayed where you dropped it on your own screen, though nobody else saw it move. It now goes back at once, and one message says why it was not sent.

- **A token's details say why you cannot move it.** While the session was paused or had ended, your own token's details said that it was not yours. They now give the true reason, and the **Ruler** no longer asks a spectator to place a token.

- **Adding a token again adds it once.** When the server did not answer in time, the token could come onto the map all the same, and trying again put a second one beside it. You now get the one there is.

- **Being signed out no longer loses what you are writing.** A chat message, a note, a document, a roll, a label for the map, your profile, a setting or a half-filled form went with the page when it turned to the sign-in page. It now stays, and a notice says how to sign in again in another tab and then send or save it. See [I was signed out while I was writing](docs/USER_GUIDE.md#i-was-signed-out-while-i-was-writing).

- **A secret roll that could not be made is still secret when you try again.** The tick in **Secret Roll** was gone by then, so the second try went out for everyone to see.

- **A roll you typed in the Roll... menu stays there when it cannot be made.** The menu closed as you pressed **Roll**, and took what you typed with it. It now closes once the roll is made.

- **A server that is too busy says so.** While the database was busy for several seconds, a change you saved failed as if something were broken. The message now says that the server is busy and that nothing was done, so you can try again in a moment.

- **A request no longer waits for ever on a database that has gone.** Where the database's machine lost power or its network dropped, a request already sent to it could wait for as long as the backend ran. It now fails after a while, and the next one uses a new connection.

- **An export that fails says what to do next.** Where something in front of the server answered in its place, such as a proxy, the page said only that the campaign, the map or the character could not be exported. It now says what happened and what to try.

- **Enter goes on from every box that asks for a password.** It did nothing in **Regenerate** for an API key, nor on any step of the first setup, where only the button worked.

- **A quick second press of Next in the setup wizard no longer acts on a step you have not seen.** It could go past **System Configuration**, where public registration is set, or finish the setup before its review was shown. A new step now takes no press in its first moment.

- **A test email that fails says to check your SMTP settings.** **Settings** in the Admin Panel showed the mail server's own reason and nothing else.

- **A character sheet says plainly when the server did not answer in time.** A slow save showed a technical message with a count of milliseconds. It now tells you to check your connection and try again, and what you typed stays in the form.

- **A duplicated token lands on a free square.** It went one square along and one up whatever stood there, so two copies of a token lay on each other, and the copy of a large creature covered part of it. See [Placing Tokens on the Map](docs/GM_GUIDE.md#placing-tokens-on-the-map).

- **A token larger than its map one way is added beside the others.** On a map two squares high, **Add to Map** put each creature three squares wide where you were looking, on top of the last. It now goes on the nearest free squares along the map.

- **A token larger than 10×10 can be duplicated.** An older version may have left one on a map, and **Duplicate Token** failed on it. The copy is now made as large as a token may be, with a message that says so, and **Save as Template** and **Place on Map** do the same.

- **A token's hit point bar and badges stay in view beside other tokens.** A token put on the map later, right below it or reaching over its edge, covered part of them. They now lie over the pictures of the tokens beside it; a token standing on another still covers what is under it.

- **The hit point bar of a long picture turned on end stays over the picture.** It kept the width the picture has lying down, and reached over the tokens at both sides.

- **Players see nothing of a creature that stands under a Full Art picture at least as large.** Parts of its ring, hit point bar and badges showed past the edges of the picture; now only you and the player who controls it see it. To keep a creature secret, use **Hide from Players**: covering it does not. See [The Campaign Roster](docs/GM_GUIDE.md#the-campaign-roster).

- **A token's condition badges stay inside the token.** They stood over the square above it, and zoomed out they ran several squares to each side. They are now in its lower half, with those that have no room counted in the grey **+N** badge; zoomed far out there are none until you zoom in, and a token's details name its conditions.

- **A turned Full Art token is hovered and picked up where you see it.** A click on the part of its picture that reached over the squares beside it missed it, and the card at the bottom left named a creature hidden under it. See [Turning a Token](docs/GM_GUIDE.md#turning-a-token).

- **The arrow keys move a token that stands between two squares.** One left there by an older version or a script stayed where it was at every press, until it was dragged. A press now puts it on a whole square.

- **A double click on the button that answers a question counts once.** The second click could do the same thing again as the question closed, so **Import** could make two copies of a Universal VTT map, and **Delete** could report an error for a map already gone.

- **Quick presses in Edit Token are saved in the order you made them.** Two a moment apart, such as damage taken off twice or one **Disposition** and then another, could reach the server the other way round, and the first was then the one kept.

- **A Darkvision or Facing you are typing in Edit Token stays as you type it.** It was replaced when the same number was changed on another screen before you left the box. A name, an initiative or notes that another screen saved just as you typed them no longer go over a later change there when you leave their box.

- **The Lights panel's sliders follow a light that is changed on another screen.** Once you had moved one it kept its own number, and moving the other could put that number back on the light. A screen reader now names both sliders.

- **The map can no longer be narrowed to a sliver on a computer.** It now keeps at least 30% of the width. Double-clicking a divider, which could hide the party panel or squeeze the map, now puts a column back to its usual width.

- **The Map Library's Close button is on the screen on a phone.** It was past the right edge, and part of **Create Map** too on the narrowest phones. **Import UVTT** and **Create Map** now have a row of their own under the title.

- **The choices in Create Map and Edit Map are big enough for a finger.** On a touch screen the **Grid Scale** buttons, the **Diagonal Movement** choices, the tick boxes and the **Clear** beside a picture are at least 44 pixels tall, as the other buttons there are.

- **The Creature Library's results can be reached whatever is above them.** **Favorites** and the SRD credit could fill a phone's screen, or **Favorites** and the creature form a computer's, and leave the results no room. Favorites and results now scroll together, and in a low window the form takes the list's place.

- **Token Templates keeps at least two templates in sight beside its form.** In a low window the form left the list room for one. Where the two do not fit together, the form takes the list's place.

- **The creature and token template forms ask before throwing away what you typed.** **Cancel**, the ✕, closing the panel, **Edit** on another row, the button for a new one, the browser's Back and a reload each dropped it at once. A slow save no longer closes the form opened after it. See [Creating Custom Creatures](docs/GM_GUIDE.md#creating-custom-creatures).

- **Closing a creature or token template form takes you back to where you were.** Keyboard focus was lost; it now returns to the button that opened the form. A panel closed with its form up opens on its list the next time, where it showed the form again.

- **The Creature Library's CR filter shows the whole rating.** It was too narrow, so **All CR** read "All C".

- **A creature's CR stays on one line on a phone.** Beside a long creature type in the **Creature Library**, a rating such as "CR 1/4" broke onto two lines.

- **Fit to Screen shows the whole of a very large map.** It stopped at 10%, as **Zoom Out** and the mouse wheel did, so a map of 500 squares could run past the edges of the view. Grid lines too close to tell apart are left out until you zoom in, in the preview of **Create Map** and **Edit Map** too. See [Moving Around the Map](docs/USER_GUIDE.md#moving-around-the-map).

- **A die that a roll dropped no longer wears a critical's colour.** A dropped 20 or 1 stayed green or red under its strike in the dice log. A dropped die is now drawn in the muted text colour, and its number can be read.

- **Small text is easier to read, in every theme.** Hints, labels, times, counts and the words in an empty box were too faint, more so on dark themes' panels and the map's tool panels; the hint in an empty box is also slanted, so it is not taken for something typed. On a sheet's coloured header the words are clearer, and **Amber Gold** and **Golden** end in a lighter gold.

- **The boxes you type and choose in have an edge you can see, in every theme.** Their outline was so faint that a box on a form or a character sheet was hard to find. The box you are in now has a clear ring, one whose entry is refused has a double red line, and switches and the boxes to tick on a Horror d100 sheet's skills show too.

- **The words in a dropdown are easy to read in dark themes.** The lists of a character sheet's editor, most of all Fantasy d20's, stood on a grey that took the words away.

- **You can see where the keyboard is in every theme.** The ring round a button, a tick box, a slider or a link was faint, or lost on a sheet's header and the map's dark tool panels. Every control now has a clear one, whole at the edge of a list that scrolls, and a mouse click leaves none on a button.

- **What you reach with Tab comes wholly into view.** In a row that scrolls, such as the drawing tools on a phone or the Admin Panel's tabs, it could stay half past the edge, and in the **Map Library** and the side panels under the heading at the top. On a phone the Admin Panel's tabs have no scrollbar to lie over them.

- **The token editor opens to the keyboard.** The focus stayed on the button behind it, and **Tab** did nothing. **Tab** also stays inside a window whose last control is hidden or is an option you have not picked.

- **A button's tip no longer makes the page scroll.** The one of **Hide session panel** ran past the window's edge, and the whole campaign page moved.

- **The box you type a map's label in shows on any picture.** An empty one was a faint dashed line. It now has a black and a white ring, in the drawing tools and **Mapmaker**.

- **Outlined buttons and those that offer a choice have an edge you can see.** The ones not chosen were barely outlined, and a sheet's **Roll mode**, a new document's format and a user's rights showed the chosen one by a pale tint. The chosen one now has a line inside its edge, and a screen reader says which it is, in **Atmosphere** and **Campaign Settings** too.

- **The buttons in the dark tool panels over the map have an edge you can see.** In the GM's fog, light and wall panels, the drawing tools and **Mapmaker** they were hard to tell from the panel. The one you chose now has a double line, and in the GM's panels a screen reader says which it is.

- **The open tab beside the map stands out in dark themes.** The icons of the other tabs were as light as its own. They are softer now, on the bar at the foot of a phone's screen too, and the line under the open tab is clearer.

- **The line under a character sheet's open tab shows on every header colour.** It was drawn in the header's colour alone, which a white or an amber one hid. It is now in the theme's colour, with the header's over it.

- **The box that picks a light's own colour is whole.** In the GM's **Lights** panel it was a sliver beside the colour's code.

- **The buttons and panels over the map read in every theme.** The map showed through the toolbar, the menus, the readouts and a token's details, the picture on a tool that was on faded under the pointer, and **Preview Player View** was a pale slab in dark themes. Those panels are now solid, a tool that is on has a ring that shows with the pointer on it, and a screen reader says whether spirit tokens are shown.

- **The notice that you were signed out can be read in Mapmaker's panel.** Its words were dark on the map's dark panel. On a character sheet the small labels are clearer too, such as **Equipped** beside an item and **OVERLOADED** on Fantasy d20's bulk.

- **The label for your role on a campaign's card is filled with its colour.** On the dashboard the colour lay behind the word **GM** or **Player** alone, inside a grey outline.

- **Your own role in the Admin Panel's user list is as clear as the others.** It was faded because you cannot change it yourself. So was the note in **Invite Player** that email is not set up.

- **The dashboard fits the narrowest phones.** On a screen 320 pixels wide it scrolled sideways. **Import** and **Create Campaign** now go under the heading where there is no room beside it.

- **Mapmaker and the GM's tool panels are whole on a small laptop screen.** Where they were taller than the map their scrollbar took part of their width, so they scrolled sideways, and Mapmaker's heading or its **Done** button was cut off.

- **A character sheet's name and experience no longer touch.** In the 5E and Fantasy d20 editors the two boxes met on a screen 1280 pixels wide.

- **The Horror d100 editor asks for a character's name.** **Save** with the box empty was refused by the server and marked nothing; the box is now marked with what is missing, as in the other editors. A line in **Possessions** that begins with spaces and a dash no longer has the whole sheet refused.

- **A sheet no longer drops the description of a feature that has no name.** In the 5E and Fantasy d20 editors, saving with a feature's name empty removed the whole feature and said nothing. **Save** now asks you to name it or remove it, and still leaves out a row that is wholly blank.

- **A sheet shows an entry that has no name, and its editor says at once which one it is.** Without a name, a feature, a 5E skill of your own and a Fantasy d20 character's allies were left off the sheet, text and all, and the editor asked for one only at **Save**. A red box now lists them as the editor opens, and each line goes to the box to fill in. See [The Character Editor](docs/USER_GUIDE.md#the-character-editor).

- **A box Save asked you to fill in is no longer marked once you have.** In the Fantasy d20 and Horror d100 editors it stayed red, and in the list above the sheet, until you pressed **Save** again.

- **The Asset Library's search box shows all of its hint.** The words were cut off, and now read "Name or tag". On a window 1024 to 1240 pixels wide the box had shrunk to its magnifying glass; the lists beside it now go on a second row there.

- **The map's toolbar fits the narrowest phones.** On a screen 320 pixels wide its last button, **More**, ran past the toolbar to the screen's edge.

- **The AoE Shape panel leaves a phone's map in view.** It covered more than half its width, and a selected token's details lay over its foot. It now sits across the top, or at the left on a phone turned sideways, clear of the details, and folds to its row of shapes. See [The campaign page on a phone or tablet](docs/USER_GUIDE.md#the-campaign-page-on-a-phone-or-tablet).

- **Holding a token on a phone turned sideways no longer covers the map's controls.** On a small one **Put back** lay over **Preview Player View** and the distance carried. That distance is now in the token's details, which are left out where they do not fit. See [On a touch screen](docs/PLAYER_GUIDE.md#on-a-touch-screen).

- **The magnifying glass in a search box can be seen.** It was a pale smudge in the **Creature Library**, **Token Templates**, the Character Templates page and the Admin Panel, because the box blurred it.

- **Create Map and Edit Map call Fantasy d20 by its name.** The **Alternating** choice under **Diagonal Movement** read "ORC d20 default", and now reads "Fantasy d20 default".

- **Grid detected gives the size a picture's squares really are.** It gave every size as a multiple of 5, so squares of 64 pixels were offered as 65, and it could be several pixels out on a large picture.

- **A Grid detected suggestion you dismiss stays away.** It came back when you picked another picture and then the first one again.

- **The wall brush follows the lines of the picture on every map.** With **Snap to grid** off it looked in the wrong place wherever the picture was not exactly the map's size in pixels.

- **Darkness on a lit map no longer has a thin line round it.** Where a player could see nothing, the map showed through as a faint line just inside its edges.

- **The Token Roster tells tokens without a picture apart.** Each was the same plain grey circle. It now shows the token's first letter in the colour the map gives it. See [Token Roster](docs/GM_GUIDE.md#token-roster).

- **The Spirit Layer panel follows a spirit token that moves.** It went on naming the square the token stood on before. The words beside its two switches also no longer touch the buttons.

- **A spirit layer shown or hidden by a script changes the table at once.** Players' maps kept its tokens, or went without them, until something else on the map changed. A program that sets it over the API now does what the GM's switch does.

- **A new width or height covers the map again on every screen at once.** A page already on the map kept the squares that were revealed and explored before, so players could see parts you had not revealed until they reloaded it. **Edit Map** now says that both start again, and asks first. See [Adding Maps to Your Campaign](docs/GM_GUIDE.md#adding-maps-to-your-campaign).

- **A fog box drawn just as the map's size is saved in another tab no longer reveals the wrong squares.** The box is left out, and the fog on your screen is put right.

- **Reset explored areas reaches every player's screen.** Ground a player was uncovering at that moment could stay on their map, and when the server's database was busy all of it stayed until they reloaded it.

- **Two quick edits of a map leave every screen on the later one.** The earlier map, or its walls and lights, could arrive last and stay until a reload. When the server's database was busy for a moment, an edit, a wall or a dropped token could also reach nobody's screen; CozyVTT now tries until it does.

- **Making a map smaller keeps its tokens on it.** When you save **Edit Map**, a token past the new edge moves inside, and everyone sees it there. It used to stay outside the map. See [Adding Maps to Your Campaign](docs/GM_GUIDE.md#adding-maps-to-your-campaign).

- **A screen reader says which choice is picked in the Token Manager, the creature form and the asset screens.** **Token Type**, **Disposition**, **Place on Layer**, an asset's type, where to save or move it and the tag filters showed it by colour alone. A tag's remove button now has a name.

- **A file to upload, a character's portrait and a character file to import can be chosen with the keyboard.** The drop box in **Upload Asset**, the portrait in a sheet editor and **Choose File** took no focus or key press. Tab now reaches them, and Enter or Space opens the file picker.

- **A click in the drop box of Import Character or Import Template opens the file picker.** It read "or click to browse", and only **Choose File** did anything.

- **A screen reader says whether a folding heading is open.** **Filters**, **Favorites** and **Advanced Stats** in the Creature Library, a row and **Stat Block** in Token Templates, the headings of a creature's stat block, the Token Roster and the Initiative Tracker showed it by an arrow alone.

- **A sheet asks before it drops a change you made with the keyboard.** A colour chosen, a skill ticked or an entry added with **Enter** or **Space** did not count as unsaved, so **Esc** closed the editor and the change was lost.

- **Cancel and the browser's Back ask before a sheet's changes are dropped.** In the Character Editor, **Cancel** went back to the sheet and Back left the page, and what you had changed was lost. The page's heading and the keyboard also follow once the editor closes.

- **Passing through a box no longer counts as a change.** Clicking into an empty number box of a sheet and out again put a default in it, and closing the editor then asked about changes nobody had made. The spirit realm's custom hue was saved again in the same way.

- **Edit Template asks before it drops a name or description you typed.** Only changes to its sheet made it ask.

- **Editing another session's notes, or another saved roll, keeps what you typed in the first.** The first closed at once and its words were gone. Both stay open now, each until you save or cancel it. See [Editing or clearing a past session's notes](docs/GM_GUIDE.md#editing-or-clearing-a-past-sessions-notes).

- **The browser's Back and a reload ask before a document you are writing is lost.** Only closing its window did.

- **CozyVTT asks before something shown once is lost.** A new API key, new backup codes and a user's temporary password went at once when you signed out, left or reloaded the page, or pressed a button there that closes them. They also stay on the page when your sign-in ends meanwhile, and the page that sets up two-factor authentication now asks on Back too.

- **New backup codes always show once they are made.** Folding the form away on your profile while they were being made lost them, and the old ones had already stopped working. They now show whatever you pressed meanwhile, until you click **Done**.

- **A character card's menu opens from the keyboard.** **Enter** or **Space** on its three dots opened the character's sheet instead of the menu. A screen reader now finds two buttons, the card's and its menu's, where it could read the whole card as one.

- **The roster's characters and the dashboard's cards can be reached with Tab.** **Enter** on a character in the **Campaign Roster** opens its sheet and the menu key its menu, and a card on the dashboard opens its page. They answered only a click or a tap.

- **Ctrl + Shift + Z redoes a wall change.** The list of shortcuts named it, and only **Ctrl + Y** did it. Both, and **Ctrl + Z**, now work with Caps Lock on too.

- **The menu key puts the keyboard in a combatant's menu.** The menu key or **Shift+F10** on a name in the initiative tracker opened the menu and left the keyboard on the name.

- **The arrow keys choose a new document's format and who can read it, and what an API key may do.** Each answer took a press of **Tab** of its own, and the arrows did nothing.

- **A screen reader says which row or card a button or a box is for.** Buttons such as **Set Active** and **Edit**, and boxes such as **Equip** and **Attack Bonus** on a sheet, had the same name on every one, or none. Each now names its row or card, from character sheets to the Admin Panel, and those with one name say their place, such as "Goblin (2 of 3)".

- **A button that works for a moment keeps the keyboard.** **Duplicate** in the **Token Roster**, **Roll** in the **Dice** panel and others turned off while they worked, and a browser may take the keyboard off a button that is off. Each now keeps it, does nothing more until it is done, and tells a screen reader that it is off meanwhile.

- **The keyboard stays near a row or a panel that goes away.** After you removed a row or an entry of a sheet, deleted a map or a document, or pressed a button that goes away or turns off, the focus was on nothing and a screen reader lost its place. It is now on the row beside it, the list, the group of buttons, the window or the page.

- **The keyboard starts on a page's title when you go to another page.** A link, a button or being sent somewhere, such as to the dashboard from a campaign you are not in, left it on nothing. A screen reader said nothing of the new page.

- **A character or a campaign that cannot be opened has a title on its page.** Its page had no main heading, so a screen reader's list of headings did not say where you were.

- **Clear search leaves the keyboard in the search box.** Pressed with **Enter**, the cross in the box of the **Asset Library**, **Character Templates** and the Admin Panel's **Assets** tab left it on nothing.

- **A page that stays after you were signed out offers the way back in.** The two-factor set-up and the page to choose a new password said only that you must be logged in. Each now has **Sign in**, which asks first if something on the page would be lost.

- **A page that could not load something says so in plain words.** The Admin Panel, the chat, a character's page, **Create Character**, **Import Character** and the connection to a campaign could show a technical line with a status code instead. They show what the server answered, or what failed.

- **A message about something that failed says what to do next.** Many said only that it had failed. They now say whether to try again, reload the page or choose another file, or to look first where the thing may have been made all the same, so that you do not end up with two campaigns or two maps.

- **A message that something failed is brought into view.** In a list you had scrolled, such as the Map Library after a map could not be deleted, it came up at the top, out of sight on a phone, and the button seemed to do nothing. The list or page now scrolls to it, unless you have gone on typing or scrolling since.

- **Something too large for your server says so.** When the web proxy in front of CozyVTT refused a picture or another file for its size, the message said only that it had failed. It now says that it is larger than the server takes, and that the server's administrator can raise the limit.

- **Load more keeps the keyboard in its list.** It stayed on the button, below everything that had come, and with the last of the list the button went and the keyboard was on nothing. It now goes to the first of what came each time, and in the chat to the oldest message that came.

- **A second press of Enter no longer loses a new API key.** The keyboard started on **Done** as the key showed, so pressing **Enter** twice on **Create key** or **Regenerate** closed the window before anyone had read it. It now starts on **Copy**, and the button that puts away a key, a temporary password or backup codes does nothing in the first moment.

- **The keyboard is on Copy as a temporary password or new backup codes show.** After **Create User** and at the end of a two-factor set-up it was on nothing. Back on your profile after the set-up, it is on **Backup Codes**.

- **A screen reader names the scope list and the page arrows of the Admin Panel's Assets tab.** The button that clears the search there has a name too.

- **What opens under a row of the Admin Panel fits a phone.** A temporary password and its **Copy** button, the reset and delete panels of a user and the list of campaigns to move a file to ran off to the right. They now stay in the screen while the table scrolls sideways.

- **The panel you asked for last is the one that opens under a user in the Admin Panel.** After **Delete** on one user, **Pwd** or **MFA** on another could leave both panels open, or the wrong one.

- **Typing and new messages stay quick in a long chat.** Each letter typed in the chat box, and each message that arrived, drew every message on screen again, up to 800 of them. Only what changed is drawn now.

- **Typing stays quick beside a long list.** Each letter typed in the Creature Library, the token templates, the Token Manager, the Dice panel, a past session's notes or the Admin Panel drew everything listed there again, and a change to one token or combatant the whole Token Roster or initiative order. Only what changed is drawn now.

- **One week, one month and one unread message are written as one.** Campaign and character cards and the Chat tab's badge used the plural for them.

- **Back from your profile no longer returns to a two-factor set-up that is over.** One press goes to the page you were on before, after **Done** and after **Cancel**.

- **A player removed from the campaign while editing a character goes to the dashboard once the changes are saved or discarded.** The page stayed on a table that no longer answered, with a notice that the changes were still open. A removal in the moment after the first character typed no longer closes the editor.

- **A character saves at the first press after its player leaves a campaign.** With its editor open as they were removed or left, **Save** said that the character had been changed somewhere else, and it took a second press. What the GM did change is still shown first.

- **The browser's Back no longer goes straight back to a campaign you were just sent away from.** After you were removed with a panel open on a phone, or opened a campaign that was gone, Back opened it again, was refused and sent you to the dashboard a second time. The dashboard now takes the campaign's place.

- **Back works at once after you sign in again where a sign-in ended.** The page was in the browser's history twice, so the first press seemed to do nothing.

- **Esc puts away the ruler and the two fog box tools.** The list of shortcuts said it lets go of the tool you have up, and it did for every other one. A start you clicked for the ruler, or a box you are dragging, is dropped first. See [Measuring and Area Templates](docs/GM_GUIDE.md#measuring-and-area-templates).

- **A sheet that could not be saved says so once, and says when you may no longer edit it.** The 5E, Fantasy d20 and Horror d100 editors added a second message that asked you to try again. If your role changed while the sheet was open, such as to spectator, the message now says that saving will not work and to copy what you want to keep.

- **What you can press in a notice is large enough to hit.** **Retry** and **Discard** under a chat message that was not sent, and **Dismiss** and the links in the lines at the top of a page, were as small as their words. The lines at the top are a little taller for it.

- **Shift and a click adds a short wall to the selection when you are zoomed out.** With every part of the wall close to one of its ends, the click took the end and dropped the walls you had selected. Where several walls are that close, the nearest one is taken.

- **A page or window says when something it needs could not be loaded.** When your campaigns could not be loaded, **Upload** in **Documents** left **Campaign** out of the choices and said nothing, and the same went for saved rolls, favorite creatures, the server's configuration in the Admin Panel's **Settings** and others. Each now says so, with **Try again**.

- **Skip to main content works on every page.** The link that comes first with **Tab** led nowhere at the table, in **Documents** and on a character's page, and after it the browser's Back had to be pressed once more on any page. Every page now has a main part a screen reader can go to.

- **A roll from a menu, a stat block or a character sheet shows its result when you cannot see the Dice panel.** With the panel closed, only a roll from a sheet gave a message, and none came while a sheet covered the open panel. Your own rolls alone give one, and only the newest shows. See [Rolling from your sheet](docs/PLAYER_GUIDE.md#rolling-from-your-sheet).

- **An initiative roll tells you what you got.** **Roll Initiative** closed its menu and showed nothing unless the **Initiative** or **Dice** tab was open. A message now gives the token's name and its number when you can see neither. See [Rolling Your Own Initiative](docs/PLAYER_GUIDE.md#rolling-your-own-initiative).

- **A secret roll from a character sheet shows its result once.** With the **Dice** panel out of sight it opened the **Secret Roll** window and gave a message as well. Now the window alone opens.

- **A roll's message, and most others, no longer cover the top of a side panel.** They came up over the **Close** button and the controls at the top of **Edit Token**, **Token Manager** and the other panels. They now stand beside the panel, or on a phone or tablet at the foot of the screen, where the panel's last controls can be scrolled clear of a message of two lines.

- **A roll's message no longer covers the buttons of a character sheet.** The messages that come up over the page lay on **Save** and **Cancel** on a phone, and on the right-hand roll buttons on a computer. Over a sheet one now shows at a time, at its foot, with a long roll cut short; a long error on a phone can still reach over the lines above until it goes.

- **The notice telling an administrator to set up two-factor authentication goes once it is set up.** It stayed on every page until you reloaded.

- **The notice that few backup codes are left goes once you make new ones.** After a sign-in with a backup code it stayed on every page, with the old count, until you clicked **Dismiss**.

- **A refusal to turn off two-factor authentication, or to make new backup codes, is shown with its form folded away too.** It was lost if you had folded the form away while the server was answering.

- **A small menu closes when Tab leaves it.** **Copy** in Token Templates, **Add Section**, a sheet's colours and the menus of character cards, the map, the roster and the initiative tracker stayed open over the page. The arrow keys now go through each, and **Esc** closes it with the keyboard back where you opened it from.

- **A screen reader says whether more menus and sections are open, and which roll mode or theme colour is picked.** This covers **Backup Codes**, **Disable**, **Roll mode**, **Copy** in Token Templates, a character card's menu, **Add Section** and **Change theme color**. A Flexible sheet's section buttons now name their sections, and the list in **Assign to Campaign** has its name.

- **A screen reader reads more notices as they come up.** A failed **Copy**, what **Profile** or the sign-in settings saved, a moved asset, a full list on a sheet, a drawn map too large to make and the outcome of importing a map, creatures or a character file were often passed over. A moved asset's note could also disappear unseen.

- **A screen reader reads an error as it comes up.** A failed save, a refused form or a page that did not load showed its message and said nothing, and a refused box was not read with its message. The boxes at the top of a sheet's editor, such as Fantasy d20's **Ancestry**, now say when they were refused.

- **A second press of Add Section closes its list.** On a Flexible sheet, pressing **Add Section** with a mouse or finger while the list was open left it open.

- **A screen reader names the boxes of the token template form, the creature form and Add Token.** The same goes for the asset screens, vibe periods, **End Session**, two-factor setup, **Profile** and **Edit Token**. Boxes, lists and rows of buttons there had no name or were read by their example, and clicking a label now goes to its box.

- **The square shown in the corner of the map is right as soon as the map's size changes.** After a new height or grid size was saved in **Edit Map**, it named the old square until you moved the pointer.

- **A wall, a door, a light or fog you change goes back to how it was when the change is not made.** Your screen went on showing it, so ground you had covered could still be open to your players, and a wall you split could be left with a gap. A message now says why, and the initiative order and the ambient sound's volume go back too.

- **A wall that could not be added leaves the line you are drawing at once.** It stayed there as a thin line until **Done**, and the next wall started where it ended. The line now goes on from the point before it.

- **Opening and closing a door again and again no longer keeps the map from everyone.** On a map with dynamic lighting, what players see is sent a moment after a door, wall or light changes. Each change started that wait again, so a creature could stay unseen, or in view, for as long as someone went on.

- **The GM's secret rolls show in every window the GM has open.** On a second screen or device, one appeared only after loading the page again. An initiative roll for a hidden creature no longer opens the **Secret Roll** window on each of them.

- **Another GM's secret roll no longer says that a player made it.** Pointing at its **Secret** mark in your dice log now says who it is hidden from.

- **A player whose initiative roll could not be saved can roll again.** It counted as their one roll for the fight, and only the GM could give them a number.

- **A token put down stays where it was put on everyone's screen.** After a quick move, other people at the table could go on seeing it where it had been carried, until it next moved.

- **A token's details and menu close when it leaves your map.** After the GM removed or hid the token, or it went out of sight, its details stayed until you moved the pointer, and its menu until you clicked.

- **A map with a damaged entry among its tokens, walls or lights opens, and all three can be used.** Players could not open such a map, and nobody could change the list the entry was in. CozyVTT now passes over it, and it stays stored until an edit replaces all the map's walls or lights at once.

- **A campaign that holds a token with a damaged picture can be exported.** The export failed where the picture was stored as anything but text. The token now goes into the archive without one.

- **A Universal VTT file gives its picture's square size with decimals.** It was rounded to a whole number, and a photo taken with the camera on its side was measured before it was turned upright, so another program's grid did not fit the picture. See [Exporting a Universal VTT file](docs/GM_GUIDE.md#exporting-a-universal-vtt-file).

- **A damaged Universal VTT file is refused with a reason that can be read.** The Map Library showed an internal error text for one that holds only `null`, and for some with a map height that is not a number. Others of those were imported at a height guessed from it.

- **A map imported from a file with only spaces for a name is called "Imported map".** Its name was blank in the Map Library, and **Edit Map** could not save it.

- **A token whose stored position is damaged no longer sees from the wrong spot.** On a lit map its player could be shown what can be seen from a corner. Until the GM puts it down, only the GM is sent it, its details say **No place on the map**, and it cannot be duplicated.

- **A damaged wall no longer shows players what stands behind the others.** With lighting on, one stored without readable ends could open a gap in every other wall for a player's token. CozyVTT now passes over it when it works out sight.

- **The glow around a player's own token stops at a wall.** On a map with dynamic lighting, a token standing close to a closed wall lit the dark on the far side faintly. It showed nothing of what was there, and the glow now ends where the token's sight does.

- **A door or light stored in a damaged form works where it is drawn.** Players could not open such a door on a map with lighting or fog, and a light could show nothing on the map while players saw by it. Exporting and importing the campaign now keeps such doors, walls and lights.

- **A map with a damaged drawing on it can be resized again.** **Edit Map** could not save a new size, and near the drawing limit nobody could draw. What can be read of the drawing is now shown and moves with the map.

- **Making a map much larger keeps its walls and lights within reach.** One reaching far past the map's edge could be moved millions of pixels away, and importing an archive of the campaign then left it out. A wall that reaches the map now ends 500 squares from it, along the same line, and a light stops there.

- **A message about a value the server refuses names the value, in plain words.** On a form with a dozen boxes a message could say only that something was too big or missing, or be worded for a program. It now names the box and the most it can hold, and nearly every box for text stops there.

- **A map made larger is seen to its new edge at once.** On a map with dynamic lighting, what a token sees and a light reaches stopped at the old edge on pages already open, until the token, the light or a wall changed.

- **Changing the size of a very large older map keeps its drawings in place.** On the largest maps made before version 1.5.1, drawings near the far edge were pushed together on one line.

- **Importing a campaign keeps the fog of a map whose Grid Size was changed.** Such a map came in with every square hidden.

- **Damaged fog no longer shows players a square the GM did not reveal.** A square stored as anything but revealed or hidden counted as revealed. It now counts as hidden, and so do explored areas stored that way.

- **A token whose stored size is damaged counts as one square everywhere.** The map's tokens could fail to draw, or a player's token could see from the wrong spot.

- **A token whose stored darkvision is damaged counts as having none.** Its player's map could stop drawing on a map with lighting.

- **Import 5E SRD is waited for until it has ended.** The Creature Library gave up after 30 seconds and said that the import had failed, while the server went on with it. It now waits, and says in plain words how many it imported or why it could not.

- **A failed Universal VTT import says so when it left its picture behind.** If the server could not take the picture out again, it stayed among the campaign's assets and nothing said so. The message now names it, so you can delete it.

- **A failed import says so when it left a campaign behind.** If the server could not save the archive's files and then could not remove the campaign either, the window still said that nothing was imported. It now names the campaign and says where to delete it.

- **A mail server that does not answer no longer leaves you waiting.** An invitation or a reset link could keep the page until it gave up, and then say it had failed though it had not. The page now says after ten seconds that the email was not sent.

- **An invitation that could not be emailed says so when its account is still there.** The message always said that no account was created, also where the server had failed to remove it again.

- **A new campaign always has its GM.** If the server stopped in the moment between storing the two, a campaign was left that nobody could open, not even whoever made it.

- **A character sheet that was saved no longer says it was not.** When the server's database stopped answering just after the save, the page showed an error, the table was not told, and saving again was refused because the character had changed.

- **A save the server's disk never finishes no longer blocks the next one.** With the uploads folder on a network drive that had stopped answering, a document or drawn map being saved then could not be saved again until the backend was restarted. The stuck save is now given up, and the next one goes ahead.

- **Files nothing uses are no longer deleted while a backup is being restored.** The backup can bring back what uses them. The Admin Panel now asks you to check again once the restore has finished.

- **Deleting a campaign, an account or a file no longer goes on deleting files once a backup is being restored.** The backup may bring back what uses them. Those not deleted by then now stay, and the leftover files check in the Admin Panel finds any that nothing uses.

- **A restore whose sender leaves just as it begins no longer blocks the next one.** Every restore, and every **Create Backup**, was then refused as though one were running, until the backend was restarted.

- **What a restore overtakes no longer lands in the restored database.** A file still being sent as the backup was loaded was added to it, a change that waited then, such as the removal of a game system package, was made in it, and someone signing in just then stayed signed in. Its sender is now told that the instance is being restored.

- **A restore that is cut off no longer says that the database is unchanged.** The backup can have been loaded by then, such as where the connection to the database was lost. The Admin Panel and the restore script now say that it may have been, and ask you to restart the backend and see which data is there.

- **After a restore, an administrator's 7 days to set up two-factor authentication are counted from the restored data.** Until the backend was restarted they were still counted from what was there before, so they could end too early or too late.

- **Leaving just as a sign-in, a campaign import or export, or a map import begins no longer gets the next one refused.** The server went on counting it as under way until the backend was restarted. The next was told to wait for it, or that there were too many password checks from the address.

- **A picture taken out of a handout is gone for players as soon as the handout is saved.** They could still open it for as long as the server waited for another change of the same files.

- **A file an administrator moves to a campaign while its owner's account is being deleted is kept.** It could be deleted with the account's own files.

- **A campaign being deleted keeps nobody waiting while the server looks at what uses its files.** With many files that took a while, and its table could not chat or roll until it was over. All the files are now searched for at once, and one that another campaign starts to use in that time is kept and goes to its uploader.

- **Deleting an account with hundreds of files of its own no longer takes so long that the page gives up on it.** The page could say that it had failed while the account was being deleted all the same.

- **An account being deleted keeps nobody waiting.** Where the deletion had to wait for something else, every request from the pages that person still had open waited with it, and ten of those were enough for nobody signed in to be answered.

- **The limits on your notes, macros and API keys hold however many are saved at once.** Several sent together could go past them.

- **Two-factor sign-in set up in two tabs at once works with the one that was finished.** The other could still put a secret of its own in its place, and the codes of your authenticator app were then refused.

- **An invitation withdrawn just as you accept it says so.** The message was that it had already been processed.

- **A chat message that did not get through no longer starts the chat cooldown.** The countdown beside the box ran all the same, so nothing else could be sent until it was over.

- **A chat message that cannot be stored no longer stops the server.** If the database went away just as one was being stored, every table was disconnected until the backend had started again. The message is now answered as not sent, and can be sent again.

- **An initiative number given just before a creature leaves the order goes with it.** Set and removed in quick succession, or as the fight ended, the number could stay on its token.

- **Lists stay in the same order.** Your campaigns, a campaign's players and the maps a token can be moved to could change places after one of them was edited, and so could macros, notes or templates with the same time or name. A long **Creature Library** or list of templates could also show one entry twice and leave another out.

### Security

- **Your creatures' tokens under fog of war stay out of players' browsers until you reveal them.** They were sent before and left undrawn. On a map with dynamic lighting, a player is sent one once it is revealed and in their character's sight. See [What players' browsers receive](docs/GM_GUIDE.md#what-players-browsers-receive).

- **A creature under fog of war stays out of your players' initiative tracker until you reveal it.** It was listed for them with its name and picture, and its initiative roll was in their dice log. While it takes its turn, they see nobody's turn, and while they see nobody in the fight, no fight. See [Managing Turn Order](docs/GM_GUIDE.md#managing-turn-order).

- **A roll you make for a creature your players do not see no longer reaches them.** An attack from **Roll...** was in everyone's dice log, with the creature's name while it stood under fog of war. Only the players who see the creature, or have it in their initiative order, now get the roll, and revealing it later gives it to nobody else. See [Fog and Tokens](docs/GM_GUIDE.md#fog-and-tokens).

- **Changing a token your players do not see no longer tells their browsers that something changed.** Editing, adding or deleting a hidden creature, or one out of a player's sight on a lit map, sent them the whole map again, without it, and so did changing the notes of one they see. Giving a character a new token picture told them it had a token, even a hidden one.

- **How long a character's new picture takes to save no longer hints at what you keep from its player.** It took a little longer during a fight they were not shown, and while the character had a token hidden from them. The save is now answered first.

- **A light behind a wall or a closed door no longer glows on your players' side of it.** On a map with dynamic lighting they saw a warm half circle against the wall where it stood. A light now glows only on ground that it lights and they can see. See [A light does not see for your players](docs/GM_GUIDE.md#a-light-does-not-see-for-your-players).

- **A light your players' characters cannot see stays out of their browsers.** On a map with dynamic lighting every light that was on was sent, so a lit room behind a closed door was there to find before anyone opened it. A light is now sent once its glow falls on ground one of their characters sees and no fog covers. See [What players' browsers receive](docs/GM_GUIDE.md#what-players-browsers-receive).

- **On a map with dynamic lighting, players no longer hear of a move they do not see.** Putting down a creature out of a player's sight told their browser that it had gone, though it had never been there, and moving their own token named every creature out of its sight.

- **A creature that goes out of your players' sight while it is being dragged is gone for them at once.** For up to a second they could still be sent where it was carried, after you hid the spirit layer, closed a door on it, or put out the light it was in.

- **The picture of a creature your players do not see is kept from them too.** A picture from your **Personal** library opened for anyone at the table who had its address, while a token had it or it was in the **Creature Library**. It now opens for a player once they are shown a token with it, or it is listed in their initiative order. See [What players' browsers receive](docs/GM_GUIDE.md#what-players-browsers-receive).

- **The warning before a player deletes a picture no longer counts the creatures they do not see.** It counted every token, creature and template with the picture, hidden ones too. It now lists what they can see, and says "Somewhere you cannot see" when only something else uses it. See [Viewing and Managing Assets](docs/USER_GUIDE.md#viewing-and-managing-assets).

- **A security advisory against a library the backend's database migration tool installs is cleared.** CozyVTT does not use that library, and the update changes nothing in how the app behaves.

- **An email address written to look like one domain while being delivered to another is no longer sent to.** The mail library read some malformed addresses differently from other mail software. Such an address now gets no email.

- **Nobody outside a campaign can hold up its table.** Someone running a campaign of their own on the same server could send changes naming your map, and yours waited behind them. They were always refused, and are now refused before they wait.

- **What one person can have waiting on the server is limited.** Hundreds of large changes sent at once, or large maps kept busy in many campaigns, could stop the backend for want of memory. The limits are far above what playing takes, and a change past them is refused with a message.

- **Exporting a campaign with many large maps no longer fills the server's memory.** An export read all of them at once, which could stop the backend for everybody. It now reads one at a time, and an export may be asked to try again in a moment while others are under way.

- **Importing a campaign with very large maps takes about half the memory.** What was read of a map is let go of before the map is written, and long lists of drawings, creatures and token templates are written a few at a time.

- **A small damaged or hand-made campaign archive can no longer stop the server.** A few kilobytes could unpack to more than the server has memory for. Such a file is now left out or refused with the reason, and archives are read one after another, whoever sends them.

- **An upload the server has no room for no longer shows where the server keeps its files.** The message was the disk's own error, with the folder in it. It now says to try again, and the server log has the reason.

- **The form an upload is sent in takes little of the server's memory.** It may carry at most 20 text fields besides its file, and CozyVTT's own pages send six at most. A script that sends more is refused.

- **A player's report of explored ground can no longer fill the server's memory with squares the map does not have.** They were held until the next save, about a second later. They are now left out as they come.

- **One uploaded picture can no longer stop the server.** A small file can hold an enormous picture, and unpacking one to make its preview could take more memory than the server has. Previews are now made one at a time, and a very large picture of a kind that can only be unpacked whole is shown itself where its preview would be.

- **Opening a list no longer reads every large record behind it at once.** A campaign with many characters on long sheets, or many maps full of detailed creatures, could take more memory than the server has when someone looked at its players or asked what uses a picture. These are now read a few at a time, and lists leave out what no page shows.

- **Saving large maps and long sheets no longer uses up the server's memory.** The server kept what it had stored in the last hundred or so steps, a whole map's tokens or a whole sheet each time. It now lets go of each once it is stored.

- **A list of very many campaigns no longer fills the server's memory.** The campaigns on your dashboard, and all of a server's in the **Admin Panel**, were read whole, however many there were. The server now sends such a list as it reads it.

- **Opening one long character sheet many times at once no longer fills the server's memory.** Each request kept the whole sheet while it waited its turn at the database, and a page of the **Creature Library** was held whole. The server now has a few sheets in hand at a time, and sends a library as it reads it.

- **Updating or removing a game system no longer reads many long sheets at once.** Characters were read twenty together whatever their length, which could stop the backend where their sheets were long. They are now read as many together as their length allows.

- **Uploading many long text documents at once no longer fills the server's memory.** Each was read whole to check that it is text. It is now checked a piece at a time, to its end as before.

- **Exporting a map as a Universal VTT file no longer holds its picture in memory.** The picture was read whole and written out as text beside itself, twice over, so a few large exports at once could stop the backend. It now goes from the disk into the download a piece at a time, and the file is the same.

- **Importing a Universal VTT file no longer holds the file in memory.** The whole file was read at once with its picture beside it, and one made up of something other than walls could take all the memory the server has. It is now read a piece at a time, and a file with far more in it than any map uses is refused.

- **Changes that wait for one another no longer stop the whole server.** A few that waited for the same thing, such as notes for a campaign being deleted, used every connection the server has to its database, and nobody could load a page or sign in. One that waits now uses none and is given up after a time, with its sender told, and one person's work uses at most half of the connections.

- **What the tokens of one map may hold together is limited.** A map full of tokens that each had the longest notes and stat block came to more than the server has memory for, and it was read again with every move. The limit has room for about 500 creatures with detailed stat blocks, and a map that already holds more keeps it. See [Adding Maps to Your Campaign](docs/GM_GUIDE.md#adding-maps-to-your-campaign).

- **Updating or removing a game system package no longer makes a map larger than the server can read.** The values it writes into creatures' notes stop a little past that limit, and the preview counts the creatures left without theirs.

- **What a program may keep in a campaign's vibe settings is limited.** It could store as much there as one request can carry, and everyone who listed their campaigns was sent it. The limit is far above what the vibe periods take, and a campaign that already holds more keeps it.

- **Only someone signed in can open a connection to the live table.** Anyone could open one before the server looked at their sign-in, and leave long messages half sent on it until the backend ran out of memory. The sign-in is now checked first, and what may wait half sent is limited.

- **A connection to the live table that breaks off as it opens can no longer stop the backend.** One reset while the server was still looking up its sign-in ended the whole process, and every table with it until it had started again. Only that connection ends now.

- **The initiative order lists each combatant once.** A program signed in as the GM could put one creature in it thousands of times, and everyone at the table was sent every copy.

- **A change, a message or a roll is made only if its sender may still make it.** One still waiting when its sender stopped being the GM or an administrator, was removed from the campaign, signed out or lost the right to what it changed or deleted went through all the same. It is now refused and nothing is changed, at the table, in someone's own account and in the Admin Panel alike, a restore from a backup included.

- **The first answer to an invitation is the one that counts.** Accepting and declining one at the same moment, in two tabs, could leave you in the campaign with the invitation declined. The second answer is now refused.

- **A sign-in made while its account is being deleted ends with the account.** Someone signing in at that moment stayed signed in after the account was gone. Such a sign-in is now answered like a wrong password.

- **A change you confirm with your password is made only while that password is yours.** Someone who knew your old one, and had asked for a new email address or an API key just before you replaced it, could still get it afterwards. It is now answered like a wrong password.

- **A sign-in that was ended stays ended.** Signing someone out everywhere, as a new password does, could miss a sign-in made at that very moment, also where its two-factor code was still to be entered, or one with a request still being answered, for up to 30 days with **Remember me**. The first is now answered like a wrong password, and the second no longer comes back.

- **An account's other sign-ins end as soon as the identity provider takes it over.** They are signed out before anything else is done, and the same holds where the provider changes the account's role.

- **Changing your password and signing out your other devices are now one step.** When the server could not sign them out, the password changed all the same. Now nothing changes and you can try again, and the same holds for turning two-factor sign-in on or off and for making someone an administrator.

- **Resetting someone's two-factor authentication signs them out everywhere.** They sign in again with their password, as after an administrator resets that. The Admin Panel says so before you confirm.

- **Nobody gets in without a code while you turn two-factor sign-in on.** Someone who knew your password and was signing in at that moment stayed signed in, and was never asked for one. Such a sign-in is now answered like a wrong password.

- **A new password ends a two-factor setup that was not finished.** Someone who knew the old password, and was finishing a setup of their own as you replaced it, could leave your account asking for codes only they had. One you have open yourself ends too, and its page then has **Start again**, or **Sign in** where you are signed out.

- **A sign-in that a change of the account's role overtakes is refused.** It is answered like a wrong password, and signing in again gives the person the role they have by then.

- **Someone who has gone from a campaign can no longer change its tokens.** When they gave one of their characters a new picture, that character's tokens on the campaign's maps changed too, even after they had left or been removed. Those tokens now keep the picture they had.

- **A temporary password shows only under the user it was made for.** In the Admin Panel, one still being made when you opened another user's row showed there, as if it were theirs. It now waits under its own user, with a message when it is ready, and a sent reset link and a refusal name the right user too.

- **What someone does at one table cannot land in another.** A connection that joined a second campaign while its last action was still waiting could put a roll, a combatant or a change of vibe in that campaign, without being its GM. Every action now stays in the campaign it was made in.

- **The live table's connection now sends the same security headers as the rest of the backend.** Among other things, they tell a browser to stay on HTTPS once it has used it, and to treat each answer only as the kind of content it is sent as.

- **A sheet that is refused is told its first 100 problems, and a creature or token template its first 20.** One made wrong in every value got an answer many times its own size, which the server had to build each time it was sent.

- **The library that carries the live table's connection is updated.** The one before could be made to use up the server's memory, or to stop answering for a while, by crafted messages.

## [1.9.0] - 2026-12-20

### Upgrading from 1.8.2

```bash
git pull origin main
docker compose up -d --build
```

Or, with the published images, `git pull origin main`, `docker compose pull`, `docker compose up -d`.

There is no database change, no new setting and no manual step, and nothing stored is changed or removed. The backend, frontend and proxy containers are recreated: the first two have changed, and the proxy's image takes the new version number with its settings as they were. The database keeps running. Game system packages already installed keep working as they are.

**This release changes `docker-compose.yml`:** the version its three `image:` lines name, and nothing else. If you have never edited the file, there is nothing else to do. If you have, `git status` lists it as `modified`, and `git pull` stops and names it. Set your change aside, update, and put it back:

```bash
git stash
git pull origin main
git stash pop
```

If you removed or changed the `nginx` service's block, `git stash pop` reports a conflict there: [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml) has the steps. An install with no copy of the repository fetches the new file as [Updating this install](docs/DEPLOYMENT.md#updating-this-install) shows.

**If `.env` has `COZYVTT_IMAGE_TAG=1.8`,** change it to `1.9` or remove the line. Left as it is, `docker compose pull` stays on 1.8.

**A package that uses this release's additions needs this release.** A placeholder beside the `d` of a roll, `zeroPool`, a count of successes, a `computed` column, `rowRolls` and `afterRoll` are refused by 1.8.2 and earlier when the file is previewed, before anything is installed.

To go back, run `git checkout v1.8.2` and then `docker compose up -d --build`, or `docker compose pull` and `docker compose up -d` with the published images. No backup needs restoring, and going back changes nothing that is stored. To upgrade again later, run `git checkout main` before `git pull origin main`.

**If you installed such a package and then go back,** 1.8.2 cannot read it. Its characters and templates open as read-only with no values shown and cannot be saved, and its campaigns are marked **Unsupported system**; every other character, campaign and game system works as usual. A saved roll that counts successes is refused there when it is rolled. Upgrading again brings them all back as they were. **Do not remove such a package while on 1.8.2:** the removal is permanent, and it turns its characters into Flexible sheets, and a character in a campaign has every value moved into a note of that campaign's GM.

### Added

- **A package's roll can take its number of dice, or the size of its die, from the sheet.** ([#125](https://github.com/CheekyChinchilla/CozyVTT/issues/125)) A placeholder may stand beside the `d` of a roll, as in `{rating}d6kh1`, so a pool sized by a rating rolls from its button. See [Rolls](docs/GAME_SYSTEM_PACKAGES.md#rolls).

- **A package's roll can say what to roll when its pool has no dice.** ([#125](https://github.com/CheekyChinchilla/CozyVTT/issues/125)) An author gives a second roll, such as two dice keeping the lower, and it is rolled when the sheet's numbers leave the first with none. See [A pool with no dice](docs/GAME_SYSTEM_PACKAGES.md#a-pool-with-no-dice).

- **The dice roller counts successes.** ([#125](https://github.com/CheekyChinchilla/CozyVTT/issues/125)) `6d6>=5` counts the dice showing 5 or more, `<=` those at or below a number, and `10d6=2,4,6x2` those showing a listed face, `x2` counting a face twice. It works typed, in a saved roll and in a package's roll. See [the notation table](docs/PLAYER_GUIDE.md#the-dice-roller).

- **A package's table can work a column out.** A column can show what a formula over its row comes to, such as a skill's total from its rank and a stat, and the row's roll can use it. Authors no longer write one computed field for each row. See [Tables](docs/GAME_SYSTEM_PACKAGES.md#tables).

- **A row of a package's table can have several rolls.** A weapon's row can roll its attack and its damage from two buttons, and the dice log names each. See [Rolls](docs/GAME_SYSTEM_PACKAGES.md#rolls).

- **A package's number can go back to its starting value after a roll that used it.** ([#125](https://github.com/CheekyChinchilla/CozyVTT/issues/125)) An "Extra dice" field is set with **−** and **+** on a character's sheet or a creature's stat block, or in **Roll...**, and is back at 0 after the roll. A creature's is never saved. See [the guide's section](docs/GAME_SYSTEM_PACKAGES.md#a-number-that-goes-back-after-a-roll).

- **An example package for a game that rolls pools of dice.** `Examples/game_system_package_dice_pool.json` is a small invented game whose rolls keep the highest die or count successes, with extra dice for one roll and a rival's stat block. See [A pool game to start from](docs/GAME_SYSTEM_PACKAGES.md#a-pool-game-to-start-from).

- **The dice log shows which dice counted.** In a roll that counts successes, each die that counted stands out, the others are dimmed, a die that counted twice is marked, and the roll says how many successes it made, as does the message after a roll from a sheet. A screen reader says which dice did not count. See [Rolling Dice](docs/USER_GUIDE.md#rolling-dice).

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.9.0](docs/api-changes/1.9.0.md).

- **A package creature's stat block fits the panel it is shown in.** In **Edit Token** and the **Creature Library**, a group's fields were squeezed into as many columns as the package asked for. They now take one or two columns there, so labels and numbers read whole.

- **The dice log draws a roll it cannot read as a short line.** A stored roll with a part of an unexpected shape is drawn as far as it can be, and one that cannot be drawn at all reads "This roll could not be shown." The rest of the log and the page carry on.

- **Fifteen of the libraries the backend and the app are built on or tested with are updated to recent releases within the versions they already used.** Nothing looks or works differently.

### Fixed

- **Every die of a long roll shows in the dice log.** A roll of many dice was cut short at the end of its line, hiding its last dice. They now wrap onto further lines. See [Rolling Dice](docs/USER_GUIDE.md#rolling-dice).

- **The dice log shows what a roll is for.** The description was cut short at the end of its first line, on a computer as on a phone. It now wraps onto the lines below, up to three of them. See [Rolling Dice](docs/USER_GUIDE.md#rolling-dice).

- **A roll of no dice, such as `0d6`, says "no dice" in the dice log.** See [Rolling Dice](docs/USER_GUIDE.md#rolling-dice).

- **The roll pickers take keyboard focus when they open.** On a computer, a **Roll...** window now puts the focus on its first control and keeps **Tab** inside it; **Esc** closes it, and the focus goes back to where it was. See [Rolling from your sheet](docs/PLAYER_GUIDE.md#rolling-from-your-sheet).

- **A package's formula reads a checkbox nobody has set as unticked.** A value worked out from a checkbox showed a dash until the box was ticked and unticked once. It now shows its value from the start, as does a roll or an initiative that reads the box. See [When a formula has no answer](docs/GAME_SYSTEM_PACKAGES.md#when-a-formula-has-no-answer).

## [1.8.2] - 2026-12-10

### Upgrading from 1.8.1

```bash
git pull origin main
docker compose up -d --build
```

Or, with the published images, `git pull origin main`, `docker compose pull`, `docker compose up -d`.

There is no database change and no new setting, and nothing existing is removed. The backend, frontend and proxy containers are recreated; the proxy's now comes from an image of its own (see **Changed**). Certificates in `nginx/certs`, your files in `nginx/conf.d` and the proxy settings in `.env` work as they did.

**This release changes `docker-compose.yml`, `nginx/nginx.conf`, `nginx/locations.conf` and `nginx/trusted-proxies.envsh`.** If you have never edited them, there is nothing else to do. If you have, `git status` lists the file as `modified`, and `git pull` stops and names it. Set your change aside, update, and put it back:

```bash
git stash
git pull origin main
git stash pop
```

Then, whichever applies:

- **You edited `docker-compose.yml`**, to remove the `nginx` service for a proxy or tunnel of your own, for example. The release changed that service's block, so if you removed or changed it, `git stash pop` reports a conflict in `docker-compose.yml`. For a removed block, delete everything from the `<<<<<<< Updated upstream` line to the `>>>>>>> Stashed changes` line, both included, then run `git reset` and `git stash drop`: [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml) has the steps. Your proxy needs no change.
- **You edited one of the three `nginx` files and build on your server.** `docker compose up -d --build` builds your edited file into the proxy, as before.
- **You edited one of them and run the published images.** Your edited file is no longer read: the published proxy image holds CozyVTT's own files. Mount your copy over the image's with the lines in [Your own proxy settings](docs/DEPLOYMENT.md#your-own-proxy-settings), or move the setting to `.env` or to a file in `nginx/conf.d/`, which that section also covers and which follows releases.

An install that switches the bundled proxy off in `docker-compose.override.yml` has nothing to do: the proxy's image is neither downloaded nor built.

To go back, run `git checkout v1.8.1` and then `docker compose up -d --build`, or `docker compose pull` and `docker compose up -d` with the published images. No backup needs restoring.

### Added

- **CozyVTT installs from two files, with no copy of the repository.** A new server needs only `docker-compose.yml` and `.env`: Docker downloads the published images, the proxy's among them. The install from `git clone` works as before, and is the one for changing the source. See [Quick Install with the Published Images](docs/DEPLOYMENT.md#quick-install-with-the-published-images).

- **The published images run on 64-bit ARM servers.** ([#124](https://github.com/CheekyChinchilla/CozyVTT/issues/124)) `docker compose pull` now finds images for a Raspberry Pi 4 or 5 with a 64-bit system and for ARM cloud servers, beside those for Intel and AMD. They pass the same browser tests on GitHub's ARM machines; a small board's memory and storage, and the 16K memory pages Raspberry Pi OS uses by default on a Raspberry Pi 5, are not tried. See [Running the published images](docs/DEPLOYMENT.md#running-the-published-images).

- **A character sheet rolls from the keyboard.** Each stat that rolls is reached with **Tab** and rolls on **Enter** or **Space**, in the sheet's **Roll mode**. On an ability, a save, a skill or an attack of a 5E or Fantasy d20 sheet, **Shift+F10** or the menu key opens the roll menu a right-click opens. See [Rolling from your sheet](docs/PLAYER_GUIDE.md#rolling-from-your-sheet).

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.8.2](docs/api-changes/1.8.2.md).

- **The proxy runs from an image of its own.** CozyVTT's nginx settings are inside a third image, `ghcr.io/cheekychinchilla/cozyvtt-proxy`, built or published beside the other two. Certificates in `nginx/certs` and your settings in `nginx/conf.d` are still read from the folder. An edited `nginx/nginx.conf` or `nginx/locations.conf` needs a look: see **Upgrading** above and [Your own proxy settings](docs/DEPLOYMENT.md#your-own-proxy-settings).

- **After a restore, the Admin Panel says the session has ended, as the API's reply does.** It reads "Your session has ended. Sign in again." above **Go to Login**.

- **Two libraries the app's tests run on, @testing-library/jest-dom and jsdom, are updated to their current major versions.** Nothing looks or works differently.

- **The library behind the resizable session panels, react-resizable-panels, is updated to a recent release within the versions it already used.** Nothing looks or works differently.

### Fixed

- **A token dropped past the edge of a map the GM has just made smaller goes back to where it is.** The server refused the drop, but the mover's screen and the screens that watched the drag kept the token where it was dropped until the map was reloaded. They are now told where the token is, as after any other refused drop.

- **Opening and saving a 5E or Horror d100 sheet leaves its header colour alone.** A sheet stored with a colour name the editor's list does not have was saved with the first colour's name, though nobody had picked it. The stored name is now saved back until another colour is chosen, as the Fantasy d20 editor already did. A stored value that could not be saved again is replaced by the first colour, in all three editors.

- **Holding Enter on a roll button of an installed game system's sheet rolls once.** It rolled again for as long as the key was held.

- **A Horror d100 creature's stat block shows its skills as percentages.** It reads "Spot 45%" where it read "Spot +45". 5E and Fantasy d20 skills keep their sign.

## [1.8.1] - 2026-12-08

### Upgrading from 1.8.0

```bash
git pull origin main
docker compose up -d --build
```

There is no database change, no new required setting and no manual step. The backend and frontend containers are rebuilt and recreated, because both have changed; the database and the proxy keep running. Nothing existing is changed or removed.

These commands build the images on your server, as before. Using the published images is optional: see **Added** below. There is one new optional setting, `COZYVTT_IMAGE_TAG`, which only matters with the published images; leave it out and nothing changes.

This release changes the two `image:` lines of `docker-compose.yml`. If you have edited that file yourself, `git pull` stops and names it. Set your changes aside, update, and put them back:

```bash
git stash
git pull origin main
git stash pop
docker compose up -d --build
```

If `git stash pop` reports a conflict, [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml) explains how to settle it. An install that keeps its changes in `docker-compose.override.yml` and has left `docker-compose.yml` alone needs none of this.

To go back, run `git checkout v1.8.0` and `docker compose up -d --build`. No backup needs restoring. To upgrade again later, run `git checkout main` before `git pull origin main`.

#### What you will notice

- **Docker lists the two images under new names.** `docker images` shows `ghcr.io/cheekychinchilla/cozyvtt-backend` and `cozyvtt-frontend`, each tagged with the version, whether you built them or pulled them. The images under the old names, `cozyvtt-backend:latest` and `cozyvtt-frontend:latest`, are no longer used; `docker image rm cozyvtt-backend:latest cozyvtt-frontend:latest` frees their space.

- **The table calls hit points by an installed game system's own word.** Where it gives one, such as Vigor, every place at the table that said HP uses it, **Temporary Vigor...** among them.

- **Profile may show a sentence in place of Change Email.** While accounts are linked to an identity provider by email, it says that only an administrator can change your address.

- **The page behind an open window stays still.** Scrolling beside a window or a character sheet no longer moves the page underneath.

- **The API key buttons in Profile and the Admin Panel are bigger on a touch screen.** They are 44 pixels across, as the rest of the page is.

- **A 5E sheet saved before exhaustion had levels may show an Exhausted box.** It is under **Conditions** on the Combat tab of the editor, for you to untick.

### Added

- **Published images, so a server can skip the build.** ([#124](https://github.com/CheekyChinchilla/CozyVTT/issues/124)) Each release's backend and frontend images are published at `ghcr.io/cheekychinchilla`, for 64-bit Intel and AMD servers. `docker compose pull` and `docker compose up -d` run them in place of building; `docker compose up -d --build` builds as before, and is still the way on ARM. You still need the cloned folder and `git pull`. See [Running the published images](docs/DEPLOYMENT.md#running-the-published-images).

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.8.1](docs/api-changes/1.8.1.md).

- **A restore's preview lists everything the restore gives back.** The preview of **Restore version** and a number, such as **Restore version 1.0.0**, missed a choice, column, table row or wider range of numbers the earlier version had, into which kept values return. **Update**'s preview lists them too. See [Game systems (admins)](docs/USER_GUIDE.md#game-systems-admins).

- **The table calls an installed game system's hit points by its own word.** The roster, tokens, the initiative order and the GM's token tools, templates included, said HP for every game system. See [An installed game system's parts for the GM](docs/GM_GUIDE.md#an-installed-game-systems-parts-for-the-gm).

- **Eight of the libraries the backend and the app are built on are updated to recent releases within the versions they already used.** Nothing looks or works differently.

### Fixed

- **Every switch keeps one size, and a screen reader reads its name and state.** **Allow API Keys** in the Admin Panel narrowed when its description wrapped, and the Atmosphere panel's **Loop track** was read as an unnamed button.

- **The API key buttons in Profile and the Admin Panel are big enough for a finger.** **Edit**, **Regenerate** and **Revoke** in Profile, **Copy** beside a new key, and **Revoke** in **API keys on this instance** are 44 pixels across on a touch screen; they were 28 or smaller. See [API keys](docs/USER_GUIDE.md#api-keys).

- **A screen reader says whether an entry in a list on a Flexible sheet is ticked.** Each tick is read as a checkbox with the entry's words, ticked or not; it was a picture with no words. Lists on sheets from a game system package read the same way.

- **The page behind an open window stays still.** Scrolling over the dimmed area beside a window, or beside a character sheet, moved the page underneath. The page now keeps its place until the last open window closes.

- **The old Exhausted condition can be cleared in the 5E editor.** A sheet saved before exhaustion had levels can hold it, and the editor had no box for it. On such a sheet the Combat tab now shows an **Exhausted** box under **Conditions** to untick. See [Rolling Your Own Initiative](docs/PLAYER_GUIDE.md#rolling-your-own-initiative).

- **Profile says when only an administrator can change your email address.** While accounts are linked to an identity provider by email, **Change Email** opened its form and refused the change only once it was filled in. The page now shows the reason in place of the button. See [Changing Your Email Address](docs/USER_GUIDE.md#changing-your-email-address).

- **The steps for going back to 1.7 check out `v1.7.1`.** 1.7.1 is 1.7.0 with a backend image that builds on the current base image, and it is the version to go back to from 1.8. See [Going back to the version you came from](docs/DEPLOYMENT.md#going-back-to-the-version-you-came-from).

- **When the identity provider does not confirm it was someone, the backend log says why.** Someone told "Your sign-in provider did not confirm it was you" left no line in the log; now one names their account and which check failed. See [When a sign-in fails](docs/OPENID_CONNECT.md#when-a-sign-in-fails).

- **A Horror d100 creature's skill can't be added twice in different capitals.** Adding "spot" to a creature that had "Spot" made a second skill, and a second roll. Now the skill is not added again, whatever its capitals or the spaces around it, and a line under the box says it is already listed.

- **The GM's condition box says when a token already has what you typed.** Typing a condition the token carries and pressing Enter emptied the box, added nothing and gave no reason. Now a line under the box says, for example, "Hexed is already on this token."

- **New characters on an installed game system start with the GM's number fields at their defaults.** A player's character, or one from a template, left them empty. They start so again when the character joins another campaign. See [An installed game system's parts for the GM](docs/GM_GUIDE.md#an-installed-game-systems-parts-for-the-gm).

- **The Admin Panel's Users tab fits a phone's screen.** Its **Invite User**, **Create User** and **Refresh** buttons made the page wider than a phone, so it scrolled sideways and the **Create User** window ran off the right edge. They now wrap below the heading, as the **Backups** tab's and the Character Templates page's buttons do.

- **The buttons in a row of the Users tab are big enough for a finger.** The role, **Global Assets**, **Templates** and **API Keys** badges and the row's action buttons are 44 pixels across on a touch screen; the badges were about 20 tall.

- **After a restore, the Game systems tab names the version installed.** Above "Game system restored" it still said which version restoring would put back, the one just installed, beside a button now offering the other. Now that sentence shows only with the preview, and the result names the version, such as "Version 1.0.0 is installed now." See [Game systems (admins)](docs/USER_GUIDE.md#game-systems-admins).

- **The roster shows a character's name beside an installed game system's badge.** A longer badge cut the name to its first letter. The name now keeps its room and a long badge is cut short; a name or badge that is cut shows in full when you point at it.

## [1.8.0] - 2026-12-06

### Upgrading from 1.7.0

**This release changes your database. Back up before you upgrade.** Every campaign, character, template and creature you have is kept, on the game system it is on now.

1. Back up, with the stack running (see [Database Backups](docs/DEPLOYMENT.md#database-backups)):

   ```bash
   ./backend/scripts/backup.sh
   ```

   It ends with `Backup complete:` and the file it wrote, `./backups/cozyvtt_YYYYMMDD_HHMMSS.sql.gz`. Copy the `backend/uploads/` folder somewhere safe as well; this puts it in one file in your home folder (`sudo`, because on Docker the folder belongs to the backend's user):

   ```bash
   sudo tar -czf ~/cozyvtt-uploads-before-1.8.0.tar.gz -C backend uploads
   ```

   It prints nothing, and `ls -lh ~/cozyvtt-uploads-before-1.8.0.tar.gz` then shows the file. A backup made with **Create Backup** in the Admin Panel holds the database and the uploads and does as well.

2. Rebuild and restart:

   ```bash
   git pull origin main
   docker compose up -d --build
   ```

On the first start three database migrations run, one after the other, before CozyVTT answers anyone. The first gives the game systems a table of their own, which campaigns, characters, character templates and creatures name theirs from, so it writes those four tables out again; it also adds indexes the database lacked and removes the instance timezone setting, which nothing read. The second adds a table for personal API keys; keys stay turned off until an administrator allows them under **Allow API Keys** in **Settings**. The third adds the settings for signing in through an identity provider, which starts off, and lets an account made by a provider have no password. No row is deleted. Each migration is undone as a whole if any part of it fails, on its own: if one fails, those before it stay done.

The first start takes longer than usual on a large instance, and the database's disk needs free space of about the size of those four tables; if the disk fills, the first migration fails with nothing changed. It fails the same way if another program has made a view on those tables, such as a reporting tool; the section linked below shows how to find and remove one. To see how it went:

```bash
docker compose logs backend | grep -i migrat
```

You should see `Migrations completed successfully`. If the backend keeps restarting instead, see [The backend keeps restarting, and its log says `Migration failed`](docs/DEPLOYMENT.md#the-backend-keeps-restarting-and-its-log-says-migration-failed).

**A database server of your own needs PostgreSQL 13 or newer.** The bundled one is 15, so this matters only where `DATABASE_URL` points at another server. On an older one the backend stops before the migration, changes nothing, and its log says `CozyVTT needs PostgreSQL 13 or newer`. See [Requirements](docs/DEPLOYMENT.md#requirements).

`.env` needs no change, and there is no manual step. New optional settings there, all for signing in through an identity provider, are listed in `.env.example`. Left unset, as they start, each leaves the choice to **Sign-in** in **Settings**, where password sign-in is on and the identity provider off. The backend and frontend containers are rebuilt with the new code. `docker-compose.yml` changes: it passes the new settings on to the backend, in 20 new lines after `APP_URL`. If you have edited `docker-compose.yml`, `git pull` stops at it. Set your edits aside and bring them back with `git stash`, `git pull origin main` and `git stash pop`, as described in [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml). If `git stash pop` reports a conflict there, because you changed the lines around `APP_URL` too, keep both your lines and the new ones: remove only the `<<<<<<< Updated upstream`, `=======` and `>>>>>>> Stashed changes` lines, then run `git reset` and `git stash drop` as the guide says. To keep this from happening again, move your changes into `docker-compose.override.yml` ([how](docs/DEPLOYMENT.md#optional-avoid-the-conflicts-entirely-advanced)). `nginx/nginx.conf` does not change, and a proxy of your own in place of the bundled nginx needs nothing new.

Coming from 1.6.0 or earlier, read the **Upgrading** notes of every release in between too, oldest first. The commands are the same.

An install without Docker upgrades with the commands in [Without Docker](docs/DEPLOYMENT.md#without-docker), whose `npx prisma migrate deploy` runs all three migrations. That command makes no check of the PostgreSQL version, so check it beforehand: on the database's machine, `sudo -u postgres psql -c 'SHOW server_version;'` prints it.

**Going back to 1.7.0** has two ways, both in [Going back to the version you came from](docs/DEPLOYMENT.md#going-back-to-the-version-you-came-from), since 1.7.0 cannot read the changed database. Restoring the backup from step 1 always works, and takes back everything done since the upgrade. The script in [Putting the game systems back as 1.7.0 keeps them](docs/DEPLOYMENT.md#putting-the-game-systems-back-as-170-keeps-them-without-a-restore-optional) keeps the play since, and needs every game system package you imported removed first. Restoring the backup takes the API keys table and the sign-in settings away with the rest; the script leaves both in place, unused by 1.7.0. After the script, an account that signs in only through your identity provider cannot sign in on 1.7.0 until it is given a password; [that section](docs/DEPLOYMENT.md#putting-the-game-systems-back-as-170-keeps-them-without-a-restore-optional) says how, and what to do first if you are such an administrator. Going back never undoes a removal: a character a removed package was on stays a Flexible sheet, and only a backup from before the removal has it as it was.

#### What you will notice

- **The Admin Panel has a Game Systems tab.** It lists the three game systems CozyVTT ships; nothing else changes until an administrator imports a package. See [Game systems](docs/USER_GUIDE.md#game-systems-admins).

- **The Admin Panel's Settings tab has Allow API Keys, off, and API keys on this instance.** Once it is on, the **Users** tab shows an **API Keys** badge beside each account that is not an administrator's. See [API keys](docs/USER_GUIDE.md#api-keys).

- **The Admin Panel's Settings tab has a Sign-in section.** Password sign-in stays on, and signing in through an identity provider is off until you set it up. See [Signing In Through an Identity Provider](docs/OPENID_CONNECT.md).

#### What to do afterwards, if it applies to you

- **Reload any CozyVTT page left open through the upgrade.** Until you do, it runs 1.7.0's code against this release.

### Added

- **Administrators can add game systems from package files.** The **Game Systems** tab previews a package file or campaign archive, then imports, updates, disables or removes it, asking for a backup before an update; **About CozyVTT** shows each enabled package's licence. See [Game systems](docs/USER_GUIDE.md#game-systems-admins), and [Game System Packages](docs/GAME_SYSTEM_PACKAGES.md#try-it) to write one or try the example.

- **Campaigns, characters and creatures can be on an installed game system.** Its sheets roll at the table and follow its hit points, initiative and conditions, and its creatures have stat blocks of its own. Archives and character files import only where the package is installed and enabled. See [The sheet of an installed game system](docs/PLAYER_GUIDE.md#the-sheet-of-an-installed-game-system).

- **An update of a game system package keeps every value its new version has no place for.** A character's go to **Values no longer on the sheet**, a creature's into its notes. **Restore version** puts back the version an update replaced. See [Game systems](docs/USER_GUIDE.md#game-systems-admins).

- **A game system in use can be removed without losing what is on it.** Its characters become Flexible sheets, GM-only values go to the GM's notes, and its campaigns and creatures go on with no game system. **Remove** asks for the package's id; download a backup first, as it cannot be undone. See [Game systems](docs/USER_GUIDE.md#game-systems-admins).

- **Deleting a campaign can delete the files only it uses.** The last confirmation lists them, with a box to delete them along with the campaign; left unticked, every file moves to its uploader's personal library as before. See [Campaign Settings](docs/GM_GUIDE.md#campaign-settings).

- **`d%` rolls a d100 in the dice roller.** See [The Dice Roller](docs/PLAYER_GUIDE.md#the-dice-roller).

- **A script or another tool can use CozyVTT as you with a personal API key.** ([#109](https://github.com/CheekyChinchilla/CozyVTT/issues/109), [#111](https://github.com/CheekyChinchilla/CozyVTT/pull/111)) Keys are off until an administrator turns on **Allow API Keys** in **Settings**. Then administrators and the accounts given **API Keys** in **Users** make them under **Security** in **Profile**, each limited to the areas chosen. See [API keys](docs/USER_GUIDE.md#api-keys). Contributed by [hunter-read](https://github.com/hunter-read).

- **People can sign in through your own identity provider.** ([#110](https://github.com/CheekyChinchilla/CozyVTT/issues/110), [#119](https://github.com/CheekyChinchilla/CozyVTT/pull/119)) Set up an OpenID Connect provider under **Sign-in** in **Settings**, beside passwords or instead of them. It can decide who is an administrator. See [Signing In Through an Identity Provider](docs/OPENID_CONNECT.md). Contributed by [hunter-read](https://github.com/hunter-read).

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.8.0](docs/api-changes/1.8.0.md).

- **A creature keeps the game system its stat block was made for.** In a Fantasy d20 or Horror d100 campaign, a creature from **Import 5E SRD** keeps its 5E stat block, editor and rolls, **Advantage** included. It rolls initiative from its Dexterity in a Fantasy d20 campaign and a plain d20 in Horror d100. See [Combat and Initiative](docs/GM_GUIDE.md#combat-and-initiative).

- **The chat's To list goes back to Everyone once a whisper is sent.** The message area is tinted while a whisper is chosen. See [Whispering to one person](docs/USER_GUIDE.md#whispering-to-one-person).

- **A table with no map has a Create Map button for the GM.** It opens the same window as **Create Map** in the **Map Library**; players see no button. See [Adding Maps to Your Campaign](docs/GM_GUIDE.md#adding-maps-to-your-campaign).

- **A token added without dragging it goes near the middle of what you are looking at, on a free square.** That covers **Add to Map**, the Creature Library, token templates and the Token Manager. A name already on the map is numbered, such as "Goblin 2". See [Placing Tokens on the Map](docs/GM_GUIDE.md#placing-tokens-on-the-map).

- **Damage and healing can be typed.** A box beside the hit point buttons on the roster and in **Edit Token** takes a whole number, and **Damage** and **Heal** apply it. See [The Campaign Roster](docs/GM_GUIDE.md#the-campaign-roster).

- **A creature's Roll... list starts with its attacks and actions.** Saving throws, skills and ability checks follow. See [Rolling for NPC Tokens](docs/GM_GUIDE.md#rolling-for-npc-tokens).

- **The Creature Library offers its Challenge Rating filter where creatures have one.** CR is a 5E rating, so a Fantasy d20 or Horror d100 campaign shows the filter once **All game systems** is chosen. See [The Creature Library](docs/GM_GUIDE.md#the-creature-library).

- **The dashboard shows your pending invitations and your campaigns first.** The cards for characters, assets, documents and templates follow them, on a phone too. See [What's on the Dashboard](docs/USER_GUIDE.md#whats-on-the-dashboard).

- **On a phone, Party opens on your own characters.** Campaign Info and **Leave Campaign** sit below the roster. See [On a phone](docs/PLAYER_GUIDE.md#on-a-phone).

- **The Admin Panel's backups and restores run PostgreSQL 17's `pg_dump` and `psql`.** 17 is the nearest to the database's own version, 15, that the backend image's base now offers. A backup made by an earlier version restores as before. See [Database Backups](docs/DEPLOYMENT.md#database-backups).

### Removed

- **The GM's hand-over and a pending invitation's GM are no longer sent with the names versions before 1.7.0 used, for the event or for its fields.** A script or tool made for 1.6.0 or earlier that reads them needs the new names, which 1.7.0 already sent beside the old. See [API changes in 1.8.0](docs/api-changes/1.8.0.md).

### Fixed

- **A field you tap while a window is still opening keeps the focus.** On a slow device the window could move the focus to its first button a moment later, sending what you typed there.

- **Closing a window opened by a button that was busy at the time, such as Save while it saves, puts the keyboard focus back on that button.** The focus was left on the page itself. That includes **Keep editing** after a character changed while you were editing it.

- **A 5E ability score or a Fantasy d20 attribute score saves with its modifier and every total worked out from it.** That holds for a **Save** pressed straight from the score's box too, and a 5E score over 30 is caught as you type. See [The Character Editor](docs/USER_GUIDE.md#the-character-editor).

- **A refused save of a character sheet or template names each field in words, such as "Strength modifier" or "Spellcasting spell save DC".** See [The Character Editor](docs/USER_GUIDE.md#the-character-editor).

- **The dice roller takes `adv` or `dis` after a roll with one d20, such as `d20 adv` or `d20+5 dis`.** A refused roll quotes only what you typed. See [The Dice Roller](docs/PLAYER_GUIDE.md#the-dice-roller).

- **A table with no map says "No map loaded" once, and tells players their GM has yet to put one on the table.** The GM's message points to **Map Library**. See [Adding Maps to Your Campaign](docs/GM_GUIDE.md#adding-maps-to-your-campaign).

- **After a reconnect, the map and the roster show tokens and hit points as they are now.** Tokens moved, placed, removed, hurt or given a condition while you were away show at once, with no reload, and a change to hit points made while the roster is being read stays on screen. See [I lost connection mid-session](docs/USER_GUIDE.md#i-lost-connection-mid-session).

- **A token no longer keeps its initiative number once it leaves the initiative tracker.** Removing it, or ending the fight, clears the number its **Initiative** box in **Edit Token** showed long after. See [Combat and Initiative](docs/GM_GUIDE.md#combat-and-initiative).

- **Create Map in a Fantasy d20 campaign starts on the Alternating diagonal rule, the system's default.** It started on Flat in every campaign. See [Adding Maps to Your Campaign](docs/GM_GUIDE.md#adding-maps-to-your-campaign).

- **A Horror d100 creature in a Horror d100 campaign takes its DEX as its initiative, as a character does.** Its token rolled a d20; now nothing is rolled and nothing appears in the dice log. In any other campaign it still rolls a plain d20. See [Combat and Initiative](docs/GM_GUIDE.md#combat-and-initiative).

- **A condition typed with a "+" at the start, such as "+2 AC", shows an amber badge on its token.** It was drawn grey, like the count of conditions not shown. See [The Initiative Tracker](docs/PLAYER_GUIDE.md#the-initiative-tracker).

- **Edit Token shows no Temp HP box on a Horror d100 creature.** The box and **Temporary HP...** follow the game system a creature's stat block was made for, so a 5E creature keeps them in a Horror d100 campaign, and one holding some shows the box to take them off. See [Editing Tokens During Play](docs/GM_GUIDE.md#editing-tokens-during-play).

- **Roll... on a Horror d100 creature offers its rolls.** In a Horror d100 campaign it said "No stat block on this token" although the creature had one. It now lists each characteristic and skill as a 1d100 roll with its target, and the damage of its attacks. See [Rolling for NPC Tokens](docs/GM_GUIDE.md#rolling-for-npc-tokens).

- **A creature's damage rolls are numbered in order.** Where an action's text held dice CozyVTT cannot roll, the next roll's number skipped one, such as **Damage 3** straight after **Damage 1**.

- **A Flexible sheet's list can be used from the keyboard, by touch and with a screen reader.** A screen reader names each entry by the list's title and its place, such as "Inventory, entry 2". **Move up** and **Move down** move an entry, and the list's controls are 44 pixels on a touch screen. See [The Character Editor](docs/USER_GUIDE.md#the-character-editor).

- **When a database migration fails, the backend's log names the migration that failed.** The command it suggested lists only the migrations still to run, so the failed one was never named. See [The backend keeps restarting, and its log says `Migration failed`](docs/DEPLOYMENT.md#the-backend-keeps-restarting-and-its-log-says-migration-failed).

- **A screen reader reads the Temp HP box in Edit Token as "Temp HP (temporary hit points)".** The box had no name.

- **On a touch screen, the choices offered when a character changed while you were editing it are big enough for a finger.** See [The Character Editor](docs/USER_GUIDE.md#the-character-editor).

- **An instance always keeps an administrator who can sign in.** An administrator waiting for approval does not count, so the last approved administrator can give up the role or delete their account only once another administrator is approved. See [Per-User Permissions](docs/DEPLOYMENT.md#per-user-permissions).

- **A screen reader names more controls.** The **Allow Public Registration** and **Require Admin Approval** switches, the **Global Assets** and **Templates** badges in **Users**, the **Map Name** box, the Creature Library's search and the box that confirms deleting your account had no name, or one shared by every row. **Skip to main content** now works on the two-factor pages.

- **The sign-up page says registration is closed when the server takes none.** Opened by its address with public registration off, it showed its form, and sending it was refused.

- **An administrator without two-factor authentication can sign in and open CozyVTT when their two-factor deadline cannot be read.** Both answered with an error. The reminder to turn on two-factor shows again once it can be read.

### Security

- **A security advisory against the library behind the live connections is cleared, in the backend and the frontend.** The update changes nothing in how the app behaves.

- **A security advisory against a library the backend's database migration tool uses is cleared.** The update changes nothing in how the app behaves.

## [1.7.1] - 2026-12-07

### Upgrading from 1.7.0

1.7.1 is 1.7.0 with a backend image that builds on the current base image. Nothing else differs: there is no database change and no new setting, and nothing existing is changed or removed. It is the version to check out when going back to 1.7 from a later release: follow that release's steps for going back, with `v1.7.1` wherever they name `v1.7.0`.

```bash
git fetch --tags origin
git checkout v1.7.1
docker compose up -d --build
```

The backend and frontend containers are rebuilt and recreated. `docker compose ps` should show the backend as `healthy` within a minute or two.

### Fixed

- **The backend image builds on the current base image.** It installs the PostgreSQL 17 client, which every recent release of the base image packages. Backups made by 1.7.0 restore as before.

## [1.7.0] - 2026-11-12

### Upgrading from 1.6.0

**This release changes your database. Back up before you upgrade.** The names CozyVTT stores for its game systems and for the game master's role have changed, and the Horror d100 character sheet has been rebuilt on the open d100 rules. Every campaign, character and template you have is kept. Every saved Horror d100 character is converted to the rebuilt sheet and keeps its original values beside the new ones. Once you have upgraded, the only way back to 1.6.0 is the backup you take now.

1. Back up, with the stack running (see [Database Backups](docs/DEPLOYMENT.md#database-backups)):

   ```bash
   ./backend/scripts/backup.sh
   ```

   It ends with `Backup complete:` and the file it wrote, `./backups/cozyvtt_YYYYMMDD_HHMMSS.sql.gz`. Copy the `backend/uploads/` folder somewhere safe as well. A backup made with **Create Backup** in the Admin Panel holds both and does as well.

2. Rebuild and restart:

   ```bash
   git pull origin main
   docker compose up -d --build
   ```

On the first start two things happen by themselves, in this order, before CozyVTT answers anyone:

1. **A database migration renames the stored values.** Each campaign, character, character template and creature keeps its game system under the system's new name, and each GM keeps the role under its new name. The GM's chat messages, the drawings for the GM alone, and the stat blocks of creatures and tokens are renamed the same way. Anything a script stored for the unfinished fourth game system is kept and now has no game system. No row is deleted, and the migration is undone as a whole if any part of it fails.
2. **The backend converts every saved Horror d100 character and character template to the rebuilt sheet,** one at a time. **What you will notice** below says what changes on them. Sheets of the other systems are left as they are.

The first start takes longer than usual on a large instance. The migration writes the campaigns, characters, character templates and creatures out again, so the database's disk needs free space of about their size for it; if the disk fills, the migration fails with nothing changed. To see how it went:

```bash
docker compose logs backend | grep -i -e migrat -e "Horror d100"
```

You should see `Migrations completed successfully`. If the instance has Horror d100 characters or templates from before this release, a line reading `Converted the stored Horror d100 sheets to the rebuilt sheet` follows, with how many were converted (`converted`), how many of those kept a value it could not place (`keptValues`) and how many could not be converted (`failed`). Each sheet that kept such a value has a line of its own with the sheet's id, and so does each that could not be converted. A sheet that could not be converted is still shown in the rebuilt shape, and every later start tries it again.

There is no new or removed setting, and no manual step. The backend and frontend containers are rebuilt with the new code. `nginx/nginx.conf` and `docker-compose.yml` do not change, so `git pull` does not stop at your own edits to them, and a proxy of your own in place of the bundled nginx needs nothing new.

Coming from 1.5.4 or earlier, read the **Upgrading** notes of every release in between too, oldest first. The commands are the same, and the migration and the conversion run whatever version you come from.

An install without Docker upgrades with the commands in [Without Docker](docs/DEPLOYMENT.md#without-docker): its `npx prisma migrate deploy` runs the migration, and the restart after it converts the sheets.

**If the migration fails.** The backend's log shows `Migration failed`, and `docker compose ps` shows the backend as `Restarting`. Your data is as it was before the upgrade. The database has noted a migration that did not finish, though, and the backend does not start until you clear that note and let the migration run again. The log gives the cause once, at the first failure, and the section linked below shows how to find it. Where there is a cause you can remove, such as a full disk, remove it first. Then:

```bash
docker compose run --rm -u appuser --entrypoint ./node_modules/.bin/prisma backend migrate resolve --rolled-back 20261112013825_name_systems_and_gm_role
docker compose up -d
```

The first command should say the migration is marked as rolled back. The backend may then take a minute or two to come up, after which `docker compose ps` shows it as `healthy`. `docker compose exec` is no use here, because it needs a running backend. Without Docker, run `npx prisma migrate resolve --rolled-back 20261112013825_name_systems_and_gm_role` in the `backend` folder, then `npx prisma migrate deploy` again. If the migration fails a second time, go back to 1.6.0 as described next and open an issue with the last lines of `docker compose logs backend`. See [The backend keeps restarting, and its log says `Migration failed`](docs/DEPLOYMENT.md#the-backend-keeps-restarting-and-its-log-says-migration-failed).

**Going back to 1.6.0 needs the backup from step 1.** 1.6.0 cannot read a database this release has renamed, so checking out the old code is not enough. From the CozyVTT folder, with your own backup's name in the second line:

```bash
docker compose stop backend
./backend/scripts/restore.sh ./backups/cozyvtt_20260101_030000.sql.gz
git checkout v1.6.0
docker compose up -d --build
```

The backend is stopped first so that this release cannot upgrade the restored database again. The restore script asks you to type `yes`, and prints `Restore complete` when it is done; leave out the restart it then suggests, since the last line starts 1.6.0. Everyone signs in again afterwards. With a backup from the Admin Panel, a `.zip`, use these three lines in place of the second, then delete `restore-me.sql.gz`:

```bash
(umask 077; sudo unzip -p backend/backups/backup-2026-01-01T03-00-00.zip database.sql | gzip > restore-me.sql.gz)
./backend/scripts/restore.sh restore-me.sql.gz
sudo unzip -o backend/backups/backup-2026-01-01T03-00-00.zip 'uploads/*' -d backend/
```

The restore also takes back everything done since the upgrade. After going back, reload every open CozyVTT tab, since a page still open from this release sends 1.6.0 requests it refuses. To upgrade again later, run `git checkout main` before `git pull origin main`. Without Docker, stop the backend, restore the backup with `DATABASE_URL` set as [Via the included scripts](docs/DEPLOYMENT.md#via-the-included-scripts) shows, run `git checkout v1.6.0`, then run the commands in [Without Docker](docs/DEPLOYMENT.md#without-docker) from `cd backend` on, which build and start 1.6.0.

**Campaign exports and character files go forward only.** A campaign archive or a character file made by any older version imports into this release with its game system, and a Horror d100 character file is converted as it is imported. The files this release writes carry the new names. 1.6.0 and older refuse such a character file, and import such an archive with no game system and without its drawings for the GM alone.

**Backups from older versions still restore.** A backup made by any version from 1.5.0 to 1.6.0 restores into this release and ends up renamed and converted, as an upgraded instance does. The Admin Panel's restore does that before it finishes. After `restore.sh`, restart the backend straight away, because the running backend cannot read the restored database until it has. See [Database Backups](docs/DEPLOYMENT.md#database-backups).

#### What you will notice

- **People who registered, and the administrator the setup wizard made, show when they last signed in.** In the Admin Panel's **Users** tab, an account that still shows **Never signed in** gets its date the next time its owner opens CozyVTT.

- **Someone who uploaded a campaign picture but does not run the campaign may be asked to try again later before deleting or moving it.** That happens while handouts from before 1.6.0 are still being checked for the pictures they show.

- **The game systems are now called 5E (SRD 5.1), Fantasy d20 (ORC) and Horror d100.** Every campaign, character and template keeps its system under the new name.

- **The campaign's game master is now called the GM.** A player sees it in the **Campaign Roster**, in **Campaign Info** and in the chat's **To** list.

- **The Admin Panel's Status card may say Degraded where it said Healthy.** Its **WS** part now tries a live connection from your browser, so behind a proxy that does not pass WebSocket connections it says **Polling only**. See [Minimum proxy requirements](docs/DEPLOYMENT.md#minimum-proxy-requirements).

- **A Horror d100 character's characteristics are on a new scale: each old number divided by 5 and rounded to the nearest whole number.** A STR of 60 is now 12, and a click on it rolls at five times that, 60%.

- **A Horror d100 character's APP is now CHA.** Its number is converted like the others, and EDU is now optional.

- **Luck on a Horror d100 sheet is a roll at five times POW.** The Luck score a character had is kept in **Original values** and is no longer used.

- **Every Horror d100 skill the rebuilt sheet lists keeps the value it had.** Some sit under new names, such as **Insight** for Psychology and **Fine Manipulation** for Locksmith.

- **Charm, Intimidate, Survival and Art/Craft are under Own Skills where a character had used them.** One left at its starting value, with no specialisation, note or tick, is off the sheet and still listed in **Original values**.

- **A Horror d100 character's hit points and power points are worked out again from the new characteristics.** The damage taken and the points spent are kept.

- **A Horror d100 character's maximum Sanity is now 100 less its Knowledge (Blasphemous Lore), and at most 99.** Current Sanity above the new maximum comes down to it, and the Sanity numbers the character had are in **Original values**.

- **MOV is 10 on every converted Horror d100 character.** You can change it in the editor.

- **Each filled box of the Horror d100 Backstory tab is now a titled note on the Story tab.** So are a character's talents, its long-term insanity tick and the notes it had under Luck, and notes can be added, renamed, moved and removed.

- **Original values, at the bottom of a converted character's Story tab, lists the numbers it had before the upgrade.** The character's owner and the campaign's GM see it, and nobody can change it. See [Horror d100](docs/USER_GUIDE.md#horror-d100).

#### What to do afterwards, if it applies to you

- **Reload any CozyVTT page left open through the upgrade.** Until you do, it can lose the GM's controls, and it shows a Horror d100 sheet wrongly and cannot save one.

- **If you play Horror d100, ask each player to look over their character.** Any number on it can be set to what your table wants, and **Original values** shows what it was. See [Horror d100](docs/USER_GUIDE.md#horror-d100).

- **If the backend log names a Horror d100 sheet that kept values it could not place, open that character.** The values are listed under **Kept as written** in its **Original values**, for its owner or the GM to put where they belong.

- **If you copied very deeply nested folders into `backend/uploads/` by hand, make a new backup after the upgrade.** A restore now refuses a backup holding a name over 1,024 bytes; this version's **Create Backup** leaves such a file out and logs its name. See [Database Backups](docs/DEPLOYMENT.md#database-backups).

- **If a campaign has a picture or sound uploaded before 1.5.2 under a file name over 500 characters, export it again.** An archive made before this version leaves that file out when it is imported. See [Campaign Export & Import](docs/GM_GUIDE.md#campaign-export--import).

- **If other people use your instance, keep About CozyVTT where they can open it.** The licences of the game rules CozyVTT uses ask for their credits, which that window shows, so a change of your own to the app must leave it in place. See [the hardening checklist](docs/DEPLOYMENT.md#hardening-checklist).

### Added

- **The GM can make a member a spectator, or a player again.** Choose **Player** or **Spectator** beside them on the **Members** tab of **Campaign Settings**, and their open page follows at once. Each button on a member's row is now big enough for a finger. See [Changing a member's role](docs/GM_GUIDE.md#changing-a-members-role).

- **You can change your email address from your Profile & Settings page.** **Change Email** asks for your current password, and the old address is sent a notice when your instance sends email. Five tries an hour are allowed. See [Changing Your Email Address](docs/USER_GUIDE.md#changing-your-email-address).

- **A player with no token on a lit map is told why it is black.** A line at the foot of the map tells them to ask the GM for a token to see through, in the spirit realm too. **Preview Player View** shows it. See [Why parts of the map are dark](docs/PLAYER_GUIDE.md#why-parts-of-the-map-are-dark).

- **A 5E character can roll initiative with advantage.** Tick **Advantage on initiative** on the sheet's **Combat** tab, and initiative rolls two d20s and keeps the higher. A level of exhaustion or the Poisoned condition on the sheet cancels it. See [Rolling Your Own Initiative](docs/PLAYER_GUIDE.md#rolling-your-own-initiative).

- **About CozyVTT shows the credits for the game rules it uses, and CozyVTT's own licence notices.** Open it from the dashboard, your profile, the sign-in page or a campaign's **Campaign Info**. See [Credits](docs/USER_GUIDE.md#credits).

- **A Horror d100 sheet lists armor.** Each piece has a name, an armor value and notes, on the **Combat** tab. See [Horror d100](docs/USER_GUIDE.md#horror-d100).

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.7.0](docs/api-changes/1.7.0.md).

- **CozyVTT stores the game systems and the GM's role under its own names.** The upgrade renames them in your database, and campaign archives and character files written from now on carry the new names. Files from older versions still import; an older version does not read the new ones in full. See [Importing a Campaign](docs/GM_GUIDE.md#importing-a-campaign).

- **The Horror d100 sheet is rebuilt on the open d100 rules.** Characteristics are on the rules' scale, with CHA in place of APP and EDU optional, and each rolls at five times its value. Hit points, power points, the damage modifier and maximum Sanity follow the rules' formulas. See [Horror d100](docs/USER_GUIDE.md#horror-d100).

- **Every saved Horror d100 character and template is converted to the rebuilt sheet.** Each keeps its damage taken, its text and the value of every skill the rebuilt sheet has, and **Original values** on the Story tab shows the owner and the GM every number it had. See [Horror d100](docs/USER_GUIDE.md#horror-d100).

- **The initiative tracker shows you its up and down arrows while you move through a combatant's row with the keyboard.** They show over the combatant's picture. A screen reader now names the combatant on each row's dice button and bin. See [Managing Turn Order](docs/GM_GUIDE.md#managing-turn-order).

- **Mapmaker adds your rooms' walls in one step when you save.** A save with many rooms can no longer be stopped part-way by the request limit everyone on one internet connection shares. Mapmaker says how many walls the map could not take, and why. See [Drawing a map](docs/GM_GUIDE.md#drawing-a-map).

- **Mapmaker shows a texture while you drag.** A **Brush** stroke, a filled **Rectangle** or **Ellipse** and a **Room**'s floor showed in their plain colour until you let go. They now show in the **Texture** they are painted in. See [Drawing a map](docs/GM_GUIDE.md#drawing-a-map).

- **The backend no longer installs the unzipper package and the ten packages it brought.** Campaign imports and backup restores read archives with yauzl, which brings one. Every archive CozyVTT has written is read as before.

- **Horror d100 skills are the open rules' list, in six categories, each with its base chance.** Skills with specialties, such as Firearm, Knowledge and Science, take the rows you add, **Own Skills** takes any other skill, and every skill has a line for notes. A value can be anything from 0 up. See [Horror d100](docs/USER_GUIDE.md#horror-d100).

- **The Horror d100 Backstory tab is now the Story tab, with notes you title yourself.** **Add Note** adds one, and each can be renamed, moved up or down and removed. See [Horror d100](docs/USER_GUIDE.md#horror-d100).

- **A Horror d100 weapon's damage takes `+dm` for the damage modifier.** `+DB` rolls it too, and a modifier of None adds nothing. **Add Weapon** starts a weapon as a fist, **Brawl** at `1D3+dm`, and each weapon has a line for notes. See [Horror d100](docs/USER_GUIDE.md#horror-d100).

- **A Horror d100 roll is named for what it tests.** A click on STR rolls Effort, and the other characteristics roll Stamina, Idea, Luck, Agility, Charm and Knowledge, each at five times the characteristic. SIZ has no roll. See [Rolling from your sheet](docs/PLAYER_GUIDE.md#rolling-from-your-sheet).

- **A Horror d100 character's hit points can go below 0.** The **−** and **−5** buttons on the roster card stopped at 0. The open rules keep count below it, so the card now shows a negative number. See [Campaign Info](docs/PLAYER_GUIDE.md#left-sidebar--campaign-info).

- **Opening and saving a Horror d100 sheet changes only what you edit.** The editor used to work the derived numbers out again each time it opened.

- **The token editor offers four Horror d100 conditions: Major Wound, Dying, Unconscious and Temporary Insanity.** The rebuilt sheet has no fifth. A token that carries it keeps it, shown as one you typed, and a character's tick for it became a note on the Story tab. See [Editing Tokens During Play](docs/GM_GUIDE.md#editing-tokens-during-play).

- **A Horror d100 creature's sixth characteristic is labelled CHA.** It was APP, and no creature's numbers change. See [Saving Throws and Skills](docs/GM_GUIDE.md#saving-throws-and-skills).

- **The example characters are rewritten.** The ready-made characters and the example character files are new, the Horror d100 detective spends the skill points the open d100 rules give a starting character, and the 5E **Background** box and **Create Campaign**'s name box show new examples. Characters you already made from them stay as they are.

- **The token editor's Effects list no longer offers Hexed.** A token already marked **Hexed** keeps it, shown as a condition of your own. See [Editing Tokens During Play](docs/GM_GUIDE.md#editing-tokens-during-play).

- **CozyVTT calls the campaign's game master the GM everywhere.** The screens, messages and guides say GM, and the invitation email, **Create Campaign** and an empty dashboard say game master. See the [GM Guide](docs/GM_GUIDE.md).

- **The 5E sheet's text for each level of exhaustion is reworded.** The effects are the same. The examples under the spell save DC, in the Creature Library's and the Token Manager's name boxes and for a saved roll's name are new.

- **The Creature Library shows the SRD 5.1's credit wherever its creatures may be shown.** The credit is the SRD's own sentence in larger type, with a line saying CozyVTT reformatted and reworded the material, and it shows for **Favorites** and for copies too. The source filter's **SRD (Official)** is now **SRD 5.1**.

- **The three game systems have new names.** The fifth edition fantasy system is **5E (SRD 5.1)**, the three-action fantasy system is **Fantasy d20 (ORC)**, whose first **Theme Color** choice is now called **Royal Blue**, and the percentile horror system is **Horror d100**. See [Character Sheets by Game System](docs/USER_GUIDE.md#character-sheets-by-game-system).

- **The third-party credits are now in `THIRD_PARTY_CREDITS.md`.** The file was `THIRD_PARTY_LICENSES.md`; its content is the same, and a bookmark to the old name needs the new one.

### Removed

- **The unfinished sheet for a fourth game system is gone.** The app never offered it, but a script could make campaigns, characters, templates and creatures for it. All are kept, with no game system: such a campaign plays as one with none, and such a character or template opens as a Flexible sheet. See [Unsupported system](docs/USER_GUIDE.md#unsupported-system).

- **The Horror d100 sheet no longer has half and fifth values, a Luck score, Build, or a lore box of its own.** A character's old Luck score, Build and MOV are in **Original values**, and Knowledge (Blasphemous Lore) on the Skills tab holds the larger of the lore skill and the old box, at most 99. See [Horror d100](docs/USER_GUIDE.md#horror-d100).

### Fixed

- **A token moved just after you lost control of it goes back where it stands on your screen.** A move with the arrow keys, or a drag your screen still allowed, was refused but stayed where you put it until the token moved again or the page was reloaded.

- **A campaign page that reconnects after you left, were removed or the campaign was deleted says so and goes to your dashboard.** It stayed on a table that no longer worked. Opening a campaign you are not in does the same. See [If you leave or are removed](docs/PLAYER_GUIDE.md#if-you-leave-or-are-removed).

- **A campaign page joining the table as you leave the campaign says you left.** It used to say you were removed.

- **The setup wizard's administrator and people who registered now show when they last signed in.** In the Admin Panel's **Users** tab they showed **Never signed in**, with **Invite** offered. Accounts already in use correct themselves when their owner next opens CozyVTT. See [User Accounts](docs/USER_GUIDE.md#user-accounts).

- **Someone who uploaded a campaign picture but does not run the campaign, a former GM among them, can no longer delete or move it while a handout from before 1.6.0 still shows it.** Those handouts are checked first, and you are asked to try again later while some are unchecked. See [Viewing and Managing Assets](docs/USER_GUIDE.md#viewing-and-managing-assets).

- **The notes under the portrait in the sheet editors stay under the portrait.** On a wider screen **Saves as personal token** ran into the field beside it, such as the Horror d100 **Age** box. They now wrap to the portrait's width.

- **A Fantasy d20 sheet waits for you to choose its Class DC's Key Attribute.** New sheets started with Strength, and on a sheet with none the editor showed a different Class DC from the sheet. Both now read 10 until you choose one. See [Fantasy d20 (ORC)](docs/USER_GUIDE.md#fantasy-d20-orc).

- **A Horror d100 creature can have characteristics over 30 and skills over 50.** The Creature Library and the token editor would not save them. A characteristic and a skill can now each be up to 999. See [Saving Throws and Skills](docs/GM_GUIDE.md#saving-throws-and-skills).

- **In a 5E campaign, a creature made for another game system rolls a plain d20 for initiative.** Its Dexterity was read as a 5E score, which could give it up to +10. See [Adding Combatants](docs/GM_GUIDE.md#adding-combatants).

- **Mapmaker's notice of room walls not added after a save reads correctly.** It had a capital letter mid-sentence when none were added, and a second full stop after some reasons. On a map that holds as many walls as it can, it now says to remove some before drawing the rest. See [Drawing a map](docs/GM_GUIDE.md#drawing-a-map).

- **A turn the server refuses shows the token facing the way the server holds it, another member's turn included.** If someone else turned the token while your turn waited, the refusal showed the facing from before your turn until something on the map changed again. See [Turning a Token](docs/GM_GUIDE.md#turning-a-token).

- **A quick third tap or click where you ended a wall line starts a new line there.** It did nothing with a mouse, on a zoomed-out touch screen or with **Snap to grid** off. A double tap or double-click no longer drops a wall polygon under three corners. See [The Wall Drawing Tool](docs/GM_GUIDE.md#the-wall-drawing-tool).

- **The Admin Panel's Status card checks live connections from your browser.** Its **WS** light was green whenever the backend ran, even behind a proxy that refused live connections. Each part now says **Working** or **Down** in words, and **WS** can say **Polling only**. See [Health Check Endpoint](docs/DEPLOYMENT.md#health-check-endpoint).

- **On a touch screen, Mapmaker shows the see-through stamp as soon as your finger touches the map.** It showed only once the finger slid, so you could not see where a tap would paint the stamp before lifting. See [Drawing a map](docs/GM_GUIDE.md#drawing-a-map).

- **Done in Mapmaker finishes the polygon or curve you are drawing.** It dropped them. Each is painted as `Enter` paints it, and a polygon with fewer than three corners is kept for when you open Mapmaker again. See [Drawing a map](docs/GM_GUIDE.md#drawing-a-map).

- **Mapmaker adds your rooms' walls where their floors are, even if the map's size is changed on another device while you save.** The walls went in at the size your screen still showed, away from the floors.

- **Mapmaker puts down a selection you moved or pasted, and keeps it in your draft, when you switch to another tab or app.** A phone that closed the page in the background lost it, with no draft at all if it was your only change. See [Drawing a map](docs/GM_GUIDE.md#drawing-a-map).

- **A damaged or hand-made backup or campaign archive no longer stops the server.** A backup holding a file name the server cannot write ended the backend, and an archive the import refused could too. Both are now refused with the reason, and nothing changes. See [Database Backups](docs/DEPLOYMENT.md#database-backups).

- **A damaged campaign archive is refused with a plain message.** One whose directory placed a file far past its end was answered as a server problem. The import window now says "The file is not a ZIP archive, or it is damaged." See [Campaign Export & Import](docs/GM_GUIDE.md#campaign-export--import).

- **A campaign exports and imports with a picture or sound uploaded before 1.5.2 under a file name over 500 characters.** The import left that file out. The archive now carries the name shortened to 255 characters. See [Campaign Export & Import](docs/GM_GUIDE.md#campaign-export--import).

- **After you remove a member, the keyboard focus stays in the Members list.** It fell to the page, so you had to tab from the top again. It now moves to the next member, or the one above when you removed the last. See [Removing a Player](docs/GM_GUIDE.md#removing-a-player).

- **A creature's ability score of 0 stays 0 in the Creature Library and the token editor.** Typing 0, or emptying the box, changed it to 10. An emptied box now keeps its score, and one past the highest allowed drops to it when you leave the box. See [Saving Throws and Skills](docs/GM_GUIDE.md#saving-throws-and-skills).

- **Campaign Info names your role as Player or Spectator.** **Your role** showed it in capitals, as PLAYER or SPECTATOR.

- **What you draw with the wall tool on a touch screen shows at once.** A **Polygon**'s corners and edges stayed hidden, and walls kept their old colour after you picked a **Wall color**, until something else redrew the map. See [The Wall Drawing Tool](docs/GM_GUIDE.md#the-wall-drawing-tool).

- **A creature's score boxes show the whole score.** In **Edit Token** a score of two or more digits could be cut off at the edge of its box. Scores of up to four digits now fit there and in the Creature Library's form. See [Editing Tokens During Play](docs/GM_GUIDE.md#editing-tokens-during-play).

- **A backend stopped while it is still starting no longer takes ten and a half minutes to stop.** Stopped, restarted or upgraded while it waited for the database or ran its migrations, it ran until Docker ended it at that limit. It now stops once that step is done. See [Stopping and Starting](docs/DEPLOYMENT.md#stopping-and-starting).

- **A roll's subtracted modifier shows with a minus.** Under a roll such as `1d20-1`, the small box for the modifier read "+1". It now reads "-1", and a multiplied or divided one reads "×2" or "÷2".

- **The roll menu heads a Horror d100 character's first rolls Characteristics.** It read **Abilities**, which the sheet does not call them.

- **Add Combatant names each token's kind as NPC, Player or Object.** It read "Npc".

- **A GM's own secret roll says it is hidden from the players.** It said the GM could still see it, which is how it reads for a player's roll.

## [1.6.0] - 2026-11-09

### Upgrading from 1.5.4

The upgrade is the usual one. Back up first, as always (see [Database Backups](docs/DEPLOYMENT.md#database-backups)), then rebuild and restart:

```bash
git pull origin main
docker compose up -d --build
```

There is a database change, made by itself on the first start in five steps, one after another. All of it is added; no message, map, campaign, saved roll or document you have is changed or removed:

- Chat messages gain a column for the person a whisper is for, and an index, and the kinds of chat message gain one, the whisper.
- Maps gain a table for what is drawn on them, and campaigns a column for whether players may draw, which is on for every campaign you have.
- Maps gain a column for the colour a map drawn with **Mapmaker** is made in, empty on every map you have.
- Saved rolls gain two columns, for the character a roll is made as and what it is for. Both are empty on every saved roll you have, so each rolls as it did.
- Documents gain a table of the pictures each one shows by its address, and uploads a column for when a document was last read for it; both start empty. The server fills them as a document is uploaded, written or saved. It reads the plain text and Markdown documents you already have after the upgrade, each once, five at a time whenever a player opens their Asset Library or a picture or anyone deletes an asset, until all have been read.

There is no new server setting and no manual step. The backend and frontend containers are rebuilt with the new code. `nginx/nginx.conf` and `docker-compose.yml` do not change, so `git pull` does not stop at your own edits to them, and a proxy of your own in place of the bundled nginx needs nothing new.

To go back to 1.5.4 after upgrading, restore the backup you took before the upgrade. The restore also takes back everything done since the upgrade, the drawings and whispers among it. Without the restore, 1.5.4 cannot read a whisper: the chat of a campaign where one was sent shows an error in place of its history. After going back, reload every open CozyVTT tab, since a page still open from this release would send a message meant as a whisper to the whole table.

#### What you will notice

- **The chat has a To list above the message box.** It starts at **Everyone**, so a message goes to the whole table until someone chooses a person.
- **On a phone or a tablet, the map's toolbar, the menus and many buttons are bigger, and text in boxes is at least 16 pixels high.** With a mouse they look as before.
- **Players can draw on the map.** **Players may draw** is on in every campaign after the upgrade (turn it off in **Campaign Settings**, on the **General** tab), and drawings show over fog and the dark for everyone, so a note to keep from players needs **Only I can see this**.
- **A 5E or Fantasy d20 sheet you can roll from has Roll mode in its header.** It starts at **Normal** each time the sheet opens, so a click rolls as before.
- **In a long session the chat holds the newest 400 messages.** **Load More**, at the top of the chat, brings back older ones.
- **A player can no longer turn their token while the session is paused or has ended.** The GM turns any token at any time.
- **Below 1,024 pixels wide the campaign page has a phone layout, and the Desktop Required notice is gone.** That is a phone, most tablets held upright, or a narrow browser window at the usual text size.
- **A player's Asset Library no longer lists the pictures of maps the table is not on.** Each comes back while the table is on a map using it.
- **Just after the upgrade, a map picture in an older handout may not load for players.** The server reads each handout once, a few at a time as the table plays; opening the handout again afterwards shows the picture.
- **Each map's card in the Map Library, except the active map's, has Open to prepare beside Set Active.**
- **A backup of tens of thousands of uploaded files takes longer to make.** About 18 seconds for 40,000 files, where 1.5.4 took about 9; about a minute for 80,000 and two minutes for 100,000.

#### What to do afterwards, if it applies to you

- **Reload any CozyVTT page left open through the upgrade.** Until you do, it shows a whisper to you as an ordinary message; only you and its sender are sent it.
- **If you have put a symbolic link in `backend/uploads`, back up what it points to on its own.** A backup leaves the link out and the backend log names it, and a backup made before the upgrade did not hold those files either. See [Via the Admin Panel](docs/DEPLOYMENT.md#via-the-admin-panel).

### Added

- **Whisper to one person in the chat.** ([#45](https://github.com/CheekyChinchilla/CozyVTT/issues/45)) Choose someone in the **To** list above the chat box, or type `/w` and their name; only the two of you see it, and the GM sees a whisper only when they are one of the two. Whispers are stored like the rest of the chat, so whoever runs the server can read them in its database and backups. See [Whispering to one person](docs/USER_GUIDE.md#whispering-to-one-person).

- **Draw on the map.** ([#46](https://github.com/CheekyChinchilla/CozyVTT/issues/46)) **Draw**, in the map's toolbar, has a pen, lines, arrows, shapes and text labels that everyone on the map sees, over tokens, fog and the dark. The GM can keep a drawing to themselves with **Only I can see this**, and players draw while **Players may draw** is on, except while the session is paused or has ended. See [Drawing on the map](docs/GM_GUIDE.md#drawing-on-the-map) and [Drawing and pointing](docs/PLAYER_GUIDE.md#drawing-and-pointing).

- **A laser pointer for the map.** **Laser pointer**, in the drawing tools, draws a trail everyone sees as you drag, which fades within 3 seconds and is never kept. See [Drawing and pointing](docs/PLAYER_GUIDE.md#drawing-and-pointing).

- **Draw a map in CozyVTT.** ([#46](https://github.com/CheekyChinchilla/CozyVTT/issues/46)) **Create Map** has **Draw a map**, a blank map you paint with **Mapmaker**: brushes, shapes, textures, rooms that add their own walls, stamps, fill, text and more. **Save** writes the painting over the map's picture after asking and keeps no earlier version, so download the picture first to keep it; an unsaved painting is kept as a draft in the browser. See [Drawing a map](docs/GM_GUIDE.md#drawing-a-map).

- **Prepare a map while your players keep playing.** **Open to prepare**, on a map's card in the **Map Library**, opens a map on the GM's screen only; players are sent nothing of it until **Bring everyone here**. See [Preparing a map while the table plays](docs/GM_GUIDE.md#preparing-a-map-while-the-table-plays).

- **The campaign page fits a phone.** ([#31](https://github.com/CheekyChinchilla/CozyVTT/issues/31)) Below 1,024 pixels wide the map fills the screen, with **Map**, **Chat**, **Dice**, **Initiative**, **Party** and **More** along the bottom, each opening its panel as a sheet over the map. Every control there is at least 44 by 44 pixels, and the on-screen keyboard never covers what you type. See [The campaign page on a phone or tablet](docs/USER_GUIDE.md#the-campaign-page-on-a-phone-or-tablet).

- **CozyVTT can go on a phone's or a tablet's home screen,** from the browser's own menu. It opens full screen at the dashboard, without the browser's address bar; on Android, Chrome installs it full screen only from an `https://` address. See [Adding CozyVTT to your home screen](docs/USER_GUIDE.md#adding-cozyvtt-to-your-home-screen).

- **The table works by touch on a tablet.** Pinch to zoom, drag to move the view, slide a finger to carry a token, and press and hold a token or a door for its menu or empty ground to ping it. A tap on a token shows its card, and the new **Ping** button pings the next spot you tap. See [On a touch screen](docs/PLAYER_GUIDE.md#on-a-touch-screen).

- **Double tap the map to ping it on a touch screen.** Two quick taps on empty ground ping the spot for the whole table, while no tool is up. See [Pointing at the Map](docs/PLAYER_GUIDE.md#pointing-at-the-map).

- **A roll from a character sheet shows that it went.** The stat pressed gives a short pulse, a phone that allows it gives a short buzz, and while the **Dice** panel is off the screen a message gives the result, such as "Longsword Attack: 17". See [Rolling from your sheet](docs/PLAYER_GUIDE.md#rolling-from-your-sheet).

- **Roll with advantage or disadvantage from a sheet on a phone or a tablet.** On a 5E or Fantasy d20 sheet, press and hold a stat for its **Normal**, **Advantage** and **Disadvantage** menu. A 5E or Fantasy d20 sheet also has **Roll mode** in its header on every device, which applies to every check, save, skill and attack you roll from it until you change it or close the sheet. See [Rolling from your sheet](docs/PLAYER_GUIDE.md#rolling-from-your-sheet).

- **Move, turn and step through tokens from the keyboard.** Click a token to select it, then use the arrow keys to move it, **[** and **]** to turn it, **,** and **.** to step to the next token and **Enter** for its menu. Keyboard moves follow the same rules as the mouse. See [Moving Your Token](docs/PLAYER_GUIDE.md#moving-your-token).

- **A list of the map's keyboard shortcuts.** Press **?** on the map, or click **Keyboard shortcuts** in the header, to see every key the map takes. See [Keyboard Shortcuts](docs/GM_GUIDE.md#keyboard-shortcuts).

- **While you hold a token, the map shows how far it has come.** The bottom left of the map shows the distance, such as "Carried 15 ft (3 sq)", measured as the **Ruler** measures. See [Moving Your Token](docs/PLAYER_GUIDE.md#moving-your-token).

- **Follow my selection in Player Preview.** The box beside **Preview Player View** offers **Follow my selection**, which shows what the token you select sees; it never falls back to your own view. See [Previewing the Player View](docs/GM_GUIDE.md#previewing-the-player-view).

- **The AoE Shape panel has a Snap to grid box.** Unticked, a shape goes exactly where you click or tap, which a finger or a stylus could not do before. On a touch screen, slide from a cone's or a line's origin to aim it. See [Measuring and Spell Areas](docs/PLAYER_GUIDE.md#measuring-and-spell-areas).

- **On a touch screen the GM moves a combatant up or down the order with arrows on its row.** Dragging by touch does not work in every browser. See [Managing Turn Order](docs/GM_GUIDE.md#managing-turn-order).

- **Reset position puts the GM's tool panels back in their corner.** The bar above the **Fog of War**, **Walls** and **Lights** panels offers it once you have moved them.

- **The Walls panel has buttons for what took a key or a double-click.** **Done**, **Cancel**, **Add to selection** and **Delete segment** sit in the panel, and its **Undo** now does what **Ctrl+Z** does. See [The Wall Drawing Tool](docs/GM_GUIDE.md#the-wall-drawing-tool).

- **Edit Token offers 5E effects beside the conditions.** **Blessed**, **Concentrating**, **Hasted** and six more each have a badge no condition shares. See [Editing Tokens During Play](docs/GM_GUIDE.md#editing-tokens-during-play).

- **Give temporary hit points from a token's menu or the roster.** **Temporary HP...** asks how many and, when the creature already has some, whether to keep those or take the new ones. It is not offered for Horror d100. See [Granting Temporary Hit Points](docs/GM_GUIDE.md#granting-temporary-hit-points).

- **Players and spectators can leave a campaign.** **Leave Campaign**, under **Your role** in **Campaign Info**, asks first. Your characters go back to **My Characters**, and your notes and saved rolls stay readable on your dashboard. See [Leaving a campaign](docs/PLAYER_GUIDE.md#leaving-a-campaign).

- **A saved roll can keep a character and a purpose of its own.** In **Saved**, a roll has optional **Character** and **Purpose** boxes; a saved roll you already have rolls as before. See [Rolling Dice](docs/USER_GUIDE.md#rolling-dice).

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.6.0](docs/api-changes/1.6.0.md).

- **A player can no longer turn their token while the session is paused or has ended, as with moving it.** The GM turns any token at any time, and a player can still change their token's conditions.

- **Lighting on a very large map is worked out at a slightly lower resolution.** On a lit map of more than 16,777,216 pixels, such as 5,000 by 3,400, the edges of light and shadow are a little softer. That is the largest canvas Safari on an iPhone or iPad can hold.

- **On a touch screen the ruler measures by taps.** The GM taps a start and an end; a player's ruler starts at their token and a tap sets the end. See [Measuring and Area Templates](docs/GM_GUIDE.md#measuring-and-area-templates) and [Measuring and Spell Areas](docs/PLAYER_GUIDE.md#measuring-and-spell-areas).

- **A click or a tap on a combatant's name in the initiative tracker opens its menu.** A double-click still opens a character's sheet at once.

- **On a phone or a tablet, the map's toolbar, the menus and many buttons are at least 44 by 44 pixels.** With a mouse they keep their size. See [On a touch screen](docs/PLAYER_GUIDE.md#on-a-touch-screen).

- **The Dice panel shows more rolls.** Each roll takes two lines with its total large beside them, where it repeated its numbers three times. The seven dice share one row, **d20** first, and **Character** and **Purpose** wait behind **More**. See [Rolling Dice](docs/USER_GUIDE.md#rolling-dice).

- **System notices in the chat take one quiet line.** A session paused or resumed, or the spirit layer shown or hidden, is a small centred line in place of a card like a message, and the message box's placeholder no longer repeats the keys written under it.

- **Pop-up messages have a solid background.** They were see-through, so one over the map or a character sheet's heading was hard to read.

- **The chat box grows as you type,** up to six lines on a computer and four on a phone, then scrolls, and shrinks back once the message is sent. It stayed two lines tall on a computer. See [The Chat Panel](docs/USER_GUIDE.md#the-chat-panel).

- **The chat holds the newest 400 messages, and Load More brings back older ones.** A long session made the page heavier the longer the table played. Nothing is deleted: the whole history stays on the server. See [The Chat Panel](docs/USER_GUIDE.md#the-chat-panel).

- **A backup leaves out a symbolic link in the uploads folder, and the backend log names it.** A restore turned such a link into a small file holding its path, and the files behind it were never in the backup. A campaign export leaves out a linked picture or sound the same way. See [Via the Admin Panel](docs/DEPLOYMENT.md#via-the-admin-panel).

### Removed

- **The Desktop Required notice is gone.** Below 1,024 pixels the campaign page now uses its phone layout, a narrow browser window on a computer included, and the remembered **Continue anyway** is no longer read. See [The campaign page on a phone or tablet](docs/USER_GUIDE.md#the-campaign-page-on-a-phone-or-tablet).

### Fixed

- **On a lit map without fog of war, players no longer see a strip of the map's edge.**

- **A token template copied to another campaign soon after the library opened says where it went.** The library loaded its list a second time just after opening, which took the message away.

- **Create Backup says when the Admin Panel could not restore the backup it made.** A backup over the restore's limits (4 GB, 100,000 files or 10 GiB unpacked) is still made, now with a warning pointing to the command-line restore. See [Database Backups](docs/DEPLOYMENT.md#database-backups).

- **A backup of tens of thousands of uploaded files no longer runs the backend out of memory.** With the usual 512 MB a backup of about 60,000 files used to stop part-way; 100,000 files now back up within about 275 MB.

- **A backup no longer holds a file that makes the restore refuse it.** A file in `backend/uploads` with two dots in a row or a backslash in its name is left out and named in the backend log; rename it to back it up. See [Via the Admin Panel](docs/DEPLOYMENT.md#via-the-admin-panel).

- **An imported campaign's pictures and sounds keep their names, descriptions and tags.** Export the campaign again from a server running this version; an older archive does not carry them. See [Exporting a Campaign](docs/GM_GUIDE.md#exporting-a-campaign).

- **A campaign export stopped part-way no longer keeps a file open in the backend.**

- **Text holding the null character is refused with a message, and a campaign archive holding one imports.** Pasted text carrying the invisible character U+0000 failed to save with a vague error; it is now refused with "Text cannot contain the null character (U+0000)." Type the text again instead of pasting it. An archive is imported with the character taken out.

- **Stopping the backend no longer forgets what a player explored in the second before the stop.**

- **A password reset email asked for just before the backend stops is still sent.** A mail server slower than 2 seconds can still miss it; asking again after 5 minutes sends a new link.

- **A GM who handed the GM seat over can no longer delete the new GM's map pictures.** A member who does not run the campaign may delete or move a file they uploaded only while nothing but their own characters, tokens and documents use it. See [Viewing and Managing Assets](docs/USER_GUIDE.md#viewing-and-managing-assets).

- **Deleting a picture asks first when a document can show it.** A text or Markdown document showing the picture by its address, such as a handout, is now listed in the question. See [Viewing and Managing Assets](docs/USER_GUIDE.md#viewing-and-managing-assets).

- **A refused move no longer names a creature hidden under fog.** The note says "Someone" for a creature the player cannot see.

- **A token someone is carrying goes back to its square when they are removed from the campaign.**

- **Players' pages stop hearing about a map once the table has left it.** For up to a second after a switch made from another tab or by a script, a few updates for the old map could still arrive; they carried nothing players had not just been shown.

- **A map's spirit layer picture is never drawn over another map.**

- **A player's fog of war is drawn even when something drawn before it on the map fails.**

- **A fog box over most of a large map, and a wide view of explored ground, are no longer lost.** Ground lost this way before the upgrade is remembered once a token sees it again after the map is next opened.

- **A large lit map pans smoothly for players.** A frame while panning a 5,600 by 4,200 lit map took about 1.15 seconds in a slowed test and now takes 17 milliseconds.

- **The map is drawn at your screen's resolution.** On phones, tablets and high-density displays the map, tokens and walls are sharp, up to three pixels per point.

- **A new map fits the view even when its picture arrives before the map area has a size.**

- **Changing a map's picture during play no longer blanks the map while the new picture loads.** The old picture stays until the new one is ready.

- **In Player Preview a click no longer picks up a creature the preview does not show.** To move a hidden creature, return to your own view first.

- **A token you have picked up keeps its hit-point bar, condition badges and rings** while it waits on its own square.

- **A wall or a light the map has no room for is no longer drawn.** At 5,000 walls or 200 lights the tools refuse before drawing, and anything else the server refuses is taken off your map again. See [The Wall Drawing Tool](docs/GM_GUIDE.md#the-wall-drawing-tool).

- **A wall line you had started no longer waits, unseen, in another tool.** Choosing another tool drops it; the walls its clicks placed stay.

- **Esc closes only the roll picker or the menu it is pressed in,** and no longer also puts away the map's tool.

- **Tab moves on from a panel divider while the pointer rests on the map.** Tab pings only while the map has the keyboard.

- **Tab no longer pings beside the map's picture.**

- **Edit Token saves to the map its token is on,** even if the map on screen changes while it is open.

- **Edit Token offers no 51st condition.** At 50, the conditions a token does not carry are greyed out, with a note saying why.

- **A token turned several times in quick succession ends up facing the way it was turned last.** Each turn was sent at once, so the server could store them out of order, and two refused turns could leave the token showing a facing never stored. A refused turn now puts back the facing the server last stored.

- **A token's or a door's menu, and a Roll... picker opened from it, close when the map changes.**

- **A token's or a door's menu closes when a character's menu opens.**

- **A door's menu stays on the screen** near the right or bottom edge.

- **A token's menu opens with Move to Map… shut.**

- **A token's menu shows one divider above Remove from Map in a campaign with one map.**

- **A tap on a menu over a divider between the page's columns works.**

- **The initiative tracker opens a combatant's character sheet whatever map their token is on.** **Roll...** is still offered only for a combatant on the map on screen, and players' trackers are unchanged. See [A Combatant's Sheet and Rolls](docs/GM_GUIDE.md#a-combatants-sheet-and-rolls).

- **The AoE Shape panel no longer covers the map's toolbar with a mouse.**

- **The map's toolbar fits a narrow map.** It wraps onto a second row, and the panels below it start under that row.

- **The campaign page stays above the browser's toolbar on a phone or a tablet.**

- **The chat and the Dice log stay at the newest message or roll when their panel gets shorter.**

- **The Dice panel's colours follow the app's theme whether your computer is set to light or dark, and its quick dice stay readable under the pointer.**

- **Damage and hit dice the dice cannot roll are no longer offered as a roll.** The **Roll...** pickers leave such damage out, and on a sheet damage such as `1d8 slashing` shows as written and says why it cannot roll; **Custom Roll** explains a refusal before sending. See [Rolling from your sheet](docs/PLAYER_GUIDE.md#rolling-from-your-sheet).

- **A character sheet's roll menu stays on the screen, and Esc closes only the menu.**

- **On a phone or a tablet a character sheet shows which stats roll.** The dice icons that showed only under a mouse pointer now show all the time.

- **Character sheets and their editors fit a phone.** Below 640 pixels wide or 500 tall they take the whole screen, and the 5E, Fantasy d20, Horror d100 and Flexible layouts are rearranged to fit a phone. See [The Character Editor](docs/USER_GUIDE.md#the-character-editor).

- **Every tab of a character sheet can be reached on a phone.** Tabs wrap onto a second row where they do not fit.

- **On a phone or a tablet, a swipe on a Flexible sheet's editor scrolls the page.** A finger drags a section or an entry by its grip.

- **A sheet editor's two notes under the portrait no longer overlap.**

- **Text dragged from one box to another in a character sheet opened from the map now lands there.**

- **A Horror d100 creature is no longer given 5E's Challenge Rating and worked-out saves and skills.** The Creature Library and the token editor name its characteristics as its stat block does, and take its skills as printed. See [Saving Throws and Skills](docs/GM_GUIDE.md#saving-throws-and-skills).

- **Importing a character file made for a game system this CozyVTT doesn't have gives a message.** Choosing the file used to break the preview; it's now refused there, naming the system. See [Character Templates](docs/USER_GUIDE.md#character-templates).

- **The Horror d100 skills list puts its headings over its columns.**

- **A Horror d100 age saved as text shows in the editor and is kept until you type a number.** An age already replaced by 0 is in a backup taken before that save.

- **The My Characters page and the character editor's page no longer scroll sideways on a phone.**

- **Tapping a box on an iPhone or an iPad no longer zooms the page.**

- **Dialogs, side panels and pop-up messages fit a phone.**

- **The dashboard fits a phone narrower than 400 pixels when you are an administrator.**

- **The Admin Panel fits a phone.** Its tabs scroll sideways in their own row.

- **The Crop Avatar window works on a phone, a tablet and the keyboard.**

- **Every map card in the Map Library can be deleted on a phone.**

- **On a screen narrower than 1,024 pixels, the Creature Library's and Token Templates' forms open in place of the list.** See [Creating Custom Creatures](docs/GM_GUIDE.md#creating-custom-creatures).

- **Create Custom in the Creature Library opens an empty form while a creature is being edited.**

- **Create Map's and Edit Map's buttons no longer sit over the form.**

- **The grid preview in Create Map and Edit Map is sharp on a phone.**

- **Edit Map shows the grid preview beside the grid's settings,** with the lighting and fog switches in a **Lighting and Fog** section below.

- **Create Map and Edit Map describe the Alternating diagonal rule at the map's Grid Scale,** such as "10/20/10/20 ft diagonals" on 10 ft squares.

- **Each Confirm? in the Fog of War panel stays readable.**

- **The Lights panel spells Global Illumination as Edit Map does.**

- **Deleting a campaign tells its owner once.**

- **Remove from Campaign names the character,** as in "Remove Ash's hero from the campaign?"

- **The remove button is no longer shown beside the campaign's owner** on the **Members** tab of **Campaign Settings**.

- **Removing a spectator from a campaign calls them a spectator.**

- **The Members tab in Campaign Settings writes each role as the rest of the app does.**

- **The dashboard no longer shows a campaign you have just been removed from.**

- **Character sheet tabs and the Admin Panel's tabs work as tabs for a screen reader and the keyboard.** **Tab** stops on the open tab, and the arrow keys, **Home** and **End** move between them.

- **A screen reader names more controls.** Every remove button in the sheet editors, the size boxes in Create Map and Edit Map, **Include audio assets**, the ✕ on the Creature Library and Token Templates forms, **Preview Player View**, and the buttons that show only an icon on a phone.

- **The keyboard reaches your avatar on the Profile page.** It is a button, **Change avatar**, that **Tab** reaches.

### Security

- **Players no longer see map pictures before the table goes there.** A map picture in a campaign's library shows to players and spectators only while their table is on a map using it; handouts the GM shares keep their pictures. See [Uploading Assets](docs/USER_GUIDE.md#uploading-assets).

- **What one account can make the server hold for its live connections is bounded.** A signed-in account could make the server keep answers in memory until the backend passed its memory limit and restarted, dropping every table. Messages from one account are now rate limited, and a connection that stops reading is closed.

- **A condition named `constructor` or `__proto__` on a token no longer breaks the map.**

## [1.5.4] - 2026-10-25

### Upgrading from 1.5.3

The upgrade is the usual one. Back up first, as always (see [Database Backups](docs/DEPLOYMENT.md#database-backups)), then rebuild and restart:

```bash
git pull origin main
docker compose up -d --build
```

There is one new setting, `BACKEND_MEMORY_LIMIT`, which you can leave out: without it the backend keeps the 512 MB it has always had (see [Backend memory](docs/DEPLOYMENT.md#backend-memory)). No setting is removed, and there is no database change or manual step. The backend and frontend containers are rebuilt with the new code. The nginx container is recreated, because `docker-compose.yml` now stops it with a different signal.

If you have edited `docker-compose.yml`, `git pull` stops at it because this release changes it. Set your edits aside and bring them back with `git stash`, `git pull origin main` and `git stash pop`, as described in [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml). If you deleted the `nginx` service to use your own proxy, `git stash pop` reports a conflict there, because this release changes that service. Keep it deleted: remove the lines from `<<<<<<< Updated upstream` down to `=======`, both included, and the `>>>>>>> Stashed changes` line below them, then run `git reset` and `git stash drop` as the guide says. If you changed the backend's `memory: 512M` line, `git stash pop` reports a conflict there too. Keep the new line, `memory: ${BACKEND_MEMORY_LIMIT:-512M}`: remove the `<<<<<<< Updated upstream` line, and the lines from `=======` down to `>>>>>>> Stashed changes`, both included. Then put your value in `.env` as `BACKEND_MEMORY_LIMIT=` followed by it, such as `BACKEND_MEMORY_LIMIT=1G`, and run `docker compose up -d`.

#### What you will notice

- **The app needs Firefox 128 or newer.** Chrome and Edge 111 and Safari 16.4 are still enough.
- **A new map, token or avatar picture has size limits.** At most 16,384 pixels a side, and for an animation at most 1,000 frames; pictures already uploaded are kept as they are.
- **Character sheets take your theme.** A dark theme no longer shows a pale card with light text on it.
- **An invitation sent from the app runs out after 14 days.** One that has run out can be sent again, and **Campaign Settings → Members** lists the ones still open.
- **A player rolls initiative once per fight.** A second roll is refused; the GM can still change the number.
- **A saved roll that cannot work is refused when it is used,** such as one that could divide by zero, with the reason; edit it to fix it.

#### What to do afterwards, if it applies to you

- **If you serve CozyVTT with your own Nginx** following [Serve with Nginx](docs/DEPLOYMENT.md#5-serve-with-nginx), you can narrow its security policy as the bundled one now is: copy the `map $host $csp_socket_sources` block from the top of the example into the top of your site file, and in your `Content-Security-Policy` line change `connect-src 'self' ws: wss:` to `connect-src 'self' $csp_socket_sources`. Then `sudo nginx -t` and `sudo systemctl reload nginx`. Your current line keeps working if you leave it.

- **If your `DATABASE_URL` names a schema** (it ends in `?schema=` followed by a name other than `public`), everyone is signed out by the upgrade and signs in once more: sign-ins are now kept in that schema. The ones from before stay in a `session` table in the `public` schema, which CozyVTT no longer reads. If nothing else on that database uses a table of that name, you can remove it with `DROP TABLE public.session;`.

- **If your `DATABASE_URL` names a schema and you kept backups made with `backup.sh`,** those files hold the whole database, so neither the dashboard nor the scripts restore them now. Keep them, and make a new backup with **Create Backup** on the Admin Panel's **Backups** tab after the upgrade: it holds your schema alone and restores as usual. To restore one of the older files, follow [Restoring an older script backup of an install that names a schema](docs/DEPLOYMENT.md#restoring-an-older-script-backup-of-an-install-that-names-a-schema).

### Added

- **The backend's memory limit is a setting.** Set `BACKEND_MEMORY_LIMIT` in `.env` (`1G`, `2G`) and run `docker compose up -d`; without it 512 MB applies, as before, and it cannot go below 256M. See [Backend memory](docs/DEPLOYMENT.md#backend-memory).

- **See and clear an account's sign-in lock from the Admin Panel.** In **Admin → Users** a locked account shows **Locked until**, and **Clear lock** lets it sign in at once with its usual password. See [Logging In](docs/USER_GUIDE.md#logging-in).

- **A Horror d100 character's contacts, and notes on Luck and wealth, can be edited.** **Edit** has a **Contacts** list on the **Possessions** tab, a note under **Luck Score** and **Wealth notes** under **Assets**.

- **Specialised skills can be added to a Horror d100 character.** Fighting, Firearms and science specialisations come from the rulebook's list at their base values, and **Add Language** and **Add Skill** add others.

- **A 5E sheet shows an item's value, the character's carrying capacity and the player's name.**

- **See and withdraw the invitations you have sent.** **Campaign Settings → Members** lists them under **Invited**, with an **×** to withdraw each, and an invitation now runs out after 14 days.

- **Continue anyway on the campaign page in a narrow window.** ([#85](https://github.com/CheekyChinchilla/CozyVTT/issues/85)) Below 1024 pixels wide the **Desktop Required** notice gained a button that opens the desktop layout; your browser remembers the choice.

- **Jump to newest in the chat and the Dice panel.** While you are scrolled up, a button at the bottom of the list takes you down to what has arrived.

- **Open a combatant's sheet and roll for them from the initiative tracker.** ([#90](https://github.com/CheekyChinchilla/CozyVTT/issues/90)) Right-click a combatant for **View Character Sheet** and **Roll...**, or double-click a player character's row for their sheet. See [A Combatant's Sheet and Rolls](docs/GM_GUIDE.md#a-combatants-sheet-and-rolls).

- **Tokens can be turned to face any direction.** ([#89](https://github.com/CheekyChinchilla/CozyVTT/issues/89)) Right-click a token for **Rotate Left** and **Rotate Right**, 45 degrees a turn; the GM can type an exact **Facing** in **Edit Token**. See [Turning a Token](docs/GM_GUIDE.md#turning-a-token).

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.5.4](docs/api-changes/1.5.4.md).

- **A server admin moving someone's personal file into a campaign is written to the activity log,** under **Recent Admin Actions** on the Admin Panel's **Activity** tab.

- **The placeholders in the 5E and Fantasy d20 editors' headers take the header's own colour.**

- **The Asset Library, the pickers and the Map Library load small previews of maps and tokens,** so a library of large maps opens faster. A picture imported from an archive, or uploaded before previews were made, is still shown full size.

- **In Chrome, Edge, Safari and on phones, the document reader offers a PDF as a button to open it in a new tab.** Those browsers will not show a PDF inside the reader; Firefox on a computer still does.

- **Only an asset's uploader can move it to their Personal library.** A campaign's GM can still delete such an asset and make the other moves.

- **The app now needs Firefox 128, from July 2024, or a newer version.** The styles moved to Tailwind CSS 4, which uses features Firefox added in 128. Chrome and Edge 111 and Safari 16.4 are still enough, and Firefox ESR 128 and later are new enough.

### Removed

- **The backend no longer installs the mathjs package,** about 20 MB with its dependencies. Dice roll as before.

- **The Horror d100 read-only sheet no longer has a palette button.** Choose the header colour in **Edit**, as on the other sheets.

### Fixed

- **Stopping or upgrading CozyVTT during a restore lets the restore finish,** for up to 10 minutes, and `docker compose logs backend` says it is waiting.

- **A database password with a `%` that encodes nothing works for every backup and restore.** A password such as `pa%ss` or `100%` broke them all; percent-encoded characters such as `%40` are decoded as before.

- **Backups and restores work on an install whose database address carries settings of the app's, and keep to the schema it names.** On an address that names a schema, a backup and a restore cover that schema alone. The backup and restore scripts work with the `public` schema only, and refuse another, pointing to the Admin Panel's backups.

- **A restore sent a damaged upload says so:** "The upload could not be read. Nothing was changed."

- **A backup no longer holds an empty backups folder among the uploaded files.**

- **A restore is listed in Admin → Activity when the database update after it fails.**

- **A backup the restore refuses part-way gives its disk space back at once.**

- **The warning about a missing or example session secret names the right file:** the `.env` in the CozyVTT folder for Docker, and `backend/.env` without Docker.

- **A notes download someone stops part-way is no longer logged as an error.**

- **The backend's log no longer shows an error each time two overlapping changes are sorted out.** Each retry is logged only with `LOG_LEVEL=debug`, and an error only when the backend gives up after 5 tries.

- **The backend container finds a database whose address names no port.** It uses PostgreSQL's usual port, 5432.

- **The backend starts when its uploads or logs folder is on a NAS or network share that refuses a change of owner.** It warns if it cannot write there, naming the user ID to give the folder to. See [the backend's log says it cannot write to `/app/uploads` or `/app/logs`](docs/DEPLOYMENT.md#the-backends-log-says-it-cannot-write-to-appuploads-or-applogs).

- **A second stop while the backend is stopping no longer logs an error.**

- **Stopping CozyVTT no longer waits 10 seconds while a player is connected.**

- **The instance's name and branding arrive once the server answers,** on a page opened while CozyVTT was restarting.

- **The two-factor setup page says when the server is not answering.**

- **Copy works for a new user's temporary password on a plain-HTTP instance,** and says so when it cannot.

- **A one-letter display name can be chosen on every page.**

- **Two refusals name their buttons as the app shows them:** **Send Reset Link** and **Change Password**.

- **The server refuses a sign-up whose email address holds `<` or `>`.**

- **A campaign keeps showing a map or token picture from the personal library of someone who deleted their account.** A personal file used only by one campaign the account was in now becomes that campaign's own; others get a line in **Activity**. Files kept by an earlier deletion show under the **No Uploader (account deleted)** filter on the Admin Panel's **Assets** tab, for an administrator to move.

- **A map you switch to cannot be deleted at the same moment.**

- **The Campaign Roster keeps up with characters deleted, created into the campaign, or moved to another one.**

- **A campaign's name and description can be as long as the server allows,** 200 and 5,000 characters.

- **A campaign that exports can be imported again, however large.** Maps, pictures and sounds are limited only by the archive's 1,000 files, and custom creatures and token templates by 2,000 each; **Export Campaign** says when a campaign is over those.

- **A campaign import keeps picture and sound names within an upload's limits,** 200 characters for a name and 255 for a file name.

- **A new invitation appears on the dashboard without pressing Refresh.**

- **An invitation names the campaign's GM,** where it named the owner.

- **Campaign Settings shows Danger Zone only to those who may delete the campaign:** its owner and administrators.

- **Emptying a campaign's description in Campaign Settings clears it.**

- **Open Campaign after an import opens the campaign.**

- **Remove from Campaign in the Campaign Roster removes the character, for the GM too.**

- **A character taken out of a campaign leaves the campaign page at once.**

- **A chat cooldown the GM turns on during play reaches the players at the table,** as do the other saved **Campaign Settings**.

- **Saving Campaign Settings, removing a player and handing over the GM seat leave the table as it is.**

- **Sending an invitation leaves the page as it is.**

- **The Campaign Roster keeps its list while it updates.**

- **A campaign that is still loading when you open another one can no longer replace it.**

- **A character's name reads on a pale header colour,** in every system's sheet and editor.

- **The buttons on a character sheet's header read clearly on every header colour.**

- **A GM opening a player's sheet sees the player's name.**

- **A sheet opened from the Characters page no longer offers rolls it cannot make.**

- **Save and Cancel can be tapped in a character editor on a phone.**

- **Character sheets follow your theme,** with the theme's paper, text, borders and colours in every system.

- **The header colour you pick is drawn everywhere a sheet uses it.**

- **The built-in character templates follow the rules.** Characters already made from a template keep their numbers; the Horror d100 editor works a character's out again when it is next saved.

- **The Fantasy d20 and Horror d100 editors say which name is missing** before a save is refused.

- **A feature listed twice is kept twice.**

- **Save as Template works for a character with a picture.** The template is published without the picture, unless it is already a global asset.

- **Two people editing one character template no longer undo each other.**

- **A copied character keeps "(Copy)" in its name when it is saved.**

- **A Flexible sheet's add buttons stop where the server does:** 100 sections, 200 stats in a section, 1,000 list entries, and 50 columns and 1,000 rows in a table.

- **Game systems are named in words everywhere,** where some places showed a code such as `DND_5E`.

- **You can delete your character while its campaign is being played,** after a warning naming the campaign.

- **Create & Publish as Template publishes the character you made, and says so when it cannot.**

- **Choosing a Flexible campaign in Create New Character makes the character Flexible.**

- **Create New Character says what happens after Create.**

- **Create New Character takes a name as long as the sheet does,** 200 characters.

- **A refused template sheet save names the boxes to fix.**

- **Edit Template no longer offers a token picture it cannot use.**

- **A screen reader names every box in the three character editors, and the boxes stop at the length a sheet stores.**

- **A Horror d100 character whose CON and SIZ add up to less than 10 can be saved.**

- **A Horror d100 character's own language follows EDU.**

- **The Horror d100 sheet shows the derived attributes a character's characteristics give.**

- **A Horror d100 character's token picture is checked and named after the character.**

- **A Horror d100 weapon rolls its damage bonus and its skill's current value.** Damage such as "1d3+DB" rolls the damage bonus.

- **The Horror d100 read-only sheet reads clearly.**

- **Every Horror d100 skill rolls from the sheet, named once.**

- **A Horror d100 box can be cleared and retyped.**

- **A Horror d100 character stored without skills can be saved.**

- **A Horror d100 character with POW 100 can be saved, and current Sanity stays within the maximum.**

- **The lore skill typed on a Horror d100 sheet lowers maximum Sanity.**

- **A Horror d100 major wound threshold rounds up.**

- **A Fantasy d20 ancestry or class with 0 hit points counts as 0.**

- **An item's value keeps fractions of a gold piece on the 5E and Fantasy d20 sheets.**

- **The Fantasy d20 sheet and editor agree on more of a character.**

- **Fantasy d20 spell slots never show more used than there are.**

- **A Fantasy d20 lore named with "Lore" rolls under its own name.**

- **The Fantasy d20 sheet shows and rolls the saves, Perception and skills its own numbers give.**

- **A Fantasy d20 check penalty lowers the skill however it is typed.**

- **The Fantasy d20 focus pool holds what your character has.**

- **A Fantasy d20 feat with no level is listed first on the sheet.**

- **A Fantasy d20 feat from a built-in template opens with its text in the editor.**

- **A Fantasy d20 character stored with spellcasting but no spell attack or spell DC can be saved.**

- **A Fantasy d20 spell DC uses its own item bonus, and one spellcasting rank sets both spell attack and spell DC.** A character whose DC changes because of this gets a note above the sheet when it opens.

- **Fantasy d20 Bulk follows the rules on the sheet and in the editor.**

- **A Fantasy d20 character whose AC, Class DC or Spell DC works out under 10 can be saved.**

- **Every Fantasy d20 Add Feat button has its colour.**

- **The 5E editor says when it has brought a stored number within range.**

- **The 5E editor says what to fix before a save is refused.**

- **A row added by mistake no longer stops a 5E sheet from saving.**

- **A 5E character's Proficiency Bonus follows their level.** See [Levelling up (5E)](docs/PLAYER_GUIDE.md#levelling-up-5e).

- **A 5E sheet stops adding skills and damage rolls where it can still be saved.**

- **Unticking Requires Attunement on a 5E item ends its attunement.**

- **A 5E sheet's Total Weight counts items with no weight or quantity.**

- **Naming a 5E spellcasting ability raises the spell save DC and spell attack.** A sheet saved before with the ability empty shows a negative **Other bonus** on its Spells tab; set it back to 0.

- **A 5E character stored without its saving throws can be saved from the editor.**

- **Coloured messages, labels, text and buttons read clearly in every theme.**

- **Text boxes, checkboxes and dropdown lists are dark in a dark theme.**

- **The panels show a token's disposition and HP in the map's own colours.**

- **The Spirit Realm badge over the map can be read over any map.**

- **Personal notes follow your theme.**

- **A screen reader no longer reads out older chat messages as they load.**

- **Three more controls read correctly to a screen reader.**

- **An asset card's View, Download and Delete buttons can be reached with Tab and are always shown on a touch screen.**

- **The GM can reorder initiative and edit a value from the keyboard.**

- **Screen readers hear new dice rolls and the connection status, and the dice panel's boxes and windows have names.**

- **The map's Fog of War, Walls and Lights panels open and fold from the keyboard.**

- **The GM's side panels work from the keyboard and are announced as dialogs.**

- **With reduce motion turned on, windows and notifications fade out where they are.**

- **With one window open over another, Escape and Tab act on the top one only.**

- **The Desktop Required notice is no longer hidden behind an open window.**

- **A screen reader reads a Creature Library row and its favourite star as two controls.**

- **The Atmosphere panel's volume slider tells the table however it is moved.**

- **A document saved twice at the same moment records the size of the text it keeps.**

- **Every sound file and document you may use is offered.**

- **The picture pickers can find every picture you may use,** by part of a name or a whole tag, with **Load more**.

- **The Asset Library's search and sort cover the whole library.**

- **An MP1 or MP2 sound file is refused when it is uploaded or imported.** Convert it to MP3, Ogg or WAV.

- **A PDF uploaded under another name opens as a PDF.**

- **A document you stop editing after a refused save shows its text again.**

- **The Upload Asset window's progress bar shows how much of the file has been sent.**

- **A picture that fails to load no longer breaks the asset pickers.**

- **The Asset Library's detail panel slides away when you close it.**

- **In Firefox, the Asset Library's cards fade in once as it opens.**

- **An asset you move in the Asset Library takes its new place at once.**

- **The Asset Library offers Campaign as a place to move an asset only when one of your campaigns can take it.**

- **The Asset Library offers Delete and Move to whoever may use them.**

- **A move the Asset Library refuses says why.**

- **A file whose name has accented or other non-ASCII letters keeps its name.** Files uploaded before keep their stored names; upload one again to show its name correctly.

- **The Upload Asset window takes Ogg and WAV sound files in Firefox, and Markdown documents in every browser.**

- **Searching a library for `%` or `_` finds only names that hold one.**

- **A mistyped `ASSET_UPLOAD_RATE_LIMIT` no longer turns the upload limit off.** A value that is not a number is ignored, with a warning in the log, and the default of 30 uploads a minute per user applies.

- **A campaign archive is uploaded once when you import it.**

- **Changing a creature's ability scores or Challenge Rating moves its saves and skills, and saves them.**

- **A Fantasy d20 stat block shows the creature's level, its attribute modifiers and Fort, Ref and Will.**

- **Stat blocks in Flexible campaigns and those of a fourth game system print negative saves and skills properly.**

- **The Creature Library and Token Templates say why a save was refused, and their boxes stop at the server's limits.**

- **Copying a token template to another campaign says it worked, naming the campaign, or says why it was refused.**

- **Deleting a favourite creature takes it out of the Creature Library's Favorites too.**

- **Edit Token shows changes made elsewhere while it is open, and no longer undoes them.**

- **A token whose controller is no longer a player says so.**

- **The Token Manager no longer offers to send an object to the spirit realm.**

- **The Token Manager says why the server refused.**

- **A Player token from the Token Manager can stand for a character,** chosen from a **Character** list.

- **A token's conditions follow the campaign's game system, and you can type your own.** See [Editing Tokens During Play](docs/GM_GUIDE.md#editing-tokens-during-play).

- **A token added, changed or removed reaches everyone at once, from wherever it was changed.**

- **A token goes back where it stands when whoever was carrying it loses their connection.**

- **Damage from the minus buttons takes temporary hit points first, on the roster and in Edit Token.**

- **A player who right-clicks a creature or an object on the map no longer gets an empty menu.**

- **More actions say why when they fail.**

- **Players no longer see walls and doors through the fog of war.**

- **Moving a token on a lit map with many walls no longer holds up the server.** On a map of 1,000 walls, a move seen by 12 players took about 345 ms of the server's time and now takes about 21.

- **The GM tool panels stay on the map,** and double-clicking the bar above them puts them back in their corner.

- **A light's colour can be typed into the Lights panel.**

- **The Spirit Layer panel shows the veil and the style as the server has them.**

- **Saving the vibe periods updates everyone's table at once.**

- **Saving the vibe periods keeps the weather, and the ambient track, as they are.**

- **Moving the pointer over the map does less work.**

- **Token pictures load together when a map opens, and one that cannot be loaded is not asked for again every time a token moves.**

- **A burst of edits to one map no longer holds up the rest of the server.**

- **Fog of war fades away over the squares you reveal.**

- **The AoE Shape tool's cone has the right shape for your game:** as wide as it is long in 5E, a quarter circle in Fantasy d20.

- **Walls, doors and lights stay on the map's picture when you change its Width, Height or Grid Size.**

- **Players see an edit to the map on screen straight away.**

- **The map's Zoom In and Zoom Out buttons zoom about the middle of the view.**

- **A player opening or closing a door while you drag walls keeps their change.**

- **Clicking a token beside a door picks the token up, or puts the one you are holding down there.**

- **Switching maps lets go of whatever you were holding on the last one,** and **Esc** puts a held token back.

- **Letting go of the mouse button off the map finishes what you were doing.**

- **The ruler counts alternating diagonals at the map's own scale.**

- **Preview Player View can always be ended.**

- **The light tool's Select does nothing during a preview.**

- **The GM's spirit token button on the map toolbar says what a click does.**

- **The right mouse button pans the map under every wall, fog and light tool, and opens no menu there.**

- **Clicking near a polygon's first corner closes the shape.**

- **Esc puts the light tool away, as it does the wall tools.**

- **Reset explored areas clears every player's memory of the map.**

- **Export as .uvtt file says why a map cannot be exported, and saves only a real file.**

- **Export as .uvtt file works for a map picture of more than 16,383 by 16,383 pixels.**

- **Ending a session with Save game state unticked keeps the snapshot taken when you paused.**

- **Starting, pausing and ending a session from two tabs at once can no longer leave two sessions open, or an ended session marked Paused.** A campaign an earlier version left marked **Paused** or **Active** with no session open offers **Start Session**.

- **The session timer counts from the session's start after Resume Session.**

- **The paused-session notices say which rolls stay private:** only rolls from the **Dice** tab.

- **Advantage, disadvantage and a plain d20 show their critical in the Dice panel.**

- **Initiative rolls stay in the Dice panel after a reload.**

- **A player rolls initiative once per fight.** Taking their token out of the order and putting it back lets them roll again.

- **A token deleted while its initiative was being rolled no longer appears in the order.**

- **A dice expression is read the same way everywhere, and one that cannot work is refused when it is rolled or saved.** A saved roll stored before that breaks the rules is refused when used, with the reason; edit it to fix it.

- **A roll from a character sheet, the roster or the map's Roll... menu says why when it does not go through,** and spending a hit die keeps the die when its roll is refused.

- **What the table refuses is shown as a message, and the Dice panel shows only what happened to its own rolls.**

- **A saved roll shows its name in the dice log.**

- **Coming back after a dropped connection brings back what the GM changed meanwhile.**

- **Coming back after a long disconnect fills in the chat messages you missed,** up to 500.

- **Chat times move on.**

- **Enter no longer sends a chat message or a roll while you are picking characters in an input method.**

- **The Dice and Chat boxes keep the keyboard after you roll or send.**

- **A failed Load More in chat no longer leaves its message up for good, or makes the list jump later.**

- **A chat message that does not get through says so,** marked **Not sent** with **Retry** and **Discard**. A message stops at 2,000 characters.

- **Firefox no longer logs "Invalid URI. Load of media resource failed" on every campaign page.**

- **Hit point changes during a fight do less work.**

- **The Session tab at the top of the right-hand panel is no longer cut off.**

- **The campaign page no longer scrolls sideways.**

- **The campaign page opens when the browser refuses to store site data.**

- **The dark backdrop behind a character sheet opened from the campaign roster covers the whole window.**

- **A failed save or request no longer copies what it sent into the browser's console.**

- **Pop-up messages leave one at a time, each after its own few seconds.**

### Security

- **Ten security advisories against five of the backend's libraries are cleared,** in body-parser, multer, zod, nodemailer and fast-uri. The updates change nothing in how the app behaves.

- **A map, token or avatar picture is held to limits that keep an animation from swamping players' browsers.** At most 16,384 pixels a side, and an animation at most 1,000 frames and 200 million pixels across them for a map, 50 million for a token or an avatar. Pictures already uploaded are not affected.

- **A crafted map in a campaign archive no longer costs the import far more memory than its size.**

- **On an install whose database address names a schema, a password change or a removed account ends the other sign-ins.** The sign-in store also keeps to the address's `connection_limit`.

- **The live table connects only to the instance itself.** A reverse proxy of your own should pass the browser's host name on (`proxy_set_header Host $host;` in Nginx); where it does not, the live table still works over a slower connection.

- **A server admin who runs a campaign can share only their own documents and global ones with it.**

- **An invited administrator has the full 7 days to set up two-factor authentication,** counted from when they set their password.

- **Forgot password answers as quickly for an address with an account as for one without.**

- **A flood of sign-ins can no longer stall the server.** At most 2 passwords are checked at a time, with 50 more waiting; past that the forms say "The server is busy, try again in a moment."

- **A player removed or demoted while their page is switching campaigns loses the access at once.**

- **A game tab left open is disconnected when its sign-in ends.**

- **A character saved as a template leaves the player's name and the GM's Notes behind.**

- **A picture whose campaign was deleted no longer has its details shown to everyone.**

- **A text document opened from the browser's cache keeps its sandbox.**

- **Asking for something you may not see is answered as if it were not there.**

- **With fog of war on, a player can open or close only a door beside a square revealed to them.**

- **The security advisories against the tools that build and test CozyVTT are cleared.** None of them was ever in an instance.

## [1.5.3] - 2026-10-17

### Upgrading from 1.5.2

The upgrade is the usual one. Back up first, as always (see [Database Backups](docs/DEPLOYMENT.md#database-backups)), then rebuild and restart:

```bash
git pull origin main
docker compose up -d --build
```

Coming from 1.5.1 or earlier, read the **Upgrading** notes of every release in between too, oldest first. The commands are the same, and each release's notes say what it needs from you.

This release moves CozyVTT to new versions of what it is built on and adds no features. There is no new setting, required or optional, no setting is removed, and there is no manual step. Two database updates run by themselves on the first start. One records the table that keeps sign-ins, which the backend made for itself when it first started, so it finds the table there and changes nothing, and nobody is signed out. The other clears the author of any custom creature whose author's account was already deleted, since it named an account that no longer exists; the creatures themselves are kept. Nothing else you have stored is rewritten.

All four containers are recreated, because `docker-compose.yml` changes each of them: every container drops the Linux capabilities its start-up does not use, the backend's and the bundled nginx's files become read-only, as the frontend's already were, and the frontend image is no longer built with `VITE_API_URL` and `VITE_SOCKET_URL` (see **Changed** and **Security** below). Compose makes two new volumes on the first start, `nginx_temp` for uploads and downloads on their way through nginx and `backend_tmp` for the backend's `/tmp`; neither needs a backup. Your campaigns, uploads and backups are not touched; Docker's own log of each container starts afresh. The images stay on Node.js 26, nginx 1.30 and PostgreSQL 15, `nginx/nginx.conf` does not change, and `.env.example` gains no setting and loses none.

If you have edited `docker-compose.yml`, `git pull` stops at it because this release changes it. Set your edits aside and bring them back with `git stash`, `git pull origin main` and `git stash pop`, as described in [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml). If you deleted the `nginx` service to use your own proxy, `git stash pop` reports a conflict there, because this release changes that service. Keep it deleted: remove the lines from `<<<<<<< Updated upstream` down to `=======`, both included, and the `>>>>>>> Stashed changes` line below them, then run `git reset` and `git stash drop` as the guide says.

If you use your own proxy in place of the bundled nginx, it needs nothing new. It must send `/api/` and `/socket.io/` to the backend on the page's own address, as [Using an External Reverse Proxy](docs/DEPLOYMENT.md#using-an-external-reverse-proxy) shows, which is now the only way the page reaches the backend: a `VITE_API_URL` or `VITE_SOCKET_URL` left in `.env` is no longer built into the app.

An install without Docker stays on Node.js 26 and upgrades with the usual commands in [Without Docker](docs/DEPLOYMENT.md#without-docker). `npm run build` in the `backend` folder now also prepares the database client, which `npm install` no longer does, so run both, in the order the guide gives.

#### What you will notice

- **The app needs Chrome or Edge 111, Firefox 114 or Safari 16.4, or a newer version.** An older browser, such as Safari on an iPad that cannot update past iPadOS 15, no longer loads the app.

- **Many of the app's icons are drawn a little differently.** Each still stands for what it did.

- **The database's log shows two harmless `chmod: ... Operation not permitted` lines each time it starts.** Its folders already have the right permissions.

- **A browser that has used your instance over HTTPS keeps to HTTPS for its name for a year,** up from 180 days. Read [HTTPS is remembered by browsers](docs/DEPLOYMENT.md#https-is-remembered-by-browsers) before you ever move the name back to plain HTTP.

- **People in one home who connect over IPv6 share the request and sign-in limits,** as people behind one IPv4 address already did.

#### What to do afterwards, if it applies to you

- **If you run commands in the backend container, add `-u appuser`,** such as `docker compose exec -u appuser backend node dist/scripts/migrate-sheet-fields.js --dry-run`. Run Prisma's own commands as `./node_modules/.bin/prisma` in place of `npx prisma`, such as `docker compose exec -u appuser backend ./node_modules/.bin/prisma migrate status`, because `npx` writes to a folder that is now read-only. A command that writes a file of its own must write it under `/tmp`; copy it out with `docker compose cp backend:/tmp/the-file .`.

- **If your `docker-compose.override.yml` adds a program that needs a Linux capability, such as a network tool,** give it back there with `cap_add`, as [the deployment guide](docs/DEPLOYMENT.md#a-container-stops-with-permission-denied-operation-not-permitted-or-read-only-file-system) shows. Without it, that program fails with `Operation not permitted`.

- **If a file of yours in `nginx/conf.d` writes a log to a file of its own,** send that log to `/dev/stdout` instead, such as `access_log /dev/stdout;`. Otherwise nginx stops with `Read-only file system`.

- **If `.env` still sets `VITE_API_URL` or `VITE_SOCKET_URL`,** you can delete both lines: nothing reads them any more.

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.5.3](docs/api-changes/1.5.3.md).

- **The backend's database library moves to Prisma 7.** It opens at most 10 connections for its own queries, and settings in `DATABASE_URL`, such as `sslmode`, apply to every connection. Deleting an account now clears the author of the creatures it made and keeps the creatures. See [Without Docker](docs/DEPLOYMENT.md#without-docker) for the build order outside Docker.

- **The app now needs Chrome or Edge 111, Firefox 114 or Safari 16.4, all released in 2023, or a newer version.** Until now Chrome 87, Firefox 78 and Safari 14 were enough.

- **The libraries CozyVTT is built on are updated to recent releases,** among them Express 5 and React 19. Nobody is signed out, and campaign exports and backups hold the same files as before.

- **A browser that has used your instance over HTTPS now keeps to HTTPS for its name for a year,** up from 180 days. An instance only ever used over plain HTTP is not affected. See [HTTPS is remembered by browsers](docs/DEPLOYMENT.md#https-is-remembered-by-browsers).

- **Visitors who connect over IPv6 are counted by their network for the request and sign-in limits.** All the addresses in one /56 block share one allowance; the limits for each account are unchanged. See [Visitor addresses and sign-in limits](docs/DEPLOYMENT.md#visitor-addresses-and-sign-in-limits).

- **Many of the app's icons are drawn a little differently.** Screen readers now pass over icons that are only decoration.

- **`VITE_API_URL` and `VITE_SOCKET_URL` in `.env` no longer reach the app.** The page always reaches the backend on its own address, so a proxy of your own must send `/api/` and `/socket.io/` there. See [Using an External Reverse Proxy](docs/DEPLOYMENT.md#using-an-external-reverse-proxy).

- **For people working on CozyVTT: after this update, start the development stack once with `docker compose -f docker-compose.dev.yml up --build -V`.** Without it the development containers keep running the old packages.

### Security

- **Security advisories against the tools that build and test CozyVTT are cleared.** None of their code is part of a running instance.

- **The check of who belongs to a campaign takes the campaign from the request's address alone.** No request could reach the old path.

- **Two security advisories against the library that moves between the app's pages are cleared.** Neither could be reached in CozyVTT.

- **Each container keeps only the powers its start-up needs.** All four drop the Linux capabilities their start-up does not use, which is why backend commands now take `-u appuser`. See [the deployment guide](docs/DEPLOYMENT.md#a-container-stops-with-permission-denied-operation-not-permitted-or-read-only-file-system).

- **The bundled nginx can no longer change its own files.** Its filesystem is read-only, with uploads and downloads on the new `nginx_temp` volume.

- **The backend can no longer change its own program files.** Only `backend/uploads`, `backend/backups`, `backend/logs` and `/tmp` (the new `backend_tmp` volume) are writable, and a database copy left in `/tmp` by a stopped backup is removed at each start.

- **Building CozyVTT stops at a package that wants to run a program while it installs, unless CozyVTT has approved it.**

## [1.5.2] - 2026-10-14

### Upgrading from 1.5.1

The upgrade is the usual one. Back up first, as always (see [Database Backups](docs/DEPLOYMENT.md#database-backups)), then rebuild and restart:

```bash
git pull origin main
docker compose up -d --build
```

Coming from 1.5.0 or earlier, read the **Upgrading** notes of every release in between too, oldest first. The commands are the same, and each release's notes say what it needs from you.

**If a Cloudflare Tunnel or another proxy sits in front of CozyVTT, change `.env` before you pull or straight after.** The bundled nginx now believes only the proxies you list about who each visitor is. Until now it believed any machine on a private network, so anything that could reach nginx from such an address, an ordinary visitor over IPv6 included, could choose the address CozyVTT counts it as. For a tunnel or proxy on the same server, add:

```env
NGINX_TRUSTED_PROXIES=172.16.0.0/12
HTTP_PORT=127.0.0.1:80
HTTPS_PORT=127.0.0.1:443
```

then run `docker compose up -d`. `172.16.0.0/12` is the range on most servers ([check yours](docs/DEPLOYMENT.md#the-range-for-a-proxy-on-the-same-server)). The two port lines keep nginx's ports to this server, so visitors can only arrive through the tunnel; keep your own port numbers if you changed them, and leave the two lines out if your proxy reaches nginx from another machine. Without the first line, every visitor counts as the proxy's one address: a few wrong passwords from anyone lock everybody out of signing in for 15 minutes, the whole table shares one limit of 300 requests a minute, and sign-in cookies are no longer marked HTTPS-only. 1.5.1 ignores the first line and already reads the other two, so you can add all three before you pull. Requests a tunnel sends straight to the backend, without the bundled nginx, are unaffected. Other setups, and a check that it worked, are in [Visitor addresses and sign-in limits](docs/DEPLOYMENT.md#visitor-addresses-and-sign-in-limits).

There is no database change and no new required setting, and nothing you have stored is rewritten. A production instance whose `SESSION_SECRET` is shorter than 32 characters, or an example value from the guides, now refuses to start; **What you will notice** below says what to do. All four containers are recreated, because `docker-compose.yml` changes each of them: every container gets Docker's `no-new-privileges` option, the frontend container's files become read-only, the backend is given longer to stop, and nginx moves to its stable 1.30 releases with a reworked `nginx/nginx.conf`. Your campaigns, uploads and backups are not touched; Docker's own log of each container starts afresh. The backend image now runs on Node.js 26, and the app is built with it. An install without Docker needs Node.js 26 before it is upgraded: follow [Install Node.js 26](docs/DEPLOYMENT.md#1-install-nodejs-26) and check that `node --version` prints a version starting `v26`.

If you have edited `docker-compose.yml`, `git pull` stops at it because this release changes it. Set your edits aside and bring them back with `git stash`, `git pull origin main` and `git stash pop`, as described in [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml).

If you have edited `nginx/nginx.conf`, to turn on HTTPS or to add a proxy's addresses, this is the last time `git pull` stops at it. HTTPS now goes in a file of your own in the new `nginx/conf.d/` folder, which git leaves alone, and a proxy's addresses go in `.env`. Move your edits over once, before you pull:

1. Keep a copy of what you changed: `git diff nginx/nginx.conf > ~/my-nginx-changes.txt`
2. Put the shipped file back: `git checkout nginx/nginx.conf`
3. Pull: `git pull origin main` (with the `git stash` steps above if you also edited `docker-compose.yml`)
4. For HTTPS, create `nginx/conf.d/https.conf` from the example in [SSL/TLS with Let's Encrypt](docs/DEPLOYMENT.md#configure-nginx-to-use-the-certificate), with your domain. Your certificates stay where they are, in `nginx/certs/`. If your copy of the HTTPS block had a `Strict-Transport-Security` line turned on, turn on the one in the example too.
5. For `set_real_ip_from` lines you added, put those addresses in `NGINX_TRUSTED_PROXIES` in `.env`, separated by spaces.
6. `docker compose up -d --build`, then open your site over HTTPS to check it.

Skip step 4 and, after step 6, your instance answers over plain HTTP only.

If you use your own proxy in place of the bundled nginx, it must send `/api/` and `/socket.io/` to the backend on the page's own address, as [Using an External Reverse Proxy](docs/DEPLOYMENT.md#using-an-external-reverse-proxy) shows: `VITE_API_URL` and `VITE_SOCKET_URL`, for a backend on another address, are no longer offered in `.env.example` (see **Removed** below). Your proxy may also compress the backend's answers, as the bundled nginx now does, and if it replaces CozyVTT's security headers with a policy of its own, you can remove `fonts.googleapis.com` and `fonts.gstatic.com` from it.

There are two new settings for `.env`, both optional. `NGINX_TRUSTED_PROXIES` lists the proxies in front of the bundled nginx; leave it out and nginx believes none. `SETUP_TOKEN` matters only on a fresh install; leave it out and the backend prints a token for the setup wizard in its log.

#### What you will notice

- **A weak `SESSION_SECRET` stops a production instance starting.** If `docker compose logs backend` shows `[FATAL] SESSION_SECRET`, put the output of `openssl rand -hex 32` in `.env` and run `docker compose up -d`; a new secret signs everyone out once.

- **A sign-in ends 30 days after it was made, however active it has been.** `REMEMBER_ME_MAX_AGE` in `.env`, if you set it, is now the longest any sign-in lasts.

- **An administrator without two-factor authentication has 7 days to set it up.** After the date on the banner, the account can only set it up, change its password or sign out.

- **On a fresh install only, the setup wizard asks for a setup token.** Find it with `docker compose logs backend | grep "setup token"`.

- **The browser tab shows your instance's name,** and the Timezone box is gone from the setup wizard and **Admin Panel → Settings**.

- **Only an administrator can import the 5E SRD creatures, and Invite Player finds people by name.** Type at least 2 letters of a display name.

- **New limits, set far above what a table uses,** on characters, templates, invitation emails, sheet lists and uploads. What is already saved stays.

- **The Profile page has a Remove Avatar button,** and uploading a new avatar deletes the old picture.

#### What to do afterwards, if it applies to you

- **If you got a Let's Encrypt certificate with the deployment guide's earlier steps, check that it can renew.** Run `sudo certbot renew --dry-run`. If it says `Could not bind TCP port 80`, follow [If you obtained your certificate with the earlier steps](docs/DEPLOYMENT.md#if-you-obtained-your-certificate-with-the-earlier-steps).

- **If you installed without Docker, update your Nginx site file from the example in [Manual Deployment](docs/DEPLOYMENT.md#5-serve-with-nginx).** Copy its `gzip` lines and `server_tokens off;`, the headers in its `location /` block, the `if (-d $request_filename)` block and the `try_files $uri /index.html;` line that replaces the old one, the two `X-Forwarded` lines in its `/socket.io/` block, and the `X-Real-IP`, `X-Forwarded-For` and `X-Forwarded-Proto` lines in its `/health` block, then run `sudo nginx -t` and `sudo systemctl reload nginx`. Without them the app page has no Content-Security-Policy, the app's scripts and styles and the backend's answers are not compressed, and reloading or bookmarking the Asset Library page (`/assets`) shows "403 Forbidden".

- **To remove the files of accounts deleted before this release,** open the **Assets** tab of the Admin Panel and choose **Uploader**: **No Uploader (account deleted)**.

### Added

- **Administrators can find and delete files that nothing uses.** The Admin Panel's **Assets** tab has a **Leftover Files** check, and filters for files whose uploader was deleted and for documents. See [Files with no owner, and leftover files](docs/USER_GUIDE.md#files-with-no-owner-and-leftover-files-admins).

- **The app shows how many two-factor backup codes you have left,** on the Profile page and after signing in with one.

- **Signing in takes you to the page you were trying to open,** when it is a page of your own instance.

- **The Admin Panel warns when the disk holding the uploads is nearly full,** above 80%, under **Storage** in **System Overview**. See [File Storage](docs/DEPLOYMENT.md#file-storage).

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.5.2](docs/api-changes/1.5.2.md).

- **Deleting an account now deletes its avatar and the personal files nothing uses.** Campaign files and shared documents stay, with no owner, and so does a personal file a campaign uses, which the campaign cannot show until an administrator moves it there. Accounts deleted earlier keep their files; find them with **No Uploader (account deleted)** on the Admin Panel's **Assets** tab.

- **A player removed from a campaign can still read their notes and saved rolls from it,** on their dashboard under **Notes From Campaigns You Have Left**. See [Removing a Player](docs/GM_GUIDE.md#removing-a-player).

- **The bundled nginx, and the web server inside the frontend image, now use nginx's stable 1.30 releases.**

- **The fonts now come from your own instance, so visitors' browsers no longer contact Google.** A proxy of your own that replaces CozyVTT's security headers can drop `fonts.googleapis.com` and `fonts.gstatic.com` from its policy.

- **The app's scripts and styles, and everything the backend sends as data, are now compressed on their way to the browser.** An install without Docker needs the new `gzip` lines in its Nginx site file.

- **HTTPS, and any other nginx settings of your own, now go in a file in the new `nginx/conf.d/` folder, which git leaves alone.** See [SSL/TLS with Let's Encrypt](docs/DEPLOYMENT.md#ssltls-with-lets-encrypt).

- **CozyVTT now runs on Node.js 26,** supported until April 2029. An install without Docker needs it before upgrading.

### Removed

- **The Timezone setting is gone from the setup wizard and from Admin Panel → Settings.** Nothing used it; times are shown in each viewer's own time zone.

- **`.env.example` no longer offers `VITE_API_URL` and `VITE_SOCKET_URL`.** A backend on another address left pictures, sounds and PDFs blank. If you set them, empty them, have your proxy send `/api/` and `/socket.io/` to the backend on the page's own address, and run `docker compose up -d --build`. See [Using an External Reverse Proxy](docs/DEPLOYMENT.md#using-an-external-reverse-proxy).

### Fixed

- **Dice rolls made in the same instant keep one order in the dice history.**

- **A Flexible character sheet or template laid out wrongly is no longer saved.**

- **A published character template keeps only the fields its sheet has.**

- **A character sheet that cannot be shown no longer takes the whole page with it.**

- **A Flexible sheet already stored in a shape its page could not read opens again, and can be put right.**

- **The 5E Spells tab opens for every caster, and spell slots are held to 20 of each level.**

- **The 5E "other bonus" boxes for initiative, passive Perception, spell save DC and spell attack take -30 to +30.**

- **The name written on a character sheet is held to 200 characters, like the name a character is created with.**

- **Every box on a character sheet now has a length limit:** 100,000 characters for notes and other long text, 1,000 for most boxes. A sheet stored with more keeps loading, but the longer box must be shortened before the sheet can be saved again.

- **The Import Campaign window works with a screen reader and the keyboard.**

- **A screen reader names the 5E editor's Alignment and Background boxes.**

- **Saving a text or Markdown document can no longer leave it empty or cut off.**

- **An upload that cannot be saved no longer leaves files behind on the server.**

- **A session or rate-limit setting that is not a whole number no longer breaks sign-in or turns the limit off.** A bad `SESSION_MAX_AGE`, `REMEMBER_ME_MAX_AGE` or `RATE_LIMIT_MAX_REQUESTS` falls back to the default, and the log says so.

- **The sign-in, sign-up, two-factor code and password reset pages say why they refused.**

- **Correct two-factor codes entered at the same moment from one address are all accepted.**

- **Two setup wizards submitted at the same moment no longer both change the instance's settings, and a setup that fails part-way no longer locks the instance.**

- **The instance always keeps an administrator, whatever happens at the same moment.**

- **Deleting the account of someone who runs a campaign they did not create is refused until they hand the GM seat on.**

- **A campaign keeps exactly one GM when its seat changes hands at the same moment as something else.**

- **The Custom theme shows the colours that were picked.**

- **Dragging a custom colour on the Profile page saves it once.**

- **The instance name is now the browser tab's title and is used in emails.**

- **Create User and Invite User in the Admin Panel check the display name the way sign-up does, and refuse an email address holding `<` or `>`.**

- **Only one restore runs at a time, and nothing changes the database while a restore replaces it.** During a restore, every request is answered "The instance is being restored from a backup. Try again in a minute; everyone signs in again once it has finished."

- **A backup the restore refuses now says why.**

- **An uploaded backup left behind by a restore that was cut short is cleaned up.**

- **The backup and restore scripts accept a database password written percent-encoded.**

- **The restore script reads a backup with very long lines quickly.**

- **A sound that a time of day plays counts as in use.**

- **The Admin Panel's status card shows how the server really is:** **Healthy**, **Degraded** or **Unknown**.

- **Admin Panel settings that could not be loaded can no longer be saved over the real ones.**

- **After a restore, Go to Login opens the sign-in page.**

- **The Admin Panel's Create User and Invite User window works with a screen reader and the keyboard.**

- **The Admin Panel's Assets tab keeps showing what its filters say.**

- **A sign-in never waits more than 15 seconds behind other attempts still being checked.**

- **A wrong password or code on the Profile page is now said on the form.**

- **A server restart no longer sends everyone to the sign-in page.** The page says "Can't reach the server" and opens once the server answers.

- **The Forgot your password? page no longer says a link was sent when none was.** An instance without email says "Password reset by email is not available".

- **A backup code mistyped at sign-in can be corrected with Backspace.**

- **Going back to the sign-up or two-factor code page after signing in no longer shows a blank page.**

- **Back to login on the two-factor code page goes back to the sign-in page.**

- **The Copy buttons for the two-factor key and the backup codes work over plain HTTP, and say when they could not copy.**

- **Reloading the two-factor setup page keeps you on it, and the browser asks before you leave unsaved backup codes.**

- **The password strength meter no longer calls a password Strong that the page then refuses.**

- **A campaign page says why its table has ended, and leaves it.**

- **A campaign page reconnects by itself however long the server is away, and shows Connected once it has.**

- **On a lit map, a token two squares or taller sees from its middle.**

- **On a lit map, a player can open or close only a door one of their tokens can see.**

- **The quick editor no longer shows a token change that was not saved.**

- **The token menu offers View Character Sheet only for a character in the campaign, and says why when a sheet cannot be opened.**

- **A Universal VTT import that fails while saving leaves nothing behind.**

- **Universal VTT imports use less of the server's memory, and wait their turn when several arrive at once.** An import waits at most 20 seconds for its turn and runs for at most 30. See [Importing a Universal VTT file](docs/GM_GUIDE.md#importing-a-universal-vtt-file).

- **Stopping or upgrading CozyVTT while the Admin Dashboard is making a backup now lets the backup finish,** for up to 10 minutes.

- **An error the backend cannot recover from is now written to its log files,** in `backend/logs/error.log`.

- **The API guide shows what the server really sends.**

- **The WebSocket guide for scripts and integrations is corrected.**

- **The restore script says plainly which address to check afterwards.**

- **The example settings file and the deployment guide now say what the database password and email need.** The database password must use letters and digits only, and email counts as set up only when `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS` are all set.

- **The Let's Encrypt steps in the deployment guide now keep the certificate renewing.**

- **The deployment guide now says that browsers remember HTTPS for your instance's name.**

- **The deployment guide's steps for an install without Docker work as written.**

- **The User, Player and GM Guides were checked against the app and corrected.**

- **The User Guide says how a token is moved.**

- **The Player Guide no longer says a token is dragged, and no longer lists a fourth game system.**

- **The GM Guide says how a token is moved and which tokens send a player to the spirit realm.**

- **The guides for people working on CozyVTT match the code again.**

- **The bug report form and the security policy now say what to send and what to leave out.**

- **The README says how a token is moved.**

- **A connection still being made when you leave a campaign no longer breaks the next campaign you open.**

- **Reloading or bookmarking the Asset Library page now opens it.** On an instance with a port in its address, a browser may remember the old redirect until its cache is cleared.

- **Uploading a large file on a slow connection no longer fails with "Failed to upload asset".**

- **The Import Campaign window can no longer be closed while an import is running.**

- **A refused character sheet save names the boxes to fix, in the editor at the table as well.**

- **The lists on a 5E, Fantasy d20 or Horror d100 sheet hold up to 500 entries.** A sheet already stored with more keeps loading, and its next save names the list to shorten.

- **Fantasy d20 item bonuses are held to -30 to +30, and spell slots to 20 a rank.**

- **An Ogg sound file recorded in Opus can now be uploaded, and Ogg files carrying FLAC or Speex now play.** A FLAC or Speex file uploaded before that does not play has to be uploaded again.

- **The Creature Library credits the 5E SRD whenever it lists SRD creatures.**

### Security

- **A sign-in ends 30 days after it was made, and an account keeps at most 20 sign-ins.**

- **A failure to end someone's sign-ins is no longer reported as success, and deleting an account ends its sign-ins in the same step.**

- **Administrator accounts must use two-factor authentication.** An administrator without it has 7 days, then can only set it up, change their password or sign out.

- **The setup wizard can no longer be claimed by a stranger.** It asks for a setup token, printed in the backend log while setup is not complete, or chosen with the optional `SETUP_TOKEN` in `.env`.

- **Password reset and invitation links are stored hashed.**

- **One password reset email per account every five minutes.**

- **An administrator can no longer reset their own two-factor authentication or password from the Admin Panel.**

- **Signing in with an email that has no account takes as long as a wrong password.**

- **Ten wrong passwords in an hour lock an account from every address, and the admins are told** in **Admin → Activity**. A new password opens the account at once.

- **The password you confirm when changing your password, your email address or deleting your account now has an attempt limit,** 10 wrong passwords per 15 minutes.

- **A sign-in waiting at the two-factor code step ends with the password that started it, and expires after five minutes.**

- **Sign-in and registration no longer answer with the server's own error text.**

- **A production instance refuses to start on a session secret that could be guessed:** an example value from the guides, or one shorter than 32 characters.

- **Everything an administrator does to someone's account is now written to Admin → Activity, with who did it.** See [The activity log](docs/USER_GUIDE.md#the-activity-log-admins).

- **The instance's default theme colours are checked before they are saved.**

- **An invitation can be sent again only to an account that has never signed in.**

- **Signing out now clears the lists the app had loaded for you.**

- **A failed two-factor code or setup wizard no longer leaves the code or the new password in the browser's console.**

- **On a lit map, a token carried out of a player's sight leaves their map at that point.**

- **Only someone who could delete a document can rewrite it, and only someone who could delete a global asset can take it out of the library.**

- **A GM's change to a player's token picture changes only the tokens in campaigns that GM runs.**

- **Horror d100 GM's Notes are now the GM's alone.**

- **Players' browsers are no longer told which doors are locked or where the lights that are off are.** See [What players' browsers receive](docs/GM_GUIDE.md#what-players-browsers-receive).

- **Pictures in a document or note load only from the asset library, and links open in a new tab.** See [Safety](docs/USER_GUIDE.md#safety).

- **A map picture uploaded from Create Map goes to your personal library unless you choose the campaign's.** Pictures already in the campaign's library stay there; to hide one, move it to **Personal** in the Asset Library. See [Adding Maps to Your Campaign](docs/GM_GUIDE.md#adding-maps-to-your-campaign).

- **A GM can have the instance send 20 invitation emails an hour, and the email's subject no longer quotes the campaign.**

- **The Invite Player dialog searches by name, and no longer lists everyone on the instance.** See [Inviting Players](docs/GM_GUIDE.md#inviting-players).

- **Display names no longer keep invisible characters.**

- **One account can publish up to 500 character templates, and the template list loads without every template's sheet.**

- **One account can have up to 1,000 characters, and the Characters page no longer loads every sheet at once.**

- **An upload's name, description and tags have limits:** 200 characters, 1,000, and 50 tags of 50 characters.

- **A new avatar deletes the old picture, and an avatar can be removed.**

- **Only an administrator can import the SRD creatures, and the import gives up on Open5e after 15 seconds.**

- **Refused dice rolls now count towards the dice roll limit.**

- **The development stack, `docker-compose.dev.yml`, now opens its ports to the computer it runs on and no one else.** See [Local Setup (With Docker)](docs/DEVELOPMENT.md#local-setup-with-docker).

- **The bundled nginx believes a visitor's address, and whether they used HTTPS, only from proxies you list** in the new optional `NGINX_TRUSTED_PROXIES`. See [Visitor addresses and sign-in limits](docs/DEPLOYMENT.md#visitor-addresses-and-sign-in-limits).

- **Every container now runs with Docker's `no-new-privileges` option, the container that serves the app's files is read-only, and neither bundled nginx names its version.**

- **The Nginx example for an install without Docker now gives the app page its Content-Security-Policy and Permissions-Policy.** The dashboard's backups need `pg_dump` on the machine the backend runs on.

- **Environment files in the `backend` folder are now kept out of its Docker image.**

- **The libraries the backend and the app are built on are updated to recent releases within the versions they already used, which fixes a security advisory in the image library.**

- **Two-factor codes are checked by a maintained library, and a code is accepted only as exactly six digits.** Authenticator apps already set up keep working.

- **A map's picture and spirit layer picture can only be map pictures from the asset library.**

- **The server reads a stored picture only once it has checked that the file is a PNG, JPEG, WebP or GIF image.** A map whose picture is another kind of file cannot be exported as `.uvtt`; choose a map picture for it in **Edit Map**.

- **Asking for a password reset now gives the same answer for every address even when the server has trouble saving the link.**

## [1.5.1] - 2026-10-10

### Upgrading from 1.5.0

The upgrade is the usual one. Back up first, as always (see [Database Backups](docs/DEPLOYMENT.md#database-backups)), then rebuild and restart:

```bash
git pull origin main
docker compose up -d --build
```

There is no database change, no new required setting and no manual step. Nothing you have stored is rewritten. All four containers are recreated, because `docker-compose.yml` now gives Docker's own log of each container a size limit. Your campaigns, uploads and backups are kept in a volume and in folders that the recreation does not touch, but Docker's old container logs are removed with the old containers.

If you have edited `nginx/nginx.conf`, for example to turn on HTTPS, or `docker-compose.yml`, `git pull` stops at it because this release changes both files. Set your edits aside and bring them back with `git stash`, `git pull origin main` and `git stash pop`, as described in [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml). If `git stash pop` reports a conflict in `nginx/nginx.conf`, keep your own lines, then compare your HTTPS block with the new commented-out one and add what it has that yours lacks:

- the two `set` lines after `server_name`, naming `$cozyvtt_backend` and `$cozyvtt_frontend`,
- `$cozyvtt_backend` in place of `http://backend:4000`, and `$cozyvtt_frontend` in place of `http://frontend:80`, in every `proxy_pass` line,
- the whole `location /api/campaigns/import` block.

The new `resolver` line near the top of the file covers both blocks.

If you use your own proxy instead of the bundled nginx, give `/api/campaigns/import` a body limit of at least 505 MB and 300 seconds to answer, as [Minimum proxy requirements](docs/DEPLOYMENT.md#minimum-proxy-requirements) describes, or larger campaign archives cannot be imported. There is one new setting, `CAMPAIGN_ARCHIVE_RATE_LIMIT`, and it is optional: leave it out and the default of 20 applies.

#### What you will notice

- **New limits, set far above what a table or a GM preparing a campaign does.** A map is 1 to 500 squares a side with up to 1,000 tokens, a stat block up to 64 KB, and each account may preview, import and export 20 campaign archives an hour; existing maps over these keep loading. Fog of war and explored areas are refused on a map of more than 250,000 squares.
- **Deleting something now asks first,** and shows where a picture or sound is still used.
- **A PDF is no longer accepted as a map picture.** PDF map pictures you already have are kept.
- **CozyVTT now accepts a Universal VTT file of up to 75 MB** with the default map limit. The bundled nginx still stops one over 55 MB unless you raise `NGINX_MAX_BODY_SIZE`; see [Upload Size Limits](docs/DEPLOYMENT.md#upload-size-limits).
- **5E skills and saving throws have a box for other bonuses.** Opening an existing sheet in the editor puts any difference there, so no total changes.
- **Edits lost before this release are not brought back by it.** A backup from before the loss is the only way back.

#### What to do afterwards, if it applies to you

- **If you set up a `logrotate` rule for `backend/logs`, remove it.** The backend now rotates its own log files, and the two would fight over them.
- **Log lines written before the upgrade still contain full email addresses.** New lines keep only the first letter and the domain. To remove the old lines, follow [Persistent Log Files](docs/DEPLOYMENT.md#persistent-log-files).

### Changed

- **Changes for scripts and integrations.** See [API changes in 1.5.1](docs/api-changes/1.5.1.md).

- **PDF files are no longer accepted as a map picture.** A map takes PNG, JPEG or WebP; PDFs still go in the Documents library, and a map already stored as a PDF is kept.

- **Deleting an asset that is still in use now shows where it is used before anything is removed.** The file goes only with **Delete anyway**, in the Asset Library, the Documents pages and the Admin Panel's Assets tab.

- **The Admin Panel asks before deleting a backup or changing someone's role.**

- **Deleting a custom creature, a token template or a token from the map now asks first.**

- **Dice rolls allow far more before the limit:** 200 a minute and 50 in any one second, where 30 a minute was reachable.

### Fixed

- **A Universal VTT import that is refused now says why.**

- **A Universal VTT import can no longer exhaust the server's memory.** One person runs one import at a time.

- **Exporting a map to a Universal VTT file is quick on large maps, and keeps more of the map.**

- **The proxy size advice now covers Universal VTT imports.** See [Upload Size Limits](docs/DEPLOYMENT.md#upload-size-limits).

- **Closing a document you are writing or editing no longer throws the text away without asking.**

- **The backend's log files say what went wrong.**

- **Log files no longer grow until the disk is full.** The backend keeps five 10 MB files of each of its two logs, and Docker five of 10 MB for each container, from the next `docker compose up -d`.

- **The backend keeps running when the database restarts.**

- **Audio tracks are served correctly from any point in the file.**

- **Stopping, restarting or upgrading the stack is quick and clean,** usually within a second.

- **Markdown documents opened from the Documents page are formatted.**

- **Typing in a token's stat block no longer saves, and resends the whole map to every player, on every keystroke.**

- **Dragging the ambient sound's volume slider no longer sends every step to the whole table.**

- **A chat cooldown longer than a minute now lasts its full length.**

- **The dice log keeps up with new rolls.**

- **Uploaded file names keep their double quotes.**

- **Exporting a large campaign no longer risks stopping the server, and works on slow connections.** An export over 500 MB, the most an import accepts, is refused with its size.

- **Campaign archives up to 500 MB can be imported through the bundled nginx.**

- **A large campaign import or backup restore on a slow connection is no longer cut off after five minutes.** It now has an hour.

- **The site no longer answers 502 after only the backend is recreated.**

- **The deployment guide's section on the API documentation is corrected.**

- **The GM Guide's map export and campaign import sections match the app.**

- **The Characters page shows a character as you last saved it.** ([#40](https://github.com/CheekyChinchilla/CozyVTT/issues/40))

- **Saving in the Character Editor no longer copies the whole sheet into the browser's console.**

- **Opening a 5E sheet's editor and cancelling leaves the sheet as it was.**

- **A 5E sheet with cantrips typed in counts as saved once you save it.**

- **What you type while a sheet is saving is kept.**

- **A save refused because the character changed keeps your edits.** ([#40](https://github.com/CheekyChinchilla/CozyVTT/issues/40)) The editor lists them under **This character has changed**, with **Save my changes** and **Keep editing**.

- **Edit Template keeps your sheet edits when a save fails.**

- **Saving a Flexible sheet keeps everything stored in it.**

- **A colour you pick for a 5E or Fantasy d20 sheet stays picked while you edit.**

- **Players can no longer see through a wall that has the same identifier as another.**

- **Editing one light through the API can no longer leave its dim radius smaller than its bright radius.**

- **A single wall can be set to a locked door through the API.**

- **Tokens always stand on whole squares, with all of them on the map.**

- **Wall, door, light and fog changes made at the same moment are all kept.**

- **Undoing a wall change after switching maps no longer puts the old map's walls on the new one.**

- **Typing in the chat box, or any other text box, no longer edits the map's walls.**

- **The GM's map tool panels keep one width.**

- **Walls, doors and lights can be drawn on a map opened over plain HTTP from another device.**

- **The GM's map shows doors players open, and the GM's next wall edit no longer closes them again.**

- **Handing over the GM seat no longer mixes up the spirit realm for the two people involved.**

- **Reconnecting brings back doors and lights changed while you were away.**

- **Switching a map's lighting or fog no longer brings back its old picture.**

- **Saving Edit Map no longer removes the map's spirit layer picture.**

- **5E features that share a name are all kept.** One already lost is only in a backup taken before.

- **Horror d100: Dodge keeps the points put into it.** A Dodge already reset has to be typed in again, or restored from a backup.

- **Editing a token template no longer deletes its hit points.** Hit points already lost have to be entered again in **Max HP**.

- **Fantasy d20 characters made from a built-in template keep their skill bonuses.** One saved with the lower numbers gets them back when next saved in the editor.

- **Typing a list into a character sheet works.**

- **5E: an older sheet's languages show under Languages.** A language already saved under Weapons has to be moved by hand.

- **5E: skills and saving throws can include bonuses the sheet cannot work out, and keep them.** A bonus an earlier save removed has to be typed in again, or restored from a backup.

- **Moving a character's older fields no longer deletes what it has not moved.** Run `migrate:sheet-fields` and check its report before saving such a character in the editor; content lost before the upgrade is only in a backup.

- **The character maintenance commands report problems properly,** and end with an error status when they fail.

- **A map name set through the API is limited to 200 characters, as everywhere else.**

- **An uploaded picture, sound file or document is recorded as what it really is.**

- **A campaign import that fails part-way no longer leaves a half-made campaign behind.**

- **Importing a campaign no longer loses whole maps, and says what it changed or left out,** under **Changed to fit** and **Left out**.

- **Imported creatures and templates can be placed on a map and edited.**

- **"Include audio assets" now puts your atmosphere's sound in a campaign export.** An archive exported before holds no sound; export it again.

- **An imported campaign's maps are listed in the order they were in.**

### Security

- **One player can no longer flood the chat, hit points, hit dice or token moves.** Each has a limit per player far above what a table sends; the GM's chat cooldown still works on top.

- **One account can no longer hold unlimited live connections, or rejoin a campaign in a loop.** An account may have 40 open at once.

- **The GM's live controls have limits too.**

- **A dice roll's character name and purpose are limited in length,** 200 and 300 characters.

- **Exploring a map no longer rewrites a player's whole memory of it several times a second.**

- **Signing in with the right password can no longer lock anyone out.** Only wrong answers count toward the limit of five in fifteen minutes from one address.

- **A damaged upload can no longer shut the server down or leave it stuck.**

- **A signed-in user can no longer fill the server's disk through its log.**

- **A malformed request is no longer logged with the text around the mistake.**

- **Log files no longer keep full email addresses,** only the first letter and the domain. See [Persistent Log Files](docs/DEPLOYMENT.md#persistent-log-files) to remove older lines.

- **A specially crafted email address could make the server stop responding for minutes.** An address over 254 characters is refused.

- **A specially crafted atmosphere setting could make the server stop responding for minutes.**

- **A specially crafted hit dice entry on a character sheet could freeze the browser of anyone who opened the sheet.**

- **Restoring a specially crafted backup from the Admin Panel could make the server stop responding.**

- **A very large map can no longer take the whole server down.** Maps are 1 to 500 squares a side, with a grid of 10 to 500 pixels and 1 to 100 feet a square; a larger older map still opens.

- **One map can no longer be grown until the server stalls.** A map holds up to 1,000 tokens and a stat block up to 64 KB; a map that has more keeps them.

- **A wall placed absurdly far away can no longer freeze the server.** Walls and lights may reach up to 500 grid squares past the map's edge.

- **A crafted campaign archive can no longer crash the server.** An archive listing more than 1,000 files is refused.

- **Campaign imports and exports are limited per person:** 20 previews, 20 imports and 20 exports an hour, one at a time, set with the optional `CAMPAIGN_ARCHIVE_RATE_LIMIT`. See [Campaign Import and Export Limits](docs/DEPLOYMENT.md#campaign-import-and-export-limits).

- **Campaign imports take only the files an upload would.**

## [1.5.0] - 2026-10-03

### Upgrading from 1.4.0

The upgrade is the usual one, but read the two lists below: a few things look different afterwards, and some instances need a step or two. Back up first, as always (see [Database Backups](docs/DEPLOYMENT.md#database-backups)), then rebuild and restart:

```bash
git pull origin main
docker compose up -d --build
```

The database is updated automatically on the first start. The update adds three settings to every map (fog on or off, Global Illumination, and remembering explored areas), set so that existing maps keep their fog and Global Illumination. Remembering explored areas starts on, so players' maps begin to keep ground they have seen, in grey. It adds one new, empty table for explored areas. It also lets two existing columns be empty (who made a dice roll, and who uploaded a file) so that a deleted account's rolls and uploads can stay. No existing row is changed or removed, and there is no manual data migration. No new setting is required.

If you have edited `nginx/nginx.conf`, for example to turn on HTTPS, `git pull` stops at it because this release changes that file too. Set your edits aside and bring them back with `git stash`, `git pull origin main` and `git stash pop`, as described in [Updating after you've edited `docker-compose.yml`](docs/DEPLOYMENT.md#updating-after-youve-edited-docker-composeyml). If `git stash pop` reports a conflict, keep your own lines, then compare your HTTPS block with the new commented-out one and add what it has that yours lacks:

- `proxy_request_buffering off;` in the `location /api/admin/backups/restore` block,
- the whole `location = /health` block,
- `$remote_addr` wherever the file sets `X-Forwarded-For`.

#### What you will notice

- **Fog of war now hides the map completely.** Players see solid black where nothing has been revealed; existing maps keep fog on, with the same areas revealed.
- **Existing lit maps keep line-of-sight lighting.** They get **Global Illumination** switched on, though unlit ground is now fully dark where it was nearly dark; turn it off in Edit Map or the Lights panel when you want lights and darkvision to matter.
- **A player or spectator with no token on a lit map sees nothing.** To let a spectator watch a lit map, turn dynamic lighting off for that map.
- **Players' maps remember explored areas,** in grey, on lit maps. It is on for existing maps.
- **A token belongs to whoever is set as its controller.** A character's token set to **Nobody (GM controls)**, or to someone else, gives its player no sight on a lit map and cannot be seen by them through fog; choose them in **Edit Token → Controlled By** if they should have it.
- **Character sheets drop fields their game system does not define,** the next time each sheet is saved. Fields written by sheets before 1.3.0 are moved to where the sheet reads them, and where that place already holds something, the older copy is dropped.

#### What to do afterwards, if it applies to you

- **Regenerate your MFA backup codes.** Existing backup codes stop working, because they are now stored like passwords. Sign in with your authenticator app and use **Profile & Settings → Security → Backup Codes → Regenerate**. The authenticator app keeps working.
- **Move old backups.** Backups now live in `backend/backups/`, outside the uploads folder. If you have backups in `backend/uploads/backups/`, move them once the upgraded stack has started; the dashboard lists only the new folder. On Docker both folders belong to the backend's user inside the container, so the move needs `sudo`. The `chmod` makes the moved backups readable by that user alone, like new ones:

  ```bash
  sudo sh -c 'mv backend/uploads/backups/*.zip backend/backups/ && chmod 600 backend/backups/*.zip'
  ```

  Without Docker, the folder is created the first time the Backups tab is opened. To move backups before that, run `mkdir -p backend/backups && chmod 700 backend/backups`, then the part in quotes above on its own, without `sudo sh -c`.
- **Check your database password.** A production instance now refuses to start while `DATABASE_PASSWORD` is still the placeholder from `.env.example`. If `docker compose logs backend` shows that message, change the password inside the database first, because the database only reads `POSTGRES_PASSWORD` when it is first created. Changing `.env` alone would lock the backend out. With the stack up (the database runs even while the backend refuses to start):

  ```bash
  NEW_PASSWORD=$(openssl rand -hex 24)
  docker compose exec database psql -U cozyvtt -d cozyvtt -c "ALTER USER cozyvtt WITH PASSWORD '$NEW_PASSWORD';"
  echo "$NEW_PASSWORD"
  ```

  Put the printed value in `.env` as `DATABASE_PASSWORD`, then run `docker compose up -d`. If you changed `DATABASE_USER` or `DATABASE_NAME`, use your own names in place of `cozyvtt` (the refusal message prints the command with your names filled in). See [Changing the database password](docs/DEPLOYMENT.md#changing-the-database-password).
- **Without Docker, make the database role own the database and its `public` schema.** Restoring a backup now recreates the `public` schema, which only its owner may do. Docker installs already have this. On a manual install, run these once, with your own names if you changed them (the second is needed on PostgreSQL 14, or on a database first created on 14, and is harmless on newer versions):

  ```bash
  sudo -u postgres psql -c "ALTER DATABASE cozyvtt OWNER TO cozyvtt;"
  sudo -u postgres psql -d cozyvtt -c "ALTER SCHEMA public OWNER TO cozyvtt;"
  ```

  Nothing else needs it until you restore a backup.

**Backups made from the Admin Dashboard on 1.4.0 could not be restored.** They were not damaged, and they restore on 1.5.0, including into a fresh 1.5.0 install. An install without Docker can keep backups somewhere else with the optional `BACKUP_DIR` setting.

### Added

- **Obscure a token's identity.** Right-click a token for **Obscure Identity**: players who do not control it see a grey shape called "Unknown creature", and nothing else about it reaches their browsers. See [Obscuring a Token's Identity](docs/GM_GUIDE.md#obscuring-a-tokens-identity).

- **Maps remember what each player has explored.** On a map with dynamic lighting, **Remember Explored Areas** in Edit Map turns it on for a map, and **Reset explored areas** in the Fog of War panel clears it. See [Explored Areas](docs/GM_GUIDE.md#explored-areas).

- **Tokens have darkvision,** set in grid squares in the Token Manager or Edit Token. See [Darkvision](docs/GM_GUIDE.md#darkvision).

- **Preview the map through a token,** or **All player tokens** for the whole party. See [Previewing the Player View](docs/GM_GUIDE.md#previewing-the-player-view).

- **The GM can delete the campaign's own documents** from the Campaign documents panel.

- **Fog of war can be turned on or off for each map,** at the top of the Fog of War panel or in Edit Map. See [Turning Fog On or Off](docs/GM_GUIDE.md#turning-fog-on-or-off).

- **Each vibe period can play its own music,** chosen in the period editor. Notes typed into the old audio box are dropped the next time the periods are saved.

### Changed

- **Tied initiative keeps the order combatants were added in.**

- **Dynamic lighting limits what players see.** A player sees what their tokens' darkvision reaches and what a light lights. **Global Illumination** keeps the older line-of-sight behaviour, and is on for maps made before this release. See [Enabling Dynamic Lighting](docs/GM_GUIDE.md#enabling-dynamic-lighting).

- **Preview Player View shows one chosen player's view.**

- **New maps start with fog of war off.**

- **The Creature Library and Token Templates buttons have their own icons,** a skull and a stamp.

- **Spectators can chat but can no longer roll dice.**

### Fixed

- **Deleting an account works.** The person's chat, rolls and uploads stay, no longer linked to anyone. A campaign they created with no other GM must be handed over or deleted first.

- **Display names are checked by the server,** 1 to 50 characters.

- **A new instance gets exactly one first administrator.**

- **Accepting an invitation brings only characters that can join that campaign.**

- **Character sheets store only the fields their game system defines.**

- **Saving a sheet no longer undoes hit point changes the GM made.**

- **A save refused over a bad value keeps your edits.**

- **An emptied text box no longer stops a sheet saving.**

- **5E characters made before 1.3.0 show their proficiencies and languages.**

- **A 5E character without spellcasting details can be saved.**

- **Fantasy d20 spells no longer stop a sheet saving.**

- **Fantasy d20 spell slots show how many are used.**

- **Fantasy d20 feat descriptions show on the read-only sheet.**

- **Horror d100 skills inside a group can be edited.**

- **Horror d100 possession notes keep their dashes.**

- **A short colour code such as `#fff` works as a sheet's header colour.**

- **Screen readers can reach the character sheet and its editor.**

- **The editor that opens over a character sheet asks "Discard Changes?" only when you have changed something.**

- **Escape no longer throws away edits in the sheet editor.**

- **The Characters page shows a sheet as it was last saved.**

- **Leaving a Flexible sheet with unsaved changes asks first.**

- **Being signed out no longer loses the changes in a character sheet editor.**

- **A character sheet editor with unsaved changes keeps you signed in.**

- **Fog of war hides the map from players.**

- **Players see lighting changes straight away.**

- **The screen and the server agree on what a player can see.**

- **Move to Map… includes maps made after the page loaded.**

- **The Map Library remembers which map the table is on.**

- **Wall and fog changes made through the API reach players' open maps at once.**

- **Revealed fog no longer looks lost after a refresh.**

- **A map with no picture says so:** "This map has no picture".

- **Light edges fade softly.**

- **Carrying a player's token no longer reveals the map to them.**

- **A token picked up and put back returns for everyone.**

- **The Token Templates list shows each template's picture.**

- **Any token can be hidden from the right-click menu.**

- **A token moved to another map keeps all its details.**

- **Moving several tokens between maps no longer loses or doubles any.**

- **A moved token keeps its initiative entry, and the table stays on its map.**

- **A player's token is the one they control, on screen as on the server.**

- **The page keeps its member list up to date as people join, leave or change role.**

- **Refused changes to a token now say why.**

- **Creatures and token templates with unrecognised values can be placed.**

- **The initiative tracker follows the token.**

- **Rolling or typing initiative works for a combatant on another map.**

- **Removing the last combatant ends the fight.**

- **A roll that finishes after the fight ends, or after its combatant is removed, no longer brings either back.**

- **A combatant whose token or map is deleted now leaves the order.**

- **Resuming a paused session keeps what the GM did during the break.**

- **Role changes take effect on open pages at once.**

- **Messages and rolls sent by others during a reconnect are no longer missed.**

- **A player no longer falls behind after a dropped connection.**

- **The connection badge shows Connected after the server closes and reopens a connection.**

- **A game table whose sign-in has ended goes to the sign-in page.**

- **Deleting a campaign removes everyone still on it from its live game.**

- **A brief database error while telling the table about a change no longer reports a saved change as failed.**

- **The vibe tracker says when it is off.**

- **The vibe period editor keeps its buttons on screen.**

- **Player Preview looks only through tokens the players would have.**

- **Player Preview hides the GM's light markers.** Leave the preview to move or edit a light.

- **Backups made from the Admin Dashboard restore again,** including backups made on 1.4.0 and backups from an older version into a newer one.

- **A restore checks the file first and keeps a copy of what it replaces.**

- **The command-line restore script no longer deletes your database before the backup has loaded.**

- **Long backups and restores no longer show as failed while still running.**

- **A backup appears in the list only once it is complete.**

- **Two backups made in the same second no longer overwrite each other.**

- **A backup that fails while being written no longer stops the backend.**

- **A backups folder the backend cannot use is reported by name.**

- **The restore script explains a full temporary folder.**

- **The message shown when the backup tools are missing names the right fix.**

- **Malformed requests from scripts get a message that says what is wrong.**

- **A map whose picture was deleted before the campaign was exported now imports without a picture.**

- **`SESSION_MAX_AGE`, `REMEMBER_ME_MAX_AGE` and `LOG_LEVEL` in `.env` now work on Docker.** Use `docker compose up -d` after changing `.env`; `docker compose restart` keeps the old settings.

- **The bundled web server forwards `/health` to the backend,** which answers 503 when the database is unreachable.

- **The deployment guide covers backups behind your own proxy.**

- **Above a PDF, the document reader now says "Not showing?" and links to open it in a new tab.**

- **Imported tokens and token templates are held to the same limits as ones placed by hand.**

- **Imported tokens whose picture was not in the archive import with no picture.**

- **The API's character validation check reports real problems.**

- **Guides and in-app text corrected.**

- **Developer documentation corrections.**

### Security

- **A profile picture can only point at that user's own uploaded avatar.**

- **A page on another address can no longer act as you.** A request that changes something, and a live game connection, must come from the address in `CORS_ORIGIN`.

- **MFA backup codes are harder to guess and stored like passwords.** Existing codes stop working; regenerate them.

- **A backup code works only once, even when two sign-ins use it at the same moment.**

- **An authenticator code works only once, and wrong codes are limited per account.**

- **Setting up MFA, turning it off and regenerating backup codes have attempt limits.**

- **Changing an email address through the API, or turning on MFA, needs your current password.**

- **Only the newest password-reset or invitation link works.**

- **The forgot-password page no longer gives away which addresses have accounts by how long it takes.**

- **Ending a sign-in closes its live game connections too.**

- **Deleting your own account signs it out on every device.**

- **An instance can no longer lose its last administrator.**

- **An account registered while admin approval is required cannot sign in before it is approved.**

- **Each sign-in starts a new session.**

- **One password rule everywhere: at least 12 characters, with an uppercase letter, a lowercase letter, a number and a special character.** Passwords already set are not affected.

- **Names and descriptions typed by users appear as plain text in emails.**

- **The Creature Library's homebrew count covers only your campaign.**

- **Saving someone else's character no longer reveals its game system.**

- **Maps the GM has not shown yet are private to the GM.** Players and spectators get only the campaign's current map, though art in the campaign's asset library stays visible to every member.

- **Players are not told about combatants on a map the table is not showing.**

- **A removed player's characters leave the campaign with them.**

- **A former member can no longer delete or move campaign assets they uploaded.**

- **Deleting a campaign hands its library to the uploaders and deletes the campaign in one step.**

- **Only the GM can add assets to a campaign's library, by uploading or by moving.** Players may still add token art.

- **A picture can only be used by someone allowed to read it.**

- **Exports include only files the person exporting may open.**

- **The creature and token template libraries can be read only by the GM.**

- **The campaign overview no longer shows players a map's spirit-layer image address.**

- **Campaign settings are checked before they are saved.**

- **Only the GM's chat messages are shown as GM messages.**

- **A live connection is only ever in one campaign.**

- **Repeated requests can no longer slow the server down.**

- **Players are sent only what they may see of a token.** A creature with its HP bar off no longer looks downed to players at zero hit points.

- **The initiative tracker no longer shows players exact hit points or hidden creatures.**

- **An obscured token no longer reveals its controller, kind, facing or stored initiative to other players.**

- **Rolling initiative for a hidden creature is no longer announced to every player.**

- **Token moves reach only the players who would be sent the token.**

- **Revealing a token from the Spirit Layer panel no longer sends players its notes and position.**

- **Every token field is checked before it is stored, and a token can be bound only to a character in its own campaign.**

- **A spectator never controls a token and cannot change a character.**

- **A spectator cannot move or edit a token through the API, and only the GM can resize a token.**

- **A player opening or closing a door can only change whether it is open.**

- **Pausing or ending a session stops players moving tokens on the server as well as in the browser.**

- **Branding image paths containing a backslash or a control character are refused.**

- **A character sheet's header colour is used only if it is a preset or a `#RRGGBB` colour.**

- **Atmosphere filters and the spirit realm's custom colour are checked before use.**

- **A crafted backup file can no longer run shell commands in the backend container.** A backup is still SQL the database runs with full rights, so restore only backups made on an instance you trust.

- **Backups no longer contain sign-in sessions, and a restore signs everyone out.** After the command-line restore script, restart the backend.

- **Backups are readable only by the backend's user.** On Docker, copying a dashboard backup off the server by hand needs `sudo`.

- **The database password no longer shows in the server's process list during a backup or restore.**

- **Backups are kept outside the uploads folder,** in `backend/backups/`.

- **A production instance refuses to start with the placeholder database password.** See [Changing the database password](docs/DEPLOYMENT.md#changing-the-database-password).

- **The bundled nginx no longer saves a huge upload to the restore address from anyone who sends one.**

- **Behind a Cloudflare Tunnel or another proxy, one person's wrong passwords no longer lock everyone out.** See [Visitor addresses and sign-in limits](docs/DEPLOYMENT.md#visitor-addresses-and-sign-in-limits).

- **Dependencies updated for published advisories.** The unused OpenAI client library is removed.

## [1.4.0] - 2026-09-14

### Upgrading from 1.3.0

Nothing to do beyond the usual upgrade, and nothing you have is changed or removed. The upgrade adds two new, empty database tables (one for saved dice macros, one for documents shared with a campaign); they are created automatically on the first startup after you pull, and no existing table is touched. Back up first as always (see [Database Backups](docs/DEPLOYMENT.md#database-backups)), then rebuild and restart:

```bash
git pull origin main
docker compose up -d --build
```

**One new optional setting.** `MAX_DOCUMENT_SIZE_MB` sets the largest document a GM can upload and defaults to **50 MB** if you do not set it, so you can ignore it unless you want a different limit. It lives beside the other size limits under **Admin → Settings → Upload Size Limits**. Rulebooks are large, so if you raise it, raise `NGINX_MAX_BODY_SIZE` to match, or the bundled proxy will reject the upload before it reaches CozyVTT.

There is no manual data migration for this release.

### Added

- **Walls can be selected and moved.** Click, Shift-click, drag a box or press Ctrl+A, then drag or nudge with the arrow keys. This is also the fix when a map's walls do not sit on its artwork. See [Selecting and Moving Walls](docs/GM_GUIDE.md#selecting-and-moving-walls).

- **Rulebooks and handouts, readable inside CozyVTT.** ([#39](https://github.com/CheekyChinchilla/CozyVTT/issues/39)) A **Documents** section on the dashboard holds PDF, plain text and Markdown documents, uploaded or written in CozyVTT, and a GM shares them with a campaign. Adds a `documents/` folder under your uploads directory. See [Documents](docs/USER_GUIDE.md#documents).

- **Save the rolls you keep retyping.** ([#47](https://github.com/CheekyChinchilla/CozyVTT/issues/47)) **Saved**, beneath the dice buttons, keeps up to fifty named rolls per campaign, seen by you alone. See [Rolling Dice](docs/USER_GUIDE.md#rolling-dice).

- **The GM can hand the game to someone else.** ([#33](https://github.com/CheekyChinchilla/CozyVTT/issues/33)) The **crown** in **Campaign Settings → Members** moves the GM seat, live. The campaign's owner keeps **Owner Settings** to delete it or take the seat back. See [Handing the game to someone else](docs/GM_GUIDE.md#handing-the-game-to-someone-else).

- **Hit dice can be spent from the sheet and the roll menu.** ([#43](https://github.com/CheekyChinchilla/CozyVTT/issues/43)) A click rolls one die plus Constitution and counts it off; apply the healing with the roster's **+**. See [Spending a hit die on a short rest (5E)](docs/PLAYER_GUIDE.md#spending-a-hit-die-on-a-short-rest-5e).

- **A roll of your own, from your own token.** **Custom Roll** sits at the foot of your character's roll menu, filed under your character.

### Fixed

- **Updated the image library that makes map and token previews,** which had known flaws in reading GIF images.

- **Only the person who controls a token can drag it.**

- **Removing someone from a campaign now takes effect straight away.**

- **Changing your password now signs out your other devices,** and so does turning off two-factor authentication.

- **Taking away someone's access now takes effect at once.**

- **Homebrew creatures stay in the campaign they were made for.**

- **A failed restore no longer empties your database.** A restore is all or nothing.

- **An uploaded map or token image can no longer be served as a web page or a script.**

- **The map tool panels start out of the way,** folded.

- **Folding a tool panel away puts its tool down.**

- **An imported map is no longer pitch black for your players.** Lighting comes on only when the file has lights.

- **Maps imported from a UVTT get the same checks, and a preview, as any other upload.**

- **Maps exported as part of a bigger map now line up.**

- **Furniture can block sight now, if you want it to.** The import asks whether to bring in furniture walls.

- **A map too big to edit is now refused when you import it,** past 5000 wall segments.

- **Coloured lights from a UVTT keep their colour.**

- **A Universal VTT whose walls reach outside its own picture now says so before importing.** ([#59](https://github.com/CheekyChinchilla/CozyVTT/issues/59))

- **Instance branding images must live on your own instance.** If you set a link to another site, replace it with your own file.

- **The app now tells your browser what it is allowed to do.** A reverse proxy of your own must pass response headers through, and over HTTPS one more header can be turned on by hand, commented in `nginx/nginx.conf`. See [Minimum proxy requirements](docs/DEPLOYMENT.md#minimum-proxy-requirements).

- **An asset's scope is spelled out everywhere it appears.**

- **The atmosphere track list only offers tracks that will actually play.**

- **Atmosphere audio from the GM's own library now plays for the whole table.**

- **An uploaded audio file can no longer be served as a web page.**

- **Downloading an asset follows the same rules as viewing it.**

- **Tables and single line breaks in Markdown.**

- **Notes and documents no longer load pictures from other websites.** Upload a picture to your asset library and link to it there.

- **An upload has to look like what it claims to be.**

- **Clearing the dice history now follows who is running the game.**

- **Two settings CozyVTT offered but ignored,** `VITE_API_URL` and `VITE_SOCKET_URL`, are read from `.env`. Leave them blank unless the backend answers at another address.

- **Dice rolls live in the Dice panel, and always have.** The guides now say so, and rolls no longer write a hidden copy into the chat log.

- **Chat history goes all the way back again.** ([#44](https://github.com/CheekyChinchilla/CozyVTT/issues/44))

- **A roll now says who it is for, not just who pressed the button,** with **(GM rolled)** beside a roll the GM made for someone.

- **Only you and your GM can roll your character's dice.** ([#42](https://github.com/CheekyChinchilla/CozyVTT/issues/42)) Others can still read your sheet.

- **The backup script runs on Linux and macOS.**

- **CozyVTT declares its licence correctly,** AGPL-3.0-only.

## [1.3.0] - 2026-09-04

### Upgrading from 1.2.2

`docker compose up -d --build`. No configuration changes.

This release adds one new table, for the personal notes feature. The backend container applies it on start; you don't run anything by hand. It is purely additive: no existing table or row is altered, so campaigns, characters, maps and history all carry over untouched. If the migration fails, the backend refuses to start, so it never serves a half-updated database.

As with any release that migrates, take a database dump first, since migrations here are forward-only:

```bash
./backend/scripts/backup.sh
```

**Fantasy d20 tables have one command to run afterwards.** The starter templates used to fill in fields the sheet never read, and this moves that content to where it is displayed:

```bash
docker compose exec backend npm run migrate:sheet-fields
```

Add `-- --dry-run` first if you would like to see what it would change. 5E sheets need nothing; they are read correctly as they are.

**One change worth telling your players about.** Dynamic lighting now requires line of sight: a lit room is only visible to someone who can actually see into it. If your maps relied on a light revealing a room to the whole table, those rooms will now stay dark until a character can see them.

### Added

- **Notes of your own, in a new Notes tab.** Up to two hundred Markdown notes per campaign, saved as you type and private to you, the GM included. See [Your Own Notes](docs/USER_GUIDE.md#your-own-notes).

- **You can add skills of your own to a 5E sheet,** under **Your Own Skills**, for tool proficiencies or homebrew skills. See [Skills the sheet doesn't have (5E)](docs/PLAYER_GUIDE.md#skills-the-sheet-doesnt-have-5e).

- **The notes your GM writes at the end of a session are finally readable,** in **Past Sessions** on the **Session** tab, for the whole campaign. Notes written before this release appear too, so a GM who used the box as a private reminder should read them first; the pencil on each entry edits or clears it. See [Editing or clearing a past session's notes](docs/GM_GUIDE.md#editing-or-clearing-a-past-sessions-notes).

- **The Horror d100 sheet can record what the rules ask a character to track:** conditions, the lore skill and spells, appearance, and GM's Notes.

- **A weapon you add yourself can carry properties,** the eleven from the rules or your own.

- **A weapon can have more than one damage roll,** each rollable on its own. See [Weapons that do more than one thing](docs/PLAYER_GUIDE.md#weapons-that-do-more-than-one-thing).

- **A feature or trait can carry its description.**

### Changed

- **The dice panel reads like a conversation,** a running list with the newest at the bottom.

- **The token details panel is bigger and properly laid out,** with the token's picture, HP, conditions and initiative.

- **Exhaustion is tracked properly, in its six levels.**

- **Spell save DC and spell attack are worked out for you,** each with an **Other bonus** box. Numbers you had typed are kept as that bonus.

- **A misleading promise about secret rolls has been corrected.** The box reads **"hidden from other players"**: the GM has always seen secret rolls.

- **The roster's "Reassign to Player" menu entry is gone.** It never did anything.

- **Internal: the codebase is strictly typed again.** Nothing about how CozyVTT behaves changes.

- **Three unnecessary packages removed from the backend install.**

### Fixed

- **Signing in successfully no longer counts towards the lockout.** Five wrong answers in fifteen minutes still lock an address; creating accounts is limited to ten an hour per address.

- **Players can see the map and the token art again.** A picture a campaign uses can be seen by everyone in that campaign.

- **Character sheets now show the features and proficiencies they were built with.** Fantasy d20 characters need the one command in the upgrade notes.

- **Fantasy d20 sheets show the right Armor Class, Class DC and Initiative.**

- **Your character keeps the name you gave it.**

- **Characters no longer claim to be wizards.**

- **A Fantasy d20 sheet no longer breaks when a strike has no proficiency recorded.**

- **The Fantasy d20 sheet shows everything it lets you record,** with deity and alignment added.

- **A Fantasy d20 character with a ritual can be saved again.**

- **Adding a feature to a sheet works, and a deleted one stays deleted.**

- **A 5E sheet with an empty Hit Dice total opens again.**

- **Your 5E languages stay where you put them.**

- **Hit points changed on a character sheet show up straight away.**

- **A character created for a campaign now actually appears in it.**

- **The GM can put any player's character on the map,** by dragging from the roster or with **Add to Map**.

- **Your own secret rolls stay in your list,** with a **Secret** button to hide them.

- **The roll picker now offers the rolls a Fantasy d20 or Horror d100 character actually has.**

- **Pointing at the dark no longer tells you what is standing in it.**

- **You cannot lose your own token underneath someone else's.** Creatures no longer share a square, and a creature at zero hit points is drawn faded and can be stood on; the GM may still stack tokens. See [Two creatures can't stand in the same square](docs/PLAYER_GUIDE.md#two-creatures-cant-stand-in-the-same-square).

- **Messages from the map are readable again.**

- **A token added to the initiative tracker starts with no initiative.**

- **A GM can now mark an NPC with any of the fifteen 5E conditions.**

- **The setup wizard now keeps the settings it asks you for.**

- **Finishing setup takes you to your dashboard, signed in.**

- **Uploaded files are filed by what they are.** Files you already have stay where they are.

- **A lit room behind a wall is no longer visible, or readable, through the wall.** ([#29](https://github.com/CheekyChinchilla/CozyVTT/issues/29)) You see something when you have line of sight to it and it is lit.

- **A character's new picture reaches its token again.**

- **One unreadable dice roll no longer takes down the whole campaign screen.**

- **The backup and restore scripts work on a Docker install.**

- **A large save no longer fails with an unexplained error.** The request limit is 1 MB.

- **The SRD attribution now says the right thing.** CozyVTT uses the System Reference Document 5.1 under Creative Commons Attribution 4.0, and the files are renamed `SRD_ATTRIBUTION.md` and `SRD_LICENSE.txt`.

- **The rest of the documentation has been checked against the code.**

- **The WebSocket protocol is documented in one place, and the event list can no longer fall behind.**

- **Twelve endpoints that no longer exist have been removed from `docs/API_REFERENCE.md`.**

- **The backend route reference is accurate again, and is no longer described as a public API.**

### Security

- **A token's hit points, size, conditions and stat block are now checked before they are stored.**

## [1.2.2] - 2026-08-27

### Upgrading from 1.2.1

`docker compose up -d --build`. No configuration changes.

This release adds one nullable column, which the backend container applies on start; you don't run anything by hand. It is purely additive and touches no existing row: campaigns simply start with no "history cleared" timestamp, which means every roll you have already made stays visible. If the migration fails, the backend refuses to start, so it never serves a half-updated database.

As with any release that migrates, take a database dump first, since migrations here are forward-only:

```bash
./backend/scripts/backup.sh
```

### Added

- **Campaign invitation emails are now opt-in.** The invite dialog has **Also email them an invitation**, unticked to start; the invitation shows on the player's dashboard either way.

### Changed

- **Clicking a character in your gallery opens it for reading, not for editing,** with **Edit** on the sheet.

- **Players joining and leaving no longer post to chat.** A green or grey dot beside each name in the **Campaign Roster** shows who is in the session. A GM can clear old notices with the eraser button on the chat panel.

### Fixed

- **The Roll button no longer sticks on "Rolling…",** and chat, the roster, the map and the initiative tracker keep working after a dropped connection.

- **A character's name now appears on its sheet,** and **Player Name** is filled in from the owner's display name. Characters created before this release are not changed.

- **Number fields on character sheets can be cleared and retyped.**

- **Changing a character's token image updates the map,** without changing a token's name.

- **Roll history survives a refresh.** ([#25](https://github.com/CheekyChinchilla/CozyVTT/issues/25)) Secret rolls stay secret; rolls made while the session is paused stay in the browser.

- **Clearing roll history now sticks.** The rolls themselves are kept.

- **Leaving the character editor asks before discarding your work, and only then.**

- **Invitation links now open the "choose a password" screen instead of the sign-in page.** ([#22](https://github.com/CheekyChinchilla/CozyVTT/issues/22))

- **The character sheet no longer shows two Save buttons.** ([#23](https://github.com/CheekyChinchilla/CozyVTT/issues/23))

- **Save and Cancel no longer sit on top of Experience Points and the colour picker.** ([#23](https://github.com/CheekyChinchilla/CozyVTT/issues/23))

- **The character sheet viewer no longer shows two Edit buttons.**

- **The close button on the character sheet window is back on the window.**

- **Players can roll their own initiative,** from their row in the tracker or **Roll Initiative** on their token, once the GM has added them and until combat starts. See [Rolling Your Own Initiative](docs/PLAYER_GUIDE.md#rolling-your-own-initiative).

- **Token conditions are readable on the map.** ([#27](https://github.com/CheekyChinchilla/CozyVTT/issues/27)) Each shows as a two-letter badge, and hovering a token names its conditions in full.

- **Initiative rolls now follow each game system's rules.** 5E adds Dexterity and an **Initiative other bonus**, Fantasy d20 the stat its **Uses:** names, and Horror d100 sets DEX order with no roll. 5E characters made before keep the total they had.

- **Passive Perception is right on a 5E sheet, expertise included.** ([#26](https://github.com/CheekyChinchilla/CozyVTT/issues/26)) An **Other bonus** box takes a feat's bonus and the like.

- **Renaming a character updates it everywhere.**

- **Horror d100 characteristics are in the same order whether you are reading or editing.**

- **The token right-click menu is only as wide as it needs to be, and no longer lists "Roll…" twice.**

## [1.2.1] - 2026-08-23

### Upgrading from 1.2.0

`docker compose up -d --build`. No configuration changes.

This release adds a database table, which the backend container applies on start; you don't run anything by hand. If the migration fails, the backend refuses to start, so a broken upgrade cannot go unnoticed.

The change is additive and touches no existing data: one new table nothing previously read, and one new permission column that defaults to off. **Nobody gains the template editor permission on upgrade**: an admin grants it per user. Your characters, campaigns, maps and creatures are untouched.

As with any release that migrates, take a database dump first. Migrations here are forward-only, so rolling back to 1.2.0 means restoring one:

```bash
./backend/scripts/backup.sh
```

### Added

- **Character templates, shareable starter sheets.** Publish one from the **Character Templates** page, from a sheet with **Save as Template**, while creating a character, or by importing a character JSON; copying one makes a character of your own. A per-user **template editor** permission, granted in the Admin Panel, lets someone edit anyone's. See [Character Templates](docs/USER_GUIDE.md#character-templates).

- **Alt+click places an area template freely,** off the grid.

### Fixed

- **A global asset manager can delete their own global assets again.**

- **Cone and line templates now sweep around the square you pin them on.**

- **Esc now closes the area template tool,** first dropping the placement, then putting the tool away.

- **A token with no image no longer shows a heart icon.**

## [1.2.0] - 2026-08-22

### Upgrading from 1.1.2

`docker compose up -d --build` is all that is required: **no database migration, and no configuration changes.** Creature stat blocks are stored as JSON and every new field is optional, so existing creatures, tokens, token templates and campaign archives load unchanged.

Your existing creatures keep their exact numbers. CozyVTT works backwards from each stored bonus to show the right proficiency checkboxes, so an SRD Goblin opens already showing Stealth as expertise at its printed +6 without anything being rewritten.

One optional follow-up:

- **Record proficiency on your seeded SRD creatures.** The editor infers it on the fly regardless, so this is a tidiness step, not a fix. It writes the structure into the stored stat blocks so it doesn't have to be re-derived each time:

  ```bash
  # See what would change without writing anything
  docker compose exec backend node dist/scripts/backfillCreatureProficiency.js --dry-run

  # Apply it
  docker compose exec backend node dist/scripts/backfillCreatureProficiency.js
  ```

  It only touches creatures with `source: 'srd'` (**your custom creatures are never read or written**) and it never changes a printed bonus, only records the reasoning behind it. Safe to run more than once; a second run reports everything as already done. Add `--verbose` for a per-creature breakdown. On a full SRD library expect roughly 212 of 322 creatures updated, with a handful of entries left as overrides where the published stat block doesn't follow the CR proficiency table (the Night Hag is one).

### Added

- **Ping a location on the map with Tab.** A dot with rings, in your colour and labelled with your name, shows to everyone for about a second and a half. See [Pointing at the Map](docs/PLAYER_GUIDE.md#pointing-at-the-map).

- **The acting combatant's token is highlighted on the map** with a pulsing gold ring, never shown for a creature players cannot see.

- **Hovering an initiative row highlights that token on the map, and the other way round.**

- **Creature saving throws and skills are worked out for you** from proficiency, ability scores and Challenge Rating, with overrides for homebrew. Existing creatures keep their exact numbers. See [Saving Throws and Skills](docs/GM_GUIDE.md#saving-throws-and-skills).

### Changed

- **Creature rolls now depend on your game system.** Horror d100 and a fourth game system offer **Custom Roll** only.

- **Fantasy d20 creatures use the system's own structure:** Fortitude, Reflex and Will, a Level, and attribute modifiers, entered as printed.

- **The Creature Library now shows your campaign's game system by default,** with **All game systems** in Filters, and the seeding button reads **Import 5E SRD**.

- **Challenge Rating is chosen from a list.**

- **Fog of war is now a box selection instead of a brush,** snapped to whole squares. The brush and its size slider are gone; revealed areas carry over. See [Revealing and Hiding](docs/GM_GUIDE.md#revealing-and-hiding).

### Fixed

- **Editing a creature no longer deletes its saving throws and skills,** XP or notes.

- **A creature can no longer be given an impossible saving throw.**

- **Negative bonuses no longer display as `+-1`,** and multi-word skills read as "Sleight of Hand".

- **Editing one creature straight after another no longer carries the first one's data across.**

- **AoE templates now line up with the grid.**

- **Creature token images can be chosen from the asset library, not just uploaded.**

- **Creature token images were broken even when uploaded.**

- **Changing a token's image updates the map immediately for everyone.**

- **The NPC Quick Editor's close button is no longer pushed off the panel edge.**

- **The initiative tracker no longer freezes after a WebSocket reconnect.**

- **The documentation covers creatures, character templates, the ruler and the AoE Shape tool, and the asset deletion rules,** and several guide sections were corrected to match the app.

## [1.1.2] - 2026-08-21

A readability and account-management release: text is legible on every theme, admins can invite users by email instead of handing out passwords, and the external reverse proxy documentation now describes a setup that works.

### Upgrading from 1.1.1

```bash
git pull
docker compose up -d --build
```

No database migration, no configuration changes. Verified by upgrading a 1.1.1 instance in place: existing accounts sign in with their original passwords and are **not** forced to reset, campaigns, characters and uploaded files are untouched, and saved theme choices, custom colours included, carry over exactly.

Two changes are visible immediately and are intentional:

- Muted and accent-coloured text shifts slightly (darker on light themes, lighter on dark ones): that text was below the readable minimum on most themes
- Error, success and warning panels now tint with your theme instead of always being pale pink or green

If your instance has SMTP configured, **Admin → Users** gains an **Invite User** button; if it doesn't, Create User behaves exactly as before.

### Added

- **Invite users by email.** With SMTP configured, **Admin → Users → Invite User** sends a link valid for 7 days, and the person chooses their own password. **Invite** on a user who has never signed in sends a fresh one.

### Changed

- **Custom theme colours are checked for readability,** with each key pair's contrast shown and anything under 4.5:1 flagged.

- **The temporary password from Create User is shown only when it cannot be emailed.**

- **Password requirement checklists are defined once,** so they match what the server enforces.

### Fixed

- **Text is now readable on every theme,** at 4.5:1 or better everywhere.

- **Screens now follow your theme,** where panels, badges and stat blocks used fixed colours.

- **Stat blocks are readable on the dark themes.**

- **The Fantasy d20 and Horror d100 stat block accents render.**

- **Faint labels on character sheets and the GM's map panels are readable.**

- **Admin-issued temporary passwords now stop working once used.** Until it is replaced, the account can only change its password.

- **Resetting a user's password from the admin panel signs out their existing sessions.**

- **The external reverse proxy instructions describe a setup that works,** with a new Cloudflare Tunnel section, a troubleshooting section and a `docker-compose.override.example.yml` for your own changes. See [Using an External Reverse Proxy](docs/DEPLOYMENT.md#using-an-external-reverse-proxy).

- **The health check instructions work,** using `docker compose exec`.

- **`docker-compose.yml`'s header lists what running without the bundled nginx needs.**

## [1.1.1] - 2026-08-17

A bug-fix release for two settings that looked configurable but weren't: upload size limits set in `.env`, and a creature's HP Max.

### Upgrading from 1.1.0

`docker compose up -d --build` is all that is required: no migration, no configuration changes.

Two optional follow-ups:
- To give SRD monsters their hit points, open a campaign's creature library and click **Seed SRD**. It backfills HP onto the SRD creatures already in your library and leaves custom creatures alone.
- If you raise a `MAX_*_SIZE_MB` above about 50 MB, also raise `NGINX_MAX_BODY_SIZE` (bundled Nginx) or your own proxy's body limit; the backend logs a warning at startup telling you the value it needs.

### Added

- **`NGINX_MAX_BODY_SIZE`** sets the bundled Nginx request body cap, `55M` by default, without editing `nginx/nginx.conf`. See [Upload Size Limits](docs/DEPLOYMENT.md#upload-size-limits).

- **A public endpoint returns the server's upload limits,** so a change takes effect on restart without rebuilding the frontend.

### Changed

- **Default upload limits in code match the documented ones,** 50 MB for maps and 20 MB for audio.

- **The bundled Nginx reads its body size from `NGINX_MAX_BODY_SIZE`,** and `nginx/nginx.conf` is mounted as a template.

- **The backend logs its upload limits at startup,** and warns when they pass the proxy's cap, including Cloudflare's 100 MB.

- **The upload dialog shows the largest size for the asset type,** and the admin panel the body limit your proxy needs.

### Fixed

- **Creature HP Max now saves,** and a creature is placed with its own hit points.

- **SRD monsters now carry their real hit points.** Re-running **Seed SRD** fills them in for creatures already imported.

- **Upload size limits set in `.env` are now applied:** `MAX_MAP_SIZE_MB`, `MAX_TOKEN_SIZE_MB`, `MAX_AUDIO_SIZE_MB` and `MAX_AVATAR_SIZE_MB`.

- **An oversize upload names the asset type and its real limit.**

- **Files dropped onto the upload dialog are checked against the type selected.**

- **Avatars are checked against the server's avatar limit after cropping.**

## [1.1.0] - 2026-07-12

A modernisation release: faster real-time play, a resizable session workspace, a shared component layer, a hardened backend, and accessibility and polish throughout, with no breaking changes for existing installs.

### Changed

- **The map draws on three stacked canvases,** so dragging a token repaints only the tokens.

- **Lit maps with many walls stay smooth,** since moving one token or light works out only that source again.

- **Spirit-layer and lighting updates no longer do more database work for each player at the table.**

- **Opening a campaign loads only what it shows,** so large campaigns open quickly.

- **Token moves no longer redraw the whole campaign page,** and the Dashboard, Characters and Asset Library keep what they have loaded.

- **Pictures are cached by the browser,** and the default logo and mascot shrink from 1.4 MB to 64 KB.

- **The session screen is a resizable workspace.** Drag the dividers to resize the three columns, or collapse the side ones; the layout is remembered per browser.

- **Chat, Dice, Initiative and Session are full-height tabs,** with an unread badge on Chat.

- **The GM's header buttons are grouped icon buttons** with tooltips.

- **Buttons and dialogs share one look,** and follow the theme throughout.

- **The browser tab and home screen have a proper icon.**

- **Animation respects the system's reduce motion setting.**

- **The backend is reorganised and better tested,** with structured logs in `backend/logs/error.log`. Nothing changes for an install.

### Fixed

- **The setup wizard appears on a brand-new install.**

- **Completing the setup wizard reliably marks the instance as configured.**

- **Session status updates live for players.**

- **Uploading a token image from a character sheet inside a campaign saves.**

- **Ending combat and restoring a backup ask in the app's own dialog.**

- **A connection that has not joined the campaign can no longer change hit points.**

### Security

- **Dependencies updated to clear every known advisory in shipped code.**

- **A backup restore checks the archive before unpacking it,** against files written outside the restore folder and archives that unpack to far more than their size.

- **One connection can no longer flood the map with token moves or wall and light edits.**

## [1.0.0] - 2026-05-17

Initial public release.

### Added

- **A self-hosted tabletop for several campaigns at once,** each run by its own GM, with Admin, GM and Player roles, a setup wizard, an admin dashboard with backups, and registration with optional admin approval.

- **16 colour themes, a custom theme builder and 8 open-licence fonts,** chosen per user, with the admin's choice as the default and on the sign-in page. Branding images are replaced in `frontend/public/`.

- **Sign-in with email and password, two-factor authentication with backup codes,** Remember me for 30 days, password reset by email or a temporary password from an admin, request limits, and file checks on every upload.

- **Character sheets for 5E, Fantasy d20 and Horror d100,** and a Flexible sheet for any other system.

- **Campaigns and sessions:** invitations, the roster, starting, pausing and ending a session, session notes, and campaign export and import.

- **The map:** a grid, tokens moved live for everyone, players, NPCs and objects with hit points, conditions and stat blocks, the spirit layer and fog of war.

- **Walls and dynamic lighting:** six wall tools, doors and windows, snapping, undo and redo, light sources with bright and dim radii, and a preview of the player view.

- **The Creature Library** of SRD creatures, with custom and duplicated creatures, **Token Templates**, and rolls from a creature's stat block.

- **The Asset Library,** with Global, Campaign and personal files and upload limits per type.

- **Atmosphere:** the vibe tracker, six atmosphere effects (rain, mist, leaves, sparkles, snow and wind), spirit layer styles and ambient audio.

- **Chat, a dice roller with secret rolls, and an initiative tracker.**

- **Docker Compose deployment** with an internal network, a development stack, structured logs, a `/health` check, configurable ports, and support for a reverse proxy of your own.

Known limitations at release: assets could not be moved between scopes, the global asset manager permission had no admin control, branding had no upload screen, a campaign could not be imported without its tokens, there was no built-in log rotation, the sheet of a fourth game system was unfinished, and accessibility had not been audited.
