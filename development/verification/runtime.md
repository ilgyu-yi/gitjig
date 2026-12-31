# Runtime, setup and installation

Check the path the user launches. Source builds, an npm installation and a prepared offline bundle
have separate prerequisites. Keep the selected checkout and frozen inputs stable during the run.

Check [the feedback plan](../verification.md) and
[shared fixture inputs](../verification.md#shared-fixture-inputs). Run the commands from the
repository root. Build first for direct tests that import compiled output.

- [Setup and execution](#setup-and-execution)
- [Install, update and reset](#install-update-and-reset)
- [Runtime selection and scope](#runtime-selection-and-scope)
- [Installed workflow and ordered operations](#installed-workflow-and-ordered-operations)
- [Launch, image and engine behavior](#launch-image-and-engine-behavior)
- [Build and bind an installed fixture](#build-and-bind-an-installed-fixture)
- [Source installation and replacement](#source-installation-and-replacement)
- [Project shell and startup recovery](#project-shell-and-startup-recovery)
- [Operational limits and large results](#operational-limits-and-large-results)

## Setup and execution

### Operational limits in an installation

`node tools/verify-changed.mjs --group operationalLimitsInstalled`

Use a prepared private offline npm cache. The [case budget](../verification.md#private-source-installation-deadlines)
covers one source installation, 720 seconds for eight serial checks (including 540 for historical
refresh) and 90 seconds for final inventory and process checks.

### Operational limits in the runtime

`node tools/verify-changed.mjs --group operationalLimitsRuntime`

Prepared local engine and shared fixture storage. Exercises a configured large read and a staging
overrun in the selected image.

### Claude bridge setup

`npm run test:bridge:setup`

Guided Claude connection, original operator login routing, native status/exit ownership,
account/client/source drift, reviewed permission repair and Connect, EN/KO terminal and advanced
bridge compatibility; owned native fixtures and Python 3, no personal accounts, model requests or
engine

### Setup in the terminal

`npm run test:setup:ui`

Typed English/Korean interface resources, explicit/system/fallback locale policy, stable translated
picker values, per-pane isolation and source-language drift refusal, then first-run on-screen
recommendations, project/account/model/runtime setup and original work admission with controlled
drive; interactive runtime preparation and direct image build through owned package/Colima/Docker
executables (no real provisioning), native progress/elapsed/cancel and original explicit Save,
shell-safe advanced build guidance, metadata-only path suggestions, explicit native context/image
discovery with owned shims and group cleanup, runtime/bridge plain fields, guarded JSON
repair/clear, runtime field Save and apply without restart, unavailable-prerequisite field entry
with original values, an explicit management-only `setup edit` terminal with individual saved-only
repair and simultaneous runtime/Claude repair through one complete reviewed write, component
staging/discard, exact paged review, cancellation and normal relaunch, and saved-only
bridge/whole-object setup with relaunch.

Already admitted operations keep their original runtime; inspection and metadata application invoke
no engine or model. Model/account recovery uses exact private backups and refuses file or directory
drift. Startup/effective-preference details remain keyboard-scrollable; role-model saves refuse
source and raw preference drift.

Invalid/stale fields, pin/policy prerequisites and unchanged external files; Python 3; no real Docker
backend or model requests

### Rejected container creation

```sh
npm run build
node --test --test-concurrency=1 \
  tests/runtime/create-rejection.test.mjs \
  tests/runtime/native-exec-admission.test.mjs \
  tests/runtime/start-cancellation.test.mjs \
  tests/controller/startup-cleanup-recovery.test.mjs \
  tests/ui/startup-cleanup-pty.test.mjs
```

Exact native bind-source refusal, actual OS failed-exec admission with original Controller
accounting/reopen, original-work cleanup recovery and interrupted state commit; controlled
native/controller/PTY consumers, Python 3, no engine/model/live service. See
[runtime ownership and recovery](../runtime.md).

### Runtime preparation

`npm run test:setup:preparation`

Run with Node, npm, Python 3 and system tar. Exercise setup in the application and in the
standalone terminal. Check failure recovery, retry of the affected step, changed routes and
untrusted paths. Keep uncertain cleanup visible. Check the shell bootstrap, download validation,
partial downloads, fallback prefix and immediate launch. Use controlled package and engine clients.

The package check extracts a real npm archive outside the checkout. It resolves the SDK from
the payload, checks the saved image and verifies that skipping setup in either language leaves
settings unchanged. The [focused group](../verification.md#private-source-installation-deadlines)
includes the package check and the other preparation checks. This covers neither a live package
installation nor a physical engine or Linux host.

### Runtime isolation

`npm run test:runtime`

Use a prepared local engine, the private Docker configuration directory and the
[shared fixture inputs](../verification.md#shared-fixture-inputs). The saved-route test targets
Linux ARM64 with cgroup v2. It checks the selected daemon ID and version before and after the run,
matches each container's recorded daemon ID, and inspects effective CPU, memory, process, network
and temporary storage settings. The tests reopen the saved configuration, reconcile a live scope
in the same process and check that an unrelated container still works.

To run the route and isolation cases after a build, use

```sh
node --test --test-concurrency=1 tests/runtime/startup-route.test.mjs tests/runtime/container.test.mjs
```

## Install, update and reset

### Source installation through npm

`npm run test:install:npm`

Use an explicitly populated, locked `npm_config_cache`. The test creates a disposable prefix
outside the checkout. It installs and removes the package, checks the three image context files
and helper bytes, and verifies refusal on source drift and invalid home bindings. The external
qualification helpers come from that private build and load product modules from the installed
payload. A clean checkout needs no existing build. The personal prefix stays untouched.

The [changed-file group](../verification.md#private-source-installation-deadlines)
`sourcePackageInstalled` also runs [installed CLI guidance](planning.md#guidance-from-an-installed-cli).

### First installed conversation

`npm run test:install:conversation`

Fresh public offline npm install in a private prefix; EN/KO account/model setup, original SDK
localhost replies, exact retained draft and cold reopening without a project runtime. Projectless
local entry attaches a selected project, observes real staged/untracked Git without changing the
source or index, and returns from runtime-only setup to the same draft.

Managed-start setup, goal correction and distinct completion review, and foreign account-hold
navigation retain original state. Installed product/dependency import checks and endpoint-limited
fetch observation use controlled localhost models. Supply a populated, locked `npm_config_cache`,
trusted Git and Python 3. This [single-install case](../verification.md#private-source-installation-deadlines)
does not exercise a live provider or engine.

### Installer handoff

`node tools/verify-changed.mjs --group installerHandoffInstalled`

Fresh public offline source/npm installation and interactive Korean reinstall in one private prefix.
The real installed runtime helper skips preparation, reports no settings saved, and hands off
through native confirmation to the verified installed application. A first plain request opens
account setup; cancellation restores the exact unsent draft.

The original version inventory remains intact. Work, input and settings stay empty. The parent
admits only offline npm and the selected version, helper and application. Import, process and
network guards check that the installed child starts no model or engine. Supply a populated,
locked `npm_config_cache` and Python 3. Within the [case budget](../verification.md#private-source-installation-deadlines),
the interactive terminal gets 540 seconds for a second installation and the first conversation.

### First managed work

`npm run test:install:managed:runtime`

Explicit frozen current bundle (`GITJIG_CLI_FINAL_BUILD_RECEIPT`) and private shared engine profile:
actual installed runtime field review and Save and apply, followed by relaunch using the saved
runtime, current model distinct from future default, managed start through real checks and
independent role records, then explicit finite delegation and one conditional local bare-branch
update.

Missing-grant preparation refuses before allocation; derived candidates receive fresh checks/review.
Settled owner cancellation, pure reopen and explicit same-work resume retain valid evidence and
spend; separately reviewed same-grant renewal and definitely-unsent original reauthorization
preserve identities before native re-preparation. Reconciliation/repeat retains one send; incorrect
candidates remain unready.

An installed SDK coordinator also assigns/waits for a real governed child, integrates/waits under
its captured finite lineage grant, and delivers its actual parent result after one local send. A
separate owner task also quits while a real successful SDK write awaits its final HTTP response,
preserves partial artifact/history/obligations, reopens without dispatch and resumes the same work
through current procedures.

Agent-assignment interruption remains separate. Provider HTTP answers are scripted; custom loopback
provider declaration uses advanced JSON. Local branch endpoint only; no live-provider judgment or
hosted PR merge claim. Trusted Git 2.55.x and Python 3 required. The direct command uses individual
case deadlines.

The six serial cases each activate a new home. The [managed installation limits](#managed-installation-cases)
give the group 4,920 seconds including startup and cleanup.

### Abrupt owner exit

`npm run test:install:owner:abrupt:runtime`

Explicit current immutable bundle, private shared runtime and Python. Separate installed
CLI/application HTTP-codec scenario: durable actual SDK write → SIGKILL → missing-runtime quarantine
→ exact owned reconciliation → missing-history refusal/exact restoration → same-work normal
planning/checks/independent review. Old attempt charged once; new procedures retain finite spend.
Scripted judgments; no live-host/provider or general context-recovery claim.

### Reset local state

`npm run test:reset`

Local reset scopes including private Git work data, exact legacy and repeat/no-pending recovery,
private retained backup, ownership and inventory refusal, public CLI policy confirmation and UI
selection/close handoff; owned temporary homes, no engine/model or personal-data changes

### Reopen after an installed reset

`node --test tests/installation/reset-reopen.test.mjs`

Set `GITJIG_CLI_FINAL_BUILD_RECEIPT` to the receipt for the current frozen bundle. The test
resets a private installation, lists backups before recreating active data, rejects an unsafe
artifact directory and starts a new conversation. It also recovers interrupted maintenance.

Use `node --test tests/installation/cli-independence.test.mjs` with the same build receipt to
exercise account setup, explicit model selection and a second conversation turn after relaunch.
It uses a separate installation, a PTY, synthetic credentials and a local HTTP server.

### Installation and integration

`npm run test:install` or `npm run test:acceptance`

The install command activates a fresh bundle. The acceptance command also runs the installed
bridge startup, checker recovery, local Git delivery and terminal checks. Supply the
[shared prerequisites](../verification.md#shared-fixture-inputs) for the selected command and
check its [process limits](../verification.md#command-budgets).

## Runtime selection and scope

Runtime selection snapshots after build use `tests/app/runtime-selection-snapshot.test.mjs` with the
existing `tests/ui/runtime-preparation.test.mjs` and `tests/ui/runtime-route-identity.test.mjs`.
Owned fake clients cover caller mutation across validation and queued application preparation,
original image/route/profile/reuse correspondence and a fresh explicit check after a clean failure.

These controls do not contact an engine or change a personal VM. Optional
`GITJIG_RUNTIME_SELECTION_EVIDENCE_ROOT` retains private closed fixtures outside registered
projects.

Scope preflight feedback after build uses `tests/runtime/scope-preflight.test.mjs` and
`tests/controller/runtime-preflight.test.mjs`. Owned fake clients check zero native/journal
admission on rejected setup, caller mutation and cancellation, plus conservative post-journal
failure.

Public ordinary, governed-role and local-observation entries and a controlled legacy check
declaration reach all four callers; the seeded check is not procedure-standing evidence. The
separate `tests/controller/runtime-preflight-recovery-runtime.test.mjs` requires the explicit
existing engine/configuration/immutable image and an external already-shared
`GITJIG_RUNTIME_FIXTURE_ROOT`; it checks original same-work recovery after a preflight refusal with
controlled Pi judgments.

None of these controls repairs historical UNKNOWN records or qualifies learned-model behavior.

## Installed workflow and ordered operations

### Direct bundle checks

Use a disposable home outside the checkout. For engine checks, set `GITJIG_INSTALL_PARENT` to
the private, shared `GITJIG_RUNTIME_FIXTURE_ROOT` and supply the explicit Docker profile. Set
`GITJIG_BUNDLE_RECEIPT` to the frozen build receipt and `GITJIG_INSTALL_RECEIPT` to a fresh
private output path. Run `node --test tests/installation/activation.test.mjs` to record the
home, payload ID and original bundle directory. Later checks verify that the binding is current.

Run one row at a time. Start each row with a fresh activation and keep the same home for both
steps of a pair. The names below are relative to `tests/installation/`. For example, run
`node --test tests/installation/publication-crash.test.mjs` to interrupt a send after the
local HTTP receiver accepts it.

| Test files in order | What to check |
| --- | --- |
| `workflow.test.mjs`, then `criteria-upgrade.test.mjs` | Set `GITJIG_WORKFLOW_RECEIPT` before the first test. The second updates the criteria, requires owner refresh and verifies new evidence for the original work. |
| `removal-reinstall.test.mjs`, then `update-rollback.test.mjs` | Set `GITJIG_LIFECYCLE_RECEIPT` before removal. Verify the retained draft and rollback after a broken SDK update. |
| `integration.test.mjs` | Inspect separate local Git deliveries from the owner and coordinator and the unsent local edit. |
| `derived-reprepare.test.mjs` | Follow two native refusals, a restart and one accepted update to the local TLS Git receiver. |
| `protection.test.mjs` | Interrupt an active check on a policy change and resume the same work. |
| `publication-crash.test.mjs` | Confirm that reconciliation reads the accepted issue without a duplicate send. |
| `contributions.test.mjs` | Compare the installed offline summary with the revision collected from local repository data. |
| `provider-redesign.test.mjs` | Check the installed codecs with controlled responses. Run a healthy and an early-exit native substitute in separate copies. Neither case calls a live service. |
| `checkout-denied.test.mjs` | Exercise the SDK and capture with macOS checkout reads denied. Native Git runs separately because supervision needs access to `ps`. |

For the provider check, each case has its own directory. The two variants each allow three
minutes to prepare and inventory the copy, three minutes to activate and one minute to run
the auxiliary process. Cancellation stops the command group and joins the case before the
next one starts. Only a completed case can promote its receipt. A trace from an interrupted
case can help diagnose a failure.

For the controller checks, the worker directory holds reviewed test sources and links to the
active payload. Module traces distinguish the main process from its capture workers. The
fixture relocation check verifies the source digests and import rules. Run the affected
installed scenario as well when a fixture changes. These checks use local receivers and
controlled responses.

### Ordered publication and integration

Run the installed publication and integration checks in order from the checkout with the current
test sources and built qualification sidecars. Each test creates a private harness in host
temporary storage. Start with a freshly activated disposable home on a path shared with the
engine. Set `GITJIG_INSTALL_RECEIPT` to a JSON file containing its canonical `home` and exact
`payloadId`. Integration uses `GITJIG_DOCKER_CONFIG_DIRECTORY`, `GITJIG_DOCKER_CONTEXT` and
`GITJIG_RUNTIME_IMAGE` with the declared local Git binary.

1. Run `tests/installation/normal-publication.test.mjs` with
   `GITJIG_INSTALLED_NORMAL_PUBLICATION_RECEIPT` set to its output path.
2. Run `tests/installation/normal-integration.test.mjs` with the publication receipt and set
   `GITJIG_INSTALLED_NORMAL_INTEGRATION_RECEIPT` to the integration output path.
3. Run `tests/installation/normal-agent-integration.test.mjs` with both preceding receipts on the
   same home. Set `GITJIG_INSTALLED_NORMAL_AGENT_INTEGRATION_RECEIPT` to retain the coordinator
   result at a selected path.

All three checks use local fixture servers and controlled model responses. The shared fixture reader
pins reviewed source bytes and records each exact installed adaptation. Review the affected consumer
and rerun its installed path when changing a pin.

## Launch, image and engine behavior

Use `node tools/verify-changed.mjs --group cliOptions` for CLI input validation and offline
preparation. These tests run the built CLI without a model or engine and check that syntax errors
leave application state unopened. For the interactive account, model and preference screens, use
`node tools/verify-changed.mjs --group cliSettings` with `python3` on `PATH` and a PTY. The runner
uses isolated Python mode. The settings fixture waits for the complete command draft before
submitting arguments.

Run `node tools/verify-changed.mjs --group cliEntryRuntime` with the selected engine, image,
`GITJIG_RUNTIME_FIXTURE_ROOT` and `GITJIG_DOCKER_CONFIG_DIRECTORY`. The two real-engine cases in
`tests/cli/entry.test.mjs` check retained failures, cancellation, allowance extension and scratch
continuation. Set `GITJIG_RETAIN_RUNTIME_FIXTURE=1` to keep their private fixtures after success.

`node tools/verify-changed.mjs --group cliChangesRuntime` also needs Git and OpenSSL. It runs a
local check, replans the same failed change, and exercises a hosted integration against a private
Git receiver and loopback HTTPS server. The source tests put their work under the configured engine
storage. The installed integration harness keeps the test receiver inside its own directory and
uses the original activated home for engine input. No hosting account or paid model is needed.

Live runtime replacement feedback uses `node --test tests/controller/runtime-apply-live.test.mjs`
with the [explicit runtime profile and shared root](../verification.md#shared-fixture-inputs).
Select an existing prepared gitjig image with the I/O helper and a local Unix-socket Docker context
that can run two small scopes concurrently. The fixture creates two private context configurations
for that daemon.

Original local checks overlap across a real Save and Apply. The test checks actual limits, create
and removal operands, exact container IDs and the original cleanup journals while preserving the
project and draft. This exercises concurrent replacement on one daemon. Separate-daemon routing and
model behavior require their own evidence.

The application native-model, derived-integration and investigation tests, saved-startup routing
test and publication recovery tests require an explicit absolute `GITJIG_DOCKER_BINARY`,
`GITJIG_DOCKER_CONTEXT` and `GITJIG_RUNTIME_IMAGE=sha256:...`. Application native-model and
saved-startup routing tests also require an absolute `GITJIG_DOCKER_CONFIG_DIRECTORY`.

Their shared fixture root must be canonical, owned by the test user, mode 0700 and already shared
with the engine. These tests select supplied fixture inputs; they do not provision an engine or
qualify a new platform merely because its configuration parses. Other existing runtime consumers
retain their declared executable/profile prerequisites.

`tests/installation/native-discovery.test.mjs` requires the same explicit
engine/configuration/shared-root and current frozen bundle receipt, plus Python 3 for the actual
terminal. It starts with no runtime setup, selects the supplied existing context/image through real
native discovery, verifies Cancel preserves the setup and draft, saves and applies the reviewed
runtime separately, inspects its current-process status and relaunches without another read.

Selected image discovery brackets its ordinary, dangling and applicable recipe-label inventory reads
with bounded local context-inspect metadata reads; context-name listing observes its separate
catalogue scope. Poisoned ambient Docker routing, payload-only PID traces and an exact read-only
native command allowlist distinguish actual installed discovery from the model-free controlled
discovery tests.

Set `GITJIG_EXPECT_RECIPE_MARKER=1` with a fixture image built from the current recipe as the first
marked candidate to exercise the picker’s default. The discovery test creates no work, grant or
engine/image. Runtime and live-account qualification require execution evidence.

Use `npm run test:scope:absence` for controlled daemon/inventory negatives without an engine.
`npm run test:scope:removal` uses the
[explicit runtime profile and shared root](../verification.md#shared-fixture-inputs) for actual
native removal followed by SIGKILL before journal commit, wrong-original-daemon refusal, exact
record restoration and public same-work retry.

`npm run test:install:scope:removal` additionally requires a fresh `GITJIG_CLI_FINAL_BUILD_RECEIPT`;
it activates a disposable immutable installation and traces payload-only execution with its bound
Node. These tests preserve interrupted evidence and consumed allowance and verify a separately owned
live container before exact cleanup; they do not qualify name-only creation uncertainty or provision
an engine.

## Build and bind an installed fixture

`tests/installation/cli-independence-build.mjs OUTPUT_ROOT VERIFIED_BUNDLE` and
`goal-build.mjs OUTPUT_ROOT VERIFIED_BUNDLE` compile current source into a fresh emission directory
with the pinned compiler, freeze its inputs (including the self-contained `runtime/` recipe), and
build with a supplied immutable bundle's verified production dependency closure.

The private compile tree places `src` beside `dist` to keep source-map paths relative and identical
to the normal build. The builders verify the staged inputs and the original checkout, and never
package an existing development `dist` tree. Create the output root first. Use the pinned Node
distribution with its matching `LICENSE` one directory above `bin/`. The builders check both
files against the [bundle profile](../../src/installation/bundle.ts).

A fresh production closure can instead be staged with the locked package/vendor inputs and
`npm ci --omit=dev --ignore-scripts`, then supplied through `GITJIG_PRODUCTION_STAGE` to
`tests/installation/bundle-stage.test.mjs`. Build requires the pinned Node binary and its matching
license. Supply a fresh output path in `GITJIG_BUNDLE_RECEIPT` for activation. The stage test
allows three minutes to copy and validate the tree and one minute for an independent inventory.
It prepares both records before replacing the activation input. After interruption, keep the
staging directory for diagnosis and use only a receipt from a successful run.

### Managed installation cases

The [shared fixture](../../tests/installation/managed-installed-fixture.mjs) checks the frozen
bundle against the checkout before activation and again before recording success. A new home
needs a full inventory and copy. The [case limits](../../tests/installation/bundle-timeouts.mjs)
allow 180 seconds for that activation, four 60-second commands, a 130-second terminal driver
and a minute for preparation. Each scenario has its own time after setup. The feedback runner
adds one minute per group for startup and cleanup. All limits are ceilings.

Discovery and scope removal set up their own worlds. Scope removal runs four workers for the
crash, refusal, recovery and exact cleanup. The owner merge case activates three homes. The
delegated merge case also runs a second command with one allowance per serial component file.
These cases use local services and controlled replies. They do not contact a live host.

An interrupted command fails even if its exit signal matches an expected crash. The fixture
waits for its process group to stop and preserves failed-world evidence. It can still reconcile
a recorded runtime that belongs to the case. Shared command records become visible by renaming
a complete file. A missing record can still be pending. A malformed record fails the check.

The managed, discovery, scope removal and merge tests remove their private installations after
the enclosing test passes and the required process, runtime and receipt checks finish. Set
`GITJIG_RETAIN_INSTALLATION_FIXTURE=1` to keep successful installations and their receipts.
Failed and cancelled cases keep their evidence, including earlier scenarios in the owner merge test.
Set `GITJIG_RETAIN_MERGE_FIXTURE=1` to keep only the merge fixtures. Requesting an external
`GITJIG_INSTALLED_MERGE_RECEIPT` or `GITJIG_INSTALLED_OWNER_MERGE_RECEIPT` also keeps the
corresponding installations so the paths in that receipt remain usable.

### Installed CLI and terminal checks

With `GITJIG_CLI_FINAL_BUILD_RECEIPT` pointing to a current bundle build receipt, run
`node --test tests/installation/cli-independence.test.mjs` to verify slash commands after modal
dismissal and a cold two-turn conversation on a localhost fixture.

With the same receipt, run
`node --test --test-name-pattern='terminal retain a queued Goal' tests/controller/goal-crash.test.mjs`
to verify the installed CLI and terminal when the author history of a queued dependency result is
unreadable and later restored. Both installed tests use disposable installations and need Python 3.
The queued Goal test removes its private directory after the commands and terminal sessions
finish and the test passes. Failed and cancelled cases keep the directory shown in the
diagnostic. Set `GITJIG_RETAIN_INSTALLATION_FIXTURE=1` to keep a successful case too.

Without the receipt, the queued Goal test uses the source CLI. Both paths run four cold commands
(`goal cancel`, `goal list`, `goal inspect` and `conversation inputs`) and open the terminal twice.
Allow 60 seconds per command, 130 seconds per terminal including startup and shutdown,
and a minute for setup and cleanup.
The source case gets 560 seconds. Activation and a health check bring the installed case
to 800 seconds. In both cases the original input, spending and unfinished dependency must
survive cancellation and restoration.

`npm run test:install:repository:local:runtime` reuses the model-free repository fixture and adds a
separate developer home/project after exact Gitea/GitLab native guidance. It requires the
[existing runtime and shared root](../verification.md#shared-fixture-inputs), trusted Git and Python
and the locked offline npm cache used by the installer.

Native branch observations bind actual owned bare basis commits; developer commands use only the
current installed npm payload, with explicit execution traces. One check per provider reaches a
separately created local Git commit and MATCH audit; stale-source refusal and a hook-induced
MISMATCH preserve original evidence and commits. The private npm fixture owns both workspaces
and joins their Git processes before cleanup. Set `GITJIG_RETAIN_INSTALLATION_FIXTURE=1` to
keep the administrator and developer evidence after a successful run.

This is npm snapshot qualification, not immutable offline-bundle or live hosting qualification. The
existing `tests/installation/repository.test.mjs` remains engine/model-free.

The retained standalone `project-context-engine-worker.mjs`, Pi `claude-marker-child.mjs` /
`claude-selector-child.mjs`, and installed `claude-composition/` modules contain additional
captured-input, admission and original-toolkit regression fixtures. They require prepared fixture
worlds and are not wired into a supported automatic test entry. Their presence is not passing
coverage.

Keep their distinct assertions when connecting maintained drivers; do not invoke a child directly
against a personal account or interpret a missing driver as a skipped passing test.

When a changed path selects `fixtureRelocation`, `verify-changed` checks the reviewed inputs before
the build, including in `--plan` mode. It lists each missing or changed source. Review the change
and its installed consumers before updating `tests/installation/normal-installed-sources.mjs`.
The installed consumers still check the exact bytes they use.

`tests/installation/fixture-relocation.test.mjs` verifies the reviewed inputs to the publication,
integration and agent integration fixtures. It binds the relocated report producer to the checkout
SDK and checks the private receiver directory in the adapted CLI test. Run the ordered installed
checks to verify the SDK inside the activated payload and exercise the engine.

The [public MCP fixture](../../tests/pi/claude-mcp-transport.test.mjs) also checks live host language
delivery before tool receipts and human
steering, unchanged-value suppression, query isolation and failed stdin settlement with a synthetic
native process.

### Historical installation inputs

A clean checkout can exercise current installations and portable migration fixtures. Replaying
historical producer behavior requires the matching original artifacts.

- `tests/controller/bounded-drive-runtime.test.mjs` requires an old installation receipt in
  `GITJIG_OLD_INSTALL_RECEIPT`.
- The two `verification-cases-legacy` tests require an immutable bundle from before verification
  cases in `GITJIG_LEGACY_BUNDLE_ROOT`.
- `tests/installation/schema-upgrade.test.mjs` checks schema 6 to 7 with
  `GITJIG_LEGACY_INSTALL_RECEIPT` and `GITJIG_UPDATE_BUNDLE_RECEIPT`.
- `tests/installation/goal.test.mjs` checks schema 7 to 8 with `GITJIG_GOAL_OLD_BUNDLE` and
  `GITJIG_GOAL_BUNDLE_RECEIPT`.

The current store writes schema 9. A fresh build cannot stand in for either historical target.
Keep those outcomes separate from a current same-version replacement.

## Source installation and replacement

Focused source installation feedback after build:
`node --test --test-concurrency=1 tests/installation/npm-activation.test.mjs tests/installation/installer-interactive.test.mjs tests/cli/source-entry-pin.test.mjs`.
This exercises staged namespace ownership, exact candidate recovery, actual process-exit recovery
and controlled npm/terminal preparation. It uses private OS scratch, no engine or paid provider.

Fresh `offlineSourceInstallation` consumers additionally exercise real locked npm deployment;
helper-only tests do not qualify that public installation boundary.

Run `node tools/verify-changed.mjs --group sourceNpm` to check the installer, bootstrap and CLI
from a fresh build. To exercise a real private update, use the `sourceNpmInstalled` group with
Python 3 and a populated offline `npm_config_cache`.

The [update case](../../tests/installation/source-update.test.mjs) waits up to a minute for the
original terminal to show its draft. It keeps that session open while installing changed
payload bytes, removing the command and reinstalling it. The session allows eight minutes
for each installation, one for removal and three for startup, interaction and inventory checks.
The driver adds 15 seconds for launch, shutdown and output collection. See the
[case and group limits](../verification.md#private-source-installation-deadlines).

Verify that the same process retains the home, draft and original version. Check the new
launcher and conversation list after exit. Failed cases retain their private directories.
This check needs no engine, managed bundle or provider account. It does not qualify live
providers or migration from older versions.

## Project shell and startup recovery

Project shell recovery and Git observations after build use
`node --test tests/runtime/shell-observation.test.mjs` with the explicit existing
`GITJIG_DOCKER_BINARY`, `GITJIG_DOCKER_CONFIG_DIRECTORY`, `GITJIG_DOCKER_CONTEXT`, immutable
`GITJIG_RUNTIME_IMAGE` and already-shared external `GITJIG_RUNTIME_FIXTURE_ROOT`.

The public Pi bash and direct executor reject malformed timeout/cwd without losing the scope,
capture arguments across asynchronous inspection, and retain cleanup after an actual timeout. A
synthetic Git project exercises index-preserving status, complete manifest scope and explicit
staging under the same executor. These checks use no live model and do not qualify candidate
correctness or a complete governed workflow.

Project shell observation recovery after build uses
`node tools/verify-changed.mjs --group shellObservationRuntime` with the
[explicit runtime profile and private shared fixture root](../verification.md#shared-fixture-inputs).
It checks malformed-input recovery and actual Pi Bash status/diff over an editable working-tree
change with stale protected-file stat caches.

Complete index bytes and manifest scope must remain unchanged for observations; explicit staging
remains a captured scope violation. These model-free engine checks do not qualify learned Native
behavior.

Focused startup activation checks after build:
`node --test --test-concurrency=1 tests/app/startup-activation.test.mjs tests/app/runtime-application.test.mjs tests/app/startup.test.mjs tests/ui/readiness-commands.test.mjs tests/ui/bridge-setup.test.mjs tests/ui/runtime-fields.test.mjs tests/ui/startup-guidance.test.mjs`.

These cover locally validated observation snapshots, component changes/removal, EN/KO guidance and
guarded explicit runtime application; no engine, account probe or model invocation.

## Operational limits and large results

Run `node tools/verify-changed.mjs --group developmentAllowanceConsumers` for the CLI and
terminal policy checks. The terminal tests require system Python. Each CLI test shares one deadline
across its sequence of cold starts. It allows ten seconds per command and one extra interval
for setup and cleanup. The policy tests also verify the exit code and the structured refusal on stderr.
The [principle journey](principle-journey.md) has its own limit on each selected suite,
including its CLI commands.

Operational-limit feedback uses `node --test tests/app/operational-limits.test.mjs`
after a build. It reaches cold CLI settings/admission and retained inspection, the
real capture worker, runtime-profile validation and large retained episode state.
The chunked-detail regression publishes more than 64 MiB on the original controlled
assignment and exercises actual Pi/UI pages. Controlled producers do not establish
live-provider behavior. The complete CLI qualification consumer now defaults to
256 MiB, with an explicit `GITJIG_QA_CLI_MAX_BYTES` override; helper/worker validation
must retain the same supported text bound and exact complete-output checks.
