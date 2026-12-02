#!/bin/sh
# Turn on HTTPS for MLTrail behind a shared nginx + certbot proxy (deploy/compose.proxy.yaml).
#
#   DOMAIN=mltrail.example PROXY_DIR=/path/to/proxy deploy/proxy-enable-https.sh
#
# Needs: DOMAIN resolving to this host's public IP, ports 80/443 forwarded here, and a proxy
# whose nginx container (NGINX_CONTAINER) serves /.well-known/acme-challenge from the certbot
# webroot, with certbot running in CERTBOT_CONTAINER. Safe to rerun.
set -eu

: "${DOMAIN:?set DOMAIN}"
: "${PROXY_DIR:?set PROXY_DIR}"
NGINX_CONTAINER="${NGINX_CONTAINER:-proxy-nginx}"
CERTBOT_CONTAINER="${CERTBOT_CONTAINER:-proxy-certbot}"
HERE="$(cd "$(dirname "$0")" && pwd)"
TARGET="$PROXY_DIR/nginx/conf.d/mltrail.conf"

resolved="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')"
public="$(curl -fsS --max-time 10 https://ifconfig.me || true)"
if [ -z "$resolved" ]; then
    echo "$DOMAIN does not resolve yet: create an A record pointing at $public." >&2
    exit 1
fi
if [ -n "$public" ] && [ "$resolved" != "$public" ]; then
    echo "$DOMAIN resolves to $resolved but this host's public IP is $public." >&2
    exit 1
fi

if [ ! -e "$PROXY_DIR/certbot/conf/live/$DOMAIN/fullchain.pem" ]; then
    docker exec "$CERTBOT_CONTAINER" certbot certonly --webroot -w /var/www/certbot \
        -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email \
        --keep-until-expiring
fi

backup="$(mktemp)"
cp "$TARGET" "$backup" 2>/dev/null || : > "$backup"
sed "s/mltrail\.example/$DOMAIN/g" "$HERE/nginx/mltrail.conf" > "$TARGET"
if docker exec "$NGINX_CONTAINER" nginx -t; then
    docker exec "$NGINX_CONTAINER" nginx -s reload
    echo "HTTPS is on: https://$DOMAIN/"
else
    cp "$backup" "$TARGET"
    echo "nginx rejected the new config; the previous one was restored." >&2
    exit 1
fi
