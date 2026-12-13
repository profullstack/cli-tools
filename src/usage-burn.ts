/**
 * The burn report: per-session tokens by type, tool-call count and the longest
 * run of identical tool calls (a loop signature), read from the transcripts the
 * harnesses already keep on disk. Nothing is sent anywhere.
 *
 * Claude Code: ~/.claude/projects/<project>/<session>.jsonl, plus subagents in
 *   <session>/subagents/agent-*.jsonl (folded into their parent session).
 *   One API message can span several lines that repeat the same usage, so usage
 *   is counted once per message.id.
 * Codex: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl. token_count events carry
 *   cumulative totals, so the last one wins.
 */

import { createReadStream, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { isExempt, signature } from './usage-guard.ts';

export interface SessionBurn {
  engine: 'claude' | 'codex';
  session: string;
  project: string;
  model: string;
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  reasoning: number;
  tools: number;
  subagents: number;
  /** Longest run of identical consecutive non-polling tool calls. */
  streak: number;
  streakTool: string;
  lastAt: number;
}

export const total = (s: SessionBurn): number => s.input + s.output + s.cacheWrite + s.cacheRead;

/** Every *.jsonl under dir modified at or after `since` (ms). */
export function findTranscripts(dir: string, since: number): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.jsonl')) {
        try {
          if (statSync(p).mtimeMs >= since) out.push(p);
        } catch { /* vanished mid-walk */ }
      }
    }
  };
  walk(dir);
  return out;
}

/** Tracks the longest identical streak across a stream of calls. */
export class Streak {
  best = 0;
  bestTool = '';
  private last = '';
  private run = 0;
  push(tool: string, input: unknown): void {
    if (isExempt(tool, input)) {
      this.last = '';
      this.run = 0;
      return;
    }
    const sig = signature(tool, input);
    this.run = sig === this.last ? this.run + 1 : 1;
    this.last = sig;
    if (this.run > this.best) {
      this.best = this.run;
      this.bestTool = tool;
    }
  }
}

async function eachLine(file: string, fn: (row: any) => void): Promise<void> {
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    try {
      fn(JSON.parse(line));
    } catch { /* a torn last line of a live session */ }
  }
}

function blank(engine: SessionBurn['engine'], session: string): SessionBurn {
  return { engine, session, project: '', model: '', input: 0, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0, tools: 0, subagents: 0, streak: 0, streakTool: '', lastAt: 0 };
}

export async function readClaude(file: string): Promise<SessionBurn> {
  const sub = basename(dirname(file)) === 'subagents';
  const session = sub ? basename(dirname(dirname(file))) : basename(file, '.jsonl');
  const s = blank('claude', session);
  const usageById = new Map<string, any>();
  const seenTools = new Set<string>();
  const streak = new Streak();
  await eachLine(file, (row) => {
    if (row.cwd && !s.project) s.project = row.cwd;
    const ts = Date.parse(row.timestamp ?? '');
    if (ts > s.lastAt) s.lastAt = ts;
    if (row.type !== 'assistant' || !row.message) return;
    const m = row.message;
    if (m.model && m.model !== '<synthetic>') s.model = m.model;
    if (m.usage) usageById.set(m.id ?? `${usageById.size}`, m.usage);
    for (const c of Array.isArray(m.content) ? m.content : []) {
      if (c?.type !== 'tool_use' || seenTools.has(c.id)) continue;
      seenTools.add(c.id);
      s.tools++;
      streak.push(c.name, c.input);
    }
  });
  for (const u of usageById.values()) {
    s.input += u.input_tokens ?? 0;
    s.output += u.output_tokens ?? 0;
    s.cacheWrite += u.cache_creation_input_tokens ?? 0;
    s.cacheRead += u.cache_read_input_tokens ?? 0;
    s.reasoning += u.output_tokens_details?.thinking_tokens ?? 0;
  }
  s.streak = streak.best;
  s.streakTool = streak.bestTool;
  if (sub) s.subagents = 1;
  return s;
}

export async function readCodex(file: string): Promise<SessionBurn> {
  const id = basename(file, '.jsonl').match(/([0-9a-f]{8}-[0-9a-f-]{27})$/)?.[1] ?? basename(file, '.jsonl');
  const s = blank('codex', id);
  const streak = new Streak();
  let totals: any = null;
  await eachLine(file, (row) => {
    const ts = Date.parse(row.timestamp ?? '');
    if (ts > s.lastAt) s.lastAt = ts;
    const p = row.payload;
    if (!p) return;
    if (row.type === 'session_meta' && p.cwd) s.project = p.cwd;
    if (row.type === 'turn_context') {
      if (p.cwd && !s.project) s.project = p.cwd;
      if (p.model) s.model = p.model;
    }
    if (p.type === 'token_count' && p.info?.total_token_usage) totals = p.info.total_token_usage;
    if (row.type === 'response_item' && /^(function_call|custom_tool_call|local_shell_call)$/.test(p.type)) {
      s.tools++;
      let input = p.arguments ?? p.input ?? p.action;
      if (typeof input === 'string') {
        try { input = JSON.parse(input); } catch { /* free-form tool input */ }
      }
      streak.push(p.name ?? p.type, input);
    }
  });
  if (totals) {
    // Codex counts cached input inside input_tokens; split it out like Claude does.
    const cached = totals.cached_input_tokens ?? 0;
    s.input = (totals.input_tokens ?? 0) - cached;
    s.cacheRead = cached;
    s.cacheWrite = totals.cache_write_input_tokens ?? 0;
    s.output = totals.output_tokens ?? 0;
    s.reasoning = totals.reasoning_output_tokens ?? 0;
  }
  s.streak = streak.best;
  s.streakTool = streak.bestTool;
  return s;
}

/** Fold subagent rows into their parent session. */
export function merge(rows: SessionBurn[]): SessionBurn[] {
  const by = new Map<string, SessionBurn>();
  for (const r of rows) {
    const key = `${r.engine}:${r.session}`;
    const a = by.get(key);
    if (!a) {
      by.set(key, { ...r });
      continue;
    }
    for (const k of ['input', 'output', 'cacheWrite', 'cacheRead', 'reasoning', 'tools', 'subagents'] as const) a[k] += r[k];
    if (!a.project) a.project = r.project;
    if (!a.model) a.model = r.model;
    if (r.streak > a.streak) {
      a.streak = r.streak;
      a.streakTool = r.streakTool;
    }
    a.lastAt = Math.max(a.lastAt, r.lastAt);
  }
  return [...by.values()];
}

export interface ReportOptions {
  since: number;
  engines: Array<'claude' | 'codex'>;
  env?: NodeJS.ProcessEnv;
}

export async function burnReport(opts: ReportOptions): Promise<SessionBurn[]> {
  const home = opts.env?.HOME || homedir();
  const rows: SessionBurn[] = [];
  if (opts.engines.includes('claude')) {
    const dir = opts.env?.CLAUDE_CONFIG_DIR ? join(opts.env.CLAUDE_CONFIG_DIR, 'projects') : join(home, '.claude', 'projects');
    for (const f of findTranscripts(dir, opts.since)) rows.push(await readClaude(f));
  }
  if (opts.engines.includes('codex')) {
    const dir = join(opts.env?.CODEX_HOME || join(home, '.codex'), 'sessions');
    for (const f of findTranscripts(dir, opts.since)) rows.push(await readCodex(f));
  }
  return merge(rows).sort((a, b) => total(b) - total(a));
}

export function human(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

export function formatReport(rows: SessionBurn[], top: number, home = homedir()): string {
  const header = ['engine', 'session', 'project', 'model', 'total', 'input', 'output', 'cache_w', 'cache_r', 'tools', 'sub', 'streak'];
  const shown = rows.slice(0, top).map((r) => [
    r.engine,
    r.session.slice(0, 8),
    (r.project.startsWith(home) ? `~${r.project.slice(home.length)}` : r.project).slice(-32) || '?',
    r.model.replace(/^claude-/, '') || '?',
    human(total(r)),
    human(r.input),
    human(r.output),
    human(r.cacheWrite),
    human(r.cacheRead),
    String(r.tools),
    String(r.subagents),
    r.streak >= 3 ? `${r.streakTool} x${r.streak} LOOP?` : r.streak ? `${r.streakTool} x${r.streak}` : '-',
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...shown.map((row) => row[i]!.length)));
  const line = (cells: string[]): string => cells.map((c, i) => (i >= 4 && i <= 10 ? c.padStart(widths[i]!) : c.padEnd(widths[i]!))).join('  ').trimEnd();
  const sum = rows.reduce((acc, r) => acc + total(r), 0);
  const tools = rows.reduce((acc, r) => acc + r.tools, 0);
  const loops = rows.filter((r) => r.streak >= 3).length;
  return [
    line(header),
    ...shown.map(line),
    '',
    `${rows.length} sessions, ${human(sum)} tokens, ${tools} tool calls, ${loops} with a streak of 3+ identical calls` +
      (rows.length > top ? ` (top ${top} shown; --top N for more)` : ''),
  ].join('\n');
}
