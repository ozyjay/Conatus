# Adaptive Intelligence Allocation

## Goal

Evaluate how well current Effort Check helps people choose a suitable model and reasoning effort for a draft in Guide or Work. Keep the checker, recommended destination and committed selection distinct. A user can apply advice to the draft and choose separately whether to send it.

## Milestones

- [x] M1 - Establish the current local-rules baseline for Guide and Work.
- [x] M2 - Verify that local model checkers receive the intended draft and capabilities.
- [x] M3 - Evaluate effort and model recommendations on matched drafts.
- [ ] M4 - Verify the composer’s check and apply behaviour in Guide and Work.
- [x] M5 - Verify assessment context boundaries and recovery from checker failures.
- [ ] M6 - Decide which Effort Check behaviours to retain or revise.

## Decisions and dependencies

All six milestones cover assessment only, using synthetic drafts and the assessment tests in the Conatus checkout. Guide and Work identify the destination whose capabilities are being assessed. Drafts that ask for commands, edits or research are inputs to the checker. Leave Send and Run in Codex untouched in live checks. Use simulated providers or sessions to inspect outbound messages and assert that checking and applying start no Guide reply or Work task.

Start with local rules and use available Apple Foundation Models or an installed Ollama tag for local model checks. Record the checker independently of the selected and recommended target models. Keep the core evaluation local. Any later live cloud checker comparison or evaluation of completed answers and code changes can be scoped separately. [Current UX](../effort-check.md) · [Draft assessment architecture](../architecture.md#draft-assessment)

The [archived CLI pilot](retired/adaptive-intelligence-allocation-cli.md) preserves the original milestone titles, verification records and queue benchmark results. Those results describe the saved-plan runner and automatic Guide review used by the pilot.

## Next action

M4 - Verify the composer’s check and apply behaviour in Guide and Work.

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

Summarise results by mode and checker. Record where local rules suffice, where a local model adds value, where the checker should ask or abstain and which issues warrant follow-up. Record evidence gaps and any later evaluation needed to validate downstream task quality. Update the current test procedure or UX guidance where the findings warrant it.

## Activity

### 2026-12-26 · Local assessment

Tested source revision `e4b6c1d` with Node.js 24.15.0 and Ollama 0.40.25 using `qwen4-review:64k`. The core provider comparison used captured Sol and Astra capabilities, empty history, no attachments and research off, including for the paired X01 and X02 drafts. No live Guide reply or Work task was sent.

- Verified · M1 - Establish the current local-rules baseline for Guide and Work. The rules returned supported advice on all 94 prompt-bank rows, with 36 exact matches to the proposed levels and eight reserved probes excluded. The three UX examples returned Low, High and a focused clarification.
- Verified · M2 - Verify that local model checkers receive the intended draft and capabilities. Apple and Ollama recommended Medium for G02 and W06 with one or two targets and retained the run-and-report scope for a multiline draft. The loopback request capture and the Apple framing test preserved the complete input. Apple generation failed inside the shell sandbox and succeeded on all five smoke cases outside it.
- Evaluated · M3 - Evaluate effort and model recommendations on matched drafts. With Sol selected, local rules returned eight recommendations and two clarifications, and abstained on four narrow drafts because the fixture lacked Low. Across three repeats of the 14 drafts, Ollama gave 34 supported recommendations, six clarifications and two incomplete responses. It covered all four narrow cases and kept Sol on every recommendation. Median assessment latency was 1.85 seconds, with 52,465 reported tokens across the 42 checks. With Astra selected on four cases repeated three times, Ollama retained Astra for both narrow cases and switched to Sol for both investigations. It varied between Medium and High on the Apple diagnosis. These are assessment results for one local checker and a two-model fixture.
- Partially verified · M4 - Verify the composer’s check and apply behaviour in Guide and Work. `npm run check` passed all 382 tests, including simulated Apply, pending-check submission and rejection cases. The live keyboard, layout and Apply checks remain open. VS Code showed the user’s regular workspace and reported that the UI had changed when opening a separate window was attempted.
- Verified · M5 - Verify assessment context boundaries and recovery from checker failures. A controlled host check verified bounded completed history, Guide isolation, attachment withdrawal, malformed and unavailable checker responses, retry, log redaction and no fallback to another provider. Existing tests covered late replies and invalid selections.
