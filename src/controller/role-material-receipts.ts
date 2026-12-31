import { parseUniqueJson, wholeJsonFence } from '../workflow/json.js';
import type { nativeRoleMaterial, NativeRoleSource } from '../workflow/native-role-output.js';
import { reviewResolutionInput } from '../workflow/role-input.js';
import type { Role } from '../workflow/types.js';
import { hash } from './change-files.js';
import { rawFindings } from './raw-findings.js';
import { roleMaterialFindings, type RoleMaterialProfile } from './role-material-findings.js';
import type { Store } from './store.js';

export type NativeMaterialSource = Omit<ReturnType<typeof nativeRoleMaterial>['materials'][number], 'raw'> & { rawSha256: string; rawUtf8Bytes: number };
export type SelectedSubmissionReference = { nativeEntryId: string; source: Extract<NativeRoleSource, { kind: 'claude-sdk-tool-submission/v1' }>; rawSha256: string };
type PriorOutput = { id: string; sha256: string };
export type MaterialAssessment =
    | { version: 1; source: NativeMaterialSource }
    | { version: 2; source: NativeMaterialSource; rejectionEntryId: string; coveredOutputs: PriorOutput[] }
    | { version: 3; source: NativeMaterialSource; rejectionEntryId: string; coveredOutputs: PriorOutput[]; selected: SelectedSubmissionReference }
    | { version: 4; source: NativeMaterialSource; coveredOutputs: PriorOutput[] };

type Claims = ReturnType<typeof roleMaterialFindings>['claims'];
type Location = Omit<Claims[number], 'finding'>;
type Launch = { id: string; role: Role };
type Occurrence = { id: string; ordinal: number; work: string; data: string };

/** A captured wire envelope changes JSON location, never the original raw source. */
export function capturedRoleBody(raw: string, role: Role, metadata: Record<string, unknown>): string {
    return (reviewResolutionInput(role, metadata)?.version ?? 0) >= 2 ? wholeJsonFence(raw)?.body ?? raw : raw;
}
export function capturedRawFindings(raw: string | null, role: Role, metadata: Record<string, unknown>) {
    return rawFindings(raw === null ? null : capturedRoleBody(raw, role, metadata));
}
/** Diagnose literal ambiguity from original bytes, never a path or field name
 * contained in a separately reported admission issue. */
export function ambiguousRoleJson(raw: string, role: Role, metadata: Record<string, unknown>): boolean {
    try { parseUniqueJson(capturedRoleBody(raw, role, metadata)); return false; }
    catch { return true; }
}

/** Preserve field order in keys already recorded by earlier producers. */
export function materialAssessmentKey(source: unknown, locations: unknown[], assessment?: MaterialAssessment) {
    return hash({
        source, locations, ...(assessment?.version === 2
            ? { rejectedFormatter: assessment.rejectionEntryId, coveredOutputs: assessment.coveredOutputs }
            : assessment?.version === 3
                ? { rejectedSubmission: assessment.rejectionEntryId, coveredOutputs: assessment.coveredOutputs, selected: assessment.selected }
                : assessment?.version === 4 ? { stoppedSubmissionPrefix: true, coveredOutputs: assessment.coveredOutputs } : {})
    });
}
export function capturedMaterialFindings(raw: string, role: Role, metadata: Record<string, unknown>, formatterArguments = false,
    formatterProfile: RoleMaterialProfile = 1): ReturnType<typeof roleMaterialFindings> {
    const body = capturedRoleBody(raw, role, metadata);
    return roleMaterialFindings(body, role, formatterArguments && body === raw, formatterProfile);
}

function claimIndex(claims: Claims) {
    return new Map(claims.map((claim, position) => {
        const { finding, ...location } = claim;
        return [hash(location), { claim, position }];
    }));
}

/** The caller verifies the carrier and handles the distinct legacy and empty receipts. */
export function orderedMaterialClaims(
    receipt: { materialSources: Record<string, unknown>[]; accountingKey: unknown },
    claims: Claims, refuse: () => never, projection?: unknown
): { source: Record<string, unknown>; claims: Claims } {
    const { findingPath, memberPath, index, ...source } = receipt.materialSources[0]!;
    const locations = receipt.materialSources.map(({ findingPath, memberPath, index }) => ({ findingPath, memberPath, index }));
    const lookup = claimIndex(claims);
    let previous = -1;
    const selected = locations.map(location => {
        const entry = lookup.get(hash(location));
        if (!entry || entry.position <= previous) return refuse();
        previous = entry.position;
        return entry.claim;
    });
    if (receipt.accountingKey !== hash({ source, locations, ...(projection ? { nativeTextProjection: projection } : {}) }) ||
        hash(receipt.materialSources) !== hash(locations.map(location => ({ ...source, ...location }))))
        refuse();
    return { source, claims: selected };
}

function matchesOccurrence(row: Occurrence | undefined, ordinal: number, work: string, launch: Launch, finding: unknown) {
    if (row?.ordinal !== ordinal || row.work !== work) return false;
    const data = JSON.parse(row.data);
    return data.launchId === launch.id && data.role === launch.role && hash(data.finding) === hash(finding);
}

export function matchesRecordedFindings(store: Pick<Store, 'all'>, work: string, launch: Launch, outputId: string, findings: readonly unknown[]) {
    const rows = store.all('SELECT * FROM finding_occurrences WHERE output=? ORDER BY ordinal', outputId);
    return rows.length === findings.length && findings.every((finding, index) => matchesOccurrence(rows[index], index, work, launch, finding));
}

/** Only exact plain receipts from this launch can cover a claim. Assessment chains cannot. */
export function literalMaterialCoverage(store: Pick<Store, 'all'>, work: string, launch: Launch, raw: string,
    source: NativeMaterialSource, claims: Claims) {
    const byLocation = new Map<string, { claim: Claims[number]; occurrence: Occurrence }>();
    const lookup = claimIndex(claims);
    const references: PriorOutput[] = [];
    const rows = store.all("SELECT * FROM role_outputs WHERE launch=? AND status='accounted-intermediate' AND json_extract(data,'$.nativeEntryId')=? ORDER BY rowid",
        launch.id, source.sourceEntryId);
    for (const output of rows) {
        const md = JSON.parse(output.data);
        if (Object.hasOwn(md, 'materialAssessment')) continue;
        if (md.materialSources?.[0]?.selector !== source.selector) continue;
        const refuse = (): never => { throw Error('Rejected formatter prior literal correspondence unavailable'); };
        if (output.raw !== raw || md.protocol !== null || md.nativeSource !== null || md.rawFinalTruncated !== false ||
            md.omittedFindingCount !== 0 || Object.hasOwn(md, 'nativeTextProjection'))
            refuse();
        if (!Array.isArray(md.materialSources) || !Array.isArray(md.harvestedFindings)) refuse();
        const locations: Location[] = md.harvestedFindings.length
            ? md.materialSources.map(({ findingPath, memberPath, index }: Location) => ({ findingPath, memberPath, index }))
            : [];
        if (md.harvestedFindings.length !== locations.length) refuse();
        if (md.accountingKey !== undefined ? md.accountingKey !== hash({ source, locations }) :
            locations.some(location => location.findingPath !== '/findings' || location.memberPath?.length !== 1)) refuse();
        const expectedSources = locations.length ? locations.map((location: object) => ({ ...source, ...location })) : [source];
        if (hash(md.materialSources) !== hash(expectedSources)) refuse();
        const occurrences = store.all('SELECT * FROM finding_occurrences WHERE output=? ORDER BY ordinal', output.id);
        if (occurrences.length !== locations.length) refuse();
        let prior = -1;
        for (const [ordinal, location] of locations.entries()) {
            const key = hash(location), entry = lookup.get(key), occurrence = occurrences[ordinal];
            if (!entry || entry.position <= prior || byLocation.has(key) ||
                !matchesOccurrence(occurrence, ordinal, work, launch, entry.claim.finding) ||
                hash(md.harvestedFindings[ordinal]) !== hash(entry.claim.finding)) return refuse();
            prior = entry.position;
            byLocation.set(key, { claim: entry.claim, occurrence });
        }
        references.push({ id: output.id, sha256: hash([output, occurrences]) });
    }
    return { references, byLocation };
}
