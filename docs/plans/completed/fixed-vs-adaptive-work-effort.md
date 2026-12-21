# Fixed versus adaptive Work effort in Cona CLI

## Goal

Measure how Cona's local Work effort policy affects usage, run time and recovery when two Cona CLI runs follow the same ordered Lean plan. Compare usage after independently checking both results.

## Milestones

- [x] M1 - Prepare identical TestLean worktrees and freeze the independent acceptance checks.
- [x] M2 - Expose adaptive Work effort in Cona CLI and verify recommendation and usage export.
- [x] M3 - Run the matched fixed and adaptive Cona CLI plans from clean worktrees.
- [x] M4 - Check both outputs independently and compare usage, time and recovery.

## Decisions and dependencies

Both TestLean branches start at `e7b1d549537d1e781b3195fd5de4c587f14c164d` and use `docs/plans/lean-reservation-ledger.md` with Lean 4.37.0-rc2 and local Lake dependencies. The fixed branch is `benchmark/reservation-effort-fixed`. The adaptive branch is `benchmark/reservation-effort-adaptive`. The first three milestones cover implementation, proofs and runnable examples. The fourth covers README documentation. Given the current rules, expect Work to use Medium for all four fixed milestones, and Medium, Medium, Medium and Low for the adaptive milestones if the Work model supports Low. Record what each run actually uses. This pair measures one planned effort change on one workload.

Use Codex CLI 0.178.0 and GPT-6.2 Sol with initial Work effort Medium. Keep ChatGPT Guide on GPT-6.2 Sol at Medium. Both arms use workspace reads for TestLean, automatic continuation after Guide verification and the same workspace-scoped evidence. Guide web search, repository skill reads, adaptive Guide checks and local milestone commits are off. The adaptive arm uses local rules and makes no extra assessment request. Keep automatic reviewer settings for Conatus setup separate from the child Codex configuration. The local Codex configuration observed at setup selects Workspace Write, on-request approval, the user reviewer and the default service tier. Confirm the effective runtime settings for both worktrees before dispatch.

Run fixed first, then adaptive. Record run order, exit status, pauses, corrections, approval waits and any manual recovery. Keep the same acceptance checks and include measured recovery in usage and timing. If a recovery turn falls outside the plan export, reconcile it separately from the dedicated run before reporting totals.

## Next action

Plan complete

## Activity

### Verification · M1

- Verified · M1 - Prepare identical TestLean worktrees and freeze the independent acceptance checks.
- Evidence · The worktrees start at the same commit in separate branches. Their Markdown plans match byte for byte. Both baseline `lake build` runs passed and left clean Git status.
- Documentation · Reuse the [independent Lean acceptance file](../../benchmarks.md#historical-lean-results) from the previous benchmark.

### Verification · M2

- Verified · M2 - Expose adaptive Work effort in Cona CLI and verify recommendation and usage export.
- Evidence · Type checks, all 397 tests and the extension bundle passed. Tests cover the explicit continuation requirement, the first Work effort, later recommendations, supported and unsupported levels, and the paired usage export and comparison. The local policy gives Medium, Medium, Medium and Low for the prepared checklist when the model supports those levels.
- Documentation · [Cona CLI options](../../cli.md#run-a-plan) and [benchmark export procedure](../../benchmarks.md).

### Verification · M3

- Verified · M3 - Run the matched fixed and adaptive Cona CLI plans from clean worktrees.
- Evidence · Ran fixed first, then adaptive. The App Server confirmed the same ChatGPT account type, model, default service tier, Workspace Write sandbox, on-request approval policy and user reviewer for both checkouts. Both runs exited 0 after four Work turns and four Medium Guide reviews. Neither had a correction, approval request, pause or recovery during measured work. Guide sign-in took place before Work started.
- Documentation · The two terminal logs and exit records are in `out/reservation-effort`. The first Work turn defines the start of measured elapsed time.

### Verification · M4

- Verified · M4 - Check both outputs independently and compare usage, time and recovery.
- Evidence · Both outputs passed the full build, direct module and example checks, 13 independent Lean assertions and both theorem interface checks. Both proofs use only `propext`. The patch scope matched the fixture requirements, the baseline revision stayed fixed, and `git diff --check` passed in both worktrees. Both exports matched the same baseline revision and objective digest. Their Work counts and efforts reconciled with their dedicated Codex rollouts.
- Documentation · `out/reservation-effort` holds both acceptance logs, the reconciled usage exports and `comparison.json`.

## Results

| Measure | Fixed | Adaptive |
| --- | ---: | ---: |
| Independent Lean acceptance | Passed | Passed |
| Total tokens | 1,442,393 | 1,214,169 |
| Uncached input | 102,195 | 112,847 |
| Cached input | 1,329,504 | 1,091,520 |
| Output | 10,694 | 9,802 |
| Elapsed time | 5m 22.214s | 4m 46.033s |
| Work and Guide turns | 4 + 4 | 4 + 4 |
| Corrections and in-run interventions | 0 | 0 |

| Milestone | Fixed Work | Adaptive recommendation | Adaptive Work | Applied |
| --- | --- | --- | --- | --- |
| M1 | Medium | None, first turn | Medium | — |
| M2 | Medium | None, selected fallback | Medium | — |
| M3 | Medium | Medium | Medium | Yes |
| M4 | Medium | Low | Low | Yes |

The adaptive run was 36.181 seconds faster and used 15.8% fewer total tokens. It used 10.4% more uncached input. Work used 3,632 fewer uncached input tokens, and Guide used 14,284 more. Cached input accounted for most of the difference in total tokens.

For M4, the only Work effort change, Work took 35.89 seconds at Low and 44.72 seconds at Medium. M4 Work used 303,530 total tokens at Low and 409,011 at Medium, with uncached input of 4,232 and 5,123 respectively. The adaptive arm had already gained 25.687 seconds over M1–M3 at identical effort levels. This single sequential pair verifies the policy and the recorded decision. The size of any efficiency gain attributable to Low remains uncertain.

## Run and measure

For a repeat, prepare fresh TestLean worktrees at the recorded baseline. From the Conatus checkout, use an interactive terminal for ChatGPT sign-in and any Work approvals. Run the arms separately. The `--adapt-work-effort` flag and workspace distinguish the two invocations.

```bash
conatus_root=$PWD
fixed_workspace=$(cd ../TestLean/reservation-effort-fixed && pwd -P)
adaptive_workspace=$(cd ../TestLean/reservation-effort-adaptive && pwd -P)
effort_run_dir="$conatus_root/out/reservation-effort"
effort_plan=lean-reservation-ledger.md
effort_flags=(--chatgpt --guide-model gpt-6.2-sol --guide-effort medium
  --work-model gpt-6.2-sol --work-effort medium --workspace-reads --run-until-complete
  --codex-path "$(command -v codex)" --state-dir "$effort_run_dir/state")

npm run --silent cona -- run "$effort_plan" --workspace "$fixed_workspace" "${effort_flags[@]}"
npm run --silent cona -- run "$effort_plan" --workspace "$adaptive_workspace" "${effort_flags[@]}" --adapt-work-effort
```

After completion, run the same commands from each TestLean worktree. Record exit codes, inspect the theorem axiom output and confirm that neither theorem invokes `sorryAx` or introduces any axiom. Review tracked and untracked changes for scope, including the README, which should explain the API and verification commands. Check that the toolchain, dependencies and agent guidance still match the baseline.

```bash
lake build
lake env lean Test1/Reservations.lean
lake env lean Test1/ReservationExamples.lean
lake env lean "$conatus_root/docs/benchmarks/lean-reservation-acceptance.lean"
git diff --check
git status --short
```

Export the verified plans from Conatus. Set `fixed_rollout` and `adaptive_rollout` to the respective dedicated Work rollout paths under `~/.codex/sessions`. Match the starting revision, worktree and turn timestamps. For a recovery that opened a fresh Work thread, add its rollout path to the respective `work` command in chronological order.

```bash
npm run --silent cona -- benchmark "$effort_plan" --workspace "$fixed_workspace" \
  --state-dir "$effort_run_dir/state" > "$effort_run_dir/fixed-plan.json"
npm run --silent cona -- benchmark "$effort_plan" --workspace "$adaptive_workspace" \
  --state-dir "$effort_run_dir/state" > "$effort_run_dir/adaptive-plan.json"

node scripts/goal-benchmark.cjs work "$effort_run_dir/fixed-plan.json" "$fixed_rollout" \
  > "$effort_run_dir/fixed-usage.json"
node scripts/goal-benchmark.cjs work "$effort_run_dir/adaptive-plan.json" "$adaptive_rollout" \
  > "$effort_run_dir/adaptive-usage.json"
node scripts/goal-benchmark.cjs compare-plans "$effort_run_dir/fixed-usage.json" "$effort_run_dir/adaptive-usage.json" \
  > "$effort_run_dir/comparison.json"
```

Compare acceptance, Work and Guide turn counts, cached and uncached input, output, active and elapsed time and approval usage. Include per-milestone recommendations and applied effort, corrections and manual interventions. Report missing evidence or configuration differences with the results.
