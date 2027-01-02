# CozyVTT — Deployment Guide

This guide covers deploying CozyVTT to a **production server** using Docker Compose (recommended) or manually. The default `docker compose up -d --build` command in this guide runs the **hardened production stack**: compiled binaries, Nginx reverse proxy, no exposed database/backend ports.

> 🛠️ **Just want to hack on the code locally?** You're in the wrong file. See **[DEVELOPMENT.md](./DEVELOPMENT.md)** for the dev setup (hot reload, exposed ports, source-mounted volumes).

---

## Table of Contents

1. [Requirements](#requirements)
2. [Quick Install with the Published Images](#quick-install-with-the-published-images)
3. [Docker Compose Deployment](#docker-compose-deployment)
4. [Port Configuration](#port-configuration)
5. [Using an External Reverse Proxy](#using-an-external-reverse-proxy)
6. [SSL/TLS with Let's Encrypt](#ssltls-with-lets-encrypt)
7. [Manual Deployment](#manual-deployment)
8. [Environment Configuration](#environment-configuration)
9. [File Storage](#file-storage)
10. [Per-User Permissions](#per-user-permissions)
11. [Database Backups](#database-backups)
12. [Monitoring and Logs](#monitoring-and-logs)
13. [Troubleshooting](#troubleshooting)
14. [Updating CozyVTT](#updating-cozyvtt)
15. [Hardening Checklist](#hardening-checklist)
16. [Cloudflare Tunnel (Recommended for Public Instances)](#cloudflare-tunnel-recommended-for-public-instances)
17. [The API Documentation](#the-api-documentation)

---

## Requirements

- A Linux server (Ubuntu 22.04 LTS recommended)
- Docker 24+ and Docker Compose v2
- A domain name pointing to your server's IP (optional for LAN-only use)
- At least 1 GB RAM; 2 GB recommended for comfortable operation. With 1 GB, set the backend's memory limit to 512M ([Backend memory](#backend-memory))
- PostgreSQL 13 or newer, only if you use a database server of your own instead of the one the Docker setup runs (which is 15). On an older one the backend does not start, and its log says `CozyVTT needs PostgreSQL 13 or newer`; without Docker, see [Install PostgreSQL 15](#2-install-postgresql-15)

Once it is built, CozyVTT needs no internet access to run, and visitors' browsers contact no site but yours: the pages, pictures and fonts all come from your own server. Building the images, or pulling the published ones, downloads software, and the Creature Library's **Import 5E SRD** button fetches the creatures from Open5e (api.open5e.com) when an administrator presses it; email is sent only through the SMTP server you configure.

---

## Quick Install with the Published Images

The short way, for a server that will run CozyVTT as released. It needs two files and no copy of the repository: Docker downloads the ready-built images, which are made for 64-bit Intel and AMD processors and for 64-bit ARM ones, such as a Raspberry Pi 4 or 5 running a 64-bit system ([Which servers](#running-the-published-images) has the detail). To change CozyVTT's source, use [Docker Compose Deployment](#docker-compose-deployment) below, which builds on your server. Both installs run the same thing. The rest of this guide is written for a folder from `git clone`; where this install differs, this section says how.

**This is for a new CozyVTT.** A server that already runs one keeps its folder and its way of updating: to move it to the published images, see [Switching an existing install to the published images](#switching-an-existing-install-to-the-published-images). Do not run these steps on such a server in a second folder. Docker names the stack and its database after the folder, whatever the letters' case, so a folder called `cozyvtt` beside a clone called `CozyVTT` is the same stack to Docker: the steps below would restart your running CozyVTT with an empty uploads folder and a database password that no longer fits.

### 1. Make a folder and fetch the two files

```bash
mkdir cozyvtt && cd cozyvtt
mkdir -p nginx/certs nginx/conf.d
curl -fsSLO https://raw.githubusercontent.com/CheekyChinchilla/CozyVTT/main/docker-compose.yml
[ -e .env ] || curl -fsSL -o .env https://raw.githubusercontent.com/CheekyChinchilla/CozyVTT/main/.env.example
chmod 600 .env
```

`docker-compose.yml` says which containers run and names the version of the images; `.env` holds your settings. Both come from the `main` branch, which only ever holds a finished release, so these are the newest release's files. `chmod 600` keeps `.env`, which will hold your passwords, readable by your account alone. Nothing here is run: both are text files you can read first. The two `nginx` folders are for a certificate and proxy settings of your own, should you add them; made now, they belong to your account. The `[ -e .env ] ||` in front of the third line leaves a `.env` you have already filled in alone if you run the block again.

**Keep the folder's name.** The database lives in a Docker volume named after the folder (`cozyvtt_postgres_data` here). Renamed or copied elsewhere, the folder starts with a new, empty database, and the old one is left behind where a Docker clean-up can delete it. Moving to another server is a backup and a restore: see [Database Backups](#database-backups).

### 2. Fill in `.env`

Set at least `DATABASE_PASSWORD`, `SESSION_SECRET` and `CORS_ORIGIN`, exactly as [Configure environment](#2-configure-environment) describes. The stack refuses to start while the first two are still the placeholders.

### 3. Download the images and start

```bash
docker compose pull
docker compose up -d
```

You should see `Pulled` beside four images, then four containers start; `docker compose ps` shows the backend as `healthy` within a minute or two. Then go on with [Complete the setup wizard](#4-complete-the-setup-wizard) and [Verify the stack](#5-verify-the-stack).

### What is in the folder afterwards

Docker makes the folders CozyVTT keeps its files in, beside your two files:

| Folder | What it holds | Whose it is |
|---|---|---|
| `backend/uploads` | Maps, tokens, avatars, documents and music people upload | The backend's own account inside its container; it takes the folder when it first starts |
| `backend/backups` | Backups made in the Admin Panel | The same |
| `backend/logs` | The backend's log files | The same |
| `nginx/certs` | Your TLS certificate and key, if you set up HTTPS | Yours: step 1 made it. Left out of step 1, Docker makes it as `root` and you need `sudo` to write there |
| `nginx/conf.d` | Your own proxy settings, such as HTTPS | The same |

The database is in a Docker volume, outside the folder. A backup of the instance is the database and `backend/uploads` together: see [Database Backups](#database-backups).

### Updating this install

1. Read the new release's **Upgrading** notes at the top of the [changelog](https://github.com/CheekyChinchilla/CozyVTT/blob/main/CHANGELOG.md). If you are more than one release behind, read each release's notes in between.
2. Take a backup: **Admin Panel → Backups → Create Backup**, and download it.
3. Fetch the new release's `docker-compose.yml`, keeping the old one in case you go back, then pull and start:

   ```bash
   cp docker-compose.yml docker-compose.yml.previous
   curl -fsSLO https://raw.githubusercontent.com/CheekyChinchilla/CozyVTT/main/docker-compose.yml
   docker compose pull
   docker compose up -d
   ```

Your `.env` is left alone. A release that adds a setting gives it a safe default, and its Upgrading notes name it; the release's [`.env.example`](https://github.com/CheekyChinchilla/CozyVTT/blob/main/.env.example) describes every setting, should you want to add one. If the images are not there yet, see [`docker compose pull` says an image does not exist, just after a release](#docker-compose-pull-says-an-image-does-not-exist-just-after-a-release).

Do not edit `docker-compose.yml` in this folder: the next update replaces it. Changes of your own go in a file named `docker-compose.override.yml` beside it, which Docker reads as well and an update never touches; [the example](https://github.com/CheekyChinchilla/CozyVTT/blob/main/docker-compose.override.example.yml) shows what it can hold. Do not copy that example whole unless you run a reverse proxy of your own: as it stands it switches the bundled proxy off, which takes a default install offline. For a proxy of your own, see [Using an External Reverse Proxy](#using-an-external-reverse-proxy), which says what this install does differently.

### Staying on a line of releases, or on `latest`

`docker-compose.yml` names one exact version, such as `1.10.0`, and that is the recommended way to run: you move to a new version when you fetch its file, after reading its notes. Two other choices exist, set with `COZYVTT_IMAGE_TAG` in `.env`:

- **A line, such as `COZYVTT_IMAGE_TAG=1.9`.** `docker compose pull` then brings the newest 1.9 release each time, with no file to fetch. The cost: an update arrives without its notes having been read, and a change the release made to `docker-compose.yml` is missed until you fetch that file. Fetch it whenever the Upgrading notes say the file changed. At a new line (1.10 after 1.9), change the setting to the new line or remove it as well as fetching the file: `.env` wins over the file, so `COZYVTT_IMAGE_TAG=1.9` left in place keeps 1.9's images running under 1.10's `docker-compose.yml`, a pairing nobody has tried.
- **`COZYVTT_IMAGE_TAG=latest`.** The newest release of all, lines included, with the same cost and more of it, since a new line is where larger changes land. CozyVTT never runs `latest` unless you write that line yourself.

Either way, take a backup before `docker compose pull`. A program that watches the registry and updates containers by itself has the same cost and cannot take the backup first: a release that changes the database cannot be undone without one.

### HTTPS, backups and the scripts on this install

- **HTTPS** is set up as on any install, with a file of your own in `nginx/conf.d` and a certificate in `nginx/certs`: [SSL/TLS with Let's Encrypt](#ssltls-with-lets-encrypt). Step 1 made those two folders as yours. If `mkdir` or an editor there answers `Permission denied`, Docker made them as `root` because step 1's second line was left out: `sudo chown -R "$(id -u):$(id -g)" nginx` gives them to you.
- **Backups** are made, downloaded and restored in the **Admin Panel**, which needs nothing from the repository.
- **The command-line backup scripts** (`backup.sh` and `restore.sh`, described under [Database Backups](#database-backups)) are part of the repository. They are optional here. To use them, fetch them into the folder and run them from it, as `./backup.sh` where the guide writes `./backend/scripts/backup.sh`:

  ```bash
  curl -fsSLO https://raw.githubusercontent.com/CheekyChinchilla/CozyVTT/main/backend/scripts/backup.sh
  curl -fsSLO https://raw.githubusercontent.com/CheekyChinchilla/CozyVTT/main/backend/scripts/restore.sh
  chmod +x backup.sh restore.sh
  ```

  Read a script before you run it, and fetch them again after an update.
- **Going back to the version you came from** follows [Going back to the version you came from](#going-back-to-the-version-you-came-from), with two differences: the scripts are the ones fetched above (`./restore.sh`), and where that section writes `git checkout` and `docker compose up -d --build`, put the previous release's file back and start it:

  ```bash
  cp docker-compose.yml.previous docker-compose.yml
  docker compose pull
  docker compose up -d
  ```

  If `.env` has a `COZYVTT_IMAGE_TAG` line, it decides the version in place of the file: set it to the older version or remove it.
- **A reverse proxy of your own** is set up in `docker-compose.override.yml`, never by editing `docker-compose.yml`: see the note at the top of [Using an External Reverse Proxy](#using-an-external-reverse-proxy).
- **Where an image came from** can be checked as [Checking where an image came from](#checking-where-an-image-came-from-optional) shows.

---

## Docker Compose Deployment

This is the path that builds CozyVTT on your server from a copy of the repository: the one to use to change the source, or on a server where the published images give trouble. `docker-compose.yml` is the production stack: PostgreSQL, the compiled backend, the React frontend served by Nginx, and an Nginx reverse proxy that handles all public traffic.

### 1. Clone the repository

```bash
git clone https://github.com/CheekyChinchilla/CozyVTT.git
cd CozyVTT
```

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env` and fill in all required values. At minimum (the production stack refuses to start while `DATABASE_PASSWORD` is still the placeholder from `.env.example`, and while `SESSION_SECRET` is a placeholder, is the example value shown here, or is shorter than 32 characters):

```env
# Database — paste the output of: openssl rand -hex 16
DATABASE_PASSWORD=<paste the 32 characters that command prints>

# Security — paste the output of: openssl rand -hex 32
SESSION_SECRET=<paste the 64 characters that command prints>

# Your public URL (used for CORS and email links)
CORS_ORIGIN=https://your-domain.com
```

**Use letters and digits only in `DATABASE_PASSWORD`**, which is what `openssl rand -hex 16` gives you. The stack writes the password into the database's address, so a character such as `/`, `#`, `?` or `%` breaks that address. The database container still starts and looks healthy, but the backend cannot connect: `docker compose logs backend` shows `Database connection successful`, because that first check does not use the password, and then `Migration failed`, and the container keeps restarting. If you see that, check the password's characters first. A `$` has a different problem: Docker Compose reads a `$` in `.env` as the start of a variable name, so the password it uses is not the one you typed.

`CORS_ORIGIN` is also the only other address a browser page may make changes from. A page on any other address, another port on the same server included, is refused if it tries to sign in, save or delete anything as whoever is signed in. CozyVTT serves the app and its API from one address, as the bundled nginx and every setup in this guide do, so that check needs nothing from you. Set `CORS_ORIGIN` to the address your players type, `https://`, host and any port included: email links are built from it unless you set `APP_URL`.

### Changing the database password

The database image reads `POSTGRES_PASSWORD` only when it creates an empty database, so on an instance that has already run, changing `DATABASE_PASSWORD` in `.env` on its own locks the backend out: the database keeps the old password and the backend connects with the new one. This is what happens if you upgrade with the placeholder still in place and the backend stops with `DATABASE_URL uses the placeholder password from .env.example` in `docker compose logs backend`.

Change it inside the database first, with the stack up (the database container runs even while the backend refuses to start):

```bash
NEW_PASSWORD=$(openssl rand -hex 24)
docker compose exec database psql -U cozyvtt -d cozyvtt -c "ALTER USER cozyvtt WITH PASSWORD '$NEW_PASSWORD';"
echo "$NEW_PASSWORD"
```

The command uses the default names. If you changed them in `.env`, put your `DATABASE_USER` in place of `cozyvtt` after `-U` and after `ALTER USER`, and your `DATABASE_NAME` in place of `cozyvtt` after `-d`. Then put the printed value in `.env` as `DATABASE_PASSWORD`, and restart. The stack builds the database's address from it, so there is no `DATABASE_URL` to change in `.env` (a line you added there is ignored on Docker):

```bash
docker compose up -d
```

A hex password avoids any quoting trouble in the command above and in `.env`, and the characters that break the database's address. On a manual install the same `ALTER USER` runs through `sudo -u postgres psql`, as in the install steps below, and the new password goes in `DATABASE_URL` in `backend/.env`.

### 3. Build and start the stack

```bash
docker compose up -d --build
```

This starts four containers on an isolated internal network:
- `cozyvtt-database` — PostgreSQL 15 (internal only, not exposed to host)
- `cozyvtt-backend` — Express API on internal port 4000
- `cozyvtt-frontend` — React SPA served by Nginx on internal port 80
- `cozyvtt-nginx` — Reverse proxy, the only container with public ports (80 and 443)

Every container runs with Docker's `no-new-privileges` option, so no program in it can gain privileges, and with only the few Linux capabilities (the separate powers root normally holds) that its start-up needs, such as giving a folder to the right owner or switching to an unprivileged user. The frontend container's files are read-only: it only serves the built app, and nginx keeps its scratch files in memory. So are the proxy's (`cozyvtt-nginx`): it writes its settings, rendered from `nginx/nginx.conf` as it starts, to memory, and keeps large uploads and downloads as they pass on a volume of its own, `nginx_temp`, which Compose creates on the first start and which needs no backup. The backend's files are read-only as well, apart from `backend/uploads`, `backend/backups` and `backend/logs` and its `/tmp`, where a backup or a restore keeps its working copy of the database: a volume of its own, `backend_tmp`, created on the first start like `nginx_temp`, with nothing in it to back up. The backend starts as root only long enough to give its mounted folders the right owner, then runs as an unprivileged user, `appuser`. Commands you run inside the backend container take `-u appuser`, as every one in this guide does: root in that container cannot write the backend's files.

Database migrations run automatically when the backend starts.

**Optional: skip the build.** Each release's images are also published, ready built, for 64-bit Intel and AMD servers (from 1.8.1) and for 64-bit ARM ones (from 1.8.2). To use them, run these two commands in place of the one above:

```bash
docker compose pull
docker compose up -d
```

You should see `Pulled` for four images, then the same four containers start. Everything else in this guide is the same either way. [Running the published images](#running-the-published-images) explains what they are, how to update with them, and how to switch an existing install over or back.

### 4. Complete the setup wizard

Until the wizard has run, whoever submits it becomes the instance's administrator. So the wizard asks for a **setup token** that only you can read: the backend prints one in its log when it starts and setup is not yet complete.

1. Get the token from the backend log:

   ```bash
   docker compose logs backend | grep "setup token"
   ```

   You should see one line containing a 32-character code, such as (in production the line is JSON, with the timestamp after the message)
   `Setup is not complete. The setup wizard asks for this setup token: 3f9c2a7d1b8e4c6f0a5d9e2b7c1f4a8d`.
   If the line is missing, the backend may still be starting; wait a few seconds and run it again. The token is new on every start of the backend until setup is complete, so copy it from the latest line. If it is still missing (the backend could not read its settings while it started, or `LOG_LEVEL` hides warnings), go through the wizard with anything typed into **Setup token** and press **Complete Setup** on the last step: the wizard refuses it, and the backend prints the token again, as `The setup wizard was refused: the setup token was missing or wrong. The setup wizard asks for this setup token: ...`, in a line every `LOG_LEVEL` shows.

2. Navigate to `http://your-server` (or `http://localhost` if testing locally). The wizard opens by itself on a fresh install.

3. On the **Create Admin Account** step, paste the token into **Setup token**, fill in your administrator account, and finish the wizard.

If you would rather choose the token yourself, set `SETUP_TOKEN=your-value` in `.env` before starting the stack; the log then says to use that value instead of printing one. The token has no use once setup is complete.

> **Finish setup before you share the address.** A fresh instance reachable from the internet is found by scanners within minutes. The token stops a stranger from taking the administrator account, but the sooner the wizard is done the better.

### 5. Verify the stack

```bash
# Check all containers are healthy
docker compose ps

# Confirm migrations ran
docker compose logs backend | grep -i migrat

# Health check (returns {"status":"healthy",...})
docker compose exec -u appuser backend wget -qO- http://localhost:4000/health

# The API answers on the same address as the site — this must be JSON, not a web page
curl -s -w '\n%{http_code} %{content_type}\n' http://localhost/api/setup/status
```

That last check should print something like
`{"setupCompleted":false,"hasUsers":false,"needsSetup":true}` and, on the line below it,
`200 application/json; charset=utf-8`. If it prints a web page and its last line ends in `text/html`,
your `/api` requests are landing on the web pages instead of the API — see
[Using an External Reverse Proxy](#using-an-external-reverse-proxy).

### Stopping and Starting

```bash
docker compose stop          # Stop without removing containers
docker compose start         # Start stopped containers
docker compose restart       # Restart all services (keeps the old settings: after editing .env, use `docker compose up -d`)
docker compose down          # Stop and remove containers (data volume preserved)
docker compose down -v       # ⚠️ Also removes volumes — deletes all database data
```

Stopping the backend takes about a second. A backend still starting stops once the step it is on is done: within two seconds while it waits for the database, or when the migrations it is running have finished. A running one finishes the requests it is answering, disconnects everyone at the table (their browsers reconnect by themselves once it is back), closes its database connections, and exits. Anything still running after 8 seconds, such as a large download, is cut off and the backend exits anyway. A backend run without Docker stops the same way on Ctrl+C or when a service manager such as systemd or pm2 stops it. The bundled nginx stops at once, players connected or not.

**While the Admin Panel is making or restoring a backup, stopping waits for it.** The backend takes no new requests, lets the backup or restore finish for up to 10 minutes, and then stops as above. `docker compose stop`, `restart` and an upgrade's `up -d --build` show the backend as stopping until then, and `docker compose logs backend` says `A backup is being written; waiting up to 10 minutes for it to finish before stopping` (`A backup is being restored` for a restore). `docker-compose.yml` lets the backend take ten and a half minutes to stop before Docker forces it. A backup still unfinished after 10 minutes is lost, and the log says so; make it again once the backend is back. A restore still unfinished then may be left half done, and the log says so; restoring the backup again puts everything as it was in the backup.

**Deleting an account removes its files just after the page confirms it.** If something else has one of them then, such as the deletion of a campaign, the backend goes on asking for it for five minutes, and the **Activity** tab names any it could not delete. If the backend is stopped in those seconds it waits up to 4 seconds for the removal to finish. The next start writes one line in the **Activity** tab for files with no owner that no line there has named: how many there are, and the names of up to ten. They stay as assets with no owner, which an administrator can find with the **No Uploader (account deleted)** filter on the **Assets** tab of the Admin Panel and delete.

**Some work goes on for a moment after the change that started it, and stopping waits up to 2 seconds for it.** The squares a player explored in the last second are saved, the map is sent to the table again after a change, and a password reset email asked for a moment before goes out. Nothing needs doing; if that work is still going after 2 seconds, `docker compose logs backend` says `Work started before the shutdown was still under way after 2 seconds; stopping without it` and the backend stops anyway.

---

## Port Configuration

By default, the Nginx container binds to host ports **80** (HTTP) and **443** (HTTPS). If those ports are already in use, set `HTTP_PORT` and/or `HTTPS_PORT` in your `.env`:

```env
# Access CozyVTT at http://yourserver:8080
HTTP_PORT=8080
HTTPS_PORT=8443
```

The defaults (`80`/`443`) apply if these variables are not set. Run `docker compose up -d` after changing them.

Put the port in `CORS_ORIGIN` too, for example `CORS_ORIGIN=http://yourserver:8080`: email links are built from it, and without the port they lead to port 80. With HTTPS on another port, put that port in the `return 301` line of your `nginx/conf.d/https.conf` as well (`return 301 https://$host:8443$request_uri;`), or visitors who type `http://` are sent to port 443.

A value can also start with an address, which publishes the port on that address alone. `HTTP_PORT=127.0.0.1:80` keeps it to this server, which is what a tunnel on the same server wants (see [Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits)).

---

## Using an External Reverse Proxy

If you already run a reverse proxy (Traefik, Caddy, another Nginx, or a Cloudflare Tunnel), you don't need the bundled `nginx` service. Switched off, it costs nothing: its image is neither downloaded nor built.

There are two ways to make the changes below, and they end in the same stack:

| Way | For | What an update does |
|---|---|---|
| Edit `docker-compose.yml`, as Options A and B are written | A folder from `git clone` | `git pull` stops until you set your edits aside: [Updating after you've edited `docker-compose.yml`](#updating-after-youve-edited-docker-composeyml) |
| Put the same changes in `docker-compose.override.yml` | Any install, and the only way for an install with [no copy of the repository](#quick-install-with-the-published-images) | Nothing: an update never touches that file. [Optional: avoid the conflicts entirely](#optional-avoid-the-conflicts-entirely-advanced) has the file to paste |

On an install with no copy of the repository, do not edit `docker-compose.yml`: the next update fetches a new one, which brings the bundled proxy back on ports 80 and 443 and closes the ports you opened, so your site stops answering or the bundled proxy collides with your own.

### First, the one thing that trips everyone up

CozyVTT runs as three pieces: a **frontend** (the web pages you see), a **backend** (the API and live game connection), and a **database**. Your browser talks to both the frontend and the backend, on the same web address:

| Web address | Must reach |
|---|---|
| `/api/...` | the **backend** |
| `/socket.io/...` | the **backend** (this is the live connection — dice rolls, token movement, chat) |
| everything else | the **frontend** |

The bundled `nginx` service is what normally does that splitting. **If you remove it, your own proxy has to do all three lines above.**

There's a second catch. Out of the box, the backend and frontend use `expose`, which means *"other containers can reach me"* — **not** *"the outside world can reach me."* The bundled nginx is the only piece with `ports`, which is what actually opens a port on your server. So when you delete the nginx service, you also have to open ports on the backend and frontend yourself, or your proxy will be pointing at nothing.

> **If you miss this:** the site loads and looks fine, but the setup wizard never appears (you get a login page you can't use), or setup fails with **502**. That's the API being unreachable — the pages come from the frontend, which is still working.

### Option A — Remove the nginx service (most common)

1. **Delete the `nginx` service block** from `docker-compose.yml` (the whole `nginx:` section).

2. **Open ports on the backend and frontend.** In `docker-compose.yml`, replace the `expose` block in each service with `ports`:

   ```yaml
     backend:
       # ...
       ports:
         - "127.0.0.1:4000:4000"     # was: expose: - "4000"

     frontend:
       # ...
       ports:
         - "127.0.0.1:8080:80"       # was: expose: - "80"
   ```

   Read `"127.0.0.1:8080:80"` as: *port 80 inside the container becomes port 8080 on this server, reachable only from this server itself.*

   > 🔒 **Keep the `127.0.0.1:` prefix.** Without it (`"4000:4000"`), your API is published on your server's public IP over plain, unencrypted HTTP — anyone who finds it bypasses your proxy entirely, along with any protection it provides. The `CORS_ORIGIN` setting does **not** protect against this; it only restricts browsers, not tools like `curl`.
   >
   > A firewall is not a substitute here: **Docker's published ports bypass UFW**, so a rule like `ufw deny 4000` usually does *not* block a port published this way. The `127.0.0.1:` prefix is the reliable control.

3. **Point your proxy at those ports:**

   | Requests for | Send to |
   |---|---|
   | `/api/...` | `http://localhost:4000` |
   | `/socket.io/...` | `http://localhost:4000` |
   | everything else | `http://localhost:8080` |

4. **Restart and check it worked:**

   ```bash
   docker compose down     # also stops the old nginx container
   docker compose up -d
   curl -s -w '\n%{http_code} %{content_type}\n' https://your-domain.com/api/setup/status
   ```

   Use `down` first: deleting the `nginx` block from the file does **not** stop a container that is already running, and a leftover nginx still holding port 80 will confuse things. Your database is stored in a volume and is not affected by `down` (only `down -v` would erase it).

   You should see a line like `{"setupCompleted":false,...}` and, below it, `200 application/json; charset=utf-8`. If you see a web page whose last line ends in `text/html`, your proxy is sending `/api` to the frontend instead of the backend. If the last line starts with `502`, nothing is listening where your proxy is pointing — usually step 2 was skipped.

5. **Check the security headers still arrive:**

   ```bash
   curl -sI https://your-domain.com/ | grep -i -E 'content-security|x-frame'
   ```

   CozyVTT sets these on the frontend container, so removing the bundled Nginx does not lose them — a proxy passes response headers through by default. If nothing comes back, your proxy is stripping or replacing them; see `frontend/security-headers.conf` for the policy CozyVTT sends, and copy it into whatever your proxy sets instead. Everything the page loads comes from your own instance, so the policy names no other site.

### Option B — Shared Docker network (recommended for Traefik/Caddy)

If your proxy also runs in Docker, this is cleaner: it talks to the containers directly by name, and **no ports need to be opened at all**.

1. Remove the `nginx` service block from `docker-compose.yml`
2. Add your proxy's network to both `frontend` and `backend` services:
   ```yaml
   networks:
     - internal
     - proxy     # your external proxy's network name
   ```
3. Declare it as external at the bottom:
   ```yaml
   networks:
     internal:
       driver: bridge
     proxy:
       external: true
   ```
4. Configure your proxy to route to `frontend:80` and `backend:4000` by container name — same three routing lines from the table above.

### Cloudflare Tunnel

`cloudflared` makes an outbound connection to Cloudflare, so no inbound ports need to be open on your server's firewall. There are three ways to set it up — pick one:

**1. Keep the bundled nginx (simplest, recommended).** Leave `docker-compose.yml` exactly as shipped and point the tunnel at it. One rule, nothing to open, and nginx handles the `/api` vs `/socket.io` vs frontend split for you:

```yaml
# ~/.cloudflared/config.yml
ingress:
  - hostname: cozyvtt.example.com
    service: http://localhost:80        # or your HTTP_PORT
  - service: http_status:404
```

This is also the option that keeps upload limits (`NGINX_MAX_BODY_SIZE`) working without extra configuration. So that nginx believes the tunnel about each visitor's address and about HTTPS, add `NGINX_TRUSTED_PROXIES=172.16.0.0/12` to `.env` (the range on most servers; [check yours](#the-range-for-a-proxy-on-the-same-server)), and keep nginx's ports to this server with `HTTP_PORT=127.0.0.1:80` and `HTTPS_PORT=127.0.0.1:443`, as [Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits) explains.

**2. Run `cloudflared` as a container** on CozyVTT's own Docker network. Nothing is published to the host at all — the tunnel reaches the containers by name:

```yaml
ingress:
  - hostname: cozyvtt.example.com
    path: ^/api/
    service: http://backend:4000
  - hostname: cozyvtt.example.com
    path: ^/socket.io/
    service: http://backend:4000
  - hostname: cozyvtt.example.com
    service: http://frontend:80
  - service: http_status:404
```

> ⚠️ Inside a container, `localhost` means *that container itself*, not your server. Use the service names (`backend`, `frontend`) as above — `http://localhost:4000` will fail here.

**3. `cloudflared` installed on the server** (not in Docker), with the ports from Option A step 2 opened:

```yaml
ingress:
  - hostname: cozyvtt.example.com
    path: ^/api/
    service: http://localhost:4000
  - hostname: cozyvtt.example.com
    path: ^/socket.io/
    service: http://localhost:4000
  - hostname: cozyvtt.example.com        # catch-all — must be LAST
    service: http://localhost:8080
  - service: http_status:404
```

**Rule order matters.** Cloudflare reads ingress rules top to bottom and uses the **first** one that matches. A rule with only a `hostname` matches *everything* for that domain, so if you put it above the `path` rules, it swallows `/api` and `/socket.io` — and you get the "login page instead of setup wizard" symptom. Always list the specific `path` rules first and the catch-all last.

`path: ^/api/` is a pattern meaning *"any address starting with `/api/`"*. Keep it exactly as written.

After editing `~/.cloudflared/config.yml`, restart the tunnel and re-run the check from Option A step 4:

```bash
sudo systemctl restart cloudflared
curl -s -w '\n%{http_code} %{content_type}\n' https://cozyvtt.example.com/api/setup/status
```

### Visitor addresses and sign-in limits

CozyVTT limits how often one visitor may get a password wrong: five failed sign-ins in fifteen minutes, then that visitor waits. Only a wrong password counts (so does a wrong password or code when changing two-factor settings, and a password reset link that no longer works). Typing the right password never does, even when everyone in a household signs in at the same moment. Only two passwords from one address are checked at once, though: a third person pressing **Sign In** in the same second is asked to try again in a moment, which counts for nothing.

Wrong passwords are also counted for the account itself, whatever addresses they come from: ten in an hour for one email address, and that account refuses sign-in for an hour, from everywhere, with "Too many failed sign-ins for this account, please try again later". A new password opens the account at once, whether the owner sets it with the **Forgot password?** link, you give them a temporary one from **Admin → Users**, or they change it from a device still signed in. You can also open it without changing the password: a locked account shows **Locked until** on its row in **Admin → Users**, and **Clear lock** there clears it after asking. The counts are kept in memory, so restarting the backend also clears them. Each time an account locks, a line appears in **Admin → Activity**, so you can see when someone is guessing at your users' passwords.

The two-factor code (the six-digit code from an authenticator app, or a backup code, asked for after the password on accounts that use two-factor sign-in) has a separate limit: five wrong codes in fifteen minutes from one visitor, and five for one account from anywhere. Only a wrong code counts, so people signing in together behind one address are all let through, exactly as with passwords.

Both limits tell visitors apart by their *IP address*, the address their device connects from, so CozyVTT has to see each visitor's own address and not your tunnel's or proxy's. So does the general limit of 300 requests a minute from one address (`RATE_LIMIT_MAX_REQUESTS`, see [Other settings](#other-settings)), which counts every request the app makes, each picture on a map included. A visitor who connects over IPv6 usually has a whole block of addresses from their internet provider, so all of these limits count every address in one block (a /56 network, the addresses that share their first 56 bits) as one visitor.

**With the bundled nginx, a visitor who connects straight to your server is counted by their own address.** When a tunnel or another proxy stands in front of nginx, every request reaches nginx from that proxy, and nginx has to be told it may believe what the proxy says. A proxy names the visitor it is passing along in a header called `X-Forwarded-For`, and says whether the visitor used HTTPS in `X-Forwarded-Proto` (which decides whether CozyVTT marks the sign-in cookie as HTTPS-only). Anyone can send those headers, so nginx believes them only from the addresses you list in `NGINX_TRUSTED_PROXIES` in `.env`. From anyone else it ignores them, so a visitor from the internet cannot pretend to be someone else.

| Your setup | Line to add to `.env` |
|---|---|
| Visitors connect straight to your server, with no tunnel or proxy in front of nginx | none |
| A Cloudflare Tunnel or another proxy on the same server, installed on it or in a Docker container | `NGINX_TRUSTED_PROXIES=172.16.0.0/12` on most servers; [check yours](#the-range-for-a-proxy-on-the-same-server) |
| A proxy on another machine on your network | its address, for example `NGINX_TRUSTED_PROXIES=192.168.1.10` |
| Cloudflare's proxy (the orange cloud) pointed at your server's public address, without a tunnel | Cloudflare's address ranges from [cloudflare.com/ips](https://www.cloudflare.com/ips/), all on that one line, separated by spaces |

Several entries can share the line, separated by spaces or commas. Then apply it:

```bash
docker compose up -d
```

`up -d` reads `.env` again and recreates nginx; `docker compose restart` would keep the old setting. An entry that is not an IP address or range is ignored, and `docker compose logs nginx` says which.

Why `172.16.0.0/12` for a proxy on the same server: Docker hands nginx a connection from the server itself, or from another container, from an address on one of its own networks, and Docker numbers its first networks between `172.16.0.0` and `172.31.255.255`. Some servers use other ranges; [The range for a proxy on the same server](#the-range-for-a-proxy-on-the-same-server) below shows how to find yours.

> 🔒 **With a tunnel on the same server, keep nginx's ports to that server.** Docker also hands nginx some connections from outside from its own network's address: a visitor who connects over IPv6, and on Docker Desktop (Windows and Mac) or rootless Docker every visitor. Once you trust that range, such a visitor could choose the address CozyVTT counts them as. A tunnel only needs to reach nginx from the server itself, so publish nginx's ports there alone, with these two lines in `.env`:
>
> ```env
> HTTP_PORT=127.0.0.1:80
> HTTPS_PORT=127.0.0.1:443
> ```
>
> Then run `docker compose up -d`. The tunnel keeps pointing at `http://localhost:80`. A firewall rule is no substitute: Docker's published ports bypass UFW.

To check it, open CozyVTT from a device outside your network (a phone on mobile data, with Wi-Fi off), then run this on the server:

```bash
docker compose logs --tail 5 nginx
```

After the `cozyvtt-nginx |` label, each line starts with the address CozyVTT saw, for example:

```
cozyvtt-nginx  | 203.0.113.25 - - [28/Sep/2026:14:09:46 +0000] "GET /api/auth/me HTTP/1.1" 200 ...
```

You want the phone's public address there. **If it starts with `172.`, `10.` or `192.168.`**, every visitor is being counted as that one address: a few wrong passwords from anyone lock everybody out of signing in for fifteen minutes, only two people can sign in at the same moment, and the whole table shares the 300 requests a minute, which a group opening a map with many pictures at once can use up, so the app's requests are refused for the rest of that minute. That happens when:

- **A tunnel or proxy stands in front of nginx and is not listed** in `NGINX_TRUSTED_PROXIES`, or the range you listed does not hold the address shown. Add its line from the table above, or the range [your server uses](#the-range-for-a-proxy-on-the-same-server).
- **Docker hands visitors to nginx from its own address** and there is no proxy in front: Docker Desktop and rootless Docker do this for every visitor, and a server reached over IPv6 does it for those visitors. Listing Docker's range would let them choose their address, so put a [Cloudflare Tunnel](#cloudflare-tunnel-recommended-for-public-instances) or your own proxy in front instead, set up as above.

If the address is one of Cloudflare's own (the ranges on [cloudflare.com/ips](https://www.cloudflare.com/ips/)), Cloudflare's proxy is in front of your server's public address: add those ranges as in the table.

Only list addresses that are your own proxies. Whatever connects from a listed address can choose the address CozyVTT counts it as.

**If you removed the bundled nginx**, the backend takes the **last** address in the `X-Forwarded-For` header your proxy sends as the visitor's own. Proxies add the address they were connected from there, which is right when nothing else stands in front of yours. If something does (Cloudflare's proxy in front of Caddy, say), set your proxy to believe it, or every visitor counts as the same address: `trusted_proxies` in Caddy, `forwardedHeaders.trustedIPs` in Traefik, `set_real_ip_from` in nginx.

#### The range for a proxy on the same server

`172.16.0.0/12` covers the addresses Docker gives its first networks, `172.16.0.0` to `172.31.255.255`. Once those are taken it moves on to ranges starting `192.168.`, and a server whose Docker settings list address pools of their own (`default-address-pools` in `/etc/docker/daemon.json`) often uses ranges starting `10.`. To find the range on your server:

1. Open CozyVTT through your tunnel or proxy, then run this on the server:

   ```bash
   docker compose logs --tail 5 nginx
   ```

   Until nginx believes your proxy, each line starts, after the `cozyvtt-nginx |` label, with the address your proxy reaches nginx from:

   ```
   cozyvtt-nginx  | 192.168.16.1 - - [28/Sep/2026:14:09:46 +0000] "GET /api/auth/me HTTP/1.1" 200 ...
   ```

   If that address starts with `172.16.` up to `172.31.`, `172.16.0.0/12` covers it and you are done.

2. Otherwise, ask Docker for the range of the network that address is on. This prints the name of CozyVTT's network:

   ```bash
   docker inspect cozyvtt-nginx --format '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}'
   ```

   It prints something like `cozyvtt_internal`, where the first part is the name of the folder CozyVTT is in. Put the name it printed in this command:

   ```bash
   docker network inspect cozyvtt_internal --format '{{range .IPAM.Config}}{{.Subnet}} {{end}}'
   ```

   It prints the network's range, something like `192.168.16.0/20` (a second range, with colons, if the network also has IPv6 addresses). If your proxy runs in a container of its own on another Docker network, use that container's name in place of `cozyvtt-nginx` in the first command.

3. Put what it printed in `.env` in place of `172.16.0.0/12`, for example `NGINX_TRUSTED_PROXIES=192.168.16.0/20`, run `docker compose up -d`, and run the check above.

Docker can give a network a new range when it makes it again, after `docker compose down` for example. If the check above shows your proxy's address again after that, look the range up again.

### Minimum proxy requirements

Whatever proxy you use, it must:
- Forward `/api/*` and `/socket.io/*` to the backend, and everything else to the frontend
- Support WebSocket upgrades (`Upgrade: websocket` / `Connection: upgrade`) on the `/socket.io/` path. In nginx these are the `proxy_http_version 1.1;`, `proxy_set_header Upgrade $http_upgrade;` and `proxy_set_header Connection "upgrade";` lines, as in [Serve with Nginx](#5-serve-with-nginx). Without them the live table falls back to polling: it still works, more slowly and with more load on the server, and the Admin Panel's **Status** card shows **WS** as **Polling only** (see [Health Check Endpoint](#health-check-endpoint))
- Pass the `Host` header visitors used through unchanged (in nginx, `proxy_set_header Host $host;`, as every example in this guide does). The app page's security policy names the live table's connection by that host, and some browsers need it named
- Pass `X-Forwarded-Proto` to the backend, and `X-Forwarded-For` with the visitor's own address last (see [Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits))
- Allow request bodies of at least **55 MB** (covers the default `MAX_MAP_SIZE_MB=50` plus overhead), and more if you raise any `MAX_*_SIZE_MB` — see [Upload Size Limits](#upload-size-limits)
- For importing campaigns: allow `/api/campaigns/import` (which also covers `/api/campaigns/import/preview`, and `/api/campaigns/import/game-system`, where an administrator installs a game system package from a campaign archive) a request body of at least **505 MB**, the 500 MB largest archive plus overhead, and give it about **300 seconds** to answer, since a large archive takes minutes to unpack. The bundled nginx allows 512 MB there whatever `NGINX_MAX_BODY_SIZE` says. Without this, importing an archive bigger than your body limit shows "This archive is larger than the server accepts", and a slow import shows an error while the backend carries on and finishes it. Where your proxy can, pass the upload straight through instead of saving it first (`proxy_request_buffering off` in nginx)
- For the Admin Panel's backups: allow `/api/admin/backups/restore` a request body as large as your biggest backup (the bundled nginx allows 4 GB), and give both `/api/admin/backups` and `/api/admin/backups/restore` about **600 seconds** to answer (most proxies wait 60). Making or restoring a backup, uploaded files and all, happens inside that one request. Without this, restoring a backup bigger than your body limit fails with **413**, and making a backup that takes longer than your proxy waits shows **504**; the backend carries on, and the backup appears in the list when it is done. Where your proxy can, have it pass the restore upload straight through instead of saving it first (`proxy_request_buffering off` in nginx), so a stranger cannot fill its disk
- Let a large campaign import or backup restore take its time to arrive on a slow connection. CozyVTT itself waits up to an hour for an upload, so it is your proxy's limits that count: give these paths a body timeout that drops a client that **stops** sending, not one that ends a slow but steady upload. nginx's `client_body_timeout` works that way (60 seconds between two pieces of the upload, by default), and the bundled nginx relies on it

It must not add an `X-API-Key` header of its own to requests it passes on. CozyVTT reads that header as a personal API key, and a request carrying one ignores the visitor's sign-in, so every visitor would be signed out. Passing on a header a visitor sent is fine.

Optional: have your proxy compress the backend's answers (gzip for `application/json`), as the bundled nginx does. A map's tokens, walls and fog travel as JSON and shrink to a fraction of their size. The frontend container already compresses the app's own scripts and styles.

> ⚠️ **A proxy that only serves the web pages looks like it works.** If `/api` isn't routed to the backend, those requests come back as the CozyVTT web page itself with a success code, so the site loads normally while every API call quietly fails. Symptoms: a brand-new install shows the login page instead of the setup wizard, and `/setup` bounces straight back to the home page. The `curl` check above tells you in one command.

> ⚠️ **Cloudflare users:** Cloudflare-proxied requests — including Cloudflare Tunnel — are capped at **100 MB** per request body on Free and Pro plans. Uploads above that are rejected at Cloudflare's edge no matter how CozyVTT or your proxy is configured. Cloudflare also gives up on a request that has had no answer for **100 seconds**. Both limits apply to the Admin Panel's backups: restoring a backup over 100 MB fails at Cloudflare, and making or restoring one that takes longer than 100 seconds shows an error even though the backend carries on. They apply to campaign imports too: an archive over 100 MB cannot be imported through Cloudflare, and a large import may show an error although it finishes. Exports are not affected, because the server starts sending an export straight away. To restore a large backup, copy it to the server and use the restore script steps under [Via the Admin Panel](#via-the-admin-panel).

### Updating after you've edited `docker-compose.yml`

Once you've changed `docker-compose.yml`, a plain `git pull` will stop and complain, because your changes and ours are both in that file:

```
error: Your local changes to the following files would be overwritten by merge:
        docker-compose.yml
Please commit your changes or stash them before you merge.
```

The same happens if you edited `nginx/nginx.conf`, `nginx/locations.conf` or `nginx/trusted-proxies.envsh`; the message then names that file instead, and [Your own proxy settings](#your-own-proxy-settings) says what an edited copy needs. You no longer need to edit them: HTTPS goes in a file of your own in `nginx/conf.d/` (see [SSL/TLS with Let's Encrypt](#ssltls-with-lets-encrypt)), and a proxy's addresses go in `NGINX_TRUSTED_PROXIES` in `.env` (see [Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits)). If you made either change by editing `nginx/nginx.conf` in an older version, move it with the steps in the 1.5.2 upgrade notes in `CHANGELOG.md`, which put the shipped file back before any `git stash` steps below: 1.5.2 reworked it, so a `git stash pop` of your old edits conflicts with most of it.

Set your changes aside, update, then put them back:

```bash
git stash          # tuck your edits away
git pull           # get the update
git stash pop      # re-apply your edits
```

If `git stash pop` reports a conflict, the file will contain both versions marked with `<<<<<<<`, `=======` and `>>>>>>>` lines. The lines between `<<<<<<< Updated upstream` and `=======` are the new release's; those between `=======` and `>>>>>>> Stashed changes` are your edits. Open the file, keep the lines you want (usually both: the release's new lines and your own), and delete the three marker lines. Where your edit was to remove a block the release changed, such as the `nginx` service, there is nothing between `=======` and `>>>>>>> Stashed changes`: delete the release's lines too, so the block stays removed. Then tell Git you are done, and throw away the copy it kept of your edits (they are in the file now):

```bash
git reset          # mark the conflict as settled; your edits stay in the file
git stash drop     # the stash is kept after a conflict; this removes it
```

Then `docker compose up -d --build`. Skip these two commands and the next `git pull` or `git stash` refuses to run.

> ⚠️ **Don't "fix" this with `git checkout -- docker-compose.yml`.** That throws your customizations away and restores the shipped file — you'd lose your ports, your proxy setup, everything you changed.

### Optional: avoid the conflicts entirely (advanced)

If you update often and would rather never deal with the above, Docker Compose can read a **second, personal file** that sits on top of the shipped one. Name it `docker-compose.override.yml` and put it next to `docker-compose.yml`; `docker compose up -d` picks it up automatically, and CozyVTT's `.gitignore` already excludes it, so `git pull` will never touch it.

**If you use the bundled nginx, do not copy the example file below.** It is for running your own reverse proxy: it switches the bundled nginx off, which on a default install takes your site offline. Make an empty `docker-compose.override.yml` instead and put only your own changes in it, each under its service, as [Database Backups](#database-backups) shows for a backup folder.

If you run your own reverse proxy, copy the ready-made example to get started:

```bash
cp docker-compose.override.example.yml docker-compose.override.yml
```

On an install with no copy of the repository there is no example to copy: make a file named `docker-compose.override.yml` beside `docker-compose.yml` and paste the block below into it, which is all the example sets.

It contains only the settings you're changing — **not** a copy of the whole file:

```yaml
services:
  nginx:
    profiles: ["disabled"]              # keeps nginx from starting
  backend:
    ports:
      - "127.0.0.1:4000:4000"
  frontend:
    ports:
      - "127.0.0.1:8080:80"
```

Two things to know:

- **Adding settings works naturally.** The `ports` lines above are simply added to the shipped configuration. You leave `docker-compose.yml` untouched, so it updates cleanly forever.
- **Removing a service doesn't.** There's no way to delete something in this second file — it can only add or change. The `profiles: ["disabled"]` line above is the workaround: it tags the nginx service so it never starts. (If you'd rather not use that, you can leave the line out and start CozyVTT with `docker compose up -d database backend frontend`, naming the services you want — but you have to remember it every time.)

Check that it did what you expect, then restart:

```bash
docker compose config --services   # lists what will run — nginx should be absent
docker compose config              # shows the full merged configuration

docker compose down                # stops the currently-running nginx
docker compose up -d
```

`down` is needed the first time because an nginx container that is already running keeps running until it is stopped — the profile only controls what *starts*.

For Option B (your proxy runs in Docker), the override file carries the network in place of the ports. Use your proxy's network name where this says `proxy`:

```yaml
services:
  nginx:
    profiles: ["disabled"]
  backend:
    networks:
      - proxy
  frontend:
    networks:
      - proxy

networks:
  proxy:
    external: true
```

The two containers keep CozyVTT's own network as well: this file adds to the list.

> One catch: this automatic pickup only happens when you run plain `docker compose` commands. If you pass `-f` yourself, list both files: `docker compose -f docker-compose.yml -f docker-compose.override.yml up -d`.

### Can I run CozyVTT in a folder, like `example.com/cozyvtt/`?

Not at the moment. Give CozyVTT its own web address instead — `cozyvtt.example.com`, or `example.com` itself.

**Why:** the addresses of your maps and token pictures are saved starting with a `/`, which means "the top of this website". Put CozyVTT in a folder and those addresses point one level too high, so none of the pictures load. Changing the *domain* is free for the same reason — the domain was never part of the saved address — which is why moving from one hostname to another just works.

**What to do instead:** add a DNS record for `cozyvtt.example.com` pointing at your server, then match on that hostname rather than a path. In Traefik that means a `Host()` rule instead of `PathPrefix()`:

```yaml
# instead of:  PathPrefix(`/cozyvtt`)
- "traefik.http.routers.cozyvtt.rule=Host(`cozyvtt.example.com`)"
```

It takes about five minutes, and it is the setup CozyVTT is built and tested for.

Running in a folder is on the backlog rather than ruled out. If it matters to you, say so on the issue tracker — how many people need it is what decides whether it gets built.

---

## SSL/TLS with Let's Encrypt

> ℹ️ **Not validated by the maintainer.** The maintainer's reference deployment uses [Cloudflare Tunnel](#cloudflare-tunnel-recommended-for-public-instances) (easier, better security, free, hides your origin IP), so this Let's Encrypt path has not been part of the maintainer's own deployment testing. The instructions below are accurate to the bundled Nginx config and should work, but community confirmation and contributions are very welcome — if you successfully deploy CozyVTT with Let's Encrypt, please open an issue or PR with any tweaks you needed.
>
> Use this path if you have a reason to avoid Cloudflare (data residency, paranoia about edge TLS termination, regional access issues, or just personal preference) — those are all legitimate.

### Prerequisites

- A domain name pointing at your server
- Ports 80 and 443 open in your firewall and published by the stack (the default configuration). Let's Encrypt checks your domain by fetching a small file from port 80, now and again at every renewal, so port 80 has to stay reachable
- A terminal in the CozyVTT folder, the one with `docker-compose.yml`, for every command below

### HTTPS is remembered by browsers

CozyVTT's backend sends `Strict-Transport-Security: max-age=31536000; includeSubDomains` with every answer it gives, the API's and the live table's included, except when it refuses to open a WebSocket. That header (HSTS) tells a browser to use only HTTPS for that name, and for every name under it, for a year (365 days). A browser takes notice of it only when it arrives over HTTPS with a certificate the browser trusts, so it begins to apply the first time someone uses your instance that way: through a trusted certificate of your own, such as one from Let's Encrypt, a Cloudflare Tunnel or any other proxy that adds HTTPS. A self-signed or Let's Encrypt staging certificate, which the browser warns about, does not start it, even if the visitor clicks past the warning.

So decide before you start that this name stays on HTTPS. If you try HTTPS briefly and then go back to plain HTTP on the same name, every browser that loaded the app over HTTPS refuses `http://` for that name, and for any name under it such as `play.vtt.example.com` if you use `vtt.example.com`, for up to a year, until the time runs out or each visitor clears it in their browser. A different name for testing avoids it.

### How it works

Let's Encrypt gives a certificate to whoever can show they control the domain. Certbot, the program that asks for it, shows that by writing a small file into a folder, and Let's Encrypt then fetches that file from `http://your-domain.com/.well-known/acme-challenge/` on port 80. So the nginx container has to serve that folder, and the folder has to be one the container can see. The `nginx/conf.d/` folder is already shared with the container (it appears there as `/etc/nginx/cozyvtt.d/`), so a folder inside it, `nginx/conf.d/acme/`, is shared too.

This is certbot's "webroot" method. It leaves nginx running, which matters at renewal: certbot renews by itself every couple of months, and the other method, `--standalone`, needs port 80 for itself and so fails while nginx holds it.

### Obtain a certificate

1. Install certbot and make the folder it will write into:

   ```bash
   sudo apt-get install -y certbot
   mkdir -p nginx/conf.d/acme
   ```

   `apt-get` prints a long list of what it installs and ends without an error; `mkdir` prints nothing. `ls nginx/conf.d` should now list `acme`.

2. Create `nginx/conf.d/acme.conf`, putting your domain in place of `your-domain.com`. It answers Let's Encrypt's check on port 80 and carries on serving CozyVTT over HTTP as before:

   ```nginx
   # nginx/conf.d/acme.conf: Let's Encrypt's check on port 80.
   # Replaced by https.conf once the certificate is in place.
   server {
       listen 80;
       server_name your-domain.com;

       location /.well-known/acme-challenge/ {
           root /etc/nginx/cozyvtt.d/acme;
       }

       include /etc/nginx/cozyvtt/locations.conf;
   }
   ```

3. Restart nginx and check it started:

   ```bash
   docker compose restart nginx
   docker compose logs --tail 20 nginx
   ```

   The log should end with lines about worker processes starting. If nginx found a mistake in your file, it does not start, and the last line names the file and the line.

4. Ask for the certificate:

   ```bash
   sudo certbot certonly --webroot -w "$PWD/nginx/conf.d/acme" -d your-domain.com
   ```

   The first time, certbot asks for your email address and for you to accept its terms. It should end with `Successfully received certificate` and say that the certificate was saved under `/etc/letsencrypt/live/your-domain.com/`. `$PWD` is the folder you are in, which is why this runs from the CozyVTT folder.

   If it fails instead:

   | Certbot says | Meaning |
   |---|---|
   | `Invalid response from http://your-domain.com/.well-known/acme-challenge/...` with `404` | nginx is not serving the folder. Check that step 2's file is named as shown and that you restarted nginx in step 3 |
   | `Timeout during connect (likely firewall problem)` | Port 80 does not reach this server from the internet. Open it in your firewall and your router |
   | `DNS problem: NXDOMAIN` | The domain does not point at this server yet |

### Configure Nginx to use the certificate

Your HTTPS settings go in a file of your own in the `nginx/conf.d/` folder, which git leaves alone, so `git pull` never stops at them and upgrades never change them. You do not edit `nginx/nginx.conf`.

1. Copy the certs into `nginx/certs/`:
   ```bash
   sudo cp /etc/letsencrypt/live/your-domain.com/fullchain.pem nginx/certs/server.crt
   sudo cp /etc/letsencrypt/live/your-domain.com/privkey.pem nginx/certs/server.key
   sudo chown $(whoami) nginx/certs/*
   ```

   The key stays readable by your account alone (`ls -l nginx/certs` shows `-rw-------` for `server.key`), which is as it should be: nginx reads it as root when it starts, and the nginx container keeps the one power root needs to read a file that belongs to another account. If nginx cannot open the key, it does not start, and `docker compose logs nginx` ends with `cannot load certificate key "/etc/nginx/certs/server.key"` and `Permission denied`.

2. Take away the temporary file from step 2 of "Obtain a certificate", if you made it. `https.conf` below answers Let's Encrypt's check itself, and two files answering for the same domain on port 80 would leave the first one in charge:

   ```bash
   rm -f nginx/conf.d/acme.conf
   ```

3. Create `nginx/conf.d/https.conf` with this content, putting your domain in place of `your-domain.com` on the two `server_name` lines:

   ```nginx
   # nginx/conf.d/https.conf: CozyVTT over HTTPS, with the certificate in nginx/certs/

   # Visitors who type http:// for your domain are sent to https://.
   # Let's Encrypt's HTTP check still reaches its folder, because the redirect
   # is inside "location /" and the check has a location of its own.
   server {
       listen 80;
       server_name your-domain.com;

       location /.well-known/acme-challenge/ {
           root /etc/nginx/cozyvtt.d/acme;
       }

       location / {
           return 301 https://$host$request_uri;
       }
   }

   server {
       listen 443 ssl;
       http2 on;
       server_name your-domain.com;

       ssl_certificate     /etc/nginx/certs/server.crt;
       ssl_certificate_key /etc/nginx/certs/server.key;
       ssl_protocols       TLSv1.2 TLSv1.3;
       ssl_ciphers         HIGH:!aNULL:!MD5;
       ssl_prefer_server_ciphers on;

       # HSTS tells browsers to reach this domain over HTTPS only. The backend
       # already sends a one-year one with every answer from /api (see "HTTPS is
       # remembered by browsers" above), so this line only adds it to the app
       # page and lets you choose the length. Turn it on once HTTPS works,
       # not before, and start with a short max-age (300) before raising it.
       # add_header Strict-Transport-Security "max-age=63072000" always;

       # The same rules as the plain-HTTP server: /api/ and /socket.io/ to
       # the backend, everything else to the frontend.
       include /etc/nginx/cozyvtt/locations.conf;
   }
   ```

   The last line is what sends each request to the right container. It reads CozyVTT's own list of rules, so an upgrade that changes them reaches your HTTPS server as well.

   The first server sends to HTTPS only requests for your domain: a plain-HTTP request by your server's IP address, or under another name that leads to it, is still answered by CozyVTT's own server without HTTPS. To send those to your domain over HTTPS too, write `listen 80 default_server;` in place of `listen 80;`, and `return 301 https://your-domain.com$request_uri;` in place of the `return` line.

4. Restart Nginx and check it started:
   ```bash
   docker compose restart nginx
   docker compose logs --tail 20 nginx
   ```

   The log should end with lines about worker processes starting. If nginx found a mistake in your file, it does not start, and the last line names the file and the line, for example `nginx: [emerg] ... in /etc/nginx/cozyvtt.d/https.conf:12`.

5. Open `https://your-domain.com`. You should see CozyVTT with a padlock in the address bar, and `http://your-domain.com` should send you there. If it does not, `acme.conf` is still in `nginx/conf.d/`: remove it and restart nginx again.

### Keep the certificate renewed

Certbot's package sets up a timer that tries to renew twice a day, and renews a certificate in its last 30 days. Check that it is there:

```bash
systemctl list-timers | grep certbot
```

A line with a time under `NEXT` means it is. Two more things make renewal complete:

1. **Copy the renewed certificate to where nginx reads it, and restart nginx.** Certbot runs every script in `/etc/letsencrypt/renewal-hooks/deploy/` after it renews a certificate. Create one, putting the full path to your CozyVTT folder in place of `/path/to/CozyVTT`:

   ```bash
   sudo tee /etc/letsencrypt/renewal-hooks/deploy/cozyvtt.sh >/dev/null <<'EOF'
   #!/bin/sh
   # Runs after certbot renews a certificate: put it where nginx reads it, then restart nginx.
   set -e
   COZYVTT=/path/to/CozyVTT
   cp "$RENEWED_LINEAGE/fullchain.pem" "$COZYVTT/nginx/certs/server.crt"
   cp "$RENEWED_LINEAGE/privkey.pem" "$COZYVTT/nginx/certs/server.key"
   docker compose -f "$COZYVTT/docker-compose.yml" restart nginx
   EOF
   sudo chmod +x /etc/letsencrypt/renewal-hooks/deploy/cozyvtt.sh
   ```

   `RENEWED_LINEAGE` is a value certbot fills in: the folder of the certificate it just renewed.

2. **Test a renewal now, without waiting two months:**

   ```bash
   sudo certbot renew --dry-run
   ```

   Certbot asks Let's Encrypt's test server for a pretend renewal, which makes the same check on port 80. It should end with `Congratulations, all simulated renewals succeeded`, and it changes nothing. It does not run the script above either, so run that once by hand to see that it works:

   ```bash
   sudo RENEWED_LINEAGE=/etc/letsencrypt/live/your-domain.com /etc/letsencrypt/renewal-hooks/deploy/cozyvtt.sh
   docker compose logs --tail 5 nginx
   ```

   When it works, the first command ends with Docker's `Container cozyvtt-nginx  Started` line, and the log shows nginx starting again. If it says `cp: cannot stat` instead, the domain in its path is not the one certbot used: `sudo ls /etc/letsencrypt/live` lists the right one.

If the dry run fails, it names the domain and the reason; the table under "Obtain a certificate" lists the usual ones. One more:

| Certbot says | Meaning |
|---|---|
| `Could not bind TCP port 80` | The certificate was obtained with `--standalone`, the method an earlier version of this guide used, which cannot renew while nginx runs. See the next section |

### If you obtained your certificate with the earlier steps

An earlier version of this guide had you stop nginx and run `certbot certonly --standalone`. That certificate works until it expires, about 90 days after it was issued, and then fails to renew. Run `sudo certbot renew --dry-run` to see whether yours is affected: if it says `Could not bind TCP port 80`, it is. To fix it:

1. Make the folder: `mkdir -p nginx/conf.d/acme`
2. In `nginx/conf.d/https.conf`, make the port-80 server's check location read `root /etc/nginx/cozyvtt.d/acme;` (it may say `root /var/www/certbot;`), or add the location as shown above if it has none. Then restart nginx: `docker compose restart nginx`
3. Run the command from step 4 of "Obtain a certificate" again with `--force-renewal` added. It replaces the certificate and changes how certbot renews it from now on
4. Copy the new certificate with the commands in step 1 of "Configure Nginx to use the certificate", restart nginx, and set up the script and the dry run under "Keep the certificate renewed"
5. If you added the weekly `cron` line from the earlier steps, remove it with `crontab -e`: the script does its job

---

## Manual Deployment

If you prefer to manage the processes yourself (systemd, pm2, etc.) without Docker:

### 1. Install Node.js 26

```bash
curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
sudo apt-get install -y nodejs
```

Check that it worked:

```bash
node --version
```

If it worked, this prints `v26` followed by the rest of the version number, for example `v26.11.1`.

### 2. Install PostgreSQL 15

CozyVTT needs PostgreSQL 13 or newer, and these steps install 15. If you use a server you already have, check its version first with `sudo -u postgres psql -c 'SHOW server_version;'` on its machine. Without Docker nothing checks it for you: on an older server `npx prisma migrate deploy` in step 3 stops part-way through the migrations with an error, and the database keeps a note of the migration that did not finish, which [The backend keeps restarting, and its log says `Migration failed`](#the-backend-keeps-restarting-and-its-log-says-migration-failed) shows how to clear once the server is upgraded. (The Docker setup checks the version before any migration, and stops with `CozyVTT needs PostgreSQL 13 or newer; this database server runs PostgreSQL` and the version it found.)

Ubuntu's own package archive carries a single PostgreSQL version per release (14 on Ubuntu 22.04), so `postgresql-15` comes from the PostgreSQL project's package repository. Add it first:

```bash
sudo apt-get install -y curl ca-certificates
sudo install -d /usr/share/postgresql-common/pgdg
sudo curl -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc --fail https://www.postgresql.org/media/keys/ACCC4CF8.asc
. /etc/os-release
echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $VERSION_CODENAME-pgdg main" | sudo tee /etc/apt/sources.list.d/pgdg.list
sudo apt-get update
```

The `apt-get update` output should include lines starting `Get:` or `Hit:` for `https://apt.postgresql.org/pub/repos/apt`. Then install PostgreSQL and create the database:

```bash
sudo apt-get install -y postgresql-15
sudo -u postgres createuser cozyvtt
sudo -u postgres createdb -O cozyvtt cozyvtt
sudo -u postgres psql -c "ALTER USER cozyvtt WITH PASSWORD 'your-db-password';"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE cozyvtt TO cozyvtt;"
```

### 3. Configure and build

```bash
# Backend
cd backend
cp .env.example .env
# Edit .env: set DATABASE_URL, SESSION_SECRET (openssl rand -hex 32) and
# NODE_ENV=production, and put your site's address, such as
# https://your-domain.com, in CORS_ORIGIN and APP_URL (email links use APP_URL)
npm install
npx prisma migrate deploy
npm run build   # also prepares the database client (prisma generate)

# Frontend. The page asks its own address for the API, which your Nginx sends
# to the backend. The build still reads two old settings that would point the
# page at a backend on another address, so they are set empty here, in case an
# old frontend/.env sets them.
cd ../frontend
npm install
VITE_API_URL="" VITE_SOCKET_URL="" npm run build
# Output: frontend/dist/
```

If your database runs on another server and asks for an encrypted connection, add the setting to the end of `DATABASE_URL`, such as `postgresql://cozyvtt:your-db-password@db.example.com:5432/cozyvtt?sslmode=verify-full`. The backend reads these settings with the `pg` driver for every connection it makes. That driver checks the database's certificate for `sslmode=require` too, so a database whose certificate it cannot check is refused (`self-signed certificate` in the backend's log): name the certificate authority's file as well, such as `?sslmode=verify-full&sslrootcert=/path/to/ca.crt`. The driver also offers `sslmode=no-verify`, which encrypts the connection without checking the certificate. The Admin Panel's **Create Backup** and **Restore** give `pg_dump` and `psql` `sslmode=require` in its place, which does the same for them. Leave `sslrootcert` out of an address with `no-verify`: given that file, `pg_dump` and `psql` check the certificate against it under `require`, so backups and restores fail where the backend connects.

To keep CozyVTT's tables apart from other software's in a database they share, end `DATABASE_URL` with `?schema=` and a name of its own, such as `?schema=cozyvtt` (join it to another setting with `&`: `?sslmode=verify-full&schema=cozyvtt`). Everything CozyVTT stores goes into that PostgreSQL schema, the sign-ins included. **Create Backup** then backs up that schema alone, and **Restore** replaces that schema alone; see [Database Backups](#database-backups). The backup and restore scripts work with the `public` schema only, and refuse such an address.

### 4. Run the backend with pm2

Step 3 ended in the `frontend` folder, so this goes back to `backend` first. pm2 is installed for every account on the machine, which is why it needs `sudo`:

```bash
sudo npm install -g pm2
cd ../backend
pm2 start dist/server.js --name cozyvtt-backend
pm2 save
pm2 startup  # Follow the printed instructions to enable autostart
```

`pm2 status` should then list `cozyvtt-backend` as `online`. If it says `errored`, or the restart count under `↺` keeps rising, `pm2 logs cozyvtt-backend` shows why; a line containing `[FATAL]` names the setting in `backend/.env` to fix.

#### Optional: use less memory under heavy work

You can skip this. Ordinary use does not need it, and nothing works differently with it. It is for a server with little memory to spare: these three settings make the system take back sooner what the backend has finished with.

```bash
MALLOC_ARENA_MAX=2 MALLOC_MMAP_THRESHOLD_=131072 MALLOC_TRIM_THRESHOLD_=131072 pm2 restart cozyvtt-backend --update-env
pm2 save
```

The first command restarts the backend with the settings, and `pm2 save` keeps them for when the server itself restarts. Type them as they are, with the `_` at the end of two of the names. They have no effect in `backend/.env`, because the system reads them before the backend starts.

What they saved was measured under an extreme load only: every kind of large work at the same moment, with a dozen tables on maps full of lights. Without the settings the backend took 940 MB to 1 GB. With them, and held to 768 MB, it got through each of three runs with about 690 MB. A quieter server saves less.

To go back, run `pm2 delete cozyvtt-backend`, then `pm2 start dist/server.js --name cozyvtt-backend` and `pm2 save` from the `backend` folder.

### 5. Serve with Nginx

Create `/etc/nginx/sites-available/cozyvtt`:

```nginx
# The live table's address for the page's security policy below: this
# server's own name, written only when the browser sent a well-formed one.
map $host $csp_socket_sources {
    ~^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)$  "ws://$host:* wss://$host:*";
    default                            "";
}

server {
    listen 80;
    server_name your-domain.com;
    return 301 https://$server_name$request_uri;
}

server {
    # nginx 1.25.1 and later prefer "listen 443 ssl;" with "http2 on;" on the
    # next line; this form works on older versions too.
    listen 443 ssl http2;
    server_name your-domain.com;

    ssl_certificate     /etc/letsencrypt/live/your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         HIGH:!aNULL:!MD5;

    # Headers for everything nginx answers except the app page, which sets its
    # own full set in "location /" below.
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options SAMEORIGIN always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;

    # Must be >= the largest MAX_*_SIZE_MB in .env, plus a few MB of overhead
    client_max_body_size 55M;

    # Compress text on the way out: the app's scripts and styles, and the
    # backend's JSON, shrink to about a third. Leave the version out of answers.
    gzip            on;
    gzip_comp_level 5;
    gzip_min_length 1024;
    gzip_vary       on;
    gzip_types      application/json text/css application/javascript image/svg+xml text/plain;
    server_tokens   off;

    # Backup restore → backend: a whole instance backup, up to 4 GB, passed
    # straight through (the backend refuses anyone but an admin before reading
    # it), with time to load it
    location /api/admin/backups/restore {
        proxy_pass              http://127.0.0.1:4000;
        proxy_http_version      1.1;
        proxy_set_header        Host              $host;
        proxy_set_header        X-Real-IP         $remote_addr;
        proxy_set_header        X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header        X-Forwarded-Proto $scheme;
        client_max_body_size    4096M;
        proxy_request_buffering off;
        proxy_read_timeout      600s;
        proxy_send_timeout      600s;
    }

    # Campaign import and its preview → backend: an archive is up to 500 MB,
    # passed straight through (the backend refuses anyone not signed in before
    # reading it), with time to unpack it
    location /api/campaigns/import {
        proxy_pass              http://127.0.0.1:4000;
        proxy_http_version      1.1;
        proxy_set_header        Host              $host;
        proxy_set_header        X-Real-IP         $remote_addr;
        proxy_set_header        X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header        X-Forwarded-Proto $scheme;
        client_max_body_size    512M;
        proxy_request_buffering off;
        proxy_read_timeout      300s;
        proxy_send_timeout      300s;
    }

    # Making a backup → backend: it answers only once the backup is written
    location /api/admin/backups {
        proxy_pass              http://127.0.0.1:4000;
        proxy_http_version      1.1;
        proxy_set_header        Host              $host;
        proxy_set_header        X-Real-IP         $remote_addr;
        proxy_set_header        X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header        X-Forwarded-Proto $scheme;
        proxy_read_timeout      600s;
        proxy_send_timeout      600s;
    }

    # Health check → backend, so an uptime monitor gets the backend's own
    # answer (503 when the database is unreachable) and not the web page
    location = /health {
        proxy_pass         http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 10s;
    }

    # API → backend
    location /api/ {
        proxy_pass         http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
    }

    # WebSocket → backend
    location /socket.io/ {
        proxy_pass         http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade           $http_upgrade;
        proxy_set_header   Connection        "upgrade";
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 86400s;
    }

    # Frontend static files (SPA)
    location / {
        root  /path/to/cozyvtt/frontend/dist;
        index index.html;
        # A folder in the build, such as assets/, is also the address of an app
        # page (/assets is the Asset Library), so a path that names a folder
        # serves the app too; without this line, reloading that page gives
        # "403 Forbidden".
        if (-d $request_filename) {
            rewrite ^ /index.html last;
        }
        try_files $uri /index.html;

        # The app page's own security headers: the same ones the Docker setup
        # sends from frontend/security-headers.conf. HSTS is repeated here
        # because a location that sets any header of its own loses the ones
        # set in the server block above.
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
        add_header Content-Security-Policy "default-src 'self'; script-src 'self'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' $csp_socket_sources; media-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
        add_header X-Frame-Options "DENY" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()" always;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/cozyvtt /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

`sudo nginx -t` should print `syntax is ok` and `test is successful`.

**The security headers in `location /` matter.** The Docker setup sends them from the frontend container, which a manual install does not have, so without them the app page has no Content-Security-Policy: nothing stops a script injected through some other flaw from running. They go on the page only, because the backend sets its own on `/api`, and a `frame-ancestors 'none'` on the PDFs it serves would stop the document reader from showing them. nginx drops the server block's headers from any location that sets one of its own, so a location you add yourself (to cache pictures, say) needs the same lines repeated in it. Check that they arrive:

```bash
curl -sI https://your-domain.com/ | grep -i -e content-security -e permissions-policy -e x-frame
```

It should print three lines. These lines are a copy of `frontend/security-headers.conf`, so after an upgrade compare them with that file.

**Backups need PostgreSQL's command-line tools.** The Admin Panel's **Create Backup** and restore run `pg_dump` and `psql` on the machine the backend runs on. The `postgresql-15` package from step 2 brings them; `pg_dump --version` should print 15 or higher. If it says command not found, install `postgresql-client-15` from the same repository.

---

## Environment Configuration

### Generating Secrets

```bash
# Generates a SESSION_SECRET. Run once and paste into .env.
openssl rand -hex 32
```

### Setup token (optional)

`SETUP_TOKEN` is the token the setup wizard asks for on a fresh install. It is optional: left unset, the backend makes one at start and prints it in its log (see [Complete the setup wizard](#4-complete-the-setup-wizard)). Set it only if you want to choose the value yourself, for example in an automated install. Once setup has run it is never read again, so you can remove it from `.env`.

### SMTP Setup (Optional)

Email is required for password resets and invitations. Configure in `.env`:

```env
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=noreply@your-domain.com
SMTP_PASS=your-smtp-password
SMTP_FROM="CozyVTT <noreply@your-domain.com>"
SMTP_SECURE=false   # true for port 465 (TLS), false for port 587 (STARTTLS)
APP_URL=https://your-domain.com
```

Email counts as set up only when `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS` are **all** set. A mail server that needs no login, such as a relay on your own network, is not supported: leave the user or password empty and the **Settings** tab of the Admin Panel says **Not configured** and names the three settings, there is no **Send Test Email** button, and password-reset and invitation emails stay off, whatever else you set. `SMTP_PORT` defaults to 587 and `SMTP_SECURE` to `false`.

Test it after deploying with **Send Test Email** on the **Settings** tab of the Admin Panel. A mail server that has not taken an email in ten seconds counts as not reached, and the page then says that the email was not sent.

#### What SMTP unlocks

| Feature | With SMTP | Without SMTP |
|---|---|---|
| **Adding a user** | **Invite User** — they get an email with a link and choose their own password. Nobody else ever sees it. | **Create User** — a temporary password is generated and shown to you once, to hand over yourself; you are asked before you leave the page with it on screen |
| Password resets (self-service) | User clicks **Forgot password?** on the sign-in page and gets a reset link | Unavailable — the user has to ask an admin |
| Password resets (admin) | Email the user a reset link, or generate a temporary password | Generate a temporary password from the Users tab. It shows under the user it was made for, or above the list when a search hides them, and while it is on screen you are asked before you leave the page or press **Pwd**, **MFA** or delete on a user's row |
| Campaign invitations | Appear on the player's dashboard. The game master (GM) may *optionally* tick a box to email them as well | Appear on the player's dashboard; the email option is disabled and says why |

**Campaign invitations do not depend on SMTP.** A GM invites someone who already has an account, and the invitation shows up on that player's dashboard for them to accept — no link is involved and nothing needs to be shared by hand. As of 1.2.2 the accompanying email is opt-in per invitation and off by default, so a campaign runs perfectly well on an instance with no mail server. This is the opposite of the *account* invitations in the row above, which are an email or nothing.

Either way, an account created by an admin **must set its own password on first sign-in** — the
temporary password works for nothing else, so an admin never keeps usable access to someone's
account. Invitation links are valid for **7 days**; use **Invite** on the Users tab to send a fresh
one if it expires.

### Your own proxy settings

The bundled proxy (the `nginx` service) carries CozyVTT's settings inside its image. Three places take settings of your own. Use the first that does the job:

1. **`.env`**, for the two settings most servers change: `NGINX_MAX_BODY_SIZE` ([Upload Size Limits](#upload-size-limits)) and `NGINX_TRUSTED_PROXIES` ([Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits)). Run `docker compose up -d` after changing one.

2. **A file of your own in `nginx/conf.d/`**, for anything else nginx accepts, HTTPS among them ([SSL/TLS with Let's Encrypt](#ssltls-with-lets-encrypt)). Every file there whose name ends in `.conf` is read after CozyVTT's own settings. git ignores the folder and an upgrade never changes it. Run `docker compose restart nginx` after changing one.

3. **Your own copy of `nginx/nginx.conf`, `nginx/locations.conf` or `nginx/trusted-proxies.envsh`**, only for a change to CozyVTT's own rules that the first two cannot make. Those files are inside the proxy image, so the copy in your folder is read only when an image is built from it. What you do depends on how you update:

   - **You build on your server** (`docker compose up -d --build`): your edited file is built into the image each time, with nothing more to do.
   - **You run the published images** (`docker compose pull`): the published proxy image holds CozyVTT's files, and your edited copy is not read. To have it read, mount it over the image's copy. Put this in `docker-compose.override.yml` (see [Updating after you've edited `docker-compose.yml`](#updating-after-youve-edited-docker-composeyml) for that file), with only the line for the file you changed:

     ```yaml
     services:
       nginx:
         volumes:
           - ./nginx/nginx.conf:/etc/nginx/templates/default.conf.template:ro
           - ./nginx/locations.conf:/etc/nginx/cozyvtt/locations.conf:ro
           - ./nginx/trusted-proxies.envsh:/docker-entrypoint.d/19-cozyvtt-trusted-proxies.envsh:ro
     ```

     Then `docker compose up -d`. After a later change to a mounted file, run `docker compose up -d --force-recreate nginx`.

     The file must be there before you start. On an install with no copy of the repository the folder has no `nginx/nginx.conf`, and Docker makes an empty folder of that name in its place, which nginx cannot read, so the proxy does not start. Fetch the release's file first and edit that, with the version you run in place of `v1.10.0`:

     ```bash
     curl -fsSL -o nginx/nginx.conf https://raw.githubusercontent.com/CheekyChinchilla/CozyVTT/v1.10.0/nginx/nginx.conf
     ```

     Such an install has no `git pull` to tell it that a release changed the file: compare your copy with the new release's at each update.

   The third file, `nginx/trusted-proxies.envsh`, is a short script that turns `NGINX_TRUSTED_PROXIES` into nginx's lines. There is rarely a reason to change it. An edited copy behaves as the other two do: built in when you build, and with the published images read only if mounted, with the third line above. It must keep its permission to run (`chmod +x nginx/trusted-proxies.envsh`), or nginx skips it and treats every proxy as a stranger.

   Either way your copy no longer follows CozyVTT's releases: a fix to that file reaches you only when you take it into your copy, and `git pull` stops when a release changes the file you edited ([`git pull` refuses to update because of local changes](#git-pull-refuses-to-update-because-of-local-changes)). That is the reason to prefer the first two.

To see the settings nginx is running with, your own included: `docker compose exec nginx nginx -T`.

### Upload Size Limits

```env
MAX_MAP_SIZE_MB=50
MAX_TOKEN_SIZE_MB=5
MAX_AUDIO_SIZE_MB=20
MAX_AVATAR_SIZE_MB=2
MAX_DOCUMENT_SIZE_MB=50

# Request body cap for the bundled Nginx — must be >= the largest limit above
# plus ~5 MB of multipart overhead (a Universal VTT import needs more: see below)
NGINX_MAX_BODY_SIZE=55M
```

These take effect on `docker compose up -d` (no image rebuild needed): the backend enforces them, and the app fetches them at runtime for the Admin Panel and the upload dialog. Values that aren't a positive number are ignored, with a warning in the backend log.

Whatever these say, a map, token or avatar picture can be at most 16,384 pixels on each side, and an animated one at most 1,000 frames and 200 million pixels across them for a map (50 million for a token or avatar); raising a size limit does not raise these (see [Asset Types](USER_GUIDE.md#asset-types) in the User Guide).

`MAX_DOCUMENT_SIZE_MB` covers the PDF, text and Markdown files in the document library. Core rulebooks often run past 50 MB; if your group's do, raise this one and `NGINX_MAX_BODY_SIZE` together.

**Universal VTT imports need more room than the map limit.** A `.uvtt` file carries its picture as text, which is about a third (4/3) bigger than the picture itself. CozyVTT accepts a `.uvtt` file of up to the map limit times 4/3, plus 8 MB for the walls and lights (about 75 MB with the default `MAX_MAP_SIZE_MB=50`), and answers a larger one with a message saying so. With the default `NGINX_MAX_BODY_SIZE=55M`, the proxy refuses any `.uvtt` file over 55 MB with a 413, which means a picture larger than about 40 MB, although a plain map upload of up to 50 MB works. To let through every file CozyVTT accepts, multiply `MAX_MAP_SIZE_MB` by 4/3 and add 10: that covers the 8 MB for walls and lights and leaves a little over for the way the browser wraps the upload. With the default map limit, set `NGINX_MAX_BODY_SIZE=76M`. Whatever the limit, each import waits at most 20 seconds for its turn behind other GMs' imports and has 30 seconds to finish once it starts, so that one slow import cannot hold up every other GM's. Past either limit nothing is saved, and the GM's Map Library shows "Another map import is running on the server. Try again in a minute." or "This map import took longer than 30 seconds and was stopped, so nothing was saved. Try again in a minute." That answer comes at most 50 seconds after the upload has reached the backend, within the 60 seconds the bundled nginx waits for it. A proxy of your own must wait at least that long, or the GM sees only "Failed to import UVTT file."

**If you raise a limit, raise the proxy limit too.** A file larger than the proxy's body cap is rejected with an HTTP 413 before it ever reaches CozyVTT:

| Setup | What to change |
|---|---|
| Bundled Nginx (default `docker-compose.yml`) | Set `NGINX_MAX_BODY_SIZE` in `.env`, then `docker compose up -d` |
| Your own Nginx | `client_max_body_size` in your server block |
| Traefik | `buffering.maxRequestBodyBytes` middleware (defaults to unlimited) |
| Caddy | `request_body { max_size ... }` |
| Cloudflare proxy / Tunnel | Hard 100 MB cap on Free/Pro — not configurable |

**Campaign archives have a limit of their own.** Importing a campaign accepts an archive of up to 500 MB, and the bundled nginx gives the import its own body limit of 512 MB, so `NGINX_MAX_BODY_SIZE` does not have to be that large. If you use your own proxy, give `/api/campaigns/import` that limit as described under [Minimum proxy requirements](#minimum-proxy-requirements).

The backend logs its effective limits at startup and warns when they exceed the configured proxy cap:

```
Upload limits: MAP 50MB, TOKEN 5MB, AUDIO 250MB, AVATAR 2MB, DOCUMENT 50MB
NGINX_MAX_BODY_SIZE=55M is smaller than the largest upload limit AUDIO (250 MB). ...
```

The Admin Panel shows the same numbers under **Settings → Upload Size Limits**, along with the body size your proxy needs.

### Campaign Import and Export Limits

A campaign archive (the `.cozyvtt` file made by **Export Campaign** and read by **Import**) can be up to 500 MB, and the server reads all of it. So each user may, in any hour:

- preview 20 archives (the step where the import window shows what an archive holds),
- import 20 campaigns,
- export 20 campaigns,

and run only one of these at a time. Moving a campaign to another server takes one preview and one import, so a real table never comes near these numbers; they are there to stop a script. Someone who reaches one is told how many minutes to wait.

To change the number, set this in `.env` (it is the same number for all three):

```env
CAMPAIGN_ARCHIVE_RATE_LIMIT=20
```

Then apply it with `docker compose up -d`. Leave it out and the default of 20 applies. A value that is not a whole number above zero is ignored, with a warning in the backend log.

Uploading pictures, sound and documents, and importing Universal VTT maps, are not counted here. They have their own limit of 30 a minute per user, set with `ASSET_UPLOAD_RATE_LIMIT` in the same way. A value that is not a whole number above zero is ignored there too, with a warning in the backend log.

### Backend memory

The backend container may use up to 768 MB of memory, and Node gives about half of that to the work in hand at once, such as a campaign archive being read. This is the most it may have: it takes far less most of the time, and only 256 MB is set aside for it. Every kind of large work at the same moment fits in it. In ten tests out of ten the backend came through five people uploading pictures and long documents, importing and exporting campaigns and maps, saving long sheets and opening full maps at once, with a dozen tables on maps full of lights. If your `.env` has a `BACKEND_MEMORY_LIMIT` line, that value still applies.

**On a server with 1 GB of memory, set it to 512M.** The database, nginx and the system need the rest. Ordinary play fits in 512 MB, and so does each kind of large work on its own. Several hostile accounts doing all of it at the same moment can bring the backend to its limit. Docker then ends it and starts it again: every table loses its connection, and the pages reconnect by themselves once the backend is back. What was saved is kept. An upload, an import or a change that was under way has to be made again.

**Without Docker nothing limits the backend's memory,** and it takes more there than in the container: about 1 GB for that same large work, where the container took up to 680 MB. [An optional step](#optional-use-less-memory-under-heavy-work) brings it down.

**On a server with memory to spare**, raise it if importing a large campaign fails or the backend restarts during one.

To set it:

1. Add this line to `.env`, with the size you want (`512M`, `1G`, `2G`):

   ```env
   BACKEND_MEMORY_LIMIT=1G
   ```

2. Apply it:

   ```bash
   docker compose up -d
   ```

   The backend is recreated with the new limit. `docker stats` shows it in the **MEM USAGE / LIMIT** column.

It cannot go below **256M**, the amount reserved for the backend: with a smaller value Docker does not start the backend at all, and `docker compose up -d` says "Minimum memory limit can not be less than memory reservation limit". Leave the line out and the default of 768M applies. A limit set in `docker-compose.override.yml` still takes precedence.

### Other settings

The rest of what the backend reads from its environment. Every one is optional; leave it out and the default applies. On Docker, set the ones marked **Yes** in `.env` and apply them with `docker compose up -d`. The ones marked **No** are not passed to the backend container, so setting them in `.env` does nothing there; they are for an install without Docker (`backend/.env`).

| Setting | Default | What it does | Docker |
|---|---|---|---|
| `SESSION_MAX_AGE` | `3600000` (1 hour) | How long a sign-in lasts without a request, in milliseconds | Yes |
| `REMEMBER_ME_MAX_AGE` | `2592000000` (30 days) | How long a **Remember me** sign-in lasts, and the longest any sign-in lasts, in milliseconds. A game tab left open is disconnected within a minute of that limit | Yes |
| `RATE_LIMIT_MAX_REQUESTS` | `300` | Requests per minute to `/api` from one address | Yes |
| `ASSET_UPLOAD_RATE_LIMIT` | `30` | Uploads per minute per user | Yes |
| `LOG_LEVEL` | `info` (`debug` in development) | How much the backend logs: `debug`, `info`, `warn` or `error` | Yes |
| `PORT` | `4000` | The port the backend listens on | No: the compose file sets 4000 |
| `NODE_ENV` | none, which runs the backend as `development` | Set it to `production` on a real instance. Anything else accepts a weak `SESSION_SECRET` with only a warning and writes no files to `backend/logs/` | No: the compose file sets `production` |
| `UPLOAD_DIR` | `uploads` | Where uploaded files are stored, relative to the backend folder | No: change the uploads volume in `docker-compose.override.yml` instead; [Database Backups](#database-backups) shows how that file works |
| `BACKUP_DIR` | `backups` | Where the Admin Panel writes backups (see [File Storage](#file-storage)) | No: change the backups volume instead |
| `INSTANCE_NAME` | none | The name emails use while the **Instance Name** in **Admin → Settings** is empty or still CozyVTT | No |
| `FRONTEND_URL` | none | An older name for `APP_URL`, read only when `APP_URL` is not set | No: the compose file always sets `APP_URL` |
| `ALLOW_PASSWORD_AUTHENTICATION` and the eighteen `OIDC_*` settings | none: the Admin Panel decides | Signing in through an identity provider. Each one set overrides its field under **Admin → Settings → Sign-in**; [Settings in the environment](OPENID_CONNECT.md#settings-in-the-environment) lists them | Yes |
| `NODE_EXTRA_CA_CERTS` | none | A certificate authority of your own for the backend to trust, for an identity provider whose certificate it signed | No: [set it in `docker-compose.override.yml`](OPENID_CONNECT.md#a-provider-whose-certificate-your-own-authority-signed-optional) |

The instance's name is not an environment setting: set it in the setup wizard or in **Admin → Settings → Instance Name**. It is the browser tab's title and is used in every email the instance sends.

`VITE_ALLOWED_HOSTS` in `.env.example` is for the development stack only ([DEVELOPMENT.md](DEVELOPMENT.md)); the production stack does not read it.

`COZYVTT_IMAGE_TAG` is read by Docker Compose, not by the backend: it chooses which published images to run, and is left unset on most installs. See [Running another published version](#running-another-published-version-advanced).

---

## File Storage

Uploaded files are stored at `backend/uploads/`. In the Docker setup this directory is bind-mounted from the host, so files survive container restarts and image rebuilds. Keep it on a disk that stays: on a drive that gets unplugged, a network folder that drops out, or a folder the server empties when it restarts, pictures and documents go missing and uploads fail.

Back up `backend/uploads/` alongside your database dumps. See [Database Backups](#database-backups) below.

**Watch the disk the uploads are on.** CozyVTT does not limit how much one account can upload in total (there is no per-user storage quota yet; it is planned as an admin setting). What stops a runaway account is the upload rate limit, and what tells you the disk is filling is the Admin Panel: its **System Overview** shows how much space is free on the disk that holds `backend/uploads/`, and once that disk is more than 80% full it shows a red warning saying so. A full disk makes uploads fail, and on most installs the backups and the database are on the same disk and stop working too. To check by hand, run:

```bash
df -h backend/uploads
```

The `Use%` column is the same number the Admin Panel's **Dashboard** tab shows. If it is high, delete files nobody needs from the **Assets** tab (including **Leftover Files**), delete old backups from **Backups**, or move `backend/uploads/` to a larger disk.

A file can be left in `backend/uploads/` with no asset naming it, for example when a restored backup brings back files its database does not know. The **Assets** tab of the Admin Panel lists these under **Leftover Files** and can delete them after asking; see [Files with no owner, and leftover files](USER_GUIDE.md#files-with-no-owner-and-leftover-files-admins) in the user guide.

Instance backups made from the Admin Panel are written to `backend/backups/`, **not** inside `uploads/`: a backup holds every credential on the instance, while `uploads/` is media you may sync anywhere. Versions before 1.5.0 wrote them to `backend/uploads/backups/`; if you have backups there, move them to `backend/backups/`, which is the only directory the Admin Panel lists now. Both folders belong to the container's user, so on Docker the move needs `sudo`, run through `sh -c` so that the `*` is read by an account that can see into the folder, and the `chmod` makes the moved backups readable by that user alone, as new ones are:

```bash
sudo sh -c 'mv backend/uploads/backups/*.zip backend/backups/ && chmod 600 backend/backups/*.zip'
```

Without Docker, `backend/backups/` appears the first time the Backups tab is opened; to move them before that, create it with `mkdir -p backend/backups && chmod 700 backend/backups`, then run the part in quotes on its own, without `sudo sh -c`.

On an install without Docker the backend writes them to a `backups` folder in its working directory (`backend/backups`, beside `uploads`); set the `BACKUP_DIR` environment variable to put them somewhere else. A folder inside the uploads directory is refused, and the backend will not start with one. The Docker setup keeps them at `backend/backups/` on the host and does not pass `BACKUP_DIR` through.

Because a backup holds every credential on the instance, the backend keeps the folder and each file in it readable by its own user alone (the folder is mode `700`, each backup `600`), and `backup.sh` does the same for its folder and the dumps in it, including any an earlier version left readable. While a backup or a restore runs, the working copy of the database it keeps in the system's temporary folder (`/tmp` unless `TMPDIR` says otherwise) sits in a folder of its own with the same protection, and is removed when it finishes, whether it worked or not. On a Docker host that user is the container's `appuser`, so copying a backup off the machine by hand needs `sudo`; downloading it from the Admin Panel needs nothing. The database password is never on a tool's command line either: `pg_dump` and `psql` read it from their environment, where the process list cannot show it.

If the backend is stopped part-way through a backup or a restore (killed, or the machine loses power), its temporary folder (`cozyvtt-db-…` or `cozyvtt-restore-…`) is left behind. On Docker, the backend's `/tmp` is a volume of its own, `backend_tmp`, which outlives the container, and the backend removes such a folder each time it starts, for example with `docker compose restart backend`. On a manual install it stays until you delete it.

For large or multi-server deployments, consider mounting an S3-compatible object store (MinIO, AWS S3) as a FUSE filesystem at `backend/uploads/`. No code changes required.

---

## Per-User Permissions

Beyond the platform role (Admin / User), three permissions are granted individually from **Admin Panel → Users**, as pill toggles beside each user's role. All three default to off, including on upgrade, and none appears for admins, who have them implicitly. **API Keys** appears only while **Allow API Keys** is on in **Settings**.

| Permission | Grants |
|---|---|
| **Global Assets** | Upload, re-scope and delete instance-wide assets that every user can see |
| **Templates** | Edit or delete anyone's character template, not just their own — for curating what users have published |
| **API Keys** | Make personal API keys, so a script can act as that account (see [API keys](USER_GUIDE.md#api-keys)); taking it away stops the account's keys at once |

Grant the first two sparingly: both write content visible to every user on the instance. Revoking any of them takes effect on the user's next request; they do not need to sign out.

The **USER** / **ADMIN** pill beside a name changes that person's role, and it asks first: making someone an administrator spells out what that gives them, and taking it away says they lose the Admin Panel. Nothing changes until you confirm.

An instance always keeps at least one admin who can sign in. While you are the only one, you cannot remove your own admin role or delete your own account; promote another user to **Admin** first. An admin still waiting for approval does not count until you approve them, since they cannot sign in. Once setup has run, only an admin can make someone an admin, or your identity provider's groups where an administrators' group is set (see [Roles and permissions](OPENID_CONNECT.md#roles-and-permissions)), so this is what stops an instance ending up with nobody able to manage it.

---

## Database Backups

<!-- The heading below was "Via Admin Dashboard": this keeps links made to it working. -->
<a id="via-admin-dashboard"></a>

### Via the Admin Panel

**Admin Panel → Backups → Create Backup** generates a ZIP holding a `pg_dump` of the database and every uploaded file, which you can download for offsite storage. It is written to `backend/backups/` on the host, which the backend creates and takes ownership of on its first start, so there is nothing to make by hand. The bin beside a backup in the list deletes that file for good; it asks first, naming the file.

**A backup too large for the Admin Panel's restore is said to be one when it is made.** The restore takes a backup of at most 4 GB that unpacks to at most 10 GiB in at most 100,000 files. **Create Backup** still makes and keeps a larger one, and says so on screen and in the backend log (`Backup made that the Admin Panel cannot restore`); restore such a backup from the command line, as "To restore anyway" below describes, and keep making backups by script too (see [Via the included scripts](#via-the-included-scripts)).

Only what is inside `backend/uploads/` itself goes into a backup. If you have put a symbolic link there (a shortcut to a folder on another disk, say), the backup leaves the link and everything it points to out, and the backend log names it with the line `The backup left out something in the uploads folder that is not a file or a folder`; back that folder up on its own. A file or folder you copied in by hand whose name has two dots in a row or a backslash in it, or whose name in the backup (`uploads/` and its path inside `backend/uploads/`) would be longer than 1,024 bytes (folders nested very deep), is left out too, since a restore refuses such a name, and the log names it with the line `The backup left out something in the uploads folder whose name a restore refuses`; rename it if you want it in the backup. The files CozyVTT stores itself never have such names.

**Backups are never deleted automatically.** Every backup made with **Create Backup**, and the database-only backup each restore makes first, stays in the folder until you delete it with the bin. A backup holds every uploaded file, so each one is about as large as `backend/uploads/`, and the folder grows with every backup: delete the ones you no longer need, or download them for safekeeping and then delete them. Watch the disk space with `df -h backend/backups`. (The 30-day pruning of the backup script below applies only to the script's own `cozyvtt_*.sql.gz` files.)

A backup keeps the instance as it was when it was made. An account deleted since is still in it, with its email address, characters and files, and restoring that backup brings the account back; the admins' activity log is in it too, and it keeps every line for as long as the instance exists (see [The activity log](USER_GUIDE.md#the-activity-log-admins)). Delete old backups you no longer need if that matters to you.

To keep them in another folder under Docker, name that folder in a small file of your own, `docker-compose.override.yml`, next to `docker-compose.yml`. Docker Compose reads it automatically on top of the shipped file, and `git pull` never touches it.

**Do not start from `docker-compose.override.example.yml` for this.** That example is for running your own reverse proxy: it switches off the bundled nginx, and on a default install that takes your site offline.

First, check whether you already have an override file. From the CozyVTT folder:

```bash
ls docker-compose.override.yml
```

**If it says `No such file or directory`** (the usual case on a default install), create the file with only these lines, using your own folder in place of `/srv/cozyvtt-backups`:

```bash
cat > docker-compose.override.yml <<'EOF'
services:
  backend:
    volumes:
      - /srv/cozyvtt-backups:/app/backups
EOF
```

**If it prints `docker-compose.override.yml`**, you already have one, usually from setting up an external reverse proxy. Do not run the command above, which would replace it. Open it in a text editor instead (for example `nano docker-compose.override.yml`) and add the two `volumes:` lines to its `backend:` section, lined up with `ports:`, leaving everything else as it is; a second `backend:` does not work. With the example file's proxy settings, the result looks like this:

```yaml
services:
  nginx:
    profiles: ["disabled"]
  backend:
    ports:
      - "127.0.0.1:4000:4000"
    volumes:
      - /srv/cozyvtt-backups:/app/backups
  frontend:
    ports:
      - "127.0.0.1:8080:80"
```

Your line names the same place inside the container as the shipped `./backend/backups` line (`/app/backups`), so it replaces that line instead of adding to it. Apply it and check the result:

```bash
docker compose up -d
docker compose config | grep -B1 'target: /app/backups'
```

It should print your folder once, like this:

```
        source: /srv/cozyvtt-backups
        target: /app/backups
```

On a default install, also check the site is still up:

```bash
docker compose config --services
```

The list should include `nginx`, the bundled web server that answers your visitors. If it is missing, your override file is switching nginx off (it holds the `profiles: ["disabled"]` line from the example file); take the `nginx:` line and the `profiles:` line under it out of the file and run `docker compose up -d` again.

The backend takes ownership of the new folder when it starts and makes it private to itself. On a NAS or USB drive that does not accept Linux owners or permissions, it cannot; it still starts, and its log (`docker compose logs backend`) says so. Backups there are then readable by whoever can read that drive, so choose one only you can reach. Backups already in `backend/backups/` stay there; to move the ones you want to keep:

```bash
sudo sh -c 'mv backend/backups/*.zip /srv/cozyvtt-backups/'
```

**Do not pick a folder inside `backend/uploads/`.** A backup holds every credential on the instance, and `uploads/` is the folder you may sync or copy anywhere. Under Docker nothing stops you: the backend sees only its own `/app/backups` and cannot tell where that is on the host. `BACKUP_DIR` applies only to an install without Docker, and there a folder inside the uploads directory is refused.

**Admin Panel → Backups → Restore** replaces the database with the backup's, copies the backup's uploaded files over the existing ones (a file the backup does not have is left where it is), then runs this version's migrations and converts a backup's Horror d100 characters and templates from before 1.7.0 to the rebuilt sheet, so a backup from an older CozyVTT can be restored into a newer one and is brought up to date on its own, with no restart. A backup made by any version from 1.5.0 to 1.7.0 restores this way, and ends up as an instance upgraded to this version does: the game systems and the GM's role under their current names, the game systems in a table of their own, and every Horror d100 sheet converted with its original values kept. If either step fails, or some sheets could not be converted, the restore says the backup was restored but is not complete (with how many sheets, which the backend log names), and asks you to restart the backend, which runs both again. A sheet that could not be converted is still shown in the rebuilt shape meanwhile.

Before anything is touched, the file is checked: its name must end in `.zip`, it must be a ZIP archive of at most 4 GB that unpacks to at most 10 GiB in at most 100,000 files, each with a name of at most 1,024 bytes that the server can write (a damaged backup can hold a file and a folder of the same name), and its database must be a complete `pg_dump` of a CozyVTT database, holding nothing but SQL. A file that fails any of these is refused with the reason on screen, and nothing has changed. Only one restore runs at a time: while one is running, a second restore, and **Create Backup**, are refused until it has finished. A backup of the database as it is at that moment is then written to the backup list (database only, named like any other backup), so restoring the wrong file can be undone by restoring that one; the restore names it when it finishes. Just before the database is replaced, the server checks again that you are still an administrator and still signed in; if you signed out meanwhile, or a new password ended your sign-in, nothing is restored, and the page says so. Sign in again in another tab, and the file you chose is still there to restore. A slow upload does not sign you out. The database is loaded in a single step that is undone as a whole if any part of it fails, so a backup that cannot be applied leaves your existing data untouched. If the load is cut off instead, such as by a lost connection to the database, the server cannot tell whether it was finished: the page then says that the database may have been replaced, and asks you to restart the backend and see which one is there. The reason is in the backend log:

```bash
docker compose logs backend | grep -i restore
```

**A backup made by CozyVTT 1.5.4 or earlier can be refused for one file's name.** Those versions put a file copied into `backend/uploads` by hand into the backup even when its name had two dots in a row or a backslash in it, and the restore refuses such a backup whole, with **The archive has an unsafe file path, which a backup never has** and the file's name, and changes nothing. Restore it from the command line instead, as the next paragraph describes from "To restore anyway": those commands take the whole backup, that file included. Backups made since leave such a file out, as described above.

**If the Admin Panel cannot back up the database as it is, it restores nothing.** That backup is what lets a restore be undone, so without it the Admin Panel stops and says so. It happens when the database itself is damaged, or when it runs a newer PostgreSQL than the backend's tools (the log then says `server version mismatch`). If the message names the backups folder instead, the backend cannot write there: fix the folder's owner or free space on its disk and try again, which keeps the undo. The same message, saying nothing was changed, can also come before any of this, when the uploaded backup itself cannot be saved in that folder. To restore anyway, take the database out of the Admin Panel's backup and load it with the restore script, which asks you to confirm and makes no copy first. The commands below read the backup from `backend/backups/`. A backup you uploaded from your own computer is not kept on the server, so copy it there first (for example `scp backup-2026-01-01T03-00-00.zip you@your-server:`) and use its path in place of `backend/backups/…` in both `unzip` lines. With the file in your own home folder, the first `unzip` line needs no `sudo`; keep `sudo` on the second, because on Docker `backend/uploads` belongs to the container's user. From the CozyVTT folder, with the stack running and your backup's name in place of the example:

```bash
(umask 077; sudo unzip -p backend/backups/backup-2026-01-01T03-00-00.zip database.sql | gzip > restore-me.sql.gz)
./backend/scripts/restore.sh restore-me.sql.gz
```

Then put the backup's uploaded files back over the existing ones, restart the backend straight away (the restart brings an older backup up to this version and converts its Horror d100 sheets; until then the running backend cannot read a backup from an older version properly), and delete the working copy, which holds every credential:

```bash
sudo unzip -o backend/backups/backup-2026-01-01T03-00-00.zip 'uploads/*' -d backend/
docker compose restart backend
rm restore-me.sql.gz
```

A database-only backup (the kind a restore makes first) has no uploaded files, and the `unzip` for the uploaded files then says nothing matched; that is expected. If `unzip` is missing, install it (`sudo apt install unzip` on Debian or Ubuntu). Without Docker, run `restore.sh` with `DATABASE_URL` set, as in [Via the included scripts](#via-the-included-scripts), unpack the uploaded files into your uploads folder, run `cd backend && npx prisma migrate deploy` to bring an older backup up to this version (without Docker the backend does not do this when it starts), and restart the backend the way you run it, which converts its Horror d100 sheets.

**A restore signs everyone out.** Backups made from now on leave the login sessions out, and a restore empties whatever sessions an older backup carried, so a sign-in that was ended after the backup was made (a password change, a removed account) cannot come back with it. Every open game connection is dropped just before the database is replaced, and until the restore has finished nobody can reconnect and every page's requests are answered "The instance is being restored from a backup. Try again in a minute": a change someone made during the load would otherwise be written over the restored data. A file still being uploaded when the load begins is refused the same way. Everyone signs in again afterwards. Stopping play before you restore spares your players the interruption.

**A restore brings back the API keys the backup held.** Personal API keys are kept in every backup, so a script or tool that uses one goes on working after a restore. The other side of that: a key revoked since the backup was made works again, and a key made since is gone. The Admin Panel's restore says so when it finishes. Afterwards, sign in and open **Admin Panel → Settings → API keys on this instance**, and revoke any key there that should not be working, such as one you revoked because it leaked. A restore from the command line brings the keys back the same way and does not remind you, so check the list then too. See [API keys](USER_GUIDE.md#api-keys).

If the backend is stopped while a restore is running, the uploaded backup it was working from is left in the backups folder as `restore-temp-….zip`; it is deleted the next time the backend starts.

**Restore only backups made by the Admin Panel or by the backup script, on an instance you trust.** A backup is a set of instructions the database carries out with its owner's full rights. The restore refuses the database tool's own commands, and a line that starts with a copy statement that is not table data, but it cannot tell harmless SQL from harmful SQL. A file made to do harm can put anything at all in your database, and on the Docker setup it can also run programs inside the database container.

**If your `DATABASE_URL` names a schema** (it ends in `?schema=` and a name, as in [step 3 of the manual install](#3-configure-and-build)), a backup holds that schema alone, and a restore drops and recreates that schema alone: `public` and every other schema in the database are left as they were. The one exception is anything another program built on CozyVTT's tables, such as a view of them, or a foreign key in its own table pointing at one of them: the database removes it along with the schema, so make it again after a restore. A backup restores only onto an instance whose `DATABASE_URL` names the schema it came from; any other is refused with **This file cannot be restored because it is a backup of the database schema "…", and this instance keeps its data in the schema "…"**, and nothing changes. To move such a backup between schemas, set the same `?schema=` on the instance you restore it on. The backup and restore scripts below work with the `public` schema only and stop with a message if `DATABASE_URL` names another; use the Admin Panel. A file `backup.sh` made on such an install with 1.5.3 or earlier holds the whole database, and neither the Admin Panel nor the scripts restore it; see [Restoring an older script backup of an install that names a schema](#restoring-an-older-script-backup-of-an-install-that-names-a-schema).

A backup restores onto an instance whose database user has a different name, which is what moving to a new machine with a fresh `.env` produces: everything in it ends up owned by the instance's own database user. Restoring drops and recreates the database's `public` schema (or the schema `DATABASE_URL` names), which needs the database role to own the database and that schema. The Docker setup does that for you. On a manual install, make sure of it once, using your own database and user names if you chose different ones (in each command the `cozyvtt` after `-d` or `DATABASE` is the database, the one after `TO` the user). The second command is needed on PostgreSQL 14, and on a database first created on 14 and upgraded since; on newer ones it does no harm:

```bash
sudo -u postgres psql -c "ALTER DATABASE cozyvtt OWNER TO cozyvtt;"
sudo -u postgres psql -d cozyvtt -c "ALTER SCHEMA public OWNER TO cozyvtt;"
```

A manual install also needs a `psql` from August 2025 or later (PostgreSQL 13.22, 14.19, 15.14, 16.10, 17.6, or any 18): the restore runs in psql's restricted mode, which older releases do not have. With an older one the restore stops before changing anything, and the log says `invalid command \restrict`. The Docker image already has a recent one.

### Via the included scripts

Run these from the folder you installed CozyVTT into, with the stack running:

```bash
# Create a backup — written to ./backups/cozyvtt_YYYYMMDD_HHMMSS.sql.gz
./backend/scripts/backup.sh

# Restore one (this REPLACES the current database — it asks you to confirm)
./backend/scripts/restore.sh ./backups/cozyvtt_20260101_030000.sql.gz
```

Both notice that you are running under Docker and do the work inside the
database container, so you do **not** need PostgreSQL installed on the host.
Backups older than 30 days are pruned; set `BACKUP_RETAIN_DAYS` to change that.

**A restore either works completely or changes nothing.** The restore script
checks the backup file before it touches your database: the archive has to be
whole, and what is inside has to be a complete backup of a CozyVTT database
holding nothing but SQL. Anything else is refused with the reason, and nothing
has changed. It then replaces the database's contents in a single step that is
undone entirely if any part of it fails, so a backup that cannot be applied
leaves your existing data as it was. If the connection to the database is lost
meanwhile, the script cannot tell whether the restore was finished, and says so:
restart the backend and see which data is there. Ownership and permission lines from
another instance are ignored, as the Admin Panel's restore ignores them, so a
backup made under a different database user name still restores. Like the
Admin Panel's restore, the script runs `psql` in its restricted mode, which
needs a PostgreSQL release from August 2025 or later; on Docker that is the
database container's own `psql`, and `docker compose pull database` followed by
`docker compose up -d database` brings an older image up to date.

**Restart the backend as soon as a restore finishes.** The restore empties the
login sessions an older backup carried, as part of that same single step, so
every sign-in has ended and everyone signs in again. The backup's API keys come
back as it held them; once the backend is up, review **API keys on this
instance** in the Admin Panel's **Settings** tab (see the Admin Panel's restore
above). The script cannot reach
the running backend, though: a game table that is already open keeps its live
connection, with the identity and campaign role it had before the restore,
until the backend restarts. The restart also brings a backup from an older
CozyVTT up to this version and converts its Horror d100 sheets to the rebuilt
sheet. A backup from before 1.7.0 names the game systems and the GM's role as
older versions did, which the running backend cannot read, so most pages fail
until it restarts. A backup from 1.7.0 lacks what 1.8.0 added to the database,
so until the restart nobody can sign in (signing in shows an error), a dice
roll fails and the dice history does not load. A backup from 1.8.0 to 1.9.0
lacks what 1.10.0 added, so until the restart maps do not load, a dice roll
fails and the dice history does not load. The script prints the command
when it finishes:

```bash
docker compose restart backend
```

Without Docker, run `cd backend && npx prisma migrate deploy`, then restart the
backend the way you normally start it; the restart converts the sheets.

The script unpacks the whole backup into a working file before it loads
anything, in `/tmp` unless `TMPDIR` says otherwise, so that folder needs room
for the unpacked backup, which can be several times the size of the `.sql.gz`.
Where `/tmp` is small (it is held in memory on some systems), point it
somewhere with more room:

```bash
TMPDIR=/var/tmp ./backend/scripts/restore.sh ./backups/cozyvtt_20260101_030000.sql.gz
```

If you run CozyVTT without Docker, give them a `DATABASE_URL` instead:

```bash
DATABASE_URL="postgresql://user:pass@host:5432/cozyvtt" ./backend/scripts/backup.sh
```

Write the address exactly as the backend's `.env` has it. A password holding a character an address cannot carry as it is, such as `/`, `#`, `?` or `%`, is written percent-encoded there (`%2F` for `/`, `%25` for `%`), and the scripts decode it as the backend does. Leave out `:5432` and port 5432 is used.

Under Docker, the scripts take the database's user and name from
`DATABASE_USER` and `DATABASE_NAME` in their environment, not from `.env`, and
assume `cozyvtt` for both. If you changed either in `.env`, put the same values
in front of the command, for example:

```bash
DATABASE_USER=myuser DATABASE_NAME=mydb ./backend/scripts/backup.sh
```

### Via Command Line

If you would rather not use the backup script, this one command makes the same
backup by hand (with the default `cozyvtt` names; put yours in place of both if
you changed them):

```bash
(umask 077; docker compose exec -T database \
  pg_dump -U cozyvtt -d cozyvtt --no-owner --no-privileges \
    --exclude-table-data=public.session \
  | gzip > backup_$(date +%Y%m%d_%H%M%S).sql.gz)
```

The `umask 077` in brackets makes the file readable by you alone, as the script's are: it holds every password hash and MFA secret on the instance. (Password reset and invitation links are stored hashed, so a backup holds no working link.)

`--exclude-table-data=public.session` leaves the login sessions out, as the
Admin Panel and the script do, so restoring the file cannot sign back in someone
who was signed out after it was made.

To restore it, use `restore.sh` from the section above, which accepts this file
too. Piping this file straight into `psql` does not replace anything on an
instance that is already set up: its tables already exist, so the load fails,
and depending on the options it either changes nothing or leaves a mix of old
and new rows. `restore.sh` replaces the tables first, loads the backup in one
step that is undone if any part fails, and empties the login sessions.

### Restoring an older script backup of an install that names a schema

Only for a manual install whose `DATABASE_URL` ends in `?schema=` and a name, and only for a file `backup.sh` made with 1.5.3 or earlier. Those files hold the whole database, every schema in it, so the Admin Panel refuses them and the scripts stop at the `?schema=` address. Load one into a new, empty database and point CozyVTT at that. Your current database is not touched, so you can go back to it by undoing step 3.

1. Make the empty database, owned by CozyVTT's database user (use your own names if you changed them; the second `cozyvtt` is the user):

   ```bash
   sudo -u postgres createdb -O cozyvtt cozyvtt_restored
   ```

   It prints nothing if it worked.

2. Load the backup into it as that user, putting your file name and database password in place of the examples:

   ```bash
   gunzip -c backups/cozyvtt_20261001_020000.sql.gz \
     | psql "postgresql://cozyvtt:YOUR_PASSWORD@localhost:5432/cozyvtt_restored" -v ON_ERROR_STOP=1 -q
   ```

   It prints a short `set_config` table and stops. A line starting `ERROR:` means the load stopped there; drop the database with `sudo -u postgres dropdb cozyvtt_restored` and start again from step 1 once the cause is fixed. Running it as CozyVTT's user keeps everything it creates owned by that user, which the backend needs.

3. In `backend/.env`, change the database name in `DATABASE_URL` (the part after the last `/` and before `?`) to `cozyvtt_restored`. Keep the `?schema=` part as it is.

4. Bring the restored data up to this version and restart the backend the way you run it:

   ```bash
   cd backend && npx prisma migrate deploy
   ```

   It ends with `All migrations have been successfully applied` or `No pending migrations to apply`. Everyone signs in again afterwards.

5. Once you have checked your campaigns are there, make a backup from the Admin Panel's **Backups** tab. It holds your schema alone and restores as usual.

The new database also holds a copy of whatever other software kept in the old one; CozyVTT ignores it.

### Automated Daily Backups (cron)

Run the backup script from cron. It keeps 30 days of backups in `./backups`,
like it does when you run it by hand:

```bash
crontab -e

# Add this line: daily at 3 AM, with the output kept in backup.log
0 3 * * * cd /path/to/cozyvtt && ./backend/scripts/backup.sh >> backup.log 2>&1
```

Put the folder you installed CozyVTT into in place of `/path/to/cozyvtt`, and
the `DATABASE_USER=... DATABASE_NAME=...` prefix in front of the script if you
changed those names. The user whose crontab this is needs to be able to run
`docker compose` without `sudo`.

---

## Monitoring and Logs

### Container Logs

```bash
# Follow all containers
docker compose logs -f

# Backend only
docker compose logs -f backend

# Filter for errors
docker compose logs backend | grep -i error
```

Docker keeps each container's log in up to five files of 10 MB and deletes the oldest as it goes, so these logs cannot fill the disk. The limit is set by the `logging:` lines in `docker-compose.yml`. If you send container logs elsewhere with a different Docker log driver, set `logging:` for each service in your `docker-compose.override.yml`.

### Persistent Log Files

The backend writes structured JSON logs to `backend/logs/` on the host:

- `backend/logs/combined.log` — all log levels
- `backend/logs/error.log` — errors only

The backend rotates these files itself. When one reaches 10 MB it becomes `combined1.log` (or `error1.log`), the older ones move up a number, and the fifth and oldest is deleted, so the two logs take about 100 MB at most. The newest lines are always in the file without a number. There is nothing to set up: do not add a `logrotate` rule for this folder. If you added one for an earlier version, remove it. The backend keeps its files open, so a rule that renames them leaves it writing to the renamed file, and the space is not freed.

Each line is one JSON object. An error is written with its message and its stack trace (the list of places in the code it passed through), which is what makes a log worth attaching to a bug report:

```json
{"err":{"cause":{"message":"Connection terminated unexpectedly","name":"Error","stack":"Error: Connection terminated unexpectedly\n    at ..."},"clientVersion":"7.10.0","message":"Connection terminated due to connection timeout","name":"Error","stack":"Error: Connection terminated due to connection timeout\n    at ..."},"level":"error","message":"Error checking setup status","timestamp":"2026-10-15T06:16:47.132Z"}
```

To see the most recent errors:

```bash
tail -n 20 backend/logs/error.log
```

An error the backend has no way to recover from is written here too, as a line ending in `; stopping` (`Uncaught exception; stopping` or `Unhandled promise rejection; stopping`). The backend then exits, and Docker starts it again. If you see one, the line's stack trace is what to attach to a bug report. The log files are closed as the backend exits, so a further error in the second it takes to stop appears only in `docker compose logs backend`, as `Uncaught exception while stopping` or `Unhandled promise rejection while stopping`.

**What the logs hold.** Email addresses are cut to their first letter and their domain, such as `a***@example.com`, which is enough to tell accounts apart. Accounts, campaigns and maps are mostly named by their internal ids, and a few lines include a campaign's name. A value longer than 8,000 characters keeps only its first and last 4,000, so one oversized request cannot produce a huge line. The database's own errors are logged the same way, as `Database error` lines whose `target` names the kind of record and the operation, such as `character.findUnique`. Log files written by older versions can still hold full email addresses. To remove them, stop the backend, delete the files, and start it again; it begins new ones:

```bash
docker compose stop backend
sudo rm backend/logs/*.log
docker compose start backend
```

### Health Check Endpoint

```
GET /health
```

Returns `200 OK` when healthy:

```json
{
  "status": "healthy",
  "timestamp": "2026-01-01T00:00:00.000Z",
  "services": { "api": "ok", "database": "ok" }
}
```

Returns `503` with `"status": "degraded"` if the database is unreachable. Useful for uptime monitors and load balancer health probes.

This endpoint lives on the **backend**. The bundled Nginx forwards it, so on a default install it answers on the site's own address, which is what to point an uptime monitor at:

```bash
curl -s http://localhost/health
```

It is also reachable from inside the stack, which works whatever proxy is in front:

```bash
docker compose exec -u appuser backend wget -qO- http://localhost:4000/health
```

Docker already runs this check for you every 30 seconds; `docker compose ps` shows the backend as `healthy` or `unhealthy` based on it.

The **Status** card on the Admin Panel's **Dashboard** tab shows three parts, each in words, and a count of the live connections open at that moment:

| Part | Shows | What it checks |
|---|---|---|
| **API** | **Working** or **Down** | Whether the card's request reached the backend |
| **DB** | **Working** or **Down** | Whether the database answers a simple query, as in the check above |
| **WS** | **Working**, **Polling only** or **Down** | Whether your browser can open a live connection (dice, chat, token movement) through everything between it and the backend, your proxy included |

For **WS**, your browser opens a live connection of its own each time the card appears and each time you press **Refresh**, after the count above is taken, and closes it as soon as it has the answer. It never joins a campaign, so nobody sees you arrive at their table.

- **Working**: the live connection is made over WebSocket, as it should be.
- **Polling only**: the live connection works, but only by polling, which is slower and puts more load on the server. Something between the browser and the backend, usually your reverse proxy, does not pass WebSocket connections through. The card says so and links to [Minimum proxy requirements](#minimum-proxy-requirements).
- **Down**: no live connection could be made, or none was answered within 10 seconds, so dice, chat and token movement do not work. The card links to [Live features don't work](#live-features-dont-work-dice-token-movement-chat).

A part still being checked shows **Checking…**, and one that could not be checked **Not known**. The card says **Healthy** when all three are **Working**, and **Degraded** when the backend answered and **DB** is **Down**, **WS** is **Down** or **Polling only**, or the backend's own live-connection service is not running. It says **Unknown** when the backend gave no answer, whatever **WS** shows: **API** then shows **Down**, or **Working** if the request reached the backend and failed there, and **DB** shows **Not known**. **WS** shows what your own browser gets: a player who reaches the site another way, through a different address or proxy, may get something else.

If you run your own reverse proxy and want an uptime monitor to reach `/health` from outside, add a route for it alongside your `/api` route, both pointing at the backend.

### Database Connectivity

```bash
docker compose exec database pg_isready -U cozyvtt
```

---

## Troubleshooting

### A brand-new install shows the login page instead of the setup wizard

…and going to `/setup` sends you straight back to the home page.

**Cause:** your `/api` requests aren't reaching the backend, so the app can't tell that this is a new installation. Almost always a reverse-proxy routing problem, not a CozyVTT problem.

**Check it:**

```bash
curl -s -w '\n%{http_code} %{content_type}\n' https://your-domain.com/api/setup/status
```

Look at the last line it prints:

| What you see | What it means | Fix |
|---|---|---|
| `200 application/json; charset=utf-8` | The API is fine — the problem is elsewhere | Check `docker compose logs backend` |
| A web page, then `200 text/html` | `/api` is being answered by the web pages instead of the backend | Add the `/api/...` → backend route to your proxy |
| `502 …`, or `000` (no connection at all) | Nothing is listening where your proxy points | Open the backend port — see [Option A](#option-a--remove-the-nginx-service-most-common) step 2 |

### The wizard says "Setup token is missing or wrong"

The token the wizard asks for is printed in the backend log each time the backend starts while setup is not complete, and again each time the wizard is refused for lacking it. Run `docker compose logs backend | grep "setup token"` and copy the code from the **last** such line: an earlier start printed a different one. If `.env` sets `SETUP_TOKEN`, enter exactly that value instead; the log then only says to use it and does not print it.

### Setup fails with "An error occurred during setup" (502)

Same root cause as above: the browser reached the wizard (served by the frontend), but the request that creates your admin account goes to the backend, which your proxy can't reach. Run the same check.

If you removed the bundled `nginx` service, the usual culprit is a missing `ports` entry on the **backend** service — it is `expose`-only by default, which means "reachable from other containers" but not from your proxy.

### The backend keeps restarting, and its log says `[FATAL]`

`docker compose ps` shows the backend as `Restarting`, and nobody can sign in. A production instance refuses to start on a secret anyone could guess. Find the reason:

```bash
docker compose logs backend | grep FATAL
```

| The line says | What to do |
|---|---|
| `SESSION_SECRET is shorter than 32 characters`, `SESSION_SECRET is a placeholder value` or `SESSION_SECRET is not set` | Run `openssl rand -hex 32`, put what it prints in `.env` after `SESSION_SECRET=`, and run `docker compose up -d`. Everyone is signed out once |
| `DATABASE_URL uses the placeholder password from .env.example` | Follow [Changing the database password](#changing-the-database-password). The database keeps the password it was made with, so it has to be changed inside the database first |

Use `docker compose up -d`, which reads `.env` again; `docker compose restart` keeps the old value. Once the backend starts, `docker compose ps` shows it as `healthy` within a minute.

### The backend keeps restarting, and its log says `Migration failed`

`docker compose ps` shows the backend as `Restarting` after an upgrade, and nobody can open CozyVTT. A database migration did not finish: the server was stopped or lost power part-way through it, or the database refused a step. The two causes seen most are a full disk and something another program made on CozyVTT's tables, such as a view a reporting tool reads; both are below. (On a brand-new install the same line usually means a character in `DATABASE_PASSWORD` broke the database's address; see [Configure environment](#2-configure-environment).) Look for what the database said. The log gives it once, at the first failure; from the second restart on it only repeats `migrate found failed migrations`, so search the whole log:

```bash
docker compose logs backend | grep -B2 -A8 "Database error"
```

Every failed start also says which migration failed, on a line such as `The migration that failed is 20261113200959_add_installed_game_systems.` under `Migration failed`; that is the name to use below. (The `migrate status` command the log suggests lists the migrations still to run, and does not always name the one that failed.) The search should show the migration's name, a line starting `Database error code:` and, under `Database error:`, the database's own message, such as `could not extend file` or `No space left on device` for a full disk. If the command prints nothing, either the migration was cut short by a stop or a power cut and there is no cause to remove, or the backend has restarted so often that the first failure is no longer in the log.

Each migration runs as a single step that is undone as a whole when any part of it fails, so your data is as it was before that migration. 1.8.0 has three, run one after the other: `20261113200959_add_installed_game_systems`, which gives the game systems a table of their own, then `20261117065317_add_api_keys`, which adds the API keys, then `20261203190000_add_openid_sign_in`, which adds the settings for signing in through an identity provider. Each is undone on its own: if the second fails, the first stays done, and the log names the second. The database keeps a note of the migration that did not finish, though, and while the note is there every start stops at it with `Migration failed`. Do not reset or delete anything. If the message names a cause, remove it first, or the migration fails the same way again (see the causes below). Then clear the note, naming the migration the log names, and start again, which runs the migration from its beginning:

```bash
docker compose run --rm -u appuser --entrypoint ./node_modules/.bin/prisma backend migrate resolve --rolled-back 20261113200959_add_installed_game_systems
docker compose up -d
```

The name above is 1.8.0's first migration; put the name from your log in its place if it differs, such as `20261117065317_add_api_keys` for the second or `20261203190000_add_openid_sign_in` for the third. `docker compose run` starts a container of its own for the one command, because `docker compose exec` needs a backend that is running. The first command should say the migration is marked as rolled back, and within a minute or two `docker compose ps` should show the backend as `healthy`. Check the log as in [Updating CozyVTT](#updating-cozyvtt).

Without Docker, the same two steps from the `backend` folder are:

```bash
npx prisma migrate resolve --rolled-back 20261113200959_add_installed_game_systems
npx prisma migrate deploy
```

Then restart the backend the way you run it.

**A full disk.** The database's message says `could not extend file` or `No space left on device`. `df -h` shows how full each disk is; free space on the one that holds the database (in the Docker setup, the disk Docker keeps its volumes on) before you clear the note. 1.8.0's first migration needs free space of about the size of the campaigns, characters, character templates and creatures tables.

**Something another program made on CozyVTT's tables.** A program other than CozyVTT, such as a reporting or backup tool pointed at the database, may have added a view (a saved query over a table), a rule or a trigger to one of its tables. The database will not change a column such an object uses, and its message says so, for example `cannot alter type of a column used by a view or rule`, with a line under it starting `DETAIL:` that names the object, such as `rule _RETURN on view campaign_systems_report depends on column "gameSystem"`. CozyVTT makes no views of its own, so every view this lists was made by something else:

```bash
docker compose exec -T database psql -U cozyvtt -d cozyvtt -c "SELECT table_name FROM information_schema.views WHERE table_schema = 'public';"
```

Use your own `DATABASE_USER` and `DATABASE_NAME` from `.env` in place of `cozyvtt` if you changed them. Keep the view's definition, so the program that needs it can have it back after the upgrade, then remove it, with the view's name from the `DETAIL:` line in place of `campaign_systems_report`:

```bash
docker compose exec -T database psql -U cozyvtt -d cozyvtt -At -c "SELECT 'CREATE VIEW campaign_systems_report AS ' || pg_get_viewdef('campaign_systems_report', true);" > campaign_systems_report.sql
docker compose exec -T database psql -U cozyvtt -d cozyvtt -c "DROP VIEW campaign_systems_report;"
```

The first line writes to `campaign_systems_report.sql` a whole `CREATE VIEW` statement that makes the view again as it is now; the second should print `DROP VIEW`. Then clear the note and start again as above. After the upgrade, this makes the view again from that file:

```bash
docker compose exec -T database psql -U cozyvtt -d cozyvtt < campaign_systems_report.sql
```

If it says `type "GameSystem" does not exist`, the view compared a game system with a value of a type 1.8.0 removes: delete each `::"GameSystem"` from the file and run it again, since the game system is plain text now.

**A table named `ApiKey` made by another program.** The log names `20261117065317_add_api_keys`, and the database's message is `relation "ApiKey" already exists`. That migration makes CozyVTT's table of that name, so one that is already there was made by something else. The migration was undone as a whole, and the first one stays done. Move the other program's table, with its rows, into a schema (a separate set of tables in the same database) of its own:

```bash
docker compose exec -T database psql -U cozyvtt -d cozyvtt -c "CREATE SCHEMA set_aside;" -c 'ALTER TABLE "ApiKey" SET SCHEMA set_aside;'
```

It should print `CREATE SCHEMA` and `ALTER TABLE`. Renaming the table in place is not enough, because its primary key and indexes keep their names, which the migration may need for its own. Then clear the note, naming `20261117065317_add_api_keys`, and start again as above. The program that made the table now finds it as `set_aside."ApiKey"`.

**A table named `SignInSettings` made by another program.** The log names `20261203190000_add_openid_sign_in`, and the database's message is `relation "SignInSettings" already exists`. As with `ApiKey` above, the migration was undone as a whole and the ones before it stay done. Move the other program's table into a schema of its own:

```bash
docker compose exec -T database psql -U cozyvtt -d cozyvtt -c "CREATE SCHEMA IF NOT EXISTS set_aside;" -c 'ALTER TABLE "SignInSettings" SET SCHEMA set_aside;'
```

It should print `CREATE SCHEMA` and `ALTER TABLE`. Then clear the note, naming `20261203190000_add_openid_sign_in`, and start again as above. The program that made the table now finds it as `set_aside."SignInSettings"`.

If the migration fails again, take the last lines of the log and open an issue with them. To have a working instance meanwhile, go back to the version you came from, as [Going back to the version you came from](#going-back-to-the-version-you-came-from) describes. When the log names 1.8.0's second or third migration, the first one has already changed the database, so going back to 1.7.0 means restoring the backup you took before the upgrade, as described there.

If the log says `CozyVTT needs PostgreSQL 13 or newer`, the backend stopped before running any migration, and nothing was changed: upgrade the database server, then start again.

One message means starting again will not help: `Rows name a game system CozyVTT does not know`, followed by a count for each kind of row. 1.8.0's first migration looks for it before it changes anything, so your data is as it was. A campaign, character, template or creature holds a game system that is none of CozyVTT's own, which only an edit made to the database by hand can put there. Open an issue with the message.

To have a working instance meanwhile, go back to 1.7.0, by checking out `v1.7.1`: 1.7.1 is 1.7.0 with a backend image that builds on the current base image. No backup needs restoring, because nothing was changed, but the note of the unfinished migration has to be cleared first, while the newer version's files are still in place. Checking out 1.7.0 with the note still there leaves the backend restarting as before, since 1.7.0 stops at the same note. From the CozyVTT folder:

```bash
docker compose run --rm -u appuser --entrypoint ./node_modules/.bin/prisma backend migrate resolve --rolled-back 20261113200959_add_installed_game_systems
git checkout v1.7.1
docker compose up -d --build
```

1. The first line clears the note. It should say the migration is marked as rolled back.
2. `git checkout v1.7.1` puts the older version's files in place, and the last line builds and starts it. `docker compose ps` should show the backend as `healthy` within a minute or two, and everything is as it was before the upgrade.

Without Docker, run `npx prisma migrate resolve --rolled-back 20261113200959_add_installed_game_systems` from the `backend` folder, then `git checkout v1.7.1`, then the commands under [Without Docker](#without-docker) from `cd backend` on. To upgrade again later, run `git checkout main` before `git pull origin main`; the migration stops with the same message until the rows it counts are corrected.

### A container stops with "Permission denied", "Operation not permitted" or "Read-only file system"

Each container gets only the Linux capabilities its start-up needs, and some have read-only files (see [Build and start the stack](#3-build-and-start-the-stack)). Something that needs one of the other capabilities, or writes where nothing may be written, fails, and the container's log says so. Find the line:

```bash
docker compose logs --tail 30 backend nginx
```

| Where it happens | What to do |
|---|---|
| A command you ran with `docker compose exec backend ...` | Run it as the backend's user: `docker compose exec -u appuser backend ...` |
| `docker-compose.override.yml` adds a program or a setting that needs a capability, such as a network tool or a mount of a different kind | Give that one back in your override file, under the same service: `cap_add:` followed by `- NET_ADMIN` (for example), one per line, indented like the other settings |
| A command you ran in the backend container writes a file, and stops with `Read-only file system` | Have it write under `/tmp`, the one folder there that may be written besides uploads, backups and logs, and copy the file out with `docker compose cp backend:/tmp/the-file .` |
| A file of yours in `nginx/conf.d` writes a log to a file, such as `access_log /var/log/nginx/mysite.log;`, and nginx stops with `Read-only file system` | Send it to nginx's own log instead, `access_log /dev/stdout;`, which `docker compose logs nginx` shows, or mount a folder of your own for it in `docker-compose.override.yml` |
| nginx cannot read your certificate or key in `nginx/certs` | Check the files are there and not empty with `ls -l nginx/certs`, then copy them again with the steps in [Configure Nginx to use the certificate](#configure-nginx-to-use-the-certificate) |

`docker compose up -d` applies a change to the override file; the container is recreated, and `docker compose ps` shows it running again.

Three lines like these appear each time the stack starts and are harmless: the database tries to set the permissions of its folders, which already have the right ones, and the frontend's image tries to make it listen on IPv6 as well, which nothing needs: the bundled nginx reaches it over Docker's own network.

```
cozyvtt-database  | chmod: /var/lib/postgresql/data: Operation not permitted
cozyvtt-database  | chmod: /var/run/postgresql: Operation not permitted
cozyvtt-frontend  | 10-listen-on-ipv6-by-default.sh: info: can not modify /etc/nginx/conf.d/default.conf (read-only file system?)
```

If the container keeps running and `docker compose ps` shows the database as `healthy`, there is nothing to fix.

### The backend's log says it cannot write to `/app/uploads` or `/app/logs`

When the backend starts it gives `backend/uploads` and `backend/logs` to its own user. A folder on a NAS, a Windows share (CIFS) or another network or FUSE mount may refuse that; the backend still starts, and `docker compose logs backend` says so:

```
⚠️  Could not give the uploads folder to the backend user; if uploads fail, check the folder's owner.
⚠️  The backend user (user ID 100) cannot write to /app/uploads. Give that folder on the host to user ID 100, or let that user write to it.
```

The first line alone is harmless: the folder already lets the backend write. With the second, uploads (or, for `/app/logs`, the log files) fail until the folder lets that user ID write. On the host, give the folder to it, using the number from the message:

```bash
sudo chown -R 100 backend/uploads
```

On a share that ignores owners, set the owner, or write permission for everyone, in the share's own mount options or settings. Then `docker compose restart backend`; the second line no longer appears in its log.

### The site answers 502 after `docker compose up -d` recreated the backend

The bundled nginx looks the backend and frontend up again within ten seconds of either being recreated, so this clears by itself. If it does not, the proxy is running an older or edited copy of `nginx/nginx.conf` that still names `http://backend:4000` in its `proxy_pass` lines: when `docker compose up -d` recreates only the backend (after you change `.env`, for example), nginx keeps using the old container's address, and everything sent to the backend answers **502 Bad Gateway**. The pages load, but signing in fails, while `docker compose ps` shows the backend as `healthy`. Restart nginx so it finds the new one:

```bash
docker compose restart nginx
```

It ends by printing `Container cozyvtt-nginx  Started`, and the site answers normally again. To stop it happening, find where the proxy gets that copy and put CozyVTT's own back:

| Where the copy comes from | How to tell | What to do |
|---|---|---|
| A mount of your own copy over the image's | `docker-compose.override.yml` has a line naming `nginx/nginx.conf` | Remove the line and run `docker compose up -d`, or bring your copy up to date with the release's file |
| An edited file built into the image on your server | `git status` lists `nginx/nginx.conf` as `modified`, and you update with `--build` | Keep a copy of your changes, `git checkout nginx/nginx.conf`, then `docker compose up -d --build` |

Then put what your copy was for where it follows releases: HTTPS in `nginx/conf.d/` and a proxy's addresses in `.env`, as [Your own proxy settings](#your-own-proxy-settings) says. The published proxy image, with no mount, always holds the release's own file and does not have this problem.

### Live features don't work (dice, token movement, chat)

The page loads and you can log in, but nothing updates in real time, and the Admin Panel's **Status** card shows **WS** as **Down** (see [Health Check Endpoint](#health-check-endpoint)). Your proxy is routing `/api` but not `/socket.io`. Add the `/socket.io/...` → backend route, and make sure your proxy allows WebSocket upgrades.

### `docker compose pull` says an image does not exist, just after a release

```
failed to resolve reference "ghcr.io/cheekychinchilla/cozyvtt-backend:1.10.0": ... not found
WARNING: Some service image(s) must be built from source
```

A release's images are published some minutes after its files reach `main`, once they have been built and tested. If you fetched the new `docker-compose.yml` in between, the version it names is not there yet. Wait a quarter of an hour and run `docker compose pull` again. Your running stack is not touched until `docker compose up -d`.

### `docker compose up -d` tries to build and fails, in a folder with no source

```
unable to prepare context: path "/home/you/cozyvtt/backend" not found
```

Docker builds an image only when it cannot find the one `docker-compose.yml` names, and an install with no copy of the repository has nothing to build from. The usual cause is `COZYVTT_IMAGE_TAG` in `.env` naming a version that was never published (a typing mistake, or a version from before all three images were published). Correct or remove the line, then `docker compose pull` and `docker compose up -d`. It also happens straight after a release, as above.

### `git pull` refuses to update because of local changes

```
error: Your local changes to the following files would be overwritten by merge
```

You edited a tracked file, and the message names it.

- **`docker-compose.yml`**: see [Updating after you've edited `docker-compose.yml`](#updating-after-youve-edited-docker-composeyml).
- **`nginx/nginx.conf`, `nginx/locations.conf` or `nginx/trusted-proxies.envsh`**: set your change aside, update, and put it back, with the same `git stash`, `git pull origin main`, `git stash pop` steps as for `docker-compose.yml`. Then, if you build on your server, `docker compose up -d --build` builds your edited file into the proxy. If you run the published images, your edited file is no longer read unless you mount it: see [Your own proxy settings](#your-own-proxy-settings), which also says where a setting can live so that this does not happen again.

### Uploads fail on large files

Check [Upload Size Limits](#upload-size-limits). The backend logs its effective limits at startup and warns when your proxy's body limit is smaller than they are:

```bash
docker compose logs backend | grep -i "upload limits"
```

---

## Updating CozyVTT

Read the new version's **Upgrading** notes at the top of `CHANGELOG.md` first, on GitHub before you pull or in your CozyVTT folder straight after. They say whether that release needs anything from you. If you are more than one release behind, read the notes of every release you skipped, oldest first: the commands below stay the same, and the database migrations of every release in between run in order on the first start. 1.5.2 needs one thing if a Cloudflare Tunnel or another proxy sits in front of CozyVTT: it needs `NGINX_TRUSTED_PROXIES` in `.env`, as [Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits) explains, or every visitor counts as the proxy's one address. Then:

```bash
git pull origin main

# Rebuild images and restart
docker compose up -d --build

# Confirm migrations ran
docker compose logs backend | grep -i migrat
```

Database migrations run automatically via `prisma migrate deploy` on every startup. Downtime is typically under 30 seconds while containers restart; a release that changes many rows or writes large tables again, as 1.7.0 and 1.8.0 do, takes longer on a large instance. If the log says `Migration failed`, see [The backend keeps restarting, and its log says `Migration failed`](#the-backend-keeps-restarting-and-its-log-says-migration-failed).

> **Back up before you upgrade.** See [Database Backups](#database-backups): one command, `./backend/scripts/backup.sh`, and back up `backend/uploads/` alongside it.

### Running the published images

This part is optional. Building on your own server, as the commands above do, keeps working exactly as before, and nothing here is needed for it.

From 1.8.1, every release is also published as ready-built images, so a server can download them and skip the build, which is the slow part of an install or an update and the part that needs the most memory:

| Image | What it is |
|---|---|
| `ghcr.io/cheekychinchilla/cozyvtt-backend` | The backend container |
| `ghcr.io/cheekychinchilla/cozyvtt-frontend` | The frontend container |
| `ghcr.io/cheekychinchilla/cozyvtt-proxy` | The proxy in front of the two: nginx with CozyVTT's settings inside. |

`ghcr.io` is the GitHub Container Registry, where GitHub stores images; pulling from it needs no account. The database has always been pulled ready built (`postgres`), and still is.

**With the CozyVTT folder or without it.** An install made with `git clone` keeps its folder and runs `git pull` at each update: `docker-compose.yml` there names the version of the images to run. An install with no copy of the repository needs only that file and a `.env`: see [Quick Install with the Published Images](#quick-install-with-the-published-images). Either way the proxy reads your own settings and certificates from `nginx/conf.d` and `nginx/certs` in the folder.

**Which servers.** From 1.8.2 each image is made for two kinds of processor, and `docker compose pull` takes the one that fits your server with nothing to set:

| Processor | Docker's name for it | Examples |
|---|---|---|
| 64-bit Intel and AMD | `linux/amd64` | Most rented servers and most PCs |
| 64-bit ARM | `linux/arm64` | A Raspberry Pi 4 or 5 running a 64-bit system, an ARM cloud server, a Mac with Apple silicon |

What is proved for ARM: at every release the ARM images are built on GitHub's ARM machines, started as a whole stack and put through the same browser tests as the Intel and AMD ones. What is not tried: a small board's memory and storage, and a kernel that hands out memory in 16K pages where most use 4K, which Raspberry Pi OS does by default on a Raspberry Pi 5. If a container of the published images stops or keeps restarting on such a board (`docker compose ps` shows it as `Exited` or `Restarting`), build on it instead, with `docker compose up -d --build` in a folder from `git clone`; that stays fully supported, and a report of what happened is welcome.

To see what your ARM server is, on Raspberry Pi OS, Debian or Ubuntu:

| Run | It prints | Meaning |
|---|---|---|
| `dpkg --print-architecture` | `arm64` | A 64-bit system: the published images fit |
| | `armhf` | A 32-bit system, even on a 64-bit board: no published images |
| `getconf PAGESIZE` | `4096` | 4K pages, as the images are tested |
| | `16384` | 16K pages: not tried |

A 32-bit ARM system (an older Raspberry Pi, or a 64-bit one running a 32-bit system) has no published images, and `docker compose pull` answers `no matching manifest` there. Building from source on 32-bit ARM has not been tried and is not supported.

1.8.1's images were made for Intel and AMD alone. An ARM server asked for 1.8.1 downloads them without complaint, and then no container starts: `docker compose logs` shows `exec format error`. Run 1.8.2 or later there.

**Which version you get.** `docker-compose.yml` names the images of the release your folder is at, such as `1.8.1`, so the images always match the files beside them. Each published version keeps its own tag for good: `1.8.1` is never replaced by a different build. Two more tags move with each release, `1.8` (the newest 1.8 release) and `latest` (the newest release of all). `latest` is only ever a finished release; nothing in between is published under it. CozyVTT does not run `latest` by itself, and running it is not recommended: a newer image beside an older folder can be started with settings and folders it no longer expects, since `docker-compose.yml` in the folder is the older release's.

#### Updating with the published images

```bash
git pull origin main
docker compose pull
docker compose up -d

# Confirm migrations ran
docker compose logs backend | grep -i migrat
```

1. `git pull origin main` brings the new release's files, among them the `docker-compose.yml` that names its images.
2. `docker compose pull` downloads them. You should see `Pulled` beside each image.
3. `docker compose up -d` recreates the containers whose image changed. `docker compose ps` should show the backend as `healthy` within a minute or two.
   A container can keep running after `Pulled` appeared beside its image, and that is not a fault. The usual reason: one tag covers builds for several kinds of processor, and a pull downloads the new list even when only another processor's build changed. The build for your server is then the same as before, so there is nothing to recreate.

Read the release's **Upgrading** notes and take a backup first, as for any update.

If `docker compose pull` answers `pull access denied for cozyvtt-backend`, the folder is at a version older than 1.8.1, whose `docker-compose.yml` names images that only a build on your server makes. Run `git pull origin main` first, then pull again.

Leave out `--build` here. With it, Docker builds the images on your server and uses those, whatever was pulled. That does no harm, and it is how you switch back.

#### Switching an existing install to the published images

Nothing is moved or converted. Your database, uploads, backups and settings stay where they are; only where the images come from changes.

1. Update to 1.8.1 or newer the way you always have (`git pull origin main`, then `docker compose up -d --build`), and check the site works.
2. Run:

   ```bash
   docker compose pull
   docker compose up -d
   ```

   The backend, frontend and proxy containers are recreated from the pulled images, as at any update.
3. To check which you are running, ask the image for the commit it was built from:

   ```bash
   docker image inspect "$(docker inspect cozyvtt-backend --format '{{.Image}}')" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}'
   ```

   A published image prints a long string of letters and digits. An image built on your server prints an empty line.

The images your server built under the old names are no longer used. To free the disk space they hold: `docker image rm cozyvtt-backend:latest cozyvtt-frontend:latest`. If Docker answers that there is no such image, there was nothing to remove.

#### Switching back to building

```bash
docker compose up -d --build
```

This builds the images from your folder and recreates their containers from them. Nothing else changes, and you can switch again at any update.

#### Running another published version (advanced)

Most installs never need this. `COZYVTT_IMAGE_TAG` in `.env` chooses a published version other than the one `docker-compose.yml` names. Its use is trying a release candidate, a build published for testing before a release, such as `1.10.0-rc.1`:

```bash
# in .env
COZYVTT_IMAGE_TAG=1.10.0-rc.1
```

Then `docker compose pull` and `docker compose up -d`. Take a backup first: a candidate may change the database, and an older version may not work with it afterwards. Remove the line to return to the version your folder names. While the line is there, `git pull` no longer changes which images run, so do not leave it behind.

#### Checking where an image came from (optional)

Each published image carries a signed record of the commit and the build that produced it. With the [GitHub command-line tool](https://cli.github.com/) installed and signed in:

```bash
gh attestation verify oci://ghcr.io/cheekychinchilla/cozyvtt-backend:1.8.1 --owner CheekyChinchilla
```

It should print `Verification succeeded!`, then the repository and the workflow that built the image, which should be `CheekyChinchilla/CozyVTT` and `.github/workflows/release.yml`. The same works for `cozyvtt-frontend` and `cozyvtt-proxy`.

### Going back to the version you came from

A release's **Upgrading** notes say how to go back from it, and whether a backup has to be restored. Where they say that none does, the commands there are all you need. Where the older version cannot read the database as the release changed it, going back means restoring the backup you took before the upgrade. That is so for 1.7.0: 1.6.0 and older know neither the new names of the game systems and the GM's role nor the rebuilt Horror d100 sheet. It is so for 1.8.0 too, which keeps the game systems in a table of their own that 1.7.0 does not know. For that change 1.8.0 also has a second way back, which keeps what you did since the upgrade, described [below](#putting-the-game-systems-back-as-170-keeps-them-without-a-restore-optional). Everything done since the upgrade goes with the restore.

From the CozyVTT folder, with your own backup's name in the second line and the version you came from in the third (here 1.7.0, going back from 1.8.0). The tag for 1.7.0 is `v1.7.1`, which is 1.7.0 with a backend image that builds on the current base image:

```bash
docker compose stop backend
./backend/scripts/restore.sh ./backups/cozyvtt_20260101_030000.sql.gz
git checkout v1.7.1
docker compose up -d --build
```

1. The first line stops the backend, so the newer version cannot bring the restored database up to date again. The database keeps running, which the restore needs.
2. The restore asks you to type `yes` and prints `Restore complete`. Leave out the restart it suggests: the last line starts the backend. The restore ends every sign-in, so everyone signs in again afterwards.
3. `git checkout v1.7.1` puts the older version's files in place, and the last line builds and starts it. `docker compose ps` should show the backend as `healthy` within a minute or two.

A backup from the Admin Panel is a `.zip` holding the database and the uploaded files. Take the database out of it for the restore script, put the uploaded files back, and delete the working copy, which holds every credential. These lines go in place of the second line above:

```bash
(umask 077; sudo unzip -p backend/backups/backup-2026-01-01T03-00-00.zip database.sql | gzip > restore-me.sql.gz)
./backend/scripts/restore.sh restore-me.sql.gz
sudo unzip -o backend/backups/backup-2026-01-01T03-00-00.zip 'uploads/*' -d backend/
rm restore-me.sql.gz
```

Without Docker, the order is the same: stop the backend the way you run it (`pm2 stop cozyvtt-backend`), restore the backup with `DATABASE_URL` set, as [Via the included scripts](#via-the-included-scripts) shows, run `git checkout v1.7.1`, then run the commands under [Without Docker](#without-docker) from `cd backend` on, which install, build and start the older version.

Afterwards, have everyone reload their CozyVTT tabs: a page still open from the newer version sends requests the older one refuses. To upgrade again later, run `git checkout main` before `git pull origin main`.

Campaign archives and character files go forward only, too. A file exported by an older version imports into a newer one. One exported by 1.7.0 names the game systems by their new names, so 1.6.0 and older refuse such a character file, and import such a campaign archive with no game system and without its drawings for the GM alone.

#### Putting the game systems back as 1.7.0 keeps them, without a restore (optional)

Restoring the backup, above, always works. This way is for an instance that has been played on since the upgrade to 1.8.0 and wants to keep that play. It runs a script that takes back one change to the database, the one that gave the game systems a table of their own, and covers nothing else. 1.8.0's two other changes to the database stay in place: the API keys table, with the instance's **Allow API Keys** setting and each account's **API Keys** badge, and the settings for signing in through an identity provider, with each account's link to the provider. 1.7.0 uses neither, and an upgrade later finds both already there. Every campaign, character, template and creature keeps its game system, and every dice roll made since the upgrade stays with its total.

The script needs every game system package you imported to be removed first, from the Admin Panel. If one is still installed it stops and changes nothing. Removing a package that something is on converts it for good: its characters become Flexible sheets and its campaigns have no game system (see [Game systems](USER_GUIDE.md#game-systems-admins) in the User Guide). If you need those characters as they were, restore the backup instead.

From the CozyVTT folder, still on 1.8.0:

```bash
docker compose stop backend
docker compose exec -T database psql -U cozyvtt -d cozyvtt -v ON_ERROR_STOP=1 < backend/prisma/reverse/add_installed_game_systems.sql
git checkout v1.7.1
docker compose up -d --build
```

1. The first line stops the backend, so nothing writes to the database while it changes. The database keeps running.
2. The second line runs the script inside the database container. `-U` and `-d` are the database's user and name: put your own in place of `cozyvtt` if you set `DATABASE_USER` or `DATABASE_NAME` in `.env`. Its last line of output should be `COMMIT`. If it prints `ERROR:` instead, nothing was changed: read the reason, and do not go on to the third line.
3. The last two lines put 1.7.0's files in place, from the tag `v1.7.1`, and start it. `docker compose ps` should show the backend as `healthy` within a minute or two.

The script works as a single step that is undone as a whole if any part of it fails. Take a backup first all the same (`./backend/scripts/backup.sh`, before the first line). To upgrade again later, run `git checkout main` before `git pull origin main`; the upgrade then runs the first migration again, and leaves the API keys table and the sign-in settings, which are still there, as they are.

**Accounts that sign in only through your identity provider.** This matters only if anyone has signed in through an identity provider (see [Signing In Through an Identity Provider](OPENID_CONNECT.md)). An account made at its first sign-in through the provider, or linked to it by email, has no password, and 1.7.0 has no button for the provider. On 1.7.0 such an account:

- cannot sign in: a password typed for it is refused with "Invalid email or password", as a wrong one is;
- stays signed in where it already was, until it signs out or the sign-in ends;
- shows in the Admin Panel's **Users** tab like any other account, and an administrator can rename or delete it there;
- can be given a password, after which it signs in with that password: with **Forgot password?** on the sign-in page, if your instance sends email, or by an administrator with the **Pwd** button beside it in **Users**, then **Generate Temporary Password** or **Send Reset Link**.

Accounts that have a password as well sign in with it as before. **If you sign in only through the provider yourself, have another administrator give you a password before you go back**, with the same **Pwd** button in 1.8.0, which cannot reset your own: otherwise, on an instance that sends no email, nobody may be left who can sign in as an administrator. With no other administrator, restore the backup instead, as above. After an upgrade to 1.8.0 again, the provider signs these accounts in as before, and a password given to one in the meantime keeps working beside it.

### One-off data migration (only if upgrading from before 1.3.0)

**None of 1.4.0, 1.5.0, 1.5.1, 1.5.2, 1.5.3, 1.5.4, 1.6.0, 1.7.0, 1.7.1, 1.8.0, 1.8.1, 1.8.2, 1.9.0 and 1.10.0 needs a manual step here**: their database migrations run automatically, and 1.5.1, 1.5.2, 1.5.4, 1.7.1, 1.8.1, 1.8.2 and 1.9.0 have none. Three of them change existing data: 1.5.3 clears the author of any custom creature whose account had already been deleted, and keeps the creature; 1.10.0 takes a character out of any campaign its player is no longer a member of, and the character stays with its player; 1.7.0 gives the stored game systems and the GM's role their new names, and on its first start converts every Horror d100 character and character template to the sheet rebuilt on the open rules, keeping the old values in each sheet, before it lets anyone in. The backend log says how many it converted, and names any sheet that kept values it could not place or could not be converted (`docker compose logs backend | grep -i "Horror d100"`); a sheet it could not convert is still shown converted, and the next start tries it again. (1.5.0 has four things to know after the upgrade, all in the changelog's upgrade note: backups now live in `backend/backups/`, MFA backup codes must be regenerated, a production instance refuses to start while `DATABASE_PASSWORD` is still the placeholder, and an install without Docker needs the database role to own the database before a backup can be restored.) This section applies only if you have characters created on a version **before 1.3.0** and never ran it.

Characters made from the built-in templates of those versions keep some of their content in fields the sheet no longer reads: a Fantasy d20 character's strikes and class features, and a 5E character's languages, personality traits, ideals, bonds, flaws and allies. Saving a character moves its own content to the right place. Until a character is saved or moved, though, a Fantasy d20 sheet shows no strikes or class features. Run this once to move every character at once:

```bash
# See what would change, without writing anything
docker compose exec -u appuser backend node dist/scripts/migrate-sheet-fields.js --dry-run

# Apply
docker compose exec -u appuser backend node dist/scripts/migrate-sheet-fields.js
```

Without Docker, run the same two commands from the `backend` folder, without `docker compose exec -u appuser backend`. (`npm run migrate:sheet-fields` works only in a development checkout; the production image does not include the tool it needs.)

What to expect:

- The dry run prints how many characters it looked at, then each character it would change, with its name, game system and id, and a line for each change, for example `moved 2 attack(s) to strikes`.
- Nothing is deleted that has not been moved. Where a character already has its own text, the older text is added after it, and where there is no room for it, for example a second player name, the old field is left as it is and the character is listed under "keep something in an older field" so you can look at it.
- You do not need to stop the stack. A player who saves, or a GM who changes hit points, while it runs keeps that change.
- If it prints an error, or says a character changed while being written, it ends with an error status; run it again. Running it twice is harmless.

Details in
[backend/DATABASE_MIGRATIONS.md](../backend/DATABASE_MIGRATIONS.md).

### Without Docker

Coming from 1.5.1 or earlier, install Node.js 26 first, as in [Install Node.js 26](#1-install-nodejs-26): CozyVTT is built and tested on Node.js 26 only. Check that `node --version` prints a version starting `v26`, then update:

```bash
git pull origin main

cd backend
npm install
npx prisma migrate deploy
npm run build   # also prepares the database client (prisma generate)
pm2 restart cozyvtt-backend

cd ../frontend
npm install
# Empty, as in the install steps, in case an old frontend/.env sets them
VITE_API_URL="" VITE_SOCKET_URL="" npm run build
# Static files in frontend/dist/ are now updated — Nginx serves them immediately
```

Coming from 1.5.1 or earlier, also bring your Nginx site file, `/etc/nginx/sites-available/cozyvtt`, up to date with the example in [Serve with Nginx](#5-serve-with-nginx). Copy these lines from the example into the same places in your file:

1. In the `server` block for port 443: the five `gzip` lines and `server_tokens off;`.
2. In `location /`: the `if (-d $request_filename)` block, `try_files $uri /index.html;` in place of your `try_files` line, and the six `add_header` lines below it.
3. In `location /socket.io/`: the `X-Forwarded-For` and `X-Forwarded-Proto` lines.
4. In `location = /health`: the `X-Real-IP`, `X-Forwarded-For` and `X-Forwarded-Proto` lines.

Without them the app page has no Content-Security-Policy, the app and the backend's answers are not compressed, and reloading or bookmarking the Asset Library page (`/assets`) shows "403 Forbidden". Then check and apply the file:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

`sudo nginx -t` should print `syntax is ok` and `test is successful`, and the `curl` check under [Serve with Nginx](#5-serve-with-nginx) should print three lines.

Coming from 1.4.0 or earlier, also make the database role the owner of the database and its `public` schema once, so a backup can be restored (see [Database Backups](#database-backups)); use your own names if you changed them:

```bash
sudo -u postgres psql -c "ALTER DATABASE cozyvtt OWNER TO cozyvtt;"
sudo -u postgres psql -d cozyvtt -c "ALTER SCHEMA public OWNER TO cozyvtt;"
```

---

## Hardening Checklist

Before going live:

- [ ] **Strong secret** — `SESSION_SECRET` is a 32+ character random string, not the placeholder value from `.env.example`. A production instance refuses to start on a placeholder or on anything shorter than 32 characters
- [ ] **Real database password** — `DATABASE_PASSWORD` is not the placeholder from `.env.example`. A production instance refuses to start on it, the same way it does for `SESSION_SECRET`
- [ ] **HTTPS only** — SSL certificate installed, and your `nginx/conf.d/https.conf` sends plain-HTTP visitors to HTTPS (see [SSL/TLS with Let's Encrypt](#ssltls-with-lets-encrypt)), or a Cloudflare Tunnel provides HTTPS. With Let's Encrypt, `sudo certbot renew --dry-run` ends with `all simulated renewals succeeded`: a certificate that cannot renew expires after about 90 days
- [ ] **Firewall** — Only ports 80 and 443 (or your configured `HTTP_PORT`/`HTTPS_PORT`) are publicly reachable; backend (4000) and database (5432) are not exposed to the internet
- [ ] **Proxies listed** — If a tunnel or proxy passes visitors to the bundled nginx, `NGINX_TRUSTED_PROXIES` in `.env` lists it, and `docker compose logs --tail 5 nginx` shows visitors' own addresses (see [Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits)). With a tunnel on the same server, `HTTP_PORT` and `HTTPS_PORT` start with `127.0.0.1:`
- [ ] **CORS_ORIGIN** — Set to your specific domain, not a wildcard
- [ ] **Setup finished** — The setup wizard has been completed, so `curl -s https://your-domain.com/api/setup/status` prints `"setupCompleted":true`. Until then the wizard, protected by the setup token, is the only thing the instance offers
- [ ] **Registration** — **Enable Public Registration** is **off** for private instances. You choose this in the setup wizard, and can change it later with **Allow Public Registration** in **Admin → Settings**
- [ ] **API keys** — **Allow API Keys** in **Admin → Settings** stays off (it starts off) unless someone needs a script to act as their account, and the **API Keys** badge in **Admin → Users** goes only to the accounts that need it. After restoring a backup, look through **API keys on this instance** in **Settings** and revoke any key that should not be working: a restore brings back the keys the backup held (see [API keys](USER_GUIDE.md#api-keys))
- [ ] **Admin MFA** — Every administrator account has two-factor authentication on. CozyVTT requires it: an administrator without it sees a banner for 7 days, then can only set it up, change their password or sign out. The one exception is an administrator only your identity provider signs in while **Leave two-factor authentication to the provider** is on: make sure the provider asks that administrator for a second factor ([Without a password](OPENID_CONNECT.md#without-a-password))
- [ ] **Backups tested** — Automated backups configured and a restore drill completed successfully
- [ ] **Upload isolation** — `backend/uploads/` is served only through authenticated backend endpoints, not directly by the web server
- [ ] **Security headers** — CozyVTT sends its own (Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy) from the container that serves the app page, so they arrive whether you use the bundled Nginx or your own proxy. A manual install has no such container: its Nginx example in [Manual Deployment](#manual-deployment) sets them in `location /`. Confirm with `curl -sI https://your-host/ | grep -i content-security`. If your proxy strips or overwrites response headers, stop doing that. **HSTS**: the backend already sends `Strict-Transport-Security: max-age=31536000; includeSubDomains` with every answer from `/api`, so a browser that has used the instance over HTTPS keeps that name on HTTPS for a year (see [HTTPS is remembered by browsers](#https-is-remembered-by-browsers)). The app page itself carries it only if you turn on the commented line in the `nginx/conf.d/https.conf` example
- [ ] **Database isolation** — PostgreSQL container uses `expose` (not `ports`); unreachable from outside the Docker network
- [ ] **Log size** — Nothing to set up: the backend rotates `backend/logs/` itself and Docker caps each container's log (see [Monitoring and Logs](#monitoring-and-logs)). Remove any `logrotate` rule you added for `backend/logs/`
- [ ] **OS updates** — A plan exists for keeping the host OS and Docker up to date
- [ ] **Brute-force protection** — `fail2ban` (or equivalent) is configured to block IPs hammering `/api/auth/login` and SSH; CozyVTT's own limits are 5 failed sign-ins per 15 minutes per visitor address and 10 per hour per account from everywhere (a locked account is noted in **Admin → Activity**; a locked address is not), but a host-level ban catches scanners earlier
- [ ] **Visitor addresses** — CozyVTT sees each visitor's own address, not your tunnel's or proxy's. Check it as described in [Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits)
- [ ] **Stable update plan** — You watch the [CozyVTT repo](https://github.com/CheekyChinchilla/CozyVTT) for releases and apply security patches promptly (no auto-update is bundled — that's your choice)
- [ ] **Vulnerability reporting path** — You've read [SECURITY.md](../SECURITY.md) and know how to report issues responsibly
- [ ] **Credits reachable**: if other people use your instance, **About CozyVTT** still opens from the sign-in page, the dashboard, the profile page and a campaign's **Campaign Info** panel. The licences of the game rules CozyVTT uses ask for their credits wherever the rules are used, and that window is where CozyVTT shows them. If you change the app, keep the window and its credits as they are (see [Credits](USER_GUIDE.md#credits))
- [ ] **Origin hidden (optional but recommended)** — Instance is fronted by a Cloudflare Tunnel, Tailscale Funnel, or equivalent so the server's real IP is never exposed (see below)

---

## Cloudflare Tunnel (Recommended for Public Instances)

If CozyVTT is reachable from the internet, fronting it with a **[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)** is the cheapest, lowest-effort way to harden the deployment. Tunnels are free for personal use and provide:

- **No open ports** — your VPS doesn't need 80/443 (or anything) reachable from the internet; the tunnel daemon makes an outbound connection to Cloudflare and accepts incoming traffic through that
- **Origin IP hidden** — attackers can't directly reach your server even if they know your domain
- **Automatic DDoS / bot protection** at the edge
- **Free TLS** without managing Let's Encrypt yourself
- **Optional Zero Trust gating** — require Google / GitHub / one-time-PIN auth before users can even reach the login page (great for private campaigns)

### Quick setup

1. Sign up at [Cloudflare](https://www.cloudflare.com/) and point your domain's nameservers at them.
2. Install `cloudflared` on the VPS:
   ```bash
   curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o cloudflared.deb
   sudo dpkg -i cloudflared.deb
   ```
3. Authenticate the daemon to your Cloudflare account:
   ```bash
   cloudflared tunnel login
   ```
4. Create a tunnel and point it at your local CozyVTT:
   ```bash
   cloudflared tunnel create cozyvtt
   cloudflared tunnel route dns cozyvtt cozyvtt.example.com
   ```
   `tunnel create` prints the path of the file it wrote, after `Tunnel credentials written to`, and the tunnel's id. Step 5 needs both.
5. Create `~/.cloudflared/config.yml`, with the id and the path from step 4:
   ```yaml
   tunnel: <tunnel-id-from-step-4>
   credentials-file: /home/you/.cloudflared/<tunnel-id>.json

   ingress:
     - hostname: cozyvtt.example.com
       service: http://localhost:80   # or whatever HTTP_PORT you set
     - service: http_status:404
   ```
   > This single rule assumes you kept the bundled `nginx` service, which is the recommended setup — it splits `/api` and `/socket.io` off to the backend for you. **If you removed nginx**, one rule is not enough; you need path-based rules in a specific order, plus published ports. See [Cloudflare Tunnel](#cloudflare-tunnel) under "Using an External Reverse Proxy".
6. Run as a service:
   ```bash
   sudo cloudflared service install
   sudo systemctl start cloudflared
   ```
7. Confirm the API is reachable through the tunnel, not just the web pages:
   ```bash
   curl -s -w '\n%{http_code} %{content_type}\n' https://cozyvtt.example.com/api/setup/status
   ```
   You want a line of JSON and, below it, `200 application/json; charset=utf-8`. Anything else means the tunnel isn't reaching the backend — see [Troubleshooting](#troubleshooting).
8. Tell nginx to believe the tunnel, and keep nginx's ports to this server. Add these three lines to `.env`:
   ```env
   NGINX_TRUSTED_PROXIES=172.16.0.0/12
   HTTP_PORT=127.0.0.1:80
   HTTPS_PORT=127.0.0.1:443
   ```
   then run `docker compose up -d`. `172.16.0.0/12` is the range on most servers; [check yours](#the-range-for-a-proxy-on-the-same-server). Without the first line, every visitor is counted as the tunnel's one address, so a few wrong passwords from anyone lock everybody out of signing in, and everyone shares one limit of 300 requests a minute, which a table opening a map together can reach. Without the other two, a visitor reaching your server over IPv6 could choose the address CozyVTT counts them as. [Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits) explains both.
9. Confirm CozyVTT sees each visitor's own address and not the tunnel's, with the check in [Visitor addresses and sign-in limits](#visitor-addresses-and-sign-in-limits).

Once running, ports 80 and 443 are open to the server itself and nothing else, so only SSH (port 22, or your chosen alternative) needs to be reachable from the internet, and even that you can put behind Cloudflare Access if you want.

A tunnel makes browsers see HTTPS, so the backend's HSTS header starts to apply to your name: plan to keep it on HTTPS (see [HTTPS is remembered by browsers](#https-is-remembered-by-browsers)).

### When NOT to use a Cloudflare Tunnel

- You don't trust Cloudflare with TLS termination (they technically see decrypted traffic)
- You have strict data-residency requirements that conflict with Cloudflare's global edge
- You're running on LAN-only — no tunnel needed; just use the local IP or a Tailscale node

Alternatives in the same family: **Tailscale Funnel** (P2P, no third-party termination), **ngrok**, **inlets**, or running your own reverse proxy + WAF (more work, more control).

---

## The API Documentation

CozyVTT keeps a description of its HTTP routes in [`backend/docs/API_DOCUMENTATION.yaml`](../backend/docs/API_DOCUMENTATION.yaml) (an OpenAPI 3.0 file), and of its live-connection events in [`backend/docs/WEBSOCKET_DOCUMENTATION.md`](../backend/docs/WEBSOCKET_DOCUMENTATION.md). They are for developers. Running an instance needs neither, and there is nothing to set up or host.

They describe what the web client calls. That is **not a public API**: it is not versioned, carries no compatibility promise, and can change in any release. A program can still use it, by signing in as a user or, once an administrator turns on **Allow API Keys**, with a personal API key that user made (see [API keys](USER_GUIDE.md#api-keys)), and it then acts with that user's permissions. The [Community Projects](../README.md#community-projects) section of the README says more.

### Reading it

The YAML file is plain text and reads fine in any editor. For a formatted view, either:

- open [editor.swagger.io](https://editor.swagger.io) and paste the file in, or
- with Node.js installed, build a single page from the CozyVTT folder and open it in your browser:

  ```bash
  npx @redocly/cli build-docs backend/docs/API_DOCUMENTATION.yaml --output api-docs.html
  ```

There is no need to serve it from your instance. The bundled nginx only sees its own configuration and certificates, so a page on the host is not reachable through it anyway.

### Hiding it is not a protection

The routes are the same whether the file is published or not, since the web client's own code shows them to anyone who loads the page. What protects an instance is:

- every request is checked on the server: that the caller is signed in, their role in the campaign, and that they may touch what they ask for (`backend/src/middleware/` and `backend/src/services/permissions.ts`)
- rate limits: 5 failed sign-ins per 15 minutes, 20 wrong API keys per 15 minutes and 10 new accounts per hour from one address, 5 changes of one's own email address an hour per account, 300 requests a minute from one address, 30 uploads a minute per user, 20 campaign imports, 20 import previews and 20 campaign exports an hour per user, one at a time, 20 campaign invitation emails an hour per GM, and a limit per account on every kind of event sent to the live table (chat, dice, token moves, the GM's controls), set far above what a game sends
- uploads checked by what the file contains, not by its name or the type it claims
- Argon2id password hashing and a strong `SESSION_SECRET`
- security headers on every response: from helmet on the API, and from the frontend container on the app page (the manual install's Nginx example sets them itself)
