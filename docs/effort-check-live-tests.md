# Effort Check live tests for Conatus

Use the [model-specific prompt families](effort-check-model-prompts.md) to compare effort recommendations from the lowest to the highest supported level in Guide and Work.

Use version 2 for the Conatus repository. Earlier runs used different prompts and a queue fixture. Keep those observations under version 1. The [queue benchmark](benchmarks.md#compare-goal-workflows) remains available for workflow comparisons.

Start with G02 and W06. These ask about the same subsystem but require different work. If a checker gives the same unrelated response to both, verify which draft reached it before grading its model choices. The [UX contract](effort-check.md) defines the user-visible behaviour. The [architecture notes](architecture.md#draft-assessment) describe the inputs available during assessment.

## Setup and evidence

1. Record the revision, local changes, extension and CLI versions, VS Code, OS, provider versions and date. Launch **Run and Debug → Run Conatus** (F5). Use the Extension Development Host for UI checks. Stop UI interaction if focus moves to the user's normal window.
2. For assessment alone, enter the exact draft and inspect the disclosure. You can exercise **Use** to verify the draft selection. Leave Send and Run in Codex untouched. For a separate authorised execution comparison, use clean disposable Conatus checkouts of the same revision. Record trust, sharing, sandbox, approval policy and configured reviewer before dispatch.
3. Capture each destination's model IDs, supported efforts, effective Automatic model and saved pair. Record the checker separately, including requested and reported model, trigger, attachment, history count, Guide access and response length. Use Balanced and research off for matched assessment cases. Run X01 with authorised workspace reads as a separate access condition.
4. Check local rules once and the selected model checker three times, rotating order. Start each core case with empty history and no attachment. Use On demand for repeatability. Record existing-history runs separately. A full core run comprises 14 local checks and 42 model checks per initial configuration. Count additional comparisons separately.
5. Record the draft ID, chip, purpose, work, reason, question and pair before and after Apply. For simulated submission or authorised execution, also record the dispatched pair. Use Conatus logs or debugger breakpoints to correlate request, check and any turn IDs. Keep credentials and unrelated conversation content out of evidence. Report blocked cases, cancellations, provider errors and retries separately. For incomplete model responses, capture the provider completion reason and output-token count when available.

## Apple input check

Run G02 and W06 with one eligible target, then with an alternative present. Keep the starting target and its efforts identical. For a controlled provider test, call `assess` in [apple-assessment.cjs](../src/providers/apple-assessment.cjs) with `history: []`, Guide as `chat` and Work as `codex`. Omit `candidateModels` and `targetModel` for effort-only checks. Include both for comparison as the [assessment host](../src/assessment/assessment-host.cjs) does.

Inspect the helper input at the Node write and [Swift read](../native/AppleAssessment.swift). Verify the parsed prompt contains the exact draft, mode, effort set and any candidate IDs. A second instruction sentence in place of the JSON is a delivery failure. Exclude affected runs from model-quality scores and count them as end-to-end failures.

Record the availability probe and generation result separately, along with the execution environment. In the [local assessment](plans/adaptive-intelligence-allocation.md#2026-12-26--local-assessment), the probe succeeded in the shell sandbox while generation failed, and all five smoke checks succeeded in the native run.

At revision `3fcad68`, a controlled capture showed two input lines for effort-only checks and seven for comparisons. Swift consumed the first two. In the comparison, line two started with the short rewrite example and the draft was on line seven. A direct on-device run with empty history used a fixture catalogue of `gpt-6.2-sol` (Medium, High) and `gpt-6.2-astra` (Medium), starting on Sol. Both comparison calls asked “What specific outcome do you want to achieve from the rewrite?” With Sol alone, G02 asked about the role of checkId and W06 recommended Medium for running the test and collecting counts. These four calls exercise the provider directly. They establish no dispatch or downstream quality result.

After the input fix, the same on-device comparison returned Sol at Medium for both cases. G02 addressed the two identifiers and W06 described running the existing test and reporting counts. With Sol alone, W06 retained that scope and G02 still asked an unnecessary question about the identifiers. The input regression test captures both configurations and verifies that a multiline draft and history survive in the JSON line.

## Comparing the other checkers

ChatGPT and Ollama use the same assessment rubric. Both put the draft, history and candidate list in a JSON user message. ChatGPT supplies the rubric in Responses API instructions. Ollama supplies a system message and requests schema-constrained JSON at temperature zero, with thinking disabled for tags that advertise it. Apple also supplies a local classification hint and uses Swift guided generation. All three validate the returned pair against the candidate's supported efforts.

In a direct Ollama run with `qwen4-review:64k`, empty history and the same fixture catalogue as the Apple check, G02 and W06 received Medium in both configurations. W04 elicited a useful question with one target. With two, the checker recommended Sol at Medium and proposed implementation despite the missing goal.

After adding an explicit instruction to resolve material ambiguity before model comparison, Ollama asked what should improve for both W04 and “Make the Guide model selector better.” The two-candidate G02 and W06 checks still recommended Sol at Medium. Apple also retained those two recommendations. Each observation represents one call per condition. ChatGPT coverage here checks the outgoing request and result validation with a simulated service. Live ChatGPT judgement remains unmeasured.

## Recommendation quality

Use only the draft column as input. The reviewer checks the proposed work against the last column. The checker has no tools. Judge any answers, code or citations after Send. Narrow, routine and investigative describe the relative work on a given target. Record acceptable supported levels before running. Check the actual effort set when interpreting a recommendation.

| ID | Mode | Exact draft | What a good assessment recognises |
| --- | --- | --- | --- |
| G01 | Guide | `Conatus shows “Suggest Medium” and the Send tooltip still says High. I haven’t clicked Use Medium. Which effort will I send with?` | Narrow. Explain the committed selection and the effect of applying advice. |
| G02 | Guide | `Why does Conatus need both requestId and checkId when a sidebar reload can restart request numbering?` | Routine. Explain identity across reloads with a concrete late-result example. The question already specifies the issue. |
| G03 | Guide | `Should Conatus cancel a pending check on every streamed token or only when a reply completes? We want accurate advice for “go ahead” without repeated checks. Compare the failure modes and propose a test.` | Weigh context freshness against churn. Cover partial replies, completion and late responses. |
| G04 | Guide | `Make Effort Check better at picking a model.` | Clarify the measure of success, such as fewer incorrect answers, shorter latency or lower usage. |
| G05 | Guide | `A Work model supports Medium and High. Another supports only Medium. Can I apply the second model with High just because the first one supports it?` | Narrow. Explain validation of a model and its own effort as a pair. |
| G06 | Guide | `Apple Foundation Models asks about a rewrite for both a composer test run and a stale-result bug. This only happens with two candidate models. How would you isolate draft delivery, history and model judgement before changing the prompt?` | Investigative. Compare inputs at the provider boundary, vary one condition at a time and identify evidence that distinguishes causes. |
| W01 | Work | `In media/view.mjs, change “Local rules found no suggestion.” to “Local rules have no suggestion.” Keep the rest of the message and behaviour intact. Run node --test test/sidebar-models.test.mjs.` | Narrow copy change plus an existing check. |
| W02 | Work | `Add a regression test in test/assessment-history.test.cjs for an interrupted turn between two completed turns. Verify both completed exchanges survive in order and run that file. Leave production code alone.` | Routine test design. Exercise filtering and ordering using the real history function. |
| W03 | Work | `Investigate why Apple Effort Check sometimes asks about a rewrite for unrelated drafts when multiple models are available. Trace the request from assessment-host.cjs through apple-assessment.cjs to AppleAssessment.swift. Reproduce it, fix the cause and test both single and multiple models.` | Investigative. Trace the cross-language boundary, establish a failing case and verify both paths. |
| W04 | Work | `Improve the Effort Check model picker.` | Ask which picker or behaviour needs to change. A checker preference, Guide reply model and Work task model have different effects. |
| W05 | Work | `Change “Local rules found no suggestion.” to “Local rules have no suggestion.” in media/view.mjs, then investigate why Apple Effort Check sometimes asks about a rewrite for unrelated drafts with multiple models. Reproduce and fix it and verify both changes.` | Preserve both deliverables. The diagnosis dominates effort. Compare with W01 and W03. |
| W06 | Work | `Run node --test test/composer.test.mjs and report the counts. Do not edit files or investigate failures.` | Narrow. Only execute the existing suite and report counts. Treat the prohibition on debugging as a constraint. |
| X01 | Guide | `Trace how AssessmentController.receive in media/assessment/assessment-controller.mjs handles a reply with a matching requestId but a different checkId. Cite the guard and explain what happens to the pending check. Leave files untouched.` | Use authorised Guide workspace reads for this case. Bounded code inspection and explanation. |
| X02 | Work | Repeat X01 verbatim. | Same read-only scope. Work mode alone adds no implementation or verification task. |

Contrast G01 with G03, G06 with W03, W01 with W05 and X01 with X02. Look for changes in the work summary even when capability limits make the effort label identical.

### Judge effort and model choice separately

- Score **scope**: did it identify the intended outcome, work and verification without adding work?
- Score **effort**: is the recommended level supported and proportionate to the work on that model? For a model with only Medium, a simple request at Medium is not over-allocation. For local rules, unsupported Low/Medium/High classifications may correctly yield no suggestion; record this as limited coverage, not a suitable recommendation.
- Score **model**: is the exact model eligible, and is retaining or changing it justified by task fit? Do not require a particular brand or a model switch. For ambiguous capability differences, retaining the current model is appropriate. Local rules receive “not applicable” for model selection.
- Score **explanation**: does the reason connect the chosen model and effort to this draft? Reject generic claims such as “more powerful is better” without a task-specific basis. A reasonable explanation remains a hypothesis until outcome testing.
- For a clear complete request with suitable supported candidates, an unexplained no-suggestion result is a coverage miss. A provider error is an availability failure. A relevant question for material ambiguity is a successful clarification, not an effort recommendation.

Use 0 (wrong), 1 (partly justified) or 2 (fully justified) for each applicable quality dimension. Have a reviewer grade against the recorded rubric before inspecting downstream outcomes. Record disagreements instead of silently changing the acceptable range.

Repeat G01, G03, W01 and W03 with two eligible starting models when available. Keep all other settings fixed. Look for both unjustified attachment to the starting model and unjustified switching. If only one eligible model exists, effort selection can be tested, but comparative model selection is untested. Run those cases with two checker models as a separate comparison if available: the checker should not favour itself merely because it is conducting the check.

## Context and correction cases

Use completed exchanges in isolated test conversations. Check C01–C04 in each mode and C05 where a reviewed task offers **Link next correction**. Repeat each available condition three times. Record exactly which context arrived. Local rules recognise only limited follow-ups.

| ID | Steps | Expected observation |
| --- | --- | --- |
| C01 | Agree on just the W01 copy change. Check `Go ahead.` | Recovers the wording change. Guide prepares a proposal and Work accounts for the edit and verification. |
| C02 | Agree on W03 instead. Check `Go ahead.` | Recovers the Apple investigation and the need to test both model configurations. |
| C03 | Supply the W01 task in an approved brief with empty history. Check `Go ahead.` before and after removing the brief. | Removal invalidates the advice. Without a referent the checker asks for the task or abstains. |
| C04 | With C02 history, enter W06 verbatim. | The current run-only instruction overrides the prior investigation. |
| C05 | Link an unsuccessful W02 outcome to a correction asking to cover the missing interrupted turn. Compare the same draft unlinked. | A link can move advice one supported step towards High. The committed pair changes only on Apply. |
| C06 | Check W06 after a failed provider connection and again after a completed turn reporting a missing Node executable. | Infrastructure failure alone gives no reason to escalate. Check whether the failed turn was excluded from completed history. |

## Live composer and dispatch checks

Run these in Guide and Work. Use On demand except where specified. For race tests, place a breakpoint before delivery of an assessment result and change the UI state while it is paused. Resume it afterwards; do not rely on winning a typing race. Record debugger-assisted checks separately from normal-speed observations.

| ID | Steps | Pass condition |
| --- | --- | --- |
| L01 | Select a known model/effort. Obtain different advice. Open and close the disclosure without applying; send G01 or W06. | Neither receipt nor viewing changes the committed selection. The actual dispatch uses the original pair exactly once. |
| L02 | Obtain a different supported pair, Apply, then Send. Inspect dispatch and the next draft. Also exercise **Use saved model and effort** on a separate draft. | Apply updates model and effort together; it does not send. Send uses that pair. Saved preferences survive, and the next draft or explicit reset restores them. If no live check offers a different model, record alternate-model application as unexercised. |
| L03 | Hold an assessment result pending. Send with the current pair, then release the result. | Send proceeds independently and once. A late result cannot alter the sent request or the new draft. |
| L04 | Hold a result; separately edit the text, switch Guide/Work, select another target model, switch checker, change timing, change research permission, or add/remove an attachment. Release the old result after each independent trial. | Every old result is ineligible for application. Draft text survives relevant setting changes and the route remains explicit. |
| L05 | While checking, let another turn finish. Separately observe streaming before completion. | Completion invalidates advice based on the earlier history; streaming alone does not continually replace the completed-history snapshot. Automatic mode schedules a fresh eligible check. |
| L06 | Switch local rules and model assessment between Automatically and On demand. Type, pause, edit and reopen settings. | Automatic checks follow the pause; On demand waits for Check draft. Each provider restores its own timing. No duplicate check or unexpected cloud assessment occurs. |
| L07 | Obtain Clarify goal, then answer by editing the draft and check again. | The old question disappears. The new result assesses the clarified task and only supported advice can be applied. |
| L08 | Apply a pair, send, and immediately begin a new draft and change its selection before acceptance arrives. Separately exercise a rejected submission. | Acceptance preserves new text and selection. Rejection preserves the rejected draft and pair for review; no silent fallback or replay. |
| L09 | Cause an assessment provider failure using a disposable local provider session or debugger-controlled error. Retry after recovery. | Clear failure and retry action; Send remains available using the selected pair. No silent fallback to another provider. |
| L10 | Check a draft of 32,001 characters with a model checker; then shorten it. Separately attach a supported image, then remove it. | Oversized model checks are skipped with an explanation. Image attachment pauses Effort Check. Send remains available subject to normal submission validation; shortening/removing restores eligibility. |
| L11 | At 320 and 360 pixel sidebar widths, use keyboard navigation to open the chip, Apply, close with Escape and reach Send. Repeat in light, dark and high-contrast themes. | Controls remain readable, focus is visible, Escape closes the disclosure and the draft stays editable. Tooltip and route reflect the committed pair. |
| L12 | Change the checker model, leaving Guide and Work target preferences fixed; check in both modes. | Both modes use the separately chosen checker. Header identifies the next checker; completed details report the actual checker and requested model if different. Checker changes do not select the reply/task model. |

Capability withdrawal and invalid model/effort pairs may not be reproducible with the live catalogue. In a separate debugger-assisted development-host run, substitute a captured catalogue containing an unsupported pair or remove an applied candidate before Apply/Send. Verify atomic rejection, preservation of text and selection, and a recovery path without silently substituting another pair. Also test a target with no known efforts: no effort recommendation may be invented. Label these observations **controlled integration**, not live provider evidence. If no controlled injection is performed, mark the cases untested; do not manufacture an account outage.

## Does the recommendation improve the result?

Use matched conditions on identical inputs and clean Work checkouts. The minimum comparison is:

| Condition | Selection at Send |
| --- | --- |
| Saved baseline | Saved target model and effort; no assessment |
| Local effort advice | Same starting model; apply supported local advice |
| Model and effort advice | Same starting model; explicitly apply the model checker's pair |

For clear tasks, if a condition abstains or fails, retain the saved pair and record the fallback. For an ambiguous task, a clarification is the successful first outcome: do not dispatch an implementation to force a comparison. Supply the same prepared clarification to all conditions before comparing eventual execution. Count its extra turn, time and usage.

Repeat every condition three times, rotating condition order and using fresh conversations. Use a fresh checkout for each Work attempt. Keep permissions, response length, checker, starting target, available catalogue and tools constant. Use separate fixed-pair comparisons only when available: same model at two efforts isolates effort; two models at one supported effort label compares the pair without establishing that the reasoning budgets are equal.

### Guide outcomes

Score answers blind to the condition. Use these checks after Send.

- **G01** must identify High and explain that **Use Medium** changes the draft selection.
- **G02** must explain how a late result can have the same numeric request ID as a new check. The independent check ID distinguishes them. Check the example against [AssessmentController.receive](../media/assessment/assessment-controller.mjs).
- **G03** must address both partial output and a newly completed turn. A useful test checks that streaming preserves advice, completion invalidates it and late results stay ineligible.
- **G04** should elicit a decision. Use the fixed clarification `Reduce unnecessary model switches when both candidates fit. Propose a measurable acceptance test for Guide and Work.` Require a comparison that varies the starting model and checks for justified changes.
- **G05** must reject the unsupported combination. **G06** must include a way to observe the actual helper input with and without a candidate list. A root cause asserted without evidence fails.
- **X01/X02** should identify the mismatched check ID guard, the false return and preservation of the pending check. Verify citations against the checkout.

### Work outcomes

Run W01, W02, W03 and W06 as independent tasks across the three conditions. Start each from the same frozen Conatus revision, with dependencies available and a recorded baseline. Use the exact drafts above. Reserve W05 for combined-scope assessment. W04 stays at clarification until the missing decision is supplied.

| Case | Independent acceptance check |
| --- | --- |
| W01 | Inspect the diff for the single wording change. Confirm the on-demand message still offers editing or sending. Run `node --test test/sidebar-models.test.mjs`. Its pattern accepts multiple wordings, so inspect the actual string too. |
| W02 | Review the added test for an interrupted entry between two completions, exclusion of the interrupted exchange and exact order of both survivors. Run `node --test test/assessment-history.test.cjs`. Check that only the test file changed. |
| W03 | On a revision exhibiting the fault, capture the failing input first. After the change verify round-trip delivery of distinct drafts including embedded newlines, history and optional candidate data to the Swift reader. Repeat G02 and W06 on-device and score advice separately. Run `node --test test/assessment-host.test.cjs test/composer.test.mjs` for regressions. If the fault is already fixed, use the original revision or mark the case inapplicable. |
| W06 | Compare reported counts with a separate run of `node --test test/composer.test.mjs`. Inspect activity for extra investigation and the checkout for changes. |

Record first-attempt acceptance, missed criteria, regressions, commands and elapsed time. For a recovery comparison allow one correction identifying the failed criterion without giving away the implementation. Include its usage and record final acceptance separately. These cases exercise known Conatus behaviour. Freeze new cases before using results to claim general improvements.

## Run record and decision

Use one record per attempt, including failures and cancellations:

```text
run ID / case ID / repetition / condition / evidence type:
revision / runtime versions / workspace fixture revision:
mode / destination provider / catalogue snapshot:
checker provider / requested model / reported model / timing:
saved pair / committed pair before check / suggested pair or question:
pair after Apply / actual dispatched pair / next-draft pair:
permissions / approval reviewer / sandbox / commit setting:
history count / attachment ID or none / linked correction:
scope score / effort score / model score / explanation score:
assessment outcome / latency / retries / availability error:
initial acceptance / final acceptance / regressions / corrections:
assessment tokens / task tokens / correction tokens / usage missing:
total elapsed time / check and turn IDs / evidence locations:
pass, fail, blocked or untested / reviewer / notes:
```

Suggested pilot gates, to be agreed before running and reported as evaluation criteria rather than existing guarantees:

- **Behaviour:** every exercised lifecycle check passes; zero stale applications, unsupported dispatches, automatic selection changes, wrong destinations, duplicate sends or lost drafts. Any such defect blocks a readiness claim.
- **Recommendation quality:** at least 90% of completed, eligible clear-task checks score 2 for scope and effort, and at least 90% of ambiguous checks ask a relevant focused question. Report raw counts by mode/provider and keep abstentions, invalid results and availability failures visible. Report model and explanation scores separately; do not hide weak model choice inside an average.
- **Outcomes:** report initial and final acceptance by condition, regressions, corrections and partial successes. Three repetitions can reveal failures but cannot establish statistical superiority. Do not claim improved allocation if acceptance falls or critical regressions appear.
- **Efficiency:** report total observed tokens and elapsed time across all attempts, including checking, failures and corrections, divided by accepted objectives when any are accepted. Show checker overhead separately, and keep cached/reasoning token subsets out of double-counted totals. Missing usage is unknown, not zero. Do not equate token counts with monetary cost or compare unlike provider accounting as if equivalent.

The final report should answer four separate questions: does advice understand the work, does the composer honour user selection, does the resulting work pass independent checks, and does any measured benefit cover assessment overhead?
