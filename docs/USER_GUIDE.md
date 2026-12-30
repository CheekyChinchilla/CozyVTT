<!-- This file holds material under the ORC License, beside CozyVTT's own text under the AGPL-3.0. -->
<!-- See GAME_CONTENT_NOTICES.md for the notice and credits. -->

# CozyVTT User Guide

Welcome to CozyVTT — your cozy, self-hosted virtual tabletop for adventuring with friends. Whether you're rolling dice across a dungeon crawl or weaving stories through the astral plane, CozyVTT keeps everyone at the same table, no matter where they are.

This guide covers everything you need to get started, from the setup wizard to advanced session features.

---

## Table of Contents

1. [Getting Started](#getting-started)
2. [The Dashboard](#the-dashboard)
3. [Campaign Management](#campaign-management)
4. [Character Management](#character-management)
5. [The Asset Library](#the-asset-library)
6. [Documents](#documents)
7. [Running Sessions](#running-sessions)
8. [Advanced Features](#advanced-features)
9. [Your Profile](#your-profile)
10. [Credits](#credits)
11. [Troubleshooting & FAQ](#troubleshooting--faq)

---

## Getting Started

### First-Time Setup (Admin Only)

When you first navigate to your CozyVTT instance, you'll be greeted by the **Setup Wizard** — a short four-step process that creates the administrator account and configures the platform. Nobody else has an account until it is done, so run it before you share the address with anyone.

*Screenshot pending — Setup wizard welcome screen.*

**Step 1 — Welcome**
Read the brief intro and click **Next** to begin. The whole process takes about two minutes.

**Step 2 — Admin Account**
Create the administrator account. This is the most powerful account on the platform — keep these credentials safe!

- **Setup token** — Proves you run this server, so a stranger who finds a new instance first cannot make themselves its administrator. The backend prints it in its log when it starts: on the server, `docker compose logs backend | grep "setup token"` shows it. If you set `SETUP_TOKEN` in `.env`, enter that value instead. See [Complete the setup wizard](DEPLOYMENT.md#4-complete-the-setup-wizard)
- **Display Name** — What other users will see (1 to 50 characters)
- **Email Address** — Your login email address
- **Password** — Must be at least 12 characters with an uppercase letter, a lowercase letter, a number and a special character: one of `! @ # $ % ^ & * ( ) _ + - = [ ] { } ; ' : " \ | , . < > / ?` (a space, `~` or an accented letter does not count)
- **Confirm Password** — The same password again
- A live password strength meter gives you instant feedback as you type. It shows **Good** or **Strong** only for a password that meets every rule above, so a password it calls **Weak** or **Fair** will be refused

*Screenshot pending — Admin account creation form with password strength indicator.*

**Step 3 — System Configuration**
Give your instance its identity:

- **Instance Name** — Appears in the browser tab and in every email the instance sends (e.g., "The Mossy Lantern"). You can change it later under **Admin Panel → Settings**.
- **Enable Public Registration** — Tick it to let new users register themselves. For private groups, leave it unticked and create accounts manually from the Admin Panel

Earlier versions also asked for a **Timezone** here and showed it under **Admin Panel → Settings**. Nothing ever used it, so it has been removed; times are shown in each person's own browser time zone, as they always were. 1.8.0 removes the stored value; one other than UTC is kept in a line of the activity log.

*Screenshot pending — System configuration step.*

**Step 4 — Review**
Double-check everything, then click **Complete Setup**. If anything looks wrong, use the **Back** button to correct it.

Once setup is complete, you'll be logged in as the administrator and taken to your dashboard.

---

### Logging In

Navigate to your CozyVTT URL and enter your email and password. If Multi-Factor Authentication (MFA) is enabled on your account, you'll be prompted for your authenticator code after entering your password. If you opened a link to a page, such as a campaign, while signed out, signing in takes you on to that page.

**Too many wrong passwords locks sign-in for a while.** There are two limits. A correct password never counts towards either, so signing in normally cannot lock you out.

| Limit | What the sign-in page says | When it lifts |
|---|---|---|
| Five wrong passwords in 15 minutes from one internet address, such as everyone on your home network (a password reset link that does not work counts too) | "Too many authentication attempts, please try again later" | 15 minutes after the oldest of the five |
| Ten wrong passwords in an hour for your account, from every device together | "Too many failed sign-ins for this account, please try again later" | An hour after the oldest of the ten, or at once when you get a new password: set it with the **Forgot password?** link (if your instance sends email), or ask an administrator for a temporary one. An administrator can also clear the lock, and your password stays as it was |

If you connect over IPv6, your internet provider usually gives your home or office a whole block of addresses, and the first limit counts all of them as one, as it counts everyone behind one IPv4 address.

Only two passwords from one internet address are checked at the same moment. A third person on that address pressing **Sign In** in the same second sees "Too many password checks from your address at once. Please try again in a moment." Trying again a moment later works, and it counts towards neither limit.

When the second limit locks an account, the Admin Panel's **Activity** tab gets a line naming the account and the address the last wrong password came from (see [The activity log](#the-activity-log-admins)).

**Clearing a sign-in lock (admins).** In the **Users** tab of the Admin Panel, a locked account shows **Locked until** and the time the lock ends by itself. The lock counts wrong passwords, and on an account with two-factor sign-in wrong codes too (five in fifteen minutes); the time shown is whichever ends later. **Clear lock** on that row asks you to confirm, then lets the account sign in at once with its usual password, and writes a line to the **Activity** tab. If the owner did not make those attempts, someone may be guessing the password, so consider resetting it as well. The locks are kept in the backend's memory, so restarting it also clears them, and the list shows a lock as it stood when the tab was opened: **Refresh** reads it again. The same goes for the password you confirm when changing your password, your email address or deleting your account, or making, regenerating or widening an API key: ten wrong ones in fifteen minutes between them, and each says "Too many wrong passwords, please try again later".

**How long a sign-in lasts.** Tick **Remember me** on the sign-in page to stay signed in between visits. Without it, a sign-in ends after an hour with no activity; with it, after 30 days with no activity. Those are the usual lengths; the person who runs your instance can change them. A campaign page that is open counts as activity, and so does a character sheet with unsaved changes, so neither drops you in the middle of a game. Whichever you choose, **a sign-in lasts at most 30 days**, however much you use it. Your administrator can change both lengths. When the 30 days run out you are taken to the sign-in page, which says "Your sign-in has reached its 30-day limit. Sign in again." Signing in again takes you back to the page you were on.

*GIF pending — Login flow with MFA step.*

**Forgot your password?** If your instance has email configured, use the **Forgot password?** link on the sign-in page; it opens a page headed **Forgot your password?**. Otherwise contact your platform administrator, who can email you a reset link or generate a temporary password from the Admin Panel. On an instance that cannot send email, the page the link opens says "Password reset by email is not available" and offers no form. If the page says "Your request could not be completed, so no email was sent", try again in a few minutes. Only the newest link works: asking for another one cancels the one before, and each link can be used once. Asking again within five minutes sends nothing new, and the link you already have keeps working; if it has not arrived after five minutes, ask again.

**Signing in through your identity provider.** If your administrator has set one up, the sign-in page has a button saying **Sign in with your provider** or words your administrator chose. It takes you to the provider's own sign-in page and back, signed in. Your administrator may have set the sign-in page to go straight to the provider; add `?autoLaunch=0` to its address to see CozyVTT's page anyway. If the provider does not let you in, the sign-in page says why in one sentence, such as "Your sign-in provider is not connected to an account here."; [Your Sign-in Provider](#your-sign-in-provider) explains connecting an account you already have. **Sign Out** in CozyVTT does not sign you out at the provider, so on a shared computer sign out there too, or the next person to press the button signs in as you. For administrators, [Signing In Through an Identity Provider](OPENID_CONNECT.md) explains the setup.

**First time signing in?** An account someone else created for you always ends its first sign-in with you choosing your own password. Until you do, the temporary password you were given won't open anything else — so nobody, including the admin who created the account, keeps a way in.

---

### User Accounts

CozyVTT has two platform-level roles:

| Role | What they can do |
|------|-----------------|
| **Admin** | Manage the entire platform: users, settings, backups, and global assets |
| **User** | Create campaigns (as game master, or GM), join campaigns (as player), manage characters |

Your role badge is visible on your profile page.

**Never signed in (admins).** In the **Users** tab of the Admin Panel, the **Last Login** column shows when each account last signed in. An account whose owner has not signed in yet, such as one you invited or created, shows **Never signed in** there instead. On an instance with email set up, such a row also has an **Invite** button, which emails a fresh invitation link and cancels any link sent before. An account your sign-in provider made has no password to set, so its row has no **Invite** button. Running the setup wizard counts as signing in, and so does registering when it signs the person in straight away; an account that had to wait for an administrator's approval counts from its first sign-in. Once the owner has signed in, the button goes away and **Send Reset Link** is the way to help them.

### API keys

An API key lets a script or another tool use CozyVTT as you, such as a dice bot for your group chat that reads your characters, or a tool that sets up maps. API keys are off until an administrator turns on **Allow API Keys** in the Admin Panel's **Settings** tab. Then administrators can make keys, and anyone else can once an administrator has turned **API Keys** on for their account.

**Where to find them.** Open **Profile** (click your avatar at the top right) and look in its **Security** section, under **Two-Factor Authentication**. **API Keys** appears there only while keys are allowed both on the server (**Allow API Keys**) and for your account: always for an administrator, and for anyone else once an administrator has turned on the **API Keys** badge beside their account in **Users**. If an administrator allows them while your Profile page is open, reload the page to see the section.

**New key** asks for your current password, a name, how long it lasts (90 days unless you choose otherwise) and what it may reach: each area at **No access**, **Read** or **Read & write**. **Everything** gives every area at least that level, except **Administration**; an area added in a later version is part of it only when that version's notes say so; the **Administration** areas are given one by one, and only to **Read**: a key cannot change settings, make or delete backups, delete orphaned files or delete accounts. A key never does more than your account can. Outside the **Administration** areas a key acts as your account without the administrator role, even when you are an administrator: it cannot reach other people's accounts or campaigns. It does keep the permissions an administrator has given your account, **Global Assets** and template editing, including ones given after the key was made, so a key on an account allowed to edit shared character sheets can change or delete them.

The key is shown once, when you make it. Copy it then and keep it secret; CozyVTT keeps only a fingerprint of it, so it cannot show it again. The keyboard starts on **Copy**, and **Done** does nothing in the first moment, so a second press of **Enter** cannot close it. Until you click **Done**, you are asked before you leave the page or reload it. If you lose it, **Regenerate** gives the same key a new secret and the old one stops working at once; it asks for your password too. Editing a key asks for your password only to give it more access or a later expiry. **Revoke** ends a key for good. The list shows each key's first characters, when it was last used and when it expires.

A key cannot sign in, join a live table, or change your password, email address or two-factor settings. It cannot delete a campaign or hand it to another GM either; you sign in for those. A key keeps working after you sign out or change your password, so if you think someone else has got into your account, revoke your keys as well.

A key reaches the same routes CozyVTT's own pages use. They are not a public API: they can change in any release, so a tool built on them is unsupported and may need changing after an upgrade. [API changes](api-changes/README.md) lists what each release changes for such tools.

If an administrator takes API keys away from your account, its keys stop working at once, and **API Keys** still lists them so you can revoke them. Making, changing, regenerating and revoking a key each write a line to the activity log, naming the key and its first characters, never the key itself.

**For admins.** In the **Users** tab of the Admin Panel, the **API Keys** badge beside an account gives it keys or takes them away; taking them away stops its keys at once. Giving an account **Global Assets** or template editing gives its existing keys that power too. In the **Settings** tab, **Allow API Keys** turns keys off for everyone, and **API keys on this instance** lists every account's keys, with **Revoke** for each, also while keys are off: if a key leaks, turn keys off, revoke it, then turn them on again. A key can never download a backup. Revoking someone else's key is written to the activity log. Backups keep the keys, so restoring one brings its keys back as they were: a key revoked since works again and one made since is gone. After a restore, look through **API keys on this instance** and revoke any key that should not be working.

### The activity log (admins)

The **Activity** tab of the Admin Panel, headed **Platform Activity** and reloaded with its **Refresh** button, has four lists: **Currently Online** (the accounts with a live sign-in, with each one's role, last login and when its sign-in expires), **Recent Admin Actions** (the newest 100 lines of the admins' activity log), **Recent Registrations** (the 50 newest accounts) and **Recent Game Sessions** (the 20 most recent). The rest of this section is about the activity log. A line is written each time an administrator:

- creates, invites, approves or deletes an account;
- makes someone an administrator, or takes the role away;
- grants or takes away **Global Assets**, template editing or **API Keys**;
- changes someone else's email address, display name, avatar or bio (the line says the bio changed and keeps none of its text);
- resets someone's password or two-factor authentication, or sends them a reset link or an invitation;
- clears an account's sign-in lock;
- changes the instance's settings or default theme (only the settings whose value changed are listed, and saving without changing anything writes no line);
- makes, deletes or restores a backup, or deletes leftover files;
- imports, updates, restores, enables, disables or removes a game system package (see [Game systems](#game-systems-admins));
- moves someone else's personal file into a campaign or to **Global** (the line names the file, its owner and where it went);
- sends a test email from the **Settings** tab.

The instance writes lines of its own too, such as an account locked after too many wrong passwords, a line each time anyone makes, changes, regenerates or revokes a personal API key (see [API keys](#api-keys)), and a warning naming the address when one sends 20 wrong API keys within 15 minutes. Each line of **Recent Admin Actions** shows:

| Column | What it shows |
|---|---|
| **Time** | How long ago it happened |
| **Level** | INFO, or WARNING for the more serious actions, such as deleting an account or changing someone's email address |
| **By** | The administrator who acted, by display name and email address. **The instance** for a line the instance wrote itself |
| **Action** | What was done, naming the account it was done to by its email address. Under a change to an account or to the settings, **What changed** opens a list of each value before and after, except a bio, which shows only **Bio: changed**. Lines about the settings written by earlier versions list every setting that was sent, with its new value only |

**What the log keeps, and for how long.** Lines are kept for as long as the instance exists: nothing removes them, and there is no control to clear them. A line names the account it was about by its email address, and deleting that account leaves the line as it is. **By** is looked up each time the tab opens, so if the administrator's own account is deleted later, their lines stay and **By** shows **Deleted account**. **What a line stores about an account change:** the email address, display name and avatar address before and after, and whether Global Assets, template editing and API Keys were granted or taken away. For a bio it stores only that the bio changed: none of the old or new text is kept, so nothing a person wrote about themselves stays in the log. Lines written by earlier versions of CozyVTT still hold the bio text they stored; they are not rewritten. The log is part of every backup.

### Game systems (admins)

The **Game Systems** tab of the Admin Panel lists every game system on the instance, and installs more from *game system packages*: files that each describe a game system's character sheet, its starting sheets and its rolls. CozyVTT ships no packages. How to write one is in [Game System Packages](GAME_SYSTEM_PACKAGES.md), which the tab links to as **How to write a game system package**. To try the tab out, the project's `Examples/` folder has an example package, a character on it and a newer version of it; [Try it](GAME_SYSTEM_PACKAGES.md#try-it) walks through them. You are responsible for having the right to use a package you install.

**The list.** The three game systems CozyVTT comes with come first, marked **Part of CozyVTT**. They have no buttons: they cannot be changed or removed. Each installed package follows, with its **Id** (small text you can select, to quote in a report or an issue), its **Version**, **Authors** and **Licence**, whether it is **Enabled** or **Disabled**, and how many **Campaigns**, **Characters**, **Templates** and **Creatures** are on it. **Refresh** reads the list again.

**Importing a package.**

1. Under **Import a game system**, click **Choose File** and pick the package's `.json` file, or a campaign archive (`.cozyvtt`) exported from a campaign on the game system, which carries a copy of its package. Its name appears beside the buttons.
2. Click **Preview**. For a campaign archive, the archive is sent to the server first, which takes the package out of it and reads nothing else of it; an archive can be up to 500 MB, so this can take a while on a slow connection. The server reads the package and installs nothing. If it can read it, you see the package's name, id, version, authors, licence and description, its starting sheets, and its blank sheet as it will look to players, with the parts for the GM shown too. If it cannot, you see "CozyVTT cannot read this file as a game system package:" and each problem it found (at most 50), as the place in the file and what is wrong there: the section and part by their titles and ids, such as "Makings (makings) › Grit (grit) › default", with the path under it, or for a file that is not JSON the line and column of its first mistake ([Reading a refusal](GAME_SYSTEM_PACKAGES.md#reading-a-refusal) explains both). Fix the file, then choose it again and preview it.
3. Click **Import**. The package joins the list, enabled. GMs can choose it for a new campaign straight away, and players can make characters on it.

**Import** sends the package as it was when you clicked **Preview**. If you edit the file afterwards, choose it again. If a game system with the file's id is installed already, the preview says so and offers no **Import**: use **Update** on that package's row. A file larger than 1 MB is not read in full: the server answers it with the problem "The file is larger than 1 MB, the most a package can be."

**A GM's campaign archive.** A campaign on a game system package can be imported only where that package is installed and enabled. A GM who imports one here without it sees *This campaign is for the game system package "harbour-tales", version 1.0.0, which is not installed on this server or is disabled, so nothing was imported. An administrator can install it from this archive in the Admin Panel's Game Systems tab, or enable it there.*, and nothing is imported. The **Import Campaign** window warns them as soon as they choose the archive, above the campaign's name, with *Importing will be refused: this campaign is for the game system package "harbour-tales", version 1.0.0, which is not installed on this server or is disabled.* and the same sentence about the administrator, and they can still press **Import Campaign**. Choose their archive under **Import a game system** as above, or **Enable** the package if it is disabled; the GM can then import the archive again. An archive from another version of a package you have installed imports on your version: see [Campaigns on an installed game system](GM_GUIDE.md#campaigns-on-an-installed-game-system) in the GM Guide. A GM's import never installs or changes a package.

**Disable and Enable.** **Disable** stops a package being offered for anything new: a new campaign, a new character outside a campaign, or a new character template. Everything already on it works as before: its campaigns, characters and templates open and save as usual, and a new character can still be made in a campaign that is on it. **Enable** offers it again.

**Updating a package.** A new version of a package keeps its id and has a higher version number.

1. Click **Update** on the package's row, then **Choose File** and pick the new version's `.json` file, or a campaign archive carrying it.
2. Click **Preview**. You see the new version as for an import, and under "Installed: version 1.0.0. This file: version 1.1.0." what it changes for the sheets already stored, one line for each part, by the label the sheet shows and in plain words, with what happens to the values players and GMs have written there: "Motto becomes a long text; what players wrote stays.", "Luck now takes whole numbers from 0 to 20; values outside that or with a fraction move to Values no longer on the sheet.", "The row Haggle is removed from Trades; what characters hold in it moves to Values no longer on the sheet." Parts taken away or changed come first, then parts that are now for the GM alone or shown to players, then parts that take more than they did, then parts added. A part takes more when it gets a choice, a column that holds values, a row of a table or a wider range of numbers, such as "The row Swim is added to Trades; values kept in Values no longer on the sheet that fit come back." A new condition is not listed, as it changes nothing stored. Where two parts share a label, the line says which group each is in. Changes to labels and to the order of things are not listed, as they change nothing stored. Below that, how many characters and character templates have values moved or brought back, such as "On 3 characters and 1 character template, values move to Values no longer on the sheet." Where the new version changes what a creature holds, its lines come under **On creatures**, say that what does not fit is written into their notes, and are followed by how many creatures, token templates and tokens use the package's stat blocks and on how many values go into their notes, such as "2 creatures and 5 tokens use this game system's stat blocks."
3. Read the notice above **Update**: an update changes what characters and creatures hold, and it cannot be undone except by restoring a backup. Make one first in the Backups tab; **Open Backups** goes there (the file you chose is not kept, so choose it again afterwards).
4. Click **Update**. You should see "Game system updated" with the same list, and the row shows the new version.

If the file is of another game system, the preview says "This file is a different game system", names both ids, and offers no **Update**. A file that is the package already installed changes nothing.

| What the new version does | What happens |
|---|---|
| Takes away or changes a part that characters' and character templates' sheets hold values in | The update goes through. Each value the new version has no place for moves to **Values no longer on the sheet** at the foot of that character's or template's sheet, with a line at the top of the sheet that links to it ([The sheet of an installed game system](PLAYER_GUIDE.md#the-sheet-of-an-installed-game-system)), and its field starts empty; every other value stays as it was. A value comes back if a later version gives its part back and the field is still empty. [A new version of a package](GAME_SYSTEM_PACKAGES.md#a-new-version-of-a-package) lists each kind of change |
| Lets everyone read a part that only the GM reads now | The update goes through. Each value a character holds in that part moves to **Values no longer on the sheet** as one only the GM sees, since a GM may have written there, and the part starts empty for everyone; the value never comes back into it by itself. The preview says so on that part's line |
| Makes a part the GM's alone | The update goes through, and the part keeps its values: from then on only the GM sees them |
| Takes away or changes a part a creature holds values in, while creatures in a Creature Library, token templates or tokens on a map, in any campaign, have the package's stat blocks | The update goes through. On each of them, the values the new version takes stay; each value it has no place for is written into the creature's notes, under a line naming both versions and the day, under the name the old version gave it, and past the notes into further traits ("Values (part 2)" and on), and its field starts empty. A GM editing one of them at that moment has their change refused and the creature read again, with what they typed listed to copy back. The preview shows them under **On creatures**. [A new version of a package with creatures](GAME_SYSTEM_PACKAGES.md#a-new-version-of-a-package-with-creatures) lists each kind of change |
| Anything else: labels, the order of things, formulas, rolls, new parts | The update goes through and no stored value changes |

**Restoring the previous version.** Once a package has been updated, its row has **Restore version** followed by the version the last update replaced, such as **Restore version 1.0.0**.

1. Click **Restore version 1.0.0**. The server works out what putting that version back would change, as for an update, and installs nothing: you see the parts it adds, takes away and changes, the parts that take more again (a choice, a column, a row or a range of numbers the earlier version had), how many characters and character templates have values brought back from **Values no longer on the sheet** (or moved there), and whether the server would refuse it, with the same rules as an update: going back to a version where a part the GM alone reads now was open moves its values there too, as the GM's.
2. Read the notice above **Restore**: a restore changes what characters and creatures hold, and it cannot be undone except by restoring a backup. **Open Backups** goes to the Backups tab to make one.
3. Click **Restore**. You should see "Game system restored" and "Version 1.0.0 is installed now.", and the row's version goes back to 1.0.0.

A restore is an update back to that version: values that left the sheets in the update come back into their fields where they are still empty. Values the update wrote into creatures' notes do not: a creature's parts come back empty, its notes keep the values, and a GM copies back the ones they want. The restore's preview says so. The version you restored from becomes the one the row offers, so pressing **Restore version** again goes forward again. Only the version the last update replaced is kept, so you can go back one step at a time.

**A package the server cannot read.** A package installed by a later version of CozyVTT, after going back to an earlier one, or changed in the database by hand, may be one this version cannot read. The server log then says "An installed game system could not be loaded" when it starts, and the package's characters and templates show nothing to anyone but their GM until you update or remove it. Both work: an update's preview says the file cannot be compared with what is installed, and each value the new version has no place for moves to **Values no longer on the sheet** under the name the sheet stores it by, or, on a creature, token template or token, into its notes under that name. Unless the installed package plainly shows a value's part was open to everyone, the value is treated as the GM's: it moves there as one only the GM sees, even where the new version has a field for it that everyone reads. A removal's window says how it converts (below).

**Removing a package.** **Remove** first asks the server what is on the package. To stop a package being chosen without removing it, disable it instead.

- **Nothing on it:** **Remove** asks once, then deletes the package from the server. Its file can be imported again later.
- **Something on it:** nothing is deleted. Everything on the package is converted to what CozyVTT keeps without a game system, in one step that either finishes or changes nothing: its campaigns go on with no game system, its characters and character templates become Flexible sheets holding every value, and its creatures, token templates and tokens keep their values in their notes. What a sheet kept for the GM alone goes to a note of the GM of the character's campaign, which only that GM reads; on a character in no campaign, or on a template, there is no GM to keep it, and it is deleted. A sheet holding more than a Flexible sheet can first has its choices written by their short ids, with each label once in a section called **Choices**. Only if it still does not fit does it keep what fits, the rest going to another note of the campaign's GM, or, for a character in no campaign or a template, onto further sheets named after it ("(rest of the sheet, part 2)" and on) for its owner or author. Further templates are seen by everyone in the template list. Nothing is cut. [When a package is removed](GAME_SYSTEM_PACKAGES.md#when-a-package-is-removed) says what each part of a sheet becomes, and [A game system your administrator removed](GM_GUIDE.md#a-game-system-your-administrator-removed) what GMs see.

To remove a package something is on:

1. Click **Remove** on its row. A window opens saying what happens to each kind of thing on the package: campaigns, characters, character templates, creatures, token templates and tokens, how many values only the GM can read go into GM notes and how many are deleted, and how many creatures hold more than their notes and traits can (so this line is almost never shown). A kind there is none of is left out, so the window lists only what is on this package. Where a character or template holds more than a Flexible sheet can, a line says how many, and where the rest of each goes; further lines say how many personal notes the removal writes for GMs, and how many further characters and templates it makes. Where the package cannot be read, the window says so: each value is then kept under the name the sheet stores it by, and every value of a character in a campaign goes to a note of the campaign's GM, since which were the GM's alone cannot be told. On a character in no campaign or a template, a value whose part the installed package does not plainly show as open is deleted, as values only the GM can read are there, and counted with them. The window also says that importing the package again later does not turn the Flexible sheets back into the game system's sheets, or give the campaigns and creatures their game system back.
2. Download a backup first: the window says so, and **Open Backups** takes you to the Admin Panel's **Backups** tab, where **Create Backup** makes one to download (see [Database Backups](DEPLOYMENT.md#via-the-admin-panel)). A removal cannot be undone, and a backup is the only way back. Restoring a backup takes the whole server back to when the backup was made, so anything done on it since is lost too.
3. Back on **Game Systems**, click **Remove** again, and type the package's id, as the window shows it, in the box. **Remove** in the window is offered only once the id matches, and a line beside it says so while it is off.
4. Click **Remove**. You should see "Game system removed, and what was on it converted", and the package leaves the list. Tables open on its campaigns follow at once.

No single sheet holds a removal back.

**Messages you may see.** Each one is the server's, and in every case nothing was changed:

| Message | What it means |
|---|---|
| *Another game system package of yours is still being read. Try again when it has finished.* | You sent a file while another of yours was still being read. Wait a moment and try again |
| *The file is larger than 1 MB, the most a package can be.* (a problem with the whole file) | A package is at most 1 MB |
| *This campaign archive carries no game system package. Only an archive exported from a campaign on an installed game system package has one.* | The archive is of a campaign on one of the game systems CozyVTT comes with, or on none, or was exported by a version of CozyVTT that did not put the package in. Ask for the package's own file |
| *The game system package in this archive is larger than 1 MB, the most a package can be.* | The archive's copy of the package is larger than any package may be, so it was not read. It may be damaged, or not a CozyVTT export |
| *A game system with this id is already installed. Update it instead.* | It was installed after your preview. Use **Update** on the package's row, which the list now shows |
| *This file is a different game system: its id is not the one being updated. Nothing was changed.* | A file of another package was sent to be the update. The tab's preview says so first and offers no **Update**, so you meet this only from a script |
| *This update would move values from characters or character templates on this game system into their values no longer on the sheet, and some of them already keep as many there as a sheet can. Nothing was changed.* | A sheet keeps at most 1 MB of values no longer on the sheet, and this update would take some past it. It happens only after many versions that each took large texts from the sheets. Under the message, and in the preview, are how many characters and character templates hold it back and up to 20 of them: each one's kind, name and id, and a character's owner by display name and email address. Keep the parts in the new version that those sheets would lose, or ask the owners of the characters listed, or their GMs, and whoever edits the templates listed, to discard values they no longer need with **Discard** under **Values no longer on the sheet**, which makes room |
| *Bringing the characters, character templates and creatures on this game system to this version took longer than the server allows. Nothing was changed.* | The server has 40 seconds to bring every sheet and creature on the package to the new version, enough for about 30,000 characters and character templates on an ordinary machine; 5,000 tokens take under a second. It ran out of time, and nothing was changed. Under the message are the accounts holding the most on the package, up to 10, each with how many characters and templates and how much they take. Ask them to trim or delete what they no longer need, or delete an account in **Users**, then try again. Trying again when fewer people are playing helps only when the server was busy |
| *This is the package already installed. Nothing was changed.* | The file under **Update** is the one installed |
| *This game system has no earlier version to restore. Nothing was changed.* | The package has not been updated since it was imported. You meet this only from a script: the row offers no **Restore version** then |
| *The earlier version kept for this game system cannot be read, so it cannot be restored. Nothing was changed.* | The version the last update replaced was written for a version of CozyVTT whose package format this one does not read. Update with its file instead |
| *Something on this game system is being saved right now. Nothing was changed. Try again in a moment.* | Something on the package was being saved, or the server had no time for the change. An update, a restore or a removal also says this when a sheet or map it needs stayed in use by someone else for more than 5 seconds. Try again in a moment |
| *This game system is in use. Nothing was removed. To convert everything on it and remove it, send its id as confirmId.* | Something was put on the package after you clicked **Remove** on a package nothing was on. Under the message is what is on it now; click **Remove** again |
| *Working out what this would change for the characters, character templates and creatures on this game system took longer than the server allows. Nothing was changed.* | The preview of an update or a restore goes through every sheet and creature on the package, and has 40 seconds for it, as the update itself has. The update would run out of time too; see the next message, and the list of accounts below it |
| *Counting what is on this game system took longer than the server allows.* | **Remove** could not count what is on the package in time. Under the message are the accounts holding the most on it, as for an update. Try again when the server is less busy, or once they have trimmed what they hold |
| *The id given to confirm the removal is not this game system's id. Nothing was removed.* | The id sent to confirm was not the package's. The window offers **Remove** only once the id matches, so you meet this only from a script |
| *Converting what is on this game system took longer than the server allows. Nothing was changed.* | The conversion is given 40 seconds. Under the message are the accounts holding the most on the package, as for an update. Try again when the server is less busy, or once they have trimmed what they hold |
| *Failed to remove the game system. Nothing was changed.* | Something went wrong on the server; its log says what. The removal is one step, so nothing on the package was converted |

Each import, update, restore, enable, disable and removal is written to the [activity log](#the-activity-log-admins).

### Campaign Roles

Within a campaign you have one of three roles. Whoever creates a campaign is its game master (GM), and everyone the GM invites joins as a player:

| Role | What they can do |
|------|-----------------|
| **GM** | Everything: maps, tokens, fog and lighting, the initiative order, inviting and removing members |
| **Player** | Move the tokens they control, roll dice, chat and whisper, draw on the map while the GM allows it, keep notes, and read and edit their own characters. They can leave the campaign with **Leave Campaign**, in the **Campaign Info** panel ([Leaving a campaign](PLAYER_GUIDE.md#leaving-a-campaign)) |
| **Spectator** | Watch the map, follow and write in the chat, whispers included, and ping the map; they keep private notes and dice macros of their own, but cannot roll dice or initiative, move or edit tokens, draw on the map, or edit a character sheet, even their own, while they are a spectator. They can still add one of their characters to the campaign's roster, take one out of it, or delete one of their own characters, and leave the campaign as a player can. The GM makes someone a spectator, or a player again, on the **Members** tab of **Campaign Settings** ([Changing a member's role](GM_GUIDE.md#changing-a-members-role)) |

---

## The Dashboard

After logging in, the **Dashboard** is your home base. From here you can see everything happening across your campaigns at a glance.

*Screenshot pending — Full dashboard view.*

### What's on the Dashboard

The page lists, from the top, what you are most likely to come for.

**Pending Invitations** — If a GM has invited you to a campaign, a banner appears first, above everything else on the page. You can accept (and choose which of your characters to bring) or decline.

*Screenshot pending — Pending invitation banner.*

**Your Campaigns** — A grid of campaign cards, next. Each card shows the campaign name, description, your role, and the current session status. Click any campaign card to jump right in.

*Screenshot pending — Campaign card grid with status indicators.*

**Your Characters**, **Asset Library**, **Documents** and **Character Templates** — each section has a button that takes you to that page in one click. They come after your invitations and campaigns, so on a phone you do not scroll past them to reach a campaign.

**Notes From Campaigns You Have Left** — Shown only if you left a campaign, or a GM removed you from one, in which you kept personal notes or saved rolls. **Open** beside a campaign shows each note and your saved rolls, and **Download** in the window it opens saves them all as one Markdown file. They cannot be changed here. If the campaign is deleted, they are deleted with it.

**Quick Stats** — A summary row at the foot of the page showing how many campaigns you're running, how many you're playing in, and how many are currently active.

### Creating a New Campaign

Click **Create Campaign** on the dashboard to open the campaign creation form.

*GIF pending — Creating a new campaign.*

Fill in:
- **Campaign Name** — Required. Keep it evocative!
- **Description** — Optional, but players will see this when they're invited
- **Game System** — What ruleset you'll be playing under

Click **Create Campaign** and you're in. You'll be taken straight to the campaign page.

---

## Campaign Management

### Campaign Page Overview

The campaign page is your command center during play. On a computer, or a tablet held sideways, it's a three-column workspace (on a phone it has a layout of its own; see [The campaign page on a phone or tablet](#the-campaign-page-on-a-phone-or-tablet)):

*Screenshot pending — Full campaign page layout with labeled panels.*

- **Left Sidebar** — Campaign info, the campaign roster, and (for GMs) the token roster
- **Center Canvas** — The battle map where tokens live and adventures happen
- **Right Sidebar** — a tabbed panel with **Chat**, **Dice**, **Initiative**, **Notes** and **Session** (vibe, session controls and past sessions); a badge on the Chat tab shows unread messages while you're on another tab. When the panel is too narrow for every name, the tabs other than the open one show only their icon; point at one to see its name

You can **drag the dividers** between the columns to resize them, and collapse the side columns entirely to give the map more room. On a touch screen, such as a tablet held sideways, a divider takes your finger anywhere in a strip 44 pixels wide around it, so you need not hit the thin line itself. A menu or a picker open over that strip takes your tap itself. Your layout and last-used tab are remembered per browser. The **header bar** across the top contains navigation, connection status, and GM controls.

**In a window narrower than 1,024 pixels**, such as a phone, most tablets held upright, or a laptop with two windows side by side, the page uses its compact layout, described in the next section.

**On a tablet** in landscape, 1,024 pixels wide or more, the table opens as on a computer and works by touch: slide a token with your finger, tap a token for its details, press and hold a token, a door, a character or a combatant for its menu, and pinch to zoom (see [On a touch screen](PLAYER_GUIDE.md#on-a-touch-screen)). The page is as tall as the browser shows it, so on a phone or a tablet its bottom stays above the browser's toolbar.

### The campaign page on a phone or tablet

On a phone, on most tablets held upright and in a browser window narrower than 1,024 pixels, the campaign page shows the map across the whole screen, with a one-line header above it and a bar of buttons along the bottom. Nothing is left out: every panel and tool of the three-column layout is one or two taps away. The layout starts below 64 times the browser's text size, which is 1,024 pixels at the usual 16 and 1,280 at Chrome's **Large**. Every button, list and box on the map and in its sheets is at least 44 by 44 pixels.

*Screenshot pending — The campaign page on a phone, with the Chat sheet open.*

The header holds **Back to the dashboard** (the arrow), the campaign's name and the session's state (**Live**, **Paused** or **Inactive**). If the connection to the server drops, its state shows there too until it is back.

The bar along the bottom:

| Button | What it opens |
|---|---|
| **Map** | Closes whatever is open over the map |
| **Chat** | The chat. A number on the button counts messages that arrived while the chat was closed |
| **Dice** | The dice roller |
| **Initiative** | The initiative tracker |
| **Party** | The campaign's info, the roster and, for the GM, the **Token Roster** |
| **More** | **Notes**, **Session** (the vibe, the session controls and past sessions), **Documents** and **Shortcuts**; for the GM, every tool of the header's toolbar: **Map Library**, **Token Manager**, **Creature Library**, **Token Templates**, **Spirit Layer**, **Atmosphere** and **Campaign Settings**; and **Owner Settings** for the campaign's owner when someone else is the GM |

Each opens as a sheet that rises over the map. **Chat**, **Dice**, **Initiative** and **Party** open at half the screen's height, so the map above stays in view and you can still pinch, pan and tap it. Tap the bar at the top of a sheet, or drag it up, to make the sheet full height, and tap or drag it down again to make it half. To close a sheet, tap its **✕**, tap its button again or **Map**, drag it down by the bar at its top, press **Esc**, or use the phone's **Back**. **Back** also closes a window opened over the map, such as a tool from **More** or a character sheet opened from a token, and a character editor with changes not yet saved asks **Discard Changes?** first. Tapping another button switches to its sheet. **Notes**, **Session** and **More** open at full height.

In the **Chat** sheet **To**, the message box and **Send** share one line (the box grows to four lines as you type, with **To** and **Send** at its foot), and each message is one block that starts with its sender and time, with the text running on after them, so several short messages show at once. Whispers, the GM's messages, system messages and a message marked **Not sent** keep their colours and icons. The count of messages shown, **Load More** and, for the GM, **Clear old join and leave messages** are at the top of the chat: scroll up to reach them.

In the **Dice** sheet each roll takes two lines, or more for a long roll or description, as it does on a computer, so several show at once: who rolled it, what for and when, then the expression and the dice it threw, with the total beside them in large type. A roll with more dice than fit on its line takes more lines, so every die and the count of successes show. What a roll is for moves onto the lines below the name when it does not fit beside it, up to three of them, so the name and the secret mark stay whole. A die that advantage or disadvantage dropped is struck through, a die that a roll counting successes did not count is dimmed, a critical or a fumble is coloured and named, and a secret roll is marked **🔒 Secret**. The sheet's own heading names the panel, so the roll list starts at its top. Under the list the seven dice share one row, **d20** first, and **Roll** and **More** sit beside the expression. Everything else is under **More**: **Adv**, **Dis**, **4d6kh3**, your saved rolls and **Saved**, **Character** and **Purpose**, **Secret Roll**, **Clear all fields**, the eye (show or hide secret rolls, once the list holds one) and, for the GM, the bin (**Clear**). While it is closed, **More** counts how many of **Character**, **Purpose** and **Secret Roll** the next roll still carries. The roll list is the sheet's one scroll area: the controls under it stay put.

The map's toolbar is one row at its top: **Zoom Out**, the zoom, **Zoom In**, **Ping**, **Draw** and **More**. That **More** opens **Map controls**: **Fit to Screen**, the grid and its colour, the **Ruler**, the **AoE Shape**, and for the GM **Mapmaker** on a map they can paint, **Show tools** (the **Fog of War**, **Walls** and **Lights** panels) and the spirit tokens. **Draw** and **Mapmaker** open their tools in a strip across the bottom of the map, with the map above it to draw or paint on; while Mapmaker is on, **Ping** and **Draw** leave the toolbar. The drawing and painting tools sit in a row that scrolls sideways; an end of the row with more past it fades out under an arrow. A token's details show at the bottom of the map when you tap it. On a phone the **AoE Shape** panel lies across the map under the toolbar; with the phone turned sideways it stands at the left, and a token's details beside it. The arrow at its right folds it to its row of shapes, so more of the map shows, and opens it again.

Menus open as a list from the bottom of the screen: press and hold a token, a door, a character in the roster or a combatant in the initiative tracker. Tap an item, or **Cancel**.

**A GM preparing a map** the table is not on sees a banner across the top of the map naming the map on their screen and the one the table is on, with **Back to the table**, **Bring everyone here** and **What reaches the table?** (on a phone on its side, **Back**, **Bring everyone** and an info button). The phone's **Back** goes back to the table. Players see nothing of it (see [Preparing a map while the table plays](GM_GUIDE.md#preparing-a-map-while-the-table-plays) in the GM Guide).

**A phone on its side** has no room for the bar, so its buttons move into the header, and sheets open from the right at the map's full height. A token's, a door's and a character's menu open from the right too, with **Cancel** at the foot.

**On a tablet** the sheets and the bar are at most 672 pixels wide, in the middle of the screen. Turning a tablet between upright and sideways switches between this layout and the three columns without losing anything: a message you were typing, a token you were carrying, the zoom, **Preview Player View** and any window you had open stay as they were.

**In a narrow browser window on a computer** the compact layout works with the mouse and the keyboard: click where you would tap, and the keys work as on the three-column page; **Esc** also closes the open sheet. Make the window 1,024 pixels wide or more for the three columns.

**A phone with a notch or a home indicator** keeps the page clear of them, upright and on its side. The on-screen keyboard never covers what you type: on Android the page makes room for it, and on an iPhone an open sheet, such as the chat, rises to stand on it.

### Adding CozyVTT to your home screen

CozyVTT can sit on a phone's or a tablet's home screen like an app: it opens full screen, without the browser's address bar, at your dashboard. It is the same CozyVTT, from your server; nothing is installed or kept offline.

**The option is in your browser's own menu, not inside CozyVTT.** CozyVTT has no button for it, because each browser adds a site to the home screen in its own way.

**On an iPhone or an iPad, in Safari:**

1. Open your CozyVTT in Safari and sign in.
2. Tap **Share** (the square with an arrow pointing up), at the foot of the screen on an iPhone or at the top on an iPad.
3. Scroll down the list that opens and tap **Add to Home Screen**. If it is not there, tap **Edit Actions…** at the very end of the list and add it.
4. Tap **Add**.

You should see the CozyVTT icon on your home screen. Tapping it opens your dashboard full screen.

**On an iPhone or an iPad, in Chrome:**

1. Open your CozyVTT in Chrome and sign in.
2. Tap **Share** in the address bar (the square with an arrow pointing up).
3. Tap **Add to Home Screen**, then **Add**.

**On Android, in Chrome:**

1. Open your CozyVTT in Chrome and sign in.
2. Tap **⋮** (top right), then **Install app** or **Add to Home screen**.
3. Tap **Install** or **Add**.

You should see the CozyVTT icon on your home screen or in your app list.

**Full screen on Android needs `https://`.** Chrome installs CozyVTT as an app, opening full screen, only from an address that starts with `https://`. Over plain `http://` it offers **Add to Home screen** in place of **Install app**, and the icon then opens CozyVTT in an ordinary browser tab with the address bar showing. To get the full-screen app, serve CozyVTT over HTTPS, as [SSL/TLS with Let's Encrypt](DEPLOYMENT.md#ssltls-with-lets-encrypt) in the deployment guide describes, or through a tunnel that gives it an `https://` address.

Other browsers have the same option in their own menu, often named **Add to Home screen** or **Install**.

---

### Adding Maps

Maps are the battlegrounds, taverns, and dungeons your players will explore. Before a session, upload your map images to the **Asset Library** (see [The Asset Library](#the-asset-library)), then add them to your campaign, or draw a map in CozyVTT.

As the GM, click **Map Library** (the map icon) in the campaign header.

*Screenshot pending — Map Library panel.*

From here you can:
- **Create Map** from an uploaded image in your asset library, or one you upload there with **Upload New**, which goes to your **Personal** library unless you choose **Campaign** (see [Adding Maps to Your Campaign](GM_GUIDE.md#adding-maps-to-your-campaign)), where a picture with squares or hexes printed on it can have the grid lined up with them (see [Lining the grid up with your picture](GM_GUIDE.md#lining-the-grid-up-with-your-picture)); **Draw a map** in the same window, which starts a blank map of the size and colour you choose (see [Drawing a map](GM_GUIDE.md#drawing-a-map)); or **Import UVTT** from a mapping tool
- **Set Active** to switch to a different map — this updates the view for all connected players immediately
- **Open to prepare** to open a map on your own screen only, while the table stays where it is (see [Preparing a map while the table plays](GM_GUIDE.md#preparing-a-map-while-the-table-plays))
- **Edit** a map's settings, export it, or delete it

*GIF pending — Switching the active map mid-session.*

### Managing Campaign Settings

Click **Campaign Settings** (the gear icon) in the campaign header. Here you can update the campaign name, description, and other properties, among them **Players may draw** on the **General** tab, which lets players draw on the map and is on until you turn it off (see [Drawing on the map](GM_GUIDE.md#drawing-on-the-map)).

### Managing Your Roster

Players join your campaign by accepting an invitation. Once they're in, they appear in the **Campaign Roster** on the left sidebar. You can see all current members and their characters, with the hit points of each (see [The Campaign Roster](GM_GUIDE.md#the-campaign-roster)).

To invite someone:
1. Click **Invite Player** in the left sidebar, or on the **Members** tab of **Campaign Settings**
2. Type at least 2 letters of their display name in **Search by display name**, or the whole name if it is one letter long, and pick them from the people who match (they need an account first). See [Inviting Players](GM_GUIDE.md#inviting-players)
3. They'll see a pending invitation on their dashboard

**Handing the campaign to someone else.** A campaign has one GM, and that seat
can be passed to another member — useful when you are handing off to a co-GM or
stepping back from a game that carries on without you. It does not change who
*owns* the campaign, so if you created it you can still delete it and can take
the seat back later. See
[Handing the game to someone else](GM_GUIDE.md#handing-the-game-to-someone-else).

---

### Tokens

Tokens represent characters, monsters, NPCs, and objects on the map.

**Placing tokens:** Open the **Token Manager** (the crossed-swords icon in the header) to add, configure, and manage all tokens in your campaign. GMs can also place tokens directly from the **Creature Library** (see [GM Guide](GM_GUIDE.md#the-creature-library)).

*Screenshot pending — Token Manager panel.*

Each token has:
- **Name** — Displayed on hover
- **Image** — Choose from your asset library (TOKEN type assets), or leave blank for a colored-letter placeholder
- **Type** — Player, NPC / Creature, or Object
- **HP** — Hit points, which players see only for their own token or once the GM turns on the token's HP bar
- **Size**: How many squares, or hexes on a hex map, the token is across (default 1×1). The GM can change it later in **Edit Token**
- **Display Mode** — **Pog** (circular), **Top-Down** (overhead art), or **Full-Art** (full rectangular image)
- **Disposition** — Hostile (red), Friendly (teal), or Neutral (amber) — affects a creature's placeholder color and ring
- **Conditions** — Two-letter amber badges in the lower half of the token for status effects (**PO**isoned, **ST**unned, and so on; a game system your administrator installed gives codes of its own, up to four characters). Those with no room on the token are counted in a grey **+N** badge. Hover any token, or tap it on a touch screen, to read its conditions in full
- **Layer** — The material plane or the spirit layer; a spirit-layer token is seen only by players in the spirit realm
- **Darkvision** — How far it sees without light, in grid squares
- **Hidden** or **Obscured** — Hidden tokens are not sent to players at all; an obscured one shows only as a grey shape with a question mark
- **Stat Block** — NPC tokens can carry a stat block with AC, HP, speed, attacks, and abilities

A token's HP bar and badges lie over the pictures of the tokens beside it. On a hex map, where large tokens fit into each other, each one's bar and badges draw in so that the other's stay clear. A token standing on another covers what is under it, and players see nothing at all of a token under a **Full-Art** picture as large as it or larger. That is not a way to keep a creature secret: see [Managing Token Visibility](GM_GUIDE.md#managing-token-visibility).

**Colored-letter placeholders:** Tokens without an assigned image display a colored circle with the first letter of their name. Player tokens are blue; for creatures the color reflects the disposition, and objects are grey.

**Moving tokens:** During a session, click a token to pick it up, move the pointer to where it should go, and click that square to put it down. On a map with no grid it goes down exactly where you click. On a hex map it goes to the hex you click. Letting go of the mouse button does not put it down, so there is no need to hold it. Right-click, press **Esc**, or move the pointer off the map, to put the token back where it was. Everyone connected sees the movement as it happens.

**Selecting and the keyboard:** Clicking a token also selects it, marked with a dashed light-blue ring, and the keyboard then acts on it: the arrow keys move it a square (five with **Shift**), **,** and **.** step to the previous or next token you can act on, and **Enter** opens its menu. **D** opens the menu of the nearest door. Press **?** on the map for every key, or see [Keyboard Shortcuts](PLAYER_GUIDE.md#keyboard-shortcuts).

**Turning tokens:** Right-click a token and choose **Rotate Left** or **Rotate Right** to turn it 45 degrees, to show which way it faces, or select it and press **[** or **]**. The GM can turn any token at any time, and set an exact angle in **Edit Token**; a player can turn the tokens they control whenever they can move them, which is at any time except while the session is paused or has ended.

*GIF pending — Picking up a token and putting it down across the map.*

---

## Character Management

### Your Character Library

The **Characters** page (**Manage** beside **Your Characters** on the dashboard) shows all the characters you own across every campaign and game system.

*Screenshot pending — Characters page grid view.*

From here you can:
- **Create a new character**
- **Click a character** to read its sheet — **Edit** is on the sheet when you want to change something
- From a card's menu (**⋮**): **Edit Character** directly, skipping the reading step; **Copy/Duplicate** it (great for variants or backup sheets); **Assign to Campaign** (**Reassign Campaign** once it is in one), which is also where you unassign it if they've hung up their boots; **Export as JSON** (for backups or sharing); or **Delete Character** (with a confirmation prompt — we know how precious they are)
- **Import** a character from a JSON file

One account can have up to 1,000 characters, copies included. Past that, creating, copying or importing another says so; deleting one you no longer need makes room. A copy's name is the original's with " (Copy)" added, shortened if needed so the whole name stays within 200 characters.

**Character files of an installed game system.** The file of a character on a game system your administrator installed also names that game system's package: its id, and the version and copy installed on your server. Importing it works like this:

| The server you import on | What happens |
|---|---|
| Has the same version and copy of the package | The character is imported as usual. |
| Has another version, or another copy of the same version | The preview says so in a line above the character, such as *This file was exported with version 1.0.0 of its game system, and this server has version 1.1.0.* You can still import it. Every value this server's version has no place for (a field it took away, a number outside what a field now takes, a choice it no longer offers, a table's row or column it took away) is kept under **Values no longer on the sheet** at the foot of the new sheet, under its field's name (or its id where this version has no such field) and the version the file names, and the window says how many before it closes. Nothing is left out and nothing stops the import. A value of a part kept for the GM is kept there only when the campaign's GM imports the character into that campaign, and never on a template. |
| Does not have the package, or has it disabled | Nothing is imported. The message names the package's id and the file's version, such as *This character is for the game system package "harbour-tales", version 1.2.0, which is not installed on this server or is disabled.* Ask your administrator to install or enable it, then import the file again. |

A file you wrote yourself may name the package's id alone; it is imported if the server has that package installed and enabled. When you choose any file of an installed game system, the window first asks the server which game systems it has; if that fails, it says *Could not check this server's game systems. Try again.* and imports nothing. Files of the three game systems CozyVTT comes with, and of a character with no system, are written and read as before.

### Creating a Character

Click **Create Character** to open the character creation dialog. Choose your **Game System** first — this determines which character sheet you'll fill out.

The game systems are the three CozyVTT comes with, then any your administrator installed and enabled, by name. Choosing a **Campaign** in the dialog sets the game system to the campaign's. A game system's starting sheets are offered under **Character Template**, the blank sheet first; an installed game system's are listed once they have loaded, and if they cannot be loaded the dialog says so and creates nothing. See [Step 1: Start a New Character](PLAYER_GUIDE.md#step-1-start-a-new-character).

If an administrator updated the game system while the character was being made, nothing is saved and the dialog shows "This game system was updated while your change was being saved. Nothing was saved. Try again." Press **Create Character** again. The same message can answer **Copy/Duplicate**, **Use** on a template, and publishing a template.

*Screenshot pending — New character dialog with game system selector.*

Give the character a name and click **Create Character**. The dialog closes, **Character created successfully!** appears, and the new character is added to your Characters page. Choose **Edit Character** from its card's menu (**⋮**) to fill in the sheet in the **Character Editor**.

### The Character Editor

The Character Editor is where you fill in every detail about your character — stats, skills, equipment, backstory, the works. What you see here depends on your game system. On a screen less than 640 pixels wide, or less than 500 pixels tall such as a phone turned sideways, a sheet and its editor take the whole screen.

*Screenshot pending — Character editor with 5E sheet open.*

An ability score on a 5E or Fantasy d20 sheet goes from 1 to 30. Leaving its box puts a score outside that back within it, and the 5E editor says so under the box as you type.

Click **Save** to save your progress. A timestamp in the header shows when your character was last saved. If you try to leave with changes you haven't saved, you'll be asked to confirm first — that covers **Cancel**, the back arrow, your browser's Back and closing or reloading the browser tab. With nothing changed, **Cancel** goes straight back to the sheet to read. After a save, leaving is silent. Anything you type while a save is still going through stays in the editor, which then stays open with it, counted as unsaved, until you press **Save** again.

**If a save is refused because a box is too long, a list has too many entries or a number is out of range**, a message starting "Not saved." names the first five boxes at fault and what is wrong with each, such as `Backstory can be at most 100,000 characters` or `Strength modifier can be at most 10`, and says how many more there are. Nothing you typed is lost; the editor stays open. Shorten or remove what the message names, then press **Save** again. A sheet saved before a limit existed still opens as it was; the limit is checked the next time you save. This works the same in the editor that opens over a character sheet on the Characters page or at the table.

**The 5E editor checks a sheet before saving it.** If **Race** or **Class** is empty, maximum hit points or **Armor Class** is below 1, an attack, item or spell you typed in has no name, a hit die has no class, or the spell save DC or passive Perception would be below 1, nothing is saved. A red box above the sheet lists what to fix, the editor opens the tab the first one is on, and a note under each box says what is wrong; it goes as soon as you change that box. The boxes also stop at what a sheet stores when you leave them: **Armor Class** and maximum hit points at 1, a custom skill's **Other** at -30 to +30, and the **Other bonus** of the spell save DC and of passive Perception where either would reach 1; the text boxes stop at the length a sheet stores. An attack holds at most 20 properties. A sheet stored with more than 20 spell slots of a level, or an initiative, passive Perception or spellcasting bonus outside -30 to +30, opens with that number brought within range and a note above the sheet naming each one, such as "level 3 spell slots (24 to 20)"; saving keeps the new values.

**The Fantasy d20 and Horror d100 editors check names before saving.** If a Fantasy d20 sheet's ancestry, heritage or class is empty, or a strike, lore, spell, ritual, item or feat has no name, or a Horror d100 sheet's profession or era is empty, one of its seven characteristics has no number, or a weapon or a piece of armor has no name, nothing is saved. A red box above the sheet lists what to fill in, and the editor opens the tab the first one is on.

**An older sheet can hold an entry with no name.** Its sheet shows it, such as **Unnamed feature**, with its text. The server takes a sheet only once such an entry has a name, so the red box says which one it is as soon as you open the editor. Each line in that box names the tab its box is on, and pressing it goes there. Name the entry or remove it, then press **Save**.

**If the character changed while you were editing it**, for example your GM took hit points at the table or you saved it from another window, your save is refused so that it cannot put the old values back. Nothing you typed is lost. The editor stays open and a box headed **This character has changed** lists your changes, already put onto the newest version of the character. Press **Save my changes** to save them, or **Keep editing** to go back to the editor without saving anything. If you changed something that was also changed in the newer version, it is listed under **Changed in both places** with both values; pick the one to keep for each, and **Save my changes** becomes available. On the sheet of an installed game system that your administrator updated meanwhile, the box appears even if nothing else changed and says the game system was updated, and a value you typed into a field the new version took away is listed under **No longer on the sheet**, in full, and is not saved: copy it if you want to keep it. The page then loads the new version, on the Characters page as at the table, so your next save goes through. If your administrator removed the game system meanwhile, which turns its characters into Flexible sheets, a box headed **This sheet's game system has changed** says so and nothing is saved: copy anything you want to keep, then close the editor and open the character again. This works the same in the editor that opens over a character sheet on the Characters page or at the table.

**Lists on a sheet stop at 500 entries.** On a 5E, Fantasy d20 or Horror d100 sheet that covers inventory or possessions, attacks, strikes or weapons, spells, cantrips, features, feats and the other lists, and the boxes that take a list, such as languages, senses and possessions; the traits of one Fantasy d20 strike stop at 50, a 5E sheet's **Your Own Skills** at 30, and the **Other Damage Rolls** of one 5E attack at 10, while a Horror d100 sheet's Firearm specialties run to 503 and its **Own Skills** to 504, so that a character converted from before 1.7.0 keeps every one it had. At 500 the **+ Add** button is greyed out and a note under it says the list is full; remove an entry to add another. The Cantrips box and the boxes that take a list stop taking entries at the limit. On a Fantasy d20 sheet an item bonus is from -30 to +30 and a spell rank has at most 20 slots, no more of them used than there are; the boxes correct a number outside that when you leave them, and lowering a rank's total brings its used count down with it. A sheet saved with more entries opens with all of them, and cannot be saved until the list is shortened; the message after **Save** names the list.

While a sheet has changes you haven't saved, you stay signed in however long you take. **If you are signed out anyway**, for example because your computer slept for over an hour or your password was changed on another device, your changes are not lost. Pressing **Save** shows "You've been signed out" above the sheet and keeps everything you typed. Click **Sign in in a new tab**, sign in there, come back to the editor and press **Save** again. This works the same in the editor that opens over a character sheet on the Characters page or at the table.

You can also click **Export** in the editor header at any time to download a JSON backup copy.

### Character Templates

A template is a starter sheet somebody has already filled in and shared. If you're new to a system — or your GM has prepared something for you — starting from one saves you a blank page.

Open **Character Templates** from the dashboard. Every template on the instance is listed; filter by game system (the three CozyVTT comes with, any your administrator installed and enabled, and Flexible), search by name, or tick **Only mine** to see just your own.

**Using one.** Click **Use** on any template. That creates a character that belongs entirely to you — you can rename it and change anything you like, and the original template is untouched. Whoever published it has no control over your character.

**Publishing one.** There are four ways:

- **New Template** on the templates page, which starts from a blank sheet for the system you pick. A game system your administrator installed is offered while it is enabled
- **Save as Template** in the character editor, which publishes the sheet you're looking at. The character's picture goes with it only if it is a global asset; a picture you uploaded yourself is left out, and a message says so (see the note on template images below). A sheet of a game system your administrator has disabled cannot be saved as a template: the window says so and **Publish Template** stays greyed out
- while creating a character, if you want to keep the character and share it at the same time
- **Import** on the templates page, which publishes a character JSON file as a template

Templates you publish are visible to everyone on your instance, so a template never keeps the player's name, and a Horror d100 character's GM's Notes, like the GM-only parts of an installed game system's sheet, are left out. You can edit or delete your own at any time while you have an account; if you delete your account, they stay in the library for everyone, no longer linked to you. One account can publish up to 500 templates; past that, publishing another says so, and deleting one you no longer need makes room.

**Editing one.** The pencil on one of your templates opens **Edit Template**, with the name and description at the top and the sheet below. **Save Details** saves the name and description and closes the dialog; the sheet's own **Save** saves the sheet, and the dialog stays open showing it. If the name, the description or the sheet has changes you haven't saved, closing the dialog asks first, and with changes to the sheet **Save Details** keeps it open so you can save them. The template's sheet has no token picture box, because a template's picture has to be a global asset (see the note below).

If someone else saved the template while you had it open, such as a template editor tidying it, your save is refused so that it cannot put the older version back. For the sheet, a box headed **This template has changed** lists your changes, already put onto the newest version, and works as it does for a character (see [The Character Editor](#the-character-editor)): **Save my changes** saves them, **Keep editing** goes back without saving. The same goes for a template's game system updated or removed while you had it open. For **Save Details**, if the other person changed the name or description too, a message under the name says what it is now called, and pressing **Save Details** again saves yours in its place; otherwise yours is saved straight away.

**Importing from another instance.** The **Import** button accepts any character JSON — one you exported from this instance, one you wrote yourself, or one exported from a *different* CozyVTT server. That last case is the useful one: export a character from wherever you built it, bring the file to a new instance, and publish it there for that group to copy. Character exports and templates hold the same thing — a sheet plus a game system — so no conversion is involved. You'll see a preview before anything is published, and you can set the name and description at that point. A file made for a game system this instance doesn't have is refused when you choose it, with the message "This character is for a game system this CozyVTT does not have." A file naming a game system package is read as on the Characters page (see [Character files of an installed game system](#your-character-library)): if this server does not have that package installed and enabled, it is refused with the message naming the package, such as *This character is for the game system package "harbour-tales", which is not installed on this server or is disabled.*, and nothing is published.

> **A note on template images.** A template's picture has to be a **global** asset, because everyone who can see the template needs to be able to load it — a personal asset would show as broken for everyone but you. If you don't have permission to upload global assets, pick an existing global one or leave the image blank.

> **Template editors.** Admins can grant a user the **template editor** permission, which lets them tidy up or correct anyone's template. Nobody has it by default. If someone edits a template you published, that's why.

### Assigning a Character to a Campaign

A character has to belong to a campaign before it shows up in that campaign's roster. There are two ways:

- **When you create it** — pick the campaign in the new character dialog. The character joins the roster straight away.
- **Afterwards** — open a character card's menu on the Characters page, choose **Assign to Campaign** (**Reassign Campaign** for a character already in one), and pick the campaign.

You can only choose a campaign you are already a member of.

*GIF pending — Assigning a character to a campaign.*

Once assigned, that character becomes available as a token in the campaign, and the GM can see them in the campaign roster.

---

### Character Sheets by Game System

CozyVTT includes sheets for several popular game systems. Here's a quick overview of what each one covers:

Every box on a sheet has a length limit, far above what a sheet needs: a character's name can be up to 200 characters, notes, descriptions, backstories and features up to 100,000, the 5E proficiency boxes up to 2,000, a few short 5E boxes (a skill of your own's name, a further damage line, a hit die, a weapon property) up to 40 to 60, and any other box up to 1,000.

#### 5E (SRD 5.1)

Covers all the 5E essentials:

- Ability scores and modifiers
- Skills with proficiency tracking
- Hit points, armor class, and saving throws
- Skill and saving throw bonuses worked out from your scores, with an **Other** box beside each for anything else that adds to it
- Initiative, passive Perception, spell save DC and spell attack worked out for you, each with an **Other bonus** box that takes -30 to +30
- An **Advantage on initiative** box, for a character whose initiative rolls two d20s and keeps the higher ([Rolling Your Own Initiative](PLAYER_GUIDE.md#rolling-your-own-initiative))
- Spells, spell slots (up to 20 of each level), and spellcasting stats
- Equipment, weapons, and inventory
- Features, traits, and background info

*Screenshot pending — 5E character sheet.*

#### Fantasy d20 (ORC)

The action-economy tactician's dream:

- Attributes (STR, DEX, CON, INT, WIS, CHA) with ancestry, class, and item bonuses
- Skills with trained/expert/master/legendary proficiencies
- Class features, feats, and focus points: the pool holds 1 point with your first focus spell, up to 3 as you set it, and the points left stay within it
- Spells and spell slots, with the spell attack and spell DC worked out from one **Spellcasting proficiency** and each its own item bonus
- Class DC worked out from the **Key Attribute** your class names and its proficiency. A new sheet has none chosen: its Class DC reads 10, the proficiency is greyed out, and nothing is saved for it until you choose one
- Inventory with bulk tracking: ten light items make 1 Bulk, and you are encumbered only above 5 + Strength
- Ancestry, background, and heritage

*Screenshot pending — Fantasy d20 character sheet.*

#### Horror d100

For when the vibes turn from cozy to eldritch. The sheet follows the open d100 rules: its characteristics, what it works out from them, its skills and its terms are theirs, in CozyVTT's own words. It has five tabs:

- **Overview.**
  - Characteristics: STR, CON, SIZ, INT, POW, DEX and CHA, and EDU, which is optional (untick **Use EDU** in the editor to leave it out). Under each is the roll it gives at five times its value: Effort for STR, Stamina for CON, Idea for INT, Luck for POW, Agility for DEX, Charm for CHA and Knowledge for EDU. SIZ gives none.
  - Sanity: current, starting and maximum. Maximum Sanity is 100 less **Knowledge (Blasphemous Lore)**, and never above 99; when that skill rises, current Sanity comes down to the new maximum. The bar, and the word beside it (Stable, Shaken, Fragile or Breaking), show how much of the Sanity the character started with is left.
  - Derived attributes, worked out for you: maximum hit points (CON plus SIZ, halved and rounded up), the major wound level (half of that, rounded up), maximum power points (equal to POW), the damage modifier (from STR plus SIZ) and the experience bonus (half INT, rounded up). Changing a characteristic moves them, and keeps the damage you have taken and the power points you have spent.
  - Current hit points, which can go below 0, current power points, and MOV, which starts at 10 and is yours to change.
  - Four conditions to tick: Major Wound, Dying, Unconscious and Temporary Insanity.
- **Skills.** The rules' skills in their six categories (Combat, Communication, Manipulation, Mental, Perception and Physical), each with its base chance beside your value. A value can be anything from 0 up, below the base chance too. Each skill has an experience check to tick, except Status and Knowledge (Blasphemous Lore), which experience does not raise, and a notes button that opens a line for notes. Skills that come in specialties, such as Firearm, Knowledge, Language, Melee Weapon, Drive, Repair and Science, are added with the one add control under their category: choose the skill in its list and press **Add**. Firearm, Knowledge, Melee Weapon and Science list the rules' choices at their base chances (Firearm (Shotgun), 30%; Knowledge (Occult), 5%; Melee Weapon (Sword), 15%; Science (Physics), 1%) and **Other**, which adds one for you to name; the rest add a row to name. Perception has no such skills, so it has no add control. **Own Skills**, at the bottom, takes any skill the list lacks. Each added row has a name box and a remove button. Dodge starts at twice DEX, Gaming at INT plus POW and Language (Own) at five times INT (or EDU if higher); when you change one of those characteristics, the skill moves by the same amount as its base chance, so the points you put in stay.
- **Combat.** Weapons and armor. A weapon rolls at the sheet's value for the **Skill** it names, such as **Brawl** or **Firearm (Handgun)**, or at its own **Value** where the sheet has no such skill, and **Add Weapon** starts one as a fist: Brawl, `1D3+dm`, range Short. On a phone each weapon is a card of its own, with its figures under their names. In a weapon's damage, `+dm` rolls your damage modifier (`+DB`, as older sheets wrote it, does too). Each weapon has a line for notes. Each piece of armor has a name, an armor value and notes.
- **Possessions.** Wealth (a level such as Average or Affluent, cash, assets and notes), possessions, one to a line, and contacts.
- **Story.** Notes with titles of your own: **Add Note** adds one, and each can be renamed, moved up or down, and removed. Below them are distinctive features and spells, one to a line, and appearance.

The read-only sheet shows the same things, and at the table a click on a characteristic, a skill or a weapon rolls it. From the keyboard, press **Tab** until it is outlined and press **Enter** or **Space** (see [Rolling from your sheet](PLAYER_GUIDE.md#rolling-from-your-sheet)).

**GM's Notes**, on the Story tab, are for the GM alone: only the GM of the character's campaign can see or change them, so the character's player and the rest of the table never see them. They stay with the campaign: moving the character into another campaign, bringing it into one when you accept an invitation, or copying it, leaves them behind.

**A character made before version 1.7.0** was converted when your instance was upgraded, when the sheet was rebuilt on the open d100 rules. Each characteristic was divided by 5, with APP becoming CHA; hit points and power points were worked out again, keeping the damage taken and the points spent; maximum Sanity was worked out from Knowledge (Blasphemous Lore), and current Sanity came down to it where it was higher; every skill the rebuilt sheet lists kept its value under the skill it became (Locksmith under Fine Manipulation, Psychology under Insight, Natural World under Knowledge (Natural History)); Art/Craft, Charm, Intimidate and Survival went under **Own Skills** where you had used them (a value other than the starting one, a specialisation, a note or a tick) and otherwise left the sheet; the Luck score became the Luck roll at five times POW; MOV became 10; and each filled box of the old Backstory tab became a note on the Story tab, as did the character's talents, its long-term insanity tick and the notes under Luck. Nothing was thrown away: at the bottom of the Story tab, **Original values** lists what the character held before, every old skill value and the old Sanity numbers among them. It is shown to the character's owner and the campaign's GM, and cannot be changed. A value the rebuilt sheet had no place for, such as a specialisation typed on a skill that takes none, is listed there under **Kept as written**, exactly as it was typed; copy it to where it belongs, for example into a note on the Story tab. Most characters have nothing under that heading, and then it is not shown. Check the character over, and set any value you want different.

*Screenshot pending — Horror d100 character sheet.*

#### Flexible System

Running a homebrew game or a system that doesn't have a dedicated sheet? The **Flexible** sheet is a customizable, free-form character sheet where you define your own fields and sections. Perfect for rules-light games, narrative systems, or anything in between.

A Flexible sheet can hold up to 100 sections. A stats section holds up to 200 stats, a list or a table up to 1,000 rows, a table up to 50 columns, and a text section up to 100,000 characters.

To put the sections, or the entries of a list, in another order, drag them up or down. With a mouse you can take hold of one anywhere but in a text box; on a phone or a tablet, take hold of the grip, the six dots at its left, so that a swipe anywhere else scrolls the sheet. An entry of a list also has **Move up** and **Move down** buttons, which a keyboard reaches.

*Screenshot pending — Flexible character sheet.*

#### A game system your administrator installed

Your administrator can install game systems beyond the three above, from *game system packages*. A character of one has a sheet laid out by its game system, with its own sections, worked-out numbers and dice buttons: [The sheet of an installed game system](PLAYER_GUIDE.md#the-sheet-of-an-installed-game-system) in the Player Guide describes it, and **Values no longer on the sheet** at its foot. The line at the foot of the sheet names the game system, its version and its licence.

If your administrator removes the game system, your character becomes a Flexible sheet holding every value it held: numbers as stats, text as text, its lists and its tables. Worked-out numbers and dice buttons go, since they came from the game system, and what the sheet kept for the GM goes to the notes of the GM of the character's campaign (it is deleted for a character in no campaign). See [When a package is removed](GAME_SYSTEM_PACKAGES.md#when-a-package-is-removed).

#### Unsupported system

CozyVTT once held the start of a sheet for a fourth game system. It never offered that system in its lists, but a script could make campaigns, characters, templates and creatures for it. The upgrade to 1.7.0 keeps every one of them and gives each no game system:

- **A character or template** shows **Flexible** where its system is named, and opens as a Flexible sheet with no sections. What it held is still stored with it: saving the sheet keeps it, and for a character it is in the file **Export** writes.
- **A campaign** plays as any campaign with no system: it takes Flexible characters, and its creatures, rolls and initiative are those of a campaign with none.
- **A creature** stays in the Creature Library with no system.

Importing a campaign archive that names that system makes a campaign with no system and says so in the import window. A character file that names it is imported the same way: the window says *This file's game system is no longer supported, so the character is imported with none, as a Flexible sheet.*, and what the file held is stored with the character.

**Unsupported system** is what the app shows wherever it names a game system it does not know. The sheet of such a character opens as a Flexible sheet that you can read but not change, under the line *This character was made for a game system CozyVTT no longer supports. Its data is kept; you can export or delete it.* A template's opens the same way, under the line *This template was made for a game system CozyVTT no longer supports. Its data is kept; you can delete it.* Since 1.7.0 the server neither stores nor sends such a system, so you should meet neither unless a page was left open across an upgrade; reload it.

A character or template of a game system your administrator installed opens the same way, read-only, when its sheet cannot be drawn:

| The line over the sheet | What it means |
|---|---|
| *This character was made for a game system that is not installed on this server, or that the server could not load. Its data is kept; you can export or delete it.* (for a template: *...; you can delete it.*) | The server has no such game system to send, or could not read the one it has. Ask your administrator. |
| *The sheet of this character's game system, (its name), could not be loaded, so its data is shown as stored and cannot be changed here. Nothing has been changed.* The name is left out where your browser does not have it, such as for a game system your administrator has disabled. | Your browser did not get the game system, or could not read it. Press **Try again**, or reload the page later. |

---

## The Asset Library

The Asset Library is where all your campaign media lives — maps, token images, ambient audio, and avatar images.

*Screenshot pending — Asset Library grid view.*

### Asset Types

| Type | What it's for | Files it takes |
|------|--------------|----------------|
| **Map** | Battle maps, dungeon layouts, world maps | PNG, JPEG or WebP |
| **Token** | Character portraits, monster icons, object images | PNG, JPEG, WebP or GIF |
| **Audio** | Ambient soundscapes, background music | MP3, Ogg or WAV |
| **Avatar** | Your personal profile picture | PNG, JPEG or WebP |

A PNG that is animated is refused for now, for every kind of picture.

A map drawn in CozyVTT keeps its picture in the campaign's library too, named **Drawn map** and tagged `cozyvtt-drawn-map`, one for each drawn map: each save writes over it, and no earlier version is kept (see [Drawing a map](GM_GUIDE.md#drawing-a-map)).

A map, token or avatar picture can be at most 16,384 pixels wide and 16,384 pixels tall (a WebP at most 16,383, the most the format allows). An animated GIF or WebP also has limits, because every player's browser unpacks every frame of it:

| Limit for an animated picture | Map | Token or avatar |
|------|-----|-----------------|
| Frames | 1,000 | 1,000 |
| Pixels across all its frames (width × height × frames) | 200 million | 50 million |

For example, a token animation of 1,000 × 1,000 pixels can have up to 50 frames. A picture over a limit is refused, and the upload window says which limit and by how much; make it smaller, or give it fewer frames, in an image editor and upload it again. Pictures uploaded before these limits came in are kept as they are.

An Ogg sound file is taken whatever it was recorded in, Opus included. An Ogg file in FLAC or Speex uploaded before version 1.5.2 may not play; upload it again.

Rulebooks and handouts are not here. They have their own **Documents** section, described below, so a PDF never sits among your map thumbnails.

### Uploading Assets

Click **Upload Asset** to add a new asset. You'll choose:
- The file to upload
- A name for the asset, up to 200 characters (the file's own name is filled in for you)
- An optional description, up to 1,000 characters
- The **scope** — where this asset lives:
  - **Personal** — Only you can see and use it
  - **Campaign** — Shared with everyone in a specific campaign: one you run, or, for a token picture, one you play in. A map picture is the exception: its campaign's players and spectators see it only while a table they sit at is on a map using it, or in a document shared with the campaign, and it leaves their library when the table moves on, so a map the GM is preparing stays a surprise. A player who put such a picture in their own notes, or chose it as a character's picture, may stop seeing it there once the table leaves that map, and a browser that has shown it before can go on showing it from its cache
  - **Global** — Available platform-wide (Admin/Global Asset Manager only)
- Optional tags for easy filtering later: up to 50, each up to 50 characters

*GIF pending — Uploading a new map asset.*

### Finding Assets

Use the **search bar** to find assets across your whole library, by part of a name or by a whole tag. Filter by scope (Global, Personal, Campaign), type (Maps, Tokens, Audio, Avatars), and sort by date, name or size; the sort covers the whole library too. The library shows 24 assets at a time; once there are more, **Previous** and **Next** under the grid move between pages. The tag chips under the toolbar are the tags on the page on screen: click one to show only the assets on that page with that tag.

### Viewing and Managing Assets

Click any asset card to open its **detail panel** on the right, with its preview, description, tags and details. Tags cannot be changed after the upload. The panel also lets you move it to another library with **Move to…** and delete it, where you may: an asset you uploaded (one in a campaign's library while you are still in that campaign; if you do not run that campaign, only while nothing but your own characters, the tokens you control and your own documents use it, and otherwise it is the campaign's GM's to delete or move; just after an upgrade from a version before 1.6.0, deleting or moving one first checks up to 100 of the older documents of the campaign's other members for the pictures they show, and while some are left unchecked it is refused with a message saying so, for you to try again later; a document whose file is missing or cannot be read stays unchecked, and then only the campaign's GM can delete or move the asset), any asset in the library of a campaign you run as its GM, and any asset at all for a server admin. Only the person who uploaded an asset can move it to **Personal**, which is their own library. An avatar always stays in your personal library. Press **Escape**, click **Close** (the **×** at its top) or click outside the panel to close it.

**Deleting an asset asks first, and warns you if it is still in use.** The first question names the asset. If a map, a token, a character, a character template, a creature, a token template, a campaign's ambient sound or the sound of one of a campaign's times of day still uses it, or a text or Markdown document can show it (one that names it by its address, written by someone in the campaign who can see the picture, or by its uploader), nothing is deleted yet: a second window lists where it is used, and the file is removed only if you choose **Delete anyway**. A deleted file cannot be brought back, and everything in that list is left without its picture or sound. The list names what is in the campaigns you run, your own characters, documents and tokens, global documents and shared character templates. **Places you cannot see are not listed.** When something uses the file but nothing you can see does, the list says only "Somewhere you cannot see", never what or where: it may be a creature the GM is keeping from you, or something in a campaign you are not in. Documents work the same way from the Documents page. A note that shows a picture by its address is not checked. An administrator deleting a file from the **Assets** tab of the Admin Panel is asked the same two questions, and sees everything in the list by name, whoever's campaign it is in.

*Screenshot pending — Asset detail panel.*

### Files with no owner, and leftover files (admins)

Two kinds of file can end up reachable by administrators alone. Both are found on the **Assets** tab of the Admin Panel.

**Files with no owner.** When an account is deleted, its avatar and the personal files nothing uses are deleted with it, and the files it uploaded that a campaign still uses stay, with no owner. A personal file that only one campaign uses or shares becomes that campaign's own when the account was in that campaign, so its table goes on seeing it; one that several campaigns use, a campaign the account was not in, or something outside a campaign such as a character template, stays personal with no owner, and the **Activity** tab gets a line naming it. A campaign's own files that outlive their uploader and then their campaign end up the same way. Each time the backend starts, one line in the **Activity** tab names those no line has named before, such as the files a deletion had not reached when the backend was stopped. To list them, set the **Uploader** filter to **No Uploader (account deleted)**. Documents are listed only when the **Type** filter is set to **Document**. From there each one can be moved to Global or into a campaign, so people can use it again, or deleted.

**Leftover files.** These are files in the uploads folder that no asset names at all: for example a file that could not be removed when its asset was deleted, or one that a restored backup brought back although the restored database does not know it. Nothing in CozyVTT shows or uses them; they only take up disk space.

1. Under **Leftover Files**, press **Check for Leftover Files**. You see the list, each file's size and when it last changed, and the total. Checking deletes nothing. At most 5,000 files are listed at a time; once those are deleted, check again for the rest.
2. If you want them gone, press **Delete *N* Files** and confirm. Each file is checked again first and kept if an asset names it by then. You are told how many were deleted and how many were kept.

A file changed in the last hour is not listed, since an upload may still be finishing; the check tells you how many it left out, and checking again later lists them. A deleted file cannot be brought back without a backup of the uploads folder. Only the folders CozyVTT writes uploads to are looked at; anything else you keep in the uploads folder is left alone. Nothing is deleted while a backup is being restored: once it has finished, check again and delete what is listed then.

**How full the disk is.** CozyVTT does not limit how much one account uploads in total, so keep an eye on the disk. The **System Overview** on the Admin Panel's **Dashboard** tab shows, under **Storage**, how much space is free on the disk that holds the uploads. Once that disk is more than 80% full, a red warning at the top of the page says how full it is and what to do: delete files nobody needs from the **Assets** tab, delete old backups, or move the uploads folder to a larger disk (see [File Storage](DEPLOYMENT.md#file-storage)).

---

## Documents

Rulebooks, house rules, handouts: the things a table reads rather than looks at. **Documents** on your dashboard keeps them apart from maps and tokens, and lets you read them without leaving CozyVTT.

### What you can keep here

| Format | How it gets here | Editable later? |
|--------|------------------|-----------------|
| **PDF** | Upload | No, it is a file; upload a new one to replace it |
| **Plain text** (`.txt`) | Upload, or **Write one** | Yes, by whoever uploaded or wrote it (see [Editing](#editing)) |
| **Markdown** (`.md`) | Upload, or **Write one** | Yes, by whoever uploaded or wrote it (see [Editing](#editing)) |

Markdown documents render headings, lists, emphasis, tables, task lists and links. A single press of Enter starts a new line, the way it does in a chat message, so notes read the way you typed them.

The size limit is set by whoever runs your instance; the default is 50 MB, enough for most rulebook PDFs. Written documents are limited to about 900 KB of text, which is a very long document, and anything bigger is a file to upload.

### Who can read a document

This is decided by where you put it when you upload or write it:

| Scope | Who can read it |
|-------|-----------------|
| **Personal** | You alone, until a GM shares it with a campaign (see below). |
| **Campaign** | Every member of that campaign, immediately. Only the campaign's GM can put a document here. |
| **Global** | Everyone on the instance. Only an administrator or a global asset manager can put a document here. |

A GM can share their own documents, and Global ones, with their campaign from inside it, and stop sharing later. A document someone else shared with a table you play at is yours to read there, not to share on. Sharing does not copy the file; the campaign's members read the same document you have, and if you edit it they see the new text next time they open it.

### Reading

Click a document's name or its **Read** button to open it in a full-screen reader over whatever page you are on. **Open in a new tab** does what it says, for reading on a second screen while play continues. A PDF is shown by your browser's own PDF viewer. Firefox on a computer shows it inside the reader. Chrome, Edge, Safari and phone browsers will not show a PDF inside another page, so there the reader says so and offers **Open this PDF in a new tab** in its place. If a PDF does not appear in Firefox, use **Open this PDF in a new tab** above it, or **Open in a new tab** at the bottom of the reader.

### Editing

Open a text or Markdown document and press **Edit**. Who can edit a document is who can delete it, and **Edit** in the reader and the bin button on the **Documents** page show only for someone who can:

| Scope | Who can edit it |
|-------|-----------------|
| **Personal** | You, and an administrator. |
| **Campaign** | Whoever wrote or uploaded it while they are still in the campaign, the campaign's GM, and an administrator. Someone who leaves or is removed from the campaign can no longer edit what they put there. |
| **Global** | An administrator, and whoever wrote or uploaded it while they are still a global asset manager. |

What you type is saved exactly as typed, and replaces the old text all at once: a save the server cannot finish, because it was restarted for example, leaves the document as it was before. If a save is refused, your text stays in the box and the reason is shown. Closing the editor or the **New document** window with Escape, the X or Cancel asks first once there is something typed or changed, and so do your browser's Back and a reload. **Keep writing** or **Keep editing** takes you back to the text. Nothing is asked when there is nothing to lose.

### Safety

Uploads are checked rather than trusted. A PDF must really be a PDF, and a text or Markdown file must really be text; a program renamed to `.md` is refused. Documents are always shown as text or as a PDF, never as a web page, so a file that contains HTML or a script is displayed as-is and nothing in it can run. There is no need to avoid typing `<` or `>` in a document; they show as typed.

Pictures in a Markdown document or note only load from your own CozyVTT, and only a map, token or avatar picture from the asset library. An image that points at another website would make every reader's browser contact that site, revealing who opened the document, and one that points anywhere else on your CozyVTT would make every reader's browser ask for that page as them; instead its description (or *image not shown*, when it has none) is shown and nothing is fetched. To show a picture, upload it to your asset library as a map or token image and use its address, which looks like `/api/assets/maps/` or `/api/assets/tokens/` followed by a long id: for example `![The old mill](/api/assets/maps/bc5f19c0-158b-4330-a5cc-6133666a4fec)`. To find it, right-click the picture in the **Asset Library** and choose your browser's **Open image in new tab**: the address bar of the new tab shows it. For a handout, a GM uploads its picture with **Campaign** as the scope: a map picture in the campaign's library, in a handout the GM wrote or uploaded and shared with the campaign, shows to every member of that campaign, as long as its address is within the handout's first 1 MB. A picture in the GM's **Personal** library is not shown that way, and anywhere else, such as your own notes, a campaign's map picture shows to its players only while the table is on a map using it (see [Uploading Assets](#uploading-assets)).

Links in a document or note open in a new tab, so following one never takes you away from the table.

---

## Running Sessions

This section is primarily for players during an active session. For GM-specific features, see the [GM Guide](GM_GUIDE.md).

### Joining a Session

Navigate to your campaign from the dashboard and connect to the session. If the GM has started a session, you'll see a live status indicator in the header.

*GIF pending — Connecting to an active session.*

The campaign page reconnects by itself whenever the connection drops, however long it is gone, and your position is restored when you come back (see [I lost connection mid-session](#i-lost-connection-mid-session)).

### The Chat Panel

The **Chat** panel on the right sidebar is how everyone communicates during a session.

*Screenshot pending — Chat panel with example messages.*

Type your message in the input field and press **Enter** to send (**Shift+Enter** starts a new line). The box grows as you type, up to six lines on a computer and four on a phone, then scrolls, and shrinks back once the message is sent. Messages show your display name and a timestamp. System notices, such as a session starting, pausing or ending, are a small centred line, so people's messages stand out. A message can be up to 2,000 characters; the count appears under the box as you get close.

Your message shows as *sending…* until the server has it. If it doesn't get through (the connection dropped, or the GM's chat cooldown hasn't run out yet), it is marked **Not sent** with the reason. Click **Retry** to send it again, or **Discard** to remove it. If the first try did reach the server after all, retrying within ten minutes does not post it twice (a restart of the server in between forgets that it arrived).

While you are scrolled up reading earlier messages, new ones don't pull you down; a **Jump to newest** button appears at the bottom instead, and takes you to them. The **Dice** panel does the same for new rolls.

The chat holds the newest 400 messages. While you are at the newest message, the oldest leave the panel as new ones arrive, and **Load More**, at the top of the chat, brings back older messages 50 at a time. Nothing is deleted: the whole history stays on the server. The count beside the **Chat** heading says how many are shown. While you are scrolled up, the oldest leave only once the chat holds 800, and what **Load More** brought back stays until 400 more have arrived; a message marked **Not sent** stays until you retry or discard it.

#### Whispering to one person

A whisper is a message that only you and one other member of the campaign can see.

1. In the **To** list above the message box, choose the person. The GM has a group of their own at the top, **GM** (or **GM, not in session**). The other members in the session right now come next, under **In session**, and the rest under **Not in session**.
   You should see "Only you and Mara can see this." under the box (with their name in place of Mara's). When the person is the GM, the GM's shield shows beside it. The whole message area is tinted for as long as a whisper is chosen, so you can tell it from a message to the table.
2. Type your message and press **Enter**.
   It appears in the chat with a lock, **Whisper to Mara** and its own colour. Mara sees it with a lock and **Whisper from** your name.
3. Once the whisper is sent, the **To** list goes back to **Everyone**, so the next message is for the whole table. To go on whispering to the same person, choose them again, or start the message with `/w` and their name (below).

To whisper a single message without using the list, start it with `/w` (or `/whisper`) and the person's name, such as `/w Mara Meet me by the well`. A name with a space in it works as you would type it (`/w Mara Lee Over here`), and the start of a name is enough when it fits only one person. When one member's name is another's with a word added, such as Mara and Mara Lee, either name fits both of them, so nobody can choose a name that catches whispers meant for someone else. As you type, the line under the box names who the message will reach, whatever the **To** list says, so check it before you press **Enter**. If the name fits more than one person, or nobody, the line says so, and the message is not sent; choose the person in the **To** list instead.

**Two members with the same name** are never shown alike, since anyone can choose their own name:

| When | What is shown beside the name |
|---|---|
| Two members share a name | Their role, and a player's character: **Dana (GM)**, **Mara (Player, Nesk)**, **Mara (Player)**, **Ash (Spectator)** |
| That is still the same for two of them | The day each joined: **Mara (Player, joined 3 Oct)** |
| They joined on the same day | Their order of joining, the earlier first: **Mara (Player, joined 3 Oct, 1)**, **Mara (Player, joined 3 Oct, 2)** |

A name alone cannot make someone the GM: only the real GM is in the **GM** group and gets the shield under the box.

To reply to a whisper, click **Whisper from** (or **Whisper to**) on it: the **To** list switches to that person.

**Who can read a whisper:** you and the person you chose, and nobody else. The GM sees a whisper only when they are one of the two. Whispers stay in the chat history like other messages, so the two of you see them again after a refresh. They are stored on the server like all chat, so whoever runs the server can read them in its database and its backups.

If the person leaves the campaign, the **To** list keeps them and says they are no longer in the campaign, and a whisper to them is marked **Not sent**. **Retry** on a whisper that was not sent sends it to the same person again.

### Rolling Dice

The **Dice Roller** has its own **Dice** tab beside Chat. Each roll in its list takes two lines, or more for a long roll or description: who rolled it, what for and when, then the expression and the dice, with the total large beside them. What a roll is for stands beside the name when it fits, otherwise on the lines below, up to three of them; resting the pointer on a longer one shows the whole of it. A roll with more dice than fit on one line wraps them onto further lines, so none is hidden. In a roll that counts successes, such as `6d6>=5`, each die that counted is in bold and the others are dimmed, a die that counted twice shows **×2**, and the dice end with how many successes they made, such as "= 3 successes"; a screen reader says "not counted" after each die that did not count. A roll of no dice, such as `0d6`, says "no dice" where its dice would be. Click one of the seven dice under the list (**d20** first, then d4 to d100) to roll it, or type a custom expression and press **Enter** or **Roll**. **Adv**, **Dis**, **4d6kh3**, your saved rolls, **Saved** and **Secret Roll** sit in the row under the expression; **More** opens the **Character** and **Purpose** boxes.

*GIF pending — Rolling dice and seeing the result in the Dice panel.*

**Rolling from a character sheet.** On the campaign page your own character's sheet rolls at the table: click an ability, a saving throw, a skill, an attack or a weapon's damage. With the keyboard, press **Tab** until the stat is outlined and press **Enter** or **Space**; on an ability, a save, a skill or an attack of a 5E or Fantasy d20 sheet, **Shift+F10** or the menu key opens the roll menu a right-click opens. See [Rolling from your sheet](PLAYER_GUIDE.md#rolling-from-your-sheet).

**Saving a roll you use often.** Press **Saved**, in the row under the expression
(on a phone, under **More**), to keep a
named roll — a house rule, a homebrew subsystem, `4d6kh3` for rolling up a
character. It becomes a one-click button in that row. Saved rolls are private
to you and belong to the one campaign, and the same button is where you rename,
edit or delete them. Several can be open to edit at once, each with its own tick to save.

A saved roll can also keep a **Character** and a **Purpose** of its own, both
optional, up to 200 characters each. This is for a GM who saves a creature's
attack, say "Hobgoblin" and "Longsword attack", and does not want to retype the
name every time:

| When you press the saved roll's button | The roll is made as | The roll is for |
|---|---|---|
| The dice panel's **Character** box is empty | the saved roll's own character, or you under your own name if it has none | the saved roll's own purpose, or its name if it has none |
| The **Character** box has a name in it | the name in the box | the saved roll's own purpose, or its name if it has none |

The dice panel's own **Purpose** box is for rolls you type; a saved roll leaves
it alone.

The character is plain text, like the **Character** box: it is not linked to a
character sheet, so renaming or deleting a character changes nothing in your
saved rolls. To clear a saved roll's character or purpose, edit it under
**Saved**, empty the box and save. See the
[Player Guide](PLAYER_GUIDE.md#the-dice-roller) for the full description.

**Supported dice notation:**
- `d20` — Roll a single d20
- `2d6` — Roll two d6s and sum them
- `4d6kh3` — Roll four d6s and keep the highest three (great for ability score generation!)
- `1d20+5` — Roll a d20 and add 5
- `2d6-1` — Roll 2d6 and subtract 1
- `4d6dl1`: Roll four d6s and drop the lowest one
- `1d20*2`, `4d6/2`: multiply or divide; multiplication and division come first, and a fractional total is rounded down
- `6d6>=5`, `6d6<=2`: roll six d6s and count those showing 5 or more, or 2 or less
- `10d6=2,4,6x2`: roll ten d6s and count those showing 2, 4 or 6, each 6 counting twice

One roll can hold up to 100 dice in all (the [Player Guide](PLAYER_GUIDE.md#the-dice-roller) lists the other limits).

Dice results go to the **Dice** panel, where everyone can see them. It keeps a
running list of the latest 50 rolls, oldest at the top and newest at the
bottom, and it follows along as they come in unless you have scrolled up to read
something earlier. A roll of your own always brings you down to it. The list
survives a refresh.

**Secret rolls.** Tick **Secret Roll** (on a phone, under **More**) before rolling and the other players
never see it. Your GM does — deliberately, so they can settle an argument about
what was really rolled — and the checkbox says so. Your own secret rolls stay in
your list marked **🔒 Secret**, so you can look back at them; the **Secret**
button at the top of the panel (on a phone, the eye under **More**), which appears once the list holds a secret roll,
hides them from your own view if you would rather
keep the list to open rolls, which changes nothing for anyone else.

### Your Own Notes

The **Notes** tab is yours alone. Keep up to 200 for each campaign — a
plan for next session, what the party has worked out about the villain, a
running list of who owes whom money.

Notes are written in **Markdown**, so headings, lists, bold, quotes and links
all work, and the eye button switches to a laid-out preview. Pick between them
from the dropdown, and **+** starts a new one. They save themselves a moment
after you stop typing; the line underneath tells you whether everything is
saved. If you are signed out meanwhile, see [I was signed out while I was writing](#i-was-signed-out-while-i-was-writing).

**These are private.** Nobody else can read them — your GM included. That is
enforced by the server, not just hidden in the page. A single note can run to
100,000 characters, roughly fifty printed pages.

### Past Sessions

The **Session** tab has a **Past Sessions** list: every finished session,
newest first, with its date, how long you played, and whatever the GM wrote
about it when they ended it. It is the thing to read before the next game.

Everyone in the campaign sees the same list. A session the GM wrote nothing for
still appears, marked as having no notes.

### Moving Around the Map

The toolbar at the top left of the map holds the controls for your own view; point at a button to see its name. On a phone the toolbar has fewer buttons and the rest are under its **More** (see [The campaign page on a phone or tablet](#the-campaign-page-on-a-phone-or-tablet)). On a map too narrow for them in one row, such as a tablet's with both side panels open, the buttons wrap onto a second row, and the panels below the toolbar move down to make room. Nothing you do there changes anyone else's view, except a **Ping** and what you draw, which the whole table sees.

| Control | What it does |
|---|---|
| **Zoom Out**, **Zoom In** | Change the zoom, from 10% to 300%, keeping the middle of the map view where it is. A map too large to show whole at 10% goes further out, as far as **Fit to Screen** does. The current zoom is shown between them. The mouse wheel zooms too, towards the pointer, and on a touch screen so does pinching two fingers on the map, about your fingers |
| **Fit to Screen** | Shows the whole map in the space available, however large it is |
| **Toggle Grid** | Shows or hides the grid lines, which start shown. While they are shown, the **Grid Color** button beside it switches them between black and white. While the squares or hexes are under 4 pixels across on your screen, too small to tell their lines apart, the lines are left out until you zoom in: on a phone that can be a map of 100 squares shown whole. On a hex map they are also left out at a zoom where more than 30,000 of its hexes fit in the view at once. Neither button is there on a map the GM has set to have no grid |
| **Ruler**, **AoE Shape** | Measure a distance and lay a spell area over the map (see [Measuring and Spell Areas](PLAYER_GUIDE.md#measuring-and-spell-areas)) |
| **Ping** | The next click or tap on the map shows everyone that spot, as **Tab** does over the map (see [Pointing at the Map](PLAYER_GUIDE.md#pointing-at-the-map)). Click it again, or press **Esc**, to put it away without pinging. On a touch screen, two quick taps on empty ground ping too, while no tool is up |
| **Draw** | Opens the drawing tools: a pen, lines, arrows, rectangles, ellipses, polygons, text labels, an eraser and a laser pointer, in a colour and width you choose. The table sees what you draw as you draw it. The GM always has it; a player has it while the GM lets players draw, except while the session is paused or has ended; while they may not draw, it offers only the **Eraser** and **Clear mine**, and only while the map holds drawings of theirs; a spectator does not have it, and nobody has it on a map with no picture or one whose picture failed to load (see [Drawing and pointing](PLAYER_GUIDE.md#drawing-and-pointing) and, for the GM, [Drawing on the map](GM_GUIDE.md#drawing-on-the-map)) |
| **Mapmaker** | The GM's, on a map drawn in CozyVTT or one with no picture: paints the map's picture with brushes and textures, shapes, rooms that add their own walls, stamps, a fill bucket, text and more, on the GM's screen until **Save** makes it the map's picture (see [Drawing a map](GM_GUIDE.md#drawing-a-map)) |

To move the view, drag an empty part of the map; on a touch screen, drag it with one finger.

### Moving Your Token

When the GM has placed your character's token on the map, you can move it: **click** the token to pick it up, move the pointer to where you want it, and **click** that square to put it down. Right-click, press **Esc**, or move the pointer off the map, to put it back where it was.

Clicking the token also selects it. Then the arrow keys move it one square at a time, or five with **Shift**, and **[** and **]** turn it (see [Moving Your Token](PLAYER_GUIDE.md#moving-your-token) in the player guide).

On a touch screen, put your finger on the token, slide it to the square and lift; or tap the token, then tap the square. A token you have tapped stays in your hand, drawn faded on its own square with its hit-point bar, conditions and rings, while you move the map; to put it back, tap the square it came from. See [On a touch screen](PLAYER_GUIDE.md#on-a-touch-screen) in the player guide.

Some maps have no grid. There your token goes exactly where you put it, and an arrow key moves it as far as one square would be, 5 ft on most maps.

Some maps have hexes. There your token goes to the hex you click, and an arrow key moves it one hex.

*GIF pending — Moving a player token.*

Token movement is broadcast to everyone in real time — your party can watch you walk into that very suspicious hallway.

> **Note:** Token movement is disabled while the session is paused and after the GM has ended it, until the next session starts.

### The Vibe Tracker

The **Vibe Tracker**, in the **Session** tab, shows the time of day the GM has set for the scene: dawn, day, dusk and night by default, or periods the GM has named. Each one tints the whole map with its own colour filter, and the header shows which is current.

It's your GM's way of setting the tone without breaking the narrative.

*Screenshot pending — Vibe tracker showing the current period.*

### The Initiative Tracker

The **Initiative** tab on the right sidebar shows the turn order as the GM adds combatants, who's active once combat starts, and HP for creatures whose HP bar the GM has turned on and for any creature token you control; your own character's hit points are on your sheet and roster card, not in the tracker. A creature the GM has hidden is not listed, nor one under fog of war, nor one on a map the GM has not switched to, nor one on the other plane when the GM uses the spirit layer; one that is merely out of your sight in the dark is.

*Screenshot pending — Initiative tracker panel during combat.*

During your turn, you'll see your name highlighted. Use your token to move and the chat to narrate your actions!

Whoever's turn it is also gets a pulsing gold ring around their token on the map, so it's clear which creature is acting even when several look alike. Hovering a name in the tracker outlines that token on the map, and hovering a token on the map tints its row in the list. Click or tap a character's name in the tracker, or right-click it, for their sheet and, on your own character, its rolls; double-click it to open the sheet. On a touch screen you can also press and hold the row.

---

## Advanced Features

### Session State Saving

CozyVTT saves as you play: token positions, fog, walls, lights, drawings, chat and dice history, and the atmosphere are all stored the moment they change, so there is no save button and nothing is lost by closing the page. When you come back, everything is right where you left it. The one exception is an initiative order, which lasts only while the server is running.

Ending a session records it, with the GM's notes, under **Past Sessions**.

### Multi-Map Support

A campaign can have multiple maps loaded at once. The GM can switch the active map at any time, and all players are taken to the new map immediately. Great for transitions between locations without stopping the action.

*GIF pending — GM switching maps mid-session.*

### The Spirit Layer

The Spirit Layer is a second plane for the map, used for games where some characters can perceive things others can't — astral space, the ethereal plane, the spirit world. It is a separate plane rather than a see-through overlay: a player viewing the spirit realm sees the tokens on that plane instead of the ordinary ones, including instead of their own. The GM chooses which tokens live on it, who can see it, and the visual style.

If you are a player and the map has gone dark or your token has vanished, ask your GM whether the Spirit Layer is switched on — see [The Spirit Layer](GM_GUIDE.md#the-spirit-layer) in the GM guide.

*Screenshot pending — Map with spirit layer overlay.*

### Ambient Atmosphere

GMs can set ambient audio tracks and visual atmosphere effects from the Atmosphere panel. Six visual overlays are available — rain, mist, leaves, sparkles, snow, and wind. Players hear the audio and see the visual effects automatically when connected to an active session.

The track your GM chooses is fetched by your own browser from the instance, which is why you can hear a track that lives in the GM's personal library. That access lasts as long as the track is playing and covers only that one track.

*Screenshot pending — Atmosphere controls panel.*

### Dynamic Lighting

When a GM enables dynamic lighting on a map, players only see what their tokens can make out: bright light shows clearly, dim light and the dark within a token's **darkvision** show half-dark, and everything else is black. A token's darkvision (in grid squares; 12 is 60 ft at 5 ft a square) is set by the GM and starts at none. A map's **Global Illumination** setting makes everything in line of sight count as lit; maps made before 1.5.0 have it on, which is how lighting always behaved. Areas a player has explored stay on their map in grey until they can see them again; each player has their own memory of a map, and the GM can turn it off per map or reset it. Light sources placed by the GM have two radii:

- **Bright radius** — full visibility, strong glow (e.g. the inner 20 ft of a torch)
- **Dim radius** — reduced visibility with a fainter glow (e.g. the outer 20 ft of a torch)

Where two dim light zones overlap, the area is treated as bright light, and so is dim light inside a token's darkvision. The overlap is CozyVTT's own rule: the SRD 5.1 says nothing of dim lights adding up, so a GM who plays 5E by the book can place lights whose dim zones do not meet.

**Light does not see for you.** A lit area is only visible to you if your token
could actually see it — walls block sight as well as light, so a lamp burning
inside a closed room shows you nothing from outside it, and the creatures in
there stay hidden until you can see in. Your token's **darkvision** governs how
far you make things out in the dark; it does not stop you noticing a lit room
across a courtyard once you have a clear line to it.

*Screenshot pending — Map with dynamic lighting and bright/dim zones.*

### Appearance & Theming

CozyVTT theming works in two layers:

**Per-user (every account)** — From your **Profile** page you pick the theme and font *you* want to see when you're logged in. Your choice is saved to your account and persists across logout/login. See the [Your Profile → Themes](#themes--fonts) section below.

**Instance default (admin only)** — Platform administrators set the default theme used on the login page and applied to brand-new users until they pick their own. Configured under **Admin Panel → Appearance**:

- **Default theme** — 16 built-in themes spanning warm, cool, dark, neutral, and vibrant palettes
- **Default font** — 8 open-source font families (Quicksand + Inter default, plus medieval, elegant, handwritten, etc.)
- **Custom theme builder** — primary, accent, background, and text colors; complementary shades derived automatically. The picker shows a live **Readability** check with the contrast ratio of each key text/background pair, flagging anything below the 4.5:1 minimum, and CozyVTT adjusts text shades automatically where it can
Changes preview live as you configure them.

**Custom branding (logo, mascot, favicon)** is not part of the Appearance panel yet. The instance
already honours custom images — they appear on the login page and across the app, system-wide
regardless of each user's theme — but there is no upload screen, so a self-hoster sets them by
**replacing the default images** in `frontend/public/` (`default-logo.png`, `default-mascot.png`,
`favicon-32.png`, `favicon-192.png`, and for the home-screen icon `apple-touch-icon.png`, 180 by
180 pixels, and `icon-512.png`, 512 by 512) and rebuilding. The name under the home-screen icon is
`name` and `short_name` in `frontend/public/manifest.webmanifest`.

The branding settings on `PUT /api/admin/settings` name a path this instance serves, such as
`/default-logo.png`. An address on another website is refused: it would have every visitor's
browser contact that site before they have even signed in, and the app only displays images it
serves itself.

An admin upload UI is on the roadmap — see [Future Features](FUTURE_FEATURES.md).

---

## Your Profile

Click your avatar (the round picture at the top right of the dashboard) to reach your **Profile & Settings** page.

*Screenshot pending — Profile page.*

### Updating Your Profile

Click **Edit** beside **Profile Information** to change your display name or bio, then click **Save Changes**. Your email address is changed on its own, with **Change Email** under it (see [Changing Your Email Address](#changing-your-email-address)).

The Profile page takes a display name of 1 to 50 characters, and a bio of up to 500. Invisible characters, such as zero-width spaces and the marks that turn text round to read right to left, are removed when it is saved, so a name cannot look blank or pretend to be someone else's by reversing part of it. The invisible joiners that emoji such as families and skin tones, and Persian, Urdu and Indic names, need are kept only where the characters on both sides are neither spaces nor plain ASCII (the unaccented English letters, digits and punctuation of a US keyboard), so a joiner between two accented letters such as é is kept too; next to a plain ASCII character or a space, at either end, or two in a row, they are removed. The invisible tags that make up the Scotland, Wales and England flags are kept in those flags and removed anywhere else. Display names are not unique: someone else on your instance can have the same one.

### Changing Your Email Address

Your email address is how you sign in, and where a password reset link is sent.

1. On your **Profile & Settings** page, click **Change Email** under your address in **Profile Information**.
2. Type the new address in **New Email Address** and your password in **Current Password**. An account with no password confirms at the provider instead (see [An account with no password](#your-sign-in-provider)).
3. Click **Change Email**. **Cancel**, or **Escape** while the form has the focus, closes it and changes nothing.

If it worked, the page says "Email changed to" and the new address, and shows the new address in **Profile Information**. Sign in with the new address from now on.

If your administrator has set up an identity provider that links accounts by email address, only an administrator can change an address, so in place of **Change Email** the page says "Your email address identifies you to the sign-in provider. Ask an administrator to change it."

When the address changes:

- Any password reset or invitation link already sent to your account stops working.
- If your instance sends email, the old address gets a notice that the address was changed, so you hear about it if it was not you. The form says whether a notice will be sent.

If it is refused, the form says why and keeps what you typed:

| Message | What it means |
|---|---|
| "Enter a valid email address" | The new address is not shaped like an address. Nothing was sent |
| "That is already your email address" | The new address is the one you have now, perhaps in different capitals. Nothing was sent |
| "Current password is incorrect" | The password was wrong. It counts towards the ten wrong passwords in fifteen minutes described under [Logging In](#logging-in) |
| "Too many wrong passwords, please try again later" | Ten wrong passwords in fifteen minutes, counted together with changing your password and deleting your account. Try again fifteen minutes after the first of the ten |
| "Email already in use" | Another account on this instance has that address |
| "Your email address identifies you to the sign-in provider. Ask an administrator to change it." | Your administrator turned on linking accounts by email address while your page was open, so only an administrator can change an address. Nothing was changed, and the try does not count towards the five below. Once the page is reloaded it says this in place of **Change Email** |
| "Confirm it is you by signing in again, then try again." | Your account has no password, and the sign-in again at the provider was missing or more than five minutes ago. Click **Sign in again to confirm it is you**, then try again |
| "You have tried to change your email address 5 times in the last hour, the most this server allows. Please try again later." | Every try that reaches this check counts, with the right password or a wrong one, and whether or not the address was taken. The two refusals at the top of this table are made by the page, and a try refused with "Too many wrong passwords" is turned away before the check; none of those count. You can try again an hour after the first of the five. The limit stops someone using your sign-in to find out which addresses have accounts |
| "The server is busy, try again in a moment." | Too many passwords were being checked on the server at once. Try again shortly; the try still counts towards the five |

The count is kept in the backend's memory, so restarting it also clears it. Someone using your signed-in browser can use up your five tries for an hour even without your password, since a try with a wrong password counts; they cannot change the address without it.

**Uploading an Avatar:**
Click on your current avatar (or the placeholder), or press **Tab** until it is outlined and then **Enter**, to choose an image file (JPEG, PNG or WebP). The **Crop Avatar** window opens: drag the picture with the mouse, a finger or a pen to frame it, or move it with the arrow keys (hold **Shift** to move it further), and use the zoom slider to dial in exactly the right framing, then click **Apply & Upload** to save. **Cancel** or **Esc** closes the window without changing your avatar. On a phone turned on its side the picture and its controls sit side by side, so the whole window fits on the screen.

A new avatar replaces the old one: the old picture is deleted from the server. **Remove Avatar**, under your avatar, takes it away and deletes the picture, and you are shown with the placeholder again. Deleting your avatar picture from the **Asset Library** does the same. A picture you have also used somewhere else, such as a token's picture, is kept until nothing uses it, but it is no longer your avatar.

*GIF pending — Avatar crop and upload flow.*

### Changing Your Password

In the **Security** section, enter your current password and your new password (twice, to confirm), then click **Change Password**.

A wrong current password is said on the form ("Current password is incorrect"), and what you typed stays in the boxes. The same goes for the password, and the code, asked for when you delete your account, turn MFA off or make new backup codes.

**Changing your password signs you out everywhere else.** Any other browser or
device still signed in to your account is signed out straight away, and an open
game table on it is disconnected in the same moment and taken to the sign-in
page, which says why, unless a character sheet is open there with unsaved changes, which stays
open and says how to sign in again; the one you are using stays where it is. If you ever think somebody else has got into your account, changing
your password is what removes them. Turning off MFA does the same thing, and so
does resetting your password from the sign-in page's **Forgot password?** link,
which signs out every device, the one you are holding included. Changing or
resetting your password also cancels any reset or invitation link you have been
emailed and not used.

### Multi-Factor Authentication (MFA)

For extra account security, press **Enable** beside **Two-Factor Authentication** in the **Security** section. You'll be asked for your current password first, then use an authenticator app (like Google Authenticator, Authy, or 1Password) to scan a QR code. After that, every login will ask for a one-time code. A new password ends a setup you have not finished: delete its entry in your app, then press **Start again**.

**Turning MFA on signs you out everywhere else**, as turning it off does: any other browser or device signed in to your account is signed out, and the one you are using stays where it is.

**Each code works once.** If you sign in on two devices within the same half-minute, the second one will refuse the code you just used; wait for your app to show the next one. After five wrong codes in 15 minutes, the code step is locked for your account for a while, from every device.

**You have five minutes to enter the code** after your password is accepted. After that the page says "Your sign-in timed out at the code step. Sign in again with your password.", and you start again from the sign-in page. Changing or resetting your password also ends any sign-in that was waiting at the code step, on every device. **Back to login** on the code page ends the waiting sign-in too, so you can start again with another account or password.

You'll also receive 10 **backup codes** when you set up MFA: store these somewhere safe. They're your lifeline if you lose access to your authenticator app: on the code page, **Can't access your app? Use a backup code** takes one in place of the code, and each one works once. They are shown once: until you tick the box saying you have saved them, you are asked before you leave the page with your browser's Back, reload it or close it. If you lose them anyway, make new ones from **Backup Codes** on your Profile page, with your password; you are asked before you leave that page, or fold the codes away, until you click **Done**. The Profile page shows how many you have left beside **Enabled** (for example "7 of 10 backup codes left"), and after you sign in with a backup code a line at the top of the next page says how many remain, with a reminder to make new ones once three or fewer are left.

**Administrators must use MFA.** If your account is a platform administrator and MFA is off, a banner on every page says by which date it has to be on (7 days from when your account became subject to the rule: the upgrade that introduced it, your account's creation, the moment you were made an administrator or, if you were invited, the moment you set your password from the invitation email, whichever is latest), with a **Set it up now** link to the setup page. After that date the app takes you to the setup page, and until MFA is on the account can do only three things: set it up, change its password, or sign out. Other accounts are not affected. One exception: with **Leave two-factor authentication to the provider** on, an administrator whom only the identity provider can sign in (connected to it with no password, or any connected administrator once **Password sign-in** is off) is not held to this, since the provider's own second factor stands in for it (see [Without a password](OPENID_CONNECT.md#without-a-password)). An administrator cannot turn MFA off; if you lose your authenticator and your backup codes, another administrator can reset it from **Admin → Users**, which gives you 7 days to set it up again.

### Your API Keys

**API Keys** sits in the **Security** section of this page, under **Two-Factor Authentication**, once keys are allowed on the server and for your account (an administrator's account always is); reload the page if an administrator has just allowed them. See [API keys](#api-keys) for what a key can do and how to make one.

### Your Sign-in Provider

Where your administrator has set up an identity provider, the **Security** section of this page has **Sign-in provider**, for an account that has a password. Connecting your account lets the provider sign you in; your password keeps working as well.

1. Enter your password in **Current Password** under **Sign-in provider**, and press **Connect**.
2. Sign in at the provider, in the same tab. CozyVTT asks the provider to have you sign in even if you already are, so it is sure who is connecting.
3. You come back to your Profile, where **Sign-in provider** says "Connected. You can sign in with it or with your password."

**Connect a different account** does the same with another account at the provider, replacing the first. If the page says "That account at your sign-in provider already signs in to another account here.", that provider account is connected to someone else's account here; ask your administrator. If it says "Your sign-in provider did not confirm it was you.", the provider sent you back without having you sign in again: sign out at the provider, then press **Connect** once more. Disconnecting is not possible yet; an administrator can delete the account.

**An account with no password.** An account your provider made at your first sign-in, or one linked to the provider by your email address, has no password: the provider alone signs it in, so **Sign-in provider** and **Change Password** are not shown. Where CozyVTT asks for your current password, such as when making an API key, changing your email address, setting up or turning off two-factor authentication, or deleting your account, it shows **Sign in again to confirm it is you** instead, under the label **Confirm it is you**:

1. Click **Sign in again to confirm it is you**. It opens the provider in a new tab, and the form you were filling in stays as it was in the first tab.
2. Sign in at the provider. The new tab then says **Confirmed**, "Close this tab and go on where you were.", and closes by itself where the browser allows it.
3. Back in the first tab, the link has "Confirmed for one change in the next five minutes." under it. Finish the form within five minutes.

If the new tab says **Not Confirmed**, the provider did not confirm it was you, and the sentence under it says what to do. The first tab says "Not confirmed. The other tab says why. Use the link to try again." A provider that cannot ask you to sign in again cannot confirm a change; an administrator can then give your account a password.

### Themes & Fonts

From the **Appearance** section of your profile, pick the color theme and font *you* want to see across the app:

- Browse 16 built-in themes in warm, cool, dark, neutral and vibrant palettes
- Pick from 8 open-source font families
- Or click **Custom** to dial in your own primary / accent / background / text colors

Your choice is saved to your account and applies immediately. While you drag one of the **Custom** colours, the page follows the colour as it changes and saves it once you let go for a moment. It also persists across logout — when you log back in, your theme is restored. Unauthenticated visitors and brand-new users see whatever theme the platform admin has set as the instance default.

### Signing Out

Click **Sign Out** in the Danger Zone section, or **Logout** at the top of the dashboard, to log out.

If you signed in through an identity provider, this signs you out of CozyVTT only; sign out at the provider too on a shared computer.

---

## Credits

CozyVTT's three game systems draw on rules their publishers released under open licences, and those licences ask for a credit wherever the rules are used. **About CozyVTT** shows those credits, with CozyVTT's own licence, its no-warranty notice and a link to its source code.

To open it, click **About CozyVTT**:

| Where | What you see |
|---|---|
| The dashboard | At the foot of the page, under your campaigns |
| Your **Profile & Settings** page | At the foot of the page, under **Danger Zone** |
| The sign-in page | Under the sign-in form, so it can be read without an account |
| A campaign | At the foot of the **Campaign Info** panel, under **Your role** (on a phone, in **Party**) |

The window lists each game system's credit under the system's name, then the statements CozyVTT makes about its own material. The web addresses in a credit open in a new tab.

Signed in, the window then has a part named **Installed game systems**, when your server's administrators have installed any game system packages. It lists each one by its name, with the licence it is under and the notice its package gives, shown as plain text just as the package wrote it. On the sign-in page you see CozyVTT's own credits only. Close the window with **Close**, the **X** or `Esc`.

The full notices are in [GAME_CONTENT_NOTICES.md](../GAME_CONTENT_NOTICES.md), which also says what each game system takes from its open rules. The open game rules CozyVTT draws on are not offered under its own licence, the AGPL-3.0: each stays under its own.

The Creature Library also credits the SRD 5.1 at its foot while it may show SRD material: when it lists an SRD creature, in its list or under **Favorites**, or any creature on an instance that holds SRD creatures, since a copy of one is marked only **Custom**.

If you host CozyVTT for other people, leave **About CozyVTT** where they can open it; [the hardening checklist](DEPLOYMENT.md#hardening-checklist) says why.

---

## Troubleshooting & FAQ

### CozyVTT does not open on an old phone, tablet or computer

CozyVTT needs Chrome or Edge 111, Firefox 128 or Safari 16.4 (iPadOS 16.4 on an iPad), or a newer version: Chrome, Edge and Safari from 2023, Firefox from 2024. An older browser may not load the app, or may draw parts of it wrongly. Update the browser, or the device's system software if that is what holds the browser back. An iPad that cannot update past iPadOS 15 needs another device. A phone or computer that installs its browser updates is not affected.

### I can't connect to my campaign

- Check that you have an active internet connection
- Look at the connection indicator in the campaign header; it turns green once you're connected. On a phone the header shows the connection only while it is not working: a spinning icon while it connects, and an icon with a red dot when it has dropped. You don't need a live session to connect
- Try refreshing the page — CozyVTT will reconnect automatically
- If the problem persists, check with your platform administrator that the server is running

### A page says "Can't reach the server"

CozyVTT did not answer when the page checked who is signed in, usually because the server is restarting, being upgraded or being restored from a backup. A restart or an upgrade does not sign you out. The page tries again by itself, after a few seconds and then every 30 seconds, and opens as soon as the server answers; **Try Again** checks at once. If it stays for more than a few minutes, ask your platform administrator whether the server is running.

### A page says "The instance is being restored from a backup"

An administrator is restoring CozyVTT from a backup. When the restore starts, an open campaign page goes to the sign-in page, which says "The instance is being restored from a backup. Sign in again once it has finished." Until it has finished, signing in answers "The instance is being restored from a backup. Try again in a minute; everyone signs in again once it has finished." and a page you open says "Can't reach the server". Wait a minute or two and sign in again: a finished restore signs everyone out, and everything is as it was when the backup was made.

### My token disappeared from the map

Token placement is managed by the GM. If your token isn't on the map, ask your GM to place it. Character assignment to a campaign must happen before a token can be placed.

### I can't see the maps or my character sheet is blank

This is usually a loading issue. Refresh the page. If the problem persists, check the Asset Library to make sure the map image was uploaded correctly.

If the map says **Failed to load map image**, its picture is no longer there or can no longer be opened. The GM can give the map another one:

1. Open the **Map Library** and click the **pencil** (Edit map) on that map
2. Under **Map Image**, click **Browse Assets** and choose a picture
3. Click **Save Changes**. The picture shows for everyone on that map, and its tokens, walls and lights are still there

A player cannot change a map's picture: tell your GM which map it is.

If a character sheet window says **Error Loading Character Sheet**, that sheet holds something the page cannot show. Only the sheet window is affected: the map and the rest of the page carry on, and **Try Again** draws the sheet again. If it keeps happening, tell your platform administrator which character it is.

### I lost connection mid-session

CozyVTT reconnects by itself for as long as the connection is away, trying again every few seconds at first and then every 30 seconds, and at once when you come back to a tab or a phone screen you had left. The connection indicator shows **Connecting...** meanwhile. Your session state (token positions, etc.) is preserved, and chat messages other people sent while you were away, the tokens as they now stand (moved, placed, removed, hurt or given a condition), each character's hit points in the roster and on the map, a pause or the end of the session, the map the table moved to, the vibe, the weather and ambient track, the spirit layer, a dice history the GM cleared, and a game system your administrator updated or removed are all brought up to date once you're back. A chat message you send while disconnected is marked **Not sent**; click **Retry** once you are back. If the indicator shows **Connection Error** or **Disconnected**, press **Retry**, or refresh the page; everything should be right where you left it.

If **The map could not be loaded in full, so tokens may be missing or out of place.** shows over the map, press **Try again** beside it. The page has asked the server for the map several times by then. The line goes once the map is loaded, or once the server sends it again by itself.

If the page says "You were removed from this campaign." or "This campaign was deleted.", the GM has removed you or the campaign is gone, and the page takes you to your dashboard. It says "You left this campaign." when you have left it, from this tab or another. A page that reconnects more than a minute after you left or were removed says "You are not a member of this campaign." instead, and one that reconnects after the campaign was deleted says "This campaign does not exist. It may have been deleted." See [If you leave or are removed](PLAYER_GUIDE.md#if-you-leave-or-are-removed).

### I was signed out while I was writing

You can be signed out with a page open: your computer slept for over an hour, you signed out in another tab, or your password was changed on another device. What you were writing stays on the page, and a red box beside it says "You've been signed out."

This covers a character sheet, a new or imported character, a character template, a chat message, a note, a roll or a saved roll, a label for the map, an upload, a document, and your profile, password, email address and API keys. For a GM it also covers a creature, a token and a token template, an invitation, a session's notes, the campaign's settings and vibe periods, and a new, edited or imported map or campaign; for an administrator, the forms of the Admin Panel. A chat message sent just then is marked **Not sent**. A password stays only in its box: CozyVTT keeps it nowhere else.

1. Click **Sign in in a new tab** in the box, or **Sign in** beside **Signed out** at the top of a campaign page.
2. Sign in there, then come back to the first tab. The box goes, and a campaign page connects again.
3. Press **Save**, **Send** or **Retry** as you would have. A note saves itself, and so do your colours and font, and what you typed in **Edit Token**.

What you do at the table while you are signed out, or while its connection is down, is not sent, then or later. A token goes back to where it stood, a line you drew or a wall you placed goes, and a message says why. Do it again once you are back.

If you go to another page of CozyVTT while a note could not be saved, **Leave without your note?** asks first: **Stay** keeps the page and the note, **Leave** loses what was not saved. Nothing is asked where the note could be saved on the way.

A page with nothing unsaved goes to the sign-in page instead, and signing in brings you back to it. An invitation you were answering is on your dashboard as before.

### Someone else is editing my character

Only you (the character owner) and the GM of an assigned campaign can edit a character. If you think someone else has access they shouldn't, contact your platform administrator.

### My dice rolls aren't showing up

Rolls appear in the **Dice** panel, the tab beside Chat — not in the conversation itself. If the panel is empty, check the connection indicator in the header: rolls need a live connection to the campaign. While the session is paused, rolls are worked out in your own browser and kept only there. If you're not on the campaign page, navigate there first.

### How do I change my email address?

Click **Change Email** on your **Profile & Settings** page; see [Changing Your Email Address](#changing-your-email-address). If you can no longer sign in, ask your platform administrator. The Admin Panel has no control for changing someone else's address: an admin does it through the API, with `PUT /api/users/:id` (see the [API Reference](API_REFERENCE.md)).

### How do I delete my account?

Go to your **Profile** page and scroll to the **Danger Zone** section. Click **Delete Account**, type `DELETE` to confirm, enter your password, and click **Delete My Account**. This is permanent. It removes your account, your characters, your personal notes and your saved dice rolls. It also deletes your avatar, and every personal file you uploaded that nothing uses: a file in your own library that no map, token, character, template, creature or campaign sound uses, and that you have not shared into a campaign, is removed from the server, a moment after the page says your account is gone.

Your chat messages and the dice rolls you made stay in their campaigns, no longer linked to you. So do the files you uploaded into a campaign, and documents you shared into a campaign stay shared, so the table's history, its handouts and its own art are not lost. A whisper stays readable by the other person in it: one you sent by the person you sent it to, and one sent to you by its sender. Character templates you published stay in the shared library for everyone to use, and token templates and custom creatures you made as a GM stay in their campaigns, all no longer linked to you. Once your account is gone you cannot edit or delete them: a published template can then be removed by an administrator or someone allowed to edit templates, and a token template or creature by the campaign's GM. Delete any you want gone before you delete your account. A personal file that a campaign still uses, such as a map picture you chose from your own library, stays on the server with no owner. When only one campaign uses or shares it, and you are in that campaign, it becomes that campaign's own file and the table goes on seeing it. When more than one campaign uses it, or a campaign you are not in, none of them can show it until an administrator moves it, so move it where you want it from your asset library before you delete your account, if your role there allows it.

Every other browser or device signed in to the account is signed out at the same moment.

> **If you run a campaign,** whether you created it or were handed the GM seat, hand the seat to someone else in the campaign's settings, or delete the campaign, before you delete your account; until then the deletion is refused and tells you which campaigns are in the way. A campaign you created but someone else now runs as GM passes to them automatically.

If you are the instance's only admin, the deletion is refused with a message saying so: an instance must always have an admin. Promote another user to admin from the Admin Panel first, then delete your account. An admin still waiting for approval does not count until they are approved.

### I forgot my password

Use the **Forgot password?** link on the sign-in page if your instance sends email. Otherwise contact your platform administrator; they can reset your password from the Admin Panel and give you a temporary password to log in with.

---

*For GM-specific features like map management, atmosphere controls, and running combat, see the [GM Guide](GM_GUIDE.md).*

*For a player-focused quick-start, see the [Player Guide](PLAYER_GUIDE.md).*
