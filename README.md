# gitjig

Gitjig helps developers and agents take a software change from an initial request through checks,
review and delivery. It uses the official Pi coding-agent SDK.

| I want to… | Start here |
| --- | --- |
| Give an agent a change request and inspect its result | [Managed changes](docs/managed-changes.md) · `/change` |
| Inspect a working tree, run local checks or prepare a commit | [Local development](docs/local-development.md) · `/local` |
| Understand or configure the rules for a shared repository | [Repository inspection](docs/repository-inspection.md) and [configuration](docs/repository-configuration.md) · `/repo` |

Local and repository tools work independently of agent planning and review. You can open the
interface, manage settings and inspect a local project without running a model or execution engine.

**Early development.** Local Git and repository workflows have coverage gaps. Governed hosting
actions are GitHub-specific. Gitea and GitLab support native inspection, updates to existing
settings and explicit protection creation. These paths have been exercised with controlled API
fixtures. Live server qualification remains open. Check
[capabilities and limits](docs/capabilities.md) before assigning work.

## Use gitjig

On macOS or Linux, run the bootstrap from the source checkout. It can help prepare Node and npm
before building and registering the global command.

```sh
bash install.sh
gitjig
```

If you already have Node >=22.19.0 and npm, you can use `node install.mjs` for installation.
Prepared offline bundles currently target macOS ARM64. See [Installation](docs/installation.md) for
launch alternatives and [Requirements](docs/requirements.md) for feature-specific dependencies.

1. Describe your request in the conversation. `/ready` shows what the current conversation needs.
   Gitjig manages its own settings and accounts separately from stock Pi.
2. Open `/project` to create or register a project. For a managed change, use `/change start` and
   review the project and request before confirming. Project execution requires
   [runtime setup](docs/startup.md).
3. Inspect the candidate, checks and review in `/result`. Use `/work` to find the same work after an
   interruption. Review the [delivery options](docs/integrations.md) before moving files or updating
   a branch.

Press Ctrl+G for the command menu. The [user guide](docs/README.md) covers conversation controls,
[persistent goals](docs/goals.md), [execution limits](docs/limits.md) and recovery.

## How gitjig works

The same project and repository rules can guide people and agents.

```mermaid
flowchart TB
    User["Developer or repository administrator"]
    User --> Agent["Agent level<br/>Plan, challenge, implement and review"]
    User --> Local["Local level<br/>Inspect rules and run checks"]
    User --> Repo["Repository level<br/>Configure rules and explain requirements"]
    Agent --> Policy["Applicable project and repository rules"]
    Local --> Policy
    Repo --> Policy
```

An ordinary conversation can investigate or coordinate work. For a managed change, gitjig checks the
evidence for each step before allowing the next action.

```mermaid
flowchart TD
    Request["Request and project scope"] --> Plan["Plan → independent challenge → adjudication"]
    Plan -->|Accepted plan| Implement["Implement in an isolated workspace"]
    Implement --> Checks["Run required checks on the current candidate"]
    Checks -->|Pass| Review["Independent review and adjudication"]
    Checks -->|Fail| Repair["Repair substantive defects"]
    Review -->|Substantive corrections required| Repair
    Repair --> Checks
    Review -->|Exact mechanical remedy authorized| Nit["Apply and confirm the bounded remedy"]
    Review -->|No pending obligations| Ready["Review-ready change"]
    Nit -->|Required checks and confirmation pass| Ready
    Ready -->|Owner copies files| Copy["Review the complete file list<br/>and confirm a new destination"]
    Copy --> Files["Copy and verify the destination"]
    Ready -->|Delegated action| Authority["Check owner permissions,<br/>delegation and repository rules"]
    Authority -->|Authorized supported action| Action["Perform the action and confirm its outcome"]
```

Missing inputs, unresolved decisions, exhausted allowances or unavailable evidence can stop
progress. A change to the plan, requirements or candidate can require earlier steps again.

Review readiness describes the candidate. To [copy reviewed files to a new folder](docs/integrations.md#copy-reviewed-files-to-a-new-folder),
the owner reviews the files and confirms the destination. When an agent acts on the owner's behalf,
gitjig checks the owner's actual permissions, explicit delegation and the applicable repository
rules. Confirm the outcome at the destination. Hosted PR merge support is
[limited](docs/capabilities.md).

## Contribute to gitjig

See
[CONTRIBUTING.md in the source repository](https://github.com/ilgyu-yi/gitjig/blob/main/CONTRIBUTING.md)
for development setup, review requirements and the verification guide.

## License

[MIT](LICENSE). Dependencies retain their own licenses and
[third-party notices](THIRD_PARTY_NOTICES.md).
