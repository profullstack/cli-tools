#!/usr/bin/env python3
"""
The CrawlProof stats tag for our sites that do not carry one, added at the dev2 edge.

    stats_tags.py plan                  which hosts get the tag and why the others do not (changes nothing)
    stats_tags.py sync [--yes]          bring the box in line with the plan (cron, hourly); without --yes, a dry run
    stats_tags.py vhosts [--yes] HOST.. put the injection into the live nginx vhosts that serve these hosts
    stats_tags.py off                   stop adding tags anywhere: one file emptied, one nginx reload

A project on crawlproof.com is tracked from the moment it exists, but nothing is counted until its
pages load stats.js. Here that needs no change to the app: nginx puts
  <script data-site="<project id>" data-via="edge" src="https://crawlproof.com/stats.js" async></script>
before </head> of every HTML page of the host, and lets crawlproof.com through the page's
Content-Security-Policy (script-src and connect-src), which would otherwise block it.

  /etc/nginx/conf.d/zz-crawlproof-stats.conf   maps by $host: the tag, the upstream, the policy
  an nginx vhost                                its `location /` does the sub_filter (patch_vhost; sync puts it in)
  a Caddy site                                  imports /etc/caddy/stats.d/<site>.caddy*, which sends the listed
                                                hosts' HTML requests through an nginx server in that conf (:8463)

Everything is keyed on $host, so a host that is not listed is proxied exactly as before. An app that
starts shipping its own tag drops off the list at the next sync. A page that cannot be read keeps
whatever it had.
"""
import concurrent.futures
import importlib.machinery
import importlib.util
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.realpath(__file__))
SPEC = os.path.join(HERE, "stats-tags.json")
CONF = "/etc/nginx/conf.d/zz-crawlproof-stats.conf"
CADDY_DIR = "/etc/caddy/stats.d"
VHOSTS = "/etc/nginx/sites-enabled"
TAG_VAR, AE_VAR, CSP_VAR, UP_VAR = "$crawlproof_stats_tag", "$crawlproof_stats_ae", "$crawlproof_stats_csp", "$crawlproof_stats_upstream"
HOST_RE = re.compile(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+")
ID_RE = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
ORIGIN = "https://crawlproof.com"
PORT = 8463
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"


def tag(project):
    assert ID_RE.fullmatch(project), project
    # data-via only tells our tag from an app's own for the same project.
    return f'<script data-site="{project}" data-via="edge" src="{ORIGIN}/stats.js" async></script>'


# ---------------------------------------------------------------- rendering

CSP_LINES = (f"        proxy_hide_header Content-Security-Policy;\n"
             f"        add_header Content-Security-Policy {CSP_VAR} always;\n")


def render_conf(tags, upstreams):
    """tags: {host: project id}; upstreams: {host: addr} for the hosts Caddy serves."""
    for h in list(tags) + list(upstreams):
        assert HOST_RE.fullmatch(h), h
    for a in upstreams.values():
        assert re.fullmatch(r"[0-9.]+:\d+", a), a
    row = lambda d: "".join(f"    {h} {d[h]};\n" for h in sorted(d))
    csp = "$upstream_http_content_security_policy"
    o = ORIGIN
    return f"""# managed by cli-tools/dev2/stats_tags.py: do not hand-edit, `stats_tags.py sync` rewrites it.
# {len(tags)} hosts get the CrawlProof stats tag here because their own pages have none.
map $host {TAG_VAR} {{
    default '';
{row({h: f"'{tag(p)}'" for h, p in tags.items()})}}}
map $host {UP_VAR} {{
    default '';
{row(upstreams)}}}
# sub_filter cannot read gzip: ask for a plain page, only where there is a tag to add.
map "{TAG_VAR}|$http_accept" {AE_VAR} {{
    default $http_accept_encoding;
    "~^<script.*[|].*text/html" '';
}}
# The page's policy with {o} allowed to load and to be reported to. No directive of its own
# means default-src applies, so the new directive starts from that.
map {csp} $crawlproof_stats_csp1 {{
    default {csp};
    "~^(?<cs_a>(.*[; ])?script-src )(?<cs_b>.*)$" "${{cs_a}}{o} ${{cs_b}}";
    "~^(?<cs_c>(.*[; ])?default-src (?<cs_d>[^;]*))(?<cs_e>.*)$" "${{cs_c}}; script-src ${{cs_d}} {o}${{cs_e}}";
}}
map $crawlproof_stats_csp1 $crawlproof_stats_csp2 {{
    default $crawlproof_stats_csp1;
    "~^(?<cs_f>(.*[; ])?connect-src )(?<cs_g>.*)$" "${{cs_f}}{o} ${{cs_g}}";
    "~^(?<cs_h>(.*[; ])?default-src (?<cs_i>[^;]*))(?<cs_j>.*)$" "${{cs_h}}; connect-src ${{cs_i}} {o}${{cs_j}}";
}}
map {TAG_VAR} {CSP_VAR} {{
    default $crawlproof_stats_csp2;
    '' {csp};
}}

# Between Caddy and a site's upstream, for the HTML pages of the hosts above. The same proxying as
# head_inject's server (dev2-edge render_head_inject), whose tags it also adds: Caddy sends a page
# to one of the two, never both.
server {{
    listen 127.0.0.1:{PORT};
    server_name _;
    access_log off;
    underscores_in_headers on;
    ignore_invalid_headers off;
    large_client_header_buffers 8 64k;
    gzip on;
    gzip_proxied any;
    gzip_vary on;
    gzip_types text/plain application/json;

    location / {{
        if ({UP_VAR} = "") {{ return 421; }}
        proxy_pass http://{UP_VAR};
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header Connection "";
        proxy_set_header Accept-Encoding "";
        proxy_redirect off;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_buffer_size 64k;
        proxy_buffers 8 64k;
        proxy_busy_buffers_size 128k;
        proxy_connect_timeout 5s;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
        proxy_pass_header Server;
        proxy_pass_header Date;
        proxy_ignore_headers X-Accel-Redirect X-Accel-Expires X-Accel-Limit-Rate X-Accel-Buffering X-Accel-Charset;
        sub_filter '</head>' '$profullstack_head_tags{TAG_VAR}</head>';
        sub_filter_once on;
        sub_filter_last_modified on;
{CSP_LINES}    }}
}}
"""


MARK = "        # stats_tags: the CrawlProof stats tag, for hosts dev2/stats_tags.py lists.\n"
LOCATION = re.compile(r"    location (?:= )?/[^\s{]* \{\n(?:        [^\n]*\n|\n)*?    \}\n")
# nginx drops a server block's headers in a location that sets any of its own: never add the first.
INHERITED = re.compile(r"(?m)^    (?:add_header|proxy_set_header|proxy_hide_header) ")
OWN = re.compile(r"sub_filter|Accept-Encoding|add_header|proxy_hide_header")


def patch_vhost(conf):
    """The vhost with the injection in each proxied https `location /` and head_inject page. Applying
    it twice changes nothing. A location with filters or headers of its own is left alone, and so is a
    server whose locations inherit headers from it."""
    def loc(m):
        b = m.group(0)
        if MARK in b or "proxy_pass " not in b:
            return b
        head = "$profullstack_head_tags</head>"
        if head in b:
            b = b.replace(head, f"$profullstack_head_tags{TAG_VAR}</head>")
            return b[:-len("    }\n")] + MARK + CSP_LINES + "    }\n"
        if not b.startswith("    location / {") or OWN.search(b):
            return b
        return (b[:-len("    }\n")] + MARK + f"        proxy_set_header Accept-Encoding {AE_VAR};\n"
                f"        sub_filter '</head>' '{TAG_VAR}</head>';\n        sub_filter_once on;\n"
                "        sub_filter_last_modified on;\n" + CSP_LINES + "    }\n")
    return "".join(LOCATION.sub(loc, p) if re.search(r"\n    listen [^;]*\bssl\b", p) and not INHERITED.search(p) else p
                   for p in re.split(r"(?m)^(?=server \{)", conf))


def vhost_hosts(conf):
    """(names, names whose https `location /` has the injection) of one vhost file."""
    names, done = set(), set()
    for p in re.split(r"(?m)^(?=server \{)", conf):
        m = re.search(r"\n    server_name ([^;]+);", p)
        if not (m and re.search(r"\n    listen [^;]*\bssl\b", p)):
            continue
        names |= set(m.group(1).split())
        root = next((b for b in LOCATION.findall(p) if b.startswith("    location / {")), "")
        if MARK in root:
            done |= set(m.group(1).split())
    return names, done


def caddy_key(site):
    return site["hosts"][0].replace("*", "_")


def caddy_import(site):
    """The line dev2-edge puts in a site's block. The `*` makes a missing file nothing, not an error."""
    return f"\timport {CADDY_DIR}/{caddy_key(site)}.caddy*"


def caddy_snippet(hosts, mounted, port):
    out = ["# managed by cli-tools/dev2/stats_tags.py", "@cp_stats {", "\tmethod GET HEAD", "\thost " + " ".join(sorted(hosts)),
           "\theader Accept *text/html*", "\tnot header Upgrade *"]
    if mounted:
        out.append("\tnot path " + " ".join(f"{m} {m}/*" for m in sorted(mounted)))
    return "\n".join(out + ["}", "handle @cp_stats {", f"\timport edge_proxy {port}", "}"]) + "\n"


# ----------------------------------------------------------------- planning

def load_edge():
    loader = importlib.machinery.SourceFileLoader("dev2_edge", os.path.join(HERE, "dev2-edge"))
    mod = importlib.util.module_from_spec(importlib.util.spec_from_loader("dev2_edge", loader))
    loader.exec_module(mod)
    return mod


def caddy_sites(edge, s, hosts):
    """{host: (site, upstream)} for the hosts a Caddy site proxies."""
    out = {}
    for h in hosts:
        site = next((x for x in s["sites"] if h in x["hosts"]), None) or \
            next((x for x in s["sites"] if any("*" in p and edge.caddy_host_covers(p, h) for p in x["hosts"])), None)
        if site and "proxy" in site:
            out[h] = (site, f"127.0.0.1:{int(site['static_cache']['port'])}" if site.get("static_cache") else edge.upstream(site))
    return out


def projects(owner):
    """[(host, project id)]: one per host, a whole-site project before one for a page, oldest first."""
    assert ID_RE.fullmatch(owner)
    sql = ("select id, url from projects where owner_id = '%s' and tracker_enabled and status = 'active' "
           "and kind is distinct from 'fleet' order by created_at, id" % owner)
    r = subprocess.run(["docker", "exec", "supabase-db", "psql", "-U", "postgres", "-d", "postgres", "-AtF", "\t", "-c", sql],
                       capture_output=True, text=True, check=True)
    return pick_hosts(l.split("\t") for l in r.stdout.splitlines() if l)


def pick_hosts(rows):
    best = {}
    for pid, url in rows:
        m = re.fullmatch(r"https?://([^/?#:]+)(/[^?#]*)?.*", url.strip().lower())
        if not m or not HOST_RE.fullmatch(m.group(1)) or not ID_RE.fullmatch(pid):
            continue
        rank = 0 if (m.group(2) or "/") == "/" else 1
        if m.group(1) not in best or rank < best[m.group(1)][0]:
            best[m.group(1)] = (rank, pid)
    return {h: p for h, (_, p) in best.items()}


def judge(host, pid, status, final, headers, body):
    """(True, "") to add the tag, (False, why) not to, (None, why) when the page says nothing."""
    if status in (0, 402, 403, 429) or status >= 500:
        return None, f"answered {status}"
    if re.sub(r"^https?://([^/:?#]+).*", r"\1", final) != host:
        return False, f"goes to {final[:60]}"
    if status != 200 or "</head>" not in body:
        return False, f"no page ({status})"
    # Ours, as rendered now or before 2027-01-02 (data-feedback). An app's own tag has neither mark.
    ours = re.escape(tag(pid)).replace('data\\-via="edge"', '(?:data-via="edge"|data-feedback="off")')
    rest = re.sub(ours, "", body)
    if "crawlproof.com/stats.js" in rest or "crawlproof.com\\/stats.js" in rest:
        return False, "has its own tag"
    if pid in rest:  # added by a script of the app's: its id is in the page, the tag is not
        return False, "loads its own tag"
    if "'strict-dynamic'" in headers.lower():
        return False, "strict-dynamic policy: only the app can add a script"
    if re.search(r"<meta[^>]+http-equiv=.?content-security-policy[^>]+script-src(?![^>]*crawlproof\.com)", body, re.I):
        return False, "policy in the page itself"
    return True, ""


def probe(host):
    r = subprocess.run(["curl", "-sSL", "--max-redirs", "4", "-m", "20", "-A", UA, "-H", "accept: text/html", "-H", "accept-language: en",
                        "-D", "/dev/stderr", "-w", "\n@@%{http_code} %{url_effective}", f"https://{host}/"], capture_output=True)
    body, _, m = r.stdout.decode("utf8", "replace").rpartition("\n@@")
    code, _, final = m.partition(" ")
    return int(code or 0), final, r.stderr.decode("utf8", "replace"), body


def current(path=CONF):
    """What the box does now: {host: project id}."""
    try:
        with open(path) as f:
            return dict(re.findall(r"^    (\S+) '<script data-site=\"([0-9a-f-]+)\"", f.read(), re.M))
    except FileNotFoundError:
        return {}


def read_vhosts():
    """{file: text} of the enabled vhosts (root-only files, so through sudo)."""
    names = subprocess.run(["sudo", "-n", "ls", VHOSTS], capture_output=True, text=True, check=True).stdout.split()
    return {n: subprocess.run(["sudo", "-n", "cat", f"{VHOSTS}/{n}"], capture_output=True, text=True, check=True).stdout for n in names}


def plan(log=print, patch=False):
    with open(SPEC) as f:
        spec = json.load(f)
    edge = load_edge()
    s = edge.spec()
    want = {h: p for h, p in projects(spec["owner"]).items() if h not in spec["exclude"]}
    if len(want) < 50:
        sys.exit(f"stats_tags: only {len(want)} tracked hosts came back, not trusting that")
    caddy = caddy_sites(edge, s, want)
    def scan():
        pairs = [vhost_hosts(text) for text in read_vhosts().values()]
        return set().union(*(n for n, _ in pairs)), set().union(*(d for _, d in pairs))
    names, ready = scan()
    here = [h for h in want if h in caddy or h in names]
    now, tags, said = current(), {}, {}
    with concurrent.futures.ThreadPoolExecutor(8) as ex:
        for h, got in zip(here, ex.map(probe, here)):
            yes, why = judge(h, want[h], *got)
            if yes is None:
                yes = now.get(h) == want[h]
                why = f"{why}: {'kept' if yes else 'left alone'}"
            said[h] = (yes, why)
    need = [h for h in here if said[h][0] and h not in caddy and h not in ready]
    if need and patch:  # only the vhosts of hosts that get a tag: new ones, and ones re-rendered since
        if vhosts(need, True):
            sys.exit(1)
        ready = scan()[1]
    for h in here:
        yes, why = said[h]
        if yes and h not in caddy and h not in ready:
            yes, why = not patch, "its vhost has to be patched first" if not patch else "its vhost could not be patched"
        if yes:
            tags[h] = want[h]
        log(f"{'TAG ' if yes else '  - '} {h}{'  ' + why if why else ''}")
    for h in sorted(set(want) - set(here)):
        log(f"  ? {h}  not served by this box")
    snippets = {}
    for h in tags:
        if h in caddy:
            site = caddy[h][0]
            mounted = {m.rstrip("*").rstrip("/") for m in list(site.get("proxy_paths") or {}) + list(site.get("app_paths") or {})}
            if site.get("app_paths"):
                mounted.add("/a")
            e = snippets.setdefault(caddy_key(site), ([], {m for m in mounted if m}))
            e[0].append(h)
    return tags, {h: caddy[h][1] for h in tags if h in caddy}, {k: caddy_snippet(hs, m, PORT) for k, (hs, m) in snippets.items()}


# ---------------------------------------------------------------- the box

INSTALL = r"""
set -eu
new=$1 conf=/etc/nginx/conf.d/zz-crawlproof-stats.conf dir=/etc/caddy/stats.d
bak=$(mktemp -d /var/backups/stats-tags.XXXXXX)
[ -e $conf ] && cp -p $conf "$bak/conf"
mkdir -p $dir; cp -a $dir "$bak/stats.d"
back() { if [ -e "$bak/conf" ]; then cp -p "$bak/conf" $conf; else rm -f $conf; fi
         rm -rf $dir; cp -a "$bak/stats.d" $dir; echo "stats_tags: $1; everything put back" >&2; exit 1; }
install -m 644 "$new/conf" $conf
nginx -t -q || back "nginx -t refused the maps"
systemctl reload nginx; sleep 1
rm -f $dir/*.caddy
for f in "$new"/caddy/*.caddy; do [ -e "$f" ] && install -m 644 "$f" $dir/; done
chmod 755 $dir
if ! diff -rq "$bak/stats.d" $dir >/dev/null; then
  runuser -u caddy -- caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >"$bak/validate" 2>&1 || { tail -5 "$bak/validate" >&2; back "caddy refused the routes"; }
  systemctl reload caddy || { back "caddy did not reload"; }
fi
ls -dt /var/backups/stats-tags.* | tail -n +15 | xargs -r rm -rf
"""


def sync(yes):
    import shutil
    import tempfile
    # The vhosts use variables the conf defines: on a first run it has to be there, empty, before them.
    if yes and not os.path.exists(CONF) and off():
        return 1
    tags, ups, snippets = plan(patch=yes)
    body = render_conf(tags, ups)
    now = current()
    print(f"{len(tags)} hosts tagged here; added {sorted(set(tags) - set(now))}, dropped {sorted(set(now) - set(tags))}")
    live = {}
    if os.path.isdir(CADDY_DIR):
        for n in os.listdir(CADDY_DIR):
            with open(os.path.join(CADDY_DIR, n)) as f:
                live[n] = f.read()
    try:
        with open(CONF) as f:
            same = f.read() == body
    except FileNotFoundError:
        same = False
    if same and live == {f"{k}.caddy": v for k, v in snippets.items()}:
        print("up to date")
        return 0
    if not yes:
        print("dry run: --yes installs it")
        return 0
    tmp = tempfile.mkdtemp(dir=os.path.expanduser("~/.cache"))
    try:
        os.makedirs(f"{tmp}/caddy")
        with open(f"{tmp}/conf", "w") as f:
            f.write(body)
        for k, v in snippets.items():
            with open(f"{tmp}/caddy/{k}.caddy", "w") as f:
                f.write(v)
        return subprocess.run(["sudo", "-n", "bash", "-c", INSTALL, "stats-tags", tmp]).returncode
    finally:
        shutil.rmtree(tmp)


def off():
    import tempfile
    with tempfile.TemporaryDirectory(dir=os.path.expanduser("~/.cache")) as tmp:
        os.makedirs(f"{tmp}/caddy")
        with open(f"{tmp}/conf", "w") as f:
            f.write(render_conf({}, {}))
        return subprocess.run(["sudo", "-n", "bash", "-c", INSTALL, "stats-tags", tmp]).returncode


def vhosts(hosts, yes):
    import tempfile
    todo = {}
    for n, text in read_vhosts().items():
        names, ready = vhost_hosts(text)
        if names & set(hosts) - ready:
            new = patch_vhost(text)
            if names & set(hosts) - vhost_hosts(new)[1]:
                print(f"{n}: its `location /` has filters or headers of its own, not patched")
            if new != text:
                todo[n] = new
    print("to patch:", ", ".join(sorted(todo)) or "none")
    if not todo or not yes:
        return 0
    with tempfile.TemporaryDirectory(dir=os.path.expanduser("~/.cache")) as tmp:
        for n, text in todo.items():
            with open(f"{tmp}/{n}", "w") as f:
                f.write(text)
        return subprocess.run(["sudo", "-n", "bash", "-c", r"""
set -eu
bak=$(mktemp -d /var/backups/stats-vhosts.XXXXXX)
for f in "$1"/*; do t=$(readlink -f "/etc/nginx/sites-enabled/${f##*/}"); cp -p "$t" "$bak/${f##*/}"; cat "$f" >"$t"; done
if ! nginx -t -q; then for f in "$bak"/*; do cat "$f" >"$(readlink -f "/etc/nginx/sites-enabled/${f##*/}")"; done; echo "nginx refused them: all put back" >&2; exit 1; fi
systemctl reload nginx; echo "patched; the old files are in $bak"
""", "stats-vhosts", tmp]).returncode


def main(argv):
    cmd, rest = (argv[1] if len(argv) > 1 else ""), argv[2:]
    yes = "--yes" in rest
    if cmd == "plan":
        plan()
    elif cmd == "sync":
        return sync(yes)
    elif cmd == "vhosts":
        return vhosts([h for h in rest if not h.startswith("-")], yes)
    elif cmd == "off":
        return off()
    else:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
