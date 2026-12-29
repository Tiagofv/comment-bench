# Do code comments help coding agents?

**Draft for criticism, not a preregistration or results release.** This proposes two studies. The [current harness](README.md) discovers issue-linked PRs; it does not yet implement the commit census, mutation generator, split test sets or all the checks below. No paid runs are authorized by this document.

## What would change our minds?

For a fixed agent with a fixed budget, does removing comments from production TypeScript change the probability of passing an independent repair evaluation? How many tokens and dollars does the agent spend across **all** attempts? We measure the effect of making comments available, not whether a particular agent read or understood them.

A cheaper failure isn't a better repair. Resolution is the primary outcome. Report token use and cost per resolution alongside it. Do not infer that comments are wasteful merely because removing them shortens files, or that two conditions are equivalent because the result is inconclusive.

## Which comments?

```ts
/** Adds months to a date. */
function addMonths(date: Date, amount: number) {
  // Preserve the original time across a daylight-saving transition.
  if (amount === 0) return date;
  // ...
}
```

Illustration, not a benchmark task. The first comment documents the API; the second explains an implementation decision. The mechanical distinction is **syntax**, not whether a comment is accurate or useful. An ordinary comment can explain an API and a JSDoc block can explain a decision.

| Condition | Ordinary comments | JSDoc blocks |
| --- | --- | --- |
| `original` | keep | keep |
| `none` | remove | remove |
| `no-inline` | remove | keep |
| `no-jsdoc` | keep | remove |

Proposed primary comparison: `none` minus `original`. Secondary comparisons: `no-inline` minus `original` asks about dropping implementation comments while retaining API documentation; `no-jsdoc` minus `original` asks the converse. Report all four, even if they disagree. Don't select a headline comparison after seeing results.

Only change production `src` TypeScript. Keep recognized functional directives, licenses, line breaks and token separation. Do not rewrite names, code, external docs or visible tests. Verify executable tokens, type checks and test identities, outcomes and skips across all four versions before admitting a task. Missing comments leave whitespace; the experiment measures this particular removal policy, not the isolated meaning of prose.

## Two separate populations

The initial 2024–2025 screen returned 32 merged PRs and zero eligible tasks. Only [#3540](https://github.com/date-fns/date-fns/pull/3540) and [#3653](https://github.com/date-fns/date-fns/pull/3653) failed solely on the closing-issue rule; both proposed additions, not demonstrated repairs. Audit the old ledger against first-parent diffs before relying on its classifications. The change in selection method is a response to feasibility, not agent performance.

### A. Historical repairs: can the agent fix a real regression?

1. Freeze the upstream main tip and enumerate **all first-parent commits**, including direct commits, with committer dates in 2024–2025 UTC. Save the exact SHA list. Use the parent as the broken snapshot. Count a merge once, not again through its branch commits. Do not require issue-closing language. Exclude the known `constructFrom` smoke example and its duplicates.
2. Require an existing production function, changed behavioral tests and a production-only fix that can be replayed on the parent. Reject new APIs, dependency or configuration changes needed for the repair, and unrelated bundled changes. Record exclusions, including unsupported historic layouts, before agent runs. Do not filter by comment density, style, perceived difficulty or how interesting a fix looks.
3. Run the original tests on the parent. Apply **only** the regression tests from the fix to establish observed failures. Apply **only** the historical source edits to the parent and verify the same tests now pass, with no existing regression. A missing import, crash, changed test expectation without an established contract, or skipped assertion is not a reproduced bug.
4. Require at least two independently runnable, behaviorally distinct failing examples on that same defect. Use the prompt/holdout rule below. Keep the original issue for provenance if available, but supply no PR title, issue discussion, commit message or fix. Group backports, follow-ups and duplicates of the same defect before sampling; keep the earliest qualifying fix.

This estimates repair given a concrete failure, **not** the ability to interpret an issue report. Requiring multiple examples favors well-tested defects. Report attrition at each gate. If there are too few, publish a feasibility result; never pad this study with injected faults.

### B. Controlled repairs: can the agent repair a known change?

1. Pin the unmodified `date-fns` v4.1.0 release by full SHA. Enumerate production TypeScript binary operators with the TypeScript parser. Allow one replacement per snapshot: `<` ↔ `<=`, `>` ↔ `>=`, `===` ↔ `!==`, or `+` ↔ `-` on numeric operands. Record file, operator, original offset and replacement. No hand-written bugs. Do not use comments to choose locations.
2. Reject changes that fail to parse or type-check, time out, or lack two distinct reproducible failing examples in the original test suite. The unmodified release must pass them. Remove **every** failing example from the agent-visible tests; preserve unaffected cases. Reject candidates where that split cannot be made without changing shared setup or leaking the expected result. Restore the complete original suite for scoring.
3. Mutate once **before** producing comment variants. All arms receive the same defect. Collapse mutants with identical failing example sets, then select at most one per production module by seeded ordering. Publish counts by operator and module. Exclude smoke and pilot cases from the main study.

This estimates repair of test-detectable mutations, not natural bug frequency. Existing comments may describe exactly the behavior the mutation broke. That can make them unusually informative. Public source may also have been memorized. Neither effect should be generalized to study A.

**Never pool A and B.** Give each its own eligibility ledger, sampling seed, run plan, estimates and conclusion. If only one qualifies, report only that study's measured outcomes. Shared functions across studies do not count as independent replication.

## One prompt, separate answers

For both populations, identify cases by test path, full test name and concrete input. Require distinct inputs or behavioral boundaries, not two executions of one case in different time zones. Seed-rank the eligible cases, reveal one and reserve every other failing case. Do not select whichever example seems easiest to explain.

Provide only a reproducible public API call with its time zone, observed result and expected result. Use a fixed renderer, not an LLM rewrite. Exclude cases the renderer cannot express without implementation hints. Use this identical template for each variant:

> Fix this behavior without changing the public API or unrelated behavior. In `{time zone}`, `{call}` returns `{observed}`. Expected `{expected}`. You may inspect the repository and run the visible tests. Change only production TypeScript under `src`.

Never expose the hidden cases, their names, test diffs, solution or repository history in the workspace. Verify the visible suite passes on the broken snapshot after withholding cases. Re-run the revealed example **and** the hidden ones during grading. A patch hard-coding the shown answer must not be sufficient. If a holdout is just a duplicate of the prompt, exclude the task before sampling.

## Models

Use [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) (`gpt-5.4-mini-2026-03-17`) for the pilot and as the primary model in both main studies. Repeat the main comparisons on [GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4) (`gpt-5.4-2026-03-05`) using the same main tasks. Both have dated snapshots, Chat Completions and function calling. Use `medium` reasoning effort for both, with identical tools and limits. Check access, tool compatibility, response truncation and current pricing before freezing a main plan. If a snapshot is unavailable, publish an amendment rather than silently switching.

The smaller model keeps pilot costs down. The second tests whether the effect persists at a different capability level within the same family. Compare comment policies **within** each model, not raw token totals between models. This is not evidence about other providers or agent products.

## Execution and scoring

- Freeze tasks before viewing agent performance. Two reviewers independently apply the eligibility rubric to ambiguous defects using failures and comment-stripped diffs, without model output. Record disagreements and adjudication. Publish excluded IDs and reasons. Never replace a task because all agents succeeded or failed.
- Each task × pinned model × repetition is a block. Run all four conditions once per block in seeded random order; randomize block order too. Fresh container and conversation each time. Same tools, prompt, model settings, dependencies, timeouts, context management, token and turn limits. Disable workspace network, cross-run memory and solution-bearing artifacts. Record actual model version, time, cache hits and execution order. Agents can see comments; this is not double-blind.
- Proposed pilot per population: up to five randomly selected tasks, one model, three repetitions. Use it to check leakage, reliability, variance and cost only. Keep pilot defects/modules out of their respective main studies. More repetitions reduce run noise; they cannot create more independent tasks.
- In a clean workspace, accept only allowed production edits. Require a completed submission within budget, successful type check, no failures in the unchanged UTC regression suite, and passing revealed and held-out cases in every applicable frozen zone (UTC, America/New_York, Europe/Berlin, Asia/Kathmandu). Require the expected assertion IDs to run; do not count skipped, missing or newly disabled required tests as passes. Do not grade patch similarity. A pass means passing this evaluation, not proof of correctness.
- Incorrect answers, refusals, agent-caused errors and budget exhaustion are failures. Separately log infrastructure errors, including provider outages, with partial charges. Retry an interrupted block once in full under the frozen settings, never just the losing arm. Preserve the original records and report wasted spend separately. If still incomplete, stop and report the gap; do not silently drop it. No early stopping based on observed effects.

## Analysis and publication

Analyze each population and model separately. Give each task equal weight. Compute the success fraction across repetitions for each condition within a task, then average the paired differences across tasks. Report percentage points, not relative percentages. Positive `none − original` means stripping helped resolution. Include task-level wins, ties and losses; report unconditional mean total tokens, including failures, and total modeled USD divided by total passes. Zero passes means undefined cost per resolution. Do not double-count cached or reasoning tokens. Distinguish estimated prices from invoices.

Resample whole tasks with replacement for 2,000 paired bootstrap draws, retaining all conditions and repetitions, and recompute each statistic including cost ratios. Show 95% percentile intervals, suppressing undefined intervals. Report per-module sensitivity for correlated historical fixes. Treat secondary comparisons as exploratory. No significance claims from pilot data or tiny pools.

### What counts as a clear token win?

For each matched pair (same task, model and repetition), report **both passed, only original passed, only variant passed, or neither passed**. Equal overall pass rates can hide different tasks solved. Do not assign a dollar or token value to a lost fix.

When both pass, compare total input plus output tokens summed across all calls in each attempt. Count cached input and reasoning once, not as extra tokens. A **clear token win on this pair** means the lower total is at least 15% below the higher total: `100 × lower ≤ 85 × higher`, with a positive higher total. The rule is symmetric. For example, 17,000 vs 20,000 qualifies; 17,001 vs 20,000 does not. Label smaller differences “below threshold,” not “equivalent.” When only one passes, report a correctness win, not a token win. When neither passes, report both failures.

Show the two directions of clear token wins and the below-threshold count alongside the number of both-pass pairs. For these pairs also show total tokens per condition and percentage saved against the larger total, naming the lower-token condition. No both-pass pairs means no matched savings estimate. This is a descriptive comparison of shared successes; it may disproportionately represent easy tasks. Keep the all-attempt estimates and intervals above, including failures. A 15% difference is a practical threshold, not statistical proof or a 15% cost saving. When correctness and efficiency diverge, publish the tradeoff for readers to judge, not an overall winner.

Before any main run, publish a dated registration with the exact harness and upstream SHAs, ledgers, independent task counts, task and prompt hashes, seeds, designated primary model, pricing, pilot-based precision and sample-size calculation, final decision margins, multiplicity policy across studies, budget and stop rules. If the available tasks cannot support that precision, label the study descriptive. Release the frozen schedule and per-attempt scores, interruptions and null results, plus regeneration instructions without secrets. Record every deviation and when it was made.
