# Contributing to gitjig

This guide covers changes to gitjig itself. For work in another project, see the
[user guide](docs/README.md). The [contributor index](development/README.md) maps the source,
design, providers and distribution.

Read the relevant [Mission](MISSION.md), [Principles](PRINCIPLES.md), [Design](DESIGN.md) and
[Contracts](CONTRACTS.md) before changing behavior. These documents govern the product. Keep the
original requirement alongside its interpretation. Write working specifications, review records and
repository documentation in English. Communicate with users in their preferred language. Apply
ASD-STE100 where practical without changing meaning or claiming full compliance.

## Setup and feedback

Use Node >=22.19.0 for source work. `.node-version` selects the development reference. The
reproducible offline bundle has its own exact runtime pin. Keep the locked dependencies and local
Claude bridge archive together.

From the repository root, install dependencies, check the source, build it and inspect the test
plan.

```sh
npm ci
npm run check
npm run build
npm run verify:changed -- --plan
```

- `npm run check` checks types and verifies TypeScript formatting under `src/`. Use `npm run format`
  to apply formatting.
- The build removes old `dist` and `.qualification` output and compiles the product and external
  qualification tools separately.
- The plan reports selected commands, budgets and missing prerequisites. Choose the smallest check
  that reaches the changed consumer. The [verification guide](development/verification.md) covers
  selection, fixture inputs and [commands by task](development/verification.md#command-reference).

The runner selects tests from a conservative map of file owners. It cannot establish complete
transitive coverage. Check shared consumers and unknown impact yourself. Never drop required
verification because a selection missed it. Broad `node --test` discovery can start suites requiring
real engines or a particular installation. Keep paid providers and external repository mutations out
of ordinary feedback.

Installed local and repository checks rebuild and package the current source with `install.mjs`.
Keep inputs stable and run only one installation or build at a time. Each uses a disposable prefix
and home outside the checkout to prevent fallback to source dependencies. The installed local check
without an engine supplies synthetic prior-check ledger fields. Its CLI and UI create the receipts
and audit results. It cannot establish check execution or the full engine-backed journey.

## Engineering approach

### Start with a usable path

Identify the actor, entry point, inputs, requested endpoint and recovery path. Walk through the
relevant developer, repository administrator, contributor or agent task. Check the transitions
between features as well as each individual operation. Human local and repository workflows must
remain useful without internal agent procedures.

Separate plan readiness, component acceptance and whole-product maturity. State which observable
result satisfies the request and which Mission outcomes remain untested.

### Challenge the solution before growing it

Compare the simplest sufficient solution with material alternatives, including existing Git, hosting
and Pi capabilities. Identify conditions introduced by the proposed design. Count maintenance cost,
verification time and operator effort. Prefer supported upstream APIs. Keep compatibility code
separate from product behavior.

For a provider gap, reproduce the limitation and keep the remedy narrow. Preserve the license and
reproducible source and build provenance of maintained derivatives. A change to the pinned bridge
archive requires matching source and verification of the affected behavior.

### Test important failures at the right boundary

For each important behavior, identify an observation required by the contract and a plausible
failure the test must catch. Exercise the actual consumer with healthy and adverse inputs. Include
skipped procedures, changed work or rules, interruption, partial effects and uncertain outcomes when
relevant.

A controlled response can exercise a transition. Report actual runtime behavior, hosting
permissions, installed behavior and live model judgments separately. A test count or an edited
checklist cannot establish correctness.

Set a practical time and resource budget before expensive checks. Separate frequent feedback from
broader acceptance. Diagnose overruns and revise the execution plan without losing a required check.
The [runner budget guide](development/verification.md#command-budgets) explains focused, dedicated
and installed deadlines.

### Keep verification resources outside project inputs

Keep credentials and private profiles outside the checkout and registered projects. Tests must
create their own scratch directories. Never depend on previous development workspaces or on personal
configuration.

- Use `temporaryDirectory` from `tests/helpers/temporary-directory.mjs` for ordinary host,
  navigation and model-free fixtures. It creates a private directory in canonical system temporary
  storage and refuses a parent inside the checkout. Git projection and trust fixtures also reject an
  in-checkout parent before creating data.
- Use [explicit shared storage](development/verification.md#shared-fixture-inputs) for engine
  fixtures. Managed terminal, governed provider role, observed case, interaction and governed CLI
  HTTP fixtures require an existing canonical private shared root outside the checkout and
  registered projects, including when testing a copied QA tree.
- Keep installed qualification modules in private host temporary storage or an external harness
  directory. Bind their imports to the selected installed payload.
- Confirm that recorded native processes and groups have stopped before deleting successful scratch
  directories. If termination cannot be confirmed, retain the directory and fail teardown. Sending a
  signal alone proves no cleanup.

Callers own cleanup and evidence retention. Keep failed evidence at its reported location outside
projects under capture. Ignored files participate in full capture. FIFOs, sockets and unsupported
links can prevent startup. Use checkout-local `.runtime-fixtures` only when the checkout is outside
capture. Keep failed evidence links out of captured projects and retain the full capture rules.

The feedback runner stores results in a private canonical system temporary directory. It checks
direct `.runtime-fixtures` entries around each command. A new or replaced retained entry fails
feedback separately from the command. An unreadable observation is unavailable. The runner preserves
both failures and removes no resources. This check cannot establish native cleanup or detect every
nested change.

### Keep review independent and finite

Obtain a separate judgment on the actual requirements and candidate. Preserve open findings through
reviewer replacement, restart and repair. Resolve disputes with evidence. A later clean review
cannot erase a prior unresolved finding.

Separate required corrections from optional proposals. A small defect can still require correction.
Carry a mechanical remedy forward only when its scope is exact and the contract permits it.
Substantive changes need affected verification and independent review. Stop when agreed obligations
are satisfied. Report unresolved or exhausted review explicitly.

### Keep authority and records at their proper level

Agent procedure establishes scoped eligibility. Owner permissions, explicit delegation and any
required separate-account approval still apply. Keep repository rules configurable. Describe their
actual enforcement, including advisory or unavailable checks and equivalent actions outside product
control.

## Repository contents and records

Keep source, portable tests and required helpers, licenses, dependency provenance and maintained
documentation in the repository. Put product guidance in `docs/` and contributor material in
`development/`. Keep generated output, installations, raw attempts, temporary plans, review rounds
and historical acceptance receipts out of commits. Retain evidence needed for review or recovery
without losing unresolved obligations.

## Changes and review

In the issue or PR, summarize the request, observed failure, alternatives, decision and candidate
identity. Record meaningful verification, fixture corrections, unavailable checks, review
disposition and acceptance rationale. Preserve failed results with the task evidence. Move lasting
decisions, requirements and regression cases into their maintained homes.
