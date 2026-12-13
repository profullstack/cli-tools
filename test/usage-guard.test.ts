import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseSince } from '../bin/usage-guard.ts';
import { burnReport, formatReport, merge, readClaude, readCodex } from '../src/usage-burn.ts';
import {
  checkpointNudge,
  claudeWindows,
  codexQuotaFromTranscript,
  codexWindows,
  isExempt,
  judge,
  runHook,
  signature,
  statusLine,
} from '../src/usage-guard.ts';
import { agentCommand, pickAgent, resumePrompt } from '../src/usage-resume.ts';

let dir: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'usage-guard-test-'));
  env = { HOME: dir, USAGE_GUARD_STATE_DIR: join(dir, 'state'), XDG_CACHE_HOME: join(dir, 'cache') };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Shapes captured from real hook calls on 2026-12-13 (Claude Code 2.1.346, Codex 0.177.4).
const claudePre = (command: string, session = 's1') => ({
  session_id: session,
  transcript_path: `/home/x/.claude/projects/p/${session}.jsonl`,
  cwd: '/home/x',
  permission_mode: 'auto',
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command, description: 'whatever' },
  tool_use_id: 'toolu_1',
});
const codexPre = (command: string) => ({
  session_id: '01a2713f-3e23-7b91-9d0f-742e647dc648',
  turn_id: 't1',
  transcript_path: '/home/x/.codex/sessions/2026/12/13/rollout-x.jsonl',
  hook_event_name: 'PreToolUse',
  model: 'gpt-6.2-sol',
  tool_name: 'Bash',
  tool_input: { command },
  tool_use_id: 'exec-1',
});

const denied = (r: ReturnType<typeof runHook>) => (r.output as any)?.hookSpecificOutput?.permissionDecision === 'deny';

describe('signature', () => {
  it('ignores key order and the description field', () => {
    expect(signature('Bash', { command: 'ls', description: 'a' })).toBe(signature('Bash', { description: 'b', command: 'ls' }));
  });
  it('differs by tool and by input', () => {
    expect(signature('Bash', { command: 'ls' })).not.toBe(signature('Bash', { command: 'ls -l' }));
    expect(signature('Read', { file_path: 'a' })).not.toBe(signature('Grep', { file_path: 'a' }));
  });
});

describe('judge', () => {
  it('allows two identical calls and blocks the third', () => {
    expect(judge(['a'], 'a', 'Bash').kind).toBe('ok');
    expect(judge(['a', 'a'], 'a', 'Bash').kind).toBe('repeat');
  });
  it('blocks A-B-A-B and not A-B-A', () => {
    expect(judge(['a', 'b'], 'a', 'Bash').kind).toBe('ok');
    expect(judge(['a', 'b', 'a'], 'b', 'Bash').kind).toBe('pingpong');
  });
  it('does not call a poll alternating with a check a ping-pong', () => {
    expect(judge(['exempt:Bash', 'c', 'exempt:Bash'], 'c', 'Bash').kind).toBe('ok');
  });
});

describe('isExempt', () => {
  it.each([
    'sleep 30 && curl -s localhost/health',
    'until gh run view 123 --json status | grep completed; do sleep 10; done',
    'gh run view 123',
    'gh pr checks 5',
    'git status --short',
    'tail -n 50 log.txt',
  ])('exempts polling: %s', (cmd) => expect(isExempt('Bash', { command: cmd })).toBe(true));
  it('exempts waiting tools', () => expect(isExempt('Monitor', {})).toBe(true));
  it('does not exempt ordinary work', () => {
    expect(isExempt('Bash', { command: 'pnpm test' })).toBe(false);
    expect(isExempt('Read', { file_path: '/a' })).toBe(false);
  });
});

describe('runHook PreToolUse', () => {
  it('blocks the 3rd identical Claude call with a deny and a reason', () => {
    expect(runHook(claudePre('pnpm test'), env).output).toBeNull();
    expect(runHook(claudePre('pnpm test'), env).output).toBeNull();
    const r = runHook(claudePre('pnpm test'), env);
    expect(denied(r)).toBe(true);
    expect((r.output as any).hookSpecificOutput.permissionDecisionReason).toMatch(/Change approach/);
  });
  it('works the same for a Codex payload', () => {
    runHook(codexPre('cat x'), env);
    runHook(codexPre('cat x'), env);
    expect(denied(runHook(codexPre('cat x'), env))).toBe(true);
  });
  it('resets on any different call, and a blocked retry stays blocked', () => {
    runHook(claudePre('a'), env);
    runHook(claudePre('a'), env);
    expect(denied(runHook(claudePre('a'), env))).toBe(true);
    expect(denied(runHook(claudePre('a'), env))).toBe(true);
    expect(runHook(claudePre('b'), env).output).toBeNull();
    expect(runHook(claudePre('a'), env).output).toBeNull();
  });
  it('keeps sessions apart', () => {
    runHook(claudePre('a', 's1'), env);
    runHook(claudePre('a', 's1'), env);
    expect(runHook(claudePre('a', 's2'), env).output).toBeNull();
  });
  it('keeps subagents of one session apart', () => {
    runHook({ ...claudePre('a'), agent_id: 'x' }, env);
    runHook({ ...claudePre('a'), agent_id: 'x' }, env);
    expect(runHook({ ...claudePre('a'), agent_id: 'y' }, env).output).toBeNull();
  });
  it('never blocks polling', () => {
    for (let i = 0; i < 6; i++) expect(runHook(claudePre('sleep 20; gh run view 9'), env).output).toBeNull();
  });
  it('never emits allow', () => {
    for (let i = 0; i < 5; i++) {
      const out = JSON.stringify(runHook(claudePre(`x${i % 2}`), env).output ?? {});
      expect(out).not.toMatch(/"allow"/);
    }
  });
  it('honours USAGE_GUARD_LOOP=off', () => {
    const off = { ...env, USAGE_GUARD_LOOP: 'off' };
    for (let i = 0; i < 4; i++) expect(runHook(claudePre('a'), off).output).toBeNull();
  });
  it('fails open on malformed input', () => {
    expect(runHook({} as any, env).output).toBeNull();
    expect(runHook(null as any, env).output).toBeNull();
    expect(runHook({ session_id: 's', hook_event_name: 'PreToolUse' } as any, env).output).toBeNull();
  });
});

describe('quota windows', () => {
  it('reads the Claude statusLine shape', () => {
    expect(claudeWindows({ seven_day: { used_percentage: 12, resets_at: 1797800400 } })).toEqual([
      { name: '7d', usedPct: 12, resetsAt: 1797800400 },
    ]);
  });
  it('reads the Codex token_count shape', () => {
    const w = codexWindows({
      primary: { used_percent: 38, window_minutes: 300, resets_at: 1 },
      secondary: { used_percent: 6, window_minutes: 10080, resets_at: 2 },
    });
    expect(w.map((x) => x.name)).toEqual(['5h', '7d']);
  });
  it('finds the newest rate_limits in a Codex rollout', () => {
    const f = join(dir, 'rollout.jsonl');
    const ev = (pct: number) =>
      JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: pct, window_minutes: 300 } } } });
    writeFileSync(f, `${ev(10)}\n${ev(91)}\n{"type":"response_item"}\n`);
    expect(codexQuotaFromTranscript(f)[0]!.usedPct).toBe(91);
    expect(codexQuotaFromTranscript(join(dir, 'missing'))).toEqual([]);
  });
});

describe('checkpoint', () => {
  it('nudges once per window and level', () => {
    const w = [{ name: '5h', usedPct: 87, resetsAt: 100 }];
    const n = checkpointNudge(w, [], 85)!;
    expect(n.message).toMatch(/HANDOFF\.md/);
    expect(n.message).toMatch(/Done.*Blockers.*Next steps/);
    expect(checkpointNudge(w, [n.key], 85)).toBeNull();
    expect(checkpointNudge([{ ...w[0]!, usedPct: 96 }], [n.key], 85)).not.toBeNull();
    expect(checkpointNudge([{ name: '5h', usedPct: 50 }], [], 85)).toBeNull();
  });
  it('fires from a Codex PostToolUse payload and only once', () => {
    const f = join(dir, '.codex', 'rollout.jsonl');
    mkdirSync(join(dir, '.codex'));
    writeFileSync(f, `${JSON.stringify({ payload: { rate_limits: { primary: { used_percent: 90, window_minutes: 300, resets_at: 5 } } } })}\n`);
    const post = { session_id: 'c', hook_event_name: 'PostToolUse', transcript_path: f, tool_name: 'Bash' };
    const r = runHook(post, env);
    expect((r.output as any).hookSpecificOutput.additionalContext).toMatch(/5h usage limit is at 90%/);
    expect(runHook(post, env).output).toBeNull();
  });
  it('fires for Claude from a fresh statusLine cache and ignores a stale one', () => {
    const cache = join(dir, 'cache', 'usage-guard', 'claude-rate-limits.json');
    mkdirSync(join(dir, 'cache', 'usage-guard'), { recursive: true });
    writeFileSync(cache, JSON.stringify({ rate_limits: { five_hour: { used_percentage: 88, resets_at: 9 } } }));
    const post = { session_id: 'k', hook_event_name: 'PostToolUse', transcript_path: '/x/.claude/projects/p/k.jsonl', tool_name: 'Read' };
    const old = Date.now() / 1000 - 3600;
    utimesSync(cache, old, old);
    expect(runHook(post, env).output).toBeNull();
    utimesSync(cache, Date.now() / 1000, Date.now() / 1000);
    expect(runHook(post, env).output).not.toBeNull();
  });
});

describe('statusLine', () => {
  it('shows model, context and quota', () => {
    const line = statusLine({
      model: { display_name: 'Opus 5.5' },
      context_window: { used_percentage: 5 },
      rate_limits: { five_hour: { used_percentage: 90, resets_at: 1797174017 }, seven_day: { used_percentage: 0 } },
    });
    expect(line).toMatch(/^Opus 5\.5 · ctx 5% · 5h 90%! until \d\d-\d\d \d\d:\d\d UTC · 7d 0%$/);
  });
  it('survives an empty payload', () => expect(statusLine({})).toBe(''));
});

describe('burn report', () => {
  const claudeLine = (id: string, tools: Array<[string, unknown]>, usage = { input_tokens: 1, output_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 }) =>
    JSON.stringify({
      type: 'assistant',
      cwd: '/home/x/proj',
      timestamp: '2026-12-13T10:00:00Z',
      message: { id, model: 'claude-opus-5-5', usage, content: tools.map(([name, input], i) => ({ type: 'tool_use', id: `${id}-${i}`, name, input })) },
    });

  it('counts usage once per message, tools and the longest identical streak', async () => {
    const f = join(dir, 'sess.jsonl');
    writeFileSync(f, [
      claudeLine('m1', [['Bash', { command: 'pnpm test' }]]),
      claudeLine('m1', []), // same message, second content line: usage must not double
      claudeLine('m2', [['Bash', { command: 'pnpm test' }]]),
      claudeLine('m3', [['Bash', { command: 'pnpm test' }]]),
      claudeLine('m4', [['Read', { file_path: '/a' }]]),
    ].join('\n'));
    const s = await readClaude(f);
    expect(s.input + s.output + s.cacheWrite + s.cacheRead).toBe(4 * 1111);
    expect(s.tools).toBe(4);
    expect(s.streak).toBe(3);
    expect(s.streakTool).toBe('Bash');
  });

  it('folds subagent files into the parent session', async () => {
    const projects = join(dir, '.claude', 'projects', 'p');
    mkdirSync(join(projects, 'abc', 'subagents'), { recursive: true });
    writeFileSync(join(projects, 'abc.jsonl'), claudeLine('m1', [['Read', { file_path: '/a' }]]));
    writeFileSync(join(projects, 'abc', 'subagents', 'agent-1.jsonl'), claudeLine('m9', [['Grep', { pattern: 'x' }]]));
    const rows = await burnReport({ since: 0, engines: ['claude'], env: { HOME: dir } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tools).toBe(2);
    expect(rows[0]!.subagents).toBe(1);
    expect(formatReport(rows, 10, dir)).toMatch(/1 sessions, 2\.2k tokens, 2 tool calls/);
  });

  it('reads a Codex rollout', async () => {
    const f = join(dir, 'rollout-2026-12-13T10-56-29-01a26f0c-088f-74f2-adf2-313731c545db.jsonl');
    const call = (cmd: string) => JSON.stringify({ type: 'response_item', payload: { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd }) } });
    writeFileSync(f, [
      JSON.stringify({ type: 'session_meta', payload: { cwd: '/home/x/p' } }),
      JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }),
      call('ls'), call('ls'),
      JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 500, cached_input_tokens: 200, output_tokens: 50, reasoning_output_tokens: 5 } } } }),
    ].join('\n'));
    const s = await readCodex(f);
    expect(s.session).toBe('01a26f0c-088f-74f2-adf2-313731c545db');
    expect([s.input, s.cacheRead, s.output, s.tools, s.streak, s.model]).toEqual([300, 200, 50, 2, 2, 'gpt-6.2-sol']);
  });

  it('merge keeps the worst streak', () => {
    const base = { engine: 'claude' as const, session: 'a', project: '', model: '', input: 1, output: 1, cacheWrite: 0, cacheRead: 0, reasoning: 0, tools: 1, subagents: 0, streak: 1, streakTool: 'Read', lastAt: 0 };
    const [m] = merge([base, { ...base, streak: 4, streakTool: 'Bash' }]);
    expect([m!.streak, m!.streakTool, m!.tools]).toEqual([4, 'Bash', 2]);
  });
});

describe('parseSince', () => {
  const now = new Date('2026-12-13T15:00:00Z');
  it('understands today, hours, days and dates', () => {
    expect(parseSince('today', now)).toBe(Date.parse('2026-12-13T00:00:00Z'));
    expect(parseSince('3h', now)).toBe(Date.parse('2026-12-13T12:00:00Z'));
    expect(parseSince('1d', now)).toBe(Date.parse('2026-12-12T15:00:00Z'));
    expect(() => parseSince('soon', now)).toThrow();
  });
});

describe('resume', () => {
  it('moves to the engine that is not blocked', () => {
    expect(pickAgent('claude')).toBe('codex');
    expect(pickAgent('codex')).toBe('claude');
  });
  it('caps a headless claude run', () => {
    expect(agentCommand('claude', 50)).toContain('--max-turns');
    expect(agentCommand('claude', 0)).not.toContain('--max-turns');
  });
  it('puts the handoff and the c0mpute plan in the prompt', () => {
    const p = resumePrompt('## Next steps\n- fix it', '1. run tests');
    expect(p).toMatch(/fix it/);
    expect(p).toMatch(/drafted on c0mpute/);
  });
});

// The state files must stay small.
describe('state', () => {
  it('keeps at most six signatures', () => {
    for (let i = 0; i < 20; i++) runHook(claudePre(`cmd ${i}`), env);
    const files = readdirSync(env.USAGE_GUARD_STATE_DIR!);
    const s = JSON.parse(readFileSync(join(env.USAGE_GUARD_STATE_DIR!, files[0]!), 'utf8'));
    expect(s.h.length).toBeLessThanOrEqual(6);
  });
});
