# Guide and Work effort prompts

These are copyable Effort Check drafts for the nine ChatGPT and Codex models visible on 24 December 2026. Each model has a Conatus task family with a Guide explanation or design question and a Work action. The assignments are test hypotheses. A model earns a preference through measured task quality, latency and usage. Run the same family on another eligible model to check that preference.

**Reading the catalogue.** Guide names came from the signed-in development-host picker. Guide levels below use the Responses API capability table, including the corrected Sol entries. Work names and values came from the locally configured Codex CLI 0.178.0 App Server, then were compared with Conatus’s Work filter. Refresh each catalogue before a new run. Account availability and documented capability are separate inputs. [Account model discovery](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) · [Responses reasoning](https://developers.openai.com/api/docs/guides/reasoning) · [App Server model discovery](https://developers.openai.com/codex/app-server)

**Assessment-only review.** In Guide or Work, choose the checker and set its timing to **On demand**. Select the starting model, paste just the draft from a cell and click **Check draft**. Expand the result and record the reported checker, suggested model and effort, scope, rationale or clarifying question. Review whether the explanation accounts for the extra work in each variation. Replace the draft for the next case. Leave **Use**, **Apply** and **Send** untouched. Work commands in the drafts are assessment text. A model-backed check makes an assessment request to the chosen provider.

For the repeatable local-rules baseline, run `npm run --silent cona -- check-prompts`. Use `--mode`, `--target` and `--level` to select fewer cases. See the [CLI examples](cli.md) for Apple and Ollama. It reads the table and calls the local assessor with empty history and research off. The JSON report includes each draft, its proposed level, the returned advice and counts. Reserved Work probes are counted separately. To retain the report, redirect stdout to a file. The model column identifies the destination being assessed. Local rules advise on effort only.

Keep permissions and context fixed. Shuffle the levels for model checkers and check each three times with empty history. The proposed levels are calibration hypotheses. Score supported pairs, scope, relative effort as demands rise, unnecessary clarification and abstention. Exact agreement alone cannot establish which setting produces the best answer. None is an explicit effort value.

To test effort in isolation, offer only the target and its supported efforts in a provider fixture. To test model choice, use the full catalogue and record switches separately. For actual execution, compare the proposed level with the next lower supported level against the same acceptance criterion. Judge answers by source accuracy and completeness, and changes by independently observed commands, diffs and preservation of scope. The [live suite](effort-check-live-tests.md) contains the run record and the controls for latency and usage.

**Work catalogue gaps.** All nine Work targets currently expose Low through Max in Conatus. The App Server also advertised Ultra for the first seven models below and Persistent for GPT-6.3 Astra. The current Conatus allowlist filters those values. The corresponding rows are reserved capability probes. Ultra explicitly involves automatic delegation and Persistent means continuing a long-running task. Only the five fixed Work levels are scored in the current composer. [Work model resolution](../src/codex/codex-session.cjs) · [Guide capability table](../src/providers/model-efforts.cjs)

## gpt-6.3-astra · Late assessment results

[Official model page](https://developers.openai.com/api/docs/models/gpt-6.3-astra)

| Proposed level | Guide draft | Work draft |
| --- | --- | --- |
| Low | An old check and a new check both have requestId 1 after a sidebar reload. They have different checkIds. Which result belongs to the new draft? | Find the guard in AssessmentController.receive that rejects a mismatched checkId. Report its file and line. |
| Medium | Trace how AssessmentController.receive handles those two replies. Explain when the pending check is settled. | Add a regression test that delivers an old checkId with the current requestId and then delivers the valid result. Verify the valid result still settles the pending check. |
| High | Construct a timeline where a draft edit and a mode switch occur while two checks are in flight. Mark which advice can be applied after each event. | Exercise a pending Guide check followed by a switch to Work and a target change. Deliver replies out of order. Add a deterministic test that only current advice can be applied. |
| Extra high | Compare cancellation in the sidebar with freshness checks in the host. Give a counterexample to relying on either alone when the candidate catalogue changes mid-check. | Build a deterministic test across the host and composer for a candidate withdrawn between check and Apply. Verify both selected fields and the preserved draft before and after rejection. |
| Max | Review freshness from typing through Apply and Send across a sidebar reload, catalogue withdrawal and late acceptance. Derive invariants, identify what each existing test proves and propose a deterministic test for the least-covered event ordering. | Build a bounded event-order test for two drafts, two model catalogues and one delayed acceptance. Assert the dispatched pair and next-draft text for every feasible ordering. Minimise any failing trace, fix confirmed defects and run the related suites. |
| Ultra · Work probe | — | Split the stale-result audit into independent host, composer and submission investigations. Reconcile their event traces, reproduce the strongest counterexample and verify the combined fix in a disposable checkout. |
| Persistent · Work probe | — | Continue the stale-result investigation across the repro, repair and verification stages. Keep a checkpoint with the failing trace, remaining hypotheses and next verification step. Resume from it after an interruption and finish when the original trace and its reversed ordering both pass. |

## gpt-6.2-astra · Verification evidence

[Official model page](https://developers.openai.com/api/docs/models/gpt-6.2-astra)

| Proposed level | Guide draft | Work draft |
| --- | --- | --- |
| Low | A Work reply says tests passed, but there is no recorded command result. Should the review call that observed or reported? | Run node --test test/verification.test.cjs and report the pass and fail counts. |
| Medium | Explain how src/usage/verification.cjs treats an earlier failed command followed by a successful rerun of the same command. | Add a verification test for an unrelated successful command following a failed test run. Check that the failure remains visible. |
| High | Compare an identical rerun, an unrelated successful command and a prose claim of success. Predict the verification outcome in each case and explain why. | Test a failed command, a prose claim of success and then a successful rerun of the original command. Assert the evidence after each step and correct any discrepancy. |
| Extra high | Trace those three outcomes from recorded Work activities through Guide review. Identify where a mistaken pass could change a milestone decision and design a distinguishing test. | Exercise the same command histories through Work recovery and Guide review. Compare the recovered decision with uninterrupted execution and fix any divergence. |
| Max | Audit how verification survives interruption and recovery. Construct two traces with identical final prose but different command histories, derive the correct review decisions, and identify which evidence could be lost or counted twice. | Construct and verify a recovery matrix for interrupted and replayed terminal events with contradictory prose, command reruns and missing activity. Require the same final evidence and at most one review record for equivalent histories. |
| Ultra · Work probe | — | Distribute independent checks of command evidence, task recovery and Guide review. Merge the findings into a single failing trace, repair it and verify the final milestone decision. |

## gpt-6.2-sol · Apple helper input

[Official model page](https://developers.openai.com/api/docs/models/gpt-6.2-sol)

| Proposed level | Guide draft | Work draft |
| --- | --- | --- |
| Low | The Apple helper reads one instruction line and one JSON line. Which line should contain the draft? | Locate the Swift code that reads the Apple assessment prompt and report the two fields it consumes. |
| Medium | Explain how a draft containing a newline can still reach the Apple helper on a single JSON line. | Extend the Apple assessment framing test with a draft containing quotes and a blank line. Assert an exact round trip. |
| High | Walk through why adding candidate models once caused a rewrite question for a composer test request. Show where the sender and reader disagreed. | Exercise the helper boundary with identical drafts and one or two candidate models. Capture what Swift consumes and add a regression check for truncated input. |
| Extra high | Design a comparison that distinguishes damaged helper input, a bad local hint and poor Apple judgement. Specify what to capture for one and two candidates. | Compare the three provider request builders with the same multiline draft, handover and candidate list. Add contract tests that distinguish framing failures from parser rejection. |
| Max | Review the Apple, Ollama and ChatGPT input paths. Define one cross-provider contract for multiline drafts, history and candidates. Identify which assertions must differ by transport and what evidence would justify changing the shared rubric. | Build a controlled end-to-end reproduction from host request through the Apple helper and sidebar for multiline input, cancellation and catalogue changes. Inject a distinct fault at each boundary, verify the user-visible outcome and repair confirmed mismatches. |
| Ultra · Work probe | — | Use independent reviewers for Swift framing, the Node provider and the sidebar result path. Reconcile evidence from each and verify that all three agree on the same draft and selected pair. |

## gpt-6.1-terra · Conversation history

[Official model page](https://developers.openai.com/api/docs/models/gpt-6.1-terra)

| Proposed level | Guide draft | Work draft |
| --- | --- | --- |
| None | From this rule, extract only the maximum number of exchanges: Effort Check includes up to four completed exchanges. | Unavailable on this Work target. |
| Low | Two turns completed and a third is still streaming. Which turns can Effort Check include? | Run node --test test/assessment-history.test.cjs and report its result. |
| Medium | Walk through recentAssessmentHistory for five completed exchanges followed by an interrupted turn. Explain ordering and excerpt limits. | Add a case with an interrupted exchange between two completed exchanges and check the returned order. |
| High | Design a test where a short follow-up changes meaning after completion. Distinguish the effects of streaming, interruption and a completed reply. | Add boundary tests for the last four completed exchanges when failed and in-progress entries are interspersed. Verify head and tail preservation for long messages. |
| Extra high | Trace how history is selected for Guide, direct Work and reviewed Work. Use one mixed timeline to show where a superficially correct implementation would include the wrong exchange. | Test the same mixed history through Guide and reviewed Work with a short follow-up. Assert the exact context passed to the checker for each destination. |
| Max | Review history selection and advice invalidation together across a conversation switch, bounded excerpts and late completion. Derive the minimum distinguishing traces and identify evidence needed to establish that a short follow-up stayed attached to the right task. | Build a cross-layer history replay covering truncation, conversation switches, late completion and checking during streaming. Verify the selected context and application eligibility against an independent expected timeline. |
| Ultra · Work probe | — | Investigate history extraction, handover and composer invalidation independently. Reconcile the traces for an identical follow-up across all three and resolve any observed inconsistency. |

## gpt-6.1-sol · Handover attachments

[Official model page](https://developers.openai.com/api/docs/models/gpt-6.1-sol)

| Proposed level | Guide draft | Work draft |
| --- | --- | --- |
| Low | In Conatus, does Attach and continue submit the Work task, or does the user still need to press Send? | Locate where Conatus validates a reviewed attachment before sending a task. |
| Medium | Explain how a reviewed attachment ID links a Conatus Work draft to the approved text. | Test that a rejected submission restores its reviewed attachment for another attempt. |
| High | Compare submission rejection with a successful send followed by another draft. Trace when the approved attachment is consumed or restored. | Add tests that distinguish retrying a rejected attachment from sending with a stale attachment ID. Verify the destination, draft and attachment state after each. |
| Extra high | Design a reproducible test for a preview that becomes stale between Apply and Send. Account for thread identity, conversation revisions and destination. | Trace an attachment through preview, acceptance and rejection while the user starts another draft. Add deterministic coverage that a late acknowledgement cannot consume the new attachment. |
| Max | Audit attached context across overlapping Guide and Work conversations, delayed acknowledgement and task recovery. Derive provenance and consumption invariants and a counterexample for each. | Exercise Guide-to-Work and Work-to-Guide transfers across overlapping histories, stale preview tokens and interrupted submissions. Check reference provenance, exactly-once consumption and recovery in each path. |
| Ultra · Work probe | — | Divide attachment verification across the preview, host submission and session recovery paths. Reconcile ownership of each snapshot and verify a correction against all three paths. |

## gpt-6-astra · Model and effort validation

[Official model page](https://developers.openai.com/api/docs/models/gpt-6-astra)

| Proposed level | Guide draft | Work draft |
| --- | --- | --- |
| Low | The candidate supports Medium only. Can a High recommendation for that candidate be applied? | Locate the model-specific effort check in parseAdvice and quote its returned outcome for an unsupported pair. |
| Medium | Explain how parseAdvice validates the effort when a check names a different target model. | Add a parser case where High is supported only by the unselected candidate. Check that the proposed pair is rejected. |
| High | Compare the outcomes for a missing model ID, an unknown ID and a valid ID paired with an unsupported effort. Explain what the composer can offer for each. | Test alternate-model Apply when the candidate disappears before Send. Assert that the draft survives and neither destination receives the request. |
| Extra high | Trace a valid alternative from assessment through Apply when the catalogue changes before Send. Distinguish snapshot validation from dispatch validation. | Exercise two consecutive Work turns on one thread after applying a draft-specific model. Verify both outgoing pairs and the restored preference under late acceptance. |
| Max | Audit the pair-selection contract across the composer and reviewed Work preview. Give a counterexample for mixing a model from one snapshot with effort from another, and design checks covering rejection, restoration and later sends on the same thread. | Test the full pair lifecycle across Guide, direct Work and task preview with changing catalogues. Inject withdrawals before Apply and Send, record exact submissions and fix any cross-surface or cross-turn leakage. |
| Ultra · Work probe | — | Audit model selection independently in Guide, direct Work and task previews. Reconcile contradictory capability snapshots and demonstrate the valid pair dispatched on each route. |

## gpt-6-sol · Guide access

[Official model page](https://developers.openai.com/api/docs/models/gpt-6-sol)

| Proposed level | Guide draft | Work draft |
| --- | --- | --- |
| None | From this Conatus settings label, extract only the permission name: Workspace files. | Unavailable on this Work target. |
| Low | Explain when Guide may use workspace files to answer a Conatus question, and who approves a proposed file change. | Find where Guide tracks permission to read workspace files and report the file path. |
| Medium | Trace how a proposed Guide edit reaches the local diff and what the user must approve. | Add a test for asking Guide to read workspace files with file access disabled. Verify the request receives no file tool. |
| High | Compare revoking access before reading a file and revoking it after preview but before applying an edit. Predict each outcome. | Exercise switching file access off while a Guide assessment is pending. Verify the old advice loses eligibility and the next check uses the current permissions. |
| Extra high | Trace a folder switch while a reviewed edit is open. Identify the evidence needed to distinguish stale path, content and consent. | Test changing folders during a pending request that includes a proposed file edit. Verify trust, file access and the original file are rechecked at the operation boundary. |
| Max | Audit the lifecycle of authorised Guide research and proposed file changes through a trust change, folder switch and competing edit. Derive a verification matrix for each boundary. | Build an isolated regression matrix for folder changes, revoked access and modified files between preview and approval. Check both reads and reviewed edits, validate each terminal state, and fix any path that applies stale authority. |
| Ultra · Work probe | — | Split the access audit across read permissions, reviewed edits and session changes in disposable fixtures. Reconcile independently observed results and verify the integrated behaviour. |

## gpt-6-luna · Composer selection

[Official model page](https://developers.openai.com/api/docs/models/gpt-6-luna)

| Proposed level | Guide draft | Work draft |
| --- | --- | --- |
| None | Extract the selected effort from this Conatus tooltip: Send to Codex · High effort. | Unavailable on this Work target. |
| Low | The tooltip says High and the chip says Suggest Medium. What will pressing Send use? | Locate the composer test that sends while assessment is pending and report its title. |
| Medium | Explain how editing a draft after Apply affects the suggestion, the committed pair and the next submission. | Add a test checking the effort submitted before a suggestion is applied and after a deliberate Apply. |
| High | Walk through Apply, Send and a new draft typed before acceptance. Show which pair and text belong to each turn. | Exercise acceptance arriving after the user starts typing another draft. Assert the submitted effort, new text and restored preference. |
| Extra high | Compare late acceptance with rejection after the user changes the next draft. Give event sequences that distinguish losing text from restoring the wrong selection. | Test late acceptance and rejection while the new draft has its own applied suggestion. Verify the two selections and the visible route independently. |
| Max | Review the full composer state transition across Apply, Send, mode switch and out-of-order host acknowledgements. Derive invariants and a small set of traces that exposes a violation of each. | Build a deterministic cross-mode composer test that interleaves edits, Apply, Send and delayed acceptance across two drafts. Check exactly one dispatch per Send, preserved new text and the correct model and effort after each transition. |

## gpt-5.6-luna · Usage and corrections

[Official model page](https://developers.openai.com/api/docs/models/gpt-5.6-luna)

| Proposed level | Guide draft | Work draft |
| --- | --- | --- |
| None | Extract the field name from this rule: Usage links an Effort Check to a turn using checkId. | Unavailable on this Work target. |
| Low | Explain what Link next correction does to a suggested effort when High is supported. | Locate the rule that raises a linked correction towards High and report its source. |
| Medium | Use an example to distinguish linking a correction from changing the selected effort before Send. | Add a case for a linked correction on a model with Low, Medium and High. Assert a one-step increase and preservation of the user's selected effort. |
| High | Compare an explicitly unsuccessful result, a tool failure and a connection error. Predict when a suggestion can increase and how you would verify it. | Test a correction linked after Send and before acceptance. Verify the submitted correction is consumed and the newly linked one remains. |
| Extra high | Trace a correction linked after Send but before acceptance. Explain how an implementation could attach it to the wrong request and design a test that detects it. | Track two checks across a sidebar reload with repeated numeric request IDs. Assert that the Usage entries and correction are attributed to the right check and turn. |
| Max | Audit correction attribution when request numbers restart, earlier turns are recovered and two attempts share a task. Derive the identifiers and timing evidence needed to avoid stale advice and duplicate usage attribution. | Build a deterministic recovery test covering reused request numbers, interrupted turns, late acceptance and a correction relinked to the same task. Verify both the composer and Usage records against an independent expected sequence. |
