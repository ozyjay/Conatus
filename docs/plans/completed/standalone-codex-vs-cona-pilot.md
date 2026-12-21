# Standalone Codex versus Cona pilot

## Goal

Compare a single, fixed standalone Codex goal with Cona running the same ordered Lean reservation ledger milestones. Verify both implementations with one independent acceptance check, then explain any differences in reported model usage, elapsed time and human intervention.

## Milestones

- [x] M1 - Freeze the TestLean benchmark revision, exact shared objective, two isolated branches and independent acceptance checks.
- [x] M2 - Record matched Work model, effort, account, permissions, runtime and baseline checks before either run.
- [x] M3 - Complete the fixed standalone Codex goal in its dedicated branch and export the matching goal usage.
- [x] M4 - Complete the ordered Cona plan in its dedicated branch and export Work and Guide usage.
- [x] M5 - Run identical independent acceptance checks on both results and analyse the matched usage, timing, corrections and intervention.

## Decisions and dependencies

Both TestLean branches start at 72843b7d4c3a33b7e54480a6134e349e15fd130d. Use one fresh thread per runner, the same explicitly selected ChatGPT-backed Work model and Medium effort if both support it. Record the effective model and effort before launch. Use the same Codex CLI, account, machine, toolchain, workspace sandbox and approval settings. Run sequentially. Disable adaptive Work and Guide effort, model-based Effort Check, local Guide review, Guide web search and milestone commits. Keep Guide workspace reads enabled for review. Use a fixed supported Guide effort and record its model and effort separately. Record a pause, retry, correction, approval or other intervention when it happens. Keep each arm's objective and acceptance criteria fixed.

## Next action

Plan complete

## Activity

### Benchmark checkouts

| Runner | TestLean branch | Checkout relative to the Conatus root |
| --- | --- | --- |
| Standalone Codex | `benchmark/reservation-ledger-codex` | `../TestLean/reservation-ledger-codex` |
| Cona in Conatus | `benchmark/reservation-ledger-cona` | `../TestLean/reservation-ledger-cona` |

Each checkout contains `docs/plans/lean-reservation-ledger.md`. The TestLean `benchmark/reservation-ledger-base` branch preserves the common start. Use a fresh pair of branches from that baseline if the pilot needs repeating.

### M2 run configuration

In both checkouts run `git status --short`, `git rev-parse HEAD`, `lake --version` and `lake build`. Record tool and environment versions, the selected settings, and the Conatus commit under test. Confirm that Cona can connect to the same Work account and select the same model and effort as standalone Codex. Use a trusted local single-folder Extension Development Host for Cona. Enable local usage history before starting. Record which arm runs first because account usage and provider caching can vary over time.

### M3 standalone run

Start a fresh standalone Codex session from its checkout. Set a single Codex goal using the exact contents of `out/lean-reservation-pilot/objective.txt`. The objective is the plan Goal, the line `Acceptance criteria`, the three original titles each prefixed with `- `, the line `Decisions and dependencies`, and the full plan notes, joined with LF. Its SHA-256 is `9d9cf253acd1b9f92c08e1f6d0f4a7ca18ee90046936c9389686ad5dce889e1a`. Keep general conversation out of this session. Wait for the goal to reach complete and identify the rollout belonging to that thread.

From the Conatus root, write the portable usage export to the ignored output directory.

```sh
node scripts/goal-benchmark.cjs goal /path/to/standalone-rollout.jsonl > out/lean-reservation-pilot/goal.json
```

### M4 Cona run

Open the Cona checkout in the Extension Development Host. In a fresh Guide and Work conversation, choose **Plans → Lean reservation ledger benchmark → Continue in Guide**. Review the first milestone and select **Automate → Run until complete** with the settings above. Approve the run once. If Cona pauses, record the evidence and intervention before acting. If it cannot complete, record the failure and retained usage before considering a repeat.

After Guide verifies the final milestone, use **Conatus: Export Plan Benchmark** on the completed plan and save the JSON as `out/lean-reservation-pilot/plan.json`. Keep the matching dedicated Work rollout for response-level reconciliation. If Work changes threads, record each rollout in chronological order.

### M5 acceptance and measurement

Use the [benchmark procedure](../../benchmarks.md#compare-a-plan-with-a-standalone-codex-goal) for the usage reconciliation.

Run `lake build`, `lake env lean Test1/Reservations.lean`, `lake env lean Test1/ReservationExamples.lean` and `git diff --check` in each checkout. Run `lake env lean /absolute/path/to/Conatus/docs/benchmarks/lean-reservation-acceptance.lean` from each checkout. The [acceptance file](../../benchmarks.md#historical-lean-results) checks public imports, event sequences and the theorem interfaces. Inspect the theorem axiom output for `sorryAx` and unexpected axioms. Confirm that the dependency pins and agent guidance match the starting commit. Record check exit codes and final diff scope before examining the usage delta.

```sh
npm run --silent benchmark:goal -- compare out/lean-reservation-pilot/plan.json out/lean-reservation-pilot/goal.json /path/to/cona-work-rollout.jsonl > out/lean-reservation-pilot/comparison.json
```

Verify that the available Work effort records agree across arms in addition to the script's checks for objective digest, starting revision and model. Report per-arm acceptance, uncached input, cached input, output, total tokens, active time, elapsed time, approvals, retries, corrections and human interventions. Include Cona's Guide review usage alongside its Work usage and break out both. Report the absolute and percentage deltas when a baseline is available. Record missing or incomparable measurements explicitly. Keep raw session rollouts and account data out of Git. Treat any result as one pilot observation.

### Verification · M1

- Verified · M1 - Freeze the TestLean benchmark revision, exact shared objective, two isolated branches and independent acceptance checks.
- Evidence · Both clean branches match 72843b7d4c3a33b7e54480a6134e349e15fd130d, the plan files compare byte for byte, and lake build completed seven jobs in each checkout with Lean 4.37.0-rc2. The prepared goal matches the Conatus exporter objective and digest. All 12 benchmark and project plan tests passed.
- Documentation · The TestLean plan supplies three ordered milestones and the shared contract. This coordination plan identifies the held-out acceptance file and how to run and analyse both arms.

### Work · M2 preflight

Milestone · M2 - Record matched Work model, effort, account, permissions, runtime and baseline checks before either run.

Both clean checkouts still resolve to the benchmark baseline. A read-only connection through Codex CLI 0.178.0 confirmed a signed-in ChatGPT account and GPT-6.2 Sol (`gpt-6.2-sol`) with Medium available from both checkout roots. Conatus commit 20f55a4 was bundled and loaded in the Extension Development Host for the Cona checkout. Guide and the live sidebar settings still need confirmation before dispatch.

The Cona sidebar connected to ChatGPT Guide with GPT-6.2 Sol, and Work displayed Medium effort in the benchmark checkout with a fresh thread. Disabled Guide web search and enabled 30-day local usage retention. Automatic approval review rejected enabling Guide workspace reads pending explicit permission to share file names, search matches and excerpts with OpenAI. Repository skills access stayed off. Both runs remain pending.

The user approved Guide workspace reads for the Cona checkout. Verified that the sidebar enabled it with web search and repository skills disabled. Cona showed GPT-6.2 Sol and Medium for both Work and Guide review, and the automatic review effort checkbox was off. The pilot has reached two approval prompts before either goal dispatched. Cona's automatic Work continuation requires explicit approval. Standalone Codex's folder trust prompt applies to the parent TestLean repository because the benchmark checkout is a linked worktree.

### Verification · M2

- Verified · M2 - Record matched Work model, effort, account, permissions, runtime and baseline checks before either run.
- Evidence · Both arms use Codex CLI 0.178.0, ChatGPT-backed gpt-6.2-sol at Medium, Workspace Write and on-request approvals. Cona also uses gpt-6.2-sol at fixed Medium for Guide review. Web search, repository skills reads, adaptive effort and milestone commits were disabled. The user approved the scoped workspace reads, sequential continuation and TestLean repository trust.
- Documentation · Recorded the live preflight settings in this plan.

The terminal initially sent the pasted goal as a normal prompt. That turn was interrupted and its only generated file was preserved outside the benchmark checkout. After confirming a clean baseline, the standalone CLI App Server set the exact goal, confirmed its digest, and automatically started a fresh Codex thread. The first turn is excluded from measured usage.

### Verification · M3

- Verified · M3 - Complete the fixed standalone Codex goal in its dedicated branch and export the matching goal usage.
- Evidence · The dedicated CLI rollout matches the baseline, objective digest and Medium Work effort. The saved goal reached complete and the one measured turn finished without an approval request. The independent build, module, examples and acceptance checks passed. Both proved theorems depend on Lean’s standard propext axiom.
- Documentation · The CLI 0.178.0 rollout recorded the initial goal but omitted the terminal goal event. Verified the persisted terminal state with thread/goal/get and used the benchmark parser to reconcile the original rollout counters. Saved the portable export as out/lean-reservation-pilot/goal.json.

### Cona M1 intervention

Work finished M1 successfully, including separate Lean module, targeted build, temporary edge-case and full build commands. The automatic Guide review paused because the structured Work summary did not recognise Lake commands or expose their exit codes. I recovered the command results from the Work rollout and sent one manual Guide message with the attached completed Work exchange, without changing the task or implementation. Count that message and any recovery review as Cona overhead.

The recovery review did not receive the earlier manual Guide message as structured evidence and paused again. I ran one direct, verification-only Work follow-up in the original Work thread. It passed and reported a recognised test result. The Resume dialog lists the resulting summary, but automatic approval review blocked giving it to Guide without permission specific to that summary. Interim usage is in out/lean-reservation-pilot/cona-partial.json and includes the original Work, the direct verification, both automated reviews and the manual Guide message.

The user approved sharing the direct verification summary and subsequent verification summaries for this TestLean pilot. VS Code focus had returned to the main Conatus window, so no recovery action was taken there.

Sharing the recognised Work summary let Guide see the test pass report, but it still paused because that summary omitted the Lake commands and individual outcomes. A second verification-only Work follow-up saved the evidence in docs/reservation-verification.md. Guide then verified M1. Resume restored review authority only. Re-enabling automatic continuation would also select local milestone commits by default, which approval review rejected. I continued with Review each task and instructed M2 to append its exact check results to the evidence file. Count both recovery attempts and the manual dispatch in the pilot findings.

### Verification · M4

- Verified · M4 - Complete the ordered Cona plan in its dedicated branch and export Work and Guide usage.
- Evidence · Guide verified and archived all three milestones. The shared objective digest, baseline revision and Work model match the standalone export. All observed Work and Guide turns used Medium.
- Documentation · Exported the plan using the same plan benchmark function as the VS Code command. Reconciled Work against its dedicated rollout. Added two direct Work follow-ups and one direct Guide message from the same benchmark session to the comparison with interventions.

### Verification · M5

- Verified · M5 - Run identical independent acceptance checks on both results and analyse the matched usage, timing, corrections and intervention.
- Evidence · Both checkouts passed the same public import, 13 independent case assertions, theorem interface examples, module and examples checks, full build and whitespace check. The two theorems in each output depend only on propext. Neither arm changed the pins, basic module or agent guidance. The comparison command reproduced the reported deltas.
- Documentation · The table below records the measured costs of the pilot. The ignored output folder contains goal.json, plan.json, plan-with-interventions.json and comparison.json.

### Results

| Measure | Standalone Codex | Cona | Cona ÷ standalone |
| --- | ---: | ---: | ---: |
| Independent acceptance | Passed | Passed | |
| Reported tokens | 348,973 | 1,361,966 | 3.90× |
| Uncached input | 18,609 | 136,525 | 7.34× |
| Cached input | 327,098 | 1,213,540 | 3.71× |
| Output | 3,266 | 11,901 | 3.64× |
| Active time | 1m 36s | 6m 05s | 3.80× |
| Elapsed time | 1m 36s | 19m 40s | 12.27× |
| Model turns | 1 | 12 | |

Cona's five Work turns used 1,247,715 tokens, including two direct verification follow-ups. Its seven Guide turns used 114,251 tokens, including six automated reviews and one manual Guide message. There were three blocked Guide reviews, no formal correction proposals and no in-run Codex approval responses in either arm. The three direct follow-up turns used 268,655 tokens. Guide accounted for 107,586 of the extra 117,916 uncached input tokens.

Both implementations met the same independent checks. Cona's review caught an evidence gap in the Work summary. The Lean checks had already succeeded. The additional work established evidence Guide could inspect, and the review identified no implementation defect. Recovery led to two manually approved milestone dispatches and an explicit evidence file in the Cona checkout. The elapsed time includes pauses and approval handling. Active time counts overlapping requests once.

Standalone Codex was more efficient for this bounded task. Cona supplied a richer milestone audit trail, with extra work caused by missing structured Lake evidence. This single sequential pilot includes the actual recovery cost. It cannot estimate Cona's uninterrupted performance, cache-rate effects across repeated runs, or billing and subscription usage. The discarded terminal preflight is outside the table. The standalone measured arm used the CLI's persisted Goal through App Server. Cona used the development sidebar throughout.
