import type { Store } from './store.js';
import { ownerScopeEvent } from './context-coordination.js';
import { isDirectChangeOwner } from './owner-change-feedback.js';
import { recordedFamilySource, validatedContextOrigin } from './context-origin.js';
import { currentProtectionReset } from './protection.js';
import { boundedSqlString } from './sql-bounds.js';
import { jsonSha256 } from '../shared/digest.js';
import { sameJson } from '../shared/values.js';

export function originalWork(s: Store, id: string, replyToProject?: string) {
    const work = s.one(`SELECT id,source,project,state,lineage,predecessor,epoch,generation,${boundedSqlString('data', 1048576)} AS data FROM works WHERE id=?`, id);
    const historical = replyToProject && work?.project !== replyToProject;
    if (!work?.data || work.state !== (historical ? 'ACTIVE' : 'INTERRUPTED') || !Number.isSafeInteger(work.epoch) || work.epoch < 1 ||
        !Number.isSafeInteger(work.generation) || work.generation < 1)
        throw Error('Select the original work interrupted by the project protection change');
    return work;
}

export function protectionReset(s: Store, work: any) {
    const change = s.one(`SELECT work,base,candidate,plan,verification,phase,epoch,${boundedSqlString('data', 1048576)} AS data
        FROM change_state WHERE work=?`, work.id);
    if (!change?.data || change.epoch !== work.epoch || change.plan !== null || change.verification !== null ||
        !currentProtectionReset(s, work.project, { ...change, data: JSON.parse(change.data) }))
        throw Error('The current protection reset of the original change is unavailable');
    return change;
}

/** A protection reset can block the very project selection needed to inspect
 * the original change. Only its owner can return. All other holds still apply. */
export function protectedProjectReturn(s: Store, cid: string, destination?: string) {
    try {
        const view = s.one(`SELECT c.project,c.generation,v.work,owner.project AS originalProject,${boundedSqlString('v.data', 65536)} AS data
            FROM conversations c JOIN conversation_state v ON v.conversation=c.id JOIN works w ON w.id=v.work
            JOIN works owner ON owner.id=CASE WHEN json_extract(w.data,'$.kind')='ordinary-conversation' THEN w.predecessor ELSE w.id END
            JOIN change_state change ON change.work=owner.id AND change.epoch=owner.epoch
            WHERE c.id=? AND owner.state='INTERRUPTED' AND json_extract(change.data,'$.protectionChange.source') IS NOT NULL`, cid);
        const project = view?.originalProject;
        if (!project || !view.data || view.project === project || destination !== undefined && destination !== project ||
            validatedContextOrigin(s, cid)) return;
        const state = JSON.parse(view.data), transition = state.scopeTransition;
        const event = ownerScopeEvent(s, cid, transition);
        if (!event || transition.projectId !== view.project || transition.toGeneration > view.generation || state.role) return;
        const cursor = originalWork(s, view.work, project);
        const data = JSON.parse(cursor.data);
        const work = data.kind === 'ordinary-conversation'
            ? originalWork(s, recordedFamilySource(s, cursor).edge.sourceWorkId) : cursor;
        if (work.project !== project || data.conversation !== cid || data.assignmentId != null ||
            !isDirectChangeOwner(s, work.id, cid, project)) return;
        const selecting = transition.toGeneration === view.generation && transition.priorWorkId === cursor.id;
        const answered = cursor.project === view.project && transition.priorWorkId === work.id &&
            transition.toGeneration < view.generation && sameJson(data.scopeTransition, transition);
        if (!selecting && !answered) return;
        const reset = protectionReset(s, work);
        return {
            workId: work.id as string, reason: 'governed:' + work.id + ':' + reset.phase,
            fingerprint: jsonSha256([event, view, cursor, work, reset])
        };
    } catch { return; }
}
