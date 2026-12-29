#!/usr/bin/env bash
# What c0mpute-git-mirror.sh decides to push, with gh and c0mpute stubbed: no
# network, no vault, nothing pushed.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/state/repos"
key=$(printf 'a%.0s' $(seq 64))
sha1=$(printf '1%.0s' $(seq 40))
sha2=$(printf '2%.0s' $(seq 40))

# gh api graphql ... --jq ...  ->  the rows the script's jq would produce.
cat > "$tmp/bin/gh" <<MOCK
#!/usr/bin/env bash
row() { local IFS=\$'\t'; printf '%s\n' "\$*"; }
row acme plain       public  false false false 100     main   $sha1
row acme Site.Name_x private false false false 100     master $sha1
row acme pushed      public  false false false 100     main   $sha1
row acme moved       public  false false false 100     main   $sha2
row acme native      public  false false false 100     main   $sha1
row acme huge        public  false false false 2097152 main   $sha1
row acme nothing     public  false false true  0
MOCK
cat > "$tmp/bin/c0mpute" <<MOCK
#!/usr/bin/env bash
case "\$1 \$2" in
  "git key") echo $key ;;
  "git ls") printf 'c0mpute://%s/native\n  copies 3/3  1 KiB\nc0mpute://%s/plain\n' $key "\$(printf 'b%.0s' \$(seq 64))" ;;
  *) echo "unexpected c0mpute \$*" >&2; exit 1 ;;
esac
MOCK
chmod +x "$tmp/bin/gh" "$tmp/bin/c0mpute"
printf 'pushed\t%s\t2026-01-01T00:00:00Z\tok\n' "$sha1" > "$tmp/state/repos/acme__pushed.tsv"
printf 'moved\t%s\t2026-01-01T00:00:00Z\tok\n' "$sha1" > "$tmp/state/repos/acme__moved.tsv"

run() {
  # The script puts ~/.local/bin and /usr/local/bin first, so name the stubs.
  env GH_BIN="$tmp/bin/gh" C0MPUTE_BIN="$tmp/bin/c0mpute" HOME="$tmp" C0GIT_OWNERS=acme C0GIT_STATE_DIR="$tmp/state" \
    C0GIT_CACHE_DIR="$tmp/cache" C0GIT_SRC="$tmp/src" bash "$root/c0mpute-git-mirror.sh" "$@"
}

dry=$(run --dry-run)
want="would push acme/plain (public)  -> 11111111 as plain
would push acme/Site.Name_x (private)  -> 11111111 as site-name-x
would push acme/moved (public) 11111111 -> 22222222 as moved"
[ "$dry" = "$want" ] || { echo "FAIL: dry run"; diff <(echo "$want") <(echo "$dry") || true; exit 1; }

status=$(run --status)
check() { grep -qE "^acme/$1 +$2 +$3 +[0-9a-f-]+ +$4\$" <<<"$status" || { echo "FAIL: status of $1"; echo "$status"; exit 1; }; }
check plain plain public behind
check Site.Name_x site-name-x private behind
check pushed pushed public current
check moved moved public behind
check native native public "already on c0mpute git, not ours to push"
check huge huge public "too big \(2048 MiB\)"
check nothing nothing public empty

# A repo of the same name under another owner's key is not ours: plain is pushed.
one=$(run --dry-run plain)
[ "$one" = "would push acme/plain (public)  -> 11111111 as plain" ] || { echo "FAIL: repo filter"; echo "$one"; exit 1; }

# Nothing was cloned, nothing written beyond the two state files we planted.
[ ! -e "$tmp/cache/acme" ] && [ "$(find "$tmp/state/repos" -type f | wc -l)" = 2 ] ||
  { echo "FAIL: a read-only mode wrote something"; exit 1; }
echo "PASS: mirror picks changed repos, maps names, and leaves native, oversized and empty repos alone"
