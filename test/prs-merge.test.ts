import { describe, expect, it } from 'vitest';
import {
  Gh,
  parseChecks,
  parseMergeAsync,
  parsePullRequest,
  parseRunsAwaitingApproval,
  parsePullRequestUrl,
  triggersOnPullRequest,
  parseRateLimitReset,
  formatWait,
  isRateLimited,
  GhError,
} from '../src/gh.ts';
import type { RunResult } from '../src/exec.ts';
import {
  defaults,
  isRepairable,
  isUntrustedFork,
  isUpdatable,
  nextWakeMs,
  reasonNotMergeable,
  render,
  standIn,
  sweep,
  type Line,
  type MergeOptions,
} from '../src/prs-merge.ts';

const PR_URL = 'https://github.com/acme/repo/pull/1';

interface StubStep {
  mergeable?: string;
  mergeStateStatus?: string;
  isDraft?: boolean;
  state?: string;
  checks?: { name: string; bucket: string; link?: string }[];
}

/**
 * A scripted `gh`.
 *
 * Each PR read and check read advances through `steps`, so a test can say "the
 * first look sees a pending suite, the second sees it green" — which is the
 * behaviour --fix exists for and the one a single-shot stub cannot express.
 */
const stubGhBase = (o: Parameters<typeof stubGh>[0]) => stubGh(o);
function stubGh(options: {
  steps: StubStep[];
  updateBranchFails?: boolean;
  mergeFails?: boolean;
  /** Refuse `pr merge` the way GitHub refuses a PR that is part of a stack. */
  stacked?: boolean;
  /** How many polls the asynchronous merge takes before it reports merged. */
  asyncPolls?: number;
  /** Workflow runs GitHub is holding for maintainer approval on the head. */
  heldRuns?: { id: number; name: string; event: string }[];
  approveFails?: boolean;
  /** Annotation messages on every check run. */
  annotations?: string[];
  /** The PR comes from a fork opened by this login. */
  fork?: string;
  /** Author of a PR whose branch is in the repo itself. */
  author?: string;
  /** `updatedAt` on the PR; left out, the PR is old. */
  updatedAt?: string;
  /**
   * The repo's workflows. Left out, one enabled workflow runs on pull requests
   * and already has a run on the head: CI exists and is simply saying nothing.
   */
  workflows?: { name: string; state?: string; on?: string; path?: string }[];
  /** No run on the head commit came from a pull request event. */
  noPullRuns?: boolean;
  reopenFails?: boolean;
}) {
  const calls: string[] = [];
  let viewIndex = 0;
  let checkIndex = 0;
  let asyncPolls = options.asyncPolls ?? 0;

  const step = (index: number): StubStep =>
    options.steps[Math.min(index, options.steps.length - 1)]!;

  const exec = async (_file: string, args: readonly string[]): Promise<RunResult> => {
    calls.push(args.join(' '));
    const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '' });

    if (args[0] === 'search') {
      return ok(JSON.stringify([{ url: PR_URL, createdAt: '2026-01-01T00:00:00Z' }]));
    }

    if (args[0] === 'pr' && args[1] === 'view') {
      const current = step(viewIndex);
      viewIndex += 1;
      return ok(
        JSON.stringify({
          url: PR_URL,
          title: 'stub pr',
          state: current.state ?? 'OPEN',
          isDraft: current.isDraft ?? false,
          mergeable: current.mergeable ?? 'MERGEABLE',
          mergeStateStatus: current.mergeStateStatus ?? 'CLEAN',
          headRefOid: 'deadbeef',
          isCrossRepository: options.fork !== undefined,
          author: { login: options.fork ?? options.author ?? 'ralyodio' },
          ...(options.updatedAt ? { updatedAt: options.updatedAt } : {}),
        }),
      );
    }

    if (args[0] === 'pr' && args[1] === 'checks') {
      const current = step(checkIndex);
      checkIndex += 1;
      const checks = current.checks ?? [{ name: 'test', bucket: 'pass' }];
      // gh exits non-zero while still printing JSON when anything is pending.
      return {
        code: checks.some((c) => c.bucket !== 'pass') ? 1 : 0,
        stdout: JSON.stringify(checks),
        stderr: '',
      };
    }

    if (args[0] === 'pr' && args[1] === 'update-branch') {
      return options.updateBranchFails
        ? { code: 1, stdout: '', stderr: 'X Cannot update PR branch due to conflicts' }
        : ok('Updated branch');
    }

    if (args[0] === 'pr' && args[1] === 'merge') {
      if (options.stacked) {
        return {
          code: 1,
          stdout: '',
          stderr:
            'GraphQL: This pull request is part of a stack and must be merged ' +
            'using the asynchronous merge REST API. (mergePullRequest)',
        };
      }
      return options.mergeFails
        ? { code: 1, stdout: '', stderr: 'refused' }
        : ok('Merged');
    }

    // The asynchronous merge endpoint: the PUT enqueues, each GET polls.
    if (args[0] === 'api' && args.some((a) => a.includes('merge-async'))) {
      if (asyncPolls > 0) {
        asyncPolls -= 1;
        return ok(JSON.stringify({ status: 'pending', details: { uuid: 'u-1' } }));
      }
      return ok(JSON.stringify({ status: 'merged', details: { sha: 'cafe' } }));
    }

    if (args[0] === 'pr' && args[1] === 'ready') return ok('');

    if (args[0] === 'pr' && args[1] === 'close') return ok('');
    if (args[0] === 'pr' && args[1] === 'reopen') {
      return options.reopenFails ? { code: 1, stdout: '', stderr: 'HTTP 422: cannot reopen' } : ok('');
    }

    const workflows = options.workflows ?? [{ name: 'CI', on: 'on:\n  pull_request:\n' }];
    const pathOf = (w: { name: string; path?: string }) =>
      w.path ?? `.github/workflows/${w.name.toLowerCase()}.yml`;

    if (args[0] === 'api' && args.some((a) => a.includes('/actions/workflows?'))) {
      return ok(
        JSON.stringify({
          workflows: workflows.map((w) => ({
            name: w.name,
            path: pathOf(w),
            state: w.state ?? 'active',
          })),
        }),
      );
    }

    if (args[0] === 'api' && args.some((a) => a.includes('/contents/'))) {
      const wanted = args.find((a) => a.includes('/contents/'))!.split('/contents/')[1];
      const file = workflows.find((w) => pathOf(w) === wanted);
      return file?.on === undefined ? { code: 1, stdout: '', stderr: 'HTTP 404' } : ok(file.on);
    }

    if (args[0] === 'api' && args.some((a) => a.includes('/actions/runs?head_sha='))) {
      const approved = calls.some((c) => c.includes('/approve'));
      const runs = approved ? [] : (options.heldRuns ?? []);
      return ok(
        JSON.stringify({
          workflow_runs: [
            {
              id: 1,
              name: 'already ran',
              event: options.noPullRuns ? 'push' : 'pull_request',
              conclusion: 'success',
            },
            ...runs.map((r) => ({ ...r, conclusion: 'action_required' })),
          ],
        }),
      );
    }

    if (args[0] === 'api' && args.some((a) => /\/check-runs\/\d+\/annotations$/.test(a))) {
      return ok(JSON.stringify((options.annotations ?? []).map((message) => ({ message }))));
    }

    if (args[0] === 'api' && args.some((a) => a.endsWith('/approve'))) {
      return options.approveFails
        ? { code: 1, stdout: '', stderr: 'HTTP 403: Must have admin rights' }
        : ok('{}');
    }

    return ok('');
  };

  return { gh: new Gh({ exec }), calls };
}

/**
 * A scripted `gh` serving several PRs at once.
 *
 * `stubGh` answers for exactly one URL, which cannot express the thing the
 * second pass exists for: whether a PR whose checks are still running holds up
 * the PRs behind it.
 */
function stubFleet(prs: { url: string; createdAt: string; steps: StubStep[] }[]) {
  const calls: string[] = [];
  const cursors = new Map<string, { view: number; check: number }>();

  const find = (args: readonly string[]) => {
    const url = args.find((a) => a.includes('/pull/'));
    const entry = prs.find((p) => p.url === url);
    if (!entry) throw new Error(`stubFleet: no PR for ${String(url)}`);
    const cursor = cursors.get(entry.url) ?? { view: 0, check: 0 };
    cursors.set(entry.url, cursor);
    return { entry, cursor };
  };

  const at = (entry: { steps: StubStep[] }, index: number): StubStep =>
    entry.steps[Math.min(index, entry.steps.length - 1)]!;

  const exec = async (_file: string, args: readonly string[]): Promise<RunResult> => {
    calls.push(args.join(' '));
    const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '' });

    if (args[0] === 'search') {
      return ok(JSON.stringify(prs.map((p) => ({ url: p.url, createdAt: p.createdAt }))));
    }

    if (args[0] === 'pr' && args[1] === 'view') {
      const { entry, cursor } = find(args);
      const current = at(entry, cursor.view);
      cursor.view += 1;
      return ok(
        JSON.stringify({
          url: entry.url,
          title: `stub ${entry.url}`,
          state: current.state ?? 'OPEN',
          isDraft: current.isDraft ?? false,
          mergeable: current.mergeable ?? 'MERGEABLE',
          mergeStateStatus: current.mergeStateStatus ?? 'CLEAN',
          headRefOid: 'deadbeef',
          isCrossRepository: false,
          author: { login: 'ralyodio' },
        }),
      );
    }

    if (args[0] === 'pr' && args[1] === 'checks') {
      const { entry, cursor } = find(args);
      const current = at(entry, cursor.check);
      cursor.check += 1;
      const checks = current.checks ?? [{ name: 'test', bucket: 'pass' }];
      return {
        code: checks.some((c) => c.bucket !== 'pass') ? 1 : 0,
        stdout: JSON.stringify(checks),
        stderr: '',
      };
    }

    if (args[0] === 'pr' && args[1] === 'update-branch') return ok('Updated branch');
    if (args[0] === 'pr' && args[1] === 'merge') return ok('Merged');
    if (args[0] === 'pr' && args[1] === 'ready') return ok('');
    if (args[0] === 'api' && args.some((a) => a.includes('/actions/runs?head_sha='))) {
      return ok(JSON.stringify({ workflow_runs: [] }));
    }

    return ok('');
  };

  return { gh: new Gh({ exec }), calls };
}

const baseOptionsBase = (o: Partial<MergeOptions> = {}): MergeOptions => baseOptions(o);
function baseOptions(overrides: Partial<MergeOptions> = {}): MergeOptions {
  return {
    orgs: ['acme'],
    users: [],
    limit: 10,
    apply: true,
    allowNoChecks: false,
    readyDrafts: true,
    fix: false,
    fixWaitMs: 1_000,
    pollMs: 1,
    ...overrides,
  };
}

async function runSweep(gh: Gh, options: MergeOptions) {
  const lines: Line[] = [];
  const summary = await sweep(options, gh, (line) => lines.push(line));
  return { summary, lines, text: lines.map(render).join('\n') };
}

describe('eligibility rules', () => {
  const pr = {
    url: PR_URL,
    title: 't',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    headRefOid: 'abc',
    isCrossRepository: false,
    authorLogin: 'ralyodio',
  } as const;

  it('never accepts a fork PR from outside the trust list, green or not', () => {
    const fork = { ...pr, isCrossRepository: true, authorLogin: 'stranger' };
    expect(reasonNotMergeable(fork, [{ name: 'test', bucket: 'pass' }], false)).toMatch(
      /external fork PR by stranger; never auto-merged/,
    );
    expect(isUntrustedFork(fork, ['Stranger'])).toBe(false);
    expect(reasonNotMergeable(fork, [{ name: 'test', bucket: 'pass' }], false, ['stranger'])).toBe('');
  });

  it('treats a PR whose origin GitHub did not report as a fork', () => {
    const parsed = parsePullRequest({
      url: 'u', title: 't', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN', headRefOid: 'a',
    });
    expect(parsed.isCrossRepository).toBe(true);
    expect(parsed.authorLogin).toBe('');
  });

  it('accepts an open, clean PR with green checks', () => {
    expect(reasonNotMergeable(pr, [{ name: 'test', bucket: 'pass' }], false)).toBe('');
  });

  it('names the specific blocker', () => {
    expect(reasonNotMergeable({ ...pr, state: 'CLOSED' }, [], false)).toBe('state=CLOSED');
    expect(reasonNotMergeable({ ...pr, isDraft: true }, [], false)).toBe('draft');
    expect(reasonNotMergeable({ ...pr, mergeable: 'CONFLICTING' }, [], false)).toBe(
      'mergeable=CONFLICTING',
    );
    expect(reasonNotMergeable({ ...pr, mergeStateStatus: 'BLOCKED' }, [], true)).toBe(
      'mergeStateStatus=BLOCKED',
    );
    expect(reasonNotMergeable(pr, [], false)).toBe('no CI checks found');
    expect(reasonNotMergeable(pr, [{ name: 'test', bucket: 'fail' }], false)).toBe(
      'checks not green: test=fail',
    );
  });

  it('treats skipping as acceptable but pending as not', () => {
    expect(reasonNotMergeable(pr, [{ name: 'a', bucket: 'skipping' }], false)).toBe('');
    expect(reasonNotMergeable(pr, [{ name: 'a', bucket: 'pending' }], false)).toContain(
      'a=pending',
    );
  });

  it('only calls mechanical blockers repairable', () => {
    expect(isRepairable(pr, [{ name: 'a', bucket: 'pending' }])).toBe(true);
    expect(isRepairable({ ...pr, mergeStateStatus: 'BEHIND' }, [])).toBe(true);
    expect(isRepairable({ ...pr, mergeable: 'CONFLICTING' }, [])).toBe(true);
    // A check that ran and failed is a result, not an obstacle.
    expect(isRepairable(pr, [{ name: 'a', bucket: 'fail' }])).toBe(false);
  });

  it('merges UNSTABLE when the checks it can read are green', () => {
    // UNSTABLE is "mergeable, some non-required context is not green". GitHub
    // takes the merge; demanding CLEAN skipped ready PRs for nothing.
    const unstable = { ...pr, mergeStateStatus: 'UNSTABLE' } as const;
    expect(reasonNotMergeable(unstable, [{ name: 'test', bucket: 'pass' }], false)).toBe('');
    expect(reasonNotMergeable({ ...pr, mergeStateStatus: 'HAS_HOOKS' }, [
      { name: 'test', bucket: 'pass' },
    ], false)).toBe('');

    // But it is only trustworthy because the checks were read. With none to
    // read, nothing corroborates it.
    expect(reasonNotMergeable(unstable, [], true)).toContain('no checks to confirm it');
  });

  it('names the red check rather than the aggregate it explains', () => {
    // Both are unhappy at once; "socket=fail" is the sentence worth printing.
    expect(
      reasonNotMergeable({ ...pr, mergeStateStatus: 'UNSTABLE' }, [
        { name: 'socket', bucket: 'fail' },
      ], false),
    ).toBe('checks not green: socket=fail');
  });

  it('will not ask update-branch to merge over a settled conflict', () => {
    // DIRTY is GitHub having already decided the two sides conflict. The call
    // can only come back "Cannot update PR branch due to conflicts".
    expect(isUpdatable({ ...pr, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })).toBe(false);
    expect(isRepairable({ ...pr, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }, [])).toBe(
      false,
    );
    expect(isUpdatable({ ...pr, mergeStateStatus: 'BEHIND' })).toBe(true);
  });

  it('will not try to update the branch of a PR that is no longer open', () => {
    // Merging deletes the head branch, so update-branch answers "Could not
    // resolve head ref" — alarming output about a PR that is already done.
    expect(isUpdatable({ ...pr, state: 'MERGED', mergeStateStatus: 'UNKNOWN' })).toBe(false);
    expect(isUpdatable({ ...pr, state: 'CLOSED', mergeable: 'CONFLICTING' })).toBe(false);
  });
});

describe('gh response validation', () => {
  it('names the offending field rather than yielding a null string', () => {
    // `jq -r '.mergeable'` printed the four characters "null" here, which is
    // not MERGEABLE, so the PR read as ineligible for a reason nobody wrote.
    expect(() => parsePullRequest({ url: 'u', title: 't', state: 'OPEN', isDraft: false, mergeStateStatus: 'CLEAN', headRefOid: 'a' }))
      .toThrow(/mergeable/);
  });

  it('rejects a bucket it does not know instead of silently passing it', () => {
    expect(() => parseChecks([{ name: 'a', bucket: 'sideways' }])).toThrow(/bucket/);
  });

  it('accepts the documented shapes', () => {
    expect(parseChecks([{ name: 'a', bucket: 'pass' }])).toEqual([
      { name: 'a', bucket: 'pass' },
    ]);
  });

  it('does not wait out mergeability on a PR that is already merged', async () => {
    // A merged PR rests in mergeable=UNKNOWN for good. Retrying it spends the
    // whole budget — seconds per PR — on a verdict that is never coming.
    let views = 0;
    const gh = new Gh({
      exec: async () => {
        views += 1;
        return {
          code: 0,
          stdout: JSON.stringify({
            url: PR_URL,
            title: 'merged already',
            state: 'MERGED',
            isDraft: false,
            mergeable: 'UNKNOWN',
            mergeStateStatus: 'UNKNOWN',
            headRefOid: 'deadbeef',
          }),
          stderr: '',
        };
      },
    });

    const pr = await gh.pullRequest(PR_URL, { delayMs: 0 });
    expect(pr.state).toBe('MERGED');
    expect(views).toBe(1);
  });

  it('reports non-JSON output as such', async () => {
    const gh = new Gh({
      exec: async () => ({ code: 0, stdout: 'gh: not logged in', stderr: '' }),
    });
    await expect(gh.pullRequest(PR_URL, { attempts: 1 })).rejects.toBeInstanceOf(GhError);
  });
});

describe('sweep', () => {
  it('merges an eligible PR, pinned to the head it judged', async () => {
    const { gh, calls } = stubGh({ steps: [{}] });
    const { summary, text } = await runSweep(gh, baseOptions());

    expect(summary.merged).toBe(1);
    expect(text).toContain('MERGED');
    expect(calls.some((c) => c.includes('--match-head-commit deadbeef'))).toBe(true);
    // Protections stay enforced.
    expect(calls.some((c) => c.includes('--admin'))).toBe(false);
  });

  it('merges nothing in a dry run', async () => {
    const { gh, calls } = stubGh({ steps: [{}] });
    const { summary } = await runSweep(gh, baseOptions({ apply: false }));

    expect(summary.ready).toBe(1);
    expect(summary.merged).toBe(0);
    expect(calls.some((c) => c.startsWith('pr merge'))).toBe(false);
  });

  it('skips a conflicting PR untouched when --fix is off', async () => {
    const { gh, calls } = stubGh({
      steps: [{ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }],
    });
    const { summary, text } = await runSweep(gh, baseOptions());

    expect(summary.skipped).toBe(1);
    expect(text).toContain('mergeable=CONFLICTING');
    expect(calls.some((c) => c.startsWith('pr update-branch'))).toBe(false);
  });

  it('leaves a PR merged out from under the sweep alone instead of repairing it', async () => {
    // Someone else merged it between the search and the read. UNKNOWN would
    // otherwise look repairable, and update-branch would ask after a head ref
    // the merge deleted.
    const { gh, calls } = stubGh({
      steps: [{ state: 'MERGED', mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }],
    });
    const { summary, text } = await runSweep(gh, baseOptions({ fix: true }));

    expect(summary.skipped).toBe(1);
    expect(summary.fixed).toBe(0);
    expect(text).toContain('state=MERGED');
    expect(text).not.toContain('FIXING');
    expect(text).not.toContain('FIXME');
    expect(calls.some((c) => c.startsWith('pr update-branch'))).toBe(false);
  });

  it('repairs a BEHIND branch and then merges it', async () => {
    const { gh, calls } = stubGh({
      steps: [{ mergeStateStatus: 'BEHIND' }, { mergeStateStatus: 'CLEAN' }],
    });
    const { summary, text } = await runSweep(gh, baseOptions({ fix: true }));

    expect(text).toContain('FIXING');
    expect(summary.fixed).toBe(1);
    expect(summary.merged).toBe(1);
    expect(calls.some((c) => c.startsWith('pr update-branch'))).toBe(true);
  });

  it('reports a settled conflict once, without asking GitHub to merge over it', async () => {
    const { gh, calls } = stubGh({
      steps: [{ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }],
      updateBranchFails: true,
    });
    const { summary, lines, text } = await runSweep(gh, baseOptions({ fix: true }));

    expect(text).toContain('FIXME');
    expect(text).toContain('mergeable=CONFLICTING');
    expect(text).toContain('needs resolving by hand');
    expect(summary.merged).toBe(0);
    expect(summary.skipped).toBe(1);
    // Repair did not succeed, so it is not counted as one.
    expect(summary.fixed).toBe(0);
    expect(calls.some((c) => c.startsWith('pr merge'))).toBe(false);

    // The wasted round trip is gone, and so is the SKIP line that used to
    // repeat the FIXME immediately underneath it.
    expect(calls.some((c) => c.startsWith('pr update-branch'))).toBe(false);
    expect(lines.filter((l) => l.kind === 'skip')).toHaveLength(0);
  });

  it('resolves a lockfile-only conflict with --fix, then merges once CI is green', async () => {
    const { gh } = stubGh({
      steps: [{ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }, {}],
    });
    const seen: string[] = [];
    const { summary, text } = await runSweep(
      gh,
      baseOptions({
        fix: true,
        resolveLockfiles: async (pr) => {
          seen.push(pr.url);
          return { kind: 'resolved', files: ['bun.lock'] };
        },
      }),
    );

    expect(seen).toEqual([PR_URL]);
    expect(text).toContain('regenerated bun.lock');
    expect(summary.fixed).toBe(1);
    expect(summary.merged).toBe(1);
    expect(summary.skipped).toBe(0);
  });

  it('keeps a code conflict a FIXME and names why the resolver declined', async () => {
    const { gh, calls } = stubGh({
      steps: [{ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }],
    });
    const { summary, text } = await runSweep(
      gh,
      baseOptions({
        fix: true,
        resolveLockfiles: async () => ({
          kind: 'manual',
          reason: 'conflicts outside lockfiles: src/index.ts',
        }),
      }),
    );

    expect(text).toContain('needs resolving by hand (conflicts outside lockfiles: src/index.ts)');
    expect(summary.fixed).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(calls.some((c) => c.startsWith('pr merge'))).toBe(false);
  });

  it('never calls the lockfile resolver without --fix', async () => {
    const { gh } = stubGh({ steps: [{ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }] });
    let called = false;
    await runSweep(
      gh,
      baseOptions({
        resolveLockfiles: async () => {
          called = true;
          return { kind: 'resolved', files: [] };
        },
      }),
    );
    expect(called).toBe(false);
  });

  it('merges a PR GitHub calls UNSTABLE when every check is green', async () => {
    // The false skip this sweep kept producing: MERGEABLE, two green checks,
    // and an aggregate state that only meant a non-required context was not.
    const { gh, calls } = stubGh({
      steps: [
        {
          mergeStateStatus: 'UNSTABLE',
          checks: [
            { name: 'test', bucket: 'pass' },
            { name: 'lint', bucket: 'pass' },
          ],
        },
      ],
    });
    const { summary, text } = await runSweep(gh, baseOptions());

    expect(summary.merged).toBe(1);
    expect(summary.skipped).toBe(0);
    expect(text).not.toContain('mergeStateStatus=UNSTABLE');
    expect(calls.some((c) => c.startsWith('pr merge'))).toBe(true);
  });

  it('waits for a running check, then merges once it goes green', async () => {
    // The false skip that motivated --fix: nothing was wrong with the PR, the
    // sweep simply looked before Socket had reported.
    const { gh } = stubGh({
      steps: [
        { mergeStateStatus: 'UNSTABLE', checks: [{ name: 'socket', bucket: 'pending' }] },
        { mergeStateStatus: 'CLEAN', checks: [{ name: 'socket', bucket: 'pass' }] },
      ],
    });
    const { summary, text } = await runSweep(gh, baseOptions({ fix: true }));

    expect(text).toContain('checks still running');
    expect(summary.merged).toBe(1);
  });

  it('merges the rest of the sweep instead of queueing behind a running suite', async () => {
    // The sweep used to stand in front of the first unfinished PR for the
    // whole of --fix-wait. Every PR after it was ready and waited anyway.
    const slow = 'https://github.com/acme/repo/pull/1';
    const quick = 'https://github.com/acme/repo/pull/2';

    const { gh, calls } = stubFleet([
      {
        url: slow,
        createdAt: '2026-01-01T00:00:00Z',
        steps: [
          { mergeStateStatus: 'UNSTABLE', checks: [{ name: 'test', bucket: 'pending' }] },
          { mergeStateStatus: 'CLEAN', checks: [{ name: 'test', bucket: 'pass' }] },
        ],
      },
      { url: quick, createdAt: '2026-01-02T00:00:00Z', steps: [{}] },
    ]);

    const { summary, text } = await runSweep(gh, baseOptions({ fix: true }));

    expect(summary.merged).toBe(2);
    expect(text).toContain('parked for the second pass');

    const mergeOrder = calls.filter((c) => c.startsWith('pr merge'));
    expect(mergeOrder).toHaveLength(2);
    // The ready PR goes first even though the slow one was swept first.
    expect(mergeOrder[0]).toContain(quick);
    expect(mergeOrder[1]).toContain(slow);
  });

  it('spends --fix-wait on the parked queue as a whole, not per PR', async () => {
    // Two PRs, both stuck pending, one second of budget between them. Serially
    // this was two full waits; the deadline is shared, so it is one.
    const { gh } = stubFleet([
      {
        url: 'https://github.com/acme/repo/pull/1',
        createdAt: '2026-01-01T00:00:00Z',
        steps: [{ mergeStateStatus: 'UNSTABLE', checks: [{ name: 'a', bucket: 'pending' }] }],
      },
      {
        url: 'https://github.com/acme/repo/pull/2',
        createdAt: '2026-01-02T00:00:00Z',
        steps: [{ mergeStateStatus: 'UNSTABLE', checks: [{ name: 'b', bucket: 'pending' }] }],
      },
    ]);

    const started = Date.now();
    const { summary, text } = await runSweep(
      gh,
      baseOptions({ fix: true, fixWaitMs: 60, pollMs: 10 }),
    );

    expect(Date.now() - started).toBeLessThan(500);
    expect(summary.skipped).toBe(2);
    expect(text).toContain('checks still running after');
  });

  it('gives up waiting at --fix-wait rather than hanging', async () => {
    const { gh } = stubGh({
      steps: [{ mergeStateStatus: 'UNSTABLE', checks: [{ name: 'x', bucket: 'pending' }] }],
    });
    const { summary } = await runSweep(gh, baseOptions({ fix: true, fixWaitMs: 0, pollMs: 1 }));

    expect(summary.merged).toBe(0);
    expect(summary.skipped).toBe(1);
  });

  it('counts a refused merge as failed, not skipped', async () => {
    const { gh } = stubGh({ steps: [{}], mergeFails: true });
    const { summary } = await runSweep(gh, baseOptions());

    expect(summary.failed).toBe(1);
    expect(summary.merged).toBe(0);
  });

  it('merges a stacked PR through the asynchronous merge endpoint', async () => {
    const { gh, calls } = stubGh({ steps: [{}], stacked: true });
    const { summary } = await runSweep(gh, baseOptions());

    expect(summary.merged).toBe(1);
    expect(summary.failed).toBe(0);
    expect(calls.some((c) => c.includes('merge-async'))).toBe(true);
  });

  it('pins the head commit on the asynchronous merge too', async () => {
    const { gh, calls } = stubGh({ steps: [{}], stacked: true });
    await runSweep(gh, baseOptions());

    const put = calls.find((c) => c.startsWith('api --method PUT'));
    expect(put).toContain('sha=deadbeef');
    expect(put).toContain('merge_method=squash');
    // Still no admin override on this path.
    expect(calls.some((c) => c.includes('--admin'))).toBe(false);
  });

  it('marks a draft ready, then judges it normally', async () => {
    const { gh, calls } = stubGh({ steps: [{ isDraft: true }, { isDraft: false }] });
    const { summary } = await runSweep(gh, baseOptions());

    expect(calls.some((c) => c.startsWith('pr ready'))).toBe(true);
    expect(summary.readied).toBe(1);
    expect(summary.merged).toBe(1);
  });

  it('reports a draft without touching it in a dry run', async () => {
    const { gh, calls } = stubGh({ steps: [{ isDraft: true }] });
    const { summary, text } = await runSweep(gh, baseOptions({ apply: false }));

    expect(text).toContain('WOULD-READY');
    expect(calls.some((c) => c.startsWith('pr ready'))).toBe(false);
    expect(summary.skipped).toBe(1);
  });

  it('carries on when one scope is inaccessible', async () => {
    const gh = new Gh({
      exec: async (_f, args) =>
        args[0] === 'search'
          ? { code: 1, stdout: '', stderr: 'not found' }
          : { code: 0, stdout: '[]', stderr: '' },
    });
    const { summary, text } = await runSweep(gh, baseOptions({ orgs: ['nope'] }));

    expect(text).toContain('skipped inaccessible or invalid scope');
    expect(summary.failed).toBe(0);
  });
});

describe('rate limit', () => {
  const LIMITED = 'GraphQL: API rate limit already exceeded for user ID 27381.';

  /** `gh search` refused `failures` times, then answers; rate_limit says reset in `resetInS`. */
  function limitedGh(failures: number, resetInS: number, rateWaitMs: number) {
    const calls: string[] = [];
    const waits: number[] = [];
    const notices: string[] = [];
    const gh = new Gh({
      rateWaitMs,
      sleep: async (ms) => {
        waits.push(ms);
      },
      onRateLimit: (text) => notices.push(text),
      exec: async (_f, args) => {
        calls.push(args.join(' '));
        if (args[0] === 'api' && args[1] === 'rate_limit') {
          const reset = Math.floor(Date.now() / 1000) + resetInS;
          return {
            code: 0,
            stdout: JSON.stringify({
              resources: {
                core: { remaining: 4000, reset: reset + 900 },
                graphql: { remaining: 0, reset },
              },
            }),
            stderr: '',
          };
        }
        if (args[0] === 'search') {
          if (failures > 0) {
            failures -= 1;
            return { code: 1, stdout: '', stderr: LIMITED };
          }
          return { code: 0, stdout: '[]', stderr: '' };
        }
        return { code: 0, stdout: '[]', stderr: '' };
      },
    });
    return { gh, calls, waits, notices };
  }

  it('recognises primary and secondary refusals, and nothing else', () => {
    expect(isRateLimited(LIMITED)).toBe(true);
    expect(isRateLimited('HTTP 403: API rate limit exceeded for user ID 1.')).toBe(true);
    expect(isRateLimited('You have exceeded a secondary rate limit.')).toBe(true);
    expect(isRateLimited('Could not resolve to an Organization')).toBe(false);
  });

  it('takes the reset of the bucket that ran dry, not one with quota left', () => {
    const now = 1_000_000_000_000;
    const reset = parseRateLimitReset(
      {
        resources: {
          core: { remaining: 10, reset: now / 1000 + 3000 },
          graphql: { remaining: 0, reset: now / 1000 + 120 },
        },
      },
      now,
    );
    expect(reset?.getTime()).toBe(now + 120_000);
    expect(parseRateLimitReset(undefined, now)).toBeUndefined();
    expect(
      parseRateLimitReset({ resources: { core: { remaining: 4747, reset: now / 1000 + 60 } } }, now),
    ).toBeUndefined();
  });

  it('formats short waits in seconds, not a rounded-up "2m"', () => {
    expect(formatWait(65_000)).toBe('65s');
    expect(formatWait(200)).toBe('1s');
    expect(formatWait(5 * 60_000 + 1)).toBe('6m');
  });

  /** Every bucket has quota: refused `failures` times with a secondary-limit message. */
  function secondaryGh(failures: number, rateWaitMs: number) {
    const waits: number[] = [];
    const notices: string[] = [];
    const gh = new Gh({
      rateWaitMs,
      sleep: async (ms) => {
        waits.push(ms);
      },
      onRateLimit: (text) => notices.push(text),
      exec: async (_f, args) => {
        if (args[0] === 'api' && args[1] === 'rate_limit') {
          const reset = Math.floor(Date.now() / 1000) + 600;
          return {
            code: 0,
            stdout: JSON.stringify({
              resources: { core: { remaining: 4747, reset }, graphql: { remaining: 3758, reset } },
            }),
            stderr: '',
          };
        }
        if (args[0] === 'search' && failures > 0) {
          failures -= 1;
          return { code: 1, stdout: '', stderr: 'You have exceeded a secondary rate limit.' };
        }
        return { code: 0, stdout: '[]', stderr: '' };
      },
    });
    return { gh, waits, notices };
  }

  it('backs off a secondary limit exponentially instead of every 65 s', async () => {
    const { gh, waits, notices } = secondaryGh(3, 15 * 60_000);
    const { summary } = await runSweep(gh, baseOptions());

    expect(waits).toEqual([60_000, 120_000, 240_000]);
    expect(notices[0]).toContain('secondary rate limit');
    expect(notices[0]).not.toContain('exhausted');
    expect(summary.failed).toBe(0);
  });

  it('gives up on a secondary limit once the back-off outgrows the budget', async () => {
    const { gh, waits } = secondaryGh(99, 15 * 60_000);
    const { summary, text } = await runSweep(gh, baseOptions({ orgs: ['acme'], users: [] }));

    // 1 + 2 + 4 + 8 = 15 minutes; the 16 m step is past the budget.
    expect(waits).toEqual([60_000, 120_000, 240_000, 480_000]);
    expect(text).toContain('FAILED org:acme — GitHub secondary rate limit still refusing');
    expect(summary.failed).toBe(1);
  });

  it('waits out a reset inside the budget, then sweeps', async () => {
    const { gh, waits, notices } = limitedGh(1, 60, 15 * 60_000);
    const { summary, text } = await runSweep(gh, baseOptions());

    expect(waits).toHaveLength(1);
    expect(notices[0]).toContain('waiting until it resets');
    expect(text).not.toContain('FAILED');
    expect(summary.failed).toBe(0);
  });

  it('fails the run, not just warns, when the reset is past the budget', async () => {
    const { gh, waits } = limitedGh(99, 45 * 60, 15 * 60_000);
    const { summary, text } = await runSweep(
      gh,
      baseOptions({ orgs: ['acme', 'other'], users: ['someone'] }),
    );

    expect(waits).toHaveLength(0);
    expect(text).toContain('FAILED org:acme — GitHub API rate limit exhausted');
    expect(text).not.toContain('skipped inaccessible');
    expect(summary.failed).toBe(3);
  });
});

describe('defaults', () => {
  it('waits ten minutes and polls every twenty seconds', () => {
    expect(defaults.fixWaitMs).toBe(600_000);
    expect(defaults.pollMs).toBe(20_000);
  });
});

describe('asynchronous merge', () => {
  const PR = 'https://github.com/acme/repo/pull/7';

  /** A `gh` that refuses the mutation, then answers the REST endpoint. */
  function stubAsync(replies: string[], { refuse = true } = {}) {
    const calls: string[] = [];
    let index = 0;

    const exec = async (_f: string, args: readonly string[]): Promise<RunResult> => {
      calls.push(args.join(' '));

      if (args[0] === 'pr' && args[1] === 'merge') {
        return refuse
          ? {
              code: 1,
              stdout: '',
              stderr: 'must be merged using the asynchronous merge REST API. (mergePullRequest)',
            }
          : { code: 0, stdout: 'Merged', stderr: '' };
      }

      const reply = replies[Math.min(index, replies.length - 1)]!;
      index += 1;
      return { code: 0, stdout: reply, stderr: '' };
    };

    return { gh: new Gh({ exec }), calls };
  }

  it('polls the uuid until the merge settles', async () => {
    const { gh, calls } = stubAsync([
      JSON.stringify({ status: 'pending', details: { uuid: 'u-1' } }),
      JSON.stringify({ status: 'pending', details: { uuid: 'u-1' } }),
      JSON.stringify({ status: 'merged', details: { sha: 'cafe' } }),
    ]);

    const result = await gh.squashMerge(PR, 'deadbeef', { pollMs: 1 });

    expect(result.code).toBe(0);
    expect(calls.filter((c) => c.startsWith('api repos/acme/repo/pulls/7/merge-async/u-1')))
      .toHaveLength(2);
  });

  it('treats enqueued as merged, because a merge queue owns it from there', async () => {
    const { gh } = stubAsync([JSON.stringify({ status: 'enqueued', details: { uuid: 'u-1' } })]);
    const result = await gh.squashMerge(PR, 'deadbeef', { pollMs: 1 });

    expect(result.code).toBe(0);
  });

  it('reports a failed asynchronous merge with the reason GitHub gave', async () => {
    const { gh } = stubAsync([
      JSON.stringify({ status: 'failed', details: { message: 'head moved' } }),
    ]);
    const result = await gh.squashMerge(PR, 'deadbeef', { pollMs: 1 });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('head moved');
  });

  it('gives up rather than polling forever', async () => {
    const { gh } = stubAsync([JSON.stringify({ status: 'pending', details: { uuid: 'u-1' } })]);
    const result = await gh.squashMerge(PR, 'deadbeef', { pollMs: 1, attempts: 3 });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('never settled');
  });

  it('does not reach for the endpoint when the refusal is a different one', async () => {
    const calls: string[] = [];
    const gh = new Gh({
      exec: async (_f, args) => {
        calls.push(args.join(' '));
        return { code: 1, stdout: '', stderr: 'Pull request is not mergeable' };
      },
    });

    const result = await gh.squashMerge(PR, 'deadbeef', { pollMs: 1 });

    expect(result.code).toBe(1);
    expect(calls.some((c) => c.includes('merge-async'))).toBe(false);
  });

  it('never merges twice when the mutation already worked', async () => {
    const { gh, calls } = stubAsync([], { refuse: false });
    const result = await gh.squashMerge(PR, 'deadbeef', { pollMs: 1 });

    expect(result.code).toBe(0);
    expect(calls.some((c) => c.includes('merge-async'))).toBe(false);
  });
});

describe('parsePullRequestUrl', () => {
  it('reads owner, repo and number', () => {
    expect(parsePullRequestUrl('https://github.com/acme/repo/pull/7')).toEqual({
      slug: 'acme/repo',
      number: '7',
    });
  });

  it('returns nothing for something that is not a PR url', () => {
    expect(parsePullRequestUrl('https://example.com/acme/repo')).toBeUndefined();
  });
});

describe('parseMergeAsync', () => {
  it('lifts status, uuid and message out of the reply', () => {
    expect(
      parseMergeAsync(JSON.stringify({ status: 'failed', details: { message: 'no' } })),
    ).toEqual({ status: 'failed', uuid: undefined, message: 'no' });
  });

  it('returns nothing rather than inventing a status', () => {
    expect(parseMergeAsync('not json')).toBeUndefined();
  });
});

describe('untrusted fork PRs', () => {
  it('reports for review and never readies, approves CI on, or merges them', async () => {
    const { gh, calls } = stubGh({
      fork: 'chsarmento',
      heldRuns: [{ id: 41, name: 'CI', event: 'pull_request' }],
      steps: [{ checks: [{ name: 'test', bucket: 'pass' }] }],
    });
    const out: Line[] = [];
    const summary = await sweep(baseOptions(), gh, (l) => out.push(l));

    expect(calls.some((c) => c.endsWith('/approve'))).toBe(false);
    expect(calls.some((c) => c.startsWith('pr merge'))).toBe(false);
    expect(calls.some((c) => c.startsWith('pr checks'))).toBe(false);
    expect(render(out.find((l) => l.kind === 'review')!)).toMatch(
      /^REVIEW .* external fork PR by chsarmento; never auto-merged/,
    );
    expect(summary).toMatchObject({ merged: 0, skipped: 1 });
  });
});

describe('fork CI held for maintainer approval', () => {
  const lines = () => {
    const out: Line[] = [];
    return { out, emit: (line: Line) => out.push(line) };
  };
  const held = [
    { id: 41, name: 'CI', event: 'pull_request' },
    { id: 42, name: 'scan', event: 'pull_request' },
  ];
  // Fork CI is only ever approved for a fork author on the trust list.
  const stubGh = (o: Parameters<typeof stubGhBase>[0]) => stubGhBase({ fork: 'friend', ...o });
  const baseOptions = (o: Partial<MergeOptions> = {}) =>
    baseOptionsBase({ trustForksFrom: ['friend'], ...o });

  it('keeps only runs concluded action_required', () => {
    expect(
      parseRunsAwaitingApproval({
        workflow_runs: [
          { id: 1, name: 'CI', event: 'pull_request', conclusion: 'action_required' },
          { id: 2, name: 'CI', event: 'push', conclusion: 'success' },
          { id: 3, name: 'CI', event: 'pull_request', conclusion: null },
        ],
      }),
    ).toEqual([{ id: 1, name: 'CI', event: 'pull_request' }]);
  });

  it('refuses a response with no workflow_runs rather than reading it as none', () => {
    expect(() => parseRunsAwaitingApproval({ message: 'Not Found' })).toThrow(GhError);
  });

  it('approves the runs, waits for their checks, then merges', async () => {
    const { gh, calls } = stubGh({
      heldRuns: held,
      steps: [
        { checks: [], mergeStateStatus: 'UNSTABLE' },
        { checks: [], mergeStateStatus: 'UNSTABLE' },
        { checks: [{ name: 'lint', bucket: 'pending' }] },
        { checks: [{ name: 'lint', bucket: 'pass' }] },
      ],
    });
    const { out, emit } = lines();
    const summary = await sweep(baseOptions(), gh, emit);

    expect(calls.filter((c) => c.endsWith('/approve'))).toEqual([
      'api --method POST repos/acme/repo/actions/runs/41/approve',
      'api --method POST repos/acme/repo/actions/runs/42/approve',
    ]);
    expect(out.some((l) => l.kind === 'fixing' && /approved fork CI/.test(l.text))).toBe(true);
    expect(summary).toMatchObject({ merged: 1, fixed: 1, skipped: 0 });
  });

  it('only reports in a dry run', async () => {
    const { gh, calls } = stubGh({ heldRuns: held, steps: [{ checks: [] }] });
    const { out, emit } = lines();
    const summary = await sweep(baseOptions({ apply: false }), gh, emit);

    expect(calls.some((c) => c.endsWith('/approve'))).toBe(false);
    expect(render(out.find((l) => l.kind === 'skip')!)).toMatch(
      /fork CI awaiting maintainer approval \(CI, scan\)/,
    );
    expect(summary.skipped).toBe(1);
  });

  it('leaves non-pull_request runs to a human', async () => {
    const { gh, calls } = stubGh({
      heldRuns: [{ id: 7, name: 'deploy', event: 'pull_request_target' }],
      steps: [{ checks: [] }],
    });
    const { out, emit } = lines();
    const summary = await sweep(baseOptions(), gh, emit);

    expect(calls.some((c) => c.endsWith('/approve'))).toBe(false);
    expect(out.some((l) => l.kind === 'fixme' && /approve it by hand/.test(l.text))).toBe(true);
    expect(summary).toMatchObject({ merged: 0, skipped: 1 });
  });

  it('reports a refused approval instead of waiting on it', async () => {
    const { gh } = stubGh({ heldRuns: held, approveFails: true, steps: [{ checks: [] }] });
    const { out, emit } = lines();
    const summary = await sweep(baseOptions(), gh, emit);

    expect(out.some((l) => l.kind === 'fixme' && /Must have admin rights/.test(l.text))).toBe(true);
    expect(summary).toMatchObject({ merged: 0, skipped: 1 });
  });

  it('still skips a PR in a repo with no CI at all', async () => {
    const { gh } = stubGh({ steps: [{ checks: [] }] });
    const { out, emit } = lines();
    await sweep(baseOptions(), gh, emit);

    expect(out.find((l) => l.kind === 'skip')).toMatchObject({ reason: 'no CI checks found' });
  });
});

describe('a PR with no checks at all', () => {
  const lines = () => {
    const out: Line[] = [];
    return { out, emit: (l: Line) => out.push(l) };
  };
  const applyFix = (over: Partial<MergeOptions> = {}) =>
    baseOptions({ apply: true, fix: true, fixWaitMs: 200, pollMs: 5, ...over });
  const DISABLED = [
    { name: 'CI', state: 'disabled_manually', on: 'on:\n  pull_request:\n' },
    { name: 'Invoice', on: 'on:\n  issue_comment:\n    types: [created]\n' },
  ];

  it('merges when no enabled workflow runs on pull requests', async () => {
    const { gh, calls } = stubGh({ workflows: DISABLED, steps: [{ checks: [] }] });
    const { out, emit } = lines();
    const summary = await sweep(applyFix(), gh, emit);

    expect(summary).toMatchObject({ ready: 1, merged: 1, skipped: 0 });
    expect(out.map(render).join('\n')).toContain('no CI runs on pull requests in this repo');
    expect(calls.some((c) => c.startsWith('pr close'))).toBe(false);
  });

  it('merges a repo with no workflows at all', async () => {
    const { gh } = stubGh({ workflows: [], steps: [{ checks: [] }] });
    const summary = await sweep(applyFix(), gh, () => {});
    expect(summary).toMatchObject({ merged: 1 });
  });

  it('only names it in a dry run', async () => {
    const { gh, calls } = stubGh({ workflows: DISABLED, steps: [{ checks: [] }] });
    const summary = await sweep(baseOptions({ apply: false }), gh, () => {});
    expect(summary).toMatchObject({ ready: 1, merged: 0 });
    expect(calls.some((c) => c.startsWith('pr merge'))).toBe(false);
  });

  it('still needs GitHub to call it clean', async () => {
    for (const mergeStateStatus of ['UNSTABLE', 'BLOCKED']) {
      const { gh } = stubGh({ workflows: DISABLED, steps: [{ checks: [], mergeStateStatus }] });
      const summary = await sweep(baseOptions({ apply: true }), gh, () => {});
      expect(summary).toMatchObject({ merged: 0, skipped: 1 });
    }
  });

  it('does not merge a bot PR nothing has tested', async () => {
    const { gh } = stubGh({ workflows: DISABLED, author: 'app/dependabot', steps: [{ checks: [] }] });
    const { out, emit } = lines();
    const summary = await sweep(applyFix(), gh, emit);

    expect(summary).toMatchObject({ merged: 0, skipped: 1 });
    expect(out.find((l) => l.kind === 'skip')).toMatchObject({
      reason: expect.stringContaining('the author is a bot (app/dependabot)'),
    });
  });

  it('never applies to a fork', async () => {
    const { gh, calls } = stubGh({ workflows: DISABLED, fork: 'stranger', steps: [{ checks: [] }] });
    const summary = await sweep(applyFix(), gh, () => {});
    expect(summary).toMatchObject({ merged: 0, skipped: 1 });
    expect(calls.some((c) => c.includes('/actions/workflows'))).toBe(false);
  });

  it('treats a workflow it cannot read as one that runs on pull requests', async () => {
    const { gh } = stubGh({ workflows: [{ name: 'CI' }], steps: [{ checks: [] }] });
    const { out, emit } = lines();
    const summary = await sweep(baseOptions({ apply: true }), gh, emit);
    expect(summary).toMatchObject({ merged: 0, skipped: 1 });
    expect(out.find((l) => l.kind === 'skip')).toMatchObject({ reason: 'no CI checks found' });
  });

  it('reopens a PR whose CI never started, then merges on green', async () => {
    const { gh, calls } = stubGh({
      noPullRuns: true,
      steps: [{ checks: [] }, { checks: [{ name: 'test', bucket: 'pass' }] }],
    });
    const { out, emit } = lines();
    const summary = await sweep(applyFix(), gh, emit);

    const closed = calls.findIndex((c) => c.startsWith('pr close'));
    expect(closed).toBeGreaterThan(-1);
    expect(calls.findIndex((c) => c.startsWith('pr reopen'))).toBeGreaterThan(closed);
    expect(out.some((l) => l.kind === 'fixing' && /closed and reopened/.test(l.text))).toBe(true);
    expect(summary).toMatchObject({ fixed: 1, merged: 1, skipped: 0 });
  });

  it('reports a conflicted PR with no checks as a conflict, not as CI that never started', async () => {
    // No merge ref, so GitHub starts no pull_request run; reopening cannot help.
    const { gh, calls } = stubGh({
      noPullRuns: true,
      steps: [{ checks: [], mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }],
    });
    const { out, emit } = lines();
    const summary = await sweep(applyFix(), gh, emit);

    expect(calls.some((c) => c.startsWith('pr close'))).toBe(false);
    expect(out.some((l) => 'reason' in l && /never started/.test(String(l.reason)))).toBe(false);
    expect(out.find((l) => l.kind === 'fixme')).toMatchObject({
      text: expect.stringContaining('conflicts with its base'),
    });
    expect(summary).toMatchObject({ merged: 0, fixed: 0, skipped: 1 });
  });

  it('gives up when the reopened PR still starts nothing', async () => {
    const { gh } = stubGh({ noPullRuns: true, steps: [{ checks: [] }] });
    const { out, emit } = lines();
    const summary = await sweep(applyFix(), gh, emit);

    expect(summary).toMatchObject({ merged: 0, skipped: 1 });
    expect(out.find((l) => l.kind === 'skip')).toMatchObject({
      reason: expect.stringContaining('CI never started on this commit (CI should run'),
    });
  });

  it('does not close anything without --apply --fix', async () => {
    for (const over of [{ apply: false }, { apply: false, fix: true }, {}]) {
      const { gh, calls } = stubGh({ noPullRuns: true, steps: [{ checks: [] }] });
      const { out, emit } = lines();
      const summary = await sweep(baseOptions(over), gh, emit);

      expect(calls.some((c) => c.startsWith('pr close'))).toBe(false);
      expect(summary).toMatchObject({ merged: 0, skipped: 1 });
      expect(out.find((l) => l.kind === 'skip')).toMatchObject({
        reason: expect.stringContaining('--apply --fix closes and reopens'),
      });
    }
  });

  it('waits on a PR that changed a moment ago instead of closing it', async () => {
    const { gh, calls } = stubGh({
      noPullRuns: true,
      updatedAt: new Date().toISOString(),
      steps: [{ checks: [] }, { checks: [{ name: 'test', bucket: 'pass' }] }],
    });
    const summary = await sweep(applyFix(), gh, () => {});

    expect(calls.some((c) => c.startsWith('pr close'))).toBe(false);
    expect(summary).toMatchObject({ merged: 1 });
  });

  it('shouts when the reopen is refused', async () => {
    const { gh } = stubGh({ noPullRuns: true, reopenFails: true, steps: [{ checks: [] }] });
    const { out, emit } = lines();
    const summary = await sweep(applyFix(), gh, emit);

    expect(summary).toMatchObject({ merged: 0, skipped: 1 });
    expect(out.some((l) => l.kind === 'fixme' && /IT IS NOW CLOSED/.test(l.text))).toBe(true);
  });

  it('polls at the poll interval once a give-up time is behind it', () => {
    const now = 1_000_000;
    expect(nextWakeMs([{ giveUpAt: now - 5_000 }], 20_000, 300_000, now)).toBe(20_000);
    expect(nextWakeMs([{ giveUpAt: now + 3_000 }], 20_000, 300_000, now)).toBe(3_000);
    expect(nextWakeMs([{}], 20_000, 300_000, now)).toBe(20_000);
    expect(nextWakeMs([{}], 20_000, 4_000, now)).toBe(4_000);
  });

  it('reads only the on: block of a workflow', () => {
    expect(triggersOnPullRequest('name: CI\non:\n  pull_request:\n  push:\njobs:\n')).toBe(true);
    expect(triggersOnPullRequest('on: [push, pull_request]\njobs: {}\n')).toBe(true);
    expect(triggersOnPullRequest('on: pull_request_target\n')).toBe(true);
    expect(triggersOnPullRequest('"on":\n  pull_request:\n    branches: [main]\n')).toBe(true);
    expect(triggersOnPullRequest('on:\n  push:\n  # pull_request:\njobs:\n')).toBe(false);
    expect(
      triggersOnPullRequest(
        'on:\n  issue_comment:\n\njobs:\n  a:\n    if: github.event.issue.pull_request\n',
      ),
    ).toBe(false);
    expect(triggersOnPullRequest('on:\n  pull_request_review:\n')).toBe(false);
    expect(triggersOnPullRequest('jobs: {}\n')).toBe(true);
  });
});

describe('checks GitHub never started', () => {
  const JOB = 'https://github.com/acme/repo/actions/runs/39262578125/job/118093807961';
  const BILLING =
    "The job was not started because recent account payments have failed or your " +
    "spending limit needs to be increased. Please check the 'Billing & plans' section in your settings";

  const run = async (annotations: string[]) => {
    const { gh, calls } = stubGh({
      steps: [{ mergeStateStatus: 'UNSTABLE', checks: [{ name: 'test', bucket: 'fail', link: JOB }] }],
      annotations,
    });
    const lines: Line[] = [];
    const summary = await sweep(baseOptions({ apply: true }), gh, (l) => lines.push(l));
    return { summary, calls, text: lines.map(render).join('\n') };
  };

  it('says the job was refused, not that the test failed', async () => {
    const { summary, calls, text } = await run([
      '"The ubuntu-latest label will migrate to Ubuntu 26 beginning October 19, 2026."',
      BILLING,
    ]);
    expect(summary.merged).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(calls).toContain('api repos/acme/repo/check-runs/118093807961/annotations');
    expect(text).toContain('checks not green: test=fail — GitHub never started test');
    expect(text).toContain('recent account payments have failed');
    expect(text).toContain('not the code');
  });

  describe('with a gate run on our own box', () => {
    const GATE = { name: 'local-gate', bucket: 'pass' as const };
    const SCAN = 'https://github.com/acme/repo/actions/runs/39262578126/job/118093807962';
    const sweepWith = async (
      checks: { name: string; bucket: string; link?: string }[],
      annotations: string[] = [BILLING],
    ) => {
      const { gh, calls } = stubGh({
        steps: [{ mergeStateStatus: 'UNSTABLE', checks }],
        annotations,
      });
      const lines: Line[] = [];
      const summary = await sweep(baseOptions({ apply: true }), gh, (l) => lines.push(l));
      return { summary, calls, text: lines.map(render).join('\n') };
    };

    it('merges when every refused check has a green local gate beside it', async () => {
      const { summary, calls, text } = await sweepWith([
        { name: 'test', bucket: 'fail', link: JOB },
        { name: 'scan', bucket: 'fail', link: SCAN },
        GATE,
      ]);
      expect(summary.merged).toBe(1);
      expect(summary.skipped).toBe(0);
      expect(text).toContain(
        'READY https://github.com/acme/repo/pull/1 — 1 checks green, the local-gate among them; GitHub never started test, scan',
      );
      expect(text).toContain('MERGED');
      expect(calls.some((c) => c.startsWith('pr merge'))).toBe(true);
    });

    it('does not let the gate stand in for a check that ran and failed', async () => {
      // The annotation is a real failure's, so nothing was refused.
      const { summary, text } = await sweepWith(
        [{ name: 'test', bucket: 'fail', link: JOB }, GATE],
        ['Process completed with exit code 1.'],
      );
      expect(summary.merged).toBe(0);
      expect(text).toContain('checks not green: test=fail');
      expect(text).not.toContain('never started');
    });

    it('needs the gate to be green, and to be there', async () => {
      const red = await sweepWith([
        { name: 'test', bucket: 'fail', link: JOB },
        { name: 'local-gate', bucket: 'fail' },
      ]);
      expect(red.summary.merged).toBe(0);
      const none = await sweepWith([{ name: 'test', bucket: 'fail', link: JOB }]);
      expect(none.summary.merged).toBe(0);
      expect(none.text).toContain('posts a green "local-gate" status on this commit');
    });

    it('leaves a PR with a pending check beside the refused one where it was', () => {
      const refused = [{ name: 'test', bucket: 'fail' as const }];
      expect(standIn([...refused, GATE], ['test'])).toEqual([GATE]);
      expect(standIn([...refused, GATE, { name: 'build', bucket: 'pending' }], ['test'])).toBeNull();
      expect(standIn([...refused, GATE, { name: 'lint', bucket: 'fail' }], ['test'])).toBeNull();
      expect(standIn([...refused, GATE], [])).toBeNull();
      expect(standIn(refused, ['test'])).toBeNull();
    });

    it('still refuses a draft', async () => {
      const { gh } = stubGh({
        steps: [
          {
            isDraft: true,
            mergeStateStatus: 'UNSTABLE',
            checks: [{ name: 'test', bucket: 'fail', link: JOB }, GATE],
          },
        ],
        annotations: [BILLING],
      });
      const lines: Line[] = [];
      const summary = await sweep(
        baseOptions({ apply: true, readyDrafts: false }),
        gh,
        (l) => lines.push(l),
      );
      expect(summary.merged).toBe(0);
    });
  });

  it('leaves a real failure as a plain failure', async () => {
    const { text } = await run(['Process completed with exit code 1.']);
    expect(text).toContain('checks not green: test=fail — stub pr');
    expect(text).not.toContain('never started');
  });

  it('reads the job link from gh pr checks', () => {
    expect(parseChecks([{ name: 'test', bucket: 'fail', link: JOB }])).toEqual([
      { name: 'test', bucket: 'fail', link: JOB },
    ]);
    expect(parseChecks([{ name: 'test', bucket: 'pass', link: '' }])).toEqual([
      { name: 'test', bucket: 'pass' },
    ]);
  });
});
