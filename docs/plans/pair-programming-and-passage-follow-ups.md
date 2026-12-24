# Pair programming and passage follow-ups

## Goal

Keep Work running while the user explores an idea with Guide. Let Guide spot a concrete problem in an active Work turn and show the evidence beside that turn. Give the user a way to steer Work from a suggestion or turn a passage in the timeline into a linked Guide follow-up and an editable brief.

Start with manual approval for steering. A second perspective can save rework, but a review also consumes time and model usage, and Work may have already addressed the problem by the time Guide replies.

## Milestones

- [ ] M1 - Verify concurrent Guide and Work updates in the shared timeline.
- [ ] M2 - Preview and steer the active Work turn from a Guide suggestion.
- [ ] M3 - Offer opt-in Guide review at a Work checkpoint.
- [ ] M4 - Explore a selected passage and bring a conclusion back to Work.
- [ ] M5 - Evaluate opt-in automatic steering within the approved Work scope.

## Next action

M1 - Verify concurrent Guide and Work updates in the shared timeline.

## M1 · Shared timeline

The sidebar already renders both streams in submission order. Extend the [concurrent-stream coverage](../../test/sidebar-models.test.mjs) to assert that interleaved updates reach the correct timeline entries, switching modes preserves the draft, and stopping one turn lets the other continue. Verify in VS Code’s **Run and Debug → Run Conatus** with a Guide reply and a Work task active together. Check that the reading position stays put while the user reads above the live turns. Fix any gaps exposed by those checks.

## M2 · User-approved steering

Start with an explicit **Ask Guide to review** action on a running Work turn. Preview the evidence and Guide destination before the review. Show a suggestion beside the source turn with its rationale, evidence link and editable steering text. **Steer Work** applies the edited text only while the reviewed evidence still applies to that turn. Dismissing the suggestion leaves Work running. If Work finishes or the evidence becomes stale, offer an editable follow-up in the same Work conversation.

Keep evidence selection and dispatch in the extension host. Bind suggestions to the workspace, thread, active turn and checkpoint. Recheck the binding on approval and dispatch. The App Server’s `turn/steer` accepts `threadId`, `expectedTurnId` and `input`, and returns the accepted `turnId`. The generated Codex CLI 0.178.0 schema confirms those fields. Verify the schema again for the CLI version under implementation and treat the acknowledgement as delivery to that turn. A turn mismatch, unsupported method or ambiguous delivery leaves the suggestion available for manual follow-up. [Codex App Server documentation](https://learn.chatgpt.com/docs/app-server#steer-an-active-turn)

Test approval, editing, dismissal, duplicate clicks, stale evidence, late completion and rejected or uncertain delivery with a fake App Server. Verify with a live active turn in the development host that Codex receives one steering instruction in the same thread. Keep cancellation as an explicit **Stop Work** action. An interrupted turn can have already applied edits.

## M3 · Checkpoint review

Offer **Pair programming** as an opt-in setting for a Work run. Start with one checkpoint worth learning from, such as a completed verification command that failed. Use observed Work events to identify the checkpoint and deduplicate repeated notifications. Give Work room to repair the problem. Offer a single review at a time, with a per-run cap and a short deadline. If Guide is already answering, skip the checkpoint and leave manual review available.

Show the provider, checkpoint types and evidence that may be shared before enabling the setting. Send the relevant acceptance criterion and a bounded excerpt from the observed result. Use the dedicated [Guide review role](guide-work-redesign.md) and keep existing provider, workspace access and approval boundaries in force. Guide can return no suggestion. On timeout or revocation, discard the pending result and let Work continue. Late results for a finished turn remain usable as follow-ups only when the review was still authorised.

Replay Work events in tests. Verify one review for an eligible checkpoint and zero additional requests when the event repeats. Verify that disabled or revoked access prevents dispatch and that steering requires user approval. Exercise a routine failure that Work repairs on its own and a case where Guide identifies a useful change. The [Guide and Work redesign](guide-work-redesign.md) owns recovery after a finished turn reports a blocker. Coordinate the two paths so the same evidence triggers a single review.

## M4 · Passage follow-ups and briefs

Bring Noteboard’s **Explore this passage** interaction into the timeline. Select text in a completed Guide or Work reply and open an editable Guide question with a link back to the selection. Build and validate the source excerpt in the host using the saved turn and selection. Preserve an existing composer draft and use the existing Guide send path when the user submits the question. Render the follow-up in the timeline with a link back to its source. Reopening history restores that link, with an unavailable-source state if the original turn was deleted. [Noteboard workflow](https://github.com/ozyjay/Noteboard#try-the-workflow)

Let the user select completed Guide follow-ups and consolidate them through the existing editable [brief and handover flow](../architecture.md#linked-conversations). The preview shows the source links, selected evidence and Work destination. The user edits the brief and sends it as a follow-up, or explicitly chooses steering if the original Work turn is still active and the evidence still applies. Start with links in the timeline. A spatial board is a later decision informed by how people use those links.

Test passage selection in prose and code, preservation of the draft, reopening and deleting linked history, and dismissal before sharing. Check selection, keyboard access and source navigation in the VS Code development host while Work continues. Follow the [Effort Check UX](../effort-check.md) and apply the Effort Check review skill before changing composer behaviour.

## M5 · Automatic steering pilot

Use the manual pilot to compare useful interventions, stale suggestions, extra latency and tokens, and rework. If the results support automation, pilot a separate, explicit per-run approval for Guide to steer against a named acceptance criterion. Require current evidence, a concrete adjustment within the approved scope and one steering attempt per checkpoint. Record what Guide sent, why and whether Work accepted it. Keep an immediate way to disable further steering. Require a user decision for changes to the plan, scope, permissions or Git actions.

Start with a reproducible fixture, such as a small refactor where a test exposes a missed behaviour. Run the same task with the same model, effort and acceptance checks with pair programming off and with approved steering. Verify that revocation, cancellation, restart, a new turn and duplicate events prevent late or repeated steering. Use the results to decide whether to ship automatic steering or keep user approval for each suggestion.
