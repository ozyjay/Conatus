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
- The **Usage** icon beside **Settings** shows local activity while Guide and Work keep running. Press Escape or select Usage again to return to your draft.

Guide and Work can run at the same time. Each busy mode gets a subtle running indicator while both routes stream into one conversation. Below the draft, select the speech bubble for Guide or the briefcase for Work. Scroll up to read earlier messages, then select **Resume auto-scroll** or scroll to the bottom to follow again.

Paste a screenshot into the message field in either mode. You can preview or remove it before sending and add text if you like. The selected model must support images. Cona accepts up to four PNG, JPEG or WebP images totalling 5 MiB per message.

To create, edit or delete a text file in Guide, enable **Settings → Guide → Workspace files**, then ask Guide for the change. Guide creates new files directly. Turn on **Automatic file changes** to apply edits and moves to Trash directly too. With the setting off, review edits and moves to Trash in VS Code.

## Get started

- [Install Conatus](docs/installation.md) and choose a build.
- [Set up providers](docs/providers.md) for Guide, Work and Effort Check.
- [Run benchmarks](docs/benchmarks.md) for Effort Check or a completed plan.

1. Type “Find out why queue jobs sometimes run twice after a worker restarts.” Open the suggestion beside your draft to see Cona’s reasoning. For example, if you see **Suggest High**, choose **Use High** to apply it or press Escape to keep your current setting.
2. To see the effort selector at all times, open **Settings**, expand **Effort Check** and choose **Manual** under **Effort selection**.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/effort-check-light.png">
  <img src="docs/effort-check.png" width="360" alt="In Guide mode, Cona suggests High effort because the queue failure may depend on timing or state across several steps.">
</picture>

## Plan in Guide, implement in Work

Ask Guide to help define the task or write a milestone checklist. Switch to **Work** in the same conversation, enter the implementation request and send it. Work can use the recent Guide exchanges as context. Switch back to Guide to discuss the result.

In Work, choose **Plan** to ask Codex for a proposed implementation. When the plan is ready, choose **Implement plan** to proceed in the same thread or **Use plan for goal** to draft an objective for review. Choose **Goal** to start directly from a text objective. Codex keeps the objective on the thread and can continue across turns. Pause or resume the goal from the composer. Pause an active goal before dispatching a Conatus milestone to that thread.

Effort Check follows the active mode and offers the model and effort choices available for that destination. [Effort Check UX](docs/effort-check.md)

## Create Ollama models for different roles

An Ollama Modelfile can reuse an installed model’s weights and give the new tag its own context window. Keep the window small for short draft checks and allow more room for conversation history, briefs and tool results. Larger windows use more memory. The examples below use a macOS or Linux terminal with Ollama running. [Ollama Modelfile reference](https://docs.ollama.com/modelfile) · [Context length](https://docs.ollama.com/context-length)

### Automatic mode detection and Effort Check

Start with a small chat model that supports structured output. Qwen 3.5 4B Q4_K_M is a compact option for checking whether a draft belongs in Guide or Work. Give Effort Check more room for longer drafts, conversation history and attached context.

```sh
ollama pull qwen3.5:4b-q4_K_M

create_conatus_model() {
  printf 'FROM %s\nPARAMETER num_ctx %s\n' "$2" "$3" |
    ollama create "$1" -f /dev/stdin
}

create_conatus_model conatus-mode:8k qwen3.5:4b-q4_K_M 8192
create_conatus_model conatus-effort:16k qwen3.5:4b-q4_K_M 16384
```

Choose `conatus-mode:8k` in **Settings → Automatic mode detection**. Choose `conatus-effort:16k` separately in **Settings → Effort Check → Choose Ollama model…**. Try both with drafts you typically send, including short follow-ups such as “Go ahead” and checks with attached context. Choose a vision-capable model for Effort Check drafts with screenshots.

### Guide conversation, research, coding and review

For a fixed model, choose its tag under **Settings → Guide and Work provider → Use Ollama**. Work and Guide workspace reads need a tool-capable model. For **Automatic · Qwen4 profiles**, Conatus looks for the four exact tags below. This example uses Qwen4’s NVFP4 build for Apple silicon. Run it in the same shell as the function above and choose a base build that fits your hardware. If you already use these profile tags, run `ollama show --modelfile <tag>` to inspect their settings before recreating them. [Qwen4 builds](https://ollama.com/library/qwen4/tags)

```sh
ollama pull qwen4:35b-a3b-nvfp4
create_conatus_model qwen4-guide:32k    qwen4:35b-a3b-nvfp4 32768
create_conatus_model qwen4-research:64k qwen4:35b-a3b-nvfp4 65536
create_conatus_model qwen4-code:64k     qwen4:35b-a3b-nvfp4 65536
create_conatus_model qwen4-review:64k   qwen4:35b-a3b-nvfp4 65536
```

Guide uses the conversation tag for general questions, Research for explicit public lookups, Code for coding and debugging, and Review for task and code reviews. Work uses Code. For a handover brief, select **Ollama (local)** under **Brief provider** and choose a tag under **Brief model** with room for the selected exchanges. Use `ollama ps` during a request to check the loaded context and memory. [Ollama provider and web search setup](docs/providers.md#ollama)

## Usage

Open **Usage** beside **Settings** in the header. **Overall tokens** sums all available provider totals across retained records, independent of the selected period. With history off, it covers this session. **Overview** shows reported tokens, trends, thinking effort and Effort Check activity. Choose **This session**, **Today**, **Last 7 days** or **Last 30 days**. Calendar periods use local completion dates and include any retained sessions. Missing provider counts appear as unavailable and partial totals are labelled.

Use **Requests** to inspect individual records. Under **Work tasks**, mark whether a task met its acceptance criteria independently of completion. **Workflows** groups linked requests and checks in the selected period, counting overlapping time once.

In **Usage → Workflows**, expand a workflow to see linked Work, Guide and Effort Check usage.

Measurements last for the extension host session by default. **Usage settings** lets you opt in to keeping up to 2,000 records locally for 30 days or clear the records.

**Settings → Usage and quality → Live usage** controls the display above the composer and in Usage. Choose **Off** (default), **Text** or **Graph**. Live rates appear when visible reply text streams or the provider reports input and output. Providers can report tokens in batches. The counts cover the current turn and are labelled **Observed turn tokens** when Conatus only has partial usage.

Graph shows newly reported tokens, estimated reply tokens and tool activity over the last 30 seconds. Each token track has its own vertical scale. Reported input includes cached input. Reported output includes reasoning. The reply estimate uses roughly four visible characters per token and stays in the sidebar.

## Project guidance

With **Settings → Guide → Workspace files** enabled, Guide can discover AGENTS.md, README, changelog, Markdown docs and plans, then read relevant excerpts. To include `.agents/skills/*/SKILL.md`, enable **Repository skills** separately. This setting is off by default. Guide treats retrieved material as reference information. Choose only files you can share with your Guide provider.

Work uses Codex’s project guidance and checks whether the change affects user or developer documentation. If the task requires changes to agent instructions or skills, state that scope in your Work request. Codex applies its configured permissions.

## Effort Check

See [provider setup](docs/providers.md#chatgpt-effort-check) to enable model-based draft checks.

Applying a suggestion changes the effort for that draft. Choose **Manual** and select an effort directly to remember it across windows in the same VS Code profile. Guide has its own preference and Codex remembers one per task model. If a model cannot use the saved effort, it uses its default. The selector setting, check timing, local Effort Check provider, appearance and live usage display follow your profile. Enable ChatGPT Effort Check for the current session when you want to use it.

Expand the activity summary under a Codex task to follow commands and affected files. **Conversation history** reopens the whole conversation from either mode. **New conversation** starts both routes afresh and leaves the previous conversation in history. Reopened conversations retain completed messages and resume the saved Codex thread when you send to Work.

To remove a conversation, choose its trash button in **Conversation history** and confirm **Delete conversation**. This removes the local Guide and Work history for that conversation. Deleting the current conversation opens a new one and keeps your unsent draft. Copies shared with other conversations and native Codex threads have separate storage.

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
