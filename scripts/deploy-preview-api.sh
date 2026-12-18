#!/usr/bin/env bash
# Publishes the API of the preview from a committed checkout: scripts/deploy-preview-api.sh [ssh host]
# The image is built here and copied, since the host has one core and other sites. Secrets are
# made on the host and stay there. Run it before scripts/deploy-production.ps1.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
host=${1:-evident-vps}
[ -z "$(git status --porcelain)" ] || { echo 'Commit the changes first: a release must be traceable.' >&2; exit 1; }
version=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' release/version.json)-$(git rev-parse --short HEAD)
docker build -q -f infra/local/api.Dockerfile -t "xds-api:$version" . >/dev/null
docker save "xds-api:$version" | gzip -1 | ssh -o BatchMode=yes "$host" 'gunzip | nice -n 15 docker load'
tar -cf - infra/preview | ssh -o BatchMode=yes "$host" 'umask 077; mkdir -p /opt/xds-api && tar -xf - -C /opt/xds-api --strip-components=2 --no-same-owner'
ssh -o BatchMode=yes "$host" 'bash -s' -- "$version" <<'REMOTE'
set -euo pipefail
cd /opt/xds-api
umask 077
previous=$(sed -n 's/^XDS_VERSION=//p' .env 2>/dev/null || true)
if [ ! -e .env ]; then
  { grep '^XDS_ADMIN_CLIENT_SECRET=' /opt/x-iam/.env
    # Losing this key makes every stored provider token unreadable: keep a copy off the host.
    echo "XDS_TOKEN_KEY=$(openssl rand -base64 32 | tr '+/' '-_')"
    echo "XDS_VERSION=$1"; } > .env
fi
sed -i "s/^XDS_VERSION=.*/XDS_VERSION=$1/" .env
if ! docker compose up -d --wait --wait-timeout 120 < /dev/null 2>&1 | tail -2; then
  if [ -n "$previous" ]; then
    sed -i "s/^XDS_VERSION=.*/XDS_VERSION=$previous/" .env
    docker compose up -d --wait --wait-timeout 120 < /dev/null
    echo "The new version did not start; $previous runs again" >&2
  fi
  exit 1
fi
curl -fsS -m 10 http://127.0.0.1:8100/api/identity | grep -q '"configured":true'
echo "API $1 runs on loopback"

site=/etc/nginx/sites-available/xds.ximplicity.es
if ! cmp -s xds.ximplicity.es.conf "$site"; then
  cp -p "$site" /root/xds.ximplicity.es.conf.previous
  cat xds.ximplicity.es.conf > "$site"
  if nginx -t 2>/dev/null; then systemctl reload nginx; echo 'nginx reloaded'
  else cp -p /root/xds.ximplicity.es.conf.previous "$site"; echo 'nginx refused the site; the previous one stays' >&2; exit 1; fi
fi
REMOTE
