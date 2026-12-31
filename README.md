# comment-bench

Does removing existing comments change how often a coding agent fixes a real date-fns bug, how many tokens it consumes, or what a successful fix costs?

**Protocol and harness for review, not a results release.** The example configuration is a pilot, not a preregistered main study. No effect is assumed. Please challenge the design in [Issues](https://github.com/Tiagofv/comment-bench/issues), especially if you find a source of leakage, a false exclusion, or a regression the evaluator would miss. Include the harness commit and task ID. Don't paste API keys or private traces.

**[Proposed study design](METHODOLOGY.md)** — separate real historical repairs from controlled faults, and distinguish ordinary comments from API documentation. This is a proposal for review. The commands below describe the current harness, not the proposed collection methods.

## Reproduce without paying a model provider

Requires Node 22.9+, npm, Git, tar, Docker with Linux containers and a POSIX shell. Discovery also needs `gh auth login` with read access to public repositories. Use a dedicated machine for untrusted code. Only use trusted local inputs; this is not a hostile-code security boundary.

```sh
npm ci --ignore-scripts
npm test
git clone --bare https://github.com/date-fns/date-fns.git work/date-fns.git
node scripts/smoke.mjs
```

Smoke uses the historical `constructFrom` fix `012116405`, not a model. Both original and stripped source must reject the unfixed implementation and accept the historical change. This deliberately selected example is **not study evidence**. Do not include it in a main study. Docker downloads the pinned Node base image and installs the historical lockfile with lifecycle scripts disabled. Network access is disabled in agent and evaluation containers. Set `DATE_FNS_REPO` to use another full local clone.

## Build a task population

```sh
npm run bench -- discover work/pilot 2024-01-01 2025-12-31
npm run bench -- validate work/pilot pilot.json
npm run bench -- freeze work/pilot
```

Dates are inclusive UTC merge dates, not a claim that this window yields enough tasks. Discovery refuses a saturated GitHub search. Inspect `candidates.json`, `exclusions.json` and `validation.json`. Validation exceptions, including environment failures, are recorded separately from agent failures. Investigate infrastructure problems before sampling; rerun validation on the **whole** pool. Only after review, use `freeze work/pilot --reviewed-exclusions` if exclusions remain. Never silently reduce the sample or replace difficult tasks. If too few qualify, report feasibility and register a new window before collecting results.

- Search merged PRs with one explicit closing issue. Use the first parent of the merge or squash SHA, production TypeScript edits, changed `src` tests, a base lockfile and Vitest. Reject dependency/workflow edits, unrelated code changes and obvious patch markers in the PR. Prompt with the linked issue title and body, not the PR text. Reject issue edits after merge. This doesn't guarantee that a reporter never suggested a solution, or that a model hasn't memorized it.
- Transform only production `src` TypeScript. Leave tests, docs, configuration, licenses and recognized directives in place. The four arms keep both kinds of comments (`original`), remove ordinary comments (`no-inline`), remove JSDoc (`no-jsdoc`), or remove both (`none`). These are syntactic categories, not judgments of usefulness. Preserve line breaks and check executable tokens. Blank lines can still reveal where commentary was removed.
- Require passing baseline type checks and existing UTC tests. The PR's test-only patch must produce a failing assertion on the base in at least one configured zone. Check the fixed revision, verify per-arm outcomes agree, and log transformed byte counts. Historical tests are an imperfect specification. Distinct time zones are not independent tasks.
- Sample without replacement by seeded SHA-256 ordering of PR IDs. Randomize task/model/repetition blocks and variant order within each block. Every arm sees the same issue, tools, limits and dependency environment. Do not filter on observed comment density or whether the agent actually reads comments. No agent sees the other arms, repository history or held-out tests during its attempt. Agents can observe whether comments exist, so this is not double-blind.

## Freeze before inference

Publish the harness commit, date window, selection and exclusion ledger, complete configuration, ordered task IDs and `plan.json` digest **before** the first paid attempt. Archive the plan separately: it contains third-party issue text and withheld patches. Check redistribution rights and redact sensitive material before sharing. Record Docker architecture, API pricing date, model versions and any pilot exclusions. A digest detects changes, not backdating: use a public commit or timestamped registration. The example model and rates are illustrative; verify availability and prices before validation. The runner uses OpenAI Chat Completions, not a comparison of vendor CLIs.

```sh
# Paid. Set OPENAI_API_KEY in the host environment, never in a file in the repository.
npm run bench -- run work/pilot PUBLISHED_PLAN_DIGEST
npm run bench -- evaluate work/pilot
npm run bench -- report work/pilot
```

Run requires the exact digest printed by `freeze`. Use a provider spending limit. `maxTokens` counts billed input plus output across calls; it is checked **after** each response and can overshoot by one call. The runner logs request outcomes, tool output, and provider token counts under the plan digest. It skips completed attempts and stops on an interrupted trace instead of silently retrying. Disclose interruptions and their billing separately. Never publish raw run directories without review. No API credentials enter the containers.

Evaluation replays production edits in a fresh copy of the assigned variant. A submission must finish within budget, change only allowed paths, type-check, preserve the original UTC tests, and pass the held-out files across every configured zone. A crash of the harness or malformed test report stops evaluation, not an automatic loss. No comparison with the maintainer's exact patch. Review patches for test circumvention before drawing conclusions.

## Analysis commitments to review

Primary comparison: `none` minus `original`, separately per model. Secondary contrasts investigate ordinary comments and JSDoc. Report resolution fraction, mean total tokens per attempt, and total estimated USD divided by successful attempts **including costs of failures**. Cached prompt tokens are billed at the configured cached rate; reasoning tokens are part of output. Cost per resolution with zero successes is undefined. `report` rejects incomplete schedules and reports percentile intervals from 2,000 paired task-level bootstrap draws, preserving all arms and repetitions. Undefined draws suppress that interval. The small pilot is for debugging and sizing, not significance testing.

For a main study, preregister the sample size, practical effect thresholds, handling of multiple comparisons and stopping rules. Use disjoint pilot and main task pools. Publish the per-attempt score files and aggregate report, including null and adverse results. Potential limitations include training contamination, provider cache reuse, historical dependency failures, issue-link selection, imperfect tests, and correlated tasks in one library. A finding here concerns date-fns bug fixes under this harness, not all comments or all engineering work.
