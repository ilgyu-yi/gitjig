# Execution limits

Gitjig uses generous starting allowances. Owners can select smaller or larger
values for their workload. These are resource choices, not estimates of how many
attempts a change will need. A limit never establishes completion or retry authority.

`gitjig settings inspect` reports each process default, its source, and its supported
numeric maximum under `operationalDefaults`. Set the environment before launching
gitjig. Defaults are captured once for that process. Project preferences cannot
change them. For example:

```sh
GITJIG_GOAL_TURNS=200 GITJIG_BASE_REPAIRS=100 GITJIG_MAX_PROVIDER_REQUESTS=5000 gitjig
```

| Setting | Default | Unit and scope |
| --- | ---: | --- |
| `GITJIG_GOAL_TURNS` | 256 | Admitted coordinator and completion-review turns per new Goal |
| `GITJIG_GOAL_EVIDENCE_MAX_BYTES` | 1,048,576 | Complete selected completion evidence per fresh review; maximum 8,388,608 |
| `GITJIG_ROLE_PROMPT_MAX_BYTES` | 4,194,304 | Complete prompt per new managed role; maximum 8,388,608 |
| `GITJIG_MAX_DRIVE_STEPS` | 1,000 | Maximum stage transitions per managed drive call; explicit `--maximum-steps` can override |
| `GITJIG_WORK_EXECUTION_LIMIT` | 1,000 | Technical executions per new conversational work family; its initial resolution limit follows this value |
| `GITJIG_BASE_REPAIRS` | 128 | Substantive repair episodes per new development policy |
| `GITJIG_TECHNICAL_REENTRIES` | 128 | Qualified technical recoveries per new development policy |
| `GITJIG_MAX_PROVIDER_REQUESTS` | 1,000 | Provider requests per ordinary response or governed role |
| `GITJIG_CAPTURE_MAX_ENTRIES` | 1,000,000 | Entries per new project capture profile |
| `GITJIG_CAPTURE_MAX_BYTES` | 8,589,934,592 | Bytes per new project capture profile |
| `GITJIG_HOSTED_OPERATION_MS` | 120,000 | Milliseconds per GitHub configuration, publication, capability or policy observation operation; maximum 600,000 |
| `GITJIG_CAPTURE_TIMEOUT_MS` | 600,000 | Milliseconds per capture |
| `GITJIG_SCOPE_FREE_DISK_BYTES` | 1,073,741,824 | Minimum free bytes on the volume holding staging |
| `GITJIG_MAX_READ_BYTES` | 16,777,216 | Input bytes per project or registered-artifact read |
| `GITJIG_RESULT_MAX_BYTES` | 268,435,456 | Complete governed result bytes per publication |
| `GITJIG_ARTIFACT_TIMEOUT_MS` | 600,000 | Milliseconds per result artifact operation, rather than per accumulated archive |
| `GITJIG_INPUT_QUEUE_LIMIT` | 1,000 | Unresolved queued requests per conversation; independently applied governed owner directions remain in history without occupying waiting slots |
| `GITJIG_NATIVE_CACHE_BYTES` | 268,435,456 | Accounted sealed-prefix plus serialized expanded bytes retained in the immutable Native decode cache; `0` disables caching |
| `GITJIG_NATIVE_CACHE_ENTRIES` | 32 | Maximum decoded checkpoints retained by that cache; `0` disables caching |

Each native HTTP request also has its own deadline. A prepared GitHub configuration or publication write expires ten seconds after its preflight completes. Prepare it again before dispatch.

Execution samples free space every two seconds. For writable scopes it also counts staging bytes and entries against the project's capture limits, at most every 30 seconds and more often near either limit. Crossing a sampled limit stops the scope. A burst can temporarily exceed these limits between samples. Read-only project mounts use the existing bounded scratch filesystem.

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

Runtime resource values use the runtime profile saved in
[startup setup](startup.md). Defaults are 2,048 MiB memory, 2 CPUs, 1,024 processes,
1,024 MiB scratch and 16 MiB command output. Choose resource limits that the
selected backend supports. Actual memory and CPU availability depend on that
backend at execution time. On native Linux, a non-root controller defaults to its
own UID so the container can open private staging. It uses its primary GID when
positive and GID 1000 otherwise. Explicit IDs must allow access to the staging
roots.
The default timeout for project commands is 2,147,483,647 milliseconds (about 24.8 days),
the largest delay supported by the Node timer. Set `defaultTimeoutMs` in the
runtime profile to use a shorter default. An explicit timeout on a Bash or direct execution request
takes precedence over the profile. Bash uses seconds and direct execution uses
milliseconds. With the bundled Claude bridge, omitting the Bash timeout uses the
same project default. An explicit `timeout: 120` still selects two minutes.
Supply a number from 0.001 through 2,147,483.647 seconds. A string or `null`
is refused before the command runs. Omit the field to use the profile.

When a reviewer reproduces a failure with Bash, the resulting required check
uses that command's timeout in milliseconds. If the reviewer omitted the
timeout, the check uses the default captured for that review. Reopening work
with a different runtime profile does not change the recorded check. Older
reviews without this capture retain their original 30-second rerun policy.

Some bounds serve different purposes. Pi's native text renderer can truncate a
large read even when the input byte limit permits it. Request valid partial line
ranges; truncated text is not complete source exposure. The maintained Claude
structured-query bridge supports at most 100 turns per query. Model context and
output capacity, captured evidence-codec and role-result grammar bounds, result
page sizes, credentials, external action grants, and required independent review
retain their own contracts. Raising a resource setting does not bypass them.
Result version1 remains limited to 16 MiB. Version2 uses authenticated 1 MiB chunks,
a bounded index and scoped pages, so inspecting one page does not read the entire
archive. Lowering today's publication limit does not invalidate retained results.

The current governed source-delivery format still bounds each selected source or
indexed evidence artifact at 1 MiB and total source custody at 512 MiB. The generic
read setting does not widen those formats. Other retained format bounds include
the 128 KiB structured final and 32 MiB native history. Large required inputs can therefore still need a format
change or supported partial delivery. These are explicit remaining support limits;
this operational-default change does not claim to remove them or certify a live
provider. Full source hashes, physical ranges and rendered coverage remain required.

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

Project reads above the former 16 MiB helper ceiling require an execution image
built with the current shipped runtime recipe. Existing immutable images keep
their original helper. Rebuild through the existing runtime setup before selecting
a larger read ceiling. The helper checks file identity/size stability and allocates
for the actual file size, so a large ceiling does not reserve that amount per read.
