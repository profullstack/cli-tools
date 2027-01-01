# dev2-site: Railway -> dev2, and deploy-on-merge afterwards

`dev2/dev2-site` moves one Railway-hosted site at a time onto **dev2**
(`dev2.profullstack.com`, 23.95.228.174), our production box, and leaves the
repo deploying there on every merge. It is the generalisation of the kits that
moved crawlproof.com (`crawlproof.com/ops/selfhost`), nichedb.dev
(`niche-db/ops/selfhost-supabase`) and rssamplifier.com.

Run it from dev1. **dev2 is production: this tool is the only thing that should
write to it.** Everything it writes is derived from Railway plus the templates
here, so re-running a step reproduces the box instead of drifting from it.

```
dev2-site registry               rebuild sites.json from Railway (projects, services, domains, volumes, DB variables)
dev2-site list [--kind pg|none|supabase|turso] [--status on-dev2]
dev2-site show <site>            registry entry + this site's state
dev2-site migrate <site> --yes   the whole move, resumable; each step below is also a subcommand
```

| step | what it does |
| --- | --- |
| `scaffold` | in the app repo: `.github/workflows/deploy-dev2.yml` (+ `.nixpacks/Dockerfile` from nixpacks when the repo has no Dockerfile, the same builder Railway used) on branch `ops/dev2-deploy`, pushed, PR opened |
| `db` | (kind `pg`) database in the shared Supabase cluster on dev2 (one database per app, role `postgres`, like nichedb and rssamplifier); `pg_dump -Fc` inside the Railway Postgres container over `ssh.railway.com`, streamed to dev2, `pg_restore`, extensions pre-created, row counts compared |
| `provision` | `/home/anthony/www/<site>/`: `app.env` rendered from Railway's variables (RAILWAY_* dropped, DATABASE_URL / PG* / REDIS_URL re-pointed), one `<worker>.env` per companion service, `deploy.env`, `docker-compose.app.yml`, `deploy-app.sh`; one deploy key per repo authorised for `anthony`; `DEV2_*` secrets set on the repo |
| `volumes` | Railway volume contents tar-streamed into `volumes/<name>`, bind-mounted at the same path |
| `deploy` | `deploy-app.sh <ref>` as `anthony`: build on the box, `compose up`, health on `127.0.0.1:<port><health_path>`. A failed build leaves the running stack alone; any failure after that (compose up/down, health) re-tags and restarts the images that were running |
| `cert` | acme.sh, Let's Encrypt, **Porkbun DNS-01**, every custom domain (+ www), into `/etc/nginx/ssl/<site>/`; issued before DNS moves so there is no TLS gap |
| `vhost` | nginx server block -> `127.0.0.1:<port>`, plus the site's maintenance page (below). Takes several sites or `--all`; `--dry-run` diffs the rendered vhost against the live one |
| `verify` | curl each domain `--resolve`d to dev2; `--public` after the flip |
| `refresh-db` | (kind `pg`) re-copies the database seconds before the flip and restarts the app, so writes that landed on Railway during setup are not lost |
| `dns` | Porkbun: ALIAS/CNAME to Railway removed, `A -> 23.95.228.174` for every domain, `_railway-verify` TXT removed; the zone is backed up as JSON first |
| `railway-stop` | `deploymentRemove` + `serviceDisconnect` (or the next push silently redeploys on Railway) |
| `merge` | merges the scaffold PR; CI deploys the default branch to dev2 |
| `retire` | `--yes`: `serviceDelete` for the app, companions and data services. Only after `verify --public` |
| `supabase-stack` | (kind `supabase`, second pass) a self-hosted Supabase stack of its own under `~/www/<site>/supabase` (compose project `<slug>-supabase`, api `8200+n`, db `5500+n`, pooler `6600+n`, subnet `172.31.(100+n).0/24`, `n = port-3200`), public host `supabase.<site>` added to the site's cert/vhost/dns via `sites.d`. The `auth` service also reads `volumes/auth/auth.env` (created empty, 0600), which holds the site's `GOTRUE_*` settings that the base compose file only ships commented out. For example, phone sign-in needs `GOTRUE_SMS_PROVIDER=twilio` and the `GOTRUE_SMS_TWILIO_*` credentials there. Phone signup is off unless auth.env sets `GOTRUE_SMS_PROVIDER` or `GOTRUE_HOOK_SEND_SMS_ENABLED`, and phone (like email) autoconfirm is always off: upstream ships both on, which hands a session to any made-up number |
| `supabase-pull` | dumps the cloud project through its session pooler (password from the app's `SUPABASE_DB_PASSWORD`, or `--reset-password` through the management API) into `/root/dumps/<slug>-supabase-<ts>` |
| `supabase-load` | loads it (extensions, schema, data, grants, buckets, absolute storage-URL rewrite over every text/json column, realtime, cron) |
| `supabase-storage` | copies every Storage object through the two Storage APIs (node in a container on dev2; resumable) |
| `supabase-cutover` | re-points the app (`env_overrides`: URLs, keys, db password), provision + deploy + verify, unschedules the cloud cron jobs |
| `supabase-services` | applies the stack's service set to a running stack: `studio`, `meta` (postgres-meta, `/pg/`), `imgproxy` (`/storage/v1/render/`), `supavisor` (pooler), `realtime` (`/realtime/v1` websockets) and `functions` (edge runtime, `/functions/v1`) are left out unless `sites.d` has `"keep_services": ["realtime", ...]` (realtime is kept for infernetprotocol, pairux, qrypt.chat, smshub, ugig; functions for saasrow). Edits only the live overlay (dropped block -> `!reset null`, `depends_on` fixed, every other line kept), refuses if any remaining container would be recreated (db never), backs up `.env` + overlay as `<name>.bak-NNN.<ext>`, then `up -d --remove-orphans`. `--dry-run` prints the plan. Gateway port, keys, container names and networks do not change, so apps need no redeploy |

| `firewall` | re-applies the data-port allowlist (5432 + every Supabase stack's db port) for dev1, loopback and all Docker pools |
| `box-tune` | sshd MaxStartups/MaxSessions for parallel deploys |
| `limits` | memory ceilings on every container of a site, live (below). `<site>...` or `--all`, `--dry-run`, `--no-recreate` |

Image-only Railway services (a stock image plus a start command, no repo) are
supported through `sites.d`: `{"image": "node:24-alpine", "start_command": "..."}`;
the compose file uses `image:`/`command:` and `deploy-app.sh` skips clone and build
(`IMAGE_ONLY=1`). Companion services can be published on their own hostname with
`"companion_ports": {"name": {"host": 3361, "inside": 3000}}` plus a `proxies` entry.

Run at most about six migrations against the box at once: more than that, and
dev2 (or its provider) starts dropping this box's connections outright.

## Layout on the box (every site the same)

```
/home/anthony/www/<site>/
├── app/                     git checkout the deploy builds from
├── app.env                  the app's environment (0600, anthony)
├── <worker>.env             one per companion service
├── deploy.env               SITE REPO BRANCH APP_PORT BUILD_SERVICES HEALTH_PATH VAULT VAULT_TEAM VAULT_SKIP
├── docker-compose.app.yml   app (+ companions) (+ redis)
├── deploy-app.sh            what CI calls over ssh; --status, --rollback
├── volumes/<name>/          Railway volumes
└── .deploy-state
```

**Secrets come from the logicsrc vault on every deploy.** Before building,
`deploy-app.sh` runs `logicsrc teams pull <VAULT_TEAM> <project> <env>` for
`VAULT=<project>--<env>` (sites.d `"vault"`, default `<repo name>--prod`; `"vault": ""`
turns it off) and merges it into `app.env`. The vault wins for any key it holds with a
non-empty value. Keys only `app.env` has (a box-minted `DATABASE_URL`) stay, and
`VAULT_SKIP` (the site's `env_remove`) is never taken from the vault. The previous
file is kept as `app.env.prev`, and the log names the keys it changed, never their
values. To set a secret, push it to the vault and redeploy:

```sh
printf 'KEY=value\n' > .env && logicsrc teams push profullstack <project> prod --env .env && rm .env
gh workflow run deploy-dev2.yml -R profullstack/<repo>
```

Auth is whatever logicsrc on the box has: `LOGICSRC_API_KEY`, or the key in
`~/.config/logicsrc/deploy-api-key`, or the account logged in there. If the vault
cannot be read, `app.env` stays as it is and the deploy continues.

The box clones over ssh with a **read-only GitHub deploy key** (the same per-repo
key CI uses to reach dev2), under an alias `github.com-<org>__<repo>` in
`/home/anthony/.ssh/config`; https cloning fails for private repos because the
deploy account has no GitHub credential.

Ports are allocated once in `sites.json` from 3200 upwards (3010 nichedb, 3020
rssamplifier, 3100 crawlproof predate the kit). nginx is the only public face.

## Memory limits

Every container the kit renders carries `mem_limit` with `memswap_limit` equal to it
(it cannot hide in swap) and keeps `restart: unless-stopped`, so a runaway is
OOM-killed and restarted on its own instead of pushing the box into swap until
earlyoom picks a victim (it used to pick Postgres). Node services also get
`NODE_OPTIONS=--max-old-space-size=<75% of the limit>` so V8 collects harder before
the kernel steps in; a service whose env file or image already sets
`--max-old-space-size` keeps its own.

- Default: `1g` for the app and every companion; Redis gets `maxmemory x 1.5`
  (an AOF rewrite forks), at least `1g`.
- `sites.d`: `"mem_limit": "2g"` (every app/companion service), `"mem_limits":
  {"worker": "3g", "redis": "2g"}` (per service, wins), `"node_heap_mb": 768` or
  `{"web": 0, "poller": 1024}` (0 = leave NODE_OPTIONS to the app). Set a smaller
  heap where several Node processes share one container (nightcell7, bufferoverride).
- `dev2-site limits <site>... | --all` applies it to what is running: edits only the
  live `docker-compose.app.yml` (backed up as `docker-compose.app.bak-NNN.yml`, every
  other line kept, idempotent), `docker update --memory --memory-swap` on the running
  containers (no restart), then, for kit-rendered files only, `compose up -d
  --no-build` so the NODE_OPTIONS line reaches the containers. The three sites that
  predate the kit (nichedb.dev, rssamplifier.com, crawlproof.com; their sites.d files
  carry only memory keys) get the file edit and `docker update`; their NODE_OPTIONS
  arrives with their next deploy. Per-app Supabase stacks and the shared `supabase-db`
  are deliberately not limited: an OOM kill of Postgres is crash recovery for every
  app on it.

## Maintenance page

A deploy recreates the container, and for those seconds nginx gets "connection
refused" and would answer with its own bare 502. The vhost sends nginx's 502/503/504
to `/__maintenance.html`, an `internal` location over
`/var/www/maintenance/<site>/`, answered as `503` with `Retry-After: 30` and
`Cache-Control: no-store`. `proxy_intercept_errors` stays off, so a 5xx the app sends
itself (an API's JSON error) passes through unchanged. The page is one self-contained
HTML file (no external requests, light and dark, reloads every 15 s) rendered by
`vhost` from `templates/maintenance.html`: name from the live site's `og:site_name` /
`application-name`, accent from `theme-color` (near-white or near-black ignored), the
icon inlined as a data: URI when it is under 48 KB, else a text wordmark of the
domain. `sites.d` `"maintenance": {"name": ..., "color": ..., "icon": "/logo.svg" | false}`
overrides. If the site does not answer at render time an existing page is kept.

The page says the site is down for maintenance, not "coming soon" or "updating".

### No maintenance page at all: a standby port

`sites.d` `"standby_port": <port>` (convention: the app port + 10000) makes deploys
seamless. `vhost` adds `server 127.0.0.1:<standby> backup;` to the app's upstream and
`provision` writes `STANDBY_PORT` into `deploy.env`. `deploy-app.sh` then starts the new
build, app service only, as its own compose project (`<site>-standby`) on that port,
waits for it to answer, and only then recreates the main container. While the main one
restarts, nginx's refused connection goes on to the backup (a POST that was never sent
is retried too). After the main container is healthy it waits 12 s (nginx's 10 s
`fail_timeout`) and removes the standby. An app that needs its stack's siblings (redis,
a db service) will not answer there; the deploy then carries on without it, maintenance
page and all. On by hand for nixamp.com (2026-10-21): 37/37 requests answered 200
through a full redeploy, none got the page.

## Per-site overrides

`sites.d/<site>.json` is merged over the registry entry at load time. One
small file per site, so parallel migrations never edit a shared file:

```json
{ "health_path": "/healthz", "port_var": "8080", "start_command": "bun run start",
  "companion_commands": { "genrewatch-worker": "bun run worker" },
  "env_overrides": { "SITE_URL": "https://example.com" },
  "pg_service": "Postgres-iVtY", "max_body": "256m", "branch": "master",
  "env_remove": ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN"],
  "subnet_octet": 178 }
```

`subnet_octet` replaces the `<port-3200>` in the app network `10.200.<n>.0/24` when another stack already holds that /24 (c0ncerts.com: bittorrented.com was hand-built on its 10.200.78.0/24).

### Secrets in `env_overrides`

`sites.d/` is committed and this repository is public, so a value that is a
credential is written as `secret:<KEY>` and the value itself lives in
`~/.config/cli-tools/credentials.json` (0600, outside every checkout) under
`<site>.<KEY>`:

```json
{ "env_overrides": {
    "NEXT_PUBLIC_SUPABASE_URL": "https://supabase.example.com",
    "SUPABASE_SERVICE_ROLE_KEY": "secret:SUPABASE_SERVICE_ROLE_KEY" } }
```

`provision` resolves the reference when it renders `app.env`, and fails loudly
naming the missing key rather than deploying a site with a literal
`secret:...` in its environment. A bare `<KEY>` at the top level of
credentials.json is the fallback, for a value shared across sites.

`supabase-cutover` writes these references itself: anything it re-points that
came from a key, a password or a DSN goes to credentials.json, and only the
reference is written back into `sites.d/`.

## Database kinds

- `pg`: Railway Postgres -> shared cluster (above). Done by the kit.
- `none`: nothing to move.
- `supabase`: the app keeps talking to Supabase cloud after the move; the
  database moves in a second pass onto a per-app self-hosted stack (see
  `crawlproof.com/ops/selfhost` for the shape: `setup-supabase.sh`,
  `pull-cloud.sh`, `load-selfhost.sh`, `sync-storage.mjs`). Then
  `env_overrides` + `provision` + `deploy` re-point the app.
- `turso`: the app keeps talking to Turso after the move; the database moves
  in a second pass once the app's Postgres port (on `@profullstack/libsql-pg`)
  is merged: `dev2-site db-create <site>` (empty database in the shared cluster,
  DATABASE_URL into state), apply the app's Postgres schema, `npx libsql-pg copy
  --from <libsql url> --token ... --to <DATABASE_URL> --verify`, then
  `provision` (libsql:// values become the new DATABASE_URL; list the retired
  Turso settings in `env_remove`) and `deploy <default branch>`.

## State

`~/.local/state/dev2-fleet/<site>.json` (steps done, database url, PR, dump
path), `deploy-keys/` (private halves; GitHub holds the copies), `dns/` (zone
backups before each flip).

## Traps already met

- Railway's `usage`/`variables` API rate-limits and tokens last an hour; the
  kit refreshes through `railway whoami`.
- A repo that squash-merged a branch makes a new PR from the same branch name
  CONFLICTING and CI silently never runs: rebase or use a fresh branch.
- `git add` with one missing pathspec stages nothing; the kit adds paths one
  by one.
- A duplicate standalone project (`tipoffwatch`) exists beside the live
  megaproject service (`tipoffwatch.com`); the registry keys by custom domain,
  so the duplicate is not a site.

## Deploy-on-merge without Actions: `deploy-poll.sh`

Any merge to a site's default branch is deployed. `deploy-dev2.yml` used to do that
and it is an Action; Actions cannot run for private repos while the org bill is
unpaid, and since the org was locked (2026-12-28) not for public ones either.
`dev2/deploy-poll.sh` (cron on dev2, every 2 minutes, as `anthony`) does what the
workflow did, from the box: for every `~/www/<site>/deploy.env` with a `REPO`,
`git ls-remote <REPO> HEAD` with the site's deploy key, and when that is not
`.deploy-state`'s `DEPLOYED_SHA`, `deploy-app.sh <sha>` in the background (through
deploy-gate, so 3 at a time; a pass starts at most `DEPLOY_POLL_MAX_START`, default
2). A failed sha is not retried until a newer commit lands. A step the workflow ran
after the deploy goes in an executable `~/www/<site>/post-deploy.sh`
(weedforcrypto.com: restart its host-side worker).

It holds a site, and says why in `--status`, when: its containers are not running
(stopped stacks are stopped on purpose); it is a prebuilt-image site (`IMAGE_REPO`)
and `<IMAGE_REPO>:<sha>` is not on the box (load it and the next pass deploys); or
it is a public repo whose own `Deploy to dev2` run for that commit is queued,
running or succeeded, so the two never both build a merge once Actions works again.

```
deploy-poll.sh --status    site, deployed, tip, current|behind (why held)|failed|unreachable
deploy-poll.sh --dry-run   what one pass would deploy, and what it would hold
```

Logs: `~/.local/state/deploy-poll/poll.log` and `<site>.log`.

## Images without Actions: `site-auto-image.sh`

A prebuilt-image site waits in `deploy-poll.sh` until `<IMAGE_REPO>:<sha>` is on the
box, and CI, which used to build it, cannot run. `dev2/site-auto-image.sh` (cron on
dev2, every 3 minutes, as `anthony`) builds the tip of the default branch for
coinpayportal.com, threatcrush.com, pairux.com, installer.pairux.com, crawlproof.com
and c0mpute.com on `stor1` (then `inference.vienna`), runs the workflow's smoke test,
and tags the image here; `deploy-poll.sh` ships it. bittorrented.com has its own.
To add a site, add it to `SITES` and `site_config` in the script.

It holds a merge that adds a file under `supabase/migrations`: nothing applies
migrations by itself. Apply them, then `--migrated <site>`. It holds c0mpute.com
until the version its tip names is a public release, since the site tells every node
which version to run; the image takes the `c0mpute` program from that release. A commit that failed
twice waits for a newer one or `--retry <site>`.

```
site-auto-image.sh --status            live, tip, failures, and why a site is held
site-auto-image.sh --migrated <site>   the tip's migrations are applied: build it
site-auto-image.sh --retry <site>      try a commit that failed twice again
```

The result is also a `dev2/image <site>` commit status. Logs:
`~/.local/state/site-auto-image/run.log` and `<site>.log`.

## Every repo on c0mpute git as well: `c0mpute-git-mirror.sh`

GitHub is where the repos were; c0mpute git is where they also live now, so
nothing we build depends on GitHub staying usable. `dev2/c0mpute-git-mirror.sh`
(cron on dev2, every 10 minutes, as `anthony`) lists the org's repos from the
GitHub API and, for each one whose default branch tip it has not pushed yet,
fetches that branch and its tags into a bare cache and pushes them to
`c0mpute://<dev2's key>/<repo>`. Public repos are public there; private repos stay
private (end-to-end encrypted; the identity password comes from the logicsrc vault
`c0mpute-dm--prod` at run time). Names are lowercased with `.` and `_` turned into
`-` (`ugig.net` is `ugig-net`).

c0mpute git actions: when the mirrored commit has a `c0mpute.toml` with a `[ci]`
table, the push runs those jobs on dev2's builders ("CI on push") and the result
lines go to the mirror log. A repo opts in by adding the table; `C0GIT_CI=0` turns
it off. A mirror push never deploys an `[app]` (`c0mpute.deploy=false`).

It never forces a push, and leaves
alone: repos over 1 GiB, empty repos, and repos already on c0mpute git that it did
not put there (Tavi apps and other c0mpute-first repos are pushed from their own
checkouts).

```
c0mpute-git-mirror.sh --status    repo, c0mpute name, visibility, commit, current|behind|...
c0mpute-git-mirror.sh --dry-run   what one pass would push
c0mpute-git-mirror.sh --verify    read every pushed repo back; unreadable ones are pushed again
c0mpute-git-mirror.sh <repo>...   one pass for just these repos
```

A push the gateway accepted is not proof the network kept it: on the first full
run about one repo in fourteen ended with no holder and could not be read (or
pushed to) until one came back. `--verify` (cron, hourly) finds those and marks
them `unreadable`, and the next passes push them again.

Clone from c0mpute git: `c0mpute git clone c0mpute://<key>/<repo>` (any repo), or
`git clone https://gateway.c0mpute.com/git/<key>/<repo>.git` (public repos).
Log: `~/.local/state/c0mpute-git-mirror/mirror.log`; one state file per repo beside it.


## The edge: pit.world on Caddy, everything else on nginx (`dev2-edge`)

Since 2026-10-19 nginx's `stream {}` module owns :443 on dev2 and routes each
connection by TLS server name (`ssl_preread`; TLS is not terminated there):

| name | goes to |
| --- | --- |
| `pit.world`, `www.pit.world`, `*.pit.world` (gateways, `bbs.`/`social.`), the Moshpit names in `edge/edge.json` | Caddy, `127.0.0.1:8453` |
| everything else (and `live.streaming.pit.world`, see `keep_on_nginx`) | nginx's own https servers, `127.0.0.1:8444` |

Both hops carry a PROXY protocol header, so nginx (`real_ip_header proxy_protocol`,
`conf.d/00-edge-realip.conf`) and Caddy (`proxy_protocol` listener wrapper) see the
visitor's address; rate limits, logs and ThreatCrush are unchanged. Port 80 is not
touched: nginx still answers ACME and http->https for every name. UDP 443 (HTTP/3) is
out of scope.

```
dev2-edge render [--out DIR] [--off]  the box files for edge.json (nothing touches dev2)
dev2-edge apply --yes                 backup, sweep, Caddy up + checked on its own port, nginx switched, sweep again
dev2-edge route off|on                every name back to nginx (or to Caddy again): one nginx reload
dev2-edge rollback [TARBALL]          restore /etc/nginx from apply's backup (~anthony/backups/nginx-<ts>.tgz), stop Caddy
dev2-edge sweep | status
```

`apply` (via `edge/edge-box` on the box) takes the status of `https://<name>/` (verified
and `-k`) and `http://<name>/` for every name nginx and Caddy serve, twice (names that
differ between the two are set aside as flaky), starts Caddy and checks it answers each
routed name exactly as nginx did before any visitor reaches it, switches nginx with one
reload (the :443 socket passes from the http servers to the stream without a dropped
connection), sweeps again, and rolls everything back if any name's status changed.

**Certificates.** Caddy issues nothing (`auto_https off`). `caddy-edge-certs` copies
what the existing renewals keep current into `/etc/caddy/edge-certs/<host>.pem`
(root:caddy 0640): certbot for `pit.world`, `pit-proxy-cert` for each `<name>.pit.world`,
`moshpit-renew` for the Moshpit names. `caddy-edge-certs.path` runs it within a second
of any change to those directories (daily timer as a backstop) and reloads Caddy only
when a bundle changed. A new `<name>.pit.world` therefore still costs one Let's Encrypt
certificate, issued by `pit-proxy-cert` on the name's first plain-http visit, as before.

**`listen 443` is now a bug, and is fixed for you.** With the stream on :443 an http
server's `listen 443` passes `nginx -t`, but the reload cannot bind, so nginx keeps the
old configuration without saying so (a restart fails outright). OpenInstall's
`bin/install.sh`, moshpit-proxy's `setup-origin.sh` (every Moshpit renewal) and
`certbot --nginx` still write it. `nginx-edge-listen` rewrites such lines to
`listen 127.0.0.1:8444 ssl proxy_protocol;` (and drops `[::]:443`): it runs before every
nginx start and reload (`nginx.service.d/dev2-edge.conf`) and whenever a vhost file
changes (`nginx-edge-listen.path`). `dev2-site vhost` renders the 8444 form itself when
the edge is on. `nginx-edge-listen --check` lists anything left.

**Cloudflare.** One `real_ip_header` per level: `conf.d/cloudflare-realip.conf`'s
`CF-Connecting-IP` line is commented out. No dev2 name was proxied by Cloudflare on
2026-10-19; one that is would log Cloudflare's edge address again.

## Prebuilt-only site memory allowance

For a site with an `image_repo` that deploys only a commit-tagged CI image,
`prebuilt_min_free_gb` can set the deploy gate's free-memory floor to an integer
from 4 to 8 GiB. Local builds and sites without this option retain the existing
default. The gate still limits concurrent deployments, and the normal health
check and rollback remain in effect. Ensure the CI image exists before
provisioning a site into prebuilt mode; a missing image must never trigger a
local build. Apply the generated configuration through the standard
`dev2-site provision <site>` on the authorized provisioner.

## Sites that moved off dev2

`remote-deploy-poll.sh` (cron every 5 minutes, installed as `~/.local/bin/remote-deploy-poll`)
deploys each merge of the sites that run on seed.vienna: brisk.news, c0ncerts.com, icemap.app,
saasrow.com and weedforcrypto.com. `--status` lists live, tip and holds. Their `deploy-app.sh`
must include `docker-compose.vienna.yml`, or the app loses its tailnet port and the site goes down.

## Backends on c0mpute apps

`apps-auto-deploy.py` (cron every 5 minutes, installed as `~/.local/bin/apps-auto-deploy`) does
the same for 13 apps on `c0mpute apps`, from the machine that owns each one and with the settings
of its last record. A version that does not become the healthy primary is replaced by the previous
image. An app with state is away for about a minute while it changes over. Read the note at the
top of the script before adding an app.

## Stats tag at the edge (`stats_tags.py`)

Every active, tracked CrawlProof project of ours that this box serves gets `stats.js` in its pages,
without a change to the app. `stats_tags.py plan` says which hosts and why the others do not;
`sync --yes` (cron, hourly) applies it, patching a vhost the first time its host needs the tag;
`off` stops it everywhere. Hosts that must not be tagged are in `stats-tags.json`, with the reason.
`dev2-edge` only adds one `import /etc/caddy/stats.d/<site>.caddy*` line to each proxied Caddy site.
