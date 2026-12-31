#!/usr/bin/env bash
# Dumps the database, proves the dump restores, then encrypts it. Prints no data: the log may be public.
# Needs: BACKUP_DATABASE_URL, BACKUP_PASSPHRASE, VERIFY_DATABASE_URL (an EMPTY throwaway database).
# Usage: scripts/backup-db.sh <output file ending in .gpg>
set -euo pipefail
out=${1:?output file}
if [ -z "${BACKUP_DATABASE_URL:-}" ] || [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  echo "Backups are not set up: add the BACKUP_DATABASE_URL and BACKUP_PASSPHRASE secrets (docs/DEPLOYMENT.md, section 11)." >&2
  exit 1
fi
if [ "${#BACKUP_PASSPHRASE}" -lt 32 ]; then
  echo "BACKUP_PASSPHRASE must have at least 32 characters." >&2
  exit 1
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

pg_dump "$BACKUP_DATABASE_URL" --format=custom --no-owner --no-acl --schema=public --schema=drizzle --file="$tmp/db.dump"

# The empty database already has a public schema.
psql "$VERIFY_DATABASE_URL" -qv ON_ERROR_STOP=1 -c 'drop schema public'
pg_restore --no-owner --no-acl --exit-on-error --dbname="$VERIFY_DATABASE_URL" "$tmp/db.dump"
[ "$(psql "$VERIFY_DATABASE_URL" -qtAc 'select exists (select 1 from public.users)')" = t ] || { echo "The restored copy has no users." >&2; exit 1; }

gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 --output "$out" "$tmp/db.dump" 3<<<"$BACKUP_PASSPHRASE"
echo "Backup made, restored for checking, and encrypted."
