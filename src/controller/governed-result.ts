import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { recordedResultSummary } from './change-result.js';
import type { ChangeResultView } from './change-types.js';
import { parseUniqueJson } from '../workflow/json.js';
import { maximumTextBytes, operationalDefaults } from '../app/operational-limits.js';

export const governedDetailBytes = 16 * 1024 * 1024;
export const governedChunkBytes = 1024 * 1024;
// Reader format bounds are independent of today's owner-selected write limit.
export const governedChunkedDetailBytes = 2 ** 31 - 2;
export const governedIndexBytes = 1024 * 1024;
interface SingleDetailReference {
    kind: 'governed-work-detail/v1';
    sha256: string;
    bytes: number;
}
interface ChunkedDetailReference {
    kind: 'governed-work-detail/v2';
    sha256: string;
    bytes: number;
    indexSha256: string;
    indexBytes: number;
}
export type GovernedDetailReference = SingleDetailReference | ChunkedDetailReference;
interface ArtifactReference { sha256: string; bytes: number; name: string }
interface DetailArtifact { reference: ArtifactReference; content: Buffer }
interface ObservationIdentity { workId: string; epoch: number; phase: string; reviewReady: boolean }
interface DetailIndex {
    version: 2;
    identity: ObservationIdentity;
    sha256: string;
    bytes: number;
    chunks: {sha256: string; bytes: number}[];
}
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const object = (value: unknown): Record<string, any> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Governed observation unavailable');
    return value as Record<string, any>;
};
const rootPath = (home: string) => path.join(home, 'artifacts');
async function rootIdentity(home: string) {
    const root = rootPath(home);
    const stat = await fs.lstat(root);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || await fs.realpath(root) !== root)
        throw Error('Governed detail requires the original private artifact root');
    return `${stat.dev}:${stat.ino}`;
}
const exact = (value: Record<string, any>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
const validHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
function reference(value: unknown): GovernedDetailReference {
    const ref = object(value);
    if (!validHash(ref.sha256) || !Number.isSafeInteger(ref.bytes) || ref.bytes < 1 ||
        !(ref.kind === 'governed-work-detail/v1' && ref.bytes <= governedDetailBytes ||
          ref.kind === 'governed-work-detail/v2' && exact(ref,['kind','sha256','bytes','indexSha256','indexBytes']) &&
          ref.bytes > governedDetailBytes && ref.bytes <= governedChunkedDetailBytes && validHash(ref.indexSha256) &&
          Number.isSafeInteger(ref.indexBytes) && ref.indexBytes > 0 && ref.indexBytes <= governedIndexBytes))
        throw Error('Governed detail reference unavailable');
    return ref as GovernedDetailReference;
}
const singleArtifact = (ref: SingleDetailReference): ArtifactReference => ({...ref,name:'governed-detail-' + ref.sha256 + '.json'});
const indexArtifact = (ref: ChunkedDetailReference): ArtifactReference => ({sha256:ref.indexSha256,bytes:ref.indexBytes,name:'governed-detail-index-' + ref.indexSha256 + '.json'});
const chunkArtifact = (ref: {sha256:string;bytes:number}): ArtifactReference => ({...ref,name:'governed-detail-chunk-' + ref.sha256 + '.bin'});
/** Every operation is joined before the observed deadline is reported. */
async function readArtifact(home: string, ref: ArtifactReference, validate: () => void, expectedRoot: string) {
    const check = artifactCheck(validate);
    check();
    const root = await rootIdentity(home); check();
    if (root !== expectedRoot) throw Error('Governed detail artifact root changed');
    const file = path.join(rootPath(home), ref.name);
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        check();
        const stat = await handle.stat(); check();
        if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size !== ref.bytes) throw Error('Governed detail file identity unavailable');
        const buffer = Buffer.alloc(ref.bytes + 1);
        let length = 0;
        while (length < buffer.length) {
            const read = await handle.read(buffer, length, buffer.length - length, length); check();
            if (!read.bytesRead) break;
            length += read.bytesRead;
        }
        const bytes = buffer.subarray(0, length);
        const after = await handle.stat(); check();
        if (after.dev !== stat.dev || after.ino !== stat.ino || after.size !== stat.size || bytes.length !== ref.bytes || digest(bytes) !== ref.sha256 || await rootIdentity(home) !== root)
            throw Error('Governed detail content changed');
        const current = await fs.lstat(file); check();
        if (current.dev !== stat.dev || current.ino !== stat.ino || current.isSymbolicLink()) throw Error('Governed detail path changed');
        return bytes;
    } finally { await handle.close(); check(); }
}

function artifactCheck(validate: () => void) {
    const deadline = performance.now() + operationalDefaults.artifactTimeoutMs;
    return () => { validate(); if (performance.now() > deadline) throw Error('Governed detail artifact IO budget exceeded'); };
}
function identity(value: Record<string, any>): ObservationIdentity {
    if (typeof value.workId !== 'string' || !Number.isSafeInteger(value.epoch) || value.epoch < 1 || typeof value.phase !== 'string' || typeof value.reviewReady !== 'boolean')
        throw Error('Governed observation identity unavailable');
    return {workId:value.workId,epoch:value.epoch,phase:value.phase,reviewReady:value.reviewReady};
}
async function readIndex(home: string, ref: ChunkedDetailReference, check: () => void, root: string): Promise<DetailIndex> {
    const bytes = await readArtifact(home,indexArtifact(ref),check,root);
    const index = object(parseUniqueJson(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
    if (!exact(index,['version','identity','sha256','bytes','chunks']) || index.version !== 2 ||
        index.sha256 !== ref.sha256 || index.bytes !== ref.bytes || !Array.isArray(index.chunks) ||
        index.chunks.length !== Math.ceil(ref.bytes/governedChunkBytes) ||
        !exact(object(index.identity),['workId','epoch','phase','reviewReady'])) throw Error('Governed detail index unavailable');
    identity(index.identity);
    let total = 0;
    for (let i=0;i<index.chunks.length;i++) {
        const chunk = object(index.chunks[i]);
        const expected = Math.min(governedChunkBytes,ref.bytes-total);
        if (!exact(chunk,['sha256','bytes']) || !validHash(chunk.sha256) || chunk.bytes !== expected)
            throw Error('Governed detail chunk roster unavailable');
        total += chunk.bytes;
    }
    if (total !== ref.bytes) throw Error('Governed detail chunk roster unavailable');
    return index as DetailIndex;
}
/** Exact reconstruction is available for bounded archival consumers. Native pages
 * use the authenticated index and at most two chunks, not this whole-history read. */
export async function readGovernedDetail(home: string, value: unknown, validate: () => void = () => {}) {
    const ref = reference(value);
    if (ref.bytes > maximumTextBytes) throw Error('Whole governed detail exceeds this runtime text capacity; use scoped detail pages');
    validate();
    const root = await rootIdentity(home);
    validate();
    let bytes: Buffer;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    if (ref.kind === 'governed-work-detail/v1') {
        bytes = await readArtifact(home, singleArtifact(ref), validate, root);
        decoder.decode(bytes);
    } else {
        const index = await readIndex(home, ref, validate, root);
        const chunks: Buffer[] = [];
        for (const chunk of index.chunks) chunks.push(await readArtifact(home, chunkArtifact(chunk), validate, root));
        bytes = Buffer.concat(chunks, ref.bytes);
        if (digest(bytes) !== ref.sha256) throw Error('Governed detail content changed');
        const full = object(JSON.parse(decoder.decode(bytes)));
        if (JSON.stringify(identity(full)) !== JSON.stringify(index.identity)) throw Error('Governed detail publication correspondence differs');
    }
    validate();
    if (await rootIdentity(home) !== root) throw Error('Governed detail artifact root changed');
    validate();
    return bytes;
}
export async function readGovernedDetailWindow(home: string, value: unknown, cursor: number, validate: () => void = () => {}) {
    const ref = reference(value), check = validate;
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor >= ref.bytes) throw Error('Governed detail fingerprint or UTF-8 cursor mismatch');
    check();const root = await rootIdentity(home);check();
    if (ref.kind === 'governed-work-detail/v1') {
        const bytes = await readArtifact(home,singleArtifact(ref),check,root);
        const full = object(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))); check();
        if (await rootIdentity(home) !== root) throw Error('Governed detail artifact root changed');check();
        return {identity:identity(full),bytes,offset:cursor};
    }
    const index = await readIndex(home,ref,check,root), ordinal = Math.floor(cursor/governedChunkBytes);
    const first = await readArtifact(home,chunkArtifact(index.chunks[ordinal]!),check,root);
    const offset = cursor-ordinal*governedChunkBytes;
    const bytes = offset+4096 >= first.length && ordinal+1 < index.chunks.length
        ? Buffer.concat([first,await readArtifact(home,chunkArtifact(index.chunks[ordinal+1]!),check,root)]) : first;
    if (await rootIdentity(home) !== root) throw Error('Governed detail artifact root changed');check();
    return {identity:index.identity,bytes,offset};
}

function encodeDetailArchive(content: Buffer, subject: ObservationIdentity): {detailRef: GovernedDetailReference; artifacts: DetailArtifact[]} {
    const whole = { sha256: digest(content), bytes: content.length };
    if (whole.bytes <= governedDetailBytes) {
        const detailRef: SingleDetailReference = { kind: 'governed-work-detail/v1', ...whole };
        return { detailRef, artifacts: [{ reference: singleArtifact(detailRef), content }] };
    }

    const artifacts: DetailArtifact[] = [];
    for (let start = 0; start < content.length; start += governedChunkBytes) {
        const chunk = content.subarray(start, start + governedChunkBytes);
        artifacts.push({ reference: chunkArtifact({ sha256: digest(chunk), bytes: chunk.length }), content: chunk });
    }
    const index: DetailIndex = {
        version: 2, identity: subject, ...whole,
        chunks: artifacts.map(({ reference: { sha256, bytes } }) => ({ sha256, bytes })),
    };
    const indexContent = Buffer.from(JSON.stringify(index));
    if (indexContent.length > governedIndexBytes) throw Error('Governed detail index exceeds its format bound');
    const detailRef: ChunkedDetailReference = {
        kind: 'governed-work-detail/v2', ...whole, indexSha256: digest(indexContent), indexBytes: indexContent.length,
    };
    artifacts.push({ reference: indexArtifact(detailRef), content: indexContent });
    return { detailRef, artifacts };
}

function compactObservation(full: Record<string, any>, subject: ObservationIdentity, detailRef: GovernedDetailReference) {
    const compact = {
        kind: 'governed-work-observation/v1', ...subject,
        ...(full.recordedResult === undefined ? {} : {recordedResult: recordedResultSummary(full.recordedResult as ChangeResultView)}),
        ownerActivation: full.ownerActivation ?? null, state: full.state ?? null,
        baseVersion: full.baseVersion ?? null, candidateVersion: full.candidateVersion ?? null,
        planVersion: full.planVersion ?? null, verificationVersion: full.verificationVersion ?? null,
        selectedVersions: Object.fromEntries(['baseVersion', 'candidateVersion', 'planVersion', 'verificationVersion'].map(key => {
            const version = Array.isArray(full.versions) ? full.versions.find((entry: any) => entry.id === full[key]) : null;
            return [key, version ? {id: version.id, hash: version.hash} : null];
        })),
        execution: full.execution ?? null, resolution: full.resolution ?? null,
        blocked: Array.isArray(full.blocked) ? [...full.blocked] : [], nextAction: full.nextAction ?? '',
        omitted: {blocked: 0, nextAction: 0, checkIds: 0, reviewLaunchIds: 0},
        selectedEvidence: {selectionIdsDigest: full.selectedEvidence?.selectionIdsDigest ?? null,
            sourceImpactsDigest: full.selectedEvidence?.sourceImpactsDigest ?? null,
            ...(full.selectedEvidence?.verificationStrategyDigest ? {verificationStrategyDigest: full.selectedEvidence.verificationStrategyDigest} : {}),
            checkIds: [...(full.selectedEvidence?.checkIds ?? [])], reviewLaunchIds: [...(full.selectedEvidence?.reviewLaunchIds ?? [])]},
        ...(full.assignmentHold ? {assignmentHold: full.assignmentHold} : {}),
        counts: Object.fromEntries(['versions', 'launches', 'checks', 'occurrences', 'dispositions'].map(key => [key, Array.isArray(full[key]) ? full[key].length : 0])),
        detailRef,
        detailRead: {detail: detailRef.kind, fingerprint: detailRef.sha256, cursor: 0},
        detailInstruction: 'Use recordedResult for the recorded outcome. If a specific necessary fact is missing, read exact detail with this resultId and detailRead. Leave unestablished facts open.',
    };
    const oversized = () => Buffer.byteLength(JSON.stringify(compact)) > 8 * 1024;
    if (oversized() && Buffer.byteLength(JSON.stringify(compact.nextAction)) > 1024) {compact.nextAction = null; compact.omitted.nextAction = 1;}
    const optionalEntries = [
        ['blocked', compact.blocked],
        ['checkIds', compact.selectedEvidence.checkIds],
        ['reviewLaunchIds', compact.selectedEvidence.reviewLaunchIds],
    ] as const;
    for (const [key, entries] of optionalEntries) {
        while (oversized() && entries.length) {
            entries.pop();
            compact.omitted[key]++;
        }
    }
    if (oversized()) {compact.nextAction = null; compact.omitted.nextAction = 1;}
    if (oversized()) throw Error('Compact governed identity envelope unavailable');
    return compact;
}

/** Serialize before the first await: later caller/ledger mutation cannot alter this snapshot. */
export async function prepareGovernedResult(home: string, value: unknown, validate: () => void) {
    const encoded = JSON.stringify(value);
    if (typeof encoded !== 'string') throw Error('Governed detail unavailable');
    const bytes = Buffer.from(encoded);
    if (!bytes.length || bytes.length > operationalDefaults.resultBytes)
        throw Error(`Governed detail exceeds the owner-selected ${operationalDefaults.resultBytes}-byte publication limit; configure GITJIG_RESULT_MAX_BYTES before continuing the original work`);
    const full = object(JSON.parse(encoded));
    const subject = identity(full);
    const { detailRef, artifacts } = encodeDetailArchive(bytes, subject);
    const compact = compactObservation(full, subject, detailRef);

    validate();
    const root = await rootIdentity(home);
    validate();
    for (const { reference, content } of artifacts) await writeArtifact(home, reference, content, validate, root);
    if (detailRef.kind === 'governed-work-detail/v2') {
        // The index is published last, but a previous chunk can disappear while
        // later IO is pending. Verify the complete ordered archive once before
        // returning the observation; native page reads remain local to a window.
        const finalIndex = await readIndex(home, detailRef, validate, root);
        const complete = createHash('sha256');
        for (const chunk of finalIndex.chunks) complete.update(await readArtifact(home, chunkArtifact(chunk), validate, root));
        if (complete.digest('hex') !== detailRef.sha256) throw Error('Governed detail content changed');
    }
    if (await rootIdentity(home) !== root) throw Error('Governed detail artifact root changed');
    validate();
    return compact;
}

async function writeArtifact(home: string, ref: ArtifactReference, bytes: Buffer, validate: () => void, expectedRoot: string) {
    const check = artifactCheck(validate);
    check();
    const root = await rootIdentity(home); check();
    if (root !== expectedRoot) throw Error('Governed detail artifact root changed');
    const file = path.join(rootPath(home), ref.name);
    const temporary = path.join(rootPath(home), '.governed-detail-' + randomUUID());
    const handle = await fs.open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    let identity: Awaited<ReturnType<typeof handle.stat>> | undefined, failure: unknown, failed = false;
    try {
        try { identity = await handle.stat(); check(); await handle.writeFile(bytes); check(); await handle.sync(); check(); }
        catch (error) { failure = error; failed = true; }
        try { await handle.close(); }
        catch (error) { failure = failed ? new AggregateError([failure, error], 'Governed detail write and close failed') : error; failed = true; }
        if (failed) throw failure;
        check();
        try { await fs.link(temporary, file); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
        check();
    } catch (error) { failure = error; failed = true; }
    finally {
        try {
            const current = await fs.lstat(temporary);
            if (!identity || current.dev !== identity.dev || current.ino !== identity.ino || await rootIdentity(home) !== root)
                throw Error('Governed temporary detail identity changed; original retained');
            await fs.unlink(temporary);
        } catch (error) {
            failure = failed ? new AggregateError([failure, error], 'Governed detail preparation and temporary cleanup failed') : error;
            failed = true;
        }
    }
    if (failed) throw failure;
    check();
    await readArtifact(home, ref, check, expectedRoot);
    check();
}
