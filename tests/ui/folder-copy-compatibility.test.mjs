// Actual complete captures and result/UI readers; readiness is controlled only where stated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {folderCopyWorld} from '../controller/reviewed-folder-copy-fixture.mjs';
import {freeze,delta,hash,effective} from '../../dist/controller/change-files.js';
import {captureNormalization} from '../../dist/controller/capture-links.js';
import {folderCopyCompatibility} from '../../dist/controller/folder-copy-compatibility.js';
import {reviewChangeResult} from '../../dist/ui/change-commands.js';
import {sourceSaveCommands} from '../../dist/ui/source-save-commands.js';
import {HostCommands} from '../../dist/ui/host-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

function sizedManifest(bytes,entries=1) {
 const payload={entries,bytes,files:[{path:'large',size:bytes,sha256:'a'.repeat(64),mode:384,effectiveMode:384}],
  directories:Array.from({length:entries-1},(_,i)=>({path:'dir'+i,mode:448,effectiveMode:448})),normalization:captureNormalization};
 return {...payload,digest:hash(payload),passes:2};
}
test('folder copy checks both complete capture limits inclusively',()=>{
 const limit=512*1024*1024;
 for(const [bytes,entries,expected] of [[limit,100000,'supported'],[limit+1,1,'capture-limit'],[1,100001,'capture-limit']]){
  const manifest=sizedManifest(bytes,entries);
  assert.equal(folderCopyCompatibility(manifest,hash(effective(manifest))),expected);
 }
});
async function profileWorld(t,profile) {
 const f=await folderCopyWorld(t,{git:profile==='git-administration'});
 if(profile==='capture-limit'){
  const manifest=sizedManifest(512*1024*1024+1),digest=hash(effective(manifest));
  const version=f.c.changeCore.newVersion(f.workId,'candidate',f.input.candidate.root,{manifest},digest);
  f.c.store.run('UPDATE change_state SET candidate=? WHERE work=?',version,f.workId);
  Object.assign(f.input.candidate,{versionId:version,manifest,digest});
 }
 if(profile==='dependency-links') {
  await fs.mkdir(path.join(f.source,'node_modules/.bin'),{recursive:true});await fs.mkdir(path.join(f.source,'node_modules/example'));
  await fs.writeFile(path.join(f.source,'node_modules/example/cli.js'),'console.log("fixture")');
  await fs.symlink('../example/cli.js',path.join(f.source,'node_modules/.bin/example'));
  const root=path.join(f.home,'linked-candidate'),capture=await freeze(f.source,root,{});
  const before=JSON.parse(f.c.store.one('SELECT data FROM change_versions WHERE id=(SELECT base FROM change_state WHERE work=?)',f.workId).data).manifest;
  const version=f.c.changeCore.newVersion(f.workId,'candidate',root,{manifest:capture.manifest,delta:delta(before,capture.manifest)},capture.digest);
  f.c.store.run('UPDATE change_state SET candidate=? WHERE work=?',version,f.workId);
  f.input.candidate={kind:'candidate',versionId:version,root,...capture};
 }
 if(profile==='unavailable') {
  f.c.store.run('UPDATE change_versions SET data=? WHERE id=?','{}',f.input.candidate.versionId);
 }
 return f;
}

for(const profile of ['supported','git-administration','dependency-links','capture-limit'])test('result profile uses the full authenticated manifest · '+profile,async t=>{
 const f=await profileWorld(t,profile),result=f.c.inspectChangeResult(f.workId);
 assert.equal(result.candidate.copyCompatibility,profile);
 assert.equal(result.reviewReady,false,'Supported shape grants no current quality eligibility');
 if(profile==='git-administration') {
  assert.equal(result.changes.availability,'recorded');assert.deepEqual(result.changes.entries,[]);
  assert.ok(f.input.candidate.manifest.directories.some(entry=>entry.path==='.git'),'Unchanged administration is still in the complete capture');
 }
 if(profile!=='supported')await assert.rejects(f.c.prepareReviewedFolderCopy({workId:f.workId,destination:f.destination}),error=>error.reason===(profile==='capture-limit'?profile:'unsupported'));
 assert.equal(folderCopyCompatibility(f.input.candidate.manifest,'0'.repeat(64)),'unavailable');
 assert.equal(folderCopyCompatibility({},f.input.candidate.digest),'unavailable');
 assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);await assert.rejects(fs.stat(f.destination),{code:'ENOENT'});f.pass();
});

for(const locale of ['en','ko'])for(const profile of ['git-administration','dependency-links','unavailable'])test(`result actions disclose unsupported/unknown copy profile · ${locale} · ${profile}`,async t=>{
 const f=await profileWorld(t,profile),inspect=f.c.inspectChangeResult.bind(f.c);f.c.inspectChangeResult=(...args)=>({...inspect(...args),reviewReady:true});
 const details=[];let views=0,menus=0;
 await reviewChangeResult({controller:f.c,locale:()=>locale,isCurrent:()=>true,
  show:async(title,text,primary)=>{if(title===uiText(locale,'result.title')){if(++views===1)await primary.run();}else details.push({title,text});},
  choose:async()=>assert.fail('Use stable values'),chooseItems:async(_title,items)=>{
   menus++;assert.ok(!items.some(item=>item.value==='/save folder '+f.workId));assert.ok(items.some(item=>item.value==='copy-limits'));
   assert.equal(items[1].value,'/save '+f.workId);assert.ok(items.findIndex(item=>item.value==='copy-limits')>items.findIndex(item=>item.value==='/repo deliver '+f.workId));return'copy-limits';
  },execute:async()=>assert.fail('Profile details must not dispatch a delivery command'),
 },f.workId,f.conversation,()=>{});
 assert.equal(menus,1);assert.equal(details[0].title,uiText(locale,'copy.limits'));
 assert.equal(details[0].text,uiText(locale,'copy.compatibility.'+profile)+'\n\n'+uiText(locale,'copy.noEffect'));
 assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);await assert.rejects(fs.stat(f.destination),{code:'ENOENT'});f.pass();
});

for(const locale of ['en','ko'])for(const profile of ['git-administration','dependency-links','capture-limit','unavailable'])test(`direct folder command refuses incompatible profile before destination input · ${locale} · ${profile}`,async t=>{
 const f=await profileWorld(t,profile),shown=[],before=f.c.inspectConversation(f.conversation).draft;let choices=0;
 const ui=sourceSaveCommands({controller:f.c,locale:()=>locale,isCurrent:()=>true,
  input:async()=>assert.fail('Incompatible or unknown tree must not ask for a destination'),
  choose:async()=>assert.fail('Use stable values'),chooseItems:async()=>++choices===1?'new':'back',notice:()=>assert.fail('No copy happened'),
  show:async(title,text)=>shown.push({title,text})});t.after(()=>ui.close());
 assert.equal(await new HostCommands(ui.commands).execute('/save folder '+f.workId,f.conversation),'cancelled');
 assert.equal(shown[0].title,uiText(locale,'copy.limits'));
 assert.equal(shown[0].text,uiText(locale,'copy.compatibility.'+profile)+'\n\n'+uiText(locale,'copy.noEffect'));
 assert.deepEqual(f.c.inspectConversation(f.conversation).draft,before);assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);await assert.rejects(fs.stat(f.destination),{code:'ENOENT'});f.pass();
});

test('supported profile remains a review action and actual unready work refuses before effects',async t=>{
 const f=await folderCopyWorld(t,{controlled:false});assert.equal(f.c.inspectChangeResult(f.workId).candidate.copyCompatibility,'supported');
 const shown=[];let choices=0,inputs=0;
 const ui=sourceSaveCommands({controller:f.c,locale:()=> 'en',isCurrent:()=>true,input:async()=>{inputs++;return f.destination;},choose:async()=>assert.fail(),
  chooseItems:async()=>++choices===1?'new':'back',notice:()=>assert.fail(),show:async(title,text)=>shown.push({title,text})});t.after(()=>ui.close());
 await new HostCommands(ui.commands).execute('/save folder '+f.workId,f.conversation);
 assert.equal(inputs,1);assert.ok(shown[0].text.includes(uiText('en','copy.refusal.readiness')));assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
 await assert.rejects(fs.stat(f.destination),{code:'ENOENT'});f.pass();
});

for(const locale of ['en','ko'])test('supported complete capture offers copy before other delivery reviews · '+locale,async t=>{
 const f=await folderCopyWorld(t),inspect=f.c.inspectChangeResult.bind(f.c);f.c.inspectChangeResult=(...args)=>({...inspect(...args),reviewReady:true});
 const calls=[];
 await reviewChangeResult({controller:f.c,locale:()=>locale,isCurrent:()=>true,show:async(_title,_text,primary)=>primary.run(),
  choose:async()=>assert.fail(),chooseItems:async(_title,items)=>{assert.equal(items[1].value,'/save folder '+f.workId);assert.ok(!items.some(item=>item.value==='copy-limits'));return items[1].value;},
  execute:async command=>{calls.push(command);return'completed';},
 },f.workId,f.conversation,()=>{});
 assert.deepEqual(calls,['/save folder '+f.workId]);assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);f.pass();
});

for(const profile of ['git-administration','capture-limit'])test('stale supported display cannot bypass authoritative complete-tree preparation · '+profile,async t=>{
 const f=await profileWorld(t,profile),inspect=f.c.inspectChangeResult.bind(f.c);f.c.inspectChangeResult=(...args)=>{
  const result=inspect(...args);return {...result,candidate:{...result.candidate,copyCompatibility:'supported'}};
 };
 const shown=[];let choices=0,inputs=0;
 const ui=sourceSaveCommands({controller:f.c,locale:()=> 'en',isCurrent:()=>true,input:async()=>{inputs++;return f.destination;},choose:async()=>assert.fail(),
  chooseItems:async()=>++choices===1?'new':'back',notice:()=>assert.fail(),show:async(title,text)=>shown.push({title,text})});t.after(()=>ui.close());
 await new HostCommands(ui.commands).execute('/save folder '+f.workId,f.conversation);
 assert.equal(inputs,1);assert.ok(shown[0].text.includes(uiText('en',profile==='capture-limit'?'copy.compatibility.capture-limit':'copy.refusal.unsupported')));assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
 await assert.rejects(fs.stat(f.destination),{code:'ENOENT'});f.pass();
});
