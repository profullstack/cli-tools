#!/usr/bin/env node
/**
 * usage-guard: guard Claude Code and Codex sessions against usage limits.
 *
 *   usage-guard hook          PreToolUse/PostToolUse hook for both harnesses (stdin JSON)
 *   usage-guard statusline    Claude Code statusLine: model, context, 5h/7d quota
 *   usage-guard report        burn report over local transcripts
 *        [--since today|24h|7d|YYYY-MM-DD] [--top N] [--claude|--codex] [--json]
 *   usage-guard resume [dir]  continue from HANDOFF.md on another model
 *        [--blocked claude|codex] [--plan-only] [--no-plan] [--max-turns N] [--dry-run]
 *
 * USAGE_GUARD=off turns the hook into a no-op. USAGE_GUARD_LOOP=off and
 * USAGE_GUARD_CHECKPOINT=off turn off one half. USAGE_GUARD_CHECKPOINT_PCT
 * (default 85) sets when the checkpoint nudge fires. src/usage-guard.ts says why.
 */

import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isMain } from '../src/is-main.ts';
import { burnReport, formatReport } from '../src/usage-burn.ts';
import { claudeQuotaFile, runHook, statusLine } from '../src/usage-guard.ts';
import { resume, type Agent } from '../src/usage-resume.ts';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** Never throws, never blocks on its own failure: silence is the safe answer. */
async function hook(): Promise<number> {
  try {
    if (process.env.USAGE_GUARD === 'off') return 0;
    const { output } = runHook(JSON.parse(await readStdin()));
    if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch (err) {
    if (process.env.USAGE_GUARD_DEBUG) process.stderr.write(`usage-guard: ${String(err)}\n`);
  }
  return 0;
}

async function statusline(): Promise<number> {
  try {
    const input = JSON.parse(await readStdin());
    if (input?.rate_limits) {
      const file = claudeQuotaFile();
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ at: Date.now(), rate_limits: input.rate_limits }), { mode: 0o600 });
      renameSync(tmp, file);
    }
    process.stdout.write(`${statusLine(input)}\n`);
  } catch {
    process.stdout.write('\n');
  }
  return 0;
}

export function parseSince(v: string, now = new Date()): number {
  if (v === 'today') return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const rel = v.match(/^(\d+)([hd])$/);
  if (rel) return now.getTime() - Number(rel[1]) * (rel[2] === 'h' ? 3600_000 : 86_400_000);
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new Error(`--since: expected today, 24h, 7d or a date, got ${v}`);
  return t;
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function report(args: string[]): Promise<number> {
  const since = parseSince(flag(args, '--since') ?? 'today');
  const top = Number(flag(args, '--top') ?? 15);
  const engines: Agent[] = args.includes('--claude') ? ['claude'] : args.includes('--codex') ? ['codex'] : ['claude', 'codex'];
  const rows = await burnReport({ since, engines, env: process.env });
  process.stdout.write(args.includes('--json') ? `${JSON.stringify(rows, null, 2)}\n` : `${formatReport(rows, top)}\n`);
  return 0;
}

async function resumeCmd(args: string[]): Promise<number> {
  const blocked = flag(args, '--blocked');
  if (blocked && blocked !== 'claude' && blocked !== 'codex') throw new Error('--blocked: claude or codex');
  const valueFlags = new Set(['--blocked', '--max-turns']);
  const dir = args.find((a, i) => !a.startsWith('--') && !valueFlags.has(args[i - 1] ?? '')) ?? process.cwd();
  return resume({
    dir,
    blocked: blocked as Agent | undefined,
    planOnly: args.includes('--plan-only'),
    noPlan: args.includes('--no-plan'),
    dryRun: args.includes('--dry-run'),
    maxTurns: Number(flag(args, '--max-turns') ?? 200),
    log: (l) => process.stderr.write(`${l}\n`),
  });
}

const USAGE = `usage: usage-guard hook | statusline | report [--since today|24h|7d|DATE] [--top N] [--claude|--codex] [--json]
       usage-guard resume [dir] [--blocked claude|codex] [--plan-only] [--no-plan] [--max-turns N] [--dry-run]`;

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'hook': return hook();
    case 'statusline': return statusline();
    case 'report': return report(rest);
    case 'resume': return resumeCmd(rest);
    case undefined: case '-h': case '--help':
      process.stdout.write(`${USAGE}\n`);
      return 0;
    default:
      process.stderr.write(`${USAGE}\n`);
      return 2;
  }
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`usage-guard: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(process.argv[2] === 'hook' ? 0 : 1);
    },
  );
}
