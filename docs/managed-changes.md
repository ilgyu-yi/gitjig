# Managed changes

Use `/change start` for a software change you want to inspect and hand off. Gitjig keeps one work ID
through planning, independent challenge, isolated implementation, required checks and independent
review. The default destination for this workflow is a review-ready candidate.

A useful request names the behavior, the boundaries and a way to check the result. For example, in a
project that already has a CSV exporter, you could write the following.

> Preserve Korean names in exported CSV files. Keep the current column order and CLI flags. Exercise the existing export command and check that a name containing a comma and a Korean name both round-trip.

You can ask a question first and request a change later in the same conversation.
When the coordinator delegates that change, the team receives your exact request and
any steering or follow-up messages the coordinator has read during that turn, in order.
If the coordinator waits for its own investigations or review-ready changes before
assigning the next change, that task can still receive your request. All the results
must come from the same project as the new task, even if the coordinator started
them on earlier turns. The task receives the messages from the turn that waited.
It uses your wording to check constraints within its assigned scope.

This applies when the conversation has no project or uses the target project. Within
the same project the team also receives the [files you submitted](file-context.md#attach-a-file)
with those messages. For a different project, the coordinator must include the applicable
constraints in its instructions. Attachments stay in the original project.
If the messages are too large to pass on together, you can still receive the earlier
results. Start a fresh conversation with a narrower request to delegate the change.

| Step | Entry |
| --- | --- |
| [Review a new request](#review-a-new-request) | `/change start` or `/change start REQUEST` |
| [Find the original work](#find-the-original-work) | `/change` or `/change inspect WORK_ID` |
| [Inspect the candidate](#inspect-the-candidate) | `/result` or `/result WORK_ID` |
| [Resume or cancel](#resume-or-cancel) | `/change resume WORK_ID` or `/change cancel WORK_ID` |
| [Choose a destination](#choose-a-destination) | **Open result actions** in `/result` |
| [Make the next change](#make-the-next-change) | Choose the delivered folder or checkout before a new `/change start` |
| [Use the shell](#command-line) | `gitjig change list`, `gitjig change inspect` |

## Review a new request

1. Select a [registered project](usage.md#project-and-runtime). If `/change start` opens **Choose a
   project**, select one, then start again with the preserved request. If asked to choose a model,
   do that first and reopen the request.
2. Use **Write a request** or explicitly choose an editor draft that is not a command. Multiline
   drafts are supported. **Configure execution runtime** opens setup if needed. Applying the runtime
   returns to this form.
3. Review the exact project folder, request, model, Docker context, image and endpoint. Choose
   **Open start confirmation**. The default is **Back without changes**. Choose Start to begin.

Backing out of confirmation returns to the entered request. Esc in the request field discards that
separate text. Menu actions preserve your conversation draft. A submitted command clears after
admission if unchanged.

If starting fails before gitjig records the work, reopen `/change start` in the same conversation
and select **Write a request** to recover your last submitted form text. Review it and confirm
again. The form keeps that text in this terminal until the conversation advances or changes
project. For a request you want to keep across terminal restarts, write it in the conversation
editor and choose **Use current draft as the owner request**.

If the folder disappears or is replaced while you write or review a separate request, the form
reopens with your text. Restore the folder if needed, then submit again for a fresh review.
For a command or editor draft, the request stays in the editor. You can use **Select or register
a project** in `/error` to choose a different folder. Confirmation captures the selected folder's
current files.

The work runs in the background. You can navigate while the original view shows progress and the
settled result. Errors stay with that conversation and appear in `/error`.

After you confirm a managed start, the composer shows **Reading workflow rules**, followed by
**Capturing project snapshot**, with one elapsed clock. The snapshot step uses the work’s execution
allowance. When capture settles, follow the current task status or open `/work` for details.

If the folder disappears or is replaced during capture, gitjig stops before planning. A failed
capture uses one attempt. Restore the intended folder and resume the same task. When no baseline
was saved, the resume review shows the folder whose current files will be captured. If the folder
changes identity during review, open a fresh review before confirming. A task that already has
a baseline keeps that snapshot when you resume, even if the working folder is offline.
If gitjig's workflow rules changed after a failed capture, review the updated rules on the same
task. Accepting the update leaves capture pending. Resume to save the baseline before planning.
The task keeps its model selection. While the folder is absent, new sessions use the application's
[message queue settings](session-preferences.md) unless the operation already captured its own.
An unsafe folder or a replacement symlink still requires inspection.

A conversation started with `/change start` can be found by the first line-sized preview of its
original request. An earlier conversation request or a name you set remains the title.

## Find the original work

Open `/change` or **Managed changes** in `/ready`. Filter to the current project or search across
all projects. You can refresh and page through older and newer work. Selecting a row opens details
without running work or changing the draft.

Rows show the recorded phase. Details show the current assessment, next action, original request and
model, and consumed and reserved execution and resolution allowances. Escape returns to the same
filter and page. Back from a Resume or Cancel review keeps you there too. Both actions can find work
through this list without an ID.

`/change inspect WORK_ID` shows the current hold and recorded technical details for that work. When
the assessment cannot be read, it opens the retained result for inspection. Direct Resume or Replan
can open the same original work recovery before you choose what to do next. Use its `/work` route to
review the actions available now.

When a pane shows unread notices, press **F5** or use `/notifications`. Terminals that report F-key
presses and releases separately open notifications on the initial press. Results and changes in
owner direction appear before routine conversation links. A role name on a link identifies the
attached conversation. Check the result for the outcome of that work.

Select a notice to open its original conversation and inspect the recorded result. The first screen shows the recorded outcome
and where to inspect the original work or repository operation. Scroll down for details.

Press **Enter** to inspect the exact original work or operation when that choice is shown. Press
**Esc** to close the result view. Inspection and any later recovery confirmation are separate. If
the conversation is no longer accessible or its result changes while its history loads, the notice
stays unread. An unreadable notice is identified in the list so other notices remain available.

## Inspect the candidate

Open `/result`, press Ctrl+G then R, or choose **View result** in the original work menu. Use
`/result WORK_ID` for a specific item. Inspection runs no work and applies no files.

1. Check the project, recorded check and review outcomes, incomplete verification and current
   blockers. If repair is needed, the owner conversation points here. Follow the recorded recovery
   step before assuming a retry is available.
2. Compare the request with the saved candidate location, changed paths, checks for that candidate
   and verification plan, and attributed review evidence. These are retained observations. The
   original folder may have changed.
3. Press Enter on **Open result actions** to inspect the available next steps. Esc closes the
   result. Backing out of an action returns to your place in the result.

A delegated result retains the candidate, recorded checks and review with a `/work WORK_ID` link.
Receiving the result applies no files. Large sections report omitted entries. Use CLI
`change inspect` for the full procedure records.

### Browse retained results

Without a linked task or readable original work link, `/result` offers a picker, initially scoped to
the current project. Use the project filter, page controls and refresh in the conversation's
interface language. Closing a result takes you back to the same work menu or list page with its row
selected while available. If a result cannot be read, the diagnostic names the work. Close it to
continue browsing.

In `/result`, **Inspect changed files** opens a file picker and the retained base/candidate
comparison. It also works for held candidates. Your current worktree can differ. This view reads the
saved result only. Binary and large files show their limits, and links and directory changes show
metadata. Escape returns to the same file list, then the result. The list names omitted entries when
its bounded roster cannot show every change.

### Check the verification evidence

The accepted plan can require behavioral cases, a pre-edit baseline and complete file-scope
evidence. Gitjig runs a required baseline check before admitting edits. A passing baseline harness
can demonstrate that the stated defect exists. Inspect the separate scope comparison, candidate
checks and independent review.

If a candidate exceeds the accepted file scope, `/result` or `/change inspect WORK_ID` shows the
allowed paths, unchanged paths and evidence ID. Resume spends remaining allowance on a repair inside
the accepted scope. If that scope conflicts with the request, review the evidence first.

1. Choose **Review file scope and replan** from the result or original work menu when offered, or
   use `/change replan WORK_ID`. Inspect the original request and failed scopes. **Back without
   changes** is the default.
2. Confirm independent reconsideration on the same work. The shell equivalent is
   `gitjig change replan --work WORK_ID` with the original home, runtime and model settings. Pass
   `--home` for a custom home. Replanning preserves the request, checks and evidence, and uses the
   remaining allowance.
3. After adoption, choose **Review how to resume this work** in `/result`. Confirm the original task
   to continue through current checks and independent review.

When verification is unavailable, inspect check and evidence IDs, unresolved findings and any later
interruption. Open `/work` for dispositions and
[recovery actions](work-recovery.md#review-a-blocked-change). Resuming cannot recreate a missing
historical baseline. Reviewer prose cannot replace verification. Typed plans keep typed accounting
across replans. Mechanical nits currently use ordinary repair and fresh checks and review, which may
use up the remaining allowance.

If required consumer checks passed but independent review found missing evidence, **Review missing
verification and replan** can appear in `/result` and `/work`. Review the original finding and
confirm to plan additional cases for the existing checker. If the plan is adopted, choose Resume to
run the new checks and independent review on the retained candidate. The finding stays open until
that new evidence is verified.

## Resume or cancel

Resume keeps the original work, project, model and spent allowances. If a required step has no units
available, inspect the named [shared allowance](work-recovery.md#extend-a-shared-allowance) in the
original `/work`. Planning needs at least one available resolution unit before it begins. Each later
judgment checks the remaining balance again.

When the runtime is the only missing prerequisite, **Configure execution runtime** returns you to
the review with the active Docker context and image after applying setup. Read the original request,
settings and counters, then choose **Open resume confirmation**. The default is **Back without
changes**. Escape preserves the work and draft. Confirm recovery of cancelled or interrupted work
separately. The runtime and model must still be available for execution.

Cancellation names the work and delegated executions it covers, preserves history and cleanup
obligations, and leaves prior external effects in place. Closing gitjig stops and joins managed
operations before releasing account resources.

When you review resume from a different conversation, the first prompt names the original
conversation. Enter on Back keeps you where you are. Choose **Open original conversation and review
resume** to move there and inspect its captured model, original request and remaining allowances. A
separate confirmation starts the work. Both conversations keep their unsent drafts.

If the original conversation now uses another project or has no project selected, gitjig shows
the current selection and the original project. Open the original conversation first if needed.
Choose **Switch this conversation to** the original project to open a fresh work review.
Switching runs the usual project checks. It does not resume the work or reopen a completed goal.

If the original conversation is archived, open its original work and choose **Review restore of
original conversation**. Confirm **Restore and open original conversation**, then review Resume or
Replan separately. Work from a permanently deleted conversation remains available for evidence
inspection.

For work you started with `/change start`, send corrections in the original conversation with the
original project selected. Each new message puts delivery on hold, even after an ordinary reply.
If delivery stops, open `/inputs` and review each queued message. This also works when you
received an answer to the first question and restarted before receiving the next one.
**Withdraw conversation delivery only** stops delivery without starting a reply. The change still
needs to account for that message, even if you switch projects or restart gitjig. A message
submitted after switching to another project stays separate from the earlier change.

If the change advanced since your last conversation reply, that reply may no longer support
another turn. Review the project, original work ID and message. Choose **Save as feedback on
the original change** to keep the correction for independent assessment. Saving starts no
model or task. **Back without changes** keeps the draft here. For a separate question, use
`/new project` to open another conversation in this project.

If an independent assessment already applied a queued instruction to your change, gitjig keeps
the original record in the change history. The next conversation reply addresses a pending
request. It does not send the applied instruction again. If gitjig cannot verify the assessment,
inspect the original work and its retained inputs before continuing.

In the original conversation and project, open `/result WORK_ID` and choose **Open result actions**
→ **Read my pending instructions**. You can read your original messages, including those you
withdrew from conversation delivery, without spending work allowance. File references appear as
you typed them. Reading the messages does not reopen files or release the hold.

Use `/change resume WORK_ID` to have the instructions assessed. New assessments, planning,
implementation and review receive the [files captured with your messages](file-context.md),
including the project's `AGENTS.md` if present at submission. Editing a file later does not change
what you submitted. If gitjig cannot verify a stored file, the change stays on hold. Preserve the
original input and its stored files for investigation.

An explanation can keep the reviewed candidate. A changed requirement calls for a new plan, checks
and review. Files you already copied stay as they were.

For a delegated change, ask the original coordinator to continue the same assignment. When that
coordinator gives the task fresh instructions, the team can check them against your exact messages
from that turn. The same project and file boundaries apply as for the initial assignment. Resuming
with unchanged instructions does not add a request.

You can also send feedback in the idle task conversation with its original project selected. Gitjig records your
message and files on the task without starting a model or replacing the assignment. Choose **Open
original coordinator** in the receipt or later in `/inputs` when the coordinator is available. Your
draft there stays intact. Send a separate request such as “Continue this same assignment and assess
the feedback I left on the task.” Earlier results, checks and used allowance remain recorded.

If you edit [project protection](local-development.md#protect-project-paths) after a task was
reviewed, ask the original coordinator to use the same assignment ID and give fresh instructions
under the current protection. If feedback is waiting, you can reach the coordinator through
`/inputs` in that task. If gitjig cannot verify the interrupted assignment, inspect the
original work from the receipt. The earlier result stays in history. Check `/work WORK_ID` for
the new assessment before delivery. A candidate that already changes a protected path still
blocks planning.

The new instructions require independent assessment before current completion can be reported. They
do not extend the budget. If allowance is insufficient, inspect `/work WORK_ID` and review a
separate owner extension.

## Choose a destination

Review readiness does not grant publication or merge permission. Branch delivery, issue or PR
publication and PR merge each have their own authority checks and confirmation. Use `/repo` for
their separate records.

### Copy reviewed files

For a current review-ready capture without Git administration or dependency links, **Copy reviewed
files to a new folder…** opens an owner-reviewed file copy. See
[Reviewed folder copy](integrations.md#copy-reviewed-files-to-a-new-folder) for destination
requirements, complete disclosure, confirmation and partial-output history. Folder copying does not
start or verify the application. Choose [Work in this folder…](integrations.md#continue-development-in-a-copied-folder)
on the completion screen to open a separate conversation while keeping the original project and
work in place.

### Save a branch in the original project

After viewing `/result`, choose **Review branch-save options** to review and save that exact managed
result in its original repository. If it belongs to another project, use **Open branch saves for
this result** to continue or Esc to return to the result. Cancelling preview preparation returns to
the branch and Git settings for an explicit retry.

If pasted control characters or line separators prevent a branch or Git path from being shown on one
line, the input keeps its previous editable value for correction. `/save WORK_ID` also opens the
work’s save menu. Choose **Review original branch saves for this work** there, or use `/save list`
to find requests across work. If a selected result cannot open, Escape returns to the same list
page.

If a prepared preview cannot open, its diagnostic identifies the preview and work. When that preview
already has a verified save record, opening it shows the recorded branch and commit even if the
preview files are unavailable. Continuing a save or checking its outcome requires a separate action
and the original preview material. Escape returns to the same preview list page.

The diagnostic offers original branch saves when it can verify the work and source and find recorded
saves. Use `/save history WORK_ID` to inspect the original saves directly, including when the
current result cannot open and the original scope is still verifiable. If the work or its registered
source changes while the history is open, reopen the history to review the current scope.

If a selected save record cannot open, close its diagnostic to return to the same history page. When
the work has a previous save, choose **Review original branch saves for this work** directly in the
result actions to inspect prior outcomes and eligible result checks. When you close the save result,
the editor shows whether the original save was confirmed or still needs attention. If you checked
the result, the menu and closing notice also show the last recorded check. A different commit means
the branch pointed elsewhere at that check. The original save record is preserved. Reopening it
does not query Git or spend another execution unit.

The save result shows the branch and full recorded commit after confirmation. For an uncertain or
stopped save it shows the intended branch and commit. The save leaves current working files and the
selected branch in place. Whole-file additions require complete disclosure and explicit consent.
In the file viewer, `\t` denotes a tab, `\\` a literal backslash and `\u202e` a right-to-left
override. These display escapes leave the saved bytes unchanged.
Choose **Open save options** with Enter. Escape closes the review.

During whole-file review, Enter advances or completes the file on the content screen. Escape returns
to the save review with that disclosure incomplete. See
[Source result saving](integrations.md#save-a-result-to-a-new-branch) for scope, original-result
checks and allowance costs.

### Deliver to a registered receiver

In a review-ready `/result`, choose **Open result actions**. When a matching prepared delivery is
available, the overview points to **Review prepared branch delivery**. Sending still requires a
separate confirmation. **Review branch-save options** reviews a branch in the result project.
**Choose a delivery receiver** opens delivery to a registered receiver for that exact work and
project.

The scope menu shows the result project and the current conversation project. Choose **Review
receivers for this original result** to continue, or inspect the exact result and source details.
The receiver list shows the result project’s registrations and identifies each receiver by local
path or GitHub repository alongside its branch. Local bare receiver registration and its path editor
follow the conversation language.

Enter paths, full branch refs and pinned commit IDs as they appear in Git. Back leaves the work and
draft in place. On the selected receiver, **Review first branch delivery preparation** opens
preparation. The review starts with any current blockers. Press Enter on the final page to open
preparation confirmation or recovery options. Escape returns to the receiver list.

Once the work has an original integration there, **Review existing branch delivery** lets you
continue or inspect its outcome. If there are multiple originals, choose the exact one. Branch
delivery, issue/PR publication and PR merge have separate authority checks and confirmations. When
this work has a previous delivery record, choose **Browse delivery records** from the result actions
to open its list directly.

You can also use `/repo deliver WORK_ID history`. This direct route can read preserved deliveries if
the current result cannot open, provided the original work, source and project record can still be
verified. Open a recorded operation to see its phase and outcome. If its outcome is uncertain, an
available reconciliation review checks the original receiver after separate confirmation. Back
returns to the same result.

If this work has a retained PR handoff, **Review PR handoff history for this work** opens those PR
records separately from branch delivery, including when the current candidate needs attention.

## Make the next change

If the current conversation already has work, leave your next request in the editor. Press your
command key (Ctrl+G by default), then N. Choose the action that matches your draft.

- For `/change start REQUEST`, choose **Copy change draft**. Submit the copied command to open
  the usual start review.
- For a plain request, choose **Copy request draft**. Press your command key, then `/`, search
  for `/change` and choose **Start a new managed change** → **Use current draft as the owner
  request**. Submitting the plain draft directly sends a conversation message.

Both actions open a separate conversation in the same project with its saved defaults. Check the
project and model before starting. Both editors keep the full text. Copying starts no work and
attaches no files. A plain draft starting with \`//\` keeps both slashes in the editor. The review
shows the single literal slash that the managed request will use. Shell commands and other slash
commands are excluded from the request picker.

To continue in a **different registered project**, choose **Copy draft to another project…**
from the same menu. Select the destination, review its full folder and the exact draft text,
then choose **Copy text and open**. Esc before confirmation leaves only the original draft.
The new conversation uses the destination's saved defaults. If you later send an ordinary
message, [file references and project instructions](file-context.md) come from the destination.
Check them there before submitting. **Another registered project…** opens an empty editor.

To return to a [previous copy](integrations.md#continue-development-in-a-copied-folder), open
`/result WORK_ID` and choose **Work in a copied folder…**. Review the current files at that destination.

For a **saved branch**, open `/save history WORK_ID`, select the saved request and choose **How to
start the next change**. Choose [**Compare current checkout…**](integrations.md#find-an-original-preview-or-save-request)
to check the selected project's HEAD against the saved commit and inspect local edits. Saving
leaves the selected branch, index and working files unchanged. Protect local edits
and select the intended commit using Git. For parallel development, a separate full clone with its
own `.git` directory supports another branch save. A linked worktree supports local inspection but
cannot serve as the source for that save.

If the current conversation already uses that project, `/new project` opens a separate conversation
there. From another conversation, use `/new project PROJECT_ID` with the recorded project ID
to start with its saved model defaults. To register a new clone, use `/new root` and then
`/project`. Open `/local` → **Inspect Git changes and history** to check the folder, branch,
HEAD and local changes. Submit `/change start` in the new conversation and verify the new candidate
against its own requirements.

## Command line

Start with `change start`. Use `change run` or `change resume` to continue the original change.
These operations need the registered project, request, model and runtime. Inspect the actual
endpoint with `change inspect`.

A planning failure points to the original role diagnostics and remaining allowance. Inspect that
failure before choosing a same-work continuation. A timeout alone does not call for different
requirements or verification cases. For unconfirmed cleanup, inspect the recorded stage and original
execution in `/work WORK_ID`. A missing-container message alone cannot settle uncertain creation or
an unknown native process outcome.

The command-line registry is `gitjig change list --home PATH`, with optional `--project ID`,
`--limit 1..100` and `--before WORK_ID`. Use the returned `nextCursor` with the same project filter
to read the next older page. To change projects, start at the first page with the new filter.
Listing works without a model or engine and bypasses saved startup configuration, including invalid
setup.

It does not reconcile interrupted work or reset allowance. Use `change inspect` for a selected
work's current detail.

The following `gitjig change` commands return a compact JSON status by default. They use
`format: "change-status-v1"` and include the current state, next action, blockers, selected
versions, allowances and record counts.

- `prepare`, `start`, `run`, `resume` and `replan`
- `activate` and `refresh-criteria`
- `extend-resolution` and `configure-allowance`

Add `--details` to the command to get its full snapshot, including `versions`, `launches`,
`checks`, `occurrences` and `dispositions`. The flag affects only the reply. It leaves execution,
stored history and exit status unchanged. Use `change inspect` for a full snapshot of the current
state, which may have changed since the command ran. Other command families such as `work` keep
their own output formats.

### Restore a failed delegation activation

If owner-delegation activation fails after a change is created, keep its reported work ID. Restore
the original `--delegate-integrations` and `--delegate-publications` selections, then run
`gitjig change activate --home PATH --work WORK_ID --epoch CURRENT_EPOCH` with those selections.
Integration selections also require the explicit `--git-binary` profile.

The command installs both grant families together and reports the same work. It does not run a
model, load saved runtime/bridge setup, dispatch an external action or reset allowances. A different
profile is refused. If capture or cleanup is unfinished, first reopen normally to reconcile its
retained run, then inspect the current epoch. Unknown cleanup must be resolved before activation.

For cancelled/interrupted pending work, add `--resume-cancelled true` only when you intend to make
that original work active again. Execution remains a separate explicit action. Repeating completed
activation preserves the original grants and usage. Work created before captured activation profiles
uses its existing explicit recovery route.

In the terminal, choose **How to activate the original work** in `/work WORK_ID` for the command and
original profile requirements. If you try `/change resume WORK_ID` while owner activation is pending
and there is no active runtime, it opens the same instructions. Close the current session before
running the shell command. After activation, reopen gitjig and review resume separately.
