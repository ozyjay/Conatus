# Provider setup

After [installing Conatus](installation.md), choose providers for Guide, Work and Effort Check. See the [privacy notice](../PRIVACY.md) for what each route shares.

## Apple Foundation Models

Install the Apple silicon preview on a Mac with macOS 26 or later, enable Apple Intelligence and let the system model finish downloading. In **Settings**, open **Effort Check** and select **Use Apple Foundation Models**. Type a draft and choose **Check draft**. Checks run on this Mac using the bundled helper. Apple Intelligence availability depends on your device, region and language.

Checks start on demand. **Automatically** checks drafts after a pause and saves that timing separately. Choose **Use local rules** to switch back or choose another provider. Long drafts and attachments can exceed the system model’s context window. You can shorten the input or send with the current effort.

## Ollama

Start Ollama on this computer. In **Settings → Guide and Work provider**, choose **Use Ollama** and select an installed model. Conatus remembers this choice per workspace. Switching providers starts fresh conversations. Switch back to reopen earlier history.

- **Guide** streams replies from Ollama. With a fixed model, web search stays off. Allow reads in a trusted folder to let a tool-capable model search files and read excerpts.
- **Work** uses the same model through the Codex CLI. Use a model with tool support and an Ollama server supporting the Responses API. Open one trusted local folder. The usual Codex approval and sandbox settings apply. Commands and connected tools may use the network.
- Local inference needs no ChatGPT sign-in. Conatus stops on local errors without retrying through OpenAI. Effort Check uses local rules unless you select a local checker. Brief generation has a separate local model picker.

For a fixed Ollama provider, **Settings → Guide → Refresh models** reads the installed tags and their capabilities again. Guide shows **Thinking off** and **Thinking on** when the tag exposes an on/off control. With a model-backed Effort Check, Guide can recommend another installed tag for the draft. Applying that advice keeps the saved provider and Work model. Conatus checks the tag and thinking control again before submitting a reply to Ollama. [Ollama model details](https://docs.ollama.com/api-reference/show-model-details) · [Thinking controls](https://docs.ollama.com/capabilities/thinking)

Gemma 4 12B Unified and 26B A4B get distinct guidance from Google’s model card. Conatus uses the installed tag’s metadata for supported features and thinking controls. A custom context setting belongs to the tag. The model card informs task fit, and local measurements establish latency and recommendation quality. [Gemma 4 model card](https://gemma.ai/models/gemma-4/model-card/)

### Automatic Qwen4 profiles and local web search

Install the four named Ollama models below, then choose **Automatic · Qwen4 profiles** in **Settings → Guide and Work provider → Use Ollama**. The option appears when all four profiles are installed.

| Role | Ollama tag |
| --- | --- |
| General Guide conversation | `qwen4-guide:32k` |
| Public web research in Guide | `qwen4-research:64k` |
| Work, plus explicit coding or debugging questions in Guide | `qwen4-code:64k` |
| Guide task reviews and explicit code review requests | `qwen4-review:64k` |

Guide routes from the current request or the task's review state. Task and explicit code reviews take precedence and can use approved workspace reads. Send any public lookup as a separate request starting with “Search the web”, such as “Search the web for the latest Ollama release”. Coding and debugging questions without an explicit public lookup use Code. Ambiguous requests use the conversation profile. Effort Check is selected independently. On supported Macs, choose **Use Apple Foundation Models**. OpenCode runs separately with its own profile.

To enable search, start SearXNG on this computer from the repository root:

```sh
SEARXNG_SECRET="$(openssl rand -hex 32)" docker compose -f integrations/searxng/compose.yaml up -d
```

With automatic profiles selected, tick **Web search** in Guide. It starts off. An explicit public request can make one lookup while permission is active. Reviews, attachment turns, continuations and requests that opt out of search skip the lookup. Ollama generates the query from the current draft alone. Conatus sends only that query to SearXNG at `127.0.0.1:8888`, which forwards search terms to upstream engines. Keep secrets and private details out of the public request itself. They can still reach an upstream engine if the model includes them in its query.

Guide shows validated, deduplicated links under **Research**. If the lookup returns no usable links, try different public terms. If search is unavailable, restore SearXNG or turn off **Web search** and resend for a reply using local evidence. If the selected tag, tool capability or thinking effort is unavailable, Conatus shows the affected profile so you can adjust the selection or restore the model before retrying.

### Optional Ollama draft checks

1. Start [Ollama](https://ollama.com/) on this computer and install a local chat model that supports structured output. For a small starting point, run `ollama pull qwen3:4b` in a terminal.
2. In **Settings**, expand **Effort Check**, select **Choose Ollama model…** and pick an installed model. If ChatGPT checks are active, choose **Use local rules** first.
3. Write a draft and select **Check draft**. Ollama starts **On demand**. Choose **Automatically** to check after typing pauses. Conatus remembers this timing separately. Use **Choose Ollama model…** to switch models or **Use local rules** to stop model checks.

The local model assesses drafts in both modes. The checker is independent of the model selected for Guide and Work. A first check may take longer while the model loads. If a check fails, you can retry, switch models or send with your selected effort.

## Rules, ChatGPT and Codex

Local Effort Check uses rules on your device. It recognises tasks such as finding code, adding tests, investigating failures, planning migrations, rewriting text and weighing alternatives. For multi-step requests, it suggests the effort needed for the most demanding recognised step. It can ask for a missing goal or leave a draft unrated when the model lacks the suggested effort.

Use the **…** menu on the Conatus view or search the Command Palette for **Conatus** to open the privacy notice, sign out of ChatGPT or clear this workspace’s local conversations. The CLI manages its own sign-in and threads.

### Codex runtime and model

Conatus automatically selects stable releases only. It checks standalone installations first, then the CLI from the official Codex extension. It starts its own App Server process with that executable. An explicit `conatus.codexPath` overrides discovery and allows prereleases. Apple silicon Macs can also use the verified local runtime cache.

If no compatible CLI is available on an Apple silicon Mac, choose **Download Codex** to install a verified copy of Codex 0.137.0 from npm (about 83 MiB). The cache is shared across workspaces and extension updates for the same runtime version. Cancel to keep using Guide independently. Choose **Retry connection** to try again.

**Conatus: Show Codex Diagnostics** lists the selected runtime, startup failures and discovered MCP tools. Set **Conatus: Codex Path** to choose an executable explicitly. Different CLI versions can list different models. Before sending with a fallback, Conatus checks the catalogue again. If the account rejects a model, Conatus removes it for this connection. Review the new selection and retry explicitly. Conatus reads the task model and available effort levels from the App Server and uses the workspace's Codex permissions and approval settings.

In Work mode, open **Settings** and use **Codex task model** to switch models between tasks. **Automatic** follows your Codex CLI configuration. Conatus remembers an explicit choice across workspaces independently of the Guide and Effort Check models. Switching keeps your draft and conversation, updates the available thinking efforts and clears earlier advice.

### ChatGPT in Guide

For cloud **Guide**, connect your ChatGPT account to send messages and receive streamed replies. Conatus reuses the ChatGPT connection already saved for Effort Check. Follow-ups include completed Guide exchanges and the context attached to them.

### ChatGPT Effort Check

To get model-based suggestions in either mode, open **Settings**, expand **Effort Check**, choose **Continue with ChatGPT** and authorise plan usage. With ChatGPT, Effort Check defaults to **On demand**. Select **Check draft** to assess your draft against the current mode, available effort levels and excerpts from up to four completed turns in the active conversation. You can choose **Automatically** to run after you pause typing. Choose **Use local rules** to stop remote assessments. Each new VS Code session starts with local rules and retains the ChatGPT connection for when you enable it again.

## Choose Guide access

Open **Settings** to change Guide access, the Guide reply model or response length. Choose **Concise**, **Balanced** (default) or **Detailed**. Conatus remembers your preference. You can still ask for a different length in a message. Thinking effort stays independent.

With ChatGPT, web search starts on. In a trusted local folder, choose **Allow reads** or **Keep off**. Conatus remembers these choices per workspace across conversations. Change either permission in Settings. In Guide, ask “What time is it on this computer?” to use the local clock. The lookup is available even with both permissions off and sends the reading and time zone to ChatGPT for the reply.

With web search enabled, Guide can make one separate web lookup per reply using a model-generated query. Search depends on the account and model. Files require one trusted local folder. Guide can list directories, search text and share excerpts with ChatGPT. Expand **Research** under a reply to see sources. **Continue** resumes prose without calling tools.

To troubleshoot research, open **View → Output** and select **Conatus**. Check **Chat access reset** for restored permissions. **Chat reply started** shows the effective permissions and available tools. Match the `attempt` number to **Chat research tool** and **Chat reply finished**. An empty `tools` list means the request had no tools. A completed reply with `workspace` available and `toolCalls: 0` means the model answered without using tools.
