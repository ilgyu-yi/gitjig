import { randomUUID } from 'node:crypto';
import { addAbortListener } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { Store } from './store.js';
import {
    openContributionReader, createOwnedContributionReader, type ContributionReader, type ContributionResource,
    type ContributionReadOptions
} from '../platform/github-contributions.js';
import { checkGitHubRead, GitHubReadInterruption, githubReadSignal, hostedOperationSignal } from '../platform/github-transport.js';
import { jsonSha256, sha256 } from '../shared/digest.js';
import {
    contributionRegistration, contributionRequest, contributionSource, registeredContribution, RegistrationUnavailable, trackedResourceLimit, trackedRows,
    type ContributionContext
} from './contribution-registration.js';
import { isUuidV4 } from '../shared/values.js';

interface SummaryRevision {
    id: string;
    revision: number;
    member_fingerprint: string;
    data: string;
}
function summaryRecord(raw: string) {
    try { return JSON.parse(raw); }
    catch { throw Error('Retained contribution summary evidence unavailable; inspect the original records'); }
}

const facets = ['intent', 'verification', 'review', 'acceptance'] as const;
type Facet = typeof facets[number];

function selectedValue(kind: Facet, data: { value?: unknown } | null, payloadHash: string, mergeSha?: string) {
    const value = data?.value;
    if (!value || typeof value !== 'object' || jsonSha256(value) !== payloadHash ||
        kind === 'acceptance' && (!mergeSha || !('mergeSha' in value) || value.mergeSha !== mergeSha))
        throw Error('Selected contribution observation unavailable or inconsistent; inspect the tracked resource');
    return value as Record<string, any>;
}

function outcomeCounts(rows: Record<string, string>[], checks = false) {
    if (!Array.isArray(rows)) throw Error('Missing retained outcomes');
    const counts = new Map<string, number>();
    for (const row of rows) {
        const outcome = checks ? row.conclusion ?? row.status : row.state;
        if (typeof outcome !== 'string' || !/^[a-z_]+$/i.test(outcome)) throw Error('Invalid retained outcome');
        counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
    }
    return Object.fromEntries(counts);
}

/** Refresh can select a previously seen payload without appending a history row. */
function describeSelection(kind: Facet, observation: { id: string; data: any; payload_hash: string } | undefined, mergeSha?: string) {
    try {
        if (observation) {
            const observationId = observation.id, value = selectedValue(kind, observation.data, observation.payload_hash, mergeSha);
            if (kind === 'intent') return { observationId, observedUpdatedAt: value.observedUpdatedAt };
            if (kind === 'acceptance') return { observationId, mergeSha };
            const headSha = value.headSha;
            if (typeof headSha === 'string' && /^[a-f0-9]{40}$/.test(headSha)) {
                if (kind === 'verification')
                    return { observationId, headSha, checks: outcomeCounts(value.checks, true), statuses: outcomeCounts(value.statuses) };
                const rows: Record<string, string>[] = value.rows;
                return {
                    observationId, headSha,
                    reviewsOnHead: outcomeCounts(rows.filter(row => row.commitSha === headSha)),
                    reviewsOnOtherCommits: outcomeCounts(rows.filter(row => row.commitSha !== headSha))
                };
            }
        }
    } catch {
        // Preserve readable history even when a retained selection cannot be substantiated.
    }
    return { state: 'UNAVAILABLE' as const };
}

/** Compare only native identity/version operands; arrival time is never a version. */
function selectionConflict(kind: string, old: any, next: any): string | null {
    if (kind === 'intent') {
        const a = Date.parse(old.observedUpdatedAt), b = Date.parse(next.observedUpdatedAt);
        if (!Number.isFinite(a) || !Number.isFinite(b))
            return 'native intent ordering unavailable';
        if (b < a || b === a && jsonSha256([old.title, old.body]) !== jsonSha256([next.title, next.body]))
            return 'older/equal-conflicting native intent version';
        return null;
    }
    const compareRows = (before: any[], after: any[], checks = false): string | null => {
        const byId = new Map(after.map(r => [r.id, r]));
        if (before.some(r => !byId.has(r.id)))
            return 'known native IDs absent; list ordering/deletion unavailable';
        for (const a of before) {
            const b = byId.get(a.id);
            if (jsonSha256(a) === jsonSha256(b))
                continue;
            if (!checks && a.state === 'PENDING' && ['APPROVED', 'COMMENTED', 'CHANGES_REQUESTED'].includes(b.state) && !a.submittedAt &&
                b.submittedAt && Number.isFinite(Date.parse(b.submittedAt)) && a.actorId === b.actorId && a.nodeId === b.nodeId &&
                a.commitSha === b.commitSha)
                continue;
            if (checks && a.name === b.name && a.status !== 'completed' && b.status === 'completed' && b.completedAt &&
                Number.isFinite(Date.parse(b.completedAt)) && (!a.startedAt || a.startedAt === b.startedAt) &&
                (!b.startedAt || Date.parse(b.startedAt) <= Date.parse(b.completedAt)))
                continue;
            if (checks && ['queued', 'requested', 'waiting', 'pending'].includes(a.status) && b.status === 'in_progress' && b.startedAt &&
                (!a.startedAt || a.startedAt === b.startedAt))
                continue;
            return 'same native producer ID changed without established forward version/lifecycle';
        }
        return null;
    };
    if (old.headSha && next.headSha && old.headSha !== next.headSha)
        return null;
    if (kind === 'review')
        return compareRows(old.rows, next.rows);
    if (kind === 'verification')
        return compareRows(old.checks, next.checks, true) ?? compareRows(old.statuses, next.statuses);
    return jsonSha256(old) === jsonSha256(next) ? null : 'immutable acceptance observation conflicts';
}
interface RefreshInput {
    resourceIds?: readonly string[];
    signal?: AbortSignal;
}
type Observe = (resource: ContributionResource, signal?: AbortSignal) => ReturnType<ContributionReader['observe']>;

export class Contributions {
    private reader?: ContributionReader;
    private activeReads: { reader: ContributionReader | undefined; jobs: Map<string, Promise<unknown>> } | undefined;
    private abort = new AbortController();
    private timer?: NodeJS.Timeout;
    private stopped = false;
    constructor(private s: Store, private assertOpen: () => void) {}
    configure(options: ContributionReadOptions) {
        this.assertOpen();
        if (this.activeReads)
            throw Error('Contribution reader busy; settle before replacing credential');
        this.reader = openContributionReader(options);
    }
    configureOwned(options: ContributionReadOptions & {
        origin: string;
    }) {
        this.assertOpen();
        if (this.activeReads)
            throw Error('Contribution reader busy');
        this.reader = createOwnedContributionReader(options);
    }
    private resource(id: string, expectedIdentity?: string) {
        const { row, data, input, identity } = registeredContribution(this.s, id);
        if (expectedIdentity && expectedIdentity !== identity) throw new RegistrationUnavailable();
        return { ...row, data, input, identity };
    }
    private async own<T>(key: string, signal: AbortSignal | undefined, work: (observe: Observe) => Promise<T>, automatic?: ContributionReader): Promise<T> {
        this.assertOpen();
        if (this.stopped)
            throw Error('Contribution collector stopping');
        checkGitHubRead(signal);
        const reader = automatic ?? this.reader;
        const { jobs } = this.activeReads ??= { reader, jobs: new Map<string, Promise<unknown>>() };
        if (this.activeReads.reader !== reader)
            throw Error('Contribution reader busy; wait for the original observation to settle');
        const prior = jobs.get(key);
        if (prior) {
            // A joining caller owns no part of the original transport or mutation.
            if (!signal)
                return prior as Promise<T>;
            let listener: Disposable | undefined;
            const cancelled = new Promise<never>((_, reject) => {
                listener = addAbortListener(signal, () => reject(new GitHubReadInterruption(signal)));
            });
            try {
                const result = await Promise.race([prior, cancelled]);
                checkGitHubRead(signal);
                return result as T;
            }
            finally {
                listener?.[Symbol.dispose]();
            }
        }
        const p = Promise.resolve().then(() => {
            // Cancellation while queued is not a failed observation.
            checkGitHubRead(signal);
            return work((input, operation) => {
                if (!reader)
                    throw Error('Contribution reader not configured; no network attempted');
                return reader.observe(input, githubReadSignal([operation, this.abort.signal]), automatic ? 'automatic' : 'foreground');
            });
        }).finally(() => {
            jobs.delete(key);
            if (!jobs.size) this.activeReads = undefined;
        });
        jobs.set(key, p);
        return p;
    }
    private requireTrackingCapacity() {
        if (this.s.one('SELECT COUNT(*) AS n FROM tracked_resources').n >= trackedResourceLimit)
            throw Error(`This profile tracks up to ${trackedResourceLimit} resources. Inspect the existing resources.`);
    }
    track(request: ContributionResource, signal?: AbortSignal) {
        const input = contributionRequest(request);
        const existingPath = this.s.one('SELECT id FROM tracked_resources WHERE repository_id=? AND repository_node=? AND kind=? AND number=?',
            input.repository.repositoryId, input.repository.repositoryNodeId, input.kind, input.number);
        if (existingPath && !isDeepStrictEqual(this.resource(existingPath.id).input, input))
            throw Error('Tracked canonical request differs; explicit native rebind required');
        if (existingPath)
            return this.refresh({ resourceIds: [existingPath.id], ...(signal ? { signal } : {}) }).then(([result]) => {
                checkGitHubRead(signal);
                if (!result || result.resourceId !== existingPath.id) throw Error('Original contribution refresh unavailable');
                if (result.state === 'unavailable')
                    return { observation: result.state, reason: result.reason, ...this.inspect(existingPath.id) };
                return { observation: result.state, ...result.view };
            });
        return this.own('track:' + jsonSha256(input), signal, async observe => {
            this.requireTrackingCapacity();
            const bundle = await observe(input, signal);
            this.assertOpen();
            checkGitHubRead(signal);
            return this.s.tx(() => {
                let row = this.s.one('SELECT id FROM tracked_resources WHERE repository_id=? AND repository_node=? AND resource_id=? AND resource_node=? AND kind=?',
                    input.repository.repositoryId, input.repository.repositoryNodeId, bundle.identity.id, bundle.identity.nodeId, input.kind);
                if (!row) {
                    if (this.s.one('SELECT id FROM tracked_resources WHERE repository_id=? AND repository_node=? AND kind=? AND number=?',
                        input.repository.repositoryId, input.repository.repositoryNodeId, input.kind, input.number))
                        throw Error('Tracked path resource identity changed; explicit reconciliation required');
                    this.requireTrackingCapacity();
                    row = { id: randomUUID() };
                    const registrationSource = randomUUID();
                    this.s.run('INSERT INTO sources VALUES(?,?,?,?)', registrationSource, null,
                        JSON.stringify({ kind: 'owner-resource-track', uid: process.getuid?.() ?? null }),
                        JSON.stringify({
                            request: input, validatedIdentity: bundle.identity, repositoryId: input.repository.repositoryId,
                            repositoryNodeId: input.repository.repositoryNodeId
                        }));
                    this.s.run('INSERT INTO tracked_resources VALUES(?,?,?,?,?,?,?,?)', row.id, input.kind, input.repository.repositoryId,
                        input.repository.repositoryNodeId, bundle.identity.id, bundle.identity.nodeId, input.number,
                        JSON.stringify({ input, registrationSource, selected: {}, missing: [], merged: false }));
                }
                if (!isDeepStrictEqual(this.resource(row.id).input, input))
                    throw Error('Tracked canonical request differs; explicit native rebind required');
                this.record(row.id, bundle);
                return { observation: 'observed' as const, ...this.inspect(row.id) };
            });
        });
    }
    private record(id: string, bundle: Awaited<ReturnType<ContributionReader['observe']>>, expectedIdentity?: string) {
        const row = this.resource(id, expectedIdentity);
        if (bundle.identity.id !== row.resource_id || bundle.identity.nodeId !== row.resource_node)
            throw Error('Tracked native resource replaced');
        const priorMerge = row.data.mergeSha;
        if (priorMerge && (!bundle.merged || priorMerge !== bundle.mergeSha))
            throw Error('Tracked merge identity conflict; explicit reconciliation needed');
        const missing = [...bundle.missing];
        const incomingIntent = bundle.facets.find(f => f.kind === 'intent');
        const oldIntent = row.data.selected.intent ? this.s.one('SELECT data FROM contribution_observations WHERE id=?', row.data.selected.intent) : null;
        const bundleConflict = oldIntent
            ? incomingIntent
                ? selectionConflict('intent', JSON.parse(oldIntent.data).value, incomingIntent.data)
                : 'native intent version unavailable for this bundle'
            : null;
        const selected = { ...row.data.selected },
            key = jsonSha256([row.repository_id, row.repository_node, row.resource_id, row.resource_node, bundle.mergeSha ?? 'not-merged']);
        for (const facet of bundle.facets) {
            const payloadHash = jsonSha256(facet.data), producer = jsonSha256([row.id, key, facet.kind]);
            let existing = this.s.one('SELECT id FROM contribution_observations WHERE producer_key=? AND facet=? AND payload_hash=?', producer,
                facet.kind, payloadHash);
            if (!existing) {
                existing = { id: randomUUID() };
                this.s.run('INSERT INTO contribution_observations VALUES(?,?,?,?,?,?,?)', existing.id, id, key, producer, facet.kind, payloadHash,
                    JSON.stringify({ value: facet.data, receipts: bundle.receipts }));
            }
            const previous = selected[facet.kind] ? this.s.one('SELECT data FROM contribution_observations WHERE id=?', selected[facet.kind]) : null;
            const conflict = bundleConflict ?? (previous ? selectionConflict(facet.kind, JSON.parse(previous.data).value, facet.data) : null);
            if (conflict)
                missing.push(facet.kind + ': ' + conflict);
            else
                selected[facet.kind] = existing.id;
        }
        this.s.run('UPDATE tracked_resources SET data=? WHERE id=?',
            JSON.stringify({
                ...row.data, selected, merged: bundle.merged, mergeSha: bundle.mergeSha, missing, lastAttempt: Date.now(),
                readScope: 'tracked targeted refresh; not global/offline coverage'
            }),
            id);
    }
    async refresh(input: RefreshInput = {}) {
        return Promise.all(this.refreshJobs(input).map(job => job.then(read => read())));
    }
    /** Damaged records must neither supply a read target nor starve other resources in a background round. */
    private refreshTargets(automatic: boolean) {
        const targets: { id: string; lastAttempt: number }[] = [];
        for (const row of trackedRows(this.s)) {
            try {
                const { data } = contributionRegistration(this.s, row);
                targets.push({ id: row.id, lastAttempt: Number.isSafeInteger(data.lastAttempt) ? data.lastAttempt : 0 });
            } catch (error) {
                if (!(error instanceof RegistrationUnavailable)) throw error;
                if (!automatic) targets.push({ id: row.id, lastAttempt: Infinity });
            }
        }
        return targets.sort((a, b) => a.lastAttempt - b.lastAttempt || a.id.localeCompare(b.id)).slice(0, 4).map(row => row.id);
    }
    private refreshJobs(input: RefreshInput, automatic?: ContributionReader) {
        const { signal } = input;
        const ids = input.resourceIds
            ? [...new Set(input.resourceIds)]
            : this.refreshTargets(!!automatic);
        if (ids.length > 4)
            throw Error('Contribution refresh supports at most 4 resources per round');
        return ids.map(id => this.own('resource:' + id, signal, async observe => {
            const row = this.resource(id);
            let bundle: Awaited<ReturnType<ContributionReader['observe']>> | undefined;
            const unavailable = (e: unknown) => {
                this.assertOpen();
                this.s.tx(() => {
                    const latest = this.resource(id, row.identity);
                    if (bundle) {
                        const payloadHash = jsonSha256(bundle), producer = jsonSha256([id, 'unselected-native-conflict']);
                        this.s.run('INSERT OR IGNORE INTO contribution_observations VALUES(?,?,?,?,?,?,?)', randomUUID(), id,
                            jsonSha256([id, bundle.mergeSha]), producer, 'diagnostic', payloadHash,
                            JSON.stringify({ reason: String(e), bundle, selected: false }));
                    }
                    this.s.run('UPDATE tracked_resources SET data=? WHERE id=?',
                        JSON.stringify({ ...latest.data, lastAttempt: Date.now(), missing: ['bundle: ' + String(e)] }), id);
                });
                return { resourceId: id, state: 'unavailable' as const, reason: String(e) };
            };
            try {
                bundle = await observe(row.input, signal);
                this.assertOpen();
                checkGitHubRead(signal);
                this.s.tx(() => this.record(id, bundle!, row.identity));
            }
            catch (error) {
                const failure = unavailable(error);
                return () => failure;
            }
            // A foreground caller can join the collector even as the read
            // settles. Share one history view, and skip it for unattended reads.
            const inspect = () => {
                try { return { resourceId: id, state: 'observed' as const, view: this.inspect(id) }; }
                catch (error) { return unavailable(error); }
            };
            let result = automatic ? undefined : inspect();
            return () => result ??= inspect();
        }, automatic).catch(error => {
            if (!(error instanceof RegistrationUnavailable)) throw error;
            return () => ({ resourceId: id, state: 'unavailable' as const, reason: error.message });
        }));
    }
    setParent(request: {
        childId: string;
        parentId: string | null;
        expectedRevision: number;
    }, signal?: AbortSignal) {
        const input = structuredClone(request);
        return this.own('parent:' + jsonSha256(input), signal, async observe => {
            this.assertOpen();
            const child = this.resource(input.childId), parent = input.parentId ? this.resource(input.parentId) : null;
            if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
                throw Error('Link revision invalid');
            if (parent && (child.repository_id !== parent.repository_id || child.repository_node !== parent.repository_node))
                throw Error('Summary parent must use same BASE repository');
            const operation = hostedOperationSignal(signal);
            const endpoints = parent ? [child, parent] : [child];
            for (const row of endpoints) {
                const bundle = await observe(this.resource(row.id, row.identity).input, operation);
                if (bundle.identity.id !== row.resource_id || bundle.identity.nodeId !== row.resource_node)
                    throw Error('Summary parent endpoint identity changed');
            }
            this.assertOpen();
            return this.s.tx(() => {
                checkGitHubRead(operation);
                for (const row of endpoints) this.resource(row.id, row.identity);
                const old = this.s.one('SELECT * FROM resource_links WHERE child=?', child.id);
                const revision = old?.revision ?? 0;
                if (revision !== input.expectedRevision || revision === Number.MAX_SAFE_INTEGER)
                    throw Error('Summary parent revision changed');
                const seen = new Set([child.id]);
                let p = parent?.id;
                for (let depth = 0; p; depth++) {
                    if (seen.has(p) || depth >= 16)
                        throw Error('Summary parent cycle/depth unsupported');
                    seen.add(p);
                    p = this.s.one('SELECT parent FROM resource_links WHERE child=?', p)?.parent;
                }
                const sourceId = randomUUID();
                this.s.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, null,
                    JSON.stringify({
                        kind: 'owner-resource-parent', uid: process.getuid?.() ?? null, childNativeId: child.resource_id,
                        childNodeId: child.resource_node, parentNativeId: parent?.resource_id ?? null, parentNodeId: parent?.resource_node ?? null
                    }),
                    JSON.stringify({
                        childId: child.id, oldParentId: old?.parent ?? null, newParentId: parent?.id ?? null, revision: revision + 1,
                        predecessorSource: old ? JSON.parse(old.data).sourceId ?? null : null
                    }));
                this.s.run('INSERT INTO resource_links VALUES(?,?,?,?) ON CONFLICT(child) DO UPDATE SET parent=excluded.parent,revision=excluded.revision,data=excluded.data',
                    child.id, parent?.id ?? null, revision + 1,
                    JSON.stringify({ kind: 'summary-parent', sourceId, priorRevision: old?.revision ?? 0 }));
                return { childId: child.id, parentId: parent?.id ?? null, revision: revision + 1 };
            });
        });
    }
    /** Complete bounded historical registry. Never refreshes or prepares a summary. */
    list(context: ContributionContext = 'discovery') {
        this.assertOpen();
        const rows = trackedRows(this.s, context);
        return {
            scope: 'Retained GitHub resources only; not current remote state or workflow acceptance', resources: rows.map(row => {
                try {
                    const { data, input } = contributionRegistration(this.s, row);
                    return {
                        state: 'RETAINED' as const, resourceId: row.id, input, nativeId: row.resource_id,
                        nodeId: row.resource_node,
                        merged: data.merged as boolean, mergeSha: (data.mergeSha ?? null) as string | null, missingCount: data.missing.length as number
                    };
                }
                catch (error) {
                    if (!(error instanceof RegistrationUnavailable)) throw error;
                    return {
                        state: 'UNAVAILABLE' as const, resourceId: row.id, reason: error.message
                    };
                }
            })
        };
    }
    inspect(id: string) {
        this.assertOpen();
        const r = this.resource(id);
        const observations = this.s.all('SELECT * FROM contribution_observations WHERE resource=? ORDER BY rowid', id)
            .map(o => ({ ...o, data: JSON.parse(o.data) }));
        const applicable = facets.filter(kind => kind === 'intent' || r.kind === 'pull-request' && (kind !== 'acceptance' || r.data.merged));
        const selected = Object.fromEntries(applicable.map(kind => {
            const observation = observations.find(o => o.id === r.data.selected?.[kind] && o.facet === kind);
            return [kind, describeSelection(kind, observation, r.data.mergeSha)];
        }));
        return {
            resourceId: id, kind: r.kind, registrationSourceId: r.data.registrationSource ?? null, nativeId: r.resource_id,
            nodeId: r.resource_node, input: r.data.input, merged: r.data.merged, mergeSha: r.data.mergeSha ?? null,
            selected, missing: r.data.missing, observations,
            parent: this.s.one('SELECT * FROM resource_links WHERE child=?', id) ?? null
        };
    }
    /** Follow only descendants of this target. A broken, unrelated registration cannot supply or block its evidence. */
    private summaryRoutes(resourceId: string) {
        const resources = new Map(this.list().resources.map(r => [r.resourceId, r]));
        const registered = (id: string) => {
            const resource = resources.get(id);
            if (resource?.state !== 'RETAINED')
                throw Error('Contribution registration unavailable; inspect the original tracked resource');
            return resource;
        };
        const routes = new Map<string, unknown[]>();
        const visit = (parent: ReturnType<typeof registered>, path: unknown[]) => {
            if (routes.has(parent.resourceId) || path.length >= 16)
                throw Error('Summary route cycle/depth');
            routes.set(parent.resourceId, path);
            for (const link of this.s.all('SELECT * FROM resource_links WHERE parent=?', parent.resourceId)) {
                const child = registered(link.child), data = summaryRecord(link.data);
                if (data?.kind !== 'summary-parent' || typeof data.sourceId !== 'string' || !Number.isSafeInteger(link.revision) ||
                    link.revision < 1 || data.priorRevision !== link.revision - 1)
                    throw Error('Contribution summary route inconsistent; inspect the original parent link');
                const source = contributionSource(this.s, data.sourceId);
                const origin = summaryRecord(source.origin), raw = summaryRecord(source.raw);
                if (child.input.repository.repositoryId !== parent.input.repository.repositoryId ||
                    child.input.repository.repositoryNodeId !== parent.input.repository.repositoryNodeId ||
                    origin?.kind !== 'owner-resource-parent' || origin.childNativeId !== child.nativeId || origin.childNodeId !== child.nodeId ||
                    origin.parentNativeId !== parent.nativeId || origin.parentNodeId !== parent.nodeId ||
                    raw?.childId !== child.resourceId || raw.newParentId !== parent.resourceId || raw.revision !== link.revision)
                    throw Error('Contribution summary route inconsistent; inspect the original parent link');
                visit(child, [link, ...path]);
            }
        };
        visit(registered(resourceId), []);
        return routes;
    }
    private projection(resourceId: string) {
        const routes = this.summaryRoutes(resourceId);
        const target = this.resource(resourceId), selected: string[] = [], missing: string[] = [], rows: string[] = [], links: unknown[] = [];
        // Preserve the original resource order and child-to-parent link order in the membership fingerprint.
        for (const id of [...routes.keys()].sort()) {
            const r = id === resourceId ? target : this.resource(id);
            if (r.kind !== 'pull-request' || !r.data.merged)
                continue;
            links.push(...routes.get(id)!);
            const obs = this.s.all('SELECT id FROM contribution_observations WHERE resource=? ORDER BY id', r.id);
            selected.push(...obs.map(o => o.id));
            missing.push(...r.data.missing.map((m: string) => r.id + ': ' + m));
            rows.push(`PR #${r.number} (${r.resource_node}), merge ${r.data.mergeSha}`);
            for (const kind of facets) {
                const oid = r.data.selected[kind];
                if (!oid) {
                    missing.push(`${r.id}: ${kind} unavailable`);
                    rows.push(`${kind}: unavailable`);
                    continue;
                }
                const o = this.s.one('SELECT data,payload_hash FROM contribution_observations WHERE id=? AND resource=? AND facet=?', oid, r.id, kind);
                const value = selectedValue(kind, o && summaryRecord(o.data), o?.payload_hash, r.data.mergeSha);
                rows.push(`${kind}: ${JSON.stringify(value)}`);
            }
        }
        selected.sort();
        const memberFingerprint = jsonSha256([selected, links, rows, missing]);
        // A recurring projection can reuse an earlier revision. Its number is part of the host-rendered bytes.
        const render = (revision: number) => {
            if (!Number.isSafeInteger(revision) || revision < 1)
                throw Error('Contribution summary revision unavailable; inspect the original records');
            const body = rows.length
                ? `Tracked merge contribution summary revision ${revision}\n\n${rows.join('\n')}\n\nCoverage: tracked native observations only; no whole-workflow or historical authority certification.\n${missing.length
                    ? 'Incomplete: ' + missing.join('; ')
                    : 'All declared facets observed within the native endpoint scope.'}`
                : 'No merged tracked contributions observed; not a completion record.';
            return {
                resourceId: target.id, target: target.data.input, memberFingerprint, body,
                payloadHash: sha256(body), complete: rows.length > 0 && missing.length === 0, missing,
                contributionCount: rows.filter(v => v.startsWith('PR #')).length, publication: 'not-prepared'
            };
        };
        return { target, selected, memberFingerprint, render };
    }
    private retainedSummary(current: ReturnType<Contributions['projection']>, row: SummaryRevision) {
        const expected = current.render(row.revision);
        const members = this.s.all('SELECT observation FROM summary_members WHERE revision=? ORDER BY observation', row.id).map(r => r.observation);
        if (!isUuidV4(row.id) || row.member_fingerprint !== current.memberFingerprint ||
            !isDeepStrictEqual(members, current.selected) || !isDeepStrictEqual(summaryRecord(row.data), expected))
            throw Error('Contribution summary is incomplete, stale or inconsistent; inspect the original observations and revision');
        return { ...expected, revisionId: row.id, revision: row.revision };
    }
    currentPublicationSummary(resourceId: string) {
        this.assertOpen();
        const current = this.projection(resourceId),
            row = this.s.one('SELECT * FROM summary_revisions WHERE target_resource=? AND member_fingerprint=?', resourceId, current.memberFingerprint);
        if (!row)
            throw Error('No current local summary revision; prepare a local summary first');
        return this.publicationSummary(current, row);
    }
    resolvePublication(input: {
        resourceId: string;
        revisionId: string;
    }) {
        this.assertOpen();
        const current = this.projection(input.resourceId),
            row = this.s.one('SELECT * FROM summary_revisions WHERE id=? AND target_resource=?', input.revisionId, input.resourceId);
        if (!row)
            throw Error('Retained contribution summary revision missing');
        return this.publicationSummary(current, row);
    }
    private publicationSummary(current: ReturnType<Contributions['projection']>, row: SummaryRevision) {
        const data = this.retainedSummary(current, row);
        if (!data.complete)
            throw Error('Contribution summary is incomplete; inspect missing observations and prepare a current revision');
        const r = current.target;
        return {
            resourceId: r.id, revisionId: row.id, revision: row.revision,
            lineageKey: jsonSha256(['github.com', r.repository_id, r.repository_node, r.kind, r.resource_id, r.resource_node]),
            repository: r.data.input.repository, parent: { kind: r.kind as 'issue' | 'pull-request', number: r.number, nodeId: r.resource_node },
            memberFingerprint: current.memberFingerprint, body: data.body, bodyHash: data.payloadHash
        };
    }
    prepare(input: {
        resourceId: string;
        expectedRevision?: number;
    }) {
        this.assertOpen();
        return this.s.tx(() => {
            const current = this.projection(input.resourceId);
            const { target, selected, memberFingerprint } = current;
            const latest = this.s.one('SELECT revision FROM summary_revisions WHERE target_resource=? ORDER BY revision DESC LIMIT 1', target.id);
            if (input.expectedRevision !== undefined && input.expectedRevision !== (latest?.revision ?? 0))
                throw Error('Summary revision changed');
            const existing = this.s.one('SELECT * FROM summary_revisions WHERE target_resource=? AND member_fingerprint=?', target.id, memberFingerprint);
            if (existing)
                return this.retainedSummary(current, existing);
            const revision = (latest?.revision ?? 0) + 1, id = randomUUID(), data = current.render(revision);
            this.s.run('INSERT INTO summary_revisions VALUES(?,?,?,?,?)', id, target.id, revision, memberFingerprint, JSON.stringify(data));
            for (const oid of selected)
                this.s.run('INSERT INTO summary_members VALUES(?,?)', id, oid);
            return { ...data, revisionId: id, revision };
        });
    }
    startRefresh() {
        this.assertOpen();
        if (!this.reader)
            throw Error('Configure contribution reader before running refresh');
        if (!this.timer) {
            // A foreground read can select another credential without replacing this collector's authority.
            const reader = this.reader;
            const round = async () => {
                // Keep the automatic round shorter than its one-minute cadence.
                if (!this.activeReads && !this.stopped)
                    await Promise.all(this.refreshJobs({ signal: githubReadSignal([], 15000) }, reader));
            };
            const refresh = () => void round().catch(() => {});
            refresh();
            this.timer = setInterval(refresh, 60000);
        }
    }
    async close() {
        this.stopped = true;
        if (this.timer)
            clearInterval(this.timer);
        this.abort.abort();
        if (this.activeReads) await Promise.allSettled(this.activeReads.jobs.values());
    }
}
