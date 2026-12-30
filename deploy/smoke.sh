#!/bin/bash
# CI only: run the production proxy and compose file with disposable credentials.
set -euo pipefail
tmp=$(mktemp -d)
cp deploy/compose.yaml deploy/byechinese.conf "$tmp/"
cd "$tmp"
export BYECHINESE_IMAGE=byechinese:tested
export COMPOSE_PROJECT_NAME=byechinese-smoke
cleanup() {
    docker rm -f bye-smoke-proxy || true
    docker compose down
}
trap cleanup EXIT
touch app.env
sudo install -d -o 10001 -g 10001 -m 700 data
docker compose up -d --pull never --wait --wait-timeout 120
printf '%s\n' 'ci-only-password' | docker compose exec -T byechinese python access.py test --stdin
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=byechinese.app \
    -addext subjectAltName=DNS:byechinese.app -keyout origin.key -out origin.pem
# Keep CI independent of host services on 443 and optional host IPv6.
sed -i -e 's/listen 443 ssl;/listen 127.0.0.1:18443 ssl;/' -e '/listen \[::\]:443 ssl;/d' byechinese.conf
docker run -d --name bye-smoke-proxy --network host \
    -v "$tmp/byechinese.conf:/etc/nginx/conf.d/default.conf:ro" \
    -v "$tmp:/etc/ssl/byechinese:ro" nginx:stable-alpine
request() {
    curl -sS --noproxy '*' --cacert origin.pem --connect-to byechinese.app:443:127.0.0.1:18443 "$@"
}
url=https://byechinese.app
for attempt in {1..30}; do
    if request --max-time 3 -f "$url/healthz"; then break; fi
    if [[ "$attempt" == 30 || "$(docker inspect -f '{{.State.Running}}' bye-smoke-proxy)" != true ]]; then
        docker logs bye-smoke-proxy
        echo "::error::Proxy startup failed: $(docker logs bye-smoke-proxy 2>&1 | tail -1)"
        exit 1
    fi
    sleep 1
done
request -f "$url/logo.svg" | grep '<svg' >/dev/null
test "$(request -o /dev/null -w '%{http_code}' "$url/deck")" = 401
test "$(request -D headers -c cookies -o /dev/null -w '%{http_code}' \
    -H "Origin: $url" -d 'username=test&password=ci-only-password' "$url/session")" = 303
grep -qi '^set-cookie:.*; Secure' headers
request -f -b cookies "$url/deck" >/dev/null
