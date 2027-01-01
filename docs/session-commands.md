# Conversation commands

Use Ctrl+G to open the command menu. In a conversation, type a slash command directly or use `/help`
to search. The entries below keep a separate history and draft for each conversation.

| Task | Entry |
| --- | --- |
| [Read the offline guide](usage.md#find-or-correct-a-command) | `/guide` |
| [Switch conversations](#navigate-conversations) | `/resume`, Shift+Up, Shift+Down, Ctrl+G then S |
| [Name, inspect or branch a conversation](#work-with-history) | `/name`, `/session`, `/fork`, `/clone`, `/copy` |
| [Understand preparation and interruption](#follow-a-request) | Activity row and Escape |
| [Inspect original requests](#review-a-retained-request) | `/inputs` |
| [Run a shell command](#run-a-shell-command) | `!command`, `!!command` |
| [Find assigned work](#follow-delegated-work) | [Work recovery](work-recovery.md) and `/work` |
| Inspect a managed change | [Managed changes](managed-changes.md) and `/result` |

## Navigate conversations

`/resume` opens Gitjig's existing conversation navigator. Select a conversation or press Escape to
cancel. `/resume CONVERSATION-ID` selects an exact accessible conversation. This switches the view;
it does not retry pending work, restore an archived conversation or change its model. Cancellation
keeps the command draft. A successful switch clears only that unchanged source command and preserves
the destination draft.

If the destination history is unavailable, the conversation opens with a diagnostic in its own pane.
F2 uses the same navigator.

The conversation navigator updates while it is open. New child conversations can appear in your
current search. If the selected conversation leaves the list, choose a new one before pressing
Enter.

Ctrl+G then S selects a second conversation or closes the split. Side-by-side panes require at least
100 terminal columns. At a narrower width, the second conversation remains selected for the split;
Ctrl+G then W switches the input pane. Widening the terminal restores both panes. Each pane keeps
the message and position you were reading as the split opens, closes or changes width.

Starting Gitjig again without an explicit target reopens the saved pair when both conversations are
available. The last input conversation starts on the left. You can edit the draft while the terminal
loads retained conversation history on startup, after switching conversations, or after opening a
split. Archiving or deleting the input conversation in a split leaves the other pane open with its
draft.

Use your configured command key in place of Ctrl+G. The lifecycle menu (Ctrl+G then L) identifies
archived conversations by name and full ID so you can restore the intended conversation even when
names match.

## Work with history

`/name TEXT` saves an application display name. `/name` opens a text field; cancellation keeps the
current name. `/name --reset` removes the explicit name and restores the derived label. Names
contain 1..120 UTF-16 code units and no control characters. A governed conversation's actual
role/purpose stays visible before its user label. Naming does not rename the native session file or
change work, authority, history or pending obligations.

`/session` shows the current conversation's identity, display name, role, state, project, parent,
native session identity and public model choice. Verified native history supplies message counts,
recorded tokens and recorded cost, including after restart. Totals cover the whole native file,
including abandoned branches, compaction/summary usage and copied fork context.

They do not represent new conversation spend or billing. Missing or invalid usage is unavailable.
Current context is unavailable without a live measurement; a live Pi session supplies its own
context estimate. The command does not display credentials, private recipes or history paths. Escape
closes it without clearing the command draft.

The picker also shows bounded recent captured-input records and their separate handling/comparison
states; see [Project file context](file-context.md).

`/fork` opens Pi's history tree. Use the arrow keys to select a context point, then press Enter to
create and open a new conversation. Escape cancels and keeps the command draft. Browsing and
selection leave the source history unchanged. The source must have verified native history. If its
history or model changes while the selector is open, reopen the command.

`/clone` creates and opens a conversation with the current context and desired model choice. It also
works for an empty conversation with no model selected. Each destination has its own draft and
native identity. Forks and clones retain the original task references, shared allowances, delegation
limits and pending governed obligations. Wait for active producers and cleanup to settle before
copying their context.

A successful command clears only its unchanged source command; newer and sibling drafts stay intact.
If creation succeeds but opening fails, the diagnostic gives the new ID for `/resume`. Inspect that
ID before manually repeating the creation command.

`/copy` copies the current branch's last assistant text, following Pi's text convention. It ignores
thinking and tool arguments, trims surrounding whitespace and skips an empty aborted assistant
message. If the latest remaining assistant message has no text, it reports unavailable rather than
copying an older answer.

Missing history, changed history scope, text over 1 MiB or a failed clipboard write produces an error
and keeps the command draft. This command uses the conversation where it was invoked, even if
another view gains focus while history is read. Mouse selection copy remains separate.

These commands do not check out Git or create procedure standing. See
[current capabilities and limits](capabilities.md). Generic positional prompts, stdin/print aliases,
arbitrary plugins, prompt-template expansion and Pi RPC/JSONL compatibility are not provided; see
[Usage](usage.md#noninteractive-input-limits).

### Run a shell command

In an idle project conversation, enter `!pwd` to run a command in the isolated project copy.
The command and its output can appear in later model context. Use `!!pwd` to exclude that entry
from model context. Both forms leave local records, so keep secrets out of commands and output.

Send a first message in the selected project before using the shell, including after switching
projects. For a standalone check, use [`/local`](local-development.md).

If a shell command or history action stays pending before it obtains a run, repeat the exact
action after fixing the reported issue or withdraw it in `/inputs`. After an unexpected exit,
withdrawal is available when gitjig can verify that the action never started. Earlier attempts
stay recorded. If delivery is uncertain, inspect the original work before doing anything else.
Requests recorded as shell actions have no model retry. For older requests shown as plain text,
check the original text before choosing Retry.

### Models after restart

Application conversations and assigned work use saved target model choices. A newly assigned child
inherits the parent's desired choice; a target that already has a model keeps its own choice.
Governed work captures that target choice as its baseline. Later default changes do not retarget
that work or old execution records.

A waiting application conversation can resolve its saved model after restart. Automatic continuation
requires complete dependency results and validated native history. Explicit resume can also account
for unavailable dependency outcomes; an unavailable outcome is not success. Missing model, runtime,
native history or cleanup leaves the waiting authorization available for repair.

Work that used an explicit external profile requires its matching profile after restart. New owner
input takes precedence over an older in-flight continuation.

## Inspect requests and goals

`/inputs` shows pending requests and their delivery status, including requests whose startup failed
before model history was created. Select a request to read the original text, the recorded
diagnostic and the available next step in your UI language. If an unstarted request needs its first
model, choose one from the request review. Your draft and earlier request stay unsent. Open the
request again to retry it.

In a shell, `gitjig conversation inputs --conversation ID` lists pending requests in order.
Check the original `text`, `inputId` and delivery `state` before choosing a request. An empty
list means there are no pending requests. Inspection leaves the queue unchanged.

When you change projects and queue several messages before the first reply, `workId` can still
identify the work that was selected when you wrote them. After the first reply creates work for
the new project, `replyWorkId` identifies where the next message will go. The terminal shows that
work in the request review. Sending uses its remaining allowance and the files you submitted.

If a delegated task finishes while one of your messages is still queued, the conversation may
wait for your choice. Open `/inputs` and review your latest unsent message. **Send message and
end wait** sends it in the current conversation using one available attempt. This replaces the
automatic reply about the task. The delegated result remains in `/result --delegated`.
Going back keeps the message, the wait and your draft in place.

Retry or withdraw is available for an undispatched request or a cleanly interrupted request that was
requeued. Retrying can send the original text again with retained history and uses the original work
and remaining allowance. Withdrawal keeps the text, attempts and earlier activity on record. When
earlier work blocks recovery, open it from the request.

An unexpected exit can offer **Continue original request** for a first request proven to have
stopped before model dispatch. This uses the original input, work and one remaining attempt, with
the original model, runtime and project capture verified before dispatch. If that request’s
execution allowance is exhausted, open **Review original execution allowance**.

After confirming an extension, return to the original request and select **Continue original
request** separately. Updating project protection leaves requests from the earlier policy held. The
original request review identifies the policy update and opens the original work. Project
continuation requires the same active runtime. If it differs, open runtime setup from the original
request to apply the original settings.

Continuing also checks the original model and account configuration before reserving a new attempt.
Project continuation can be attempted once. If the project files differ from the original capture,
the attempt stops before the model sees the request. Use **Review the original interrupted request**
in readiness to see what changed and inspect the original work.

Uncertain delivery or an interrupted successor stays pending for reconciliation. `/ready` directs
pending requests here before recommending a new project task.

After gitjig accepts a send, the line above the editor shows a preview of what you sent while the
request still awaits native delivery. The adjacent status describes the current preparation or
response stage. Use `/inputs` to inspect the full original retained message. Once native history
records the message, it appears in the transcript.

`/goal` creates, inspects and controls a persistent objective with bounded continuation and
independent completion review. Use `/goal create`, then `/goal start`; navigation stays available
during execution. See [Goals](goals.md) for pause, resume, criteria changes and separate work
budgets.

## Follow a request

### Understand the activity row

The row above the editor shows request preparation, queued input, response activity and cleanup,
with elapsed time during work. For a project request, the time carries through checking the project
folder, model, and request or file references. If setup is needed, the draft returns to the editor
for you to send separately.

When space is tight, the heading and activity row may use shorter wording for the same stage, such
as **Request queued** or **In execution queue**. The stage and available Esc shortcut take priority
over the optional time since the last output. After an interruption or cancellation finishes, the
activity row points to /inputs if requests remain for review.

Reopening the conversation still shows the interruption when gitjig can verify the current settled
run and its original retained request. On terminals that report held-key repeats, press the
confirmation key separately for each review step. Held direction keys still move through choices.
During a live response, an additional input shows its own preparation stage.

After the request is received, Escape requests a stop while gitjig finishes checking what happened
to the send. The terminal confirms retention for a still-queued request or points to the
conversation and /inputs to check delivery. If the shortcut says **Esc cancels this send**, Escape
cancels the additional input’s preparation and the original response can continue.

Before admission, look for **Checking selected model** or **Checking request and file references**.
Escape cancels the current preparation. After a pre-receipt cancellation settles, the conversation
shows a short preview under **Not received**, including after restart. The editor shows the current
draft separately. The next accepted request removes the preview.

If a suggestion list is open, the footer shows its configured close key first. Escape also cancels a
suggestion lookup that is still loading. If you edit before a suggestion can be confirmed, the
previous list cannot replace your new text. Press the submit key again to use the retained draft.

When a legacy terminal combines a rapid Escape and Enter into Alt+Enter, use the displayed close key
and press the submit key separately.

### From saved request to model dispatch

**Request received** confirms the input was saved. You may see this before gitjig starts the
request. A delivery check appears for additional input when the live session can receive it. Once
gitjig accepts the request, **Request received · waiting to start** means gitjig has accepted the
input and has yet to put the run in the execution queue. **Waiting for execution capacity** means
the run is in that queue.

**Starting request** means capacity has been granted and local startup is underway. **Preparing
execution environment** includes checks after the snapshot is read and before the environment is
created. Open `/ready` to see the current preparation stage and return to the conversation. This
also applies when you retry a specific request from /inputs.

While the Esc hint is visible, you can stop that attempt and keep the queued request. You can draft
the next message while the request is waiting for execution to start. Once execution starts, Enter
queues additional input and Alt+Enter queues a follow-up. The shortcut changes when the queue is
available. The live-input shortcut appears when the running session has received the original input.

During cleanup and **Finalizing response**, either submit key keeps your next request for review
through `/inputs`. It stays there until you review it, even if the previous response finishes while
gitjig is checking the new input.

**Preparing request for model** covers local preparation after a session is allocated. **Waiting for
model response** starts at the local dispatch commitment. Native output distinguishes thinking,
response text, tool execution and retries. The conversation heading shows the same current response
stage as the activity row.

The conversation picker updates that stage while you browse, so you can see what another
conversation is doing before switching. It can show a response in progress alongside a recovery
warning about related conversations. In the conversation pane, you can still see your response
result near the editor while the related conversation’s recovery warning remains visible.

When you reopen a conversation, **Last response completed** identifies its recorded response. Your
saved draft stays in the editor and the current send or recovery guidance stays available. Its
search and relationship guidance use the current conversation’s interface language. Search by the
stored name, project or conversation ID. Model stages have no default overall time limit.

The response status changes when the provider starts a reasoning, text or tool-call block, even
before a fragment arrives. A “No new output” duration starts when model dispatch or native output is
observed. The overall elapsed time still includes local preparation. Silence does not prove that the
provider is healthy or has failed.

Hosted Claude Code sessions also show provider-reported retries and usage limits while they occur. A
reported reset time is information from the provider, not confirmation that a request can resume.
These notices clear on a new response or when the original execution settles; they do not change its
retry policy or task standing.

A newly delivered request with captured files shows your original text and a captured-file count in
the conversation. Use `/session` for file reference and capture details. If you retried an original
request, this view shows the file comparison for each retained attempt that it lists. Older entries
can display the full saved model input.

### Interrupt or leave the conversation

Additional input uses the current response's session. If that response finishes before the input can
be delivered, gitjig keeps the input for review through `/inputs`. It does not start a separate
response automatically. If another response has already started while the input is being checked,
the refused input stays in your draft. A fresh request still uses the conversation's selected model
and required runtime.

Escape interrupts the current response. If you interrupt during startup after admission, the heading
shows **Stopping request** while the original startup settles. Pending sent requests remain
available through `/inputs`.

To leave and keep an unsent request, press Ctrl+G then Q. Use your configured command key in place
of Ctrl+G. Gitjig saves the draft and waits for owned work to settle before closing. Ctrl+D leaves
only when the editor is empty. Ctrl+C keeps its copy role and, in an empty editor, shows these leave
keys. `/quit` is also available as a command.

## Review a retained request

If an earlier retained request blocks a new draft, the editor shows the submit key that opens its
review. If gitjig cannot read the retained requests, choose **Refresh retained requests** to check
again or **Back** to return to your draft. The current draft and the earlier requests stay in place.
The new draft stays in the editor while you review the earlier request.

After withdrawing the last retained request, the terminal confirms the withdrawal and that the new
draft remains unsent. Select a request to see its recorded delivery details and exact text. **Queued
request · delivery needs attention** identifies the request with a recorded routing error. The pane
points to /inputs for a recorded delivery issue after reopening.

The review shows the recorded reason first and keeps a distinct earlier run diagnostic below the
request. Escape returns to the list. Use **Next page of the original request** for a longer review,
then **Open recovery actions** when an action is available. If local preparation failed before the
session received the prompt, review the original and use the offered retry after correcting the
reported cause.

The retry uses the original request and spent attempts stay recorded. If the original work has used
its execution allowance, open **Review original execution allowance** from that request. Leaving the
allowance review returns to the same request and draft. Choose Retry separately after extending the
allowance. For an affected older request, the review can identify an unused session reference.

The offered retry or withdrawal clears that reference and keeps the original execution records.

A completed response is separate from task completion. After an unexpected process exit, **Delivery
needs reconciliation** in `/inputs` means the original request has a native attempt or may have
reached the session. Open the original work for its retained details. Closing the work menu returns
to the same request or its list of blocking work while the request is current.

Press Back from the blocking-work choices to read the request again. Back or Escape in the ordinary
request action menu also returns to the same request details. The input stays held while delivery
needs reconciliation. When the first request was recorded before model dispatch and gitjig can
verify its original session entry, the conversation can show that request with a read-only preview
label.

Opening the preview leaves the delivery hold in place. When that first request also qualifies to
continue, open `/inputs`, review the original request, and choose **Continue original request**.
Continuing uses one attempt from the original work’s remaining allowance and keeps its previous
session on record. It requires the original model and runtime and unchanged captured project
contents.

If the new attempt fails before model dispatch or its delivery becomes uncertain, the request stays
held for inspection.

## Follow delegated work

The parent pane shows **Related work in progress** near the editor while an assigned child works in
the background. When the parent is waiting for the child, its activity line distinguishes a decision
on the plan, a proposal for an isolated fault control, and the substantive review. You can keep
typing in the parent or open the child to see its current step. An explicit result wait shows what
the parent is waiting for.

The conversation picker leads with related work activity when the main conversation is idle but its
children are running. A wait on several assignments summarizes active work, returned results,
stopped work and waits whose activity is not yet verified. Returned results do not imply successful
completion.

Open `/result --delegated` to inspect a retained investigation failure, its cause when verified, the
original evidence and available next steps. Opening details preserves your draft and starts no work.
A cleanly settled host deadline can return a failure to the original waiting parent once; it does
not retry the investigation. Historical interruptions without a recorded stopping cause remain
uncertain.

This failure view offers no same-task replay: direct investigation or an explicitly requested new
task are alternatives, and a new task is separate from recovery of the old result.

When several investigations finish, successful results do not hide a stopped investigation's
diagnostic. A failure below another delegated conversation can appear in the main conversation with
its assigning conversation and an inspection route. A named stopped investigation is separate from
any sibling still working. Opening these details sends no prompt and does not retry the task.

If its original automatic continuation is unavailable, inspect the retained blocker and original
conversation; a new task remains a separate owner decision.

### Read a delivered result

When a delegated effect publishes a result, the open parent pane updates its result notification
count. This also applies when gitjig recovers a retained effect result. Open `/notifications` to
inspect the exact result notice.

When a delegated change publishes a result, the open parent pane updates automatically. It shows the
recorded outcome, including a blocked result, separately from the assistant's explanation. “Isolated
candidate retained” means a change snapshot is saved; it does not mean your original project files
were updated. The formal check count covers checks recorded by gitjig and does not describe manual
experiments.

Use the command picker (Ctrl+G then /) to run `/result --delegated` while keeping your draft. This
opens the recorded delegated results for the current conversation, including after acknowledging a
notice or reopening the app. `/result` and Ctrl+G then R give priority to the current linked managed
result. The picker shows a short excerpt of each task’s original assigned instructions beside its
assignment and outcome.

In a blocked result, the exact assignment ID and continuation hint identify where to send a
follow-up. **Inspect original** opens the child task’s work menu while the parent remains selected.
Press Esc to return to the same result at the previous scroll position, again to return to the
result list with that publication selected if it is still the same, and once more to return to your
draft.

If the publication changed, Back is selected. If the explicit delegated result list is empty, choose
Back to return to your draft. If a recorded provider usage limit stopped the work, the result shows
the reset time the provider reported, when available, and links to the original work. **Browse
retained changes** opens the broader registry.

If the delegated result list cannot be read, the pane still shows your draft, and the result picker
offers Back and **Browse retained changes**. You can also use the displayed `/work WORK_ID` command
to inspect the child task. Short views keep the recorded outcome and inspection command visible. If
the exact command is too wide, `/work` opens the existing work registry instead.

These are historical observations; current continuation and publication eligibility are checked
separately. If records cannot be verified, the pane says so rather than treating them as absent
work.

### Inspect a stopped result

The parent conversation shows recorded blocked or unconfirmed governed results, including provider
usage-limit rejections, and confirmed local model-request stops. When gitjig can identify one
original stop, press **Ctrl+G then Enter** (or use your displayed keys) to open its recorded
recovery review. Choose **Inspect original** or **Open result actions**, as displayed.

If the shortcut says **Review delegated results**, use it to choose the assignment from the scoped
list. The same list is available with `/result --delegated`. The list can also explain a stopped
task that the parent was waiting on when its original result is unavailable. Where the original work
can be verified, open it from that review. Opening either view keeps your draft and starts no work.

The parent can also see a bounded set of typed descendant stops through verified original
assignments in the same delegation. These include local request limits, recorded provider
usage-limit stops, and governed blocked or unconfirmed outcomes. This summary can appear once the
assigning runs have reached the recorded admission boundary.

For a nested stop, choose **Open result actions**, then **Open original coordinator** when
available. This opens the conversation that assigned the stopped work and preserves both drafts. Use
the displayed **Return to the originating conversation** shortcut to come back. The visit requires
no model and leaves messages and work untouched. If gitjig cannot still verify the visit, use
**Inspect original** to review the recorded work.

A blocked governed result shows current work guidance alongside the original outcome. When the
original work can be assessed, its guidance can identify a missing account for the original role or
an inactive execution runtime. Complete the named setup and return to the same parent conversation.
For a provider usage limit, check the original account before resuming. The displayed reset is what
the provider reported for that attempt.

When the result offers a setup action, use **Open result actions** to review the runtime from the
same parent conversation. After applying settings or backing out, the original result shows the
current prerequisite. If a conversation is holding account setup, the review identifies it and
points to its open question, pending requests, readiness, or reclaim command when applicable.

Choose **Open conversation blocking account setup** when offered. After addressing the hold, use the
displayed return shortcut and reopen the same recovery review. Setup and resuming the original work
require separate actions.

If the owner cancels work that a parent is waiting on, the parent can show the cancelled assignment
before a result is available. Open its recovery entry to inspect the original work and check
cleanup. This also works through verified intermediate waits. Any available restoration or
continuation requires a separate action.

If a governed task fails to start before publishing a result, the originating parent can show the
stopped assignment through verified intermediate waits. Gitjig shows unconfirmed cleanup first when
it has a record of it. Use **Review delegated results**, select the assignment, then choose
**Inspect original** to see the work and its available recovery options. The review works without a
model response and keeps your draft in the parent.

If the parent says it cannot verify the current delegated wait, open **Review delegated results** to
see results that gitjig can still verify. Choose **What to do when the wait cannot be verified** to
find the parent conversation ID and recheck instructions. If the warning remains, keep the original
task on hold and use that ID when asking for support.

If gitjig can identify the assignment but cannot verify its original work, the assignment review
also shows the original assignment ID for support.

### Resolve an unavailable continuation

A provider usage-limit review shows the affected role when recorded and the reset time the provider
reported, or tells you that no usable reset time was supplied. This also works through verified
intermediate waits. The same review shows any current shared work allowance hold. Check the original
account's limits and use **Inspect original** to review a depleted allowance. Extending it requires
confirmation and does not resume the task.

When an authorized parent continuation receives a failed delegated outcome, gitjig marks the handoff
in the parent transcript. Use **Review delegated results** to inspect the original work. The event
records what the parent received. Any eligible retry or recovery of the delegated work is a separate
action.

If the parent could not start its continuation before queuing a result, choose **Review parent
continuation** from the command menu. The review explains whether the original model profile is
required and opens parent readiness or the existing delegated results. Return to the same
conversation after checking its prerequisites. A previously queued result uses the separate
`/inputs` delivery route.

If the agent was waiting for a reviewed summary and the comment was refused before sending,
open `/inputs` in the original conversation to [review the destination and pending findings](publications.md#review-a-refused-agent-summary).
Queueing keeps the result for review. Delivering it starts another conversation turn.

If an intermediate delegated conversation could not start its continuation, choose **Review
delegated continuation** in the original parent. Select the named conversation to see the cause,
then choose **Open delegated conversation readiness**. After checking readiness, close it and use
the displayed shortcut to return to the original parent. Both drafts are preserved.

### Inspect a delegated investigation

You can ask the parent why an original delegated investigation stopped. Its status can identify the
gitjig model request limit when the original evidence is complete, or explain that the result or
failure cause could not be verified. Use **Review delegated results** to see the retained evidence.
Continuing under the same instructions still requires the original assignment's eligible
continuation.

If the task was delegated through another conversation, identify that coordinator in your question.
The parent can explain the recorded failure and name the coordinator that assigned the original
work. Check the original coordinator for current continuation eligibility, or use **Review delegated
results** in the parent to inspect the work.

When an investigation is waiting for your response in a live dialog, a parent waiting on the
investigation can show **Delegated input needed** with the keyboard shortcut. This works through
verified waits for up to three ordinary investigation assignments in the same delegation. Choose
**Open conversation with pending input** and select the investigation. Respond in the original
dialog.

When it closes, follow the displayed shortcut to return to the conversation you opened it from.
Escape keeps that conversation open. If the input request expires or a wait in the chain is no
longer current, the selection leaves you in the parent with a notice.

If gitjig restarts after an interruption while that input was pending, the same parent can show
**Review interrupted input**. The review identifies the original task and whether cleanup was
confirmed. Choose **Inspect original** to open that work’s recovery options without leaving the
parent. The original input window closed during the interruption. Available actions depend on the
original work’s recovery state.

### Resume planning and checks

When independent planning on a delegated change needs your decision, the parent can show **Delegated
planning needs your decision**. Open the recovery entry to read the original questions. Choose
**Open reply pane for planning questions** when available, send your answer, then choose **Keep
feedback**. The answer is retained on the original work for review.

Use the displayed return shortcut to go back to the conversation where you opened recovery. Resuming
the work is a separate step.

In the conversation that directly delegated a blocked change, you can ask “Why did the original task
stop?” or “Continue the original task under the same instructions.” The coordinator checks the
current original assignment. A diagnosis leaves the child unchanged. Continuation requires an
available route for that assignment. Complete any reported owner action and ask again from that
conversation.

`/change replan WORK_ID` opens a review when retained evidence supports reconsidering failed checks
or a failed file scope. Review the original request and the retained failure evidence in the
original work conversation. Back is the default. If independent planning accepts the new plan,
choose Resume separately to continue.
