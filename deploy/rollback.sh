#!/usr/bin/env bash
set -Eeuo pipefail
ROOT=/opt/collabmd
target=${1:?Pass a previously successful full commit SHA}
[[ $target =~ ^[a-f0-9]{40}$ && -f "$ROOT/releases/$target/version" ]]
exec 9>"$ROOT/deploy.lock"
flock -n 9 || exit 1
# App-only rollback: never replace/downgrade MySQL or delete persistent volumes.
source "$(dirname "${BASH_SOURCE[0]}")/runtime.sh"
activate_application "$target"
ln -sfn "$ROOT/releases/$target" "$ROOT/current-next"
mv -Tf "$ROOT/current-next" "$ROOT/current"
echo "Application rollback complete: $target (database unchanged)"
