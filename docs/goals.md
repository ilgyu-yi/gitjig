# Goals

A goal keeps an objective, an explicit completion endpoint, observable completion criteria and a finite turn allowance on one conversation. It survives restart and compaction. It does not grant access, extend delegated work budgets or bypass repository rules. A conversation can have one unfinished goal. Creation requires an idle conversation without pending input, one to 16 criteria and a positive safe whole-number turn allowance (default 256, configurable at startup). Completed and cancelled goals remain inspectable.

If starting a goal is your first request in an unnamed conversation, the conversation title uses its original accepted objective. New goal start and automatic continuation entries show a short localized line rather than internal model instructions. Your answers and the original model history are preserved. Existing names and earlier requests keep their titles. You can give the conversation a different name with `/name`.

In the conversation UI, use `/goal create`. Enter the objective and one or more criteria. Choose **Save goal · 256 turns**, or **Set a custom turn allowance** to use another limit. Before saving, explicitly choose its completion endpoint: **Response**, **Reviewed software change**, or **Landed software change**. A project conversation suggests a reviewed change; the selection remains yours. Creation saves the goal without running a model. Select the conversation model with `/model`, then use `/goal start`. The goal runs in the background. You can switch to children, use split view and continue to read or give instructions. Each pane shows its own goal state, consumed turns and next action.

If the conversation cannot accept a new goal, gitjig explains why before asking for its definition. Open the existing unfinished goal, inspect retained requests or review conversation setup as offered. Back preserves the draft. Recovery does not create a goal or submit the creation command; choose creation again when ready. Completed and cancelled goals keep their details and linked work accessible during recovery.

Use `/goal` to inspect the goal and choose an action. The overview keeps Return without action selected and shows the objective, state, used goal turns and current next step. **More goal options** contains revision, optional allowance changes, setup and cancellation. Escape from those options returns to the same overview. Completed and cancelled goals keep **Inspect linked work** available when their original links exist, so their work and results remain reachable before creating another goal. `/goal pause` stops and joins its current goal turn. `/goal resume` explicitly restarts a paused, interrupted or waiting goal after reconciliation. To resume a request already queued, review its full retained text before resuming. **Enter** advances the review or opens confirmation, where Back is the default. Choose **Continue with this original request** to proceed. **Escape** closes review and keeps the request and draft. If several requests are pending or delivery is unsettled, choose **Inspect retained requests** to see the original records. Closing the list returns to the goal menu. Inspection preserves the draft and uses no goal turn. `/goal revise` changes the objective or criteria while the runner is quiescent. `/goal extend` adds turns with an owner reason. Revising the objective or criteria records pending findings as `owner-superseded` with the owner's reason, invalidates the old proposal and returns the goal to READY. This preserves the reported issues; it does not claim they were repaired. Neither operation resets consumed turns. `/goal cancel` stops goal coordination; delegated work retains its own lifecycle and explicit cancellation controls.

The `/goal` menu separates **Inspect goal and completion evidence** from actions. Choose **Review goal setup** to repair a missing prerequisite through `/ready`, then return to the goal for a separate Start or Resume. If a project goal is otherwise ready to start or resume but needs an active runtime, choose **Configure execution runtime**. Applying it returns to the same goal. Choose Start or Resume when ready. Goal turns and the draft are preserved during setup. Running or dependency-waiting goals offer Pause before editing criteria or extending turns. When goal turns are exhausted, **Add goal turns** is available; it does not extend a child or work allowance. Completed and cancelled goals retain their details and can lead to a new goal when the conversation is idle. Cancelling through the menu explains its scope and defaults to Back. Choosing or closing inspection starts nothing; final execution and recovery checks still apply when an action is selected.

If you type `/goal start` or `/goal resume` and its model or account needs setup, the setup opens before execution review. Return when ready and submit the preserved command again. A single original request queued before the goal's first turn can keep its text and file references while you select the first model. Model selection starts nothing and does not make that request available for ordinary Retry or Withdraw; continue through the goal's original request review.

On the first Start in a fresh independent owner conversation, gitjig retains the accepted objective and criteria as the original owner input. Explicit startup integration/publication/merge grants apply through the usual owner-work admission; automatic continuations and goal review receive no new authority. If first admission fails, resume with the exact retained input and original grant configuration. Pause preserves that input. Revising or cancelling before any admission withdraws only that goal-owned queued input, keeps its original source and owner reason, and does not refund or dispatch anything. A revised goal needs a separate Start.

The `/goal` inspection shows criteria, plan, next action, attempt summaries, review conversation ID and the pending-finding count. For full finding IDs, descriptions, dispositions and retained attempt/event data, use `gitjig goal inspect --goal ID`. Use `/resume REVIEW_CONVERSATION_ID` to open the review conversation.

The conversation shows the goal's current state and turn usage in the interface language. Owner questions and dependency directions stay visible. Routine progress and review reports use a compact **Provisional report recorded** line; recording a report does not complete a goal. Use **Ctrl+O** or the tool card's existing detail control to inspect the original arguments and result. The goal's current completion state and retained completion review remain available through `/goal`.

For a goal that has stopped with no turns left, `/goal` shows the used and allowed turns and whether you can add more. Check the recorded evidence before attempting to resume. Adding turns leaves the original recovery and evidence checks in effect.

When an author turn or independent completion review stops, use **Inspect goal and completion evidence** to see the last recorded run diagnostic if one is available. If exactly one linked work has a pending request, choose **Open work with a pending request** directly from the goal menu. The same action remains available from its details. For several linked works, use **Inspect linked work** from the goal menu.

Goal creation offers **Save goal · 256 turns** with the standard default. A startup override changes the displayed value. Choose **Set a custom turn allowance** to enter a different limit. Saving keeps the goal ready for a separate Start. The optional allowance field starts empty: press Enter to use its displayed default, or type the entire number you want. It does not append your input to a prefilled default. Goal turn allowance uses whole numbers and counts admitted author and completion-review turns separately from original work/child allowances. If you enter an invalid number, correct that field without re-entering the objective or criteria; Cancel saves nothing. Extensions retain prior use and must keep the resulting total within the supported safe-integer range. Changing the goal while a form is open requires reopening its current controls.

If an objective, criterion or owner reason is empty or too long, correct that field without re-entering earlier answers. The field explains the problem and preserves the rejected text. Goal text fields take one line. A paste containing line breaks or tabs is refused without changing the current field; edit it or paste a valid line before submitting. Cancellation saves nothing. To revise an existing multiline definition, use `gitjig goal revise` in the command line; the one-line editor leaves that definition intact.

When a settled goal asks for your input, type your answer in the same composer. **Enter answer and continue goal** saves that answer and continues the same goal within its remaining turns. It does not start a separate ordinary response or ask you to confirm that same answer again. If setup or the allowance prevents continuation, **Enter save this goal answer** preserves it and opens the goal controls. Repair or add turns separately, then use `/goal resume` to review and confirm the saved answer. Back keeps it queued. The composer shows **Goal request saved · /goal** while that sole saved request waits. Open those controls to check setup or allowance before resuming; the earlier question remains in the conversation. A changed or unavailable question keeps your draft for goal inspection. If you type more, switch conversations or close the application while the answer is being saved, the queued answer remains available through `/goal resume`; it does not interrupt the newer draft or continue automatically on reopening.

## Execution and completion

The `response` endpoint uses the criteria and independent completion review. `review-ready-change` also requires an attributed current governed change with a candidate that differs from its base, passing candidate checks and a separate usable software review. `landed-change` additionally requires confirmed merged-candidate correspondence for that same current candidate; preparing a PR handoff does not satisfy it. These are minimum evidence gates; a reviewed change alone does not establish an operating application. The independent reviewer still decides whether the criteria and meaningful intended outcome were met. An endpoint choice grants no action or merge authority.

Older goals without a declared endpoint keep their original evidence and results. Before another Start or Resume, choose **Choose completion endpoint** in `/goal`, or use `goal revise --endpoint` with the retained objective and criteria. Selecting only the endpoint revises the definition, preserves pending findings and consumed turns, and starts nothing. An unadmitted queued start for the previous definition remains retained as withdrawn; a separate Start admits the revised definition. Admitted original work and input retain their existing recovery path. Historical completion records are not reinterpreted as software delivery.

An author turn can plan, act through existing tools, verify, ask for input or propose completion. A prose progress reply continues within the allowance. If a turn depends on a child result, the goal waits for that result before continuing. If the author finishes its turn and reports that it is waiting for an external result, check the recorded reason in `/goal` and choose **Resume this goal explicitly** when ready.

Start and Resume tell the author which objective, criteria and finite limit you explicitly continued. Automatic turns share that recorded decision. The author also receives current linked-task metadata separately from historical failures, so an older failure is not presented as a new execution failure. This context does not bypass task checks or guarantee a retry; a real missing prerequisite can still require your input. Older retained attempts without this attribution say it is unavailable. Large model-facing status responses explicitly identify omitted fields; full retained goal details remain available through goal inspection.

For a direct managed change, an existing authorized wait can deliver a recorded failure after its execution and cleanup settle. The same coordinator then inspects the original failure in another counted turn. The task and result retain their failed outcome; any retry uses the original task's admission and procedure checks. Cancellation, missing or stale results, uncertain cleanup and external-operation failures retain their original holds. Requesting a new wait on an already unavailable task instead returns its recovery guidance.

Completion requires a fresh, distinct reviewer conversation with read-only tools. Application-managed goals use the reviewer override, or the originating author baseline when no override is set. Explicit external profiles keep their original model route; see [role settings](usage.md#models-and-credentials). It receives current criteria and attributed evidence. It does not receive the author's full conversation. A rejected review creates retained findings. A later clean review must explicitly account for those findings. A reviewer can resolve up to 64 findings in one report. When more remain, inspect the pending findings and resume for another independent review. A rejected report interrupted before its disposition carries the new findings into recovery without applying its proposed resolutions. Pending or unavailable child work, stale evidence, unresolved governed checks/reviews and owner direction changes prevent completion. Goal review does not establish merge or publication authority.

The [default allowance](limits.md) can be changed at startup. Both author and completion-review turns count, including original WAIT continuations. An admitted turn is never refunded after cancellation, failure or restart. Each ordinary turn also has its existing provider-request bound. Child/work allowances are separate. A final author proposal without a remaining review turn produces budget exhaustion, not completion.

| State | Meaning |
| --- | --- |
| READY | Saved; explicit start required. |
| ACTIVE / REVIEWING | Author or independent completion review is running or scheduled. |
| PAUSED | The owner requested a pause. |
| WAITING_INPUT | Owner input or an explicit decision is required. |
| WAITING_DEPENDENCY | An original child dependency or a stated external dependency is pending. External waits do not poll automatically. |
| BLOCKED | Execution, cleanup or evidence needs diagnosis and reconciliation. |
| BUDGET_EXHAUSTED | No goal turns remain. Original work budgets may also need separate attention. |
| INTERRUPTED | The goal host ended. Opening the conversation does not dispatch work. |
| COMPLETED | Current evidence and a distinct settled review satisfied the criteria. |
| CANCELLED | Goal coordination ended without a completion claim. |

Cold management inspection reports a Goal left on an exited host as interrupted without changing its saved state or attempts. Normal execution startup records the valid interruption and its event together. If a Goal record or one of its retained attempts or events is unreadable, the CLI Goal list identifies the affected Goal as unavailable. Restore the original record before continuing that Goal.

Normal close and crash recovery retain attempts, input, findings and consumed turns. Inspect the goal, repair any original cleanup/input problem, then explicitly resume. A project change requires finishing or cancelling the existing goal first.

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

The conversation pane shows the recorded reason for a blocked goal. When the original work has no execution allowance left and gitjig can verify the queued goal continuation or explicitly accepted owner input, use **Review original execution allowance** in `/goal` or in the request review in `/inputs`. The work menu shows the current shared allowance and offers an explicit extension. Return to `/goal` to check whether the original request can continue.

## Command line

Use an existing conversation ID. A conversation created with the low-level `conversation create` command has no selected model; select one in its UI or supply its explicit `--model-profile` for execution.

```sh
gitjig goal create --endpoint response --conversation ID --objective 'Explain the observed failure' \
  --criteria '["Cause is supported by retained observations","Remedy is verified"]' \
  --turn-limit 8
gitjig goal inspect --goal GOAL_ID
gitjig goal run --goal GOAL_ID --revision REVISION
gitjig goal list
```

Use the revision returned by inspection for run/resume, pause/cancel, revise and extend. Run/resume uses the conversation's saved application model, including reviewer preferences. An explicitly selected external profile keeps its originating route. Project execution also requires the existing explicit runtime profile. For a fresh owner goal that assigns project work and integrates to an already registered local target, run/resume accepts `--delegate-projects P --max-assignments 2 --delegate-integrations P:TARGET_ID:1 --git-binary /absolute/trusted/git`. These remain finite original owner-entry permissions, not a grant issued by goal completion.

`goal resume --input INPUT_ID` acknowledges an exact pending owner input. `goal create` and `goal revise` require `--endpoint response|review-ready-change|landed-change`. `goal revise` also takes `--objective`, `--criteria` and `--reason`. `goal extend` takes `--units` and `--reason`. `goal pause` and `goal cancel` take `--reason`. Management commands need no model or runtime and do not run pending work. Run/resume prints the final observed goal view: exit 0 means COMPLETED, exit 130 means interrupted by a signal, and exit 2 means another state, including a wait. Management commands return 0 when their requested operation succeeds.

## Continue a completed goal

Use `/goal reopen` or **Reopen this completed goal** under More on the latest
completed goal. Review its original definition, spent turns, completion reference
and your reason, then confirm. Reopening retains that same goal and all earlier
completion evidence. It starts no work and adds no allowance. Inspect its original
work and choose Start separately; a new independent completion review is required.
Reconcile pending input or unsettled original execution first. Cancelled goals and
older goals superseded by a newer goal cannot use this action.

The equivalent model-free CLI is `gitjig goal reopen --home PATH --goal ID
--revision N --reason TEXT`. Inspect the current revision first. Existing work and
its own governed recovery, updated-rules review and allowances remain separate.
