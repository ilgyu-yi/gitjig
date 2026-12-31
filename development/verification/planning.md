# Planning, verification and independent review

Start with the consumer of the affected plan or evidence. For historical data, exercise the reader
of the original record and the next decision that relies on it.

Check [the feedback plan](../verification.md) and
[shared fixture inputs](../verification.md#shared-fixture-inputs). Run the commands from the
repository root. Build first for direct tests that import compiled output.

- [Output, repair and evidence](#output-repair-and-evidence)
  - [Large source trees](#large-source-trees)
- [Producer failures and check output](#producer-failures-and-check-output)
- [Plan, challenge and review](#plan-challenge-and-review)
- [Rules and retained decisions](#rules-and-retained-decisions)
- [Findings and dispositions](#findings-and-dispositions)
- [Before-edit evidence and scope](#before-edit-evidence-and-scope)
- [Physical scope and runtime checks](#physical-scope-and-runtime-checks)
- [Resume a plan or diagnosis](#resume-a-plan-or-diagnosis)
- [Response grammar and historical expectations](#response-grammar-and-historical-expectations)
- [Source fit and disposition proof](#source-fit-and-disposition-proof)

## Output, repair and evidence

### Role outputs and corrective steering

```sh
npm run build
node --test \
  tests/workflow/adapter.test.mjs \
  tests/controller/producer-raw-ambiguity.test.mjs \
  tests/controller/producer-diagnosis.test.mjs \
  tests/controller/steered-failed-wait.test.mjs \
  tests/cli/change-next-action.test.mjs
```

Check that the same SDK role can correct a source range. Ambiguous output must preserve the
original producer's obligations. After a steering response is consumed, verify the recorded WAIT
and recover from the CLI. These cases use controlled providers and run without an engine.

### Repair in an execution environment

After building, run `node --test tests/workflow/dogfood-repair-runtime.test.mjs` with the
[shared fixture inputs](../verification.md#shared-fixture-inputs). The test allows 90 seconds.

The controlled planner corrects a claim about the end of a file. The author installs the rebuilt
guidance module. Check the captured candidate, independent review and CLI result after restart.
The test retains the original project and its evidence. The scripted judgments establish only the
behavior of this local fixture.

### Guidance from an installed CLI

`node --test tests/installation/dogfood-guidance.test.mjs`

Supply an explicit prepared offline `npm_config_cache`. A [fresh private installation](../verification.md#private-source-installation-deadlines)
provides the command, argument parser and change guidance. The test prepares and cancels work,
checks a refused capture and inspects the result on a cold start. It retains the private payload
and command results.

### Source delivery and delegated stops

```sh
npm run build
node --test --test-concurrency=1 \
  tests/controller/source-delivery.test.mjs \
  tests/controller/goal-endpoint-contract.test.mjs \
  tests/controller/large-manifest-wait.test.mjs \
  tests/controller/direct-assignment-stops.test.mjs \
  tests/controller/nested-direct-assignment-stops.test.mjs \
  tests/ui/recorded-delegated-result-pty.test.mjs
```

When metadata and source text exceed the initial prompt, verify that `sourcePromptInput` version 1
preserves all required ranges and their evidence identities. The role must read deferred ranges
through the native tools. An older record uses its original format and 2 MiB limit. Metadata that
cannot fit, or mandatory source the role cannot read, must stop dispatch before reservation.

Also check the minimum software completion requirements and unpublished results without a WAIT.
Recover nested assignments on the original work and inspect the terminal before and after restart.
These cases use controlled providers. The terminal needs Python. The feedback groups are unit,
workflow adapter, assignment result and UI.

### Selected reviews and baseline reuse

```sh
npm run build
node --test --test-concurrency=1 \
  tests/controller/selected-review-evidence.test.mjs \
  tests/workflow/source-read-observations.test.mjs \
  tests/controller/deferred-source-context.test.mjs \
  tests/controller/retained-baseline-reuse.test.mjs \
  tests/controller/historical-baseline-read-boundary.test.mjs
```

Use these checks to trace the selected review, read source beyond the diagnostic limit and reject
an incomplete mandatory context before allocating a role. They use controlled local producers.
The unit and workflow adapter groups include all five files.

For a retained BASE observation, match the original check, its expected inputs and the independent
decision. One synchronous validation may use the same manifest for the check target, expected
inputs and case descriptor. A new validation must notice a changed manifest even if its version
ID stays the same. Reopen the work to verify that the original witness is still required.

### Large source trees

Run `node --test tests/controller/planning-calibration.test.mjs` for the routine checks on output
paths, cancellation, edit operations and the check environment. These run in the unit group.

For a full measurement, prepare a private copy of the source with its locked dependencies. It
must contain more than 20,000 files and fit the 512 MiB capture limit with the generated files.
Set `source_copy` to its canonical absolute path. Create a separate private output directory
outside the checkout and source tree. Each case retains the copied source, run data and native
history there.

```sh
npm run build
output_dir=$(mktemp -d)
GITJIG_SOURCE_RICH_CALIBRATION_SOURCE="$source_copy" \
GITJIG_SOURCE_RICH_CALIBRATION_ROOT="$(cd "$output_dir" && pwd -P)" \
GITJIG_SOURCE_RICH_CALIBRATION=1 \
  node --test tests/controller/source-rich-planning-calibration.test.mjs
```

By default both cases run in sequence. Set `GITJIG_SOURCE_RICH_CALIBRATION_MODE` to `healthy`
or `missing-range` for one case. Allow 15 minutes per case and one additional minute for the
shared inventory. A healthy planner must read all 343 ranges. With one range missing, its output
must be unusable. Both cases must preserve the original BASE observation and account for spending.

Require a successful test exit and the combined receipt. Each case has its own diagnostic files.
This measures planning with profile 14 under a controlled model and execution scope. It ends before
acceptance of a new plan. Installed delivery, real engines and live providers have separate checks.

## Producer failures and check output

Original pending planning feedback after build uses
`tests/workflow/planning-pending-accounting.test.mjs` and the fresh planning SDK cases in
`tests/workflow/adapter.test.mjs`. The controlled Native cases in
`tests/workflow/adapter-native-format.test.mjs` cover same-query pending-diagnosis correction and
the Controller post-harvest receiver census.

These checks preserve partial judgments, historical parsing, exact identities and newly received
duties; a corrected receipt does not establish adoption, a real provider run or engine
qualification.

Planning output compatibility feedback after build uses
`tests/workflow/planning-verification-domain.test.mjs`,
`tests/workflow/planning-domain-input.test.mjs`, `tests/workflow/native-text-source.test.mjs`,
`tests/workflow/adapter-native-format.test.mjs` and
`tests/controller/mixed-verification-gates.test.mjs`.

Profile 8 advertises the host's existing nonempty plan requirement/review minima while retaining
literal profiles 1–7, exact current-domain restoration and the incomplete planner route. Fresh Native
planning P/C/J uses the shared fixed submission tool; explicit formatter requests and retained
original carriers remain separate controls.

The `complete planner`, `structural plan feedback` and `same-work Controller adopts the corrected`
Native-format controls cover rejected and corrected submissions within one original query, complete
proposals with blocking candidate findings, genuinely incomplete strategy accounting, and continued
formatter/text planner handoff with original raw output retained.

Shared membership checks do not certify semantic coverage or alter historical planner decoding.
Controlled source and SDK checks do not establish learned-model reliability or a successful
installed task.

Missing-declaration diagnostics in the same domain controls distinguish an omitted
verificationRequirements list from a forbidden canonical alias, preserve literal 6–8 fence behavior
and never infer declarations from strategy references.

Check-output recovery feedback after build uses `tests/controller/check-output-diagnosis.test.mjs`,
`tests/controller/check-output-recovery.test.mjs`, `tests/workflow/verification-cases.test.mjs` and
`tests/ui/change-result.test.mjs`.

Controlled physical scopes and model judgments exercise the real Controller/Pi path: released
diagnostic holds retain the selected repair cause, newer results do not revive old targets, and
missing source proof or drift refuses before charged repair dispatch. Include retained unamended
duties, exact historical receipt preservation, material/nonzero classification and English/Korean
unavailable explanations.

These controls do not establish actual engine execution, learned-model convergence or installed
delivery. The same Controller lane covers malformed/nonzero rejected reports, retained old retry
checkpoints, current charged-role guidance/prerequisites, exact invocation/parser/comparison drift
and timeout/cancellation/output-limit/setup-error exclusions.

A finite client result admits diagnosis only, never a presumed checker defect or target-command
start.

Planned-source availability feedback after build uses
`tests/controller/check-output-recovery.test.mjs`, `tests/controller/source-fit-capture.test.mjs`,
`tests/controller/role-input-budget.test.mjs` and `tests/workflow/source-scope.test.mjs`.

Controlled original Controller/Pi paths cover creating an accepted new checker, uncharged
frozen-target oracle refusal followed by ordinary repair, prospective source-fit, strict consumers
at a repair checkpoint, explicit receiver paths and captured-source loss. Full existing
mandatory-source packing and historical source-scope controls remain required.

These checks do not establish real engine/model convergence or a new installed qualification.

Recorded check-production feedback after build uses `tests/controller/change-result.test.mjs`,
`tests/controller/recorded-result-summary.test.mjs`, `tests/ui/change-result.test.mjs` and
`tests/pi/conversation-result-sdk.test.mjs`. Original selected synthetic receipts distinguish
command completion, report parser outcome and unavailable verdict without changing repair
eligibility or reading raw stderr.

The public SDK/MCP projection retains those captured facts through oversized result lowering;
immutable detail and historical absence remain intact. These controls do not establish checker
source causality, actual engine execution or learned-model convergence.

Repeated manifest-scope recovery after build uses `tests/controller/scope-repeat.test.mjs` and
`tests/controller/check-output-recovery.test.mjs`. Preserve the original same-drive stop after an
ineffective repair.

Exercise public held-input explanation and explicit same-work continuation to a new
repair/candidate/check, immutable failed scope evidence and spent allowance, and pre-author/capacity
drift refusal before model dispatch. Typed negative controls cover missing, stale, resolved,
unrelated and satisfied scope proof.

The physical engine and model judgments are controlled; these checks do not establish a new
installed or learned-model qualification.

Local governed request-count diagnostics after build use the `finite per-role provider cap` /
`provider or quoted host-looking error` controls in `tests/workflow/adapter.test.mjs`, the
`owned role request limit` actual Controller/publication/EN-KO consumer in
`tests/controller/check-output-recovery.test.mjs`, and existing
change-result/task/presentation/context/provider controls.

Verify exact admitted count and no extra request, original primary/tuple/bounds/cleanup
correspondence, absent/malformed/counter drift refusal, canonical coordinator delivery and
allocation-free localized reads. These controlled models do not qualify a live provider, current
installed delivery or the reason a historical role used its limit.

## Plan, challenge and review

Review resolution feedback after build uses `tests/workflow/review-resolution.test.mjs` and
`tests/controller/review-resolution.test.mjs`. They cover explicit pending versus repaired syntax,
frozen undeclared schema/prompt hashes, diagnosis and keyed-action composition, and retention of 74
independent duties.

The explicit-runtime `tests/controller/source-qualified-carry-runtime.test.mjs` additionally
exercises normal review declaration capture, post-await drift refusal, pending output storage and
historical reread, and repaired closure with actual Docker checks. Its model outputs are controlled
fixtures and do not qualify live model adherence.

Profile 7 current-plan input feedback also uses `tests/workflow/planning-domain-input.test.mjs` after
build. Verify actual role framing, ordered canonical reconstruction, capability-only labels,
conditional root meaning, current-plan and source/profile/root capture drift, and free finding
identities versus closed verification references.

The public Controller/owned SDK and historical planning-prefix cases must preserve exact
wire/canonical distinction and original 1–6 receivers. These controls do not establish learned model
convergence or accept a closed failed work.

Planning verification-domain feedback after build uses
`tests/workflow/planning-verification-domain.test.mjs`,
`tests/controller/mixed-verification-gates.test.mjs` and
`tests/controller/planning-prefix.test.mjs`.

Cover grammar 6 wire/canonical decoding and bound approvals, literal 1–5 compatibility, genuine BASE
duties, preservation of operating owner intent without fabricated strategies, exact case/check
reference diagnostics and bounded omission metadata. Public Controller tests retain original raw
output, independent handoff and refusal of diagnostic drift at capacity/capture boundaries.

These controlled producers do not establish learned model convergence or installed end-to-end
completion.

Planning-prefix feedback uses `tests/controller/planning-prefix.test.mjs` for actual Controller
capture, SDK framing and retained-history reads with controlled execution scopes. Captured-candidate
cases seed a real frozen snapshot before original P/C execution; they verify source-specific
BASE/candidate identities, selected effective manifests, unchanged candidate and findings,
suffix-only charging, replacement invalidation and version-record drift across proof and fresh
judgment.

Seeded candidate state and controlled judgments do not establish live Original eligibility, Native
context fit or whole-work completion.

Plan-subject remediation feedback after build uses `tests/workflow/planning-repair.test.mjs` and the
plan-subject cases in `tests/controller/planning-prefix.test.mjs`. Check schema/strict-decoder
agreement, original source capture, real plan adoption without invented code evidence, pending
remedy retention on adoption failure, unchanged-plan and code-duty refusal, cold source
authentication and missing/changed/duplicate adoption-witness refusal.

The captured plan-repair case in `tests/workflow/adapter-native-format.test.mjs` additionally
exercises actual SDK/MCP validation feedback, original source 3 selection and joined query settlement
with a controlled Native producer. Controlled scopes and judgments establish this boundary only;
qualify installed delivery and live convergence separately.

## Rules and retained decisions

Criteria-sharing feedback after build uses `tests/workflow/criteria-text.test.mjs`,
`tests/controller/criteria-sharing.test.mjs` and `tests/controller/criteria-sharing-sdk.test.mjs`.
These check exact prior-text reconstruction and actual Controller/SDK request framing with a
controlled provider; they do not qualify native model judgment.

The separate `tests/controller/criteria-refresh-runtime.test.mjs` exercises independent adoption and
recovery with scripted judgments and actual Docker. Supply the explicit private Docker profile and a
canonical `GITJIG_RUNTIME_FIXTURE_ROOT` outside this checkout; its copied payload and retained
failures remain outside captured project inputs.

Workflow-criteria operating delivery feedback adds `tests/workflow/criteria-delivery.test.mjs` and
`tests/controller/criteria-delivery.test.mjs`. These preserve exact current/prior definitions,
changed and removed clauses, captured presentation, receiver binding and original source fences. The
planning-prefix cases exercise actual retained producer histories, including changes during artifact
reads and later reuse.

The owned Native adapter cases select exact omitted definitions through MCP and preserve successful
rendered-read ranges for planning, review and implementation roles. These controlled mechanics do
not qualify learned dependency selection, installed behavior or live context fit; reading required
omitted rules can still reach the original context limit.

Adjudication criteria declaration/view version 2 keeps the original version 1 physical carrier and
uses the explicit C0/C2/C4 operating core. The same focused files cover exact canonical
reconstruction, eager changed blocks within deferred sections, unsupported receivers and version
mismatch refusal. Owned Native MCP controls additionally read a deferred C1 definition in both
adjudication stages. Version 1 recipes remain literal and are not reinterpreted through the new
writer.

Typed metadata-identity feedback uses `tests/workflow/metadata-identities.test.mjs`, the
planning-prefix cases and the owned Native adapter. It checks exact field-position roundtrips,
unchanged semantic/unknown literals and output schemas, alias separation, collision fallback,
malformed/unused/mixed references and expansion bounds before materialization.

Controller capture and historical cases distinguish literal wire exposure from reconstructed
metadata and refuse field drift across waits. Scripted producer fixtures independently interpret the
declared typed references; their callbacks receive decoded metadata and retain the separate original
`wireBody`. This is controlled protocol evidence, not learned model selection, actual Native
capacity or whole-work completion.

Disposition-history delivery feedback uses `tests/workflow/disposition-history.test.mjs` and
`tests/pi/input-evidence.test.mjs` for exact chronology, chunking, canonical alias binding and
rendered-range controls.

The owned Controller and SDK consumers in `tests/controller/planning-prefix.test.mjs` and
`tests/workflow/adapter-native-format.test.mjs` cover current-state selection, original role
capture, native MCP reads and before-await receiver capture. These controls do not prove learned
Native selection or unlimited history support.

The separate latest-disposition view keeps complete history in the original artifact while testing
exact partial headers/index lines, literal fallback, captured declaration/view/source drift and
truthful historical exposure. Required old explanations still need bounded owned reads; a smaller
initial frame does not establish complete Native fit.

Historical-plan delivery feedback uses the `historicalPlans` group with a separate 60-second test
budget after build. It covers exact indexed plan reconstruction, version 1 inline definitions and
mappings, conditional version 2 pre-adoption delivery with conservative fallback, original Controller
census/snapshot fences through adoption, and owned Native MCP selection of an old definition/check
alongside disposition evidence.

A request-growth counterexample preserves refusal when all old bodies are read. Controlled Native
transport proves scoped delivery, not learned evidence selection or live service fit. Exact
historical-requirement sharing additionally covers typed inline array references, collision/literal
fallback, pre-materialization expansion bounds and complete original historical-hash reconstruction;
it creates no read artifact or Native-fit guarantee.

Producer-custody delivery adds exact full-record/census binding, known-field-only projection and
unknown-checkpoint/literal fallback controls on the same owned bounded reader; its historical
exposure marker does not certify current readability or comprehension.

New planning delivery 4 and provenance 2 controls must distinguish empty, absent and explicitly
read-bound fields, preserve governing definitions/unknown values, validate exact full-record
reconstruction and ordered census, reject mixed stage/version/maps and preserve truthful partial
INITIAL history. Local byte reduction is not Native qualification.

## Findings and dispositions

Inline finding-body presentation feedback uses the `findingBodyPresentation` group after build. It
covers exact literal sharing, prospective typed value sharing in body version 3, reserved-key
collisions, pre-allocation expansion bounds, absent-format compatibility, historical producer body
censuses and original Native SDK input/checkpoint provenance.

New planning/review adjudicator captures select literal body versions 5/6; explicit body version 3 and
earlier captures retain their original sharing recipes. Canonical bundles and finding records remain
literal. Planning-prefix controls include literal fallback and capacity/settled capture drift; the
explicit selected-review engine fixtures cover both body and metadata fences.

Controlled transport does not prove learned model interpretation or service context fit. Explicit
P/C version 4 additionally uses the `explicit planning body4 public Controller` cases in the owned
SDK fixture: genuine received claims, caller-mutation isolation, original declaration/footprint,
zero-birth coherent removal refusal and exact cold-reopened historical bodies.

Ordinary new P/C captures select version 4 automatically. The no-declaration public planning control
verifies the normal writer, exact input-scope/canonical capture, cold replay and refusal of
explicitly malformed declarations. Compare net rendered frames including dictionary guidance;
overlapping raw repeat counts are not additive savings.

Synthetic diagnosis repair-category feedback uses the `syntheticRepair` group after build, including
`tests/workflow/decision-references.test.mjs`, `tests/controller/producer-diagnosis.test.mjs` and
the owned SDK consumers in `tests/workflow/adapter-native-format.test.mjs`.

These distinguish version 1 literal decoding from version 2 admission, preserve original capture and
raw provenance, and pair host-proven synthetic subjects with ordinary diagnostic-looking labels.
Actual candidate/check/review proof requires the separate explicit engine fixture; model-free
transport is not learned qualification.

Adjudication reference and implementation-action feedback uses the `syntheticRepair` group after
build. Version 3 capture and carry version 2 cases distinguish exact old-row retention from new
verdicts, require every pending ordinary member, and preserve earlier raw grammars. Controller cases
reject row/latest/pending drift before criteria or source-fit effects and recompute retained
equivalences when a target reopens.

Controlled Native SDK cases preserve original capture through schema, formatter and stored rereads;
seeded historical verdicts do not qualify learned judgment or actual repair.

Decision-local planning carry feedback uses `tests/controller/implementation-carry.test.mjs`,
`tests/controller/planning-prefix.test.mjs` and `tests/workflow/role-output-shape.test.mjs`.
`tests/workflow/adapter-native-format.test.mjs` covers the owned SDK boundary with controlled Native
transport, including malformed capture and raw-claim retention.

The `decisionCarryRuntime` group requires the explicit private Docker profile and canonical external
`GITJIG_RUNTIME_FIXTURE_ROOT`; its scripted judgments exercise actual candidate checks and
independent review without a learned model. These checks do not qualify actual Native judgment.

Current action-domain presentation feedback in `tests/workflow/role-output-shape.test.mjs` and the
owned Native adapter covers pending ordinary members, producer diagnostics, conditional material
siblings and exact retention choices without changing command eligibility. A valid corrected final
remains usable after a rejected formatter attempt.

Retained P/C schema compatibility remains a separate current-state check before claiming prefix
reuse.

Source-qualified carry feedback uses `tests/workflow/source-qualified-carry.test.mjs`, the
declaration-fence controls in `tests/controller/planning-prefix.test.mjs`, and the explicit
private-engine `tests/controller/source-qualified-carry-runtime.test.mjs`.

The latter uses public replanning without private role injection and verifies automatic profile
selection, model-selection source drift before judge reservation, unchanged-candidate checks, fresh
review and retained receipt replay; registration or scripted execution alone is not a learned-model
or completed qualification claim.

## Before-edit evidence and scope

Initial inline BASE source qualification uses `tests/controller/initial-base-source.test.mjs`. The
pure controller helper binds a recorded source to the original BASE tuple, immutable manifest and
exact original inline bytes. Callers must separately authenticate the original selected claim and
Native message/checkpoint through the existing custody reader.

Ordered line framing keeps delimiter-looking file content as data; missing framing for other inline
files is unavailable. A legacy absent line count remains absent while verified target bytes supply a
derived count. This component does not alter historical INITIAL projections, enable a new carry
grammar or establish semantic classification, comprehension, repair or accepted-plan standing.

Physical source-scope feedback after build uses `tests/workflow/source-scope.test.mjs`,
`tests/workflow/adapter.test.mjs`, `tests/controller/initial-base-source.test.mjs` and the
source-scope cases in `tests/controller/planning-prefix.test.mjs`.

These cover actual SDK input/read exposure, complete physical scope versus missing code or real
blank lines, legacy interpretation, lossless source custody, normal controller default capture and
declaration drift through preparation, capacity, settlement and history. Controlled SDK output does
not qualify a learned model or the original retained work's new planning result.

Semantic cache-independence feedback uses the `semantic receipt` cases in
`tests/workflow/adapter-native-format.test.mjs` after build. These create genuine controlled SDK
assessments, prove judge/prior-assessor cache migration with version 2 and exact legacy 1
reconstruction, and exercise warm/cold public no-birth recovery while preserving claims,
dispositions and budgets.

Non-cache metadata, malformed/duplicate metadata, raw/verdict/checkpoint/history/target/cohort drift
must still refuse. Unmatched mixed legacy cache views remain unavailable. These controls do not
qualify a new learned judgment or mutate the original qualification work.

Project-coordinate feedback uses `tests/pi/project-coordinates.test.mjs` for actual SDK tool
metadata. The `projectCoordinatesRuntime` group additionally requires the explicit private engine
profile and canonical external `GITJIG_RUNTIME_FIXTURE_ROOT`; it checks real relative file/shell
access, unavailable host connection paths and registered artifact reads.

These checks preserve execution boundaries and do not establish that a native model will choose the
correct paths or produce valid role output.

Project execution-context feedback after build uses `tests/pi/project-coordinates.test.mjs` and
`tests/workflow/adapter-native-format.test.mjs`. The separate
`tests/runtime/project-coordinates.test.mjs` exercises writable, readonly and readonly-input scopes
using an explicit selected engine/config/image and private shared `GITJIG_RUNTIME_FIXTURE_ROOT`
outside captured sources.

It verifies actual mount/access/scratch behavior and registered artifact reads.
`GITJIG_RETAIN_RUNTIME_FIXTURE=1` retains its settled evidence for inspection. Controlled metadata
transport alone does not establish backend enforcement or model adherence.

Planning challenger response feedback uses `tests/workflow/native-text-source.test.mjs`,
`tests/workflow/review-resolution.test.mjs` and the full
`tests/workflow/adapter-native-format.test.mjs` fixture after build.

Current-default controls reach the original SDK/controller with submission 3 planning stages and cold
selected-source restoration; explicitly selected historical formatter/text controls keep their
original recipes. Controlled transport does not establish learned formatting or semantic
convergence.

## Physical scope and runtime checks

`node tools/verify-changed.mjs --group projectedScopeRuntime` has a 120-second test-phase budget and
requires the prepared private engine/shared fixture root and trusted Git. It runs normal typed scope
through actual native local projection, fresh checks/review, close/reopen and one same-original
receiver send. A separate actual author/repair case verifies that an identical failed scope stops
after one charged repair.

Judgments are scripted; this does not complete a live provider task. The unit roster retains
ordinary full-scope checks and closed historical projection counterexamples.

`node tools/verify-changed.mjs --group unusableAuthorRuntime` selects the separate 120-second actual
Controller/Pi/engine regression for an unusable first author, normal close/reopen, a later public
explanation input, independent source-fit and a charged fresh author followed by actual checks and
review.

Supply the explicit private engine/runtime-storage prerequisites; judgments are scripted and no paid
provider is qualified. The unit roster includes accepted-plan/retry drift guards. Preserve the
original unusable output, source and consumed allowance; a synthetic or self-reported passing
implementation is not a candidate.

Captured source discovery has a focused engine lane:
`node tools/verify-changed.mjs --group sourceDiscoveryRuntime`. Supply the
[prepared runtime and private fixture root](../verification.md#shared-fixture-inputs). It exercises
a fresh public Controller/SDK procedure above the initial source-text bound, off-seed reads versus
unchanged INITIAL scope, exact staged catalogue identity and unchanged source/context.

`--group workflowAdapter` includes the model-free catalogue, packing and native read-evidence
consumers. These finite checks do not qualify live model discovery or installed/terminal behavior.

The separate `node tools/verify-changed.mjs --group sourceDiscoveryInstalled` lane uses a prepared
offline npm cache, Python and the same explicit private runtime/engine profile. The [bilingual case](../verification.md#private-source-installation-deadlines)
covers one fresh public source/npm install and EN/KO terminal
request/start/result/reopen paths. The phase deadlines share the case budget.

Starting work from the UI uses the default 8,192 executions. This procedure must spend eight with
none reserved. Synthetic HTTP answers retain the actual installed codec's tool calls/results; they
do not qualify live model judgment. The unit roster also checks owned installer-process cancellation
and join without an installation or engine.

Run `node tools/verify-changed.mjs --group changeRuntime` with the
[shared engine inputs](../verification.md#shared-fixture-inputs) to check candidate preparation,
review and repair. The group exercises a failed check at a step limit, changed requirements,
reviewer scratch isolation and project protection. It also checks that missing, duplicated or
foreign case records cannot satisfy the current verification.

Use `node tools/verify-changed.mjs --group continuationRuntime` for the full continuation check.
It runs each source scenario in a fresh process under `GITJIG_RUNTIME_FIXTURE_ROOT`. It checks
explanations, changes in scope, late or ambiguous input, original BASE findings, actual candidate
checks, review and recovery before the next action.

To run selected cases after a build, see [source fit and disposition proof](#source-fit-and-disposition-proof).
Clear `GITJIG_SOURCE_CONTINUATION_CASES` for group verification. The source test allows one minute
for each of the 12 processes and one minute for setup and reporting. It uses controlled responses
with a context size of 200,000. A separate refusal at 1,000 checks that the checkpoint survives.

If a response omits the required decisions on held input, inspect its retained findings, diagnosis
and charged allowance. Check cleanup in the retained directories before another run. These checks
do not establish live model behavior, historical upgrades or installed behavior.

The focused review-input lifetime consumers are
`tests/controller/review-input-capacity-runtime.test.mjs`,
`tests/controller/review-input-metadata-runtime.test.mjs`,
`tests/controller/review-input-settled-runtime.test.mjs` and
`tests/controller/review-input-criteria-runtime.test.mjs`. Supply the
[explicit runtime profile](../verification.md#shared-fixture-inputs) and private already-shared
`GITJIG_RUNTIME_FIXTURE_ROOT`.

Each isolated process creates an actual candidate, checker receipt and selected independent review
with scripted SDK judgments, then changes canonical body input during capacity admission or the
captured inputs after a completed judge reaches diagnosis. All must hold before judgment effects,
preserving candidate/check/source records and spent allowance.

These tests do not qualify learned judgment, a personal installation or large-history Native
capacity. Retain failed fixture paths until their original runtime journals and same-daemon full-ID
absence are confirmed before another attempt.

The finite verification lane is `npm run test:workflow:verification:runtime`. Supply the
[explicit existing engine variables](../verification.md#shared-fixture-inputs) and both
`GITJIG_RUNTIME_FIXTURE_ROOT` and `GITJIG_MIXED_RUNTIME_ROOT` as private canonical directories
already shared with the engine.

It runs original controller/Pi/engine baseline, candidate and scope observations, pure
cancellation/resumption, failed-subject and unavailable-harness boundaries, and affected existing
workflow consumers, including original CLI local delivery and direct reviewer interaction through
the terminal. Model judgments are controlled; no paid provider or hosted endpoint is invoked.

The serial command reserves three minutes per short file, the full deadlines for the eight
replacement projects, nine isolated mixed cases and eleven core cases, and one minute for setup
and cleanup. Use the [feedback plan](../verification.md#command-budgets) to see the total.
Retain failed homes and reconcile their runtimes before retrying.

The nit cases exercise repair, fresh review and bounded reopening. Controlled historical fixtures
cannot establish installed legacy compatibility, live judgment or historical baseline remapping.

## Resume a plan or diagnosis

The focused planning recovery control is
`npm run build && node --test tests/controller/planning-prefix.test.mjs`. It uses the public
Controller, real capture and SDK history with a controlled physical scope. It exercises retained
planner/challenger prefixes, current-premise changes, original evidence corruption, asynchronous
drift, pending claims and fresh independent adoption.

It performs no Docker or external model request and does not qualify either service; actual
installed/provider journeys remain separate.

Historical model-input representation feedback after build uses
`tests/controller/historical-census.test.mjs` and
`tests/controller/historical-planning-operands.test.mjs`, also included in the unit group.

An independent test consumer reconstructs exact ordered historical ID and source censuses, rejects
corrupt or mixed representations, and verifies that the canonical byte bound and original
usage-aware refusal remain enforced. Controller/Pi scripted-provider cases preserve canonical
witnesses and current claims through actual request serialization.

These controls do not measure Native tokenization, establish context fit or qualify live model
judgment.

Required-result guidance feedback in `tests/workflow/adapter-native-format.test.mjs` observes the
actual outbound SDK instruction for formatter and assistant-text carriers. It preserves nonempty
findings and invalid raw answers, refuses omitted findings and uncovered required source, and does
not qualify live model adherence. System guidance changes must preserve the complete role schema
unless a grammar change is intended.

Current diagnosis eligibility feedback after build uses
`tests/workflow/diagnosis-eligibility.test.mjs`, `tests/workflow/decision-references.test.mjs`,
`tests/workflow/adapter-native-format.test.mjs` and `tests/controller/producer-diagnosis.test.mjs`.

These model-free checks exercise versioned current receipt capture, exact tuple/schema/decoder
agreement, empty eligibility, historical reference preservation and caller mutation before
asynchronous native preparation. They do not qualify live model adherence or backend enforcement.

Structural plan feedback checks after build use
`node --test --test-concurrency=1 tests/workflow/planning-verification-domain.test.mjs tests/workflow/mixed-verification.test.mjs tests/workflow/composite-verification.test.mjs tests/workflow/baseline-expectations.test.mjs tests/workflow/verification-cases.test.mjs`.

Select `structural plan feedback` in `tests/workflow/adapter-native-format.test.mjs` for original
owned SDK/MCP submission and selected-output controls; these use controlled transport and perform no
live model query. Select `current proposal|usable incomplete proposal|independent full correction`
in `tests/controller/planning-prefix.test.mjs` for immutable handoff and adoption checks.

These source controls do not qualify installed payloads or learned provider behavior.

Subject-action feedback after build uses `tests/workflow/subject-actions.test.mjs`,
`tests/workflow/metadata-identities.test.mjs`, `tests/controller/role-input-budget.test.mjs`,
`tests/controller/check-output-recovery.test.mjs` and the `literal subject actions2` cases in
`tests/workflow/adapter-native-format.test.mjs`.

Check direct original subject/body correspondence, unchanged version 1 schema/prompt hashes,
canonical-absence contradictions, preallocation/capacity drift, current disposition adoption and
fresh Controller historical reads. Native transport is controlled: formatter 1 retains its detached
outbound input, while text2 additionally refuses changed original retained input before Native
birth.

The physical Controller scope and judgments are controlled; these checks qualify no engine, live
account, model comprehension or installed delivery. Existing planning-prefix, role-output and
historical cases preserve earlier recipes.

The opt-in counterparts `tests/controller/review-subject-adoption-runtime.test.mjs`,
`tests/controller/review-subject-capacity-runtime.test.mjs` and
`tests/controller/review-subject-settled-runtime.test.mjs` reuse that real-engine fixture. They
verify keyed review decisions reaching actual checked/reviewed acceptance, view drift before model
dispatch, and capture drift after diagnosis before disposition effects.

They also retain original raw and exercise the cold historical decoder. The `decisionCarryRuntime`
feedback lane includes them with its existing explicit engine/storage prerequisites.
`tests/workflow/adapter-native-format.test.mjs` separately exercises opt-in planning/review through
the actual owned SDK and formatter/source collector with controlled Native transport; this does not
qualify a live Native schema compiler or model.

Historical planner-pair feedback in `tests/controller/historical-planning-operands.test.mjs` covers
authenticated original planner scopes, byte-identical later outputs under the same or different
bindings, malformed-present refusal, legacy ambiguity and candidate-census drift across witness
awaits and retained consumers. Captured identity remains historical evidence; it creates no current
planning eligibility.

These controls use real owned SDK histories with a scripted provider and no engine or paid model.

## Response grammar and historical expectations

Review response grammar 2 feedback after build uses `tests/workflow/review-response.test.mjs`,
`tests/workflow/review-resolution.test.mjs`, `tests/workflow/adapter-native-format.test.mjs` and
`tests/controller/source-qualified-carry-runtime.test.mjs` with its explicit Docker prerequisites.

Cases preserve version 1 framing, 77 subjects and 74 pending duties, three retention choices, whole-source
UTF-8 positions, strict lifecycle failures, normal keyed/fenced Controller collection and cold
historical replay. Source/installed controls do not establish learned-model judgment or end-to-end
usability.

Terminal role input feedback after build:
`node --test tests/controller/terminal-role-input.test.mjs`. These model-free public
reclaim/configuration checks exercise interrupted role correspondence, no-dispatch input retirement,
preservation, rollback and conservative holds. The original Controller role cleanup ordering is also
covered by `tests/workflow/adapter-native-format.test.mjs`; no live engine or model qualification
follows from these checks.

Current planning accountability feedback in `tests/workflow/adapter-native-format.test.mjs` observes
early J instructions in both actual SDK carriers and exercises a fresh J supplying complete current
BASE assignments plus a newly undispositioned challenge claim through original Controller adoption.

A prior usable false J retains its valid ordinary rejection while leaving BASE duties pending and
the plan unadopted; the next J explicitly retains that judgment; usable P/C reuse does not waive
current decisions, source proof or pending remediation. These controls do not qualify learned
judgment or semantic completeness.

Literal planning-J body feedback uses `tests/workflow/finding-body-presentation.test.mjs` and
`tests/workflow/adapter-native-format.test.mjs`. Version 5 keeps current bodies beside identities,
preserves opaque literals and old version 3 bytes, and is bound by original capture/history/drift and
context-budget checks. Controlled Native input proves delivery, not learned comprehension.

Review-J version 6 reuses this bounded literal facility. Its repaired-only contextual schema names
current candidate/verification check IDs; tests reject stale check IDs, run IDs and qualified
locators without forbidding pending equivalence. Both controlled SDK carriers preserve the exact
schema, including contains; this does not prove remote formatter enforcement.

The selected-review runtime fixtures cover actual capture of version 6 by default, input drift,
settled history and
explicit older body 3 reuse under the engine prerequisites.

Expectation-input grammar feedback after build uses `tests/workflow/mixed-verification.test.mjs` and
`tests/controller/mixed-verification-gates.test.mjs`. Check explicit empty/file lists, omission and
malformed paths, unchanged-proposal approval, original grammar 1–3 compatibility, exact historical
BASE declaration retention and zero-allocation missing-target refusal.

With the explicit existing engine/configuration/immutable image and already-shared external
`GITJIG_RUNTIME_FIXTURE_ROOT`, `tests/controller/check-expectation-inputs-runtime.test.mjs` runs an
actual failed check, cold reopen, consumer-only repair, unchanged-oracle rerun and fresh independent
review. It preserves original source files and the original failed receipt.

The model responses are controlled fixtures; declarations and this engine journey do not qualify
oracle completeness, installed delivery or learned model adherence.

Original BASE oracle feasibility uses the same expectation-input gates plus
`tests/controller/planning-prefix.test.mjs`. Check that future candidate checkers remain allowed,
legacy unknown coverage returns before target lookup, missing immutable BASE oracles trigger
source-bound planning diagnostics, and retained plans direct pre-author replanning without check
allocation.

With explicit `GITJIG_DOCKER_BINARY`, `GITJIG_DOCKER_CONTEXT`, `GITJIG_DOCKER_CONFIG_DIRECTORY`,
immutable `GITJIG_RUNTIME_IMAGE` and an already-shared external `GITJIG_MIXED_RUNTIME_ROOT`, select
`GITJIG_MIXED_RUNTIME_CASE='actual BASE oracle feedback is independently corrected before original baseline execution and authoring'`
when running `node --test tests/workflow/mixed-verification-runtime-worker.mjs`.

This single controlled-model engine case preserves the real BASE duty through independent corrected
acceptance, actual BASE execution before first authoring, candidate checks and separate review. It
does not qualify installed delivery or learned-model convergence.

Bounded composite verification uses `tests/workflow/composite-verification.test.mjs`, the existing
mixed verification/parser/controller gates, and the explicit private-engine composite cases in
`tests/workflow/mixed-verification-runtime-worker.mjs`.

Verify every child witness, original before-edit ordering, union of required reviewer positions,
default/captured version 1 compatibility and unchanged-union part-label mutation before dispatch. A
passing controlled engine journey does not qualify learned provider judgment.

The `current planning semantic guidance` cases in `tests/workflow/adapter-native-format.test.mjs`
observe scope and procedural-accounting guidance through the original owned SDK. They keep a genuine
code duty pending while rejecting a separately corrected procedural condition, through both
supported carriers. They also retain new reports in findings without worker-chosen occurrence IDs.

Pair these controls with captured/default version 1 framing and complete-schema correspondence checks
when changing capability 2 guidance. They verify delivery and representable decisions, not learned
judgment, adequate scope coverage or completion of the pending remedy.

## Source fit and disposition proof

Dedicated source-fit contract checks: after `npm run build`, run
`node --test --test-concurrency=1 tests/workflow/adapter.test.mjs tests/workflow/native-text-source.test.mjs`.
These cover captured held-input duties, legacy absence and both Native framing carriers without a
paid model.

With the explicit Docker/runtime prerequisites above, select
`GITJIG_SOURCE_CONTINUATION_CASES='["checks","complete"]'` for
`tests/controller/source-continuation-runtime.test.mjs` to exercise actual controller dispatch,
omitted input decisions, retained findings/allowances and same-work continuation. These controlled
producers do not establish learned-provider judgment or successful end-to-end Native work.

Disposition-evidence and accounting feedback use `tests/workflow/decision-evidence.test.mjs`,
`tests/workflow/disposition-accounting.test.mjs` and the `current decision evidence feedback` /
`current Controller accepts corrected` cases in `tests/workflow/adapter-native-format.test.mjs`
after build.

These exercise mandatory-core boundaries, local closure versus unavailable proof, original subject
mutation isolation, absent-source behavior, actual SDK/MCP error feedback, same-query correction and
host plan adoption without committing a witnessless or contradictory assignment batch. Historical
syntax remains independently readable. Controlled producer evidence does not qualify learned
judgment or live recovery.

Current equivalence-accounting feedback after build uses
`tests/workflow/disposition-accounting.test.mjs`, `tests/workflow/decision-evidence.test.mjs` and
the `current equivalence accounting feedback` cases in
`tests/workflow/adapter-native-format.test.mjs`.

The existing `fresh resolved equivalence`, `transitive fresh equivalence`,
`pending ordinary validity` and `empty ordinary equivalence` Controller cases cover final graph and
rollback. Exercise current and retained topology, reopened targets, detached observations and
unknown repair proof; corrected same-query submissions retain the rejected material and do not adopt
a declined plan.

These controlled SDK/Controller checks establish no learned convergence or installed delivery.

Focused disposition-proof checks after build:
`node --test --test-concurrency=1 --test-name-pattern="current diagnosis and plan repair|rejected formatter material reaches actual independent J|rejected formatter referenced original claims|unowned assessment .* drift after diagnosis await|current planning submission preserves captured plan-repair" tests/workflow/adapter-native-format.test.mjs`.

These use controlled Native transport with real SDK/Controller admission and proof commits,
including the current submission carrier; they need no engine, account or paid provider. Complement
with `tests/controller/producer-diagnosis.test.mjs`,
`tests/controller/producer-diagnostics.test.mjs`, `tests/workflow/disposition-accounting.test.mjs`
and `tests/workflow/planning-pending-accounting.test.mjs`.
