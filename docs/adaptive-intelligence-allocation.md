# Adaptive Intelligence Allocation design

[Project plan](plans/adaptive-intelligence-allocation.md)

## M1 Effort Check baseline

The baseline uses the default local rules in Work mode at repository revision `d2c3484`, with Node.js 24.15.0, automatic assessment, no attachment or history, and a fixture target that supports Low, Medium and High and defaults to Medium. Run `node --test test/composer.test.mjs` to reproduce the three core assertions.

| Draft | Observed advice | Work identified |
| --- | --- | --- |
| Rename the Retry button to Try again in the failed-job dialog. | Low | Find the affected text, update it and verify the label in context. |
| Find out why queue jobs sometimes run twice after a worker restarts. | High | Trace the relevant code paths, test possible causes and verify the explanation. |
| Improve the queue worker. | “What outcome should take priority: reliability, performance or simpler code?” | Resolve the intended outcome before deciding the work. |

With only Low and Medium, the intermittent failure produces no suggestion. With no known effort levels, both clear drafts produce no suggestion. The clarification is available in both cases. These observations cover classification and capability filtering with a fixture. Live provider quality, usage and latency are unmeasured.

The existing model-based checkers receive the selected target's supported efforts and can return effort advice, a clarification or no suggestion. Applying effort updates the draft selection. Send uses the selected effort independently and the host validates the submission. The current Work model picker saves its selection as a preference, so applying draft advice in M2 needs a separate way to select a model for one draft. [Current draft assessment](architecture.md#draft-assessment)

## M2 model and effort recommendation contract

### Inputs and result

Effort Check assesses the intended outcome, the work and the verification it calls for. The assessment snapshot includes the draft, destination and selected target, the active provider's eligible capabilities and any context the checker already receives. Work uses its workspace and thread. Guide uses its conversation and research access. A reviewed Work task uses its own preview, model selection, destination and approved context. Keep the trigger, checker and context limits for each surface.

The owner of the destination catalogue provides the effective selected model and eligible model IDs with their own supported effort values. Use the same account, provider and permissions that would execute the draft. Exclude unavailable, hidden or rejected alternatives and alternatives with unknown effort support. A local or custom backend that exposes only the current model can still give effort-only advice when that model's capabilities are known. If it supplies no supported effort values, it can still ask a clarifying question.

| Result | Meaning and presentation |
| --- | --- |
| Recommendation | Carry the target model ID, one supported effort, a purpose, a work summary and a short reason. If the checker supplies effort-only advice, resolve it to the snapshot's selected model and keep the existing **Use High** style of action. When advice changes the model, show one action such as **Use GPT‑6.2 Sol · Medium**. Resolve display names from the catalogue. |
| Clarification | Ask one focused question when a missing decision would change the work. Show **Clarify goal** and offer no apply action. |
| No suggestion | Use for incomplete drafts, unknown effort support or a recommendation that fails exact pair validation. Keep the current selection available for Send. Checker failure and cancellation use the existing assessment lifecycle. |

Retain the selected model when it fits. Suggest an alternative when the work and verification needs, or established capability, latency or usage evidence, justify it. Evaluate effort independently for each model. When evidence for changing models is insufficient, use effort-only advice if a suitable value exists for the selected target. Local rules can keep their current effort-only classification. An invalid alternative cannot donate its effort to another model. The checker keeps its separate model and settings. Use the existing assessment inputs and consent boundaries, with no tools or new context sharing.

### Validate, apply and send

1. The host validates model-based advice against the assessment snapshot. Each surface also checks freshness and support before displaying or applying a result. Invalidate advice on a draft edit, destination or mode switch, provider or checker change, trigger change, selected model change, candidate catalogue change, or relevant context change. Context includes completed history, permissions, attached context, linked corrections and the effective plan milestone where applicable. Keep request and check identifiers so cancelled or late results cannot replace current advice.
2. **Use** validates the whole pair against current destination capabilities and updates the visible model and effort together for the draft. A failed validation leaves both selections intact and offers a fresh check. Keep the user's saved model and effort preferences. Ordinary edits clear the advice and keep the applied selection for the current draft. An explicit model selection supersedes the applied pair. A mode or destination switch restores the selection for that surface.
3. **Send** takes the committed model and effort together when pressed, even if a check is pending. Validate them for that destination before dispatch. If the applied pair is no longer supported, keep the draft and prompt the user to review the selection. Never substitute a model or effort for that submission. On acceptance, restore preferences for the next draft and preserve edits and selection changes made after Send. On rejection, preserve the draft and its selection for review. The reviewed Work preview keeps its own pair and follows the same rules for **Run in Codex**.

Use the destination capability lookup and existing per-draft effort and submission lifecycle. A draft-scoped model override needs explicit host validation because Work currently accepts only the session's selected model. The Work turn must carry the effective model and effort explicitly each time because Codex keeps overrides on the thread. The public docs and a schema generated with local CLI 0.178.0 confirm that `model/list` supplies per-model effort capabilities and `turn/start` accepts both settings. [Codex App Server](https://learn.chatgpt.com/docs/app-server#models)

### M2 acceptance checks

- Test the recommendation parser and capability filtering with the three baseline drafts, two models with different effort sets, an unsupported pair, a withdrawn candidate and an unknown capability. Confirm one focused question for ambiguity and effort-only advice when the selected model fits.
- Exercise Work from pending check through Send, and from valid advice through Apply and Send. Check late results after a draft, mode, context or catalogue change, and rejection if live support changes between Apply and Send. Verify that updates are atomic, the route stays explicit, preferences survive acceptance and a rejected submission retains the draft. Cover Guide and reviewed Work isolation when those surfaces adopt the contract.
- In the VS Code Extension Development Host, verify the compact chip and keyboard disclosure in a narrow sidebar, Escape, checking while editing, applying the pair, and sending before and after applying. Use the live catalogue and record the CLI version exercised. Keep comparative runs for the evaluation milestone.

## Design and evaluation criteria

### Product direction

Build on [product direction](product-direction-proposal.md), [architecture](architecture.md) and [Effort Check](effort-check.md), rather than replacing the existing features. The allocation engine should be independently testable and provider-neutral, with Guide/Work as its first host. Prefer existing components and narrow interfaces before introducing abstractions.

Conventional routing chooses a model before a request. Conatus should eventually allocate intelligence at meaningful task boundaries, observe outcomes and reconsider allocation where supported. Do not assume a Codex turn can change model or effort mid-execution; verify supported protocol boundaries and use explicit checkpoints or subsequent turns.

### First delivery · Effort Check model and effort recommendations

Effort Check currently assesses the draft against the selected target model’s supported efforts. The composer and task preview keep their effort choices separate, and assessment providers have their own settings. Start with that effort-only behaviour as the benchmark baseline. Keep the assessment model independent of the model recommended for the reply or task.

Assess the intended outcome, work involved and verification needs. Recommend one model and effort pair with a short reason. Retain the selected model when it fits. Suggest another model when its task fit, latency or usage justifies a change. Treat family and effort as separate choices. For example, a small edit with a clear test could suit Luna at Low, a routine feature with tests could suit Sol at Medium, and a difficult cross-service blocker could justify either more effort on Sol or a move to Astra. These are scenarios to evaluate using available models, supported settings and observed outcomes. A material ambiguity still produces a focused question.

Use the active mode’s current catalogue to limit candidates to the selected provider and permitted capabilities. Validate effort against the exact candidate model. When the checker lacks enough evidence to recommend a different model, keep the existing effort-only advice. Start with the Work composer, then apply the same contract to Guide and the reviewed Work task preview using their own catalogues. The first delivery is advisory, including when a user asks for advice about a blocker. Automated blocker recovery has its own approval and is tracked in the [Guide and Work redesign](plans/guide-work-redesign.md).

Keep the composer chip compact. The disclosure shows the model and effort in one action, such as **Use GPT‑6.2 Sol · Medium**. Applying sets both for the current draft and updates the visible selection. Send remains a separate action and uses the current committed selection when assessment is pending. Reuse the existing per-draft effort and submission lifecycle so applying a recommendation preserves the user’s saved defaults. A draft, mode, provider, catalogue, selected model or context change invalidates earlier advice. Revalidate the whole pair before applying it. If model support changes, keep the existing selection and make a fresh check available.

For the first evaluation, compare fixed defaults and current effort-only advice with model-and-effort advice on the same drafts and clean Work fixtures. Include a precise edit, an intermittent failure and an ambiguous request. Compare Sol at Medium with Sol at High to isolate the effort setting, and Sol at Medium with Astra at Medium to compare model choice at the same named setting. Record verified completion, retries, assessment overhead, total usage and elapsed time. Use focused tests for unsupported pairs, stale responses, cancellation and applying a pair atomically. Verify keyboard use, narrow-sidebar layout and sending before or after applying in the VS Code development host.

### Principles

1. Minimum sufficient intelligence: select the least resource-intensive approach that meets the task's quality and risk requirements.
2. Progressive escalation: escalate for material complexity, failed verification or insufficient evidence, not merely model self-reported uncertainty.
3. Dynamic de-escalation: return to economical inference or deterministic tools when advanced reasoning is no longer required.
4. Outcome-driven allocation: judge complete outcomes, including retries and human intervention.
5. Continuous collaboration: preserve the reviewed context and task continuity across Guide and Work.
6. Provider independence: separate policy and outcome evaluation from provider-specific dispatch.
7. User agency: recommendations are advisory by default. Any future automatic allocation requires explicit opt-in with bounded authority, visible decisions and cancellation.

### Proposed decision flow

Request → intent, complexity, ambiguity and risk assessment → relevant context selection → eligible model/effort/provider decision → reviewed execution → verification → accept, clarify, escalate or de-escalate.

A decision should record the intended outcome, task phase, eligible capabilities, rationale, uncertainty, context provenance, estimated cost/latency where available, approval requirements and policy version. An outcome record should distinguish completed, partial, failed, cancelled and unknown results, with observed verification and usage where available. Use stable correlation identifiers and reject stale decisions. Do not log secrets or unnecessary prompt content.

Example allocation (illustrative, not verified):

| Phase | Candidate allocation |
| --- | --- |
| Interpret request | Local rules or SLM |
| Identify relevant files | Deterministic search plus local assistance |
| Resolve architectural trade-offs | More capable model or higher effort |
| Routine implementation | Economical capable model |
| Run tests | Deterministic tools through approved execution |
| Diagnose complex failures | Escalate if evidence warrants it |
| Summarise verified changes | Local or economical model |

### Preserve existing safety and UX contracts

- Keep Guide and Work routing explicit. Effort Check must remain independent of Send and cannot invoke tools, grant access, route requests or start tasks.
- Preserve committed effort, draft edits, reviewable handovers, separate histories, destination-specific permissions and task reconciliation. Applying advice remains deliberate. Any new automation policy is a separate, explicitly reviewed feature, not a silent change to Effort Check.
- Local processing must never silently fall back to cloud. Cloud context transfer must be authorised. Respect workspace trust and existing approval boundaries.
- Validate model and effort against live provider capabilities; unknown capability means abstain or request review rather than invent support. Do not replay ambiguous or interrupted tasks automatically.
- Maintain budgets and stop conditions for retries, token consumption, elapsed time and tool calls; report exhausted budgets and unresolved outcomes.
- Separate authentication, service and environment failures from evidence of reasoning difficulty.

### Measurement and evaluation

Start with representative personal development and conversational tasks: questions, documentation, narrow implementation, tests, debugging, refactoring, architecture, ambiguous follow-ups and multi-step tasks. Use fixed repository snapshots, acceptance checks, repeated runs and recorded model/runtime versions, context, settings and hardware. Compare existing Effort Check, fixed effort/model defaults, local-only where feasible, and adaptive allocation.

Measure task success and quality, total input/cached/output tokens where exposed, observed or estimated resource costs, time to successful completion, assessment overhead, retries, escalations/de-escalations, context fidelity and human intervention. Include failures in the comparison. On Apple silicon, record local runtime, quantisation, context, latency and memory pressure. Evaluate quality independently of the routing model's confidence. Agree quality thresholds and budget limits before comparative testing; do not claim savings merely from shorter prompts or cheaper individual calls.

Usage accounting must distinguish included subscription allowance, purchased credits, API charges and local inference. Do not infer exact weekly subscription balances from public credit rates, or assume unlimited ChatGPT Instant usage applies to a custom integration. Verify current supported authentication, model catalogue, metering and rate-card semantics before implementation. Store dated rate data and mark missing measurements unknown.

Official references to recheck at activation:
- [Shared ChatGPT and Codex usage limits](https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits)
- [ChatGPT rate card](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business)
- [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source)

### Acceptance and delivery

For each milestone use focused unit and integration coverage, run `npm run check` and `git diff --check`, and perform relevant live Extension Development Host verification. Test stale decisions, unsupported efforts, unavailable local providers, consent boundaries, cancellation, budget exhaustion, incorrect low-effort recommendations and unknown task outcomes. Update architecture, UX specification, README and changelog only as warranted by implemented behaviour. Do not claim performance gains before measurement.
