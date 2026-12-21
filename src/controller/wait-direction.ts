import type { Store } from './store.js';
import type { NativeIdentity } from './interaction-types.js';
import { parseUniqueJson } from '../workflow/json.js';
import { originalSteeringRun } from './run-census.js';
import { jsonSha256 } from '../shared/digest.js';
import { jsonByteLength } from '../shared/values.js';

interface AcceptedWaitDirection { version: 1; revision: number; sha256: string }
const object = (value: unknown): any => {
    if (typeof value !== 'string' || Buffer.byteLength(value) > 1024 * 1024) throw Error('WAIT direction evidence unavailable');
    const parsed = parseUniqueJson(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('WAIT direction evidence unavailable');
    return parsed;
};

/** Bind consumed steering to its original run. This acknowledges delivery, not
 * source-fit, changed task authority, goal continuation or a child retry. */
export function captureWaitDirection(store: Store, actor: NativeIdentity, revision: number): AcceptedWaitDirection | undefined {
    if (revision === actor.directionRevision) return;
    if (!Number.isSafeInteger(revision) || revision <= actor.directionRevision || revision - actor.directionRevision > 64)
        throw Error('WAIT direction is outside the original consumed-input boundary');
    const run = originalSteeringRun(store, actor.runId), data = object(run?.data);
    if (run.work !== actor.workId || data.kind !== 'ordinary-conversation' || data.conversation !== actor.conversationId ||
        data.initialInputId !== actor.initialInputId || !Array.isArray(data.routedInputs) || data.routedInputs.length > 64)
        throw Error('WAIT needs the original routed-input census');
    const directions = store.all(`SELECT * FROM conversation_directions WHERE conversation=? AND revision>? AND revision<=?
        AND length(CAST(data AS BLOB))<=65536 ORDER BY revision LIMIT 65`,
        actor.conversationId, actor.directionRevision, revision);
    if (directions.length !== revision - actor.directionRevision) throw Error('WAIT needs every intervening input direction');
    let bytes = 0;
    const seen = new Set<string>();
    const observations = directions.map((direction, index) => {
        const binding = object(direction.data);
        const input = store.one(`SELECT * FROM conversation_inputs WHERE id=? AND length(CAST(data AS BLOB))<=65536
            AND length(CAST(text AS BLOB))<=131072`, binding.inputId);
        const source = input && store.one(`SELECT * FROM sources WHERE id=? AND length(CAST(origin AS BLOB))<=65536
            AND length(CAST(raw AS BLOB))<=524288`, input.source);
        const routes = data.routedInputs.filter((route: any) => route?.inputId === binding.inputId);
        const origin = source && object(source.origin);
        const route = routes[0];
        if (seen.has(binding.inputId) || direction.revision !== actor.directionRevision + index + 1 || binding.affectedWorkId !== actor.workId ||
            binding.affectedRunId !== actor.runId || binding.affectedGeneration !== actor.generation ||
            !input || input.conversation !== actor.conversationId || input.work !== actor.workId || input.generation !== actor.generation ||
            input.state !== 'CONSUMED' || !['steer', 'follow-up'].includes(input.mode) || input.source !== direction.source ||
            !source || source.conversation !== actor.conversationId || origin.kind !== 'owner-conversation-input' || origin.uid !== process.getuid?.() ||
            routes.length !== 1 || route.sourceId !== source.id || route.generation !== actor.generation)
            throw Error('WAIT needs exact same-run consumed owner input');
        seen.add(binding.inputId);
        const captured = object(input.data).context;
        if (captured
            ? jsonSha256(captured) !== jsonSha256(origin.context) || jsonSha256(captured) !== jsonSha256(route.context)
            : source.raw !== input.text || origin.context || route.context)
            throw Error('WAIT consumed input source correspondence changed');
        const evidence = [direction, input, source, route];
        bytes += jsonByteLength(evidence);
        if (bytes > 2 * 1024 * 1024) throw Error('WAIT consumed-input evidence exceeds its bound');
        return evidence;
    });
    return { version: 1, revision, sha256: jsonSha256([actor, data.nativeSessionId, observations]) };
}

/** Legacy waits retain their exact actor direction. Fresh waits can acknowledge
 * already consumed inputs; a later owner direction never inherits that receipt. */
export function acceptedWaitDirection(store: Store, actor: NativeIdentity, metadata: { acceptedWaitDirection?: unknown }): number | undefined {
    try {
        const receipt = metadata.acceptedWaitDirection as AcceptedWaitDirection | undefined;
        if (receipt === undefined) return actor.directionRevision;
        if (receipt?.version !== 1 || typeof receipt.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(receipt.sha256)) return;
        const observed = captureWaitDirection(store, actor, receipt.revision);
        return observed && jsonSha256(observed) === jsonSha256(receipt) ? receipt.revision : undefined;
    } catch { return; }
}
