import assert from 'node:assert/strict';
import { captureGovernedAssignmentInput, consumeGovernedAssignmentInput } from '../../dist/controller/assignment-authority.js';

/** Admit the original queued request before simulating a stop ahead of planning. */
export async function retainAssignment(controller, assignmentId, actor, canary) {
    const store = controller.store;
    const {target, data} = store.one('SELECT target,data FROM conversation_assignments WHERE id=?', assignmentId);
    const task = JSON.parse(data);
    assert.deepEqual(task.source, actor);
    const request = store.one('SELECT raw FROM sources WHERE id=?', task.instructionsSource).raw;
    const dispatch = captureGovernedAssignmentInput(store, assignmentId);
    const {workId, baseVersion} = await controller.changeCore.begin({projectId: task.projectId, request}, {
        kind: 'agent-governed-assignment', actor, delegationRoot: task.delegationRoot, sourceEvent: task.instructionsSource,
        conversationId: target, assignmentId
    }, undefined, dispatch);
    assert.ok(baseVersion);
    consumeGovernedAssignmentInput(store, assignmentId, workId, dispatch);
    store.run("UPDATE change_state SET phase='PLAN_PENDING',data=json_set(data,'$.pendingFindingCanary',?) WHERE work=?", canary, workId);
    store.run("UPDATE conversation_assignments SET state='UNAVAILABLE' WHERE id=?", assignmentId);
    return workId;
}
