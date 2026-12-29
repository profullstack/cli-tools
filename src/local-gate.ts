import { hostname } from 'node:os';
import type { RunResult } from './exec.ts';
import { LOCAL_GATE } from './prs-merge.ts';

/**
 * gh-local-gate: run a repository's checks on this machine and say how they
 * went on the commit itself, as a GitHub commit status.
 *
 * For when GitHub will not run them. Twice now (2026-11-14, 2026-12-29) every
 * Actions job in the org has been refused before its first step, "The job was
 * not started because your account is locked due to a billing issue": the
 * check is red, nothing was tested, and no push to the repo changes that. The
 * same steps run here are the test that did not happen, and a status named
 * `local-gate` on the head commit is how `gh-prs-merge` learns they passed.
 *
 * The status is only worth something if it is about the commit it is on, so:
 * the tree must be clean (what ran is what is committed) and GitHub must have
 * the commit (a status on a commit that was never pushed is on nothing).
 */

export interface GateDeps {
  /** Run and capture: git and gh. */
  call(file: string, args: readonly string[]): Promise<RunResult>;
  /** Run the gate itself with its output on the terminal; resolves to its exit code. */
  stream(file: string, args: readonly string[]): Promise<number>;
  now(): number;
  host(): string;
  say(text: string): void;
}

export interface GateOptions {
  command: readonly string[];
  context: string;
}

export class GateError extends Error {}

/** `owner/name` out of an https or ssh GitHub remote, else null. */
export function slugOf(remote: string): string | null {
  const m = remote.trim().match(/github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

/** "3m28s", "45s". */
export function took(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

/** A status description is cut by GitHub at 140 characters; cut it ourselves, at a word. */
export function describe(command: readonly string[], passed: boolean, ms: number, host: string): string {
  const text = `${command.join(' ')} ${passed ? 'passed' : 'failed'} on ${host} in ${took(ms)}`;
  return text.length <= 140 ? text : `${text.slice(0, 139)}…`;
}

/**
 * Run the gate and post the result. Returns the gate's own exit code, so a
 * failing gate fails the command it was run from; throws a GateError for what
 * makes the run meaningless before it starts.
 */
export async function localGate(options: GateOptions, deps: GateDeps): Promise<number> {
  if (options.command.length === 0) throw new GateError('nothing to run: pass the gate after --');

  const head = await deps.call('git', ['rev-parse', 'HEAD']);
  if (head.code !== 0) throw new GateError('not in a git repository');
  const sha = head.stdout.trim();

  const dirty = await deps.call('git', ['status', '--porcelain']);
  if (dirty.code !== 0 || dirty.stdout.trim() !== '') {
    throw new GateError(
      'the working tree has changes that are not committed: the gate would test something ' +
        'other than the commit its status goes on. Commit or remove them first',
    );
  }

  const remote = await deps.call('git', ['remote', 'get-url', 'origin']);
  const slug = remote.code === 0 ? slugOf(remote.stdout) : null;
  if (!slug) throw new GateError('origin is not a GitHub repository');

  const known = await deps.call('gh', ['api', `repos/${slug}/commits/${sha}`, '--jq', '.sha']);
  if (known.code !== 0 || known.stdout.trim() !== sha) {
    throw new GateError(`GitHub does not have ${sha.slice(0, 7)} yet: push it first`);
  }

  deps.say(`gh-local-gate: ${slug}@${sha.slice(0, 7)}: ${options.command.join(' ')}`);
  const started = deps.now();
  const code = await deps.stream(options.command[0]!, options.command.slice(1));
  const passed = code === 0;

  const posted = await deps.call('gh', [
    'api',
    '-X',
    'POST',
    `repos/${slug}/statuses/${sha}`,
    '-f',
    `state=${passed ? 'success' : 'failure'}`,
    '-f',
    `context=${options.context}`,
    '-f',
    `description=${describe(options.command, passed, deps.now() - started, deps.host())}`,
  ]);
  if (posted.code !== 0) {
    deps.say(`gh-local-gate: the gate ${passed ? 'passed' : 'failed'} but its status was not posted: ${posted.stderr.trim()}`);
    return passed ? 1 : code;
  }
  deps.say(`gh-local-gate: ${options.context} ${passed ? 'success' : 'failure'} posted on ${slug}@${sha.slice(0, 7)}`);
  return code;
}

export const defaultContext = LOCAL_GATE;
export const thisHost = (): string => hostname();
