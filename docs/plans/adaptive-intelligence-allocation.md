# Adaptive Intelligence Allocation

## Goal

Evaluate how well current Effort Check helps people choose a suitable model and reasoning effort for a draft in Guide or Work. Keep the checker, recommended destination and committed selection distinct. A user can apply advice to the draft and choose separately whether to send it.

## Milestones

- [x] M1 - Establish the current local-rules baseline for Guide and Work.
- [x] M2 - Verify that local model checkers receive the intended draft and capabilities.
- [x] M3 - Evaluate effort and model recommendations on matched drafts.
- [x] M4 - Verify the composer’s check and apply behaviour in Guide and Work.
- [x] M5 - Verify assessment context boundaries and recovery from checker failures.
- [x] M6 - Decide which Effort Check behaviours to retain or revise.

## Decisions and dependencies

All six milestones cover assessment only, using synthetic drafts and the assessment tests in the Conatus checkout. Guide and Work identify the destination whose capabilities are being assessed. Drafts that ask for commands, edits or research are inputs to the checker. Leave Send and Run in Codex untouched in live checks. Use simulated providers or sessions to inspect outbound messages and assert that checking and applying start no Guide reply or Work task.

Start with local rules and use available Apple Foundation Models or an installed Ollama tag for local model checks. Record the checker independently of the selected and recommended target models. Keep the core evaluation local. Any later live cloud checker comparison or evaluation of completed answers and code changes can be scoped separately. [Current UX](../effort-check.md) · [Draft assessment architecture](../architecture.md#draft-assessment)

The [archived CLI pilot](retired/adaptive-intelligence-allocation-cli.md) preserves the original milestone titles, verification records and queue benchmark results. Those results describe the saved-plan runner and automatic Guide review used by the pilot.

## Next action

Plan complete. Follow-up investigations are recorded below.

### M1 · Local rules

Run `npm run --silent cona -- check-prompts` and record the revision, Node.js version and captured target catalogue. Use the [prompt bank](../effort-check-model-prompts.md) and the precise edit, intermittent failure and ambiguous request from the [Effort Check UX](../effort-check.md#examples). Record the suggested effort, clarification or abstention and whether the result fits the target’s supported levels. Keep reserved capability probes separate. Treat the prompt bank’s proposed levels as hypotheses.

### M2 · Local model inputs

Use G02 and W06 as the initial smoke check. Compare the same draft with the selected target alone and with eligible alternatives, keeping its starting model and supported efforts fixed. Use the provider fixture for the single-target comparison. CLI filters select prompt rows and still supply the bank’s candidate catalogue. Check that multiline drafts, mode and capabilities reach the checker intact. Record input or validation failures separately from judgement errors. [Live suite](../effort-check-live-tests.md#apple-input-check) · [CLI procedure](../cli.md)

### M3 · Recommendation quality

Compare local rules and the selected local model checker on the same Guide and Work drafts, with empty history, no attachments and research off. Define acceptable effort ranges before scoring. Score purpose, work, supported pairs, focused clarification and appropriate abstention. Record model switches separately from effort changes. Start with the [core live-test cases](../effort-check-live-tests.md#recommendation-quality), repeat model checks in rotating order and record latency, failures and usage where available. Report scores as assessment evidence.

### M4 · Composer behaviour

Use **Run and Debug → Run Conatus** to check the compact chip, keyboard disclosure, Escape and explicit application in both modes. Confirm that Check leaves the selection alone, Apply updates the draft selection together and saved defaults stay available. Exercise edits and mode, target or catalogue changes during pending assessment. Use existing simulated submission tests to verify that Send would use the committed selection, including while a check is pending, and that stale pairs preserve the draft.

### M5 · Context and failures

Use synthetic history and attachments to verify what reaches each checker. Check destination isolation, bounded completed history, attachment changes and redacted logs. Exercise cancelled, late, unavailable and malformed checks and unsupported recommendations. Confirm that the draft and selected pair stay available, the user can check again and a local checker failure preserves local routing.

### M6 · Decisions

The matched comparison started with Sol, with Medium and High available. For model-backed checks, the fixture also offered Astra with Medium available. The range score counts effort within the range set before the run or the expected clarification.

| Checker | Mode | Checks | Recommendations | Clarifications | Abstentions | Errors | Expected effort or clarification |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Local rules | Guide | 7 | 4 | 1 | 2 | 0 | 5/7 |
| Local rules | Work | 7 | 4 | 1 | 2 | 0 | 5/7 |
| Ollama `qwen4-review:64k` | Guide | 21 | 17 | 3 | 0 | 1 | 18/21 |
| Ollama `qwen4-review:64k` | Work | 21 | 17 | 3 | 0 | 1 | 20/21 |

The Ollama median was 1.87 seconds in Guide and 1.76 seconds in Work. Apple passed the two Guide smoke checks and three Work smoke checks in the native run, including the multiline Work input. Apple did not run the full matched suite.

**Retain**

- Keep local rules as the default. They handled the clear Low, High and clarification examples without inference. Keep explicit abstention when a classified effort is unavailable. In this fixture that left two narrow drafts per mode without advice.
- Keep local model checks available on demand, especially when the selected model has a restricted effort range or the user wants model advice. Ollama covered all four narrow drafts at the lowest supported setting. It kept Astra for the narrow checks that started there and switched to Sol for the two investigations. Keep a focused question for material ambiguity and require a task-specific reason for a model switch.
- Keep deliberate Apply and separate Send in both modes. Preserve the draft and selected pair on failure, offer **Check again**, and keep local checks on the selected local path. Retain destination-specific capability validation and bounded, explicitly attached context.

**Follow up**

- Reproduce Ollama’s incomplete G02 and X02 responses and capture the completion reason and output-token count. Check whether the existing output limit contributed before changing it. Preserve the original failed attempts as availability evidence.
- Recheck investigative effort calibration on G06 and W03 with both starting models. G06 returned Medium twice with Sol selected. W03 returned Medium twice after switching from Astra to Sol. Keep these as review cases for the current rubric.
- Treat Apple’s availability probe and successful generation as separate checks. Record the native execution environment alongside results so a sandbox-specific failure can be reproduced separately from a judgement error.

The evidence covers one repeated local model checker, Apple smoke checks and simulated alternate-model application. Task quality, cloud checker judgement and savings per completed objective require a separate evaluation with independent acceptance checks.

## Activity

### 2026-12-26 · Local assessment

Tested source revision `e4b6c1d` with Node.js 24.15.0 and Ollama 0.40.25 using `qwen4-review:64k`. The core provider comparison used captured Sol and Astra capabilities, empty history, no attachments and research off, including for the paired X01 and X02 drafts. No live Guide reply or Work task was sent.

- Verified · M1 - Establish the current local-rules baseline for Guide and Work. The rules returned supported advice on all 94 prompt-bank rows, with 36 exact matches to the proposed levels and eight reserved probes excluded. The three UX examples returned Low, High and a focused clarification.
- Verified · M2 - Verify that local model checkers receive the intended draft and capabilities. Apple and Ollama recommended Medium for G02 and W06 with one or two targets and retained the run-and-report scope for a multiline draft. The loopback request capture and the Apple framing test preserved the complete input. Apple generation failed inside the shell sandbox and succeeded on all five smoke cases outside it.
- Evaluated · M3 - Evaluate effort and model recommendations on matched drafts. With Sol selected, local rules returned eight recommendations and two clarifications, and abstained on four narrow drafts because the fixture lacked Low. Across three repeats of the 14 drafts, Ollama gave 34 supported recommendations, six clarifications and two incomplete responses. It covered all four narrow cases and kept Sol on every recommendation. Median assessment latency was 1.85 seconds, with 52,465 reported tokens across the 42 checks. With Astra selected on four cases repeated three times, Ollama retained Astra for both narrow cases and switched to Sol for both investigations. It varied between Medium and High on the Apple diagnosis. These are assessment results for one local checker and a two-model fixture.
- Partially verified · M4 - Verify the composer’s check and apply behaviour in Guide and Work. `npm run check` passed all 382 tests, including simulated Apply, pending-check submission and rejection cases. The live keyboard, layout and Apply checks remain open. VS Code showed the user’s regular workspace and reported that the UI had changed when opening a separate window was attempted.
- Verified · M5 - Verify assessment context boundaries and recovery from checker failures. A controlled host check verified bounded completed history, Guide isolation, attachment withdrawal, malformed and unavailable checker responses, retry, log redaction and no fallback to another provider. Existing tests covered late replies and invalid selections.

### 2026-12-26 · Composer rerun

- Verified · M4 - Verify the composer’s check and apply behaviour in Guide and Work.
- Evidence · **Run Conatus** launched the Extension Development Host from revision `223c9e9`. With local rules, opening either mode’s Low suggestion left the committed effort at Medium. Space reopened the disclosure after Escape closed it. **Use Low** updated the Send tooltip while preserving the draft. Switching modes preserved text and restored the saved effort. Editing the Work draft replaced the Low advice with High while the committed effort stayed Low. The mode switch, chip and Send fit at approximately 320 pixels of sidebar width. The original draft and layout were restored, and no draft was sent.
- Evidence · All 69 focused tests passed. Alternate-model application, withdrawal of a candidate and sending with a pending check were verified with simulated sessions.

### 2026-12-26 · Consolidation

- Completed · M6 - Decide which Effort Check behaviours to retain or revise.
- Evidence · Consolidated Guide and Work results from the matched drafts, the Apple smoke checks and the composer rerun. Retained the current default and advisory workflow. Recorded follow-up for checker reliability and effort calibration and updated the assessment test procedure.
