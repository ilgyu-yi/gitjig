# Goals

A goal keeps an objective, completion criteria, an endpoint and a turn allowance on one
conversation. The goal survives restart and compaction. It grants no extra permissions and leaves
repository rules and delegated work limits in force.

| To… | Use |
| --- | --- |
| Save a goal, then start it | `/goal create`, then `/goal start` |
| Check progress, evidence and remaining turns | `/goal` → **Inspect goal and completion evidence** |
| Stop the current turn or continue after a stop | `/goal pause` or [recover the original goal](#recover-a-stopped-goal) with `/goal resume` |
| Change the definition or add turns | `/goal revise` or `/goal extend` |
| End coordination or return to completed work | `/goal cancel` or [reopen a completed goal](#continue-a-completed-goal) |
| Manage goals from the shell | [Command line](#command-line) |

## Create and start a goal

1. Open `/goal create` in an idle conversation with no pending input. Enter the objective and one to
   16 observable criteria. Only one goal can be unfinished in a conversation.
2. After the last criterion, choose **Save goal · 256 turns** for the standard allowance or
   **Set a custom turn allowance**. A [startup override](limits.md) changes the default shown.
3. Choose a [completion endpoint](#execution-and-completion). A project conversation suggests a
   reviewed change. Check [what a software goal needs](#before-starting-a-software-goal) before
   choosing a merged result.
4. If you chose a custom allowance, the empty number field opens now. Press Enter to use the
   displayed default or type the entire positive safe integer.
5. Select the conversation model with `/model`. For a landed change, [start with the PR handoff
   grant](#start-a-landed-change). Otherwise use `/goal start`. Saving alone starts no
   model. An interactive goal runs in the background. You can open child conversations, use split view and give
   instructions. Each pane shows its own state, turn use and next action.

If creation is unavailable, follow the prompt to inspect the unfinished goal, retained requests or
conversation setup. Back preserves the draft. Choose creation again when ready. Completed and
cancelled goals remain inspectable.

For a change you started in this conversation, an instruction already applied by independent
assessment stays in the change history. You can create or reopen a goal without resubmitting
that instruction. A pending request or unverifiable assessment still needs attention in
`/inputs` and the original work.

### Correct a definition

An invalid field keeps your previous answers. For empty or oversized text, correct the rejected text
in place. Enter one line per text field, including the owner reason. A paste with tabs or line
breaks leaves the field unchanged. Use `gitjig goal revise` for an existing multiline definition.
Cancel saves nothing. Reopen the controls if the goal changes while the form is open.

When revising a goal with several criteria, select a numbered item to edit or remove it.
Removal shows the full criterion before you confirm. Keep at least one criterion and add up to
16 in total. Choose **Use these criteria**, select the endpoint and submit your reason to save
the revision. A single existing criterion opens directly for editing.

### Resolve a setup issue

Choose **Review goal setup** to use `/ready`, or **Configure execution runtime** if only the active
project runtime is missing. Return to the goal for a separate Start or Resume. Setup preserves the
draft and turns. If typing `/goal start` or `/goal resume` opens model or account setup before
execution review, submit the preserved command again when ready.

You can select the first model while a single original request is queued before the first turn. It
keeps its text and file references. Continue through the goal's original request review. Ordinary
Retry and Withdraw do not apply to this request.

### Identify the original input

When the first request in an unnamed conversation starts a goal, the accepted objective becomes its
title. Existing names and earlier requests keep their titles. Use `/name` to rename it. Start and
automatic continuation entries show a short localized summary. Your answers and the original model
history remain available.

On first Start in a fresh independent owner conversation, gitjig records the accepted objective and
criteria as the original owner input. You can select or change projects before creating the goal
without losing this behavior. The unfinished goal keeps its conversation scope. First Start records
the startup grants supplied by the host. Automatic continuations and completion review receive no
new authority.

If admission fails, resume with the exact retained input and original grants. Pause preserves the
input. Revising or cancelling before any admission withdraws only that goal's queued input,
retaining its source and your reason. It neither refunds nor dispatches work. A revised definition
needs a separate Start.

## Inspect and control a goal

Open `/goal` for the objective, state, consumed turns and next step. **Return without action** is
selected by default. Inspection keeps your draft and uses no turn. Authorization and recovery checks
run when you choose an action.

- **Inspect goal and completion evidence** shows criteria, plan, attempt summaries, pending-finding
  count, next action and the review conversation ID. Use `/resume REVIEW_CONVERSATION_ID` to open
  that conversation. `gitjig goal inspect --goal ID` includes full finding IDs, descriptions,
  dispositions, attempts and events.
- **Inspect linked work** keeps original work and results accessible even after completion or
  cancellation, where links exist.
- **More goal options** includes revision, allowance, setup and cancellation. Escape returns to the
  overview. Pause a running or dependency-waiting goal before editing or extending it.

The conversation displays state and turn usage in the interface language. Owner questions and
dependency directions stay visible. **Provisional report recorded** means a progress or review
report was saved. Check the actual completion state in `/goal`. Use Ctrl+O or the tool card's detail
control to inspect original arguments and results.

| State | Meaning |
| --- | --- |
| READY | Saved. Explicit start required. |
| ACTIVE / REVIEWING | Author or independent completion review is running or scheduled. |
| PAUSED | The owner requested a pause. |
| WAITING_INPUT | Owner input or an explicit decision is required. |
| WAITING_DEPENDENCY | An original child dependency or a stated external dependency is pending. External waits do not poll automatically. |
| BLOCKED | Execution, cleanup or evidence needs diagnosis and reconciliation. |
| BUDGET_EXHAUSTED | No goal turns remain. Original work budgets may also need separate attention. |
| INTERRUPTED | The goal host ended. Opening the conversation does not dispatch work. |
| COMPLETED | Current evidence and a distinct settled review satisfied the criteria. |
| CANCELLED | Goal coordination ended without a completion claim. |

### Pause, revise, extend or cancel

- `/goal pause` requests a stop and waits for the current turn to settle.
- Use `/goal revise` while the runner is idle. Changing only the endpoint keeps pending findings
  open. Changing the objective or criteria marks them as `owner-superseded` with your reason. The
  record preserves each issue without claiming a repair. Revision invalidates the old proposal and
  returns to READY. If the objective, criteria or endpoint changes, the previous plan and review
  stay in the attempt and event history. The next author starts with no current plan. Check the
  remaining open findings and use `/goal start` when ready.
- `/goal extend` adds turns with your reason. The new total must remain a safe integer. Neither
  revision nor extension resets prior use.
- `/goal cancel` ends coordination. The menu explains its scope and defaults to Back. If the
  next automatic author turn is still queued and has never started, gitjig withdraws that request.
  If an automatic turn was interrupted and its cleanup is confirmed, cancellation also removes
  its pending retry. The original request, attempts and spent turns stay in the history. A separate
  owner answer stays queued. If the first owner turn already started, its interrupted request
  stays with the original work even when a retry runs out of allowance. Inspect it in `/inputs`.
  Use the same view if delivery is uncertain.
  When a delegated task is still running, cancellation ends the goal's verified wait for its
  reply. A later result stays with the task and does not queue a new message in the conversation.
  Delegated work keeps its own lifecycle and cancellation controls. Finish or cancel the existing
  goal before switching projects.

If you pause before the completion reviewer starts, its request stays in the review conversation.
Cancelling, revising or resuming the goal withdraws that unused request once gitjig can verify its
origin. The proposal, evidence and any messages you queued separately remain available. You can
archive the old review conversation when no other work holds it open. Start new managed changes
in your original conversation or a new project conversation.

## Execution and completion

| Endpoint | Minimum evidence |
| --- | --- |
| **Response** · `response` | Criteria met and a distinct completion review. |
| **Reviewed software change** · `review-ready-change` | Also an attributed current governed change, a candidate different from its base, passing candidate checks and a separate usable software review. |
| **Landed software change** · `landed-change` | All of the above plus confirmed correspondence between the merge and that same current candidate. A prepared PR handoff is insufficient. |

The reviewer must still assess your criteria and intended outcome. A reviewed change alone does not
establish a running application. No endpoint grants action or merge authority.

### Before starting a software goal

For a **reviewed change**, start in a project conversation with an execution runtime. An unbound
conversation can also assign work if you explicitly allow a registered project. To keep a saved
goal in that conversation, exit and reopen the same application home with the original model and
runtime settings and the project you intend to authorize.

```sh
gitjig conversation ui --conversation CONVERSATION_ID --delegate-projects PROJECT_ID
```

Use `/setup runtime` if needed. A clone or fork keeps its inherited limits. If those exclude all
projects, use an independent project conversation for the change.

For a **landed change**, register the existing [GitHub PR and its source branch](integrations.md#github-pr-handoff).
Save the goal in an unused independent conversation and [grant the handoff at first
start](#start-a-landed-change). A separate owner handoff in `/repo` cannot add this grant to
existing delegated work. If you want to stop at a reviewed candidate for a maintainer, choose
**Reviewed software change**.

Before the first turn, interactive Start and Resume warn about known gaps. **Back without changes**
keeps the goal and any queued request. **Choose completion endpoint** lets you change just the
required result with a reason. Saving withdraws an unadmitted first goal request and preserves
separately queued messages. Start the revision separately. **Proceed anyway** can spend turns on
partial work. The original completion requirements still apply.

### Older goals

For older goals without an endpoint, select **Choose completion endpoint** in `/goal` before Start
or Resume, or use `goal revise --endpoint` with the retained objective and criteria. This preserves
earlier evidence, pending findings and spent turns. A queued start for the old definition that was
never admitted remains recorded as withdrawn. Start the revised definition separately. Admitted work
and input keep their original recovery paths. Historical completions retain their original meaning.

### Author turns and waits

An author turn can plan, use tools, verify, ask for input or propose completion. A progress reply
continues within the allowance. Child dependencies wait for their original result. For an external
wait, check the reason in `/goal` and choose **Resume this goal explicitly** when ready.

When the original author assigns a new managed change in the same project or from an unbound
conversation, the task receives the objective, completion criteria and endpoint you accepted for
that turn alongside the original request. Your answers and live instructions delivered under
that definition on the same work can reach the task even if the author takes more turns before
assigning it. The task receives the messages in order with their source IDs. In an unbound
conversation, answers can carry forward after the author waits for its own successful
investigation or change in the same project, even if it waits several turns after assigning
the task. A wait spanning several projects or including tasks from outside the goal does
not carry those answers into a new task.

These messages help the task apply your constraints within its assigned scope. Changing the
objective, criteria or endpoint leaves existing assignments intact. Earlier answers remain in
the goal history and completion review.
To change an existing task, ask the coordinator to continue that specific assignment with your
correction. The change still needs independent assessment.

A follow-up goal in the same conversation can ask the coordinator to recheck an existing
change. Name the original assignment and describe what to verify. When the original coordinator
sends that correction in the same project or from an unbound conversation, the task receives
the objective, criteria and endpoint you accepted for that turn. It keeps the original request
and earlier reviews. This context grants no additional authority. The new goal can use the
fresh result and current checks and review. Starting a goal alone does not carry over a previous
success.

If you pause during completion review and edit [project protection](local-development.md#protect-project-paths),
the earlier result of a delegated change can lose its review-ready status. Resume the original
goal. Its coordinator can give the same assignment fresh instructions to recheck the change.
You do not need to send a duplicate task message. Check the new assessment and any remaining
holds in `/work WORK_ID`. The interrupted review and its spent turn stay in the history.

If you pause a goal during a delegated wait and submit new instructions, review that exact input
before resuming. Once the new turn is admitted, the previous wait is marked `SUPERSEDED`. The
child’s work, findings and spent turns remain on record. An admission failure keeps the original
wait and your queued input available for recovery.

If the dependency result is ready but its continuation cannot start, the goal reports
**BLOCKED**. Check the recorded reason in `/goal`, inspect the original work and any queued
result in `/inputs`, and repair the reported problem. Resume the same goal. A refused
startup before admission spends no goal turn. If an earlier resume was still reading history
when you paused, only your latest authorized resume can proceed after that read finishes.

Start and Resume tell the author which objective, criteria and finite limit you explicitly
continued. Automatic turns share that recorded decision. The author also receives current
linked-task metadata separately from historical failures, so an older failure is not presented as a
new execution failure. This context does not bypass task checks or guarantee a retry. A real missing
prerequisite can still require your input. Older retained attempts without this attribution say it
is unavailable. Large model-facing status responses explicitly identify omitted fields. Full
retained goal details remain available through goal inspection.

For a direct managed change, an existing authorized wait can deliver a recorded failure after its
execution and cleanup settle. The same coordinator then inspects the original failure in another
counted turn. The task and result retain their failed outcome. Any retry uses the original task's
admission and procedure checks. Cancellation, missing or stale results, uncertain cleanup and
external-operation failures retain their original holds. Requesting a new wait on an already
unavailable task instead returns its recovery guidance.

If you cancel a dependency before its result reaches the next prompt, gitjig withdraws the
pending delivery. A turn already reserved still counts. Cancelling a separate task leaves an
explicit wait for other results in place. The cancelled task remains part of the goal's history
and still needs reconciliation before completion.

After a pause or crash, inspect the pending result and use `/goal resume`. If cleanup settled
and gitjig can verify that the prompt never started and the input was never observed, it can
retry the same delivery. Use the original model configuration for an explicit-model goal.
The interrupted turn stays in the history and the retry uses another turn. If it used the
last turn, choose **Add goal turns** and give a reason. This keeps the original request
and starts no work. Choose **Resume this goal explicitly** to review that request. If cleanup or
delivery is uncertain or the result has changed, inspect the retained work before giving
new instructions.

### Independent completion review

A fresh reviewer conversation has read-only tools, current criteria and attributed evidence.
The reviewer sees owner answers and live instructions delivered to this goal, in order, with
the files captured at submission. Earlier decisions identify whether they were made under the
current definition. A later edit to a file in the project does not change that evidence. If the
original capture is unavailable, completion remains blocked. The author's conversation history
stays private.

Application-managed goals use the reviewer override or the original author baseline.
Explicit external profiles keep their original route. See
[role settings](usage.md#models-and-credentials).

A rejection records findings. A later clean review must explicitly account for them. A reviewer can
resolve up to 64 findings per report. If more remain, inspect them and resume for another
independent review. An interrupted rejection carries new findings forward without applying proposed
resolutions. Pending or unavailable children, stale evidence, unresolved checks or reviews, and
changed owner directions prevent completion. Goal review grants no merge or publication authority.

### Count turns

Admitted author and completion-review turns both count, including original WAIT continuations.
Cancellation, failure and restart do not refund a turn. Each ordinary turn still has its own
provider-request bound. Child and original work allowances are separate.

If the last turn produces a proposal, the goal stops before independent review. Resuming starts
with a fresh author turn. **Allow at least two turns** for a new proposal and its independent
review. A single extra turn can fund more author work. Further changes or review findings can
require more turns.

With no turns left, `goal run` and `goal resume` return the stopped goal and exit with 2 after
checking the requested revision, input and grants. Startup can still record an interruption
after a crash. The command then preserves the recovered state and revision without adding
a start event. This also applies if you paused the goal after its last turn. Check
`turnGuidance` before extending.

After an extension, the CLI retains `BUDGET_EXHAUSTED` and the reason and next step recorded at
the stop. Read `turnGuidance` for the current balance and compare `startedAttempts` with
`turnLimit`. The extension starts no work. Resolve any other holds and resume explicitly.

## Recover a stopped goal

1. Inspect the original goal. **Inspect goal and completion evidence** shows the last available run
   diagnostic. For one linked work with a pending request, choose **Open work with a pending
   request** in the goal menu or details. If several works have pending requests, the goal menu
   shows the count. Choose **Inspect linked work**. Entries marked **Pending request** come first.
   Closing the list returns to the goal. Inspecting a work does not resume it or spend a turn.
2. Resolve the original cleanup, delivery, setup or allowance problem. A normal close or crash
   retains attempts, input, findings and spent turns.
3. Use `/goal resume` for a paused, interrupted or waiting goal when the records agree. Opening the
   conversation starts nothing.

Inspection after a host exit can report an interruption without changing saved state or attempts.
Normal execution startup records the interruption and its event together. If the goal or an attempt
or event is unreadable, the CLI list identifies that goal as unavailable. Restore the original
record before continuing.

### Review queued input

Review the full retained request. Enter advances the review or opens confirmation with Back
selected. Choose **Continue with this original request** to proceed. Escape preserves the request
and draft. For multiple pending requests or unsettled delivery, choose **Inspect retained
requests**. Closing the list returns to the goal menu.

After pausing a goal or pressing Escape during a response, you may see a retry ahead of a
message you sent while the turn was running. Inspect both requests. If gitjig can verify
that your later message was never sent or was removed from the queue before use, the goal
menu can offer one of two actions.

- **Skip automatic retry…** retires the automatic continuation.
- **Skip resending my earlier request…** checks the original goal request or
  answer against the saved conversation and any submitted files. If they match, the request
  stays in the conversation and only its retry is removed.

Both actions keep the interrupted attempt and its spent turn. Review the later message and
resume separately. If delivery is uncertain, both requests stay on hold.

If the app stops while sending a goal request, delivery may be uncertain even after
cleanup. After recovery, `gitjig goal inspect --goal ID` identifies the request,
conversation, work and run in `authorInputHold`. Choose **Inspect retained requests**
in `/goal`, or use `gitjig conversation inputs --conversation CONVERSATION_ID`
and `gitjig work inspect --work WORK_ID`. Preserve the original records. Selecting
another model or supplying `--input` cannot clear a [delivery hold](file-context.md).

### Answer an owner question

Answer in the same composer once the goal is waiting for input. **Enter answer and continue goal**
saves the answer and continues the same goal within its remaining turns, without starting an
ordinary response or asking for another confirmation.

If setup or allowance prevents continuation, **Enter save this goal answer** saves it and opens the
goal controls. Repair setup or add turns separately. Use `/goal resume` to review and confirm the
saved answer. Back keeps it queued. **Goal request saved · /goal** identifies a single saved
request. The original question remains in the conversation.

If the question changed or became unavailable, inspect the goal with your draft intact. Typing more,
switching conversations or closing the app while the answer is being saved leaves the queued answer
accessible through `/goal resume`. It will neither interrupt a newer draft nor run automatically on
reopening.

### Identify the exhausted allowance

- **Goal turns.** Check used and allowed turns in `/goal`. Review the evidence and use **Add goal
  turns** if offered. Original recovery checks and work allowances still apply.
- **Work execution.** The conversation pane shows the recorded reason for a blocked goal. When the
  original work has no execution allowance left and gitjig can verify the queued goal continuation
  or explicitly accepted owner input, use **Review original execution allowance** in `/goal` or in
  the request review in `/inputs`. The work menu shows the current shared allowance and offers an
  explicit extension. Return to `/goal` to check whether the original request can continue.

### Reconcile an interrupted review

If a reviewer records a rejection and its final reply fails, the next authorized
review must still address those findings. A pause or failed reply does not
resolve earlier issues. Changing only the endpoint keeps the findings open.

If the recorded list of findings no longer matches the original reviews, `/goal` shows a
warning. Use `gitjig goal inspect --goal ID` to inspect `findingHistoryHold`, the attempts and
their decisions. Preserve the records and restore a consistent copy before continuing.
You can still inspect or cancel the goal. A missing finding is never counted as resolved.

If the host exits during a review, gitjig can lose confirmation of delivery
even after cleanup. When the original review request needs reconciliation,
open **Inspect goal and completion evidence** in `/goal`. The details show the
review conversation, request, work, run and any findings recorded before the
interruption. After recovery, `gitjig goal inspect --goal ID` identifies the
affected records in `reviewInputHold`. Use its `conversationId` and `workId`
with these commands.

```sh
gitjig conversation inspect --conversation CONVERSATION_ID
gitjig work inspect --work WORK_ID
```

Preserve the original records for investigation. This [delivery hold](file-context.md)
prevents replay and blocks another review. Neither restart nor the owner's
`--input` option clears it.

## Command line

Use an existing conversation ID. For a low-level `conversation create` conversation, select a model
in the UI or supply an explicit `--model-profile` for execution. This example chooses an eight-turn
limit for one goal.

```sh
gitjig goal create --endpoint response --conversation ID --objective 'Explain the observed failure' \
  --criteria '["Cause is supported by retained observations","Remedy is verified"]' \
  --turn-limit 8
gitjig goal inspect --goal GOAL_ID
gitjig goal run --goal GOAL_ID --revision REVISION
gitjig goal list
```

Use the current revision from inspection for run, resume, answer, pause, cancel, skip-retry, revise and extend.
Management commands need no model or runtime. Success returns 0 and leaves pending work idle.

When an author asks a question, read the latest answer request and `nextAction` in the run
result or `goal inspect`. If `ownerQuestion` is present, copy its `fingerprint` and the current
goal revision. Save your answer, review the recorded input, then resume using the returned
`inputId`.

```sh
gitjig goal answer --goal GOAL_ID --revision REVISION --fingerprint HASH --message 'Keep the existing format.'
gitjig conversation inputs --conversation CONVERSATION_ID
gitjig goal resume --goal GOAL_ID --revision REVISION --input INPUT_ID
```

Saving an answer uses the normal [project file context](file-context.md), including `@file`
references. It preserves any editor draft, starts no model and spends no turn. It checks
saved startup settings, so repair invalid settings before submitting the answer. A changed
question or an existing queued answer prevents a second submission. If `ownerQuestionHold`
appears, inspect the original attempt and restore its evidence before answering.

After reopening, check `pendingConversationInputIds` in `goal inspect`. It includes saved
answers even when the goal's own `pendingInputId` is empty. Use the returned `conversationId`
with `gitjig conversation inputs --conversation CONVERSATION_ID` to check the original text and
delivery state. A `conversationInputHold` means the queue could not be verified. Restore the
original records before continuing. If you supply `--input`, it must match the sole queued request.

If `goal run` or `goal resume` refuses a stale revision, inspect the latest goal and review what
changed before using its revision. A cancelled or completed goal cannot resume. If the selected
input changed, several requests remain or an owner answer needs acknowledgment, review
`conversation inputs` first. The CLI checks these conditions before opening an explicit model or
handoff credential profile and checks again at admission. A refusal leaves the requests in place.

| Command | Required choices or effect |
| --- | --- |
| `goal create`, `goal revise` | Choose `--endpoint response\|review-ready-change\|landed-change`, `--objective` and `--criteria`. Revision also requires `--reason`. |
| `goal resume --input INPUT_ID` | Acknowledge the exact pending owner input. |
| `goal skip-retry --fingerprint HASH` | Use `skippableRetry.fingerprint` from `goal inspect` after checking both requests. With `recordedOwner: true`, gitjig verifies the earlier request before skipping its resend. Otherwise it retires the automatic retry. Inspect the new revision before resuming with `ownerInputId`. |
| `goal extend` | Supply `--units` and `--reason`. |
| `goal pause`, `goal cancel` | Supply `--reason`. |

Run and resume use the saved conversation model and reviewer preferences. Explicit external profiles
keep their originating route. Project execution also needs the original explicit runtime profile.
The command prints the observed final goal view and exits with 0 for COMPLETED, 130 for signal
interruption or 2 for another state, including a wait. If you press Ctrl+C while the CLI is
selecting the model, the goal keeps its revision and no new input is queued. If execution
has started, inspect the goal before resuming to see which turns and inputs were recorded.

Shell `goal run` and `goal resume` start directly. Check [software goal prerequisites](#before-starting-a-software-goal)
before running. For a fresh owner goal assigning project work and integrating to an already registered local target,
run and resume accept
`--delegate-projects P --max-assignments 2 --delegate-integrations P:TARGET_ID:1 --git-binary /absolute/trusted/git`.
These are finite permissions supplied at owner entry. After admission, omit both
`--delegate-integrations` and `--delegate-pr-handoffs`. An explicit startup grant on existing
work stops the command before the model can act on an earlier target. Goal completion does not
grant permissions.

### Start a landed change

Use `gitjig effect targets` for the source branch ID and `gitjig merge targets` for the PR target
ID. Check the repository and refs for both in the same application home. This example uses a
saved model and runtime. It grants one publication to the PR source branch and one read-only
handoff for the existing PR in project `P`. Replace the IDs, revision and private paths.

```sh
gitjig goal run --goal GOAL_ID --revision REVISION --delegate-projects P \
  --delegate-integrations P:SOURCE_BRANCH_TARGET_ID:1 --git-binary /absolute/trusted/git \
  --credential-profile /private/branch.json \
  --delegate-pr-handoffs P:PR_TARGET_ID:1 --pr-handoff-credential-profile /private/handoff.json
```

Both delegation options accept comma-separated `PROJECT:TARGET:LIMIT` grants with a limit of
1 to 100 per target. Branch publication can change the remote branch. The handoff grant permits
preparation for a maintainer and read-only observation. It cannot publish the branch or merge the PR. The
original owner work and its delegated tasks share each limit, including across follow-up goals
on that work. Credentials alone grant no authority.

Use `gitjig goal inspect --goal GOAL_ID` or open **Inspect goal and completion evidence**
in `/goal` to check the original branch and PR handoff settings. In the CLI, `startupGrants`
appears when there are settings to show or their history cannot be verified.

- **Pending** records the first request and its input ID. Rebuild each grant option from
  `projectId:targetId:operationLimit`, using `--delegate-integrations` for `branch` and
  `--delegate-pr-handoffs` for `pr-handoff`. No grant has been issued yet.
- **Recorded** shows the original work and cumulative usage at inspection time, including
  delegated tasks and follow-up goals on that work. A refused operation can still count.
  Missing usage means it could not be verified. A remaining count alone grants no permission.

This view covers startup settings only. Inspect later owner decisions separately in `/repo`.

After the maintainer [merges on GitHub](integrations.md#prepare-and-complete-a-pr-handoff),
inspect the goal for its current revision. To check the result with no new instructions, resume
directly. Keep the original runtime and project scope. Supply Git and the branch credential again
only if branch work remains.

```sh
gitjig goal resume --goal GOAL_ID --revision REVISION --delegate-projects P \
  --pr-handoff-credential-profile /private/handoff.json
```

An owner message while the handoff is pending can require another review of the same assignment.
Even a message reporting a merge needs independent confirmation. The original merge can still
count if the review finds that the new messages only clarify the request and verifies the same
candidate, requirements, plan, checks and reviewers. A changed candidate needs its own confirmed
landing. An independent goal reviewer must still accept the result.

If your answer changes the requirements, the coordinator can inspect the planning stop on
the original assignment and request a new plan there. This also works after a single branch
publication and its PR merge have both been confirmed. The old merge stays in the history.
The new candidate still needs review and its own delivery authorization. Resuming the goal
does not restore spent grants.

If the first request is still queued and no work has started, inspect it before using
`goal resume --input INPUT_ID` with the exact original grants and credentials. Changing the
grant list cannot replace that request.

## Continue a completed goal

If you selected a different project after completion, choose **Restore the original goal scope…**
in `/goal` or use `/goal restore-scope`. Check the destination before confirming. A goal created
without a project returns to an unbound conversation. This changes the scope of the same
conversation and keeps its history, draft and recorded work. The goal stays completed.

In a shell, use `gitjig goal restore-scope --home PATH --goal ID --revision N --generation N`.
Read the goal revision and conversation ID from `goal inspect` and the current conversation
generation from `conversation inspect`. Resolve pending inputs or unfinished cleanup first.

Use `/goal reopen` or **Reopen this completed goal** under More on the latest
completed goal. Review its original definition, spent turns, completion reference
and your reason, then confirm. Reopening retains that same goal and all earlier
completion evidence. It starts no work and adds no allowance. Inspect its original
work and choose Start separately. A new independent completion review is required.
Reconcile pending input or unsettled original execution first. Cancelled goals and
older goals superseded by a newer goal cannot use this action.

The reason for reopening is a history entry. To give the author and reviewer changed requirements,
use `/goal revise` after reopening and before Start.

The equivalent model-free CLI is `gitjig goal reopen --home PATH --goal ID
--revision N --reason TEXT`. Inspect the current revision first. Existing work and
its own governed recovery, updated-rules review and allowances remain separate.
