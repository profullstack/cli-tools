import { accessSync, constants, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * What this repository installs, and how the pit gets at it.
 *
 * The commands are real executables on PATH rather than shell functions,
 * because a file works from every caller — an interactive shell, `zsh -c`, a
 * systemd unit, a CI step — without anything having been sourced first. (The
 * older comment in scripts/install-links.mjs gives a stronger reason that has
 * since stopped being true: current moshcode runs `$SHELL -ic`, which is
 * interactive and does read ~/.zshrc.)
 *
 * The pit aliases below are therefore a convenience on top of PATH — a short
 * word for a longer invocation — never the mechanism that makes a command
 * reachable. None of them may share a name with a command: a shell function
 * beats PATH, so an alias of the same name silently shadows the file and the
 * two drift apart.
 */

export interface Command {
  name: string;
  summary: string;
}

/** One-line summaries, so `cli-tools list` says what each command is for. */
const SUMMARIES: Record<string, string> = {
  affiliate: 'Work through a list of programs you mean to sign up for',
  agenticjobs: 'Search, apply, post and hire on an agent-friendly job board',
  'agent-mail-poll': 'Poll one agent mailbox and route new messages to its trusted task runner',
  alchemy: 'Alchemy onchain data from the terminal: balances, gas, transactions, apps, wallets, x402',
  argontv: 'The shared IPTV line: is it healthy, and is there room to sell another pass',
  'ask-web': 'Answer a question from the live web, with its sources',
  'blog-post': 'Publish to a plain-HTML blog without breaking the feed',
  cal: 'The calendar from the terminal, over CalDAV: agenda, one event, add, remove',
  'cli-tools': 'This dispatcher: list, update and wire up the others',
  codeburn: 'See where your AI spend goes, by task, tool, model and project',
  cronjob: 'Install, list and remove cron jobs without ever installing one twice',
  bookdl: 'Download DRM-free ebooks (Gutenberg, Standard Ebooks, archive.org, Humble, direct links)',
  dl: 'Download a video, or just its audio, through yt-dlp',
  domainfree: 'Which of these domains can you actually register',
  domainjson: 'whois-style, JSON-first name lookup',
  entity: 'Keep a company in good standing: registered agent, renewals, state filing window, federal checklist',
  favicon: 'Every icon a site links, rendered from one SVG',
  icon: 'UI icons as SVG, PNG and terminal glyphs (Nerd Font, Unicode, ASCII): the OpenIcon set',
  'email-cleaner': 'Clean a mailing list: drop bad, role, disposable, duplicate and unlikely addresses',
  emoji: 'Every standard emoji, drawn by an image model as one set: PNG, SVG, fonts, OpenEmoji manifest',
  crawlproof: 'What the fleet costs and what it returns: traffic, ads and the bank behind them',
  terms: 'An AI lawyer for a site\'s terms and privacy policy: what you agree to, red flags, what to push back on',
  submitfleet: 'Launch products on 339 launch sites and directories, tracked until live (submitfleet.com)',
  'free-names': 'Name ideas nobody has registered yet, in one command',
  'generate-names': 'Turn a sentence about a product into a thousand candidate names',
  genrewatch: 'What is coming out, and whether it exists at all',
  img: 'Resize, convert and inspect images, with sharp or ImageMagick',
  keywords: 'The keywords and phrases a page repeats, ranked by count, from headless Chrome',
  ftb: 'Create and activate MyFTB accounts, business and personal, from the CA returns on disk',
  statements: 'Download the PDF statements behind every SimpleFIN account, from each bank, into one folder',
  jobhunt: 'Find remote roles worth applying to, and apply through a browser, never twice',
  ngc: "NVIDIA's NGC CLI: the model and container catalog, installed and verified on first use",
  nim: "NVIDIA's hosted NIM API: list models, chat, and check whether a key can call it",
  mail: 'The inbox from the terminal: read, search, reply, send, file, delete',
  openinstall: 'Give a repo an idempotent bin/install.sh: systemd, nginx + TLS, postgres, redis',
  openmcp: 'The OpenMCP catalog of MCP relays: list, find a tool, call it, register your own',
  'gh-prs': 'Every open PR across the owners you name',
  'gh-prs-fix-all': 'Repair the open scan PRs that are broken because of us',
  'gh-prs-merge': 'Squash-merge the PRs that are genuinely ready',
  'gh-local-gate': "Run a repo's checks here and post the result on the commit",
  'gh-pulse': 'What moved on GitHub, last hour to all time, ranked, with traffic: by email, TUI or JSON',
  hqtui: 'Every vital of this box, in the terminal: sockets, HTTP, sessions, services',
  porkbun: 'Read and change DNS at Porkbun, and un-park a domain',
  rea: 'Reverse engineer anything with agents (REA): apps, web bundles, APKs, native binaries; CLI + MCP',
  explee: 'Add more of your own leads to an Explee project: a CSV becomes a campaign with the same brief',
  fe: 'Forward Email aliases without the dashboard: list, ensure (idempotent), remove',
  dealsubs: 'Subscribe an inbox to coupon and deal newsletters, throttled, through TronBrowser',
  proxy: 'Fetch through our paid proxies (Proxiware, Webshare, HProxy); serve, MCP and TUI too',
  scorecard: 'One weekly number for the whole fleet: traffic, channels, posts and ads, week over week',
  shorten: 'Mint a short link on the pit, and follow it from /f/<code>',
  sysupdate: 'Update this box: apt lists, apt packages, snaps',
  'usage-guard': 'Guard Claude Code and Codex against usage limits: loop-breaker hook, quota status line, burn report, resume',
  'user-export': 'Every user across many databases, as one CSV',
  tcfeed: 'Find repositories worth scanning, scan them, print a shortlist',
  torrent: 'Make a torrent out of a directory, and get it seeded',
  tts: 'Read text aloud and keep the audio',
  'users-dump': 'Every user account across the fleet, as one CSV: name, email, site, last login',
  vid: 'Inspect, thumbnail, clip and shrink video, through ffmpeg',
  wcag: 'Audit a site against WCAG with axe in headless Chrome, for the W3C report tool',
  websearch: 'One query across Ceramic, Exa and Linkup via Cloudflare, ranked by our own fusion',
};

/** The repository root, found from this file rather than from the cwd. */
export function repoRoot(moduleUrl: string = import.meta.url): string {
  return resolve(dirname(fileURLToPath(moduleUrl)), '..');
}

/**
 * Every command this repository installs, read from bin/ rather than listed.
 *
 * A hardcoded list is a list that goes stale the moment somebody adds a tool —
 * which is the whole convention here: a new command is a new `bin/*.ts`, and
 * nothing else has to be edited for it to be installed.
 */
export function commands(root: string = repoRoot()): Command[] {
  return readdirSync(join(root, 'bin'))
    .filter((entry) => entry.endsWith('.ts'))
    .map((entry) => entry.replace(/\.ts$/, ''))
    .sort()
    .map((name) => ({ name, summary: SUMMARIES[name] ?? '' }));
}

/** Is this name resolvable on PATH? Says nothing about *which* implementation. */
export function onPath(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return firstOnPath(name, env) !== null;
}

/**
 * Where this name resolves on PATH, or null.
 *
 * The same lookup as `onPath`, returning the path instead of a boolean, because
 * a companion that is installed somewhere unexpected is worth naming — "npm
 * says it installed it and it is not on your PATH" is a different problem from
 * "it is not installed".
 */
export function whichOnPath(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  return firstOnPath(name, env);
}

/** The first executable of this name on PATH, or null. */
export function firstOnPath(name: string, env: NodeJS.ProcessEnv): string | null {
  for (const dir of (env.PATH ?? '').split(':').filter(Boolean)) {
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here, or not executable; keep looking.
    }
  }
  return null;
}

export type CommandStatus = 'ours' | 'other' | 'missing';

export interface Resolution {
  status: CommandStatus;
  /** What the name on PATH resolves to, once symlinks are followed. */
  target: string | null;
}

/**
 * Which implementation of a command is actually on PATH.
 *
 * "Is a file of this name on PATH" is the question that produces a misleading
 * answer, and it produced one here: several of these names (gh-prs,
 * gh-prs-merge, tcfeed, domainjson) also exist as the older hand-written
 * scripts they were ported from, so a bare presence check reported every one of
 * them installed while five were a different implementation with different
 * flags. `gh-prs-merge` is the one that matters — the older one repairs by
 * default under --apply and this one does not — so "installed" has to mean
 * "this checkout's copy", not "something answers to that name".
 *
 * The comparison follows symlinks on both sides, because the install *is* a
 * symlink and a repository path may itself sit behind one.
 */
export function resolveCommand(
  name: string,
  binDir: string = join(repoRoot(), 'bin'),
  env: NodeJS.ProcessEnv = process.env,
): Resolution {
  const found = firstOnPath(name, env);
  if (!found) return { status: 'missing', target: null };

  // A broken symlink still tells you where it meant to point, which is the
  // useful thing to print; realpath on it would throw and lose that.
  let target = found;
  try {
    target = realpathSync(found);
  } catch {
    // Leave it as the link path.
  }

  let ours = binDir;
  try {
    ours = realpathSync(binDir);
  } catch {
    // A checkout that has moved; the raw comparison below still works.
  }

  // The separator matters: without it a sibling directory whose name merely
  // starts the same way would read as ours.
  return { status: target.startsWith(ours + sep) ? 'ours' : 'other', target };
}

/**
 * The pit aliases this repository suggests.
 *
 * Deliberately thin, and deliberately not one per command: a command already on
 * PATH needs no alias to be typed in the pit. These are the abbreviations worth
 * having, and `merge` is the one with a flag baked in because the long form is
 * what everybody types anyway.
 *
 * Three of these are named around a collision rather than for elegance. `/ask`
 * and `/say` are the words you would reach for, and both already resolve to
 * something else on a normal box — and because a pit alias beats PATH, binding
 * them would shadow those programs from inside the pit only, which is about the
 * most confusing failure available. `/tts` is worse still: it would shadow our
 * own command. Hence `/web`, `/speak` and `/aff`.
 *
 * Keep them thin for a reason — `gh-prs-merge` repairs by default under
 * `--apply`, so baking `--fix` in as well is what once made `/merge --fix`
 * expand to `--apply --fix --fix`.
 */
export const PIT_ALIASES: Record<string, string> = {
  aff: 'affiliate',
  blog: 'blog-post',
  free: 'domainfree',
  merge: 'gh-prs-merge --apply',
  // `names` rather than `free-names`, because an alias may not share a name
  // with a command — and this is the one alias that exists because a pipe
  // cannot be aliased at all: `/names "..."` would append the description
  // after `| domainfree`, so `free-names` had to become a command first.
  names: 'free-names',
  prs: 'gh-prs',
  // `pulse` opens the terminal view of the last report; the scan itself is
  // cron's job and stays the long spelling.
  pulse: 'gh-pulse show',
  // `/search` rather than a `search` command: no alias may share a name with
  // a command, and the short word belongs to the pit.
  search: 'websearch',
  speak: 'tts',
  // The short word for `sysupdate`, and the reason that command is not itself
  // called `update`: `cli-tools update` already means "move this checkout",
  // and the same word cannot also mean "upgrade the operating system". Safe as
  // an alias because nothing on PATH answers to `update`.
  update: 'sysupdate',
  web: 'ask-web',
  whois: 'domainjson',
};

/** Where the moshcode pit keeps its aliases. */
export function aliasesPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.MOSHCODE_HOME ?? join(homedir(), '.moshcode'), 'aliases.json');
}

/**
 * Merge our aliases into whatever the pit already has.
 *
 * An existing name always wins. The file is the operator's, not ours: silently
 * repointing a word they bound themselves would be the kind of change nothing
 * surfaces until the wrong command runs.
 */
export function mergeAliases(
  existing: Record<string, string>,
  proposed: Record<string, string> = PIT_ALIASES,
): { merged: Record<string, string>; added: string[]; kept: string[] } {
  const merged = { ...existing };
  const added: string[] = [];
  const kept: string[] = [];

  for (const [name, value] of Object.entries(proposed)) {
    if (Object.hasOwn(existing, name)) {
      if (existing[name] !== value) kept.push(name);
      continue;
    }
    merged[name] = value;
    added.push(name);
  }

  return { merged, added: added.sort(), kept: kept.sort() };
}
