import { isOwnerRecoveryReason } from '../shared/delegation.js';
import { parseUniqueJson } from '../workflow/json.js';
import { isDeepStrictEqual as same } from 'node:util';
import type { Store } from './store.js';
import { hash } from './change-files.js';
import { boundedSqlText } from './sql-bounds.js';

export interface GrantRow {
    id: string;
    root: string;
    target: string;
    epoch: number;
    data: string;
}

type GrantData = Record<string, unknown>;

interface RenewalRules {
    sourceKind: 'owner-effect-grant' | 'owner-merge-grant';
    fail(): never;
    object(value: unknown): GrantData;
    matchesRequest(request: GrantData, initial: GrantData): boolean;
}

export const grantBytes = 64 * 1024;
export const grantCandidateLimit = 128;
const renewalBytes = 128 * 1024;
const historyBytes = 1024 * 1024;

/** Bound the caller's original lineage before reading grant payloads. The extra row signals overflow. */
export function grantCandidates(store: Store, ancestors: readonly string[], target: string, grantId?: string) {
    return store.all(`SELECT id,root,target,epoch,${boundedSqlText('data', grantBytes)} AS data
        FROM effect_delegations WHERE target=? AND root IN (SELECT value FROM json_each(?))
        ${grantId === undefined ? '' : 'AND id=?'} ORDER BY rowid LIMIT ${grantCandidateLimit + 1}`,
        target, JSON.stringify(ancestors), ...grantId === undefined ? [] : [grantId]);
}

export function validCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function immutableTerms({ rootEpoch, renewal, ...terms }: GrantData) {
    return terms;
}

/** Trace one previously issued grant back to its original owner source.
 * Callers validate the current grant and supply the original family's source and request rules.
 * The order and raw source bytes are part of the historical fingerprint.
 */
export function readGrantRenewals(store: Store, grant: GrantRow, current: GrantData, rules: RenewalRules) {
    const { object, sourceKind } = rules;
    const fail: () => never = rules.fail;
    let grantEpoch = grant.epoch, data = current;
    const used = store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE grant_id=?', grant.id).n;
    if (!validCount(used) || !validCount(data.operationLimit) || used > data.operationLimit) fail();
    if (!validCount(data.rootEpoch)) fail();
    const epochs = [{ grantEpoch, rootEpoch: data.rootEpoch }];
    const history: unknown[] = [], seen = new Set<string>();
    let bytes = Buffer.byteLength(grant.data), laterUsed = used;

    function readSource(id: string, maxRawBytes: number) {
        const source = store.one(`SELECT id,conversation,${boundedSqlText('origin', grantBytes)} AS origin,
            ${boundedSqlText('raw', maxRawBytes)} AS raw FROM sources WHERE id=?`, id);
        if (!source || source.conversation !== null || typeof source.origin !== 'string' || typeof source.raw !== 'string')
            fail();
        bytes += Buffer.byteLength(source.origin) + Buffer.byteLength(source.raw);
        if (bytes > historyBytes) fail();
        return source;
    }

    while (Object.hasOwn(data, 'renewal')) {
        const pointer = object(data.renewal);
        if (!same(Object.keys(pointer).sort(), ['sourceId', 'version']) || pointer.version !== 1 || typeof pointer.sourceId !== 'string' ||
            !pointer.sourceId || seen.has(pointer.sourceId) || history.length >= 64)
            fail();
        seen.add(pointer.sourceId);
        const source = readSource(pointer.sourceId, renewalBytes);
        const origin = object(parseUniqueJson(source.origin)), event = object(parseUniqueJson(source.raw)), previous = object(event.previous);
        const expected = {
            kind: sourceKind + '-renewal', uid: process.getuid?.(), root: grant.root, grantId: grant.id, targetId: grant.target
        };
        if (!same(origin, JSON.parse(JSON.stringify(expected)))) fail();
        if (!same(Object.keys(event).sort(), ['fromRootEpoch', 'grantId', 'previous', 'reason', 'targetId', 'toRootEpoch', 'used', 'version', 'workId']) ||
            event.version !== 1 || event.grantId !== grant.id || event.workId !== grant.root || event.targetId !== grant.target ||
            !isOwnerRecoveryReason(event.reason) ||
            !validCount(event.used) || event.used > laterUsed)
            fail();
        if (!same(Object.keys(previous).sort(), ['data', 'epoch', 'id', 'root', 'target']) || previous.id !== grant.id ||
            previous.root !== grant.root || previous.target !== grant.target || !validCount(grantEpoch) || grantEpoch < 2 ||
            previous.epoch !== grantEpoch - 1 || typeof previous.data !== 'string' || Buffer.byteLength(previous.data) > grantBytes)
            fail();
        const prior = object(parseUniqueJson(previous.data));
        if (!validCount(data.rootEpoch) || !validCount(prior.rootEpoch) || prior.rootEpoch < 1 || data.rootEpoch <= prior.rootEpoch ||
            event.fromRootEpoch !== prior.rootEpoch || event.toRootEpoch !== data.rootEpoch || !same(immutableTerms(data), immutableTerms(prior)))
            fail();
        epochs.push({ grantEpoch: previous.epoch, rootEpoch: prior.rootEpoch });
        history.push(source);
        laterUsed = event.used;
        grantEpoch = previous.epoch;
        data = prior;
    }
    if (grantEpoch !== 1 || typeof data.source !== 'string' || seen.has(data.source))
        fail();
    const initial = readSource(data.source, grantBytes);
    const origin = object(parseUniqueJson(initial.origin)), request = object(parseUniqueJson(initial.raw));
    if (origin.kind !== sourceKind || origin.uid !== process.getuid?.() || origin.root !== grant.root ||
        request.workId !== grant.root || request.targetId !== grant.target || request.operationLimit !== data.operationLimit ||
        (request.scope ?? 'work') !== data.scope || !rules.matchesRequest(request, data))
        fail();
    return { events: history.length, epochs, fingerprint: hash({ grant, history, initial }) };
}
