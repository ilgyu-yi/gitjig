import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {nativeToolResultSummary} from '../../dist/ui/native-tool-result.js';
import {uiText} from '../../dist/ui/i18n.js';
import {nativeConversationResult, nativeResultBytes} from '../../dist/pi/conversation-result.js';
import {openController} from '../../dist/controller/index.js';
import {prepareGovernedResult} from '../../dist/controller/governed-result.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const call = (name, arguments_) => ({id:'native-call', name, arguments:arguments_});
const result = (origin, body, isError = false) => ({
    toolName:origin.name, toolCallId:origin.id, isError,
    content:[{type:'text',text:JSON.stringify(body)}],
});
const summarize = (name, arguments_, body, locale = 'en') => {
    const origin = call(name,arguments_);
    return nativeToolResultSummary(origin,result(origin,body),locale);
};
const effect = (phase, transportOutcome, observedOutcome = 'not-observed') => ({
    operationId:'OP',workId:'W',targetId:'T',phase,transportOutcome,observedOutcome,
    candidateVersion:null,expectedBase:null,headCommit:null,integrationCommit:null,receiptIds:[],blocked:[],nextAction:'Inspect the original',
});
const publication = body => ({
    version:1,publicationHash:'f'.repeat(64),resultId:'result-1',conversationId:'C',
    workId:'W',assignmentId:'A',audience:[],result:body,
});

test('bulk recorded result summaries and exact UTF-8 pages fold without claiming completion',()=>{
    const body=publication({kind:'governed-work-observation/v1',workId:'W',phase:'BLOCKED',reviewReady:false,
        blocked:['Original held result'],large:'BULK_RETAINED_DETAIL '.repeat(1200)});
    const summary=JSON.parse(nativeConversationResult(body,{resultId:'result-1'}));
    assert.equal(summarize('conversation_result',{resultId:'result-1'},summary),uiText('en','delegated.blocked'));
    const request={resultId:'result-1',fingerprint:summary.fullJSON.fingerprint,cursor:0};
    const page=JSON.parse(nativeConversationResult(body,request));
    for(const locale of ['en','ko']){
        assert.equal(summarize('conversation_result',request,page,locale),uiText(locale,'tool.detailPage'));
        const detailRequest={...request,detail:'governed-work-detail/v1'};
        const {hashAlgorithm,...detailPage}=page;
        detailPage.kind='governed-work-detail-page/v1';
        // The governed endpoint uses at most 4 KiB of raw content per page.
        detailPage.text='BULK_RETAINED_DETAIL';detailPage.nextCursor=Buffer.byteLength(detailPage.text);
        assert.equal(summarize('conversation_result',detailRequest,detailPage,locale),uiText(locale,'tool.detailPage'));
        const chunkRequest={...detailRequest,detail:'governed-work-detail/v2'};
        const chunkPage={...detailPage,kind:'governed-work-detail-page/v2',bytes:16*1024*1024};
        assert.equal(summarize('conversation_result',chunkRequest,chunkPage,locale),undefined);
        assert.equal(summarize('conversation_result',chunkRequest,{...chunkPage,bytes:chunkPage.bytes+1},locale),uiText(locale,'tool.detailPage'));
        assert.equal(summarize('conversation_result',{...request,cursor:1},page,locale),undefined);
        assert.equal(summarize('conversation_result',{...request,fingerprint:'a'.repeat(64)},page,locale),undefined);
        assert.equal(summarize('conversation_result',request,{...page,nextCursor:page.cursor},locale),undefined);
        assert.equal(summarize('conversation_result',request,{...page,text:page.text+'extra'},locale),undefined);
    }
    const neutral=JSON.parse(nativeConversationResult(publication({phase:'REVIEW_READY',reviewReady:true,large:'x'.repeat(12000)}),{resultId:'result-1'}));
    assert.equal(summarize('conversation_result',{resultId:'result-1'},neutral),uiText('en','tool.resultSummary'));
    for (const locale of ['en', 'ko']) {
        for (const status of ['interrupted', 'cancelled', 'waiting']) {
            const stopped = JSON.parse(nativeConversationResult(publication({status, cleanup:'not-allocated',
                large:'x'.repeat(12000)}), {resultId:'result-1'}));
            assert.equal(summarize('conversation_result',{resultId:'result-1'},stopped,locale), uiText(locale,`response.${status}`));
        }
        for (const cleanup of ['unknown','quarantined','quarantined-owned-client']) {
            const uncertain = JSON.parse(nativeConversationResult(publication({status:'unavailable',cleanup,
                large:'x'.repeat(12000)}), {resultId:'result-1'}));
            assert.equal(summarize('conversation_result',{resultId:'result-1'},uncertain,locale),uiText(locale,'task.resource.UNKNOWN'));
        }
    }
});

test('folded effect observation retains refusal, uncertainty and exact confirmed containment', () => {
    for (const locale of ['en','ko']) {
        const text = (key,args) => uiText(locale,key,args);
        const inspect = body => summarize('effect_inspect',{operationId:'OP'},body,locale);
        assert.equal(inspect(effect('REFUSED','native-rejection')),text('integration.notice.refused'));
        assert.equal(inspect(effect('UNKNOWN','uncertain')),text('integration.notice.uncertain'));
        assert.equal(inspect(effect('CONFIRMED','uncertain','contains-integration')),text('integration.notice.confirmedUncertain'));
        assert.equal(inspect(effect('CONFIRMED','native-success','not-observed')),undefined);
        assert.equal(inspect(effect('CONFIRMED','uncertain','not-observed')),undefined);
        assert.equal(inspect({...effect('PREPARED',null),resourceId:'publication'}),undefined);
        assert.equal(inspect({...effect('REFUSED',null),lastAttempt:'no-launch'}),text('integration.notice.noLaunch'));
        assert.equal(summarize('effect_reconcile',{operationId:'other'},effect('UNKNOWN','uncertain'),locale),undefined);
        assert.equal(inspect(effect('UNKNOWN','unexpected')),undefined);
    }
});

test('folded publication and named status use the recorded state, leaving unsupported detail pages visible', () => {
    const read = body => summarize('conversation_result',{resultId:'result-1'},body);
    assert.equal(read(publication({kind:'governed-work-observation/v1',workId:'W',phase:'BLOCKED',reviewReady:false})),
        uiText('en','delegated.blocked'));
    assert.equal(read(publication({operationId:'OP',status:'unavailable',error:'No exact read'})),uiText('en','notice.outcomeUnavailable'));
    assert.equal(read(publication({conversationId:'C',workId:'W',runId:'R',status:'unavailable',cleanup:'removed'})),
        uiText('en','notice.responseUnavailable'));
    assert.equal(read({...publication({}),kind:'conversation-result-summary/v1'}),undefined);
    assert.equal(read(publication({kind:'governed-work-observation/v1',workId:'other',phase:'REVIEW_READY',reviewReady:true})),undefined);

    const named = {conversationId:'C',workId:'W',state:'IDLE',workState:'ACTIVE',assignments:[]};
    const status = body => summarize('conversation_status',{conversationId:'C'},body);
    assert.equal(status({...named,recordedResult:{state:'unavailable'}}),uiText('en','notice.outcomeUnavailable'));
    assert.equal(status({...named,workState:'BLOCKED'}),uiText('en','tool.workState',{state:'BLOCKED'}));
    const recorded = (phase, reviewReady = false, state = 'ACTIVE') => ({state:'available',temporalScope:'publication-only',
        snapshot:{kind:'governed-work-observation/v1',workId:'W',phase,reviewReady,state,
            recordedResult:{workId:'W',recordedPhase:phase,reviewReady,state}}});
    assert.equal(status({...named,recordedResult:recorded('BLOCKED')}),uiText('en','delegated.blocked'));
    assert.equal(status({...named,recordedResult:recorded('REVIEW_READY',true,'DELIVERED')}),uiText('en','delegated.ready'));
    assert.equal(status({...named,recordedResult:recorded('REVIEW_READY',false,'QUARANTINED')}),uiText('en','task.resource.UNKNOWN'));
    assert.equal(status({...named,workState:'INTERRUPTED',recordedResult:recorded('BLOCKED')}),
        uiText('en','tool.workState',{state:'INTERRUPTED'}));
    assert.equal(status({...named,workId:'other',recordedResult:recorded('BLOCKED')}),undefined);
    assert.equal(status({...named,assignments:[{state:'UNAVAILABLE',resultAvailable:false}]}),undefined);
    assert.equal(status([{...named}]),undefined);
    assert.equal(summarize('goal_status',{}, {goalId:'G',revision:1,attempts:'2/8',state:'BLOCKED'}),
        uiText('en','tool.recordedStatus',{status:uiText('en','goal.state.BLOCKED')}));
    assert.equal(summarize('goal_status',{}, {goalId:'G',revision:1,attempts:'2/8',state:'UNKNOWN_FUTURE'}),undefined);
});

test('original governed cleanup uncertainty survives both native result transport shapes and named status', async t => {
    const root = await temporaryDirectory('native-result-settlement'), home = path.join(root,'home'), source = path.join(root,'source');
    t.after(() => fs.rm(root,{recursive:true,force:true}));
    await fs.mkdir(source);
    await fs.writeFile(path.join(source,'file.txt'),'Owned inspection fixture');
    const c = await openController({installationHome:home});
    try {
        await c.registerProject({id:'P',sourceRoot:source});
        const {workId} = await c.beginChange({projectId:'P',request:'Inspect original retained change'});
        // Controlled persisted states only. Use the actual retained result,
        // governed publication and native transport projections below.
        c.store.run("UPDATE change_state SET phase='REVIEW_READY' WHERE work=?",workId);
        for (const state of ['UNKNOWN','QUARANTINED']) {
            c.store.run('UPDATE works SET state=? WHERE id=?',state,workId);
            const assessment = c.inspectChange(workId), recordedResult = c.inspectChangeResult(workId);
            assert.equal(assessment.phase,'BLOCKED');
            assert.equal(recordedResult.recordedPhase,'REVIEW_READY');
            assert.match(recordedResult.blocked[0],/cleanup is unconfirmed/);
            const body = await prepareGovernedResult(home,{...assessment,state,recordedResult},()=>{});
            const envelope = (result) => ({...publication(result),workId,
                publicationHash:createHash('sha256').update(JSON.stringify(result)).digest('hex')});
            const request = {resultId:'result-1'};
            // Legacy small publication fits directly. A widened fixture
            // forces the original codec to send its bounded summary.
            const full = JSON.parse(nativeConversationResult(envelope(body), request));
            assert.equal(full.result.state,state);
            const largeBody = {...body,fixtureDetail:'x'.repeat(nativeResultBytes)};
            const compact = JSON.parse(nativeConversationResult(envelope(largeBody), request));
            assert.equal(compact.kind,'conversation-result-summary/v1');
            assert.equal(compact.result.recordedResult.state,state);
            assert.equal(compact.result.state,undefined);
            const named = {conversationId:'C',workId,state:'IDLE',workState:state,assignments:[]};
            const historical = {...named,workState:'ACTIVE',recordedResult:{state:'available',temporalScope:'publication-only',snapshot:body}};
            for (const locale of ['en','ko']) {
                const held = uiText(locale,'task.resource.UNKNOWN');
                assert.equal(summarize('conversation_result',request,full,locale),held);
                assert.equal(summarize('conversation_result',request,compact,locale),held);
                assert.equal(summarize('conversation_status',{conversationId:'C'},named,locale),held);
                assert.equal(summarize('conversation_status',{conversationId:'C'},historical,locale),held);
                const foreign = structuredClone(compact);
                foreign.result.recordedResult.workId = 'unrelated-work';
                assert.equal(summarize('conversation_result',request,foreign,locale),uiText(locale,'delegated.blocked'));
            }
        }
    } finally { await c.close(); }
});

test('accepted assignment, queued effect and accepted WAIT stay distinct from completion', () => {
    const assigned = {assignmentId:'A',conversationId:'C',directionRevision:0,accepted:true,wait:{resultHandles:['A']}};
    assert.equal(summarize('conversation_assign',{},assigned),uiText('en','tool.assignmentAccepted'));
    assert.equal(summarize('conversation_assign',{}, {...assigned,wait:{resultHandles:['wrong']}}),undefined);
    assert.equal(summarize('conversation_assign',{}, {assignmentId:'A',conversationId:'C',accepted:false,
        instructionsAccepted:false,state:'owner-action-required',ownerAction:{kind:'review'}}),uiText('en','tool.ownerActionRequired'));
    assert.equal(summarize('conversation_assign',{}, {...assigned,accepted:false}),undefined);
    const pending = {operationId:'OP',assignmentId:'A',conversationId:'C',state:'QUEUED'};
    assert.equal(summarize('conversation_integrate',{targetId:'T'},pending),uiText('en','tool.operationQueued'));
    assert.equal(summarize('conversation_integrate',{targetId:'T'}, {...pending,state:'CONFIRMED'}),undefined);
    const waiting = {waiting:true,resultHandles:['A','B'],capacityRelease:'after actual native settlement and cleanup'};
    assert.equal(summarize('conversation_wait',{resultHandles:['A','B']},waiting),uiText('en','task.resource.WAITING'));
    assert.equal(summarize('conversation_wait',{resultHandles:['B','A']},waiting),undefined);
    assert.equal(summarize('conversation_wait',{resultHandles:['A','B']}, {...waiting,waiting:false}),undefined);
});

test('only an exact matching successful single text receipt can opt into a summary', () => {
    const origin = call('effect_inspect',{operationId:'OP'}), original = result(origin,effect('UNKNOWN','uncertain'));
    const summary = value => nativeToolResultSummary(origin,value,'en');
    assert.equal(summary({...original,isError:true}),undefined);
    assert.equal(summary({...original,toolCallId:'other'}),undefined);
    assert.equal(summary({...original,toolName:'effect_reconcile'}),undefined);
    assert.equal(summary({...original,content:[...original.content,{type:'image'}]}),undefined);
    for (const text of ['invalid',original.content[0].text.replace('"phase":"UNKNOWN"','"phase":"UNKNOWN","phase":"CONFIRMED"'),
        ' '.repeat(128 * 1024)+original.content[0].text])
        assert.equal(summary({...original,content:[{type:'text',text}]}),undefined);
});
