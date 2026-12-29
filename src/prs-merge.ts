import { Gh, RateLimitError, type Check, type MergeState, type PullRequest, type WorkflowRun } from './gh.ts';
import { sleep } from './exec.ts';
import type { LockfileResolver } from './lockfile-conflicts.ts';

export interface MergeOptions {
  orgs: string[];
  users: string[];
  limit: number;
  apply: boolean;
  allowNoChecks: boolean;
  /**
   * Fork authors whose PRs may be auto-merged. Everyone else's fork PR is
   * reported for human review and never merged, nor has its CI approved.
   */
  trustForksFrom?: string[];
  readyDrafts: boolean;
  fix: boolean;
  fixWaitMs: number;
  /** Poll interval while waiting on running checks. Shortened by tests. */
  pollMs: number;
  /**
   * With --fix, rebuilds a DIRTY PR whose only conflicts are lockfiles. Left
   * out (as in tests), every DIRTY PR is a FIXME.
   */
  resolveLockfiles?: LockfileResolver;
}

export interface Summary {
  ready: number;
  readied: number;
  fixed: number;
  merged: number;
  skipped: number;
  failed: number;
}

export type Line =
  | { kind: 'mode'; text: string }
  | {
    kind: 'ready';
    url: string;
    title: string;
    checks: number;
    noCi?: boolean;
    /** Checks GitHub refused to start, stood in for by a green {@link LOCAL_GATE}. */
    localGate?: string[];
  }
  | { kind: 'merged'; url: string }
  | { kind: 'readied'; url: string; title: string }
  | { kind: 'would-ready'; url: string; title: string }
  | { kind: 'fixing'; url: string; text: string }
  | { kind: 'waiting'; parked: number; secondsLeft: number }
  | { kind: 'fixme'; url: string; text: string; title: string }
  | { kind: 'skip'; url: string; reason: string; title: string }
  | { kind: 'review'; url: string; author: string; title: string }
  | { kind: 'failed'; url: string; reason: string }
  | { kind: 'warn'; text: string };

export const defaults = {
  limit: 1000,
  fixWaitMs: 600_000,
  pollMs: 20_000,
} as const;

/**
 * How long a workflow run may take to appear after the event that starts it.
 * Runs show up within seconds; two minutes is the point past which silence
 * means nothing is coming, not that it is slow.
 */
export const CI_START_WAIT_MS = 120_000;

/**
 * Accounts that are software. With no CI there is nothing between a bot's PR
 * and the default branch, and on the private repos the default branch deploys:
 * a dependency bump nobody ran is not merged on GitHub's word that it applies.
 */
export const isBot = (login: string): boolean =>
  login.startsWith('app/') || login.endsWith('[bot]');

const isBad = (check: Check): boolean =>
  check.bucket !== 'pass' && check.bucket !== 'skipping';

const isPending = (check: Check): boolean => check.bucket === 'pending';

/**
 * The commit status a gate run on our own hardware posts on the head commit:
 * `gh api repos/O/R/statuses/SHA -f state=success -f context=local-gate`.
 *
 * It exists for one case. When GitHub refuses to start a job (2026-11-14 and
 * again 2026-12-29: "your account is locked due to a billing issue") the check
 * is red and nothing was tested, and a repo cannot fix that from its side. The
 * same steps run on a box of ours are the test that did not happen. Posting a
 * status needs push access, which is the trust a same-repo PR already has.
 */
export const LOCAL_GATE = 'local-gate';

/**
 * The checks to judge when GitHub refused to start some of them: the rest, when
 * a green local gate stands in for every refused one, else null.
 *
 * Only a refusal is stood in for. A check that ran and failed, is pending or
 * was cancelled is still that, gate or no gate, so one of those beside the
 * refused ones leaves the PR where it was.
 */
export function standIn(checks: Check[], refusedNames: readonly string[]): Check[] | null {
  const refused = new Set(refusedNames);
  if (refused.size === 0) return null;
  if (!checks.some((c) => c.name === LOCAL_GATE && c.bucket === 'pass')) return null;
  const rest = checks.filter((c) => !refused.has(c.name));
  return rest.some(isBad) ? null : rest;
}

/**
 * Aggregate states in which GitHub will accept a squash merge.
 *
 * CLEAN is the obvious one. HAS_HOOKS is CLEAN with pre-receive hooks. UNSTABLE
 * means mergeable with a non-required context that is not green — GitHub takes
 * the merge, and the check gate below is the stricter test anyway, so treating
 * UNSTABLE as a blocker only skipped PRs that were ready. That was the bug: a
 * manifest refresh sat unmerged with two green checks and nothing wrong with it.
 */
const MERGE_STATE_OK: ReadonlySet<MergeState> = new Set<MergeState>([
  'CLEAN',
  'HAS_HOOKS',
  'UNSTABLE',
]);

/**
 * Why this PR cannot be merged, or empty when it can.
 *
 * One function so `--fix` re-judges with the same rules rather than a copy of
 * them. In the bash version this logic was inline in the loop, which is why
 * adding a re-check meant duplicating it.
 *
 * Checks are judged before the aggregate state deliberately: when both are
 * unhappy, the name of the red check is the useful sentence and
 * `mergeStateStatus=UNSTABLE` is the useless one.
 */
/**
 * A PR from a fork by someone outside the trust list. Green CI says nothing
 * about intent: 2026-11-18 a fork PR that POSTed the whole process.env to
 * webhook.site passed CI and was squash-merged by this tool, which had just
 * approved its held CI run itself. A fork PR needs a human to read it.
 */
export function isUntrustedFork(pr: PullRequest, trustForksFrom: readonly string[] = []): boolean {
  if (!pr.isCrossRepository) return false;
  const login = pr.authorLogin.toLowerCase();
  return !(login && trustForksFrom.some((t) => t.toLowerCase() === login));
}

export function reasonNotMergeable(
  pr: PullRequest,
  checks: Check[],
  allowNoChecks: boolean,
  trustForksFrom: readonly string[] = [],
): string {
  if (pr.state !== 'OPEN') return `state=${pr.state}`;
  if (isUntrustedFork(pr, trustForksFrom)) {
    return `external fork PR by ${pr.authorLogin || 'unknown author'}; never auto-merged, review by hand`;
  }
  if (pr.isDraft) return 'draft';
  if (pr.mergeable !== 'MERGEABLE') return `mergeable=${pr.mergeable}`;
  if (checks.length === 0 && !allowNoChecks) return 'no CI checks found';

  const bad = checks.filter(isBad);
  if (bad.length > 0) {
    return `checks not green: ${bad.map((c) => `${c.name}=${c.bucket}`).join(', ')}`;
  }

  // UNSTABLE is only trustworthy because the checks above were read and were
  // green. With nothing to read there is no second opinion, so hold out for a
  // state GitHub itself calls clean.
  if (checks.length === 0 && pr.mergeStateStatus === 'UNSTABLE') {
    return 'mergeStateStatus=UNSTABLE with no checks to confirm it';
  }

  if (!MERGE_STATE_OK.has(pr.mergeStateStatus)) {
    return `mergeStateStatus=${pr.mergeStateStatus}`;
  }

  return '';
}

/**
 * Can `gh pr update-branch` help?
 *
 * It merges the base into the head, which is possible only when the two do not
 * conflict. DIRTY is GitHub's settled verdict that they do, so asking anyway
 * spends a round trip to be told "Cannot update PR branch due to conflicts" and
 * then prints the refusal as though it were news.
 *
 * A PR that is no longer open has nothing to update either: merging deletes the
 * head branch, so the request comes back "Could not resolve head ref" — a
 * frightening sentence about a PR that is simply already done.
 */
export function isUpdatable(pr: PullRequest): boolean {
  if (pr.state !== 'OPEN') return false;
  if (pr.mergeStateStatus === 'DIRTY') return false;
  return (
    pr.mergeStateStatus === 'BEHIND' ||
    pr.mergeStateStatus === 'UNKNOWN' ||
    pr.mergeable === 'CONFLICTING'
  );
}

/** A blocker `--fix` is willing to act on. */
export function isRepairable(pr: PullRequest, checks: Check[]): boolean {
  if (checks.some(isPending)) return true;
  return isUpdatable(pr);
}

/** A PR set aside until its checks finish, so it does not hold up the sweep. */
interface Parked {
  url: string;
  title: string;
  /** Already counted in `fixed` — a branch update repaired it before parking. */
  repaired: boolean;
  /**
   * Its fork CI was just approved. Runs take a moment to report a check, and
   * until they do the PR still has none — which here means "not started yet",
   * not "this repo has no CI".
   */
  awaitingChecks?: boolean;
  /**
   * The repo runs nothing on pull requests, so an empty check list is the
   * whole answer and not a reason to skip.
   */
  noCi?: boolean;
  /** Stop waiting for a first check at this time; `silence` is why it matters. */
  giveUpAt?: number;
  silence?: string;
}

export async function sweep(
  options: MergeOptions,
  gh: Gh,
  emit: (line: Line) => void,
): Promise<Summary> {
  const summary: Summary = {
    ready: 0,
    readied: 0,
    fixed: 0,
    merged: 0,
    skipped: 0,
    failed: 0,
  };

  const found = new Map<string, string>();

  for (const [qualifier, owners] of [
    ['org', options.orgs],
    ['user', options.users],
  ] as const) {
    for (const owner of owners) {
      try {
        const prs = await gh.searchPrs(qualifier, owner, {
          limit: options.limit,
          includeDrafts: options.readyDrafts,
        });
        for (const pr of prs) {
          if (!found.has(pr.url)) found.set(pr.url, pr.createdAt);
        }
      } catch (error) {
        // Not a verdict on the scope: its PRs were never looked at, so the
        // run has to fail rather than summarise zero of them as all there is.
        if (error instanceof RateLimitError) {
          emit({ kind: 'failed', url: `${qualifier}:${owner}`, reason: error.message });
          summary.failed += 1;
          continue;
        }
        emit({
          kind: 'warn',
          text: `skipped inaccessible or invalid scope ${qualifier}:${owner} — ${
            error instanceof Error ? error.message : String(error)
          }`,
        });
      }
    }
  }

  const urls = [...found.entries()]
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([url]) => url);

  if (options.apply) {
    emit({
      kind: 'mode',
      text: options.readyDrafts
        ? 'MODE: APPLY — drafts will be marked ready and eligible PRs squash-merged.'
        : 'MODE: APPLY — eligible PRs will be squash-merged.',
    });
    if (options.fix) {
      emit({
        kind: 'mode',
        text: 'MODE: FIX — repairable blockers are repaired once; PRs whose checks ' +
          'are still running are parked and judged at the end.',
      });
    }
  } else {
    emit({ kind: 'mode', text: 'MODE: DRY RUN — nothing will be merged. Add --apply to merge.' });
  }

  /** Judge a PR believed to be settled, and merge it when it is eligible. */
  const judgeAndMerge = async (pr: PullRequest, checks: Check[], noCi = false): Promise<void> => {
    let reason = reasonNotMergeable(
      pr,
      checks,
      options.allowNoChecks || noCi,
      options.trustForksFrom,
    );

    let localGate: string[] | undefined;
    if (reason && checks.some((c) => c.bucket === 'fail')) {
      const refused = await gh.refusedToStart(pr.url, checks);
      if (refused) {
        const rest = standIn(checks, refused.names);
        // Judged again on what did run: a conflict or a draft is still one.
        const again = rest
          ? reasonNotMergeable(pr, rest, options.allowNoChecks || noCi, options.trustForksFrom)
          : null;
        if (rest && again === '') {
          reason = '';
          checks = rest;
          localGate = refused.names;
        } else {
          reason += ` — GitHub never started ${refused.names.join(', ')}, so nothing was ` +
            `tested: "${refused.message}" (account billing, not the code; run the gate ` +
            `locally so it posts a green "${LOCAL_GATE}" status on this commit and this ` +
            'merges, or merge by hand)';
        }
      }
    }

    if (reason) {
      emit({ kind: 'skip', url: pr.url, reason, title: pr.title });
      summary.skipped += 1;
      return;
    }

    emit({
      kind: 'ready',
      url: pr.url,
      title: pr.title,
      checks: checks.length,
      ...(noCi && checks.length === 0 ? { noCi: true } : {}),
      ...(localGate ? { localGate } : {}),
    });
    summary.ready += 1;

    if (!options.apply) return;

    const merged = await gh.squashMerge(pr.url, pr.headRefOid);
    if (merged.code === 0) {
      emit({ kind: 'merged', url: pr.url });
      summary.merged += 1;
    } else {
      emit({
        kind: 'failed',
        url: pr.url,
        reason: `GitHub refused the merge: ${merged.stderr.trim() || merged.stdout.trim()}`,
      });
      summary.failed += 1;
    }
  };

  const parked: Parked[] = [];

  for (const url of urls) {
    let pr: PullRequest;

    try {
      pr = await gh.pullRequest(url);
    } catch (error) {
      emit({
        kind: 'skip',
        url,
        reason: `could not read PR metadata — ${
          error instanceof Error ? error.message : String(error)
        }`,
        title: '',
      });
      summary.skipped += 1;
      continue;
    }

    // Before anything that writes: an untrusted fork PR is not readied, its CI
    // is not approved, and it is never merged. It is named for a human.
    if (pr.state === 'OPEN' && isUntrustedFork(pr, options.trustForksFrom)) {
      emit({ kind: 'review', url, author: pr.authorLogin || 'unknown author', title: pr.title });
      summary.skipped += 1;
      continue;
    }

    // Take drafts out of draft first, then judge them like any other PR.
    if (pr.isDraft && pr.state === 'OPEN' && options.readyDrafts) {
      if (!options.apply) {
        emit({ kind: 'would-ready', url, title: pr.title });
        summary.skipped += 1;
        continue;
      }

      const readied = await gh.ready(url);
      if (readied.code !== 0) {
        emit({ kind: 'failed', url, reason: 'could not mark draft ready' });
        summary.failed += 1;
        continue;
      }

      emit({ kind: 'readied', url, title: pr.title });
      summary.readied += 1;

      try {
        pr = await gh.pullRequest(url, { awaitReady: true });
      } catch (error) {
        emit({
          kind: 'skip',
          url,
          reason: `could not re-read PR metadata after marking ready — ${
            error instanceof Error ? error.message : String(error)
          }`,
          title: pr.title,
        });
        summary.skipped += 1;
        continue;
      }
    }

    const checks = await gh.checks(url);

    // No checks can mean no CI, or CI that GitHub is holding for a maintainer
    // because the PR comes from a first-time contributor's fork. Only the
    // second is a blocker this tool can clear.
    if (checks.length === 0 && pr.state === 'OPEN' && !pr.isDraft) {
      const outcome = await approveForkRuns(pr, options, gh, emit);
      if (outcome === 'parked') {
        summary.fixed += 1;
        parked.push({ url, title: pr.title, repaired: true, awaitingChecks: true });
        continue;
      }
      if (outcome === 'skipped') {
        summary.skipped += 1;
        continue;
      }
    }

    // Still nothing: find out whether that is the repo's answer (it runs
    // nothing on pull requests) or an event GitHub never delivered.
    let noCi = false;
    if (checks.length === 0 && pr.state === 'OPEN' && !pr.isDraft && !options.allowNoChecks) {
      const silent = await explainNoChecks(pr, options, gh, emit);
      if (silent.kind === 'no-ci') noCi = true;
      if (silent.kind === 'skipped') {
        summary.skipped += 1;
        continue;
      }
      if (silent.kind === 'parked') {
        if (silent.repaired) summary.fixed += 1;
        parked.push({
          url,
          title: pr.title,
          repaired: silent.repaired,
          awaitingChecks: true,
          giveUpAt: Date.now() + Math.min(CI_START_WAIT_MS, options.fixWaitMs),
          silence: silent.silence,
        });
        continue;
      }
    }

    const reason = reasonNotMergeable(
      pr,
      checks,
      options.allowNoChecks || noCi,
      options.trustForksFrom,
    );

    // Repair is for open PRs. A PR that was merged or closed between the search
    // and this read is not a blocker to clear — it is finished — and every
    // repair below would ask GitHub about a head branch the merge deleted.
    if (reason && options.fix && pr.state === 'OPEN') {
      // Checks still running. The PR is not blocked, it is unfinished — the
      // only defect is that we looked too early. Set it aside rather than
      // standing here: every PR behind it in the sweep is merge-ready now and
      // should not wait out someone else's test suite.
      if (checks.some(isPending)) {
        emit({ kind: 'fixing', url, text: 'checks still running; parked for the second pass' });
        parked.push({ url, title: pr.title, repaired: false });
        continue;
      }

      if (isUpdatable(pr)) {
        // Base branch moved. GitHub merges it in without a local checkout, and
        // only when the result needs no human judgement.
        emit({ kind: 'fixing', url, text: `${reason}; asking GitHub to merge the base branch in` });
        const updated = await gh.updateBranch(url);

        if (updated.code === 0) {
          summary.fixed += 1;
          // New head, so every check re-runs. Park it for the same reason.
          parked.push({ url, title: pr.title, repaired: true, noCi });
          continue;
        }

        const message = (updated.stderr.trim() || updated.stdout.trim()).replace(/\s+/g, ' ');
        emit({
          kind: 'fixme',
          url,
          text: `GitHub could not merge the base in: ${message}`,
          title: pr.title,
        });
        summary.skipped += 1;
        continue;
      }

      if (pr.mergeStateStatus === 'DIRTY' && options.resolveLockfiles) {
        // Both sides bumped dependencies and only the lockfile collided. That
        // is not a disagreement: the merged manifests say what both wanted.
        emit({ kind: 'fixing', url, text: `${reason}; trying a lockfile/version-line conflict resolution` });
        let outcome: Awaited<ReturnType<LockfileResolver>>;
        try {
          outcome = await options.resolveLockfiles(pr);
        } catch (error) {
          outcome = {
            kind: 'manual',
            reason: error instanceof Error ? error.message : String(error),
          };
        }

        if (outcome.kind === 'resolved') {
          emit({
            kind: 'fixing',
            url,
            text: `merged the base in and regenerated ${outcome.files.join(', ') || 'nothing'}; parked for the second pass`,
          });
          summary.fixed += 1;
          parked.push({ url, title: pr.title, repaired: true, awaitingChecks: true });
          continue;
        }

        emit({
          kind: 'fixme',
          url,
          text: `${reason}; the branch conflicts with its base and needs resolving by hand (${outcome.reason})`,
          title: pr.title,
        });
        summary.skipped += 1;
        continue;
      }

      if (pr.mergeStateStatus === 'DIRTY') {
        // A real conflict. Say so once — as FIXME, not as a second SKIP line
        // repeating it — and leave it alone: choosing between two authors'
        // intent is not a batch operation.
        emit({
          kind: 'fixme',
          url,
          text: `${reason}; the branch conflicts with its base and needs resolving by hand`,
          title: pr.title,
        });
        summary.skipped += 1;
        continue;
      }
    }

    await judgeAndMerge(pr, checks, noCi);
  }

  if (parked.length > 0) {
    await drainParked(parked, options, gh, emit, summary, judgeAndMerge);
  }

  return summary;
}

/**
 * Why an open PR has no checks at all, and what to do about it.
 *
 * `no-ci` — no enabled workflow runs on pull requests, so there will never be
 * a check; GitHub calling the PR clean is all the verdict there is. `parked` —
 * CI exists and should report: either the event was re-sent or the PR is too
 * new to have been missed. `skipped` — said why. `unknown` — the old rule.
 *
 * Re-sending means close and reopen. That is only done when a pull request
 * workflow is enabled and not one run exists for the head commit, which is a
 * delivery GitHub dropped (2026-11-22: two PRs opened in one sweep never started
 * CI, on repos whose CI ran for the PR before them and the PR after).
 */
async function explainNoChecks(
  pr: PullRequest,
  options: MergeOptions,
  gh: Gh,
  emit: (line: Line) => void,
): Promise<
  | { kind: 'no-ci' | 'skipped' | 'unknown' }
  | { kind: 'parked'; repaired: boolean; silence: string }
> {
  // A conflicted PR has no merge ref, and GitHub never starts pull_request
  // workflows without one. Silence is the conflict, not a dropped event:
  // close-and-reopen cannot help. Let the DIRTY handling below report it
  // (2026-12-12: skills#30 was reopened and waited out as "CI never started").
  if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') {
    return { kind: 'unknown' };
  }

  let ci: Awaited<ReturnType<Gh['pullCi']>>;
  try {
    ci = await gh.pullCi(pr.url, pr.headRefOid);
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    emit({
      kind: 'warn',
      text: `could not read the workflows behind ${pr.url} — ${
        error instanceof Error ? error.message : String(error)
      }`,
    });
    return { kind: 'unknown' };
  }

  if (ci.pullWorkflows.length === 0) {
    if (isBot(pr.authorLogin)) {
      emit({
        kind: 'skip',
        url: pr.url,
        reason: `no CI runs on pull requests in this repo and the author is a bot ` +
          `(${pr.authorLogin}); nothing has tested it, --allow-no-checks merges it anyway`,
        title: pr.title,
      });
      return { kind: 'skipped' };
    }
    return { kind: 'no-ci' };
  }

  // Runs exist and reported nothing yet, or reported nothing at all. Neither
  // is something a second delivery fixes.
  if (ci.pullRuns > 0) return { kind: 'unknown' };

  const names = ci.pullWorkflows.join(', ');
  const silence = `CI never started on this commit (${names} should run on pull requests ` +
    'and did not: a paths filter that excludes this change, or Actions is not ' +
    'starting runs); run the gate locally and merge by hand, or pass --allow-no-checks';

  // A PR touched moments ago has not been missed, it has not been reached.
  const age = pr.updatedAt ? Date.now() - Date.parse(pr.updatedAt) : Number.POSITIVE_INFINITY;
  if (age >= 0 && age < CI_START_WAIT_MS) {
    if (!(options.apply && options.fix)) {
      emit({
        kind: 'skip',
        url: pr.url,
        reason: `no checks yet; the PR changed ${Math.round(age / 1000)}s ago and ${names} has not started`,
        title: pr.title,
      });
      return { kind: 'skipped' };
    }
    emit({
      kind: 'fixing',
      url: pr.url,
      text: `no checks yet; the PR changed ${Math.round(age / 1000)}s ago, waiting for ${names} to start`,
    });
    return { kind: 'parked', repaired: false, silence };
  }

  if (!(options.apply && options.fix)) {
    emit({
      kind: 'skip',
      url: pr.url,
      reason: `CI never started on this commit (${names} runs on pull requests and has no run ` +
        'for it); --apply --fix closes and reopens the PR to start it',
      title: pr.title,
    });
    return { kind: 'skipped' };
  }

  const sent = await gh.retrigger(pr.url);
  if (sent.code !== 0) {
    const message = (sent.stderr.trim() || sent.stdout.trim()).replace(/\s+/g, ' ');
    emit({
      kind: 'fixme',
      url: pr.url,
      text: sent.leftClosed
        ? `closed the PR to restart CI and GitHub refused to reopen it: ${message}. IT IS NOW CLOSED; reopen it by hand`
        : `could not close and reopen the PR to restart CI: ${message}`,
      title: pr.title,
    });
    return { kind: 'skipped' };
  }

  emit({
    kind: 'fixing',
    url: pr.url,
    text: `CI never started on this commit; closed and reopened the PR to start ${names}, parked for the second pass`,
  });
  return { kind: 'parked', repaired: true, silence };
}

/**
 * Approve the fork workflow runs GitHub is holding on this PR.
 *
 * Only `pull_request` runs are approved. From a fork those get a read-only
 * token and no secrets, so approving one spends runner minutes and nothing
 * else; the merge that follows is still gated on what the runs report. Any
 * other event is left for a human, since approving it is a trust decision.
 *
 * `none` — nothing held, judge the PR as usual. `parked` — approved, wait for
 * the checks. `skipped` — held runs exist that this call did not approve.
 */
async function approveForkRuns(
  pr: PullRequest,
  options: MergeOptions,
  gh: Gh,
  emit: (line: Line) => void,
): Promise<'none' | 'parked' | 'skipped'> {
  let held: WorkflowRun[];
  try {
    held = await gh.runsAwaitingApproval(pr.url, pr.headRefOid);
  } catch (error) {
    emit({
      kind: 'warn',
      text: `could not list workflow runs for ${pr.url} — ${
        error instanceof Error ? error.message : String(error)
      }`,
    });
    return 'none';
  }

  if (held.length === 0) return 'none';

  const names = held.map((run) => run.name).join(', ');
  const approvable = held.filter((run) => run.event === 'pull_request');
  const other = held.filter((run) => run.event !== 'pull_request');

  if (other.length > 0) {
    emit({
      kind: 'fixme',
      url: pr.url,
      text: `fork CI awaiting approval (${other
        .map((run) => `${run.name} on ${run.event}`)
        .join(', ')}); not a pull_request run, so approve it by hand`,
      title: pr.title,
    });
    return 'skipped';
  }

  if (!options.apply) {
    emit({
      kind: 'skip',
      url: pr.url,
      reason: `fork CI awaiting maintainer approval (${names}); --apply approves and waits for it`,
      title: pr.title,
    });
    return 'skipped';
  }

  for (const run of approvable) {
    const approved = await gh.approveRun(pr.url, run.id);
    if (approved.code !== 0) {
      const message = (approved.stderr.trim() || approved.stdout.trim()).replace(/\s+/g, ' ');
      emit({
        kind: 'fixme',
        url: pr.url,
        text: `could not approve fork CI run ${run.name} (${run.id}): ${message}`,
        title: pr.title,
      });
      return 'skipped';
    }
  }

  emit({
    kind: 'fixing',
    url: pr.url,
    text: `approved fork CI awaiting maintainer approval (${names}); parked for the second pass`,
  });
  return 'parked';
}

/**
 * Second pass: wait out the PRs whose checks were still running.
 *
 * The deadline is shared by the whole queue rather than spent per PR. Ten
 * minutes each turns a sweep of five unfinished PRs into fifty minutes of
 * sleeping, and they are all running their suites at the same time anyway.
 */
async function drainParked(
  queue: Parked[],
  options: MergeOptions,
  gh: Gh,
  emit: (line: Line) => void,
  summary: Summary,
  judgeAndMerge: (pr: PullRequest, checks: Check[], noCi?: boolean) => Promise<void>,
): Promise<void> {
  const deadline = Date.now() + options.fixWaitMs;
  let remaining = queue;

  for (;;) {
    const stillRunning: Parked[] = [];

    for (const item of remaining) {
      let checks: Check[];
      try {
        checks = await gh.checks(item.url);
      } catch (error) {
        emit({
          kind: 'warn',
          text: `could not re-read checks for ${item.url} — ${
            error instanceof Error ? error.message : String(error)
          }`,
        });
        stillRunning.push(item);
        continue;
      }

      // Asked CI to start and it said nothing for long enough that nothing is
      // coming. Waiting out the whole budget would only delay saying so.
      if (checks.length === 0 && item.giveUpAt !== undefined && Date.now() >= item.giveUpAt) {
        emit({
          kind: 'skip',
          url: item.url,
          reason: item.silence ?? 'no checks appeared',
          title: item.title,
        });
        summary.skipped += 1;
        continue;
      }

      if (checks.some(isPending) || (item.awaitingChecks && checks.length === 0)) {
        stillRunning.push(item);
        continue;
      }

      // Settled. Re-read the PR, because the run that just finished may have
      // moved the aggregate state as well as the checks. A PR whose branch was
      // updated first is already counted; waiting it out is the same repair
      // seen through, not a second one.
      if (!item.repaired) summary.fixed += 1;
      try {
        const pr = await gh.pullRequest(item.url);
        await judgeAndMerge(pr, checks, item.noCi);
      } catch (error) {
        emit({
          kind: 'skip',
          url: item.url,
          reason: `could not re-read PR metadata after its checks finished — ${
            error instanceof Error ? error.message : String(error)
          }`,
          title: item.title,
        });
        summary.skipped += 1;
      }
    }

    remaining = stillRunning;
    if (remaining.length === 0) return;

    const msLeft = deadline - Date.now();
    if (msLeft <= 0) {
      for (const item of remaining) {
        emit({
          kind: 'skip',
          url: item.url,
          reason: `checks still running after ${Math.round(options.fixWaitMs / 1000)}s`,
          title: item.title,
        });
        summary.skipped += 1;
      }
      return;
    }

    emit({
      kind: 'waiting',
      parked: remaining.length,
      secondsLeft: Math.round(msLeft / 1000),
    });
    // Wake for the earliest give-up as well as the next poll, so a PR whose CI
    // is not coming is not held for a poll interval it has no use for.
    await sleep(nextWakeMs(remaining, options.pollMs, msLeft, Date.now()));
  }
}

/**
 * How long to sleep before looking at the parked PRs again.
 *
 * Only a give-up still ahead shortens the poll. One already behind us belongs
 * to a PR whose checks did start, and counting it made the wait zero: the
 * first real run of this polled GitHub every second for four minutes.
 */
export function nextWakeMs(
  remaining: readonly { giveUpAt?: number }[],
  pollMs: number,
  msLeft: number,
  now: number,
): number {
  const ahead = remaining
    .map((item) => (item.giveUpAt ?? Number.POSITIVE_INFINITY) - now)
    .filter((ms) => ms > 0);
  return Math.min(pollMs, msLeft, ...ahead);
}

export function render(line: Line): string {
  switch (line.kind) {
    case 'mode':
      return line.text;
    case 'ready':
      if (line.localGate) {
        return `READY ${line.url} — ${line.checks} checks green, the ${LOCAL_GATE} among them; ` +
          `GitHub never started ${line.localGate.join(', ')} — ${line.title}`;
      }
      return line.noCi
        ? `READY ${line.url} — no CI runs on pull requests in this repo; GitHub reports it clean — ${line.title}`
        : `READY ${line.url} — ${line.checks} checks green — ${line.title}`;
    case 'merged':
      return `MERGED ${line.url}`;
    case 'readied':
      return `READIED ${line.url} — ${line.title}`;
    case 'would-ready':
      return `WOULD-READY ${line.url} — draft; would mark ready, then re-check — ${line.title}`;
    case 'fixing':
      return `FIXING ${line.url} — ${line.text}`;
    case 'waiting':
      return `      … ${line.parked} PR(s) still running checks; ${line.secondsLeft}s left`;
    case 'fixme':
      return `FIXME ${line.url} — ${line.text} — ${line.title}`;
    case 'skip':
      return `SKIP  ${line.url} — ${line.reason} — ${line.title}`;
    case 'review':
      return `REVIEW ${line.url} — external fork PR by ${line.author}; never auto-merged, ` +
        `read the diff by hand — ${line.title}`;
    case 'failed':
      return `FAILED ${line.url} — ${line.reason}`;
    case 'warn':
      return `WARN: ${line.text}`;
  }
}

export function renderSummary(summary: Summary): string {
  return (
    `\nSummary: ready=${summary.ready} readied=${summary.readied} ` +
    `fixed=${summary.fixed} merged=${summary.merged} ` +
    `skipped=${summary.skipped} failed=${summary.failed}`
  );
}
