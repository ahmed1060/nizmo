#!/usr/bin/env bash
# One run's assets (LATER_CHANGES_PLAN.md §7.54).
#
#   assets-snapshot.sh <stamp> [weekly|monthly|manual|prerestore ...]
#
# Brings the encrypted mirror up to date with the bucket, downloading from
# Supabase only what is new or changed. What the run replaced or deleted goes
# to daily/<stamp>/assets-changes, with the file list and manifest beside it.
# Each folder named after the stamp also gets a full copy of the mirror, made
# inside Drive, so it costs no Supabase egress.
#
# Needs AGE_PUBLIC_KEY, to encrypt the file list: the names are as private as
# the files.
set -euo pipefail
. "$(dirname "$0")/common.sh"

STAMP=${1:?stamp}; shift
[[ $STAMP =~ $STAMP_RE ]] || { echo "::error::Not a stamp: $STAMP"; exit 1; }
for dest in "$@"; do
  case "$dest" in weekly|monthly|manual|prerestore) ;; *) echo "::error::Not a full-copy folder: $dest"; exit 1 ;; esac
done
test -n "${AGE_PUBLIC_KEY:-}" || { echo "::error::AGE_PUBLIC_KEY is not set"; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "${WORK:?}"' EXIT

# A run that synced and then failed left what it replaced under pending/.
# File it under its own run's day before this run adds its own, so a restore
# still steps back through it.
STRANDED=$(dated_dirs mirror:pending)
for d in $STRANDED; do
  [ "$d" = "$STAMP" ] || move_pending "$d"
done

rclone size supa:app-assets --json > "$WORK/manifest.json"
cat "$WORK/manifest.json"

# Only new and changed files come down from Supabase. On the very first run
# the mirror is empty, so that one run downloads the whole bucket.
rclone sync supa:app-assets mirror:current \
  --backup-dir "mirror:pending/$STAMP" --transfers 8 --fast-list

rclone lsf -R --files-only --fast-list mirror:current | LC_ALL=C sort > "$WORK/assets-list.txt"
EXPECTED=$(jq -r '.count' "$WORK/manifest.json")
HAVE=$(wc -l < "$WORK/assets-list.txt")
echo "bucket reports $EXPECTED objects; mirror holds $HAVE files"
test "$HAVE" -ge "$EXPECTED" \
  || { echo "::error::Mirror incomplete: expected $EXPECTED, holds $HAVE"; exit 1; }

printf '%s\n' "$AGE_PUBLIC_KEY" > "$WORK/key.pub"
age -R "$WORK/key.pub" -o "$WORK/assets-list.txt.age" "$WORK/assets-list.txt"
rm -f "${WORK:?}/assets-list.txt" "${WORK:?}/key.pub"

move_pending "$STAMP"
rclone copy "$WORK/manifest.json"       "gdrive:daily/$STAMP/"
rclone copy "$WORK/assets-list.txt.age" "gdrive:daily/$STAMP/"

CURRENT=$(enc_path current)
for dest in "$@"; do
  echo "Full copy of the mirror into $dest/$STAMP, inside Drive."
  rclone copy "$MIRROR_ROOT/$CURRENT" "gdrive:$dest/$STAMP/assets" --fast-list --transfers 8
  rclone copy "$WORK/manifest.json"       "gdrive:$dest/$STAMP/"
  rclone copy "$WORK/assets-list.txt.age" "gdrive:$dest/$STAMP/"
  COPIED=$(rclone size "$(crypt_at "gdrive:$dest/$STAMP/assets")" --json | jq -r '.count')
  test "$COPIED" -ge "$EXPECTED" \
    || { echo "::error::$dest/$STAMP copy incomplete: expected $EXPECTED, holds $COPIED"; exit 1; }
done
