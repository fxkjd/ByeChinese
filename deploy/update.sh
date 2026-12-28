#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

# Pull before touching the running container. Keep a local rollback image.
docker compose pull --quiet
current=$(docker compose ps -q byechinese)
target=$(docker compose config --images)
candidate=$(docker image inspect --format '{{.Id}}' "$target")
if [[ -n "$current" ]]; then
    old=$(docker inspect --format '{{.Image}}' "$current")
    if [[ "$old" == "$candidate" ]]; then
        exit 0
    fi
    if [[ -f failed-image && "$candidate" == "$(<failed-image)" ]]; then
        echo 'Skipping previously failed image. See journalctl -u byechinese.' >&2
        exit 1
    fi
    docker image tag "$old" byechinese:previous
fi

start() {
    docker compose up -d --pull never --wait --wait-timeout 120 &&
        curl -fsS --max-time 5 -H 'Host: byechinese.app' http://127.0.0.1:8765/healthz
}

if ! start; then
    if [[ -n "$current" ]]; then
        echo 'Health check failed. Restoring previous image.' >&2
        BYECHINESE_IMAGE=byechinese:previous start
        echo "$candidate" > failed-image
    fi
    exit 1
fi
