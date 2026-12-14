# shellcheck shell=bash
# Shared by the backup scripts (LATER_CHANGES_PLAN.md §7.54). Sourced, not run.
#
# The Drive keeps the bucket once, in an encrypted mirror, and each run copies
# only what changed from Supabase into it. What a run replaced or deleted is
# kept under that run's date, so a restore can step back to any day still
# kept:
#
#   assets-mirror/            the bucket as of the last run (names encrypted)
#   daily/<stamp>/            each run: db dump, manifest, file list, and
#     assets-changes/         the files that run replaced or deleted
#   weekly|monthly|manual|prerestore/<stamp>/
#     assets/                 a full copy of the mirror, made inside Drive
#
# A <stamp> is the run's time in Cairo, YYYY-MM-DD_HHMM, so names sort by time.

STAMP_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}$'
MIRROR_ROOT='gdrive:assets-mirror'

# The mirror's key, for the crypt remotes made on the fly below. Read from
# the config configure-rclone.sh wrote, never typed into a command.
RCLONE_CRYPT_PASSWORD="$(rclone config dump | jq -r '.mirror.password')"
export RCLONE_CRYPT_PASSWORD

# The encrypted name, under the mirror's root, of a path inside the mirror.
# rclone encrypts each part of a path on its own, so a folder moved out of the
# mirror reads with the same key wherever it lands.
enc_path() {
  rclone cryptdecode --reverse mirror: "$1" | awk -F'\t' '{ gsub(/^ +| +$/, "", $2); print $2 }'
}

# A crypt remote over any folder of the Drive, with the mirror's key.
crypt_at() {
  printf ":crypt,remote='%s':" "$1"
}

# Lists one folder (rclone lsf, with the arguments given). A folder that isn't
# there yet lists as empty. Any other failure fails the call, so a run never
# reads "Drive didn't answer" as "no history" and restores the wrong version
# of a file. Callers take the listing into a variable first: under set -e a
# failure inside `for d in $(...)` would not stop the script.
list_dir() {
  local out rc=0 err
  err=$(mktemp)
  out=$(rclone lsf "$@" 2>"$err") || rc=$?
  if [ "$rc" = 3 ]; then rm -f "$err"; return 0; fi # directory not found
  if [ "$rc" != 0 ]; then
    cat "$err" >&2; rm -f "$err"
    echo "::error::Could not list ${*: -1} (rclone exit $rc)" >&2
    return "$rc"
  fi
  rm -f "$err"
  if [ -n "$out" ]; then printf '%s\n' "$out"; fi
}

# Moves what one run replaced or deleted out of the mirror, into its day.
move_pending() {
  local stamp=$1 enc listed
  enc=$(enc_path "pending/$stamp")
  listed=$(list_dir -R --files-only "$MIRROR_ROOT/$enc") || return 1
  if [ -n "$listed" ]; then
    rclone move "$MIRROR_ROOT/$enc" "gdrive:daily/$stamp/assets-changes" \
      --delete-empty-src-dirs --fast-list --transfers 8
  fi
  rclone rmdirs "$MIRROR_ROOT/$enc" >/dev/null 2>&1 || true
}

# The dated folders under one remote folder, oldest first.
dated_dirs() {
  local listing
  listing=$(list_dir --dirs-only "$1") || return 1
  printf '%s\n' "$listing" | sed 's#/$##' | { grep -E "$STAMP_RE" || true; } | LC_ALL=C sort
}
