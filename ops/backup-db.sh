#!/usr/bin/env bash
# Read-only pg_dump (custom format) to backups/<db>-<YYYYmmdd-HHMMSS>[-label].dump, keeping the last N unlabelled dumps.
#
# Usage:
#   ops/backup-db.sh                         # DATABASE_URL from env or backend/.env, keep 14
#   ops/backup-db.sh --keep 30 --label pre-003
#   ops/backup-db.sh --compose               # dump from the docker compose "postgres" service (no host client needed)
#   ops/backup-db.sh --url postgresql://user:pass@host:5432/aarogya_drishti --out /var/backups/aarogya
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
URL="${DATABASE_URL:-}"
OUT="$ROOT/backups"
KEEP=14
LABEL=""
COMPOSE=0

usage() { sed -n '2,9p' "$0"; exit "${1:-0}"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --url) URL="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --keep) KEEP="$2"; shift 2 ;;
    --label) LABEL="$2"; shift 2 ;;
    --compose) COMPOSE=1; shift ;;
    -h|--help) usage 0 ;;
    *) echo "Unknown option: $1" >&2; usage 1 ;;
  esac
done
[[ "$KEEP" =~ ^[0-9]+$ ]] && [ "$KEEP" -ge 1 ] || { echo "--keep must be a positive integer" >&2; exit 1; }
[[ "$LABEL" =~ ^[A-Za-z0-9_.-]*$ ]] || { echo "--label may only contain letters, digits, . _ -" >&2; exit 1; }

urldecode() { local s="${1//\\/\\\\}"; printf '%b' "${s//%/\\x}"; }

parse_url() {
  local re='^postgres(ql)?://([^:@/]*)(:([^@]*))?@([^:/?]+)(:([0-9]+))?/([^?]+)(\?(.*))?$'
  [[ "$1" =~ $re ]] || { echo "DATABASE_URL is not a postgresql:// URL" >&2; exit 1; }
  export PGUSER; PGUSER="$(urldecode "${BASH_REMATCH[2]}")"
  export PGPASSWORD; PGPASSWORD="$(urldecode "${BASH_REMATCH[4]}")"
  export PGHOST="${BASH_REMATCH[5]}"
  export PGPORT="${BASH_REMATCH[7]:-5432}"
  DB="$(urldecode "${BASH_REMATCH[8]}")"
  local q="${BASH_REMATCH[10]}"
  if [[ "$q" =~ (^|&)sslmode=([^&]+) ]]; then export PGSSLMODE="${BASH_REMATCH[2]}"; fi
  export PGCONNECT_TIMEOUT=10
}

mkdir -p "$OUT"
STAMP="$(date +%Y%m%d-%H%M%S)"

if [ "$COMPOSE" = 1 ]; then
  cd "$ROOT"
  DB="$(docker compose exec -T postgres sh -c 'printf %s "$POSTGRES_DB"')"
  NAME="$DB-$STAMP${LABEL:+-$LABEL}"
  FILE="$OUT/$NAME.dump"
  echo "Backing up compose service postgres/$DB -> $FILE"
  docker compose exec -T -e PGOPTIONS='-c default_transaction_read_only=on' postgres \
    sh -c 'pg_dump -U "$POSTGRES_USER" -Fc -Z 6 "$POSTGRES_DB"' > "$FILE.partial" || { rm -f "$FILE.partial"; exit 1; }
else
  if [ -z "$URL" ] && [ -f "$ROOT/backend/.env" ]; then
    URL="$(grep -E '^[[:space:]]*DATABASE_URL[[:space:]]*=' "$ROOT/backend/.env" | tail -n1 | sed -E 's/^[^=]*=[[:space:]]*//; s/[[:space:]]*$//; s/^["'\'']//; s/["'\'']$//')"
  fi
  [ -n "$URL" ] || { echo "No DATABASE_URL (use --url, env, or backend/.env)" >&2; exit 1; }
  parse_url "$URL"
  export PGOPTIONS='-c default_transaction_read_only=on'
  NAME="$DB-$STAMP${LABEL:+-$LABEL}"
  FILE="$OUT/$NAME.dump"
  echo "Backing up $PGUSER@$PGHOST:$PGPORT/$DB -> $FILE"
  pg_dump -Fc -Z 6 --no-password -d "$DB" -f "$FILE.partial" || { rm -f "$FILE.partial"; exit 1; }
fi

[ -s "$FILE.partial" ] || { echo "Backup is empty" >&2; rm -f "$FILE.partial"; exit 1; }
mv "$FILE.partial" "$FILE"
echo "OK: $FILE ($(du -k "$FILE" | cut -f1) KB)"

# Retention: only unlabelled timestamp-named dumps of this database are pruned.
{ ls -1 "$OUT" | grep -E "^${DB}-[0-9]{8}-[0-9]{6}\.dump$" || true; } | sort -r | tail -n +"$((KEEP + 1))" \
  | while read -r old; do rm -f "$OUT/$old"; echo "Pruned old backup: $old"; done
