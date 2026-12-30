#!/usr/bin/env bash
#
# Make sites on this box deploy from c0mpute git instead of GitHub.
#
#   deploy-from-c0mpute.sh <site> ...     switch these
#   deploy-from-c0mpute.sh --all          every site that still names GitHub
#   deploy-from-c0mpute.sh --back <site>  back to the GitHub URL it had
#
# REPO in the site's deploy.env becomes the bare repo c0mpute-git-sync keeps, and
# the site's checkout fetches from there. A site is only switched when that repo
# has the commit that is live, so a rollback to it keeps working. The old file
# stays beside it as deploy.env.github. Nothing is deployed or restarted here.
#
set -uo pipefail
WWW=${WWW:-/home/anthony/www}
HUB=${C0GIT_CACHE_DIR:-$HOME/.cache/c0mpute-git-mirror}
back=0; [ "${1:-}" = --back ] && { back=1; shift; }
sites=("$@")
if [ "${1:-}" = --all ]; then sites=(); for f in "$WWW"/*/deploy.env; do sites+=("$(basename "$(dirname "$f")")"); done; fi
[ ${#sites[@]} -gt 0 ] || { sed -n '3,15p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
rc=0
for s in "${sites[@]}"; do
  d=$WWW/$s; env=$d/deploy.env
  if [ $back = 1 ]; then
    [ -f "$env.github" ] || { echo "$s: no deploy.env.github"; rc=1; continue; }
    url=$(sed -nE 's/^REPO=["'\'']?([^"'\'']*)["'\'']?$/\1/p' "$env.github" | tail -1)
  else
    old=$(sed -nE 's/^REPO=["'\'']?([^"'\'']*)["'\'']?$/\1/p' "$env" 2>/dev/null | tail -1)
    case $old in *github.com*) ;; *) continue ;; esac
    slug=$(sed -E 's#^(git@[^:]+:|https://github\.com/)##; s#\.git$##' <<<"$old")
    url=$(find "$HUB" -mindepth 2 -maxdepth 2 -ipath "$HUB/$slug.git" -print -quit)
    [ -n "$url" ] || { echo "$s: $slug is not on c0mpute git yet"; rc=1; continue; }
    live=$(sed -n 's/^DEPLOYED_SHA=//p' "$d/.deploy-state" 2>/dev/null | tail -1)
    if [[ $live =~ ^[0-9a-f]{40}$ ]] && ! git -C "$url" cat-file -e "$live^{commit}" 2>/dev/null; then
      echo "$s: the live commit ${live:0:8} is not in $url"; rc=1; continue
    fi
    cp -p "$env" "$env.github"
  fi
  tmp=$(mktemp "$d/.deploy.env.XXXXXX")
  sed -E "s#^REPO=.*#REPO=$url#" "$env" > "$tmp" && chmod --reference="$env" "$tmp" && mv "$tmp" "$env"
  if [ -d "$d/app/.git" ]; then
    git -C "$d/app" remote set-url origin "$url"
    git -C "$d/app" fetch -q --tags origin || { echo "$s: switched, but its checkout cannot fetch"; rc=1; continue; }
  fi
  echo "$s: deploys from $url"
done
exit $rc
