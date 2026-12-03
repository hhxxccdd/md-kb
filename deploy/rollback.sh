#!/usr/bin/env bash
set -Eeuo pipefail
ROOT=/opt/collabmd
target=${1:?Pass a previously successful full commit SHA}
[[ $target =~ ^[a-f0-9]{40}$ && -f "$ROOT/releases/$target/version" ]]
exec 9>"$ROOT/deploy.lock"
flock -n 9 || exit 1
# App-only rollback: never replace/downgrade MySQL or delete persistent volumes.
APP_VERSION="$target" docker compose --env-file "$ROOT/shared/production.env" -f "$ROOT/releases/$target/compose.prod.yml" up -d --no-deps --force-recreate --pull never --wait --wait-timeout 180 backend web
curl --fail --silent --max-time 10 http://127.0.0.1:8080/api/health |
  python3 -c 'import json,sys; assert json.load(sys.stdin)["version"]==sys.argv[1]' "$target"
curl --fail --silent --max-time 10 http://127.0.0.1:8080/version.json |
  python3 -c 'import json,sys; assert json.load(sys.stdin)["version"]==sys.argv[1]' "$target"
ln -sfn "$ROOT/releases/$target" "$ROOT/current-next"
mv -Tf "$ROOT/current-next" "$ROOT/current"
echo "Application rollback complete: $target (database unchanged)"
