# Configure native repository settings

Use `/repo` or the CLI to manage GitHub.com, Gitea and GitLab settings without a model or execution
engine. To read the current rules without registering a repository, start with
[repository inspection](repository-inspection.md).

1. [Register and preview in the terminal](#register-and-preview), or choose the CLI instructions
   for [GitHub](#github-targets-and-policy) or [Gitea and GitLab](#choose-the-target-and-profile).
2. Review the proposed settings, then [apply and audit the plan](#preview-apply-and-audit).
3. After an interruption, [find the original plan](#find-retained-targets-and-plans) and
   [recover without replay](#recover-without-replay).

Registration records an identity. Your account still needs the appropriate permission for each
action. Keep credential, target and desired-profile files outside registered projects. Use private
regular files you own. Never put tokens in command arguments or URLs. See
[service coverage](capabilities.md#repository-and-delivery-coverage) for the tested scope.


## Use the terminal interface

Open `/repo` in an ordinary or unbound conversation, or select Repository management from `/ready`.
Repository targets are global owner configuration records, independent of the conversation's
selected project. Inspect the displayed provider, API base, repository and actor. Choosing a
conversation does not retarget an existing plan.

When several targets or plans appear together, a short ID distinguishes similar rows. Move the
selection to see the full ID and account. To find an original on the current page, type its full
ID. A plan also shows its recorded phase and revision.

During an accepted request, the waiting screen identifies the activity, such as checking identity,
reading policy, preparing a preview, applying settings or checking the result.

An empty target list offers **Register repository** directly. Preview and outcome screens show the
recorded status, next menu action and selected before → intended values first. For GitHub,
each step also lists the unchanged values included in its request. Settings that already
matched and are omitted from the requests appear separately, including individual fields
in Gitea and GitLab updates. Audit screens
distinguish fresh matching, conflicting or unavailable observations from the historical operation
status. A GitHub audit also checks selected fields that already matched at preview. If one
changed later, the audit identifies it without rewriting the original journal. Scroll to
**Original observation · details** for the captured record.

Native setting names and explicit false, zero and empty values remain intact; an unavailable field
never means an unrestricted policy.

### Register and preview

- **Register repository** asks for the provider, owner or namespace and repository name.
  GitHub uses GitHub.com. For Gitea or GitLab, paste the full trusted HTTPS API address into the
  empty field, including `/api/v1` or `/api/v4` respectively. Correct invalid entries in place.
  Check the API address and repository before entering the canonical path to your private
  credential file. If the address does not fit, review it on the preceding screen. The token goes
  to this API to verify identity. Registration starts no model turn or policy write.
- **Registered targets** offers identity inspection, **Inspect current branch policy**, a new
  configuration preview and plans for that exact target. **Retained configuration plans** finds
  original work without typing internal IDs. Opening either list does not recover work, consume
  allowance or contact a hosting service. Closing or completing an action returns to the selected
  repository menu. Choose **Back** or press Escape in that menu to return to the target list.
  When several repositories share a server, search by repository path or target ID. Check the
  registered account and API address before selecting a credential file. If a narrow prompt shows
  only the server or target ID, return to **Inspect target identity** for the full address.
- **New configuration preview** can start from editable recommendation fields or import an existing
  private desired-profile file. Type the full branch name or leave it blank to use `main`. Correct a
  rejected literal branch name in place. The selected
  repository and choice to update or create a rule stay the same. If a profile file is missing,
  invalid or for another provider, correct the path or press Escape to return to the selected
  repository. These corrections need no credentials and create no plan.
- The field editor stages changes in memory. The editor and preview actions follow your interface
  language. Keep native field names, literal values and status check names in their original form.
  Type a new number or ruleset name to replace the staged value. Leave the field blank to keep
  an existing value. You can correct invalid numbers and status contexts in the same field.
  If a pasted value or credential path contains
  control characters or line separators, the field keeps its last editable value. An invalid preview
  returns to the staged profile with the reason. `Leave unmanaged` omits a setting; `false`, zero
  and an empty status-context list are explicit values. Cancelling does not change native policy or
  a retained plan. GitHub exposes common review/merge fields; use private profile import for its
  advanced patterns, status-check/bypass selections and other supported profile structure. Native
  recommendations first ask whether to update an existing rule or create a new one; update is the
  default. Creation exposes initial priority or role choices in the same editor. Native field scope
  is listed below.
- The staged-profile review shows the selected repository and proposed settings. Choose **Continue
  to preview credentials** to start credential entry for a read-only preview. Escape from the review
  or credential entry returns to the field editor with the staged settings intact. If the preview
  credential file cannot be read, choose **Choose another credential file** to correct the path.
  Escape from that error returns to the staged editor. Press **Esc** during **Preparing a repository
  settings preview** to return to the staged settings after it settles. Imported settings remain
  available for **Review settings for another preview**. If the preview already started, reviewing
  and submitting again uses the same plan and work. A preview retains its original plan and work.
  From the outcome, choose **Open original configuration plan** to continue with the exact preview,
  or press Escape to return to the selected repository menu. Opening the plan makes no native
  request. Applying changes requires a separate review and confirmation. The outcome is inspectable
  even when a request fails after admission.
- A plan offers inspection and audit. **Reconcile original request** appears when the journal has an
  unresolved transmission. Press **Esc** to stop a running read and return to the original plan
  after settlement. A read that already started uses its execution unit and preserves the recorded
  result. Closing the plan returns to its selected row. If the original request was confirmed before
  stopping the current-settings read of a later preview with no changes, choose **Confirm current
  selected settings** on the same plan to finish that read. If reconciliation confirms that
  transmission and other steps have yet to start, the outcome leads to a new Apply review. The
  review identifies confirmed steps that Apply skips. **Review changes for application** appears
  when the retained plan has no recorded hold on applying. For a possible prior transmission, choose
  **Reconcile original request (read only)**. For an already confirmed plan, choose **Audit selected
  settings (read only)** to compare the live values. Review shows the exact target, original
  plan/work/revision, selected before/intended values, preservation and native limitations. Choose
  **Open Apply confirmation** after reviewing all pages. The next screen defaults to **Back without
  applying** and offers a separate explicit Apply action. Escape from review or credential entry
  returns to the same plan. If the credential file cannot be read, choose **Choose another
  credential file** to correct its path, or press Escape to return to the plan. To apply after
  returning to the plan, review and confirm the changes again. Entering through inspection cannot
  apply settings. The action rechecks the selected plan and source after each form or credential
  read. Closing plan details or an action outcome returns to that plan. If the plan changed while
  the screen was open, reopen it from the retained list to review its current revision.

### Inspect the outcome and handle interruptions

If this revision proposes writes and none has started, inspect the saved preview or choose
**Review settings for another preview** to refresh it. The menu offers **Audit selected settings**
after a write attempt or when the preview needed no changes. An audit never applies pending steps.

After a matching audit, choose **Inspect current branch policy** to check a branch of that same
registered repository. Enter the branch and select a private credential file for its registered
identity. Close the result to return to the original plan. The same action remains available from
**Registered targets**. It uses the same current observations as `repo guide`.

The scrollable result identifies the provider/base, registered target and branch. It preserves
native OBSERVED/UNAVAILABLE values and visibility limits; it is not complete applicable policy or an
action-permission decision. Reading needs no model, execution engine or write authority and does not
settle pending configuration writes, create work or consume its allowance. Opening the menu or
cancelling sends no request.

If the credential file cannot be read during registration or policy inspection, choose **Choose
another credential file** to correct it in the same form, or press Escape to return to the menu. The
repository and any selected branch stay the same during correction. A changed source or selected
target refuses; late navigation cannot show the original result in another conversation. Closing
joins the owned read.

Use [Repository inspection](repository-inspection.md) to interpret provider-specific fields.

Press **Esc** during a settings preview to stop the read and keep the staged settings. To continue
the same plan, review the profile again and choose a credential file. Press **Esc** during **Audit
selected settings** to stop the active read and keep the observations already recorded. The audit
result may be incomplete even when the original plan was confirmed. Each started audit read uses an
execution unit.

After closing the editor or restarting, open **Retained configuration plans** and select the plan.
If a preview stopped or failed, check the recorded reason and resolve any problems. If another
administrator changed a selected setting after your preview, review the earlier steps and any
confirmed changes. Reconcile an uncertain write on its original plan first.

Choose **Review settings for another preview** to review the exact settings from that attempt,
including any imported values. You do not need the original file. Review all pages, then choose
a credential file. A new read uses one execution unit on the original work and creates the next
revision of the same plan. It preserves earlier records and does not apply any settings. Check
the new differences before starting a separate Apply review.

You can close the review or cancel credential entry without starting a read. If gitjig cannot
confirm the original request and target, it keeps the failure visible without offering this retry.

Press **Esc** during a current branch-policy read to stop it and return to the same branch field.
Submitting it again opens a new credential prompt. This read uses no work execution allowance.

One terminal configuration action owns its credential session until its original request settles; a
competing action refuses instead of replacing it. Credential files are read transiently and are not
saved as conversation input or history. Completed or uncertain requests retain their original IDs.
Navigation cannot redirect accepted work.

Normal shutdown aborts and joins owned requests before disposing the UI; a post-handoff interruption
can remain UNKNOWN and must use original-plan reconciliation. Closing the screen is not rollback.
File-read failures do not echo file contents or mistaken secret input.

Use one literal branch name such as `feature/search`. The terminal and `repo guide` check
the name before reading credentials. Spaces, wildcards and ref expressions such as `main~1`
are invalid. Names are limited to 1024 characters. Gitea and GitLab also limit this input to
2048 UTF-8 bytes. Correct an invalid name in the same field or press Esc to return to the
selected repository. If the registered destination changes while `repo guide` or `repo preview`
reads your files, inspect the registered targets again before continuing.

### Terminal support and coverage

Use `repo preview --continuation-plan` to supply a different profile or revise an already
confirmed plan. GitHub created-rule ownership continuations still use the CLI/API with
`--owned-creation-operation`. Reconcile uncertain writes on their original plan first.

A revision takes effect when gitjig reserves the preview attempt on the original work. If that
reservation fails, the existing plan, requested settings and operation history stay unchanged.
Applying settings still requires the usual review and authorization.
Once admitted, a stopped or failed preview remains on the new revision with its recorded outcome.

## GitHub targets and policy

GitHub uses GitHub.com. A custom API base is unavailable. You can print an editable recommendation
without credentials or a server request.

```sh
gitjig repo recommend --branch main
```

To register a target, supply its owner, repository and the path to a private credential file.
Gitjig reads the current user and repository IDs and the repository visibility.

```sh
gitjig repo register-target --home /absolute/gitjig-home --provider github \
  --owner OWNER --repo NAME --credential-profile /absolute/private/token.json
```

Alternatively, use `--target-profile FILE` without provider flags. For an existing target,
[`repo guide`](repository-inspection.md) reads the visible branch requirements with the
registered account. This read needs no repository administration rights.

Gitjig can write settings only for a public, nonfork GitHub.com repository owned by a personal
user account. Private repositories, organization ownership and app credentials have a narrower
read or preview scope, or may be unavailable. With ordinary credentials, you can still inspect
proposed changes to a private repository and choose **Inspect current branch policy** from
**Registered targets**.

[Preview the desired profile](#preview-apply-and-audit) before applying it. A plan with no proposed
changes can confirm the current values through a read-only Apply. If ruleset creation stops,
[reconcile that plan](#interrupted-github-ruleset-creation) before editing the rule.

## Choose the target and profile

For Gitea and GitLab, supply the canonical HTTPS API base of the server you trust. The selected
server receives the token. Follow the [credential instructions](repository-inspection.md)
and use an administrator credential for settings changes. Check the
[supported fields](#supported-profile-fields) and choose between updating an existing rule
and [creating missing protection](#create-a-missing-protection-rule).


The usual entry observes the authenticated actor and repository IDs for you, without a target file:

```sh
gitjig repo register-target --home /absolute/gitjig-home --provider gitea \
  --api-base https://forge.example/api/v1 --owner team --repo service \
  --credential-profile /absolute/private/token.json
```

For GitLab, select `--provider gitlab`, its `/api/v4` base and full group/subgroup namespace.
Registration makes four identity GETs, rechecks the actor and repository, and stores the exact
observed target. It does not read policy inventories, require administration merely to register, or
establish write permission. GitLab rechecks by numeric project ID. No model, work, run or effect
grant is created.

Actor/path/identity drift refuses registration. Repeating the same identity returns the same target;
a different identity becomes a separate target and cannot rebind an old plan.

Alternatively, a Gitea target file contains exactly these fields:

```json
{"provider":"gitea","apiBase":"https://forge.example/api/v1","repositoryId":9,"owner":"team","repository":"service","actorUserId":7}
```

For GitLab, use `"provider":"gitlab"`, its API base ending in `/api/v4`, the numeric project ID and
the complete namespace, such as `"owner":"group/subgroup"`. Obtain actual IDs from the native
service; these example IDs are placeholders. The current credential's actor, repository ID and
namespace must match the target.

Configuration preview/apply require observed repository administration on Gitea, or observed
project/group Maintainer or Owner access on GitLab. These observations do not prove token write
scopes or authority to merge; the native endpoint makes its own permission decision.

Generate an editable starting profile without creating an installation home:

```sh
gitjig repo recommend --provider gitea --branch main
# Or: gitjig repo recommend --provider gitlab --branch main
```

Save the edited JSON privately. Recommendations default to updating an existing named protection
rule. Use `--mode create` for an explicit new-rule profile. A small Gitea profile is:

```json
{"provider":"gitea","version":"team-policy/v1","repository":{"allow_merge_commits":false},"protection":{"name":"main","fields":{"required_approvals":1,"dismiss_stale_approvals":true}}}
```

A GitLab profile can select project merge settings and existing project-owned protection fields:

```json
{"provider":"gitlab","version":"team-policy/v1","repository":{"only_allow_merge_if_pipeline_succeeds":true,"only_allow_merge_if_all_discussions_are_resolved":true},"protection":{"name":"main","fields":{"allow_force_push":false}}}
```

Either group can be omitted. Select only fields you intend to manage. Unsupported keys, duplicate
keys, invalid types and missing selected native fields refuse. Inherited or unknown-ownership GitLab
rules refuse. Deletion, rename and edits to existing principal/access-level arrays are not supported
by this path. Use the native administration UI/API for those operations; full repository adoption
remains incomplete.

## Create a missing protection rule

Generate a creation profile with
`gitjig repo recommend --provider gitea --branch main --mode create`, or select `gitlab`. In the
terminal editor, select **Create new rule**. Preview and Apply use the same retained plan lifecycle
as updates. Creation is never inferred from a missing rule during an update.

A small Gitea creation profile is:

```json
{"provider":"gitea","version":"team-policy/v1","protection":{"name":"main","mode":"create","initial":{"priority":1},"fields":{"enable_push":false,"block_admin_merge_override":false,"required_approvals":1,"dismiss_stale_approvals":true}}}
```

Gitea requires initial priority from 1 to 100 and explicit `enable_push` and
`block_admin_merge_override`. Creation also sends and verifies inactive push, merge, approvals,
force-push and bypass allowlists. Other omitted native fields use server defaults and are not
certified. The recommendation supplies the supported protection fields explicitly; inspect them
before applying. Priority and overlapping rules can affect effective policy beyond the selected
rule.

A GitLab creation profile is:

```json
{"provider":"gitlab","version":"team-policy/v1","protection":{"name":"main","mode":"create","initial":{"push_access_level":0,"merge_access_level":40,"unprotect_access_level":40},"fields":{"allow_force_push":false,"code_owner_approval_required":false}}}
```

GitLab requires all three initial role levels: push and merge accept 0 (no access), 30 (Developer)
or 40 (Maintainer); unprotect accepts 30 or 40. The recommendation uses 0/40/40. Initial grants are
role-only. Readback checks each complete access array, including absence of additional user, group,
deploy-key or member-role grants. Custom principals, role 60 and inherited rules remain outside this
scope.

Licensing can make code-owner settings unavailable; an unobservable selected field cannot confirm
success.

Both providers accept literal creation rule names, not wildcard patterns. Preview requires a
complete visible inventory that lacks the exact name, with another check before handoff. A denied
lookup, 404 or partial inventory cannot establish absence. Creation uses POST and never updates a
same-name rival rule. Another administrator can still create or change a rule after preflight; the
endpoint decides the outcome, which can remain UNKNOWN.

Gitjig saves GitLab's validated rule ID before the next read. If the creation response was lost,
the first validated read records the observed ID. Later audit and reconciliation reject a
replacement with the same name. If an older creation receipt and the recorded rule disagree,
keep the original plan and both records for inspection. Matching names and values describe
the current configuration. They do not prove that gitjig created or owns the rule.

Gitea's name-based resource path cannot distinguish same-name recreation. Never replay an uncertain
POST or delete a rule to compensate. Use original-plan read-only reconciliation.

## Supported profile fields

| Provider/group | Fields and types |
| --- | --- |
| Gitea repository | Boolean `allow_merge_commits`, `allow_rebase`, `allow_rebase_explicit`, `allow_squash_merge` |
| Gitea protection | Integer `required_approvals` from 0 to 100; distinct `status_check_contexts` strings (at most 100, each at most 256 bytes); boolean `enable_status_check`, `dismiss_stale_approvals`, `ignore_stale_approvals`, `block_admin_merge_override`, `block_on_rejected_reviews`, `block_on_outdated_branch`, `block_on_official_review_requests`, `block_on_codeowner_reviews`, `require_signed_commits`, `enable_force_push`, `enable_push` |
| GitLab repository | `merge_method`: `merge`, `rebase_merge`, or `ff`; `squash_option`: `never`, `always`, `default_on`, or `default_off`; boolean `only_allow_merge_if_pipeline_succeeds`, `allow_merge_on_skipped_pipeline`, `only_allow_merge_if_all_discussions_are_resolved` |
| GitLab protection | Boolean `allow_force_push`, `code_owner_approval_required` |

Native versions, licensing and permissions can make selected fields unavailable. Omission is not a
default value or successful enforcement. Gitjig refuses a selected field it cannot observe with the
required type.

## Preview, apply and audit

If you already registered a target, use its `targetId`. To register an identity from a private
target file instead, run the following command once.

```sh
gitjig repo register-target --home /absolute/gitjig-home \
  --target-profile /absolute/private/target.json
```

Save your desired settings in a private profile. Preview them against the selected target.

```sh
gitjig repo preview --home /absolute/gitjig-home --target TARGET_ID \
  --profile /absolute/private/desired.json \
  --credential-profile /absolute/private/token.json
```

Check the target, intended changes, request payload, preserved values and limitations.
To apply the changes, use the `planId` and `revision` from the preview you reviewed for
`PLAN_ID` and `N`.

```sh
gitjig repo apply --home /absolute/gitjig-home --plan PLAN_ID --revision N \
  --credential-profile /absolute/private/token.json
```

A revised preview can keep the same plan ID. With `--revision N`, a different revision stops the
command before any server request or execution charge, even if the newer plan already completed.
Inspect the current plan and review its settings before issuing another command. The terminal
applies the revision you reviewed. Omitting `--revision` on the CLI selects the current revision,
so include it when saving a command for later.

Gitjig retains the operation, work, remaining execution allowance and observations for each field.

`repo plan --home /absolute/gitjig-home --plan PLAN_ID` reads that retained plan without credentials
or dispatch. Invalid saved model/runtime setup does not block these commands.

Before each write, gitjig checks that the remaining changes still match the preview and that
earlier confirmed settings still match the plan. If another administrator changes a selected
setting, review a new preview.

Audit the current values, including settings that already matched at preview.

```sh
gitjig repo audit --home /absolute/gitjig-home --plan PLAN_ID \
  --credential-profile /absolute/private/token.json
```

For an existing GitLab protection rule, gitjig checks the numeric rule ID even when every
selected rule setting already matched. If the rule was replaced under the same name, or an
older preview lacks that ID, review a revised preview on the same plan before applying.
Resolve any uncertain write first. Audit reports the identity gap separately from the
recorded outcome of the write.

Gitea and GitLab requests omit unselected fields. GitHub previews also show unchanged values
that the write must preserve. Another administrator can change settings between the check and
the write. Gitea can also reuse a deleted rule's name. Readback reports the selected
values observed at that time. It cannot prove which request set them or establish the complete
effective policy.

If the service rejects a request after handoff, the response is lost or readback is incomplete,
inspect the recorded outcome. An `UNKNOWN` result means an effect is still possible.

## Find retained targets and plans

```sh
gitjig repo targets --home /absolute/gitjig-home
gitjig repo plans --home /absolute/gitjig-home --target TARGET_ID
```

These commands read the existing ledger without credentials, model/runtime setup, network calls or
recovery. Use the returned target ID to preview and the original plan ID to inspect, audit or
reconcile. Each plan lists its original work, recorded phase/revision, target identity and saved
next action. These are retained records, not refreshed policy or permission observations. Incomplete
or contradictory recognized records are UNAVAILABLE.

Both lists default to 50 entries. Select `--limit 1..100`; pass the returned `nextCursor` as
`--before` on the same list and target filter. Newer records do not reorder older pages. An invalid
or out-of-scope cursor is rejected. Listing a pending operation or opening it with `repo plan`
leaves its execution reservation and request untouched.

The `/repo` terminal command uses the same paged records and supports common field edits; these CLI
commands remain available for automation.

## Recover without replay

If a write might have reached the server, check the original plan. Reconciliation reads the
original resource. It never sends the next write or repeats an uncertain request.

```sh
gitjig repo reconcile --home /absolute/gitjig-home --plan PLAN_ID \
  --credential-profile /absolute/private/token.json
```

### Interrupted GitHub ruleset creation

Gitjig keeps the ruleset ID and node ID returned at creation. A same-name replacement cannot
satisfy the request. If the response was lost, a matching generated name and settings can confirm
the current values and let you finish the remaining merge settings. They cannot authorize editing
the rule. To change a rule with verified creation evidence, include the original plan ID as
`--owned-creation-operation PLAN_ID` in `repo preview` with the revised profile.

If the rule is confirmed but a merge setting is pending, review the same plan and explicitly apply
the remaining setting. If an older interrupted plan still shows `PARTIAL`, choose **Reconcile
original request (read only)** in `/repo` or run `repo reconcile` again. If the criteria changed,
keep the confirmed result and use `repo preview --continuation-plan PLAN_ID` with a profile for the
remaining settings.

### Interrupted Gitea or GitLab changes

A Gitea or GitLab operation allows one hour by default, with two minutes per request. A prepared
write expires 30 seconds after its checks finish or when the
[operation deadline](limits.md#repository-requests) expires, whichever comes first. Cancelling after
creation can leave the outcome unknown. Gitjig retains a validated rule ID received before
interruption and refuses a same-name GitLab replacement.

An interrupted plan can still show `APPLYING`. Inspect the steps on the original plan before
choosing an action.

| What the plan shows | What to do |
| --- | --- |
| No write has started | Use `repo plan --plan PLAN_ID` to inspect the preview and any preflight diagnostics. Review again before applying. |
| A write might have reached the server | Run `repo reconcile` on this plan. A matching observation can confirm that step. |
| Every sent step is confirmed | Use `repo audit --plan PLAN_ID` to recover the recorded outcome and compare it with current settings. Confirmed records remain intact even when settings drift. |
| Confirmed steps and remaining unstarted changes | Review the same plan and explicitly apply the remaining changes. |
| No unresolved transmissions, but the plan cannot continue | Resolve the reported blockers and revise the preview with `--continuation-plan PLAN_ID`. |

If an audit stops, the read still counts against the original work allowance. The plan retains its
status and any unresolved writes. Run `repo audit` again to read current values.


Partial or unavailable observations remain UNKNOWN. A pending native intent blocks other
writes and no-op confirmation for the same provider, API base and repository ID, including
operations opened with another actor target.

A revised native preview cannot clear that uncertainty. Inspect the original observations with the
administrator through the native UI/API when necessary. Gitjig does not automatically widen rights,
retry writes or roll back intervening edits.

## Check the rules that apply

Use [repository inspection](repository-inspection.md) to interpret visible requirements and their
limits. To check a registered branch, run the following command.

```sh
gitjig repo guide --home /absolute/gitjig-home --target TARGET_ID --branch main \
  --credential-profile /absolute/private/token.json
```

The read checks the registered actor and repository IDs. It stops if either identity has changed.

Updating configuration leaves approval of agent work and merge authorization separate.
Same-account review cannot satisfy a separate-account approval. Merging or overriding a rule
requires the corresponding account permission and explicit delegation for an agent.
