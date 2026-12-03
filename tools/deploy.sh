#!/usr/bin/env bash
# Manual deploy, for when GitHub Actions can't: builds the image on the server
# instead of pulling it. Normally a push to main deploys by itself.
#
#   tools/deploy.sh [commit] [ssh-host]   (defaults: HEAD, oci)
#
# The commit must already be on GitHub, since the server fetches it from there.
# Rolling back without a rebuild: ssh oci /srv/laundry/tools/server-deploy.sh <old sha>
set -euo pipefail

sha="$(git rev-parse "${1:-HEAD}")"
host="${2:-oci}"

if ! git branch -r --contains "$sha" | grep -q .; then
  echo "${sha:0:7} is not on GitHub yet. Push it first." >&2
  exit 1
fi

ssh "$host" /srv/laundry/tools/server-deploy.sh "$sha" --build
