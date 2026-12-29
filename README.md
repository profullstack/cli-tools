# cli-tools

Command-line tools for working across a lot of repositories at once, in
TypeScript, installed as executables on `PATH`.

| Command | What it does |
| --- | --- |
| [`cli-tools`](#install) | The dispatcher: list, update, link, and the pit aliases |
| [`gh-prs`](#gh-prs) | List every open PR across the owners you name |
| [`gh-prs-merge`](#gh-prs-merge) | Squash-merge the PRs that are genuinely ready |
| [`gh-local-gate`](#gh-local-gate) | Run a repo's checks here and post the result on the commit, for when GitHub will not run them |
| [`gh-prs-fix-all`](#gh-prs-fix-all) | Fix the open threatcrush-scan PRs that are broken because of us |
| [`tcfeed`](#tcfeed) | Find repositories worth scanning, scan them, print a shortlist |
| [`domainjson`](#domainjson) | whois-style, JSON-first name lookup |
| [`domainfree`](#domainfree) | Which of these domains you can actually register |
| [`free-names`](#free-names) | Name ideas nobody has registered yet, in one command |
| [`blog-post`](#blog-post) | Publish to a plain-HTML blog without breaking the feed |
| [`ask-web`](#ask-web) | Answer a question from the live web, with its sources |
| [`terms`](#terms) | An AI lawyer for a site's terms and privacy policy: what you agree to, red flags, what to push back on |
| [`websearch`](#websearch) | One query across Perplexity, Serper (Google) and Cloudflare's Ceramic, Exa and Linkup, ranked by our own fusion; `/search` in the pit |
| [`tts`](#tts) | Read text aloud and keep the audio |
| [`affiliate`](#affiliate) | Work through a list of programs you mean to sign up for |
| [`genrewatch`](#genrewatch) | What is coming out, and whether it exists at all |
| [`img`](#img) | Resize, convert and inspect images, with sharp or ImageMagick |
| [`emoji`](#emoji) | Every standard emoji, drawn by an image model as one set: PNG, SVG, fonts, OpenEmoji manifest |
| [`entity`](#entity) | Keep a company in good standing: registered agent, renewals, state filing window, federal checklist |
| [`favicon`](#favicon) | Every icon a site links, rendered from one SVG |
| [`icon`](#icon) | UI icons as SVG, PNG and terminal glyphs (Nerd Font, Unicode, ASCII): the OpenIcon set |
| [`wcag`](#wcag) | Audit a site against WCAG with axe in headless Chrome, for the W3C report tool |
| [`keywords`](#keywords) | The keywords and phrases a page repeats, ranked by count, from headless Chrome |
| [`ftb`](#ftb) | Create and activate MyFTB accounts, business and personal, from the CA returns on disk |
| [`statements`](#statements) | The PDF statements behind every SimpleFIN account, downloaded from each bank and filed by account and month |
| [`vid`](#vid) | Inspect, thumbnail, clip and shrink video, through ffmpeg |
| [`dl`](#dl) | Download a video, or just its audio, through yt-dlp |
| [`torrent`](#torrent) | Make a torrent out of a directory, and get it seeded |
| [`codeburn`](#codeburn) | See where your AI spend goes, by task, tool, model and project |
| [`usage-guard`](#usage-guard) | Guard Claude Code and Codex against usage limits: loop-breaker hook, quota status line, burn report, resume |
| [`rea`](#rea) | Reverse engineer anything with agents (REA): apps, web bundles, APKs, native binaries; CLI + MCP |
| [`agenticjobs`](#agenticjobs) | Search, apply, post and hire on an agent-friendly job board |
| [`alchemy`](#alchemy) | Alchemy onchain data from the terminal: balances, gas, transactions, apps, wallets, x402 |
| [`ngc`](#ngc) | NVIDIA's NGC CLI: the model and container catalog, installed and verified on first use |
| [`nim`](#nim) | NVIDIA's hosted NIM API: list models, chat, and check whether a key can call it |
| [`jobhunt`](#jobhunt) | Find remote roles worth applying to, and apply through a browser, never twice |
| [`openinstall`](#openinstall) | Give a repo an idempotent bin/install.sh: systemd, nginx + TLS, postgres, redis |
| [`openmcp`](#openmcp) | The OpenMCP catalog of MCP relays: list, find a tool, call it, register your own |
| [`shorten`](#shorten) | Mint a short link on the pit, and follow it from `/f/<code>` |
| [`proxy`](#proxy) | Fetch through our paid residential proxies (Proxiware, Webshare, HProxy); also a local forward proxy, an MCP server and a TUI |
| [`sysupdate`](#sysupdate) | Update this box: apt lists, apt packages, snaps |
| [`scorecard`](#scorecard) | One weekly number for the whole fleet: traffic, channels, posts and ads, week over week |
| [`users-dump`](#users-dump) | Every user account across the fleet, as one CSV |
| [`user-export`](#user-export) | Every user across many databases, as one CSV |
| [`explee`](#explee) | Add more of your own leads to an Explee project from a CSV |
| [`email-cleaner`](#email-cleaner) | Clean a mailing list: drop bad, role, disposable, duplicate and unlikely addresses |

Two things here are not `PATH` commands and do not need Node:

| Script | What it does |
| --- | --- |
| [`root-ubuntu.sh`](#root-ubuntush) | Provision an Ubuntu/Debian server: dev environment, accounts, web, TLS |
| [`root-w3bs-os.sh`](#root-w3bs-ossh) | The same for W3BS OS (Alpine, OpenRC): w3bs CLI packages, Caddy, confinement |

## Requirements

- **Node 22.18+**, which runs the `.ts` entry points directly (type stripping
  is on by default from 22.18 and 23.6); nothing is fetched or compiled to start
  a command
- **[`gh`](https://cli.github.com/)**, authenticated (`gh auth status`) — every
  `gh-prs*` command shells out to it
- **`dig`** at `/usr/bin/dig` — `domainjson` only
- **[OpenRDAP](https://github.com/openrdap/rdap)** (`rdap` on `PATH`, or
  `~/go/bin/rdap`) — `domainjson` only, and it degrades to DNS-only without it
- **`ffmpeg`** — `vid` and `dl`, and it is a hard requirement rather than a
  degradation: nothing on npm decodes video the way sharp handles images.
  `dl audio` cannot run without it at all; `dl` on its own falls back to the
  best single stream and says so
- **[`yt-dlp`](https://github.com/yt-dlp/yt-dlp)** — `dl` only
  (`moshcode install yt-dlp`, `pipx install yt-dlp`, `brew install yt-dlp`)
- **[Calibre](https://calibre-ebook.com)** (`calibredb`) — `bookdl --calibre`
  only; `bookdl` itself needs nothing beyond Node
- **`apt`, and `sudo` unless you are root** — `sysupdate` only, and the one
  command here that is not portable: it updates Debian and Ubuntu boxes and
  refuses anything else. `snap` is optional; without snapd that step is skipped
- **[`create-torrent`](https://www.npmjs.com/package/create-torrent)** — `torrent`
  only (`npm i -g create-torrent`); `torrent seed` additionally needs
  [torlnk](https://www.npmjs.com/package/torlnk) running
- **ImageMagick** (`magick`) — `img` only, and only for what sharp cannot do
  (PDF, PSD, animated GIF); sharp ships with this repo as an optional dependency
- **A Chrome or Chromium** — `wcag`, `keywords`, `statements` and `ftb` only. `CHROME_PATH` names one; otherwise
  the usual binaries on `PATH` are tried, then the builds Puppeteer and
  Playwright keep under `~/.cache`. axe-core itself ships with this repo
- **`unzip` or `bsdtar`** — the `adb` companion only, and only while installing
  it: the archive Google publishes is a zip, and Node cannot read one
- **[`uv`](https://docs.astral.sh/uv/) and an OpenAI key** — `emoji` only. The key
  draws the artwork; `uv` fetches vtracer and nanoemoji on first use for the SVG
  trace and the fonts (`--no-svg --no-font` skips both)
- **Network on first use** — `favicon` only: the generation is
  [`@profullstack/favicon-generator`](https://github.com/profullstack/favicon-generator),
  fetched by `npx` rather than installed here (about seven seconds the first
  time on a box, under two warm)
- **Node 22.13+ and `pnpm` or `npm`** — `codeburn` only: it is somebody else's
  npm package, installed on first use, and upstream's engine floor is higher
  than this repo's
- **Node ^22.23.4, ^24.22.1 or 26.12.1+** — `rea` only: upstream's engine range
  (Node 23 and 25 are excluded); it warns and tries anyway outside it
- **[`logicsrc`](https://logicsrc.com)**, logged in to the team — `users-dump`
  only, which reads database locations out of the team vaults
- **[TronBrowser](https://tronbrowser.dev) with `browser_upload`** — `jobhunt apply`
  only; `jobhunt discover` needs nothing but the network
- **Node 24+ and `pnpm` or `npm`** — `agenticjobs` and `openmcp` only, for the
  same reason: each is an npm package installed on first use, and both ask for
  a newer Node than anything else here (`openmcp` keeps its catalog in
  `node:sqlite`)
- **Linux x64 or arm64, and `unzip` (or `python3`)** — `ngc` only: NVIDIA
  publishes its CLI as a zip for those two and as a `.pkg` installer for macOS,
  which `ngc` runs if you point `NGC_BIN` at it but will not install for you

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/profullstack/cli-tools/master/install.sh | sh
```

That clones to `~/.local/share/cli-tools`, installs dependencies, and symlinks
every command into `~/.local/bin`. `CLI_TOOLS_HOME` and `CLI_TOOLS_PREFIX`
override both. If a checkout already owns these command names, the installer
updates *that* one rather than cloning a second copy beside it.

The installer also puts the official [Stripe CLI](https://docs.stripe.com/cli)
on PATH, because the payment work needs it on every box and installing it by
hand is the setup step that never happens. It is vendored under
`~/.local/share/cli-tools/vendor/stripe` and linked into `~/.local/bin`, so the
name exists once; a `stripe` already on PATH from somewhere else is left alone.
`STRIPE_CLI_VERSION` pins a version, `CLI_TOOLS_SKIP_STRIPE=1` skips it. It
downloads the release tarball and checks the published sha256, and if any of
that fails it warns and moves on rather than failing an install that otherwise
worked. Authenticate it once with `stripe login`.

It also puts [**tea**](https://gitea.com/gitea/tea) on PATH, for the same
reason. `git.profullstack.com` runs Forgejo, which serves a Gitea-compatible
`/api/v1`; `gh` cannot talk to it, because `gh` only speaks GitHub.com and
GitHub Enterprise. tea is the CLI that does — issues, pull requests, releases,
labels, milestones, notifications and `tea clone` against our own forge instead
of a browser tab. It is vendored under `~/.local/share/cli-tools/vendor/tea` and
linked into `~/.local/bin` on the same terms as the Stripe CLI: a `tea` already
on PATH from somewhere else is left alone, `TEA_CLI_VERSION` pins a version,
`CLI_TOOLS_SKIP_TEA=1` skips it, and a download that fails its published sha256
or will not execute warns rather than failing the install.

Authenticate once per forge:

```sh
tea login add --name agentgit --url https://git.profullstack.com --token <token>
```

The token comes from `https://git.profullstack.com/user/settings/applications`
— `repo`, `issue` and `user` scopes cover the day-to-day. tea persists it
under `$XDG_CONFIG_HOME/tea` (`~/.config/tea/config.yml` by default); it belongs
there and in the vault, never in a shell rc and never in a repository. After that, `tea` picks the right login
from the remote of whatever checkout you are standing in, so the same commands
work across forges:

```sh
tea issues           # open issues on this repo
tea pr create        # open a pull request from the current branch
tea releases create  # cut a release
```

It also installs the **Profullstack skill**, by running the one-liner the site
publishes:

```sh
curl -fsSL https://profullstack.com/install.sh | sh
```

That writes [`profullstack.com/skill.md`](https://profullstack.com/skill.md)
once to `~/.agents/skills/profullstack/SKILL.md` and symlinks it into every
coding agent installed on the box — Claude Code, Codex, Gemini, qwen, opencode,
Crush, Goose, Amp, Cursor, Windsurf, aider-desk, Kilo Code — so whichever agent
you drive these commands with knows what this shop builds and how before it is
asked anything. A skill is Markdown and belongs to no vendor; only the
directory an agent reads does, which is why one copy and twelve links beats
twelve downloads. Nothing is created for an agent that is not installed.

Same bargain as the Stripe CLI: the commands and the agent that drives them
should arrive together, rather than the skill being a second curl nobody
remembers. The published script is fetched and run with no arguments rather
than reimplemented here, so a box gets exactly what the one-liner gives it and
this repo never decides which agents count. `PROFULLSTACK_INSTALL_URL` points it
somewhere else, `CLI_TOOLS_SKIP_SKILL=1` skips it, and an unreachable site warns
rather than failing the install.

It also installs the **companions** — commands this set ships but does not
implement, because they are distributed in their own right:

| | |
| --- | --- |
| `timer` | [`@profullstack/timer`](https://github.com/profullstack/timer) — track time against projects, for people and for agents |
| `billing` | [`@profullstack/billing`](https://github.com/profullstack/billing) — clients, rates and invoices from the hours the timer tracked |
| `bw` | [`@bitwarden/cli`](https://bitwarden.com/help/cli/) — read and write a Bitwarden vault: logins, notes and exports |
| `diskpush` | [diskpush.com](https://diskpush.com) — browse servers like FileZilla, transfer with rsync; incremental, resumable, server-to-server |
| `myna` | [mynaposter.com](https://mynaposter.com) — post, schedule and read across 25 social networks from a TUI |
| `devdb` | [terrablue/devdb](https://github.com/terrablue/devdb) — spin up a throwaway local database for development or testing |
| `kali` | [`@profullstack/kali`](https://github.com/profullstack/kali) — install a Kali-style web pentesting toolbelt on Debian/Ubuntu |
| `telnyx` | [`@telnyx/api-cli`](https://github.com/team-telnyx/telnyx-api-cli) — buy and wire phone numbers, send messages and drive calls |
| `qc` | [`@profullstack/qryptchat`](https://qrypt.chat) — qrypt.chat in the terminal: end-to-end encrypted (ML-KEM-1024) chat client, CLI and MCP server |

And one group that is installed only when you ask for it, with
`cli-tools companions --install mobile`:

| | |
| --- | --- |
| `adb` | [platform-tools](https://developer.android.com/tools/adb) — talk to Android devices and emulators: install, log, shell, port-forward. Brings `fastboot` |
| `expo` | [Expo CLI](https://docs.expo.dev/more/expo-cli/) — create and run Expo apps, with no project to hand |
| `eas` | [EAS CLI](https://docs.expo.dev/eas/) — build, sign and submit iOS and Android apps in the cloud, and ship OTA updates |

They are not `bin/*.ts` like everything else here for a reason: they run on
Windows, which this install cannot (it is symlinks into a git checkout executed
through an `npx tsx` shebang — `adb` is the one exception, and says so below),
and they are useful with no checkout at all —
under any agentic CLI, from a Dockerfile, on a box that has never heard of this
repository. Vendoring them to make one list tidier would cost them all of that.
So `cli-tools` is their front door, not their implementation.

Eight come from npm. `bw` was the first companion that is nobody's but its
vendor's — `adb`, `expo`, `eas` and `telnyx` are the others — and it earns the place on
the same terms as the rest: published, self-installing, useful on a box with no
checkout. It covers the secrets `cli-tools` deliberately does not — the `vault` helpers read a logicsrc
team vault of shared API keys, which is a different thing from one person's
passwords. Note that its binary is `bw` while its package is `@bitwarden/cli`:
the two need not match, which is why the binary name is stated rather than
parsed off the package.

`diskpush` and `myna` come from their own installers, which is
not a lesser arrangement: one command places a desktop application and a CLI
together and decides between them by what the machine can actually run. diskpush
is installed with `--cli-only`, because a command-line toolbelt asking for a
server should not be answered with 100MB of Electron. myna's installer places a
binary with its runtime compiled in, checked against a published checksum, so it
needs no Node on the box at all — and it is the one command here that posts in
public, which is why `cli-tools` installs it but never touches the accounts:
`myna login` does the credential handling, into an encrypted vault of its own.

`devdb` is a Go program, and comes by `go install` because it is published as a
module rather than to a registry — that is simply how that ecosystem ships a
command. It is also the wider door here rather than the narrower one: its
releases carry linux and darwin binaries only, while `go install` builds for
whatever the box is, Windows included, which is exactly the reach a companion
is for. It is the one command in this set with a run-time precondition — a
container runtime, Docker or Podman or OrbStack — and that stays devdb's to
state rather than ours to install: quietly putting a container daemon on
somebody's box would be the surprise `link` refuses everywhere else. It needs a
Go toolchain to install and none to run, and `go install` refetches and rebuilds
every time, so install and update are the same command as with the rest.

`kali` is a front door in the truest sense: the package installs one command,
and that command is itself an installer — it puts a Kali-style web pentesting
toolbelt (nmap, nuclei, ffuf, sqlmap, zaproxy and the rest) onto a plain
Debian/Ubuntu box, choosing apt, `go install`, gem, snap or a release binary per
tool, so there is no need to run Kali itself. The tools are dual-use, which is
the point of keeping it a front door: it equips a box you are authorized to
test, and nothing about a target lives in this repository.

`telnyx` is here because the alternative is a web portal, and a phone number
bought by clicking is a number nobody can reproduce. `telnyx number search
--type toll_free`, `telnyx number order`, `telnyx call dial` — standing a
number up, and wiring it to something, as commands you can put in a script.
Note which package it is: Telnyx publishes two CLIs and both put `telnyx` on
PATH, so this is a choice about which rather than a chance to have both.
`@telnyx/cli` is generated from their OpenAPI spec over the whole API surface
and its own repository documents `go install` as the way to get it;
`@telnyx/api-cli` is the curated Node one, published to npm as a first-class
artifact, and its commands read like a person's. Like `myna` and `eas` it stays
a front door: `telnyx auth setup` writes the key to `~/.config/telnyx`,
`TELNYX_API_KEY` covers a box where an interactive prompt is not on offer, and
nothing about the account lives here.

`adb` is the odd one, and the reason there is a fourth kind of install. It is
not on npm — what is published under those names is either a Node
reimplementation of the wire protocol or somebody's mirror of Google's zip, and
a debugging bridge that gets a root shell on every attached device is the last
thing to take from a mirror. Google publishes no installer either, only
`platform-tools-latest-<os>.zip`. So `scripts/install-archive.ts` fetches it,
unpacks it under `vendor/platform-tools` and links `adb` and `fastboot` — the
same arrangement `install.sh` already has with the Stripe CLI, moved somewhere
`cli-tools update` can reach. An `adb` already on PATH, apt's or an Android
Studio SDK's, is left alone rather than shadowed; `--force` is how you say
otherwise, and it names what it is now competing with. There is no checksum to
check, which is worth saying rather than quietly skipping: Google publishes none
beside that alias, so the guarantee is TLS to dl.google.com and the sha256 of
what landed is printed. It needs `unzip` (or `bsdtar`) on the box, and there is
no Windows entry on purpose — this install is symlinks into a vendor directory,
which is not how a command reaches PATH there. Use Android Studio's SDK Manager.

`expo` and `eas` are why groups exist at all. The Expo CLI has no package of its
own: it ships inside `expo`, and Expo's own advice is `npx expo` from inside a
project so the CLI matches that project's SDK — this global copy is for the
other half, creating an app before a project exists. `eas` is the half that is
meant to be global, since builds, signing, store submission and OTA updates all
happen on their infrastructure; like `myna` it is a front door and `eas login`
does the credential handling. Between them they are about half a gigabyte, which
a web server has no use for, so they are installed on request rather than by
`link` — the same judgement `diskpush --cli-only` gets. `cli-tools update`
follows the same rule: it updates the mobile commands you have and never adopts
the ones you do not.

Deliberately not here, for native mobile work: `scrcpy` (mirror and control an
Android screen) is a distro package — `apt install scrcpy` or `snap install
scrcpy`; the Android `cmdline-tools` that carry `sdkmanager`, `avdmanager` and
the emulator want a JDK and a licence-acceptance flow, which is Android
Studio's job; and [Maestro](https://maestro.mobile.dev)'s installer is a bash
script that appends to your shell rc files and needs Java, which is not a thing
this should do to a box on your behalf — `curl -Ls https://get.maestro.mobile.dev
| bash` if you want it.

All four kinds are idempotent, which is what lets install, re-install and update be
the same command. `CLI_TOOLS_NO_COMPANIONS=1` skips them, and a failure warns
rather than failing the install.

With moshcode on the box, the same thing:

```sh
moshcode install cli-tools     # then /cli-tools … in the pit
```

That is now the one-liner that also gets you `/timer` and `/billing` in the
pit: moshcode hands both straight to these CLIs once they are installed.

Check what landed, and wire up the pit aliases:

```sh
cli-tools list                 # * runs from here, ! is shadowed by another copy
cli-tools companions           # every companion, and whether it is on PATH
cli-tools companions --install # install the missing ones (--force updates all)
cli-tools aliases --install    # /aff /blog /free /merge /names /prs /speak /update /web /whois
cli-tools config               # API keys: what is set, and where it came from
cli-tools update               # git pull, reinstall, relink, update companions
cli-tools autoupdate --install # …or have a timer do that daily
```

`cli-tools unlink` deliberately leaves the companions installed: they are
ordinary global npm packages that work without this checkout, so unlinking the
repository is no reason to take them off the machine.

### Keeping it current

`cli-tools autoupdate --install` writes a systemd **user** timer that runs
`cli-tools update --auto` once a day — `--hours N` to change the interval,
`--remove` to take it away, bare `autoupdate` to see when it last ran.

`update --auto` is mostly a set of reasons not to act, and deliberately so. The
install is symlinks into a working tree, so updating moves your actual checkout;
an unattended pull that discards work is much worse than a command being a day
old. It proceeds only on a clean tree, on the default branch, with nothing
unpushed, and only when genuinely behind — and names the blocker otherwise, on
stderr, which is the journal when a timer runs it:

```sh
cli-tools update --auto --force        # ignore the once-a-day stamp
journalctl --user -u cli-tools-update  # what it decided, and why
```

A checkout parked on a feature branch is therefore left alone. That is the
design rather than a failure.

The unit **carries your current `PATH`**, because a user unit otherwise starts
with roughly `/usr/bin:/bin` while every command here runs through a `npx --yes
tsx` shebang whose node is usually a version manager's shim under `$HOME`. Get
that wrong and the timer fires perfectly on schedule, fails to find node, and
nothing anywhere looks broken. Note also that **user timers stop at logout**
unless lingering is on (`loginctl enable-linger`, which needs root);
`Persistent=true` means it catches up at the next login instead.

<details>
<summary>From a clone, for development</summary>

```sh
git clone git@github.com:profullstack/cli-tools.git ~/src/profullstack/cli-tools
cd ~/src/profullstack/cli-tools
pnpm install
pnpm link:bin
```
</details>

`link:bin` symlinks every `bin/*.ts` into `~/.local/bin` without the extension,
so `gh-prs-merge` is a real command. (Not named `link` — that is a pnpm builtin,
and `pnpm link` would run pnpm's own command instead of this one.) Make sure the
directory is on `PATH`:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

### Migrating from `profullstack/scripts`

These names already exist in `~/.local/bin` pointing at `~/scripts/bin`, so a
plain `pnpm link:bin` reports them as not-ours and changes nothing. To take them
over:

```sh
node scripts/install-links.mjs --dry-run --force   # see exactly what would move
node scripts/install-links.mjs --force             # do it
```

`--force` replaces a *symlink*. A real file of the same name is still refused —
clobbering someone's actual binary to install a convenience is not a trade a
script gets to make on its own.

To go back:

```sh
pnpm unlink:bin                                               # remove ours
ln -sf ~/scripts/bin/gh-prs-merge ~/.local/bin/gh-prs-merge   # and so on
```

## API keys

Six commands here call a paid API: `generate-names` and `free-names` (OpenAI
or Anthropic), `ask-web` (Perplexity), `websearch` (Cloudflare) and `tts` (ElevenLabs). Store the keys once, and nothing
has to carry them in an environment again:

```sh
cli-tools config pull              # import them from the logicsrc team vault
cli-tools config set openai        # or set one by hand; the value is never echoed
cli-tools config                   # what is set, and which source is winning
cli-tools config unset openai
```

### From the team vault

`cli-tools config pull` decrypts the shared logicsrc vault and imports the keys
these commands use — the fastest way to set a new machine up, and the way a
rotated key reaches it:

```sh
cli-tools config pull
# config: imported OPENAI_API_KEY (sk-pr…ZyAA (164 chars))
# config: imported ANTHROPIC_API_KEY (sk-an…uAAA (108 chars))
# 11 other key(s) in the vault were left there
```

It defaults to `profullstack/profullstack-sharable-keys--prod`, overridable with
`CLI_TOOLS_VAULT_TEAM`, `CLI_TOOLS_VAULT_PROJECT` and `CLI_TOOLS_VAULT_ENV`.
It also reads `profullstack/riotcoder--prod` for the NVIDIA keys alone
(`NGC_API_KEY`, `NGC_ORG`, `NVIDIA_API_KEY`), since that account belongs to the
riotcoder identity; a vault you cannot read there is reported and skipped, and
the shared vault wins where both have a key. `EXTRA_VAULTS` in `src/vault.ts`
is the list.
Needs the `logicsrc` CLI and a login (`moshcode install secrets`, then
`logicsrc login`); if it is missing, the error says so rather than failing
obscurely.

**It imports only the keys these commands read, and leaves the rest in the
vault.** Copying a whole vault down would make the local file a second copy of
every team secret that nobody remembers to invalidate — which is the thing the
vault exists to avoid. The vault stays the authority; this is a cache of the
handful of keys these commands actually read.

`logicsrc teams pull` can only write a decrypted `.env` to a path, so the
plaintext exists for the length of one read: it goes to a `0700` temporary
directory and is removed in a `finally`, including when the pull or the parse
fails.

Keys live in `~/.config/cli-tools/credentials.json`, written `0600` in a `0700`
directory (`$CLI_TOOLS_CREDENTIALS` overrides the path). Nothing prints a whole
key back — `config` shows a masked preview and a length, which is enough to tell
two keys apart and not enough to use one. `--json` is machine-readable and
carries the same masked previews, not the values.

| Key | Variable | Used by |
| --- | --- | --- |
| `openai` | `OPENAI_API_KEY` | `generate-names`, `free-names` |
| `anthropic` | `ANTHROPIC_API_KEY` | `generate-names`, `free-names` |
| `perplexity` | `PERPLEXITY_API_KEY` | `ask-web` |
| `openrouter` | `OPENROUTER_API_KEY` | `terms` (or `openai` / `anthropic`: any one) |
| `jina` | `JINA_API_KEY` | `terms`, optional: pages only a browser can render |
| `elevenlabs` | `ELEVENLABS_API_KEY` | `tts` |
| `porkbun` | `PORKBUN_API_KEY` | `porkbun` |
| `porkbun_secret` | `PORKBUN_SECRET_API_KEY` | `porkbun` |
| `moshcode` | `MOSHCODE_API_KEY` | `shorten` |
| `resend` | `RESEND_API_KEY` | `mail`, as the fallback sender |
| `forwardemail` | `FORWARDEMAIL_API_TOKEN` | `fe` (also read straight from the shared vault) |
| `proxiware` | `PROXIWARE_API_KEY` | `proxy status` |
| `proxiware_proxy_user`, `proxiware_proxy_password` | `PROXIWARE_PROXY_USER`, `PROXIWARE_PROXY_PASSWORD` | `proxy` |
| `webshare` | `WEBSHARE_API_KEY` | `proxy` (status, and the proxy login when no user/password is set) |
| `webshare_proxy_user`, `webshare_proxy_password` | `WEBSHARE_PROXY_USER`, `WEBSHARE_PROXY_PASSWORD` | `proxy` |
| `hproxy` | `HPROXY_API_KEY` | `proxy` (status, and generated lines when no user/password is set) |
| `hproxy_proxy_user`, `hproxy_proxy_password`, `hproxy_plan_id` | `HPROXY_PROXY_USER`, `HPROXY_PROXY_PASSWORD`, `HPROXY_PLAN_ID` | `proxy -p hproxy` |
| `ngc`, `ngc_org` | `NGC_API_KEY`, `NGC_ORG` | `ngc` (when it has no key of its own), `nim` (last resort) |
| `nvidia` | `NVIDIA_API_KEY` | `nim` |

A key earns a row here by being read by a command in this repository, not by
being a key the team owns. The vault holds more than twice as many; the rest
stay in it.

**The environment wins over the file.** A key exported in your shell or injected
by CI overrides a stored one, so a one-off `OPENAI_API_KEY=… generate-names …`
still behaves. Because that is otherwise invisible — you store a key, and the
old one keeps being used — `cli-tools config` reports the *source* of each key
rather than only whether one exists, and says so explicitly when a stored value
is being shadowed.

A value can be passed inline (`cli-tools config set openai sk-…`) for scripts,
and piped (`… | cli-tools config set openai`) when there is no TTY. Inline is
the worst of the three: it lands in shell history and in `ps`, so the command
warns when you use it interactively.

This is a machine-local credential store, the same kind of thing as
`~/.aws/credentials` — not a `.env`, not something to copy between machines, and
not where a production secret belongs. A secret that a deployed service needs
goes on that service, with your vault as the record.

## Usage

### `gh-prs`

Lists open pull requests across any number of organizations and personal
accounts, newest first, as an aligned table. In a capable terminal the PR number
and URL become clickable.

```sh
gh-prs --orgs profullstack,moshcoder,h4kr,infernetprotocol
gh-prs --users octocat
gh-prs --orgs profullstack --users octocat --limit 50
gh-prs --orgs profullstack --no-links          # plain text, for piping
```

### `gh-local-gate`

Runs a repository's checks on this machine and posts the result on the head
commit as a GitHub commit status named `local-gate`.

```sh
gh-local-gate -- scripts/ci-local.sh     # success or failure lands on HEAD
gh-local-gate -- pnpm test
```

It exists for one situation: GitHub refusing to start a workflow. Twice the
whole org's Actions jobs have failed before their first step with "The job was
not started because your account is locked due to a billing issue". The checks
on a pull request are then red, nothing was tested, and no push changes that.
The same steps run here are the test that did not happen.

`gh-prs-merge --apply` merges a PR in that state when its head commit has a
green `local-gate` status and every check that did run is green. It never
stands in for a check that ran and failed.

It refuses to run with uncommitted changes (the gate would test something
other than the commit) or before the commit is on GitHub, and it exits with
the gate's own code.

### `gh-prs-merge`

Walks the same scopes and squash-merges every PR that qualifies, oldest first.
**Dry run by default** — nothing changes until you pass `--apply`.

```sh
gh-prs-merge --orgs profullstack                      # report only
gh-prs-merge --orgs profullstack --apply              # merge what qualifies
gh-prs-merge --orgs profullstack --apply --fix        # repair, then merge
gh-prs-merge --orgs profullstack --apply --fix --fix-wait 900
```

A PR is merged only when all of these hold:

- it is open, and not a draft (or was successfully marked ready)
- `mergeable` is `MERGEABLE` and `mergeStateStatus` is `CLEAN`
- at least one CI check exists, unless `--allow-no-checks`
- every check is `pass` or `skipping`
- the head commit has not changed when the merge is submitted

That last one is the safety property. Between reading the checks and submitting
the merge, someone can push; `--match-head-commit` means the merge lands on the
commit that was actually verified or not at all. There is deliberately no
`--admin`, so branch protections stay enforced.

#### `--fix`

A skip is not always a verdict on the PR. Two were once skipped as
`mergeStateStatus=UNSTABLE` purely because a check had not reported yet —
nothing was wrong with either, and both merged unchanged minutes later.

`--fix` repairs a repairable skip **once**, then judges the PR again against the
identical rules. It requires `--apply`, because every repair writes.

| Blocker | Repair |
| --- | --- |
| checks still running | Wait for them to settle, up to `--fix-wait` (default 600s) |
| `mergeStateStatus=BEHIND` | Ask GitHub to merge the base branch in |
| `mergeable=CONFLICTING` | Same request; succeeds when the base merely moved |

What it will not do is as much of the design:

- **A conflict GitHub declines to merge is left alone**, and the message it gave
  is printed as `FIXME`. Resolving one means choosing between two authors'
  intent, and a batch tool that guesses produces a merge nobody wrote and nobody
  reviewed.
- **A check that ran and failed is a result, not an obstacle.** Retrying until it
  passes is how a flaky suite becomes a green one that means nothing.

### `gh-pulse`

What moved on GitHub since yesterday, ranked, with traffic. Every repo the
`gh` token can see (yours plus every org you belong to, forks excluded) is
checked for movement since the previous run: stars, forks, commits, pull
requests, issues, releases, and the traffic GitHub shows at `/graphs/traffic`
(views, unique visitors, clones, referrers, popular content). Repos with
movement are ranked by a weighted score; each comes with its traffic, the top
ones with a 14-day chart, and new or lost followers are named.

```sh
gh-pulse                       # the daily run: scan every repo, email, snapshot
gh-pulse --dry-run             # scan and write the daily report, send nothing
gh-pulse --range week          # what moved in the last 7 days, to stdout
gh-pulse --range year --send   # the same for a year, emailed
gh-pulse --since 2026-09-01    # any start date
gh-pulse show                  # the TUI: ranges and filters are clickable
gh-pulse show --range quarter  # start on a range
gh-pulse open [--range all]    # the HTML report, in the browser
gh-pulse text [--range month]  # plain text
gh-pulse json [--range day]    # JSON (what `show` reads)
gh-pulse --repo profullstack/nixamp --range week   # one repo, for a look
```

The same report reaches every surface: the email (HTML with inline charts,
through Resend), the terminal (`show`, built on hqtui), the browser (`open`),
and pipes (`text`, `json`). The moshcode pit alias is `/pulse`.

**Ranges.** `hour`, `day`, `week`, `month`, `quarter`, `year` and `all` (also
`1h`, `24h`, `7d`, `30d`, `90d`, `365d`), or `--since` a date. A range scan
pulls the events live from GitHub for the whole range (commits, PRs, issues,
releases, who starred and forked, walking as many pages as the range
deserves) and the traffic from the ledger of daily snapshots, which is the
only place GitHub's fourteen-day traffic window survives: the longer the
daily run has been going, the further back `year` and `all` can see, and the
report says exactly which days it covers. A range scan never moves the daily
baseline. `show`, `open`, `text` and `json` reuse a range report under an hour
old and scan otherwise. `hour` has hourly events but daily traffic, because
GitHub publishes nothing finer.

**In the TUI** the range row and the filter rows are clickable. Filters are
on/off toggles: which kinds of movement count (stars, forks, commits, PRs,
issues, releases, traffic), which owners, and private repos; a repo stays in
the list while at least one enabled kind moved for it, and keeps its rank.
Keys do the same: `h d w m q y a` pick a range, `l` returns to the latest
daily report, `1`-`7` flip the kinds, `p` flips private, `r` rescans, Tab
switches to History, `o` opens the HTML, `q` quits. Ranges load in the
background while the current view stays up.

GitHub publishes traffic in UTC-day buckets one to two days late, so "the last
24 hours" cannot be read off the clock. Each run instead counts the growth of
the 14-day buckets since the previous snapshot: exactly "since the last
email", and a skipped day widens the window rather than losing data. Every
run writes `~/.local/share/gh-pulse/snapshots/<date>.json.gz` (`GH_PULSE_DATA`
moves it) with the raw per-repo counts and buckets. GitHub keeps nothing past
14 days, so those files are the long-run history, and what `show` reads.

Scoring: star 5, fork 4, release 5, PR merged 3, PR or issue opened 2, commit
1 (capped at 25), unique visitor 1, unique cloner 1, clone 0.5, view 0.2. A
single clone or visitor in a day is treated as background noise; two unique
visitors or two unique cloners make a repo a mover on traffic alone.

Mail: `RESEND_API_KEY` from the environment, else from
`~/.config/logicsrc/shell.env` (the cron case). The sender must sit on a
verified Resend domain (`GH_PULSE_FROM`, default `pulse@profullstack.com`);
`GH_PULSE_TO` or `--to` names the recipient, falling back to the committer
email. A crash sends a plain FAILED mail so a broken cron is never silent. A
daily entry:

```
5 13 * * * $HOME/.local/bin/gh-pulse >>$HOME/.local/share/gh-pulse/cron.log 2>&1
```

### `scorecard`

One weekly read across the fleet, built from the tools that already know the
numbers: `crawlproof dashboard --json` for traffic and ads, `myna dashboard
--json` for what went out. Nothing is recomputed here that one of them can
answer.

```
scorecard                  # the report, to stdout
scorecard --send           # the same, emailed, snapshot kept
scorecard --range 30       # a month instead of a week
scorecard --json           # the snapshot
scorecard --no-save        # do not write this run into the ledger
```

The line it exists to draw is internal traffic. Most of the biggest referrers
on this fleet are our own properties sending people to each other, which is
real engagement and is not acquisition, so those are split out and the rest is
totalled as `acquired`.

The source column counts events, not visitors, and runs about twelve times the
visitor count. The report says so rather than leaving two different units in
one table to be read as one.

Week over week needs a previous week. Snapshots go in
`~/.local/share/scorecard` and the first run says it has nothing to compare
against instead of printing changes against zero. A weekly entry:

```
30 13 * * 5 export PATH=$HOME/.local/bin:$HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin; $HOME/.local/bin/scorecard --send >>$HOME/.local/share/scorecard/cron.log 2>&1
```

### `gh-prs-fix-all`

Looks at every open threatcrush-scan pull request and fixes the ones broken
because of us. Reports the rest and leaves them alone.

```sh
gh-prs-fix-all                 # fix ours, report theirs
gh-prs-fix-all --dry-run       # change nothing, just say what stands
gh-prs-fix-all owner/name ...  # only these
```

The name says fix-all and it will not fix all, deliberately. Pushing to a fork
sets off whatever the upstream repo runs on push, so their suite goes red
against a commit that only added files under `.github/`. Those are reported,
never touched.

### `tcfeed`

```sh
tcfeed                              # the 50 newest posts
tcfeed 100                          # more of them
tcfeed --forget                     # look at everything again next time
tcfeed pr owner/name [--dry-run]    # install the scan workflow
tcfeed check [--fix]                # how are the open requests doing
```

The scanner itself lives in the threatcrush checkout, so this is a launcher.
Point it elsewhere with `TCFEED_REPO`; every other `TCFEED_*` variable is read
by the script it launches and works unchanged.

### `generate-names`

Turn a sentence describing a product into a long list of candidate names, ready
to pipe into `domainfree`.

```sh
generate-names "a registry that checks whether Lean proofs actually compile"
generate-names "a tool that finds dead states in agent graphs" -n 1000 --tld dev
generate-names "an open directory of independent blogs" | domainfree
```

**It asks the model for vocabulary, not for a thousand names.** One cheap call
returns ~40 head words and ~40 modifiers; the cross product is expanded locally
and shuffled. Asking a model for 1,000 names directly repeats itself within a
few hundred, drifts off-brief, and costs far more — and the call count here is
the same whether you ask for 10 names or 10,000.

Needs a key — `cli-tools config set openai` stores one (see [API
keys](#api-keys)), and `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` still work and
take precedence. Whichever provider has a key is used; OpenAI wins if both do.
Defaults are the frontier tier on each side (`gpt-5.6-sol` / `claude-fable-5`)
and are overridable with `--model`.

| Flag | Effect |
| --- | --- |
| `-n, --count N` | how many names to print, default 1000 |
| `--tld TLD` | extension to append, default `com` |
| `--words N` | 1 or 2 English words per name, default 2 |
| `--provider P` | `openai` or `anthropic`, default whichever key is set |
| `--model M` | override the model |
| `--seed N` | shuffle seed; the same seed reproduces the same list |
| `--timeout MS` | API timeout, default 60000 |

Names go to stdout and the summary to stderr, so the output pipes cleanly.

### `free-names`

`generate-names "..." | domainfree` as one command: describe the thing, get back
only the names nobody has registered.

```sh
free-names "a desktop app that syncs over rsync, --partial and --archive"
free-names "an open directory of independent blogs" -n 200 --words 1
free-names "a registry that checks Lean proofs" --tld dev --all
```

It exists because a pipe cannot be aliased. A moshcode pit alias appends what
you typed to the end of its expansion, so `/names "a desktop app"` against
`generate-names -n 100 | domainfree` would put the description *after*
`domainfree`. The only workarounds are a shell function stored in a config file,
which is the thing this repository exists to avoid — so the composition became a
command, and `/names` stays a thin alias pointing at it.

The default count is **100**, not `generate-names`' 1000: every candidate here
costs a registry lookup rather than a line of output, and a thousand RDAP
lookups against rate-limited servers turns a ten-second command into a
multi-minute one. Both halves behave exactly as they do separately — one small
API call for vocabulary, availability read from RDAP — and an indeterminate
lookup is never reported as available.

It takes the flags of both, with `--timeout` kept for the registry (matching
`domainfree`) and `--api-timeout` for the model.

### `domainfree`

Bulk domain availability, straight from the registry. Prints only the names you
can actually buy, one per line, so it pipes into anything.

```sh
domainfree sorrycheck.com sinkstate.com
domainfree --file candidates.txt
generate-names "a registry that checks Lean proofs" | domainfree --jobs 24
printf '%s\n' sorry{check,lint,scan}.com | domainfree
domainfree --all example.com          # show TAKEN rows too
```

Availability is read from **RDAP, never inferred from DNS**, because DNS cannot
tell registration apart from configuration:

- a parked domain resolves fine and is taken;
- a domain registered with no nameservers returns `NXDOMAIN` — identical to a
  name nobody owns.

Measured over 8,513 generated candidates, the DNS shortcut
(`dig NAME | grep "ANSWER: 0"`) reported 20 registered domains as free while
missing none that were genuinely free. `oubliette.com` is the instructive one:
registered in 1996, paid through 2034, three nameservers, no `A` record — so
`dig` says `ANSWER: 0` and it reads as available. Fine as a cheap prefilter,
useless as a buy signal.

Lookups run through a fixed-size pool (16 by default; about 8,500 names in 45
seconds). Anything indeterminate — a 429, a 5xx, a timeout — is retried once
and then reported as `ERR:<code>`, never as available, and the exit status is
`2` so an unknown cannot be mistaken for a free name.

| Flag | Effect |
| --- | --- |
| `-f, --file FILE` | read names from FILE, one per line (`-` for stdin) |
| `-j, --jobs N` | parallel lookups, default 16 |
| `-t, --timeout MS` | per-lookup timeout, default 20000 |
| `-a, --all` | print every name as `STATUS domain`, not just the free ones |
| `-q, --quiet` | suppress the summary, which is written to stderr |

The summary goes to stderr and the names to stdout, so `domainfree -f in.txt |
wc -l` counts what you can buy. For a deep look at one name rather than a
verdict across thousands, use `domainjson`.

### `domainjson`

One JSON object on stdout: `{ name, rdap | moshpit, dns }`.

```sh
domainjson example.com
domainjson --name example.com
domainjson --registry https://pit.moshcode.sh --timeout 4000 example.hacker
domainjson -s https://rdap.example example.com     # OpenRDAP flags pass through
```

Names ending in a Moshpit TLD are served from the registry API; everything else
goes through OpenRDAP. Either way `dig` adds records, hosts, reverse lookups and
per-nameserver AXFR attempts. Errors are JSON too — a tool whose output gets
parsed should not change shape when it fails.

### `explee`

Explee's app takes your CSV once, when a campaign is created; there is no
"import more leads" on an existing campaign, in the app or the API. `explee
import` does the next best thing: a new campaign in the same project, with the
brief (first email, follow-ups, language) copied from the campaign you name.
Explee drops anyone the project already contacted, so overlapping CSVs are safe.

```sh
user-export --clean --no-resend --format explee -o more.csv        # or any CSV with these columns
explee import more.csv --project 38837 --brief-from 222092 --dry-run   # check the file
explee import more.csv --project 38837 --brief-from 222092             # import and wait
explee status <task_id>
```

The project and campaign ids are in the app URL: `/p/<project>/segments/<campaign>`.
Columns by name: `email`, `first_name`, `last_name`, `company_domain`, `job_title`
(required; rows without them are listed and left out, since Explee would skip
them silently), `linkedin_url`, `company_name`. The key is `$EXPLEE_API_KEY`, or
a reference in `$EXPLEE_API_KEY_REF` (`vault:<team>/<project>/<env>/<KEY>`).
Importing is free; sending is billed by Explee.

### `fe` and `dealsubs`

`fe` manages Forward Email aliases (profullstack.com, c0upons.com) with an account
API token, since on a paid plan an alias exists only in the account and the
dashboard login is behind Turnstile. `ensure` is idempotent and only adds
recipients, so cron can call it:

```sh
fe ls c0upons.com
fe ensure submit@c0upons.com https://c0upons.pwa.pit.world/api/webhooks/email --key-from-vault c0upons--prod:INBOUND_EMAIL_SECRET
```

`dealsubs` subscribes one inbox to the coupon and deal newsletters in
`data/deal-newsletters.json`, driving TronBrowser: it finds the email box (following a
same-site "newsletter" link when the homepage has none), types, submits, and records
the verdict. Throttled per the site-automation rule: at most two tries per site, a week
apart, never again after success or a CAPTCHA, three per run, eight a day, one run at a
time. `dealsubs probe --all` checks the catalog without submitting anything.

`scripts/coupons-intake.sh` ties them together for cron: ensure the aliases, prove once
with a real test mail that the inbox reaches the c0upons intake, then `dealsubs run`.

### `porkbun`

Domains and DNS at Porkbun, without the dashboard.

```sh
porkbun ls example.com                                   # the zone, apex first
porkbun ls example.com --type TXT                        # one type
porkbun set example.com www CNAME app.up.railway.app     # create, or edit in place
porkbun set example.com @ ALIAS app.up.railway.app       # apex, via Porkbun's ALIAS
porkbun rm example.com www --type CNAME --yes
porkbun unpark example.com                               # stop the parking page winning
porkbun domains                                          # everything on the account
porkbun check example.com                                # available? at what price?
porkbun register example.com --max-price 20              # buy it
```

Write the host the way you would say it. `@`, an empty value and the bare domain
all mean the apex; `www` and `www.example.com` are the same record. Getting this
wrong is how you end up with `www.example.com.example.com`, so all four forms are
accepted and normalised.

`set` is an upsert: it creates the record, or edits the existing one **in place**,
keeping its id. The obvious alternative — delete then create — has a window where
the name does not resolve at all. When the value already matches it reports
`unchanged` and sends no write. If several records share a name and type (two TXT
values, a set of A records) it refuses rather than guessing which to overwrite.

`unpark` is the one worth knowing about. A domain you bought and left alone answers
with an `ALIAS` at the apex and a wildcard `CNAME`, both pointing at a
`*.porkbun.com` host — and **those records belong to a URL forwarding rule** rather
than standing on their own. So adding your own ALIAS beside them changes nothing:
the forward keeps winning, the new host never sees a request, and it looks exactly
like a broken deploy rather than a DNS problem. `unpark` deletes the forward, which
takes its records with it, then removes anything that survived. `--dry-run` prints
the plan first.

It is deliberately narrow about what counts as parking: only `ALIAS` and `CNAME`
records pointing at `porkbun.com`. The `MX` records at `fwd1.porkbun.com` are
Porkbun's *email forwarding* and the `NS` records are the zone's delegation —
sweeping either up would break mail or take the domain off the internet.

`register` spends real money, so it is built to make that hard to do by accident.
It resolves one plan — the TLD's rules, then availability and price — prints it,
and asks; the number in the prompt is the number sent to the registrar, because
it is the same number. `--dry-run` prices it and stops, `--max-price` refuses
anything dearer (a premium name can be hundreds), and a promotional first year is
called out because it is not what you will pay next year. WHOIS privacy is on
unless you pass `--no-whois-privacy`, and a TLD that cannot do privacy is refused
rather than quietly publishing your address.

**It spends prepaid Porkbun credit, and there is no card behind it.** A zero
balance cannot register anything, however valid the request, so `register` stops
on short funds and says how much is missing rather than reporting a vague
refusal. Porkbun gates API registration behind three further account facts, none
of which any read endpoint exposes: a verified email *and* phone, at least one
registration placed previously, and the name not being premium — premium is
website-only at any price.

Before charging anything it runs Porkbun's **own** pre-flight (`dryRun`), which is
the only way to see the account-level gates — funds, the monthly API spend cap and
whether the account is verified at all. No read endpoint reports those, so a local
check cannot substitute. `--dry-run` stops after it. The real purchase carries an
`Idempotency-Key`, because a create that times out has probably still registered
the domain and the natural retry would buy a second year.

Refusals keep Porkbun's structured `code`, `hint` and `next_action.url`, so
`VERIFICATION_REQUIRED` prints what would clear it, where, and that retrying will
not help — rather than one sentence that reads like a transient and invites six
more attempts.

Two things about it. Availability is **rate limited to one check per ten seconds**,
which is why the price is fetched once and carried rather than re-checked just
before buying. And prices are quoted as dollar strings while `/domain/create`
wants integer cents that match the quote exactly — `parseFloat('11.08') * 100` is
`1107.9999999999998`, so the conversion is done as text and never becomes a float.

Two Porkbun-specific traps the errors call out by name. Every call is a `POST`
with the credentials in the body, and **`status` is a field rather than the HTTP
code**: a bad key, an unknown domain and a malformed record all return `200 OK`
with `{"status":"ERROR"}`, so checking the response code reports success for all
three. And API access is **off per domain** until you switch it on in that
domain's settings — a key that pings fine still gets `Invalid domain` until you do.

### `mail`

The inbox from the terminal, for more than one account: list and search over
IMAP, read, reply in the thread, send over SMTP with Resend as the fallback,
and mark, file or delete without a browser tab.

```sh
mail providers                                # every host built in, and the password each wants
mail login gmail you@gmail.com                # says "app password", checks IMAP + SMTP, stores it
mail login you@yourdomain.com                 # provider read off the domain's MX records
mail login forwardemail you@x.com --as work --default
mail login custom you@x.org --imap-host imap.x.org --smtp-host smtp.x.org --starttls
mail accounts pull                            # or import accounts from the cli-tools-mail vault

mail ls                                       # newest 25, default account
mail ls -a all --unread                       # unread across every account
mail search from:substack is:unread
mail search -a all "pottery" since:2026-09-01
mail read 4213                                # headers, then text; marks it read
mail reply 4213 --body "Thanks."              # quoted, threaded, to the Reply-To
mail reply 4213 --all --file answer.md --draft
mail send --to a@x --subject Hi --body B --attach deck.pdf
mail mark 4213 --flag
mail archive 4213
mail rm 4213                                  # to Trash; --purge --yes to expunge
```

Accounts are configuration, not code — this repository is public and names
nobody. They live in `~/.config/cli-tools/mail.json` (0600), and
`mail accounts pull` imports them from the `cli-tools-mail` team vault as
`MAIL_<NAME>_EMAIL`, `_PROVIDER` (a provider name below, or `custom`),
`_PASSWORD`, optional `_NAME`, `_USER`, `_IMAP_HOST`, `_IMAP_PORT`, `_IMAP_SECURE`,
`_SMTP_HOST`, `_SMTP_PORT`, `_SMTP_SECURE`, `_TLS_CA`, and `MAIL_DEFAULT`. An
exported `MAIL_<NAME>_PASSWORD` wins over the stored one; `mail accounts` says
which source is in effect and never prints a password.

Fifteen providers are built in — Forward Email, Gmail / Google Workspace, Yahoo,
AOL, iCloud, Fastmail, Zoho, Proton (through Proton Mail Bridge on localhost),
GMX, Yandex, mail.com, Posteo, mailbox.org, Migadu and Purelymail — each with
its hosts, ports and the *kind* of password it takes, because that is what
stalls a first login: Gmail, Yahoo, AOL, iCloud, Fastmail and Yandex refuse the
account password over IMAP and want a generated app password, Forward Email
wants the per-alias one, Proton wants the one its Bridge shows. `mail login`
says which before asking, tries IMAP and SMTP, and stores nothing on a refusal.
The provider is read off a webmail address, or off a custom domain's MX records
(a domain hosted at Google, Zoho, Fastmail, Proton, iCloud or Forward Email
needs no `--provider`). Outlook.com and Microsoft 365 are listed as unreachable:
Microsoft takes only OAuth2 now, and app passwords no longer count; Tuta and HEY
have no IMAP at all. `custom` takes explicit hosts, with `--starttls` and
`--imap-starttls` for the odd server. Certificate verification is never switched
off: a host that signs for itself, such as Proton Mail Bridge on localhost, is
handled by pinning its certificate (`--tls-ca cert.pem`, or the copy Bridge keeps
at its usual path, found automatically).

Sending is SMTP with the account's password. If the *pipe* fails — refused
login, dead host — Resend carries the message when `RESEND_API_KEY` is stored
(`cli-tools config pull`) and the domain is verified there, and a copy is filed
to Sent over IMAP because Resend never files one. A refused *message* is never
retried on the other path. A webmail address (gmail.com and friends) cannot be
verified at Resend, so a Gmail account sends over SMTP only. `--via smtp|resend`
pins one and refuses rather than swapping; `--draft` files to Drafts instead.

### `cal`

The calendar from the terminal, over CalDAV: the agenda for today, the week or
a range, one event in full, add one, remove one.

```sh
cal providers                                 # every host built in, and the password each wants
cal login icloud you@icloud.com               # says "app password", finds the calendars, stores it
cal login forwardemail --like work            # borrow the `mail` account's address and password
cal login custom you@x.org --url https://cloud.x.org/remote.php/dav   # Nextcloud, Radicale, Baïkal …
cal accounts pull                             # or import from the cli-tools-cal vault

cal calendars
cal ls                                        # the next 7 days, every calendar
cal ls --today | --tomorrow | --week | --days 30 | --from 2026-10-01 --to 2026-10-15
cal ls -c Work --json                         # one calendar; uids are in the JSON
cal show <uid>
cal add "Dentist" --at "tomorrow 9:30"        # one hour, first calendar
cal add "Offsite" --at 2026-09-10 --all-day --for 2d --where "Lake house"
cal rm <uid>                                  # shows it, asks, then deletes; --yes skips the question
```

Nine providers are built in — Forward Email, iCloud, Fastmail, Zoho, Yahoo,
AOL, GMX, mailbox.org, Posteo — plus `custom` with a URL for any CalDAV server.
iCloud and Fastmail refuse the account password and want the app password their
mail already uses, which is what `--like` is for. Google Calendar, Outlook and
Proton are listed as unreachable: Google's CalDAV takes only OAuth2 (a Gmail app
password opens the mailbox, not the calendar), Microsoft has no CalDAV, Proton
has none on any plan.

No library: CalDAV here is PROPFIND for the principal and calendars, REPORT for
a window (the server expands recurring events, so a weekly standup lists on
every day it happens), PUT and DELETE to write. Accounts live in
`~/.config/cli-tools/cal.json` (0600) or the `cli-tools-cal` vault as
`CAL_<NAME>_EMAIL` / `_PROVIDER` / `_PASSWORD` (optional `_USER`, `_URL`) and
`CAL_DEFAULT`; `CAL_<NAME>_PASSWORD` in the environment wins. Times print in the
machine's zone.

Search takes `from:`, `to:`, `cc:`, `subject:`, `body:`, `since:`/`before:`/`on:`
(`YYYY-MM-DD`), `is:unread|read|flagged|answered`, and bare words for the text;
`--gmail` hands the whole query to Gmail's own search language instead.

### `blog-post`

Publishes to the plain-HTML blog at `~/public_html/blog`. That blog has no build
step and no CMS: writing a file *is* publishing. This exists because nothing
else catches a mistake before it is live.

```sh
blog-post new "A title" --description "The one-line feed summary"
blog-post new "A title" --description "..." --body draft.html
blog-post check          # posts that will break the feed
blog-post list           # every post with its date
blog-post feed           # regenerate feed.xml
blog-post config         # where your identity is read from, and what is in effect
```

`new` picks the next `NNN-post.html`, renders the smolweb-valid template,
splices the entry into the hand-maintained `index.html`, and runs the blog's own
`build-feed.mjs`. Point it elsewhere with `--dir` or `$BLOG_DIR`.

#### Your identity is configuration, not code

Nothing about *you* is baked into this repository. The byline, the site name,
the `rel="me"` links and any analytics or ad ids come from a config file, and
with none present a post renders with no byline, no identity links and **no
third-party scripts at all** — which is the only fully smolweb-valid output.

Copy [`blog.config.example.json`](blog.config.example.json) to whichever of
these suits, most specific first:

| Path | Use it for |
| --- | --- |
| `$BLOG_CONFIG` | a one-off, or CI |
| `<blog dir>/blog.config.json` | a second blog with its own identity |
| `~/.config/cli-tools/blog.json` | your own blog — the usual answer |

```json
{
  "siteTitle": "Your Blog",
  "siteUrl": "https://example.com/blog",
  "author": "Your Name",
  "disclosure": "<strong>How this was written:</strong> drafted with an AI assistant, then edited by me.",
  "links": [{ "label": "Mastodon", "href": "https://example.social/@you" }],
  "trackerSiteId": null,
  "adSlotId": null
}
```

`BLOG_SITE_TITLE`, `BLOG_SITE_URL`, `BLOG_AUTHOR`, `BLOG_DISCLOSURE`,
`CRAWLPROOF_SITE_ID`, `CRAWLPROOF_AD_SLOT` and `CRAWLPROOF_AD_FORMAT` override
the file. `links` is the only field with no environment equivalent.

`siteUrl` is what gives each post a self-referential `rel="canonical"`. These
posts get syndicated to dev.to and Hashnode, which point their canonical back
here, so without it the original is the one page in the set making no claim
about itself. Pass `--canonical` to `blog-post new` when the original genuinely
lives somewhere else; anything that is not an absolute http(s) URL is dropped
rather than repaired, because a canonical pointing somewhere wrong is worse
than none.

`trackerSiteId` and `adSlotId` are **accounts, not settings**: leave them null
unless they are yours. A shared id would meter your readers' pageviews and your
ad impressions into somebody else's account, which is why they are not defaults.

Run `blog-post config` to see which file was picked up and what it resolved to.

What it refuses to do:

- **Date a post in the future.** Such a post sorts above every real post, and
  readers that filter future items drop it entirely — so the feed looks like it
  stopped updating while the files on disk look perfect. This has happened:
  three posts sat 7–10 hours ahead and did exactly that. `--allow-future` is
  there if you genuinely mean to schedule.
- **Overwrite a post.** Two concurrent runs read the directory before either
  writes, so both pick the same number; the write uses `wx` and the loser fails
  loudly rather than silently replacing a post.
- **Skip the description.** It is the entire RSS summary.

`check` reports missing, unparseable and future dates, empty descriptions and a
missing `<h1>`, and exits non-zero, so it works as a pre-publish gate.

### `terms`

An AI lawyer for a site's terms of service and privacy policy. Give it a
domain or a link; it finds the terms, the privacy policy and the policies they
pull in (acceptable use, DPA, cookies, refunds, AI terms), reads every word,
and prints the verdict and risk score, what you agree to, the key terms
(liability cap, indemnity, arbitration, termination, auto-renewal, content
license, AI training), where your data goes, red flags with the clause quoted,
what to push back on, and what to take from them for our own terms.

```sh
terms stripe.com
terms https://example.com/legal/terms --as customer
terms example.com --context "we will send customer PII through their API"
terms example.com --provider openrouter --model anthropic/claude-sonnet-5.5
terms --file agreement.txt          # text you already have; - reads stdin
terms find vercel.com               # which documents it would read; no model
terms stripe.com --json | jq .report.red_flags
```

`--as` is whose side the advice is on: `business` (default: a company putting
the service in its product), `customer`, `developer` (building on its API) or
`vendor` (drafting your own terms). It runs on whichever of the `anthropic`,
`openai` or `openrouter` keys is set (`--provider` picks), defaulting to
`claude-opus-5-5`, `gpt-5.6-sol` or `anthropic/claude-opus-5.5`; with none, it
asks https://fineprint.agent.pit.world. A review reads 50-180k characters and
costs about $0.50 on Opus 5.5.

In moshcode it is `/terms <domain>`. The reading is
[@profullstack/fineprint](https://github.com/profullstack/fineprint), the same
code behind fineprint.agent, its own CLI and its MCP server. Not legal advice:
every claim carries the clause it rests on, so check them.

### `ask-web`

Answers a question from a live web search and prints the pages the answer came
from, numbered to match the `[n]` markers in the text:

```sh
ask-web "what is the latest Node LTS" --recency month
# The latest stable Node.js LTS version is v24.19.0.[3][5]
#
# Sources:
#   [1] Node.js — https://endoflife.date/nodejs (2026-08-06)
#   [3] Node.js 24.19.0 (LTS) — https://nodejs.org/en/blog/release/v24.19.0 (2026-08-03)
```

```sh
ask-web "…" --domains nodejs.org,github.com   # only these hosts
ask-web "…" --model sonar-pro                 # search wider
ask-web "…" --bare                            # prose only, for piping
ask-web "…" --json                            # answer and sources as JSON
```

It is not named `ask` because that name is already taken on `PATH` here, and a
command that shadows another one silently is worse than a longer name.

**The sources are the feature.** An answer whose `[1]` resolves to nothing is
indistinguishable from an answer that was invented, so two fields of the
response are treated differently on purpose: `citations` is a positional URL
list whose order *is* the numbering, while `search_results` carries the titles in
whatever order it likes and is joined on by URL. Numbering from `search_results`
would mislabel every source. When the answer cites a marker no source backs,
that is reported on stderr rather than dropped.

Answers go to stdout and status to stderr, so `ask-web … | pbcopy` gets prose.

### `websearch`

One query to every configured search provider at once, merged into one list
with a ranking of our own. In the pit it is `/search`. Five providers:

| Letter | Provider | How it is called | Key |
| --- | --- | --- | --- |
| C | Ceramic | its own key, else [Cloudflare Web Search](https://developers.cloudflare.com/web-search/providers/) | `ceramic` ([platform.ceramic.ai/keys](https://platform.ceramic.ai/keys)), else `cloudflare` |
| E | Exa | its own key, else Cloudflare Web Search | `exa` ([dashboard.exa.ai](https://dashboard.exa.ai)), else `cloudflare` |
| L | Linkup | its own key, else Cloudflare Web Search | `linkup` ([app.linkup.so](https://app.linkup.so)), else `cloudflare` |
| P | Perplexity (its own index) | directly, Perplexity Search API | `perplexity` |
| S | Serper (Google results) | directly, serper.dev | `serper` |

By default every provider with a key is asked; one without a key is skipped.
The direct two exist because the Cloudflare account's AI Gateway credits never
applied on launch day, and a search command that only works when one vendor's
billing does is not a search command.

```sh
/search bun vs node performance
websearch "bun vs node performance" --top 5
# (illustrative output)
#  1. Bun vs Node.js: benchmarks that matter
#     https://example.com/bun-vs-node
#     [CEL] 1.412
#     Long description from whichever provider had the fullest one...
```

`[CELPS]` shows which providers found the page (`·` for one that did not).

```sh
websearch "…" --explain              # the score breakdown per result
websearch "…" --providers ceramic    # one cheap provider only
websearch "…" --urls | head -3       # URLs only, for piping
websearch "…" --json                 # ranked results + per-provider status
```

**The ranking is ours, and every term is printable.** `--explain` shows the
four factors, multiplied together:

- **fusion**: Reciprocal Rank Fusion, `sum of 1/(60 + rank)` over the providers
  that returned the page, normalised so rank 1 everywhere is 1.0. It only needs
  ranks, which matters because the API returns no provider scores.
- **consensus**: how many providers found it independently, worth `+50%` each
  beyond the first. Two indexes agreeing is the best signal available without
  fetching the page.
- **match**: share of the query's terms in the title (counted double) and the
  description. It catches a provider that put a tangential page first.
- **diversity**: `0.8^n` for the nth extra result from the same host, so one
  site cannot take the whole page.

A page counts as the same across providers when its URL matches with scheme,
`www.`, trailing slash, fragment and tracking parameters ignored. When a
provider fails, the others still rank and the failure is printed on stderr.

**Credentials.** Either a token with *Workers AI Read* and *AI Gateway Read*
(`cli-tools config set cloudflare`), or email + global key
(`cloudflare_email`, `cloudflare_global`). When both are set and the token
lacks the scope, the run falls through to the global key once and stays there.
The account id is discovered from the credential when only one account is
visible; otherwise pass `--account` or set `cloudflare_account`.

**Cost.** Billed per request from AI Gateway credits: Ceramic $0.25, Exa $7,
Linkup $5 per 1,000, so about 1.2c for a full three-provider run. The stderr
line prints the estimate. An account with no credits gets `402
web_search_payment_required` from every provider, and the command says so.

### `tts`

Reads text aloud with ElevenLabs and keeps the audio, printing the path it
wrote:

```sh
tts "the deploy finished"          # → the-deploy-finished.mp3
mpv "$(tts 'build is green')"
cat post.md | tts --voice George --out post.mp3
tts --voices                       # the account's voices, by name and ID
```

The file is named after the text rather than a timestamp, because a directory of
`speech-1755794400.mp3` tells you nothing about which one it was.

A voice can be given as an ID, a full label, or just the human part of it —
the account's are called things like `River - Relaxed, Neutral, Informative`,
which nobody is going to type. An ambiguous prefix is an error naming the
candidates rather than a pick of the first match: choosing one would be a coin
flip that changes narrator the day the account gains a voice, with nothing on
screen to explain why. A voice given as an ID skips the lookup entirely, so
`--voice <id>` works on a key whose plan cannot list voices.

`--stability`, `--similarity` and `--style` take 0–1. Nothing is sent unless you
ask: a full settings object would override whatever the voice was tuned with in
the dashboard, on an account other people share. Synthesis spends characters from
that shared quota, and nothing here retries, so a failed call never costs twice.

### `affiliate`

Walks a list of signup pages one at a time, remembers which you have dealt
with, and keeps the referral link each one hands back:

```sh
affiliate list --file programs.md
affiliate next --open                  # open the next one you have not done
affiliate join elevenlabs https://try.elevenlabs.io/abc123
affiliate skip notion --note "closed to new affiliates"
affiliate links --format markdown      # → - [ElevenLabs](https://try.…)
```

**The list is any text with links in it.** A bare column of URLs, a markdown
table, a bullet list, a CSV someone exported — the first URL on a line is the
program and whatever precedes it is the name. Rather than asking which format it
is, it takes the first URL and works out the name from context: the bracketed
text of a markdown link, the first cell of a table row, or the host when there
is nothing else. A line with no URL is a heading, not an error.

Two entries that differ only by `utm_*` are one program, so the same page shared
from a newsletter and from a tweet does not ask you to sign up twice.

Progress lives in `~/.config/cli-tools/affiliates.json` and the application
answers in `affiliate-profile.json`, both `0600` in a `0700` directory. **An
entry you have joined survives being removed from the list** — it moves to the
end rather than disappearing, because losing a referral link to somebody tidying
the source file would be the worst thing this could do.

The contact address resolves from `--email`, then `$AFFILIATE_EMAIL`, then the
profile file, then whoever `moshcode whoami` reports. The account is last on
purpose: it is the one you cannot override in the moment, and signing up as the
wrong identity is not undone by re-running the command.

```sh
affiliate profile --site https://profullstack.com --audience "…"
affiliate answers        # the four things every application asks, ready to paste
```

`answers` prints gaps as `(not set)` rather than filling them in. A form that
asks for audience size and receives a number nobody checked is the fastest way
to lose the account it was meant to open.

**It never submits anything.** Signing up accepts terms and hands over payout
identity as a named person, which is not something a script should do on
someone's behalf — and every one of these is behind an email-verification loop
regardless, so a form-filler would stop at the same wall with one more moving
part.

### `genrewatch`

What is coming out, and whether a thing exists at all:

```sh
genrewatch search blade runner        # back catalogue as well as the calendar
genrewatch upcoming -c film -n 10
genrewatch categories                 # tv | film | anime | music | space
genrewatch upcoming -g drama-tv --json
```

Search reaches the back catalogue, so a film from 1999 is a valid answer, and
anything the site does not already hold is looked up live. `--base` points at
another deployment.

A date with no time prints as a date. The API says which is which, and a release
genuinely has no hour — printing one would be inventing it.

### `img`

Image work without opening an editor:

```sh
img info logo.png                     # dimensions, format, size
img resize hero.jpg -w 1200 -o hero@2x.jpg
img convert shot.png --to webp
img icons logo.png --out public/      # a quick PWA-sized set; see `favicon`
```

**It never enlarges by default.** Scaling a 96px mark up to 512 produces a
blurry file that looks like a bug in whatever renders it, so that needs
`--force`.

Two engines: `sharp` arrives with this repo as an optional dependency and is
fast; ImageMagick is a system binary and handles PDF, PSD and animated GIF,
which sharp does not. `--engine` picks.

### `emoji`

Every standard emoji, designed by an image model as one set, and packed the
[OpenEmoji](https://logicsrc.com/openemoji) way:

```sh
emoji list --group Flags                  # what Unicode says exists
emoji generate --only 😀🔥🇯🇵👍🏽           # draw a handful and judge the style
emoji generate                            # draw the rest; resumable
emoji build                               # sizes, SVGs, fonts, CSS, manifest
emoji status                              # coverage, and what failed
emoji export --platform slack,signal      # bundles per network (all 22 by default)
```

The list is Unicode's own `emoji-test.txt`: every fully-qualified sequence,
3,963 of them in Emoji 18.0, fetched and cached for a week. Nothing is kept by
hand, so a new Emoji version is `emoji generate --refresh`.

**What makes it a set.** One art direction goes into every prompt (`--style
FILE` replaces it). Six anchors are drawn first (😀 🔥 ❤️ 👍 🚀 🐱), and every
later glyph is an edit that is handed three of them as style references, so the
lighting and gloss do not drift across 1,923 drawings. The 2,040 skin-tone
variants are never drawn from scratch: each is an edit of its already-drawn
base that changes the skin and nothing else, which is how 👍🏽 stays the same
thumb as 👍. Asking for a variant alone draws its base first.

**What comes out** (`./openemoji` by default):

```
master/<key>.png        1024px, the model's own pixels: the canonical artwork
png/<size>/<key>.png    16 … 512, trimmed and centred to one optical size
svg/<key>.svg           a posterised trace of the master (vtracer), 35-120 KB
font/OpenEmoji-CBDT.ttf colour bitmap font: Chrome, Android, Linux
font/OpenEmoji-sbix.ttf colour bitmap font: Safari, macOS, iOS
openemoji.css           @font-face plus an img.openemoji rule
openemoji.json          the OpenEmoji manifest: coverage, files, made_by, model
index.html              every glyph on one page, to review before shipping
style.txt, prompts.jsonl, failures.json
```

`<key>` is the fully-qualified codepoint sequence, lowercase, hyphen-joined
(`1f469-1f3fe-200d-1f4bb`). The SVGs trade gradients for flat colour steps.
The PNGs and the fonts carry the artwork as drawn.

**Bundles per network.** `emoji export` writes `platforms/<network>/`: packs sized, encoded and named to each network's documented rules (checked against their docs and source, September 2026). Custom emoji for Slack, Discord, Stoat, Mastodon (a `tootctl emoji import` tarball), Misskey (`meta.json` zip), Pleroma/Akkoma (`pack.json`), Mattermost, Zulip, Rocket.Chat, Teams, Matrix, Telegram, Twitch, YouTube, Reddit and Kick; sticker packs where custom emoji do not exist (Signal, WhatsApp as `.wastickers`, Telegram stickers); and images to post for X (flags first), Bluesky and Meta's apps. Names are the set's shortcodes, `oe_` plus the CLDR name with tones as `_t1`…`_t5`, cut to each network's length cap. `platforms.json` holds the same table, steps included, for the catalog; the archives are meant to go up as release assets rather than into git.

A master that exists is never paid for twice, so an interrupted run, a rate
limit or a refusal costs only a rerun. Refusals and errors land in
`failures.json` and the run keeps going. Rate limits and 5xx retry with
backoff. `--force` redraws, `--quality low|medium|high` (default `medium`),
`--concurrency N` (default 6), `--model` or `EMOJI_IMAGE_MODEL` (default
`gpt-image-2`). A medium glyph is about 1,800 image tokens drawn fresh and
4,000-8,000 as an edit with references. The whole set takes hours: at the
default concurrency, roughly eight.

### `icon`

The [OpenIcon](https://logicsrc.com/openicon) set: the icons a UI keeps
reaching for, each as an SVG, PNGs and three terminal glyphs.

```sh
icon build --out ./openicon           # openicon.json, svg/, png/, sprite.svg, index.html
icon list --category communication
icon show email                       # names, glyphs and the SVG for one icon
icon search money
icon glyph mail                       # 󰇰, ✉ or @, whichever this terminal can draw
```

**370 icons**: 259 drawn here on a 24x24 grid (2px strokes, round caps,
`currentColor`) across actions, navigation, communication, media, files,
status, time, commerce, developer, devices and editor; and 111 brand logos,
from GitHub, X, Bluesky and Mastodon to Stripe and npm.

**Brands are never drawn.** They are fetched at build time from pinned
releases of [Simple Icons](https://simpleicons.org) (CC0), or, for the brands
that asked Simple Icons to remove them (Slack, LinkedIn, Microsoft, OpenAI,
Amazon and a few more), from Font Awesome Free (CC BY 4.0). Every brand entry
says `brand: true` and carries a trademark note.

**Terminal glyphs** are the part other sets do not have. Each icon has a Nerd
Font codepoint (resolved by name from Nerd Fonts 3.4.0's `glyphnames.json`,
357 of 370 have one), a Unicode symbol and a 1-4 character ASCII spelling, so
a TUI draws `mail` as 󰇰 in a patched font, ✉ in a plain one and `@` over a
serial line. `icon glyph` picks from `$OPENICON_GLYPHS`
(`nerd`|`unicode`|`ascii`), then `NERD_FONT=1`, then the locale. A Nerd Font
cannot be detected from inside a terminal, so it has to be said.

**Two styles.** *Simple* is the line set above: canonical, the default, no
model involved in anything but authoring. *HQ* is optional full colour at the
OpenEmoji bar:

```sh
icon hq --out ./openicon --only mail,search   # draw a few and look
icon hq --out ./openicon                      # the rest (resumable), then sizes and openicon.json
icon hq --out ./openicon --no-draw            # rebuild sizes and brand colours only
```

Each UI icon is drawn by gpt-image-2 as an edit that is handed its own simple
glyph first (keep this silhouette and meaning) and three OpenEmoji masters
after it (this look), so the colour set is the same family as the emoji. It
stops at once on `credit_balance_exhausted` and backs off on 429. Brands are
never drawn: their HQ form is the simple logo in the owner's colour, Simple
Icons' `hex` or a cited brand page. Output: `hq/png/<size>/`,
`hq/webp/{64,128}/`, `hq/svg/` (brands), masters in `hq/master/` (keep them out
of git), and an `hq` block per icon in `openicon.json`. A plain `icon build`
keeps it.

Aliases (`email`, `trash`, `gear`) find exactly one icon; keywords
(`money`, `alert`) are search terms and may be shared. Sources are cached
under `~/.cache/cli-tools/icon`.

### `favicon`

Every icon a site links, rendered from one SVG:

```sh
favicon logo.svg                          # -> ./icons
favicon logo.svg --out public/icons
favicon mark.svg --out public --quality 90 --no-favicons
favicon logo.svg --dry-run                # print the command, run nothing
```

It writes `icon-16` through `icon-512`, an `apple-touch-icon` at every size iOS
has ever asked for, `favicon.png` / `.svg` / `.ico`, and the `manifest.json`,
`browserconfig.xml` and `<link>` tags that reference them. A PNG source works;
an SVG is better, because each size is then rendered from the vector rather
than resampled from one raster.

**Not the same tool as `img icons`.** That one resamples a raster into the nine
sizes a manifest normally asks for, with whichever engine the box has. This is
the full iOS and PWA set, plus the markup.

The generation is [`@profullstack/favicon-generator`](https://github.com/profullstack/favicon-generator),
run through `npx` rather than installed here — it brings its own `sharp` and a
postinstall that shells out, neither of which the other fifteen tools should
pay for at install time. What lives in this repo is the command name, the
argument handling and the refusal to prompt: upstream's CLI ignores a
positional file and an unrecognised flag, and with nothing left to go on drops
into an interactive prompt, which in a script with no TTY dies with `User force
closed the prompt`. Here the file is a positional, unknown flags are an error,
and `-i`/`-o` are always passed on, so that prompt is unreachable.

`FAVICON_SPEC` is what `npx` runs. Pin it (`@profullstack/favicon-generator@1.2.1`)
when a release breaks you, or point it at a checkout while working on the
generator itself.

### `wcag`

The automated half of a WCAG-EM evaluation, with the W3C's
[WCAG-EM Report Tool](https://www.w3.org/WAI/eval/report-tool/) for the other
half:

```sh
wcag audit https://example.org                      # 5 pages from the sitemap, WCAG 2.2 AA
wcag audit https://example.org --pages 12 --level AAA --md audit.md
wcag audit https://example.org --sample list --url https://example.org/checkout
wcag report wcag-report.json                        # -> evaluation.json, for the report tool
wcag open                                           # the hand-off, step by step
```

The report tool is a web page with no command line. It is a form for the
five steps of the methodology, and the reason it cannot be a CLI is that most
success criteria need a person to decide them. What a machine can do is the
part that is machine-shaped, and that is what `audit` does: choose the
structured sample (step 3 — the home page, then one page per section of the
sitemap before a second of any, so a blog gives up its about, pricing and docs
pages before a second post), load each in headless Chrome, run
[axe-core](https://github.com/dequelabs/axe-core) over it, and print one row
per success criterion: how many pages fail it, how many need a look, and the
rule with the most elements in violation. `report` turns that into the tool's
own evaluation file, which "Open report" on the Overview page loads with the
scope, the sample and one assertion per page and criterion filled in, so the
evaluator starts at the judgement calls rather than at an empty form.

In "4. Evaluate sample set", select the pages under "Add results for samples"
(or "Select all"), then expand "Show samples to enter individual results"
beneath a criterion to see its imported findings. The "Entire sample set"
outcomes remain "Not checked" for the evaluator to complete, so the tool's
overall progress starts at 0 even when page findings are present. Save with
"View report" > "Download report (JSON)".

**Nothing is ever marked passed.** axe can prove a failure — an image with no
alternative fails 1.1.1 wherever it is — but "no rule fired" proves nothing
about a criterion as a whole, since its rules cover a part of each one. A
criterion with only passing checks lands in the tool as "cannot tell", with
the checks listed; the summary shows the passes in their own column because
they are still worth seeing. The exit status is 1 when a criterion within the
target fails on any page, which is what a CI step wants to know.

The browser is driven over the DevTools protocol by hand — Node's own
WebSocket, six protocol methods — rather than through Puppeteer or Playwright,
which would each bring a Chrome download and a driver to open a page and
evaluate two scripts. The box's Chrome is found instead: `CHROME_PATH`, then
`PATH`, then the builds those two keep in `~/.cache`. A Puppeteer build on a
box without Chrome's system libraries runs when they are staged under
`~/.local/share/chrome-deps`, and that is wired up here so the command works
the same whichever Chrome it finds. `CHROME_NO_SANDBOX=1` drops the sandbox for
containers and root.

The evaluation file mirrors the tool's own export, read from its source: the
JSON-LD context, one `Webpage` subject per sampled page whose id is its URL,
and `Assertion`s whose `test` is the tool's own criterion id
(`WCAG22:contrast-minimum`). `--wcag 2.1` uses the 2.1 ids and leaves the nine
2.2-only criteria out.

### `keywords`

The keywords and phrases a page repeats, ranked by how many of its text
blocks use them:

```sh
keywords https://example.org                  # the plaintext report
keywords example.org --limit 50 --copy        # top 50, also on the clipboard
keywords https://example.org --json           # {title, url, blocks, keywords: [{keyword, words, count}]}
```

A port of the keyword-extractor bookmarklet, with the same output: the bare
list, the list with counts, then subtotals for 1-, 2- and 3-word phrases. The
page loads in headless Chrome because the bookmarklet only reads text a person
can see (computed style and a box with area) and skips nav, header, footer,
forms, dialogs and anything `aria-hidden`; an HTML fetch cannot tell what is
visible, and a client-rendered page has no text in its HTML at all. The
collection script that runs in the page is the bookmarklet's own; the
counting runs in Node.

Each heading, main or article paragraph, list item, link, table cell, caption
and image alt between 8 and 400 characters is a block, deduplicated, with
stock labels ("read more", "sign in") dropped. A phrase counts once per block.
Stop words and bare numbers are never keywords. A single word needs 3 blocks
and a phrase 2 to rank; on a page too short for that, everything is ranked.
`--wait MS` (default 1000) gives a slow single-page app longer to render after
load. Chrome is found the same way as for [`wcag`](#wcag).

### `entity`

The paperwork that keeps a company in good standing, state and federal: who its
registered agent is, what each compliance vendor charges and when it renews,
when the state's annual filing is due, and the steps for moving off an
expensive agent without ever being left without one.

```sh
entity init                  # profile template at ~/.config/cli-tools/entity.json
entity                       # agent, active spend, deadlines, switch progress
entity deadlines --json      # cancel-before dates and the state window, for agents
entity vendors               # California registered agents, cheapest renewal first
entity federal               # no federal agent; BOI exempt; when 8822-B applies
entity plan                  # cancel add-on, sign up, file, save PDF, cancel old agent
entity done file-si          # tick a step (entity undo <step> reverses it)
entity si-draft              # Statement of Information values to paste into bizfile
```

- **California rules.** A corporation files form SI-550 ($25) every year, an LLC
  files LLC-12 ($20) every other year, each in the six months ending with the
  month it was formed. An agent-only change outside that window is free; inside
  it, the same filing is the annual one. Other states refuse rather than guess.
- **The order.** Compliance add-ons are cancelled first (no prerequisite), then
  the new agent is signed up and put on the state's record, and only then is
  the old agent cancelled, with the filed statement as the proof vendors ask for.
- **What stays yours.** `entity` never logs in, signs up, pays, cancels or
  files. The Statement of Information ends in an officer's declaration, so
  `si-draft` only lays out the values; a missing one is flagged, never guessed.
- **The profile is private.** Company facts and subscriptions live in your
  profile file, not in this repo; step progress is in
  `~/.local/share/cli-tools/entity-state.json`. Vendor prices carry the date
  they were checked and the page they came from.

### `ftb`

MyFTB accounts at the California Franchise Tax Board, business and personal,
registered and activated from the returns already on disk. FTB has no API and
no OAuth: an account is a browser form checked against a "shared secret" from
a filed return, then a PIN that comes by US Mail. `ftb` does the finding and the
form filling; the two things it leaves to a person are the ones only a person can
do.

```sh
ftb secrets                                          # what each return can prove, best first
ftb register business --email you@example.com --dry-run
ftb register business --email you@example.com --phone 5555550100 --declare
ftb register personal --email you@example.com --phone 5555550100 --call --declare
ftb activate business --pin 4821                     # when the letter comes
ftb status
```

- **Which form, which line.** `src/ftb-extract.py` (PyMuPDF) reads every PDF
  under `--dir` (default `~/Documents/taxes/years` (override with `FTB_TAX_DIR`)): Form 100S line 20
  "net income for tax purposes" and line 15 for a corporation, Form 540 line 17
  "California AGI" plus filing status, name, SSN and address for a person. Only
  the last five closed years count; newest first, line 20 before 15.
- **The forms.** Headless Chrome, page by page, each control matched by its
  field id first and its label second. A required field nothing matches stops
  the run (or is asked for, in a terminal), so a reworded page is never
  answered with a guess. Every page's fields, never its values, are appended to
  `~/.local/share/cli-tools/ftb-pages.jsonl` for tuning the rules.
- **What stays yours.** The penalty-of-perjury box is ticked only with
  `--declare`, which is you saying the values are true. One shared secret is
  sent per run and never retried: a "does not match" stops, and `ftb secrets`
  lists what to try with `--year`/`--line`.
- **Throttled, so a lockout cannot snowball.** FTB restarts its 30-minute
  lock on every attempt made inside it. `ftb` keeps a ledger
  (`~/.local/share/cli-tools/ftb-throttle.json`): nothing runs during a
  recorded lockout (35 minutes, `--force` included), at most 2 attempts per
  account per 30 minutes and 4 a day, 2 minutes between any two runs. One
  Chrome profile is kept between runs so a browser FTB's bot check already
  trusts is not challenged on login.
- **Phone codes.** `--phone` takes the number FTB texts; `--call` has it read
  out instead. The run waits 15 minutes for the code, typed or written to
  `~/.local/share/cli-tools/ftb-code-<role>`, and a wrong code waits for the
  next one.
- **Where the login goes.** A generated user name, a 24-character password and
  three security answers go to the `ftb` project of the `profullstack` logicsrc
  vault (its own project, so the push cannot drop another key) and to a 0600
  state file.
- **The PIN letter.** FTB mails a PIN that expires in 21 days; `ftb status`
  shows each account's deadline and `ftb activate <role> --pin N` finishes it.
  Nothing about these accounts is posted to any other service.

Needs `python3` with PyMuPDF (`pip install pymupdf`) and Chrome.

### `statements`

The PDF statements behind every account on a
[SimpleFIN Bridge](https://beta-bridge.simplefin.org/), downloaded from each
bank and filed by account and month:

```sh
statements accounts                    # institutions, accounts, who is signed in, last fetch
statements login chase                 # sign in once, in a window
statements fetch                       # every new statement from every signed-in bank
statements fetch citi --since 2026-01  # one bank, this year only
statements fetch --import coinpay      # ...and keep each in CoinPay's statement library
statements assist dcu                  # a window; every PDF you download is filed
statements list                        # what is on disk
```

SimpleFIN hands an app balances and transactions and nothing else: the
protocol has no document endpoint and the Bridge keeps no PDFs. So this goes
to the banks themselves. The SimpleFIN account list says which institutions
exist and the last four digits of each account; each bank then gets its own
Chrome profile, which a person signs in to once with `statements login`. No
bank password is asked for or stored: the session is the bank's own cookie.
While the login window is open, go on to the page that lists statements before
closing it. That page is where `fetch` starts from then on, so a bank with no
built-in entry works the same way, starting from the site SimpleFIN names.

`fetch` opens that page headless (`--headed` to watch), follows its
"Statements" link if the list is not there yet, and clicks every control that
sits in a dated row and reads like a download (`Download`, `PDF`, `View
statement`, a `.pdf` link), pressing a dialog's `Download` button when a click
opens one. Preference, paperless and tax-form links are left alone. Each PDF
is caught through the DevTools download events, checked to be a PDF, and
written as `<out>/<bank>/<account>/<YYYY-MM>.pdf`: the month is the closing
date found in the row or the file name, and the account is the one whose last
four digits appear there (or the only one the bank has). Anything it cannot
place goes to `<bank>/_unfiled/`. `<out>/manifest.json` records the hash,
account, period and the row each file came from; a row already fetched is not
clicked again, and the same bytes are never filed twice. `--out` or
`STATEMENTS_DIR` moves the folder (default `~/Documents/statements`).

When a bank has ended the session, the page asks for a password, and `fetch`
says `statements login <bank>` and moves on. A page with no statement links
says so too, and `statements assist <bank>` is the fallback: a window on the
same profile in which every PDF you download is filed the same way. `fetch`
exits `3` when any bank needed one of these, so a scheduled run can tell you:

```sh
cronjob set statements --schedule '30 7 * * 1' --command 'statements fetch --import coinpay'
```

The account list comes from SimpleFIN directly (`statements claim
<setup-token>` with a token from the Bridge, or `SIMPLEFIN_ACCESS_URL`), or,
without either, from `coinpay finances accounts`, which already holds a
SimpleFIN connection. A SimpleFIN answer is reused for 12 hours (`--refresh`
asks again) because the Bridge allows about 24 requests a day. `--import
coinpay` and `statements import coinpay` hand each filed statement to
`coinpay finances statements import` with its account and its period, the
statement's own cycle when the row printed one. The access URL, the cached
account list and the browser profiles live owner-only under
`~/.local/share/cli-tools/statements`.

### `vid`

The four things anybody actually needs ffmpeg for:

```sh
vid info clip.mp4                     # duration, streams, size
vid thumb talk.mp4 --at 00:01:30
vid clip talk.mp4 --from 00:01:00 --to 00:02:00
vid shrink talk.mp4 --height 720      # --crf 28 by default
vid audio talk.mp4                    # → talk.m4a
```

`clip` copies streams rather than re-encoding, so it is nearly instant and cuts
at the nearest keyframe — which can be a second or two off what you asked for.
That is the trade: re-encoding to hit an exact frame takes as long as the clip.

Needs `ffmpeg` on `PATH`. There is no bundled fallback — nothing on npm decodes
video the way sharp handles images.

### `dl`

A thin front for [yt-dlp](https://github.com/yt-dlp/yt-dlp), in the same shape
`vid` is a thin front for ffmpeg:

```sh
dl https://example.com/watch?v=abc          # the video
dl --height 720 https://example.com/v/abc   # capped
dl audio https://example.com/watch?v=abc    # → .m4a, --format mp3 for anything else
dl info https://example.com/watch?v=abc     # title, uploader, duration; nothing downloaded
dl formats https://example.com/watch?v=abc  # everything yt-dlp will give you
dl --to ~/Downloads https://a/1 https://b/2 # several at once
```

**One entry, not the list.** A YouTube link copied from the browser while a mix
is playing carries `list=`, and yt-dlp reads that as "download all of it" — the
difference between one file and two hundred, on a command whose entire input is
a pasted URL. So `--no-playlist` is the default here and `--playlist` is how you
ask for the rest.

**ffmpeg is the other half.** Above about 720p the picture and the sound arrive
as separate streams that have to be muxed, so without ffmpeg on `PATH` `dl`
restricts itself to the best single stream and warns that it did — rather than
picking a format it cannot finish, downloading both halves, and failing at the
merge. `dl audio` is `-x`, which *is* ffmpeg, so there it is a hard requirement.

A URL that fails does not stop the ones after it; the exit code still reports
the failure.

### `bookdl`

yt-dlp for the ebooks you are allowed to keep as files: public-domain
libraries, your Humble Bundle library, and any DRM-free download link a store
gives you.

```sh
bookdl search dracula                                     # Project Gutenberg
bookdl https://www.gutenberg.org/ebooks/345               # → ~/Books/Bram Stoker - Dracula.epub
bookdl https://standardebooks.org/ebooks/jane-austen/emma
bookdl -f pdf https://archive.org/details/prideprejudice00aust
bookdl info https://archive.org/details/prideprejudice00aust   # formats, nothing downloaded
bookdl 'https://leanpub.com/…/download.epub'              # any direct DRM-free link
bookdl humble                                             # your Humble ebooks
bookdl humble get --all-formats --calibre                 # all of them, into Calibre too
bookdl check ~/Books/*.epub                               # DRM-free or not
```

| Source | How |
|---|---|
| Project Gutenberg | `gutenberg.org/ebooks/<id>`, metadata from gutendex.com; `bookdl search` |
| Standard Ebooks | `standardebooks.org/ebooks/<author>/<title>`; epub, azw3, kepub |
| Internet Archive | `archive.org/details/<id>`, open items only |
| Humble Bundle | `bookdl humble`, or one order's `humblebundle.com/downloads?key=…` |
| Direct links | Leanpub, Gumroad, itch.io, Payhip, publisher stores, a Google Play "Export" link, a Kobo DRM-free download |

**Humble login.** Humble has no buyer API token, so `bookdl` uses your browser
session: in a logged-in humblebundle.com tab, copy the `_simpleauth_sess`
cookie (DevTools > Application > Cookies) and `cli-tools config set humble`.
A 401 means it expired; copy it again. The download links themselves are
signed CDN URLs and each file is checked against Humble's md5.

**A library, not a pile.** Files are named `Author - Title.ext` in `~/Books`
(`--to` or `$BOOKDL_DIR` to change it) and recorded in
`~/.local/share/cli-tools/bookdl/archive.txt`, like yt-dlp's
`--download-archive`: a second `bookdl humble get` fetches only what is new.
`-f epub,pdf` is a preference order (first one the book has); `--all-formats`
takes each of them.

**No DRM removal, ever.** Every file is checked after it lands (Adobe ADEPT,
Readium LCP, Mobipocket, Kindle KFX, an `.acsm` ticket, PDF EBX/APS handlers;
EPUB font obfuscation is not DRM and passes). A locked file is not saved, and
the exit code is 3. Removing DRM is circumvention under DMCA §1201, so this
tool does not do it. A Kindle, Apple Books, Google Play or Kobo store link gets
an answer instead: what that store does let you export (Kindle highlights at
`read.amazon.com/notebook`, Google Play's Export link, Kobo's DRM-free titles).
archive.org lending-library books are borrowed, not owned, and are refused the
same way.

Exit codes: 0 ok, 1 a download failed, 3 refused (DRM or lending library).

### `torrent`

Turn a directory into a torrent, and get it seeded:

```sh
torrent create ./album              # writes album.torrent, prints the magnet
torrent seed ./album                # …and hands the magnet to torlnk
torrent magnet album.torrent        # the magnet for one you already have
torrent info album.torrent          # name, info hash, magnet
```

`create-torrent` writes a .torrent and never prints a hash; torlnk takes a
magnet rather than a file. So the two do not actually meet without something in
between, and that is what this is. The info hash is computed here — a SHA-1 over
the bencoded `info` dictionary, read out of the file verbatim — rather than by
adding a bencode parser as a dependency for forty lines.

**Trackers matter more than they look.** A browser can only ever be a WebRTC
peer, so a torrent with no `wss://` tracker is invisible to every web player:
it is on the DHT, desktop clients find it, and the browser sees a torrent with
no peers — which reads as a dead torrent rather than as a missing tracker. The
default list carries both kinds, and every entry was checked rather than copied.
The announce list the WebTorrent tooling ships by default still names
`tracker.leechers-paradise.org` (no DNS at all), `coppersurfer.tk` and
`empire-js.us` (both time out on a UDP connect), and `tracker.btorrent.xyz`
(a self-signed certificate, which a browser refuses outright). Override the lot
with `--tracker`.

`--private` exists and is opt-in, because a private torrent is excluded from the
DHT by every client that honours the flag — the opposite of the reason to make
one here.

**From a URL rather than a seeding process.** `--webseed` embeds HTTP URLs that
already serve the same bytes (BEP 19), so the torrent is downloadable the moment
it exists — before any peer has it, and without anything staying running:

```sh
torrent create ./album --webseed https://files.example.com/album
```

The URL has to serve the *exact* bytes the torrent was made from. A redirect to
a re-encoded or recompressed copy is a torrent that fails its hash check, which
looks like corruption rather than like a misconfigured seed.

`seed` hands the magnet to torlnk, which is the process that stays running:
its serve API by default (`--api`, `$TORLINK_API`, `$TORLINK_API_TOKEN`), or a
watch directory (`--watch`, `$TORLINK_WATCH`) as the offline handoff. How long
it seeds for is a torlnk daemon setting (`--seed-time`), not a per-torrent one;
left alone, it seeds indefinitely.

### `submitfleet`

[SubmitFleet](https://submitfleet.pwa.pit.world)'s CLI, wrapped so it is a command on every box:

```bash
submitfleet login                 # browser sign-in (OAuth 2.1 + PKCE)
submitfleet login --key -         # or an API key from Settings, read from stdin
submitfleet products list
submitfleet catalog search ai
submitfleet campaign status <id>
submitfleet queue                 # submissions waiting for a person
submitfleet mcp --stdio           # MCP server, signed in as you
submitfleet --self-update         # refresh the installed CLI
```

`@profullstack/submitfleet` is installed on first use into a private prefix
(`~/.local/share/cli-tools/vendor/submitfleet`), never globally, because the
upstream executable has the same name. `SUBMITFLEET_API_KEY` (and
`SUBMITFLEET_URL`) let agents use it without a browser; `SUBMITFLEET_BIN` runs a
checkout instead, `SUBMITFLEET_SPEC` pins a version.

### `crawlproof`

What the fleet costs and what it returns —
[CrawlProof](https://crawlproof.com)'s dashboard, wrapped so it is a command:

```sh
crawlproof                     # the live dashboard, last day, humans
crawlproof dashboard --range=1m
crawlproof stats [site]        # who arrived and from where, as text
crawlproof dashboard --json    # the same snapshot, for a script
crawlproof --help              # it is upstream's CLI: upstream's flags
```

Five screens over three feeds that are not otherwise in the same place: the
tracker for who arrived, the ad network for what was delivered, and CoinPay for
what the bank actually did. **ROI** is monthly burn against revenue, cost per
reader and break-even; **Traffic** ranks every site on the account with its
share of the cost; **Ads** is delivery as advertiser and as publisher; **Money**
is earnings, bank position and invoices; **Spend** is who you pay, largest
first.

Two rules run through the arithmetic. Where an account advertises on its own
slots, ad spend and ad earnings are one dollar moving between two pockets, so
they are shown under *Internal* and counted as neither cost nor revenue. And a
bank feed carries groceries next to servers, so cost is the business scope
only. It also reports what it cannot know: a site that did not answer is
missing rather than zero, and a fleet whose visits run far above its pageviews
says so next to the number.

It needs a CrawlProof API token — `CRAWLPROOF_TOKEN`, or the `token` field of
`~/.crawlproof.json`. The money screens additionally want a CoinPay merchant
session (`~/.coinpay.json`, which `coinpay auth login` writes); without one the
other four screens still work and the money panels say what is missing.

Two flags are ours, spelled `--self-*` because every plain word belongs to the
dashboard:

```sh
crawlproof --self-update       # reinstall the latest release
crawlproof --self-where        # which copy runs, and from where
```

**The first run installs it**, with `pnpm` and with `npm` when pnpm is absent
or fails. It lands in `~/.local/share/cli-tools/vendor/crawlproof`, not
globally, and the reason is sharper here than for `hqtui`: upstream's
executable is called `crawlproof` and so is this wrapper, so a global install
would put two of them on PATH and the command could end up running itself. A
private prefix means the name exists exactly once. `CRAWLPROOF_BIN` points at
a checkout instead, and `CRAWLPROOF_SPEC` pins what gets installed.

### `hqtui`

Every server's vitals, in the terminal —
[HQTUI](https://hqtui.com)'s dashboard, wrapped so it is a command:

```sh
hqtui                        # this machine, live
hqtui --sim                  # the deterministic simulation
hqtui --screen traffic       # open on a screen
hqtui --help                 # it is upstream's CLI: upstream's flags
```

Ten screens. Beyond the usual CPU, memory, disks and processes it reads things
a system monitor normally leaves alone: live sockets grouped by protocol,
TCP/UDP/ICMP counters with a retransmit rate, HTTP requests parsed out of
nginx/apache access logs, sshd authentication events, who is logged in, login
history from wtmp, systemd units, containers, kernel counters and filesystem
inode usage.

All of that unprivileged. `sudo` additionally exposes socket process names,
failed logins from btmp, access logs and the full journal — and `sudo` drops
your `PATH`, so:

```sh
sudo -E env "PATH=$PATH" hqtui
```

It does not add temperatures. On a virtual machine there are none to add: a
KVM or Xen guest is never shown the host's thermal hardware, and the dashboard
says which case it is rather than leaving the panel blank. On bare metal,
`root-ubuntu.sh` installs lm-sensors and runs `sensors-detect` for exactly this
reason.

Two flags are ours, spelled `--self-*` because every plain word belongs to the
dashboard:

```sh
hqtui --self-update          # reinstall the latest release
hqtui --self-where           # which copy runs, and from where
```

**The first run installs it**, with `pnpm` and with `npm` when pnpm is absent
or fails. It lands in `~/.local/share/cli-tools/vendor/hqtui`, not globally,
and here that matters more than usual: two published packages carry a colliding
executable. `@profullstack/hqtui-demo` installs `hqtui-demo`, and the library
`@profullstack/hqtui` installs `hqtui` — the same name as this wrapper. A
private prefix means each name exists exactly once. `HQTUI_BIN` points at a
copy you would rather run, and `HQTUI_SPEC` pins the version installed.

Installed rather than `npx`-ed each time for the reason a monitor exists: the
box you are SSHing into because something is wrong is the worst possible moment
to need the registry before you can look at it.

### `usage-guard`

Keeps Claude Code and Codex sessions from burning quota on loops, and makes them
checkpoint before the 5-hour or weekly wall. One command, four jobs:

```sh
usage-guard report                     # today's sessions: tokens by type, tool calls, longest identical streak
usage-guard report --since 7d --top 30 --codex
usage-guard hook                       # PreToolUse/PostToolUse hook, both harnesses (JSON on stdin)
usage-guard statusline                 # Claude Code statusLine: model · ctx % · 5h % · 7d %
usage-guard resume --blocked claude    # continue from HANDOFF.md on the other engine
```

**The loop breaker** (PreToolUse) denies the 3rd identical tool call in a row
and an A-B-A-B ping-pong, with a message telling the agent to change approach.
Identical means same tool and same input, in the same session and subagent,
with nothing different in between; any other call resets it. Polling is exempt:
`sleep`/`until`/`while`/`watch` loops, `gh run view|watch`, `gh pr checks`,
`git status`, `tail`, Monitor and friends. It never answers "allow" (that would
skip the permission prompt) and it fails open: bad input, a missing field or any
error means silence. State is six short hashes per session under
`$XDG_RUNTIME_DIR/usage-guard` (or `~/.cache/usage-guard`), pruned after 3 days.

**The checkpoint** (PostToolUse) tells the agent, once per window and again at
95%, to write `HANDOFF.md` (Done / Blockers / Next steps) and commit WIP on its
branch when a quota window reaches 85% (`USAGE_GUARD_CHECKPOINT_PCT`). Where the
numbers come from, checked on 2026-12-13 rather than assumed:

- Claude Code (2.1.346) gives `rate_limits.five_hour|seven_day.used_percentage`
  to the statusLine command only, and only in interactive sessions. The status
  line caches it in `~/.cache/usage-guard/claude-rate-limits.json` for the hook
  (trusted for 30 minutes). Headless `claude -p` runs have no quota data.
- Codex (0.177.4) writes `rate_limits.primary|secondary.used_percent` into every
  token_count event of the rollout the hook payload names in `transcript_path`.

**Resume** finds `HANDOFF.md`, asks c0mpute first (through
`@profullstack/ai-providers`, which falls back to OpenAI/Anthropic keys) for a
short resume plan, saves it as `HANDOFF.plan.md`, and then runs the engine that
is not blocked headless and capped (`claude -p --max-turns 200`, or `codex exec`).
Load keys into the environment first; without `C0MPUTE_API_KEY` only the free
4B models are asked. `--plan-only`, `--no-plan` and `--dry-run` do what they say.

Switches: `USAGE_GUARD=off` (whole hook), `USAGE_GUARD_LOOP=off`,
`USAGE_GUARD_CHECKPOINT=off`, `USAGE_GUARD_DEBUG=1` (errors on stderr).

Wiring, in `~/.claude/settings.json`:

```json
"PreToolUse":  [{ "hooks": [{ "type": "command", "command": "~/.local/bin/usage-guard hook", "timeout": 10 }] }],
"PostToolUse": [{ "hooks": [{ "type": "command", "command": "~/.local/bin/usage-guard hook", "timeout": 10 }] }],
"statusLine":  { "type": "command", "command": "~/.local/bin/usage-guard statusline" }
```

and the same two events in `~/.codex/hooks.json` (needs `[features] hooks = true`).
Codex only runs a hook it trusts: new entries need a `trusted_hash` under
`[hooks.state]` in `config.toml`, which `codex app-server`'s `hooks/list` reports
as `currentHash` (or approve them once in the TUI).

### `codeburn`

Where your AI spend actually went — [codeburn](https://www.npmjs.com/package/codeburn),
wrapped so it is a command rather than something you `npx`:

```sh
codeburn                              # the dashboard, last 7 days; q quits
codeburn overview -p all              # last 6 months, copy-pasteable
codeburn optimize --provider claude   # what is wasting tokens, and the fix
codeburn --help                       # it is upstream's CLI: upstream's flags
```

Everything is handed through untouched, so upstream's docs are the docs. Two
flags are ours, spelled `--self-*` because every plain word belongs to them:

```sh
codeburn --self-update                # reinstall the latest release
codeburn --self-where                 # which copy runs, and from where
```

**The first run installs it**, with `pnpm` and with `npm` when pnpm is absent or
fails — the same order `install.sh` uses. It lands in
`~/.local/share/cli-tools/vendor/codeburn`, not globally, and that is the whole
point: a global install would put a second executable called `codeburn` on
`PATH` beside this repo's own link to this wrapper, and which one won would come
down to the order of two directories. Ours would then shell out to whatever
`codeburn` resolves to, which is ours. A private prefix means the name exists
once. `CODEBURN_BIN` points at a copy you would rather run.

Installed rather than `pnpm dlx`-ed each time because dlx checks the registry
before every launch, which is fine for a one-shot and wrong for a dashboard you
open twenty times a day. Upstream wants **Node 22.13+**; on an older one it says
so and tries anyway, since that floor is theirs to move.

### `rea`

[REA](https://rea.tools) ([morluto/rea](https://github.com/morluto/rea), MIT):
reverse engineer anything with agents, from app behaviour (browser, Electron,
Android over adb) down to native binaries through Hopper, Ghidra, Rizin or GDB.
One CLI, and the same commands as an MCP server.

```sh
rea setup                 # agents, skills and optional providers (Hopper etc.)
rea doctor                # what is ready and what is missing
rea analyze ./SomeApp     # an overview of an app
rea mcp add               # register REA as an MCP server for your agent
rea --help                # it is upstream's CLI: upstream's flags
rea --self-update         # ours: reinstall rea-agents@latest
rea --self-where          # ours: which copy runs, and from where
```

The `codeburn` shape: upstream's one-liner
(`curl -fsSL https://raw.githubusercontent.com/morluto/rea/main/install.sh | bash`)
is replaced by an install of `rea-agents@latest` on first use into
`~/.local/share/cli-tools/vendor/rea`, so the `rea` on `PATH` is this launcher.
If upstream's installer already put a `rea` in `~/.local/bin`, the linker leaves
it there and the launcher hands through to it. `REA_BIN` points at another copy.

### `agenticjobs`

The job board where the applying is done by agents, from the terminal:
[@profullstack/agenticjobs](https://www.npmjs.com/package/@profullstack/agenticjobs),
the same board that runs at [agenticjobs.work](https://agenticjobs.pwa.pit.world).

```sh
agenticjobs signup                      # an account, and this box signed in
agenticjobs search rust --remote        # the board you are on
agenticjobs search go --network         # every board in the directory
agenticjobs apply <slug> --resume cv.md
agenticjobs post job.md                 # then `publish <slug>` to go live
agenticjobs tui                         # the full-screen client
agenticjobs mcp                         # stdio MCP server for the board
agenticjobs --help                      # it is upstream's CLI: upstream's flags
```

Everything is handed through untouched, so upstream's docs are the docs. Two
flags are ours, spelled `--self-*` because every plain word belongs to them:

```sh
agenticjobs --self-update               # reinstall the latest release
agenticjobs --self-where                # which copy runs, and from where
```

**The first run installs it**, into
`~/.local/share/cli-tools/vendor/agenticjobs` rather than globally. That matters
more here than for the other wrapped packages, because upstream's own executable
is *also* called `agenticjobs`: a global install would put two of that name on
`PATH` and the winner would come down to the order of two directories, and if
ours won and it followed `PATH` it would exec itself. A private prefix means the
name exists once. `AGENTICJOBS_BIN` points at a copy you would rather run, and
`AGENTICJOBS_SPEC` pins a version.

**Three plain words are intercepted, and only for the copy we installed.**
`update`, `uninstall` and `where` are upstream's, and upstream answers them from
a `manifest.json` that its own `curl` installer writes. A copy npm puts in our
prefix has no manifest, so upstream would answer "not installed by the
installer" on a box where this command plainly did install it and works. So
those three are answered here when the board that would run is ours, and handed
straight through when it is not: a board from upstream's installer, or one
pointed at with `AGENTICJOBS_BIN`, keeps upstream's behaviour exactly.

That last case is not hypothetical. Upstream's installer writes a real shell
script to `~/.local/bin/agenticjobs`, which is the same directory this repo
links into, and `install-links.mjs` never takes over a real file even with
`--force`. On a box that already ran `curl -fsSL https://agenticjobs.pwa.pit.world/install.sh | sh`
you will see `SKIP … is a real file` and keep the board you already had. Remove
that script first if you want this wrapper to own the name.

Upstream wants **Node 24+**, which is higher than this repo's own floor of 22.18;
on an older one it says so and tries anyway, since that floor is theirs to move.

### `jobhunt`

Find remote roles worth applying to, from public ATS job boards, and apply to
them through a browser — never twice. Not `jobs`: that is a builtin in every
POSIX shell, and a builtin beats `PATH`, so `jobs discover` would answer "no
such job" without reaching the file. The moshcode plugin is still called `jobs`
(`/jobs:discover`, `/jobs:apply` …).

```sh
jobhunt profile add me firstName=Ada lastName=Lovelace email=ada@example.com \
  resume=~/cv.pdf cover=~/cover.pdf answers.sponsorship=No answers.workAuthorized=Yes
jobhunt discover                          # rank the postings that pass the filters
jobhunt queue add 0 3 --focus "agent evals" # {focus} finishes the why-us template
jobhunt apply --dry-run                   # fill every form, submit nothing
jobhunt apply                             # shows the queue, asks, then submits
jobhunt run start --detach                # the same in the background
jobhunt run stop | resume | restart | list | show
jobhunt skip 4 --reason onsite            # never show or send it again
jobhunt status
jobhunt history --since 7d --type job-outcome
jobhunt config                            # which file, which profile, the filters in effect
jobhunt config set workplace=remote,hybrid pay.min=180k exclude=CLEARANCE
```

**Discovery** reads a Markdown list of companies (by default
[awesome-ai-startups-hiring](https://github.com/vinitshahdeo/awesome-ai-startups-hiring)),
guesses each one's board on Ashby, Greenhouse, Lever and Workable, and needs no
key or login for any of them. It filters on workplace, country, title and pay,
scores what is left on weighted terms (by default: AI coding tools, agentic
work, the JS stack), and flags what a listing's summary hides — `ONSITE`,
`CLEARANCE`, `NON-JS`, `LOCATION-BOUND`. Every filter is per profile and only
reads a field where the ATS really has it:

| filter    | Ashby               | Greenhouse                 | Lever                  | Workable        |
|-----------|---------------------|----------------------------|------------------------|-----------------|
| workplace | workplaceType       | location text              | workplaceType          | remote only     |
| countries | address + text      | location text              | country + text         | country + text  |
| pay       | compensation tiers  | pay ranges, else the text  | salaryRange, else text | none            |

Ashby's `isRemote` is true for hybrid roles too, which is why it is not read.
A posting with no stated pay passes, flagged `pay:unknown`, unless
`pay.require=true`. `jobhunt --help` lists every filter key.

**Applying** drives [TronBrowser](https://tronbrowser.dev)'s `tron automate`
MCP server, matching fields by label to the profile. It stops with
`needs-human-review`, naming the fields, at a required question nothing
answers, a résumé the page does not show as attached, or a required consent or
arbitration box — agreeing to terms is never the tool's call. `jobhunt profile
answer <name> "<label regex>" <value>` answers a new question from then on.
Greenhouse emails a security code before accepting an application: when the
profile's email has a [`mail`](#mail) account, the code is read from the inbox,
and otherwise the run prints `awaiting-code` with a file to write it to.

**Runs** are records on disk, written after every step, so they survive a stop,
a crash or a reboot. `run stop` abandons a form that is not yet submitted (or
is waiting for a code, since nothing is sent without it) and finishes one past
its final submit. A crashed run's interrupted job is redone on `resume`, unless
it had clicked its final submit, in which case it is counted as sent
(`unverified`) — sending it again is the one mistake that cannot be undone.

**Profiles** bundle identity, résumé and cover letter, answers, the why-us
template and the filters, so one person can look for two kinds of role. They
live in `~/.config/cli-tools/jobs.json` (0600, or `$JOBS_CONFIG`); the repo
ships empty defaults and no identity. State lives in `$JOBS_STATE`, the file's
`"state"`, or `~/.local/share/cli-tools/jobs`:

| Path | What |
| --- | --- |
| `applied.jsonl` | every posting handled, from any profile — the never-twice list, keyed by job id so a board URL and its embed form are one job |
| `history.jsonl` | append-only audit log: profile, filter and queue changes, skips, runs, outcomes (never field values or codes) |
| `runs/<id>.json` | one run, job by job |
| `profiles/<name>/` | `shortlist.json`, `queue.json`, `results.jsonl`, `logs/`, `codes/` |

Browser: `TRON_AUTOMATE_BIN` (default
`~/.local/lib/tronbrowser/tronbrowser/sdk/automate-bin.js`) and
`TRON_CHROMIUM_BIN`, or `"tron": { "automateBin", "chromiumBin" }` in the file.
It needs a tron with `browser_upload`. tron does not take its Chromium down when
it is killed, so each job's browser runs in its own process group and the
group is what gets closed, including by the crash recovery.

### `openinstall`

Give a repo an idempotent `bin/install.sh`, an [OpenInstall](https://logicsrc.com/openinstall)
script that puts the app into service on whatever box it runs on: bun or node,
postgres and redis, the build, a systemd unit, an nginx site with a Let's
Encrypt certificate, and a health check. Running it twice changes nothing the
second time, and it never touches a unit or nginx site it did not write.

```bash
openinstall init                                   # bin/install.sh + bin/install.conf in this repo
openinstall init --port 3100 --domains "myapp.com www.myapp.com" --postgres
openinstall check                                  # present, executable, valid bash, current?
openinstall print > install.sh                     # just the script
```

On the server:

```bash
git clone https://codeberg.org/me/myapp && cd myapp
./bin/install.sh            # setup + build + activate
./bin/install.sh status
```

Settings live in `bin/install.conf` (committed, never secrets), and the
environment overrides them. Secrets go in `~/.local/share/<app>/app.env`.
`init` never overwrites a `bin/install.sh` or `install.conf` that differs from
what it would write; `--force` does.

It is the same script `sh1pt ship --target deploy-ssh` runs, which adds git or
rsync delivery, release directories with instant rollback, and secrets from the
vault. `templates/openinstall/install.sh` is a vendored copy: the canonical one
is sh1pt's `packages/targets/deploy-ssh/bin/install.sh`, so change it there
first.

### `alchemy`

[Alchemy](https://www.alchemy.com/)'s CLI,
[@alchemy/cli](https://www.npmjs.com/package/@alchemy/cli): onchain data
(balances, tokens, NFTs, transactions, gas, raw RPC), your Alchemy apps, agent
wallets and x402 payments, across EVM chains and Solana.

```sh
alchemy auth                              # link your account in a browser, pick an app
alchemy auth login --device-code          # the same on a headless box
alchemy evm data balance vitalik.eth      # a balance; ENS names work
alchemy evm gas                           # current gas
alchemy evm tx <hash>                     # one transaction
alchemy app list                          # your Alchemy apps
alchemy --json --no-interactive evm gas   # for scripts and agents
alchemy --help                            # it is upstream's CLI: upstream's flags
```

Everything is handed through untouched, so
[upstream's docs](https://www.alchemy.com/docs/alchemy-cli) are the docs. Two
flags are ours, spelled `--self-*` because every plain word belongs to them:

```sh
alchemy --self-update                     # reinstall the latest release
alchemy --self-where                      # which copy runs, and from where
```

**The first run installs it**, into `~/.local/share/cli-tools/vendor/alchemy`
rather than globally, for the reason [`openmcp`](#openmcp) spells out:
upstream's executable is also called `alchemy`. A global install that is not
this wrapper (`moshcode install alchemy` makes one) is used as it is.
`ALCHEMY_BIN` points at a copy you would rather run, and `ALCHEMY_SPEC` pins a
version. Credentials are upstream's: `alchemy auth`, or `ALCHEMY_API_KEY` in
the environment.

### `ngc`

[NVIDIA](https://www.nvidia.com/)'s [NGC CLI](https://org.ngc.nvidia.com/setup/installers/cli):
the NGC catalog and registry (models, containers, resources, Helm charts) and
your org, from the terminal.

```sh
ngc user who                              # who the key belongs to
ngc config current                        # org, team, and where the key comes from
ngc registry model list 'nvidia/*'        # models in the catalog
ngc registry image list 'nvidia/*'        # container images
ngc registry model download-version nvidia/<model>:<version>
ngc --format_type json user who           # for scripts and agents
ngc --help                                # it is upstream's CLI: upstream's flags
```

Everything is handed through untouched, so
[upstream's docs](https://docs.ngc.nvidia.com/cli/) are the docs. Two flags are
ours, spelled `--self-*` because every plain word belongs to them:

```sh
ngc --self-update                         # reinstall the latest release
ngc --self-where                          # which copy runs, from where, and its key source
```

**The first run installs it**, into `~/.local/share/cli-tools/vendor/ngc`. It is
not an npm package: NVIDIA ships a zip from its own resource API, so the latest
version is read from there (`NGC_VERSION` pins one), the zip's SHA256 is checked
against the one in that version's release notes, and the unpacked tree is checked
the way NVIDIA's install instructions do it,
`find ngc-cli/ -type f -exec md5sum {} + | LC_ALL=C sort | md5sum -c ngc-cli.md5`.
Either mismatch refuses the install, and a refused update leaves the working copy
in place. Linux x64 and arm64 only; macOS is a `.pkg` from NVIDIA, which `ngc`
runs once `NGC_BIN` points at it.

Like [`alchemy`](#alchemy), upstream's executable has this wrapper's name, so it
never follows PATH back into itself. In order it runs `NGC_BIN`, its own copy, a
copy installed by hand in `~/.local/share/ngc-cli`, or any other `ngc` on PATH.

**The key**: upstream's own sources win, `NGC_CLI_API_KEY` in the environment or
`~/.ngc/config` from `ngc config set`. With neither, `ngc` passes `NGC_API_KEY`
and `NGC_ORG` from [`cli-tools config`](#api-keys) to it as `NGC_CLI_API_KEY` and
`NGC_CLI_ORG`, so `cli-tools config pull` is all a new box needs. The key goes
into the child's environment and is never printed.

### `nim`

NVIDIA's hosted [NIM](https://build.nvidia.com/) inference API, which is
OpenAI-compatible at `https://integrate.api.nvidia.com/v1`.

```sh
nim models                                # every model id it serves; no key needed
nim models nemotron                       # filtered
nim chat "explain RAID 5 in two lines"    # one reply, to stdout
git diff | nim chat -m nvidia/nemotron-3-super-120b-a12b --max-tokens 400
nim key                                   # can this key call the hosted API?
nim models --json                         # --json on all three
```

The default chat model is `openai/gpt-oss-20b`; `NIM_MODEL` changes it and
`NIM_BASE_URL` points at another OpenAI-compatible endpoint, such as a NIM you
run yourself. The key is the first of `NVIDIA_API_KEY`, `NVIDIA_NIM_API_KEY` and
`NGC_API_KEY`, from the environment or `cli-tools config`.

Most of what it adds is saying why a call failed, because NVIDIA's answers do not:

- **`403 Authorization failed`** means the key is real but cannot use the hosted
  API: the build.nvidia.com account is not verified yet ("API Access
  Unavailable"), or the key was generated without "Public API Endpoints". An NGC
  catalog key gets exactly this. `nim key` makes one 1-token call and says which.
- **`410 Gone`** means the model reached end of life, and NVIDIA's `detail` says
  when; it is printed as is. `meta/llama-3.1-8b-instruct` and
  `meta/llama-3.3-70b-instruct` went on 2026-08-26.

Not to be confused with the Nim language's compiler, also `nim`: this one is in
`~/.local/bin`, which comes first on PATH.

### `openmcp`

The OpenMCP catalog of MCP relays, from the terminal:
[@logicsrc/openmcp](https://www.npmjs.com/package/@logicsrc/openmcp), the
reference client and server for the [OpenMCP](https://logicsrc.com/openmcp)
spec, pointed by default at the live catalog at
[openmcp.logicsrc.com](https://openmcp.logicsrc.com).

```sh
openmcp relays                          # what the catalog lists, online and verified
openmcp find "fetch a page"             # search every relay's tools
openmcp call obscura.openmcp.logicsrc.com fetch_page '{"url":"https://example.com"}'
openmcp add https://your.site           # register a relay you operate (probed, then listed)
openmcp probe https://your.site         # what a catalog would find, without one
openmcp serve                           # run a catalog of your own
openmcp --help                          # it is upstream's CLI: upstream's flags
```

Everything is handed through untouched, so upstream's docs are the docs. Two
flags are ours, spelled `--self-*` because every plain word belongs to them:

```sh
openmcp --self-update                   # reinstall the latest release
openmcp --self-where                    # which copy runs, and from where
```

**The first run installs it**, into `~/.local/share/cli-tools/vendor/openmcp`
rather than globally, for the reason [`agenticjobs`](#agenticjobs) spells out:
upstream's executable is also called `openmcp`, and a private prefix means the
name exists once. `OPENMCP_BIN` points at a copy you would rather run, and
`OPENMCP_SPEC` pins a version.

**Three plain words are intercepted, and only for the copy we installed.**
`update`, `uninstall` and `where` are upstream's, answered from the
`manifest.json` its own installer writes; a copy npm puts in our prefix has
none, so those three are answered here when the copy that would run is ours
and handed through when it is not.

Upstream's own installer is one line and brings its own Node 24 when the box
has none:

```sh
curl -fsSL https://openmcp.logicsrc.com/install.sh | sh
```

It writes a real script to `~/.local/bin/openmcp`, the directory this repo
links into, and `install-links.mjs` never takes over a real file even with
`--force`: on a box that ran it you will see `SKIP … is a real file` and keep
the copy you already had, which is the right outcome. Remove that script first
if you want this wrapper to own the name.

### `shorten`

Mints a short link on the Moshpit registry and prints it. `/f/<code>` answers a
`302` to wherever it points, from anywhere — no resolver, no extension, nothing
installed on the other end.

```sh
shorten https://pit.moshcode.sh/n/blue.eggs/the-post-i-wrote-on-tuesday
#      → https://pit.moshcode.sh/f/k7mq2xd

shorten https://example.com/x --name blue.eggs   # file it under a name you hold
shorten list                                     # yours, with hit counts
shorten rm k7mq2xd                               # it stops resolving
shorten https://example.com/x --bare | pbcopy    # just the url
```

**Nothing to configure on a machine where the pit works.** The token
`moshcode login` already wrote is picked up from `~/.moshcode/credentials.json`;
`cli-tools config set moshcode` and `MOSHCODE_API_KEY` are for a box that has the
key but not moshcode.

Minting is authenticated because an anonymous shortener is an open redirector
with a database attached. It is also idempotent per account — the same url twice
returns the same code — so this is safe to retry and cannot quietly split one
destination's hits across two codes.

The registry owns what may be shortened (`http(s)` only, and a short link may
not point at itself), and this passes its refusals through verbatim rather than
keeping a second, looser copy of those rules that would drift. The short url is
the only thing on stdout, so it pipes.

The same thing lives inside moshcode as `/shorten`; this is the copy that pipes.

### `proxy`

Call the web through the residential proxies we pay for. Everything past the
keys is [`@profullstack/proxy`](https://github.com/profullstack/proxy), run
in-process, so `proxy --help` is its help.

```sh
proxy https://example.com                    # body to stdout, US residential exit (Proxiware)
proxy -i -c gb https://example.com           # status + headers, UK exit
proxy -s job42 --ttl 10 https://example.com  # sticky: same exit IP for 10 minutes
proxy -p webshare https://example.com        # a specific provider
proxy ip                                     # 50.25.147.254  US North Carolina …  AS19108 Optimum  (proxiware)
proxy status                                 # credit, plan, renewal, expiry per provider
export HTTPS_PROXY="$(proxy url --reveal)"   # hand the URL to another tool
proxy serve --port 8888                      # local forward proxy holding the credentials + JSON API
proxy mcp                                    # MCP server on stdio
proxy tui                                    # accounts and a live exit test
```

**Keys need no setup on a box that can reach the team vault.** The first run
with none stored pulls the proxy keys (only those) from the same vault
`cli-tools config pull` reads, and caches them in the credential store; later
runs are local. Shell variables still win, one by one. To set one by hand:
`cli-tools config set proxiware_proxy_password`.

The default User-Agent is `curl/8.5.0 (+@profullstack/proxy)` because ESPN, for
one, allowlists curl-like agents and refuses browser and runtime defaults
whatever the exit IP. Exit codes follow curl where it has one: 22 for a non-2xx
answer, plus 3 for no credentials.

### `users-dump`

Every user account across the fleet, as one CSV: `name,email,site,last_login,created_at,source`.

```sh
users-dump discover            # once, and again after a new app ships
users-dump -o users.csv        # ~75 s for the whole fleet
users-dump --only ugig.net,tsbb --json
users-dump sources             # what a dump would read
```

It reads four kinds of database, and each needs a different key:

- **Supabase.com.** Every project on the account, through the management API with
  one token (`auth.users`, read-only). A project nobody wrote down is still
  found. The name comes from auth metadata, then from the app's own `profiles`,
  `user_profiles` or `users` table. An app-side `last_active_at` beats
  `last_sign_in_at` when it is later.
- **Turso / libSQL and SQLite Cloud.** Read over their HTTP APIs with the URL and
  token in each app's vault. No client library.
- **Self-hosted Supabase.** Read through the GoTrue admin API with the
  service-role key. Hosted projects the token already reads are skipped here, so
  rows are not doubled.
- **Postgres and SQLite on our own boxes.** Read from a connection URL, or from a
  file path through `ssh <host> sqlite3 -readonly -json`.

`discover` pulls every prod vault in the team (about 55 s for 135), finds those
databases and the live `SUPABASE_ACCESS_TOKEN` (only one copy is), and writes
their *locations* to `~/.config/cli-tools/users-dump.json`: vault and variable
names, never values. The dump pulls those vaults again at run time, so a rotated
token keeps working and the file holds no secret. Running `discover` again keeps
anything added or edited by hand (`site`, `skip`, `tables`). A database it cannot
see goes in by hand:

```json
{ "site": "example.com", "kind": "sqlite", "ssh": "vienna", "path": "/srv/example/data.db" }
{ "site": "example.com", "kind": "postgres", "url": "postgres://…" }
```

Each app designed its own schema, so the users table is found by its shape
rather than by a query per app. It is a table called `users`, `auth_users`,
`accounts` or `actors` that has an email column. The name is the first of
`display_name`/`full_name`/`name`/`username`/`handle`. The last login is a
`last_login_at`-style column, or else the newest row in `sessions`. `tables`
in a config entry overrides the guess. One app with two account tables gives
one row per address.

The CSV goes to stdout, or to `--out` (written 0600). A summary goes to stderr
with each source's count and, for any that failed, the reason: a paused node, no
users table, a hostname only reachable from inside Railway. A database that
could not be read shows up there rather than as a silent zero.

### `sysupdate`

Bring this box up to date — package lists, packages, snaps:

```sh
sysupdate                # apt update, apt upgrade, snap refresh
sysupdate --yes          # ...without stopping to ask
sysupdate --no-snap      # apt only
sysupdate --dry-run      # print the commands, run nothing
```

It runs the three steps in order and **stops at the first one that fails**,
which is the `&&` the shell one-liner had: there is no point upgrading against
package lists that failed to refresh, and a snap refresh afterwards only buries
the real error further up the scrollback.

Each step goes through `sudo` unless you are already root — a minimal image may
have no `sudo` on it at all, and asking for it there fails for a reason that
has nothing to do with updating anything. A box with no snapd skips the snap
step and says so, rather than reporting a failure for something that was never
going to run.

**`apt`, not `apt-get`, and that is deliberate.** They are not the same
command: `apt upgrade` installs a package that needs a new dependency, while
`apt-get upgrade` holds it back. That difference is how kernels and security
updates quietly never land on a box everybody believes is current — the same
trap [`root-ubuntu.sh`](#root-ubuntush) works around with
`apt-get --with-new-pkgs`.

**Not `cli-tools update`.** That one moves *this checkout* to the current
commit. One word cannot usefully mean both that and "upgrade the operating
system", so the command is `sysupdate` and the pit alias is `/update` — which
is safe precisely because nothing on `PATH` answers to that name.

When the upgrade lands a kernel or a libc, it says a reboot is required and
names the packages. That is the moment people stop thinking about it, and the
one still running is not the one now on disk.

Debian and Ubuntu only; it refuses a machine with no `apt` rather than running
two thirds of a three-step plan on a box it was never meant for.

### `user-export`

Every user account across many databases, as one CSV of
`site,name,email,last_login`:

```sh
user-export --example > ~/.config/cli-tools/user-export.json   # then edit it
user-export -o users.csv                  # all sources; file is created mode 600
user-export --only app.com,blog.example   # just these sites
user-export --source > users.csv          # add the source each row came from
```

The config lists sources, and nothing in the command knows whose they are:

| `type` | Reads | Needs |
| --- | --- | --- |
| `supabase-management` | `auth.users` on every project an access token can see | `token`; optional `include`, `exclude`, `sites` (project → label), `queries` (project → SQL) |
| `supabase-auth` | one instance, cloud or self-hosted, via the GoTrue admin API | `site`, `url`, `serviceKey` |
| `libsql` | Turso / libSQL over HTTP (no client library) | `site`, `url`, `token`, `query` |
| `sqlite` | a file, opened read-only | `site`, `path`, `query`; optional `via` |
| `postgres` | any Postgres, in a read-only transaction | `site`, `query`, `url` and/or `via` |
| `exec` | any command that prints a JSON array or a CSV with a header | `site`, `command` |

Custom queries alias their columns to `name`, `email` and `last_login`.

A database that only answers from inside its own host (a platform's private
network, a SQLite file on a container volume) is read through `via`, a prefix
that runs one shell command there: `ssh db.internal`, `railway ssh -p <project>
-s <service> -e production`, `docker exec my-app sh -c`. The reader goes through
it: psql with `default_transaction_read_only=on` and the rows as one
`json_agg`, or a few lines of bun/node that open the SQLite file read-only.
Nothing is installed on the far side and the query is base64, so no quoting
survives into the remote shell.

Secret fields are references, so the config can be shared while the values are
not: `env:NAME` reads the environment, `vault:<project>/<env>/<KEY>` pulls a
[logicsrc](https://logicsrc.com) team vault (team from `"vaultTeam"`, or
`vault:<team>/<project>/<env>/<KEY>`), once per vault, decrypted only in memory,
and `cmd:<shell>` takes a command's trimmed stdout — for keys that already live
in a platform, e.g. `cmd:railway variable list -p <id> -s web -e production
--json | jq -r .TURSO_AUTH_TOKEN`.

A source that fails is reported on stderr and the rest still export; the exit
status is 3 when the output is partial. The config is found at `--config`, then
`$USER_EXPORT_CONFIG`, then `~/.config/cli-tools/user-export.json`.

#### `--clean`: the list worth mailing

```sh
user-export --clean -o list.csv --dropped dropped.csv   # email,first_name,last_name
```

`--clean` writes one row per address, `email,first_name,last_name`, and drops,
in this order: myna unsubscribes (`optedOut` in `~/.config/myna/contacts.json`),
addresses Resend bounced, suppressed or got a complaint about in the last 31
days (key from `$RESEND_API_KEY`), the config's `clean.excludePatterns` (our own
test accounts), addresses that never logged in on any site, and then whatever
[`email-cleaner`](#email-cleaner) rejects (with `--allow-no-website`).
`--dropped` writes `email,reason` for the rest. A raw export mailed as-is bounced
at 16%: signups that never came back bounced at 36%, everyone else at 3%.

```json
"clean": {
  "resendKey": "env:RESEND_API_KEY",
  "resendDays": 31,
  "mynaContacts": "~/.config/myna/contacts.json",
  "excludePatterns": ["^claude-diag-", "^e2e-[^@]*@example\\.com$"]
}
```

`--keep-never-logged-in`, `--no-resend` and `--no-dns` switch single steps off.
Supabase sources should select only `email_confirmed_at is not null`.

#### `--full`: contact columns, enriched

```sh
user-export --clean --full -o list.csv   # email,first_name,last_name,company_domain,job_title,linkedin_url
user-export --full -o everyone.csv       # the same, every address, uncleaned
```

`--full` writes one row per address with six columns and always enriches it
(`--no-enrich` skips that). Any source may return `first_name`, `last_name`,
`job_title`, `linkedin_url` and `company_domain` alongside the usual columns;
the default Supabase query takes them from sign-up metadata (`job_title`,
`title`, `headline`; `linkedin_url`, `linkedin`; `company_domain`, `website`).

Enrichment reads the config's `enrich` array: sources of the same types,
usually our other databases, whose rows are matched to users by email. They only
fill blank fields, and earlier sources win. `company_domain` falls back to the
address's own domain unless that is webmail, and a domain a source names
replaces that guess. LinkedIn values are normalized to
`https://www.linkedin.com/in/<handle>`; anything that is not a LinkedIn URL is
dropped.

```json
"enrich": [
  { "type": "postgres", "site": "crm", "via": "ssh db.internal", "url": "postgresql:///crm",
    "query": "select email, first_name, last_name, title as job_title, linkedin as linkedin_url, domain as company_domain from people where email is not null" }
]
```

With `"linkedin": {"serpKey": "<secret reference>"}` in the config, `--full`
then searches Google through [ValueSERP](https://valueserp.com) for everyone
still missing a `linkedin_url` (LinkedIn's own search needs a login):

- `site:linkedin.com/in "First Last" <company>`: a profile counts only when its
  title carries every part of the name and, with a company, the company's name
  is in the title or snippet. With no company, the name must also be the
  profile's slug and be the only such profile in the results.
- Failing that, `site:linkedin.com/company "<domain>"`: the company page whose
  title or slug names the company, or whose text carries the domain.

Raw results are cached in `~/.cache/cli-tools/linkedin-lookup.json`, so a rerun
only searches new contacts and a stricter rule costs nothing. `maxSearches`
(default 3000) or `--linkedin-max N` caps new searches per run; a 402 (credits
gone) stops the search and keeps what it found. `--no-linkedin` skips it.

### `email-cleaner`

Clean a mailing list before you send to it, with the options of
[emaillistcleaner.org](https://emaillistcleaner.org/) and none of the upload:

```sh
email-cleaner list.txt > clean.txt
email-cleaner users.csv --invalid rejected.csv --report > clean.csv
some-export | email-cleaner --format json     # valid, invalid with reasons, stats
email-cleaner --no-dns < pasted.txt           # offline: no DNS lookups
```

Input is addresses separated by newlines, commas or semicolons, plain or
`Name <addr>`, or a CSV whose header has an email column (`email`, `e-mail`,
`mail`, `address`; comma, semicolon or tab delimited). The kept entries come
back in the same shape: a list keeps its separator and display names, a CSV
keeps its header and every other column byte for byte.

| Check | Reason code | Removed unless |
| --- | --- | --- |
| Not an address | `syntax` | always removed |
| Provider typo (`gmial.com`, `hotmial.com`, `icloud.co` ...) | `typo` | `--fix-typos` rewrites it and logs the fix |
| Domain does not exist (NXDOMAIN) | `no-domain` | always removed |
| No MX and no A/AAAA to fall back to | `no-mx` | always removed |
| Takes mail but no A/AAAA on the apex or `www` | `no-website` | `--allow-no-website` |
| Role account (`info@`, `support@`, `noreply@` ...) | `role` | `--allow-role` |
| Disposable domain | `disposable` | `--allow-disposable` |
| Seen before (Gmail ignores dots and `+tags`, others `+tags`) | `duplicate` | `--allow-duplicates` |
| Placeholder (`nothanks@`, `test@test.com`, `example.com`, `.test`, `.invalid`) | `unlikely` | `--allow-unlikely` |

The first of a set of duplicates is the one kept. DNS goes to one server
(`--dns-server`, default `8.8.8.8` like the site), never the system resolver,
with a per-domain cache, 16 lookups at a time (`-j`) and a timeout
(`--dns-timeout`, default 4000 ms). An answer that is neither yes nor no, a
timeout or a SERVFAIL, keeps the address and says so in the log: nobody is
dropped for what the DNS failed to say.

| Flag | Effect |
| --- | --- |
| `--format text\|csv\|json` | output shape (default: the input's) |
| `--invalid FILE` | also write the rejected entries to FILE, same shape |
| `--report` | to stderr: analysis log, a bar chart of results, special types, top 5 domains |
| `--disposable-list FILE` | more disposable domains, one per line |
| `--no-dns` | syntax, typo, role, disposable, duplicate and unlikely only |

`--format json` prints
`{"valid":[{input,email,name?,row?}],"invalid":[{input,email,reasons,suggestion?}],"stats":{total,valid,invalid,byReason,topDomains}}`,
where `row` is the CSV record keyed by header. Exit status is 0 whenever the
list was cleaned, 2 on bad input or usage.

The disposable list is
[disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains)
(CC0), vendored in [`data/`](data/README.md). The role and placeholder lists
are short and live in `src/email-cleaner.ts`, which also exports
`cleanEmails(entries, options)` and `cleanText(text, options)` for other tools.

### `root-ubuntu.sh`

Sets up a server the way we like them, and keeps it that way. It is the odd one
out in this repository: a single bash script rather than a TypeScript command,
because it has to run on a machine where nothing is installed yet — including
Node. Nothing links it onto `PATH`; you curl it onto the box.

```sh
# on the server, as root
curl -fsSL https://raw.githubusercontent.com/profullstack/cli-tools/master/root-ubuntu.sh \
  | bash -s -- --refresh
```

**`bash`, not `sh`.** `/bin/sh` on Ubuntu is dash and this script is bash
throughout. Piping it into `sh` stops with one sentence telling you so rather
than a syntax error on a line you never typed.

A pipe has no terminal on stdin, so that form is always non-interactive: it
takes defaults instead of reading answers out of its own source. To be asked the
questions, download it first:

```sh
curl -fsSLO https://raw.githubusercontent.com/profullstack/cli-tools/master/root-ubuntu.sh
chmod +x root-ubuntu.sh
./root-ubuntu.sh                    # as root
./root-ubuntu.sh alice bob          # ...and provision two accounts
./root-ubuntu.sh alice --groups sudo,docker
```

What a run does:

- apt update/upgrade, base packages, unattended security updates
- `ufw`, with ssh opened *before* the firewall is enabled
- accounts and groups — created, or refreshed if an earlier run made them
- zsh + oh-my-zsh, oh-my-tmux, mise, moshcode, chawan
- nginx: `~/public_html` at `/~user` and `user.$WEB_DOMAIN`, plus per-user dev
  apps at `<app>.<user>.$WEB_DOMAIN`, static or reverse-proxied
- Let's Encrypt, wildcard via DNS-01 where credentials allow it

**Re-running is the update path.** Every step converges rather than assuming a
blank machine: files it owns are rewritten only when the content really changed,
so nginx is not reloaded for nothing; files a user has since edited are never
clobbered, and the new version is left beside them as `.new`; and a lock file
makes two concurrent runs impossible. On a settled box a re-run reports that
nothing changed, which is the point.

#### Accounts and groups

New accounts land in `DEFAULT_GROUPS` when `--groups` is not passed. That
default is `users` while confinement is on and `sudo,admin` when it is off — an
unattended run (`--refresh`, or anything piped into bash) never reaches the
group prompt, so it is what *every* account it creates gets, and handing a new
tenant sudo on a confined box would be handing them the way straight back out
of it. Setting the key yourself, in the environment or in `server.conf`, always
wins over both.

A full run is the wrong tool for a one-line change — putting somebody in
`docker` should not drag an apt upgrade and a possible reboot behind it — and
`--groups` could only ever *add*. `groups` is the rest of it:

```sh
./root-ubuntu.sh groups                          # every account, and its groups
./root-ubuntu.sh groups alice                    # just this one
./root-ubuntu.sh groups add alice docker,users   # as root
./root-ubuntu.sh groups rm alice docker          # as root
./root-ubuntu.sh groups set alice sudo,admin     # exactly these, drop the rest
./root-ubuntu.sh groups create|delete|members deploy
```

Listing needs no privilege; everything that changes something needs root. Each
verb is a thin wrapper over the tool that already does the job — `gpasswd -a`,
`gpasswd -d`, `usermod -G`, `groupadd`, `groupdel` — so nothing here has its own
idea of what `/etc/group` looks like.

`rm` and `delete` are one word apart and one of them is destructive, so they are
told apart by what their first argument *is*: `rm` takes a login and refuses
anything else, `delete` takes group names and refuses anything else. `groups rm
docker` is *"no such user: docker"*, not a deleted `docker` group.

Two refusals, both liftable with `--force`: taking the **last** member out of
`sudo`/`admin`/`wheel`, which locks the box out of root with no way back in from
the box itself, and deleting a group below gid 1000, which is the system's and
cannot be recreated on the same gid.

#### Shared volumes

`share` opens a mounted volume to the `users` group — `2775 root:users`,
setgid, so the first writer does not lock everyone else out. A
provider-attached block volume arrives `root:root 0755` and needs it applied
after the fact:

```sh
./root-ubuntu.sh share /mnt/volume_example -R
```

A directory has exactly one group, so a volume that **both people and a daemon**
write to cannot be said in a mode at all. `--group` adds the second one as a
POSIX ACL — the grant plus the inherited default, so files created later are
covered too:

```sh
./root-ubuntu.sh share /mnt/volume_example --group www-data -R
```

That needs the `acl` package (a run installs it) and a filesystem mounted with
ACL support; `ls -l` then shows a trailing `+` and `getfacl` shows the rest.
`--private` puts a share back to `0700` and strips the ACL with it, because a
mode that says private while a leftover entry still hands the directory to a
daemon is worse than no lock at all.

#### Confinement

These are multi-tenant boxes — several people on one dev server, and the root
VPSes we sell hand a customer an *account*, never the root password. So every
account that is not an admin is confined, by default, with nothing to remember:

| | before | confined |
|---|---|---|
| someone else's home | `0751`, walk in and read what is world-readable | `0700` |
| `ps -ef` | every command line on the box, tokens and all | your own processes |
| memory / tasks | unbounded; one runaway build is everybody's outage | `MemoryMax=50%`, `TasksMax=4096` |
| fork bomb | takes the box | stopped at `nproc` |
| `ssh -R` | relay out under our IP | refused (`ssh -L` still works) |
| kernel | `kptr`/`dmesg`/`perf` readable | raised to a floor |

```sh
./root-ubuntu.sh confine            # what is confined here, and what is not
./root-ubuntu.sh confine apply      # re-apply without a full run
CONFINE=0 ./root-ubuntu.sh --refresh   # turn the whole thing off
```

**root is never confined, and neither is an admin.** Every cap is lifted again
for uid 0 and for everyone in `CONFINE_EXEMPT_GROUPS`, explicitly, by uid —
because `user-.slice.d` is a prefix drop-in that otherwise applies to root's own
slice too, and the account you fix a wedged box with must not be subject to the
cap that is wedging it. Membership is recomputed on every run, so promoting
somebody releases them and demoting them confines them again without anyone
having to remember which flag was passed when the account was made.

**It will not take sudo away from an account that already has it.** Demoting a
live sudoer unattended is how you lose a box: it might be a colleague, the only
other admin, or the account your own automation logs in as. `confine` names them
and stops there; `groups rm <user> sudo` is the rest, with a human present.

Two details worth knowing. nginx has to walk through a home to reach
`~/public_html`, and the old answer — `chmod o+x` — opens that path to every
account on the box; confinement grants `www-data` an **execute-only ACL**
instead, so it can traverse without listing, and only where something is
actually published. And the kernel settings are **floors, not values**: Ubuntu
ships `perf_event_paranoid=4` and `unprivileged_bpf_disabled=2` already stricter
than what is asked for, so writing them unconditionally would loosen the box in
the name of hardening it. Anything already stricter is left alone.

Setting a home to `0700` closes the path to what is inside it; it does not
change the mode of files that are already there. `CONFINE_UMASK` stops new ones
being created world-readable behind it.

#### Configuring it

Read from the environment first, then `$SERVER_CONFIG`, then
`/etc/cli-tools/server.conf`. Copy [`server.conf.example`](server.conf.example),
which documents every value:

```sh
install -d -m 0755 /etc/cli-tools
install -m 0600 server.conf.example /etc/cli-tools/server.conf
```

`KEY=value`, one per line, `#` for comments. The file is **read, not sourced**:
nothing in it executes, so `$(…)` in a config file stays literal text instead of
running as root, and the environment still wins over the file. It is not JSON
either — the script runs before apt has put `jq` on the box, and a bootstrap
that cannot read its own config until it has installed a parser has a hole in
it.

**Dotfiles are optional and are not in this repository.** They cannot be: a
dotfiles tree carries ssh config, `known_hosts` and sometimes keys, and this
repo is public. Point `DOTFILES_REPO` at your own and the script clones it;
leave it unset and the box still gets everything else, with each account keeping
whatever dotfiles it already had. Running the script from inside a dotfiles
checkout also works — it recognises one by its content, not its name.

**No credentials, ever, in the file itself.** `ACME_EMAIL` has no default,
because a public script must not ship somebody's address and a made-up one sends
a stranger's certificate warnings into a black hole. There is no default ad slot
for the same shape of reason: a slot id is an account, so shipping one would bill
every box that ever ran this to whoever owned it.

### `root-w3bs-os.sh`

The same job as [`root-ubuntu.sh`](#root-ubuntush) on **W3BS OS** (Alpine
Linux: musl, apk, OpenRC, busybox ash). Same flags, same `server.conf`, same
state directory, same managed-file rule, same subcommands (`groups`, `confine`,
`mount`/`share`, `sandbox`):

```sh
# on the server, as root (doas on the ISO)
curl -fsSL https://raw.githubusercontent.com/profullstack/cli-tools/master/root-w3bs-os.sh \
  | bash -s -- --refresh
./root-w3bs-os.sh alice --groups wheel     # downloaded first, to be asked questions
```

A stock Alpine box has no bash: `sh root-w3bs-os.sh` installs it and re-runs
itself; piped into `sh` it says so in one sentence instead.

What differs from the Ubuntu script:

- **Packages go through the `w3bs` CLI.** `w3bs dist-upgrade --yes` (or `w3bs os
  update`, once the CLI has it) upgrades the system and every W3BS package; apk
  adds the base packages; moshcode, threatcrush, hqterm/hqsh and (with
  `--with-sh1pt`) sh1pt are `w3bs install <catalog id>` per account, with the
  publisher's curl installer only as the fallback where w3bs is missing. A daily
  `/etc/periodic/daily/w3bs-os-update` replaces unattended-upgrades.
- **Caddy instead of nginx + certbot + acme.sh.** Every page and dev app is a
  named Caddy site, so each gets its own certificate from Caddy (no wildcard, no
  DNS-01, no renewal job). One import file per account in `/etc/caddy/users`,
  regenerated every minute from `~/public_html` and `~/apps`; your own sites go
  in `/etc/caddy/conf.d`. Admin API on loopback. `WEB_TLS=auto|internal|off`.
- **OpenRC first, systemd when it is the running init.** Timers become crond
  jobs; the ssh-agent is one long-lived agent per account on `~/.ssh/agent.sock`;
  zram is `zram-init`; the per-user resource caps are a cgroup v2 group per
  confined account (`/sys/fs/cgroup/w3bs.confined/<login>`), kept by a
  once-a-minute sweep and, where sshd has PAM, a `pam_exec` hook at login.
- **wheel is the admin group** (doas and the ISO use it); `DEFAULT_GROUPS` is
  `users` with confinement on and `wheel` with it off.
- **Key-only accounts get a `*` password, not `!`.** Alpine's sshd is built
  without PAM, and then a `!` password is a locked account: even a valid key is
  refused.
- Refuses to run anywhere but Alpine (Ubuntu/Debian are pointed at
  `root-ubuntu.sh`); `--force` overrides it.

Not ported: the sponsor ad (nginx SSI), `networkd-dispatcher` (Alpine has no
systemd-networkd), and the threatcrush enforcing daemon under OpenRC (its
installer writes a systemd unit). PAM limits are written but only bite where
sshd runs with PAM (`openssh-server-pam`, `UsePAM yes`); `confine` says which.

## As a moshcode plugin

This repo is also a plugin marketplace:

```sh
moshcode plugin marketplace add profullstack/cli-tools
moshcode plugin install tools@cli-tools     # /tools:install, /tools:list
moshcode plugin install blog@cli-tools      # /blog:post, :check, :list, :feed
moshcode plugin install domain@cli-tools    # /domain:free, /domain:lookup
moshcode plugin install ai@cli-tools        # /ai:ask, /ai:tts
moshcode plugin install bo@cli-tools        # /bo:capture, :search, :read, :ask
moshcode plugin install myna@cli-tools      # /myna:post, :schedule, :queue, :feed
moshcode plugin install mail@cli-tools      # /mail:inbox, /mail:send, /mail:clean
moshcode plugin install jobs@cli-tools      # /jobs:discover, :apply, :run, :status, :history, :profile, :config
```

See [plugins/tools](plugins/tools/README.md), [plugins/blog](plugins/blog/README.md),
[plugins/domain](plugins/domain/README.md), [plugins/ai](plugins/ai/README.md),
[plugins/bo](plugins/bo/README.md), [plugins/myna](plugins/myna/README.md),
[plugins/mail](plugins/mail/README.md) and [plugins/jobs](plugins/jobs/README.md).

Two of them front a command this repo does not implement, for opposite reasons.
`myna` fronts one it *installs* — the companion above — so the plugin is purely
judgement: what to check before a post goes out, why `login` is not an agent's
to run, and which reads are free. `bo` fronts one this repo does **not** install
at all.
[BufferOverride](https://bufferoverride.com/docs/cli) ships its own npm package
(`npm i -g @profullstack/bufferoverride`, or `moshcode install bo`) and updates
on its own release cycle, so shipping a second executable of that name from here
would put two implementations on `PATH` and let them drift — the failure `cli-tools
list` marks with `!`. The plugin adds the part an agent needs instead: when to
reach for it, which flag keeps a capture off the internet, and how to read an
answer's version range before repeating it to somebody.

`cli-tools` is also a moshcode workflow tool, so the whole set installs and
updates through moshcode itself:

```sh
moshcode install cli-tools     # then /cli-tools list, /cli-tools update
```

## Aliases

Pit aliases live in `~/.moshcode/aliases.json`. `cli-tools aliases --install`
writes a thin default set, merging rather than replacing — an alias you bound
yourself is kept and the collision is reported. `cli-tools aliases` prints them
without writing anything.

| Alias | Expands to |
| --- | --- |
| `/aff` | `affiliate` |
| `/blog` | `blog-post` |
| `/free` | `domainfree` |
| `/merge` | `gh-prs-merge --apply` |
| `/names` | `free-names` |
| `/prs` | `gh-prs` |
| `/speak` | `tts` |
| `/search` | `websearch` |
| `/update` | `sysupdate` |
| `/web` | `ask-web` |
| `/whois` | `domainjson` |

Three of those are named around a collision rather than for elegance. `/ask` and
`/say` are the words you would reach for, and both already resolve to something
else on a normal box; because a pit alias beats `PATH`, binding them would
shadow those programs *from inside the pit only*, which is about the most
confusing failure available. `/tts` would be worse — it would shadow our own
command. Hence `/web`, `/speak` and `/aff`.

`/names` is the one alias that exists because a pipe cannot be aliased at all.
An alias appends what you typed to the end of its expansion, so binding it to
`generate-names -n 100 | domainfree` would put your description after
`domainfree`. That is what [`free-names`](#free-names) is for: the composition
became a command, so the alias could stay thin. It is `/names` and not
`/free-names` because no alias may share a name with a command — a shell
function beats `PATH`, and the two would drift apart.

To manage them by hand:

```
/alias set prs        "gh-prs --orgs profullstack"
/alias set merge      "gh-prs-merge --orgs profullstack --apply --fix"
/alias set merge-dry  "gh-prs-merge --orgs profullstack"
/alias set fixprs     "gh-prs-fix-all"
/alias set feed       "tcfeed"
/alias set whoisj     "domainjson"
/alias set blog       "blog-post"

/alias                # list
/alias get merge      # show one
/alias rm merge       # forget one
```

Arguments append rather than substitute, so `/merge --limit 5` works.

### Why these are files on `PATH`

The older tools carry a comment saying it is because the moshcode pit runs
aliases with `zsh -c`, a non-interactive shell that reads neither `~/.zshrc` nor
`~/.zsh_aliases`. **That is no longer true** — current moshcode runs
`$SHELL -ic`, which is interactive and does source them:

```console
$ zsh -ic 'gh-prs-all --help'   # works — the pit's actual path
$ zsh -c  'gh-prs-all --help'   # zsh:1: command not found
```

The reason to stay on `PATH` is the weaker but sufficient one: a file works from
every caller — an interactive shell, `zsh -c`, a systemd unit, a CI step —
without anything having been sourced first.

Nothing should alias *to* these either. A function beats `PATH`, so a wrapper of
the same name silently shadows the file and the two drift apart.

## Development

```sh
pnpm test        # vitest
pnpm typecheck   # tsc --noEmit
```

Tests stub the subprocess layer rather than the network, so `gh` is never
invoked. The suite runs in well under a second; if it starts taking longer,
something is reaching the network that should not be.

**Nothing under `bin/` does work at import time.** Every entry point guards its
side effects with `isMain(import.meta.url)`, and anything worth testing lives in
`src/`. That is not decorative: a test that imported `bin/gh-prs-fix-all.ts` to
reach one pure function *ran the tool*, taking the suite from 60ms to 93 seconds
and sweeping live pull requests with `--fix` implied.

`isMain` resolves the realpath first, because these install as symlinks —
`process.argv[1]` is the link while `import.meta.url` is its target, and
comparing them raw reports "imported" for every installed command at once.

## Why TypeScript

Ported from the bash and JavaScript originals in
[`profullstack/scripts`](https://github.com/profullstack/scripts). The point was
not the language. It was the two things bash was making expensive:

- **Typed, validated responses.** Every `gh` call went through `jq -r` into a
  string compare. `jq -r '.mergeable'` on a response that never had the field
  prints the four characters `null`, which is not `MERGEABLE` — so a perfectly
  mergeable PR read as ineligible *for a reason nobody wrote*, indistinguishable
  from a real verdict. An unrecognised field is now named in an error.
- **Tests.** The originals had none, so verifying a change meant running it
  against live pull requests.

## Differences from the originals

- `gh-prs` prints `No open PRs found.` instead of a bare header row.
- `gh-prs-merge` adds `fixed=` to its summary line.
- `domainjson` is unchanged in structure. DNS answers arrive round-robin, so
  array ordering varies between runs of either version.
