import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
const execute=promisify(execFile),git=await fs.realpath((await execute('/usr/bin/which',['git'])).stdout.trim());

for (const locale of ['en','ko']) test('model-free terminal edits conventions and prepares staged Git changes · '+locale,
 {timeout:20000},async t=>{
 const root=await temporaryDirectory('local-terminal');
 const source=path.join(root,'project'),home=path.join(root,'home'),message=path.join(root,'message.txt');
 const file=path.join(root,'terminal.json'),badMessage=path.join(root,'message-before.txt');
 let passed=false;
 t.after(async()=>{
  if(passed)await fs.rm(root,{recursive:true,force:true});
  else t.diagnostic('Retained local terminal fixture '+root);
 });
 await fs.mkdir(source);
 const native=(...args)=>execute(git,args,{cwd:source,timeout:5000,
  env:{PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
 await native('init','-b','feat/local');
 await fs.writeFile(path.join(source,'한글.txt'),'staged source\n');
 await native('add','.');
 await fs.writeFile(message,'feat(local): Keep intent\n\nPRIVATE_LOCAL_MESSAGE_BODY\n',{mode:0o600});
 await fs.writeFile(badMessage,' feat(local): Untrimmed\n\nPRIVATE_LOCAL_UNTRIMMED_BODY\n',{mode:0o600});
 const c=await openController({installationHome:home});
 const args=[];
 try{
  await c.registerProject({id:'p',sourceRoot:source});
  if(locale==='ko'){
   const {conversationId}=c.createConversation({projectId:'p'});
   c.setConversationLanguage({conversationId,expectedGeneration:0,expectedRevision:0,replyLanguage:'ko'});
   c.setDraft({conversationId,expectedRevision:0,text:'KEEP_LOCAL_DRAFT'});
   args.push('conversation','ui','--home',home,'--conversation',conversationId);
  }
 }finally{await c.close();}
 const files=['index','HEAD','config'];
 const originals=await Promise.all(files.map(name=>fs.readFile(path.join(source,'.git',name))));
 const unchanged=['works','runs','role_launches'].map(table=>({sql:'SELECT COUNT(*) FROM '+table,rows:[[0]]}));
 const steps=locale==='en'?[
  {wait:'Model: not selected',send:'/project p\x1b\r'},
  {wait:'Project selected: p',queries:[{sql:'SELECT draft FROM conversation_views',rows:[['']]}],send:'/local\x1b\r'},
  {wait:'Local development',send:'Prepare staged change\r'},
  {wait:'Review local conventions',send:'\x1b'},
  {wait:'Local development',send:'Prepare staged change\r'},
  {wait:'Review local conventions',send:'\r'},
  {wait:'Local conventions · staged only',send:'Cancel editing\r'},
  {wait:'Local development',send:'Prepare staged change\r'},
  {wait:'Review local conventions',send:'\r'},
  {wait:'Local conventions',send:'Allowed branch prefixes\r'},
  {wait:'exact literals',send:'Add literal\r'},
  {wait:'one literal',send:'feat/\r'},
  {wait:'exact literals',send:'Use staged list\r'},
  {wait:'Local conventions',send:'Maximum subject\r'},
  {wait:'leave blank to keep 72',send:'40\r'},
  {wait:'Local conventions',send:'Save staged conventions\r'},
  {wait:'Saved local conventions',send:'\x1b'},
  {wait:'Trusted Git executable',send:'\x15'+git+'\r'},
  {wait:'Owned UTF-8 commit message file',send:path.join(root,'missing-message.txt')+'\r'},
  {wait:'Commit message file is unavailable or unreadable',assertDraft:'/local',send:'\x15'+badMessage+'\r'},
  {wait:'Review another preparation',send:'\r'},
  {wait:'Owned UTF-8 commit message file',send:'\x15'+message+'\r'},
  {wait:'Preparation passed (PASS)',queries:unchanged,send:'\x1b'},
  {wait:'Local development',send:'Inspect Git changes\r'},
  {wait:'Trusted Git executable',send:'\r'},
  {wait:'Local Git observation',send:'\x1b'},
  {wait:'Local development',send:'Close\r'},
  {wait:'INPUT',queries:[{sql:'SELECT draft FROM conversation_views',rows:[['']]}],assertDraft:'',send:'/quit\x1b[27u\r'},
 ]:[
  {wait:'KEEP_LOCAL_DRAFT',send:'\x07/'},
  {wait:'명령',send:'/local\r'},
  {wait:'로컬 개발',send:'로컬 규칙 편집\r'},
  {wait:'로컬 규칙 편집 · 저장 전',send:'허용할 브랜치 접두어\r'},
  {wait:'입력한 값 그대로',send:'값 추가\r'},
  {wait:'값 하나 입력',send:'feat/*\r'},
  {wait:'공백, 제어 문자',send:'\x7f\r'},
  {wait:'항목 0 삭제',send:'편집한 목록 적용\r'},
  {wait:'로컬 규칙 편집 · 저장 전',send:'커밋 제목 최대 길이\r'},
  {wait:'비워 두면 72 유지',send:'400\r'},
  {wait:'앞에 0을 붙이지 않고',send:'\x7f\r'},
  {wait:'로컬 규칙 편집 · 저장 전',send:'편집한 규칙 저장\r'},
  {wait:'저장된 로컬 규칙',send:'\x1b'},
  {wait:'로컬 개발',send:'로컬 규칙 보기\r'},
  {wait:'저장된 로컬 규칙',send:'\x1b'},
  {wait:'로컬 개발',send:'스테이징된 변경 준비\r'},
  {wait:'신뢰할 Git 실행 파일',send:'\x15'+git+'\r'},
  {wait:'내 소유의 UTF-8',send:path.join(root,'missing-message.txt')+'\r'},
  {wait:'커밋 메시지 파일을 열 수 없습니다',send:'\x15'+badMessage+'\r'},
  {wait:'스테이징 준비 다시 검토',send:'\r'},
  {wait:'내 소유의 UTF-8',send:'\x15'+message.slice(0,-7)+'\x1b[200~ag\ne.txt\x1b[201~\r'},
  {wait:'제어 문자나 줄 구분자 없이',assertDraft:'KEEP_LOCAL_DRAFT',queries:unchanged,send:'age.txt\r'},
  {wait:'준비 완료 (PASS)',queries:unchanged,assertDraft:'KEEP_LOCAL_DRAFT',send:'\x1b'},
  {wait:'로컬 개발',send:'닫기\r'},
  {wait:'KEEP_LOCAL_DRAFT',assertDraft:'KEEP_LOCAL_DRAFT',send:'\x07q'}
 ];
 const env={...process.env,HOME:root,GITJIG_HOME:home,PATH:path.dirname(process.execPath),TMPDIR:root,
  TERM:'xterm-256color',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_LOCAL_GIT_BINARY:git};
 const command=[process.execPath,...(process.env.GITJIG_UI_MODULE_GUARD?['--import',process.env.GITJIG_UI_MODULE_GUARD]:[]),
  '--import','./tests/ui/local-no-execution.mjs',process.env.GITJIG_TEST_CLI_ENTRY??'dist/cli/entry.js',...args];
 await fs.writeFile(file,JSON.stringify({command,env,steps,timeoutSeconds:12,expectedInputs:0,
  database:path.join(home,'state/controller.sqlite'),output:file+'.terminal',gracefulShutdownSeconds:3}));
 try{
  const run=await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:15000,maxBuffer:2**20});
  const result=JSON.parse(run.stdout);
  assert.equal(result.exitCode,0);
  assert.equal(result.stages,steps.length);
  assert.equal(result.terminalRestored,true);
  const output=await fs.readFile(file+'.terminal','utf8');
  assert.match(output,locale==='en'?/Failed · Message format/:/실패 · 메시지 형식/);
  assert.match(output,locale==='en'?/Preparation passed \(PASS\)/:/준비 완료 \(PASS\)/);
  if(locale==='ko')assert.doesNotMatch(output,/Save staged conventions|one literal|Add literal|Protected branch names/);
  assert.match(output,/한글.txt/);
  assert.doesNotMatch(output,/PRIVATE_LOCAL_(?:MESSAGE|UNTRIMMED)_BODY/);
  const policy=JSON.parse(await fs.readFile(path.join(home,'config/local-conventions-p.json'),'utf8'));
  assert.equal(policy.revision,1);
  assert.equal(policy.rules.subjectMaxLength,40);
  assert.deepEqual(policy.rules.branchPrefixes,['feat/']);
  for(const [index,name] of files.entries())
   assert.deepEqual(await fs.readFile(path.join(source,'.git',name)),originals[index]);
  passed=true;
 }finally{
  if(!passed)t.diagnostic((await fs.readFile(file+'.terminal','utf8').catch(()=> '')).slice(-14000));
 }
});
