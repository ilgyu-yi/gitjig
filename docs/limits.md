# Execution limits

Owners can select smaller or larger allowances for their workload. A limit
never establishes completion or retry authority. Longer work can incur more
provider charges. The execution and request limits count separate events and
do not cap spending in currency.

## Find the limit that stopped work

The first applicable deadline or exhausted allowance can stop an operation. Identify the operation
and its unit before changing settings.

| Symptom | Check first |
| --- | --- |
| A goal, repair or review cannot continue | [Goal turns](goals.md#count-turns), [work and repair allowances](work-recovery.md#identify-the-exhausted-allowance) |
| A repository request times out | [Per-request and whole-operation deadlines](#repository-requests), including time already spent |
| A Git command or local inspection stops | [Git commands, delivery phases and capture](#git-and-local-files) |
| Docker setup or cleanup needs attention | [Execution environment](#execution-environment) and [recovery](work-recovery.md#reconcile-execution-and-cleanup) |
| A project command times out | [Explicit timeout and runtime default](#project-commands-and-runtime-resources) |
| A prompt, file or result is too large | [Model, evidence and archive limits](#model-evidence-and-archive-limits) |

## Inspect startup defaults

Use `/settings limits` in a conversation to see the current process's startup
values, sources and supported ranges. Environment selections appear first.
An invalid selection shows the variable name and range without echoing its input.
The view is read-only. Individual tasks and runtime profiles can have their own
limits. Git delivery has separate timeouts described below.

The shell command `gitjig settings inspect` reports `operationalDefaults` for
the process it starts. Set the environment before launching gitjig. Defaults
are captured once per process. Project preferences cannot change them.

```sh
GITJIG_GOAL_TURNS=200 GITJIG_BASE_REPAIRS=100 GITJIG_MAX_PROVIDER_REQUESTS=5000 gitjig
```

| Setting | Default | Unit and scope |
| --- | ---: | --- |
| `GITJIG_GOAL_TURNS` | 256 | Admitted coordinator and completion-review turns per new Goal |
| `GITJIG_GOAL_EVIDENCE_MAX_BYTES` | 1,048,576 | Complete selected completion evidence per fresh review; maximum 8,388,608 |
| `GITJIG_ROLE_PROMPT_MAX_BYTES` | 4,194,304 | Complete prompt per new managed role; maximum 8,388,608 |
| `GITJIG_MAX_DRIVE_STEPS` | 4,096 | Stage transitions per managed drive call. Set `--maximum-steps` for one call |
| `GITJIG_WORK_EXECUTION_LIMIT` | 8,192 | Technical executions per new work family. The initial resolution limit follows this value unless separately selected |
| `GITJIG_BASE_REPAIRS` | 128 | Substantive repair episodes per new development policy |
| `GITJIG_TECHNICAL_REENTRIES` | 128 | Qualified technical recoveries per new development policy |
| `GITJIG_MAX_PROVIDER_REQUESTS` | 1,000 | Provider requests per ordinary response or governed role |
| `GITJIG_CAPTURE_MAX_ENTRIES` | 1,000,000 | Entries per new project capture profile |
| `GITJIG_CAPTURE_MAX_BYTES` | 8,589,934,592 | Bytes per new project capture profile |
| `GITJIG_HOSTED_OPERATION_MS` | 3,600,000 | Milliseconds per foreground GitHub, Gitea or GitLab operation |
| `GITJIG_CAPTURE_TIMEOUT_MS` | 3,600,000 | Milliseconds per capture in a new project profile |
| `GITJIG_SCOPE_FREE_DISK_BYTES` | 1,073,741,824 | Minimum free bytes on the volume holding staging |
| `GITJIG_MAX_READ_BYTES` | 16,777,216 | Input bytes per project or registered-artifact read |
| `GITJIG_RESULT_MAX_BYTES` | 268,435,456 | Complete governed result bytes per publication |
| `GITJIG_ARTIFACT_TIMEOUT_MS` | 600,000 | Milliseconds per result artifact operation, retained change file inspection or source proposal artifact operation |
| `GITJIG_INPUT_QUEUE_LIMIT` | 1,000 | Unresolved queued requests per conversation; independently applied governed owner directions remain in history without occupying waiting slots |
| `GITJIG_NATIVE_CACHE_BYTES` | 268,435,456 | Accounted sealed-prefix plus serialized expanded bytes retained in the immutable Native decode cache; `0` disables caching |
| `GITJIG_NATIVE_CACHE_ENTRIES` | 32 | Maximum decoded checkpoints retained by that cache; `0` disables caching |

## How the limits interact

One development episode can use separate executions for planning, challenge,
adjudication, implementation, checks and review. A drive step can run several
of these. The defaults allow for 256 turns at 32 executions and 16 drive steps
per turn as a sizing example. Actual usage depends on the work. Each limit is
independent. Changing Goal turns leaves the other defaults unchanged.

The same initial work allowance applies to new conversations, investigations,
managed changes, local checks and owner-created configuration and publication
work. A read-only audit of a configuration plan spends an execution on its
original work. A continuation uses the original family's remaining balance.
Each write still requires its own authority and current evidence.

### Repository requests

GitHub, Gitea and GitLab default to two minutes per HTTP request and one hour
for the whole operation. The first deadline reached stops the request. For
example, 19 reads at two minutes each would take 38 minutes. Rechecks share
the remaining time. Cancellation can stop a request sooner.
Set `GITJIG_HOSTED_OPERATION_MS=120000` for a two-minute total.

Registration shares one budget across both identity checks. Each configuration
action (preview, apply, audit or reconciliation) shares one deadline across
all its steps, even when the steps count as separate executions. If an apply
stops halfway, inspect the confirmed and pending steps on the original plan.
Reconcile any uncertain write before continuing.

For an agent publication, the deadline starts after independent judgment.
The initial checks and automatic send share it. A separate owner action starts
a new deadline. When continuing a synchronized PR branch, the source and base
identity reads and any required write policy check share one deadline. Time
spent on Git between reads counts toward it. Git commands keep their own
timeouts. A fresh observation after candidate review starts a new deadline.

Tracking and explicit refresh use one budget per issue or pull request.
Updating a summary parent shares one budget across the child and parent.
The [contribution reader](repository-contributions.md#refresh-explicitly) bounds
each list separately and rechecks the resource and repository. Its automatic
collector also limits traffic and stops each background round after 15 seconds.

GitHub [PR handoff](integrations.md#prepare-and-complete-a-pr-handoff)
preparation starts with six reads to verify account, repository and PR
identity. It then checks the policy, reviews, commit statuses and check runs.
The default allows up to 100 requests and 8 MiB for the policy checks and
up to 100 pages and 8 MiB for each of the three lists. It also allows two
PR reads, one commit read and up to two comparisons. The evidence stage
allows up to 405 requests and 37 MiB. Including identity verification,
the whole preparation allows up to 411 requests and 43 MiB, with 1 MiB per
response. All reads share the one-hour deadline. Incomplete evidence blocks
preparation. When checking a merge result later, finding the commit and
verifying its tree and parents also share one operation deadline.

A prepared GitHub configuration or publication write expires ten seconds after
its preflight completes. Gitea and GitLab configuration writes expire after
30 seconds. An earlier operation deadline still applies. An expired preparation
cannot be sent. Reconcile any possible transmission before taking further action.

### Git and local files

For Git delivery, each native Git command defaults to ten minutes. On commands
that accept `--git-timeout-ms`, select a value from 1 to 3,600,000 milliseconds.
Each bounded delivery phase defaults to one hour across its commands and
any verified tree capture. A command can stop earlier if the phase runs out
of time or the caller cancels. An uncertain send still requires reconciliation
before any further action.

During [local inspection](local-development.md#inspect-a-git-worktree) in the CLI or
`/local`, each native Git read is limited to five seconds and 16 MiB of
combined output. A full evidence inspection or candidate recording allows
the registered capture time once for capture and once for comparing the
staged bytes, plus ten minutes for repeated Git and metadata checks. This
is 2 hours 10 minutes on a new default profile, capped at the Node timer
maximum. The capture worker still enforces its own deadline. A native
commit audit only needs the ten-minute allowance.

### Execution environment

The runtime setup command allows an hour per build or preparation command.
Docker discovery, runtime metadata checks and Claude setup queries allow
two minutes per command. Creating or starting a container and each file
helper call allow ten minutes. Ownership inspection before a command or
file operation allows two minutes.

Cancellation during creation waits at most another 15 seconds for the
original container ID, within the creation deadline. A missing ID can
require explicit recovery. Optional daemon identity checks and cleanup keep
short, independent deadlines so that long work can still be interrupted.

Execution samples free space every two seconds. For writable scopes it also counts staging bytes and
entries against the project's capture limits, at most every 30 seconds and more often near either
limit. Crossing a sampled limit stops the scope. A burst can temporarily exceed these limits between
samples. Read-only project mounts use the existing bounded scratch filesystem.

## Choosing and changing limits

Work and Goal allowances accept safe whole numbers. Timers must fit Node's
2,147,483,647 ms timer range. Result settings use the selected Node runtime’s smaller string/Buffer
capacity as their maximum (536,870,888 bytes on the reference runtime). Read settings
also reserve space for their base64 JSON transport (402,652,398 bytes on that runtime). Available
memory still limits complete JSON materialization. Scoped chunk pages do not
materialize the entire archive.
Invalid settings refuse with the exact variable name. No retry or automatic
extension follows exhaustion.

The input capacity inspection is read-only and reserves no slot. Admission checks
it again atomically. A full queue retains the draft and original requests; inspect
`/inputs` before choosing recovery or a larger startup setting. Historical governed
application is distinct from Native delivery: its original `QUEUED` row is retained.
Only authenticated, independently applied directions leave the pending projection;
missing or changed evidence stays pending. This classification authorizes no retry,
workflow acceptance, source exposure or Goal continuation.
When you cancel an assigned task, `/inputs` also lets you review and explicitly
withdraw its undelivered feedback before restoring the assignment. This leaves
the original direction and any independent decision intact.

The Native decode cache holds immutable wire facts. Its resource budget is separate
from the 32 MiB Native history format limit. Every read still authenticates the
actual sealed prefix bytes, session and requested leaf; source selection and
current workflow checks remain separate. A smaller, zero or invalid cache setting
uses uncached decoding without making valid history unreadable. Invalid optional
cache values remain visible in `settings inspect` with a disabled-cache diagnostic.
Both dimensions must be positive to retain decoded facts. Accounted bytes are a
serialized resource estimate, not a JavaScript heap or process memory guarantee.

Existing Goal, work, development-policy and project-profile values remain in force.
Changing a default never resets consumed usage or alters an old grant. Use the
existing Goal extension, work allowance review, or `change configure-allowance`
for the original task. Their reviewed mutations start no execution. A deliberately
small selected limit remains effective. One qualified recovery per exact diagnosed
failure and the evidence condition for the additional repair remain required.

## Project commands and runtime resources

Runtime resource values use the runtime profile saved in
[startup setup](startup.md). Defaults are 2,048 MiB memory, 2 CPUs, 1,024 processes,
1,024 MiB scratch and 16 MiB command output. Choose resource limits that the
selected backend supports. Actual memory and CPU availability depend on that
backend at execution time. The scratch limit applies separately to `/scratch`
and `/tmp`. Both use memory from the container's memory allowance.

On native Linux, a non-root controller defaults to its
own UID so the container can open private staging. It uses its primary GID when
positive and GID 1000 otherwise. Explicit IDs must allow access to the staging
roots.

### Command timeouts

The default timeout for project commands is 2,147,483,647 milliseconds (about 24.8 days),
the largest delay supported by the Node timer. Set `defaultTimeoutMs` in the
runtime profile to use a shorter default. An explicit timeout on a Bash or direct execution request
takes precedence over the profile. Bash uses seconds and direct execution uses
milliseconds. With the bundled Claude bridge, omitting the Bash timeout uses the
same project default. An explicit `timeout: 120` still selects two minutes.
Supply a number from 0.001 through 2,147,483.647 seconds. A string or `null` is refused before the
command runs. Omit the field to use the profile.

When a reviewer reproduces a failure with Bash, the resulting required check
uses that command's timeout in milliseconds. If the reviewer omitted the
timeout, the check uses the default captured for that review. Reopening work
with a different runtime profile does not change the recorded check. Older
reviews without this capture retain their original 30-second rerun policy.

## Model, evidence and archive limits

Pi's native text renderer can truncate a large read even when the byte limit permits it. Request
valid partial line ranges. Truncated text cannot establish complete source exposure.

The maintained Claude structured-query bridge supports at most 100 turns per query. Model context,
output capacity, evidence formats, role-result grammar, page sizes, credentials, grants and
independent review each have their own constraints.

### Results and source material

Result version 1 has a 16 MiB limit. Version 2 uses authenticated 1 MiB chunks, a bounded index and
scoped pages. Inspecting one page leaves the rest of the archive unread. Lowering the current
publication limit does not invalidate retained results.

Governed source delivery limits each selected source or indexed evidence artifact to 1 MiB and total
source custody to 512 MiB. The general read setting does not widen those formats. The structured
final is limited to 128 KiB and native history to 32 MiB. Large inputs may need supported partial
delivery or a format change. Full source hashes, physical ranges and rendered coverage remain
required. These bounds alone do not establish live provider support.

### Role prompts and goal review evidence

New managed roles capture `GITJIG_ROLE_PROMPT_MAX_BYTES` before preparing their
input. The same limit applies at dispatch and when authenticating that original
input later. Older role records without a captured selection retain 2 MiB.
Fresh review adjudicators use the captured role prompt limit for their complete
compact reviewer evidence as well as for the full prompt. The decoder checks
expanded evidence against a separate 32 MiB format bound before allocating the
restored receipts. Older compact review inputs retain their 256 KiB wire and
2 MiB expanded bounds. The selected model's context and the Native history and
structured result capacities are checked independently.

Fresh completion reviews capture `GITJIG_GOAL_EVIDENCE_MAX_BYTES` before preparing
the reviewer. The exact complete capsule and fixed review header share that
selection through generated delivery; ordinary owner/agent text keeps its 512 KiB
bound. Old reviews without a resource declaration retain 256 KiB. Raising a
resource selection drops no evidence and grants no retry or completion authority.
Native framing and the selected model context can still refuse independently.
The 8 MiB supported profile maximum is not a promise that every encoded input
fits those other boundaries.

### Runtime file operations

File writes through the execution helper are limited to 16 MiB each.
Project reads above the former 16 MiB helper ceiling require an execution image
built with the current shipped runtime recipe. Existing immutable images keep
their original helper. Rebuild through the existing runtime setup before selecting
a larger read ceiling. The helper checks file identity/size stability and allocates
for the actual file size, so a large ceiling does not reserve that amount per read.
