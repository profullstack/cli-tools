#!/usr/bin/env bash
#
# Keep every GitHub repo of ours on c0mpute git as well, with no GitHub Actions.
#
# For each repo of the owners in C0GIT_OWNERS it reads the tip of the default
# branch from the GitHub API and, when that is not the commit it last pushed,
# fetches the branch and its tags into a bare cache and pushes them to
#   c0mpute://<this machine's key>/<repo>
# A public GitHub repo becomes a public c0mpute repo; a private one stays
# private (end-to-end encrypted, readable by this machine's identity only).
# It only ever pushes fast-forward: a branch rewritten on GitHub is logged and
# left alone, never forced.
#
#   c0mpute-git-mirror.sh [repo ...]   one pass: push what changed (cron: every 10 minutes)
#   c0mpute-git-mirror.sh --dry-run    print what one pass would push
#   c0mpute-git-mirror.sh --status     one line per repo: c0mpute name, commit, state
#
# Left alone on purpose:
#   - a repo already on c0mpute git that this script did not put there. Tavi apps
#     and other c0mpute-first repos are pushed from their own checkouts, and a
#     push from here would move HEAD past the deploy that push is meant to start.
#   - a repo over C0GIT_MAX_MB on GitHub (default 1024): package archives, media.
#   - an empty repo.
#
# The cache repos set c0mpute.deploy=false and c0mpute.ci=false, so a mirror push
# never deploys an [app] or runs a [ci] table. Where a checkout of the repo sits
# under C0GIT_SRC the cache borrows its objects (git alternates) and costs almost
# no disk; a cache that stops working is deleted and cloned again next pass.
#
# Private repos are sealed with this machine's c0mpute identity, whose password
# is read from the logicsrc vault at run time (C0GIT_PW_VAULT / C0GIT_PW_KEY).
# Without it private repos are skipped and logged; public ones still go.
#
# State: ~/.local/state/c0mpute-git-mirror/repos/<owner>__<repo>.tsv and
# mirror.log beside that directory.
#
set -uo pipefail
# cron starts with PATH=/usr/bin:/bin, where gh, c0mpute and logicsrc are not.
export PATH="$HOME/.local/bin:$HOME/.c0mpute/bin:$HOME/.local/share/mise/shims:/usr/local/bin:$PATH"

OWNERS=${C0GIT_OWNERS:-profullstack}
STATE_DIR=${C0GIT_STATE_DIR:-$HOME/.local/state/c0mpute-git-mirror}
CACHE_DIR=${C0GIT_CACHE_DIR:-$HOME/.cache/c0mpute-git-mirror}
SRC_DIR=${C0GIT_SRC:-$HOME/src}
MAX_MB=${C0GIT_MAX_MB:-1024}
JOBS=${C0GIT_JOBS:-2}
PW_VAULT=${C0GIT_PW_VAULT:-profullstack c0mpute-dm prod}
PW_KEY=${C0GIT_PW_KEY:-C0MPUTE_DM_PASSWORD_DEV2}
C0MPUTE=${C0MPUTE_BIN:-c0mpute}
GH=${GH_BIN:-gh}
mkdir -p "$STATE_DIR/repos" "$CACHE_DIR"

mode=run
only=()
for a in "$@"; do
  case "$a" in
    --dry-run) mode=dry ;;
    --status) mode=status ;;
    -h|--help) sed -n '3,/^[^#]/{/^#/p}' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "usage: c0mpute-git-mirror.sh [--dry-run|--status] [repo ...]" >&2; exit 2 ;;
    *) only+=("$a") ;;
  esac
done

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >> "$STATE_DIR/mirror.log"; }

# One pushing pass at a time; --status and --dry-run only read.
if [ "$mode" = run ]; then
  exec 9>"$STATE_DIR/.mirror.lock"
  flock -n 9 || exit 0
fi

# Repo names on c0mpute git are 1-59 of a-z, 0-9 and '-'. A repo of the first
# owner keeps its bare name; other owners are prefixed so two orgs cannot clash.
cname_of() { # owner name
  local n=$2
  [ "$1" = "${OWNERS%%,*}" ] || n="$1-$2"
  n=$(tr 'A-Z' 'a-z' <<<"$n" | sed -E 's/[^a-z0-9-]+/-/g; s/-+/-/g; s/^-//; s/-$//')
  printf '%s' "${n:0:59}" | sed -E 's/-$//'
}

# owner, name, visibility, archived, fork, empty, size in KiB, default branch, its commit
github_repos() {
  local owner
  for owner in ${OWNERS//,/ }; do
    "$GH" api graphql --paginate -f owner="$owner" -f query='
      query($owner:String!,$endCursor:String){repositoryOwner(login:$owner){
        repositories(first:100,after:$endCursor,ownerAffiliations:OWNER){
          pageInfo{hasNextPage endCursor}
          nodes{name isPrivate isArchived isFork isEmpty diskUsage
                defaultBranchRef{name target{oid}}}}}}' \
      --jq '.data.repositoryOwner.repositories.nodes[]
            | ["'"$owner"'", .name, (if .isPrivate then "private" else "public" end),
               .isArchived, .isFork, .isEmpty, (.diskUsage // 0),
               (.defaultBranchRef.name // ""), (.defaultBranchRef.target.oid // "")]
            | @tsv' || return 1
  done
}

KEY=
key() { [ -n "$KEY" ] || KEY=$("$C0MPUTE" git key 2>/dev/null | grep -oE '^[0-9a-f]{64}$' | head -1); printf '%s' "$KEY"; }

# Names already on the network under our key, asked for once a pass and only
# when a repo with no state turns up. Loaded in this shell, not a subshell, so
# the answer is kept.
EXISTING='' EXISTING_LOADED=0
load_existing() {
  [ "$EXISTING_LOADED" = 1 ] && return
  EXISTING=$("$C0MPUTE" git ls 2>/dev/null | sed -nE "s#^c0mpute://$(key)/([a-z0-9-]+)\$#\\1#p")
  EXISTING_LOADED=1
}

# The identity password, read once and only when a private repo needs a push.
# It stays in a shell variable: never a file, never an argument.
PW='' PW_LOADED=0
load_password() {
  [ "$PW_LOADED" = 1 ] && return
  PW_LOADED=1
  if [ -n "${C0MPUTE_DM_PASSWORD:-}" ]; then PW=$C0MPUTE_DM_PASSWORD; return; fi
  # shellcheck disable=SC2086
  PW=$(logicsrc teams export $PW_VAULT --out - --yes -s "$PW_KEY" 2>/dev/null |
       awk -F, -v k="$PW_KEY" '$5==k{print $6}' | tr -d '"\n')
}

record() { printf '%s\t%s\t%s\t%s\n' "$2" "$3" "$(date -u +%FT%TZ)" "$4" > "$STATE_DIR/repos/$1.tsv"; }

mirror_one() { # owner name vis branch oid
  local owner=$1 name=$2 vis=$3 def=$4 oid=$5
  local id="${owner}__${name}" cname dir tip pw out
  cname=$(cname_of "$owner" "$name")
  dir="$CACHE_DIR/$owner/$name.git"

  if [ ! -d "$dir" ]; then
    mkdir -p "$CACHE_DIR/$owner"
    local ref=() src
    for src in "$SRC_DIR/$owner/$name" "$SRC_DIR/$name"; do
      [ -d "$src/.git" ] && { ref=(--reference-if-able "$src"); break; }
    done
    if ! timeout 900 git clone -q --bare --single-branch --branch "$def" "${ref[@]}" \
           "https://github.com/$owner/$name.git" "$dir" 2>/dev/null; then
      rm -rf "$dir"; log "$owner/$name: clone failed"; return 1
    fi
    git -C "$dir" config c0mpute.deploy false
    git -C "$dir" config c0mpute.ci false
  elif ! timeout 900 git -C "$dir" fetch -q origin "+refs/heads/$def:refs/heads/$def" \
           "+refs/tags/*:refs/tags/*" 2>/dev/null; then
    # A cache on borrowed objects breaks when its source checkout is pruned.
    rm -rf "$dir"; log "$owner/$name: fetch failed, cache dropped (cloned again next pass)"; return 1
  fi
  tip=$(git -C "$dir" rev-parse --verify --quiet "refs/heads/$def^{commit}") ||
    { log "$owner/$name: no $def in the cache"; return 1; }

  if ! git -C "$dir" remote get-url c0mpute >/dev/null 2>&1; then
    local pub=(); [ "$vis" = public ] && pub=(--public)
    (cd "$dir" && "$C0MPUTE" git init "$cname" --remote c0mpute "${pub[@]}") >/dev/null 2>&1 ||
      { log "$owner/$name: c0mpute git init $cname failed"; return 1; }
  fi

  if [ "$vis" = private ]; then
    pw=$PW
    [ -n "$pw" ] || { record "$id" "$cname" "" no-password; log "$owner/$name: private, no identity password; skipped"; return 1; }
  else pw=
  fi
  if out=$(cd "$dir" && C0MPUTE_DM_PASSWORD="$pw" timeout 1800 "$C0MPUTE" git push c0mpute \
             "refs/heads/$def:refs/heads/$def" --tags 2>&1); then
    record "$id" "$cname" "$tip" ok
    log "$owner/$name: ${tip:0:8} pushed to $cname ($vis)"
  elif grep -qiE 'non-fast-forward|fetch first|rejected.*\(stale|not a fast' <<<"$out"; then
    record "$id" "$cname" "$(cut -f2 "$STATE_DIR/repos/$id.tsv" 2>/dev/null)" diverged
    log "$owner/$name: $def was rewritten on GitHub; not forced"
    return 1
  else
    log "$owner/$name: push failed: $(grep -vE 'tracing initialised' <<<"$out" | tail -2 | tr '\n' ' ' | cut -c1-300)"
    return 1
  fi
}

# The GraphQL API now and then answers a page with an HTML error; ask again
# rather than lose the pass.
list=
for try in 1 2 3; do
  list=$(github_repos 2>/dev/null) && [ -n "$list" ] && break
  list=; sleep $((try * 10))
done
[ -n "$list" ] || { log "GitHub repo list failed three times; nothing done"; echo "GitHub repo list failed" >&2; exit 1; }

running=0 pushed=0 failed=0
while IFS=$'\t' read -r owner name vis _archived _fork empty kib def oid; do
  if [ ${#only[@]} -gt 0 ]; then
    hit=0; for o in "${only[@]}"; do [ "$o" = "$name" ] || [ "$o" = "$owner/$name" ] && hit=1; done
    [ $hit = 1 ] || continue
  fi
  id="${owner}__${name}"
  cname=$(cname_of "$owner" "$name")
  st="$STATE_DIR/repos/$id.tsv"
  last=$(cut -f2 "$st" 2>/dev/null || true)

  why=
  if [ "$empty" = true ] || [ -z "$def" ] || [ -z "$oid" ]; then why=empty
  elif [ "$((kib / 1024))" -gt "$MAX_MB" ]; then why="too big ($((kib / 1024)) MiB)"
  elif [ ! -f "$st" ]; then
    load_existing
    grep -qxF "$cname" <<<"$EXISTING" && why="already on c0mpute git, not ours to push"
  fi

  if [ "$mode" = status ]; then
    s=${why:-behind}
    [ -z "$why" ] && [ "$last" = "$oid" ] && s=current
    [ -z "$why" ] && [ -f "$st" ] && [ "$(cut -f4 "$st")" != ok ] && s=$(cut -f4 "$st")
    printf '%-40s %-36s %-7s %-8.8s %s\n' "$owner/$name" "$cname" "$vis" "${last:--}" "$s"
    continue
  fi
  [ -n "$why" ] && continue
  [ "$last" = "$oid" ] && continue
  if [ "$mode" = dry ]; then echo "would push $owner/$name ($vis) ${last:0:8} -> ${oid:0:8} as $cname"; continue; fi

  [ "$vis" = private ] && load_password
  ( mirror_one "$owner" "$name" "$vis" "$def" "$oid" ) 9>&- &
  running=$((running + 1))
  if [ "$running" -ge "$JOBS" ]; then
    if wait -n; then pushed=$((pushed + 1)); else failed=$((failed + 1)); fi
    running=$((running - 1))
  fi
done <<<"$list"
while [ "$running" -gt 0 ]; do
  if wait -n; then pushed=$((pushed + 1)); else failed=$((failed + 1)); fi
  running=$((running - 1))
done
if [ "$mode" = run ] && [ $((pushed + failed)) -gt 0 ]; then
  log "pass done: $pushed pushed, $failed failed"
  echo "$pushed pushed, $failed failed (log: $STATE_DIR/mirror.log)"
fi
[ "$failed" -eq 0 ]
