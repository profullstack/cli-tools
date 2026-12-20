#!/usr/bin/env bash
# Isolated gate-wrapper regression test; no Docker or production access.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/home/.local/bin" "$tmp/site"
# On a host with the system guard installed do not accidentally invoke it.
[ ! -x /usr/local/bin/deploy-gate ] || { echo "Run in an isolated CI/test environment"; exit 77; }
cp "$root/templates/deploy-app.sh" "$tmp/site/deploy-app.sh"
cat > "$tmp/home/.local/bin/deploy-gate" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$@"
MOCK
chmod +x "$tmp/home/.local/bin/deploy-gate"
for case in local unconfigured prebuilt invalid duplicates; do
  case "$case" in
    local) printf 'PREBUILT_MIN_FREE_GB=4\n' ;;
    unconfigured) printf 'IMAGE_REPO=ghcr.io/example/site\n' ;;
    prebuilt) printf 'IMAGE_REPO=ghcr.io/example/site\nPREBUILT_MIN_FREE_GB=4\n' ;;
    invalid) printf 'IMAGE_REPO=ghcr.io/example/site\nPREBUILT_MIN_FREE_GB=1\n' ;;
    duplicates) printf 'IMAGE_REPO=ghcr.io/example/site\nPREBUILT_MIN_FREE_GB=4\nPREBUILT_MIN_FREE_GB=5\n' ;;
  esac > "$tmp/site/deploy.env"
  out=$(env -u DEPLOY_GATED HOME="$tmp/home" bash "$tmp/site/deploy-app.sh" abc </dev/null)
  if [[ "$case" == prebuilt ]]; then
    grep -qx -- '--min-free-gb' <<< "$out"
    grep -qx '4' <<< "$out"
  else
    ! grep -qx -- '--min-free-gb' <<< "$out"
  fi
  grep -qx 'abc' <<< "$out"
done
echo "PASS: only valid, explicit prebuilt sites get a lower memory floor"
