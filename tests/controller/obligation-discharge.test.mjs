import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {Store} from '../../dist/controller/store.js';
import {ChangeCore} from '../../dist/controller/change-core.js';
import {loadCriteriaSync} from '../../dist/controller/criteria.js';
import {initializeWorkAllowances} from '../../dist/controller/work-recovery.js';
import {hash} from '../../dist/controller/change-files.js';
import {openController} from '../../dist/controller/index.js';
import {changeResultText} from '../../dist/ui/change-result.js';
import {scripted} from './effect-fixture.mjs';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Literal prefixes identify obligations at their insert sites. A bracketed
// label denotes a computed identifier, which the fixture checks by kind.
const obligationDischarges = [
    { kind: 'finding', prefix: '<occurrence>', discharge: 'Independent disposition in resolve, or an exact nit confirmation' },
    { kind: 'check', prefix: 'check-', discharge: 'A passing rerun with equal declared expectations, or an accepted check amendment' },
    { kind: 'check', prefix: '<check obligation>', discharge: 'A passing rerun with equal declared expectations, or an accepted check amendment' },
    { kind: 'diagnostic', prefix: 'diagnostic-', discharge: 'Explicit drive/resume (resumeDiagnostics) or a replacement launch' },
    { kind: 'diagnostic', prefix: 'diagnostic-probe-', discharge: 'Explicit drive/resume (resumeDiagnostics)' },
    { kind: 'diagnostic', prefix: 'diagnostic-check-', discharge: 'Explicit drive/resume (resumeDiagnostics)' },
    { kind: 'raw-findings-incomplete', prefix: 'raw-incomplete-', discharge: 'Raw assessment, restored settled material, or exact native-entry recollection for omitted literal findings' },
    { kind: 'raw-findings-incomplete', prefix: 'diagnostic-', discharge: 'Exact original interrupted publication judgment history recollection' },
    { kind: 'reproduction-unresolved', prefix: 'repro-diagnostic-', discharge: 'Explicit resume reclassifies unbound reproduction evidence while retaining its original finding' },
    { kind: 'verification-scope', prefix: '<verification scope>', discharge: 'A scope amendment or current scope evidence' },
    { kind: 'interrupted-producer', prefix: 'interrupted-', discharge: 'Explicit drive recovers the interrupted producer evidence' },
];

// Each obligation insert call: its literal id prefix or identifier, and the literal kind it records, if any.
function obligationInsertSites(source) {
    const tree = ts.createSourceFile('change-core.ts', source, ts.ScriptTarget.Latest, true);
    const sites = [];
    const visit = node => {
        const [sql, id, ...rest] = ts.isCallExpression(node) ? node.arguments : [];
        if (sql && ts.isStringLiteralLike(sql) && sql.text.includes('INTO obligations VALUES(?,?,?)') && id) {
            const prefix = ts.isTemplateExpression(id) ? id.head.text : ts.isNoSubstitutionTemplateLiteral(id) || ts.isStringLiteral(id) ? id.text : undefined;
            const kind = /kind: (?:[A-Za-z_.]+ \? )?'([a-z-]+)'/.exec(rest.map(arg => arg.getText(tree)).join(', ').replace(/\s+/g, ' '))?.[1];
            sites.push({line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1, prefix, identifier: prefix === undefined ? id.getText(tree) : undefined, kind});
        }
        ts.forEachChild(node, visit);
    };
    visit(tree);
    return sites;
}

test('every obligation insert site is listed with its discharge', async () => {
    const sites = obligationInsertSites(await fs.readFile(path.join(repository, 'src/controller/change-core.ts'), 'utf8'));
    assert.ok(sites.length >= 10, `found ${sites.length} insert sites`);
    for (const site of sites) {
        const match = obligationDischarges.find(entry =>
            (!site.kind || entry.kind === site.kind) &&
            (site.prefix !== undefined ? entry.prefix === site.prefix : entry.prefix.startsWith('<')));
        assert.ok(match?.discharge, `change-core.ts:${site.line} records ${site.prefix ?? site.identifier} (${site.kind}) without a listed discharge`);
    }
});

function fixture({phase = 'CANDIDATE_CAPTURED'} = {}) {
    const s = new Store(':memory:');
    s.run('INSERT INTO projects(id,root,profile) VALUES(?,?,?)', 'P', '/unused', '{}');
    s.run('INSERT INTO sources VALUES(?,?,?,?)', 'S', null, '{}', 'Owner request');
    s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', 'W', 'P', 'S', null, 'W', 'ACTIVE', 1, 1, null, '{}');
    initializeWorkAllowances(s, 'W');
    const criteria=loadCriteriaSync();
    s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', 'K','W','contracts',null,null,criteria.hash,JSON.stringify({text:criteria.text,assets:criteria.assets}));
    const check = {id: 'doc', fixturePaths: ['doc.md']};
    for (const [id, kind, data] of [['B', 'base', {manifest: {files: [], directories: []}}], ['PL', 'plan', {plan: {requirements: [], verification: {checks: [check], reviewRoles: []}}}], ['V', 'verification', {verification: {checks: [check], reviewRoles: []}}], ['C0', 'candidate', {manifest: {files: [], directories: []}}]])
        s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', id, 'W', kind, null, null, hash(id), JSON.stringify(data));
    s.run('INSERT INTO change_state VALUES(?,?,?,?,?,?,?,?)', 'W', phase, 'B', 'C0', 'PL', 'V', 1, JSON.stringify({contractsVersion: 'K', selection: {}, blocked: [], nextAction: 'checkChange'}));
    s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', 'RR', 'W', 1, 1, 'SETTLED', 'fixture', 'consumed', '{}');
    s.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)', 'R1', 'W', 'RR', 'C0', 'V', 'doc', 'stale', JSON.stringify({check}));
    const core = new ChangeCore({store: s, sourceImpacts: () => [], busy: () => false, assertOpen() {}, options: {}});
    return {s, core, check, close: () => s.close()};
}

test('a check result recorded after its admission changed creates no obligation and resumes checks', async () => {
    const f = fixture();
    try {
        f.core.prevalidateVerificationPlanRepair = async () => undefined;
        f.core.observeScopeStrategies = () => true;
        f.core.amendmentCheckTargets = () => [];
        f.core.requiredCandidateChecks = () => [f.check];
        f.core.executeCheck = async () => ({id: 'R1', runId: 'RR', status: 'stale', data: {}});
        await f.core.checksInner({workId: 'W'});
        const r = f.core.row('W');
        assert.equal(r.phase, 'BLOCKED');
        assert.equal(r.data.resumeStage, 'checks');
        assert.deepEqual(f.s.all('SELECT id FROM obligations'), []);
    } finally { f.close(); }
});

test('a retained stale-result obligation is reclassified on explicit resume', () => {
    const f = fixture({phase: 'REPAIR_REQUIRED'});
    try {
        f.s.run('INSERT INTO obligations VALUES(?,?,?)', 'check-C0-doc', 'W', JSON.stringify({kind: 'check', checkId: 'doc', candidate: 'C0', failedReceipt: 'R1', state: 'pending'}));
        f.core.resumeDiagnostics('W');
        const obligation = JSON.parse(f.s.one('SELECT data FROM obligations WHERE id=?', 'check-C0-doc').data);
        assert.equal(obligation.state, 'resolved');
        assert.equal(obligation.method, 'stale-receipt-not-a-failure');
        const r = f.core.row('W');
        assert.equal(r.phase, 'BLOCKED');
        assert.equal(r.data.resumeStage, 'checks');
    } finally { f.close(); }
});

async function nativeFixture(t, role, findings) {
    const f=fixture(), root=await fs.mkdtemp(path.join((await import('node:os')).tmpdir(),'gitjig-original-duty-'));
    t.after(async()=>{f.close();await fs.rm(root,{recursive:true,force:true});});
    const history=path.join(root,'session.jsonl'),sessionId='original-session',entryId='original-entry',raw=JSON.stringify({findings});
    const contents=[{type:'session',id:sessionId},{type:'message',id:entryId,parentId:null,message:{role:'assistant',content:[{type:'text',text:raw}]}}].map(x=>JSON.stringify(x)+'\n').join('');
    const checkpoint={leafId:entryId,sessionId,bytes:Buffer.byteLength(contents),sha256:hash(contents)};
    const publication=role==='adjudicator', launch='source-launch';
    const rd={kind:publication?'publication-judgment':'governed-role',role,launchId:launch,historyRef:history,nativeSessionId:sessionId,
        nativeCheckpoint:checkpoint,cleanup:publication?'unbound':'removed',...(publication?{operationId:'operation',unbound:true,modelDispatchAttempted:true}:{})};
    const ld={stage:publication?'publication-payload-fit':'review',inputVersions:{candidate:'C0',plan:'PL',verification:'V'},historyRef:history,nativeSessionId:sessionId,
        cleanup:rd.cleanup,...(publication?{operationId:'operation'}:{})};
    f.s.run('UPDATE runs SET phase=?,data=? WHERE id=?',publication?'RUNNING':'SETTLED',JSON.stringify(rd),'RR');
    f.s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',launch,'W','RR',role,1,publication?'RUNNING':'COMPLETE','none',JSON.stringify(ld));
    f.core.h.settleBudget=()=>{};
    f.core.h.patchRun=(run,phase,patch)=>f.s.run('UPDATE runs SET phase=?,data=? WHERE id=?',phase,JSON.stringify({...rd,...patch}),run);
    Object.assign(f.core.h,{register(){},unregister(){}});
    return {...f,root,history,raw,checkpoint,contents,launch,entryId};
}
const claim=n=>({requirementId:'R',severity:'blocking',repair:'unknown',description:'Original claim '+n,evidence:['Original source']});

test('only the original restored interrupted publication history discharges its completeness hold',async t=>{
    const f=await nativeFixture(t,'adjudicator',[claim(1)]);
    await f.core.recoverPublicationJudgment(f.s.one("SELECT * FROM runs WHERE id='RR'"));
    const obligation=()=>JSON.parse(f.s.one('SELECT data FROM obligations WHERE id=?','diagnostic-'+f.launch).data);
    assert.equal(obligation().kind,'raw-findings-incomplete');
    assert.match(f.core.inspect('W').nextAction,/Work is interrupted.*exact native history/);
    f.s.run("UPDATE works SET state='CANCELLED' WHERE id='W'");
    const withdrawn=f.s.one("SELECT * FROM works WHERE id='W'");
    assert.match(f.core.inspect('W').nextAction,/Work is cancelled.*exact native history/);
    await f.core.drive({workId:'W',model:scripted(()=>assert.fail('Withdrawn material cannot dispatch')),maximumSteps:1});
    assert.deepEqual(f.s.one("SELECT * FROM works WHERE id='W'"),withdrawn);
    f.s.run("UPDATE works SET state='ACTIVE',epoch=epoch+1,generation=generation+1 WHERE id='W'");
    await fs.writeFile(f.history,f.contents.replace('Original claim','Altered claim '));
    assert.equal(await f.core.restoreSettledRoleMaterial({workId:'W'},true),false);
    assert.equal(obligation().state,'pending');
    const blocked=f.core.row('W');
    assert.match(f.core.inspect('W').nextAction,/Restore the exact native history/);
    await fs.writeFile(f.history,f.contents);
    assert.equal(await f.core.restoreSettledRoleMaterial({workId:'W'},true),true);
    // Simulate interruption after recollection, before the next operation.
    const current=f.core.inspect('W');
    assert.doesNotMatch(current.nextAction,/Restore the exact native history/);
    assert.match(current.nextAction,/change resume --work W/);
    assert.doesNotMatch(current.blocked.join(' '),/history remain unavailable/);
    assert.deepEqual(current.recordedBlocked,blocked.data.blocked);
    assert.equal(current.recordedNextAction,blocked.data.nextAction);
    assert.equal(current.reviewReady,false);
    assert.deepEqual(f.core.row('W'),blocked);
    assert.equal(obligation().method,'publication-history-recollected');
    assert.deepEqual(f.core.pending('W').map(o=>o.kind),['finding']);
    assert.equal(f.s.one("SELECT status FROM role_launches WHERE id=?",f.launch).status,'UNUSABLE');
    assert.equal(await f.core.restoreSettledRoleMaterial({workId:'W'},true),true);
    assert.equal(f.s.one('SELECT COUNT(*) AS n FROM finding_occurrences').n,1);
    f.s.run("UPDATE obligations SET data=json_remove(data,'$.checkpoint') WHERE id=?",'diagnostic-'+f.launch);
    assert.deepEqual(f.core.inspect('W').blocked,blocked.data.blocked);
});

test('a complete original oversized finding roster is recovered exactly once with each finding still pending',async t=>{
    const findings=Array.from({length:132},(_,i)=>({...claim(i),description:'Original claim '+i+' '+ 'x'.repeat(1024)}));
    const f=await nativeFixture(t,'reviewer',findings);
    await fs.writeFile(f.history,f.contents);
    f.core.collect('W',f.launch,{role:'reviewer',protocol:null,rawFinal:Buffer.from(f.raw).subarray(0,128*1024).toString(),
        rawFinalTruncated:true,harvestedFindings:[],omittedFindingCount:findings.length,nativeEntryId:f.entryId,
        historyRef:f.history,providerRequests:null,issues:[],events:[],exposures:[],terminal:'incomplete'},false,true);
    const before=f.s.one('SELECT * FROM role_outputs');
    assert.equal(await f.core.restoreSettledRoleMaterial({workId:'W'},true),true);
    assert.equal(f.core.pending('W').length,findings.length);
    const restored=f.s.all('SELECT data FROM finding_occurrences WHERE output=? AND ordinal>0 ORDER BY ordinal',before.id);
    assert.deepEqual(restored.map(row=>JSON.parse(row.data).finding),findings);
    assert.deepEqual(f.s.one('SELECT * FROM role_outputs'),before);
    assert.equal(await f.core.restoreSettledRoleMaterial({workId:'W'},true),true);
    assert.equal(f.core.pending('W').length,findings.length);
});

test('explicit reclassification binds the old reviewer receipt and keeps the original finding pending',()=>{
    const f=fixture();
    try {
        const finding={...claim(1),reproduction:{toolCallId:'T',command:'check',assertions:['one']}};
        const inputVersions={candidate:'C0',verification:'V',plan:'PL'};
        f.s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','L','W','RR','reviewer',1,'COMPLETE','none',JSON.stringify({inputVersions}));
        f.s.run("INSERT INTO role_outputs VALUES('O','L','original','usable','{}')");
        f.s.run('INSERT INTO finding_occurrences VALUES(?,?,?,?,?)','F','O',0,'W',JSON.stringify({launchId:'L',role:'reviewer',finding}));
        f.s.run('INSERT INTO obligations VALUES(?,?,?)','F','W',JSON.stringify({kind:'finding',occurrence:'F',state:'pending'}));
        const check={id:'review-repro-'+hash({command:'check',guaranteeId:'R',assertions:['one'],expectationPaths:null}),command:'check',assertions:['one']}, binding=hash(check),id='check-C0-'+check.id+'-'+binding;
        f.s.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)','old','W','RR','C0','V',check.id,'fail',JSON.stringify({producer:'native-review-reproduction',launchId:'L',toolCallId:'T',check,expectations:null}));
        f.s.run('INSERT INTO obligations VALUES(?,?,?)',id,'W',JSON.stringify({kind:'check',candidate:'C0',verification:'V',occurrence:'F',state:'pending',check,checkId:check.id,checkBinding:binding,receipt:'old',expectations:null}));
        const old=f.s.one("SELECT * FROM check_runs WHERE id='old'");
        f.core.resumeDiagnostics('W');
        assert.deepEqual(f.core.pending('W').map(o=>o.id),['F']);
        assert.equal(JSON.parse(f.s.one('SELECT data FROM obligations WHERE id=?',id).data).method,'reclassified-unbound-reproduction');
        assert.deepEqual(f.s.one("SELECT * FROM check_runs WHERE id='old'"),old);
    } finally {f.close();}
});


test('a fresh owner request can cite a withdrawn change without inheriting its material standing',async t=>{
    const root=await temporaryDirectory('withdrawn-source'), source=path.join(root,'project');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source,'test.cjs'),'module.exports=1');
    const c=await openController({installationHome:path.join(root,'home'),
        runtimeProfile:{dockerBinary:'/usr/bin/false',dockerContext:'unused',image:'sha256:'+'0'.repeat(64)}});
    t.after(async()=>{await c.close();await fs.rm(root,{recursive:true,force:true});});
    await c.registerProject({id:'P',sourceRoot:source});
    const original=await c.beginChange({projectId:'P',request:'Original review target'});
    const oldWork=c.inspectWork(original.workId), originalSource=oldWork.source;
    c.store.run('INSERT INTO obligations VALUES(?,?,?)','raw-incomplete-old-entry',original.workId,
        JSON.stringify({kind:'raw-findings-incomplete',state:'pending',launchId:'old',nativeEntryId:'entry'}));
    await c.cancelWork({workId:original.workId,expectedEpoch:oldWork.epoch});
    const withdrawn=c.store.one('SELECT * FROM works WHERE id=?',original.workId);
    const result=c.inspectChangeResult(original.workId);
    for(const view of [c.inspectChange(original.workId),c.inspectWorkRecovery(original.workId),result]){
        assert.match(view.nextAction,/Work is cancelled/);
        assert.match(view.nextAction,/Restore the exact native history/);
        assert.ok(view.nextAction.includes('change resume --work '+original.workId));
    }
    assert.match(changeResultText(result,'en'),/exact native history/);
    const {conversationId}=c.createConversation({projectId:'P'});
    const held=await c.resumeConversationChange({conversationId,workId:original.workId,expectedEpoch:withdrawn.epoch,
        expectedGeneration:c.inspectConversation(conversationId).generation,
        expectedModelRevision:c.getConversationModelChoice(conversationId).revision,
        resumeCancelled:true,model:scripted(),maximumSteps:1});
    assert.equal(held.state,'CANCELLED');
    assert.match(held.nextAction,/Restore the exact native history/);
    assert.deepEqual(c.store.one('SELECT * FROM works WHERE id=?',original.workId),withdrawn);
    const request='Fresh implementation scope after withdrawal of '+original.workId+'; original source '+originalSource.id;
    const replacement=await c.beginChange({projectId:'P',request});
    const next=c.inspectWork(replacement.workId);
    assert.notEqual(next.lineageRoot,oldWork.lineageRoot);
    assert.equal(next.source.raw,request);assert.equal(next.currentResult,null);
    assert.doesNotMatch(c.inspectChange(replacement.workId).nextAction,/exact native history/);
    assert.deepEqual(c.store.one('SELECT * FROM works WHERE id=?',original.workId),withdrawn);
    assert.deepEqual(c.inspectWork(original.workId).source,originalSource);
    assert.equal(JSON.parse(c.store.one("SELECT data FROM obligations WHERE id='raw-incomplete-old-entry'").data).state,'pending');
});
