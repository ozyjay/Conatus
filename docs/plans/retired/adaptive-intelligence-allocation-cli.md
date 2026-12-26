# Adaptive Intelligence Allocation benchmark and CLI pilot

This archive preserves the original milestones and their evidence. The refactors at `644965d` and `32d2efc` removed the saved-plan CLI and automatic Guide review path used by the pilot. Follow the [current assessment-only plan](../adaptive-intelligence-allocation.md) for new work. The Next action below records where the old plan stopped.

## Goal

Make adaptive intelligence allocation the primary long-term purpose of Conatus: dynamically allocate local and cloud capabilities, reasoning effort and relevant context throughout a task to achieve reliable outcomes with minimum unnecessary resource consumption.

**Next priority** · Evaluate the bounded policy and its baselines. The [Codex versus Cona comparison](../vscode-codex-vs-cona.md) remains a separate benchmark.

[Codebase refactoring](../completed/codebase-refactoring.md) is complete. Context allocation and adaptive execution follow the initial advisory scope.

Maintain the unified Guide/Work experience as the secondary objective and first host for the allocation engine. Continue improving that experience while a suitable unified ChatGPT/Codex interface is unavailable; reassess its role as supported external integrations evolve. Do not recreate Codex execution capabilities unnecessarily.

## Milestones

- [x] M1 - **Establish the Effort Check baseline and define the model and effort recommendation contract**
- [x] M2 - **Recommend and apply a supported model and effort pair in Effort Check**
- [x] M3 - **Evaluate context preparation and allocation quality** — measure brief fidelity, classification accuracy, completed-task quality and total overhead against fixed configurations and existing Effort Check.
- [x] M4 - **Introduce bounded adaptive execution** — prototype opt-in, reviewed policies for eligible subtasks, progressive escalation and de-escalation at supported boundaries; retain explicit destination and approval controls.
- [x] M5 - **Add outcome feedback and budget awareness** — correlate actual usage and verification outcomes with decisions, distinguish estimates from observed data and adapt recommendations within user-approved limits.
- [ ] M6 - **Evaluate and consolidate** — compare end-to-end outcomes with baselines, document trade-offs, verify privacy and failure recovery, and decide whether to retain, revise or disable each adaptive capability.

## Decisions and dependencies

Use the [Effort Check baseline and recommendation contract](../../adaptive-intelligence-allocation.md) when comparing fixed defaults, effort-only advice and model-and-effort recommendations. Work, Guide and reviewed Work previews each use their own capability lists. Keep the checker independent of the execution target. The user applies advice to the current draft, then sends separately.

Keep context preparation, adaptive execution, outcome feedback and budget policies in their later milestones. The [design and evaluation criteria](../../adaptive-intelligence-allocation.md#design-and-evaluation-criteria) retain scope, privacy, verification and measurement requirements. Keep automated blocker recovery in the [Guide and Work redesign](../guide-work-redesign.md).

## Next action

M6 - **Evaluate and consolidate** — compare end-to-end outcomes with baselines, document trade-offs, verify privacy and failure recovery, and decide whether to retain, revise or disable each adaptive capability.

## Activity

### 2026-12-18 · Plan queued

Recorded the agreed strategic direction: adaptive intelligence allocation is the primary objective; unified collaborative and agentic interaction remains the secondary objective. Milestone sequencing and evaluation safeguards are proposed for review at activation. No runtime changes are authorised by this entry.

### 2026-12-20 · Initial Effort Check scope

- Updated · M1 - **Establish the Effort Check baseline and define the model and effort recommendation contract**
- Evidence · The current UX and assessment host validate effort against one selected target. The first delivery keeps the existing explicit apply and Send actions and extends advice to a model and effort pair.

### 2026-12-21 · Verification

- Verified · M1 - **Establish the Effort Check baseline and define the model and effort recommendation contract**
- Evidence · The Work local rules returned Low, High and a focused clarification on the three reference drafts. The failure case produced no suggestion when High was unavailable. All 73 focused checks and all 401 tests in `npm run check` passed. The generated Codex CLI 0.178.0 schema confirmed the relevant catalogue and turn fields.
- Documentation · [Baseline and M2 contract](../../adaptive-intelligence-allocation.md). Live composer checks are part of M2 implementation verification.

### 2026-12-21 · Verification

- Verified · M2 - **Recommend and apply a supported model and effort pair in Effort Check**
- Evidence · All 406 tests and the extension bundle passed. Work, Guide and reviewed Work tests covered applying a pair, rejecting a withdrawn candidate and sending with the chosen pair. The development host showed the live Work catalogue, keyboard disclosure, Escape and Low effort applied to a draft. The Apple checker built and returned a supported pair for the precise edit. ChatGPT assessment stayed on Connecting in the development host, so cross-model Send was verified with fixtures.
- Documentation · [Effort Check UX](../../effort-check.md#composer) and [draft assessment architecture](../../architecture.md#draft-assessment).

### 2026-12-21 · Local evaluation

- Verified · M3 - **Evaluate context preparation and allocation quality** — measure brief fidelity, classification accuracy, completed-task quality and total overhead against fixed configurations and existing Effort Check.
- Evidence · The six conditions produced 72 observations. Model-and-effort advice with original context matched the rubric in 12 of 12 trials and passed nine independent acceptance checks. Fixed Low passed ten. Seven of 12 generated briefs preserved all required facts, and adding preparation lowered accepted results to six while raising total tokens and elapsed time. Keep brief generation and model advice opt-in.
- Documentation · [M3 local evaluation](../../adaptive-intelligence-allocation.md#m3-local-evaluation).

### 2026-12-21 · Bounded allocation verification

- Verified · M4 - **Introduce bounded adaptive execution** — prototype opt-in, reviewed policies for eligible subtasks, progressive escalation and de-escalation at supported boundaries; retain explicit destination and approval controls.
- Evidence · CLI integration dispatched an approved higher-effort checkpoint with the existing model. Policy tests exercised reduction, reported and uncertain evidence, unsupported effort and the approved maximum. Sidebar integration checked explicit opt-in and invalid budgets. Conatus opened its sidebar in the isolated Extension Development Host.
- Documentation · [Bounded Work allocation](../../adaptive-intelligence-allocation.md#m4-and-m5-bounded-work-allocation).

### 2026-12-21 · Budget verification

- Verified · M5 - **Add outcome feedback and budget awareness** — correlate actual usage and verification outcomes with decisions, distinguish estimates from observed data and adapt recommendations within user-approved limits.
- Evidence · CLI integration correlated an escalation with observed test and token records and retained Work evidence when the budget stopped Guide. A live fixture exceeded its 250,000-token cap in its first Work turn. The CLI recorded 786,078 tokens and observed verification, then paused before the next request. Unit checks covered tool and elapsed limits and missing observations.
- Documentation · [Local usage and quality](../../architecture.md#local-usage-and-quality).

### 2026-12-21 · End-to-end local evidence

- Evaluated · M6 - **Evaluate and consolidate** — compare end-to-end outcomes with baselines, document trade-offs, verify privacy and failure recovery, and decide whether to retain, revise or disable each adaptive capability.
- Evidence · The matched local CLI arms paused safely and preserved the existing regression checks. The fixed arm passed independent label and restart checks; existing adaptive effort and bounded allocation passed the label check. Recovery did not replay unresolved Work. A regression test verifies fresh approval for corrections. The named Sol and Astra comparison awaits approval for synthetic requests to the connected Codex account.
- Documentation · [M6 end-to-end evaluation](../../adaptive-intelligence-allocation.md#m6-end-to-end-evaluation).

### 2026-12-21 · Completed bounded repeat

- Evaluated · M6 - **Evaluate and consolidate** — compare end-to-end outcomes with baselines, document trade-offs, verify privacy and failure recovery, and decide whether to retain, revise or disable each adaptive capability.
- Evidence · A fresh repeat completed all three queue milestones with observed tests, passed all independent acceptance checks and kept the same Ollama model at Low, High and Low. The CLI export recorded zero corrections and 1,940,833 reported tokens. The read-only Codex catalogue check confirmed the exact Sol and Astra effort pairs for the pending cloud comparison.
- Documentation · [Matched runs and bounded repeat](../../adaptive-intelligence-allocation.md#matched-runs-after-the-review-repair).

### 2026-12-26 · Historical baseline repeat

- Evaluated · M6 - **Evaluate and consolidate** — compare end-to-end outcomes with baselines, document trade-offs, verify privacy and failure recovery, and decide whether to retain, revise or disable each adaptive capability.
- Evidence · The historical runner at `10a4a8c` used local `qwen4-review:64k` for both Work and Guide. Fixed Low reached Guide completion after resuming and approving the second milestone. The independent verifier passed the label, README, scope and regression checks and failed the restart check because the change saved before recording delivery. The existing adaptive arm paused at its first milestone on both attempts because Guide lacked a recognised standalone test result. The repeat produced no fully accepted baseline.
