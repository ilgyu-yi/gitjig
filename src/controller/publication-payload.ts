import { sealPublicationPayload, type PublicationAction, type PublicationInput } from '../platform/github-publication.js';
import type { CurrentEvidence } from './effect-types.js';

/** The judgment sees the requested comment plus the controller's exact software evidence. */
export function reviewedSummary(action: Extract<PublicationAction, { kind: 'create-comment' }>, evidence: CurrentEvidence) {
    const body = action.body + '\n\nController verification: review-ready (not landed).\nCandidate ' + evidence.candidateDigest + '\nChecks ' + evidence.checkIds.join(', ') + '\nIndependent reviews ' + evidence.reviewLaunchIds.join(', ');
    return { ...action, body };
}

/** Validate both the recorded digest and the original carrier bytes. No transport is opened. */
export function matchesRetainedPayload(input: PublicationInput, recorded: { payloadHash?: unknown; payloadBase64?: unknown }) {
    const sealed = sealPublicationPayload(input);
    return sealed.payloadHash === recorded.payloadHash && Buffer.from(sealed.payloadUtf8).toString('base64') === recorded.payloadBase64;
}
