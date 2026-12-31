import { isDelegationLimit } from '../shared/delegation.js';
import { grantBytes } from './grant-renewals.js';
import { integrationGrantHistory } from './integration-grant-history.js';
import { isReceiverLiteral } from './integration-registration-input.js';
import { mergeGrantHistory } from './merge-grant-history.js';
import { ownerRootActivation, type OwnerRootProfile } from './owner-activation.js';
import { boundedSqlText } from './sql-bounds.js';
import type { Store } from './store.js';

interface Target {
    kind: 'branch' | 'pr-handoff';
    projectId: string;
    targetId: string;
    operationLimit: number;
}
type Usage = { used: number; remaining: number; currentEpoch: boolean };
export type GoalStartupGrants =
    | { state: 'pending'; inputId: string; targets: Target[] }
    | { state: 'recorded'; workId: string; targets: (Target & { usage: Usage | null })[] }
    | { state: 'unavailable' };

/** Project only the two delivery options of a Goal start. Credentials and
 * unrelated owner decisions never belong to this display. */
export function deliveryTargets(profile: OwnerRootProfile) {
    const targets: Target[] = [];
    const ids = new Set<string>();
    for (const [kind, records] of [['branch', profile.integrations], ['pr-handoff', profile.merges ?? []]] as const) {
        for (const { projectId, targetId, operationLimit } of records) {
            if (!isReceiverLiteral(projectId) || !isReceiverLiteral(targetId) || !isDelegationLimit(operationLimit) || ids.has(targetId))
                throw Error('Original delivery target unavailable');
            ids.add(targetId);
            targets.push({ kind, projectId, targetId, operationLimit });
        }
    }
    return targets;
}

function usage(store: Store, work: string, epoch: number, target: Target): Usage | null {
    try {
        const [grant, duplicate] = store.all(`SELECT id,root,target,epoch,${boundedSqlText('data', grantBytes)} AS data
            FROM effect_delegations WHERE root=? AND target=? LIMIT 2`, work, target.targetId);
        const receiver = store.one(`SELECT project,${boundedSqlText('data', 131072)} AS data FROM effect_targets WHERE id=?`, target.targetId);
        if (duplicate || !grant?.data || !receiver?.data || receiver.project !== target.projectId) return null;
        const data = JSON.parse(grant.data), family = JSON.parse(receiver.data).kind ?? 'local-git';
        if ((data.kind ?? 'local-git') !== family || data.mode !== 'ordinary' || data.scope !== 'delegation-lineage' ||
            data.projectId !== target.projectId || data.operationLimit !== target.operationLimit ||
            !Number.isSafeInteger(data.rootEpoch) || data.rootEpoch < 1 || data.rootEpoch > epoch) return null;
        if (target.kind === 'pr-handoff') mergeGrantHistory(store, grant);
        else integrationGrantHistory(store, grant, 'issuer');
        const count = store.one(`SELECT count(*) AS used, count(*) FILTER (WHERE target<>?) AS other
            FROM effect_operations WHERE grant_id=?`, grant.target, grant.id);
        if (count.other || count.used > target.operationLimit) return null;
        return { used: count.used, remaining: target.operationLimit - count.used, currentEpoch: data.rootEpoch === epoch };
    } catch { return null; }
}

/** Use the actual author, even if another Goal now owns the conversation. */
export function authorWork(store: Store, goal: string, conversation: string) {
    const row = store.one(`SELECT r.work FROM goal_attempts a JOIN runs r ON r.id=a.run
        JOIN conversation_inputs i ON i.id=a.input AND i.work=r.work AND i.conversation=a.conversation
        WHERE a.id=(SELECT id FROM goal_attempts WHERE goal=? AND kind='author' ORDER BY ordinal DESC LIMIT 1)
        AND a.conversation=? AND json_extract(r.data,'$.kind')='ordinary-conversation'
        AND json_extract(r.data,'$.conversation')=a.conversation AND json_extract(r.data,'$.initialInputId')=a.input
        AND json_extract(a.data,'$.identity.workId')=r.work AND json_extract(a.data,'$.identity.conversationId')=a.conversation
        AND json_extract(a.data,'$.identity.initialInputId')=a.input AND json_extract(a.data,'$.identity.runId')=r.id`, goal, conversation);
    if (!row) throw Error('Original Goal author work unavailable');
    return row.work as string;
}

export function recordedStartupGrants(store: Store, conversation: string, workId: string): GoalStartupGrants | undefined {
    const work = store.one(`SELECT w.epoch,w.lineage,w.predecessor,${boundedSqlText('w.data', 1048576)} AS data,
        s.conversation,${boundedSqlText('s.origin', 65536)} AS origin FROM works w JOIN sources s ON w.source=s.id WHERE w.id=?`, workId);
    if (!work?.data) return { state: 'unavailable' };
    const data = JSON.parse(work.data), activation = ownerRootActivation(data);
    if (!activation) return;
    const targets = deliveryTargets(activation.profile);
    if (!targets.length) return;
    const issuer = JSON.parse(work.origin);
    if (activation.state !== 'COMPLETE' || work.lineage !== workId || work.predecessor || work.conversation !== conversation ||
        issuer.kind !== 'owner-conversation-input' || issuer.uid !== process.getuid?.() || data.kind !== 'ordinary-conversation' ||
        data.conversation !== conversation || data.delegation?.rootWorkId !== workId || !Number.isSafeInteger(work.epoch))
        return { state: 'unavailable' };
    return { state: 'recorded', workId, targets: targets.map(target => ({ ...target, usage: usage(store, workId, work.epoch, target) })) };
}
