import { fieldLayout } from './product-input.js';
import type { RepositoryAddress } from './repository-profile.js';
import {
    repositoryHasConfirmedForwardedTransmission, repositoryHasTransmissionToReconcile, repositoryHasUnsettledTransmission,
    repositoryPlanRequiresPrivateGitHubWrite, type RepositoryConfigurationAudit, type RepositoryConfigurationGuidance,
    type RepositoryConfigurationView
} from '../controller/configuration-types.js';
import { previewedGitLabProtectionId, type RepositoryProfile, type RepositoryTarget } from '../platform/configuration-session.js';
import { githubMergePayload, unchangedGitHubFields } from '../platform/github-configuration-profile.js';
import type { RepositoryObservation } from '../platform/repository-observation.js';
import type { ContributionResource } from '../platform/github-contributions.js';
import { escapeDisplayControls, escapeJsonControls } from './inspection-text.js';
import { translator, uiText, type UiLocale } from './i18n.js';
import { isRecord } from '../shared/values.js';

type Row = Record<string, unknown>;
const bytes = (value: string) => Buffer.byteLength(value, 'utf8');
const literal = (value: unknown) => escapeDisplayControls(JSON.stringify(value) ?? 'not available');
const field = (name: string, value: unknown) => escapeDisplayControls(name) + ': ' + literal(value);
const list = (title: string, values: readonly string[]) => values.length ? [title, ...values.map(value => field('•', value))] : [];

/** One existing scroll view, with whole-field omissions rather than shortened identities. */
function details(lines: string[], original: unknown, next: string, completeSummary = false) {
    const shown: string[] = []; let used = 0, omitted = 0;
    for (const line of lines) {
        if (!completeSummary && (bytes(line) > 8192 || used + bytes(line) + 1 > 24576)) { omitted++; continue; }
        shown.push(line); used += bytes(line) + 1;
    }
    if (omitted) shown.push(`${omitted} summary fields omitted whole by the display limit. ${next}`);
    const originalText = escapeJsonControls(JSON.stringify(original, null, 2));
    shown.push('', 'Original observation · details', bytes(originalText) <= 24576
        ? originalText
        : `Original details omitted as a whole: exceeds 24576 display bytes. ${next} No shortened IDs or paths are substituted.`);
    return shown.join('\n');
}

/** A contribution credential reads the GitHub resource independently of any configuration actor. */
export function contributionDestination(request: ContributionResource, locale: UiLocale) {
    const { owner, repository, repositoryId } = request.repository;
    const name = escapeDisplayControls(owner + '/' + repository);
    const subject = request.kind + ' #' + request.number;
    const id = uiText(locale, 'repository.navigation.repositoryId', { repositoryId });
    const endpoint = 'github · https://api.github.com';
    return {
        label: [subject, name, 'github'].join(' · '),
        title: 'Retained ' + subject + '\n' + name + '\n' + id,
        field(title: string, issue?: string, size?: { columns: number; rows: number }) {
            const context = [subject, name, id, endpoint].join('\n');
            if (size) {
                const { height, available } = fieldLayout(title, issue, size);
                if (height(context) > available) return [issue, subject, id, endpoint].filter(Boolean).join('\n');
            }
            return [issue, context].filter(Boolean).join('\n');
        }
    };
}

/** Before registration there is no verified account or target ID to show instead of the full address. */
export function repositoryAddressPrompt(address: RepositoryAddress, locale: UiLocale, size?: () => { columns: number; rows: number }) {
    const { provider, apiBase, owner, repository } = address;
    const text = provider + ' · ' + literal(apiBase) + '\n' + literal(owner + '/' + repository);
    const fits = (title: string, issue?: string) => {
        if (!size) return true;
        const { height, available } = fieldLayout(title, issue, size());
        return height(text) <= available;
    };
    return {
        text,
        fits: () => fits(uiText(locale, 'repository.credentialFilePrompt')),
        field(title: string, issue?: string) {
            const context = fits(title, issue) ? text : uiText(locale, 'repository.registration.reviewedAddress');
            return [issue, context].filter(Boolean).join('\n');
        }
    };
}

export function repositoryDestination(target: RepositoryTarget, locale: UiLocale) {
    const t = translator(locale);
    const provider = 'provider' in target ? target.provider : 'github';
    const apiBase = 'provider' in target ? target.apiBase : 'https://api.github.com';
    const repository = escapeDisplayControls(target.owner + '/' + target.repository);
    const endpoint = provider + ' · ' + escapeDisplayControls(apiBase);
    const account = t('repository.navigation.account', { actor: target.actorUserId, repositoryId: target.repositoryId });
    const context = [repository, account, endpoint].join('\n');
    return {
        repository, endpoint, account, context,
        row: (id: string) => [repository, endpoint, account, id].join(' · '),
        field(id: string, title: string, issue?: string, size?: { columns: number; rows: number }) {
            if (!size) return [issue, context].filter(Boolean).join('\n');
            const { height, available } = fieldLayout(title, issue, size);
            if (height(context) <= available) return [issue, context].filter(Boolean).join('\n');
            // Preserve the exact registered reference. Omit whole fields rather than clipping one identity into another.
            const reference = t('repository.navigation.targetReference') + '\n' + id;
            let room = available - height(reference);
            const lines: string[] = [];
            const location = height(endpoint) <= room ? endpoint : t('repository.navigation.server', { origin: new URL(apiBase).origin });
            for (const line of [location, repository, account]) {
                const rows = height(line);
                if (rows > room) continue;
                lines.push(line);
                room -= rows;
            }
            return [issue, ...lines, reference].filter(Boolean).join('\n');
        }
    };
}

function targetLines(target: RepositoryTarget, locale: UiLocale = 'en') {
    const t = translator(locale);
    return [field(t('repository.profile.provider'), 'provider' in target ? target.provider : 'github'),
    field(t('repository.profile.base'), 'provider' in target ? target.apiBase : 'https://api.github.com'),
    field(t('repository.profile.repository'), target.owner + '/' + target.repository), field(t('repository.profile.repositoryId'), target.repositoryId),
    field(t('repository.profile.actorId'), target.actorUserId),
    ...'provider' in target
        ? []
        : [field(t('repository.profile.host'), target.host), field(t('repository.profile.nodeId'), target.repositoryNodeId),
        field(t('repository.profile.visibility'), target.visibility)]];
}

/** Preserve native field names, explicit false/zero/empty values and unknown reasons.
 * This is a display traversal, not a policy evaluator or provider normalization. */
function fields(name: string, value: unknown) {
    const lines: string[] = []; let remaining = 180, omitted = false;
    const visit = (name: string, value: unknown, depth: number) => {
        if (--remaining < 0 || depth > 12) { omitted = true; return; }
        if (isRecord(value) && value.state === 'UNAVAILABLE') {
            lines.push(escapeDisplayControls(name) + ': UNAVAILABLE · ' + literal(value.reason)); return;
        }
        if (isRecord(value) && value.state === 'OBSERVED') {
            if (!isRecord(value.value) && !Array.isArray(value.value) || Array.isArray(value.value) && !value.value.length) {
                lines.push(escapeDisplayControls(name) + ': OBSERVED ' + literal(value.value)); return;
            }
            lines.push(escapeDisplayControls(name) + ': OBSERVED'); visit(name, value.value, depth + 1); return;
        }
        if (Array.isArray(value) && value.length) {
            for (let i = 0; i < value.length && remaining >= 0; i++) visit(name + '[' + i + ']', value[i], depth + 1);
            if (remaining < 0) omitted = true;
        } else if (isRecord(value) && Object.keys(value).length) {
            for (const [key, item] of Object.entries(value)) visit(name ? name + '.' + key : key, item, depth + 1);
        } else lines.push(field(name, value));
    };
    visit(name, value, 0);
    if (omitted)
        lines.push('Additional nested fields omitted whole by the summary limit; inspect Original observation details or the matching repo CLI command.');
    return lines;
}

export function repositoryProfileText(profile: RepositoryProfile, target?: RepositoryTarget, locale: UiLocale = 'en', original?: RepositoryConfigurationView) {
    const lead = original ? uiText(locale, 'repository.reviewRetryPreview', {
        id: escapeDisplayControls(original.planId), work: escapeDisplayControls(original.workId), revision: original.revision + 1
    }) : uiText(locale, 'repository.profile.intro');
    // Preview review uses the pager. Keep the complete owner input even when
    // a second, flattened copy would exceed the ordinary inspection view.
    const exact = escapeJsonControls(JSON.stringify(profile, null, 2));
    return [lead,
        uiText(locale, 'repository.reviewPreviewNext'),
        uiText(locale, 'repository.profile.scope'),
        ...(target ? targetLines(target, locale) : []), ...bytes(exact) <= 24576 ? fields('profile', profile) : [],
        '', uiText(locale, 'repository.profile.details'), exact].join('\n');
}

const phases = ['PREVIEWING', 'PREVIEWED', 'APPLYING', 'PARTIAL', 'CONFIRMED', 'REFUSED', 'UNKNOWN', 'CANCELLED'] as const;
export function repositoryPhaseText(phase: RepositoryConfigurationView['phase'], locale: UiLocale, describe = false) {
    if (!phases.includes(phase)) return uiText(locale, 'repository.phase.unavailable');
    const label = uiText(locale, `repository.phase.label.${phase}`, { phase });
    return describe ? label + ' · ' + uiText(locale, `repository.phase.description.${phase}`) : label;
}
export function repositoryPlanReadAction(view: RepositoryConfigurationView) {
    if (view.reconcileRemaining || repositoryHasTransmissionToReconcile(view.steps))
        return 'repository.plan.reconcile' as const;
    if (view.plan && !view.plan.steps.length && !view.plan.manual.length && previewedGitLabProtectionId(view.plan) !== null &&
        (view.phase === 'PREVIEWED' || view.phase === 'UNKNOWN') &&
        repositoryHasConfirmedForwardedTransmission(view.revision, view.steps))
        return 'repository.plan.confirmCurrent' as const;
}
/** A no-op plan still has settings to observe. An unapplied revision with writes has no attempted step to audit. */
export function repositoryPreviewOnly(view: RepositoryConfigurationView): boolean {
    const plan = view.plan;
    if (!plan?.steps.length) return false;
    const current = view.steps.filter(step => step.revision === view.revision);
    return current.length === plan.steps.length && current.every((step, index) =>
        step.stepId === plan.steps[index]!.id && step.kind === plan.steps[index]!.kind && step.state === 'PENDING' &&
        'intent' in step && step.intent === null && step.transportOutcome === null && !step.receiptIds.length);
}
/** Recorded holds only. The controller owns current eligibility and dispatch. */
export function repositoryApplicationReviewAvailable(view: RepositoryConfigurationView): boolean {
    return !view.workInterrupted && !!view.plan && !repositoryPlanRequiresPrivateGitHubWrite(view.plan) && !view.plan.manual.length &&
        previewedGitLabProtectionId(view.plan) !== null &&
        ['PREVIEWED', 'PARTIAL', 'REFUSED', 'UNKNOWN'].includes(view.phase) &&
        new Set(view.steps.map(step => step.journalId)).size === view.steps.length &&
        (view.plan.steps.length > 0 || (!repositoryHasTransmissionToReconcile(view.steps) &&
            !repositoryHasConfirmedForwardedTransmission(view.revision, view.steps))) &&
        !repositoryHasUnsettledTransmission(view.steps) &&
        view.plan.steps.every(step => {
            const [journal, duplicate] = view.steps.filter(candidate => candidate.revision === view.revision && candidate.stepId === step.id);
            return !duplicate && (journal?.state === 'PENDING' || journal?.state === 'CONFIRMED');
        });
}

export function repositoryPlanNextAction(view: RepositoryConfigurationView, locale: UiLocale = 'en', suggestPreview = false) {
    const read = repositoryPlanReadAction(view);
    if (read)
        return uiText(locale, read === 'repository.plan.reconcile'
            ? 'repository.plan.nextReconcile'
            : 'repository.plan.nextConfirmCurrent',
            { action: uiText(locale, read) });
    if (view.retainedRequest)
        return uiText(locale, 'repository.plan.nextRetryPreview', { action: uiText(locale, 'repository.plan.retryPreview') });
    if (view.workInterrupted)
        return uiText(locale, 'repository.plan.workInterrupted', { id: escapeDisplayControls(view.planId) });
    if (view.plan && previewedGitLabProtectionId(view.plan) === null)
        return uiText(locale, 'repository.plan.missingProtectionId', { id: escapeDisplayControls(view.planId) });
    if (view.phase === 'CONFIRMED' || view.nextAction === 'auditRepositoryConfiguration')
        return uiText(locale, 'repository.plan.nextAudit', { action: uiText(locale, 'repository.plan.audit') });
    if (view.plan && repositoryPlanRequiresPrivateGitHubWrite(view.plan))
        return uiText(locale, 'repository.plan.privateReadOnly');
    if (suggestPreview)
        return uiText(locale, 'repository.plan.nextRetryPreview', { action: uiText(locale, 'repository.plan.retryPreview') });
    if (view.nextAction === 'applyRepositoryConfiguration')
        return repositoryApplicationReviewAvailable(view)
            ? uiText(locale, 'repository.plan.nextApply', { action: uiText(locale, 'repository.plan.reviewApply') })
            : uiText(locale, 'repository.plan.applyUnavailable');
    return uiText(locale, 'repository.plan.nextRecorded', { action: literal(view.nextAction) });
}
function planIdentity(view: RepositoryConfigurationView, locale: UiLocale) {
    const protectionId = view.plan && previewedGitLabProtectionId(view.plan);
    return [field('Original plan', view.planId), field('Original work', view.workId), field('Registered target', view.targetId),
    field('Revision', view.revision),
    ...(view.plan ? targetLines(view.plan.target, locale) : ['Original preview: unavailable', ...view.retainedRequest ? targetLines(view.retainedRequest.target, locale) : []]),
    ...(typeof protectionId === 'number' ? [field(uiText(locale, 'repository.plan.protectionId'), protectionId)] : [])];
}
function planFields(view: RepositoryConfigurationView, review: boolean, locale: UiLocale) {
    const plan = view.plan;
    if (!plan) return ['Selected changes: unavailable without the original preview'];
    const profile = plan.profile;
    const lines = [...'provider' in profile
        ? [field('Native protection rule', profile.protection?.name ?? 'not selected; repository settings only')]
        : profile.ruleset
            ? [field('GitHub ruleset', profile.ruleset.name), field('Included branch patterns', profile.ruleset.include),
            field('Excluded branch patterns', profile.ruleset.exclude)]
            : ['GitHub ruleset: not selected; merge settings only'],
        'Selected changes · recorded before → intended'];
    if (!plan.steps.length && !plan.manual.length) lines.push(uiText(locale, 'repository.plan.noChanges'));
    const matched: string[] = [];
    for (const step of plan.steps) {
        lines.push(field('Native step', step.kind));
        if (review && view.steps.some(journal => journal.revision === view.revision && journal.stepId === step.id && journal.state === 'CONFIRMED'))
            lines.push(uiText(locale, 'repository.plan.confirmedStep'));
        for (const value of step.fields) {
            // Native patches retain every selected field, but transmit only the changed keys.
            const key = value.path.slice(value.path.indexOf('.') + 1);
            if ('provider' in profile && step.payload && !Object.hasOwn(step.payload, key))
                matched.push(field(value.path, value.intended));
            else lines.push(field(value.path, value.before) + ' → ' + literal(value.intended));
        }
        if (!('provider' in profile)) {
            const included = unchangedGitHubFields(step);
            if (included.length) lines.push(uiText(locale, 'repository.plan.includedUnchanged'), ...included.map(value => field(value.path, value.intended)));
        }
    }
    if ('provider' in profile) {
        if (profile.repository && !plan.steps.some(step => step.kind === 'patch-native-repository'))
            matched.push(...fields('repository', profile.repository));
        if (profile.protection && profile.protection.mode !== 'create' && !plan.steps.some(step => step.kind === 'patch-native-protection'))
            matched.push(...fields('protection', profile.protection.fields));
    }
    else {
        if (profile.mergeMethods && !plan.steps.some(step => step.kind === 'patch-merge-methods'))
            for (const [name, value] of Object.entries(githubMergePayload(profile.mergeMethods))) matched.push(field(name, value));
        if (profile.ruleset && !plan.manual.length && !plan.steps.some(step => step.kind === 'create-ruleset' || step.kind === 'update-owned-ruleset'))
            for (const [name, value] of Object.entries(profile.ruleset))
                if (!['name', 'include', 'exclude'].includes(name)) matched.push(field('profile.ruleset.' + name, value));
    }
    if (matched.length) lines.push(uiText(locale, 'repository.plan.matchedAtPreview'), ...matched);
    return [...lines, ...list('Preserved scope', plan.preserved), ...list('Manual or unsupported settings', plan.manual),
    ...list('Native limitations', plan.limitations)];
}
export function repositoryPlanText(view: RepositoryConfigurationView, review = false, locale: UiLocale = 'en') {
    const lines = [review ? uiText(locale, 'repository.plan.reviewLead') : repositoryPhaseText(view.phase, locale, true),
    review ? uiText(locale, 'repository.reviewApplyNext') : repositoryPlanNextAction(view, locale),
    ...!review && repositoryPreviewOnly(view) ? [uiText(locale, 'repository.plan.previewOnly')] : [],
    ...list(uiText(locale, 'repository.plan.blockers'), view.blocked), ...planIdentity(view, locale),
        'The selected repository target is independent of the conversation project.', ...planFields(view, review, locale)];
    if (!review) {
        lines.push(uiText(locale, 'repository.plan.observations'));
        for (const step of view.steps) {
            lines.push(field('Step', step.stepId) + ' · ' + field('revision', step.revision) + ' · ' + field('state', step.state),
                field('Native transport outcome', step.transportOutcome));
            for (const observation of step.observations)
                lines.push(escapeDisplayControls(observation.path) + ': ' + escapeDisplayControls(observation.state) + ' · recorded actual ' + literal(observation.actual));
        }
    }
    if (view.phase === 'UNKNOWN' || repositoryHasUnsettledTransmission(view.steps))
        lines.push(uiText(locale, 'repository.plan.possibleHandoff'));
    lines.push(uiText(locale, 'repository.plan.observationLimits'));
    if (review && (!view.plan || bytes(lines.join('\n')) > 36000))
        throw Error('Complete repository application review is unavailable or exceeds 36000 display bytes. Original plan ' + escapeDisplayControls(view.planId) + ' · work ' + escapeDisplayControls(view.workId) + ' remains retained. No Apply confirmation or dispatch was offered. Inspect the complete original with repo plan --plan ' + literal(view.planId) + ' before using an explicit CLI action.');
    return details(lines, view, 'Inspect the retained plan with repo plan --home HOME --plan PLAN_ID.', review);
}
export function repositoryAuditText(audit: RepositoryConfigurationAudit, locale: UiLocale = 'en') {
    const lines = [uiText(locale, audit.complete ? 'repository.audit.match' : 'repository.audit.incomplete'),
    uiText(locale, audit.complete ? 'repository.auditGuidanceNext' : 'repository.audit.inspectIncomplete'),
    ...list(uiText(locale, 'repository.audit.unknowns'), audit.unknowns), ...planIdentity(audit.view, locale),
    field(uiText(locale, 'repository.audit.historicalPhase'), audit.view.phase), uiText(locale, 'repository.audit.observations')];
    for (const step of audit.steps) {
        lines.push(field('Original journal', step.journalId));
        const result = step.result;
        if (isRecord(result) && Array.isArray(result.fieldObservations)) {
            lines.push(field('Current step outcome', result.outcome), field('Current reason', result.reason));
            for (const observation of result.fieldObservations) {
                if (isRecord(observation)) lines.push(uiText(locale, 'repository.audit.field', {
                    path: escapeDisplayControls(String(observation.path)), state: literal(observation.state), value: literal(observation.actual),
                }));
            }
        } else lines.push(...fields('Current observation', result));
    }
    lines.push(uiText(locale, 'repository.audit.limits'));
    return details(lines, audit, 'For a fresh audit, use repo audit --home HOME --plan PLAN_ID --credential-profile FILE.');
}
function nativeBranch(observation: Row, locale: UiLocale) {
    const observations = isRecord(observation.observations) ? observation.observations : {};
    const branch = observations.branch;
    const branchFields = isRecord(branch) && branch.state === 'OBSERVED' && isRecord(branch.value) && isRecord(branch.value.fields) ? branch.value.fields : {};
    const unavailable = (value: unknown) => isRecord(value) && value.state === 'UNAVAILABLE' ? value : {
        state: 'UNAVAILABLE', reason: uiText(locale, 'repository.nativeFieldMissing'),
    };
    const observedBoolean = (label: string, value: unknown) =>
        fields(label, isRecord(value) && value.state === 'OBSERVED' && typeof value.value === 'boolean' ? value : unavailable(value));
    const protection = observedBoolean(uiText(locale, 'repository.branchProtected'), branchFields.protected ?? branch);
    return { observations, branchFields, protection, unavailable, observedBoolean };
}

function giteaRequirements(observation: Row, locale: UiLocale) {
    const t = translator(locale);
    const { observations, branchFields, protection } = nativeBranch(observation, locale);
    const effective = observations.effectiveRule, flag = branchFields.protected, name = branchFields.effective_branch_protection_name;
    const labels = [
        ['required_approvals', t('repository.giteaApprovals')], ['dismiss_stale_approvals', t('repository.giteaDismiss')],
        ['enable_force_push', t('repository.giteaForce')], ['enable_status_check', t('repository.giteaRequireChecks')],
        ['status_check_contexts', t('repository.giteaContexts')],
    ] as const;
    const lines = [t('repository.giteaSummary'), ...protection];
    const named = isRecord(name) && name.state === 'OBSERVED' && typeof name.value === 'string' && name.value;
    if (named) lines.push(field(t('repository.giteaName'), name.value));
    if (isRecord(effective) && effective.state === 'OBSERVED' && isRecord(effective.value)) {
        const unavailable: string[] = [];
        for (const [key, label] of labels) {
            const value = effective.value[key];
            if (isRecord(value) && value.state === 'OBSERVED' && Object.hasOwn(value, 'value'))
                lines.push(field(label + ' · ' + t('repository.giteaEffective'), value.value));
            else unavailable.push(label);
        }
        if (unavailable.length) lines.push(field(t('repository.giteaUnknown'), unavailable));
    } else if (!named && isRecord(flag) && flag.state === 'OBSERVED' && flag.value === false) {
        lines.push(t('repository.giteaUnprotected'));
    } else {
        lines.push(t('repository.giteaUnavailable') + ' · ' + literal(isRecord(effective)
            ? effective.reason : t('repository.nativeFieldMissing')), t('repository.giteaCheckBranch'));
        for (const [key, label] of labels) {
            const value = branchFields[key];
            if (isRecord(value) && value.state === 'OBSERVED' && Object.hasOwn(value, 'value'))
                lines.push(field(label + ' · ' + t('repository.giteaBranchOnly'), value.value));
        }
    }
    lines.push(t('repository.giteaScope'));
    return lines;
}

function gitlabRequirements(observation: Row, locale: UiLocale) {
    const repository = isRecord(observation.repository) ? observation.repository : {};
    const settings = isRecord(repository.settings) ? repository.settings : {};
    const { observations, protection, unavailable, observedBoolean } = nativeBranch(observation, locale);
    const approvals = observations.approvalRules;
    return [
        uiText(locale, 'repository.gitlabMergeSettings'),
        ...observedBoolean(uiText(locale, 'repository.gitlabPipelineSuccess'), settings.only_allow_merge_if_pipeline_succeeds),
        ...observedBoolean(uiText(locale, 'repository.gitlabSkippedPipeline'), settings.allow_merge_on_skipped_pipeline),
        ...observedBoolean(uiText(locale, 'repository.gitlabDiscussions'), settings.only_allow_merge_if_all_discussions_are_resolved),
        ...protection,
        ...(isRecord(approvals) && approvals.state === 'OBSERVED' && Array.isArray(approvals.value)
            ? [uiText(locale, 'repository.gitlabApprovalObserved')]
            : fields(uiText(locale, 'repository.gitlabApprovalRules'), unavailable(approvals))),
        uiText(locale, 'repository.gitlabApprovalScope'),
    ];
}

function githubRequirements(branch: unknown, locale: UiLocale) {
    const t = translator(locale);
    if (!isRecord(branch) || branch.state !== 'OBSERVED' || typeof branch.head !== 'string' ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(branch.head) || !Array.isArray(branch.rules))
        return [t('repository.githubRulesUnavailable'), ...(isRecord(branch) && branch.reason ? [literal(branch.reason)] : [])];
    const rows = [t('repository.githubRulesHead', { head: branch.head }), t('repository.githubRulesScope')];
    if (!branch.rules.length) rows.push(t('repository.githubRulesEmpty'));
    for (const rule of branch.rules) {
        if (!isRecord(rule)) { rows.push(t('repository.githubUnknown')); continue; }
        // Keep the source and its requirements together at the display limit.
        const block = [[rule.sourceType, rule.source, rule.rulesetId, rule.type].map(literal).join(' · ')];
        const p = rule.parameters;
        if (rule.supported !== true) block.push(t('repository.githubUnknown'));
        else if (rule.type === 'deletion') block.push(t('repository.githubNoDeletion'));
        else if (rule.type === 'non_fast_forward') block.push(t('repository.githubNoForcePush'));
        else if (rule.type === 'pull_request' && isRecord(p)) {
            block.push(field(t('repository.githubReviews'), p.required_approving_review_count),
                field(t('repository.githubStale'), p.dismiss_stale_reviews_on_push),
                field(t('repository.githubOwners'), p.require_code_owner_review),
                field(t('repository.githubLastPush'), p.require_last_push_approval),
                field(t('repository.githubThreads'), p.required_review_thread_resolution));
            if (Object.hasOwn(p, 'allowed_merge_methods'))
                block.push(field(t('repository.githubMethods'), p.allowed_merge_methods));
            if (Object.hasOwn(p, 'require_extra_approval_for_unattributed_changes'))
                block.push(field(t('repository.githubExtra'), p.require_extra_approval_for_unattributed_changes));
        } else if (rule.type === 'required_status_checks' && isRecord(p)) {
            block.push(field(t('repository.githubChecks'), p.required_status_checks),
                field(t('repository.githubStrict'), p.strict_required_status_checks_policy));
            if (Object.hasOwn(p, 'do_not_enforce_on_create'))
                block.push(field(t('repository.githubSkipCreate'), p.do_not_enforce_on_create));
        } else block.push(t('repository.githubUnknown'));
        rows.push(block.join('\n'));
    }
    return rows;
}

/** Standalone reads have no registered identity or saved plan to refer back to. */
export function repositoryInspectionText(result: RepositoryObservation, locale: UiLocale) {
    const t = translator(locale), branch = result.observations.branch;
    const selected = result.provider === 'github.com' ? result.repository.branch : result.selectedBranch;
    const head = branch.state === 'OBSERVED' && isRecord(branch.value) ? branch.value.head : undefined;
    const lines = [
        result.status + ' · ' + result.observedAt, result.provider + ' · ' + literal(result.apiBase),
        t('repository.inspection.repository', { name: literal(result.repository.fullName), id: result.repository.id }),
        t('repository.inspection.actor', { name: literal(result.actor.login), id: result.actor.id }),
        t('repository.policyBranch', { branch: selected ? literal(selected) : 'UNAVAILABLE' }),
        'HEAD · ' + (typeof head === 'string' ? head : 'UNAVAILABLE'),
        t('repository.inspection.limits'), t('repository.policyNext'), ''
    ];
    if (result.provider === 'github.com') {
        const { branch: githubBranch, effectiveBranchRules, classicTargetProtection, classicInventory } = result.observations;
        if (githubBranch.state === 'OBSERVED') lines.push(field(t('repository.branchProtected'), githubBranch.value.protected));
        lines.push(...githubRequirements(effectiveBranchRules.state === 'OBSERVED'
            ? { state: 'OBSERVED', head, rules: effectiveBranchRules.items }
            : effectiveBranchRules, locale));
        lines.push(field(t('repository.inspection.inventory'), classicInventory.status),
            field(t('repository.inspection.classic'), classicTargetProtection.state));
        if (classicTargetProtection.state === 'OBSERVED') {
            const protection = classicTargetProtection.data;
            const { required_pull_request_reviews: reviews, required_status_checks: checks } = protection;
            const flags = (source: Row, labels: Record<string, string>) => {
                for (const [key, label] of Object.entries(labels))
                    if (Object.hasOwn(source, key)) lines.push(field(label, source[key]));
            };
            lines.push(field(t('repository.githubReviews'), 'state' in reviews ? reviews : reviews.required_approving_review_count));
            if (!('state' in reviews)) flags(reviews, {
                dismiss_stale_reviews: t('repository.githubStale'), require_code_owner_reviews: t('repository.githubOwners'),
                require_last_push_approval: t('repository.githubLastPush')
            });
            flags(protection, {
                required_conversation_resolution: t('repository.githubThreads'), required_signatures: t('repository.githubSignedCommits'),
                required_linear_history: t('repository.githubLinearHistory'), lock_branch: t('repository.githubLocked')
            });
            // GitHub returns the context names separately from the per-app entries.
            // An empty or unavailable list in one field says nothing about the other.
            if ('state' in checks) lines.push(field(t('repository.githubChecks'), checks));
            else lines.push(field(t('repository.githubStrict'), checks.strict), field(t('repository.githubCheckContexts'), checks.contexts),
                field(t('repository.githubCheckSources'), checks.checks));
        }
    }
    else if (result.provider === 'gitea') lines.push(...giteaRequirements(result, locale));
    else lines.push(...gitlabRequirements(result, locale));
    lines.push('', t('repository.inspection.details'), escapeJsonControls(JSON.stringify(result, null, 2)));
    return lines.join('\n');
}

export function repositoryGuidanceText(guidance: RepositoryConfigurationGuidance, target: RepositoryTarget, locale: UiLocale = 'en') {
    const observation = guidance.observation;
    const lines = [uiText(locale, 'repository.policyTitle'),
    uiText(locale, 'repository.policyBranch', { branch: escapeDisplayControls(guidance.branch) }),
    uiText(locale, 'repository.policyNext'),
    ...(isRecord(observation) && observation.kind === 'repository-observation' && observation.provider === 'gitea' ? giteaRequirements(observation, locale) : []),
    ...(isRecord(observation) && observation.kind === 'repository-observation' && observation.provider === 'gitlab'
        ? gitlabRequirements(observation, locale)
        : []),
    field('Registered target', guidance.targetId), ...targetLines(target, locale),
    ...(!('provider' in target) && isRecord(observation) ? githubRequirements(observation.branchRules, locale) : [])];
    if (isRecord(observation) && observation.kind === 'repository-observation') {
        lines.push(field('Native observation status', observation.status), field('Observed at', observation.observedAt),
            'OBSERVED endpoints may still contain UNAVAILABLE fields. False, zero and empty values are never inferred from unavailable data.',
            'Native field observations · exact names and unavailable reasons');
        const observations = isRecord(observation.observations) ? observation.observations : {};
        for (const name of ['branch', 'effectiveRule', 'protectionInventory', 'approvalRules', 'approvalSettings'])
            if (Object.hasOwn(observations, name)) lines.push(...fields(name, observations[name]));
        if (isRecord(observation.repository)) lines.push(...fields('repository.settings', observation.repository.settings));
        if (Array.isArray(observation.limitations))
            lines.push(...list('Native visibility limits', observation.limitations.filter((value): value is string => typeof value === 'string')));
        lines.push(field('Native next action', observation.nextAction));
    } else if (isRecord(observation) && Object.hasOwn(observation, 'policy') && Object.hasOwn(observation, 'mergeMethods')) {
        lines.push('GitHub visible policy · route metadata does not grant approval, bypass or merge permission.');
        if (!isRecord(observation.policy)) lines.push('GitHub policy: UNAVAILABLE');
        else {
            const policy = observation.policy;
            lines.push(field('GitHub complete visible inputs (not complete policy)', policy.completeVisibleInputs),
                ...fields('GitHub ordinary path', policy.ordinary), ...fields('GitHub override path', policy.override),
                ...fields('GitHub policy conditions', policy.conditions));
            if (policy.completeVisibleInputs === true)
                lines.push(...fields('GitHub classic visibility', policy.classic),
                    ...fields('GitHub applicable rule-set keys', policy.applicableSetKeys), ...fields('GitHub visible rule sets', policy.sets));
            else lines.push(uiText(locale, 'repository.githubInventoryUnavailable'));
        }
        if (observation.mergeMethods === null) lines.push('GitHub merge methods: UNAVAILABLE');
        else lines.push(...fields('GitHub merge methods', observation.mergeMethods));
        lines.push(...fields('GitHub read conditions', observation.conditions));
    } else lines.push('UNAVAILABLE · Native guidance summary format is not recognized; inspect the original observation.');
    lines.push(...list('Guidance limits', guidance.limitations),
        'This read grants no configuration, review approval or merge permission. Desired recommendations are not evidence of active enforcement.');
    return details(lines, guidance, uiText(locale, 'repository.policyFreshRead'));
}
export function repositoryTargetText(targetId: string, target: RepositoryTarget) {
    return details(['Registered repository identity · current permissions have not been observed.', ...targetLines(target),
        field('Registered target', targetId),
        'Next: choose Inspect current branch policy for a read-only observation, or New configuration preview to stage settings.'],
        { targetId, target }, 'Inspect registered targets with repo targets --home HOME.');
}
