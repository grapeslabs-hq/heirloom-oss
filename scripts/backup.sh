#!/usr/bin/env bash
# Saves the database, the attached files and the settings in one archive, while Heirloom runs.
#
#   sudo ./scripts/backup.sh [folder]      (default /var/backups/heirloom)
#
# The archive holds your mail password, your AI key and everyone's stories: keep it private, and copy it off the server.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo 'backup: run it as root (sudo)' >&2; exit 1; }
umask 077
out=$(mkdir -p "${1:-/var/backups/heirloom}" && cd "${1:-/var/backups/heirloom}" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
(cd / && runuser -u heirloom -- env DATA_DIR=/var/lib/heirloom /opt/nodejs/bin/node /opt/heirloom/current/server/backup.js) >"$tmp/heirloom.db"
[ -s "$tmp/heirloom.db" ] || { echo 'backup: the database copy is empty' >&2; exit 1; }
cp /etc/heirloom/heirloom.env "$tmp/heirloom.env"
mkdir -p /var/lib/heirloom/files
archive=$out/heirloom-$(date -u +%Y%m%d-%H%M%S).tar.gz
# 1 means a file came or went while tar read the folder, which a running server does; the name appears when it is whole
code=0
tar -czf "$archive.part" -C "$tmp" heirloom.db heirloom.env -C /var/lib/heirloom --exclude='*.part' files || code=$?
if [ "$code" -gt 1 ]; then
  rm -f "$archive.part"
  echo 'backup: could not write the archive' >&2
  exit 1
fi
mv "$archive.part" "$archive"
echo "$archive"
