/**
 * usage-guard: keep Claude Code and Codex sessions from burning quota on loops,
 * and make them checkpoint before they hit the 5-hour or weekly wall.
 *
 * Everything here is pure or touches only its own small state files, so the
 * hook can run on every tool call in the fleet. The rules that matter:
 *
 * - FAIL OPEN. Any error, malformed payload or missing field means "say
 *   nothing", never "block". A broken guard must not stop a cron job.
 * - Never emit `permissionDecision: "allow"`. That would skip the harness's own
 *   permission prompt. The guard only ever denies, or stays silent.
 * - "Identical" means same tool + same input, in the same session (and the same
 *   subagent), with nothing different in between. Any other call resets it.
 * - Polling is not a loop. Waiting/status commands are exempt (see EXEMPT_*).
 *
 * Quota data, verified 2026-12-13 rather than assumed:
 * - Claude Code 2.1.346 passes `rate_limits.{five_hour,seven_day}.used_percentage`
 *   and `resets_at` to the statusLine command only, not to hooks, and only in
 *   interactive sessions. `usage-guard statusline` caches it for the hook.
 * - Codex 0.177.4 writes `rate_limits.{primary,secondary}.used_percent` (300 and
 *   10080 minute windows) into every token_count event of the session rollout,
 *   whose path arrives in the hook payload as `transcript_path`.
 */

import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Env = NodeJS.ProcessEnv;

export interface HookPayload {
  session_id?: string;
  agent_id?: string;
  transcript_path?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: unknown;
}

export interface SessionState {
  /** Most recent call signatures, newest last. */
  h: string[];
  /** Checkpoint nudges already given, keyed by window + reset time + level. */
  warned: string[];
}

export interface Window {
  /** "5h" or "7d". */
  name: string;
  usedPct: number;
  /** Unix seconds, when known. */
  resetsAt?: number | undefined;
}

const HISTORY = 6;
export const DEFAULT_CHECKPOINT_PCT = 85;
const FINAL_CHECKPOINT_PCT = 95;
/** A cached Claude statusLine reading older than this is not trusted. */
const CLAUDE_QUOTA_MAX_AGE_MS = 30 * 60_000;
const STATE_MAX_AGE_MS = 3 * 24 * 3600_000;

/** Tools whose whole job is waiting or reading progress. Never a loop. */
const EXEMPT_TOOLS = new Set([
  'Monitor', 'ScheduleWakeup', 'TaskOutput', 'TaskGet', 'TaskList', 'BashOutput', 'Sleep', 'wait', 'write_stdin',
]);

/** Shell commands that poll or report changing state: repeating them is the point. */
const EXEMPT_COMMAND = new RegExp(
  [
    String.raw`\b(sleep|until|while|watch|wait|timeout)\b`,
    String.raw`\btail\b`, String.raw`\bjournalctl\b`,
    String.raw`\bgh\s+(run|pr|workflow)\s+(view|watch|checks|status|list)\b`,
    String.raw`\bgh\s+api\b.*\b(runs|checks|status)\b`,
    String.raw`\bgit\s+(status|log|fetch)\b`,
    String.raw`\b(docker|podman)\s+(ps|logs|stats)\b`,
    String.raw`\bsystemctl\b.*\b(status|is-active)\b`,
    String.raw`\b(kubectl\s+rollout\s+status|ps\s|pgrep|uptime|date)\b`,
  ].join('|'),
);

// ---------------------------------------------------------------- paths

export function stateDir(env: Env = process.env): string {
  if (env.USAGE_GUARD_STATE_DIR) return env.USAGE_GUARD_STATE_DIR;
  if (env.XDG_RUNTIME_DIR) return join(env.XDG_RUNTIME_DIR, 'usage-guard');
  return join(env.XDG_CACHE_HOME || join(env.HOME || homedir(), '.cache'), 'usage-guard');
}

/** Account-wide, so it lives in the durable cache, not the per-boot runtime dir. */
export function claudeQuotaFile(env: Env = process.env): string {
  return join(env.XDG_CACHE_HOME || join(env.HOME || homedir(), '.cache'), 'usage-guard', 'claude-rate-limits.json');
}

// ---------------------------------------------------------------- loop detection

/** Key order and the human-only `description` field must not make two calls differ. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([k]) => k !== 'description')
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function signature(tool: string, input: unknown): string {
  return createHash('sha1').update(`${tool}\0${canonical(input)}`).digest('hex').slice(0, 16);
}

export function commandOf(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const o = input as Record<string, unknown>;
  const c = o.command ?? o.cmd;
  return Array.isArray(c) ? c.join(' ') : typeof c === 'string' ? c : '';
}

export function isExempt(tool: string, input: unknown): boolean {
  if (EXEMPT_TOOLS.has(tool)) return true;
  const cmd = commandOf(input);
  return cmd !== '' && EXEMPT_COMMAND.test(cmd);
}

export type LoopVerdict = { kind: 'ok' } | { kind: 'repeat' | 'pingpong'; message: string };

/**
 * Judge the call about to run against the session history (newest last).
 * The 3rd identical call in a row is a repeat; A-B-A-B is a ping-pong.
 */
export function judge(history: readonly string[], sig: string, tool: string): LoopVerdict {
  const n = history.length;
  if (n >= 2 && history[n - 1] === sig && history[n - 2] === sig) {
    return {
      kind: 'repeat',
      message:
        `usage-guard: blocked the 3rd identical ${tool} call in a row (same tool, same input). ` +
        'Repeating it will give the same result and burns quota. Change approach: read the last result again, ' +
        'check your assumption, try a different command or tool, or stop and report what is blocking you. ' +
        '(Polling with sleep/until is allowed; USAGE_GUARD=off disables this guard.)',
    };
  }
  // A poll (sleep, gh run view...) alternating with a check is waiting, not cycling.
  const other = history[n - 1];
  if (n >= 3 && history[n - 2] === sig && other === history[n - 3] && other !== sig && !other?.startsWith('exempt:')) {
    return {
      kind: 'pingpong',
      message:
        `usage-guard: blocked an A-B-A-B ping-pong (this ${tool} call and the one before it keep alternating with ` +
        'identical inputs). You are cycling without progress. Change approach: re-read the last output, ' +
        'form a new hypothesis, or stop and report what is blocking you. (USAGE_GUARD=off disables this guard.)',
    };
  }
  return { kind: 'ok' };
}

// ---------------------------------------------------------------- state

function stateFile(p: HookPayload, env: Env): string {
  const key = createHash('sha1').update(`${p.session_id}\0${p.agent_id ?? ''}`).digest('hex').slice(0, 20);
  return join(stateDir(env), `${key}.json`);
}

export function loadState(file: string): SessionState {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8'));
    return { h: Array.isArray(s.h) ? s.h.slice(-HISTORY) : [], warned: Array.isArray(s.warned) ? s.warned.slice(-20) : [] };
  } catch {
    return { h: [], warned: [] };
  }
}

export function saveState(file: string, s: SessionState): void {
  const dir = join(file, '..');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ h: s.h.slice(-HISTORY), warned: s.warned.slice(-20) }), { mode: 0o600 });
  renameSync(tmp, file);
  if (Math.random() < 0.02) prune(dir);
}

function prune(dir: string): void {
  const cutoff = Date.now() - STATE_MAX_AGE_MS;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json') || name === 'claude-rate-limits.json') continue;
    try {
      if (statSync(join(dir, name)).mtimeMs < cutoff) unlinkSync(join(dir, name));
    } catch { /* another session got there first */ }
  }
}

// ---------------------------------------------------------------- quota

/** Claude statusLine input -> windows. */
export function claudeWindows(rateLimits: unknown): Window[] {
  const out: Window[] = [];
  if (!rateLimits || typeof rateLimits !== 'object') return out;
  const rl = rateLimits as Record<string, { used_percentage?: unknown; resets_at?: unknown } | undefined>;
  for (const [key, name] of [['five_hour', '5h'], ['seven_day', '7d']] as const) {
    const w = rl[key];
    if (w && typeof w.used_percentage === 'number') {
      out.push({ name, usedPct: w.used_percentage, resetsAt: typeof w.resets_at === 'number' ? w.resets_at : undefined });
    }
  }
  return out;
}

/** Codex token_count `rate_limits` -> windows. */
export function codexWindows(rateLimits: unknown): Window[] {
  const out: Window[] = [];
  if (!rateLimits || typeof rateLimits !== 'object') return out;
  const rl = rateLimits as Record<string, { used_percent?: unknown; window_minutes?: unknown; resets_at?: unknown } | null>;
  for (const key of ['primary', 'secondary']) {
    const w = rl[key];
    if (!w || typeof w.used_percent !== 'number') continue;
    const mins = typeof w.window_minutes === 'number' ? w.window_minutes : 0;
    const name = mins === 300 ? '5h' : mins === 10080 ? '7d' : mins ? `${Math.round(mins / 60)}h` : key;
    out.push({ name, usedPct: w.used_percent, resetsAt: typeof w.resets_at === 'number' ? w.resets_at : undefined });
  }
  return out;
}

/** The newest rate_limits in the last 256 KB of a Codex rollout. */
export function codexQuotaFromTranscript(path: string): Window[] {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const size = statSync(path).size;
    const len = Math.min(size, 256 * 1024);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i]!.includes('"rate_limits"')) continue;
      try {
        const windows = codexWindows(JSON.parse(lines[i]!).payload?.rate_limits);
        if (windows.length) return windows;
      } catch { /* a line cut in half by the 256 KB window */ }
    }
  } catch { /* no transcript, no data */ } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return [];
}

export function claudeQuotaFromCache(env: Env = process.env, now = Date.now()): Window[] {
  try {
    const file = claudeQuotaFile(env);
    if (now - statSync(file).mtimeMs > CLAUDE_QUOTA_MAX_AGE_MS) return [];
    return claudeWindows(JSON.parse(readFileSync(file, 'utf8')).rate_limits);
  } catch {
    return [];
  }
}

export function fmtReset(resetsAt: number | undefined): string {
  if (!resetsAt) return '';
  const d = new Date(resetsAt * 1000);
  return `${d.toISOString().slice(5, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

/**
 * The one nudge to give now, if any: the most-used window over the threshold
 * that this session has not been told about at this level yet.
 */
export function checkpointNudge(windows: Window[], warned: readonly string[], threshold: number): { key: string; message: string } | null {
  const hot = windows.filter((w) => w.usedPct >= threshold).sort((a, b) => b.usedPct - a.usedPct)[0];
  if (!hot) return null;
  const level = hot.usedPct >= FINAL_CHECKPOINT_PCT ? 'final' : 'near';
  const key = `${hot.name}:${hot.resetsAt ?? ''}:${level}`;
  if (warned.includes(key)) return null;
  const reset = hot.resetsAt ? ` (resets ${fmtReset(hot.resetsAt)})` : '';
  return {
    key,
    message:
      `usage-guard: the ${hot.name} usage limit is at ${Math.round(hot.usedPct)}%${reset}. Checkpoint now, before the wall: ` +
      '1) write HANDOFF.md at the repository root with three sections, "Done", "Blockers" and "Next steps" ' +
      '(concrete enough that another model can continue from it alone); ' +
      '2) commit the work in progress on the current feature branch (`git add -A && git commit -m "WIP: checkpoint before usage limit"`); ' +
      'never commit on main/master and do not push unless your task already pushes. ' +
      'Then carry on. `usage-guard resume` continues from HANDOFF.md on another model if this session gets cut off.',
  };
}

// ---------------------------------------------------------------- the hook

export interface HookResult {
  /** JSON to print on stdout, or null for silence. */
  output: Record<string, unknown> | null;
}

/**
 * Decide what the hook says for one payload. Pure apart from the state file and
 * reading quota. Throws are caught by the caller and mean silence.
 */
export function runHook(p: HookPayload, env: Env = process.env): HookResult {
  if (!p || typeof p !== 'object' || !p.session_id) return { output: null };
  const event = p.hook_event_name;
  const file = stateFile(p, env);

  if (event === 'PreToolUse') {
    if (env.USAGE_GUARD_LOOP === 'off' || typeof p.tool_name !== 'string') return { output: null };
    const state = loadState(file);
    if (isExempt(p.tool_name, p.tool_input)) {
      // A poll breaks any streak, exactly like any other different call.
      state.h.push(`exempt:${p.tool_name}`);
      saveState(file, state);
      return { output: null };
    }
    const sig = signature(p.tool_name, p.tool_input);
    const verdict = judge(state.h, sig, p.tool_name);
    if (verdict.kind === 'ok') {
      state.h.push(sig);
      saveState(file, state);
      return { output: null };
    }
    // Blocked calls are not recorded, so a retry of the same call stays blocked
    // and any different call clears the streak.
    return {
      output: {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: verdict.message,
        },
      },
    };
  }

  if (event === 'PostToolUse') {
    if (env.USAGE_GUARD_CHECKPOINT === 'off') return { output: null };
    const threshold = Number(env.USAGE_GUARD_CHECKPOINT_PCT) || DEFAULT_CHECKPOINT_PCT;
    const isCodex = typeof p.transcript_path === 'string' && p.transcript_path.includes('/.codex/');
    const windows = isCodex ? codexQuotaFromTranscript(p.transcript_path!) : claudeQuotaFromCache(env);
    const state = loadState(file);
    const nudge = checkpointNudge(windows, state.warned, threshold);
    if (!nudge) return { output: null };
    state.warned.push(nudge.key);
    saveState(file, state);
    return { output: { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: nudge.message } } };
  }

  return { output: null };
}

// ---------------------------------------------------------------- status line

export function statusLine(input: Record<string, any>): string {
  const parts: string[] = [];
  const model = input?.model?.display_name;
  if (model) parts.push(model);
  const ctx = input?.context_window?.used_percentage;
  if (typeof ctx === 'number') parts.push(`ctx ${Math.round(ctx)}%`);
  for (const w of claudeWindows(input?.rate_limits)) {
    const mark = w.usedPct >= DEFAULT_CHECKPOINT_PCT ? '!' : '';
    const reset = w.usedPct >= 50 && w.resetsAt ? ` until ${fmtReset(w.resetsAt)}` : '';
    parts.push(`${w.name} ${Math.round(w.usedPct)}%${mark}${reset}`);
  }
  return parts.join(' · ');
}
