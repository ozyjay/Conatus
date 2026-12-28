# Changelog

## 1.5.0

### Effort Check

- Guide suggests a response length that you can apply to the current draft.
- Effort recommendations show the reply or task model alongside the effort. Settings explains what local rules and model checks can recommend.
- Mode suggestions take precedence. When Work already identified the next priority, a question about what to implement next can suggest Guide and check effort after switching.

### Fixed

- Effort Check local rules use completed replies from earlier Work threads in the same conversation for short follow-ups. Moving away from a shared conversation clears advice that relied on it.

### Added

- Added native Plan and Goal to Work, with plan approval and goal pause and resume.

- Paste images into the Guide and Work composer, with a preview and an individual remove control before sending.

- Added automatic local Qwen4 routing for Guide, Work, research and reviews, with optional public search through SearXNG.
- Added live activity in both modes.
- Added a compact running indicator to Guide and Work mode controls.
- Added the latest automated Work outcome and a next-step hint to Guide.
- Added project guidance discovery, optional repository skill reads and per-task approval instructions for guidance edits.
- Added Usage with token trends, thinking effort, task ratings and workflow reports. Live display and history preferences remain in Settings.
- Added six colour palettes and a Subtle intensity option for all nine palettes. Mermaid diagrams follow appearance changes.
- Added optional text and graph displays for Guide and Work token activity. Live rates appear as tokens are reported or reply text streams. Graph plots new tokens alongside tool activity, and live counts cover the current turn.
- Added supervised Automate with optional adaptive Guide review effort, pause and resume controls, and workflow usage reporting. Each Work run requires approval.
- Introduced Cona as the assistant’s nickname in the sidebar, Effort Check and Codex task review.
- Added advisory Auto, a Chat timeline with dismissible Codex proposals, a per-task return choice and reviewed sharing of additional context.
- Added structured handover templates, source comparisons and optional fidelity checks.
- Added local usage and quality reporting with optional 30-day workspace retention.
- Added a portable desktop VSIX for Windows, Linux and macOS alongside the Apple silicon build with Apple Foundation Models.

### Changed

- Guide creates new files directly when asked with Workspace files enabled. Editing an existing file or moving it to Trash still requires approval.

- Moved Usage to an icon button beside Settings in the header. It stays there when the report opens and closes.

- Replaced the Guide and Work labels in the composer with icons and kept the names in tooltips and screen reader labels.

- Removed the sidebar’s task review and goal automation controls and the CLI’s goal runner. Guide and Work use the shared conversation for planning and direct implementation.

- Guide and Work now share a conversation timeline, context and history picker. The extension clears previous sidebar histories on upgrade.
- Clarified how to check Git history when a verified plan finishes with a commit error.
- Extended dependency checks to reject prohibited cross-feature imports and direct dependencies between the task and workflow coordinators, even when no cycle exists.
- Simplified workflow coordination by separating Guide review execution, plan preparation and Git checks. Completion now saves the Work evidence marker and task count together.
- Automation and local Effort Check now use structured verification evidence independently of summary wording. Conflicting reports favour failures, and incomplete retries cannot clear failed checks.
- Centralised workflow saving and restoration. Added tests for interrupted and failed writes, legacy plans and renewed consent after restart.
- Separated Guide review prompts, reply validation and automatic review effort selection from workflow coordination. Added isolated tests for recovery evidence, fallback effort and clarification.
- Made workflow status requests read-only. Refreshing the sidebar or viewing shared context no longer starts waiting reviews or Effort Checks, switches plans or changes automation consent.
- Guide and Work follow replies independently. Scroll up to pause and use **Resume auto-scroll** to catch up.
- Usage now shows overall reported tokens across retained records and a separate estimate for each live reply.
- Grouped host and sidebar modules by feature and added a test for circular dependencies between modules and feature directories.
- Separated sidebar message handling from extension activation so conversation, provider and preference behaviour can be tested independently.
- Separated sidebar session and draft decisions from control binding and rendering, preserving Guide and Work routing and effort selection.
- Moved Guide and Work message dispatch into the submission module. Handover supplies reviewed context only when requested.
- Replaced Guided, Chat and Codex tabs with Guide and Work. Switch instantly and bring context across explicitly.
- Combined task review, context and effort in one dialog, defaulting to the linked Work thread.
- Prefer stable standalone Codex installations and skip prereleases unless explicitly selected with `conatus.codexPath`.
- Expanded Effort Check explanations and linked corrections. Added a 30-case synthetic provider benchmark.

### Fixed

- Restore saved effort and Effort Check timing even when model state arrives before profile settings. The selected local checker also survives a reload.

- Fixed Resume repeating newly recorded Work summaries in project plans after an interrupted workspace save.
- Fixed interrupted saves leaving a finished task in Guide with an incomplete Work exchange. Refreshing a result during a later Work turn now preserves both replies across restarts. Recovery never reruns Work or starts a Guide review.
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
