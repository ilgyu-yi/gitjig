# Local development

Use `/local` or the local CLI to work on a registered project. You can inspect Git, configure
conventions and prepare staged files without an agent plan, model or execution engine. An isolated
check needs [project execution](startup.md). Local preferences cannot replace repository rules.

1. [Open the terminal tools](#use-the-terminal) or [inspect the worktree from the CLI](#inspect-a-git-worktree) and
   [check repository guidance](#follow-repository-guidance).
2. [Configure local conventions](#configure-conventions) and
   [prepare staged changes](#prepare-a-change).
3. [Run an isolated check](#run-and-inspect-isolated-checks) and
   [compare its evidence with the current files](#inspect-check-correspondence).
4. [Record the candidate, commit with native Git and audit the result](#record-commit-and-audit).

## Use the terminal

If the registered project folder is unavailable, `/local` can still show registered rules, retained
checks, candidates and their recorded output. Restore the original folder and reopen `/local` to use
worktree actions.

Open `/local` (also available from `/ready`). If no project is selected, choose or register one
through its project action; successful attachment continues to local tools in the same conversation.
You can also select the project first with `/project`. Back keeps your draft. The menu shows the
exact project and source directory. It works without a model or execution engine.

Choose **Inspect capture and protection** to see capture limits, [protected paths](#protect-project-paths) and the product
criteria used for this project. The view separates saved runtime settings from the active runtime
used for a new check. A saved profile alone cannot run a check. Recorded policy bindings show
which configuration was attached to earlier runs. Inspection does not start the engine, verify
current enforcement or run project commands.

Inspection and preparation screens start with a readable outcome and the next useful step. Git paths
distinguish staged, unstaged, untracked and conflicting changes; preparation lists the configured
rules that passed or need attention. Scroll to **Original observation · details** for the captured
record. Reading or scrolling these screens does not run another check or change the project.

Check reviews show the exact command, isolated directory, active runtime and allowance before the
separate Run or Resume choice. **Inspect original result and output** in a retained check shows the
result's original command and output without another attempt. Long output has an explicit preview
limit. At the first trusted Git prompt, press Enter to use `/usr/bin/git` or type the full path to
another executable. You can edit the selected path on later visits within the open local-tools menu.

Correct relative paths, blank commit references and pasted line separators or control characters in
the same field, or press Escape to return. If the selected Git executable is initially unavailable
or Git cannot resolve the commit, the terminal reopens that field with the previous value. Review
and confirm the corrected recording or audit again. Keep your Git installation stable throughout
the operation. If a read detects a changed Git path or executable, inspection stops. Check your
installation and review the original evidence before starting over.

If the message file cannot be opened or read, correct its path without re-entering Git. Candidate
recording validates the file before asking for confirmation. Review the corrected file path and
SHA-256 digest. The message body stays private. If the file changes or becomes unavailable during
review or recording, reopen the action and review the current file.

### Inspect and prepare a change

- **Inspect Git changes and history** asks for a trusted Git executable outside application storage
  and registered projects. Check the folder, branch and current HEAD before the list of staged,
  unstaged, untracked and conflicting paths and recent commits. Parent repository changes to
  submodule commit references are visible. Changes to files
  inside a submodule require separate inspection. This is a status/history observation; review
  actual diffs with trusted Git.
- **Inspect local conventions** shows applied rules and their revision. Missing configuration
  remains NOT_CONFIGURED.
- **Edit local conventions** stages protected branch names, allowed prefixes/types, subject length
  and body requirements with plain fields. Highlight a removal to see the selected value above
  the list. Empty lists impose no restriction for that field. Correct an invalid entry in the
  same field. Escape drops that entry and keeps your other edits. For a full list, remove an
  entry before adding another. Choose **Use staged list** to keep your edits in the form.
  **Review staged conventions** shows the full values before you save, including long branch
  names. Escape returns to editing. **Save staged conventions** applies the values. Cancelling
  saves nothing. A changed source or convention file refuses the stale save.
- **Prepare staged change** uses the configured rules, explicit trusted Git and an owned UTF-8
  message-file path. Its result separates each rule outcome and preserves false/zero/unknown
  distinctions. No raw message body is displayed. When local conventions are missing, choose
  **Review local conventions** on the prerequisite screen. After you explicitly save the rules,
  preparation continues to the Git and message inputs. The result lists rule outcomes and the next
  action above the changed paths. A failed branch prefix or commit type shows the allowed values.
  A long subject shows its length and the configured maximum in Unicode code points.
  After fixing a failed rule, choose **Review another preparation**
  and confirm the message path to recheck the current staged changes with the same Git executable.
  After a pass, **Review a new isolated check** opens the command and working directory form.
  You can return without running anything. A pass covers only the configured preparation rules.

### Run and inspect isolated checks

- **Run new isolated check** asks for the exact command and `/work` (read-only captured project) or
  `/scratch` (mutable scratch). Review the active runtime and allowance, then explicitly start. From
  confirmation you can edit the command or working directory and review again. Returning before
  running keeps both values while this local tools menu is open. While a check runs, the progress
  view shows elapsed time. Press Escape to request cancellation and wait for the original result and
  cleanup status. Withdrawing a request before admission leaves the command and allowance unchanged.
  A check that reached execution still counts as an attempt even if you stop it.
  You can edit files while a check waits. If gitjig detects a moved or replaced project directory
  while waiting, capturing files or preparing execution, it stops the attempt. Restore the directory,
  reopen `/local` and resume the retained check. The admitted attempt stays in its history and counts
  toward the allowance. Once handed to the runtime, the command uses the isolated snapshot.
  In the result view, Escape returns to local tools. Choose **Open check actions** to inspect the
  receipt. If another attempt is available after a failure or cancellation, choose **Review another
  attempt of this check**. You can read the stopped attempt's output after reopening the check.
  To run it again, choose **Resume original check** and confirm the command. This requires an
  active runtime, but no model. If no runtime is active, choose **Configure execution runtime** from the check’s
  recovery choices. **Save and apply runtime** returns you to the check in the same terminal. Review
  the route and confirm the run separately. Existing attempts keep their captured runtime. A
  `/scratch` result cannot establish source correspondence.
- **Retained local checks** lists this project's original checks without running them. Move the
  selection to see the full work ID, state, directory and command preview. Open the record to
  inspect the original command, runtime, result, cleanup and allowance. If you know the work ID, use
  `/work WORK_ID` in the same project and choose **Open retained local check**. Back or Escape
  from the check actions returns to that work record. **Resume original check** previews a new
  attempt under the active runtime and preserves the same work, command, cwd and consumed allowance.
  When an unavailable attempt offers **Review execution setup**, the editor starts from the active
  runtime when present and returns to the same check. Cancelled work requires explicit confirmation.
  If someone cancels the check again while you review or resume it, reopen the check and review
  the latest cancellation before trying again.
  If the original check needs recovery or has spent its execution allowance, its menu shows the
  reason. Choose **Open original work recovery and allowances** to inspect the original and review
  available actions. **Inspect current check correspondence** compares the original successful
  result with current source/index.

Choose **Record exact commit candidate** from a successful check. If the project has no local
rules, choose **Review local conventions**. Save the rules to continue with the same check, or
cancel to return to it. Saving conventions does not record a candidate or run the check again.
Select trusted Git and the exact message file. During the same visit to `/local`, preparation and
recording offer the last readable message path for editing. Confirm it to read the current file.
Review the convention revision and fresh message digest before confirming recording. If the check
or rules change, reopen the action.

### Record or audit a candidate

- **Retained candidates and commit audit** lists the newest recorded candidates first. Highlight
  a candidate to see its ID, branch, original check and recording time. Search either history
  by its full ID. Back returns to the same record if it is still on the page and the candidate
  receipt is unchanged. Use **Next
  candidates** and **Previous candidates** to move through history. Opening the list creates no
  storage or work. Inspect an original receipt, or enter a native commit reference and explicitly audit it. The
  selected receipt remains bound across forms and asynchronous reads; replacement refuses. MATCH
  means historical tree/message/parent/check correspondence. MISMATCH retains the actual native
  commit and names the differing checks. Neither result grants current eligibility or review
  approval.

### Review and confirm an operation

In the new or resumed check review, **Enter** selects **Open check confirmation**. Then choose Run
or Resume to start the attempt. **Escape** returns directly to local tools for a new check or to the
retained check details for a resume. Closing the review or choosing Back consumes no attempt. If you
open **Open original work recovery and allowances** from a check, press **Escape** there to return
to the check you were viewing.

Candidate recording and commit audit use the same keys. On a long review, **Enter** advances
through the pages. On the last page it opens a separate confirmation with Back selected.
**Escape** returns to the original check actions or the selected candidate’s actions, respectively.

If a result is too large to display, the terminal identifies what was omitted. Recording keeps
the candidate receipt. Source comparisons and audits are observations at the time of the read.
Running either command again makes a fresh comparison. For a repeat audit, use the commit ID
shown in the first result so that a moving branch cannot select a different commit.

While reading Git, preparing staged changes, comparing a check, recording a candidate or auditing
a commit, press **Escape** to request a stop. Wait for cleanup before choosing another action.
Stopping these operations uses no check attempt. If recording has already finished, the receipt
remains in **Retained candidates and commit audit**. If cleanup cannot be confirmed, follow the
recovery instructions for the reported process group or temporary folder.

These actions do not stage, commit, push or grant review approval. Make the commit separately with
trusted native Git and the exact recorded message file. Existing hooks and signing still apply. From
the recording result, choose **Open this candidate’s actions**, then **Audit native commit** and
supply the resulting commit ID.

After closing or reopening gitjig, find the same receipt in **Retained candidates and commit audit**
or use the CLI below. Saving rules belongs to the selected project even if you navigate afterward.
Native observation needs stable trusted Git configuration. Each Git read allows five seconds and 16
MiB of combined output. Cleanup confirmation has a separate two-second limit.
For a timeout, check local repository performance and stop competing operations before retrying.
If output is too large, use trusted Git directly to inspect smaller sections. A partial read cannot
establish correspondence.

Shutdown cancels and joins the owned native process group; if termination cannot be confirmed, the
error identifies that group and reports cleanup uncertainty. It does not claim rollback or absence
of helper effects.

## Inspect a Git worktree

Register the canonical worktree root, including for a linked worktree. Use a trusted Git executable
on macOS or Linux, including WSL. Native Windows process management is unavailable.

```sh
gitjig local git --home /absolute/gitjig-home --project example \
  --git-binary /absolute/trusted/git
```

You can use this command even if the saved startup configuration needs repair. The JSON result
separates index and worktree changes, includes rename origins, untracked paths and conflicts, and
lists up to ten recent commits. It identifies a detached HEAD or a branch with no commits.
Upstream names come from local records. Inspect ignored files and submodule contents separately.

Keep repository configuration stable throughout inspection, preparation and candidate recording.
Gitjig refuses configured clean or process filters, partial clones and promisor remotes.
Native Git runs outside a sandbox. A concurrent configuration change could start a helper before
gitjig notices the change. A later refusal cannot tell you whether that helper ran or contacted
another system.

With stable configuration, inspection leaves the index, branch and work files unchanged. It issues
no fetch, stage or commit command. If Git returns incomplete or non-UTF-8 output, exceeds the
[time or output limits](limits.md#git-and-local-files), or the observed state changes during the
read, follow the reported recovery steps. Separate reads cannot give an atomic snapshot.
Inspect again after further edits. Use trusted Git directly for unsupported repositories.

## Follow repository guidance

Obtain the current native policy observations from
[`/repo inspect`](repository-inspection.md), using your own read credential or an attributed
result from the administrator. Keep the provider/API base, repository identity, selected branch/head
and unavailable facets with that guidance. Explicitly associate it with your actual local clone and
starting commit; choosing a project does not retarget a global repository configuration plan.

Select local branch/message conventions and a meaningful check command explicitly. Local conventions
are not translated from hosting settings automatically. Use your own application home and Git
identity; administrator credentials and permissions are not needed for independent local checks,
preparation, commit or audit. Make the commit separately with native Git and then inspect its
correspondence.

A local audit MATCH does not satisfy hosting approvals, pipelines, discussions, account permissions
or merge eligibility. Missing policy observations remain unknown even when independent local work
succeeds.

## Configure conventions

Register the exact canonical worktree root with
`gitjig project register --id example --root /absolute/project --home /absolute/gitjig-home`.
Registration starts no execution and leaves interrupted runs alone. You can register an unrelated
worktree even if a saved Docker client, Docker configuration directory or Claude client has been
removed. Keep the worktree separate from those saved paths and private account directories. Repair
execution setup before running checks.

Inspect `gitjig local conventions --project example --home /absolute/gitjig-home`. An unconfigured
project reports NOT_CONFIGURED and revision 0. Recommendations are optional and never apply
automatically.

Create a private profile outside every registered project:

```sh
umask 077
gitjig local recommend > /absolute/private/local-rules.json
```

Edit the profile, then apply it with
`gitjig local configure --project example --revision 0 --profile /absolute/private/local-rules.json --home /absolute/gitjig-home`.
Use the current inspected revision for later changes. A stale revision refuses without replacing the
saved rules. Configuration belongs to the selected gitjig home and project; it is not committed to
the project or installed as a Git hook.

Project IDs are case-sensitive. For example, `App` and `app` keep separate rules and revisions
even on a case-insensitive filesystem. Use the `path` reported by `local conventions` to find a
profile. Existing profiles stay in place.

| Field | Behavior |
| --- | --- |
| `protectedBranches` | Exact names on which preparation fails. The recommendation lists main and master. |
| `branchPrefixes` | Literal allowed prefixes. An empty list permits any prefix. Include the slash when you mean a branch family, such as feat/. |
| `commitTypes` | Lowercase allowed types. An empty list imposes no type format. Configured types accept feat: description, feat(ui): description and feat(ui)!: description. |
| `subjectMaxLength` | Maximum subject length in Unicode code points, from 1 to 256. The recommendation is 72. |
| `requireBody` | Whether nonblank body text is required after a blank separator. The recommendation is false. |

All five fields are required. Lists contain at most 32 distinct literals; wildcards, executable
rules and arbitrary regular expressions are unsupported. The type check implements the listed
subject forms, not the full Conventional Commits specification. Rules retain the source directory
identity. Replacing that directory does not silently apply the old project's configuration; register
the replacement with a distinct project ID.

## Prepare a change

Stage the intended changes with trusted Git. Save the intended commit message in an owned regular
UTF-8 file, without symlinks or shared write permissions. The file can be in the project, is limited
to 64 KiB and is not staged automatically.

```sh
gitjig local prepare --project example \
  --git-binary /absolute/trusted/git \
  --message-file /absolute/commit-message.txt \
  --home /absolute/gitjig-home
```

The JSON result reports each rule and the applied convention revision/hash. Exit 0 means PASS, exit
1 means FAIL and exit 2 means UNAVAILABLE or an entry error. Missing rules do not pass. A changed
rule file, source identity or message requires fresh preparation. A detached HEAD refuses branch
preparation. A named branch before its first commit is supported.

Use `detached` in `local git` or `observation.detached` in `local prepare` to distinguish a detached
HEAD from a branch literally named `(detached)`. Only that branch name needs a version 2 candidate
receipt. Conflicts fail; at least one staged change is required. Unstaged and untracked files remain
visible observations and are not included automatically.

Use a nonempty subject without surrounding whitespace, controls or a byte-order mark. Put a blank
second line before body text. CRLF is accepted for validation; the message digest always covers the
original bytes. Comments are literal text and no Git message cleanup is applied. Normal output
includes the message digest and length, not its private body. The observation ID identifies the
returned observation, not a content-addressed candidate.

A preparation pass covers configured preparation rules only. Review the actual staged diff and run
meaningful [local checks](#run-and-inspect-isolated-checks). Preparation runs no checks,
review, hooks or commit and grants no repository approval. Changed files or messages need fresh
verification.

## Protect project paths

Use `gitjig local protection --home /absolute/gitjig-home --project example` to read the current
paths and revision. A project without a saved policy starts at revision 0.

**Every save interrupts tasks that use the project workspace, even if you submit the same paths.**
It clears current check and review status. Let active tasks finish first if you want to avoid
interrupting them. A standalone publication you prepared outside a change or conversation keeps
its original review and send controls. Saving the policy never publishes anything.

Create a private UTF-8 JSON file outside registered projects. Use a regular file you own with
mode `0600`, a single link and at most 32 KiB. The complete profile can look like this.

```json
{"protectedPaths": ["rules.json", "tests/fixtures"]}
```

Use up to 64 distinct, existing project-relative paths. Use literal file or directory names.
Globs, paths outside the project and hard-linked protected files are unsupported. The list
replaces the previous selection. An empty list saves a policy with no protected paths.

After reviewing the list, use the revision you inspected and the absolute path to your file.

```sh
gitjig local protect --home /absolute/gitjig-home --project example \
  --revision 0 --policy-profile /absolute/private/protection.json
```

If another owner update changed the revision, inspect the current list before applying yours.
Check the policy recorded on each new run. The setting applies to isolated execution in this
project. It does not change permissions in your working directory.

Resume retained work explicitly. A managed change needs fresh planning, checks and review.
If you asked a question in the same project conversation before starting the change, open
[`/work` on the change](work-recovery.md#reconnect-a-change-after-editing-project-protection)
to review its original conversation before resuming.
An original observation made before editing can still qualify under the
[baseline rules](capabilities.md#verification-and-delivery). If a newly protected path is missing from the retained
input or already differs from the original capture, inspect that candidate and the policy.
Changing files in the live project leaves the retained input unchanged.

## Inspect check correspondence

Run an applicable command with `local check --project example --command 'your check command'` and
the saved or explicit execution setup. The CLI commands `local check`, `local protect` and
`work resume` for a local check keep normal recovery active without starting the model bridge.
Keep saved private paths separate from the project. A missing model client alone does not require
a setup change. If a Claude bridge is saved, specify the Docker configuration directory when
overriding the runtime.

Check output identifies the original work and run. Use `work resume --work WORK_ID` to repeat
the latest command in the same working directory, or add `--command 'your revised check'`.
With `local check --project example --checkpoint WORK_ID --command 'your revised check'`,
omitting `--cwd` also keeps the latest directory. Use `--cwd work` or `--cwd scratch` to change
it explicitly. A new check defaults to `/work`. A retry in `/scratch` gets fresh scratch space.
Each attempt records a new run and draws on the original work's execution allowance.

If the app stopped during a check, reopen it and choose **Open retained local check** from
`/work WORK_ID`. After cleanup is confirmed, **Resume original check** reviews the latest
command, including any revision. A charged attempt still counts. A reservation released before
execution is available again. **Inspect earlier result and output** shows the prior command and
its result when the latest attempt has no selected result. Only a new successful check can
establish correspondence after an interruption.

Changing project protection clears the check's current standing. Open the retained check to see
the previous and current policy revisions and any confirmed historical output. **Resume original
check** reviews the latest command under the current policy. Even if you restore the same protected
paths, run the check again before inspecting correspondence or recording a new candidate.

In `/local`, a finished check shows its command outcome, cleanup and original run, then **Next step
for this check**. The result and retained check menus offer **Inspect current check correspondence**
and **Record exact commit candidate** when the latest attempt is a successful `/work` check with
confirmed cleanup.

Otherwise, the retained menu explains the missing prerequisite and keeps original history, output
and recovery available. Inspect correspondence to establish whether the current project and staged
files match the checked snapshot. **Return to local tools** closes the result without another
attempt. **Inspect original receipt** retains access to output and limitations; long displays are
shortened.

If inspection or recording finds stale evidence, review the changed paths. From the result menu,
**Review another attempt of this check** opens the same retained check when another attempt is
available. Choose **Resume original check** there to review the command and remaining allowance.
Only a separate confirmation starts the attempt. If the original check changes while the result
is open, reopen its retained record before continuing.

```sh
gitjig local evidence --project example --work WORK_ID \
  --git-binary /absolute/trusted/git --home /absolute/gitjig-home
```

This operation requires no model or execution engine. It can inspect retained evidence even when
saved startup setup needs repair. It executes no new check and spends no execution allowance. It
uses the same work/run/result and original recorded runtime, rather than new defaults. Resumed
checks must retain their original work; their new run and consumed allowance remain visible.

The original command must have succeeded in /work with confirmed cleanup. Failed, cancelled,
uncertain and pending work is unavailable, as are commands started in /scratch. Same-lineage
unsettled producers also block correspondence. The report preserves the exact command/cwd and input
identities. Scratch remains mutable-or-unknown even for /work commands; this report does not infer
all their dependencies.

A successful command such as true does not prove that testing was adequate; assess what the command
actually verifies.

Exit 0 and CURRENT mean that the current full capture equals the tested capture and every staged
regular file matches its private captured raw bytes and executable mode. Exit 1 and STALE mean that
source or staged content differs. Exit 2 means unavailable evidence, unsupported input or an entry
failure.

The terminal explains each staged file mismatch beside its path. In CLI output, each entry in
`index.mismatchedPaths` has a reason at the same position in `index.mismatchReasons`. A refused
candidate includes the same comparison under `correspondence`.

| Reason | What to inspect |
| --- | --- |
| `missing` | The staged file is absent from the working tree. Check whether you intended to stage its deletion. |
| `type` | The working path is a directory or another non-regular entry. Check which file should be staged. |
| `content` | Raw bytes differ. Check unstaged edits, line endings, Git attributes and filters, even if Git status looks clean. |
| `mode` | Compare the staged executable bit with the working file's owner execute permission. |
| `content-and-mode` | Check both the raw bytes and the executable bit. |

Repeating a check on unchanged files cannot resolve an index mismatch. Decide which version
you intend to commit, align the working and staged files, then check the intended source again.

If the full source changed since the check, `sourceChanges` also reports the number of changed
paths and how many belong to `.git`.
Its `paths` list identifies additions, removals, content changes, permission changes, type changes
and dependency link changes. It lists project paths before Git metadata. Each list shows up to
100 paths. `index.remainingMismatches` and `sourceChanges.remaining` count the rest.

Intent-to-add, conflicts, symlinks and gitlinks in the index cannot receive CURRENT.
After `git add -N`, Git knows the path but has not staged the file contents. If you recreated
a staged deletion, the commit may still delete that file. Review `git diff --cached`, stage
the contents you want or clear the intent-to-add marker, then check the intended source again.

### What can change the comparison

The full capture includes ignored files, untracked files and Git metadata inside the registered
worktree. Changes to any of them make the evidence stale, even with an empty index mismatch list.
For example, a commit in a linked worktree can update objects and refs under the main worktree's
`.git` directory. In the linked worktree itself, capture includes its `.git` file and does not
follow it to a shared directory outside that worktree. Inspect the changed paths and rerun the
applicable check on the intended source. Files outside the index remain execution context.
The commit may omit these inputs. The registered entry and byte limits still apply.

Inspection and candidate recording allow the registered capture time for capture, the same time for
checking staged file content and another ten minutes for metadata. The
[overall limit](limits.md#git-and-local-files) defaults to 2 hours 10 minutes on newly registered
projects. Inspection waits for capture shutdown and removes temporary input after confirmed
termination. Cleanup uncertainty retains the exact private path for explicit recovery.

Gitjig checks Git status before and after capture and again before saving a candidate. If a file
changes from staged to staged with further unstaged edits, the operation stops. Inspect your edits
and rerun the check for the content you intend to commit. Edits that leave the same Git status
can still go undetected between observations.

This read is non-atomic. The index fingerprint is not a commit lock or authorization. Use the
optional receipt and audit path below to connect this evidence to a native human commit. A receipt
does not lock source or authorize a commit. Gitjig does not provide a general human commit/push
gate; agent-governed actions retain their own acceptance boundary.

The [native Git inspection precautions](#inspect-a-git-worktree) also apply to this comparison.
Agent execution retains its separate sandbox and procedure requirements.

## Record, commit and audit

For a human local workflow, Git makes the commit and gitjig records which prepared content matches
the original check. Keep your existing Git hooks and signing configuration. This path adds no agent
planning or review ceremony.

### Record the prepared content

Before the check, prepare an owned message file with LF line endings and a final LF. For example,
use `printf 'Describe the change\n' > /absolute/private/commit-message.txt` after `umask 077`.
Comments are literal text. Candidate recording refuses CRLF or a missing final LF rather than
silently normalizing bytes; `local prepare` alone accepts CRLF for rule validation.

Prefer a message file outside the project so editing it does not change captured source context.
Configure conventions, stage the intended changes, run preparation, and run an applicable `/work`
local check. Then record its exact current candidate:

```sh
gitjig local candidate --project example --work WORK_ID \
  --message-file /absolute/private/commit-message.txt \
  --git-binary /absolute/trusted/git --home /absolute/gitjig-home
```

The result reports RECORDED and a candidate UUID. It binds the entire index file/directory roster,
raw file content identities and executable modes, expected parent, intended branch, message digest,
conventions and original work/run/result/observation/capture. It saves no message body. Records
belong to this home and physical project directory.

Recording requires current successful original evidence and unchanged preparation inputs. It runs
no new check and spends no execution allowance.

Candidates cover an initial commit or an ordinary commit with one parent. If this worktree has a
pending merge, recording stops even when all conflicts are resolved and check evidence is CURRENT.
Review that merge with native Git. A pending merge in another worktree does not change this
worktree's intended parent. Check the intended source again before recording a later change.

If the comparison returns STALE during recording, no candidate is saved. The terminal shows that
comparison and returns to the same check. The CLI exits with code 2 and includes `workId`, `runId`
and the bounded `correspondence` report in its error output. Review the changed source and staged
files before repeating the check. Review and confirm recording again for the intended candidate.

### Commit with native Git

Review the staged diff, then commit with native Git using the exact message file and verbatim
cleanup:

```sh
/absolute/trusted/git -C /absolute/project commit --cleanup=verbatim \
  -F /absolute/private/commit-message.txt
gitjig local audit --project example --candidate CANDIDATE_UUID --commit COMMIT_REF \
  --git-binary /absolute/trusted/git --home /absolute/gitjig-home
```

Use the actual commit ID when retaining a result. Gitjig resolves a reference such as HEAD once
and reports the exact observed commit. If a branch and a tag share a name, use the full reference
such as `refs/heads/release` or `refs/tags/release`. An ambiguity warning stops the audit,
even when Git returned a commit. Check the name with trusted Git and review the corrected
reference or full commit ID. The terminal keeps the original candidate selected.

Normal native signing and hooks still apply. A hook
that changes staged content or message can cause MISMATCH even though Git committed successfully.
Audit leaves that commit intact. Inspect the differences and run applicable checks for a new
intended candidate rather than assuming the old check covers the change.

Exit 0 and MATCH mean historical correspondence of the whole tree, exact message, normal single
parent (or no parent for an initial commit), and original retained evidence. Exit 1 and MISMATCH
report which content bindings differ. Exit 2 means unavailable input, evidence or observation. An
amendment or merge receives no implicit exception.

Audit checks the identities of the selected commit's directories and files, including files that
are no longer checked out. Missing or damaged objects make the audit unavailable. Check the
repository with trusted Git and restore a complete local copy before retrying. Gitjig does not
fetch objects or inspect the contents of linked submodules.

Changed current work, branch or conventions are shown separately; they do not overwrite historical
evidence or make it current. Git author/committer values are unverified metadata. The intended
branch is preparation context, not proof of where the commit was created.

### Return to a recorded candidate

Find retained records with `gitjig local candidates --project example --home /absolute/gitjig-home`;
no model, engine or Git binary is required to list them. The list reports IDs, check references,
intended tree/parent and convention identities. Unsafe or malformed records are unavailable,
including records whose project cannot be read.

The CLI returns up to 1,000 entries per page for this project. For a smaller page, use
`--limit 25` (1–100). Records appear in order of recording time, newest first, followed by
unavailable entries. If `nextCursor` is present and non-null, pass its value to the same command
with `--before CURSOR`. Use the entire value, including the part after the dot. Stop when
`nextCursor` is null. If the receipt at the page boundary changes or disappears, start from
the newest records again. Keep the original receipts intact for later inspection and audit.

Neither MATCH nor RECORDED establishes test adequacy, independent review, current eligibility or
repository approval. Original captures can include ignored/untracked inputs that the commit does not
contain; the committed tree alone is not claimed to reproduce the command. Follow the repository's
actual review and permission rules separately. Whole-workflow and installed/provider qualification
remain subject to the [capability limits](capabilities.md).

An audit is a read-only observation. Closing the receipt or audit result, or cancelling the audit
form or confirmation, returns to the same candidate’s actions. Choose **Audit native commit** again
to edit the previous reference and review a fresh comparison. For each newly selected candidate,
press Enter to use `HEAD` or type the exact reference to audit. Check that reference in the review
before confirming. Use **Back** to return to the retained candidate list.

If a receipt changes or becomes unreadable while you have it open, dismiss the diagnostic to return
to the updated list. Select a candidate again before taking an action.

Choose **Inspect check used for this candidate** from the candidate menu or audit result to see the
original command and retained output. From a shell, run
`gitjig local candidate-check --project example --candidate CANDIDATE_UUID --home /absolute/gitjig-home`
for the same original output as JSON. This works without a live worktree, Git, model or runtime
setup. This inspection can open an earlier run after a later check. Closing returns to the same
candidate menu.
