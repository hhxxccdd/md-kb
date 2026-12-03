#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
ROOT=/opt/collabmd
version=${1:?Pass the full commit SHA}
[[ $version =~ ^[a-f0-9]{40}$ ]] || exit 2
release="$ROOT/releases/$version"
[[ -f "$release/images.tar.gz" && -f "$ROOT/shared/production.env" && -f "$ROOT/shared/app.env" ]]
mkdir -p "$ROOT/shared/backups"
exec 9>"$ROOT/deploy.lock"
flock -n 9 || { echo 'Another deployment is active'; exit 1; }
ln -sfn "$ROOT/shared/app.env" "$release/app.env"
dc() { APP_VERSION="$version" docker compose --env-file "$ROOT/shared/production.env" -f "$release/compose.prod.yml" "$@"; }
previous=''
if [[ -f "$ROOT/current/version" ]]; then previous=$(cat "$ROOT/current/version"); fi
gzip -dc "$release/images.tar.gz" | docker load
# Existing database/cache containers keep their image versions. Infrastructure upgrades are manual.
if [[ -n $previous ]]; then
  APP_VERSION="$previous" docker compose --env-file "$ROOT/shared/production.env" -f "$ROOT/current/compose.prod.yml" up -d --pull never --wait --wait-timeout 180 mysql redis
else
  dc up -d --pull never --wait --wait-timeout 180 mysql redis
fi
sql() { dc exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -Nse "$1" collabmd' sh "$1"; }
[[ $(sql 'SELECT @@lower_case_table_names') == 1 ]] || { echo 'Database case mode must be 1; stop and follow migration guide'; exit 1; }
tables=$(sql 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name <> "_prisma_migrations"')
history=$(sql 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name="_prisma_migrations"')
[[ $tables == 0 || $history == 1 ]] || { echo 'Nonempty database without Prisma history; manual baseline required'; exit 1; }
# Flush the current process's in-memory Yjs documents before taking the backup/migrating.
if [[ -n $previous ]]; then dc stop backend; fi
dc exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --no-tablespaces collabmd' | gzip >"$ROOT/shared/backups/before-$version-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
if ! dc run --rm --no-deps backend node node_modules/prisma/build/index.js migrate deploy; then
  echo 'Migration failed. Backup retained. Inspect DB before restarting; no automatic DB downgrade.'
  exit 1
fi
healthy() {
  dc up -d --no-deps --force-recreate --pull never --wait --wait-timeout 180 backend web || return 1
  curl --fail --silent --max-time 10 http://127.0.0.1:8080/api/health |
    python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["status"]=="ok" and d["version"]==sys.argv[1]' "$version" || return 1
  curl --fail --silent --max-time 10 http://127.0.0.1:8080/version.json |
    python3 -c 'import json,sys; assert json.load(sys.stdin)["version"]==sys.argv[1]' "$version"
}
if ! healthy; then
  if [[ -n $previous ]]; then
    APP_VERSION="$previous" docker compose --env-file "$ROOT/shared/production.env" -f "$ROOT/current/compose.prod.yml" up -d --no-deps --force-recreate --pull never --wait --wait-timeout 180 backend web
    echo "Application restored to $previous; database migration remains applied"
  fi
  exit 1
fi
printf '%s\n' "$version" >"$release/version"
if [[ -n $previous && $previous != "$version" ]]; then printf '%s\n' "$previous" >"$ROOT/previous-version"; fi
ln -sfn "$release" "$ROOT/current-next"
mv -Tf "$ROOT/current-next" "$ROOT/current"
echo "Healthy release: $version"
