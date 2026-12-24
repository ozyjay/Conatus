# Cona CLI

From the Conatus checkout, run `npm ci` once. Use `check-prompts` for assessment-only testing of the [prompt bank](effort-check-model-prompts.md). Start with one case:

```sh
npm run --silent cona -- check-prompts --mode guide --target gpt-6.2-sol --level medium
```

The default uses local rules. Drop the filters for the full baseline. Add `--checker apple` for on-device assessment or `--checker ollama --ollama-model TAG` for an installed local tag. Each matching draft costs one model check with these providers. A filter selects drafts to assess. Model-backed checks still see the whole mode-specific candidate catalogue captured in the bank. The CLI uses empty history, no attachments and research off. JSON output contains the proposed level, outcome and advice for each case. No case starts a Guide reply or Work task. ChatGPT-backed checks are available in the sidebar.

To adopt an older CLI's saved ChatGPT registration, pass its state directory.

```sh
npm run cona -- use-chatgpt-registration --state-dir /path/to/previous-state
```

The command reads the saved registration locally and makes it available to Conatus for the current local user account.
