import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai/compat';
import {openController} from '../../dist/controller/index.js';
import {configureOwnedNormalHostedIntegrationFixture,configureOwnedContributionFixture,configureOwnedMergeFixture} from '../../.qualification/controller-testing.js';
import {subject} from './hosted-core-fixture.mjs';
import {settledRoot} from './effect-fixture.mjs';
import {repeatedMergeFixture,cycleModel,cyclePublicationFixture} from './repeated-merge-fixture.mjs';
import {uiText} from '../../dist/ui/i18n.js';
const execute=promisify(execFile), git='/opt/homebrew/bin/git';

function assertPublishedEvidence(view, evidence, value) {
    assert.equal(view.reviewReady,true);
    assert.equal(evidence.workId,view.workId);
    assert.equal(evidence.versions.base,view.baseVersion);
    assert.equal(evidence.versions.candidate,view.candidateVersion);
    assert.equal(evidence.versions.plan,view.planVersion);
    assert.equal(evidence.versions.verification,view.verificationVersion);
    assert.equal(evidence.candidateDigest,view.versions.find(v=>v.id===view.candidateVersion).hash);
    const proof=view.verificationEvidence;
    assert.equal(proof.availability,'available');
    assert.equal(proof.requirements.length,1);
    const [consumer]=proof.requirements;
    assert.equal(consumer.kind,'consumer-cases');
    assert.equal(consumer.witnessAvailability,'recorded');
    assert.deepEqual(consumer.witnessIds,evidence.checkIds);
    assert.deepEqual(consumer.reviewLaunchIds,evidence.reviewLaunchIds);
    assert.equal(evidence.checkIds.length,1);
    assert.equal(evidence.reviewLaunchIds.length,1);
    const check=view.checks.find(c=>c.id===evidence.checkIds[0]);
    assert.equal(check.candidate,view.candidateVersion);
    assert.equal(check.verification,view.verificationVersion);
    assert.equal(check.status,'pass');
    assert.equal(check.data.purpose,'required');
    assert.equal(check.data.caseResults.complete,true);
    assert.deepEqual(check.data.caseResults.mismatches,[]);
    assert.deepEqual(check.data.check.cases.map(c=>[c.kind,c.input.literalUtf8,c.expected.kind,c.expected.value]),[
        ['healthy',String(value),'return',String(value)],['adverse',String(value===3?4:3),'rejection',String(value)]
    ]);
    const reviewer=view.launches.find(l=>l.id===evidence.reviewLaunchIds[0]);
    assert.equal(reviewer.role,'reviewer');
    assert.equal(reviewer.status,'COMPLETE');
    assert.equal(reviewer.data.stage,'fresh-review');
    assert.deepEqual(reviewer.data.inputVersions,evidence.versions);
    assert.notEqual(reviewer.run,check.run);
}

async function inspectFirstMergeInTerminal(controller, root, first) {
    const home=path.join(root,'home'),database=path.join(home,'state/controller.sqlite');
    const panes=['en','ko'].flatMap(locale=>['catalogue','pinned'].map(entry=>{
        const draft=entry==='catalogue' ? '/repo' : '/repo operation '+first.merge.id+' '+first.assignmentWork;
        const pane=controller.createConversation({projectId:'P'}), conversationId=pane.conversationId;
        controller.setConversationLanguage({conversationId,expectedGeneration:pane.generation,
            expectedRevision:controller.getConversationLanguage(conversationId).revision,replyLanguage:locale});
        controller.setDraft({conversationId,expectedRevision:pane.draft.revision,text:draft});
        return {locale,entry,conversationId,draft};
    }));
    const tables=['works','runs','capacity_leases','sources','effect_targets','effect_delegations','effect_operations','effect_receipts','budgets','conversation_inputs'];
    const before=JSON.stringify(tables.map(table=>controller.store.all('SELECT * FROM '+table+' ORDER BY rowid')));
    const expectedInputs=controller.store.one('SELECT count(*) AS count FROM conversation_inputs').count;
    await controller.close();
    const terminals=[];
    const cliEntry=process.env.GITJIG_TEST_CLI_ENTRY??'dist/cli/entry.js';
    const guard=process.env.GITJIG_UI_MODULE_GUARD ? ['--import',process.env.GITJIG_UI_MODULE_GUARD] : [];
    for(const {locale,entry,conversationId,draft} of panes){
        const t=(id,values)=>uiText(locale,id,values), file=path.join(root,'first-merge-review-'+locale+'-'+entry+'.json');
        const fromCatalogue=entry==='catalogue';
        const viewState={assertDraft:draft,expectedSelected:conversationId,expectedInputs};
        const steps=[
            {wait:draft,...viewState,send:'\r'},
            ...(fromCatalogue ? [
                {wait:t('repository.menu.title'),...viewState,send:t('repository.menu.merges')+'\r'},
                {wait:t('merge.record.list'),...viewState,send:first.merge.id+'\r'},
            ] : []),
            {wait:t('merge.record.confirmed',{commit:first.actual}),...viewState,send:t('merge.record.next')+'\r'},
            {wait:t('merge.record.nextGuide').split('\n')[0].slice(0,55),...viewState,send:'\x1b'},
            {wait:t('merge.record.inspect'),...viewState,send:'\r'},
            ...(fromCatalogue ? [
                {wait:t('merge.record.list'),...viewState,send:t('merge.record.back')+'\r'},
                {wait:t('repository.menu.title'),...viewState,send:t('repository.menu.close')+'\r'},
            ] : []),
            {wait:t('pane.input'),...viewState,send:'\x07q'},
        ];
        await fs.writeFile(file,JSON.stringify({command:[process.execPath,...guard,'--import','./tests/ui/readiness-no-execution.mjs',
            cliEntry,'conversation','ui','--home',home,'--conversation',conversationId],
            cwd:process.cwd(),env:{PATH:path.dirname(process.execPath)+':/usr/bin:/bin',HOME:root,TMPDIR:root,
                TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:''},
            steps,columns:140,timeoutSeconds:12,gracefulShutdownSeconds:3,noForceKill:true,database,output:file+'.terminal',expectedInputs}));
        const {stdout}=await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:17000});
        const result=JSON.parse(stdout);
        assert.equal(result.exitCode,0);
        assert.equal(result.stages,steps.length);
        assert.equal(result.terminalRestored,true);
        const output=await fs.readFile(file+'.terminal','utf8');
        assert.ok(output.includes(t('merge.record.nextTitle')));
        assert.ok(output.includes(t('result.project',{id:'"P"'})));
        assert.ok(output.includes(first.actual));
        terminals.push({locale,entry,file,result});
    }
    const db=new DatabaseSync(database,{readOnly:true});
    try { assert.equal(JSON.stringify(tables.map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all())),before); }
    finally { db.close(); }
    return terminals;
}

// Synthetic model/approval decisions; actual SDK, runtime procedures, healthy and
// adverse checks, HTTPS Git and two distinct PR handoffs. Maintainer merge and
// source synchronization occur outside the application.
test('two reviewed hosted cycles preserve colleague branch writes and synchronized base ancestry',{timeout:240000},async t=>{
    for(const name of ['GITJIG_DOCKER_CONFIG_DIRECTORY','GITJIG_RUNTIME_FIXTURE_ROOT']){
        const directory=process.env[name];assert.ok(directory&&path.isAbsolute(directory),'Explicit private '+name+' required');
        assert.equal(await fs.realpath(directory),directory);const stat=await fs.stat(directory);
        assert.ok(stat.isDirectory()&&stat.uid===process.getuid()&&(stat.mode&0o777)===0o700);
    }
    const oldTmp=process.env.TMPDIR,sets=[],f=await subject({normalNative:true,retainSuccess:true,ref:'refs/heads/feature/path',sets,native:{fixtureRoot:process.env.GITJIG_RUNTIME_FIXTURE_ROOT}});
    let c,branchRest,failure,releaseCurrent=()=>{};const receipts={sourceSync:null,cycles:[]};
    try {
        await f.native.command(['update-ref','refs/heads/feature/path',f.native.B]);f.configure();
        const native=await repeatedMergeFixture(t,f.native.receiver,sets);
        branchRest=await cyclePublicationFixture(f.native,sets,'refs/heads/feature/path');
        sets.push(...structuredClone(native.mergeRules));
        const originalPolicy=structuredClone(sets);
        const transport=['-c','http.sslCAInfo='+f.native.ca,'-c','http.extraHeader=Authorization: Basic '+Buffer.from('x-access-token:'+f.native.token).toString('base64')];
        const gitEnv={PATH:'/opt/homebrew/bin:/usr/bin:/bin',HOME:f.native.root,LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_SYSTEM:'/dev/null',GIT_AUTHOR_NAME:'Owned external operator',GIT_AUTHOR_EMAIL:'operator@example.invalid',GIT_COMMITTER_NAME:'Owned external operator',GIT_COMMITTER_EMAIL:'operator@example.invalid'};
        const runGit=async args=>(await execute(git,args,{env:gitEnv,timeout:10000,maxBuffer:1024*1024})).stdout.trim();
        const push=async(sha,ref)=>runGit(['--git-dir='+f.native.receiver,...transport,'push',f.native.origin+'/owner/repo.git',sha+':'+ref]);
        async function register(controller,number,headRef,basis){
            configureOwnedNormalHostedIntegrationFixture(controller,{origin:branchRest.origin,token:f.native.token,https:{origin:f.native.origin,caFile:f.native.ca,execPath:f.native.execPath}});
            configureOwnedContributionFixture(controller,{origin:native.origin,token:'owned-native-merge-only'});configureOwnedMergeFixture(controller,{origin:native.origin,token:'owned-native-merge-only'});
            const branch=await controller.registerHostedIntegrationTarget({...f.registration,ref:'refs/heads/'+headRef,basisCommit:basis,authorizedDeltaPaths:['consumer.cjs','check.cjs']});
            const resource=await controller.trackRepositoryResource({repository:{owner:'owner',repository:'repo',repositoryId:9,repositoryNodeId:'R9'},kind:'pull-request',number});
            const merge=await controller.registerMergeTarget({resourceId:resource.resourceId??resource.id,sourceBranchTargetId:branch.targetId,baseRef:'main'});
            return {branchTarget:branch.targetId,mergeTarget:merge.targetId};
        }
        async function reopen(targets){
            await c?.close();await f.c.close();
            c=await openController({installationHome:path.join(f.native.root,'home'),capacityLimit:2,runtimeProfile:{dockerBinary:'/opt/homebrew/bin/docker',dockerContext:process.env.GITJIG_DOCKER_CONTEXT,dockerConfigDirectory:process.env.GITJIG_DOCKER_CONFIG_DIRECTORY,image:process.env.GITJIG_RUNTIME_IMAGE},effectsProfile:{gitBinary:git},interactionDelegation:{projectIds:['P'],maxAssignments:2},effectDelegations:[{projectId:'P',targetId:targets.branchTarget,operationLimit:1}],mergeDelegations:[{projectId:'P',targetId:targets.mergeTarget,operationLimit:1,notifications:'allow-merge-notifications'}]});
            configureOwnedNormalHostedIntegrationFixture(c,{origin:branchRest.origin,token:f.native.token,https:{origin:f.native.origin,caFile:f.native.ca,execPath:f.native.execPath}});
            configureOwnedMergeFixture(c,{origin:native.origin,token:'owned-native-merge-only'});
        }
        async function cycle(number,value,headRef,basis,targets){
            const release=Promise.withResolvers(),held=Promise.withResolvers();releaseCurrent=()=>release.resolve();let calls=0;
            const parent=c.createConversation(), producer=cycleModel(value,(context,turn)=>{
                calls++;
                const receipt=name=>JSON.parse(context.messages.filter(m=>m.role==='toolResult'&&m.toolName===name).at(-1).content.filter(x=>x.type==='text').map(x=>x.text).join(''));
                if(turn===0)return{tool:{name:'conversation_assign',arguments:{projectId:'P',instructions:'Export'+value+'; keep user local choice local, publish reviewed delta and merge existing PR '+number,operation:'change',resultDependency:true}}};
                if(turn===1)return{tool:{name:'conversation_wait',arguments:{resultHandles:[receipt('conversation_assign').assignmentId]}}};
                if(turn===2)return{tool:{name:'conversation_integrate',arguments:{reviewedAssignmentId:receipt('conversation_assign').assignmentId,targetId:targets.branchTarget}}};
                if(turn===3)return{tool:{name:'conversation_wait',arguments:{resultHandles:[receipt('conversation_integrate').assignmentId]}}};
                if(turn===4){const branch=c.store.one("SELECT * FROM effect_operations WHERE target=? AND phase='CONFIRMED'",targets.branchTarget);assert.ok(branch);return{tool:{name:'conversation_merge',arguments:{reviewedAssignmentId:receipt('conversation_assign').assignmentId,targetId:targets.mergeTarget,branchOperationId:branch.id}}};}
                if(turn===5)return{tool:{name:'conversation_wait',arguments:{resultHandles:[receipt('conversation_merge').assignmentId]}}};
                if(turn===6)return{tool:{name:'effect_inspect',arguments:{operationId:receipt('conversation_merge').operationId}}};
                return{text:'Original cycle '+number+' prepared; exact PR handoff inspected'};
            });
            const original=producer.definition.streamSimple;
            const model={...producer,definition:{...producer.definition,streamSimple(m,context,options){
                const first=context.messages.find(message=>message.role==='user').content.filter(x=>x.type==='text').map(x=>x.text).join('');
                if(!first.startsWith('Perform the assigned ')&&calls===4){const stream=createAssistantMessageEventStream();held.resolve();void(async()=>{await release.promise;const inner=original(m,context,options);for await(const event of inner)stream.push(event);stream.end(await inner.result());})();return stream;}
                return original(m,context,options);
            }}};
            await c.queueConversationInput({conversationId:parent.conversationId,expectedGeneration:0,text:'ROOT cycle '+number+' author export'+value+', publish exact head and merge this distinct PR under captured finite grants',mode:'idle'});
            const started=await c.runConversation({conversationId:parent.conversationId,model});assert.equal(started.status,'waiting');
            let timer;try{await Promise.race([held.promise,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Cycle '+number+' did not reach confirmed-publication barrier')),85000))]);}finally{clearTimeout(timer);}
            const branch=c.store.one("SELECT * FROM effect_operations WHERE target=? AND phase='CONFIRMED'",targets.branchTarget);assert.ok(branch);
            const publication=JSON.parse(branch.data),head=(await f.native.command(['rev-parse','refs/heads/'+headRef])).toString().trim();
            assert.equal(publication.integrationCommit,head);assert.equal((await f.native.command(['rev-parse','refs/heads/main'])).toString().trim(),basis);
            await f.native.command(['merge-base','--is-ancestor',basis,head]);
            const tree=(await f.native.command(['rev-parse',head+'^{tree}'])).toString().trim();assert.equal(publication.tree,tree);
            const colleagueRef='refs/heads/colleague-cycle-'+number;
            await push(basis,colleagueRef);
            release.resolve();const deadline=Date.now()+25000;
            while(!settledRoot(c,parent.conversationId,started.workId,4)){const operations=c.store.all('SELECT * FROM effect_operations WHERE target=?',targets.mergeTarget);if(Date.now()>deadline||operations.some(op=>op.phase==='REFUSED'))throw Error('Cycle '+number+' coordinator did not settle: '+JSON.stringify(operations.map(op=>({id:op.id,phase:op.phase,blocked:JSON.parse(op.data).blocked}))));await new Promise(resolve=>setTimeout(resolve,20));}
            const handoff=c.store.one('SELECT * FROM effect_operations WHERE target=?',targets.mergeTarget);
            assert.equal(handoff.phase,'RESERVED');assert.equal(c.inspectMerge(handoff.id).ownerHandoff.headCommit,head);
            await push(head,colleagueRef);
            assert.equal((await f.native.command(['rev-parse',colleagueRef])).toString().trim(),head);
            const actual=await native.mergeAsMaintainer(number), observed=await c.reconcileMerge(handoff.id);
            assert.equal(observed.phase,'CONFIRMED');assert.equal(observed.transportOutcome,null);assert.equal(observed.mergedCommit,actual);
            const merge=c.store.one('SELECT * FROM effect_operations WHERE id=?',handoff.id);
            assert.equal((await f.native.command(['show','-s','--format=%P',actual])).toString().trim(),basis+' '+head);assert.equal((await f.native.command(['rev-parse',actual+'^{tree}'])).toString().trim(),tree);
            assert.match((await f.native.command(['show',actual+':consumer.cjs'])).toString(),new RegExp('exports='+value));
            assert.equal(c.store.one('SELECT COUNT(*) n FROM budgets WHERE reserved!=0').n,0);assert.equal(c.store.one("SELECT COUNT(*) n FROM capacity_leases WHERE state IN ('QUEUED','ACTIVE','ADMITTED','QUARANTINED')").n,0);
            const assignment=c.store.one("SELECT * FROM conversation_assignments WHERE id=? AND source_conversation=? AND json_extract(data,'$.operation')='change'",
                publication.reviewedAssignmentId,parent.conversationId);
            assert.ok(assignment);
            assertPublishedEvidence(c.inspectChange(assignment.work),publication.evidence,value);
            const checks=c.store.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid',assignment.work);
            const history=(await c.getConversationHistory(parent.conversationId)).sessionManager.getEntries();for(const tool of ['conversation_assign','conversation_integrate','conversation_merge','effect_inspect'])assert.ok(history.some(entry=>entry.type==='message'&&entry.message.role==='toolResult'&&entry.message.toolName===tool));
            const result={number,value,parent:parent.conversationId,workId:started.workId,assignmentWork:assignment.work,targets,basis,head,tree,actual,branch,merge,colleagueRef,checks,roles:c.store.all('SELECT * FROM role_launches WHERE work=?',assignment.work)};
            receipts.cycles.push(result);return result;
        }
        native.addPull(12,'feature/path',3);const firstTargets=await register(f.c,12,'feature/path',f.native.B);await reopen(firstTargets);
        const first=await cycle(12,3,'feature/path',f.native.B,firstTargets);
        await c.ordinaryCore.drain();
        const firstTarget=c.store.one('SELECT * FROM effect_targets WHERE id=?',firstTargets.branchTarget);
        const firstGrant=c.store.one('SELECT * FROM effect_delegations WHERE id=?',first.merge.grant_id);
        receipts.firstMergeTerminal=await inspectFirstMergeInTerminal(c,f.native.root,first);
        c=undefined;
        const before=await fs.readFile(path.join(f.source,'consumer.cjs'),'utf8');
        await runGit(['init','--initial-branch=local-original','--template=',f.source]);
        await runGit(['-C',f.source,'add','consumer.cjs','check.cjs']);await runGit(['-C',f.source,'-c','commit.gpgsign=false','commit','-m','Owned pre-sync local snapshot']);
        await runGit(['-C',f.source,...transport,'fetch','--no-tags',f.native.origin+'/owner/repo.git','refs/heads/main']);
        assert.equal(await runGit(['-C',f.source,'rev-parse','FETCH_HEAD']),first.actual);
        await runGit(['-C',f.source,'checkout','-B','second-cycle','FETCH_HEAD']);
        assert.equal(await runGit(['-C',f.source,'rev-parse','HEAD']),first.actual);
        const synchronized=await fs.readFile(path.join(f.source,'consumer.cjs'),'utf8');assert.match(synchronized,/exports=3/);
        // Reapply only the explicitly preserved local user choice; neither product
        // publication nor merge silently updates or overwrites the original folder.
        await fs.writeFile(path.join(f.source,'consumer.cjs'),synchronized.replace('choice: 10','choice: 11'));
        await push(first.actual,'refs/heads/feature/second');
        assert.equal((await f.native.command(['rev-parse','refs/heads/feature/second'])).toString().trim(),first.actual);
        receipts.sourceSync={operator:'external owned source maintainer',before,receivedMerge:first.actual,gitHead:await runGit(['-C',f.source,'rev-parse','HEAD']),nativeTree:(await f.native.command(['rev-parse',first.actual+'^{tree}'])).toString().trim(),preservedLocalChoice:'11',sourceRoot:f.source,newRef:'refs/heads/feature/second',at:Date.now()};
        native.addPull(13,'feature/second',4);
        await branchRest.close();branchRest=await cyclePublicationFixture(f.native,sets,'refs/heads/feature/second');
        // Startup defaults select new roots; old finite grants are never reset.
        c=await openController({installationHome:path.join(f.native.root,'home'),effectsProfile:{gitBinary:git}});
        const secondTargets=await register(c,13,'feature/second',first.actual);await reopen(secondTargets);
        const second=await cycle(13,4,'feature/second',first.actual,secondTargets);
        assert.notEqual(first.workId,second.workId);
        assert.notEqual(first.assignmentWork,second.assignmentWork);
        assert.notEqual(first.branch.grant_id,second.branch.grant_id);
        assert.notEqual(first.merge.grant_id,second.merge.grant_id);
        const earlier=JSON.parse(first.branch.data).evidence,later=JSON.parse(second.branch.data).evidence;
        for(const key of ['base','candidate','plan','verification','requirements'])assert.notEqual(earlier.versions[key],later.versions[key],key);
        assert.notEqual(earlier.candidateDigest,later.candidateDigest);
        assert.notDeepEqual(earlier.checkIds,later.checkIds);
        assert.notDeepEqual(earlier.reviewLaunchIds,later.reviewLaunchIds);
        for(const original of [first.branch,first.merge])assert.deepEqual(c.store.one('SELECT * FROM effect_operations WHERE id=?',original.id),original);
        assert.deepEqual(c.store.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid',first.assignmentWork),first.checks);
        assert.deepEqual(c.store.all('SELECT * FROM role_launches WHERE work=?',first.assignmentWork),first.roles);
        assert.notEqual(first.head,second.head);assert.notEqual(first.tree,second.tree);assert.notEqual(first.targets.mergeTarget,second.targets.mergeTarget);
        assert.deepEqual(c.store.one('SELECT * FROM effect_targets WHERE id=?',firstTargets.branchTarget),firstTarget);
        assert.deepEqual(c.store.one('SELECT * FROM effect_delegations WHERE id=?',first.merge.grant_id),firstGrant);
        assert.equal(second.basis,first.actual);await f.native.command(['merge-base','--is-ancestor',first.actual,second.head]);
        assert.equal(native.puts(),0);assert.deepEqual(native.outcomes.map(o=>o.number),[12,13]);assert.ok(native.ci.some(o=>o.number===12&&o.exitCode===0)&&native.ci.some(o=>o.number===13&&o.exitCode===0));
        assert.match(await fs.readFile(path.join(f.source,'consumer.cjs'),'utf8'),/choice: 11/);assert.match(await fs.readFile(path.join(f.source,'consumer.cjs'),'utf8'),/exports=3/,'Second publication and merge do not synchronize original source implicitly');
        assert.deepEqual(sets,originalPolicy,'Both handoffs use the same base policy');
        receipts.nativeOutcomes=native.outcomes;receipts.nativeCI=native.ci;receipts.supportLimit='Owned fixture with explicit maintainer merge and source synchronization. No live-host or installed execution claim.';
        await fs.writeFile(process.env.GITJIG_REPEAT_MERGE_OUTCOME_FILE??path.join(f.native.root,'two-cycle-outcome.json'),JSON.stringify(receipts,null,2),{mode:0o600});
        t.diagnostic('Actual two-cycle procedure/native receipts: '+f.native.root);native.pass();f.pass();
    } catch(error) {failure=error;throw error;} finally {
        releaseCurrent();const cleanupErrors=[];
        try {
            for(const close of [()=>c?.close(),()=>branchRest?.close(),()=>f.c.close(),()=>f.rest.close(),()=>f.native.close()]) {
                try {await close();} catch(error) {cleanupErrors.push(error);}
            }
        } finally {if(oldTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=oldTmp;}
        if(cleanupErrors.length){if(failure)t.diagnostic('Cleanup errors retained with primary failure: '+cleanupErrors.map(String).join('; '));else throw new AggregateError(cleanupErrors,'Two-cycle fixture cleanup failed');}
    }
});
