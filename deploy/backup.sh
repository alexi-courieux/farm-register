#!/usr/bin/env bash
# SPDX-FileCopyrightText: Farm Register contributors
# SPDX-License-Identifier: AGPL-3.0-only

# Backs up a Farm Register server to an encrypted restic repository (an S3-compatible bucket):
# the database (pg_dump) and, unless they are already in a bucket (FARM_S3_BUCKET), the
# attachments volume. Then drops old snapshots, and once a week checks part of the stored data.
#
# Run it as root from cron on the host (it needs Docker, and reads the volume's directory):
#   15 3 * * * /opt/farm-register/deploy/backup.sh >> /var/log/farm-register-backup.log 2>&1
# Settings: deploy/backup.env (from backup.env.example). Restore: docs/self-hosting/README.md.
# Needs restic 0.17 or later.

set -Eeuo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG="${FARM_BACKUP_CONFIG:-$DEPLOY_DIR/backup.env}"
COMPOSE=(docker compose -f "$DEPLOY_DIR/docker-compose.yml")
# The compose file names the project farm-register, so its volume is farm-register_files.
FILES_VOLUME=farm-register_files
# The same name on every snapshot, so backups go on in the same series after a move to a new machine.
SNAPSHOT_HOST=farm-register

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }

notify() {
  [[ -n "${BACKUP_PING_URL:-}" ]] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null "$BACKUP_PING_URL$1" || log "warning: could not reach BACKUP_PING_URL"
}

on_error() {
  log "BACKUP FAILED (line $1)"
  notify /fail
}
trap 'on_error $LINENO' ERR

if [[ ! -r "$CONFIG" ]]; then
  echo "No settings at $CONFIG: copy deploy/backup.env.example to deploy/backup.env and edit it." >&2
  exit 1
fi
set -a
# shellcheck source=/dev/null
. "$CONFIG"
set +a
: "${RESTIC_REPOSITORY:?set RESTIC_REPOSITORY in $CONFIG}"
: "${RESTIC_PASSWORD_FILE:?set RESTIC_PASSWORD_FILE in $CONFIG}"

# One backup at a time (a slow upload must not overlap the next night's run).
exec 9>/run/lock/farm-register-backup.lock
if ! flock -n 9; then
  log "another backup is still running; skipping this one"
  exit 0
fi

# --stdin-from-command (restic 0.17) fails the snapshot when pg_dump fails, instead of saving
# half a dump.
version="$(restic version | awk '{print $2}')"
if [[ "$(printf '%s\n' 0.17.0 "$version" | sort -V | head -n1)" != 0.17.0 ]]; then
  echo "restic $version is too old: 0.17 or later is needed (restic self-update)." >&2
  exit 1
fi

if ! restic cat config >/dev/null 2>&1; then
  echo "Can't open the restic repository $RESTIC_REPOSITORY: wrong keys or password, or not created yet (restic init)." >&2
  exit 1
fi

log "backing up the database"
restic backup --host "$SNAPSHOT_HOST" --tag db --stdin-filename farm_register.dump \
  --stdin-from-command -- \
  "${COMPOSE[@]}" exec -T db pg_dump -U farm_register -Fc farm_register

# Attachments in a bucket are not copied here: turn on versioning or replication for that
# bucket at its provider instead.
if grep -Eq '^[[:space:]]*FARM_S3_BUCKET=[^[:space:]]' "$DEPLOY_DIR/.env" 2>/dev/null; then
  log "attachments are in an S3 bucket (FARM_S3_BUCKET): not backed up here"
else
  files_dir="$(docker volume inspect "$FILES_VOLUME" --format '{{.Mountpoint}}')"
  log "backing up attachments ($files_dir)"
  restic backup --host "$SNAPSHOT_HOST" --tag files "$files_dir"
fi

log "dropping old snapshots"
restic forget --host "$SNAPSHOT_HOST" --prune \
  --keep-daily "${KEEP_DAILY:-7}" --keep-weekly "${KEEP_WEEKLY:-4}" --keep-monthly "${KEEP_MONTHLY:-6}"

if [[ "$(date +%u)" == "${CHECK_WEEKDAY:-7}" ]]; then
  log "checking a tenth of the stored data"
  restic check --read-data-subset=1/10
fi

log "backup done"
notify ""
