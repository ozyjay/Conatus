# Local Qwen4 Lean inventory benchmark with a simpler proof

## Goal

Compare standard Codex CLI Goal and Cona CLI on the same local Qwen4 inventory plan. Measure independent completion, usage, time and recovery across two run orders. The proof milestone asks for a single theorem that empty replay returns the original ledger.

## Milestones

- [x] M1 - Prepare and build four clean worktrees with the simpler inventory proof contract.
- [x] M2 - Verify the frozen replacement objective, local settings and paused standalone Goals.
- [x] M3 - Run the first matched pair with standard Codex first and Cona second.
- [x] M4 - Run the second matched pair with Cona first and standard Codex second.
- [x] M5 - Check all outputs independently and compare completion, usage, time and rework.

## Decisions and dependencies

All four TestLean worktrees start at `acc804490e98d4163dd3030d7e9f3b1435c3b6f3` and use `docs/plans/inventory-transactions.md`, `docs/inventory-contract.md`, Lean 4.37.0-rc2 and cached Lake dependencies. The shared checker retains 30 inventory assertions and verifies the `replay_empty` theorem interface and axioms. Use the exact objective in `out/inventory-simple/goal.txt` and the local launcher, preflight and warm-up scripts in that directory.

Run sequentially on this Mac. Keep the same local `qwen4-code:64k` tag, pinned digest and 65,536-token context for Work and Guide. The launcher configures Codex CLI 0.178.0 with High reasoning, compaction at 50,000 tokens, Workspace Write, on-request approvals and the user reviewer. It disables web search, Work shell networking and enabled external tools. Guide runs at High with workspace reads. Cona automatic continuation is on. Adaptive effort and local milestone commits are off.

Record warm-up outside measured work. Measure from first dispatch through completion or interruption. Include recovery turns and approval waits. Verify independently before comparing, and retain partial outcomes when a runner stops early.

## Next action

Plan complete

## Activity

This replaces the [original capacity-proof benchmark](../retired/local-qwen4-lean-inventory.md). The interrupted original run and its trace stay in the original worktree and output directory. The replacement results use a separate baseline.

### Verification · M1

- Verified · M1 - Prepare and build four clean worktrees with the simpler inventory proof contract.
- Evidence · All four clean worktrees passed `lake build` at the same replacement revision. The behaviour assertions match the original acceptance file byte for byte. The new `replay_empty` interface compiled in a scratch Lean check.
- Documentation · The replacement theorem appears in TestLean's inventory contract and the [independent acceptance file](../../benchmarks.md#historical-lean-results).

### Verification · M2

- Verified · M2 - Verify the frozen replacement objective, local settings and paused standalone Goals.
- Evidence · Both standalone Goals were saved paused with the same 2,756-character objective and zero tokens. All four worktrees passed the local settings check. The first measured arm's warm receipt records the pinned Qwen4 digest and 65,536-token context.
- Documentation · The frozen objective, prepared Goal IDs and warm receipts are under `out/inventory-simple`.

### Verification · M3

- Verified · M3 - Run the first matched pair with standard Codex first and Cona second.
- Evidence · Standard Codex completed and passed all independent checks. Cona verified two milestones and paused after M3 Work. The initial Guide documentation field was 617 characters and the retry's evidence field was 932 characters. Both exceeded the 600-character limit. The retry paused again and independent acceptance was incomplete. Neither run requested in-run command approval.
- Documentation · The first pair's portable usage, acceptance logs and Guide retry log are in `out/inventory-simple`.

### Verification · M4

- Verified · M4 - Run the second matched pair with Cona first and standard Codex second.
- Evidence · Cona completed its first Work turn and paused at M1. Guide proposed continuing without the required next-task instructions. Its retry reply failed JSON parsing. Standalone Codex ran second and completed all six milestones without an in-run approval.
- Documentation · The second pair's portable usage, acceptance logs and Guide retry log are in `out/inventory-simple`.

### Verification · M5

- Verified · M5 - Check all outputs independently and compare completion, usage, time and rework.
- Evidence · Both standalone outputs passed the full build, module checks, 30 behavioural assertions and `replay_empty` interface check. Both proofs use no axioms. The Cona outputs failed the full independent acceptance suite after pausing. All four usage records matched the frozen goal, initial revision, Qwen4 tag and High Work effort. Both Cona attempts included one recovery review at High.
- Documentation · `out/inventory-simple/comparison.json` contains the portable comparison for all four arms. Each arm has its own reconciled usage report and acceptance log.

## Results

| Order | Runner | Outcome | Elapsed | Total tokens | Uncached input | Output | Work + Guide turns |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Standard Codex | Passed, 6 of 6 | 15m 10.795s | 1,405,244 | 71,751 | 43,569 | 1 + 0 |
| 2 | Cona | Paused, 2 of 6 verified | 1h 05m 15.635s | 3,091,772 | 349,501 | 194,981 | 3 + 4 |
| 3 | Cona | Paused, 0 of 6 verified | 6m 44.197s | 618,573 | 23,070 | 15,981 | 1 + 2 |
| 4 | Standard Codex | Passed, 6 of 6 | 10m 01.195s | 1,539,932 | 92,682 | 27,341 | 1 + 0 |

Totals include cached input. Cona elapsed time includes the pauses before the two recovery launches. In the longer Cona arm, Work took 55m 44.718s and accounted for 2,873,906 tokens. Guide took 8m 38.054s including the retry. In the shorter Cona arm, Work took 4m 28.946s and Guide took 56.307s across both review attempts. Both Cona outcomes are partial costs of attempts that ended before verified completion.

Standard Codex reached independent acceptance in both run orders with the simpler proof. Both Cona attempts stopped at Guide review validation after Work returned. The longer Cona arm also accumulated substantial rework in the Lean checks before the review. The observed completion advantage applies to this fixture, model and configuration.

## Run order

| Order | Runner | TestLean branch |
| ---: | --- | --- |
| 1 | Standard Codex CLI Goal | `benchmark/inventory-simple-r1-codex` |
| 2 | Cona CLI | `benchmark/inventory-simple-r1-cona` |
| 3 | Cona CLI | `benchmark/inventory-simple-r2-cona` |
| 4 | Standard Codex CLI Goal | `benchmark/inventory-simple-r2-codex` |

From the Conatus root, set `inventory_arm` to the branch suffix for the current arm. Check the runtime settings and confirm the warm digest and context before each dispatch.

```bash
inventory_out="$PWD/out/inventory-simple"
inventory_model=qwen4-code:64k
inventory_workspace=$(cd "../TestLean/inventory-simple-$inventory_arm" && pwd -P)
node "$inventory_out/prepare-goal.cjs" "$inventory_arm"
node "$inventory_out/warm.cjs" > "$inventory_out/$inventory_arm-warm.json"
```

For standard Codex, open the prepared paused Goal and choose **Resume goal**. Use its original checkout and preserve its objective.

```bash
"$inventory_out/codex-local" --oss --local-provider ollama -m "$inventory_model" \
  --no-daemon -C "$inventory_workspace" resume "$(cat "$inventory_out/$inventory_arm-thread.txt")"
```

For Cona, dispatch the saved plan from the dedicated worktree.

```bash
npm run --silent cona -- run inventory-transactions.md --workspace "$inventory_workspace" \
  --ollama "$inventory_model" --guide-effort high --workspace-reads --run-until-complete \
  --codex-path "$inventory_out/codex-local" --state-dir "$inventory_out/state"
```

## Verify and compare

Run `node out/inventory-simple/verify.cjs "$inventory_arm"` for each arm after it ends. The script runs Lake checks, the [independent acceptance file](../../benchmarks.md#historical-lean-results), the axiom check and Git scope checks from that worktree. Retain its acceptance log. Record all reported milestones, corrections, approvals and manual recovery alongside the portable usage data.

Use `export-goal.cjs` and `export-cona.cjs` from the same output directory to extract usage. Run `compare-batch.cjs` to check the shared objective, revision and model and summarise both run orders with incomplete outcomes and measured partial usage.
