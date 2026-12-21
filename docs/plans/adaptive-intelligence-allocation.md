# Adaptive Intelligence Allocation

## Goal

Make adaptive intelligence allocation the primary long-term purpose of Conatus: dynamically allocate local and cloud capabilities, reasoning effort and relevant context throughout a task to achieve reliable outcomes with minimum unnecessary resource consumption.

**Next priority** · Implement this plan, starting with model and effort recommendations in Effort Check. Defer further benchmark testing and [Codex versus Cona comparisons](vscode-codex-vs-cona.md) until the adaptive implementation is ready to evaluate. Keep the focused verification needed to deliver each milestone.

[Codebase refactoring](completed/codebase-refactoring.md) is complete. Context allocation and adaptive execution follow the initial advisory scope.

Maintain the unified Guide/Work experience as the secondary objective and first host for the allocation engine. Continue improving that experience while a suitable unified ChatGPT/Codex interface is unavailable; reassess its role as supported external integrations evolve. Do not recreate Codex execution capabilities unnecessarily.

## Milestones

- [x] M1 - **Establish the Effort Check baseline and define the model and effort recommendation contract**
- [x] M2 - **Recommend and apply a supported model and effort pair in Effort Check**
- [ ] M3 - **Evaluate context preparation and allocation quality** — measure brief fidelity, classification accuracy, completed-task quality and total overhead against fixed configurations and existing Effort Check.
- [ ] M4 - **Introduce bounded adaptive execution** — prototype opt-in, reviewed policies for eligible subtasks, progressive escalation and de-escalation at supported boundaries; retain explicit destination and approval controls.
- [ ] M5 - **Add outcome feedback and budget awareness** — correlate actual usage and verification outcomes with decisions, distinguish estimates from observed data and adapt recommendations within user-approved limits.
- [ ] M6 - **Evaluate and consolidate** — compare end-to-end outcomes with baselines, document trade-offs, verify privacy and failure recovery, and decide whether to retain, revise or disable each adaptive capability.

## Decisions and dependencies

Use the [Effort Check baseline and recommendation contract](../adaptive-intelligence-allocation.md) when comparing fixed defaults, effort-only advice and model-and-effort recommendations. Work, Guide and reviewed Work previews each use their own capability lists. Keep the checker independent of the execution target. The user applies advice to the current draft, then sends separately.

Keep context preparation, adaptive execution, outcome feedback and budget policies in their later milestones. The [design and evaluation criteria](../adaptive-intelligence-allocation.md#design-and-evaluation-criteria) retain scope, privacy, verification and measurement requirements. Keep automated blocker recovery in the [Guide and Work redesign](guide-work-redesign.md).

## Next action

M3 - **Evaluate context preparation and allocation quality** — measure brief fidelity, classification accuracy, completed-task quality and total overhead against fixed configurations and existing Effort Check.

## Activity

### 2026-12-18 · Plan queued

Recorded the agreed strategic direction: adaptive intelligence allocation is the primary objective; unified collaborative and agentic interaction remains the secondary objective. Milestone sequencing and evaluation safeguards are proposed for review at activation. No runtime changes are authorised by this entry.

### 2026-12-20 · Initial Effort Check scope

- Updated · M1 - **Establish the Effort Check baseline and define the model and effort recommendation contract**
- Evidence · The current UX and assessment host validate effort against one selected target. The first delivery keeps the existing explicit apply and Send actions and extends advice to a model and effort pair.

### 2026-12-21 · Verification

- Verified · M1 - **Establish the Effort Check baseline and define the model and effort recommendation contract**
- Evidence · The Work local rules returned Low, High and a focused clarification on the three reference drafts. The failure case produced no suggestion when High was unavailable. All 73 focused checks and all 401 tests in `npm run check` passed. The generated Codex CLI 0.178.0 schema confirmed the relevant catalogue and turn fields.
- Documentation · [Baseline and M2 contract](../adaptive-intelligence-allocation.md). Live composer checks are part of M2 implementation verification.

### 2026-12-21 · Verification

- Verified · M2 - **Recommend and apply a supported model and effort pair in Effort Check**
- Evidence · All 406 tests and the extension bundle passed. Work, Guide and reviewed Work tests covered applying a pair, rejecting a withdrawn candidate and sending with the chosen pair. The development host showed the live Work catalogue, keyboard disclosure, Escape and Low effort applied to a draft. The Apple checker built and returned a supported pair for the precise edit. ChatGPT assessment stayed on Connecting in the development host, so cross-model Send was verified with fixtures.
- Documentation · [Effort Check UX](../effort-check.md#composer) and [draft assessment architecture](../architecture.md#draft-assessment).
