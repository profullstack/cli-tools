#!/usr/bin/env node
/**
 * gh-local-gate — run a repository's checks on this machine and post the
 * result on the head commit as a GitHub commit status.
 *
 *   gh-local-gate -- scripts/ci-local.sh
 *   gh-local-gate -- pnpm test
 *   gh-local-gate --context local-gate -- make check
 *
 * For when GitHub refuses to start a workflow ("your account is locked due to
 * a billing issue"): the checks on the pull request are red and nothing was
 * tested. `gh-prs-merge --apply` merges such a PR when the head commit has a
 * green `local-gate` status, and only then.
 */

import { spawn } from 'node:child_process';
import { parseArgs, UsageError } from '../src/args.ts';
import { run } from '../src/exec.ts';
import { isMain } from '../src/is-main.ts';
import { defaultContext, GateError, localGate, thisHost } from '../src/local-gate.ts';

const USAGE = `gh-local-gate [--context NAME] -- COMMAND [ARGS...]

Runs COMMAND in the current repository and posts a commit status on HEAD:
success when it exits 0, failure otherwise. Exits with COMMAND's own code.

  --context NAME   The status's name; default ${defaultContext}, which is the
                   one gh-prs-merge looks for

Refuses to run when the working tree has uncommitted changes (the gate would
test something other than the commit), or when GitHub does not have HEAD yet.
`;

async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, { boolean: ['-h', '--help'], string: ['--context'] });
  if (parsed.flags.has('-h') || parsed.flags.has('--help')) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (parsed.positional.length === 0) {
    process.stderr.write(USAGE);
    throw new UsageError('pass the gate to run after --');
  }
  return localGate(
    { command: parsed.positional, context: parsed.values.get('--context') ?? defaultContext },
    {
      call: (file, args) => run(file, args),
      // The gate's own output belongs on the terminal as it happens, and a test
      // suite may run for longer than any timeout worth guessing at.
      stream: (file, args) =>
        new Promise((resolve) => {
          const child = spawn(file, [...args], { stdio: 'inherit' });
          child.on('error', () => resolve(127));
          child.on('close', (code) => resolve(code ?? 1));
        }),
      now: () => Date.now(),
      host: thisHost,
      say: (text) => process.stderr.write(`${text}\n`),
    },
  );
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`gh-local-gate: ${error.message}\n`);
      process.exitCode = 2;
    } else if (error instanceof GateError) {
      process.stderr.write(`gh-local-gate: ${error.message}\n`);
      process.exitCode = 3;
    } else {
      process.stderr.write(`gh-local-gate: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
  }
}
