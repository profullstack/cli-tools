#!/usr/bin/env bash
# What site-auto-image.sh builds and what it holds, against a throwaway repo and
# mocked docker/ssh/gh: nothing is built, no box and no site is touched.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "${tmp:?}"' EXIT
site=coinpayportal.com
export HOME="$tmp/home" WWW="$tmp/www" STATE_DIR="$tmp/state"
repo="$HOME/.cache/c0mpute-git-mirror/profullstack/coinpayportal.git"
mkdir -p "$HOME/.local/bin" "$WWW/$site" "$WWW/threatcrush.com"
printf '#!/bin/sh\n[ -e "%s/image" ] && [ "$1 $2" = "image inspect" ]\n' "$tmp" >"$HOME/.local/bin/docker"
printf '#!/bin/sh\necho "$*" >>"%s/ssh.log"; exit 255\n' "$tmp" >"$HOME/.local/bin/ssh"
printf '#!/bin/sh\nexit 0\n' >"$HOME/.local/bin/gh"
chmod +x "$HOME"/.local/bin/*
g() { git -C "$repo.work" -c user.name=t -c user.email=t@example.com "$@"; }
git init -q -b master "$repo.work"; mkdir -p "$repo.work/supabase/migrations"
echo a >"$repo.work/a"; g add -A; g commit -qm one; one=$(g rev-parse HEAD)
sync() { git clone -q --bare "$repo.work" "$repo.new"; rm -rf "${repo:?}"; mv "$repo.new" "$repo"; }
sync
printf 'REPO=%s\nIMAGE_REPO=ghcr.io/example/site\n' "$repo" >"$WWW/$site/deploy.env"
echo "DEPLOYED_SHA=$one" >"$WWW/$site/.deploy-state"
want() { "$root/site-auto-image.sh" --status | grep "^$site" | grep -q -- "$1" || { echo "FAIL: wanted '$1'"; "$root/site-auto-image.sh" --status; exit 1; }; }

want current
echo b >"$repo.work/a"; g commit -qam two; sync; want 'to build'
"$root/site-auto-image.sh"                 # no box answers: not a failure
want 'failures 0  to build'
grep -q 'no build box answers' "$STATE_DIR/run.log"
two=$(g rev-parse HEAD); echo 2 >"$STATE_DIR/$site.$two.fails"; want 'held: failed twice'
"$root/site-auto-image.sh" --retry "$site" >/dev/null; want 'to build'
touch "$tmp/image"; want 'image ready'; rm "$tmp/image"
echo 'select 1;' >"$repo.work/supabase/migrations/1_x.sql"; g add -A; g commit -qm mig; sync
want 'held: apply 1_x.sql'
: >"$tmp/ssh.log"; "$root/site-auto-image.sh"; [ ! -s "$tmp/ssh.log" ] || { echo "FAIL: a held site reached a build box"; exit 1; }
"$root/site-auto-image.sh" --migrated "$site" >/dev/null; want 'to build'
g checkout -q --orphan other; g commit -qm unrelated; g branch -f master other; g checkout -q master; sync
want 'held: tip does not contain the live commit'

# c0mpute.com: held until the version it names has a public release.
site=c0mpute.com; repo="$HOME/.cache/c0mpute-git-mirror/profullstack/c0mpute.git"; mkdir -p "$WWW/$site"
git init -q -b master "$repo.work"; mkdir -p "$repo.work/apps/web/src/app/releases/latest.json"
bump() { printf '[workspace.package]\nversion = "%s"\n' "$1" >"$repo.work/Cargo.toml"; echo "const FALLBACK_VERSION = \"$1\";" >"$repo.work/apps/web/src/app/releases/latest.json/route.ts"; g add -A; g commit -qm "$1"; sync; }
bump 1.0.0
printf 'REPO=%s\nIMAGE_REPO=ghcr.io/example/c0\n' "$repo" >"$WWW/$site/deploy.env"
echo "DEPLOYED_SHA=$(g rev-parse HEAD)" >"$WWW/$site/.deploy-state"
printf '#!/bin/sh\ncase "$*" in "release view v1.0.0 "*) echo true;; "release view v1.0.2 "*) echo false;; "release view"*) exit 1;; esac\n' >"$HOME/.local/bin/gh"
echo x >"$repo.work/x"; g add -A; g commit -qm web; sync; want 'to build'
bump 1.0.1; want 'held: v1.0.1 is not released yet'   # no release
bump 1.0.2; want 'held: v1.0.2 is not released yet'   # a draft, or without the program
echo "PASS: builds a new tip; holds unapplied migrations, unreleased c0mpute versions, repeated failures and unrelated history"
