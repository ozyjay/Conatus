# Cona CLI

Cona runs Work tasks towards a goal from a terminal. Guide reviews shared results and proposes follow-up tasks for your approval. The CLI shares task dispatch, Guide review and Effort Check with the VS Code sidebar.

From the source checkout, use Node.js 24.15.0 or later in the 24.x line and run `npm ci`. Install Codex CLI for Work.

## Run a goal

Pass the goal as a single quoted argument. For a ChatGPT-backed Guide, use `--chatgpt`. Guide uses your ChatGPT plan and Work uses the installed Codex CLI and its configured provider and permission settings.

```sh
npm run cona -- run "Verify that reopening a conversation preserves its provider" --workspace /path/to/project --chatgpt
```

The CLI and VS Code share a local Conatus registration. Pass `--register-chatgpt` to register from the CLI for the first time. If a previous CLI saved the registration in a separate state directory, adopt it locally.

```sh
npm run cona -- use-chatgpt-registration --state-dir /path/to/previous-state
```

To run locally, select an installed Ollama tag with tool support. Guide and Work use Ollama on loopback. With `--ollama auto`, Work uses the Qwen Code profile and automatic reviews use the Review profile.

```sh
npm run cona -- run "Verify that reopening a conversation preserves its provider" --workspace /path/to/project --ollama qwen4-code:64k
```

- Use `--guide-model`, `--work-model`, `--guide-effort` and `--work-effort` to select supported models and effort levels. The Ollama tag selects the local model. Set Guide response length with `--response-length`.
- Enable `--workspace-reads`, `--repository-skills` or `--web-search` to give Guide research access. Repository skills require workspace reads. Web search under Ollama requires automatic routing. ChatGPT can receive excerpts from approved files.
- Use `--check-work` to assess a proposed task. Select `--checker rules|chatgpt|apple|ollama` and provide `--checker-model` where needed. Apply the displayed model and effort before approving Work. Use `--adapt-guide-effort` to assess each Guide review separately.
- Use `--work-draft FILE` and `--work-brief FILE` to provide instructions and an edited brief for the first task. `--new-work-thread` requests a fresh Work thread when one is already present. `--allow-guidance-edits` approves specified guidance edits on the first task.
- Use `--codex-path` to select an absolute Codex executable. Run `npm run cona -- --help` for all options.

Review and approve each Work task in the terminal. Cona exits successfully when Guide reports the goal is met. Exit code 2 means automation is paused or you declined dispatch. Rerun the same goal to resume. If a Work outcome is unresolved, inspect its Codex thread before retrying. Ctrl-C pauses automation and requests Work to stop.

## State

Cona stores CLI conversations, goal progress and usage in a private directory under `$XDG_STATE_HOME/conatus` or `~/.local/state/conatus`. Choose a different private directory with `--state-dir`. Each workspace and goal pair has its own state and lock.
