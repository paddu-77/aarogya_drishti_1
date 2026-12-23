#!/usr/bin/env bash
# pg_restore a custom-format dump into a TARGET database (created if missing).
# Refuses the live database (name in DATABASE_URL / POSTGRES_DB) and existing non-empty databases unless --force.
#
# Usage:
#   ops/restore-db.sh --file backups/aarogya_drishti-20261031-110519.dump --target aarogya_drishti_copy
#   ops/restore-db.sh --file latest --target aarogya_drishti_copy --compose     # restore inside the compose postgres service
#   ops/restore-db.sh --file backups/x.dump --target aarogya_drishti --force     # overwrite LIVE: written approval + stop backend first
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
URL="${DATABASE_URL:-}"
FILE=""
TARGET=""
FORCE=0
COMPOSE=0

usage() { sed -n '2,9p' "$0"; exit "${1:-0}"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --file) FILE="$2"; shift 2 ;;
    --target) TARGET="$2"; shift 2 ;;
    --url) URL="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --compose) COMPOSE=1; shift ;;
    -h|--help) usage 0 ;;
    *) echo "Unknown option: $1" >&2; usage 1 ;;
  esac
done
[ -n "$FILE" ] && [ -n "$TARGET" ] || usage 1
[[ "$TARGET" =~ ^[A-Za-z_][A-Za-z0-9_]{0,62}$ ]] || { echo "Invalid target database name: $TARGET" >&2; exit 1; }

if [ "$FILE" = "latest" ]; then
  FILE="$(ls -1t "$ROOT"/backups/*.dump 2>/dev/null | head -n1 || true)"
  [ -n "$FILE" ] || { echo "No .dump files in backups/" >&2; exit 1; }
fi
[ -f "$FILE" ] || { echo "Dump file not found: $FILE" >&2; exit 1; }

urldecode() { local s="${1//\\/\\\\}"; printf '%b' "${s//%/\\x}"; }
parse_url() {
  local re='^postgres(ql)?://([^:@/]*)(:([^@]*))?@([^:/?]+)(:([0-9]+))?/([^?]+)(\?(.*))?$'
  [[ "$1" =~ $re ]] || { echo "DATABASE_URL is not a postgresql:// URL" >&2; exit 1; }
  export PGUSER; PGUSER="$(urldecode "${BASH_REMATCH[2]}")"
  export PGPASSWORD; PGPASSWORD="$(urldecode "${BASH_REMATCH[4]}")"
  export PGHOST="${BASH_REMATCH[5]}"
  export PGPORT="${BASH_REMATCH[7]:-5432}"
  LIVE_DB="$(urldecode "${BASH_REMATCH[8]}")"
  local q="${BASH_REMATCH[10]}"
  if [[ "$q" =~ (^|&)sslmode=([^&]+) ]]; then export PGSSLMODE="${BASH_REMATCH[2]}"; fi
  export PGCONNECT_TIMEOUT=10
}

if [ "$COMPOSE" = 1 ]; then
  cd "$ROOT"
  dc() { docker compose exec -T postgres "$@"; }
  LIVE_DB="$(dc sh -c 'printf %s "$POSTGRES_DB"')"
  PSQL() { dc sh -c 'psql -X -At -U "$POSTGRES_USER" "$@"' psql "$@"; }
  CREATEDB() { dc sh -c 'createdb -U "$POSTGRES_USER" "$1"' createdb "$1"; }
  RESTORE() { dc sh -c 'pg_restore -U "$POSTGRES_USER" "$@"' pg_restore "$@" < "$FILE"; }
  LIST() { dc sh -c 'pg_restore --list' < "$FILE" > /dev/null; }
else
  if [ -z "$URL" ] && [ -f "$ROOT/backend/.env" ]; then
    URL="$(grep -E '^[[:space:]]*DATABASE_URL[[:space:]]*=' "$ROOT/backend/.env" | tail -n1 | sed -E 's/^[^=]*=[[:space:]]*//; s/[[:space:]]*$//; s/^["'\'']//; s/["'\'']$//')"
  fi
  [ -n "$URL" ] || { echo "No DATABASE_URL (use --url, env, or backend/.env)" >&2; exit 1; }
  parse_url "$URL"
  PSQL() { psql -X -At --no-password "$@"; }
  CREATEDB() { createdb --no-password "$1"; }
  RESTORE() { pg_restore --no-password "$@" "$FILE"; }
  LIST() { pg_restore --list "$FILE" > /dev/null; }
fi

if [ "$TARGET" = "$LIVE_DB" ] && [ "$FORCE" != 1 ]; then
  echo "REFUSED: '$TARGET' is the live database. Restore into another name, or re-run with --force after written approval (stop the backend first)." >&2
  exit 2
fi

LIST || { echo "Not a valid pg_dump custom-format archive: $FILE" >&2; exit 1; }

ARGS=(--no-owner --no-privileges --exit-on-error -d "$TARGET")
EXISTS="$(PSQL -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '$TARGET'")"
if [ "$EXISTS" != "1" ]; then
  echo "Creating database $TARGET"
  CREATEDB "$TARGET"
else
  TABLES="$(PSQL -d "$TARGET" -c "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')")"
  if [ "$TABLES" -gt 0 ] && [ "$FORCE" != 1 ]; then
    echo "REFUSED: database '$TARGET' exists and has $TABLES tables. Use a new target name or --force to replace its contents." >&2
    exit 2
  fi
  if [ "$TABLES" -gt 0 ]; then
    echo "WARNING: replacing existing objects in '$TARGET' (--clean --if-exists)" >&2
    ARGS=(--clean --if-exists --single-transaction "${ARGS[@]}")
  fi
fi

echo "Restoring $FILE -> $TARGET"
RESTORE "${ARGS[@]}"
COUNT="$(PSQL -d "$TARGET" -c "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')")"
echo "OK: restored $COUNT tables into '$TARGET'"
