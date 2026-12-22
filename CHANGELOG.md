# Changelog

## Unreleased

### Added

- Added automatic local Qwen4 routing for Guide, Work, research and reviews, with optional public search through SearXNG.
- Added a fresh Work conversation option that keeps a saved plan, its progress and recent evidence.
- Added focused Guide reviews for narrow changes and optional Apple or Ollama verification for routine documentation.
- Added optional adaptive Work effort for later milestones under Run until complete.
- Added opt-in Work allocation limits, observed verification and token accounting for Ollama assessments and briefs.
- Added Guide response details and benchmark checks for compaction, approval reviews and plans spanning multiple Work threads.
- Added account-wide weekly usage changes by plan and milestone in Usage → Workflows.
- Added a completed plan export and a portable benchmark for comparing equivalent standalone Codex goals.
- Guide suggests an editable title and goal for new milestone plans with ChatGPT or local Ollama. Plan filenames use the title when available and add a number for duplicates.
- Added **Run until complete** for milestone plans. Cona can start the next verified step automatically while keeping **Review each task** as the default.
- Added living Markdown plans in `docs/plans/`, a Plans picker and a shorter milestone review dialog. Project evidence survives conversation clearing and distinguishes recognised command exits from reported test results.
- Added live activity on both modes and a shared automation status. Work warns when sending would interrupt Guide’s automatic review.
- Added the latest automated Work outcome and a next-step hint to Guide.
- Added project guidance discovery, optional repository skill reads and per-task approval instructions for guidance edits.
- Added persistent milestone plans to Automate, with evidence, documentation review, Markdown export and milestone-aware Effort Check.
- Added Usage beside Guide and Work with token trends, thinking effort, task ratings and workflow reports. Live display and history preferences remain in Settings.
- Added six colour palettes and a Subtle intensity option for all nine palettes. Mermaid diagrams follow appearance changes.
- Added optional text and graph displays for estimated Guide and Work output speed, with a rolling 10-second average.
- Added supervised Automate with optional adaptive Guide review effort, pause and resume controls, and workflow usage reporting. Each Work run requires approval.
- Introduced Cona as the assistant’s nickname in the sidebar, Effort Check and Codex task review.
- Added advisory Auto, a Chat timeline with dismissible Codex proposals, a per-task return choice and reviewed sharing of additional context.
- Added structured handover templates, source comparisons and optional fidelity checks.
- Added local usage and quality reporting with optional 30-day workspace retention.
- Added a portable desktop VSIX for Windows, Linux and macOS alongside the Apple silicon build with Apple Foundation Models.

### Changed

- Guide and Work now share a conversation timeline, context and history picker. The extension clears previous sidebar histories on upgrade.
- Guide now requests numbered milestones (`M1 - `, `M2 - `, …) in new plans.
- Reduced repeated Guide context in milestone reviews and added shorter workspace excerpts with follow-up reads.
- Clarified how to check Git history when a verified plan finishes with a commit error.
- Extended dependency checks to reject prohibited cross-feature imports and direct dependencies between the task and workflow coordinators, even when no cycle exists.
- Simplified workflow coordination by separating Guide review execution, plan preparation and Git checks. Completion now saves the Work evidence marker and task count together.
- Separated task dispatch and recovery from workflow coordination. The application now routes task outcomes and checks approval before continuing a milestone plan.
- Automation and local Effort Check now use structured verification evidence independently of summary wording. Conflicting reports favour failures, and incomplete retries cannot clear failed checks.
- Centralised workflow saving and restoration. Added tests for interrupted and failed writes, legacy plans and renewed consent after restart.
- Separated Guide review prompts, reply validation and automatic review effort selection from workflow coordination. Added isolated tests for recovery evidence, fallback effort and clarification.
- Separated workflow transition decisions from execution and added isolated tests for consent changes, interrupted reviews, recovery and milestone continuation.
- Made workflow status requests read-only. Refreshing the sidebar or viewing shared context no longer starts waiting reviews or Effort Checks, switches plans or changes automation consent.
- Choosing **Run until complete** now selects local milestone commits by default. Progress summaries render inline Markdown.
- Guide and Work follow replies independently. Scroll up to pause and use **Resume auto-scroll** to catch up.
- Usage now shows overall reported tokens across retained records and a separate estimate for each live reply.
- Restricted optional milestone commits to verified Work patches and the updated project plan. Conatus now checks each file against the starting commit and successive patches, rejecting unrelated same-file edits and incomplete patch evidence before staging.
- Grouped host and sidebar modules by feature and added a test for circular dependencies between modules and feature directories.
- Separated sidebar message handling from extension activation so conversation, provider and preference behaviour can be tested independently.
- Separated sidebar session and draft decisions from control binding and rendering, preserving Guide and Work routing and effort selection.
- Centralised how Effort Check, the milestone display and Send interpret next-step requests and attached context.
- Resume can reconcile interrupted reviews and later direct Work, recording verified milestones in order before proposing the next task. Direct Work summaries are optional and previewed.
- Moved Guide and Work message dispatch into the submission module. Handover supplies reviewed context only when requested.
- Replaced Guided, Chat and Codex tabs with Guide and Work. Switch instantly and bring context across explicitly.
- Combined task review, context and effort in one dialog, defaulting to the linked Work thread.
- Prefer stable standalone Codex installations and skip prereleases unless explicitly selected with `conatus.codexPath`.
- Expanded Effort Check explanations and linked corrections. Added a 30-case synthetic provider benchmark.

### Fixed

- Fixed Resume repeating newly recorded Work summaries in project plans after an interrupted workspace save.
- Fixed interrupted saves leaving a finished task in Guide with an incomplete Work exchange. Refreshing a result during a later Work turn now preserves both replies across restarts. Recovery never reruns Work or starts a Guide review.
- Fixed automatic milestone commits accepting unrelated executable-bit changes to new, tracked and archived project plans.
- Fixed milestone reviews missing `npm run bundle` results and flagging earlier failures after a successful rerun.
- Fixed Usage linking a turn to a different Effort Check when the sidebar reloaded before the turn finished.
- Fixed a delayed Send acknowledgement clearing a correction linked for the next message.

## 1.2.0

The slim Apple silicon package reuses the official Codex extension’s CLI, then standalone installations and the verified runtime cache. If none work, Conatus offers a download of Codex 0.137.0. The preview includes runtime diagnostics, interactive requests, opt-in Chat research and reviewed inline Codex tasks.

The new Conatus logo shows a rising wing. The Extensions view uses the full-colour logo and the Activity Bar uses a monochrome version.

## 1.1.0

Renamed the extension to Conatus and changed its VS Code ID to `crunchycodes.conatus`. VS Code treats Conatus as a separate extension. Sign in again and set `conatus.codexPath` if you use a custom CLI path. Local conversations and preferences from ThinkDial and CodexEC stay with their respective installations.

## 0.1.5

Continue the latest partial Chat reply after a failure or stop. Chat now waits up to two minutes between stream updates and logs the failure category without conversation text.

## 0.1.4

Use Apple Foundation Models for on-device Effort Check on compatible Apple silicon Macs with macOS 26 or later.

## 0.1.3

Effort Check can use an installed Ollama model for on-demand or automatic draft assessments in Chat and Codex.

## 0.1.2

Local Effort Check recognises more Chat and Codex tasks, asks more specific clarification questions and weighs follow-on work in multi-step requests.

## 0.1.1

New windows in the same VS Code profile remember manual thinking efforts, selector visibility and check timing. Codex remembers a separate effort for each task model.

## 0.1.0

Starts the 0.1 preview series and adds a tested patch release command for local VSIX upgrades.

## 0.0.1

Initial preview with Chat and Codex conversations, Effort Check, model selection, reviewed conversation handovers, local history controls and ChatGPT sign-out.
