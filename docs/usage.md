# Usage

Run `gitjig` in a terminal. Press Ctrl+G for the command menu or type `/ready` to see the next step
for this conversation. You can ask a question without a project or Docker once you have a model and
account. Open `/project` when you want to work with files.

| I want to… | Open |
| --- | --- |
| Create or select a project and set up execution | [Project and runtime](#project-and-runtime) |
| Sign in or choose the model for a conversation or role | [Models and credentials](#models-and-credentials) |
| Start a conversation, find commands or change the interface language | [Conversations and managed changes](#conversations-and-managed-changes) |
| Request a reviewed change, inspect files or deliver a result | [Managed changes](managed-changes.md) |
| Check what happened to a request | [Conversation commands](session-commands.md) · `/inputs` |
| Continue after interruption or repair failed verification | [Work recovery](work-recovery.md) · `/work` |
| Check a limit or change a startup default | [Execution limits](limits.md) · `/settings limits` |
| Use Git or inspect hosting rules directly | [Local checks and repository rules](#local-checks-and-repository-rules) |
| Keep working toward an objective | [Goals](goals.md) · `/goal` |
| Diagnose a startup or submission failure | [Entry errors and recovery](#entry-errors-and-recovery) |

Run `gitjig --help` for the command reference or `gitjig guide` for the offline user guide.
You can read `gitjig guide --topic startup` even before setting up a model or opening a conversation.
For a source build use `node dist/cli/entry.js` in
place of `gitjig`. A prepared installation supplies its launcher. See
[installation](installation.md).

## Project and runtime

### Choose the project folder

Use `/project` or Ctrl+G then J. Selection applies to this conversation and preserves history and
the draft. Keep the canonical application home outside registered projects. Selecting a project
grants no execution or repository permissions.

- **Existing folder.** Choose a registered project or **Register a project**. Type or paste the
  full path, or leave it blank to use the launch directory shown in the prompt. A private Claude
  bridge directory does not change this suggestion. Type your own project ID or leave it blank to
  accept the suggested name. If a suggestion cannot fit, review the full value before accepting it.
  Correct invalid paths or project IDs in place. Closing before validation finishes
  cancels the pending registration and returns to the list.
- **New folder.** Choose **Create an empty project folder**. Enter a valid name and review the
  destination. The default is under the launch directory or, inside a Git repository, beside the
  outermost repository. The parent must exist and the new folder must be absent. Gitjig suggests an
  ID for the name, including Korean names. **Edit project ID** accepts letters, digits, hyphens and
  underscores. Confirm creation and registration, then let the normal selection checks attach the
  folder.
- **New conversation in a registered project.** Use `/new project` for the current project or
  `/new project my-app` for the project registered as `my-app`. Neither creates a folder or Git
  repository.

Keep project folders separate from [registered local Git receivers](integrations.md#select-or-register-a-local-bare-receiver).
Neither folder can contain the other.

Cancelling before creation makes no folder. If a later step fails, inspect the named folder and
registration before trying again. Gitjig leaves both in place and starts no work. A successful
registration survives a failed selection or screen refresh.

### When the selected project cannot change

If a selected folder is unavailable, follow `/ready` to restore it or select another project. Active
work, pending input or an unfinished goal can hold a switch. The activity row identifies the
destination and error shortcut.

- Choose **Review retained requests** to inspect delivery. **Refresh recovery choices** reads
  unavailable records again while keeping the intended destination.
- Choose **Open goal recovery** for an unfinished goal. You can also open the new project in an
  independent conversation and leave the goal in its original project.
- If a delegated task starts while recovery is open, your next choice refreshes the menu. Inspect
  its linked work. If the work becomes unreadable, refresh or open the destination in another
  conversation.

A child can finish before cleanup is confirmed. **Recorded completion needs reconciliation** means
the result wait is unresolved. Inspect it through `/error` or `/work`. Selecting a project neither
clears the wait nor retries cleanup. Older accepted results can release their original wait once
resources settle, without repeating the task. After resolving the hold, choose **Retry switching
this conversation to …**. See [project switch recovery](work-recovery.md#finish-a-project-switch).

### Send your first request

1. Type your request and use the displayed submit key. **Setup needed** leads to **Set up this
   request** or directly to runtime settings if only execution setup is missing.
2. Follow the recommended step. **More settings and details** includes optional configuration.
   Escape or **Return to request** brings you back to the original draft, including when you return
   after a previous response.
3. For a project runtime, choose **Check connection and image first** if you want a Docker metadata
   check. **Save and apply runtime** returns you to the draft in the same terminal. Your first
   project request still checks the actual environment.
4. Use the send key shown after setup to send the draft. If setup calls for the original external
   model profile, use the recommended command to reopen this app home and conversation, replacing
   the example path with your private file.

In a ready project conversation, **Choose how to give your request** offers **Return to draft**,
**Return to conversation · write a prompt** for an empty editor, or **Managed task · review a
request before starting**. Outside a project, **Return to your draft** opens the editor. **How
prompts and managed tasks work** explains the difference. Choosing a route sends nothing. Existing
work, goals and submitted requests keep their original recovery controls.

### Read the next action

Open `/ready` or press Ctrl+G then T. The first row follows the current project, account,
conversation model and runtime. If the request starts or a prerequisite changes, selecting an old
recommendation refreshes the menu. Choose again for the current state. Escape returns to the
conversation.

- **Ordinary request.** Select the active request to return while it prepares, waits, responds or
  cleans up. A single failed queued request opens with its diagnostic. For several requests, use the
  list. Selecting the first model returns to the original request if still current. Choose Retry
  separately.
- **Goal or managed work.** Open the goal for its next action, including runtime setup. For a held
  change, open the original work and choose **View result** for recorded diagnostics if its current
  assessment is unavailable. Cancellation has a separate review.
- **Active runtime.** Choose runtime preparation, review a pending saved runtime or edit the
  configured runtime. **Inspect current runtime** shows the active profile. The editor checks staged
  settings until you choose **Save and apply runtime**. Use `/setup runtime` for common fields or
  [startup setup](startup.md) for bridge and resource settings.
- **More settings and details.** Compare account routes, current and future model settings,
  language, saved startup settings, bridge details, local tools and repository tools. A saved bridge
  change may need a restart. A configured direct model can use the active runtime meanwhile. A
  pending startup warning appears separately when the active route is usable.

**Back to current setup** opens the overview. **Return to request** closes it. Both preserve the
draft and start no work. During a response, Escape interrupts while the hint is visible. During
cleanup, normal exit waits and preserves the response outcome. See
[request progress and interruption](session-commands.md#follow-a-request).

### Register from the command line

```sh
gitjig project register --home /absolute/gitjig-home --id example --root /absolute/project
gitjig local inspect --home /absolute/gitjig-home --project example
```

Read-only local inspection does not require a model or engine. Rules and project protection remain
readable when saved agent setup needs repair. Rule inspection reports the optional runtime as
configured, unconfigured or unavailable, including whether it came from saved settings or a complete
explicit override. Unavailable settings include repair guidance; a configured runtime still needs
execution preflight.

Invalid explicit runtime options are refused. Save execution setup once with
`gitjig setup save --file /absolute/private/setup.json`; see
[Application startup setup](startup.md). A complete invocation override requires an absolute trusted
`--docker-binary`, an explicit `--docker-context`, and an immutable `--image sha256:…`. Use
`--docker-config-directory` to select its Docker configuration directory. A saved Claude bridge
requires this directory even for a local check that runs without a model.

The override replaces the whole saved runtime. The selected backend must enforce the required
work/scratch mounts, protected paths, execution restrictions and cleanup. The separate Interactive
runtime installer can prepare Colima and build the image; metadata editing and Save alone do not
create an engine. See [execution images](runtime-image.md).

`doctor` reports missing prerequisites. It does not provision a daemon or certify restriction
enforcement. Without an engine context, `doctor` checks application prerequisites. With
`--docker-context NAME`, it also requires a reachable engine through `docker` on PATH. To check
the client, context and image saved for your application home, use
[`gitjig setup check-runtime`](startup.md#check-the-saved-runtime-from-the-command-line).
Colima is one tested backend;
Docker-compatible backends must satisfy the same execution restrictions. See
[Capabilities and limits](capabilities.md).

When a command names a retained checkpoint, use its original operation and project. A local check
continues through `local check` or `work resume`. A project investigation continues through
`conversation start` with its original project and retained model route. The error identifies which
checkpoint rule failed.

Plain `change prepare` captures the request without selecting a model. The CLI can also manage
conversations, cancel work, extend allowances and refresh the workflow criteria without starting
the saved model bridge. These actions retain normal startup recovery and private-path checks.
`change prepare --model-source application` selects the application model at preparation time.

## Models and credentials

Gitjig stores preferences, accounts and models in its own home. Stock Pi settings and credentials do
not configure gitjig. You can manage accounts and the model catalogue without a model turn or
execution engine.

```sh
gitjig auth status
gitjig auth login --provider PROVIDER --method api_key
gitjig auth logout --provider PROVIDER
gitjig models list
gitjig models default --provider PROVIDER --model MODEL
gitjig models scope --patterns '["PROVIDER/MODEL"]'
gitjig models roles
gitjig models role-set --role reviewer --provider PROVIDER --model MODEL --thinking high
gitjig models role-reset --role reviewer
```

### Sign in and choose a model

The current and future-default model menus start with models for configured accounts, plus listed
current and saved choices. Choose **Browse all providers** before searching for a model from another
provider. Back or Escape from that catalogue returns to the shorter list. Without a configured
route, the full catalogue and account guidance remain available.

For configured accounts, a saved default comes first, then each provider's recommended model, marked
**recommended**. Other providers keep catalogue order in **Browse all providers**, where their
recommendations are also marked. A provider you customized in model configuration shows no
recommendation. These views do not check access or limit explicit `/model provider/model` choices.

Account menus show each provider’s sign-in method names, including the distinction between an API
key and a subscription sign-in. `/accounts` shows local saved sign-in and model-configuration
credentials in a read-only view. It does not check provider access.

On a first sign-in, `/login` also chooses a model: when the current conversation has no model, no
default model is saved and you have not customized that provider in model configuration, gitjig
selects the provider's recommended model if the catalogue lists it and saves it as the application
default. The notice names the model; change it with `/model` or `/model-default`.

Otherwise sign-in leaves model choices unchanged; with a saved default, `/ready` offers to review
it. `gitjig auth login` saves only the credential. If the provider refuses saved sign-in credentials
on a request, `/ready` names the refusal and recommends signing in to that provider again until you
save new credentials or choose another model.

If activity or a retained request prevents account changes, `/login` and `/logout` explain the hold
before asking for account details. Open the named blocking conversation or its offered recovery
controls to review it. Your command and the other conversation's draft stay intact. Return to the
original conversation and choose login or logout again when ready.

Reviewing a hold never starts authentication, even if the hold clears while the review is open.
`/ready` marks held direct-account setup and keeps an independent Claude Code account route
available. Within goal setup, retained requests can be inspected without opening another copy of the
goal menu.

Login also accepts `--method oauth` where Pi offers it. Logout removes the application's stored
credential; it does not claim upstream token revocation. Model discovery describes the catalogue,
not provider entitlement. Use `models configure --file ABSOLUTE_PRIVATE_JSON_FILE` for admitted
compatible endpoints and `settings inspect` to inspect effective preferences.

UI equivalents include `/login`, `/logout`, `/accounts`, `/model`, `/model-default`,
`/scoped-models`, `/thinking` and `/role-model`. Cancelled dialogs preserve the command draft.
`/scoped-models` offers staged catalogue/pattern additions and indexed removals. Save applies the
application cycling pool; Cancel keeps the old file.

Pi patterns, wildcards and `:thinking` suffixes remain supported, and a direct JSON array is
available for advanced use. An empty pool makes `/model-next` unavailable. Scope does not change
current choices or model defaults.

`models configure` replaces the complete custom model configuration. Its input must be an existing
canonical absolute owner-private JSON file outside registered projects. A missing file, invalid
UTF-8 or duplicate keys leaves current settings unchanged. An explicit `{"providers":{}}` file
clears custom model configuration; it does not remove separately stored sign-in credentials.

### Settings and role overrides

`/settings limits` shows the [execution limits](limits.md) captured when this process started. It
includes the source of each value and the supported range. Viewing limits leaves work, usage and
permissions unchanged.

`/settings` offers plain boolean, enumeration and numeric values. Model defaults open the paired
model picker; `/settings modelThinkingLevels` stages per-model requested levels and reset
operations. Entries for models no longer in the catalogue can still be removed. Reset removes the
application entry. Project overrides are shown separately and can remain effective after an
application save.

A changed preference file or conversation during editing requires reopening the form. Explicit
`/settings KEY JSON_VALUE` remains available for advanced values.

Role overrides apply to future role launches. An unset role inherits that work's captured model
baseline. They do not change a dialogue's selected model, an existing work baseline or a running
binding. A new `change start` without `--model-profile` captures the application default; a paired
`--provider` and `--model` selects an explicit application baseline, with optional `--thinking`.

Existing application work resumes using its retained baseline even if the global default changes. It
rejects a conflicting `--model-profile`.

After a model context limit on application-managed work, the result can point directly to the role
required for the next stage, such as `/role-model adjudicator`. Model choices show the catalogue's
context window and maximum output in tokens. If the role has an override, choose **Use each work’s
captured model** to remove it, including when the model catalogue is unavailable.

The change affects future launches of that role across the application. Provider access and
successful execution are verified at their own boundaries. Review the original work and its
remaining allowance before resuming.

### Explicit model profiles

Plain `change prepare` remains model-free and requires an explicit profile when later driven. Add
`--model-source application` to capture an application baseline during preparation. Existing work
without an application baseline cannot silently acquire current defaults: supply its explicit
profile. Project execution still needs saved setup or complete runtime operands.

Explicit external model profiles are owner-only JSON files outside registered projects. Preserve the
existing credential store; do not put credentials in a project repository. The selected OpenAI OAuth
form is:

```json
{
  "provider": "openai-codex",
  "modelId": "gpt-6.1-sol",
  "native": {
    "kind": "pi-oauth",
    "authPath": "/absolute/private/pi/auth.json"
  }
}
```

The profile reuses the specified existing Pi OAuth login. The profile and referenced credential file
must be canonical owner-only regular files. Missing credentials refuse with a recovery message;
there is no automatic model or account fallback.

Claude uses the explicit `claude-bridge/claude-opus-5-5` selection and `installed-claude-bridge`
native profile. That profile also declares private startup directories and a pinned executable. Use
[Startup setup](startup.md) for its directories, executable identity and fixed configuration. Merely
installing a bridge does not grant project or repository authority.

See [provider integration](providers.md) for account modes and provider-specific limits.

## Conversations and managed changes

Use the conversation for questions, investigation and coordination. For a change with a separate
candidate, checks and independent review, see [managed changes](managed-changes.md). Start with
`/change start`, inspect with `/result`, and keep the same work ID for [recovery](work-recovery.md).

For a response in progress, [conversation commands](session-commands.md) explain the status row,
interruption and retained requests. Press Shift+Up for the immediate parent. Shift+Down opens the
only accessible child or a tree when there are several. Each pane in split view keeps its own draft
and history. Moving through conversation history leaves the Git checkout unchanged.

### Open a conversation

Use `conversation ui --home PATH` with an optional `--model-profile FILE` and optional
`--conversation ID` or `--project ID`. Opening the interface needs no model or engine. Project
execution needs [runtime setup](#project-and-runtime). The source/npm launcher selects its own
temporary directory. To run directly from the build, use the following commands.

```sh
node dist/cli/entry.js setup inspect --home /absolute/gitjig-home
node dist/cli/entry.js conversation ui --home /absolute/gitjig-home
```

The installed launcher supplies its bound home and artifacts directory automatically. The source
home is selected by `--home`, then `GITJIG_HOME`, then `~/.gitjig`.

Without routing options, gitjig opens the last conversation you selected. If it was archived or
deleted, gitjig opens the most recently used accessible conversation; if none exists, it creates
one. Opening preserves its draft and model choice and does not resume work. Its history and recorded
status remain visible. Use `/resume` or Ctrl+G C to choose another conversation, and `/new` to
create one.

`--conversation ID` selects an exact existing conversation; `--project ID` or an external
`--model-profile FILE` without a conversation creates a new context. An existing external-model
conversation can be inspected without its profile; execution requires the matching profile or
deliberate model selection. If you interrupt profile loading before the conversation is created,
gitjig keeps your previous selection, including both panes of a split view.

Use `/new` or Ctrl+G N to open an independent conversation. Choose **Current project** or
**Unbound control conversation**. Use `/new project` and `/new root` to select these directly.
In a project conversation, **Another registered project…** lists the other projects by ID and
folder. You can also use `/new project PROJECT_ID` from any owner conversation. When choosing a
destination from the list or naming it by ID, its registered folder must be available.
The new conversation uses the destination's saved model defaults. Switching projects in an
existing conversation with `/project` keeps that conversation's model selection.

With a plain request or `/change start REQUEST` in your project editor, Ctrl+G N also offers
[a copy of the draft](managed-changes.md#make-the-next-change) in the same project or another
registered project. Both copies stay unsent. Shell commands and other slash commands are excluded.
Without a current project, `/new` opens an unbound context and `/new project`
asks you to select a project or specify its ID.

The header shows the actual project and model before execution. Existing histories, drafts, work,
goals and obligations remain with their original conversations. If existing work or a result wait
holds a project change, open `/error` and choose the action that names your selected project, such
as **Open my-app in an independent conversation**. To register a new folder separately, open
`/new root` and then use `/project`.

Opening an independent conversation does not acknowledge results, clear cleanup obligations, retry
work or cancel it.

### Find or correct a command

Use `/guide` to read the English documentation included with your installation. Search by
topic name or filename without `.md`. Use `index` for the opening page.
Escape returns to the selected topic, then closes the
guide. Examples and links are plain text. Reading the guide starts no work.

Use `/help` or Ctrl+G then `/` to search by command name or description in the current interface
language. Command names and literal arguments stay the same in both languages. Enter runs the
selected action through its normal dialogs; Close or Escape runs nothing. Existing Ctrl+G letter
navigation remains available. Menu-based discovery preserves your editor draft, including text that
looks like a slash command.

Close command search and press Ctrl+Shift+F in the conversation to search its displayed messages.

If a slash command is unknown or has invalid syntax, your input stays in the editor. Use the
suggested name or command syntax when shown, or open command search with Ctrl+G then `/`, using your
configured command key. This leaves any earlier operation error available through `/error`. To send
a request that starts with a literal slash, type `//` at the start.

In command search, use ordinary words to find an action or a slash-prefixed name such as `/login` to
find a command. Enter opens the selected command's normal controls. The declared
`/result --delegated` action opens delegated results even when your conversation also has a managed
result. Other arguments, such as `/login openai`, must be typed in the conversation editor. Closing
search preserves your existing draft.

The conversation editor also suggests commands by their localized descriptions when no command name
matches your single-word slash query. Selecting such a suggestion inserts its canonical name without
running it; submit again to act. Name completion keeps its existing behavior. `/session` opens
scrollable read-only details with localized session captions and usage labels.

Original captured-file context rows keep their existing wording. Usage can include copied context
and other branches of the same native history; it is separate from current context estimates and
billing. Opening session details from command search preserves your draft.

If you cancel a slash command before it accepts the editor submission, the exact command remains in
the draft. Press your submit key again to reopen it, or edit the draft to continue with something
else. A cancellation can show a more specific outcome, such as discarding staged settings.

Use `conversation list` and `conversation inspect` to identify the intended conversation. The
conversation picker selects a different conversation; the history picker selects a branch within the
current conversation. An unrelated project conversation can require a different runtime profile.

### Language and reporting

You can give requests in your preferred language. Agent progress, clarification questions and final
replies use your conversation language; you can explicitly request another reply language. Agent
working records, internal task reports and review results use English and retain the original
request alongside its interpretation. English automatic continuations do not change your reply
language.

Use `/language ko`, `/language en` or another language tag to save this conversation’s
reply-language default; `/language` opens its field and explains scope. The saved choice applies
from the next model request and survives compaction and restart. `/language auto` returns to
interpretation of retained human input. A new explicit request for one response can override the
default without changing the saved setting.

Context clone/fork copies the preference; unrelated conversations keep their own. Code, paths,
quoted source and requested localized product content keep their intended text.

Supported interface copy follows a fixed Korean or English reply-language choice, including regional
tags such as `ko-KR` and `en-GB`. In `auto`, the model interprets your human conversation while the
interface uses the system locale captured at launch (`LC_ALL`, then `LC_MESSAGES`, then `LANG`, then
the host locale). `C` and `POSIX` use English.

Other reply/system languages fall back to English interface copy while keeping your reply-language
preference. `/ready` and `/language` show the interface source. If your conversation is Korean but
the system locale is English, use `/language ko` for Korean labels. No model call or character-based
language guess selects UI copy. See [Capabilities](capabilities.md) for the current translation
scope.

An assigned agent submits its English result with `conversation_report` and answers you separately
in your conversation language. The coordinator reads the report, not your final reply. Missing or
stale reports leave the assignment unavailable; they do not turn your reply into a successful
internal result. History navigation, compaction and native Bash do not replace a completed task's
report.

## Local checks and repository rules

### Local Git and check results

Use `/local` for selected-project Git status/history, plain convention fields, staged preparation,
isolated checks, retained original-check continuation, candidate recording and historical commit
audit, or the CLI entries in [Local development](local-development.md) to configure
branch/commit-message conventions and prepare staged changes without an agent task.

`local recommend` prints optional rules; `local configure` applies an explicit profile at the
inspected revision. `local prepare` checks those rules and reports each outcome. It does not commit
or substitute for tests and review.

Use
`gitjig local git --home /absolute/gitjig-home --project example --git-binary /absolute/trusted/git`
to inspect a registered Git worktree. The JSON result separates index and worktree status, retains
rename origins and untracked/conflicting paths, and lists up to ten recent commits. Unborn and
detached branches have explicit states. Register the exact canonical worktree root; linked worktrees
are supported. This command works without a model, execution engine or valid saved startup setup.

Keep repository configuration stable and stop configuration-changing tools during inspection. This
native Git entry is not an execution sandbox. Preflight refuses configured clean/process filters and
partial-clone/promisor routes, but a concurrent configuration replacement can introduce a helper
before a later drift refusal. That refusal does not prove that no helper ran or external action
occurred.

Use trusted Git directly for unsupported repositories. With stable configuration, inspection leaves
the index, branch and work files unchanged. It issues no fetch, stage or commit command and does not
approve a change. Submodule contents and ignored files are excluded; upstream names are local
observations.

Non-UTF-8 output, incomplete output, more than 16 MiB of combined output per command, commands
exceeding five seconds, and observed drift refuse with recovery guidance. The observation is not an
atomic snapshot; inspect again after further edits. A general commit/push gate remains unavailable.

`local check` runs a supported actor-neutral check with its explicit project/runtime inputs. It does
not require an agent plan or review transcript.

Use `local evidence --project ID --work W --git-binary /absolute/trusted/git` to compare original
successful /work command evidence with a fresh full source capture and staged raw blobs/modes.
CURRENT is source/index correspondence, not test adequacy or commit authorization. STALE preserves
the old result as history. Missing/uncertain/scratch-dependent evidence refuses.

See [Local development](local-development.md#inspect-check-correspondence) for input scope, recovery
and the remaining commit boundary.

### Repository management

Use [`/repo inspect`](repository-inspection.md) to check current GitHub.com, Gitea or GitLab
rules without registering a target. For native existing-setting updates and explicit protection creation, use
[Gitea/GitLab configuration](repository-configuration.md). Those native profiles remain separate
from the GitHub configuration paths below.

Use `/repo` (also linked from `/ready`) for target registration, explicit current branch-policy
observations, staged common settings, retained-plan inspection and explicit
preview/apply/audit/reconciliation through the existing journal. Credential prompts ask for a
private file path, not token text. See
[repository configuration](repository-configuration.md#use-the-terminal-interface).

Use `/repo register` to open repository registration, `/repo targets` for registered identities and
resource tracking, `/repo integration-targets` for source branch targets and registration, and
`/repo merge-targets` for PR targets. `/repo merge OPERATION_ID` opens one retained PR merge's
original recovery controls. After preparing a PR handoff, choose **Review retained PR handoff** to
open that exact record.

Closing keeps the preparation and returns to the PR target list. From `/result WORK_ID`, **Review PR
handoff history for this work** opens only that work's PR records, separately from branch delivery.
`/repo merge WORK_ID history` opens the same history directly when the original work and source can
still be verified.

Reading a handoff sends nothing; native observation and any further preparation keep their separate
reviews and confirmations. These entries preserve each operation's existing reviews, credentials,
authority and confirmation requirements.

### GitHub targets and policy

Use
`repo register-target --home HOME --provider github --owner OWNER --repo NAME --credential-profile FILE`
to observe the current GitHub User/repository IDs and visibility without writing target JSON. GitHub
remains fixed to GitHub.com; a custom API base refuses. For Gitea/GitLab, supply their explicit
canonical HTTPS `--api-base`.

Alternatively retain the private `--target-profile FILE` entry, without mixing provider flags.
Registration stores an identity and does not activate configuration writes or establish authority.
`repo targets --home HOME` and `repo plans --home HOME [--target TARGET_ID]` discover retained
records without dispatch or recovery.

See
[configuration discovery and recovery](repository-configuration.md#find-retained-targets-and-plans).

GitHub `repo recommend --branch NAME` prints an editable recommendation without credentials or
mutation. For an existing registered target, use [`repo guide`](repository-inspection.md) to
read visible branch requirements with the registered account. This read needs no repository
administration rights. To manage settings, customize the supported fields and use the owner's
`repo preview`, `repo apply`, `repo audit` and `repo reconcile` commands. Keep private configuration
and credential profiles outside registered projects.

The GitHub native mutation adapter is limited to the declared public, personal-user-owned, nonfork
GitHub.com profile. Private, organization and app profiles retain their explicit read/preview or
unavailable limitations. In the ordinary credential route, private GitHub plans with proposed
changes remain inspectable and link through Registered targets to **Inspect current branch policy**.

If GitHub ruleset creation is interrupted, run `repo reconcile` on the original plan.
Gitjig keeps the ruleset ID and node ID from the creation response. A same-name replacement
cannot satisfy that request. If the response was lost, a matching generated name and settings
can confirm the current values and let you finish the remaining merge settings. They cannot
authorize editing the rule. To change a rule with verified creation evidence, pass its original
plan ID to `repo preview --owned-creation-operation` with the revised profile.

When reconciliation leaves a confirmed rule and a pending merge setting, review the same plan
and explicitly apply the remaining setting. Recovery sends no writes. If an older interrupted
plan still shows `PARTIAL`, choose **Reconcile original request (read only)** in `/repo` or run
`repo reconcile` again. If the criteria changed, keep the confirmed result and use
`repo preview --continuation-plan` with a profile for the remaining settings.

Plans with no proposed changes can still confirm the current values through a read-only Apply.
Internal same-account review is not a separate-account GitHub approval. Ordinary landing and
discretionary override require their actual corresponding account authority and explicit delegation.

## Installation lifecycle

Use [Installation](installation.md) for prepared-bundle staging, activation, recovery and removal.
The installed bundle launcher's `gitjig health` checks assets; `gitjig health --loaded` checks the
loaded SDK. Source and npm installations do not provide `health`. Health does not grant task or
repository authority.

## Noninteractive input limits

Use the existing structured `conversation start --project ID --message TEXT` and
`work resume --work W --message TEXT` commands for selected-project investigation and retained work.
Their execution prerequisites and workflow gates still apply. The parser accepts named option/value
pairs; it does not read stdin, accept positional prompts, `--message=...`, or an option terminator
(`--`).

An option value beginning with `--` is refused. Projectless dialogue is available in
`conversation ui`. A projectless goal can also run through the explicit `goal run`/`goal resume`
workflow. Generic positional-prompt print/one-shot aliases and Pi JSONL/RPC compatibility are not
supported.

## Persistent objectives

Use `/goal create` in a conversation to define an objective and completion criteria, then
`/goal start` to begin. If you open a form or confirmation from the goal menu and close it without
making a change, you return to that menu. Goal state, progress and consumed allowance survive
restart; execution resumes only by an explicit owner action. See [Goals](goals.md) for the UI and
command line.

## Entry errors and recovery

### Application home

A home error identifies the affected path. `FOREIGN_HOME` means the nonempty directory has no
recognized ownership marker, or its marker cannot be verified. Inspect its contents before changing
anything. Do not invent a marker or delete existing files to bypass the check. To use a separate
home, select a new dedicated directory:

```sh
gitjig conversation ui --home /absolute/empty-gitjig-home
```

`UNOWNED_STATE` identifies an unsafe type, owner, permissions or noncanonical directory. If a parent
path is an alias, inspect the reported resolved path and use the canonical application home. A state
or artifacts subdirectory is not a replacement application home. Leaf symlinks remain unsupported.
`OWNER_BUSY` means a controller or unresolved ownership record still holds the home.

Close the live controller; verify its producer has stopped before explicit maintenance. Do not
delete a live owner's records.

### Draft storage

For an ordinary send, the original text leaves the editor when the request is recorded. If the
storage write fails during submission, the request stays in the editor and can be sent after storage
is available. If delivery needs review after the request was recorded, use the error shortcut to
open **Review original request**, or find the recorded request in `/inputs`.

If the editor says **Draft unsaved**, keep the terminal open. Free space on the application’s
storage if prompted. Use the displayed error shortcut and choose **Retry saving this draft**. A
successful save keeps the text in the editor for a later explicit send.

## Choose recovery after an error

Open `/error` or Ctrl+G then E. **Error details** includes the diagnostic, recovery guidance and
available work and run IDs. Scroll with the arrows or PageUp and PageDown. Large fields show when
content is shortened. Enter, Escape or **Return to recovery options** returns to the choices. Escape
again returns to the conversation.

Inspection changes no draft, sends nothing and extends no allowance. A failed command alone does not
imply an unsaved draft. The shortcut works even if saving fails. A submitted request's failure
remains visible while you write a separate draft. Reopening restores that response failure when the
original request and attempt are still current. Use normal inspection commands for other retained
work.

### Locate the request or operation

- **Review original request** opens the exact input associated with the error, including a single
  identifiable interrupted request on the current work after reopening. **Review retained requests**
  opens the list. Closing a record returns to the original choices while the record and error are
  current. Lists in `/work` and `/inputs` retain the selected record while listed.
- **Open setup and readiness** leads to `/ready`. For a single interrupted request choose **Review
  the original interrupted request**. An identifiable request needing reconciliation also opens
  directly. A single recorded startup failure before dispatch can offer **Review the original
  request and its failure**. Otherwise use the list.
- `/ready` opens `/work WORK_ID` for retained managed work. If it cannot identify one item, use the
  list or the available setup and project choices. `/error` can open the original work, pending
  inputs or goal even when no exception text was recorded. An empty goal inspection offers creation
  without execution.
- Local check, publication, branch integration and PR merge screens link to original work for
  cleanup and allowance inspection. For an unreadable work or shared allowance, `/work` gives the
  original ID. Close that diagnostic to return to the previous list page or screen.
- **Refresh recovery choices** rechecks unreadable requests or assignments. The original error and
  other actions remain available. You can also refresh after leaving queued-task cancellation
  without cancelling.
- For a [held project switch](work-recovery.md#finish-a-project-switch), recovery keeps the intended
  project. A changed dependency leaves its old reason in error details. Retrying shows the current
  reason and options. Missing projects, repository identities and source branches offer their
  registration screens.

### Decide whether to continue

When gitjig can verify that the original stopped before model dispatch with allowance remaining, its
review can offer **Continue original request**. This is also available from `/inputs`. Read the
original request and choose the continuation explicitly. See
[delivery status and reconciliation](session-commands.md#review-a-retained-request).

The retry first checks the model. Escape during that check cancels preparation and keeps the
original request. You can inspect the error while the retry runs. Its setup shortcut returns only
once the retry ends and the original failure is still current. **Previous error** identifies a
retained diagnostic whose message is no longer active. Successful retry and cleanup, or withdrawal
of the original, moves its error into this history.

For a missing Docker context choose **Correct the Docker context**. Cancelling a settings action
returns to the same error menu. Applying settings opens the original request review if it remains
eligible. If the record changed or cannot be read, the terminal confirms the settings save and
leaves the request for a new review. Retry and withdrawal are separate actions. Reopen a recovery
choice after a newer error or a change in conversation or model scope.

If execution status is unknown and `/error` has no matching work or request record, it opens a
read-only explanation. Closing it keeps your draft and the unresolved status. A referenced record
that cannot be read instead keeps its refresh and inspection choices.

Cancelling a prerequisite registration returns to the staged form while its conversation and project
remain unchanged. Cancelling a nested action in `/ready` returns to the overview; earlier saved
changes remain applied. Work lists show status and request text before long identifiers.

External storage repair, original private profiles, native authentication and remote CI still need
their stated external actions; an entry point does not certify that a blocker has been resolved.

### Earlier requests and delivery holds

If an earlier request received by gitjig is still pending when you press Enter on a new draft in an
idle conversation, gitjig opens the earlier requests for review. Your new draft stays in the editor.
Escape returns to it. If you open **Configure execution runtime** from an earlier request, applying
or closing setup returns to that request’s review. Retry still needs a separate decision after a
runtime is active.

Retry and withdrawal apply only to the earlier request you explicitly review and select. When that
request stopped because Docker could not find its context or gitjig could not use the image’s file
helper, its recovery actions let you correct the context or choose an image. Closing setup returns
to the same request. If you saved the runtime, leaving the review keeps the new settings and the
original request pending.

If you fixed the cause elsewhere, you can retry directly. Open its recovery actions and choose
**Retry original request** or **Continue original request** when ready.

A request can be **Not sent to model · recovery held** when its failed startup is settled but
earlier managed work still needs attention. If a request needs delivery reconciliation or its stored
session reference cannot be verified, choose **Inspect original work** when the retained request
names that work. This opens its recorded work and does not retry or withdraw the request.

`/inputs` shows the retained failure and current holds, and offers **Inspect blocking work** for
that original work. Inspection does not retry, withdraw or resume anything. In the work menu, choose
**Review managed change** to read its retained failure; closing the details returns to the same
menu. **Review resume** and **Review cancellation** show the proposed action for that exact work.

On the last page, choose **Open resume confirmation** or **Open cancellation confirmation**. The
confirmation defaults to **Back without changes**. The rows also show runnable chat commands, such
as `/change resume WORK_ID`; `/work WORK_ID` opens the recovery menu directly. Fix the retained
cause before confirming resume, which can use model credits and remaining allowance.

Cancellation retains history and cleanup obligations. Review the held request again through
`/inputs` after the original blocker is resolved.

### Feedback for an assigned task

An idle role input without a live response labels plain input as **task feedback** and shows its
original `/work WORK_ID` route. This describes the input, not task readiness: existing task status
and holds remain visible. Pending input, errors and active preparation keep their own guidance.
Slash commands and `!` shell drafts keep their command behavior; the feedback label applies to
ordinary text, including a `//` literal leading slash.

When you send feedback from a finished managed role, gitjig keeps the original input instead of
starting an ordinary response from that role. If you remain in that view without a newer draft or
cancellation, `/inputs` opens for review. Otherwise, inspect the retained input later through
`/inputs`. Review the retained text, then choose **Keep feedback and inspect original task**.

This cancels only delivery to the finished role; the feedback remains attached to the task for
independent assessment. The original work menu opens without resuming execution. When a finished
task has new feedback awaiting independent assessment, the work menu offers **Review resume**.

For a previously review-ready result, **Open result actions** also offers **Review how to resume
this work** when the same recovery conditions are met. Its review explains that assessment can use
allowance and may stop before implementation. If that screen cannot be opened, the notice identifies
the task where your feedback was kept and gives its exact /work command. Back keeps the input
queued.

Other recovery holds still apply; retry is not offered for a finished role. Recording feedback for a
role without a live response does not require a model selection, login or execution runtime. The
original task still requires its normal model, runtime, evidence and authority checks before it can
resume.

If the role, task, or role execution binding changes during file-context capture, the input is not
registered and its draft is kept.

If a direct delegated change stops and its existing instructions still apply, ask the coordinator to
resume the same task under those instructions. It can use the resume option from the original
assignment status once per eligible failed result. The resumed task uses its remaining allowance and
may reuse completed planning stages if their inputs still match. A recorded hold or an exhausted
allowance may still require owner action.

### Project capture and original setup

Project capture includes Git-ignored files. When an ordinary request stops at an unsupported
symbolic link, the terminal shows the original project-relative path and `/error` explains why
capture stopped. Move temporary evidence outside the project while preserving it. Functional source
links require a supported project layout.

After fixing the reported path, use `/inputs` to review and explicitly retry the retained request.
For managed work, resume the original work after correcting its reported prerequisite.

For retained managed work, `/ready` offers recovery actions for the original stage provider or
bridge. If settings are held, inspect the same original work or review cancellation and its effects
on delegated executions. The detail shows the action available now. For providers with whitespace in
their names, use the login picker and choose the original provider.

Cancellation does not guarantee settings become writable and does not undo previous effects. Resume
remains a separate reviewed action; recovery does not select a replacement work/model. For an
ordinary conversation with a missing Claude bridge, choose bridge setup or explicitly select another
current model.
