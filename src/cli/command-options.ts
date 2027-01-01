/** Validate command operands before the controller takes the installation writer lock. */
import { isDelegationLimit } from '../shared/delegation.js';
import { isAbsolute } from 'node:path';
import { isPageSize, isUuidV4 } from '../shared/values.js';
import { isSha256 } from '../shared/digest.js';
import {
    defaultTransferTimeoutMs, maximumAllowance, maximumGitOutputBytes, maximumNativeGitCommandTimeoutMs,
} from '../app/operational-limits.js';
import type { EffectsProfile, EffectDelegationConfig } from '../controller/effect-types.js';
import type { RuntimeProfile } from '../controller/types.js';
import { type Invocation, nonnegativeInteger, required, UsageError } from './arguments.js';

type Options = Invocation['options'];

function integer(options: Options, key: string) {
    return nonnegativeInteger(required(options, key), key);
}

function optionalInteger(options: Options, key: string) {
    return options.has(key) ? integer(options, key) : undefined;
}

function positiveInteger(options: Options, key: string) {
    const value = optionalInteger(options, key);
    if (value !== undefined && value < 1)
        throw new UsageError(`--${key} must be a positive safe integer`);
    return value;
}

// parseInvocation restricts --limit to routes that page through retained records.
export function paginationOptions(options: Options) {
    const limit = optionalInteger(options, 'limit');
    if (limit !== undefined && !isPageSize(limit))
        throw new UsageError('--limit must be between 1 and 100');
    const before = options.get('before');
    return {
        ...(limit !== undefined ? { limit } : {}),
        ...(before !== undefined ? { before } : {}),
    };
}

export function runtimeProfile(options: Options): RuntimeProfile | undefined {
    const names = ['docker-binary', 'docker-context', 'image', 'docker-config-directory'];
    if (!names.some(name => options.has(name)))
        return undefined;
    const dockerBinary = required(options, 'docker-binary');
    if (!isAbsolute(dockerBinary))
        throw new UsageError('--docker-binary must be absolute');
    return {
        dockerBinary,
        dockerContext: required(options, 'docker-context'),
        image: required(options, 'image'),
        ...(options.has('docker-config-directory')
            ? { dockerConfigDirectory: required(options, 'docker-config-directory') }
            : {})
    };
}

function effectsProfile(options: Options): EffectsProfile | undefined {
    if (!['git-binary', 'git-timeout-ms', 'git-output-bytes'].some(name => options.has(name)))
        return undefined;
    const gitBinary = required(options, 'git-binary');
    if (!isAbsolute(gitBinary))
        throw new UsageError('--git-binary must be absolute');
    const commandTimeoutMs = optionalInteger(options, 'git-timeout-ms') ?? defaultTransferTimeoutMs;
    const maxOutputBytes = optionalInteger(options, 'git-output-bytes') ?? maximumGitOutputBytes;
    if (commandTimeoutMs < 1 || commandTimeoutMs > maximumNativeGitCommandTimeoutMs)
        throw new UsageError('--git-timeout-ms must be between 1 and ' + maximumNativeGitCommandTimeoutMs);
    if (maxOutputBytes < 1 || maxOutputBytes > maximumGitOutputBytes)
        throw new UsageError('--git-output-bytes must be between 1 and ' + maximumGitOutputBytes);
    return { gitBinary, commandTimeoutMs, maxOutputBytes };
}

function targetGrants(options: Options, key: 'delegate-integrations' | 'delegate-pr-handoffs'): readonly EffectDelegationConfig[] | undefined {
    const value = options.get(key);
    if (value === undefined)
        return undefined;
    const label = key === 'delegate-integrations' ? 'Integration' : 'PR handoff';
    const grants = value.split(',').map(part => {
        const pieces = part.split(':');
        if (pieces.length !== 3 || !/^[A-Za-z0-9_-]{1,100}$/.test(pieces[0]!) || !/^[A-Za-z0-9_-]{1,100}$/.test(pieces[1]!)) {
            throw new UsageError('--' + key + ' requires PROJECT:TARGET:LIMIT triples');
        }
        const operationLimit = nonnegativeInteger(pieces[2]!, key);
        if (!isDelegationLimit(operationLimit))
            throw new UsageError(label + ' limits must be between 1 and 100');
        return { projectId: pieces[0]!, targetId: pieces[1]!, operationLimit };
    });
    if (grants.length > 100 || new Set(grants.map(grant => `${grant.projectId}:${grant.targetId}`)).size !== grants.length) {
        throw new UsageError(label + ' grants require at most 100 distinct project/target pairs');
    }
    return grants;
}

export async function validateSetup({ command, options }: Invocation) {
    if (command === 'auth login') {
        required(options, 'provider');
        if (!['api_key', 'oauth'].includes(required(options, 'method')))
            throw new UsageError('--method must be api_key or oauth');
        if (!process.stdin.isTTY || !process.stderr.isTTY)
            throw new UsageError('Login requires an interactive terminal');
    }
    if (command === 'auth logout' || command === 'models default')
        required(options, 'provider');
    if (command === 'models default')
        required(options, 'model');
    if (command === 'models role-set' || command === 'models role-reset') {
        const { applicationModelRoles } = await import('../app/model-roles.js');
        if (!(applicationModelRoles as readonly string[]).includes(required(options, 'role')))
            throw new UsageError('Unknown workflow role');
    }
    if (command === 'models role-set') {
        required(options, 'provider');
        required(options, 'model');
    }
    if (options.has('thinking') && !['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(required(options, 'thinking')))
        throw new UsageError('Invalid thinking level');
    if (command === 'change start' || command === 'change prepare') {
        if (options.has('provider') !== options.has('model') || options.has('thinking') && !options.has('model'))
            throw new UsageError('Application model selection requires paired --provider and --model');
        if (options.has('model-profile') && options.has('provider'))
            throw new UsageError('Choose an application model or --model-profile');
        if (command === 'change prepare' && (options.has('model-source') || options.has('provider'))
            && options.get('model-source') !== 'application')
            throw new UsageError('Use --model-source application for application preparation');
    }
    if (command === 'models scope')
        required(options, 'patterns');
    if ((command === 'models configure' || command === 'setup save') && !isAbsolute(required(options, 'file')))
        throw new UsageError('--file must be an absolute owner-only JSON file');
    if (command === 'settings set') {
        required(options, 'key');
        required(options, 'value');
    }
    if (command === 'settings approve-project')
        required(options, 'project');
    if (command === 'project register') {
        required(options, 'id');
        required(options, 'root');
    }
}

export async function goalOptions({ command, options }: Invocation) {
    if (command.startsWith('goal ') && !['goal create', 'goal list'].includes(command))
        required(options, 'goal');
    if (['goal run', 'goal resume', 'goal answer', 'goal pause', 'goal cancel', 'goal skip-retry', 'goal revise', 'goal extend', 'goal reopen', 'goal restore-scope'].includes(command))
        integer(options, 'revision');
    if (command === 'goal restore-scope')
        integer(options, 'generation');
    if ((command === 'goal answer' || command === 'goal skip-retry') && !isSha256(required(options, 'fingerprint'))) {
        const field = command === 'goal answer' ? 'ownerQuestion' : 'skippableRetry';
        throw new UsageError('--fingerprint must be the exact ' + field + ' fingerprint from goal inspect');
    }
    if (command === 'goal answer')
        required(options, 'message');
    if (['goal pause', 'goal cancel', 'goal revise', 'goal extend', 'goal reopen'].includes(command))
        required(options, 'reason');
    if (command === 'goal create')
        required(options, 'conversation');
    let goalCriteria: string[] | undefined;
    let requestedGoalEndpoint: import('../controller/goal-types.js').GoalEndpoint | undefined;
    if (command === 'goal create' || command === 'goal revise') {
        const { goalEndpoint } = await import('../controller/goal-definition.js');
        requestedGoalEndpoint = goalEndpoint(required(options, 'endpoint'));
        required(options, 'objective');
        let values: unknown;
        try {
            values = JSON.parse(required(options, 'criteria'));
        }
        catch {
            throw new UsageError('--criteria requires a non-empty JSON array of strings');
        }
        if (!Array.isArray(values) || !values.length || !values.every(x => typeof x === 'string' && x.trim()))
            throw new UsageError('--criteria requires an explicit nonempty JSON string array');
        goalCriteria = values;
    }
    if (command === 'goal extend')
        integer(options, 'units');
    const turnLimit = optionalInteger(options, 'turn-limit');
    return { goalCriteria, requestedGoalEndpoint, turnLimit } as const;
}

async function validateInspection(options: Options, repositoryProvider: string) {
    const owner = required(options, 'owner'), repository = required(options, 'repo');
    required(options, 'credential-profile');
    if (repositoryProvider !== 'github' && repositoryProvider !== 'gitea' && repositoryProvider !== 'gitlab')
        throw new UsageError('--provider must be github, gitea or gitlab');
    const base = repositoryProvider === 'github' ? options.get('api-base') : required(options, 'api-base');
    const { selectRepositoryInspection } = await import('../platform/repository-observation.js');
    try {
        return selectRepositoryInspection(repositoryProvider, owner, repository, base, options.get('branch'));
    }
    catch (error) {
        throw new UsageError(error instanceof Error ? error.message : 'Invalid repository inspection target');
    }
}

async function validateObservedTarget(options: Options) {
    const provider = required(options, 'provider');
    required(options, 'owner');
    required(options, 'repo');
    required(options, 'credential-profile');
    const { validateGitHubConfigurationPath, validateRepositoryIdentityPath } = await import('../platform/repository-identity.js');
    try {
        if (provider === 'github') {
            if (options.has('api-base'))
                throw Error('GitHub registration uses fixed GitHub.com; no --api-base');
            validateGitHubConfigurationPath(required(options, 'owner'), required(options, 'repo'));
        }
        else if (provider === 'gitea' || provider === 'gitlab') {
            const { repositoryApiBase } = await import('../platform/repository-inspect-transport.js');
            repositoryApiBase(provider, required(options, 'api-base'));
            validateRepositoryIdentityPath(provider, required(options, 'owner'), required(options, 'repo'));
        }
        else
            throw Error('--provider must be github, gitea or gitlab');
    }
    catch (error) {
        throw new UsageError(error instanceof Error ? error.message : 'Invalid registration target');
    }
}

async function mergeTarget(options: Options) {
    const resourceId = required(options, 'resource');
    const sourceBranchTargetId = required(options, 'source-target');
    const baseRef = required(options, 'base');
    required(options, 'credential-profile');
    try {
        (await import('../platform/github-merge-protocol.js')).mergeBranchName(baseRef);
    }
    catch {
        throw new UsageError('--base requires one literal Git branch name');
    }
    return Object.freeze({ resourceId, sourceBranchTargetId, baseRef });
}

export async function repositoryOptions({ command, options }: Invocation) {
    const repositoryProvider = options.get('provider') ?? 'github';
    const inspection = command === 'repo inspect' ? await validateInspection(options, repositoryProvider) : undefined;
    const configurationNetwork = ['repo preview', 'repo apply', 'repo reconcile', 'repo audit', 'repo guide'].includes(command);
    const applyRevision = command === 'repo apply' ? positiveInteger(options, 'revision') : undefined;
    const mergeRegistrationRequest = command === 'merge register-target' ? await mergeTarget(options) : undefined;
    const contributionNetwork = ['repo track', 'repo parent', 'repo refresh'].includes(command);
    if (contributionNetwork)
        required(options, 'credential-profile');
    if (command === 'repo track') {
        required(options, 'repository-profile');
        const kind = required(options, 'kind');
        if (kind !== 'issue' && kind !== 'pull-request')
            throw new UsageError('--kind must be issue or pull-request');
    }
    const contributionNumber = command === 'repo track' ? integer(options, 'number') : undefined;
    if (contributionNumber !== undefined && contributionNumber < 1)
        throw new UsageError('--number must be positive');
    if (['repo parent', 'repo contributions', 'repo summary'].includes(command))
        required(options, 'resource');
    const contributionRevision = command === 'repo parent'
        ? integer(options, 'revision')
        : command === 'repo summary' ? optionalInteger(options, 'revision') : undefined;
    const resourceIds = command === 'repo refresh' && options.has('resources') ? required(options, 'resources').split(',') : undefined;
    if (resourceIds && (resourceIds.length > 4 || new Set(resourceIds).size !== resourceIds.length ||
        resourceIds.some(id => !id || !/^[A-Za-z0-9_-]{1,100}$/.test(id))))
        throw new UsageError('--resources requires one to four distinct resource IDs');
    const observedRegistration = command === 'repo register-target' && !options.has('target-profile');
    if (observedRegistration) {
        await validateObservedTarget(options);
    }
    else if (command === 'repo register-target') {
        required(options, 'target-profile');
        if (['provider', 'api-base', 'owner', 'repo', 'credential-profile'].some(key => options.has(key)))
            throw new UsageError('Choose --target-profile or observed provider registration, not both');
    }
    if (configurationNetwork)
        required(options, 'credential-profile');
    if (command === 'repo preview') {
        required(options, 'target');
        required(options, 'profile');
    }
    if (['repo apply', 'repo reconcile', 'repo audit', 'repo plan'].includes(command))
        required(options, 'plan');
    if (command === 'repo guide') {
        required(options, 'target');
        required(options, 'branch');
    }
    return {
        repositoryProvider, inspection, configurationNetwork, applyRevision, mergeRegistrationRequest, contributionNetwork,
        contributionNumber, contributionRevision, resourceIds, observedRegistration,
    } as const;
}

export function deliveryOptions({ command, options }: Invocation) {
    if (command === 'publication register-target')
        required(options, 'target-profile');
    if (command === 'publication delegate') {
        required(options, 'work');
        required(options, 'target');
        required(options, 'grant-profile');
    }
    if (command === 'publication prepare') {
        required(options, 'target');
        required(options, 'payload-file');
    }
    if (command === 'publication prepare-contribution-summary') {
        required(options, 'resource');
        required(options, 'revision-id');
        required(options, 'target');
    }
    if (['publication dispatch', 'publication reconcile', 'publication inspect'].includes(command))
        required(options, 'operation');
    if (['publication dispatch', 'publication reconcile'].includes(command))
        required(options, 'credential-profile');
    const nativeLocal = ['local git', 'local prepare', 'local evidence', 'local candidate', 'local audit'].includes(command);
    const effectProfile = nativeLocal ? undefined : effectsProfile(options);
    if (nativeLocal && !isAbsolute(required(options, 'git-binary')))
        throw new UsageError('--git-binary must be an absolute trusted executable');
    const effectDelegations = targetGrants(options, 'delegate-integrations');
    if (effectDelegations && !effectProfile)
        throw new UsageError('Integration grants require an explicit Git profile');
    if ((command === 'goal run' || command === 'goal resume') && options.has('credential-profile') && !effectProfile)
        throw new UsageError('Hosted branch credentials require an explicit Git profile');
    // Same retained acknowledgement as owner PR handoff preparation. A handoff cannot send a merge.
    const mergeDelegations = targetGrants(options, 'delegate-pr-handoffs')?.map(grant => ({
        ...grant, notifications: 'allow-merge-notifications' as const
    }));
    if (mergeDelegations)
        required(options, 'pr-handoff-credential-profile');
    if (command === 'effect register-target')
        required(options, 'target-profile');
    if (['effect delegate-integration', 'effect prepare-integration'].includes(command)) {
        required(options, 'work');
        required(options, 'target');
    }
    if (['effect dispatch', 'effect reconcile', 'effect inspect', 'merge inspect'].includes(command))
        required(options, 'operation');
    if (['effect register-target', 'effect prepare-integration', 'effect dispatch', 'effect reconcile'].includes(command) && !effectProfile)
        throw new UsageError('Native effect entry requires explicit GIT options; use --help');
    const effectLimit = ['effect delegate-integration', 'publication delegate'].includes(command)
        ? integer(options, 'operation-limit')
        : undefined;
    if (effectLimit !== undefined && !isDelegationLimit(effectLimit))
        throw new UsageError('--operation-limit must be between 1 and 100');
    const effectScope = options.get('scope');
    if (effectScope !== undefined && effectScope !== 'work' && effectScope !== 'delegation-lineage')
        throw new UsageError('--scope must be work or delegation-lineage');
    const effectMode = options.get('mode') ?? 'ordinary';
    if (effectMode !== 'ordinary' && effectMode !== 'owner-override')
        throw new UsageError('--mode must be ordinary or owner-override');
    return { effectProfile, effectDelegations, mergeDelegations, effectLimit, effectScope, effectMode } as const;
}

export function changeOptions({ command, options }: Invocation) {
    if (command.startsWith('work '))
        required(options, 'work');
    if (command === 'change prepare' || command === 'change start') {
        required(options, 'project');
        required(options, 'message');
    }
    if (['change activate', 'change inspect', 'change run', 'change resume', 'change replan', 'change extend-resolution', 'change refresh-criteria',
        'change allowance', 'change configure-allowance'].includes(command))
        required(options, 'work');
    const developmentPolicy = command === 'change configure-allowance' ? {
        version: 1 as const,
        baseRepairs: integer(options, 'base-repairs'),
        conditionalRepairs: integer(options, 'conditional-repairs'),
        technicalReentries: integer(options, 'technical-reentries'),
        activeTimeMs: null, providerRequests: null, cost: 'unavailable' as const,
    } : undefined;
    if (developmentPolicy) {
        required(options, 'reason');
        if (!/^[a-f0-9]{64}$/u.test(required(options, 'fingerprint')))
            throw new UsageError('--fingerprint must be the exact policy fingerprint from change allowance');
        if (developmentPolicy.baseRepairs > maximumAllowance || developmentPolicy.conditionalRepairs > 1 ||
            developmentPolicy.technicalReentries > maximumAllowance)
            throw new UsageError(`Development policy requires --base-repairs and --technical-reentries 0..${maximumAllowance}, --conditional-repairs 0|1`);
    }
    if (command === 'change activate') {
        required(options, 'epoch');
        if (options.has('resume-cancelled') && !['true', 'false'].includes(required(options, 'resume-cancelled')))
            throw new UsageError('--resume-cancelled must be true or false');
    }
    if (command === 'change refresh-criteria') {
        required(options, 'reason');
        if (options.has('fingerprint') && !/^[a-f0-9]{64}$/u.test(required(options, 'fingerprint')))
            throw new UsageError('--fingerprint must match the workflow review from change inspect --rules');
    }
    const resolutionLimit = positiveInteger(options, 'resolution-limit');
    const executionLimit = positiveInteger(options, 'execution-limit');
    const maximumSteps = positiveInteger(options, 'maximum-steps');
    return { developmentPolicy, resolutionLimit, executionLimit, maximumSteps } as const;
}

export function localOptions({ command, options }: Invocation) {
    if (command === 'local check') {
        required(options, 'project');
        required(options, 'command');
    }
    if (['local inspect', 'local protection', 'local protect', 'local git', 'local conventions', 'local configure', 'local prepare',
        'local evidence', 'local candidate', 'local audit', 'local candidates', 'local candidate-check'].includes(command))
        required(options, 'project');
    if (['local evidence', 'local candidate'].includes(command))
        required(options, 'work');
    if (['local audit', 'local candidate-check'].includes(command))
        required(options, 'candidate');
    if (command === 'local candidates' && options.has('before')) {
        const cursor = required(options, 'before');
        if (!isUuidV4(cursor.slice(0, 36)) || cursor[36] !== '.' || !isSha256(cursor.slice(37)))
            throw new UsageError('--before must be the value returned as nextCursor');
    }
    if (command === 'local audit')
        required(options, 'commit');
    const localRevision = command === 'local configure' ? integer(options, 'revision') : undefined;
    if (command === 'local configure' && !isAbsolute(required(options, 'profile')))
        throw new UsageError('--profile must be an absolute private JSON file');
    if (['local prepare', 'local candidate'].includes(command) && !isAbsolute(required(options, 'message-file')))
        throw new UsageError('--message-file must be an absolute text file');
    const protectionRevision = command === 'local protect' ? integer(options, 'revision') : undefined;
    if (command === 'local protect')
        required(options, 'policy-profile');
    return { localRevision, protectionRevision } as const;
}

export function conversationOptions({ command, options }: Invocation) {
    if (command === 'conversation start') {
        required(options, 'project');
        required(options, 'message');
    }
    if (['conversation inspect', 'conversation inputs', 'conversation parent', 'conversation project', 'conversation archive', 'conversation restore',
        'conversation reclaim', 'conversation delete'].includes(command))
        required(options, 'conversation');
    const relationRevision = command === 'conversation parent' ? integer(options, 'revision') : undefined;
    const scopeGeneration = command === 'conversation project' ? integer(options, 'generation') : undefined;
    if (command === 'conversation project')
        required(options, 'project');
    const lifecycleGeneration = ['conversation archive', 'conversation restore', 'conversation reclaim', 'conversation delete'].includes(command)
        ? integer(options, 'generation')
        : undefined;
    const resourceMode = options.get('completed-resource-mode') ?? 'immediate';
    if (resourceMode !== 'immediate' && resourceMode !== 'finite')
        throw new UsageError('completed-resource-mode must be immediate or finite');
    const resourceIdleMs = optionalInteger(options, 'completed-resource-idle-ms') ?? 0;
    const resourceLimit = optionalInteger(options, 'completed-resource-limit') ?? 0;
    if (resourceIdleMs > 86_400_000 || resourceLimit > 16)
        throw new UsageError('--completed-resource-idle-ms must be between 0 and 86400000 and --completed-resource-limit between 0 and 16');
    const delegatedProjects = options.has('delegate-projects') ? required(options, 'delegate-projects').split(',') : undefined;
    if (delegatedProjects && (delegatedProjects.some(id => !/^[A-Za-z0-9_-]{1,100}$/.test(id)) || new Set(delegatedProjects).size !== delegatedProjects.length))
        throw new UsageError('--delegate-projects requires distinct registered IDs separated by commas');
    const maxAssignments = optionalInteger(options, 'max-assignments');
    if (maxAssignments !== undefined && (maxAssignments < 1 || maxAssignments > 100))
        throw new UsageError('--max-assignments must be between 1 and 100');
    const completedViewLimit = optionalInteger(options, 'completed-view-limit') ?? 2;
    const viewIdleGraceMs = optionalInteger(options, 'view-idle-grace-ms') ?? 60_000;
    if (completedViewLimit > 100)
        throw new UsageError('--completed-view-limit must be between 0 and 100');
    if (viewIdleGraceMs > 86_400_000)
        throw new UsageError('--view-idle-grace-ms must be between 0 and 86400000');
    if (command === 'conversation ui') {
        if (options.has('project') && options.has('conversation'))
            throw new UsageError('Select an existing --conversation or create with --project');
        if (!process.stdin.isTTY || !process.stdout.isTTY)
            throw new UsageError('Interactive conversation entry requires a terminal on stdin and stdout');
    }
    return {
        relationRevision, scopeGeneration, lifecycleGeneration, resourceMode, resourceIdleMs,
        resourceLimit, delegatedProjects, maxAssignments, completedViewLimit, viewIdleGraceMs,
    } as const;
}

export function resumeOptions({ command, options }: Invocation) {
    const cwd = options.get('cwd');
    if (cwd !== undefined && cwd !== 'work' && cwd !== 'scratch')
        throw new UsageError('--cwd must be work or scratch');
    const epoch = optionalInteger(options, 'epoch');
    const isExtension = command === 'work extend' || command === 'change extend-resolution';
    const additional = isExtension ? integer(options, 'units') : undefined;
    if (isExtension) {
        required(options, 'reason');
        if (!additional)
            throw new UsageError('--units must be a positive safe integer');
    }
    if (command === 'work resume' && options.has('command') && options.has('message'))
        throw new UsageError('Resume accepts either --command or --message');
    if (command === 'work resume' && options.has('command') && options.has('model-profile'))
        throw new UsageError('A command resume does not accept a model profile');
    return { cwd, epoch, additional } as const;
}
