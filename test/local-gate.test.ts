import { describe, expect, it } from 'vitest';
import type { RunResult } from '../src/exec.ts';
import { describe as describeRun, GateError, localGate, slugOf, took, type GateDeps } from '../src/local-gate.ts';

const SHA = '6e9468f0c0ffee0000000000000000000000beef';
const ok = (stdout = ''): RunResult => ({ code: 0, stdout, stderr: '' });

/** A repository in the state `over` describes, with the gate exiting `gate`. */
function repo(over: { dirty?: string; remote?: string; known?: boolean; gate?: number; postFails?: boolean } = {}) {
  const calls: string[] = [];
  const said: string[] = [];
  let clock = 1_000;
  const deps: GateDeps = {
    call: async (file, args) => {
      calls.push([file, ...args].join(' '));
      if (file === 'git' && args[0] === 'rev-parse') return ok(`${SHA}\n`);
      if (file === 'git' && args[0] === 'status') return ok(over.dirty ?? '');
      if (file === 'git' && args[0] === 'remote') return ok(over.remote ?? 'https://github.com/acme/repo.git\n');
      if (file === 'gh' && args.includes('--jq')) return over.known === false ? { code: 1, stdout: '', stderr: 'HTTP 422' } : ok(`${SHA}\n`);
      if (file === 'gh' && args.includes('POST'))
        return over.postFails ? { code: 1, stdout: '', stderr: 'HTTP 403' } : ok('{}');
      return { code: 1, stdout: '', stderr: 'unexpected' };
    },
    stream: async (file, args) => {
      calls.push(`RUN ${[file, ...args].join(' ')}`);
      clock += 208_000;
      return over.gate ?? 0;
    },
    now: () => clock,
    host: () => 'box',
    say: (t) => said.push(t),
  };
  return { deps, calls, said };
}
const gate = { command: ['scripts/ci-local.sh'], context: 'local-gate' };

describe('gh-local-gate', () => {
  it('runs the gate and posts success on the commit it ran on', async () => {
    const { deps, calls, said } = repo();
    expect(await localGate(gate, deps)).toBe(0);
    expect(calls).toContain('RUN scripts/ci-local.sh');
    expect(calls.at(-1)).toBe(
      `gh api -X POST repos/acme/repo/statuses/${SHA} -f state=success -f context=local-gate ` +
        '-f description=scripts/ci-local.sh passed on box in 3m28s',
    );
    expect(said.at(-1)).toContain('local-gate success posted on acme/repo@6e9468f');
  });

  it('posts failure and exits with the gate\'s own code when it fails', async () => {
    const { deps, calls } = repo({ gate: 2 });
    expect(await localGate(gate, deps)).toBe(2);
    expect(calls.at(-1)).toContain('-f state=failure');
  });

  it('will not test a tree that is not the commit', async () => {
    const { deps, calls } = repo({ dirty: ' M src/x.ts\n' });
    await expect(localGate(gate, deps)).rejects.toThrow(/not committed/);
    expect(calls.some((c) => c.startsWith('RUN'))).toBe(false);
    expect(calls.some((c) => c.includes('POST'))).toBe(false);
  });

  it('will not post on a commit GitHub does not have, or outside GitHub', async () => {
    await expect(localGate(gate, repo({ known: false }).deps)).rejects.toThrow(/push it first/);
    await expect(localGate(gate, repo({ remote: 'git@gitlab.com:a/b.git' }).deps)).rejects.toThrow(GateError);
    await expect(localGate({ ...gate, command: [] }, repo().deps)).rejects.toThrow(/nothing to run/);
  });

  it('is not green when the status could not be posted', async () => {
    const { deps, said } = repo({ postFails: true });
    expect(await localGate(gate, deps)).toBe(1);
    expect(said.at(-1)).toContain('was not posted');
  });

  it('reads the repository out of either kind of remote', () => {
    expect(slugOf('https://github.com/profullstack/niche-db.git\n')).toBe('profullstack/niche-db');
    expect(slugOf('git@github.com:profullstack/cli-tools.git')).toBe('profullstack/cli-tools');
    expect(slugOf('https://github.com/a/b')).toBe('a/b');
    expect(slugOf('https://example.com/a/b.git')).toBeNull();
  });

  it('keeps the description inside what GitHub shows', () => {
    expect(took(45_000)).toBe('45s');
    expect(took(208_000)).toBe('3m28s');
    const long = describeRun(['x'.repeat(200)], true, 1000, 'box');
    expect(long.length).toBe(140);
    expect(long.endsWith('…')).toBe(true);
  });
});
