#!/usr/bin/env bash
#
# This repository's checks, on this machine: types, tests, and the credential
# gate of .github/workflows/threatcrush-scan.yml.
#
# For when GitHub will not run its workflows ("your account is locked due to a
# billing issue"), which leaves every check red with nothing tested. Run
# through gh-local-gate the result lands on the commit as a `local-gate`
# status, which gh-prs-merge accepts in place of the refused checks:
#
#   gh-local-gate -- scripts/ci-local.sh
#
# Needs pnpm, python3 and threatcrush.
set -euo pipefail
cd "$(dirname "$0")/.."

work=""
cleanup() { [ -n "$work" ] && rm -rf "$work"; }
trap cleanup EXIT
step() { printf '\n===> %s\n' "$*"; }

# Frozen: the gate must leave the tree as it found it, because the status it
# earns is about this commit.
step "pnpm install"
pnpm install --frozen-lockfile

step "pnpm typecheck"
pnpm typecheck

step "pnpm test"
pnpm test

# A credential in a file this branch changes fails the gate, and so does a
# dotenv file that is not a template. Findings elsewhere in the tree are a
# backlog and not this change's doing, as in the workflow.
step "threatcrush scan: credentials in the files this branch changes"
command -v threatcrush >/dev/null || {
  echo "threatcrush is not installed, so the scan cannot run: npm i -g @profullstack/threatcrush" >&2
  exit 1
}
mkdir -p "${XDG_CACHE_HOME:-$HOME/.cache}"
work=$(mktemp -d "${XDG_CACHE_HOME:-$HOME/.cache}/cli-tools-ci-local.XXXXXX")
git fetch -q origin master 2>/dev/null || true
base=$(git merge-base origin/master HEAD)
git diff --name-only "$base" HEAD > "$work/changed.txt"
threatcrush scan . --format sarif --output "$work/scan.sarif" >/dev/null
[ -s "$work/scan.sarif" ] || { echo "threatcrush wrote no report: nothing was scanned" >&2; exit 1; }
python3 - "$work/scan.sarif" "$work/changed.txt" <<'PY'
import json, os, re, sys

results = json.load(open(sys.argv[1]))["runs"][0]["results"]
changed = {l.strip() for l in open(sys.argv[2]) if l.strip() and os.path.isfile(l.strip())}
TEMPLATE = re.compile(r"\.(example|sample|template|dist|defaults|schema)(\.|$)", re.I)
problems = []
for path in sorted(changed):
    name = os.path.basename(path)
    if not TEMPLATE.search(name) and (name == ".env" or name.startswith(".env.") or name.endswith(".env")):
        problems.append(f"{path}: a dotenv file is committed; secrets belong in the vault")
for r in results:
    if not r.get("ruleId", "").startswith("secret-") or r.get("level") != "error":
        continue
    where = (r.get("locations") or [{}])[0].get("physicalLocation", {})
    path = os.path.normpath(where.get("artifactLocation", {}).get("uri", ""))
    if path in changed:
        problems.append(f"{path}:{where.get('region', {}).get('startLine', 1)}: {r['ruleId']}")
for line in problems:
    print(line, file=sys.stderr)
if problems:
    sys.exit(f"{len(problems)} credential finding(s) in files this branch changes: remove them AND rotate them")
print(f"no credentials in {len(changed)} changed file(s); {len(results)} finding(s) in the whole tree")
PY

step "the local gate passed"
