# Technical direction

Conatus is a desktop VS Code extension with a shared chat view for general conversation and workspace agent work. The sidebar presents Guide and Work as send routes within a single conversation, with independent provider and model preferences. Legacy `auto` and `chat` sidebar state both open Guide.

Work mode uses a direct JSON-RPC connection from the Node extension host to the local Codex App Server over stdio. Guide uses the Responses API. See the [integration decision and refactor plan](app-server-refactor.md) for the rationale and proposed changes to runtime packaging and Guide access.

| Concern | Where to look |
| --- | --- |
| Host composition and feature boundaries | [Source layout](#source-layout), [Dependency boundaries](#dependency-boundaries), [Extension message handling](#extension-message-handling) |
| Sidebar state, rendering and input | [Sidebar responsibilities](#sidebar-responsibilities) |
| Work runtime, protocol and supported environments | [VS Code and Codex](#vs-code-and-codex), [Preview support](#preview-support) |
| Provider routing, tools and access | [Mode routing](#mode-routing), [Automatic Ollama routing](#automatic-ollama-routing) |
| Conversation history, handover and task timeline | [Conversation history](#conversation-history), [Linked conversations](#linked-conversations), [Unified timeline and routing](#unified-timeline-and-routing) |
| Thinking effort and advisory checks | [Draft assessment](#draft-assessment) |
| Task execution, recovery and review | [Saved task recovery](#saved-task-recovery) |
| Usage and quality | [Local usage and quality](#local-usage-and-quality) |

## Source layout

The extension builds from `src/extension.cjs` and the sidebar from `media/view.mjs`. The sidebar markup, styles and typed element lookup stay at the top of `media/`.

| Responsibility | Extension host | Sidebar |
| --- | --- | --- |
| Commands, messages and settings | `src/messages/` | `media/settings/` |
| Guide sessions, history and submission | `src/conversations/` | `media/composer/`, `media/conversation/` |
| Work sessions and App Server | `src/codex/` | Shared composer and conversation |
| Runtime discovery and installation | `src/runtime/` | |
| Model providers and authentication | `src/providers/` | |
| Effort Check and benchmarks | `src/assessment/` | `media/assessment/` |
| Workspace access and guidance | `src/workspace/` | |
| Reviewed context and briefs | `src/handover/` | `media/handover/` |
| Saved task history | `src/workflow/` | `media/workflow/` |
| Metrics and task evidence | `src/usage/` | `media/usage/` |

### Dependency boundaries

`test/dependencies.test.cjs` checks literal relative imports in handwritten JavaScript under `src/` and `media/`. It covers CommonJS `require`, static imports, re-exports and lazy `import()`. Missing modules and cycles between modules, directories or top-level features fail the check. Run `node --test test/dependencies.test.cjs` for a focused check or `npm test` for the full suite.

The host entry point and its `src/extension-host/` factories compose host features. The sidebar entry point composes sidebar features. The dependency tests also check for property assignments in activation and the host service factories. Other modules may import within their feature, subject to the workflow and shared rules restrictions below. The `allowed` map lists permitted cross-feature dependencies. For example, Codex can use task evidence from Usage, while Usage cannot depend on Codex or workflow execution. Host features can share `src/errors.cjs`. Nested directories inherit their feature’s rules.

The sidebar cannot import host code. The host and sidebar share the local rules in `media/assessment/assessment.mjs` and the validation contracts for pasted images and Guide response length. Keep these modules independent of the DOM.

Within `src/workflow/`, the `workflowImports` map restricts individual modules. The application wires the coordinators together. Neither coordinator can import the other. WorkflowCoordinator receives the store, review runner, verification function and live Git capability through application wiring. Pure transition and effort policies cannot import execution or persistence modules.

The tests use in-memory source files to exercise permitted wiring and deliberate violations independently of the repository scan. Computed import paths and runtime object references are outside this static check.

## Extension message handling

`src/extension.cjs` creates the runtime resolver and registers commands, workspace listeners and the sidebar. `src/extension-host/services.cjs` constructs the services with their dependencies, then restores both sessions. `src/extension-host/actions.cjs` binds account and workspace commands. `src/extension-host/sidebar.cjs` owns view visibility and disposal. Each view gets a fixed set of message handlers. `src/messages/extension-messages.cjs` ignores unknown message types, validates composer preferences and coordinates Usage visibility.

- `src/messages/conversation-handlers.cjs` handles Guide and Work conversations, access, file references, tasks, handover and plans. Both Send routes use `src/conversations/submission.cjs`. Malformed submissions receive no acknowledgement. Accepted and rejected requests retain their request ID.
- `src/messages/provider-handlers.cjs` manages provider selection, model preferences and Effort Check messages. Provider choices are shared across views. Each view has its own picker lock and pending checks. The extension cancels checks when the sidebar is hidden or disposed.

The handlers receive their dependencies at registration so tests can exercise them without VS Code activation.

## Sidebar responsibilities

`media/view.mjs` binds controls, renders state and coordinates webview messages, persistence and focus. Two controllers run independently of the DOM.

- `media/composer/session-controller.mjs` tracks Guide, Work and assessment provider state. It restores effort preferences by destination, tracks model changes and invalidates advice when the active model, permissions or completed history change. Background session updates leave the active draft alone.
- `media/composer/draft-controller.mjs` uses the shared draft context for Effort Check and Send. It routes Guide to `chatSend` and Work to `codexSend`. Send uses the selected effort even during a check. Only a matching acknowledgement can finish a pending submission, and acceptance consumes only the submitted attachment if it is still current.

The composer owns the correction selection and tracks draft and effort revisions separately. The assessment controller handles provider requests and cancellation.

## VS Code and Codex

- Use a VS Code Webview View for the composer and conversation. Keep workspace access and the Codex process in the extension host. Use VS Code theme tokens and validate messages crossing the view boundary. [VS Code Webview API](https://code.visualstudio.com/api/extension-guides/webview)
- Work mode starts a local `codex app-server` process over stdio for one trusted local folder. The extension host handles initialisation, thread and turn lifecycle, streamed text and cancellation. Command, file and permission approvals and tool questions appear in Cona. The host serialises them, validates each reply against the displayed request and clears it on resolution or interruption. The CLI loads its existing account and workspace policy. [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- Read the effective configuration with `config/read` and the model's capabilities with `model/list`. With a ChatGPT account, an unlisted configured model falls back to the visible catalogue default or the first visible model. Show the fallback in the Codex status and use its effort options for both checking and sending. Recheck the catalogue before dispatching a fallback. Stop if the selection or supported effort changes. Exclude models rejected by the account for the connection and never replay a task automatically. API key connections and custom providers can use an explicitly configured model outside the catalogue. Send the effective model and selected effort on each turn because the server retains these settings for the thread. [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- Store the Codex task model preference separately in VS Code global state under `codex.model`. An empty string selects Automatic. Validate explicit choices against visible `model/list` entries using their `model` values. If a saved choice disappears, retain it and use Automatic until the choice returns or the user changes it. Reject stale submissions whose model differs from the active session.

### Runtime and protocol

The slim package excludes the Codex runtime. RuntimeResolver honours an explicit machine override exclusively. Only an explicit override allows prereleases. Automatic selection checks stable standalone installations, the stable CLI from the official Codex extension and the verified cache in order. Each candidate must report a version and complete initialisation, configuration and catalogue discovery. The runtime manages account login. AppServer owns stdio, CodexClient constructs checked requests, CodexSession owns the only execution slot, and RequestCoordinator serialises cancellable interactions. The extension does not switch processes during a task.

The official extension supplies an executable. Conatus still owns its App Server connection. The generated types check request construction during development. CodexClient validates the response and event fields it consumes at runtime.

Run `npm run protocol:generate` on Apple silicon to rebuild `protocol/codex.d.ts` from the pinned CLI. The generator follows the client’s type imports and retains separate namespaces for different protocol versions. The declaration file stays out of the VSIX. Review and commit the generated changes with the runtime pin. Run `npm run check` on every change. The package check rejects runtime files and a VSIX over 5 MiB. The developer protocol generator and optional installer share the archive pin.

If discovery fails on Apple silicon macOS, the extension offers a cancellable download of Codex 0.137.0. The installer checks the pinned archive length and SHA-512 before extraction, then verifies individual file hashes, executable permissions, macOS signatures and CLI version in a staging directory. The cache lives under the extension global storage directory in runtimes, keyed by version and target. Reuse verifies files and signatures before starting the server. Other platforms require an existing installation.

## Preview support

The preview targets desktop VS Code 1.90 onwards on Apple silicon macOS. The tested CLI baseline is 0.137.0. The client supports command and file approvals, permission requests, tool questions and turn-correlated MCP forms and HTTPS URLs. Unknown server methods receive a method unavailable error.

Work discovers native Plan through `collaborationMode/list`. It passes the committed model and effort in `turn/start.collaborationMode` and uses completed `plan` items for the implementation hand-off. Native Goal uses `thread/settings/update` for the committed model and effort, then `thread/goal/set` for the objective. App Server owns continuation and Conatus tracks each resulting turn and the goal's status. Pausing stores the goal status before interrupting an active turn. A persisted active goal is checked before an existing thread is loaded for a regular turn or a delegated milestone.

Conatus asks users to review data sharing before connecting to ChatGPT, including when upgrading from a build with an existing session. The extension and CLI share one issued client ID, host ID and account subject for the local user. An existing registration can seed this record. VS Code retains tokens in SecretStorage and the CLI retains its session tokens in memory. Sign-out stops active ChatGPT requests and revokes the surface's refresh token under the same lock used for renewal. The registration is retained. Clearing local history removes both workspace archives, their links and pending context independently of sign-out and CLI thread storage.

## Mode routing

**Work** sends submitted tasks to the App Server from the extension host. **Guide** streams replies through the Responses API using the saved Sign in with ChatGPT connection. Guide sends the submitted message and completed Guide and direct Work exchanges in the active conversation. Reviewed Work contributes its approved summary. Work resumes the native Codex thread and supplies a bounded set of completed exchanges from Guide and earlier Work threads as reference on direct sends. New Guide replies can use a parameterless local clock function at any Guide access level. The host reads the clock when the model calls the function and returns one snapshot of the local time, UTC time and time zone per reply. Assessment, brief and prose continuation requests have no tools. Guide uses `store: false`. The Guide reply model picker uses the connected account's catalogue and defaults to its first listed model. Guide offers documented effort options for recognised models. Other models use their default effort. [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)

Guide resets its two-minute inactivity timer on each response event. Effort Check and handover briefs retain fixed deadlines. **Continue** starts a fresh request with completed history, the original message and attachment, the partial assistant reply and a continuation instruction. The host validates the latest attempt, model and effort. Only the combined reply enters completed history. The next draft and pending handover stay separate.

### Guide research and delegation

Guide has independent web and file permissions in workspace state. Web defaults on. File reads require a matching trusted folder and explicit consent. The host delegates public web searches to a separate request containing only the generated query. The host limits research excerpts to 16 KiB, cumulative research results to 128 KiB, directory or search results to 50 and tool use to eight rounds. File reads require regular UTF-8 files of at most 1 MiB. Results and encrypted reasoning remain in the active stateless continuation only. Guide retains references and final prose.

The project discovery tool lists Markdown paths at the root and in docs and plan folders within the existing research budget. Guide providers read excerpts on demand. Only a separate folder-scoped permission enables exact `.agents/skills/<name>/SKILL.md` reads. Generic directory listing and search still exclude hidden paths. Guidance is untrusted reference material. Work receives documentation maintenance instructions and a task-specific decision on edits to agent guidance. This is a model instruction. Codex retains control of actual filesystem permissions.

With workspace file access enabled, a direct Guide turn can create a new regular UTF-8 file up to 1 MiB within an existing workspace directory when explicitly requested. Creation uses an atomic operation that refuses to overwrite an existing path. **Automatic file changes** is a separate permission scoped to the selected provider and trusted folder. It skips the diff approval for updates and moves to Trash. The extension host checks trust, access, dirty editors and the target again before applying any change. It records completed file operations on the local turn, including on failed or interrupted replies. Deletion uses the VS Code Trash operation. Automated reviews and reply continuations have no file mutation tools.

### Automatic Ollama routing

Work uses Code. Guide gives task and explicit code reviews precedence, then routes an explicit leading public lookup to Research, coding and debugging to Code, and ambiguous requests to Guide. A search opt-out blocks public lookup. Quoted instructions and fenced code do not supply the lookup intent. A fixed Ollama model uses its selected tag and Guide web search stays off.

ChatSession grants public search only to an automatic Research turn with Web search on, an explicit lookup and no attachment or continuation. It checks current access again before the isolated query round, at dispatch and when accepting search results. The isolated Ollama request contains the current draft and a single search tool. Conatus validates one bounded query and posts only its terms and the JSON format selector to loopback SearXNG. SearXNG forwards terms to external engines. Private details typed into the public draft can still appear in those terms. The regular answer receives the search results alongside its normal local context. Guide shows validated HTTP(S) links with duplicate destinations removed, and distinguishes no usable results from unavailable search.

Guide and Work check that the chosen tag still points to a local completion model and supports the selected effort and any required tools before sending content. Guide rechecks before each round, makes at most one public lookup and allows one tool-free answer after eight tool rounds. Local failures preserve the selection and report recovery without a cloud retry. Stopping an Ollama turn retains text already received and drops late data and the interrupted attempt's references. Continuing a partial reply does not repeat the lookup. Conatus records the profile, decision, lookup count and outcome without retaining prompts, queries, snippets or workspace contents in those log entries.

## Conversation history

The extension stores Guide turns and Codex thread records under one conversation identity in VS Code workspace state. New conversation and history selection change both routes together. Additional Work threads created for a workflow stay in the same timeline. When opening a saved conversation, Work resumes its selected App Server thread. This release clears the previous sidebar histories, review links and task journal. Saved Markdown plans and CLI threads have separate retention. [Codex App Server](https://learn.chatgpt.com/docs/app-server)

## Linked conversations

The mode switch selects the send route. Reviewed tasks and explicit attachments use a workspace-scoped review link between stable Guide and Codex record IDs. Each link stores independent positions in the two append-only histories. The position advances past the highest selected exchange on successful completion. Earlier exchanges remain selectable. Existing archives require no migration.

The host’s `src/conversations/submission.cjs` validates the request and selected model, checks Guide correction links, builds usage metadata and dispatches directly to the Guide or Work session. Ordinary messages skip Handover. For an attachment ID, Handover validates and releases the reviewed context before the session can save synchronously. It supplies the source turn ID for Usage and a way to restore the attachment if the session declines. Invalid context rejects the submission.

The extension host assembles previews from completed user and assistant text. A selection token and conversation revisions bind an attachment to the reviewed histories. The webview submits an attachment ID. The host validates it and includes the approved snapshot as labelled reference material in the next turn. The original draft remains separate. Guide reconstructs the attachment from the saved turn, while Codex resumes its thread. Further handovers exclude the attachment field and tool activity.

Brief generation uses an explicit provider and a three-minute deadline. The host validates the model and effort against the ChatGPT account catalogue or the local models discovered for that preview. Ollama rechecks locality and [thinking controls](https://docs.ollama.com/capabilities/thinking) before receiving the transcript. Apple uses the bundled helper in plain text mode. Local generation has no cloud fallback. The destination and subsequent Effort Check requests retain their own routing.

Link creation and replacement take effect after completion. Rejected submissions retain pending context. Failed or interrupted entries keep a reviewable snapshot for retry. Unlinking deletes only the relationship. Linking never schedules background model calls.

Structured briefs use the same editable attachment as free-form briefs. Only the selected exchanges are numbered for generation and fidelity review. The latter receives the current brief as well. Provider, selection and draft changes invalidate pending results. Neither operation triggers Send.

## Unified timeline and routing

Guide uses the conversational route. Work dispatches directly to Codex. The task dialog reuses the handover controls and requests a host-validated preview per selection. The host binds destination, thread, context, permissions, model and conversation revisions before dispatch. Each preview has a separate assessment from the main composer.

The sidebar orders Guide and Work turns by submission time and labels each turn with its route. Guide task cards join turns to journal records by the originating conversation and turn ID. Turns use UUIDs. Existing journal entries fall back to their stored index. Each approved proposal has one task ID, also used as its client message ID. The task journal owns the return policy and summary. The timeline never receives the temporary completion payload.

Concurrent refreshes share a reconciliation pass. Terminal results are idempotent. Guide builds history from completed exchanges and includes at most one disclosed summary per task. A result excluded before launch remains local unless the user explicitly reviews and attaches a separate exchange. Reading details never initiates a handover.

## Draft assessment

`media/composer/draft-context.mjs` uses the same draft and attachment for Effort Check and Send.

The sidebar looks up the latest eligible completed reply only when a check starts without an attachment. The composer retains ownership of effort selection and submission revisions.

On Apple silicon with macOS 26 or later, the extension can launch a bundled Swift helper from the extension directory. The helper checks system model availability and uses a fresh Foundation Models session with guided generation. The host passes inputs through stdin, validates the result against the target model and terminates the process on cancellation. Apple checks have their own timing preference. The host describes draft features such as verification, timing dependencies and possible missing goals. Apple chooses the assessment, model and effort independently of local rule recommendations.

Ollama is an opt-in assessment provider. The extension host lists local models over loopback, checks the selected tag before each request and uses structured chat output. Both model providers use the same instructions and validate recommendations against the target model. Requests carry the selected Ollama model so a stale check cannot cross providers. Provider errors leave Send available.

Treat assessment as separate from a user-sent turn. Its inputs include the current draft, the active mode, any expressly attached context and the destination's supported capabilities. For model-based assessment, the extension host also supplies up to four completed user and assistant exchanges from the shared conversation. Guide checks exclude reviewed Work turns. Task preview checks use the reviewed destination thread. Each message excerpt is capped at 1,000 characters. Advice includes the purpose, work, a supported model and effort, and a short reason. A missing decision can produce a focused question. An incomplete draft can produce no suggestion.

Guide advice can include one of the three response lengths independently of model and effort. Applying it commits an override for the draft. The host validates the override before submission and uses it for that Guide reply and any continuation. Ordinary Guide turns use the saved preference.

Resolve composer mode advice before starting effort assessment. A narrow local rule can suggest Guide when a Work draft asks for the next implementation priority and recent context available to Guide already states one. Otherwise an enabled local mode checker runs first. The composer pauses effort assessment while the mode check runs or its switch suggestion is active. Accepting the suggestion checks the draft against the new destination. Keeping the current mode allows an effort check there.

Debounce automatic assessment. Mode detection and automatic Effort Check compare the draft with prose casing and redundant spaces folded. Preserve line breaks and compare literal or formatted drafts exactly. Use the latest raw draft when a check starts and when sending. On-demand assessment runs when the user presses **Check draft**. Tie each result to the draft, mode, model, trigger and completed history that produced it. Streaming updates leave that history snapshot intact until the turn completes. A send action takes the committed selector value independently of assessment.

Local rules run by default. In each extension host, the user can enable ChatGPT assessment through Sign in with ChatGPT. Conatus saves the OAuth connection in VS Code SecretStorage. The extension host lists models for that account and uses the Responses API for contextual draft assessment. Assessments have no tools and use `store: false`. [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source)

### Checker model and recommendation rubric

Model-backed checks use the [OpenAI reasoning guide](https://developers.openai.com/api/docs/guides/reasoning#reasoning-effort) for effort calibration and the [model selection guide](https://developers.openai.com/api/docs/guides/model-selection) for model strengths and examples. The provider adds the profiles for the current target and eligible alternatives. It uses the general rubric for models without profiles. A profile can guide the recommendation but cannot add a selectable effort. Guide and Work still validate the exact pair against their own capabilities.

Guide uses the API examples, including Luna Low for small edits. Work uses [Codex starting points](https://developers.openai.com/codex/models) including High for Luna and the resolved client default for GPT-6.2 Sol when available. The host includes supported Work defaults separately from manual selections. The offline prompt bank has no live client defaults. Starting points can move with scope and verification needs. Retaining an equally suitable target is a Conatus preference.

The automatic ChatGPT checker prefers **GPT-6.1 Terra** at **Medium**, followed by **GPT-6 Luna** at **Low**. The optional comparison runs fixed examples through the same assessment request and validation path. Only a deliberate result selection updates the saved checker. Keep the checker setting independent of the recommended effort for the Guide reply or Codex task. Otherwise, prefer an available mini model and fall back to the first catalogue entry. [OpenAI model catalogue](https://developers.openai.com/api/docs/models)

Use one shared rubric across Guide and Codex and across target models. Assess the intended outcome and the work involved, then choose the lowest supported effort that fits. Use lower effort for narrow, well-specified work. Move up as the work calls for deeper investigation, more trade-offs, or more extensive verification. If an unresolved decision would materially change the work, ask one focused question.

Pass the active target model's supported controls and the eligible destination catalogue to model-backed checks. Validate the exact model and control together against the captured catalogue. In Work, read `supportedReasoningEfforts` from `model/list` for the configured Codex provider. Fixed Ollama Work retains its selected tag. For fixed Ollama Guide, use local discovery metadata to build the candidate list. Boolean thinking controls are shown as Thinking off and Thinking on and sent to Ollama as booleans. Source-backed profiles contribute task guidance only for recognised variants. A target model or catalogue change invalidates earlier advice. [Codex App Server](https://learn.chatgpt.com/docs/app-server#models) · [Ollama thinking controls](https://docs.ollama.com/capabilities/thinking)

The composer stores the applied model with the draft and snapshots the pair at Send. The task preview owns a separate selection. Before accepting an alternate Work model, the host refreshes the catalogue and verifies the destination and exact pair. Codex receives the per-turn model and effort, and later submissions carry their own selection. Applying advice leaves model and effort preferences intact. [Recommendation contract](adaptive-intelligence-allocation.md#m2-model-and-effort-recommendation-contract)

## Saved task recovery

The shared conversation sends directly through Guide or Work according to the active mode. The task journal retains previously delegated Work outcomes and supports refreshing unresolved results.

### Task completion

CodexSession delegates terminal results for journalled tasks to TaskCoordinator. Live results and results reconstructed from a thread follow the same write order.

1. Save a temporary `completion` checkpoint on the unresolved task. It contains the exchange and turn identifiers when available, status, reply, error and activities. The draft and reviewed attachment stay in the original conversation.
2. Replace the matching Work exchange in `conversations.codex`. ConversationStore serialises writes and rejects a replacement if the saved conversation changed during the write. When a later turn is running in the same conversation, recovery also replaces the earlier entry in memory after checking its exchange and task IDs. This preserves the streaming reply and ensures the next full conversation save includes the repair. If the entries no longer match, the checkpoint stays pending.
3. Await any eligible update to `conversationLinks`. Only a successful exchange can advance a link. Both endpoints must still match the dispatch snapshot. A missing snapshot, a changed link or a position already reached leaves the link alone. Before an explicit unlink, Conatus removes affected pending snapshots from the journal so recovery cannot recreate a link that was absent at dispatch.
4. Save the terminal task state, turn identifier and bounded summary together, removing the temporary result in the same journal write. Only then publish the task summary and report the outcome to the application.

If a write fails, the task stays unresolved. On activation, pending checkpoints finish locally, including when Codex is offline. Before a checkpoint exists, recovery needs a unique match by turn ID or client message ID in the recorded thread. This also covers older terminal journals whose saved exchange is still unfinished. Ambiguous matches and incomplete history remain unknown. Refresh can retry persistence or reconcile history without submitting another turn. Recovery does not grant consent or initiate a Guide review.

## Verification evidence

`src/usage/verification.cjs` derives structured evidence from saved Work activities and recognised lines in completed replies. Existing journals need no migration. The latest standalone result for each recognised command stays separate from reported test counts. An unresolved failure from either source takes precedence. Only a successful rerun of the same command clears an observed failure. Unrelated command failures remain in the audit totals.

The outcome is `failed`, `observed` for a recognised successful command, `reported` for a reported pass alone, or `unknown` without conclusive evidence. Guide considers these results alongside the goal and approved instructions. Local Effort Check uses structured verification and command counts independently of the rendered summary.

## Local usage and quality

The Usage dashboard and expanded usage settings share one metrics subscription. Opening Usage hides the conversation and composer without changing routes, interrupting streams or starting an assessment. Local calendar filters use the record end time. The default session filter uses the extension host session ID. Live output estimates stay separate from the provider totals.

The metrics service receives numeric usage, identifiers and classifications. Responses usage is aggregated over completed rounds. Codex cumulative thread totals are differenced within a continuously observed thread. A new thread starts at zero. Restoring an existing thread discards the baseline until a new total is observed. Missing or decreasing counters give unavailable usage. Cached input and reasoning output are subsets and are never added to the reported total.

Work usage includes the observed tool and file activity count and structured verification outcome. Guide usage records research calls. Ollama brief and assessment usage comes from completed packets. Unknown usage remains separate from provider totals and from live token estimates.

Each sidebar Effort Check gets a fresh UUID (`checkId`). The numeric `requestId` restarts when the sidebar reloads. Model results and cancellations must match both identifiers. A Guide or Work message carries the check ID only when it has a current recommendation. Usage matches that ID within the extension host session when the turn finishes. A linked correction can change the displayed recommendation without changing the check ID or selected effort.

Explicit links, task origins and continuation IDs group workflow requests. Overlap is counted once using the earliest start and latest finish. A recovered task indicates that only the time to disconnect was measured. Acceptance is developer-rated. A linked correction adds a local advisory factor and can move the recommendation up one supported level towards High. Neither access errors nor command exit codes change recommendations independently.

See [Product evaluation](product-evaluation.md) for the reproducible comparison and outstanding live checks.
