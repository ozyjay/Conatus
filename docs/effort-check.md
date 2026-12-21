# Effort Check UX

Effort Check helps users refine the purpose of a draft and decide what type and depth of work to ask of Codex. It can assess the draft after a pause in typing or when the user chooses **Check draft**.

## Conversation modes

New sidebars open in **Guide**. The **Guide | Work** picker changes routes immediately, keeps the draft, and invalidates previous advice. Guide supports ordinary conversation, planning, web search where available and authorised workspace reads. Work sends directly to the displayed Codex workspace and thread. The routing line identifies the provider.

Both tabs show live activity independently. **Split view** keeps both conversations visible with one composer. Selecting **Switch here** follows the same routing and assessment rules as selecting a tab. Viewing both conversations does not share their content.

The expanded control shows effort, purpose, work, interaction and supporting factors. **Link next correction** adds a local hint for an explicitly unsuccessful result. It can move a suggestion one supported step towards High and leaves the selection untouched. Tool failures, connection errors and authentication issues alone never raise effort.

- **Guide** supports questions, brainstorming and drafting. Effort Check considers the intended answer and the reasoning needed to produce it.
- **Work** supports agent work in the open repository. Effort Check also considers the work needed to fulfil the request, such as tracing code, editing files or verifying a change.

Both modes share the compact disclosure and apply action. Switching leaves history separate and keeps a pending attachment with its destination. **Bring context from Guide** and **Bring context from Work** open the [handover preview](architecture.md#linked-conversations) in the destination. Review original exchanges, select a subset or edit a free-form or structured brief. Selections over 100,000 characters warn about context limits. **Attach and continue** prepares context. Sending is separate. Escape cancels review.

Choose a **Brief provider**, **Brief model** and **Brief effort** independently of Guide, Codex and Effort Check. ChatGPT initially uses the Guide reply model. Ollama lists installed local completion models. Apple Foundation Models uses the on-device model on supported Macs. Effort starts at **Model default** and only offers supported overrides. Changing these settings cancels pending generation and keeps existing edits. Only the generate button sends the selection to the chosen provider.

**Finish and return to Guide** opens a review of the completed Codex task and follow-ups up to the next delegated task. Escape leaves the current mode and draft intact. **Attach and continue** returns to Guide with the approved context and focuses the draft. Sending remains a separate action.

Attaching, editing or removing context invalidates earlier advice. ChatGPT Effort Check receives the approved attachment separately from the draft and recent history. The disclosure names the source mode. For short follow-ups such as “Go ahead”, local rules can recognise a single specific task in an attached brief. They leave longer briefs and transcripts to model-based checks. The attachment never selects effort or initiates a send.

## Guide access and task review

Changing a research permission invalidates advice. Repository skills requires authorised workspace reads and separate permission for the current folder. Guide checks consider available research and task preparation. Checks never invoke research or execution tools. A task preview starts a separate Codex check under the configured trigger and selected task model. The user can apply a supported suggestion, choose another effort or run while checking. The preview leaves the Guide effort and next draft alone. ChatGPT assessment prefers Luna at Low when the account lists it and no other checker was selected.

**Review task →** is visible under eligible replies, including conversational follow-ups. The single dialog defaults to the linked thread or a new one. The proposal is editable and the originating user request is background. Changing context or destination preserves edits, invalidates advice and requires a fresh validated preview.

### Supervised automation

**Automate** requires sharing the result and confirming a goal and Guide effort. With **Review each task** (the default), **Run in Codex** approves one task. When it finishes, Guide can review with existing research permissions. It proposes one next action, asks for input or reports completion. Pause cancels automatic coordination independently of execution. Resume after a restart requires fresh consent.

For a milestone plan, **Run until complete** also authorises the remaining checklist in order. The Work model stays fixed. Subsequent runs keep the approved effort unless the user selects **Adapt later Work effort**. Local rules use the approved milestone title and supported levels. The first run and composer stay unchanged. Selecting this option ticks the local commit checkbox. You can clear it before starting. Guide must verify progress before Work continues. When commits are enabled, Conatus commits the verified Work patches and plan locally before starting the next step. Corrections require review. Pausing or restarting clears this choice. The composer draft and selected effort stay independent.

The status in both modes names the active stage and shows milestone progress when available. While Guide prepares or performs an automatic review, a non-empty Work draft shows an interruption warning. Typing and switching modes leave the review running. Sending remains available.

The optional adaptive policy authorises the selected Effort Check provider to assess each automatic review independently. A supported recommendation applies to that review alone. Unavailable advice uses the confirmed fallback, labelled in the timeline. A question pauses the review. Manual sends and reviewed Work tasks keep their independent effort and trigger settings.

### Plan context

**Plans** lists saved Markdown plans with at least one unchecked milestone. **Continue in Guide** offers the next unchecked title as an editable proposal. The task review and Resume dialogs show the current step, with the full checklist and evidence available through **Open plan**. Selecting a plan leaves the composer draft and effort unchanged.

**Milestones** accepts an optional ordered list of verifiable outcomes and notes for Guide. Reviewed Work and its task assessment include the first outstanding milestone. Automatic review checks use that milestone with the goal, instructions and result. Guide reviews evidence and documentation impact before advancing. On Resume, Guide can verify several consecutive milestones in one review. A correction or blocker keeps the first outstanding milestone open. Approval uses the updated first outstanding milestone. Optional direct Work summaries go to Guide for that review only.

When the plan is awaiting approval and no context is attached, an explicit next-step phrase such as “Continue with the next step” shows the milestone above the draft. Effort Check assesses that outcome and Send includes it with the phrase. Changing the effective milestone invalidates pending advice and leaves selected effort alone. **Use next step** fills only an empty draft. Neither action starts Work automatically.

## Composer

Cona is the assistant in Conatus. The expanded Effort Check shows “Cona suggests Medium” for a Medium recommendation or “Cona has a question” for a clarification. The send destination and Guide access remain visible in the sidebar. Opening **Usage** keeps the current send destination, draft, effort and pending check. Escape or selecting the current mode returns to the conversation. Choosing the other mode still invalidates stale advice. Settings includes the active mode’s options, Effort Check, live usage display and local retention controls.

The collapsed control occupies one slot on the composer toolbar. **Recommendations** is the default under **Effort selection** and keeps the thinking effort dropdown hidden. Choose **Manual** to show it. The chip says **Suggest High**, **High fits**, or **Clarify goal**, depending on the assessment. Actual effort labels come from the active model. The Send button tooltip shows the current effort.

The Effort Check settings offer **Automatically** and **On demand**. Local rules default to **Automatically**. ChatGPT defaults to **On demand**, so the user chooses when to send the draft for assessment. Conatus remembers the timing choice for each separately. In **On demand**, the toolbar shows **Check draft** when the draft has text and replaces it with the result when ready.

ChatGPT checks include excerpts from the last four completed turns in the active conversation. This gives short follow-ups such as “go ahead” enough context to assess the work already discussed. The result shows how many recent turns were used. A newly completed turn clears earlier advice and schedules another check in automatic mode.

Choose the **Codex task model** in **Settings** while in Work mode. **Automatic** shows the effective CLI model. A saved choice that is unavailable falls back to Automatic with a notice. Selecting Automatic explicitly clears that saved choice. The picker is locked during submission and while a task runs. Changes keep the conversation and draft, refresh the effort options and invalidate earlier advice.

Open **Settings** in Guide mode to choose **Web search**, **Workspace files**, the **Guide reply model** and **Response length**. Concise, Balanced (default) and Detailed guide Guide replies independently of the selected effort. Choose **Done** or press Escape to close Settings and return focus to its button. Settings changes apply as you make them. When ChatGPT assessment is enabled, choose the **Effort Check model** in Effort Check settings. The two pickers use the same account catalogue and save separate preferences. In the current build, **Automatic** prefers a mini model when one is available. The planned starting point for ChatGPT-backed checks is **GPT-6 Luna at Low**, independent of the effort recommended for the reply or task. [Checker model and rubric](architecture.md#checker-model-and-recommendation-rubric) The Effort Check header displays the model selected for the next check. Changing it invalidates earlier suggestions and applies to draft assessment in both modes. The settings and result details show the model reported by ChatGPT for the completed check, including the requested model when it differs.

Opening the chip shows the purpose, work and reason for the recommendation. Model-backed checks can suggest a different model from the current destination’s catalogue. **Use GPT‑6.2 Sol · Medium** applies both choices to the draft. **Use High** applies effort advice for the current model. Local rules continue to recommend effort alone. The disclosure works from the keyboard and closes with Escape.

The route shows a draft-specific model after it is applied. Settings offers **Use saved model and effort** to restore the usual choices. A reviewed Work task shows its own selection and offers **Use original model and effort**. Send and **Run in Codex** use the committed selection even while a check is pending. If an applied pair becomes unavailable, the draft stays available for review.

If a missing decision materially changes the work, the disclosure asks one focused question and defers the recommendation. Empty drafts hide the chip. In automatic mode, a draft too early to assess also hides it.

After **Clarify goal**, edit the draft to discard the previous question. In on-demand mode, select **Check draft** again. Failed checks show a reason and offer **Check again** in either timing mode.

When an on-demand local rules check finds no supported suggestion, a visible message replaces the button. Editing the draft brings back **Check draft**. Send remains available with the selected effort.

**Choose Ollama model…** opens a picker for installed local models. Ollama checks use the same draft, history and attachment as ChatGPT checks. They start on demand and remember their timing separately. Switching providers or models clears pending advice. Each new window starts with rules.

On supported Macs, **Use Apple Foundation Models** checks system availability before enabling on-device assessment. It starts on demand and remembers its own timing. The helper uses the same context as other model checks, with local rules as a classification hint.

Model checks skip drafts over 32,000 characters. The composer explains the limit and keeps Send available. The Apple model can reach its context limit earlier. Shortening the draft allows another check. Local rules have no such limit.

Once the host accepts a message, the next draft uses the preferred model and effort. If the user has already started another draft, preserve its text and any new selection. Acceptance clears only the correction linked at Send. Linking a correction afterwards, even to the same task, keeps it for the next message. A rejected submission leaves the draft, selection and correction intact.

For debugging, choose **Conatus** in the VS Code **Output** panel. The log records check timing, mode, request IDs, model IDs, context counts and outcomes. Drafts, conversation text, account details and credentials stay out of the log.

## Examples

| Draft | Purpose and work | Advice |
| --- | --- | --- |
| Compare two ways to explain this concept to a beginner. | In Guide, compare the explanations and judge which fits the audience. | Recommend an effort based on the reasoning the comparison calls for. |
| Draft a short project update covering progress, blockers and next steps. | In Guide, turn the specified points into a concise update. | Lower effort can fit. |
| Help me write an email. | In Guide, identify the audience and intended outcome. | Ask what the email should accomplish and who will read it. |
| Rename the Retry button to Try again in the failed-job dialog. | Adjust a specified label and verify the copy. | Lower effort can fit. |
| Find out why queue jobs sometimes run twice after a worker restarts. | Trace restart and retry paths and test competing explanations. | Higher effort can fit. |
| Improve the queue worker. | Establish which outcome the user wants. | Ask whether to prioritise reliability, processing speed or simpler code. |

## Acceptance checks

Codex shows live task status below the task model, including waiting for a response, automatic retries, thinking, writing, tool activity and approval requests. Status clears when the task ends. Stop remains available during automatic retries.

- With a narrow VS Code sidebar, the closed chip shares the composer toolbar with the Send control and the effort selector when visible. Purpose and work are visible on demand.
- The active mode is visible and determines where Send goes. Guide sends a conversational request. Work sends a workspace agent request.
- A changed draft, mode, model or completed conversation history makes older advice ineligible for application. Empty drafts hide the chip.
- Applying advice updates the effort selector. Keeping the current selection or sending while advice is pending are both valid.
- Use the same rubric in both modes. A clear task gets the lowest suitable effort supported by the selected reply or task model, with a brief rationale. If its supported levels are unknown, show no effort recommendation. Material ambiguity gets one useful question.
- The chip, details and apply action work with the keyboard. Test light, dark and high-contrast themes.
