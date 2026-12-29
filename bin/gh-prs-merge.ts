#!/usr/bin/env node
/**
 * gh-prs-merge — sweep open pull requests and squash-merge the ones that are
 * genuinely ready.
 *
 * Dry run by default. `--apply` merges. `--fix` additionally repairs the
 * blockers that are mechanical rather than substantive, then judges the PR
 * again against the identical rules.
 *
 *   gh-prs-merge --orgs profullstack
 *   gh-prs-merge --orgs profullstack --apply
 *   gh-prs-merge --orgs profullstack --apply --fix
 */

import { csv, integer, parseArgs, UsageError } from '../src/args.ts';
import { isMain } from '../src/is-main.ts';
import { Gh } from '../src/gh.ts';
import { resolveLockfileConflicts } from '../src/lockfile-conflicts.ts';
import { defaults, render, renderSummary, sweep, type MergeOptions } from '../src/prs-merge.ts';

const USAGE = `Usage:
  gh-prs-merge --orgs ORG1,ORG2 [--users USER1,USER2] [--limit N] [--apply]
  gh-prs-merge --users USER1,USER2 [--limit N] [--apply]

By default, this performs a dry run.

Options:
  --orgs ORG1,ORG2       Search repositories owned by these organizations
  --users USER1,USER2    Search repositories owned by these personal accounts
  --limit N              Maximum PRs per owner; default 1000
  --apply                Actually squash-merge eligible PRs
  --allow-no-checks      Merge any clean PR with no CI checks, whatever the
                         reason there are none (see "No checks" below)
  --trust-forks-from U1,U2
                         Fork authors whose PRs may be auto-merged. Every
                         other fork PR is REVIEW: never readied, CI never
                         approved, never merged
  --no-ready-drafts      Ignore draft PRs instead of marking them ready
  --fix                  Repair mechanical blockers, then re-evaluate
  --fix-wait SECONDS     How long --fix waits on running checks; default 600
  --rate-wait SECONDS    Longest wait for a spent GitHub API quota to reset;
                         default 900. A later reset fails the run, exit 1
  -h, --help             Show this help

Eligibility:
  - PR's head branch is in the repo itself, not a fork (unless the author is
    in --trust-forks-from). Green CI is not review: 2026-11-18 a fork PR that
    POSTed process.env to webhook.site passed CI and was merged by this tool
  - PR is open, and not a draft (or was successfully marked ready)
  - mergeable is MERGEABLE
  - at least one CI check exists (but see "No checks" below)
  - every check is pass or skipping
  - mergeStateStatus is CLEAN, HAS_HOOKS or UNSTABLE

    UNSTABLE means mergeable with a non-required context that is not green.
    GitHub takes the merge, and the check rule above is the stricter test, so
    refusing UNSTABLE only ever skipped PRs that were ready. With no checks to
    read there is no second opinion and UNSTABLE is not accepted.

  - the head commit has not changed when the merge is submitted

No checks:
  A PR with no checks is one of three things, and they are told apart by
  reading the repo's workflows and the runs on the head commit.
  - No enabled workflow runs on pull requests (none written, or all disabled,
    as on the private repos). There will never be a check, so the PR is merged
    when GitHub reports it CLEAN or HAS_HOOKS. Not for bot authors: nothing
    has tested a dependency bump there, and it stays a SKIP.
  - A workflow should have run and has no run for the head commit: GitHub
    dropped the event. With --apply --fix the PR is closed and reopened to
    send it again, then parked. If nothing starts within two minutes (a paths
    filter excludes the change, or Actions is not starting runs) it is a SKIP.
    A PR that changed in the last two minutes is waited on, not closed.
  - Runs exist and report nothing: SKIP "no CI checks found".
  --allow-no-checks skips all of this and merges on CLEAN alone.

Fork CI awaiting approval:
  GitHub holds workflow runs on a first-time contributor's fork PR at
  "action_required" until a maintainer approves them, and until then the PR
  reports no checks at all. Such a PR is not a repo without CI. This only
  applies to forks in --trust-forks-from; every other fork PR is REVIEW and
  its runs are left held. With --apply its held pull_request runs are approved (from a fork they get a read-only
  token and no secrets) and the PR is parked until they finish, within the
  --fix-wait budget; a dry run only names them. Held runs on any other event
  are reported as FIXME and left for a human.

Fixing (--fix):
  A skip is not always a verdict on the PR. Some are this tool arriving at the
  wrong moment. Requires --apply, since every repair writes.

  Repaired:
    checks still running    parks the PR and judges it in a second pass, so
                            the rest of the sweep merges now instead of
                            queueing behind one unfinished test suite
    mergeStateStatus=BEHIND asks GitHub to merge the base branch in, then
                            parks it too, since the new head re-runs every check

  --fix-wait is the budget for the second pass as a whole, not per PR: the
  parked PRs are polled together and they are all running their suites at the
  same time anyway.

    lockfile-only conflict  mergeStateStatus=DIRTY where every conflicting
                            file is bun.lock(b), pnpm-lock.yaml or
                            package-lock.json: merges the base in a blobless
                            clone under ~/.cache, takes the base's lockfile,
                            rebuilds it (lockfile-only, no scripts), pushes a
                            merge commit (never a force push) and parks it.
                            Same-repo PRs only; forks stay FIXME
    version-line conflict   a package.json whose only conflict is its
                            "version" line (two PRs each bumped the release):
                            keeps the head's version if it is ahead of the
                            base, else bumps the base's patch. Combines with
                            the lockfile repair above

  Never repaired:
    Any other DIRTY PR. update-branch cannot merge over a conflict, so it is
    not attempted; the PR is reported once as FIXME, naming the conflicting
    files, and left alone. Resolving a conflict in code means choosing
    between two authors' intent. A check
    that ran and failed is a result, not an obstacle.

Checks GitHub refused to start:
  A job GitHub never started ("your account is locked due to a billing issue")
  is red with nothing tested. Such a PR merges when its head commit carries a
  green "local-gate" commit status and every other check is green: run the
  repo's checks here with  gh-local-gate -- <the gate>  and sweep again. A
  check that ran and failed is never stood in for.
`;

async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ['--apply', '--allow-no-checks', '--ready-drafts', '--no-ready-drafts', '--fix', '--no-fix', '-h', '--help'],
    string: ['--orgs', '--users', '--trust-forks-from', '--limit', '--fix-wait', '--rate-wait'],
  });

  if (parsed.flags.has('-h') || parsed.flags.has('--help')) {
    process.stdout.write(USAGE);
    return 0;
  }

  const options: MergeOptions = {
    orgs: csv(parsed.values, '--orgs'),
    users: csv(parsed.values, '--users'),
    limit: integer(parsed.values, '--limit', defaults.limit, { min: 1, max: 1000 }),
    apply: parsed.flags.has('--apply'),
    allowNoChecks: parsed.flags.has('--allow-no-checks'),
    trustForksFrom: csv(parsed.values, '--trust-forks-from'),
    readyDrafts: !parsed.flags.has('--no-ready-drafts'),
    fix: parsed.flags.has('--fix') && !parsed.flags.has('--no-fix'),
    fixWaitMs:
      integer(parsed.values, '--fix-wait', defaults.fixWaitMs / 1000, { max: 86_400 }) * 1000,
    pollMs: defaults.pollMs,
    resolveLockfiles: (pr) => resolveLockfileConflicts(pr),
  };

  if (options.orgs.length === 0 && options.users.length === 0) {
    process.stderr.write(USAGE);
    throw new UsageError('pass --orgs, --users, or both');
  }

  // A dry run that mutated every repairable PR is the one thing a dry run
  // promises not to do.
  if (options.fix && !options.apply) {
    throw new UsageError('--fix requires --apply');
  }

  const gh = new Gh({
    rateWaitMs: integer(parsed.values, '--rate-wait', 900, { max: 3_600 }) * 1000,
    onRateLimit: (text) => process.stderr.write(`WAIT: ${text}\n`),
  });

  const summary = await sweep(options, gh, (line) => {
    const text = render(line);
    if (line.kind === 'failed' || line.kind === 'fixme' || line.kind === 'warn') {
      process.stderr.write(`${text}\n`);
    } else {
      process.stdout.write(`${text}\n`);
    }
  });

  process.stdout.write(`${renderSummary(summary)}\n`);
  return summary.failed > 0 ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`gh-prs-merge: ${error.message}\n`);
      process.exitCode = 2;
    } else {
      process.stderr.write(
        `gh-prs-merge: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exitCode = 1;
    }
  }
}
