# Deliver reviewed results and manage branch integrations

Choose a destination after inspecting the
[reviewed candidate](managed-changes.md#inspect-the-candidate). A local copy, a new source branch, a
branch update and a PR merge have different effects and permissions.

| Destination or state | Next step |
| --- | --- |
| New, empty location for the reviewed files | [Copy to a new folder](#copy-reviewed-files-to-a-new-folder) |
| New branch in the original repository | [Save a result](#save-a-result-to-a-new-branch) or [find its original save](#find-an-original-preview-or-save-request) |
| Existing branch in another repository | Register a [local bare](#register-or-inspect-receiver-targets) or [GitHub](#register-a-github-branch-receiver) receiver. |
| Existing owner work | [Delegate integration](#delegate-ordinary-integration-to-existing-owner-work), [renew after recovery](#renew-authority-after-original-work-recovery) or [prepare the first operation](#prepare-the-first-integration-for-owner-work). |
| Retained operation | [Find the record](#open-the-retained-list) and [read its outcome](#interpret-recorded-outcomes) before acting. |
| Original is unsent | [Prepare it](#prepare-an-unsent-original) or [review sending a prepared original](#send-an-unsent-prepared-original). |
| Delivery is uncertain | [Reconcile the original](#reconcile-an-uncertain-original) with a read before considering another send. |
| Existing GitHub pull request | [Register the exact PR target](#register-an-existing-pr-merge-target) and review the [handoff](#github-pr-handoff). |

Start managed work with `/change`. Receiver registration, preparation and sending each require their
own review. Updating a branch does not close a hosted pull request.

## Copy reviewed files to a new folder

Open `/result WORK_ID` and choose **Copy reviewed files to a new folder…**, or use
`/save folder WORK_ID`. This owner-local route requires current managed-result eligibility and the
complete supported captured tree. The menu checks the complete roster, including unchanged entries,
before asking for a destination.

Captures containing Git administration or dependency links refuse as a whole without silently
excluding files. An unknown roster remains unavailable. Eligible captured Git projects retain
[branch-save review](#save-a-result-to-a-new-branch). Known copy refusals use the conversation's
English or Korean interface language, with exact technical diagnostics in details. This shape check
grants no current readiness.

Enter an absolute path for a new folder. Use the existing parent folder's full path with the
exact capitalization on disk, even on a case-insensitive volume. Keep it separate from
application storage, registered projects, registered local Git receivers and Docker or bridge
paths, including saved paths that are currently missing. An unrelated offline folder is fine
when its registered path is unambiguous. If a broken link has replaced a registered folder or
one of its parents, restore the original path before retrying. If startup settings change during
review, review the destination again.
Existing destinations are never replaced. Review every page of the
complete captured file roster, including hidden and binary files, and check its privacy before
separately confirming the copy. The copy verifies every file against the reviewed capture before
reporting completion.

It preserves the original project and grants no integration or publication authority. It does not
start or install the app, execute its startup instructions, or verify operation from the
destination. Read the result's startup instructions before use; file correspondence is separate from
application operation and task completion.

**Inspect previous folder-copy attempts** and `/save folder-history WORK_ID` retain the original
destination and outcome after reopening, including when current result readiness is held. An
incomplete or unknown attempt may leave partial files; inspect it rather than rerunning it. A
separately reviewed new copy needs another absent destination. The profile retains at most 32
attempts per work.

Folder copy accepts up to 100,000 entries and 512 MiB in the complete capture, even when the project
permits larger captures. Reaching the attempt bound refuses before another destination is created
and never prunes old evidence automatically.

### Continue development in a copied folder

In an owner conversation, choose **Work in this folder…** on the copy completion screen to use
that destination. Closing the screen keeps the copy without registering a project.

To return later, open `/result WORK_ID` for the original work and choose **Work in a copied
folder…** from the next actions. Only completed copies appear here. If there is more than one,
choose the destination you want. Check the full path and the original candidate on the review
screen. The copy record identifies a past delivery. Inspect the current files before using them,
especially if the folder has since been edited or replaced.

For a new project, type an ID or leave it blank to accept the suggestion, then choose
**Register this folder**. Going
back before confirmation leaves the folder unregistered. After registration, **Back · keep registration** keeps the
project available for later. If the folder is already registered, gitjig reuses its registration
and asks which project to use when several share the path.

Choose **Open an independent conversation** to start with that project's defaults. The original
conversation, draft and work stay in place. Use the displayed `/resume` command to return. No
request is sent automatically. Start the next change with `/change start` and verify it against
the current files. Earlier checks and review apply only to the original candidate.

If you already wrote the next request in the original project editor, choose **Back · keep
registration** after registering the folder. Press Ctrl+G N and choose
[Copy draft to another project…](managed-changes.md#make-the-next-change). Select the registered
copy and review the destination and text before opening it. Both drafts remain unsent.

## Save a result to a new branch

Saving a branch has been exercised from source and installed builds on a limited set of local
repositories. Large file inventories can take time to prepare. See
[capabilities and limits](capabilities.md#qualification-scope).

Open `/result` (or Ctrl+G then R), select the original managed result, then use Enter to open the
result actions and choose **Review branch-save options**. `/save WORK_ID` opens that exact work
directly. The menu identifies the result project; if the conversation belongs to another project,
review both projects and the original source before continuing.

1. Choose **Prepare a save to a new branch**. Enter a literal branch name that does not already
   exist. The preparation review shows the branch name and Git executable. Choose **Edit branch
   name** to correct the staged branch. Esc leaves both fields as they were. Choose **Edit Git
   executable for this save** to use another absolute path for this attempt. If no path is
   configured, enter an absolute trusted Git executable before the review. Correct syntax errors in
   the same field. If preparation finds an existing branch, choose **Edit branch name** and confirm
   preparation again with the same Git executable. The elapsed progress view shows when gitjig
   checks the original commit and Git policy, verifies files and builds the snapshot, and records
   the private preview. Preparation uses no work execution allowance. Esc cancels preparation and
   returns to the save menu once cleanup is confirmed. If a failure or uncertain cleanup remains,
   the review shows the original preview details.
2. Review the original repository, branch, commit, file scope and remaining allowance. Choose **Open
   save options** with Enter. Esc closes the summary and returns to the save menu, as it does while
   opening the preview or checking save conditions. Select the same prepared preview there to start
   a fresh review. Find it by its recorded branch name in the list. **Files saved to the branch**
   exposes the full file/deletion roster. **Differences from the checked execution context**
   explains what differs from the captured execution view. Complete original details remain
   available separately.
3. Use **Review the complete added files before consenting** when required. A changed file that was
   untracked at the captured Git basis is added in full, including its preexisting contents. Use
   Enter on the named action on each file screen to advance or complete the file. Esc returns to the
   save review with disclosure incomplete. Unchanged untracked context stays outside the branch.
4. Choose **I consent to these complete files · save to this new branch**. This uses one execution
   unit from the original work and creates only that new branch. It leaves the currently selected
   branch, index and working files in place. It does not merge the result or complete another
   delivery endpoint.

Choose a new branch name that is free in every worktree. An unborn branch is reserved even
before its first commit. A symbolic reference to another branch cannot serve as the destination.
Gitjig checks the name before starting Git and checks the literal branch again during readback.
These checks do not lock the repository. Keep the destination and its references stable while
Git runs. If the result is uncertain, check the original save before making another request.

This finite profile requires the original registered repository root with a normal `.git` directory,
a captured committed basis and supported stable Git policy. Linked worktrees, nested-project
publication into an outer repository, applicable hooks, unsupported filters/policy and new or
changed opaque files remain held.

Unchanged tracked regular opaque blobs can be retained only when their exact original representation
matches. A changed publication view that differs from the checked candidate and its retained context
needs separate qualification; this entry does not invent it. Checks and review apply to the managed
candidate with that context; saving alone does not establish that a clean checkout can install or
run independently.

### Find an original preview or save request

In the save menu for a managed result, choose **Review original branch saves for this work** to find
its saved, awaiting confirmation, uncertain or stopped requests. The list shows the recorded outcome
beside the branch and request ID. Open an entry for its original outcome or any available result
check. An unavailable record opens the retained diagnostic.

If new delivery is held, the same action appears directly in the recorded result actions. This entry
opens history and eligible result checks. To start a new save, first resolve the hold. Back from
inspection returns to its originating menu or result. Use `/save history WORK_ID` for that work’s
original requests or `/save list` to find requests across work.

The recorded outcome shows the branch, original work and save request ID. On a confirmed save,
**How to start the next change** shows the recorded folder and commit with
[checkout and project selection steps](managed-changes.md#make-the-next-change). The guide shows the
selected project's registered path without running Git. Open **Original scope, limits and details**
for the full retained record.

With a project selected, choose **Compare current checkout…** in that guide to compare the
recorded commit with HEAD in the **selected project**, which can be a separate clone. Check the
folder and enter a [trusted Git executable](local-development.md#use-the-terminal) to see its
branch, local changes and recent history. Escape leaves the comparison and returns to the save.
This local read consumes no work allowance and leaves the saved branch and checkout unchanged.
A matching HEAD can still have local edits. The comparison skips ignored files and submodule
contents and cannot tell whether the original branch moved. Use a separate result check for that.

**Find a work and its prepared previews** also
reaches private previews that have no save request yet. Pages retain original IDs, including
unavailable records.

`/save proposal WORK_ID PROPOSAL_ID` opens one original preview; `/save operation OPERATION_ID`
opens one original request. With no argument, `/save` uses the conversation's current managed work
or opens retained discovery. Inspection and Back create no grant, run, query or send. A valid old
preview remains readable when current saving conditions are held.

A prepared original with no recorded attempt has a separate explicit first-send review. Use the
named action to open confirmation for a retained send or result check. **Esc** returns to the
original save menu. An attempted original is never resent from this menu. An uncertain result stays
uncertain after cancellation or a lost response; its status view offers **Review a result check · no
resend**. Review is free.

Press **Esc** while preparing the result review to return to the same save. After confirming **Check
the original result**, Escape requests cancellation and waits for the recorded outcome. An admitted
check uses one execution unit. The check uses the same original command, saved commit and branch; a
matching branch alone cannot establish that the original save succeeded.

Missing causal evidence, unresolved cleanup or exhausted allowance remains held. `/work WORK_ID`
exposes the original work's recovery and allowances; inspection never extends them. A recorded
confirmation is the original outcome, not a new observation of later branch edits.

## Register or inspect receiver targets

If the result has exactly one current prepared branch delivery, choose **Review prepared branch
delivery** in its result actions to open that original directly. The operation shows its receiver
and branch. Review and confirm sending separately; Back or Escape sends nothing. Multiple,
unavailable or older-candidate originals keep the receiver and history paths.

From a review-ready result, choose **Choose a delivery receiver** and open its receiver list to see
registrations for that result’s project. If the list is empty, choose **Register a local bare
repository** or **Register a GitHub branch** to register an existing receiver. Registration stays on
the result’s project. Press Enter on the default **Back** option to leave the empty list.

### Choose receiver paths

For both local and GitHub receivers, the **publication inventory** lists the files to include.
**Authorized delta paths** are the files the change may modify. Both lists must be nonempty.
List each path once per list and include every authorized path in the publication inventory.

Use literal paths relative to the repository root, such as `src/main.js`. Spaces are preserved.
Globs do not expand. Use `/` between names. Omit control characters, backslashes, empty segments,
`.`, `..` and Git administration names such as `.git`, `.git.` and `git~1`. Ordinary files such as
`.gitignore` and `.github/workflows/check.yml` are allowed. Each path is limited to 4,096 UTF-16
code units. The complete target must fit in 128 KiB.

### Select or register a local bare receiver

Open `/repo`, then **Integration targets**. This lists retained observations across projects without
a model, runtime, credential or Git executable. Select a target, then **Inspect observed identity**
to inspect its original project, endpoint, branch, pinned basis and literal path inventories.
Historical observation is neither current permission nor a delegation. Unavailable records remain
listed by original ID. Use **Older targets**, **Newer targets** and **Refresh target list** for
navigation.

Choose **Register local bare receiver** for an existing dedicated bare repository outside the
installation home and every registered project. Select its source project and enter the canonical
receiver path, full existing branch ref, exact pinned basis object ID, publication inventory and
authorized delta paths. Keep the suggested `refs/heads/main` or type a full ref such as
`refs/heads/release`. Use the branch's own name. A symbolic reference that points to another
branch is unavailable even when both names currently show the same commit.

The bare repository's default branch can receive updates. If a contributor uses that branch in
a linked worktree, you can still register the receiver and inspect or reconcile earlier sends.

Keep the receiver and project folders separate in both directions. For example, put a receiver
beside a project folder. Registering their shared parent as a project would include the receiver.
Gitjig reserves the original paths even while a folder is offline. An unrelated missing project
does not prevent registration when its path is unambiguous. If a link has replaced a project
or an ancestor, restore the original path before retrying.

If **Review registration** finds an incomplete field or mismatched path inventory, close the
guidance and edit that field in the same form. Git verifies the receiver and pinned ancestry after
explicit confirmation. Each inventory has **Add literal path**, individual path **Edit/Remove**, and
**Done** actions. Read all review pages. The default confirmation is **Back without registering**.

Registration uses the configured trusted Git executable or requests its canonical absolute path for
this attempt. It reads the receiver's identity, restricted configuration and pinned ancestry, and
writes private controller client artifacts. It does not change receiver/source contents, create work
or grants, consume a work allowance, prepare or send a change.

It rechecks source/project correspondence and receiver identity before retaining the observation.
Unsupported receiver configuration, changed scopes or missing ancestry refuse registration. Settings
remain unchanged. Repeating registration creates a distinct target ID; it does not replace old
targets or reset their work/grants.

For a disposable dedicated receiver, this example creates a bare copy without template hooks and
removes the clone's remote configuration. Run it separately with your actual source and receiver
paths:

```sh
git clone --bare --template= /absolute/source /absolute/receiver.git
git --git-dir=/absolute/receiver.git config --remove-section remote.origin
git --git-dir=/absolute/receiver.git rev-parse refs/heads/main
```

Use the resulting object ID as the pinned basis. Other receiver configuration must also satisfy the
native restricted profile. Registration does not provision a receiver or certify ongoing authority.

### Handle interrupted registration

Closing the application aborts and joins its native registration, including initialization. If
cleanup cannot be confirmed, shutdown reports an error with the original registration client path
after restoring the terminal. Preserve that path for recovery; do not assume retry removed its
processes. That controller refuses further local registration; pure target reads remain available.

Inspect the original client journal and resolve uncertain cleanup before starting another controller
session. If the target committed before a cleanup failure, the diagnostic also names its retained
target ID.

The hosted registration CLI also retains cleanup-unknown errors for the current controller. Further
local or hosted registration is refused there; pure target reads remain available. Shutdown drains
owned tasks and resources before reporting the original registration client path. If a target was
committed or an exact concurrent registration was reused, its original target ID remains registered
and is named in the error.

Multiple failures retain all recovery paths. This hold is in-memory: keep the reported client
journals and resolve uncertain cleanup before opening a fresh controller. Ordinary credential/trust
refusals with confirmed cleanup do not create this hold. The hosted registration form below uses the
same collector.

Installed clean initialization shutdown has the scoped coverage below; installed fetch and
cleanup-unknown shutdown remain separate.

Hosted registration binds the selected project's record and directory identity and the registered
project-root set through native reads and commit. A source or scope change refuses the attempt;
reopen registration with the intended current inputs. Existing exact-target observations preserve
the original target ID and refuse changes to that retained identity.

Per-attempt cancellation and Git configuration are available to trusted host integrations without
changing application defaults. The terminal form below supplies these controls.

### Register a receiver from the CLI

Put the target in an owner-only JSON file at a canonical absolute path outside all registered
projects. Supply the existing `projectId`, full `ref`, pinned `basisCommit`, and the two
[path lists](#choose-receiver-paths) as `publicationInventory` and `authorizedDeltaPaths`.

- For a local bare repository, add its absolute `path`. Leave out `kind` and the credential option.
- For a [GitHub receiver](#register-a-github-branch-receiver), add `"kind": "github-existing-ref"`,
  the numeric `expectedUserId` for the account, and a `repository` object with exactly `owner`,
  `repository`, numeric `repositoryId`, `repositoryNodeId` and `"visibility": "public"`. Keep the
  account ID outside that object. Pass the separate private token file with `--credential-profile`.

For a local receiver, run

```sh
gitjig effect register-target --home /absolute/gitjig-home \
  --git-binary /absolute/path/to/git --target-profile /absolute/private/target.json
```

Keep the returned target ID for inspection and delegation. Registration alone grants no permission
to send changes. If you interrupt registration with Ctrl+C, gitjig stops pending checks and waits
for cleanup. A target already saved stays registered. Use `gitjig effect targets` to check the
original installation before trying again.

### Inspect targets from the CLI

CLI discovery and inspection read the original retained records in management mode. These commands
work with invalid saved startup setup and without a model or runtime. They leave the agent SDK
unloaded.

```sh
gitjig effect targets --home /absolute/gitjig-home --limit 25
gitjig effect targets --home /absolute/gitjig-home --before ORIGINAL_TARGET_ID
gitjig effect target-inspect --home /absolute/gitjig-home --target ORIGINAL_TARGET_ID
```

Target data is bounded to 128 KiB and pages to 100 records. Malformed, contradictory or oversized
identities remain marked `UNAVAILABLE` under their original IDs. A retained target shows the paths recorded at
registration. An older target can still list a Git administration name that prevents preparation.

## Register a GitHub branch receiver

Open `/repo` → **Integration targets** → **Register GitHub branch receiver**. This entry supports
existing public GitHub repositories under a personal account or organization. Register the
repository with the individual GitHub account you will use for the receiver. Gitea, GitLab, private
repositories and bot accounts have separate support limits.

Select a registered repository identity and source project. If no identity exists, use `/repo` →
**Register repository**, then return. The displayed conversation project is only a form default;
registration does not attach or move the conversation. Enter the full existing branch ref (for
example, `refs/heads/release`) and the exact pinned commit for that branch. Both fields start blank.

Enter the [publication inventory and authorized delta paths](#choose-receiver-paths).
Invalid fields remain staged for correction.

Read all review pages, including the registered account and native repository IDs. The default is
**Back without registering**. Explicitly choose **Register this observed GitHub receiver**. Supply a
trusted Git executable when one is not configured, then a canonical private credential JSON file
outside registered projects containing only a `token` field.

These inputs apply only to this attempt. Cancelling writes no settings or registration. Preparing,
sending or checking a branch update in `/repo` also uses the credential you choose for that action
without changing the agent's account. While registration is active, the waiting screen names the
receiver check and branch. The native reader
verifies the registered account and repository and reads pinned ancestry for a new target. Ctrl+D
closes the application after the active request settles.

Registration records an observed receiver and creates no work, grant, preparation or send. A
collaborator with repository write access can prepare ordinary publication to an existing
unprotected branch with no active branch rules. The exact ref and expected commit are checked again
before the conditional Git update.

Exact repeated registration reobserves the original target ID; changed immutable scope refuses
replacement. If a late navigation or cleanup error follows commit, retain the named original target
ID and client path. Do not interpret that error as a rollback. Installed clean initialization
shutdown has scoped coverage; installed fetch/cleanup-unknown shutdown and live GitHub authority
remain unqualified.

## Delegate ordinary integration to existing owner work

Start managed work with `/change start` in its intended project. Work execution still requires its
configured runtime and selected model. Then open `/repo` → **Integration targets**, select the
receiver, and choose **Delegate ordinary integration to owner work**. This delegation form itself
needs no model, runtime, Git executable or credential.

It lists that target project's retained governed work and roots holding an existing grant for the
exact target, including unbound ordinary-conversation roots and held entries with their reasons. No
work appears until one exists; opening the list does not create or resume work.

Select an independent work root created by this owner. For a new grant, enter a limit from 1
to 100 or leave the field blank for 4 operations. Read all review pages, including the original
request, source/work/target IDs, work epoch and scope. Choose **Continue to confirmation** on
the final page. **Esc** returns to the work
selection. The default is **Back without delegation**.

Confirm **Delegate ordinary integration to this work** to record the decision. This is an ordinary
conditional integration ceiling for that work only; it grants neither descendant authority nor an
approval override. Actual account permissions and current procedures still gate preparation and
sending. The limit counts distinct integration operations, separately from the work's execution and
resolution allowances.

A compatible existing grant shows its original scope, operation count and remaining count. **Keep
this original grant** preserves its ID and all limits; it does not extend or reset them. Existing
lineage grants keep their original scope. Context or inherited work cannot create a grant that
shadows its original owner root.

Cancelled, interrupted, unknown, busy or pending-activation work, unsettled cleanup/reservations,
stale grant epochs and unavailable provenance are held. Recover the named original condition
separately. Keeping or redeclaring a grant cannot renew it or increase its limit. Cancelling and
explicitly resuming the same work can leave its grant stale. Use the separate recovery steps below.

Retained preparation refuses stale grant authority before changing its previous evidence. Keep the
original work, grant, operations and usage; replacing them is not a supported workaround. Preview
supports up to 1 MiB of work metadata, a 32 KiB original request, and 64 KiB per origin, grant or
run record. The preview checks every original run. Missing, contradictory or larger records remain
held without repair.

The decision adds only the original owner-grant source and grant records. It preserves the work,
captured startup activation profile, operation history and spent allowances. It does not prepare or
send. If navigation changes after acceptance, retain the named original grant/work/target; reopening
their facts is a read.

Use the separate first-preparation action below after the original work has its required procedure
evidence. Existing unsent operations retain their original preparation action.

## Renew authority after original work recovery

First explicitly recover the original cancelled or interrupted work. In `/repo` → **Integration
targets**, select the original receiver, choose **Delegate ordinary integration to owner work**, and
select the held original. Read the hold, then choose **Review renewal of this original grant** when
offered.

Enter an owner reason, review the exact original grant/work/target and usage, then confirm **Renew
this original grant**. The default is **Back without renewal**. This supports existing ordinary work
or delegation-lineage grants on independent owner roots. An ordinary-conversation root must retain
its original owner input and an idle conversation with no pending input or unfinished goal.

Its existing lineage ceiling can target another project, including from an unbound root. The review
shows root and receiver projects separately. This route cannot create a missing grant for an
ordinary root or renew an approval override. Unsettled cleanup, producers, reservations or receiver
transmission remain holds.

Renewal keeps the same grant ID, original issuer, scope, finite limit and cumulative operation
count. It binds a new grant epoch to the current original work epoch and records your decision. It
does not start a model, native request, preparation or send. Previously prepared operations retain
their old captured grant epoch and remain ineligible until one of the reauthorization routes below.

Renewal does not restore cancelled assignments, stale cloned contexts or old native execution
identity. A current coordinator can use its remaining original ceiling only with current reviewed
subject evidence and normal admission. The ordinary coordinator root itself is not a governed
integration candidate.

For an existing definitely-unsent owner original, open `/repo` → **Retained integrations**, select
it, and choose **Review original authority reauthorization**. Enter a separate owner reason, review
the previous operation and current work/grant/candidate, and confirm **Reauthorize this unsent
original**. The default is **Back without reauthorization**.

Current successful procedure evidence is required; missing standing refuses before mutation.
Native-origin, assigned or inherited authority, any send marker and historical transport
observations cannot use this route.

A definitely-unsent agent integration withdrawn by your cancellation uses the agent route instead:
after renewal and recovery of the original task, the root coordinator's integration request for the
same task and receiver reauthorizes the same operation and queues it on the normal agent integration
path, which prepares and can send it. See [Usage](usage.md).

Reauthorization retains the operation/work/grant IDs, exact client identity, allowances and prior
receipts. It archives the complete prior operation and clears its old live projection and authority.
The result is **PREPARED**, not ready to send. Use **Review original integration preparation** to
perform actual preparation, then review sending separately. Renewal and reauthorization do not
refund or reset spent allowance.

A stale review, cancellation or navigation before commit changes no authority; retain the named
original if a later presentation error follows commit.

Renewal history is bounded to 64 events and 1 MiB of grant/source bytes, with 64 KiB grant data and
128 KiB per renewal event. Reasons are 1..4096 UTF-8 bytes. A reauthorization receipt must fit the
original inspection limits: 256 receipts, 1 MiB per receipt and 2 MiB total. Larger or inconsistent
histories remain held.

Owner recovery and reauthorization have installed local-Git coverage; ordinary admission restoration
and separate lineage-ceiling renewal also have installed coverage. These observations preserve
original identity and spent usage, but renewal alone does not establish governed completion or
landing.

Installed GitHub recovery and reauthorization of context-bound, approval-override or
possible-handoff originals remain unqualified. Agent reauthorization of a definitely-unsent
native-origin original has source checks only, with controlled procedure evidence; installed and
actual-engine coverage are absent.

Qualification uses scripted models and owned services, not live provider judgment or actual
hosting/account authority. See [Capabilities and limits](capabilities.md) for the overall support
boundary.

## Prepare the first integration for owner work

Open `/repo` → **Integration targets**, select the receiver, then **Prepare first integration for
owner work**. Select existing independent owner work in that target's project. This action creates
neither work nor authority; start through `/change start` and use the separate ordinary-delegation
action when those prerequisites are absent. Selection and review are pure reads.

Any existing operation for that work and target opens the original integration browser, including
refused, confirmed or unavailable records. It does not allocate an alias to bypass recovery.

Read every review page: the original work/source/target/grant, candidate and procedure versions,
remaining operation/execution/resolution allowances, holds and captured subject model. The default
is **Back without preparation**. Explicitly choose **Prepare first integration for this work**.

Trusted Git and any private hosted credential use the same per-attempt inputs as original
preparation; cancellation changes no settings or original allowance. A captured work model remains
bound to that work; legacy unbound work instead uses the displayed explicit invocation recipe. On
the preparation outcome, choose **Review this original delivery** to open the saved operation and
review its available actions.

Escape keeps the prepared operation for later. Sending still requires its own review and
confirmation.

If an earlier transmission blocks preparation, the review names the first blocking record. Choose
**Open recovery options** and then **Open blocking operation** when that record can be opened by its
exact identity. That review can belong to different work or a different registration of the
receiver. Back returns to the receiver list. Reconciliation uses its own review and confirmation.

### What preparation verifies

The controller obtains genuine current procedure evidence before allocating an original. Missing
standing refuses without creating an operation or charging a native attempt. Source, target, grant,
candidate and model correspondence are rechecked after asynchronous preparation and inside original
allocation. Uncertain or malformed transmission records hold the receiver/ref across works and
retained registration aliases.

Local overlap uses device/inode or canonical path; GitHub overlap uses repository ID, node ID or
case-insensitive owner/repository path. The branch ref remains exact. Changed project, basis,
inventory or owner policy does not make an overlapping endpoint independent.

A valid preparation allocates one original using the existing finite grant, then uses the original
native projection, candidate adoption and governed continuation. A derived candidate requires its
own checks/review and may consume the work's execution and resolution allowances. Admission and
later failure retain all spent allowance and name the original for recovery.

Preparation never sends. Inspect the returned original; `RESERVED` still requires a separate
explicit send review and current eligibility. Closing aborts and joins owned preparation. Local and
captured hosted native-client initialization receive the same cancellation signal and join their
owned process groups.

A fresh attempt that never constructs a client can settle without a nonexistent cleanup journal;
existing clients retain their original reconciliation requirements. Captured authentication and
original client identity remain required across initialization and cancellation. No projection or
continuation may begin after close. Unconfirmed cleanup remains a recovery hold.

## Open the retained list

Open `/repo`, then **Retained integrations**. The list shows the original operation ID, target
endpoint, branch and recorded phase. Back from an operation returns to the same page with that
operation selected while it remains listed. Details also identify the original project, work and
target. It covers retained operations across projects, independently of the selected conversation
project.

Use **Older integrations**, **Newer integrations** or **Refresh retained list** to navigate. Closing
details, cancelling an action review or closing its recorded outcome returns to the same integration
while its record is available. Choose **Back without action** to return to the same list page or to
the result that opened the integration.

Select an original, then **Inspect original integration facts**. This reads controller records only.
No credential, model, execution engine, Git binary or accessible receiver is required. Inspection
does not recover pending producers, allocate work, consume allowance or change authority. It
preserves cancelled work and uncertain outcomes. Opening a record is not a request to resume its
work.

Once an action is accepted, the waiting screen identifies branch integration preparation, submission
or result checking until that action settles.

The CLI provides the same bounded reads:

```sh
gitjig effect list --home /absolute/gitjig-home --limit 25
gitjig effect list --home /absolute/gitjig-home --before ORIGINAL_OPERATION_ID
gitjig effect inspect --home /absolute/gitjig-home --operation ORIGINAL_OPERATION_ID
```

List and inspect bypass saved model, runtime and bridge startup, and producer recovery. They remain
useful when saved startup needs repair. Separate explicit execution entries still require their
declared prerequisites. Do not delete an original or create a replacement to bypass uncertain
transmission or cleanup.

## Interpret recorded outcomes

- **Phase** is the original operation's recorded state.
- **Transport outcome** reports the retained native send result. An interrupted possible handoff
  remains uncertain.
- **Observed containment** reports whether a read observed the exact integration in the receiver
  history. It does not prove which send caused that history.

A confirmed branch update is not hosted PR closure, independent approval, current permission or
software completion. Keep the operation, work and target IDs when investigating. The browser
provides the reviewed original preparation, send and reconciliation actions below; inspection alone
executes neither.

## Prepare an unsent original

For an original in `PREPARED`, `REFRESHED`, `REFUSED` or `RESERVED` without previous send intent or
receipt, choose **Review original integration preparation**. Read every page describing its target,
original grant and source, recorded candidate/plan/check versions, retained subject model binding
(or explicit legacy recipe) and remaining execution/resolution allowance.

Recorded phase is historical; the preparation action must still obtain actual current procedure
evidence. The default is **Back without preparation**. Choose **Prepare this original integration**
to proceed.

Preparation uses that original work and target. For work with a captured application or
ordinary-subject binding, the focused conversation's model and current defaults cannot replace that
binding. Unbound legacy work instead uses the explicitly supplied invocation recipe; its historical
model identity is not verified. The review identifies which case applies.

Use the configured trusted Git executable or enter its canonical absolute path for this attempt;
GitHub also requests its private credential-file path. Existing initialized client identity is
preserved, and settings remain unchanged.

### Check projected files and Git state

The native projection can produce a derived candidate in the receiver's actual context. That
candidate needs its own checks/review through the original workflow and retained binding or explicit
legacy recipe, using the original finite allowances and applicable runtime prerequisites. Closing
the host aborts and joins the whole preparation, including candidate capture and model-backed
continuation.

Missing procedures/runtime, changed source or authority, stale candidate, occupied original and
exhausted allowance can refuse or retain incomplete preparation. Inspect that same original and
restore its named prerequisites; do not replace work or reset spent allowance.

Private Git administration omitted by a verified native projection remains attributed context. It is
not treated as a code deletion. Other differences still require current checks and review. An
unchanged repair that repeats the same scope failure stops for inspection instead of starting
another author automatically.

Preparation never sends the branch update. A `RESERVED` result permits a separate send review only
if current original gates still pass. This screen prepares existing originals; first-time
preparation, receiver registration and ordinary work delegation have separate target actions above.

## Send an unsent prepared original

For a `RESERVED` original without a previous send intent or receipt, choose **Review and send
original prepared integration**. The review starts with the original work, receiver, exact ref and
commits, execution allowance and any hold reasons. The full record includes evidence, grant and
owner lineage. Use the named page action to advance, then choose **Open send confirmation**. Escape
closes the review from any page.

The default is **Back without sending**. Choose **Send this original prepared integration** only to
request that exact conditional branch update. It can publish code and trigger receiver hooks or CI.

A configured trusted Git profile takes precedence. Otherwise, the send review shows the Git path
recorded by this original when its private client and executable identity can be verified. The final
Send choice approves that path for this attempt; you do not need to enter it again. If it cannot be
verified, the existing path input remains available after confirmation.

A path or client record that changes after review requires a fresh review. Settings remain
unchanged. An initialized original still requires the same executable identity; choosing another
executable does not replace its marker. GitHub also requires the private credential-file path and
current account/policy observation. Cancelling these inputs before admission leaves the original
unchanged.

The existing sender still requires current procedure evidence, original delegation, source fit and
native authority. Another original with uncertain or unavailable transmission on an overlapping
receiver/ref holds sending and names both its operation and registered-target IDs. This is checked
before native admission and again inside the final send-intent transaction. If a previously
registered local receiver overlaps a project, you can still inspect and reconcile the original
operation. For a new send, register a separate receiver and review its delegation.

For a local receiver, wait for the contributor to release the branch in their linked worktree.
A bisect or rebase can reserve it even while HEAD is detached. Then reopen the same original and
review the send again. Gitjig rechecks before launching Git but does not lock other worktrees.
If the hold arose during preflight, the unsent original may need fresh preparation. If transport
might already have started, use read-only reconciliation.

A hold discovered during preflight retains the charged attempt and receipts but creates no send
intent. Read-only reconciliation remains available. Retained identities are classified through
bounded controller reads.

An uncertain original whose target is missing, oversized, malformed or contradictory conservatively
holds sending when endpoint independence cannot be proved; inspect the named original rather than
deleting or replacing it. Consistently identified publication and repository-configuration families
are excluded. Distinct receiver/ref identities remain independent.

Coordination preserves every registration, grant and spent allowance; it does not deduplicate
registrations, pool operation limits, establish current native authority or serialize external
writers. Native conditional updates still handle external races. Review does not grant eligibility.
A changed source or reviewed operand during native preflight refuses before send intent.

Stale review, occupied or quarantined work, cleanup holds and exhausted original allowance require
their corresponding recovery. Read-only quarantine exceptions do not authorize sending. An admitted
attempt consumes the original execution allowance even when preflight refuses. No new work, grant,
allowance reset or replacement client is created.

### Decide what to do after an attempted send

If the outcome says **Send did not start**, gitjig has matched the closed supervisor's records to
that exact attempt. Earlier preparation and checks may still have run, and the admitted execution
unit remains spent. Restore the recorded prerequisite, open the same original and choose **Review
original integration preparation**. After explicit preparation, review sending separately.

The work, grant, original client and previous no-launch receipt remain intact. This does not claim
the receiving branch is unchanged: other contributors can keep working. Missing or conflicting
evidence instead retains the uncertain result and its reconciliation path.

After a possible handoff, inspect the retained outcome and use read reconciliation. This action
never retries a previously attempted send. Closing the host aborts and joins its accepted native
task; an accepted remote update can remain `UNKNOWN` until a separate read observes containment.
Branch containment and transport certainty remain distinct.

## Reconcile an uncertain original

For an original in `UNKNOWN` or `INVOKING`, choose **Reconcile original integration · read only**.
Review its exact receiver and ref, base and integration commits, original work state, execution
allowance and cleanup or capacity holds. **Esc** returns to the retained selection. Choose **Open
read confirmation** on the last page. The default there is **Back without reconciliation**. Choose
**Reconcile original receiver with read requests** to proceed.

The action uses the active trusted Git profile if configured. Otherwise, enter the canonical
absolute path to a supported trusted Git executable when asked. This profile applies only to this
read; it does not change settings or write-path configuration. GitHub additionally requires a
private credential-file path. Local bare-repository reads require no credential.

The original native client still checks executable trust/version and receiver identity. Invalid
executable ownership/location/limits refuse before admission where available; native version or
receiver failures may consume an admitted attempt.

A read creates private controller-owned Git artifacts and uses the original work's execution
allowance and shared capacity. An admitted attempt is charged even if the read fails or is
interrupted; an affirmatively never-admitted cancellation can release its reservation. No new work,
grant, allowance reset or resend occurs. Healthy `ACTIVE` and `DELIVERED` work keeps its state and
original client identity.

Stale source, changed original facts and exhausted allowance refuse. Cancelled or interrupted work
requires its separate original recovery path.

### Interpret hosted evidence

For exact GitHub write quarantine, an independent observation client can read only when the original
run and its single retained quarantined allocation match and independent capacity is available.
Observed containment does not settle that old cleanup or permit resume/resend. Additional unsettled
runs, reservations or capacity holds still block the action. Local quarantine has no corresponding
isolated route here.

A result stays attached to the original operation if you navigate away. Press Esc during the lookup
to stop the read and return to the same operation once its native activity is settled. Choose
reconciliation again to make another read. Closing the view host or application aborts and joins the
accepted read; it does not cancel the underlying development task.

Successful read cleanup preserves its original healthy work state, including after restart.
Unconfirmable new read cleanup remains held for recovery. Inspect phase, transport and containment
separately after the result.

## Unavailable records and limits

If the agent reports `HOSTED_GIT_DISABLED` before queuing a branch update, reopen the original
conversation in the same application home with
`gitjig conversation ui --conversation ID --git-binary PATH --credential-profile FILE`.
Use a trusted Git executable and an absolute private credential file outside project folders.
If the task needs delegated project work, include the original `--delegate-projects` and
`--max-assignments` settings.
The startup credential also enables [background contribution reads](repository-contributions.md).
Ask the agent to integrate the same reviewed assignment. This keeps the existing grant and does
not authorize a new receiver or increase its allowance.

An agent retry uses the original refused integration and its settled child, rather than creating a
replacement. If the coordinator, owner direction, reviewed assignment, receiver or grant changes
while evidence loads, inspect the original before retrying. Cancelled or still-running children and
contradictory dependencies remain held. A refused retry preserves its previous evidence, source-fit
receipts and usage.

After a restart, a refused operation that stopped before native send preparation can use a fresh
credential session for the same account. The previous observation stays in the operation history.
If you changed the request, complete planning, checks and independent review of the revised
assignment before asking the agent to retry. The original receiver, grant and allowed paths still
apply. If a send may have started, inspect the original operation and its reconciliation options
before taking further action.

This path supports at most 64 reentries, 64 KiB of assignment/dependency data each and 1 MiB of
retained operation data. It does not renew authority after cancellation.

Malformed, contradictory, unknown-family or oversized records remain visible as **Unavailable
retained integration** with their original IDs. Inspection performs no repair. Selecting an
unavailable original opens its recorded diagnostic. If the details become unavailable while the
original operation, work and target IDs still match the selected history entry, Escape closes the
diagnostic and returns to the same page.

If the listed facts change for the same receiver, close the message and select the operation again
to see its current record. For an original opened directly from a result’s receiver list, Escape
returns to the result. Consistently identified publication and repository-configuration operations
belong to their separate browsers.

Legacy local records with omitted family discriminators retain their supported historical identity
checks.

Each page has at most 100 entries. Before inspection, operation data is bounded to 1 MiB, target
data to 128 KiB, grant data to 64 KiB, and related receipts to 256 rows and 2 MiB total with at most
1 MiB per receipt. Historical grant ancestry is bounded to 64 works. Read-action context checks
every original run and bounds each run record to 64 KiB. It bounds the unsettled capacity roster to
128 entries.

Exceeding a bound makes that original unavailable without deleting it. Large terminal detail is
shortened with an explicit notice; the CLI returns full bounded detail.

Supported recovery preserves the original work, assignment, grant, operation and native client.
Owner recovery and authenticated coordinator recovery have different provenance requirements;
neither can turn a possible handoff into an unsent operation. Use the specific
[recovery routes](work-recovery.md#recover-a-conversation-or-assignment) and
[delivery limits](capabilities.md#repository-and-delivery-coverage) before retrying.

## Register an existing PR merge target

For the GitHub PR handoff profile, open `/repo` → **PR merge targets** → **Register existing PR
merge target**. Select a registered public GitHub source branch receiver, its already tracked
unmerged PR, and a literal destination branch. Keep the suggested `main` or type a name such as
`release/next` without the `refs/heads/` prefix. Register the source receiver under
**Integration targets**, and track the existing PR under **Registered targets**, if either is
missing.

The source branch and PR must identify the same repository. If the stored PR number or native
identity disagrees with its original registration, Gitjig stops before contacting GitHub. Check
the [retained contribution list](repository-contributions.md#open-the-retained-list).

Review every page, then explicitly choose **Register this existing PR identity**. The default is
**Back without registering**; returning to the fields preserves your staged choices. Supply the
canonical private repository credential profile when prompted. This reads current account/PR
identity and retains a target observation. It creates no work, grant or procedure standing and sends
no branch update or merge.

If a background refresh changes the PR record during review, Gitjig stops registration and keeps
the fields in the form. Review the current details again and select the credential file again.
The earlier confirmation cannot register a changed target.

Candidate correspondence, native CI and approvals are evaluated later under a separate finite
handoff grant.

The equivalent CLI entry uses known retained resource and source-target IDs:

```sh
gitjig merge register-target --resource RESOURCE --source-target TARGET --base main --credential-profile /absolute/private/credential.json
gitjig merge targets
gitjig merge target-inspect --target TARGET
```

Exact duplicate registration retains the target ID and records another identity observation. Changed
PR or ref scope refuses replacement. Closing during an unfinished observation aborts and joins it. A
committed target remains discoverable by its ID. Opening a retained target is a local read.

## GitHub PR handoff

Open `/repo merge-targets` or choose **PR merge targets** under `/repo`. Register the tracked, open
PR, exact same-repository source receiver and literal target branch. The handoff supports public nonfork GitHub repositories
under a personal account or organization. Each maintainer uses their own registered account and
supported credential with repository write access.

Each PR credential you select in `/repo` applies only to that registration, handoff preparation or
result check. You can inspect retained targets and handoffs without a credential.

For a delegated handoff, [grant the specific PR target at first goal start](goals.md#start-a-landed-change).
Use `--pr-handoff-credential-profile FILE` on `goal run`, `goal resume` or `conversation ui` to
supply a canonical, owner-only JSON file outside registered projects containing only a `token`
field. Select this credential separately from `--credential-profile` even when the account is
the same. An interactive session can use an existing handoff grant. Without a handoff credential,
preparation stops before creating an assignment or using the grant.

The handoff checks the exact candidate’s gitjig checks and independent review, native strict CI and
distinct-account approvals required by the observed rulesets. The repository must allow merge
commits. GitHub evaluates classic protection and any additional restrictions when the maintainer
merges.

Register the target with **Register existing PR merge target**. Select its source receiver and
tracked PR, then review the repository, account, base and head identities before supplying the
private credential. Registration only retains identity. For an independent owner work, use
**Delegate ordinary PR merge to owner work** on the selected target to set the finite handoff
allowance. For a new grant, enter a limit from 1 to 100 or leave it blank for one handoff.

Existing original grants retain their exact scope and usage. If a work epoch changes, use the
separate original grant renewal and reauthorization actions where offered, then prepare the same
original again.

### Prepare and complete a PR handoff

1. Publish the reviewed candidate to its registered PR source branch under the existing branch
   publication authority. Other maintainers can create and update branches under the repository's
   ordinary rules.
2. Open the registered PR target and choose **Prepare first PR merge**. Select the original work and
   confirmed source publication. Review the exact candidate and provide the requested private
   credential. Preparation checks the visible base rules, PR identity, reviewed head/tree, CI and
   approvals. It retains one original under the work's separate bounded handoff grant.
3. On the preparation outcome, choose **Review retained PR handoff**, then **Review exact GitHub PR
   handoff**. Compare both refs and commits to the current PR. If the base has advanced, use
   the continuation below. An authorized maintainer completes the merge in GitHub under the
   repository’s usual rules. Use a merge commit
   to preserve the expected tree and ordered parents.
4. Choose **Review original merge reconciliation** and confirm the read with a current credential.
   Gitjig observes the external merge only when the exact PR, tree and ordered parents correspond. A
   squash, rebase, stale head or different base may leave the result unconfirmed. This read cannot
   send a merge.

Closing the review keeps the preparation and returns to the PR target list. To return later,
choose the entry that matches the ID you have.

| Starting point | How to reopen the handoff |
| --- | --- |
| Operation ID | `/repo merge OPERATION_ID` opens the original recovery controls. |
| Work ID | `/repo merge WORK_ID history` or **Review PR handoff history for this work** in `/result WORK_ID` shows that work's PR records when the original work and source can still be verified. |
| Neither ID | Open **Retained PR merges** in `/repo`. |

Reading a retained record sends nothing. A fresh observation or another preparation requires its
own review, credentials and confirmation.

### Inspect preparation and CI evidence

Handoff preparation and result observation each use one original execution unit when admitted.
Closing a review preserves the original. An earlier installation's possible send is still read-only.
A matching candidate after a lost response retains the historical transport uncertainty. Previously
prepared but definitely-unsent originals can use the same ID to prepare a fresh handoff after
current evidence and their existing grant are verified.

A recorded preparation that needs a source update is labeled **Recorded PR source needs an update**
in the retained PR list and result notice. Its guidance leads to source synchronization and another
reviewed handoff for the same PR.

If CI recovers, prepare the retained handoff again. A proven preparation completes its original
assignment and releases the coordinator's wait. If a settled preparation instead observes that the
PR source changed or lacks a required ancestor, the waiting coordinator receives that diagnosis and
can continue with the synchronized source. The original diagnostic remains in the assignment
history.

### Continue after another change advances the base

If the new base is already in the reviewed head, prepare the original handoff again. Otherwise,
merge the current base into the PR source branch on GitHub or with Git. Keep the previous published
head in the source branch history.

Open the registered source receiver, select the same work’s previous publication and choose **Review
synchronized PR source branch**. Gitjig computes the clean merge of the former head and the
registered base and checks that the actual synchronized source matches it. Checks and independent
review run against the full synchronized candidate.

Scope evidence accounts for the proven base changes on paths that the work did not change. If the
reviewed candidate is already present, the operation confirms it by a receiver read. An additional
authorized change uses the usual conditional send.

In the PR target’s preparation menu, choose **Review successor handoff** for the updated
publication. Each continued publication and successor handoff uses a slot under its existing grant.
The original work, prior operations and evidence remain available from their histories.

Sites that previously installed a ruleset solely for the old all-other-branches restriction can have
a repository administrator review that rule separately. Gitjig makes no policy changes during a
handoff.

### Support limits and retained details

Supported scope and evidence are listed in [Capabilities and limits](capabilities.md).

The retained integration list and result views explain recorded status before detailed records. The
list puts the recorded status and operation ID before request and receiver details. Search by
request preview, branch or exact operation ID even if the terminal cuts the row short. The action
menu shows the recorded status, original work, branch and receiver before you choose what to review.

After sending or checking the receiver, the editor shows the recorded branch outcome when you close
the result. The final confirmation shows the exact branch and work, whether the action reads or
conditionally updates the receiver, and its execution cost. An uncertain send remains visible
alongside a later receiver confirmation.

Original send results and receiver observations are separate: a receiver that contains the change
does not, by itself, prove the original send succeeded. An UNKNOWN or INVOKING original offers a
separate read-only result check before any retry.

If the integration is recorded as CONFIRMED while its original send remains uncertain, inspect the
retained sender and receiver facts; that screen does not offer another native query or a resend.
Opening these views performs no native query or send.

The status summary and integration action choices follow the conversation interface language
(English or Korean); original evidence and some surrounding repository forms retain their recorded
English text.
