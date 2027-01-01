import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Store } from './store.js';
import type { ProjectProtectionBinding, ProjectProtectionView, SetProjectProtection } from './protection-types.js';
import { ControllerError } from './types.js';
import type { Manifest } from './capture.js';
import { cancellationForReview, type ReviewedCancellation } from './work-recovery.js';
import { delta } from './change-files.js';
import { unsupportedProtectedMountSpelling } from '../execution/container-scope.js';
import { jsonSha256 } from '../shared/digest.js';
import { sameJson } from '../shared/values.js';
const within = (root: string, file: string) => file === root || file.startsWith(root + path.sep);
export function projectProtection(store: Store, projectId: string | null): ProjectProtectionBinding {
    if (projectId === null)
        return {
            version: 1, configured: false, revision: 0, protectedPaths: [], sourceEventId: null,
            hash: jsonSha256({ projectId: null, revision: 0, protectedPaths: [] })
        };
    const row = store.one('SELECT execution_policy FROM projects WHERE id=?', projectId);
    if (!row)
        throw Error('Registered project protection unavailable');
    const value = row.execution_policy === null ? null : JSON.parse(row.execution_policy);
    if (value !== null && (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 ||
        !Number.isSafeInteger(value.revision) || value.revision < 1 || !Array.isArray(value.protectedPaths) ||
        typeof value.sourceEventId !== 'string' || !value.sourceEventId))
        throw Error('Stored project protection malformed');
    const revision = value?.revision ?? 0, protectedPaths = value?.protectedPaths ?? [];
    if (value !== null && !sameJson(literals(protectedPaths), protectedPaths))
        throw Error('Stored project protection paths are not canonical');
    return {
        version: 1, configured: value !== null, revision, protectedPaths: [...protectedPaths], sourceEventId: value?.sourceEventId ?? null,
        hash: jsonSha256({ projectId, revision, protectedPaths })
    };
}
function protectionSource(store: Store, projectId: string, policy: ProjectProtectionBinding) {
    if (!policy.sourceEventId) return;
    const event = store.one('SELECT conversation,origin,raw FROM sources WHERE id=?', policy.sourceEventId);
    if (!event || event.conversation !== null) return;
    try {
        const origin = JSON.parse(event.origin);
        if (origin.kind === 'owner-project-protection' && origin.uid === process.getuid?.() && origin.projectId === projectId &&
            origin.previousRevision === policy.revision - 1 && event.raw === JSON.stringify({ protectedPaths: policy.protectedPaths }))
            return origin;
    } catch { /* An unavailable old policy does not establish a transition. */ }
}

/** An epoch change alone does not establish an owner policy update. */
export function confirmedProtectionChange(store: Store, projectId: string, bound?: ProjectProtectionBinding) {
    if (!bound || bound.version !== 1 || !Number.isSafeInteger(bound.revision) || bound.revision < 0 ||
        !Array.isArray(bound.protectedPaths) || bound.hash !== jsonSha256({ projectId, revision: bound.revision, protectedPaths: bound.protectedPaths }))
        return;
    try {
        const current = projectProtection(store, projectId);
        if (current.revision <= bound.revision || !current.sourceEventId)
            return;
        if (protectionSource(store, projectId, current))
            return { previous: bound.revision, current: current.revision, sourceEventId: current.sourceEventId, hash: current.hash };
    } catch {
        // Leave the original recovery hold in place if the policy record is unreadable.
        return;
    }
}

interface DisplacedPlan { plan: string; verification: string; digest: string }
interface ProtectedWork { id: string; project: string; source: string }
interface ProtectedChange {
    base: string; candidate: string | null;
    data: {
        verificationProfileMode?: { baselinePlanId?: string }; contractsVersion: string; requirementVersion: string;
        protectionChange?: { source: string; revision: number; previous: string };
    };
}

// The policy event can identify the exact selection that it cleared. It
// cannot confer acceptance, supply an observation or authorize execution.
function displacedPlan(owner: ProtectedWork, change: ProtectedChange, source: string, previous: string, plan: string, verification: string): DisplacedPlan {
    const { base, candidate, data } = change;
    return {
        plan, verification, digest: jsonSha256([source, previous, owner.id, owner.project, owner.source, base, candidate,
            data.contractsVersion, data.requirementVersion, data.verificationProfileMode?.baselinePlanId, plan, verification])
    };
}

function matchingReset(change: ProtectedChange, policy: ProjectProtectionBinding) {
    const reset = change.data.protectionChange;
    return reset && reset.revision === policy.revision && reset.source === policy.sourceEventId ? reset : undefined;
}

function previousProtectionPlan(owner: ProtectedWork, change: ProtectedChange, policy: ProjectProtectionBinding, entry?: DisplacedPlan) {
    const reset = matchingReset(change, policy);
    if (!reset || typeof entry?.plan !== 'string' || typeof entry.verification !== 'string' ||
        entry.digest !== displacedPlan(owner, change, reset.source, reset.previous, entry.plan, entry.verification).digest) return;
    return { plan: entry.plan, verification: entry.verification, requirements: change.data.requirementVersion };
}

export function protectionPlanReference(store: Store, owner: ProtectedWork, change: ProtectedChange) {
    if (!change.data.protectionChange) return;
    const policy = projectProtection(store, owner.project);
    return previousProtectionPlan(owner, change, policy, protectionSource(store, owner.project, policy)?.displacedPlans?.[owner.id]);
}

export function currentProtectionReset(store: Store, project: string, change: ProtectedChange) {
    if (!change.data.protectionChange) return;
    const policy = projectProtection(store, project);
    if (matchingReset(change, policy)) return protectionSource(store, project, policy);
}

export function assertRunProtection(store: Store, runId: string) {
    const run = store.one('SELECT r.data,w.project FROM runs r JOIN works w ON w.id=r.work WHERE r.id=?', runId);
    if (!run)
        throw Error('Protection run missing');
    const data = JSON.parse(run.data);
    if (!['governed-role', 'governed-check', 'ordinary-conversation', 'command-observation', 'investigation', 'governed-change'].includes(data.kind))
        return;
    const current = projectProtection(store, run.project), bound = data.projectProtection as ProjectProtectionBinding | undefined;
    if (bound
        ? bound.hash !== current.hash || bound.revision !== current.revision || !sameJson(bound.protectedPaths, current.protectedPaths)
        : current.configured)
        throw new ControllerError('PROTECTION_STALE', 'Run project protection no longer current',
            'Re-enter retained work under current project protection', undefined, runId);
}
function literals(value: readonly string[]) {
    if (!Array.isArray(value) || value.length > 64)
        throw Error('Protected paths must be an array of at most 64 paths');
    const paths = value.map(p => {
        if (typeof p !== 'string' || !p || p.length > 1024 || path.isAbsolute(p) || /[\0\\*?\[\]{}!,]/.test(p) ||
            p.split('/').some(part => !part || part === '.' || part === '..'))
            throw Error('Protected paths require literal existing relative paths; glob/future/root/unsupported spelling unavailable');
        return p;
    });
    if (new Set(paths).size !== paths.length)
        throw Error('Duplicate protected path');
    return paths.sort();
}
async function supported(root: string, paths: readonly string[], signal?: AbortSignal) {
    let entries = 0;
    async function visit(target: string, boundary: string): Promise<void> {
        signal?.throwIfAborted();
        if (++entries > 10000)
            throw Error('Protection population exceeds 10,000 entries');
        const st = await fs.lstat(target);
        if (st.isSymbolicLink()) {
            const actual = await fs.realpath(target);
            if (!within(boundary, actual))
                throw Error('Protected subtree outward alias unsupported: ' + target);
            return;
        }
        if (st.isFile()) {
            if (st.nlink !== 1)
                throw Error('Protected hardlink topology unsupported: ' + target);
            return;
        }
        if (!st.isDirectory())
            throw Error('Protected special entry unsupported: ' + target);
        const directory = await fs.opendir(target);
        for await (const entry of directory)
            await visit(path.join(target, entry.name), boundary);
    }
    for (const p of paths) {
        signal?.throwIfAborted();
        const target = await fs.realpath(path.join(root, p)).catch(() => {
            throw Error('Protected path absent from effective input: ' + p);
        });
        if (target === root || !within(root, target))
            throw Error('Protected path resolves outside project: ' + p);
        await visit(target, target);
    }
}
/**
 * Comparison key for a project path. Protected paths are matched by NFC and
 * case-folded segments so that an alias spelling of a protected name (a
 * case-insensitive or normalizing filesystem) is still recognized.
 */
const entryKey = (p: string) => p.split('/').map(segment => segment.normalize('NFC').toLowerCase()).join('/');
export function protectsEntry(protectedPaths: readonly string[], entry: string) {
    const key = entryKey(entry);
    return protectedPaths.some(p => { const protectedKey = entryKey(p); return key === protectedKey || key.startsWith(protectedKey + '/'); });
}
/** A missing entry cannot be mounted on the retained input. Leave possible
 * aliases to the normal effective-path check on the materialized workspace. */
export function missingProtectedPath(paths: readonly string[], input: Manifest) {
    if (!paths.length) return;
    const missing = new Map(paths.map(name => [entryKey(name), name]));
    for (const entries of [input.files, input.directories])
        for (const entry of entries) {
            missing.delete(entryKey(entry.path));
            if (!missing.size) return;
        }
    for (const link of input.dependencyLinks ?? []) {
        const key = entryKey(link.path);
        for (const name of missing.keys())
            if (name === key || name.startsWith(key + '/')) missing.delete(name);
    }
    return missing.values().next().value;
}
type ProtectedEntryChange = { path: string; change: 'added' | 'removed' | 'kind' | 'content' | 'exec' | 'link' };
/**
 * Protected entries that differ between the version an author received and
 * the captured result. Rename-and-recreate, alias spellings and replaced
 * parents all show up as changes to entries under a protected path.
 */
export function protectedEntryChanges(protectedPaths: readonly string[], before: Manifest, after: Manifest): ProtectedEntryChange[] {
    if (!protectedPaths.length) return [];
    const changes = new Map<string, ProtectedEntryChange['change']>();
    const difference = delta(before, after);
    for (const file of difference.files)
        if (protectsEntry(protectedPaths, file.path))
            changes.set(file.path, file.before === null ? 'added' : file.after === null ? 'removed' : file.before !== file.after ? 'content' : 'exec');
    for (const link of difference.dependencyLinks ?? [])
        if (protectsEntry(protectedPaths, link.path)) changes.set(link.path, 'link');
    const beforeFiles = new Set(before.files.map(file => file.path)), afterFiles = new Set(after.files.map(file => file.path));
    const beforeDirectories = new Set(before.directories.map(directory => directory.path)),
        afterDirectories = new Set(after.directories.map(directory => directory.path));
    for (const directory of beforeDirectories)
        if (!afterDirectories.has(directory) && protectsEntry(protectedPaths, directory))
            changes.set(directory, afterFiles.has(directory) ? 'kind' : 'removed');
    for (const directory of afterDirectories)
        if (!beforeDirectories.has(directory) && protectsEntry(protectedPaths, directory))
            changes.set(directory, beforeFiles.has(directory) ? 'kind' : 'added');
    return [...changes].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([path, change]) => ({ path, change }));
}
/** Protected paths bound to an admitted run, refused when the project's protection changed since. */
export function runProtectedPaths(store: Store, runId: string): string[] {
    assertRunProtection(store, runId);
    return [...(JSON.parse(store.one('SELECT data FROM runs WHERE id=?', runId).data).projectProtection?.protectedPaths ?? [])];
}
export function assertProtectedEntriesUnchanged(protectedPaths: readonly string[], before: Manifest, after: Manifest, workId?: string) {
    const changes = protectedEntryChanges(protectedPaths, before, after);
    if (!changes.length) return;
    const shown = changes.slice(0, 16).map(item => `${item.path} (${item.change})`).join(', ') + (changes.length > 16 ? `, and ${changes.length - 16} more` : '');
    throw new ControllerError('PROTECTED_PATH_CHANGED', `The result changed protected paths: ${shown}. No candidate was created.`,
        'Repeat the change without touching the protected paths; they are read-only for every author', workId);
}
export async function scopeProtection(store: Store, runId: string, workRoot: string): Promise<string[]> {
    assertRunProtection(store, runId);
    const data = JSON.parse(store.one('SELECT data FROM runs WHERE id=?', runId).data), paths = data.projectProtection?.protectedPaths ?? [];
    await supported(await fs.realpath(workRoot), paths);
    assertRunProtection(store, runId);
    return [...paths];
}
export class ProjectProtection {
    constructor(private readonly store: Store, private readonly assertOpen: () => void, private readonly settle: (workIds: string[]) => Promise<void>) {}
    inspect(projectId: string): ProjectProtectionView {
        this.assertOpen();
        const binding = projectProtection(this.store, projectId),
            boundRuns = this.store.all('SELECT r.id,r.phase,r.data FROM runs r JOIN works w ON w.id=r.work WHERE w.project=? ORDER BY r.rowid DESC LIMIT 64',
                projectId).map(r => ({ r, b: JSON.parse(r.data).projectProtection })).filter(x => x.b).map(({ r, b }) => ({ runId: r.id, phase: r.phase, revision: b.revision, hash: b.hash }));
        return {
            projectId, ...binding, boundRuns,
            limitations: ['Existing literal paths only; no globs/future paths/hardlink topology',
                'Every save interrupts workspace tasks and clears current check and review status, even with identical paths.',
                'Verify the policy actually loaded for each run. boundRuns shows bindings from the latest 64 project runs.',
                'Criteria-file repair exception unavailable: explicit owner change and re-admission required']
        };
    }
    async set({ projectId, expectedRevision, protectedPaths: requested }: SetProjectProtection, signal?: AbortSignal): Promise<ProjectProtectionView> {
        this.assertOpen();
        signal?.throwIfAborted();
        if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
            throw Error('Finite expected protection revision required');
        const protectedPaths = literals(requested), row = this.store.one('SELECT root FROM projects WHERE id=?', projectId);
        // New entries only: stored records keep the older rule above and are refused at scope build.
        const unsupported = protectedPaths.find(entry => unsupportedProtectedMountSpelling.test(entry));
        if (unsupported !== undefined)
            throw Error('Protected path contains a quote or control character that a read-only mount cannot carry: ' +
                JSON.stringify(unsupported) + '. Protect its parent directory or rename the entry.');
        if (!row)
            throw Error('Project not registered');
        await supported(row.root, protectedPaths, signal);
        this.assertOpen();
        const affected = this.store.tx(() => {
            signal?.throwIfAborted();
            const previous = projectProtection(this.store, projectId);
            if (previous.revision !== expectedRevision)
                throw Error('Project protection revision changed');
            const source = randomUUID(), revision = previous.revision + 1;
            if (!Number.isSafeInteger(revision))
                throw Error('Protection revision exhausted; forward repair required');
            const prior = protectionSource(this.store, projectId, previous);
            const displacedPlans: Record<string, DisplacedPlan> = {};
            const cancelledOwners: Record<string, ReviewedCancellation> = {};
            // A standalone owner publication uses the project to scope its HTTP
            // target. It has no workspace. Publications attached to a change or
            // conversation still follow that work's execution policy.
            const works = this.store.all(`SELECT w.id,w.state,w.epoch,w.generation,w.source,w.project FROM works w
                WHERE w.project=? AND NOT EXISTS (
                    SELECT 1 FROM sources s WHERE s.id=w.source AND s.conversation IS NULL
                    AND w.predecessor IS NULL AND w.lineage=w.id
                    AND CASE WHEN json_valid(w.data) THEN json_extract(w.data,'$.kind') END='publication'
                    AND CASE WHEN json_valid(s.origin) THEN json_extract(s.origin,'$.kind') END
                        IN ('owner-publication-exact','owner-contribution-summary-request')
                    AND NOT EXISTS (SELECT 1 FROM change_state c WHERE c.work=w.id)
                    AND NOT EXISTS (SELECT 1 FROM conversation_state c WHERE c.work=w.id)
                )`, projectId);
            for (const w of works) {
                this.store.run('UPDATE works SET epoch=epoch+1,state=?,current_result=NULL WHERE id=?',
                    ['CANCELLED', 'UNKNOWN'].includes(w.state) ? w.state : 'INTERRUPTED', w.id);
                const change = this.store.one('SELECT * FROM change_state WHERE work=?', w.id);
                if (change) {
                    const data = JSON.parse(change.data), checkpoint = { ...change, data };
                    if (w.state === 'CANCELLED') {
                        const stop = cancellationForReview(this.store, w, checkpoint,
                            matchingReset(checkpoint, previous) ? prior?.cancelledOwners?.[w.id] : undefined);
                        if (stop) cancelledOwners[w.id] = stop;
                    }
                    if (data.verificationProfileMode?.baselinePlanId) {
                        const selection = change.plan === null && change.verification === null
                            ? previousProtectionPlan(w, checkpoint, previous, prior?.displacedPlans?.[w.id]) : change;
                        if (selection?.plan && selection.verification)
                            displacedPlans[w.id] = displacedPlan(w, checkpoint, source, previous.hash, selection.plan, selection.verification);
                    }
                    // A policy edit neither attempts planning nor replaces the
                    // failure that stopped a previous attempt.
                    const awaitingPlan = change.plan === null && change.verification === null && data.resumeStage === 'plan';
                    const pending = awaitingPlan && change.phase === 'BASE_CAPTURED';
                    const stopped = awaitingPlan && change.phase === 'BLOCKED' && data.blocked?.length;
                    // Explicit resume can already have advanced work past its
                    // last checkpoint. Bind this reset to the new work epoch.
                    this.store.run('UPDATE change_state SET phase=?,epoch=?,plan=NULL,verification=NULL,data=? WHERE work=?',
                        pending ? 'BASE_CAPTURED' : 'BLOCKED', w.epoch + 1,
                        JSON.stringify({
                            ...data, selection: {}, carry: null, pendingNit: null,
                            blocked: pending || stopped ? data.blocked : ['Project protection changed; old runtime standing invalidated'],
                            resumeStage: 'plan',
                            protectionChange: { source, revision, previous: previous.hash },
                            nextAction: 'Explicit same-work resume under current policy; captured protected path must exist'
                        }),
                        w.id);
                }
            }
            this.store.run('INSERT INTO sources VALUES(?,NULL,?,?)', source,
                JSON.stringify({
                    kind: 'owner-project-protection', uid: process.getuid?.(), pid: process.pid, projectId,
                    previousRevision: previous.revision, ...(Object.keys(displacedPlans).length ? { displacedPlans } : {}),
                    ...(Object.keys(cancelledOwners).length ? { cancelledOwners } : {})
                }),
                JSON.stringify({ protectedPaths }));
            this.store.run('UPDATE projects SET execution_policy=? WHERE id=?',
                JSON.stringify({ version: 1, revision, protectedPaths, sourceEventId: source }), projectId);
            return works.map(w => w.id);
        });
        await this.settle(affected);
        return this.inspect(projectId);
    }
}
