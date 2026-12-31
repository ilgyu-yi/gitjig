import { assignmentProjects, isDelegationLimit, isOwnerRecoveryReason } from '../shared/delegation.js';
import { ProjectDirectoryUnavailable, projectDirectoryDigest, requireProjectDirectory, type ProjectDirectory, type ProjectSourceIdentity } from '../shared/project-directory.js';
import { manualOrigin, matchesManualInput, requireShellHistory, type ManualAction } from './manual-input.js';
import { quarantineUnreferencedInputs } from './input-orphans.js';
import { settleWithCapacity } from './capacity-settlement.js';
import { configuredProviderRequestLimit, configuredResponseTimeoutMs } from '../workflow/execution-bounds.js';
import { defaultDevelopmentPolicy } from './development-allowance.js';
import { prepareReviewedFolderCopy, folderCopyReceipts, FolderCopyRefused, destinationWithin, type FolderCopyReceipt } from './reviewed-folder-copy.js';
import {
    captureInterruptedOrdinaryDialog, inspectCoordinationNoticePresentation, inspectDelegatedWaitDialogs, linkedRoleForNotice,
    inspectDelegatedWaitWork, inspectRecordedDelegatedResults, inspectConversationStartupFailure, inspectConversationResult,
    inspectConversationResultDetail, inspectConversationRequestFailure, inspectConversationResponseFailure,
    inspectRetainedConversationCompletion, inspectRetainedConversationInterruption
} from './conversation-results.js';
import { currentAssignmentResultId } from './assignment-result-attempt.js';
import { isDeepStrictEqual } from 'node:util';
import type { ConversationView, IndependentConversationOptions } from './interaction-types.js';
import { modelContextFailureCode, type ModelContextFailureCode } from '../pi/context-budget-error.js';
import { SourceSnapshotProposals, type SourceSnapshotPreparationControls } from './source-snapshot-proposals.js';
import { SourceSnapshotActions } from './source-snapshot-actions.js';
import type { SourceSnapshotRecordPage } from './source-snapshot-records.js';
import { captureSourceGitRoute, retainSourceGitRoute } from '../effects/source-policy.js';
import { originalFailedWaitOutcome, ordinaryWaitDiagnosticDigest, ordinaryWaitDiagnosticInputDigest, assertOrdinaryWaitDiagnosticCurrent } from './original-wait-outcome.js';
import { inspectQueuedAssignmentCancellation, queuedInvestigationStart, type QueuedAssignmentInput } from './queued-assignment-recovery.js';
import { inspectEffectAssignmentObligations } from './effect-assignment-provenance.js';
import { settleRecoveredEffectAssignment } from './effect-assignment-settlement.js';
import { NativeMergeSourceChanged } from '../platform/github-merge-session.js';
import type { MergeCredential } from './merge-types.js';
import { inspectAssignedWorkObligations } from './assigned-work-provenance.js';
import { reconcileCompletedAssignmentResults, reconcileInterruptedGovernedAssignments } from './assignment-result-reconciliation.js';
import { changedReplyReady, inspectPendingInputs } from './input-recovery.js';
import { assignedChangeId } from './assignment-recovery-history.js';
import { carriedOwnerDelivery, hasPendingOwnerInput, prepareInputQueue } from './input-queue.js';
import { queuedWaitContinuation, withdrawUndispatchedWaitDiagnostic } from './consumed-wait.js';
import type { PublicationDiagnostic } from './publication-wait.js';
import { explicitWaitResultPrefix, latestWaitResult } from './wait-input.js';
import { acceptedWaitDirection } from './wait-direction.js';
import { inspectInterruptedInputRetry, interruptedRuntimeMatches, openInterruptedNativePreview } from './interrupted-native-preview.js';
import { readCapturedInputPresentation, readNativeInputPresentation } from './captured-input-presentation.js';
import { inspectConversationProgress, inspectConversationWait } from './conversation-progress.js';
import { inspectStartupCleanupRecovery, assertStartupCleanupSnapshot, assertUniqueStartupJournal } from './startup-cleanup-recovery.js';
import { createRejectionMatchesScope, validCreateRejectionEvidence } from '../execution/create-rejection.js';
import { conversationLanguage, writeConversationLanguage } from './conversation-language.js';
import {
    captureGovernedAssignmentInput, consumeGovernedAssignmentInput, effectiveAssignmentAuthority, propagateRecoveredOwnerSources,
    retireFailedAssignmentInput
} from './assignment-authority.js';
import { integrationGrantHistory } from './integration-grant-history.js';
import { integrationDelegation, integrationDelegationWorks } from './integration-delegation.js';
import { branchTargetData, localReceiverGuard, listIntegrationTargets, inspectIntegrationTarget, type IntegrationTargetPage } from './integration-targets.js';
import type { RetainedIntegrationPage } from './integration-registry.js';
import { listLocalChecks, inspectLocalCheck, localCheckOutput, localCheckNeedsRecovery, retainedCheckDirectory, type LocalCheckView } from './local-checks.js';
import {
    inspectConfigurationTarget, inspectConfigurationPlanEntry, listConfigurationTargets, listConfigurationPlans,
    type ConfigurationDiscoveryOptions
} from './configuration-discovery.js';
import {
    workAllowance, assertAllowanceExtension, workFamilyUnsettled, inspectWorkFamilyHold, isWorkSettlementUnconfirmed,
    workCleanupUnconfirmed, lineageAllowance, managedStartExecutionHold,
    initializeWorkAllowances, type InitialWorkLimits, type WorkAllowanceSnapshot
} from './work-recovery.js';
import { ordinaryWorkRecovery } from './ordinary-admission-recovery.js';
import { contextWorkRecovery } from './context-admission-recovery.js';
import { changeSourceRecovery, needsChangeSourceReview, recoverChangeSource } from './change-source-recovery.js';
import { protectedProjectReturn } from './change-source-scope.js';
import { contextAdmissionProof } from './context-admission-proof.js';
import { isGoalReviewConversation, pendingOwnerRoot } from './owner-activation.js';
import { Goals } from './goals.js';
import {
    captureWorkModelBaseline, captureConversationOptions, captureConversationMode, captureAssignmentModelBinding,
    captureApplicationModelOperation, subjectRoleModel, type WorkModelBaseline, type ApplicationModelResolver
} from './application-model.js';
import { captureNativeModelSelection, modelConfigurationIdentity } from '../pi/model-identity.js';
import { assertOwnedClaudeApplicationSelection, ownedClaudeAuthorityRoots } from '../pi/claude-host.js';
import { captureSessionPreferences } from '../pi/session-preferences.js';
import { inspectContextStatus } from './context-status.js';
import {
    CompletedResources, resourcePolicy, conversationLifecycle, governedConversationHolds, lifecycleEffectHolds, lifecycleReasons,
    assertConversationExecutable, assertWorkConversation
} from './completed-resources.js';
import { inspectTerminalRoleInput, settlePendingRoleInput } from './terminal-role-input.js';
import { conversationModelChoice, matchesExternalModel, writeConversationModelChoice, validateModelChoice, type ModelChoiceInput } from './model-choice.js';
import { Contributions } from './contributions.js';
import { ProjectProtection, projectProtection, assertRunProtection, scopeProtection } from './protection.js';
import { assertNoPendingActivation, assertNoPendingReset } from '../installation/gate.js';
import { hash } from './change-files.js';
import type { PublicationCredential, RegisterPublicationTarget, DelegatePublication, PrepareOwnerPublication, PublicationDelegationConfig } from './publication-types.js';
import type { NormalHostedIntegrationCredential } from './hostedintegration.js';
import { Effects } from './effects.js';
import { SourceBranchPreviewRuntime } from './source-branch-preview-runtime.js';
import type { EffectsProfile, RegisterLocalTarget, DelegateIntegration, PrepareIntegration } from './effect-types.js';
import { coordination } from './coordination.js';
import { Ordinary, unregisteredAssignmentProject } from './ordinary.js';
import { changedReplyTarget, ownerChangeRoute, validateContextAssignmentLaunch } from './context-coordination.js';
import { isDirectChangeOwner, ownerInstruction } from './owner-change-feedback.js';
import { admitOwnerChange, contextWorkContinuation, contextWorkMetadata, contextBinding, contextBudgetAnchor, validatedContextOrigin } from './context-origin.js';
import { forkConversation, type ForkConversationInput } from './context-producer.js';
import fs from 'node:fs/promises';
import { lstatSync, realpathSync } from 'node:fs';
import { ChangeCore } from './change-core.js';
import type {
    BeginChangeOptions, ChangeOperation, CheckChangeOperation, DriveChangeOptions, StartConversationChangeOptions,
    ResumeConversationChangeOptions, ChangeView, ChangeResultOptions, PlanningFailureView, RoleRequestLimitView, ProviderFailureView
} from './change-types.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Capacity } from './capacity.js';
import { Interactions } from './interaction.js';
import { createScope, reconcileScope, settleRejectedScopeCreate, type ContainerScope } from '../execution/container-scope.js';
import { validateRuntimeProfile, trustedDockerBinary, trustedDockerConfiguration } from '../execution/runtime-profile.js';
import { Store } from './store.js';
import { capture, CaptureTerminationUnconfirmed, validateCaptureProfile, type Manifest } from './capture.js';
import { defaultTransferTimeoutMs, maximumTimerMs, operationalDefaults } from '../app/operational-limits.js';
import { privateDirectory, privateFile, acquireOwner, assertMissingStartupPath, conflictsWithRegistration, inside, type OwnerLease } from './ownership.js';
import {
    ControllerError, ConversationLifecycleHeld, InterruptedInputBindingChanged, ManagedConversationOperationActive, ManagedReviewChanged,
    type ControllerOptions, type Project, type LocalCheckOptions, type ConversationOptions, type InvestigationExecutionOptions,
    type ObservationResult, type WorkView, type CaptureProfile, type RuntimeProfile
} from './types.js';
import { isPageSize, sameJson } from '../shared/values.js';
interface Active {
    ordinaryProducer?: true;
    retainedIntegrationRead?: true;
    sourceSnapshotRun?: { operationId: string; runId: string };
    abort: AbortController;
    scope?: ContainerScope;
    workerStop?: () => Promise<number>;
    done?: Promise<unknown>;
}
interface ManagedConversationOperation {
    token: symbol;
    workId: string | null;
    starting: boolean;
    abort: AbortController;
    done: Promise<ChangeView>;
}
type ApplicationMutationBlocker =
    | { kind: 'managed-operation' | 'lifecycle-operation' | 'governed-operation' }
    | (Pick<ConversationView, 'conversationId' | 'generation' | 'directionRevision' | 'projectId' | 'workId'> & {
        kind: 'conversation';
        next: 'wait' | 'dialog' | 'readiness' | 'inputs' | 'reclaim' | 'role-reclaim';
    });
const id = (value: string) => {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(value))
        throw new ControllerError('INVALID_ID', 'Invalid explicit ID', 'Use letters, digits, dash and underscore');
    return value;
};
const runtimePaths = (profile: RuntimeProfile | undefined) => [profile?.dockerBinary, profile?.dockerConfigDirectory]
    .filter((value): value is string => !!value && path.isAbsolute(value));
export class Controller {
    private recordedResultCache = new Map<string, { revision: string; view: ReturnType<typeof inspectRecordedDelegatedResults> }>();
    private assignmentPreparations = new Set<{ conversationId: string }>();
    private managedOperations = new Map<string, ManagedConversationOperation>();
    private hasManagedSupervisor(workId: string): boolean {
        return [...this.managedOperations.values()].some(operation => operation.workId === workId);
    }
    private assertManagedDispatch(workId: string) {
        if (this.hasManagedSupervisor(workId))
            throw Error('Managed work supervisor active; wait for settlement or cancel the original work');
        if (this.store.one(`SELECT 1 FROM conversation_assignments WHERE work=? AND state='QUEUED'
            AND (json_type(data,'$.reentries[#-1].interruptedRunId') IS NOT NULL OR json_type(data,'$.reentries[#-1].protectionCorrection') IS NOT NULL)`, workId))
            throw Error('The original coordinator already queued recovery for this task. Inspect its assignment before starting another operation.');
    }
    private goalCore?: Goals;
    private get goals(): Goals {
        return this.goalCore ??= new Goals({
            store: this.store, stateRoot: this.state, interactions: this.interactions, assertOpen: () => this.assertOpen(),
            run: input => this.admitConversation(input, 'goal'), reviewer: (run, model) => this.resolveGoalReviewer(run, model),
            evidence: work => this.changes.currentEvidence(work), assertEvidence: value => this.changes.assertCurrentEvidence(value),
            retainedVerification: (work, judge) => this.changes.retainedVerificationJudgment(work, judge),
            verificationEvidence: work => this.changes.inspectVerificationEvidence(work), ownerRootProfile: () => this.effects.ownerRootProfile(),
            prepareDependencyResume: (cid, request) => this.ordinary.prepareGoalContinuation(cid, request),
            deferUntilWaitSettles: (cid, resume) => this.ordinary.deferUntilWaitSettles(cid, resume),
            resumeDependencies: () => this.ordinary.resumeAuthorized()
        },
            this.managementOnly);
    }
    private assertGoalCreationTarget(conversationId: string) {
        this.assertOpen();
        this.assertManagedTarget(conversationId);
        assertConversationExecutable(this.store, conversationId);
        if (this.lifecycleBusy.has(conversationId))
            throw Error('Conversation lifecycle operation active');
    }
    inspectGoalCreation(conversationId: string): { hold: import('./goal-types.js').GoalCreationHold | null } {
        try { this.assertGoalCreationTarget(conversationId); }
        catch (error) {
            if (error instanceof ControllerError && error.code === 'NATIVE_INPUT_RECOVERY_REQUIRED' || error instanceof ManagedConversationOperationActive) {
                const hold = this.goals.creationHold(conversationId);
                if (hold?.kind === 'goal') return { hold };
                return {
                    hold: {
                        kind: error instanceof ManagedConversationOperationActive ? 'conversation'
                            : this.goals.hasPendingInput(conversationId) ? 'inputs' : 'conversation'
                    }
                };
            }
            throw error;
        }
        return { hold: this.goals.creationHold(conversationId) ?? null };
    }
    createGoal(input: Parameters<Goals['create']>[0]) {
        this.assertGoalCreationTarget(input.conversationId);
        return this.goals.create(input);
    }
    inspectGoal(id: string) { this.assertOpen(); return this.goals.inspect(id); }
    inspectGoalStartupGrants(id: string) { this.assertOpen(); return this.goals.startupGrants(id); }
    inspectGoalStart(id: string) {
        this.assertOpen();
        return this.goals.startAdvice(id, this.options.interactionDelegation?.projectIds, !!this.options.runtimeProfile);
    }
    checkGoalStart(input: Parameters<Goals['checkStart']>[0]) {
        this.assertOpen();
        return this.goals.checkStart(input);
    }
    assertGoalGrantEntry(id: string, revision: number) {
        this.assertOpen();
        this.goals.assertGrantEntry(id, revision, this.options.interactionDelegation?.projectIds);
    }
    conversationGoal(cid: string) { this.assertOpen(); this.interactions.inspect(cid); return this.goals.forConversation(cid); }
    listGoals() { this.assertOpen(); return this.goals.list(); }
    pendingGoalInput(id: string) { this.assertOpen(); return this.goals.pendingInputs(id); }
    inspectGoalOwnerInput(conversationId: string) { this.assertOpen(); return this.goals.ownerInputRequest(conversationId); }
    inspectGoalReopen(id: string) {
        this.assertGoalCreationTarget(this.goals.inspect(id).conversationId);
        return this.goals.inspectReopen(id);
    }
    /** Restore only the conversation scope. Reopening and execution remain separate owner actions. */
    async restoreGoalScope(input: { goalId: string; expectedRevision: number; expectedGeneration: number }, validateSource?: () => void) {
        const { goalId, expectedRevision, expectedGeneration } = input;
        const { conversationId, projectId } = this.inspectGoal(goalId);
        const validate = () => {
            validateSource?.();
            const goal = this.goals.forConversation(conversationId);
            if (goal?.goalId !== goalId || goal.revision !== expectedRevision || goal.projectId !== projectId)
                throw Error('Goal changed before scope restoration');
            const status = this.goals.inspectReopen(goalId);
            if (!status.restoreScope || status.restoreScope.projectId !== projectId)
                throw Error(status.hold ?? 'The original goal scope is already selected');
        };
        return this.changeScope({ conversationId, projectId, expectedGeneration }, validate);
    }
    reopenGoal(input: Parameters<Goals['reopen']>[0]) {
        this.assertGoalCreationTarget(this.goals.inspect(input.goalId).conversationId);
        return this.goals.reopen(input);
    }
    reviseGoal(input: Parameters<Goals['revise']>[0]) { return this.goals.revise(input); }
    extendGoal(input: Parameters<Goals['extend']>[0]) { return this.goals.extend(input); }
    pauseGoal(input: Parameters<Goals['stop']>[0]) { return this.goals.stop(input); }
    skipGoalRetry(input: Parameters<Goals['skipRetry']>[0], validate?: () => void) { return this.goals.skipRetry(input, validate); }
    unregisteredDelegationProject() {
        this.assertOpen();
        return unregisteredAssignmentProject(this.store, this.options.interactionDelegation?.projectIds);
    }
    startGoal(input: Parameters<Goals['start']>[0]) {
        this.assertExecutionAdmission();
        const missing = this.unregisteredDelegationProject();
        if (missing !== undefined)
            throw new ControllerError('MISSING_PROJECT', 'Delegated project is not registered: ' + missing,
                'Register the project or correct the project list before starting the goal');
        return this.goals.start(input);
    }
    waitGoal(id: string) { return this.goals.wait(id); }
    interruptGoal(id: string) { return this.goals.interrupt(id); }
    subscribeGoals(fn: () => void) { return this.goals.subscribe(fn); }
    private async resolveGoalReviewer(runId: string, fallback: import('../pi/session.js').PiModelSelection) {
        this.assertOpen();
        this.assertExecutionAdmission();
        const run = this.store.one('SELECT * FROM runs WHERE id=?', runId);
        if (!run || run.phase !== 'SETTLED')
            throw Error('Exact settled author subject required');
        const work = this.work(run.work), subject = subjectRoleModel(this.store, work.id), before = hash([work.epoch, work.generation, subject]);
        if (subject.ordinary?.sourceRunId !== runId)
            throw Error('Goal author model baseline changed');
        const model = subject.baseline
            ? await this.applicationModelResolver?.resolveRole({
                workId: work.id, epoch: work.epoch, generation: work.generation, role: 'reviewer',
                baseline: subject.baseline, ...(fallback.sessionPreferences
                    ? { sessionPreferences: captureSessionPreferences(fallback.sessionPreferences)! }
                    : {})
            })
            : captureNativeModelSelection(fallback);
        if (!model)
            throw Error('Original application reviewer resolver unavailable');
        this.assertOpen();
        const now = this.work(work.id);
        if (hash([now.epoch, now.generation, subjectRoleModel(this.store, work.id)]) !== before)
            throw Error('Goal author/source changed during reviewer model resolution');
        if (subject.explicit && (model.provider !== subject.explicit.provider || model.modelId !== subject.explicit.modelId))
            throw Error('Explicit goal reviewer route differs from originating subject');
        if (subject.baseline)
            this.assertApplicationModelSource(model);
        return model;
    }
    private applicationModelResolver?: Readonly<ApplicationModelResolver>;
    getWorkApplicationModelBaseline(workId: string): WorkModelBaseline | undefined {
        this.assertOpen();
        return subjectRoleModel(this.store, workId).baseline;
    }
    getWorkProjectId(workId: string): string | null {
        this.assertOpen();
        return this.work(workId, 'project').project;
    }
    installApplicationModelResolver(resolver: ApplicationModelResolver, options: {
        resumeAuthorized?: boolean;
    } = {}): void {
        this.assertOpen();
        this.assertExecutionAdmission();
        if (this.applicationModelResolver || this.active.size)
            throw Error('APPLICATION_MODEL_UNAVAILABLE: install the application resolver once before execution');
        if (!resolver || typeof resolver.resolveRole !== 'function' || typeof resolver.resolveConversation !== 'function')
            throw Error('APPLICATION_MODEL_UNAVAILABLE: invalid resolver');
        if (Object.hasOwn(resolver, 'resolveBaseline') && typeof resolver.resolveBaseline !== 'function')
            throw Error('APPLICATION_MODEL_UNAVAILABLE: invalid baseline resolver');
        this.applicationModelResolver = Object.freeze({
            resolveRole: resolver.resolveRole.bind(resolver), resolveConversation: resolver.resolveConversation.bind(resolver),
            ...(typeof resolver.resolveBaseline === 'function' ? { resolveBaseline: resolver.resolveBaseline.bind(resolver) } : {})
        });
        if (options.resumeAuthorized !== false)
            this.ordinary.resumeAuthorized();
    }
    private contextInputs = new Map<Promise<unknown>, string | undefined>();
    private contextAbort = new AbortController();
    private trackContextInput<T>(task: Promise<T>, target?: string): Promise<T> {
        this.contextInputs.set(task, target);
        void task.then(() => this.contextInputs.delete(task), () => this.contextInputs.delete(task));
        return task;
    }
    completeConversationFiles(input: {
        conversationId: string;
        expectedGeneration: number;
        draftRevision: number;
        prefix: string;
    }, signal?: AbortSignal) {
        const task = (async () => {
            input = structuredClone(input);
            this.assertOpen();
            const before = this.interactions.inspect(input.conversationId);
            if (before.deleted || before.archived || before.generation !== input.expectedGeneration ||
                before.draft.revision !== input.draftRevision || !before.projectId)
                throw new Error('Select a registered project with an unchanged draft for file completion');
            const project = this.store.one('SELECT root FROM projects WHERE id=?', before.projectId);
            const combined = signal ? AbortSignal.any([signal, this.contextAbort.signal]) : this.contextAbort.signal;
            const directory = requireProjectDirectory(project.root);
            const { listContextPaths } = await import('./input-context.js');
            const result = await listContextPaths({ root: project.root, privateRoot: this.options.installationHome, directory }, input.prefix, combined);
            this.assertOpen();
            const now = this.interactions.inspect(input.conversationId);
            if (combined.aborted || now.deleted || now.archived || now.generation !== before.generation || now.projectId !== before.projectId ||
                now.draft.revision !== before.draft.revision ||
                this.store.one('SELECT root FROM projects WHERE id=?', now.projectId)?.root !== project.root)
                throw new Error('File completion target changed; retry for the current draft');
            requireProjectDirectory(project.root, directory);
            return result;
        })();
        return this.trackContextInput(task);
    }
    /** Fresh owner sends use the same inherited context proof as execution admission. */
    assertConversationRequestContext(conversationId: string) {
        this.assertOpen();
        const view = this.interactions.inspect(conversationId);
        if (view.role || !['IDLE', 'WAITING'].includes(view.state) || this.hasActiveConversationProducer(conversationId)) return;
        const checkPredecessor = (id: string) => {
            if (needsChangeSourceReview(this.store, id))
                throw new ControllerError('CHANGE_SOURCE_RECOVERY_REQUIRED', 'Project protection changed the original conversation link',
                    'Review the original conversation in /work ' + id + ' before sending', id);
        };
        validatedContextOrigin(this.store, conversationId);
        if (!view.workId) return;
        const work = this.store.one(`SELECT project,predecessor,json_extract(data,'$.kind') AS kind FROM works WHERE id=?`, view.workId);
        if (work?.kind === 'governed-change') checkPredecessor(view.workId);
        if (work?.kind !== 'ordinary-conversation') return;
        try {
            // A project selection keeps the previous cursor. Admission will
            // read it even when the next request belongs to another project.
            contextWorkContinuation(this.store, view.workId);
        } catch (error) {
            const target = changedReplyTarget(this.store, conversationId, view.projectId, view.workId);
            const historical = work.project !== view.projectId && work.predecessor;
            const change = target?.workId ?? historical;
            if (!change) throw error;
            if (target?.kind !== 'change-feedback') {
                checkPredecessor(change);
                if (!historical || !view.projectId || !isDirectChangeOwner(this.store, change, conversationId, view.projectId) ||
                    ownerChangeRoute(this.store, conversationId, view.projectId).workId !== change) throw error;
            }
            throw new ControllerError('MANAGED_REPLY_CHANGED', 'This reply belongs to an earlier version of the change',
                'Open /change inspect ' + change + ' or start a separate conversation with /new project', change);
        }
    }
    inspectChangeFeedbackTarget(conversationId: string) {
        this.assertOpen();
        const view = this.interactions.inspect(conversationId);
        if (view.state !== 'IDLE' || view.role || view.archived || view.deleted || this.managedOperations.has(conversationId) ||
            this.hasActiveConversationProducer(conversationId) ||
            this.store.one("SELECT id FROM goals WHERE conversation=? AND state NOT IN ('COMPLETED','CANCELLED')", conversationId) ||
            this.inspectConversationInputStatus(conversationId)) return;
        const target = changedReplyTarget(this.store, conversationId, view.projectId, view.workId);
        if (target?.kind !== 'change-feedback' || !changedReplyReady(this.store, target, id => this.inputWorkBusy(id))) return;
        return { ...target, directionRevision: view.directionRevision, generation: view.generation, draftRevision: view.draft.revision };
    }
    /** Trusted host entry. Agent coordination continues to use literal queue(). */
    queueConversationInputWithContext(options: import('./interaction-types.js').InputOptions, signal?: AbortSignal,
        intent: 'retain' | 'dispatch' | NonNullable<ReturnType<Controller['inspectChangeFeedbackTarget']>> = 'retain', acknowledgeDraft = false,
        expectedGoalAnswer?: import('./goal-types.js').GoalOwnerInputRequest) {
        options = structuredClone(options);
        const feedback = typeof intent === 'object' ? structuredClone(intent) : undefined;
        expectedGoalAnswer = expectedGoalAnswer && structuredClone(expectedGoalAnswer);
        this.assertOpen();
        this.assertTarget(options.conversationId);
        this.interactions.assertInputReady(options.conversationId);
        const before = this.interactions.inspect(options.conversationId), project = before.projectId
            ? this.store.one('SELECT root FROM projects WHERE id=?', before.projectId)
            : null;
        if (acknowledgeDraft && options.draftRevision === undefined)
            throw Error('Draft acknowledgement requires the exact editor revision');
        const roleRun = before.role
            ? JSON.stringify({ runId: JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', before.conversationId).data).runId })
            : null;
        const combined = signal ? AbortSignal.any([signal, this.contextAbort.signal]) : this.contextAbort.signal;
        if (before.archived || before.deleted || before.generation !== options.expectedGeneration ||
            options.draftRevision !== undefined && (before.draft.revision !== options.draftRevision || before.draft.text !== options.text))
            throw new Error('Input target or exact draft changed before file capture');
        const checkRequestContext = () => {
            if (feedback && (!acknowledgeDraft || options.mode !== 'idle' ||
                !isDeepStrictEqual(this.inspectChangeFeedbackTarget(options.conversationId), feedback)))
                throw Error('The original feedback target changed. Review the change again.');
            if (expectedGoalAnswer) {
                let question: ReturnType<Controller['inspectGoalOwnerInput']>;
                try { question = this.inspectGoalOwnerInput(options.conversationId); }
                catch (error) { if (!(error instanceof ControllerError) || error.code !== 'GOAL_OWNER_INPUT_UNAVAILABLE') throw error; }
                // A shell answer supplies its own text. Only the composer may bind and clear a draft.
                if (options.conversationId !== expectedGoalAnswer.conversationId || options.mode !== 'idle' || intent !== 'retain' ||
                    acknowledgeDraft !== (options.draftRevision !== undefined) || !isDeepStrictEqual(question, expectedGoalAnswer))
                    throw new ControllerError('GOAL_OWNER_INPUT_CHANGED', acknowledgeDraft ?
                        'The goal question changed; your answer remains in the editor' : 'The goal question changed before your answer was saved',
                        'Review the current goal before submitting this answer');
            }
            if (intent === 'dispatch' && options.mode === 'idle')
                this.assertConversationRequestContext(options.conversationId);
        };
        checkRequestContext();
        const task = (async () => {
            if (combined.aborted) throw new Error('File context cancelled before admission');
            const directory = project ? requireProjectDirectory(project.root) : undefined;
            const { captureInputContext } = await import('./input-context.js');
            const receipt = await captureInputContext({
                options, projectId: before.projectId, stateRoot: this.state,
                ...(directory ? { scope: { root: directory.root, privateRoot: this.options.installationHome, directory } } : {}),
                signal: combined
            });
            let clearedDraft: import('./interaction-types.js').DraftReceipt | undefined;
            return this.interactions.queue(options, undefined, () => {
                if (combined.aborted)
                    throw new Error('File context cancelled before admission');
                this.assertOpen();
                this.assertTarget(before.conversationId);
                const now = this.interactions.inspect(before.conversationId), root = now.projectId
                    ? this.store.one('SELECT root FROM projects WHERE id=?', now.projectId)?.root
                    : null;
                if (now.projectId !== before.projectId || root !== (project?.root ?? null) || now.generation !== before.generation ||
                    now.role !== before.role || now.workId !== before.workId &&
                    (assignedChangeId(this.store, before.conversationId, before.workId) || assignedChangeId(this.store, now.conversationId, now.workId)) ||
                    before.role && (now.workId !== before.workId ||
                        JSON.stringify({
                            runId: JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?',
                                before.conversationId).data).runId
                        }) !== roleRun) ||
                    now.deleted || now.archived ||
                    options.draftRevision !== undefined && (now.draft.revision !== before.draft.revision || now.draft.text !== options.text))
                    throw new Error('Input target or exact draft changed during file capture');
                checkRequestContext();
                if (directory) requireProjectDirectory(directory.root, directory);
                if (acknowledgeDraft) {
                    try {
                        clearedDraft = this.interactions.draft({ conversationId: before.conversationId, expectedRevision: before.draft.revision, text: '' });
                    } catch (error) {
                        throw new ControllerError('DRAFT_ACKNOWLEDGEMENT_UNAVAILABLE', 'Request kept in the editor · storage write failed',
                            'Restore application storage, then submit the draft again.\n' + String(error));
                    }
                }
            }, receipt, queued => {
                if (feedback) {
                    // Retain the direction and withdraw delivery atomically with
                    // draft acknowledgement. No ordinary run owns this input.
                    const [current, other] = this.inspectConversationInputs(queued.conversationId);
                    if (other || current?.inputId !== queued.inputId || current.workId !== feedback.replyWorkId ||
                        !current.withdrawEligible || current.retryEligible || current.ownerDelivery !== 'feedback' || current.legacyHistory)
                        throw Error('The original feedback target changed. Review the change again.');
                    try { this.recordInputRecovery(queued.conversationId, current, 'withdraw'); }
                    catch (error) {
                        throw new ControllerError('DRAFT_ACKNOWLEDGEMENT_UNAVAILABLE', 'Feedback could not be saved. Your draft is still in the editor.',
                            'Check application storage and review the original change again.\n' + String(error), feedback.workId);
                    }
                    queued.state = 'CONFLICTED';
                }
                if (clearedDraft)
                    queued.acknowledgedDraft = clearedDraft;
            }).then(value => {
                try {
                    this.completed.touch(before.conversationId);
                } catch (error) {
                    throw this.interactions.acceptedInputFailure(value, error, 'bookkeeping');
                }
                return value;
            });
        })().catch(error => {
            if (!(error instanceof ControllerError) && typeof error?.code === 'string')
                throw new Error('File context unavailable; check project files and private input storage (' + String(error.code).replace(/[^A-Z0-9_]/gu, '') + ')');
            throw error;
        });
        return this.trackContextInput(task, before.conversationId);
    }
    getConversationModelChoice(conversationId: string) {
        this.assertOpen();
        this.interactions.inspect(conversationId);
        return conversationModelChoice(this.store, conversationId);
    }
    forkConversation(input: ForkConversationInput) {
        return forkConversation({
            store: this.store, interactions: this.interactions, completed: this.completed, options: this.options, state: this.state,
            assertOpen: () => this.assertOpen(), assertTarget: cid => this.assertTarget(cid),
            busy: cid => {
                const view = this.interactions.inspect(cid);
                return !!this.ordinaryCore?.isBusy(cid) || !!view.workId && this.active.has(view.workId);
            },
            reserve: cid => this.lifecycleBusy.add(cid), release: cid => this.releaseLifecycle(cid)
        }, input);
    }
    private releaseLifecycle(cid: string) {
        this.lifecycleBusy.delete(cid);
        this.completed.changed();
        if (!this.interactionQuiesced && !this.closing)
            this.ordinaryCore?.resumeAuthorized();
    }
    async setConversationModelChoice(input: {
        conversationId: string;
        expectedGeneration: number;
        expectedRevision: number;
        choice: ModelChoiceInput;
    }, assertCurrent?: () => unknown) {
        const guard = () => {
            if (assertCurrent && assertCurrent() !== undefined)
                throw Error('Synchronous model selection validation required');
        };
        guard();
        input = structuredClone(input);
        input.choice = validateModelChoice(input.choice);
        this.assertOpen();
        const cid = input.conversationId;
        this.assertTarget(cid);
        const retained = input.choice.kind === 'managed' ? this.initialModelInputs(this.interactions.inspect(cid)) : undefined;
        const verifyTarget = () => this.lifecycleSnapshot(cid, input.expectedGeneration, retained);
        verifyTarget();
        if (this.getConversationModelChoice(cid).revision !== input.expectedRevision)
            throw new Error('Stale conversation model revision');
        this.lifecycleBusy.add(cid);
        try {
            const desired = input.choice;
            let bridgeSelection: import('../pi/session.js').PiModelSelection | undefined;
            if (desired.kind === 'managed' && desired.provider === 'claude-bridge') {
                if (!this.modelResource)
                    throw Error('Bridge choice requires saved application startup setup and restart');
                bridgeSelection = await this.modelResource.selectModel(desired.modelId, desired.thinkingLevel);
                this.assertApplicationModelSource(bridgeSelection, desired);
                verifyTarget();
            }
            guard();
            await this.completed.reclaim(cid, true);
            this.assertOpen();
            return this.store.tx(() => {
                guard();
                verifyTarget();
                if (bridgeSelection && desired.kind === 'managed')
                    this.assertApplicationModelSource(bridgeSelection, desired);
                return writeConversationModelChoice(this.store, cid, input.choice, input.expectedRevision);
            });
        }
        finally {
            this.releaseLifecycle(cid);
        }
    }
    private applicationMutation = false;
    private assertNoApplicationMutation(): void {
        if (this.applicationMutation)
            throw new Error('Account/model configuration change is settling; retry execution or input after it finishes');
    }
    private assertExecutionAdmission(): void {
        if (this.managementOnly)
            throw new Error('MANAGEMENT_ONLY: close and reopen normally before execution or input');
        this.assertNoApplicationMutation();
    }
    beginApplicationMutation(): () => void {
        this.assertOpen();
        this.assertNoApplicationMutation();
        this.assertApplicationMutationAllowed();
        this.applicationMutation = true;
        let released = false;
        return () => {
            if (!released) {
                released = true;
                this.applicationMutation = false;
            }
        };
    }
    private applicationResources = new Set<{
        close(): Promise<void>;
    }>();
    /** Trusted app resources settle before this home's writer is released. */
    adoptApplicationResource(resource: {
        close(): Promise<void>;
    }): void {
        this.assertOpen();
        this.applicationResources.add(resource);
    }
    private async closeApplicationResources(): Promise<void> {
        const results = await Promise.allSettled([...this.applicationResources].map(resource => Promise.resolve().then(() => resource.close())));
        const errors = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected').map(result => result.reason);
        if (errors.length === 1)
            throw errors[0];
        if (errors.length)
            throw new AggregateError(errors, 'Application resource cleanup unavailable: ' + errors.map(error => error instanceof Error
                ? error.message + ('recovery' in error ? ' · ' + String(error.recovery) : '')
                : String(error)).join('; '));
    }
    private modelResource: import('../pi/claude-host.js').OwnedClaudeHost | undefined;
    async adoptModelResource(resource: import('../pi/claude-host.js').OwnedClaudeHost): Promise<void> {
        this.assertOpen();
        const { claimOwnedClaudeHost } = await import('../pi/claude-host.js');
        this.assertOpen();
        if (this.modelResource && this.modelResource !== resource)
            throw new Error('Controller already owns a different model resource');
        for (const project of this.listProjects())
            this.assertStartupRootDisjoint(project.sourceRoot, resource);
        claimOwnedClaudeHost(resource, this);
        this.modelResource = resource;
    }
    private retainedRuntimePaths(): string[] {
        const retained = this.store.all(`SELECT data FROM runs
            WHERE phase NOT IN ('SETTLED','INTERRUPTED')
            OR (json_extract(data,'$.cleanup') IS NOT NULL
                AND json_extract(data,'$.cleanup') NOT IN ('removed','not-allocated','unbound','confirmed'))
            OR EXISTS (SELECT 1 FROM capacity_leases WHERE run=runs.id
                AND state IN ('QUEUED','ADMITTED','SETTLING','QUARANTINED'))`);
        return retained.flatMap(run => {
            const data = JSON.parse(run.data);
            const legacyContainer = ['ordinary-conversation', 'command-observation', 'investigation', 'governed-change', 'governed-role',
                'governed-check'].includes(data.kind);
            return runtimePaths(data.runtimeProfile ?? data.profile ?? (legacyContainer ? this.initialRuntimeProfile : undefined));
        });
    }
    private assertStartupRootDisjoint(root: string, bridge = this.modelResource, saved: readonly string[] = [],
        retained = this.retainedRuntimePaths()): void {
        const roots = [...saved, ...(bridge ? ownedClaudeAuthorityRoots(bridge) : []), ...runtimePaths(this.options.runtimeProfile), ...retained];
        const disjoint = (file: string) => {
            if (inside(root, file) || inside(file, root)) throw Error('Project inputs must be disjoint from active startup authority paths');
        };
        for (const file of new Set(roots)) {
            disjoint(file);
            // A retained route can have moved since its run was admitted.
            try {
                disjoint(realpathSync.native(file));
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
                assertMissingStartupPath(file, root);
            }
        }
    }
    /** Application-only explicit runtime replacement. Admitted runs retain their own profile. */
    applyRuntimeProfile(input: RuntimeProfile, commit?: (validated: RuntimeProfile) => void): Promise<void> {
        this.assertOpen();
        this.assertExecutionAdmission();
        const previous = this.options.runtimeProfile;
        const captured = structuredClone(input);
        const roots = () => this.listProjects().map(project => project.sourceRoot).sort();
        const originalRoots = JSON.stringify(roots());
        const task = (async () => {
            const profile = await validateRuntimeProfile({
                ...captured, uid: captured.uid ?? process.getuid?.() ?? 1000, gid: captured.gid ??
                    process.getgid?.() ?? 1000
            });
            this.assertExecutionAdmission();
            if (this.options.runtimeProfile !== previous || JSON.stringify(roots()) !== originalRoots)
                throw Error('Runtime or registered projects changed during runtime review');
            if (this.modelResource && !profile.dockerConfigDirectory)
                throw Error('Bridge plus execution requires explicit dockerConfigDirectory');
            const protectedRoots = [...roots(), ...['state', 'artifacts', 'inputs', 'control'].map(name => path.join(this.options.installationHome, name))];
            if ([profile.dockerBinary, profile.dockerConfigDirectory].some(file => file && protectedRoots.some(root => inside(root, file) || inside(file, root))))
                throw Error('Runtime authority paths must be disjoint from registered projects and execution state');
            // No await between the guarded durable save and the effective pointer change.
            if (commit && commit(profile) !== undefined)
                throw Error('Runtime commit must be synchronous and return undefined');
            this.options.runtimeProfile = profile;
        })();
        return this.trackContextInput(task);
    }
    private recordedRuntime(data: Record<string, any>): RuntimeProfile | undefined {
        // Legacy records without a snapshot use only the original startup route.
        // A live replacement cannot redirect their cleanup to the new environment.
        return data.runtimeProfile ?? data.profile ?? this.initialRuntimeProfile;
    }
    private lifecycleBusy = new Set<string>();
    private humanViewed = new Set<string>();
    private completedCore: CompletedResources | undefined;
    private get completed() {
        return this.completedCore ??= new CompletedResources(this.store, this.options.completedResources, cid => this.humanViewed.has(cid) ||
            this.lifecycleBusy.has(cid) || !!this.ordinaryCore?.isBusy(cid) || !!this.interactions.getHandle(cid) ||
            this.interactions.inspect(cid).state !== 'IDLE' || lifecycleReasons(this.store, cid).length > 0);
    }
    private assertOperationTarget(id: string) {
        const row = this.store.one('SELECT work,data FROM effect_operations WHERE id=?', id);
        if (!row)
            return;
        this.assertWorkTarget(row.work);
        const d = JSON.parse(row.data);
        for (const cid of [d.origin?.identity?.conversationId, d.ownerRoot?.conversationId])
            if (cid)
                this.assertTarget(cid);
    }
    private assertTarget(cid: string, allowNativeInputRecovery = false, managedWork?: string, ownerToken?: symbol) {
        this.assertExecutionAdmission();
        assertConversationExecutable(this.store, cid, false, allowNativeInputRecovery);
        this.assertManagedTarget(cid, managedWork, ownerToken);
        if (this.lifecycleBusy.has(cid))
            throw Error('Conversation lifecycle operation active');
    }
    private assertManagedTarget(cid: string, managedWork?: string, ownerToken?: symbol) {
        const operation = this.managedOperations.get(cid);
        if (operation && !(ownerToken && operation.token === ownerToken) && !(managedWork && operation.workId === managedWork)) {
            const token = operation.token;
            throw new ManagedConversationOperationActive(operation.workId ?? undefined, () => this.managedOperations.get(cid)?.token === token);
        }
    }
    private assertWorkTarget(work: string) {
        this.assertExecutionAdmission();
        this.assertWorkLifecycle(work);
    }
    private assertWorkLifecycle(work: string) {
        assertWorkConversation(this.store, work);
        const row = this.store.one('SELECT data FROM works WHERE id=?', work), cid = row ? JSON.parse(row.data).conversation : null;
        if (cid) {
            this.assertManagedTarget(cid, work);
            if (this.lifecycleBusy.has(cid))
                throw Error('Conversation lifecycle operation active');
        }
        for (const held of this.lifecycleBusy)
            if (this.store.one('SELECT work FROM conversation_state WHERE conversation=?', held)?.work === work)
                throw new Error('Conversation lifecycle operation active for retained work');
    }
    hasActiveConversationProducer(cid: string): boolean {
        this.assertOpen();
        return !!this.ordinaryCore?.isBusy(cid) || !!this.interactions.getHandle(cid);
    }
    private lifecycleSnapshot(cid: string, generation: number, retainedForInitialModel?: readonly string[], returning?: string) {
        const v = this.interactions.inspect(cid);
        if (v.generation !== generation)
            throw Error('Stale lifecycle generation');
        if (this.hasActiveConversationProducer(cid)) {
            const identity = this.interactions.getHandle(cid)?.identity;
            const runId = identity?.runId ?? inspectConversationProgress(this.store, cid)?.runId;
            throw new ControllerError('CONVERSATION_PRODUCER_ACTIVE', 'Conversation producer active',
                'Wait for the original response to settle before retrying this operation',
                runId ? identity?.workId ?? v.workId ?? undefined : undefined, runId);
        }
        const state = this.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid);
        if (v.workId && !JSON.parse(state.data).role && this.active.has(v.workId))
            throw Error('Owning work operation active');
        const { reasons, effect } = conversationLifecycle(this.store, cid, 'resources');
        const exactRetained = retainedForInitialModel && isDeepStrictEqual(retainedForInitialModel, this.initialModelInputs(v));
        if (reasons.some(reason => reason !== returning && (!exactRetained || !reason.startsWith('input:'))))
            throw new ConversationLifecycleHeld(reasons, effect);
        if (retainedForInitialModel && !exactRetained)
            throw Error('Retained requests changed during first model selection; reopen /model');
        return v;
    }
    matchesProjectEffectHold(cid: string, generation: number, expected: NonNullable<ConversationLifecycleHeld['effect']>): boolean {
        this.assertOpen();
        const view = this.interactions.inspect(cid);
        if (view.generation !== generation || view.archived || view.deleted) return false;
        const [effect, another] = [...lifecycleEffectHolds(this.store, cid)];
        return !another && !!effect?.phase && effect.operationId === expected.operationId && effect.workId === expected.workId &&
            effect.targetId === expected.targetId && effect.grantId === expected.grantId && effect.phase === expected.phase;
    }
    private async lifecycleAction(input: {
        conversationId: string;
        expectedGeneration: number;
    }, kind: 'reclaim' | 'archive' | 'restore' | 'delete', validate?: () => void, returning?: string) {
        this.assertOpen();
        const cid = input.conversationId;
        this.assertManagedTarget(cid);
        if (kind !== 'reclaim' && kind !== 'restore' &&
            this.store.one("SELECT id FROM goals WHERE conversation=? AND state NOT IN ('COMPLETED','CANCELLED')", cid))
            throw Error('Finish or cancel the goal before archiving/deleting its conversation');
        if (this.lifecycleBusy.has(cid))
            throw Error('Lifecycle operation already active');
        assertConversationExecutable(this.store, cid, true);
        this.store.tx(() => {
            if (kind === 'reclaim') {
                reconcileCompletedAssignmentResults(this.store, cid);
                this.interactions.reconcileTerminalRoleInput(cid, input.expectedGeneration);
            }
            this.lifecycleSnapshot(cid, input.expectedGeneration, undefined, returning);
            validate?.();
        });
        this.lifecycleBusy.add(cid);
        try {
            const resource = await this.completed.reclaim(cid, true);
            this.assertOpen();
            this.lifecycleSnapshot(cid, input.expectedGeneration, undefined, returning);
            if (kind === 'restore')
                validate?.();
            if (kind !== 'reclaim' && kind !== 'restore' &&
                this.store.one("SELECT id FROM goals WHERE conversation=? AND state NOT IN ('COMPLETED','CANCELLED')", cid))
                throw Error('Goal changed during conversation lifecycle action');
            return kind === 'reclaim' ? resource : this.interactions.lifecycleCommit(cid, input.expectedGeneration, kind);
        }
        finally {
            this.releaseLifecycle(cid);
        }
    }
    reclaimConversationResource(input: {
        conversationId: string;
        expectedGeneration: number;
    }) { return this.lifecycleAction(input, 'reclaim'); }
    restoreConversation(input: {
        conversationId: string;
        expectedGeneration: number;
    }, validate?: () => void) { return this.lifecycleAction(input, 'restore', validate); }
    deleteConversation(input: {
        conversationId: string;
        expectedGeneration: number;
    }) { return this.lifecycleAction(input, 'delete'); }
    private active = new Map<string, Active>();
    private closed = false;
    private closing: Promise<void> | undefined;
    private readonly initialRuntimeProfile: RuntimeProfile | undefined;
    constructor(readonly options: ControllerOptions, private store: Store, private releaseOwner: OwnerLease, private readonly managementOnly = false) {
        this.initialRuntimeProfile = options.runtimeProfile ? Object.freeze({ ...options.runtimeProfile }) : undefined;
        if (!managementOnly)
            this.goals.recoverInterrupted();
    }
    private contributionsCore: Contributions | undefined;
    private get contributions() { return this.contributionsCore ??= new Contributions(this.store, () => this.assertOpen()); }
    configureContributionReader(options: import('../platform/github-contributions.js').ContributionReadOptions) { return this.contributions.configure(options); }
    trackRepositoryResource(input: import('../platform/github-contributions.js').ContributionResource, signal?: AbortSignal) { return this.contributions.track(input, signal); }
    setResourceSummaryParent(input: {
        childId: string;
        parentId: string | null;
        expectedRevision: number;
    }, signal?: AbortSignal) { return this.contributions.setParent(input, signal); }
    refreshContributions(input: {
        resourceIds?: readonly string[];
        signal?: AbortSignal;
    } = {}) { return this.contributions.refresh(input); }
    listTrackedResources(context?: import('./contribution-registration.js').ContributionContext) { return this.contributions.list(context); }
    inspectContributions(input: {
        resourceId: string;
    }) { return this.contributions.inspect(input.resourceId); }
    inspectCurrentContributionSummary(resourceId: string) { return this.contributions.currentPublicationSummary(resourceId); }
    prepareContributionSummary(input: {
        resourceId: string;
        expectedRevision?: number;
    }) { return this.contributions.prepare(input); }
    startContributionRefresh() { return this.contributions.startRefresh(); }
    private get state() {
        return path.join(this.options.installationHome, 'state');
    }
    private assertOpen() {
        if (this.closed || this.closing)
            throw new ControllerError('CONTROLLER_CLOSING', 'Controller closed or closing', 'Wait for close then reopen retained state');
    }
    /** Trusted application composition shares this controller's held home owner.
     * Not exposed as a project/agent tool. Recheck on every management operation. */
    applicationHome(): string {
        this.assertOpen();
        return this.options.installationHome;
    }
    applicationModelResource(): import('../pi/claude-host.js').OwnedClaudeHost | undefined {
        this.applicationHome();
        return this.modelResource;
    }
    assertApplicationModelSource(model: import('../pi/session.js').PiModelSelection, desired?: Extract<ModelChoiceInput, {
        kind: 'managed';
    }>): void {
        this.applicationHome();
        let thinking: import('@earendil-works/pi-ai').ModelThinkingLevel;
        if (model.managed && model.managed.home === this.options.installationHome)
            thinking = model.managed.thinkingLevel;
        else if (model.bridge && model.bridge === this.modelResource)
            thinking = assertOwnedClaudeApplicationSelection(model, this).bridgeThinkingLevel!;
        else
            throw Error('APPLICATION_MODEL_UNAVAILABLE: incompatible application source; configure the selected account or restart with saved bridge setup');
        if (desired && (model.provider !== desired.provider || model.modelId !== desired.modelId || thinking !== desired.thinkingLevel))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: admitted source differs from the desired model or thinking');
    }
    inspectApplicationMutationBlocker(): ApplicationMutationBlocker | undefined {
        this.assertOpen();
        // Legacy runs do not retain a provider-source dependency. Until every
        // such run is attributable, refuse all account/config mutation while
        // any producer or retained queued/waiting obligation could use it.
        if (this.managedOperations.size)
            return { kind: 'managed-operation' };
        if (this.lifecycleBusy.size)
            return { kind: 'lifecycle-operation' };
        for (const view of this.interactions.list()) {
            if (view.deleted || view.archived) continue;
            const { conversationId, generation, directionRevision, projectId, workId, state } = view;
            const owner = { kind: 'conversation' as const, conversationId, generation, directionRevision, projectId, workId };
            const busy = this.interactions.getHandle(conversationId) || this.ordinaryCore?.isBusy(conversationId);
            const retained = this.completedCore?.inspect(conversationId).state ?? 'absent';
            if (view.inputNeeded)
                return { ...owner, next: this.interactions.hasLiveInputTarget(conversationId) ? 'dialog' : 'readiness' };
            if (retained === 'closing' || state === 'RUNNING')
                return { ...owner, next: 'wait' };
            const { reasons } = conversationLifecycle(this.store, conversationId, 'resources');
            if (state === 'IDLE' && !busy && retained === 'absent' && !reasons.length)
                continue;
            if (state === 'IDLE' && !busy && retained === 'retained' && !reasons.length)
                return { ...owner, next: 'reclaim' };
            if (!busy && view.role && reasons.length === 1) {
                const roleInput = inspectTerminalRoleInput(this.store, conversationId, generation);
                if (roleInput && reasons[0] === `input:${roleInput.receipt.inputId}:INITIAL_RESERVED`)
                    return { ...owner, next: 'role-reclaim' };
            }
            const reviewInputs = reasons.includes('native input reconciliation required') ||
                !view.role && reasons.some(reason => reason.startsWith('input:'));
            return { ...owner, next: reviewInputs ? 'inputs' : 'readiness' };
        }
        if (this.active.size)
            return { kind: 'governed-operation' };
    }
    assertApplicationMutationAllowed(): void {
        const blocker = this.inspectApplicationMutationBlocker();
        if (!blocker) return;
        const refuse = (message: string): never => {
            throw new ControllerError('APPLICATION_MUTATION_HELD', message, 'Review the original conversation or operation holding account configuration');
        };
        if (blocker.kind === 'managed-operation')
            refuse('Settle managed conversation operations before account/model configuration changes');
        if (blocker.kind === 'lifecycle-operation')
            refuse('Settle conversation lifecycle/model changes before account configuration changes');
        const next = blocker.kind === 'conversation' ? `conversation ${blocker.conversationId}. ` +
            (blocker.next === 'reclaim' || blocker.next === 'role-reclaim' ? `Use conversation reclaim --conversation ${blocker.conversationId} --generation ${blocker.generation}, then retry`
                : 'Open its readiness or retained requests to review the hold') : 'a governed operation is active; wait for settlement';
        refuse('Settle active, queued or retained conversation obligations before account/model configuration changes; ' + next);
    }
    private work(workId: string, fields: 'all' | 'project' = 'all') {
        const work = this.store.one(fields === 'project' ? 'SELECT project FROM works WHERE id=?' : 'SELECT * FROM works WHERE id=?', workId);
        if (!work)
            throw new ControllerError('MISSING_WORK', 'Unknown work ID', 'Inspect the retained work checkpoint');
        return work;
    }
    private continuationWork(workId: string, projectId: string, kind: string) {
        this.assertWorkTarget(workId);
        const work = this.work(workId);
        if (JSON.parse(work.data).kind !== kind)
            throw new ControllerError('RESUME_KIND', 'Checkpoint operation kind differs', 'Use the original kind or start independent new work', work.id);
        if (work.project !== projectId)
            throw new ControllerError('CONTINUATION_PROJECT', 'Continuation names another project', 'Use its registered project ID', work.id);
        return work;
    }
    /** Checkpoint identity only, for callers that have not prepared a model operand. */
    assertInvestigationCheckpoint(workId: string, projectId: string): void {
        this.assertOpen();
        this.continuationWork(workId, projectId, 'investigation');
    }
    private changeCore: ChangeCore | undefined;
    private capacityCore: Capacity | undefined;
    private get capacity() {
        return this.capacityCore ??= new Capacity(this.store, this.options.capacityLimit ?? 2, this.options.installationHome, this.releaseOwner);
    }
    private interactionCore: Interactions | undefined;
    private get interactions() {
        return this.interactionCore ??= new Interactions(this.store, () => this.assertOpen(), this.state, cid => this.assertTarget(cid));
    }
    createConversation(options: IndependentConversationOptions = {}) {
        this.assertExecutionAdmission();
        return this.interactions.create(options);
    }
    async createApplicationConversation(input: IndependentConversationOptions & {
        choice: ModelChoiceInput;
    }, validate?: () => void) {
        this.assertExecutionAdmission();
        input = structuredClone(input);
        const choice = validateModelChoice(input.choice);
        this.applicationHome();
        validate?.();
        let selected: import('../pi/session.js').PiModelSelection | undefined;
        if (choice.kind === 'managed' && choice.provider === 'claude-bridge') {
            if (!this.modelResource)
                throw Error('Bridge choice requires saved application startup setup and restart');
            selected = await this.modelResource.selectModel(choice.modelId, choice.thinkingLevel);
        }
        return this.interactions.createWithModelChoice(input, choice, () => {
            this.applicationHome();
            validate?.();
            if (selected && choice.kind === 'managed')
                this.assertApplicationModelSource(selected, choice);
        });
    }
    listConversations() {
        return this.interactions.list();
    }
    /** Presentation entry only: do not resume dependencies or resolve a model. */
    inspectConversationEntry(): ReturnType<Interactions['entry']> {
        this.assertOpen();
        return this.interactions.entry();
    }
    /** Bounded pane summary: reserved (in-flight) inputs are counted apart from inputs still waiting behind them. */
    inspectConversationInputCapacity(id: string) {
        this.assertOpen(); this.interactions.inspect(id);
        return prepareInputQueue(this.store, id).observation;
    }
    inspectConversationInputStatus(id: string, activeInputId?: string, previewInputId = activeInputId): {
        count: number;
        preview: string;
        reserved: number;
        waiting: number;
        waitingPreviews: string[];
        waitingInputIds: string[];
        waitingModes: string[];
        firstQueuedInputId: string | null;
        activeInputQueued: boolean;
        activeInputWaiting: boolean;
        activeOwnerPreview: string | null;
        reconciliationCount: number;
        deliveryIssue?: { count: number; reason: string };
    } | undefined {
        this.assertOpen();
        const applied = prepareInputQueue(this.store, id).appliedInputIds;
        // Applied governed directions remain durable Native-undelivered history,
        // separate from requests that still occupy the waiting projection.
        const row = this.store.one(`WITH p AS (SELECT i.id,i.mode,i.rowid AS ord,i.state AS state,
            CASE WHEN s.conversation=i.conversation AND length(CAST(s.origin AS BLOB))<=65536 AND json_valid(s.origin)
                THEN CASE WHEN json_extract(s.origin,'$.kind')='goal-continuation' THEN '' ELSE substr(s.raw,1,160) END
                ELSE substr(s.raw,1,160) END AS preview,CASE WHEN i.state='QUEUED' AND json_valid(i.data) THEN CASE WHEN json_type(i.data,'$.routeError')='text' AND length(CAST(json_extract(i.data,'$.routeError') AS BLOB))>0 THEN substr(json_extract(i.data,'$.routeError'),1,160) END END AS routeError FROM conversation_inputs i JOIN sources s ON s.id=i.source WHERE i.conversation=? AND i.state IN ('QUEUED','INITIAL_RESERVED','NATIVE_PENDING','RECONCILIATION_REQUIRED') AND i.id NOT IN (SELECT value FROM json_each(?)))
            SELECT COUNT(*) AS count,COALESCE(SUM(state='INITIAL_RESERVED'),0) AS reserved,COALESCE(SUM(state IN ('QUEUED','NATIVE_PENDING')),0) AS waiting,COALESCE(SUM(state='RECONCILIATION_REQUIRED'),0) AS reconciliationCount,
            (SELECT preview FROM p ORDER BY ord LIMIT 1) AS preview,(SELECT json_group_array(preview) FROM (SELECT preview FROM p WHERE state IN ('QUEUED','NATIVE_PENDING') ORDER BY ord LIMIT 2)) AS waitingPreviews,
            (SELECT json_group_array(id) FROM (SELECT id FROM p WHERE state IN ('QUEUED','NATIVE_PENDING') ORDER BY ord LIMIT 2)) AS waitingInputIds,
            (SELECT json_group_array(mode) FROM (SELECT mode FROM p WHERE state IN ('QUEUED','NATIVE_PENDING') ORDER BY ord LIMIT 2)) AS waitingModes,
            COUNT(routeError) AS deliveryIssueCount,(SELECT routeError FROM p WHERE routeError IS NOT NULL ORDER BY ord LIMIT 1) AS deliveryIssueReason,
            (SELECT id FROM p WHERE state='QUEUED' ORDER BY ord LIMIT 1) AS firstQueuedInputId,
            (SELECT CASE WHEN s.conversation=i.conversation AND json_valid(s.origin) THEN
                CASE WHEN json_extract(s.origin,'$.kind')='owner-conversation-input' THEN substr(s.raw,1,161) END END
                FROM conversation_inputs i JOIN sources s ON s.id=i.source WHERE i.conversation=? AND i.id=?
                AND i.state IN ('QUEUED','INITIAL_RESERVED','NATIVE_PENDING')) AS activeOwnerPreview,
            MAX(CASE WHEN id=? THEN state END) AS activeInputState FROM p`, id, JSON.stringify(applied), id, previewInputId ?? null, activeInputId ?? null);
        if (!row.count)
            return undefined;
        const activeInputQueued = row.activeInputState === 'QUEUED';
        return {
            count: row.count, preview: row.preview, reserved: row.reserved, waiting: row.waiting,
            waitingPreviews: JSON.parse(row.waitingPreviews), waitingInputIds: JSON.parse(row.waitingInputIds),
            waitingModes: JSON.parse(row.waitingModes), firstQueuedInputId: row.firstQueuedInputId, activeInputQueued,
            activeInputWaiting: activeInputQueued || row.activeInputState === 'NATIVE_PENDING', activeOwnerPreview: row.activeOwnerPreview,
            reconciliationCount: row.reconciliationCount, ...(row.deliveryIssueCount
                ? { deliveryIssue: { count: row.deliveryIssueCount, reason: row.deliveryIssueReason } }
                : {})
        };
    }
    inspectConversationProgress(id: string) {
        this.assertOpen();
        return inspectConversationProgress(this.store, id);
    }
    inspectConversationWait(id: string) {
        this.assertOpen();
        return inspectConversationWait(this.store, id);
    }
    inspectDelegatedWaitWork(conversationId: string, assignmentId: string) {
        this.assertOpen();
        return inspectDelegatedWaitWork(this.store, conversationId, assignmentId);
    }
    inspectDelegatedWaitDialogs(conversationId: string, candidateIds: ReadonlySet<string>) {
        this.assertOpen();
        return inspectDelegatedWaitDialogs(this.store, conversationId, id => candidateIds.has(id) && this.hasLiveInputTarget(id)
            ? this.getNativeHandle(id)?.identity : undefined);
    }
    private inputWorkBusy(workId: string) {
        return this.integrationGrantBusy(workId) || !!this.changeCore?.hasActiveOperation(workId) ||
            this.store.all('SELECT conversation FROM conversation_state WHERE work=?', workId).some(row =>
                this.lifecycleBusy.has(row.conversation) || this.ordinaryCore?.isBusy(row.conversation) || !!this.interactions.getHandle(row.conversation));
    }
    inspectConversationInputs(id: string) {
        this.assertOpen();
        return inspectPendingInputs(this.store, this.state, id, workId => this.inputWorkBusy(workId));
    }
    private initialModelInputs(view: ConversationView): string[] | undefined {
        const id = view.conversationId;
        if (view.state !== 'IDLE' || view.workId || view.historyRef || view.nativeSessionId || view.role ||
            view.archived || view.deleted || view.inputNeeded || this.managedOperations.has(id) ||
            this.hasActiveConversationProducer(id) || this.getConversationModelChoice(id).kind !== 'unbound')
            return;
        const inputs = this.inspectConversationInputs(id);
        if (!inputs.length || inputs.some(input => input.state !== 'QUEUED' || (!input.retryEligible && !input.goalFirstModelBinding) ||
            input.workId !== null || input.runId !== undefined))
            return;
        if (this.store.one("SELECT 1 FROM runs WHERE CASE WHEN json_valid(data) THEN json_extract(data,'$.conversation') END=? LIMIT 1", id))
            return;
        return inputs.map(input => input.fingerprint);
    }
    /** Metadata only. The model selection transaction captures and rechecks the exact retained set. */
    canSelectFirstRetainedModel(id: string): boolean {
        return !!this.initialModelInputs(this.interactions.inspect(id));
    }
    async inspectInterruptedConversationInputRetry(id: string) {
        this.assertOpen();
        try {
            this.assertTarget(id, true);
            const isBusy = () => this.interactionQuiesced || this.ordinaryCore?.isBusy(id) || this.interactions.getHandle(id);
            if (isBusy()) return;
            const reviewed = await inspectInterruptedInputRetry(this.store, this.state, id, () => this.assertTarget(id, true));
            if (reviewed && !isBusy() && !this.active.has(reviewed.workId) && !this.integrationGrantBusy(reviewed.workId)) {
                const { inputId, witness, workId, state } = reviewed;
                if (state === 'exhausted') return { inputId, witness, state, workId };
                if (!interruptedRuntimeMatches(reviewed, this.options.runtimeProfile))
                    return { inputId, witness, state: 'runtime-changed' as const };
                return { inputId, witness, state, fingerprint: reviewed.fingerprint };
            }
        } catch { return undefined; }
    }
    async retryInterruptedConversationInput(request: import('./interaction-types.js').ConversationModelRequest & {
        conversationId: string;
        inputId: string;
        expectedContext: string;
        signal?: AbortSignal;
    }) {
        const { conversationId, inputId, expectedContext, signal } = request;
        if (Object.hasOwn(request, 'applicationConversation') === Object.hasOwn(request, 'model'))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: choose application binding or explicit recipe');
        const operation = { conversationId, initialInputId: inputId, ...(signal ? { signal } : {}) };
        const options = captureConversationOptions(request.applicationConversation
            ? { ...operation, applicationConversation: request.applicationConversation }
            : { ...operation, model: request.model });
        const assertTarget = () => this.assertTarget(conversationId, true);
        assertTarget();
        signal?.throwIfAborted();
        const reviewed = await inspectInterruptedInputRetry(this.store, this.state, conversationId, assertTarget);
        if (reviewed?.state !== 'ready' || reviewed.inputId !== inputId || reviewed.fingerprint !== expectedContext ||
            this.active.has(reviewed.workId) || this.integrationGrantBusy(reviewed.workId))
            throw Error('Original interrupted input or its remaining allowance changed; reopen /inputs');
        if (!interruptedRuntimeMatches(reviewed, this.options.runtimeProfile))
            throw new InterruptedInputBindingChanged('runtime', inputId, reviewed.workId, reviewed.receipt.runId);
        return this.ordinary.run(options, reviewed);
    }
    recoverConversationInput(input: {
        conversationId: string;
        inputId: string;
        expectedContext: string;
        action: 'retry' | 'withdraw';
    }) {
        this.assertTarget(input.conversationId);
        this.interactions.assertInputReady(input.conversationId);
        if (this.lifecycleBusy.has(input.conversationId) || this.ordinaryCore?.isBusy(input.conversationId) ||
            this.interactions.getHandle(input.conversationId))
            throw Error('Wait for the original response to settle, then reopen /inputs');
        if (!['retry', 'withdraw'].includes(input.action))
            throw Error('Unknown input recovery action');
        return this.store.tx(() => {
            const current = this.inspectConversationInputs(input.conversationId).find(row => row.inputId === input.inputId);
            if (!current || !(input.action === 'retry' ? current.retryEligible : current.withdrawEligible) || current.fingerprint !== input.expectedContext)
                throw Error('Retained input changed or is not safe to recover; reopen /inputs');
            if (input.action === 'retry' && current.exhaustedRetryWorkId)
                throw new ControllerError('EXECUTION_ALLOWANCE_EXHAUSTED', 'Retained request execution allowance exhausted',
                    'Open the original work to review its execution allowance', current.exhaustedRetryWorkId);
            if (current.waitDelivery || current.replaceWait) return current;
            this.recordInputRecovery(input.conversationId, current, input.action);
            return current;
        });
    }
    private recordInputRecovery(conversationId: string, current: ReturnType<Controller['inspectConversationInputs']>[number],
        action: 'retry' | 'withdraw') {
        const row = this.store.one('SELECT * FROM conversation_inputs WHERE id=?', current.inputId);
        const generation = this.interactions.inspect(conversationId).generation;
        const legacyHistory = typeof current.legacyHistory === 'object' ? current.legacyHistory : undefined;
        if (legacyHistory) {
            this.store.run('UPDATE conversations SET history=NULL WHERE id=?', conversationId);
            this.store.run('UPDATE conversation_state SET native_id=NULL WHERE conversation=?', conversationId);
        }
        const data = {
            ...JSON.parse(row.data),
            ...(legacyHistory ? { retiredLegacyHistory: legacyHistory } : {}),
            ownerRecovery: {
                action,
                previousState: row.state,
                previousGeneration: row.generation,
                ...(current.cancelledAssignment ? { reviewedGeneration: generation, assignmentId: current.cancelledAssignment.assignmentId } : {}),
                reviewedContext: current.fingerprint,
            },
        };
        this.store.run('UPDATE conversation_inputs SET state=?,generation=?,data=? WHERE id=?',
            action === 'retry' ? 'QUEUED' : 'CONFLICTED', current.cancelledAssignment || current.ownerDelivery ? row.generation : generation,
            JSON.stringify(data), current.inputId);
    }
    inspectConversation(id: string) {
        return { ...this.interactions.inspect(id), completedResource: this.completed.inspect(id) };
    }
    /** Identify the original owner for project selection. Admission still checks the full current route. */
    isDirectChangeOwner(workId: string, conversationId: string, projectId: string): boolean {
        this.assertOpen();
        return isDirectChangeOwner(this.store, workId, conversationId, projectId);
    }
    isAssignedChangeTarget(conversationId: string, workId: string | null): boolean {
        this.assertOpen();
        return !!assignedChangeId(this.store, conversationId, workId);
    }
    /** Attribution for an unsent owner draft; this grants no admission or recovery. */
    isOrdinaryOwnerWork(conversationId: string, workId: string): boolean {
        this.assertOpen();
        return !!this.store.one(`SELECT 1 FROM conversations c JOIN conversation_state s ON s.conversation=c.id
            JOIN works w ON w.id=s.work
            WHERE c.id=? AND w.id=? AND c.project IS w.project AND w.state='ACTIVE'
            AND json_extract(w.data,'$.kind')='ordinary-conversation'
            AND json_extract(w.data,'$.conversation')=c.id
            AND json_extract(w.data,'$.assignmentId') IS NULL
            AND NOT EXISTS (SELECT 1 FROM change_state WHERE work=w.id)`, conversationId, workId);
    }
    inspectConversationContext(input: {
        conversationId: string;
        expectedGeneration: number;
    }) {
        this.assertTarget(input.conversationId, true);
        return inspectContextStatus(this.store, input.conversationId, input.expectedGeneration);
    }
    setConversationName(input: {
        conversationId: string;
        expectedGeneration: number;
        name: string | null;
    }) {
        this.assertTarget(input.conversationId);
        return this.interactions.name(input);
    }
    getConversationLanguage(id: string) {
        this.assertOpen();
        return conversationLanguage(this.store, id);
    }
    setConversationLanguage(input: {
        conversationId: string;
        expectedGeneration: number;
        expectedRevision: number;
        replyLanguage: string | null;
    }, assertCurrent?: () => void) {
        this.assertTarget(input.conversationId);
        return this.store.tx(() => {
            assertCurrent?.();
            const view = this.inspectConversation(input.conversationId);
            if (view.generation !== input.expectedGeneration || view.archived || view.deleted)
                throw Error('Reply language target changed');
            return writeConversationLanguage(this.store, input.conversationId, input.expectedRevision, input.replyLanguage);
        });
    }
    setConversationParent(options: {
        childId: string;
        parentId: string | null;
        expectedRevision: number;
    }) {
        this.assertTarget(options.childId);
        if (options.parentId)
            this.assertTarget(options.parentId);
        return this.interactions.parent(options);
    }
    archiveConversation(input: {
        conversationId: string;
        expectedGeneration: number;
    }) { return this.lifecycleAction(input, 'archive'); }
    setDraft(options: {
        conversationId: string;
        expectedRevision: number;
        text: string;
    }) {
        return this.interactions.draft(options);
    }
    recordCancelledSend(options: Parameters<Interactions['recordCancelledSend']>[0]) {
        return this.interactions.recordCancelledSend(options);
    }
    getNativeHandle(id: string) {
        return this.interactions.getHandle(id);
    }
    hasLiveInputTarget(id: string): boolean {
        return this.interactions.hasLiveInputTarget(id);
    }
    subscribeInteraction(listener: (event: import('./interaction-types.js').InteractionEvent) => void) {
        return this.interactions.subscribe(listener);
    }
    inspectConversationProjectWorkHolds(input: { conversationId: string; expectedGeneration: number; refusal: ConversationLifecycleHeld }) {
        this.assertOpen();
        const view = this.interactions.inspect(input.conversationId);
        if (view.generation !== input.expectedGeneration) throw Error('Project work source changed');
        const reasons = new Set(input.refusal.reasons);
        return governedConversationHolds(this.store, input.conversationId)
            .filter(hold => reasons.has(hold.reason))
            .sort((a, b) => Number(b.settlementUnconfirmed) - Number(a.settlementUnconfirmed) ||
                Number(b.workId === view.workId) - Number(a.workId === view.workId))
            .slice(0, 9);
    }
    /** Bounded task/wait recovery observations; lifecycle authority remains controller-owned. */
    inspectConversationProjectDependencies(input: { conversationId: string; expectedGeneration: number; lifecycleHolds?: readonly string[]; exactRelationshipReasons?: true }) {
        this.assertOpen();
        const view = this.interactions.inspect(input.conversationId);
        if (view.generation !== input.expectedGeneration) throw Error('Project dependency source changed');
        const wanted = input.lifecycleHolds === undefined ? null : JSON.stringify(input.lifecycleHolds);
        const rows = this.store.all(`WITH holds AS (
            SELECT d.id,d.assignment,d.waiting,d.target,a.work,a.state AS assignmentState,w.state AS workState,0 AS kind,d.rowid AS ord
            FROM conversation_dependencies d LEFT JOIN conversation_assignments a ON a.id=d.assignment
            LEFT JOIN works w ON w.id=a.work
            WHERE (d.waiting=? OR d.target=?) AND d.state='PENDING'
            UNION ALL
            SELECT NULL,a.id,a.source_conversation,a.target,a.work,a.state,w.state,1,a.rowid
            FROM conversation_assignments a LEFT JOIN works w ON w.id=a.work
            WHERE (a.source_conversation=? OR a.target=?) AND a.state IN ('QUEUED','RUNNING','WAITING')
                AND NOT EXISTS (SELECT 1 FROM conversation_dependencies d WHERE d.assignment=a.id AND d.state='PENDING' AND (d.waiting=? OR d.target=?))
            ), selected AS (
                SELECT * FROM holds WHERE ? IS NULL OR EXISTS (
                    SELECT 1 FROM json_each(?) AS reason
                    WHERE reason.value='dependency:' || holds.id
                        OR (?=0 OR holds.id IS NULL) AND reason.value='assignment:' || holds.assignment || ':' || holds.assignmentState
                )
                ORDER BY kind,ord LIMIT 9
            )
            SELECT selected.*, CASE WHEN json_valid(related.data) THEN
                CASE WHEN json_type(related.data,'$.userLabel')='text' THEN json_extract(related.data,'$.userLabel') END
            END AS userLabel
            FROM selected LEFT JOIN conversation_state related
                ON related.conversation=CASE WHEN selected.waiting=? THEN selected.target ELSE selected.waiting END
            ORDER BY selected.kind,selected.ord`, ...Array<string>(6).fill(input.conversationId), wanted, wanted,
            input.exactRelationshipReasons ? 1 : 0, input.conversationId);
        return {
            more: rows.length > 8, items: rows.slice(0, 8).map(row => {
                const conversationId = (row.waiting === input.conversationId ? row.target : row.waiting) as string;
                const userLabel = typeof row.userLabel === 'string' && row.userLabel.length <= 120 ? row.userLabel : undefined;
                return {
                    dependencyId: row.id as string | null, assignmentId: row.assignment as string | null, conversationId,
                    waitingFor: row.waiting === input.conversationId, taskConversationId: row.target as string,
                    ...(userLabel ? { userLabel } : {}), workId: row.work as string | null,
                    assignmentState: row.assignmentState as string | null, workState: row.workState as string | null
                };
            })
        };
    }
    private registeredScope({ conversationId, projectId, expectedGeneration }: Parameters<Controller['setConversationProject']>[0]) {
        if (typeof projectId !== 'string')
            throw Error('Unknown registered project');
        return { conversationId, projectId, expectedGeneration };
    }
    async changeConversationProject(options: Parameters<Controller['setConversationProject']>[0], validateSource?: () => void) {
        return this.changeScope(this.registeredScope(options), validateSource);
    }
    private async changeScope(options: Parameters<Interactions['project']>[0], validateSource?: () => void) {
        this.assertOpen();
        const { conversationId, projectId, expectedGeneration } = options;
        assertConversationExecutable(this.store, conversationId, false, true);
        const view = this.interactions.inspect(conversationId);
        if (view.generation !== expectedGeneration)
            throw Error('Stale lifecycle generation');
        const destination = projectId === null ? null : this.store.one('SELECT root FROM projects WHERE id=?', projectId);
        if (projectId !== null && !destination)
            throw Error('Unknown registered project');
        validateSource?.();
        if (projectId === view.projectId)
            return view;
        this.assertExecutionAdmission();
        const returning = view.workId && projectId ? protectedProjectReturn(this.store, conversationId, projectId) : undefined;
        const validate = () => {
            this.assertOpen();
            validateSource?.();
            if (projectId !== null && this.store.one('SELECT root FROM projects WHERE id=?', projectId)?.root !== destination.root)
                throw Error('Registered project changed; select it again');
            this.assertProjectGoalReleased(conversationId);
            if (returning && (this.hasLiveChangeOperation(returning.workId) ||
                !isDeepStrictEqual(returning, protectedProjectReturn(this.store, conversationId, projectId!))))
                throw Error('Original project recovery changed. Inspect the original work before returning.');
        };
        await this.lifecycleAction({ conversationId, expectedGeneration }, 'reclaim', validate, returning?.reason);
        validate();
        if (returning) this.lifecycleSnapshot(conversationId, expectedGeneration, undefined, returning.reason);
        return this.commitScope({ conversationId, projectId, expectedGeneration });
    }
    private assertProjectGoalReleased(conversationId: string) {
        if (this.store.one("SELECT id FROM goals WHERE conversation=? AND state NOT IN ('COMPLETED','CANCELLED')", conversationId))
            throw new ControllerError('PROJECT_GOAL_PENDING', 'Finish or cancel the goal before changing its captured project scope',
                'Inspect the goal or open the destination project in an independent conversation');
    }
    setConversationProject(options: {
        conversationId: string;
        projectId: string;
        expectedGeneration: number;
    }) {
        return this.commitScope(this.registeredScope(options));
    }
    private commitScope(options: Parameters<Interactions['project']>[0]) {
        this.assertTarget(options.conversationId);
        this.assertProjectGoalReleased(options.conversationId);
        if (this.completed.inspect(options.conversationId).state !== 'absent')
            throw Error('RECLAIM_FIRST: reclaim completed resource before project transition');
        if (this.ordinaryCore?.isBusy(options.conversationId))
            throw new Error('Conversation admission active; settle before project change');
        return this.interactions.project(options);
    }
    setScroll(options: {
        conversationId: string;
        entryId: string | null;
        offset: number;
        followEnd: boolean;
    }) {
        return this.interactions.scroll(options);
    }
    setConversationView(options: {
        selectedId: string;
        secondId?: string | null;
    }) {
        const result = this.interactions.view(options);
        this.humanViewed = new Set([options.selectedId, ...(options.secondId ? [options.secondId] : [])]);
        this.completed.touch(options.selectedId);
        if (options.secondId)
            this.completed.touch(options.secondId);
        return result;
    }
    updateNativeDialogs(options: {
        identity: import('./interaction-types.js').NativeIdentity;
        requestIds: readonly string[];
    }) {
        return this.interactions.dialogs(options);
    }
    getConversationHistory(id: string) {
        this.assertOpen();
        if (this.lifecycleBusy.has(id))
            throw new Error('Conversation lifecycle operation active');
        return this.interactions.history(id);
    }
    getInterruptedConversationPreview(id: string) {
        this.assertOpen();
        return openInterruptedNativePreview(this.store, this.state, id, () => this.assertOpen());
    }
    inspectCapturedInputPresentation(conversationId: string, sessionId: string, entryId: string, nativeText: string) {
        this.assertOpen();
        return readCapturedInputPresentation(this.store, conversationId, sessionId, entryId, nativeText);
    }
    inspectNativeInputPresentation(conversationId: string, sessionId: string, entryId: string, nativeText: string) {
        this.assertOpen();
        return readNativeInputPresentation(this.store, conversationId, sessionId, entryId, nativeText);
    }
    queueConversationInput(options: import('./interaction-types.js').InputOptions) {
        this.assertTarget(options.conversationId);
        return this.interactions.queue(options).then(receipt => { this.completed.touch(options.conversationId); return receipt; });
    }
    async interruptConversation(options: {
        conversationId: string;
        expectedGeneration: number;
    }) {
        const view = this.interactions.inspect(options.conversationId);
        if (view.generation !== options.expectedGeneration)
            throw new Error('Stale interrupt target');
        const registration = this.interactions.getHandle(options.conversationId), handle = view.workId ? this.active.get(view.workId) : undefined;
        handle?.abort.abort();
        if (registration)
            await registration.session.abort();
        await handle?.done;
    }
    /** Synchronous host-exit barrier: no new admission or authorized dependent resumption. */
    quiesceInteractionHost() {
        this.interactionQuiesced = true;
        this.humanViewed.clear();
        this.ordinaryCore?.quiesce();
        this.completedCore?.quiesce();
        this.goalCore?.quiesceAdmission();
    }
    async settleInteractionHost(options: {
        identities: readonly import('./interaction-types.js').NativeIdentity[];
    }) {
        this.quiesceInteractionHost();
        const failures: unknown[] = [], attempt = async (action: () => unknown) => {
            try {
                await action();
            }
            catch (error) {
                failures.push(error);
            }
        };
        await attempt(() => this.goalCore?.quiesce());
        await attempt(() => this.settleConversationChanges());
        const handles = [...this.active.values()];
        const registrations = options.identities.map(identity => {
            const live = this.interactions.getHandle(identity.conversationId);
            return live?.identity.runId === identity.runId && live.identity.generation === identity.generation ? live : null;
        });
        for (const handle of handles)
            handle.abort.abort();
        await Promise.all(registrations.map(registration => attempt(() => registration?.session.abort())));
        await Promise.all(handles.map(handle => attempt(() => handle.done)));
        for (const identity of options.identities)
            await attempt(() => {
                const run = this.store.one('SELECT phase,data FROM runs WHERE id=?', identity.runId);
                if (run && (!['SETTLED', 'INTERRUPTED'].includes(run.phase) || JSON.parse(run.data).cleanup?.startsWith('quarantined')))
                    throw Error('Interaction producer cleanup unavailable; retained UNKNOWN checkpoint');
            });
        await attempt(() => this.goalCore?.drain());
        await attempt(() => this.completedCore?.close());
        if (failures.length === 1)
            throw failures[0];
        if (failures.length > 1)
            throw new AggregateError(failures, 'Interaction host cleanup unavailable: ' + failures.map(error => error instanceof Error
                ? error.message + ('recovery' in error ? ' · ' + String(error.recovery) : '')
                : String(error)).join(' | '));
    }
    inspectConversationRequestFailure(conversationId: string) {
        this.assertOpen();
        return inspectConversationRequestFailure(this.store, conversationId);
    }
    inspectConversationResponseFailure(conversationId: string) {
        this.assertOpen();
        return inspectConversationResponseFailure(this.store, conversationId);
    }
    inspectRetainedConversationInterruption(conversationId: string) {
        this.assertOpen();
        return inspectRetainedConversationInterruption(this.store, conversationId);
    }
    inspectRetainedConversationCompletion(conversationId: string) {
        this.assertOpen();
        return inspectRetainedConversationCompletion(this.store, conversationId);
    }
    inspectConversationCaptureFailure(conversationId: string) {
        const failure = this.inspectConversationStartupFailure(conversationId);
        if (failure?.kind !== 'capture-link') return null;
        return { workId: failure.workId, runId: failure.runId, entry: failure.entry, failure: failure.failure };
    }
    inspectConversationStartupFailure(conversationId: string) {
        this.assertOpen();
        return inspectConversationStartupFailure(this.store, conversationId);
    }
    inspectRetainedConversationResponse(conversationId: string, includeSettledOutcome: boolean) {
        const limit = this.inspectConversationRequestFailure(conversationId);
        if (limit) return { kind: 'request-limit' as const, value: limit };
        const startup = this.inspectConversationStartupFailure(conversationId);
        if (startup) return { kind: 'startup-failure' as const, value: startup };
        const failure = this.inspectConversationResponseFailure(conversationId);
        if (failure) return { kind: 'response-failure' as const, value: failure };
        if (!includeSettledOutcome) return;
        const interruption = this.inspectRetainedConversationInterruption(conversationId);
        if (interruption) return { kind: 'interruption' as const, value: interruption };
        const completion = this.inspectRetainedConversationCompletion(conversationId);
        if (completion) return { kind: 'completion' as const, value: completion };
    }
    inspectConversationResult(resultId: string) {
        this.assertOpen();
        return inspectConversationResult(this.store, resultId);
    }
    inspectConversationResultDetail(input: { resultId: string; cursor?: number; fingerprint?: string }) {
        this.assertOpen();
        return inspectConversationResultDetail(this.store, this.options.installationHome, input, undefined, () => this.assertOpen());
    }
    inspectRecordedDelegatedResults(conversationId: string) {
        this.interactions.inspect(conversationId);
        const revision = this.store.committedRevision();
        if (!revision) return inspectRecordedDelegatedResults(this.store, conversationId);
        const saved = this.recordedResultCache.get(conversationId);
        if (saved?.revision === revision) return structuredClone(saved.view);
        const view = inspectRecordedDelegatedResults(this.store, conversationId);
        this.recordedResultCache.delete(conversationId);
        if (this.recordedResultCache.size >= 8) this.recordedResultCache.delete(this.recordedResultCache.keys().next().value!);
        this.recordedResultCache.set(conversationId, { revision, view });
        return structuredClone(view);
    }
    /** Reconcile the selected, receiver-verified publication with the current owner hold. */
    hasCurrentDelegatedPlanningQuestion(entry: {
        assignmentId: string; workId: string; conversationId: string; resultId: string;
        planningQuestion?: { outputId: string; questionCount: number } | undefined
    }): boolean {
        if (!entry.planningQuestion) return false;
        try {
            const assignment = this.store.one(`SELECT data FROM conversation_assignments WHERE id=? AND work=? AND target=?
                AND state='UNAVAILABLE' AND length(CAST(data AS BLOB))<=65536`, entry.assignmentId, entry.workId, entry.conversationId);
            if (!assignment || currentAssignmentResultId(JSON.parse(assignment.data)) !== entry.resultId) return false;
            const hold = this.changes.inspectAssignmentOwnerAction(entry.workId, false);
            return !!hold && 'kind' in hold && hold.kind === 'planning-clarification' && hold.outputId === entry.planningQuestion.outputId &&
                hold.questionCount === entry.planningQuestion.questionCount;
        } catch { return false; }
    }
    unreadNotificationCount(conversationId: string): number {
        this.assertOpen();
        const row = this.store.one(`SELECT (SELECT COUNT(*) FROM conversation_notifications
            WHERE target=c.id AND state<>'ACKNOWLEDGED') AS unread FROM conversations c WHERE c.id=?`, conversationId);
        if (!row) throw Error('Unknown conversation');
        return row.unread;
    }
    inspectNotifications(conversationId: string, { unreadOnly = false, notificationId, presentRoles = false }: {
        unreadOnly?: boolean; notificationId?: string; presentRoles?: boolean;
    } = {}) {
        this.interactions.inspect(conversationId);
        return this.store.all(`SELECT id,state,CASE WHEN length(CAST(data AS BLOB))<=262144 AND json_valid(data) THEN data END AS data
            FROM conversation_notifications WHERE target=? ${notificationId === undefined ? '' : 'AND id=?'}
            ${unreadOnly ? "AND state<>'ACKNOWLEDGED'" : ''} ORDER BY rowid`,
            conversationId, ...(notificationId === undefined ? [] : [notificationId])).map(row => {
                const notice = row.data ? JSON.parse(row.data) : null;
                const { id, state } = row;
                if (!notice || !['result-ready', 'parent-changed', 'owner-direction-changed'].includes(notice.kind) || typeof notice.eventKey !== 'string' ||
                    typeof notice.conversationId !== 'string' || !notice.conversationId ||
                    (notice.kind === 'result-ready' ? (typeof notice.resultId !== 'string' || !notice.resultId || notice.eventKey !== notice.resultId ||
                        !(notice.assignmentId === null || typeof notice.assignmentId === 'string' && !!notice.assignmentId)) : notice.resultId !== undefined))
                    return { id, state, unavailable: true };
                return {
                    ...notice, id, state, unavailable: false,
                    ...(presentRoles ? { linkedRole: linkedRoleForNotice(this.store, conversationId, id, notice) } : {})
                };
            });
    }
    inspectCoordinationNoticePresentation(conversationId: string, details: unknown, content: unknown) {
        this.assertOpen();
        return inspectCoordinationNoticePresentation(this.store, conversationId, details, content);
    }
    acknowledgeNotification(options: {
        conversationId: string;
        notificationId: string;
    }) {
        this.assertOpen();
        const row = this.store.one('SELECT * FROM conversation_notifications WHERE id=? AND target=?', options.notificationId, options.conversationId);
        if (!row)
            throw new Error('Unknown notification target');
        this.store.run('UPDATE conversation_notifications SET state=? WHERE id=?', 'ACKNOWLEDGED', row.id);
    }
    async executeConversationBash(options: import('./interaction-types.js').ConversationModelRequest & {
        conversationId: string;
        expectedGeneration: number;
        command: string;
        rawInput?: string;
        excludeFromContext?: boolean;
        signal?: AbortSignal;
    }): Promise<unknown> {
        this.assertOpen();
        if (this.interactionQuiesced)
            throw new Error('Interaction admission quiesced');
        this.assertTarget(options.conversationId);
        const view = this.interactions.inspect(options.conversationId);
        if (view.generation !== options.expectedGeneration || !options.command.trim() || Buffer.byteLength(options.command) > 128 * 1024)
            throw new Error('Invalid/stale native Bash request');
        if (this.ordinaryCore?.isBusy(options.conversationId) || this.interactions.getHandle(options.conversationId) ||
            ['RUNNING', 'SETTLING', 'QUEUED'].includes(view.state))
            throw new Error('USER_BASH_ACTIVE_UNAVAILABLE: wait for this response to settle; draft retained');
        requireShellHistory(view, view.workId ? this.store.one('SELECT id,project,data FROM works WHERE id=?', view.workId) : null);
        const raw = options.rawInput ?? ((options.excludeFromContext ? '!!' : '!') + options.command);
        if (!raw.trim() || Buffer.byteLength(raw) > 512 * 1024 ||
            options.excludeFromContext !== undefined && typeof options.excludeFromContext !== 'boolean')
            throw Error('Invalid native Bash input');
        return this.manualConversation(options, {
            kind: 'bash', command: options.command, excludeFromContext: options.excludeFromContext ?? false
        }, raw);
    }
    compactConversation(options: import('./interaction-types.js').ConversationModelRequest & {
        conversationId: string;
        expectedGeneration: number;
        instructions?: string;
        signal?: AbortSignal;
    }) {
        return this.manualConversation(options, { kind: 'compact', ...(options.instructions ? { instructions: options.instructions } : {}) });
    }
    navigateConversationTree(options: import('./interaction-types.js').ConversationModelRequest & {
        conversationId: string;
        expectedGeneration: number;
        entryId: string;
        signal?: AbortSignal;
    }) {
        return this.manualConversation(options, { kind: 'navigate-tree', entryId: options.entryId });
    }
    private manualConversation(options: import('./interaction-types.js').ConversationModelRequest & {
        conversationId: string;
        expectedGeneration: number;
        signal?: AbortSignal;
    }, manual: ManualAction, raw = JSON.stringify(manual)) {
        const captured = captureConversationOptions(options);
        captured.signal?.throwIfAborted();
        this.assertOpen();
        this.assertTarget(options.conversationId);
        this.interactions.assertInputReady(options.conversationId);
        const view = this.interactions.inspect(options.conversationId);
        if (view.archived || this.interactionQuiesced || this.ordinaryCore?.isBusy(view.conversationId) ||
            view.generation !== options.expectedGeneration || view.state !== 'IDLE' || !view.historyRef)
            throw new Error('MANUAL_NATIVE_UNAVAILABLE: requires exact idle conversation with validated history');
        if (manual.kind !== 'bash' && Buffer.byteLength(raw) > 128 * 1024)
            throw new Error('Manual native instructions exceed 128 KiB');
        const queue = prepareInputQueue(this.store, view.conversationId), { pending } = queue;
        let inputId: string;
        if (pending.length) {
            const input = pending[0];
            // Retry only the same owner request that never obtained a run. In particular,
            // interrupted/admitted operations and unrelated owner inputs remain pending.
            if (pending.length !== 1 || input.state !== 'QUEUED' || input.generation !== view.generation ||
                input.work !== view.workId || input.text !== raw || !matchesManualInput(this.store, input, manual) ||
                this.store.one("SELECT id FROM runs WHERE json_extract(data,'$.initialInputId')=? LIMIT 1", input.id))
                throw new Error('Pending input must be consumed or explicitly reconciled before manual history action');
            inputId = input.id;
        }
        else {
            inputId = randomUUID();
            const source = randomUUID();
            this.store.tx(() => {
                queue.assertCurrent();
                this.store.run('INSERT INTO sources VALUES(?,?,?,?)', source, view.conversationId,
                    JSON.stringify(manualOrigin(manual)), raw);
                this.store.run('INSERT INTO conversation_inputs VALUES(?,?,?,?,?,?,?,?,?)', inputId, view.conversationId, view.generation,
                    view.workId, source, 'QUEUED', 'manual', raw, JSON.stringify({ manual }));
            });
        }
        this.store.run('UPDATE conversation_state SET human_used=? WHERE conversation=?', Date.now(), view.conversationId);
        this.completed.touch(view.conversationId);
        return this.runConversation({ ...captured, initialInputId: inputId, manual });
    }
    private ordinaryCore: Ordinary | undefined;
    private interactionQuiesced = false;
    private publicationProjectAllowed(project: string | null, required: string) {
        return assignmentProjects(project, this.options.interactionDelegation?.projectIds).includes(required);
    }
    private async publicationWaitGuard({ operationId, resultHash }: PublicationDiagnostic) {
        this.publicationEngine.assertRefusalCurrent(operationId, resultHash);
        const checkSoftware = await this.changes.publicationDiagnosticGuard(operationId);
        return () => {
            checkSoftware();
            this.publicationEngine.assertRefusalCurrent(operationId, resultHash);
        };
    }
    private waitingPublication(id: string) {
        const view = this.interactions.inspect(id);
        if (view.state !== 'WAITING' || !view.workId || !view.historyRef || !view.nativeSessionId ||
            this.hasActiveConversationProducer(id) || this.active.has(view.workId) || this.interactionQuiesced ||
            this.store.one("SELECT 1 FROM goals WHERE conversation=? AND state NOT IN ('COMPLETED','CANCELLED')", id) ||
            hasPendingOwnerInput(this.store, id)) return;
        const wait = this.store.one(`SELECT json_extract(data,'$.waitHandles[0]') AS assignmentId
            FROM conversation_state WHERE conversation=? AND json_array_length(data,'$.waitHandles')=1`, id);
        if (!wait?.assignmentId) return;
        const outcome = originalFailedWaitOutcome(this.store, id, wait.assignmentId, 'direct');
        if (outcome.state !== 'deliverable' || !outcome.publicationDiagnostic) return;
        const diagnostic = outcome.publicationDiagnostic;
        if (!this.publicationProjectAllowed(view.projectId, diagnostic.projectId)) return;
        const fingerprint = hash([diagnostic.digest, view.historyRef, view.nativeSessionId, this.getConversationModelChoice(id)]);
        return { diagnostic, owner: view.workId, review: { ...diagnostic.review, fingerprint } };
    }
    /** The recorded refusal is available for review. No model, execution or publication follows this read. */
    inspectPublicationWait(id: string) {
        this.assertOpen();
        const wait = this.waitingPublication(id);
        if (!wait) return;
        const { operationId, resultHash } = wait.diagnostic;
        try {
            this.publicationEngine.assertRefusalCurrent(operationId, resultHash);
            return wait.review;
        } catch { return; }
    }
    queuePublicationWait(id: string, expectedContext: string, assertCurrent: () => void) {
        const task = (async () => {
            const current = () => {
                assertCurrent();
                this.assertOpen();
                this.assertTarget(id);
                const wait = this.waitingPublication(id);
                if (!wait || wait.review.fingerprint !== expectedContext)
                    throw Error('Original publication diagnostic changed. Reopen /inputs');
                return wait;
            };
            const { diagnostic, owner } = current();
            const assertEvidence = await this.publicationWaitGuard(diagnostic);
            await this.validatePredecessor(owner);
            await this.interactions.history(id);
            current();
            assertEvidence();
            const receipt = this.explicitWaitContinuation(id, diagnostic.digest);
            if (!receipt) throw Error('Original publication diagnostic unavailable. Reopen /inputs');
            return receipt.inputId;
        })();
        return this.trackContextInput(task, id);
    }
    private explicitWaitContinuation(conversationId: string, publicationDiagnosticDigest?: string) {
        const inspect = () => {
            this.assertOpen();
            if (this.interactionQuiesced)
                throw Error('Interaction admission quiesced');
            const view = this.interactions.inspect(conversationId),
                row = this.store.one('SELECT * FROM conversation_state WHERE conversation=?', conversationId),
                data = JSON.parse(row.data),
                identity = data.sourceIdentity;
            if (view.state !== 'WAITING' || !data.continuationAuthorized || !identity || identity.conversationId !== conversationId ||
                identity.workId !== view.workId || identity.runId !== data.runId || identity.generation !== view.generation ||
                !this.goals.waitAuthority(identity) ||
                acceptedWaitDirection(this.store, identity, data) !== view.directionRevision || this.active.has(identity.workId) ||
                this.ordinaryCore?.isBusy(conversationId) || this.interactions.getHandle(conversationId))
                return null;
            if (hasPendingOwnerInput(this.store, conversationId))
                return null;
            const work = this.work(identity.workId), run = this.store.one('SELECT * FROM runs WHERE id=?', identity.runId);
            if (!run || run.work !== work.id || run.phase !== 'SETTLED' || JSON.parse(run.data).outcome !== 'waiting' || run.epoch !== work.epoch ||
                run.generation !== work.generation ||
                isWorkSettlementUnconfirmed(work.state) || ['CANCELLED', 'INTERRUPTED'].includes(work.state))
                return null;
            const handles = data.waitHandles;
            if (!Array.isArray(handles) || !handles.length || new Set(handles).size !== handles.length)
                return null;
            const results = [], ordinaryIds: string[] = [], requestLimitIds: string[] = [], mergeDiagnosticAssignments: string[] = [];
            const priorHandoffs: string[] = [];
            for (const id of handles) {
                const a = this.store.one('SELECT a.*,w.state AS workState FROM conversation_assignments a LEFT JOIN works w ON w.id=a.work WHERE a.id=?', id);
                if (!a || !['COMPLETE', 'UNAVAILABLE'].includes(a.state) || a.workState === 'CANCELLED' ||
                    isWorkSettlementUnconfirmed(a.workState))
                    return null;
                if (a.state === 'UNAVAILABLE') {
                    const outcome = originalFailedWaitOutcome(this.store, conversationId, id, publicationDiagnosticDigest ? 'direct' : 'automatic');
                    if (outcome.state !== 'deliverable' || outcome.publicationDiagnostic?.digest !== publicationDiagnosticDigest) return null;
                    if (outcome.priorHandoffDigest) priorHandoffs.push(outcome.priorHandoffDigest);
                    results.push({
                        assignmentId: outcome.assignmentId, resultId: outcome.resultId, conversationId: outcome.conversationId,
                        workId: outcome.workId, outcome: outcome.outcome,
                        ...(outcome.historicalDiagnostic ? { historicalDiagnostic: outcome.historicalDiagnostic } : {})
                    });
                    const task = JSON.parse(a.data);
                    if (task.operation === 'effect-merge' && task.result?.sourceAdvanceRequired)
                        mergeDiagnosticAssignments.push(id);
                    if (task.operation === 'investigate') {
                        ordinaryIds.push(id);
                        if (task.result?.requestLimit !== undefined) requestLimitIds.push(id);
                    }
                    continue;
                }
                const result = latestWaitResult(this.store, a.target, a.id);
                if (!result || result.work !== a.work || result.conversation !== a.target || typeof result.data !== 'string')
                    return null;
                const stored = JSON.parse(result.data);
                if (stored.assignmentId !== a.id || stored.result?.purpose === 'reviewed-summary' && stored.result.phase !== 'CONFIRMED')
                    return null;
                results.push({ assignmentId: a.id, resultId: result.id, conversationId: a.target, workId: a.work, outcome: a.state });
            }
            const ordinaryDiagnosticFence = ordinaryIds.length ? {
                kind: ordinaryIds.some(id => JSON.parse(this.store.one('SELECT data FROM conversation_assignments WHERE id=?', id).data).result?.responseTimeout)
                    ? 'ordinary-failed-wait/v3' as const : requestLimitIds.length
                        ? 'ordinary-failed-wait/v2' as const
                        : 'ordinary-missing-report-wait/v1' as const,
                assignmentIds: ordinaryIds, ...(requestLimitIds.length ? { requestLimitAssignmentIds: requestLimitIds } : {}),
                digest: ordinaryWaitDiagnosticDigest(this.store, conversationId, identity, ordinaryIds, undefined,
                    requestLimitIds.length ? requestLimitIds : undefined)
            } : undefined;
            return { view, data, identity, results, ordinaryDiagnosticFence, mergeDiagnosticAssignments, priorHandoffs };
        };
        const before = inspect();
        if (!before)
            return null;
        return this.interactions.enqueue({
            conversationId, expectedGeneration: before.view.generation,
            text: explicitWaitResultPrefix + JSON.stringify(before.results), mode: 'idle'
        },
            before.identity, () => {
                const current = inspect();
                if (!current || hash(current) !== hash(before))
                    throw Error('WAIT continuation token/source changed; retain actual owner input');
            }, undefined, undefined, receipt => {
                const data = JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', conversationId).data);
                delete data.waitHandles;
                delete data.sourceIdentity;
                delete data.continuationError;
                delete data.continuationFailure;
                this.store.run('UPDATE conversation_state SET resource=?,data=? WHERE conversation=?', 'IDLE', JSON.stringify({
                    ...data, continuationAuthorized: false,
                    explicitContinuation: {
                        runId: before.identity.runId, sourceIdentity: before.identity, waitHandles: before.data.waitHandles,
                        ...(before.data.acceptedWaitDirection ? { acceptedWaitDirection: before.data.acceptedWaitDirection } : {}),
                        inputId: receipt.inputId, sourceId: receipt.sourceId, directionRevision: receipt.directionRevision,
                        resultIds: before.results.map(r => r.resultId),
                        ...(before.priorHandoffs.length ? { priorHandoffs: before.priorHandoffs } : {}),
                        ...(publicationDiagnosticDigest ? { publicationDiagnosticDigest } : {}),
                        ...(before.mergeDiagnosticAssignments.length
                            ? { mergeDiagnosticAssignments: before.mergeDiagnosticAssignments }
                            : {}),
                        ...(before.ordinaryDiagnosticFence
                            ? {
                                ordinaryDiagnosticFence: before.ordinaryDiagnosticFence,
                                ordinaryDiagnosticInputDigest: ordinaryWaitDiagnosticInputDigest(this.store, receipt.inputId)
                            }
                            : {})
                    }
                }), conversationId);
            });
    }
    private assignmentModelRequest(id: string, fallback: import('../pi/session.js').PiModelSelection,
        parentMode: import('./interaction-types.js').ConversationModelMode): import('./interaction-types.js').ConversationModelRequest {
        this.assertOpen();
        const assignment = this.store.one('SELECT * FROM conversation_assignments WHERE id=?', id);
        if (!assignment || assignment.state === 'CANCELLED')
            throw Error('APPLICATION_MODEL_UNAVAILABLE: assigned task unavailable');
        this.assertTarget(assignment.target);
        const data = JSON.parse(assignment.data), sourceRun = data.source?.runId ? this.store.one('SELECT data FROM runs WHERE id=?', data.source.runId) : null;
        const sourceData = sourceRun ? JSON.parse(sourceRun.data) : {};
        const sourceMode = Object.hasOwn(sourceData, 'conversationModelMode') ? captureConversationMode(sourceData.conversationModelMode) : undefined;
        if (!Object.hasOwn(data, 'modelBinding')) {
            if (sourceMode?.kind === 'application' || parentMode.kind === 'application')
                throw Error('APPLICATION_MODEL_UNAVAILABLE: retained assignment requires its original explicit route');
            return { model: fallback };
        }
        const binding = captureAssignmentModelBinding(data.modelBinding), mode = binding.mode;
        if (binding.inheritedFrom && (binding.inheritedFrom.conversationId !== assignment.source_conversation ||
            sourceMode?.kind !== 'application' || sourceMode.choiceRevision !== binding.inheritedFrom.choiceRevision))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: assignment model origin changed');
        if (mode.kind === 'application') {
            if (!this.applicationModelResolver)
                throw Error('APPLICATION_MODEL_UNAVAILABLE: assignment resolver absent');
            const retained = assignment.work && data.operation === 'change' ? this.getWorkApplicationModelBaseline(assignment.work) : undefined;
            const choice = this.getConversationModelChoice(assignment.target);
            if (!retained && (choice.kind !== 'managed' || choice.revision !== mode.choiceRevision))
                throw Error('APPLICATION_MODEL_UNAVAILABLE: assignment target model changed');
            return { applicationConversation: { version: 1, choiceRevision: mode.choiceRevision } };
        }
        if (parentMode.kind !== 'explicit' || mode.provider !== fallback.provider || mode.modelId !== fallback.modelId)
            throw Error('APPLICATION_MODEL_UNAVAILABLE: assignment needs its matching explicit model route');
        const choice = this.getConversationModelChoice(assignment.target);
        if (choice.kind === 'managed' || choice.kind === 'legacy-external' && !matchesExternalModel(choice, mode))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: external assignment target changed');
        return { model: fallback };
    }
    private async resolveConversationOperation(options: import('./interaction-types.js').RunConversationOptions, validateRecipe?: () => void,
        mode?: 'direct' | 'retry' | 'goal'): Promise<import('./interaction-types.js').ResolvedConversationOptions> {
        const interruptedRetry = mode === 'retry';
        const cid = options.conversationId;
        this.assertOpen();
        this.assertTarget(cid, interruptedRetry);
        options.signal?.throwIfAborted();
        const snapshot = () => {
            const view = this.interactions.inspect(cid), choice = this.getConversationModelChoice(cid);
            const work = view.workId
                ? this.store.one('SELECT data,state,epoch,generation FROM works WHERE id=?', view.workId)
                : null, data = work ? JSON.parse(work.data) : {};
            const mode = Object.hasOwn(data, 'conversationModelMode') ? captureConversationMode(data.conversationModelMode) : null;
            const state = JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data);
            return {
                generation: view.generation, direction: view.directionRevision, project: view.projectId, state: view.state, work: view.workId, choice, mode,
                history: view.historyRef, native: view.nativeSessionId, workVersion: work ? [work.state, work.epoch, work.generation] : null,
                wait: view.state === 'WAITING' ? {
                    runId: state.runId, identity: state.sourceIdentity, handles: state.waitHandles, authorized: state.continuationAuthorized,
                    pendingOwnerDeliveries: state.pendingOwnerDeliveries,
                    results: Array.isArray(state.waitHandles) ? state.waitHandles.map((id: string) => {
                        const a = this.store.one('SELECT * FROM conversation_assignments WHERE id=?', id);
                        return [a, a
                            ? this.store.one("SELECT id FROM conversation_results WHERE conversation=? AND json_extract(data,'$.assignmentId')=? ORDER BY rowid DESC LIMIT 1",
                                a.target, id)
                            : null];
                    }) : null
                } : null,
                continuation: state.explicitContinuation ?? null,
                ownerDirection: this.store.one('SELECT * FROM conversation_directions WHERE conversation=? AND revision=?', cid, view.directionRevision),
                inputs: this.store.all("SELECT i.*,s.conversation AS sourceConversation,s.origin AS sourceOrigin FROM conversation_inputs i JOIN sources s ON s.id=i.source WHERE i.conversation=? AND i.state IN ('QUEUED','NATIVE_PENDING','INITIAL_RESERVED','RECONCILIATION_REQUIRED') ORDER BY i.rowid",
                    cid)
            };
        };
        const before = snapshot();
        if (before.state === 'WAITING' && isWorkSettlementUnconfirmed(before.workVersion?.[0]))
            throw new ControllerError('WAIT_SETTLEMENT_UNCONFIRMED', 'Original waiting work needs execution and cleanup reconciliation',
                'Open /work ' + before.work + ' to inspect the original work', before.work ?? undefined);
        let fingerprint = hash(before);
        let queue = prepareInputQueue(this.store, cid);
        const requested = options.initialInputId;
        if (requested !== undefined && queue.appliedInputIds.includes(requested))
            throw Error('This governed input was already applied. Select a pending request instead.');
        let admissionInputId = requested ?? queue.pending.find(input => input.state === 'QUEUED')?.id;
        const retainedWait = !interruptedRetry && before.state === 'IDLE' && admissionInputId !== undefined &&
            before.continuation?.inputId === admissionInputId;
        const selected = before.inputs.find(input => input.id === admissionInputId);
        if (!retainedWait && selected?.text.startsWith(explicitWaitResultPrefix) &&
            JSON.parse(selected.sourceOrigin)?.kind === 'agent-conversation-input')
            throw Error('Original WAIT receipt required to deliver a retained dependency result');
        let waitProof = retainedWait ? queuedWaitContinuation(this.store, cid, admissionInputId) : undefined;
        if (retainedWait && !waitProof) throw Error('Retained dependency result changed or is unavailable; reopen /inputs');
        if (before.project && !this.options.runtimeProfile)
            throw Error('Explicit runtime profile required for project conversation');
        const projectDirectory = before.project ? requireProjectDirectory(this.registeredProject(before.project).root) : undefined;
        const assignedDirectory = selected && JSON.parse(selected.data)?.assignedDirectory;
        if (assignedDirectory !== undefined && (!projectDirectory || projectDirectoryDigest(projectDirectory) !== assignedDirectory))
            throw new ProjectDirectoryUnavailable();
        const assertModelCurrent = () => {
            validateRecipe?.();
            this.assertOpen();
            this.assertTarget(cid, interruptedRetry);
            options.signal?.throwIfAborted();
            assertOrdinaryWaitDiagnosticCurrent(this.store, cid, admissionInputId, waitProof?.retryOf);
            if (waitProof && queuedWaitContinuation(this.store, cid, admissionInputId!)?.digest !== waitProof.digest)
                throw Error('Retained dependency result changed before dispatch; reopen /inputs');
            if (this.interactionQuiesced || hash(snapshot()) !== fingerprint)
                throw Error('APPLICATION_MODEL_UNAVAILABLE: conversation target/model/input changed during resolution');
            queue.assertDeliveryCurrent();
            if (projectDirectory) requireProjectDirectory(projectDirectory.root, projectDirectory);
        };
        // A refusal is a diagnostic for a direct resume. Automatic and goal
        // continuations cannot turn it into a fresh publication request.
        let diagnostic = waitProof?.publicationDiagnostic;
        let assertPublicationCurrent: (() => void) | undefined;
        const waiting = before.wait?.results;
        if (mode === 'direct' && !admissionInputId && waiting?.length === 1 && waiting[0][0]?.state === 'UNAVAILABLE' &&
            JSON.parse(waiting[0][0].data).operation === 'effect-publication') {
            const outcome = originalFailedWaitOutcome(this.store, cid, waiting[0][0].id, 'direct');
            if (outcome.state === 'deliverable') diagnostic = outcome.publicationDiagnostic;
        }
        if (diagnostic) {
            if (mode !== 'direct' || options.manual || !this.publicationProjectAllowed(before.project, diagnostic.projectId))
                throw Error('Original publication diagnostic requires explicit continuation with current project authority');
            assertPublicationCurrent = await this.publicationWaitGuard(diagnostic);
            assertPublicationCurrent();
            assertModelCurrent();
        }
        const { model: explicit, applicationConversation, ...common } = options;
        const finish = (model: import('../pi/session.js').PiModelSelection, modelMode: import('./interaction-types.js').ConversationModelMode): import('./interaction-types.js').ResolvedConversationOptions => {
            const assertBinding = () => {
                assertModelCurrent();
                assertPublicationCurrent?.();
                if (diagnostic && diagnostic.modelIdentity !== hash(modelConfigurationIdentity(model)))
                    throw Error('Original publication diagnostic requires the original model configuration');
                if (modelMode.kind === 'application' && before.choice.kind === 'managed')
                    this.assertApplicationModelSource(model, before.choice);
            };
            assertBinding();
            let supersedeWait: import('./interaction-types.js').ResolvedConversationOptions['supersedeWait'];
            if (!options.manual) {
                let continuation: { inputId: string; sourceId: string } | undefined;
                const selected = before.inputs.find(input => input.state === 'QUEUED' && input.id === admissionInputId);
                const direction = before.ownerDirection, wait = before.wait;
                const origin = selected && JSON.parse(selected.sourceOrigin);
                // Only direct owner entry can select a request carried from the
                // preceding change. Its submitted generation belongs to that work.
                const pending = wait && mode === 'direct' && queue.pending.find(row => row.id === admissionInputId);
                const owner = selected && selected.sourceConversation === cid &&
                    origin.kind === 'owner-conversation-input' && origin.uid === process.getuid?.() && direction?.source === selected.source &&
                    JSON.parse(direction.data).inputId === selected.id && (selected.generation === before.generation ||
                        pending && carriedOwnerDelivery(this.store, pending, {
                            conversationId: cid, projectId: before.project, workId: before.work, generation: before.generation
                        }, wait));
                if (before.state === 'WAITING' && owner) {
                    if (!wait?.authorized || !wait.identity || wait.identity.conversationId !== cid || wait.identity.workId !== before.work ||
                        wait.identity.runId !== wait.runId || wait.identity.generation !== before.generation || !Array.isArray(wait.handles) ||
                        !wait.handles.length)
                        throw Error('WAIT owner supersession needs the original authorized wait token');
                    supersedeWait = (inputId, newRunId) => {
                        assertBinding();
                        if (inputId !== selected.id)
                            throw Error('WAIT owner input changed before reservation');
                        const data = JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data);
                        delete data.waitHandles;
                        delete data.sourceIdentity;
                        delete data.continuationError;
                        delete data.continuationFailure;
                        this.store.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify({
                            ...data, continuationAuthorized: false,
                            supersededContinuation: {
                                runId: wait.runId, sourceIdentity: wait.identity, waitHandles: wait.handles, inputId,
                                sourceId: selected.source, directionRevision: before.direction, newRunId
                            }
                        }), cid);
                        return { replaced: wait.identity };
                    };
                }
                else if (waitProof) {
                    continuation = before.continuation;
                }
                else if (options.initialInputId === undefined) {
                    const receipt = this.explicitWaitContinuation(cid, diagnostic?.digest);
                    if (before.state === 'WAITING' && !receipt)
                        throw Error('WAIT continuation unavailable; retain original authorization and results');
                    if (receipt) {
                        continuation = receipt;
                        admissionInputId = receipt.inputId;
                        const after = snapshot();
                        queue = prepareInputQueue(this.store, cid);
                        fingerprint = hash(after);
                        waitProof = queuedWaitContinuation(this.store, cid, receipt.inputId);
                        if (!waitProof)
                            throw Error('Retained dependency result changed before admission; reopen /inputs');
                        if (after.continuation?.mergeDiagnosticAssignments && !waitProof.hasMergeDiagnostics)
                            throw Error('Original PR source diagnostic changed before admission');
                    }
                }
                else if (before.state === 'WAITING')
                    throw Error('WAIT input lacks current owner attribution; retain original authorization');
                if (continuation) {
                    const { inputId: expectedInputId, sourceId } = continuation;
                    admissionInputId = expectedInputId;
                    supersedeWait = (inputId, newRunId) => {
                        assertBinding();
                        const data = JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data);
                        const receipt = data.explicitContinuation;
                        if (!waitProof || inputId !== expectedInputId || receipt?.inputId !== inputId || receipt.sourceId !== sourceId)
                            throw Error('WAIT successor input changed before reservation');
                        this.store.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify({
                            ...data,
                            explicitContinuation: { ...receipt, newRunId }
                        }), cid);
                        return waitProof.bindDelivery?.(newRunId);
                    };
                }
            }
            // Dispatch exactly the request whose source and directory were checked.
            if (admissionInputId !== undefined) common.initialInputId = admissionInputId;
            return {
                ...common, model, modelMode, projectDirectory, assertModelCurrent: assertBinding,
                pendingInputIds: queue.pending.map(input => input.id),
                ...(assertPublicationCurrent ? { assertPublicationCurrent } : {}), ...(supersedeWait ? { supersedeWait } : {})
            };
        };
        if (applicationConversation) {
            if (before.choice.kind !== 'managed' || before.choice.revision !== applicationConversation.choiceRevision || !this.applicationModelResolver)
                throw Error('APPLICATION_MODEL_UNAVAILABLE: exact managed target choice and installed resolver required');
            const model = captureNativeModelSelection(await this.applicationModelResolver.resolveConversation({
                conversationId: cid,
                generation: before.generation, choiceRevision: applicationConversation.choiceRevision
            }));
            assertModelCurrent();
            this.assertApplicationModelSource(model, before.choice);
            if (before.state === 'WAITING') {
                if (!before.history || !before.native || !before.work)
                    throw Error('WAIT native history unavailable; preserve pending continuation');
                await this.validatePredecessor(before.work);
                await this.interactions.history(cid);
                assertModelCurrent();
            }
            return finish(model, { kind: 'application', ...applicationConversation });
        }
        if (!explicit)
            throw Error('APPLICATION_MODEL_UNAVAILABLE: explicit recipe required');
        if (before.choice.kind === 'managed' || before.mode?.kind === 'application' && !(before.choice.kind === 'legacy-external' && before.choice.revision > before.mode.choiceRevision))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: application target requires its exact binding; save a new external choice before changing mode');
        if (before.choice.kind === 'legacy-external' && !matchesExternalModel(before.choice, explicit))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: explicit recipe differs from selected external target');
        if (before.state === 'WAITING' && before.mode?.kind === 'explicit' &&
            (before.mode.provider !== explicit.provider || before.mode.modelId !== explicit.modelId))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: retained wait requires its matching explicit route');
        assertModelCurrent();
        if (before.state === 'WAITING') {
            if (!before.history || !before.native || !before.work)
                throw Error('WAIT native history unavailable; preserve pending continuation');
            await this.validatePredecessor(before.work);
            await this.interactions.history(cid);
            assertModelCurrent();
        }
        return finish(explicit, { kind: 'explicit', provider: explicit.provider, modelId: explicit.modelId });
    }
    runConversation(options: import('./interaction-types.js').RunConversationOptions) {
        return this.admitConversation(options, 'direct');
    }
    private admitConversation(options: import('./interaction-types.js').RunConversationOptions, mode: 'direct' | 'goal', validate?: () => void) {
        this.assertOpen();
        this.assertExecutionAdmission();
        options = captureConversationOptions(options);
        this.assertOpen();
        this.assertTarget(options.conversationId);
        if (this.interactionQuiesced)
            throw new Error('Interaction host admission quiesced; input remains queued');
        return this.ordinary.run(options, undefined, mode, validate);
    }
    private get ordinary(): Ordinary {
        return this.ordinaryCore ??= new Ordinary({
            busyWork: id => this.integrationGrantBusy(id), goals: this.goals, store: this.store, interactions: this.interactions,
            capacity: this.capacity, completed: this.completed, options: this.options,
            assertApplicationSource: (model, desired) => this.assertApplicationModelSource(model, desired),
            resolveOperation: (request, validateRecipe, mode) => this.resolveConversationOperation(request, validateRecipe, mode),
            assignmentModelRequest: (id, fallback, mode) => this.assignmentModelRequest(id, fallback, mode), assertOpen: () => {
                this.assertOpen();
                this.assertExecutionAdmission();
                if (this.interactionQuiesced)
                    throw new Error('Interaction admission quiesced');
            },
            // Shutdown joins already admitted assignment publication before releasing the store.
            assertSettlementOwner: () => {
                this.releaseOwner.assertCurrent();
                this.assertExecutionAdmission();
            },
            assertTarget: (cid, interruptedRetry) => this.assertTarget(cid, interruptedRetry), entry: r => this.entry(r),
            patchRun: (r, p, d) => this.patchRun(r, p, d), register: (w, h) => {
                if (this.active.has(w))
                    throw new Error('Work busy');
                let done: () => void;
                h.done = new Promise<void>(resolve => done = resolve);
                (h as typeof h & {
                    settle: () => void;
                }).settle = () => done();
                this.active.set(w, Object.assign(h, { ordinaryProducer: true as const }));
            }, unregister: w => {
                (this.active.get(w) as Active & {
                    settle?: () => void;
                })?.settle?.();
                this.active.delete(w);
            }, ownerRootProfile: () => this.effects.ownerRootProfile(),
            activateEffects: (w, inAdmission) => this.effects.activateOwnerRoot(w, undefined, inAdmission),
            effectContext: w => this.effects.grantContext(w),
            effectControls: (identity, onQueue) => ({
                merge: async (input: {
                    reviewedAssignmentId: string;
                    targetId: string;
                    branchOperationId: string;
                }) => {
                    const receipt = await this.effects.merges.queue(input, identity, () => this.entry(identity.runId));
                    onQueue(receipt);
                    return receipt;
                }, publishContribution: (input: {
                    resourceId: string;
                    revisionId: string;
                    targetId: string;
                }) => {
                    const receipt = this.publicationEngine.queueContribution(input, identity, () => this.entry(identity.runId));
                    if (receipt.state === 'QUEUED')
                        onQueue(receipt);
                    return receipt;
                }, publish: (input: {
                    targetId: string;
                    action: import('../platform/github-publication.js').PublicationAction;
                    reviewedAssignmentId?: string;
                }) => {
                    const receipt = this.publicationEngine.queue(input, identity, () => this.entry(identity.runId));
                    if (receipt.state === 'QUEUED')
                        onQueue(receipt);
                    return receipt;
                }, ...(this.options.effectsProfile ? {
                    integrate: async (input: {
                        reviewedAssignmentId: string;
                        targetId: string;
                        previousOperationId?: string;
                    }) => {
                        const receipt = await this.effects.queueIntegration(input, identity, () => this.entry(identity.runId));
                        onQueue(receipt);
                        return receipt;
                    }
                } : {}), effectInspect: (input: {
                    operationId: string;
                }) => {
                    const row = this.store.one('SELECT data FROM effect_operations WHERE id=?', input.operationId);
                    if (row && JSON.parse(row.data).kind === 'github-merge')
                        return this.effects.merges.scopedInspect(input.operationId, identity, () => this.entry(identity.runId));
                    return row && JSON.parse(row.data).kind === 'publication'
                        ? this.publicationEngine.scopedInspect(input.operationId, identity, () => this.entry(identity.runId))
                        : this.effects.scopedInspect(input.operationId, identity, () => this.entry(identity.runId));
                }, effectReconcile: (input: {
                    operationId: string;
                }, signal?: AbortSignal) => {
                    const row = this.store.one('SELECT data FROM effect_operations WHERE id=?', input.operationId);
                    if (row && JSON.parse(row.data).kind === 'github-merge')
                        return this.effects.merges.scopedReconcile(input.operationId, identity, () => this.entry(identity.runId), signal);
                    if (!row || JSON.parse(row.data).kind !== 'publication')
                        return this.effects.scopedReconcile(input.operationId, identity, () => this.entry(identity.runId));
                    const parent = this.active.get(identity.workId);
                    if (!parent)
                        throw Error('Actual live reconciliation caller required');
                    return this.publicationEngine.scopedReconcile(input.operationId, identity, () => this.entry(identity.runId),
                        AbortSignal.any([parent.abort.signal, ...(signal ? [signal] : [])]));
                }
            }), launchEffect: async (assignment, model) => {
                const a = this.store.one('SELECT * FROM conversation_assignments WHERE id=?', assignment);
                if (!a)
                    throw Error('Retained effect assignment required');
                this.assertTarget(a.target);
                const publication = JSON.parse(a.data).operation === 'effect-publication', merge = JSON.parse(a.data).operation === 'effect-merge';
                const subject = () => merge
                    ? this.effects.merges.operationWork(assignment)
                    : publication ? this.publicationEngine.operationWork(assignment) : this.effects.operationWork(assignment);
                const work = subject(), before = this.work(work);
                const token = hash([a, work, before.source, before.epoch, before.generation, subjectRoleModel(this.store, work)]);
                const current = publication ? this.active.get(work) : undefined;
                if (current?.done)
                    await current.done;
                if (this.interactionQuiesced)
                    throw Error('Interaction admission quiesced');
                const now = this.work(subject()), latest = this.store.one('SELECT * FROM conversation_assignments WHERE id=?', assignment);
                if (hash([latest, now.id, now.source, now.epoch, now.generation, subjectRoleModel(this.store, now.id)]) !== token)
                    throw Error('Effect subject/assignment changed while waiting for its producer');
                if (merge)
                    return this.effects.merges.runQueued(assignment);
                const operation = this.retainedWorkModelOperation(work, model);
                return publication ? this.publicationEngine.runQueued(assignment, operation) : this.effects.runQueued(assignment, operation);
            }, settleBudget: r => this.settleBudget(r), history: (r, f, i) => this.recordHistory(r, f, i),
            checkpoint: (r, c) => this.recordNativeCheckpoint(r, c), modelDispatch: (r, c) => this.recordModelDispatch(r, c),
            observe: (r, d) => this.observeOperation(r, d), reconcile: (r, w) => this.reconcileRun(r, w),
            validateHistory: w => this.validatePredecessor(w),
            cancelAssignment: (assignmentId, reason, actor) => this.cancelProvenance({ assignmentId, reason, actor }),
            verificationEvidence: work => this.changes.readVerificationEvidence(work),
            inspectResult: work => this.changes.readResult(work),
            assignmentOwnerAction: (work, prospectiveHeldInput) => this.changes.inspectAssignmentOwnerAction(work, prospectiveHeldInput),
            launchChange: async (assignmentId, request, directory) => {
                if (this.interactionQuiesced)
                    throw new Error('Interaction admission quiesced');
                const assignment = this.store.one('SELECT * FROM conversation_assignments WHERE id=?', assignmentId);
                const inputAdmission = captureGovernedAssignmentInput(this.store, assignmentId);
                this.assertTarget(assignment.target);
                const data = JSON.parse(assignment.data), source = this.store.one('SELECT raw FROM sources WHERE id=?', data.instructionsSource);
                validateContextAssignmentLaunch(this.store, assignmentId);
                if (['CANCELLED', 'RECOVERY_READY'].includes(assignment.state))
                    throw new Error('Assigned task requires explicit queued reentry before dispatch');
                propagateRecoveredOwnerSources(this.store, assignmentId);
                effectiveAssignmentAuthority(this.store, assignmentId);
                if (assignment.work) {
                    const retained = this.work(assignment.work);
                    if (retained.project !== data.projectId)
                        throw new Error('Retained assigned project changed');
                    const baseline = this.getWorkApplicationModelBaseline(retained.id);
                    if (!!baseline !== !!request.applicationConversation)
                        throw Error('APPLICATION_MODEL_UNAVAILABLE: retained governed model mode differs');
                    if (!baseline && !request.model)
                        throw Error('APPLICATION_MODEL_UNAVAILABLE: retained explicit recipe required');
                    consumeGovernedAssignmentInput(this.store, assignmentId, retained.id, inputAdmission);
                    return baseline
                        ? this.changes.drive({ workId: retained.id, applicationModel: { version: 1, baselineRevision: baseline.revision } }, directory)
                        : this.changes.drive({ workId: retained.id, model: request.model! }, directory);
                }
                const input = this.store.one('SELECT * FROM conversation_inputs WHERE id=?', data.inputId);
                if (!input || input.state !== 'QUEUED' || this.interactions.inspect(assignment.target).directionRevision !== data.observedTargetRevision)
                    throw new Error('Assigned instructions conflicted with newer target direction; revalidate actual source');
                const choice = this.getConversationModelChoice(assignment.target);
                const baseline = request.applicationConversation
                    ? captureWorkModelBaseline({
                        version: 1, revision: 1, choice: validateModelChoice(choice),
                        source: { kind: 'conversation', conversationId: assignment.target, choiceRevision: request.applicationConversation.choiceRevision }
                    })
                    : undefined;
                const preparation = { conversationId: assignment.target };
                this.assignmentPreparations.add(preparation);
                let begun: Awaited<ReturnType<ChangeCore['begin']>>;
                try {
                    begun = await this.changes.begin({
                        projectId: data.projectId, request: source.raw,
                        ...(baseline ? { applicationModelBaseline: baseline } : {})
                    },
                        {
                            kind: 'agent-governed-assignment', actor: data.source, delegationRoot: data.delegationRoot,
                            sourceEvent: data.instructionsSource, conversationId: assignment.target, assignmentId
                        }, directory, inputAdmission);
                } finally { this.assignmentPreparations.delete(preparation); }
                validateContextAssignmentLaunch(this.store, assignmentId, 'captured');
                if (this.store.one('SELECT work FROM conversation_assignments WHERE id=?', assignmentId)?.work !== begun.workId)
                    throw new Error('Original assignment work changed during capture; inspect retained work');
                if (this.store.one('SELECT state FROM conversation_assignments WHERE id=?', assignmentId).state === 'CANCELLED')
                    throw new Error('Assigned task cancelled during capture');
                if (this.store.one('SELECT work FROM conversation_state WHERE conversation=?', assignment.target)?.work !== begun.workId)
                    throw new Error('Original assignment target changed during capture; inspect retained work');
                if (!begun.baseVersion) {
                    if (begun.state === 'ACTIVE')
                        retireFailedAssignmentInput(this.store, assignmentId, begun.workId, inputAdmission);
                    return begun;
                }
                consumeGovernedAssignmentInput(this.store, assignmentId, begun.workId, inputAdmission);
                if (baseline)
                    return this.changes.drive({ workId: begun.workId, applicationModel: { version: 1, baselineRevision: baseline.revision } });
                if (!request.model)
                    throw Error('APPLICATION_MODEL_UNAVAILABLE: assigned explicit recipe absent');
                return this.changes.drive({ workId: begun.workId, model: request.model });
            }
        });
    }
    private get changes() {
        return this.changeCore ??= new ChangeCore({
            store: this.store, options: this.options, state: this.state, assertOwner: () => { this.releaseOwner.assertCurrent(); },
            assertApplicationSource: model => this.assertApplicationModelSource(model), assertOpen: () => this.assertOpen(),
            assertApplicationAdmission: (work, recovery) => {
                if (work) {
                    this.assertWorkTarget(work);
                    this.effects.assertActivated(work, recovery);
                }
                else
                    this.assertExecutionAdmission();
            },
            projectDirectory: (id, expected) => requireProjectDirectory(this.registeredProject(id).root, expected),
            admit: (p, k, r, invocation, baseline, limits, initialize) =>
                this.admit(p, k, r, undefined, 'work', invocation, baseline, undefined, { limits, initialize }),
            applicationModelResolverInstalled: () => !!this.applicationModelResolver, resolveApplicationRole: request => {
                this.assertOpen();
                this.assertExecutionAdmission();
                if (!this.applicationModelResolver)
                    throw Error('APPLICATION_MODEL_UNAVAILABLE: application model resolver is not installed');
                return this.applicationModelResolver.resolveRole(request);
            }, entry: id => this.entry(id), patchRun: (i, p, d) => this.patchRun(i, p, d), settleBudget: id => this.settleBudget(id),
            acquireCapacity: request => {
                if (this.interactionQuiesced)
                    throw new Error('Interaction admission quiesced');
                return this.capacity.acquire(request);
            }, allocateRole: options => this.interactions.allocateRole(options), nativeLifecycle: this.interactions.lifecycle,
            sourceImpacts: (w, presentOrigin) => this.interactions.impacts(w, presentOrigin),
            roleContinuationInputs: (identity, manager) => this.interactions.roleContinuationInputs(identity, manager),
            coordination: identity => {
                const project = this.work(identity.workId).project;
                const { wait, ...strict } = coordination({
                    store: this.store, interactions: this.interactions, identity, entry: () => this.entry(identity.runId),
                    delegation: { projectIds: project ? [project] : [], maxAssignments: 0, rootWorkId: identity.workId }, launch: () => {
                        throw new Error('Strict roles do not dispatch unplanned assignments');
                    }, onWait: () => {
                        throw new Error('WAIT unavailable to strict roles');
                    }
                });
                return strict;
            }, nativeCleanup: (identity, receipt) => this.interactions.cleanup(identity, receipt), register: (w, h) => {
                this.assertWorkTarget(w);
                if (this.active.has(w))
                    throw new Error('Work busy');
                let settle: () => void;
                h.done = new Promise<void>(resolve => {
                    settle = resolve;
                });
                (h as typeof h & {
                    settle: () => void;
                }).settle = () => settle();
                this.active.set(w, h);
            }, unregister: w => {
                (this.active.get(w) as (Active & {
                    settle?: () => void;
                }) | undefined)?.settle?.();
                this.active.delete(w);
            }, busy: w => this.active.has(w), managedOperationActive: w => this.hasManagedSupervisor(w), cancel: async (w) => {
                await this.cancelWork({ workId: w });
            }, reconcile: (r, w) => this.reconcileRun(r, w), recordHistory: (r, f, i) => this.recordHistory(r, f, i),
            recordModelDispatch: (r, c) => this.recordModelDispatch(r, c), observe: (r, d) => this.observeOperation(r, d)
        });
    }
    recoverChanges() {
        this.changes.recover();
        this.capacity.recover();
        this.interactions.recover();
        this.goals.recoverCancelledInputs();
        this.effects.recover();
        const interrupted = reconcileInterruptedGovernedAssignments(this.store);
        for (const coordinator of interrupted) this.interactions.assignmentChanged(coordinator);
        if (interrupted.length) this.goals.observeDependencies();
    }
    async recoverSourceSnapshotHolds() { return this.sourceActions.restorePhysicalHolds(); }
    private effectsCore: Effects | undefined;
    private sourcePreviewCore: SourceBranchPreviewRuntime | undefined;
    private sourceProposalCore: SourceSnapshotProposals | undefined;
    private sourceActionCore: SourceSnapshotActions | undefined;
    private get sourceActions(): SourceSnapshotActions {
        return this.sourceActionCore ??= new SourceSnapshotActions({
            store: this.store, home: this.options.installationHome, owner: this.releaseOwner, proposals: this.sourceProposals,
            capacityLimit: this.capacity.limit, busy: work => this.active.has(work) || this.effects.hasActiveWork(work), assertOpen: () => this.assertOpen(),
            ownsRun: (work, operationId, runId) => {
                const active = this.active.get(work);
                return active?.sourceSnapshotRun?.operationId === operationId && active.sourceSnapshotRun.runId === runId;
            },
            assertSourceInput: input => this.changes.assertSourceSaveInput(input), settleBudget: run => this.settleBudget(run),
            patchRun: (run, phase, data) => this.patchRun(run, phase, data), cancelUnadmittedRun: run => this.capacity.cancelUnadmittedRun(run)
        });
    }
    private get sourceProposals(): SourceSnapshotProposals {
        return this.sourceProposalCore ??= new SourceSnapshotProposals({
            store: this.store, home: this.options.installationHome, changes: this.changes, previews: this.sourcePreviews,
            route: this.options.sourceGitRoute ?? Object.freeze({ kind: 'unavailable', reason: 'unsupported-operator-route' }),
            profile: input => this.effects.sourcePreparationProfile(input), profileRecipe: () => this.options.effectsProfile ?? null,
            assertOpen: () => this.assertOpen()
        });
    }
    prepareSourceSnapshot(input: { workId: string; destinationBranch: string }, controls?: SourceSnapshotPreparationControls) {
        this.assertOpen();
        return this.sourceProposals.prepare(input, controls);
    }
    inspectSourceSnapshotProposal(input: { workId: string; proposalId: string }, controls?: { signal?: AbortSignal }) {
        this.assertOpen();
        return this.sourceProposals.inspect(input, controls);
    }
    openSourceSnapshotPublication(input: { workId: string; proposalId: string; expectedArtifactHash?: string }, controls?: { signal?: AbortSignal }) {
        this.assertOpen();
        return this.sourceProposals.openPublication(input, controls);
    }
    listSourceSnapshotProposals(input: { workId: string; after?: string; limit?: number }) { this.assertOpen(); return this.sourceProposals.list(input); }
    inspectSourceSnapshotProposalOperation(input: { workId: string; proposalId: string; expectedArtifactHash?: string }) {
        this.assertOpen(); return this.sourceActions.inspectProposalOperation(input);
    }
    inspectSourceSnapshotOperation(input: { operationId: string }) { this.assertOpen(); return this.sourceActions.inspect(input.operationId); }
    listSourceSnapshotOperations(input?: SourceSnapshotRecordPage) { this.assertOpen(); return this.sourceActions.list(input); }
    sourceSnapshotProfileSuggestion(): EffectsProfile | null {
        this.assertOpen(); return this.options.effectsProfile ? structuredClone(this.options.effectsProfile) : null;
    }
    reviewSourceSnapshotSave(input: { workId: string; proposalId: string }, controls: { profile?: EffectsProfile; signal?: AbortSignal } = {}) {
        this.assertOpen(); return this.sourceActions.review(input, controls);
    }
    adoptSourceSnapshotSave(input: { workId: string; proposalId: string; expectedReviewFingerprint: string },
        controls: { profile?: EffectsProfile; signal?: AbortSignal; validate: () => void; onAllocated?: (id: string) => void }) {
        this.assertOpen(); return this.sourceActions.adopt(input, controls);
    }
    sendSourceSnapshotSave(operationId: string, controls: { profile?: EffectsProfile; signal?: AbortSignal; validate: () => void }) {
        this.assertOpen(); return this.effects.dispatchSourceSnapshot(operationId, controls);
    }
    reviewSourceSnapshotResult(operationId: string, controls: { profile?: EffectsProfile; signal?: AbortSignal } = {}) {
        this.assertOpen(); return this.sourceActions.reviewReconciliation(operationId, controls);
    }
    checkSourceSnapshotResult(input: { operationId: string; expectedReviewFingerprint: string },
        controls: { profile?: EffectsProfile; signal?: AbortSignal; validate: () => void }) {
        this.assertOpen(); return this.effects.reconcileSourceSnapshot(input, controls);
    }

    private get sourcePreviews() {
        return this.sourcePreviewCore ??= new SourceBranchPreviewRuntime(this.store, this.options.installationHome, this.releaseOwner);
    }
    private get effects(): Effects {
        return this.effectsCore ??= new Effects({
            sourceActions: () => this.sourceActions,
            currentContributionSnapshot: resourceId => this.contributions.currentPublicationSummary(resourceId),
            contributionSnapshot: input => this.contributions.resolvePublication(input), store: this.store, options: this.options,
            changes: this.changes, interactions: this.interactions, capacity: this.capacity, assertOpen: () => this.assertOpen(),
            assertInteractionAdmission: () => {
                this.assertOpen();
                this.assertExecutionAdmission();
                if (this.interactionQuiesced)
                    throw Error('Interaction admission quiesced');
            }, assertOwnerConfigurationAdmission: () => {
                this.assertOpen();
                this.assertNoApplicationMutation();
                if (this.interactionQuiesced)
                    throw Error('Interaction admission quiesced');
            }, busy: w => this.active.has(w), register: (w, h) => {
                if (this.active.has(w))
                    throw Error('Work busy');
                let settled: () => void;
                h.done = new Promise<void>(resolve => settled = resolve);
                (h as typeof h & {
                    settle: () => void;
                }).settle = () => settled();
                this.active.set(w, h);
            }, unregister: (w, handle) => {
                if (handle && this.active.get(w) !== handle) return;
                (this.active.get(w) as Active & {
                    settle?: () => void;
                })?.settle?.();
                this.active.delete(w);
            }, settleBudget: r => this.settleBudget(r), patchRun: (r, p, d) => this.patchRun(r, p, d)
        });
    }
    private ownerConfigurationRecovered = false;
    private get configurationEngine() {
        const engine = this.effects.configurations;
        if (this.managementOnly && !this.ownerConfigurationRecovered) {
            for (const run of this.store.all("SELECT * FROM runs WHERE phase NOT IN ('SETTLED','INTERRUPTED')"))
                if (JSON.parse(run.data).kind === 'configuration-http')
                    engine.recoverRun(run);
            engine.recover();
            this.ownerConfigurationRecovered = true;
        }
        return engine;
    }
    inspectRepositoryConfigurationTarget(targetId: string) { this.assertOpen(); return inspectConfigurationTarget(this.store, targetId); }
    listRepositoryConfigurationTargets(options: ConfigurationDiscoveryOptions = {}) { this.assertOpen(); return listConfigurationTargets(this.store, options); }
    inspectRepositoryConfigurationPlanEntry(planId: string) { this.assertOpen(); return inspectConfigurationPlanEntry(this.store, planId); }
    listRepositoryConfigurationPlans(options: ConfigurationDiscoveryOptions = {}) { this.assertOpen(); return listConfigurationPlans(this.store, options); }
    configureRepositoryConfigurationCredential(options: import('./configuration-types.js').RepositoryConfigurationCredential) { return this.configurationEngine.configure(options); }
    registerRepositoryConfigurationTarget(options: import('./configuration-types.js').RegisterRepositoryConfigurationTarget) { return this.configurationEngine.register(options); }
    previewRepositoryConfiguration(options: import('./configuration-types.js').PreviewRepositoryConfiguration) { return this.configurationEngine.preview(options); }
    applyRepositoryConfiguration(options: import('./configuration-types.js').ApplyRepositoryConfiguration) { return this.configurationEngine.apply(options); }
    reconcileRepositoryConfiguration(options: import('./configuration-types.js').RepositoryConfigurationOperation) { return this.configurationEngine.reconcile(options); }
    auditRepositoryConfiguration(options: import('./configuration-types.js').RepositoryConfigurationOperation) { return this.configurationEngine.audit(options); }
    guideRepositoryConfiguration(options: {
        targetId: string;
        branch: string;
        signal?: AbortSignal;
    }) { return this.configurationEngine.guide(options); }
    /** Reading a retained plan must not trigger management-only recovery or settle pending runs. */
    inspectRepositoryConfiguration(planId: string) { return this.effects.configurations.inspect(planId); }
    inspectRepositoryRevisionSource(planId: string) { return this.effects.configurations.revisionSource(planId); }
    private get publicationEngine() { return this.effects.publications; }
    configurePublicationDelegations(configs: readonly PublicationDelegationConfig[]) { return this.publicationEngine.configureDelegations(configs); }
    configurePublicationCredential(options: PublicationCredential) { return this.publicationEngine.configure(options); }
    listPublicationTargets() { return this.publicationEngine.listTargets(); }
    registerPublicationTarget(options: RegisterPublicationTarget) { return this.publicationEngine.register(options); }
    delegatePublication(options: DelegatePublication) { return this.publicationEngine.delegate(options); }
    prepareContributionSummaryPublication(options: {
        resourceId: string;
        revisionId: string;
        targetId: string;
        operationId?: string;
        signal?: AbortSignal;
    }, credential?: PublicationCredential) { return this.publicationEngine.prepareContributionOwner(options, credential); }
    prepareOwnerPublication(options: PrepareOwnerPublication) {
        if (options.workId)
            this.assertWorkTarget(options.workId);
        return this.publicationEngine.prepareOwner(options);
    }
    dispatchPublication(options: {
        operationId: string;
        signal?: AbortSignal;
    }, credential?: PublicationCredential) { this.assertOperationTarget(options.operationId); return this.publicationEngine.dispatch(options, credential); }
    reconcilePublication(options: {
        operationId: string;
        signal?: AbortSignal;
    }, credential?: PublicationCredential) { return this.publicationEngine.reconcile(options, credential); }
    inspectPublication(operationId: string) { return this.publicationEngine.inspect(operationId); }
    listPublications(options: {
        limit?: number;
        before?: string;
    } = {}) { return this.publicationEngine.list(options); }
    inspectRetainedPublication(operationId: string) { return this.publicationEngine.inspectRetained(operationId); }
    inspectPublicationPreparation(operationId: string) { return this.publicationEngine.preparationContext(operationId); }
    inspectPublicationDispatch(operationId: string) { return this.publicationEngine.dispatchContext(operationId); }
    inspectPublicationReconciliation(operationId: string) { return this.publicationEngine.reconciliationContext(operationId); }
    configureHostedIntegrationCredential(options: NormalHostedIntegrationCredential) { this.effects.configureNormalHosted(options); }
    configureMergeCredential(options: MergeCredential) {
        this.assertNoApplicationMutation();
        this.effects.merges.configure(options);
    }
    inspectMergeRegistration(options: import('./merge-types.js').RegisterMergeTarget) { return this.effects.merges.inspectRegistration(options); }
    registerMergeTarget(options: import('./merge-types.js').RegisterMergeTarget, signal?: AbortSignal, validate?: () => void, credential?: MergeCredential) {
        this.assertNoApplicationMutation();
        return this.effects.merges.register(options, signal, validate, credential);
    }
    delegateMerge(options: import('./merge-types.js').DelegateMerge, validate?: () => void) {
        this.assertWorkTarget(options.workId);
        this.assertNoApplicationMutation();
        const captured = this.inspectMergeDelegation(options.workId, options.targetId);
        return this.effects.merges.delegate(options, false, () => {
            if (validate?.() !== undefined)
                throw Error('Synchronous owner merge delegation validation required');
            const current = this.inspectMergeDelegation(options.workId, options.targetId);
            if (!current.eligible || current.fingerprint !== captured.fingerprint)
                throw Error('Original merge delegation context changed or is held');
        });
    }
    inspectMergeDelegation(workId: string, targetId: string) {
        this.assertOpen();
        return this.effects.merges.inspectDelegation(workId, targetId, this.integrationGrantBusy(workId));
    }
    inspectMergeGrantRenewal(workId: string, targetId: string) {
        this.assertOpen();
        return this.effects.merges.inspectDelegation(workId, targetId, this.integrationGrantBusy(workId), 'renewal');
    }
    renewOwnerMerge(input: {
        workId: string;
        targetId: string;
        expectedContext: string;
        reason: string;
    }, validate: () => void) {
        this.assertOpen();
        this.assertNoApplicationMutation();
        const captured = { ...input };
        return this.effects.merges.renew(captured.workId, captured.targetId, captured.expectedContext, captured.reason, validate,
            () => this.integrationGrantBusy(captured.workId));
    }
    inspectMergeReauthorization(operationId: string) {
        this.assertOpen();
        const original = this.effects.merges.inspect(operationId);
        return this.effects.merges.inspectReauthorization(operationId, this.integrationGrantBusy(original.workId));
    }
    reauthorizeOwnerMerge(input: {
        operationId: string;
        expectedContext: string;
        reason: string;
        signal?: AbortSignal;
    }, validate: () => void) {
        this.assertOpen();
        this.assertOperationTarget(input.operationId);
        this.assertNoApplicationMutation();
        const captured = { ...input }, original = this.effects.merges.inspect(captured.operationId);
        return this.effects.merges.reauthorize(captured.operationId, captured.expectedContext, captured.reason, captured.signal, validate,
            () => this.integrationGrantBusy(original.workId));
    }
    listMergeDelegationWorks(targetId: string, options: {
        limit?: number;
        before?: string;
    } = {}) { return this.effects.merges.listDelegationWorks(targetId, options, id => this.integrationGrantBusy(id)); }
    delegateOwnerMerge(input: {
        workId: string;
        targetId: string;
        operationLimit: number;
        notifications: 'allow-merge-notifications';
        expectedContext: string;
    }, validate: () => unknown) {
        this.assertOpen();
        this.assertNoApplicationMutation();
        const captured = { ...input };
        const check = () => {
            if (validate() !== undefined)
                throw Error('Synchronous owner merge delegation validation required');
            const context = this.inspectMergeDelegation(captured.workId, captured.targetId);
            if (!context.eligible || context.fingerprint !== captured.expectedContext)
                throw Error('Original merge delegation context changed or is held; inspect it before another action');
            if (context.existing && context.existing.operationLimit !== captured.operationLimit)
                throw Error('Original merge grant cannot be reset');
            return context;
        };
        const current = check(),
            result = this.delegateMerge({
                workId: captured.workId, targetId: captured.targetId, operationLimit: captured.operationLimit,
                notifications: captured.notifications, scope: current.existing?.scope ?? 'work'
            },
                () => { check(); });
        return { ...result, reused: current.existing !== null };
    }
    listOwnerMergeOriginals(workId: string, targetId: string) { return this.effects.merges.listOwnerOriginals(workId, targetId); }
    listOwnerMergePublications(workId: string, targetId: string, options: {
        limit?: number;
        before?: string;
    } = {}) { return this.effects.merges.listOwnerPublications(workId, targetId, options); }
    inspectOwnerMergePreparation(workId: string, targetId: string, branchOperationId: string) {
        this.assertOpen();
        return this.effects.merges.inspectOwnerPreparation(workId, targetId, branchOperationId, this.integrationGrantBusy(workId));
    }
    prepareOwnerMerge(workId: string, targetId: string, branchOperationId: string, signal?: AbortSignal, validate?: () => void,
        credential?: MergeCredential) {
        this.assertWorkTarget(workId);
        this.assertNoApplicationMutation();
        return this.effects.merges.prepareOwner(workId, targetId, branchOperationId, signal, validate, () => {
            if (this.integrationGrantBusy(workId))
                throw Error('Original merge owner work busy');
        }, credential);
    }
    dispatchMerge(operationId: string, signal?: AbortSignal) {
        this.assertOperationTarget(operationId);
        this.assertNoApplicationMutation();
        return this.effects.merges.dispatch(operationId, signal);
    }
    reconcileMerge(operationId: string, mergedCommit?: string, signal?: AbortSignal) {
        this.assertNoApplicationMutation();
        return this.effects.merges.reconcile(operationId, mergedCommit, signal);
    }
    inspectMergeReconciliation(operationId: string) {
        this.assertOpen();
        const original = this.effects.merges.inspect(operationId);
        return this.effects.merges.inspectReconciliation(operationId, this.integrationGrantBusy(original.workId));
    }
    inspectRetainedMergePreparation(operationId: string) {
        this.assertOpen();
        const original = this.effects.merges.inspect(operationId);
        return this.effects.merges.inspectPreparation(operationId, this.integrationGrantBusy(original.workId));
    }
    inspectMergeDispatch(operationId: string) {
        this.assertOpen();
        const original = this.effects.merges.inspect(operationId);
        return this.effects.merges.inspectDispatch(operationId, this.integrationGrantBusy(original.workId));
    }
    prepareRetainedOwnerMerge(input: {
        operationId: string;
        expectedContext: string;
        signal?: AbortSignal;
    }, validate: () => unknown, credential?: MergeCredential) {
        this.assertOperationTarget(input.operationId);
        this.assertNoApplicationMutation();
        const captured = { ...input };
        const admission = () => {
            const context = this.inspectRetainedMergePreparation(captured.operationId);
            if (!context.eligible || context.fingerprint !== captured.expectedContext)
                throw Error('Original PR merge preparation context changed or is held; review again');
        };
        const publish = (result: import('./merge-types.js').MergeView) => {
            if (settleRecoveredEffectAssignment(this.store, this.interactions, captured.operationId, result))
                this.ordinary.resumeAuthorized();
        };
        return this.effects.merges.prepareRetained(captured.operationId, captured.signal, () => {
            if (validate() !== undefined)
                throw Error('Synchronous original merge preparation validation required');
        }, admission, credential).then(result => {
            if (result.ownerHandoff) publish(result);
            return result;
        }, error => {
            if (error instanceof NativeMergeSourceChanged) {
                const result = this.effects.merges.inspect(captured.operationId);
                if (result.sourceAdvanceRequired) publish(result);
            }
            throw error;
        });
    }
    dispatchOwnerMerge(input: {
        operationId: string;
        expectedContext: string;
        signal?: AbortSignal;
    }, _validate: () => unknown) {
        this.assertOperationTarget(input.operationId);
        this.assertNoApplicationMutation();
        return this.effects.merges.dispatch(input.operationId, input.signal);
    }
    reconcileOwnerMerge(input: {
        operationId: string;
        expectedContext: string;
        signal?: AbortSignal;
    }, validate: () => unknown, credential?: MergeCredential) {
        this.assertOpen();
        this.assertNoApplicationMutation();
        const captured = { ...input };
        const admission = () => {
            const context = this.inspectMergeReconciliation(captured.operationId);
            if (!context.eligible || context.fingerprint !== captured.expectedContext)
                throw Error('Original PR merge read context changed or is held; review again');
        };
        return this.effects.merges.reconcile(captured.operationId, undefined, captured.signal, () => {
            if (validate() !== undefined)
                throw Error('Synchronous original merge read validation required');
        }, admission, credential);
    }
    listMerges(options: {
        workId?: string;
        limit?: number;
        before?: string;
    } = {}) { return this.effects.merges.list(options); }
    inspectMergeTarget(targetId: string) { return this.effects.merges.inspectTarget(targetId); }
    listMergeTargets(options: {
        limit?: number;
        before?: string;
    } = {}) { return this.effects.merges.listTargets(options); }
    inspectRetainedMerge(operationId: string) { return this.effects.merges.inspectRetained(operationId); }
    inspectMerge(operationId: string) { return this.effects.merges.inspect(operationId); }
    registerHostedIntegrationTarget(options: import('./hostedintegration.js').RegisterHostedIntegrationTarget, controls?: {
        gitProfile?: import('./effect-types.js').EffectsProfile;
        signal?: AbortSignal;
        validate?: () => void;
    }, credential?: NormalHostedIntegrationCredential) { return this.effects.registerHosted(options, controls, credential); }
    delegateHostedIntegration(options: import('./hostedintegration.js').DelegateHostedIntegration) {
        const row = this.store.one('SELECT data FROM effect_targets WHERE id=?', options.targetId);
        if (!row || JSON.parse(row.data).kind !== 'github-existing-ref')
            throw Error('Hosted existing-ref target required');
        return this.effects.delegate(options);
    }
    listIntegrationTargets(options: IntegrationTargetPage = {}) { this.assertOpen(); return listIntegrationTargets(this.store, options); }
    inspectIntegrationTarget(targetId: string) { this.assertOpen(); return inspectIntegrationTarget(this.store, targetId); }
    private integrationGrantBusy(workId: string) {
        return this.active.has(workId) || [...this.managedOperations.values()].some(operation => operation.workId === workId) ||
            (this.effectsCore?.hasActiveWork(workId) ?? false);
    }
    inspectIntegrationDelegation(workId: string, targetId: string) {
        this.assertOpen();
        return integrationDelegation(this.store, workId, targetId, this.integrationGrantBusy(workId));
    }
    listIntegrationDelegationWorks(targetId: string, options: {
        limit?: number;
        before?: string;
    } = {}) { this.assertOpen(); return integrationDelegationWorks(this.store, targetId, options, id => this.integrationGrantBusy(id)); }
    delegateOwnerIntegration(input: {
        workId: string;
        targetId: string;
        operationLimit: number;
        expectedContext: string;
    }, validate: () => unknown) {
        this.assertOpen();
        this.assertNoApplicationMutation();
        const captured = { ...input };
        const check = () => {
            if (validate() !== undefined)
                throw Error('Synchronous owner delegation validation required');
            const current = this.inspectIntegrationDelegation(captured.workId, captured.targetId);
            if (!current.eligible || current.fingerprint !== captured.expectedContext)
                throw Error('Original integration delegation context changed or is held; inspect it before another action');
            if (!isDelegationLimit(captured.operationLimit))
                throw Error('Integration operation limit must be an integer between 1 and 100');
            if (current.existing && current.existing.operationLimit !== captured.operationLimit)
                throw Error('Original grant cannot be replaced or reset');
            return current;
        };
        const current = check(),
            result = this.effects.delegate({
                workId: captured.workId, targetId: captured.targetId, operationLimit: captured.operationLimit,
                mode: 'ordinary', scope: current.existing?.scope ?? 'work'
            },
                () => { check(); });
        return { ...result, reused: current.existing !== null };
    }
    inspectIntegrationGrantRenewal(workId: string, targetId: string) {
        this.assertOpen();
        return integrationDelegation(this.store, workId, targetId, this.integrationGrantBusy(workId), 'renewal');
    }
    renewOwnerIntegration(input: {
        workId: string;
        targetId: string;
        expectedContext: string;
        reason: string;
    }, validate: () => unknown) {
        this.assertOpen();
        this.assertNoApplicationMutation();
        const captured = { ...input };
        if (!isOwnerRecoveryReason(captured.reason))
            throw Error('Enter a nonblank owner renewal reason of at most 4,096 bytes');
        const check = () => {
            this.assertOpen();
            if (validate() !== undefined)
                throw Error('Synchronous owner renewal validation required');
            const context = this.inspectIntegrationGrantRenewal(captured.workId, captured.targetId);
            if (!context.eligible || !context.existing || context.fingerprint !== captured.expectedContext)
                throw Error('Original integration renewal context changed or is held; inspect it before another action');
            return context;
        };
        check();
        return this.store.tx(() => {
            const context = check(),
                previous = this.store.one('SELECT id,root,target,epoch,data FROM effect_delegations WHERE id=?', context.existing!.delegationId),
                data = JSON.parse(previous.data),
                sourceId = randomUUID();
            const origin = {
                kind: 'owner-effect-grant-renewal', uid: process.getuid?.(), root: previous.root, grantId: previous.id,
                targetId: previous.target
            },
                event = {
                    version: 1, grantId: previous.id, workId: previous.root, targetId: previous.target, reason: captured.reason,
                    used: context.existing!.used, fromRootEpoch: data.rootEpoch, toRootEpoch: context.workEpoch, previous
                },
                raw = JSON.stringify(event),
                next = JSON.stringify({ ...data, rootEpoch: context.workEpoch, renewal: { version: 1, sourceId } });
            if (Buffer.byteLength(raw) > 131072 || Buffer.byteLength(next) > 65536)
                throw Error('Original bounded renewal record cannot be retained');
            this.store.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, null, JSON.stringify(origin), raw);
            this.store.run('UPDATE effect_delegations SET epoch=epoch+1,data=? WHERE id=?', next, previous.id);
            integrationGrantHistory(this.store, { ...previous, epoch: previous.epoch + 1, data: next });
            return {
                delegationId: previous.id, sourceId, previousEpoch: previous.epoch, epoch: previous.epoch + 1, workEpoch: context.workEpoch,
                used: context.existing!.used, operationLimit: context.existing!.operationLimit
            };
        });
    }
    registerLocalTarget(options: RegisterLocalTarget, controls?: {
        gitProfile?: import('./effect-types.js').EffectsProfile;
        signal?: AbortSignal;
        validate?: () => void;
    }) {
        return this.effects.register(options, controls);
    }
    delegateIntegration(options: DelegateIntegration | import('./hostedintegration.js').DelegateHostedIntegration) {
        const row = this.store.one('SELECT data FROM effect_targets WHERE id=?', options.targetId);
        if (!row || ![undefined, 'local-git', 'github-existing-ref'].includes(JSON.parse(row.data).kind))
            throw Error('Known integration target required');
        return this.effects.delegate(options);
    }
    /** Subject W controls app selection; coordinator recipes are legacy fallback only. */
    retainedWorkModelOperation(workId: string, fallback?: import('../pi/session.js').PiModelSelection,
        sessionPreferences?: import('../pi/session-preferences.js').SessionQueuePreferences): import('./change-types.js').ChangeOperation {
        this.assertWorkTarget(workId);
        const subject = subjectRoleModel(this.store, workId);
        if (subject.explicit && (!fallback || fallback.provider !== subject.explicit.provider || fallback.modelId !== subject.explicit.modelId))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: explicit recipe differs from ordinary subject');
        const baseline = this.getWorkApplicationModelBaseline(workId);
        const operation: import('./change-types.js').ChangeOperation = baseline
            ? { workId, applicationModel: { version: 1, baselineRevision: baseline.revision }, ...(sessionPreferences ? { sessionPreferences } : {}) }
            :
            fallback ? { workId, model: fallback } : (() => {
                throw Error('APPLICATION_MODEL_UNAVAILABLE: retained legacy work requires an explicit subject model profile');
            })();
        return this.changes.captureModelOperation(operation);
    }
    prepareIntegration(options: PrepareIntegration) {
        this.assertWorkTarget(options.workId);
        return this.effects.prepare(options);
    }
    dispatchIntegration(options: {
        operationId: string;
        signal?: AbortSignal;
    }) {
        this.assertOperationTarget(options.operationId);
        return this.effects.dispatch(options);
    }
    reconcileEffect(options: {
        operationId: string;
        signal?: AbortSignal;
    }) {
        return this.effects.reconcile(options);
    }
    listIntegrations(options: RetainedIntegrationPage = {}) { return this.effects.list(options); }
    inspectRetainedIntegration(operationId: string, includeRequestPreview?: true) { return this.effects.inspectRetained(operationId, includeRequestPreview); }
    inspectFirstIntegrationPreparation(workId: string, targetId: string, previousOperationId?: string) {
        this.assertOpen();
        return this.effects.firstPreparationContext(workId, targetId, previousOperationId);
    }
    prepareFirstIntegration(options: PrepareIntegration & {
        expectedContext: string;
        gitProfile?: import('./effect-types.js').EffectsProfile;
    }, validate?: () => void, onAllocated?: (operationId: string) => void, credential?: NormalHostedIntegrationCredential) {
        this.assertWorkTarget(options.workId);
        return this.effects.prepareFirst(options, validate, onAllocated, credential);
    }
    inspectIntegrationPreparation(operationId: string) { return this.effects.preparationContext(operationId); }
    prepareRetainedIntegration(options: PrepareIntegration & {
        operationId: string;
        expectedContext: string;
        gitProfile?: import('./effect-types.js').EffectsProfile;
    }, validate?: () => void, credential?: NormalHostedIntegrationCredential) {
        this.assertWorkTarget(options.workId);
        return this.effects.prepareRetained(options, validate, credential);
    }
    inspectIntegrationReauthorization(operationId: string) { this.assertOpen(); return this.effects.reauthorizationContext(operationId); }
    reauthorizeOwnerIntegration(input: {
        operationId: string;
        expectedContext: string;
        reason: string;
        signal?: AbortSignal;
    }, validate: () => unknown) {
        this.assertOperationTarget(input.operationId);
        this.assertNoApplicationMutation();
        const work = this.store.one('SELECT work FROM effect_operations WHERE id=?', input.operationId)?.work;
        return this.effects.reauthorizeOwner(input, () => {
            if (this.integrationGrantBusy(work))
                throw Error('Original integration producer is busy');
            return validate();
        });
    }
    inspectIntegrationDispatch(operationId: string) { return this.effects.dispatchContext(operationId); }
    suggestIntegrationGitProfile(operationId: string) { this.assertOperationTarget(operationId); return this.effects.suggestDispatchGitProfile(operationId); }
    dispatchRetainedIntegration(options: {
        operationId: string;
        expectedContext: string;
        gitProfile?: import('./effect-types.js').EffectsProfile;
        gitBinaryIdentity?: import('../effects/types.js').NativeGitFileMetadata;
        signal?: AbortSignal;
    }, validate?: () => void, credential?: NormalHostedIntegrationCredential) {
        this.assertOperationTarget(options.operationId);
        return this.effects.dispatchRetained(options, validate, credential);
    }
    inspectIntegrationReconciliation(operationId: string) { return this.effects.reconciliationContext(operationId); }
    reconcileRetainedIntegration(options: {
        operationId: string;
        expectedContext: string;
        gitProfile?: import('./effect-types.js').EffectsProfile;
        signal?: AbortSignal;
    }, validate?: () => void, credential?: NormalHostedIntegrationCredential) {
        return this.effects.reconcileRetained(options, validate, credential);
    }
    inspectEffect(operationId: string) {
        return this.effects.inspect(operationId);
    }
    private ownerChangeHold(view: ConversationView) {
        const cid = view.conversationId;
        const state = JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data);
        if (this.lifecycleBusy.has(cid) || this.ordinaryCore?.isBusy(cid) || this.interactions.getHandle(cid) ||
            !['IDLE', 'WAITING'].includes(view.state) || state.dialogs?.length || Object.hasOwn(state, 'role'))
            return { kind: 'busy' as const };
        const reasons = conversationLifecycle(this.store, cid, 'resources').reasons
            .filter(reason => /^(input:|run:|capacity:|dependency:|assignment:|effect:)/u.test(reason));
        if (reasons.length) return { kind: 'pending' as const, reasons };
        if (this.store.one("SELECT id FROM goals WHERE conversation=? AND state NOT IN ('COMPLETED','CANCELLED')", cid))
            return { kind: 'goal' as const };
    }
    private assertOwnerChangeIdle(cid: string) {
        const hold = this.ownerChangeHold(this.interactions.inspect(cid));
        if (hold?.kind === 'busy')
            throw Error('Settle the original conversation producer before managed work');
        if (hold?.kind === 'pending') {
            throw Object.assign(Error('Earlier conversation requests or work still need attention. Open /inputs to review sent requests before starting a project task.'),
                {
                    recovery: 'Use /inputs to review safe retry or withdrawal. For unresolved execution, inspect /work. Original obligations: ' + hold.reasons.join(';'),
                });
        }
        if (hold?.kind === 'goal')
            throw Error('Finish or cancel the original goal before explicit managed work. Open /goal to review it.');
    }
    /** Read-only owner route; neither view selection nor inspection dispatches work. */
    conversationChange(conversationId: string) {
        this.assertOpen();
        const view = this.interactions.inspect(conversationId);
        if (!view.projectId)
            return { workId: null };
        const route = ownerChangeRoute(this.store, conversationId, view.projectId);
        const continuation = route.snapshot.origin?.continuation;
        const original: { epoch: number; state: string } | undefined = route.snapshot.originals[0];
        return {
            workId: route.workId, ...(original ? { workEpoch: original.epoch, workState: original.state } : {}),
            ...(continuation?.kind === 'governed' && continuation.workId === route.workId
                ? { capturedContinuation: true } : {})
        };
    }
    private ownerChangeStartRoute(conversationId: string, projectId: string) {
        const route = ownerChangeRoute(this.store, conversationId, projectId);
        if (route.workId) return { ...route, allowance: undefined };
        if (isGoalReviewConversation(this.store, conversationId))
            throw new ControllerError('GOAL_REVIEW_CONVERSATION', 'A goal review conversation cannot start a new managed change',
                'Return to the original owner conversation or create a new conversation in this project');
        // Existing families keep their anchor. Only an unbound ordinary cursor
        // initializes a family from that cursor during owner admission.
        const { binding, view } = route.snapshot;
        const sourceWorkId = (binding ? contextBudgetAnchor(this.store, binding) : view.work ?? null) as string | null;
        const lineage = sourceWorkId ? this.work(sourceWorkId).lineage as string : null;
        if (sourceWorkId !== null && !lineage)
            throw Error('Original shared allowance is missing');
        const balances = lineage ? lineageAllowance(this.store, lineage) : {
            execution: { limit: operationalDefaults.workExecution, consumed: 0, reserved: 0 },
            resolution: { limit: operationalDefaults.workExecution, consumed: 0, reserved: 0 },
        };
        if (Object.values(balances).some(({ limit, consumed, reserved }) => ![limit, consumed, reserved].every(Number.isSafeInteger) ||
            limit < 0 || consumed < 0 || reserved < 0 || consumed + reserved > limit))
            throw Error('Original shared allowance is invalid');
        const policyOwner = lineage ? this.store.all('SELECT id,data FROM works WHERE lineage=? ORDER BY rowid LIMIT 129', lineage)
            .find(row => Object.hasOwn(JSON.parse(row.data), 'developmentAllowanceSource')) : undefined;
        const allowance = {
            sourceWorkId, lineage, ...balances, developmentPolicy: { ...defaultDevelopmentPolicy },
            developmentPolicyHold: policyOwner ? `Continue original work ${policyOwner.id}; a new managed work cannot reset its development episodes` : null
        };
        return { ...route, allowance };
    }
    inspectConversationChangeStart(conversationId: string) {
        this.assertOpen();
        const view = this.interactions.inspect(conversationId);
        if (!view.projectId) return { workId: null, allowance: undefined };
        const { workId, allowance } = this.ownerChangeStartRoute(conversationId, view.projectId);
        const hold = workId ? undefined : this.ownerChangeHold(view)?.kind;
        return { workId, allowance, hold };
    }
    /** The owned terminal operation can exist before allocation or without a durable work link. */
    inspectConversationChangeOperation(conversationId: string): { workId: string | null } | undefined {
        this.assertOpen();
        const operation = this.managedOperations.get(conversationId);
        return operation && { workId: operation.workId };
    }
    /** Live preparation of the original owner start. Retained phases do not imply a live capture. */
    inspectConversationChangePreparation(cid: string): 'rules' | 'capture' | undefined {
        this.assertOpen();
        const operation = this.managedOperations.get(cid);
        if (!operation?.starting)
            return;
        if (operation.workId === null)
            return 'rules';
        if (this.active.has(operation.workId) && this.store.one(
            "SELECT 1 FROM works w JOIN change_state c ON c.work=w.id JOIN runs r ON r.work=w.id AND r.epoch=w.epoch AND r.generation=w.generation WHERE w.id=? AND w.state='ACTIVE' AND c.epoch=w.epoch AND c.phase='BASE_CAPTURING' AND r.phase='CAPTURING' LIMIT 1",
            operation.workId))
            return 'capture';
    }
    private ownConversationChange(cid: string, workId: string | null, signal: AbortSignal | undefined,
        body: (operation: ManagedConversationOperation, signal: AbortSignal) => Promise<ChangeView>) {
        this.assertOpen();
        this.assertTarget(cid);
        this.assertOwnerChangeIdle(cid);
        if (this.interactionQuiesced)
            throw Error('Interaction host admission quiesced');
        if (workId)
            this.assertManagedDispatch(workId);
        signal?.throwIfAborted();
        const operation = {
            token: Symbol('managed-owner'), workId, starting: workId === null, abort: new AbortController(),
            done: undefined as unknown as Promise<ChangeView>
        };
        this.managedOperations.set(cid, operation);
        const combined = signal ? AbortSignal.any([signal, operation.abort.signal]) : operation.abort.signal;
        operation.done = Promise.resolve().then(() => body(operation, combined)).catch(error => {
            if (operation.workId && this.store.one('SELECT work FROM change_state WHERE work=?', operation.workId)) {
                if (error instanceof ControllerError && error.workId)
                    throw error;
                throw new ControllerError('MANAGED_CHANGE_FAILED', error instanceof Error ? error.message : 'Managed work unavailable',
                    'Inspect this original work and recover its retained state; do not create replacement work', operation.workId);
            }
            throw error;
        }).finally(() => {
            if (this.managedOperations.get(cid) === operation)
                this.managedOperations.delete(cid);
            this.completedCore?.changed();
            if (!this.interactionQuiesced && !this.closing)
                this.ordinaryCore?.resumeAuthorized();
        }).then(result => {
            // A stopped owner was still supervised when drive produced its
            // view. Report the actual recovery step once that guard is gone.
            return !this.closing && (result.state === 'CANCELLED' || result.state === 'INTERRUPTED')
                ? this.changes.inspect(result.workId) : result;
        });
        return operation.done;
    }
    private ownerChangeSnapshot(input: {
        conversationId: string;
        expectedGeneration: number;
        expectedModelRevision: number;
    }) {
        this.assertOpen();
        const view = this.interactions.inspect(input.conversationId), choice = this.getConversationModelChoice(input.conversationId);
        if (!Number.isSafeInteger(input.expectedGeneration) || !Number.isSafeInteger(input.expectedModelRevision) ||
            view.generation !== input.expectedGeneration || choice.revision !== input.expectedModelRevision || view.deleted || view.archived)
            throw Error('Managed work conversation or model selection changed; reopen its action');
        return view;
    }
    startConversationChange(input: StartConversationChangeOptions, reviewed?: ProjectSourceIdentity): Promise<ChangeView> {
        const captured = {
            ...input, ...(input.ownerRequirements
                ? { ownerRequirements: structuredClone(input.ownerRequirements) }
                : {}),
            ...(input.applicationModelBaseline
                ? { applicationModelBaseline: captureWorkModelBaseline(input.applicationModelBaseline) }
                : {}),
            ...(input.model ? { model: captureNativeModelSelection(input.model) } : {})
        };
        const view = this.ownerChangeSnapshot(captured), cid = view.conversationId;
        if (!view.projectId || view.projectId !== captured.projectId)
            throw Error('Select the intended registered project before managed work');
        if (!this.options.runtimeProfile)
            throw Error('Configure and apply the execution runtime through /ready before managed work');
        if (!captured.request?.trim())
            throw Error('Explicit owner request required');
        if (captured.maximumSteps !== undefined && (!Number.isSafeInteger(captured.maximumSteps) || captured.maximumSteps < 1))
            throw Error('Managed drive steps must be a positive safe integer');
        if (captured.applicationModelBaseline && captured.model)
            throw Error('Choose the captured application baseline or explicit external model, not both');
        if (!captured.applicationModelBaseline && !captured.model)
            throw Error('Select an application model or explicit external model for managed work');
        if (captured.applicationModelBaseline && (captured.applicationModelBaseline.source.kind !== 'conversation' ||
            captured.applicationModelBaseline.source.conversationId !== cid ||
            captured.applicationModelBaseline.source.choiceRevision !== captured.expectedModelRevision))
            throw Error('Managed owner admission requires the captured selected conversation model');
        const route = this.ownerChangeStartRoute(cid, view.projectId);
        if (route.workId)
            throw new ControllerError('RETAINED_CHANGE', 'This conversation already refers to governed work; a new request was not applied',
                'Inspect and explicitly resume or amend the original work', route.workId);
        const allowanceHold = managedStartExecutionHold(route.allowance);
        if (allowanceHold)
            return Promise.reject(allowanceHold);
        if (route.allowance?.developmentPolicyHold)
            throw new ControllerError('RETAINED_DEVELOPMENT_POLICY', route.allowance.developmentPolicyHold,
                'Inspect and continue the original governed work; policy counters cannot restart', route.allowance.sourceWorkId ?? undefined);
        const directory = requireProjectDirectory(this.registeredProject(view.projectId).root, reviewed);
        return this.ownConversationChange(cid, null, captured.signal, async (operation, signal) => {
            signal.throwIfAborted();
            this.ownerChangeSnapshot(captured);
            const begun = await this.changes.begin({ ...captured, signal },
                {
                    kind: 'owner-conversation-change', uid: process.getuid?.(), conversationId: cid, expectedGeneration: view.generation,
                    expectedModelRevision: captured.expectedModelRevision, routeFingerprint: hash(route.snapshot),
                    allowanceFingerprint: hash(route.allowance ?? null), ownerToken: operation.token
                }, directory);
            operation.starting = false;
            operation.workId = begun.workId;
            if (signal.aborted || this.work(begun.workId).state !== 'ACTIVE')
                return this.changes.inspect(begun.workId);
            this.effects.activateOwnerRoot(begun.workId);
            if (signal.aborted || !begun.baseVersion)
                return this.changes.inspect(begun.workId);
            const model = this.getWorkApplicationModelBaseline(begun.workId);
            return this.changes.drive({
                workId: begun.workId, signal, ...(captured.maximumSteps !== undefined
                    ? { maximumSteps: captured.maximumSteps }
                    : {}),
                ...(model
                    ? { applicationModel: { version: 1, baselineRevision: model.revision } }
                    : { model: captured.model! })
            });
        });
    }
    resumeConversationChange(input: ResumeConversationChangeOptions, reviewedDirectory?: ProjectSourceIdentity): Promise<ChangeView> {
        const captured = {
            ...input, expectedReview: input.expectedReview && structuredClone(input.expectedReview),
            ...(input.model ? { model: captureNativeModelSelection(input.model) } : {})
        };
        const view = this.ownerChangeSnapshot(captured), work = this.work(input.workId);
        if (work.epoch !== input.expectedEpoch)
            throw Error('Original work epoch changed; inspect before resume');
        if (workCleanupUnconfirmed(this.store, work))
            throw new ControllerError('CLEANUP_UNKNOWN', 'Original work cleanup is unknown', 'Reconcile its original runtime/history before resuming', work.id);
        if (!this.options.runtimeProfile)
            throw Error('Configure and apply the execution runtime through /ready before managed work');
        if (!Number.isSafeInteger(captured.expectedEpoch) || captured.expectedEpoch < 1 ||
            captured.resumeCancelled !== undefined && typeof captured.resumeCancelled !== 'boolean')
            throw Error('Resume requires the exact epoch and an explicit cancelled-work choice');
        if (captured.maximumSteps !== undefined && (!Number.isSafeInteger(captured.maximumSteps) || captured.maximumSteps < 1))
            throw Error('Managed drive steps must be a positive safe integer');
        const { expectedScopeReplan, expectedCheckReplan, expectedVerificationReplan, expectedResumeDirections } = captured;
        const replans = [expectedScopeReplan, expectedCheckReplan, expectedVerificationReplan].filter(value => value !== undefined);
        const [replan] = replans;
        if (expectedResumeDirections !== undefined && (replan !== undefined || typeof expectedResumeDirections !== 'string' ||
            !/^[a-f0-9]{64}$/u.test(expectedResumeDirections)))
            throw Error('Resume requires a current retained direction review');
        if (replan !== undefined &&
            (replans.length !== 1 ||
                typeof replan !== 'string' || !/^[a-f0-9]{64}$/u.test(replan) || view.projectId !== work.project ||
                work.state !== 'ACTIVE' || captured.resumeCancelled || captured.maximumSteps !== undefined))
            throw Error('Replan requires reviewed active work in its original project');
        const assertRoute = () => {
            this.ownerChangeSnapshot(captured);
            if (directory) requireProjectDirectory(directory.root, directory);
            if (expectedResumeDirections !== undefined && this.inspectChangeResumeDirections(work.id).fingerprint !== expectedResumeDirections)
                throw Error('Retained directions changed before resume; review the original work again');
            const route = view.projectId ? ownerChangeRoute(this.store, view.conversationId, view.projectId,
                captured.resumeCancelled ? work.id : undefined) : { workId: null };
            if (route.workId !== work.id && !(route.workId === null && !view.workId && !JSON.parse(work.data).conversation))
                throw Error('Use the original source conversation for this retained work');
        };
        const baseline = this.getWorkApplicationModelBaseline(work.id);
        if (baseline && captured.model)
            throw Error('Retained application work cannot use a replacement external model');
        if (!baseline && !captured.model)
            throw Error('The original work requires its explicit external model profile');
        const directory = this.changeCaptureDirectory({ workId: work.id }, reviewedDirectory);
        return this.ownConversationChange(view.conversationId, work.id, captured.signal, async (_operation, signal) => {
            signal.throwIfAborted();
            const current = this.ownerChangeSnapshot(captured);
            const reviewed = captured.expectedReview;
            if (reviewed) {
                if (!isDeepStrictEqual(this.options.runtimeProfile, reviewed.runtime))
                    throw new ManagedReviewChanged(work.id, 'runtime');
                if (current.draft.revision !== reviewed.draftRevision)
                    throw new ManagedReviewChanged(work.id, 'draft');
                const { execution, resolution } = lineageAllowance(this.store, work.lineage);
                if (!isDeepStrictEqual(execution, reviewed.execution) || !isDeepStrictEqual(resolution, reviewed.resolution))
                    throw new ManagedReviewChanged(work.id, 'allowance');
            }
            const original = this.work(work.id);
            if (original.epoch !== captured.expectedEpoch)
                throw Error('Original work epoch changed before resume');
            if (reviewed?.cancellationSourceId !== undefined && reviewed.cancellationSourceId !== this.store.latestOwnerCancellation(original))
                throw new ManagedReviewChanged(work.id, 'cancellation');
            if (workCleanupUnconfirmed(this.store, original))
                throw new ControllerError('CLEANUP_UNKNOWN', 'Original work cleanup is unknown',
                    'Reconcile its original runtime/history before resuming', work.id);
            const activation = JSON.parse(original.data).ownerRootActivation;
            const operation = {
                workId: work.id, signal, ...(baseline
                    ? { applicationModel: { version: 1 as const, baselineRevision: baseline.revision } }
                    : { model: captured.model! })
            };
            if (replan !== undefined) {
                if (this.work(work.id).state !== 'ACTIVE' || activation?.state === 'PENDING')
                    throw Error('Settle the original active work before replan');
                assertRoute();
                this.effects.assertActivated(work.id);
                return this.changes.plan(operation, true, expectedScopeReplan, expectedCheckReplan, expectedVerificationReplan);
            }
            if (original.state === 'CANCELLED' && !captured.resumeCancelled)
                throw Error('Explicit resumeCancelled is required for cancelled work');
            const pending = activation?.state === 'PENDING';
            const stopped = original.state === 'CANCELLED' || original.state === 'INTERRUPTED';
            const admission = pending || stopped ? this.changes.managedReactivation(operation) : 'ready';
            if (admission !== 'ready') {
                assertRoute();
                if (pending || admission === 'held') return this.changes.inspect(work.id);
                // Only drive may recover the original history while the owner remains cancelled.
            }
            else if (pending)
                this.effects.activateOwnerRoot(work.id,
                    { expectedEpoch: work.epoch, resumeCancelled: captured.resumeCancelled ?? false, validate: assertRoute });
            else if (stopped)
                this.store.tx(() => {
                    // Family routing checks a live anchor. Validate the exact
                    // revival and its authority together or roll both back.
                    this.store.run("UPDATE works SET state='ACTIVE',epoch=epoch+1,generation=generation+1 WHERE id=?", work.id);
                    assertRoute();
                    this.effects.assertActivated(work.id);
                });
            else assertRoute();
            signal.throwIfAborted();
            return this.changes.drive({ ...operation, ...(captured.maximumSteps !== undefined ? { maximumSteps: captured.maximumSteps } : {}) },
                directory, assertRoute);
        });
    }
    async settleConversationChanges(conversationIds?: readonly string[]): Promise<void> {
        const held = [...this.managedOperations].filter(([cid]) => !conversationIds || conversationIds.includes(cid)).map(([, operation]) => operation);
        for (const operation of held)
            operation.abort.abort();
        await Promise.allSettled(held.map(operation => operation.done));
    }
    /** Pin only the live directory needed by this action. A frozen base remains usable offline. */
    changeCaptureDirectory(input: { projectId: string } | { workId: string }, expected?: ProjectSourceIdentity) {
        this.assertOpen();
        if ('projectId' in input)
            return requireProjectDirectory(this.registeredProject(input.projectId).root, expected);
        const pending = this.store.one(`SELECT w.project FROM works w JOIN change_state c ON c.work=w.id
            WHERE w.id=? AND c.base IS NULL`, input.workId);
        return pending ? requireProjectDirectory(this.registeredProject(pending.project).root, expected) : undefined;
    }
    async beginChange(options: BeginChangeOptions, reviewed?: ProjectDirectory) {
        const begun = await this.changes.begin(options, undefined, reviewed);
        if (options.signal?.aborted || this.work(begun.workId).state !== 'ACTIVE')
            return this.changes.inspect(begun.workId);
        try {
            this.effects.activateOwnerRoot(begun.workId);
        }
        catch (error) {
            throw new ControllerError('OWNER_ACTIVATION_REQUIRED',
                `Work was created but owner activation failed: ${error instanceof Error ? error.message : 'unavailable'}`,
                'Inspect this original work, restore its captured delegation profile and use change activate; do not start replacement work',
                begun.workId);
        }
        return this.changes.inspect(begun.workId);
    }
    activateChangeOwner(input: {
        workId: string;
        expectedEpoch: number;
        resumeCancelled?: boolean;
    }) {
        this.assertManagedDispatch(input.workId);
        this.assertOpen();
        this.assertNoApplicationMutation();
        this.assertWorkLifecycle(input.workId);
        if (this.active.has(input.workId))
            throw Error('Owning work operation active; settle capture before owner activation');
        if (!Number.isSafeInteger(input.expectedEpoch) || input.expectedEpoch < 1 ||
            input.resumeCancelled !== undefined && typeof input.resumeCancelled !== 'boolean')
            throw Error('Activation requires an exact epoch and explicit cancelled-work recovery choice');
        try {
            this.effects.activateOwnerRoot(input.workId, { expectedEpoch: input.expectedEpoch, resumeCancelled: input.resumeCancelled ?? false });
        }
        catch (error) {
            throw new ControllerError('OWNER_ACTIVATION_REQUIRED', error instanceof Error ? error.message : 'Owner activation unavailable',
                'Inspect this original work and retry its captured delegation profile with its current epoch; reconcile unknown cleanup before activation',
                input.workId);
        }
        return this.changes.inspect(input.workId);
    }
    /** Read the durable registry without resolving models, recovering work or creating a producer. */
    listChanges(options: {
        projectId?: string;
        limit?: number;
        before?: string;
    } = {}): import('./change-types.js').ChangePage {
        this.assertOpen();
        if (Object.keys(options).some(key => !['projectId', 'limit', 'before'].includes(key)))
            throw Error('Unknown change-list option');
        const limit = options.limit ?? 50;
        if (!isPageSize(limit))
            throw Error('Change-list limit must be between 1 and 100');
        const where: string[] = [], values: (string | number)[] = [];
        if (options.projectId !== undefined) {
            if (!this.store.one('SELECT id FROM projects WHERE id=?', options.projectId))
                throw new ControllerError('MISSING_PROJECT', 'Change-list project is not registered', 'Select a registered project or list all changes');
            where.push('w.project=?');
            values.push(options.projectId);
        }
        if (options.before !== undefined) {
            const cursor = this.store.one('SELECT w.rowid AS position,w.project FROM works w JOIN change_state c ON c.work=w.id WHERE w.id=?', options.before);
            if (!cursor || options.projectId !== undefined && cursor.project !== options.projectId)
                throw Error('Unknown change-list cursor for this scope; reopen the first page');
            where.push('w.rowid<?');
            values.push(cursor.position);
        }
        const rows = this.store.all(`SELECT w.id,w.project,w.state,json_extract(w.data,'$.applicationModelBaseline') AS baseline,c.phase,substr(s.raw,1,500) AS preview FROM works w JOIN change_state c ON c.work=w.id JOIN sources s ON s.id=w.source ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY w.rowid DESC LIMIT ?`,
            ...values, limit + 1);
        return {
            changes: rows.slice(0, limit).map(row => {
                const baseline = row.baseline === null ? undefined : captureWorkModelBaseline(JSON.parse(row.baseline));
                return {
                    workId: row.id, projectId: row.project, state: row.state, recordedPhase: row.phase, requestPreview: row.preview,
                    originConversationId: baseline?.source.kind === 'conversation' ? baseline.source.conversationId : null,
                    model: baseline ? { provider: baseline.choice.provider, modelId: baseline.choice.modelId } : null
                };
            }), nextCursor: rows.length > limit ? rows[limit - 1]!.id : null
        };
    }
    listLocalChecks(projectId: string, options: {
        limit?: number;
        before?: string;
    } = {}) { this.assertOpen(); return listLocalChecks(this.store, projectId, options); }
    inspectLocalCheck(workId: string) { this.assertOpen(); return inspectLocalCheck(this.store, workId, id => this.active.has(id)); }
    inspectLocalCheckOutput(workId: string) { return localCheckOutput(this.store, this.inspectLocalCheck(workId)); }
    startOwnerLocalCheck(options: LocalCheckOptions, assertCurrent: () => unknown) {
        if (options.continuationCheckpoint !== undefined)
            throw Error('Use explicit original-check continuation, not a new-check checkpoint');
        return this.runLocalCheckGuarded(options, () => {
            if (assertCurrent() !== undefined)
                throw Error('Synchronous owner local-check validation required');
        });
    }
    async resumeOwnerLocalCheck(input: {
        expected: LocalCheckView;
        resumeCancelled?: boolean;
        signal?: AbortSignal;
    }, assertCurrent: () => unknown) {
        const expected = structuredClone(input.expected), resumeCancelled = input.resumeCancelled === true, guard = () => {
            if (assertCurrent() !== undefined)
                throw Error('Synchronous owner local-check validation required');
            const current = this.inspectLocalCheck(expected.workId);
            if (hash(current) !== hash(expected))
                throw Error('Original local check changed; reopen its current details');
            if (localCheckNeedsRecovery(current))
                throw Error('Original local check is unsettled; reconcile its exact original producer before resuming');
            if (current.state === 'CANCELLED' && !resumeCancelled)
                throw Error('Explicit cancelled-check continuation required');
        };
        guard();
        return this.runLocalCheckGuarded({
            projectId: expected.projectId, command: expected.command, cwd: expected.cwd,
            continuationCheckpoint: expected.workId, ...input.signal ? { signal: input.signal } : {}
        },
            guard);
    }
    /** Bounded management read across ordinary and governed original work. */
    listWorks(options: {
        projectId?: string;
        limit?: number;
        before?: string;
    } = {}) {
        this.assertOpen();
        const limit = options.limit ?? 50;
        if (Object.keys(options).some(k => !['projectId', 'limit', 'before'].includes(k)) || !isPageSize(limit))
            throw Error('Work list requires a bounded limit 1..100');
        const { projectId } = options;
        const where: string[] = [], values: (string | number)[] = [];
        if (projectId !== undefined) {
            if (!this.store.one('SELECT id FROM projects WHERE id=?', projectId))
                throw new ControllerError('MISSING_PROJECT', 'Work-list project is not registered', 'Select a registered project or list all work');
            where.push('w.project=?');
            values.push(projectId);
        }
        if (options.before) {
            const cursor = this.store.one('SELECT rowid AS position,project FROM works WHERE id=?', options.before);
            if (!cursor || projectId !== undefined && cursor.project !== projectId)
                throw Error('Unknown work cursor for this scope; reopen the first page');
            where.push('w.rowid<?');
            values.push(cursor.position);
        }
        const rows = this.store.all(`SELECT w.id AS workId,w.project AS projectId,w.state,w.lineage AS lineageRoot,c.phase AS recordedPhase,substr(s.raw,1,500) AS requestPreview FROM works w JOIN sources s ON s.id=w.source LEFT JOIN change_state c ON c.work=w.id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY w.rowid DESC LIMIT ?`,
            ...values, limit + 1);
        return { works: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1]!.workId : null };
    }
    inspectWorkRecovery(workId: string) {
        this.assertOpen();
        const allowance = workAllowance(this.store, workId);
        const row = this.store.one(`SELECT w.project AS projectId,w.state,w.generation,w.source AS sourceId,json_extract(w.data,'$.kind') AS kind,
            json_type(w.data,'$.contextOrigin') IS NOT NULL AS contextDerived,substr(s.raw,1,32769) AS request,
            json_extract(s.origin,'$.conversationId') AS sourceConversationId,
            COALESCE(json_extract(s.origin,'$.conversationId'),json_extract(w.data,'$.applicationModelBaseline.source.conversationId'),json_extract(w.data,'$.conversation')) AS conversationId,
            c.phase AS recordedPhase,json_extract(c.data,'$.nextAction') AS nextAction
            FROM works w JOIN sources s ON s.id=w.source LEFT JOIN change_state c ON c.work=w.id WHERE w.id=?`, workId);
        const guidance = allowance.governed
            ? this.changes.inspectRecoveryGuidance(workId)
            : { nextAction: row?.nextAction, replanKind: undefined, recoveryHold: undefined };
        const heldDirectionCount = allowance.governed ? this.inspectChangeResumeDirections(workId).count : 0;
        return {
            ...allowance, ...row, ...guidance, heldDirectionCount,
            ...(allowance.governed && needsChangeSourceReview(this.store, workId) ? {
                predecessorRecovery: true,
                nextAction: 'Review the original conversation link in /work ' + workId + ' before resuming this change.'
            } : {}),
            obligations: this.store.one('SELECT COUNT(*) AS n FROM obligations WHERE work=?', workId).n,
            findings: this.store.one('SELECT COUNT(*) AS n FROM finding_occurrences WHERE work=?', workId).n
        };
    }
    inspectScopeReplan(workId: string) {
        return this.changes.inspectScopeReplan(workId);
    }
    inspectChangeReplan(workId: string) {
        return this.changes.inspectChangeReplan(workId);
    }
    private startupCleanupContext(workId: string, ownConversation?: string) {
        return inspectStartupCleanupRecovery(this.store, this.options.installationHome, workId, id => {
            const cid = JSON.parse(this.work(id).data).conversation;
            return this.active.has(id) || !!this.ordinaryCore?.isBusy(cid) || !!this.interactions.getHandle(cid) ||
                !!this.managedOperations.get(cid) || this.lifecycleBusy.has(cid) && cid !== ownConversation;
        });
    }
    inspectStartupCleanup(workId: string) {
        this.assertOpen();
        const task = this.startupCleanupContext(workId);
        return this.trackContextInput(task);
    }
    recoverStartupCleanup(input: {
        workId: string;
        expectedContext: string;
    }, validate: () => unknown) {
        this.assertOpen();
        this.assertNoApplicationMutation();
        const capturedInput = { ...input };
        const reviewChanged = () => new ControllerError('STARTUP_CLEANUP_REVIEW_CHANGED',
            'Original startup cleanup changed or is held', 'Reopen /work and review the current cleanup evidence');
        const task = (async () => {
            const assertCurrent = () => {
                this.assertOpen();
                this.assertNoApplicationMutation();
                this.contextAbort.signal.throwIfAborted();
                if (validate() !== undefined)
                    throw Error('Synchronous original startup recovery validation required');
            };
            assertCurrent();
            const context = await this.startupCleanupContext(capturedInput.workId);
            assertCurrent();
            if (!context.eligible || !context.captured || !context.conversationId || context.fingerprint !== capturedInput.expectedContext)
                throw reviewChanged();
            const cid = context.conversationId;
            this.assertTarget(cid);
            this.lifecycleBusy.add(cid);
            try {
                const locked = await this.startupCleanupContext(capturedInput.workId, cid);
                assertCurrent();
                if (!locked.eligible || !locked.captured || locked.fingerprint !== capturedInput.expectedContext)
                    throw reviewChanged();
                const saved = locked.captured;
                const check = (journalDigest = saved.journal.digest) => {
                    assertCurrent();
                    assertStartupCleanupSnapshot(this.store, saved, journalDigest);
                };
                check();
                const sourceId = randomUUID();
                const receipt = {
                    version: 1, workId: saved.work.id, runId: saved.run.id, conversationId: cid,
                    kind: 'original-create-rejection', observationId: saved.observation.id,
                    observationHash: hash(saved.observation.data), journalFile: saved.journal.file,
                    previousJournal: saved.journal.value, journalHash: saved.journal.digest,
                    evidence: saved.evidence, allowances: saved.budgets,
                };
                const raw = JSON.stringify(receipt);
                if (Buffer.byteLength(raw) > 131072)
                    throw Error('Original startup cleanup receipt exceeds its bounded profile');
                const settled = await settleRejectedScopeCreate(saved.journal.file, saved.journal.raw, saved.evidence, check);
                const result = this.store.tx(() => {
                    check(settled.journalHash);
                    this.store.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, cid,
                        JSON.stringify({ kind: 'owner-startup-cleanup-recovery', uid: process.getuid?.(), workId: saved.work.id, runId: saved.run.id }),
                        raw);
                    this.patchRun(saved.run.id, 'SETTLED', { cleanup: 'removed', startupCleanupRecovery: sourceId });
                    this.store.run("UPDATE works SET state='ACTIVE' WHERE id=?", saved.work.id);
                    const viewData = JSON.parse(saved.view.data);
                    this.store.run("UPDATE conversation_state SET resource='IDLE',data=? WHERE conversation=?",
                        JSON.stringify({ ...viewData, cleanup: { cleanup: 'removed', settled: true } }), cid);
                    const lease = saved.leases[0]!;
                    this.store.run("UPDATE capacity_leases SET state='RELEASED',data=? WHERE id=?",
                        JSON.stringify({ ...JSON.parse(lease.data), receipt: { cleanup: 'removed', settled: true }, startupCleanupRecovery: sourceId }),
                        lease.id);
                    return { workId: saved.work.id, runId: saved.run.id, conversationId: cid, sourceId, cleanup: 'removed', execution: 'not dispatched' };
                });
                this.capacityCore?.changed();
                return result;
            }
            finally {
                this.releaseLifecycle(cid);
            }
        })();
        return this.trackContextInput(task);
    }
    listWorkEvidence(workId: string, kind: 'obligations' | 'findings', before?: string) {
        this.assertOpen();
        this.work(workId);
        if (!['obligations', 'findings'].includes(kind))
            throw Error('Select obligations or finding occurrences');
        const table = kind === 'findings' ? 'finding_occurrences' : 'obligations';
        const cursor = before ? this.store.one(`SELECT rowid AS position FROM ${table} WHERE work=? AND id=?`, workId, before) : undefined;
        if (before && !cursor)
            throw Error('Unknown evidence cursor; reopen this original work');
        const rows = this.store.all(`SELECT rowid AS position,id,data FROM ${table} WHERE work=? ${cursor ? 'AND rowid<?' : ''} ORDER BY rowid DESC LIMIT 26`,
            workId, ...(cursor ? [cursor.position] : []));
        return {
            items: rows.slice(0, 25).map(row => {
                const data = JSON.parse(row.data),
                    producer = kind === 'findings'
                        ? this.store.one("SELECT l.id AS launchId,l.role,json_extract(l.data,'$.inputVersions.candidate') AS candidate FROM finding_occurrences f JOIN role_outputs o ON o.id=f.output JOIN role_launches l ON l.id=o.launch WHERE f.id=?",
                            row.id)
                        : null;
                const disposition = kind === 'findings'
                    ? this.store.one('SELECT status,data FROM finding_dispositions WHERE occurrence=? ORDER BY rowid DESC LIMIT 1', row.id)
                    : null;
                return { id: row.id, data, producer, disposition: disposition ? { status: disposition.status, data: JSON.parse(disposition.data) } : null };
            }), nextCursor: rows.length > 25 ? rows[24]!.id : null
        };
    }
    inspectWorkAllowance(workId: string) { this.assertOpen(); return workAllowance(this.store, workId); }
    inspectChangeSourceRecovery(workId: string) {
        this.assertOpen();
        return changeSourceRecovery(this.store, workId, id => this.integrationGrantBusy(id));
    }
    recoverChangeSource(input: Parameters<typeof recoverChangeSource>[2], validate: () => unknown) {
        const decision = { ...input };
        const task = recoverChangeSource(this.store, this.state, decision, () => {
            const context = this.inspectChangeSourceRecovery(decision.workId);
            if (context.eligible) {
                const cid = context.review.conversationId;
                this.assertTarget(cid);
                if (this.hasActiveConversationProducer(cid)) throw Error('Settle the original producer before restoring the change source');
            }
            return context;
        }, () => {
            this.assertOpen();
            this.assertNoApplicationMutation();
            this.contextAbort.signal.throwIfAborted();
            if (validate() !== undefined) throw Error('Synchronous owner validation required');
            this.assertOpen();
            this.assertNoApplicationMutation();
            this.contextAbort.signal.throwIfAborted();
        });
        return this.trackContextInput(task);
    }
    inspectOrdinaryWorkRecovery(workId: string) { this.assertOpen(); return ordinaryWorkRecovery(this.store, workId, id => this.integrationGrantBusy(id)); }
    inspectContextWorkRecovery(workId: string) { this.assertOpen(); return contextWorkRecovery(this.store, workId, id => this.integrationGrantBusy(id)); }
    recoverContextWorkAdmission(input: {
        workId: string;
        expectedContext: string;
        reason: string;
        signal?: AbortSignal;
    }, validate: () => unknown) {
        const captured = { ...input };
        const task = (async () => {
            this.assertOpen();
            this.assertNoApplicationMutation();
            if (!isOwnerRecoveryReason(captured.reason))
                throw Error('Enter a nonblank owner context recovery reason of at most 4,096 bytes');
            const check = () => {
                this.assertOpen();
                this.assertNoApplicationMutation();
                this.contextAbort.signal.throwIfAborted();
                captured.signal?.throwIfAborted();
                if (validate() !== undefined)
                    throw Error('Synchronous owner context recovery validation required');
                this.assertOpen();
                this.assertNoApplicationMutation();
                this.contextAbort.signal.throwIfAborted();
                captured.signal?.throwIfAborted();
                const context = this.inspectContextWorkRecovery(captured.workId);
                if (!context.eligible || context.fingerprint !== captured.expectedContext)
                    throw Error('Original context recovery changed or is held; reopen /work');
                for (const view of context.captured.views) {
                    this.assertTarget(view.conversation.id);
                    if (this.interactions.getHandle(view.conversation.id))
                        throw Error('Original native response must settle before context recovery');
                }
                return context;
            };
            const context = check(), { nativeCheckpoint } = await import('./history.js');
            check();
            const { validateNativeSeed, currentNativeHeader } = await import('./native-seed.js');
            check();
            const clone = context.captured.views[1];
            validateNativeSeed(context.captured.seed,
                { conversationId: context.conversationId, nativeSessionId: clone.view.native_id, historyRef: clone.conversation.history },
                this.state);
            const histories: {
                workId: string;
                conversationId: string;
                runId: string;
                historyRef: string;
                checkpoint: Awaited<ReturnType<typeof nativeCheckpoint>>;
                verified: Awaited<ReturnType<typeof nativeCheckpoint>>;
            }[] = [];
            for (const h of context.captured.histories) {
                await privateFile(h.historyRef);
                check();
                await currentNativeHeader(h.historyRef, h.checkpoint.sessionId);
                check();
                const seed = h.workId === context.captured.root.id ? context.captured.seed.source : context.captured.seed.destination;
                await nativeCheckpoint(h.historyRef, seed.checkpoint);
                check();
                const verified = await nativeCheckpoint(h.historyRef, h.checkpoint);
                check();
                histories.push({ ...h, verified });
            }
            return this.store.tx(() => {
                check();
                const sourceId = randomUUID(), saved = context.captured;
                const event = {
                    version: 1, workId: captured.workId, conversationId: context.conversationId, identity: saved.identity,
                    fromEpoch: saved.work.epoch, toEpoch: saved.work.epoch + 1, sourceEpoch: saved.root.epoch,
                    previousSource: JSON.parse(saved.work.data).contextAdmissionRecoverySource ?? null, reason: captured.reason, histories,
                    modelSource: JSON.parse(saved.work.data).ordinaryRoleBinding ?? null,
                    ...(saved.cancelledWait ? { cancelledWait: saved.cancelledWait.receipt } : {})
                };
                const raw = JSON.stringify(event), data = JSON.stringify({ ...JSON.parse(saved.work.data), contextAdmissionRecoverySource: sourceId });
                if (Buffer.byteLength(raw) > 131072 || Buffer.byteLength(data) > 1048576)
                    throw Error('Original context recovery exceeds its bounded profile');
                this.store.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, context.conversationId,
                    JSON.stringify({ kind: 'owner-context-admission-recovery', uid: process.getuid?.(), workId: captured.workId }), raw);
                this.store.run("UPDATE works SET state='ACTIVE',epoch=epoch+1,data=? WHERE id=?", data, captured.workId);
                if (saved.cancelledWait) {
                    const scheduler = JSON.parse(clone.view.boundedData);
                    delete scheduler.waitHandles;
                    delete scheduler.continuationAuthorized;
                    delete scheduler.sourceIdentity;
                    this.store.run("UPDATE conversation_state SET resource='IDLE',data=? WHERE conversation=?", JSON.stringify(scheduler),
                        context.conversationId);
                }
                const proof = contextAdmissionProof(this.store, context.conversationId, saved.origin, saved.family);
                if (proof?.sourceId !== sourceId)
                    throw Error('Original context recovery result correspondence unavailable');
                return {
                    workId: captured.workId, conversationId: context.conversationId, sourceId, epoch: event.toEpoch, state: 'ACTIVE' as const,
                    physicalHistory: 'verified', execution: 'not dispatched', withdrawCancelledWait: !!saved.cancelledWait
                };
            });
        })();
        return this.trackContextInput(task);
    }
    recoverOrdinaryWorkAdmission(input: {
        workId: string;
        expectedContext: string;
        reason: string;
    }, validate: () => unknown) {
        this.assertOpen();
        this.assertNoApplicationMutation();
        const captured = { ...input };
        if (!isOwnerRecoveryReason(captured.reason))
            throw Error('Enter a nonblank owner recovery reason of at most 4,096 bytes');
        const check = () => {
            this.assertOpen();
            if (validate() !== undefined)
                throw Error('Synchronous owner recovery validation required');
            const context = this.inspectOrdinaryWorkRecovery(captured.workId);
            if (!context.eligible || context.fingerprint !== captured.expectedContext || !context.conversationId)
                throw Error('Original ordinary recovery context changed or is held; reopen /work');
            this.assertTarget(context.conversationId);
            if (this.interactions.getHandle(context.conversationId))
                throw Error('Original native response must settle before admission recovery');
            return context;
        };
        check();
        return this.store.tx(() => {
            const context = check(),
                view = this.store.one('SELECT resource,data FROM conversation_state WHERE conversation=?', context.conversationId),
                sourceId = randomUUID(),
                data = JSON.parse(view.data);
            const raw = JSON.stringify({
                version: 1, workId: context.workId, conversationId: context.conversationId, reason: captured.reason,
                previous: { state: context.workState, epoch: context.workEpoch, generation: context.workGeneration, conversation: view },
                withdrawCancelledWait: context.withdrawCancelledWait, withdrawConsumedWait: context.withdrawConsumedWait
            });
            if (Buffer.byteLength(raw) > 131072)
                throw Error('Original recovery source exceeds its bounded profile');
            this.store.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, null,
                JSON.stringify({
                    kind: 'owner-ordinary-admission-recovery', uid: process.getuid?.(), workId: context.workId,
                    conversationId: context.conversationId
                }),
                raw);
            this.store.run("UPDATE works SET state='ACTIVE',epoch=epoch+1 WHERE id=?", context.workId);
            if (context.withdrawCancelledWait || context.withdrawConsumedWait) {
                delete data.waitHandles;
                delete data.continuationAuthorized;
                delete data.sourceIdentity;
                this.store.run("UPDATE conversation_state SET resource='IDLE',data=? WHERE conversation=?", JSON.stringify(data), context.conversationId);
            }
            const result = this.inspectWorkRecovery(context.workId);
            if (result.state !== 'ACTIVE' || result.epoch !== context.workEpoch + 1 || result.conversationId !== context.conversationId)
                throw Error('Original ordinary recovery result correspondence unavailable');
            return {
                workId: context.workId, conversationId: context.conversationId, sourceId, epoch: result.epoch,
                generation: context.workGeneration, withdrawCancelledWait: context.withdrawCancelledWait,
                withdrawConsumedWait: !!context.withdrawConsumedWait, state: 'ACTIVE' as const
            };
        });
    }
    private workAllowanceHold(lineage: string): { unsettled: boolean; workId?: string } {
        const heldWorks = new Set<string>(), preparingLineages = new Set<string>();
        for (const [cid, op] of this.managedOperations) {
            if (op.workId)
                heldWorks.add(op.workId);
            else {
                const source = this.store.one('SELECT w.lineage FROM conversation_state s JOIN works w ON w.id=s.work WHERE s.conversation=?', cid);
                if (source)
                    preparingLineages.add(source.lineage);
                const binding = contextBinding(this.store, cid);
                if (binding?.family.budgetLineage)
                    preparingLineages.add(binding.family.budgetLineage);
            }
        }
        const hold = inspectWorkFamilyHold(this.store, lineage, id => this.active.has(id) || heldWorks.has(id));
        return hold.unsettled ? hold : { unsettled: preparingLineages.has(lineage) };
    }
    private workAllowanceUnsettled(lineage: string): boolean {
        return this.workAllowanceHold(lineage).unsettled;
    }
    /** Read-only hold observation. Confirmation still uses the owning transaction. */
    inspectWorkAllowanceExtension(workId: string) {
        const snapshot = this.inspectWorkAllowance(workId);
        const hold = this.workAllowanceHold(snapshot.lineageRoot);
        return { snapshot, unsettled: hold.unsettled, ...(hold.workId ? { holdingWorkId: hold.workId } : {}) };
    }
    extendWorkAllowance(input: {
        expected: WorkAllowanceSnapshot;
        kind: 'execution' | 'resolution';
        additional: number;
        reason: string;
    }) {
        this.assertOpen();
        input = structuredClone(input);
        if (!['execution', 'resolution'].includes(input.kind) || typeof input.reason !== 'string' || !input.reason.trim())
            throw Error('Select a work allowance and provide an explicit owner reason');
        const validate = () => assertAllowanceExtension(this.store, input.expected, input.kind, input.additional,
            lineage => this.workAllowanceUnsettled(lineage));
        try {
            if (input.kind === 'execution')
                return this.extendExecutionAllowance({ workId: input.expected.workId, additional: input.additional, reason: input.reason }, validate);
            return this.changes.extend(input.expected.workId, input.additional, input.reason, validate);
        }
        catch (error) {
            throw new ControllerError('WORK_ALLOWANCE_REFUSED', error instanceof Error ? error.message : 'Original work allowance unavailable',
                'Inspect /work ' + input.expected.workId + ' and its shared lineage; settle/reconcile retained work before a fresh explicit extension',
                input.expected.workId);
        }
    }
    goalRecoveryWorkIds(goalId: string) { this.assertOpen(); return this.goals.recoveryWorks(goalId); }
    inspectGoalWorkRecovery(goalId: string, includePending = true) {
        const linked = this.goalRecoveryWorkIds(goalId);
        try {
            const pending = includePending ? linked.filter(work =>
                this.store.one('SELECT work FROM change_state WHERE work=?', work) && this.changes.hasPendingSourceInput(work)) : [];
            return { linked, pending };
        } catch (error) {
            // Keep the registry accessible, but never infer a sole match from partial evidence.
            return { linked, pending: undefined, failure: String(error) };
        }
    }
    goalPendingSourceWork(goalId: string): string | undefined {
        const { pending } = this.inspectGoalWorkRecovery(goalId);
        return pending?.length === 1 ? pending[0] : undefined;
    }
    hasLiveChangeOperation(workId: string): boolean {
        this.assertOpen();
        return this.hasManagedSupervisor(workId) || !!this.changeCore?.inspectActiveOperation(workId);
    }
    /** Recorded stage and exact owned live check, without inferring procedure eligibility. */
    inspectChangeActivity(workId: string): {
        workId: string;
        epoch: number;
        state: string;
        recordedPhase: string;
        activationPending: boolean;
        /** Historical first host refusal only; not current eligibility or criteria fit. */
        recordedModelContextFailure?: ModelContextFailureCode;
        recordedPlanningFailure?: PlanningFailureView;
        recordedProviderFailure?: ProviderFailureView;
        recordedRoleRequestLimit?: RoleRequestLimitView;
        activeCheck?: NonNullable<ReturnType<ChangeCore['inspectActiveOperation']>>['check'];
    } | undefined {
        this.assertOpen();
        const row = this.store.one("SELECT w.id,w.epoch,w.state,c.phase,json_extract(w.data,'$.ownerRootActivation.state') AS activation,CASE WHEN c.phase='BLOCKED' AND json_type(c.data,'$.blocked')='array' THEN substr(json_extract(c.data,'$.blocked[0]'),1,512) END AS contextCause FROM works w JOIN change_state c ON c.work=w.id WHERE w.id=?",
            workId);
        if (!row)
            return undefined;
        const recordedModelContextFailure = modelContextFailureCode(row.contextCause);
        const recordedFailures = row.phase === 'BLOCKED' && row.state === 'ACTIVE' && row.activation !== 'PENDING'
            ? this.changes.recordedProducerFailures(workId) : undefined;
        const activeCheck = this.changeCore?.inspectActiveOperation(workId)?.check;
        return {
            workId: row.id, epoch: row.epoch, state: row.state, recordedPhase: row.phase, activationPending: row.activation === 'PENDING',
            ...(activeCheck ? { activeCheck } : {}),
            ...(recordedFailures?.planningFailure ? { recordedPlanningFailure: recordedFailures.planningFailure } : {}),
            ...(recordedFailures?.providerFailure ? { recordedProviderFailure: recordedFailures.providerFailure } : {}),
            ...(recordedFailures?.roleRequestLimit ? { recordedRoleRequestLimit: recordedFailures.roleRequestLimit } : {}),
            ...(recordedModelContextFailure ? { recordedModelContextFailure } : {})
        };
    }
    inspectChangeModelPrerequisites(workId: string) {
        this.assertOpen();
        if ([...this.managedOperations.values()].some(operation => operation.workId === workId))
            return { stage: 'busy', roles: [] as readonly import('../workflow/types.js').Role[] };
        return this.changes.inspectModelPrerequisites(workId);
    }
    inspectChangeContinuationPrerequisites(workId: string) {
        const stage = this.inspectChangeModelPrerequisites(workId);
        return { ...stage, allowanceHold: this.changes.inspectContinuationAllowance(workId, stage) };
    }
    inspectChangeResumeDirections(workId: string) {
        this.assertOpen();
        const held = this.interactions.impacts(workId, true).filter(input => input.data.effectHold);
        return { count: held.length, fingerprint: hash(held) };
    }
    /** Human inspection only. Keep submitted text out of shared result and resume projections. */
    inspectPendingOwnerInstructions(workId: string, conversationId: string) {
        this.assertOpen();
        // A normal conversation inspection can initialize missing state. Require the recorded owner as it stands.
        const owner = this.store.one(`SELECT c.project FROM conversations c JOIN conversation_state s ON s.conversation=c.id
            JOIN conversation_views v ON v.conversation=c.id JOIN conversation_relations r ON r.child=c.id
            WHERE c.id=? AND s.archived=0 AND CASE WHEN json_valid(s.data) THEN
                json_extract(s.data,'$.role') IS NULL AND coalesce(json_extract(s.data,'$.lifecycle.deleted'),0)=0 END`, conversationId);
        if (!owner?.project || !this.isDirectChangeOwner(workId, conversationId, owner.project))
            return;
        const held = this.interactions.impacts(workId, true).filter(input => input.data.effectHold);
        const entries = [];
        for (const input of held) {
            if (input.conversation !== conversationId || input.sourceOrigin !== 'owner-conversation-input') continue;
            try {
                const entry = ownerInstruction(this.store, owner.project, input);
                if (entry) entries.push(entry);
            } catch {
                // An unverifiable submission still holds delivery. Never substitute the parsed or queued text.
            }
        }
        return { entries, omitted: held.length - entries.length };
    }
    inspectChange(workId: string) {
        return this.changes.inspect(workId);
    }
    inspectChangeDevelopmentAllowance(workId: string) {
        return this.changes.inspectDevelopmentPolicy(workId);
    }
    configureChangeDevelopmentAllowance(options: { workId: string; expectedFingerprint: string; reason: string; policy: import('./development-allowance.js').DevelopmentPolicy }) {
        return this.changes.configureDevelopmentPolicy(options);
    }
    /** Stable registered scope for retained delivery records, independent of result assessment. */
    inspectDeliveryWork(workId: string) {
        this.assertOpen();
        const row = this.store.one(`SELECT w.id AS workId,w.epoch,w.lineage AS lineageRoot,
            p.id AS projectId,p.root AS sourceRoot,s.id AS sourceId,s.conversation,s.origin,s.raw
            FROM works w JOIN change_state c ON c.work=w.id
            JOIN projects p ON p.id=w.project JOIN sources s ON s.id=w.source
            WHERE w.id=? AND json_valid(s.origin)`, workId);
        if (!row)
            return;
        return {
            workId: row.workId as string, projectId: row.projectId as string,
            sourceRoot: row.sourceRoot as string, fingerprint: hash(row)
        };
    }
    inspectChangeResult(workId: string, options?: ChangeResultOptions) {
        this.assertOpen();
        return this.changes.inspectResult(workId, options);
    }
    inspectRetainedChangeFile(input: import('./retained-change-file.js').RetainedChangeFileRequest) {
        this.assertOpen();
        const request = structuredClone(input);
        const signal = AbortSignal.any([this.contextAbort.signal, AbortSignal.timeout(operationalDefaults.artifactTimeoutMs)]);
        return this.trackContextInput(import('./retained-change-file.js').then(({ readRetainedChangeFile }) =>
            readRetainedChangeFile(this.store, this.options.installationHome, request, signal)));
    }
    /** Owner-local copy receipts are observations; they confer no completion or publication standing. */
    listReviewedFolderCopies(workId: string): FolderCopyReceipt[] {
        this.assertOpen();
        return this.readReviewedFolderCopies(workId);
    }
    private readReviewedFolderCopies(workId: string): FolderCopyReceipt[] {
        const row = this.store.one('SELECT data FROM works WHERE id=?', workId);
        if (!row) throw Error('Original work unavailable');
        const records = JSON.parse(row.data).reviewedFolderCopies ?? [];
        return folderCopyReceipts(records, workId);
    }
    prepareReviewedFolderCopy(input: { workId: string; destination: string }, controls?: { signal?: AbortSignal; validate?: () => void }) {
        this.assertOpen();
        const { workId, destination } = structuredClone(input);
        const signal = AbortSignal.any([this.contextAbort.signal, ...(controls?.signal ? [controls.signal] : [])]);
        const guard = () => {
            this.assertOpen(); this.assertExecutionAdmission(); signal.throwIfAborted();
            if (this.interactionQuiesced || this.active.has(workId) || this.effectsCore?.hasActiveWork(workId))
                throw Error('Work or interaction host busy; copy held');
            if (controls?.validate?.() !== undefined) throw Error('Synchronous copy source check required');
        };
        guard();
        const task = prepareReviewedFolderCopy({
            capture: () => this.changes.captureSourceSaveInput(workId), guardInput: value => this.changes.sourceSaveInputGuard(value), guard,
            prepareDestination: async destination => {
                const { savedStartupPaths } = await import('../app/startup.js');
                guard();
                const saved = savedStartupPaths(this.options.installationHome);
                const assertReceivers = localReceiverGuard(this.store, destination);
                let paths: { revision: string | undefined; projects: string[]; retained: string[] } | undefined;
                const assertCurrent = () => {
                    saved.assertCurrent();
                    // Reuse recorded names only. Active authority and the physical paths can move without a database write.
                    const revision = this.store.committedRevision();
                    if (!paths || !revision || paths.revision !== revision)
                        paths = { revision, projects: this.listProjects().map(project => project.sourceRoot), retained: this.retainedRuntimePaths() };
                    let overlapsProject: boolean;
                    try { overlapsProject = paths.projects.some(root => conflictsWithRegistration(destination, root)); }
                    catch (cause) {
                        throw new FolderCopyRefused('destination', 'Cannot verify separation from registered projects', { cause });
                    }
                    if (inside(destination, this.options.installationHome) || destinationWithin(this.options.installationHome, destination) || overlapsProject)
                        throw new FolderCopyRefused('destination', 'Copy destination must be separate from application storage and registered projects');
                    try { assertReceivers(); }
                    catch (cause) {
                        throw new FolderCopyRefused('destination', 'Copy destination must be separate from registered local Git receivers', { cause });
                    }
                    try { this.assertStartupRootDisjoint(destination, this.modelResource, saved.paths, paths.retained); }
                    catch (cause) {
                        throw new FolderCopyRefused('destination', 'Cannot verify separation from startup paths', { cause });
                    }
                };
                return { assertCurrent, revalidate: () => saved.assertCurrent(true) };
            },
            retain: receipt => this.store.tx(() => {
                const records = this.readReviewedFolderCopies(workId), previous = records.findIndex(record => record.id === receipt.id);
                if (previous < 0 && records.length >= 32) throw Error('Folder-copy receipt limit reached; no new copy admitted');
                if (previous < 0) records.push(receipt); else records[previous] = receipt;
                folderCopyReceipts(records, workId);
                const data = JSON.parse(this.store.one('SELECT data FROM works WHERE id=?', workId).data);
                this.store.run('UPDATE works SET data=? WHERE id=?', JSON.stringify({ ...data, reviewedFolderCopies: records }), workId);
            }),
        }, destination, signal).then(prepared => ({
            review: prepared.review, assertCurrent: prepared.assertCurrent,
            get admitted() { return prepared.admitted; },
            copy: (copySignal: AbortSignal, validate: () => void) => {
                guard();
                return this.trackContextInput(prepared.copy(AbortSignal.any([signal, copySignal]), validate));
            },
        }));
        return this.trackContextInput(task);
    }
    driveChange(options: DriveChangeOptions, reviewed?: ProjectDirectory) {
        this.assertManagedDispatch(options.workId);
        this.assertWorkTarget(options.workId);
        const directory = reviewed && this.changeCaptureDirectory({ workId: options.workId }, reviewed);
        return this.changes.drive(options, directory);
    }
    inspectChangeCriteriaRefresh(workId: string) {
        this.assertOpen();
        this.assertWorkLifecycle(workId);
        return this.changes.inspectCriteriaRefresh(workId);
    }
    refreshChangeCriteria(options: {
        workId: string;
        reason: string;
        expectedEpoch?: number;
        expectedFingerprint?: string;
    }, validate?: () => void) {
        this.assertManagedDispatch(options.workId);
        this.assertWorkTarget(options.workId);
        return this.changes.refreshCriteria(options, validate);
    }
    planChange(options: ChangeOperation) {
        this.assertManagedDispatch(options.workId);
        this.assertWorkTarget(options.workId);
        return this.changes.plan(options, true);
    }
    implementChange(options: ChangeOperation) {
        this.assertManagedDispatch(options.workId);
        this.assertWorkTarget(options.workId);
        return this.changes.implement(options);
    }
    repairChange(options: ChangeOperation) {
        this.assertManagedDispatch(options.workId);
        this.assertWorkTarget(options.workId);
        return this.changes.implement(options, true);
    }
    checkChange(options: CheckChangeOperation) {
        this.assertManagedDispatch(options.workId);
        this.assertWorkTarget(options.workId);
        return this.changes.checks(options);
    }
    reviewChange(options: ChangeOperation) {
        this.assertManagedDispatch(options.workId);
        this.assertWorkTarget(options.workId);
        return this.changes.review(options);
    }
    resolveChange(options: ChangeOperation) {
        this.assertManagedDispatch(options.workId);
        this.assertWorkTarget(options.workId);
        return this.changes.resolve(options);
    }
    confirmNit(options: ChangeOperation) {
        this.assertManagedDispatch(options.workId);
        this.assertWorkTarget(options.workId);
        return this.changes.confirm(options);
    }
    extendResolutionAllowance(options: {
        workId: string;
        additional: number;
        reason: string;
    }) {
        return this.changes.extend(options.workId, options.additional, options.reason);
    }
    private protectionCore: ProjectProtection | undefined;
    private get protection() {
        return this.protectionCore ??= new ProjectProtection(this.store, () => this.assertOpen(), async (works) => {
            const handles = works.map(work => this.active.get(work)).filter((handle): handle is NonNullable<typeof handle> => !!handle);
            for (const handle of handles)
                handle.abort.abort();
            await Promise.all(handles.map(handle => handle.done));
        });
    }
    inspectProjectProtection(projectId: string) { return this.protection.inspect(projectId); }
    setProjectProtection(input: import('./protection-types.js').SetProjectProtection, signal?: AbortSignal) { return this.protection.set(input, signal); }
    private async prepareProjectRoot(root: string) {
        const { prepareRegistrationGuard } = await import('../app/startup.js');
        const saved = await prepareRegistrationGuard(this.options.installationHome, this.listProjects().map(project => project.sourceRoot), root);
        const assertReceivers = localReceiverGuard(this.store, root);
        return () => {
            saved();
            this.assertStartupRootDisjoint(root);
            assertReceivers();
        };
    }
    /** Explicit empty-folder creation. Registration and conversation attachment remain distinct outcomes. */
    createProject(options: { id: string; sourceRoot: string; captureProfile?: CaptureProfile }, validateSource?: () => void): Promise<Project> {
        if (typeof options.id !== 'string') throw Error('Project creation requires a literal string identifier');
        const projectId = id(options.id), sourceRoot = options.sourceRoot;
        const captureProfile = validateCaptureProfile(options.captureProfile ?? this.options.captureProfile ?? {});
        const guard = () => {
            this.assertOpen(); this.assertExecutionAdmission();
            if (this.interactionQuiesced) throw Error('Interaction host admission quiesced; project creation cancelled');
            if (validateSource?.() !== undefined) throw Error('Synchronous project creation source check required');
        };
        guard();
        if (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot) || path.resolve(sourceRoot) !== sourceRoot ||
            /[\x00-\x1f\x7f]/u.test(sourceRoot) || path.dirname(sourceRoot) === sourceRoot)
            throw new ControllerError('PROJECT_CREATE_PATH', 'A new project requires one absent folder under an existing canonical absolute parent',
                'Choose a new folder path; use registration for an existing folder');
        const parent = path.dirname(sourceRoot);
        return this.trackContextInput((async () => {
            guard();
            const canonicalParent = await fs.realpath(parent), parentStat = await fs.lstat(parent);
            guard();
            if (canonicalParent !== parent || !parentStat.isDirectory() || parentStat.isSymbolicLink())
                throw new ControllerError('PROJECT_CREATE_PARENT', 'The parent must be an existing canonical directory',
                    'Choose the resolved existing parent directory; no intermediate folders are created');
            const assertParent = () => {
                guard();
                const current = lstatSync(parent);
                if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== parentStat.dev || current.ino !== parentStat.ino ||
                    realpathSync(parent) !== parent)
                    throw Error('Project parent changed; inspect the destination before creating or registering a folder');
            };
            if (inside(sourceRoot, this.options.installationHome) || inside(this.options.installationHome, sourceRoot))
                throw new ControllerError('PROJECT_ROOT', 'Project and private installation roots must be disjoint',
                    'Choose a destination outside application storage');
            const assertRoot = await this.prepareProjectRoot(sourceRoot);
            assertParent();
            if (this.listProjects().some(project => project.id === projectId))
                throw new ControllerError('PROJECT_REBIND', 'Project ID already exists', 'Choose a different project name or select its existing registration');
            assertRoot();
            await fs.mkdir(sourceRoot, { mode: 0o700 }); // Exclusive absent leaf; never adopt or populate an existing path.
            try {
                assertParent();
                const created = await fs.lstat(sourceRoot);
                const assertCreated = () => {
                    assertParent();
                    const current = lstatSync(sourceRoot);
                    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== created.dev || current.ino !== created.ino ||
                        realpathSync(sourceRoot) !== sourceRoot)
                        throw Error('New project folder changed before registration');
                };
                assertCreated();
                return await this.registerProject({ id: projectId, sourceRoot, captureProfile }, assertCreated);
            } catch (error) {
                throw new ControllerError('PROJECT_CREATED_NOT_REGISTERED', 'Created project folder, but registration did not complete: ' + sourceRoot,
                    'The folder is retained; no files were seeded and no model, Git operation or task was started. Inspect this path, then register the existing folder separately. ' + String(error));
            }
        })());
    }
    async registerProject(options: {
        id: string;
        sourceRoot: string;
        captureProfile?: CaptureProfile;
    }, validateSource?: () => void): Promise<Project> {
        const assertRegistrationOpen = () => {
            this.assertOpen();
            this.assertNoApplicationMutation();
            if (this.interactionQuiesced)
                throw Error('Interaction host admission quiesced; project registration cancelled');
        };
        assertRegistrationOpen();
        const { id: projectId, sourceRoot, captureProfile = this.options.captureProfile ?? {} } = options;
        id(projectId);
        const profile = validateCaptureProfile(captureProfile);
        const root = await fs.realpath(sourceRoot), original = await fs.stat(root);
        if (!original.isDirectory() || inside(root, this.options.installationHome) || inside(this.options.installationHome, root))
            throw new ControllerError('PROJECT_ROOT', 'Project and private installation roots must be disjoint',
                'Select an explicit source directory outside controller state');
        const assertRoot = await this.prepareProjectRoot(root);
        if (validateSource?.() !== undefined)
            throw Error('Synchronous project registration source check required');
        assertRegistrationOpen();
        const current = lstatSync(root);
        if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino || realpathSync.native(sourceRoot) !== root)
            throw Error('Project folder changed during registration; review the source directory again');
        assertRoot();
        const old = this.store.one('SELECT * FROM projects WHERE id=?', projectId);
        if (old && old.root !== root)
            throw new ControllerError('PROJECT_REBIND', 'Project ID already names another root', 'Register a different explicit project ID');
        this.store.run('INSERT OR IGNORE INTO projects(id,root,profile) VALUES(?,?,?)', projectId, root, JSON.stringify(profile));
        return { id: projectId, sourceRoot: root, captureProfile: old ? JSON.parse(old.profile) : profile };
    }
    listProjects(): Project[] {
        this.assertOpen();
        return this.store.all('SELECT * FROM projects ORDER BY id').map(row => ({ id: row.id, sourceRoot: row.root, captureProfile: JSON.parse(row.profile) }));
    }
    private workSummary(w: ReturnType<Controller['work']>): Omit<WorkView, 'runs'> {
        const workId = w.id,
            source = this.store.one('SELECT * FROM sources WHERE id=?', w.source),
            requirement = this.store.one('SELECT * FROM requirements WHERE work=? ORDER BY version DESC LIMIT 1', workId);
        return {
            workId: w.id, projectId: w.project, state: w.state, epoch: w.epoch, lineageRoot: w.lineage,
            ...(w.state === 'CANCELLED' ? { cancellationSourceId: this.store.latestOwnerCancellation(w) } : {}),
            source: { ...source, origin: JSON.parse(source.origin) }, interpretation: JSON.parse(requirement.interpretation),
            allowance: this.store.one('SELECT lim AS "limit",consumed,reserved FROM budgets WHERE lineage=? AND kind=?', w.lineage, 'execution'),
            obligations: this.store.all('SELECT data FROM obligations WHERE work=?', workId).map(r => JSON.parse(r.data)),
            currentResult: w.current_result ? JSON.parse(this.store.one('SELECT data FROM results WHERE id=?', w.current_result).data) : null
        };
    }
    inspectWork(workId: string): WorkView {
        this.assertOpen();
        return {
            ...this.workSummary(this.work(workId)),
            runs: this.store.all('SELECT * FROM runs WHERE work=?', workId).map(r => {
                const capacityHold = r.phase === 'CAPACITY_HELD' ? this.store.all(`SELECT id,state,json_extract(data,'$.queueHold') AS reason
                FROM capacity_leases WHERE run=? AND state IN ('QUEUE_HELD','QUARANTINED')`, r.id) : undefined;
                let data;
                try { data = JSON.parse(r.data); } catch { data = r.data; }
                return { ...r, data, ...(capacityHold ? { capacityHold } : {}) };
            })
        };
    }
    private readLocalCheckEvidence(projectId: string, workId: string, resultId?: string): import('./local-evidence.js').LocalEvidenceSource {
        this.assertOpen();
        const w = this.work(workId), project = this.listProjects().find(p => p.id === projectId);
        if (!project || w.project !== projectId)
            throw new ControllerError('LOCAL_EVIDENCE_UNAVAILABLE', 'Original check and selected registered project differ',
                'Select the original check project and work; do not substitute another result', workId);
        const selected = resultId ?? w.current_result;
        const resultRow = selected ? this.store.one('SELECT * FROM results WHERE id=?', selected) : null;
        const run = resultRow ? this.store.one('SELECT * FROM runs WHERE id=?', resultRow.run) : null, data = run ? JSON.parse(run.data) : null;
        const capacity = run && data?.capacityId
            ? this.store.one('SELECT * FROM capacity_leases WHERE id=? AND work=? AND run=?', data.capacityId, w.id, run.id)
            : null;
        const pending = !capacity || capacity.state !== 'RELEASED' || workFamilyUnsettled(this.store, w.lineage, id => this.active.has(id));
        return {
            project, work: this.workSummary(w), workGeneration: w.generation, pending,
            capacityReleased: !!capacity && capacity.state === 'RELEASED',
            resultRow: resultRow ? { ...resultRow, data: JSON.parse(resultRow.data) } : null, run: run ? { ...run, data } : null,
            observations: run
                ? this.store.all('SELECT id,data FROM observations WHERE run=? ORDER BY rowid', run.id).map(row => ({ ...row, data: JSON.parse(row.data) }))
                : []
        };
    }
    inspectLocalCheckEvidence(options: {
        projectId: string;
        workId: string;
        gitBinary: string;
        signal?: AbortSignal;
    }) {
        this.assertOpen();
        const { projectId, workId, gitBinary } = options;
        const read = () => this.readLocalCheckEvidence(projectId, workId);
        const task = (async () => {
            try {
                const signal = this.localObservationSignal(options.signal, projectId);
                const { inspectLocalEvidence } = await import('./local-evidence.js');
                const { evidence } = await inspectLocalEvidence({
                    read, installationHome: this.options.installationHome,
                    projectRoots: this.listProjects().map(p => p.sourceRoot), gitBinary, signal
                });
                // Removal of the private capture is asynchronous and can itself
                // fail. Only a successful cleanup may settle as cancellation.
                signal.throwIfAborted();
                return evidence;
            }
            catch (error) {
                if (error instanceof ControllerError)
                    throw error;
                throw new ControllerError('LOCAL_EVIDENCE_UNAVAILABLE', 'Local evidence inspection failed or was interrupted',
                    'Inspect the original work and native Git prerequisites, keep source/configuration stable and retry; this refusal is not a successful check',
                    workId);
            }
        })();
        return this.trackContextInput(task);
    }
    localCommitCandidate(options: {
        projectId: string;
        workId: string;
        gitBinary: string;
        messageFile: string;
        reviewedMessageSha256?: string;
        signal?: AbortSignal;
    }, assertCurrent?: () => void) {
        const { projectId, workId, gitBinary, messageFile, reviewedMessageSha256 } = options;
        return this.localCommitObservation(options.signal, async (signal) => {
            const { createLocalCandidate } = await import('./local-candidate.js');
            return createLocalCandidate({
                controller: this, projectId, workId, gitBinary, messageFile, reviewedMessageSha256, signal,
                ...assertCurrent ? { assertCurrent } : {}, read: () => {
                    assertCurrent?.();
                    return this.readLocalCheckEvidence(projectId, workId);
                }
            });
        }, projectId);
    }
    auditLocalCommit(options: {
        projectId: string;
        candidateId: string;
        commitRef: string;
        gitBinary: string;
        signal?: AbortSignal;
    }, assertCurrent?: () => void) {
        const { projectId, candidateId, commitRef, gitBinary } = options;
        return this.localCommitObservation(options.signal, async (signal) => {
            const { auditLocalCommit } = await import('./local-candidate.js');
            assertCurrent?.();
            const result = await auditLocalCommit({
                controller: this, projectId, candidateId, commitRef, gitBinary, signal, read: (workId, resultId) => {
                    assertCurrent?.();
                    return this.readLocalCheckEvidence(projectId, workId, resultId);
                }
            });
            assertCurrent?.();
            return result;
        });
    }
    inspectLocalCandidateCheck(options: { projectId: string; candidateId: string; signal?: AbortSignal }, assertCurrent?: () => void) {
        const { projectId, candidateId } = options;
        return this.localCommitObservation(options.signal, async signal => {
            const { inspectLocalCandidateCheck } = await import('./local-candidate.js');
            signal.throwIfAborted();
            assertCurrent?.();
            const result = inspectLocalCandidateCheck({
                controller: this, projectId, candidateId,
                read: (workId, resultId) => this.readLocalCheckEvidence(projectId, workId, resultId),
            });
            signal.throwIfAborted();
            assertCurrent?.();
            return result;
        });
    }
    private localObservationSignal(caller: AbortSignal | undefined, captureProject?: string) {
        // Reserve a pass for capture and a second for hashing the retained bytes.
        // Metadata work includes repeated full Git observations, each command still bounded.
        const row = captureProject === undefined ? undefined : this.store.one('SELECT profile FROM projects WHERE id=?', captureProject);
        const pass = row ? validateCaptureProfile(JSON.parse(row.profile)).timeoutMs : 0;
        const timeout = AbortSignal.timeout(Math.min(maximumTimerMs, 2 * pass + defaultTransferTimeoutMs));
        return AbortSignal.any([this.contextAbort.signal, timeout, ...(caller ? [caller] : [])]);
    }
    private localCommitObservation<T>(caller: AbortSignal | undefined, operation: (signal: AbortSignal) => Promise<T>, captureProject?: string): Promise<T> {
        this.assertOpen();
        const task = (async () => {
            try {
                return await operation(this.localObservationSignal(caller, captureProject));
            }
            catch (error) {
                if (error instanceof ControllerError)
                    throw error;
                throw new ControllerError('LOCAL_CANDIDATE_UNAVAILABLE', 'Local candidate observation failed or was interrupted',
                    'Inspect the original candidate, check and trusted Git prerequisites. No commit, rollback or approval was performed.');
            }
        })();
        return this.trackContextInput(task);
    }
    private registeredProject(projectId: string) {
        const project = this.store.one('SELECT * FROM projects WHERE id=?', projectId);
        if (!project)
            throw new ControllerError('MISSING_PROJECT', 'Explicit project is not registered', 'Register the project ID first');
        return project;
    }
    private admit(projectId: string, kind: string, raw: string, checkpoint?: string, cwd: 'work' | 'scratch' = 'work',
        invocation?: Record<string, unknown>, modelBaseline?: WorkModelBaseline, investigation?: {
            assertCurrent(): void;
            directory: ProjectSourceIdentity;
            mode: Record<string, unknown>;
            identity: ReturnType<typeof modelConfigurationIdentity>;
        }, managed?: { limits: InitialWorkLimits; initialize(workId: string): void },
        local?: { assertCurrent(): void; directory: ProjectSourceIdentity }) {
        const applicationModelBaseline = modelBaseline === undefined ? undefined : captureWorkModelBaseline(modelBaseline);
        this.assertOpen();
        this.assertExecutionAdmission();
        if (checkpoint)
            this.assertWorkTarget(checkpoint);
        const ownerEntry = invocation?.kind === 'owner-conversation-change';
        if (ownerEntry) {
            const cid = String(invocation!.conversationId), operation = this.managedOperations.get(cid);
            if (!operation || operation.token !== invocation!.ownerToken)
                throw Error('Original managed owner operation is unavailable');
            this.assertTarget(cid, false, undefined, operation.token);
        }
        else if (invocation) {
            if (invocation.conversationId)
                this.assertTarget(String(invocation.conversationId));
            const sourceActor = invocation.actor as import('./interaction-types.js').NativeIdentity | undefined;
            if (sourceActor)
                this.assertTarget(sourceActor.conversationId);
            if (this.interactionQuiesced)
                throw new Error('Interaction admission quiesced');
            const assignment = this.store.one('SELECT * FROM conversation_assignments WHERE id=?', String(invocation.assignmentId));
            if (!assignment || assignment.state === 'CANCELLED')
                throw new Error('Assigned task cancelled before work admission');
            const actor = invocation.actor as import('./interaction-types.js').NativeIdentity;
            const parent = this.work(actor.workId);
            if (parent.state === 'CANCELLED' || parent.epoch !== this.store.one('SELECT epoch FROM runs WHERE id=?', actor.runId)?.epoch)
                throw new Error('Original assignment authority cancelled');
        }
        const project = this.registeredProject(projectId);
        validateCaptureProfile(JSON.parse(project.profile));
        if (!this.options.runtimeProfile && kind !== 'governed-change')
            throw new ControllerError('MISSING_RUNTIME', 'Execution requires an explicit runtime profile',
                'Supply absolute Docker client, context and immutable image');
        return this.store.tx(() => {
            const request = local ?? investigation;
            request?.assertCurrent();
            const directory = request && requireProjectDirectory(project.root, request.directory);
            if (ownerEntry) {
                const cid = String(invocation!.conversationId),
                    view = this.interactions.inspect(cid),
                    choice = this.getConversationModelChoice(cid),
                    route = this.ownerChangeStartRoute(cid, projectId);
                if (view.generation !== invocation!.expectedGeneration || view.projectId !== projectId ||
                    choice.revision !== invocation!.expectedModelRevision || hash(route.snapshot) !== invocation!.routeFingerprint || route.workId)
                    throw Error('Managed owner target or original continuation changed before admission');
                const allowanceHold = managedStartExecutionHold(route.allowance);
                if (allowanceHold)
                    throw allowanceHold;
                if (hash(route.allowance ?? null) !== invocation!.allowanceFingerprint)
                    throw new ControllerError('MANAGED_START_ALLOWANCE_CHANGED', 'Managed work allowance changed before admission',
                        'Open managed start again to review its current balance');
                this.assertOwnerChangeIdle(cid);
            }
            if (invocation?.assignmentId) {
                validateContextAssignmentLaunch(this.store, String(invocation.assignmentId), 'fresh-begin');
                const assignment = this.store.one('SELECT target,data FROM conversation_assignments WHERE id=?', String(invocation.assignmentId));
                if (!assignment || invocation.conversationId !== assignment.target || projectId !== JSON.parse(assignment.data).projectId)
                    throw new Error('Assigned task invocation differs from retained target or project');
            }
            if (applicationModelBaseline?.source.kind === 'conversation') {
                const source = applicationModelBaseline.source,
                    view = this.interactions.inspect(source.conversationId),
                    choice = this.getConversationModelChoice(source.conversationId);
                this.assertTarget(source.conversationId, false, undefined, ownerEntry ? invocation!.ownerToken as symbol : undefined);
                if (view.projectId !== projectId || choice.revision !== source.choiceRevision || choice.kind !== 'managed' ||
                    choice.provider !== applicationModelBaseline.choice.provider || choice.modelId !== applicationModelBaseline.choice.modelId ||
                    choice.thinkingLevel !== applicationModelBaseline.choice.thinkingLevel)
                    throw Error('APPLICATION_MODEL_UNAVAILABLE: baseline conversation choice changed');
            }
            if (checkpoint && applicationModelBaseline)
                throw Error('APPLICATION_MODEL_UNAVAILABLE: continuation cannot replace its retained baseline');
            let w;
            const sourceId = randomUUID(), runId = randomUUID();
            let conversation: string | null = null;
            let previousHistory: string | undefined, previousSessionId: string | undefined;
            if (checkpoint) {
                w = this.continuationWork(checkpoint, projectId, kind);
                for (const prior of this.store.all('SELECT data FROM runs WHERE work=? ORDER BY rowid DESC', w.id)) {
                    const data = JSON.parse(prior.data);
                    if (data.attainedNative) {
                        previousHistory = data.historyRef;
                        previousSessionId = data.nativeSessionId;
                        break;
                    }
                }
                if (this.active.has(w.id))
                    throw new ControllerError('WORK_BUSY', 'Work already has an active attempt', 'Wait for settlement or cancel that work', w.id);
                if (workCleanupUnconfirmed(this.store, w))
                    throw new ControllerError('CLEANUP_UNKNOWN', 'Old producer cleanup is unresolved',
                        'Reconcile its exact retained producer before resume', w.id);
                this.store.run('UPDATE works SET state=?,epoch=epoch+1,generation=generation+1 WHERE id=?', 'ACTIVE', w.id);
                w = this.work(w.id);
                conversation = JSON.parse(w.data).conversation ?? null;
                this.store.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, conversation,
                    JSON.stringify({ kind: 'owner-host-continuation', uid: process.getuid?.(), pid: process.pid, event: randomUUID(), predecessor: w.id }),
                    raw);
                const version = this.store.one('SELECT MAX(version) AS v FROM requirements WHERE work=?', w.id).v + 1;
                this.store.run('INSERT INTO requirements VALUES(?,?,?,?)', w.id, version, raw,
                    JSON.stringify({
                        status: kind === 'investigation' ? 'unconfirmed' : 'not-applicable-local-command', sourceEvent: sourceId,
                        english: kind === 'investigation'
                            ? 'Read-only continuation; consequential implementation remains unavailable.'
                            : null
                    }));
                this.store.run('UPDATE works SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(w.data), latestRaw: raw, cwd }), w.id);
            }
            else {
                const workId = randomUUID();
                if (kind === 'investigation') {
                    conversation = randomUUID();
                    this.store.run('INSERT INTO conversations VALUES(?,?,NULL,1,?)', conversation, projectId, 'CREATED');
                    this.interactions.inspect(conversation);
                }
                if (ownerEntry)
                    conversation = String(invocation!.conversationId);
                this.store.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, conversation,
                    JSON.stringify(invocation ?? { kind: 'owner-host-invocation', uid: process.getuid?.(), pid: process.pid, event: randomUUID() }),
                    raw);
                const context = ownerEntry ? admitOwnerChange(this.store, String(invocation!.conversationId), workId, {
                    projectIds: [...assignmentProjects(projectId, this.options.interactionDelegation?.projectIds)],
                    maxAssignments: this.options.interactionDelegation?.maxAssignments ?? 8, rootWorkId: workId,
                }) : undefined;
                const metadata = context?.metadata ?? (kind === 'governed-change' && typeof invocation?.conversationId === 'string'
                    ? contextWorkMetadata(this.store, invocation.conversationId)
                    : {});
                const data = {
                    kind, raw, conversation: invocation?.conversationId ?? conversation, cwd, invocation,
                    ...(applicationModelBaseline ? { applicationModelBaseline } : {}),
                    ...(kind === 'governed-change' && (!invocation || ownerEntry) && !Object.hasOwn(metadata, 'contextContinuation')
                        ? { ownerRootActivation: pendingOwnerRoot(this.effects.ownerRootProfile()) }
                        : {}),
                    ...metadata, ...(context ? { delegation: context.delegation } : {})
                };
                this.store.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', workId, projectId, sourceId, context?.predecessor ?? null,
                    context?.lineage ?? workId, 'ACTIVE', 1, 1, null, JSON.stringify(data));
                w = this.work(workId);
                if (invocation?.assignmentId)
                    this.store.run('UPDATE conversation_assignments SET work=?,state=? WHERE id=?', w.id, 'RUNNING', String(invocation.assignmentId));
                if (context?.initializeBudgets !== false)
                    initializeWorkAllowances(this.store, w.lineage, managed?.limits);
                if (ownerEntry) {
                    const cid = String(invocation!.conversationId);
                    this.store.run('UPDATE conversation_state SET work=? WHERE conversation=?', w.id, cid);
                    this.store.run('UPDATE conversations SET generation=generation+1 WHERE id=?', cid);
                    this.managedOperations.get(cid)!.workId = w.id;
                }
                this.store.run('INSERT INTO requirements VALUES(?,?,?,?)', w.id, 1, raw, JSON.stringify(kind === 'investigation'
                    ? {
                        status: 'unconfirmed',
                        english: 'Read-only investigation of the selected project according to the retained owner request; no implementation/publication authorized.'
                    }
                    : { status: 'not-applicable-local-command' }));
            }
            const budget = this.store.one('SELECT * FROM budgets WHERE lineage=? AND kind=?', w.lineage, 'execution');
            if (budget.consumed + budget.reserved >= budget.lim)
                throw new ControllerError('BUDGET_EXHAUSTED', 'Retained execution allowance exhausted',
                    'Record an authorized bounded extension; renaming work does not reset it', w.id);
            this.store.run('UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind=?', w.lineage, 'execution');
            const runtimeProfile = this.options.runtimeProfile ? Object.freeze({ ...this.options.runtimeProfile }) : undefined;
            const staging = path.join(this.options.installationHome, 'inputs', runId);
            this.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', runId, w.id, w.epoch, w.generation, 'CREATED', staging, 'reserved', JSON.stringify({
                kind, raw, conversation, cwd, projectProtection: projectProtection(this.store, projectId), profile: runtimeProfile,
                createdAt: Date.now(), controllerPid: process.pid,
                ...(investigation ? { modelMode: investigation.mode, modelIdentity: investigation.identity } : {})
            }));
            managed?.initialize(w.id);
            return { w, runId, staging, project, directory, conversation, previousHistory, previousSessionId, runtimeProfile };
        });
    }
    private valid(runId: string) {
        const run = this.store.one('SELECT * FROM runs WHERE id=?', runId), w = this.work(run.work);
        return w.state === 'ACTIVE' && w.epoch === run.epoch && w.generation === run.generation;
    }
    private entry(runId: string) {
        this.assertExecutionAdmission();
        const producer = this.store.one('SELECT work,data FROM runs WHERE id=?', runId);
        if (producer) {
            this.assertWorkTarget(producer.work);
            const cid = JSON.parse(producer.data).conversation;
            if (cid)
                this.assertTarget(cid, false, producer.work);
            for (const allocation of this.store.all("SELECT conversation FROM conversation_state WHERE json_extract(data,'$.runId')=?", runId))
                this.assertTarget(allocation.conversation, false, producer.work);
        }
        assertRunProtection(this.store, runId);
        if (!this.valid(runId))
            throw new ControllerError('STALE_EXECUTION', 'Run no longer has execution standing', 'Inspect/correct cancellation or resume checkpoint',
                this.store.one('SELECT work FROM runs WHERE id=?', runId).work, runId);
    }
    private patchRun(runId: string, phase: string, patch: Record<string, unknown>) {
        const row = this.store.one('SELECT data FROM runs WHERE id=?', runId);
        this.store.run('UPDATE runs SET phase=?,data=? WHERE id=?', phase, JSON.stringify({ ...JSON.parse(row.data), ...patch }), runId);
    }
    private settleBudget(runId: string) {
        const run = this.store.one('SELECT * FROM runs WHERE id=?', runId);
        if (run.phase === 'CAPACITY_HELD') throw Error('Capacity settlement requires review of the original held reservation');
        if (run.reservation === 'reserved') {
            const w = this.work(run.work);
            this.store.run('UPDATE runs SET reservation=? WHERE id=? AND reservation=?', 'consumed', runId, 'reserved');
            this.store.run('UPDATE budgets SET reserved=reserved-1,consumed=consumed+1 WHERE lineage=? AND kind=?', w.lineage, 'execution');
        }
    }
    runLocalCheck(options: LocalCheckOptions): Promise<ObservationResult> { return this.runLocalCheckGuarded(options); }
    private async runLocalCheckGuarded(options: LocalCheckOptions, admissionGuard?: () => void): Promise<ObservationResult> {
        this.assertOpen();
        this.assertExecutionAdmission();
        if (['model', 'applicationModel', 'applicationModelBaseline', 'sessionPreferences'].some(key => Object.hasOwn(options, key)))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: local command observation has no model operand');
        options = { ...options };
        const checkpoint = options.continuationCheckpoint;
        const original = checkpoint ? this.continuationWork(checkpoint, options.projectId, 'command-observation') : undefined;
        if (options.cwd === undefined) {
            try {
                options.cwd = original ? retainedCheckDirectory(this.store, original) : 'work';
            } catch {
                throw new ControllerError('LOCAL_CHECK_UNAVAILABLE', 'Cannot verify the original local check directory',
                    'Inspect the work and its latest attempt before selecting a directory explicitly.', checkpoint);
            }
        }
        if (options.cwd !== 'work' && options.cwd !== 'scratch')
            throw new ControllerError('LOCAL_CHECK_UNAVAILABLE', 'Invalid local check directory', 'Select work or scratch.', checkpoint);
        const assertOriginal = original && this.recoveryGuard(original);
        // Even a settled predecessor yields before admission. A newer cancellation
        // must not become permission for this request to revive the work.
        const assertCurrent = () => {
            admissionGuard?.();
            options.signal?.throwIfAborted();
            assertOriginal?.();
        };
        assertCurrent();
        const directory = requireProjectDirectory(this.registeredProject(options.projectId).root);
        if (checkpoint) await this.validatePredecessor(checkpoint);
        assertCurrent();
        const admission = this.admit(options.projectId, 'command-observation', options.command, checkpoint,
            options.cwd, undefined, undefined, undefined, undefined, { assertCurrent, directory });
        try {
            return await this.perform(admission, options);
        }
        catch (error) {
            if (!admissionGuard)
                throw error;
            const failure = new ControllerError('LOCAL_CHECK_UNAVAILABLE', 'Original local check did not return a settled outcome',
                'Inspect the retained work/run and original recovery; do not create replacement work to hide it.', admission.w.id, admission.runId);
            Object.assign(failure, { cause: error });
            throw failure;
        }
    }
    async startConversation(options: ConversationOptions): Promise<ObservationResult> {
        this.assertOpen();
        this.assertExecutionAdmission();
        const projectId = options.projectId, message = options.message, checkpoint = options.continuationCheckpoint;
        const originalWork = checkpoint ? this.continuationWork(checkpoint, projectId, 'investigation') : undefined;
        const signal = options.signal ? AbortSignal.any([options.signal, this.contextAbort.signal]) : this.contextAbort.signal;
        const fail = (reason: string): never => { throw Error('APPLICATION_MODEL_UNAVAILABLE: ' + reason); };
        const hasModel = Object.hasOwn(options, 'model'),
            hasNew = Object.hasOwn(options, 'applicationModelBaseline'),
            hasRetained = Object.hasOwn(options, 'applicationModel');
        if ([hasModel, hasNew, hasRetained].filter(Boolean).length !== 1)
            fail('choose exactly one investigation model operand');
        if (typeof message !== 'string' || !message.trim())
            fail('investigation message required');
        if (hasNew && checkpoint || hasRetained && !checkpoint)
            fail('new baseline and retained checkpoint modes differ');
        if (hasModel && Object.hasOwn(options, 'sessionPreferences'))
            fail('explicit recipe owns its queue preferences');
        let model = hasModel ? options.model && captureNativeModelSelection(options.model) : undefined;
        if (hasModel && !model)
            fail('explicit investigation recipe required');
        const preferences = hasModel ? undefined : captureSessionPreferences(options.sessionPreferences);
        const retainedBaseline = checkpoint ? this.getWorkApplicationModelBaseline(checkpoint) : undefined;
        if (!!retainedBaseline !== hasRetained && checkpoint)
            fail('retained work requires its original model mode');
        const baseline = hasNew ? captureWorkModelBaseline(options.applicationModelBaseline) : retainedBaseline;
        const tag = hasRetained ? captureApplicationModelOperation(options.applicationModel) : undefined;
        if (hasRetained && (!baseline || tag!.baselineRevision !== baseline.revision))
            fail('retained baseline revision differs');
        const resolver = this.applicationModelResolver?.resolveBaseline;
        if (baseline && !resolver)
            fail('baseline resolver is not installed');
        const projectToken = () => JSON.stringify([this.store.one('SELECT * FROM projects WHERE id=?', projectId),
        projectProtection(this.store, projectId), this.options.runtimeProfile]);
        const workToken = (work: typeof originalWork) => JSON.stringify([work, this.store.latestOwnerCancellation(work)]);
        const projectBefore = projectToken(), workBefore = originalWork ? workToken(originalWork) : undefined;
        const directory = requireProjectDirectory(this.registeredProject(projectId).root);
        // Recovery may annotate old runs; the actual work and owner intent must remain unchanged.
        const assertIntent = () => {
            this.assertOpen();
            this.assertExecutionAdmission();
            signal.throwIfAborted();
            if (projectToken() !== projectBefore)
                fail('project or runtime changed during investigation preparation');
            requireProjectDirectory(directory.root, directory);
            if (checkpoint) {
                this.assertWorkTarget(checkpoint);
                if (workToken(this.work(checkpoint)) !== workBefore)
                    fail('retained investigation changed during preparation');
            }
        };
        assertIntent();
        const preparation = (async () => {
            if (checkpoint) {
                await this.validatePredecessor(checkpoint);
                assertIntent();
            }
            const historyToken = () => checkpoint ? JSON.stringify([
                this.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', checkpoint),
                this.store.one('SELECT * FROM conversations WHERE id=?', JSON.parse(this.work(checkpoint).data).conversation),
                this.store.one('SELECT * FROM sources WHERE id=?', this.work(checkpoint).source),
            ]) : undefined;
            const recoveredHistory = historyToken();
            const assertCurrent = () => {
                assertIntent();
                if (historyToken() !== recoveredHistory)
                    fail('retained history changed during model resolution');
                if (baseline && model)
                    this.assertApplicationModelSource(model, baseline.choice);
            };
            if (baseline) {
                model = captureNativeModelSelection(await resolver!({
                    baseline: structuredClone(baseline), ...(preferences ? { sessionPreferences: preferences } : {}),
                    ...(checkpoint
                        ? { kind: 'retained', workId: checkpoint, epoch: originalWork!.epoch, generation: originalWork!.generation }
                        : { kind: 'new', projectId })
                }));
                assertCurrent();
                this.assertApplicationModelSource(model, baseline.choice);
            }
            assertCurrent();
            const executionOptions: InvestigationExecutionOptions = {
                projectId, message, model: model!, signal,
                ...(checkpoint ? { continuationCheckpoint: checkpoint } : {})
            };
            const admission = this.admit(projectId, 'investigation', message, checkpoint, 'work', undefined, hasNew ? baseline : undefined,
                {
                    assertCurrent, directory, mode: baseline
                        ? { kind: 'application', version: 1, baselineRevision: baseline.revision }
                        : { kind: 'explicit' },
                    identity: modelConfigurationIdentity(model!)
                });
            // Synchronous handoff: close sees either preparation or the registered original active handle.
            return { execution: this.perform(admission, executionOptions) };
        })();
        return (await this.trackContextInput(preparation)).execution;
    }
    private perform(admission: ReturnType<Controller['admit']>, options: LocalCheckOptions | InvestigationExecutionOptions): Promise<ObservationResult> {
        const handle: Active = { abort: new AbortController() };
        this.active.set(admission.w.id, handle);
        const operation = this.executeAttempt(admission, options, handle).finally(() => {
            if (this.active.get(admission.w.id) === handle) this.active.delete(admission.w.id);
        });
        handle.done = operation;
        return operation;
    }
    private async executeAttempt(a: ReturnType<Controller['admit']>, options: LocalCheckOptions | InvestigationExecutionOptions, handle: Active): Promise<ObservationResult> {
        const { w, runId, staging, project, directory } = a;
        const checkDirectory = () => { if (directory) requireProjectDirectory(project.root, directory); };
        const externalAbort = () => {
            void this.cancelWork({ workId: w.id }).catch(() => {
            });
        };
        options.signal?.addEventListener('abort', externalAbort, { once: true });
        if (options.signal?.aborted)
            externalAbort();
        let lease: import('./interaction-types.js').CapacityLease | undefined;
        let manifest: Manifest | null = null, cleanup = 'not-allocated', scope: ContainerScope | undefined, runtimeAttempted = false;
        let result: ObservationResult = {
            workId: w.id, runId, kind: 'command' in options ? 'command-observation' : 'investigation',
            status: 'unavailable', exitCode: null, captureRef: null,
            actualCwd: ('cwd' in options && options.cwd === 'scratch') ? '/scratch' : '/work', scratchInput: 'mutable-or-unknown', cleanup,
            limitations: ['No candidate verification, independent review or merge eligibility.',
                'Captured modes are normalized to private owner access with file executable bits preserved; mode-sensitive original-environment guarantees are not certified.'],
            stdout: '', stderr: ''
        };
        try {
            if (this.interactionQuiesced)
                throw new Error('Interaction admission quiesced');
            lease = await this.capacity.acquire({ workId: w.id, runId, epoch: w.epoch, kind: 'local-check', signal: handle.abort.signal });
            this.entry(runId);
            await privateDirectory(staging);
            checkDirectory();
            this.patchRun(runId, 'CAPTURING', { workerId: runId });
            const job = capture(project.root, staging, JSON.parse(project.profile), handle.abort.signal, directory);
            handle.workerStop = job.stop;
            const captured = await job.result;
            delete handle.workerStop;
            this.entry(runId);
            checkDirectory();
            manifest = captured;
            this.patchRun(runId, 'CAPTURED', { manifest, attainedCapture: true, captureCompletedAt: Date.now() });
            result.captureRef = manifest.digest;
            const runtime = a.runtimeProfile!, protectedPaths = await scopeProtection(this.store, runId, staging);
            scope = await createScope({
                ...runtime, workRoot: staging, stateRoot: path.join(this.state, 'runtime'), workId: w.id, runId,
                protectedPaths, readOnlyWork: true, signal: handle.abort.signal
            },
                () => {
                    this.entry(runId);
                    checkDirectory();
                    this.patchRun(runId, 'RUNTIME_CREATING', {});
                    runtimeAttempted = true;
                });
            handle.scope = scope;
            this.patchRun(runId, 'RUNNING', { containerId: scope.containerId });
            this.entry(runId);
            checkDirectory();
            if ('command' in options) {
                const began = performance.now();
                const observed = await scope.execute(options.command, { cwd: options.cwd === 'scratch' ? '/scratch' : '/work', signal: handle.abort.signal });
                this.store.run('INSERT INTO observations VALUES(?,?,?)', randomUUID(), runId,
                    JSON.stringify({
                        kind: 'owner-command', command: options.command, cwd: result.actualCwd, input: manifest.digest,
                        scratchInput: 'mutable-or-unknown', durationMs: performance.now() - began, ...observed
                    }));
                result = { ...result, ...observed, status: observed.exitCode === 0 ? 'succeeded' : 'failed' };
            }
            else {
                const { runConversation } = await import('./conversation.js');
                const signal = AbortSignal.any([handle.abort.signal, scope.storageSignal]);
                const response = await runConversation({
                    controller: this, runId, workId: w.id, scope, model: options.model,
                    message: options.message, stateRoot: this.state, artifactRoot: path.join(this.options.installationHome, 'artifacts'), signal,
                    ...(a.previousHistory ? { historyRef: a.previousHistory } : {}),
                    ...(a.previousSessionId ? { sessionId: a.previousSessionId } : {})
                });
                result = {
                    ...result, status: 'delivered', exitCode: null, stdout: response.text, historyRef: response.historyRef,
                    limitations: [...result.limitations, ...response.limitations]
                };
                this.patchRun(runId, 'RUNNING', { historyRef: response.historyRef });
            }
        }
        catch (error) {
            result.stderr = String(error);
            result.status = handle.abort.signal.aborted ? 'cancelled' : 'unavailable';
            if (error instanceof CaptureTerminationUnconfirmed)
                cleanup = 'quarantined-capture';
        }
        finally {
            if (scope) {
                try {
                    const receipt = await scope.close();
                    cleanup = receipt.state;
                }
                catch (error) {
                    cleanup = 'quarantined-cleanup';
                    result.stderr += '\n' + String(error);
                }
            }
            else if (runtimeAttempted) {
                try {
                    cleanup = await this.reconcileRun(runId, w.id);
                }
                catch (error) {
                    cleanup = 'quarantined-reconciliation';
                    result.stderr += '\n' + String(error);
                }
            }
            result.cleanup = cleanup;
            if (scope?.storageSignal?.aborted) {
                const reason = String(scope.storageSignal.reason);
                if (!result.stderr.includes(reason)) result.stderr = [result.stderr, reason].filter(Boolean).join('\n');
                if (result.status === 'delivered') result.stdout = '';
                result.status = 'unavailable';
            }
            if (cleanup.startsWith('quarantined') && !handle.abort.signal.aborted)
                result.status = 'unavailable';
            if (handle.abort.signal.aborted)
                result.status = 'cancelled';
            options.signal?.removeEventListener('abort', externalAbort);
        }
        settleWithCapacity(lease, cleanup, () => this.store.tx(() => {
            if (this.work(w.id).state === 'CANCELLED')
                result.status = 'cancelled';
            if (result.status === 'delivered' && result.historyRef && a.conversation)
                this.store.run('UPDATE conversations SET history=?,generation=?,state=? WHERE id=?', result.historyRef, w.generation, 'SETTLED',
                    a.conversation);
            this.settleBudget(runId);
            const resultId = randomUUID();
            this.store.run('INSERT INTO results VALUES(?,?,?,?)', resultId, w.id, runId, JSON.stringify(result));
            this.patchRun(runId, cleanup.startsWith('quarantined') ? 'UNKNOWN' : 'SETTLED', { resultId, cleanup, settledAt: Date.now() });
            if (this.valid(runId) && !cleanup.startsWith('quarantined'))
                this.store.run('UPDATE works SET state=?,current_result=? WHERE id=?', result.status === 'delivered' || result.status === 'succeeded'
                    ? 'DELIVERED'
                    : 'BLOCKED',
                    resultId, w.id);
            else if (cleanup.startsWith('quarantined'))
                this.store.setWorkStateAt(w.id, 'UNKNOWN', w.epoch, w.generation);
        }));
        if (!manifest && !cleanup.startsWith('quarantined'))
            await fs.rm(staging, { recursive: true, force: true });
        return result;
    }
    /** Trusted observer used by the lazy adapter; no worker-supplied work identity. */
    recordHistory(runId: string, historyRef: string, nativeSessionId: string) {
        this.patchRun(runId, 'RUNNING', { historyRef, nativeSessionId, allocatedNative: true });
    }
    recordNativeCheckpoint(runId: string, checkpoint: import('./history.js').NativeHistoryCheckpoint) {
        this.recordNativeProgress(runId, checkpoint, false);
    }
    recordModelDispatch(runId: string, checkpoint: import('./history.js').NativeHistoryCheckpoint) {
        this.recordNativeProgress(runId, checkpoint, true);
    }
    private recordNativeProgress(runId: string, checkpoint: import('./history.js').NativeHistoryCheckpoint, dispatched: boolean) {
        this.store.tx(() => {
            if (dispatched)
                this.entry(runId);
            const data = JSON.parse(this.store.one('SELECT data FROM runs WHERE id=?', runId).data);
            if (data.kind === 'ordinary-conversation') {
                if (data.interruptedInputRetry && !dispatched && data.modelDispatchAttempted !== true) return;
                const adopted = data.allocatedNative === true && data.nativeSessionId === checkpoint.sessionId &&
                    typeof data.historyRef === 'string' && this.interactions.publishOrdinaryHistory(
                        data.conversation, runId, data.initialInputId, data.historyRef, checkpoint.sessionId);
                if (!adopted && dispatched)
                    throw Error('Ordinary native history owner changed before model dispatch');
            }
            this.patchRun(runId, 'RUNNING', {
                nativeCheckpoint: checkpoint, attainedNative: true,
                ...(dispatched ? { modelDispatchAttempted: true } : {})
            });
        });
    }
    recordNativePromptAttempt(runId: string) {
        this.patchRun(runId, 'RUNNING', { nativePromptAttempted: true });
    }
    recordNativeInput(runId: string) {
        this.patchRun(runId, 'RUNNING', { nativeInputObserved: true });
    }
    observeOperation(runId: string, record: Record<string, unknown>) {
        this.store.run('INSERT INTO observations VALUES(?,?,?)', randomUUID(), runId, JSON.stringify(record));
    }
    assertRunEntry(runId: string) {
        this.entry(runId);
    }
    async cancelWork(options: {
        workId: string;
        expectedEpoch?: number;
    }) {
        this.assertOpen();
        if (this.managementOnly) {
            const work = this.work(options.workId), source = this.store.one('SELECT origin FROM sources WHERE id=?', work.source);
            if (JSON.parse(work.data).kind !== 'repository-configuration' || !source || JSON.parse(source.origin).kind !== 'owner-repository-configuration')
                this.assertExecutionAdmission();
            this.assertNoApplicationMutation();
        }
        else
            this.assertExecutionAdmission();
        await this.cancelHandle({ ...options, explicitOwnerRequest: true });
        return this.inspectWork(options.workId);
    }
    private async cancelHandle(options: {
        workId: string;
        expectedEpoch?: number;
        explicitOwnerRequest?: true;
    }) {
        const w = this.work(options.workId);
        if (options.expectedEpoch !== undefined && options.expectedEpoch !== w.epoch)
            throw new ControllerError('EPOCH_CONFLICT', 'Work epoch changed', 'Inspect current work epoch', w.id);
        await this.cancelProvenance({
            workId: w.id, reason: 'Owner cancelled retained work',
            ...(options.explicitOwnerRequest ? { explicitOwnerWork: true as const } : {})
        });
    }
    private assertQueuedTaskIdle(target: string) {
        if ([...this.assignmentPreparations].some(preparation => preparation.conversationId === target) || this.managedOperations.has(target) ||
            this.lifecycleBusy.has(target) || this.ordinaryCore?.isBusy(target) ||
            this.interactions.getHandle(target) || [...this.contextInputs.values()].includes(target))
            throw Error('Queued assignment preparation or execution is active; wait for original settlement');
    }
    inspectQueuedAssignmentCancellation(input: QueuedAssignmentInput) {
        this.assertOpen();
        const view = inspectQueuedAssignmentCancellation(this.store, input);
        this.assertQueuedTaskIdle(view.targetConversationId);
        return view;
    }
    inspectQueuedInvestigationStart(input: QueuedAssignmentInput) {
        this.assertOpen();
        this.assertQueuedTaskIdle(input.conversationId);
        return queuedInvestigationStart(this.store, input, this.options.runtimeProfile);
    }
    startQueuedInvestigation(input: QueuedAssignmentInput & {
        expectedFingerprint: string;
        model?: import('../pi/session.js').PiModelSelection;
        signal?: AbortSignal;
    }) {
        const { conversationId, expectedGeneration, assignmentId, expectedFingerprint, model, signal } = input;
        const original = { conversationId, expectedGeneration, assignmentId };
        this.assertOpen();
        this.assertQueuedTaskIdle(conversationId);
        // Final admission owns the busy marker. Check the durable review again inside its transaction.
        const current = () => {
            const start = queuedInvestigationStart(this.store, original, this.options.runtimeProfile);
            if (start.fingerprint !== expectedFingerprint)
                throw Error('Original investigation changed before admission. Review the queued task again.');
            return start;
        };
        const { review, choice } = current();
        const request = { conversationId, initialInputId: review.inputId, ...(signal ? { signal } : {}) };
        if (choice.kind === 'managed') {
            if (model) throw Error('Use the original investigation model');
            return this.admitConversation({ ...request, applicationConversation: { version: 1, choiceRevision: choice.revision } }, 'direct', current);
        }
        if (!model || !matchesExternalModel(choice, model)) throw Error('Use the original investigation model');
        return this.admitConversation({ ...request, model }, 'direct', current);
    }
    cancelQueuedAssignment(input: QueuedAssignmentInput & {
        expectedFingerprint: string;
        reason: string;
        validate?: () => void;
    }) {
        this.assertOpen();
        if (input.validate && input.validate() !== undefined) throw Error('Synchronous queued assignment cancellation validation required');
        const current = this.inspectQueuedAssignmentCancellation(input);
        if (current.fingerprint !== input.expectedFingerprint)
            throw Error('Queued assignment cancellation review changed; inspect and review the original again');
        // No awaited gap: original cancellation enters its transaction synchronously.
        return this.cancelAssignment({ assignmentId: current.assignmentId, reason: input.reason });
    }
    async cancelAssignment(options: {
        assignmentId: string;
        reason: string;
    }) {
        this.assertOpen();
        return this.cancelProvenance(options);
    }
    private async cancelProvenance(options: {
        workId?: string;
        assignmentId?: string;
        reason: string;
        actor?: import('./interaction-types.js').NativeIdentity;
        explicitOwnerWork?: true;
    }) {
        if (!options.reason.trim() || Buffer.byteLength(options.reason) > 128 * 1024)
            throw new Error('Cancellation requires a retained bounded reason');
        const works = new Set<string>(), assignments = new Set<string>(), changedCoordinators = new Set<string>();
        const withdrawnDiagnosticRuns = new Set<Active>();
        this.store.tx(() => {
            if (options.workId) {
                works.add(options.workId);
                if (options.explicitOwnerWork)
                    for (const id of inspectAssignedWorkObligations(this.store, options.workId)) assignments.add(id);
            }
            if (options.assignmentId) {
                const root = this.store.one('SELECT * FROM conversation_assignments WHERE id=?', options.assignmentId);
                if (!root)
                    throw new Error('Unknown assignment');
                assignments.add(root.id);
                if (root.work)
                    works.add(root.work);
            }
            for (const work of works) {
                const conversation = JSON.parse(this.work(work).data).conversation ?? null;
                for (const row of this.store.all(`SELECT id,work,data FROM conversation_assignments
                    WHERE CASE WHEN json_valid(data) THEN json_extract(data,'$.source.workId') END=?
                    UNION ALL
                    SELECT id,work,data FROM conversation_assignments WHERE source_conversation=?
                    AND CASE WHEN json_valid(data) THEN json_type(data)!='object' ELSE 1 END`, work, conversation)) {
                    if (assignments.has(row.id))
                        continue;
                    // SQLite's indexed JSON lookup and the application decoder can
                    // disagree on duplicate keys. Require the decoded work binding.
                    if (JSON.parse(row.data)?.source?.workId !== work)
                        throw Error('Original descendant assignment correspondence is unavailable');
                    assignments.add(row.id);
                    if (row.work)
                        works.add(row.work);
                }
            }
            const aliases = inspectEffectAssignmentObligations(this.store, works);
            for (const alias of aliases) assignments.add(alias.assignmentId);
            // A reentry can have a different waiting coordinator. Find it
            // before cancellation closes the original dependency records.
            for (const link of this.store.all(`WITH affected AS (
                SELECT id,source_conversation,target FROM conversation_assignments
                WHERE state IN ('UNAVAILABLE','COMPLETE') AND
                    (work IN (SELECT value FROM json_each(?)) OR id IN (SELECT value FROM json_each(?))))
                SELECT id,source_conversation AS coordinator FROM affected
                UNION SELECT a.id,d.waiting FROM affected a JOIN conversation_dependencies d
                ON d.assignment=a.id AND d.target=a.target WHERE d.state IN ('PENDING','RESOLVED')`,
                JSON.stringify([...works]), JSON.stringify([...assignments]))) {
                changedCoordinators.add(link.coordinator);
                const reserved = withdrawUndispatchedWaitDiagnostic(this.store, link.coordinator, link.id);
                const producer = reserved && this.active.get(reserved);
                if (producer && producer.ordinaryProducer) withdrawnDiagnosticRuns.add(producer);
            }
            const source = randomUUID();
            const requested = options.explicitOwnerWork && options.workId ? this.work(options.workId) : null;
            for (const assignmentId of assignments) {
                const row = this.store.one('SELECT state,target,source_conversation,data FROM conversation_assignments WHERE id=?', assignmentId),
                    data = JSON.parse(row.data);
                if (!data || typeof data !== 'object' || Array.isArray(data))
                    throw Error('Original assignment cancellation correspondence is unavailable');
                this.store.run('UPDATE conversation_assignments SET state=?,data=? WHERE id=?', 'CANCELLED',
                    JSON.stringify({ ...data, ...(row.state === 'COMPLETE' ? { cancellationPreviousState: 'COMPLETE' } : {}), cancellationSource: source }),
                    assignmentId);
                this.store.run('UPDATE conversation_dependencies SET state=? WHERE assignment=?', 'CANCELLED', assignmentId);
                this.store.run(`UPDATE conversation_inputs SET state='CANCELLED' WHERE conversation=?
                    AND CASE WHEN json_valid(data) THEN json_extract(data,'$.assignment')=? ELSE 0 END
                    AND state NOT IN ('CONSUMED','CONFLICTED')`, row.target, assignmentId);
                changedCoordinators.add(row.source_conversation);
            }
            for (const alias of aliases)
                this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=? AND work=?', alias.resource, alias.conversationId, alias.workId);
            for (const work of works)
                this.store.run("UPDATE works SET state=CASE WHEN state IN ('UNKNOWN','QUARANTINED') THEN state ELSE 'CANCELLED' END,epoch=epoch+1 WHERE id=? AND state!='CANCELLED'",
                    work);
            const after = requested && !options.actor ? this.work(requested.id) : null;
            const origin = options.actor ? { kind: 'agent-assignment-cancel', actor: options.actor } : {
                kind: 'owner-task-cancel', uid: process.getuid?.(), event: randomUUID(),
                ...(after && {
                    requestedWork: {
                        version: 1, id: requested.id, sourceId: requested.source,
                        fromEpoch: requested.epoch, toEpoch: after.epoch,
                        fromState: requested.state, toState: after.state,
                    }
                }),
            };
            this.store.run('INSERT INTO sources VALUES(?,?,?,?)', source, null, JSON.stringify(origin), options.reason);
        });
        for (const run of withdrawnDiagnosticRuns) run.abort.abort();
        for (const coordinator of changedCoordinators) this.interactions.assignmentChanged(coordinator);
        if (changedCoordinators.size) this.goalCore?.observeDependencies();
        for (const operation of this.managedOperations.values())
            if (operation.workId && works.has(operation.workId))
                operation.abort.abort();
        const handles = [...works].flatMap(work => this.active.get(work) ?? []);
        for (const handle of handles)
            handle.abort.abort();
        const cleanupErrors: unknown[] = [];
        try {
            this.effects.cancel(works);
        }
        catch (error) {
            cleanupErrors.push(error);
        }
        for (const handle of handles) {
            try { if (handle.scope) await handle.scope.close(); }
            catch (error) { cleanupErrors.push(error); }
            try { if (handle.workerStop) await handle.workerStop(); }
            catch (error) { cleanupErrors.push(error); }
        }
        if (cleanupErrors.length)
            throw new AggregateError(cleanupErrors, 'Cancellation was recorded; original cleanup is unconfirmed');
        return {
            assignmentId: options.assignmentId ?? null, workIds: [...works], assignmentIds: [...assignments], state: 'CANCELLED',
            settlement: 'Actual admitted producer cleanup remains separately observed'
        };
    }
    extendExecutionAllowance(options: {
        workId: string;
        additional: number;
        reason: string;
    }, validate?: () => void) {
        this.assertOpen();
        if (!Number.isSafeInteger(options.additional) || options.additional < 1 || !options.reason.trim())
            throw new ControllerError('INVALID_EXTENSION', 'Extension needs positive safe whole units and retained owner reason',
                'Provide a finite explicit owner extension', options.workId);
        return this.store.tx(() => {
            validate?.();
            const w = this.work(options.workId), sourceId = randomUUID();
            const budget = this.store.one('SELECT lim FROM budgets WHERE lineage=? AND kind=?', w.lineage, 'execution');
            if (!budget || !Number.isSafeInteger(budget.lim + options.additional))
                throw Error('Execution allowance extension exceeds safe finite limit');
            this.store.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, null,
                JSON.stringify({
                    kind: 'owner-budget-extension', uid: process.getuid?.(), pid: process.pid, workId: w.id, lineage: w.lineage,
                    additional: options.additional
                }),
                options.reason);
            this.store.run('UPDATE budgets SET lim=lim+? WHERE lineage=? AND kind=?', options.additional, w.lineage, 'execution');
            return this.inspectWork(w.id);
        });
    }
    async resumeWork(options: {
        workId: string;
        command?: string;
        message?: string;
        model?: ConversationOptions['model'];
        applicationModel?: import('./application-model.js').ApplicationModelOperation;
        sessionPreferences?: import('../pi/session-preferences.js').SessionQueuePreferences;
        signal?: AbortSignal;
    }) {
        const w = this.work(options.workId), data = JSON.parse(w.data);
        this.assertWorkTarget(w.id);
        if (data.kind === 'command-observation' && ['message', 'model', 'applicationModel', 'sessionPreferences', 'applicationModelBaseline'].some(key => Object.hasOwn(options, key)))
            throw new ControllerError('RESUME_KIND', 'Local command work cannot accept message/model overrides',
                'Resume with command only, or start a new conversation', w.id);
        if (data.kind === 'investigation' && options.command !== undefined)
            throw new ControllerError('RESUME_KIND', 'Investigation cannot accept command override',
                'Resume with message/model, or run a separate local check', w.id);
        const common = { projectId: w.project, continuationCheckpoint: w.id, ...(options.signal ? { signal: options.signal } : {}) };
        if (data.kind === 'command-observation')
            return this.runLocalCheck({ ...common, command: options.command ?? data.latestRaw ?? data.raw });
        const request = {
            ...(Object.hasOwn(options, 'applicationModel') ? { applicationModel: options.applicationModel } : {}),
            ...(Object.hasOwn(options, 'sessionPreferences') ? { sessionPreferences: options.sessionPreferences } : {}),
            ...(Object.hasOwn(options, 'model') ? { model: options.model } : {})
        };
        if (Object.hasOwn(options, 'applicationModelBaseline'))
            throw Error('APPLICATION_MODEL_UNAVAILABLE: resume cannot replace its baseline');
        return this.startConversation({ ...common, message: options.message ?? data.latestRaw ?? data.raw, ...request } as ConversationOptions);
    }
    private recoveryGuard(work: { id: string; source: string; state: string; epoch: number }) {
        const cancellation = this.store.latestOwnerCancellation(work);
        return () => {
            const current = this.work(work.id);
            if (current.epoch !== work.epoch || this.store.latestOwnerCancellation(current) !== cancellation)
                throw new ControllerError('EPOCH_CONFLICT', 'Work changed during recovery inspection', 'Inspect current retained work before retry', work.id);
        };
    }
    private async validatePredecessor(workId: string) {
        const w = this.work(workId), assertOriginal = this.recoveryGuard(w);
        if (this.active.has(workId))
            throw new ControllerError('WORK_BUSY', 'Work is active', 'Wait or cancel', workId);
        if (workCleanupUnconfirmed(this.store, w))
            throw new ControllerError('CLEANUP_UNKNOWN', 'Retained cleanup is unavailable',
                'Repair runtime access then reopen to reconcile exact journal', workId);
        const recoveries: (() => void)[] = [];
        const interruptedRetries = new Map<string, { run: any; data: any }>();
        for (const previous of this.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid DESC', workId)) {
            const data = JSON.parse(previous.data);
            if (data.attainedCapture && (!data.manifest || !data.manifest.digest))
                throw new ControllerError('MISSING_MANIFEST', 'Required capture manifest omitted', 'Restore exact retained capture checkpoint',
                    workId, previous.id);
            if (data.interruptedInputRetry && data.modelDispatchAttempted === true)
                interruptedRetries.set(data.interruptedInputRetry.runId, { run: previous, data });
            const successor = interruptedRetries.get(previous.id);
            if (successor) {
                try {
                    const { checkpoint, historyIdentity, sourceId } = successor.data.interruptedInputRetry;
                    if (previous.phase !== 'INTERRUPTED' || data.modelDispatchAttempted !== undefined || data.attainedNative !== undefined ||
                        data.nativeInputObserved !== true || data.kind !== 'ordinary-conversation' || data.historyRef === successor.data.historyRef ||
                        data.initialInputId !== successor.data.initialInputId || data.conversation !== successor.data.conversation ||
                        previous.epoch !== successor.run.epoch || previous.generation + 1 !== successor.run.generation || sourceId !== w.source ||
                        data.nativeSessionId !== checkpoint.sessionId)
                        throw Error('Original and successor history linkage changed');
                    await privateFile(data.historyRef);
                    const { readNativeHistoryWitness } = await import('./history.js');
                    const original = await readNativeHistoryWitness(data.historyRef, checkpoint);
                    if (original.historyIdentity !== historyIdentity || original.checkpoint.sha256 !== checkpoint.sha256)
                        throw Error('Original history bytes changed');
                    continue;
                } catch {
                    throw new ControllerError('MISSING_HISTORY', 'Interrupted original history or its successor linkage changed',
                        'Restore the exact retained original session', workId, previous.id);
                }
            }
            if (data.nativeInputObserved && !data.attainedNative && !data.modelDispatchAttempted) {
                const { nativeCheckpoint } = await import('./history.js');
                try {
                    await privateFile(data.historyRef);
                    const checkpoint = await nativeCheckpoint(data.historyRef, undefined, { sessionId: data.nativeSessionId, ownerInput: data.raw });
                    recoveries.push(() => this.patchRun(previous.id, previous.phase,
                        { nativeCheckpoint: checkpoint, attainedNative: true, nativeRecovery: { kind: 'observed-partial-history', at: Date.now() } }));
                    Object.assign(data, { nativeCheckpoint: checkpoint, attainedNative: true });
                }
                catch (error) {
                    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                        recoveries.push(() => this.patchRun(previous.id, previous.phase,
                            { nativeRecovery: { kind: 'no-persisted-history-before-dispatch', at: Date.now() } }));
                        continue;
                    }
                    throw new ControllerError('MISSING_HISTORY', 'Partial native history cannot be safely recovered',
                        'Restore its exact owned session/input checkpoint', workId, previous.id);
                }
            }
            if (data.attainedNative || data.modelDispatchAttempted) {
                if (!data.historyRef || !data.nativeSessionId)
                    throw new ControllerError('MISSING_HISTORY', 'Required native history reference/identity omitted',
                        'Restore exact retained native checkpoint', workId, previous.id);
                await privateFile(data.historyRef);
                try {
                    if (!data.nativeCheckpoint)
                        throw new Error('required checkpoint omitted');
                    const { nativeCheckpoint } = await import('./history.js');
                    await nativeCheckpoint(data.historyRef, data.nativeCheckpoint);
                }
                catch {
                    throw new ControllerError('MISSING_HISTORY', 'Required native history is absent/invalid',
                        'Restore exact retained native history; no silent initialization', workId, previous.id);
                }
            }
        }
        this.assertOpen();
        assertOriginal();
        this.store.tx(() => {
            for (const apply of recoveries)
                apply();
        });
    }
    private async reconcileRecordedScope(file: string, data: Record<string, any>): Promise<string> {
        const runtime = this.recordedRuntime(data);
        if (!runtime)
            return 'quarantined-missing-runtime';
        // The caller selected this owned journal by exact work/run identity.
        // Consume terminal settlement centrally before requiring a former client
        // that may no longer exist. Native cleanup uncertainty still wins there.
        const saved = JSON.parse(await fs.readFile(file, 'utf8'));
        if (saved.state === 'removed')
            return (await reconcileScope(file, runtime.dockerBinary, runtime.dockerConfigDirectory)).state;
        try {
            await trustedDockerBinary(runtime.dockerBinary);
            if (runtime.dockerConfigDirectory)
                await trustedDockerConfiguration(runtime.dockerConfigDirectory);
        }
        catch {
            // Keep offline or removed retired authority unresolved. Never route its
            // cleanup through the replacement, and do not block application startup.
            return 'quarantined-runtime-unavailable';
        }
        // Native cleanup uncertainty must retain its exact checkpoint and propagate.
        return (await reconcileScope(file, runtime.dockerBinary, runtime.dockerConfigDirectory)).state;
    }

    private async runtimeJournalFor(runId: string, workId: string) {
        const directory = path.join(this.state, 'runtime');
        let match: { file: string; saved: Record<string, any> & { context: string } } | undefined;
        for (const name of await fs.readdir(directory)) {
            if (!name.endsWith('.json'))
                continue;
            const file = path.join(directory, name);
            let saved;
            try {
                await privateFile(file);
                saved = JSON.parse(await fs.readFile(file, 'utf8'));
            }
            catch {
                // An unreadable record establishes no ownership or absence for this run.
                continue;
            }
            if (saved?.workId !== workId || saved.runId !== runId || typeof saved.context !== 'string')
                continue;
            if (match)
                return { match: undefined, hold: 'quarantined-ambiguous-journal' };
            match = { file, saved };
        }
        return { match, hold: 'quarantined-missing-journal' };
    }
    private async reconcileRun(runId: string, workId: string) {
        const { match, hold } = await this.runtimeJournalFor(runId, workId);
        return match ? this.reconcileRecordedScope(match.file, JSON.parse(this.store.one('SELECT data FROM runs WHERE id=?', runId).data)) : hold;
    }
    private async recoverRuntime(run: { id: string; work: string; phase: string; epoch: number; generation: number; staging: string },
        data: Record<string, any>): Promise<{ cleanup: string; rejectedCreate?: true }> {
        const unbound = data.kind === 'ordinary-conversation' && data.unbound === true;
        if (unbound || !['RUNNING', 'RUNTIME_CREATING', 'UNKNOWN'].includes(run.phase))
            return { cleanup: 'not-allocated' };
        const { match, hold } = await this.runtimeJournalFor(run.id, run.work);
        if (!match)
            return { cleanup: hold };

        const { file, saved } = match, work = this.work(run.work);
        const recordedFailure = isWorkSettlementUnconfirmed(work.state) && data.outcome === 'unavailable';
        const rejectedBeforeSettlement = work.state === 'ACTIVE' && run.phase === 'RUNTIME_CREATING' &&
            data.outcome === undefined && saved.createRejection?.original?.kind === 'native-result';
        const rejectedCreate = data.kind === 'ordinary-conversation' && !data.interruptedInputRetry && (recordedFailure || rejectedBeforeSettlement) &&
            work.epoch === run.epoch && work.generation === run.generation &&
            !data.containerId && !data.attainedNative && !data.allocatedNative && !data.nativePromptAttempted &&
            !data.modelDispatchAttempted && !data.nativeInputObserved &&
            saved.state === 'removed' && validCreateRejectionEvidence(saved.createRejection) &&
            createRejectionMatchesScope(saved.createRejection, run.staging, saved) &&
            (saved.createRejection.kind !== 'context-missing-before-create' ||
                data.runtimeProfile?.dockerContext === saved.context &&
                data.runtimeProfile.dockerConfigDirectory === saved.dockerConfigDirectory &&
                sameJson(saved.createRejection.original.result, saved.createOutcome)) &&
            (saved.createRejection.original.kind !== 'legacy-controller-observation' ||
                saved.createRejection.original.journalPath === file &&
                this.store.one("SELECT COUNT(*) AS n FROM observations WHERE run=? AND json_extract(data,'$.kind')='ordinary-response-unavailable' AND json_extract(data,'$.error')=?",
                    run.id, saved.createRejection.original.error).n === 1);
        if (!rejectedCreate)
            return { cleanup: await this.reconcileRecordedScope(file, data) };
        try {
            assertUniqueStartupJournal(path.dirname(file), run.work, run.id, file);
            return { cleanup: 'removed', rejectedCreate: true };
        }
        catch {
            return { cleanup: 'quarantined-rejection-correspondence' };
        }
    }
    async recover() {
        await this.sourcePreviews.recover();
        for (const run of this.store.all("SELECT * FROM runs WHERE phase NOT IN ('SETTLED','INTERRUPTED','CAPACITY_HELD')")) {
            let data: Record<string, any> | undefined;
            try {
                const decoded = JSON.parse(run.data);
                if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) data = decoded;
            } catch { /* Keep unreadable source bytes for inspection. */ }
            // Native source recovery owns the writer and physical process proofs for its refund.
            const source = data?.kind === 'native-effect' && (Object.hasOwn(data, 'nativeFamily') ||
                String(data.operationId ?? '').startsWith('source-preview-'));
            const queue = source ? undefined : this.capacity.recoverQueuedRun(run.id);
            if (queue === 'held') continue;
            if (!data || run.staging === this.state && !['configuration-http', 'publication-http', 'merge-http'].includes(data.kind)) {
                this.store.tx(() => {
                    this.store.run("UPDATE runs SET phase='UNKNOWN' WHERE id=?", run.id);
                    this.store.setWorkStateAt(run.work, 'UNKNOWN', run.epoch, run.generation);
                });
                continue;
            }
            switch (data.kind) {
                case 'configuration-http':
                    this.configurationEngine.recoverRun(run);
                    continue;
                case 'publication-judgment':
                    await this.changes.recoverPublicationJudgment(run);
                    continue;
                case 'publication-http':
                    this.publicationEngine.recoverRun(run);
                    continue;
                case 'native-effect':
                    if (source) {
                        try { await this.sourceActions.recoverRun(run); }
                        catch (error) { if (!this.capacity.holdUnrecoveredSourceQueue(run.id, error)) throw error; }
                    } else {
                        try { await this.effects.recoverNativeRun(run); }
                        catch (error) { if (!this.capacity.settleNativeQueue(run.id, false)) throw error; }
                    }
                    continue;
                case 'merge-http':
                    this.effects.merges.recoverRun(run);
                    continue;
            }

            if (queue === 'refunded') {
                if (data.kind !== 'ordinary-conversation')
                    this.store.setWorkStateAt(run.work, 'INTERRUPTED', run.epoch, run.generation);
                continue;
            }
            const { cleanup, rejectedCreate } = await this.recoverRuntime(run, data);
            const held = cleanup.startsWith('quarantined');
            if (!held && !['governed-role', 'governed-check'].includes(data.kind))
                await fs.rm(run.staging, { recursive: true, force: true });
            this.store.tx(() => {
                const interruptedOwnerDialog = captureInterruptedOrdinaryDialog(this.store, run, data);
                this.settleBudget(run.id);
                if (data.kind === 'governed-role' && typeof data.launchId === 'string' && run.phase === 'CREATED' &&
                    run.reservation === 'reserved' && cleanup === 'not-allocated' && !Object.hasOwn(data, 'cleanup'))
                    settlePendingRoleInput(this.store, run, data.launchId);
                this.patchRun(run.id, held ? 'UNKNOWN' : rejectedCreate ? 'SETTLED' : 'INTERRUPTED', {
                    cleanup, recoveredAt: Date.now(), ...(rejectedCreate ? { outcome: 'unavailable' } : {}),
                    ...(interruptedOwnerDialog ? { interruptedOwnerDialog } : {}),
                });
                this.store.setWorkStateAt(run.work, held ? 'UNKNOWN' : rejectedCreate ? 'ACTIVE' : 'INTERRUPTED', run.epoch, run.generation);
                if (rejectedCreate) {
                    const state = this.store.one('SELECT work,data FROM conversation_state WHERE conversation=?', data.conversation);
                    if (state?.work === run.work) {
                        const view = JSON.parse(state.data);
                        if (view.runId === run.id && !Object.hasOwn(view, 'nativeInputRecovery'))
                            this.store.run("UPDATE conversation_state SET resource='IDLE',data=? WHERE conversation=?",
                                JSON.stringify({ ...view, cleanup: { cleanup: 'removed', settled: true } }), data.conversation);
                    }
                }
            });
        }
        // Older startup recovery left the queue on the conversation even after clean runtime settlement.
        this.store.tx(() => {
            for (const run of this.store.all(`SELECT r.* FROM conversation_state t JOIN runs r ON r.work=t.work AND
                CASE WHEN length(CAST(t.data AS BLOB))<=65536 AND json_valid(t.data) THEN
                    r.id=json_extract(t.data,'$.runId') AND json_array_length(t.data,'$.dialogs')>0 END
                WHERE r.phase='INTERRUPTED' AND length(CAST(r.data AS BLOB))<=65536`)) {
                const interruptedOwnerDialog = captureInterruptedOrdinaryDialog(this.store, run, JSON.parse(run.data));
                if (interruptedOwnerDialog) this.patchRun(run.id, 'INTERRUPTED', { interruptedOwnerDialog });
            }
        });
    }
    close(): Promise<void> {
        if (this.closing)
            return this.closing;
        if (this.closed)
            return Promise.resolve();
        this.quiesceInteractionHost();
        this.sourceProposalCore?.quiesce();
        this.sourceActionCore?.quiesce();
        this.sourcePreviewCore?.quiesce();
        const closingProducers = [...this.active].filter(([, handle]) => handle.retainedIntegrationRead !== true && !handle.sourceSnapshotRun);
        this.ordinaryCore?.quiesce();
        this.completedCore?.quiesce();
        this.closing = Promise.resolve().then(async () => {
            // Commit cancellation before a transport can settle from the shutdown abort.
            const cancellations = Promise.allSettled(closingProducers
                .filter(([, handle]) => !handle.ordinaryProducer)
                .map(([workId]) => this.cancelHandle({ workId })));
            let modelCloseAttempted = false, failed = false;
            let applicationCloseAttempted = false;
            let inputJoinFailed = false;
            let earlierError: unknown;
            try {
                this.contextAbort.abort();
                const managed = [...this.managedOperations.values()];
                for (const operation of managed)
                    operation.abort.abort();
                for (const [, handle] of closingProducers)
                    handle.abort.abort();
                await Promise.allSettled(managed.map(operation => operation.done));
                // Preparation callbacks may still own application resources. Abort admission first,
                // then join their actual tails before releasing those resources or the Store.
                await Promise.allSettled([...this.contextInputs.keys()]);
                await this.sourceActionCore?.close();
                await this.sourceProposalCore?.close();
                await this.sourcePreviewCore?.close();
                applicationCloseAttempted = true;
                await this.closeApplicationResources();
                const cancellationErrors = (await cancellations).flatMap(result => result.status === 'rejected' ? [result.reason] : []);
                if (cancellationErrors.length === 1)
                    throw cancellationErrors[0];
                if (cancellationErrors.length > 1)
                    throw new AggregateError(cancellationErrors, 'Controller shutdown cancellation failed');
                await this.contributionsCore?.close();
                let settlementError: unknown;
                try {
                    await this.effectsCore?.close();
                }
                catch (error) {
                    // Registration reports this only after all effect-owned tails have joined.
                    // Earlier effect shutdown failures must retain their original owner/store.
                    if (!(error instanceof ControllerError) || error.code !== 'INTEGRATION_REGISTRATION_CLEANUP_UNKNOWN')
                        throw error;
                    settlementError = error;
                }
                await Promise.all([...this.active.values()].map(h => h.done));
                await Promise.allSettled([...this.contextInputs.keys()]);
                try {
                    this.goalCore?.quiesce();
                }
                catch (error) {
                    settlementError = settlementError
                        ? new AggregateError([settlementError, error], 'Integration cleanup and goal interruption unavailable')
                        : error;
                }
                try {
                    await this.ordinaryCore?.drain();
                }
                catch (error) {
                    settlementError = settlementError
                        ? new AggregateError([settlementError, error], 'Goal interruption and ordinary cleanup unavailable')
                        : error;
                }
                await this.goalCore?.drain();
                await this.interactionCore?.drainNotices();
                try {
                    await this.interactionCore?.drainNativeInputs();
                }
                catch (error) {
                    inputJoinFailed = true;
                    throw error;
                }
                await this.completedCore?.close();
                modelCloseAttempted = true;
                try {
                    await this.modelResource?.close();
                }
                catch (error) {
                    settlementError = settlementError
                        ? new AggregateError([settlementError, error], 'Controller settlement and model cleanup unavailable')
                        : error;
                }
                this.closed = true;
                this.store.close();
                await this.releaseOwner();
                if (settlementError)
                    throw settlementError;
            }
            catch (error) {
                failed = true;
                earlierError = error;
                throw error;
            }
            finally {
                await cancellations;
                if (!applicationCloseAttempted)
                    await this.closeApplicationResources();
                // An earlier cancel/drain rejection retains the original store/owner
                // state, but cannot skip this explicitly adopted cleanup owner.
                if (!modelCloseAttempted) {
                    // Request every known producer's interruption before joining.
                    // A failed earlier close stage cannot jump over input tails.
                    for (const handle of this.active.values())
                        handle.abort.abort();
                    try {
                        await Promise.allSettled([...this.active.values()].map(handle => handle.done));
                        await Promise.allSettled([...this.contextInputs.keys()]);
                        if (inputJoinFailed)
                            throw new Error('Earlier native input join remains unavailable');
                        await this.interactionCore?.drainNativeInputs();
                    }
                    catch (joinError) {
                        throw new AggregateError([earlierError, joinError].filter(value => value !== undefined),
                            'Owned input cleanup unavailable; model resources and controller ownership retained');
                    }
                    let retainedCleanupError: unknown;
                    try {
                        await this.completedCore?.close();
                    }
                    catch (error) {
                        retainedCleanupError = error;
                    }
                    try {
                        await this.modelResource?.close();
                    }
                    catch (cleanupError) {
                        if (failed || retainedCleanupError)
                            throw new AggregateError([earlierError, retainedCleanupError, cleanupError].filter(x => x !== undefined),
                                'Controller close failed and model cleanup is unavailable', { cause: earlierError });
                        throw cleanupError;
                    }
                    if (retainedCleanupError)
                        throw new AggregateError([earlierError, retainedCleanupError].filter(x => x !== undefined), 'Completed cleanup remains UNKNOWN');
                }
            }
        });
        return this.closing;
    }
}
export async function openController(options: ControllerOptions, opening: import('./types.js').ControllerOpening = {}): Promise<Controller> {
    if (Object.keys(opening).some(key => !['managementOnly', 'prepareStartup', 'resumeWorkId'].includes(key)) ||
        opening.managementOnly !== undefined && typeof opening.managementOnly !== 'boolean' ||
        opening.resumeWorkId !== undefined && (typeof opening.resumeWorkId !== 'string' || !opening.resumeWorkId || !opening.prepareStartup) ||
        opening.prepareStartup !== undefined && typeof opening.prepareStartup !== 'function')
        throw Error('Invalid trusted controller opening');
    const maxProviderRequests = options.maxProviderRequests === undefined ? undefined : configuredProviderRequestLimit(options.maxProviderRequests);
    const responseTimeoutMs = configuredResponseTimeoutMs(options.responseTimeoutMs);
    const sourceGitRoute = !Object.hasOwn(options, 'sourceGitRoute') ? captureSourceGitRoute(process.env) : retainSourceGitRoute(options.sourceGitRoute!);
    const completedResources = resourcePolicy(options.completedResources);
    const home = path.resolve(options.installationHome);
    await fs.mkdir(path.dirname(home), { recursive: true });
    let existing = false;
    try {
        await fs.lstat(home);
        existing = true;
    }
    catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
            throw e;
    }
    if (existing) {
        const files = await fs.readdir(home);
        if (files.length && !files.includes('controller.json'))
            throw new ControllerError('FOREIGN_HOME', `Application home ${home} is nonempty and has no controller ownership marker`,
                `Inspect ${home} before changing it. Existing contents were not adopted. To use a different home, run gitjig conversation ui --home /absolute/empty-gitjig-home with a new dedicated directory`);
    }
    await privateDirectory(home);
    const marker = path.join(home, 'controller.json');
    await privateFile(marker);
    try {
        const saved = JSON.parse(await fs.readFile(marker, 'utf8'));
        if (saved.format !== 'gitjig-controller-1')
            throw new Error('foreign marker');
    }
    catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
            throw new ControllerError('FOREIGN_HOME', `Application home ownership marker ${marker} cannot be verified`,
                `Inspect the existing home and marker without overwriting them. To use a separate home, run gitjig conversation ui --home /absolute/empty-gitjig-home with a new dedicated directory`);
        await fs.writeFile(marker, JSON.stringify({ format: 'gitjig-controller-1' }), { mode: 0o600, flag: 'wx' });
    }
    await assertNoPendingReset(home);
    const state = path.join(home, 'state');
    await privateDirectory(state);
    const release = await acquireOwner(state);
    let store: Store | undefined;
    try {
        // Reset keeps this lock directory stable; do not recreate selected data before admission.
        await assertNoPendingReset(home);
        await assertNoPendingActivation(home);
        for (const name of ['artifacts', 'inputs'])
            await privateDirectory(path.join(home, name));
        await privateDirectory(path.join(state, 'runtime'));
        for (const suffix of ['', '-wal', '-shm'])
            await privateFile(path.join(state, 'controller.sqlite' + suffix));
        store = new Store(path.join(state, 'controller.sqlite'));
        const resume = opening.resumeWorkId ? store.one('SELECT data FROM works WHERE id=?', opening.resumeWorkId) : undefined;
        const prepared = await opening.prepareStartup?.(Object.freeze({
            installationHome: home,
            resumingLocalCheck: !!resume && JSON.parse(resume.data).kind === 'command-observation',
            projectRoots: Object.freeze(store.all('SELECT root FROM projects ORDER BY id').map(row => String(row.root)))
        }));
        if (prepared !== undefined && (!prepared || typeof prepared !== 'object' || Array.isArray(prepared) ||
            Object.keys(prepared).some(key => key !== 'runtimeProfile')))
            throw Error('Startup preparation accepts only runtimeProfile');
        const selectedRuntime = options.runtimeProfile ?? prepared?.runtimeProfile;
        const effective: ControllerOptions = {
            ...options, installationHome: home, completedResources, sourceGitRoute,
            ...(maxProviderRequests === undefined ? {} : { maxProviderRequests }), responseTimeoutMs
        };
        if (options.interactionDelegation) {
            const value = options.interactionDelegation, n = value.maxAssignments ?? 8;
            if (!Number.isSafeInteger(n) || n < 1 || n > 100 ||
                value.projectIds?.some(project => !project || !/^[A-Za-z0-9_-]{1,100}$/.test(project)) ||
                value.projectIds && new Set(value.projectIds).size !== value.projectIds.length)
                throw new Error('Invalid finite interaction delegation');
            effective.interactionDelegation = Object.freeze({ ...value, ...(value.projectIds ? { projectIds: Object.freeze([...value.projectIds]) } : {}) });
        }
        if (options.effectsProfile)
            effective.effectsProfile = Object.freeze({ ...options.effectsProfile });
        if (options.effectDelegations) {
            if (options.effectDelegations.some(v => !v.projectId || !v.targetId || !isDelegationLimit(v.operationLimit)))
                throw Error('Invalid finite startup effects grants');
            for (const config of options.effectDelegations) {
                const target = store.one('SELECT project,data FROM effect_targets WHERE id=?', config.targetId);
                if (!target || target.project !== config.projectId)
                    throw Error('Startup effect grant requires actual registered matching target');
                branchTargetData(target.data);
            }
            effective.effectDelegations = Object.freeze(options.effectDelegations.map(v => Object.freeze({ ...v })));
        }
        if (options.mergeDelegations) {
            const configs = structuredClone(options.mergeDelegations);
            if (!Array.isArray(configs) || configs.length > 100 || new Set(configs.map(value => value.targetId)).size !== configs.length ||
                configs.some(value => Object.keys(value).some(key => !['projectId', 'targetId', 'operationLimit', 'notifications'].includes(key)) ||
                    typeof value.projectId !== 'string' || !value.projectId || typeof value.targetId !== 'string' || !value.targetId ||
                    !isDelegationLimit(value.operationLimit) ||
                    value.notifications !== 'allow-merge-notifications'))
                throw Error('Finite distinct startup ordinary merge grants and explicit notification permission required');
            for (const config of configs) {
                const target = store.one('SELECT project,data FROM effect_targets WHERE id=?', config.targetId);
                if (!target || target.project !== config.projectId || JSON.parse(target.data).kind !== 'github-merge')
                    throw Error('Startup merge grant requires original registered matching merge target');
            }
            effective.mergeDelegations = Object.freeze(configs.map(config => Object.freeze(config)));
        }
        if (selectedRuntime)
            effective.runtimeProfile = Object.freeze({
                ...selectedRuntime, uid: selectedRuntime.uid ?? process.getuid?.() ?? 1000, gid: selectedRuntime.gid ??
                    process.getgid?.() ?? 1000
            });
        const controller = new Controller(effective, store, release, opening.managementOnly === true);
        if (!opening.managementOnly) {
            await controller.recover();
            controller.recoverChanges();
            await controller.recoverSourceSnapshotHolds();
            await quarantineUnreferencedInputs(home, store, release);
        }
        if (effective.modelResource)
            await controller.adoptModelResource(effective.modelResource);
        return controller;
    }
    catch (error) {
        store?.close();
        await release();
        throw error;
    }
}
