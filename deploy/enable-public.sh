#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
ROOT=/opt/collabmd
address=${1:?Pass the public IPv4 address}
python3 -c 'import ipaddress,sys; assert ipaddress.IPv4Address(sys.argv[1]).is_global' "$address"
version=$(cat "$ROOT/current/version")
[[ $version =~ ^[a-f0-9]{40}$ && -f "$ROOT/current/compose.public.yml" ]]
source "$ROOT/current/deploy/runtime.sh"
exec 9>"$ROOT/deploy.lock"
flock -n 9 || { echo 'Another deployment is active'; exit 1; }
if [[ -f "$ROOT/shared/public.env" ]]; then
  [[ $(public_ip) == "$address" ]] || { echo 'Public IP differs; review configuration before changing it'; exit 1; }
  verify_release "$version"
  exit
fi
docker image inspect "collabmd-edge:$version" >/dev/null
printf 'PUBLIC_IP=%s\n' "$address" > "$ROOT/shared/public.env.next"
mv "$ROOT/shared/public.env.next" "$ROOT/shared/public.env"
if release_compose "$version" up -d --no-deps --force-recreate --pull never --wait --wait-timeout 180 edge && verify_release "$version"; then
  echo "Public HTTPS enabled: https://$address (certificate renewal managed by Caddy)"
else
  release_compose "$version" stop edge
  mv "$ROOT/shared/public.env" "$ROOT/shared/public.env.failed-$(date -u +%Y%m%dT%H%M%SZ)"
  echo 'Public activation failed; original private application and data retained' >&2
  exit 1
fi
