import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../dist/controller/store.js';
import {Goals} from '../../dist/controller/goals.js';
import {hash} from '../../dist/controller/change-files.js';
import {publishConversationResult} from '../../dist/controller/conversation-results.js';

// Exercise the actual provenance consumer with a controlled local ledger, not
// model judgment or completion acceptance. Every foreign key remains enabled.
function fixture(t){
 const s=new Store(':memory:'),goals=new Goals({store:s,interactions:{inspect:()=>({directionRevision:1,projectId:null,generation:1,workId:'root'})}});t.after(()=>s.close());
 s.run('INSERT INTO conversations VALUES(?,?,?,?,?)','conversation',null,null,1,'IDLE');
 s.run('INSERT INTO conversations VALUES(?,?,?,?,?)','unrelated-conversation',null,null,1,'IDLE');
 s.run('INSERT INTO sources VALUES(?,?,?,?)','source','conversation','{}','Fixture');
 for(const work of ['root','child'])s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)',work,null,'source',null,work,'ACTIVE',1,1,null,'{}');
 s.run('INSERT INTO conversation_inputs VALUES(?,?,?,?,?,?,?,?,?)','input','conversation',1,'root','source','CONSUMED','message','Fixture','{}');
 s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','author','root',1,1,'SETTLED','unused','consumed','{}');
 s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','child-run','child',1,1,'SETTLED','unused','consumed',JSON.stringify({initialInputId:'child-input'}));
 s.run('INSERT INTO goals VALUES(?,?,?,?,?)','goal','conversation',1,'COMPLETED',JSON.stringify({endpoint:'response',expectedDirection:1,projectId:null}));
 s.run('INSERT INTO goal_attempts VALUES(?,?,?,?,?,?,?,?,?,?)','attempt','goal',1,'author','conversation','input','author','COMPLETE',1,JSON.stringify({identity:{generation:1,workId:'root'}}));
 const assignment=(id,run,work=null,extra={})=>s.run('INSERT INTO conversation_assignments VALUES(?,?,?,?,?,?)',id,'conversation','conversation',work,'COMPLETE',JSON.stringify({source:{runId:run},...extra}));
 return {s,goals,assignment};
}
test('goal provenance isolates unrelated history and retains transitive links in stable order',t=>{
 const {s,goals,assignment}=fixture(t);
 for(let i=0;i<500;i++)assignment('unrelated-'+i,'other-run');
 s.run('INSERT INTO conversation_assignments VALUES(?,?,?,?,?,?)','corrupt','unrelated-conversation','conversation',null,'COMPLETE','{');
 // Insert the descendant before its parent to require another closure pass.
 assignment('descendant','child-run');assignment('parent','author','child',{inputId:'child-input'});
 const original=s.one.bind(s),assignmentReads=[];
 s.one=(sql,...args)=>{const row=original(sql,...args);if(sql.includes('AS sequence'))assignmentReads.push(row?.id);return row;};
 assert.deepEqual(goals.links('goal').map(row=>row.id),['parent','descendant']);
 assert.ok(assignmentReads.includes('parent'));assert.ok(assignmentReads.includes('descendant'));assert.ok(assignmentReads.every(id=>id===undefined||['parent','descendant'].includes(id)));
 assert.deepEqual(goals.links('no-attempts'),[]);
});
test('goal provenance refuses oversized related evidence and excessive links',t=>{
 const {s,goals,assignment}=fixture(t);
 assignment('large','author',null,{text:'x'.repeat(1024*1024)});
 assert.throws(()=>goals.links('goal'),/Bounded goal assignment evidence unavailable/);
 s.run('DELETE FROM conversation_assignments WHERE id=?','large');
 for(let i=0;i<129;i++)assignment('related-'+i,'author');
 assert.throws(()=>goals.links('goal'),/exceeds128 links/);
});

test('completion evidence refuses an original child with lost source provenance before snapshot capture',t=>{
 const {s,goals,assignment}=fixture(t);
 assignment('original-child','author','child',{inputId:'child-input'});
 assert.deepEqual(goals.links('goal').map(row=>row.id),['original-child']);
 s.run('UPDATE conversation_assignments SET data=? WHERE id=?','{','original-child');
 const attempt=s.one('SELECT * FROM goal_attempts WHERE id=?','attempt');
 assert.throws(()=>goals.evidenceSource(attempt),/Goal assignment provenance unavailable/);
 // Valid JSON with missing provenance is also unknown, not proven unrelated.
 s.run('UPDATE conversation_assignments SET data=? WHERE id=?','{}','original-child');
 assert.throws(()=>goals.evidenceSource(attempt),/Goal assignment provenance unavailable/);
});

test('goal provenance preserves interleaved parent/descendant/sibling traversal and bounds aggregate bytes',t=>{
 const {s,goals,assignment}=fixture(t);
 assignment('parent','author','child',{inputId:'child-input'});assignment('descendant','child-run');assignment('sibling','author');
 assert.deepEqual(goals.links('goal').map(row=>row.id),['parent','descendant','sibling']);
 s.run('DELETE FROM conversation_assignments');
 assignment('first','author',null,{text:'x'.repeat(600000)});assignment('second','author',null,{text:'x'.repeat(600000)});
 assert.throws(()=>goals.links('goal'),/Bounded goal assignment evidence unavailable/);
});

test('goal completion review receives an exact prepared handoff without landing evidence', async t => {
    const {s, goals, assignment} = fixture(t);
    s.run("UPDATE goal_attempts SET data=json_set(data,'$.result.answer.state','delivered') WHERE id='attempt'");
    s.run("INSERT INTO conversations VALUES ('merge-alias',NULL,NULL,0,'IDLE')");
    s.run("INSERT INTO conversation_state (conversation,work,resource,data) VALUES ('conversation','root','IDLE','{}'),('merge-alias','child','IDLE','{}')");
    s.run("UPDATE works SET data=? WHERE id='root'", JSON.stringify({delegation: {rootWorkId: 'root', projectIds: []}}));
    const subject = {target: {owner: 'owner', repository: 'repo'}, pullNumber: 12, baseRef: 'main',
        expectedBase: 'a'.repeat(40), headRef: 'topic', expectedHead: 'b'.repeat(40), expectedTree: 'c'.repeat(40)};
    const handoff = {url: 'https://github.com/owner/repo/pull/12', baseRef: 'main', baseCommit: subject.expectedBase,
        headRef: 'topic', headCommit: subject.expectedHead, tree: subject.expectedTree};
    const source = {conversationId: 'conversation', workId: 'root', runId: 'author', initialInputId: 'input',
        launchId: null, generation: 1, directionRevision: 1};
    const result = {operationId: 'merge', workId: 'child', targetId: 'target', phase: 'RESERVED', ownerHandoff: handoff,
        transportOutcome: null, mergedCommit: null, observedOutcome: 'not-observed', receiptIds: ['prepare']};
    const alias = {source, operation: 'effect-merge', effectOperationId: 'merge', delegationRoot: 'root', result};
    assignment('alias', 'author', 'child', alias);
    s.run("UPDATE conversation_assignments SET target='merge-alias' WHERE id='alias'");
    s.run("INSERT INTO effect_targets VALUES ('target',NULL,'{}')");
    s.run("INSERT INTO effect_delegations VALUES ('grant','root','target',1,'{}')");
    const fingerprint = 'd'.repeat(64), handoffMode = 'owner-github-pr/v1';
    const data = {kind: 'github-merge', assignmentId: 'alias', conversationId: 'merge-alias', handoffMode,
        subject, nativeFingerprint: fingerprint, headCommit: subject.expectedHead, origin: {identity: source}};
    s.run("INSERT INTO effect_operations VALUES ('merge','child','target','grant','RESERVED',?)",
        JSON.stringify(data));
    const preparation = {handoffMode, runId: 'prepare-run', subject, fingerprint};
    s.run("INSERT INTO effect_receipts VALUES ('prepare','merge','merge-native-preparation',?)",
        JSON.stringify(preparation));
    const attempt = s.one("SELECT * FROM goal_attempts WHERE id='attempt'");
    await assert.rejects(goals.evidence(attempt), /outcome or assignment correspondence unavailable/);
    const recordedRun = (id, action, receiptId, receipt) => s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', id, 'child', 1, 1,
        'SETTLED', 'unused', 'consumed', JSON.stringify({kind: 'merge-http', operationId: 'merge',
            phase: action, cleanup: 'in-process-http-settled', handoffEvidence: {id: receiptId, hash: hash(receipt)}}));
    recordedRun('prepare-run', 'prepare', 'prepare', preparation);
    await assert.rejects(goals.evidence(attempt), /outcome or assignment correspondence unavailable/);
    const resultId = s.tx(() => publishConversationResult(s, 'merge-alias', 'alias', result));
    s.run("UPDATE conversation_assignments SET data=? WHERE id='alias'", JSON.stringify({...alias, resultId}));
    const evidence = await goals.evidence(attempt);
    assert.equal(evidence.value.operations[0].phase, 'RESERVED');
    assert.equal(evidence.value.operations[0].data.mergedCommit, undefined);
    assert.deepEqual(evidence.value.results.map(row => row.id), [resultId]);

    s.run("INSERT INTO effect_operations VALUES ('outside-successor','child','target','grant','PREPARED',?)",
        JSON.stringify({kind:'github-merge',precedingHandoffId:'merge'}));
    await assert.rejects(goals.evidence(attempt), /successor PR handoff is outside the original goal evidence/);
    s.run("DELETE FROM effect_operations WHERE id='outside-successor'");

    s.run("INSERT INTO effect_receipts VALUES ('contradictory','merge','merge-correspondence','{}')");
    await assert.rejects(goals.evidence(attempt), /outcome or assignment correspondence unavailable/);
    s.run("DELETE FROM effect_receipts WHERE id='contradictory'");

    const refreshedSubject = {...subject, expectedBase: 'e'.repeat(40)};
    const refreshedPreparation = {...preparation, subject: refreshedSubject, runId: 'reprepare-run'};
    s.run("INSERT INTO effect_receipts VALUES ('reprepare','merge','merge-native-preparation',?)", JSON.stringify(refreshedPreparation));
    recordedRun('reprepare-run', 'prepare', 'reprepare', refreshedPreparation);
    const observed = {kind: 'merged-candidate-correspondence', sendCausality: 'not-established-by-resource-observation',
        mergedCommit: 'f'.repeat(40), tree: subject.expectedTree, parents: [refreshedSubject.expectedBase, subject.expectedHead],
        runId: 'observe-run'};
    s.run("UPDATE effect_operations SET phase='CONFIRMED',data=? WHERE id='merge'",
        JSON.stringify({...data, subject: refreshedSubject, mergedCommit: observed.mergedCommit, correspondence: observed}));
    s.run("INSERT INTO effect_receipts VALUES ('observed','merge','merge-correspondence',?)", JSON.stringify(observed));
    await assert.rejects(goals.evidence(attempt), /outcome or assignment correspondence unavailable/);
    recordedRun('observe-run', 'reconcile', 'observed', observed);
    const landed = await goals.evidence(attempt);
    assert.equal(landed.value.operations[0].data.mergedCommit, observed.mergedCommit);
    assert.equal(landed.value.results[0].result.ownerHandoff.baseCommit, subject.expectedBase);

    s.run("UPDATE conversation_assignments SET data=json_set(data,'$.result.ownerHandoff.baseRef','other') WHERE id='alias'");
    await assert.rejects(goals.evidence(attempt), /result publication correspondence changed/);
});

test('goal handoff follows the verified successor and retains an unavailable predecessor', async t => {
    const {s, goals, assignment} = fixture(t);
    s.run("UPDATE goal_attempts SET data=json_set(data,'$.result.answer.state','delivered') WHERE id='attempt'");
    s.run("UPDATE works SET data=? WHERE id='root'", JSON.stringify({delegation: {rootWorkId: 'root', projectIds: []}}));
    s.run("INSERT INTO conversation_state (conversation,work,resource,data) VALUES ('conversation','root','IDLE','{}')");
    for (const id of ['merge-target', 'source-target'])
        s.run('INSERT INTO effect_targets VALUES (?,NULL,?)', id, '{}');
    s.run("INSERT INTO effect_delegations VALUES ('grant','root','merge-target',1,'{}')");
    const source = {conversationId: 'conversation', workId: 'root', runId: 'author', initialInputId: 'input',
        launchId: null, generation: 1, directionRevision: 1};
    const previousHead = 'a'.repeat(40), currentHead = 'b'.repeat(40);
    for (const [id, head] of [['prior', previousHead], ['current', currentHead]]) {
        s.run('INSERT INTO conversations VALUES (?,NULL,NULL,0,?)', id, 'IDLE');
        s.run('INSERT INTO conversation_state (conversation,work,resource,data) VALUES (?,?,?,?)', id, 'child', 'IDLE', '{}');
        s.run("INSERT INTO effect_operations VALUES (?,'child','source-target','grant','CONFIRMED',?)", id+'-source',
            JSON.stringify({kind:'github-existing-ref', integrationCommit:head, ...id==='current'?{previousOperationId:'prior-source',sourceMergeTarget:{id:'merge-target'}}:{}}));
        s.run("INSERT INTO effect_operations VALUES (?,'child','merge-target','grant','REFUSED',?)", id+'-merge',
            JSON.stringify({kind:'github-merge', branchOperationId:id+'-source', headCommit:head, assignmentId:id+'-assignment',
                conversationId:id, origin:{identity:source}, ...id==='current'?{precedingHandoffId:'prior-merge'}:{}}));
        assignment(id+'-assignment', 'author', 'child', {source, operation:'effect-merge', effectOperationId:id+'-merge', delegationRoot:'root'});
        s.run("UPDATE conversation_assignments SET target=?,state='UNAVAILABLE' WHERE id=?", id, id+'-assignment');
    }
    const attempt = s.one("SELECT * FROM goal_attempts WHERE id='attempt'");
    await assert.rejects(goals.evidence(attempt), /assignment remains UNAVAILABLE/);

    const subject = {target:{owner:'owner',repository:'repo'}, pullNumber:9, baseRef:'main', headRef:'topic',
        expectedBase:'c'.repeat(40), expectedHead:currentHead, expectedTree:'d'.repeat(40)};
    const handoffMode = 'owner-github-pr/v1', fingerprint = 'e'.repeat(64);
    const prepared = {handoffMode,fingerprint,subject,runId:'prepare-run',precedingHandoffId:'prior-merge',previousHead};
    s.run("UPDATE effect_operations SET phase='RESERVED',data=json_set(data,'$.handoffMode',?,'$.nativeFingerprint',?,'$.subject',json(?)) WHERE id='current-merge'",
        handoffMode,fingerprint,JSON.stringify(subject));
    s.run("INSERT INTO effect_receipts VALUES ('prep','current-merge','merge-native-preparation',?)",JSON.stringify(prepared));
    s.run("INSERT INTO runs VALUES ('prepare-run','child',1,1,'SETTLED','unused','consumed',?)",
        JSON.stringify({kind:'merge-http',operationId:'current-merge',phase:'prepare',cleanup:'in-process-http-settled',handoffEvidence:{id:'prep',hash:hash(prepared)}}));
    const result = {operationId:'current-merge',workId:'child',targetId:'merge-target',phase:'RESERVED',receiptIds:['prep'],
        mergedCommit:null,transportOutcome:null,observedOutcome:'not-observed',ownerHandoff:{url:'https://github.com/owner/repo/pull/9',
            baseRef:'main',baseCommit:subject.expectedBase,headRef:'topic',headCommit:currentHead,tree:subject.expectedTree}};
    const resultId = s.tx(() => publishConversationResult(s,'current','current-assignment',result));
    s.run("UPDATE conversation_assignments SET state='COMPLETE',data=json_set(data,'$.resultId',?,'$.result',json(?)) WHERE id='current-assignment'",
        resultId,JSON.stringify(result));
    const evidence = await goals.evidence(attempt);
    assert.deepEqual(evidence.value.handoffSuccessors, {'prior-assignment':'current-merge'});
    assert.deepEqual(evidence.value.operations.map(op=>[op.id,op.phase]), [['prior-merge','REFUSED'],['current-merge','RESERVED']]);
    assert.equal(evidence.value.results[0].result.ownerHandoff.headCommit,currentHead);
    s.run("INSERT INTO effect_receipts VALUES ('possible','prior-merge','merge-send','{}')");
    await assert.rejects(goals.evidence(attempt), /continuation is contradictory/);
});
