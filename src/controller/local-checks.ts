import type { Store } from './store.js';
import type { ObservationResult } from './types.js';
import { cancelledCapacitySettlement } from './capacity-settlement.js';
import { confirmedProtectionChange } from './protection.js';
import { isPageSize } from '../shared/values.js';
import { workAllowance, workFamilyUnsettled } from './work-recovery.js';
const parse = (raw: string) => {
    if (Buffer.byteLength(raw) > 262144)
        throw Error('Local check record exceeds the supported view bound');
    return JSON.parse(raw);
};
const family = "(CASE WHEN json_valid(w.data) THEN json_extract(w.data,'$.kind')='command-observation' ELSE 1 END)";
function latestCommandRun(store: Store, workId: string, cwd: unknown) {
    const latest = store.one(`SELECT id,phase,reservation,epoch,generation,
        json_extract(data,'$.kind') AS kind,json_extract(data,'$.cwd') AS cwd,
        CASE WHEN json_type(data,'$.raw')='text' THEN json_extract(data,'$.raw') END AS command,
        json_extract(data,'$.profile') AS runtime,json_extract(data,'$.cleanup') AS cleanup,
        CASE WHEN json_type(data,'$.projectProtection')='object' THEN json_extract(data,'$.projectProtection') END AS protection,
        json_extract(data,'$.manifest.digest') AS captureDigest,json_extract(data,'$.resultId') AS resultId,
        CASE WHEN json_type(data,'$.recoveredAt')='integer' THEN json_extract(data,'$.recoveredAt') END AS recoveredAt
        FROM runs WHERE work=? ORDER BY rowid DESC LIMIT 1`, workId);
    if (!latest || latest.kind !== 'command-observation' || typeof latest.command !== 'string' || latest.cwd !== cwd)
        throw Error('Original command run binding unavailable');
    return latest;
}

/** Cancellation and protection edits can advance the epoch without a new attempt or result. */
export function retainedCheckDirectory(store: Store, work: { id: string; generation: number; data: string }): 'work' | 'scratch' {
    const data = JSON.parse(work.data), latest = latestCommandRun(store, work.id, data.cwd);
    if ((data.cwd !== 'work' && data.cwd !== 'scratch') || latest.generation !== work.generation ||
        latest.command !== (data.latestRaw ?? data.raw))
        throw Error('Original command and directory do not match the latest attempt');
    return data.cwd;
}

export function inspectLocalCheck(store: Store, workId: string, busy: (id: string) => boolean) {
    const w = store.one('SELECT * FROM works WHERE id=?', workId);
    if (!w)
        throw Error('Original local check unavailable');
    const data = parse(w.data);
    if (data.kind !== 'command-observation' || typeof data.raw !== 'string' || data.latestRaw !== undefined && typeof data.latestRaw !== 'string' ||
        !['work', 'scratch'].includes(data.cwd) || !store.one('SELECT id FROM projects WHERE id=?', w.project))
        throw Error('Original command check kind/project/inputs unavailable');
    const latest = latestCommandRun(store, workId, data.cwd);
    const command = data.latestRaw ?? data.raw;
    const sameAttempt = latest.generation === w.generation && latest.command === command;
    // Each policy update advances the work epoch once and clears current_result.
    // Cancellation advances it once more, even if the owner repeats the request.
    const cancelled = w.state === 'CANCELLED';
    const advances = w.epoch - latest.epoch - (cancelled ? 1 : 0);
    const change = sameAttempt && w.current_result === null && (w.state === 'INTERRUPTED' || cancelled) && advances > 0 && latest.protection
        ? confirmedProtectionChange(store, w.project, JSON.parse(latest.protection)) : undefined;
    const policyChanged = !!change && change.current - change.previous === advances;
    const clean = ['removed', 'not-allocated'].includes(latest.cleanup);
    const refunded = latest.reservation === 'released' &&
        !!store.one(`${cancelledCapacitySettlement} SELECT lease FROM cancelled WHERE run=?`, workId, latest.id);
    // Restart settles a charged attempt or refunds an exact never-admitted queue entry.
    const recoveredInterruption = latest.phase === 'INTERRUPTED' && sameAttempt &&
        (w.state === 'INTERRUPTED' && latest.epoch === w.epoch || policyChanged) &&
        (latest.reservation === 'consumed' ? Number.isSafeInteger(latest.recoveredAt) && latest.recoveredAt > 0 && clean : refunded);
    const historicalAttempt = policyChanged && latest.phase === 'SETTLED' && clean && (latest.reservation === 'consumed' || refunded);
    const protectionChange = policyChanged && (historicalAttempt || recoveredInterruption) ? change : undefined;
    // Cancellation advances the work epoch before the run settles. Its receipt
    // belongs in check history without promoting it to the work's current result.
    const cancelledAttempt = cancelled && latest.phase === 'SETTLED' && advances === 0 &&
        latest.generation === w.generation && latest.resultId !== w.current_result;
    // An interrupted retry has its own command but may have no output. Keep the
    // preceding receipt tied to its own run, never in place of a settled retry.
    const earlier = recoveredInterruption && w.current_result === null ? store.one(`SELECT id,json_extract(data,'$.resultId') AS resultId
        FROM runs WHERE work=? AND generation<? AND phase='SETTLED' AND json_extract(data,'$.kind')='command-observation'
        ORDER BY rowid DESC LIMIT 1`, workId, latest.generation) : undefined;
    const resultId = cancelledAttempt || historicalAttempt ? latest.resultId : earlier?.resultId ?? w.current_result;
    const result = resultId
        ? store.one("SELECT id,run,json_extract(data,'$.workId') AS workId,json_extract(data,'$.runId') AS runId,json_extract(data,'$.kind') AS kind,json_extract(data,'$.status') AS status,json_extract(data,'$.exitCode') AS exitCode,json_extract(data,'$.actualCwd') AS actualCwd,json_extract(data,'$.cleanup') AS cleanup FROM results WHERE id=? AND work=?",
            resultId, workId)
        : null;
    if (result && (result.workId !== workId || result.runId !== result.run || result.kind !== 'command-observation' || earlier && earlier.id !== result.run))
        throw Error('Original command result binding unavailable');
    if (cancelledAttempt || historicalAttempt) {
        const mustBeCancelled = cancelledAttempt || refunded;
        if (!result || result.run !== latest.id || (mustBeCancelled && result.status !== 'cancelled') ||
            result.cleanup !== latest.cleanup || result.actualCwd !== '/' + data.cwd || latest.command !== command)
            throw Error('Historical command result binding unavailable');
    }
    return {
        workId, projectId: w.project, kind: 'command-observation' as const, command, cwd: data.cwd as 'work' | 'scratch',
        ...(recoveredInterruption ? { recoveredInterruption: true as const } : {}),
        ...(protectionChange ? { protectionChange } : {}),
        state: w.state, epoch: w.epoch, generation: w.generation, sourceId: w.source,
        ...(w.state === 'CANCELLED' ? { cancellationSourceId: store.latestOwnerCancellation(w) } : {}),
        allowance: workAllowance(store, workId), unsettled: workFamilyUnsettled(store, w.lineage, busy), latestRun: latest
            ? {
                runId: latest.id, phase: latest.phase, reservation: latest.reservation, runtime: latest.runtime ? JSON.parse(latest.runtime) : null,
                cleanup: latest.cleanup, captureDigest: latest.captureDigest, resultId: latest.resultId, command: latest.command, cwd: latest.cwd,
                ...(latest.recoveredAt !== null ? { recoveredAt: latest.recoveredAt } : {})
            }
            : null,
        result: result
            ? { resultId: result.id, runId: result.run, status: result.status, exitCode: result.exitCode, actualCwd: result.actualCwd, cleanup: result.cleanup }
            : null
    };
}
export type LocalCheckView = ReturnType<typeof inspectLocalCheck>;

/** Read only the selected receipt and its own command, including after a later interruption. */
export function localCheckOutput(store: Store, view: LocalCheckView) {
    const selected = view.result;
    const row = selected && store.one(`SELECT r.data, json_extract(a.data,'$.raw') AS command
        FROM results r JOIN runs a ON a.id=r.run AND a.work=r.work
        WHERE r.id=? AND r.work=? AND r.run=? AND json_extract(a.data,'$.kind')='command-observation'
        AND json_type(a.data,'$.raw')='text' AND json_extract(a.data,'$.resultId')=r.id`,
        selected.resultId, view.workId, selected.runId);
    const result: ObservationResult | undefined = row && JSON.parse(row.data);
    if (!result || result.kind !== 'command-observation' || result.workId !== view.workId || result.runId !== selected?.runId ||
        typeof result.stdout !== 'string' || typeof result.stderr !== 'string')
        throw Error('Original result/run correspondence is unavailable. Reopen the retained work; no check was started.');
    return { command: row.command as string, result };
}

export function localCheckNeedsRecovery(view: Pick<LocalCheckView, 'state' | 'unsettled' | 'recoveredInterruption' | 'protectionChange'>): boolean {
    return view.unsettled || (view.state === 'INTERRUPTED'
        ? !view.recoveredInterruption && !view.protectionChange : !['DELIVERED', 'BLOCKED', 'CANCELLED'].includes(view.state));
}
export function listLocalChecks(store: Store, projectId: string, options: {
    limit?: number;
    before?: string;
} = {}) {
    const limit = options.limit ?? 25;
    if (Object.keys(options).some(key => !['limit', 'before'].includes(key)) || !isPageSize(limit) ||
        !store.one('SELECT id FROM projects WHERE id=?', projectId))
        throw Error('Select a registered project and a local check page limit from 1 to 100');
    const cursor = options.before === undefined
        ? undefined
        : store.one(`SELECT w.rowid AS position FROM works w WHERE w.id=? AND w.project=? AND ${family}`, options.before, projectId);
    if (options.before !== undefined && !cursor)
        throw Error('Local check cursor is unavailable in this project; reopen the first page');
    const rows = store.all(`SELECT w.id AS workId,w.state AS recordedState,substr(w.data,1,262145) AS data FROM works w WHERE w.project=? AND ${family} ${cursor ? 'AND w.rowid<?' : ''} ORDER BY w.rowid DESC LIMIT ?`,
        projectId, ...cursor ? [cursor.position] : [], limit + 1);
    return {
        checks: rows.slice(0, limit).map(row => {
            try {
                const data = parse(row.data), command = data.latestRaw ?? data.raw;
                if (data.kind !== 'command-observation' || typeof command !== 'string' || !['work', 'scratch'].includes(data.cwd))
                    throw Error();
                return {
                    state: 'RETAINED' as const, workId: row.workId, recordedState: row.recordedState, commandPreview: command.slice(0, 300),
                    cwd: data.cwd as 'work' | 'scratch'
                };
            }
            catch {
                return { state: 'UNAVAILABLE' as const, workId: row.workId, reason: 'Original local check metadata unavailable; no dispatch is offered' };
            }
        }), nextCursor: rows.length > limit ? rows[limit - 1]!.workId : null
    };
}
