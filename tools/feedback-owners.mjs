import { installedSourceDigests } from '../tests/installation/normal-installed-sources.mjs';
import { GROUPS, localCliTests, localControllerTests } from './feedback-groups.mjs';

const sharedFiles = new Set([
    'tests/workflow/current-verification-fixture.mjs', 'tests/controller/effect-fixture.mjs',
    'tests/pi/provider-wire-fixture.mjs', 'tools/build.mjs', 'tsconfig.qualification.json',
    'src/platform/qualification-types.ts', 'src/app/runtime-requirements.js', 'src/app/startup.ts', 'package.json', 'package-lock.json',
    'LICENSE', 'tsconfig.json', 'MISSION.md', 'PRINCIPLES.md', 'DESIGN.md', 'CONTRACTS.md',
    'src/controller/controller.ts', 'src/controller/change-core.ts', 'src/controller/check-receipts.ts',
    'src/controller/role-material-receipts.ts', 'src/controller/role-material-harvest.ts',
    'src/controller/criteria.ts', 'src/controller/types.ts', 'src/pi/index.ts',
]);
const sharedRoots = ['src/shared/', 'qualification/', 'vendor/', 'third_party/'];

export function isSharedInput(file) {
    return sharedFiles.has(file) || sharedRoots.some(root => file.startsWith(root));
}

const scopeFeedback = [
    'sdk', 'runtime', 'scopeAbsence', 'scopeRemoval', 'scopeRemovalInstalled', 'shellObservationRuntime',
];

const repositoryCommandFeedback = [
    'integrationStatusInstalled', 'integrationPresentation', 'mergeTargetEntry', 'integrationOwnerRecovery',
    'ui', 'unit', 'integration', 'integrationStart', 'integrationDelegation', 'integrationTargets',
    'integrationHostedTargets', 'integrationRead', 'integrationSend', 'integrationPreparation',
    'hostedRegistrationCleanup', 'integrationInitialization', 'usabilityJourneys',
];
const integrationTerminals = [
    'integrationOwnerRecovery', 'integrationStart', 'integrationTargets', 'integrationRead',
    'integrationSend', 'integrationPreparation', 'integrationHostedTargets',
];
const integrationStartFeedback = ['integrationStart', 'integrationInitialization', 'usabilityJourneys'];
const integrationDelegationFeedback = [
    'ordinaryRecoveryInstalled', 'integrationLineageRenewal', 'integrationOwnerRecovery',
    'integrationDelegation', 'managedAgentRecoveryInstalled',
];
const nativeIntegrationTerminals = [
    ...integrationTerminals, 'integrationInitialization', 'integrationHostedInitialization', 'mergeTargetEntry',
];
const receiverFixtureFeedback = [
    ...nativeIntegrationTerminals, 'integrationAlias', 'integrationDelegation', 'hostedRegistrationCleanup',
    'usabilityJourneys', 'ui',
];
const isolatedCaseFeedback = [
    'unit', 'assignmentRecovery', 'contextAssignmentRecovery', 'goalOwnerEntry', 'lifecycleConvergence',
    'integrationLineageRenewal', 'integrationSend', 'ordinaryAdmissionRecovery', 'verificationRuntime', 'mergeCore',
];
const repositoryJourneyFeedback = ['repositoryGovernanceInstalled', 'repositoryLocalInstalled'];
const installedTerminalFeedback = [
    'ordinaryRecoveryInstalled', 'hostedReceiverInstalled', 'integrationInstalled', 'publicationInstalled',
    'contributionInstalled', ...repositoryJourneyFeedback, 'localInstalled', 'contextRefusalInstalled',
    'sourceDiscoveryInstalled', 'integrationStatusInstalled', 'runtimePreparation', 'unit',
];
const developmentAllowanceFeedback = ['developmentAllowanceCore', 'developmentAllowanceConsumers', 'unit'];
const relocationFeedback = ['fixtureRelocation', 'install'];
// Every group that uses the frozen managed bundle shares its setup and inventory checks.
const managedBundleGroups = Object.keys(GROUPS).filter(name => GROUPS[name].requires.includes('managedBundle'));
const localCommandFeedback = ['localResultRuntime', 'localInstalled'];
const mergeFeedback = ['mergeTargetEntry', 'mergeCore', 'mergeWorkflow', 'mergeInstalled'];
const integrationGrantFeedback = [
    'ordinaryRecoveryInstalled', 'integrationLineageRenewal', 'integrationOwnerRecovery',
    'integrationDelegation', 'integrationStart', 'integrationPreparation', 'integrationSend',
    'managedAgentRecoveryInstalled',
];

// The first matching prefix wins. Keep narrower exceptions before their parent directories.
// Multiple rules with the same id let one owner select different checks for different inputs.
const owners = [
    {
        id: 'controller',
        prefixes: ['src/controller/integration-registration-input.ts'],
        groups: ['unit', 'integrationTargets', 'integrationHostedTargets', 'hostedRegistrationCleanup'],
    },
    {
        id: 'ui',
        prefixes: ['src/cli/target-profile.ts'],
        groups: ['ui', 'unit', 'integrationTargets', 'hostedRegistrationCleanup'],
    },
    {
        id: 'git',
        prefixes: ['src/effects/publication-path.ts'],
        groups: ['git', 'platform', 'integrationTargets', 'integrationHostedTargets', 'hostedRegistrationCleanup'],
    },
    {
        id: 'controller',
        prefixes: [
            'tests/controller/managed-model-choice-worker.mjs', 'tests/controller/ordinary-effect-native-worker.mjs',
            'tests/controller/ordinary-reentry-native-worker.mjs',
        ],
        groups: ['unit', 'nativeRecovery'],
    },
    {
        id: 'interrupted-native-preview',
        prefixes: ['src/controller/interrupted-native-preview.ts'],
        groups: ['unit', 'ordinaryAdmissionRecovery'],
    },
    {
        id: 'check-amendment-fixture',
        prefixes: ['tests/controller/check-amendment-fixture.mjs'],
        groups: ['unit', 'changeRuntime', 'verificationRuntime', 'integrated'],
    },
    {
        id: 'isolated-cases',
        prefixes: ['tests/helpers/isolated-cases.mjs'],
        groups: isolatedCaseFeedback,
    },
    {
        id: 'controller',
        prefixes: ['tests/controller/bounded-checkpoint-fixture.mjs', 'tests/controller/protection-case.mjs'],
        groups: ['unit', 'changeRuntime'],
    },
    {
        id: 'controller',
        prefixes: ['tests/controller/source-continuation-'],
        groups: ['unit', 'continuationRuntime'],
    },
    {
        id: 'controller',
        prefixes: ['tests/controller/normal-landing-crash-fixture.mjs'],
        groups: ['unit', 'hostedRuntime'],
    },
    {
        id: 'controller',
        prefixes: [
            'tests/controller/native-crash-child.mjs', 'src/controller/manual-input.ts',
            'tests/controller/manual-action-fixture.mjs', 'tests/controller/shell-loss-child.mjs',
        ],
        groups: ['unit', 'interactionRuntime'],
    },
    { id: 'ui', prefixes: ['tests/helpers/fixture-group.mjs'], groups: ['ui'] },
    {
        id: 'controller',
        prefixes: [
            'tests/controller/local-integration-fixture.mjs', 'tests/controller/local-integration-case.mjs',
        ],
        groups: ['unit', 'localIntegrationRuntime'],
    },
    { id: 'controller', prefixes: ['tests/helpers/local-git.mjs'], groups: ['unit', 'localIntegrationRuntime', 'localGit'] },
    {
        id: 'controller',
        prefixes: ['tests/controller/assignment-steps-fixture.mjs'],
        groups: ['unit', 'localIntegrationRuntime', 'publicationRuntime'],
    },
    {
        id: 'controller-publication',
        prefixes: [
            'src/controller/publication.ts', 'src/controller/publication-payload.ts', 'src/controller/publication-wait.ts',
            'tests/controller/publication-fixture.mjs', 'tests/controller/publication-judgment-crash-child.mjs',
            'tests/controller/publication-recovery-fixture.mjs', 'tests/controller/publication-runtime-fixture.mjs',
        ],
        groups: ['unit', 'publication', 'platform', 'publicationRuntime'],
    },
    {
        id: 'controller',
        prefixes: [
            'tests/controller/hosted-runtime-fixture.mjs', 'tests/controller/hosted-owner-child.mjs',
            'tests/controller/hosted-core-fixture.mjs',
        ],
        groups: ['unit', 'hostedRuntime'],
    },
    {
        id: 'controller',
        prefixes: [
            'tests/controller/continuation-repair-fixture.mjs', 'tests/controller/dirty-reprepare-case.mjs',
            'tests/controller/created-acceptance-fixture.mjs',
        ],
        groups: ['unit', 'receiverDelivery'],
    },
    {
        id: 'execution',
        prefixes: ['tests/runtime/startup-route-worker.mjs'],
        groups: ['sdk', 'runtime', 'runtimeIsolation'],
    },
    {
        id: 'development-allowance-core',
        prefixes: [
            'src/controller/development-allowance.ts', 'tests/controller/development-allowance.test.mjs',
            'src/workflow/historical-baseline.ts', 'tests/controller/historical-baseline-refresh.test.mjs',
            'tests/workflow/historical-baseline-profile.test.mjs', 'tests/workflow/criteria-delivery-alias.test.mjs',
        ],
        groups: developmentAllowanceFeedback,
    },
    {
        id: 'controller',
        prefixes: ['tests/controller/historical-baseline-read-boundary.test.mjs'],
        groups: developmentAllowanceFeedback,
    },
    {
        id: 'management-cli',
        prefixes: ['tests/cli/management-cli.mjs'],
        groups: ['unit', 'ui', 'developmentAllowanceConsumers', 'sourcePackageInstalled'],
    },
    {
        id: 'development-allowance-consumers',
        prefixes: [
            'src/ui/development-allowance.ts', 'tests/cli/development-allowance',
            'tests/ui/development-allowance',
        ],
        groups: ['developmentAllowanceConsumers'],
    },
    {
        id: 'novice-delivery',
        prefixes: [
            'tests/ui/source-save-discovery-pty.test.mjs', 'tests/helpers/controlled-copy-readiness.mjs',
            'tests/ui/copy-readiness-preload.mjs', 'src/controller/folder-copy-compatibility.ts',
            'tests/ui/folder-copy-compatibility.test.mjs', 'tests/controller/nested-ordinary-failure',
            'tests/ui/nested-ordinary-failure', 'tests/pi/assigned-report-wire.test.mjs',
            'src/controller/reviewed-folder-copy.ts', 'src/ui/reviewed-folder-copy.ts', 'src/ui/copied-project.ts',
            'tests/controller/reviewed-folder-copy', 'tests/ui/reviewed-folder-copy',
            'tests/ui/project-create.test.mjs', 'tests/controller/ordinary-timeout-wait.test.mjs',
            'tests/controller/manual-response-policy.test.mjs', 'tests/pi/manual-history.test.mjs',
        ],
        groups: ['noviceDelivery'],
    },
    {
        id: 'source-npm-shell',
        prefixes: ['install.sh'],
        groups: ['ui', 'runtimePreparation', 'sourceNpm', 'installerHandoffInstalled'],
    },
    {
        id: 'forward-no-launch-tests',
        prefixes: [
            'tests/effects/native-forward-no-launch.test.mjs', 'tests/controller/integration-no-launch.test.mjs',
            'tests/controller/integration-no-launch-worker.mjs', 'tests/ui/integration-no-launch-pty.test.mjs',
        ],
        groups: ['integrationSend'],
    },
    {
        id: 'forward-no-launch-fault',
        prefixes: ['tests/helpers/forward-no-launch-fault.mjs'],
        groups: ['integrationSend', 'managedFirstWorkInstalled'],
    },
    {
        id: 'managed-no-launch-installed',
        prefixes: ['tests/installation/managed-no-launch.mjs'],
        groups: ['managedFirstWorkInstalled', 'integrationInstalled'],
    },
    { id: 'source-npm-entry', prefixes: ['src/cli/entry.ts'], groups: ['ui', 'unit', 'sourceNpm'] },
    {
        id: 'installed-first-conversation',
        prefixes: ['tests/installation/conversation-start'],
        groups: ['conversationStartInstalled'],
    },
    { id: 'source-npm-installed', prefixes: ['tests/installation/source-update'], groups: ['sourceNpmInstalled'] },
    {
        id: 'installer-first-conversation',
        prefixes: ['tests/installation/installer-first-conversation'],
        groups: ['installerHandoffInstalled'],
    },
    { id: 'source-installer-handoff', prefixes: ['install.mjs'], groups: ['sourceNpm', 'installerHandoffInstalled'] },
    {
        id: 'runtime-installer-handoff',
        prefixes: ['runtime/setup.mjs'],
        groups: ['ui', 'runtimePreparation', 'installerHandoffInstalled'],
    },
    {
        id: 'source-npm',
        prefixes: [
            'src/installation/npm-activation.ts', 'src/cli/source-entry.ts', 'tests/installation/npm-activation',
            'tests/cli/source-entry-pin',
        ],
        groups: ['sourceNpm'],
    },
    {
        id: 'source-owner-proposal',
        prefixes: ['src/controller/source-snapshot-proposals.ts'],
        groups: [
            'sourceSaveInstalled', 'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime',
            'sourceSaveUiRuntime', 'sourceProfileRuntime', 'sourceOwnerLifecycleRuntime', 'sourceReadRuntime',
            'sourceReadAdverseRuntime', 'sourceInitializedNative', 'sourceProposalMetadata', 'sourceProposalRuntime',
            'sourceDispatchRuntime', 'sourceDispatchRaceRuntime', 'sourcePreviewNative', 'sourceSnapshotNative',
            'sourceOwnerMetadata',
        ],
    },
    {
        id: 'source-owner-transmission',
        prefixes: ['src/controller/integration-transmission.ts'],
        groups: [
            'integrationOwnerRecovery', 'integrationAlias', 'integrationStart', 'integrationSend',
            'sourceOwnerMetadata', 'sourceProposalRuntime',
        ],
    },
    {
        id: 'source-owner-targets',
        prefixes: ['src/controller/integration-targets.ts'],
        groups: [
            'ordinaryRecoveryInstalled', 'integrationLineageRenewal', 'integrationOwnerRecovery', 'integrationAlias',
            'integrationStart', 'integrationTargets', 'integrationDelegation', 'managedAgentRecoveryInstalled',
            'sourceOwnerMetadata', 'sourceProposalRuntime',
        ],
    },
    {
        id: 'source-owner-registry',
        prefixes: ['src/controller/integration-registry.ts'],
        groups: [
            'integrationOwnerRecovery', 'integrationAlias', 'integrationStart', 'integration', 'integrationRead',
            'integrationSend', 'integrationPreparation', 'sourceOwnerMetadata', 'sourceProposalRuntime',
        ],
    },
    {
        id: 'source-owner-records',
        prefixes: [
            'src/controller/source-snapshot-actions.ts', 'src/controller/source-snapshot-records.ts',
            'src/controller/source-snapshot-read-records.ts', 'src/controller/source-snapshot-execution.ts',
        ],
        groups: [
            'sourceSaveInstalled', 'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime',
            'sourceSaveUiRuntime', 'sourceProfileRuntime', 'sourceOwnerLifecycleRuntime', 'sourceReadRuntime',
            'sourceReadAdverseRuntime', 'sourceOwnerMetadata', 'sourceProposalRuntime', 'sourceDispatchRuntime',
            'sourceDispatchRaceRuntime',
        ],
    },
    {
        id: 'source-dispatch-race-runtime',
        prefixes: ['tests/controller/source-snapshot-dispatch-race-runtime.test.mjs'],
        groups: ['sourceDispatchRaceRuntime'],
    },
    {
        id: 'source-read-runtime',
        prefixes: ['tests/controller/source-snapshot-reconciliation-runtime.test.mjs'],
        groups: ['sourceReadRuntime'],
    },
    {
        id: 'source-read-adverse-runtime',
        prefixes: ['tests/controller/source-snapshot-reconciliation-adverse-runtime.test.mjs'],
        groups: ['sourceReadAdverseRuntime'],
    },
    {
        id: 'offline-source-install-fixture',
        prefixes: ['tests/installation/offline-source-fixture.mjs', 'tests/installation/source-timeouts.mjs'],
        groups: [
            'contextRefusalInstalled', 'sourceDiscoveryInstalled', 'sourceSaveInstalled', 'integrationStatusInstalled',
            'conversationStartInstalled', 'installerHandoffInstalled', 'sourceNpmInstalled',
            'operationalLimitsInstalled', 'hostedReceiverInstalled', 'localEvidenceRuntime', 'localInstalled',
            'ordinaryRecoveryInstalled', 'repositoryLocalInstalled', 'repositoryGovernanceInstalled',
            'integrationInstalled', 'publicationInstalled', 'contributionInstalled', 'sourcePackageInstalled', 'runtimePreparation', 'unit',
        ],
    },
    {
        id: 'source-save-installed',
        prefixes: [
            'tests/installation/source-save.test.mjs', 'tests/installation/source-save-driver.mjs',
            'tests/installation/source-save-guard.mjs',
        ],
        groups: ['sourceSaveInstalled'],
    },
    {
        id: 'pty-receipts',
        prefixes: ['tests/cli/pty-action-times.test.mjs', 'tests/cli/pty-no-force.test.mjs'],
        groups: ['ptyReceipts'],
    },
    {
        id: 'guarded-process-method',
        prefixes: ['tests/cli/guarded-process-method.mjs'],
        groups: [
            'contextRefusalInstalled', 'sourceSaveInstalled', 'sourceSaveTerminalRuntime',
            'sourceSaveAdverseTerminalRuntime', 'sourceSaveUi', 'sourceDiscoveryInstalled',
        ],
    },
    {
        id: 'guarded-process-method-tests',
        prefixes: ['tests/cli/guarded-process-method.test.mjs'],
        groups: ['sourceSaveUi'],
    },
    {
        id: 'source-save-installed-controls',
        prefixes: [
            'tests/controller/source-snapshot-terminal-case.mjs', 'tests/controller/source-save-terminal-observer.mjs',
            'tests/ui/source-save-no-provider.mjs',
        ],
        groups: ['sourceSaveInstalled', 'sourceSaveTerminalRuntime', 'sourceSaveAdverseTerminalRuntime'],
    },
    {
        id: 'source-save-ui',
        prefixes: ['src/ui/source-save.ts', 'src/ui/source-save-commands.ts'],
        groups: [
            'noviceDelivery', 'sourceSaveInstalled', 'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime',
            'sourceSaveUi', 'sourceSaveUiRuntime',
        ],
    },
    {
        id: 'source-save-ui-tests',
        prefixes: ['tests/ui/source-save.test.mjs', 'tests/ui/source-save-commands.test.mjs'],
        groups: ['sourceSaveUi'],
    },
    {
        id: 'source-save-adverse-terminal-runtime',
        prefixes: [
            'tests/controller/source-snapshot-terminal-adverse-runtime.test.mjs', 'tests/ui/source-save-drop-reply.mjs',
        ],
        groups: ['sourceSaveAdverseTerminalRuntime'],
    },
    {
        id: 'source-save-terminal-runtime',
        prefixes: ['tests/controller/source-snapshot-terminal-runtime.test.mjs'],
        groups: ['sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime'],
    },
    {
        id: 'source-save-ui-runtime',
        prefixes: [
            'tests/controller/source-snapshot-ui-case.mjs', 'tests/controller/source-snapshot-ui-runtime.test.mjs',
        ],
        groups: ['sourceSaveUiRuntime'],
    },
    {
        id: 'source-native-profile',
        prefixes: ['src/controller/source-native-profile.ts'],
        groups: ['sourceProposalMetadata', 'sourceProfileRuntime'],
    },
    {
        id: 'source-profile-runtime',
        prefixes: [
            'tests/controller/source-snapshot-profile-runtime.test.mjs',
            'tests/controller/source-snapshot-profile-case.mjs',
        ],
        groups: ['sourceProfileRuntime'],
    },
    {
        id: 'source-owner-lifecycle-runtime',
        prefixes: ['tests/controller/source-snapshot-owner-lifecycle-runtime.test.mjs'],
        groups: ['sourceOwnerLifecycleRuntime'],
    },
    {
        id: 'source-dispatch-runtime',
        prefixes: ['tests/controller/source-snapshot-dispatch-runtime.test.mjs'],
        groups: ['sourceDispatchRuntime'],
    },
    {
        id: 'source-runtime-cases',
        prefixes: ['tests/controller/source-snapshot-runtime-cases.mjs'],
        groups: [
            'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime', 'sourceSaveUiRuntime',
            'sourceProfileRuntime', 'sourceOwnerLifecycleRuntime', 'sourceReadRuntime', 'sourceReadAdverseRuntime',
            'sourceProposalRuntime', 'sourceDispatchRuntime', 'sourceDispatchRaceRuntime',
        ],
    },
    {
        id: 'source-capacity',
        prefixes: ['src/controller/capacity.ts'],
        groups: [
            'sourceSaveInstalled', 'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime',
            'sourceSaveUiRuntime', 'sourceProfileRuntime', 'sourceOwnerLifecycleRuntime', 'sourceReadRuntime',
            'sourceReadAdverseRuntime', 'sourceOwnerMetadata', 'sourceProposalRuntime', 'sourceDispatchRuntime',
            'sourceDispatchRaceRuntime', 'unit', 'integration', 'integrationRead', 'publication',
        ],
    },
    {
        id: 'source-owner-record-tests',
        prefixes: ['tests/controller/source-snapshot-actions.test.mjs'],
        groups: ['sourceOwnerMetadata'],
    },
    {
        id: 'source-initialized-native',
        prefixes: ['tests/effects/native-initialized-resume.test.mjs'],
        groups: ['sourceInitializedNative'],
    },
    {
        id: 'source-initialized-proof',
        prefixes: ['src/effects/native-initialized.ts'],
        groups: [
            'sourceSaveInstalled', 'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime',
            'sourceSaveUiRuntime', 'sourceProfileRuntime', 'sourceOwnerLifecycleRuntime', 'sourceReadRuntime',
            'sourceReadAdverseRuntime', 'sourceInitializedNative', 'sourcePreviewNative', 'sourceSnapshotNative',
            'sourceProposalMetadata', 'sourceProposalRuntime', 'sourceDispatchRuntime', 'sourceDispatchRaceRuntime',
        ],
    },
    {
        id: 'source-legacy-custody-runtime',
        prefixes: ['tests/controller/source-snapshot-legacy-custody-fixture.mjs'],
        groups: ['sourceProposalRuntime'],
    },
    {
        id: 'cli-options',
        prefixes: ['src/cli/arguments.ts'],
        groups: ['developmentAllowanceConsumers', 'cliOptions'],
    },
    {
        id: 'cli-options',
        prefixes: ['tests/cli/command-options.test.mjs'],
        groups: ['cliOptions'],
    },
    {
        id: 'goal-handoff',
        prefixes: [
            'tests/cli/goal-handoff-', 'src/controller/goal-landing.ts', 'src/controller/change-wait-history.ts',
            'src/controller/goal-grants.ts',
        ],
        groups: ['cliChangesRuntime'],
    },
    {
        id: 'confirmed-handoff-history',
        prefixes: ['src/controller/merge-owner-history.ts'],
        groups: [...mergeFeedback, 'cliChangesRuntime'],
    },
    {
        id: 'ui',
        prefixes: [
            'tests/cli/change-replan.test.mjs', 'tests/cli/local-inspect-runtime.test.mjs',
            'tests/cli/normal-hosted-integration.test.mjs', 'tests/cli/normal-hosted-model.mjs',
        ],
        groups: ['ui', 'unit', 'cliChangesRuntime'],
    },
    {
        id: 'ui',
        prefixes: [
            'src/ui/configuration-commands.ts', 'tests/cli/configuration-ui-pty.test.mjs',
            'tests/cli/account-ui-pty.test.mjs', 'tests/cli/managed-ui-pty.test.mjs',
            'tests/cli/managed-ui-pty.py', 'tests/cli/managed-ui-pty.mjs', 'tests/cli/managed-ui-wire.mjs',
        ],
        groups: ['ui', 'unit', 'cliSettings'],
    },
    {
        id: 'cli-runtime',
        prefixes: ['tests/cli/entry.test.mjs'],
        groups: ['ui', 'unit', 'cliEntryRuntime'],
    },
    {
        id: 'cli-fixture',
        prefixes: ['tests/cli/entry-fixture.mjs', 'tests/cli/no-sdk-loader.mjs'],
        groups: ['ui', 'unit', 'cliOptions', 'cliEntryRuntime'],
    },
    {
        id: 'source-proposal-startup',
        prefixes: ['src/cli/main.ts', 'src/cli/command-options.ts', 'src/cli/command-status.ts'],
        groups: [
            'ui', 'unit', 'localGit', 'localInstalled', 'sourceProposalMetadata', 'sourceProposalRuntime',
            'developmentAllowanceConsumers', 'cliOptions', 'cliEntryRuntime', 'cliSettings', 'cliChangesRuntime',
        ],
    },
    {
        id: 'source-proposal-runtime',
        prefixes: ['tests/controller/source-snapshot-proposals-runtime.test.mjs'],
        groups: ['sourceProposalRuntime'],
    },
    {
        id: 'source-shared-runtime-worker',
        prefixes: ['tests/controller/source-snapshot-proposals-runtime-worker.mjs'],
        groups: [
            'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime', 'sourceSaveUiRuntime',
            'sourceProfileRuntime', 'sourceOwnerLifecycleRuntime', 'sourceReadRuntime', 'sourceReadAdverseRuntime',
            'sourceProposalRuntime', 'sourceDispatchRuntime', 'sourceDispatchRaceRuntime',
        ],
    },
    {
        id: 'source-proposal-metadata',
        prefixes: [
            'tests/controller/source-snapshot-proposals.test.mjs', 'tests/controller/source-git-route.test.mjs',
        ],
        groups: ['sourceProposalMetadata'],
    },
    {
        id: 'source-proposal-core',
        prefixes: ['src/controller/source-proposal-artifact.ts'],
        groups: [
            'sourceSaveInstalled', 'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime',
            'sourceSaveUiRuntime', 'sourceProfileRuntime', 'sourceOwnerLifecycleRuntime', 'sourceReadRuntime',
            'sourceReadAdverseRuntime', 'sourceInitializedNative', 'sourceProposalMetadata', 'sourceProposalRuntime',
            'sourceDispatchRuntime', 'sourceDispatchRaceRuntime', 'sourcePreviewNative', 'sourceSnapshotNative',
        ],
    },
    {
        id: 'source-publication-reader',
        prefixes: ['src/controller/source-publication-reader.ts'],
        groups: ['sourceProposalMetadata', 'sourceProposalRuntime'],
    },
    {
        id: 'source-publication-reader-tests',
        prefixes: ['tests/controller/source-publication-reader.test.mjs'],
        groups: ['sourceProposalMetadata'],
    },
    {
        id: 'source-snapshot-implementation',
        prefixes: ['src/effects/source-snapshot-projection.ts'],
        groups: ['unit', 'sourceSnapshotNative'],
    },
    { id: 'source-snapshot-pure', prefixes: ['tests/effects/source-snapshot-projection.test.mjs'], groups: ['unit'] },
    {
        id: 'source-snapshot-native',
        prefixes: ['tests/effects/native-source-snapshot.test.mjs'],
        groups: ['sourceSnapshotNative'],
    },
    {
        id: 'source-snapshot-facade',
        prefixes: ['src/controller/source-branch-preview-runtime.ts'],
        groups: [
            'sourceInitializedNative', 'sourceProposalMetadata', 'sourceProposalRuntime', 'sourcePreviewNative',
            'sourceSnapshotNative',
        ],
    },
    {
        id: 'source-snapshot-facade-tests',
        prefixes: ['tests/controller/source-branch-preview-runtime'],
        groups: ['sourcePreviewNative', 'sourceSnapshotNative'],
    },
    {
        id: 'source-save-factual',
        prefixes: [
            'src/controller/source-save-basis.ts', 'tests/controller/source-save-input.test.mjs',
            'tests/controller/source-save-basis.test.mjs',
        ],
        groups: ['unit'],
    },
    {
        id: 'source-preview-writer',
        prefixes: ['src/controller/ownership.ts', 'src/controller/source-preview-writer.ts'],
        groups: ['sourcePreviewNative', 'unit'],
    },
    {
        id: 'source-preview-metadata',
        prefixes: ['tests/controller/owner-lease.test.mjs', 'tests/controller/source-preview-writer.test.mjs'],
        groups: ['unit'],
    },
    {
        id: 'native-supervisor',
        prefixes: [
            'tests/cli/terminal-hangup.test.mjs', 'tests/installation/supervisor-signals.test.mjs',
            'tests/effects/git-process-child-probe', 'tests/effects/git-process-child-input.test.mjs',
        ],
        groups: ['nativeSupervisor'],
    },
    {
        id: 'source-preview-native',
        prefixes: ['tests/effects/native-factory-boundary.test.mjs', 'tests/effects/native-source-basis.test.mjs'],
        groups: ['sourcePreviewNative'],
    },
    {
        id: 'source-preview-catalogue',
        prefixes: ['src/controller/store.ts', 'src/controller/source-branch-previews.ts'],
        groups: ['sourcePreviewNative', 'unit'],
    },
    {
        id: 'source-branch-policy',
        prefixes: ['src/effects/source-policy.ts'],
        groups: [
            'sourceSaveInstalled', 'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime',
            'sourceSaveUiRuntime', 'sourceProfileRuntime', 'sourceOwnerLifecycleRuntime', 'sourceReadRuntime',
            'sourceReadAdverseRuntime', 'sourceInitializedNative', 'sourceProposalMetadata', 'sourceProposalRuntime',
            'sourceBranchNative', 'sourcePreviewNative', 'sourceSnapshotNative', 'git',
        ],
    },
    {
        id: 'local-branch-handoff',
        prefixes: ['tests/effects/local-branch-handoff.mjs'],
        groups: ['git', 'sourceBranchNative'],
    },
    {
        id: 'source-branch-native',
        prefixes: ['tests/effects/native-source-branch.test.mjs'],
        groups: ['sourceBranchNative', 'sourcePreviewNative', 'sourceSnapshotNative'],
    },
    {
        id: 'source-effect-types',
        prefixes: ['src/effects/types.ts'],
        groups: [
            'sourceInitializedNative', 'sourceProposalMetadata', 'sourceProposalRuntime', 'nativeSupervisor', 'git',
            'sourceBranchNative', 'sourcePreviewNative', 'sourceSnapshotNative', 'platform',
        ],
    },
    {
        id: 'native-git-process',
        prefixes: ['src/effects/git-process-child.ts'],
        groups: [
            'nativeSupervisor', 'git', 'sourceBranchNative', 'sourcePreviewNative', 'sourceSnapshotNative', 'platform',
        ],
    },
    {
        id: 'native-identity',
        prefixes: ['src/controller/native-identity.ts'],
        groups: ['lifecycleConvergence', 'ownerAssignmentCancellation'],
    },
    {
        id: 'shared-assignment-fixture',
        prefixes: ['tests/controller/structured-assignment-fixture.mjs'],
        groups: ['lifecycleConvergence', 'assignmentRecovery', 'unit', 'assignmentResultMetadata'],
    },
    {
        id: 'ordinal-history-fixture',
        prefixes: ['tests/controller/recorded-delegated-results-fixture.mjs'],
        groups: ['unit', 'assignmentRecovery'],
    },
    {
        id: 'save-discovery-fixture',
        prefixes: ['tests/controller/change-registry-fixture.mjs'],
        groups: ['unit', 'noviceDelivery'],
    },
    {
        id: 'assignment-owner-inputs',
        prefixes: ['src/controller/assignment-owner-inputs.ts', 'src/controller/wait-direction.ts'],
        groups: ['unit', 'assignmentRecovery'],
    },
    {
        id: 'consumed-wait',
        prefixes: ['src/controller/consumed-wait.ts'],
        groups: ['lifecycleConvergence', 'assignmentRecovery'],
    },
    {
        id: 'lifecycle-convergence',
        prefixes: [
            'src/controller/terminal-role-input.ts', 'tests/controller/terminal-role-input.test.mjs',
            'src/controller/effect-assignment-provenance.ts',
            'src/controller/effect-assignment-cancellation.ts', 'src/controller/effect-assignment-settlement.ts',
            'src/controller/assignment-result-reconciliation.ts', 'tests/controller/structured-assignment-',
            'tests/controller/assignment-result-reconciliation', 'tests/controller/effect-assignment-cancellation',
            'tests/controller/effect-restart-settlement', 'tests/controller/consumed-wait-',
            'tests/controller/merge-cancellation-reopen', 'tests/ui/ordinary-task-cancellation',
        ],
        groups: ['lifecycleConvergence'],
    },
    {
        id: 'assigned-task-provenance',
        prefixes: [
            'src/controller/assigned-work-provenance.ts', 'tests/controller/assignment-envelope.test.mjs',
            'tests/controller/legacy-assignment-outcome-fixture.mjs',
        ],
        groups: ['ownerAssignmentCancellation', 'lifecycleConvergence', 'sdk'],
    },
    {
        id: 'owner-assignment-cancellation',
        prefixes: [
            'src/controller/owner-assignment-cancellation.ts', 'tests/controller/owner-assignment-cancellation',
            'tests/ui/project-dependency-pty.test.mjs',
        ],
        groups: ['ownerAssignmentCancellation'],
    },
    {
        id: 'repository-local-installed',
        prefixes: ['tests/installation/repository-local.test.mjs'],
        groups: ['repositoryLocalInstalled'],
    },
    {
        id: 'repository-journey-fixture',
        prefixes: ['tests/installation/repository-journey.mjs'],
        groups: repositoryJourneyFeedback,
    },
    {
        id: 'goal-coordination',
        prefixes: ['src/controller/goals.ts', 'src/controller/goal-definition.ts'],
        groups: ['sdk', 'unit', 'goalOwnerEntry'],
    },
    {
        id: 'goal-owner-entry',
        prefixes: ['tests/controller/goal-owner-entry', 'tests/ui/goal-pty', 'tests/ui/goal-child.mjs'],
        groups: ['unit', 'goalOwnerEntry'],
    },
    {
        id: 'goal-answer-continuation',
        prefixes: ['tests/ui/goal-answer-continuation.test.mjs'],
        groups: ['usabilityJourneys'],
    },
    {
        id: 'goal-answer-installed',
        prefixes: ['tests/installation/goal-owner-input.test.mjs'],
        groups: ['goalAnswerInstalled'],
    },
    {
        id: 'goal-endpoint-installed',
        prefixes: ['tests/installation/goal-endpoint'],
        groups: ['goalEndpointInstalled'],
    },
    {
        id: 'context-assignment-abrupt',
        prefixes: ['tests/installation/context-assignment-abrupt'],
        groups: ['contextAssignmentAbrupt'],
    },
    {
        id: 'context-admission-recovery',
        prefixes: [
            'src/controller/context-admission-', 'src/controller/context-origin.ts',
            'tests/controller/context-admission-', 'tests/controller/context-producer-handoff',
        ],
        groups: [
            'contextAdmissionRecovery', 'contextAdmissionEndpoint', 'contextAdmissionInstalled',
            'contextAssignmentRecovery', 'contextAssignmentEndpoint', 'contextAssignmentInstalled',
            'contextAssignmentAbrupt', 'unit',
        ],
    },
    {
        id: 'context-admission-installed',
        prefixes: ['tests/installation/context-admission-'],
        groups: ['contextAdmissionInstalled'],
    },
    {
        id: 'context-installed-endpoint',
        prefixes: ['tests/installation/managed-agent-endpoint.mjs'],
        groups: [
            'managedFirstWorkInstalled', 'ordinaryManagedInstalled', 'contextAdmissionInstalled',
            'contextAssignmentInstalled', 'contextAssignmentAbrupt', 'goalEndpointInstalled',
        ],
    },
    {
        id: 'abrupt-owner-recovery',
        prefixes: ['src/controller/change-core.ts', 'tests/controller/managed-abrupt-'],
        groups: ['abruptOwnerSource', 'abruptOwnerInstalled'],
    },
    {
        id: 'abrupt-owner-installed',
        prefixes: ['tests/installation/managed-abrupt-owner.test.mjs'],
        groups: ['abruptOwnerInstalled'],
    },
    {
        id: 'merge-target-entry',
        prefixes: [
            'src/ui/merge-owner-recovery', 'tests/ui/merge-owner-recovery', 'tests/ui/merge-send',
            'src/ui/merge-browser.ts', 'tests/ui/merge-reconcile', 'tests/controller/merge-read-',
            'src/ui/merge-start-browser.ts', 'tests/ui/merge-start', 'src/ui/merge-delegation-browser.ts',
            'tests/ui/merge-delegation', 'src/ui/merge-target-browser.ts', 'tests/ui/merge-target',
            'tests/cli/merge-target',
        ],
        groups: ['mergeTargetEntry'],
    },
    {
        id: 'merge-installed',
        prefixes: ['tests/installation/normal-merge-integration.test.mjs'],
        groups: ['mergeInstalled'],
    },
    { id: 'merge-workflow', prefixes: ['tests/controller/normal-landing-merge.test.mjs'], groups: ['mergeWorkflow'] },
    {
        id: 'hosted-repeat-runtime',
        prefixes: [
            'tests/controller/normal-landing-repeat-runtime.test.mjs', 'tests/controller/repeated-merge-fixture.mjs',
        ],
        groups: ['twoCycleRuntime'],
    },
    {
        id: 'restricted-pr-merge',
        prefixes: [
            'tests/controller/owner-landing-merge', 'tests/installation/owner-merge-integration',
            'src/controller/merge', 'src/platform/github-merge-', 'src/ui/merge-browser', 'tests/controller/merge-',
            'tests/controller/synchronized-publication.test.mjs', 'tests/platform/merge-fixture',
            'tests/platform/github-merge-', 'tests/cli/merge-discovery', 'tests/ui/merge-browser',
        ],
        groups: mergeFeedback,
    },
    {
        id: 'ordinary-owner-activation',
        prefixes: [
            'src/controller/owner-activation.ts', 'tests/controller/ordinary-owner-activation',
            'tests/controller/owner-activation',
        ],
        groups: ['ordinaryOwnerActivation', 'unit'],
    },
    {
        id: 'installed-bound-entry',
        prefixes: ['src/installation/entry.ts'],
        groups: ['install', 'managedFirstWorkInstalled', 'managedAgentRecoveryInstalled'],
    },
    {
        id: 'managed-installed-shared-fixture',
        prefixes: ['tests/installation/managed-trace.mjs'],
        groups: [
            'contextAssignmentInstalled', 'contextAssignmentAbrupt', 'contextAdmissionInstalled',
            'goalEndpointInstalled', 'abruptOwnerInstalled', 'mergeInstalled', 'fixtureRelocation',
        ],
    },
    {
        id: 'managed-installed-shared-fixture',
        prefixes: ['tests/installation/managed-installed-fixture.mjs'],
        groups: [...managedBundleGroups, 'fixtureRelocation'],
    },
    {
        id: 'managed-installed-shared-fixture',
        prefixes: ['tests/installation/fixture-directory.mjs'],
        groups: ['unit', ...managedBundleGroups, 'fixtureRelocation'],
    },
    {
        id: 'ordinary-managed-installed',
        prefixes: ['tests/installation/ordinary-managed-conversation.test.mjs'],
        groups: ['ordinaryManagedInstalled'],
    },
    {
        id: 'managed-agent-recovery-installed',
        prefixes: ['tests/installation/managed-agent-recovery.test.mjs'],
        groups: ['managedAgentRecoveryInstalled'],
    },
    {
        id: 'managed-first-work-installed',
        prefixes: [
            'tests/installation/managed-first-work.test.mjs', 'tests/installation/managed-owner-recovery.mjs',
            'tests/installation/managed-interruption.mjs', 'tests/installation/managed-result-inspection.mjs',
        ],
        groups: ['managedFirstWorkInstalled'],
    },
    {
        id: 'local-evidence-runtime',
        prefixes: ['tests/installation/local-runtime.test.mjs', 'tests/cli/local-evidence-runtime'],
        groups: ['localEvidenceRuntime'],
    },
    {
        id: 'local-installed',
        prefixes: ['tests/installation/local.test.mjs', 'tests/installation/local-seed.mjs'],
        groups: ['localInstalled'],
    },
    {
        id: 'hosted-receiver-installed',
        prefixes: ['tests/installation/hosted-receiver.test.mjs'],
        groups: ['hostedReceiverInstalled'],
    },
    {
        id: 'hosted-target-ui',
        prefixes: ['src/ui/integration-hosted-target-form.ts', 'tests/ui/integration-hosted-target'],
        groups: ['integrationHostedTargets'],
    },
    {
        id: 'integration-path-editor',
        prefixes: ['src/ui/integration-target-paths.ts'],
        groups: ['integrationTargets', 'integrationHostedTargets'],
    },
    {
        id: 'hosted-target-cleanup-fixture',
        prefixes: ['tests/ui/hosted-registration-cleanup-fixture'],
        groups: ['hostedRegistrationCleanup', 'integrationHostedTargets'],
    },
    {
        id: 'installed-integration-status',
        prefixes: ['tests/installation/integration-status'],
        groups: ['integrationStatusInstalled'],
    },
    {
        id: 'integration-presentation',
        prefixes: ['src/ui/integration-presentation.ts', 'tests/ui/integration-presentation.test.mjs'],
        groups: ['integrationStatusInstalled', 'integrationPresentation'],
    },
    {
        id: 'command-tasks',
        prefixes: ['src/ui/command-tasks.ts'],
        groups: [...repositoryCommandFeedback, ...localCommandFeedback, 'sourceSaveUi'],
    },
    {
        id: 'repository-command-host',
        prefixes: ['src/ui/repository-commands.ts'],
        groups: repositoryCommandFeedback,
    },
    {
        id: 'hosted-cleanup-native-fixture',
        prefixes: ['tests/controller/hosted-integration-fixture.mjs'],
        groups: [
            'integrationOwnerRecovery', 'unit', 'hostedNative', 'hostedRegistrationCleanup',
            'integrationHostedInitialization', 'integrationAlias', 'integrationStart', 'integrationRead',
            'integrationSend', 'integrationPreparation', 'integrationHostedTargets', 'hostedReceiverInstalled',
            'fixtureRelocation', 'hostedRuntime',
        ],
    },
    {
        id: 'hosted-cleanup-acceptance-fixture',
        prefixes: ['tests/platform/acceptance-git-fixture.mjs', 'tests/platform/acceptance-fixture.mjs'],
        groups: ['platform', 'hostedNative', 'hostedRegistrationCleanup', 'receiverDelivery'],
    },
    {
        id: 'hosted-cleanup-cli-fixture',
        prefixes: ['tests/cli/normal-hosted-adapter.mjs'],
        groups: ['unit', 'hostedRegistrationCleanup', 'cliChangesRuntime'],
    },
    {
        id: 'hosted-terminal-transport',
        prefixes: ['tests/ui/integration-hosted-transport.mjs'],
        groups: ['integrationHostedTargets', 'integrationHostedInitialization'],
    },
    {
        id: 'hosted-registration-cleanup',
        prefixes: [
            'tests/ui/hosted-registration-controls', 'tests/ui/hosted-registration-cleanup',
            'tests/cli/hosted-registration-cleanup', 'tests/platform/hosted-registration-cleanup',
        ],
        groups: ['hostedRegistrationCleanup'],
    },
    {
        id: 'integration-initialization-fixture',
        prefixes: ['tests/ui/integration-initialization-fixture'],
        groups: [
            'integrationInitialization', 'integrationHostedInitialization', 'hostedRegistrationCleanup',
            'integrationHostedTargets',
        ],
    },
    {
        id: 'hosted-initialization',
        prefixes: ['tests/ui/integration-hosted-initialization', 'tests/platform/native-https-initialization'],
        groups: ['integrationHostedInitialization'],
    },
    {
        id: 'hosted-native-compatibility',
        prefixes: [
            'tests/effects/native-https', 'tests/platform/acceptance-git', 'tests/platform/acceptance-context',
            'tests/platform/acceptance-bootstrap',
        ],
        groups: ['hostedNative'],
    },
    {
        id: 'hosted-native-sessions',
        prefixes: [
            'src/controller/hostedintegration.ts', 'src/platform/github-publication-session.ts',
            'src/platform/hosted-context.ts',
        ],
        groups: [
            'integrationOwnerRecovery', 'unit', 'platform', 'publication', 'hostedNative', 'hostedRegistrationCleanup',
            'integrationHostedInitialization', 'integrationStart', 'integrationRead', 'integrationSend',
            'integrationPreparation', 'integrationHostedTargets',
        ],
    },
    {
        id: 'integration-initialization',
        prefixes: ['tests/ui/integration-initialization'],
        groups: ['integrationInitialization'],
    },
    {
        id: 'integration-native-client',
        prefixes: ['src/controller/effects.ts', 'src/effects/native-git.ts'],
        groups: [
            'sourceSaveInstalled', 'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime',
            'sourceSaveUiRuntime', 'sourceProfileRuntime', 'sourceOwnerLifecycleRuntime', 'sourceReadRuntime',
            'sourceReadAdverseRuntime', 'sourceInitializedNative', 'sourceProposalMetadata', 'sourceProposalRuntime',
            'sourceDispatchRuntime', 'sourceDispatchRaceRuntime', 'lifecycleConvergence', 'assignmentRecovery',
            'integrationAgentAdmission', 'integrationOwnerRecovery', 'unit', 'git', 'sourceBranchNative',
            'sourcePreviewNative', 'sourceSnapshotNative', 'platform', 'hostedNative', 'hostedRegistrationCleanup',
            'integrationHostedInitialization', 'integrationInitialization', 'integrationStart', 'integrationTargets',
            'integrationRead', 'integrationSend', 'integrationPreparation', 'integrationHostedTargets',
            'managedAgentRecoveryInstalled',
        ],
    },
    {
        id: 'ui-inspection-text',
        prefixes: ['src/ui/inspection-text.ts'],
        groups: ['ui', 'unit', 'localResultRuntime'],
    },
    {
        id: 'ui-inspection-observer',
        prefixes: ['tests/ui/inspection-pty-observer'],
        groups: [
            'ui', 'roleEvidence', 'localResultRuntime', 'noviceDelivery', 'lifecycleConvergence',
            'integrationSend', 'integrationRead', 'conversationStartInstalled', 'installerHandoffInstalled',
        ],
    },
    {
        id: 'ui-inspection-support',
        prefixes: ['tests/ui/inspection-pty'],
        groups: ['ui', 'roleEvidence', 'localResultRuntime'],
    },
    { id: 'ui-managed-runtime', prefixes: ['tests/ui/managed-change-runtime'], groups: ['ui', 'roleEvidence'] },
    {
        id: 'ui-local-result-runtime',
        prefixes: ['src/ui/local-commands.ts'],
        groups: [...localCommandFeedback, 'ui'],
    },
    {
        id: 'ui-local-checkout',
        prefixes: ['src/ui/local-observation.ts', 'src/ui/local-presentation.ts'],
        groups: [...localCommandFeedback, 'ui', 'sourceSaveUi', 'sourceSaveUiRuntime'],
    },
    {
        id: 'ui-local-check-review',
        prefixes: ['src/ui/local-check-commands.ts', 'src/ui/local-check-result.ts'],
        groups: [...localCommandFeedback, 'localCheckReview'],
    },
    {
        id: 'ui-local-check-review',
        prefixes: GROUPS.localCheckReview.tests,
        groups: ['localCheckReview'],
    },
    {
        id: 'ui-local-check-review',
        prefixes: ['tests/controller/local-check-fixture.mjs'],
        groups: ['ui'],
    },
    {
        id: 'ui-local-result-runtime',
        prefixes: [
            'src/ui/local-evidence-commands.ts',
            'src/ui/local-evidence-presentation.ts',
        ],
        groups: localCommandFeedback,
    },
    {
        id: 'ui-local-result-runtime',
        prefixes: ['tests/ui/local-check-result-runtime.test.mjs'],
        groups: ['localResultRuntime'],
    },
    {
        id: 'controller-goal-runtime',
        prefixes: [
            'tests/controller/goal-wait-runtime.test.mjs', 'tests/controller/goal-governed-runtime.test.mjs',
            'src/controller/goal-reentry.ts', 'src/controller/goal-owner-inputs.ts',
            'tests/controller/goal-owner-decisions-runtime.test.mjs',
        ],
        groups: ['unit', 'roleEvidence'],
    },
    {
        id: 'integration-preparation-timeouts',
        prefixes: ['tests/ui/integration-preparation-timeouts.mjs'],
        groups: ['integrationInitialization', 'integrationStart', 'integrationPreparation', 'integrationSend', 'usabilityJourneys', 'unit'],
    },
    {
        id: 'integration-preparation-terminal',
        prefixes: ['tests/ui/integration-preparation-terminal.mjs'],
        groups: ['integrationInitialization', 'integrationStart', 'integrationPreparation', 'integrationSend'],
    },
    {
        id: 'integration-alias-local-fixture',
        prefixes: ['tests/ui/integration-start-fixture'],
        groups: ['integrationAlias', 'integrationInitialization', 'integrationStart', 'usabilityJourneys'],
    },
    {
        id: 'integration-native-send-fixture',
        prefixes: ['tests/ui/integration-send-fixture'],
        groups: [
            'hostedRegistrationCleanup', 'integrationAlias', 'integrationStart', 'integrationSend',
            'integrationHostedTargets', 'integrationHostedInitialization', 'integrationTargets', 'ui',
        ],
    },
    {
        id: 'integration-target-identity',
        prefixes: ['tests/ui/integration-target-fixture'],
        groups: [
            'ordinaryRecoveryInstalled', 'integrationLineageRenewal', 'integrationOwnerRecovery', 'integrationAlias',
            'integrationInitialization', 'integrationStart', 'integrationTargets', 'integrationDelegation',
            'managedAgentRecoveryInstalled', 'usabilityJourneys',
        ],
    },
    { id: 'integration-alias', prefixes: ['tests/ui/integration-alias'], groups: ['integrationAlias'] },
    {
        id: 'integration-hosted-send-fixture',
        prefixes: ['tests/ui/integration-send-hosted-fixture'],
        groups: ['integrationAlias', 'integrationSend'],
    },
    {
        id: 'integration-work-picker',
        prefixes: ['src/ui/integration-work-picker.ts'],
        groups: [...integrationStartFeedback, ...integrationDelegationFeedback],
    },
    {
        id: 'integration-start',
        prefixes: ['src/controller/integration-start.ts', 'src/ui/integration-start-browser.ts'],
        groups: integrationStartFeedback,
    },
    {
        id: 'integration-start',
        prefixes: ['tests/ui/integration-start'],
        groups: ['integrationStart'],
    },
    {
        id: 'integration-start-checkpoint',
        prefixes: ['tests/ui/integration-prepare-checkpoint'],
        groups: [
            'integrationOwnerRecovery', 'integrationPreparation', 'integrationInitialization',
            'integrationStart', 'integrationSend',
        ],
    },
    {
        id: 'integration-owner-recovery',
        prefixes: ['tests/ui/integration-owner-recovery'],
        groups: ['integrationOwnerRecovery'],
    },
    {
        id: 'grant-renewals',
        prefixes: ['src/controller/grant-renewals.ts'],
        groups: [...integrationGrantFeedback, ...mergeFeedback, 'integrated'],
    },
    {
        id: 'integration-grant-history-admission',
        prefixes: [
            'src/controller/integration-grant-history.ts', 'tests/controller/integration-grant-history.test.mjs',
        ],
        groups: integrationGrantFeedback,
    },
    {
        id: 'integration-owner-no-process-fixture',
        prefixes: ['tests/ui/integration-delegation-native-none'],
        groups: ['integrationDelegation', 'integrationOwnerRecovery'],
    },
    {
        id: 'delegation-limit',
        prefixes: ['src/ui/delegation-limit.ts'],
        groups: ['integrationDelegation', 'mergeTargetEntry', 'integrationInstalled'],
    },
    {
        id: 'integration-delegation',
        prefixes: [
            'src/controller/integration-delegation.ts', 'src/ui/integration-delegation-browser.ts',
            'tests/ui/integration-delegation',
        ],
        groups: integrationDelegationFeedback,
    },
    {
        id: 'integration-target-shared',
        prefixes: ['src/ui/integration-target-browser.ts'],
        groups: [
            'integrationStart', 'integrationTargets', 'integrationDelegation', 'integrationHostedTargets',
            'integrationInitialization', 'usabilityJourneys',
        ],
    },
    {
        id: 'integration-delegation-shared-fixtures',
        prefixes: ['tests/ui/integration-read-fixture'],
        groups: receiverFixtureFeedback,
    },
    {
        id: 'integration-delegation-shared-fixtures',
        prefixes: ['tests/ui/integration-command-fixture'],
        groups: [
            ...integrationTerminals, ...mergeFeedback, 'integrationAlias', 'integrationDelegation',
            'integrationInitialization', 'integrationHostedInitialization', 'hostedRegistrationCleanup',
            'integrationPresentation', 'ui',
        ],
    },
    {
        id: 'integration-inspection',
        prefixes: ['tests/cli/integration-inspection.mjs'],
        groups: ['integration', 'integrationTargets'],
    },
    {
        id: 'integration-targets',
        prefixes: [
            'tests/controller/integration-targets', 'tests/cli/integration-targets', 'tests/ui/integration-target',
        ],
        groups: ['integrationTargets'],
    },
    {
        id: 'integration-lineage-renewal',
        prefixes: ['tests/controller/integration-lineage-renewal-worker.mjs'],
        groups: ['integrationLineageRenewal', 'assignmentRecovery', 'contextAssignmentRecovery', 'goalOwnerEntry'],
    },
    {
        id: 'integration-lineage-renewal',
        prefixes: ['tests/controller/integration-lineage-renewal'],
        groups: ['integrationLineageRenewal', 'assignmentRecovery'],
    },
    {
        id: 'assignment-recovery-authority',
        prefixes: [
            'src/controller/assignment-authority.ts', 'src/controller/assignment-recovery-history.ts',
            'src/controller/assignment-interruption.ts', 'src/controller/coordination-limits.ts',
            'tests/controller/startup-interrupted-assignment.test.mjs',
        ],
        groups: [
            'assignmentRecovery', 'contextAssignmentRecovery', 'contextAssignmentEndpoint',
            'contextAssignmentInstalled', 'contextAssignmentAbrupt', 'unit', 'managedAgentRecoveryInstalled',
        ],
    },
    {
        id: 'context-assignment-recovery',
        prefixes: [
            'src/controller/context-cancelled-wait.ts', 'tests/controller/context-assignment-',
            'tests/installation/context-assignment-',
        ],
        groups: ['contextAssignmentRecovery', 'contextAssignmentEndpoint', 'contextAssignmentInstalled'],
    },
    {
        id: 'assignment-recovery',
        prefixes: [
            'tests/controller/assignment-ordinal-history.test.mjs',
            'tests/controller/assignment-ordinal-recovered.test.mjs',
            'tests/controller/completed-assignment-protection.test.mjs',
            'tests/controller/completed-assignment-feedback', 'tests/controller/assignment-recovery',
        ],
        groups: ['assignmentRecovery'],
    },
    {
        id: 'integration-agent-admission',
        prefixes: ['tests/controller/integration-agent-admission.test.mjs'],
        groups: ['integrationAgentAdmission'],
    },
    {
        id: 'integration-registration-fixture',
        prefixes: ['tests/controller/integration-registry-fixture'],
        groups: [
            ...receiverFixtureFeedback, 'integration', 'integrationAgentAdmission', 'integrationLineageRenewal',
            'assignmentRecovery', 'contextAssignmentRecovery', 'ordinaryAdmissionRecovery', 'goalOwnerEntry',
        ],
    },
    {
        id: 'integration-owner-preparation-fixture',
        prefixes: ['tests/ui/integration-prepare-fixture'],
        groups: ['integrationPreparation', 'integrationOwnerRecovery', 'integrationSend', 'usabilityJourneys'],
    },
    { id: 'integration-preparation', prefixes: ['tests/ui/integration-prepare'], groups: ['integrationPreparation'] },
    {
        id: 'integration-action-review',
        prefixes: ['src/controller/integration-dispatch.ts'],
        groups: ['integrationOwnerRecovery', 'integrationStart', 'integrationSend', 'integrationPreparation'],
    },
    {
        id: 'integration-action-context',
        prefixes: ['src/controller/integration-recovery.ts'],
        groups: ['integrationOwnerRecovery', 'integrationStart', 'integrationRead', 'integrationPreparation'],
    },
    { id: 'integration-send', prefixes: ['tests/ui/integration-send'], groups: ['integrationSend'] },
    {
        id: 'integration-native-guard',
        prefixes: ['tests/ui/integration-read-native-only'],
        groups: [...nativeIntegrationTerminals, 'integrationAlias'],
    },
    {
        id: 'integration-shared-fixtures',
        prefixes: ['tests/ui/integration-hosted-read-fixture'],
        groups: [...integrationTerminals, 'integrationAlias', 'hostedRegistrationCleanup', 'integrationHostedInitialization'],
    },
    {
        id: 'integration-read',
        prefixes: ['tests/ui/integration-read', 'tests/ui/integration-hosted-read', 'tests/ui/integration-reconcile'],
        groups: ['integrationRead'],
    },
    {
        id: 'integration-discovery',
        prefixes: [
            'tests/controller/integration-registry', 'tests/cli/integration-discovery', 'src/ui/integration-browser.ts',
            'tests/ui/integration-browser',
        ],
        groups: [
            'integrationStatusInstalled', 'integrationPresentation', 'integrationOwnerRecovery', 'integrationAlias',
            'integrationStart', 'integration', 'integrationRead', 'integrationSend', 'integrationPreparation',
        ],
    },
    {
        id: 'historical-grant',
        prefixes: ['src/controller/historical-grant.ts'],
        groups: ['publication', 'integration'],
    },
    {
        id: 'capacity-settlement',
        prefixes: ['src/controller/capacity-settlement.ts'],
        groups: ['integration', 'publication', 'unit', 'localCheckReview'],
    },
    {
        id: 'capacity-settlement',
        prefixes: [
            'src/controller/input-orphans.ts',
            'tests/controller/effect-preadmission.test.mjs',
        ],
        groups: ['integration', 'publication', 'unit'],
    },
    {
        id: 'controller-publication',
        prefixes: [
            'src/controller/publication', 'tests/controller/publication-',
            'tests/controller/application-effect-model.test.mjs',
        ],
        groups: ['unit', 'publication', 'platform'],
    },
    {
        id: 'controller-configuration',
        prefixes: [
            'src/controller/configuration', 'tests/controller/configuration-', 'tests/controller/native-configuration',
            'tests/controller/native-protection-creation',
        ],
        groups: ['unit', 'configuration', 'platform'],
    },
    {
        id: 'github-observation',
        prefixes: ['src/platform/github-transport.ts', 'src/platform/github-capability.ts'],
        groups: ['platform', 'configuration', 'publication'],
    },
    {
        id: 'github-publication',
        prefixes: ['src/platform/github-publication.ts'],
        groups: ['platform', 'publication'],
    },
    {
        id: 'native-configuration',
        prefixes: [
            'src/platform/github-configuration.ts', 'src/platform/repository-configuration.ts',
            'tests/platform/repository-configuration', 'tests/platform/native-protection-creation',
        ],
        groups: ['configuration', 'platform'],
    },
    {
        id: 'controller-role-evidence',
        prefixes: [
            'src/workflow/selected-review-transport.ts', 'src/controller/role-material-findings.ts',
            'tests/controller/role-material-findings.test.mjs', 'src/controller/selected-review-evidence.ts',
            'tests/controller/selected-review-', 'src/controller/raw-findings.ts',
        ],
        groups: ['unit', 'roleEvidence'],
    },
    { id: 'controller-context-status', prefixes: ['src/controller/context-status.ts'], groups: ['unit', 'ui'] },
    {
        id: 'lineage-recovery-consumers',
        prefixes: ['src/controller/work-recovery.ts', 'src/controller/ordinary-admission-recovery.ts'],
        groups: [
            'lifecycleConvergence', 'assignmentRecovery', 'ordinaryRecoveryInstalled', 'unit',
            'ordinaryAdmissionRecovery', 'integrationLineageRenewal', 'managedAgentRecoveryInstalled',
        ],
    },
    {
        id: 'installed-ordinary-consumer',
        prefixes: ['src/controller/ordinary.ts'],
        groups: [
            'ordinaryAdmissionRecovery',
            'sdk', 'lifecycleConvergence', 'assignmentRecovery', 'unit', 'integrationLineageRenewal',
            'ordinaryRecoveryInstalled', 'managedAgentRecoveryInstalled',
            'interactionRuntime', 'localIntegrationRuntime', 'publicationRuntime',
        ],
    },
    {
        id: 'installed-work-command',
        prefixes: ['src/ui/work-commands.ts'],
        groups: [
            'usabilityJourneys', 'lifecycleConvergence', 'unit', 'ordinaryAdmissionRecovery',
            'ordinaryRecoveryInstalled', 'managedAgentRecoveryInstalled', 'localCheckReview',
        ],
    },
    {
        id: 'ui-network-guard',
        prefixes: ['tests/cli/account-ui-no-network.mjs'],
        groups: [
            ...nativeIntegrationTerminals, 'ui', 'unit', 'cliSettings', 'verificationRuntime', 'roleEvidence', 'publication',
            'contextAdmissionRecovery', 'nativeRecovery', 'continuationRuntime', 'sdk', 'localResultRuntime',
            'noviceDelivery', 'integrationDelegation', 'ordinaryAdmissionRecovery', 'twoCycleRuntime',
            'sourceOwnerMetadata', 'usabilityJourneys', 'developmentAllowanceConsumers', 'integrationPresentation',
            'integration', 'lifecycleConvergence', 'assignmentRecovery', 'integrationLineageRenewal',
        ],
    },
    {
        id: 'installed-ordinary-terminal-fixture',
        prefixes: ['tests/cli/fork-ui-pty.py'],
        groups: [
            ...installedTerminalFeedback, ...nativeIntegrationTerminals,
            'noviceDelivery', 'assignmentRecovery', 'lifecycleConvergence', 'localResultRuntime', 'roleEvidence',
            'ptyReceipts', 'sourceSaveInstalled', 'sourceSaveTerminalRuntime', 'sourceSaveAdverseTerminalRuntime', 'ui',
            'managedFirstWorkInstalled', 'ordinaryManagedInstalled',
            'managedAgentRecoveryInstalled', 'goalEndpointInstalled', 'goalAnswerInstalled', 'abruptOwnerInstalled',
            'ordinaryAdmissionRecovery', 'twoCycleRuntime', 'projectedScopeRuntime', 'sourceOwnerMetadata',
            'sourceNpmInstalled', 'installerHandoffInstalled', 'nativeDiscoveryInstalled',
            'contextAdmissionInstalled', 'contextAssignmentAbrupt', 'contextAssignmentInstalled',
            'conversationStartInstalled', 'usabilityJourneys', 'developmentAllowanceConsumers',
            'integrationPresentation', 'integrationDelegation', 'integrationLineageRenewal',
        ],
    },
    {
        id: 'lineage-native-consumers',
        prefixes: ['src/controller/coordination.ts'],
        groups: ['sdk', 'assignmentRecovery', 'unit', 'integrationLineageRenewal', 'managedAgentRecoveryInstalled'],
    },
    {
        id: 'ordinary-admission-recovery',
        prefixes: ['tests/controller/ordinary-admission-recovery'],
        groups: ['lifecycleConvergence', 'ordinaryAdmissionRecovery', 'unit'],
    },
    {
        id: 'application-reset',
        prefixes: [
            'src/app/reset.ts', 'src/app/reset-backups.ts', 'src/cli/reset.ts', 'tests/cli/reset-disposition.test.mjs',
            'tests/app/reset.test.mjs', 'tests/app/reset-removal.test.mjs', 'tests/app/source-preview-reset.test.mjs',
            'tests/installation/reset-gate.test.mjs',
        ],
        groups: ['unit', 'ui'],
    },
    {
        id: 'queued-investigation',
        prefixes: ['src/controller/queued-assignment-', 'src/ui/queued-assignment-recovery.ts'],
        groups: ['usabilityJourneys', 'roleEvidence', 'interactionRuntime'],
    },
    {
        id: 'application-native-fixture',
        prefixes: ['tests/controller/application-native-fixture.mjs'],
        groups: ['roleEvidence', 'verificationRuntime'],
    },
    {
        id: 'application-model-runtime',
        prefixes: ['tests/controller/application-model-native', 'tests/controller/application-investigation-manual-native'],
        groups: ['roleEvidence'],
    },
    { id: 'queued-investigation-runtime', prefixes: ['tests/ui/queued-investigation-runtime.test.mjs'], groups: ['roleEvidence'] },
    {
        id: 'usability-journeys',
        prefixes: [
            'src/controller/goal-allowance.ts', 'src/ui/result-delivery.ts', 'tests/controller/queued-assignment',
            'tests/ui/queued-assignment', 'tests/ui/result-delivery',
        ],
        groups: ['usabilityJourneys'],
    },
    {
        id: 'ordinary-request-limit-wait',
        prefixes: ['tests/controller/ordinary-request-limit-wait.test.mjs'],
        groups: ['sdk', 'unit'],
    },
    {
        id: 'ordinary-request-limit',
        prefixes: [
            'tests/controller/conversation-request-limit', 'src/ui/conversation-failure.ts',
            'tests/ui/conversation-failure.test.mjs', 'tests/ui/conversation-request-limit',
        ],
        groups: ['sdk', 'unit', 'ui'],
    },
    {
        id: 'coordinator-task-outcomes',
        prefixes: ['tests/controller/assignment-wait-outcome.test.mjs', 'tests/controller/reentry-allowance.test.mjs'],
        groups: ['sdk', 'unit'],
    },
    {
        id: 'shared-failed-wait-fixture',
        prefixes: ['tests/controller/original-failed-wait-fixture.mjs'],
        groups: ['sdk', 'unit', 'assignmentRecovery', 'lifecycleConvergence'],
    },
    {
        id: 'original-failed-wait',
        prefixes: ['src/controller/original-wait-outcome.ts', 'tests/controller/original-failed-wait'],
        groups: ['sdk', 'unit'],
    },
    {
        id: 'criteria-owner-review',
        prefixes: [
            'src/ui/criteria-refresh.ts', 'tests/controller/criteria-refresh-review.test.mjs',
            'tests/ui/criteria-refresh',
        ],
        groups: ['usabilityJourneys'],
    },
    {
        id: 'copied-criteria-fixture',
        prefixes: ['tests/controller/criteria-refresh-fixture.mjs'],
        groups: ['usabilityJourneys', 'unit', 'sdk', 'governedRecoveryRuntime'],
    },
    { id: 'native-result-pages', prefixes: ['tests/controller/conversation-result-pages.test.mjs'], groups: ['sdk'] },
    {
        id: 'live-role-input',
        prefixes: [
            'src/controller/interaction.ts', 'src/controller/input-context.ts', 'src/controller/owner-change-feedback.ts',
            'tests/controller/role-input-context.test.mjs', 'tests/controller/role-input-context-worker.mjs',
        ],
        groups: ['unit', 'sdk', 'verificationRuntime'],
    },
    {
        id: 'input-delivery-attention',
        prefixes: [
            'src/controller/input-recovery.ts', 'tests/controller/input-delivery-status.test.mjs',
            'tests/ui/input-delivery-attention-pty.test.mjs',
        ],
        groups: ['unit', 'ui'],
    },
    {
        id: 'operational-limits',
        prefixes: [
            'src/app/operational-limits.ts', 'tests/app/operational-limits.test.mjs',
            'tests/installation/operational-limits.test.mjs', 'tests/runtime/operational-limits.test.mjs',
        ],
        groups: ['sdk', 'unit', 'workflowAdapter', 'operationalLimitsInstalled', 'operationalLimitsRuntime', 'cliEntryRuntime'],
    },
    {
        id: 'governed-observation',
        prefixes: ['src/controller/conversation-results.ts'],
        groups: ['sdk', 'unit', 'assignmentRecovery'],
    },
    {
        id: 'assignment-progress',
        prefixes: ['src/controller/conversation-progress.ts'],
        groups: ['unit', 'assignmentRecovery'],
    },
    {
        id: 'governed-observation',
        prefixes: [
            'tests/controller/goal-owner-continuation-context.test.mjs',
            'tests/controller/goal-explicit-wait-resume.test.mjs', 'src/controller/governed-detail-format.ts',
            'src/controller/governed-result.ts', 'src/controller/goal-evidence.ts',
            'tests/controller/governed-result-publication.test.mjs', 'tests/controller/governed-detail-chunks.test.mjs',
            'tests/controller/goal-evidence-projection.test.mjs', 'tests/controller/goal-linked-completion.test.mjs',
            'tests/pi/conversation-result-detail.test.mjs', 'tests/controller/criteria-refresh-failed-wait.test.mjs',
        ],
        groups: ['sdk', 'unit'],
    },
    {
        id: 'finite-verification',
        prefixes: [
            'tests/workflow/baseline-expectations.test.mjs', 'src/controller/verification-strategies.ts',
            'src/controller/check-cases.ts', 'tests/controller/manifest-scope.test.mjs',
            'tests/controller/mixed-verification-gates.test.mjs',
        ],
        groups: ['unit', 'workflowAdapter', 'projectedScopeRuntime'],
    },
    {
        id: 'review-input-lifetime-runtime',
        prefixes: [
            'tests/controller/producer-diagnosis-runtime.test.mjs', 'tests/controller/review-input-runtime-fixture.mjs',
            'tests/controller/review-input-capacity-runtime.test.mjs',
            'tests/controller/review-input-metadata-runtime.test.mjs',
            'tests/controller/review-input-settled-runtime.test.mjs',
            'tests/controller/review-input-criteria-runtime.test.mjs',
            'tests/controller/review-input-legacy-body-runtime.test.mjs',
            'tests/controller/review-subject-adoption-runtime.test.mjs',
            'tests/controller/review-subject-capacity-runtime.test.mjs',
            'tests/controller/review-subject-settled-runtime.test.mjs',
        ],
        groups: ['decisionCarryRuntime'],
    },
    {
        id: 'verification-fixture',
        prefixes: ['tests/workflow/mixed-verification-fixture.mjs'],
        groups: ['unit', 'workflowAdapter', 'verificationRuntime'],
    },
    {
        id: 'verification-runtime',
        prefixes: [
            'tests/cli/change-http.test.mjs', 'tests/ui/reviewer-pty.test.mjs', 'tests/ui/reviewer-pty-child.mjs',
            'tests/ui/reviewer-pty.py', 'tests/controller/verification-cases-consumer.test.mjs',
            'tests/controller/verification-consumer-control.test.mjs', 'tests/controller/typed-nit-fixture.mjs',
            'tests/controller/verification-cases-nit.test.mjs', 'tests/controller/bounded-drive-nit-runtime.test.mjs',
            'tests/workflow/mixed-verification-runtime.test.mjs', 'tests/workflow/mixed-verification-cases.mjs',
            'tests/workflow/mixed-verification-runtime-worker.mjs',
            'tests/workflow/core-runtime.test.mjs', 'tests/controller/verification-case-amendment.test.mjs',
            'tests/controller/interaction-runtime.test.mjs', 'tests/controller/owner-corrections-runtime.test.mjs',
            'src/controller/change-source-', 'tests/controller/change-source-recovery-runtime.test.mjs',
            'tests/controller/application-derived-native',
        ],
        groups: ['verificationRuntime'],
    },
    {
        id: 'native-scope-projection',
        prefixes: [
            'src/controller/scope-projection.ts', 'tests/controller/scope-projection.test.mjs',
            'tests/controller/scope-repeat.test.mjs', 'tests/controller/projected-scope-runtime.test.mjs',
            'tests/controller/scope-repeat-runtime.test.mjs',
        ],
        groups: ['unit', 'projectedScopeRuntime'],
    },
    {
        id: 'unusable-author-recovery',
        prefixes: ['tests/controller/bounded-drive.test.mjs', 'tests/controller/unusable-author-runtime.test.mjs'],
        groups: ['unit', 'unusableAuthorRuntime'],
    },
    {
        id: 'source-file-selection',
        prefixes: ['src/controller/change-files.ts'],
        groups: ['unit', 'workflowAdapter', 'sourceDiscoveryRuntime'],
    },
    {
        id: 'source-discovery',
        prefixes: [
            'src/workflow/source-catalogue.ts', 'tests/controller/source-discovery-input.test.mjs',
            'tests/controller/source-discovery-runtime.test.mjs',
            'tests/controller/source-discovery-runtime-fixture.mjs',
            'tests/controller/source-discovery-context-runtime.test.mjs', 'tests/workflow/source-catalogue.test.mjs',
        ],
        groups: ['workflowAdapter', 'sourceDiscoveryRuntime'],
    },
    {
        id: 'role-input-budget',
        prefixes: ['tests/controller/role-input-budget.test.mjs'],
        groups: ['unit', 'workflowAdapter'],
    },
    {
        id: 'wait-activity-fixture',
        prefixes: ['tests/controller/conversation-wait.test.mjs', 'tests/ui/waiting-activity'],
        groups: ['waitActivity', 'waitActivityPty'],
    },
    {
        id: 'assignment-result-fixture',
        prefixes: ['tests/controller/assignment-result-metadata.test.mjs'],
        groups: ['assignmentResultMetadata'],
    },
    {
        id: 'goal-author-definition',
        prefixes: ['src/controller/goal-author-definition.ts'],
        groups: ['unit', 'ui', 'goalAnswerInstalled', 'sdk', 'verificationRuntime', 'assignmentRecovery', 'goalOwnerEntry'],
    },
    {
        id: 'role-input-presentation',
        prefixes: ['src/controller/captured-input-presentation.ts'],
        groups: ['unit', 'ui', 'goalAnswerInstalled', 'sdk', 'verificationRuntime'],
    },
    {
        id: 'goal-input-presentation',
        prefixes: [
            'tests/controller/captured-input-presentation.test.mjs',
            'tests/controller/generated-goal-presentation.test.mjs', 'tests/ui/goal-generated-input-',
        ],
        groups: ['unit', 'ui', 'goalAnswerInstalled'],
    },
    { id: 'local-git-cli', prefixes: localCliTests, groups: ['ui', 'unit', 'localGit'] },
    {
        id: 'local-git-controller',
        prefixes: ['src/controller/local-checks.ts'],
        groups: ['unit', 'localGit', 'localInstalled', 'localCheckReview'],
    },
    {
        id: 'local-git-controller',
        prefixes: ['src/controller/local-'],
        groups: ['unit', 'localGit', 'localInstalled'],
    },
    {
        id: 'local-git-controller',
        prefixes: [...localControllerTests, 'tests/controller/local-evidence-fixture.mjs'],
        groups: ['unit', 'localGit'],
    },
    {
        id: 'recorded-check-diagnostics',
        prefixes: ['src/controller/change-result.ts'],
        groups: ['unit', 'ui', 'checkOutputRecovery'],
    },
    {
        id: 'check-output-recovery',
        prefixes: GROUPS.checkOutputRecovery.tests,
        groups: ['unit', 'checkOutputRecovery'],
    },
    {
        id: 'governed-recovery-runtime',
        prefixes: ['tests/controller/initial-capture-child.mjs'],
        groups: ['unit', 'assignmentRecovery', 'governedRecoveryRuntime'],
    },
    {
        id: 'governed-recovery-runtime',
        prefixes: [...GROUPS.governedRecoveryRuntime.tests, 'tests/controller/governed-reentry-runtime-worker.mjs'],
        groups: ['unit', 'governedRecoveryRuntime'],
    },
    { id: 'contribution-controller', prefixes: ['src/controller/contributions.ts'], groups: ['unit', 'platform', 'publication'] },
    {
        id: 'contribution-publication',
        prefixes: ['tests/contributions/publication-fixture.mjs'],
        groups: ['publication', 'ui'],
    },
    {
        id: 'contribution-publication',
        prefixes: [
            'tests/contributions/publication.test.mjs', 'tests/contributions/publication-agent.test.mjs',
            'tests/contributions/publication-cut.test.mjs', 'tests/contributions/publication-send-cut-child.mjs',
        ],
        groups: ['publication'],
    },
    {
        id: 'contribution-registration', prefixes: ['src/controller/contribution-registration.ts'],
        groups: ['platform', 'mergeCore', 'mergeTargetEntry', 'contributionInstalled'],
    },
    {
        id: 'change-next-action',
        prefixes: ['src/controller/change-next-action.ts'],
        groups: ['unit', 'assignmentRecovery', 'modelContextUi'],
    },
    { id: 'controller', prefixes: ['src/controller/', 'tests/controller/'], groups: ['unit'] },
    {
        id: 'native-owner',
        prefixes: [
            'src/pi/native-process.ts', 'src/pi/native-guardian.ts', 'src/pi/native-owner-records.ts',
            'tests/pi/native-owner-current-', 'tests/pi/native-owner-retention.test.mjs', 'tests/pi/native-guardian',
            'tests/pi/claude-producer-sdk-child.mjs',
        ],
        groups: ['nativeOwner', 'sdk'],
    },
    {
        id: 'model-context-runtime',
        prefixes: ['src/pi/context-budget.ts'],
        groups: ['unit', 'workflowAdapter', 'contextRefusalInstalled'],
    },
    {
        id: 'model-context-budget',
        prefixes: ['tests/pi/context-budget.test.mjs', 'tests/pi/context-budget-session.test.mjs'],
        groups: ['unit', 'workflowAdapter'],
    },
    {
        id: 'project-tool-coordinates',
        prefixes: [
            'src/pi/tools.ts', 'tests/pi/project-coordinates.test.mjs', 'tests/runtime/project-coordinates.test.mjs',
        ],
        groups: ['sdk', 'projectCoordinatesRuntime'],
    },
    {
        id: 'workflow-adapter',
        prefixes: [
            'src/workflow/source-scope.ts', 'tests/workflow/source-scope.test.mjs', 'src/workflow/adapter.ts',
            'src/workflow/role-framing.ts', 'tests/workflow/adapter',
        ],
        groups: ['unit', 'workflowAdapter'],
    },
    {
        id: 'assignment-scope-change',
        prefixes: ['src/workflow/role-input.ts'],
        groups: ['unit', 'sdk', 'workflowAdapter', 'assignmentRecovery'],
    },
    {
        id: 'native-role-records',
        prefixes: ['src/workflow/native-role-records.ts'],
        groups: ['unit', 'sdk', 'workflowAdapter', 'roleEvidence', 'contextAdmissionRecovery'],
    },
    { id: 'workflow', prefixes: ['src/workflow/', 'tests/workflow/'], groups: ['unit', 'sdk', 'workflowAdapter'] },
    {
        id: 'pi-coordination',
        prefixes: ['src/pi/coordination.ts'],
        groups: ['sdk', 'runtime', 'assignmentRecovery', 'integrated'],
    },
    { id: 'pi-tool-argument-fixture', prefixes: ['tests/helpers/pi-tool-arguments.mjs'], groups: ['sdk'] },
    {
        id: 'bridge-guided-setup',
        prefixes: [
            'src/app/bridge-connection.ts', 'tests/app/bridge-connection', 'tests/app/bridge-setup-ownership',
            'tests/ui/startup-guidance.test.mjs', 'tests/app/native-observation', 'src/ui/bridge-setup.ts',
            'tests/ui/bridge-setup',
        ],
        groups: ['bridgeSetup'],
    },
    { id: 'bridge-account-route-tests', prefixes: ['tests/app/bridge-account-route-drift'], groups: ['sdk'] },
    {
        id: 'native-source-fixture',
        prefixes: ['tests/pi/native-source-', 'tests/app/startup-native.test.mjs', 'tests/app/bridge-native'],
        groups: ['sdk'],
    },
    {
        id: 'recommended-models',
        prefixes: ['src/pi/recommended-models.ts', 'tests/app/recommended-models.test.mjs'],
        groups: ['unit'],
    },
    { id: 'pi', prefixes: ['src/pi/', 'tests/pi/', 'tests/app/bridge-models'], groups: ['sdk', 'runtime'] },
    {
        id: 'native-discovery-installed',
        prefixes: ['tests/installation/native-discovery.test.mjs', 'tests/installation/native-discovery-guard.mjs'],
        groups: ['nativeDiscoveryInstalled'],
    },
    {
        id: 'scope-absence-tests',
        prefixes: [
            'tests/runtime/scope-absence.test.mjs', 'tests/runtime/native-exec-admission',
            'tests/runtime/start-cancellation.test.mjs', 'tests/runtime/investigation-storage.test.mjs',
        ],
        groups: ['scopeAbsence'],
    },
    {
        id: 'shell-observation-recovery',
        prefixes: ['tests/runtime/shell-observation.test.mjs'],
        groups: ['shellObservationRuntime'],
    },
    // Both rules belong to one owner. Only the command consumer exercises raw check output.
    {
        id: 'known-scope-removal',
        prefixes: ['src/execution/runtime-profile.ts', 'src/execution/container-scope.ts'],
        groups: [...scopeFeedback, 'checkOutputRecovery'],
    },
    {
        id: 'known-scope-removal',
        prefixes: ['src/execution/scope-storage.ts', 'tests/runtime/scope-', 'tests/installation/scope-removal'],
        groups: scopeFeedback,
    },
    {
        id: 'ordinary-fixtures',
        prefixes: ['tests/helpers/temporary-directory.mjs'],
        groups: ['unit', 'ui', 'runtimePreparation', 'sdk', 'sourceNpm', 'ptyReceipts', 'hostedNative'],
    },
    {
        id: 'runtime-selection-tests',
        prefixes: ['tests/app/runtime-application.test.mjs', 'tests/app/startup-activation.test.mjs'],
        groups: ['unit'],
    },
    {
        id: 'runtime-preparation',
        prefixes: [
            'tests/app/runtime-selection-snapshot.test.mjs', 'tests/helpers/docker-context-inspection.mjs',
            'tests/ui/runtime-route-identity.test.mjs', 'tests/app/runtime-operator-environment-worker.mjs',
            'src/ui/preparation-progress.ts', 'tests/ui/runtime-preparation', 'tests/ui/contextual-recovery',
            'tests/installation/installer-interactive', 'tests/installation/bootstrap-interactive',
            'tests/installation/runtime-preparation-package',
        ],
        groups: ['ui', 'runtimePreparation'],
    },
    {
        id: 'runtime-cleanup-fixture',
        prefixes: ['tests/runtime/fixture-cleanup.mjs'],
        groups: ['sdk', 'runtime', 'unit', 'verificationRuntime', 'roleEvidence', 'runtimeIsolation', 'shellObservationRuntime'],
    },
    { id: 'runtime-cleanup-case', prefixes: ['tests/runtime/fixture-cleanup.test.mjs'], groups: ['unit'] },
    {
        id: 'runtime-profile-fixture',
        prefixes: ['tests/runtime/profile.mjs'],
        groups: [
            'cliChangesRuntime', 'cliEntryRuntime', 'runtimeIsolation', 'receiverDelivery', 'changeRuntime', 'verificationRuntime', 'continuationRuntime',
            'interactionRuntime', 'localIntegrationRuntime', 'publicationRuntime', 'hostedRuntime', 'roleEvidence',
            'sdk', 'runtime', 'abruptOwnerSource', 'abruptOwnerInstalled', 'contextAssignmentAbrupt',
            'runtimePreparation', 'sourceDiscoveryInstalled', 'sourceSaveInstalled',
        ],
    },
    { id: 'execution', prefixes: ['src/execution/', 'runtime/', 'tests/runtime/'], groups: ['sdk', 'runtime'] },
    {
        id: 'source-save-shell',
        prefixes: ['src/ui/index.ts', 'src/ui/task-observation.ts', 'src/ui/input-presentation.ts'],
        groups: [
            'noviceDelivery', 'contextRefusalInstalled', 'sourceDiscoveryInstalled', 'sourceSaveInstalled',
            'sourceSaveAdverseTerminalRuntime', 'sourceSaveTerminalRuntime', 'sourceSaveUi',
            'integrationStatusInstalled', 'ui', 'unit',
        ],
    },
    {
        id: 'integration-status-shell',
        prefixes: ['src/ui/locales/'],
        groups: [
            'noviceDelivery', 'localInstalled', 'contextRefusalInstalled', 'sourceSaveUi', 'integrationStatusInstalled',
            'ui', 'unit',
        ],
    },
    {
        id: 'model-context-change-commands',
        prefixes: ['src/ui/change-commands.ts'],
        groups: ['unit', 'ui', 'modelContextUi', 'contextRefusalInstalled', 'developmentAllowanceConsumers'],
    },
    {
        id: 'model-context-details',
        prefixes: ['src/ui/change-result.ts'],
        groups: ['unit', 'ui', 'modelContextUi', 'contextRefusalInstalled'],
    },
    {
        id: 'model-context-ui',
        prefixes: [
            'src/ui/model-context-presentation.ts', 'tests/ui/model-context.test.mjs', 'src/ui/task-presentation.ts',
        ],
        groups: ['unit', 'ui', 'modelContextUi', 'contextRefusalInstalled'],
    },
    {
        id: 'save-discovery-shell',
        prefixes: [
            'tests/ui/readiness-no-execution.mjs', 'src/ui/command-discovery.ts', 'src/ui/i18n.ts', 'src/ui/choices.ts',
        ],
        groups: ['ui', 'unit', 'noviceDelivery'],
    },
    { id: 'ui', prefixes: ['src/ui/', 'tests/ui/', 'src/cli/', 'tests/cli/'], groups: ['ui', 'unit'] },
    {
        id: 'platform',
        prefixes: [
            'src/platform/', 'tests/platform/', 'tests/contributions/catalogue.test.mjs',
            'tests/contributions/discovery.test.mjs', 'tests/normal-hosted/native.test.mjs',
        ],
        groups: ['platform'],
    },
    { id: 'git', prefixes: ['src/effects/', 'tests/effects/'], groups: ['git', 'platform'] },
    {
        id: 'repository-governance-installed',
        prefixes: ['tests/installation/repository.test.mjs'],
        groups: ['repositoryGovernanceInstalled'],
    },
    {
        id: 'integration-installed',
        prefixes: ['tests/installation/integration-records.test.mjs'],
        groups: ['integrationInstalled'],
    },
    {
        id: 'publication-installed',
        prefixes: ['tests/installation/publication-journey.test.mjs', 'tests/installation/publication-native.mjs'],
        groups: ['publicationInstalled'],
    },
    {
        id: 'ordinary-recovery-installed',
        prefixes: ['tests/installation/ordinary-recovery'],
        groups: ['ordinaryRecoveryInstalled'],
    },
    {
        id: 'context-refusal-installed',
        prefixes: ['tests/installation/context-refusal.test.mjs'],
        groups: ['contextRefusalInstalled'],
    },
    {
        id: 'context-refusal-installed-guard',
        prefixes: ['tests/installation/source-discovery-install-guard.mjs'],
        groups: ['sourceDiscoveryInstalled', 'contextRefusalInstalled'],
    },
    {
        id: 'source-discovery-installed',
        prefixes: ['tests/installation/source-discovery.test.mjs'],
        groups: ['sourceDiscoveryInstalled'],
    },
    { id: 'offline-source-runner', prefixes: ['tests/installation/offline-source-runner.test.mjs'], groups: ['unit'] },
    {
        id: 'installation-health-source',
        prefixes: ['src/installation/handshake.ts'],
        groups: ['install', 'installationHealth'],
    },
    {
        id: 'installation-health',
        prefixes: ['tests/installation/handshake-context.test.mjs'],
        groups: ['installationHealth'],
    },
    {
        id: 'installation-fixture-relocation',
        prefixes: ['tests/installation/fixture-relocation.test.mjs'],
        groups: ['fixtureRelocation'],
    },
    {
        id: 'installation-fixture-relocation',
        prefixes: [
            'tests/installation/normal-installed-fixtures.mjs', 'tests/installation/normal-installed-sources.mjs',
            'tests/installation/normal-installed-session.mjs', 'tests/installation/installed-controller-fixture.mjs',
        ],
        groups: relocationFeedback,
    },
    {
        id: 'install',
        prefixes: [
            'tests/installation/bundle-stage.test.mjs',
            'tests/installation/provider-redesign.test.mjs', 'tests/installation/installed-provider-case.mjs',
            'tests/installation/protection.test.mjs', 'tests/installation/derived-reprepare.test.mjs',
            'tests/installation/publication-crash.test.mjs', 'tests/installation/contributions.test.mjs',
            'tests/installation/checkout-denied.test.mjs', 'tests/installation/removal-reinstall.test.mjs',
            'tests/installation/removal-worker.mjs', 'tests/installation/integration.test.mjs',
            'tests/installation/check-amendment-model.mjs', 'tests/installation/workflow.test.mjs',
            'tests/installation/terminal.test.mjs',
            'tests/installation/update-rollback.test.mjs', 'tests/installation/criteria-upgrade.test.mjs',
        ],
        groups: relocationFeedback,
    },
    {
        id: 'installed-terminal',
        prefixes: ['tests/installation/installed-terminal.mjs'],
        groups: installedTerminalFeedback,
    },
    {
        id: 'contribution-installed',
        prefixes: ['tests/installation/contribution-journey.test.mjs'],
        groups: ['contributionInstalled'],
    },
    {
        id: 'source-package-installed',
        prefixes: ['tests/installation/npm-global.test.mjs', 'tests/installation/dogfood-guidance.test.mjs'],
        groups: ['sourcePackageInstalled'],
    },
    {
        id: 'install',
        prefixes: ['tests/installation/fixture-receipts.mjs'],
        groups: [...relocationFeedback, ...managedBundleGroups],
    },
    {
        id: 'installed-feedback',
        prefixes: ['tests/installation/bundle-timeouts.mjs'],
        groups: ['unit', 'fixtureRelocation', 'integrated', ...managedBundleGroups],
    },
    { id: 'install', prefixes: ['src/installation/', 'tests/installation/'], groups: ['install'] },
    {
        id: 'feedback',
        prefixes: ['tools/feedback-process.mjs'],
        groups: [
            ...isolatedCaseFeedback, 'integrated', 'fixtureRelocation', 'scopeRemoval', 'integrationInitialization',
            'integrationStart', 'integrationPreparation', ...managedBundleGroups,
        ],
    },
    {
        id: 'feedback',
        prefixes: [
            'tools/checkout-fixtures.mjs', 'tools/format.mjs', 'tools/feedback-groups.mjs', 'tools/feedback-owners.mjs',
            'tools/feedback-bundle.mjs', 'tools/verify-changed.mjs', 'tests/developer/',
        ],
        groups: ['unit', 'integrated'],
    },
];

// Most tests belong to one declared group. Keep the directory's checks and add
// that group when needed. Ambiguous membership must never depend on group order.
const uniqueTestGroups = new Map();
for (const [group, { tests }] of Object.entries(GROUPS))
    for (const file of tests)
        uniqueTestGroups.set(file, uniqueTestGroups.has(file) ? undefined : group);

// Choose the focused consumer when several rosters include the same test.
// The installed consumers run as dedicated commands outside the focused roster.
const directTestGroups = new Map([
    ['tests/controller/conversation-progress.test.mjs', 'waitActivity'],
    ['tests/controller/local-git-process.test.mjs', 'bridgeSetup'],
    ['tests/pi/input-evidence.test.mjs', 'historicalPlans'],
    ['tests/cli/conversation-pty.py', 'integrated'],
    ['tests/controller/local-integration-case.mjs', 'integrated'],
    ['tests/controller/local-integration-fixture.mjs', 'integrated'],
    ['tests/installation/installed-controller-fixture.mjs', 'integrated'],
    ['tests/installation/normal-installed-fixtures.mjs', 'integrated'],
    ['tests/installation/normal-installed-session.mjs', 'integrated'],
    ['tests/installation/controller-case-worker.mjs', 'integrated'],
    ['tests/installation/workflow-worker.mjs', 'integrated'],
    ['tests/installation/check-amendment-model.mjs', 'integrated'],
    ['tests/installation/claude-foundation.test.mjs', 'integrated'],
    ['tests/installation/integration.test.mjs', 'integrated'],
    ['tests/installation/terminal.test.mjs', 'integrated'],
    ['tests/installation/workflow.test.mjs', 'integrated'],
]);

// These are released chapters. A new file needs an explicit ownership decision.
const guideFiles = new Set([
    'src/app/guide.ts', 'docs/README.md', 'docs/capabilities.md', 'docs/file-context.md', 'docs/goals.md',
    'docs/installation.md', 'docs/integrations.md', 'docs/keybindings.md', 'docs/limits.md',
    'docs/local-development.md', 'docs/managed-changes.md', 'docs/providers.md', 'docs/publications.md',
    'docs/repository-configuration.md', 'docs/repository-contributions.md', 'docs/repository-inspection.md',
    'docs/requirements.md', 'docs/runtime-image.md', 'docs/session-commands.md', 'docs/session-preferences.md',
    'docs/startup.md', 'docs/usage.md', 'docs/work-recovery.md',
]);

export function feedbackOwner(file) {
    if (guideFiles.has(file))
        return { id: 'user-guide', groups: ['userGuide', 'sourcePackageInstalled'] };
    const owner = owners.find(owner => owner.prefixes.some(prefix => file.startsWith(prefix)));
    if (!owner) return;
    const direct = directTestGroups.get(file) ?? uniqueTestGroups.get(file);
    const pinned = Object.hasOwn(installedSourceDigests, file);
    if (!pinned && (!direct || owner.groups.includes(direct))) return owner;
    const groups = new Set(owner.groups);
    if (direct) groups.add(direct);
    if (pinned) groups.add('fixtureRelocation');
    return { ...owner, groups: [...groups] };
}
