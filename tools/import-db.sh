#!/usr/bin/env bash
# Replaces the server's usage log with this computer's data/laundry.db.
#
#   tools/import-db.sh [ssh-host]   (default: oci)
#
# - Takes a consistent snapshot, so the local server can keep running.
# - Leaves out what only works here: stored tokens (encrypted with this computer's
#   key) and push subscriptions (made for this computer's address and VAPID keys).
#   Reconnect the SmartThings token in /admin afterwards.
# - Stops the app on the server, keeps the old database next to it as
#   laundry.db.before-import-<time>, puts the snapshot in, and starts the app again.
set -euo pipefail

host="${1:-oci}"
cd "$(git rev-parse --show-toplevel)"

src="${LAUNDRY_DB_PATH:-data/laundry.db}"
test -f "$src" || { echo "No database at $src" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

node - "$src" "$tmp/laundry.db" <<'EOF'
const { DatabaseSync } = require("node:sqlite");
const [src, out] = process.argv.slice(2);

new DatabaseSync(src, { readOnly: true }).exec(`VACUUM INTO '${out.replaceAll("'", "''")}'`);

const db = new DatabaseSync(out);
const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));

db.exec("DELETE FROM meta WHERE key IN ('token', 'token_set_at')");
if (tables.has("accounts")) db.exec("UPDATE accounts SET token = NULL, token_set_at = NULL");
if (tables.has("push_subscriptions")) db.exec("DELETE FROM push_subscriptions");
db.exec("VACUUM");

const count = (table) => (tables.has(table) ? db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n : 0);
console.log(`Snapshot: ${count("attribute_changes")} logged changes, ${count("machines")} machines, ${count("slots")} slots`);
EOF

remote_dir="/tmp/laundry-import-$$"
ssh "$host" "mkdir -p $remote_dir && chmod 755 $remote_dir"
scp -q "$tmp/laundry.db" "$host:$remote_dir/laundry.db"

ssh "$host" "REMOTE_DIR=$remote_dir bash -s" <<'EOF'
set -euo pipefail
cd /srv/laundry
chmod 644 "$REMOTE_DIR/laundry.db"

sudo docker compose stop app
# -T: this script itself arrives on stdin, which the container must not read.
sudo docker compose run --rm -T --no-deps -v "$REMOTE_DIR:/in:ro" --entrypoint sh app -c '
  set -e
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  for f in laundry.db laundry.db-wal laundry.db-shm; do
    if [ -f "/data/$f" ]; then mv "/data/$f" "/data/$f.before-import-$stamp"; fi
  done
  cp /in/laundry.db /data/laundry.db
  echo "Old database kept as /data/laundry.db.before-import-$stamp"
'
sudo docker compose start app
rm -rf "$REMOTE_DIR"
echo "Imported. Reconnect the SmartThings token in /admin."
EOF
