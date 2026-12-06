#!/bin/bash
# CozyVTT Backend Startup Script
# Runs database migrations before starting the application

set -e

# Until the last line hands over to node, this script is the container's first
# process, and the first process ignores a signal it has no handler for: a
# `docker compose stop`, `restart` or upgrade while the backend was still
# starting waited out the whole stop_grace_period in docker-compose.yml. These
# handlers stop it once the step it is on is done (bash runs a trap after the
# command in the foreground), so a migration under way is never cut off. The
# root phase below starts this script again as appuser, which sets them again.
stop_while_starting() {
  echo "🛑 Stopped while starting, before the backend was running."
  exit "$1"
}
trap 'stop_while_starting 143' TERM
trap 'stop_while_starting 130' INT

# If running as root (production Docker with bind mounts), fix ownership of
# mounted directories then drop to the unprivileged appuser via su-exec.
# This is needed because Docker bind mounts are owned by the host (usually root),
# which overrides the chown done in the Dockerfile image layer. The backups
# mount is included: Docker creates a missing host directory as root, and the
# Admin Panel writes backups there as appuser.
if [ "$(id -u)" = "0" ]; then
  mkdir -p /app/uploads /app/logs /app/backups
  # The uploads and logs folders may be a NAS, CIFS or FUSE mount that
  # refuses an owner change; that is said, and the backend still starts. It
  # checks below, as appuser, that it can write to them.
  if ! chown -R appuser:appgroup /app/uploads 2>/dev/null; then
    echo "⚠️  Could not give the uploads folder to the backend user; if uploads fail, check the folder's owner." >&2
  fi
  if ! chown -R appuser:appgroup /app/logs 2>/dev/null; then
    echo "⚠️  Could not give the logs folder to the backend user; if no log files appear, check the folder's owner." >&2
  fi
  # Backups hold every credential on the instance: the directory is the
  # backend user's alone, on the host as in the container. The backups
  # folder may be a NAS or USB mount that refuses an owner or mode change;
  # that is said, and the backend still starts (the Admin Panel reports it if
  # it then cannot write there).
  if ! chown -R appuser:appgroup /app/backups 2>/dev/null; then
    echo "⚠️  Could not give the backups folder to the backend user; if backups fail, check the folder's owner." >&2
  fi
  if ! chmod 700 /app/backups 2>/dev/null; then
    echo "⚠️  Could not make the backups folder private (mode 700); its listing may be readable by other accounts." >&2
  fi
  # The backend_tmp volume was filled from the image when it was made, and
  # images before 1.5.4 held npm's compile cache there, owned by root.
  rm -rf /tmp/node-compile-cache 2>/dev/null || true
  exec su-exec appuser "$0" "$@"
fi

echo "================================================"
echo "🏰 CozyVTT Backend Startup"
echo "================================================"

# A backup or restore that was stopped part-way leaves its working copy of
# the database in /tmp, which is a volume in the Docker setup and outlives
# the container. Nothing is running yet, so any found now is a leftover.
if ! rm -rf /tmp/cozyvtt-db-* /tmp/cozyvtt-restore-* /tmp/cozyvtt-migrate-* 2>/dev/null; then
  echo "⚠️  Could not remove a leftover backup or restore folder from /tmp; it holds a copy of the database." >&2
fi

# A folder the backend cannot write to fails every upload, or every log
# line, later; say so now, with the user ID the folder has to allow.
for dir in /app/uploads /app/logs; do
  if [ -d "$dir" ] && [ ! -w "$dir" ]; then
    echo "⚠️  The backend user (user ID $(id -u)) cannot write to $dir. Give that folder on the host to user ID $(id -u), or let that user write to it." >&2
  fi
done

echo ""
echo "🔍 Checking database connection..."

# Parse DATABASE_URL to extract connection parameters for pg_isready
# Format: postgresql://user:password@host:port/dbname
DB_HOST=$(echo "$DATABASE_URL" | sed -E 's|.*@([^:/]+).*|\1|')
# The port is in the host part, between the @ and the first /; an address
# that names none uses 5432, as backup.sh reads it.
HOST_PORT="${DATABASE_URL#*://}"
HOST_PORT="${HOST_PORT%%/*}"
HOST_PORT="${HOST_PORT##*@}"
DB_PORT=5432
if [[ "$HOST_PORT" == *:* ]]; then DB_PORT="${HOST_PORT##*:}"; fi
DB_USER=$(echo "$DATABASE_URL" | sed -E 's|.*://([^:]+):.*|\1|')
DB_NAME=$(echo "$DATABASE_URL" | sed -E 's|.*/([^?]+).*|\1|')

echo "   Host: $DB_HOST  Port: $DB_PORT  User: $DB_USER  DB: $DB_NAME"

# Wait for database to be ready (max 60 seconds)
MAX_RETRIES=30
RETRY_COUNT=0

until pg_isready -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -q; do
  RETRY_COUNT=$((RETRY_COUNT + 1))
  if [ $RETRY_COUNT -ge $MAX_RETRIES ]; then
    echo "❌ Error: Database connection failed after $MAX_RETRIES attempts"
    echo "   Please check your DATABASE_URL and ensure PostgreSQL is running"
    pg_isready -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME"
    exit 1
  fi
  echo "⏳ Waiting for database to be ready... (attempt $RETRY_COUNT/$MAX_RETRIES)"
  sleep 2
done

echo "✅ Database connection successful"

# The migrations need PostgreSQL 13 or newer (gen_random_uuid() is built in
# from 13). On an older server the first start would stop part-way through a
# migration, and every start after it at "found failed migrations" with no
# cause, so the version is checked first and named. A check that cannot run
# at all says nothing here: the migrations then report what is wrong.
VERSION_CHECK="DO \$\$ BEGIN IF current_setting('server_version_num')::int < 130000 THEN RAISE EXCEPTION 'CozyVTT needs PostgreSQL 13 or newer; this database server runs PostgreSQL %', current_setting('server_version'); END IF; END \$\$;"
if ! CHECKED=$(echo "$VERSION_CHECK" | ./node_modules/.bin/prisma db execute --stdin 2>&1); then
  if echo "$CHECKED" | grep -q "CozyVTT needs PostgreSQL 13 or newer"; then
    echo "❌ Error: $(echo "$CHECKED" | grep -m 1 "CozyVTT needs PostgreSQL 13 or newer" | sed 's/.*\(CozyVTT needs\)/\1/')."
    echo "   Upgrade the database server to PostgreSQL 13 or newer (the Docker setup runs 15), then start again."
    echo "   Nothing in the database was changed."
    exit 1
  fi
fi

echo ""
echo "🔄 Running database migrations..."

# The migrations' output is kept as it is shown, so a failure can name the
# migration that failed: the status command the hint below suggests lists
# only the migrations not yet applied, never the failed one.
DEPLOY_OUTPUT=$(mktemp /tmp/cozyvtt-migrate-XXXXXX 2>/dev/null || echo /dev/null)

# The migration a failed `prisma migrate deploy` names in its output ($1):
# the one it was applying (P3018, "Migration name: ..."), or one an earlier
# start left failed (P3009, "The `...` migration started at ... failed").
failed_migration() {
  sed -n -E \
    -e 's/^[[:space:]]*Migration name: ([0-9]{14}_[A-Za-z0-9_]+).*/\1/p' \
    -e 's/^[[:space:]]*The `([0-9]{14}_[A-Za-z0-9_]+)` migration started at .* failed.*/\1/p' \
    "$1" 2>/dev/null | head -n 1
}

# The project's own Prisma: npx writes to the home folder, which is read-only
# in the production image.
if ( set -o pipefail; ./node_modules/.bin/prisma migrate deploy 2>&1 | tee "$DEPLOY_OUTPUT" ); then
  echo "✅ Migrations completed successfully"
  if [ "$DEPLOY_OUTPUT" != /dev/null ]; then rm -f "$DEPLOY_OUTPUT"; fi
else
  FAILED_MIGRATION=$(failed_migration "$DEPLOY_OUTPUT")
  if [ "$DEPLOY_OUTPUT" != /dev/null ]; then rm -f "$DEPLOY_OUTPUT"; fi
  echo "❌ Error: Migration failed"
  if [ -n "$FAILED_MIGRATION" ]; then
    echo "   The migration that failed is $FAILED_MIGRATION. Recover that one: the command below lists the migrations still to run, and does not always name the one that failed."
  fi
  echo "   The first failure above names the cause. To list the migrations while the backend restarts, run on the host:"
  echo "   docker compose run --rm -u appuser --entrypoint ./node_modules/.bin/prisma backend migrate status"
  echo "   How to recover: docs/DEPLOYMENT.md, 'The backend keeps restarting, and its log says Migration failed'"
  exit 1
fi

echo ""
echo "🚀 Starting CozyVTT backend..."
echo "================================================"
echo ""

exec "$@"
