# Selecting verification

Choose the smallest check that reaches the behavior you changed. Use the
[setup instructions](../CONTRIBUTING.md#setup-and-feedback) from the repository root. Keep
credentials, installations and retained evidence outside the checkout and registered projects.

## Start with the plan

```sh
npm run verify:changed -- --plan
node tools/verify-changed.mjs --plan --group unit
```

1. Read the changed paths, owners, excluded files and selected groups. Unknown or shared inputs
   select the full declared roster. Multiple owners can add installed integration. The map cannot
   prove that every dependent behavior has been covered.
2. Inspect the generated commands, deadlines and missing prerequisites. A plan can report missing
   prerequisites and exit with status 2 without building anything.
3. Choose the [command for your task](#command-reference). For a fixed alias, remove `--plan` only
   after reviewing its inputs. Use `npm run verify:changed` to execute the selected changed-path
   plan.
4. Check the actual results and the retained directory. On failure, inspect the original logs,
   `results.json`, the command's owned resources and `checkout-fixtures.json` where available. A
   stopped command can leave cleanup unknown. Reconcile before another execution.

Changes confined to released user guide chapters or their reader select the CLI, terminal
and private npm installation checks. They require `/usr/bin/python3` and a prepared offline
npm cache. Review technical claims against the behavior they describe. The guide checks
verify access and text delivery. New chapters need an explicit entry in the guide and in
[feedback ownership](../tools/feedback-owners.mjs).

For ordinary model-free feedback, `npm run test:unit` runs the serial unit roster. Its terminal
cases and those in the SDK group require `/usr/bin/python3`. The UI group (`npm run test:ui`)
covers terminal commands and related CLI entry points. It uses both `python3` on `PATH` and
`/usr/bin/python3`, plus `/opt/homebrew/bin/git` and `/usr/bin/openssl`.

The plan checks each declared interpreter before building. Use `python` in the group prerequisites
for a driver that searches `PATH`, `systemPython` for one that calls `/usr/bin/python3` directly
and both when the group has both kinds of driver.

Use `npm run test:platform` for platform adapters and retained contribution reads. The group includes
local HTTPS fixtures and needs `/usr/bin/openssl`. You can run it without a hosting account, a model
or an execution engine.

To check recovery without running the full roster, choose the entry that reaches the change and run
`node tools/verify-changed.mjs --group NAME`. These groups use controlled model responses.

| Group | What it checks | Extra inputs |
| --- | --- | --- |
| `nativeRecovery` | Conversation history, model selection, context and planning input | None |
| `changeRuntime` | [Checkpoints, check results and review](verification/planning.md#physical-scope-and-runtime-checks) | Shared engine |
| `continuationRuntime` | Held source input, planning decisions, stale dependency results and a crash after review output | Shared engine |
| `runtimeIsolation` | [Container restrictions and restart on the original daemon](verification/runtime.md#runtime-isolation) | Shared engine |
| `interactionRuntime` | [Conversation scheduling, cancellation and restart](verification/agents.md#conversations-on-a-local-engine) | Shared engine |
| `localIntegrationRuntime` | [Delegated changes to a local Git receiver](verification/repository.md#receiver-registration-and-delivery) | Shared engine, Git |
| `publicationRuntime` | [Summary judgment, interruption and correction](verification/repository.md#verify-agent-publications) | Shared engine |
| `hostedRuntime` | [Branch policy and delivery to a loopback host](verification/repository.md#receiver-registration-and-delivery) | Shared engine, Git, OpenSSL |
| `receiverDelivery` | [Git delivery, concurrent branch updates and repair](verification/repository.md#receiver-registration-and-delivery) | Shared engine, Git, OpenSSL |

Each shared engine group needs the [private runtime directories](#shared-fixture-inputs).

## Command reference

| Changed behavior | Start with | Extended checks and prerequisites |
| --- | --- | --- |
| Requests, assignments, goal completion | `npm run test:goals` | [Conversations and goals](verification/agents.md) |
| Planning, repairs, evidence or review | A focused test of the affected producer and consumer | [Planning and verification](verification/planning.md) |
| Accounts, provider integration or retained sessions | `npm run test:providers`, `npm run test:pi` | [Model sessions and history](verification/sessions.md) |
| Setup, runtime, packaging or activation | `npm run test:setup:ui` or the applicable runtime check | [Runtime and installation](verification/runtime.md) |
| Local Git, delivery, hosting or configuration | `npm run test:local:inspect` or `npm run test:platform` | [Local and repository operations](verification/repository.md) |
| Reviewed full-source candidate through installed acceptance | Prepare the exact source, permissions, reviewer and offline inputs first. | [Whole-source qualification](verification/principle-journey.md) |

Each reference gives the exact commands, fixtures and limits of its evidence. A direct `node --test`
invocation keeps the test's own deadlines. Runner budgets apply when `tools/verify-changed.mjs`
executes the check.

## Shared fixture inputs

For a check that uses Docker, verify that the selected context points to your local engine
and the image exists there. The `verify:changed` engine groups use the declared macOS test
environment. Some checks call the Homebrew client directly. Before building, the runner checks
the executable, context name and image ID format.

| Input | Required value |
| --- | --- |
| `GITJIG_DOCKER_BINARY` | `/opt/homebrew/bin/docker` |
| `GITJIG_DOCKER_CONTEXT` | `colima-gitjig-dev` in the selected local configuration |
| `GITJIG_RUNTIME_IMAGE` | `sha256:` followed by the 64 lowercase hexadecimal digits of an existing image ID |

For checks that require shared storage, set `GITJIG_DOCKER_CONFIG_DIRECTORY` to the absolute
path of the private client configuration. Set `GITJIG_RUNTIME_FIXTURE_ROOT` to an existing
canonical, owner-private directory already shared with the engine. Keep the root outside the
repository and registered projects.
The owner controls the engine, image, context and host mounts. These fixture requirements apply
to contributor checks. See [runtime setup](../docs/startup.md) for application settings.

For `--group acceptance` and any plan that selects `integrated`, the installed checker mounts
snapshots under the fresh installation home. The runner creates that home under
`GITJIG_RUNTIME_FIXTURE_ROOT` and keeps its receipt and logs under the host temporary directory.
Supply `GITJIG_DOCKER_CONFIG_DIRECTORY` as well. Standalone `--group install` uses host temporary
storage and needs no engine.

Abrupt recovery tests make a disposable Docker client directory unavailable during restart. They use
only the selected local Unix socket for a named context and require canonical context metadata. The
built-in default context must have no inherited endpoint or TLS overrides. The original
configuration stays available for observing the interrupted container.

Native Git lanes require a trusted Git executable and owned temporary repositories. Terminal lanes
specify where Python 3 and a PTY are needed. Installed lanes distinguish an explicitly prepared
offline npm cache from a frozen bundle receipt. Use the specific inputs named in the chosen entry.

Set `npm_config_cache` to the canonical absolute prepared offline cache for
`offlineSourceInstallation`, installed integration records and summary publication. A change to the
installation helper selects all its consumers, including repository setup, local evidence and
recovery. The separate installed summary publication and native receiver checks cover both revisions
with a local HTTPS fixture. They confirm that reopening the original operation sends nothing.

Use `GITJIG_BUNDLE_RECEIPT` and `GITJIG_BUNDLE_SOURCE_ROOT` for activation from a frozen source and
bundle. The runner compares the current shipping inputs, emitted files and recorded asset identity
before fresh activation. For groups requiring `GITJIG_CLI_FINAL_BUILD_RECEIPT`, follow the
[installed fixture build](verification/runtime.md#build-and-bind-an-installed-fixture).

## Command budgets

The plan shows the actual file list and timeouts. The build has a separate 60-second bound. After
the build, the aggregate test budget includes every selected command.

- The focused command runs each file once. It adds each distinct group's full time once, even if
  some files overlap. The unit group reserves 900 seconds for the rest of the roster and 800
  seconds for [queued Goal history](verification/runtime.md#installed-cli-and-terminal-checks).
  The same plan works with or without a bundle receipt. Adapter feedback adds 180 seconds when
  selected.
- A mixed plan with installed integration adds 180 seconds to an existing focused command. For
  example, `goalAnswerInstalled` (1,640 seconds) and `managedAgentRecoveryInstalled` (910 seconds)
  together with integration allow 2,730 seconds. Each case includes a fresh installation.
- Planning prefix, historical BASE and native format each get an independent 600-second process
  budget. They pause the shared test deadline.
- Installed commands have separate limits for the test and its enclosing process. The process
  gets an additional minute to start, finish cleanup and report its result.

| Installed command | Test limit | Process limit |
| --- | ---: | ---: |
| Activation and cold CLI checks | 660 s | 720 s |
| Unprompted Claude foundation | 120 s | 180 s |
| Checker recovery and CLI inspection | 300 s | 360 s |
| Local Git delivery by owner and coordinator | 300 s | 360 s |
| Terminal session and reopen | 430 s | 490 s |

The [bundle test limits](../tests/installation/bundle-timeouts.mjs) count serial operations.
A cold CLI command can verify the full inventory. Activation also copies and validates the
payload. The local Git case has a 180-second test inside the copied Node process, which gets
240 seconds including startup and shutdown. Timers expire on overruns and never add a delay
to a successful check. The [managed installation cases](verification/runtime.md#managed-installation-cases)
also account for setup and the work done after activation.

At the start of each command, `verify:changed` prints its position and the path to a private
`<stage>.live.log` on stderr. You can follow that file during long runs. It contains bounded
stdout and stderr in arrival order, including partial output from failures. For the focused
stage, look for `not ok` in `focused.live.log`. Node's TAP reporter includes the available
error and stack with the failed test in reporting order, even while later tests are running.
The final `<stage>.log` keeps stdout followed by stderr. Use the command result to determine success.

On POSIX, each command runs in its own process group. An interruption, expired deadline or output
above 8 MiB on either stream fails the command even if it then exits with zero. The runner forwards
the interruption or requests termination, allows up to 30 seconds for shutdown, then force-stops
remaining members of that group. It allows up to five seconds for the final exit and output.
A worker left behind by the command also fails the check. The runner does not signal separate
sessions. Inspect retained evidence for native resources after any failure.

These are contributor test limits. See [execution limits](../docs/limits.md) for settings that
affect the product.

### Process isolation for individual tests

Pi selects one helper home per process. Tests that simulate a Git supervisor refusing to launch
also need process isolation because they intercept process creation. The
[case runner](../tests/helpers/isolated-cases.mjs) starts one direct child per case. It checks
the requested name and requires exactly one pass with no skipped, cancelled or pending tests.
The worker allows up to three minutes, including a minute for startup and cleanup around the
longest two-minute engine case. A shorter group or case deadline still applies.

On POSIX, cancelling a case stops the worker's process group, including any Git commands still
running in that group. The case runner allows two seconds for shutdown before forcing the
group to stop. It checks for remaining processes and open output streams before reporting success.

### Maintain the roster

Edit the test list, prerequisites and `seconds` together in
[feedback-groups.mjs](../tools/feedback-groups.mjs). Set at least 60 seconds for a group with tests.
Allow at least twice a measured successful run, including launch, fixtures and cleanup. Include
slower cases and nested deadlines. For installed journeys, pass every serial case deadline in
milliseconds to `installedSeconds`, including each locale and variant. This adds 60 seconds for startup
and cleanup.

Set selectors in [feedback-owners.mjs](../tools/feedback-owners.mjs). The first matching prefix
wins. Put narrow exceptions before directory prefixes. Use the same owner ID for related rules with
different checks. A declared test changed on its own must run exactly once. If its directory selects
other groups, add the exact file and the group that runs it to `directTestGroups`. Keep the existing
directory checks. Changes to a [pinned installed test source](../tests/installation/normal-installed-sources.mjs)
also select the fixture relocation check. Review the combined plan as well as any standalone alias.

### Private source installation deadlines

A [private npm installation](../tests/installation/source-timeouts.mjs) gets eight minutes for
checkout, build, packing, installation, inventory, disk flush and activation. A cold command gets
one minute by default. Each step proceeds as soon as the preceding step finishes. A shorter
explicit deadline or cancellation still applies.

The [terminal driver](../tests/installation/installed-terminal.mjs) usually gets 60 seconds
for cold startup and all prompts. Its parent allows one second for exit, three for graceful
shutdown and six for launch and output collection. Guarded conversations can take longer to
shut down. Large-project discovery gets 90 seconds for its first session. Saving a reviewed
tree gets 120 seconds for the terminal alone. The save driver has a separate allowance for
registration, the change procedure and readback.

For serial tests, count commands and terminal sessions in each language or host. Include
refusals, repeated reads and the time for setup and final checks. Count concurrent work once.
For example, the update session stays open through removal and both replacement installations.
The two installation deadlines are inside the session deadline.

| Journey | Case limit in seconds | Focused group limit in seconds |
| --- | ---: | ---: |
| npm installation, packaging refusal and CLI guidance | 630 + 210 + 630 | 1,530 |
| Packed runtime helper and other preparation checks | 630 + 300 | 990 |
| Initial installation and interactive first conversation | 1,110 | 1,170 |
| [Restore an installed conversation](verification/agents.md#restore-an-installed-conversation) | 1,270 | 1,330 |
| Conversation, project setup and goals in both languages | 3,084 | 3,144 |
| Context refusal and reopen | 1,860 | 1,920 |
| Large-project discovery and reopen | 1,920 | 1,980 |
| Reviewed source save in both languages | 2,424 | 2,484 |
| Installed local runtime plus the source case | 630 + 90 | 780 |
| Local evidence, native commit and audit | 2,310 | 2,370 |
| Repository administration | 2,500 | 2,560 |
| Repository administration through developer checks | 4,480 | 4,540 |
| Hosted receiver registration and recovery | 1,400 | 1,460 |
| Contribution tracking | 1,220 | 1,280 |
| Publication and reconciliation | 1,460 | 1,520 |
| Integration status in both languages | 1,280 | 1,340 |
| Integration records, sends and recovery | 5,400 | 5,460 |
| Serial checks of operational limits | 1,290 | 1,350 |
| Source update, removal and reinstallation | 1,995 | 2,055 |

The [installation runner](../tests/installation/offline-source-fixture.mjs) records the original
process group and deadline in `.started.json`. Check `.result.json` for cancellation, timeout,
output overflow, stream closure and group cleanup. It caps combined output at 4 MiB. A failed
command has up to five seconds to settle. A worker still running after its leader closes the
output streams fails the check even if cleanup later succeeds. If the group remains unobservable,
retain its evidence. Do not signal the recorded number after the run.

The [versioned principle journey](verification/principle-journey.md#size-the-run) has its own
installation limits. Use the plan for the combined deadline when several groups run together.

## Conversation, assignment and goals

Use [agent checks](verification/agents.md) for input, waits, original assignments, role allowances,
goal answers and delivered results.

## Role input, planning and review

Use [planning checks](verification/planning.md) for source coverage, evidence, diagnoses, original
findings and independent review.

## Native model sessions and history

Use [session checks](verification/sessions.md) for native input, stopped submissions, response
formats, retained history and provider-specific limits.

## Runtime, terminal and installation

Use [runtime checks](verification/runtime.md) for fixture setup, runtime replacement, engine
isolation, public installation, interrupted activation and reset.

## Local delivery and repository effects

Changes to the local Git controller or its CLI tests select the native inspection and evidence
tests, including commit comparison and the public integration command. Check-output recovery uses a
controlled execution scope. Criteria refresh and governed reentry use a real engine with private
shared storage. Start governed reentry through `tests/controller/governed-reentry-runtime.test.mjs`
so each continuation runs in a fresh worker with the intended settings.

`npm run test:usability:delivery` builds current source and exercises project creation, original
delegated report and deadline continuation, manual compaction and local folder delivery. It uses the
Controller, SQLite, capture I/O, SDK tool and result history and narrow English and Korean
terminals. The focused budget is 180 seconds after build. Python 3 is the only declared external
prerequisite. Folder-copy readiness is controlled. Planning, checks, review quality, app operation,
installed entry and live providers require separate evidence.

See [repository and delivery checks](verification/repository.md) for the local and hosted
boundaries.
