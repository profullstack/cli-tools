#!/usr/bin/env bash
# c0mpute-git-sync against two plain directories standing in for c0mpute git and GitHub.
set -euo pipefail
S=$(cd "$(dirname "$0")/.." && pwd)/c0mpute-git-sync.py
T=$(mktemp -d "${TMPDIR:-$HOME/.cache}/c0sync.XXXXXX"); trap 'rm -rf "${T:?}"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export C0GIT_SYNC_STATE=$T/state C0GIT_STATE_DIR=$T/none C0GIT_CACHE_DIR=$T/hub C0GIT_SRC=$T/nosrc C0GIT_GITHUB=$T/gh C0GIT_C0_URL=$T/c0 C0GIT_LIST=$T/list.json
git init -q --bare -b main "$T/gh/profullstack/a.git"; git init -q --bare -b main "$T/c0/a"; mkdir -p "$T/hub" "$T/hub2"
git init -q -b main "$T/w"; cd "$T/w"
c() { echo "$1" >> f; git add f; git commit -qm "$1"; git rev-parse HEAD; }
tip() { git -C "$1" rev-parse -q --verify refs/heads/main || true; }
list() { g=$(tip "$T/gh/profullstack/a.git"); printf '[{"owner":"profullstack","name":"a","private":false,"archived":false,"empty":false,"mb":1,"branch":"main","gh":%s}]' "${1:-\"$g\"}" > "$T/list.json"; }
go() { list "${1:-}"; python3 "$S" a >/dev/null || true; python3 "$S" --status | awk '{print $6}'; }
eq() { [ "$2" = "$3" ] && echo "ok   $1" || { echo "FAIL $1: got $2, want $3"; exit 1; }; }
hub=$T/hub/profullstack/a.git
one=$(c one); git push -q "$T/gh/profullstack/a.git" main
eq "a repo only on GitHub goes to c0mpute" "$(go)" ok; eq " tip" "$(tip "$T/c0/a")" "$one"
two=$(c two); git push -q "$T/c0/a" main
eq "a push to c0mpute" "$(go)" ok; eq " reaches the GitHub mirror" "$(tip "$T/gh/profullstack/a.git")" "$two"; eq " and the hub" "$(tip "$hub")" "$two"
three=$(c three); git push -q "$T/gh/profullstack/a.git" main
eq "a merge on GitHub" "$(go)" ok; eq " reaches c0mpute" "$(tip "$T/c0/a")" "$three"
four=$(c four); git push -q "$T/c0/a" main
eq "GitHub down" "$(go null)" ok; eq " deploys still move" "$(tip "$hub")" "$four"; eq " mirror waits" "$(tip "$T/gh/profullstack/a.git")" "$three"
eq "GitHub back" "$(go)" ok; eq " mirror catches up" "$(tip "$T/gh/profullstack/a.git")" "$four"
mv "$T/c0/a" "$T/c0/away"; five=$(c five); git push -q "$T/gh/profullstack/a.git" main
eq "c0mpute not taking pushes" "$(go)" c0mpute-push-failed; eq " deploys still move" "$(tip "$hub")" "$five"
mv "$T/c0/away" "$T/c0/a"
eq "c0mpute back" "$(go)" ok; eq " it gets the commit" "$(tip "$T/c0/a")" "$five"; four=$five
git push -qf "$T/c0/a" "$three:main"
eq "a gateway that lost the newest version" "$(go)" ok; eq " is given it again" "$(tip "$T/c0/a")" "$four"
git push -qf "$T/gh/profullstack/a.git" "$two:main"
eq "history cut on GitHub is not pushed back" "$(go)" rewritten-github; eq " GitHub stays cut" "$(tip "$T/gh/profullstack/a.git")" "$two"
git push -qf "$T/gh/profullstack/a.git" "$four:main"; go >/dev/null
git checkout -q -b x; x=$(c x); git push -q "$T/c0/a" x:main; git checkout -q main; y=$(c y); git push -q "$T/gh/profullstack/a.git" main
eq "two different commits" "$(go)" diverged; eq " deploys follow c0mpute" "$(tip "$hub")" "$x"; eq " GitHub is left" "$(tip "$T/gh/profullstack/a.git")" "$y"
C0GIT_CACHE_DIR=$T/hub2 C0GIT_MIN_FREE_GB=99999999 python3 "$S" a >/dev/null || true
eq "no room on the disk" "$(python3 "$S" --status | awk "{print \$6}")" needs-disk
echo "all passed"
