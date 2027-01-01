# Conversations, assignments and goals

Use these checks for request entry, retained instructions, parent and child coordination, and goal
completion. Check the original work and recorded input through restart. Keep installed and source
evidence separate.

Check [the feedback plan](../verification.md) and
[shared fixture inputs](../verification.md#shared-fixture-inputs). Run the commands from the
repository root. Build first for direct tests that import compiled output.

- [Conversation and goal commands](#conversation-and-goal-commands)
- [Admission and assignment recovery](#admission-and-assignment-recovery)
- [Input, language and navigation](#input-language-and-navigation)
- [Original assignments and waits](#original-assignments-and-waits)
- [Terminal flow and installed goals](#terminal-flow-and-installed-goals)
- [Model requests and allowance holds](#model-requests-and-allowance-holds)
- [Wait notices and recorded results](#wait-notices-and-recorded-results)
- [Completion evidence and resource limits](#completion-evidence-and-resource-limits)

## Conversation and goal commands

### Conversations on a local engine

Use the [shared engine inputs](../verification.md#shared-fixture-inputs) and private Docker
configuration. The `interactionRuntime` group exercises the controller and interaction cases that
need the engine. Run these commands separately to include their companion checks.

- `npm run test:controller:runtime` checks captured sources, cancellation, late responses and
  recovery after process death. On reopening the same home, check both the original reservation
  and the disposition of the original container. Reopening again must leave usage unchanged.
- `npm run test:interaction:runtime` checks nested assignments, isolated project scopes, manual
  commands and shutdown. At a capacity of two, verify that waiting releases a slot and that
  the parent receives the child's result exactly once.

The sessions use controlled model responses. The checks do not require provider credentials.

### Goal evidence and endpoints

```sh
npm run build
node --test \
  tests/controller/goal-evidence-projection.test.mjs \
  tests/controller/goal-linked-completion.test.mjs \
  tests/controller/goal-endpoint-contract.test.mjs
```

Fresh completion evidence format 4 retains the complete selected plan verification declaration once
and shares only an exactly equal selected verification body through an identity/hash-bound reference
inside the same capsule.

It preserves every directory addition/removal, file/mode/link fact, check observation, witness,
review and finding, the complete private source fingerprint and the captured completion-evidence
resource selection. Historical reviews without a selection retain the 256 KiB limit. Formats 2/3
retain their literal replay.

Controlled large declarations reach actual original author, separate Goal review and final
acceptance; missing or changed canonical records and oversized unique evidence remain refused.
Controlled ledgers exercise actual evidence admission, malformed/mismatched BASE/candidate rosters,
source drift and unchanged historical format 2; software endpoints still require actual governed
candidate/check/review evidence. No engine or paid provider.

### Publication of governed results

```sh
npm run build
node --test \
  tests/controller/governed-result-publication.test.mjs \
  tests/controller/governed-detail-chunks.test.mjs \
  tests/controller/recorded-result-summary.test.mjs \
  tests/pi/conversation-result-detail.test.mjs
```

Original delegated publication with immutable rich detail, current-source guards at each I/O
checkpoint and full semantic revalidation inside final publication. Covers expensive result
inspection, source or selected-evidence drift, an explicit per-operation I/O timeout, joined handles
and cold detail integrity. Version 1 preserves its 16 MiB artifact limit.

Larger exact snapshots use a version 2 index up to 1 MiB and authenticated 1 MiB chunks, subject to
the selected publication ceiling. Whole-operation root custody and an ordered final hash check
prevent success from incomplete archives. Version 2 native pages read only the index and at most two
chunks, preserving 4 KiB text and 8 KiB responses.

Real Controller/Pi lifecycle with controlled producers; no paid provider or actual engine.

### Goal coordination

`npm run test:goals`

Original goal author/reviewer turns, exact explicit owner-continuation attribution, bounded status
and full-field omission identity, retained legacy and corrupted-proof controls, goal
entry/crash/migration/provenance and CLI/terminal management; controlled providers, Git and Python 3,
no paid model or engine. Engine-backed goal WAIT and governed-evidence consumers require the
separate explicit runtime profile.

### Terminal interface

`npm run test:ui`

Native components, local Git entry and OS PTY input. Git and Python 3 required. The standalone lane
runs two isolated test files at a time with 2,400 seconds after build. Combined plans run serially
and include the UI allowance in the focused command and total budget. Files shared with other groups
run once.

### Usability journeys

`npm run test:usability:journeys`

Original launch-context project registration/correction, preallocation feedback, goal allowance
correction, result-to-branch scoped handoff, queued unstarted-task cancellation and owner review of
updated gitjig workflow rules, including original EN/KO terminal/reopen and native local
preparation; Python 3 and trusted Git, no paid model, engine or personal-state changes.

Rule-review fixtures change only their owned payload's definitions. The standalone lane runs two
isolated test files at a time with a 900-second budget after build. Combined plans keep serial
execution and include this allowance in the focused command and total budget. Scripted records/drive
qualify only their stated mechanics; whole-product and live judgment remain separate.

## Admission and assignment recovery

### Context assignment recovery

`npm run test:context:assignment:recovery`

Actual SDK single-original inherited task recovery/reentry, ancestor/foreign-caller refusals and
existing direct recovery regressions; no governed model/engine.

### Context assignment in a runtime

`npm run test:context:assignment:runtime`

Existing engine/private shared runtime: original inherited task paused before governed dispatch,
explicit cancellation/recovery, same-task real procedures and one owned native endpoint.

### Abrupt exit during installed assignment

`npm run test:install:context:assignment:abrupt`

Explicit current immutable bundle/shared engine: genuine installed inherited SDK write/SIGKILL,
settled parent WAIT, missing/exact-runtime reconciliation, separate owner allowance, same original
task recovery and one local send; missing-history SDK refusal/exact-byte restoration/retry with no
child spend during refusal.

### Installed assignment recovery

`npm run test:install:context:assignment:runtime`

Explicit immutable current bundle and shared engine: copied installed-payload-only driver, actual
`/work` recovery and same-original inherited SDK recovery/reentry, actual checks/review/local send.

### Context admission recovery

`npm run test:context:recovery`

Actual unbound SDK and scripted HTTP codec, retained same-context admission/continuation, owner form
and bounded adverse/lifecycle cases; separate isolated homes.

### Admission recovery in a runtime

`npm run test:context:recovery:runtime`

Explicit existing engine/private shared runtime: recovered original clone, NEW governed assignment,
effective checks/independent review and one owned native fixture endpoint.

### Installed admission recovery

`npm run test:install:context:recovery:runtime`

Explicit current immutable bundle, existing engine/private shared runtime and Python: actual
installed `/work` Back/cancel/confirmation, recovered context, NEW SDK task, current procedures and
original finite local endpoint.

### Installed agent recovery

`npm run test:install:agent:recovery:runtime`

The same explicit current immutable bundle and private shared runtime profile as the managed lane,
plus trusted Git 2.55.x and Python. Separate installed original-coordinator/task/native-origin
recovery: actual SDK-observed epoch/direction, one owner root cancellation, separate
admission/allowance/grant decisions, same-original reentry and conditional local send.

HTTP replies are scripted. The case does not qualify a live host or an uncertain transmission.
The [managed case limit](runtime.md#managed-installation-cases) includes a fresh installation.

### Ordinary owner admission

Run `node tools/verify-changed.mjs --group ordinaryAdmissionRecovery`. The 240-second group
covers interrupted input previews, the work commands and the recovery terminal. It uses
`/usr/bin/python3` and the real Pi SDK with controlled responses. It needs no account or engine.

Cancel an ordinary conversation and inspect its original request, session, input and remaining
allowance. Back must leave the work unchanged. Confirming recovery restores admission without
dispatching a turn. A separate request continues the same work. The long history check runs 129
turns, changes the oldest record and checks refusal before continuing to turn 130. Other cases
check held inputs, cancelled waits and rollback when a transaction or result fails.

For the controller checks alone, build and run
`node --test tests/controller/ordinary-admission-recovery.test.mjs`. Project execution and live
waiting children have separate checks. Use the installed procedure below for a saved installation.

### Restore an installed conversation

`node --test tests/installation/ordinary-recovery.test.mjs`

Use a populated offline `npm_config_cache` for the locked dependencies, trusted Git and Python 3.
This check installs outside the checkout and uses Pi with controlled responses. It needs no engine
or paid account.

1. Create an unbound conversation with a startup grant and cancel its work through the controller.
2. In the installed terminal, try Back and cancel the reason prompt before confirming `/work`
   recovery. Repeat those choices in `/repo` before renewing the same grant. The draft and
   prior spending must survive both decisions.
3. Reopen in a new process and inspect the restored work without changing the records. Only a
   separate input can continue the conversation. Check the original work and grant IDs and the
   unchanged receiver.

Product imports must resolve inside the installation. The terminal guard refuses subprocesses,
workers, network access and ordinary turn dispatch. The grant starts unused here. The source
lineage checks cover prior spending and exhaustion. Native reauthorization and governed
completion have separate checks.

The [case budget](../verification.md#private-source-installation-deadlines) covers installation,
three cold processes, a terminal session and Git setup and readback.

### Original assignment recovery

`node --test tests/controller/assignment-recovery.test.mjs` after a build

Cancelled governed-assignment recovery: actual in-process Pi coordinator and public assign/cancel
paths stopped before the governed model/engine, exact caller/task/model correspondence,
transactional and bounded authority history, old asynchronous tails, restart, and exact held
propagation of later root owner input, including a controlled listener fault, bounds and a
controlled completed result.

It also covers reauthorization of the same definitely-unsent native-origin integration through the
actual tool path, stopped after queue admission, including refusal after a different later task
cancellation. Source-fit consumption of held input is not exercised because drive is stubbed;
completion, procedure evidence and source-fit decisions are controlled. Each case runs in a separate
child process with its own home.

The assignment recovery group allows 360 seconds. The context assignment recovery group allows
240 seconds. The runner executes shared files once when you select both groups.

## Input, language and navigation

Assignment wait-operand feedback after build uses `tests/controller/conversation-wait.test.mjs`,
`tests/controller/reentry-allowance.test.mjs` and `tests/pi/coordination-mcp-schema.test.mjs`. The
original scripted SDK/controller path rejects a conversation ID without quiescing, then admits the
accepted receipt's exact assignment operands. Initial/reentry receipts and owner-action refusals
keep their separate meanings.

The same controller/SDK controls distinguish a rejected new assignment at its creation limit from
legal explicit same-target reentry with remaining original work allowance, preserving original
allocations and instructions requirements. These model-free controls do not establish live-model
adherence.

Retained-work language feedback after build uses `tests/ui/work-commands.test.mjs`,
`tests/ui/ordinary-task-cancellation.test.mjs`, `tests/ui/exact-review-localization.test.mjs` and
the original work/planning-failure/cancellation/startup/resume terminal files. Add
`tests/ui/allowance-review-pty.test.mjs` for actual 80-column EN/KO complete review, default-back and
explicit shared-allowance confirmation.

Cover EN/KO discovery and action identity, paged literal evidence, complete original/proposed
counters and bounded family-preview omissions, complete exact-review pages, changed language during
menu/confirmation and owner/source handoffs. Read/cancel must preserve records and drafts; reviewed
writes keep original Controller checks.

These controlled source-terminal checks do not establish installed delivery or learned-provider
convergence.

Independent project navigation feedback after build uses
`tests/ui/project-independence-pty.test.mjs`. Actual English and Korean CLI frames cover project
refusal, error details, the independent-conversation shortcut and selection of another project.

Controlled original assignment standing remains intact, including work, inputs, history, draft and
spent allowance; counted guards refuse model, process and network execution. This is navigation
qualification, not live provider or engine qualification. Optional `GITJIG_UI_EVIDENCE_ROOT` retains
closed private fixture copies outside registered projects.

`tests/ui/new-conversation-language.test.mjs` covers captured reply/system language, stable scope
values, cancellation and language drift before and after allocation; a retained-created failure must
identify the original new conversation for recovery.

Request-entry heading feedback after build uses `tests/ui/request-navigation-pty.test.mjs`,
`tests/ui/request-cancellation-pty.test.mjs`, `tests/ui/request-live-input-pty.test.mjs`,
`tests/ui/activity.test.mjs` and `tests/controller/conversation-progress.test.mjs`. Current
first-line assertions distinguish local preparation, cancellation and an overlapping original
response, including English/Korean pane navigation.

Receipt holds and local scripted providers do not qualify external provider or engine behavior.

## Original assignments and waits

Assignment operation feedback after build uses `tests/pi/coordination-mcp-schema.test.mjs`,
`tests/pi/provider-schema.test.mjs` and `tests/controller/assignment-operation.test.mjs`. These
model-free controls exercise original Pi validation, packaged MCP transport, provider metadata
lowering and the real Controller admission boundary.

Missing or invalid operations allocate no assignment resources and preserve the finite child grant.
The controlled governed outcome does not qualify live model behavior or engine execution.

Same-target governed reentry feedback after build uses
`tests/controller/governed-reentry-runtime.test.mjs` with the
[existing runtime and shared fixture root](../verification.md#shared-fixture-inputs). Separate fresh
worker processes preserve the process-fixed Pi artifact root.

The public SDK/Controller exercises both explicit owner continuation and accepted-WAIT failure
continuation through same-target reentry and a final result wait, without another owner input. The
owner case uses the default 8,192 executions. The accepted-WAIT case selects 32.

Both retain the sole assignment grant, the initial execution ceiling and its derived resolution
ceiling, and refuse a stale target before current reentry. Explicit lower and legacy ceilings remain
literal. Original output/claim/BASE identity and spent allowance survive; actual isolated
author/check/review closes the code duty.

The registered project and checker remain unchanged, all original runs/leases settle and full
container IDs are checked absent on the same daemon after normal close. Model judgments are
scripted; this does not qualify learned Native decisions or installed delivery. Evidence, including
failed fixture runs, stays in private external worlds rather than captured projects.

Ordinary missing-report WAIT feedback after build uses
`tests/controller/ordinary-failed-wait-runtime.test.mjs`. It requires an explicit existing
`GITJIG_DOCKER_BINARY`, `GITJIG_DOCKER_CONFIG_DIRECTORY`, `GITJIG_DOCKER_CONTEXT`, immutable
`GITJIG_RUNTIME_IMAGE` and an already-shared external `GITJIG_RUNTIME_FIXTURE_ROOT`.

The original SDK/Controller and real engine exercise dependent/nondependent diagnostic continuation,
goal charging/holds and rollback-controlled provenance drift, plus actual post-enqueue
child-input/run/publication changes and stale queued-receipt retry.

Owner supersession controls include exact selected input, repeated owner queue and public
captured-file input; existing input-context source and artifact checks remain separately exercised.
Raw controlled prose deliberately omits the report; no automatic report fixture or paid provider is
used. These checks do not establish learned model adherence or installed delivery.

Completed-assignment feedback checks after build use
`tests/controller/completed-assignment-feedback.test.mjs`,
`tests/controller/reentry-allowance.test.mjs`, `tests/controller/context-coordination.test.mjs`,
`tests/pi/coordination-mcp-schema.test.mjs` and `tests/pi/provider-schema.test.mjs`.

The provider-schema lane must exercise the current packaged Claude metadata lowering and original
Pi/MCP validators, including an optional exact assignment selector that requires its target/revision
pair.

Actual Controller/Pi controls reach original review readiness and exercise exact assignment
selection, direct/context authority, stale/foreign/obsolete operands, cancellation/cleanup and
prospective budget refusal without new source writes. The `assignmentRecovery` group includes an
agent-only claim that must leave the original candidate held, even if the simulated adjudicator
accepts a scope change.

A direct owner input on the same work produces a new checked and reviewed candidate bound to that
input. The test also extends only the resolution allowance through the owner API and rejects a
replay of the stale extension. The model decisions and physical check execution are controlled.
Installed corrective use and live provider behavior need separate evidence.

Focused model-free feedback after build includes `tests/controller/role-input-context.test.mjs`,
`tests/controller/input-delivery-status.test.mjs`,
`tests/controller/governed-result-publication.test.mjs`,
`tests/pi/conversation-result-detail.test.mjs`,
`tests/controller/goal-evidence-projection.test.mjs`,
`tests/controller/goal-linked-completion.test.mjs`,
`tests/controller/criteria-refresh-failed-wait.test.mjs` and
`tests/controller/goal-explicit-wait-resume.test.mjs`.

These exercise compact immutable observations, scoped artifact pages, current goal evidence and
original failed-WAIT continuation through owned controller/SDK fixtures.
`tests/ui/input-delivery-attention-pty.test.mjs` additionally checks EN/KO pane and retained-input
inspection with an explicitly controlled active-view state; the separate reviewer runtime PTY
qualifies actual live role delivery.

Controlled records establish the stated boundary behavior, not actual engine execution or
native-provider maturity.

Recorded governed-result handoff feedback additionally uses
`tests/controller/recorded-result-summary.test.mjs` and `tests/ui/change-result.test.mjs`. The
original publication and exact detail reader retain the shared inspection reading; controls cover
unavailable/baseline/carried evidence, whole-entry omissions, legacy absence and reading drift
during archive IO. These model-free checks do not qualify learned final-answer quality or source
application.

## Terminal flow and installed goals

The managed-work terminal lane is `node --test tests/ui/managed-change-runtime.test.mjs` (Python 3
required). Supply `GITJIG_DOCKER_BINARY`, `GITJIG_DOCKER_CONTEXT`, immutable `GITJIG_RUNTIME_IMAGE`,
canonical `GITJIG_DOCKER_CONFIG_DIRECTORY` and an already-shared `GITJIG_RUNTIME_FIXTURE_ROOT`.

The healthy case starts without a runtime, saves and applies the reviewed fields in the same
terminal, then reaches the actual check, distinct review and retained-result reopen. It enters the
supplied Docker executable path and checks that the saved and executed route uses the resolved
executable.

It resumes the same cancelled work while holding settlement after the real drive has produced a
review-ready result, checking that the terminal shows the pending state and only advertises
completion after release. A separate preconfigured case proves refusal for a repeatedly incorrect
author. Both use synthetic provider HTTP responses.

The focused rejected-report case prepares a candidate with a scripted SDK model, executes the
original failing checker in Docker, and opens the exact result in a fresh terminal to verify
recorded stderr without another attempt. Run with the source entry or set `GITJIG_TEST_CLI_ENTRY` in
an isolated QA tree bound to the same installed product modules; the fixture does not qualify actual
model judgment or delivery.

Failed tests retain the exact home and journals; inspect and reconcile their owned resources before
another run. The fresh setup scenario runs the original CLI/UI from an owned project directory
through setup, same-session runtime application and original managed admission with a saved-only
bridge change.

Setup opens explicitly with `/ready`; only required account choices, a dummy credential and the
owner request are otherwise typed; Docker metadata is owned scripted output and workflow drive is
controlled after capture. This verifies keyboard/default composition, not a real engine or model.
The model-free UI roster has a 2,400-second focused budget.

That explicit roster runs at most two isolated test files concurrently; each file owns its scratch
homes and PTYs. Combined groups and engine/installed lanes remain serial. Focused single-file checks
are preferred during editing.

Use `npm run test:goals` for finite original-codec goal loops, fresh owner-entry atomicity/authority
recovery (trusted Git required), crash recovery, migration, model-free CLI management and an actual
terminal navigation/pause scenario (Python 3 required, no paid account/engine).

The separately selected `tests/controller/goal-wait-runtime.test.mjs`,
`tests/controller/goal-owner-decisions-runtime.test.mjs` and `tests/controller/goal-governed-runtime.test.mjs` require the
[explicit engine variables](../verification.md#shared-fixture-inputs), including the already-shared
`GITJIG_RUNTIME_FIXTURE_ROOT`. They verify actual child reads, counted original WAIT
continuation/cancellation, original owner file evidence after restart, refusal after a changed
obligation and fresh independent review of the same assignment after a project protection edit.

The portable migration test reconstructs schema 7. The [historical installation check](runtime.md#historical-installation-inputs)
uses explicit immutable bundles to exercise an actual schema 7 to 8 upgrade.

After build, `node --test --test-concurrency=1 tests/installation/goal-owner-input.test.mjs` uses
the same explicit engine/shared-root/Git/Python profile and current immutable bundle receipt.

The normal installed launcher exercises a project-bound Goal question, English 40-column
answer-and-continue, Korean 80-column exhausted-answer retention, cold reopening, separately
reviewed allowance/resume and distinct completion review. Actual SDK author/reviewer runtimes and
cleanup are observed; HTTP replies are controlled. This lane does not qualify governed changes or
external delivery. Each of the two cases includes [fresh setup](runtime.md#managed-installation-cases).

`node tools/verify-changed.mjs --group ordinaryManagedInstalled` requires the same explicit
engine/shared-root/Git/Python profile and current immutable bundle receipt. A plain project
conversation requests a change under a finite startup delegation; actual SDK child assignment,
checks, independent review and one private local branch send produce its result.

A cold normal launch retains the selected parent and exact unsent draft without dispatch. A
subsequent plain explanation request reads the original child and delivery publications through
actual SDK tools, spends one ordinary response and creates no replacement child, procedure or send.

The 40-column terminal and persisted records show the result with controlled HTTP answers.
Live model judgment, hosted delivery and agent-assignment recovery need separate checks.

`npm run test:install:goal:endpoint` requires the same explicit existing
engine/shared-root/Git/Python profile and `GITJIG_CLI_FINAL_BUILD_RECEIPT` pointing to a freshly
built immutable current bundle. Its owned HTTP model fixture starts an unseeded independent goal,
drives actual SDK child WAIT and governed checks/reviews to one authorized native local endpoint,
then performs a distinct read-only goal completion review.

A separate fresh world changes the original child direction during held completion review and
requires refusal while preserving the already confirmed send and spend. This qualifies the scoped
installed composition, not live model judgment or remote-host authority.

## Model requests and allowance holds

`tests/controller/conversation-language.test.mjs` exercises optional saved reply-language state
through original native request/tool loops, restart, clone/fork and compaction with scripted prose
that contains no language clue. It also covers automatic retained-source references, sibling
isolation, stale choice and invalid-state repair. Run it through `test:interaction:native`; no paid
provider or engine is used.

`tests/ui/configuration-inspection.test.mjs` covers full startup/effective preference detail through
the original terminal layout and role-model form/commit drift.

`node --test tests/controller/ordinary-request-limit-wait.test.mjs tests/controller/original-failed-wait.test.mjs`
checks current direct accepted-WAIT diagnostic continuation. The first uses original Controller/Pi
SDK with a read-only controlled physical scope: actual request caps, dependent/nondependent and
mixed-family waits, legacy missing reports, late marker/publication drift, owner supersession,
project-switch ordinals and paused/exhausted admission.

No engine or live model is used. Real engine and installed entry qualification remain separate.

Ordinary request-limit feedback after build:
`node --test tests/controller/conversation-request-limit*.test.mjs tests/ui/conversation-failure.test.mjs tests/ui/conversation-request-limit-pty.test.mjs`.
These use original Controller/Pi SDK turns, actual terminal input and cold reopening with controlled
streams.

They cover the exact admission ceiling, cancellation/provider-error distinction, captured
file/literal inputs, current provenance, bounded retained assignment links and UI error ordering.
They use no live provider or engine; they do not qualify automatic parent continuation or model
judgment.

Run `node --test tests/controller/context-budget.test.mjs` after a build to check a shared
execution allowance. Three conversations start concurrently. The first admission establishes
the common allowance. The worker checks all three histories, the common delegation root and
both clones’ limits. Unresolved cleanup must block the original work and a dependent clone
without consuming either queued request. The test supplies family metadata and local model
responses. It does not exercise public clone registration.

Known assignment allowance holds are checked by `tests/controller/reentry-allowance.test.mjs`
alongside `tests/controller/assignment-wait-outcome.test.mjs` and
`tests/controller/context-coordination.test.mjs`. These exercise original Controller/SDK status,
explicit unaccepted reentry, no new wait/source/dependency, shared reserved usage, owner extension
and useful partial planning.

Governed planning uses real capture and a controlled read-only physical scope; later drive is
stopped before implementation. No engine or live model is qualified.

Known allowance admission uses `tests/controller/role-input-budget.test.mjs` and
`tests/ui/managed-model-guidance.test.mjs`: exhausted execution and role-specific resolution must
stop before model preparation, available credit must still reach it, and shared spend during
selection must fail the final atomic reservation.

Readiness must prefer the original allowance action over unrelated model repair without blocking a
planner on a later role's resolution cost. These controls allocate no paid provider request and do
not qualify a new continuation or allowance grant.

## Wait notices and recorded results

Native provider wait notices after build use
`node --test tests/pi/native-provider-activity.test.mjs tests/ui/activity.test.mjs tests/workflow/adapter-native-format.test.mjs tests/workflow/adapter-native-ordinary-status.test.mjs`.

The two Native fixture entries share `tests/workflow/native-format-cases.mjs` but run in separate
Node test processes, preserving one bridge owner per process and normal Controller ownership and
shutdown. Controlled Native transport exercises the actual SDK, ordinary and governed live handles,
and EN/KO status rendering; source observer semantics and lifecycle settlement remain separate
evidence.

Scalar bounds, successor/dispose isolation and optional display failures require no live provider or
engine.

Parent result metadata after build uses
`node --test tests/controller/assignment-result-metadata.test.mjs tests/controller/assignment-wait-outcome.test.mjs tests/controller/original-failed-wait.test.mjs`.

The controlled public SDK continuation reads one named status and its exact immutable compact
publication, distinguishes a retained candidate from formal checks, and leaves list/WAIT
presentation and original child evidence unchanged. Corrupt, foreign, duplicate-key and oversized
metadata remain unavailable. These model-free fixtures do not qualify learned final reporting or an
implemented candidate.

Waiting activity after build uses
`node --test tests/controller/conversation-wait.test.mjs tests/ui/waiting-activity.test.mjs tests/ui/activity.test.mjs tests/ui/task-presentation.test.mjs`.
The Python-backed `tests/ui/waiting-activity-pty.test.mjs` additionally checks actual EN/KO terminal
frames, preserved input focus/draft and normal restoration.

The controlled dispatch releases only its own fake governed body when the original UI quiesces;
execution guards prohibit new model/network/process work during display. The same maintained PTY
also checks relationship rows in the pane language when the child has a different language, with
matching recorded task context.

`tests/ui/navigation.test.mjs` covers bounded relationship status, physical-state priority and
omission counts. These tests establish read-only cursor/target presentation, not native settlement
or resume eligibility.

Parent recorded-result display: after build,
`node --test --test-concurrency=1 tests/controller/recorded-delegated-results.test.mjs tests/controller/recorded-delegated-results-project.test.mjs tests/controller/assignment-result-metadata.test.mjs tests/ui/recorded-delegated-result-pty.test.mjs`
checks actual controlled assignment/WAIT/publication and cold owner reads, existing Native status
authorization, and 40/80-column EN/KO terminal frames, including 18-row screens, alongside a
deliberately misleading parent answer.

The candidate is a controlled retained BASE copy; this proves display correspondence, not
implementation correctness, model judgment or procedure success. The PTY fixture forbids additional
execution after setup and requires restored terminal state and unchanged original result records.

Historical assignment ordinal checks use
`node --test --test-concurrency=1 tests/controller/assignment-ordinal-history.test.mjs tests/controller/assignment-ordinal-recovered.test.mjs tests/controller/assignment-recovery.test.mjs tests/controller/context-assignment-recovery.test.mjs`
after build. The `assignmentRecovery` group includes both ordinal controls and the cold-start
terminal test.

It requires Python 3 and Git and allows 360 seconds for the serial run. The dedicated history
control uses actual project transitions and assignment admission with physical ordinary scope
controlled; it does not execute project code or establish learned-provider completion. Existing
recovery suites preserve original actor/input/root/context/cancellation and large-progress controls.

Invalid ordinal tests use the actual source-work domain rather than the actor's conversation
generation.

## Completion evidence and resource limits

Completion-resource feedback also uses `tests/controller/goal-evidence-projection.test.mjs`
and `tests/controller/goal-linked-completion.test.mjs`. These checks preserve old
presentation/resource meanings and selected source hashes, exercise complete
Native review above the ordinary 512 KiB input ceiling, and keep explicit smaller
owner selections, invalid startup refusal and the independently selected reviewer
context bound effective. Generated-review delivery must retain its exact header,
capsule hash and captured resource declaration through final acceptance. A larger
capsule setting does not weaken Native history or model-context admission.
