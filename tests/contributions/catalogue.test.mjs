import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openController } from '../../dist/controller/controller.js';
import { configureOwnedContributionFixture } from '../../.qualification/controller-testing.js';
import { Store } from '../../dist/controller/store.js';
import {fixture,repository,resource} from './fixture.mjs';

async function pagedContribution(t, {pages=1, bytes=0, duplicate=false, reported, last}={}) {
 const f=await fixture();
 t.after(()=>f.close());
 f.merged.add(1);
 const paths=[], listener=f.server.listeners('request')[0];
 f.server.removeListener('request',listener);
 f.server.on('request',(req,res)=>{
  const url=new URL(req.url,f.origin),page=Number(url.searchParams.get('page')),facet=url.pathname.split('/').at(-1);
  paths.push(url.pathname);
  if(facet!=='reviews'&&facet!=='check-runs')return listener(req,res);
  const count=facet==='reviews'?pages:4;
  if(page<count){
   url.searchParams.set('page',String(page+1));
   const link='<'+url.href+'>; rel="next"';
   url.searchParams.set('page',String(last));
   res.setHeader('Link',facet==='reviews'&&last&&page===1?link+', <'+url.href+'>; rel="last"':link);
  }
  const index=(page-1)*100;
  const rows=Array.from({length:100},(_,i)=>{
   const id=duplicate&&facet==='reviews'&&page===2&&i===0?1:index+i+1;
   return facet==='reviews'?{id,node_id:'review-'+id,user:{id:8},state:'APPROVED',commit_id:'1'.repeat(40),
    ...(i===0&&bytes?{body:'x'.repeat(bytes)}:{})}
    :{id,name:'check-'+id,head_sha:'1'.repeat(40),status:'completed',conclusion:'success'};
  });
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify(facet==='reviews'?rows:{check_runs:rows,total_count:reported??count*100}));
 });
 return {f,paths};
}

for(const [name,options] of [['request count',{pages:10}],['two MiB aggregate',{pages:4,bytes:650*1024}],['tenth page',{pages:100}]]){
 test('contribution collections leave the final identity rechecks reachable beyond the former '+name,async t=>{
  const {f,paths}=await pagedContribution(t,options);
  const result=await f.c.trackRepositoryResource(resource(1));
  assert.equal(result.observation,'observed');
  assert.deepEqual(result.missing,[]);
  const fact=kind=>result.observations.find(row=>row.facet===kind).data;
  assert.equal(fact('review').value.rows.length,options.pages*100);
  assert.equal(fact('verification').value.checks.length,400);
  assert.equal(fact('review').receipts.length,4+options.pages+4+1);
  assert.deepEqual(paths.slice(-2),['/repos/owner/repo/pulls/1','/repos/owner/repo']);
  const summary=f.c.prepareContributionSummary({resourceId:result.resourceId});
  assert.equal(summary.complete,true);
  assert.match(summary.body,/check-400/);
  const again=await f.c.trackRepositoryResource(resource(1));
  assert.deepEqual(again.missing,[]);
  assert.equal(again.observations.length,result.observations.length);
 });
}

for(const [name,options,missing,expectedPages] of [
 ['page overflow',{pages:101},/review: .*page bound/,100],
 ['collection byte overflow',{pages:10,bytes:925*1024},/review: .*byte/,9],
 ['duplicate across pages',{pages:2,duplicate:true},/review: .*Duplicate/,2],
 ['missing advertised last review page',{pages:2,last:11},/review: .*pagination/,2],
 ['contradictory check count',{reported:401},/verification: .*count/,1],
]){
 test('contribution collection refuses '+name+' without selecting a prefix or losing independent evidence',async t=>{
  const {f,paths}=await pagedContribution(t,options);
  const result=await f.c.trackRepositoryResource(resource(1));
  assert.equal(result.observation,'observed');
  assert.equal(result.missing.length,1);
  assert.match(result.missing[0],missing);
  assert.equal(paths.filter(p=>p.endsWith('/reviews')).length,expectedPages);
  assert.deepEqual(paths.slice(-2),['/repos/owner/repo/pulls/1','/repos/owner/repo']);
  const selected=result.observations.map(o=>o.facet);
  assert.equal(selected.includes('review'),!!options.reported);
  assert.equal(selected.includes('verification'),!options.reported);
  assert.equal(f.c.prepareContributionSummary({resourceId:result.resourceId}).complete,false);
 });
}

test('automatic collection reads history only once when foreground callers join', async t=>{
 const {f,paths}=await pagedContribution(t,{pages:2});
 const {resourceId}=await f.c.trackRepositoryResource(resource(1));
 const core=f.c.contributionsCore,inspect=t.mock.method(core,'inspect');
 const settled=()=>Promise.all(core.activeReads.jobs.values());
 t.mock.timers.enable({apis:['setInterval']});
 const start=paths.length;
 f.c.startContributionRefresh();
 await settled();
 const requests=paths.length-start;
 assert.ok(requests>0);
 assert.equal(inspect.mock.callCount(),0);

 t.mock.timers.tick(60000);
 const stop=new AbortController(),pending=settled();
 const cancelled=f.c.refreshContributions({resourceIds:[resourceId],signal:stop.signal});
 stop.abort();
 await assert.rejects(cancelled,{message:'GitHub read cancelled'});
 await pending;
 assert.equal(inspect.mock.callCount(),0);

 const before=paths.length;
 t.mock.timers.tick(60000);
 const [[joined],tracked]=await Promise.all([
  f.c.refreshContributions({resourceIds:[resourceId]}), f.c.trackRepositoryResource(resource(1))
 ]);
 assert.equal(joined.state,'observed');
 assert.equal(paths.length-before,requests);
 assert.equal(inspect.mock.callCount(),1);
 assert.deepEqual(joined.view,f.c.inspectContributions({resourceId}));
 assert.deepEqual(tracked,{observation:'observed',...joined.view});
});

test('automatic collection keeps the startup reader after a different credential refreshes one resource', {timeout:15000}, async t=>{
 const f=await fixture();
 t.after(()=>f.close());
 const resourceIds=[];
 for (const number of [1,2]) resourceIds.push((await f.c.trackRepositoryResource(resource(number))).resourceId);
 t.mock.timers.enable({apis:['setInterval']});
 const automaticReads=before=>{
  const reads=f.requests.slice(before);
  for (const n of [1,2]) assert.ok(reads.some(read=>read.path.endsWith('/pulls/'+n)));
  assert.deepEqual([...new Set(reads.map(read=>read.authorization))],['Bearer fixture-only']);
 };
 const startup=f.calls;
 f.c.startContributionRefresh();
 const joined=await f.c.refreshContributions({resourceIds});
 assert.deepEqual(joined.map(result=>result.state),['observed','observed']);
 automaticReads(startup);
 configureOwnedContributionFixture(f.c,{origin:f.origin,token:'one-resource'});
 const before=f.calls,entered=Promise.withResolvers(),gate=Promise.withResolvers();
 f.onReview(entered.resolve);
 f.setWait(gate.promise);
 const manual=f.c.refreshContributions({resourceIds:[resourceIds[0]]});
 try {
  await entered.promise;
  t.mock.timers.tick(60000);
 } finally {
  gate.resolve();
 }
 const [result]=await manual;
 assert.equal(result.state,'observed');
 const reads=f.requests.slice(before);
 assert.ok(reads.some(read=>read.path.endsWith('/pulls/1')));
 assert.ok(!reads.some(read=>read.path.includes('/pulls/2')));
 assert.deepEqual([...new Set(reads.map(read=>read.authorization))],['Bearer one-resource']);
 const next=f.calls,both=Promise.withResolvers(),release=Promise.withResolvers();
 let count=0;
 f.onReview(()=>{if(++count===2)both.resolve();});
 f.setWait(release.promise);
 t.mock.timers.tick(60000);
 try {
  await both.promise;
  automaticReads(next);
  const calls=f.calls;
  await assert.rejects(f.c.refreshContributions({resourceIds:[resourceIds[0]]}),/reader busy/);
  await assert.rejects(f.c.trackRepositoryResource(resource(2)),/reader busy/);
  await assert.rejects(f.c.trackRepositoryResource({repository,kind:'issue',number:8}),/reader busy/);
  assert.equal(f.calls,calls);
 } finally {
  release.resolve();
 }
});

for(const [budget,options,requests] of [['request',{pages:10},16],['byte',{pages:4,bytes:650*1024},6]]){
 test('automatic contribution '+budget+' cap stays small and a later explicit refresh reaches the same PR',async t=>{
  const {f,paths}=await pagedContribution(t,options);
  const current=await f.c.trackRepositoryResource(resource(1)),resourceIds=[current.resourceId];
  assert.deepEqual(current.missing,[]);
  const before=paths.length;
  f.c.startContributionRefresh();
  const [joined]=await f.c.refreshContributions({resourceIds});
  assert.equal(joined.state,'unavailable');
  assert.match(joined.reason,new RegExp('observation '+budget+' budget exhausted'));
  assert.equal(paths.length-before,requests);
  assert.deepEqual(f.c.inspectContributions({resourceId:current.resourceId}).observations,current.observations);
  const [again]=await f.c.refreshContributions({resourceIds});
  assert.equal(again.state,'observed');
  assert.equal(again.view.nativeId,current.nativeId);
  assert.deepEqual(again.view.missing,[]);
  assert.deepEqual(again.view.observations,current.observations);
 });
}

test('tracking an existing resource preserves prior evidence across cancellation, partial and unavailable reads',async t=>{
 const f=await fixture();
 t.after(()=>f.close());
 const first=await f.c.trackRepositoryResource(resource(1)),before=f.calls;
 const id=first.resourceId,prior=f.c.inspectContributions({resourceId:id});
 const cancelled=new AbortController();
 cancelled.abort(Error('Private owner reason'));
 await assert.rejects(f.c.trackRepositoryResource(resource(1),cancelled.signal),{message:'GitHub read cancelled'});
 assert.equal(f.calls,before);
 assert.deepEqual(f.c.inspectContributions({resourceId:id}),prior);
 assert.equal(first.observation,'observed');
 f.setBad(true);
 const partial=await f.c.trackRepositoryResource(resource(1));
 assert.equal(partial.observation,'observed');
 assert.equal(partial.resourceId,id);
 assert.match(partial.missing.join(' '),/verification: .*503/);
 f.replace();
 const failed=await f.c.trackRepositoryResource(resource(1));
 assert.equal(failed.observation,'unavailable');
 assert.equal(failed.resourceId,id);
 assert.equal(failed.nativeId,first.nativeId);
 assert.match(failed.missing.join(' '),/native resource replaced/);
 assert.equal(f.c.listTrackedResources().resources.length,1);
});

test('cancelling a queued contribution read before dispatch leaves the retained attempt unchanged',async t=>{
 const f=await fixture();
 t.after(()=>f.close());
 const {resourceId}=await f.c.trackRepositoryResource(resource(1));
 const before=f.calls,prior=f.c.inspectContributions({resourceId});
 const data=()=>{const db=new DatabaseSync(path.join(f.root,'home/state/controller.sqlite'),{readOnly:true});
  try{return db.prepare('SELECT data FROM tracked_resources WHERE id=?').get(resourceId).data;}finally{db.close();}};
 const saved=data();
 for(const start of [
  input=>f.c.trackRepositoryResource(resource(1),input.signal),
  input=>f.c.refreshContributions(input)
 ]){
  const cancelled=new AbortController(),input={resourceIds:[resourceId],signal:cancelled.signal};
  const pending=start(input);
  input.signal=new AbortController().signal;
  cancelled.abort(Error('Private owner reason'));
  await assert.rejects(pending,{message:'GitHub read cancelled'});
  assert.equal(f.calls,before);
  assert.deepEqual(f.c.inspectContributions({resourceId}),prior);
  assert.equal(data(),saved);
 }
});

test('a contribution deadline interrupts the actual review read without tracking a partial identity', {timeout:5000}, async t=>{
 const f=await fixture();
 t.after(()=>f.close());
 const deadline=new AbortController(),closed=Promise.withResolvers();
 f.server.prependListener('request',(req,res)=>{
  if(req.url.includes('/reviews'))res.once('close',closed.resolve);
 });
 const held=Promise.withResolvers();
 f.setWait(held.promise);
 f.onReview(()=>deadline.abort(new DOMException('Private detail','TimeoutError')));
 const timer=t.mock.method(AbortSignal,'timeout',()=>deadline.signal);
 const requests=t.mock.method(globalThis,'setTimeout');
 try{
  await assert.rejects(f.c.trackRepositoryResource(resource(1)),{message:'GitHub read deadline exceeded'});
  await closed.promise;
  assert.deepEqual(timer.mock.calls.map(call=>call.arguments[0]),[Number(process.env.GITJIG_HOSTED_OPERATION_MS??3_600_000)]);
  assert.ok(requests.mock.calls.some(call=>call.arguments[1]===120000));
  assert.equal(f.calls,3);
  assert.deepEqual(f.c.listTrackedResources().resources,[]);
 }finally{held.resolve();}
});

test('cancelled observers cannot inherit or stop another caller’s active tracking', {timeout:5000}, async t=>{
 const f=await fixture(),entered=Promise.withResolvers(),held=Promise.withResolvers();
 t.after(()=>f.close());
 f.onReview(entered.resolve);
 f.setWait(held.promise);
 const owner=f.c.trackRepositoryResource(resource(1));
 try{
  await entered.promise;
  const early=new AbortController(),late=new AbortController();
  early.abort(Error('Private owner reason'));
  const join=signal=>assert.rejects(async()=>f.c.trackRepositoryResource(resource(1),signal),{message:'GitHub read cancelled'});
  const a=join(early.signal),b=join(late.signal);
  late.abort(Error('Another private reason'));
  const settled=await Promise.race([Promise.all([a,b]).then(()=>true),new Promise(resolve=>setImmediate(resolve,false))]);
  assert.equal(settled,true,'joining callers must stop waiting while the original request is held');
  assert.equal(f.c.listTrackedResources().resources.length,0);
  held.resolve();
  const result=await owner;
  assert.deepEqual(result.missing,[]);
  assert.equal(f.c.listTrackedResources().resources.length,1);
  assert.equal(f.calls,7);
 }finally{held.resolve();await owner;}
});

test('parent routing has one deadline across both identity checks and keeps the original revision', {timeout:5000}, async t=>{
 const f=await fixture();
 t.after(()=>f.close());
 const child=await f.c.trackRepositoryResource(resource(1));
 const parent=await f.c.trackRepositoryResource({repository,kind:'issue',number:8});
 const expire=new AbortController(),timeout=AbortSignal.timeout.bind(AbortSignal);
 let first;
 t.mock.method(AbortSignal,'timeout',ms=>{
  if(first!==undefined)return timeout(ms);
  first=ms;return expire.signal;
 });
 f.server.prependListener('request',req=>{
  if(req.url.endsWith('/issues/8'))expire.abort(Error('Private native reason'));
 });
 await assert.rejects(f.c.setResourceSummaryParent({childId:child.resourceId,parentId:parent.resourceId,expectedRevision:0}),
  {message:'GitHub read deadline exceeded'});
 assert.equal(first,Number(process.env.GITJIG_HOSTED_OPERATION_MS??3_600_000));
 assert.equal(f.c.inspectContributions({resourceId:child.resourceId}).parent,null);
 assert.ok(f.requests.every(r=>r.method==='GET'));
});

test('automatic contribution refresh remains bounded and attributes its timeout to the original resource', {timeout:5000}, async t=>{
 const f=await fixture();
 t.after(()=>f.close());
 const current=await f.c.trackRepositoryResource(resource(1));
 const round=new AbortController(),entered=Promise.withResolvers(),held=Promise.withResolvers();
 const timeout=AbortSignal.timeout.bind(AbortSignal);
 const timers=t.mock.method(AbortSignal,'timeout',ms=>ms===15000?round.signal:timeout(ms));
 f.onReview(entered.resolve);
 f.setWait(held.promise);
 try{
  f.c.startContributionRefresh();
  await entered.promise;
  const observer=f.c.refreshContributions({resourceIds:[current.resourceId]});
  round.abort(Error('Private timeout detail'));
  const [outcome]=await observer;
  assert.equal(outcome.resourceId,current.resourceId);
  assert.equal(outcome.state,'unavailable');
  assert.equal(outcome.reason,'Error: GitHub read deadline exceeded');
  assert.deepEqual(f.c.inspectContributions({resourceId:current.resourceId}).missing,
   ['bundle: Error: GitHub read deadline exceeded']);
  const selected=timers.mock.calls.map(call=>call.arguments[0]);
  assert.ok(selected.includes(15000));
  assert.ok(selected.includes(Number(process.env.GITJIG_HOSTED_OPERATION_MS??3_600_000)));
 }finally{held.resolve();}
});
test('SDK-free public Controller observes human merge, no closing issue/W, duplicates and 503 enrichment',{timeout:5000},async()=>{const f=await fixture();try{
 const p=await f.c.trackRepositoryResource(resource(1));assert.equal(p.merged,false);await assert.rejects(async()=>f.c.trackRepositoryResource({...resource(1),repository:{...repository,owner:'other'}}),/canonical request differs/);assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).contributionCount,0);
 f.merged.add(1);f.setBad(true);await f.c.refreshContributions({resourceIds:[p.resourceId]});let s=f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(s.contributionCount,1);assert.equal(s.complete,false);assert.match(s.body,/human/);assert.match(s.body,/historical permission/);assert.match(s.body,/Preserve meaning 1/);
 f.setBad(false);await f.c.refreshContributions({resourceIds:[p.resourceId]});const enriched=f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(enriched.complete,true);assert.ok(enriched.revision>s.revision);assert.match(enriched.body,/actual fixture CI/);
 await f.c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).revisionId,enriched.revisionId);
 const db=new DatabaseSync(path.join(f.root,'home/state/controller.sqlite'));assert.equal(db.prepare('SELECT COUNT(*) n FROM works').get().n,0);assert.equal(db.prepare("SELECT COUNT(*) n FROM sources WHERE json_extract(origin,'$.kind')='owner-resource-track'").get().n,1);assert.ok(f.c.inspectContributions({resourceId:p.resourceId}).registrationSourceId);db.close();
 }finally{await f.close();}});
test('concurrent native producers union into requested D boundary, duplicate coalescing retains both and not umbrella',{timeout:5000},async()=>{const f=await fixture();try{
 const a=await f.c.trackRepositoryResource(resource(1)),b=await f.c.trackRepositoryResource(resource(2));const d=await f.c.trackRepositoryResource({repository,kind:'issue',number:8}),u=await f.c.trackRepositoryResource({repository,kind:'issue',number:9});
 await f.c.setResourceSummaryParent({childId:a.resourceId,parentId:d.resourceId,expectedRevision:0});await f.c.setResourceSummaryParent({childId:b.resourceId,parentId:d.resourceId,expectedRevision:0});await f.c.setResourceSummaryParent({childId:d.resourceId,parentId:u.resourceId,expectedRevision:0});
 f.merged.add(1);f.merged.add(2);let release;f.setWait(new Promise(r=>release=r));const x=f.c.refreshContributions({resourceIds:[a.resourceId,b.resourceId]});const y=f.c.refreshContributions({resourceIds:[a.resourceId]});release();await Promise.all([x,y]);f.setWait(null);
 const s=f.c.prepareContributionSummary({resourceId:d.resourceId});assert.equal(s.contributionCount,2);assert.equal(s.target.number,8);assert.match(s.body,/Human change1/);assert.match(s.body,/Human change2/);assert.equal(s.complete,true);assert.equal(f.c.prepareContributionSummary({resourceId:d.resourceId}).revisionId,s.revisionId);
 await assert.rejects(()=>f.c.setResourceSummaryParent({childId:u.resourceId,parentId:a.resourceId,expectedRevision:0}),/cycle/);await f.c.setResourceSummaryParent({childId:d.resourceId,parentId:null,expectedRevision:1});assert.equal(f.c.prepareContributionSummary({resourceId:d.resourceId}).revisionId,s.revisionId);
 }finally{await f.close();}});
test('schema6 migration creates current catalogues while preserving protection; missing retained catalogue refuses',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'contribution-schema-')),file=path.join(root,'ledger');
 try{
  let store=new Store(file);store.run('INSERT INTO projects VALUES(?,?,?,?)','P','/owned','{}',JSON.stringify({version:1,revision:1,protectedPaths:['criteria']}));
  const catalogue=['tracked_resources','resource_links','contribution_observations','summary_revisions','summary_members'],goals=['goals','goal_attempts','goal_events','goal_reviews'];
  // Model an actual schema6 database without the later contribution and goal tables.
  for(const table of ['source_branch_previews','summary_members','summary_revisions','resource_links','contribution_observations','tracked_resources','goal_reviews','goal_events','goal_attempts','goals'])store.db.exec('DROP TABLE '+table);
  store.db.exec('PRAGMA user_version=6');store.close();
  store=new Store(file);assert.equal(store.db.prepare('PRAGMA user_version').get().user_version,9);assert.match(store.one('SELECT execution_policy FROM projects').execution_policy,/criteria/);
  for(const table of [...catalogue,...goals]){assert.ok(store.one("SELECT name FROM sqlite_master WHERE type='table' AND name=?",table));assert.equal(store.one('SELECT COUNT(*) AS n FROM '+table).n,0);}
  assert.equal(store.db.prepare('PRAGMA foreign_key_check').all().length,0);store.close();
  const db=new DatabaseSync(file);db.exec('DROP TABLE summary_members');db.close();
  for(const version of [7,8]){
   const marker=new DatabaseSync(file);marker.exec('PRAGMA user_version='+version);marker.close();assert.throws(()=>new Store(file),/catalogue missing/);
   const check=new DatabaseSync(file);try{assert.equal(check.prepare("SELECT name FROM sqlite_master WHERE name='summary_members'").get(),undefined);assert.equal(check.prepare('PRAGMA user_version').get().user_version,version);}finally{check.close();}
  }
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('close aborts and joins actual stalled native refresh; retained merge survives restart and endpoint replacement stays unavailable',{timeout:5000},async()=>{const f=await fixture();let release;try{
 f.merged.add(1);const p=await f.c.trackRepositoryResource(resource(1));const before=f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(before.complete,true);
 let entered;const barrier=new Promise(r=>entered=r);f.onReview(entered);f.setWait(new Promise(r=>release=r));const refreshing=f.c.refreshContributions({resourceIds:[p.resourceId]});const settled=Promise.allSettled([refreshing]);await barrier;await f.c.close();assert.equal((await settled)[0].status,'rejected');release();f.setWait(null);f.onReview(null);
 const c=await openController({installationHome:path.join(f.root,'home')});try{const retained=c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(retained.revisionId,before.revisionId);configureOwnedContributionFixture(c,{origin:f.origin,token:'fixture-reopened'});f.replace();const unavailable=await c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(unavailable[0].state,'unavailable');const after=c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(after.complete,false);assert.equal(after.contributionCount,1);assert.match(after.body,/Human change1/);assert.ok(c.inspectContributions({resourceId:p.resourceId}).observations.length>=4);}finally{await c.close();}
 }finally{release?.();await f.close();}});
test('known merge cannot be retracted by stale open; malformed sibling is missing while genuine failure is observed',{timeout:5000},async()=>{const f=await fixture();try{
 f.merged.add(1);const p=await f.c.trackRepositoryResource(resource(1));const before=f.c.prepareContributionSummary({resourceId:p.resourceId});f.staleOpen(1);const stale=await f.c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(stale[0].state,'unavailable');assert.equal(f.c.inspectContributions({resourceId:p.resourceId}).merged,true);assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).contributionCount,1);
 f.merged.add(1);f.setBadEnum(true);await f.c.refreshContributions({resourceIds:[p.resourceId]});let s=f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(s.complete,false);assert.match(s.missing.join(),/verification/);f.setBadEnum(false);f.setConclusion('failure');await f.c.refreshContributions({resourceIds:[p.resourceId]});s=f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(s.complete,true);assert.match(s.body,/failure/);assert.ok(f.c.inspectContributions({resourceId:p.resourceId}).observations.length>=before.contributionCount*4);
 }finally{await f.close();}});
test('limit is enforced inside commit for two concurrent native tracks at15; owner link source history survives reparent',{timeout:5000},async()=>{const f=await fixture();try{
 const ids=[];for(let n=1;n<=15;n++)ids.push((await f.c.trackRepositoryResource({repository,kind:'issue',number:n})).resourceId);
 const outcomes=await Promise.allSettled([16,17].map(number=>f.c.trackRepositoryResource({repository,kind:'issue',number})));assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal(outcomes.filter(r=>r.status==='rejected').length,1);
 const full=f.calls;
 await assert.rejects(f.c.trackRepositoryResource(resource(1)),/up to 16 resources/);
 assert.equal(f.calls,full,'a full registry refuses a new PR before its first read');
 const refreshed=await f.c.trackRepositoryResource({repository,kind:'issue',number:1});
 assert.equal(refreshed.resourceId,ids[0]);
 assert.equal(refreshed.observation,'observed');
 assert.ok(f.calls>full);
 const first=await f.c.setResourceSummaryParent({childId:ids[0],parentId:ids[1],expectedRevision:0});const second=await f.c.setResourceSummaryParent({childId:ids[0],parentId:ids[2],expectedRevision:first.revision});assert.equal(second.revision,2);
 const db=new DatabaseSync(path.join(f.root,'home/state/controller.sqlite'));assert.equal(db.prepare('SELECT COUNT(*) n FROM tracked_resources').get().n,16);const history=db.prepare("SELECT raw FROM sources WHERE json_extract(origin,'$.kind')='owner-resource-parent' ORDER BY rowid").all().map(r=>JSON.parse(r.raw));assert.equal(history.length,2);assert.equal(history[1].oldParentId,ids[1]);assert.equal(history[1].newParentId,ids[2]);assert.ok(history[1].predecessorSource);db.close();
 }finally{await f.close();}});
test('native host startup refresh is immediate, next timer coalesces and close joins; metadata never starts network',{timeout:5000},async t=>{const f=await fixture();let release;try{
 const p=await f.c.trackRepositoryResource(resource(1));const prior=f.calls;f.c.inspectContributions({resourceId:p.resourceId});f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(f.calls,prior);
 t.mock.timers.enable({apis:['setInterval']});let entered;const actualRead=new Promise(r=>entered=r);f.onReview(entered);f.setWait(new Promise(r=>release=r));f.c.startContributionRefresh();await actualRead;const atBarrier=f.calls;t.mock.timers.tick(60000);assert.equal(f.calls,atBarrier);await f.c.close();release();assert.equal(f.calls,atBarrier);t.mock.timers.reset();
 }finally{release?.();t.mock.timers.reset();await f.close();}});
test('configured host startup and timer with zero tracked resources perform zero HTTP',{timeout:3000},async t=>{const f=await fixture();try{t.mock.timers.enable({apis:['setInterval']});f.c.startContributionRefresh();await new Promise(setImmediate);assert.equal(f.calls,0);t.mock.timers.tick(60000);await new Promise(setImmediate);assert.equal(f.calls,0);await f.c.close();}finally{t.mock.timers.reset();await f.close();}});
test('native intent version guards late/equal conflict, accepts strictly newer and identical duplicate; missing metadata incomplete',{timeout:5000},async()=>{const f=await fixture();let version='2026-10-17T00:00:00Z',body='newest owner requirement';const listener=f.server.listeners('request')[0];f.server.removeListener('request',listener);f.server.on('request',(req,res)=>{const end=res.end.bind(res);res.end=(raw,...args)=>{if(req.url==='/repos/owner/repo/pulls/1'){const v=JSON.parse(raw);v.updated_at=version;v.body=body;raw=JSON.stringify(v);}return end(raw,...args);};listener(req,res);});try{f.merged.add(1);const p=await f.c.trackRepositoryResource(resource(1));let s=f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(s.complete,true);
 version='2026-10-16T00:00:00Z';body='obsolete earlier intent';await f.c.refreshContributions({resourceIds:[p.resourceId]});s=f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(s.complete,false);assert.match(s.body,/newest owner requirement/);assert.doesNotMatch(s.body,/obsolete earlier intent/);assert.ok(f.c.inspectContributions({resourceId:p.resourceId}).observations.some(o=>JSON.stringify(o.data).includes(body)));
 version='2026-10-17T00:00:00Z';body='equal version conflicting intent';await f.c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).complete,false);
 version='2026-10-18T00:00:00Z';body='strictly newer actual intent';await f.c.refreshContributions({resourceIds:[p.resourceId]});s=f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(s.complete,true);assert.match(s.body,/strictly newer actual intent/);await f.c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).revisionId,s.revisionId);
 version=null;await f.c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).complete,false);version='2026-02-31T00:00:00Z';await f.c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).complete,false);
 }finally{await f.close();}});
test('same native check ID may complete with native lifecycle timestamps; terminal rewrite/review rewrite remains unordered; new IDs useful',{timeout:5000},async()=>{const f=await fixture();let phase='queued',review='APPROVED';const listener=f.server.listeners('request')[0];f.server.removeListener('request',listener);f.server.on('request',(req,res)=>{const end=res.end.bind(res);res.end=(raw,...args)=>{if(req.url.includes('/check-runs')){const v=JSON.parse(raw);v.check_runs[0].status=phase==='queued'?'queued':'completed';v.check_runs[0].conclusion=phase==='queued'?null:phase==='rewrite'?'failure':'success';v.check_runs[0].started_at=phase==='queued'?null:'2026-10-17T00:20:00Z';v.check_runs[0].completed_at=phase==='queued'?null:'2026-10-17T00:25:00Z';raw=JSON.stringify(v);}if(req.url.includes('/reviews')){const v=JSON.parse(raw);if(review==='NEW'){v.push({...v[0],id:999,node_id:'REVNEW',state:'COMMENTED'});}else v[0].state=review;raw=JSON.stringify(v);}return end(raw,...args);};listener(req,res);});try{f.merged.add(1);const p=await f.c.trackRepositoryResource(resource(1));assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).complete,true);phase='completed';await f.c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).complete,true);phase='rewrite';await f.c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).complete,false);phase='completed';review='DISMISSED';await f.c.refreshContributions({resourceIds:[p.resourceId]});assert.equal(f.c.prepareContributionSummary({resourceId:p.resourceId}).complete,false);assert.match(f.c.prepareContributionSummary({resourceId:p.resourceId}).missing.join(),/same native producer/);review='NEW';await f.c.refreshContributions({resourceIds:[p.resourceId]});const fresh=f.c.prepareContributionSummary({resourceId:p.resourceId});assert.equal(fresh.complete,true);assert.match(fresh.body,/REVNEW/);
 }finally{await f.close();}});
