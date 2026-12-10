---
name: Bug report
about: Create a report to help us improve
title: ''
labels: ''
assignees: ''

---

> **A security problem?** Do not report it here, because this page is public. Follow [SECURITY.md](https://github.com/CheekyChinchilla/CozyVTT/blob/main/SECURITY.md) instead.
>
> **Remove secrets before you paste anything.** Never post the contents of your `.env`, your `SESSION_SECRET` or `DATABASE_PASSWORD`, a backup file or a session cookie. CozyVTT shortens email addresses in its logs, but nothing else is removed from them or from screenshots.

**Describe the bug**
A clear and concise description of what the bug is.

**To Reproduce**
Steps to reproduce the behavior:
1. Go to '...'
2. Click on '....'
3. Scroll down to '....'
4. See error

**Expected behavior**
A clear and concise description of what you expected to happen.

**Screenshots and console output**
If applicable, add screenshots to help explain your problem. For an error on a page, add what the browser's console shows (press F12). For a server problem, add the last lines of `docker compose logs backend`.

**Your CozyVTT**
 - CozyVTT version: [run `git describe --tags --always` in your CozyVTT folder; with no copy of the repository, the version in the `image:` lines of your `docker-compose.yml`, or what `docker compose images` prints under TAG]
 - How it runs: [Docker Compose with images built on your server (`docker compose up -d --build`), the published images in the CozyVTT folder from `git clone` (`docker compose pull`), the published images with no copy of the repository (only `docker-compose.yml` and `.env`), or installed without Docker]
 - What is in front of it: [the bundled nginx alone, Cloudflare Tunnel, Traefik, Caddy or another proxy; plain HTTP or HTTPS]
 - Did it work in an earlier version? [which one]
 - Game system of the campaign or character: [5E (SRD 5.1), Fantasy d20 (ORC), Horror d100, Flexible (no system), or a game system package; for a package, its name, version and **Id** as its row in **Admin Panel → Game Systems** shows them, such as Brine & Bellows 1.0.0, `brine-and-bellows`]
 - Did it happen through a personal API key or a script? [no, or what the script sent]

**Your computer**
 - OS: [e.g. Windows 11, macOS, iOS]
 - Browser and its version: [e.g. Firefox 130, Safari 17]
 - Phone or tablet, if that is where it happens: [e.g. iPhone 12]
 - On the campaign page, which layout: [the three columns, or the compact layout (a phone, most tablets held upright, or a window narrower than 1,024 pixels), with a row of buttons (Map, Chat, Dice and the rest) along the bottom, or along the top on a phone turned on its side; and whether the phone or tablet was upright or on its side]

**Additional context**
Add any other context about the problem here.
