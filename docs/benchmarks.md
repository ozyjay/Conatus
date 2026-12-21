# Conatus benchmarks

## Benchmark Effort Check

Use the [evaluation procedure](product-evaluation.md#reproduce-the-assessment-comparison) for synthetic tests of local rules and optional model checkers.

## Prepare the queue fixture

Use the dependency-free Node.js queue fixture for new benchmarks. It exercises a narrow copy change, a restart bug and a documentation update. It needs Node.js and Git. The built-in `npm test` uses the Node.js test runner without installing packages.

Run `sh docs/benchmarks/allocation-work-fixture.sh` for the allocation comparison or add `comparison` for the [Codex CLI, VS Code Codex and Cona comparison](plans/vscode-codex-vs-cona.md). The script prints a temporary directory containing three clean checkouts at the same Git revision, `objective.txt` for standalone Codex and `accept.cjs` outside the checkouts. Run the verifier as `node /path/to/fixture/accept.cjs /path/to/fixture/CHECKOUT`, using the checkout’s actual directory name. The seed passes the regression checks and has none of the three requested changes.

## Compare bounded Work allocation locally

Run `queue.md` in each copy with the same installed local Ollama model, initial Work and Guide effort, sandbox, reviewer and workspace-read setting. Use a separate `--state-dir` for each copy. Enable `--run-until-complete`. Leave fixed effort as the default in `fixed`, add `--adapt-work-effort` in `legacy`, and use that flag with all four allocation limits in `bounded`. Keep Work and Guide on the local provider and use only these synthetic fixtures. Run the verifier after each arm stops, including when a review or a budget pauses it. Record the pause reason, independently accepted changes, provider totals, elapsed time and interventions. [Evaluation record](adaptive-intelligence-allocation.md#m6-end-to-end-evaluation)

For a paired fixed and adaptive CLI comparison, reconcile both completed plan JSON files with their Work rollouts, then use `node scripts/goal-benchmark.cjs compare-plans fixed.json adaptive.json`. The report includes the Work decisions, Work and Guide totals, approval usage and the difference from the fixed run.

For a model-switching run, keep the initial Work model and Guide settings matched to the fixed baseline. Add `--high-work-model ID` to the bounded adaptive arm and keep an effort-only adaptive arm to measure the effect of adding a different model. Use `node scripts/goal-benchmark.cjs compare-model-switching fixed.json switching.json` on the reconciled exports. The switching report includes each Work milestone’s model and effort.

## Compare a plan with a standalone Codex goal

The queue comparison can run entirely in terminals. Use the standalone Codex CLI for the goal and [Cona CLI](cli.md) for `queue.md`. Match the Work model, reasoning effort and permissions. Record Cona’s Guide, Effort Check, context and commit options alongside the run. Use the same independent verifier for the two checkouts.

For local runs, use the same Ollama model in both arms and record a verified warm-up before each measured run. Ollama Guide token counts come from completed response packets. Compare them together with the reconciled Codex Work records, and report unavailable cache counts separately.

Before dispatch, record the effective sandbox, approval policy and approval reviewer for each arm. Check Cona's settings for workspace reads, shared Work summaries, automatic milestone dispatch and local milestone commits. Use existing approval within its documented scope. Record time spent waiting for permission as elapsed time, and report any change to the dispatch policy during the run. [Codex sandbox and approvals](https://learn.chatgpt.com/docs/sandboxing)

1. Use a clean Git checkout and a fresh Work thread. Keep the plan requirements stable. Enable local usage history if the run spans sessions. After Guide verifies the plan, run **Conatus: Export Plan Benchmark** from the Command Palette and select its completed Markdown file.
2. Save the JSON tab as `plan.json` outside the repository. The separate plain text tab contains the goal, acceptance criteria and decisions. Review this text before sharing it. In a fresh standalone Codex thread on a clean checkout of the same starting commit, set that exact text as the goal. Use the same Work model, tools and environment. Wait for completion.
3. On the standalone machine, use Node.js and [the portable benchmark script](../scripts/goal-benchmark.cjs). Copy just the script if needed. Run `node goal-benchmark.cjs goal /path/to/rollout.jsonl > goal.json` from its directory. Choose the dedicated thread under `~/.codex/sessions`. Transfer only `goal.json` back.
4. From the Conatus source repository, run `npm run benchmark:goal -- compare /path/to/plan.json /path/to/goal.json`. If the Git revision or a Work count is missing after reload, append the path of the dedicated Conatus Work rollout. The tool checks the turn times, models and existing counts before filling gaps.

For response-level accounting, supply the Work rollout even when the totals look complete. Run `node scripts/goal-benchmark.cjs work plan.json work-rollout.jsonl > corrected.json` to reconcile a plan separately. If you continued in a fresh Work conversation, supply each dedicated Work rollout in chronological order after the plan filename. The same order applies to the optional Work logs after the two JSON files in `compare`. The script counts each response ID once, checks compaction discrepancies against recorded responses and separates mirrored Codex approval reviews. Old logs without response records use cumulative counters. The live Work display uses App Server counters and can omit compaction. Guide request details show individual provider responses when available.

Use `node scripts/goal-benchmark.cjs audit codex-goal-metrics.json` to check an exported response ledger with primary and guardian totals independently of a matched benchmark. It excludes the post-goal reply. Only approval usage present in the supplied data can be counted.

The comparison checks the objective digest, starting revision and Work model. It rejects missing measurements or a mixed standalone thread. Negative differences mean Conatus used less. Compare uncached input, cached input, output, active time and elapsed time separately. Active time counts overlapping requests once. Elapsed time includes pauses. The plan side includes Work, automatic Guide reviews and linked ChatGPT checks. Local checks are counted separately. Initial planning, unrelated sessions and account balances are excluded. Run the same acceptance tests on both results before drawing conclusions about efficiency.

### Verification and recovery

Before a pilot, check whether Conatus recognises its verification commands and records the exit codes in the Work summary. When Guide needs details from commands that the summary omits, retain a workspace-scoped record of the exact check commands, exit codes and case results for Guide to inspect with approved access. Keep the objective and acceptance criteria fixed through recovery.

Track any manual Guide messages or verification-only Work follow-ups used to recover the plan. The standard plan export follows automatic review and recorded milestone activity. When a benchmark requires the full cost of recovery, reconcile those direct turns against the dedicated run's retained usage and include them once.

## Historical Lean results

The project plan archive retains the earlier TestLean results and launch instructions as historical records. The three Lean acceptance files are available in Git at `10a4a8c` under `docs/benchmarks/`. Use the queue fixture for new runs. [Project plan archive](plans/README.md#retired-benchmark-setups)
