import { isGitAdministrationComponent } from '../effects/publication-path.js';
import type { RegisterLocalTarget } from './effect-types.js';
import { jsonByteLength } from '../shared/values.js';

export function isReceiverLiteral(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\x00-\x1f\x7f]/u.test(value);
}

type InventoryUse = 'registration' | 'retained';

export function isReceiverLiteralPath(value: unknown, use: InventoryUse): value is string {
    return isReceiverLiteral(value) && !value.includes('\\') &&
        value.split('/').every(part => part && part !== '.' && part !== '..' &&
            // Older registrations excluded only the literal .git component. Inspection must still show their original scope.
            (use === 'retained' ? part.toLowerCase() !== '.git' : !isGitAdministrationComponent(part)));
}

export function hasOnlyRepositoryFields(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).every(key => ['owner', 'repository', 'repositoryId', 'repositoryNodeId', 'visibility'].includes(key));
}

function inventory(paths: unknown, use: InventoryUse) {
    if (!Array.isArray(paths) || !paths.length || paths.length > 100000)
        return;
    const unique = new Set<string>();
    for (const path of paths) {
        if (!isReceiverLiteralPath(path, use) || unique.has(path))
            return;
        unique.add(path);
    }
    return unique;
}

export function receiverInventoryIssue(
    request: Pick<RegisterLocalTarget, 'publicationInventory' | 'authorizedDeltaPaths'>, use: InventoryUse
) {
    const published = inventory(request.publicationInventory, use);
    if (!published)
        return 'publication';
    const authorized = inventory(request.authorizedDeltaPaths, use);
    if (!authorized)
        return 'delta';
    for (const path of authorized)
        if (!published.has(path))
            return 'scope';
}

function fieldIssue(request: RegisterLocalTarget) {
    if (!isReceiverLiteral(request.path))
        return 'receiverPath';
    if (!isReceiverLiteral(request.ref) || !request.ref.startsWith('refs/heads/') || request.ref === 'refs/heads/')
        return 'ref';
    if (typeof request.basisCommit !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(request.basisCommit))
        return 'basis';
    return receiverInventoryIssue(request, 'registration');
}

type InputIssue = 'size' | NonNullable<ReturnType<typeof fieldIssue>>;

/** Request-only validation. Git establishes ref syntax, object format and ancestry at admission. */
export function captureLocalReceiverInput(request: RegisterLocalTarget): { issue: InputIssue } | { request: RegisterLocalTarget } {
    if (jsonByteLength(request) > 131072)
        return { issue: 'size' };
    const captured = structuredClone(request);
    const issue = fieldIssue(captured);
    return issue ? { issue } : { request: captured };
}

export const receiverInputMessage = {
    size: 'Integration target input exceeds the 128 KiB registry limit',
    receiverPath: 'Enter the path of the existing bare receiver',
    ref: 'Enter the full existing branch ref, for example refs/heads/main',
    basis: 'Enter the full pinned basis commit as a 40- or 64-character lowercase Git object ID',
    publication: 'Publication paths require a nonempty inventory of unique literal relative paths',
    delta: 'Authorized delta paths require a nonempty inventory of unique literal relative paths',
    scope: 'Authorized delta must remain within publication inventory',
} as const satisfies Record<InputIssue, string>;
