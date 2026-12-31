# Inspect repository requirements

Use `/repo inspect` in the app or `gitjig repo inspect` in a shell to check repository rules before
developing or administering a project. You need a read credential. You can inspect a repository
without registering it, selecting a project, setting up a model or running an execution engine.
Inspection changes no settings and grants no approval or merge authority.

[Choose a provider](#select-the-provider-and-credential) · [Interpret the result](#read-the-result)
· [Limits and recovery](#bounds-and-recovery)

## Select the provider and credential

In a running app, choose **Inspect rules without registration** in `/repo` or type
`/repo inspect`. To keep a draft, press Ctrl+G then `/` and search for `/repo inspect`.
Select the provider, enter the repository details and either name an existing branch or leave
the branch blank for the current default. Use a literal name such as `feature/search`. The app and
CLI reject patterns such as `release/*` and revisions such as `main~1` before credential entry.
Check the exact API destination before selecting the
credential file. Escape cancels selection or stops a read in progress. The result shows the
observed account, repository, branch and head, then the available policy and request records.
Use **Next page** to continue through long results.

This read leaves existing registrations and their credentials alone. To check the exact account
and repository of a saved target, use **Inspect current branch policy** on that target.

`repo inspect` defaults to GitHub.com. Gitea and GitLab require an explicit HTTPS API base,
including its API suffix. A self-hosted installation prefix is supported. Use the canonical URL
without user information, query, fragment, encoded path aliases or dot segments. The API base
receives the selected token; choose the intended trusted host.

Create an owner-only JSON file outside every registered project, using an existing access token:

```json
{"token":"YOUR_EXISTING_ACCESS_TOKEN"}
```

The file must have a canonical absolute path, one owner-owned regular file, private permissions and
at most 16 KiB. Duplicate keys and additional fields refuse. Tokens do not belong in command
arguments, project files or URLs. Gitjig does not import ambient hosting CLI credentials. Gitea uses
its access-token header; GitLab uses PRIVATE-TOKEN for access tokens. Browser cookies, job tokens,
OAuth refresh and impersonation are not configured by this entry.

```sh
gitjig repo inspect --home /absolute/gitjig-home \
  --owner OWNER --repo REPOSITORY --credential-profile /absolute/private/token.json

gitjig repo inspect --home /absolute/gitjig-home --provider gitea \
  --api-base https://forge.example/api/v1 --owner OWNER --repo REPOSITORY \
  --credential-profile /absolute/private/token.json

gitjig repo inspect --home /absolute/gitjig-home --provider gitlab \
  --api-base https://gitlab.example/team/api/v4 --owner GROUP/SUBGROUP --repo REPOSITORY \
  --credential-profile /absolute/private/token.json
```

Add `--branch feature/name` to inspect an explicit existing branch. Otherwise the observed default
branch is selected. A missing or unusable default leaves the branch unavailable. You can still
read the visible repository rules and select a branch by name. The
Gitea owner is one namespace segment; GitLab supports nested group paths. GitHub remains fixed to
GitHub.com and rejects a custom API base.

Gitea/GitLab settings and explicit protection creation have a separate
[configuration path](repository-configuration.md). Contribution and governed hosting effects retain
their separately documented GitHub support scope.

TLS certificates must be trusted by Node. Configure an appropriate trusted CA for a self-hosted
service when necessary; disabling TLS verification is not accepted. Requests use the selected origin
and installation prefix. Redirects and server-supplied alternate origins are not followed. There is
no automatic retry or credential fallback. If saved setup prevents the app from opening, the
standalone `gitjig repo inspect` command still works. Use one process per application home.

Registered targets also expose **Inspect current branch policy** in `/repo`. Enter the exact branch
name you want to inspect, then the private credential-file path. The branch field starts empty. This
calls the registered-target guide, rechecks the actor/repository identity and displays the current
typed observations and limits without creating work or applying settings. Pending configuration
remains pending.

Registration and inspection do not require observed administration; applying configuration has its
own stricter preconditions.

For a registered GitHub target, the signed-in account and repository must match the registration
even when the branch is missing. If either changed, verify the account and repository, then register
the intended identity. A developer can see the repository's visible merge settings even when
branch policy is unavailable. Those settings alone do not establish permission to merge.

Use the same read from the CLI with an existing target.

```sh
gitjig repo guide --home /absolute/gitjig-home --target TARGET_ID \
  --branch feature/name --credential-profile /absolute/private/token.json
```

On GitHub, check `observation.branchRules` for the selected commit and visible branch rules. A
developer on a shared repository can read these even when the complete rule-set inventory is
unavailable. This includes administrators who cannot read the full rule-set list, its details
or classic protection. A partial or conflicting branch read still leaves the rules unavailable.
Each rule identifies its source and rule-set ID. Check each source for approvals,
required checks and any restrictions on merge methods. A rule with `supported: false` needs
inspection in GitHub.

An `OBSERVED` empty list says only that this read returned no branch rules. An `UNAVAILABLE`
result can mean a denied read, an incomplete collection or a branch that moved during the read.
Check the reported reason and the current branch before continuing. Inspect classic protection,
push rules and the individual pull request separately. These observations cannot authorize a
bypass or replace the checks required for integration.

## Read the result

Check the provider, API base, account, repository, selected branch and head before relying on a
result. The output includes selected native fields, request status and body digests, visibility
limits and a next action. Raw response bodies and credential headers stay out of the result.
A missing or malformed field receives no default. False, zero and observed empty lists retain
their native meanings.

| Provider | Observations | Interpretation limits |
| --- | --- | --- |
| GitHub.com | Merge settings, selected branch and head, visible rule-set summaries, effective branch rules, classic protection and visible classic matches | The rule-set inventory includes rules that may not apply to this branch. Classic protection can be unavailable independently. |
| Gitea | Merge settings, branch protection summary, visible protection inventory and the rule named effective by the native branch response | Older versions may omit effective-rule fields. Gitjig does not guess wildcard precedence. A missing, ambiguous or contradictory selected rule is unavailable. |
| GitLab | Project merge/pipeline/discussion settings, branch summary, visible protected-branch inventory, project approval rules and approval configuration | Inherited flags and hidden-group indicators are retained when present. Project inventories do not establish complete group, CODEOWNERS, request-specific or external-check coverage. Licensing and permissions can make individual endpoints unavailable. |

For Gitea and GitLab, `repo inspect` exits with 0 and OBSERVED when it observes the selected
endpoints. Individual fields and policies can still be unknown. Exit 1 and PARTIAL mean a
requested endpoint or applicable Gitea effective rule is unavailable. Inspect the supplied
reasons. Exit 2 means invalid input, mandatory identity or drift failure, exhausted operation
bounds or cancellation. For a registered target, read `observation.status` in the `repo guide`
result. The guide command can exit successfully with a PARTIAL observation.

For Gitea, check the branch protection flag and the rule named by the server together. If the
server names a rule on a branch it marks unprotected, or the selected rule disagrees with the
branch summary, the read is PARTIAL. You can still inspect both observations. Check the branch
in Gitea before relying on those requirements. A missing protection flag leaves protection
unknown even when the named rule is visible.

For GitHub, read `observations.branch.value.head` and `observations.effectiveBranchRules.items`
together. Exit 0 and OBSERVED cover the branch, rule-set inventory and effective branch rules.
Individual fields, unsupported rules and the two optional classic reads still need attention.
Exit 1 and PARTIAL preserve the available observations when the branch or either rule collection
is unavailable. Check `state`, `reason` and the HTTP statuses in `receipts`. An unavailable
collection has no `items`. HTTP 401, 403 and 404 cannot prove a rule is absent. For a rule
marked `supported: false`, inspect the named source in GitHub.

The terminal shows classic protection separately. Check code owner review and last-push
approval even when the required approval count is zero. Read the required status check names
(`contexts`) alongside the app-specific entries (`checks`). An empty or unavailable app list
does not clear an observed check name. Confirm any differences in the pull request.

Exit 2 means input, identity, transport, cancellation or limits prevented a usable read. A change
in the account, repository or observed branch head also stops the read. Recheck the intended
target before requesting a new observation.

Native can-push/can-merge booleans and access-level values are observations. They are not effective
action permissions or agent standing. Ask the repository administrator about unavailable or
inherited conditions and inspect the actual pull/merge request before integration. These reads do
not replace independent review or actual account authority.

The GitLab terminal policy screen starts with the project settings for pipeline success, skipped
pipelines and discussion resolution. It also shows the selected branch's protection flag and whether
project approval rules were visible. Check the actual merge request for applicable approvals and
inherited requirements. The full native observations follow the summary.

## Bounds and recovery

### Request limits

GitHub, Gitea and GitLab use the same [operation deadline](limits.md#repository-requests). The
defaults allow one hour overall and two minutes per HTTP request. Inspection defaults to 1 MiB
per response, with up to 100 requests, 8 MiB of response bytes and 10,000 collection items across
all reads and rechecks. GitHub includes nested list entries, error responses and the fixed GraphQL
queries for classic protection. If a transport failure prevents complete byte accounting, the
GitHub read stops. Cancellation or exhaustion of the full operation stops inspection even during
an optional read.

Gitea protection inventory follows its native unpaginated contract: one bounded GET without `page`
or `limit`, returning the complete visible array. Duplicate or malformed rule identities, unexpected
continuation, or a declared total that differs from the returned count make the inventory
unavailable. It never follows a collection link or probes another Gitea page.

This matches the
[Gitea endpoint contract](https://docs.gitea.com/api/operations/repo-list-branch-protection/) and
[native implementation](https://github.com/go-gitea/gitea/blob/main/routers/api/v1/repo/branch.go).

GitLab pagination validates the selected origin, exact endpoint, query scope and consecutive page.
Where its offset endpoints omit continuation headers or cap page sizes, it probes the next fixed
page until an empty page. This can add one read beyond the last populated page. If an advertised
page is empty, the last page changes or more entries follow an explicit end, gitjig reports the
inventory as unavailable. The same applies to repeated identities, ignored pagination and failed
reads. A partial list cannot establish that a protection rule is absent.

Repository, actor and branch rechecks detect known identity drift. They do not make separate rule
reads atomic. If a target changes, refresh deliberately after checking its current identity. For
unavailable endpoints, verify token permissions, native version and feature availability without
widening rights automatically. For request/size limits or unsupported schemas, inspect the native
UI/API and retain the unavailable result rather than treating it as a pass.

### Tested scope

The current Gitea/GitLab evidence covers actual source CLI and fresh npm-installed CLI/TUI
boundaries against owned API fixtures with synthetic responses and tokens. The installed
administrator-to-developer path customizes native settings through common fields,
applies/readbacks/audits them, and observes their exact current values through registered-target
guidance.

Partial policy visibility and actor/repository identity refusal preserve work, allowances and native
settings. This does not qualify a live Gitea/GitLab release, every configuration profile, hosted
merge, immutable offline bundles or whole-workflow maturity. See
[Capabilities and limits](capabilities.md).

A separate installed administrator-to-local-developer journey ties the observed branch/head to an
actual owned bare repository and developer clone. After explicit manual guidance handoff, the
developer uses a separate home and Git identity for selected local conventions, real isolated
checks, a separately created native commit and historical MATCH/MISMATCH audit. Administrator plans
and native settings stay unchanged.

This is current npm installation coverage with owned synthetic hosting responses, not live hosting
or merge authorization; see [local development](local-development.md#follow-repository-guidance).

See the API references for
[Gitea branch observations](https://docs.gitea.com/api/operations/repo-get-branch/),
[Gitea authentication/pagination](https://docs.gitea.com/development/api-usage/),
[GitLab protected branches](https://docs.gitlab.com/api/protected_branches/),
[GitLab approvals](https://docs.gitlab.com/api/merge_request_approvals/), and
[GitLab REST pagination](https://docs.gitlab.com/api/rest/).
