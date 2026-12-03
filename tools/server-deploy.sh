#!/usr/bin/env bash
# Runs on the server, in /srv/laundry (a git checkout). Switches to one commit:
# checks out its compose files, then pulls its image from ghcr.io (or builds it
# with --build), restarts, and waits until the app answers.
# The checkout holds only the files the server runs (see SERVER_FILES); the
# image already has the app, and --build reads the source from GitHub.
#
#   server-deploy.sh <full commit sha> [--build]
#
# GitHub Actions' deploy key may run only this script: its authorized_keys entry
# forces it, and the requested command arrives in SSH_ORIGINAL_COMMAND.
# Rolling back is the same call with an older commit.
set -euo pipefail

read -r sha mode extra <<<"${SSH_ORIGINAL_COMMAND:-$*}" || true

if [[ ! "${sha:-}" =~ ^[0-9a-f]{40}$ || ! "${mode:-}" =~ ^(--build)?$ || -n "${extra:-}" ]]; then
  echo "usage: server-deploy.sh <full commit sha> [--build]" >&2
  exit 2
fi

cd /srv/laundry
test -f .env || { echo "/srv/laundry/.env is missing" >&2; exit 1; }

# Non-cone patterns: cone mode would always keep every file in the top folder.
SERVER_FILES=(/compose.yaml /Caddyfile /tools/server-deploy.sh)

echo "==> Checking out ${sha:0:7}"
git fetch --quiet origin "$sha"
git sparse-checkout set --no-cone "${SERVER_FILES[@]}"
git checkout --quiet --force "$sha"
# Removes files the commit no longer has. -e keeps .env even though the sparse
# checkout leaves .gitignore out of the working tree.
git clean -fdq -e /.env

# Remember the version, so a plain `docker compose up -d` keeps running it.
if grep -q '^IMAGE_TAG=' .env; then
  sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$sha/" .env
else
  echo "IMAGE_TAG=$sha" >>.env
fi

if [[ "$mode" == --build ]]; then
  echo "==> Building the image here"
  # The checkout has no source, so Docker fetches this commit from GitHub.
  sudo BUILD_CONTEXT="$(git remote get-url origin)#$sha" docker compose build app
else
  echo "==> Pulling the image"
  sudo docker compose pull --quiet app
fi

echo "==> Restarting"
sudo docker compose up -d --remove-orphans
# Caddy reads the Caddyfile only at start, and a changed Caddyfile alone doesn't restart it.
sudo docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile

echo "==> Waiting for the app"
for _ in $(seq 30); do
  if sudo docker compose exec -T app node -e \
    "fetch('http://127.0.0.1:3000/api/laundry/live').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))" 2>/dev/null; then
    echo "==> Deployed ${sha:0:7}"
    # Keep the five newest images for rollbacks; the one in use can't be removed.
    sudo docker images "$(sudo docker compose config --images app | cut -d: -f1)" --format '{{.Repository}}:{{.Tag}}' |
      tail -n +6 | xargs -r sudo docker rmi >/dev/null 2>&1 || true
    exit 0
  fi
  sleep 2
done

echo "==> The app did not answer within a minute. Recent logs:" >&2
sudo docker compose logs --tail 40 app >&2
exit 1
