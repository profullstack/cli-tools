import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** dev2/stats_tags.py: which pages get the CrawlProof stats tag at the edge, and how. */
const DEV2 = resolve(__dirname, '../dev2');
const ID = '47ba37b2-f5ff-49a8-9b94-7171868abf93';
const OTHER = '11111111-2222-4333-8444-555555555555';
const run = (code: string) => {
  const r = spawnSync('python3', ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(DEV2)})
import stats_tags as t
P = ${JSON.stringify(ID)}
${code}`], { encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout);
};
const judge = (o: { status?: number; final?: string; headers?: string; body?: string }) =>
  run(`print(json.dumps(t.judge("a.com", P, ${o.status ?? 200}, ${JSON.stringify(o.final ?? 'https://a.com/')}, ${JSON.stringify(o.headers ?? '')}, ${JSON.stringify(o.body ?? '<head></head>')}.replace("@TAG@", t.tag(P)))[0]))`);

describe('judge', () => {
  it('tags a page with no tag, and keeps one whose only tag is ours', () => {
    expect(judge({})).toBe(true);
    expect(judge({ body: '<head>@TAG@</head>' })).toBe(true);
    expect(judge({ body: `<head><script data-site="${ID}" data-feedback="off" src="https://crawlproof.com/stats.js" async></script></head>` })).toBe(true);
  });
  it('leaves a page that has a tag of its own', () => {
    const own = `<script data-site="${OTHER}" src="https://crawlproof.com/stats.js"></script>`;
    expect(judge({ body: `<head>${own}</head>` })).toBe(false);
    expect(judge({ body: `<head>@TAG@</head>${own}` })).toBe(false);
    expect(judge({ body: `<head><script data-site="${ID}" src="https://crawlproof.com/stats.js" async></script></head>` })).toBe(false);
    expect(judge({ body: `<head></head><script>load("${ID}")</script>` })).toBe(false);
  });
  it('leaves redirects to another host, non-pages and policies a host name cannot open', () => {
    expect(judge({ final: 'https://b.com/' })).toBe(false);
    expect(judge({ status: 404 })).toBe(false);
    expect(judge({ body: 'plain' })).toBe(false);
    expect(judge({ headers: "content-security-policy: script-src 'strict-dynamic'" })).toBe(false);
  });
  it('decides nothing from an error or a challenge', () => {
    for (const status of [0, 402, 403, 429, 503]) expect(judge({ status })).toBeNull();
  });
});

it('picks one project per host: the whole site, then the oldest', () => {
  expect(run(`print(json.dumps(t.pick_hosts([("${OTHER}", "https://a.com/p/x"), (P, "https://a.com/"), ("${OTHER}", "https://a.com"), (P, "javascript:x"), ("bad", "https://c.com")])))`))
    .toEqual({ 'a.com': ID });
});

describe('patch_vhost', () => {
  const vhost = `server {
    listen 80;
    server_name a.com;
    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 127.0.0.1:8444 ssl proxy_protocol;
    server_name a.com www.a.com;
    location = / {
        proxy_pass http://app;
        proxy_set_header Accept-Encoding "";
        sub_filter '</head>' '$profullstack_head_tags</head>';
    }
    location /api/ {
        proxy_pass http://app;
    }
    location / {
        proxy_pass http://app;
    }
}
`;
  const r = run(`v = ${JSON.stringify(vhost)}
n = t.patch_vhost(v)
own = v.replace("    location / {\\n        proxy_pass http://app;", "    location / {\\n        proxy_pass http://app;\\n        add_header X-A 1;")
inh = v.replace("    server_name a.com www.a.com;", "    server_name a.com www.a.com;\\n    proxy_set_header Host $host;")
print(json.dumps({"out": n, "twice": t.patch_vhost(n) == n, "ready": sorted(t.vhost_hosts(n)[1]), "before": sorted(t.vhost_hosts(v)[1]), "own": sorted(t.vhost_hosts(t.patch_vhost(own))[1]), "inherits": t.patch_vhost(inh) == inh}))`);
  it('adds the filter to the catch-all and the home page, once', () => {
    expect(r.out).toContain("'$profullstack_head_tags$crawlproof_stats_tag</head>'");
    expect(r.out).toContain("sub_filter '</head>' '$crawlproof_stats_tag</head>'");
    expect(r.out.match(/# stats_tags/g)).toHaveLength(2);
    expect(r.twice).toBe(true);
  });
  it('knows which names are ready, and leaves the port 80 block and other paths alone', () => {
    expect(r.before).toEqual([]);
    expect(r.ready).toEqual(['a.com', 'www.a.com']);
    expect(r.out).toContain('location /api/ {\n        proxy_pass http://app;\n    }');
    expect(r.out.split('server {')[1]).not.toContain('stats');
  });
  it('does not touch a server whose locations inherit its headers', () => expect(r.inherits).toBe(true));
  it('does not touch a location with headers of its own', () => expect(r.own).toEqual([]));
});

it('keeps mounted apps and websockets off the injector', () => {
  const s = run('print(json.dumps(t.caddy_snippet(["b.x.com", "a.x.com"], {"/bbs", "/a"}, 8463)))');
  expect(s).toContain('host a.x.com b.x.com');
  expect(s).toContain('not path /a /a/* /bbs /bbs/*');
  expect(s).toContain('not header Upgrade *');
  expect(s).toContain('header Accept *text/html*');
});
