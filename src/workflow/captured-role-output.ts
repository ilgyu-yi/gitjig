import type { Role } from './types.js';
import {
    assertSupportedRoleProfile, planningDecisionCarry, adjudicationDecisionReferences, reviewResolutionInput, sourceFitReferencesInput,
    requirementSourceIds as readRequirementSourceIds, planningProposalApproval as readProposalApproval,
    planningVerificationProfile as readPlanningVerificationProfile, historicalBaselineInput as readHistoricalBaselineInput
} from './role-input.js';
import { adjudicationSubjectActions, subjectActionFootprint } from './subject-actions.js';
import { planningRepairProfile } from './planning-repair.js';
import { scopeAmendmentProfile } from './scope-amendment.js';
import { consumerControlExpectsPass } from './verification-contract.js';
import { parseRoleOutput } from './protocol.js';
/** Decode each producer with its original captured decision grammar and identities. */
export function capturedRoleConstraints(role: Role, metadata: Record<string, unknown>) {
    assertSupportedRoleProfile(metadata);
    const decisionCarry = planningDecisionCarry(role, metadata), decisionReferences = adjudicationDecisionReferences(role, metadata);
    const subjectActions = adjudicationSubjectActions(role, metadata), reviewResolution = reviewResolutionInput(role, metadata);
    const planningRepair = planningRepairProfile(role, metadata);
    const scopeAmendment = scopeAmendmentProfile(role, metadata);
    const planningProfile = readPlanningVerificationProfile(role, metadata);
    const historicalBaseline = readHistoricalBaselineInput(role, metadata);
    const sourceFitReferences = sourceFitReferencesInput(role, metadata);
    const sourceIds = sourceFitReferences ? readRequirementSourceIds(metadata) : undefined;
    if (sourceFitReferences && !sourceIds) throw Error('Original source-fit requirement source domain unavailable');
    const approval = sourceFitReferences?.stage === 'planning-adjudication' ? readProposalApproval(role, metadata) : undefined;
    if (approval && !planningProfile) throw Error('Original bound proposal capability unavailable');
    if (subjectActions && metadata.subjectActionCaptureHash !== subjectActionFootprint(role, metadata))
        throw Error('Original subject action capture unavailable');
    return {
        ...(role === 'reviewer' && metadata.stage === 'consumer-control-proposal'
            ? { consumerControlProposal: consumerControlExpectsPass(metadata.consumerControlProposal) ? 'pass' as const : true as const }
            : {}),
        ...(sourceFitReferences ? { sourceFitReferences } : {}), ...(sourceIds ? { sourceIds } : {}), ...(historicalBaseline
            ? {
                historicalBaselineInput: historicalBaseline, planningProfile: planningProfile!,
                criteriaRefresh: {
                    sourceId: historicalBaseline.refresh.sourceId,
                    fromContractsVersion: historicalBaseline.refresh.fromContractsVersion,
                    toContractsVersion: historicalBaseline.refresh.toContractsVersion
                }
            }
            : {}),
        ...(approval && planningProfile
            ? { proposalApproval: approval, planningProfile }
            : {}),
        ...(planningRepair ? { planningRepair } : {}), ...(scopeAmendment ? { scopeAmendment } : {}),
        ...(planningProfile ? { strategyGrammarVersion: planningProfile.version } : {}), ...(decisionCarry ? { decisionCarry } : {}),
        ...(decisionReferences ? { decisionReferences } : {}), ...(subjectActions ? { subjectActions } : {}),
        ...(reviewResolution ? { reviewResolution } : {})
    };
}
/** Invalid capture is an unusable decoder, never legacy grammar or lost raw material. */
export function parseCapturedRoleOutput(raw: string, role: Role, metadata: Record<string, unknown>) {
    try { return parseRoleOutput(raw, role, [], capturedRoleConstraints(role, metadata)); }
    catch { return { value: null, issues: ['Original role carry/decision format unavailable'] }; }
}
