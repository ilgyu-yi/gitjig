# User guide

Open `/guide` in a conversation to search the offline guide. In a shell, run `gitjig guide`
to read this page. Use `index` for this page and the filename before `.md` for other topics. To read
[work recovery](work-recovery.md), run `gitjig guide --topic work-recovery`.

Start with [installation and launch](installation.md) and [system requirements](requirements.md).
Check [capabilities and limits](capabilities.md) for supported environments, providers and delivery
paths.

## Choose a task

| Task | First action | Guide |
| --- | --- | --- |
| Ask a question or explore an idea | Type in the conversation. Use `/ready` if setup is needed. | [Usage](usage.md) |
| Request a managed change | Select a project in `/project`, then review `/change start`. | [Managed changes](managed-changes.md) |
| Delegate a persistent objective | Choose a completion endpoint in `/goal create`. | [Goals](goals.md) |
| Work directly with local Git | Open `/local` to inspect history, conventions, checks and staged changes. | [Local development](local-development.md) |
| Inspect a shared repository | Open `/repo inspect` and choose the provider, repository and branch. | [Repository inspection](repository-inspection.md) |
| Manage repository settings | Open `/repo` to register a target, preview changes and inspect the outcome. | [Repository configuration](repository-configuration.md) |

Local checks and repository guidance do not require an agent plan or review transcript. Account
permissions and the rules of the target repository still apply.

## From request to handoff

1. **Set up the conversation.** Gitjig keeps your draft while you select
   [an account and model](providers.md). Register an existing folder or create an empty one with
   `/project`. Creating a folder starts no work.
2. **Prepare project execution.** Follow [startup setup](startup.md) for the active runtime and
   [execution image](runtime-image.md) for the installed recipe. Open `/settings limits` to inspect
   [execution limits](limits.md) and how to change them at launch.
3. **Start the change.** Open `/change start` and enter the request. Review the project, model,
   runtime and exact request. Choose **Open start confirmation**, then Start.
4. **Check the result.** Open `/result` to compare the changed files, checks and independent review
   with your request. Use [work recovery](work-recovery.md) if any step stopped.
5. **Choose the destination.**
   [Copy reviewed files to a new folder](integrations.md#copy-reviewed-files-to-a-new-folder) or
   [save a new branch in the original repository](integrations.md#save-a-result-to-a-new-branch).
   Confirm what reached the destination. These actions do not start or verify a running app.
6. **Make another change.** After copying, choose
   [Work in this folder…](integrations.md#continue-development-in-a-copied-folder).
   To return later, open the original result and choose **Work in a copied folder…**.
   After saving a branch, [check the selected checkout](managed-changes.md#make-the-next-change)
   against the saved commit. Confirm the project before starting the next request with `/change start`.

## Return after an interruption

| What you need | Where to look |
| --- | --- |
| Original conversation, unsent or pending request | [Conversation commands](session-commands.md) · `/resume`, `/inputs` |
| Original work, spent allowance or next action | [Work recovery](work-recovery.md) · `/work`, `/error` |
| Goal state and completion review | [Goal recovery](goals.md#recover-a-stopped-goal) · `/goal` |
| Local or GitHub branch outcome | [Branch integration records](integrations.md#open-the-retained-list) |
| Prepared publication or uncertain delivery | [Publication records](publications.md) |
| Observed GitHub issues and pull requests or a local summary | [Repository contributions](repository-contributions.md) |

## Customize your workspace

- [Keyboard controls](keybindings.md) and [conversation navigation](session-commands.md)
- [Steering and follow-up queues](session-preferences.md)
- [Project files and captured inputs](file-context.md)
