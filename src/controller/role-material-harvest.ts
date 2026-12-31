import { capturedRoleConstraints, parseCapturedRoleOutput } from '../workflow/captured-role-output.js';
import {
    nativeRoleMaterial, nativeRoleSourceMaterialId, readReceivedSubmissionArguments, readRejectedFormatterAttempt,
    readRejectedSubmissionAttempt, readStoppedSubmissionPrefix, readTerminatedFormatterPrefix, readUnownedNativeMaterials,
    unownedNativeSelector, type NativeRoleIntentReceipt, type NativeRoleMaterial
} from '../workflow/native-role-output.js';
import { nativeRoleEntries } from '../workflow/native-role-records.js';
import type { Role, RoleExecution } from '../workflow/types.js';
import { hash } from './change-files.js';
import { readSelectedRoleOutput } from './history.js';
import { nativeTextFindingProjection, settledFormatterPrefixWithoutFindings, type NativeTextFindingRegion } from './role-material-findings.js';
import {
    capturedMaterialFindings, capturedRawFindings, literalMaterialCoverage, matchesRecordedFindings,
    materialAssessmentKey, type MaterialAssessment
} from './role-material-receipts.js';
import type { Store } from './store.js';

type Entry = Parameters<typeof nativeRoleMaterial>[0][number];
type MaterialStore = Pick<Store, 'one' | 'all'>;
interface Trace {
    work: string;
    launchId: string;
    role: Role;
    entries: Entry[];
    execution: Pick<RoleExecution, 'nativeSource' | 'nativeCheckpoint' | 'nativeSessionId' | 'rawFinal' | 'rawFinalTruncated' | 'protocol'>;
    selected: string | null;
    settledPrefixCheckpoint?: string | undefined;
}
interface Source {
    id: string;
    raw: string;
    findings: unknown[];
    materialSources?: unknown[];
    accountingKey?: string;
    retainEmpty?: boolean;
    nativeTextProjection?: { version: 1; source: unknown; region: NativeTextFindingRegion };
    materialAssessment?: MaterialAssessment;
}
interface PriorMaterial {
    role: Role;
    protocol: null;
    rawFinal: string;
    rawFinalTruncated: false;
    nativeEntryId: string;
    accountingKey: string;
    harvestedFindings: unknown[];
    omittedFindingCount: 0;
    materialSources: unknown[];
}

const diagnosticLimit = 64;
type Issue = { entryId: string; reason: string };

class Extraction {
    readonly issues: Issue[] = [];
    count = 0;

    report(entryId: string, reason: string) {
        this.count++;
        if (this.issues.length < diagnosticLimit) this.issues.push({ entryId, reason });
    }

    include({ count, sample }: { count: number; sample: Issue[] }) {
        this.count += count;
        this.issues.push(...sample.slice(0, diagnosticLimit - this.issues.length));
    }
}

interface Capture extends Trace {
    store: MaterialStore;
    intent: Entry;
    launchData: Record<string, unknown> & { stage?: string; nativeRoleIntent?: NativeRoleIntentReceipt };
    extraction: Extraction;
}

// Missing original session evidence prevents a proof. The receipt reader still retains the bytes.
function originalSession(execution: Trace['execution']) {
    if (typeof execution.nativeSessionId !== 'string') throw Error('Original role session unavailable');
    return execution.nativeSessionId;
}

function originalBinding({ execution, launchId, role, launchData }: Capture) {
    const intent = launchData?.nativeRoleIntent;
    if (!intent) throw Error('Original dispatch intent unavailable');
    return { sessionId: originalSession(execution), launchId, role, intent };
}

function appendMaterial(index: Map<string, NativeRoleMaterial[]>, key: string, material: NativeRoleMaterial) {
    const group = index.get(key);
    if (group) group.push(material);
    else index.set(key, [material]);
}

/** Establish which representations of the selected response already have a proven owner. */
function groupSources(capture: Capture) {
    const { store, intent, role, entries, execution, launchId, launchData, selected, extraction } = capture;
    const declaredSubmission = intent.data.request.version === 3 && intent.data.request.carrier === 'tool-submission/v1';
    const declaredNarrativeRole = intent.data.request.version === 2 && intent.data.request.carrier === 'assistant-json/v1' || declaredSubmission;
    const argumentSelector = declaredSubmission ? 'submission-arguments' : 'formatter-arguments';
    // These records are projections of the original SDK trace. Derive on
    // recovery too: a crash need not have reached materialization.
    const { materials: original, diagnostics } = nativeRoleMaterial(entries, intent.id), proof = execution.nativeSource;
    const prefixConflicts = diagnostics.prefix.sources;
    extraction.include(diagnostics.extraction);
    const argument = proof && entries.find(e => e.id === nativeRoleSourceMaterialId(proof));
    // Selection alone does not prove that the flat final collector owns
    // every literal claim in the original formatter envelope.
    let selectedProven = false, terminalAlias: string | null = null;
    const flat = capturedRawFindings(execution.rawFinal ?? null, role, launchData ?? {});
    const decoded = typeof execution.rawFinal === 'string' ? parseCapturedRoleOutput(execution.rawFinal, role, launchData ?? {}) : null;
    const selectedRead = typeof execution.rawFinal === 'string' ? capturedMaterialFindings(execution.rawFinal, role, launchData ?? {}) : null;
    // A strict unique, closed role root already proves its complete
    // claim domain. Do not impose malformed-envelope node bounds on it.
    const selectedCovered = flat.complete && (decoded?.value && hash(decoded.value.findings) === hash(flat.findings) ||
        selectedRead?.complete && selectedRead.claims.every(claim => claim.findingPath === '/findings' && claim.memberPath.length === 1) &&
        hash(selectedRead.claims.map(claim => claim.finding)) === hash(flat.findings));
    if (proof && selected) {
        try {
            selectedProven = !!execution.nativeCheckpoint?.leafId && !execution.rawFinalTruncated && typeof execution.rawFinal === 'string' &&
                readSelectedRoleOutput(entries, {
                    entryId: selected, sessionId: originalSession(execution), launchId, role,
                    checkpointLeafId: execution.nativeCheckpoint.leafId,
                    ...(launchData?.nativeRoleIntent !== undefined ? { nativeIntent: launchData.nativeRoleIntent } : {}),
                    ...(launchData?.stage !== undefined ? { stage: launchData.stage } : {})
                }, proof) === execution.rawFinal;
        } catch { /* Unproven selection retains all original material. */ }
        if (!selectedProven) {
            extraction.report(selected, 'Original selected native role provenance unavailable');
        } else if (decoded?.value && execution.protocol && hash(decoded.value) === hash(execution.protocol)) {
            terminalAlias = proof.kind === 'claude-sdk-assistant-json/v1' ? execution.rawFinal : JSON.stringify(decoded.value);
        }
    }
    const isSelectedMaterial = (material: NativeRoleMaterial) => selectedProven && !!proof &&
        material.selector === argument?.data.selector && material.sourceEntryId === argument?.data.sourceEntryId &&
        (proof.kind === 'claude-sdk-assistant-json/v1' || material.toolUseId === argument?.data.toolUseId);
    const textProjection = selectedProven && proof?.kind === 'claude-sdk-assistant-json/v1' && typeof execution.rawFinal === 'string'
        ? nativeTextFindingProjection(execution.rawFinal, role) : undefined;
    const projectionReceipt = textProjection?.region ? { version: 1 as const, source: proof, region: textProjection.region } : undefined;
    const unownedProofs = new Map<string, NativeRoleMaterial>();
    if (original.some(material => unownedNativeSelector(material.selector))) {
        try {
            for (const material of readUnownedNativeMaterials(entries, originalBinding(capture)))
                unownedProofs.set(JSON.stringify([material.sourceEntryId, material.selector]), material);
        } catch { /* Exact public source proof is required separately from byte retention. */ }
    }
    const stoppedSubmissionProofs = new Map<string, NativeRoleMaterial>();
    if (declaredSubmission && execution.nativeCheckpoint?.leafId) for (const material of original) {
        if (material.selector !== 'submission-arguments' || material.complete !== false || material.invalid !== true) continue;
        try {
            const proved = readStoppedSubmissionPrefix(entries,
                { ...originalBinding(capture), checkpointLeafId: execution.nativeCheckpoint.leafId },
                material.sourceEntryId);
            if (hash(proved) === hash(material)) stoppedSubmissionProofs.set(material.sourceEntryId, proved);
        } catch { /* Unproved stopped material remains held, never an empty-claims verdict. */ }
    }
    const aggregateFrames = new Map<string, NativeRoleMaterial[]>();
    for (const material of original) {
        if (!['formatter-arguments', 'submission-arguments', 'stream-text'].includes(material.selector)) continue;
        for (const frame of material.frames ?? []) appendMaterial(aggregateFrames, frame, material);
    }
    const groups = new Map<string, NativeRoleMaterial[]>();
    for (const material of original) {
        // The same original delta can already be a fully covered view
        // in an old invalid-index formatter aggregate. Prove its frame
        // membership and complete literal coverage, never dedup by text.
        const proved = unownedProofs.get(JSON.stringify([material.sourceEntryId, material.selector]));
        const copySelector = material.selector === 'unowned-input-json-delta'
            ? argumentSelector
            : material.selector === 'unowned-text-delta' ? 'stream-text' : null;
        if (copySelector && proved && hash(proved) === hash(material) &&
            aggregateFrames.get(material.sourceEntryId)?.some(other => other.selector === copySelector && other.raw === material.raw)) {
            const read = capturedMaterialFindings(material.raw, role, launchData ?? {});
            if (read.complete && (copySelector === argumentSelector || read.claims.every(claim => claim.findingPath === '/findings' && claim.memberPath.length === 1)))
                continue;
        }
        if (selectedProven && proof && (proof.kind === 'claude-sdk-formatter/v1' && material.selector === 'decoded-result-value' &&
            material.sourceEntryId === proof.resultEntryId ||
            selectedCovered && isSelectedMaterial(material))) continue;
        // Only an exact second representation from this proven terminal
        // result can be omitted. Historical accounting stays immutable
        // and must still pass its original correspondence checks.
        if (terminalAlias !== null && proof && material.selector === 'result-text' && material.sourceEntryId === proof.resultEntryId &&
            material.raw === terminalAlias &&
            !store.one("SELECT id FROM role_outputs WHERE launch=? AND status='accounted-intermediate' AND json_extract(data,'$.nativeEntryId')=?",
                launchId, material.sourceEntryId))
            continue;
        // The exact selected Source2 already proves this result string
        // is a transport copy of its original assistant bytes. This is
        // confined to the new partial projection, not arbitrary text.
        if (projectionReceipt && proof && material.selector === 'result-text' && material.sourceEntryId === proof.resultEntryId &&
            material.raw === execution.rawFinal)
            continue;
        appendMaterial(groups, material.sourceEntryId, material);
    }
    return {
        ...capture, groups, proof, selectedProven, isSelectedMaterial, flat, textProjection, projectionReceipt,
        declaredSubmission, declaredNarrativeRole, diagnostics, prefixConflicts, stoppedSubmissionProofs, unownedProofs,
    };
}

type Grouped = ReturnType<typeof groupSources>;

/** Read only the literal claims justified by this carrier and its original native history. */
function readMaterial(group: Grouped, material: NativeRoleMaterial) {
    const { isSelectedMaterial, textProjection, projectionReceipt, intent, declaredSubmission, role, launchData,
        diagnostics, execution, entries, selectedProven, prefixConflicts, settledPrefixCheckpoint } = group;
    const projected = isSelectedMaterial(material) ? textProjection : undefined;
    const nativeTextProjection = projected?.region ? projectionReceipt : undefined;
    // Streamed arguments need their original close. A decoded SDK
    // formatter input is already a whole serialized object.
    // Text carriers retain their separate accounting policy.
    const formatterArguments = intent.data.request.version === 1 &&
        (material.selector === 'formatter-arguments' && material.complete === true || material.selector.startsWith('decoded-formatter-input:'));
    const submissionArguments = declaredSubmission && (material.selector === 'submission-arguments' && material.complete === true || material.selector.startsWith('decoded-submission-input:'));
    const structuredArguments = formatterArguments || submissionArguments;
    let rejectionEntryId: string | undefined;
    let read = projected?.read ?? capturedMaterialFindings(material.raw, role, launchData ?? {}, structuredArguments,
        structuredArguments ? 2 : 1),
        expanded = false;
    if (submissionArguments && material.selector === 'submission-arguments' && !material.invalid &&
        !read.receivedClaimsComplete && !diagnostics.extraction.count && !diagnostics.prefix.count &&
        execution.nativeCheckpoint?.leafId && launchData?.nativeRoleIntent) {
        const received = capturedMaterialFindings(material.raw, role, launchData, true, 'received-submission/v1');
        if (received.receivedClaimsComplete) {
            try {
                const original = readReceivedSubmissionArguments(entries, { ...originalBinding(group), checkpointLeafId: execution.nativeCheckpoint.leafId }, material.sourceEntryId);
                if (hash(original) === hash(material)) read = received;
            } catch { /* Unproved received bytes retain their completeness hold. */ }
        }
    }
    if (formatterArguments && material.selector === 'formatter-arguments' && selectedProven && !isSelectedMaterial(material) &&
        !read.receivedClaimsComplete && execution.nativeCheckpoint?.leafId) {
        try {
            const rejected = readRejectedFormatterAttempt(entries, { ...originalBinding(group), checkpointLeafId: execution.nativeCheckpoint.leafId }, material.sourceEntryId);
            if (hash(rejected.material) === hash(material)) {
                rejectionEntryId = rejected.rejectionEntryId;
                read = capturedMaterialFindings(material.raw, role, launchData ?? {}, true, 3);
            }
        } catch { /* Unknown, foreign or unproved rejected material stays held. */ }
    }
    if (submissionArguments && material.selector === 'submission-arguments' && selectedProven && !isSelectedMaterial(material) &&
        !read.receivedClaimsComplete && execution.nativeCheckpoint?.leafId) {
        try {
            const rejected = readRejectedSubmissionAttempt(entries,
                { ...originalBinding(group), checkpointLeafId: execution.nativeCheckpoint.leafId },
                material.sourceEntryId);
            if (hash(rejected.material) === hash(material)) {
                rejectionEntryId = rejected.rejectionEntryId;
                read = capturedMaterialFindings(material.raw, role, launchData ?? {}, true, 'rejected-submission/v1');
            }
        } catch { /* No original rejected source means no independent-assessment admission. */ }
    }
    if (!read.complete && (prefixConflicts.has(null) || prefixConflicts.has(material.sourceEntryId)))
        read = { ...read, receivedClaimsComplete: false };
    if (settledPrefixCheckpoint && intent.data.request.version === 1 && material.selector === 'formatter-arguments' &&
        !prefixConflicts.has(null) && !prefixConflicts.has(material.sourceEntryId) &&
        settledFormatterPrefixWithoutFindings(material.raw, role)) {
        try {
            const source = readTerminatedFormatterPrefix(entries, { ...originalBinding(group), checkpointLeafId: settledPrefixCheckpoint }, material.sourceEntryId);
            if (hash(source.material) === hash(material)) read = { ...read, receivedClaimsComplete: true, roleAttempt: true };
        } catch { /* Unsupported original source retains its extraction hold. */ }
    }
    if (!read.complete) {
        const decoded = parseCapturedRoleOutput(material.raw, role, launchData ?? {}),
            flat = capturedRawFindings(material.raw, role, launchData ?? {});
        if (decoded.value && flat.complete && hash(decoded.value.findings) === hash(flat.findings)) {
            // Unique closed role decoding proves exact root
            // locations without enlarging malformed-input bounds.
            read = {
                complete: true, receivedClaimsComplete: true, roleAttempt: true,
                claims: flat.findings.map((finding, index) => ({
                    finding, findingPath: '/findings',
                    memberPath: [{ key: 'findings', ordinal: 0 }], index
                }))
            };
            expanded = true;
        }
    }
    return {
        material, read, expanded, nativeTextProjection, rejectionEntryId,
        source: (({ raw, ...source }) => ({ ...source, rawSha256: hash(raw), rawUtf8Bytes: Buffer.byteLength(raw) }))(material)
    };
}

type Reading = ReturnType<typeof readMaterial>;

/** Replay partial receipts before attributing any of their locations to a prior output. */
function priorCoverage(group: Grouped, id: string, materials: NativeRoleMaterial[], reads: Reading[],
    revalidate: (prior: PriorMaterial) => void) {
    const { store, work, launchId, role, launchData, extraction } = group;
    const covered = new Set<string>();
    const legacy = store.all("SELECT * FROM role_outputs WHERE launch=? AND status='accounted-intermediate' AND json_extract(data,'$.nativeEntryId')=? AND json_extract(data,'$.accountingKey') IS NULL",
        launchId, id);
    let legacyValid = true;
    for (const row of legacy) {
        const metadata = JSON.parse(row.data), expectedRaw = materials.length === 1
            ? materials[0]!.raw
            : JSON.stringify({ format: 'native-material/v1', materials });
        const previousClaims = materials.flatMap(material => capturedRawFindings(material.raw, role, launchData ?? {}).findings);
        if (metadata.rawFinalTruncated || metadata.omittedFindingCount || row.raw !== expectedRaw ||
            hash(metadata.materialSources ?? null) !== hash(reads.map(value => value.source)) ||
            hash(metadata.harvestedFindings ?? null) !== hash(previousClaims)) { legacyValid = false; break; }
        if (!matchesRecordedFindings(store, work, { id: launchId, role }, row.id, previousClaims)) {
            legacyValid = false;
            break;
        }
        for (const value of reads) {
            const flat = value.read.claims.filter(claim => claim.findingPath === '/findings');
            const previous = capturedRawFindings(value.material.raw, role, launchData ?? {}),
                decoded = parseCapturedRoleOutput(value.material.raw, role, launchData ?? {});
            const strictFlat = previous.complete && decoded.value && hash(decoded.value.findings) === hash(previous.findings);
            if (!strictFlat && hash(flat.map(claim => claim.finding)) !== hash(previous.findings)) { legacyValid = false; break; }
            for (const claim of flat) covered.add(hash({ source: value.source, memberPath: claim.memberPath, index: claim.index }));
        }
    }
    if (!legacyValid) {
        extraction.report(id, 'Original partial material accounting correspondence unavailable');
        return undefined;
    }
    if (reads.some(value => value.expanded)) {
        const keyed = store.all("SELECT * FROM role_outputs WHERE launch=? AND status='accounted-intermediate' AND json_extract(data,'$.nativeEntryId')=? AND json_extract(data,'$.accountingKey') IS NOT NULL",
            launchId, id);
        type Location = { findingPath: string; memberPath: unknown; index: number };
        const locationKey = (claim: Location) => hash({
            findingPath: claim.findingPath,
            memberPath: claim.memberPath, index: claim.index
        });
        const lookups = reads.map(value => new Map(value.read.claims.map(claim => [locationKey(claim), claim])));
        for (const row of keyed) {
            const metadata = JSON.parse(row.data);
            if (!Array.isArray(metadata.materialSources)) throw Error('Original material accounting source locations unavailable');
            const locations = (metadata.materialSources as Location[]).filter(value => value.findingPath !== undefined)
                .map(({ findingPath, memberPath, index }) => ({ findingPath, memberPath, index }));
            const matches = reads.map((value, index) => ({ ...value, index })).filter(value => hash({ source: value.source, locations }) === metadata.accountingKey);
            if (matches.length !== 1) throw Error('Original material accounting source key changed');
            const value = matches[0]!;
            if (!value.expanded) continue;
            const keys: string[] = locations.map(locationKey), lookup = lookups[value.index]!;
            if (new Set(keys).size !== keys.length || keys.some(key => !lookup.has(key)))
                throw Error('Original material accounting source locations changed');
            const claims = keys.map(key => lookup.get(key)!);
            // Revalidate original rows through the same collector;
            // only proved locations are covered by old partial rows.
            revalidate({
                role, protocol: null, rawFinal: value.material.raw, rawFinalTruncated: false,
                nativeEntryId: id, accountingKey: metadata.accountingKey, harvestedFindings: claims.map(claim => claim.finding),
                omittedFindingCount: 0,
                materialSources: locations.length ? locations.map(location => ({ ...value.source, ...location })) : [value.source]
            });
            for (const claim of claims) covered.add(hash({ source: value.source, memberPath: claim.memberPath, index: claim.index }));
        }
    }
    return covered;
}

function uncoveredMaterial(group: Grouped, id: string, value: Reading, covered: ReadonlySet<string>): Source {
    const { store, work, launchId, selected, declaredSubmission, declaredNarrativeRole, flat, isSelectedMaterial,
        unownedProofs, stoppedSubmissionProofs, prefixConflicts, selectedProven, proof, execution, extraction } = group;
    const { material, read, source, nativeTextProjection, rejectionEntryId } = value;
    const unowned = unownedNativeSelector(material.selector);
    let unownedProven = false;
    if (unowned) {
        const proved = unownedProofs.get(JSON.stringify([id, material.selector]));
        unownedProven = !!proved && hash(proved) === hash(material);
        if (!unownedProven) {
            extraction.report(id, 'Unowned public source provenance unavailable');
        }
    }
    // A declared JSON-text role can fail with a wrapped or partial
    // role root. Preserve its bounded literal claims just as for
    // formatter arguments; this grants no selected-output authority.
    const formatter = unowned || material.selector === 'formatter-arguments' ||
        material.selector.startsWith('decoded-formatter-input:') || material.selector === 'decoded-result-value' ||
        declaredSubmission && (material.selector === 'submission-arguments' || material.selector.startsWith('decoded-submission-input:')) ||
        declaredNarrativeRole && read.roleAttempt &&
        (material.selector.startsWith('assistant-text:') || material.selector === 'stream-text' || material.selector === 'result-text');
    const literal = formatter ? read.claims : read.claims.filter(claim => claim.findingPath === '/findings');
    let rootIndex = 0, rootPrefix = true;
    let claims = literal.filter(claim => {
        // The legacy flat collector retains only a prefix when a
        // later array is incomplete. Match direct-root locations
        // in order; an equal nested value is never covered.
        if (isSelectedMaterial(material) && claim.findingPath === '/findings' && claim.memberPath.length === 1) {
            const owned = rootPrefix && rootIndex < flat.findings.length && hash(claim.finding) === hash(flat.findings[rootIndex]);
            rootIndex++;
            if (owned) return false;
            rootPrefix = false;
        }
        return !covered.has(hash({ source, memberPath: claim.memberPath, index: claim.index }));
    });
    // Complete rejected public bytes can require semantic diagnosis even
    // when their findings member is malformed. Custody supplies no
    // empty-claims verdict and never validates the role protocol.
    let materialAssessment: MaterialAssessment | undefined;
    if (!read.complete && Buffer.byteLength(material.raw) <= 128 * 1024 && Buffer.from(material.raw).toString('utf8') === material.raw) {
        if (unownedProven) materialAssessment = { version: 1, source };
        else if (stoppedSubmissionProofs.has(material.sourceEntryId)) materialAssessment = { version: 4, source, coveredOutputs: [] };
        else if (!read.receivedClaimsComplete && rejectionEntryId && !prefixConflicts.has(null) &&
            !prefixConflicts.has(material.sourceEntryId)) {
            if (!declaredSubmission) materialAssessment = { version: 2, source, rejectionEntryId, coveredOutputs: [] };
            else if (material.selector === 'submission-arguments' && selectedProven && selected &&
                proof?.kind === 'claude-sdk-tool-submission/v1')
                materialAssessment = {
                    version: 3, source, rejectionEntryId, coveredOutputs: [],
                    selected: { nativeEntryId: selected, source: proof, rawSha256: hash(execution.rawFinal) }
                };
        }
    }
    if (materialAssessment?.version === 2 || materialAssessment?.version === 3 || materialAssessment?.version === 4) {
        const prior = literalMaterialCoverage(store, work, store.one('SELECT * FROM role_launches WHERE id=?', launchId),
            material.raw, source, read.claims);
        materialAssessment.coveredOutputs = prior.references;
        claims = claims.filter(({ finding, ...location }) => !prior.byLocation.has(hash(location)));
    }
    if (formatter && !read.receivedClaimsComplete && !materialAssessment) {
        extraction.report(id, declaredSubmission && (material.selector === 'submission-arguments' || material.selector.startsWith('decoded-submission-input:'))
            ? 'Original submission envelope or literal findings are incomplete or unsupported'
            : 'Original formatter envelope or literal findings are incomplete or unsupported');
    }
    const locations = claims.map(({ finding, ...location }) => location);
    return {
        id, raw: material.raw, findings: claims.map(claim => claim.finding),
        materialSources: locations.length ? locations.map(location => ({ ...source, ...location })) : [source],
        accountingKey: nativeTextProjection
            ? hash({ source, locations, nativeTextProjection })
            : materialAssessmentKey(source, locations, materialAssessment),
        retainEmpty: formatter && !read.complete,
        ...(nativeTextProjection ? { nativeTextProjection } : {}), ...(materialAssessment ? { materialAssessment } : {})
    };
}

/** Recovery uses the same original entries as a live response. The controller owns all writes. */
export function harvestRoleMaterial(store: MaterialStore, trace: Trace, revalidate: (prior: PriorMaterial) => void) {
    const { launchId, role, entries, selected } = trace;
    const intent = entries.find(e => e.type === 'custom' && e.customType === nativeRoleEntries.intent &&
        e.data?.request?.binding?.launchId === launchId && e.data?.request?.binding?.role === role);
    const sources: Source[] = [];
    const extraction = new Extraction();
    const launch = store.one('SELECT data FROM role_launches WHERE id=?', launchId);
    const launchData = launch && JSON.parse(launch.data);
    try { capturedRoleConstraints(role, launchData ?? {}); }
    catch {
        extraction.report(selected ?? launchId, 'Original role carry format unavailable');
    }
    if (intent) {
        const group = groupSources({ ...trace, store, intent, launchData, extraction });
        for (const [id, materials] of group.groups) {
            const reads = materials.map(material => readMaterial(group, material));
            const covered = priorCoverage(group, id, materials, reads, revalidate);
            if (!covered) continue;
            for (const value of reads) sources.push(uncoveredMaterial(group, id, value, covered));
        }
    } else for (const entry of entries) {
        if (entry.type !== 'message' || entry.message.role !== 'assistant' || entry.id === selected) continue;
        const raw = typeof entry.message.content === 'string'
            ? entry.message.content
            : (entry.message.content as { type: string; text?: string }[]).filter(item => item.type === 'text').map(item => item.text).join('\n');
        sources.push({ id: entry.id, raw, findings: capturedRawFindings(raw, role, launchData ?? {}).findings });
    }
    return { sources, extractionIssueCount: extraction.count, extractionIssues: extraction.issues };
}
