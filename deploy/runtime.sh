#!/usr/bin/env bash
# Shared public/private release operations. Caller sets ROOT and holds deploy.lock.
public_enabled() {
  [[ -f "$ROOT/shared/public.env" && -f "$ROOT/releases/$1/compose.public.yml" ]]
}
release_compose() {
  local release_sha=$1
  shift
  local directory="$ROOT/releases/$release_sha"
  local args=(--env-file "$ROOT/shared/production.env" -f "$directory/compose.prod.yml")
  if public_enabled "$release_sha"; then
    args+=(--env-file "$ROOT/shared/public.env" -f "$directory/compose.public.yml")
  fi
  APP_VERSION="$release_sha" docker compose "${args[@]}" "$@"
}
assert_version() {
  python3 -c 'import json,sys; d=json.load(sys.stdin); assert d.get("version")==sys.argv[1] and d.get("status","ok")=="ok"' "$1"
}
public_ip() {
  local address
  address=$(sed -n 's/^PUBLIC_IP=//p' "$ROOT/shared/public.env")
  python3 -c 'import ipaddress,sys; a=ipaddress.IPv4Address(sys.argv[1]); assert a.is_global; print(a)' "$address"
}
verify_release() {
  local release_sha=$1
  curl --fail --silent --show-error --max-time 10 http://127.0.0.1:8080/api/health | assert_version "$release_sha" || return 1
  curl --fail --silent --show-error --max-time 10 http://127.0.0.1:8080/version.json | assert_version "$release_sha" || return 1
  if public_enabled "$release_sha"; then
    local address body attempt
    address=$(public_ip) || return 1
    # Wait for the initial ACME issuance. Never disable CA or IP validation.
    for attempt in {1..36}; do
      if body=$(curl --noproxy '*' --fail --silent --connect-timeout 3 --max-time 8 --resolve "$address:443:127.0.0.1" "https://$address/api/health" 2>/dev/null) &&
        printf '%s' "$body" | assert_version "$release_sha" >/dev/null 2>&1; then
        curl --noproxy '*' --fail --silent --show-error --max-time 10 --resolve "$address:443:127.0.0.1" "https://$address/version.json" | assert_version "$release_sha"
        return $?
      fi
      echo "Waiting for trusted public HTTPS: $attempt/36" >&2
      sleep 5
    done
    echo 'Public HTTPS readiness failed; inspect ACME logs and cloud firewall ports 80/443' >&2
    return 1
  fi
}
activate_application() {
  local release_sha=$1
  local services=(backend web)
  if public_enabled "$release_sha"; then
    services+=(edge)
  elif docker container inspect collabmd-prod-edge-1 >/dev/null 2>&1; then
    # Older private releases cannot provide HTTPS. Close the public entry first.
    [[ $(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' collabmd-prod-edge-1) == collabmd-prod ]] || return 1
    docker stop collabmd-prod-edge-1 || return 1
  fi
  release_compose "$release_sha" up -d --no-deps --force-recreate --pull never --wait --wait-timeout 180 "${services[@]}" || return 1
  verify_release "$release_sha"
}
