# Find retained repository contributions

Track and inspect existing issues or pull requests on GitHub.com. Gitea and GitLab support
[policy inspection](repository-inspection.md) and [configuration](repository-configuration.md)
separately.

[Track](#track-an-existing-issue-or-pull-request) →
[Find a saved observation](#open-the-retained-list) → [Refresh](#refresh-explicitly) →
[Prepare a local summary](#prepare-a-local-summary) →
[Prepare publication](#prepare-a-summary-publication)

You can also [change a summary parent](#change-a-summary-parent) without sending the summary.

## Track an existing issue or pull request

In `/repo`, register a GitHub repository through **Register repository**, then choose it from
**Registered targets**. Select **Track existing issue or pull request**, choose the kind and enter
its existing positive issue/PR number. The scope view shows the exact repository IDs and resource
request. Enter the canonical path to a private credential file when asked; never enter token text in
a normal field. No repository profile file or internal resource ID is needed.

This action sends read requests to GitHub.com and stores local observations. It does not create a
remote issue or PR, edit policy, publish or merge. The native reader rechecks repository and
resource identities. It uses the supplied credential for read access. It does not authenticate the
registered target's actor or certify that actor's authority. Tracking the same resource again
refreshes its original ID, including when you switch between the terminal and the CLI. The order
of the repository profile's JSON fields does not matter.

Check the latest read before relying on the displayed details. In `repo track` output, `observation`
describes this attempt. For `observed`, check `missing` for incomplete information. For
`unavailable`, read `reason`. The original identity and previous observations remain available for
inspection. They do not establish the current state on GitHub.

Both `repo track` and `repo refresh` exit with status 2 for incomplete or unavailable observations.
Running [`repo refresh` without IDs](#refresh-explicitly) also returns 2 if it defers any resources.
A resource can still be tracked locally after that result. Status 0 means all requested resources
were observed with no missing facets.

Gitea/GitLab targets do not offer this GitHub-only action. Cancelling any field or credential prompt
sends no contribution request. Changed target/source before dispatch refuses. Once a request is
accepted, its original local result may remain even if you navigate away or close; find it through
the retained list. Shutdown aborts and joins owned requests and does not claim rollback of completed
observations.

If the terminal cannot read the local credential file, choose **Choose another credential file**
to correct the path in the same action. This works when tracking, refreshing, changing a summary
parent or preparing a summary publication. Escape cancels the file selection. Gitjig rechecks the
original selection before continuing. A server refusal does not reopen the file prompt.

## Open the retained list

Open `/repo`, then **Tracked issues and pull requests**. Each row starts with the kind and number
so you can distinguish entries with a long repository name. The list also shows the repository,
retained merge observation, missing-facet count and original resource ID. It is independent of the
selected conversation project. You do not need a model, execution engine, credential file or
remembered internal ID to browse it.

**Inspect retained observations** opens the original stored identity and attributed observations.
This does not contact GitHub, refresh facts, recover pending work, settle allowance or grant
review/merge authority. A merge observation is historical; it is not a current permission or
whole-workflow acceptance decision. Empty means no resources are tracked in this home, not that the
repository has no contributions.

In both the terminal and `repo contributions`, start with `selected`. Each section identifies the
retained observation in use. Compare the review and verification `headSha` values and read `missing`
before relying on the counts. A partial refresh can leave checks from a different commit selected.
Review counts separate entries for the observed head from entries for other commits. They count
records, not distinct reviewers or effective approvals. `UNAVAILABLE` means no usable selection.
The full `observations` history stays in insertion order. When a PR returns to a previous head,
the selected record may appear earlier in that history.

If a saved issue or PR disagrees with its original registration, the list shows **Unavailable
retained resource**. Gitjig preserves the records and refuses to show conflicting details, refresh
that resource or use it in a new parent link. Background collection can still update other resources.

Each home can track 16 resources. At capacity, gitjig refuses a new registration before contacting
GitHub. You can still refresh an existing issue or PR. If the saved registry exceeds this limit,
inspection stops to avoid showing a partial list. Use the CLI to list resources and inspect one by ID.

```sh
gitjig repo resources --home /absolute/gitjig-home
gitjig repo contributions --resource RESOURCE_ID --home /absolute/gitjig-home
```

These CLI management operations bypass saved model/bridge/runtime setup and can inspect retained
records when that setup needs repair. They preserve pending original producers and their
consumed/reserved allowance. Repair startup through `setup inspect/save/clear` before entering an
execution path; listing does not activate the broken setup.

## Prepare a local summary

Choose **Prepare local summary revision · no publication** for an explicit local operation over the
current retained contribution projection. It can include merged tracked descendants routed through
the existing summary-parent links. The result identifies its exact resource, revision, membership
fingerprint, body, completeness and missing facets. Repeating preparation for the same fingerprint
returns the same revision, even if a different revision was prepared in between.

Before reusing or preparing a revision for publication, gitjig checks the registered identities,
parent links, selected observations, membership, coverage and exact summary text. If the records
disagree, inspect the original resources with `gitjig repo contributions --resource RESOURCE_ID`.
The check leaves the original revision intact and stops before publication.

Preparation can add local summary-revision/member records. It performs no remote refresh,
publication, model turn or agent work and changes no original observation, work or budget. It
prepares the current retained projection; an earlier inspected view is not a frozen approval of that
projection. Source or selected-resource changes while an action menu is open refuse the stale
selection.

The corresponding CLI is:

```sh
gitjig repo summary --resource RESOURCE_ID --home /absolute/gitjig-home
```

`complete: true` means the declared summary facets were observed within their native endpoint scope.
It does not establish test adequacy, independent review, historical authority, current workflow
acceptance or publication. `publication: not-prepared` remains explicit. No merged contribution or
missing facets produce an incomplete result; the CLI returns exit 2 while retaining that local
revision.

The terminal shortens very large detail with an explicit notice; use the original CLI command for
full JSON.

## Refresh explicitly

To refresh specific issues or PRs, pass one to four distinct resource IDs from `repo resources`.

```sh
gitjig repo refresh --home /absolute/gitjig-home \
  --resources FIRST_ID,SECOND_ID --credential-profile /absolute/private/token.json
```

The CLI reports a result for each requested ID in order. An unknown ID appears as
`unavailable` without a network request for that ID. The other resources still refresh,
and the command exits with status 2.

Without `--resources`, the CLI refreshes up to four resources. It selects the oldest attempts
first and puts unavailable registrations last. Each remaining ID appears as `deferred` with a
reason. This round made no request for that ID. Its previous observations stay unchanged. Select
the IDs you need with `--resources` before using their results in a summary.

Tracking and manual refresh use the [GitHub operation limit](limits.md#repository-requests) for each
resource. The default is one hour overall and two minutes per request. Each response may contain up
to 1 MiB. Reviews, checks and statuses each have a separate allowance of 100 pages, 10,000 records
and 8 MiB. The first limit reached applies.

If a list is incomplete or a check count disagrees with the received records, the affected facet
stays missing. Gitjig still has to recheck the original PR and repository before retaining any
observed facets.

With `--credential-profile`, the background collector starts once `conversation ui` opens the
terminal. A refused launch or an interruption during profile loading starts no automatic reads.
The collector checks up to four resources when it starts and once a minute, skipping busy rounds.
Each round has at most 15 seconds, and a shorter configured operation limit still applies.
Automatic reads stop at 16 requests per resource, 10 pages per list or after a response takes the
total over 2 MiB. A manual refresh can use the larger allowances after that round settles.

The collector keeps the credential selected at startup. Supplying a different credential for
tracking, a manual refresh or a summary-parent change leaves future automatic reads on the startup
credential. To change the collector’s credential, close the session and start it with the new
profile.

Choose **Refresh selected native observations · read requests** on an original retained resource.
Before entering the private credential-file path for tracking or refresh, check the issue or PR
number, repository ID and GitHub address. If the full repository name does not fit, the credential
form keeps the ID. This action reads only the selected resource.
The result distinguishes `observed` from `unavailable` and preserves
missing-facet diagnostics.

`observed` can still have missing facets; command settlement alone does not establish successful or
complete observation. A failed refresh retains the original resource/native identity and previous
observations. It does not reset work or allowance, allocate replacement tracking or publish a
summary. After the outcome, the list rereads the changed retained facts.

Contribution and repository-configuration UI requests share a credential-session lease. A competing
request refuses while the first owns that session. Target/resource/source are rechecked after
credential reading and immediately before dispatch. Menu inspection and cancelled credential entry
neither configure a reader nor send requests.

Opening the list does not begin collection. Existing explicit network operations remain separate:
`repo track --repository-profile FILE --kind issue|pull-request --number N --credential-profile FILE`,
`repo refresh --resources RESOURCE_ID --credential-profile FILE`, and
`repo parent --resource CHILD_ID --parent PARENT_ID --revision N --credential-profile FILE`. All
accept `--home /absolute/gitjig-home`.

Parent changes re-observe endpoint identities; refresh updates selected retained facts and can
record missing observations. They require the applicable private GitHub credential and native
access, but no model or execution engine. A private repository profile contains the exact `owner`,
`repository`, `repositoryId` and `repositoryNodeId` obtained from GitHub; credentials and profiles
remain outside registered projects.

## Change a summary parent

On a retained issue or PR, choose **Edit summary parent · local routing**. Select another tracked
issue/PR in the same base repository, or **Remove current summary parent**. The menu shows the
current parent and link revision. An unavailable current parent remains visible and can be removed;
an existing unlinked record keeps its revision. Unavailable resources, the selected child and
resources in another native repository are not offered as new parents.

Review the exact child, prior and proposed parent, and expected revision. **Esc** returns to the
selected contribution. Choose **Continue to confirmation**, then **Save summary routing** and
provide the private credential-file path. Cancelling any step sends no parent request. The original
reader rechecks native endpoint identities before recording the local owner link.

Revision, cycle or changed-identity failures refuse the link. Opening the editor performs no network
request.

This link changes membership in future contribution summaries. It does not change hosting issue
relationships, agent or conversation ancestry, review authority, or earlier summary revisions. No
summary is prepared or published automatically. After saving, return to the parent resource and
explicitly prepare a summary if needed.

Accepted outcomes keep the original child ID through navigation; closing aborts and joins a pending
read without claiming rollback of completed links.

The CLI remains available as
`repo parent --resource CHILD_ID --parent PARENT_ID --revision N --credential-profile FILE`; omit
`--parent` to unlink. Publication preparation and sending are separate explicit actions described
below. Use [Publication records](publications.md) to find and inspect already prepared original
operations.

Other providers' contribution tracking, complete contribution delivery and live-service
qualification remain separate work. Do not treat this retained browser as complete repository
adoption or contribution delivery; see [Capabilities and limits](capabilities.md).

## Prepare a summary publication

First use **Prepare local summary revision · no publication**. To prepare that retained revision,
select **Prepare publication from current local summary · no send**. An absent, incomplete or stale
local summary refuses preparation; refresh observations and prepare the current local revision
first.

Choose an existing publication target for the exact same GitHub repository. Its actor, visibility
and carrier policy remain in effect. Alternatively, choose **Register default-policy target from
retained repository identity**, then select a matching registered GitHub identity.

This explicitly creates a new target with no allowed mentions and no configured private literals; it
does not copy another target's custom policy or grant repository permissions. Register the
repository through `/repo` first if no matching identity exists.

Review all pages of the host-generated summary, its original revision/membership and target. The
body cannot be edited under that proof. The default is **Back without preparing**. Choose **Prepare
this exact summary publication**, then supply the private repository credential file. Registration
occurs only after credential acceptance.

Preparation can create the original work, scoped grant and finite allowance, then consume one
attempt for native preflight reads. It sends no POST. Closing joins the reads and retains admitted
records and spend.

Inspect the actual returned phase and original IDs. Repeating a successful preparation reuses its
original operation and usage. An uncertain earlier send blocks a replacement for the same resource
lineage, including a newer summary. A refused preparation remains retained and is not a sent
summary.

For an unsent owner summary, use its
[explicit original preparation recovery](publications.md#resume-refused-owner-summary-preparation),
preserving original identity and remaining allowance. Choose **Review this original publication**
from the outcome to open that exact request. For a `RESERVED` original, use the separate
[exact-carrier review and send](publications.md#send-an-already-prepared-original). Later, find it
by its operation ID under **Retained publications**.

Source and fresh installed terminal journeys cover this path with synthetic native API responses.
Live-host qualification, arbitrary publication composition and complete repository delivery remain
separate.
