import {uiText} from '../../dist/ui/i18n.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {prepareSourceSave,inspectSourceSave} from '../../dist/ui/source-save.js';

// Actual owner UI consumer and Controller/Native; scripted choices, not a PTY.
export async function qualifySourceSaveUi({c,root,workId,git,setup,source,head,index,sourceBytes,status,locale,lost}) {
 const before=c.store.one('SELECT * FROM works WHERE id=?',workId),evidence=await c.changeCore.currentEvidence(workId),shown=[],notices=[],choices=[];
 let sends=0,checked=false;
 const execute=c.sourceActions.executeDispatch.bind(c.sourceActions);
 c.sourceActions.executeDispatch=(dispatch,client,signal)=>execute(dispatch,{
  prepareSourceBranchCreate:client.prepareSourceBranchCreate.bind(client),preparedSourceReference:client.preparedSourceReference.bind(client),
  async spawnPreparedSourceBranchCreate(handle){sends++;const result=await client.spawnPreparedSourceBranchCreate(handle);if(lost&&result.handoff==='started')throw Error('CONTROLLED_OWNER_UI_LOST_REPLY');return result;},
  reconcileSourceBranchCreate:client.reconcileSourceBranchCreate.bind(client),
 },signal);
 const progress=[];
 const host={locale,signal:new AbortController().signal,guard(){},notice(message){notices.push(message);},
  async progress(title,run){progress.push(title);return run(this.signal);},
  input:async(_title,value)=>value||'owner-ui-'+locale,
  show:async(title,text,primary)=>{assert.ok(text.length<65536);shown.push({title,text});await primary?.run();},choose:async()=>assert.fail('Stable action values required'),
  async chooseItems(title,items){choices.push({title,items});assert.equal(items[0].value,'back');
   if(items.some(i=>i.value==='prepare'))return'prepare';
   if(items.some(i=>i.value==='whole')){assert.ok(!items.some(i=>i.value==='save'));return'whole';}
   if(items.some(i=>i.value==='next'))return'next';
   if(items.some(i=>i.value==='save')){assert.ok(shown.some(s=>s.text.endsWith('\n\nmodule.exports=3;\n')));return'save';}
   if(title===uiText(locale,'save.checkScope')&&items.some(i=>i.value==='read')){checked=true;return'read';}
   if(items.some(i=>i.value==='details')){assert.ok(!items.some(i=>i.value==='send'));return checked?'back':'read';}
   if(items.some(i=>i.value==='read')){checked=true;return'read';}
   assert.fail('Unknown owner UI state '+title);
  }};
 // Explicit existing suggestion only; no PATH discovery or profile mutation.
 assert.equal(c.sourceSnapshotProfileSuggestion().gitBinary,git);
 const admitted=await prepareSourceSave(host,c,workId);
 assert.equal(admitted.kind,'admitted');
 let outcome=admitted.original;
 if(lost){
  assert.equal(outcome.recordedPhase,'UNKNOWN');
  assert.match(outcome.nativeAttempt.settlement.reason,/CONTROLLED_OWNER_UI_LOST_REPLY/);
  const page=c.listSourceSnapshotOperations({limit:25});
  assert.equal(page.operations.length,1);
  const original=page.operations[0];
  assert.equal(original.operationId,outcome.operationId);
  assert.equal(original.recordedPhase,'UNKNOWN');
  assert.equal(sends,1);
  outcome=await inspectSourceSave(host,c,original.operationId);
  assert.equal(checked,true);
  assert.equal(outcome.operationId,original.operationId);
 }
 assert.equal(outcome.state,'RETAINED');assert.equal(outcome.recordedPhase,'CONFIRMED');assert.equal(sends,1);
 assert.equal((await setup(['rev-parse','refs/heads/owner-ui-'+locale])).stdout.trim(),outcome.binding.projectedCommit);
 assert.deepEqual(c.store.one('SELECT * FROM works WHERE id=?',workId),before);assert.deepEqual(await c.changeCore.currentEvidence(workId),evidence);
 const spend=c.store.one("SELECT lim,consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",workId);assert.deepEqual({...spend},{lim:lost?10:9,consumed:lost?10:9,reserved:0});
 assert.equal((await setup(['rev-parse','HEAD'])).stdout,head);assert.deepEqual(await fs.readFile(path.join(source,'.git/index')),index);assert.deepEqual(await fs.readFile(path.join(source,'consumer.cjs')),sourceBytes);assert.equal((await setup(['--no-optional-locks','status','--porcelain=v1'])).stdout,status);
 assert.ok(progress.some(n=>n.includes(locale==='ko'?'미리보기 준비 중':'Preparing the save preview')));assert.ok(progress.some(n=>n.includes(locale==='ko'?'스냅샷 저장 중':'Saving the reviewed snapshot')));
 if(lost)assert.ok(progress.some(n=>n.includes(locale==='ko'?'저장 결과 확인 중':'Checking the original save result')));
 if(!lost){
  const branch='owner-ui-'+locale, saved=outcome.binding.projectedCommit;
  const clone=path.join(root,'follow-up');
  const ledger=()=>c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',workId);
  const spent=ledger();
  async function compare(projectId,folder,expected) {
   const actions=['followUp','back'], views=[];
   const retained=await inspectSourceSave({...host,conversationProject:projectId,
    async chooseItems(_title,items){const next=actions.shift();assert.ok(items.some(i=>i.value===next));return next;},
    async input(title,_value,description){
     assert.equal(title,uiText(locale,'local.gitInput'));assert.ok(description.includes(folder));return git;
    },
    async show(title,text,primary){views.push({title,text});await primary?.run();},
   },c,outcome.operationId);
   assert.deepEqual(retained,outcome);
   assert.deepEqual(ledger(),spent);
   assert.equal(sends,1);
   assert.equal(views.length,2);
   const result=views.at(-1);
   assert.equal(result.title,uiText(locale,'save.compare'));
   assert.ok(result.text.startsWith(uiText(locale,expected)),result.text);
   for(const value of [saved,source,folder,uiText(locale,'save.compareScope')])assert.ok(result.text.includes(value),value);
   return result.text;
  }
  assert.ok((await compare('P',source,'save.compareDifferent')).includes(head.trim()));
  await setup(['clone','--local','--no-hardlinks','--branch',branch,source,clone]);
  await c.registerProject({id:'follow-up',sourceRoot:clone});
  assert.ok((await compare('follow-up',clone,'save.compareSame')).includes(uiText(locale,'localGit.noChanges')));
  await fs.writeFile(path.join(clone,'new-local.txt'),'keep this draft');
  const next=(await setup(['commit-tree',saved+'^{tree}','-p',saved,'-m','Another contributor advances the saved branch'])).stdout.trim();
  await setup(['update-ref','refs/heads/'+branch,next,saved]);
  const dirty=await compare('follow-up',clone,'save.compareSame');
  assert.ok(dirty.includes('new-local.txt'));
  assert.ok(!dirty.includes(next));
  assert.equal((await setup(['rev-parse','refs/heads/'+branch])).stdout.trim(),next);
  assert.equal(await fs.readFile(path.join(clone,'new-local.txt'),'utf8'),'keep this draft');
 }
 await fs.writeFile(path.join(root,'source-owner-ui-result.json'),JSON.stringify({scope:'Actual owner UI module with scripted choices, normal procedure and Native; no terminal/installed claim',locale,lost,workId,before,spend,outcome,sends,shown,notices,progress,choices},null,2));
}
