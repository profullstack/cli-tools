#!/usr/bin/env bash
#
# Deploy one site under /home/anthony/www/<site> on dev2. GitHub Actions calls
# this over ssh on every merge; you run it by hand to roll forward or back.
#
#   deploy-app.sh <git-sha|ref>       build that revision and switch to it
#   deploy-app.sh --rollback          go back to the previously deployed sha
#   deploy-app.sh --status            what is deployed and healthy right now
#
# Everything site-specific comes from deploy.env beside this script (written by
# cli-tools/dev2/dev2-site provision): REPO, APP_PORT, BUILD_SERVICES,
# HEALTH_PATH, and VAULT. Builds happen on the box because NEXT_PUBLIC_*-style
# values are baked in at build time.
#
# Secrets: when deploy.env names a logicsrc team vault (VAULT=<project>--<env>,
# VAULT_TEAM defaults to profullstack), every deploy pulls it and writes it into
# app.env before building, so a secret is set by `logicsrc teams push` and the
# next deploy, never by editing this box. See sync_env_from_vault below.
#
# Prebuilt images (IMAGE_REPO in deploy.env, from sites.d "image_repo"): nothing is
# built here. CI builds and pushes <IMAGE_REPO>:<full commit sha>; this script pulls
# that tag, points the app service at it (compose `image: ${APP_IMAGE:-...}`) and runs
# `compose up --no-build`. A tag that is not in the registry stops the deploy with an
# error before anything running is touched; it never falls back to a local build.
# Registry auth: one line on stdin (the workflow's short-lived GITHUB_TOKEN, read
# before the deploy gate), used once with a throwaway DOCKER_CONFIG and never stored;
# without it the pull is anonymous (fine for a public package, and a sha pulled before
# is reused from the local image store).
#
set -euo pipefail
if [ -z "${DEPLOY_GATED:-}" ] && [ ! -t 0 ] && [ -z "${DEPLOY_REGISTRY_TOKEN:-}" ] \
   && grep -q '^IMAGE_REPO=.' "$(dirname "$(readlink -f "$0")")/deploy.env" 2>/dev/null; then
  DEPLOY_REGISTRY_TOKEN=""
  IFS= read -r -t 5 DEPLOY_REGISTRY_TOKEN || true
  [[ $DEPLOY_REGISTRY_TOKEN =~ ^[A-Za-z0-9_.-]{20,400}$ ]] || DEPLOY_REGISTRY_TOKEN=""
  export DEPLOY_REGISTRY_TOKEN
fi
# Three deploys at a time on this box (@profullstack/deploy deploy-gate): a merge
# that lands with many others queues for a slot instead of building with all of them.
# No gate installed, a --status call, or already inside the gate: carry on as before.
if [ -z "${DEPLOY_GATED:-}" ] && [ "${1:-}" != --status ]; then
  gate_args=()
  deploy_config="$(dirname "$(readlink -f "$0")")/deploy.env"
  # Prebuilt-only deploys never compile on this box. Keep the regular 8 GB
  # requirement for local builds and the default for all existing sites.
  if grep -q '^IMAGE_REPO=.' "$deploy_config" 2>/dev/null; then
    floor=$(sed -n 's/^PREBUILT_MIN_FREE_GB=//p' "$deploy_config")
    if [[ "$floor" =~ ^[4-8]$ ]]; then
      gate_args+=(--min-free-gb "$floor")
    fi
  fi
  for gate in /usr/local/bin/deploy-gate "$HOME/.local/bin/deploy-gate"; do
    [ -x "$gate" ] && exec "$gate" --name "$(basename "$(dirname "$(readlink -f "$0")")")" "${gate_args[@]}" -- "$0" "$@"
  done
fi

REGISTRY_TOKEN=${DEPLOY_REGISTRY_TOKEN:-}
unset DEPLOY_REGISTRY_TOKEN

ROOT=${ROOT:-$(cd "$(dirname "$(readlink -f "$0")")" && pwd)}
APP_DIR="$ROOT/app"
STATE="$ROOT/.deploy-state"
# shellcheck disable=SC1091
. "$ROOT/deploy.env"
: "${APP_PORT:?deploy.env needs APP_PORT}"
[ "${IMAGE_ONLY:-0}" = 1 ] || : "${REPO:?deploy.env needs REPO}"
BUILD_SERVICES=${BUILD_SERVICES:-app}
HEALTH_PATH=${HEALTH_PATH:-/}
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-300}

log() { printf '\n===> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

compose() { (cd "$ROOT" && docker compose -f docker-compose.app.yml --env-file "$ROOT/deploy.env" "$@"); }

# app.env from the logicsrc vault named by VAULT. The vault wins for every key it
# holds with a non-empty value; keys only app.env has (a DATABASE_URL minted on
# this box) stay; an empty vault value never blanks a live one (a vault cannot
# delete a key, so old keys get blanked there instead), and a key named in
# VAULT_SKIP (space-separated; dev2-site writes the site's env_remove) is never
# taken from the vault. The file before the
# merge is kept as app.env.prev, and only key NAMES are printed.
#
# Auth is whatever logicsrc on this box has: LOGICSRC_API_KEY when set (or the
# file ~/.config/logicsrc/deploy-api-key), else the account logged in here. A
# machine key is scoped to the vaults it was granted, so a pull it cannot make
# is retried once as the logged-in account before giving up.
# A vault that cannot be read leaves app.env as it is and says so: the deploy
# goes on with the last good secrets rather than failing.
sync_env_from_vault() {
  [ -n "${VAULT:-}" ] || return 0
  local bin team project env tmp
  bin=$(command -v logicsrc || echo "$HOME/.local/bin/logicsrc")
  [ -x "$bin" ] || { log "VAULT=$VAULT but no logicsrc CLI on this box: app.env unchanged"; return 0; }
  team=${VAULT_TEAM:-profullstack}
  project=${VAULT%--*}; env=${VAULT##*--}
  [ -n "$project" ] && [ "$project" != "$VAULT" ] || { log "VAULT must be <project>--<env>, got '$VAULT': app.env unchanged"; return 0; }
  local key="${LOGICSRC_API_KEY:-}"
  if [ -z "$key" ] && [ -r "$HOME/.config/logicsrc/deploy-api-key" ]; then key=$(cat "$HOME/.config/logicsrc/deploy-api-key"); fi
  tmp=$(umask 077; mktemp "$ROOT/.vault-env.XXXXXX")
  pull() { (cd "$ROOT" && "$@" "$bin" teams pull "$team" "$project" "$env" --env "$tmp" --format json >/dev/null 2>&1) && [ -s "$tmp" ]; }
  if { [ -n "$key" ] && pull env LOGICSRC_API_KEY="$key"; } || pull env -u LOGICSRC_API_KEY; then
    :
  else
    rm -f "$tmp"
    log "Could not pull vault $team/$VAULT: app.env unchanged"
    return 0
  fi
  [ -f "$ROOT/app.env" ] || : > "$ROOT/app.env"
  local merged
  merged=$(umask 077; mktemp "$ROOT/.app-env.XXXXXX")
  # awk: first file is the vault, second app.env. Rewrite app.env in place order,
  # then append the vault keys it did not have.
  awk -v changes="$merged.changes" -v skip=" ${VAULT_SKIP:-} " '
    function key(l) { sub(/^[ \t]*export[ \t]+/, "", l); return substr(l, 1, index(l, "=") - 1) }
    function val(l) { v = substr(l, index(l, "=") + 1); gsub(/^[ \t]+|[ \t]+$/, "", v); return v }
    NR == FNR {
      if ($0 ~ /^[ \t]*#/ || index($0, "=") == 0) next
      k = key($0); v = val($0)
      if (index(skip, " " k " ")) next
      if (v == "" || v == "\"\"" || v == "\x27\x27") next
      vault[k] = $0; order[++n] = k; next
    }
    {
      if ($0 !~ /^[ \t]*#/ && index($0, "=") > 0) {
        k = key($0); seen[k] = 1
        if (k in vault) {
          if (vault[k] != $0) print "changed " k > changes
          print vault[k]; next
        }
      }
      print
    }
    END {
      for (i = 1; i <= n; i++) if (!(order[i] in seen)) { print vault[order[i]]; print "added " order[i] > changes }
    }
  ' "$tmp" "$ROOT/app.env" > "$merged"
  rm -f "$tmp"
  if [ -s "$merged.changes" ]; then
    (umask 077; cp "$ROOT/app.env" "$ROOT/app.env.prev"); chmod 600 "$ROOT/app.env.prev"
    chmod 600 "$merged"
    mv "$merged" "$ROOT/app.env"
    log "app.env from vault $VAULT: $(tr '\n' ' ' < "$merged.changes")"
  else
    rm -f "$merged"
    log "app.env already matches vault $VAULT"
  fi
  rm -f "$merged.changes"
}

# Rollback state. snapshot() records the image each running service container was
# started from (and pins it as <name>:rollback so a prune cannot take it); once the
# running stack is touched, any failure (the ERR trap, or a failed health check)
# re-tags those images and brings the old stack back up without building.
SNAP=()
SNAP_APP_REF=""
CURRENT=""
snapshot() {
  local svc cid id ref
  for svc in $BUILD_SERVICES; do
    cid=$(compose ps -q "$svc" 2>/dev/null | head -n1) || true
    [ -n "$cid" ] || continue
    id=$(docker inspect --format '{{.Image}}' "$cid" 2>/dev/null) || continue
    ref=$(docker inspect --format '{{.Config.Image}}' "$cid" 2>/dev/null) || continue
    case $ref in *@*) continue ;; *:*) ;; *) ref="$ref:latest" ;; esac
    docker tag "$id" "${ref%:*}:rollback" >/dev/null 2>&1 || true
    SNAP+=("$id $ref")
    [ "$svc" != app ] || SNAP_APP_REF=$ref
  done
}

restore() {
  trap - ERR
  set +e
  if [ "${#SNAP[@]}" -eq 0 ]; then log "Nothing to roll back to (no running containers before this deploy)"; return 1; fi
  log "Rolling back to the previous image(s)"
  local p
  for p in "${SNAP[@]}"; do docker tag "${p%% *}" "${p#* }"; done
  # Prebuilt mode: compose names the image through APP_IMAGE, so point it back.
  [ -z "${IMAGE_REPO:-}" ] || [ -z "$SNAP_APP_REF" ] || export APP_IMAGE="$SNAP_APP_REF"
  [ -z "$CURRENT" ] || git -C "$APP_DIR" checkout -q --detach "$CURRENT"
  compose up -d --no-build --remove-orphans
  if health; then log "Restored the previous deploy"; ! declare -F handoff_import >/dev/null || handoff_import || true; return 0; fi
  log "ROLLBACK ALSO UNHEALTHY - site is down"
  return 1
}

on_err() {
  local rc=$? line=$1
  # errtrace runs this inside compose()'s subshell and $(...) too; leave the
  # rollback to the top-level shell, which sees the same failure next.
  [ "$BASH_SUBSHELL" = 0 ] || exit "$rc"
  trap - ERR
  log "Failed (exit $rc, line $line) after the running stack was touched"
  compose logs --tail 60 || true
  restore || true
  exit 1
}

health() {
  local i port=${1:-$APP_PORT}
  for i in $(seq 1 "$((HEALTH_TIMEOUT / 5))"); do
    # Any HTTP answer counts: a 3xx redirect or a 401 from the app is alive.
    if curl -sS -m 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port}${HEALTH_PATH}" | grep -Eq '^[1-4]'; then return 0; fi
    sleep 5
  done
  return 1
}

# REMOTE_BUILD=c0mpute (deploy.env, from sites.d "remote_build"): build each service's
# image on a c0mpute builder instead of on this box, whose disk the build scratch (Rust
# target/, Next caches, BuildKit cache) keeps filling. The builder gets a plain tarball of
# the revision (git archive of the service's build context), the Dockerfile and target
# compose names, and the build args compose resolved (the public NEXT_PUBLIC_*-style values
# exported below, never app.env secrets). `c0mpute build --load -t <image>` loads the
# result and tags it as the compose image; the rest of the deploy (standby, `up`, health,
# rollback) is unchanged. Builders: C0MPUTE_BUILDERS (deploy.env, sites.d
# "remote_builders": peer ids of our own nodes), else [containers] builders in the
# deploy user's c0mpute config. A failed remote build stops the deploy before anything
# running is touched, unless REMOTE_BUILD_FALLBACK=local builds here instead.
remote_build() {
  local c0 cfg svc ctx sub df target image tgz rc kv
  local -a bargs
  c0=$(command -v c0mpute || true)
  [ -n "$c0" ] || c0=/usr/local/bin/c0mpute
  [ -x "$c0" ] || { log "REMOTE_BUILD=c0mpute but no c0mpute CLI on this box"; return 1; }
  command -v jq >/dev/null || { log "REMOTE_BUILD=c0mpute needs jq"; return 1; }
  [ -z "${C0MPUTE_BUILDERS:-}" ] || export C0MPUTE_BUILDERS
  cfg=$(compose config --format json) || return 1
  for svc in $BUILD_SERVICES; do
    ctx=$(jq -r --arg s "$svc" '.services[$s].build.context // empty' <<<"$cfg")
    df=$(jq -r --arg s "$svc" '.services[$s].build.dockerfile // "Dockerfile"' <<<"$cfg")
    target=$(jq -r --arg s "$svc" '.services[$s].build.target // empty' <<<"$cfg")
    image=$(jq -r --arg s "$svc" '.services[$s].image // empty' <<<"$cfg")
    if [ -z "$ctx" ] || [ -z "$image" ]; then
      log "Service $svc has no build context or image name; cannot build it remotely"; return 1
    fi
    case $ctx in
      "$APP_DIR") sub="" ;;
      "$APP_DIR"/*) sub=${ctx#"$APP_DIR"/} ;;
      *) log "Service $svc builds from $ctx, outside the checkout; cannot build it remotely"; return 1 ;;
    esac
    case $df in "$ctx"/*) df=${df#"$ctx"/} ;; esac
    bargs=()
    while IFS= read -r kv; do
      [ -n "$kv" ] && bargs+=(--build-arg "$kv")
    done < <(jq -r --arg s "$svc" '.services[$s].build.args // {} | to_entries[] | select(.value != null) | "\(.key)=\(.value)"' <<<"$cfg")
    tgz=$(mktemp "$ROOT/.remote-ctx.XXXXXX")
    git -C "$APP_DIR" archive --format=tar.gz -o "$tgz" "$SHA${sub:+:$sub}" || { rm -f "$tgz"; return 1; }
    log "Remote build of $svc on c0mpute ($(du -h "$tgz" | cut -f1) context, $df${target:+, target $target}, ${#bargs[@]} build-arg flags)"
    rc=0
    "$c0" build "$tgz" -f "$df" ${target:+--target "$target"} "${bargs[@]}" \
      --timeout-secs "${REMOTE_BUILD_TIMEOUT:-3600}" --load -t "$image" || rc=$?
    rm -f "$tgz"
    [ "$rc" = 0 ] || { log "Remote build of $svc failed (exit $rc)"; return 1; }
  done
}

# Prebuilt mode: make <IMAGE_REPO>:<sha> present locally. Reuses a local copy, else
# pulls it (with the stdin token when one came, in a throwaway DOCKER_CONFIG so no
# credential is written to this box).
pull_image() {
  local ref=$1 cfg rc=1 i
  if docker image inspect "$ref" >/dev/null 2>&1; then log "Image $ref already on this box"; return 0; fi
  cfg=$(umask 077; mktemp -d "$ROOT/.docker-pull.XXXXXX")
  if [ -n "$REGISTRY_TOKEN" ]; then
    printf '%s' "$REGISTRY_TOKEN" | DOCKER_CONFIG=$cfg docker login "${IMAGE_REPO%%/*}" \
      -u "${REGISTRY_USER:-github-actions}" --password-stdin >/dev/null 2>&1 \
      || log "Registry login with the stdin token failed; trying an anonymous pull"
  fi
  for i in 1 2 3; do
    log "Pulling $ref${REGISTRY_TOKEN:+ (authenticated)} (try $i)"
    if DOCKER_CONFIG=$cfg docker pull -q "$ref"; then rc=0; break; fi
    sleep $((i * 10))
  done
  rm -rf "$cfg"
  return $rc
}

# Prebuilt mode: drop this repo's images other than the ones running now, the
# previous deploy (rollback) and the :rollback pin, so pulls do not pile up on disk.
prune_images() {
  local keep=" $SHA ${CURRENT:-} rollback " tag
  for tag in $(docker images "$IMAGE_REPO" --format '{{.Tag}}' 2>/dev/null); do
    case $keep in *" $tag "*) continue ;; esac
    docker image rm "$IMAGE_REPO:$tag" >/dev/null 2>&1 || true
  done
}

case "${1:-}" in
  --status)
    compose ps
    curl -sS -m 5 -o /dev/null -w 'app http %{http_code} in %{time_total}s\n' "http://127.0.0.1:${APP_PORT}${HEALTH_PATH}" || echo "app not answering"
    [ -f "$STATE" ] && cat "$STATE"
    exit 0
    ;;
  --rollback)
    [ -f "$STATE" ] || die "no deploy state to roll back to"
    # shellcheck disable=SC1090
    . "$STATE"
    [ -n "${PREVIOUS_SHA:-}" ] || die "no PREVIOUS_SHA recorded"
    log "Rolling back to $PREVIOUS_SHA"
    exec "$0" "$PREVIOUS_SHA"
    ;;
esac

TARGET=${1:?usage: deploy-app.sh <git-sha|ref> | --rollback | --status}

sync_env_from_vault
[ -f "$ROOT/app.env" ] || die "missing $ROOT/app.env (the app's secrets)"

if [ "${IMAGE_ONLY:-0}" = 1 ]; then
  # A stock image with Railway's start command: nothing to clone or build.
  log "Pulling image and starting"
  snapshot
  compose pull -q || true
  set -E; trap 'on_err $LINENO' ERR
  compose up -d --remove-orphans
  if health; then
    log "Healthy on 127.0.0.1:$APP_PORT$HEALTH_PATH"
    { echo "DEPLOYED_SHA=image"; echo "PREVIOUS_SHA="; echo "DEPLOYED_AT=$(date -u +%FT%TZ)"; } > "$STATE"
    compose ps; exit 0
  fi
  trap - ERR
  compose logs --tail 60 || true
  restore || true
  die "image-only deploy failed health check"
fi

[ -d "$APP_DIR/.git" ] && CURRENT=$(git -C "$APP_DIR" rev-parse HEAD 2>/dev/null || echo "")

if [ ! -d "$APP_DIR/.git" ]; then
  log "First deploy: cloning $REPO"
  git clone --filter=blob:none "$REPO" "$APP_DIR"
fi

log "Fetching $TARGET"
git -C "$APP_DIR" fetch --all --tags --prune -q

# Resolve to a sha first: `checkout --detach <missing ref>` gives a useless
# error, and a bare branch name only resolves as origin/<name>.
SHA=$(git -C "$APP_DIR" rev-parse --verify --quiet "origin/$TARGET^{commit}" \
   || git -C "$APP_DIR" rev-parse --verify --quiet "$TARGET^{commit}" \
   || true)
[ -n "$SHA" ] || die "cannot resolve '$TARGET' to a commit"
git -C "$APP_DIR" checkout -q --detach "$SHA"
# The deploy account's umask leaves files 0640; an image that runs as a non-root
# user (node, bun) then dies with EACCES reading its own source. Railway's git
# uploads were world-readable, so match that.
chmod -R u+rwX,go+rX "$APP_DIR" 2>/dev/null || true
log "At $SHA"

UP_FLAGS=(--remove-orphans)
if [ -n "${IMAGE_REPO:-}" ]; then
  # Prebuilt: pull CI's image for this exact commit. No build on this box, ever.
  [[ $SHA =~ ^[0-9a-f]{40}$ ]] || die "prebuilt mode needs a full commit id, got '$SHA'"
  export APP_IMAGE="$IMAGE_REPO:$SHA"
  UP_FLAGS+=(--no-build)
  pull_image "$APP_IMAGE" || die "image $APP_IMAGE is not in the registry (CI has not pushed it, or the pull was refused); this box does not build. The running stack was not touched."
  log "Using prebuilt $APP_IMAGE"
else
log "Building $BUILD_SERVICES"
# Public build-time variables (NEXT_PUBLIC_*, VITE_*, ...) come from app.env through the
# compose build args; export just those so ${K} interpolates. app.env is a compose env
# file, not shell (unquoted values may contain spaces), so parse it line by line.
while IFS= read -r line || [ -n "$line" ]; do
  case $line in ''|'#'*) continue ;; esac
  key=${line%%=*}; val=${line#*=}
  case $key in
    NEXT_PUBLIC_*|VITE_*|PUBLIC_*|NUXT_PUBLIC_*|EXPO_PUBLIC_*|REACT_APP_*|SVELTEKIT_PUBLIC_*)
      case $val in \"*\") val=${val#\"}; val=${val%\"} ;; esac
      export "$key=$val" ;;
  esac
done < "$ROOT/app.env"
# A failed build exits here (set -e) before anything running is touched: `compose
# build` only moves the :latest tags when it succeeds.
if [ "${REMOTE_BUILD:-}" = c0mpute ]; then
  if ! remote_build; then
    [ "${REMOTE_BUILD_FALLBACK:-}" = local ] || die "remote build of $SHA failed; the running stack was not touched"
    log "Remote build failed; REMOTE_BUILD_FALLBACK=local, building here"
    # shellcheck disable=SC2086
    compose build $BUILD_SERVICES || die "build of $SHA failed; the running stack was not touched"
  fi
else
  # shellcheck disable=SC2086
  compose build $BUILD_SERVICES || die "build of $SHA failed; the running stack was not touched"
fi
fi  # IMAGE_REPO

# If the compose network's subnet changed (the kit moved sites to explicit
# 10.200.x.0/24 subnets), `up -d` recreates the network in place and Docker's
# embedded DNS then answers SERVFAIL for service aliases like `redis` while
# container names still resolve. A clean down/up avoids that.
WANT_SUBNET=$(grep -oE 'subnet: [0-9./]+' "$ROOT/docker-compose.app.yml" | awk '{print $2}' | head -n1 || true)
APP_CID=$(compose ps -q app 2>/dev/null | head -n1 || true)
RECREATE=0
if [ -n "$WANT_SUBNET" ] && [ -n "$APP_CID" ]; then
  NET=$(docker inspect --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}' "$APP_CID" 2>/dev/null | head -n1 || true)
  HAVE_SUBNET=$(docker network inspect "$NET" --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}' 2>/dev/null || true)
  if [ -n "$HAVE_SUBNET" ] && [ "$HAVE_SUBNET" != "$WANT_SUBNET" ]; then
    log "Network subnet changes ($HAVE_SUBNET -> $WANT_SUBNET): recreating the stack"
    RECREATE=1
  fi
fi

# No maintenance page during a deploy (STANDBY_PORT in deploy.env, from sites.d
# "standby_port"): the new build answers on the standby port first, which nginx has as
# the `backup` server of the app's upstream, so while the main container is recreated
# requests go there. Only the app service runs there, in a project of its own; one that
# needs its stack's siblings (redis, db) will not come up healthy, and the deploy goes
# on without it, maintenance page and all, as before.
STANDBY_ON=0
STANDBY_PROJECT="$(basename "$ROOT" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9\n' '-')-standby"
standby() { (cd "$ROOT" && APP_PORT="$STANDBY_PORT" docker compose -p "$STANDBY_PROJECT" -f docker-compose.app.yml --env-file "$ROOT/deploy.env" "$@"); }
standby_down() { [ "$STANDBY_ON" = 1 ] || return 0; STANDBY_ON=0; standby down --remove-orphans >/dev/null 2>&1 || true; log "Standby removed"; }
if [ -n "${STANDBY_PORT:-}" ] && [ "$RECREATE" = 0 ]; then
  log "Standby: the new build on 127.0.0.1:$STANDBY_PORT while the main container restarts"
  standby down --remove-orphans >/dev/null 2>&1 || true
  if standby up -d --no-build --no-deps app && HEALTH_TIMEOUT=120 health "$STANDBY_PORT"; then
    STANDBY_ON=1
    trap standby_down EXIT
  else
    log "Standby did not answer; deploying without it"
    standby down --remove-orphans >/dev/null 2>&1 || true
  fi
fi

# Operator vault handoff (coinpayportal.com): take the old process's in-memory unlock
# before it stops and give it to the new one once healthy
# (scripts/operator-vault-handoff.sh in the app repo; the key stays in this shell
# variable, never a file or argv). No such script, or a locked vault: no-op.
HANDOFF_SH="$APP_DIR/scripts/operator-vault-handoff.sh"
OPERATOR_HANDOFF=""
OLD_CID=$(compose ps -q app 2>/dev/null | head -n1 || true)
if [ -x "$HANDOFF_SH" ] && [ -n "$OLD_CID" ]; then
  OPERATOR_HANDOFF=$("$HANDOFF_SH" export "$OLD_CID" 2>/dev/null || true)
  if [ -n "$OPERATOR_HANDOFF" ]; then log "Operator unlock taken from the old container for handoff"
  else log "No operator unlock to hand off (locked, or old image)"; fi
fi
handoff_import() {
  [ -n "$OPERATOR_HANDOFF" ] || return 0
  local cid; cid=$(compose ps -q app 2>/dev/null | head -n1 || true)
  if printf '%s' "$OPERATOR_HANDOFF" | "$HANDOFF_SH" import "$cid"; then log "Operator unlock handed to the new container"
  else log "WARNING: operator unlock handoff failed: unlock at /admin/operator-vault"; fi
  OPERATOR_HANDOFF=""
}

# From here on the running stack is touched: any failure rolls back to the images
# it was running.
snapshot
set -E; trap 'on_err $LINENO' ERR
[ "$RECREATE" = 0 ] || compose down --remove-orphans

log "Starting"
compose up -d "${UP_FLAGS[@]}"

# Docker's embedded DNS can keep stale alias state after a network was recreated in
# place: container names resolve, service names (`redis`) answer SERVFAIL, and the app
# hangs at boot with a green health check. Prove every sibling service resolves from
# inside the app; if not, recreate the stack once.
APP_CID=$(compose ps -q app 2>/dev/null | head -n1)
if [ -n "$APP_CID" ]; then
  for svc in $(awk '/^services:/{f=1;next} /^[a-z]/{f=0} f && /^  [a-z][a-z0-9_-]*:$/{gsub(/[ :]/,""); print}' "$ROOT/docker-compose.app.yml" | grep -vx app); do
    if docker exec "$APP_CID" sh -c 'command -v getent >/dev/null' 2>/dev/null; then
      if ! docker exec "$APP_CID" sh -c "getent hosts $svc" >/dev/null 2>&1; then
        log "Service '$svc' does not resolve inside the app container (stale embedded DNS): recreating the stack"
        compose down --remove-orphans
        compose up -d "${UP_FLAGS[@]}"
        break
      fi
    fi
  done
fi

if health; then
  trap - ERR
  log "Healthy on 127.0.0.1:$APP_PORT$HEALTH_PATH"
  handoff_import || true
  {
    echo "DEPLOYED_SHA=$SHA"
    echo "PREVIOUS_SHA=$CURRENT"
    echo "DEPLOYED_AT=$(date -u +%FT%TZ)"
    [ -z "${APP_IMAGE:-}" ] || echo "DEPLOYED_IMAGE=$APP_IMAGE"
  } > "$STATE"
  compose ps
  # nginx marks a refused server down for fail_timeout (10 s): give it time to come
  # back to the main container before the standby goes.
  if [ "$STANDBY_ON" = 1 ]; then sleep 12; standby_down; fi
  [ -z "${IMAGE_REPO:-}" ] || prune_images
else
  trap - ERR
  log "UNHEALTHY after ${HEALTH_TIMEOUT}s - last 60 lines:"
  compose logs --tail 60 || true
  restore || true
  die "deploy of $SHA failed health check"
fi
