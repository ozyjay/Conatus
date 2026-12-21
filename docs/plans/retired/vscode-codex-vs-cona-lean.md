# Codex CLI, VS Code Codex and Cona benchmark

This Lean setup is retired. The [replacement plan](../vscode-codex-vs-cona.md) uses the queue fixture.

## Goal

Compare acceptance, usage and intervention across three local workflows. Run a persistent Goal in the interactive Codex CLI, run the same Goal in the official Codex sidebar in VS Code, and run the equivalent ordered milestones in the Cona sidebar.

## Milestones

- [x] M1 - Prepare three fresh TestLean branches from one shared baseline and freeze the task, acceptance checks and verification evidence requirements.
- [ ] M2 - Verify the interactive CLI and both VS Code sidebars can launch locally with matched model, effort, permissions and usage capture.
- [ ] M3 - Run the fixed goal from the official Codex extension in VS Code and export usage for its dedicated thread.
- [ ] M4 - Run Cona's ordered plan in VS Code and export Work, Guide and any recovery usage.
- [ ] M5 - Run the same fixed goal in the interactive Codex CLI and export usage for its dedicated thread.
- [ ] M6 - Run the same independent checks in all three branches and compare acceptance, usage, time and interventions.

## Decisions and dependencies

**Deferred** · Implement [Adaptive Intelligence Allocation](../adaptive-intelligence-allocation.md) first. Pause benchmark preflights, measured runs and comparisons. A comparison at this stage is unlikely to inform the adaptive implementation. Revisit the benchmark when the adaptive implementation is ready to evaluate.

Start from the TestLean benchmark baseline `72843b7`. Use a fresh worktree and conversation for each arm. Before freezing the task, give all three runners the same requirement to record the exact check command, exit code and case results after each milestone. Keep the independent acceptance file outside all three worktrees. Confirm that Guide can see check evidence in a preflight with a separate fixture.

Run the CLI locally in its checkout and use single-folder VS Code windows for the other two arms. Record the CLI and extension versions, the effective Codex runtime, model, reasoning effort, service tier, account type, sandbox, approval policy and reviewer. Match these where possible and report differences. Disable automatic IDE context in the official extension if the setting is available, and start without unrelated files or selections. Set a fixed Guide model and effort in Cona. Keep adaptive effort and automatic milestone commits off. Run sequentially and record the order, approvals and interventions. Include recovery turns in measured usage.

Set the same fixed goal with `/goal` in the official Codex sidebar and in the interactive CLI. Verify the saved objective before accepting either run as measured. If the multiline objective is submitted as an ordinary message, discard that attempt and restart from a clean baseline. Keep a dedicated export for each measured thread. Run the Cona arm from **Plans → Continue in Guide**. Compare the two Codex Goal runs directly and report Cona against each. Record active and elapsed time separately, and report acceptance before interpreting differences in uncached input, cached input and output.

## Next action

M2 - Verify the interactive CLI and both VS Code sidebars can launch locally with matched model, effort, permissions and usage capture.

## Activity

The [earlier pilot](../completed/standalone-codex-vs-cona-pilot.md) compared Cona with a Codex CLI App Server goal. This benchmark includes a fresh interactive CLI run and a separate Goal run in the official VS Code extension. [Codex Goal mode](https://learn.chatgpt.com/docs/long-running-work)

### Verification · M1

- Verified · M1 - Prepare three fresh TestLean branches from one shared baseline and freeze the task, acceptance checks and verification evidence requirements.
- Evidence · Three clean TestLean worktrees at 015b49bee2ea5cd942a646aafcb63fa5cbe2c2bd passed lake build with Lean 4.37.0-rc2. All use the same checklist and verification evidence instructions.
- Documentation · Worktrees are reservation-vscode-codex, reservation-vscode-cona and reservation-cli under TestLean. The canonical objective is saved locally under out/reservation-three-arm/objective.txt. SHA-256 aa888a3b2098f724b0a281b4266655cc6831c93b6604584c5eac5eb3012df5b7.

Work on the Cona CLI took priority before launching any measured benchmark run.
