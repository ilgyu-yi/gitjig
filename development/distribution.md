# Distribution maintenance

Use this guide to build and verify bundles. For user installation and updates, see
[installation](../docs/installation.md). The [verification reference](verification/runtime.md) lists
prerequisites for runtime, installer and activation checks.

## Source/npm installation

`node install.mjs [--prefix ABSOLUTE]` uses the caller's compatible Node/npm and checks the selected
npm destinations before building. In a terminal an unwritable default uses a writable ~/.local;
--prefix selects an explicit destination.

It installs locked build dependencies without lifecycle scripts, removes generated dist, builds,
packs, installs the archive globally without lifecycle scripts and checks the new command's
application/SDK identity. It hashes source inputs across compilation/packaging and checks emitted
bytes across packing; drift stops before global mutation.

Explicit phase retries revalidate source, paths and any completed build/archive. npm runs through
the admitted Node executable.

Application installation itself does not edit shell startup files or initialize account/application
state. The explicit --setup-runtime option runs runtime preparation after installing the application
in a terminal. If PATH does not select both the verified entry and admitted Node, the installer
offers launch through that exact pair. It checks canonical path identity without executing an
unchecked Node.

The shared helper can provision a named Colima profile, build an image and explicitly save settings
in its owned application home; this optional phase has its own review, cancellation and
retained-effect limits. Noninteractive installation remains application-only.

A missing or different PATH command or Node has an exact-Node launch alternative without profile
edits; symbolic links to the same canonical entry and Node remain valid. The small source
`install.sh` bootstrap can prepare missing host prerequisites before invoking this same Node
installer; it is not a shipped runtime payload or another installation store. See the user
[installation guide](../docs/installation.md) for the choices.

### Shipped files and temporary storage

The package `files` allowlist ships compiled runtime, user docs, criteria and licenses. All direct
runtime dependencies are npm bundled dependencies. npm cannot resolve the maintained bridge's
relative `file:vendor/...` archive while extracting a global package; bundling the complete direct
set also preserves its shared Pi peer dependencies.

Keep the vendor archive for the source lock and include the runtime dependency closure in the
package. Verify actual archive contents and a real disposable-prefix install, update and uninstall;
a pack dry run alone does not establish global installation.

The source/npm launcher binds its temporary directory to the selected application home before
loading the CLI. It uses the common Node minimum, not the exact offline runtime pin. Source/npm
installs do not implement the versioned bundle's activation, rollback or loaded-asset health
protocol. They cannot open a home bound to another installed payload; the existing installation gate
still applies. Use separate homes or the bound installation's launcher.

## Build inputs and entry

The trusted build-host API is `buildBundle` in `src/installation/bundle.ts`. It accepts canonical
`sourceRoot`, `productionRoot` and `destination` paths, the exact pinned `nodeBinary`, and its
matching `nodeLicense`. It is not a download installer or an adopter startup requirement.

Build current source with the root lockfile and pinned compiler. Stage the locked production closure
separately using package/lock/vendor inputs and `npm ci --omit=dev --ignore-scripts`. The builder
verifies lock equality, the production-only graph, Pi versions, required assets and pinned
Node/license hashes. Use a new destination; do not overwrite an immutable bundle.

The retained CLI/goal build fixtures accept explicit verified dependency bundles and compile source
to a fresh output directory. They do not reuse a historical development dist tree. See CONTRIBUTING
for their exact operands and qualification limits.

## Qualification boundary

`npm run build` clears generated product and qualification output before compiling. Product
JavaScript goes to `dist/`; personal acceptance setup, synthetic Git bootstrap and internal
controller test adapters go to `.qualification/` from `qualification/`. These external tools are not
package assets. The product retains opaque context membership and lifetime checks, and fixed
optional sidecar loading; it exposes no public activation option or context registrar.

The Node compatibility policy is plain JavaScript in `src/app/runtime-requirements.js`, shared by
the product, build and feedback commands. It does not require native TypeScript loading. Exact
offline runtime and license hashes remain artifact-specific.

### Installed checks

Installed acceptance fixtures materialize external sidecars with imports bound to the selected
installed payload. Their hashes and narrow test-only resolver bindings are recorded outside the
immutable payload. This establishes the installed product consumer under an external fixture; the
fixture itself is not a shipped capability.

The installation handshake loads actual product criteria and reports their hashes independently of
its fixed seven-role health contract. Its scripted provider exercises loaded serialization,
checkpoints and native history with the ordinary context guard; it does not judge the product
criteria or qualify a real provider. Criteria identity and the role-fixture contract are separate
fields in its receipt.

## Publication contents

Ship user documentation from `docs/`, legal notices, locked runtime assets and the four controller
criteria documents. Contributor instructions and `development/` are source-only. The README's
contributor entry points explicitly to the source repository. Root criteria are runtime inputs; do
not move or remove them merely because contributors also read them.

The build and bundle builder reject stale qualification paths in product output. Keep
`requiredPayload`, the builder, bundle-stage assertions and `tools/verify-changed.mjs` shipping
inventory consistent when changing the distributed files. A file in a source snapshot is not
necessarily a runtime payload asset. Source-bound verification must reject stale shipped
source/emission, dependency or criteria inputs without requiring nonshipped contributor documents in
the payload.

## Verification and readiness

Follow CONTRIBUTING to select focused checks. An actual bundle check must inspect the payload, exact
loaded dependencies and source binding; a passing source test does not establish a fresh installed
entry. Lifecycle verification uses separate disposable homes and explicit inputs rather than a
personal installation.

### Repository and integration records

`npm run test:install:repo` builds and installs the current npm snapshot in a disposable prefix
outside the checkout. It verifies loaded launcher/dependency paths and packaged criteria/user
documents, then follows native Gitea/GitLab creation through original installed commands. Gitea
reaches audit and current guidance.

GitLab accepts creation and loses the response; the installed bare UI discovers and inspects the
original UNKNOWN plan without changing its retained
operation/work/run/source/budget/receipt/delegation records or sending requests, then explicitly
reconciles it without a second POST. Original identity, native rule ID and consumed allowance remain
bound.

The runtime cwd and installed dependency ancestry cannot fall back to source `node_modules`.

The focused `test:install:integration-status` lane uses an exact private source snapshot and
explicit offline cache, then invokes its public npm installer. It verifies installed code/assets and
unchanged payload identity while real English/Korean terminals inspect retained integration status
and keep original records/drafts. Seed registration/capture are real; procedure and historical
outcome premises are synthetic.

It denies source fallback and instrumented execution/network APIs during pure UI inspection. Its
separate no-force PTY mode records original child identity and drains graceful shutdown; failed or
live originals remain retained. This is current npm screen qualification, not versioned
offline-bundle, live model or whole-product acceptance.

These are model-free owner-configuration journeys against owned synthetic HTTPS APIs. The lane does
not establish actual model quality, live hosting compatibility, immutable offline-bundle
qualification, zero possible unowned network execution or whole-product maturity. The installed
process uses no source import hook; do not attribute the source UI's loader tripwires to this
installed test.

Report the candidate, observed endpoints, meaningful adverse inputs, limitations and review
disposition in its issue or PR. Keep raw execution evidence outside source. Component acceptance,
release readiness and whole-product maturity are different decisions. The current Mission still
requires complete independent local, repository and agent paths; existing local/repository gaps
prevent a whole-product maturity claim.
