import { randomUUID } from 'node:crypto';
import { acceptanceContextResources, type CreatedAcceptanceContext } from './hosted-context.js';
import { GitHubReadClient } from './github-read-client.js';
import { githubActorIdentity, githubRepositoryIdentity, isRepositoryGuidanceBranch } from './repository-identity.js';
import {
    checkGitHubRead, resolveReadLimits, githubReadSignal, hostedOperationSignal, hostedPreflightFreshnessMs, nativeConfigurationTransport, type NativeConfigurationTransport, type ReadLimits,
    type ReadTransport
} from './github-transport.js';
import { createNativeCapabilityObserver, createNativePublicOwnerCapabilityObserver } from './github-capability.js';
import { createNativePolicyObserver, type HostedPolicyObservation } from './github-policy.js';
import {
    guidanceRule, visibleBranchRules, normalizePolicyRule, normalizePolicySet, policyCanonical, policyHash, policyObject,
    policySetKey, policyText, policyId
} from './github-policy-schema.js';
import { githubMergeKeys as mergeKeys, githubMergePayload as mergePayload, parseConfigurationProfile, unchangedGitHubFields } from './github-configuration-profile.js';
import type {
    ConfigurationPlan, ConfigurationPreviewInput, ConfigurationStep, ConfigurationReceipt, ConfigurationTarget, ConfigurationProfile,
    PreparedConfigurationStep, ConfigurationAttempt, RetainedConfigurationStep, ConfigurationReconciliation, ConfigurationResourceHint,
    ConfigurationAccountObservation, ConfigurationResourceObservation, RetainRuleset
} from './github-configuration-types.js';
import { sha256 } from '../shared/digest.js';
const canonicalOrigin = 'https://api.github.com';
function configurationLimits(input?: Partial<ReadLimits>): ReadLimits {
    return resolveReadLimits(input, { invalid: 'Finite configuration read limits required' });
}
function route(t: ConfigurationTarget) {
    if (t.host !== 'github.com' || !['public', 'private'].includes(t.visibility))
        throw Error('Canonical configuration host/visibility required');
    policyId(t.repositoryId);
    policyId(t.actorUserId);
    policyText(t.repositoryNodeId);
    for (const value of [t.owner, t.repository])
        if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/.test(value))
            throw Error('Canonical configuration repository required');
    return `/repos/${t.owner}/${t.repository}`;
}
function repoIdentity(value: unknown, t: ConfigurationTarget) {
    const r = policyObject(value), owner = policyObject(r.owner);
    if (r.id !== t.repositoryId || r.node_id !== t.repositoryNodeId || r.full_name !== t.owner + '/' + t.repository ||
        r.url !== canonicalOrigin + route(t) || r.visibility !== t.visibility || r.private !== (t.visibility === 'private') ||
        owner.id !== t.actorUserId || owner.type !== 'User' || owner.login !== t.owner)
        throw Error('Configuration repository identity/visibility differs');
    return { id: r.id, nodeId: r.node_id, fullName: r.full_name, visibility: r.visibility as string, ownerId: owner.id };
}
function mergeState(value: unknown) {
    const r = policyObject(value), out: Record<string, boolean> = {};
    for (const key of Object.values(mergeKeys)) {
        if (typeof r[key] !== 'boolean')
            throw Error('Observed merge-method tuple unavailable');
        out[key] = r[key] as boolean;
    }
    return out;
}
function rules(profile: NonNullable<ConfigurationProfile['ruleset']>, existing: unknown[] = []): unknown[] {
    const rows = new Map(existing.map(raw => { const r = policyObject(raw); return [policyText(r.type), structuredClone(r)] as const; }));
    for (const [type, enabled] of [['non_fast_forward', profile.nonFastForward], ['deletion', profile.deletion]] as const) {
        if (enabled)
            rows.set(type, { type });
        else
            rows.delete(type);
    }
    if (Object.hasOwn(profile, 'pullRequest')) {
        const p = profile.pullRequest;
        if (p) {
            const existingPr = rows.get('pull_request') as Record<string, unknown> | undefined;
            // Only a genuinely new PR rule receives explicit provider operands.
            // Existing understood values, including optional-field absence, remain intact.
            const parameters = existingPr ? existingPr.parameters as Record<string, unknown> : {
                required_reviewers: [], allowed_merge_methods: ['merge', 'squash', 'rebase'],
                require_extra_approval_for_unattributed_changes: true,
            };
            rows.set('pull_request',
                {
                    type: 'pull_request',
                    parameters: {
                        ...parameters, required_approving_review_count: p.approvingCount, dismiss_stale_reviews_on_push: p.dismissStale,
                        require_last_push_approval: p.lastPushApproval, require_code_owner_review: p.codeOwner,
                        required_review_thread_resolution: p.threadResolution
                    }
                });
        }
        else
            rows.delete('pull_request');
    }
    if (Object.hasOwn(profile, 'statusChecks')) {
        const c = profile.statusChecks;
        if (c)
            rows.set('required_status_checks',
                {
                    type: 'required_status_checks',
                    parameters: {
                        ...((rows.get('required_status_checks') as Record<string, unknown> | undefined)?.parameters as Record<string, unknown> | undefined),
                        required_status_checks: c.contexts.map(x => ({
                            context: x.context,
                            ...(x.integrationId === undefined ? {} : { integration_id: x.integrationId })
                        })),
                        strict_required_status_checks_policy: c.strict
                    }
                });
        else
            rows.delete('required_status_checks');
    }
    return [...rows.values()];
}
function ownedWritable(value: unknown) {
    const raw = policyObject(value), normalized = normalizePolicySet(raw);
    const known = ['id', 'node_id', 'name', 'source', 'source_type', 'target', 'enforcement', 'conditions', 'rules', 'bypass_actors',
        'current_user_can_bypass', 'created_at', 'updated_at', '_links'];
    if (Object.keys(raw).some(key => !known.includes(key)) || normalized.target !== 'branch' || normalized.sourceType !== 'Repository' ||
        normalized.rules.some(r => !r.supported) || normalized.actors === null ||
        normalized.actors.some(a => a.type !== 'User' || !['always', 'pull_request'].includes(a.mode)))
        throw Error('Owned ruleset has unsupported writable semantics; preview/manual preserves it');
    const conditions = policyObject(raw.conditions);
    if (Object.keys(conditions).some(k => k !== 'ref_name'))
        throw Error('Unsupported owned rule conditions');
    const refs = policyObject(conditions.ref_name);
    if (Object.keys(refs).some(k => !['include', 'exclude'].includes(k)) || !Array.isArray(refs.include) || !Array.isArray(refs.exclude) ||
        [...refs.include, ...refs.exclude].some(v => typeof v !== 'string'))
        throw Error('Unsupported owned ref condition');
    policyText(raw.name);
    return Object.fromEntries(['name', 'target', 'enforcement', 'conditions', 'rules', 'bypass_actors'].map(k => [k, structuredClone(raw[k])]));
}
async function rulesetDetail(client: GitHubReadClient, target: ConfigurationTarget, owned: ConfigurationPreviewInput['ownedRuleset'],
    signal: AbortSignal) {
    const inventory = await client.repositoryRulesets(target.owner, target.repository, signal);
    const ids = new Set<string>();
    for (const item of inventory.items) {
        const r = policyObject(item), key = policyCanonical([r.source_type, r.source, policyId(r.id)]);
        if (ids.has(key))
            throw Error('Repeated configuration inventory identity');
        ids.add(key);
    }
    if (owned) {
        policyId(owned.id);
        policyText(owned.nodeId);
        const detail = await client.repositoryRuleset(target.owner, target.repository, owned.id, signal);
        if (detail.status !== 200)
            throw Error('Owned configuration resource unavailable');
        const d = policyObject(detail.data);
        if (d.id !== owned.id || d.node_id !== owned.nodeId || d.source_type !== 'Repository' ||
            d.source !== target.owner + '/' + target.repository || !inventory.items.some(x => {
                const m = policyObject(x);
                return m.id === d.id && m.node_id === d.node_id && m.source_type === d.source_type && m.source === d.source;
            }))
            throw Error('Owned configuration resource identity differs');
        return d;
    }
}

function rulePayload(p: NonNullable<ConfigurationProfile['ruleset']>, name: string, writable?: Record<string, unknown>) {
    return {
        ...(writable ?? {}), name, target: 'branch', enforcement: p.enforcement,
        conditions: { ref_name: { include: [...p.include], exclude: [...p.exclude] } },
        rules: rules(p, (writable?.rules as unknown[] | undefined) ?? []),
        bypass_actors: p.bypassUsers.map(a => ({ actor_type: 'User', actor_id: a.userId, bypass_mode: a.mode }))
    };
}

interface ConfigurationContext {
    signal: AbortSignal;
    receipts: ConfigurationReceipt[];
    read: ReadTransport;
    start: NativeConfigurationTransport;
}
function matchesGuidanceRepository(value: unknown, target: ConfigurationTarget) {
    const repo = githubRepositoryIdentity(value, target.owner, target.repository);
    const owner = policyObject(policyObject(value).owner);
    policyId(owner.id);
    return repo.id === target.repositoryId && repo.nodeId === target.repositoryNodeId && repo.visibility === target.visibility &&
        owner.login === target.owner && (owner.type === 'User' || owner.type === 'Organization');
}
/** The policy observer can report incomplete access. Identity is mandatory for
 * registered guidance, including every recheck made inside that observer. */
function guidanceIdentity(target: ConfigurationTarget, context: ConfigurationContext) {
    const repository = route(target);
    let actorObserved = false, repositoryObserved = false, failure: Error | undefined;
    const check = () => {
        checkGitHubRead(context.signal);
        if (failure) throw failure;
    };
    const refuse = (error: unknown): never => {
        failure = error instanceof Error ? error : Error('GitHub guidance identity unavailable');
        throw failure;
    };
    const start: NativeConfigurationTransport = (url, request, signal) => {
        check();
        const actor = url.pathname === '/user';
        if (request.method !== 'GET' || (!actor && url.pathname !== repository))
            return context.start(url, request, signal);
        try {
            const result = context.start(url, request, signal);
            return {
                handoff: result.handoff, response: result.response.then(response => {
                    if (response.status !== 200)
                        throw Error('GitHub guidance identity unavailable. Check the registered target and credential visibility.');
                    const matches = actor ? githubActorIdentity(response.data).id === target.actorUserId
                        : matchesGuidanceRepository(response.data, target);
                    if (!matches)
                        throw Error('Guidance native actor/repository differs from the registered target. Register the intended current identity explicitly.');
                    if (actor) actorObserved = true;
                    else repositoryObserved = true;
                    return response;
                }).catch(refuse)
            };
        } catch (error) { return refuse(error); }
    };
    return {
        start,
        observedPair() {
            check();
            return actorObserved && repositoryObserved;
        },
        async readRepository(recheckActor: boolean) {
            check();
            // A missing branch can skip policy collection, including its actor read.
            if (!actorObserved || recheckActor)
                await start(new URL('/user', canonicalOrigin), { method: 'GET' }, context.signal).response;
            return (await start(new URL(repository, canonicalOrigin), { method: 'GET' }, context.signal).response).data;
        }
    };
}
type GuidanceBranchRules = { state: 'OBSERVED'; head: string; rules: ReturnType<typeof guidanceRule>[] } |
{ state: 'UNAVAILABLE'; reason: string };
function applicableBranchRules(observation: Pick<HostedPolicyObservation, 'sets' | 'applicableSetKeys'>) {
    const applicable = new Set(observation.applicableSetKeys);
    return observation.sets.filter(set => set.target === 'branch' && applicable.has(policySetKey(set))).flatMap(set =>
        set.rules.map(rule => guidanceRule(set.sourceType, set.source, set.id, rule)));
}
interface SavedConfiguration {
    plan: ConfigurationPlan;
    step: ConfigurationStep;
    bytes: Uint8Array;
    context: ConfigurationContext;
    preflightExpiresAt: number;
    used: boolean;
    revisionId: string;
}
class ConfigurationReader {
    readonly credentialSessionId = randomUUID();
    private readonly prepared = new WeakMap<PreparedConfigurationStep, SavedConfiguration>();
    private readonly invoked = new Set<string>();
    readonly #fixtureWrites: boolean;
    readonly #publicOwner: boolean;
    constructor(private readonly native: NativeConfigurationTransport, private readonly bounds: ReadLimits,
        readonly activation: 'disabled' | 'owned-fixture-only' | 'created-private-local-acceptance' | 'public-personal-owner/v1') {
        this.#fixtureWrites = activation !== 'disabled';
        this.#publicOwner = activation === 'public-personal-owner/v1';
    }
    private context(callerSignal?: AbortSignal): ConfigurationContext {
        const signal = hostedOperationSignal(callerSignal), receipts: ConfigurationReceipt[] = [];
        let calls = 0, bytes = 0, items = 0;
        const checkCollection = () => {
            if (bytes > this.bounds.collectionBytes || items > this.bounds.collectionItems)
                throw Error('Configuration global byte/item allowance exhausted');
        };
        const start: NativeConfigurationTransport = (url, request, requestedSignal) => {
            checkGitHubRead(signal);
            checkGitHubRead(requestedSignal);
            checkCollection();
            if (url.origin !== canonicalOrigin)
                throw Error('Configuration canonical endpoint changed');
            if (calls >= this.bounds.pages)
                throw Error('Configuration global request allowance exhausted');
            calls++;
            const requestSignal = requestedSignal && requestedSignal !== signal ? githubReadSignal([signal, requestedSignal]) : signal;
            const result = this.native(url, request, requestSignal);
            return {
                handoff: result.handoff, response: result.response.then(r => {
                    receipts.push({
                        route: url.pathname + url.search, method: request.method, status: r.status, bodyHash: r.bodyHash,
                        bodyBytes: r.bodyBytes, requestId: r.requestId
                    });
                    bytes += r.bodyBytes;
                    items += Array.isArray(r.data) ? r.data.length : 0;
                    // A completed write response may carry a creation identity
                    // that must survive interruption. Only discard a late read.
                    if (request.method === 'GET') checkGitHubRead(requestSignal);
                    checkCollection();
                    return r;
                })
            };
        };
        return { signal, receipts, start, read: (url, s) => start(url, { method: 'GET' }, s).response };
    }
    async previewConfiguration(input: ConfigurationPreviewInput, callerSignal?: AbortSignal): Promise<ConfigurationPlan> { return this.preview(input, this.context(callerSignal)); }
    private async preview(input: ConfigurationPreviewInput, context: ConfigurationContext): Promise<ConfigurationPlan> {
        const captured = structuredClone(input), profile = parseConfigurationProfile(captured.desired), base = route(captured.target);
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(captured.operationId))
            throw Error('Host configuration operation identity required');
        const { signal, receipts, read } = context;
        const client = new GitHubReadClient(canonicalOrigin, read, this.bounds), user = await client.authenticatedUser(signal);
        if (user.status !== 200 || policyObject(user.data).id !== captured.target.actorUserId || policyObject(user.data).type !== 'User')
            throw Error('Actual configuration User identity unavailable');
        const response = await client.repository(captured.target.owner, captured.target.repository, signal);
        if (response.status !== 200)
            throw Error('Configuration repository unavailable');
        const identity = repoIdentity(response.data, captured.target),
            steps: ConfigurationStep[] = [],
            manual: string[] = [],
            preserved = ['Unselected repository fields are not transmitted', 'Third-party and parent rulesets are not writable through this plan'];
        if (profile.ruleset) {
            const d = await rulesetDetail(client, captured.target, captured.ownedRuleset, signal);
            let writable: Record<string, unknown> | undefined, current: unknown = null;
            if (d) {
                try {
                    writable = ownedWritable(d);
                    current = structuredClone(writable);
                }
                catch (error) {
                    manual.push(error instanceof Error ? error.message : 'Owned configuration unsupported');
                }
            }
            if (!captured.ownedRuleset || writable) {
                const p = profile.ruleset;
                const payload = rulePayload(p, captured.ownedRuleset ? p.name : `gitjig/${p.name}/${captured.operationId}`, writable);
                if (policyCanonical(current) !== policyCanonical(payload)) {
                    const kind = captured.ownedRuleset ? 'update-owned-ruleset' : 'create-ruleset';
                    const basis = { identity, owned: captured.ownedRuleset ?? null, writable: current };
                    steps.push({
                        id: kind, kind, route: base + '/rulesets' + (captured.ownedRuleset ? '/' + captured.ownedRuleset.id : ''),
                        method: captured.ownedRuleset ? 'PUT' : 'POST', basis, basisHash: policyHash(basis), payload,
                        payloadHash: policyHash(payload),
                        fields: Object.keys(payload).filter(k => policyCanonical((current as Record<string, unknown> | null)?.[k] ?? null) !== policyCanonical(payload[k as keyof typeof payload])).map(k => ({
                            path: 'ruleset.' + k,
                            before: (current as Record<string, unknown> | null)?.[k] ?? null, intended: payload[k as keyof typeof payload]
                        })),
                        ...(captured.ownedRuleset ? { ownedRuleset: captured.ownedRuleset } : {})
                    });
                }
            }
        }
        if (profile.mergeMethods) {
            const before = mergeState(response.data), payload = mergePayload(profile.mergeMethods);
            const after = { ...before, ...payload };
            if (!Object.values(after).some(v => v === true))
                throw Error('At least one actual resulting merge method must remain enabled');
            const changes = Object.keys(payload).filter(k => payload[k] !== before[k]);
            if (changes.length) {
                const basis = { identity, mergeMethods: before };
                steps.push({
                    id: 'patch-merge-methods', kind: 'patch-merge-methods', route: base, method: 'PATCH', basis,
                    basisHash: policyHash(basis), payload, payloadHash: policyHash(payload),
                    fields: changes.map(k => ({ path: k, before: before[k], intended: payload[k] }))
                });
            }
        }
        return {
            operationId: captured.operationId, target: captured.target, profile, profileHash: policyHash(profile), steps, preserved, manual,
            limitations: ['Native PUT/PATCH have no claimed server CAS; same-object concurrent edits may race preflight',
                'Visible metadata/granted scopes are not actual Administration-write acceptance',
                'Actual effective guidance requires current native policy observation, not profile files',
                this.activation === 'public-personal-owner/v1'
                    ? 'Normal writes require current PUBLIC personal nonfork User/admin/granted-scope operands; actual native server decides acceptance'
                    : 'Only the declared fixture/context mutation profile is available'],
            receipts, activation: this.activation
        };
    }
    private step(plan: ConfigurationPlan, id: string): ConfigurationStep {
        route(plan.target);
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(plan.operationId) || plan.profileHash !== policyHash(parseConfigurationProfile(plan.profile)))
            throw Error('Configuration plan/profile identity differs');
        const matches = plan.steps.filter(step => step.id === id);
        if (matches.length !== 1)
            throw Error('Exact configuration step required');
        const step = matches[0]!;
        const base = route(plan.target), expected = step.kind === 'create-ruleset'
            ? { id: 'create-ruleset', method: 'POST', route: base + '/rulesets' }
            : step.kind === 'update-owned-ruleset'
                ? { id: 'update-owned-ruleset', method: 'PUT', route: base + '/rulesets/' + policyId(step.ownedRuleset?.id) }
                : step.kind === 'patch-merge-methods' ? { id: 'patch-merge-methods', method: 'PATCH', route: base } : null;
        if (!expected || step.id !== expected.id || step.method !== expected.method || step.route !== expected.route ||
            step.basisHash !== policyHash(step.basis) || step.payloadHash !== policyHash(step.payload))
            throw Error('Configuration step family/route/basis/payload differs');
        configurationPayloadBytes(step);
        return step;
    }
    private async account(target: ConfigurationTarget, context: ConfigurationContext): Promise<ConfigurationAccountObservation> {
        const capability = (this.#publicOwner
            ? createNativePublicOwnerCapabilityObserver
            : createNativeCapabilityObserver)(context.read, this.bounds.requestTimeoutMs);
        const native = await capability.observePublicationCapability({
            expectedUserId: target.actorUserId,
            target: {
                owner: target.owner, repository: target.repository, repositoryId: target.repositoryId,
                repositoryNodeId: target.repositoryNodeId, visibility: target.visibility
            },
            action: 'create-comment'
        },
            context.signal);
        return {
            kind: 'configuration-account-operands', credentialSessionId: this.credentialSessionId, native, writeAcceptance: 'unestablished',
            activation: 'disabled'
        };
    }
    observeConfigurationAccount(target: ConfigurationTarget, signal?: AbortSignal): Promise<ConfigurationAccountObservation> {
        const captured = structuredClone(target);
        route(captured);
        return this.account(captured, this.context(signal));
    }
    async observeConfigurationGuidance(input: {
        target: ConfigurationTarget;
        branch: string;
    }, signal?: AbortSignal) {
        const captured = structuredClone(input), context = this.context(signal);
        if (!isRepositoryGuidanceBranch(captured.branch, captured.target))
            throw Error('Literal guidance branch required');
        const identity = guidanceIdentity(captured.target, context);
        const observer = createNativePolicyObserver(identity.start, this.bounds);
        let observation: Awaited<ReturnType<typeof observer.observeGuidance>> | undefined;
        let mergeMethods: Record<string, boolean> | null = null;
        const conditions: string[] = [];
        try {
            observation = await observer.observeGuidance({
                expectedUserId: captured.target.actorUserId,
                target: {
                    owner: captured.target.owner, repository: captured.target.repository, repositoryId: captured.target.repositoryId,
                    repositoryNodeId: captured.target.repositoryNodeId, visibility: captured.target.visibility
                },
                branch: captured.branch, expectedBase: await this.guidanceBase(captured.target, captured.branch, context)
            },
                context.signal);
        }
        catch (error) {
            conditions.push(String(error));
        }
        const policy = observation?.policy ?? null;
        let branchRules: GuidanceBranchRules = { state: 'UNAVAILABLE', reason: 'Current branch rules could not be established.' };
        let recheckActor = false;
        if (policy?.completeVisibleInputs) {
            branchRules = { state: 'OBSERVED', head: policy.request.expectedBase, rules: applicableBranchRules(policy) };
        } else if (observation?.branch && identity.observedPair()) {
            recheckActor = true;
            const { target, branch } = captured;
            try {
                let rules;
                if (observation.branch === 'unread') {
                    const client = new GitHubReadClient(canonicalOrigin, context.read, this.bounds);
                    const { items } = await client.branchRules(target.owner, target.repository, branch, context.signal);
                    rules = visibleBranchRules(items, target.owner, target.repository);
                } else rules = applicableBranchRules(observation.branch);
                const head = await this.guidanceBase(target, branch, context);
                if (head !== observation.policy.request.expectedBase)
                    throw Error('Branch head changed during guidance. Inspect the current branch again.');
                branchRules = { state: 'OBSERVED', head, rules };
            } catch (error) {
                checkGitHubRead(context.signal);
                branchRules = { state: 'UNAVAILABLE', reason: String(error) };
            }
        }
        const repository = await identity.readRepository(recheckActor);
        try {
            mergeMethods = mergeState(repository);
        }
        catch (error) {
            conditions.push(String(error));
        }
        checkGitHubRead(context.signal);
        return { credentialSessionId: this.credentialSessionId, policy, branchRules, mergeMethods, receipts: context.receipts, conditions, activation: 'disabled' as const };
    }
    private async guidanceBase(target: ConfigurationTarget, branch: string, context: ConfigurationContext): Promise<string> {
        const result = await context.read(new URL(route(target) + '/git/ref/heads/' + encodeURIComponent(branch), canonicalOrigin), context.signal);
        if (result.status !== 200)
            throw Error('Current guidance base unavailable');
        const r = policyObject(result.data), o = policyObject(r.object);
        if (r.ref !== 'refs/heads/' + branch || o.type !== 'commit' || typeof o.sha !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(o.sha))
            throw Error('Current guidance head identity unavailable');
        return o.sha;
    }
    async prepareConfigurationStep(input: {
        plan: ConfigurationPlan;
        stepId: string;
        revisionId?: string;
        ownedRuleset?: NonNullable<ConfigurationPreviewInput['ownedRuleset']>;
    }, signal: AbortSignal): Promise<PreparedConfigurationStep> {
        if (!this.#fixtureWrites || this.#publicOwner && input.plan.target.visibility !== 'public')
            throw Error('HOSTED_CONFIGURATION_DISABLED: authorized Administration-write acceptance unavailable');
        const captured = structuredClone(input),
            step = this.step(captured.plan, captured.stepId),
            context = this.context(signal),
            revisionId = captured.revisionId ?? 'initial';
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(revisionId))
            throw Error('Host configuration revision identity required');
        const key = this.invocationKey(captured.plan, step, revisionId);
        if (captured.plan.manual.length || this.invoked.has(key))
            throw Error('Manual or previously invoked configuration cannot prepare; read-only reconcile');
        const account = await this.account(captured.plan.target, context);
        if (account.native.state !== 'matched')
            throw Error('Current same-credential User/admin/granted-scope operands unavailable');
        const remaining = captured.plan.steps.slice(captured.plan.steps.indexOf(step));
        const prior = captured.plan.steps[0]!;
        // A new ruleset has a generated name. Recheck its original payload and
        // actual resource identity before preparing the later merge settings.
        if (prior !== step) {
            const identity = prior.ownedRuleset ?? captured.ownedRuleset;
            if (!identity || !(await this.readStep(captured.plan, prior, context, { creationHint: identity })).matched)
                throw Error('Previously applied ruleset changed or unavailable; revised preview required');
        }
        const ownedRuleset = prior === step ? step.ownedRuleset ?? captured.ownedRuleset : undefined;
        const desired: ConfigurationProfile = prior === step ? captured.plan.profile
            : { version: captured.plan.profile.version, mergeMethods: captured.plan.profile.mergeMethods! };
        const fresh = await this.preview({
            operationId: captured.plan.operationId, target: captured.plan.target, desired,
            ...(ownedRuleset ? { ownedRuleset } : {})
        },
            context);
        if (fresh.manual.length || policyCanonical(fresh.steps) !== policyCanonical(remaining))
            throw Error('Configuration relevant basis/desired delta drift; revised preview required');
        if (step.kind === 'create-ruleset') {
            const client = new GitHubReadClient(canonicalOrigin, context.read, this.bounds),
                list = await client.repositoryRulesets(captured.plan.target.owner, captured.plan.target.repository, context.signal);
            if (list.items.some(raw => policyObject(raw).name === step.payload.name))
                throw Error('Creation correlation already visible; reconcile without another POST');
        }
        checkGitHubRead(context.signal);
        const handle = Object.freeze({
            operationId: captured.plan.operationId, stepId: step.id, payloadHash: step.payloadHash,
            credentialSessionId: this.credentialSessionId, revisionId
        });
        this.prepared.set(handle,
            {
                plan: captured.plan, step, bytes: configurationPayloadBytes(step), context,
                preflightExpiresAt: performance.now() + hostedPreflightFreshnessMs, used: false, revisionId
            });
        return handle;
    }
    private invocationKey(plan: ConfigurationPlan, step: ConfigurationStep, revisionId: string) {
        return plan.operationId + ':' + step.id + (step.kind === 'create-ruleset' ? '' : ':' + revisionId);
    }
    inspectPreparedConfigurationPayload(handle: PreparedConfigurationStep) {
        const saved = this.prepared.get(handle);
        if (!saved)
            throw Error('Foreign configuration handle');
        return { jsonUtf8: Uint8Array.from(saved.bytes), sha256: handle.payloadHash };
    }
    private observedFields(step: ConfigurationStep, audit?: RetainedConfigurationStep['audit']) {
        return audit ? [...step.fields, ...unchangedGitHubFields(step)] : step.fields;
    }
    private unknownFields(step: ConfigurationStep, audit?: RetainedConfigurationStep['audit']) {
        return this.observedFields(step, audit).map(field => ({ path: field.path, state: 'unknown' as const, actual: null }));
    }
    private compareFields(fields: readonly { path: string; intended: unknown }[], value: Record<string, unknown>) {
        return fields.map(field => {
            const key = field.path.replace(/^ruleset\./, ''), actual = value[key];
            return {
                path: field.path, state: actual === undefined
                    ? 'unknown' as const
                    : this.sameValue(key, actual, field.intended) ? 'matching' as const : 'conflicting' as const,
                actual: actual ?? null
            };
        });
    }
    private sameValue(key: string, a: unknown, b: unknown): boolean {
        const normalize = (v: unknown): unknown => {
            if (key === 'rules') {
                if (!Array.isArray(v))
                    throw Error('Configuration rules unavailable');
                return v.map(r => normalizePolicyRule(r).meaning).sort((x, y) => policyCanonical(x).localeCompare(policyCanonical(y)));
            }
            if (key === 'bypass_actors') {
                if (!Array.isArray(v))
                    throw Error('Configuration actors unavailable');
                return [...v].sort((x, y) => policyCanonical(x).localeCompare(policyCanonical(y)));
            }
            if (key === 'conditions') {
                const c = policyObject(v), r = policyObject(c.ref_name);
                if (!Array.isArray(r.include) || !Array.isArray(r.exclude))
                    throw Error('Configuration condition unavailable');
                return { ...c, ref_name: { ...r, include: [...r.include].sort(), exclude: [...r.exclude].sort() } };
            }
            return v;
        };
        try {
            return policyCanonical(normalize(a)) === policyCanonical(normalize(b));
        }
        catch {
            return false;
        }
    }
    private ruleHint(value: unknown, target: ConfigurationTarget): ConfigurationResourceHint {
        const r = policyObject(value);
        if (r.source_type !== 'Repository' || r.source !== target.owner + '/' + target.repository || r.target !== 'branch')
            throw Error('Configuration rule target/source differs');
        return { id: policyId(r.id), nodeId: policyText(r.node_id) };
    }
    private async get(context: ConfigurationContext, path: string): Promise<unknown> {
        const r = await context.read(new URL(path, canonicalOrigin), context.signal);
        if (r.status !== 200)
            throw Error('Configuration readback unavailable');
        return r.data;
    }
    private async readStep(plan: ConfigurationPlan, step: ConfigurationStep, context: ConfigurationContext,
        { creationHint: hint, audit, identitySource }: Pick<RetainedConfigurationStep, 'creationHint' | 'audit' | 'identitySource'>,
        retain?: RetainRuleset) {
        const target = plan.target, base = route(target);
        let unchanged: ConfigurationReconciliation['fieldObservations'] = [];
        let observed: Record<string, unknown>,
            creationHint: ConfigurationResourceHint | null = null,
            understood = true,
            resourceObservation: ConfigurationResourceObservation | undefined;
        if (step.kind === 'patch-merge-methods') {
            if (audit && plan.steps.length === 1 && plan.profile.ruleset) {
                if (!audit.ownedRuleset) throw Error('Original owned ruleset identity required for audit');
                const client = new GitHubReadClient(canonicalOrigin, context.read, this.bounds);
                const detail = await rulesetDetail(client, target, audit.ownedRuleset, context.signal);
                if (!detail) throw Error('Original owned ruleset unavailable');
                const current = ownedWritable(detail), desired = rulePayload(plan.profile.ruleset, plan.profile.ruleset.name, current);
                unchanged = this.compareFields(Object.entries(desired).map(([key, intended]) => ({ path: 'ruleset.' + key, intended })), current);
            }
            const value = await this.get(context, base);
            repoIdentity(value, target);
            observed = mergeState(value);
            understood = Object.values(observed).some(v => v === true);
        }
        else {
            let identity = hint ?? step.ownedRuleset;
            if (identity) {
                policyId(identity.id);
                policyText(identity.nodeId);
                if (step.ownedRuleset && (identity.id !== step.ownedRuleset.id || identity.nodeId !== step.ownedRuleset.nodeId))
                    throw Error('Known configuration resource identity differs');
            }
            else {
                const client = new GitHubReadClient(canonicalOrigin, context.read, this.bounds),
                    list = await client.repositoryRulesets(target.owner, target.repository, context.signal);
                const candidates: Record<string, unknown>[] = [], seen = new Set<string>();
                for (const item of list.items) {
                    const r = policyObject(item);
                    policyId(r.id);
                    policyText(r.node_id);
                    policyText(r.name);
                    if (typeof r.source_type !== 'string' || !['Repository', 'Organization', 'Enterprise'].includes(r.source_type) ||
                        typeof r.source !== 'string')
                        throw Error('Configuration lookup incomplete native identity');
                    const key = policyCanonical([r.source_type, r.source, r.id]);
                    if (seen.has(key))
                        throw Error('Configuration lookup repeated identity');
                    seen.add(key);
                    if (r.source_type === 'Repository' && r.source === target.owner + '/' + target.repository && r.name === step.payload.name)
                        candidates.push(r);
                }
                if (candidates.length !== 1)
                    throw Error('Configuration lookup is zero/ambiguous; never resend POST');
                identity = { id: policyId(candidates[0]!.id), nodeId: policyText(candidates[0]!.node_id) };
                retain?.({ creationHint: identity });
            }
            const value = await this.get(context, base + '/rulesets/' + identity.id + '?includes_parents=true'), actual = this.ruleHint(value, target);
            if (actual.id !== identity.id || actual.nodeId !== identity.nodeId)
                throw Error('Configuration detail identity differs');
            creationHint = actual;
            const raw = policyObject(value);
            try {
                observed = ownedWritable(raw);
            }
            catch {
                understood = false;
                observed = Object.fromEntries(['name', 'target', 'enforcement', 'conditions', 'rules', 'bypass_actors'].filter(k => Object.hasOwn(raw, k)).map(k => [k, raw[k]]));
            }
            // Observable same-path repo replacement cannot confirm even an exact rule ID/body.
            const rawRepository = await this.get(context, base), repository = repoIdentity(rawRepository, target);
            if (audit && plan.steps.length === 1 && plan.profile.mergeMethods)
                unchanged = this.compareFields(Object.entries(mergePayload(plan.profile.mergeMethods)).map(([path, intended]) => ({ path, intended })),
                    mergeState(rawRepository));
            if (understood)
                resourceObservation = {
                    version: 'configuration-resource-observation/v1', kind: 'ruleset', identity: actual,
                    identitySource: step.ownedRuleset ? 'owned-plan' : hint ? identitySource ?? 'retained-post-hint' : 'name-correlation',
                    sourceType: 'Repository', source: raw.source as string, target: 'branch', repository, supported: true,
                };
        }
        const fields = [...this.compareFields(this.observedFields(step, audit), observed), ...unchanged],
            allPayload = Object.keys(step.payload).every(key => Object.hasOwn(observed, key) && this.sameValue(key, observed[key], step.payload[key]));
        return {
            observed, fieldObservations: fields, creationHint, ...(resourceObservation ? { resourceObservation } : {}), matched: understood &&
                allPayload && fields.every(f => f.state === 'matching')
        };
    }
    invokePreparedConfigurationStep(handle: PreparedConfigurationStep, retain?: RetainRuleset): Promise<ConfigurationAttempt> {
        const saved = this.prepared.get(handle);
        if (!saved || saved.used)
            throw Error('Foreign or consumed configuration handle');
        saved.used = true;
        const { plan, step, context } = saved,
            key = this.invocationKey(plan, step, saved.revisionId),
            base = {
                operationId: plan.operationId, stepId: step.id, creationHint: null as ConfigurationResourceHint | null,
                observed: null as unknown, fieldObservations: this.unknownFields(step), receipts: context.receipts
            };
        if (!this.#fixtureWrites || this.#publicOwner && plan.target.visibility !== 'public')
            throw Error('HOSTED_CONFIGURATION_DISABLED');
        if (context.signal.aborted || this.invoked.has(key))
            return Promise.resolve({ ...base, handoff: 'not-started', outcome: 'refused', reason: 'Cancelled or previously invoked configuration; no resend' });
        if (performance.now() >= saved.preflightExpiresAt)
            return Promise.resolve({ ...base, handoff: 'not-started', outcome: 'refused', reason: 'Configuration preflight expired; prepare again' });
        let request: ReturnType<NativeConfigurationTransport>;
        try {
            request = context.start(new URL(step.route, canonicalOrigin), { method: step.method, body: saved.bytes }, context.signal);
            if (request.handoff === 'request-created')
                this.invoked.add(key);
        }
        catch {
            return Promise.resolve({ ...base, handoff: 'not-started', outcome: 'refused', reason: 'Native request was not created' });
        }
        // The native request/end above is synchronous. Caller MUST already COMMIT its intent.
        return (async () => {
            try {
                const response = await request.response;
                if (response.status !== (step.kind === 'create-ruleset' ? 201 : 200))
                    return {
                        ...base, handoff: request.handoff, outcome: 'unknown',
                        reason: 'Unsupported native status cannot prove absence or full application'
                    } as ConfigurationAttempt;
                if (step.kind === 'create-ruleset') {
                    base.creationHint = this.ruleHint(response.data, plan.target);
                    retain?.({ creationHint: base.creationHint, creationResponse: context.receipts.at(-1)! });
                }
                else if (step.kind === 'update-owned-ruleset') {
                    const actual = this.ruleHint(response.data, plan.target);
                    if (actual.id !== step.ownedRuleset!.id || actual.nodeId !== step.ownedRuleset!.nodeId)
                        throw Error('Updated resource response identity differs');
                }
                else
                    repoIdentity(response.data, plan.target);
                const readback = await this.readStep(plan, step, context, base.creationHint ? { creationHint: base.creationHint } : {});
                return {
                    ...base, ...readback, handoff: request.handoff, outcome: readback.matched ? 'confirmed' : 'unknown', reason: readback.matched
                        ? 'Exact current native values observed; no CAS/causality claim'
                        : 'Partial/conflicting/unsupported native values observed'
                } as ConfigurationAttempt;
            }
            catch {
                return {
                    ...base, handoff: request.handoff, outcome: 'unknown',
                    reason: 'Native outcome/readback incomplete; read-only reconciliation, no resend'
                } as ConfigurationAttempt;
            }
        })();
    }
    async reconcileConfigurationStep(input: RetainedConfigurationStep, signal?: AbortSignal, retain?: RetainRuleset): Promise<ConfigurationReconciliation> {
        const captured = structuredClone(input),
            step = this.step(captured.plan, captured.stepId),
            context = this.context(signal),
            extra = !captured.audit || captured.plan.steps.length !== 1 ? [] : step.kind === 'patch-merge-methods'
                ? captured.plan.profile.ruleset ? ['ruleset'] : []
                : Object.keys(mergePayload(captured.plan.profile.mergeMethods ?? {})),
            base = {
                operationId: captured.plan.operationId, stepId: step.id, creationHint: captured.creationHint ?? null, observed: null as unknown,
                fieldObservations: [...this.unknownFields(step, captured.audit), ...extra.map(path => ({ path, state: 'unknown' as const, actual: null }))],
                receipts: context.receipts
            };
        try {
            const current = await this.readStep(captured.plan, step, context, captured, retain);
            return {
                ...base, ...current, outcome: current.matched ? 'confirmed' : 'unknown', reason: current.matched
                    ? 'Actual desired values observed; original transport uncertainty remains separate'
                    : 'Current partial/conflicting/unsupported values require explicit revised recovery'
            };
        }
        catch {
            return { ...base, outcome: 'unknown', reason: 'Incomplete/ambiguous current read; no creation absence or resend proof' };
        }
    }
}
export function openGitHubConfigurationReader(options: {
    token: string;
    limits?: Partial<ReadLimits>;
}) {
    const bounds = configurationLimits(options.limits);
    return configurationFacade(new ConfigurationReader(nativeConfigurationTransport(options.token, bounds), bounds, 'public-personal-owner/v1'));
}
/** Internal opaque context join; public configuration remains physically disabled. */
export function createContextConfigurationClient(context: CreatedAcceptanceContext) {
    const resources = acceptanceContextResources(context),
        client = new ConfigurationReader(resources.start, resources.limits, 'created-private-local-acceptance');
    const target = (t: ConfigurationTarget) => {
        resources.assertTarget(t);
        if (t.visibility !== 'private')
            throw Error('Exact private acceptance target required');
    };
    const profile = (p: ConfigurationProfile) => {
        const parsed = parseConfigurationProfile(p);
        if (parsed.ruleset) {
            for (const ref of [...parsed.ruleset.include, ...parsed.ruleset.exclude]) {
                if (!ref.startsWith('refs/heads/'))
                    throw Error('Literal fixture branch condition required');
                resources.assertBranch(ref.slice('refs/heads/'.length));
            }
            if (parsed.ruleset.bypassUsers.some(a => a.userId !== context.target.actorUserId || a.mode !== 'always'))
                throw Error('Exact fixture owning User/always required');
        }
    };
    return Object.freeze({
        credentialSessionId: client.credentialSessionId,
        activation: client.activation,
        previewConfiguration(input: ConfigurationPreviewInput, signal?: AbortSignal) {
            target(input.target);
            profile(input.desired);
            return client.previewConfiguration(input, signal);
        },
        observeConfigurationAccount(input: ConfigurationTarget, signal?: AbortSignal) {
            target(input);
            return client.observeConfigurationAccount(input, signal);
        },
        observeConfigurationGuidance(input: {
            target: ConfigurationTarget;
            branch: string;
        }, signal?: AbortSignal) { target(input.target); resources.assertBranch(input.branch); return client.observeConfigurationGuidance(input, signal); },
        prepareConfigurationStep(input: Parameters<ConfigurationReader['prepareConfigurationStep']>[0], signal: AbortSignal) {
            target(input.plan.target);
            profile(input.plan.profile);
            return client.prepareConfigurationStep(input, signal);
        },
        inspectPreparedConfigurationPayload(handle: PreparedConfigurationStep) { resources.live(); return client.inspectPreparedConfigurationPayload(handle); },
        invokePreparedConfigurationStep(handle: PreparedConfigurationStep, retain?: RetainRuleset) {
            resources.live();
            return client.invokePreparedConfigurationStep(handle, retain);
        },
        reconcileConfigurationStep(input: RetainedConfigurationStep, signal?: AbortSignal, retain?: RetainRuleset) {
            target(input.plan.target);
            return client.reconcileConfigurationStep(input, signal, retain);
        },
    });
}
/** Internal owned native HTTP fixture; never public/model alternate origin. */
export function createOwnedConfigurationFixture(options: {
    origin: string;
    token: string;
    limits?: Partial<ReadLimits>;
}) {
    const origin = new URL(options.origin);
    if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.pathname !== '/' || origin.search || origin.hash ||
        origin.username || origin.password)
        throw Error('Owned configuration fixture required');
    const bounds = configurationLimits(options.limits), native = nativeConfigurationTransport(options.token, bounds);
    return new ConfigurationReader((url, request, signal) => {
        if (url.origin !== canonicalOrigin)
            throw Error('Configuration canonical endpoint changed');
        return native(new URL(url.pathname + url.search, origin.origin), request, signal);
    }, bounds, 'owned-fixture-only');
}
/** Canonical final payload bytes; equality is a data identity, never an effect permit. */
export function configurationPayloadBytes(step: ConfigurationStep): Uint8Array {
    const bytes = Buffer.from(policyCanonical(step.payload));
    if (bytes.length > 132 * 1024)
        throw Error('Configuration payload exceeds native request byte limit');
    if (sha256(bytes) !== step.payloadHash)
        throw Error('Configuration payload hash differs');
    return Uint8Array.from(bytes);
}
/** Pure shape validation before owner allocation; never a permission observation. */
export function validateConfigurationTarget(target: ConfigurationTarget): void { route(structuredClone(target)); }
/** Internal localhost transport counterpart of the normal public owner profile. */
export function createOwnedPublicOwnerConfigurationClient(options: {
    origin: string;
    token: string;
    limits?: Partial<ReadLimits>;
}) {
    const origin = new URL(options.origin);
    if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.pathname !== '/' || origin.search || origin.hash ||
        origin.username || origin.password)
        throw Error('Owned public-owner fixture required');
    const bounds = configurationLimits(options.limits), native = nativeConfigurationTransport(options.token, bounds);
    return configurationFacade(new ConfigurationReader((url, request, signal) => {
        if (url.origin !== canonicalOrigin)
            throw Error('Configuration canonical endpoint changed');
        return native(new URL(url.pathname + url.search, origin), request, signal);
    }, bounds, 'public-personal-owner/v1'));
}
function configurationFacade(client: ConfigurationReader) {
    return Object.freeze({
        credentialSessionId: client.credentialSessionId, activation: client.activation,
        previewConfiguration: client.previewConfiguration.bind(client),
        observeConfigurationAccount: client.observeConfigurationAccount.bind(client),
        observeConfigurationGuidance: client.observeConfigurationGuidance.bind(client),
        prepareConfigurationStep: client.prepareConfigurationStep.bind(client),
        inspectPreparedConfigurationPayload: client.inspectPreparedConfigurationPayload.bind(client),
        invokePreparedConfigurationStep: client.invokePreparedConfigurationStep.bind(client),
        reconcileConfigurationStep: client.reconcileConfigurationStep.bind(client),
    });
}
