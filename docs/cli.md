# Cona CLI

The CLI runs saved Conatus milestone plans from a terminal. It uses the same Work session, Guide review, Markdown plan store and benchmark export as the VS Code sidebar.

From the Conatus source checkout, use Node.js 24 and run `npm ci`. Install Codex CLI for Work. The CLI lists plans in the selected local workspace.

```sh
npm run cona -- plans --workspace /path/to/project
```

## Run a plan

For a ChatGPT-backed Guide, use `--chatgpt`. The CLI opens Sign in with ChatGPT on macOS and Linux. Complete sign-in in the browser. Guide uses your ChatGPT plan and receives the task summaries needed for review. Work uses the installed Codex CLI and its existing account, provider and permission settings.

```sh
npm run cona -- run example.md --workspace /path/to/project --chatgpt
```

For local inference, select an installed Ollama tag with tool support. Guide uses Ollama on loopback and Work uses the same tag through the Codex App Server.

```sh
npm run cona -- run example.md --workspace /path/to/project --ollama qwen4-code:64k
```

- `--guide-model`, `--work-model`, `--guide-effort` and `--work-effort` select supported models and efforts. The Ollama tag selects the local model.
- `--workspace-reads` allows Guide to read relevant files in the selected workspace. With ChatGPT, those excerpts can be sent to OpenAI. Guide web search and repository skill reads stay off.
- `--run-until-complete` approves dispatch and further verified milestones for this invocation. Ordinary terminal runs ask before each milestone. The flag also allows runs without an interactive terminal. Codex command and file requests still follow the configured approval policy. The terminal can approve eligible requests once. Requests requiring unsupported interactions are cancelled.
- `--adapt-work-effort` requires `--run-until-complete`. The first Work milestone uses the selected effort. After Guide verifies a milestone, local rules use the next saved title to recommend an effort for Work. Work uses the selected effort when the rules have no recommendation or the model cannot use it. Guide keeps its selected effort.
- With adaptive Work effort, supply all four of `--allocation-tokens`, `--allocation-minutes`, `--allocation-tools` and `--allocation-max-effort` to approve bounded allocation for this run. For example, use `--allocation-tokens 100000 --allocation-minutes 30 --allocation-tools 100 --allocation-max-effort high`. The maximum is `low`, `medium` or `high` and covers the initial Work effort. The limits apply between requests and include automatic Guide reviews. A reached limit or unavailable observed usage pauses the run for review.
- `--codex-path` selects an absolute Codex executable. Run `npm run cona -- --help` for all options.

After Guide verifies a milestone, Cona can take the next task directly from the approved checklist. Corrections and unverified proposals require fresh approval in an interactive terminal, including when the plan started with `--run-until-complete`. An invalid Ollama milestone review gets one repair attempt using the evidence already gathered. If it still fails validation, Cona prints the reason and pauses.

The CLI exits successfully when Guide verifies the full plan. Exit code 2 means the plan is paused or dispatch was declined. Read the plan's Activity and rerun the command to resume. If a previous Work outcome is unresolved, inspect the Codex thread before continuing. Ctrl-C withdraws live continuation approval and requests a Work stop.

## State and benchmark export

Cona stores CLI conversation history, plan progress and usage in a private state directory under `$XDG_STATE_HOME/conatus` or `~/.local/state/conatus`. Use `--state-dir` to select a different private directory. A lock keeps two CLI processes from running the same plan at once. The CLI keeps ChatGPT credentials in process memory and saves the registration identifiers for reuse at the next sign-in.

Run `benchmark` against a completed plan to export its measured usage. Pass the same workspace and state directory used for the run. Work rows include the milestone number, recorded effort and any adaptive recommendation and application decision. Ollama Guide records the token counts Ollama supplies for each completed response, including responses that call tools. Missing cache counts stay unavailable. Use the JSON output with the [benchmark procedure](benchmarks.md).

```sh
npm run --silent cona -- benchmark example.md --workspace /path/to/project > cona-usage.json
```
