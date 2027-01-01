import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fixture,resource} from '../contributions/fixture.mjs';
import {configureOwnedContributionFixture} from '../../.qualification/controller-testing.js';
import {repositoryCommands} from '../../dist/ui/repository-commands.js';
const target={host:'github.com',owner:'owner',repository:'repo',repositoryId:9,repositoryNodeId:'R9',actorUserId:7,visibility:'public'};
const producerTables=['works','runs','budgets','results','role_launches','effect_operations','effect_receipts'];
const producers=c=>JSON.stringify(producerTables.map(name=>[name,c.store.all('SELECT * FROM '+name+' ORDER BY rowid')]));
async function world(t){const f=await fixture();t.after(()=>f.close());f.source=f.c.createConversation().conversationId;f.c.setDraft({conversationId:f.source,expectedRevision:0,text:'KEEP 한국어'});f.file=path.join(f.root,'credential');await fs.writeFile(f.file,'{"token":"fixture-only"}',{mode:0o600});f.target=f.c.registerRepositoryConfigurationTarget({target});f.configurations=0;f.c.configureContributionReader=options=>{f.configurations++;return configureOwnedContributionFixture(f.c,{...options,origin:f.origin});};return f;}
function command(f,choices,inputs=[],extra={}){const shown=[],notices=[],ui=repositoryCommands({controller:f.c,isCurrent:()=>true,choose:async(title,rows)=>{const pick=choices.shift();if(typeof pick==='function')return pick(title,rows);if(pick===undefined)return;const actual=rows.find(row=>row.startsWith(pick));assert.ok(actual,'Missing '+pick+' in '+JSON.stringify(rows));return actual;},input:async(title,value)=>{const next=inputs.shift();return typeof next==='function'?next(title,value):next;},show:async(title,text)=>shown.push({title,text}),notice:text=>notices.push(text),...extra});return {ui,shown,notices,run:()=>ui.commands[0].run('',f.source)};}
const trackChoices=['Registered targets','owner/repo · github','Track existing','pull-request','Back','Back','Close'];
for(const locale of ['en','ko'])test('repeated tracking shows incomplete or unavailable reads under the original identity in '+locale,async t=>{
 const f=await world(t),before=producers(f.c),original=await f.c.trackRepositoryResource(resource(1));
 const choices=locale==='en'?trackChoices:['등록된 저장소','owner/repo · github','기존 이슈','pull-request','뒤로','뒤로','닫기'];
 const inspect=async()=>{
  const h=command(f,[...choices],['1',f.file],{uiLocale:()=>locale});
  try{await h.run();}finally{await h.ui.close();}
  const {title,text}=h.shown[1],result=JSON.parse(text);
  assert.equal(result.resourceId,original.resourceId);
  assert.equal(result.nativeId,original.nativeId);
  assert.ok(result.missing.length>0);
  return {title,result};
 };
 f.setBad(true);
 const partial=await inspect();
 assert.match(partial.title,locale==='en'?/incomplete/i:/일부/);
 assert.equal(partial.result.observation,'observed');
 f.replace();
 const failed=await inspect();
 assert.match(failed.title,locale==='en'?/unavailable/i:/조회 실패/);
 assert.equal(failed.result.observation,'unavailable');
 assert.equal(f.c.listTrackedResources().resources.length,1);
 assert.equal(producers(f.c),before);
 assert.equal(f.c.inspectConversation(f.source).draft.text,'KEEP 한국어');
 assert.ok(f.requests.every(r=>r.method==='GET'));
});
test('plain registered-repository tracking reaches retained refresh and local summary through original collector without profile/UUID',async t=>{
 const f=await world(t),before=producers(f.c),h=command(f,[...trackChoices],['1',f.file]);assert.equal(await h.run(),'completed');await h.ui.close();let rows=f.c.listTrackedResources().resources;assert.equal(rows.length,1);const original=rows[0];assert.equal(original.merged,false);assert.match(h.shown[0].text,/registered actor is not authenticated/);assert.equal(h.shown[1].title,'GitHub resource tracked · original identity retained');
 f.merged.add(1);const refresh=command(f,['Tracked issues','pull-request #1','Refresh selected','pull-request #1','Prepare local summary','Back','Back','Close'],[f.file]);await refresh.run();await refresh.ui.close();rows=f.c.listTrackedResources().resources;assert.equal(rows[0].resourceId,original.resourceId);assert.equal(rows[0].nativeId,original.nativeId);assert.equal(rows[0].merged,true);assert.match(refresh.shown[0].text,/observed/);const summary=JSON.parse(refresh.shown[1].text);assert.equal(summary.complete,true);assert.equal(summary.publication,'not-prepared');assert.equal(producers(f.c),before);assert.equal(f.c.inspectConversation(f.source).draft.text,'KEEP 한국어');assert.ok(f.requests.every(r=>r.method==='GET'));assert.doesNotMatch(JSON.stringify([...h.shown,...refresh.shown,...h.notices,...refresh.notices]),/fixture-only/);
 const again=command(f,[...trackChoices],['1',f.file]);await again.run();await again.ui.close();assert.equal(f.c.listTrackedResources().resources[0].resourceId,original.resourceId);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM sources WHERE json_extract(origin,'$.kind')='owner-resource-track'").n,1);
});
test('cancelled fields/credentials, invalid number and stale source/target send no contribution request',async t=>{
 const f=await world(t);for(const [choices,inputs]of [[['Registered targets','owner/repo · github','Track existing'],[]],[['Registered targets','owner/repo · github','Track existing','issue','Back','Back','Close'],[undefined]],[['Registered targets','owner/repo · github','Track existing','issue','Back','Back','Close'],['8',undefined]]]){const h=command(f,choices,inputs);await h.run();await h.ui.close();assert.equal(f.calls,0);assert.equal(f.configurations,0);}
 const invalid=command(f,['Registered targets','owner/repo · github','Track existing','issue'],['0']);await assert.rejects(invalid.run(),/positive safe/);await invalid.ui.close();assert.equal(f.calls,0);
 let current=true;const stale=command(f,['Registered targets','owner/repo · github','Track existing','issue'],['8',()=>{current=false;return f.file;}],{isCurrent:()=>current});await assert.rejects(stale.run(),/source changed/);await stale.ui.close();assert.equal(f.calls,0);
 const replaced=command(f,['Registered targets','owner/repo · github','Track existing','issue'],['8',()=>{f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryNodeId','R10') WHERE id=?",f.target.targetId);return f.file;}]);await assert.rejects(replaced.run(),/identity changed/);await replaced.ui.close();assert.equal(f.calls,0);assert.equal(f.c.listTrackedResources().resources.length,0);
});
test('credential correction stays local and rechecks the reviewed tracking target', async t => {
    const f = await world(t), missing = f.file + '.missing', before = producers(f.c);
    for (const changeTarget of [false, true]) {
        let offered = false;
        const h = command(f, [...trackChoices], ['1', missing, () => assert.fail('unexpected file prompt')], {
            async show(title, text, primary) {
                if (primary?.label !== 'Choose another credential file') return;
                offered = true;
                assert.ok(!text.includes(missing));
                if (!changeTarget) return;
                f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryNodeId','R10') WHERE id=?", f.target.targetId);
                await primary.run();
            }
        });
        try {
            if (changeTarget) await assert.rejects(h.run(), /identity changed/);
            else await h.run();
        } finally { await h.ui.close(); }
        assert.ok(offered);
        assert.equal(f.calls, 0);
        assert.equal(f.configurations, 0);
        assert.equal(producers(f.c), before);
    }
});
test('a native tracking refusal never offers credential file correction', async t => {
    const f = await world(t);
    let reads = 0;
    f.server.removeAllListeners('request');
    f.server.on('request', (_req, res) => {
        reads++;
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end('{"message":"Unauthorized"}');
    });
    const h = command(f, [...trackChoices], ['1', f.file, () => assert.fail('unexpected file prompt')], {
        async show(_title, _text, primary) { assert.notEqual(primary?.label, 'Choose another credential file'); }
    });
    try { await assert.rejects(h.run(), /Contribution read unavailable \(401\)/); } finally { await h.ui.close(); }
    assert.equal(reads, 1);
    assert.equal(f.configurations, 1);
    assert.deepEqual(f.c.listTrackedResources().resources, []);
});
test('read failure keeps the original tracked native identity and exposes unavailable outcome without replacement or agent work',async t=>{
 const f=await world(t);f.merged.add(1);const original=await f.c.trackRepositoryResource(resource(1)),before=producers(f.c);f.replace();const h=command(f,['Tracked issues','pull-request #1','Refresh selected','Back','Close'],[f.file]);await h.run();await h.ui.close();assert.match(h.shown[0].text,/unavailable/);const after=f.c.inspectContributions({resourceId:original.resourceId});assert.equal(after.nativeId,original.nativeId);assert.equal(after.merged,true);assert.ok(after.missing.length>0);assert.equal(f.c.listTrackedResources().resources.length,1);assert.equal(producers(f.c),before);
});
test('shared credential lease refuses a competing track while refresh owns native requests; close joins and preserves original observations',async t=>{
 const f=await world(t);f.merged.add(1);const original=await f.c.trackRepositoryResource(resource(1));let entered,release;const ready=new Promise(r=>entered=r),gate=new Promise(r=>release=r);f.onReview(entered);f.setWait(gate);
 const first=command(f,['Tracked issues','pull-request #1','Refresh selected'],[f.file]),task=first.run();void task.catch(()=>{});await ready;const requests=f.calls;
 const second=command(f,[...trackChoices],['1',f.file]);await assert.rejects(second.run(),/owns the credential session/);assert.equal(f.calls,requests);await second.ui.close();f.c.configureRepositoryConfigurationCredential=()=>assert.fail('Competing configuration must not replace credentials');const config=command(f,['Registered targets','owner/repo · github','New configuration preview','Edit recommendation fields','Use staged profile'],['main',f.file],{show:async(_title,_text,primary)=>{await primary?.run();}});await assert.rejects(config.run(),/owns the credential session/);await config.ui.close();assert.equal(f.calls,requests);await first.ui.close();await assert.rejects(task,/closing|abort/i);release();f.setWait(null);f.onReview(null);const after=f.c.inspectContributions({resourceId:original.resourceId});assert.equal(after.nativeId,original.nativeId);assert.equal(after.merged,true);assert.ok(after.missing.length>0);assert.equal(f.c.listTrackedResources().resources.length,1);
});
test('late navigation retains accepted original resource and names it without reporting its outcome in another conversation',async t=>{
 const f=await world(t);let current=true;f.onReview(()=>{current=false;});const h=command(f,[...trackChoices],['1',f.file],{isCurrent:()=>current});await assert.rejects(h.run(),error=>{const original=f.c.listTrackedResources().resources[0];return original&&error.message.includes(original.resourceId);});await h.ui.close();assert.equal(h.shown.length,1);assert.equal(h.notices.some(n=>n.includes('resource tracked')),false);assert.equal(f.c.listTrackedResources().resources.length,1);
});

test('successful issue tracking stays an issue and native-provider menus expose no unsupported contribution action',async t=>{const f=await world(t),h=command(f,trackChoices.map(v=>v==='pull-request'?'issue':v),['8',f.file]);await h.run();await h.ui.close();const row=f.c.listTrackedResources().resources[0];assert.equal(row.input.kind,'issue');assert.equal(row.input.number,8);assert.equal(row.merged,false);const native=f.c.registerRepositoryConfigurationTarget({target:{provider:'gitea',apiBase:'https://forge.example/api/v1',owner:'owner',repository:'repo',repositoryId:9,actorUserId:7}});const calls=f.calls,unsupported=command(f,['Registered targets',(_title,rows)=>rows.find(row=>row.includes('owner/repo · gitea')&&row.includes(native.targetId)),(_title,rows)=>{assert.ok(!rows.some(row=>row.includes('Track existing')));return 'Back';},'Back','Close']);await unsupported.run();await unsupported.ui.close();assert.equal(f.calls,calls);});

test('credential-read-time resource drift and final source change refuse before native dispatch',async t=>{
 const f=await world(t),pr=await f.c.trackRepositoryResource(resource(1)),calls=f.calls,list=f.c.listProjects.bind(f.c);let intercept=false;
 f.c.listProjects=()=>{if(intercept){intercept=false;queueMicrotask(()=>{f.c.store.run("UPDATE tracked_resources SET data=json_set(data,'$.missing',json(?)) WHERE id=?",JSON.stringify(["new missing facet during credential read"]),pr.resourceId);assert.deepEqual(JSON.parse(f.c.store.one("SELECT data FROM tracked_resources WHERE id=?",pr.resourceId).data).missing,["new missing facet during credential read"]);});}return list();};
 const refresh=command(f,['Tracked issues','pull-request #1','Refresh selected'],[()=>{intercept=true;return f.file;}]);await assert.rejects(refresh.run(),/observations changed|identity changed/);await refresh.ui.close();assert.equal(f.calls,calls);assert.equal(f.configurations,0);
 let current=true;const configure=f.c.configureContributionReader.bind(f.c);f.c.configureContributionReader=options=>{configure(options);current=false;};const late=command(f,[...trackChoices],['1',f.file],{isCurrent:()=>current});await assert.rejects(late.run(),/source changed/);await late.ui.close();assert.equal(f.calls,calls);assert.equal(f.configurations,1);
});
