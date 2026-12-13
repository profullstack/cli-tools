/**
 * Resume from HANDOFF.md when a session hit its usage wall.
 *
 * House rule: AI fallback runs on c0mpute first. So the chain is
 *   1. c0mpute (through @profullstack/ai-providers, which falls back to
 *      OpenAI/Anthropic API keys on its own) turns HANDOFF.md into a short,
 *      concrete resume plan. Text models on c0mpute cannot drive a repo, so this
 *      step plans and the next one acts.
 *   2. the coding agent that is NOT the blocked one (codex when Claude is out,
 *      claude when Codex is out) continues headless, capped, from the handoff
 *      plus that plan.
 * Every step is optional and the chain keeps going when one fails.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Agent = 'claude' | 'codex';

export function findHandoff(dir: string): string | null {
  for (const base of [dir, gitRoot(dir)]) {
    if (base && existsSync(join(base, 'HANDOFF.md'))) return join(base, 'HANDOFF.md');
  }
  return null;
}

function gitRoot(dir: string): string | null {
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

export function resumePrompt(handoff: string, plan: string | null): string {
  return [
    'You are resuming work another coding agent started and checkpointed before it ran out of usage quota.',
    'Its handoff (HANDOFF.md at the repository root) follows. Verify the current state with git status/log first,',
    'then continue from "Next steps". Keep HANDOFF.md current as you go, and commit on the feature branch.',
    '',
    '--- HANDOFF.md ---',
    handoff.trim(),
    ...(plan ? ['', '--- Resume plan (drafted on c0mpute) ---', plan.trim()] : []),
  ].join('\n');
}

/** The agent command for the engine that is still available, with caps. */
export function agentCommand(agent: Agent, maxTurns: number): string[] {
  if (agent === 'claude') {
    return ['claude', '-p', '--dangerously-skip-permissions', ...(maxTurns > 0 ? ['--max-turns', String(maxTurns)] : [])];
  }
  // codex exec has no turn cap flag (0.177.4); the caller's timeout and the
  // usage-guard loop hook are the caps.
  return ['codex', 'exec', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '-'];
}

export function pickAgent(blocked: Agent | undefined): Agent {
  return blocked === 'codex' ? 'claude' : 'codex';
}

export async function c0mputePlan(handoff: string): Promise<{ text: string; provider: string } | null> {
  try {
    const { createAiProviders } = await import('@profullstack/ai-providers');
    // A short c0mpute timeout, so the paid fallback still helps someone waiting.
    // Without an account key only the free tier (4B models, 10 queries a day) answers.
    const free = process.env.C0MPUTE_API_KEY ? {} : { C0MPUTE_MODELS: 'qwen3:4b,gemma3:4b,huihui_ai/qwen3.5-abliterated:4b' };
    const ai = createAiProviders({ env: { C0MPUTE_TIMEOUT_MS: '120000', C0MPUTE_STALL_MS: '45000', ...free, ...process.env } });
    const r = await ai.generateText({
      system: 'You turn a coding handoff note into a resume plan. Reply with at most 8 short numbered steps, each a concrete command or file change. No preamble.',
      user: handoff.slice(0, 12_000),
      maxTokens: 600,
    });
    return { text: r.text, provider: `${r.provider} ${r.model}` };
  } catch {
    return null;
  }
}

export interface ResumeOptions {
  dir: string;
  blocked?: Agent | undefined;
  planOnly: boolean;
  dryRun: boolean;
  noPlan: boolean;
  maxTurns: number;
  log: (line: string) => void;
}

export async function resume(o: ResumeOptions): Promise<number> {
  const file = findHandoff(o.dir);
  if (!file) {
    o.log(`usage-guard resume: no HANDOFF.md in ${o.dir} or its git root`);
    return 2;
  }
  const handoff = readFileSync(file, 'utf8');
  let plan: string | null = null;
  if (!o.noPlan) {
    o.log('usage-guard resume: drafting a resume plan (c0mpute first)...');
    const r = o.dryRun ? null : await c0mputePlan(handoff);
    if (r) {
      plan = r.text;
      writeFileSync(join(file, '..', 'HANDOFF.plan.md'), `<!-- drafted by ${r.provider} -->\n${plan}\n`);
      o.log(`usage-guard resume: plan from ${r.provider} saved to HANDOFF.plan.md`);
    } else if (!o.dryRun) {
      o.log('usage-guard resume: no plan (c0mpute and the fallbacks all failed); continuing with the handoff alone');
    }
  }
  if (o.planOnly) {
    if (plan) process.stdout.write(`${plan}\n`);
    return plan || o.dryRun ? 0 : 1;
  }
  const agent = pickAgent(o.blocked);
  const cmd = agentCommand(agent, o.maxTurns);
  const prompt = resumePrompt(handoff, plan);
  if (o.dryRun) {
    o.log(`usage-guard resume: would run (in ${join(file, '..')}): ${cmd.join(' ')} <<< prompt (${prompt.length} chars)`);
    return 0;
  }
  o.log(`usage-guard resume: continuing on ${agent}`);
  const args = agent === 'claude' ? [...cmd.slice(1), prompt] : cmd.slice(1);
  const r = spawnSync(cmd[0]!, args, { cwd: join(file, '..'), stdio: [agent === 'codex' ? 'pipe' : 'inherit', 'inherit', 'inherit'], input: agent === 'codex' ? prompt : undefined });
  return r.status ?? 1;
}
