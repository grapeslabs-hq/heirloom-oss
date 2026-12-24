#!/usr/bin/env bash
# Brings back an archive made by scripts/backup.sh, on a server where Heirloom is deployed.
#
#   sudo ./scripts/restore.sh heirloom-<date>.tar.gz --yes
#
# What is there now is moved aside (/var/lib/heirloom.before-<date>), not deleted. The settings of this server stay.
# The archive holds the old settings too (heirloom.env), in case you need them: links already sent or printed only work
# while PUBLIC_URL is the address they were made with.
set -euo pipefail
die() { echo "restore: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die 'run it as root (sudo)'
archive=${1:-}
[ -f "$archive" ] || die 'usage: restore.sh <archive> --yes'
[ "${2:-}" = --yes ] || die "this replaces every account and story on this server with those in $archive. Add --yes to do it."
[ -f /etc/heirloom/heirloom.env ] || die 'run scripts/setup-server.sh and scripts/deploy.sh first'

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tar -xzf "$archive" -C "$tmp" --no-same-owner
for part in heirloom.db files; do [ -e "$tmp/$part" ] || die 'not a Heirloom backup'; done

stamp=$(date -u +%Y%m%d-%H%M%S)
# everything is put together beside the data folder first: a full disk stops here, with Heirloom still running
new=/var/lib/heirloom.new-$stamp
trap 'rm -rf "$tmp" "$new"' EXIT
install -d -m 700 "$new"
cp "$tmp/heirloom.db" "$new/heirloom.db"
cp -R "$tmp/files" "$new/files"
chown -R heirloom:heirloom "$new"

systemctl stop heirloom
mv /var/lib/heirloom "/var/lib/heirloom.before-$stamp"
mv "$new" /var/lib/heirloom
systemctl start heirloom
port=$(sed -n 's/^PORT=//p' /etc/heirloom/heirloom.env | tail -n 1)
answers=''
for _ in $(seq 1 30); do
  if curl -fsS -m 3 "http://127.0.0.1:${port:-3000}/healthz" >/dev/null 2>&1; then answers=1; break; fi
  sleep 1
done
[ -n "$answers" ] || die "the data is in place but Heirloom does not answer: journalctl -u heirloom. The earlier data is in /var/lib/heirloom.before-$stamp"
echo "Restored. The earlier data is in /var/lib/heirloom.before-$stamp"
