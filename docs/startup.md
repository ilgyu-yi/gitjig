# Application startup setup

Gitjig manages its own startup settings. Pi CLI preferences do not supply these values. You can
inspect accounts or configure a direct model before preparing a project runtime.

| Task | Entry | When it takes effect |
| --- | --- | --- |
| [Find the next step](#check-the-current-conversation) | `/ready` or Ctrl+G then T | Inspection keeps your draft and starts no work. |
| [Prepare project execution](#set-up-project-execution) | `/setup runtime` for saved settings or `/setup runtime current` for active settings | **Save and apply runtime** affects subsequent operations. |
| [Check the saved runtime](#check-the-saved-runtime-from-the-command-line) | `gitjig setup check-runtime` | Contacts the saved Docker endpoint and inspects the selected image. |
| [Connect Claude Code](#connect-an-existing-claude-code-login) | `/bridge` | A bridge change requires a restart. |
| [Compare saved and active settings](#inspect-or-replace-startup-settings) | `/setup inspect`, `gitjig setup inspect` | An explicit launch override can differ from the saved runtime. |

See [execution limits](limits.md) for resource settings, [runtime image](runtime-image.md) for
project tools and [accounts and providers](providers.md) for supported model routes.

## Check the current conversation

Type a question or describe the work you want to do in the conversation. If setup is needed,
submitting the draft opens the recommended action and keeps your text. Once the request is ready to
send, the setup closes and you can submit your original draft. The input area shows remaining setup
reasons and the current action. In split view, only the focused input shows a submit key.

After a response, typing a follow-up restores that key hint. Setup notices preserve your request
without asking you to submit again while a send is already preparing. A missing execution
environment as the only blocker opens its settings directly. Open `/ready` any time for a setup
overview.

For a keyboard-only overview, open `/ready` or Ctrl+G then T. It shows project selection, stored
account metadata, the current conversation model, the future application default, the active runtime
and the saved runtime. Select a row to open its existing command. After a successful action, the
overview reads the new state. Catalogue/configuration facts do not establish account entitlement,
engine availability or workflow eligibility. Inspection does not start or resume work.

The first `/ready` row recommends the next step for the selected conversation. If the active runtime
changes while its setup action is open in the menu, the same `/ready` view refreshes and asks you to
choose again. During a response or its cleanup, that row returns you to the conversation to follow
progress.

If execution is unresolved, it points to the pending request or original work when available, with
error recovery as the fallback. Connect the applicable account, apply a saved bridge and select a
model as needed. For a question without project files, `/ready` returns you to the editor once the
model is selected. Choose a project from the same overview to work with its files.

That route also requires an execution environment and offers the managed task form. If the saved
default has a configured route, review its exact provider and model, then choose whether to use it
for this conversation. Model access is still unchecked. **Getting started** explains the sequence
and defaults.

The reply-language row shows automatic mode or the saved conversation language and opens
`/language`; this optional choice never blocks first use. Future model defaults, role overrides,
display tuning and hosting setup are optional for a first local task. An existing managed task opens
its original work instead of starting a replacement.

If there is no model account configured, **Connect your model account** offers **Connect an existing
Claude Code login** (`/bridge`) and **Connect another model provider** (`/login`). Choose the
account source you intend to use. The same choices are available under **More settings and details →
Accounts**.

If this conversation already uses a Claude bridge model, **Accounts** opens its guided connection,
or shows the startup diagnostic when the saved setup needs repair.

If your selected model is no longer available, `/ready` offers model selection rather than Start.
Unavailable model/account files open `/model-repair`, which identifies their exact private paths.
Review a reset before applying it.

The selected file's original bytes are saved in an owner-private recovery backup; model reset
restores built-in providers and removes custom endpoints/models/embedded keys, while account reset
clears stored credentials and requires login again. Unselected files, work and model choices remain
unchanged.

Changed files, changed configuration directories, unsafe permissions, navigation or shutdown refuse
an unfinished repair.

Project changes require a settled conversation scope. A delegated task with no accepted result can
keep its parent waiting even after its producer stops. A held project change names that task and
shows the configured shortcut for recovery (Ctrl+G then E by default). Open `/error` or use the
displayed shortcut, inspect its original work, and choose explicit resume or cancellation there.

Cancelling the original assigned work also cancels its unfinished assignment wait, while preserving
parent and sibling work, history, spent allowance and cleanup obligations. Then select the project
again. If the parent itself still has an authorized continuation, child cancellation does not
discard that waiting intent.

Send a new owner instruction to replace it or review cancellation and recovery of the parent work.
To keep the old task, use `/new project PROJECT_ID` for an independent conversation with the
destination project's saved defaults, or use `/new root` for an unbound conversation.
An unfinished managed task in the current
conversation also holds project changes. The refusal links its original `/work` inspection and
preserves the underlying reasons.

Uncertain execution or cleanup requires reconciliation; restarting does not clear it. Other
obligations can remain after one task is settled.

## Set up project execution

Colima, Docker Desktop and Docker Engine are possible providers of the Docker API; a backend must
enforce the restrictions in [Requirements](requirements.md). Backend brand alone does not establish
isolation.

Select a trusted Docker executable, a context configuration directory and an immutable image ID or
digest. [Prepare an execution image](runtime-image.md) describes direct building and advanced
project-tool customization. Metadata editing, discovery and Save do not provision a backend. The
separate interactive installer can install packages/start the selected Colima profile, and Build may
download images/dependencies.

Those effects can remain after cancellation; existing startup settings stay unchanged until explicit
Save. At launch, complete invocation runtime options override the whole saved runtime. A later
explicit **Save and apply runtime** action supersedes that current selection. Do not supply a
partial invocation override.

### Choose the runtime

The runtime editor first shows its recommended next step. For a new setup this is **Set up
automatically (recommended)**: gitjig finds Docker, its context and a gitjig execution image, checks
the connection and image, and shows one summary to save. It asks only when there are several
contexts or images to choose from, and offers to build the standard image (the default choice) when
none exists.

Choose **View exact runtime details** in the summary to see the full record before saving. If a
saved Docker executable or configuration directory disappears, for example after a Homebrew upgrade
changes the versioned path, the editor says so and recommends the same automatic setup. It replaces
only the missing path and keeps your context and image when they are still listed.

**More runtime options** opens manual fields, existing-image selection, packages, inspections and
help; Escape returns to the recommended step without losing your edits. A fresh setup fills locally
detected, trusted Docker executable and configuration paths into the unsaved draft. It checks your
launch `PATH` and common install locations without running Docker or creating anything.

Opening the editor selects no context or image; automatic setup selects them only after you choose
it. Saved runtimes and later edits keep their existing values. Each runtime input shows its meaning,
example values and how to find a value on your computer. Examples are guidance, not prefilled
selections.

**Runtime setup help** explains the execution environment, image preparation and save/apply steps
without changing settings or contacting Docker. Field descriptions and setup help use the interface
language. Paths, image IDs and shell commands keep their literal spelling.

### Review and save runtime settings

1. Start from the saved settings with `/setup runtime`. For the environment actually in use, choose
   **Active runtime · review and edit** in `/ready` or run `/setup runtime current`. The editor
   identifies its source and lets you compare both profiles.
2. Choose **Edit runtime fields** to set the Docker executable, context, immutable image and
   optional Docker configuration directory. Clearing the directory unsets it. A saved bridge still
   requires that directory. The editor keeps existing bridge settings and optional resource limits.
3. Choose **Review and save runtime**. Press Enter for confirmation. **Back without saving** is
   selected by default. **Save and apply runtime** replaces both the saved and active runtime,
   including an explicit runtime selected at launch.

Existing operations retain the runtime they captured. Pending bridge changes have a separate restart
reminder. Saving the runtime by itself neither inspects the engine nor validates image contents.

- Validation errors keep the staged values for correction. Cancelling a field drops that partial
  edit. Escape from review returns to the staged fields. **Cancel** exits without saving.
- If the Docker executable resolves to a different file after review, confirm a new review to use
  it. If another save intervened, reopen the editor.
- Repair invalid saved setup explicitly with `/setup save JSON` or `/setup clear`. Use
  `/setup bridge` for existing bridge prerequisites and the
  [JSON configuration](#runtime-configuration-file) for advanced settings.

### Find local paths and check the connection

Docker Engine can work before a `.docker` directory exists. Runtime setup help shows an explicit,
quoted `mkdir` command for that missing directory. The interactive runtime installer can create it
directly; the shell command is an advanced alternative. If no missing paths can be filled, setup
keeps the current values and explains the missing prerequisites and recommends the interactive
installer or help.

If Homebrew is absent, prepare it and start gitjig again from a shell with Homebrew on `PATH`, or
use the source installer with `--setup-runtime` for its optional prerequisite preparation. An
existing trusted Docker executable remains the recommended route even outside `PATH`.

Return to **Suggest local Docker paths** afterward; the program does not create a Docker
configuration or start a backend merely by showing guidance.

**Suggest local Docker paths** checks the captured launch `PATH` and common executable paths and
your home `.docker` directory using local metadata only. Review, choose **Continue to
confirmation**, and select **Use these paths** to fill empty fields; existing values remain
unchanged.

Choose **Interactive runtime installer** to prepare missing prerequisites in the application: select
existing Docker or a named Colima profile on macOS/Linux. Automatic package installation needs
existing Homebrew and includes Colima, Docker and Buildx. The installer shows the package/profile
actions before execution.

After staging a trusted client, configuration directory and context, **Prepare an execution image**
shows the proposed route and packages. Choose **Continue to confirmation**, then **Build execution
image**. Escape from review or **Back** at confirmation returns to the staged runtime without
starting the build. Live bounded logs, elapsed time and Escape cancellation remain on screen.

A successful immutable image ID is staged automatically; **Review and save runtime** remains
separate. For project-specific tools, see the advanced recipe customization in
[execution images](runtime-image.md).

**Check runtime connection and image** first validates the local fields. The editor and save review
show the latest check for those exact staged values. If the Docker executable or selected
configuration changes at the same path, the previous check is marked out of date during review or
confirmation. Review again and choose whether to recheck or save the settings without a current
check.

If it failed, could not start, or was cancelled, use **Inspect last runtime check** to read the
original reason. Editing the staged route clears that observation. If Check or Save review finds
that an unchanged path now resolves somewhere else, the previous result is cleared even when you go
back. Run a new check for the current route. If a field needs correction, the editor offers repair
actions before opening review.

After confirmation it contacts the reviewed Docker route and inspects the selected immutable image.
If Docker responds but the image identity cannot be verified, the check names that stage and keeps
the same staged settings. Choose an existing image or explicitly retry the check for the selected
image. Build and Check refuse a Docker executable or configuration directory that now resolves to a
different path.

Open a fresh review to use changed paths. If Docker’s built-in default context inherits endpoint or
TLS settings from your launch environment, choose a named context before building, checking or
listing images. This keeps preparation on the same Docker route as project execution. You can still
list context names to find a named context.

Choose **Continue to confirmation** from the review, then **Check connection and image**. Escape or
**Back** returns to the staged runtime. Output, elapsed time and cancellation use the normal
preparation view. Cancelling a partial edit keeps the previous draft and its result. This action
creates no container, runs no project code/model and changes no saved settings.

It verifies connection and image presence only; shared paths, restrictions and project tools still
need actual execution evidence. The interactive installer uses the selected interface language for
route selection, approvals and recovery. The standalone helper uses the terminal language. Native
tool output appears as received.

The interactive installer shows the requested Docker context, configuration directory and executable
together before building. The default answer skips the build. If a build fails, use the displayed
route to correct the selection and review it again, or retry just the build on that route. Completed
package and VM steps are kept. Cancellation, changed source/route and uncertain cleanup do not enter
that retry.

### Choose an existing context or image

To choose existing values, select **Choose Docker context** or **Choose existing runtime image** in
`/setup runtime`. If a required field is missing, fill in the route first. Review the resolved
Docker executable and configuration directory, choose **Continue to confirmation**, then **Discover
with this route**. If a reviewed path is redirected, review the route again before fetching
candidates.

Escape or **Back** preserves the previous staged values. Use **Edit runtime fields** to change the
staged route. Discovery requires a trusted executable and explicit configuration directory and
ignores ambient Docker route variables. Image listing also requires a context and may connect and
authenticate to its engine endpoint.

The picker shows image references and full immutable IDs from the ordinary and dangling-image lists,
including untagged final builds. Selecting a candidate only stages values; use the normal review and
Save actions afterward. Cancelling or a failed query preserves your previous staged values. Empty
inventories are reported explicitly.

If the selected Docker context cannot be verified during image discovery, choose **Choose Docker
context** to select another. The editor keeps the current staged image and does not show a partial
inventory.

Discovery uses the trusted native client; it is not sandboxed agent execution. It requests no engine
start, pull, build or configuration change. A listed image may lack required tools or isolation
properties; selecting it does not qualify it for gitjig. Manual fields remain available for a large
inventory or unsupported native output.

The queries use the public Docker
[context list](https://docs.docker.com/reference/cli/docker/context/ls/) and
[image list](https://docs.docker.com/reference/cli/docker/image/ls/) commands.

Closing the UI aborts and joins an active discovery. If termination cannot be confirmed, exit
reports `RUNTIME_DISCOVERY_CLEANUP_UNKNOWN` and the owned native process group. Inspect that
specific group on the host before retrying. A failed cleanup is not reported as a clean exit.

### Prepare a backend or add packages

The interactive installer can switch from unavailable Colima prerequisites to an existing Docker
route. A confirmed failed package-install or profile-start command offers its own retry or return to
route choices. Retrying a profile start does not reinstall packages. All trusted
executable/configuration/storage paths are checked again after the choice. Host/package/profile
effects may remain after failure or cancellation.

**Extra image packages** is optional. Enter literal Debian package names such as
`python3 build-essential` before **Prepare an execution image** or **Interactive runtime
installer**. The next build installs them inside the image. Blank keeps the standard recipe. Invalid
input stays available for correction, cancellation keeps the previous choice, and the image ID is
staged only after a successful build.

This choice lasts for the current form; the resulting immutable image retains its installed
packages. Custom recipes remain available for tools or installation methods that Debian packages do
not cover.

In **Existing Docker backend**, the context field suggests the selected configuration's current
context. A context already entered for the same configuration takes precedence. Confirm the
suggestion or enter another context before approving a build. If the selected configuration has no
readable valid preference, the field suggests `default`. The suggestion does not contact Docker or
change its active context.

If Colima stops while preparing a VM, the installer shows the failed step and any output it
recorded. When Colima left a saved profile, choose **Retry existing Colima profile** to start it
with its saved settings. Completed package steps are kept. If the profile has no trusted saved
configuration, review the profile in Colima, select another profile, or use an existing Docker
backend. Save remains a separate step after successful preparation.

### Recover a failed setup

After you confirm **Choose Docker context** or **Choose existing runtime image**, the editor shows
the active lookup and elapsed time. Press Escape to cancel. The editor waits for local cleanup and
returns to the staged values when cancellation is confirmed. After an ordinary runtime preparation,
build, metadata-check or Docker discovery failure, the diagnostic offers **Open recovery actions**.

Press Escape to go straight back to the staged editor, or choose the action to open the relevant
recovery choices. You can retry the reviewed operation, correct fields/context, choose an existing
image, adjust packages or open the interactive installer, as applicable. **Back to runtime setup**
preserves your staged values. Unknown cleanup stops instead of offering retry; stale setup/source
requires a fresh editor.

**Correct the Docker context** and **Choose or prepare an execution image** in error or
retained-request recovery start from the runtime currently in use when available. If a different
profile is saved, the editor shows which profile a save would replace.

### Runtime configuration file

A version 1 setup file can contain just the runtime. Replace the example paths and image ID with
your own.

```json
{
  "version": 1,
  "runtime": {
    "dockerBinary": "/canonical/path/to/docker",
    "dockerContext": "selected-context",
    "dockerConfigDirectory": "/canonical/path/to/docker-config",
    "image": "sha256:REPLACE_WITH_64_HEX_DIGITS"
  }
}
```

## Connect an existing Claude Code login

For the maintained Claude Code route, open `/bridge` or select **Next-launch bridge** in `/ready`.
If your saved or current runtime needs an explicit Docker configuration directory, the connection
screen names it and links to its settings. After saving the runtime settings, reopen `/bridge` to
review the available route.

Choose a detected native Claude Code client and the intended native login source, then explicitly
choose **Check native login**. The check runs the selected native client's
version/authentication-status commands, without a model request. Its normal account store may
refresh.

The check may prepare a private gitjig setup directory and fixed policy so the checked route matches
later native execution; those files can remain after cancellation. Escape during the check or
connection waits for local cleanup and returns to the selected client and login route. Check the
login again before continuing. If local cleanup cannot be confirmed, use `/error` to inspect the
recorded process group.

A connection that already saved shows the saved result. Startup settings are saved only after
reviewed Connect. Gitjig does not read or copy credentials. Inspect the reported email,
organization, plan and authentication source before proceeding. A missing client gives installation
guidance.

A missing login shows the exact selected-client sign-in command, including its
HOME/configuration-directory route, to run outside gitjig before retrying the check. No API billing
fallback is selected.

Choose **Review connection**, inspect the concrete client, login route and prepared private bridge
paths, press **Enter** to open confirmation, then choose **Connect · save for next launch**.
**Escape** returns to the selected client and login route with the check result available.

Gitjig pins the selected client and prepares its own private bridge directories and fixed policy,
preserving existing runtime settings and limits. You do not need to enter a SHA256 pin or create
policy files for this guided route. If the selected account directory needs private permissions, a
separate review lists the exact metadata changes.

**Enter** opens permission repair confirmation and **Escape** returns to the checked route. The
repair changes permissions only on the listed paths. Check the login again after repair.

The connection screen shows the current bridge and the saved selection after Connect. To use a
pending replacement, close gitjig normally and use the displayed command to reopen the same
conversation, then choose the Claude Code model with `/model`. You can also choose a model for the
current session while the replacement is pending. If the saved settings need repair, the connection
screen links to their inspection.

`/ready` distinguishes saved and active bridge settings. A native login check does not establish
account entitlement, successful model execution or project isolation for native organization-policy
hooks.

### Edit existing bridge settings

`/setup bridge` remains the advanced editor for existing bridge paths and an explicit executable
SHA256 pin. Its directories and fixed policy must already exist; that editor does not create
prerequisites, refresh a mismatched pin or start a native client. **Choose native default-home
login** selects an existing native HOME and its `.claude` directory, separately from an explicit
configuration-directory login.

The two routes can select different accounts even when they name the same account directory. In
advanced Save or removal review, **Enter** opens confirmation and **Escape** returns to the staged
values. **Remove bridge for next launch** preserves runtime settings and the active process until
close. Invalid saved setup requires explicit repair before ordinary advanced field editing.

### Bridge configuration file

For file-based setup, add a `bridge` object with the following fields.

```json
{
  "profile": {
    "kind": "installed-claude-bridge",
    "cwd": "/private/bridge/host",
    "agentDir": "/private/bridge/agent",
    "executable": {
      "file": "/canonical/path/to/the/pinned/claude-executable",
      "sha256": "REPLACE_WITH_64_HEX_DIGITS"
    }
  },
  "nativeAccountDirectory": "/explicit/claude-code/account-directory"
}
```

### Prepare the private directories and policy

The host, agent, agent/home and native account directories must exist, be canonical and be private
to their owner. Keep them outside registered projects and application work/state roots. The
executable must match its pinned hash. Gitjig does not read or copy account contents during setup.
The selected external Claude Code account remains distinct from Gitjig's direct Pi credentials;
normal external authentication refresh can write to that selected account store.

For the default-home route, also set `"nativeAccountHome": "/existing/native-home"` and set
`nativeAccountDirectory` to exactly `/existing/native-home/.claude`. That home must be canonical,
owned by you and not writable by other users; it need not be private or disjoint from unrelated
project folders.

Its `.claude` directory and `.claude.json` settings path remain outside registered projects and
application execution state. If `.claude.json` exists it must be an owner-private regular file
without links. Only the native Claude child receives this declared `HOME` and omits
`CLAUDE_CONFIG_DIR`; the application keeps its original `HOME` and working directory.

An explicit-directory connection instead gives the native child its private `agentDir/home` and the
selected `CLAUDE_CONFIG_DIR`. Native login/refresh may write to the shared native account and
`.claude.json`. Setup validates metadata without reading or copying credentials, creating account
files or performing login.

The account directory and declared default-home metadata are checked again before each native
request or summary starts. A changed permission or symlink refuses that launch without creating a
client. Restore the canonical private account directory, then explicitly retry; the account contents
are not copied or rolled back.

A failed automatic summary can appear as a generic “Compaction cancelled” message; that message
alone does not identify the underlying cause.

Create `agentDir/claude-bridge.json` with this fixed configuration.

```json
{"askClaude":{"enabled":false},"provider":{"strictMcpConfig":true,"autoMemoryEnabled":false}}
```

An optional host `.pi/claude-bridge.json` must have the same fixed policy. No helper, plugin,
arbitrary environment or executable extension selection belongs in startup setup. A saved bridge
plus execution runtime requires an explicit Docker configuration directory, so Docker uses its
declared route independently of the Claude account.

The installed launcher fixes TMPDIR to the owned application artifacts directory before startup. The
normal source/npm entry also selects that directory automatically; a low-level embedding host must
establish it before loading a session. A running process cannot switch this context. An incompatible
source entry reports a relaunch requirement. Explicit legacy `--model-profile` remains a separate
execution route; it does not convert captured application work.

## Check the saved runtime from the command line

To verify the saved engine connection and image, run `gitjig setup check-runtime`. For a separate
application home, add `--home /absolute/path`. Use `gitjig setup inspect` first if you want to
review the saved settings without contacting Docker.

The check uses the saved executable, configuration directory, context and immutable image. It
requires an explicit configuration directory and ignores Docker settings from your shell. A
runtime override in another session stays separate. The command starts no container, pulls no
image, runs no model and leaves settings and work unchanged.

Exit 0 returns the checked route in `runtime`, the engine's `engineVersion` and the local
`imageId`. A repository digest and the local image ID can differ. Isolation, shared paths and
project tools still need a real execution check.

Exit 2 reports the failure on standard error. If the engine is unavailable, check that it is
running and review the saved context. If the engine responds but the image is unavailable, open
`/setup runtime` in a conversation to select or build an image for that context. You can also
enter an existing image ID manually with `gitjig setup edit`. If settings changed during the check,
inspect them again before retrying.

## Inspect or replace startup settings

Use `gitjig setup inspect` to inspect saved setup. Use
`gitjig setup save --file /absolute/private/setup.json` to save a version 1 object. Use
`gitjig setup clear` to remove its future selections. These commands do not recover work or start an
engine, model or account login. They can repair invalid setup while retained work remains unchanged.
In the UI, `/setup` opens the settings actions with inspection selected.

Choose **Connect an existing Claude Code login** for the guided connection, or use **Edit advanced
Claude bridge fields** for explicit paths and executable pins. The runtime-specific field editor
below can save and apply execution settings without restarting.

In the UI, `/setup save` opens the advanced whole-object JSON editor. After Save or Clear, the
terminal shows whether you can apply a saved runtime now with `/setup runtime` and which changes
need a restart. The settings-only CLI points to `/setup inspect` in a normal session to check its
effective settings. A startup path-overlap error names the setting and the project or application
storage it overlaps.

Use `gitjig setup edit` with the same application home to replace that path. Cancel preserves the
saved file. Save and `/setup clear` refuse if the source conversation or original setup changes
while the action is pending; reopen `/setup` to retry. Duplicate JSON keys are rejected. Explicit
repair can replace invalid JSON, but it cannot bypass file ownership or permission requirements.

If only the saved Docker executable or configuration directory is gone, the UI still opens: the
execution environment stays off, the saved file is kept, and a notice points to `/setup runtime` and
automatic setup. If a saved Claude path is no longer available and the normal UI cannot open, run
`gitjig setup edit` in a terminal. Use the same `--home PATH` if you normally supply one.

This settings-only screen opens the runtime or Claude field form without starting requests or an
account. It preserves existing values and resource limits; runtime Save applies on the next normal
launch. Close settings and start gitjig normally after saving. The normal app still applies runtime
field changes immediately. Editing does not refresh an executable pin automatically.

Complete Save still checks all saved components. If both runtime and Claude prerequisites are
unavailable, choose **Repair runtime and Claude together**. If the normal app is still open, use
`/setup combined` or choose the same action from `/setup`; you do not need to close it to prepare
the repair. Edit each component and keep its changes for the combined review; those steps do not
save the file.

Then choose **Review and save all changes**, inspect the complete before/after settings, and
explicitly save for normal startup. The running terminal then shows the runtime and bridge actions
separately. Keep editing returns to the draft for correction; leaving asks whether to discard it
without changing saved settings. Both components and their compatibility must pass validation before
the final save.

No JSON editing or reset is needed for supported fields. Malformed JSON or unsupported fields still
require the model-free `gitjig setup save --file ...` or an explicitly chosen `gitjig setup clear`.

Use `/setup inspect` to see separate runtime and bridge statuses above their saved and effective
values. When both changes are pending, `/ready` shows both. Select the runtime row to review the
saved settings and choose whether to apply them now. Select a relaunch row to see how to reopen the
same home and conversation. A runtime-only replacement does not require restarting the app; bridge
changes, including removal, do.

Missing or invalid inspection context is never reported as applied. Use `/settings inspect`, or
**Inspect effective values and sources** in `/settings`, to compare application and approved project
preferences without editing. Omitted preferences use product defaults. Role-model edits refuse if
the original conversation or role preferences change during selection; reopen `/role-model` to
review the current values.

An explicit runtime invocation takes precedence at launch; its difference from saved settings does
not itself require a restart. An explicit runtime field Save can replace that selection in the
running process and persist the new selection. Passing the original invocation options again on a
later launch still applies those explicit options. An external model profile keeps its own
account/model route.

Unrelated application model/account diagnostics remain available for inspection and future defaults,
but do not replace the next action for that external profile.

Login/logout, direct model configuration and account inspection work before execution setup. Invalid
saved bridge setup leaves compatible direct model management available with a repair diagnostic.
Catalogue availability does not establish provider entitlement. Normal execution still needs its
applicable workflow and delegation conditions.
