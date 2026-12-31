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
   reviewed change. You make the final selection.
4. If you chose a custom allowance, the empty number field opens now. Press Enter to use the
   displayed default or type the entire positive safe integer.
5. Select the conversation model with `/model`, then use `/goal start`. Saving alone starts no
   model. The goal runs in the background. You can open child conversations, use split view and give
   instructions. Each pane shows its own state, turn use and next action.

If creation is unavailable, follow the prompt to inspect the unfinished goal, retained requests or
conversation setup. Back preserves the draft. Choose creation again when ready. Completed and
cancelled goals remain inspectable.

### Correct a definition

An invalid field keeps your previous answers. For empty or oversized text, correct the rejected text
in place. Enter one line per text field, including the owner reason. A paste with tabs or line
breaks leaves the field unchanged. Use `gitjig goal revise` for an existing multiline definition.
Cancel saves nothing. Reopen the controls if the goal changes while the form is open.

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
criteria as the original owner input. Explicit startup grants for integration, publication or merge
apply through normal owner-work admission. Automatic continuations and completion review receive no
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
- `/goal revise` changes the objective or criteria while the runner is idle. It marks pending
  findings as `owner-superseded` with your reason, preserves the reported issues without claiming a
  repair, invalidates the old proposal and returns to READY. An endpoint-only change keeps findings
  open.
- `/goal extend` adds turns with your reason. The new total must remain a safe integer. Neither
  revision nor extension resets prior use.
- `/goal cancel` ends coordination. The menu explains its scope and defaults to Back. Delegated work
  keeps its own lifecycle and cancellation controls. Finish or cancel the existing goal before
  switching projects.

## Execution and completion

| Endpoint | Minimum evidence |
| --- | --- |
| **Response** · `response` | Criteria met and a distinct completion review. |
| **Reviewed software change** · `review-ready-change` | Also an attributed current governed change, a candidate different from its base, passing candidate checks and a separate usable software review. |
| **Landed software change** · `landed-change` | All of the above plus confirmed correspondence between the merge and that same current candidate. A prepared PR handoff is insufficient. |

The reviewer must still assess your criteria and intended outcome. A reviewed change alone does not
establish a running application. No endpoint grants action or merge authority.

For older goals without an endpoint, select **Choose completion endpoint** in `/goal` before Start
or Resume, or use `goal revise --endpoint` with the retained objective and criteria. This preserves
earlier evidence, pending findings and spent turns. A queued start for the old definition that was
never admitted remains recorded as withdrawn. Start the revised definition separately. Admitted work
and input keep their original recovery paths. Historical completions retain their original meaning.

### Author turns and waits

An author turn can plan, use tools, verify, ask for input or propose completion. A progress reply
continues within the allowance. Child dependencies wait for their original result. For an external
wait, check the reason in `/goal` and choose **Resume this goal explicitly** when ready.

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

### Independent completion review

A fresh reviewer conversation has read-only tools, current criteria and attributed evidence. It does
not receive the full author conversation. Application-managed goals use the reviewer override or the
original author baseline. Explicit external profiles keep their original route. See
[role settings](usage.md#models-and-credentials).

A rejection records findings. A later clean review must explicitly account for them. A reviewer can
resolve up to 64 findings per report. If more remain, inspect them and resume for another
independent review. An interrupted rejection carries new findings forward without applying proposed
resolutions. Pending or unavailable children, stale evidence, unresolved checks or reviews, and
changed owner directions prevent completion. Goal review grants no merge or publication authority.

### Count turns

Admitted author and completion-review turns both count, including original WAIT continuations.
Cancellation, failure and restart do not refund a turn. Each ordinary turn still has its own
provider-request bound. A final proposal with no remaining review turn exhausts the allowance. Child
and original work allowances are separate.

## Recover a stopped goal

1. Inspect the original goal. **Inspect goal and completion evidence** shows the last available run
   diagnostic. For one linked work with a pending request, choose **Open work with a pending
   request** in the goal menu or details. For several, choose **Inspect linked work**.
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

Use the current revision from inspection for run, resume, pause, cancel, revise and extend.
Management commands need no model or runtime. Success returns 0 and leaves pending work idle.

| Command | Required choices or effect |
| --- | --- |
| `goal create`, `goal revise` | Choose `--endpoint response\|review-ready-change\|landed-change`, `--objective` and `--criteria`. Revision also requires `--reason`. |
| `goal resume --input INPUT_ID` | Acknowledge the exact pending owner input. |
| `goal extend` | Supply `--units` and `--reason`. |
| `goal pause`, `goal cancel` | Supply `--reason`. |

Run and resume use the saved conversation model and reviewer preferences. Explicit external profiles
keep their originating route. Project execution also needs the original explicit runtime profile.
The command prints the observed final goal view and exits with 0 for COMPLETED, 130 for signal
interruption or 2 for another state, including a wait.

For a fresh owner goal assigning project work and integrating to an already registered local target,
run and resume accept
`--delegate-projects P --max-assignments 2 --delegate-integrations P:TARGET_ID:1 --git-binary /absolute/trusted/git`.
These are finite permissions supplied at owner entry. Goal completion does not grant them.

## Continue a completed goal

Use `/goal reopen` or **Reopen this completed goal** under More on the latest
completed goal. Review its original definition, spent turns, completion reference
and your reason, then confirm. Reopening retains that same goal and all earlier
completion evidence. It starts no work and adds no allowance. Inspect its original
work and choose Start separately. A new independent completion review is required.
Reconcile pending input or unsettled original execution first. Cancelled goals and
older goals superseded by a newer goal cannot use this action.

The equivalent model-free CLI is `gitjig goal reopen --home PATH --goal ID
--revision N --reason TEXT`. Inspect the current revision first. Existing work and
its own governed recovery, updated-rules review and allowances remain separate.
