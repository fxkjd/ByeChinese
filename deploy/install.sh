#!/bin/bash
# Run as root on the existing Docker/nginx host. Does not enable the timer.
set -euo pipefail
cd "$(dirname "$0")"
base=/srv/byechinese
cert=/etc/ssl/byechinese
test -s "$cert/origin.pem"
test -s "$cert/origin.key"
chmod 600 "$cert/origin.key"
openssl x509 -in "$cert/origin.pem" -noout -checkend 0
openssl x509 -in "$cert/origin.pem" -noout -checkhost byechinese.app | grep -F 'does match certificate'
install -d -m 700 "$base"
install -d -o 10001 -g 10001 -m 700 "$base/data" "$base/data/.private"
if [[ ! -e "$base/app.env" ]]; then
    install -m 600 app.env.example "$base/app.env"
fi
install -m 644 compose.yaml update.sh "$base/"
install -m 644 byechinese.service byechinese.timer /etc/systemd/system/
systemctl daemon-reload

# Restore the previous vhost on validation failure before any reload.
vhost=/etc/nginx/conf.d/byechinese.conf
backup=$(mktemp)
trap 'rm -f "$backup"' EXIT
if [[ -f "$vhost" ]]; then cp "$vhost" "$backup"; fi
install -m 644 byechinese.conf "$vhost"
if ! nginx -t; then
    if [[ -s "$backup" ]]; then cp "$backup" "$vhost"; else rm -f "$vhost"; fi
    exit 1
fi
systemctl reload nginx
