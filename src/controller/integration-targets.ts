import path from 'node:path';
import { realpathSync } from 'node:fs';
import type { Store } from './store.js';
import { conflictsWithRegistration, hasCanonicalMissingSuffix, registeredPathsOverlap } from './ownership.js';
import { isPageSize } from '../shared/values.js';
import { hasOnlyRepositoryFields, isReceiverLiteral, receiverInventoryIssue } from './integration-registration-input.js';
export interface IntegrationTargetPage {
    limit?: number;
    before?: string;
    projectId?: string;
}
/** Validate the same receiver family before capturing a startup profile and when consuming it. */
export function branchTargetData(raw: string) {
    const data = JSON.parse(raw);
    if (data.kind != null && !['local-git', 'github-existing-ref'].includes(data.kind))
        throw Error('Branch integration target required. Select a branch ID from gitjig effect targets.');
    if (data.kind == null && (!data.target || typeof data.target.canonicalPath !== 'string' || typeof data.target.ref !== 'string' ||
        typeof data.basisCommit !== 'string'))
        throw Error('Unsupported legacy local target shape');
    return data;
}
const catalogue = `WITH targets AS (SELECT rowid AS position,id,project,CASE WHEN length(CAST(data AS BLOB))<=131072 THEN data ELSE NULL END AS data,CASE WHEN length(CAST(data AS BLOB))<=131072 AND json_valid(data) THEN json_extract(data,'$.kind') ELSE NULL END AS family FROM effect_targets)`;
const sourceTarget = `COALESCE(family='source-snapshot' AND EXISTS(SELECT 1 FROM effect_operations o JOIN effect_delegations g ON g.id=o.grant_id WHERE o.target=targets.id AND g.target=targets.id AND CASE WHEN length(CAST(o.data AS BLOB))<=1048576 AND json_valid(o.data) THEN json_extract(o.data,'$.kind')='source-snapshot' ELSE 0 END AND CASE WHEN length(CAST(g.data AS BLOB))<=65536 AND json_valid(g.data) THEN json_extract(g.data,'$.kind')='source-snapshot' ELSE 0 END),0)=0`;
const scope = "COALESCE(family IN ('github-configuration','native-repository-configuration','github-publication') AND project IS NULL,0)=0 AND COALESCE(family='github-merge',0)=0 AND " + sourceTarget;
function view(store: Store, row: any) {
    const unavailable = {
        state: 'UNAVAILABLE' as const, targetId: row.id as string, projectId: row.project as string | null,
        reason: 'Original bounded integration target identity unavailable; record retained without repair'
    };
    try {
        if (typeof row.data !== 'string' || !isReceiverLiteral(row.project) || !store.one('SELECT id FROM projects WHERE id=?', row.project))
            throw Error();
        const data = JSON.parse(row.data), target = data.target, family = data.kind ?? 'local-git';
        if (!['local-git', 'github-existing-ref'].includes(family) || !target || !isReceiverLiteral(target.ref) || !target.ref.startsWith('refs/heads/'))
            throw Error();
        const keys = family === 'local-git'
            ? ['kind', 'target', 'basisCommit', 'publicationInventory', 'authorizedDeltaPaths', 'ownerUid']
            : ['kind', 'target', 'repository', 'expectedUserId', 'basisCommit', 'publicationInventory', 'authorizedDeltaPaths'];
        if (Object.keys(data).some(key => !keys.includes(key)))
            throw Error();
        const oid = family === 'local-git' && target.objectFormat === 'sha256' ? 64 : 40;
        if (typeof data.basisCommit !== 'string' || !new RegExp('^[a-f0-9]{' + oid + '}$').test(data.basisCommit))
            throw Error();
        if (receiverInventoryIssue(data, 'retained'))
            throw Error();
        if (family === 'local-git') {
            if (target.targetId !== row.id || !isReceiverLiteral(target.canonicalPath) || !path.isAbsolute(target.canonicalPath) || !isReceiverLiteral(target.device) ||
                !isReceiverLiteral(target.inode) || !Number.isSafeInteger(target.ownerUid) || target.ownerUid < 0 || data.ownerUid !== target.ownerUid ||
                !['sha1', 'sha256'].includes(target.objectFormat) ||
                Object.keys(target).some(key => !['targetId', 'canonicalPath', 'device', 'inode', 'ownerUid', 'objectFormat', 'ref'].includes(key)))
                throw Error();
        }
        else {
            const r = data.repository;
            if (target.host !== 'github.com' || !r || !isReceiverLiteral(target.owner) || !isReceiverLiteral(target.repository) ||
                !Number.isSafeInteger(target.repositoryId) || target.repositoryId < 1 || !isReceiverLiteral(target.repositoryNodeId) ||
                r.owner !== target.owner || r.repository !== target.repository || r.repositoryId !== target.repositoryId ||
                r.repositoryNodeId !== target.repositoryNodeId || !['public', 'private'].includes(r.visibility) ||
                !Number.isSafeInteger(data.expectedUserId) || data.expectedUserId < 1 ||
                Object.keys(target).some(key => !['host', 'repositoryId', 'repositoryNodeId', 'owner', 'repository', 'ref'].includes(key)) ||
                !hasOnlyRepositoryFields(r))
                throw Error();
        }
        return {
            state: 'RETAINED' as const, targetId: row.id as string, projectId: row.project as string,
            family: family as 'local-git' | 'github-existing-ref', ref: target.ref as string, configuration: data
        };
    }
    catch {
        return unavailable;
    }
}
/** A retained local path stays reserved even when its volume is offline.
 * Read only the bounded path field, including pre-family local registrations. */
export function localReceiverGuard(store: Store, root: string) {
    let previous: string | undefined, paths: string[] = [];
    return () => {
        // A delivery checks every write. Reuse the catalogue only, never a path comparison.
        const revision = store.committedRevision();
        if (!revision || revision !== previous) {
            const rows = store.all(catalogue + ` SELECT DISTINCT CASE WHEN json_valid(data)
                THEN json_extract(data,'$.target.canonicalPath') END AS receiver
                FROM targets WHERE COALESCE(family,'local-git')='local-git'`);
            paths = rows.map(row => row.receiver).filter(file => isReceiverLiteral(file) && path.isAbsolute(file));
            previous = revision;
        }
        if (paths.some(receiver => conflictsWithRegistration(root, receiver)))
            throw Error('Choose a folder separate from every registered local Git receiver');
    };
}
export function assertReceiverOutsideProjects(store: Store, receiver: string) {
    for (const { root } of store.all('SELECT root FROM projects')) {
        if (registeredPathsOverlap(receiver, root))
            throw Error('Local Git receiver must be outside all project scopes');
        try {
            if (realpathSync(root) !== root) throw Error('Original project scope changed');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            if (!hasCanonicalMissingSuffix(root)) throw Error('Cannot establish the original missing project scope');
        }
    }
}
export function inspectIntegrationTarget(store: Store, id: string) {
    if (!isReceiverLiteral(id))
        throw Error('Original integration target ID required');
    const row = store.one(catalogue + ' SELECT * FROM targets WHERE id=? AND ' + scope, id);
    if (!row)
        throw Error('Original integration target not found');
    return view(store, row);
}
export function listIntegrationTargets(store: Store, options: IntegrationTargetPage = {}) {
    const limit = options.limit ?? 25;
    const { projectId } = options;
    if (Object.keys(options).some(key => !['limit', 'before', 'projectId'].includes(key)) || !isPageSize(limit))
        throw Error('Integration target discovery requires a limit between 1 and 100 and a retained cursor');
    if (projectId !== undefined && !isReceiverLiteral(projectId))
        throw Error('Original integration target project ID required');
    const pageScope = scope + (projectId === undefined ? '' : ' AND project=?');
    const project = projectId === undefined ? [] : [projectId];
    let position: number | undefined;
    if (options.before !== undefined) {
        if (!isReceiverLiteral(options.before))
            throw Error('Original integration target cursor required');
        const row = store.one(catalogue + ' SELECT position FROM targets WHERE id=? AND ' + pageScope, options.before, ...project);
        if (!row)
            throw Error('Integration target cursor unavailable; reopen the first page');
        position = row.position;
    }
    const rows = store.all(catalogue + ' SELECT * FROM targets WHERE ' + pageScope + (position === undefined ? '' : ' AND position<?') + ' ORDER BY position DESC LIMIT ?',
        ...project, ...position === undefined ? [] : [position], limit + 1);
    return { targets: rows.slice(0, limit).map(row => view(store, row)), nextCursor: rows.length > limit ? rows[limit - 1].id as string : null };
}
