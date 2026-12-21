import { renderedReadRange } from '../pi/read-range.js';
import path from 'node:path';
import { sourceCatalogue } from './source-catalogue.js';
import { assessedLineCount, sourceScopeVersion } from './source-scope.js';
import { validateSourceDelivery } from './source-delivery.js';
import type { AssessedScope, InputBundle, SourceInput, SourceExposure, ObservedSourceIdentity } from './types.js';
import { sha256 } from '../shared/digest.js';
const MAX_SOURCE_BYTES = 1024 * 1024;
export function validateBundle(bundle: InputBundle): void {
    sourceScopeVersion(bundle.context);
    const deferred = new Set(validateSourceDelivery(bundle).map(manifest => manifest.sourceId));
    const ids = new Set<string>();
    let bytes = 0;
    for (const source of bundle.sources) {
        if (!source.id || !source.version || ids.has(source.id))
            throw new Error('Invalid/duplicate source identity');
        ids.add(source.id);
        for (const p of [source.path, ...(source.toolPath ? [source.toolPath] : [])])
            if (!p || path.isAbsolute(p) || p.split(/[\\/]/).includes('..') || p.includes('\0'))
                throw new Error('Source path must be an owned relative path');
        if (!['base', 'candidate'].includes(source.side) || typeof source.content !== 'string' || source.content.includes('\0') ||
            Buffer.from(source.content).toString('utf8') !== source.content || sha256(source.content) !== source.sha256)
            throw new Error('Source UTF-8/hash mismatch');
        if (!deferred.has(source.id)) bytes += Buffer.byteLength(source.content);
        if (bytes > MAX_SOURCE_BYTES)
            throw new Error('Source bundle exceeds1MiB text profile');
    }
    sourceCatalogue(bundle);
    for (const scope of bundle.requiredScope) {
        const s = bundle.sources.find(s => s.id === scope.sourceId);
        if (!s || !validScope(scope, s, bundle.context))
            throw new Error('Required scope is outside supplied source');
    }
}
function validScope(scope: AssessedScope, source: SourceInput | ObservedSourceIdentity, context: Record<string, unknown>) {
    return Number.isSafeInteger(scope.startLine) && Number.isSafeInteger(scope.endLine) && scope.startLine >= 1 &&
        scope.endLine >= scope.startLine && scope.endLine <= ('content' in source
            ? assessedLineCount(source.content, context)
            : source.lineCount);
}
function receipt(launchId: string, source: SourceInput, startLine: number, endLine: number, producer: 'prompt' | 'read', toolCallId?: string): SourceExposure {
    return {
        launchId, sourceId: source.id, version: source.version, side: source.side, path: source.path, startLine, endLine,
        sourceSha256: source.sha256, rangeSha256: sha256(source.content.split('\n').slice(startLine - 1, endLine).join('\n')), producer,
        ...(toolCallId ? { toolCallId } : {})
    };
}
export function promptExposures(launchId: string, bundle: InputBundle): SourceExposure[] {
    return bundle.sources.filter(s => s.exposeInPrompt).map(s => receipt(launchId, s, 1, s.content.split('\n').length, 'prompt'));
}
/** Deliberately narrow: only successful native text output matching selected
 * source lines after native rendering. Truncated rendering certifies no omitted bytes. */
export function readExposure(launchId: string, source: SourceInput, args: {
    offset?: unknown;
    limit?: unknown;
}, result: unknown, toolCallId: string): SourceExposure | null {
    const range = renderedReadRange(source.content, args, result);
    return range ? receipt(launchId, source, range.startLine, range.endLine, 'read', toolCallId) : null;
}
export function exposureIssues(claims: AssessedScope[], required: AssessedScope[], bundle: InputBundle, exposures: SourceExposure[],
    observed: ReadonlyMap<string, ObservedSourceIdentity> = new Map()): string[] {
    const issues: string[] = [];
    function covered(target: AssessedScope, ranges: AssessedScope[]) {
        let next = target.startLine;
        for (const r of ranges.filter(r => r.sourceId === target.sourceId).sort((a, b) => a.startLine - b.startLine)) {
            if (r.startLine > next)
                break;
            if (r.endLine >= next)
                next = r.endLine + 1;
            if (next > target.endLine)
                return true;
        }
        return false;
    }
    for (const claim of claims) {
        const source = bundle.sources.find(s => s.id === claim.sourceId) ?? observed.get(claim.sourceId);
        if (!source || !validScope(claim, source, bundle.context) ||
            !covered(claim, exposures.filter(e => e.version === source.version && e.sourceSha256 === source.sha256)))
            issues.push(`UNEXPOSED_SCOPE:${claim.sourceId}:${claim.startLine}-${claim.endLine}`);
    }
    for (const need of required)
        if (!covered(need, claims))
            issues.push(`MISSING_REQUIRED_SCOPE:${need.sourceId}:${need.startLine}-${need.endLine}`);
    return issues;
}

/** Measured correction operands, never a replacement receipt or a clamped claim. */
export function exposureFeedback(claims: AssessedScope[], required: AssessedScope[], bundle: InputBundle, exposures: SourceExposure[],
    observed: ReadonlyMap<string, ObservedSourceIdentity>): string {
    const delivery = validateSourceDelivery(bundle);
    const issues = exposureIssues(claims, required, bundle, exposures, observed);
    const selected = [...claims.filter(claim => issues.includes(`UNEXPOSED_SCOPE:${claim.sourceId}:${claim.startLine}-${claim.endLine}`)),
    ...required.filter(need => issues.includes(`MISSING_REQUIRED_SCOPE:${need.sourceId}:${need.startLine}-${need.endLine}`))];
    const diagnostics = selected.slice(0, 12).map(claim => {
        const source = bundle.sources.find(source => source.id === claim.sourceId) ?? observed.get(claim.sourceId);
        const lineCount = source ? 'content' in source ? assessedLineCount(source.content, bundle.context) : source.lineCount : null;
        const ranges = source
            ? exposures.filter(exposure => exposure.sourceId === source.id && exposure.version === source.version && exposure.sourceSha256 === source.sha256)
                .map(exposure => ({ startLine: exposure.startLine, endLine: Math.min(exposure.endLine, lineCount!) }))
                .filter(range => range.endLine >= range.startLine).sort((a, b) => a.startLine - b.startLine)
            : [];
        const merged: { startLine: number; endLine: number }[] = [];
        for (const range of ranges) {
            const last = merged.at(-1);
            if (last && range.startLine <= last.endLine + 1) last.endLine = Math.max(last.endLine, range.endLine);
            else merged.push({ ...range });
        }
        const missing: { startLine: number; endLine: number }[] = [];
        if (source && validScope(claim, source, bundle.context)) {
            let next = claim.startLine;
            for (const range of merged) {
                if (range.endLine < next || range.startLine > claim.endLine) continue;
                if (range.startLine > next) missing.push({ startLine: next, endLine: range.startLine - 1 });
                next = Math.max(next, range.endLine + 1);
            }
            if (next <= claim.endLine) missing.push({ startLine: next, endLine: claim.endLine });
        }
        const omittedAssessment = issues.includes(`MISSING_REQUIRED_SCOPE:${claim.sourceId}:${claim.startLine}-${claim.endLine}`);
        return {
            sourceId: claim.sourceId.slice(0, 512), claimed: { startLine: claim.startLine, endLine: claim.endLine }, assessmentLineCount: lineCount,
            ...(delivery.find(manifest => manifest.sourceId === claim.sourceId)
                ? { readPath: delivery.find(manifest => manifest.sourceId === claim.sourceId)!.path }
                : {}),
            authenticatedRanges: merged.slice(0, 12), omittedRanges: Math.max(0, merged.length - 12),
            missingExposureRanges: missing.slice(0, 12), omittedMissingRanges: Math.max(0, missing.length - 12),
            reason: !source ? 'No authenticated source identity: read the exact staged project source with read.' : !validScope(claim, source, bundle.context)
                ? 'Claim exceeds valid assessment coordinates. Terminal LF is not another physical line under sourceScopeInput version2.'
                : omittedAssessment ? 'Required scope was omitted from assessedScope. Inspect and assess the actual required source before claiming it.'
                    : 'Claim has missing authenticated coverage. Read the missing source ranges; a truncated read certifies no range.'
        };
    });
    const prefix = 'The original role result failed source-exposure admission. Correct the complete RoleOutput once within this same role and remaining request allowance. Preserve actual findings and all other result duties. Do not invent reads, drop required review, or silently change your assessment. These host measurements certify source coordinates and rendered coverage only, not comprehension. ';
    const render = () => prefix + JSON.stringify({ diagnostics, omittedDiagnostics: Math.max(0, selected.length - diagnostics.length) });
    while (Buffer.byteLength(render()) > 16384 && diagnostics.length) diagnostics.pop();
    return render();
}
