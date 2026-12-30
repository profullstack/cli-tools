#!/usr/bin/env bash
# deploy-poll.sh with gh, git and docker stubbed: which sites a merge deploys,
# which it holds and why, and that a pass starts no more than its limit.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
home="$tmp/home"; www="$tmp/www"; state="$tmp/state"
mkdir -p "$home/.local/bin" "$www" "$state"
new=$(printf 'b%.0s' $(seq 40)); old=$(printf 'a%.0s' $(seq 40))

site() { # name repo-slug deployed-sha [extra deploy.env line]
  mkdir -p "$www/$1"
  printf 'REPO=https://github.com/%s.git\n%s\n' "$2" "${4:-}" > "$www/$1/deploy.env"
  printf 'DEPLOYED_SHA=%s\n' "$3" > "$www/$1/.deploy-state"
  printf '#!/bin/sh\necho "$1" > "%s/%s.deployed"\n' "$tmp" "$1" > "$www/$1/deploy-app.sh"
  chmod +x "$www/$1/deploy-app.sh"
}
site priv     acme/priv     "$old"
site pub      acme/pub      "$old"
site pubact   acme/pubact   "$old"
site stopped  acme/stopped  "$old"
site img      acme/img      "$old" "IMAGE_REPO=reg.example/img"
site imgok    acme/imgok    "$old" "IMAGE_REPO=reg.example/imgok"
site cur      acme/cur      "$new"

# The script puts ~/.local/bin first on PATH, so the stubs live there.
cat > "$home/.local/bin/gh" <<MOCK
#!/usr/bin/env bash
case "\$1 \$2" in
  "repo list") echo acme/priv ;;
  "api repos/acme/pubact/actions/runs?head_sha=$new&per_page=30") echo 1 ;;
  api\ *) echo 0 ;;
  *) echo "unexpected gh \$*" >&2; exit 1 ;;
esac
MOCK
cat > "$home/.local/bin/git" <<MOCK
#!/usr/bin/env bash
[ "\$1" = ls-remote ] || { echo "unexpected git \$*" >&2; exit 1; }
printf '%s\tHEAD\n' $new
MOCK
cat > "$home/.local/bin/docker" <<MOCK
#!/usr/bin/env bash
case "\$1 \$2" in
  "ps --format") for s in priv pub pubact img imgok cur; do echo "$www/\$s"; done ;;
  "image inspect") [ "\$3" = "reg.example/imgok:$new" ] ;;
  *) echo "unexpected docker \$*" >&2; exit 1 ;;
esac
MOCK
chmod +x "$home/.local/bin/"*

run() { env HOME="$home" PATH="/usr/bin:/bin" WWW="$www" STATE_DIR="$state" DEPLOY_POLL_OWNERS=acme bash "$root/deploy-poll.sh" "$@"; }

dry=$(run --dry-run | sort)
want=$(sort <<EOF2
would deploy imgok acme/imgok aaaaaaaa -> bbbbbbbb
would deploy priv acme/priv aaaaaaaa -> bbbbbbbb
would deploy pub acme/pub aaaaaaaa -> bbbbbbbb
would hold img acme/img aaaaaaaa -> bbbbbbbb: needs image reg.example/img:bbbbbbbb
would hold pubact acme/pubact aaaaaaaa -> bbbbbbbb: left to GitHub Actions
would hold stopped acme/stopped aaaaaaaa -> bbbbbbbb: stopped, left alone
EOF2
)
[ "$dry" = "$want" ] || { echo "FAIL: dry run"; diff <(echo "$want") <(echo "$dry") || true; exit 1; }

status=$(run --status)
check() { grep -qE "^$1 +aaaaaaaa +bbbbbbbb +$2\$" <<<"$status" || { echo "FAIL: status of $1"; echo "$status"; exit 1; }; }
check pub "behind"
check priv "behind"
check stopped "behind \(stopped, left alone\)"
check pubact "behind \(left to GitHub Actions\)"
check img "behind \(needs image reg.example/img:bbbbbbbb\)"
grep -qE "^cur +bbbbbbbb +bbbbbbbb +current$" <<<"$status" || { echo "FAIL: status of cur"; exit 1; }
[ -z "$(ls "$tmp"/*.deployed 2>/dev/null)" ] || { echo "FAIL: a read-only mode deployed something"; exit 1; }

# A pass starts no more than its limit; the next pass takes what is left.
deployed() { ls "$tmp"/*.deployed 2>/dev/null | wc -l; }
settle() { for _ in $(seq 1 50); do [ "$(deployed)" -ge "$1" ] && return 0; sleep 0.1; done; return 1; }
DEPLOY_POLL_MAX_START=1 run
settle 1 || { echo "FAIL: nothing deployed on the first pass"; exit 1; }
sleep 0.5
[ "$(deployed)" = 1 ] || { echo "FAIL: first pass started $(deployed), limit was 1"; exit 1; }
[ "$(cat "$tmp"/*.deployed)" = "$new" ] || { echo "FAIL: deployed the wrong commit"; exit 1; }
# The stub does not write .deploy-state, so mark what the first pass did as deployed.
for f in "$tmp"/*.deployed; do s=$(basename "$f" .deployed); printf 'DEPLOYED_SHA=%s\n' "$new" > "$www/$s/.deploy-state"; done
run
settle 3 || { echo "FAIL: second pass did not deploy the rest ($(deployed) of 3)"; exit 1; }
for s in stopped pubact img cur; do [ ! -e "$tmp/$s.deployed" ] || { echo "FAIL: $s was deployed"; exit 1; }; done
echo "PASS: every merge deploys, except stopped stacks, missing prebuilt images and commits GitHub Actions has in hand"
