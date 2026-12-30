#!/usr/bin/env python3
"""
The Profullstack shared <head> tags (@profullstack/headers) at the dev2 edge.

    headers_map.py print                 the nginx map for the live template, to stdout
    headers_map.py hosts                 every exact host the template has tags for
    headers_map.py install [--quiet]     on dev2, as root: write the map, `nginx -t`, reload nginx
                                         when it changed; a map nginx refuses is put back

@profullstack/headers ships its tags as data (template.json on jsDelivr): a set is a few
<meta>/<link> tags plus the hosts that carry them. An app can render them itself; this is the
other way in, for every site dev2 serves, with no change to any app:

  /etc/nginx/conf.d/profullstack-headers.conf      map $host $profullstack_head_tags { ... }
  an nginx vhost (dev2-site vhost)                  location = / { ... sub_filter '</head>' '$profullstack_head_tags</head>'; }
  a Caddy site (dev2-edge)                          GET / goes through an nginx server on the loopback
                                                    that does the same sub_filter

dev2-site and dev2-edge import this file to render; installed as
/usr/local/sbin/profullstack-headers-map with an hourly timer, it keeps the map current, so a new
tag for hosts the edge already routes is one npm publish. A NEW host also needs its route:
`dev2-site vhost <site>` or `dev2-edge reload`.

The template is remote data and ends up inside an nginx string, so sanitize_tag rebuilds every
tag from the same allowlist as the package's src/render.js: only inert meta/link forms, and only
values from a character set with no quote, `$`, backslash, `<`, `>` or `&`. Keep the two in step.
"""
import json
import os
import re
import subprocess
import sys
import urllib.request

TEMPLATE_URL = "https://cdn.jsdelivr.net/npm/@profullstack/headers@latest/template.json"
RENDERER = 1
MAP_CONF = "/etc/nginx/conf.d/profullstack-headers.conf"
MAP_VAR = "$profullstack_head_tags"
HEADER = ("# managed by cli-tools/dev2/headers_map.py from the @profullstack/headers template: do not hand-edit.\n"
          "# /usr/local/sbin/profullstack-headers-map install (hourly timer) rewrites it when the template changes.\n")

VALUE_RE = re.compile(r"[A-Za-z0-9 _.,:;=+/@~?%#()*!|-]*")
META_NAME_RE = re.compile(r"[A-Za-z][A-Za-z0-9:._-]{0,63}")
HOST_RE = re.compile(r"(\*|(\*\.)?[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+)")
META_REFUSED = {
    "robots", "googlebot", "bingbot", "slurp", "referrer", "viewport", "description", "keywords", "author",
    "theme-color", "color-scheme", "generator", "application-name", "charset", "supported-color-schemes",
    "apple-itunes-app", "apple-mobile-web-app-capable", "format-detection", "darkreader-lock",
}
PROPERTY_REFUSED_RE = re.compile(r"(og|twitter|article|book|profile|video|music):", re.I)
LINK_RELS = {"me", "author", "publisher", "webmention", "pingback"}


class TemplateError(Exception):
    pass


def _value(v, limit):
    if not isinstance(v, str):
        return None
    s = v.strip()
    return s if s and len(s) <= limit and VALUE_RE.fullmatch(s) else None


def sanitize_tag(t):
    """(tag, [(attr, value), ...]) rebuilt from the allowlist, or None when the tag may not render."""
    if not isinstance(t, dict):
        return None
    if t.get("tag") == "meta":
        key = "name" if isinstance(t.get("name"), str) else "property" if isinstance(t.get("property"), str) else None
        if not key or (t.get("name") is not None and t.get("property") is not None):
            return None
        name = t[key].strip()
        if not META_NAME_RE.fullmatch(name):
            return None
        if key == "name" and name.lower() in META_REFUSED:
            return None
        if key == "property" and PROPERTY_REFUSED_RE.match(name):
            return None
        content = _value(t.get("content"), 512)
        return ("meta", [(key, name), ("content", content)]) if content else None
    if t.get("tag") == "link":
        rel = t["rel"].strip().lower() if isinstance(t.get("rel"), str) else ""
        href = _value(t.get("href"), 512)
        if rel not in LINK_RELS or not href or not re.match(r"https://[a-z0-9.-]+(/|$)", href, re.I):
            return None
        attrs = [("rel", rel), ("href", href)]
        for k in ("type", "title"):
            if t.get(k) is None:
                continue
            v = _value(t[k], 120)
            if not v:
                return None
            attrs.append((k, v))
        return ("link", attrs)
    return None


def render_tag(tag):
    return "<" + tag[0] + "".join(f' {k}="{v}"' for k, v in tag[1]) + ">"


def host_matches(pattern, host):
    """Same rule as the package: "*" is every host, "*.x" every name below x, else an exact name."""
    p = pattern.strip().lower() if isinstance(pattern, str) else ""
    if not HOST_RE.fullmatch(p):
        return False
    if p == "*":
        return True
    if p.startswith("*."):
        return host.endswith(p[1:]) and len(host) > len(p) - 1
    return p == host


def usable(t):
    return isinstance(t, dict) and isinstance(t.get("sets"), list) and int(t.get("renderer") or 1) <= RENDERER


def load_template(src=None):
    """The template: a file path or URL in `src` / $PROFULLSTACK_HEADERS_TEMPLATE, else @latest on
    the CDN. Raises TemplateError rather than hand back something that would render no tags: a
    render without the template would quietly take every site's tags away."""
    src = src or os.environ.get("PROFULLSTACK_HEADERS_TEMPLATE") or TEMPLATE_URL
    try:
        if re.match(r"https?://", src):
            req = urllib.request.Request(src, headers={"accept": "application/json", "user-agent": "profullstack-headers-map"})
            with urllib.request.urlopen(req, timeout=20) as r:
                t = json.loads(r.read().decode())
        else:
            with open(src) as f:
                t = json.load(f)
    except Exception as e:  # network, file, JSON: all the same to the caller
        raise TemplateError(f"cannot read the @profullstack/headers template from {src}: {e}\n"
                            "  (PROFULLSTACK_HEADERS_TEMPLATE=<file or URL> reads it from somewhere else)")
    if not usable(t):
        raise TemplateError(f"{src} is not a template this renderer ({RENDERER}) can draw")
    return t


def _patterns(template):
    out = []
    for s in template["sets"]:
        if not isinstance(s, dict) or not isinstance(s.get("hosts"), list) or not isinstance(s.get("tags"), list):
            continue
        for p in s["hosts"]:
            p = p.strip().lower() if isinstance(p, str) else ""
            if HOST_RE.fullmatch(p) and p not in out:
                out.append(p)
    return out


def tags_html(template, host):
    """The HTML for one hostname: every set whose hosts cover it, in template order, each tag once."""
    out = []
    for s in template["sets"]:
        if not isinstance(s, dict) or not isinstance(s.get("hosts"), list) or not isinstance(s.get("tags"), list):
            continue
        if not any(host_matches(p, host) for p in s["hosts"]):
            continue
        for raw in s["tags"]:
            tag = sanitize_tag(raw)
            html = render_tag(tag) if tag else None
            if html and html not in out:
                out.append(html)
    return "".join(out)


def host_tags(template):
    """{map key: html} for every host pattern the template names. A "*.x" key gets what a name
    below x gets, "*" (nginx's `default`) what an unlisted name gets."""
    out = {}
    for p in _patterns(template):
        probe = "x.invalid" if p == "*" else "a" + p[1:] if p.startswith("*.") else p
        html = tags_html(template, probe)
        if html:
            out[p] = html
    return out


def edge_hosts(template):
    """The exact hosts with tags: the names the edge routes through its head injection."""
    return sorted(h for h in host_tags(template) if "*" not in h)


def nginx_map(template):
    """conf.d/profullstack-headers.conf: $profullstack_head_tags is the host's tags, '' for a host
    without any. Single-quoted nginx strings: sanitize_tag admits no quote, `$` or backslash."""
    tags = host_tags(template)
    for html in tags.values():  # belt and braces: nothing an nginx string could trip over
        if re.search(r"['$\\\n]", html):
            raise TemplateError(f"refusing to write {html!r} into an nginx string")
    width = max([len(h) for h in tags] + [8])
    rows = [f"    {h:<{width}} '{tags[h]}';" for h in sorted(tags) if h != "*"]
    return (HEADER + f"# template version {template.get('version', '?')}: {len(rows)} hosts\n"
            + "map $host " + MAP_VAR + " {\n    hostnames;\n"
            + f"    {'default':<{width}} '{tags.get('*', '')}';\n"
            + "\n".join(rows) + ("\n" if rows else "") + "}\n")


def install(quiet=False, conf=MAP_CONF):
    """On the box, as root. Never leaves nginx with a map it refuses, and never writes a map when
    the template cannot be read (the old one stays)."""
    say = (lambda m: None) if quiet else (lambda m: print(m, flush=True))
    template = load_template()
    body = nginx_map(template)
    try:
        with open(conf) as f:
            old = f.read()
    except FileNotFoundError:
        old = None
    if old == body:
        say(f"{conf}: up to date")
        return 0
    tmp = conf + ".tmp"
    with open(tmp, "w") as f:
        f.write(body)
    os.chmod(tmp, 0o644)
    os.replace(tmp, conf)
    t = subprocess.run(["nginx", "-t", "-q"], capture_output=True, text=True)
    if t.returncode != 0:
        if old is None:
            os.remove(conf)
        else:
            with open(tmp, "w") as f:
                f.write(old)
            os.chmod(tmp, 0o644)
            os.replace(tmp, conf)
        print(f"nginx -t refused the new map; the previous one is back:\n{t.stderr}", file=sys.stderr)
        return 1
    subprocess.run(["systemctl", "reload", "nginx"], check=True)
    print(f"{conf}: updated ({len(host_tags(template))} host patterns), nginx reloaded", flush=True)
    return 0


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    try:
        if cmd == "print":
            sys.stdout.write(nginx_map(load_template()))
        elif cmd == "hosts":
            print("\n".join(edge_hosts(load_template())))
        elif cmd == "install":
            return install(quiet="--quiet" in argv[2:])
        else:
            print(__doc__.strip(), file=sys.stderr)
            return 2
    except TemplateError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
