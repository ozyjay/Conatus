# Local Qwen4 Lean inventory benchmark

This plan is retained as a historical record. Use the [queue fixture](../../benchmarks.md#prepare-the-queue-fixture) for new comparisons.

## Goal

Test whether Cona CLI reaches independently verified completion with less time, token use or rework than a standard Codex CLI Goal on a longer Lean plan. Run Work through the same local Qwen4 model in both arms and include Cona Guide in the workflow totals.

## Milestones

- [x] M1 - Prepare the shared Lean inventory contract, six-milestone plan and four clean matched worktrees.
- [x] M2 - Verify local Qwen4 warm-up, Codex Goal preparation and Work and Guide usage capture.
- [ ] M3 - Run the first matched pair with standard Codex first and Cona second.
- [ ] M4 - Run the second matched pair with Cona first and standard Codex second.
- [ ] M5 - Verify all available outputs independently and compare completion, usage, time and rework.

## Decisions and dependencies

The TestLean branches start at `c0390ae6c8261f54e6aa2de113b13424f8e14d7e` with Lean 4.37.0-rc2 and cached Lake dependencies. The checklist is `docs/plans/inventory-transactions.md` and the exact API and theorem interfaces are in `docs/inventory-contract.md`. Use the frozen objective in `out/inventory-local/goal.txt` for each standalone Goal.

Run sequentially on this Mac using Ollama 0.40.24, Codex CLI 0.178.0 and local `qwen4-code:64k` at digest `9e39e8371f2b6d626818eb47865cfc5a0a948d91e0f40e7ffee32535d285be37`. The launcher sets a 65,536-token Codex context, a 50,000-token compaction threshold and High reasoning in Codex configuration. Cona Guide uses the same Ollama tag at High with workspace reads. Keep Work effort fixed in both arms and verify the effort reported by the runtime. Keep Cona's adaptive Work and Guide effort and local commits off. Use automatic continuation after verified milestones.

Keep Workspace Write, on-request approvals and the user reviewer in both runners. The benchmark launcher switches off web search, Work shell networking and enabled external tools for this test. Use clean worktrees and fresh threads. Recheck the settings before dispatch and warm the model before each arm. Count measured Work, Guide, corrections, pauses and interventions. Record setup and independent verification separately from the measured run.

## Next action

Superseded by the [simpler-proof benchmark](../completed/local-qwen4-lean-inventory-simple.md).

## Activity

### Original run stopped

The first standalone Codex Goal was paused and its terminal closed at the maintainer's request during the proof milestone. It recorded the first four milestones and tried the capacity proofs. The interrupted run used 1,687,089 reported tokens over 31m 42.389s, with one in-run approval. The portable partial report is `out/inventory-local/r1-codex-usage.json`. The other three original arms remained unstarted. The replacement uses a separate baseline and run directory.

### Verification · M1

- Verified · M1 - Prepare the shared Lean inventory contract, six-milestone plan and four clean matched worktrees.
- Evidence · All four worktrees passed `lake build` with the same scaffold and local dependencies. The plans match byte for byte. The independent acceptance file compiled against a disposable reference with theorem signatures and rejected deliberate retry and replay-index errors. The runner worktrees start with only the inventory types and contract.
- Documentation · The [historical independent checker](../../benchmarks.md#historical-lean-results) contains 30 behavioural assertions and four theorem interface and axiom checks.

### Verification · M2

- Verified · M2 - Verify local Qwen4 warm-up, Codex Goal preparation and Work and Guide usage capture.
- Evidence · Ollama reported the pinned GPU-loaded model and 65,536-token context. A standalone Codex smoke returned the requested marker and a usage record. A separate Cona smoke verified its milestone and exported token counts for Work and Guide. The two standalone Goals were saved paused and their persisted objectives matched the frozen 2,803-character brief with zero tokens used. Settings checks passed in all four worktrees.
- Documentation · `out/inventory-local` holds the warm-up check, local launcher, paused Goal IDs, frozen objective and portable smoke report. The proof of readiness and smoke requests are outside the measured arms.

## Run order

| Order | Runner | TestLean branch |
| ---: | --- | --- |
| 1 | Standard Codex CLI Goal | `benchmark/inventory-local-r1-codex` |
| 2 | Cona CLI | `benchmark/inventory-local-r1-cona` |
| 3 | Cona CLI | `benchmark/inventory-local-r2-cona` |
| 4 | Standard Codex CLI Goal | `benchmark/inventory-local-r2-codex` |

Start from the Conatus root. Set `inventory_arm` to the branch suffix for the current arm. The warm-up verifies the loaded digest and context and extends residency for 30 minutes. Save the receipt before starting the clock. Use one arm at a time and keep other inference workloads off during measurements.

```bash
inventory_root=$PWD
inventory_out="$inventory_root/out/inventory-local"
inventory_model=qwen4-code:64k
inventory_plan=inventory-transactions.md
inventory_workspace=$(cd "../TestLean/inventory-local-$inventory_arm" && pwd -P)

node "$inventory_out/prepare-goal.cjs" "$inventory_arm"
node "$inventory_out/warm.cjs" > "$inventory_out/$inventory_arm-warm.json"
```

For a standalone arm, open its prepared thread and use `/goal resume` to start the registered objective. Confirm the displayed local model and the active Goal. Use the interactive terminal so approval waits and any human intervention are observable. [Codex Goal commands](https://learn.chatgpt.com/docs/cli/slash-commands#set-or-view-a-task-goal-with-goal)

```bash
"$inventory_out/codex-local" --oss --local-provider ollama -m "$inventory_model" \
  -C "$inventory_workspace" resume "$(cat "$inventory_out/$inventory_arm-thread.txt")"
```

For a Cona arm, run the saved plan in the matching worktree. Keep the same launcher and state directory on recovery.

```bash
npm run --silent cona -- run "$inventory_plan" --workspace "$inventory_workspace" \
  --ollama "$inventory_model" --guide-effort high --workspace-reads --run-until-complete \
  --codex-path "$inventory_out/codex-local" --state-dir "$inventory_out/state"
```

## Verify and compare

Run the same independent checks from each worktree. Record incomplete milestones, exit status and any intervention. Inspect the four axiom reports for `sorryAx` and unexpected axioms. Check that the contract, toolchain, dependencies and agent guidance match the baseline and that final changes stay within the inventory task and its evidence. Record which defects Guide identifies, the milestone where each surfaced and the observed correction or recovery.

```bash
lake build
lake env lean Test1/Inventory/Examples.lean
lake env lean "$inventory_root/docs/benchmarks/lean-inventory-acceptance.lean"
git diff --check
git status --short --untracked-files=all
```

Use the [portable benchmark procedure](../../benchmarks.md#compare-a-plan-with-a-standalone-codex-goal). Export each completed Cona plan with `npm run --silent cona -- benchmark` and its run's workspace and state directory, then reconcile its dedicated Work rollout with `work`. Export each standalone Goal with `goal`. If the terminal event is missing, verify the persisted Goal status before reconciling the Work rollout. Check model, revision, objective digest and reported efforts before comparing. A failed or paused arm still contributes an outcome, elapsed time and any available observed usage. Record missing counters separately.

Compare each pair's independent acceptance, time from first dispatch to final completion, reported Work and Guide input and output tokens, cache counts when supplied, and time and changes spent on recovery. Report each arm's result and agreement across run orders. The primary test is the workflow comparison on this local model.
