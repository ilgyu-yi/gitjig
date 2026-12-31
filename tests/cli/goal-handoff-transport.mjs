/** Only the provider responses and service endpoints are controlled. The CLI reads the private
 * profiles and the original Pi codecs issue every tool call. No host override ships in gitjig. */
import '../normal-hosted/no-external.mjs';
import assert from 'node:assert/strict';
import {Controller} from '../../dist/controller/controller.js';
import {queuedWaitContinuation} from '../../dist/controller/consumed-wait.js';
import {configureOwnedNormalHostedIntegrationFixture, configureOwnedMergeFixture} from '../../.qualification/controller-testing.js';
import {scripted} from '../controller/effect-fixture.mjs';
import {wireResponse} from '../pi/provider-wire-fixture.mjs';

const {answer, branchTarget, prTarget, reviewed, branchAPI, handoffAPI, https, prepared} = JSON.parse(process.env.GITJIG_TEST_HANDOFF);
const changed = answer === 'change';
for (const origin of [branchAPI, handoffAPI, https.origin]) assert.equal(new URL(origin).hostname, '127.0.0.1');
Controller.prototype.configureHostedIntegrationCredential = function({token}) {
    assert.equal(prepared, undefined, 'Readback does not need the branch credential');
    configureOwnedNormalHostedIntegrationFixture(this, {origin: branchAPI, token, https});
};
Controller.prototype.configureMergeCredential = function({token}) {
    assert.equal(token, 'owned-native-merge-only');
    configureOwnedMergeFixture(this, {origin: handoffAPI, token});
};

const producer = scripted();
let requests = 0, step = 0, reviewing = false, publication, failureChecked = false;
if (prepared && changed) {
    const enqueue = Controller.prototype.explicitWaitContinuation;
    Controller.prototype.explicitWaitContinuation = function(conversationId, ...args) {
        const receipt = enqueue.call(this, conversationId, ...args);
        const s = this.store, work = s.one('SELECT work FROM effect_operations WHERE id=?', prepared).work;
        const task = s.one('SELECT state,data FROM conversation_assignments WHERE id=?', reviewed.assignmentId);
        if (receipt && task.state === 'UNAVAILABLE') {
            assert.equal(failureChecked, false);
            const admitted = () => queuedWaitContinuation(s, conversationId, receipt.inputId);
            assert.ok(admitted());
            const held = (sql, ...values) => {
                s.run('SAVEPOINT changed_history');
                try {
                    s.run(sql, ...values);
                    assert.equal(s.one('SELECT changes() n').n, 1);
                    assert.equal(admitted(), undefined);
                } finally {
                    s.run('ROLLBACK TO changed_history');
                    s.run('RELEASE changed_history');
                }
            };
            held("DELETE FROM effect_receipts WHERE operation=? AND kind='merge-correspondence'", prepared);
            held("DELETE FROM effect_receipts WHERE kind='integration'");
            held("UPDATE conversation_results SET data=json_set(data,'$.publicationHash','other') WHERE id=?", JSON.parse(task.data).resultId);
            held("UPDATE conversation_inputs SET state='QUEUED' WHERE id=?", JSON.parse(task.data).publishedForInputId);
            held("UPDATE runs SET data=json_set(data,'$.cleanup','unknown') WHERE work=? AND json_extract(data,'$.phase')='prepare'", work);
            held(`INSERT INTO runs SELECT 'new-read',id,epoch,generation,'RUNNING','/tmp','reserved',
                json_object('kind','merge-http','operationId',?,'phase','reconcile') FROM works WHERE id=?`, prepared, work);
            held(`INSERT INTO effect_operations SELECT 'other',work,target,grant_id,'UNKNOWN',data FROM effect_operations WHERE id=?`, prepared);
            assert.ok(admitted());
            failureChecked = true;
        }
        return receipt;
    };
}
globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://openrouter.ai/api/v1/chat/completions');
    assert.ok(++requests <= 60, 'Unexpected provider continuation');
    const body = JSON.parse(init.body), last = body.messages.at(-1);
    const user = body.messages.find(m => m.role === 'user').content;
    const first = typeof user === 'string' ? user : user.filter(x => x.type === 'text').map(x => x.text).join('');
    const send = value => wireResponse('openai-completions', body.model, value);
    const tool = (name, args) => send({tool: {name, arguments: args}});
    if (body.tools.some(x => x.function.name === 'goal_review')) {
        assert.ok(prepared, 'A prepared PR alone must not reach completion review');
        if (reviewing) return send({text: 'Reviewed the external merge.'});
        assert.equal(changed, false, 'A new candidate cannot use the earlier merge');
        assert.equal(first.includes('"landingRechecks"'), !!answer);
        if (answer) assert.ok(first.includes('I merged the reviewed PR.'));
        reviewing = true;
        return tool('goal_review', {verdict: 'pass', reason: 'Reviewed the confirmed candidate against the criteria',
            findings: [], resolvedFindingIds: []});
    }
    if (first.startsWith('Perform the assigned ')) {
        const result = await producer.definition.streamSimple({api: 'openai-completions', provider: 'openrouter', id: body.model},
            {messages: [{role: 'user', content: [{type: 'text', text: first}]}]}).result();
        const call = result.content.find(x => x.type === 'toolCall');
        return call ? tool(call.name, call.arguments) : send({text: result.content.find(x => x.type === 'text').text});
    }
    const progress = disposition => tool('goal_progress', {disposition, plan: 'Deliver the reviewed result',
        nextAction: 'Confirm the exact external merge', reason: 'Inspect the PR outcome', resultIds: []});
    const wait = receipt => tool('conversation_wait', {resultHandles: [receipt.assignmentId]});
    const reenter = instructions => {
        const task = JSON.parse(last.content).assignments.find(item => item.assignmentId === reviewed.assignmentId);
        if (failureChecked && task.resume) return tool('conversation_resume_assignment', task.resume);
        const {assignmentId, conversationId, observedDirectionRevision, projectId, operation} = task.reentry;
        return tool('conversation_assign', {assignmentId, conversationId, observedDirectionRevision, projectId, operation,
            instructions, resultDependency: true});
    };
    if (prepared) {
        switch (step++) {
            case 0: return tool('effect_reconcile', {operationId: prepared});
            case 1: assert.equal(JSON.parse(last.content).phase, 'CONFIRMED'); return progress('propose-completion');
            case 2:
                if (!answer) return send({text: 'Confirmed the reviewed change.'});
                assert.match(last.content, /Current governed standing unavailable/);
                return tool('conversation_status', {conversationId: reviewed.target});
            case 3: return reenter(changed ? 'Implement the requested consumer change to value4 on this work.' :
                'Check the original result against the merge update. Keep all requirements.');
            case 4: return wait(JSON.parse(last.content));
            case 5:
                if (!changed) return progress('propose-completion');
                assert.ok(failureChecked);
                return tool('conversation_status', {conversationId: reviewed.target});
            case 6:
                if (!changed) return send({text: 'Confirmed the reviewed change after the owner update.'});
                return reenter('Replan on the same task to export value4, preserving the original local edit.');
            case 7: return wait(JSON.parse(last.content));
            case 8: return progress('propose-completion');
            case 9:
                assert.match(last.content, /requires confirmed merged-candidate/);
                return progress('need-owner');
            case 10: return send({text: 'A new candidate needs a new authorized publication and confirmed landing.'});
        }
    } else if (!reviewed) {
        switch (step++) {
            case 0: return tool('conversation_assign', {projectId: 'P', operation: 'change', resultDependency: true,
                instructions: 'Export3 and preserve the local user choice. Publish only the reviewed delta.'});
            case 1: return wait(JSON.parse(last.content));
            case 2: return progress('need-owner');
            case 3: return send({text: 'Inspect the reviewed result before publishing.'});
        }
    } else {
        switch (step++) {
            case 0: return tool('conversation_integrate', {reviewedAssignmentId: reviewed.assignmentId, targetId: branchTarget});
            case 1: publication = JSON.parse(last.content); return wait(publication);
            case 2: return tool('conversation_merge', {reviewedAssignmentId: reviewed.assignmentId,
                branchOperationId: publication.operationId, targetId: prTarget});
            case 3: return wait(JSON.parse(last.content));
            case 4: return progress('propose-completion');
            case 5: assert.match(last.content, /requires confirmed merged-candidate/); return progress('need-owner');
            case 6: return send({text: 'The maintainer can now review and merge the prepared PR.'});
        }
    }
    throw Error('Unexpected handoff step');
};
