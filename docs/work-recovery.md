# Recover original work

Start with the record that owns the interruption. Opening a record starts no execution. Keep the
original project, work ID, candidate and input until you know which step stopped.

| What you see | What to inspect |
| --- | --- |
| A saved request or unclear delivery | [Retained requests](usage.md#choose-recovery-after-an-error) in `/inputs` and `/error` |
| An unavailable runtime or unconfirmed cleanup | [Execution status](#reconcile-execution-and-cleanup) in `/ready` and `/work` |
| A stopped local command or a check whose output you need | **Open retained local check** in [the original work](#find-and-inspect-the-original-work) |
| A rejected plan, failed check or missing review | [Plan and evidence](#review-a-blocked-change) in `/result` |
| Updated rules | [Rule changes](#review-updated-workflow-rules) on the original work |
| A limit reached | [Allowances](#identify-the-exhausted-allowance) on the affected work or [goal](goals.md#recover-a-stopped-goal) |
| A blocked project switch | [Project recovery](#finish-a-project-switch) in `/project` |
| A stopped conversation or assignment | [Original coordinator](#recover-a-conversation-or-assignment) and [conversation commands](session-commands.md) |
| Unconfirmed delivery to a repository | [Branch integration](integrations.md#reconcile-an-uncertain-original) or [publication records](publications.md#reconcile-an-uncertain-original) |

## Find and inspect the original work

Open `/work`, **Work recovery** in `/ready`, or **Inspect linked work** in `/goal`. Use
`/work WORK_ID` if you know the ID.

- In a project conversation, the list starts with that project. Choose **All projects · first page**
  or **Current project only** to change the filter. Unbound conversations start with all projects.
  Current work and goal links remain accessible in either view.
- Review the original request, state, next action, shared counters, recorded result and any
  cancellation option. **View result** opens the full diagnostic. Earlier blockers remain visible as
  historical evidence while an operation is running or settling. Wait for it to settle before
  reviewing Resume or Replan.
- For a [local check](local-development.md#run-and-inspect-isolated-checks), choose **Open
  retained local check** to read attempt history and available output, even if the source or
  runtime is unavailable. If another project is active, switch to the indicated project with
  `/project` and reopen `/work WORK_ID`. Running again requires a separate review and confirmation.
  It uses the active runtime and keeps the original work ID and spent allowance.
- **More work options** opens detailed evidence, allowance controls and browsing. **Browse work
  registry** returns to the list from a direct work entry. Back or Escape returns to the menu, list,
  error, result or goal details you came from.
- Inspect findings and diagnostic obligations in separate paged lists. A new review cannot erase an
  earlier finding. For details shortened on screen, use `gitjig work inspect --work WORK_ID` or
  `gitjig change inspect --work WORK_ID`.

For cancellation, recovery or allowance changes, Enter advances the review or opens confirmation on
the last page. Back or Cancel is selected by default. Escape returns to the work menu. A scope
change or extension needs a recorded reason. Restart and retry preserve spent allowances and
unresolved findings. Reconcile unknown external outcomes before sending again.

If you cancel the same work again during a recovery or resume review, the earlier confirmation
expires even when the status still reads **Cancelled**. Reopen the original work to review the
current state before resuming.

## Reconcile execution and cleanup

When the editor shows **Status unknown**, open `/ready` to find the original recovery action. An
ordinary request with unresolved delivery leads to **Retained requests**. When execution needs
reconciliation and the request is still reserved, readiness leads to the original work.

For an interrupted local check, reopen the app so it can reconcile the original execution.
Use [the retained check](local-development.md#inspect-check-correspondence) to see whether the
attempt counted or its queued reservation was released. If cleanup remains uncertain, keep the
original work and restore access to its runtime before trying again.

If `/ready` cannot read retained requests or delegated tasks, it shows the warning and keeps **More
settings and details** available. When it can still verify the original work, it offers to open that
work. If the work’s current assessment is unavailable, it offers inspection of the original record
and holds setup recommendations that depend on that assessment.

If it cannot identify the original work, it opens the retained work list and holds fresh request
methods. A paused goal whose pending request cannot be read still offers goal details and
retained-request inspection. Resolve or refresh the missing records before choosing how to start a
new request.

### Recover a stopped runtime

Stopping during environment startup can wait for the bounded allocation result so gitjig can
identify and clean up its own environment safely. Cleanup continues independently. Inspect the
original work if it remains unconfirmed.

After process loss during an initial managed implementation, reopen the original application home
with its selected runtime setup. If that runtime is unavailable, retained cleanup stays UNKNOWN.
Reopening a record does not certify that the execution scope stopped. Restore the exact Docker
configuration/context route before reopening to reconcile its owned journal. Keep the original work
and its partial staging/history.

Missing or changed native history can prevent gitjig from recovering omitted findings or an
interrupted publication decision. Restore the exact retained session. Check `/work WORK_ID` and
use `/change resume WORK_ID` or `gitjig change resume --work WORK_ID` to recheck the original
evidence. A replacement response cannot clear this requirement. Cancelled work stays cancelled
while the required history is missing.

If the original history is lost, you can withdraw the task with `/change cancel WORK_ID`.
For a separate request, use `/change start` and cite the original work ID and source.
The original findings remain on the withdrawn task.

If the shell reports `BLOCKED`, read `blocked` and `nextAction`. Use
`gitjig change inspect --work WORK_ID` to inspect the original work without starting another
attempt. A value such as `recover` in `recordedNextAction` identifies the stage that stopped.

Once the interrupted first author is accounted for, a work with no accepted candidate runs normal
planning again before implementation, effective checks and independent review. These are new charged
attempts under the remaining original execution/resolution allowances. Earlier work, raw diagnostics
and spent attempts are preserved.

Other interrupted stages, context-derived tasks and uncertain external sends keep their own recovery
requirements.

### Review original cleanup evidence

If `/ready` reports an original startup cleanup hold, open the named `/work` and choose **Review
failed startup cleanup**. When the retained original Docker response proves that its exact bind
source was rejected before container creation, review and confirm recovery of that same startup.
This releases its quarantined capacity while retaining the work, requests and spent allowance.

If the cleanup evidence changes before the action starts, the work menu asks you to review it again
before confirming. Changes to healthy journal records for unrelated runs leave your review valid. A
conflicting journal for the original run or an incomplete journal check keeps recovery on hold. Then
open `/inputs` in the original conversation to choose safe retry or withdrawal.

The action does not retry a request, renew a grant or clear an uncertain native execution. Other
unknown creates still require their original runtime evidence. A missing container on today's
selected daemon is insufficient.

If a process stops after deleting its container but before saving that cleanup, normal reopening can
recover a known full container ID when its original daemon binding was already saved and a complete
current native inventory proves it absent. Restore the original Docker setup first.

Missing daemon access, a different daemon, legacy records without that binding and uncertain
name-only creation remain held. An inspection error alone does not prove deletion. Recovery retains
the spent attempt and does not turn its check into a pass. Explicitly retry the original work for a
new result.

## Review a blocked change

### Resolve an incomplete response or a declined plan

If managed work reports incomplete or unsupported producer material, open `/work WORK_ID` and
inspect the retained producer history and extraction issues. This does not necessarily mean that the
number of findings exceeded a limit. Ordinary task continuation requires complete source accounting.
In supported cases, resume can first run an independent assessment to establish that accounting. It
may use model credits.

A new response cannot replace missing original material or erase earlier findings. When original
data was never retained, retry cannot reconstruct it. Keep the reported failure and available
history when investigating recovery.

When an independent planning judgment declines a proposal, `/result` shows a short excerpt of the
recorded adjudicator summary and identifies its output. Any host validation issue is listed
separately. If the current judgment asks for an owner decision, the result identifies the
adjudicator output and shows the recorded questions.

In `/result` or from **View result** in `/work`, choose **Open reply pane for planning questions**
when available. Send your answer as task feedback. Review the answer that opens and choose **Keep
feedback and inspect original task**. If you go back, you can reopen it from `/inputs`. The
coordinator pauses its retry while a current ordinary planning question is unanswered, including
when the reply pane is unavailable.

Restore an archived reply conversation from **Conversation lifecycle**, or explicitly review whether
to resume the original work. Resume the same work separately so independent planning can assess the
answer. For a file-scope question, choose **Review file scope and replan** from the work menu after
keeping the answer. If asked, open the original conversation.

There you can review the answer alongside the failed scope before confirming. Independent planning
can account for an explanation of the original request. A reply that changes requirements leaves the
original scope and the reply pending. Open `/work` for retained findings and recovery options.

Some unusable responses can be assessed from their retained original content. In that case, Resume
runs one read-only assessment and returns. The original failed response stays in history. A
successful assessment can leave the work blocked because code findings, checks or planning still
need their normal workflow. Inspect the updated next action and remaining allowance, then resume the
same work to continue.

Newly reported findings remain available for a later explicit assessment. If the original session
is missing or damaged, [restore its history first](#recover-a-stopped-runtime).

### Inspect repeated check failures

If a check command returns a rejected report, `/result` shows what the runner observed and counts of
missing, extra or incorrectly bound entries. It also shows a short list of exact case or assertion
names when available. If repair leaves the candidate unchanged and the check produces the same
unusable output again, the coordinator asks for owner action before another delegated attempt.

This also covers some repeated nonzero exits that do not produce a report. Inspect the original work
with `/work WORK_ID`, then use `/change resume WORK_ID` after reviewing the check if you want to
continue that work.

The same pause applies when an unchanged repair reproduces a complete required-check failure. From
the original `/result`, open the result actions and choose **Compare expected and observed case
values** when available. The result points to that action near the top when it has a comparable
failure.

The comparison shows a bounded sample from the selected check report or a retained earlier failure,
with the earlier receipt identified. Escape or **Back to task result** returns to the same result.
Explicit resume keeps the original repair plan.

For an eligible error in the expected case values, the CLI `gitjig change replan --work WORK_ID` can
seek an independent check amendment with the original work’s configured runtime and model.

### Replan on the same work

If the recorded failed checks need a revised verification plan, choose **Review failed checks and
replan** in the original result actions when available. The review shows the original work, failed
report IDs, shared allowances and active runtime. Choose **Open replan confirmation** on the final
page and explicitly confirm to start independent planning.

Once a plan is accepted, choose **Review how to resume this work** when available. If the required
shared allowance is exhausted, the result shows both balances and points to the matching allowance
review in the original work. Return to that work to review the extension, then review resumption
separately.

A scope or failed-check replan shows its retained evidence and active runtime before confirmation.
If no runtime is active, review the setup options and apply a runtime. Open the same replan again
after setup for a fresh review.

An explicit same-work planning continuation can reuse a completed proposal and its matching
independent challenge when their original evidence and current inputs still match. An unchanged
retained candidate can remain selected. The final adjudicator runs freshly and receives pending
findings. Reuse does not accept the plan or reset usage. Changed inputs require fresh affected
planning, while missing or inconsistent original evidence can keep the work blocked.

If plan adoption reports that a retained finding lacks a valid baseline binding, inspect the named
finding and original role evidence. An earlier finding can concern the original baseline even when a
corrected candidate already exists.

Current independent planning must establish that connection from the original source evidence and
map the duty to current requirements before the retained candidate can proceed to current checks and
fresh review. Describing the same defect is insufficient. Unavailable evidence or a
candidate-specific objection keeps its own hold. Keep the same work and history when investigating
recovery.

## Review updated workflow rules

If a managed change stops because gitjig's installed workflow rules have changed, open
`/work WORK_ID` and choose **Review updated gitjig workflow rules**. Inspect the affected files,
then choose **Open rule update options** to inspect the selected clauses or review adoption.
Adoption requires an owner reason and separate confirmation. Press **Esc** on the overview to return
to the same work.

After adoption, the same work menu shows the saved result and the actions now available. The review
distinguishes changed rule text from changed source-file identity and can show the complete retained
and current selected clauses. Project requirements and goal criteria stay the same. The candidate,
findings, history and spent allowance remain. Accepted planning, verification and review selections
are cleared.

Independent planning must adopt the new rules, and resuming remains a separate action. For a direct
blocked delegation with a verified original result and rule update, ask its original coordinator to
continue after the review. It can offer an unchanged-instruction resume for that same assignment
when the original proof still matches.

After reviewing updated workflow rules, the saved checkpoint can return to baseline captured while
an earlier producer failure or exhausted allowance still needs attention. Follow the current next
action in `/change inspect` or `/work`: review the retained failure, extend any exhausted shared
execution or resolution allowance after cleanup settles, then explicitly use
`/change resume WORK_ID`.

Rule review and inspection preserve earlier findings and consumed usage. They do not retry or
resolve them.

If you cancelled your own change before upgrading gitjig, you can review updated rules while the
task stays cancelled. This requires a settled task with completed owner activation and its original
cancellation record. Cancelling again invalidates an open review even when the work version stays
the same. A delegated task still needs its original admission recovery.

In the shell, run `gitjig change inspect --work WORK_ID --rules` to compare the selected text and
check eligibility. To save the reviewed update, use the returned `epoch` and `fingerprint`.

```sh
gitjig change refresh-criteria --work WORK_ID --epoch EPOCH --fingerprint HASH --reason "Reason for accepting the updated rules"
```

If the review expires, inspect the changes again. Saving the rules starts no execution.
Resume the original task separately when you want to continue.

If the rules change again before planning finishes, check the original work in `/work`. For a
change that reuses verified observations from before editing, a replacement review can show both
the pending rules and the last rules adopted by planning. This requires a recorded planning attempt
under the pending rules. A [project protection update](local-development.md#protect-project-paths)
or a refusal before planning starts cannot supply that attempt. If the review reports no such
attempt, restore the selected rules, resolve the blocker and resume the original work.

## Identify the exhausted allowance

The work overview shows the candidate, host activity, episode counts and retained diagnosis. If a
limit blocks execution, review the matching allowance on that work. Goal coordination turns are
[separate](goals.md#count-turns).

| Allowance | What it covers |
| --- | --- |
| Development | One admitted episode of planning, implementation, checks and independent review. **1/1** still allows the remaining steps in that episode within other limits. |
| Repair | The configured base repairs and at most one additional repair when comparable retained checks prove improvement. |
| Technical recovery | At most one qualified reentry per original failed checkpoint, within the configured total. |
| Shared execution | Admitted operations across one family of work. |
| Shared resolution | Review-role reservations across that family. |
| Drive | Stage transitions allowed in one managed drive call. |

Consult [execution limits](limits.md) for startup defaults, including 8,192 execution units per new
family and 4,096 transitions per drive call. The initial resolution limit follows the execution
limit unless selected separately. Explicit smaller limits and earlier spending survive
ordinary-to-managed transitions. Historical work keeps its original accounting.

### Review development and repair

A public planning prefix, parent reentry or qualified technical recovery stays in the same episode.
A new candidate version, plan, repeated check or prose claim alone cannot unlock the conditional
repair. Failed attempts retain their usage. Source, settlement, cleanup, activation, rule, review,
provider and technical holds still apply.

1. Open `/change allowance WORK_ID` or **Review development and repair allowance** in
   `/work WORK_ID`. The latter replaces Resume when this allowance blocks execution. Inspection uses
   no model. Review the policy, episode, diagnosis and fingerprint.
2. Choose **Review policy change** on a settled original whose rules and evidence permit it. Review
   base and conditional repairs, technical recoveries and your reason. Blank numeric fields keep the
   displayed values.
3. Choose **Apply policy** to save. Back or Escape leaves the policy unchanged. A new draft,
   conversation or policy invalidates the open review. Saving refreshes the work menu and preserves
   prior use. Resume separately.

For the CLI, use the fingerprint from the first command. Choose 0 or 1 for `CONDITIONAL`.

```sh
gitjig change allowance --home PATH --work WORK_ID
gitjig change configure-allowance --home PATH --work WORK_ID --fingerprint HASH \
  --reason TEXT --base-repairs N --conditional-repairs CONDITIONAL --technical-reentries N
```

This policy leaves existing execution and per-role request bounds in place. It sets no cumulative
time or provider-request ceiling. Cost coverage is unavailable and additional model-assisted
diagnosis is disabled. On a stop, inspect the host diagnosis and original work before resuming.

### Extend a shared allowance

When **Extend shared allowance** appears next to **Back**, open that review for the original work.
After confirming an extension, reopen the work to review resumption.

For a local check with no remaining attempts, `/work WORK_ID` offers the execution extension or
the reason it is held. **Open retained local check** still opens history. After an extension,
choose it to review the original command. Starting another attempt requires separate confirmation.

1. In `/work WORK_ID`, choose **Extend shared execution allowance** or, for governed work, **Extend
   shared resolution allowance**. If another item blocks the change, **Inspect related work** opens
   it directly. Close it to return to the original. Otherwise inspect the hold details under **More
   work options**.
2. Enter positive safe whole units or leave the amount empty for 1,000. Enter your reason. Review
   the original work, old and new limits, used and reserved counts and shared scope. A changed or
   busy family needs fresh inspection. Reconcile unsettled cleanup first.
3. Confirm the extension. Other work in the family and later continuations use the same allowance.
   Spent units and findings remain. Return to `/change`, `/goal` or CLI `work resume` for a separate
   execution decision.

When extending a shared work allowance in `/work`, an active work or unconfirmed cleanup in the
shared lineage is shown before the amount and reason form opens. Once the work has settled, reopen
the allowance action and check the available count. Available units exclude spent and reserved
units. The resume menu shows both available counts in its request inspection option.

Review the original and proposed counters and shared scope before confirming. The listed family
members can be a partial preview. The displayed total and omitted count explain its limit. Cancel is
the default for the final allowance-extension choice. Explicit confirmation changes only the
selected allowance. It does not resume work or extend goal turns.

If a new managed request is blocked by an active ordinary conversation's shared execution allowance,
`/work` offers that allowance review directly. Extending it keeps the original request for a
separate start.

## Finish a project switch

When a project switch is held, `/project` opens recovery for the selected destination. You can open
the destination in an independent conversation, inspect the reason, or retry after the hold
resolves. Closing recovery returns to the same draft. Use `/error` to reopen it. If a response is
still running, it continues in the original project.

If the response finishes while recovery is open, making a choice from the old menu brings up the
current recovery and asks you to choose again. Successful completion moves the old hold to previous
errors. A failed response shows its own diagnostic.

When a dependency holds a project switch, the notice identifies the related conversation. Recovery
shows the project you tried to switch to and why the conversation stayed in its current project.
Open **Error details** for the technical code and original records. **Delegated task waiting to
start** means that the assignment is queued and has no work record yet.

When one unstarted assignment can be reviewed, `/ready` offers **Review the unstarted delegated
task** in the coordinator or task conversation. Open it to read the original request. Back returns
to readiness. Cancellation requires a separate confirmation. In recovery, the actions to open the
destination independently or retry the switch appear above the related conversations.

Choose **Open related conversation** for the task or coordinator you want to inspect. If that choice
changes while recovery is open, the menu asks you to choose again and keeps the project you
selected. If the switch reported several related conversations, the menu offers each one that still
has a current hold, up to the same eight recorded waits shown in the details. Navigation keeps both
drafts.

If a dependency or related conversation cannot be read, use **Refresh recovery choices** to read the
same hold again. The requested project stays in recovery even when the first lookup fails. You can
still open the related conversations that are readable.

In the related conversation, use the displayed shortcut to open the conversation navigator.
It highlights the original conversation while both conversations remain in their original scope.
Check the selection and confirm to return, or press Escape to stay. After leaving the related
conversation, you can still search by the ID in the hint. Once the hold is resolved, you can retry
the switch in the original conversation.

If the delegated task has not started and has no work ID, open `/error` in its coordinator or task
conversation. **Review cancellation of unstarted delegated task** shows the exact task, queued
request and result wait.

Back leaves it unchanged. Explicit confirmation cancels only that task and its queued request.
Parent and sibling work, existing parent continuation intent and any cleanup obligations remain.
Then choose your next action separately. Already admitted or ambiguous tasks show a hold and keep
their original work recovery. Do not reset the application merely to clear a queue.

When recovery says an original external operation needs review, inspect that operation from the
recovery menu. Choose **Open the repository operation blocking this switch** when offered to inspect
the original directly. **Inspect retained repository operations** opens the full `/repo` browser and
is also available when there is no single readable original.

If the original work status or repository operation cannot be checked, the recovery menu says so and
still offers general work or repository inspection. You can open the selected project in an
independent conversation, or retry the switch to check the current hold again.

## Recover a conversation or assignment

### Start an investigation after restoring its folder

If the project folder disappears or is replaced before a delegated investigation starts, the
original request and any result wait stay queued. Restore the original folder at its registered
path. Creating another folder at that path won't work. Restoration alone starts nothing.

1. Open the original task conversation with `/resume TASK_CONVERSATION_ID`. The coordinator's
   cancellation review shows the task ID and the command to open its conversation.
2. In the task, open `/ready` and choose **Review the unstarted delegated task**, or open `/error`
   and choose **Review unstarted investigation**.
3. Choose **Review original investigation**. Check the project path, instructions, model, runtime
   and coordinator. Gitjig will read a fresh snapshot of the restored folder.
4. Choose **Start original investigation**. This runs the original queued request and consumes
   execution allowance. Back leaves it queued. The editor keeps your draft. An authorized waiting coordinator
   may continue automatically after receiving the result and make further model requests.

This action is for a task with no prior work or history. It requires the original model binding,
an active runtime and a current delegation. If the coordinator has changed direction, inspect
the original conversation. You can still review cancellation separately when the task is unstarted.

### Inspect the coordinator and original result

Coordinator status distinguishes an idle conversation from its cancelled work or assigned task. A
new request to wait for a cancelled or unavailable original task returns its outcome and recovery
guidance without ending the current turn. A completed label with no readable original result also
requires inspection instead of waiting. Recovery remains a separate explicit action on that original
task.

Restoring admission does not start the task. It still needs explicit reentry before waiting for its
result. An idle conversation alone does not establish readiness to resume it.

If gitjig stopped during the first project snapshot, reopen the original coordinator conversation
and inspect the stopped assignment in `/result --delegated`. When there is no published result,
give the coordinator a follow-up such as “Continue this same assignment with its original
instructions.” A saved baseline stays in use. If no baseline was saved, check the project folder
first. Capturing it again uses one more execution attempt. Reopening alone starts no work.

If the controller stopped before a role received its input, the reserved attempt still counts.
Check the original task in `/result --delegated`. Give the same coordinator updated instructions
for that assignment. If you sent a correction in the task conversation, ask the coordinator to
apply it without retyping it. The coordinator can use the current `reentry` from
`conversation_status` with those instructions. The next attempt uses the original task's remaining
allowance and checks the correction independently.

If gitjig closes after the coordinator accepts your instructions but before the task starts,
the instructions stay with the task for assessment. Check the same task ID in
`/result --delegated`. If your next message is already in `/inputs`, review and retry it there.
Otherwise, ask the coordinator to continue that assignment. Reopening alone does not send
either message.

If you interrupted the coordinator after it assigned the change, open `/inputs` in that
conversation. Check the listed `/work` IDs before retrying the original message. To give
different instructions, withdraw the message and ask to continue the same task. If you already
queued the new instructions, select them in `/inputs` after withdrawing the first message. Withdrawal
leaves the task, earlier results, pending obligations and spent allowance in place. If a task
is still running or its cleanup cannot be verified, recovery stays on hold.

For a blocked delegated change, give follow-up instructions in its original coordinator
conversation. If the original instructions still apply, ask the coordinator to resume the exact
assignment using the resume entry from `conversation_status`. If you have new evidence or a
correction, include it in the follow-up and ask the coordinator to reenter the same assignment using
its reentry entry.

If you already sent the correction in the assigned task conversation, open its receipt in
`/inputs` and choose **Open original coordinator** when available. Ask it to continue that same
assignment. You do not need to retype the correction. Opening the coordinator starts no work.
After independent assessment, the original feedback stays in history and no longer holds a
project switch. Missing or changed evidence keeps the request pending.

The new direction goes to independent assessment. For example, if a passing check also passes with a
faulty implementation, describe both observations and the missing assertion. The original pass stays
in history. **Review failed checks and replan** requires a recorded failed check. A counterexample
found separately belongs in the new direction.

Complete any owner action reported for the original work, then return to the same coordinator to
continue. If workflow rules need review or restoration, your follow-up stays in the coordinator
conversation. After the owner action, ask that coordinator to continue with the retained feedback.

Run `gitjig change inspect --work WORK_ID` to check a previously reviewed change. When new
directions are pending on that delivered work, `phase` shows `BLOCKED` and `reviewReady` is `false`.
The earlier `REVIEW_READY` checkpoint remains in `recordedPhase`. In the terminal, use
`/result WORK_ID` to see which directions are pending and `/work WORK_ID` to check whether the same
task can resume.

If the requirement itself changed, state the change as the owner on the original work. An agent’s
description of your intent cannot authorize a new requirement.

### Cancel or recover the original conversation

Ordinary owner and delegated investigation work have a **Review cancellation of this original work**
action in `/work`. Read the exact work, source and cancellation scope. **Back without cancellation**
is the default. Cancellation uses the original work and epoch, preserves history and spent
allowance, and does not undo external effects. A new direction or changed source during review
requires a fresh review.

For a cancelled or interrupted ordinary owner conversation, select its original work and choose
**Review original conversation admission recovery**. Enter an owner reason, read the full review and
confirm **Recover this original conversation admission**. The default is **Back without recovery**.
This restores the same independent owner's work without running a model or renewing a grant.

A settled cancelled wait is archived and its automatic continuation is disabled. A previously
consumed continuation left in older state can also be archived when its original wait, successor and
result records prove that it was consumed. Arbitrary inactive flags cannot clear it. In either case,
its cancelled children, dependencies and unresolved obligations remain.

Open the original conversation and submit a separate ordinary input to continue. Physical history
verification is pending until that input is dispatched. Missing or changed history still refuses.
Pending inputs, goals, unsettled cleanup, changed history/session pointers and delegated/context
work remain held. This entry is distinct from CLI `work resume`, which handles investigation and
command work.

Existing ordinary lineage ceilings have a separate reviewed
[grant-renewal route](integrations.md#renew-authority-after-original-work-recovery). Restoring
admission does not renew them. Owner-route reauthorization of native-origin integrations remains
unsupported. Renewing a ceiling does not restore old native, assignment or context authority.

### Reconnect a change after editing project protection

If you asked a question and then started a change in the same project conversation,
editing [project protection](local-development.md#protect-project-paths) can interrupt both
the conversation work and the change. Keep the original change ID, even if you received
another ordinary reply afterward.

If you switched this conversation to a different project, use `/work WORK_ID` to
review returning to the original project. You can also select it with `/project PROJECT_ID`.
If the switch is held by an unsent message, open `/inputs` first. Withdraw only messages
you no longer want delivered. A message submitted for the other project stays separate
from the original change. Returning preserves your draft and starts no work.

1. Open `/work WORK_ID` for the change and choose **Review the original conversation after a protection change**.
2. Enter a reason and check the original request, project, current protected paths and pending
   message IDs. Back leaves the work unchanged. **Reconnect this change** verifies the retained
   conversation history. It leaves the earlier work interrupted and starts no execution.
3. If messages are waiting in `/inputs`, review them in the original conversation. Withdrawing
   delivery keeps the instructions attached to the change for independent assessment.
4. Use `/change resume WORK_ID` to continue the same change. The new policy applies.
   A protected path that already differs from the original capture still blocks planning.

This route is for a change you started directly after your own ordinary work. The project,
original sources and session history must still match. Restore missing history and settle any
active work or cleanup first. For a [delegated change with pending feedback](managed-changes.md#resume-or-cancel),
open `/inputs` in its task conversation. A separate cancellation or unfinished goal needs its
own recovery. Reconnecting preserves spent allowances and grants no new delivery authority.
Another protection edit requires a new review. If a later reply still belongs to an earlier
version of the change, use `/new project` for a separate question. The original draft stays
in the earlier conversation.

### Recover a clone, fork or inherited assignment

After restoring an independent original ordinary root, use `/work` on an already admitted direct
clone/fork and choose Review retained context admission recovery. Enter a reason, review its
original source, ceiling, shared allowances and history checkpoints, then explicitly confirm. Back
is the default. Gitjig verifies both retained native histories before restoring that same context
admission.

Missing or changed history, unfinished cleanup, pending input/goal or unrelated assignments keep it
held. This action runs no model and creates no task, grant or send. Continue with a separate input
afterward. Renew any stale original grant separately in `/repo`. Old descendants stay held, and
another root cancellation invalidates the restored context.

Nested contexts, cancelled inherited assignments and changed source-root identity require their own
recovery.

A direct clone/fork coordinator that was explicitly cancelled while waiting for one original
inherited task can use the same `/work` recovery action. The review identifies the cancelled task
and wait. Recovery archives and withdraws only that wait. The original task and dependency stay
cancelled.

In the restored coordinator conversation, ask it to inspect and recover that exact original task
with `conversation_status` and `conversation_recover_assignment`, then inspect the target again
before explicitly reentering it with `conversation_assign`. A new owner input may advance the target
direction. No replacement task is created.

Nested contexts, multiple waits, previously recovered/reentered tasks and tasks with native
operations remain held.

If that original inherited task lost its process during initial implementation, restore its selected
runtime and reconcile its owned execution before recovering the coordinator. Preserve its
interrupted run, native history, partial staging and findings. Missing producer history blocks
replacement. Restore the exact file before explicitly retrying the same assignment.

Replanning and endpoint review consume additional allowance. Use a separate reasoned `/work`
allowance extension when needed. Recovery does not reset prior use. This route covers the initial
implementer before an accepted candidate, not arbitrary later cuts or uncertain external sends.

A cancelled governed task that the root coordinator assigned is not restored with its root. After
you recover the root, ask its coordinator in that conversation to recover the original task.

The coordinator first uses `conversation_status` on the original assigned conversation to observe
`workEpoch` and `directionRevision`, then supplies those values, the original assignment and a
reason to `conversation_recover_assignment`. A conversation without bound work reports a null work
epoch. Inconsistent bound-work metadata is refused. Recovery rechecks the observed values against
current authority before mutation.

Only a direct, non-context task of the same root, with settled producers and cleanup and no pending
input or goal, qualifies. Recovery keeps the original task, model and allowance use, and it does not
run the task.

If you sent feedback in the assigned conversation before cancellation, open that conversation in
its original project and check `/inputs`. An independently assessed message can still have an
undelivered copy there. Review each such message and choose **Withdraw conversation delivery only**
to settle that copy. The original message, files and any assessment stay on the task. Back leaves
delivery unchanged. The task stays cancelled until the coordinator separately restores it.

Your messages to the root since the coordinator turn that made the original assignment are attached
to the task exactly as you wrote them, and they stay held until an independent source-fit decision
accounts for them. Later root messages are attached in the same way until the task publishes a
completed result. The coordinator must then explicitly reenter the same assignment with the returned
direction revision.

Recovery does not restore cancelled dependencies or descendants and does not reauthorize an old
integration operation. If the task had an unsent integration that your cancellation withdrew, first
renew the original grant in `/repo`. After the recovered task completes again with current
procedures, the coordinator can request integration of the same task and receiver again.

Gitjig then reuses the same operation and allowance, records the change and queues that original
integration again. It then follows the normal agent integration path, which prepares it and can send
it under the renewed grant, exactly as a new agent integration would. Messages you send to the root
after the task completed are part of the coordinator's current request, not held on the task. An
operation with any possible send must be reconciled instead.

### Inspect a historical pending wait

Old structured-result callbacks could leave a result wait pending after an accepted completion. An
explicit resource reclaim (including a reviewed project change) can reconcile an original outcome
only when its retained publication and source/recipient records prove the correspondence. It runs no
model and creates no result or procedure standing.

Changed-source historical reentries and incomplete evidence remain held for original inspection or
explicit cancellation. A false COMPLETE label with no accepted publication is never treated as
success. Explicit cancellation retains the previous label and history while withdrawing its pending
wait. Completed, resolved historical assignments remain unchanged.
