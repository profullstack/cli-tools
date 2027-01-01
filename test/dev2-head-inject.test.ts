import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * head_inject: the @profullstack/headers <head> tags, added at the dev2 edge so no app changes.
 * dev2/headers_map.py turns the package's template into an nginx map by host; `dev2-site vhost`
 * adds an exact location to each nginx vhost, `dev2-edge` routes GET / of each Caddy name through
 * an nginx server on the loopback. These tests cover what decides whether a page gets the right
 * tags and whether everything else on the site is left alone.
 */
const DEV2 = resolve(__dirname, '../dev2');
const MAP = join(DEV2, 'headers_map.py');
const EDGE_CLI = join(DEV2, 'dev2-edge');
const SITE_CLI = join(DEV2, 'dev2-site');
const TEMPLATE = resolve(__dirname, 'fixtures/headers-template.json');
const TAG = '<meta name="example-verify" content="tok_123">';

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });
const tmp = () => (dir = mkdtempSync(join(tmpdir(), 'dev2-head-')));
const py = (args: string[], env: Record<string, string> = {}) =>
  spawnSync('python3', args, { encoding: 'utf8', env: { ...process.env, PROFULLSTACK_HEADERS_TEMPLATE: TEMPLATE, ...env } });
/** Run a snippet with one of the extension-less tools loaded as module `m`. */
const withModule = (cli: string, code: string, env: Record<string, string> = {}) =>
  py(['-c', `import importlib.machinery, importlib.util, json, sys
l = importlib.machinery.SourceFileLoader("tool", ${JSON.stringify(cli)})
m = importlib.util.module_from_spec(importlib.util.spec_from_loader("tool", l)); l.exec_module(m)
${code}`], env);

describe('headers_map.py', () => {
  it('writes one map row per host, with only the tags the allowlist lets through', () => {
    const r = py([MAP, 'print']);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('map $host $profullstack_head_tags {\n    hostnames;\n');
    expect(r.stdout).toMatch(/\n    default +'';\n/);
    expect(r.stdout).toMatch(new RegExp(`\\n    pit\\.world +'${TAG}';\\n`));
    // b1dz.com is in both sets: the second set's robots tag is refused, its link rel=me is kept.
    expect(r.stdout).toMatch(new RegExp(`\\n    b1dz\\.com +'${TAG}<link rel="me" href="https://social\\.example/@us">';\\n`));
    expect(r.stdout).toMatch(/\n    \*\.wild\.example +'<link rel="me" href="https:\/\/social\.example\/@us">';\n/);
    expect(r.stdout).not.toContain('robots');
    expect(r.stdout).toContain('# template version 0.0.0-test: 12 hosts');
  });

  it('lists the exact hosts the edge routes, not the wildcards', () => {
    const hosts = py([MAP, 'hosts']).stdout.trim().split('\n');
    expect(hosts).toContain('alt.config.pit.world');
    expect(hosts).toContain('elsewhere.example');
    expect(hosts).not.toContain('*.wild.example');
    expect(hosts).toHaveLength(11);
  });

  it('refuses what the package refuses (src/render.js sanitizeTag)', () => {
    const refused = [
      { tag: 'script', src: 'https://evil.test/x.js' },
      { tag: 'meta', 'http-equiv': 'refresh', content: '0;url=https://evil.test/' },
      { tag: 'meta', name: 'robots', content: 'noindex' },
      { tag: 'meta', name: 'Googlebot', content: 'noindex' },
      { tag: 'meta', name: 'viewport', content: 'width=1' },
      { tag: 'meta', property: 'og:image', content: 'https://evil.test/x.png' },
      { tag: 'meta', name: 'x', property: 'y', content: 'z' },
      { tag: 'meta', name: 'x', content: '' },
      { tag: 'meta', name: 'x', content: 'a"><script>' },
      { tag: 'meta', name: 'x', content: "a' ; return 302 https://evil.test" },
      { tag: 'meta', name: 'x', content: '$host' },
      { tag: 'meta', name: 'x', content: 'a\\b' },
      { tag: 'meta', name: 'x', content: 'a\nb' },
      { tag: 'meta', name: 'x', content: 'a&b' },
      { tag: 'meta', name: 'x y', content: 'z' },
      { tag: 'link', rel: 'stylesheet', href: 'https://evil.test/x.css' },
      { tag: 'link', rel: 'me', href: 'http://plain.test/' },
      { tag: 'link', rel: 'me', href: 'https://ok.test/', title: 'a"b' },
      'meta', null, 42,
    ];
    const r = withModule(MAP, `bad = json.loads(sys.argv[1])
print(json.dumps([m.sanitize_tag(t) for t in bad]))
print(m.render_tag(m.sanitize_tag({"tag": "meta", "name": "p:domain_verify", "content": "abc_DEF-123="})))
print(m.render_tag(m.sanitize_tag({"tag": "link", "rel": "ME", "href": "https://ok.test/@a", "type": "text/html"})))`.replace('sys.argv[1]', JSON.stringify(JSON.stringify(refused))));
    expect(r.status, r.stderr).toBe(0);
    const [nulls, meta, link] = r.stdout.trim().split('\n');
    expect(JSON.parse(nulls ?? '')).toEqual(refused.map(() => null));
    expect(meta).toBe('<meta name="p:domain_verify" content="abc_DEF-123=">');
    expect(link).toBe('<link rel="me" href="https://ok.test/@a" type="text/html">');
  });

  it('fails loudly without a template, instead of rendering a map with no tags', () => {
    for (const src of ['/nonexistent/template.json', resolve(__dirname, '../package.json')]) {
      const r = py([MAP, 'print'], { PROFULLSTACK_HEADERS_TEMPLATE: src });
      expect(r.status).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr).toMatch(/ERROR: .*template/);
    }
  });

  it('install keeps the previous map when nginx refuses the new one', () => {
    const d = tmp();
    const conf = join(d, 'profullstack-headers.conf');
    const bin = join(d, 'bin');
    spawnSync('mkdir', [bin]);
    const fake = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 }); };
    fake('systemctl', `echo "$@" >> ${join(d, 'systemctl.log')}`);
    const run = () => withModule(MAP, `sys.exit(m.install(conf=${JSON.stringify(conf)}))`, { PATH: `${bin}:${process.env.PATH}` });

    fake('nginx', 'exit 0');
    expect(run().status).toBe(0);
    const first = readFileSync(conf, 'utf8');
    expect(first).toContain(TAG);
    expect(readFileSync(join(d, 'systemctl.log'), 'utf8')).toBe('reload nginx\n');
    // Unchanged: no second reload.
    expect(run().stdout).toContain('up to date');
    expect(readFileSync(join(d, 'systemctl.log'), 'utf8')).toBe('reload nginx\n');

    writeFileSync(conf, '# the previous map\n');
    fake('nginx', 'echo "nginx: [emerg] no" >&2; exit 1');
    const refused = run();
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('the previous one is back');
    expect(readFileSync(conf, 'utf8')).toBe('# the previous map\n');
    expect(readFileSync(join(d, 'systemctl.log'), 'utf8')).toBe('reload nginx\n');
  });
});

describe('dev2-site vhost head_inject', () => {
  const render = (site: string) => {
    const r = withModule(SITE_CLI, `s = m.site(${JSON.stringify(site)})
print(json.dumps({"plain": m.render_vhost_plain(s)[0], "conf": m.render_vhost(s)[0]}))`);
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout) as { plain: string; conf: string };
  };
  const added = (plain: string, conf: string) => {
    const before = new Set(plain.split('\n'));
    return conf.split('\n').filter((l) => !before.has(l));
  };

  it('adds an exact location for / that proxies like the catch-all and puts the tags before </head>', () => {
    const { plain, conf } = render('b1dz.com');
    // The exact location sits right before the catch-all of the same server block.
    const start = conf.indexOf('    location = / {');
    const at = conf.indexOf('    location / {', start);
    const block = conf.slice(start, at);
    const root = conf.slice(at);
    // Every directive of the catch-all is in the exact location too, in the same order.
    const body = root.slice(root.indexOf('\n') + 1, root.indexOf('    }\n'));
    expect(body).toContain('proxy_pass http://dev2_b1dz_com_');
    expect(block).toContain(body);
    expect(block).toContain('        proxy_set_header Accept-Encoding "";\n');
    expect(block).toContain("        sub_filter '</head>' '$profullstack_head_tags</head>';\n        sub_filter_once on;\n        sub_filter_last_modified on;\n    }\n");
    // Nothing else in the vhost changes: the only new lines are that block and its two comment lines.
    const extra = added(plain, conf);
    expect(extra.filter((l) => l.trim().startsWith('#')).map((l) => l.trim().slice(0, 13))).toEqual(['# head_inject', '# Same proxyi']);
    expect(extra.filter((l) => !l.trim().startsWith('#')).every((l) => block.includes(l))).toBe(true);
    expect(plain.split('\n').every((l) => conf.includes(l))).toBe(true);
    // The port-80 server and the catch-all are not rewritten.
    expect((conf.match(/sub_filter_once on;/g) || []).length).toBe(1);
    expect((conf.match(/proxy_set_header Accept-Encoding/g) || []).length).toBe(1);
  });

  it('adds the paths head-inject.json names for a host whose home page redirects', () => {
    const { conf } = render('ai.profullstack.com');
    expect(conf).toMatch(/\n    location = \/ \{\n/);
    expect(conf).toMatch(/\n    location = \/signin \{\n/);
    expect((conf.match(/sub_filter_once on;/g) || []).length).toBe(2);
  });

  it('a server block that also answers other names keys the tags by host, not by block', () => {
    const { conf } = render('bl0ggers.com');
    // bl0ggers.com shares its server with *.bl0ggers.com (publications): the map gives those ''.
    expect(conf).toMatch(/server_name bl0ggers\.com \*\.bl0ggers\.com;/);
    expect(conf).toContain("sub_filter '</head>' '$profullstack_head_tags</head>';");
    expect(conf).not.toContain('tok_123');
    // supabase.bl0ggers.com is not in the template: its server block gets nothing.
    const supabase = conf.slice(conf.lastIndexOf('server {', conf.lastIndexOf('server_name supabase.bl0ggers.com;')));
    expect(supabase.slice(0, supabase.indexOf('\n}\n'))).not.toContain('sub_filter');
  });

  it('leaves a site the template does not name exactly as it was', () => {
    const { plain, conf } = render('ugig.net');
    expect(conf).toBe(plain);
  });

  it('refuses a vhost that already has its own exact location for the path', () => {
    const r = withModule(SITE_CLI, `conf = m.render_vhost_plain(m.site("b1dz.com"))[0].replace("    location / {\\n        proxy_pass", "    location = / {\\n        return 204;\\n    }\\n\\n    location / {\\n        proxy_pass", 1)
m.head_inject(conf, m.head_inject_spec())`);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('already has `location = /`');
  });
});

describe('dev2-edge head_inject', () => {
  const render = () => {
    const d = tmp();
    const r = py([EDGE_CLI, 'render', '--out', d]);
    expect(r.status, r.stderr).toBe(0);
    const f = (p: string) => readFileSync(join(d, 'root', p), 'utf8');
    return { files: r.stdout, caddy: f('etc/caddy/Caddyfile'), inject: f('etc/nginx/conf.d/zz-dev2-edge-head-inject.conf'), map: f('etc/nginx/conf.d/profullstack-headers.conf'), d };
  };
  const site = (caddy: string, host: string) => {
    const at = caddy.indexOf(`https://${host}`);
    return caddy.slice(at, caddy.indexOf('\n}\n', at));
  };
  const ROUTE = (paths: string, hosts: string) =>
    `\t@head_inject0 {\n\t\tmethod GET HEAD\n\t\tpath ${paths}\n\t\thost ${hosts}\n\t\tnot header Upgrade *\n\t}\n\thandle @head_inject0 {\n\t\timport edge_proxy 8462\n\t}\n`;

  it('routes GET / of each listed Caddy name through the injector, and nothing else', () => {
    const { caddy } = render();
    const pit = site(caddy, 'pit.world {');
    expect(pit).toContain(ROUTE('/', 'pit.world'));
    // The site's own upstream line is still there, after the route: every other request takes it.
    expect(pit.trimEnd().endsWith('import edge_proxy 8787')).toBe(true);
    // A name served by the wildcard block is matched by host inside it, so its neighbours are not routed.
    const wild = site(caddy, '*.*.pit.world');
    expect(wild).toContain(ROUTE('/', 'alt.config.pit.world'));
    // A home page that redirects: the page it lands on is routed too.
    expect(site(caddy, 'c0upons-bbs.pwa.pit.world')).toContain(ROUTE('/ /bbs', 'c0upons-bbs.pwa.pit.world'));
    // A redirect-only site has no page to add tags to.
    expect(site(caddy, 'www.pit.world')).not.toContain('head_inject');
    // Names the template does not list are untouched.
    expect(site(caddy, 'ad.network.pit.world')).not.toContain('head_inject');
    expect((caddy.match(/\n\t@head_inject0 \{/g) || []).length).toBe(6);
  });

  it('sends each name to the upstream its Caddy site already used', () => {
    const { inject, map } = render();
    const up = (h: string) => (new RegExp(`\\n    ${h.replace(/\./g, '\\.')} +([0-9.:]+);`).exec(inject) || [])[1];
    expect(up('pit.world')).toBe('127.0.0.1:8787');
    expect(up('alt.config.pit.world')).toBe('127.0.0.1:8787');
    expect(up('c0upons-bbs.pwa.pit.world')).toBe('127.0.0.1:3293');
    expect(up('group.call.pit.world')).toBe('127.0.0.1:8810');
    // An app moved off dev2 keeps its tailnet address; a static site its cache port, not the gateway.
    expect(up('weedforcrypto.pwa.pit.world')).toBe('100.115.66.111:3243');
    expect(up('tavi.pit.world')).toBe('127.0.0.1:7790');
    // nginx vhost names and other boxes are not Caddy's: no upstream here.
    expect(inject).not.toContain('b1dz.com');
    expect(inject).not.toContain('elsewhere.example');
    expect(inject).toMatch(/default "";/);
    expect(inject).toContain('if ($dev2_edge_head_upstream = "") { return 421; }');
    expect(inject).toContain('proxy_pass http://$dev2_edge_head_upstream;');
    expect(inject).toContain('proxy_set_header Accept-Encoding "";');
    expect(inject).toContain("sub_filter '</head>' '$profullstack_head_tags</head>';");
    expect(inject).toContain('proxy_buffering off;');
    // Never a public listener: only Caddy reaches it.
    expect(inject).toContain('listen 127.0.0.1:8462;');
    expect(inject).not.toMatch(/listen (?!127\.0\.0\.1:)/);
    expect(map).toContain(TAG);
  });

  it('on a cached static site the route comes after the refresh-header rule and before the app paths', () => {
    const { caddy } = render();
    expect(site(caddy, 'tavi.pit.world')).toContain(`\trequest_header -X-Edge-Refresh\n\timport /etc/caddy/stats.d/tavi.pit.world.caddy*\n\t# head_inject: the page gets these names' @profullstack/headers tags (nginx 127.0.0.1:8462)\n${ROUTE('/', 'tavi.pit.world')}\t@pp0 path /bbs /bbs/*\n`);
  });

  it('ships the map refresher and its timer with the bundle', () => {
    const { files, d } = render();
    // conf.d is read in name order and both files hold a `map`: a map parsed before
    // moshpit-parking.conf (which sets map_hash_max_size) makes nginx refuse the whole config.
    const confs = files.split('\n').filter((f) => /conf\.d\/(zz-dev2-edge-head-inject|profullstack-headers)\.conf$/.test(f)).map((f) => f.split('/').pop()!);
    expect(confs).toHaveLength(2);
    for (const c of confs) expect(c > 'moshpit-parking.conf', c).toBe(true);
    for (const f of ['usr/local/sbin/profullstack-headers-map', 'etc/systemd/system/profullstack-headers-map.service', 'etc/systemd/system/profullstack-headers-map.timer']) {
      expect(files).toContain(f);
    }
    expect(readFileSync(join(d, 'root/usr/local/sbin/profullstack-headers-map'), 'utf8')).toBe(readFileSync(MAP, 'utf8'));
  });

  it('refuses a port in use and a path that belongs to a mounted app', () => {
    const bad = (hi: any) => {
      const d = tmp();
      const p = join(d, 'head-inject.json');
      writeFileSync(p, JSON.stringify(hi));
      return withModule(EDGE_CLI, `m.head_inject_spec(m.spec(), ${JSON.stringify(p)})`);
    };
    expect(bad({ port: 8462 }).status).toBe(0);
    for (const hi of [{ port: 8787 }, { port: 8453 }, { port: 7790 }, { port: '8462' }, {}]) {
      const r = bad(hi);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('head-inject.json: port');
    }
    const mounted = bad({ port: 8462, paths: { 'tavi.pit.world': ['/bbs'] } });
    expect(mounted.status).not.toBe(0);
    expect(mounted.stderr).toContain('mounted under a path');
    const odd = bad({ port: 8462, paths: { 'pit.world': ['/a b'] } });
    expect(odd.status).not.toBe(0);
    expect(odd.stderr).toContain('plain paths');
  });

  it('writes no head_inject files without head-inject.json', () => {
    const d = tmp();
    const r = withModule(EDGE_CLI, `print("\\n".join(m.render(${JSON.stringify(join(d, 'out'))}, m.spec(), hi=None)))`);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toContain('head-inject');
    expect(r.stdout).not.toContain('profullstack-headers');
    expect(readFileSync(join(d, 'out/root/etc/caddy/Caddyfile'), 'utf8')).not.toContain('head_inject');
  });
});
