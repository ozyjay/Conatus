# Cona CLI

The CLI runs saved Conatus milestone plans from a terminal. It shares Work dispatch, Guide review, Effort Check, permission decisions, the Markdown plan store and benchmark exports with the VS Code sidebar. Select equivalent settings for a matched workflow test.

From the Conatus source checkout, use Node.js 24.15.0 or later in the 24.x line and run `npm ci`. Install Codex CLI for Work. The CLI lists plans in the selected local workspace.

```sh
npm run cona -- plans --workspace /path/to/project
```

## Run a plan

For a ChatGPT-backed Guide, use `--chatgpt`. On macOS and Linux the CLI opens the browser to sign in with the existing Conatus registration. Guide uses your ChatGPT plan and receives the task summaries needed for review. Work uses the installed Codex CLI and its existing account, provider and permission settings.

```sh
npm run cona -- run example.md --workspace /path/to/project --chatgpt
```

The CLI and VS Code share one Conatus registration for your local user account. If it was saved by an older CLI in a custom state directory, adopt it once using the directory from that run.

```sh
npm run cona -- use-chatgpt-registration --state-dir /path/to/previous-state
```

Importing reads the existing registration locally and requires no browser sign-in. The extension adopts its saved registration when it first connects if there is no shared registration. For a first-ever CLI registration, explicitly pass `--register-chatgpt` with `--chatgpt`.

For local inference, select an installed Ollama tag with tool support. Guide uses Ollama on loopback and Work uses the same tag through the Codex App Server.

```sh
npm run cona -- run example.md --workspace /path/to/project --ollama qwen4-code:64k
```

Use `--ollama auto` for the same Qwen profile routing as VS Code. Work uses the Code profile and automated Guide reviews use the Review profile.

- `--guide-model`, `--work-model`, `--guide-effort` and `--work-effort` select supported models and efforts. The Ollama tag selects the local model.
- `--workspace-reads` allows Guide to read relevant files in the selected workspace. Add `--repository-skills` to allow repository skill reads. With ChatGPT, those excerpts can be sent to OpenAI. Use `--web-search` to enable web search for ChatGPT or automatic Ollama routing. All three access settings are off initially. `--response-length` accepts `concise`, `balanced` or `detailed`.
- `--run-until-complete` approves dispatch and further verified milestones for this invocation. Ordinary terminal runs ask before each milestone. The flag also allows runs without an interactive terminal. Codex still uses its configured approval policy. In an interactive terminal, Cona shows commands, file and permission requests, questions and supported MCP prompts for review. Headless runs cancel interactions that need a response.
- `--adapt-work-effort` requires `--run-until-complete`. The first Work milestone uses the selected effort. After Guide verifies a milestone, local rules use the next saved title to recommend an effort for Work. Work uses the selected effort when the rules have no recommendation or the model cannot use it. Guide keeps its selected effort.
- With adaptive Work effort, supply all four of `--allocation-tokens`, `--allocation-minutes`, `--allocation-tools` and `--allocation-max-effort` to approve bounded allocation for this run. For example, use `--allocation-tokens 100000 --allocation-minutes 30 --allocation-tools 100 --allocation-max-effort high`. The maximum is `low`, `medium` or `high` and covers the initial Work effort. The limits apply between requests and include automatic Guide reviews. A reached limit or unavailable observed usage pauses the run for review.
- With ChatGPT and bounded allocation capped at High, use `--high-work-model ID` to approve a second Codex Work model for later High-effort milestones. The first milestone uses the selected Work model and effort. A later Low or Medium milestone returns to the selected model. Guide verification and an observed Work check are required before switching. Cona checks the approved pair against the current Codex catalogue and pauses if it becomes unavailable.
- With model switching enabled, Guide can recommend one of the approved model and effort pairs for a correction and explain the recommendation. Applying the pair and dispatching the correction both require explicit confirmation in an interactive terminal.
- `--check-work` runs Effort Check on the reviewed draft and context. `--checker` selects `rules` (the default), `chatgpt`, `apple` or `ollama`. Supply `--checker-model TAG` for Ollama and optionally `--checker-model ID` for ChatGPT. An interactive terminal lets you apply the displayed pair for that task. Headless checks keep the selected Work model and effort.
- `--adapt-guide-effort` uses the selected checker to assess automatic Guide reviews. The confirmed Guide effort remains the fallback. `--local-review` allows focused local verification with an Apple or Ollama checker and explicit workspace reads.
- `--work-draft FILE` replaces the first reviewed proposal’s instructions for this invocation. `--work-brief FILE` attaches an edited brief in place of the default quoted context. `--allow-guidance-edits` approves changes to agent guidance for that first task. `--new-work-thread` selects a fresh Work thread and preserves an eligible saved-plan checkpoint. `--share-follow-ups` includes the displayed direct Work summaries in a resumed Guide review.
- `--commit-milestones` approves local commits of verified Work patches and the updated plan. Start from a clean repository. This flag is independent of `--run-until-complete`.
- `--codex-path` selects an absolute Codex executable. Run `npm run cona -- --help` for all options.

After Guide verifies a milestone, Cona can take the next task directly from the approved checklist. Corrections and unverified proposals require fresh approval in an interactive terminal, including when the plan started with `--run-until-complete`. An invalid Ollama milestone review gets one repair attempt using the evidence already gathered. If it still fails validation, Cona prints the reason and pauses.

The CLI exits successfully when Guide verifies the full plan. Exit code 2 means the plan is paused or dispatch was declined. Read the plan's Activity and rerun the command to resume. If a previous Work outcome is unresolved, inspect the Codex thread before continuing. Ctrl-C withdraws live continuation approval and requests a Work stop.

## State and benchmark export

Cona stores CLI conversation history, plan progress and usage in a private state directory under `$XDG_STATE_HOME/conatus` or `~/.local/state/conatus`. Use `--state-dir` to select a different private directory. A lock keeps two CLI processes from running the same plan at once. The shared ChatGPT registration lives under `~/.local/state/conatus/chatgpt-registration` regardless of the run directory. The CLI keeps session credentials in memory. VS Code keeps its credentials in SecretStorage and its editor state in the extension.

Run `benchmark` against a completed plan to export its measured usage. Pass the same workspace and state directory used for the run. Work rows include the milestone number, recorded effort and any adaptive recommendation and application decision. Ollama Guide records the token counts Ollama supplies for each completed response, including responses that call tools. Missing cache counts stay unavailable. Use the JSON output with the [benchmark procedure](benchmarks.md).

```sh
npm run --silent cona -- benchmark example.md --workspace /path/to/project > cona-usage.json
```
