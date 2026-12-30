#!/usr/bin/env python3
"""Run CI on c0mpute for every new commit on a default branch. No GitHub Actions.

Reads the bare repos c0mpute-git-sync keeps. When a repo's tip moved since the last
pass, its checks run with `c0mpute ci run` on our own builder, and the result goes on
the commit as the status `c0mpute/ci` (GitHub is only where it is shown).

  c0mpute-ci-tips              one pass (cron: every 3 minutes; passes never overlap)
  c0mpute-ci-tips --run REPO   test that repo's tip now
  c0mpute-ci-tips --status     last result per repo

What runs, first match: the commit's own `[ci]` table in c0mpute.toml; ci.d/<repo>.toml
beside this script (or in ~/.config/c0mpute-ci); else, for a package.json, install plus
whichever of lint, typecheck, test it has.

  - A guess is not a verdict: with the third kind nothing is reported until the repo has
    passed once, so a repo whose tests need a database does not turn red over it.
  - The builder or the network failing is not the commit failing: "no bids", "no
    providers" and timeouts of the transfer are tried again, then left `unknown`.
  - A repo seen for the first time is only noted; its next commit is the first tested.
  - Only the newest commit is tested when several land during a run.
"""
import fcntl, glob, json, os, re, shutil, subprocess, sys, tempfile, time

H = os.path.expanduser("~")
os.environ["PATH"] = f"{H}/.local/bin:{H}/.c0mpute/bin:{H}/.local/share/mise/shims:/usr/local/bin:" + os.environ.get("PATH", "/usr/bin:/bin")
HUB = os.environ.get("C0GIT_CACHE_DIR", f"{H}/.cache/c0mpute-git-mirror")
SYNC = os.environ.get("C0GIT_SYNC_STATE", f"{H}/.local/state/c0mpute-git-sync")
STATE = os.environ.get("C0CI_STATE", f"{H}/.local/state/c0mpute-ci")
OVERLAYS = [f"{H}/.config/c0mpute-ci", os.path.join(os.path.dirname(os.path.realpath(__file__)), "ci.d")]
# inference.vienna. Its floor price is $0.001 a job, paid from us to us.
PEER = os.environ.get("C0CI_PEER", "/ip4/100.116.140.122/tcp/46337/p2p/12D3KooWS4GCJ6c46n3yN6vKTAmQ2Faqx1Yufvkhob6bJxgFtvuX")
PRICE = os.environ.get("C0CI_MAX_PRICE", "0.01")
TRIES = 5
INFRA = re.compile(r"no bids received|no providers|could not fetch the (input|build context|result)|fetch the result pieces|could not dial|no trusted builders|another build is using")
os.makedirs(f"{STATE}/logs", exist_ok=True)


def sh(*a, **k):
    return subprocess.run(a, capture_output=True, text=True, **k)


def load(repo):
    try:
        return json.load(open(f"{STATE}/{repo.replace('/', '__')}.json"))
    except (OSError, ValueError):
        return {}


def save(repo, s):
    p = f"{STATE}/{repo.replace('/', '__')}.json"
    json.dump(s, open(p + ".new", "w"))
    os.replace(p + ".new", p)


def guess(d):
    """Install and the checks package.json names. None when there is nothing to run."""
    try:
        pkg = json.load(open(f"{d}/package.json"))
    except (OSError, ValueError):
        return None
    have = pkg.get("scripts") or {}
    names = [n for n in ("lint", "typecheck", "type-check", "test") if n in have and "no test specified" not in have[n]]
    if not names:
        return None
    pnpm = re.match(r"pnpm@([\d.]+)", pkg.get("packageManager", ""))
    if os.path.exists(f"{d}/bun.lock") or os.path.exists(f"{d}/bun.lockb"):
        image, steps, r = "oven/bun:1", ["bun install --frozen-lockfile"], "bun run"
    elif os.path.exists(f"{d}/pnpm-lock.yaml"):
        image, steps, r = "node:24", [f"npm i -g --silent pnpm@{pnpm.group(1) if pnpm else '10'}", "pnpm install --frozen-lockfile"], "pnpm run"
    elif os.path.exists(f"{d}/package-lock.json"):
        image, steps, r = "node:24", ["npm ci"], "npm run"
    else:
        return None
    steps += [f"{r} {n}" for n in names]
    return f'[ci]\nimage = "{image}"\ntimeout_secs = 1800\nmemory_mb = 6144\n[ci.jobs.check]\nrun = {json.dumps(steps)}\n'


def github_status(repo, sha, state, text):
    sh("gh", "api", "-X", "POST", f"repos/{repo}/statuses/{sha}", "-f", f"state={state}", "-f", "context=c0mpute/ci", "-f", f"description={text[:130]}")


def test(repo, sha, s):
    name = repo.split("/")[1]
    work = tempfile.mkdtemp(prefix="ci-", dir=os.environ.get("C0CI_WORK") or f"{H}/.cache")
    try:
        if sh("git", "clone", "-q", "--shared", "--no-checkout", f"{HUB}/{repo}.git", work).returncode or sh("git", "-C", work, "checkout", "-q", "--detach", sha).returncode:
            return "unknown", "cannot check out", None
        toml = f"{work}/c0mpute.toml"
        text = open(toml).read() if os.path.exists(toml) else ""
        kind = "own"
        if not re.search(r"^\[ci(\.|\])", text, re.M):
            over = next((p for p in (f"{o}/{name}.toml" for o in OVERLAYS) if os.path.exists(p)), None)
            kind = "saved" if over else "guess"
            table = open(over).read() if over else guess(work)
            if not table:
                return "none", "nothing to run", kind
            open(toml, "w").write(text + "\n" + table)
            sh("git", "-C", work, "add", "-f", "c0mpute.toml")
        report = kind != "guess" or s.get("passed_once")
        if report:
            github_status(repo, sha, "pending", "running on our c0mpute builder")
        logf = f"{STATE}/logs/{repo.replace('/', '__')}-{sha[:8]}.log"
        for n in range(TRIES):
            with open(logf, "w") as f:
                try:
                    rc = subprocess.run(["c0mpute", "ci", "run", "--max-price", PRICE, "--peer", PEER], cwd=work, stdout=f, stderr=subprocess.STDOUT, timeout=5400).returncode
                except subprocess.TimeoutExpired:
                    rc = 124
            last = [l for l in re.sub(r"\x1b\[[0-9;]*m", "", open(logf, errors="replace").read()).splitlines() if l.startswith("FAIL ")]
            if rc == 0:
                result = ("pass", "passed")
                break
            if rc != 124 and last and not INFRA.search(" ".join(last)):
                result = ("fail", last[-1])
                break
            result = ("unknown", last[-1] if last else f"no answer (exit {rc})")
            time.sleep(15 * (n + 1))
        if report or result[0] == "pass":
            github_status(repo, sha, {"pass": "success", "fail": "failure"}.get(result[0], "error"),
                          {"pass": "passed on our c0mpute builder", "fail": "a check failed"}.get(result[0], "the builder could not be reached; not a verdict on the code"))
        return (*result, kind)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main(argv):
    if "-h" in argv or "--help" in argv:
        print(__doc__)
        return 0
    if "--status" in argv:
        for p in sorted(glob.glob(f"{STATE}/*.json")):
            s = json.load(open(p))
            if s.get("result"):
                print(f"{os.path.basename(p)[:-5].replace('__', '/', 1):44} {s['tested'][:8]} {s['result']:8} {s.get('kind') or '':6} {s.get('secs', 0):5}s {s['at']} {s['why'][:90]}")
        return 0
    one = argv[argv.index("--run") + 1] if "--run" in argv else None
    lock = open(f"{STATE}/.lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | (0 if one else fcntl.LOCK_NB))
    except OSError:
        return 0
    rc = 0
    for f in sorted(glob.glob(f"{SYNC}/repos/*.json")):
        repo = os.path.basename(f)[:-5].replace("__", "/", 1)
        if one and one not in (repo, repo.split("/")[1]):
            continue
        sha = sh("git", "-C", f"{HUB}/{repo}.git", "rev-parse", "HEAD").stdout.strip()
        s = load(repo)
        if not re.fullmatch(r"[0-9a-f]{40}", sha) or (s.get("seen") == sha and not one):
            continue
        if not s and not one:
            save(repo, {"seen": sha})
            continue
        t = time.time()
        result, why, kind = test(repo, sha, s)
        s.update(seen=sha, tested=sha, result=result, why=why, kind=kind, secs=int(time.time() - t), at=time.strftime("%FT%TZ", time.gmtime()))
        if result == "pass":
            s["passed_once"] = True
        save(repo, s)
        with open(f"{STATE}/ci.log", "a") as l:
            l.write(f"{s['at']} {repo} {sha[:8]} {result} {s['secs']}s {why}\n")
        if one:
            print(repo, sha[:8], result, f"{s['secs']}s", why)
            rc = 0 if result in ("pass", "none") else 1
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
