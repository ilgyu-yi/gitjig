# Verify the whole source and installed candidate

Use this qualification only for the full journey from clean HEAD through a reviewed source delta,
installation and confirmed completion. For routine checks, start with
[verification selection](../verification.md). Judgments here are controlled. The fixture leaves the
default installation alone and does not qualify a live or paid provider.

## Prepare the inputs

- Supply the reviewed `GITJIG_REVIEWED_SOURCE_MANIFEST`, the prepared offline `npm_config_cache` and
  the name of an independent `GITJIG_QUALIFICATION_REVIEWER`.
- Use a local `GITJIG_DOCKER_BINARY` and `GITJIG_DOCKER_CONTEXT`, private
  `GITJIG_DOCKER_CONFIG_DIRECTORY`, immutable `GITJIG_RUNTIME_IMAGE` and canonical private
  engine-shared `GITJIG_RUNTIME_FIXTURE_ROOT`. See
  [shared fixture inputs](../verification.md#shared-fixture-inputs).
- Bind the reviewed external runner and QA inventory with `GITJIG_INSTALLED_ACCEPTANCE_RUNNER`,
  `GITJIG_INSTALLED_ACCEPTANCE_RUNNER_SHA256` and `GITJIG_INSTALLED_ACCEPTANCE_QA_SHA256`. Its four
  installed terminal checks run once before owner verification.

Missing prerequisites stop the run before dispatch. After reviewing those inputs and the resource
profile, run the following test from the repository root.

```sh
node --test tests/installation/principle-journey.test.mjs
```

## Size the run

The fixture captures these time limits before admission. `GITJIG_QUALIFICATION_WORKER_TIMEOUT_MS`
selects the worker deadline
(default 14,400,000 ms, or four hours).
`GITJIG_QUALIFICATION_INSTALLED_TIMEOUT_MS` selects the installed consumer aggregate
(default 900,000 ms, or fifteen minutes).
`GITJIG_QUALIFICATION_CASE_TIMEOUT_MS` selects the case's nested suite deadline
(default 120,000 ms). The case launcher adds 30,000 ms for setup and output.
Governed check declarations capture that case input and account for the serial
case roster, the build, and output collection. The installed consumers use the
same captured case deadlines. The full test includes the installed aggregate,
the nine case launchers, and 900,000 ms for other installation costs. Its owner
and the installed runner each allow another 120,000 ms for joining.

Version 3 reserves 150,000 ms per installation within those other costs, once for the initial
source and once for the changed candidate. Both installations, preflight and final checks must
fit that allowance. These explicit limits are independent of ordinary source installation tests
and the case launcher.

Version 3 validates the combined bounds against Node's 2,147,483,647 ms timer
maximum. Each selected duration must be at least 1,000 ms. Historical versions 1
and 2 retain their original literal bounds.
Invalid or inconsistent profiles refuse before opening an original home. This
resource choice does not extend product allowances or authorize retry. A deadline
still fails the run and preserves its original evidence for diagnosis and recovery.

The fixture keeps 2,048 MiB memory, 1,024 MiB scratch, the declared synthetic 8M context and bounded
checks. The worker and aggregate artifact phase use the selected profile. Earlier stopped attempts
retain their original limits and incomplete evidence.

For sizing, a source-heavy planner completed 343 native reads in 18 batches and 19 controlled
provider callbacks in about 139 seconds. The adverse control retained 342 successful reads and one
failed range without accepting the claimed full scope. This observation covers only the planner.
Include retained and current native proofs near 13 MiB, independent review, writes, checks,
installation and terminal consumers. Count preparation and settlement. A reconstructed prefix sample
cannot predict a future per-role rate or upper bound.

Use per-role timing receipts to separate host preparation from native reads and production. An
external owned wrapper can reserve a declared finite margin for joining after the test deadline.
Confirm process-group absence and cleanup independently of SIGINT or the elapsed margin. These
fixture limits leave product, provider, model and work allowances unchanged. Larger inputs can still
exceed capacity.

## Verify the actual candidate

1. Capture clean HEAD, the complete current source delta and unchanged locked dependencies. Governed
   native writes produce the candidate. Docker checks build it and run the actual consumers.
2. Preflight whole-history CLI transport on the already frozen target installation. Overflow leaves
   the candidate on hold for verification. This step alone cannot qualify the candidate
   installation.
3. Run the public offline host installer on the immutable candidate. Verify all installed bytes, the
   nine declared installed cases (including the complete Goal capsule and chunked result) and cold
   CLI behavior.
4. Retain the artifact phase as **PARTIAL/INCOMPLETE**. The original Goal stays in `WAITING_INPUT`
   pending independent judgment and verified completion input.

### Complete CLI transport

Both full `change inspect` consumers stream complete JSON to exclusive private files with a 256 MiB
ceiling. They emit just the asserted identity, readiness and guidance fields plus the complete
file's path, byte count and SHA. The preflight uses the same file ceiling. Exercise success above 16
MiB and overflow above 256 MiB. Keep the shared process-output limit of 4 MiB.

Revalidate complete raw bytes, helper, configuration and projection across the independent hold and
final completion. Overflow, incomplete or malformed output, failed exit and cancellation cannot
supply partial acceptance.

### Review and completion evidence

Measure the actual selected candidate, checks and review in the Goal capsule with the read-only
canonical projector before verified completion input. Synthetic large-capsule tests alone cannot
establish this observation.

Version 4 shares selected verification only when it is byte- and hash-identical to the literal
`plan.verification` in that capsule. Versions 2 and 3 keep their exact recipes. Earlier reviews
without a captured resource selection retain the 256 KiB limit. New reviews use the selected
completion-evidence ceiling.

Authenticate and retain the selected reviewer's original `workflowCriteriaInput` through the
historical native and criteria reader. A newly expanded prompt cannot establish unavailability of
the original compact review. Test the original reviewer-to-adjudicator delivery at the unchanged 2
MiB profile, absence of the original declaration and refusal of tampered declarations, selections
and checkpoints. The copied explanatory criteria and controlled physical scope do not qualify a live
provider or Docker engine.

## Complete after independent approval

The whole-source qualification's final independent review record uses `version: 1`,
`verdict: approved`, `independent: true`, the named `reviewer`, and exact `goalId`, `workId`,
`candidateVersion`, `candidateDigest`, `shippingIdentity`, `installationReceiptSha256`,
`installedAcceptanceReportSha256` and `completionContextSha256`. These fields bind the reviewed
candidate and the complete deferred context. They are not a machine substitute for independent
judgment. Optional `evidence` members contain absolute `path` and `sha256` for selected material
logs or frames, rechecked before and after completion. The original INCOMPLETE context remains
historical; completion writes a separate final acceptance record.

After fresh independent approval of the candidate and installed evidence, supply
`GITJIG_COMPLETION_CONTEXT`, `GITJIG_COMPLETION_CONTEXT_SHA256`, `GITJIG_INDEPENDENT_REVIEW` and
`GITJIG_INDEPENDENT_REVIEW_SHA256`.

Revalidate the saved source, candidate and installation inventories, worker, codec, exact model
recipe, receipts, QA members, original and current check, review and native records, and freshness
of the owner hold. Submit one verified input through the actual installed candidate. Recheck custody
and the installed cold work and Goal CLI before reporting COMPLETE. Use an exclusive
fixture-specific name for completion output so it cannot overwrite earlier failures.

## Resume the same assignment

Use `GITJIG_RESUME_QUALIFICATION_CONFIG` for retained runs. For earlier updates on hold, include
`GITJIG_SUPERSEDED_QUALIFICATION_CONFIG`. Preserve original profiles, targets, raw records, findings
and spent units. Only the exact recorded owner and agent inputs qualify. Extra or changed input
blocks admission.

A WAITING parent requires exact parent-owner reconciliation. An IDLE parent uses the canonical start
for the same Goal. A changed full target needs an update from the child owner. Keep the actual
retained candidate, latest failed intended target and earlier interruption target as distinct
authenticated inputs.

Use `GITJIG_PREPARE_OWNER_ENTRY_ONLY=1` to check the actor, cohort, time-specific view, approval and
hold without controller execution. This skips whole qualification. The authenticated planning
checkpoint requires four remaining resolution duties (challenge, adjudication, review and
adjudication). The initial review route needs five.

### Completed original or failed publication

For an original marked COMPLETE/DELIVERED, use `GITJIG_COMPLETED_ORIGINAL_ENTRY=1` with the
authenticated failed completion checkpoint and a fresh owner scope amendment. The coordinator issues
one initial reentry on the original task. A new ready publication returns to the installation hold.

A completed candidate refused by independent review may enter the existing explicit original-owner
amendment route with `GITJIG_COMPLETED_ORIGINAL_ENTRY=1` and the absolute
`GITJIG_COMPLETED_REVIEW_FINDING_HOLD` qualification operand. This typed operand binds the
independent blocking finding, completed artifact and installation, exact recipe, and independently
audited sequential public allowance changes. Preparation is read-only and refuses changed original
tables, native files, candidate, source custody, or parent checkpoint. It neither injects a governed
finding nor grants execution or completion authority. The earlier capsule-overflow entry retains its
separate exact conditions. Actual checks and installed acceptance must execute the current and
historical C193 CLI, notice and English/Korean terminal cases. Copying a test into the candidate
does not establish execution.

For a settled publication, authenticate the delivered review-ready candidate whose current archive
publication failed. Include the exact failure marker, older publication, complete native judgments
and all-table fence. A new owner target uses the same assignment's instruction route. Do not replay
accepted roles merely to upgrade a publication. Scope adoption and the next planning reservation
must authenticate one existing normal repair episode. Keep earlier consumed agent directions, native
checkpoints, technical spending and failed completion files available. This route adds no technical
allowance.

### Selected reviewer and changed repair target

If a usable reviewer settled but preparation of its judgment failed, use
`GITJIG_SELECTED_REVIEW_REBUILD_ENTRY=1`. Keep the successful review, raw output, receipts, current
selection and passing checks. Preserve its usable status and existing diagnostics.

A changed frozen repair target uses the original UNAVAILABLE owner and parent route. Final
adjudication independently classifies the complete held domain. C193 leaves the scope decision
unapplied. One distinct published checkpoint permits fresh planning on the original task. The next
planner consumes one existing normal repair episode. Accepted planning adjudication adopts the owner
and both authenticated coordinator instructions. All earlier technical spending remains.

The adverse allowance test exercises this public Goal route and rejects incomplete, ambiguous,
foreign or stale checkpoint effects. Check WAIT diagnosis across historical interruptions. Exact
earlier host recovery records settle resource delivery while preserving interruption history. They
cannot certify role success or authorize child retry. Original role history and failed result files
stay pinned. The parent can append genuine turns after its exact native checkpoint.

Within one run the controlled coordinator allows initial new instructions and at most one distinct,
authenticated continuation at a checkpoint requiring a plan. It can provide bounded planning
guidance under unchanged owner intent and target. Stop on the same failure, a stale route or a hold
that needs owner action.

### Interrupted original

Supply `GITJIG_INTERRUPTED_QUALIFICATION_CONFIG` and `GITJIG_QUALIFICATION_CUTOFF_RECEIPT`. Verify
the preserved cutoff, current candidate and actual applied decisions on queued source.

1. Separately approve allowance for six healthy resolution duties and four Goal turns.
2. Supply one new child-owner input before public owner `driveChange(maximumSteps:1)`. Account for
   original interrupted material. Source fit, planning, challenge and adjudication adopt a plan
   without writing a candidate.
3. Reconcile the parent owner once. Reenter the original assignment and assess the new explanation
   for source fit before implementation, checks, review and adjudication.

This path uses no private activation, invented result, rerun of the original BASE or automatic
recovery.

### Settled producer

Select `GITJIG_SETTLED_PRODUCER_ENTRY=1` with `GITJIG_SUPERSEDED_QUALIFICATION_CONFIG` naming the
failed configuration. Keep this entry separate from interruption and criteria-refresh entry.
Authenticate the exact settled unusable challenger, current owner policy and unchanged ACTIVE epoch
and generation.

For the typed source-fit variant, authenticate the unusable adjudicator, retained accepted plan,
original consumed agent instruction and sealed parent call against the adopted old owner source.
Keep the Goal BLOCKED and use the direct-owner and parent route for the original task. No
interrupted-planner prefix or second criteria refresh applies.

A changed shipping or check premise requires fresh source fit and planning. Assess explanation fit
only for the authenticated old instruction and the current emitting parent's instruction. Reject
arbitrary agent inputs. The four required Goal turns are the original assign/WAIT, the parent
installation hold, verified owner continuation and separate Goal review.

Resolve the selected source-fit diagnostic only with the actual usable replacement output for its
exact original and new inputs. Preserve original plan and native rows. A changed full target takes
one direct-owner revision and fresh planning. Keep the old usable planner without assuming reuse.
Only the selected diagnostic can acquire its existing typed host recovery source and adopted
replacement challenge. Keep every other original row and native byte exact.

Policy revision and allowance changes are separate public owner actions. Revision starts no run.
Stale source, selection, draft, input, cleanup, model or allowance stops admission.

## Correct a reproduced qualification defect

An independently reproduced qualification defect on a delivered candidate can
use the original Goal's public feedback and same-assignment correction route.
The dedicated same-plan QA recipe binds the current candidate, accepted plan,
verification, owner hold, actual failed evidence and an independent premise
judgment before input. It admits only existing accepted QA paths with unchanged
product and check premises. The actual parent request, source-fit findings,
independent repair disposition, native repair, candidate checks and fresh review
remain required. A genuine scope change requires ordinary planning. This recipe
does not reinterpret older owner-amendment or interrupted-planning receipts.
