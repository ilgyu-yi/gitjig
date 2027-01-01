import { type GitHubReadClient, isGitHubInspectionBranch, validateGitHubInspectionTarget } from './github-read-client.js';
import { checkGitHubRead, hostedOperationSignal, type ReadResponse } from './github-transport.js';
import { githubActorIdentity } from './repository-identity.js';
import { assertPolicySetKinds, assertRuleSource, policyCanonical, policyId, policyObject, policyText, visibleBranchRules } from './github-policy-schema.js';
import { asRecord, sameJson } from '../shared/values.js';

const unavailable = (reason: string) => ({ state: 'UNAVAILABLE' as const, reason });
const flag = (value: unknown) => typeof value === 'boolean' ? value : unavailable('Missing or unsupported boolean');
const flags = (data: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.map(key => [key, flag(data[key])]));

function actorIdentity(response: ReadResponse) {
    try {
        if (response.status === 200) return githubActorIdentity(response.data);
    }
    catch { /* An invalid identity cannot be used even for a partial read. */ }
    throw Error('Supported authenticated GitHub User identity unavailable');
}
function repositoryIdentity(response: ReadResponse, owner: string, name: string) {
    const row = asRecord(response.data);
    if (response.status !== 200 || !row || typeof row.full_name !== 'string' || row.full_name.toLowerCase() !== (owner + '/' + name).toLowerCase())
        throw Error('Canonical GitHub repository identity unavailable');
    // Keep the native spelling. An opaque node ID is needed for the optional
    // classic inventory, not for identifying a repository by its REST ID.
    const fullName = policyText(row.full_name);
    return {
        id: policyId(row.id), fullName, nodeId: typeof row.node_id === 'string' && row.node_id ? policyText(row.node_id) : null,
        defaultBranch: row.default_branch,
        settings: flags(row, ['allow_merge_commit', 'allow_rebase_merge', 'allow_squash_merge', 'allow_auto_merge',
            'allow_update_branch', 'delete_branch_on_merge', 'web_commit_signoff_required', 'archived', 'fork', 'private'])
    };
}
function branchObservation(response: ReadResponse, selected: string) {
    if (response.status !== 200)
        return { ...unavailable('Branch unavailable. Check its name and credential visibility.'), status: response.status };
    const row = asRecord(response.data), head = asRecord(row?.commit)?.sha;
    if (row?.name !== selected || typeof head !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head))
        return unavailable('Selected branch identity or head unavailable');
    return { state: 'OBSERVED' as const, value: { name: selected, head, protected: flag(row.protected) } };
}
function ruleSets(items: readonly unknown[], owner: string, repository: string) {
    const seen = new Set<string>();
    return items.map(item => {
        const row = policyObject(item), id = policyId(row.id), source = policyText(row.source), sourceType = policyText(row.source_type);
        assertRuleSource(sourceType, source, owner, repository);
        assertPolicySetKinds(row);
        const key = policyCanonical([sourceType, source, id]);
        if (seen.has(key)) throw Error('Repeated rule-set identity');
        seen.add(key);
        return { id, source_type: sourceType, source, name: policyText(row.name), target: policyText(row.target), enforcement: policyText(row.enforcement) };
    });
}
function classicProtection(response: ReadResponse) {
    const { status } = response, row = asRecord(response.data);
    if (status !== 200 || !row)
        return { status, ...unavailable('Classic protection unavailable. HTTP 404 is not absence proof.') };
    const reviews = asRecord(row.required_pull_request_reviews), checks = asRecord(row.required_status_checks);
    const enabled = ['enforce_admins', 'required_linear_history', 'allow_force_pushes', 'allow_deletions', 'required_conversation_resolution',
        'lock_branch', 'allow_fork_sync', 'required_signatures'];
    const count = reviews?.required_approving_review_count;
    const sources = checks?.checks;
    const checkSources = Array.isArray(sources) && sources.every(check => asRecord(check) &&
        typeof check.context === 'string' && check.context &&
        (check.app_id === null || Number.isSafeInteger(check.app_id) && check.app_id > 0))
        ? sources.map(({ context, app_id }) => ({ context, app_id }))
        : unavailable('Classic check sources unavailable');
    return {
        status, state: 'OBSERVED' as const, data: {
            ...Object.fromEntries(enabled.map(key => [key, flag(asRecord(row[key])?.enabled)])),
            required_pull_request_reviews: reviews ? {
                ...flags(reviews, ['dismiss_stale_reviews', 'require_code_owner_reviews', 'require_last_push_approval']),
                required_approving_review_count: Number.isSafeInteger(count) && Number(count) >= 0 ? count : unavailable('Unknown approval count')
            } : unavailable('Classic review requirements unavailable'),
            required_status_checks: checks ? {
                strict: flag(checks.strict), checks: checkSources,
                contexts: Array.isArray(checks.contexts) && checks.contexts.every(value => typeof value === 'string' && value)
                    ? checks.contexts : unavailable('Classic check contexts unavailable')
            } : unavailable('Classic status checks unavailable')
        }
    };
}
/** Human-readable observations only. No raw response bodies, account
 * permissions or action grants cross this boundary. */
export async function inspectGitHubRepository(source: GitHubReadClient, owner: string, name: string, branch?: string, caller?: AbortSignal) {
    const signal = hostedOperationSignal(caller);
    checkGitHubRead(signal);
    validateGitHubInspectionTarget(owner, name, branch);
    const { client, receipts, check } = source.inspection(signal);
    const actor = actorIdentity(await client.authenticatedUser(signal));
    const repo = repositoryIdentity(await client.repository(owner, name, signal), owner, name);
    const defaultBranch = isGitHubInspectionBranch(repo.defaultBranch) ? repo.defaultBranch : null;
    const selected = branch ?? defaultBranch;
    const [canonicalOwner, canonicalName] = repo.fullName.split('/') as [string, string];
    const readBranch = async (selected: string) => branchObservation(await client.branch(owner, name, selected, signal), selected);
    const observed = selected
        ? await readBranch(selected)
        : unavailable('No usable default branch was available. Select an existing branch.');
    const collection = async <T>(read: () => Promise<T>) => {
        try { return { state: 'OBSERVED' as const, items: await read() }; }
        catch {
            check();
            return unavailable('Complete collection unavailable. Check the request statuses, visibility and native identities.');
        }
    };
    const rulesets = await collection(async () => ruleSets((await client.repositoryRulesets(owner, name, signal)).items, canonicalOwner, canonicalName));
    const missing = unavailable('A current branch head is required');
    const effectiveBranchRules = observed.state === 'OBSERVED'
        ? await collection(async () => visibleBranchRules((await client.branchRules(owner, name, observed.value.name, signal)).items, canonicalOwner, canonicalName))
        : missing;
    const protection = observed.state === 'OBSERVED'
        ? classicProtection(await client.branchProtection(owner, name, observed.value.name, signal)) : missing;
    const classic = async () => {
        const unknown = { status: 'unavailable' as const, reason: 'Complete visible classic inventory unavailable. No absence or visibility proof.' };
        if (observed.state !== 'OBSERVED' || !repo.nodeId) return unknown;
        let value;
        try { value = await client.classicTargetProtection(owner, name, observed.value.name, repo.nodeId, signal); }
        catch { check(); return unknown; }
        check();
        if (value.target.oid !== observed.value.head)
            throw Error('Classic and REST branch heads disagree. Inspect the current branch again.');
        const { kind, repositoryNodeId, target, rules, matchedRuleIds, completeVisibleConnections, visibility, absence, limitations } = value;
        return {
            status: 'observed' as const, value: {
                kind, repositoryNodeId, target, rules, matchedRuleIds,
                completeVisibleConnections, visibility, absence, limitations,
                ...(value.viewerCanAdminister === undefined ? {} : { viewerCanAdminister: value.viewerCanAdminister }),
                ...(value.directRuleId === undefined ? {} : { directRuleId: value.directRuleId })
            }
        };
    };
    const classicInventory = await classic();
    if (observed.state === 'OBSERVED' && !sameJson(observed, await readBranch(observed.value.name)))
        throw Error('Selected GitHub branch changed or became unavailable during inspection');
    const laterActor = actorIdentity(await client.authenticatedUser(signal));
    if (!sameJson(actor, laterActor)) throw Error('Authenticated GitHub actor changed during inspection');
    const laterRepo = repositoryIdentity(await client.repository(owner, name, signal), owner, name);
    if (!sameJson(repo, laterRepo)) throw Error('GitHub repository changed during inspection');
    check();
    const partial = [observed, rulesets, effectiveBranchRules].some(entry => entry.state === 'UNAVAILABLE');
    return {
        kind: 'repository-observation' as const, status: partial ? 'PARTIAL' : 'OBSERVED',
        provider: 'github.com' as const, apiBase: 'https://api.github.com', observedAt: new Date().toISOString(), actor,
        repository: { id: repo.id, fullName: repo.fullName, branch: selected },
        observations: {
            user: { status: 200, data: { ...actor, type: 'User' } },
            repository: { status: 200, data: { id: repo.id, full_name: repo.fullName, default_branch: defaultBranch, ...repo.settings } },
            branch: observed, rulesets, effectiveBranchRules, classicTargetProtection: protection, classicInventory
        },
        receipts,
        limitations: [
            'Read-only observations. No action permission, approval, bypass or token-write capability is inferred.',
            'Rule-set summaries do not establish applicability. Inspect unsupported rules, classic check sources and bypass conditions in GitHub.',
            'HTTP 404 is not absence proof. Optional classic reads and individual fields can remain unavailable after a successful branch read.',
            'Separate requests are not an atomic policy snapshot.'
        ],
        nextAction: partial ? 'Check the selected branch and credential visibility before relying on these observations.'
            : 'Check classic protection and the individual pull request in GitHub before integration.'
    };
}
