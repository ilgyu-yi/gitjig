# Provider maintenance

Use this guide when changing provider integration. For account setup, see
[accounts and providers](../docs/providers.md). For tests, see
[model sessions](verification/sessions.md) and [planning and review](verification/planning.md).

- [Execution bounds](#governed-role-execution-bounds),
  [ownership](#ownership-and-extension-boundary) and
  [credential binding](#application-model-and-credential-binding)
- [SDK compatibility](#sdk-compatibility-surface), [bounded results](#bounded-conversation-results)
  and [the maintained bridge](#maintained-bridge-choice)
- [Planning and retained inputs](#planning-decisions-and-retained-inputs),
  [native evidence](#native-execution-and-evidence) and
  [check output recovery](#check-output-recovery)

## Governed role execution bounds

Ordinary responses share the no-deadline default. `ControllerOptions.responseTimeoutMs` is an
optional trusted-host override, validated as `null` or an integer from 1 through 2,147,483,647
before home initialization. The selected policy, original input and exact deadline marker remain
attributable to the original run. Deadline evidence and failure publication are distinct from owner
interruption and its retained-input semantics. The shared timeout reader gates both typed failure
display and the existing one-shot failed-WAIT continuation. Prepared-request metadata records the
effective Pi tool names/schema digests and language-policy digest, not raw context or a claim that
the provider received or obeyed it. An absent observation in an older incident is unknown evidence,
not proof of omitted advertising.

`src/workflow/execution-bounds.ts` owns the shared role bounds: `timeoutMs:null` (no default overall
role-body deadline) and 1,000 provider requests by default. Controller startup captures the optional
lower owner limit. Normal governed roles and publication judgments capture these values before
admission/dispatch. The host counts admitted Pi provider-stream steps.

Returning a tool result to an ongoing Claude query can consume a step without opening another Native
query. Native turns and original task execution/resolution allowances remain separately bounded. An
explicit caller timeout from 1 through 600,000 milliseconds retains its existing behavior; a default
change never extends an existing invocation or rewrites historical bounds, failed output or consumed
usage.

An explicit wall timer starts before Pi session preparation and clears before the final
owned-close/checkpoint/release tail. Cancellation, ownership and separately bounded cleanup remain
necessary; ongoing output never renews an explicit deadline. A timeout retains incomplete output
without making it a usable verdict or automatically retrying.

Governed Controller cancellation and shutdown abort and join their original operation handles.
Low-level runner embedders control waiting with their optional `AbortSignal` or explicit deadline;
`PiHostEnvironment` is not a session-close API. Without either control a pending provider may wait
indefinitely. Elapsed time and silence do not certify provider health or failure.

### Historical results and structured output

A closed failed Native role can expose an earlier formatter rejection separately from its final
provider error. The collector reuses the original intent/session/settlement proof, then correlates a
top-level `StructuredOutput` tool-use ID with its later error carrier. Retracted, foreign or
ambiguous records do not establish attribution.

A later successful formatter carrier clears earlier resolved rejections from this display; a valid
corrected final stays usable. Text and original-entry pointers are bounded display facts, not a new
command, verdict or automatic repair. Collector/checkpoint/lifecycle uncertainty keeps its existing
generic attribution, and typed provider usage-limit evidence remains separate.

The SDK's [structured-output channel](https://code.claude.com/docs/en/agent-sdk/structured-outputs)
uses a `StructuredOutput` tool, validates its arguments and can request another attempt after
rejection. It does not guarantee a valid first attempt or successful correction within the original
context and execution bounds.

Diagnose the original call, validation reply and final result separately; reported output usage
cannot reconstruct argument bytes absent from the retained SDK stream. A failed formatter alone does
not establish that instruction-only text or another carrier is more reliable.

## Ownership and extension boundary

Pi owns catalogues, authentication resolution, token refresh and wire protocols. Gitjig owns
admitted execution, original task tails, cancellation, idle proof and cleanup. Direct providers
share one owned chat runtime. Claude Code-backed execution also needs a native process adapter. A
trusted programmatic runtime is borrowed: its caller owns authentication and lifetime, so it cannot
supply gitjig-owned idle proof.

Extend compatible direct providers with capability data and proportionate conformance checks. Do not
copy the controller/runtime owner for each model or provider. A catalogue entry is not execution
qualification. Keep application-managed and deliberately selected external credential modes
distinct.

Claude builtin compatibility uses the selected native executable and canonical SDK origin metadata,
not a catalogue of policy names. Native registry origin does not prove purpose or harmlessness;
exact tools, MCP provenance, permission denials and controller standing remain the effect boundary.
Keep SDK user/project settings isolation and sync controls explicit.

Do not add account-specific plugin names to programmatic settings. Native executable pins prevent
mid-run identity drift; they are not per-account compatibility branches. Marketplace identity alone
does not establish an external managed issuer. The SDK
[settings-source contract](https://code.claude.com/docs/en/agent-sdk/claude-code-features) explains
which managed/global inputs remain outside that isolation control.

## Application model and credential binding

Model management, conversation UI and role selection share the application resolver. It creates an
original owned Pi runtime for one admitted source/model, uses original codecs and closes it at
settlement while retaining history. Config integrity hashes stay in private admission state;
model/run evidence excludes credentials and those hashes.

Per-provider account epochs invalidate old admitted sources before original account writes. Operator
setup and the explicitly selected external-profile route are documented in
[Accounts and providers](../docs/providers.md).

### Bind a model to original work

Use `ApplicationModels.workOperation(workId)` for application-owned Controller stages, including
`checkChange`. A checker does not select or query a model, but still needs the retained application
baseline revision tag. Forward the operation instead of rebuilding a bare `{workId}` request.
`CheckChangeOperation` also accepts the existing explicit-model operation and legacy unbound
request; a bare request does not bypass the runtime binding guard for application-owned work.

Fresh reviewers receive compact open-obligation records with any recorded disposition and
equivalence target, while prior adjudication reasons and full history stay outside that view. A
pending upheld or equivalent item can await independent repair confirmation; it is neither
undispositioned nor automatically repaired. Missing compact metadata does not establish global
record absence.

Reviewers assess the actual candidate and evidence; final adjudication records closure afterward.
Preserve genuine procedural and source objections, historical input views and all existing repair
gates.

### Credential and configuration changes

Configuration identity excludes credential values and key hashes. Run/launch identity remains
distinct from stable configuration identity. For stored profiles, the public header transform
preserves original authentication headers: caller additions must match the resolved subset, and an
unknown added header or destructive callback refuses before transport.

Guided Claude connection is a Claude-specific application setup helper, not a provider registry or a
second runtime owner. It receives the operator environment captured at CLI entry, discovers metadata
without execution and uses the existing bounded native observation helper for explicit login checks.
ApplicationStartup owns its serialization, cancellation/close and exact-byte save boundary.

Opaque reviewed candidates bind the selected executable, login route, account organization and
concrete app-owned prerequisite target; they do not authorize model dispatch or implicit model
changes. Native account-status commands may refresh their selected native store. Credentials remain
native-owned. Saved bridge changes still activate through normal relaunch; external advanced
profiles remain supported separately.

## SDK compatibility surface

The finite compatibility names in `src/pi/sdk-metadata.ts` come from the MIT-licensed Pi
coding-agent 1.3.0 `dist/core/provider-attribution.js`; the installed package.json declares MIT;
this package does not ship a LICENSE file. Only seven metadata names are admitted, without copying
SDK provider routing or header values. Original auth-header values remain protected.

On upgrade compare this surface and run the managed original-codec consumer; new names fail visibly
until reviewed. Managed sessions disable Pi install telemetry through the public SettingsManager
preference. The CLI ignores PI_TELEMETRY once at startup, before sessions exist, because the
original SDK gives it precedence over preferences. An embedding host must make its own explicit
startup choice. Original provider session headers remain delegated to Pi.

The copied metadata names and their upstream source attribution are also recorded in the distributed
[third-party notices](../THIRD_PARTY_NOTICES.md). Keep the attribution when moving or replacing this
compatibility surface.

`src/pi/recommended-models.ts` copies the per-provider `defaultModelPerProvider` map from Pi
coding-agent 1.6.1 `dist/core/model-resolver.js`, which the SDK uses for its own initial and
post-login choice but does not export.

`tests/app/recommended-models.test.mjs` imports the installed module by file path and requires an
exact match, so a Pi upgrade that changes the map fails there: copy the new map, update the version
in the provenance comment and [third-party notices](../THIRD_PARTY_NOTICES.md), and rerun the
account and model-picker tests.

A recommendation only orders and labels catalogue entries and seeds a sign-in choice; it is not
execution qualification.

Integer operands that bind freshness, original recovery and exact target identity use public opaque
integer schemas. Keep the native JSON schema unchanged while refusing lossy fractional conversion
through Pi; exercise actual mutation boundaries as well as schema validation when upgrading the SDK.
Existing canonical conversion of whole-number strings and booleans is separate from fractional
truncation.

## Bounded conversation results

The Pi coordination tool preserves the scoped controller result read. Every summary or page calls
that read again with only the result ID before formatting; a fingerprint is consistency evidence,
never read authority. Results up to 8 KiB retain their existing JSON representation.

Larger results, within the controller’s 128 KiB ceiling, return an explicitly marked summary with
identity, outcome metadata, complete blocker entries that fit and omission counts. The summary never
turns omitted evidence into success.

Detailed inspection uses the same `conversation_result` tool with its returned SHA-256 fingerprint
and UTF-8 byte cursor. Each serialized content text, including JSON escaping and page metadata,
stays within 8 KiB; the transport envelope adds its own overhead. Pages reconstruct the exact
serialized result; changed content, invalid cursors and lost audience scope refuse.

This also keeps ordinary failure and cleanup metadata visible when a large report cannot fit inline.
Only the independent governed producer can supply missing source-fit judgments; the coordinator’s
result inspection cannot adopt them.

New governed assignments publish `governed-work-observation/v1`: a compact immutable observation
with selected identities, usage, blocker/action omissions and an exact `detailRef`. The rich
original observation is retained as closed-purpose JSON. Version 1 uses a single artifact up to 16
MiB. Version 2 uses authenticated 1 MiB chunks and an index up to 1 MiB for larger details.

The [execution limits](../docs/limits.md) specify the configurable publication ceiling and observed
I/O budget per operation. Every owned operation is joined before timeout is reported. Read its
advertised `detailRead` operands with the same result ID. Each detail page repeats the original
audience, root and project checks and returns at most 8 KiB.

A version 2 page verifies the bound index and at most two selected chunks. Publication and full
reconstruction verify the complete detail hash. Later work or journal changes do not regenerate that
snapshot. Missing, altered or unsafe artifacts refuse; a hash never grants access. This adds no
general host-file read, provider/bridge permission or model execution.

Legacy publications keep their original bytes and paging. This stage does not relax C5's 64 KiB
metadata bound or add large legacy cancelled-assignment recovery. Human `/result` and `/work`
continue to inspect the selected current work; they are distinct from the immutable historical
snapshot exposed by the native result reader.

Verify the pure formatter, scoped controller/Pi consumer and original public SDK/MCP gate
separately. A scripted native transport proves message handling and permission coherence, not actual
native spill thresholds or live model comprehension.

## Maintained bridge choice

The derivative exposes provider configuration and typed lifecycle handlers for public SDK
composition. Hosted declarations retain their own normalized model settings and use the captured
native account for history reads, writes and removal. They require a synchronous host diagnostic
sink; the host owns bounded persistence.

Diagnostic failures occur before fresh native-query allocation, and synchronous slot replacement
refuses the outer preparation without replacing the inner stream. Standalone configuration and
welcome persistence remain part of the legacy initializer.

Its debug and raw-record settings also remain standalone-only: hosted debug(), native CLI debug
options and raw message recording stay closed even when those flags precede module import. A missing
hosted diagnostic sink is an explicit pre-native refusal, and the sink retains its captured options
receiver. The application consumes fresh declarations per prepared session and separate catalogue
runtimes.

Register and join the provider before exact-model lookup and AgentSession construction; do not
inspect SDK pending queues or rely on session_start to select a missing model. The bridge and
project-bash handlers use public Extension data without resource discovery. Reload recreates the
declared runtime and invalidates prior contexts; failure and close also invalidate it.

The latest diagnostic is a bounded atomic observation in agentDir/bridge-last-diagnostic.json, not
an acceptance or recovery journal. The CLI preserves its invocation HOME, cwd and unrelated
environment. The owned bridge receives an immutable explicit native environment, filtered to finite
identity/presentation variables; SDK options replace the native subprocess environment.

Parent environment changes cannot retarget the account or native executable. The launcher still owns
TMPDIR for application artifacts. Both catalogue and session runtimes use explicit empty memory
stores.

The SDK still composes builtin catalogues and its availability refresh may inspect ambient
credential existence (for example Vertex ADC through fs.access); that metadata is not bridge
execution authority and no credential content is read by that check. Admission verifies the original
registered bridge stream and exact selected model, while owned authentication/request guards refuse
foreign dispatch.

Do not require every ambient builtin to disappear from the SDK availability snapshot.

### Runtime and response policy

Project execution facts are provider independent. `ContainerScope` projects its admitted mount
operands into a readonly description, separate from its host-side `workspaceRoot`. The role adapter
and Pi session capture that value through their existing operation wrappers; session read-only
admission can narrow project access.

Public tool definitions describe actual shell/project coordinates, protected paths, disposable
scratch and whether a readonly input mount was supplied. A mount is not a descriptor or verification
result. Unknown operations retain generic relative-project guidance. Native connection cwd, sandbox
permissions and the formatter contract remain separate.

The root-owned Claude response policy lives in `src/pi/claude-output-policy.ts`. Provider catalogue
and actual selected runtime registration use the same bounded model projection. The final owned
launch sets `CLAUDE_CODE_MAX_OUTPUT_TOKENS` from that owner's exact runtime limit; isolated
summaries keep the same owner. This overrides only the response-policy field, not credentials, cwd,
executable or argv.

Response-policy observation checks actual individual root assistant and streamed `message_delta`
output counts against the original owner limit. Repeated provisional observations are not summed.
Native terminal `modelUsage.maxOutputTokens` reports a model default/capacity, and `outputTokens` is
a multi-turn aggregate; neither represents the effective per-response allowance.

Keep these diagnostics without treating them as policy violations. Missing response counts provide
no enforcement proof. The [Native environment reference](https://code.claude.com/docs/en/env-vars)
describes the setting for most requests; controlled propagation is not proof of every native
exception. Qualify actual selected runtime behavior separately.

### Result schemas and references

Governed role output schemas keep an object root with visible protocol properties. The selected
Native tool-input path rejects top-level `oneOf`, `allOf` and `anyOf`; support for nested unions
does not establish root-union compatibility.

Supported planning adjudication uses the existing `if`/`then` vocabulary: require boolean
`planAccepted`, require the constrained plan only on acceptance, and preserve the captured
criteria-decision condition inside that accepting branch. A decline may omit its plan; a supplied
plan still follows its original structural contract. This is one shared complete schema, not a
relaxed Native projection.

Strict host semantics and original-source checks remain separate. Schema maintenance must exercise
acceptance, refusal, owner-decision exceptions and held-source/criteria identities through the SDK
boundary; controlled transport does not qualify the actual provider.

Fresh adjudication feedback captures canonical original subjects before asynchronous execution and
wire presentation. The adapter and host share the disposition-evidence predicate; local closure
additionally uses `dispositionAccountingState` from `workflow/protocol.ts`. The host supplies
authenticated repair/diagnosis flags.

Missing proof remains unknown in fresh feedback, which rejects an implementation assignment only
when the original subject and decision already establish terminal local accounting. Equivalence
propagation, source currentness and stronger effect prerequisites remain host responsibilities. The
same original SDK query can correct a contradictory assignment before receiving a provisional
receipt.

This changes no historical syntax, source recipe or stored outcome; absent standalone subjects do
not create a precheck.

Fresh adjudication's optional `decisionReferences.version1` binds the same detached known/synthetic
identity sets to structural guidance and final strict decoding. Use compact enums and one item-level
conditional, preserving the provider-compatible object root and both original context guards.

A resolved host diagnosis cannot become an ordinary equivalence target; a model finding named
`producer-integrity` remains ordinary. Historical inputs without this declaration keep their old
schema/parser behavior. This does not replace original diagnostic receipt availability, semantic
judgment or the Controller's complete chain/cycle/source checks.

New findings remain independently accountable; a terminal projection alias requires its own
original-source proof rather than equal text.

The advisory `historicalPlanningOperands` model projection may share repeated historical census IDs
through `censusEncoding: {version: 1, indexBase: 0, occurrenceIdDictionary: [...]}`. Each producer's
initial view then uses `occurrenceIndexes`, `findingBodySuppliedIndexes` and
`findingBodyOmittedIndexes`: ordered, explicit zero-based dictionary positions, including any
repeated positions.

An absent encoding declaration retains literal `*Ids` vectors. The encoding may also include
`sourceSets`; a view's zero-based `sourceSetIndex` then selects its exact complete ordered source
array. Share only JSON-exact arrays, preserving every source field, order, duplicate and empty
array. Without `sourceSets`, views retain literal `sources`.

Check the complete canonical prompt against the role's captured limit before sharing. New roles
default to 4 MiB. Older records without a captured selection retain 2 MiB. Check the final rendered
prompt against the same limit. See [role framing](../src/workflow/role-framing.ts) and
[execution limits](../docs/limits.md).

Source sharing must reduce the complete ID-only representation. The selected encoding must also
reduce the canonical representation. Preserve canonical history readers, original witnesses, stored
`inputScope` receipts, claim and decision domains, plans, sources and byte identities.

This is neither semantic deduplication nor a copied current census, and supplies no inferred
members, receipt, comprehension or authority. There is no production decoder or new storage; the
Native consumer receives the explicit representation guidance. Model-free roundtrip and
complete-request estimates qualify lossless representation only, not actual Native tokenization,
context fit or judgment. Usage-aware request guards and the full selected output reserve remain in
force.

### Derivative and upstream compatibility

The current derivative adds fixed launch policy, scoped native ownership and cleanup, admitted
tools, bounded summaries, typed terminal validation, text ownership and finite schema metadata.
Fresh governed Claude roles additionally bind the public SDK JSON-schema channel to an original
launch intent.

Original SDK argument deltas, completed formatter/carrier/result and separate native-settlement
evidence supply a typed persisted source; the strict role parser remains authoritative. Ordinary
chat, isolated summaries and standalone initialization do not inherit that role-only formatter.
Controller launch records retain the original dispatch intent/checkpoint independently from the
final selected checkpoint.

Malformed producer material remains a held evidence problem while original reservations and
confirmed resources settle. Controller harvesting verifies selected-source provenance before
excluding a transport representation.

Settled formatter accounting profile 7 additionally composes the separate terminated owning-stream
reader with the zero-finding prefix grammar: only the outer object delimiter is missing, all
received role-domain values are closed and no findings member exists at any depth. This applies on
explicit restoration of an aborted unusable null-final formatter after its source and resources
settle.

The old complete-call reader stays strict; original raw, failed producer and diagnostic remain. Old
formatter 4/5 cache receipts require exact-source reharvest; legacy evidence views reconstruct only
known cache-only version transitions, while current semantic receipts exclude only that derived
cache. Text-carrier profile 6 is unchanged.

An exact compact text copy in the same terminal SDK result can alias the accepted strict value,
while raw trace views, earlier attempts and already accounted claims remain retained. Selected
invalid envelopes use literal supplemental accounting rather than losing nested findings to flat
final collection; explicit recovery revalidates older extraction receipts.

Complete strict role roots use their existing role/byte bounds, including distinct terminal text.
Older keyed partial records retain exact source/location correspondence while only missing positions
are supplemented. See its [current changes](../third_party/pi-claude-bridge/README.md) and
[build instructions](../third_party/pi-claude-bridge/BUILD.md).

Assess an unchanged upstream bridge against these actual boundaries before adding or retaining a
patch. A worker alternative must account for command/event/tool forwarding, live Pi session/UI
coordination, callback reconciliation and process recovery. A launcher can constrain startup, but
distinguishing a successful typed result from text and clean EOF requires a consumer that sees the
result protocol. Count the full maintenance cost, not only visible patch lines.

### Native account and initialization evidence

The selected native account route uses one metadata assertion for setup and synchronous birth
checks. Run it before the SDK host invokes its process-capable callback for every provider and
summary. A sealed preflight refusal records no birth; attempted callback counts and all returned
launch settlements still govern cleanup. Credential contents and inode identity are not frozen
across native account refresh.

The native callback retains the original metadata error. The existing compaction hook cancels failed
summaries to prevent unsafe native fallback; Pi can report a generic compaction-cancelled error.
Check the callback error, absent new birth and settled ownership rather than requiring that outer
message to preserve the metadata reason.

Native tool request streaming is not permission evidence. Keep provider execution behind the exact
captured SDK MCP invocation, including its tool-use identity, role name and arguments; native policy
may refuse or rewrite a streamed request. Retain per-query pending admission across Pi stream resets
and return approved serial results without waiting for later calls.

Default SDK permission callbacks are finite role admissions, never persistent rules or general
bypass. Permission-denied/terminal paths must demonstrate zero unapproved controller mutation
through the original Pi plus SDK/MCP transport, including source/policy changes and owner closure.
Native policy hooks retain their documented host-side limits.

Exact native INIT observation is the selected witness, not a requirement for every future adapter.
The current derivative is a selected baseline, not a proven global minimum. On upgrades, inspect
actual query births, tool/terminal/callback ownership and native cleanup with the selected SDK.
Public upstream facilities are preferred when they are shipped and sufficient. Past controls cannot
qualify a different version or live account.

## Planning decisions and retained inputs

Planning adjudication captures `context.decisionCarry:{version:1}` in the original role input and
launch metadata. Its formatter uses
`decisions[].implementationCarry:{baselineVersion,requirementIds}`. The same decision's exact
`occurrenceId` and independent `reason` define that explicit carry member and its mapping rationale.
Every pending equivalent needs its own declaration.

A carry remains prospective; it cannot coexist with repaired/diagnosed resolution or replace origin,
requirement, chain, current-plan and later independent repair checks.

The shared parser requires the captured grammar and excludes top-level carry arrays in this format.
Historical absence preserves the original singleton/group grammar and rejects the new nested key.
Canonical expansion retains explicit members, overlap checks and the combined limits of 1,024 members and
128 KiB after expansion without rewriting the wire output.

Original checkpoint, diagnostic, strategy and material readers use the producer's capture; malformed
capture is unavailable rather than legacy. Raw claim collection continues and retains a completeness
hold when that capture cannot be read. No automatic equivalence propagation, retry or new authority
store is introduced.

### Disposition history

Fresh planning J captures `dispositionHistoryInput:{version:1,id}` before bundle construction.
`context.dispositions` contains canonical latest records; `obligationStates` retains relevant stored
obligation data plus actual current pending membership.

The only omission is a row outside received-finding/latest-decision/pending domains whose state is
explicitly resolved and whose kind is diagnostic or raw-findings-incomplete. Unknown kinds/states
and other evidence remain present. The complete original table is retained. `dispositionHistory`
binds work/epoch/role, nonce, artifact path, size and SHA256.

Its array digest covers the exact ordered model-input record projection (including decoded `data`),
not SQLite raw serialization. The original store and Native histories remain unchanged. Other
procedure operands remain inline.

The private UTF-8 artifact has a header, an ID-sorted locator index and numbered per-record text
chunks; chronological ordinals and record digests permit exact reconstruction. Code points are not
split, and escaped chunk lines fit the existing native read limit even for long reason strings. Only
the constant-size manifest is eager.

The trusted role passes the same manifest into Pi session admission; file content is checked on
admission and every read, including canonical aliases. Evidence observations are distinct from
project-source and ordinary tool-output artifacts. The shared read-range verifier accepts only
actual successful, untruncated native rendering; a full internally read buffer does not certify
omitted chunks.

Read facts are retained in the original session and role output with `boundary:host-rendered`. They
precede tool-result return and confer no closure authority; observer/abort/transport failure may
still prevent Native delivery. A later mandatory-read consumer must also join the original
successful result/carrier rather than treating these observations as receipt or comprehension.

The first artifact profile refuses histories over 1 MiB before Native admission. It requires the
complete history in memory.

Planning-J prompt serialization may share exact JSON-identical finding bodies through
`context.findingBodyEncoding:{version:1,meaning,bodies}`. Each `occurrence.data.findingBodyIndex`
selects a zero-based inline body. Choose this representation only when its full context, including
guidance, is smaller.

Before sharing, count criteria, source metadata and supplied source text in the full prompt. Keep
all occurrence IDs, their order, metadata and bodies. Equal serialized bytes alone cannot establish
semantic equivalence, validity, closure or carry. Canonical `InputBundle` values, stored findings,
schemas and input-scope receipts remain literal.

### Findings and metadata

Fresh planning adjudication defaults to captured `findingBodyInput:{version:5}`: every supplied
current finding body stays directly beside its occurrence identity in `data.finding`. This
literal-only presentation adds no dictionary or output grammar. Reject a finding-body encoding under
version 5; body/value-reference-shaped literal data remains opaque.

Preserve explicit supported older declarations and their exact encoder/decoder, input digests and
field footprints. Fresh review adjudication selects the separate literal-only body version 6, with
the same capture/bound/opaque-data guarantees; explicit older review body 3 keeps its sharing recipe.
P/C keep body version 4.

Finding-body reconstruction has a separate
[2 MiB context limit](../src/workflow/finding-body-presentation.ts).
Check current decisions, sources and carry independently. Historical planner and challenger
receipts cannot establish what the current adjudicator can see.

Fresh ordinary planning J pairs literal body 5 with `metadataIdentityInput:{version:4}`. Current UUID
identities remain directly attached to their rows without a metadata dictionary. The version 4
footprint uses the frozen planning 1 positions and binds its declaration through the existing
prepare/dispatch/settlement/history guards. Preserve explicit supported metadata 1 opt-ins and
subjectActions 1 with metadata 3.

P/C metadata 1 and the planning default remain unchanged. Fresh keyed review selects subjectActions 2
with literal current identities and no metadata declaration or dictionary. Its domain-marked
footprint reuses the existing owned metadata positions and hash capture; the subject footprint binds
complete normalized rows. Declaration, source and response hashes remain checked across waits and
cold reconstruction.

Older codecs 1, 2 and 3 retain their exact byte meanings. Literal 4 rejects encoded identities and leaves
ref-shaped semantic values opaque; historical provenance/plan/requirement formats retain their
separate recipes. This improves direct access, not a claim that the model interpreted evidence
correctly.

Its system guidance also projects the existing captured action domains as full literal occurrence
IDs and counts, so producers can use the mechanically computed membership without reconstructing an
index census. The strict version 3 reference payload, output schema and per-member semantic/source
accounting remain unchanged.

Positive confirmations and resolved observations belong in summary or current decision rationale;
genuine new defects and materially new contrary evidence remain reportable findings, and every
received claim remains accountable.

Historical initial-input readers restore the declared representation before interpreting body
visibility. They still attest the original encoded input text, native intent and checkpoint bytes.
Declared mixed forms, duplicate/unused definitions and invalid indexes refuse. The 2 MiB
expanded-context bound is checked before repeated bodies are materialized.

Undeclared historical input keeps its original meaning, including unknown metadata. Malformed
optional finding fields remain exact JSON data, not newly validated valid findings. Sharing does not
prove service token fit or learned comprehension.

### Decision references and repair scope

Fresh planning/review adjudication captures `decisionReferences.version:3` with
occurrence/synthetic-diagnosis ID vectors, explicit pending/blocking ordinary positions and
immutable retention choices. Conditional native schema and strict decoding exclude
`resolution:repaired` for synthetic subjects, including when current diagnosis eligibility is empty.

The original detached domain is retained in launch metadata before async preparation and checked
against the original input on entry; stored role/material/diagnosis/plan/verification readers use
that capture. Original version 1/version 2 receivers and absent declarations retain their captured
grammar.

The host independently rejects newly submitted synthetic code repairs for every wire version before
disposition writes, using collector or applied-diagnosis provenance rather than a requirement label.
Historical rows are not resubmitted or rewritten. These domains remain reference/safety sets, not an
instruction to reissue settled diagnoses; new eligible diagnoses still assess all bound material
siblings.

Fresh planning adjudication also captures `planningRepair.version:1` from authenticated original
proposal observations. Schema and strict parsing share exact ordinary occurrence/proposal-hash pairs
and admit `repair:{kind:"plan",proposalHash}` only with upheld/repaired, nonempty witnesses and no
implementation/diagnosis action.

This is a proposed plan-artifact remedy, not an SDK receipt of adoption or proof of semantic
sufficiency. Controller accounting keeps it pending until the exact changed valid plan is adopted
atomically; retained receipts and original Native sources are checked at their use boundaries. Older
absent captures retain their original repair meaning.

## Native execution and evidence

The maintained bridge also accepts a distinct explicit version 2 `assistant-json/v1` producer intent
through the existing normal SDK response path. It freezes the same complete schema, role/owner and
native-turn bound, omits outputFormat/internal formatter capability, and retains the shared original
observer and confirmed settlement.

The prospective text source binds exact wire user text, while version 1 canonical-input digests
remain unchanged. The Pi admission boundary rechecks one fresh text-only user input in both model
context and retained journal before and after checkpoint awaits; ordinary tool-result continuation
does not create another user request. Source and strict role acceptance remain root-owned.

Fresh planning-family roles and review adjudication with reviewResolutionInput version 3 and literal
subjectActionsInput version 2 select the fixed version 3 submission tool. Other declared
review-resolution receivers select assistant-json version 2. Remaining governed factories use
formatter version 1. Explicit support for another text-role entry is not by itself qualified live
usability or context fit.

Native governed assembly and execution use one `nativeRoleFraming` recipe beside canonical role
framing. It returns an original complete frozen intent with the same schema object used by its
framing. Formatter-v1 preserves original serialization and canonical InputBundle hash; explicit
assistant-json hashes the exact final rendered user wire after presentation codecs.

The Controller's preallocation/publication checks and actual adapter select the same recipe.
Historical source readers use the captured request/carrier and original checkpoint rather than the
current factory default. The fresh factory uses the captured role, stage and profile; historical
requests retain the original carrier.

This is an unreleased integration candidate, with current qualification limits in
docs/capabilities.md.

Hosted structured roles request `CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT=1` in the original query's private
child environment. The `claude_code` preset and complete projected Pi role instructions remain; this
is neither a custom prompt nor `CLAUDE_CODE_SIMPLE`/bare mode. Ordinary hosted dialogue and summary
queries retain their existing preset selection.

Preserve Native organization policy, issuer validation, settings sources, default permission mode,
exact tool admission, account/executable ownership and the full response/context policy. The
[Native environment reference](https://code.claude.com/docs/en/env-vars) describes shorter preset
selection; propagation does not prove equal policy text, token savings or complete workflow fit on a
particular runtime.

Hosted Native retry and rate-limit activity uses the existing provider observer and admitted Native
lifecycle. A session-local callback binds to its first root Native initialization and session ID,
remaining active across Pi tool turns until a newer Native query starts. Foreign-session and stale
callbacks cannot update or clear it; the matching terminal SDK result, query settlement or disposal
seals it.

Rate-window recovery clears only its matching rejection and cannot erase a current retry. Original
observer receivers, awaited failures and structured source collection retain their existing
behavior. Optional display delivery failures do not replace provider results.

Only bounded scalar retry/rejected-limit reports reach the current full-identity RUNNING handle and
existing interaction/UI refresh; raw prompt, error and thinking content is excluded from this
display path. Both ordinary and governed views read that same handle, with cancellation, uncertainty
and settlement retaining priority. These ephemeral facts establish neither availability, failure nor
completion.

### Capture and recover original material

Governed Native evidence capture retains every SDK envelope literally, with one original sequence
and full query-settlement count/digest. Its finite raw-message admission budgets are 8 MiB for
normal evidence and 4 MiB separately for same-session scalar `system/thinking_tokens` notifications,
with a 2 MiB maximum per event.

Only the pinned SDK scalar fields and optional bounded `user_message_uuid` qualify after root
initialization; unknown fields, retractions, malformed counters and foreign/pre-initialization
events remain in the normal budget. Neither class spills into the other.

On the first aggregate overrun, one supported event of at most 2 MiB is retained literally in its
original sequence before a capture-limit error stops the awaited Native consumer. A stopped capture
cannot select a final role result. One additional original cleanup/control receipt of at most 2 MiB
is retained before validation, so malformed present control never appears absent.

It must match the original request/session and exact observed SDK count/digest to supply cleanup
evidence; invalid control refuses and cannot be replaced. It grants no role success. Thus retained
SDK payload is bounded by 14 MiB, with at most 2 MiB separate cleanup overhead. Events larger than 2
MiB and source write failures remain unavailable cases.

Serialized Pi checkpoint reading retains its independent 32 MiB bound; the raw-message budgets do
not promise that every possible history will fit it. An overrun remains unavailable evidence and
cannot recover or promote an earlier incomplete query.

Current mixed-verification SYSTEM guidance distinguishes a source-qualified BASE defect assignment
from an original before-first-edit execution duty. Availability of a supported strategy kind and a
BASE `assign-to-plan` action do not themselves impose before-first-edit execution.

Actual owner-required or originally accepted before-edit duties remain binding; missing original
baseline observations cannot be fabricated retrospectively. This wording changes neither the
captured schema nor host acceptance rules, and controlled delivery tests do not establish
learned-model adherence.

Once the original structured source observer is entered, it retains its original pre-callback clone
before invoking the prior public observer or checking the execution seal. The original writer
remains bound to its collector, intent and session manager until owned observations join; retention
grants no new action authority.

Original downstream callback receivers, errors and action guards still apply, and display facts
publish only after required observation succeeds. Cancellation before source-observer entry,
unsupported oversized events and storage failure do not acquire a lossless-capture guarantee.

Complete rejected formatter calls with unsupported public allegations use material-assessment
recipe 2. It binds the exact original settled call and error tool result, retains the full public
bytes, and adds a pending independent producer diagnosis. Literal strings remain opaque and the
rejected call never becomes selected protocol.

Formatter accounting 10 appends this diagnosis with a distinct key when restoring prior plain
receipts. Exact referenced row and occurrence hashes preserve previously accounted literal claims in
source order without recollection; existing outputs and charges stay unchanged. The existing
adjudicator must account for the diagnosis and all other received findings before adoption. Source
loss and unproved/incomplete calls remain held.

### Verification guidance

Prospective verification guidance distinguishes check-input encoding from observed-value
representation. The host compares decoded strings exactly; it does not add or remove a JSON layer. A
producer that emits an empty string needs an empty expected value, while an intentionally serialized
observed string must retain that actual serialization.

BASE subject-observation duties require successful concrete observations on the immutable BASE,
rather than passing a candidate-correctness oracle on a known-defective subject. These are
schema-description and SYSTEM/command-contract explanations; descriptor construction, comparison,
acceptance and historical captured-source validation remain unchanged. Learned semantic correctness
still requires actual checks and independent judgment.

New implementation and repair roles receive a Node reporting example built from the existing check
contract's input paths. The example iterates the runtime case descriptor and assertion roster. Task
code implements the actual decoder, consumer observations and exact-ID assertion checks. The
existing real-engine consumer fixture executes the displayed example with healthy and adverse
inputs.

It is authoring guidance and does not introduce another runner, output format or evidence source.

Fresh planning uses grammar 3 for explicit BASE-only `baselineExpectedFailures`: default all true, or
one exact nonempty declared false-assertion subset with every other state true. Command exit zero,
complete cases, original before-edit execution and independent review remain required. Candidate
checks reject this mode and remain all-true.

Historical grammar 1/2 captures keep their original schemas and defaults; parse and replay them with
the original captured grammar. A declaration is not evidence of a successful observation or model
adherence.

## Check output recovery

Check execution, recovery and result explanations use one output-contract diagnosis and one
required-check selection. Separate structural validity from observed assertion truth. Derive repair
input from immutable current selected receipts rather than a transient diagnostic hold.

Source availability and the readable cause come from the same receipt proof; validate them before
author preparation and retain the existing source guards through dispatch. Reuse the normal
repair/check path, preserve old receipt interpretation, and hold unknown source proof rather than
dispatch a cause-less repair.

A zero-exit, parsed check output with missing or extra assertion IDs or unbound case inputs is
unavailable evidence, even when its assertions are true. Keep producer-output defects separate from
actual failed observations. Explicit same-work repair receives the cause from the latest matching
current check receipt, including retained unamended check duties.

Releasing a diagnostic scheduling hold does not discard that cause. Validate its original source
before allocating repair and recheck it after waits; unavailable source proof holds the repair. A
newer selected result supersedes the old repair target without rewriting its history. This adds no
automatic retry or passing evidence.
