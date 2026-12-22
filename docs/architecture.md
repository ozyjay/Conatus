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
| Task execution, recovery and review | [Workflow coordination](#workflow-coordination), [Workflow safeguards and coverage](#workflow-safeguards-and-coverage) |
| Plan persistence and Git | [Milestone plans](#milestone-plans), [Milestone commits](#milestone-commits) |
| Usage, quality and plan benchmarks | [Local usage and quality](#local-usage-and-quality), [Plan usage and comparisons](#plan-usage-and-comparisons) |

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
| Tasks, plans and automation | `src/workflow/` | `media/workflow/` |
| Metrics and task evidence | `src/usage/` | `media/usage/` |

### Dependency boundaries

`test/dependencies.test.cjs` checks literal relative imports in handwritten JavaScript under `src/` and `media/`. It covers CommonJS `require`, static imports, re-exports and lazy `import()`. Missing modules and cycles between modules, directories or top-level features fail the check. Run `node --test test/dependencies.test.cjs` for a focused check or `npm test` for the full suite.

The host entry point and its `src/extension-host/` factories compose host features. The sidebar entry point composes sidebar features. The dependency tests also check for property assignments in activation and the host service factories. Other modules may import within their feature, subject to the workflow and shared rules restrictions below. The `allowed` map lists permitted cross-feature dependencies. For example, Codex can use task evidence from Usage, while Usage cannot depend on Codex or workflow execution. Host features can share `src/errors.cjs`. Nested directories inherit their feature’s rules.

The sidebar cannot import host code. The only host import from the sidebar is the shared local rules module `media/assessment/assessment.mjs`, available to messages, providers and Guide review. Keep that module independent of the DOM and other local modules.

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
- `media/composer/draft-controller.mjs` uses the shared draft context for the milestone display, Effort Check and Send. It routes Guide to `chatSend` and Work to `codexSend`. Send uses the selected effort even during a check. Only a matching acknowledgement can finish a pending submission, and acceptance consumes only the submitted attachment if it is still current.

The composer owns the correction selection and tracks draft and effort revisions separately. The assessment controller handles provider requests and cancellation.

## VS Code and Codex

- Use a VS Code Webview View for the composer and conversation. Keep workspace access and the Codex process in the extension host. Use VS Code theme tokens and validate messages crossing the view boundary. [VS Code Webview API](https://code.visualstudio.com/api/extension-guides/webview)
- Work mode starts a local `codex app-server` process over stdio for one trusted local folder. The extension host handles initialisation, thread and turn lifecycle, streamed text, cancellation and native prompts for command and file approvals. The CLI loads its existing account and workspace policy. [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- Read the effective configuration with `config/read` and the model's capabilities with `model/list`. With a ChatGPT account, an unlisted configured model falls back to the visible catalogue default or the first visible model. Show the fallback in the Codex status and use its effort options for both checking and sending. Recheck the catalogue before dispatching a fallback. Stop if the selection or supported effort changes. Exclude models rejected by the account for the connection and never replay a task automatically. API key connections and custom providers can use an explicitly configured model outside the catalogue. Send the effective model and selected effort on each turn because the server retains these settings for the thread. [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- Store the Codex task model preference separately in VS Code global state under `codex.model`. An empty string selects Automatic. Validate explicit choices against visible `model/list` entries using their `model` values. If a saved choice disappears, retain it and use Automatic until the choice returns or the user changes it. Reject stale submissions whose model differs from the active session.

### Runtime and protocol

The slim package excludes the Codex runtime. RuntimeResolver honours an explicit machine override exclusively. Only an explicit override allows prereleases. Automatic selection checks stable standalone installations, the stable CLI from the official Codex extension and the verified cache in order. Each candidate must report a version and complete initialisation, configuration and catalogue discovery. The runtime manages account login. AppServer owns stdio, CodexClient constructs checked requests, CodexSession owns the only execution slot, and RequestCoordinator serialises cancellable interactions. The extension does not switch processes during a task.

The official extension supplies an executable. Conatus still owns its App Server connection. The generated types check request construction during development. CodexClient validates the response and event fields it consumes at runtime.

Run `npm run protocol:generate` on Apple silicon to rebuild `protocol/codex.d.ts` from the pinned CLI. The generator follows the client’s type imports and retains separate namespaces for different protocol versions. The declaration file stays out of the VSIX. Review and commit the generated changes with the runtime pin. Run `npm run check` on every change. The package check rejects runtime files and a VSIX over 5 MiB. The developer protocol generator and optional installer share the archive pin.

If discovery fails on Apple silicon macOS, the extension offers a cancellable download of Codex 0.137.0. The installer checks the pinned archive length and SHA-512 before extraction, then verifies individual file hashes, executable permissions, macOS signatures and CLI version in a staging directory. The cache lives under the extension global storage directory in runtimes, keyed by version and target. Reuse verifies files and signatures before starting the server. Other platforms require an existing installation.

## Preview support

The preview targets desktop VS Code 1.90 onwards on Apple silicon macOS. The tested CLI baseline is 0.137.0. The client supports command and file approvals, permission requests, tool questions and turn-correlated MCP forms and HTTPS URLs. Unknown server methods receive a method unavailable error.

Conatus asks users to review data sharing before connecting to ChatGPT, including when upgrading from a build with an existing session. The extension and CLI share one issued client ID, host ID and account subject for the local user. An existing registration can seed this record. VS Code retains tokens in SecretStorage and the CLI retains its session tokens in memory. Sign-out stops active ChatGPT requests and revokes the surface's refresh token under the same lock used for renewal. The registration is retained. Clearing local history removes both workspace archives, their links and pending context independently of sign-out and CLI thread storage.

## Mode routing

**Work** sends submitted tasks to the App Server from the extension host. **Guide** streams replies through the Responses API using the saved Sign in with ChatGPT connection. Guide sends the submitted message and completed Guide and direct Work exchanges in the active conversation. Reviewed Work contributes its approved summary. Work resumes the native Codex thread and supplies a bounded set of completed exchanges from Guide and earlier Work threads as reference on direct sends. New Guide replies can use a parameterless local clock function at any Guide access level. The host reads the clock when the model calls the function and returns one snapshot of the local time, UTC time and time zone per reply. Assessment, brief and prose continuation requests have no tools. Guide uses `store: false`. The Guide reply model picker uses the connected account's catalogue and defaults to its first listed model. Guide offers documented effort options for recognised models. Other models use their default effort. [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)

Guide resets its two-minute inactivity timer on each response event. Effort Check and handover briefs retain fixed deadlines. **Continue** starts a fresh request with completed history, the original message and attachment, the partial assistant reply and a continuation instruction. The host validates the latest attempt, model and effort. Only the combined reply enters completed history. The next draft and pending handover stay separate.

### Guide research and delegation

Guide has independent web and file permissions in workspace state. Web defaults on. File reads require a matching trusted folder and explicit consent. The host delegates public web searches to a separate request containing only the generated query. The host limits research excerpts to 16 KiB, cumulative research results to 128 KiB, directory or search results to 50 and tool use to eight rounds. File reads require regular UTF-8 files of at most 1 MiB. Results and encrypted reasoning remain in the active stateless continuation only. Guide retains references and final prose.

The project discovery tool lists Markdown paths at the root and in docs and plan folders within the existing research budget. Guide providers read excerpts on demand. Only a separate folder-scoped permission enables exact `.agents/skills/<name>/SKILL.md` reads. Generic directory listing and search still exclude hidden paths. Guidance is untrusted reference material. Work receives documentation maintenance instructions and a task-specific decision on edits to agent guidance. This is a model instruction. Codex retains control of actual filesystem permissions.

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

`media/composer/draft-context.mjs` derives the milestone shown above the draft, the text for Effort Check and the submission snapshot from the same draft, pending milestone and attachment. An explicit next-step request uses the first pending milestone of an active plan awaiting approval. Effort Check assesses the milestone alone. Send keeps the original wording and appends the milestone. An attachment takes precedence and keeps the draft unchanged.

Workflow updates invalidate advice only when the effective milestone changes. The sidebar looks up the latest eligible completed reply only when a check starts without an attachment. The composer retains ownership of effort selection and submission revisions.

On Apple silicon with macOS 26 or later, the extension can launch a bundled Swift helper from the extension directory. The helper checks system model availability and uses a fresh Foundation Models session with guided generation. The host passes inputs through stdin, validates the result against the target model and terminates the process on cancellation. Apple checks have their own timing preference and use local classification hints.

Ollama is an opt-in assessment provider. The extension host lists local models over loopback, checks the selected tag before each request and uses structured chat output. Both model providers use the same instructions and validate recommendations against the target model. Requests carry the selected Ollama model so a stale check cannot cross providers. Provider errors leave Send available.

Treat assessment as separate from a user-sent turn. Its inputs include the current draft, the active mode, any expressly attached context and the destination's supported capabilities. For model-based assessment, the extension host also supplies up to four completed user and assistant exchanges from the shared conversation. Guide checks exclude reviewed Work turns. Task preview checks use the reviewed destination thread. Each message excerpt is capped at 1,000 characters. Advice includes the purpose, work, a supported model and effort, and a short reason. A missing decision can produce a focused question. An incomplete draft can produce no suggestion.

Debounce automatic assessment. On-demand assessment runs when the user presses **Check draft**. Tie each result to the draft, mode, model, trigger and completed history that produced it. Streaming updates leave that history snapshot intact until the turn completes. A send action takes the committed selector value independently of assessment.

Local rules run by default. In each extension host, the user can enable ChatGPT assessment through Sign in with ChatGPT. Conatus saves the OAuth connection in VS Code SecretStorage. The extension host lists models for that account and uses the Responses API for contextual draft assessment. Assessments have no tools and use `store: false`. [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source)

### Checker model and recommendation rubric

The automatic ChatGPT checker prefers **GPT-6 Luna** (`gpt-6-luna`) at **Low** reasoning effort when Luna is available in the connected account. Keep the checker setting independent of the recommended effort for the Guide reply or Codex task. Otherwise, prefer an available mini model and fall back to the first catalogue entry. [OpenAI model catalogue](https://developers.openai.com/api/docs/models)

Use one shared rubric across Guide and Codex and across target models. Assess the intended outcome and the work involved, then choose the lowest supported effort that fits. Use lower effort for narrow, well-specified work. Move up as the work calls for deeper investigation, more trade-offs, or more extensive verification. If an unresolved decision would materially change the work, ask one focused question.

Pass the active target model's supported levels and the eligible destination catalogue to model-backed checks. Validate any named model and effort together against the captured catalogue. In Work, read `supportedReasoningEfforts` from `model/list`. In Guide, use capability metadata or documented efforts. A target model or catalogue change invalidates earlier advice. Fixed local and custom destinations can give effort-only advice when their supported efforts are known. [Codex App Server](https://learn.chatgpt.com/docs/app-server#models)

The composer stores the applied model with the draft and snapshots the pair at Send. The task preview owns a separate selection. Before accepting an alternate Work model, the host refreshes the catalogue and verifies the destination and exact pair. Codex receives the per-turn model and effort, and later submissions carry their own selection. Applying advice leaves model and effort preferences intact. [Recommendation contract](adaptive-intelligence-allocation.md#m2-model-and-effort-recommendation-contract)

## Workflow coordination

Both the VS Code extension and [Cona CLI](cli.md) dispatch through `WorkflowApplication` in `src/workflow/application.cjs`. Its factory supplies WorkflowCoordinator with WorkflowStore, GuideReview, task history, project plans and the structured verification function. The application combines a validated proposal with workflow settings and rechecks approval after asynchronous Git setup. One preparation step supplies the workflow ID and plan for dispatch and acceptance. Only a successful Work send returns an `accepted` outcome. The application then updates workflow progress. Cancelling a preview invalidates the pending proposal. Stopping an accepted task goes through CodexSession.

The terminal and sidebar supply their own input and storage adapters. Both use the same review checker, draft assessment and Codex request decisions. The terminal projects approved plan settings from command flags. Its optional Work check passes the preview through the same assessment controller and host checks before a user applies an exact model and effort pair. Milestone commits and context sharing keep their separate opt-ins.

The CLI composes these services in `src/cli/`. It supplies local workspace, terminal approval, provider sign-in and storage adapters. Each workspace and plan pair gets a separate, locked state file. The CLI exports the shared plan benchmark format and leaves milestone commits to the workspace's Git workflow.

TaskCoordinator reports `finished`, `unresolved` and `recovered` outcomes with detached task facts. Raw completion checkpoints and link snapshots stay in the journal. The application passes the result and recovery status to WorkflowCoordinator. WorkflowCoordinator can look up a task and await a journal save through a narrow history interface. Neither coordinator holds the other.

After a verified review, WorkflowCoordinator can request continuation by workflow, task and review ID. The application checks live approval and the current task before combining the next checklist title with the linked Work session. TaskCoordinator checks the latest Guide entry, thread, model and workspace. Approved continuations use the same dispatch path as manually approved tasks and never inherit guidance approval.

TaskCoordinator binds each inline task to a reviewed handover selection and one CodexSession. It persists the workspace journal in `codex.taskJournal` before dispatch, records the thread before turn submission and supplies a unique client message ID. On restart, a dispatch interrupted before the thread checkpoint releases the proposal for manual review unless a completion is already pending.

### Task completion

CodexSession delegates terminal results for journalled tasks to TaskCoordinator. Live results and results reconstructed from a thread follow the same write order.

1. Save a temporary `completion` checkpoint on the unresolved task. It contains the exchange and turn identifiers when available, status, reply, error and activities. The draft and reviewed attachment stay in the original conversation.
2. Replace the matching Work exchange in `conversations.codex`. ConversationStore serialises writes and rejects a replacement if the saved conversation changed during the write. When a later turn is running in the same conversation, recovery also replaces the earlier entry in memory after checking its exchange and task IDs. This preserves the streaming reply and ensures the next full conversation save includes the repair. If the entries no longer match, the checkpoint stays pending.
3. Await any eligible update to `conversationLinks`. Only a successful exchange can advance a link. Both endpoints must still match the dispatch snapshot. A missing snapshot, a changed link or a position already reached leaves the link alone. Before an explicit unlink, Conatus removes affected pending snapshots from the journal so recovery cannot recreate a link that was absent at dispatch.
4. Save the terminal task state, turn identifier and bounded summary together, removing the temporary result in the same journal write. Only then publish the task summary and report the outcome to the application.

If a write fails, the task stays unresolved and live automation pauses. On activation, pending checkpoints finish locally, including when Codex is offline. Before a checkpoint exists, recovery needs a unique match by turn ID or client message ID in the recorded thread. This also covers older terminal journals whose saved exchange is still unfinished. Ambiguous matches and incomplete history remain unknown. Refresh can retry persistence or reconcile history without submitting another turn. Recovery does not grant consent or initiate a Guide review.

### Supervised automation

WorkflowStore owns the `guide.workflow` workspace record. It preserves the existing flat format for the selected workflow and the optional `otherPlans` list. Each save captures a detached snapshot before joining the write queue. A failed write warns the user and rejects the individual save without blocking later writes. Restart reads the last stored progress and requires fresh consent. Live execution and Git permissions stay in memory.

Review entries carry the Work task ID so resuming skips completed reviews unless a plan needs reconciliation.

`src/workflow/workflow-transitions.cjs` contains pure lifecycle decisions. Given the current stage, task and relevant facts about consent, conversations and results, the functions decide whether to ignore an event, pause or proceed. WorkflowCoordinator gathers those facts, applies decisions, requests saves and publishes changes. It checks cancellation, consent and workflow identity after asynchronous operations. When Work completes, the evidence marker and updated task count share one workspace snapshot.

Recovered Work can contribute evidence and counts without starting a review. Resume checks the original conversation pair and task before counting a completed result, then checks any shared follow-up summaries. A waiting review needs live consent, idle sessions and no pending handover or preview. A late Effort Check cannot restart a paused review. The transition tests exercise these rules without a workspace, provider or session.

`snapshot()` returns a detached copy of the currently selected workflow for the active conversation pair, its settings and any follow-up summaries. `sync()` publishes that copy on request. Sidebar requests for Guide, Work, assessment and handover state do not schedule workflow execution. Reading state never changes the settings version, selects another plan, revokes consent or initiates a model request.

The conversation handler schedules workflow reconciliation and execution only when `Handover.handle()` reports a lifecycle change. Viewing shared context (`shared`) and refreshing link status (`sync`) are read-only. Opening a sharing preview (`share`) blocks a waiting review until the preview is cleared. Cancelling an existing preview or attachment notifies the workflow so it can check whether the review may proceed.

`reconcile()` checks settings, conversation identity, links and review revisions, selects saved plans when permitted and publishes changes. It can pause automation but cannot start a review. Entering the waiting stage or receiving an actual session, provider or handover change calls `onChange()`, which reconciles first and starts a waiting review only with live consent and idle sessions. The coordinator records review initiation before calling Guide.

`workflow-review.cjs` builds the Guide review prompt from the approved instructions, shared result and optional plan context. It removes the quoted result from recent plan activity to avoid repeating it. For planned reviews, Guide receives the review prompt without replaying the conversation or earlier task summaries. Goal-only workflows keep conversation history. The interpreter validates the decision (`propose`, `correct`, `blocked` or `complete`) and the milestone evidence. After a verified proposal, the checklist supplies the next task when Guide omits its instructions. Corrections and proposals without verified progress require actionable instructions. Recovery validates the ordered prefix before recording progress. Only a fully validated reply updates the review fields.

Automated reviews use dedicated Guide instructions on both ChatGPT and Ollama. The review role focuses on approved criteria, evidence and the requested review format. Conversational Guide keeps its own prose, plan and diagram instructions. See the [Guide and Work redesign plan](plans/guide-work-redesign.md) for the proposed execution policy.

Ollama milestone reviews use a JSON schema when requesting a tool-free reply. If the first reply fails validation, the local adapter makes one schema-constrained repair request with the evidence already gathered and workspace tools disabled for that request. Both responses count towards the same Guide turn. If validation still fails, the workflow pauses with the specific error and retains the reply. Automatic advancement uses the saved checklist and live consent after verification.

`workflow-effort.cjs` builds the Effort Check draft and local rules input, checks model support and selects effort for one review. Fixed effort skips assessment. Adaptive reviews use the confirmed effort if advice is unavailable or unsupported. A clarification takes precedence over a recommendation and the workflow pauses. GuideReview runs the selected checker or local rules, records check usage and starts Guide with the validated review policy. WorkflowCoordinator owns the cancellation signal and decides when each operation can proceed. TaskCoordinator owns Work dispatch for both reviewed tasks and authorised milestone continuations. Workflow identifiers associate Work runs, Guide reviews and checks for usage reporting.

## Workflow safeguards and coverage

Conatus remains a modular monolith. The application coordinates Work and Guide in one process, launched by VS Code or the CLI. The following checks cover the original design concerns and the limits of each safeguard.

| Concern | Safeguard and regression coverage | Remaining exposure |
| --- | --- | --- |
| Temporal coupling | [Task completion](#task-completion) uses a journal checkpoint. `test/handover.test.cjs` interrupts each write and refreshes during a later Work turn. `test/workflow-store.test.cjs` covers queued saves, rejected writes and legacy records. | The Markdown activity log and workflow metadata can diverge across a restart. |
| Excessive Git authority | `MilestoneGit` verifies successive patches, plan modes and the staged tree. `test/handover.test.cjs` exercises unrelated edits, hooks and filters in temporary repositories. | Plan verification, staging and branch updates are separate operations. A Git error can leave staged changes or a completed commit. |
| Hidden side effects | `test/extension-messages.test.cjs` and `test/handover.test.cjs` distinguish repeated status and shared-context reads from lifecycle notifications that can release a waiting review. | New message handlers must preserve that distinction. |
| Concentrated responsibilities | WorkflowCoordinator sequences saves, cancellation and reviews. `test/workflow-transitions.test.cjs`, `test/workflow-policies.test.cjs` and `test/workflow-coordinator.test.cjs` check decisions and execution order separately. | Changes to asynchronous operations still need tests for consent withdrawal while awaiting a result. |
| Decisions based on display text | `test/verification.test.cjs` changes summary wording and filenames while holding structured evidence fixed. | Only recognised commands and reports supply evidence. Model-based reviewers still interpret bounded text. |
| Circular runtime dependencies | `WorkflowApplication` routes detached task outcomes and continuation requests by ID. `test/handover.test.cjs` exercises each coordinator without the other, then tests cancellation and continuation together. | Shared sessions and task history still require identity and revision checks across awaits. |
| Architectural erosion | [Dependency checks](#dependency-boundaries) reject prohibited one-way imports as well as cycles. | Static imports alone cannot establish runtime independence. |

### Recovery between plan and workspace writes

`ProjectPlans.recordWork()` writes a Markdown comment containing the SHA-256 digest of the task ID alongside the Work summary. If the host stops before `WorkflowStore.save()` persists the count and `logged` ID, Resume reloads the plan and checks for that exact comment line in Activity before appending. The coordinator can then persist the missing workspace progress. Legacy entries and entries with removed markers cannot be matched safely by summary text.

`test/handover.test.cjs` restores the preceding workspace record while retaining the updated Markdown and checks for one Work entry, one counted task and no new submission. `test/project-plans.test.cjs` checks that distinct tasks with identical summaries retain separate entries.

## Milestone plans

Both Guide providers request a plain `Plan title:` and `Goal:` in the planning reply. The sidebar reads those lines before the checklist for a new plan and lets the user edit both fields before approval. This uses no separate model call or Effort Check request. A saved plan keeps its filename and heading.

Guide requests consecutive milestone titles such as `- [ ] M1 - Add tests` and `- [ ] M2 - Verify recovery`. The prefix is part of the title and counts towards its 300-character limit. Keep it when ticking the box, recording activity or copying the first pending title to **Next action**. Review evidence matches the full title. Existing unnumbered plans remain readable.

ProjectPlans owns the Markdown record under `docs/plans/` in one trusted local workspace. ProjectPlans archives finished records in `docs/plans/completed/` on final review or when listing plans. It resolves saved filenames in the active directory first, then the archive.

WorkflowStore saves the filename and content hash alongside workflow metadata. On activation it reads the goal, ordered checklist, notes and evidence through ProjectPlans. Markdown and workspace writes are separate. If a referenced document changed before the workspace write finished, the restart transition uses the current checklist to determine whether the plan is complete or paused. Loading does not write progress or start Work.

If the saved filename is missing in both directories, Open plan lets the user select and confirm a replacement for the paused workflow. Reconnection rechecks the conversation, original path and selected file hash before saving the link. Legacy inline plans migrate on confirmed Resume or task approval. Goal-only workflows retain their objective in workspace state. A fresh conversation can select a file and create a local proposal without restoring execution authority.

The document uses a title and five ordered second-level headings. Goal and Decisions and dependencies are editable text. Milestones is an ordered sequence of Markdown checkboxes with completed items first. Next action mirrors the first unchecked item or completion. Activity preserves prior entries and records Work results and Guide decisions. Reading is limited to 512 KiB per file. The store checks directory and file types, unsaved buffers and content hashes before replacing a file. A conflict pauses coordination. End and history clearing leave these files intact.

### Milestone review and continuation

The Work entry records the observation time and Git HEAD when available. HEAD at recording does not establish that the working tree was clean. A planned review receives the goal, current and next titles, counts, notes and up to 5,000 characters of recent activity as untrusted evidence. An ordinary positive review advances one outcome. Workspace reads during planned reviews return up to 80 lines with follow-up reads available under the usual permissions and limits. Resume receives the full checklist and validates a consecutive prefix with evidence and documentation for each item, stopping at the first outstanding milestone. Review each task is the default. Run until complete grants in-memory consent for one milestone plan. After a verified advance and a proposal, the coordinator saves progress and rechecks the linked sessions, model, workspace and plan. The next checklist title supplies the request and Guide instructions travel as background. The task journal records a new ID with no guidance approval. Work reuses the previous effort unless the user has enabled adaptive Work effort. Corrections and proposals without progress require review. Conversation switching and restart never restore live authority.

A reviewed task can move a saved plan to a fresh Work thread. The application offers this option only on a current linked proposal. It checks the workflow, prior task, plan hash, evidence and destination again at dispatch. The attachment includes bounded plan context. The workflow ID and completed run count span threads. The old conversation remains in history and the link changes after a successful reply.

An approved continuation can also carry a live `WorkBudget`. The coordinator samples each Work, assessment and Guide review record by its task, check or turn ID within the same usage session and workflow. It saves Work evidence before pausing for exhausted limits or unavailable measurements. The application selects effort from the next checklist title, previous verification, the current Work catalogue and the approved maximum. Only an observed clean pass permits an automatic decrease. If the request needs a decision or effort outside the approved range, the application pauses. A new approval starts a fresh budget. Budget state and automatic continuation permission are excluded from saved workflow state.

## Milestone commits

When the user opts in, WorkflowApplication opens a MilestoneGit session before creating a plan. MilestoneGit checks the trusted workspace, requires a clean repository root on a local branch and binds the live permission to its branch and HEAD. Each dispatch starts a fresh in-memory change set for the Work task ID and plan filename. CodexSession passes successful `fileChange` items directly to the task. Repeated item IDs cannot refresh the recorded contents. Command text, display labels and Guide replies confer no file permissions.

MilestoneGit uses the [pinned App Server patch format](https://github.com/openai/codex/blob/rust-v0.137.0/codex-rs/app-server-protocol/src/protocol/item_builders.rs). An addition requires an absent path and exact new contents. A deletion requires the previous contents. For an update, `patch-content.cjs` reverses the reported unified diff against the observed UTF-8 file, checking line positions, counts, context and inserted text. This reconstructs the complete previous file, including untouched lines. A move also requires a matching destination and an absent target. Only paths, modes and hashes are retained for verification.

Each successive patch must start from the preceding result for that path. Before staging, a literal `git ls-tree` lookup checks the first required versions against the authorised HEAD. Missing or malformed evidence, an unobserved intermediate version or a mismatch anywhere in the file invalidates the task’s commit permission. This includes unrelated edits made before the first completion or between two separate patches. Work and Guide can finish, but Conatus leaves the edits for inspection and stops automatic continuation.

The project plan module saves verified evidence before applying it to live progress. WorkflowCoordinator waits for the committing stage to be saved before requesting a commit. MilestoneGit rechecks the live session through the coordinator’s guard, the plan content hash against ProjectPlans and the mode against the active plan path at the authorised HEAD. A new plan requires Git mode `100644`. An archive destination must be new and inherits the active plan’s expected mode, including `100755` for an already executable plan. A mismatch stops the commit before staging without changing permissions.

MilestoneGit includes the old path’s deletion when archiving a tracked plan. It requires the complete set of Git changes to match, stages only literal paths, then compares the staged tree against the recorded paths, modes and blob IDs. Unexpected paths, staged edits, conflicts and content changes stop the commit.

Git runs without a shell. The pre-commit and message hooks run via `git hook run` with a private index built from the verified tree. A hook that changes that tree stops the commit. `git commit-tree` uses the verified tree, original parent, hook-reviewed message and configured signing preference. After rechecking the index, workspace and consent, `git update-ref` advances the authorised branch only if it still has the expected parent. The post-commit hook runs before the final clean-tree check. An interruption can leave staged changes or a commit to inspect. Conatus never resets user edits. The next Work run waits for success and a clean working tree. Pause and restart revoke permission. Resume never grants it.

If a commit fails with milestones outstanding, `afterReview()` pauses the workflow. If Guide has already verified the final milestone, the workflow keeps the complete stage and displays the Git error as its reason. The checklist records verified progress independently of Git history.

## Verification evidence

`src/usage/verification.cjs` derives structured evidence from saved Work activities and recognised lines in completed replies. Existing journals need no migration. The latest standalone result for each recognised command stays separate from reported test counts. An unresolved failure from either source takes precedence. Only a successful rerun of the same command clears an observed failure. Unrelated command failures remain in the audit totals.

The outcome is `failed`, `observed` for a recognised successful command, `reported` for a reported pass alone, or `unknown` without a conclusive result. These describe available evidence, not milestone acceptance. Unknown evidence can go to Guide for review. Automatic continuation and milestone commits stop before review on a recognised failure or missing Work exchange. Local Effort Check uses the structured report and command counts. Neither rule parses the summary rendered by `task-result.cjs`. Guide and model-based checkers still receive the bounded summary.

Review depth depends on observed checks and the scope of the recorded edits. Focused reviews retain up to 1,000 recent activity characters. Full reviews retain up to 5,000. A local check is eligible only with explicit live consent and authorised workspace access. It rechecks file contents after inference and accepts a supporting quotation only if present verbatim. It cannot set instructions or complete the plan. The regular Guide path handles uncertain evidence. No local review consent is persisted.

## Local usage and quality

The Usage dashboard and expanded usage settings share one metrics subscription. Opening Usage hides the conversation and composer without changing routes, interrupting streams or starting an assessment. Local calendar filters use the record end time. The default session filter uses the extension host session ID. Live output estimates stay separate from the provider totals.

The metrics service receives numeric usage, identifiers and classifications. Responses usage is aggregated over completed rounds. Codex cumulative thread totals are differenced within a continuously observed thread. A new thread starts at zero. Restoring an existing thread discards the baseline until a new total is observed. Missing or decreasing counters give unavailable usage. Cached input and reasoning output are subsets and are never added to the reported total.

Work usage includes the observed tool and file activity count, structured verification outcome and any bounded allocation decision. Guide usage records research calls and includes local review inference when the checker reports its tokens. Ollama brief and assessment usage comes from completed packets. Unknown usage remains separate from provider totals and from live token estimates.

Each sidebar Effort Check gets a fresh UUID (`checkId`). The numeric `requestId` restarts when the sidebar reloads. Model results and cancellations must match both identifiers. A Guide message, Work message or reviewed task carries the check ID only when it has a current recommendation. Usage matches that ID within the extension host session when the turn finishes. A linked correction can change the displayed recommendation without changing the check ID or selected effort. Automatic reviews retain their separate numeric IDs.

Explicit links, task origins and continuation IDs group workflow requests. Overlap is counted once using the earliest start and latest finish. A recovered task indicates that only the time to disconnect was measured. Acceptance is developer-rated. A linked correction adds a local advisory factor and can move the recommendation up one supported level towards High. Neither access errors nor command exit codes change recommendations independently.

See [Product evaluation](product-evaluation.md) for the reproducible comparison and outstanding live checks.

## Plan usage and comparisons

ChatGPT-backed milestone runs request `account/rateLimits/read` before dispatch and after Guide finishes. Only the weekly Codex window contributes to the display. Sample failure or timeout leaves the workflow running. Metrics attach the readings to individual requests and record completion after the plan save. The Workflows report uses the first Work reading and last Guide reading in each visible group. Shared allowance deltas cannot isolate concurrent devices.

The benchmark export matches saved Work and Guide timestamps against retained metadata and checks coverage before omitting the record identifiers. The portable script streams dedicated Work rollouts in chronological order, resetting cumulative counters at thread boundaries. It checks distinct response IDs against turn counters, recovers a compaction discrepancy when a recorded response accounts for it and isolates mirrored approval reviews. When response records are unavailable it uses the counter difference. The first Work thread determines the starting revision. The comparison requires matching starting revisions, objective hashes and Work models. It never dispatches a task or executes a plan.
