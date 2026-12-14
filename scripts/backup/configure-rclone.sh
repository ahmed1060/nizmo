#!/usr/bin/env bash
# Writes rclone's config for backup.yml and restore.yml: the Drive, the
# bucket's S3 endpoint, and the encrypted mirror (LATER_CHANGES_PLAN.md §7.54).
#
# The mirror's password is the age private key the restore already holds, so
# there is no new secret to keep: changing AGE_PRIVATE_KEY makes the mirror
# and every dated assets folder unreadable, as it already does the dumps.
set -euo pipefail

for v in GDRIVE_CLIENT_ID GDRIVE_CLIENT_SECRET RCLONE_CONFIG_GDRIVE_TOKEN \
         GDRIVE_FOLDER_ID SUPABASE_URL S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY \
         MIRROR_SECRET; do
  test -n "${!v:-}" || { echo "::error::$v is not set"; exit 1; }
done

MIRROR_PASS=$(rclone obscure "$MIRROR_SECRET")
# Obscured is reversible, so it is as secret as the key itself.
echo "::add-mask::$MIRROR_PASS"

mkdir -p ~/.config/rclone
umask 077
cat > ~/.config/rclone/rclone.conf <<CONF
[gdrive]
type = drive
scope = drive.file
client_id = ${GDRIVE_CLIENT_ID}
client_secret = ${GDRIVE_CLIENT_SECRET}
token = ${RCLONE_CONFIG_GDRIVE_TOKEN}
root_folder_id = ${GDRIVE_FOLDER_ID}

[supa]
type = s3
provider = Other
access_key_id = ${S3_ACCESS_KEY_ID}
secret_access_key = ${S3_SECRET_ACCESS_KEY}
endpoint = ${SUPABASE_URL}/storage/v1/s3
region = eu-west-1

[mirror]
type = crypt
remote = gdrive:assets-mirror
password = ${MIRROR_PASS}
CONF
