#!/usr/bin/env node
/**
 * scorecard — one weekly number for the whole fleet.
 *
 *   scorecard                    the report, to stdout
 *   scorecard --send             the same, emailed, and the snapshot kept
 *   scorecard --range 30         a month instead of a week
 *   scorecard --json             the snapshot as JSON
 *   scorecard --no-save          do not write this run into the ledger
 *
 * It shells out to `crawlproof dashboard --json` and `myna dashboard --json`,
 * which already know the traffic, the ads and what went out. Nothing is
 * recomputed here that one of them can answer.
 *
 * Week over week needs a previous week, so the first run says so rather than
 * printing changes against zero. Snapshots live in ~/.local/share/scorecard.
 *
 * Mail goes through Resend, like gh-pulse: RESEND_API_KEY from the
 * environment, else from ~/.config/logicsrc/shell.env, which is the cron case.
 */
import { UsageError, parseArgs } from '../src/args.ts';
import { isMain } from '../src/is-main.ts';
import { run } from '../src/exec.ts';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadShellEnv, sendResend } from '../src/gh-pulse.ts';
import {
  dataDir,
  formatHtml,
  formatReport,
  previousSnapshot,
  realTraffic,
  salesFrom,
  saveSnapshot,
  type Payment,
  type RealTraffic,
  type Sales,
  type SiteVisitors,
  snapshotFrom,
  type Snapshot,
} from '../src/scorecard.ts';

const DEFAULT_FROM = 'Fleet Scorecard <scorecard@profullstack.com>';

const USAGE = `scorecard — one weekly number for the whole fleet

USAGE
  scorecard [--range 7] [--send] [--json] [--no-save]

OPTIONS
  --range N     days to report on (default 7)
  --send        email the report through Resend
  --to a@b.c    recipient (default SCORECARD_TO, then anthony@profullstack.com)
  --from "N <a@b>"  sender on a verified Resend domain
  --json        print the snapshot instead of the report
  --no-save     do not write this run into the ledger
`;

/**
 * Run a command that prints JSON.
 *
 * A tool that fails returns null rather than throwing: half a report is worth
 * having, and which half is missing is said out loud in the report's notes.
 */
export async function readJson<T>(command: string, args: string[], timeoutMs = 240_000): Promise<T | null> {
  const result = await run(command, args, { timeoutMs });
  if (result.code !== 0) return null;
  try {
    return JSON.parse(result.stdout) as T;
  } catch {
    return null;
  }
}

/** crawlproof's range vocabulary, from a number of days. */
export function rangeFor(days: number): string {
  if (days >= 28) return '1m';
  if (days >= 7) return '1w';
  return '1d';
}

/** YYYY-MM-DD, `days` before today (UTC). */
function dayBefore(days: number, now = new Date()): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** A secret from the environment, else the team vault fleet-nightly--prod (logicsrc). */
async function fleetSecret(name: string): Promise<string | undefined> {
  if (process.env[name]) return process.env[name];
  const dir = mkdtempSync(join(tmpdir(), 'scorecard-'));
  try {
    const file = join(dir, 'env');
    const result = await run('logicsrc', ['teams', 'pull', 'profullstack', 'fleet-nightly', 'prod', '--env', file], { timeoutMs: 60_000 });
    if (result.code !== 0 || !existsSync(file)) return undefined;
    const line = readFileSync(file, 'utf8').split('\n').find((l) => l.replace(/^export\s+/, '').startsWith(`${name}=`));
    return line?.replace(/^export\s+/, '').slice(name.length + 1).trim().replace(/^["']|["']$/g, '') || undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Our tracker projects: host -> project id, from the tracker API (owner-scoped). */
async function trackerSites(): Promise<Map<string, string>> {
  let token = process.env['CRAWLPROOF_TOKEN'];
  const file = join(homedir(), '.crawlproof.json');
  if (!token && existsSync(file)) token = (JSON.parse(readFileSync(file, 'utf8')) as { token?: string }).token;
  if (!token) token = await fleetSecret('CRAWLPROOF_TOKEN');
  if (!token) throw new Error('no CRAWLPROOF_TOKEN');
  const response = await fetch('https://crawlproof.com/api/tracker/v1/sites', { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`crawlproof sites: HTTP ${response.status}`);
  const out = new Map<string, string>();
  for (const site of ((await response.json()) as { sites?: Array<{ id: string; url?: string; name?: string }> }).sites ?? []) {
    let host = '';
    try {
      host = new URL(site.url ?? '').hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      host = String(site.name ?? '').toLowerCase();
    }
    if (host.includes('.') && !out.has(host)) out.set(host, site.id);
  }
  return out;
}

const BUN_QUERY = `
const db = new Bun.SQL(process.env.DBURL, { max: 1, connectionTimeout: 20 });
await db.unsafe('set session characteristics as transaction read only');
process.stdout.write(JSON.stringify([...(await db.unsafe(process.env.QUERY))]));
await db.close();`;

/** Real visitors per site from the tracker rollup, for the UTC days from..to. */
async function readReal(sites: Map<string, string>, from: string, to: string): Promise<RealTraffic | null> {
  const url = await fleetSecret('CRAWLPROOF_DB_URL');
  if (!url || !sites.size) return null;
  const ids = [...sites.values()].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  const query = `select project_id::text id,
      count(distinct visitor_id) filter (where coalesce(kind, 'human') = 'human')::int human,
      count(distinct visitor_id) filter (where engaged)::int engaged,
      count(distinct visitor_id) filter (where engaged and pageviews >= 2)::int engaged_multi
    from tracker_visitor_daily_stats
    where project_id in (${ids.map((id) => `'${id}'`).join(',')}) and day between '${from}' and '${to}'
    group by 1`;
  const result = await run('bun', ['-e', BUN_QUERY], { timeoutMs: 240_000, env: { ...process.env, DBURL: url, QUERY: query } });
  if (result.code !== 0) return null;
  const byId = new Map([...sites].map(([host, id]) => [id, host]));
  const rows = JSON.parse(result.stdout) as Array<{ id: string; human: number; engaged: number; engaged_multi: number }>;
  const visitors: SiteVisitors[] = rows
    .filter((row) => byId.has(row.id))
    .map((row) => ({ site: byId.get(row.id)!, human: row.human, engaged: row.engaged, engagedMulti: row.engaged_multi }));
  return realTraffic(visitors);
}

const COINPAY_CONTAINER = process.env['CP_DB_CONTAINER'] ?? 'coinpayportal-com-supabase-db';

/** Every settled payment on every CoinPay rail since `from` (CoinPay's Postgres on dev2). */
async function readPayments(from: string): Promise<Payment[] | null> {
  const sql = `begin transaction read only; set local time zone 'UTC';
select coalesce(json_agg(z), '[]') from (
  select 'crypto' rail, p.confirmed_at::date::text d, p.amount::float amt, lower(b.name) biz, lower(coalesce(p.metadata->>'property','')) prop,
         lower(coalesce(p.metadata->>'email', p.metadata->>'customer_email', '')) payer, lower(m.email) merchant
  from payments p join businesses b on b.id = p.business_id join merchants m on m.id = b.merchant_id
  where p.status in ('confirmed','forwarding','forwarded','forwarding_failed','completed') and p.currency = 'USD' and p.confirmed_at >= '${from}'
  union all
  select 'paypal', coalesce(t.captured_at, t.created_at)::date::text, (t.amount - coalesce(t.refunded_amount, 0))::float, lower(coalesce(t.description,'')), '', lower(coalesce(t.payer_email,'')), lower(coalesce(m.email,''))
  from paypal_transactions t left join merchants m on m.id = t.merchant_id
  where t.status = 'completed' and t.currency = 'USD' and coalesce(t.captured_at, t.created_at) >= '${from}'
  union all
  select 'card', s.created_at::date::text, s.amount / 100.0, '', '', '', lower(coalesce(m.email,''))
  from stripe_transactions s left join merchants m on m.id = s.merchant_id
  where s.status = 'completed' and s.currency ilike 'usd' and s.created_at >= '${from}'
) z; commit;`;
  const result = await run('docker', ['exec', COINPAY_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-q', '-c', sql], { timeoutMs: 120_000 });
  const at = result.stdout.search(/^[[{]/m);
  if (result.code !== 0 || at < 0) return null;
  return JSON.parse(result.stdout.slice(at).trim()) as Payment[];
}

async function collect(rangeDays: number): Promise<Snapshot> {
  const from = dayBefore(rangeDays);
  const to = dayBefore(1);
  const [crawlproof, myna, sites] = await Promise.all([
    readJson<Parameters<typeof snapshotFrom>[0]>('crawlproof', [
      'dashboard',
      `--range=${rangeFor(rangeDays)}`,
      '--json',
      '--no-coinpay',
    ]),
    readJson<Parameters<typeof snapshotFrom>[1]>('myna', ['dashboard', '--json'], 90_000),
    trackerSites().catch(() => new Map<string, string>()),
  ]);
  const [real, payments] = await Promise.all([
    readReal(sites, from, to).catch(() => null),
    readPayments(from).catch(() => null),
  ]);
  const sales: Sales | null = payments ? salesFrom(payments, [...sites.keys()], from, to) : null;
  return snapshotFrom(crawlproof, myna, { rangeDays, real, sales, window: { from, to } });
}

async function main(argv: readonly string[]): Promise<number> {
  const { flags, values } = parseArgs(argv, {
    boolean: ['-h', '--help', '--send', '--json', '--no-save'],
    string: ['--range', '--to', '--from'],
  });

  if (flags.has('-h') || flags.has('--help')) {
    process.stdout.write(USAGE);
    return 0;
  }

  const rangeDays = Number(values.get('--range') ?? 7);
  if (!Number.isFinite(rangeDays) || rangeDays < 1) {
    throw new UsageError('--range wants a number of days, like 7 or 30.');
  }

  const snapshot = await collect(rangeDays);
  const previous = previousSnapshot(snapshot.at);

  if (flags.has('--json')) {
    process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
  } else {
    process.stdout.write(formatReport(snapshot, previous));
  }

  // Saved after the report is rendered, so this run never reads itself as the
  // previous week, and a crash while rendering leaves the ledger untouched.
  if (!flags.has('--no-save')) {
    const file = saveSnapshot(snapshot, dataDir());
    if (!flags.has('--json')) process.stdout.write(`\n  kept ${file}\n`);
  }

  if (flags.has('--send')) {
    loadShellEnv();
    const key = process.env['RESEND_API_KEY'];
    if (!key) throw new Error('RESEND_API_KEY is not set (and not in ~/.config/logicsrc/shell.env)');
    const to = values.get('--to') ?? process.env['SCORECARD_TO'] ?? 'anthony@profullstack.com';
    const id = await sendResend(
      {
        to,
        from: values.get('--from') ?? DEFAULT_FROM,
        subject: `Fleet scorecard, ${rangeDays} days to ${snapshot.at.slice(0, 10)}`,
        html: formatHtml(snapshot, previous),
        text: formatReport(snapshot, previous),
        images: [],
      },
      key,
      fetch,
    );
    process.stdout.write(`  mailed ${to} (${id})\n`);
  }

  return 0;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2))
    // A pipe holds 64 KB at most: leaving before it is drained cuts long output short.
    .then((code) => process.stdout.write('', () => process.exit(code)))
    .catch((error: Error) => {
      console.error(error instanceof UsageError ? error.message : `scorecard: ${error.message}`);
      process.exit(1);
    });
}
