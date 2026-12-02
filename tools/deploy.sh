#!/usr/bin/env bash
# Deploys the committed HEAD to the server and rebuilds the containers there.
# Usage: tools/deploy.sh [ssh-host]   (default: oci)
# The server keeps its own ~/laundry/.env, which this never touches.
set -euo pipefail

host="${1:-oci}"
cd "$(git rev-parse --show-toplevel)"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Uncommitted changes are not deployed; only HEAD ($(git rev-parse --short HEAD)) is." >&2
fi

git archive --format=tar HEAD | ssh "$host" '
  set -euo pipefail
  mkdir -p ~/laundry && cd ~/laundry
  test -f .env || { echo "~/laundry/.env is missing on the server" >&2; exit 1; }
  find . -mindepth 1 -maxdepth 1 ! -name .env -exec rm -rf {} +
  tar -x
  sudo docker compose up -d --build --remove-orphans
  sudo docker image prune -f >/dev/null
  sudo docker compose ps
'
