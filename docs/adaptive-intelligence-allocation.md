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

## M3 local evaluation

Run `node scripts/allocation-benchmark.mjs qwen4-review:64k qwen4:35b-a3b-nvfp4 3` to reproduce the synthetic comparison. It uses four held-out drafts covering a copy change, an intermittent worker restart, an ambiguous goal and a contextual follow-up. Each condition runs three times in rotating order. Each request starts without an earlier reply. The verifier reads only the returned JSON and checks the required values or question independently of Effort Check. The brief check requires every listed fact to survive in the brief. It counts omissions and does not assess all possible changes in meaning.

The 21 December 2026 comparison used Node.js 24.15.0 and Ollama 0.40.25 on an Apple M5 Pro with 64 GB. Both tags reported the MLX runner and NVFP4 quantisation. The primary tag uses a 65,536-token context and the alternate uses the server default. The primary and alternate digests began `9e39e8371f2b` and `3586b16b4539`. The processor was entirely GPU for the primary tag. A memory sample during the comparison reported 56% free. The tool-free calls used loopback, with neither workspace access nor a Codex agent, external approval, automatic milestone dispatch or milestone commits. The configured Codex reviewer was `user` with `on-request` and `workspace-write`, and did not take part in this comparison.

| Condition | Rubric agreement | Accepted results | Observed total tokens | Preparation and assessment tokens | Sum of elapsed seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Primary at fixed Low | 6/12 | 10/12 | 5,198 | 0 | 56.2 |
| Primary at fixed High | 6/12 | 9/12 | 6,904 | 0 | 73.7 |
| Alternate at fixed Low | 6/12 | 9/12 | 4,729 | 0 | 75.8 |
| Existing local rules | 6/12 | 8/12 | 3,370 | 0 | 66.1 |
| Model-and-effort advice with original context | 12/12 | 9/12 | 14,021 | 10,390 | 69.2 |
| Structured brief followed by model-and-effort advice | 10/12 | 6/12 | 22,862 | 18,393 | 127.0 |

Seven of the 12 briefs retained all required facts. Briefs totalled 5,976 characters compared with 2,346 for the original exchanges. High passed all three restart tasks on the primary tag, while Low passed one. The model checker retained the primary tag for every recommendation. The alternate fixed condition measures the effect of the installed tag and its configuration. These tags share a reported model family and quantisation.

Keep reviewed briefs available on demand. Use original reviewed context for automatic continuation. Keep model-and-effort advice advisory. This sample provides evidence on the first four synthetic task contracts and no comparative result for Sol, Astra, a distinct model family, cloud cost, longer handovers or automatic workspace edits.

## M4 and M5 bounded Work allocation

Choose **Run until complete → Adapt later Work effort → Require observed usage and set allocation limits** when reviewing a plan. The limits bind to that approved sequence and cover Work, automatic Guide reviews and review checks. Review the destination and initial Work effort before dispatch. Pausing, restarting or changing the linked conversations withdraws live continuation. A resumed Guide review requires a fresh Work approval for the next sequence.

The policy uses the next checklist title and the previous Work exchange’s structured verification after Guide accepts a milestone. Routine follow-ups can de-escalate after an observed clean pass. Riskier milestones can escalate within the approved Low to High range. A reported pass or successful rerun retains the current effort if the next title would otherwise lower it. Unclear scope, unresolved evidence or an unsupported effort returns to task review. The next title remains the Work request. Guide’s suggestions remain background, and the same Work provider, model, thread and permission settings apply. No Work task is replayed automatically.

Conatus checks the token, recorded tool-activity and elapsed-time limits between requests. An in-flight provider operation can cross a limit before its measurements arrive. A reached limit or unavailable usage pauses before another request. CLI and VS Code accept the same limits. Ollama Work uses named effort values advertised by the current local tag and rechecks support at dispatch. [Ollama Responses compatibility](https://docs.ollama.com/api/openai-compatibility#responses-api)

Usage links the model, effort decision, task status and verification evidence through the existing task and workflow IDs. The request view distinguishes observed, reported, failed and unknown verification. The workspace record contains numeric usage and classifications. The policy uses provider totals during its live approval and never uses handover size estimates or account-wide allowance changes as a token measurement. Provider tokens, subscription allowance, purchased credits, API billing and local inference are distinct measurements. Public credit rates and weekly percentages cannot establish this plan’s observed charge. [Shared usage limits](https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits) · [Credit rates](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business) · [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source)

## M6 end-to-end evaluation

The [local fixture procedure](benchmarks.md#compare-bounded-work-allocation-locally) freezes the baseline and acceptance checks separately from Guide. The checks require the new label, an idempotent restart after a failed save, README coverage and preservation of the existing tests and scope. The queue implementation and checklist were identical across each matched set. Codex CLI 0.178.0 used `workspace-write`, `on-request` and the `user` reviewer. Work and Guide used `qwen4-review:64k` through Ollama 0.40.25 with initial Low effort. Web search, unrelated plug-ins and MCP servers were disabled for the matched runs. CLI dispatch used `--run-until-complete` with no milestone commits. Guide workspace reads were initially off and then enabled for all arms in the next matched set.

With Guide reads off, the fixed arm paused at an evidence gap after 791,594 reported tokens. The bounded arm retained the independently accepted label change and paused before Guide after the first Work turn reported 786,078 tokens against a 250,000-token limit. The legacy arm exposed a CLI approval bug. After an unverified proposal, the CLI dispatched a second turn without fresh approval. The run was stopped. The CLI now requires fresh interactive approval at that stage, with a regression test covering headless refusal.

With Guide reads on, all three arms produced the correct label without regressions. Guide read the edited source but returned a correction with `milestoneMet: true` in each arm, which the validator rejected. The conjunction is now explained explicitly in the local repair request. Decisions still pass the existing semantic validator. Bounded execution in the deterministic App Server and Guide fixture goes from Low to High to Low across three reviewed milestones and archives the plan. Those scripted provider outcomes exercise dispatch and verification wiring independently of model quality.

An interrupted live attempt left Work unresolved. Reopening the dedicated CLI state refused to replay it. The dedicated rollout and its 19 recorded lines were unchanged. The development build activated in an isolated VS Code Extension Development Host. Sidebar tests checked explicit consent, budget input and withdrawal of sharing. Provider and handover tests cover stale context, rejected access and local execution boundaries.

### Matched runs after the review repair

The 21 December 2026 runs used baseline `e1d9ce139e4f8ef6e115915af1b4925cbcc95251`. The bounded arm had a 5,000,000-token limit, 18 minutes, 100 recorded tool activities and maximum High. The elapsed column spans the first Work request to the last Guide result. Cached tokens and output are subsets of the combined Work and Guide totals.

| Policy | Work / Guide requests | Guide verified | Independent accepted changes | Work / Guide reported tokens | Cached input | Output | Elapsed |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| Fixed Low | 2 / 2 | 1/3 | Label and restart | 1,580,020 / 26,817 | 1,587,657 | 6,140 | 104.4 s |
| Existing adaptive effort | 1 / 1 | 0/3 | Label | 785,204 / 11,520 | 788,886 | 2,681 | 51.1 s |
| Bounded allocation | 1 / 1 | 0/3 | Label | 783,562 / 6,154 | 785,639 | 1,441 | 24.6 s |

All three arms preserved scope and passed the original tests. All paused with exit code 2. In the fixed arm the restart fix passed independent verification, but Guide’s completion decision conflicted with the remaining documentation milestone. In the existing adaptive arm Guide omitted required instructions. In the bounded arm Work ran `npm test` in a shell sequence that could return success even if the tests failed. The observed verifier withheld credit and Guide asked for the standalone result.

A fresh bounded repeat from the same baseline and settings completed all three milestones in 242.0 seconds. The independent label, restart, README, scope and regression checks passed. The CLI export recorded Low → High → Low on the same Ollama model, observed verification on every Work turn, three Guide reviews and no corrections. Work reported 1,899,676 tokens and Guide reported 41,157, with 1,748,591 cached input and 6,520 output across both. The completed repeat verifies live escalation and de-escalation. The matched comparison still has no completed baseline against which to calculate savings per accepted objective.

### Capability decisions

- Retain the deliberate Apply and Send flow for model-and-effort advice. The local checker matched the classification rubric more often, while actual task results and overhead favour keeping fixed effort available by default.
- Retain editable briefs on demand with source selection and fidelity review. Use the original reviewed context for automatic continuation. The measured short briefs increased context and lost required facts.
- Keep bounded execution opt-in for verified checklist continuation on the same model and provider. The completed repeat exercised both effort transitions, while the earlier runs exposed the effects of incomplete evidence, invalid reviews and budget exhaustion.
- Retain observed usage and verification evidence alongside allocation decisions. Distinguish partial, failed and unknown outcomes. Keep automatic corrections behind fresh approval, and base limits on recorded provider measurements at request boundaries.

The signed-in Codex App Server catalogue advertises `gpt-6.2-sol` at Medium and High and `gpt-6.2-astra` at Medium. The matched comparison awaits approval for 36 synthetic requests using the connected Codex allowance. These cover the four M3 fixtures, each setting and three repetitions. The catalogue check opened no model turn. The local comparison uses installed Qwen tags and cannot establish a Sol or Astra result.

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
