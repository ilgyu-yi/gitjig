import type { AgentSession, SessionManager } from '@earendil-works/pi-coding-agent';
import type { NativeIdentity } from './interaction-types.js';
import type { PreparedContextComparison } from './input-context.js';
import type { Store } from './store.js';
import { sameNativeIdentity } from './native-identity.js';
import { explicitWaitResultPrefix } from './wait-input.js';
import { parseUniqueJson } from '../workflow/json.js';
import { goalTextIssue, goalTextLimits, goalEndpoint } from './goal-definition.js';
import { sha256, jsonSha256 } from '../shared/digest.js';

type UserMessage = Extract<AgentSession['messages'][number], { role: 'user' }>;
type CapturedInputPresentation = { text: string; fileCount: number };
export type NativeInputPresentation = CapturedInputPresentation | { kind: 'goal-start'; objective: string }
    | { kind: 'goal-author'; objective: string; ordinal: number }
    | { kind: 'wait-resume'; failedOutcomes?: number };

const key = (conversationId: string, sessionId: string, entryId: string) =>
    'captured-input-view:' + jsonSha256([conversationId, sessionId, entryId]);

export function singleText(message: UserMessage): string | undefined {
    const { content } = message;
    if (typeof content === 'string') return content;
    return content?.length === 1 && content[0]?.type === 'text' ? content[0].text : undefined;
}

/** Pi emits message_end before appending that same message object to its branch. */
export function observeCapturedInputPresentation(store: Store, identity: NativeIdentity, manager: SessionManager,
    message: UserMessage, text: string, comparison: PreparedContextComparison): void {
    if (comparison.runId !== identity.runId || comparison.generation !== identity.generation)
        return;
    observeInputEntry(store, identity, manager, message, text, {
        kind: 'captured-input-presentation', inputId: comparison.inputId, sourceId: comparison.sourceId,
        manifestSha256: comparison.inputManifestSha256,
    });
}

function observeInputEntry(store: Store, identity: NativeIdentity, manager: SessionManager, message: UserMessage, text: string,
    presentation: Record<string, string | number>): void {
    if (singleText(message) !== text) return;
    const parent = manager.getLeafId(), sessionId = manager.getSessionId();
    queueMicrotask(() => {
        try {
            const id = manager.getLeafId(), entry = id && manager.getEntry(id);
            if (!entry || entry.type !== 'message' || entry.parentId !== parent || entry.message !== message ||
                manager.getSessionId() !== sessionId || singleText(message) !== text)
                return;
            const receipt = { ...presentation, nativeTextSha256: sha256(text) };
            store.run('INSERT OR IGNORE INTO observations VALUES(?,?,?)', key(identity.conversationId, sessionId, entry.id), identity.runId,
                JSON.stringify(receipt));
        } catch { /* Optional presentation evidence must not affect native input accounting. */ }
    });
}

function originalPlainInput(store: Store, conversationId: string, runId: string, sessionId: string) {
    return store.one(`SELECT i.id,i.source,i.text,i.generation,s.origin,json_extract(i.data,'$.ownerGoalStart') AS goalStart
        FROM runs r JOIN conversation_inputs i ON i.id=json_extract(r.data,'$.initialInputId') AND i.work=r.work
        JOIN sources s ON s.id=i.source AND s.conversation=i.conversation
        WHERE r.id=? AND json_extract(r.data,'$.conversation')=? AND json_extract(r.data,'$.nativeSessionId')=? AND i.conversation=?
          AND length(CAST(i.text AS BLOB))<=131072 AND length(CAST(i.data AS BLOB))<=65536
          AND length(CAST(s.origin AS BLOB))<=65536 AND json_valid(i.data) AND json_valid(s.origin)
          AND s.raw=i.text`, runId, conversationId, sessionId, conversationId);
}

function acceptedGoalObjective(definition: any, fingerprint: string): string | undefined {
    const objective = definition?.objective, criteria = definition?.criteria;
    if (goalTextIssue(objective, goalTextLimits.objective) || !Array.isArray(criteria) || !criteria.length || criteria.length > 16 ||
        criteria.some(value => goalTextIssue(value, goalTextLimits.criterion))) return;
    let fields;
    try {
        fields = { objective, criteria, ...(Object.hasOwn(definition, 'endpoint') ? { endpoint: goalEndpoint(definition.endpoint) } : {}) };
    } catch { return; }
    return jsonSha256(fields) === fingerprint ? objective : undefined;
}

/** A generated input's authority-free label follows its actual author admission and accepted definition. */
function readGeneratedGoalAuthor(store: Store, conversationId: string, inputId: string, runId?: string) {
    try {
        const row = store.one(`SELECT a.id,a.goal,a.ordinal,a.run,a.revision,a.data AS attempt,g.data AS currentGoal,r.work,s.origin
            FROM conversation_inputs i JOIN sources s ON s.id=i.source AND s.conversation=i.conversation AND s.raw=i.text
            JOIN goal_attempts a ON a.id=(SELECT id FROM goal_attempts WHERE input=i.id AND conversation=i.conversation AND kind='author' AND goal=
                CASE WHEN length(CAST(s.origin AS BLOB))<=65536 AND json_valid(s.origin) THEN json_extract(s.origin,'$.goalId') END
                ${runId === undefined ? '' : 'AND run=?'} ORDER BY ordinal LIMIT 1)
            JOIN goals g ON g.id=a.goal AND g.conversation=i.conversation
            JOIN runs r ON r.id=a.run
            WHERE i.id=? AND i.conversation=?
              AND length(CAST(i.text AS BLOB))<=131072 AND length(CAST(a.data AS BLOB))<=1048576
              AND length(CAST(g.data AS BLOB))<=1048576 AND length(CAST(s.origin AS BLOB))<=65536
              AND CASE WHEN json_valid(r.data) THEN json_extract(r.data,'$.kind')='ordinary-conversation' AND
                  json_extract(r.data,'$.conversation')=i.conversation AND json_extract(r.data,'$.initialInputId')=i.id END`,
            ...(runId === undefined ? [] : [runId]), inputId, conversationId);
        if (!row || !Number.isSafeInteger(row.ordinal) || row.ordinal < 1 || !Number.isSafeInteger(row.revision) || row.revision < 1) return;
        const origin = JSON.parse(row.origin), attempt = JSON.parse(row.attempt), identity = attempt?.identity, owner = attempt?.ownerContinuation;
        if (origin?.kind !== 'goal-continuation' || origin.goalId !== row.goal || !Number.isSafeInteger(origin.revision) ||
            origin.revision < 1 || origin.revision > row.revision ||
            typeof origin.event !== 'string' || !origin.event || !identity || !Number.isSafeInteger(identity.generation) || identity.generation < 1 ||
            !Number.isSafeInteger(identity.directionRevision) || identity.directionRevision < 1 ||
            !sameNativeIdentity(identity, {
                conversationId, workId: row.work, runId: row.run, launchId: null,
                generation: identity.generation, directionRevision: identity.directionRevision, initialInputId: inputId
            }) ||
            owner?.version !== 1 || owner.goalId !== row.goal || owner.goalRevision !== row.revision || owner.conversationId !== conversationId ||
            typeof owner.eventId !== 'string' || !owner.eventId || owner.eventId.length > 150 ||
            typeof owner.definitionHash !== 'string' || !/^[a-f0-9]{64}$/u.test(owner.definitionHash) ||
            !Number.isSafeInteger(owner.turnLimit) || owner.turnLimit < row.ordinal) return;
        const retainedEvent = store.one(`SELECT rowid AS sequence,id,goal,kind,data FROM goal_events WHERE id=? AND goal=? AND kind='owner-resume'
            AND length(CAST(data AS BLOB))<=65536`, owner.eventId, row.goal);
        if (!retainedEvent) return;
        const { sequence, ...event } = retainedEvent;
        if (jsonSha256(event) !== owner.eventFingerprint) return;
        const decision = JSON.parse(event.data);
        if (decision?.version !== 1 || decision.conversationId !== conversationId || decision.acceptedGoalRevision !== row.revision ||
            decision.definitionHash !== owner.definitionHash || decision.turnLimit !== owner.turnLimit || decision.uid !== process.getuid?.()) return;

        const result = (objective: string) => ({
            objective, ordinal: row.ordinal as number, attemptId: row.id as string,
            identity: identity as NativeIdentity
        });
        const current = acceptedGoalObjective(JSON.parse(row.currentGoal), owner.definitionHash);
        if (current !== undefined) return result(current);
        // The first definition change after this decision retains the exact
        // definition then in force. Later events cannot substitute for it.
        const change = store.one(`SELECT CASE WHEN length(CAST(data AS BLOB))<=65536 THEN data END AS data
            FROM goal_events WHERE goal=? AND rowid>? AND kind='owner-definition' ORDER BY rowid LIMIT 1`, row.goal, sequence);
        const saved = change?.data && JSON.parse(change.data);
        if (!saved || saved.uid !== decision.uid) return;
        const objective = acceptedGoalObjective(saved.previous, owner.definitionHash);
        if (objective !== undefined) return result(objective);
    } catch { /* Unavailable original evidence leaves the literal input. */ }
}

export function readGeneratedGoalObjective(store: Store, conversationId: string, inputId: string, runId?: string): { objective: string; ordinal: number } | undefined {
    const author = readGeneratedGoalAuthor(store, conversationId, inputId, runId);
    return author && { objective: author.objective, ordinal: author.ordinal };
}

/** Classify only the exact ordered operands of the admitted host continuation. */
function failedWaitOutcomeCount(text: string, handles?: readonly unknown[], results?: readonly unknown[]): number | undefined {
    if (!text.startsWith(explicitWaitResultPrefix)) return;
    try {
        const entries = parseUniqueJson(text.slice(explicitWaitResultPrefix.length));
        if (!Array.isArray(entries) || !entries.length || entries.length > 64 ||
            handles && (entries.length !== handles.length || entries.length !== results?.length)) return;
        const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128;
        const assigned = new Set<string>(), publications = new Set<string>();
        let failed = 0;
        for (const [index, item] of entries.entries()) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return;
            const entry = item as Record<string, unknown>;
            const { assignmentId, resultId, outcome } = entry;
            if (Object.keys(entry).some(key => !['assignmentId', 'resultId', 'conversationId', 'workId', 'outcome', 'historicalDiagnostic'].includes(key)) ||
                !id(assignmentId) || !id(resultId) || !id(entry.conversationId) || !id(entry.workId) ||
                assigned.has(assignmentId) || publications.has(resultId) ||
                handles && (assignmentId !== handles[index] || resultId !== results?.[index]) ||
                outcome !== 'COMPLETE' && outcome !== 'UNAVAILABLE') return;
            assigned.add(assignmentId);
            publications.add(resultId);
            if (outcome === 'UNAVAILABLE') failed++;
        }
        return failed;
    } catch { return undefined; }
}

/** Only the initial host-owned input held by this actual run may receive a display receipt. */
export function observeHostInputPresentation(store: Store, identity: NativeIdentity, manager: SessionManager, message: UserMessage, text: string): void {
    try {
        const input = originalPlainInput(store, identity.conversationId, identity.runId, manager.getSessionId());
        if (!input || input.id !== identity.initialInputId || input.generation !== identity.generation || input.text !== text)
            return;
        const origin = JSON.parse(input.origin);
        let kind: 'goal-start' | 'goal-author' | 'wait-resume';
        let goalAuthor: { attemptId: string; identitySha256: string; ordinal: number } | undefined;
        let failedOutcomes: number | undefined;
        if (origin.kind === 'owner-conversation-input' && input.goalStart &&
            readOriginalGoalObjective(store, identity.conversationId, input)) {
            kind = 'goal-start';
        } else if (origin.kind === 'goal-continuation') {
            const author = readGeneratedGoalAuthor(store, identity.conversationId, input.id, identity.runId);
            if (!author || !sameNativeIdentity(author.identity, identity)) return;
            kind = 'goal-author';
            goalAuthor = { attemptId: author.attemptId, identitySha256: jsonSha256(author.identity), ordinal: author.ordinal };
        } else if (origin.kind === 'agent-conversation-input' && origin.actor) {
            const row = store.one(`SELECT json_extract(data,'$.explicitContinuation') AS wait FROM conversation_state
                WHERE conversation=? AND length(CAST(data AS BLOB))<=131072 AND json_valid(data)`, identity.conversationId);
            const wait = row?.wait && JSON.parse(row.wait);
            if (!wait || wait.newRunId !== identity.runId || wait.inputId !== input.id || wait.sourceId !== input.source ||
                wait.directionRevision !== identity.directionRevision || wait.runId !== origin.actor.runId ||
                !wait.sourceIdentity || !sameNativeIdentity(wait.sourceIdentity, origin.actor) ||
                origin.actor.conversationId !== identity.conversationId || origin.actor.workId !== identity.workId ||
                !Array.isArray(wait.waitHandles) || !Array.isArray(wait.resultIds) || !wait.waitHandles.length ||
                wait.waitHandles.length > 64 || wait.waitHandles.length !== wait.resultIds.length)
                return;
            kind = 'wait-resume';
            failedOutcomes = failedWaitOutcomeCount(input.text, wait.waitHandles, wait.resultIds);
        } else return;
        observeInputEntry(store, identity, manager, message, text, {
            kind, inputId: input.id, sourceId: input.source, originSha256: sha256(input.origin),
            ...goalAuthor,
            ...(failedOutcomes ? { failedOutcomes } : {})
        });
    } catch { /* Optional presentation evidence must not affect native input accounting. */ }
}

export function readNativeInputPresentation(store: Store, conversationId: string, sessionId: string, entryId: string, nativeText: string): NativeInputPresentation | undefined {
    try {
        const observation = store.one(`SELECT run,data FROM observations WHERE id=? AND length(CAST(data AS BLOB))<=65536`,
            key(conversationId, sessionId, entryId));
        if (!observation) return;
        const receipt = JSON.parse(observation.data);
        if (receipt.kind === 'captured-input-presentation')
            return readCapturedInputPresentation(store, conversationId, sessionId, entryId, nativeText);
        if (!['goal-start', 'goal-author', 'wait-resume'].includes(receipt.kind) || sha256(nativeText) !== receipt.nativeTextSha256)
            return;
        const input = originalPlainInput(store, conversationId, observation.run, sessionId);
        if (!input || input.id !== receipt.inputId || input.source !== receipt.sourceId || input.text !== nativeText ||
            sha256(input.origin) !== receipt.originSha256)
            return;
        const origin = JSON.parse(input.origin);
        if (receipt.kind === 'wait-resume' && origin.kind === 'agent-conversation-input') {
            const failedOutcomes = receipt.failedOutcomes;
            return {
                kind: 'wait-resume', ...(Number.isSafeInteger(failedOutcomes) && failedOutcomes > 0 &&
                    failedWaitOutcomeCount(nativeText) === failedOutcomes ? { failedOutcomes } : {})
            };
        }
        if (receipt.kind === 'goal-start' && origin.kind === 'owner-conversation-input' && input.goalStart) {
            const objective = readOriginalGoalObjective(store, conversationId, input);
            if (objective) return { kind: 'goal-start', objective };
        }
        if (receipt.kind === 'goal-author' && origin.kind === 'goal-continuation') {
            const author = readGeneratedGoalAuthor(store, conversationId, input.id, observation.run);
            if (author && author.attemptId === receipt.attemptId && author.ordinal === receipt.ordinal &&
                jsonSha256(author.identity) === receipt.identitySha256)
                return { kind: 'goal-author', objective: author.objective, ordinal: author.ordinal };
        }
    } catch { return undefined; }
}

export function readCapturedInputPresentation(store: Store, conversationId: string, sessionId: string, entryId: string, nativeText: string): CapturedInputPresentation | undefined {
    try {
        const row = store.one(`SELECT s.raw, json_array_length(i.data,'$.context.files') AS fileCount,
            json_extract(i.data,'$.context.rawSha256') AS originalDigest, json_extract(i.data,'$.context') AS manifest, o.data AS receipt
            FROM observations o JOIN runs r ON r.id=o.run
            JOIN conversation_inputs i ON i.id=json_extract(o.data,'$.inputId') AND i.conversation=? AND i.work=r.work
            JOIN sources s ON s.id=i.source AND s.id=json_extract(o.data,'$.sourceId') AND s.conversation=i.conversation
            WHERE o.id=? AND json_extract(o.data,'$.kind')='captured-input-presentation' AND json_extract(r.data,'$.nativeSessionId')=? AND
              length(CAST(s.raw AS BLOB))<=524288 AND json_extract(i.data,'$.context')=json_extract(s.origin,'$.context')`,
            conversationId, key(conversationId, sessionId, entryId), sessionId);
        if (!row || !Number.isSafeInteger(row.fileCount) || row.fileCount < 1 || row.fileCount > 16)
            return;
        const receipt = JSON.parse(row.receipt);
        if (sha256(row.raw) !== row.originalDigest || sha256(row.manifest) !== receipt.manifestSha256 || sha256(nativeText) !== receipt.nativeTextSha256)
            return;
        return { text: row.raw, fileCount: row.fileCount };
    } catch { return undefined; }
}

export function readOriginalGoalObjective(store: Store, conversation: string, input: { id: string; source: string; text: string; goalStart: string }): string | undefined {
    let entry, definition;
    try {
        entry = JSON.parse(input.goalStart);
        definition = JSON.parse(input.text);
    } catch { return; }
    if (entry?.version !== 1 || entry.inputId !== input.id || entry.sourceId !== input.source || entry.conversationId !== conversation ||
        typeof entry.goalId !== 'string' || typeof entry.ownerEventId !== 'string' || !Number.isSafeInteger(entry.goalRevision) ||
        definition?.goalId !== entry.goalId || definition.goalRevision !== entry.goalRevision ||
        typeof definition.objective !== 'string' || !definition.objective.trim() || !Array.isArray(definition.criteria))
        return;
    const { objective, criteria } = definition;
    let fingerprint;
    try {
        fingerprint = jsonSha256({ objective, criteria, ...(Object.hasOwn(definition, 'endpoint') ? { endpoint: goalEndpoint(definition.endpoint) } : {}) });
    } catch { return; }
    if (fingerprint !== entry.definitionHash)
        return;
    const decision = store.one(`SELECT 1 AS matches FROM goal_events e JOIN goals g ON g.id=e.goal
        WHERE e.id=? AND e.goal=? AND g.conversation=? AND e.kind='owner-resume' AND
        CASE WHEN length(CAST(e.data AS BLOB))<=65536 AND json_valid(e.data) THEN
            json_extract(e.data,'$.ownerGoalStart.inputId')=? AND json_extract(e.data,'$.ownerGoalStart.sourceId')=? AND
            json_extract(e.data,'$.ownerGoalStart.definitionHash')=? AND json_extract(e.data,'$.ownerGoalStart.goalRevision')=? END`,
        entry.ownerEventId, entry.goalId, conversation, input.id, input.source, fingerprint, entry.goalRevision);
    return decision ? objective : undefined;
}
