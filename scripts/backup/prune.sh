#!/usr/bin/env bash
# Ages out old backups (LATER_CHANGES_PLAN.md §7.54): daily folders after
# 7 days, and the newest 4 weekly, 3 monthly, 3 manual and 3 prerestore kept.
# Folders are judged by the date in their name, never by a file's age: the
# files in a full copy keep the age of the upload they came from.
#
# Backups from before §7.54, flat files with no dated folder, keep the ages
# they had (7, 28, 365 and 30 days).
set -euo pipefail
. "$(dirname "$0")/common.sh"

CUTOFF=$(TZ=Africa/Cairo date -d '7 days ago' +%Y-%m-%d_%H%M)
DAILY=$(dated_dirs gdrive:daily)
for d in $DAILY; do
  if [[ "$d" < "$CUTOFF" ]]; then echo "Removing daily/$d"; rclone purge "gdrive:daily/$d"; fi
done

keep_newest() {
  local folder=$1 keep=$2 d dirs
  dirs=$(dated_dirs "gdrive:$folder") || return 1
  for d in $(printf '%s\n' "$dirs" | LC_ALL=C sort -r | tail -n +"$((keep + 1))"); do
    echo "Removing $folder/$d"
    rclone purge "gdrive:$folder/$d"
  done
}
keep_newest weekly 4
keep_newest monthly 3
keep_newest manual 3
keep_newest prerestore 3

# --max-depth 1: only the flat files of the old layout, never a dated folder.
rclone delete gdrive:daily      --max-depth 1 --min-age 7d   || true
rclone delete gdrive:weekly     --max-depth 1 --min-age 28d  || true
rclone delete gdrive:monthly    --max-depth 1 --min-age 365d || true
rclone delete gdrive:prerestore --max-depth 1 --min-age 30d  || true
