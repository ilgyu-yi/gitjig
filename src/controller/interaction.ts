import { reconcileTerminalRoleInput } from './terminal-role-input.js';
import { manualReservationRefunded, matchesManualInput } from './manual-input.js';
import { hasNativeInputAttempt } from './capacity-settlement.js';
import { assertConversationExecutable, assertWorkConversation, governedConversationHolds, nativeInputRecoveryRequired } from './completed-resources.js';
import { ConversationLifecycleHeld, InputRoutingUnavailable } from './types.js';
import { coordinationNoticeContent, coordinationNoticeType, relevantCoordinators, writeNotice } from './conversation-results.js';
import { nativeCheckpoint } from './history.js';
import { privateFile } from './ownership.js';
import { openNativeSeedHistory, validateNativeSeed, currentNativeHeader } from './native-seed.js';
import { randomUUID } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';
import {
    prepareCapturedInput, assertCapturedInputRun, consumeInputContext, inspectCapturedInputSource, type ContextReceipt, type PreparedContextComparison
} from './input-context.js';
import { observeCapturedInputPresentation, readOriginalGoalObjective, readGeneratedGoalObjective, singleText } from './captured-input-presentation.js';
import { jsonSha256, sha256 } from '../shared/digest.js';
import { sameNativeIdentity } from './native-identity.js';
import type { Store } from './store.js';
import { validateModelChoice, writeConversationModelChoice, type ModelChoiceInput } from './model-choice.js';
import {
    inputDeliveryCheckStopped, rolePresentationStage, type ConversationView, type RelationView, type NativeRegistration, type NativeIdentity,
    type NativeLifecycle, type InteractionEvent, type DraftReceipt, type InputOptions, type InputReceipt, type IndependentConversationOptions
} from './interaction-types.js';
import { captureNativeProviderActivity } from '../pi/native-provider-activity.js';
import { recoverInterruptedWait, supersedeInterruptedWait } from './consumed-wait.js';
import { prepareInputQueue, assertInputQueueCapacity } from './input-queue.js';
import { directChangeOwner, directOwnerBinding, ownerFeedback } from './owner-change-feedback.js';
import { assertGoalCompletionReviewInput, type GoalCompletionReviewInput } from './goal-evidence.js';
import { isUuid, sameJson } from '../shared/values.js';
import { boundedSqlString } from './sql-bounds.js';
function validCancelledSendPreview(preview: unknown): preview is string {
    return typeof preview === 'string' && preview.length > 0 && preview.length <= 160 &&
        !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(preview);
}
const conversationViewRows = `SELECT c.id, c.project, c.history, c.generation,
    s.conversation AS state_id, s.data, s.native_id, s.work, s.resource, s.direction, s.human_used, s.archived,
    r.child AS relation_id, r.parent, r.revision AS relation_revision,
    v.conversation AS view_id, v.draft_revision, v.draft, v.scroll_entry, v.scroll_offset, v.follow_end,
    CASE WHEN length(v.cancelled_send)<=2048 AND json_valid(v.cancelled_send) THEN
        CASE WHEN json_extract(v.cancelled_send,'$.generation')=c.generation AND json_extract(v.cancelled_send,'$.direction')=s.direction
            AND json_type(v.cancelled_send,'$.preview')='text'
            THEN json_extract(v.cancelled_send,'$.preview') END END AS cancelled_send_preview
    FROM conversations c
    LEFT JOIN conversation_state s ON s.conversation=c.id
    LEFT JOIN conversation_relations r ON r.child=c.id
    LEFT JOIN conversation_views v ON v.conversation=c.id`;
export class Interactions {
    private nativeUnsub = new Map<string, () => void>();
    private initialObserved = new Set<string>();
    private nativePending = new Map<string, string>();
    private routing = new Map<string, {
        inputId: string;
        registration: NativeRegistration;
        phase: 'preparing' | 'delivering';
        settling: boolean;
        done: Promise<void>;
        sdkTail: Promise<unknown> | undefined;
    }>();
    private queuedText = new Map<string, {
        inputId: string;
        registration: NativeRegistration;
        text: string;
        roleInput?: string;
        comparison?: PreparedContextComparison;
    }>();
    private readonly roleMessages = new WeakMap<NativeRegistration, Map<string, {
        message: Parameters<typeof singleText>[0];
        stamp: string;
    }>>();
    private live = new Map<string, NativeRegistration>();
    private providerActivity = new WeakMap<NativeRegistration, import('../pi/native-provider-activity.js').NativeProviderActivity>();
    private listeners = new Set<(event: InteractionEvent) => void>();
    private firstTitleInput?: StatementSync;
    private managedTitleSource?: StatementSync;
    constructor(private store: Store, private assertOpen: () => void, private stateRoot?: string, private admit: (cid: string) => void = () => {}) {
    }
    private ensure(id: string) {
        if (!this.store.one('SELECT id FROM conversations WHERE id=?', id))
            throw new Error('Unknown conversation');
        this.store.run('INSERT OR IGNORE INTO conversation_state(conversation,data) VALUES(?,?)', id, '{}');
        this.store.run('INSERT OR IGNORE INTO conversation_relations(child) VALUES(?)', id);
        this.store.run('INSERT OR IGNORE INTO conversation_views(conversation) VALUES(?)', id);
    }
    create(options: IndependentConversationOptions = {}): ConversationView {
        return this.createInitialized(options);
    }
    createWithModelChoice(options: IndependentConversationOptions, choice: ModelChoiceInput, assertCurrent: () => void): ConversationView {
        return this.createInitialized(options, validateModelChoice(choice), assertCurrent);
    }
    private createInitialized(options: IndependentConversationOptions, choice?: ModelChoiceInput, assertCurrent?: () => void): ConversationView {
        this.assertOpen();
        const project = options.projectId ?? null;
        if (project !== null && !this.store.one('SELECT id FROM projects WHERE id=?', project))
            throw new Error('Unknown registered project');
        const id = randomUUID();
        this.store.tx(() => {
            assertCurrent?.();
            this.store.run('INSERT INTO conversations VALUES(?,?,NULL,0,?)', id, project, 'IDLE');
            this.ensure(id);
            if (options.initialDraft !== undefined)
                this.draft({ conversationId: id, expectedRevision: 0, text: options.initialDraft });
            if (choice)
                writeConversationModelChoice(this.store, id, choice, 0);
        });
        return this.inspect(id);
    }
    list(): ConversationView[] {
        this.assertOpen();
        const views = this.store.all(`${conversationViewRows} ORDER BY c.rowid`).map(row => this.projectView(row)).filter(view => !view.deleted);
        this.labelRequests(views);
        return views;
    }
    private labelRequests(views: ConversationView[]) {
        const unnamed = new Map(views.filter(view => !view.role && !view.userLabel).map(view => [view.conversationId, view]));
        if (!unnamed.size) return;
        const bound = [...unnamed.values()].filter(view => view.workId && view.projectId !== null).map(view => view.conversationId);
        const managed = new Map<string, { text: string; sourceOrder: number }>();
        if (bound.length) {
            const owners = this.managedTitleSource ??= this.store.db.prepare(`SELECT s.conversation,w.project,substr(s.raw,1,4096) AS text,s.rowid AS sourceOrder
                FROM change_state c JOIN works w ON w.id=c.work JOIN sources s ON s.id=w.source
                WHERE s.conversation IN (SELECT value FROM json_each(?)) AND ${directOwnerBinding}
                GROUP BY s.conversation,w.project HAVING count(*)=1`);
            for (const row of owners.iterate(JSON.stringify(bound))) {
                const id = row.conversation as string;
                if (unnamed.get(id)?.projectId === row.project)
                    managed.set(id, { text: row.text as string, sourceOrder: row.sourceOrder as number });
            }
        }
        // Stream one original input per conversation. Whitespace normalization and
        // goal attribution need the original text before shortening the title.
        const inputs = this.firstTitleInput ??= this.store.db.prepare(`SELECT ids.value AS conversation,i.id,i.source,i.text,s.rowid AS sourceOrder,
            CASE WHEN length(CAST(i.data AS BLOB))<=65536 AND length(CAST(i.text AS BLOB))<=131072 AND s.raw=i.text
                AND json_valid(i.data) AND json_valid(s.origin) THEN
                CASE WHEN json_extract(s.origin,'$.kind')='owner-conversation-input'
                THEN json_extract(i.data,'$.ownerGoalStart') END
            END AS goalStart,
            CASE WHEN length(CAST(s.origin AS BLOB))<=65536 AND json_valid(s.origin)
                THEN json_extract(s.origin,'$.kind') END AS sourceKind
            FROM json_each(?) ids LEFT JOIN conversation_inputs i ON i.rowid=(
                SELECT rowid FROM conversation_inputs WHERE conversation=ids.value AND text IS NOT NULL ORDER BY rowid LIMIT 1)
            LEFT JOIN sources s ON s.id=i.source AND s.conversation=i.conversation
        `);
        for (const row of inputs.iterate(JSON.stringify([...unnamed.keys()]))) {
            const id = row.conversation as string, view = unnamed.get(id)!, owner = managed.get(id);
            if (owner && (row.text === null || row.sourceOrder !== null && owner.sourceOrder < Number(row.sourceOrder))) {
                const title = owner.text.replace(/[\s\x00-\x1f\x7f-\x9f]+/gu, ' ').trim();
                if (title) {
                    view.label = Array.from(title).slice(0, 80).join('');
                    continue;
                }
            }
            if (typeof row.text !== 'string') continue;
            const objective = row.goalStart ? readOriginalGoalObjective(this.store, id, {
                id: row.id as string, source: row.source as string, text: row.text, goalStart: row.goalStart as string
            }) : row.sourceKind === 'goal-continuation' ? readGeneratedGoalObjective(this.store, id, row.id as string)?.objective : undefined;
            if (objective) view.label = Array.from(objective.replace(/[\s\x00-\x1f\x7f-\x9f]+/gu, ' ').trim()).slice(0, 80).join('');
            else if (row.sourceKind !== 'goal-continuation') view.label = row.text.replace(/[\s\x00-\x1f\x7f-\x9f]+/gu, ' ').slice(0, 80);
        }
    }
    inspect(id: string): ConversationView {
        this.assertOpen();
        const row = this.store.one(`${conversationViewRows} WHERE c.id=?`, id);
        if (!row) throw new Error('Unknown conversation');
        const view = this.projectView(row);
        this.labelRequests([view]);
        return view;
    }
    private projectView(row: Record<string, any>): ConversationView {
        if (row.state_id === null || row.relation_id === null || row.view_id === null) {
            this.ensure(row.id);
            row = this.store.one(`${conversationViewRows} WHERE c.id=?`, row.id);
        }
        const data = JSON.parse(row.data);
        const roleTitle = data.role ? data.role + (data.purpose ? ' · ' + data.purpose : '') : undefined;
        const label = roleTitle ? (data.userLabel ? `${roleTitle} · ${data.userLabel}` : roleTitle)
            : data.userLabel || (row.project ? 'Investigation' : 'Control conversation');
        const roleStage = rolePresentationStage(data.role, data.roleStage);
        return {
            conversationId: row.id, label, ...(data.userLabel ? { userLabel: data.userLabel } : {}),
            ...(data.role ? { role: data.role } : {}), ...(roleStage ? { roleStage } : {}),
            projectId: row.project, generation: row.generation, state: row.resource, historyRef: row.history,
            nativeSessionId: row.native_id, workId: row.work, parentId: row.parent, relationRevision: row.relation_revision,
            directionRevision: row.direction, draft: { revision: row.draft_revision, text: row.draft },
            ...(validCancelledSendPreview(row.cancelled_send_preview)
                ? { cancelledSendPreview: row.cancelled_send_preview } : {}),
            scroll: { entryId: row.scroll_entry, offset: row.scroll_offset, followEnd: !!row.follow_end },
            humanLastUsed: row.human_used, inputNeeded: !!data.dialogs?.length, archived: !!row.archived,
            deleted: !!data.lifecycle?.deleted, ...(data.lifecycle ? { lifecycle: data.lifecycle } : {}),
            ...(data.noticeDeliveryStatus ? { coordinationDelivery: data.noticeDeliveryStatus } : {})
        };
    }
    name(input: {
        conversationId: string;
        expectedGeneration: number;
        name: string | null;
    }): ConversationView {
        this.assertOpen();
        if (input.name !== null && typeof input.name !== 'string')
            throw new Error('Conversation name must be text or an explicit reset');
        if (input.name !== null && /[\x00-\x1f\x7f-\x9f]/u.test(input.name))
            throw new Error('Conversation name cannot contain control characters');
        const name = input.name === null ? null : input.name.trim();
        if (name !== null && (!name || name.length > 120 || /[\x00-\x1f\x7f-\x9f]/u.test(name)))
            throw new Error('Conversation name requires 1..120 UTF-16 code units without control characters');
        return this.store.tx(() => {
            assertConversationExecutable(this.store, input.conversationId);
            if (this.inspect(input.conversationId).generation !== input.expectedGeneration)
                throw new Error('Stale conversation generation');
            const row = this.store.one('SELECT data FROM conversation_state WHERE conversation=?', input.conversationId), data = JSON.parse(row.data);
            if (name === null)
                delete data.userLabel;
            else
                data.userLabel = name;
            this.store.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify(data), input.conversationId);
            return this.inspect(input.conversationId);
        });
    }
    parent(options: {
        childId: string;
        parentId: string | null;
        expectedRevision: number;
        actor?: NativeIdentity;
    }): RelationView {
        this.assertOpen();
        const receipt = this.store.tx(() => {
            assertConversationExecutable(this.store, options.childId);
            this.ensure(options.childId);
            if (options.parentId) {
                assertConversationExecutable(this.store, options.parentId);
                this.ensure(options.parentId);
            }
            const current = this.store.one('SELECT * FROM conversation_relations WHERE child=?', options.childId);
            if (current.revision !== options.expectedRevision)
                throw new Error('Relation revision conflict');
            const seen = new Set([options.childId]);
            let next = options.parentId;
            while (next) {
                if (seen.has(next))
                    throw new Error('Conversation parent cycle refused');
                seen.add(next);
                next = this.store.one('SELECT parent FROM conversation_relations WHERE child=?', next)?.parent ?? null;
            }
            this.store.run('UPDATE conversation_relations SET parent=?,revision=revision+1 WHERE child=?', options.parentId, options.childId);
            for (const target of new Set<string>([current.parent, options.parentId].filter((id): id is string => typeof id === 'string')))
                writeNotice(this.store, target,
                    {
                        kind: 'parent-changed', eventKey: `parent:${options.childId}:${current.revision + 1}`, conversationId: options.childId,
                        oldParentId: current.parent, newParentId: options.parentId, fromRevision: current.revision, toRevision: current.revision + 1,
                        actor: options.actor ?? { kind: 'owner', uid: process.getuid?.() ?? null }
                    });
            return { childId: options.childId, parentId: options.parentId, revision: current.revision + 1 };
        });
        this.noticeCommitted(options.childId);
        return receipt;
    }
    lifecycleCommit(id: string, expectedGeneration: number, kind: 'archive' | 'restore' | 'delete') {
        this.assertOpen();
        return this.store.tx(() => {
            assertConversationExecutable(this.store, id, true);
            const view = this.inspect(id);
            if (view.generation !== expectedGeneration)
                throw Error('Stale lifecycle generation');
            const saved = kind === 'restore' ? undefined : this.lastView();
            const survivor = saved?.id === id ? saved.second : null;
            const row = this.store.one('SELECT data FROM conversation_state WHERE conversation=?', id),
                data = JSON.parse(row.data),
                at = Date.now(),
                actionId = randomUUID();
            const lifecycle = {
                ...data.lifecycle, lastAction: { kind, actionId, at }, ...(kind === 'delete'
                    ? { deleted: { conversationId: id, generation: expectedGeneration, actionId, uid: process.getuid?.() ?? null, at } }
                    : {})
            };
            this.store.run('UPDATE conversation_state SET archived=?,data=? WHERE conversation=?',
                kind === 'archive' ? 1 : kind === 'restore' ? 0 : (view.archived ? 1 : 0), JSON.stringify({ ...data, lifecycle }), id);
            if (kind !== 'restore')
                this.store.run('UPDATE interaction_view SET selected=CASE WHEN selected=? THEN ? ELSE selected END,second=NULL WHERE id=1 AND (selected=? OR second=?)',
                    id, survivor, id, id);
            return {
                conversationId: id, generation: expectedGeneration,
                outcome: kind === 'delete' ? 'deleted' : kind === 'archive' ? 'archived' : 'restored', actionId
            };
        });
    }
    draft(options: {
        conversationId: string;
        expectedRevision: number;
        text: string;
    }): DraftReceipt {
        this.assertOpen();
        this.ensure(options.conversationId);
        if (Buffer.byteLength(options.text) > 512 * 1024)
            throw new Error('Draft exceeds 512 KiB. Shorten it in the editor before saving.');
        const row = this.store.one('SELECT * FROM conversation_views WHERE conversation=?', options.conversationId);
        if (row.draft_revision !== options.expectedRevision)
            throw new Error('Draft revision conflict; keep current editor text');
        if (row.draft === options.text)
            return { conversationId: options.conversationId, revision: row.draft_revision, text: options.text };
        this.store.run('UPDATE conversation_views SET draft_revision=draft_revision+1,draft=? WHERE conversation=?', options.text, options.conversationId);
        return { conversationId: options.conversationId, revision: row.draft_revision + 1, text: options.text };
    }
    /** Presentation only. A newer input direction wins over a late cancellation. */
    recordCancelledSend(options: {
        conversationId: string;
        expectedGeneration: number;
        expectedDirection: number;
        preview: string;
    }): boolean {
        this.assertOpen();
        const { conversationId, expectedGeneration, expectedDirection, preview } = options;
        if (!validCancelledSendPreview(preview))
            throw Error('Invalid cancelled-send preview');
        return this.store.tx(() => {
            const row = this.store.one(`SELECT c.generation, s.direction, s.archived, s.data, v.conversation AS view_id
                FROM conversations c LEFT JOIN conversation_state s ON s.conversation=c.id
                LEFT JOIN conversation_views v ON v.conversation=c.id WHERE c.id=?`, conversationId);
            if (!row)
                throw Error('Unknown conversation');
            if (row.data === null || row.view_id === null)
                this.ensure(conversationId);
            if (row.generation !== expectedGeneration || (row.direction ?? 0) !== expectedDirection ||
                row.archived || JSON.parse(row.data ?? '{}').lifecycle?.deleted)
                return false;
            this.store.run('UPDATE conversation_views SET cancelled_send=? WHERE conversation=?',
                JSON.stringify({ generation: expectedGeneration, direction: expectedDirection, preview }), conversationId);
            return true;
        });
    }
    allocateRole(options: {
        workId: string;
        runId: string;
        launchId: string;
        role: string;
        purpose?: string;
        stage?: unknown;
    }): NativeIdentity {
        assertWorkConversation(this.store, options.workId);
        const w = this.store.one('SELECT * FROM works WHERE id=?', options.workId);
        const c = this.create({ projectId: w.project });
        const parent = JSON.parse(w.data).conversation;
        if (parent)
            this.parent({ childId: c.conversationId, parentId: parent, expectedRevision: 0 });
        return this.store.tx(() => {
            const initialInputId = randomUUID();
            // Binding the input ends the pre-allocation window. Commit both
            // facts together before the caller can request capacity.
            this.store.run(`UPDATE role_launches SET data=json_remove(data,'$.pendingRoleInput')
                WHERE id=? AND run=? AND work=? AND status='CREATED' AND json_extract(data,'$.pendingRoleInput')=run`,
                options.launchId, options.runId, w.id);
            this.store.run('UPDATE conversations SET generation=1,state=? WHERE id=?', 'QUEUED', c.conversationId);
            this.store.run('UPDATE conversation_state SET work=?,resource=?,data=? WHERE conversation=?', w.id, 'QUEUED',
                JSON.stringify({
                    role: options.role, purpose: options.purpose, runId: options.runId,
                    roleStage: rolePresentationStage(options.role, options.stage)
                }),
                c.conversationId);
            this.store.run('INSERT INTO conversation_inputs VALUES(?,?,?,?,?,?,?,?,?)', initialInputId, c.conversationId, 1, w.id, w.source,
                'INITIAL_RESERVED', 'initial', null, JSON.stringify({ launchId: options.launchId }));
            return {
                conversationId: c.conversationId, workId: w.id, runId: options.runId, launchId: options.launchId, generation: 1,
                directionRevision: 0, initialInputId
            };
        });
    }
    reconcileTerminalRoleInput(conversationId: string, generation: number) {
        if (!this.live.has(conversationId))
            reconcileTerminalRoleInput(this.store, conversationId, generation);
    }
    /** Commit the producer outcome and conversation disposition together.
     * Listeners can only observe the committed state. */
    cleanup(identity: NativeIdentity, receipt: {
        cleanup: string;
        settled: boolean;
    }, settleProducer?: () => 'WAITING' | 'IDLE') {
        const committed = this.store.tx(() => {
            const resource = settleProducer?.() ?? 'IDLE';
            const state = this.store.one(`SELECT s.data FROM conversation_state s JOIN conversations c ON c.id=s.conversation
                WHERE c.id=? AND c.generation=? AND s.work=?`, identity.conversationId, identity.generation, identity.workId);
            const data = state && JSON.parse(state.data);
            if (data?.runId !== identity.runId) return false;
            const clean = receipt.settled && ['removed', 'not-allocated', 'unbound'].includes(receipt.cleanup);
            this.store.run('UPDATE conversation_state SET resource=?,data=? WHERE conversation=?',
                clean && !nativeInputRecoveryRequired(this.store, identity.conversationId) ? resource : 'UNKNOWN',
                JSON.stringify({ ...data, cleanup: receipt }), identity.conversationId);
            if (clean && data.explicitContinuation?.newRunId === identity.runId)
                supersedeInterruptedWait(this.store, identity.conversationId, identity.workId, identity.initialInputId, identity.runId);
            if (clean) this.reconcileTerminalRoleInput(identity.conversationId, identity.generation);
            return true;
        });
        if (committed) this.emit({ conversationId: identity.conversationId, generation: identity.generation, type: 'cleanup', data: receipt });
    }
    project(options: {
        conversationId: string;
        projectId: string | null;
        expectedGeneration: number;
    }) {
        this.assertOpen();
        const queue = prepareInputQueue(this.store, options.conversationId);
        return this.store.tx(() => {
            assertConversationExecutable(this.store, options.conversationId);
            const view = this.inspect(options.conversationId),
                state = this.store.one('SELECT data FROM conversation_state WHERE conversation=?', view.conversationId),
                data = JSON.parse(state.data);
            if (view.archived || view.generation !== options.expectedGeneration || view.state !== 'IDLE' || this.live.has(view.conversationId) ||
                data.continuationAuthorized || queue.pending.length ||
                this.store.one("SELECT id FROM conversation_dependencies WHERE waiting=? AND state='PENDING'", view.conversationId))
                throw new Error('PROJECT_SCOPE_UNAVAILABLE: requires exact idle reconciled conversation');
            if (options.projectId !== null && !this.store.one('SELECT id FROM projects WHERE id=?', options.projectId))
                throw new Error('Unknown registered project');
            if (view.projectId === options.projectId)
                return view;
            const unsettled = governedConversationHolds(this.store, view.conversationId)
                .filter(hold => hold.settlementUnconfirmed).map(hold => hold.reason);
            if (unsettled.length)
                throw new ConversationLifecycleHeld(unsettled);
            queue.assertCurrent();
            const source = randomUUID(),
                transition = {
                    sourceId: source, conversationId: view.conversationId, priorProjectId: view.projectId, projectId: options.projectId,
                    priorWorkId: view.workId, fromGeneration: view.generation, toGeneration: view.generation + 1
                };
            this.store.run('INSERT INTO sources VALUES(?,?,?,?)', source, view.conversationId,
                JSON.stringify({ kind: 'owner-scope-transition', uid: process.getuid?.(), event: randomUUID() }), JSON.stringify(transition));
            this.store.run('UPDATE conversations SET project=?,generation=generation+1 WHERE id=?', options.projectId, view.conversationId);
            this.store.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify({ ...data, scopeTransition: transition }),
                view.conversationId);
            return this.inspect(view.conversationId);
        });
    }
    /** Project selection advances generation even before the first request.
     * Other generation changes must never qualify as initial owner setup. */
    onlyProjectSelections(view: ConversationView): boolean {
        if (view.generation === 0)
            return true;
        if (!view.projectId || !Number.isSafeInteger(view.generation) || view.generation < 1)
            return false;
        const rows = this.store.db.prepare(`SELECT id,${boundedSqlString('origin', 1024)} AS origin,
            ${boundedSqlString('raw', 2048)} AS raw FROM sources WHERE conversation=?
            AND CASE WHEN json_valid(origin) THEN json_extract(origin,'$.kind')='owner-scope-transition' END ORDER BY rowid`);
        let generation = 0, previous;
        for (const row of rows.iterate(view.conversationId)) {
            if (typeof row.origin !== 'string' || typeof row.raw !== 'string' || !isUuid(row.id))
                return false;
            const origin = JSON.parse(row.origin);
            let transition;
            try { transition = JSON.parse(row.raw); }
            catch { return false; }
            if (origin.uid !== process.getuid?.() || !isUuid(origin.event) || transition?.sourceId !== row.id ||
                transition.conversationId !== view.conversationId || transition.priorWorkId !== null ||
                transition.fromGeneration !== generation || transition.toGeneration !== generation + 1 ||
                typeof transition.projectId !== 'string' || !transition.projectId || transition.projectId === transition.priorProjectId ||
                (previous ? transition.priorProjectId !== previous.projectId :
                    transition.priorProjectId !== null && typeof transition.priorProjectId !== 'string'))
                return false;
            previous = transition;
            generation++;
        }
        if (generation !== view.generation || previous?.projectId !== view.projectId)
            return false;
        const state = this.store.one('SELECT data FROM conversation_state WHERE conversation=?', view.conversationId);
        return !!state && sameJson(previous, JSON.parse(state.data).scopeTransition);
    }
    scroll(options: {
        conversationId: string;
        entryId: string | null;
        offset: number;
        followEnd: boolean;
    }) {
        this.assertOpen();
        this.ensure(options.conversationId);
        if (!Number.isSafeInteger(options.offset) || options.offset < 0)
            throw new Error('Invalid scroll offset');
        this.store.run('UPDATE conversation_views SET scroll_entry=?,scroll_offset=?,follow_end=? WHERE conversation=?', options.entryId,
            options.offset, options.followEnd ? 1 : 0, options.conversationId);
    }
    private lastView() {
        return this.store.one(`SELECT c.id, companion.conversation AS second FROM interaction_view v
            JOIN conversations c ON c.id=v.selected JOIN conversation_state s ON s.conversation=c.id
            LEFT JOIN conversation_state companion ON companion.conversation=v.second AND v.second<>v.selected
                AND companion.archived=0 AND CASE WHEN json_valid(companion.data)
                    THEN COALESCE(json_extract(companion.data,'$.lifecycle.deleted'),0)=0 ELSE 0 END
            WHERE v.id=1 AND s.archived=0 AND COALESCE(json_extract(s.data,'$.lifecycle.deleted'),0)=0`);
    }
    entry(): {
        conversationId: string;
        reason: 'last-view' | 'recent-view';
        secondConversationId?: string;
    } | undefined {
        this.assertOpen();
        const selected = this.lastView();
        if (selected)
            return { conversationId: selected.id, reason: 'last-view', ...(selected.second ? { secondConversationId: selected.second } : {}) };
        const recent = this.store.one(`SELECT c.id FROM conversations c JOIN conversation_state s ON s.conversation=c.id
            WHERE s.archived=0 AND COALESCE(json_extract(s.data,'$.lifecycle.deleted'),0)=0 AND s.human_used>0
            ORDER BY s.human_used DESC,c.id LIMIT 1`);
        return recent ? { conversationId: recent.id, reason: 'recent-view' } : undefined;
    }
    view(options: {
        selectedId: string;
        secondId?: string | null;
    }) {
        this.assertOpen();
        assertConversationExecutable(this.store, options.selectedId, false, true);
        this.ensure(options.selectedId);
        if (options.secondId) {
            assertConversationExecutable(this.store, options.secondId, false, true);
            this.ensure(options.secondId);
        }
        this.store.run('INSERT INTO interaction_view VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET selected=excluded.selected,second=excluded.second',
            options.selectedId, options.secondId ?? null);
        const humanUse = Date.now();
        this.store.run('UPDATE conversation_state SET human_used=? WHERE conversation=?', humanUse, options.selectedId);
        if (options.secondId && options.secondId !== options.selectedId)
            this.store.run('UPDATE conversation_state SET human_used=? WHERE conversation=?', humanUse, options.secondId);
    }
    dialogs(options: {
        identity: NativeIdentity;
        requestIds: readonly string[];
    }) {
        if (!this.matches(options.identity))
            throw new Error('Stale native dialog identity');
        if (options.requestIds.length > 16 || new Set(options.requestIds).size !== options.requestIds.length)
            throw new Error('Dialog queue exceeds finite profile');
        const row = this.store.one('SELECT data FROM conversation_state WHERE conversation=?', options.identity.conversationId);
        this.store.run('UPDATE conversation_state SET data=? WHERE conversation=?',
            JSON.stringify({ ...JSON.parse(row.data), dialogs: [...options.requestIds] }), options.identity.conversationId);
    }
    async history(id: string) {
        this.assertOpen();
        const live = this.getHandle(id);
        if (live)
            return { sessionManager: live.sessionManager, cwd: live.sessionManager.getCwd() };
        const view = this.inspect(id);
        if (!view.historyRef)
            return null;
        const rows = this.store.all("SELECT data FROM runs WHERE json_extract(data,'$.nativeSessionId')=? ORDER BY rowid DESC", view.nativeSessionId);
        const proof = rows.map(row => JSON.parse(row.data)).find(data => data.nativeCheckpoint && data.historyRef === view.historyRef);
        const data = JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', id).data);
        if (Object.hasOwn(data, 'nativeSeed')) {
            if (!this.stateRoot)
                throw new Error('Native seed requires trusted controller state root');
            const seed = validateNativeSeed(data.nativeSeed, view, this.stateRoot);
            if (!this.store.one('SELECT id FROM conversations WHERE id=?', seed.source.conversationId))
                throw new Error('Native seed source provenance unavailable');
            const history = await openNativeSeedHistory(seed, view, this.stateRoot);
            // A genuine later run is the current checkpoint; it cannot discard
            // the seed prefix/provenance that admitted the first branch turn.
            if (proof?.nativeCheckpoint) {
                if (proof.nativeSessionId !== view.nativeSessionId)
                    throw new Error('Native history checkpoint identity mismatch');
                await nativeCheckpoint(view.historyRef, proof.nativeCheckpoint);
            }
            this.assertOpen();
            const current = this.inspect(id);
            if (current.generation !== view.generation || current.historyRef !== view.historyRef ||
                current.nativeSessionId !== view.nativeSessionId || current.deleted !== view.deleted || current.archived !== view.archived ||
                !sameJson(JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', id).data).nativeSeed, seed))
                throw new Error('Native seed target changed during history retrieval');
            return history;
        }
        if (!proof?.nativeCheckpoint || proof.nativeSessionId !== view.nativeSessionId)
            throw new Error('Required native history checkpoint unavailable');
        await privateFile(view.historyRef);
        await nativeCheckpoint(view.historyRef, proof.nativeCheckpoint);
        await currentNativeHeader(view.historyRef, view.nativeSessionId!);
        this.assertOpen();
        const { SessionManager } = await import('@earendil-works/pi-coding-agent');
        const manager = SessionManager.open(view.historyRef);
        if (manager.getSessionId() !== view.nativeSessionId)
            throw new Error('Native history identity changed');
        return { sessionManager: manager, cwd: manager.getCwd() };
    }
    /** Controller-created continuation, never a new owner direction or authority grant. */
    enqueueGenerated(options: InputOptions, generated: {
        goalId: string;
        revision: number;
        completionReview?: GoalCompletionReviewInput;
    }, accept?: (receipt: InputReceipt) => void): InputReceipt {
        return this.enqueue(options, undefined, undefined, undefined, generated, accept);
    }
    /** Trusted owner entry: commit its synchronous state transition with the input. */
    enqueueOwnerEntry(options: InputOptions, accept: (receipt: InputReceipt) => void): InputReceipt {
        return this.enqueue(options, undefined, undefined, undefined, undefined, accept);
    }
    enqueue(options: InputOptions, actor?: NativeIdentity, trustedAdmission?: () => void, captured?: ContextReceipt, generated?: {
        goalId: string;
        revision: number;
        completionReview?: GoalCompletionReviewInput;
    }, accept?: (receipt: InputReceipt) => void): InputReceipt {
        this.assertOpen();
        this.assertInputReady(options.conversationId);
        if (!options.text.trim())
            throw new Error('Input must be nonempty and at most 512 KiB');
        if (generated?.completionReview !== undefined) {
            if (actor || captured) throw Error('Goal completion review cannot acquire owner or agent file-context authority');
            assertGoalCompletionReviewInput(options.text, generated.completionReview, generated);
        } else if (Buffer.byteLength(options.text) > 512 * 1024) {
            throw new Error('Input must be nonempty and at most 512 KiB');
        }
        if (options.attachments?.length)
            throw new Error('Attachments require owned capture receipt before dispatch');
        const queue = prepareInputQueue(this.store, options.conversationId);
        assertInputQueueCapacity(queue);
        const receipt = this.store.tx(() => {
            this.admit(options.conversationId);
            assertConversationExecutable(this.store, options.conversationId);
            const v = this.inspect(options.conversationId);
            if (v.archived || v.generation !== options.expectedGeneration)
                throw new Error('Stale/archived input target');
            if (options.draftRevision !== undefined && v.draft.revision !== options.draftRevision)
                throw new Error('Draft revision changed');
            trustedAdmission?.();
            assertInputQueueCapacity(queue);
            if (!actor && !generated) {
                for (const prior of this.store.all("SELECT i.*,s.origin FROM conversation_inputs i JOIN sources s ON s.id=i.source WHERE i.conversation=? AND i.state IN ('QUEUED','NATIVE_PENDING')",
                    v.conversationId)) {
                    if (!['agent-conversation-input', 'agent-assignment'].includes(JSON.parse(prior.origin).kind))
                        continue;
                    const pending = this.nativePending.get(v.conversationId);
                    if (pending === prior.id) {
                        const cleared = this.live.get(v.conversationId)?.session.clearQueue();
                        if (!cleared || !this.clearedMatches(prior.id, cleared)) {
                            this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'UNKNOWN', v.conversationId);
                        }
                        this.nativePending.delete(v.conversationId);
                        this.queuedText.delete(v.conversationId);
                    }
                    this.store.run('UPDATE conversation_inputs SET state=?,data=? WHERE id=?', 'CONFLICTED',
                        JSON.stringify({
                            ...JSON.parse(prior.data), reason: 'New direct owner direction supersedes unconsumed parent input',
                            newRevision: v.directionRevision + 1
                        }),
                        prior.id);
                }
            }
            const retainedWork = v.workId ? this.store.one('SELECT * FROM works WHERE id=?', v.workId) : null,
                affectedWork = retainedWork?.project === v.projectId ? retainedWork : null;
            const inputId = randomUUID(), sourceId = randomUUID(), revision = v.directionRevision + 1;
            if (captured && actor)
                throw new Error('Agent text cannot acquire host file context');
            const context = captured ? consumeInputContext(captured, options, {
                projectId: v.projectId,
                root: v.projectId ? this.store.one('SELECT root FROM projects WHERE id=?', v.projectId).root : null, inputId, sourceId
            }) : undefined;
            this.store.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, v.conversationId, JSON.stringify({
                ...(generated
                    ? { kind: 'goal-continuation', ...generated, event: randomUUID() }
                    : actor
                        ? { kind: 'agent-conversation-input', actor, event: randomUUID() }
                        : { kind: 'owner-conversation-input', uid: process.getuid?.(), event: randomUUID() }),
                ...(context ? { context: context.manifest } : {})
            }), context?.raw ?? options.text);
            this.store.run('INSERT INTO conversation_inputs VALUES(?,?,?,?,?,?,?,?,?)', inputId, v.conversationId, v.generation, v.workId, sourceId,
                'QUEUED', options.mode, context?.text ?? options.text, JSON.stringify(context ? { context: context.manifest } : {}));
            this.store.run('INSERT INTO conversation_directions VALUES(?,?,?,?)', v.conversationId, revision, sourceId,
                JSON.stringify({
                    inputId, classification: generated ? 'explanation' : 'unknown', effectHold: !generated,
                    affectedWorkId: generated ? null : affectedWork?.id ?? null, affectedGeneration: v.generation, affectedAssignmentId: affectedWork
                        ? JSON.parse(affectedWork.data).invocation?.assignmentId ?? JSON.parse(affectedWork.data).assignmentId ?? null
                        : null,
                    affectedRunId: affectedWork
                        ? JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', v.conversationId).data).runId ?? null
                        : null
                }));
            const state = this.store.one('SELECT data FROM conversation_state WHERE conversation=?', v.conversationId);
            this.store.run('UPDATE conversation_state SET direction=?,human_used=?,data=? WHERE conversation=?', revision,
                actor || generated ? v.humanLastUsed : Date.now(),
                JSON.stringify({ ...JSON.parse(state.data), ...(generated ? {} : { effectHold: true }) }), v.conversationId);
            this.store.run('UPDATE conversation_views SET cancelled_send=NULL WHERE conversation=? AND cancelled_send IS NOT NULL', v.conversationId);
            if (!actor && !generated)
                for (const target of relevantCoordinators(this.store, v.conversationId, affectedWork
                    ? JSON.parse(affectedWork.data).invocation?.assignmentId ?? JSON.parse(affectedWork.data).assignmentId ?? null
                    : null))
                    writeNotice(this.store, target,
                        {
                            kind: 'owner-direction-changed', eventKey: `direction:${v.conversationId}:${revision}`, conversationId: v.conversationId,
                            inputId, sourceId, revision, affectedWorkId: affectedWork?.id ?? null, classification: 'unknown', effectsHeld: true
                        });
            const receipt: InputReceipt = {
                inputId, conversationId: v.conversationId, generation: v.generation, sourceId, state: 'QUEUED',
                directionRevision: revision
            };
            if (accept?.(receipt) !== undefined)
                throw Error('Synchronous owner input transition required');
            return receipt;
        });
        const event = { conversationId: receipt.conversationId, generation: receipt.generation, type: 'input-queued', data: receipt };
        try {
            this.noticeCommitted(receipt.conversationId);
        } catch (error) {
            if (!receipt.acknowledgedDraft)
                throw error;
            this.emit(event);
            throw this.acceptedInputFailure(receipt, error, 'bookkeeping');
        }
        this.emit(event);
        return receipt;
    }
    /** Caller holds the store transaction. Handled failure is not successful delivery. */
    settleManualInput(runId: string): boolean {
        const run = this.store.one('SELECT * FROM runs WHERE id=?', runId);
        if (!run || run.phase !== 'SETTLED')
            return false;
        let proof: any;
        try {
            proof = JSON.parse(run.data);
        }
        catch {
            return false;
        }
        if (!proof || typeof proof !== 'object')
            return false;
        const declared = proof.manualAction, action = declared?.kind ?? proof.nativeManualAttempted;
        const shell = declared?.kind === 'bash';
        const interrupted = proof.outcome === 'interrupted';
        const attempted = hasNativeInputAttempt(proof);
        if (proof.kind !== 'ordinary-conversation' || proof.outcome !== 'unavailable' && !interrupted ||
            !['removed', 'not-allocated', 'unbound'].includes(proof.cleanup) || !shell && !['compact', 'navigate-tree'].includes(action) ||
            (shell || interrupted) && attempted ||
            run.reservation !== 'consumed' && (attempted || !manualReservationRefunded(this.store, run)) ||
            typeof proof.initialInputId !== 'string' || (proof.nativeManualAttempted !== undefined && proof.nativeManualAttempted !== action))
            return false;
        const input = this.store.one('SELECT * FROM conversation_inputs WHERE id=?', proof.initialInputId);
        if (!input || input.state !== 'INITIAL_RESERVED' || input.work !== run.work ||
            input.conversation !== proof.conversation || input.text !== proof.raw)
            return false;
        let data: any;
        try {
            data = JSON.parse(input.data);
        }
        catch {
            return false;
        }
        if (!data?.manual || data.manual.kind !== action || !matchesManualInput(this.store, input, declared ?? data.manual) ||
            this.store.all("SELECT id FROM runs WHERE json_extract(data,'$.initialInputId')=?", input.id).length !== 1)
            return false;
        const kind = interrupted ? 'cancelled-before-dispatch' : 'handled-failed-attempt';
        this.store.run('UPDATE conversation_inputs SET state=?,data=? WHERE id=?', 'CONSUMED',
            JSON.stringify({ ...data, manualSettlement: { kind, runId, outcome: proof.outcome, cleanup: proof.cleanup } }),
            input.id);
        return true;
    }
    recover() {
        this.store.tx(() => {
            for (const row of this.store.all("SELECT DISTINCT r.id FROM conversation_inputs i JOIN runs r ON CASE WHEN json_valid(r.data) THEN json_extract(r.data,'$.initialInputId')=i.id ELSE 0 END WHERE i.mode='manual' AND i.state='INITIAL_RESERVED' AND r.phase='SETTLED'"))
                this.settleManualInput(row.id);
        });
        for (const row of this.store.all('SELECT * FROM conversation_state')) {
            const data = JSON.parse(row.data);
            if (data.lifecycle?.deleted)
                continue;
            if (nativeInputRecoveryRequired(this.store, row.conversation)) {
                this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'UNKNOWN', row.conversation);
                continue;
            }
            if (!data.runId)
                continue;
            const run = this.store.one('SELECT * FROM runs WHERE id=?', data.runId);
            if (!run)
                continue;
            if (run.phase === 'CAPACITY_HELD' || run.phase === 'UNKNOWN' &&
                !this.store.one("SELECT 1 AS ok FROM runs WHERE id=? AND CASE WHEN json_valid(data) THEN json_type(data)='object' END", run.id)) {
                this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'UNKNOWN', row.conversation);
                continue;
            }
            const proof = JSON.parse(run.data);
            if (run.phase === 'UNKNOWN') {
                if (proof.interruptedInputRetry && proof.conversation === row.conversation && run.work === row.work)
                    this.store.run(`UPDATE conversation_inputs SET state='RECONCILIATION_REQUIRED'
                        WHERE id=? AND conversation=? AND work=? AND state IN ('INITIAL_RESERVED','CONSUMED','QUEUED')`,
                        proof.initialInputId, row.conversation, run.work);
                this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'UNKNOWN', row.conversation);
                continue;
            }
            if (run.phase === 'INTERRUPTED') {
                this.store.tx(() => {
                    const ordinary = proof.kind === 'ordinary-conversation';
                    if (ordinary && (proof.conversation !== row.conversation || run.work !== row.work)) {
                        this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'UNKNOWN', row.conversation);
                        return;
                    }
                    this.store.run("UPDATE conversation_inputs SET state=? WHERE conversation=? AND state='NATIVE_PENDING'",
                        ordinary ? 'RECONCILIATION_REQUIRED' : 'QUEUED', row.conversation);
                    if (proof.initialInputId && !proof.outcome) {
                        if (ordinary) {
                            const attempted = hasNativeInputAttempt(proof);
                            this.store.run(`UPDATE conversation_inputs
                                SET state=CASE WHEN state='CONSUMED' OR ? THEN 'RECONCILIATION_REQUIRED' ELSE 'QUEUED' END
                                WHERE id=? AND conversation=? AND work=? AND state IN ('INITIAL_RESERVED','CONSUMED','QUEUED')`,
                                Number(attempted), proof.initialInputId, row.conversation, run.work);
                        }
                        else
                            this.store.run('UPDATE conversation_inputs SET state=? WHERE id=?', 'QUEUED', proof.initialInputId);
                    }
                    const resource = nativeInputRecoveryRequired(this.store, row.conversation) ? 'UNKNOWN' : data.continuationAuthorized ? 'WAITING' : 'IDLE';
                    this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', resource, row.conversation);
                    if (ordinary && resource === 'IDLE' && data.explicitContinuation?.newRunId === run.id &&
                        typeof proof.initialInputId === 'string')
                        recoverInterruptedWait(this.store, row.conversation, run.work, proof.initialInputId, run.id);
                });
            }
        }
    }
    impacts(work: string, presentOrigin = false) {
        // This projection is for fresh readers. Existing effect fingerprints use the original rows.
        const origin = presentOrigin ? `,CASE
            WHEN source.conversation=i.conversation AND i.mode<>'inherited-owner-source' THEN
                CASE WHEN source.kind IN ('owner-conversation-input','agent-conversation-input','agent-governed-reentry','agent-assignment','goal-continuation') THEN source.kind ELSE 'unknown' END
            WHEN source.kind='owner-conversation-input' AND i.mode='inherited-owner-source' AND i.text=source.raw
                AND json_extract(d.data,'$.inherited')=1 AND EXISTS (
                    SELECT 1 FROM conversation_directions parent
                    JOIN conversation_inputs original ON original.id=json_extract(parent.data,'$.inputId')
                    WHERE parent.conversation=source.conversation AND parent.source=i.source
                      AND original.conversation=parent.conversation AND original.source=parent.source
                      AND CASE WHEN json_valid(i.data) THEN
                        json_extract(i.data,'$.inheritedOwnerSource')=source.id
                        AND json_extract(i.data,'$.parentConversation')=parent.conversation
                        AND json_extract(i.data,'$.parentRevision')=parent.revision
                        AND json_extract(i.data,'$.parentInputId')=original.id END
                ) THEN source.kind ELSE 'unknown' END AS sourceOrigin` : '';
        const sourceJoin = presentOrigin ? `LEFT JOIN (
            SELECT id,conversation,raw,CASE WHEN json_valid(origin) THEN json_extract(origin,'$.kind') END AS kind
            FROM sources
        ) source ON source.id=i.source AND d.source=i.source AND i.conversation=d.conversation` : '';
        const owner = directChangeOwner(this.store, work);
        const directions = this.store.all(`SELECT d.*,i.text,i.id AS input_id${origin} FROM conversation_directions d
            JOIN conversation_state s ON s.conversation=d.conversation
            LEFT JOIN conversation_inputs i ON i.id=json_extract(d.data,'$.inputId')
            ${sourceJoin} WHERE json_extract(d.data,'$.affectedWorkId')=?
                OR (d.conversation=? AND json_extract(d.data,'$.affectedGeneration')>?)
            ORDER BY d.rowid`, work, owner?.conversation ?? null, owner?.generation ?? null);
        return directions.flatMap(row => {
            if (!row.input_id) throw Error('Original direction input unavailable');
            const input = { ...row, data: JSON.parse(row.data) };
            return input.data.affectedWorkId === work ? input : ownerFeedback(this.store, work, owner!.project, input) ?? [];
        });
    }
    private clearedMatches(inputId: string, cleared: {
        steering: unknown[];
        followUp: unknown[];
    }) {
        const row = this.store.one('SELECT mode,conversation FROM conversation_inputs WHERE id=?', inputId),
            expected = row && this.queuedText.get(row.conversation);
        const count = row?.mode === 'follow-up'
            ? cleared.steering.length === 0 && cleared.followUp.length === 1
            : row?.mode === 'steer' && cleared.steering.length === 1 && cleared.followUp.length === 0;
        return count && !!expected && expected.inputId === inputId && this.live.get(row.conversation) === expected.registration &&
            (row.mode === 'follow-up' ? cleared.followUp[0] : cleared.steering[0]) === expected.text;
    }
    assertInputReady(id: string) {
        if (this.routing.get(id)?.phase === 'delivering')
            throw new Error('Native input delivery is settling; retry with the retained draft');
    }
    quiesceNative(identity: NativeIdentity) {
        this.assertInputReady(identity.conversationId);
        const attempt = this.routing.get(identity.conversationId);
        if (attempt)
            attempt.settling = true;
        if (!this.matches(identity))
            throw new Error('Stale native queue owner');
        if (!this.clearPending(identity))
            throw new Error('NATIVE_INPUT_RECOVERY_REQUIRED: native queue disposition is uncertain; inspect retained conversation/run/input evidence; automatic reconciliation is unavailable');
        this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'SETTLING', identity.conversationId);
    }
    async queue(options: InputOptions, actor?: NativeIdentity, trustedAdmission?: () => void, captured?: ContextReceipt,
        accept?: (receipt: InputReceipt) => void): Promise<InputReceipt> {
        const receipt = this.enqueue(options, actor, trustedAdmission, captured, undefined, accept);
        try {
            await this.route(receipt.conversationId);
        } catch (error) {
            throw this.acceptedInputFailure(receipt, error, 'routing');
        }
        return receipt;
    }
    acceptedInputFailure(receipt: InputReceipt, cause: unknown, phase: 'bookkeeping' | 'routing'): unknown {
        if (!receipt.acknowledgedDraft)
            return cause;
        const { inputId, conversationId, sourceId, generation } = receipt;
        const failure = new InputRoutingUnavailable(inputId, conversationId, cause);
        if (this.routing.get(conversationId)?.inputId === inputId || this.nativePending.get(conversationId) === inputId)
            return failure;
        // A conversation-wide route may have stopped on an earlier input. Keep its cause
        // in the immediate failure, without attributing that cause to this submitted row.
        try {
            const diagnostic = phase === 'routing' ? inputDeliveryCheckStopped : String(cause).slice(0, 4096);
            this.store.run(`UPDATE conversation_inputs SET data=json_set(data,'$.routeError',?)
                WHERE id=? AND conversation=? AND source=? AND generation=? AND state='QUEUED'
                AND json_valid(data) AND json_type(data,'$.routeError') IS NULL
                AND EXISTS(SELECT 1 FROM conversations WHERE id=? AND generation=?)`,
                diagnostic, inputId, conversationId, sourceId, generation, conversationId, generation);
        } catch { /* Diagnostics cannot replace the original post-commit failure. */ }
        return failure;
    }
    private async route(id: string) {
        try {
            this.admit(id);
        }
        catch {
            return;
        } // Defer without consuming the queued input.
        assertConversationExecutable(this.store, id);
        const registration = this.liveInputTarget(id);
        if (!registration || this.nativePending.has(id) || this.routing.has(id))
            return;
        const input = this.store.one("SELECT * FROM conversation_inputs WHERE conversation=? AND state='QUEUED' AND mode IN ('steer','follow-up') ORDER BY rowid LIMIT 1",
            id);
        if (!input)
            return;
        let finish!: () => void;
        const done = new Promise<void>(resolve => { finish = resolve; }),
            attempt = {
                inputId: input.id, registration, phase: 'preparing' as 'preparing' | 'delivering', settling: false, done,
                sdkTail: undefined as Promise<unknown> | undefined
            };
        this.routing.set(id, attempt);
        try {
            const prepared = await prepareCapturedInput(this.store, this.stateRoot!, input.id, { identity: registration.identity, kind: 'live' });
            const text = prepared.text;
            this.admit(id);
            assertConversationExecutable(this.store, id);
            const current = this.store.one('SELECT * FROM conversation_inputs WHERE id=?', input.id), view = this.inspect(id);
            if (current?.state === 'QUEUED' && (current.generation !== input.generation || input.generation !== view.generation))
                throw new Error('Queued input generation changed; explicit reconciliation required');
            if (attempt.settling || this.routing.get(id) !== attempt || this.live.get(id) !== registration || !this.matches(registration.identity) ||
                view.state !== 'RUNNING' || view.generation !== input.generation || view.workId !== registration.identity.workId ||
                current?.state !== 'QUEUED' || current.mode !== input.mode || current.source !== input.source ||
                current.text !== input.text || current.data !== input.data)
                return;
            const { data: runData } = assertCapturedInputRun(this.store, input.id, registration.identity, 'live', prepared.comparison);
            const context = JSON.parse(input.data).context;
            const route = {
                inputId: input.id, sourceId: input.source, generation: input.generation,
                ...(context ? { context } : {}), ...(prepared.comparison ? { comparison: prepared.comparison } : {})
            };
            const routes = runData.routedInputs ?? [];
            const roleInput = registration.identity.launchId
                ? this.roleInputStamp(registration.identity, input.id, 'QUEUED', routes.length, route, text) : undefined;
            this.store.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({
                ...runData, routedInputs: [...routes, route]
            }), registration.identity.runId);
            attempt.phase = 'delivering';
            this.nativePending.set(id, input.id);
            this.queuedText.set(id, {
                inputId: input.id, registration, text, ...(roleInput ? { roleInput } : {}),
                ...(prepared.comparison ? { comparison: prepared.comparison } : {})
            });
            this.store.run('UPDATE conversation_inputs SET state=? WHERE id=?', 'NATIVE_PENDING', input.id);
            attempt.sdkTail = input.mode === 'follow-up' ? registration.session.followUp(text) : registration.session.steer(text);
            const disposition = await attempt.sdkTail;
            if (disposition !== 'queued')
                throw new Error('Native input was not queued');
        }
        catch (error) {
            const current = this.store.one('SELECT state,data FROM conversation_inputs WHERE id=?', input.id);
            if (this.routing.get(id) === attempt && this.live.get(id) === registration && current &&
                ['QUEUED', 'NATIVE_PENDING', 'CONSUMED'].includes(current.state)) {
                const delivered = attempt.phase === 'delivering';
                if (delivered && this.nativePending.get(id) === input.id) {
                    const cleared = registration.session.clearQueue();
                    this.nativePending.delete(id);
                    this.queuedText.delete(id);
                    this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'UNKNOWN', id);
                    this.store.run('UPDATE conversation_inputs SET state=?,data=? WHERE id=?', 'RECONCILIATION_REQUIRED',
                        JSON.stringify({ ...JSON.parse(current.data), routeError: String(error), clearReceipt: cleared }), input.id);
                }
                else
                    this.store.run('UPDATE conversation_inputs SET data=? WHERE id=?',
                        JSON.stringify({ ...JSON.parse(current.data), routeError: String(error) }), input.id);
            }
        }
        finally {
            if (this.routing.get(id) === attempt)
                this.routing.delete(id);
            try {
                if (attempt.settling && this.live.get(id) === registration)
                    this.clearPending(registration.identity);
            }
            finally {
                finish();
                const current = this.store.one('SELECT state FROM conversation_inputs WHERE id=?', input.id);
                const resource = this.store.one('SELECT resource FROM conversation_state WHERE conversation=?', id);
                if (!attempt.settling && current && current.state !== 'QUEUED' && !this.nativePending.has(id) &&
                    this.live.get(id) === registration && resource?.resource === 'RUNNING')
                    queueMicrotask(() => { void this.route(id).catch(() => {}); });
            }
        }
    }
    private clearPending(identity: NativeIdentity) {
        const pending = this.nativePending.get(identity.conversationId), registration = this.live.get(identity.conversationId);
        if (!registration || !this.matches(identity))
            return true;
        const row = pending ? this.store.one('SELECT state,data FROM conversation_inputs WHERE id=?', pending) : null;
        let cleared: ReturnType<NativeRegistration['session']['clearQueue']>;
        try {
            cleared = registration.session.clearQueue();
        }
        catch {
            // No returned receipt establishes which native messages were cleared.
            // Physical cleanup cannot turn this input into safely replayable work.
            if (pending && row?.state === 'NATIVE_PENDING')
                this.store.run('UPDATE conversation_inputs SET state=? WHERE id=?', 'RECONCILIATION_REQUIRED', pending);
            const state = this.store.one('SELECT data FROM conversation_state WHERE conversation=?', identity.conversationId), data = JSON.parse(state.data);
            const nativeInputRecovery = {
                format: 'gitjig-native-input-recovery-1', runId: identity.runId, generation: identity.generation,
                reason: 'queue-clear-failed', ...(pending ? { inputId: pending } : {})
            };
            this.store.run('UPDATE conversation_state SET resource=?,data=? WHERE conversation=?', 'UNKNOWN',
                JSON.stringify({ ...data, ...(Object.hasOwn(data, 'nativeInputRecovery') ? {} : { nativeInputRecovery }) }), identity.conversationId);
            this.nativePending.delete(identity.conversationId);
            this.queuedText.delete(identity.conversationId);
            throw Error('NATIVE_INPUT_RECOVERY_REQUIRED: native queue clear failed; disposition is unknown and automatic reconciliation is unavailable');
        }
        const exact = pending
            ? row?.state === 'NATIVE_PENDING' && this.clearedMatches(pending, cleared)
            : cleared.steering.length === 0 && cleared.followUp.length === 0;
        if (pending && row?.state === 'NATIVE_PENDING')
            this.store.run('UPDATE conversation_inputs SET state=?,data=? WHERE id=?', exact ? 'QUEUED' : 'RECONCILIATION_REQUIRED',
                JSON.stringify({ ...JSON.parse(row.data), clearReceipt: { steering: cleared.steering.length, followUp: cleared.followUp.length } }),
                pending);
        if (!exact) {
            const state = this.store.one('SELECT data FROM conversation_state WHERE conversation=?', identity.conversationId), data = JSON.parse(state.data);
            const nativeInputRecovery = {
                format: 'gitjig-native-input-recovery-1', runId: identity.runId, generation: identity.generation,
                reason: 'queue-disposition-uncertain', ...(pending ? { inputId: pending } : {}),
                clearCounts: { steering: cleared.steering.length, followUp: cleared.followUp.length }
            };
            this.store.run('UPDATE conversation_state SET resource=?,data=? WHERE conversation=?', 'UNKNOWN',
                JSON.stringify({ ...data, ...(Object.hasOwn(data, 'nativeInputRecovery') ? {} : { nativeInputRecovery }) }), identity.conversationId);
        }
        this.nativePending.delete(identity.conversationId);
        this.queuedText.delete(identity.conversationId);
        return exact && !nativeInputRecoveryRequired(this.store, identity.conversationId);
    }
    async drainNativeInputs(identity?: NativeIdentity) {
        if (identity) {
            const attempt = this.routing.get(identity.conversationId);
            if (attempt && attempt.registration.identity.runId === identity.runId && attempt.registration.identity.generation === identity.generation) {
                attempt.settling = true;
                await attempt.done;
            }
            this.clearPending(identity);
        }
        else {
            for (const attempt of this.routing.values())
                attempt.settling = true;
            await Promise.all([...this.routing.values()].map(attempt => attempt.done));
            for (const registration of this.live.values())
                this.clearPending(registration.identity);
        }
    }
    private roleInputStamp(actor: NativeIdentity, inputId: string, state: 'QUEUED' | 'CONSUMED', index: number, route: unknown, text: string) {
        const { row, origin, value } = inspectCapturedInputSource(this.store, inputId);
        if (origin.kind !== 'owner-conversation-input') return;
        const revision = actor.directionRevision + index + 1;
        const record = this.store.one(`SELECT d.data FROM conversation_directions d
            JOIN sources s ON s.id=d.source AND s.conversation=d.conversation
            WHERE d.conversation=? AND d.revision=? AND d.source=?`, actor.conversationId, revision, row.source);
        const direction = record && JSON.parse(record.data);
        const { state: observed, ...input } = row;
        if (!direction || origin.uid !== process.getuid?.() || (!value && row.source_raw !== row.text) ||
            observed !== state || row.generation !== actor.generation || row.work !== actor.workId || row.conversation !== actor.conversationId ||
            !['steer', 'follow-up'].includes(row.mode) || direction.inputId !== inputId ||
            direction.affectedWorkId !== actor.workId || direction.affectedRunId !== actor.runId ||
            direction.affectedGeneration !== actor.generation || direction.classification !== 'unknown' || direction.effectHold !== true)
            throw Error('Original role input source changed before continuation');
        return jsonSha256([actor, input, revision, record.data, route, sha256(text)]);
    }
    /** A live role can answer its own delivered questions. Its original task
     * snapshot and every effect hold still apply to writes and settlement. */
    roleContinuationInputs(actor: NativeIdentity, manager: NativeRegistration['sessionManager']): string[] {
        const live = this.live.get(actor.conversationId);
        const delivered = live && this.roleMessages.get(live);
        if (!delivered?.size) return [];
        if (!live || !actor.launchId || live.sessionManager !== manager || !sameNativeIdentity(actor, live.identity))
            throw Error('Original role session changed before continuation');
        const ids = [...delivered.keys()];
        const { data } = assertCapturedInputRun(this.store, ids[0]!, actor, 'role-continuation');
        const state = this.store.one('SELECT resource,native_id,direction FROM conversation_state WHERE conversation=?', actor.conversationId);
        if (state.resource !== 'RUNNING' || state.direction !== actor.directionRevision + ids.length ||
            state.native_id !== manager.getSessionId() || data.nativeSessionId !== state.native_id ||
            data.historyRef !== manager.getSessionFile() || !Array.isArray(data.routedInputs) || data.routedInputs.length !== ids.length)
            throw Error('Original role input history changed before continuation');
        let index = 0;
        for (const entry of manager.getBranch()) {
            const id = ids[index];
            if (!id) break;
            const { message, stamp } = delivered.get(id)!;
            if (entry.type !== 'message' || entry.message !== message) continue;
            const text = singleText(message);
            if (message.role !== 'user' || text === undefined ||
                this.roleInputStamp(actor, id, 'CONSUMED', index, data.routedInputs[index], text) !== stamp)
                throw Error('Consumed role input changed before continuation');
            index++;
        }
        if (index !== ids.length) throw Error('Consumed role input missing from the original branch');
        return ids;
    }
    private nativeBoundary(identity: NativeIdentity, message?: Extract<NativeRegistration['session']['messages'][number], { role: 'user' }>) {
        const id = identity.conversationId;
        if (!this.matches(identity))
            return;
        if (!this.initialObserved.has(id)) {
            this.initialObserved.add(id);
            this.store.run('UPDATE conversation_inputs SET state=? WHERE id=?', 'CONSUMED', identity.initialInputId);
        }
        else {
            const pending = this.nativePending.get(id);
            if (!pending) {
                this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'UNKNOWN', id);
                return;
            }
            const row = this.store.one('SELECT state FROM conversation_inputs WHERE id=?', pending);
            if (row?.state !== 'NATIVE_PENDING') {
                this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'UNKNOWN', id);
                return;
            }
            const queued = this.queuedText.get(id);
            this.nativePending.delete(id);
            this.queuedText.delete(id);
            this.store.run('UPDATE conversation_inputs SET state=? WHERE id=?', 'CONSUMED', pending);
            if (message && queued?.inputId === pending && queued.roleInput && singleText(message) === queued.text &&
                this.live.get(id) === queued.registration) {
                const delivered = this.roleMessages.get(queued.registration) ?? new Map();
                delivered.set(pending, { message, stamp: queued.roleInput });
                this.roleMessages.set(queued.registration, delivered);
            }
            if (message && queued?.inputId === pending && queued.comparison)
                observeCapturedInputPresentation(this.store, identity, queued.registration.sessionManager, message, queued.text, queued.comparison);
            this.inputConsumed(identity);
        }
        // Routing can refuse before its own guard (closing controller, archived conversation); the queued input stays retained.
        void this.route(id).catch(() => {});
    }
    private noticeTail: Promise<void> = Promise.resolve();
    private noticeQueued = new Map<string, string>();
    private noticeQueuedBytes = new Map<string, number>();
    private noticeCommitted(cid: string) {
        const conversation = this.store.one('SELECT generation FROM conversations WHERE id=?', cid);
        if (!conversation) throw new Error('Unknown conversation');
        this.emit({ conversationId: cid, generation: conversation.generation, type: 'coordination-notice' });
        void this.deliverNotices().catch(() => { /* Outbox remains pending; awaited admission/drain reports failure. */ });
    }
    /** No turn, owner input, acknowledgement, or authority is created by context delivery. */
    deliverNotices(cid?: string): Promise<void> {
        const prior = this.noticeTail;
        const job = prior.catch(() => {}).then(async () => {
            for (const [target, registration] of [...this.live]) {
                if (cid && target !== cid)
                    continue;
                const state = JSON.parse(this.store.one('SELECT data FROM conversation_state WHERE conversation=?', target).data);
                let cursor = state.noticeDeliveryCursor ?? 0;
                if (!Number.isSafeInteger(cursor) || cursor < 0)
                    throw Error('Notice delivery cursor unavailable');
                let rows = this.store.all("SELECT rowid AS noticeRow,* FROM conversation_notifications WHERE target=? AND state='PENDING' AND rowid>? ORDER BY rowid LIMIT 65",
                    target, cursor);
                if (!rows.length && cursor) {
                    cursor = 0;
                    rows = this.store.all("SELECT rowid AS noticeRow,* FROM conversation_notifications WHERE target=? AND state='PENDING' AND rowid>? ORDER BY rowid LIMIT 65",
                        target, cursor);
                }
                let total = 0, visited = 0, byteLimitHit = false, deferred = false;
                const key = registration.identity.runId + ':' + registration.identity.generation;
                try {
                    for (const row of rows.slice(0, 64)) {
                        if (!this.matches(registration.identity))
                            break;
                        let advance = true;
                        try {
                            const data = JSON.parse(row.data);
                            if (!['result-ready', 'parent-changed', 'owner-direction-changed'].includes(data.kind))
                                continue; // Legacy result notices remain inspectable.
                            const entries = registration.sessionManager.getEntries();
                            const matches = entries.filter(e => e.type === 'custom_message' && e.customType === coordinationNoticeType &&
                                (e.details as any)?.noticeId === row.id);
                            if (matches.length > 1)
                                throw Error('Duplicate native notice identity; retain pending observation');
                            const actual = matches[0];
                            if (actual) {
                                if (actual.type !== 'custom_message' || (actual.details as any)?.eventKey !== data.eventKey ||
                                    actual.content !== coordinationNoticeContent(row.id, data))
                                    throw Error('Native notice content binding unavailable');
                                if (data.delivery) {
                                    if (data.delivery.entryId !== actual.id || data.delivery.sessionId !== registration.sessionManager.getSessionId())
                                        throw Error('Recorded native notice receipt identity mismatch; retain original evidence');
                                    this.noticeQueued.delete(row.id);
                                    this.noticeQueuedBytes.delete(row.id);
                                    continue;
                                }
                                let checkpoint;
                                try {
                                    checkpoint = await nativeCheckpoint(registration.sessionManager.getSessionFile()!);
                                }
                                catch (error) {
                                    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                                        deferred = true;
                                        continue;
                                    }
                                    throw error;
                                }
                                if (!this.matches(registration.identity))
                                    break;
                                const current = this.store.one('SELECT data FROM conversation_notifications WHERE id=?', row.id);
                                const fresh = JSON.parse(current.data);
                                this.store.run('UPDATE conversation_notifications SET data=? WHERE id=?',
                                    JSON.stringify({
                                        ...fresh,
                                        delivery: { sessionId: registration.sessionManager.getSessionId(), entryId: actual.id, checkpoint }
                                    }),
                                    row.id);
                                this.noticeQueued.delete(row.id);
                                this.noticeQueuedBytes.delete(row.id);
                                continue;
                            }
                            if (data.delivery)
                                throw Error('Recorded native notice entry unavailable; retain exact history before delivery');
                            if (this.noticeQueued.get(row.id) === key) {
                                deferred = true;
                                continue;
                            }
                            if ([...this.noticeQueued.values()].filter(value => value === key).length >= 64) {
                                deferred = true;
                                continue;
                            }
                            const content = coordinationNoticeContent(row.id, data);
                            const bytes = Buffer.byteLength(content);
                            const queuedBytes = [...this.noticeQueued].filter(([, value]) => value === key).reduce((sum, [id]) => sum + (this.noticeQueuedBytes.get(id) ?? 0), 0);
                            if (queuedBytes + bytes > 128 * 1024) {
                                deferred = true;
                                byteLimitHit = true;
                                continue;
                            }
                            total += bytes;
                            if (total > 128 * 1024) {
                                byteLimitHit = true;
                                advance = false;
                                break;
                            }
                            await registration.session.sendCustomMessage({
                                customType: coordinationNoticeType, content, display: true,
                                details: { noticeId: row.id, eventKey: data.eventKey }
                            },
                                { triggerTurn: false });
                            this.noticeQueued.set(row.id, key);
                            this.noticeQueuedBytes.set(row.id, bytes);
                            deferred = true;
                        }
                        catch (error) {
                            advance = false;
                            throw error;
                        }
                        finally {
                            if (advance) {
                                cursor = row.noticeRow;
                                visited++;
                            }
                        }
                    }
                }
                finally {
                    // Keep a durable bounded round-robin position independently of ACK.
                    // A missing/mismatched receipt does not advance past the fault.
                    const status = {
                        cursor, visited, morePending: deferred || rows.length > 64 || visited < Math.min(rows.length, 64),
                        queuedCount: [...this.noticeQueued.values()].filter(value => value === key).length, byteLimitHit
                    };
                    this.store.run("UPDATE conversation_state SET data=json_set(data,'$.noticeDeliveryCursor',?,'$.noticeDeliveryStatus',json(?)) WHERE conversation=?",
                        cursor, JSON.stringify(status), target);
                }
            }
        });
        this.noticeTail = job;
        return job;
    }
    async drainNotices() {
        let tail; do {
            tail = this.noticeTail;
            await tail;
        } while (tail !== this.noticeTail);
    }
    resultsCommitted(cid: string) { this.noticeCommitted(cid); }
    assignmentChanged(cid: string) {
        const conversation = this.store.one('SELECT generation FROM conversations WHERE id=?', cid);
        if (conversation)
            this.emit({ conversationId: cid, generation: conversation.generation, type: 'coordination-notice' });
    }
    subscribe(listener: (event: InteractionEvent) => void) {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }
    /** Presentation refresh after a native boundary consumed a durable input; no state change. */
    inputConsumed(identity: {
        conversationId: string;
        generation: number;
    }) {
        this.emit({ conversationId: identity.conversationId, generation: identity.generation, type: 'input-consumed' });
    }
    private emit(event: InteractionEvent) {
        for (const listener of this.listeners) {
            try {
                listener(event);
            }
            catch {
            }
        }
    }
    getHandle(id: string) {
        return this.live.get(id) ?? null;
    }
    private liveInputTarget(id: string) {
        const registration = this.live.get(id);
        return registration && this.initialObserved.has(id) && this.inspect(id).state === 'RUNNING' ? registration : undefined;
    }
    hasLiveInputTarget(id: string): boolean {
        return !!this.liveInputTarget(id);
    }
    private matches(identity: NativeIdentity) {
        const current = this.live.get(identity.conversationId);
        return current && current.identity.runId === identity.runId && current.identity.generation === identity.generation;
    }
    /** The caller records the checkpoint and this adoption in the same transaction. */
    publishOrdinaryHistory(conversationId: string, runId: string, inputId: string, historyRef: string, sessionId: string): boolean {
        const registration = this.live.get(conversationId);
        if (!registration)
            return false;
        const { identity } = registration;
        if (identity.runId !== runId || identity.initialInputId !== inputId ||
            registration.sessionManager.getSessionFile() !== historyRef || registration.sessionManager.getSessionId() !== sessionId)
            return false;
        const current = this.store.one(`SELECT c.history,s.native_id FROM conversations c
            JOIN conversation_state s ON s.conversation=c.id AND s.work=?
            JOIN runs r ON r.id=? AND r.work=s.work AND r.phase='RUNNING'
            JOIN works w ON w.id=r.work AND w.epoch=r.epoch AND w.generation=r.generation
            JOIN conversation_inputs i ON i.id=? AND i.conversation=c.id AND i.work=w.id AND i.generation=c.generation
            WHERE c.id=? AND c.generation=? AND s.archived=0 AND s.resource IN ('RUNNING','SETTLING','UNKNOWN')
              AND json_extract(s.data,'$.runId')=r.id AND json_extract(s.data,'$.lifecycle.deleted') IS NULL`,
            identity.workId, runId, inputId, conversationId, identity.generation);
        if (!current || (current.history !== null || current.native_id !== null) &&
            (current.history !== historyRef || current.native_id !== sessionId))
            return false;
        if (current.history === null) {
            this.store.run('UPDATE conversations SET history=? WHERE id=?', historyRef, conversationId);
            this.store.run('UPDATE conversation_state SET native_id=? WHERE conversation=?', sessionId, conversationId);
        }
        return true;
    }
    lifecycle: NativeLifecycle = {
        ready: registration => {
            this.assertOpen();
            const identity = Object.freeze({ ...registration.identity });
            assertConversationExecutable(this.store, identity.conversationId);
            this.ensure(identity.conversationId);
            if (this.live.has(identity.conversationId))
                throw new Error('Conversation already has an admitted native handle');
            const activities = this.providerActivity;
            const admitted: NativeRegistration = {
                identity, session: registration.session,
                sessionManager: registration.sessionManager, executeUserBash: registration.executeUserBash,
                get providerActivity() { const value = activities.get(admitted); return value ? { ...value } : undefined; }
            };
            this.live.set(identity.conversationId, admitted);
            this.initialObserved.delete(identity.conversationId);
            this.nativeUnsub.set(identity.conversationId, registration.session.subscribe(event => {
                if (event.type === 'message_end' && event.message.role === 'user')
                    this.nativeBoundary(identity, event.message);
                if (event.type === 'message_end' || event.type === 'turn_end')
                    void this.deliverNotices(identity.conversationId).catch(() => {});
            }));
            const run = this.store.one('SELECT data FROM runs WHERE id=?', identity.runId);
            if (run && JSON.parse(run.data).kind === 'ordinary-conversation') {
                // Pi allocates a filename before it has persistent conversation entries.
                this.store.run('UPDATE conversations SET generation=?,state=? WHERE id=?', identity.generation, 'RUNNING', identity.conversationId);
                this.store.run('UPDATE conversation_state SET work=?,resource=? WHERE conversation=?', identity.workId, 'RUNNING', identity.conversationId);
            }
            else {
                this.store.run('UPDATE conversations SET generation=?,history=?,state=? WHERE id=?', identity.generation,
                    registration.sessionManager.getSessionFile() ?? null, 'RUNNING', identity.conversationId);
                this.store.run('UPDATE conversation_state SET native_id=?,work=?,resource=? WHERE conversation=?',
                    registration.sessionManager.getSessionId(), identity.workId, 'RUNNING', identity.conversationId);
            }
            this.emit({ conversationId: identity.conversationId, generation: identity.generation, type: 'native-ready' });
        }, settling: identity => {
            if (!this.matches(identity))
                return;
            this.providerActivity.delete(this.live.get(identity.conversationId)!);
            const attempt = this.routing.get(identity.conversationId);
            if (attempt)
                attempt.settling = true;
            else
                this.clearPending(identity);
            this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', nativeInputRecoveryRequired(this.store, identity.conversationId)
                ? 'UNKNOWN'
                : 'SETTLING',
                identity.conversationId);
            this.emit({ conversationId: identity.conversationId, generation: identity.generation, type: 'native-settling' });
        }, released: identity => {
            if (!this.matches(identity))
                return;
            this.providerActivity.delete(this.live.get(identity.conversationId)!);
            if (this.routing.has(identity.conversationId)) {
                this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', 'UNKNOWN', identity.conversationId);
                throw new Error('Native input producer still active; join it before releasing the original registration');
            }
            this.nativeUnsub.get(identity.conversationId)?.();
            this.nativeUnsub.delete(identity.conversationId);
            this.initialObserved.delete(identity.conversationId);
            this.live.delete(identity.conversationId);
            const noticeKey = identity.runId + ':' + identity.generation;
            for (const [id, key] of this.noticeQueued)
                if (key === noticeKey) {
                    this.noticeQueued.delete(id);
                    this.noticeQueuedBytes.delete(id);
                }
            this.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', nativeInputRecoveryRequired(this.store, identity.conversationId)
                ? 'UNKNOWN'
                : 'SETTLING',
                identity.conversationId);
            this.emit({ conversationId: identity.conversationId, generation: identity.generation, type: 'native-released' });
        }, activity: (identity, activity) => {
            const current = this.live.get(identity.conversationId);
            if (!current ||
                !(['conversationId', 'workId', 'runId', 'launchId', 'generation', 'directionRevision', 'initialInputId'] as const).every(key => current.identity[key] === identity[key]) ||
                this.store.one('SELECT resource FROM conversation_state WHERE conversation=?', identity.conversationId)?.resource !== 'RUNNING') return;
            const captured = activity === null ? undefined : captureNativeProviderActivity(activity);
            if (activity !== null && captured === undefined) return;
            if (sameJson(this.providerActivity.get(current), captured)) return;
            if (captured) this.providerActivity.set(current, captured);
            else this.providerActivity.delete(current);
            this.emit({ conversationId: identity.conversationId, generation: identity.generation, type: 'native-provider-activity' });
        }
    };
}
