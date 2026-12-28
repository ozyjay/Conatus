# Effort Check UX

Effort Check helps users refine the purpose of a draft and decide what type and depth of work to ask of Codex. It can assess the draft after a pause in typing or when the user chooses **Check draft**.

## Conversation modes

New sidebars open in **Guide**. Switch between **Guide** (speech bubble) and **Work** (briefcase) in the composer below the message field. The switch changes the send destination immediately, keeps the draft, and invalidates previous advice. Guide supports ordinary conversation, planning, web search where available and authorised workspace reads. Work sends directly to the displayed Codex workspace and thread. The routing line identifies the provider.

Guide and Work turns appear in one timeline in send order. Each mode shows its live activity. Switching changes where the draft goes and leaves the timeline and reading position in place.

The expanded control shows effort, purpose, work, interaction and supporting factors. **Link next correction** adds a local hint for an explicitly unsuccessful result. It can move a suggestion one supported step towards High and leaves the selection untouched. Tool failures, connection errors and authentication issues alone never raise effort.

- **Guide** supports questions, brainstorming and drafting. Effort Check considers the intended answer and the reasoning needed to produce it.
- **Work** supports agent work in the open repository. Effort Check also considers the work needed to fulfil the request, such as tracing code, editing files or verifying a change.

In Work, the **Work behaviour** picker offers **Execute**, **Plan** and **Goal** when available from Codex. A Plan turn uses the selected model and effort to propose a plan. **Implement plan** starts execution in the same thread when the draft is empty. **Use plan for goal** fills an editable objective. Choose **Goal** with a text objective and send it to start native continuation. The composer shows the goal's status and provides pause and resume controls. Pause the goal before sending a regular Work reply to that thread. The objective is separate from any Conatus milestone automation.

Both modes share the compact disclosure and apply action. Effort Check considers completed conversation context and the active mode. An explicitly shared attachment stays with its destination. Selections over 100,000 characters warn about context limits. **Attach and continue** prepares context. Send submits the draft. Escape cancels the preview.

For a Work draft such as “What’s next to implement?”, Conatus can suggest **Guide** when the recent conversation available to Guide already names the next milestone or priority. This uses built-in rules on this device.

In **Settings → Automatic mode detection**, choose an installed Ollama model or Apple Foundation Models on a supported Mac. Model-based detection is off by default and has its own model selection. After a pause in typing, the local model checks the draft and excerpts from up to four completed turns. If the other mode fits, the composer chip says **Suggest Work** or **Suggest Guide**. Open it for the reason and choose **Switch to Work** or **Switch to Guide** to keep the draft and change its destination. Send uses the selected mode while a check is running. Detection pauses for drafts over 4,000 characters and drafts with images or handover context.

Mode advice takes precedence over model, effort and response length advice. When a mode check is in progress, Effort Check waits for the outcome. If a switch is suggested, choose **Check in Work** or **Check in Guide** to assess the draft in the current mode. With Effort Check set to **On demand**, **Switch and check** changes the destination and checks the draft there. With **Automatically** selected, switching schedules the check in the destination. Send continues to use the selected mode and effort.

Choose a **Brief provider**, **Brief model** and **Brief effort** independently of Guide, Codex and Effort Check. ChatGPT initially uses the Guide reply model. Ollama lists installed local completion models. Apple Foundation Models uses the on-device model on supported Macs. Effort starts at **Model default** and only offers supported overrides. Changing these settings cancels pending generation and keeps existing edits. Only the generate button sends the selection to the chosen provider.

**Finish and return to Guide** opens a review of a previously delegated Codex task and its follow-ups. Escape leaves the current mode and draft intact. **Attach and continue** returns to Guide with the approved context and focuses the draft. Sending remains a separate action.

Attaching, editing or removing context invalidates earlier advice. ChatGPT Effort Check receives the approved attachment separately from the draft and recent history. The disclosure names the source mode. For short follow-ups such as “Go ahead”, local rules can recognise a single specific task in an attached brief. They leave longer briefs and transcripts to model-based checks. The attachment never selects effort or initiates a send.

## Guide access

Enable **Workspace files** in a trusted local workspace to ask Guide to read or change files. Guide creates new files directly when asked. To also apply edits and move files to Trash without opening a diff, turn on **Settings → Guide → Automatic file changes**. The setting starts off, is saved for the current workspace and provider, and clears when you turn off **Workspace files**. Guide lists applied changes on the turn under **Workspace changes**, including changes that completed before a turn stopped.

Changing a research permission invalidates advice. Repository skills requires authorised workspace reads and separate permission for the current folder. Guide checks consider the request and available research. Checks never invoke research or execution tools. ChatGPT assessment prefers GPT-6.1 Terra at Medium, then GPT-6 Luna at Low.

## Composer

Paste PNG, JPEG or WebP images into the message field in Guide or Work. The draft can hold up to four images totalling 5 MiB. Preview or remove each image before sending. You can send images with or without text. Effort Check pauses while images are attached. Send uses the selected mode, model and effort.

Cona is the assistant in Conatus. The expanded Effort Check shows “Cona suggests GPT‑6.2 Sol · Medium” for an effort recommendation or “Cona has a question” for a clarification. The send destination and Guide access remain visible in the sidebar. The **Usage** icon stays beside **Settings** in the header, including while its report is open. Opening **Usage** keeps the current send destination, draft, effort and pending check. Press Escape or select **Usage** again to return to the conversation. Settings includes the active mode’s options, Effort Check, live usage display and local retention controls.

The collapsed control occupies one slot on the composer toolbar. **Recommendations** is the default under **Effort selection** and keeps the thinking effort dropdown hidden. Choose **Manual** to show it. The chip says **Suggest High**, **High fits**, or **Clarify goal**, depending on the assessment. Conatus restores the supported manual selection for Guide and for each Work model. Actual effort labels come from the active model. The Send button tooltip shows the current effort.

The Effort Check settings offer **Automatically** and **On demand**. Local rules default to **Automatically**. ChatGPT defaults to **On demand**, so the user chooses when to send the draft for assessment. Conatus remembers the timing choice for each separately. In **On demand**, the toolbar shows **Check draft** when the draft has text and replaces it with the result when ready.

Automatic checks wait for a pause after changes to the request. Changing capitalisation or adding extra spaces in ordinary prose keeps any pending check or result. Word changes, punctuation, line breaks and edits to code, filenames or quoted text can trigger a new check. Changes to the mode, relevant conversation context or check settings still refresh advice. Send uses the text as typed.

Under **On demand**, enable **Enter checks and applies advice** to review a text draft with Enter. A supported recommendation selects the model and effort for that draft and opens the review. A clarification opens as a question and keeps the current selection. Choose **Send** separately, or use Shift+Enter to add a line. The setting is off by default and applies in Guide and Work. **Check draft** still lets you review advice before choosing whether to apply it.

Model-based checks include excerpts from the last four completed turns in the active conversation. The result shows how many recent turns were used. Changing the checker, model or timing keeps the conversation context. Local rules can use a recent single-task reply for a short follow-up such as “proceed”. A newly completed turn in the shared conversation clears earlier advice and schedules another check in automatic mode.

Choose the **Codex task model** in **Settings** while in Work mode. **Automatic** shows the effective CLI model. A saved choice that is unavailable falls back to Automatic with a notice. Selecting Automatic explicitly clears that saved choice. The picker is locked during submission and while a task runs. Changes keep the conversation and draft, refresh the effort options and invalidate earlier advice.

Open **Settings** in Guide mode to choose **Web search**, **Workspace files**, the **Guide reply model** and **Response length**. Concise, Balanced (default) and Detailed guide Guide replies independently of the selected effort. Choose **Done** or press Escape to close Settings and return focus to its button. Settings changes apply as you make them. When ChatGPT assessment is enabled, choose the **Effort Check model** in Effort Check settings. The two pickers use the same account catalogue and save separate preferences. **Automatic** shows the effective checker and follows the built-in preference order. [Checker model and rubric](architecture.md#checker-model-and-recommendation-rubric) The Effort Check header displays the model selected for the next check. Changing it invalidates earlier suggestions and applies to draft assessment in both modes. The settings and result details show the model reported by ChatGPT for the completed check, including the requested model when it differs.

Effort Check starts with **Local rules**. Built-in rules run on this device and suggest thinking effort for the selected model and response length in Guide. In **Settings → Effort Check**, the heading names the active checker. Use ChatGPT for model-based checks, or choose Ollama or Apple Foundation Models for model-based checks on this device. Model checks consider the draft, recent turns and attachments and can compare eligible reply or task models. Choose **Use local rules** to switch back.

When you enable ChatGPT checks, **Automatic** selects a checker unless you have a saved choice. To run a comparison, choose **Settings → Effort Check → Compare models…**. Select at least two models and review the request count. Each model assesses eight built-in Guide and Work drafts using your ChatGPT plan. You can cancel from the progress notification.

Results rank matches to sample effort ranges and clarification decisions, then fewer errors and faster median responses. The picker identifies ties on matches and errors. Choose **Keep current setting** or press Escape to leave your preference as it is. Selecting a model saves it as a fixed checker. The test uses synthetic destinations, empty history and no workspace content. These scores measure assessment behaviour only.

In the **Guide reply model** picker, **Automatic** shows the first model listed for the connected ChatGPT account. Choose it to clear a saved model choice. If a saved model becomes unavailable, Guide shows the fallback and remembers the choice in case the model returns.

Choose **Refresh models** beside the Guide reply model to reload the connected account catalogue for Guide and ChatGPT Effort Check. Guide looks up supported efforts by model ID using the documented Responses API capabilities shipped with Conatus. In Work settings, **Refresh models** asks the connected Codex App Server for its latest catalogue and advertised effort levels. The server may use cached data. A refresh retains the saved preference and shows the effective fallback if that model has disappeared.

Opening the chip shows the purpose, work and reason for the recommendation. **Suggest model** appears when a model-backed check recommends a different model from the current destination’s catalogue. When Guide has multiple eligible models, the checker considers which model fits the draft before choosing effort. Every effort recommendation shows the Guide reply model or Work task model alongside the effort, including checks using local rules and recommendations for the current model. The disclosure identifies the checker and shows the current model when the recommendation differs. **Use GPT‑6.2 Sol · Medium** applies the pair to the draft. The disclosure works from the keyboard and closes with Escape.

The route shows a draft-specific model after it is applied. Settings offers **Use saved model and effort** to restore the usual choices. Send uses the committed selection even while a check is pending. If an applied pair becomes unavailable, the draft stays available for review.

In Guide, the disclosure also suggests **Concise**, **Balanced** or **Detailed** based on the answer the draft calls for. Choose **Use concise response length**, **Use balanced response length** or **Use detailed response length** to apply it to this draft. The length action is separate from applying model and effort advice. **Enter checks and applies advice** still applies model and effort. Use the length button to apply the suggested length. The Send tooltip shows an applied length. Editing the draft, changing the destination or sending successfully clears it. **Use saved response length** in Guide settings also clears it. Explicit length and format requests in the message take priority.

The Guide reply header shows the response length recorded at Send, alongside the model and thinking effort. **Continue** uses that recorded length for the rest of the reply.

If a missing decision materially changes the work, the disclosure asks one focused question and defers the recommendation. Empty drafts hide the chip. In automatic mode, a draft too early to assess also hides it.

After **Clarify goal**, answer the question in the draft to get fresh advice. In on-demand mode, select **Check draft** again. A check that compares models must return an explicit model and supported effort. Failed checks show a reason and offer **Check again** in either timing mode.

When an on-demand local rules check finds no supported suggestion, a visible message replaces the button. Editing the draft brings back **Check draft**. Send remains available with the selected effort.

**Choose Ollama model…** opens a picker for installed local models. Ollama checks use the same draft, history and attachment as ChatGPT checks. They start on demand and remember their timing separately. Switching providers or models clears pending advice. Conatus saves your local checker choice and Ollama model in your VS Code profile’s user settings on this machine. Choose **Use local rules** to return to built-in checks.

On supported Macs, **Use Apple Foundation Models** checks system availability before enabling on-device assessment. It starts on demand and remembers its own timing and provider choice. The helper uses the same context as other model checks, with local rules as a classification hint.

Model checks skip drafts over 32,000 characters. The composer explains the limit and keeps Send available. The Apple model can reach its context limit earlier. Shortening the draft allows another check. Local rules have no such limit.

Once the host accepts a message, the next draft uses the preferred model and effort. If the user has already started another draft, preserve its text and any new selection. Acceptance clears only the correction linked at Send. Linking a correction afterwards, even to the same task, keeps it for the next message. A rejected submission leaves the draft, selection and correction intact.

For debugging, choose **Conatus** in the VS Code **Output** panel. The log records check timing, mode, request IDs, model IDs, context counts and outcomes. Drafts, conversation text, account details and credentials stay out of the log.

## Examples

| Draft | Purpose and work | Advice |
| --- | --- | --- |
| Compare two ways to explain this concept to a beginner. | In Guide, compare the explanations and judge which fits the audience. | Recommend an effort based on the reasoning the comparison calls for. |
| Draft a short project update covering progress, blockers and next steps. | In Guide, turn the specified points into a concise update. | Lower effort can fit. Suggest Concise. |
| Explain how to configure a reverse proxy step by step with an example. | In Guide, explain the steps and show how they fit together. | Suggest Detailed, with effort based on the reasoning and verification the answer needs. |
| Help me write an email. | In Guide, identify the audience and intended outcome. | Ask what the email should accomplish and who will read it. |
| Rename the Retry button to Try again in the failed-job dialog. | Adjust a specified label and verify the copy. | Lower effort can fit. |
| Find out why queue jobs sometimes run twice after a worker restarts. | Trace restart and retry paths and test competing explanations. | Higher effort can fit. |
| Improve the queue worker. | Establish which outcome the user wants. | Ask whether to prioritise reliability, processing speed or simpler code. |

## Acceptance checks

Codex shows live task status below the task model, including waiting for a response, automatic retries, thinking, writing, tool activity and approval requests. Status clears when the task ends. Stop remains available during automatic retries.

Work questions and approvals open in the sidebar with their full details. Answer the question or choose an approval directly. **Allow for this session** appears alongside the one-time approval where supported. **More approval options** shows the exact rule if Codex proposes a persistent command or network approval.

Choose **Allow all for this task** on an eligible Work approval to automatically approve subsequent command and file-change requests in that turn. Network access, extra permissions and questions still prompt separately. The Work status shows when the option is active. It expires when the turn ends or you stop it.

In Work settings, **Work actions** can be grouped above the response, shown inline between progress updates, or hidden in the transcript. Older turns with no recorded action order use the grouped display when inline is selected.

**Live usage → Graph** shows the last 30 seconds in Guide and Work. The input and output tracks have separate scales. Dashed lines show cached input and reasoning within their respective tracks. The dotted line estimates visible reply tokens. The lower track marks observed Guide research calls and Work actions. A band shows sampled Work activity in progress. The total and breakdown update as the provider reports usage and stay visible briefly after the turn ends. If Work lacks a turn baseline, the graph labels its available counts as **Thread tokens**.

- With a narrow VS Code sidebar, the closed chip shares the composer toolbar with the Send control and the effort selector when visible. Purpose and work are visible on demand.
- The selected mode is highlighted and determines where Send goes. Guide sends a conversational request. Work sends a workspace agent request. A running session adds a dot to its mode icon and includes “running” in the control’s accessible name.
- A changed draft, mode, model or completed conversation history makes older advice ineligible for application. Empty drafts hide the chip.
- Applying advice updates the effort selector. Keeping the current selection or sending while advice is pending are both valid.
- Use the same rubric in both modes. A clear task gets the lowest suitable effort supported by the selected reply or task model, with a brief rationale. If its supported levels are unknown, show no effort recommendation. Material ambiguity gets one useful question.
- The chip, details and apply action work with the keyboard. Test light, dark and high-contrast themes.
