# Local Git, delivery and repository operations

Choose the endpoint under test. A local check, a prepared delivery, a confirmed receiver update and
an observed pull request each need their own evidence. Use owned repositories and controlled
services within the selected fixture.

Check [the feedback plan](../verification.md) and
[shared fixture inputs](../verification.md#shared-fixture-inputs). Run the commands from the
repository root. Build first for direct tests that import compiled output.

- [Local Git](#local-git)
- [Save a result in its source](#save-a-result-in-its-source)
- [Repository rules and contributions](#repository-rules-and-contributions)
- [Publication records](#publication-records)
- [Register and authorize receivers](#register-and-authorize-receivers)
- [Integration operations](#integration-operations)
- [Source ownership and installed results](#source-ownership-and-installed-results)
- [Terminal paths and folder copy](#terminal-paths-and-folder-copy)
- [Source identity and dispatch](#source-identity-and-dispatch)
- [Local evidence, GitHub handoff and merge](#local-evidence-github-handoff-and-merge)
- [Transcript and confirmation controls](#transcript-and-confirmation-controls)

## Local Git

### Local tools in the terminal

`npm run test:local:ui`

Selected-project Git/convention/preparation/check/evidence/candidate/audit terminal consumers;
native process-group and capture cleanup, real Git commits/hooks and Python 3. Prior successful check
provenance is synthetic; no model or engine qualification.

### Local check results in the runtime

`node --test tests/ui/local-check-result-runtime.test.mjs` after a build

The terminal runs a real check, records a candidate, repeats the same check and audits the owner's
native Git commit twice, including after reopening. The audit distinguishes the original run and
result from later work. Separate English and Korean cancellation cases verify the draft, exact work
and run, one consumed execution and cleanup.

Set `GITJIG_TEST_LOCAL_CANCEL_LOCALE` to `en` or `ko` to isolate a cancellation case. The
`localResultRuntime` lane requires the private shared runtime profile, trusted Git 2.55.x and Python 3.
It uses no model, seeded check or live service.

### A second change after landing

`node --test tests/controller/normal-landing-repeat-runtime.test.mjs` after a build

Two distinct governed changes, PRs and exact native hosted endpoints through actual runtime
checks/reviews, owned HTTPS Git and merge fixtures. Demonstrates two external maintainer merges with
unchanged base policy, writable colleague branches, exact source synchronization and second-base
ancestry.

Between cycles, EN and KO owner terminals open the first confirmed merge from the catalogue and from
the direct operation entry. Closing next-change guidance returns to the same record without Native
calls, draft changes or ledger changes. Set `GITJIG_TEST_CLI_ENTRY` to exercise that terminal
boundary from a separately installed package and `GITJIG_UI_MODULE_GUARD` to exclude checkout
fallback.

Requires the private shared runtime profile, trusted Git 2.55.x and Python 3. Synthetic provider
judgments and owned service replies; terminal-only installed coverage when explicitly selected.
Persistent-goal, live-host and unattended-repeat qualification remain open. Separate 240-second
`twoCycleRuntime` lane.

### Local Git inspection

`npm run test:local:inspect`

Actor-neutral rules/conventions/preparation and native Git inspection, independent optional
saved/explicit runtime metadata, malformed/unsafe agent setup and common ownership separation,
SDK/process/network-free rule/protection reads, static helper/promisor refusal, stable-config
preservation and late-helper drift limits; Git on PATH, no model or engine

### Local evidence

`npm run test:local:evidence`

Synthetic settled-ledger fault injection with original native Git/capture and real commits/hooks:
index/tree edge states, exact historical provenance, same-lineage holds, candidate cancellation and
worker shutdown; Git required, no engine or model

### Installed local checks without an engine

`npm run test:install:local` or `node tools/verify-changed.mjs --group localInstalled`

A private offline npm snapshot exercises the installed CLI and terminal, including Korean history,
original work and run IDs, source/index correspondence, stale refusal, candidate recording and
native commit audit with a hook-altered commit. A synthetic prior check seeds the history. The
capture worker and Git operations are real. Requires the prepared `npm_config_cache`, trusted Git
and Python 3. This lane needs no engine or model.

### Installed local checks with an engine

`npm run test:install:local:runtime`

Separate explicit-engine lane: fresh npm installation outside checkout, actual installed
`local check` → current evidence → candidate → native Git commit → historical audit; hidden/ignored
drift, failed-check refusal, stale-candidate refusal and hook mismatch. Requires the five explicit
runtime variables below, a private canonical already-shared fixture root, and an explicit populated
locked `npm_config_cache`.

No seeded successful check, model or live hosting; full terminal setup remains separate

## Save a result in its source

### Initialized source repositories

`npm run test:effects:source-initialized`

Original initialized-client proof and guarded same-client resume, fixed snapshot operands, exact
prepared descriptor references and affirmative no-launch journal references; final-callback
byte/identity/FIFO/symlink/directory substitutions and reentrant handle consumption.

Closed reference-based reconciliation checks complete original causal journals, missing versus
contradictory acknowledgment, changed identities/flags/output and moved destination refs. Trusted
Git and disposable owned repositories required; no model or engine. Focused budget 120 seconds after
build. This native boundary does not establish owner permission or source-send UI acceptance.

### Source ownership metadata

`npm run test:effects:source-owner:metadata`

Internal atomic source owner-adoption transaction and closed historical records, bounded
uncertainty/catalogue routing, rollback/idempotence and scope corruption. Actual Store/owner with
controlled proposal facts; no native or procedure-standing qualification, engine or model. Focused
budget 60 seconds after build. Actual custody/adoption uses the separate normal-runtime lane.

### Proposal metadata

`npm run test:effects:source-proposal:metadata`

Bounded source-proposal artifact/custody, original operator-route mechanics and scoped publication
text windows, including UTF-8, cumulative IO bounds, path substitution and joined close; no model or
engine. Focused budget 60 seconds after build. Controlled standing fixtures establish only their
declared mechanical boundary.

### Proposals in the runtime

`npm run test:effects:source-proposal`

Original Controller preparation/retention/inspection with normally produced current standing,
scripted roles and actual owned runtime checks, plus native Git. Requires the explicit private
Docker configuration and fixture root, immutable image and local context used by runtime lanes.
Focused budget 180 seconds after build. No paid provider, source send or owner/UI acceptance claim.

### Native source snapshots

`npm run test:effects:source-snapshot`

Private source-snapshot projection, exact capture/context correspondence and bounded Git batches,
including representative tracked assets, consented whole-file text additions absent from the Git
basis, and large fixture cost. Tracked dirty-baseline overlays and changed opaque product remain
unsupported. Trusted Git and disposable owned repositories required; no model or engine.

The focused group allows 180 seconds after the build. This backend lane does not establish owner
consent, source sending or installed UI acceptance.

### Saving a source branch

`npm run test:effects:source-branch`

Closed source-repository native policy and create-only transport: actual owned Git, causal
new-branch receipts, same-commit races, private configuration output, cancellation, worktree
metadata and receiver housekeeping. Disposable repositories and trusted Git required; no model or
engine. Focused budget 240 seconds after build. This primitive does not establish
owner/controller/UI endpoint acceptance.

Shared transport changes also retain the separate legacy Git consumers and their additive budget.

### Preview ownership

`npm run test:effects:preview-ownership`

Pinned source-basis metadata and free preview ownership at the actual native factory and restart
boundary: original Store admission, root/runs identities, interrupted producers, cancellation and
bounded journal recovery. Disposable homes and trusted Git required; no model or engine. Separate
focused budget 120 seconds after build.

Pre-native settlement requires the qualified durable-store ordering proof; older or uncertain
admissions remain held. This lane does not qualify a public preview or delivery UI.

### Native process supervision

`npm run test:effects:supervisor`

Original owned process-group cleanup with inherited/closed pipes, a transient unavailable probe, a
forward wall-clock jump and persistent uncertainty. Uses the installed Node supervisor with
disposable owned child processes; no Git executable, model or engine is required. Focused budget 60
seconds after build. Persistent uncertainty must remain UNKNOWN.

## Repository rules and contributions

### Contribution tracking

`npm run test:contributions:core`

Tracked identity, cancellation, refresh, summary and publication records, and `repo track` exit
status across partial reads, recovery and replacement. Uses OpenSSL and local HTTP/HTTPS fixtures.

### Find retained contributions

`npm run test:contributions:discovery`

Bounded retained GitHub resources, model/runtime-free CLI recovery and original terminal
registration/tracking/explicit refresh/local summaries/summary-parent routing; Python 3 and OpenSSL,
owned synthetic HTTPS only, no model/engine/live service

### Repository controls

`npm run test:repo:ui`

Source owner forms, staging, original plan actions, credential serialization and joined shutdown;
actual CLI/UI against owned synthetic HTTPS, OpenSSL and Python 3 PTY required, no live
hosting/model/engine

### Repository entry

`npm run test:repo:entry`

Observed identity registration, retained target/plan discovery and no-recovery ledger checks through
source CLI and owned HTTP/TLS; GitHub CLI uses a test-only connection mapping, OpenSSL required, no
live hosting account/model/engine

### Apply repository configuration

`npm run test:repo:configuration`

Native Gitea/GitLab existing-setting update, owner ledger/restart/cancellation, uncertain outcomes
and original model-free CLI over owned HTTP/TLS fixtures; OpenSSL required, no live hosting
account/model/engine

### Create protection

`npm run test:repo:create`

Native Gitea/GitLab explicit protection creation, whole role grants, absence/race refusal, retained
native identity after partial/lost responses and original CLI restart; owned HTTP/TLS fixtures,
OpenSSL required, no live account/model/engine

### Read repository policy

`npm run test:repo:inspect`

Original source CLI and native HTTP/TLS Gitea/GitLab observation boundaries with owned synthetic API
fixtures; OpenSSL required, no hosting account, model or engine

### Platform adapters

`npm run test:platform`

Local HTTP and TLS checks, including GitHub target registration, contribution reads and the tracking
CLI. Requires OpenSSL.

### Installed contribution records

`npm run test:install:contributions`

Supply a populated, locked `npm_config_cache`, OpenSSL and Python 3. A [fresh installation](../verification.md#private-source-installation-deadlines)
runs GitHub target registration, existing PR tracking, manual refresh and local summaries. It
checks refusal after replacement and reopens the original records without writes. GitHub HTTPS
requests reach only the local TLS fixture. All product imports resolve inside the installed
payload. No model, engine, live host or injected application records are involved.

### Installed repository configuration

`npm run test:install:repo`

Fresh actual npm snapshot outside checkout ancestry, installed Gitea/GitLab recommendation
fields/customization, separate preview/default Back/apply, native readback/audit and exact developer
guidance.

The test checks refusal on hidden policies, partial policies or identity changes. After a lost
POST response, it reconciles the original GitLab UNKNOWN result. Supply a populated, locked npm
cache, OpenSSL and Python 3. The [test](../verification.md#private-source-installation-deadlines)
uses no personal installation, model, engine or live host.

## Publication records

### Find original publications

`npm run test:publication:discovery`

Bounded historical publication registry, original CLI list/inspect with broken setup and interrupted
synthetic producers, and pure terminal discovery; Python 3, owned synthetic native service, no
model/engine/live service

### Installed publications

`npm run test:install:publications`

Use a populated, locked `npm_config_cache`, Python 3 and OpenSSL for a [fresh private installation](../verification.md#private-source-installation-deadlines).
The installed CLI and terminal track two summary revisions. Checks cover target registration,
scope refusal, cancellation, recovery of the original preparation with prior proof and a separate
send. After a close following an accepted POST, the test inspects records with broken startup
settings and reconciles the original send. The host is local. No model or engine is required.

### Publication recovery

`npm run test:publication:recovery:ui`

Explicit refused owner-summary recovery, prior/current full review, original
source/grant/proof/allowance gates and original terminal newer-revision/send/close; Python 3/OpenSSL,
owned synthetic HTTP/TLS, no model/engine/live service

### Summary preparation

`npm run test:publication:summary:ui`

Current host-summary/target review, original GET-only preparation and separate actual terminal send;
stale/incomplete/duplicate/unknown/close guards; Python 3/OpenSSL, owned synthetic HTTP/TLS, no
model/engine/live service

### Send a publication

`npm run test:publication:send:ui`

Exact original carrier review/confirm and once-only dispatcher, stale/cancel/producer/credential
guards and actual terminal POST/close; Python 3/OpenSSL, owned synthetic HTTP/TLS only, no
model/engine/live service

### Reconcile a publication

`npm run test:publication:reconcile:ui`

Reviewed read-only original reconciliation, allowance/producer/credential guards and actual terminal
normal/close; Python 3/OpenSSL, owned synthetic HTTP/TLS only, no model/engine/live service

### Verify agent publications

Run `npm run test:publication:runtime` or select `--group publicationRuntime` with the
[shared engine inputs](../verification.md#shared-fixture-inputs) and private Docker configuration.
The tests use controlled responses, real project checks and a loopback publication service.

Compare the recorded payload with the bytes the receiver observed. After a refused reviewed
summary, check that the original finding, grant, pending dependency and spent allowances survive
restart. A diagnostic can explain the refusal. A corrected comment still needs a fresh independent
judgment and a confirmed send on the original operation. Count receiver writes separately from
judgments. Exercise cancellation before dispatch and a new owner instruction during preparation.

## Register and authorize receivers

### Receiver registration and delivery

Run `npm run test:integration:targets`, `npm run test:integration:hosted-targets` and
`npm run test:integration:hosted-registration` for registration, staged corrections, cancellation
and retained identity. These use trusted Git, OpenSSL, Python 3 and local fixtures.

For delivery, supply the [shared engine inputs](../verification.md#shared-fixture-inputs),
including the private Docker configuration directory. The fixtures use `/opt/homebrew/bin/git`
and `/usr/bin/openssl`.

- Run `npm run test:effects:runtime` or select `--group localIntegrationRuntime` for a delegated
  change to a local Git receiver. Compare the exact branch content with the selected review,
  check that unrelated edits survive, and verify that superseded reviews cannot authorize delivery.
- Run `node tools/verify-changed.mjs --group receiverDelivery` for receiver registration,
  concurrent branch updates, refused sends and repair. Check the delivered Git tree against the
  reviewed change, the peer's commits and the user's local edits.
- Run `npm run test:hosted:runtime` or select `--group hostedRuntime` with
  `/opt/homebrew/bin/docker` for policy visibility, maintainer updates, pre-send checks and
  recovery after the sender exits. Stop the sender before launch and after acceptance. Reopen the
  original operation with read access. Check the branch and count writes at the receiver. A read
  can confirm that the branch contains the change. An unconfirmed send must remain unknown, and
  neither case authorizes a second send.

These checks use controlled role responses, native Git and real container checks. Hosted traffic
stays on loopback HTTPS. Live GitHub authority requires separate verification.

### Installed hosted receiver

`npm run test:install:hosted-receiver`

Fresh offline npm install outside checkout ancestry. The installed terminal registers
project/repository identities and two public personal-owner GitHub receivers with distinct branch
refs and pinned commits, reobserves the exact original, and reopens it through pure reads.

It exercises Back/Git/credential cancellation, replacement identity refusal with settled activity
text, a named held initialization and Ctrl+D shutdown, and pure discovery with broken startup
settings. Native pinned fetch, original observations and PID/group cleanup use owned HTTP/HTTPS
fixtures. No application/procedure seed, model/engine/live service or personal installation.

Supply a locked npm cache, trusted Git 2.55.x, OpenSSL and Python 3. See the
[single-install case budget](../verification.md#private-source-installation-deadlines).

### Renew integration authority

`node --test tests/controller/integration-lineage-renewal.test.mjs` after a build

Existing ordinary lineage-ceiling renewal: actual unbound Pi roots and native callers, public
cancellation/recovery, cross-project discovery, review/rollback, stale clone refusal, zero remaining
allowance and actual terminal. Deterministic in-process provider; child completion/procedure
evidence is controlled and launch stops after queue admission. Requires trusted Git and Python 3. The
focused group allows 120 seconds.

No engine, paid model or original native-origin reauthorization qualification. Installed admission
restoration and ceiling renewal use the dedicated installed lane above

### Recover an integration

`npm run test:integration:recovery`

Original public revival, separately reviewed same-grant renewal and same-original reauthorization,
current-procedure refusal, asynchronous/transactional drift, history-capacity/result-read rollback,
concurrency, cancellation/navigation and exact native client/marker reuse through real
re-preparation.

Local Git and owned normal GitHub HTTP/HTTPS fixtures; the actual terminal performs both owner
decisions with process/worker/network denial and no spend. Successful current procedure and revival
model drive are explicit fixtures, not engine qualification. Trusted Git 2.55.x, OpenSSL and
Python 3; about 55 seconds on the reference host with a separate 180-second recovery feedback budget,
no model/engine/live service.

Installed recovery and native-origin/lineage/override/possible-handoff recovery remain separate

### Delegate delivery

`npm run test:integration:delegation`

Reviewed finite ordinary work delegation, bounded held-work catalogue, original source/context
checks inside native grant insertion, repeat-use preservation, stale/inherited/cleanup/budget
refusals and actual no-process terminal. Real owned registration/capture fixtures, controlled
adverse provenance/usage facts; trusted Git 2.55.x and Python 3, no model/engine/live service.

About 45 seconds on the reference host, 180-second delegation-only feedback budget. Delegation
source changes also select the separate recovery lane; shared target entry changes retain target,
delegation, first-preparation and hosted-registration coverage

### Hosted target identity

`npm run test:integration:hosted-targets`

Reviewed hosted form through original native public personal-owner identity and pinned Git fetch,
exact reuse, Back/Git/credential cancellation, selected project/repository/source drift, credential
competition and late retained-ID reporting. Actual terminal covers healthy registration, English and
Korean branch activity during held initialization/fetch, and cleanup-unknown shutdown after screen
restoration.

Trusted Git 2.55.x, OpenSSL, Python 3 and owned HTTP/HTTPS fixtures; about 35 seconds on the
reference host, separate 90-second feedback budget, no model/engine/live service; installed
registration uses `test:install:hosted-receiver`

### Hosted registration

`npm run test:integration:hosted-registration`

Owned source registration lifecycle: per-attempt Git/request capture, cancellation with actual
descendants, project/source/retained-target correspondence and final transaction refusal, credential
exclusion, existing cleanup-unknown CLI/created-session reporting.

Trusted Git 2.55.x/OpenSSL and owned native HTTP/HTTPS fixtures; no model/engine/live service.
120-second focused feedback budget; hosted UI uses the separate `test:integration:hosted-targets`
lane and installed entry uses `test:install:hosted-receiver`

### Local receiver identity

`npm run test:integration:targets`

Bounded pure target discovery/inspection, real local receiver registration, review/default Back,
staged literal paths, source/project/receiver drift, held native initialization/fetch and honest
cleanup-unknown shutdown. Trusted Git 2.55.x and Python 3; owned source/native fixtures, no
model/engine/live service. About 47 seconds on the reference host, 180-second target-only feedback
budget.

Installed registration has its own lane; hosted UI has its separate lane; integrated first-work
setup remains separate

### Agent admission to integration

`node --test tests/controller/integration-agent-admission.test.mjs` after a build

Actual Pi integration-tool admission, asynchronous
coordinator/source/assignment/subject/grant/receiver drift, exact retained alias/dependency checks,
concurrent requests and atomic source-fit/requeue rollback. Trusted Git and owned local fixtures;
coordinator presence, completed child and successful procedure/adjudicator evidence are controlled,
no model/engine/send.

Separate 120-second feedback budget; does not qualify actual agent procedure production or
native-origin authority renewal

### Aliases for the same receiver

`npm run test:integration:aliases`

Receiver/ref uncertainty across real separately registered local targets and explicit controlled
hosted retained aliases, native preflight/final intent, first-allocation transaction race,
project/policy/path/native identity overlap, malformed/orphaned families, SQL classification before
LIMIT and independent branch sending.

Successful procedure/foreign identity corpora are synthetic; local/GitHub Git and owned HTTPS
boundaries are real. Trusted Git 2.55.x/HTTPS helpers, Python 3/OpenSSL; no model/engine/live
service. The alias group allows two minutes. A change to shared receiver queries can select
additional groups. Use `npm run verify:changed -- --plan` to see which checks apply.

## Integration operations

### Prepare the first integration

`npm run test:integration:start:ui`

Prepare a first integration under an existing grant. The checks cover refusal before allocation,
revalidation of the source and model, recovery of the original operation, large target histories
and a candidate derived from a real Git projection. The terminal opens the same operation and
leaves sending for a separate decision.

Use trusted Git 2.55.x with its HTTPS helpers, Python 3 and OpenSSL. The Git client and local
receiver are real. The procedure and model responses are controlled. The installed workflow has
a separate `test:install:integration-records` check. Test cancellation during [local
initialization](#initialize-an-integration) and [native HTTPS setup](#initialize-native-https)
separately. Testing a complete procedure on an execution engine also requires its own check.

The [preparation limits](../../tests/ui/integration-preparation-timeouts.mjs) also apply to
[preparing a retained integration](#prepare-a-retained-integration). One local preparation can
start 75 processes in sequence, including supervised Git commands. The longest native cases allow
60 seconds each. A terminal session has 60 seconds, its driver has 70 seconds and the test has
100 seconds including setup. The first preparation group allows 10 minutes for four native cases,
the terminal and the remaining checks. These deadlines do not change product settings.

### Initialize an integration

```sh
npm run build
node --test --test-concurrency=1 \
  tests/ui/integration-initialization.test.mjs \
  tests/ui/integration-initialization-pty.test.mjs
```

Use trusted Git 2.55.x and Python 3. The tests hold a real Git version check or initialization
open with a child process. Closing the host must stop both processes within three seconds.
A separate terminal test sends SIGTERM and checks that the terminal is restored and the receiver
is unchanged. The tests use controlled procedure evidence and run without a model, engine or
external service.

Check the original work after interruption. A fresh attempt may stop before allocating a client.
A resumed attempt must preserve the original client. If cleanup cannot be confirmed, the run
stays unknown and its capacity remains quarantined. Admitted attempts still count.

The group allows ten minutes for seven local cases and one terminal session, using the same
[preparation limits](../../tests/ui/integration-preparation-timeouts.mjs). Shared client changes
also select the relevant HTTPS and acceptance checks. These checks exercise source builds.
Shutdown during installed initialization remains unverified.

### Initialize native HTTPS

```sh
npm run build
node --test --test-concurrency=1 \
  tests/platform/native-https-initialization.test.mjs \
  tests/ui/integration-hosted-initialization.test.mjs \
  tests/ui/integration-hosted-initialization-pty.test.mjs
```

Captured hosted initialization cancellation through original native sessions/factories: held
version/init descendants, canonical helper/owned-CA trust, fresh/resumed cleanup, real terminal
shutdown, shared publication/created-acceptance signals and retained counters. Trusted Git
2.55.x/HTTPS helpers, Python 3/OpenSSL and owned REST/TLS fixtures; no engine/model/live service.

About 25 seconds on the reference host, separate 120-second feedback budget. Shared
native-HTTPS/acceptance compatibility has a separate 240-second lane. Hosted registration clean
initialization cancellation is covered; cleanup-unknown shutdown reporting has a separate source/CLI
lane below. Hosted UI has its separate lane; installed initialization shutdown remains unqualified

### Close the registration client

```sh
npm run build
node --test --test-concurrency=1 \
  tests/ui/hosted-registration-cleanup.test.mjs \
  tests/cli/hosted-registration-cleanup.test.mjs \
  tests/platform/hosted-registration-cleanup.test.mjs
```

Actual owned initialization/fetch descendant cleanup with denied terminal observation, typed
task/host-close recovery, same-controller local/hosted registration holds, pure reads,
postcommit/concurrent target identity, multiple original roots and real CLI nonzero diagnostics.
Created-session uncertainty retains original counters. Trusted Git 2.55.x/HTTPS helpers and OpenSSL;
about 20 seconds, dedicated 120-second lane.

No engine/model/live service or installed shutdown claim. Explicit postcommit reporting failures are
fixture seams; the registration hold is in-memory

### Prepare a retained integration

`npm run test:integration:prepare:ui`

Prepare an unsent operation again. These checks cover the original grant, profile, source and
session, including changes during preparation. They exercise native Git projections with and
without changes, concurrent attempts to use one grant, shutdown and the actual terminal.

Use the same prerequisites and [case limits](#prepare-the-first-integration) as for first
preparation. This group allows eight minutes for three native cases, the terminal and the
remaining checks. Run `test:install:integration-records` for the installed unchanged-candidate path.
Separate checks cover execution on the engine, continuation with a derived candidate in an
installation and shutdown during preparation.

### Send a prepared integration

`npm run test:integration:send:ui`

Use trusted Git 2.55.x with HTTPS helpers, Python 3 and OpenSSL. The tests run against
owned local Git, HTTP and TLS fixtures with synthetic procedure checkpoints. They require
no model, execution engine or live host.

Review the exact prepared send, the default Back choice and refusal when the source,
commit, credential or procedure evidence has changed. The tests exercise conditional
writes to local and simulated GitHub receivers, an interrupted send and read-only
reconciliation. An uncertain operation or damaged history on another work can hold
the same receiver and ref at admission or during preflight.

The changed-path group also checks the Git supervisor, the original Git profile and
recovery when Git never launched. Allow 2,330 seconds for the group. It reserves 600
seconds for controller and local checks, then 60 seconds per receiver setup and 70 per
terminal session. Seven hosted cases have no terminal, seven cases use one session and
two refusal cases reopen the same operation in a second session. Shared changes also
select preparation, reading, registration, delegation and alias checks where applicable.

These cases leave full procedure-to-send, installed delivery and live hosting for
separate runs.

### Read integration records

`npm run test:integration:read:ui`

Reviewed original local/GitHub read reconciliation, per-attempt Git and private credential UI,
actual local ancestry, owned synthetic HTTPS, original quarantine/profile/source guards and
terminal/controller close; trusted Git 2.55.x and its HTTPS helpers, Python 3/OpenSSL, no
model/engine/live service; focused source lane about 37 seconds on the reference host, 180-second
feedback budget

### Find retained integrations

`npm run test:integration:discovery`

Bounded retained local/GitHub integration registry, pure broken-startup CLI and original terminal
inspection with source/draft/ledger preservation; trusted Git 2.55.x (`GITJIG_TEST_GIT_BINARY`,
default `/opt/homebrew/bin/git`) and Python 3; actual owned local registration with synthetic
procedure/hosted records, no model/engine/live service

### Installed integration records

`npm run test:install:integration-records`

Fresh offline npm installation outside checkout; installed reviewed local receiver registration and
pure target discovery, original operation discovery/inspection, native local reads, missing
ancestry, pure cancellation/reopen, exact original conditional sends, finite late delegation and
first native preparation of an actual frozen authored candidate, unchanged-candidate re-preparation
through the same initialized original/client/grant, actual public cancellation/revival, separately
reviewed same-grant renewal and same-original reauthorization, genuine missing-procedure refusal,
native re-preparation with one additional execution charge and pure reopen, plus accepted-send close
followed by read-only reconciliation without replay.

Capture, registration, native commits and sends are real. The successful procedure and initial
read uncertainty use controlled checkpoints. Supply a locked `npm_config_cache`, trusted Git 2.55.x
(`GITJIG_TEST_GIT_BINARY`, default `/opt/homebrew/bin/git`) and Python 3. The
[installed case](../verification.md#private-source-installation-deadlines) needs no prepared
bundle, engine, model, live service or personal installation. `test:install:integration-reads`
runs the same checks.

## Source ownership and installed results

The source owner metadata lane uses controlled custody and procedure premises with the actual Store,
owner lease, transactions, historical readers and capacity admission. Its synthetic attempt receipts
exercise contradictory transport, no-launch, gate/refund and resource-restoration rejection. They do
not qualify Native journals, actual procedure standing, charged source dispatch or public
confirmation.

The separate source proposal runtime lane reaches normal candidate standing and custody with the
explicit private engine profile.

`npm run test:install:integration-status` qualifies the retained integration status screen through a
[fresh public npm installation](../verification.md#private-source-installation-deadlines). Supply a
canonical prepared offline `npm_config_cache`. The test has no personal-cache fallback.

`GITJIG_INSTALLATION_FIXTURE_ROOT` can select an existing private parent outside the checkout;
`GITJIG_RETAIN_INSTALLATION_FIXTURE=1` preserves successful evidence. The test copies and hashes
current source, vendor/lock inputs and build assets before the public installer changes dependencies
or emission in that private snapshot.

Actual installed registration/capture establishes owned fixture records; historical procedure and
phase premises remain explicitly synthetic. Cold EN/KO terminals inspect PREPARED, UNKNOWN and
CONFIRMED-with-uncertain-transport originals, preserving domain records and draft. INVOKING remains
separate component coverage because normal startup changes that historical phase to UNKNOWN.

Installed file resolution and explicit process/network/worker tripwires establish their observed
scope, not a general sandbox. Seed and inspection modes are separate; no paid provider, engine,
personal prefix, original uncertainty reset or force-kill cleanup is used.

The separate `sourceDispatchRuntime` lane requires an
[explicit private runtime profile](../verification.md#shared-fixture-inputs) and trusted Git. Fresh
isolated procedures retain an initial execution ceiling of nine, spend eight on the normal change,
then exercise one original source dispatch.

Healthy creation, a falsey owner refusal before intent and a lost original send reply verify spend,
source preservation, retained identities, cleanup and no replay on reopen. Native replies and checks
are real; Pi judgments are scripted. Its 240-second focused budget is separate from custody
qualification.

This lane does not establish installed owner UI, separately charged reconciliation, crash-cut
coverage or whole-product maturity.

The `sourceSaveInstalled` lane requires explicit prepared private offline `npm_config_cache`,
engine/Git profile, shared fixture root and Python. The [bilingual case](../verification.md#private-source-installation-deadlines) uses
the public source installer in a private snapshot/prefix, then runs a representative EN repository
with 1,000 distinct unchanged tracked text files across ten directories and an ordinary KO
repository through real installed normal procedures (scripted public model judgments at the
qualified 128000-token context and 16384-token output profile, actual Docker) and EN/KO
result-to-save/reopen through the installed executable.

The 80-column terminal receipt displays the saved branch and exact work and operation identities.
Frozen provider/terminal controls remain outside the payload; only three declared helper imports and
the fixture's public SDK entry resolve into the installed payload.

Import/process tripwires record actual installed core/SDK/capture/Native paths; source, process and
network negatives are scoped controls, not a general sandbox claim. The shared
`offline-source-fixture.mjs` preserves the retained-status installed lane's public
install/source/payload/cleanup mechanics.

The representative case compares all 1,002 published path/blob/mode identities with one batched Git
oracle and the original projection, records combined owner-visible preparation/save latency and
per-PID resource observations, and checks bounded Native helper count. Its existing timeouts remain
unchanged; count/timing observations are not a universal SLA or runtime file-count gate.

Source fault cases retain their distinct scope; no paid-provider or installed crash reliability
claim follows.

## Terminal paths and folder copy

The separate `sourceSaveAdverseTerminalRuntime` lane gives four original EN/KO fault cases 240
seconds with an
[explicit runtime profile and shared root](../verification.md#shared-fixture-inputs), trusted Git
and Python. A read-only observer verifies the original admitted INVOKING sender/descriptor/budget at
a fixed trusted receive-pack proxy before real receiver exec, then permits actual terminal Esc
without releasing that receiver.

Other cases discard only the return of a real started Native send, then use the terminal's explicit
same-original result check at the initial ten-unit allowance. Preserve original causal journals,
global input roster, source state and no-force-kill terminal receipts; audit every original
process/group/container. These controlled timing/return failures do not qualify arbitrary
mid-receive crashes or installed execution.

The `sourceSaveTerminalRuntime` lane requires the explicit private engine/Git profile and Python,
and gives two original EN/KO result-to-save terminal flows 180 seconds. It retains real normal
standing and Native branch creation, no-force-kill PTY receipts, source/draft/input correspondence
and an owned tripwire that permits only Native Git helpers and process identity observation. This
source checkout qualification does not establish current installed support.

The internal `sourceSaveUi` lane checks EN/KO owner choices, complete whole-file disclosure
including escaped multi-window content, Back/stale guards, retained IDs and no-replay menus without
Native execution (90 seconds).

`sourceSaveUiRuntime` invokes that actual UI module with scripted owner choices after normal
procedures and real Docker checks, then real Git create or original lost-reply/read; EN/KO originals
retain initial nine/ten-unit ceilings (180 seconds). This is module-consumer evidence, not a real
terminal, registered command, installed entry or public-support qualification.

The `noviceDelivery` group runs `tests/ui/source-save-discovery-pty.test.mjs` through the command
palette in English and Korean. With an unreadable result or proposal, the terminal must retain the
original page and draft without changing the work ledger. The group allows 180 seconds. The
discovery checks require Python 3 and make no delivery attempt.

## Source identity and dispatch

The `sourceProfileRuntime` lane requires an
[explicit private runtime profile](../verification.md#shared-fixture-inputs) and trusted Git and has
a 120-second focused budget. It completes the normal eight-unit procedure, prepares/adopts with
immutable explicit profiles while the shared profile is absent, then exercises one lost-reply send
and a same-original historical read with changed finite limits (initial allowance ten).

Caller mutation, overlapping profile reviews, invalid recipes and full send-profile mismatch must
not redirect execution or allocate extra authority. Existing shared-profile drift negatives remain
in the separate source proposal runtime lane. Neither lane qualifies the public or installed
source-owner form.

The `sourceOwnerLifecycleRuntime` lane requires an
[explicit private runtime profile](../verification.md#shared-fixture-inputs) and trusted Git. Two
isolated normal procedures exercise close from final owner validation before reservation and close
while a real Git sender waits at a fixed receive-pack proxy before receiver startup. The proxy
forwards ordinary Git commands unchanged; it does not establish mid-receive or crash coverage.

Assert original work/evidence/authority preservation, exact cumulative spend, joined Native
ownership, retained uncertainty and no resend after reopen. Its focused budget is 300 seconds; each
original worker has a 110-second deadline. This lifecycle lane alone does not establish public
source-owner interaction; the terminal and installed lanes qualify that composition separately.

The separate 240-second `sourceDispatchRaceRuntime` lane reaches refusal inside the original
prepared-reference getter, cancellation of a genuinely queued source reservation, and capture drift
introduced by the last pre-send callback.

Queued capacity occupants are controlled premises on other work; the source procedures, original
finite allowance, actual Capacity cancellation and Native no-launch observations remain real. An
unbound getter failure stays UNKNOWN; an unopened never-admitted source queue records its cleanup
and refund in the same transaction. These controls do not qualify arbitrary concurrent producers or
abrupt-crash recovery.

The separate `sourceReadRuntime` and `sourceReadAdverseRuntime` lanes each require an
[explicit private runtime profile](../verification.md#shared-fixture-inputs) and trusted Git, with
budgets of 180 and 240 seconds respectively. Each isolated original starts with ten execution units:
eight for the normal change, one for its source creation with a deliberately lost parent reply, and
one for an explicit same-original result check.

They exercise actual Native causal journals and current-policy observation, including contradictory
original output, historical task cancellation and changed current policy. Pi judgments remain
scripted. Metadata fixtures additionally test bounded closed read correspondence, missing terminal
receipts and receiver hold ordering; synthetic receipts do not establish Native success.

These lanes do not qualify installed UI, explicit retry or arbitrary crash/sibling races.

## Local evidence, GitHub handoff and merge

The local evidence runtime consumer is `npm run test:local:evidence:runtime`. Supply
`GITJIG_DOCKER_BINARY`, `GITJIG_DOCKER_CONTEXT`, immutable `GITJIG_RUNTIME_IMAGE`, canonical
`GITJIG_DOCKER_CONFIG_DIRECTORY` and an already-shared `GITJIG_RUNTIME_FIXTURE_ROOT`.

Original CLI commands run actual source checks without a model, retain the same work and spend, and
distinguish current raw/index content, hidden/ignored drift, actual failed checks and scratch
refusal. The same four executions also demonstrate candidate recording/discovery, a real native Git
commit and historical audit after later attempts.

An actual native hook deleting the checked file produces MISMATCH and leaves the commit intact. This
does not establish test adequacy, installed/provider qualification or hosting acceptance. Failed
fixtures retain the exact home; confirm original run/capacity/runtime cleanup before retrying.

The owned bare-receiver delivery case is `node --test tests/controller/effect-local.test.mjs`.
Supply the explicit Docker profile, private shared fixture root and trusted Git used for the runtime
lanes. It exercises missing-grant and stale-evidence refusal, independently checked derived
candidates, owner and delegated native sends, and retained source and receipts. The test creates its
receivers outside the checkout. Its scripted role judgments qualify local delivery mechanics.

Focused GitHub PR handoff feedback: `npm run test:merge:core` exercises owned native Git/HTTP,
finite admission, actual SDK tools and retained read consumers with Git available; it needs no
engine or paid model. `npm run test:owner:activation` covers captured ordinary startup authority and
atomic owner activation without an engine.

`npm run test:merge:runtime` additionally requires an already provisioned explicit
`GITJIG_DOCKER_CONTEXT`, immutable `GITJIG_RUNTIME_IMAGE`, private `GITJIG_DOCKER_CONFIG_DIRECTORY`
and engine-shared `GITJIG_RUNTIME_FIXTURE_ROOT`.

Its 110-second case uses synthetic model decisions but actual procedures, checks, HTTPS branch
publication, unrelated branch writes and native Git merge by a fixture maintainer; it neither
provisions an engine nor establishes live GitHub qualification.

`npm run test:install:merge` requires the same private runtime inputs plus
`GITJIG_CLI_FINAL_BUILD_RECEIPT` from a fresh frozen source build. It activates a new disposable
installation, runs the procedure/publication/merge consumer with the bound Node and installed
product/SDK modules, retains handoff and exact external merge observation receipts, and refuses
checkout module fallback. It does not update a personal installation.

`npm run test:merge:targets` exercises the owner registration form, separate finite merge delegation
and first preparation, real terminal/default-Back/draft behavior, transaction-time drift/held
originals, and actual CLI private-profile handling against owned native identity observations. Git
and Python 3 are required; no engine or model is used.

The terminal first-preparation consumer declares controlled procedure standing; it verifies
entry/native preparation mechanics, not production of actual checks or review.

## Transcript and confirmation controls

Native transcript feedback after build uses `tests/ui/native.test.mjs`,
`tests/ui/native-tool-result.test.mjs`, `tests/ui/configuration-commands.test.mjs` and the
tool-history cases in `tests/ui/composer-entry-pty.test.mjs`.

These use retained SDK messages, owned callbacks and English/Korean terminals to check default
folding, exact expanded details, explicit preferences, failure/uncertainty disclosure, cold history
and draft preservation.

Retained-file comparison uses `tests/controller/change-result.test.mjs` and
`tests/ui/result-delivery-pty.test.mjs` for exact archived bytes and manifest/FD identity, limits
and text fidelity, cleanup-first recovery and paged read-only navigation. Trusted Git and Python 3
are required; no engine, live provider or hosted action is qualified. Each focused group has a
90-second test budget after build.

Composer confirmation feedback uses `tests/ui/host-commands.test.mjs`,
`tests/ui/app-keybindings.test.mjs` and `tests/ui/command-input-pty.test.mjs`. Check shared and
separate submission/selection bindings, exactly one draft notification, suffix preservation,
description-only insertion, actual terminal redraw and refusal of repeated confirmation. These
model-free checks have a 60-second test budget after build.

Governed result presentation uses `tests/ui/notice-result.test.mjs`,
`tests/ui/native-tool-result.test.mjs` and `tests/ui/summary-publication.test.mjs` to preserve
original cleanup holds before readiness or quota guidance, without rewriting raw recorded detail.
