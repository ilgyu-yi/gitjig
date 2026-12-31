import { assertNativeResource } from '../platform/native-protection-creation.js';
import { initializeWorkAllowances } from './work-recovery.js';
import { inspectConfigurationPlanEntry } from './configuration-discovery.js';
import { accountedCreatedResource, buildCreatedResourceAccounting, confirmedRuleset, recordedRuleset, RulesetEvidenceError } from './configuration-provenance.js';
import { createdAcceptanceSession, type CreatedAcceptanceContext } from '../platform/hosted-context.js';
import { assertNoPendingBranchWrite } from './policy-handoff.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { hash } from './change-files.js';
import { githubReadSignal, hostedDeadlineExpired, hostedOperationSignal } from '../platform/github-transport.js';
import { loadCriteriaSync } from './criteria.js';
import type { EffectHost } from './effects.js';
import {
    parseRepositoryConfigurationProfile as parseConfigurationProfile, validateRepositoryConfigurationTarget as validateConfigurationTarget,
    nativeConfigurationTarget, legacyConfigurationSession, previewedGitLabProtectionId, type ConfigurationSession as Session, type RepositoryPlan,
    type NativeProtectionResource, type RetainConfigurationResource, type RepositoryRetained
} from '../platform/configuration-session.js';
import { openNativeConfigurationSession, createOwnedNativeConfigurationSession, gitLabProtectionDrift, missingGitLabProtection } from '../platform/repository-configuration.js';
import { openGitHubConfigurationReader, createOwnedConfigurationFixture, createOwnedPublicOwnerConfigurationClient } from '../platform/github-configuration.js';
import type { OwnedRulesetIdentity } from '../platform/github-configuration-types.js';
import { isRepositoryGuidanceBranch } from '../platform/repository-identity.js';
import {
    repositoryHasConfirmedForwardedTransmission, repositoryHasTransmissionToReconcile,
    repositoryHasUnsettledTransmission, repositoryPlanRequiresPrivateGitHubWrite, type RepositoryConfigurationCredential,
    type RegisterRepositoryConfigurationTarget, type PreviewRepositoryConfiguration, type RepositoryConfigurationView,
    type RepositoryConfigurationOperation, type ApplyRepositoryConfiguration, type RepositoryConfigurationAudit, type RepositoryConfigurationGuidance
} from './configuration-types.js';
import { sha256 } from '../shared/digest.js';
function noOpDrift(original: RepositoryPlan, fresh: RepositoryPlan) {
    return fresh.steps.length || fresh.manual.length
        ? 'Current native no-op basis changed; revised preview required'
        : gitLabProtectionDrift(original, fresh.matchedGitLabProtectionId);
}
// Only the recorded timer identifies a deadline. A caller's interruption
// reason may contain private text, including a user-supplied TimeoutError.
function configurationFailure(signal: AbortSignal, error: unknown, cancelled: string) {
    if (!signal.aborted || signal.reason !== error)
        return String(error);
    return hostedDeadlineExpired(signal) ? 'Repository configuration deadline exceeded' : cancelled;
}
/** Owner-only finite configuration actions on the existing controller ledger. */
export class Configurations {
    private session: Session | null = null;
    private nativeCredentials: RepositoryConfigurationCredential | null = null;
    private nativeSessions = new Map<string, Session>();
    private nativeFixtureOrigin: string | undefined;
    private owned = new Set<Promise<unknown>>();
    private aborts = new Map<string, AbortController>();
    private closing = false;
    constructor(private h: EffectHost) {}
    private get s() { return this.h.store; }
    private assertAdmission() {
        this.h.assertOpen();
        this.h.assertOwnerConfigurationAdmission();
        if (this.closing)
            throw Error('Configuration admission closing');
    }
    configure(options: RepositoryConfigurationCredential) {
        this.assertAdmission();
        this.nativeCredentials = structuredClone(options);
        this.nativeSessions.clear();
        this.nativeFixtureOrigin = undefined;
        this.session = legacyConfigurationSession(openGitHubConfigurationReader(structuredClone(options)));
    }
    configureOwned(options: RepositoryConfigurationCredential & {
        origin: string;
    }) {
        this.assertAdmission();
        this.nativeCredentials = structuredClone(options);
        this.nativeSessions.clear();
        this.nativeFixtureOrigin = options.origin;
        this.session = legacyConfigurationSession(createOwnedConfigurationFixture(structuredClone(options)));
    }
    configureOwnedPublicOwner(options: RepositoryConfigurationCredential & {
        origin: string;
    }) {
        this.assertAdmission();
        this.nativeCredentials = null;
        this.nativeSessions.clear();
        this.nativeFixtureOrigin = undefined;
        this.session = legacyConfigurationSession(createOwnedPublicOwnerConfigurationClient(structuredClone(options)));
    }
    configureCreatedAcceptance(context: CreatedAcceptanceContext) {
        this.assertAdmission();
        this.nativeCredentials = null;
        this.nativeSessions.clear();
        this.nativeFixtureOrigin = undefined;
        this.session = legacyConfigurationSession(createdAcceptanceSession(context).configuration);
    }
    private sessionFor(target: import('../platform/configuration-session.js').RepositoryTarget): Session | null {
        if (!nativeConfigurationTarget(target))
            return this.session;
        if (!this.nativeCredentials)
            return null;
        const key = hash(target);
        let session = this.nativeSessions.get(key);
        if (!session) {
            const options = { ...this.nativeCredentials, provider: target.provider, apiBase: target.apiBase };
            session = this.nativeFixtureOrigin
                ? createOwnedNativeConfigurationSession(options, target, this.nativeFixtureOrigin)
                : openNativeConfigurationSession(options, target);
            this.nativeSessions.set(key, session);
        }
        return session;
    }
    private pendingNativeWrite(id: string) {
        const target = this.op(id).data.target;
        if (!nativeConfigurationTarget(target))
            return;
        for (const row of this.s.all("SELECT id,data FROM effect_operations WHERE json_extract(data,'$.kind')='configuration'")) {
            const data = JSON.parse(row.data), other = data.target;
            if (!other || other.provider !== target.provider || other.apiBase !== target.apiBase || other.repositoryId !== target.repositoryId)
                continue;
            if (data.steps?.some((j: any) => j.intent && ['INVOKING', 'UNKNOWN'].includes(j.state) && j.transportOutcome !== 'not-started'))
                throw Error('Pending native repository setting write ' + row.id + '; reconcile its exact original intent before another write');
        }
    }
    private own<T>(task: Promise<T>): Promise<T> {
        this.owned.add(task);
        void task.then(() => this.owned.delete(task), () => this.owned.delete(task));
        return task;
    }
    private target(id: string) {
        const row = this.s.one('SELECT * FROM effect_targets WHERE id=?', id);
        if (!row || !['github-configuration', 'native-repository-configuration'].includes(JSON.parse(row.data).kind) || row.project !== null)
            throw Error('Configuration target family/identity required');
        return { ...row, data: JSON.parse(row.data) };
    }
    private op(id: string) {
        const row = this.s.one('SELECT * FROM effect_operations WHERE id=?', id);
        if (!row || JSON.parse(row.data).kind !== 'configuration')
            throw Error('Configuration operation family required');
        this.target(row.target);
        return { ...row, data: JSON.parse(row.data) };
    }
    private work(id: string) {
        const w = this.s.one('SELECT * FROM works WHERE id=?', id);
        if (!w || JSON.parse(w.data).kind !== 'repository-configuration' || w.project !== null)
            throw Error('Owner configuration work required');
        return w;
    }
    private receipt(id: string, kind: string, data: unknown) {
        this.op(id);
        const receipt = randomUUID();
        this.s.run('INSERT INTO effect_receipts VALUES(?,?,?,?)', receipt, id, 'configuration-' + kind, JSON.stringify(data));
        return receipt;
    }
    private patch(id: string, phase: RepositoryConfigurationView['phase'], values: Record<string, unknown>) {
        const row = this.op(id);
        this.s.run('UPDATE effect_operations SET phase=?,data=? WHERE id=?', phase, JSON.stringify({ ...row.data, ...values }), id);
        return this.view(id);
    }
    register(input: RegisterRepositoryConfigurationTarget) {
        this.assertAdmission();
        const target = validateConfigurationTarget(input.target);
        const prior = this.s.all("SELECT * FROM effect_targets WHERE json_extract(data,'$.kind') IN ('github-configuration','native-repository-configuration')").find(t => hash(JSON.parse(t.data).target) === hash(target));
        if (prior)
            return { targetId: prior.id };
        const id = randomUUID();
        this.s.run('INSERT INTO effect_targets VALUES(?,NULL,?)', id, JSON.stringify({
            kind: nativeConfigurationTarget(target)
                ? 'native-repository-configuration'
                : 'github-configuration',
            target, ownerUid: process.getuid?.() ?? null
        }));
        return { targetId: id };
    }
    private descriptor(profile: unknown) {
        return {
            version: 'repository-configuration/v1', criteriaHash: loadCriteriaSync().hash, profileHash: hash(profile),
            prerequisites: ['actual-owner-source-and-exact-target-profile', 'fresh-same-session-account-action-operands',
                'current-relevant-native-basis-and-supported-preservation', 'sealed-exact-step-payload-and-finite-scope',
                'durable-once-only-step-intent-before-native-handoff']
        };
    }
    private createdIdentity(operationId: string, target: any): OwnedRulesetIdentity {
        const source = this.op(operationId);
        if (hash(source.data.target) !== hash(target))
            throw Error('Owned creation chain belongs to another canonical repository');
        if (source.data.steps.some((j: any) => j.kind === 'create-ruleset' && j.state === 'CONFIRMED')) {
            try {
                return confirmedRuleset(this.s, operationId, target, true);
            }
            catch {
                throw Error('Owned ruleset creation chain requires the original GitHub creation response and matching readback');
            }
        }
        const accounted = accountedCreatedResource(this.s, operationId, target);
        if (accounted)
            return accounted;
        throw Error('Actual retained confirmed or native-accounted ruleset creation chain required');
    }
    preview(input: PreviewRepositoryConfiguration): Promise<RepositoryConfigurationView> {
        this.assertAdmission();
        const { signal, ...rest } = input;
        signal?.throwIfAborted();
        const captured = structuredClone(rest),
            profile = parseConfigurationProfile(captured.profile),
            target = this.target(captured.targetId);
        validateConfigurationTarget(target.data.target);
        if (nativeConfigurationTarget(target.data.target) !== Object.hasOwn(profile, 'provider'))
            throw Error('Configuration profile/target provider families differ');
        if (nativeConfigurationTarget(target.data.target) && (!Object.hasOwn(profile, 'provider') || (profile as {
            provider: unknown;
        }).provider !== target.data.target.provider || captured.ownedCreationOperationId))
            throw Error('Native target requires its same-provider profile without GitHub creation identity');
        const prior = captured.continuationPlanId ? this.op(captured.continuationPlanId) : null;
        if (prior && nativeConfigurationTarget(target.data.target) && prior.data.steps.some((j: any) => ['INVOKING', 'UNKNOWN'].includes(j.state)))
            throw Error('Reconcile the exact original native setting transmission before revising its owner plan');
        if (prior && (prior.target !== target.id || hash(prior.data.target) !== hash(target.data.target)))
            throw Error('Continuation target differs');
        if (prior && this.h.busy(prior.work))
            throw Error('Configuration work busy');
        if (prior) {
            const original = this.work(prior.work);
            if (!['ACTIVE', 'DELIVERED', 'INTERRUPTED'].includes(original.state) || this.unsettledExecution(original.id, prior.id))
                throw Error('Reconcile original configuration work and its executions before revised preview');
        }
        if (prior?.data.steps.some((j: any) => j.state === 'INVOKING' || j.state === 'UNKNOWN' && !this.forwardable(prior, j)))
            throw Error('Read-only original step reconciliation with unchanged before/intended facts required before revised preview');
        const ownedId = captured.ownedCreationOperationId ?? prior?.data.ownedCreationOperationId ??
            (prior?.data.steps.some((j: any) => j.kind === 'create-ruleset' && j.state === 'CONFIRMED')
                ? prior.id
                : null),
            ownedRuleset = ownedId && (captured.ownedCreationOperationId || 'ruleset' in profile)
                ? this.createdIdentity(ownedId, target.data.target) : undefined;
        const id = prior?.id ?? randomUUID(),
            wid = prior?.work ?? randomUUID(),
            revision = (prior?.data.revision ?? 0) + 1,
            source = randomUUID(),
            grant = prior?.grant_id ?? randomUUID(),
            descriptor = this.descriptor(profile);
        const operation = hostedOperationSignal(signal);
        operation.throwIfAborted();
        const recordRequest = () => {
            this.s.run('INSERT INTO sources VALUES(?,?,?,?)', source, null,
                JSON.stringify({
                    kind: 'owner-repository-configuration', uid: process.getuid?.() ?? null, targetId: target.id, operationId: id,
                    revision, ...(ownedId ? { ownedCreationOperationId: ownedId } : {})
                }),
                JSON.stringify(profile));
            if (!prior) {
                this.s.run('INSERT INTO works VALUES(?,NULL,?,NULL,?,?,?,?,NULL,?)', wid, source, wid, 'ACTIVE', 1, 1,
                    JSON.stringify({ kind: 'repository-configuration', operationId: id, raw: JSON.stringify(profile) }));
                initializeWorkAllowances(this.s, wid);
            }
            const w = this.work(wid);
            this.s.run('INSERT INTO requirements VALUES(?,?,?,?)', wid, revision, JSON.stringify(profile),
                JSON.stringify({ status: 'owner-exact-configuration', sourceId: source }));
            const data = {
                kind: 'configuration', target: target.data.target, profile, source, revision, epoch: w.epoch, generation: w.generation,
                descriptor, ownedRuleset, ownedCreationOperationId: ownedId, revisions: prior?.data.revisions ?? [],
                steps: (prior?.data.steps ?? []).map((j: any) => j.state === 'UNKNOWN' ? { ...j, forwardRevision: revision } : j), blocked: [],
                activation: 'disabled', nextAction: 'Observe exact current target and preview retained profile'
            };
            const grantData = {
                kind: 'configuration', scope: 'exact-owner-plan', ownerUid: process.getuid?.() ?? null, targetId: target.id,
                operationId: id, revision, profileHash: hash(profile), descriptorHash: hash(descriptor), rootEpoch: w.epoch, operationLimit: 1
            };
            if (prior) {
                this.s.run('UPDATE effect_delegations SET epoch=epoch+1,data=? WHERE id=?', JSON.stringify(grantData), grant);
                this.s.run('UPDATE effect_operations SET phase=?,data=? WHERE id=?', 'PREVIEWING', JSON.stringify(data), id);
                this.s.run("UPDATE works SET state='ACTIVE' WHERE id=?", wid);
            }
            else {
                this.s.run('INSERT INTO effect_delegations VALUES(?,?,?,?,?)', grant, wid, target.id, 1, JSON.stringify(grantData));
                this.s.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)', id, wid, target.id, grant, 'PREVIEWING', JSON.stringify(data));
            }
            return revision;
        };
        // A first request remains discoverable even without a configured session.
        // A revision replaces the original only together with its run reservation.
        if (!prior) this.s.tx(recordRequest);
        return this.own(this.previewAdmitted(id, revision, source, operation, prior ? recordRequest : undefined));
    }
    private async previewAdmitted(id: string, revision: number, source: string, signal: AbortSignal,
        revise?: () => number): Promise<RepositoryConfigurationView> {
        try {
            const { session, plan } = await this.run(id, 'preview', signal, async (session, combined) => {
                const op = this.op(id),
                    plan = await session.previewConfiguration({
                        operationId: id, target: op.data.target, desired: op.data.profile,
                        ...(op.data.ownedRuleset ? { ownedRuleset: op.data.ownedRuleset } : {})
                    },
                        combined)
                        .finally(() => combined.throwIfAborted());
                return { session, plan };
            }, revise);
            // Only a settled read can publish a plan. Keep its evidence and
            // actionable steps together even if storage fails during publication.
            return this.s.tx(() => {
                this.assertEntry(id, revision, session);
                const actual = this.op(id);
                if (actual.data.source !== source || plan.operationId !== id || hash(plan.target) !== hash(actual.data.target))
                    throw Error('Native configuration preview identity differs');
                const planHash = hash(plan);
                const revisionRecord = {
                    revision, source, plan: structuredClone(plan), planHash,
                    descriptor: actual.data.descriptor
                };
                const steps = plan.steps.map(step => ({
                    journalId: randomUUID(), revision, stepId: step.id, kind: step.kind, state: 'PENDING',
                    intent: null, transportOutcome: null, observations: [], creationHint: null, receiptIds: []
                }));
                this.receipt(id, 'preview', { revision, planHash, native: plan.receipts });
                return this.patch(id, 'PREVIEWED',
                    {
                        revisions: [...actual.data.revisions, revisionRecord], steps: [...actual.data.steps, ...steps], plan: structuredClone(plan),
                        planHash, activation: session.activation, blocked: plan.manual, nextAction: plan.manual.length
                            ? 'Manual/unsupported selected settings remain incomplete'
                            : 'applyRepositoryConfiguration'
                    });
            });
        }
        catch (error) {
            const op = this.op(id);
            // A refused reservation rolled back this request. Never attach its
            // failure to the prior plan or a later retry of the same revision.
            if (op.data.source !== source) throw error;
            const cancelled = this.work(op.work).state === 'CANCELLED';
            return this.patch(id, cancelled ? 'CANCELLED' : 'REFUSED',
                {
                    blocked: [configurationFailure(signal, error, 'Owner stopped the settings preview')],
                    nextAction: 'Inspect retained plan/work; explicit same-operation preview after fixing prerequisite'
                });
        }
    }
    private async observeNoop(id: string, stage: 'audit' | 'reconcile', outer: AbortSignal) {
        const op = this.op(id);
        this.pendingNativeWrite(id);
        if (!op.data.plan || op.data.plan.steps.length)
            throw Error('Actual complete no-op preview plan required');
        if (stage === 'reconcile' && previewedGitLabProtectionId(op.data.plan) === null)
            return { fresh: undefined, drift: missingGitLabProtection };
        return this.run(id, stage, outer, async (session, signal) => {
            const fresh = await session.previewConfiguration({
                operationId: id, target: op.data.target, desired: op.data.profile,
                ...(op.data.ownedRuleset ? { ownedRuleset: op.data.ownedRuleset } : {})
            },
                signal)
                .finally(() => outer.throwIfAborted());
            this.pendingNativeWrite(id);
            if (this.sessionFor(op.data.target) !== session || this.op(id).data.revision !== op.data.revision)
                throw Error('No-op observation credential/plan changed');
            this.receipt(id, 'noop-' + stage, { revision: op.data.revision, native: fresh });
            return { fresh, drift: noOpDrift(op.data.plan, fresh) };
        });
    }
    private forwardable(op: any, j: any): boolean {
        if (j.kind === 'create-ruleset' || !j.reconciledAt)
            return false;
        const revision = op.data.revisions.find((r: any) => r.revision === j.revision), step = revision?.plan.steps.find((s: any) => s.id === j.stepId);
        if (!step || j.observations.length !== step.fields.length)
            return false;
        return step.fields.every((f: any) => {
            const actual = j.observations.find((o: any) => o.path === f.path);
            return actual && actual.state !== 'unknown' && (hash(actual.actual) === hash(f.before) || hash(actual.actual) === hash(f.intended));
        });
    }
    /** Keep historical uncertainty visible while allowing only the reviewed revision's delta. */
    private holdsRemainingWrites(op: ReturnType<Configurations['op']>): boolean {
        const { steps, revision, target } = op.data;
        return repositoryHasUnsettledTransmission(steps) || steps.some((j: any) => j.state === 'UNKNOWN' &&
            (nativeConfigurationTarget(target) || j.revision >= revision || j.forwardRevision !== revision || !this.forwardable(op, j)));
    }
    private journal(id: string, journalId: string, values: Record<string, unknown>, receipt?: string) {
        const op = this.op(id);
        if (op.data.steps.filter((j: any) => j.journalId === journalId).length !== 1)
            throw Error('Exact owned configuration journal required');
        const update = (j: any) => j.journalId !== journalId ? j :
            { ...j, ...values, ...(receipt ? { receiptIds: [...j.receiptIds, receipt] } : {}) };
        this.s.run('UPDATE effect_operations SET data=? WHERE id=?',
            JSON.stringify({ ...op.data, steps: op.data.steps.map(update) }), id);
    }
    private resourceRecorder(id: string, journal: RepositoryConfigurationView['steps'][number], runId: string, session: Session): RetainConfigurationResource {
        // A stop can withhold the verdict, but cannot erase a validated identity.
        return resource => {
            const op = this.op(id), native = nativeConfigurationTarget(op.data.target);
            const steps = native ? this.plannedJournals(op) : op.data.steps;
            const step = steps.find((j: any) => j.journalId === journal.journalId);
            if (this.sessionFor(op.data.target) !== session || !step || step.stepId !== journal.stepId || step.revision !== journal.revision ||
                !runId || step.intent?.runId !== runId || step.intent.revision !== journal.revision)
                throw Error('Original configuration creation request changed');
            if ('creationHint' in resource) {
                const revision = op.data.revisions.find((r: any) => r.revision === step.revision);
                const original = revision?.plan.steps.find((s: any) => s.id === step.stepId);
                if (native || step.kind !== 'create-ruleset' || original?.kind !== step.kind || revision.plan.operationId !== id ||
                    hash(revision.plan) !== revision.planHash || hash(revision.plan.target) !== hash(op.data.target) ||
                    step.intent.payloadHash !== original.payloadHash)
                    throw Error('Original ruleset creation request changed');
                const { creationHint, creationResponse } = resource;
                if (step.creationHint && hash(step.creationHint) !== hash(creationHint))
                    throw Error('Retained ruleset identity cannot be replaced');
                if (creationResponse) {
                    this.s.tx(() => {
                        const receipt = this.receipt(id, 'creation-response', {
                            stepJournalId: step.journalId, revision: step.revision, runId,
                            result: { operationId: id, stepId: step.stepId, creationHint, creationResponse }
                        });
                        this.journal(id, journal.journalId, { creationHint }, receipt);
                    });
                }
                else if (!step.creationHint)
                    this.journal(id, journal.journalId, { creationHint });
                return;
            }
            if (!native || step.kind !== 'create-native-protection')
                throw Error('Original native creation request changed');
            assertNativeResource(op.data.target, op.data.plan.profile.protection.name, resource);
            if (step.nativeResource) {
                if (hash(step.nativeResource) !== hash(resource))
                    throw Error('Retained native creation identity cannot be replaced');
                return;
            }
            this.journal(id, journal.journalId, { nativeResource: resource });
        };
    }
    private recordedResource(id: string, journal: RepositoryConfigurationView['steps'][number],
        retain: RetainConfigurationResource): Pick<RepositoryRetained, 'creationHint' | 'identitySource' | 'nativeResource'> {
        if (journal.kind === 'create-ruleset') {
            const saved = recordedRuleset(this.s, id, this.op(id).data.target, journal);
            if (!saved) return {};
            retain({ creationHint: saved.creationHint });
            return { creationHint: saved.creationHint, identitySource: saved.postReceiptId ? 'retained-post-hint' : 'name-correlation' };
        }
        if (journal.kind !== 'create-native-protection')
            return journal.creationHint ? { creationHint: journal.creationHint } : {};
        // A read or attempt receipt can outlive a failed identity write. Older
        // versions wrote the attempt before linking it, so compare that original
        // even if a later observation already supplied an identity.
        const rows = this.s.all(`SELECT DISTINCT json_extract(data,'$.result.nativeResource') AS resource,
            json_extract(data,'$.revision') AS revision, json_extract(data,'$.result.operationId') AS operationId,
            json_extract(data,'$.result.stepId') AS stepId,
            kind='configuration-step-attempt' AND json_extract(data,'$.result.handoff') IS NOT 'request-created' AS invalidAttempt
            FROM effect_receipts WHERE operation=? AND (kind='configuration-step-attempt' OR
                (? AND kind IN ('configuration-step-reconciliation','configuration-audit')))
            AND json_extract(data,'$.stepJournalId')=? AND json_type(data,'$.result.nativeResource') IS NOT NULL LIMIT 2`,
            id, journal.nativeResource ? 0 : 1, journal.journalId);
        if (!rows.length) return journal.nativeResource ? { nativeResource: journal.nativeResource } : {};
        const saved = rows[0];
        if (rows.length !== 1 || saved.revision !== journal.revision || saved.operationId !== id ||
            saved.stepId !== journal.stepId || saved.invalidAttempt || !saved.resource)
            throw Error('Ambiguous original native creation evidence');
        const resource: NativeProtectionResource = JSON.parse(saved.resource);
        retain(resource);
        return { nativeResource: resource };
    }
    private matchingGrant(op: ReturnType<Configurations['op']>, epoch: number) {
        const g = this.s.one('SELECT * FROM effect_delegations WHERE id=?', op.grant_id),
            gd = g ? JSON.parse(g.data) : null;
        return !!gd && gd.kind === 'configuration' && g.root === op.work && g.target === op.target && gd.operationId === op.id &&
            gd.revision === op.data.revision && gd.profileHash === hash(op.data.profile) && gd.descriptorHash === hash(op.data.descriptor) &&
            gd.rootEpoch === epoch;
    }
    private currentPlan(id: string) {
        const op = this.op(id), w = this.work(op.work);
        if (!op.data.plan || hash(op.data.plan) !== op.data.planHash || hash(op.data.descriptor) !== hash(this.descriptor(op.data.profile)) ||
            !this.matchingGrant(op, w.epoch))
            throw Error('Current immutable configuration plan/source/grant/descriptor required');
        const entry = inspectConfigurationPlanEntry(this.s, id);
        if (entry?.state !== 'RETAINED' || hash(entry.target) !== hash(op.data.target) ||
            w.epoch !== op.data.epoch || w.generation !== op.data.generation)
            throw Error('Original configuration target and work required');
        for (const step of (op.data.plan as RepositoryPlan).steps) {
            if (step.kind !== 'update-owned-ruleset')
                continue;
            const { ownedCreationOperationId, ownedRuleset, target } = op.data;
            if (!ownedCreationOperationId || !ownedRuleset || !step.ownedRuleset || hash(ownedRuleset) !== hash(step.ownedRuleset) ||
                hash(this.createdIdentity(ownedCreationOperationId, target)) !== hash(ownedRuleset))
                throw Error('Ruleset update requires the original owned creation chain');
        }
        this.assertStepJournal(op);
        return op;
    }
    private unsettledExecution(work: string, operation: string, currentRun?: string) {
        return this.s.one(`SELECT id FROM runs WHERE work=? AND id IS NOT ? AND NOT COALESCE(
            reservation='consumed' AND CASE WHEN json_valid(data) THEN json_extract(data,'$.kind')='configuration-http'
            AND json_extract(data,'$.operationId')=? AND (
                (phase='SETTLED' AND json_extract(data,'$.cleanup')='in-process-configuration-http-settled') OR
                (phase='INTERRUPTED' AND json_extract(data,'$.cleanup')='in-process-owner-restarted')) END,0) LIMIT 1`,
            work, currentRun ?? null, operation);
    }
    private workAvailable(work: string, operation: string, currentRun?: string): boolean {
        return ['ACTIVE', 'DELIVERED'].includes(this.work(work).state) && !this.unsettledExecution(work, operation, currentRun);
    }
    private assertWorkAvailable(work: string, operation: string, currentRun?: string) {
        if (!this.workAvailable(work, operation, currentRun))
            throw Error('Reconcile original configuration work and its executions before continuing');
    }
    private canDeliverObservation(work: string, operation: string, revision: number): boolean {
        const owner = this.work(work);
        if (this.unsettledExecution(work, operation)) return false;
        if (owner.state === 'ACTIVE' || owner.state === 'DELIVERED') return true;
        return owner.state === 'INTERRUPTED' && !!this.s.one(`SELECT id FROM runs WHERE work=? AND epoch=? AND generation=?
            AND phase='INTERRUPTED' AND reservation='consumed' AND CASE WHEN json_valid(data) THEN
            json_extract(data,'$.kind')='configuration-http' AND json_extract(data,'$.cleanup')='in-process-owner-restarted'
            AND json_extract(data,'$.stage') IS NOT 'audit'
            AND json_extract(data,'$.operationId')=? AND json_extract(data,'$.revision')=? END LIMIT 1`,
            work, owner.epoch, owner.generation, operation, revision);
    }
    private plannedJournals(op: ReturnType<Configurations['op']>) {
        const { plan, revision, revisions, steps, target, planHash } = op.data;
        const original = revisions.filter((r: any) => r.revision === revision);
        const active = steps.filter((j: any) => j.revision === revision);
        const unique = new Set(steps.map((j: any) => j.journalId));
        if (!plan || plan.operationId !== op.id || hash(plan.target) !== hash(target) || hash(plan) !== planHash ||
            original.length !== 1 || hash(original[0].plan) !== planHash || unique.size !== steps.length ||
            active.length !== plan.steps.length || !(plan as RepositoryPlan).steps.every((step, index) => {
                const journal = active[index];
                return journal.journalId && journal.stepId === step.id && journal.kind === step.kind;
            }))
            throw Error('Original configuration journal does not match its plan');
        return active;
    }
    private assertStepJournal(op: ReturnType<Configurations['op']>) {
        const { plan, revision, target } = op.data;
        if (!plan) return;
        const active = this.plannedJournals(op), attempts = new Set<string>();
        const original = op.data.revisions.find((r: any) => r.revision === revision);
        if (original.source !== op.data.source || !(plan as RepositoryPlan).steps.every((step, index) => {
            const journal = active[index];
            if (journal.state === 'PENDING')
                return journal.intent === null && journal.transportOutcome === null && journal.receiptIds.length === 0 &&
                    journal.observations.length === 0 && !journal.creationHint && !journal.nativeResource;
            // Steps are sent serially. A later attempt requires a confirmed prefix.
            if (index && active[index - 1].state !== 'CONFIRMED' || journal.intent?.revision !== revision ||
                journal.intent.payloadHash !== step.payloadHash || !journal.intent.runId || attempts.has(journal.intent.runId)) return false;
            attempts.add(journal.intent.runId);
            if (journal.state !== 'CONFIRMED') return ['INVOKING', 'UNKNOWN', 'REFUSED'].includes(journal.state);
            if (!this.applyRun(op, journal.intent.runId)) return false;
            const last = journal.receiptIds.at(-1);
            const receipt = last && this.s.one(`SELECT kind,data FROM effect_receipts WHERE operation=? AND id=?
                    AND kind IN ('configuration-step-attempt','configuration-step-reconciliation')`, op.id, last);
            const saved = receipt && JSON.parse(receipt.data);
            return saved?.stepJournalId === journal.journalId && saved.revision === revision && saved.result?.outcome === 'confirmed' &&
                saved.result.operationId === op.id && saved.result.stepId === step.id &&
                (receipt.kind === 'configuration-step-attempt'
                    ? journal.transportOutcome === 'native-success' && saved.result.handoff === 'request-created'
                    : journal.transportOutcome === 'uncertain' || !nativeConfigurationTarget(target) && journal.transportOutcome === 'native-success') &&
                hash(saved.result.fieldObservations) === hash(journal.observations);
        }))
            throw Error('Original configuration journal does not match its plan');
    }
    private applyRun(op: ReturnType<Configurations['op']>, runId: string) {
        return this.s.one(`SELECT phase FROM runs WHERE id=? AND work=? AND epoch=? AND generation=?
            AND phase IN ('INTERRUPTED','SETTLED') AND reservation='consumed' AND CASE WHEN json_valid(data) THEN
            json_extract(data,'$.kind')='configuration-http' AND json_extract(data,'$.operationId')=?
            AND json_extract(data,'$.stage')='apply-step' AND json_extract(data,'$.revision')=? END`,
            runId, op.work, op.data.epoch, op.data.generation, op.id, op.data.revision);
    }
    /** A matching read can reopen only the original interrupted plan. */
    private canResumePlan(id: string, runId: string) {
        let op;
        try {
            op = this.currentPlan(id);
        }
        catch {
            // Current write eligibility can expire independently of an exact
            // original read. Preserve that read and require a revised preview.
            return false;
        }
        const owner = this.work(op.work), apply = this.applyRun(op, runId);
        if (owner.state !== 'INTERRUPTED' || this.unsettledExecution(op.work, id) || !apply) return false;
        if (apply.phase === 'INTERRUPTED') return true;
        // Older GitHub journals interrupted work when only reconciliation stopped.
        return !nativeConfigurationTarget(op.data.target) && !!this.s.one(`SELECT id FROM runs WHERE work=? AND epoch=? AND generation=?
            AND phase='INTERRUPTED' AND reservation='consumed' AND json_extract(data,'$.kind')='configuration-http'
            AND json_extract(data,'$.stage')='reconcile' AND json_extract(data,'$.cleanup')='in-process-owner-restarted'
            AND json_extract(data,'$.operationId')=? AND json_extract(data,'$.revision')=? LIMIT 1`,
            op.work, owner.epoch, owner.generation, op.id, op.data.revision);
    }
    apply(input: ApplyRepositoryConfiguration): Promise<RepositoryConfigurationView> {
        this.assertAdmission();
        const { planId, signal, expectedRevision } = input, op = this.currentPlan(planId);
        // A new preview may reuse the plan ID. Refuse before even a confirmed
        // shortcut or the failure handler of a newly admitted application.
        if (expectedRevision !== undefined) {
            if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
                throw Error('Expected configuration revision must be a positive safe integer');
            if (op.data.revision !== expectedRevision)
                throw Error(`Configuration plan revision changed from ${expectedRevision} to ${op.data.revision}. Review the current plan before applying.`);
        }
        if (signal?.aborted || op.phase === 'CONFIRMED') return Promise.resolve(this.view(planId));
        return this.own(this.applyInner(planId, hostedOperationSignal(signal)));
    }
    private async applyInner(id: string, outer: AbortSignal): Promise<RepositoryConfigurationView> {
        try {
            let op = this.currentPlan(id);
            this.assertWorkAvailable(op.work, id);
            this.pendingNativeWrite(id);
            if (op.data.plan.manual.length)
                throw Error('Selected unsupported/manual settings keep configuration incomplete');
            if (this.holdsRemainingWrites(op))
                throw Error('Read-only original possible step reconciliation required');
            if (previewedGitLabProtectionId(op.data.plan) === null)
                throw Error(missingGitLabProtection);
            const session = this.sessionFor(op.data.target);
            if (!session || !['owned-fixture-only', 'created-private-local-acceptance', 'public-personal-owner/v1', 'explicit-owner-native/v1'].includes(session.activation))
                throw Error('HOSTED_CONFIGURATION_DISABLED: actual production write acceptance unavailable');
            if (session.activation === 'public-personal-owner/v1' && repositoryPlanRequiresPrivateGitHubWrite(op.data.plan))
                throw Error('HOSTED_CONFIGURATION_DISABLED: private GitHub settings are available for preview and branch-policy inspection. Writing settings requires a supported public personal repository.');
            if (!op.data.plan.steps.length) {
                await this.run(id, 'confirm-noop', outer, async (session, signal, runId) => {
                    const fresh = await session.previewConfiguration({
                        operationId: id, target: op.data.target, desired: op.data.profile,
                        ...(op.data.ownedRuleset ? { ownedRuleset: op.data.ownedRuleset } : {})
                    },
                        signal);
                    signal.throwIfAborted();
                    this.assertEntry(id, op.data.revision, session, runId);
                    this.pendingNativeWrite(id);
                    const drift = noOpDrift(op.data.plan, fresh);
                    if (drift) throw Error(drift);
                    this.receipt(id, 'noop-observation', { revision: op.data.revision, native: fresh.receipts });
                });
                return this.s.tx(() => {
                    this.assertWorkAvailable(op.work, id);
                    this.s.run("UPDATE works SET state='DELIVERED' WHERE id=?", op.work);
                    return this.patch(id, 'CONFIRMED', { blocked: [], nextAction: 'auditRepositoryConfiguration' });
                });
            }
            const revision = op.data.revision;
            for (const step of op.data.plan.steps) {
                op = this.currentPlan(id);
                const j = op.data.steps.find((x: any) => x.revision === revision && x.stepId === step.id);
                if (!j)
                    throw Error('Required owned step journal absent');
                if (j.state === 'CONFIRMED')
                    continue;
                if (j.state !== 'PENDING')
                    throw Error('Explicit revised owner preview required; no step replay');
                await this.run(id, 'apply-step', outer, async (session, signal, runId) => {
                    const account = await session.observeConfigurationAccount(op.data.target, signal);
                    this.assertEntry(id, revision, session, runId);
                    if (account.credentialSessionId !== session.credentialSessionId || account.native.state !== 'matched')
                        throw Error('Actual current same-credential account/action operands unavailable');
                    this.receipt(id, 'account', { stepJournalId: j.journalId, account });
                    const ownedRuleset = step.kind === 'patch-merge-methods' &&
                        (op.data.plan as RepositoryPlan).steps.some(prior => prior.kind === 'create-ruleset')
                        ? confirmedRuleset(this.s, id, op.data.target, false) : op.data.ownedRuleset;
                    const handle = await session.prepareConfigurationStep({
                        plan: op.data.plan, stepId: step.id, revisionId: j.journalId,
                        ...(ownedRuleset ? { ownedRuleset } : {})
                    }, signal),
                        sealed = session.inspectPreparedConfigurationPayload(handle);
                    if (sealed.sha256 !== step.payloadHash || sha256(sealed.jsonUtf8) !== step.payloadHash)
                        throw Error('Native prepared bytes differ from retained exact owner plan');
                    // COMMIT first. No await/caller hook exists between this compare/intent and native invoke.
                    this.s.tx(() => {
                        signal.throwIfAborted();
                        this.assertAdmission();
                        this.assertEntry(id, revision, session, runId);
                        this.pendingNativeWrite(id);
                        if (step.kind === 'create-ruleset' || step.kind === 'update-owned-ruleset')
                            assertNoPendingBranchWrite(this.s, this.target(op.target).data.target);
                        const current = this.currentPlan(id), now = current.data.steps.find((x: any) => x.journalId === j.journalId);
                        if (now.state !== 'PENDING' || hash(current.data.plan) !== hash(op.data.plan))
                            throw Error('Step already invoked or plan changed');
                        this.journal(id, j.journalId,
                            {
                                state: 'INVOKING',
                                intent: { runId, revision, credentialSessionId: session.credentialSessionId, payloadHash: step.payloadHash, at: Date.now() },
                                transportOutcome: 'uncertain'
                            });
                        this.patch(id, 'APPLYING', {
                            blocked: [], nextAction: nativeConfigurationTarget(op.data.target)
                                ? 'After interruption, use repo reconcile for an unresolved request or repo audit if every sent step is confirmed'
                                : 'Await exact owned step response/readback'
                        });
                    });
                    let result;
                    try {
                        if (step.kind === 'create-ruleset' || step.kind === 'update-owned-ruleset')
                            assertNoPendingBranchWrite(this.s, this.target(op.target).data.target);
                        result = await session.invokePreparedConfigurationStep(handle, this.resourceRecorder(id, j, runId, session));
                    }
                    catch (error) {
                        this.journal(id, j.journalId, { state: 'UNKNOWN', transportOutcome: 'uncertain' });
                        throw error;
                    }
                    const receipt = this.receipt(id, 'step-attempt', { stepJournalId: j.journalId, revision, result });
                    const matched = result.outcome === 'confirmed' && result.fieldObservations.length === step.fields.length &&
                        result.fieldObservations.every(f => f.state === 'matching');
                    this.journal(id, j.journalId, {
                        state: matched
                            ? 'CONFIRMED'
                            : result.handoff === 'not-started' ? 'REFUSED' : 'UNKNOWN',
                        transportOutcome: result.handoff === 'not-started'
                            ? 'not-started'
                            : matched ? 'native-success' : 'uncertain',
                        observations: result.fieldObservations, creationHint: result.creationHint
                    }, receipt);
                    const current = this.op(id);
                    if (this.work(current.work).state === 'CANCELLED')
                        throw Error('Configuration work cancelled; retain actual outcomes without scheduling later writes');
                    if (!matched)
                        throw Error(result.reason);
                });
            }
            op = this.currentPlan(id);
            if (op.data.steps.filter((j: any) => j.revision === revision).some((j: any) => j.state !== 'CONFIRMED'))
                throw Error('Selected configuration steps not all observed matching');
            return this.s.tx(() => {
                this.assertWorkAvailable(op.work, id);
                this.s.run("UPDATE works SET state='DELIVERED' WHERE id=?", op.work);
                return this.patch(id, 'CONFIRMED', { blocked: [], nextAction: 'auditRepositoryConfiguration' });
            });
        }
        catch (error) {
            const op = this.op(id),
                unknown = op.data.steps.some((j: any) => j.state === 'INVOKING' || j.state === 'UNKNOWN'),
                partial = op.data.steps.some((j: any) => j.state === 'CONFIRMED'),
                cancelled = this.work(op.work).state === 'CANCELLED';
            const active = (op.data.steps as RepositoryConfigurationView['steps']).filter(j => j.revision === op.data.revision);
            const unfinished = hostedDeadlineExpired(outer) && !cancelled && active.some(j => j.state === 'PENDING') &&
                active.every(j => j.state === 'PENDING' || j.state === 'CONFIRMED');
            return this.patch(id, unknown ? 'UNKNOWN' : cancelled ? 'CANCELLED' : partial ? 'PARTIAL' : 'REFUSED',
                {
                    blocked: [configurationFailure(outer, error, 'Configuration apply cancelled')], nextAction: unknown
                        ? nativeConfigurationTarget(op.data.target)
                            ? 'Read-only reconcile of the exact original intent; if values remain conflicting/unavailable, inspect the native UI/API with its administrator. No automatic replay or revised native preview is allowed until the original intent is reconciled.'
                            : 'reconcileRepositoryConfiguration (read-only; no replay)'
                        : unfinished ? 'applyRepositoryConfiguration' : 'Explicit same-operation revised preview after resolving prerequisite'
                });
        }
    }
    private accountCreation(id: string, journalId: string, receiptId: string, runId: string): void {
        const proof = buildCreatedResourceAccounting(this.s, id, this.op(id).data.target, journalId, receiptId, runId);
        if (!proof)
            return;
        const prior = this.s.all("SELECT data FROM effect_receipts WHERE operation=? AND kind='configuration-native-resource-accounted'", id);
        if (!prior.some(row => JSON.parse(row.data).journalId === journalId))
            this.receipt(id, 'native-resource-accounted', proof);
    }
    reconcile(input: RepositoryConfigurationOperation): Promise<RepositoryConfigurationView> {
        this.assertAdmission();
        const { planId, signal } = input;
        this.op(planId);
        return this.own(this.reconcileInner(planId, hostedOperationSignal(signal)));
    }
    private async reconcileNoop(id: string, work: string, revision: number, outer: AbortSignal) {
        outer.throwIfAborted();
        const { drift } = await this.observeNoop(id, 'reconcile', outer);
        if (this.op(id).data.revision !== revision)
            throw Error('No-op reconciliation plan changed');
        const complete = !drift, cancelled = this.work(work).state === 'CANCELLED';
        if (complete && !cancelled && !this.canDeliverObservation(work, id, revision))
            return this.patch(id, 'UNKNOWN',
                { blocked: ['Original configuration work or execution remains held'], nextAction: 'Inspect original work and execution settlement' });
        if (complete && !cancelled) this.s.run("UPDATE works SET state='DELIVERED' WHERE id=?", work);
        return this.patch(id, complete && !cancelled ? 'CONFIRMED' : cancelled ? 'CANCELLED' : 'REFUSED', {
            blocked: drift ? [drift] : [],
            nextAction: complete
                ? 'auditRepositoryConfiguration'
                : 'Explicit same-operation revised preview'
        });
    }
    private async reconcileInner(id: string, outer: AbortSignal): Promise<RepositoryConfigurationView> {
        const op = this.op(id), noop = op.data.plan?.steps.length === 0;
        const native = nativeConfigurationTarget(op.data.target);
        const hadTransmission = repositoryHasTransmissionToReconcile(op.data.steps);
        const journals = op.data.steps.filter((step: any) => step.intent &&
            (step.state === 'INVOKING' || step.state === 'UNKNOWN' || !native && !noop && step.state === 'CONFIRMED'));
        if (native) this.assertStepJournal(op);
        if (native && journals.length && (journals.length !== 1 || journals[0].revision !== op.data.revision))
            throw Error('Original native configuration journal must identify a single pending transmission');
        if (native && op.data.plan && !noop && !journals.length) {
            const observed = op.data.steps.some((step: any) => step.revision === op.data.revision && step.intent);
            const guidance = observed
                ? 'repo audit --plan ' + id + ' to observe current settings'
                : 'repo plan --plan ' + id + ' to inspect the retained preview';
            throw Error('No unresolved native configuration transmission. Use ' + guidance + '.');
        }
        try {
            outer.throwIfAborted();
            if (!op.data.plan)
                return this.patch(id, 'REFUSED',
                    { blocked: ['Actual complete preview plan unavailable'], nextAction: 'Explicit same-operation preview with current observation' });
            if (noop && !hadTransmission)
                return await this.reconcileNoop(id, op.work, op.data.revision, outer);
            for (const j of journals) {
                outer.throwIfAborted();
                const revision = op.data.revisions.find((r: any) => r.revision === j.revision);
                if (!revision)
                    throw Error('Actual original step plan revision missing');
                const context = () => {
                    const { work, target, grant_id, data } = this.op(id);
                    return hash([work, this.target(target), grant_id, data.source, data.target, data.revision, data.plan,
                        data.revisions, data.steps]);
                };
                let submitted = context();
                const owner = hash(this.work(op.work));
                const { session, signal, runId, result, observed } = await this.run(id, 'reconcile', outer, async (session, signal, runId) => {
                    const record = this.resourceRecorder(id, j, j.intent.runId, session);
                    const retain: RetainConfigurationResource = resource => {
                        if (context() !== submitted) throw Error('Configuration reconciliation context changed');
                        record(resource);
                        submitted = context();
                    };
                    const result = await session.reconcileConfigurationStep({
                        plan: revision.plan, stepId: j.stepId,
                        ...this.recordedResource(id, j, retain)
                    },
                        signal, retain);
                    if (this.sessionFor(op.data.target) !== session)
                        throw Error('Configured credential changed during read-only reconciliation');
                    if (context() !== submitted)
                        throw Error('Configuration reconciliation context changed');
                    signal.throwIfAborted();
                    return { session, signal, runId, result, observed: submitted };
                });
                // Commit the final verdict together with the next action. A restart
                // must never strand a confirmed prefix before its remaining steps.
                const finished = this.s.tx(() => {
                    signal.throwIfAborted();
                    this.assertAdmission();
                    if (this.h.busy(op.work) || this.sessionFor(op.data.target) !== session ||
                        context() !== observed || hash(this.work(op.work)) !== owner)
                        throw Error('Configuration reconciliation context changed');
                    const receipt = this.receipt(id, 'step-reconciliation', { stepJournalId: j.journalId, revision: j.revision, runId, result });
                    this.journal(id, j.journalId, {
                        state: result.outcome === 'confirmed' ? 'CONFIRMED' : 'UNKNOWN', observations: result.fieldObservations,
                        ...(result.creationHint ? { creationHint: result.creationHint } : {}), reconciledAt: Date.now()
                    }, receipt);
                    if (j.kind === 'create-ruleset' && result.outcome !== 'confirmed')
                        this.accountCreation(id, j.journalId, receipt, runId);
                    if (!noop && j === journals.at(-1))
                        return this.finishSteps(id, hadTransmission,
                            result.outcome === 'confirmed' && j.revision === op.data.revision ? j.intent.runId : undefined);
                });
                if (finished) return finished;
            }
            const current = this.op(id), steps = current.data.steps as RepositoryConfigurationView['steps'];
            if (current.data.revision !== op.data.revision)
                throw Error('Configuration reconciliation plan changed');
            if (noop && !repositoryHasTransmissionToReconcile(steps))
                return await this.reconcileNoop(id, current.work, current.data.revision, outer);
            return this.finishSteps(id, hadTransmission);
        }
        catch (error) {
            // A failed read-only reconciliation reports uncertainty only where a possible write exists.
            const current = this.op(id);
            if (current.data.revision !== op.data.revision) throw error;
            if (outer.aborted && error === outer.reason && !hostedDeadlineExpired(outer)) return this.view(id);
            const blocked = [configurationFailure(outer, error, 'Configuration reconciliation cancelled')];
            if (error instanceof RulesetEvidenceError)
                return this.patch(id, 'UNKNOWN', { blocked, nextAction: 'Review the original ruleset identity with the repository administrator' });
            const forwarded = repositoryHasConfirmedForwardedTransmission(current.data.revision, current.data.steps);
            if (noop && !repositoryHasTransmissionToReconcile(current.data.steps) && (hadTransmission || forwarded)) {
                const cancelled = this.work(current.work).state === 'CANCELLED';
                // Keep the original read-only continuation when the last
                // observation expired after the earlier intent was settled.
                if (!cancelled && forwarded && hostedDeadlineExpired(outer))
                    return this.patch(id, current.phase, { blocked, nextAction: 'reconcileRepositoryConfiguration' });
                return this.patch(id, cancelled ? 'CANCELLED' : 'REFUSED',
                    { blocked, nextAction: 'auditRepositoryConfiguration' });
            }
            const uncertain = current.phase === 'UNKNOWN' || current.data.steps.some((j: any) => j.state === 'INVOKING' || j.state === 'UNKNOWN');
            return this.patch(id, uncertain ? 'UNKNOWN' : current.phase, {
                blocked, ...(uncertain
                    ? { nextAction: 'Retain exact original steps; resolve read-only observation prerequisite' }
                    : {})
            });
        }
    }
    private finishSteps(id: string, hadTransmission: boolean, confirmedWrite?: string) {
        const current = this.op(id), steps = current.data.steps as RepositoryConfigurationView['steps'];
        const noop = current.data.plan.steps.length === 0;
        const active = steps.filter(step => step.revision === current.data.revision);
        const complete = !noop && !current.data.plan.manual.length && active.every(step => step.state === 'CONFIRMED');
        const cancelled = this.work(current.work).state === 'CANCELLED';
        const phase = complete && !cancelled
            ? 'CONFIRMED'
            : steps.some(step => step.state === 'UNKNOWN' || step.state === 'INVOKING') ? 'UNKNOWN' : cancelled ? 'CANCELLED' : 'PARTIAL';
        const pending = !cancelled && (hadTransmission || confirmedWrite) && !current.data.plan.manual.length && !this.holdsRemainingWrites(current) &&
            active.some(step => step.state === 'PENDING') && active.every(step => step.state === 'PENDING' || step.state === 'CONFIRMED');
        if (pending && confirmedWrite && this.work(current.work).state === 'INTERRUPTED') {
            if (!this.canResumePlan(id, confirmedWrite)) return this.patch(id, phase, {
                blocked: ['The interrupted write or remaining steps could not be verified'],
                nextAction: 'Inspect the original work and revise the same plan before any further write'
            });
            this.s.run("UPDATE works SET state='ACTIVE' WHERE id=? AND state='INTERRUPTED'", current.work);
        }
        const continueApply = pending && this.workAvailable(current.work, id);
        if (phase === 'CONFIRMED' && !this.canDeliverObservation(current.work, id, current.data.revision))
            return this.patch(id, 'UNKNOWN',
                { blocked: ['Original configuration work or execution remains held'], nextAction: 'Inspect original work and execution settlement' });
        if (phase === 'CONFIRMED')
            this.s.run("UPDATE works SET state='DELIVERED' WHERE id=?", current.work);
        const nextAction = complete ? 'auditRepositoryConfiguration' : continueApply ? 'applyRepositoryConfiguration' :
            nativeConfigurationTarget(current.data.target)
                ? 'Inspect the original native intent and per-field observations with the administrator. Reconcile matching current values without replay; unchanged/conflicting or unavailable observations keep UNKNOWN and cannot be cleared by a revised native preview.'
                :
                accountedCreatedResource(this.s, id, current.data.target)
                    ? 'Native resource accounted; desired settings differ. Explicit NEW owner preview with ownedCreationOperationId / --owned-creation-operation targets this exact resource'
                    :
                    'Explicit same-operation revised owner preview or manual recovery';
        return this.patch(id, phase, {
            blocked: phase === 'CONFIRMED' || continueApply
                ? []
                : ['Current intended settings not all observed matching; no old step replay'],
            nextAction
        });
    }
    audit(input: RepositoryConfigurationOperation): Promise<RepositoryConfigurationAudit> {
        this.assertAdmission();
        const op = this.op(input.planId), operation = hostedOperationSignal(input.signal);
        return this.own((async () => {
            const observations = [];
            let complete = true;
            const unknowns: string[] = [];
            try {
                operation.throwIfAborted();
                if (!op.data.plan)
                    throw Error('Actual complete preview plan unavailable');
                const journals = this.plannedJournals(op);
                if (journals.length && journals.every((step: any) => !step.intent))
                    unknowns.push('No write attempted for this revision. Use repo plan to inspect the saved preview. No current settings were read.');
                if (!op.data.plan.steps.length) {
                    const { fresh, drift } = await this.observeNoop(op.id, 'audit', operation);
                    complete = !drift;
                    observations.push({ journalId: 'revision-' + op.data.revision + '-noop-observation', result: fresh });
                    if (drift) unknowns.push(drift);
                }
                for (const j of journals) {
                    operation.throwIfAborted();
                    if (!j.intent) {
                        complete = false;
                        unknowns.push(j.journalId + ': never invoked');
                        continue;
                    }
                    const revision = op.data.revisions.find((r: any) => r.revision === j.revision);
                    const result = await this.run(op.id, 'audit', operation, async (session, signal) => {
                        const retain = this.resourceRecorder(op.id, j, j.intent.runId, session);
                        const result = await session.reconcileConfigurationStep({
                            plan: revision.plan, stepId: j.stepId,
                            audit: op.data.ownedRuleset ? { ownedRuleset: op.data.ownedRuleset } : {},
                            ...this.recordedResource(op.id, j, retain)
                        },
                            signal, retain);
                        if (this.sessionFor(op.data.target) !== session)
                            throw Error('Configured credential changed during configuration audit');
                        return result;
                    });
                    operation.throwIfAborted();
                    this.receipt(op.id, 'audit', { stepJournalId: j.journalId, revision: j.revision, result });
                    observations.push({ journalId: j.journalId, result });
                    if (result.outcome !== 'confirmed') {
                        complete = false;
                        unknowns.push(result.reason);
                    }
                }
                if (op.data.plan?.manual.length) {
                    complete = false;
                    unknowns.push(...op.data.plan.manual);
                }
            }
            catch (error) {
                complete = false;
                unknowns.push(configurationFailure(operation, error, 'Configuration audit cancelled'));
            }
            return { planId: op.id, targetId: op.target, view: this.view(op.id), steps: observations, complete, unknowns };
        })());
    }
    guide(input: {
        targetId: string;
        branch: string;
        signal?: AbortSignal;
    }): Promise<RepositoryConfigurationGuidance> {
        this.assertAdmission();
        const { targetId, branch, signal: callerSignal } = input;
        callerSignal?.throwIfAborted();
        const target = this.target(targetId);
        if (!isRepositoryGuidanceBranch(branch, target.data.target))
            throw Error('Literal guidance branch required');
        const session = this.sessionFor(target.data.target);
        if (!session)
            throw Error('Configure captured owner credential for actual guidance');
        const key = 'guide-' + randomUUID(),
            abort = new AbortController(),
            signal = hostedOperationSignal(callerSignal ? AbortSignal.any([abort.signal, callerSignal]) : abort.signal);
        this.aborts.set(key, abort);
        return this.own((async () => {
            try {
                const observation = await session.observeConfigurationGuidance({ target: target.data.target, branch }, signal)
                    .finally(() => callerSignal?.throwIfAborted());
                if (this.sessionFor(target.data.target) !== session || this.closing)
                    throw Error('Guidance credential/owner lifecycle changed');
                return {
                    targetId: target.id, branch, observation,
                    limitations: ['Current visible native observations only; unsupported/hidden policies stay unknown',
                        'No server CAS or globally complete event coverage', 'Desired recommendations are not actual active enforcement']
                };
            }
            finally {
                this.aborts.delete(key);
            }
        })());
    }
    private assertEntry(id: string, revision: number, session: Session, currentRun?: string) {
        if (this.closing)
            throw Error('Configuration closing');
        const op = this.op(id), w = this.work(op.work);
        if (this.sessionFor(op.data.target) !== session || op.data.revision !== revision || w.epoch !== op.data.epoch || w.generation !== op.data.generation)
            throw Error('Configuration source/epoch/revision/credential changed');
        this.assertWorkAvailable(w.id, id, currentRun);
    }
    inspect(id: string): RepositoryConfigurationView { this.h.assertOpen(); return this.view(id); }
    /** Current eligibility for reviewing a sealed profile is separate from
     * the recorded plan. A live read or changed target must not rewrite history. */
    revisionSource(id: string): string | undefined {
        this.h.assertOpen();
        const op = this.op(id);
        if (op.data.plan) return this.retainedPreviewRequest(op, this.work(op.work))?.sourceId;
    }
    private retainedPreviewRequest(op: ReturnType<Configurations['op']>, work: ReturnType<Configurations['work']>): RepositoryConfigurationView['retainedRequest'] {
        const { data } = op;
        if (!(data.plan ? ['PREVIEWED', 'PARTIAL', 'REFUSED'].includes(op.phase) : op.phase === 'REFUSED') ||
            !['ACTIVE', 'INTERRUPTED', 'DELIVERED'].includes(work.state) ||
            this.unsettledExecution(work.id, op.id)) return;
        // The first work source can predate the selected revision. Recover only
        // its own exact input, never a recommendation or a file read a second time.
        const request = this.s.one(`SELECT s.raw,s.origin,r.interpretation FROM requirements r JOIN sources s ON s.id=?
            WHERE r.work=? AND r.version=? AND s.conversation IS NULL AND r.raw=s.raw`, data.source, work.id, data.revision);
        if (!request) return;
        try {
            const origin = JSON.parse(request.origin), owner = JSON.parse(request.interpretation);
            if (origin.kind !== 'owner-repository-configuration' || origin.operationId !== op.id || origin.targetId !== op.target ||
                origin.revision !== data.revision || owner.status !== 'owner-exact-configuration' || owner.sourceId !== data.source ||
                request.raw !== JSON.stringify(data.profile) || !this.matchingGrant(op, work.epoch) ||
                origin.ownedCreationOperationId || data.ownedCreationOperationId || data.ownedRuleset ||
                data.steps.some((step: RepositoryConfigurationView['steps'][number]) => step.state === 'INVOKING' || step.state === 'UNKNOWN' ||
                    step.kind === 'create-ruleset' && step.state === 'CONFIRMED')) return;
            const target = validateConfigurationTarget(this.target(op.target).data.target);
            if (hash(target) !== hash(data.target)) return;
            if (data.plan) {
                // A fresh read may supersede this preview only if its sealed
                // profile is still the owner's input and its journal agrees.
                this.currentPlan(op.id);
                if (hash(data.plan.target) !== hash(target) || hash(data.plan.profile) !== hash(data.profile)) return;
            } else if (data.revisions.some((record: { revision: number }) => record.revision === data.revision)) return;
            return { sourceId: data.source, target, profile: parseConfigurationProfile(data.profile) };
        } catch {
            // Keep the original view readable when its input cannot be recovered.
            return;
        }
    }
    private view(id: string): RepositoryConfigurationView {
        const op = this.op(id), work = this.work(op.work);
        const retainedRequest = op.data.plan ? undefined : this.retainedPreviewRequest(op, work);
        const interrupted = work.state === 'INTERRUPTED';
        const partial = interrupted && op.phase === 'PARTIAL' && op.data.plan && !nativeConfigurationTarget(op.data.target)
            ? op.data.steps.filter((step: any) => step.revision === op.data.revision) : [];
        const confirmed = partial.find((step: any) => step.state === 'CONFIRMED');
        const reconcileRemaining = confirmed?.intent && partial.some((step: any) => step.state === 'PENDING') &&
            this.canResumePlan(id, confirmed.intent.runId);
        return {
            planId: id, operationId: id, workId: op.work, targetId: op.target, revision: op.data.revision, phase: op.phase,
            ...(interrupted ? { workInterrupted: true } : {}),
            ...(reconcileRemaining ? { reconcileRemaining: true } : {}),
            ...(retainedRequest ? { retainedRequest } : {}),
            plan: op.data.plan ?? null, steps: op.data.steps ?? [],
            receiptIds: this.s.all('SELECT id FROM effect_receipts WHERE operation=? ORDER BY rowid', id).map(r => r.id),
            activation: op.data.activation ?? 'disabled', blocked: op.data.blocked ?? [],
            nextAction: reconcileRemaining ? 'reconcileRepositoryConfiguration' : op.data.nextAction ?? ''
        };
    }
    private async run<T>(id: string, stage: string, outer: AbortSignal,
        body: (s: Session, signal: AbortSignal, runId: string) => Promise<T>, revise?: () => number): Promise<T> {
        this.assertAdmission();
        outer.throwIfAborted();
        const op = this.op(id), w = this.work(op.work), session = this.sessionFor(op.data.target);
        if (!session)
            throw Error('Configure captured owner credential for actual repository observation');
        if (this.h.busy(w.id))
            throw Error('Configuration work busy');
        // The command owns elapsed time. Each admitted step still has its own
        // charge and cancellation handle, including a final no-op observation.
        const abort = new AbortController();
        const signal = githubReadSignal([outer, abort.signal]), run = randomUUID(), handle = { abort };
        let registered = false;
        try {
            this.s.tx(() => {
                const revision = revise?.() ?? op.data.revision;
                if (!['reconcile', 'audit'].includes(stage)) this.assertWorkAvailable(w.id, id);
                const b = this.s.one("SELECT * FROM budgets WHERE lineage=? AND kind='execution'", w.lineage);
                if (b.consumed + b.reserved >= b.lim)
                    throw Error('Retained configuration execution allowance exhausted');
                this.s.run("UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind='execution'", w.lineage);
                this.s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', run, w.id, w.epoch, w.generation, 'RUNNING',
                    path.join(this.h.options.installationHome, 'state'), 'reserved',
                    JSON.stringify({ kind: 'configuration-http', operationId: id, revision, stage, controllerPid: process.pid }));
                // Registration is the reservation's last step, so a busy refusal rolls the reservation back.
                this.h.register(w.id, handle);
                registered = true;
            });
        }
        catch (error) {
            if (registered)
                this.h.unregister(w.id, handle);
            throw error;
        }
        this.aborts.set(id, abort);
        try {
            signal.throwIfAborted();
            return await body(session, signal, run);
        }
        finally {
            try {
                this.s.tx(() => { this.h.settleBudget(run); this.h.patchRun(run, 'SETTLED', { cleanup: 'in-process-configuration-http-settled' }); });
            } finally {
                this.aborts.delete(id);
                this.h.unregister(w.id, handle);
            }
        }
    }
    signalCancellation(id: string) {
        this.aborts.get(id)?.abort(Error('Configuration work cancelled'));
    }
    settleCancellation(id: string, data: { steps: readonly { state: string }[] }) {
        const uncertain = data.steps.some(step => step.state === 'INVOKING' || step.state === 'UNKNOWN');
        this.patch(id, uncertain ? 'UNKNOWN' : 'CANCELLED', {
            blocked: ['Owner configuration work cancelled'], nextAction: uncertain
                ? 'Read-only exact possible effect reconciliation'
                : 'No later setting writes permitted'
        });
    }
    // A crash can separate the last readback, run settlement and plan settlement.
    // Keep only receipt-backed confirmations and untouched remaining steps.
    private recoverApply(op: ReturnType<Configurations['op']>, run?: { id: string; epoch: number; generation: number }) {
        const { id, data } = op;
        const forwardedRead = run && op.phase === 'UNKNOWN' && data.steps.some((j: any) => j.state === 'UNKNOWN' &&
            j.revision < data.revision && j.forwardRevision === data.revision);
        if (!data.plan || !data.plan.steps.length || data.plan.manual.length ||
            !forwardedRead && !['PREVIEWED', 'REFUSED', 'PARTIAL', 'APPLYING'].includes(op.phase)) return false;
        const owner = this.work(op.work);
        if (owner.state !== 'ACTIVE' ||
            run && (run.epoch !== owner.epoch || run.generation !== owner.generation) || this.unsettledExecution(owner.id, id)) return false;
        try {
            this.currentPlan(id);
            if (this.holdsRemainingWrites(op)) return false;
        }
        catch {
            return false;
        }
        const steps = data.steps as (RepositoryConfigurationView['steps'][number] & { intent: { runId: string } | null })[];
        const active = steps.filter(step => step.revision === data.revision);
        if (active.some(step => step.state !== 'CONFIRMED' && step.state !== 'PENDING')) return false;
        const sent = active.filter(step => step.state === 'CONFIRMED');
        if (forwardedRead && run?.id === sent.at(-1)?.intent?.runId) return false;
        // A preflight read has no intent. It can only belong to a pending step.
        if (run && run.id !== sent.at(-1)?.intent?.runId) {
            if (sent.length === active.length || steps.some(step => step.intent?.runId === run.id)) return false;
            if (op.phase !== 'APPLYING') return true;
        }
        if (!sent.length || op.phase !== 'APPLYING') return false;
        this.finishSteps(id, true);
        return true;
    }
    recoverRun(run: any) {
        const data = JSON.parse(run.data), op = this.op(data.operationId);
        if (op.work !== run.work)
            throw Error('Configuration restart work binding differs');
        // Losing a read before its verdict leaves the original transmission and owner state intact.
        const observation = (data.stage === 'audit' || data.stage === 'reconcile') && data.revision === op.data.revision &&
            run.phase === 'RUNNING' && run.reservation === 'reserved' &&
            !op.data.steps.some((step: any) => step.intent?.runId === run.id);
        this.s.tx(() => {
            this.h.settleBudget(run.id);
            this.h.patchRun(run.id, 'INTERRUPTED', { cleanup: 'in-process-owner-restarted' });
            if (observation) return;
            if (data.stage === 'apply-step' && data.revision === op.data.revision && run.phase === 'RUNNING' &&
                run.reservation === 'reserved' && this.recoverApply(op, run)) return;
            this.s.setWorkStateAt(run.work, 'INTERRUPTED', run.epoch, run.generation);
            // A step left UNKNOWN by an earlier lost response is as uncertain as one still INVOKING.
            this.patch(op.id, op.data.steps.some((j: any) => j.state === 'INVOKING' || j.state === 'UNKNOWN')
                ? 'UNKNOWN'
                : 'REFUSED',
                {
                    blocked: ['Owner process interrupted; inspect original operation before any write'],
                    nextAction: 'Read-only exact operation reconciliation or same-operation preview'
                });
        });
    }
    recover() {
        for (const row of this.s.all(`SELECT * FROM effect_operations WHERE phase IN ('PREVIEWING','APPLYING')
            AND CASE WHEN json_valid(data) THEN json_extract(data,'$.kind')='configuration' ELSE 0 END`)) {
            if (row.phase === 'APPLYING') {
                this.s.tx(() => {
                    const op = this.op(row.id);
                    if (this.recoverApply(op)) return;
                    if (!repositoryHasTransmissionToReconcile(op.data.steps)) {
                        this.patch(row.id, 'UNKNOWN', {
                            blocked: ['Original work or configuration step records could not be verified after restart'],
                            nextAction: 'Inspect the original plan and execution records before any further write'
                        });
                        return;
                    }
                    this.patch(row.id, 'UNKNOWN',
                        { blocked: ['Possible configuration step handoff before restart'], nextAction: 'Reconcile original exact step; do not replay' });
                });
                continue;
            }
            // Run recovery already handled interrupted reads. A first request can outlive
            // admission, or a failed read can settle just before its refusal is recorded.
            const data = JSON.parse(row.data);
            if (data.plan || typeof data.source !== 'string' || !Array.isArray(data.steps) ||
                data.steps.some((step: RepositoryConfigurationView['steps'][number]) => !step || step.state === 'INVOKING' || step.state === 'UNKNOWN') ||
                inspectConfigurationPlanEntry(this.s, row.id)?.state !== 'RETAINED' ||
                this.unsettledExecution(row.work, row.id)) continue;
            const work = this.work(row.work);
            if (work.state !== 'ACTIVE' || work.epoch !== data.epoch || work.generation !== data.generation) continue;
            this.patch(row.id, 'REFUSED', {
                blocked: ['Settings preview stopped before a plan was recorded'],
                nextAction: 'Review the original settings before starting another preview'
            });
        }
    }
    async close() {
        this.closing = true;
        for (const abort of this.aborts.values())
            abort.abort(Error('Controller configuration closing'));
        while (this.owned.size)
            await Promise.allSettled([...this.owned]);
    }
}
