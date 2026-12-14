#!/usr/bin/env bash
# Rebuilds the bucket as one dated backup had it (LATER_CHANGES_PLAN.md §7.54).
#
#   assets-restore.sh <folder> <stamp> <out-dir>
#
# Reads only from Drive. A weekly, monthly, manual or prerestore backup is a
# full copy already. A daily one starts from the mirror and puts back, newest
# run first, what each later run replaced or deleted, so the oldest of them,
# the state as of <stamp>, is written last. Files the backup's list doesn't
# have, added since, are then left out.
#
# Needs AGE_PRIVATE_KEY, to read the file list.
set -euo pipefail
. "$(dirname "$0")/common.sh"

FOLDER=${1:?folder}; STAMP=${2:?stamp}; OUT=${3:?out-dir}
case "$FOLDER" in daily|weekly|monthly|manual|prerestore) ;; *) echo "::error::Not a backup folder: $FOLDER"; exit 1 ;; esac
[[ $STAMP =~ $STAMP_RE ]] || { echo "::error::Not a stamp: $STAMP"; exit 1; }
test -n "${AGE_PRIVATE_KEY:-}" || { echo "::error::AGE_PRIVATE_KEY is not set"; exit 1; }

# The tree becomes the bucket, so it starts empty: nothing already in the
# folder may ride along into the sync.
if [ -e "$OUT" ] && [ -n "$(ls -A "$OUT")" ]; then
  echo "::error::$OUT is not empty; the rebuild needs an empty folder"; exit 1
fi

WORK=$(mktemp -d)
trap 'rm -rf "${WORK:?}"' EXIT
mkdir -p "$OUT"

rclone copy "gdrive:$FOLDER/$STAMP/assets-list.txt.age" "$WORK/" || true
test -f "$WORK/assets-list.txt.age" \
  || { echo "::error::$FOLDER/$STAMP has no file list; its assets can't be restored"; exit 1; }
printf '%s\n' "$AGE_PRIVATE_KEY" > "$WORK/key.age"
age -d -i "$WORK/key.age" -o "$WORK/want.txt" "$WORK/assets-list.txt.age"
rm -f "${WORK:?}/key.age"
LC_ALL=C sort -o "$WORK/want.txt" "$WORK/want.txt"

if [ "$FOLDER" = daily ]; then
  rclone copy mirror:current "$OUT" --transfers 8 --fast-list
  # A listing Drive fails to give stops the restore (list_dir): a day
  # skipped here would leave the newer version of a file it changed.
  DAILY=$(dated_dirs gdrive:daily)
  PENDING=$(dated_dirs mirror:pending)
  {
    for d in $DAILY;   do if [[ "$d" > "$STAMP" ]]; then echo "$d daily";   fi; done
    for d in $PENDING; do if [[ "$d" > "$STAMP" ]]; then echo "$d pending"; fi; done
  } | LC_ALL=C sort -r > "$WORK/chain.txt"
  while read -r d kind; do
    if [ "$kind" = pending ]; then
      SRC="mirror:pending/$d"
    else
      CHANGES=$(list_dir --max-depth 1 "gdrive:daily/$d/assets-changes")
      [ -n "$CHANGES" ] || continue
      SRC=$(crypt_at "gdrive:daily/$d/assets-changes")
    fi
    echo "Putting back what the run of $d replaced or deleted."
    rclone copy "$SRC" "$OUT" --ignore-times --transfers 8 --fast-list
  done < "$WORK/chain.txt"
else
  rclone copy "$(crypt_at "gdrive:$FOLDER/$STAMP/assets")" "$OUT" --transfers 8 --fast-list
fi

(cd "$OUT" && find . -type f | sed 's#^\./##' | LC_ALL=C sort) > "$WORK/have.txt"
LC_ALL=C comm -23 "$WORK/have.txt" "$WORK/want.txt" > "$WORK/extra.txt"
LC_ALL=C comm -13 "$WORK/have.txt" "$WORK/want.txt" > "$WORK/missing.txt"

if [ -s "$WORK/missing.txt" ]; then
  echo "::error::$(wc -l < "$WORK/missing.txt") files of $FOLDER/$STAMP could not be rebuilt; nothing was restored to the bucket."
  exit 1
fi
while IFS= read -r f; do
  [ -n "$f" ] && rm -f -- "${OUT:?}/${f:?}"
done < "$WORK/extra.txt"
find "$OUT" -mindepth 1 -type d -empty -delete
echo "Rebuilt $FOLDER/$STAMP: $(wc -l < "$WORK/want.txt") files; $(wc -l < "$WORK/extra.txt") added since were left out."
