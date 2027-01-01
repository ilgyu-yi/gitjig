import type { Store } from './store.js';
import { hash } from './change-files.js';
import { sameNativeIdentity } from './native-identity.js';
import { queuedAssignmentProducer } from './run-census.js';
import { jsonByteLength } from '../shared/values.js';
import { projectDirectoryDigest, requireProjectDirectory, ProjectDirectoryUnavailable } from '../shared/project-directory.js';
import { inspectConversationWait, settledConversationWaitActor } from './conversation-progress.js';
import { workCleanupUnconfirmed } from './work-recovery.js';
import { captureAssignmentModelBinding } from './application-model.js';
import { conversationModelChoice, matchesExternalModel } from './model-choice.js';
import type { RuntimeProfile } from './types.js';

export interface QueuedAssignmentInput {
    conversationId: string;
    expectedGeneration: number;
    assignmentId: string;
}
function record(raw: unknown, limit = 65536): Record<string, any> {
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > limit) throw Error('Queued assignment provenance exceeds its supported bounds');
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Queued assignment provenance is unavailable');
    return value;
}
function held(): never { throw Error('Original queued assignment changed or has admitted work; inspect its original task and recovery'); }

/** Only an original unallocated task on a pristine idle target qualifies.
 * The controller separately excludes in-memory admission/preparation. All matching
 * inputs and dependencies participate, including records absent from list views.
 */
function queuedAssignment(store: Store, input: QueuedAssignmentInput, state: 'QUEUED' | 'CANCELLED' = 'QUEUED') {
    const assignment = store.one('SELECT * FROM conversation_assignments WHERE id=?', input.assignmentId);
    if (!assignment || assignment.state !== state || assignment.work !== null ||
        ![assignment.source_conversation, assignment.target].includes(input.conversationId) || assignment.source_conversation === assignment.target) held();
    const data = record(assignment.data);
    if (!['change', 'investigate'].includes(data.operation) || data.contextAssignment || data.contextFamilyRoot || data.reentries ||
        typeof data.inputId !== 'string' || typeof data.instructionsSource !== 'string' || !data.source ||
        data.source.conversationId !== assignment.source_conversation) held();
    const actor = data.source;
    if (typeof actor.workId !== 'string' || typeof actor.runId !== 'string' || typeof actor.initialInputId !== 'string' ||
        actor.launchId !== null || !Number.isSafeInteger(actor.generation) || !Number.isSafeInteger(actor.directionRevision)) held();
    const producer = queuedAssignmentProducer(store, actor.runId);
    const producerWork = store.one('SELECT * FROM works WHERE id=?', actor.workId);
    const producerInput = store.one('SELECT * FROM conversation_inputs WHERE id=?', actor.initialInputId);
    if (!producer || !producerWork || !producerInput || producer.work !== producerWork.id || producerInput.work !== producerWork.id ||
        producerInput.conversation !== assignment.source_conversation || producerInput.generation !== actor.generation) held();
    const producerData = record(producer.data), producerWorkData = record(producerWork.data, 1048576);
    if (producerData.kind !== 'ordinary-conversation' || producerData.conversation !== assignment.source_conversation ||
        producerData.initialInputId !== producerInput.id || producerWorkData.conversation !== assignment.source_conversation) held();
    const conversation = (id: string) => ({
        conversation: store.one('SELECT * FROM conversations WHERE id=?', id),
        state: store.one('SELECT * FROM conversation_state WHERE conversation=?', id),
    });
    const source = conversation(assignment.source_conversation), target = conversation(assignment.target);
    if (!source.conversation || !source.state || !target.conversation || !target.state) held();
    const caller = input.conversationId === assignment.target ? target : source;
    if (caller.conversation.generation !== input.expectedGeneration) held();
    const targetData = record(target.state.data), sourceData = record(source.state.data);
    if (target.conversation.state !== 'IDLE' || target.state.resource !== 'IDLE' || target.state.archived || target.state.work !== null ||
        target.conversation.history !== null || target.state.native_id !== null || targetData.contextOrigin || targetData.role ||
        targetData.lifecycle?.deleted ||
        sourceData.lifecycle?.deleted || source.state.archived ||
        target.conversation.project !== data.projectId || target.conversation.generation !== data.targetGeneration ||
        target.state.direction !== data.observedTargetRevision)
        held();
    const assignments = store.all('SELECT * FROM conversation_assignments WHERE target=? OR source_conversation=? ORDER BY rowid LIMIT 3',
        assignment.target, assignment.target);
    if (assignments.length !== 1 || assignments[0].id !== assignment.id) held();
    const inputs = store.all(`SELECT * FROM conversation_inputs WHERE conversation=? OR
        (json_valid(data) AND json_extract(data,'$.assignment')=?) ORDER BY rowid LIMIT 3`, assignment.target, assignment.id);
    if (inputs.length !== 1) held();
    const original = inputs[0], originalData = record(original.data);
    const instructions = store.one('SELECT * FROM sources WHERE id=?', data.instructionsSource);
    if (!instructions || instructions.conversation !== assignment.target || typeof instructions.raw !== 'string' ||
        Buffer.byteLength(instructions.raw) > 128 * 1024 ||
        original.id !== data.inputId || original.conversation !== assignment.target || original.generation !== data.targetGeneration ||
        original.work !== null ||
        original.state !== state || original.mode !== 'idle' || original.source !== instructions.id || original.text !== instructions.raw ||
        originalData.assignment !== assignment.id)
        held();
    const origin = record(instructions.origin);
    if (origin.kind !== 'agent-assignment' || origin.event !== assignment.id || !sameNativeIdentity(origin.actor, data.source)) held();
    const dependencies = store.all('SELECT * FROM conversation_dependencies WHERE assignment=? OR target=? OR waiting=? ORDER BY rowid LIMIT 3',
        assignment.id, assignment.target, assignment.target);
    if (dependencies.length > 1 || dependencies.length !== (data.resultDependency === true ? 1 : 0)) held();
    for (const dependency of dependencies)
        if (dependency.assignment !== assignment.id || dependency.target !== assignment.target || dependency.waiting !== assignment.source_conversation ||
            dependency.state !== (state === 'QUEUED' ? 'PENDING' : 'CANCELLED') || !sameNativeIdentity(record(dependency.data).source, data.source)) held();
    if (store.one("SELECT id FROM works WHERE json_valid(data) AND json_extract(data,'$.conversation')=? LIMIT 1", assignment.target) ||
        store.one("SELECT id FROM runs WHERE json_valid(data) AND (json_extract(data,'$.conversation')=? OR json_extract(data,'$.initialInputId')=?) LIMIT 1",
            assignment.target, original.id) ||
        store.one("SELECT id FROM goals WHERE conversation=? LIMIT 1", assignment.target)) held();
    const snapshot = { assignment, source, target, assignments, inputs, instructions, dependencies, producer, producerWork, producerInput };
    if (jsonByteLength(snapshot) > 512 * 1024) held();
    const review = {
        conversationId: input.conversationId, generation: caller.conversation.generation as number,
        assignmentId: assignment.id as string, sourceConversationId: assignment.source_conversation as string,
        targetConversationId: assignment.target as string, projectId: data.projectId as string, operation: data.operation as 'change' | 'investigate',
        ...(data.operation === 'investigate' && data.directoryUnavailableAtLaunch === true ? { directoryUnavailableAtLaunch: true as const } : {}),
        inputId: original.id as string, instructions: instructions.raw as string, pendingDependencyCount: dependencies.length,
        fingerprint: hash(snapshot),
    };
    return { review, data, actor, originalData, source, sourceData, producer, producerData, producerWork, producerWorkData, producerInput };
}

export function inspectQueuedAssignmentCancellation(store: Store, input: QueuedAssignmentInput) {
    return queuedAssignment(store, input).review;
}

/** Historical correspondence only. Never offers a cancelled task for admission. */
export function withdrawnQueuedAssignment(store: Store, input: QueuedAssignmentInput) {
    try { return queuedAssignment(store, input, 'CANCELLED').review.targetConversationId === input.conversationId; }
    catch { return false; }
}

/** A held investigation has never run. Only its original task can start it.
 * Cancellation remains available even when the source or execution setup is unavailable. */
export function queuedInvestigationStart(store: Store, input: QueuedAssignmentInput, runtime: RuntimeProfile | undefined) {
    const { review, data, actor, originalData, source, sourceData, producer, producerData, producerWork, producerWorkData, producerInput } =
        queuedAssignment(store, input);
    const parent = review.sourceConversationId, target = review.targetConversationId;
    if (!review.directoryUnavailableAtLaunch || input.conversationId !== target || !originalData.assignedDirectory) held();
    const project = store.one('SELECT * FROM projects WHERE id=?', review.projectId);
    if (!project || projectDirectoryDigest(requireProjectDirectory(project.root)) !== originalData.assignedDirectory)
        throw new ProjectDirectoryUnavailable();
    if (!runtime) throw Error('Configure the project runtime before starting this investigation');
    const choice = conversationModelChoice(store, target), mode = captureAssignmentModelBinding(data.modelBinding).mode;
    if (choice.kind === 'unbound' || (mode.kind === 'application'
        ? choice.kind !== 'managed' || choice.revision !== mode.choiceRevision
        : choice.kind !== 'legacy-external' || !matchesExternalModel(choice, mode)))
        throw Error('The original investigation model is unavailable');
    const waiting = source.state.resource === 'WAITING';
    if (source.state.work !== actor.workId || sourceData.runId !== actor.runId || source.conversation.generation !== actor.generation ||
        source.state.direction !== actor.directionRevision || !waiting && source.state.resource !== 'IDLE' ||
        producer.phase !== 'SETTLED' || producer.reservation !== 'consumed' || producerInput.state !== 'CONSUMED' ||
        producer.epoch !== producerWork.epoch || producer.generation !== producerWork.generation || producerWork.state !== 'ACTIVE' ||
        producerData.outcome !== (waiting ? 'waiting' : 'delivered') || !['removed', 'unbound', 'not-allocated'].includes(producerData.cleanup) ||
        workCleanupUnconfirmed(store, producerWork) || data.delegationRoot !== producerWorkData.delegation?.rootWorkId ||
        !Array.isArray(data.delegation?.projectIds) || !data.delegation.projectIds.includes(review.projectId) ||
        hash(data.delegation) !== hash(producerWorkData.delegation) ||
        store.one(`SELECT 1 FROM conversation_inputs WHERE conversation=? AND state IN
            ('QUEUED','INITIAL_RESERVED','NATIVE_PENDING','RECONCILIATION_REQUIRED') LIMIT 1`, parent)) held();
    if (waiting) {
        const wait = inspectConversationWait(store, parent);
        // The validated original roster can exceed the eight targets shown in the wait preview.
        if (!wait || !sameNativeIdentity(settledConversationWaitActor(store, wait), actor) ||
            !sourceData.waitHandles.includes(review.assignmentId)) held();
    }
    return {
        review, sourceRoot: project.root as string, choice, waiting,
        runtime: { dockerContext: runtime.dockerContext, image: runtime.image },
        fingerprint: hash([review.fingerprint, project, runtime])
    };
}
