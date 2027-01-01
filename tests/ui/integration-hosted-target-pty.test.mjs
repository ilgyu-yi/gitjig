import '../normal-hosted/no-external.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {hostedRef,hostedTargetWorld} from './integration-hosted-target-fixture.mjs';
import {uiText} from '../../dist/ui/i18n.js';
import {heldInitializer,assertGone} from './integration-initialization-fixture.mjs';
import {execute,receiverSnapshot} from './integration-read-fixture.mjs';

for(const stage of [false,'--version','fetch','unknown'])test('actual hosted receiver terminal; held close='+stage,{timeout:18000},async t=>{
 const f=await hostedTargetWorld(t),locale=stage==='fetch'?'ko':'en';
 if(locale==='ko')f.c.setConversationLanguage({conversationId:f.conversation,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
 const tUi=key=>uiText(locale,key),activity=locale==='ko'?'처리 중 · GitHub 수신 대상 확인':'Working · Verifying GitHub receiver';
 const held=stage?await heldInitializer(f,stage==='unknown'?'--version':stage):undefined,file=path.join(f.root,'hosted-target-terminal.json'),receiver=await receiverSnapshot(f.native.receiver),before=f.c.store.all('SELECT * FROM works ORDER BY rowid');await f.c.close();
 let preload='./tests/ui/integration-hosted-target-preload.mjs';
 if(stage==='unknown'){preload=path.join(f.root,'unknown-registration-preload.mjs');await fs.writeFile(preload,`import ${JSON.stringify(new URL('./integration-hosted-target-preload.mjs',import.meta.url).href)};import fs from 'node:fs';const open=fs.openSync;fs.openSync=(file,...args)=>{if(String(file).startsWith(${JSON.stringify(f.home)}+'/effects/registration-')&&String(file).endsWith('/terminal.json')){const error=Error('Owned fixture denies cleanup observation');error.code='EPERM';throw error;}return open(file,...args);};`,{mode:0o600});}
 const pathSteps=title=>{
  const wait=uiText(locale,'integration.pathList',{title});
  return [{wait,send:tUi('integration.pathAdd')+'\r'},{wait:tUi('integration.pathInput'),send:'file.txt\r'},{wait,send:tUi('integration.pathDone')+'\r'}];
 };
 const steps=[{wait:tUi('model.unselected'),send:'KEEP 한국어\x07t'},{wait:tUi('ready.title'),send:tUi('ready.more')+'\r'}, {wait:tUi('ready.detailsTitle'),send:tUi('ready.repo')+'\r'},{wait:tUi('repository.menu.title'),send:tUi('repository.menu.integrationTargets')+'\r'},{wait:'Integration targets · retained observations',send:'Register GitHub branch receiver\r'},{wait:'GitHub branch receiver · staged fields',send:'Project\r'},{wait:'Registered source project',send:'P ·\r'},{wait:'GitHub branch receiver · staged fields',send:'Repository\r'},{wait:'Registered repository identity',send:'github · owner/repo\r'},{wait:'GitHub branch receiver · staged fields',send:'Pinned basis commit\r'},{wait:'Exact pinned basis object ID',send:f.native.B+'\r'},{wait:'GitHub branch receiver · staged fields',send:'Publication paths\r'},...pathSteps('Publication inventory'),{wait:'GitHub branch receiver · staged fields',send:'Authorized delta paths\r'},...pathSteps('Authorized agent delta'),...(stage?[]:[
  {wait:'GitHub branch receiver · staged fields',send:'Review registration\r'},
  {wait:'Enter the full existing branch ref',queries:[{sql:"SELECT COUNT(*) FROM effect_targets WHERE json_extract(data,'$.kind')='github-existing-ref'",rows:[[0]]}],send:'\x1b'},
 ]),{wait:'GitHub branch receiver · staged fields',send:'Branch ref\r'},{wait:'Existing receiver branch · full refs/heads/ path',send:hostedRef+'\r'},{wait:'GitHub branch receiver · staged fields',send:'Review registration\r'},{wait:'Review exact GitHub integration target',send:'\r'},{wait:'Confirm GitHub integration target registration',send:'Back without registering\r'},{wait:'GitHub branch receiver · staged fields',send:'Review registration\r'},{wait:'Review exact GitHub integration target',send:'\r'},{wait:'Confirm GitHub integration target registration',send:'Register this observed GitHub receiver\r'},{wait:'Trusted Git executable for hosted target registration',send:(held?.binary??f.git)+'\r'},{wait:'Private repository credential JSON file',send:f.credential+'\r'},...stage?[{wait:activity+' · "'+hostedRef+'"',waitFiles:[{path:held.marker,value:'entered'}],assertDraft:'KEEP 한국어',expectedSelected:f.conversation,terminate:stage!=='--version',send:stage==='--version'?'\x04':''}]:[{wait:'GitHub integration target registered',queries:[{sql:"SELECT json_extract(data,'$.target.ref'),json_extract(data,'$.basisCommit') FROM effect_targets WHERE json_extract(data,'$.kind')='github-existing-ref'",rows:[[hostedRef,f.native.B]]}],send:'\x1b'},{wait:'Integration targets · retained observations',send:'Back\r'},{wait:'Repository management · owner actions',send:'Close\r'},{wait:'More settings and details',send:'Return to request\r'},{wait:'KEEP 한국어',assertDraft:'KEEP 한국어',send:'\x15/quit\x1b[27u\r'}]];
 await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',preload,'dist/cli/entry.js','conversation','ui','--conversation',f.conversation],env:{PATH:path.dirname(process.execPath),HOME:f.root,GITJIG_HOME:f.home,TMPDIR:f.root,TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',TEST_NORMAL_REST_ORIGIN:f.rest.origin,TEST_NORMAL_HTTPS_PROFILE:JSON.stringify({origin:f.native.origin,caFile:f.native.ca,execPath:f.native.execPath})},steps,timeoutSeconds:12,expectedInputs:0,database:path.join(f.home,'state/controller.sqlite'),output:file+'.terminal',gracefulShutdownSeconds:3}));
 try{
  const result=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:16500,maxBuffer:2**20})).stdout);assert.equal(result.exitCode,stage==='unknown'?2:0);assert.equal(result.stages,steps.length);assert.equal(result.terminalRestored,true);if(held)await assertGone(held.pids);
  const output=await fs.readFile(file+'.terminal','utf8');
  if(!stage){const outcome=output.indexOf('GitHub integration target registered');assert.ok(outcome>=0);assert.equal(output.slice(outcome).includes(activity),false);}
  if(stage==='unknown'){assert.match(output,/INTEGRATION_REGISTRATION_CLEANUP_UNKNOWN/);assert.match(output,/original registration client .*registration-/);assert.ok(output.lastIndexOf('INTEGRATION_REGISTRATION_CLEANUP_UNKNOWN')>output.lastIndexOf('\x1b[?1049l'));}
  const db=new DatabaseSync(path.join(f.home,'state/controller.sqlite'),{readOnly:true});try{assert.equal(db.prepare("SELECT COUNT(*) n FROM effect_targets WHERE json_extract(data,'$.kind')='github-existing-ref'").get().n,stage?0:1);assert.deepEqual(db.prepare('SELECT * FROM works ORDER BY rowid').all(),before);assert.equal(db.prepare('SELECT project FROM conversations WHERE id=?').get(f.conversation).project,null);}finally{db.close();}
  assert.deepEqual(await receiverSnapshot(f.native.receiver),receiver);assert.ok(f.rest.requests.every(row=>row.authorized));f.pass();
 }catch(error){t.diagnostic((await fs.readFile(file+'.terminal','utf8').catch(()=> '')).slice(-4500));throw error;}
});
