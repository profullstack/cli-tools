#!/usr/bin/env bash
#
# Deploy-on-merge for every dev2 site, without GitHub Actions.
#
# Any merge to a site's default branch is deployed. The generated `Deploy to
# dev2` workflow used to do that, and it is an Action: it only ssh-es in and runs
# `~/www/<site>/deploy-app.sh <sha>`. Actions cannot run for private repos while
# the org bill is unpaid, and since the org was locked (2026-12-28) it cannot run
# for public ones either, so this does the same from the box itself.
#
# Every run, for each /home/anthony/www/<site>/deploy.env with a REPO, it reads
# the tip of the default branch with `git ls-remote` (the site's own deploy key,
# the same one deploy-app.sh clones with) and, when that is not what
# .deploy-state says is deployed, runs deploy-app.sh on it in the background.
# deploy-app.sh queues itself through deploy-gate, so a burst of merges still
# builds three at a time, and a pass starts at most DEPLOY_POLL_MAX_START
# (default 2) so a long backlog drains instead of landing at once.
#
#   deploy-poll.sh            one pass (cron: every 2 minutes)
#   deploy-poll.sh --dry-run  print what it would deploy
#   deploy-poll.sh --status   one line per polled site
#
# A site whose REPO is a path under ~/.cache/c0mpute-git-mirror deploys what
# c0mpute git holds (c0mpute-git-sync keeps that bare repo; deploy-from-c0mpute
# switches a site to it). Nothing of such a deploy asks GitHub.
#
# What it leaves alone, and says so in --status:
#   - a site whose containers are not running. Stopped stacks on this box are
#     stopped on purpose, and a deploy would start one.
#   - a prebuilt-image site (IMAGE_REPO) whose image for the new commit is not
#     on this box. Nothing is ever built here for those; once someone loads
#     <IMAGE_REPO>:<sha>, the next pass deploys it.
#   - a public repo whose own `Deploy to dev2` run for that commit is queued,
#     running or succeeded. A run GitHub refused to start counts as no run, so
#     when Actions works again the workflow deploys and this stands back,
#     rather than both building every merge.
#
# A site whose workflow did more after the deploy keeps that in an executable
# ~/www/<site>/post-deploy.sh, run once deploy-app.sh succeeds.
#
# A sha whose deploy failed is not retried until a newer commit lands, so a
# broken main costs one build, not one every two minutes. Logs:
# ~/.local/state/deploy-poll/<site>.log; the run log is poll.log beside them.
#
set -uo pipefail
# cron starts with PATH=/usr/bin:/bin, where neither gh nor the mise shims are.
export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:/usr/local/bin:$PATH"

WWW=${WWW:-/home/anthony/www}
STATE_DIR=${STATE_DIR:-$HOME/.local/state/deploy-poll}
OWNERS=${DEPLOY_POLL_OWNERS:-profullstack}
MAX_START=${DEPLOY_POLL_MAX_START:-2}
mkdir -p "$STATE_DIR"

mode=run
case "${1:-}" in
  --dry-run) mode=dry ;;
  --status) mode=status ;;
  "") ;;
  *) echo "usage: deploy-poll.sh [--dry-run|--status]" >&2; exit 2 ;;
esac

# One deploying pass at a time; a slow ls-remote must not stack cron runs.
# --status/--dry-run only read, so they skip the lock: a status loop holding it
# made every cron pass exit silently and nothing deployed for hours.
if [ "$mode" = run ]; then
  exec 9>"$STATE_DIR/.poll.lock"
  flock -n 9 || exit 0
fi

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >> "$STATE_DIR/poll.log"; }

# owner/name of every private repo, refreshed hourly. A failed refresh keeps the
# last good list rather than polling nothing.
private_list() {
  local cache="$STATE_DIR/private-repos.txt" tmp owner
  if [ ! -s "$cache" ] || [ -n "$(find "$cache" -mmin +60 2>/dev/null)" ]; then
    tmp=$(mktemp "$STATE_DIR/.private.XXXXXX")
    for owner in ${OWNERS//,/ }; do
      gh repo list "$owner" --visibility private --no-archived --limit 1000 \
        --json nameWithOwner -q '.[].nameWithOwner' >> "$tmp" 2>/dev/null || { rm -f "$tmp"; tmp=; break; }
    done
    if [ -n "$tmp" ] && [ -s "$tmp" ]; then sort -u "$tmp" > "$cache"; fi
    [ -n "$tmp" ] && rm -f "$tmp"
  fi
  cat "$cache" 2>/dev/null
}

# git@github.com-alias:owner/name.git | https://github.com/owner/name.git | the bare
# repo c0mpute-git-sync keeps -> owner/name
HUB=${C0GIT_CACHE_DIR:-$HOME/.cache/c0mpute-git-mirror}
slug_of() { sed -E "s#^(git@[^:]+:|https://github\\.com/|$HUB/)##; s#\\.git\$##" <<<"$1"; }

private=$(private_list)
[ -n "$private" ] || { log "no private repo list (gh failed and no cache); nothing polled"; exit 1; }

# Directories whose compose stack has a container up, asked once a pass. If
# docker cannot be asked, no site is treated as stopped: a deploy that should
# have waited is better than a box that silently stops deploying.
RUNNING_KNOWN=0
if RUNNING=$(docker ps --format '{{.Label "com.docker.compose.project.working_dir"}}' 2>/dev/null); then RUNNING_KNOWN=1; fi
stack_running() { [ "$RUNNING_KNOWN" = 0 ] || grep -qxF "$WWW/$1" <<<"$RUNNING"; }

# Does GitHub's own deploy job have this commit in hand (queued, running or
# done)? A refused run is completed/failure and counts as no.
actions_deploying() { # owner/name sha
  local n
  n=$(gh api "repos/$1/actions/runs?head_sha=$2&per_page=30" \
        --jq '[.workflow_runs[] | select(.name == "Deploy to dev2") | select(.status != "completed" or .conclusion == "success")] | length' 2>/dev/null) || return 1
  [ "${n:-0}" -gt 0 ]
}

# Why this site is not deployed right now, or nothing.
hold_reason() { # site slug tip env repo
  local image
  stack_running "$1" || { echo "stopped, left alone"; return; }
  image=$(sed -nE 's/^IMAGE_REPO=["'\'']?([^"'\'']*)["'\'']?$/\1/p' "$4" | tail -1)
  if [ -n "$image" ] && ! docker image inspect "$image:$3" >/dev/null 2>&1; then
    echo "needs image $image:${3:0:8}"; return
  fi
  # A site fed from c0mpute git is ours alone to deploy; GitHub only has a copy.
  if [[ $5 != "$HUB"/* ]] && ! grep -qxiF "$2" <<<"$private" && actions_deploying "$2" "$3"; then
    echo "left to GitHub Actions"; return
  fi
}
started=0

for env in "$WWW"/*/deploy.env; do
  site=$(basename "$(dirname "$env")")
  repo=$(sed -nE 's/^REPO=["'\'']?([^"'\'']*)["'\'']?$/\1/p' "$env" | tail -1)
  [ -n "$repo" ] || continue
  slug=$(slug_of "$repo")

  # Only sites that have been deployed once; a half-provisioned one is dev2-site's job.
  state="$WWW/$site/.deploy-state"
  [ -f "$state" ] || continue
  deployed=$(sed -n 's/^DEPLOYED_SHA=//p' "$state" | tail -1)

  tip=$(GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" \
        timeout 45 git ls-remote "$repo" HEAD 2>/dev/null | awk '{print $1; exit}')
  failed=$(cat "$STATE_DIR/$site.failed" 2>/dev/null || true)

  if [ "$mode" = status ]; then
    s=current; [ -z "$tip" ] && s=unreachable
    [ -n "$tip" ] && [ "$tip" != "$deployed" ] && s=behind
    [ -n "$tip" ] && [ "$tip" = "$failed" ] && s="failed (waiting for a new commit)"
    if [ "$s" = behind ]; then
      why=$(hold_reason "$site" "$slug" "$tip" "$env" "$repo")
      [ -n "$why" ] && s="behind ($why)"
    fi
    printf '%-36s %-8.8s %-8.8s %s\n' "$site" "$deployed" "$tip" "$s"
    continue
  fi

  if [ -z "$tip" ]; then log "$site: ls-remote $slug failed"; continue; fi
  [ "$tip" = "$deployed" ] && continue
  [ "$tip" = "$failed" ] && continue
  why=$(hold_reason "$site" "$slug" "$tip" "$env" "$repo")
  if [ -n "$why" ]; then
    [ "$mode" = dry ] && echo "would hold $site $slug ${deployed:0:8} -> ${tip:0:8}: $why"
    continue
  fi
  # A site already deploying is not a new start (and must not use up the pass's starts).
  if ! ( exec 8>"$STATE_DIR/$site.lock"; flock -n 8 ) 2>/dev/null; then continue; fi
  if [ "$mode" = run ] && [ "$started" -ge "$MAX_START" ]; then continue; fi
  started=$((started + 1))

  if [ "$mode" = dry ]; then echo "would deploy $site $slug ${deployed:0:8} -> ${tip:0:8}"; continue; fi

  # Detached, one per site: a second pass while this builds sees the lock and skips.
  log "$site: deploying ${tip:0:8} (was ${deployed:0:8})"
  (
    exec 9>&-  # release the pass lock; the next pass must not wait out this build
    exec 8>"$STATE_DIR/$site.lock"
    flock -n 8 || exit 0
    {
      echo "===== $(date -u +%FT%TZ) deploy $tip"
      # post-deploy.sh beside deploy-app.sh holds what a workflow did after the
      # deploy step (weedforcrypto restarts its host-side worker there).
      if "$WWW/$site/deploy-app.sh" "$tip" &&
         { [ ! -x "$WWW/$site/post-deploy.sh" ] || "$WWW/$site/post-deploy.sh"; }; then
        rm -f "$STATE_DIR/$site.failed"
        echo "===== ok"
        log "$site: ${tip:0:8} deployed"
      else
        echo "$tip" > "$STATE_DIR/$site.failed"
        echo "===== FAILED"
        log "$site: ${tip:0:8} FAILED, see $site.log"
      fi
    } >> "$STATE_DIR/$site.log" 2>&1
  ) </dev/null >/dev/null 2>&1 &
done
