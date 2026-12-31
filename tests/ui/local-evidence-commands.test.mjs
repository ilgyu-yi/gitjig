import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fixture,git} from '../controller/local-evidence-fixture.mjs';
import {ApplicationLocalConventions,recommendedLocalConventions} from '../../dist/app/local-conventions.js';
import {listLocalCandidates} from '../../dist/controller/local-candidate.js';
import {localCommands} from '../../dist/ui/local-commands.js';
import {localEvidenceCommands} from '../../dist/ui/local-evidence-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
const first=(_title,rows)=>rows[0];
const reviewTitle=(locale,title)=>uiText(locale,'review.pageTitle',{title,page:1,pages:1,suffix:uiText(locale,'review.only')});
const recordingReviewTitle=reviewTitle('en','Review exact candidate recording');
const auditReviewTitleKo=reviewTitle('ko','기록된 후보와 커밋 대조 검토');
const originalDetails=text=>JSON.parse(text.split('\n\nOriginal observation · details\n\n')[1]);
async function setup(t, configured = true) {
    const f = await fixture(t, async () => {}, 'sha1', false, false), messageFile = path.join(f.root, 'message');
    await fs.writeFile(messageFile, 'Implement correspondence\n', { mode: 0o600 });
    if (configured) new ApplicationLocalConventions(f.controller).set('p', 0, recommendedLocalConventions());
    return { ...f, messageFile, sourceId: f.controller.createConversation({ projectId: 'p' }).conversationId };
}
function host(f,choices,inputs=[],extra={}){const shown=[],notices=[],ui=localCommands({controller:f.controller,isCurrent:()=>true,choose:async(title,rows)=>{const choice=choices.shift();if(typeof choice==='function')return choice(title,rows);if(choice===undefined)return;const value=rows.find(row=>row.startsWith(choice));assert.ok(value,'Missing '+choice+' in '+JSON.stringify(rows));return value;},input:async()=>inputs.shift(),show:async(title,text,primary)=>{shown.push({title,text});await primary?.run();},notice:text=>notices.push(text),...extra});return {shown,notices,ui,run:()=>ui.commands[0].run('',f.sourceId)};}
const original=()=>['Retained local checks',first];
const back=()=>['Back','Back','Close'];
test('one local visit reuses only the message path and reviews fresh bytes after Back', async t => {
    const f = await setup(t), originalCheck = f.controller.inspectLocalCheck('w');
    const messages = ['feat: Keep private first contents\n', 'fix: Keep private second contents\n'];
    await fs.writeFile(f.messageFile, messages[0]);
    const reviews = [], paths = [];
    const h = host(f, ['Prepare staged change', ...original(), 'Record exact commit candidate',
        async () => {
            await fs.writeFile(f.messageFile, messages[1]);
            return 'Back without recording';
        }, 'Record exact commit candidate', 'Back without recording', ...back()], [], {
        input: async (title, value) => {
            if (title.includes('Git executable')) return git;
            paths.push(value);
            return f.messageFile;
        },
        show: async (title, text, primary) => {
            if (title.startsWith('Staged preparation')) {
                assert.match(text, /^Preparation passed/);
                return;
            }
            assert.equal(title, recordingReviewTitle);
            assert.doesNotMatch(text, /Keep private/);
            reviews.push(originalDetails(text).messageSha256);
            await primary.run();
        },
    });
    await h.run();
    await h.ui.close();
    assert.deepEqual(paths, ['', f.messageFile, f.messageFile]);
    assert.deepEqual(reviews, messages.map(message => createHash('sha256').update(message).digest('hex')));
    assert.deepEqual(f.controller.inspectLocalCheck('w'), originalCheck);
    assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
    f.accept();
});

test('original local terminal commands inspect actual correspondence, record exact candidate and audit native commit without another check',async t=>{
 const f=await setup(t),inspect=host(f,[...original(),'Inspect current check correspondence',...back()],[git]);await inspect.run();assert.match(inspect.shown[0].text,/^CURRENT · Current full source and index files match/);assert.equal(originalDetails(inspect.shown[0].text).status,'CURRENT');await inspect.ui.close();
 let openedCandidate;
 const missingMessage=path.join(f.root,'missing-message');
 const record=host(f,[...original(),'Record exact commit candidate','Record exact candidate',(title,rows)=>{
  openedCandidate=title;assert.ok(rows.includes('Audit native commit'));return 'Inspect check used for this candidate';
 },'Back',...back()],[git,missingMessage,f.messageFile]);await record.run();
 const reviews=record.shown.filter(s=>s.title===recordingReviewTitle);
 assert.equal(reviews.length,1);assert.ok(!reviews[0].text.includes(missingMessage));assert.ok(reviews[0].text.includes(f.messageFile));
 assert.equal(originalDetails(reviews[0].text).messageSha256,createHash('sha256').update(await fs.readFile(f.messageFile)).digest('hex'));
 assert.doesNotMatch(reviews[0].text,/Implement correspondence/);
 const receipt=originalDetails(record.shown.find(s=>s.title.startsWith('Exact candidate retained')).text),id=receipt.candidate.id;assert.match(record.shown.find(s=>s.title.startsWith('Exact candidate retained')).text,/^RECORDED · Historical candidate receipt/);assert.ok(record.shown.find(s=>s.title.startsWith('Exact candidate retained')).text.includes(f.messageFile));assert.equal(receipt.status,'RECORDED');assert.equal(receipt.candidate.check.workId,'w');assert.equal(openedCandidate,'Original candidate\n'+id);assert.ok(record.notices.some(n=>n.includes(id)));await record.ui.close();
 await f.native('commit','--cleanup=verbatim','-F',f.messageFile);
 const audit=host(f,['Retained candidates',first,'Inspect original candidate','Audit native commit','Audit selected commit','Back','Back','Close'],[git,'HEAD']);await audit.run();const result=originalDetails(audit.shown.find(s=>s.title.startsWith('Historical native')).text);assert.match(audit.shown.find(s=>s.title.startsWith('Historical native')).text,/^MATCH · Native commit matches this historical/);assert.equal(result.status,'MATCH');assert.equal(result.candidateId,id);assert.match(result.scope,/No current eligibility/);assert.equal(f.controller.inspectWork('w').allowance.consumed,1);assert.equal(f.controller.inspectWork('w').runs.length,1);await audit.ui.close();f.accept();
});

test('recording can return from convention setup to the same check without reading Git or the message', async t => {
    const f = await setup(t, false), before = f.controller.inspectLocalCheck('w');
    const choices = [...original(), 'Record exact commit candidate', 'Cancel editing', ...back()];
    const h = host(f, choices, [], { input: async () => assert.fail('No operand needed before configuration') });
    try { await h.run(); } finally { await h.ui.close(); }
    assert.deepEqual(choices, []);
    assert.equal(h.shown[0].text, uiText('en', 'localConventions.recordPrerequisite'));
    assert.equal(new ApplicationLocalConventions(f.controller).inspect('p').revision, 0);
    assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
    assert.deepEqual(f.controller.inspectLocalCheck('w'), before);
    f.accept();
});

test('recording cannot save conventions for a changed check or silently switch policy after review', async t => {
    const f = await setup(t, false), rules = new ApplicationLocalConventions(f.controller);
    const originalCheck = f.controller.inspectLocalCheck.bind(f.controller);
    let changed = false;
    const read = t.mock.method(f.controller, 'inspectLocalCheck', id => {
        const check = originalCheck(id);
        return changed ? { ...check, epoch: check.epoch + 1 } : check;
    });
    const edit = host(f, [...original(), 'Record exact commit candidate', (_title, rows) => {
        changed = true;
        return rows.find(label => label === 'Save staged conventions');
    }], [], { input: async () => assert.fail('No operands on stale check') });
    try { await assert.rejects(edit.run(), /Original check changed/); } finally { await edit.ui.close(); read.mock.restore(); }
    assert.equal(rules.inspect('p').revision, 0);
    const record = host(f, [...original(), 'Record exact commit candidate', 'Save staged conventions', (title, rows) => {
        assert.equal(title, 'Explicit candidate recording');
        rules.set('p', 1, recommendedLocalConventions());
        return rows[1];
    }], [git, f.messageFile]);
    try { await assert.rejects(record.run(), /Local conventions or project source changed/); } finally { await record.ui.close(); }
    assert.equal(originalDetails(record.shown.find(row => row.title === recordingReviewTitle).text).conventionRevision, 1);
    assert.equal(rules.inspect('p').revision, 2);
    assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
    f.accept();
});

test('stale recording shows the observed source change once and keeps the original check open', async t => {
 const f = await setup(t);
 const before = f.controller.inspectLocalCheck('w');
 await fs.writeFile(path.join(f.source, 'context file'), 'outside index');
 const captures = t.mock.method(f.controller, 'localCommitCandidate');
 f.controller.inspectLocalCheckEvidence = () => assert.fail('Do not recapture after a stale refusal');
 const h = host(f, [...original(), 'Record exact commit candidate', 'Record exact candidate', (title, rows) => {
  assert.ok(rows.includes('Resume original check'));
  return 'Back';
 }, 'Back', 'Close'], [git, f.messageFile]);
 await h.run();
 assert.equal(captures.mock.callCount(), 1);
 const report = h.shown.find(row => row.title === uiText('en', 'localEvidence.staleCandidate'));
 assert.match(report.text, /^STALE/);
 assert.match(report.text, /Added: "context file"/);
 const observation = originalDetails(report.text);
 assert.equal(observation.runId, before.latestRun.runId);
 assert.deepEqual(observation.index.mismatchedPaths, []);
 assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
 assert.deepEqual(f.controller.inspectLocalCheck('w'), before);
 await h.ui.close();
 f.accept();
});
for (const when of ['review', 'confirmation']) test('candidate refuses a changed message during ' + when, async t => {
 const f = await setup(t), head = await f.native('rev-parse', 'HEAD');
 const inputs = [git, f.messageFile];
 const h = host(f, [...original(), 'Record exact commit candidate', async (title, rows) => {
  assert.equal(when, 'confirmation');
  assert.equal(title, 'Explicit candidate recording');
  await fs.writeFile(f.messageFile, 'Implement a different valid subject\n');
  return rows[1];
 }], [], {
  input: async () => { assert.ok(inputs.length, 'a changed message must not reopen correction'); return inputs.shift(); },
  show: async (title, text, primary) => {
   assert.equal(title, recordingReviewTitle);
   if (when === 'review') await fs.unlink(f.messageFile);
   await primary.run();
  }
 });
 await assert.rejects(h.run(), /Reviewed commit message changed or became unavailable/);
 assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
 assert.equal(await f.native('rev-parse', 'HEAD'), head);
 assert.equal(f.controller.inspectWork('w').runs.length, 1);
 await h.ui.close();
 f.accept();
});
test('recording result refuses a byte-replaced receipt before opening candidate actions',async t=>{
 const f=await setup(t),head=await f.native('rev-parse','HEAD');
 let id,diagnostic;
 const h=host(f,[...original(),'Record exact commit candidate','Record exact candidate',...back()],[git,f.messageFile],{show:async(title,text,primary)=>{
  if(title.startsWith('Exact candidate retained')){
   const result=originalDetails(text);id=result.candidate.id;
   await fs.appendFile(path.join(f.home,'local-candidates',id+'.json'),'\n');
  }
  if(title==='Unavailable original candidate') diagnostic=text;
  await primary?.run();
 }});
 f.controller.auditLocalCommit=async()=>assert.fail('Opening candidate actions must not audit');
 await h.run();
 assert.ok(diagnostic.includes(id));
 assert.match(diagnostic,/Retained candidate changed since/);
 assert.equal(listLocalCandidates(f.controller,'p').candidates[0].candidateId,id);
 assert.equal(await f.native('rev-parse','HEAD'),head);
 assert.equal(f.controller.inspectWork('w').runs.length,1);
 await h.ui.close();
 f.accept();
});
test('cancelled fields and recording review keep native Git and receipt storage unchanged',async t=>{
 const f=await setup(t),before=await f.native('status','--porcelain=v1');for(const inputs of [[undefined],[git,undefined],[git,f.messageFile]]){const h=host(f,[...original(),'Record exact commit candidate',...inputs.length===2&&inputs[1]!==undefined?['Back without recording']:[],...back()],inputs);await h.run();await h.ui.close();assert.deepEqual(listLocalCandidates(f.controller,'p').candidates,[]);assert.equal(await f.native('status','--porcelain=v1'),before);}await assert.rejects(fs.lstat(path.join(f.home,'local-candidates')),{code:'ENOENT'});f.accept();
});

for(const action of ['back',undefined,'check'])test('candidate history restores only the exact receipt on '+(action??'Escape'),async t=>{
 const f=await setup(t), c=f.controller;
 const {candidate}=await c.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile:f.messageFile});
 const file=path.join(f.home,'local-candidates',candidate.id+'.json');
 const bytes=await fs.readFile(file),selected='candidate:'+candidate.id;
 let visits=0,opens=0;
 c.auditLocalCommit=async()=>assert.fail('Browsing cannot run an audit');
 const visit=host(f,[uiText('ko','local.candidates'),uiText('ko','local.close')],[],{
  locale:()=> 'ko',chooseItems:async(title,items,initial)=>{
   if(title.startsWith('원래 후보')){
    assert.ok(title.split('\n').includes(candidate.id));
    if(++opens===2){
     await fs.appendFile(file,'\n');
     return action;
    }
    return 'back';
   }
   assert.match(title,/보존된 후보/);
   const entry=items.find(item=>item.value===selected);
   assert.ok(entry && entry.label.includes(candidate.id));
   assert.ok(entry.selectedContext.includes(candidate.id) && entry.selectedContext.includes(candidate.index.intendedBranch));
   assert.equal(initial,visits===1?selected:undefined,'The same ID with different bytes cannot inherit focus');
   return ++visits===3?'back':selected;
  },
 });
 try{
  await visit.run();
  assert.equal(opens,2);assert.equal(visits,3);
  assert.equal(visit.shown.length,1);assert.equal(visit.shown[0].title,uiText('ko','localEvidence.candidateUnavailable'));
  assert.deepEqual(await fs.readFile(file),Buffer.concat([bytes,Buffer.from('\n')]));
  assert.equal(c.inspectWork('w').runs.length,1);
 }finally{await visit.ui.close();}
 f.accept();
});

test('moving the candidate directory while its menu is open reports the original and returns to empty history',async t=>{
 const f=await setup(t),c=f.controller;
 const {candidate}=await c.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile:f.messageFile});
 const folder=path.join(f.home,'local-candidates'), moved=path.join(f.root,'moved-candidates');
 const visit=host(f,['Retained candidates',first,async(title,rows)=>{
  assert.ok(title.includes(candidate.id));
  await fs.rename(folder,moved);
  return rows.find(row=>row==='Back');
 },(title,rows)=>{
  assert.match(title,/Retained candidates/);assert.deepEqual(rows,['Back']);
  return 'Back';
 },'Close']);
 try{
  await visit.run();
  assert.equal(visit.shown.length,1);
  assert.equal(visit.shown[0].title,'Unavailable original candidate');
  assert.ok(visit.shown[0].text.includes(candidate.id));
  assert.match(visit.shown[0].text,/disappeared/);
  await assert.rejects(fs.lstat(folder),{code:'ENOENT'});
  assert.equal(c.inspectWork('w').runs.length,1);
 }finally{await visit.ui.close();}
 f.accept();
});

test('candidate history keeps the newest records first across pages and refuses a changed original', async t => {
 const f = await setup(t), c = f.controller, id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
 const { candidate } = await c.localCommitCandidate({projectId:'p', workId:'w', gitBinary:git, messageFile:f.messageFile});
 const directory = path.join(f.home, 'local-candidates'), stamp = Date.parse(candidate.createdAt);
 const file = n => path.join(directory, id(n) + '.json');
 // Synthetic receipt history for discovery only. These records are never used as verification evidence.
 for (let n = 1; n <= 1000; n++) {
  const createdAt = new Date(stamp - n * 1000).toISOString();
  await fs.writeFile(file(n), JSON.stringify({...candidate, id:id(n), createdAt}), {mode:0o600, flag:'wx'});
 }
 await fs.writeFile(file(1001), '{', {mode:0o600});
 const batch = listLocalCandidates(c, 'p');
 assert.equal(batch.candidates.length, 1000);
 assert.equal(batch.candidates[0].candidateId, candidate.id);
 assert.ok(batch.nextCursor);
 const tail = listLocalCandidates(c, 'p', {before:batch.nextCursor});
 assert.deepEqual(tail.candidates.map(item => item.candidateId), [id(1000)]);
 assert.deepEqual(tail.unavailableRecords, [{candidateId:id(1001), status:'UNAVAILABLE'}]);
 assert.equal(tail.nextCursor, null);
 const other = path.join(f.root, 'other-project');
 await fs.mkdir(other);
 await c.registerProject({id:'q', sourceRoot:other});
 const separate = listLocalCandidates(c, 'q');
 assert.deepEqual(separate.candidates, []);
 assert.deepEqual(separate.unavailableRecords, tail.unavailableRecords);
 assert.equal(separate.nextCursor, null);
 assert.throws(() => listLocalCandidates(c, 'q', {before:batch.nextCursor}), /cursor is unavailable/);
 const anchor = await fs.readFile(file(999));
 const changed = host(f, ['Retained candidates', ...Array(39).fill('Next candidates'), async (_title, rows) => {
  assert.ok(rows[24].endsWith(id(999)));
  await fs.writeFile(file(999), '{');
  return 'Next candidates';
 }, (_title, rows) => {
  assert.ok(rows[0].endsWith(candidate.id));
  assert.ok(!rows.includes('Previous candidates'));
  return 'Back';
 }, 'Close']);
 try {
  await changed.run();
  assert.equal(changed.shown.length, 1);
  assert.ok(changed.shown[0].text.includes(id(999)));
  assert.throws(() => listLocalCandidates(c, 'p', {before:batch.nextCursor}), /cursor is unavailable/);
  const invalid = listLocalCandidates(c, 'q', {limit:1});
  assert.deepEqual(listLocalCandidates(c, 'q', {before:invalid.nextCursor}).unavailableRecords, tail.unavailableRecords);
  await fs.writeFile(file(999), anchor);
  assert.throws(() => listLocalCandidates(c, 'q', {before:invalid.nextCursor}), /cursor is unavailable/);
 } finally {await changed.ui.close();}
 const previous = (_title, rows) => {
  assert.ok(rows[0].endsWith(id(1000)));
  assert.ok(rows[1].endsWith(id(1001)));
  assert.ok(!rows.includes('Next candidates'));
  return 'Previous candidates';
 };
 const visit = host(f, ['Retained candidates', ...Array(40).fill('Next candidates'), previous, async (_title, rows) => {
  assert.ok(rows[0].endsWith(id(975)));
  await fs.unlink(file(973));
  return 'Previous candidates';
 }, (_title, rows) => {
  const selected = rows.find(row => row.endsWith(id(973)));
  assert.ok(selected);
  return selected;
 }, (_title, rows) => {
  assert.ok(!rows.some(row => row.endsWith(id(973))));
  return 'Back';
 }, 'Close']);
 try {
  await visit.run();
  assert.equal(visit.shown.length, 1);
  assert.equal(visit.shown[0].title, 'Unavailable original candidate');
  assert.ok(visit.shown[0].text.includes(id(973)));
  assert.equal(c.inspectWork('w').runs.length, 1);
 } finally {await visit.ui.close();}
 f.accept();
});

test('candidate output remains historical and changed original output refuses without leaving candidate actions', async t => {
 const f = await setup(t);
 const update = (db, id, output) => {
  db.prepare("UPDATE results SET data=json_set(data,'$.stdout',?) WHERE id=?").run(output,id);
 };
 f.mutate(db => update(db,'result','ORIGINAL_CHECK_OUTPUT'));
 const receipt = await f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile:f.messageFile});
 f.mutate(db => {
  const row=db.prepare("SELECT * FROM results WHERE id='result'").get();
  db.prepare("INSERT INTO results VALUES ('later',?,?,?)").run(row.work,row.run,row.data);
  update(db,'later','LATER_CHECK_OUTPUT');
  db.prepare("UPDATE works SET current_result='later' WHERE id='w'").run();
 });
 const read = host(f,['Retained candidates',first,'Inspect check used for this candidate','Back','Back','Close']);
 await read.run();
 assert.equal(read.shown[0].title,'Original candidate check and output');
 assert.match(read.shown[0].text,/ORIGINAL_CHECK_OUTPUT/);
 assert.doesNotMatch(read.shown[0].text,/LATER_CHECK_OUTPUT|Before recording a commit candidate/);
 const details = JSON.parse(read.shown[0].text.split('\n\nOriginal observation · details\n')[1]);
 assert.equal(details.runId,receipt.candidate.check.runId);
 await read.ui.close();

 f.mutate(db => update(db,'result','CHANGED_CHECK_OUTPUT'));
 const refused = host(f,['Retained candidates',first,'Inspect check used for this candidate','Back','Back','Close']);
 await refused.run();
 assert.equal(refused.shown[0].title,'Original candidate check unavailable');
 assert.match(refused.shown[0].text,/no longer matches this candidate/);
 assert.doesNotMatch(refused.shown[0].text,/CHANGED_CHECK_OUTPUT|LATER_CHECK_OUTPUT/);
 assert.equal(listLocalCandidates(f.controller,'p').candidates[0].candidateId,receipt.candidate.id);
 assert.equal(f.controller.inspectWork('w').allowance.consumed,1);
 await refused.ui.close();
 f.accept();
});
test('only the last page of a large recording review opens the separate Back-first confirmation',async t=>{
 const f=await setup(t), c=f.controller, original=c.inspectLocalCheck('w');
 const policy=new ApplicationLocalConventions(c).prepare('p');
 // Synthetic path to exercise display paging without opening an executable.
 const gitBinary='/large/'+'🛠'.repeat(19500)+'/git', reviews=[];
 let confirms=0;
 const ui=localEvidenceCommands({
  controller:c,projectId:'p',locale:'en',messageDraft:{path:''},guardSource(){},
  recordingConventions:async()=>policy,withGit:(_fresh,run)=>run(gitBinary),
  withOperand:(_kind,_title,_initial,_fresh,run)=>run(f.messageFile),
  async show(title,text,primary){
   reviews.push(text);
   assert.ok(text.length<=32000 && text.isWellFormed());
   assert.match(title,/Review exact candidate recording/);
   assert.equal(primary.label,reviews.length===1?uiText('en','review.next'):uiText('en','localEvidence.openRecordingConfirmation'));
   assert.equal(confirms,0);
   await primary.run();
  },
  async choose(_title,rows){
   confirms++;assert.equal(reviews.length,2);
   assert.deepEqual(rows,['Back without recording','Record exact candidate']);
   return rows[0];
  },
  observe:async()=>assert.fail('Back cannot dispatch a recording'),
 });
 await ui.check(original,'record');
 assert.equal(confirms,1);
 assert.equal(originalDetails(reviews.join('')).gitBinary,gitBinary);
 await assert.rejects(fs.lstat(path.join(f.home,'local-candidates')),{code:'ENOENT'});
 f.accept();
});

test('closing evidence reviews skips confirmation and dispatch',async t=>{
 const f=await setup(t);
 const closeRecording=host(f,[...original(),'Record exact commit candidate',(title,rows)=>{
  assert.match(title,/^Original local check/);return rows.find(row=>row==='Back');
 },'Back','Close'],[git,f.messageFile],{show:async(title,_text,primary)=>{
  assert.equal(title,recordingReviewTitle);
  assert.equal(primary?.label,'Open recording confirmation');
 }});
 await closeRecording.run();
 await closeRecording.ui.close();
 await assert.rejects(fs.lstat(path.join(f.home,'local-candidates')),{code:'ENOENT'});
 const candidate=await f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile:f.messageFile});
 f.controller.auditLocalCommit=async()=>assert.fail('Closing the review must not dispatch an audit');
 // Navigation and review actions use the captured interface language.
 const closeAudit=host(f,[uiText('ko','local.candidates'),first,'Git 커밋 대조',(title,rows)=>{
  assert.equal(title,'원래 후보\n'+candidate.candidate.id);return rows.find(row=>row==='뒤로');
 },'뒤로',uiText('ko','local.close')],['',''],{locale:()=> 'ko',show:async(title,text,primary)=>{
  assert.equal(title,auditReviewTitleKo);
  assert.ok(text.includes('"/usr/bin/git"'));
  assert.ok(text.includes('"HEAD"'));
  assert.equal(primary?.label,'커밋 대조 확인 열기');
 }});
 await closeAudit.run();
 await closeAudit.ui.close();
 f.accept();
});
test('reviewed original cannot be replaced during asynchronous native preparation and no receipt is written',async t=>{
 const f=await setup(t),h=host(f,['Retained local checks',first,'Record exact commit candidate','Record exact candidate'],[git,f.messageFile]);
 // Deliberately change the original after public controller dispatch begins, before its async import resumes.
 const dispatch=f.controller.localCommitCandidate.bind(f.controller);f.controller.localCommitCandidate=(options,guard)=>{const task=dispatch(options,guard);f.controller.store.run("UPDATE works SET generation=2 WHERE id='w'");return task;};await assert.rejects(h.run(),/changed|unavailable|failed/i);assert.deepEqual(listLocalCandidates(f.controller,'p').candidates,[]);await h.ui.close();f.accept();
});
test('receipt replacement during audit forms refuses without retargeting or altering native commit',async t=>{
 const f=await setup(t),receipt=await f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile:f.messageFile}),file=path.join(f.home,'local-candidates',receipt.candidate.id+'.json');await f.native('commit','--cleanup=verbatim','-F',f.messageFile);const commit=await f.native('rev-parse','HEAD');
 f.controller.auditLocalCommit=async()=>assert.fail('A stale receipt cannot start an audit');
 const h=host(f,['Retained candidates',first,'Audit native commit',(title,rows)=>{
  assert.match(title,/^Retained candidates/);assert.match(rows[0],/2000-01-01/);return 'Back';
 },'Close'],[],{input:async(title,value,issue)=>{
  assert.match(title,/Trusted Git executable/);assert.equal(value,'');
  assert.equal(issue,uiText('en','common.suggestion',{value:'"/usr/bin/git"'}),'stale candidate must refuse before opening a correction prompt');
  await fs.writeFile(file,JSON.stringify({...receipt.candidate,createdAt:'2000-01-01T00:00:00.000Z'}));return git+'\u2028invalid';
 }});
 assert.equal(await h.run(),'cancelled');assert.equal(h.shown[0].title,'Unavailable original candidate');
 assert.match(h.shown[0].text,/changed or disappeared/);
 assert.equal(await f.native('rev-parse','HEAD'),commit);await h.ui.close();f.accept();
});
test('late navigation after receipt write retains its original candidate ID without new-view output',async t=>{
 const f=await setup(t);let current=true;const original=f.controller.localCommitCandidate.bind(f.controller);f.controller.localCommitCandidate=async(...args)=>{const result=await original(...args);current=false;return result;};const h=host(f,[...originalChoices(),'Record exact commit candidate','Record exact candidate'],[git,f.messageFile],{isCurrent:()=>current});await assert.rejects(h.run(),error=>{const id=listLocalCandidates(f.controller,'p').candidates[0].candidateId;return error.candidateId===id&&error.workId==='w'&&error.message.includes(id);});assert.equal(h.shown.some(s=>s.title.startsWith('Exact candidate retained')),false);await h.ui.close();f.accept();function originalChoices(){return ['Retained local checks',first];}
});

test('native hook changes are reported as historical MISMATCH and preserve the actual commit',async t=>{
 const f=await setup(t),receipt=await f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile:f.messageFile});await fs.writeFile(path.join(f.source,'.git/hooks/pre-commit'),'#!/bin/sh\ngit rm -f -- answer\n',{mode:0o700});await f.native('commit','--cleanup=verbatim','-F',f.messageFile);const oid=await f.native('rev-parse','HEAD'),h=host(f,['Retained candidates',first,'Audit native commit','Audit selected commit','Back','Back','Close'],[git,'HEAD']);await h.run();const audit=originalDetails(h.shown.find(s=>s.title.startsWith('Historical native')).text);assert.match(h.shown.find(s=>s.title.startsWith('Historical native')).text,/^MISMATCH · Native commit differs/);assert.equal(audit.status,'MISMATCH');assert.equal(audit.candidateId,receipt.candidate.id);assert.equal(audit.checks.wholeTree,false);assert.equal(await f.native('rev-parse','HEAD'),oid);await h.ui.close();f.accept();
});
test('shutdown aborts and joins candidate preparation without creating a receipt',async t=>{
 const f=await setup(t);let entered,settled=false;const began=new Promise(r=>entered=r);f.controller.localCommitCandidate=async({signal})=>{entered();await new Promise((_r,reject)=>signal.addEventListener('abort',()=>{settled=true;reject(Error('CONTROLLED_CANCELLED_PREPARATION'));},{once:true}));};const h=host(f,['Retained local checks',first,'Record exact commit candidate','Record exact candidate'],[git,f.messageFile]),pending=h.run();void pending.catch(()=>{});await began;await h.ui.close();await assert.rejects(pending,/CONTROLLED_CANCELLED/);assert.equal(settled,true);assert.deepEqual(listLocalCandidates(f.controller,'p').candidates,[]);f.accept();
});

test('candidate replacement while selecting the retained list cannot replace its reviewed byte identity',async t=>{
 const f=await setup(t),receipt=await f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile:f.messageFile}),file=path.join(f.home,'local-candidates',receipt.candidate.id+'.json');
 const h=host(f,['Retained candidates',async(_title,rows)=>{await fs.writeFile(file,JSON.stringify({...receipt.candidate,createdAt:'2000-01-01T00:00:00.000Z'}));return rows[0];},(title,rows)=>{
  assert.match(title,/^Retained candidates/);assert.match(rows[0],/2000-01-01/);return 'Back';
 },'Close']);
 assert.equal(await h.run(),'cancelled');assert.match(h.shown[0].text,/changed since it was shown/);await h.ui.close();f.accept();
});
test('receipt replacement after original audit dispatch is refused across the backend import gap',async t=>{
 const f=await setup(t),receipt=await f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile:f.messageFile}),file=path.join(f.home,'local-candidates',receipt.candidate.id+'.json');await f.native('commit','--cleanup=verbatim','-F',f.messageFile);const dispatch=f.controller.auditLocalCommit.bind(f.controller);
 const h=host(f,['Retained candidates',first,'Audit native commit','Audit selected commit','Back','Close'],[git,'HEAD']);
 // Replace immediately after dispatch, before its dynamic import resumes.
 const {writeFileSync}=await import('node:fs');f.controller.auditLocalCommit=(options,guard)=>{const task=dispatch(options,guard);writeFileSync(file,JSON.stringify({...receipt.candidate,createdAt:'2000-01-01T00:00:00.000Z'}));return task;};
 assert.equal(await h.run(),'cancelled');assert.equal(h.shown.at(-1).title,'Unavailable original candidate');
 assert.match(h.shown.at(-1).text,/changed or disappeared/);await h.ui.close();f.accept();
});

test('shutdown propagates uncertain evidence cleanup after joining its original inspection',async t=>{
 const f=await setup(t);let entered;const began=new Promise(r=>entered=r),failure=Object.assign(Error('CONTROLLED_UNKNOWN_EVIDENCE_CLEANUP'),{code:'LOCAL_EVIDENCE_CLEANUP_UNKNOWN',recovery:'Retain exact private capture'});f.controller.inspectLocalCheckEvidence=async({signal})=>{entered();await new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(failure),{once:true}));};const h=host(f,['Retained local checks',first,'Inspect current check correspondence'],[git]),pending=h.run();void pending.catch(()=>{});await began;await assert.rejects(h.ui.close(),error=>error===failure);await assert.rejects(pending,error=>error===failure);f.accept();
});

test('overlapping local inspections retain every original uncertain-cleanup recovery without duplicate errors',async t=>{
 const f=await setup(t),failures=[0,1].map(n=>Object.assign(Error('UNKNOWN_CAPTURE_'+n),{code:'LOCAL_EVIDENCE_CLEANUP_UNKNOWN',recovery:'Retain exact private capture '+n}));let count=0,entered,firstEntered;const began=new Promise(r=>entered=r),firstBegan=new Promise(r=>firstEntered=r);f.controller.inspectLocalCheckEvidence=async({signal})=>{const index=count++;if(count===1)firstEntered();if(count===2)entered();await new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(failures[index]),{once:true}));};const h=host(f,['Retained local checks',first,'Inspect current check correspondence','Retained local checks',first,'Inspect current check correspondence'],[git,git]),a=h.run();void a.catch(()=>{});await firstBegan;const b=h.run();void b.catch(()=>{});await began;await assert.rejects(h.ui.close(),error=>{assert.ok(error instanceof AggregateError);assert.deepEqual(new Set(error.errors),new Set(failures));for(const failure of failures)assert.ok(error.message.includes(failure.recovery));return true;});await Promise.allSettled([a,b]);f.accept();
});

for (const mode of ['inspect', 'record']) test('stopping local ' + mode + ' joins the original capture and returns to its retained check', async t => {
    const { Worker } = await import('node:worker_threads');
    const f = await setup(t), stop = new AbortController();
    const post = Worker.prototype.postMessage;
    let progress, worker, returned = false;
    t.mock.method(Worker.prototype, 'postMessage', function(message, ...rest) {
        const result = post.call(this, message, ...rest);
        if (message === 'GO' && !worker) {
            worker = this;
            stop.abort();
        }
        return result;
    });
    const recording = mode === 'record';
    const action = recording ? ['Record exact commit candidate', 'Record exact candidate'] : ['Inspect current check correspondence'];
    const h = host(f, [...original(), ...action, (title, rows) => {
        assert.match(title, /Original local check/);
        assert.equal(worker?.threadId, -1);
        returned = true;
        return 'Back';
    }, 'Back', 'Close'], recording ? [git, f.messageFile] : [git], {
        runPreparation: async (title, run, presentation) => {
            progress = { title, ...presentation };
            return run(stop.signal);
        }
    });
    await h.run();
    await h.ui.close();
    assert.equal(returned, true);
    assert.match(progress.title, recording ? /[Cc]andidate/ : /[Cc]orrespondence/);
    assert.match(progress.cancelHint, /Esc/);
    assert.deepEqual(h.shown.map(entry => entry.title), recording ? [recordingReviewTitle] : []);
    assert.deepEqual(h.notices, [uiText('en', 'local.stopped')]);
    assert.equal(listLocalCandidates(f.controller, 'p').candidates.length, 0);
    assert.equal(f.controller.inspectWork('w').allowance.consumed, 1);
    assert.deepEqual((await fs.readdir(path.join(f.home, 'inputs'))).filter(p => p.startsWith('local-evidence-')), []);
    f.accept();
});

test('correcting the Git executable reopens the exact candidate review and confirmation', async t => {
    const f = await setup(t), missing = path.join(f.root, 'missing-git');
    const values = [missing, f.messageFile, git, f.messageFile], fields = [];
    const h = host(f, [...original(), 'Record exact commit candidate', 'Record exact candidate',
        'Record exact candidate', 'Back', ...back()], [], {
        input: async (title, value, issue) => {
            fields.push({title, value, issue});
            return values.shift();
        }
    });
    try {
        await h.run();
        assert.equal(fields[2].value, missing);
        assert.equal(fields[2].issue, uiText('en', 'local.gitUnavailable'));
        assert.equal(fields[3].value, f.messageFile);
        const reviews = h.shown.filter(step => step.title === recordingReviewTitle).map(step => originalDetails(step.text));
        assert.deepEqual(reviews.map(r => r.gitBinary), [missing, git]);
        assert.deepEqual(reviews.map(r => r.workId), ['w', 'w']);
        assert.equal(listLocalCandidates(f.controller, 'p').candidates.length, 1);
        assert.equal(f.controller.inspectWork('w').allowance.consumed, 1);
        f.accept();
    } finally { await h.ui.close(); }
});

for (const change of ['link', 'file']) test(`changing the Git ${change} during capture refuses recording without prompting for a replacement`, async t => {
    const f = await setup(t);
    const { Worker } = await import('node:worker_threads');
    const { symlinkSync, unlinkSync, renameSync } = await import('node:fs');
    const alias = path.join(f.root, 'selected'), next = path.join(f.root, 'other-git'), marker = next + '.ran';
    const forward = 'exec "' + git + '" "$@"\n';
    if (change === 'link') await fs.symlink(git, alias);
    else await fs.writeFile(alias, '#!/bin/sh\n' + forward, {mode:0o700});
    await fs.writeFile(next, '#!/bin/sh\necho updated >> "' + marker + '"\n' + forward, {mode:0o700});
    const post = Worker.prototype.postMessage;
    let switched = false;
    t.mock.method(Worker.prototype, 'postMessage', function(message, ...rest) {
        if (!switched && message === 'GO') {
            switched = true;
            if (change === 'link') {
                unlinkSync(alias);
                symlinkSync(next, alias);
            } else renameSync(next, alias);
        }
        return post.call(this, message, ...rest);
    });
    const values = [alias, f.messageFile];
    const h = host(f, [...original(), 'Record exact commit candidate', 'Record exact candidate'], [], {
        input: async () => { assert.ok(values.length); return values.shift(); }
    });
    try {
        await assert.rejects(h.run(), /Git (?:path|executable) changed during inspection/);
        assert.ok(switched);
        await assert.rejects(fs.access(marker), {code:'ENOENT'});
        assert.equal(listLocalCandidates(f.controller, 'p').candidates.length, 0);
        f.accept();
    } finally { await h.ui.close(); }
});

test('a late stop cannot hide an exact written candidate', async t => {
    const f = await setup(t);
    const stop = new AbortController();
    const progress = { runPreparation: (_title, run) => run(stop.signal) };
    const record = f.controller.localCommitCandidate.bind(f.controller);
    f.controller.localCommitCandidate = async (...args) => {
        const result = await record(...args);
        stop.abort();
        return result;
    };
    const write = host(f, [...original(), 'Record exact commit candidate', 'Record exact candidate', 'Back', ...back()],
        [git, f.messageFile], progress);
    await write.run();
    await write.ui.close();
    const [receipt] = listLocalCandidates(f.controller, 'p').candidates;
    assert.ok(write.notices.some(text => text.includes(receipt.candidateId)));
    assert.ok(write.shown.some(entry => entry.title.startsWith('Exact candidate retained')));
    assert.equal(write.notices.includes(uiText('en', 'local.stopped')), false);
    f.accept();
});

for (const mode of ['inspect', 'stale recording']) test('stopping during final cleanup of ' + mode + ' preserves uncertain cleanup only', async t => {
    const f = await setup(t);
    const recording = mode === 'stale recording';
    if (recording) await fs.writeFile(path.join(f.source, 'context'), 'changed');
    const remove = fs.rm.bind(fs);
    let stop, refuse, retained;
    const removal = t.mock.method(fs, 'rm', async (file, options) => {
        if (typeof file === 'string' && path.dirname(file) === path.join(f.home, 'inputs') && path.basename(file).startsWith('local-evidence-')) {
            stop.abort();
            if (refuse) {
                retained = file;
                throw Error('Simulate a directory that cannot be removed');
            }
        }
        return remove(file, options);
    });
    for (refuse of [false, true]) {
        stop = new AbortController();
        const actions = recording ? ['Record exact commit candidate', 'Record exact candidate'] : ['Inspect current check correspondence'];
        const read = host(f, [...original(), ...actions, ...back()], recording ? [git, f.messageFile] : [git], {
            runPreparation: (_title, run) => run(stop.signal)
        });
        if (!refuse) {
            await read.run();
            await read.ui.close();
            assert.deepEqual(read.shown.map(row => row.title), recording ? [recordingReviewTitle] : []);
            assert.deepEqual(read.notices, [uiText('en', 'local.stopped')]);
        } else {
            const uncertain = error => error.code === 'LOCAL_EVIDENCE_CLEANUP_UNKNOWN' && error.recovery.includes(retained);
            await assert.rejects(read.run(), uncertain);
            await assert.rejects(read.ui.close(), uncertain);
            assert.equal(read.notices.length, 0);
            assert.ok((await fs.stat(retained)).isDirectory());
        }
        assert.ok(stop.signal.aborted);
        assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
    }
    removal.mock.restore();
    f.accept();
});
