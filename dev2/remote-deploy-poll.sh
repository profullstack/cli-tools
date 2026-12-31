#!/usr/bin/env bash
#
# Deploy-on-merge for the sites that moved off dev2 (deploy-poll covers dev2 itself).
#
#   remote-deploy-poll.sh                    one pass (cron): deploys at most one site
#   remote-deploy-poll.sh --status           live, tip, and what is held
#   remote-deploy-poll.sh --retry <site>     forget the failure of the current tip
#   remote-deploy-poll.sh --migrated <site>  the tip's migrations are applied: go on
#
# The other box has no GitHub login, so the commit is pushed to a bare repo there from
# the one c0mpute-git-sync keeps here, and the site's checkout fetches from that. Then
# the site's own deploy-app.sh builds, health-checks and rolls back as ever.
#
# Held: a merge that adds a file under supabase/migrations (nothing applies those by
# itself), a tip whose deploy failed (until a newer commit or --retry), and everything
# while the box has under MIN_FREE_GB for docker.
#
set -uo pipefail
export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin"
HUB=${C0GIT_CACHE_DIR:-$HOME/.cache/c0mpute-git-mirror}
ST=${STATE_DIR:-$HOME/.local/state/remote-deploy-poll}; mkdir -p "$ST"
MIN_FREE_GB=${MIN_FREE_GB:-30}
# site | ssh host | owner/repo
SITES='brisk.news|seed.vienna|profullstack/brisk.news
c0ncerts.com|seed.vienna|profullstack/c0ncerts.com
icemap.app|seed.vienna|profullstack/icemap.app
saasrow.com|seed.vienna|profullstack/saasrow-web
weedforcrypto.com|seed.vienna|profullstack/weedforcrypto'
SITES=${REMOTE_SITES:-$SITES}
on() { ssh -T -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=20 -o LogLevel=ERROR "$@"; }

mode=${1:-}
case $mode in
  --retry|--migrated)
    site=${2:?site}; line=$(grep "^$site|" <<<"$SITES") || { echo "$site is not covered" >&2; exit 2; }
    tip=$(git -C "$HUB/${line##*|}.git" rev-parse HEAD) || exit 1
    if [ "$mode" = --retry ]; then rm -f "$ST/$site.failed"; else echo "$tip" > "$ST/$site.migrated"; fi
    exit 0 ;;
  ''|--status) ;;
  *) sed -n '3,17p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
if [ -z "$mode" ]; then exec 9>"$ST/.lock"; flock -n 9 || exit 0; fi

while IFS='|' read -r site host slug <&3; do
  src=$HUB/$slug.git
  tip=$(git -C "$src" rev-parse HEAD 2>/dev/null) || { echo "$site: no $src"; continue; }
  live=$(on "$host" "sed -n 's/^DEPLOYED_SHA=//p' ~/www/$site/.deploy-state" </dev/null) || { echo "$site: $host does not answer"; continue; }
  [[ $live =~ ^[0-9a-f]{40}$ ]] || { echo "$site: live commit unknown"; continue; }
  why=
  if [ "$live" = "$tip" ]; then why=current
  elif [ "$(cat "$ST/$site.failed" 2>/dev/null)" = "$tip" ]; then why="failed (waiting for a new commit or --retry)"
  elif ! git -C "$src" merge-base --is-ancestor "$live" "$tip"; then why="held: the live commit is not in the default branch"
  elif [ "$(cat "$ST/$site.migrated" 2>/dev/null)" != "$tip" ] &&
       [ -n "$(git -C "$src" diff --name-only --diff-filter=A "$live" "$tip" -- supabase/migrations)" ]; then why="held: new migrations, apply them then --migrated"
  fi
  if [ -n "$mode" ]; then printf '%-22s %s %s %s\n' "$site" "${live:0:8}" "${tip:0:8}" "${why:-behind}"; continue; fi
  [ -z "$why" ] || continue
  free=$(on "$host" 'df -BG --output=avail "$(docker info --format "{{.DockerRootDir}}")" | tail -1 | tr -dc 0-9' </dev/null)
  if [ "${free:-0}" -lt "$MIN_FREE_GB" ]; then echo "$(date -u +%FT%TZ) $site held: $host has ${free:-?} GB free" >> "$ST/run.log"; continue; fi
  branch=$(git -C "$src" symbolic-ref --short HEAD)
  log=$ST/$site.log
  {
    echo "===== $(date -u +%FT%TZ) deploy $tip on $host"
    on "$host" "d=~/.cache/deploy-src/$slug.git; [ -d \$d ] || git init -q --bare \$d; git -C \$d config uploadpack.allowFilter true; git -C \$d config uploadpack.allowAnySHA1InWant true" </dev/null &&
    git -C "$src" push -q --force "$host:.cache/deploy-src/$slug.git" "$tip:refs/heads/$branch" &&
    on "$host" "git -C ~/www/$site/app remote set-url origin ~/.cache/deploy-src/$slug.git && cd ~/www/$site && ./deploy-app.sh $tip" </dev/null
  } >> "$log" 2>&1
  rc=$?
  if [ $rc = 0 ]; then rm -f "$ST/$site.failed"; echo "$(date -u +%FT%TZ) $site ${tip:0:8} live" >> "$ST/run.log"
  else echo "$tip" > "$ST/$site.failed"; echo "$(date -u +%FT%TZ) $site ${tip:0:8} FAILED ($rc), see $log" >> "$ST/run.log"
    command -v alert >/dev/null && alert --key "remote-deploy-$site" --every 24h "Deploy of $site on $host failed; the old version was put back. Log: $log" >/dev/null 2>&1; fi
  break # one build a pass: the box is shared
done 3<<<"$SITES"
exit 0
