# Cona CLI

Use the CLI to adopt a ChatGPT registration saved by an older Cona CLI installation. Work runs start from the Work composer in Conatus or from the standalone Codex CLI.

From the Conatus source checkout, run `npm ci`, then pass the state directory used by the previous CLI.

```sh
npm run cona -- use-chatgpt-registration --state-dir /path/to/previous-state
```

The command reads the saved registration locally and makes it available to Conatus for the current local user account.
