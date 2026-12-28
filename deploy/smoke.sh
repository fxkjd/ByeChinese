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
docker run -d --name bye-smoke-proxy --network host \
    -v "$tmp/byechinese.conf:/etc/nginx/conf.d/default.conf:ro" \
    -v "$tmp:/etc/ssl/byechinese:ro" nginx:stable-alpine
request() {
    curl -sS --noproxy '*' --cacert origin.pem --resolve byechinese.app:443:127.0.0.1 "$@"
}
url=https://byechinese.app
request --retry 5 --retry-connrefused -f "$url/healthz"
test "$(request -o /dev/null -w '%{http_code}' "$url/deck")" = 401
test "$(request -D headers -c cookies -o /dev/null -w '%{http_code}' \
    -H "Origin: $url" -d 'username=test&password=ci-only-password' "$url/session")" = 303
grep -qi '^set-cookie:.*; Secure' headers
request -f -b cookies "$url/deck" >/dev/null
