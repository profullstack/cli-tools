#!/usr/bin/env bash
#
# Build the image of every merge to a prebuilt-image site, without GitHub Actions.
#
# These sites (IMAGE_REPO in deploy.env) never compile on dev2: CI built
# <IMAGE_REPO>:<sha> and dev2 only ran it. Since the org was locked (2026-12-28)
# CI cannot, so this builds the tip of the default branch on another of our boxes
# and puts the image here. It never deploys: deploy-poll sees the image and ships
# it, with deploy-app.sh's own health check and rollback.
#
#   site-auto-image.sh                    one pass over every site below (cron)
#   site-auto-image.sh --status           live, tip, image, and what is held
#   site-auto-image.sh --retry <site>     forget the failures of the current tip
#   site-auto-image.sh --migrated <site>  the tip's migrations are applied: go on
#
# A merge that adds a file under supabase/migrations is HELD, because nothing
# applies migrations by itself and code must not run against a schema it does not
# have. Apply them, then --migrated.
#
# c0mpute.com tells every node which version is the latest, so its tip is HELD
# until the release it names is public. The image takes the c0mpute program from
# that release instead of compiling Rust.
#
# When neither dependencies nor the Dockerfile changed since the live commit, a
# site in "layer" mode ships only .next and the changed files, on top of the live
# image (coinpayportal.com's whole image is over 6 GB). Otherwise, and once the
# live image has MAX_LAYERS layers, the whole image is built and streamed over.
#
# A sha that failed twice is left until a newer commit or --retry. A box that does
# not answer is not a failure. Logs: ~/.local/state/site-auto-image/.
#
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin"
umask 022 # files layered into an image must be readable by its non-root user

WWW=${WWW:-/home/anthony/www}
ST=${STATE_DIR:-$HOME/.local/state/site-auto-image}
read -ra BOXES <<<"${BUILD_BOXES:-stor1 inference.vienna}" # first that answers; order flips after a failure
MAX_LAYERS=${MAX_LAYERS:-90}   # Docker refuses an image past 127
MIN_FREE_GB=${MIN_FREE_GB:-25} # on this box, before an image is loaded
mkdir -p "$ST"

SITES=(coinpayportal.com threatcrush.com pairux.com installer.pairux.com crawlproof.com c0mpute.com)
# Per site, as in its deploy workflow: MODE (layer|full), build CONTEXT and
# DOCKERFILE, build arg names (GitHub repository variables, all public
# NEXT_PUBLIC_* values), the SMOKE test, where a new file means a MIGRATION, and
# RELEASE=1 for the c0mpute release rule above.
site_config() {
  ARGS=(); MODE=full; CONTEXT=.; DOCKERFILE=Dockerfile; MIGRATIONS=supabase/migrations; RELEASE=0
  case $1 in
    coinpayportal.com)
      MODE=layer
      ARGS=(NEXT_PUBLIC_APP_URL NEXT_PUBLIC_ONION_URL NEXT_PUBLIC_SUPABASE_ANON_KEY NEXT_PUBLIC_SUPABASE_URL)
      SMOKE='test -x /entrypoint.sh && test -s /app/.next/BUILD_ID && command -v tor' ;;
    threatcrush.com)
      SMOKE='test -f apps/web/server.js && test -s apps/web/public/install.sh' ;;
    pairux.com)
      DOCKERFILE=apps/web/Dockerfile
      ARGS=(NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY NEXT_PUBLIC_APP_URL)
      SMOKE='test -f apps/web/server.js && test -d apps/web/.next/static' ;;
    installer.pairux.com) # same repo as pairux.com; it has no database
      CONTEXT=apps/installer; DOCKERFILE=apps/installer/Dockerfile; MIGRATIONS=""
      SMOKE='test -f dist/server.js && test -d scripts' ;;
    crawlproof.com)
      ARGS=(NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY)
      SMOKE='test -f server.js && test -d worker && test -d .next/static' ;;
    c0mpute.com)
      DOCKERFILE=.nixpacks/Dockerfile; MIGRATIONS=""; RELEASE=1
      SMOKE='/usr/local/bin/c0mpute --version && test -s apps/web/.next/BUILD_ID' ;;
    *) return 1 ;;
  esac
}

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >>"$ST/run.log"; [ ! -t 1 ] || echo "$*"; }
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=8)
ssh() { command ssh "${SSH_OPTS[@]}" "$@"; }
conf() { sed -nE "s/^$2=[\"']?([^\"']*)[\"']?\$/\1/p" "$WWW/$1/$3" 2>/dev/null | tail -1; }

# Sets REPO SLUG IMAGE LIVE SHA FAILS for a site.
load_site() {
  site_config "$1" || return 1
  REPO=$(conf "$1" REPO deploy.env); IMAGE=$(conf "$1" IMAGE_REPO deploy.env); LIVE=$(conf "$1" DEPLOYED_SHA .deploy-state)
  SLUG=${REPO#"$HOME/.cache/c0mpute-git-mirror/"}; SLUG=${SLUG%.git}
  [ -d "$REPO" ] || { log "$1: $REPO is not the bare repo c0mpute-git-sync keeps"; return 1; }
  SHA=$(git -C "$REPO" rev-parse --verify -q 'HEAD^{commit}') || return 1
  [[ $SHA =~ ^[0-9a-f]{40}$ && $LIVE =~ ^[0-9a-f]{40}$ && -n $IMAGE ]] || { log "$1: cannot read tip, live sha or image"; return 1; }
  FAILS=$(cat "$ST/$1.$SHA.fails" 2>/dev/null || echo 0)
}
have_image() { docker image inspect "$IMAGE:$1" >/dev/null 2>&1; }
new_migrations() { [ -z "$MIGRATIONS" ] || git -C "$REPO" diff --name-only --diff-filter=ACMR "$LIVE" "$SHA" -- "$MIGRATIONS"; }
# The versions the c0mpute tip names: the workspace's, and the one the site serves.
crate_version() { git -C "$REPO" show "$SHA:Cargo.toml" | sed -nE 's/^version = "([0-9][^"]*)".*/\1/p' | sed -n 1p; }
site_version() { git -C "$REPO" show "$SHA:apps/web/src/app/releases/latest.json/route.ts" | sed -nE 's/^const FALLBACK_VERSION = "([0-9][^"]*)".*/\1/p'; }
PROGRAM=c0mpute-linux-x86_64.tar.gz
unreleased() { # first of those versions without a public release holding the program
  local v
  for v in "$(crate_version)" "$(site_version)"; do
    [ -n "$v" ] || { echo "unknown version"; return; }
    [ "$(gh release view "v$v" -R "$SLUG" --json isDraft,assets -q "(.isDraft|not) and any(.assets[]; .name==\"$PROGRAM\")" 2>/dev/null)" = true ] || { echo "v$v"; return; }
  done
}
# Why this tip is not built, or nothing.
hold() { # site
  [ "$SHA" != "$LIVE" ] || { echo current; return; }
  if have_image "$SHA"; then echo "image ready"; return; fi
  git -C "$REPO" merge-base --is-ancestor "$LIVE" "$SHA" 2>/dev/null || { echo "held: tip does not contain the live commit"; return; }
  if [ ! -e "$ST/$1.$SHA.migrated" ] && [ -n "$(new_migrations)" ]; then
    echo "held: apply $(new_migrations | xargs -n1 basename | tr '\n' ' ')then --migrated $1"; return
  fi
  if [ "$RELEASE" = 1 ] && [ -n "$(unreleased)" ]; then echo "held: $(unreleased) is not released yet"; return; fi
  [ "$FAILS" -lt 2 ] || echo "held: failed twice, --retry $1"
}
# On the commit, where the refused Action's result used to be.
status() { gh api -X POST "repos/$SLUG/statuses/$SHA" -f state="$1" -f context="dev2/image $SITE" -f description="${2:0:138}" >/dev/null 2>&1 || true; }

full_needed() {
  [ "$MODE" = layer ] && have_image "$LIVE" || return 0
  [ "$(docker image inspect "$IMAGE:$LIVE" --format '{{len .RootFS.Layers}}')" -lt "$MAX_LAYERS" ] || return 0
  ! git -C "$REPO" diff --quiet "$LIVE" "$SHA" -- pnpm-lock.yaml pnpm-workspace.yaml .npmrc patches Dockerfile .dockerignore \
      entrypoint.sh ':(glob)next.config.*' ':(glob)**/package.json'
}

cleanup() { # after a build, whatever happened
  rm -rf "${CTX:?}"
  docker image rm "$IMAGE:$TAG" >/dev/null 2>&1 || true
  ssh "$BOX" "rm -rf \"\${HOME:?}/scratch/site-auto-image/${SITE:?}\"; docker image rm $IMAGE:$SHA $IMAGE:$TAG" >/dev/null 2>&1 </dev/null || true
}

# Runs with errexit in a subshell of its own; everything it prints is the build log.
build() { # full
  local full=$1 d="scratch/site-auto-image/${SITE:?}" free a
  TAG="build-${SHA:0:12}"
  echo "===== $(date -u +%FT%TZ) $SITE $SHA on $BOX full=$full"
  CTX=$(mktemp -d "$ST/ctx.XXXXXX")
  trap cleanup EXIT
  : >"$CTX/args"
  if [ "${#ARGS[@]}" -gt 0 ]; then
    gh variable list -R "$SLUG" --json name,value -q '.[]|.name+"="+.value' >"$CTX/vars"
    for a in "${ARGS[@]}"; do grep -m1 "^$a=." "$CTX/vars" >>"$CTX/args" || { echo "repository variable $a is missing"; exit 1; }; done
  fi
  # A fresh directory each time: a leftover file must not end up in the build.
  ssh "$BOX" "rm -rf \"\${HOME:?}/scratch/site-auto-image/${SITE:?}\" && mkdir -p ~/$d/src" </dev/null
  git -C "$REPO" archive "$SHA" | zstd -q -3 | ssh "$BOX" "umask 022; zstd -dc | tar -xf - -C ~/$d/src"
  ssh "$BOX" "cat > ~/$d/args" <"$CTX/args"
  if [ "$RELEASE" = 1 ]; then
    a="v$(crate_version)"; mkdir "$CTX/rel"
    gh release download "$a" -R "$SLUG" -D "$CTX/rel" -p "$PROGRAM"
    [ "sha256:$(sha256sum <"$CTX/rel/$PROGRAM" | cut -d' ' -f1)" = \
      "$(gh release view "$a" -R "$SLUG" --json assets -q ".assets[]|select(.name==\"$PROGRAM\").digest")" ]
    # Stands in for the Dockerfile's rustbuild stage.
    ssh "$BOX" "umask 022; mkdir -p ~/$d/rustbuild/src/target/release && tar -xzf - -C ~/$d/rustbuild/src/target/release c0mpute" <"$CTX/rel/$PROGRAM"
  fi
  timeout 90m ssh "${SSH_OPTS[@]}" "$BOX" "D=$d SHA=$SHA FULL=$full IMAGE=$IMAGE TAG=$TAG SLUG=$SLUG SITE=$SITE CONTEXT=$CONTEXT DOCKERFILE=$DOCKERFILE bash -s" <<'R'
set -euo pipefail
umask 022
cd ~/"$D"
a=(--progress plain --platform linux/amd64 --provenance=false)
while IFS= read -r l; do a+=(--build-arg "$l"); done < args
[ ! -d rustbuild ] || a+=(--build-context rustbuild=rustbuild)
if [ "$FULL" = 1 ]; then
  nice -n 10 docker buildx build "${a[@]}" -f "src/$DOCKERFILE" -t "$IMAGE:$TAG" --load \
    --label "org.opencontainers.image.source=https://github.com/$SLUG" \
    --label "org.opencontainers.image.revision=$SHA" \
    --label "org.opencontainers.image.url=https://$SITE" \
    --label "io.profullstack.built-by=site-auto-image" "src/$CONTEXT"
else
  { cat src/Dockerfile; printf '\nFROM scratch AS nextout\nCOPY --from=0 /app/.next /.next\n'; } > Dockerfile.next
  nice -n 10 docker buildx build "${a[@]}" -f Dockerfile.next --target nextout --output type=local,dest=out src
  test -s out/.next/BUILD_ID
  tar --exclude=.next/cache -C out -cf - .next | zstd -q -10 -T0 -f -o next.tar.zst
fi
R
  free=$(df -BG --output=avail / | tail -1 | tr -dc 0-9)
  [ "${free:-0}" -ge "$MIN_FREE_GB" ] || { echo "only ${free:-?} GB free here, want $MIN_FREE_GB"; exit 1; }
  # Under a temporary tag until it passes: deploy-poll ships whatever has <sha>.
  if [ "$full" = 1 ]; then
    timeout 90m ssh "${SSH_OPTS[@]}" "$BOX" "set -o pipefail; docker save $IMAGE:$TAG | zstd -q -3 -T0" </dev/null | zstd -dc | docker load
  else
    mkdir -p "$CTX/img/files"
    ssh "$BOX" "cat ~/$d/next.tar.zst" </dev/null >"$CTX/next.tar.zst"
    [ "$(sha256sum <"$CTX/next.tar.zst")" = "$(ssh "$BOX" "sha256sum < ~/$d/next.tar.zst" </dev/null)" ]
    zstd -dc "$CTX/next.tar.zst" | tar -xf - -C "$CTX/img"
    # What .dockerignore keeps out of a real build stays out of the layer too.
    git -C "$REPO" diff --no-renames --name-only --diff-filter=ACMT "$LIVE" "$SHA" | { grep -vxE 'README\.md|\.env(\..*)?' || true; } >"$CTX/changed"
    git -C "$REPO" diff --no-renames --name-only --diff-filter=D "$LIVE" "$SHA" >"$CTX/img/deleted.txt"
    [ ! -s "$CTX/changed" ] || xargs -d '\n' git -C "$REPO" --literal-pathspecs archive "$SHA" <"$CTX/changed" | tar -xf - -C "$CTX/img/files"
    cat >"$CTX/img/Dockerfile" <<DOCKER
FROM $IMAGE:$LIVE
COPY deleted.txt /tmp/deleted.txt
RUN find /app/.next -mindepth 1 -maxdepth 1 ! -name cache -exec rm -rf {} + && cd /app && xargs -r -d '\n' rm -f -- < /tmp/deleted.txt && rm -f /tmp/deleted.txt
COPY .next /app/.next
COPY files/ /app/
LABEL org.opencontainers.image.revision="$SHA" io.profullstack.built-by="site-auto-image (layered on ${LIVE:0:12})"
DOCKER
    docker build -q -t "$IMAGE:$TAG" "$CTX/img"
    [ "$(docker run --rm --network none --entrypoint cat "$IMAGE:$TAG" /app/.next/BUILD_ID)" = "$(cat "$CTX/img/.next/BUILD_ID")" ]
  fi
  [ "$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE:$TAG")" = "$SHA" ]
  docker run --rm --network none --entrypoint sh "$IMAGE:$TAG" -c "$SMOKE"
  # An app that does not run as root must be able to read what root owns: a build
  # box with a private umask once made images that died on their own public/.
  a=$(docker run --rm --network none --user 0 --entrypoint find "$IMAGE:$TAG" /app -name node_modules -prune -o \
        -user 0 \( -type f ! -perm -004 -o -type d ! -perm -005 \) -print | head -5)
  [ -z "$a" ] || { echo "not readable by the app's user:"; echo "$a"; exit 1; }
  docker tag "$IMAGE:$TAG" "$IMAGE:$SHA"
}

case "${1:-}" in
  --status)
    for s in "${SITES[@]}"; do load_site "$s" || { echo "$s: cannot read"; continue; }
      h=$(hold "$s"); printf '%-22s live %.8s tip %.8s failures %s  %s\n' "$s" "$LIVE" "$SHA" "$FAILS" "${h:-to build}"; done
    exit 0 ;;
  --retry|--migrated)
    if [ $# -ne 2 ] || ! load_site "$2"; then echo "usage: $0 $1 <site>" >&2; exit 2; fi
    if [ "$1" = --retry ]; then echo 0 >"$ST/$2.$SHA.fails"; else touch "$ST/$2.$SHA.migrated"; fi
    echo "$2 ${SHA:0:8}: the next pass builds it"; exit 0 ;;
  "") ;;
  *) echo "usage: $0 [--status | --retry <site> | --migrated <site>]" >&2; exit 2 ;;
esac

exec 9>"$ST/.lock"; flock -n 9 || exit 0 # one build at a time, over all sites
for SITE in "${SITES[@]}"; do
  load_site "$SITE" || continue
  h=$(hold "$SITE")
  if [ -n "$h" ]; then
    # Say a hold once per commit, not every pass.
    if [[ $h == held:* ]] && [ "$(cat "$ST/$SITE.said" 2>/dev/null)" != "$SHA $h" ]; then
      echo "$SHA $h" >"$ST/$SITE.said"; log "$SITE ${SHA:0:8} $h"; [[ $h == *"failed twice"* ]] || status pending "$h"
    fi
    continue
  fi
  order=("${BOXES[@]}")
  if [ $((FAILS % 2)) = 1 ]; then order=(); for b in "${BOXES[@]}"; do order=("$b" "${order[@]}"); done; fi
  BOX=""
  for b in "${order[@]}"; do if ssh "$b" 'docker buildx version' >/dev/null 2>&1 </dev/null; then BOX=$b; break; fi; done
  [ -n "$BOX" ] || { log "$SITE ${SHA:0:8} no build box answers; trying again next pass"; continue; }
  FULL=0; if full_needed; then FULL=1; fi
  log "$SITE ${SHA:0:8} building on $BOX (live ${LIVE:0:8}, $([ "$FULL" = 1 ] && echo whole image || echo layer))"
  status pending "building on our own box"
  # Not `if ( ... )`: bash turns errexit off inside a condition.
  set +e; ( set -e; build "$FULL" ) >>"$ST/$SITE.log" 2>&1 9>&-; rc=$?; set -e
  if [ "$rc" = 0 ]; then
    status success "image built on our own box; deploy-poll ships it"
    log "$SITE ${SHA:0:8} image ready; deploy-poll ships it"
  else
    echo $((FAILS + 1)) >"$ST/$SITE.$SHA.fails"
    status failure "image build failed on $BOX"
    log "$SITE ${SHA:0:8} FAILED rc=$rc on $BOX, see $SITE.log"
  fi
done
