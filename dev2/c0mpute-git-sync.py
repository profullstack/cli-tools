#!/usr/bin/env python3
"""c0mpute git is where our code lives; GitHub is a mirror of it.

For every repo of ours this keeps three things on the same commit of the default
branch, only ever fast-forward:

  c0mpute git   the source: c0mpute://<this machine's key>/<name>
  the hub       a bare repo on this box, fed from c0mpute git; deploys and CI read
                it, so neither waits on the network, on GitHub or on a busy gateway
  GitHub        the mirror, pushed from the hub

Until everybody pushes to c0mpute, a commit that lands on GitHub first (a merged
pull request) is carried the other way, then deployed from c0mpute like any other.

  c0mpute-git-sync                 one pass over every repo (cron: every 10 minutes)
  c0mpute-git-sync --sites         only the repos deployed on this box (cron: every 2)
  c0mpute-git-sync <repo> ...      only these
  c0mpute-git-sync --status        one line per repo, from the last pass
  c0mpute-git-sync --dry-run       say what a pass would push
  c0mpute-git-sync --hub <repo>    print the path of its bare repo
  c0mpute-git-sync --accept c0mpute|github <repo>
                                   history was rewritten there on purpose: take it.
                                   The other side is not forced; do that by hand.

What it will not do by itself:
  - rewrite history anywhere. A branch that moved to something other than a
    descendant of what was last seen there is reported as `rewritten` and left,
    because pushing the old commits back could bring back something that was
    removed on purpose.
  - merge. Two sides with different commits are reported as `diverged`; deploys
    follow c0mpute.
  - touch repos that were on c0mpute git first and are pushed from their own
    checkouts (Tavi apps), unless named in <state>/adopt.
  - take repos over C0GIT_MAX_MB (102400, 100 GB), or start a copy that would leave
    this disk under C0GIT_MIN_FREE_GB (30): `needs-disk` until there is room.
    c0mpute itself refuses repos over C0GIT_C0_LIMIT_MB (1024) today; those stay on
    GitHub as `over-c0mpute-limit`, untouched, until it takes larger ones.

Private repos are sealed with this machine's c0mpute identity; its password is read
from the logicsrc vault at run time and only passed in the environment.
"""
import fcntl, glob, json, os, re, shutil, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor

HOME = os.path.expanduser("~")
E = os.environ.get
os.environ["PATH"] = ":".join([f"{HOME}/.local/bin", f"{HOME}/.c0mpute/bin", f"{HOME}/.local/share/c0mpute/git/bin",
                               f"{HOME}/.local/share/mise/shims", "/usr/local/bin", E("PATH", "/usr/bin:/bin")])
os.environ["GIT_TERMINAL_PROMPT"] = "0"
# The helper waits for EVERY gateway it is given before it answers a read, so one overloaded
# node makes all reads slow (seed.vienna, 2026-12-30). Reads ask this box's own node and
# inference.vienna; a push goes to the first that takes it, the public gateway last. Whatever
# answers, the helper checks the owner's signature.
READ_FROM = {"C0MPUTE_GIT_GATEWAY": E("C0GIT_READ_FROM", "http://127.0.0.1:7777,http://100.116.140.122:7777")}
PUSH_TO = {"C0MPUTE_GIT_GATEWAY": E("C0GIT_PUSH_TO", "http://100.116.140.122:7777,https://gateway.c0mpute.com")}
OWNERS = E("C0GIT_OWNERS", "profullstack,moshcoder,InfernetProtocol,LogicSRC,h4kr,HuskoMoney,skatespotinc,avenasea").split(",")
STATE = E("C0GIT_SYNC_STATE", f"{HOME}/.local/state/c0mpute-git-sync")
MIRROR_STATE = E("C0GIT_STATE_DIR", f"{HOME}/.local/state/c0mpute-git-mirror")
HUB = E("C0GIT_CACHE_DIR", f"{HOME}/.cache/c0mpute-git-mirror")
SRC = E("C0GIT_SRC", f"{HOME}/src")
WWW = E("WWW", "/home/anthony/www")
MAX_MB = int(E("C0GIT_MAX_MB", "102400"))
C0_LIMIT_MB = int(E("C0GIT_C0_LIMIT_MB", "1024"))  # MAX_REPO_BYTES in c0mpute: a gateway holds a push whole
MIN_FREE_GB = int(E("C0GIT_MIN_FREE_GB", "30"))
PUSH_TIMEOUT = int(E("C0GIT_PUSH_TIMEOUT", "600"))
JOBS = int(E("C0GIT_JOBS", "6"))
GITHUB = E("C0GIT_GITHUB", "https://github.com")  # tests point it at a directory
C0_URL = E("C0GIT_C0_URL", "")                    # likewise; default c0mpute://<key>
PW_VAULT = E("C0GIT_PW_VAULT", "profullstack c0mpute-dm prod").split()
PW_KEY = E("C0GIT_PW_KEY", "C0MPUTE_DM_PASSWORD_DEV2")
os.makedirs(f"{STATE}/repos", exist_ok=True)


def log(line):
    with open(f"{STATE}/sync.log", "a") as f:
        f.write(time.strftime("%FT%TZ ", time.gmtime()) + line + "\n")


def run(args, timeout=120, env=None, cwd=None):
    try:
        p = subprocess.run(args, capture_output=True, text=True, timeout=timeout, cwd=cwd, env={**os.environ, **(env or {})})
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return 124, "", "timed out"


def cname_of(owner, name):
    """1-59 of a-z, 0-9 and '-'. The first owner keeps bare names; others are prefixed."""
    n = name if owner == OWNERS[0] else f"{owner}-{name}"
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9-]+", "-", n.lower())).strip("-")[:59].rstrip("-")


_key = _pw = None


def c0_base():
    global _key
    if C0_URL:
        return C0_URL
    if _key is None:
        m = re.search(r"^[0-9a-f]{64}$", run(["c0mpute", "git", "key"])[1], re.M)
        if not m:
            sys.exit("c0mpute git key gave no key")
        _key = m.group(0)
    return f"c0mpute://{_key}"


def password():
    global _pw
    if _pw is None:
        _pw = E("C0MPUTE_DM_PASSWORD", "")
        if not _pw:
            for line in run(["logicsrc", "teams", "export", *PW_VAULT, "--out", "-", "--yes", "-s", PW_KEY])[1].splitlines():
                cell = line.split(",")
                if len(cell) > 5 and cell[4].strip('"') == PW_KEY:
                    _pw = cell[5].strip('"')
    return _pw


def github_list():
    """Every repo of ours with its tip. GitHub down: the last good list, without tips."""
    cache = f"{STATE}/github.json"
    q = """query($owner:String!,$endCursor:String){repositoryOwner(login:$owner){repositories(first:100,after:$endCursor,ownerAffiliations:OWNER){
      pageInfo{hasNextPage endCursor} nodes{name isPrivate isArchived isEmpty diskUsage defaultBranchRef{name target{oid}}}}}}"""
    if E("C0GIT_LIST"):
        return json.load(open(E("C0GIT_LIST"))), True
    out = []
    for owner in OWNERS:
        for attempt in range(3):  # the API now and then answers an HTML error page
            rc, text, _ = run(["gh", "api", "graphql", "--paginate", "-f", f"owner={owner}", "-f", f"query={q}",
                               "--jq", ".data.repositoryOwner.repositories.nodes[]"])
            if rc == 0:
                break
            time.sleep(5 * (attempt + 1))
        else:
            log("GitHub repo list failed; going on with c0mpute alone")
            old = json.load(open(cache)) if os.path.exists(cache) else []
            return [{**r, "gh": None} for r in old], False
        for line in text.splitlines():
            r = json.loads(line)
            ref = r["defaultBranchRef"] or {}
            out.append({"owner": owner, "name": r["name"], "private": r["isPrivate"], "archived": r["isArchived"], "empty": r["isEmpty"] or not ref,
                        "mb": (r["diskUsage"] or 0) // 1024, "branch": ref.get("name"), "gh": (ref.get("target") or {}).get("oid")})
    json.dump(out, open(cache + ".new", "w"))
    os.replace(cache + ".new", cache)
    return out, True


class Repo:
    def __init__(self, r):
        self.__dict__.update(r)
        self.id = f"{self.owner}/{self.name}"
        self.cname = cname_of(self.owner, self.name)
        self.dir = f"{HUB}/{self.owner}/{self.name}.git"
        self.file = f"{STATE}/repos/{self.owner}__{self.name}.json"
        try:
            self.seen = json.load(open(self.file))
        except (OSError, ValueError):
            self.seen = {}
        self.env = {"C0MPUTE_DM_PASSWORD": password()} if self.private else {}

    def git(self, *a, timeout=120, env=None):
        return run(["git", "-C", self.dir, *a], timeout, env)

    def save(self, state, **kw):
        self.seen.update(state=state, at=time.strftime("%FT%TZ", time.gmtime()), cname=self.cname, private=self.private, **kw)
        with open(self.file + ".new", "w") as f:
            json.dump(self.seen, f)
        os.replace(self.file + ".new", self.file)
        return state

    def is_anc(self, a, b):
        return self.git("merge-base", "--is-ancestor", a, b)[0] == 0

    def has(self, oid):
        return self.git("cat-file", "-e", f"{oid}^{{commit}}")[0] == 0

    def ensure_hub(self):
        if not os.path.isdir(self.dir):
            os.makedirs(os.path.dirname(self.dir), exist_ok=True)
            ref = [f"--reference-if-able={p}" for p in (f"{SRC}/{self.owner}/{self.name}",) if os.path.isdir(p + "/.git")]
            for url in (f"{c0_base()}/{self.cname}", f"{GITHUB}/{self.id}.git"):
                if run(["git", "clone", "-q", "--bare", "--single-branch", "--branch", self.branch, *ref, "--dissociate", url, self.dir], 1800, self.env)[0] == 0:
                    break
                subprocess.run(["rm", "-rf", "--", self.dir + "/"]) if self.dir.startswith(HUB + "/") and self.dir.endswith(".git") else None
            else:
                return False
        self.git("remote", "remove", "origin")
        for name, url in (("github", f"{GITHUB}/{self.id}.git"), ("c0mpute", f"{c0_base()}/{self.cname}")):
            if self.git("remote", "set-url", name, url)[0]:
                self.git("remote", "add", name, url)
        # The hub push must not start an [app] deploy or [ci] run of its own; and the
        # sites' partial clones fetch missing blobs from here.
        for k, v in (("c0mpute.deploy", "false"), ("c0mpute.ci", "false"), ("uploadpack.allowFilter", "true"),
                     ("uploadpack.allowAnySHA1InWant", "true"), *(() if self.private else (("c0mpute.public", "true"),))):
            self.git("config", k, v)
        self.git("symbolic-ref", "HEAD", f"refs/heads/{self.branch}")
        return True

    def fetch(self, remote):
        return self.git("fetch", "-q", "--no-tags", remote, f"+refs/heads/{self.branch}:refs/remotes/{remote}/{self.branch}",
                        "refs/tags/*:refs/tags/*", timeout=600, env={**self.env, **READ_FROM})[0] == 0 or \
               self.git("fetch", "-q", "--no-tags", remote, f"+refs/heads/{self.branch}:refs/remotes/{remote}/{self.branch}", timeout=600, env={**self.env, **READ_FROM})[0] == 0

    def push(self, remote, oid):
        rc, _, err = self.git("push", remote, f"{oid}:refs/heads/{self.branch}", timeout=PUSH_TIMEOUT, env={**self.env, **PUSH_TO})
        if rc == 0:  # a tag that moved is that tag's problem, not the branch's
            self.git("push", "-q", remote, "--tags", timeout=PUSH_TIMEOUT, env={**self.env, **PUSH_TO})
            return ""
        lines = [l for l in err.splitlines() if l.strip() and "tracing initialised" not in l and " INFO " not in l]
        return " | ".join(lines[-3:])[:300] or f"exit {rc}"

    def sync(self, dry=False):
        if self.mb > C0_LIMIT_MB:
            return self.save("over-c0mpute-limit")
        # Twice the size: the push packs a second copy before it leaves.
        if not os.path.isdir(self.dir) and (shutil.disk_usage(HUB).free >> 20) - 2 * self.mb < MIN_FREE_GB * 1024:
            return self.save("needs-disk", need_gb=2 * self.mb // 1024 + 1)
        if not self.ensure_hub():
            return self.save("no-clone")
        ref = f"refs/heads/{self.branch}"
        hub = self.git("rev-parse", "--verify", "-q", ref + "^{commit}")[1].strip()
        rc, out, _ = self.git("ls-remote", "c0mpute", ref, timeout=30, env={**self.env, **READ_FROM})
        c0 = out.split("\t")[0].strip() if rc == 0 else ""
        gh = self.gh or ""
        if hub and c0 == hub and gh in ("", hub):
            return self.save("ok" if gh else "ok-github-unknown", c0=c0, **({"gh": gh} if gh else {}))
        for remote, tip in (("c0mpute", c0), ("github", gh)):
            if tip and not self.has(tip) and not (self.fetch(remote) and self.has(tip)):
                log(f"{self.id}: cannot fetch {tip[:8]} from {remote}")
                return self.save(f"unfetchable-{remote}")
        last = self.seen
        # GitHub went somewhere that does not contain what it had.
        if gh and last.get("gh") and gh != last["gh"] and self.has(last["gh"]) and not self.is_anc(last["gh"], gh):
            log(f"{self.id}: REWRITTEN on GitHub ({last['gh'][:8]} -> {gh[:8]}); nothing pushed")
            return self.save("rewritten-github")
        # c0mpute the same; an older commit there is a gateway that lags or lost the
        # newest version, which pushing again repairs.
        if c0 and last.get("c0") and c0 != last["c0"] and self.has(last["c0"]) and not self.is_anc(last["c0"], c0) and not self.is_anc(c0, last["c0"]):
            log(f"{self.id}: REWRITTEN on c0mpute ({last['c0'][:8]} -> {c0[:8]}); nothing pushed")
            return self.save("rewritten-c0mpute")
        tips = [t for t in dict.fromkeys((c0, gh, hub)) if t]
        tip = next((t for t in tips if all(self.is_anc(o, t) for o in tips)), None)
        if tip is None:
            log(f"{self.id}: DIVERGED c0mpute {c0[:8]} github {gh[:8]} hub {hub[:8]}; deploys follow c0mpute")
            if c0 and not dry and (not hub or self.is_anc(hub, c0)):
                self.git("update-ref", ref, c0)
            return self.save("diverged")
        if dry:
            for side, have in (("c0mpute", c0), ("github", gh)):
                if have != tip and not (side == "github" and not gh):
                    print(f"would push {self.id} {have[:8] or '-'} -> {tip[:8]} to {side}")
            return "dry"
        # First, because a busy gateway can hold a push for minutes and must not hold up a
        # deploy (2026-12-30: 10 merges waited on one). Being ahead then, every pass tries
        # the push again until c0mpute has it.
        self.git("update-ref", ref, tip)
        if c0 != tip:
            err = self.push("c0mpute", tip)
            if err:
                log(f"{self.id}: push to c0mpute failed, will retry: {err}")
                return self.save("c0mpute-push-failed", **({"gh": gh} if gh else {}))
            log(f"{self.id}: {tip[:8]} -> c0mpute")
        self.save("ok", c0=tip)
        if gh and gh != tip and not self.archived:
            err = self.push("github", tip)
            if err:
                log(f"{self.id}: push to the GitHub mirror failed: {err}")
                return self.save("github-push-failed")
            log(f"{self.id}: {tip[:8]} -> GitHub")
        return self.save("ok", **({"gh": tip} if gh else {}))


def on_network():
    key = c0_base().rsplit("/", 1)[-1]
    return set(re.findall(rf"^c0mpute://{key}/([a-z0-9-]+)$", run(["c0mpute", "git", "ls"])[1], re.M)) if not C0_URL else set()


def site_repos():
    out = set()
    for f in glob.glob(f"{WWW}/*/deploy.env"):
        for m in re.finditer(r"^REPO=[\"']?([^\"'\n]*)", open(f).read(), re.M):
            u = m.group(1)
            p = u[len(HUB) + 1:] if u.startswith(HUB + "/") else re.sub(r"^(git@[^:]+:|https://github\.com/)", "", u)
            out.add(re.sub(r"\.git$", "", p).lower())
    return out


def main(argv):
    flags = [a for a in argv if a.startswith("-")]
    names = [a for a in argv if not a.startswith("-")]
    if "-h" in flags or "--help" in flags:
        print(__doc__)
        return 0
    if set(flags) - {"--sites", "--status", "--dry-run", "--hub", "--accept"}:
        print("unknown option; see --help", file=sys.stderr)
        return 2
    if "--status" in flags:
        for f in sorted(glob.glob(f"{STATE}/repos/*.json")):
            s = json.load(open(f))
            n = os.path.basename(f)[:-5].replace("__", "/", 1)
            if not names or n in names or n.split("/")[1] in names:
                print(f"{n:44} c0mpute {(s.get('c0') or '-')[:8]:8} github {(s.get('gh') or '-')[:8]:8} {s['state']:22} {s['at']}")
        return 0
    side = names.pop(0) if "--accept" in flags and names else None
    scope = "sites" if "--sites" in flags else "all" if not names else None
    if scope and "--dry-run" not in flags:
        lock = open(f"{STATE}/.{scope}.lock", "w")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return 0
    listed, _ = github_list()
    if names:
        want = {n.lower() for n in names}
        listed = [r for r in listed if r["name"].lower() in want or f"{r['owner']}/{r['name']}".lower() in want]
    elif scope == "sites":
        want = site_repos()
        listed = [r for r in listed if f"{r['owner']}/{r['name']}".lower() in want]
    if "--hub" in flags:
        for r in listed:
            print(f"{HUB}/{r['owner']}/{r['name']}.git")
        return 0 if listed else 1
    adopt = set(open(f"{STATE}/adopt").read().split()) if os.path.exists(f"{STATE}/adopt") else set()
    theirs = None
    todo = []
    for r in listed:
        if r["empty"] or not r["branch"] or r["mb"] > MAX_MB:
            continue
        # A hub repo here means we put it there, also when its first push was cut short.
        known = os.path.isdir(f"{HUB}/{r['owner']}/{r['name']}.git") or os.path.exists(f"{STATE}/repos/{r['owner']}__{r['name']}.json") or os.path.exists(f"{MIRROR_STATE}/repos/{r['owner']}__{r['name']}.tsv")
        if not known and f"{r['owner']}/{r['name']}" not in adopt:
            theirs = on_network() if theirs is None else theirs
            if cname_of(r["owner"], r["name"]) in theirs:
                continue
        todo.append(r)
    if any(r["private"] for r in todo) and not password():
        log("no identity password: private repos skipped")
        todo = [r for r in todo if not r["private"]]
    c0_base()

    def one(r):
        repo = Repo(r)
        # One process per repo: the two crons and a hand-run may meet.
        with open(repo.file + ".lock", "w") as lk:
            try:
                fcntl.flock(lk, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                return "busy"
            repo = Repo(r)
            if side:
                repo.seen.pop({"c0mpute": "c0", "github": "gh"}[side], None)
                repo.fetch(side)
                tip = repo.git("rev-parse", f"refs/remotes/{side}/{repo.branch}")[1].strip()
                repo.git("update-ref", f"refs/heads/{repo.branch}", tip)
                return repo.save(f"accepted-{side}")
            try:
                return repo.sync("--dry-run" in flags)
            except Exception as e:  # one broken repo must not stop the others
                log(f"{repo.id}: {type(e).__name__}: {e}")
                return repo.save("error")

    with ThreadPoolExecutor(JOBS) as pool:
        states = list(pool.map(one, todo))
    bad = {}
    for r, s in zip(todo, states):
        if s not in ("ok", "dry", "busy", "ok-github-unknown") and not s.startswith("accepted"):
            bad.setdefault(s, []).append(r["name"])
    print(f"{len(states)} repos, {sum(map(len, bad.values()))} need a look" + "".join(f"\n  {k}: {' '.join(v)}" for k, v in bad.items()))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
