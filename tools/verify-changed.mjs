#!/usr/bin/env node
/** Explicit developer feedback roster, not a transitive-impact or maturity oracle. */
import fs from 'node:fs';
import {snapshotCheckoutFixtures, compareCheckoutFixtures} from './checkout-fixtures.mjs';
import {runtimeFixtureRoot} from '../tests/runtime/profile.mjs';
import {isCompatibleNode, requiredNodeRange} from '../src/app/runtime-requirements.js';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {promisify} from 'node:util';
const execute=promisify(execFile);
const localCliTests = [
    'tests/cli/local-conventions.test.mjs', 'tests/cli/local-git.test.mjs',
    'tests/cli/local-inspect.test.mjs', 'tests/cli/local-integration-mode.test.mjs',
];
const localControllerTests = [
    'tests/controller/local-candidate.test.mjs', 'tests/controller/local-evidence.test.mjs',
];
export const GROUPS=Object.freeze({
 operationalLimitsInstalled:{tests:['tests/installation/operational-limits.test.mjs'],requires:['npmCache']},
 operationalLimitsRuntime:{tests:['tests/runtime/operational-limits.test.mjs'],requires:['engine','runtimeStorage']},
 developmentAllowanceCore:{tests:['tests/workflow/criteria-delivery-alias.test.mjs','tests/controller/development-allowance.test.mjs','tests/controller/historical-baseline-refresh.test.mjs','tests/workflow/historical-baseline-profile.test.mjs','tests/controller/retained-baseline-reuse.test.mjs','tests/controller/role-input-budget.test.mjs'],requires:[]},
 developmentAllowanceConsumers:{tests:['tests/cli/development-allowance.test.mjs','tests/ui/development-allowance.test.mjs','tests/ui/development-allowance-pty.test.mjs'],requires:['python']},
 waitActivity:{tests:['tests/controller/conversation-wait.test.mjs','tests/controller/conversation-progress.test.mjs','tests/ui/waiting-activity.test.mjs','tests/ui/activity.test.mjs','tests/ui/task-presentation.test.mjs'],requires:[]},
 waitActivityPty:{tests:['tests/ui/waiting-activity-pty.test.mjs'],requires:['python']},
 assignmentResultMetadata:{tests:['tests/controller/large-manifest-wait.test.mjs','tests/controller/direct-assignment-stops.test.mjs','tests/controller/nested-direct-assignment-stops.test.mjs','tests/controller/assignment-result-metadata.test.mjs','tests/controller/assignment-wait-outcome.test.mjs','tests/controller/original-failed-wait.test.mjs','tests/controller/steered-failed-wait.test.mjs'],requires:[]},
 shellObservationRuntime:{tests:['tests/runtime/shell-observation.test.mjs'],requires:['engine','runtimeStorage','git']},
 projectCoordinatesRuntime:{tests:['tests/runtime/project-coordinates.test.mjs'],requires:['engine','runtimeStorage']},
 projectedScopeRuntime:{tests:['tests/controller/projected-scope-runtime.test.mjs','tests/controller/scope-repeat-runtime.test.mjs'],requires:['engine','runtimeStorage','git']},
 unusableAuthorRuntime:{tests:['tests/controller/unusable-author-runtime.test.mjs'],requires:['engine','runtimeStorage']},
 contextRefusalInstalled:{tests:['tests/installation/context-refusal.test.mjs'],requires:['python','npmCache']},
 modelContextUi:{tests:['tests/ui/model-context.test.mjs','tests/ui/task-presentation.test.mjs','tests/ui/change-result.test.mjs','tests/ui/managed-change-commands.test.mjs','tests/pi/context-budget.test.mjs','tests/controller/role-input-budget.test.mjs','tests/developer/verify-changed.test.mjs'],requires:[]},
 sourceDiscoveryInstalled:{tests:['tests/installation/source-discovery.test.mjs'],requires:['engine','runtimeStorage','python','npmCache']},
 sourceDiscoveryRuntime:{tests:['tests/controller/source-discovery-runtime.test.mjs','tests/controller/source-discovery-context-runtime.test.mjs'],requires:['engine','runtimeStorage']},
 ptyReceipts:{tests:['tests/cli/pty-action-times.test.mjs','tests/cli/pty-no-force.test.mjs'],requires:['python']},
 sourceSaveInstalled:{tests:['tests/installation/source-save.test.mjs'],requires:['engine','runtimeStorage','git','python','npmCache']},
 integrationStatusInstalled:{tests:['tests/installation/integration-status.test.mjs'],requires:['python','git','npmCache']},
 noviceDelivery:{tests:['tests/ui/source-save-discovery-pty.test.mjs','tests/controller/source-save-input.test.mjs','tests/controller/nested-ordinary-failure.test.mjs','tests/ui/nested-ordinary-failure.test.mjs','tests/ui/folder-copy-compatibility.test.mjs','tests/pi/assigned-report-wire.test.mjs','tests/ui/project-create.test.mjs','tests/ui/project-commands.test.mjs','tests/ui/project-pty.test.mjs','tests/controller/reviewed-folder-copy.test.mjs','tests/ui/reviewed-folder-copy.test.mjs','tests/ui/reviewed-folder-copy-pty.test.mjs','tests/controller/ordinary-timeout-wait.test.mjs','tests/pi/manual-history.test.mjs','tests/controller/manual-response-policy.test.mjs','tests/ui/nested-ordinary-failure-pty.test.mjs'],requires:['python']},
 sourceSaveUi:{tests:['tests/cli/guarded-process-method.test.mjs','tests/ui/source-save.test.mjs','tests/ui/source-save-commands.test.mjs','tests/ui/result-delivery.test.mjs','tests/ui/i18n.test.mjs'],requires:[]},
 integrationPresentation:{tests:['tests/ui/integration-presentation.test.mjs','tests/ui/integration-browser.test.mjs','tests/ui/integration-browser-pty.test.mjs','tests/ui/i18n.test.mjs'],requires:['python','git']},
 sourceOwnerMetadata:{tests:['tests/controller/source-snapshot-actions.test.mjs'],requires:[]},
 sourceProposalMetadata:{tests:['tests/controller/source-publication-reader.test.mjs','tests/controller/source-snapshot-proposals.test.mjs','tests/controller/source-git-route.test.mjs'],requires:[]},
 sourceProposalRuntime:{tests:['tests/controller/source-snapshot-proposals-runtime.test.mjs'],requires:['engine','runtimeStorage','git']},
 sourceDispatchRaceRuntime:{tests:['tests/controller/source-snapshot-dispatch-race-runtime.test.mjs'],requires:['engine','runtimeStorage','git']},
 sourceReadRuntime:{tests:['tests/controller/source-snapshot-reconciliation-runtime.test.mjs'],requires:['engine','runtimeStorage','git']},
 sourceReadAdverseRuntime:{tests:['tests/controller/source-snapshot-reconciliation-adverse-runtime.test.mjs'],requires:['engine','runtimeStorage','git']},
 sourceProfileRuntime:{tests:['tests/controller/source-snapshot-profile-runtime.test.mjs'],requires:['engine','runtimeStorage','git']},
 sourceOwnerLifecycleRuntime:{tests:['tests/controller/source-snapshot-owner-lifecycle-runtime.test.mjs'],requires:['engine','runtimeStorage','git']},
 sourceSaveTerminalRuntime:{tests:['tests/controller/source-snapshot-terminal-runtime.test.mjs'],requires:['engine','runtimeStorage','git','python']},
 sourceSaveAdverseTerminalRuntime:{tests:['tests/controller/source-snapshot-terminal-adverse-runtime.test.mjs'],requires:['engine','runtimeStorage','git','python']},
 sourceSaveUiRuntime:{tests:['tests/controller/source-snapshot-ui-runtime.test.mjs'],requires:['engine','runtimeStorage','git']},
 sourceDispatchRuntime:{tests:['tests/controller/source-snapshot-dispatch-runtime.test.mjs'],requires:['engine','runtimeStorage','git']},
 verificationRuntime:{tests:['tests/cli/change-http.test.mjs','tests/ui/reviewer-pty.test.mjs','tests/controller/verification-cases-consumer.test.mjs','tests/controller/verification-consumer-control.test.mjs','tests/controller/verification-cases-nit.test.mjs','tests/controller/bounded-drive-nit-runtime.test.mjs','tests/workflow/mixed-verification-runtime.test.mjs','tests/workflow/core-runtime.test.mjs','tests/controller/verification-case-amendment.test.mjs','tests/controller/interaction-runtime.test.mjs','tests/controller/application-derived-native.test.mjs'],requires:['engine','runtimeStorage','mixedRuntimeStorage','git','python']},
 usabilityJourneys:{tests:['tests/controller/captured-input-presentation.test.mjs','tests/controller/generated-goal-presentation.test.mjs','tests/ui/goal-generated-input-pty.test.mjs','tests/ui/composer-entry.test.mjs','tests/ui/composer-entry-pty.test.mjs','tests/ui/local-entry.test.mjs','tests/ui/local-entry-pty.test.mjs','tests/ui/goal-presentation-pty.test.mjs','tests/ui/account-setup-hold.test.mjs','tests/ui/account-setup-hold-pty.test.mjs','tests/ui/goal-start-pty.test.mjs','tests/ui/goal-creation-pty.test.mjs','tests/ui/goal-creation.test.mjs','tests/ui/goal-definition-pty.test.mjs','tests/ui/goal-definition.test.mjs','tests/ui/ordinary-allowance-pty.test.mjs','tests/ui/managed-project-pty.test.mjs','tests/ui/unresolved-recovery-pty.test.mjs','tests/ui/command-discovery-pty.test.mjs','tests/ui/account-source-pty.test.mjs','tests/ui/account-journey-pty.test.mjs','tests/ui/model-choice-pty.test.mjs','tests/ui/live-input-session-pty.test.mjs','tests/controller/goal-owner-input.test.mjs','tests/ui/goal-guidance-pty.test.mjs','tests/ui/goal-owner-input-pty.test.mjs','tests/ui/goal-answer-continuation.test.mjs','tests/ui/merge-handoff.test.mjs','tests/ui/merge-handoff-pty.test.mjs','tests/ui/work-guidance.test.mjs','tests/ui/work-guidance-pty.test.mjs','tests/ui/runtime-guidance-pty.test.mjs','tests/controller/criteria-refresh-review.test.mjs','tests/ui/criteria-refresh.test.mjs','tests/ui/criteria-refresh-pty.test.mjs','tests/ui/goal-allowance-pty.test.mjs','tests/ui/result-delivery-native.test.mjs','tests/ui/project-commands.test.mjs','tests/ui/project-pty.test.mjs','tests/ui/managed-change-pty.test.mjs','tests/ui/activity.test.mjs','tests/ui/goal-commands.test.mjs','tests/ui/goal-pty.test.mjs','tests/ui/result-delivery.test.mjs','tests/ui/result-delivery-pty.test.mjs','tests/controller/queued-assignment-cancellation.test.mjs','tests/ui/queued-assignment-recovery.test.mjs','tests/ui/queued-assignment-recovery-pty.test.mjs'],requires:['python','git']},
 bridgeSetup:{tests:['tests/ui/startup-guidance.test.mjs','tests/app/bridge-setup-ownership.test.mjs','tests/app/bridge-connection.test.mjs','tests/app/native-observation.test.mjs','tests/ui/bridge-setup.test.mjs','tests/ui/bridge-setup-pty.test.mjs','tests/ui/combined-startup-fields.test.mjs','tests/ui/bridge-fields.test.mjs','tests/ui/readiness-commands.test.mjs','tests/controller/local-git-process.test.mjs'],requires:['python']},
 lifecycleConvergence:{tests:['tests/controller/terminal-role-input.test.mjs','tests/controller/assignment-envelope.test.mjs','tests/controller/effect-restart-settlement.test.mjs','tests/controller/publication-restart-settlement.test.mjs','tests/controller/structured-assignment-settlement.test.mjs','tests/controller/assignment-result-reconciliation.test.mjs','tests/controller/startup-interrupted-assignment.test.mjs','tests/controller/assignment-resource-reconciliation.test.mjs','tests/controller/effect-assignment-cancellation.test.mjs','tests/controller/consumed-wait-recovery.test.mjs','tests/controller/merge-cancellation-reopen.test.mjs','tests/ui/ordinary-task-cancellation.test.mjs','tests/ui/ordinary-task-cancellation-pty.test.mjs','tests/ui/project-commands.test.mjs','tests/ui/project-dependency-pty.test.mjs'],requires:['python','git']},
 ownerAssignmentCancellation:{tests:['tests/controller/owner-assignment-cancellation.test.mjs','tests/ui/project-commands.test.mjs','tests/ui/project-dependency-pty.test.mjs'],requires:['python']},
 conversationStartInstalled:{tests:['tests/installation/conversation-start.test.mjs'],requires:['python','git','npmCache']},
 sourceNpmInstalled:{tests:['tests/installation/source-update.test.mjs'],requires:['python','npmCache']},
 sourceNpm:{tests:['tests/cli/home-recovery.test.mjs','tests/cli/application-role-entry.test.mjs','tests/installation/npm-activation.test.mjs','tests/installation/installer-interactive.test.mjs','tests/installation/bootstrap-interactive.test.mjs','tests/cli/source-entry-pin.test.mjs'],requires:['python']},
 runtimePreparation:{tests:['tests/app/runtime-selection-snapshot.test.mjs','tests/developer/temporary-directory.test.mjs','tests/app/startup.test.mjs','tests/ui/runtime-route-identity.test.mjs','tests/ui/runtime-preparation.test.mjs','tests/ui/runtime-preparation-pty.test.mjs','tests/ui/contextual-recovery.test.mjs','tests/installation/installer-interactive.test.mjs','tests/installation/npm-activation.test.mjs','tests/installation/bootstrap-interactive.test.mjs','tests/installation/runtime-preparation-package.test.mjs'],requires:['python']},
 nativeDiscoveryInstalled:{tests:['tests/installation/native-discovery.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python']},
 scopeAbsence:{tests:['tests/runtime/scope-absence.test.mjs','tests/runtime/native-exec-admission.test.mjs','tests/runtime/start-cancellation.test.mjs','tests/runtime/investigation-storage.test.mjs'],requires:[]},
 scopeRemoval:{tests:['tests/runtime/scope-removal.test.mjs'],requires:['engine','runtimeStorage']},
 scopeRemovalInstalled:{tests:['tests/installation/scope-removal.test.mjs'],requires:['engine','runtimeStorage','managedBundle']},
 repositoryLocalInstalled:{tests:['tests/installation/repository-local.test.mjs'],requires:['engine','runtimeStorage','python','git','npmCache']},
 goalOwnerEntry:{tests:['tests/controller/goal-owner-entry.test.mjs','tests/ui/goal-pty.test.mjs'],requires:['git','python']},
 goalAnswerInstalled:{tests:['tests/installation/goal-owner-input.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python','git']},
 goalEndpointInstalled:{tests:['tests/installation/goal-endpoint.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python','git']},
 contextAssignmentAbrupt:{tests:['tests/installation/context-assignment-abrupt.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python','git']},
 contextAssignmentRecovery:{tests:['tests/controller/context-assignment-recovery.test.mjs','tests/controller/assignment-recovery.test.mjs'],requires:['git']},
 contextAssignmentEndpoint:{tests:['tests/controller/context-assignment-endpoint.test.mjs'],requires:['engine','runtimeStorage','git']},
 contextAssignmentInstalled:{tests:['tests/installation/context-assignment-recovery.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python','git']},
 contextAdmissionRecovery:{tests:['tests/controller/context-admission-recovery.test.mjs','tests/controller/context-producer-handoff.test.mjs'],requires:[]},
 contextAdmissionEndpoint:{tests:['tests/controller/context-admission-endpoint.test.mjs'],requires:['engine','runtimeStorage','git']},
 contextAdmissionInstalled:{tests:['tests/installation/context-admission-recovery.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python','git']},
 mergeTargetEntry:{tests:['tests/ui/merge-owner-recovery.test.mjs','tests/ui/merge-owner-recovery-pty.test.mjs','tests/controller/merge-send-admission.test.mjs','tests/ui/merge-send.test.mjs','tests/ui/merge-send-pty.test.mjs','tests/controller/merge-read-close.test.mjs','tests/ui/merge-reconcile.test.mjs','tests/ui/merge-reconcile-pty.test.mjs','tests/ui/merge-start.test.mjs','tests/ui/merge-start-pty.test.mjs','tests/ui/merge-delegation.test.mjs','tests/ui/merge-delegation-pty.test.mjs','tests/ui/merge-target.test.mjs','tests/ui/merge-target-pty.test.mjs','tests/cli/merge-target-registration.test.mjs'],requires:['git','python']},
 mergeCore:{tests:['tests/controller/merge-grant-renewal.test.mjs','tests/controller/merge-reauthorization.test.mjs','tests/controller/merge-owner-preparation.test.mjs','tests/platform/github-merge-protocol.test.mjs','tests/platform/github-merge-native.test.mjs','tests/controller/merge-native.test.mjs','tests/controller/merge-recovery-atomic.test.mjs','tests/controller/synchronized-publication.test.mjs','tests/controller/merge-sdk.test.mjs','tests/controller/merge-admission.test.mjs','tests/cli/merge-discovery.test.mjs','tests/ui/merge-browser.test.mjs'],requires:['git']},
 mergeWorkflow:{tests:['tests/controller/owner-landing-merge.test.mjs','tests/controller/owner-landing-merge-refusal.test.mjs','tests/controller/normal-landing-merge.test.mjs'],requires:['engine','runtimeStorage','git']},
 twoCycleRuntime:{tests:['tests/controller/normal-landing-repeat-runtime.test.mjs'],requires:['engine','runtimeStorage','git','python']},
 mergeInstalled:{tests:['tests/installation/owner-merge-integration.test.mjs','tests/installation/normal-merge-integration.test.mjs'],requires:['engine','runtimeStorage','managedBundle','git']},
 ordinaryOwnerActivation:{tests:['tests/controller/ordinary-owner-activation.test.mjs','tests/controller/owner-activation.test.mjs'],requires:[]},
 decisionCarryRuntime:{tests:['tests/controller/source-qualified-carry-runtime.test.mjs','tests/controller/implementation-carry-runtime.test.mjs','tests/controller/review-input-capacity-runtime.test.mjs','tests/controller/review-input-metadata-runtime.test.mjs','tests/controller/review-input-settled-runtime.test.mjs','tests/controller/review-input-legacy-body-runtime.test.mjs','tests/controller/review-subject-adoption-runtime.test.mjs','tests/controller/review-subject-capacity-runtime.test.mjs','tests/controller/review-subject-settled-runtime.test.mjs','tests/controller/producer-diagnosis-runtime.test.mjs'],requires:['engine','runtimeStorage']},
 historicalPlans:{tests:['tests/controller/historical-formatter-roster.test.mjs','tests/workflow/historical-formatter-source.test.mjs','tests/workflow/source-qualified-carry.test.mjs','tests/controller/initial-base-source.test.mjs','tests/workflow/historical-plans.test.mjs','tests/workflow/historical-provenance.test.mjs','tests/workflow/disposition-history.test.mjs','tests/controller/historical-planning-operands.test.mjs','tests/controller/planning-prefix.test.mjs','tests/controller/role-input-budget.test.mjs','tests/workflow/adapter-native-format.test.mjs','tests/workflow/adapter-native-ordinary-status.test.mjs', 'tests/workflow/native-text-source.test.mjs','tests/workflow/native-role-budget.test.mjs','tests/pi/input-evidence.test.mjs'],requires:[]},
 findingBodyPresentation:{tests:['tests/workflow/finding-body-presentation.test.mjs','tests/controller/historical-planning-operands.test.mjs','tests/workflow/adapter-native-format.test.mjs','tests/workflow/adapter-native-ordinary-status.test.mjs'],requires:[]},
 syntheticRepair:{tests:['tests/workflow/adjudication-accounting.test.mjs','tests/workflow/decision-references.test.mjs','tests/workflow/diagnosis-eligibility.test.mjs','tests/controller/producer-diagnosis.test.mjs','tests/workflow/adapter-native-format.test.mjs','tests/workflow/adapter-native-ordinary-status.test.mjs','tests/controller/planning-prefix.test.mjs','tests/controller/implementation-carry.test.mjs'],requires:[]},
 unit:{tests:['tests/controller/context-coordination.test.mjs','tests/controller/effect-fast.test.mjs','tests/workflow/criteria-delivery-alias.test.mjs','tests/controller/development-allowance.test.mjs','tests/controller/historical-baseline-refresh.test.mjs','tests/workflow/historical-baseline-profile.test.mjs','tests/controller/selected-review-evidence.test.mjs','tests/controller/retained-baseline-reuse.test.mjs','tests/workflow/source-read-observations.test.mjs','tests/controller/deferred-source-context.test.mjs','tests/controller/large-manifest-wait.test.mjs','tests/controller/source-delivery.test.mjs','tests/controller/goal-endpoint-contract.test.mjs','tests/controller/direct-assignment-stops.test.mjs','tests/controller/nested-direct-assignment-stops.test.mjs','tests/cli/change-next-action.test.mjs','tests/controller/producer-raw-ambiguity.test.mjs','tests/controller/steered-failed-wait.test.mjs','tests/app/account-snapshots.test.mjs','tests/app/recommended-models.test.mjs','tests/ui/native-tool-result.test.mjs','tests/controller/captured-input-presentation.test.mjs','tests/controller/generated-goal-presentation.test.mjs','tests/ui/composer-entry.test.mjs','tests/ui/local-entry.test.mjs','tests/app/account-mutation-hold.test.mjs','tests/ui/account-setup-hold.test.mjs','tests/ui/goal-creation.test.mjs','tests/ui/goal-definition.test.mjs','tests/ui/model-picker.test.mjs','tests/controller/goal-owner-input.test.mjs','tests/workflow/native-material-stop.test.mjs','tests/workflow/native-material-read.test.mjs','tests/workflow/native-role-recovery.test.mjs','tests/workflow/native-transport.test.mjs','tests/workflow/native-submission-rendezvous.test.mjs','tests/controller/native-history-snapshot.test.mjs','tests/controller/conversation-wait.test.mjs','tests/controller/assignment-result-metadata.test.mjs','tests/controller/ordinary-request-limit-wait.test.mjs','tests/controller/conversation-request-limit.test.mjs','tests/controller/conversation-request-limit-context.test.mjs','tests/controller/conversation-request-limit-assignment.test.mjs','tests/controller/reentry-allowance.test.mjs','tests/workflow/baseline-expectations.test.mjs','tests/pi/native-provider-activity.test.mjs','tests/workflow/source-scope.test.mjs','tests/workflow/review-response.test.mjs','tests/workflow/review-resolution.test.mjs','tests/controller/review-resolution.test.mjs','tests/controller/historical-formatter-roster.test.mjs','tests/workflow/historical-formatter-source.test.mjs','tests/workflow/source-qualified-carry.test.mjs','tests/controller/initial-base-source.test.mjs','tests/cli/change-result.test.mjs','tests/workflow/adjudication-accounting.test.mjs','tests/workflow/planning-pending-accounting.test.mjs','tests/workflow/historical-plans.test.mjs','tests/workflow/historical-provenance.test.mjs','tests/controller/producer-diagnosis.test.mjs','tests/controller/producer-diagnostics.test.mjs','tests/workflow/finding-body-presentation.test.mjs','tests/workflow/disposition-history.test.mjs','tests/pi/input-evidence.test.mjs','tests/controller/implementation-carry.test.mjs','tests/workflow/decision-references.test.mjs','tests/workflow/diagnosis-eligibility.test.mjs','tests/controller/role-material-findings.test.mjs','tests/controller/planning-prefix.test.mjs','tests/controller/lifecycle-effect-scope.test.mjs','tests/pi/project-coordinates.test.mjs','tests/workflow/criteria-text.test.mjs','tests/workflow/criteria-delivery.test.mjs','tests/workflow/metadata-identities.test.mjs','tests/workflow/subject-actions.test.mjs','tests/controller/criteria-delivery.test.mjs','tests/controller/criteria-sharing.test.mjs','tests/controller/criteria-sharing-sdk.test.mjs','tests/cli/metadata-recovery.test.mjs','tests/developer/temporary-directory.test.mjs','tests/controller/scope-repeat.test.mjs','tests/controller/scope-projection.test.mjs','tests/controller/bounded-drive.test.mjs','tests/controller/engine-continuation.test.mjs','tests/controller/protected-entries.test.mjs','tests/controller/capture-order.test.mjs','tests/controller/obligation-discharge.test.mjs','tests/controller/review-clarification.test.mjs','tests/workflow/decision-parse-alignment.test.mjs','tests/controller/protection-spelling.test.mjs','tests/ui/display-sanitization.test.mjs','tests/app/reset-removal.test.mjs','tests/controller/capacity-recovery.test.mjs','tests/controller/input-orphans.test.mjs','tests/ui/model-context.test.mjs','tests/controller/role-input-budget.test.mjs','tests/pi/context-budget-session.test.mjs','tests/pi/context-budget.test.mjs','tests/installation/offline-source-runner.test.mjs','tests/effects/source-snapshot-projection.test.mjs','tests/controller/source-save-input.test.mjs','tests/controller/source-save-basis.test.mjs','tests/controller/owner-lease.test.mjs','tests/controller/source-preview-writer.test.mjs','tests/app/source-preview-reset.test.mjs','tests/controller/source-branch-previews.test.mjs','tests/controller/goal-owner-continuation-context.test.mjs','tests/controller/role-input-context.test.mjs','tests/controller/input-delivery-status.test.mjs','tests/workflow/mixed-verification.test.mjs','tests/workflow/composite-verification.test.mjs','tests/controller/manifest-scope.test.mjs','tests/controller/mixed-verification-gates.test.mjs','tests/controller/goal-evidence-projection.test.mjs','tests/controller/runtime-apply.test.mjs','tests/controller/runtime-admission-snapshot.test.mjs','tests/app/runtime-application.test.mjs','tests/app/startup-activation.test.mjs','tests/controller/change-result.test.mjs','tests/controller/ownership.test.mjs','tests/installation/reset-gate.test.mjs','tests/app/reset.test.mjs','tests/runtime/create-rejection.test.mjs','tests/runtime/native-exec-admission.test.mjs','tests/runtime/start-cancellation.test.mjs','tests/runtime/investigation-storage.test.mjs','tests/controller/startup-cleanup-recovery.test.mjs','tests/controller/capture-dependencies.test.mjs','tests/developer/verify-changed.test.mjs','tests/developer/product-boundary.test.mjs','tests/controller/historical-census.test.mjs','tests/controller/historical-planning-operands.test.mjs','tests/controller/conversation-change.test.mjs','tests/controller/project-scope-owner-route.test.mjs','tests/controller/change-admission.test.mjs','tests/controller/change-begin-atomic.test.mjs','tests/controller/goal-stale-failure.test.mjs','tests/controller/merge-recovery-atomic.test.mjs','tests/controller/role-allocation-settlement.test.mjs','tests/runtime/docker-environment.test.mjs','tests/controller/owner-activation.test.mjs','tests/controller/ordinary-owner-activation.test.mjs','tests/controller/context-effects.test.mjs','tests/cli/runtime-requirements.test.mjs','tests/controller/goal-native.test.mjs','tests/controller/goal-crash.test.mjs','tests/controller/goal-migration.test.mjs','tests/controller/goal-provenance.test.mjs','tests/cli/goal.test.mjs','tests/controller/application-conversation-model.test.mjs','tests/controller/application-model-role.test.mjs','tests/controller/context-native-uncertainty.test.mjs','tests/controller/context-admission.test.mjs','tests/controller/context-reader-boundaries.test.mjs','tests/controller/input-context.test.mjs','tests/controller/manual-failure-settlement.test.mjs','tests/controller/manual-allowance-recovery.test.mjs','tests/controller/completed-queued.test.mjs','tests/controller/completed-lifecycle-codec.test.mjs','tests/controller/completed-lifecycle-cli.test.mjs','tests/controller/conversation-result-notices-codec.test.mjs','tests/controller/controller-fast.test.mjs','tests/controller/interaction-fast.test.mjs','tests/workflow/core-fast.test.mjs','tests/workflow/role-output-shape.test.mjs'],requires:[]},
 abruptOwnerSource:{tests:['tests/controller/managed-abrupt-preallocation.test.mjs','tests/controller/managed-abrupt-owner.test.mjs'],requires:['engine','runtimeStorage','git']},
 abruptOwnerInstalled:{tests:['tests/installation/managed-abrupt-owner.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python','git']},
 ordinaryManagedInstalled:{tests:['tests/installation/ordinary-managed-conversation.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python','git']},
 managedFirstWorkInstalled:{tests:['tests/installation/managed-first-work.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python','git']},
 repositoryGovernanceInstalled:{tests:['tests/installation/repository.test.mjs'],requires:['python','npmCache']},
 managedAgentRecoveryInstalled:{tests:['tests/installation/managed-agent-recovery.test.mjs'],requires:['engine','runtimeStorage','managedBundle','python','git']},
 localEvidenceRuntime:{tests:['tests/cli/local-evidence-runtime.test.mjs','tests/installation/local-runtime.test.mjs'],requires:['engine','runtimeStorage','git','npmCache']},
 localInstalled:{tests:['tests/installation/local.test.mjs'],requires:['python','git','npmCache']},
 localResultRuntime:{tests:['tests/ui/local-check-result-runtime.test.mjs'],requires:['engine','runtimeStorage','python','git']},
 ordinaryRecoveryInstalled:{tests:['tests/installation/ordinary-recovery.test.mjs'],requires:['git','python','npmCache']},
 hostedReceiverInstalled:{tests:['tests/installation/hosted-receiver.test.mjs'],requires:['git','python','npmCache']},
 integrationLineageRenewal:{tests:['tests/controller/integration-lineage-renewal.test.mjs'],requires:['git','python']},
 assignmentRecovery:{tests:['tests/controller/assignment-ordinal-history.test.mjs','tests/controller/assignment-ordinal-recovered.test.mjs','tests/controller/completed-assignment-feedback.test.mjs','tests/controller/assignment-recovery.test.mjs','tests/controller/startup-interrupted-assignment.test.mjs','tests/controller/assignment-result-reconciliation.test.mjs'],requires:['python','git']},
 ordinaryAdmissionRecovery:{tests:['tests/controller/ordinary-admission-recovery.test.mjs','tests/ui/work-commands.test.mjs','tests/ui/work-recovery-pty.test.mjs'],requires:['python']},
 integrationAgentAdmission:{tests:['tests/controller/integration-agent-admission.test.mjs'],requires:['git']},
 integrationInstalled:{tests:['tests/installation/integration-records.test.mjs'],requires:['git','python','npmCache']},
 publicationInstalled:{tests:['tests/installation/publication-journey.test.mjs'],requires:['python','npmCache']},
 integrationAlias:{tests:['tests/ui/integration-alias.test.mjs','tests/ui/integration-alias-hosted.test.mjs'],requires:['git','python']},
 hostedRegistrationCleanup:{tests:['tests/ui/hosted-registration-controls.test.mjs','tests/ui/hosted-registration-cleanup.test.mjs','tests/cli/hosted-registration-cleanup.test.mjs','tests/platform/hosted-registration-cleanup.test.mjs'],requires:['git']},
 integrationHostedInitialization:{tests:['tests/platform/native-https-initialization.test.mjs','tests/ui/integration-hosted-initialization.test.mjs','tests/ui/integration-hosted-initialization-pty.test.mjs'],requires:['git','python']},
 hostedNative:{tests:['tests/controller/synchronized-publication.test.mjs','tests/effects/native-https.test.mjs','tests/platform/acceptance-git.test.mjs','tests/platform/acceptance-context.test.mjs','tests/platform/acceptance-bootstrap.test.mjs'],requires:['git']},
 integrationInitialization:{tests:['tests/ui/integration-initialization.test.mjs','tests/ui/integration-initialization-pty.test.mjs'],requires:['git','python']},
 integrationStart:{tests:['tests/ui/integration-start.test.mjs','tests/ui/integration-start-hosted.test.mjs','tests/ui/integration-start-pty.test.mjs'],requires:['git','python']},
 integrationOwnerRecovery:{tests:['tests/ui/integration-owner-recovery.test.mjs','tests/ui/integration-owner-recovery-hosted.test.mjs','tests/ui/integration-owner-recovery-pty.test.mjs'],requires:['git','python']},
 integrationDelegation:{tests:['tests/controller/integration-grant-history.test.mjs','tests/ui/integration-delegation.test.mjs','tests/ui/integration-delegation-pty.test.mjs'],requires:['git','python']},
 integrationHostedTargets:{tests:['tests/ui/integration-hosted-target.test.mjs','tests/ui/integration-hosted-target-pty.test.mjs'],requires:['git','python']},
 integrationTargets:{tests:['tests/controller/integration-targets.test.mjs','tests/cli/integration-targets.test.mjs','tests/ui/integration-target.test.mjs','tests/ui/integration-target-close.test.mjs','tests/ui/integration-target-pty.test.mjs'],requires:['git','python']},
 integrationPreparation:{tests:['tests/ui/integration-prepare.test.mjs','tests/ui/integration-prepare-hosted.test.mjs','tests/ui/integration-prepare-pty.test.mjs'],requires:['git','python']},
 integrationSend:{tests:['tests/effects/native-forward-no-launch.test.mjs','tests/controller/integration-no-launch.test.mjs','tests/ui/integration-no-launch-pty.test.mjs','tests/controller/integration-git-profile.test.mjs','tests/ui/integration-send.test.mjs','tests/ui/integration-send-hosted.test.mjs','tests/ui/integration-send-pty.test.mjs'],requires:['git','python']},
 integrationRead:{tests:['tests/ui/integration-reconcile.test.mjs','tests/ui/integration-reconcile-hosted.test.mjs','tests/ui/integration-reconcile-pty.test.mjs'],requires:['git','python']},
 integration:{tests:['tests/controller/effect-preadmission.test.mjs','tests/controller/integration-registry.test.mjs','tests/cli/integration-discovery.test.mjs','tests/ui/integration-browser.test.mjs','tests/ui/integration-browser-pty.test.mjs'],requires:['git','python']},
 publication:{tests:['tests/controller/application-effect-model.test.mjs','tests/controller/publication-agent.test.mjs','tests/controller/publication-restart-settlement.test.mjs','tests/controller/publication-capacity-settlement.test.mjs','tests/controller/publication-registry.test.mjs','tests/cli/publication-discovery.test.mjs','tests/controller/publication-owner.test.mjs','tests/controller/publication-boundaries.test.mjs'],requires:[]},
 configuration:{tests:['tests/controller/configuration-accounting.test.mjs','tests/controller/configuration-apply.test.mjs','tests/controller/configuration-boundaries.test.mjs','tests/controller/configuration-guidance.test.mjs','tests/controller/configuration-lifecycle.test.mjs','tests/controller/configuration-recovery.test.mjs','tests/controller/configuration-preview.test.mjs','tests/controller/configuration-observation.test.mjs','tests/controller/native-configuration.test.mjs','tests/controller/native-protection-creation.test.mjs'],requires:[]},
 roleEvidence:{tests:['tests/ui/managed-change-runtime.test.mjs','tests/controller/goal-governed-runtime.test.mjs','tests/controller/goal-wait-runtime.test.mjs','tests/controller/builtin-provider-governed.test.mjs','tests/controller/selected-review-evidence.test.mjs','tests/controller/selected-review-criteria-rebuild.test.mjs','tests/controller/role-input-scope.test.mjs','tests/controller/selected-review-input-runtime.test.mjs'],requires:['engine','runtimeStorage','python']},
 workflowAdapter:{tests:['tests/workflow/criteria-delivery-alias.test.mjs','tests/workflow/historical-baseline-profile.test.mjs','tests/controller/historical-baseline-refresh.test.mjs','tests/controller/selected-review-evidence.test.mjs','tests/controller/retained-baseline-reuse.test.mjs','tests/workflow/source-read-observations.test.mjs','tests/controller/deferred-source-context.test.mjs','tests/controller/source-delivery.test.mjs','tests/workflow/source-scope.test.mjs','tests/controller/historical-formatter-roster.test.mjs','tests/workflow/historical-formatter-source.test.mjs','tests/workflow/native-text-source.test.mjs','tests/workflow/native-role-budget.test.mjs','tests/ui/model-context.test.mjs','tests/controller/role-input-budget.test.mjs','tests/pi/context-budget-session.test.mjs','tests/pi/context-budget.test.mjs','tests/workflow/adapter.test.mjs','tests/workflow/adapter-native-format.test.mjs','tests/workflow/adapter-native-ordinary-status.test.mjs','tests/workflow/adapter-http.test.mjs','tests/workflow/source-catalogue.test.mjs','tests/controller/source-discovery-input.test.mjs'],requires:[]},
 nativeOwner:{tests:['tests/pi/native-owner-current-sdk.test.mjs','tests/pi/native-owner-current-death.test.mjs','tests/pi/native-owner-retention.test.mjs'],requires:[]},
 sdk:{tests:['tests/app/native-observation.test.mjs','tests/controller/source-delivery.test.mjs','tests/controller/deferred-source-context.test.mjs','tests/workflow/reopened-goal-entry.test.mjs','tests/controller/goal-reopen.test.mjs','tests/app/operational-limits.test.mjs','tests/app/account-snapshots.test.mjs','tests/app/account-mutation-hold.test.mjs','tests/controller/assignment-result-metadata.test.mjs','tests/controller/ordinary-request-limit-wait.test.mjs','tests/controller/conversation-request-limit.test.mjs','tests/controller/conversation-request-limit-context.test.mjs','tests/controller/conversation-request-limit-assignment.test.mjs','tests/controller/reentry-allowance.test.mjs','tests/controller/historical-formatter-roster.test.mjs','tests/workflow/historical-formatter-source.test.mjs','tests/workflow/native-text-source.test.mjs','tests/workflow/native-role-budget.test.mjs','tests/workflow/adapter-native-format.test.mjs','tests/workflow/adapter-native-ordinary-status.test.mjs','tests/pi/project-coordinates.test.mjs','tests/workflow/criteria-text.test.mjs','tests/workflow/criteria-delivery.test.mjs','tests/workflow/metadata-identities.test.mjs','tests/controller/criteria-delivery.test.mjs','tests/controller/criteria-sharing.test.mjs','tests/controller/criteria-sharing-sdk.test.mjs','tests/app/bridge-models.test.mjs','tests/pi/context-budget-session.test.mjs','tests/pi/context-budget.test.mjs','tests/controller/goal-owner-continuation-context.test.mjs','tests/controller/role-input-context.test.mjs','tests/controller/goal-explicit-wait-resume.test.mjs','tests/controller/governed-result-publication.test.mjs','tests/controller/governed-detail-chunks.test.mjs','tests/pi/conversation-result-detail.test.mjs','tests/controller/goal-evidence-projection.test.mjs','tests/controller/goal-linked-completion.test.mjs','tests/controller/selected-review-criteria-rebuild.test.mjs','tests/controller/criteria-refresh-failed-wait.test.mjs','tests/pi/coordination-integer-guards.test.mjs','tests/controller/assignment-envelope.test.mjs','tests/pi/conversation-result-pages.test.mjs','tests/pi/conversation-result-sdk.test.mjs','tests/controller/conversation-result-pages.test.mjs','tests/controller/original-failed-wait.test.mjs','tests/controller/assignment-wait-outcome.test.mjs','tests/app/bridge-account-route-drift.test.mjs','tests/pi/bridge-native-preflight.test.mjs','tests/pi/bridge-owned-context.test.mjs','tests/pi/claude-catalogue.test.mjs','tests/pi/claude-output-policy.test.mjs','tests/pi/claude-diagnostics.test.mjs','tests/pi/claude-context.test.mjs','tests/pi/bridge-tool-admission.test.mjs','tests/pi/bridge-permission-coherence.test.mjs','tests/pi/bridge-thinking.test.mjs','tests/pi/bridge-builtin-policy.test.mjs','tests/pi/bridge-selected-executable.test.mjs','tests/app/bridge-account-home.test.mjs','tests/app/bridge-native.test.mjs','tests/pi/session.test.mjs','tests/pi/request-boundary.test.mjs','tests/pi/coordination-mcp-schema.test.mjs','tests/pi/provider-schema.test.mjs','tests/pi/claude-mcp-transport.test.mjs','tests/pi/native-oauth.test.mjs','tests/pi/owned-runtime.test.mjs','tests/pi/owned-runtime-bridge.test.mjs','tests/pi/provider-codecs.test.mjs','tests/pi/builtin-provider-profiles.test.mjs','tests/pi/owned-runtime-auxiliary.test.mjs','tests/controller/builtin-provider-ordinary.test.mjs','tests/pi/role-submission-profile.test.mjs','tests/pi/session-preferences.test.mjs','tests/pi/native-context-fork.test.mjs','tests/pi/bridge-language-tail.test.mjs','tests/pi/assigned-report-fixture.test.mjs','tests/app/accounts-models.test.mjs','tests/controller/managed-provider-ordinary.test.mjs','tests/controller/native-oauth-ordinary.test.mjs'],requires:[]},
 runtime:{tests:['tests/runtime/pi-integration.test.mjs'],requires:['engine','runtimeStorage']},
 ui:{tests:['tests/ui/configuration-inspection.test.mjs','tests/ui/goal-reopen-pty.test.mjs','tests/ui/native-tool-result.test.mjs','tests/ui/goal-generated-input-pty.test.mjs','tests/ui/composer-entry.test.mjs','tests/ui/composer-entry-pty.test.mjs','tests/ui/local-entry.test.mjs','tests/ui/local-entry-pty.test.mjs','tests/ui/goal-presentation-pty.test.mjs','tests/ui/account-setup-hold.test.mjs','tests/ui/account-setup-hold-pty.test.mjs','tests/ui/goal-start-pty.test.mjs','tests/ui/goal-creation-pty.test.mjs','tests/ui/goal-creation.test.mjs','tests/ui/goal-definition-pty.test.mjs','tests/ui/goal-definition.test.mjs','tests/ui/ordinary-allowance-pty.test.mjs','tests/ui/managed-project-pty.test.mjs','tests/ui/unresolved-recovery-pty.test.mjs','tests/ui/command-discovery-pty.test.mjs','tests/ui/account-source-pty.test.mjs','tests/ui/account-journey-pty.test.mjs','tests/ui/account-recommended-model-pty.test.mjs','tests/ui/model-picker.test.mjs','tests/ui/model-choice-pty.test.mjs','tests/ui/live-input-session-pty.test.mjs','tests/ui/goal-guidance-pty.test.mjs','tests/ui/goal-owner-input-pty.test.mjs','tests/ui/goal-answer-continuation.test.mjs','tests/ui/merge-handoff.test.mjs','tests/ui/merge-handoff-pty.test.mjs','tests/ui/work-guidance.test.mjs','tests/ui/work-guidance-pty.test.mjs','tests/ui/allowance-review-pty.test.mjs','tests/ui/exact-review-localization.test.mjs','tests/ui/waiting-activity.test.mjs','tests/ui/waiting-activity-pty.test.mjs','tests/ui/conversation-failure.test.mjs','tests/ui/conversation-request-limit-pty.test.mjs','tests/ui/model-context.test.mjs','tests/ui/integration-presentation.test.mjs','tests/ui/input-delivery-attention-pty.test.mjs','tests/ui/goal-allowance-pty.test.mjs','tests/ui/queued-assignment-recovery.test.mjs','tests/ui/queued-assignment-recovery-pty.test.mjs','tests/ui/result-delivery.test.mjs','tests/ui/result-delivery-pty.test.mjs','tests/ui/bridge-setup.test.mjs','tests/ui/bridge-setup-pty.test.mjs','tests/ui/startup-guidance.test.mjs','tests/ui/repository-presentation.test.mjs','tests/ui/local-evidence-presentation.test.mjs','tests/ui/local-check-result.test.mjs','tests/ui/goal-commands.test.mjs','tests/ui/resume-handoff-pty.test.mjs','tests/ui/change-result.test.mjs','tests/ui/readiness-more-pty.test.mjs','tests/ui/task-presentation.test.mjs','tests/ui/modal-ownership-pty.test.mjs','tests/ui/native-modal-ownership-pty.test.mjs','tests/ui/composer-readiness-pty.test.mjs','tests/ui/reset-commands.test.mjs','tests/ui/reset-pty.test.mjs','tests/cli/reset-disposition.test.mjs','tests/ui/registration-continuation.test.mjs','tests/ui/i18n.test.mjs','tests/ui/i18n-pty.test.mjs','tests/ui/startup-cleanup-pty.test.mjs','tests/ui/managed-model-guidance.test.mjs','tests/ui/entry-guidance-pty.test.mjs','tests/ui/first-run-defaults-pty.test.mjs','tests/ui/input-recovery-pty.test.mjs','tests/ui/summary-recovery.test.mjs','tests/ui/summary-recovery-pty.test.mjs','tests/ui/summary-publication.test.mjs','tests/ui/summary-publication-pty.test.mjs','tests/ui/publication-send.test.mjs','tests/ui/publication-send-pty.test.mjs','tests/ui/publication-reconcile.test.mjs','tests/ui/publication-reconcile-pty.test.mjs','tests/ui/publication-browser.test.mjs','tests/ui/publication-browser-pty.test.mjs','tests/cli/publication-discovery.test.mjs','tests/ui/contribution-parent.test.mjs','tests/ui/contribution-parent-pty.test.mjs','tests/ui/runtime-discovery.test.mjs','tests/ui/runtime-discovery-pty.test.mjs','tests/controller/local-git-process.test.mjs','tests/ui/contribution-actions.test.mjs','tests/ui/contribution-actions-pty.test.mjs','tests/ui/contribution-browser.test.mjs','tests/ui/contribution-browser-pty.test.mjs','tests/cli/contributions.test.mjs','tests/cli/contribution-discovery.test.mjs','tests/ui/startup-repair.test.mjs','tests/ui/startup-repair-pty.test.mjs','tests/ui/combined-startup-fields.test.mjs','tests/ui/bridge-fields.test.mjs','tests/ui/bridge-fields-pty.test.mjs','tests/ui/model-quiesce-pty.test.mjs','tests/ui/model-commands.test.mjs','tests/ui/model-commands-pty.test.mjs','tests/ui/local-evidence-commands.test.mjs','tests/ui/local-evidence-pty.test.mjs','tests/controller/local-checks.test.mjs','tests/ui/local-check-commands.test.mjs','tests/ui/local-check-pty.test.mjs','tests/ui/local-commands.test.mjs','tests/ui/local-pty.test.mjs','tests/ui/preference-editors.test.mjs','tests/ui/preference-editors-pty.test.mjs','tests/ui/configuration-commands.test.mjs','tests/ui/repeat-use.test.mjs','tests/ui/new-conversation-language.test.mjs','tests/ui/project-independence-pty.test.mjs','tests/ui/repeat-use-pty.test.mjs','tests/ui/work-preparation.test.mjs','tests/ui/work-commands.test.mjs','tests/ui/work-recovery-pty.test.mjs','tests/ui/reopen-pty.test.mjs','tests/ui/managed-change-commands.test.mjs','tests/ui/managed-change-pty.test.mjs','tests/controller/change-registry.test.mjs','tests/ui/change-commands.test.mjs','tests/ui/change-registry-pty.test.mjs','tests/ui/product-input.test.mjs','tests/ui/readiness-commands.test.mjs','tests/ui/runtime-guidance-pty.test.mjs','tests/ui/runtime-fields.test.mjs','tests/ui/runtime-route-identity.test.mjs','tests/ui/runtime-preparation.test.mjs','tests/ui/runtime-preparation-pty.test.mjs','tests/ui/contextual-recovery.test.mjs','tests/ui/recovery-navigation.test.mjs','tests/ui/readiness-pty.test.mjs','tests/cli/home-recovery.test.mjs','tests/cli/source-entry-pin.test.mjs','tests/ui/failure-details.test.mjs','tests/ui/recovery-pty.test.mjs','tests/ui/project-commands.test.mjs','tests/ui/ordinary-task-cancellation.test.mjs','tests/ui/ordinary-task-cancellation-pty.test.mjs','tests/controller/owner-assignment-cancellation.test.mjs','tests/ui/project-dependency-pty.test.mjs','tests/ui/project-pty.test.mjs','tests/ui/command-input.test.mjs','tests/ui/command-input-pty.test.mjs','tests/ui/auth-browser.test.mjs','tests/ui/account-dialog.test.mjs','tests/ui/goal-pty.test.mjs','tests/cli/application-role-entry.test.mjs','tests/ui/context-status.test.mjs','tests/ui/project-completion.test.mjs','tests/ui/session-usage.test.mjs','tests/ui/fork-commands.test.mjs','tests/ui/clipboard.test.mjs','tests/ui/native.test.mjs','tests/ui/activity.test.mjs','tests/controller/conversation-progress.test.mjs','tests/controller/ordinary-cancellation.test.mjs','tests/ui/activity-pty.test.mjs','tests/ui/request-cancellation-pty.test.mjs','tests/ui/request-navigation-pty.test.mjs','tests/ui/input-cancellation.test.mjs','tests/ui/closed-role-feedback.test.mjs','tests/ui/closed-role-feedback-pty.test.mjs','tests/ui/role-composer-pty.test.mjs','tests/ui/request-live-input-pty.test.mjs','tests/ui/native-dialog-opening.test.mjs','tests/ui/navigation.test.mjs','tests/ui/dialog-pty.test.mjs','tests/ui/recorded-delegated-result-pty.test.mjs','tests/ui/delegated-native-input-pty.test.mjs','tests/ui/delegated-planning-question-pty.test.mjs','tests/ui/manual-cancel-live-pty.test.mjs','tests/ui/manual-cancellation-pty.test.mjs','tests/ui/manual-pty.test.mjs','tests/ui/draft-failure.test.mjs','tests/ui/pointer-pty.test.mjs','tests/ui/hierarchy-pty.test.mjs','tests/cli/command-key.test.mjs'],requires:['python','git']},
 platform:{tests:['tests/platform/github-tls.test.mjs','tests/platform/github-read.test.mjs','tests/platform/github-inspect.test.mjs','tests/platform/capability-http.test.mjs','tests/platform/publication-http.test.mjs','tests/platform/publication-session.test.mjs','tests/platform/configuration-mutation.test.mjs','tests/platform/configuration-http.test.mjs','tests/platform/policy-http.test.mjs','tests/platform/repository-inspect-http.test.mjs','tests/platform/repository-configuration.test.mjs','tests/platform/repository-identity.test.mjs','tests/platform/native-protection-creation.test.mjs','tests/contributions/catalogue.test.mjs','tests/cli/contributions.test.mjs'],requires:[]},
 nativeSupervisor:{tests:['tests/cli/terminal-hangup.test.mjs','tests/installation/supervisor-signals.test.mjs','tests/effects/git-process-child-reviewed-binary.test.mjs','tests/effects/git-process-child.test.mjs','tests/effects/git-process-child-probe.test.mjs','tests/effects/git-process-child-input.test.mjs'],requires:[]},
 git:{tests:['tests/effects/git-process-child.test.mjs','tests/effects/native-git.test.mjs'],requires:['git']},
 sourceInitializedNative:{tests:['tests/effects/native-initialized-resume.test.mjs'],requires:['git']},
 sourcePreviewNative:{tests:['tests/effects/native-source-basis.test.mjs','tests/effects/native-factory-boundary.test.mjs','tests/controller/source-branch-preview-runtime.test.mjs'],requires:['git']},
 sourceSnapshotNative:{tests:['tests/effects/native-source-snapshot.test.mjs'],requires:['git']},
 sourceBranchNative:{tests:['tests/effects/native-source-branch.test.mjs'],requires:['git']},
 installationHealth:{tests:['tests/installation/handshake-context.test.mjs','tests/pi/context-budget.test.mjs','tests/pi/context-budget-session.test.mjs'],requires:[]},
 installerHandoffInstalled:{tests:['tests/installation/installer-first-conversation.test.mjs'],requires:['python','npmCache']},
 fixtureRelocation:{tests:['tests/installation/fixture-relocation.test.mjs'],requires:[]},
 localGit:{tests:[...localCliTests,...localControllerTests],requires:['git']},
 checkOutputRecovery:{tests:['tests/controller/check-output-recovery.test.mjs'],requires:[]},
 governedRecoveryRuntime:{tests:['tests/controller/criteria-refresh-runtime.test.mjs','tests/controller/governed-reentry-runtime.test.mjs'],requires:['engine','runtimeStorage']},
 install:{tests:[],requires:['bundle']},
 integrated:{tests:[],requires:['bundle','engine','runtimeStorage','git','python','sandbox']},
});
// Installed journeys have explicit serial case deadlines. Reserve a further
// minute per group for starting the runner and finishing cleanup.
function installedSeconds(...cases) {
    return cases.reduce((sum, seconds) => sum + seconds, 60);
}

// Finite elapsed seconds for a whole group, including Node startup and fixtures.
// Mixed runs execute the union serially. Deduplicate group names for timing and
// files for execution. Dedicated and installed commands have separate timers.
const focusedSecondsByGroup = Object.freeze({
    __proto__: null,
    abruptOwnerInstalled: installedSeconds(180),
    abruptOwnerSource: 120,
    assignmentRecovery: 360,
    assignmentResultMetadata: 120,
    bridgeSetup: 120,
    checkOutputRecovery: 300,
    configuration: 60,
    contextAdmissionEndpoint: 120,
    contextAdmissionInstalled: installedSeconds(240),
    contextAdmissionRecovery: 60,
    contextAssignmentAbrupt: installedSeconds(240, 240),
    contextAssignmentEndpoint: 120,
    contextAssignmentInstalled: installedSeconds(240),
    contextAssignmentRecovery: 240,
    contextRefusalInstalled: installedSeconds(300),
    conversationStartInstalled: installedSeconds(300),
    decisionCarryRuntime: 180,
    developmentAllowanceConsumers: 60,
    developmentAllowanceCore: 120,
    findingBodyPresentation: 60,
    fixtureRelocation: 60,
    git: 300,
    goalAnswerInstalled: installedSeconds(180, 180),
    goalEndpointInstalled: installedSeconds(240, 240),
    goalOwnerEntry: 120,
    governedRecoveryRuntime: 300,
    historicalPlans: 60,
    hostedNative: 240,
    hostedReceiverInstalled: installedSeconds(300),
    hostedRegistrationCleanup: 120,
    install: 0, // Separate activation command.
    installationHealth: 60,
    installerHandoffInstalled: installedSeconds(420),
    integrated: 180, // Shared overhead on a mixed installed run.
    integration: 180,
    integrationAgentAdmission: 120,
    integrationAlias: 120,
    integrationDelegation: 180,
    integrationHostedInitialization: 120,
    integrationHostedTargets: 90,
    integrationInitialization: 120,
    integrationInstalled: installedSeconds(300),
    integrationLineageRenewal: 120,
    integrationOwnerRecovery: 180,
    integrationPreparation: 180,
    integrationPresentation: 90,
    integrationRead: 180,
    integrationSend: 600,
    integrationStart: 240,
    integrationStatusInstalled: installedSeconds(300),
    integrationTargets: 180,
    lifecycleConvergence: 180,
    localEvidenceRuntime: installedSeconds(90, 300),
    localGit: 180,
    localInstalled: installedSeconds(300),
    localResultRuntime: 90,
    managedAgentRecoveryInstalled: installedSeconds(240),
    managedFirstWorkInstalled: installedSeconds(360, 240, 180, 180, 120, 120),
    mergeCore: 240,
    mergeInstalled: installedSeconds(240, 180),
    mergeTargetEntry: 180,
    mergeWorkflow: 150,
    modelContextUi: 60,
    nativeDiscoveryInstalled: installedSeconds(120),
    nativeOwner: 180,
    nativeSupervisor: 60,
    noviceDelivery: 180,
    operationalLimitsInstalled: installedSeconds(960),
    operationalLimitsRuntime: 120,
    ordinaryAdmissionRecovery: 120,
    ordinaryManagedInstalled: installedSeconds(180),
    ordinaryOwnerActivation: 60,
    ordinaryRecoveryInstalled: installedSeconds(300),
    ownerAssignmentCancellation: 90,
    platform: 120,
    projectCoordinatesRuntime: 60,
    projectedScopeRuntime: 120,
    ptyReceipts: 60,
    publication: 60,
    publicationInstalled: installedSeconds(300),
    repositoryGovernanceInstalled: installedSeconds(300),
    repositoryLocalInstalled: installedSeconds(420),
    roleEvidence: 600,
    runtime: 120,
    runtimePreparation: 420,
    scopeAbsence: 180,
    scopeRemoval: 150,
    scopeRemovalInstalled: installedSeconds(180),
    sdk: 480,
    shellObservationRuntime: 60,
    sourceBranchNative: 240,
    sourceDiscoveryInstalled: installedSeconds(540),
    sourceDiscoveryRuntime: 120,
    sourceDispatchRaceRuntime: 240,
    sourceDispatchRuntime: 240,
    sourceInitializedNative: 120,
    sourceNpm: 180,
    sourceNpmInstalled: installedSeconds(720),
    sourceOwnerLifecycleRuntime: 300,
    sourceOwnerMetadata: 60,
    sourcePreviewNative: 120,
    sourceProfileRuntime: 120,
    sourceProposalMetadata: 60,
    sourceProposalRuntime: 180,
    sourceReadAdverseRuntime: 240,
    sourceReadRuntime: 180,
    sourceSaveAdverseTerminalRuntime: 240,
    sourceSaveInstalled: installedSeconds(540),
    sourceSaveTerminalRuntime: 180,
    sourceSaveUi: 90,
    sourceSaveUiRuntime: 180,
    sourceSnapshotNative: 180,
    syntheticRepair: 60,
    twoCycleRuntime: 240,
    ui: 2400,
    unit: 900,
    unusableAuthorRuntime: 120,
    usabilityJourneys: 900,
    verificationRuntime: 480,
    waitActivity: 60,
    waitActivityPty: 60,
    workflowAdapter: 180,
});

const dedicatedFeedback = [
    { kind: 'planning-prefix', file: 'tests/controller/planning-prefix.test.mjs', timeoutMs: 600_000 },
    { kind: 'historical-baseline', file: 'tests/controller/historical-baseline-refresh.test.mjs', timeoutMs: 600_000 },
    { kind: 'native-format', file: 'tests/workflow/adapter-native-format.test.mjs', timeoutMs: 600_000 },
];

function focusedBudgetMs({ groups }) {
    let seconds = 0;
    for (const group of new Set(groups)) {
        const budget = focusedSecondsByGroup[group];
        if (budget === undefined)
            throw Error('No feedback budget for ' + group);
        seconds += budget;
    }
    return seconds * 1000;
}
function testCommandBudgetMs(commands) {
    return commands.reduce((total, command) => total + (command.kind === 'build' ? 0 : command.timeoutMs), 0);
}
export function feedbackBudgetMs(plan) {
    return testCommandBudgetMs(feedbackCommands(plan));
}
const ALL=Object.keys(GROUPS);
export const ALIASES=Object.freeze({localInstalled:['localInstalled'],operationalLimitsInstalled:['operationalLimitsInstalled'],operationalLimitsRuntime:['operationalLimitsRuntime'],developmentAllowanceCore:['developmentAllowanceCore'],developmentAllowanceConsumers:['developmentAllowanceConsumers'],noviceDelivery:['noviceDelivery'],installerHandoffInstalled:['installerHandoffInstalled'],conversationStartInstalled:['conversationStartInstalled'],historicalPlans:['historicalPlans'],sourceNpm:['sourceNpm'],sourceNpmInstalled:['sourceNpmInstalled'],projectedScopeRuntime:['projectedScopeRuntime'],unusableAuthorRuntime:['unusableAuthorRuntime'],contextRefusalInstalled:['contextRefusalInstalled'],modelContextUi:['modelContextUi'],sourceDiscoveryInstalled:['sourceDiscoveryInstalled'],sourceDiscoveryRuntime:['sourceDiscoveryRuntime'],ptyReceipts:['ptyReceipts'],sourceSaveInstalled:['sourceSaveInstalled'],sourceSaveAdverseTerminalRuntime:['sourceSaveAdverseTerminalRuntime'],sourceSaveTerminalRuntime:['sourceSaveTerminalRuntime'],sourceSaveUi:['sourceSaveUi'],sourceSaveUiRuntime:['sourceSaveUiRuntime'],sourceProfileRuntime:['sourceProfileRuntime'],sourceOwnerLifecycleRuntime:['sourceOwnerLifecycleRuntime'],integrationStatusInstalled:['integrationStatusInstalled'],integrationPresentation:['integrationPresentation'],sourceOwnerMetadata:['sourceOwnerMetadata'],sourceInitializedNative:['sourceInitializedNative'],sourceProposalMetadata:['sourceProposalMetadata'],sourceProposalRuntime:['sourceProposalRuntime'],sourceDispatchRuntime:['sourceDispatchRuntime'],sourceReadRuntime:['sourceReadRuntime'],sourceReadAdverseRuntime:['sourceReadAdverseRuntime'],sourceDispatchRaceRuntime:['sourceDispatchRaceRuntime'],sourceSnapshotNative:['sourceSnapshotNative'],nativeSupervisor:['nativeSupervisor'],sourcePreviewNative:['sourcePreviewNative'],sourceBranchNative:['sourceBranchNative'],verificationRuntime:['verificationRuntime'],bridgeSetup:['bridgeSetup'],usabilityJourneys:['usabilityJourneys'],unit:['unit'],ui:['ui'],platform:['platform'],acceptance:['integrated'],install:['install']});
const scopeFeedback = ['sdk','runtime','scopeAbsence','scopeRemoval','scopeRemovalInstalled','shellObservationRuntime'];
const OWNERS=Object.freeze([
 {id:'development-allowance-core',prefixes:['src/controller/development-allowance.ts','tests/controller/development-allowance.test.mjs','tests/controller/historical-baseline-refresh.test.mjs','src/workflow/historical-baseline.ts','tests/workflow/historical-baseline-profile.test.mjs','tests/workflow/criteria-delivery-alias.test.mjs'],groups:['developmentAllowanceCore','developmentAllowanceConsumers','unit']},
 {id:'development-allowance-consumers',prefixes:['src/controller/development-allowance.ts','src/ui/development-allowance.ts','src/cli/arguments.ts','tests/cli/development-allowance','tests/ui/development-allowance'],groups:['developmentAllowanceConsumers']},
 {id:'novice-delivery',prefixes:['tests/ui/source-save-discovery-pty.test.mjs','tests/helpers/controlled-copy-readiness.mjs','tests/ui/copy-readiness-preload.mjs','src/controller/folder-copy-compatibility.ts','tests/ui/folder-copy-compatibility.test.mjs','tests/controller/nested-ordinary-failure','tests/ui/nested-ordinary-failure','tests/pi/assigned-report-wire.test.mjs','src/controller/reviewed-folder-copy.ts','src/ui/reviewed-folder-copy.ts','tests/controller/reviewed-folder-copy','tests/ui/reviewed-folder-copy','tests/ui/project-create.test.mjs','tests/controller/ordinary-timeout-wait.test.mjs','tests/controller/manual-response-policy.test.mjs','tests/pi/manual-history.test.mjs'],groups:['noviceDelivery']},
 {id:'source-npm-shell',prefixes:['install.sh'],groups:['ui','runtimePreparation','sourceNpm','installerHandoffInstalled']},
 {id:'forward-no-launch-tests',prefixes:['tests/effects/native-forward-no-launch.test.mjs','tests/controller/integration-no-launch.test.mjs','tests/ui/integration-no-launch-pty.test.mjs'],groups:['integrationSend']},
 {id:'forward-no-launch-fault',prefixes:['tests/helpers/forward-no-launch-fault.mjs'],groups:['integrationSend','managedFirstWorkInstalled']},
 {id:'managed-no-launch-installed',prefixes:['tests/installation/managed-no-launch.mjs'],groups:['managedFirstWorkInstalled','integrationInstalled']},
 {id:'source-npm-entry',prefixes:['src/cli/entry.ts'],groups:['ui','unit','sourceNpm']},
 {id:'installed-first-conversation',prefixes:['tests/installation/conversation-start'],groups:['conversationStartInstalled']},
 {id:'source-npm-installed',prefixes:['tests/installation/source-update'],groups:['sourceNpmInstalled']},
 {id:'installer-first-conversation',prefixes:['tests/installation/installer-first-conversation'],groups:['installerHandoffInstalled']},
 {id:'source-installer-handoff',prefixes:['install.mjs'],groups:['sourceNpm','installerHandoffInstalled']},
 {id:'runtime-installer-handoff',prefixes:['runtime/setup.mjs'],groups:['ui','runtimePreparation','installerHandoffInstalled']},
 {id:'source-npm',prefixes:['src/installation/npm-activation.ts','src/cli/source-entry.ts','tests/installation/npm-activation','tests/cli/source-entry-pin'],groups:['sourceNpm']},
 {id:'source-owner-proposal',prefixes:['src/controller/source-snapshot-proposals.ts'],groups:['sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUiRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceInitializedNative','sourceProposalMetadata','sourceProposalRuntime','sourceDispatchRuntime','sourceDispatchRaceRuntime','sourcePreviewNative','sourceSnapshotNative','sourceOwnerMetadata']},
 {id:'source-owner-transmission',prefixes:['src/controller/integration-transmission.ts'],groups:['integrationOwnerRecovery','integrationAlias','integrationStart','integrationSend','sourceOwnerMetadata','sourceProposalRuntime']},
 {id:'source-owner-targets',prefixes:['src/controller/integration-targets.ts'],groups:['ordinaryRecoveryInstalled','integrationLineageRenewal','integrationOwnerRecovery','integrationAlias','integrationStart','integrationTargets','integrationDelegation','managedAgentRecoveryInstalled','sourceOwnerMetadata','sourceProposalRuntime']},
 {id:'source-owner-registry',prefixes:['src/controller/integration-registry.ts'],groups:['integrationOwnerRecovery','integrationAlias','integrationStart','integration','integrationRead','integrationSend','integrationPreparation','sourceOwnerMetadata','sourceProposalRuntime']},
 {id:'source-owner-records',prefixes:['src/controller/source-snapshot-actions.ts','src/controller/source-snapshot-records.ts','src/controller/source-snapshot-read-records.ts','src/controller/source-snapshot-execution.ts'],groups:['sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUiRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceOwnerMetadata','sourceProposalRuntime','sourceDispatchRuntime','sourceDispatchRaceRuntime']},
 {id:'source-dispatch-race-runtime',prefixes:['tests/controller/source-snapshot-dispatch-race-runtime.test.mjs'],groups:['sourceDispatchRaceRuntime']},
 {id:'source-read-runtime',prefixes:['tests/controller/source-snapshot-reconciliation-runtime.test.mjs'],groups:['sourceReadRuntime']},
 {id:'source-read-adverse-runtime',prefixes:['tests/controller/source-snapshot-reconciliation-adverse-runtime.test.mjs'],groups:['sourceReadAdverseRuntime']},
 {id:'offline-source-install-fixture',prefixes:['tests/installation/offline-source-fixture.mjs'],groups:['contextRefusalInstalled','sourceDiscoveryInstalled','sourceSaveInstalled','integrationStatusInstalled',
  'conversationStartInstalled','installerHandoffInstalled','sourceNpmInstalled','operationalLimitsInstalled',
  'hostedReceiverInstalled','localEvidenceRuntime','localInstalled','ordinaryRecoveryInstalled','repositoryLocalInstalled','repositoryGovernanceInstalled','unit']},
 {id:'source-save-installed',prefixes:['tests/installation/source-save.test.mjs','tests/installation/source-save-driver.mjs','tests/installation/source-save-guard.mjs'],groups:['sourceSaveInstalled']},
 {id:'pty-receipts',prefixes:['tests/cli/pty-action-times.test.mjs','tests/cli/pty-no-force.test.mjs'],groups:['ptyReceipts']},
 {id:'guarded-process-method',prefixes:['tests/cli/guarded-process-method.mjs'],groups:['contextRefusalInstalled','sourceSaveInstalled','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime','sourceSaveUi','sourceDiscoveryInstalled']},
 {id:'guarded-process-method-tests',prefixes:['tests/cli/guarded-process-method.test.mjs'],groups:['sourceSaveUi']},
 {id:'source-save-installed-controls',prefixes:['tests/controller/source-snapshot-terminal-case.mjs','tests/controller/source-save-terminal-observer.mjs','tests/ui/source-save-no-provider.mjs'],groups:['sourceSaveInstalled','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime']},
 {id:'source-save-ui',prefixes:['src/ui/source-save.ts','src/ui/source-save-commands.ts'],groups:['noviceDelivery','sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUi','sourceSaveUiRuntime']},
 {id:'source-save-ui-tests',prefixes:['tests/ui/source-save.test.mjs','tests/ui/source-save-commands.test.mjs'],groups:['sourceSaveUi']},
 {id:'source-save-adverse-terminal-runtime',prefixes:['tests/controller/source-snapshot-terminal-adverse-runtime.test.mjs','tests/controller/source-save-terminal-observer.mjs','tests/ui/source-save-drop-reply.mjs'],groups:['sourceSaveAdverseTerminalRuntime']},
 {id:'source-save-terminal-runtime',prefixes:['tests/controller/source-snapshot-terminal-runtime.test.mjs','tests/controller/source-snapshot-terminal-case.mjs','tests/ui/source-save-no-provider.mjs'],groups:['sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime']},
 {id:'source-save-ui-runtime',prefixes:['tests/controller/source-snapshot-ui-case.mjs','tests/controller/source-snapshot-ui-runtime.test.mjs'],groups:['sourceSaveUiRuntime']},
 {id:'source-native-profile',prefixes:['src/controller/source-native-profile.ts'],groups:['sourceProposalMetadata','sourceProfileRuntime']},
 {id:'source-profile-runtime',prefixes:['tests/controller/source-snapshot-profile-runtime.test.mjs','tests/controller/source-snapshot-profile-case.mjs'],groups:['sourceProfileRuntime']},
 {id:'source-owner-lifecycle-runtime',prefixes:['tests/controller/source-snapshot-owner-lifecycle-runtime.test.mjs'],groups:['sourceOwnerLifecycleRuntime']},
 {id:'source-dispatch-runtime',prefixes:['tests/controller/source-snapshot-dispatch-runtime.test.mjs'],groups:['sourceDispatchRuntime']},
 {id:'source-runtime-cases',prefixes:['tests/controller/source-snapshot-runtime-cases.mjs'],groups:['sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUiRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceProposalRuntime','sourceDispatchRuntime','sourceDispatchRaceRuntime']},
 {id:'source-capacity',prefixes:['src/controller/capacity.ts'],groups:['sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUiRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceOwnerMetadata','sourceProposalRuntime','sourceDispatchRuntime','sourceDispatchRaceRuntime','unit','integration','integrationRead','publication']},
 {id:'source-owner-record-tests',prefixes:['tests/controller/source-snapshot-actions.test.mjs'],groups:['sourceOwnerMetadata']},
 {id:'source-initialized-native',prefixes:['tests/effects/native-initialized-resume.test.mjs'],groups:['sourceInitializedNative']},
 {id:'source-initialized-proof',prefixes:['src/effects/native-initialized.ts'],groups:['sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUiRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceInitializedNative','sourcePreviewNative','sourceSnapshotNative','sourceProposalMetadata','sourceProposalRuntime','sourceDispatchRuntime','sourceDispatchRaceRuntime']},
 {id:'source-legacy-custody-runtime',prefixes:['tests/controller/source-snapshot-legacy-custody-fixture.mjs'],groups:['sourceProposalRuntime']},
 {id:'source-proposal-startup',prefixes:['src/cli/main.ts'],groups:['ui','unit','localGit','localInstalled','sourceProposalMetadata','sourceProposalRuntime','developmentAllowanceConsumers']},
 {id:'source-proposal-runtime',prefixes:['tests/controller/source-snapshot-proposals-runtime.test.mjs'],groups:['sourceProposalRuntime']},
 {id:'source-shared-runtime-worker',prefixes:['tests/controller/source-snapshot-proposals-runtime-worker.mjs'],groups:['sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUiRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceProposalRuntime','sourceDispatchRuntime','sourceDispatchRaceRuntime']},
 {id:'source-proposal-metadata',prefixes:['tests/controller/source-snapshot-proposals.test.mjs','tests/controller/source-git-route.test.mjs'],groups:['sourceProposalMetadata']},
 {id:'source-proposal-core',prefixes:['src/controller/source-snapshot-proposals.ts','src/controller/source-proposal-artifact.ts'],groups:['sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUiRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceInitializedNative','sourceProposalMetadata','sourceProposalRuntime','sourceDispatchRuntime','sourceDispatchRaceRuntime','sourcePreviewNative','sourceSnapshotNative']},
 {id:'source-publication-reader',prefixes:['src/controller/source-publication-reader.ts'],groups:['sourceProposalMetadata','sourceProposalRuntime']},
 {id:'source-publication-reader-tests',prefixes:['tests/controller/source-publication-reader.test.mjs'],groups:['sourceProposalMetadata']},
 {id:'source-snapshot-implementation',prefixes:['src/effects/source-snapshot-projection.ts'],groups:['unit','sourceSnapshotNative']},
 {id:'source-snapshot-pure',prefixes:['tests/effects/source-snapshot-projection.test.mjs'],groups:['unit']},
 {id:'source-snapshot-native',prefixes:['tests/effects/native-source-snapshot.test.mjs'],groups:['sourceSnapshotNative']},
 {id:'source-snapshot-facade',prefixes:['src/controller/source-branch-preview-runtime.ts'],groups:['sourceInitializedNative','sourceProposalMetadata','sourceProposalRuntime','sourcePreviewNative','sourceSnapshotNative']},
 {id:'source-snapshot-facade-tests',prefixes:['tests/controller/source-branch-preview-runtime'],groups:['sourcePreviewNative','sourceSnapshotNative']},
 {id:'source-save-factual',prefixes:['src/controller/source-save-basis.ts','tests/controller/source-save-input.test.mjs','tests/controller/source-save-basis.test.mjs'],groups:['unit']},
 {id:'source-preview-writer',prefixes:['src/controller/ownership.ts','src/controller/source-preview-writer.ts'],groups:['sourcePreviewNative','unit']},
 {id:'source-preview-metadata',prefixes:['tests/controller/owner-lease.test.mjs','tests/controller/source-preview-writer.test.mjs'],groups:['unit']},
 {id:'native-supervisor',prefixes:['tests/cli/terminal-hangup.test.mjs','tests/installation/supervisor-signals.test.mjs','tests/effects/git-process-child-probe','tests/effects/git-process-child-input.test.mjs'],groups:['nativeSupervisor']},
 {id:'source-preview-native',prefixes:['src/controller/source-branch-preview-runtime.ts','tests/controller/source-branch-preview-runtime','tests/effects/native-factory-boundary.test.mjs','tests/effects/native-source-basis.test.mjs'],groups:['sourcePreviewNative']},
 {id:'source-preview-catalogue',prefixes:['src/controller/store.ts','src/controller/source-branch-previews.ts'],groups:['sourcePreviewNative','unit']},
 {id:'source-branch-policy',prefixes:['src/effects/source-policy.ts'],groups:['sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUiRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceInitializedNative','sourceProposalMetadata','sourceProposalRuntime','sourceBranchNative','sourcePreviewNative','sourceSnapshotNative']},
 {id:'source-branch-native',prefixes:['tests/effects/native-source-branch.test.mjs'],groups:['sourceBranchNative','sourcePreviewNative','sourceSnapshotNative']},
 {id:'source-effect-types',prefixes:['src/effects/types.ts'],groups:['sourceInitializedNative','sourceProposalMetadata','sourceProposalRuntime','nativeSupervisor','git','sourceBranchNative','sourcePreviewNative','sourceSnapshotNative','platform']},
 {id:'native-git-process',prefixes:['src/effects/git-process-child.ts'],groups:['nativeSupervisor','git','sourceBranchNative','sourcePreviewNative','sourceSnapshotNative','platform']},
 {id:'native-identity',prefixes:['src/controller/native-identity.ts'],groups:['lifecycleConvergence','ownerAssignmentCancellation']},
 {id:'shared-assignment-fixture',prefixes:['tests/controller/structured-assignment-fixture.mjs'],groups:['lifecycleConvergence','assignmentRecovery']},
 {id:'ordinal-history-fixture',prefixes:['tests/controller/recorded-delegated-results-fixture.mjs'],groups:['unit','assignmentRecovery']},
 {id:'save-discovery-fixture',prefixes:['tests/controller/change-registry-fixture.mjs'],groups:['unit','noviceDelivery']},
 {id:'lifecycle-convergence',prefixes:['src/controller/terminal-role-input.ts','tests/controller/terminal-role-input.test.mjs','src/controller/consumed-wait.ts','src/controller/effect-assignment-provenance.ts','src/controller/effect-assignment-cancellation.ts','src/controller/effect-assignment-settlement.ts','src/controller/assignment-result-reconciliation.ts','tests/controller/structured-assignment-','tests/controller/assignment-result-reconciliation','tests/controller/effect-assignment-cancellation','tests/controller/effect-restart-settlement','tests/controller/consumed-wait-','tests/controller/merge-cancellation-reopen','tests/ui/ordinary-task-cancellation'],groups:['lifecycleConvergence']},
 {id:'assigned-task-provenance',prefixes:['src/controller/assigned-work-provenance.ts','tests/controller/assignment-envelope.test.mjs','tests/controller/legacy-assignment-outcome-fixture.mjs'],groups:['ownerAssignmentCancellation','lifecycleConvergence','sdk']},
 {id:'owner-assignment-cancellation',prefixes:['src/controller/assigned-work-provenance.ts','src/controller/owner-assignment-cancellation.ts','tests/controller/owner-assignment-cancellation','tests/ui/project-dependency-pty.test.mjs'],groups:['ownerAssignmentCancellation']},
 {id:'repository-local-installed',prefixes:['tests/installation/repository-local.test.mjs'],groups:['repositoryLocalInstalled']},
 {id:'repository-journey-fixture',prefixes:['tests/installation/repository-journey.mjs'],groups:['repositoryGovernanceInstalled','repositoryLocalInstalled']},
 {id:'goal-coordination',prefixes:['src/controller/goals.ts','src/controller/goal-definition.ts'],groups:['sdk','unit','goalOwnerEntry']},
 {id:'goal-owner-entry',prefixes:['tests/controller/goal-owner-entry','tests/ui/goal-pty','tests/ui/goal-child.mjs'],groups:['unit','goalOwnerEntry']},
 {id:'goal-answer-continuation',prefixes:['tests/ui/goal-answer-continuation.test.mjs'],groups:['usabilityJourneys']},
 {id:'goal-answer-installed',prefixes:['tests/installation/goal-owner-input.test.mjs'],groups:['goalAnswerInstalled']},
 {id:'goal-endpoint-installed',prefixes:['tests/installation/goal-endpoint'],groups:['goalEndpointInstalled']},
 {id:'context-assignment-abrupt',prefixes:['tests/installation/context-assignment-abrupt'],groups:['contextAssignmentAbrupt']},
 {id:'context-admission-recovery',prefixes:['src/controller/context-admission-','src/controller/context-origin.ts','tests/controller/context-admission-','tests/controller/context-producer-handoff'],groups:['contextAdmissionRecovery','contextAdmissionEndpoint','contextAdmissionInstalled','contextAssignmentRecovery','contextAssignmentEndpoint','contextAssignmentInstalled','contextAssignmentAbrupt','unit']},
 {id:'context-admission-installed',prefixes:['tests/installation/context-admission-'],groups:['contextAdmissionInstalled']},
 {id:'context-installed-endpoint',prefixes:['tests/installation/managed-agent-endpoint.mjs'],groups:['managedFirstWorkInstalled','ordinaryManagedInstalled','contextAdmissionInstalled','contextAssignmentInstalled','contextAssignmentAbrupt']},
 {id:'abrupt-owner-recovery',prefixes:['src/controller/change-core.ts','tests/controller/managed-abrupt-'],groups:['abruptOwnerSource','abruptOwnerInstalled']},
 {id:'abrupt-owner-installed',prefixes:['tests/installation/managed-abrupt-owner.test.mjs'],groups:['abruptOwnerInstalled']},
 {id:'merge-target-entry',prefixes:['src/ui/merge-owner-recovery','tests/ui/merge-owner-recovery','tests/ui/merge-send','src/ui/merge-browser.ts','tests/ui/merge-reconcile','tests/controller/merge-read-','src/ui/merge-start-browser.ts','tests/ui/merge-start','src/ui/merge-delegation-browser.ts','tests/ui/merge-delegation','src/ui/merge-target-browser.ts','tests/ui/merge-target','tests/cli/merge-target'],groups:['mergeTargetEntry']},
 {id:'merge-installed',prefixes:['tests/installation/normal-merge-integration.test.mjs'],groups:['mergeInstalled']},
 {id:'merge-workflow',prefixes:['tests/controller/normal-landing-merge.test.mjs'],groups:['mergeWorkflow']},
 {id:'hosted-repeat-runtime',prefixes:['tests/controller/normal-landing-repeat-runtime.test.mjs','tests/controller/repeated-merge-fixture.mjs'],groups:['twoCycleRuntime']},
 {id:'restricted-pr-merge',prefixes:['tests/controller/owner-landing-merge','tests/installation/owner-merge-integration','src/controller/merge','src/platform/github-merge-','src/ui/merge-browser','tests/controller/merge-','tests/controller/synchronized-publication.test.mjs','tests/platform/merge-fixture','tests/platform/github-merge-','tests/cli/merge-discovery','tests/ui/merge-browser'],groups:['mergeTargetEntry','mergeCore','mergeWorkflow','mergeInstalled']},
 {id:'ordinary-owner-activation',prefixes:['src/controller/owner-activation.ts','tests/controller/ordinary-owner-activation','tests/controller/owner-activation'],groups:['ordinaryOwnerActivation','unit']},
 {id:'installed-bound-entry',prefixes:['src/installation/entry.ts'],groups:['install','managedFirstWorkInstalled','managedAgentRecoveryInstalled']},
 {id:'managed-installed-shared-fixture',prefixes:['tests/installation/managed-installed-fixture.mjs'],groups:['managedFirstWorkInstalled','ordinaryManagedInstalled','managedAgentRecoveryInstalled','goalEndpointInstalled','goalAnswerInstalled']},
 {id:'ordinary-managed-installed',prefixes:['tests/installation/ordinary-managed-conversation.test.mjs'],groups:['ordinaryManagedInstalled']},
 {id:'managed-agent-recovery-installed',prefixes:['tests/installation/managed-agent-recovery.test.mjs'],groups:['managedAgentRecoveryInstalled']},
 {id:'managed-first-work-installed',prefixes:['tests/installation/managed-first-work.test.mjs','tests/installation/managed-owner-recovery.mjs','tests/installation/managed-agent-endpoint.mjs','tests/installation/managed-interruption.mjs','tests/installation/managed-result-inspection.mjs'],groups:['managedFirstWorkInstalled']},
 {id:'local-evidence-runtime',prefixes:['tests/installation/local-runtime.test.mjs','tests/cli/local-evidence-runtime'],groups:['localEvidenceRuntime']},
 {id:'local-installed',prefixes:['tests/installation/local.test.mjs','tests/installation/local-seed.mjs'],groups:['localInstalled']},
 {id:'hosted-receiver-installed',prefixes:['tests/installation/hosted-receiver.test.mjs'],groups:['hostedReceiverInstalled']},
 {id:'hosted-target-ui',prefixes:['src/ui/integration-hosted-target-form.ts','tests/ui/integration-hosted-target'],groups:['integrationHostedTargets']},
 {id:'integration-path-editor',prefixes:['src/ui/integration-target-paths.ts'],groups:['integrationTargets','integrationHostedTargets']},
 {id:'hosted-target-cleanup-fixture',prefixes:['tests/ui/hosted-registration-cleanup-fixture'],groups:['hostedRegistrationCleanup','integrationHostedTargets']},
 {id:'installed-integration-status',prefixes:['tests/installation/integration-status'],groups:['integrationStatusInstalled']},
 {id:'integration-presentation',prefixes:['src/ui/integration-presentation.ts','tests/ui/integration-presentation.test.mjs'],groups:['integrationStatusInstalled','integrationPresentation']},
 {id:'repository-command-host',prefixes:['src/ui/repository-commands.ts'],groups:['integrationStatusInstalled','integrationPresentation','mergeTargetEntry','integrationOwnerRecovery','ui','unit','integration','integrationStart','integrationDelegation','integrationTargets','integrationHostedTargets','integrationRead','integrationSend','integrationPreparation']},
 {id:'hosted-cleanup-native-fixture',prefixes:['tests/controller/hosted-integration-fixture.mjs'],groups:['integrationOwnerRecovery','unit','hostedNative','hostedRegistrationCleanup','integrationHostedInitialization','integrationAlias','integrationStart','integrationRead','integrationSend','integrationPreparation','integrationHostedTargets','hostedReceiverInstalled','fixtureRelocation']},
 {id:'hosted-cleanup-acceptance-fixture',prefixes:['tests/platform/acceptance-git-fixture.mjs','tests/platform/acceptance-fixture.mjs'],groups:['platform','hostedNative','hostedRegistrationCleanup']},
 {id:'hosted-cleanup-cli-fixture',prefixes:['tests/cli/normal-hosted-adapter.mjs'],groups:['unit','ui','hostedRegistrationCleanup','integrationHostedTargets']},
 {id:'hosted-registration-cleanup',prefixes:['tests/ui/hosted-registration-controls','tests/ui/hosted-registration-cleanup','tests/cli/hosted-registration-cleanup','tests/platform/hosted-registration-cleanup'],groups:['hostedRegistrationCleanup']},
 {id:'integration-initialization-fixture',prefixes:['tests/ui/integration-initialization-fixture'],groups:['integrationInitialization','integrationHostedInitialization','hostedRegistrationCleanup','integrationHostedTargets']},
 {id:'hosted-initialization',prefixes:['tests/ui/integration-hosted-initialization','tests/platform/native-https-initialization'],groups:['integrationHostedInitialization']},
 {id:'hosted-native-compatibility',prefixes:['tests/effects/native-https','tests/platform/acceptance-git','tests/platform/acceptance-context','tests/platform/acceptance-bootstrap'],groups:['hostedNative']},
 {id:'hosted-native-sessions',prefixes:['src/controller/hostedintegration.ts','src/platform/github-publication-session.ts','src/platform/hosted-context.ts'],groups:['integrationOwnerRecovery','unit','platform','publication','hostedNative','hostedRegistrationCleanup','integrationHostedInitialization','integrationStart','integrationRead','integrationSend','integrationPreparation','integrationHostedTargets']},
 {id:'integration-initialization',prefixes:['tests/ui/integration-initialization'],groups:['integrationInitialization']},
 {id:'integration-native-client',prefixes:['src/controller/effects.ts','src/effects/native-git.ts'],groups:['sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUiRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceInitializedNative','sourceProposalMetadata','sourceProposalRuntime','sourceDispatchRuntime','sourceDispatchRaceRuntime','lifecycleConvergence','assignmentRecovery','integrationAgentAdmission','integrationOwnerRecovery','unit','git','sourceBranchNative','sourcePreviewNative','sourceSnapshotNative','platform','hostedNative','hostedRegistrationCleanup','integrationHostedInitialization','integrationInitialization','integrationStart','integrationTargets','integrationRead','integrationSend','integrationPreparation','integrationHostedTargets','managedAgentRecoveryInstalled']},
 {id:'ui-inspection-text',prefixes:['src/ui/inspection-text.ts'],groups:['ui','unit','localResultRuntime']},
 {id:'ui-inspection-support',prefixes:['tests/ui/inspection-pty'],groups:['ui','roleEvidence','localResultRuntime']},
 {id:'ui-managed-runtime',prefixes:['tests/ui/managed-change-runtime'],groups:['ui','roleEvidence']},
 {id:'ui-local-result-runtime',prefixes:['src/ui/local-commands.ts','src/ui/local-presentation.ts','src/ui/local-evidence-commands.ts','src/ui/local-evidence-presentation.ts','src/ui/local-check-commands.ts','src/ui/local-check-result.ts'],groups:['localResultRuntime','localInstalled']},
 {id:'ui-local-result-runtime',prefixes:['tests/ui/local-check-result-runtime.test.mjs'],groups:['localResultRuntime']},
 {id:'controller-goal-runtime',prefixes:['tests/controller/goal-wait-runtime.test.mjs','tests/controller/goal-governed-runtime.test.mjs'],groups:['unit','roleEvidence']},
 {id:'integration-transmission',prefixes:['src/controller/integration-transmission.ts'],groups:['integrationOwnerRecovery','integrationAlias','integrationStart','integrationSend']},
 {id:'integration-alias-local-fixture',prefixes:['tests/ui/integration-start-fixture'],groups:['integrationAlias','integrationStart']},
 {id:'integration-native-send-fixture',prefixes:['tests/ui/integration-send-fixture'],groups:['hostedRegistrationCleanup','integrationAlias','integrationStart','integrationSend','integrationHostedTargets']},
 {id:'integration-target-identity',prefixes:['src/controller/integration-targets.ts','tests/ui/integration-target-fixture'],groups:['ordinaryRecoveryInstalled','integrationLineageRenewal','integrationOwnerRecovery','integrationAlias','integrationStart','integrationTargets','integrationDelegation','managedAgentRecoveryInstalled']},
 {id:'integration-alias',prefixes:['tests/ui/integration-alias'],groups:['integrationAlias']},
 {id:'integration-hosted-send-fixture',prefixes:['tests/ui/integration-send-hosted-fixture'],groups:['integrationAlias','integrationSend']},
 {id:'integration-start',prefixes:['src/controller/integration-start.ts','src/ui/integration-start-browser.ts','tests/ui/integration-start'],groups:['integrationStart']},
 {id:'integration-start-checkpoint',prefixes:['tests/ui/integration-prepare-checkpoint'],groups:['integrationOwnerRecovery','integrationPreparation','integrationStart']},
 {id:'integration-owner-recovery',prefixes:['tests/ui/integration-owner-recovery'],groups:['integrationOwnerRecovery']},
 {id:'integration-grant-history-admission',prefixes:['src/controller/integration-grant-history.ts','tests/controller/integration-grant-history.test.mjs'],groups:['ordinaryRecoveryInstalled','integrationLineageRenewal','integrationOwnerRecovery','integrationDelegation','integrationStart','integrationPreparation','integrationSend','managedAgentRecoveryInstalled']},
 {id:'integration-owner-no-process-fixture',prefixes:['tests/ui/integration-delegation-native-none'],groups:['integrationDelegation','integrationOwnerRecovery']},
 {id:'integration-delegation',prefixes:['src/controller/integration-delegation.ts','src/controller/integration-grant-history.ts','tests/controller/integration-grant-history.test.mjs','src/ui/integration-delegation-browser.ts','tests/ui/integration-delegation'],groups:['ordinaryRecoveryInstalled','integrationLineageRenewal','integrationOwnerRecovery','integrationDelegation','managedAgentRecoveryInstalled']},
 {id:'integration-target-shared',prefixes:['src/controller/integration-targets.ts','src/ui/integration-target-browser.ts','tests/ui/integration-target-fixture'],groups:['integrationStart','integrationTargets','integrationDelegation','integrationHostedTargets']},
 {id:'integration-delegation-shared-fixtures',prefixes:['tests/ui/integration-command-fixture','tests/ui/integration-read-fixture'],groups:['integrationOwnerRecovery','hostedRegistrationCleanup','integrationAlias','integrationStart','integrationTargets','integrationDelegation','integrationRead','integrationSend','integrationPreparation','integrationHostedTargets']},
 {id:'integration-targets',prefixes:['src/controller/integration-targets.ts','src/ui/integration-target-browser.ts','tests/controller/integration-targets','tests/cli/integration-targets','tests/ui/integration-target'],groups:['integrationTargets']},
 {id:'integration-lineage-renewal',prefixes:['tests/controller/integration-lineage-renewal'],groups:['integrationLineageRenewal','assignmentRecovery']},
 {id:'assignment-recovery-authority',prefixes:['src/controller/assignment-authority.ts','src/controller/assignment-recovery-history.ts','src/controller/assignment-interruption.ts','src/controller/coordination-limits.ts','tests/controller/startup-interrupted-assignment.test.mjs'],groups:['assignmentRecovery','contextAssignmentRecovery','contextAssignmentEndpoint','contextAssignmentInstalled','contextAssignmentAbrupt','unit','managedAgentRecoveryInstalled']},
 {id:'context-assignment-recovery',prefixes:['src/controller/context-cancelled-wait.ts','tests/controller/context-assignment-','tests/installation/context-assignment-'],groups:['contextAssignmentRecovery','contextAssignmentEndpoint','contextAssignmentInstalled']},
 {id:'assignment-recovery',prefixes:['tests/controller/assignment-ordinal-history.test.mjs','tests/controller/assignment-ordinal-recovered.test.mjs','tests/controller/completed-assignment-feedback.test.mjs','tests/controller/assignment-recovery'],groups:['assignmentRecovery']},
 {id:'integration-agent-admission',prefixes:['tests/controller/integration-agent-admission.test.mjs'],groups:['integrationAgentAdmission']},
 {id:'integration-registration-fixture',prefixes:['tests/controller/integration-registry-fixture'],groups:['assignmentRecovery','integrationLineageRenewal','integrationAgentAdmission','integrationOwnerRecovery','hostedRegistrationCleanup','integrationAlias','integrationStart','integrationTargets','integrationDelegation','integration','integrationRead','integrationSend','integrationPreparation','integrationHostedTargets']},
 {id:'integration-owner-preparation-fixture',prefixes:['tests/ui/integration-prepare-fixture'],groups:['integrationPreparation','integrationOwnerRecovery']},
 {id:'integration-preparation',prefixes:['tests/ui/integration-prepare'],groups:['integrationPreparation']},
 {id:'integration-action-review',prefixes:['src/controller/integration-dispatch.ts'],groups:['integrationOwnerRecovery','integrationStart','integrationSend','integrationPreparation']},
 {id:'integration-action-context',prefixes:['src/controller/integration-recovery.ts'],groups:['integrationOwnerRecovery','integrationStart','integrationRead','integrationPreparation']},
 {id:'integration-send',prefixes:['tests/ui/integration-send'],groups:['integrationSend']},
 {id:'integration-shared-fixtures',prefixes:['tests/ui/integration-hosted-read-fixture','tests/ui/integration-command-fixture','tests/ui/integration-read-fixture','tests/ui/integration-read-native-only'],groups:['integrationOwnerRecovery','integrationAlias','integrationStart','integrationTargets','integrationRead','integrationSend','integrationPreparation','integrationHostedTargets']},
 {id:'integration-read',prefixes:['src/controller/integration-recovery.ts','tests/ui/integration-read','tests/ui/integration-hosted-read','tests/ui/integration-command-fixture','tests/ui/integration-reconcile'],groups:['integrationRead']},
 {id:'integration-discovery',prefixes:['src/controller/integration-registry.ts','tests/controller/integration-registry','tests/cli/integration-discovery','src/ui/integration-browser.ts','tests/ui/integration-browser'],groups:['integrationStatusInstalled','integrationPresentation','integrationOwnerRecovery','integrationAlias','integrationStart','integration','integrationRead','integrationSend','integrationPreparation']},
 {id:'historical-grant',prefixes:['src/controller/historical-grant.ts'],groups:['publication','integration']},
 {id:'capacity-settlement',prefixes:['src/controller/input-orphans.ts','src/controller/capacity-settlement.ts','tests/controller/effect-preadmission.test.mjs'],groups:['integration','publication','unit']},
 {id:'controller-publication',prefixes:['src/controller/publication','tests/controller/publication-','tests/controller/application-effect-model.test.mjs'],groups:['unit','publication','platform']},
 {id:'controller-configuration',prefixes:['src/controller/configuration','tests/controller/configuration-','tests/controller/native-configuration','tests/controller/native-protection-creation'],groups:['unit','configuration','platform']},
 {id:'github-observation',prefixes:['src/platform/github-transport.ts','src/platform/github-capability.ts'],groups:['platform','configuration','publication']},
 {id:'github-publication',prefixes:['src/platform/github-publication.ts'],groups:['platform','publication']},
 {id:'native-configuration',prefixes:['src/platform/github-configuration.ts','src/platform/repository-configuration.ts','tests/platform/repository-configuration','tests/platform/native-protection-creation'],groups:['configuration','platform']},
 {id:'controller-role-evidence',prefixes:['src/workflow/selected-review-transport.ts','src/controller/role-material-findings.ts','tests/controller/role-material-findings.test.mjs','src/controller/selected-review-evidence.ts','tests/controller/selected-review-','src/controller/raw-findings.ts'],groups:['unit','roleEvidence']},
 {id:'controller-context-status',prefixes:['src/controller/context-status.ts'],groups:['unit','ui']},
 {id:'lineage-recovery-consumers',prefixes:['src/controller/work-recovery.ts'],groups:['lifecycleConvergence','assignmentRecovery','ordinaryRecoveryInstalled','unit','ordinaryAdmissionRecovery','integrationLineageRenewal','managedAgentRecoveryInstalled']},
 {id:'installed-ordinary-consumer',prefixes:['src/controller/ordinary.ts'],groups:['sdk','lifecycleConvergence','assignmentRecovery','unit','integrationLineageRenewal','ordinaryRecoveryInstalled','managedAgentRecoveryInstalled']},
 {id:'installed-work-command',prefixes:['src/ui/work-commands.ts'],groups:['usabilityJourneys','lifecycleConvergence','unit','ordinaryAdmissionRecovery','ordinaryRecoveryInstalled','managedAgentRecoveryInstalled']},
 {id:'installed-ordinary-terminal-fixture',prefixes:['tests/cli/fork-ui-pty.py'],groups:['noviceDelivery','assignmentRecovery','lifecycleConvergence','localInstalled','localResultRuntime','contextRefusalInstalled','sourceDiscoveryInstalled','ptyReceipts','sourceSaveInstalled','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime','integrationStatusInstalled','ui','unit','ordinaryRecoveryInstalled','managedFirstWorkInstalled','ordinaryManagedInstalled','managedAgentRecoveryInstalled']},
 {id:'lineage-native-consumers',prefixes:['src/controller/coordination.ts'],groups:['sdk','assignmentRecovery','unit','integrationLineageRenewal','managedAgentRecoveryInstalled']},
 {id:'ordinary-admission-recovery',prefixes:['src/controller/work-recovery.ts','src/ui/work-commands.ts','tests/controller/ordinary-admission-recovery'],groups:['lifecycleConvergence','ordinaryAdmissionRecovery','unit']},
 {id:'application-reset',prefixes:['src/app/reset.ts','src/app/reset-backups.ts','src/cli/reset.ts','tests/cli/reset-disposition.test.mjs','tests/app/reset.test.mjs','tests/app/reset-removal.test.mjs','tests/app/source-preview-reset.test.mjs','tests/installation/reset-gate.test.mjs'],groups:['unit','ui']},
 {id:'usability-journeys',prefixes:['src/controller/goal-allowance.ts','src/controller/queued-assignment-cancellation.ts','src/ui/queued-assignment-recovery.ts','src/ui/result-delivery.ts','tests/controller/queued-assignment','tests/ui/queued-assignment','tests/ui/result-delivery'],groups:['usabilityJourneys']},
 {id:'ordinary-request-limit-wait',prefixes:['tests/controller/ordinary-request-limit-wait.test.mjs'],groups:['sdk','unit']},
 {id:'ordinary-request-limit',prefixes:['tests/controller/conversation-request-limit','src/ui/conversation-failure.ts','tests/ui/conversation-failure.test.mjs','tests/ui/conversation-request-limit'],groups:['sdk','unit','ui']},
 {id:'coordinator-task-outcomes',prefixes:['tests/controller/assignment-wait-outcome.test.mjs','tests/controller/reentry-allowance.test.mjs'],groups:['sdk','unit']},
 {id:'shared-failed-wait-fixture',prefixes:['tests/controller/original-failed-wait-fixture.mjs'],groups:['sdk','unit','assignmentRecovery','lifecycleConvergence']},
 {id:'original-failed-wait',prefixes:['src/controller/original-wait-outcome.ts','tests/controller/original-failed-wait'],groups:['sdk','unit']},
 {id:'criteria-owner-review',prefixes:['src/ui/criteria-refresh.ts','tests/controller/criteria-refresh-review.test.mjs','tests/ui/criteria-refresh'],groups:['usabilityJourneys']},
 {id:'copied-criteria-fixture',prefixes:['tests/controller/criteria-refresh-fixture.mjs'],groups:['usabilityJourneys','unit','sdk','governedRecoveryRuntime']},
 {id:'native-result-pages',prefixes:['tests/controller/conversation-result-pages.test.mjs'],groups:['sdk']},
 {id:'live-role-input',prefixes:['src/controller/interaction.ts','src/controller/input-context.ts','tests/controller/role-input-context.test.mjs','tests/controller/role-input-context-worker.mjs'],groups:['unit','sdk','verificationRuntime']},
 {id:'input-delivery-attention',prefixes:['src/controller/input-recovery.ts','tests/controller/input-delivery-status.test.mjs','tests/ui/input-delivery-attention-pty.test.mjs'],groups:['unit','ui']},
 {id:'operational-limits',prefixes:['src/app/operational-limits.ts','tests/app/operational-limits.test.mjs','tests/installation/operational-limits.test.mjs','tests/runtime/operational-limits.test.mjs'],groups:['sdk','unit','workflowAdapter','operationalLimitsInstalled','operationalLimitsRuntime']},
 {id:'governed-observation',prefixes:['src/controller/conversation-results.ts'],groups:['sdk','unit','assignmentRecovery']},
 {id:'assignment-progress',prefixes:['src/controller/conversation-progress.ts'],groups:['unit','assignmentRecovery']},
 {id:'governed-observation',prefixes:['tests/controller/goal-owner-continuation-context.test.mjs','tests/controller/goal-explicit-wait-resume.test.mjs','src/controller/governed-detail-format.ts','src/controller/governed-result.ts','src/controller/goal-evidence.ts','tests/controller/governed-result-publication.test.mjs','tests/controller/governed-detail-chunks.test.mjs','tests/controller/goal-evidence-projection.test.mjs','tests/controller/goal-linked-completion.test.mjs','tests/pi/conversation-result-detail.test.mjs','tests/controller/criteria-refresh-failed-wait.test.mjs'],groups:['sdk','unit']},
 {id:'finite-verification',prefixes:['tests/workflow/baseline-expectations.test.mjs','src/controller/verification-strategies.ts','src/controller/check-cases.ts','tests/controller/manifest-scope.test.mjs','tests/controller/mixed-verification-gates.test.mjs'],groups:['unit','workflowAdapter','projectedScopeRuntime']},
 {id:'review-input-lifetime-runtime',prefixes:['tests/controller/producer-diagnosis-runtime.test.mjs','tests/controller/review-input-runtime-fixture.mjs','tests/controller/review-input-capacity-runtime.test.mjs','tests/controller/review-input-metadata-runtime.test.mjs','tests/controller/review-input-settled-runtime.test.mjs','tests/controller/review-input-legacy-body-runtime.test.mjs','tests/controller/review-subject-adoption-runtime.test.mjs','tests/controller/review-subject-capacity-runtime.test.mjs','tests/controller/review-subject-settled-runtime.test.mjs'],groups:['decisionCarryRuntime']},
 {id:'verification-runtime',prefixes:['tests/cli/change-http.test.mjs','tests/ui/reviewer-pty.test.mjs','tests/ui/reviewer-pty-child.mjs','tests/ui/reviewer-pty.py','tests/controller/verification-cases-consumer.test.mjs','tests/controller/verification-consumer-control.test.mjs','tests/controller/typed-nit-fixture.mjs','tests/controller/verification-cases-nit.test.mjs','tests/controller/bounded-drive-nit-runtime.test.mjs','tests/workflow/mixed-verification-runtime.test.mjs','tests/workflow/mixed-verification-runtime-worker.mjs','tests/workflow/mixed-verification-fixture.mjs','tests/workflow/core-runtime.test.mjs','tests/controller/verification-case-amendment.test.mjs','tests/controller/interaction-runtime.test.mjs','tests/controller/application-derived-native'],groups:['verificationRuntime']},
 {id:'native-scope-projection',prefixes:['src/controller/change-core.ts','src/controller/scope-projection.ts','src/controller/verification-strategies.ts','tests/controller/scope-projection.test.mjs','tests/controller/scope-repeat.test.mjs','tests/controller/projected-scope-runtime.test.mjs','tests/controller/scope-repeat-runtime.test.mjs'],groups:['unit','projectedScopeRuntime']},
 {id:'unusable-author-recovery',prefixes:['src/controller/change-core.ts','tests/controller/bounded-drive.test.mjs','tests/controller/unusable-author-runtime.test.mjs'],groups:['unit','unusableAuthorRuntime']},
 {id:'source-file-selection',prefixes:['src/controller/change-files.ts'],groups:['unit','workflowAdapter','sourceDiscoveryRuntime']},
 {id:'source-discovery',prefixes:['src/workflow/source-catalogue.ts','tests/controller/source-discovery-input.test.mjs','tests/controller/source-discovery-runtime.test.mjs','tests/controller/source-discovery-runtime-fixture.mjs','tests/controller/source-discovery-context-runtime.test.mjs','tests/workflow/source-catalogue.test.mjs'],groups:['workflowAdapter','sourceDiscoveryRuntime']},
 {id:'role-input-budget',prefixes:['tests/controller/role-input-budget.test.mjs'],groups:['unit','workflowAdapter']},
 {id:'wait-activity-fixture',prefixes:['tests/controller/conversation-wait.test.mjs','tests/ui/waiting-activity'],groups:['waitActivity','waitActivityPty']},
 {id:'assignment-result-fixture',prefixes:['tests/controller/assignment-result-metadata.test.mjs'],groups:['assignmentResultMetadata']},
 {id:'role-input-presentation',prefixes:['src/controller/captured-input-presentation.ts'],groups:['unit','ui','goalAnswerInstalled','sdk','verificationRuntime']},
 {id:'goal-input-presentation',prefixes:['tests/controller/captured-input-presentation.test.mjs','tests/controller/generated-goal-presentation.test.mjs','tests/ui/goal-generated-input-'],groups:['unit','ui','goalAnswerInstalled']},
 {id:'local-git-cli',prefixes:localCliTests,groups:['ui','unit','localGit']},
 {id:'local-git-controller',prefixes:['src/controller/local-'],groups:['unit','localGit','localInstalled']},
 {id:'local-git-controller',prefixes:[...localControllerTests,'tests/controller/local-evidence-fixture.mjs'],groups:['unit','localGit']},
 {id:'check-output-recovery',prefixes:GROUPS.checkOutputRecovery.tests,groups:['unit','checkOutputRecovery']},
 {id:'governed-recovery-runtime',prefixes:[...GROUPS.governedRecoveryRuntime.tests,'tests/controller/governed-reentry-runtime-worker.mjs'],groups:['unit','governedRecoveryRuntime']},
 {id:'contribution-controller',prefixes:['src/controller/contributions.ts'],groups:['unit','platform']},
 {id:'change-next-action',prefixes:['src/controller/change-next-action.ts'],groups:['unit','assignmentRecovery','modelContextUi']},
 {id:'controller',prefixes:['src/controller/','tests/controller/'],groups:['unit']},
 {id:'native-owner',prefixes:['src/pi/native-process.ts','src/pi/native-guardian.ts','src/pi/native-owner-records.ts','tests/pi/native-owner-current-','tests/pi/native-owner-retention.test.mjs','tests/pi/native-guardian','tests/pi/claude-producer-sdk-child.mjs'],groups:['nativeOwner','sdk']},
 {id:'model-context-runtime',prefixes:['src/pi/context-budget.ts'],groups:['unit','workflowAdapter','contextRefusalInstalled']},
 {id:'model-context-budget',prefixes:['src/pi/context-budget.ts','tests/pi/context-budget.test.mjs','tests/pi/context-budget-session.test.mjs'],groups:['unit','workflowAdapter']},
 {id:'project-tool-coordinates',prefixes:['src/pi/tools.ts','tests/pi/project-coordinates.test.mjs','tests/runtime/project-coordinates.test.mjs'],groups:['sdk','projectCoordinatesRuntime']},
 {id:'workflow-adapter',prefixes:['src/controller/producer-evidence.ts','src/workflow/source-scope.ts','tests/workflow/source-scope.test.mjs','src/workflow/adapter.ts','src/workflow/role-framing.ts','tests/workflow/adapter'],groups:['unit','workflowAdapter']},
 {id:'assignment-scope-change',prefixes:['src/workflow/role-input.ts'],groups:['unit','sdk','workflowAdapter','assignmentRecovery']},
 {id:'workflow',prefixes:['src/workflow/','tests/workflow/'],groups:['unit','sdk','workflowAdapter']},
 {id:'pi-coordination',prefixes:['src/pi/coordination.ts'],groups:['sdk','runtime','assignmentRecovery','integrated']},
 {id:'pi-tool-argument-fixture',prefixes:['tests/helpers/pi-tool-arguments.mjs'],groups:['sdk']},
 {id:'bridge-guided-setup',prefixes:['src/app/bridge-connection.ts','tests/app/bridge-connection','tests/app/bridge-setup-ownership','tests/ui/startup-guidance.test.mjs','tests/app/native-observation','src/ui/bridge-setup.ts','tests/ui/bridge-setup'],groups:['bridgeSetup']},
 {id:'bridge-account-route-tests',prefixes:['tests/app/bridge-account-route-drift'],groups:['sdk']},
 {id:'recommended-models',prefixes:['src/pi/recommended-models.ts','tests/app/recommended-models.test.mjs'],groups:['unit']},
 {id:'pi',prefixes:['src/pi/','tests/pi/','tests/app/bridge-models'],groups:['sdk','runtime']},
 {id:'native-discovery-installed',prefixes:['tests/installation/native-discovery.test.mjs'],groups:['nativeDiscoveryInstalled']},
 {id:'scope-absence-tests',prefixes:['tests/runtime/scope-absence.test.mjs','tests/runtime/native-exec-admission','tests/runtime/start-cancellation.test.mjs','tests/runtime/investigation-storage.test.mjs'],groups:['scopeAbsence']},
 {id:'shell-observation-recovery',prefixes:['tests/runtime/shell-observation.test.mjs'],groups:['shellObservationRuntime']},
 // Retain one owner for scope edits. Only the command consumer exercises raw check output.
 {id:'known-scope-removal',prefixes:['src/execution/runtime-profile.ts','src/execution/container-scope.ts'],groups:[...scopeFeedback,'checkOutputRecovery']},
 {id:'known-scope-removal',prefixes:['src/execution/scope-storage.ts','tests/runtime/scope-','tests/installation/scope-removal'],groups:scopeFeedback},
 // Owner-operated setup helper; it does not change the sandbox recipe or agent execution.
 {id:'ordinary-fixtures',prefixes:['tests/helpers/temporary-directory.mjs'],groups:['unit','ui','runtimePreparation','sdk','sourceNpm']},
 {id:'runtime-selection-tests',prefixes:['tests/app/runtime-application.test.mjs','tests/app/startup-activation.test.mjs'],groups:['unit']},
 {id:'runtime-preparation',prefixes:['tests/app/runtime-selection-snapshot.test.mjs','tests/helpers/docker-context-inspection.mjs','tests/ui/runtime-route-identity.test.mjs','tests/app/runtime-operator-environment-worker.mjs','install.sh','src/ui/preparation-progress.ts','tests/ui/runtime-preparation','tests/ui/contextual-recovery','tests/installation/installer-interactive','tests/installation/bootstrap-interactive','tests/installation/runtime-preparation-package'],groups:['ui','runtimePreparation']},
 {id:'runtime-profile-fixture',prefixes:['tests/runtime/profile.mjs'],groups:['sdk','runtime','abruptOwnerSource','abruptOwnerInstalled','contextAssignmentAbrupt','runtimePreparation','sourceDiscoveryInstalled','sourceSaveInstalled']},
 {id:'execution',prefixes:['src/execution/','runtime/','tests/runtime/'],groups:['sdk','runtime']},
 {id:'source-save-shell',prefixes:['src/ui/index.ts'],groups:['noviceDelivery','contextRefusalInstalled','sourceDiscoveryInstalled','sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUi','integrationStatusInstalled','ui','unit']},
 {id:'integration-status-shell',prefixes:['src/ui/locales/'],groups:['noviceDelivery','localInstalled','contextRefusalInstalled','sourceSaveUi','integrationStatusInstalled','ui','unit']},
 {id:'model-context-change-commands',prefixes:['src/ui/change-commands.ts'],groups:['unit','ui','modelContextUi','contextRefusalInstalled','developmentAllowanceConsumers']},
 {id:'model-context-details',prefixes:['src/ui/change-result.ts'],groups:['unit','ui','modelContextUi','contextRefusalInstalled']},
 {id:'model-context-ui',prefixes:['src/ui/model-context-presentation.ts','tests/ui/model-context.test.mjs','src/ui/task-presentation.ts'],groups:['unit','ui','modelContextUi','contextRefusalInstalled']},
 {id:'save-discovery-shell',prefixes:['tests/ui/readiness-no-execution.mjs','src/ui/command-discovery.ts','src/ui/i18n.ts','src/ui/choices.ts'],groups:['ui','unit','noviceDelivery']},
 {id:'ui',prefixes:['src/ui/','tests/ui/','src/cli/','tests/cli/'],groups:['ui','unit']},
 {id:'platform',prefixes:['src/platform/','tests/platform/','tests/contributions/catalogue.test.mjs'],groups:['platform']},
 {id:'git',prefixes:['src/effects/','tests/effects/'],groups:['git','platform']},
 {id:'repository-governance-installed',prefixes:['tests/installation/repository.test.mjs'],groups:['repositoryGovernanceInstalled']},
 {id:'integration-installed',prefixes:['tests/installation/integration-records.test.mjs'],groups:['integrationInstalled']},
 {id:'publication-installed',prefixes:['tests/installation/publication-journey.test.mjs','tests/installation/publication-native.mjs'],groups:['publicationInstalled']},
 {id:'ordinary-recovery-installed',prefixes:['tests/installation/ordinary-recovery'],groups:['ordinaryRecoveryInstalled']},
 {id:'context-refusal-installed',prefixes:['tests/installation/context-refusal.test.mjs'],groups:['contextRefusalInstalled']},
 {id:'context-refusal-installed-guard',prefixes:['tests/installation/source-discovery-install-guard.mjs'],groups:['sourceDiscoveryInstalled','contextRefusalInstalled']},
 {id:'source-discovery-installed',prefixes:['tests/installation/source-discovery.test.mjs','tests/installation/source-discovery-install-guard.mjs'],groups:['sourceDiscoveryInstalled']},
 {id:'offline-source-runner',prefixes:['tests/installation/offline-source-runner.test.mjs'],groups:['unit']},
 {id:'installation-health-source',prefixes:['src/installation/handshake.ts'],groups:['install','installationHealth']},
 {id:'installation-health',prefixes:['tests/installation/handshake-context.test.mjs'],groups:['installationHealth']},
 {id:'installation-fixture-relocation',prefixes:['tests/installation/fixture-relocation.test.mjs'],groups:['fixtureRelocation']},
 {id:'installation-fixture-relocation',prefixes:['tests/installation/normal-installed-fixtures.mjs'],groups:['fixtureRelocation','install']},
 {id:'install',prefixes:['src/installation/','tests/installation/'],groups:['install']},
 {id:'feedback',prefixes:['tools/checkout-fixtures.mjs','tools/format.mjs','tools/verify-changed.mjs','tests/developer/'],groups:['unit','integrated']},
]);
const CROSSCUT=new Set(['tests/workflow/current-verification-fixture.mjs','tests/controller/effect-fixture.mjs','tests/pi/provider-wire-fixture.mjs','tools/build.mjs','tsconfig.qualification.json','src/platform/qualification-types.ts','src/app/runtime-requirements.js','package.json','package-lock.json','LICENSE','tsconfig.json','MISSION.md','PRINCIPLES.md','DESIGN.md','CONTRACTS.md','src/controller/controller.ts','src/controller/change-core.ts','src/controller/criteria.ts','src/controller/types.ts','src/pi/index.ts']);
function exclusion(file){
 if(file.startsWith('.runtime-fixtures/')||file.startsWith('node_modules/')||file.startsWith('dist/')||file.startsWith('.qualification/'))return 'Generated/owned runtime or build output; source/dependency owners are selected independently.';
 return null;
}
function relativeFile(file){if(typeof file!=='string'||!file||file.includes('\0')||file.includes('\\')||path.posix.isAbsolute(file)||file.split('/').some(p=>p==='..'||p==='.'||!p))throw Error('Changed paths must be explicit repository-relative Git paths');return file;}
export function selectChanged(files){
 const selected=new Set(),owners=new Set(),decisions=[],excluded=[];let unknown=false,crosscut=false;
 for(const file of [...new Set(files.map(relativeFile))].sort()){
  const why=exclusion(file);if(why){excluded.push({file,reason:why});continue;}
  if(CROSSCUT.has(file)||file.startsWith('src/shared/')||file.startsWith('qualification/')||file.startsWith('vendor/')||file.startsWith('third_party/')){crosscut=true;for(const g of ALL)selected.add(g);decisions.push({file,owner:'shared-profile',reason:'Declared shared contract/build/dependency surface',groups:ALL});continue;}
  const owner=OWNERS.find(o=>o.prefixes.some(p=>file.startsWith(p)));
  if(!owner){unknown=true;for(const g of ALL)selected.add(g);decisions.push({file,owner:'UNKNOWN',reason:'No declared owner: conservative complete declared boundary roster plus installed integration',groups:ALL});continue;}
  owners.add(owner.id);for(const g of owner.groups)selected.add(g);decisions.push({file,owner:owner.id,groups:owner.groups});
 }
 if(owners.has('pi')||owners.has('native-owner'))selected.add('integrated'); // New installed fullfactory is meaningful; old scratch-bound Pi controls are not current source proof.
 if(owners.size>1||crosscut||unknown)selected.add('integrated');
 return{scope:'Declared source-owner feedback only; no complete transitive-impact, release or P7 claim',changed:[...new Set(files)].sort(),decisions,excluded,unknown,crosscut:crosscut||owners.size>1,groups:ALL.filter(g=>selected.has(g))};
}
export function aliasPlan(name){if(!Object.hasOwn(ALIASES,name))throw Error('Unknown fixed feedback alias');return{scope:'Explicit finite alias; no release/P7 claim',changed:[],decisions:[],excluded:[],unknown:false,crosscut:false,groups:ALIASES[name]};}
export function requirements(plan){return [...new Set(plan.groups.flatMap(g=>GROUPS[g].requires))];}
export function missingPrerequisites(plan,env){
 const missing=[];for(const need of requirements(plan)){
  if(need==='npmCache'){
   try{if(!env.npm_config_cache||!path.isAbsolute(env.npm_config_cache)||fs.realpathSync(env.npm_config_cache)!==env.npm_config_cache||!fs.statSync(env.npm_config_cache).isDirectory())throw Error();}
   catch{missing.push('npm_config_cache: explicit canonical prepared offline npm cache directory required; no personal-cache fallback');}
  }
  if(need==='bundle'){
   if(!env.GITJIG_BUNDLE_RECEIPT||!path.isAbsolute(env.GITJIG_BUNDLE_RECEIPT))missing.push('GITJIG_BUNDLE_RECEIPT: explicit built bundle receipt, never a live installation');
   if(!env.GITJIG_BUNDLE_SOURCE_ROOT||!path.isAbsolute(env.GITJIG_BUNDLE_SOURCE_ROOT))missing.push('GITJIG_BUNDLE_SOURCE_ROOT: exact frozen shipping-input root used for this bundle');
  }
  if(need==='managedBundle'){
   const name='GITJIG_CLI_FINAL_BUILD_RECEIPT';
   try{if(!env[name]||!path.isAbsolute(env[name])||fs.realpathSync(env[name])!==env[name]||!fs.statSync(env[name]).isFile())throw Error();}
   catch{missing.push(name+': explicit canonical frozen current-source build receipt required');}
  }
  if(need==='mixedRuntimeStorage'&&(!env.GITJIG_MIXED_RUNTIME_ROOT||!path.isAbsolute(env.GITJIG_MIXED_RUNTIME_ROOT)))missing.push('GITJIG_MIXED_RUNTIME_ROOT: explicit private canonical owned shared fixture root required');
  if(need==='runtimeStorage'){
   for(const name of ['GITJIG_DOCKER_CONFIG_DIRECTORY','GITJIG_RUNTIME_FIXTURE_ROOT'])if(!env[name]||!path.isAbsolute(env[name]))missing.push(name+': explicit absolute private canonical directory required');
  }
  if(need==='engine'){
   if(env.GITJIG_DOCKER_BINARY!=='/opt/homebrew/bin/docker')missing.push('GITJIG_DOCKER_BINARY=/opt/homebrew/bin/docker: current declared fixture profile');
   if(env.GITJIG_DOCKER_CONTEXT!=='colima-gitjig-dev')missing.push('GITJIG_DOCKER_CONTEXT=colima-gitjig-dev: current declared owned fixture profile');
   if(!/^sha256:[a-f0-9]{64}$/.test(env.GITJIG_RUNTIME_IMAGE??''))missing.push('GITJIG_RUNTIME_IMAGE: immutable sha256 image');
  }
 }
 return missing;
}
export function feedbackCommands(plan){
 const roster = new Set(plan.groups.flatMap(group => GROUPS[group].tests));
 const dedicated = dedicatedFeedback.filter(({ file }) => roster.delete(file));
 const tests = [...roster].sort(), commands = [];
 if(!plan.groups.length)return commands;
 commands.push({kind:'build',args:['tools/build.mjs'],timeoutMs:60000});
 const localTest = ['--import', './tests/normal-hosted/no-external.mjs', '--test'];
 const concurrency = plan.groups.length === 1 && ['ui', 'usabilityJourneys'].includes(plan.groups[0]) ? 2 : 1;
 const focusedTimeout = focusedBudgetMs(plan);
 if(tests.length)commands.push({kind:'focused',args:[...localTest,`--test-concurrency=${concurrency}`,...tests],timeoutMs:focusedTimeout});
 for (const { kind, file, timeoutMs } of dedicated)
  commands.push({ kind, args: [...localTest, '--test-concurrency=1', file], timeoutMs });
 if(plan.groups.includes('install')||plan.groups.includes('integrated')){
  for(const file of ['activation'])commands.push({kind:file,args:['--test','--test-concurrency=1',`tests/installation/${file}.test.mjs`],timeoutMs:150000});
 }
 if(plan.groups.includes('integrated'))for(const file of ['claude-foundation','workflow','integration','terminal'])commands.push({kind:file,args:['--test','--test-concurrency=1',`tests/installation/${file}.test.mjs`],timeoutMs:150000});
 return commands;
}
export function parseGitPaths(bytes){const b=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes);const text=b.toString('utf8');if(!b.equals(Buffer.from(text)))throw Error('Unsupported Git path encoding');return text.split('\0').filter(Boolean).map(relativeFile);}
async function actualChanges(root){
 const options={cwd:root,encoding:'buffer',timeout:10000,maxBuffer:4*1024*1024};
 const tracked=await execute('git',['diff','--no-renames','--name-only','-z','HEAD','--'],options);
 const untracked=await execute('git',['ls-files','--others','--exclude-standard','-z'],options);
 return [...new Set([...parseGitPaths(tracked.stdout),...parseGitPaths(untracked.stdout)])];
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const CRITERIA_FILES=['MISSION.md','PRINCIPLES.md','DESIGN.md','CONTRACTS.md'];
const SHIPPING_ROOTS=['src','runtime','dist','docs'],SHIPPING_FILES=['package.json','package-lock.json',...CRITERIA_FILES,'README.md','THIRD_PARTY_NOTICES.md'];
function shippingInventory(root){
 const result=[];function visit(relative){const file=path.join(root,relative),info=fs.lstatSync(file);if(info.isSymbolicLink())throw Error('Shipping input symlink unsupported');if(info.isDirectory()){result.push([relative,'directory']);for(const name of fs.readdirSync(file).sort())visit(relative+'/'+name);}else if(info.isFile())result.push([relative,'file',digest(fs.readFileSync(file))]);else throw Error('Special shipping input unsupported');}
 for(const relative of [...SHIPPING_ROOTS,...SHIPPING_FILES,...(fs.existsSync(path.join(root,'LICENSE'))?['LICENSE']:[])])visit(relative);return result;
}
export function assertCurrentBundle(root,frozenSourceRoot,receiptFile){
 const fail=()=>{throw Error('STALE_OR_UNBOUND_BUNDLE: rebuild the explicit bundle from these current shipping inputs/dist/package/lock/criteria before fresh activation');};
 if(!frozenSourceRoot||!receiptFile||fs.realpathSync(root)===fs.realpathSync(frozenSourceRoot))fail();
 const current=shippingInventory(root),frozen=shippingInventory(frozenSourceRoot);if(JSON.stringify(current)!==JSON.stringify(frozen))fail();
 const receipt=JSON.parse(fs.readFileSync(receiptFile,'utf8'));if(typeof receipt.destination!=='string'||!path.isAbsolute(receipt.destination)||fs.realpathSync(receipt.destination)!==receipt.destination)fail();
 const manifest=JSON.parse(fs.readFileSync(path.join(receipt.destination,'bundle.json'),'utf8'));if(manifest.payloadId!==receipt.payloadId||!Array.isArray(manifest.assets))fail();
 const assets=new Map();for(const a of manifest.assets){if(!a||typeof a.path!=='string'||assets.has(a.path))fail();assets.set(a.path,a);}
 for(const [relative,kind,sha256]of current){if(relative==='src'||relative.startsWith('src/'))continue;if(kind!=='file')continue;const a=assets.get(relative);if(!a||a.kind!=='file'||a.sha256!==sha256||digest(fs.readFileSync(path.join(receipt.destination,'payload',relative)))!==sha256)fail();}
 const currentPayloadFiles=current.filter(([name,kind])=>kind==='file'&&name!=='src'&&!name.startsWith('src/')).map(([name])=>name).sort();const actualPayloadFiles=manifest.assets.filter(a=>a.kind==='file'&&!a.path.startsWith('node_modules/')).map(a=>a.path).sort();if(JSON.stringify(currentPayloadFiles)!==JSON.stringify(actualPayloadFiles))fail();
 if(manifest.source?.lockSha256!==digest(fs.readFileSync(path.join(root,'package-lock.json'))))fail();
 if(JSON.stringify(Object.keys(manifest.source?.criteria??{}).sort())!==JSON.stringify([...CRITERIA_FILES].sort()))fail();
 for(const name of CRITERIA_FILES)if(manifest.source?.criteria?.[name]!==digest(fs.readFileSync(path.join(root,name))))fail();
 return{scope:'Declared frozen source-root provenance + exact current/bundled emitted shipping bytes; not a release/semantic impact oracle',bundle:receipt.destination,payloadId:manifest.payloadId,shippingInputCount:current.length,shippingInputHash:digest(JSON.stringify(current)),sourceRoot:frozenSourceRoot};
}
export function executable(file){try{fs.accessSync(file,fs.constants.X_OK);return fs.statSync(file).isFile();}catch{return false;}}
function pythonAvailable(env){return(env.PATH??'').split(path.delimiter).some(dir=>dir&&executable(path.join(dir,'python3')));}
// Installed checks mount input snapshots from the owned home. Only the
// integration lane requires that home to be visible to the selected engine.
export async function sharedInstallationParent(plan,env){
 return plan.groups.includes('integrated')?runtimeFixtureRoot(env):undefined;
}
async function main(){
 const args=process.argv.slice(2);let group=null,planOnly=false;
 for(let i=0;i<args.length;i++){if(args[i]==='--plan')planOnly=true;else if(args[i]==='--group'&&args[i+1]&&!group)group=args[++i];else throw Error('Usage: verify-changed [--plan] [--group unit|ui|platform|acceptance|install|localInstalled|sourceNpm|sourceNpmInstalled|conversationStartInstalled|installerHandoffInstalled|bridgeSetup|usabilityJourneys|verificationRuntime]');}
 const root=fs.realpathSync(process.cwd()),plan=group?aliasPlan(group):selectChanged(await actualChanges(root)),missing=missingPrerequisites(plan,process.env),commands=feedbackCommands(plan);
 for(const need of requirements(plan)){
  if(need==='bundle')for(const [name,directory]of[['GITJIG_BUNDLE_RECEIPT',false],['GITJIG_BUNDLE_SOURCE_ROOT',true]]){try{const p=process.env[name];if(!p||fs.realpathSync(p)!==p||!fs.statSync(p)[directory?'isDirectory':'isFile']())missing.push(name+': canonical prerequisite unavailable');}catch{missing.push(name+': prerequisite unavailable');}}
  if(need==='engine'&&!executable('/opt/homebrew/bin/docker'))missing.push('Declared /opt/homebrew/bin/docker executable unavailable before build');
  if(need==='git'&&!executable('/opt/homebrew/bin/git'))missing.push('Declared /opt/homebrew/bin/git fixture prerequisite unavailable');
  if(need==='python'&&!pythonAvailable(process.env))missing.push('python3 PTY prerequisite unavailable');
  if(need==='sandbox'&&!executable('/usr/bin/sandbox-exec'))missing.push('Darwin /usr/bin/sandbox-exec installed terminal fixture unavailable');
 }
 let sharedParent;
 if(path.isAbsolute(process.env.GITJIG_RUNTIME_FIXTURE_ROOT??'')){
  try{sharedParent=await sharedInstallationParent(plan,process.env);}
  catch{missing.push('GITJIG_RUNTIME_FIXTURE_ROOT: expected a canonical owner-private directory (0700) outside the checkout');}
 }
 if(commands.length&&!isCompatibleNode())missing.push(`Node ${requiredNodeRange} required; observed ${process.version}`);
 console.log(JSON.stringify({...plan,commands,missingPrerequisites:missing,execution:planOnly?'PLAN_ONLY':'REQUESTED',noPaidOrActualProviderTests:true},null,2));
 if(missing.length){process.exitCode=2;return;}if(planOnly||!commands.length)return;
 // Never accept a caller's live installed receipt: this lane creates its own clean target.
 const env={...process.env,NODE_OPTIONS:'',NODE_PATH:'',PI_PACKAGE_DIR:''};delete env.NODE_TEST_CONTEXT;
 const temporary=fs.realpathSync(tmpdir());
 if(temporary===root||temporary.startsWith(root+path.sep))throw Error('Developer feedback evidence requires TMPDIR outside the checkout; no build started');
 const evidence=fs.realpathSync(fs.mkdtempSync(path.join(temporary,'gitjig-verify-changed-')));fs.chmodSync(evidence,0o700);
 if(commands.some(c=>c.kind==='activation')){
  env.GITJIG_INSTALL_PARENT=sharedParent??evidence;
  env.GITJIG_INSTALL_RECEIPT=path.join(evidence,'installation.json');
 }
 let fixtureBaseline;
 const hygiene=[];
 const recordHygiene=observation=>{
  hygiene.push(observation);
  fs.writeFileSync(path.join(evidence,'checkout-fixtures.json'),JSON.stringify({
   scope:'Retained direct checkout fixture additions/replacements only; nested mutations and native cleanup are not established',
   observations:hygiene
  },null,2),{mode:0o600});
  return observation;
 };
 try{fixtureBaseline=snapshotCheckoutFixtures(root);}
 catch(error){
  recordHygiene({kind:'before-build',outcome:'UNAVAILABLE',message:error.message});
  throw Error(`Checkout fixture observation unavailable; retained ${evidence}; no build started`,{cause:error});
 }
 const observeFixtures=kind=>{
  let observation;
  try{observation={kind,...compareCheckoutFixtures(fixtureBaseline,snapshotCheckoutFixtures(root))};}
  catch(error){observation={kind,outcome:'UNAVAILABLE',message:error.message};}
  return recordHygiene(observation);
 };
 const results = [];
 let testDeadline;
 // Dedicated checks pause the running budget below. Count them only in the reported total.
 const testBudgetMs = testCommandBudgetMs(commands.filter(c => !dedicatedFeedback.some(d => d.kind === c.kind)));
 for (const command of commands) {
  const started = Date.now(), isBuild = command.kind === 'build', dedicated = dedicatedFeedback.some(({ kind }) => kind === command.kind);
  let executed = false;
  try {
   const remaining = testDeadline === undefined ? 0 : testDeadline - started;
   if (!isBuild && !dedicated && remaining <= 0)
    throw Error('Declared feedback budget exhausted; no retry');
   const timeout = isBuild || dedicated ? command.timeoutMs : Math.min(command.timeoutMs, remaining);
   const result = await execute(process.execPath, command.args, {
    cwd: root, env, timeout, maxBuffer: 8 * 1024 * 1024, killSignal: 'SIGTERM',
   });
   executed = true;
   fs.writeFileSync(path.join(evidence, command.kind + '.log'), result.stdout + result.stderr, {flag:'wx', mode:0o600});
   const ended = Date.now();
   results.push({kind:command.kind, exitCode:0, elapsedMs:ended-started});
   if (isBuild) {
    testDeadline = ended + testBudgetMs;
    if (commands.some(c => c.kind === 'activation')) {
     const verified = assertCurrentBundle(root, env.GITJIG_BUNDLE_SOURCE_ROOT, env.GITJIG_BUNDLE_RECEIPT);
     fs.writeFileSync(path.join(evidence, 'current-bundle-binding.json'), JSON.stringify(verified,null,2), {flag:'wx',mode:0o600});
    }
   } else if (dedicated) {
    testDeadline += ended - started;
   }
   if (result.stdout) process.stdout.write(result.stdout);
   if (result.stderr) process.stderr.write(result.stderr);
  }
  catch(error){if(!executed)fs.writeFileSync(path.join(evidence,command.kind+'.log'),String(error.stdout??'')+String(error.stderr??''),{flag:'wx',mode:0o600});results.push({kind:executed?'postcondition:'+command.kind:command.kind,exitCode:error.code??null,signal:error.signal??null,killed:Boolean(error.killed),elapsedMs:Date.now()-started,cleanup:'UNKNOWN on failure; inspect exact retained test scopes before further execution'});if(evidence)fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify(results,null,2),{flag:'wx',mode:0o600});const observation=observeFixtures(command.kind);throw Error(`Feedback stopped at ${command.kind}; retained ${evidence}; no automatic retry; child/native cleanup UNKNOWN on failure; checkout hygiene ${observation.outcome}`,{cause:error});}
  const observation=observeFixtures(command.kind);
  if(observation.outcome!=='CLEAN'){
   fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify(results,null,2),{mode:0o600});
   throw Error(`Feedback checkout hygiene ${observation.outcome} after ${command.kind}; retained ${evidence}; inspect checkout-fixtures.json; no fixture was removed`);
  }
 }
 if(evidence)fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify(results,null,2),{flag:'wx',mode:0o600});
 console.log(JSON.stringify({feedback:'SELECTED_COMMANDS_COMPLETED',results,retained:evidence??null,releaseOrProductMaturity:false}));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main().catch(error=>{console.error(error.message);process.exitCode=2;});
