#!/usr/bin/env python3
"""Deploy-on-merge for backends on c0mpute apps (deploy-poll and friends cover websites).

  apps-auto-deploy                   one pass (cron): deploys at most one app
  apps-auto-deploy --status          live, tip and what is held
  apps-auto-deploy --deploy <app>    deploy the tip now, also when it is already live
  apps-auto-deploy --retry <app>     forget the failure of the current tip

An app is deployed from the machine it was first deployed from: that one holds its owner
key and its secrets. The commit is pushed there from the repo c0mpute-git-sync keeps, built,
and deployed with the settings of the app's last record (hosts, state, domains, env), so a
merge can never move an app, drop its state or open it to other holders. Env values a merge
changes in c0mpute.toml are applied. Then the new version must be the healthy primary, or
the previous image is deployed again and the commit is left alone.

Only apps whose running image was compared with their repo are listed. Before adding one:
its image must hold exactly the files of the tip, and `docker build .` must be all it needs.
"""
import fcntl, json, os, re, shlex, subprocess, sys, time, tomllib
HOME = os.path.expanduser("~")
HUB = os.environ.get("C0GIT_CACHE_DIR", HOME + "/.cache/c0mpute-git-mirror")
ST = os.environ.get("STATE_DIR", HOME + "/.local/state/apps-auto-deploy")
GATEWAY = "https://gateway.c0mpute.com"
V2, SEED, HERE = "vienna2", "seed.vienna", ""
# app: (machine that owns it, repo, directory in the repo)
APPS = {
    "agentic-crm": (V2, "profullstack/agentic-crm", ""),
    "png2svg": (V2, "profullstack/png2svg.sh", ""),
    "pit-usenet": (V2, "profullstack/pit-usenet", ""),
    "coursepack": (V2, "moshcoder/pit.world", "apps/coursepack"),
    "propman": (V2, "moshcoder/pit.world", "apps/propman"),
    "wardrobe": (V2, "moshcoder/pit.world", "apps/wardrobe"),
    "feature-agent": (SEED, "profullstack/feature.agent", ""),
    "svg-agent": (SEED, "profullstack/svg.agent", ""),
    "ghost-writer": (SEED, "profullstack/ghost.writer", ""),
    "web-critic": (SEED, "profullstack/web.critic", ""),
    "autoinfluencer": (HERE, "profullstack/autoinfluencer", "app"),
    "dbml-db": (HERE, "profullstack/dbml.db", ""),
    "mums-flower": (HERE, "profullstack/mums.flower", ""),
}
PATHS = 'export PATH="$HOME/.local/bin:$HOME/.c0mpute/bin:/usr/local/bin:$PATH" C0MPUTE_NO_AUTO_UPDATE=1; '


def run(cmd, timeout=120, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, **kw)


def on(host, script, timeout=120):
    script = PATHS + script
    return run(["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=20",
                "-o", "LogLevel=ERROR", host, "bash -c " + shlex.quote(script)] if host else ["bash", "-c", script], timeout)


def git(repo, *a):
    return run(["git", "-C", f"{HUB}/{repo}.git", *a]).stdout.strip()


def tip(repo, sub):
    """The last commit that touched this app."""
    return git(repo, "log", "-1", "--format=%H", "HEAD", *(["--", sub] if sub else []))


def toml_app(repo, sha, sub):
    try:
        return tomllib.loads(git(repo, "show", f"{sha}:{sub + '/' if sub else ''}c0mpute.toml")).get("app", {})
    except tomllib.TOMLDecodeError:
        return {}


def toml_env(repo, sha, sub):
    return {k: str(v) for k, v in toml_app(repo, sha, sub).get("env", {}).items()}


def record(host, app):
    out = on(host, f"cat ~/.local/share/c0mpute/apps/owner/{app}.json")
    return json.loads(out.stdout)["record"]  # the secrets in this file are never printed or kept


def flags(r, env, toml):
    """toml: the [app] the CLI reads in the same directory; it adds its domains and hosts to these flags."""
    f = ["--name", r["name"], "--port", r["port"], "--health", r["health_path"], "--memory-mb", r["memory_mb"],
         "--cpus", r["millicpus"] / 1000, "--replicas", r["replicas"], "--key", "auto"]
    if r.get("state_path"):
        f += ["--state", r["state_path"], "--snapshot-secs", r["snapshot_secs"]]
    for d in sorted(set(r.get("domains") or []) - set(toml.get("domains") or [])):
        f += ["--domain", d]
    for h in sorted(set(r.get("hosts") or []) - set(toml.get("hosts") or [])):
        f += ["--host", h]
    for k, v in env.items():
        f += ["--env", f"{k}={v}"]
    return shlex.join(map(str, f))


KEEP = ("app_id", "owner", "port", "state_path", "hosts", "domains", "replicas", "memory_mb")
HOLDERS = (V2, SEED, HERE, "stor1")  # where an older image may still be


def healthy(app_id, seq, minutes):
    """True once the primary runs this version and the gateway answers."""
    end = time.time() + minutes * 60
    while time.time() < end:
        try:
            apps = json.loads(on(HERE, f"c0mpute apps ls --json --gateway {GATEWAY} 2>/dev/null").stdout)["apps"]
            a = next(a for a in apps if a["app_id"] == app_id)
            if any(h["role"] == "primary" and h["seq"] == seq and h["healthy"] for h in a["holder_states"]):
                return True
        except (StopIteration, ValueError, KeyError, subprocess.TimeoutExpired):
            pass
        time.sleep(20)
    return False


def has_image(host, tag):
    return on(host, f"docker image inspect {shlex.quote(tag)} >/dev/null 2>&1").returncode == 0


def fetch_image(host, tag):
    """The image to go back to has to be on the deploying machine before anything changes."""
    if has_image(host, tag):
        return True
    for h in HOLDERS:
        if h == host or not has_image(h, tag):
            continue
        side = lambda x, c: f"ssh -T -o BatchMode=yes -o LogLevel=ERROR {x} {shlex.quote(c)}" if x else c  # noqa: E731
        run(["bash", "-o", "pipefail", "-c", side(h, f"docker save {tag} | gzip -1") + " | " + side(host, "gunzip | docker load")], 1800)
        if has_image(host, tag):
            return True
    return False


def deploy(app, log):
    host, repo, sub = APPS[app]
    sha, old = tip(repo, sub), record(host, app)
    live = read(app, "live")
    env = dict(old.get("env") or {})
    before, toml = toml_env(repo, live, sub) if live else {}, toml_app(repo, sha, sub)
    env.update({k: v for k, v in toml_env(repo, sha, sub).items() if before.get(k) != v or k not in env})
    bare, work = f".cache/deploy-src/{repo}.git", f"scratch/apps-auto-deploy/{app}"
    log(f"deploy {sha} on {host or 'this box'}")
    if not fetch_image(host, old["image"]["tag"]):
        log(f"held: {old['image']['tag']} is on none of our machines, so there is nothing to go back to"); return False
    r = on(host, f"cd; [ -d {bare} ] || git init -q --bare {bare}")
    dest = f"{host}:{bare}" if host else f"{HOME}/{bare}"
    p = run(["git", "-C", f"{HUB}/{repo}.git", "push", "-q", "--force", dest, f"{sha}:refs/heads/deploy-{app}"], 300)
    if r.returncode or p.returncode:
        log("could not send the commit: " + (r.stderr + p.stderr)[-300:]); return None
    r = on(host, f"cd; rm -rf {work}; mkdir -p {work} && git --git-dir={bare} archive {sha} {shlex.quote(sub) if sub else ''} | tar -xf - -C {work}"
                 f" && cd {work}/{sub} && c0mpute apps deploy . {flags(old, env, toml)} --wait-secs 900 2>&1 | grep -v -e DEBUG -e INFO -e WARN -e ERROR | tail -25", 3600)
    log(r.stdout[-2500:] + r.stderr[-500:])
    new = record(host, app)
    if new["seq"] == old["seq"]:
        log("no new version was made"); return False
    same = lambda a, b: set(a or []) == set(b or []) if isinstance(a or b, list) else a == b  # noqa: E731
    moved = [k for k in KEEP if not same(new.get(k), old.get(k))]
    if not moved and healthy(new["app_id"], new["seq"], 25):
        on(host, f"rm -rf ~/{work}")
        return True
    log(f"changed by the deploy: {moved}" if moved else "the new version did not become the healthy primary")
    log("putting the previous image back")
    r = on(host, f"cd ~/{work}/{sub} && c0mpute apps deploy . --image {shlex.quote(old['image']['tag'])} {flags(old, old.get('env') or {}, toml)} --wait-secs 900 2>&1 | grep -v -e DEBUG -e INFO -e WARN -e ERROR | tail -8", 3600)
    log(r.stdout[-1200:])
    return False


def read(app, what):
    try:
        return open(f"{ST}/{app}.{what}").read().strip()
    except FileNotFoundError:
        return ""


def write(app, what, v):
    with open(f"{ST}/{app}.{what}", "w") as f:
        f.write(v + "\n")


def main():
    os.makedirs(ST, exist_ok=True)
    mode, name = (sys.argv[1:] + ["", ""])[:2]
    if mode not in ("", "--status", "--deploy", "--retry", "--baseline") or (mode in ("--deploy", "--retry", "--baseline") and name not in APPS):
        sys.exit(__doc__)
    if mode == "--retry":
        write(name, "failed", ""); return
    if mode == "--baseline":  # the tip was checked to be what runs
        write(name, "live", tip(*APPS[name][1:])); return
    if mode != "--status":
        lock = open(ST + "/.lock", "w")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if mode: sys.exit("another pass is running")
            return
    for app, (host, repo, sub) in APPS.items():
        if mode == "--deploy" and app != name:
            continue
        t, live = tip(repo, sub), read(app, "live")
        why = "no commit found" if not t else "no baseline (see --help)" if not live else "current" if t == live else \
            "failed (waiting for a new commit or --retry)" if read(app, "failed") == t else ""
        if mode == "--status":
            print(f"{app:16} {live[:8]:8} {t[:8]} {why or 'behind'}"); continue
        if why and not (mode == "--deploy" and t and live):
            continue

        def log(m):
            with open(f"{ST}/{app}.log", "a") as f:
                f.write(time.strftime("%FT%TZ ", time.gmtime()) + m.rstrip() + "\n")
        try:
            ok = deploy(app, log)
        except Exception as e:  # noqa: BLE001
            log(f"stopped: {type(e).__name__}"); ok = False
        with open(ST + "/run.log", "a") as f:
            f.write(f"{time.strftime('%FT%TZ', time.gmtime())} {app} {t[:8]} {'live' if ok else 'FAILED' if ok is False else 'not sent, will retry'}\n")
        if ok:
            write(app, "live", t); write(app, "failed", "")
        elif ok is False:
            write(app, "failed", t)
            on(HERE, f"command -v alert >/dev/null && alert --key apps-auto-deploy-{app} --every 24h 'Deploy of {app} failed; the old version was put back. Log: {ST}/{app}.log'")
        if mode:
            sys.exit(0 if ok else 1)
        break  # one a pass


main()
