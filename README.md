# <img src="media/icon.png" width="56" height="56" align="absmiddle" alt=""> Conatus

Conatus is an independent VS Code extension that lets you talk through a problem with ChatGPT or Ollama and run coding tasks with Codex. You choose which parts of the conversation to share between them.

## How much thinking does a task need?

Fixing a typo in a queue worker might take one edit. Finding out why the worker sometimes runs the same job twice after a restart could mean tracing retries, checking logs and writing a test that reproduces the failure.

The model’s **thinking effort** setting controls how much reasoning it can use for a task. **Effort Check** can read your draft, explain the work involved and suggest a supported effort. Model-backed checks can also suggest a model from the active destination’s catalogue. Local rules are the default.

You decide whether to apply the suggestion. You can always send with your current setting, even while a check is running.

## Choose how to work

Meet **Cona**, the assistant in the Conatus sidebar. Open **Settings → Appearance** using the gear icon to switch from Compact to Comfortable spacing or choose a font and font size. Under **Colour palette**, choose Forest, Ocean, Plum, Lagoon, Indigo, Rose, Ember, Amber or Slate. Set **Colour intensity** to **Rich** (default) for coloured surfaces or **Subtle** for neutral backgrounds with softer accents. Each palette follows VS Code’s light or dark mode. High-contrast themes keep their VS Code colours. The Settings header shows the extension version and build number (UTC build time in `YYYYMMDDhhmmss` format).

- **Guide** opens by default. Ask Cona questions, research the web, inspect authorised workspace files or plan a change with ChatGPT or Ollama.
- **Work** sends tasks directly to Codex in the displayed workspace and thread. Codex controls command and file permissions.
- **Usage** shows local activity while Guide and Work keep running. Press Escape or select Usage again to return to your draft.

Guide and Work can run at the same time. Each busy mode shows **Active**. Both routes stream into one conversation. Select a mode to change where your draft goes. Scroll up to read earlier messages, then select **Resume auto-scroll** or scroll to the bottom to follow again.

## Get started

- [Install Conatus](docs/installation.md) and choose a build.
- [Set up providers](docs/providers.md) for Guide, Work and Effort Check.
- [Run benchmarks](docs/benchmarks.md) for Effort Check or a completed plan.
- [Run a goal in the terminal](docs/cli.md) with Cona CLI.

1. Type “Find out why queue jobs sometimes run twice after a worker restarts.” Open the suggestion beside your draft to see Cona’s reasoning. For example, if you see **Suggest High**, choose **Use High** to apply it or press Escape to keep your current setting.
2. To see the effort selector at all times, open **Settings**, expand **Effort Check** and choose **Manual** under **Effort selection**.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/effort-check-light.png">
  <img src="docs/effort-check.png" width="360" alt="In Guide mode, Cona suggests High effort because the queue failure may depend on timing or state across several steps.">
</picture>

## Reviewing Codex tasks in Guide

The Guide timeline keeps each reviewed task with its proposal. Dismiss a proposal without losing your draft, or restore it later. Before launch, clear **Include the result summary in Guide** to keep the result Codex only. **Review Work results** opens the specific completed exchange for review. **Link next correction** marks your next Guide request as a correction to the task. Effort Check can suggest a higher supported level for that correction. Remove the link above the draft to discard the hint.

Choose **Review task →** under a Guide reply. Connect to Codex if prompted. The review opens with editable instructions, the linked Work thread if available (otherwise a new one), the workspace, model and effort. Expand **Customise what to share** to include other exchanges or a brief. The default context includes the originating request. The proposal appears once in the instructions. Confirm any link replacement and choose **Run in Codex**.

Keep chatting while Work runs. **Stop task** interrupts Codex independently. **Open in Work** opens the thread. If saving a result is interrupted, Conatus tries to finish saving it from a local checkpoint when you reopen the workspace. For an unknown outcome, use **Refresh result** and inspect the thread. You can refresh a saved result while a later reply is streaming in the same thread. Recovery never reruns Work or starts a Guide review.

**Review Work results** on a Guide card or **Finish and return to Guide** in Work lets you select additional exchanges. **Attach and continue** leaves the draft editable until you send it.

## Usage

Open **Usage** beside Guide and Work. **Overall tokens** sums all available provider totals across retained records, independent of the selected period. With history off, it covers this session. **Overview** shows reported tokens, trends, thinking effort and Effort Check activity. Choose **This session**, **Today**, **Last 7 days** or **Last 30 days**. Calendar periods use local completion dates and include any retained sessions. Missing provider counts appear as unavailable and partial totals are labelled.

Use **Requests** to inspect individual records. Under **Work tasks**, mark whether a task met its acceptance criteria independently of completion. **Workflows** groups linked requests and checks in the selected period, counting overlapping time once.

In **Usage → Workflows**, expand a workflow to see linked Work, Guide and Effort Check usage.

Measurements last for the extension host session by default. **Usage settings** lets you opt in to keeping up to 2,000 records locally for 30 days or clear the records.

**Settings → Usage and quality → Live usage** controls the speed display above the composer and in Usage. Choose **Off** (default), **Text** or **Graph**. Each active Guide or Work reply shows an estimated token count for the visible reply, its output speed over the previous second and a rolling 10-second average. Graph plots 30 seconds of activity with a dashed average line. Pauses between bursts of text count towards the average.

Live speed uses roughly four characters per token. Accuracy varies with the model, language and code. Input, hidden reasoning and command output are excluded. These estimates stay in the sidebar and are separate from provider usage reports.

## Project guidance

With **Settings → Guide → Workspace files** enabled, Guide can discover AGENTS.md, README, changelog, Markdown docs and plans, then read relevant excerpts. To include `.agents/skills/*/SKILL.md`, enable **Repository skills** separately. This setting is off by default. Guide treats retrieved material as reference information. Choose only files you can share with your Guide provider.

Work uses Codex’s project guidance and checks whether the change affects user or developer documentation. In a delegated task, review any proposed AGENTS.md or skill edits in **Instructions** and tick the separate approval for that run. Otherwise Work is instructed to recommend those changes separately. This instruction does not change Codex filesystem permissions.

## Automate reviews

In task review, keep summary sharing on, tick **Automate** and set a goal with a clear finish. Confirm the Guide effort and research permissions before starting Work.

After each approved task, Guide reviews the shared result against the goal. It proposes a next task or correction, asks a question or reports completion. Open **Review task** and approve each new Work run. For terminal use, run a goal with the [Cona CLI](docs/cli.md).

Pause, edit the goal, resume or end the workflow from either mode. Pausing leaves an approved Work task running. After a restart, unfinished goal workflows wait for **Resume**. If a review failed, choose **Retry review**.

The automation status shows who is working. In Guide, expand **Latest Work** to see the shared result summary and the next action. Sending a direct Work message during an automatic review pauses automation.

**Let Effort Check choose Guide review effort** uses the current checker for each review, even if ordinary draft checks are on demand. The confirmed effort is the fallback. An unresolved question pauses automation. Guide review effort is independent of the composer selection.

## Effort Check

See [provider setup](docs/providers.md#chatgpt-effort-check) to enable model-based draft checks.

Applying a suggestion changes the effort for that draft. Choose **Manual** and select an effort directly to remember it across windows in the same VS Code profile. Guide has its own preference and Codex remembers one per task model. If a model cannot use the saved effort, it uses its default. The selector setting, check timing, local Effort Check provider, appearance and live usage display follow your profile. Enable ChatGPT Effort Check for the current session when you want to use it.

Expand the activity summary under a Codex task to follow commands and affected files. **Conversation history** reopens the whole conversation from either mode. **New conversation** starts both routes afresh and leaves the previous conversation in history. Reopened conversations retain completed messages and resume the saved Codex thread when you send to Work.

## Continue a partial Guide reply

If the latest Guide reply stops partway through, choose **Continue** below it. ChatGPT receives the original message, its attached context, completed history and the partial reply. The new request uses the current Guide model and selected effort. Conatus appends the result to the same reply and keeps your next draft intact.

Active replies can run beyond two minutes. Guide stops waiting after two minutes without a stream update. You can also choose **Stop** and continue later, before sending another message.

## Continue a conversation in the other mode

Select **Work** to act on a Guide discussion, or **Guide** to ask about the result of a direct Work turn. For example, discuss a design in Guide, switch to Work and send “Implement the agreed design”. When Work finishes, switch to Guide and ask “What changed?”

Reviewed tasks keep their result-sharing preference. Choose **Finish and return to Guide** to review and attach more of a completed task when needed. The attachment stays with its destination until you send or remove it. If a turn fails or stops, choose **Review and retry with context** on that turn.

## Support

[Report an issue](https://github.com/ozyjay/Conatus/issues) with your OS, VS Code version, CLI version and steps to reproduce. Remove private content and credentials. See the [changelog](CHANGELOG.md) for release notes.

## Development

See the [development guide](DEVELOPMENT.md) for local setup, debugging, tests and preview packaging.

Conatus is available under the [Apache License 2.0](LICENSE).
