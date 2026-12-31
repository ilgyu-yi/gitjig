/** Selector/command boundary only: fake compiler + harmless Node fixtures; no actual compiler/product/SDK/auth/model/engine suite. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotCheckoutFixtures, compareCheckoutFixtures} from '../../tools/checkout-fixtures.mjs';
import {selectChanged,aliasPlan,requirements,missingPrerequisites,feedbackCommands,parseGitPaths,assertCurrentBundle,feedbackBudgetMs,GROUPS} from '../../tools/verify-changed.mjs';
import {readdirSync} from 'node:fs';

test('novice delivery retains finite model-free source/terminal consumers without engine or paid prerequisites',()=>{
 const plan=aliasPlan('noviceDelivery');assert.deepEqual(requirements(plan),['python']);assert.equal(feedbackBudgetMs(plan),180000);
 const args=feedbackCommands(plan).find(command=>command.kind==='focused').args;
 for(const file of ['tests/ui/source-save-discovery-pty.test.mjs','tests/ui/project-create.test.mjs','tests/controller/reviewed-folder-copy.test.mjs','tests/ui/reviewed-folder-copy-pty.test.mjs','tests/controller/manual-response-policy.test.mjs','tests/controller/ordinary-timeout-wait.test.mjs','tests/controller/nested-ordinary-failure.test.mjs','tests/ui/nested-ordinary-failure.test.mjs','tests/ui/nested-ordinary-failure-pty.test.mjs','tests/ui/folder-copy-compatibility.test.mjs']){
  assert.ok(args.includes(file));const changed=selectChanged([file]);assert.equal(changed.unknown,false);assert.ok(changed.groups.includes('noviceDelivery'));
 }
 for(const helper of ['tests/ui/nested-ordinary-failure-live-child.mjs','tests/helpers/controlled-copy-readiness.mjs','tests/ui/copy-readiness-preload.mjs'])
  assert.deepEqual(selectChanged([helper]).groups,['noviceDelivery']);
});
test('checkout fixture observation preserves existing roots and never follows a linked namespace', async t => {
 const fs=await import('node:fs/promises'),path=await import('node:path');
 const {temporaryDirectory}=await import('../helpers/temporary-directory.mjs');
 const root=await temporaryDirectory('hygiene-observation');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const absent=snapshotCheckoutFixtures(root);assert.deepEqual(absent,{root:null,entries:[]});
 const fixtures=path.join(root,'.runtime-fixtures');await fs.mkdir(fixtures);assert.equal(compareCheckoutFixtures(absent,snapshotCheckoutFixtures(root)).outcome,'RESIDUE');await fs.mkdir(path.join(fixtures,'legacy'));
 const baseline=snapshotCheckoutFixtures(root);await fs.writeFile(path.join(fixtures,'legacy','nested'),'retained');
 assert.equal(compareCheckoutFixtures(baseline,snapshotCheckoutFixtures(root)).outcome,'CLEAN','Nested mutation is outside the declared observation');
 await fs.symlink('cycle',path.join(fixtures,'cycle'));
 const report=compareCheckoutFixtures(baseline,snapshotCheckoutFixtures(root));assert.equal(report.outcome,'RESIDUE');assert.deepEqual(report.entries.map(entry=>entry.name),['cycle']);
 await fs.rename(fixtures,path.join(root,'original'));await fs.symlink('original',fixtures);
 assert.throws(()=>snapshotCheckoutFixtures(root),/ordinary.*directory/);
});

for(const mode of ['build','functional','failed','unavailable'])test('actual feedback keeps separate command and checkout hygiene outcomes: '+mode, async t => {
 const fs=await import('node:fs/promises'),path=await import('node:path'),{execFile}=await import('node:child_process'),{promisify}=await import('node:util');
 const {temporaryDirectory}=await import('../helpers/temporary-directory.mjs');
 const root=await temporaryDirectory('feedback-hygiene');let retained;
 t.after(async()=>{await fs.rm(root,{recursive:true,force:true});if(retained)await fs.rm(retained,{recursive:true,force:true});});
 const fixtureRoot=path.join(root,'.runtime-fixtures'),legacy=path.join(fixtureRoot,'legacy'),fresh=path.join(fixtureRoot,'fresh'),marker=path.join(root,'commands');
 await fs.mkdir(legacy,{recursive:true});await fs.writeFile(path.join(legacy,'original'),'keep');
 const residue=`fs.mkdirSync(${JSON.stringify(fresh)},{recursive:true});`;
 await fs.mkdir(path.join(root,'tools'));
 const build=`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(marker)},'BUILD\\n');`+(mode==='build'?residue:mode==='unavailable'?`fs.renameSync(${JSON.stringify(fixtureRoot)},${JSON.stringify(fixtureRoot+'-original')});fs.symlinkSync(${JSON.stringify(fixtureRoot+'-original')},${JSON.stringify(fixtureRoot)});`:'');
 await fs.writeFile(path.join(root,'tools/build.mjs'),build);
 const focused=feedbackCommands(aliasPlan('sourceOwnerMetadata')).find(command=>command.kind==='focused');
 await fs.mkdir(path.join(root,'tests/normal-hosted'),{recursive:true});await fs.writeFile(path.join(root,'tests/normal-hosted/no-external.mjs'),'');
 for(const file of focused.args.filter(arg=>arg.endsWith('.test.mjs'))){await fs.mkdir(path.dirname(path.join(root,file)),{recursive:true});await fs.writeFile(path.join(root,file),`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(marker)},'FOCUSED\\n');${residue}`+(mode==='failed'?"console.error('ORIGINAL_FUNCTIONAL_FAILURE');process.exit(7);":''));}
 let failure;try{await promisify(execFile)(process.execPath,[new URL('../../tools/verify-changed.mjs',import.meta.url).pathname,'--group','sourceOwnerMetadata'],{cwd:root,env:{PATH:'/usr/bin:/bin'},timeout:15000});}catch(error){failure=error;}
 assert.equal(failure?.code,2);assert.match(failure.stderr,/checkout hygiene/);assert.doesNotMatch(failure.stdout,/SELECTED_COMMANDS_COMPLETED/);
 retained=/retained ([^;\n]+)/u.exec(failure.stderr)[1];
 const observations=JSON.parse(await fs.readFile(path.join(retained,'checkout-fixtures.json'),'utf8')).observations;
 assert.equal(observations.at(-1).outcome,mode==='unavailable'?'UNAVAILABLE':'RESIDUE');
 const results=JSON.parse(await fs.readFile(path.join(retained,'results.json'),'utf8'));
 if(mode==='failed'){assert.notEqual(results.at(-1).exitCode,0);assert.match(await fs.readFile(path.join(retained,'focused.log'),'utf8'),/ORIGINAL_FUNCTIONAL_FAILURE/);}
 else assert.ok(results.every(result=>result.exitCode===0));
 if(mode==='build'||mode==='unavailable')assert.equal((await fs.readFile(marker,'utf8')).trim(),'BUILD');
 else assert.ok((await fs.readFile(marker,'utf8')).includes('FOCUSED'));
 assert.equal(await fs.readFile(path.join(legacy,'original'),'utf8'),'keep');
 if(mode!=='unavailable'){assert.ok((await fs.stat(fresh)).isDirectory());assert.deepEqual(observations.at(-1).entries.map(entry=>entry.name),['fresh']);}
});
test('shared fixture storage selects all migrated consumers without an engine prerequisite',()=>{
 const plan=selectChanged(['tests/helpers/temporary-directory.mjs']);
 assert.deepEqual(new Set(plan.groups),new Set(['unit','ui','runtimePreparation','sdk','sourceNpm']));assert.ok(!requirements(plan).includes('engine'));
 const args=feedbackCommands(plan).find(command=>command.kind==='focused').args;
 for(const file of ['tests/developer/temporary-directory.test.mjs','tests/app/startup.test.mjs','tests/ui/runtime-preparation.test.mjs','tests/app/bridge-models.test.mjs'])assert.ok(args.includes(file));
 assert.deepEqual(selectChanged(['tools/checkout-fixtures.mjs']).groups,selectChanged(['tools/verify-changed.mjs']).groups);
 const physical=selectChanged(['tests/ui/managed-change-runtime.test.mjs']);
 assert.ok(physical.groups.includes('roleEvidence'));
 assert.ok(missingPrerequisites(physical,{}).some(message=>message.startsWith('GITJIG_RUNTIME_FIXTURE_ROOT:')));
});
test('owner runtime preparation selects its terminal and packed consumers without requiring a physical engine',()=>{
 for(const file of ['tests/app/runtime-operator-environment-worker.mjs','tests/ui/contextual-recovery.test.mjs','tests/installation/bootstrap-interactive.test.mjs','runtime/setup.mjs','src/ui/preparation-progress.ts','tests/ui/runtime-preparation-pty.test.mjs','tests/installation/installer-interactive.test.mjs','tests/installation/runtime-preparation-package.test.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('runtimePreparation'));
  assert.ok(!requirements(plan).includes('engine'));assert.equal(feedbackBudgetMs(plan),file==='runtime/setup.mjs'?3300000:2820000);
  const focused=feedbackCommands(plan).filter(c=>c.kind==='focused');
  for(const consumer of ['tests/ui/contextual-recovery.test.mjs','tests/installation/bootstrap-interactive.test.mjs','tests/ui/runtime-preparation-pty.test.mjs','tests/installation/installer-interactive.test.mjs','tests/installation/runtime-preparation-package.test.mjs'])assert.equal(focused.flatMap(c=>c.args).filter(a=>a===consumer).length,1);
 }
});
test('declared SQLite/adapter/role owners select their genuine finite consumers once',()=>{
 assert.deepEqual(selectChanged(['src/controller/store.ts']).groups,['unit','sourcePreviewNative']);
 const publication=selectChanged(['src/controller/publication.ts']);assert.ok(publication.groups.includes('publication')&&publication.groups.includes('platform'));assert.equal(publication.unknown,false);
 const role=selectChanged(['src/controller/selected-review-evidence.ts']);assert.ok(role.groups.includes('roleEvidence'));assert.ok(requirements(role).includes('engine'));
 const adapter=selectChanged(['src/workflow/adapter.ts']);assert.ok(adapter.groups.includes('workflowAdapter'));const adapterCommands=feedbackCommands(adapter);assert.ok(adapterCommands.some(c=>c.args.includes('tests/workflow/adapter.test.mjs')&&c.args.includes('tests/workflow/adapter-http.test.mjs')));
 for(const file of ['src/pi/native-process.ts','src/pi/native-guardian.ts','src/pi/native-owner-records.ts']){const native=selectChanged([file]);assert.ok(native.groups.includes('nativeOwner'));const command=feedbackCommands(native).find(c=>c.kind==='focused');assert.ok(command.args.includes('tests/pi/native-owner-current-sdk.test.mjs')&&command.args.includes('tests/pi/native-owner-current-death.test.mjs'));}
 for(const file of ['runtime/Dockerfile','runtime/Dockerfile.dockerignore','runtime/io-helper.mjs']){const recipe=selectChanged([file]);assert.equal(recipe.unknown,false);assert.ok(recipe.groups.includes('runtime'));assert.ok(requirements(recipe).includes('engine'));}
 const ui=selectChanged(['src/ui/native-pane.ts']);assert.ok(ui.groups.includes('ui'));const c=feedbackCommands(ui);assert.equal(c.filter(x=>x.kind==='build').length,1);assert.ok(c[1].args.includes('tests/ui/dialog-pty.test.mjs'));assert.equal(new Set(c[1].args.slice(5)).size,c[1].args.slice(5).length);
});
test('coordination changes include actual MCP regression in focused developer feedback',()=>{
 const source='src/pi/coordination.ts',regression='tests/pi/coordination-mcp-schema.test.mjs';
 for(const files of [[source],[regression],[source,regression]]){
  const plan=selectChanged(files);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('sdk'));
  const commands=feedbackCommands(plan),focused=commands.filter(c=>c.kind==='focused');assert.equal(focused.length,1);
  assert.equal(focused[0].args.filter(arg=>arg===regression).length,1,'Real MCP consumer is selected once for source or regression edits');
  assert.ok(focused[0].args.includes('tests/pi/session.test.mjs'));assert.ok(focused[0].args.includes('tests/pi/request-boundary.test.mjs'));
  assert.equal(commands.filter(c=>c.kind==='build').length,1);assert.ok(plan.groups.includes('runtime')&&plan.groups.includes('integrated'),'Existing Pi boundary requirements remain selected');
 }
});
test('unknown/shared/multiple-owner and Pi host changes require genuine fresh installed integration; missing prerequisites hold before execution',()=>{
 for(const files of [['src/new-owner/file.ts'],['src/app/startup.ts'],['tests/app/unknown-startup.test.mjs'],['package-lock.json'],['src/controller/store.ts','src/ui/native-pane.ts'],['src/pi/claude-host.ts']]){
  const p=selectChanged(files);assert.ok(p.groups.includes('integrated'));const c=feedbackCommands(p),kinds=c.map(x=>x.kind);assert.ok(kinds.indexOf('activation')<kinds.indexOf('workflow'));assert.ok(kinds.includes('integration')&&kinds.includes('claude-foundation'));assert.equal(kinds.filter(x=>x==='build').length,1);
  const missing=missingPrerequisites(p,{});assert.ok(missing.some(s=>s.includes('GITJIG_BUNDLE_RECEIPT')));assert.ok(missing.some(s=>s.includes('GITJIG_DOCKER_CONTEXT')));assert.ok(missing.some(s=>s.includes('GITJIG_RUNTIME_IMAGE')));
 }
});
test('integrated activation needs an engine-visible home while standalone activation stays host-only',async t=>{
 const integrated=aliasPlan('acceptance'),standalone=aliasPlan('install');
 for(const name of ['GITJIG_RUNTIME_FIXTURE_ROOT','GITJIG_DOCKER_CONFIG_DIRECTORY']){
  assert.ok(missingPrerequisites(integrated,{}).some(message=>message.startsWith(name+':')));
  assert.ok(!missingPrerequisites(standalone,{}).some(message=>message.startsWith(name+':')));
 }
 const fs=await import('node:fs/promises'),path=await import('node:path');
 const {temporaryDirectory}=await import('../helpers/temporary-directory.mjs');
 const {sharedInstallationParent}=await import('../../tools/verify-changed.mjs');
 const evidence=await temporaryDirectory('feedback-host'),shared=await temporaryDirectory('feedback-engine');
 t.after(async()=>{await fs.rm(evidence,{recursive:true,force:true});await fs.rm(shared,{recursive:true,force:true});});
 const env={GITJIG_RUNTIME_FIXTURE_ROOT:shared,GITJIG_INSTALL_PARENT:'/untrusted'};
 assert.equal(await sharedInstallationParent(standalone,env),undefined);
 assert.equal(await sharedInstallationParent(integrated,env),shared);
 assert.equal(await sharedInstallationParent({groups:['install','integrated']},env),shared);
 const alias=path.join(evidence,'linked');
 await fs.symlink(shared,alias);
 await assert.rejects(sharedInstallationParent(integrated,{GITJIG_RUNTIME_FIXTURE_ROOT:alias}),/canonical/);
 await fs.chmod(shared,0o755);
 await assert.rejects(sharedInstallationParent(integrated,env),/private/);
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');
 const script=new URL('../../tools/verify-changed.mjs',import.meta.url).pathname;
 await assert.rejects(promisify(execFile)(process.execPath,[script,'--group','acceptance','--plan'],{
  cwd:evidence,env:{PATH:'/usr/bin:/bin',...env},timeout:5000
 }),error=>error.code===2&&JSON.parse(error.stdout).missingPrerequisites.some(s=>s.includes('GITJIG_RUNTIME_FIXTURE_ROOT: expected')));
 assert.deepEqual(await fs.readdir(shared),[]);
});
test('Hosting inspections, preflights, registration and contribution reads select their own checks without external prerequisites',()=>{
 const identity='tests/platform/repository-identity.test.mjs',catalogue='tests/contributions/catalogue.test.mjs';
 const inspect='tests/platform/github-inspect.test.mjs',read='tests/platform/github-read.test.mjs';
 const native=['tests/platform/repository-inspect-http.test.mjs','tests/platform/repository-configuration.test.mjs','tests/platform/native-protection-creation.test.mjs',
  'tests/platform/capability-http.test.mjs','tests/platform/publication-session.test.mjs','tests/platform/configuration-mutation.test.mjs'];
 for(const file of ['src/platform/repository-identity.ts','src/platform/github-contributions.ts','src/platform/github-transport.ts','src/controller/contributions.ts','src/platform/github-inspect.ts','src/platform/github-read-client.ts','src/platform/repository-inspect.ts','src/platform/repository-inspect-transport.ts','src/platform/repository-configuration.ts',identity,catalogue,inspect,read,...native]){
  const plan=selectChanged([file]);
  assert.equal(plan.unknown,false,file);
  assert.ok(plan.groups.includes('platform'),file);
  if(file==='src/controller/contributions.ts')assert.ok(plan.groups.includes('unit'));
  assert.deepEqual(requirements(plan),[],file);
  const focused=feedbackCommands(plan).find(c=>c.kind==='focused');
  for(const check of [identity,catalogue,inspect,read,...native,'tests/cli/contributions.test.mjs','tests/platform/github-tls.test.mjs','tests/platform/publication-http.test.mjs','tests/platform/configuration-http.test.mjs','tests/platform/policy-http.test.mjs']){
   assert.equal(focused.args.filter(arg=>arg===check).length,1,file+' must select '+check+' once');
  }
 }
});
test('limit consumers select their controller, transport, recovery and observation regressions on their own',()=>{
 const configuration=['configuration-preview','configuration-observation','configuration-apply','configuration-boundaries',
  'configuration-guidance','configuration-recovery','native-configuration','native-protection-creation'].map(name=>'tests/controller/'+name+'.test.mjs');
 const publication=['tests/controller/publication-agent.test.mjs','tests/controller/application-effect-model.test.mjs'];
 const coordination='tests/controller/context-coordination.test.mjs';
 const observation='tests/app/native-observation.test.mjs';
 for (const [sources,checks] of [
  [['src/controller/configuration.ts','src/platform/github-configuration.ts','src/platform/repository-configuration.ts',
    'src/platform/github-transport.ts','tests/platform/repository-configuration-fixture.mjs',...configuration],
   [...configuration,'tests/platform/repository-configuration.test.mjs','tests/platform/native-protection-creation.test.mjs']],
  [['src/controller/publication.ts','src/platform/github-publication.ts','src/platform/github-publication-session.ts',
    'src/platform/github-transport.ts','src/platform/github-capability.ts','tests/controller/publication-agent.test.mjs'],publication],
  [['src/controller/hostedintegration.ts','src/controller/effects.ts','src/effects/native-git.ts','tests/controller/hosted-integration-fixture.mjs'],
   ['tests/controller/synchronized-publication.test.mjs','tests/ui/integration-send-hosted.test.mjs']],
  [['src/controller/work-recovery.ts','src/controller/context-coordination.ts','src/ui/readiness-commands.ts',coordination],[coordination]],
  [['src/ui/native-dialogs.ts','tests/ui/native.test.mjs'],['tests/ui/native.test.mjs']],
  [['src/execution/native-observation.ts','src/app/operational-limits.ts',observation],[observation]],
 ]) for(const file of sources){
  const args=feedbackCommands(selectChanged([file])).flatMap(command=>command.args);
  for(const check of checks) assert.equal(args.filter(arg=>arg===check).length,1,file+' must select '+check+' once');
 }
});
test('repo track exit status reaches the CLI for a single owner and for mixed changes',()=>{
 const cli='tests/cli/contributions.test.mjs';
 for(const files of [[cli],['src/cli/main.ts'],['src/cli/main.ts','src/controller/contributions.ts',cli]]){
  const plan=selectChanged(files);
  assert.equal(plan.unknown,false);
  const focused=feedbackCommands(plan).find(c=>c.kind==='focused');
  for(const consumer of [cli,'tests/ui/contribution-actions.test.mjs'])
   assert.equal(focused.args.filter(f=>f===consumer).length,1,consumer);
 }
});
test('generated output is excluded but unknown executable helpers require conservative coverage',()=>{
 const p=selectChanged(['.runtime-fixtures/task/raw.json','dist/cli/main.js','node_modules/fixture/index.js']);assert.deepEqual(p.groups,[]);assert.equal(p.excluded.length,3);assert.ok(p.excluded.every(x=>x.reason.length>30));
 const helper=selectChanged(['tools/new-consumer.mjs']);assert.equal(helper.unknown,true);assert.ok(helper.groups.includes('integrated'));
});
test('NUL Git paths preserve spaces/newlines/deletions; aliases have one build and no caller live installed receipt route',()=>{
 assert.deepEqual(parseGitPaths(Buffer.from('src/controller/store.ts\0tests/a b\nc.test.mjs\0')),['src/controller/store.ts','tests/a b\nc.test.mjs']);assert.throws(()=>parseGitPaths(Buffer.from('../escape\0')));assert.throws(()=>parseGitPaths(Buffer.from([255,0])));
 for(const name of ['unit','ui','platform','acceptance','install'])assert.equal(feedbackCommands(aliasPlan(name)).filter(x=>x.kind==='build').length,1);
 assert.throws(()=>aliasPlan('arbitrary'));assert.equal(missingPrerequisites(aliasPlan('unit'),{}).length,0);assert.ok(missingPrerequisites(aliasPlan('install'),{GITJIG_INSTALL_RECEIPT:'/a/live/home.json'}).length>0);
});

test('actual filesystem bundle guard rejects stale source/dist/package/lock/criteria before any activation',async()=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{createHash}=await import('node:crypto');
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-verify-changed-bundle-'))),current=path.join(base,'current'),frozen=path.join(base,'frozen'),bundle=path.join(base,'bundle'),payload=path.join(bundle,'payload');
 const hash=b=>createHash('sha256').update(b).digest('hex');
 try{
  for(const root of [current,frozen,payload]){await fs.mkdir(path.join(root,'dist'),{recursive:true});await fs.mkdir(path.join(root,'docs'));await fs.mkdir(path.join(root,'runtime'));if(root!==payload){await fs.mkdir(path.join(root,'src'));await fs.writeFile(path.join(root,'src/a.ts'),'const a=1;');}}
  const files=['package.json','package-lock.json','MISSION.md','PRINCIPLES.md','DESIGN.md','CONTRACTS.md','README.md','THIRD_PARTY_NOTICES.md','docs/providers.md','runtime/Dockerfile','runtime/Dockerfile.dockerignore','runtime/io-helper.mjs','LICENSE','dist/a.js'],assets=[];
  for(const file of files){for(const root of [current,frozen,payload])await fs.writeFile(path.join(root,file),'FIXED:'+file);assets.push({path:file,kind:'file',sha256:hash('FIXED:'+file)});}
  const criteria=Object.fromEntries(['MISSION.md','PRINCIPLES.md','DESIGN.md','CONTRACTS.md'].map(file=>[file,hash('FIXED:'+file)]));await fs.writeFile(path.join(bundle,'bundle.json'),JSON.stringify({payloadId:'a'.repeat(64),assets,source:{lockSha256:hash('FIXED:package-lock.json'),criteria}}));const receipt=path.join(base,'receipt.json');await fs.writeFile(receipt,JSON.stringify({destination:bundle,payloadId:'a'.repeat(64)}));assert.equal(assertCurrentBundle(current,frozen,receipt).payloadId,'a'.repeat(64));
  for(const file of ['src/a.ts','dist/a.js','package.json','package-lock.json','MISSION.md','LICENSE','THIRD_PARTY_NOTICES.md','docs/providers.md','runtime/Dockerfile','runtime/Dockerfile.dockerignore','runtime/io-helper.mjs']){const original=await fs.readFile(path.join(current,file));await fs.writeFile(path.join(current,file),'CHANGED');assert.throws(()=>assertCurrentBundle(current,frozen,receipt),/STALE_OR_UNBOUND_BUNDLE/);await fs.writeFile(path.join(current,file),original);}
  await fs.writeFile(path.join(current,'CONTRIBUTING.md'),'CONTRIBUTOR_ONLY_CHANGE');assert.equal(assertCurrentBundle(current,frozen,receipt).payloadId,'a'.repeat(64),'Nonshipped contributor instructions are not payload inputs');
  await fs.writeFile(path.join(payload,'dist/a.js'),'CORRUPTED');assert.throws(()=>assertCurrentBundle(current,frozen,receipt),/STALE_OR_UNBOUND_BUNDLE/);
 }finally{await fs.rm(base,{recursive:true,force:true});}
});

test('real CLI missing integration prerequisites refuses before even a harmless build canary',async()=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{execFile}=await import('node:child_process'),{promisify}=await import('node:util');const execute=promisify(execFile);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-verify-changed-no-build-')),marker=path.join(root,'BUILD_RAN');
 try{await fs.mkdir(path.join(root,'tools'),{recursive:true});await fs.writeFile(path.join(root,'tools/build.mjs'),`import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(marker)},'unexpected')`);let error;
  try{await execute(process.execPath,[new URL('../../tools/verify-changed.mjs',import.meta.url).pathname,'--group','acceptance'],{cwd:root,env:{PATH:'/usr/bin:/bin'},timeout:5000});}catch(e){error=e;}
  assert.equal(error?.code,2);const observation=JSON.parse(error.stdout);assert.ok(observation.missingPrerequisites.some(x=>x.includes('GITJIG_BUNDLE_RECEIPT')));await assert.rejects(fs.stat(marker),e=>e.code==='ENOENT');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});


test('actual unit CLI completes a fake build and harmless focused fixtures without any bundle operand',async()=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{execFile}=await import('node:child_process'),{promisify}=await import('node:util');const execute=promisify(execFile);
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-verify-changed-unit-'))),marker=path.join(root,'observed.jsonl');let retained;
 try{
  await fs.mkdir(path.join(root,'tools'),{recursive:true});await fs.writeFile(path.join(root,'tools/build.mjs'),`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(marker)},'BUILD\\n')`);
  const testFiles=feedbackCommands(aliasPlan('unit')).flatMap(command=>command.args.filter(arg=>arg.endsWith('.test.mjs')));await fs.mkdir(path.join(root,'tests/normal-hosted'),{recursive:true});await fs.writeFile(path.join(root,'tests/normal-hosted/no-external.mjs'),'// harmless empty fixture import; no product or network\n');
  for(const file of testFiles){await fs.mkdir(path.dirname(path.join(root,file)),{recursive:true});await fs.writeFile(path.join(root,file),`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(marker)},'FOCUSED\\n');`);}
  const result=await execute(process.execPath,[new URL('../../tools/verify-changed.mjs',import.meta.url).pathname,'--group','unit'],{cwd:root,env:{PATH:'/usr/bin:/bin'},timeout:10000});assert.match(result.stdout,/SELECTED_COMMANDS_COMPLETED/);assert.deepEqual((await fs.readFile(marker,'utf8')).trimEnd().split('\n'),['BUILD',...testFiles.map(()=> 'FOCUSED')]);assert.doesNotMatch(result.stdout,/STALE_OR_UNBOUND_BUNDLE/);
  const completion=JSON.parse(result.stdout.trim().split('\n').at(-1));retained=await fs.realpath(completion.retained);
  assert.ok(retained!==root&&!retained.startsWith(root+path.sep));assert.equal((await fs.stat(retained)).mode&0o077,0);
  await fs.access(path.join(retained,'results.json'));await assert.rejects(fs.lstat(path.join(root,'.runtime-fixtures')),{code:'ENOENT'});
  const before=await fs.readFile(marker);const inside=path.join(root,'temporary');await fs.mkdir(inside);
  await assert.rejects(execute(process.execPath,[new URL('../../tools/verify-changed.mjs',import.meta.url).pathname,'--group','unit'],{cwd:root,env:{PATH:'/usr/bin:/bin',TMPDIR:inside},timeout:10000}),/TMPDIR outside the checkout/);
  assert.deepEqual(await fs.readFile(marker),before);

 }finally{await fs.rm(root,{recursive:true,force:true});if(retained)await fs.rm(retained,{recursive:true,force:true});}
});

test('actual CLI fixed Docker executable refusal occurs before fake build despite a complete declared engine environment',async()=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{execFile}=await import('node:child_process'),{promisify}=await import('node:util');const execute=promisify(execFile);
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-verify-changed-docker-'))),marker=path.join(root,'BUILD_RAN');
 try{
  await fs.mkdir(path.join(root,'tools'),{recursive:true});await fs.writeFile(path.join(root,'tools/build.mjs'),`import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(marker)},'unexpected')`);
  const receipt=path.join(root,'bundle-receipt.json'),source=path.join(root,'frozen'),preload=path.join(root,'missing-docker.mjs');await fs.writeFile(receipt,'{}');await fs.mkdir(source);
  await fs.writeFile(preload,`import fs from 'node:fs';const original=fs.accessSync;fs.accessSync=function(file,...args){if(file==='/opt/homebrew/bin/docker'){const error=Error('fixture missing executable');error.code='ENOENT';throw error;}return original.call(this,file,...args);};`);
  let error;try{await execute(process.execPath,['--import',preload,new URL('../../tools/verify-changed.mjs',import.meta.url).pathname,'--group','acceptance'],{cwd:root,env:{PATH:'/usr/bin:/bin',GITJIG_DOCKER_BINARY:'/opt/homebrew/bin/docker',GITJIG_DOCKER_CONTEXT:'colima-gitjig-dev',GITJIG_RUNTIME_IMAGE:'sha256:'+'a'.repeat(64),GITJIG_BUNDLE_RECEIPT:receipt,GITJIG_BUNDLE_SOURCE_ROOT:source},timeout:5000});}catch(e){error=e;}
  assert.equal(error?.code,2);const observation=JSON.parse(error.stdout);assert.ok(observation.missingPrerequisites.some(x=>x.includes('/opt/homebrew/bin/docker executable unavailable before build')));await assert.rejects(fs.stat(marker),e=>e.code==='ENOENT');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('standalone UI and usability rosters run two isolated files at once and combined lanes remain serial',()=>{
 for(const group of ['ui','usabilityJourneys']){
  const focused=feedbackCommands(aliasPlan(group)).find(c=>c.kind==='focused');
  assert.ok(focused.args.includes('--test-concurrency=2'));
  assert.deepEqual(focused.args.filter(arg=>arg.endsWith('.test.mjs')),[...new Set(GROUPS[group].tests)].sort());
  const combined=feedbackCommands({groups:[group,'unit']}).find(c=>c.kind==='focused');
  assert.ok(combined.args.includes('--test-concurrency=1'));assert.ok(!combined.args.includes('--test-concurrency=2'));
 }
 const unit=feedbackCommands(aliasPlan('unit')).find(c=>c.kind==='focused');assert.ok(unit.args.includes('--test-concurrency=1'));
});

const integrationJourney = ['git','integrationInitialization','integrationPreparation','integrationRead','integrationSend'];
const installedCommandsMs = 5 * 150_000;
const assignmentRecoveryMs = 360_000;
const allFocusedMs = 31_320_000 + assignmentRecoveryMs + 180_000;
const allCommandsMs = allFocusedMs + 600_000 + 600_000 + 600_000 + installedCommandsMs;

test('every serial group contributes its own time once, including previously shared consumers',()=>{
 const focused=groups=>feedbackCommands({groups}).find(c=>c.kind==='focused');
 const solo=group=>focused([group])?.timeoutMs??0;
 const all=Object.keys(GROUPS);
 for(const group of all.filter(g=>GROUPS[g].tests.length)){
  assert.ok(Number.isSafeInteger(solo(group))&&solo(group)>=60_000,group);
  const combined=focused(['unit',group,group]);
  assert.equal(combined.timeoutMs,solo('unit')+(group==='unit'?0:solo(group)),group);
  const files=combined.args.filter(arg=>arg.endsWith('.test.mjs'));
  assert.equal(files.length,new Set(files).size,group);
 }
 for(const [group,seconds] of Object.entries({assignmentResultMetadata:120,scopeAbsence:180,bridgeSetup:120,
  lifecycleConvergence:180,roleEvidence:600,integrationSend:600,integrationStart:240,runtimePreparation:420,mergeCore:240,
  assignmentRecovery:360,contextAssignmentRecovery:240,integrationLineageRenewal:120,ordinaryAdmissionRecovery:120,
  sourceSnapshotNative:180,goalOwnerEntry:120,integrationInitialization:120}))
  assert.equal(solo(group),seconds*1000,group);
 assert.equal(focused(selectChanged(['src/controller/historical-grant.ts']).groups).timeoutMs,240_000);
 assert.equal(focused(all).timeoutMs,all.reduce((total,g)=>total+solo(g),0)+180_000);
 assert.equal(focused([...all,...all].reverse()).timeoutMs,focused(all).timeoutMs);
});

test('installed journeys allow every serial case to finish plus startup and cleanup', () => {
 const casesByGroup = {
  contextAssignmentAbrupt: [240, 240],
  goalAnswerInstalled: [180, 180],
  goalEndpointInstalled: [240, 240],
  localEvidenceRuntime: [90, 300], localInstalled: [300], installerHandoffInstalled: [420],
  repositoryGovernanceInstalled: [300], repositoryLocalInstalled: [420], sourceNpmInstalled: [720],
  sourceDiscoveryInstalled: [540], sourceSaveInstalled: [540],
  managedFirstWorkInstalled: [360, 240, 180, 180, 120, 120],
  mergeInstalled: [240, 180],
 };
 for (const [group, cases] of Object.entries(casesByGroup)) {
  const focused = feedbackCommands({groups: [group]}).find(c => c.kind === 'focused');
  assert.equal(focused.timeoutMs, (60 + cases.reduce((sum, n) => sum + n, 0)) * 1000, group);
 }
});

test('installed local history is reachable without engine setup and shares the actual bilingual UI boundaries',()=>{
 const local='tests/installation/local.test.mjs', runtime='tests/ui/local-check-result-runtime.test.mjs';
 const files=plan=>feedbackCommands(plan).find(c=>c.kind==='focused').args.filter(f=>f.endsWith('.test.mjs'));
 for(const input of [local,'tests/installation/local-seed.mjs']){
  const plan=selectChanged([input]);
  assert.deepEqual(plan.groups,['localInstalled'],input);
  assert.deepEqual(files(plan),[local]);
  assert.deepEqual(new Set(requirements(plan)),new Set(['python','git','npmCache']));
  assertMissingOfflineCache(plan);
 }
 assert.deepEqual(files(aliasPlan('localInstalled')),[local]);
 assert.deepEqual(files(selectChanged([runtime])),[runtime]);
 for(const input of ['src/cli/main.ts','src/controller/local-checks.ts','src/controller/local-candidate.ts',
     'src/controller/local-evidence.ts','tests/installation/offline-source-fixture.mjs']){
  assert.equal(files(selectChanged([input])).filter(f=>f===local).length,1,input);
 }
 for(const input of ['src/ui/locales/en.ts','src/ui/locales/ko.ts']){
  const plan=selectChanged([input]);
  assert.equal(files(plan).filter(f=>f===local).length,1,input);
  assert.ok(!requirements(plan).includes('engine'),input);
 }
 for(const input of ['src/ui/local-commands.ts','src/ui/local-check-commands.ts','src/ui/local-check-result.ts',
     'src/ui/local-evidence-commands.ts','tests/cli/fork-ui-pty.py']){
  const plan=selectChanged([input]);
  assert.equal(plan.unknown,false,input);
  for(const testFile of [local,runtime])assert.equal(files(plan).filter(f=>f===testFile).length,1,input);
 }
});

test('local Git, readback and recovery edits run their own consumers with the right prerequisites', () => {
 const focused = path => feedbackCommands(selectChanged([path])).find(c => c.kind === 'focused').args;
 for (const file of [
  'tests/ui/configuration-inspection.test.mjs', 'tests/controller/effect-fast.test.mjs',
  'tests/cli/local-conventions.test.mjs', 'tests/cli/local-git.test.mjs',
  'tests/cli/local-inspect.test.mjs', 'tests/cli/local-integration-mode.test.mjs',
  'tests/controller/local-candidate.test.mjs', 'tests/controller/local-evidence.test.mjs',
  'tests/controller/check-output-recovery.test.mjs', 'tests/controller/criteria-refresh-runtime.test.mjs',
  'tests/controller/governed-reentry-runtime.test.mjs', 'tests/controller/producer-diagnosis-runtime.test.mjs',
 ]) {
  const plan=selectChanged([file]);
  assert.ok(!plan.unknown && !plan.crosscut && !plan.groups.includes('integrated'),file);
  assert.equal(focused(file).filter(f => f === file).length, 1, file);
  assert.equal(requirements(plan).includes('engine'), file.endsWith('-runtime.test.mjs'), file);
 }
 for (const path of ['src/controller/local-git.ts','src/controller/local-preparation.ts',
     'src/controller/local-candidate.ts','tests/controller/local-evidence-fixture.mjs','src/cli/main.ts']) {
  const args=focused(path);
  for (const f of ['tests/cli/local-git.test.mjs','tests/controller/local-candidate.test.mjs']) assert.ok(args.includes(f),path);
  assert.ok(requirements(selectChanged([path])).includes('git'),path);
 }
 const worker='tests/controller/governed-reentry-runtime-worker.mjs';
 assert.ok(focused(worker).includes('tests/controller/governed-reentry-runtime.test.mjs'));
 assert.ok(!focused(worker).includes(worker));
 assert.deepEqual(requirements(selectChanged([worker])),['engine','runtimeStorage']);
 assert.deepEqual(requirements({groups:['runtime']}),['engine','runtimeStorage']);
 assert.deepEqual(requirements(selectChanged(['tests/controller/check-output-recovery.test.mjs'])),[]);
 assert.deepEqual(requirements(aliasPlan('unit')),[]);
});

test('the combined owner answer and recovery plan funds both installed journeys before activation', () => {
 const files = ['tests/installation/goal-owner-input.test.mjs', 'tests/installation/managed-agent-recovery.test.mjs'];
 const plan = selectChanged(files), commands = feedbackCommands(plan);
 const focused = commands.find(command => command.kind === 'focused');
 assert.deepEqual(focused.args.filter(arg => arg.endsWith('.test.mjs')), files);
 assert.ok(focused.args.includes('--test-concurrency=1'));
 assert.equal(focused.timeoutMs, 180_000 + 420_000 + 300_000);
 assert.equal(feedbackBudgetMs(plan), focused.timeoutMs + 5 * 150_000);
 assert.deepEqual(feedbackCommands(selectChanged([...files].reverse())), commands);
});

test('adding the full Git journey retains separate work and never duplicates the serial roster', () => {
 const focusedMs = groups => feedbackCommands({groups}).find(c => c.kind === 'focused').timeoutMs;
 for (const controls of [[], ['integrated'], ['hostedNative'], ['unit','integrated','hostedNative']]) {
  const groups = [...integrationJourney, ...controls];
  assert.equal(focusedMs([...groups, 'goalAnswerInstalled']), focusedMs(groups) + 420_000);
  assert.equal(focusedMs([...groups, 'managedAgentRecoveryInstalled']), focusedMs(groups) + 300_000);
 }
 const all = Object.keys(GROUPS), withoutIntegration = all.filter(group => group !== 'integrated');
 const files = groups => feedbackCommands({groups}).find(c => c.kind === 'focused').args;
 assert.deepEqual(files(all), files(withoutIntegration));
 assert.ok(focusedMs(all) >= focusedMs(withoutIntegration));
 assert.ok(focusedMs(all) >= focusedMs(all.filter(group => group !== 'git')));
 assert.equal(focusedMs([...all, ...all]), focusedMs(all));
});

test('aggregate feedback covers each declared test command once with the build separate', () => {
 for (const groups of [[], ['install'], ['integrated'], ['unit'], ['integrated','verificationRuntime'], Object.keys(GROUPS)]) {
  const tests = feedbackCommands({groups}).filter(c => c.kind !== 'build');
  assert.equal(feedbackBudgetMs({groups}), tests.reduce((sum,c) => sum + c.timeoutMs, 0), groups.join(','));
  assert.equal(new Set(tests.map(c => c.kind)).size, tests.length);
 }
});
for (const [group, ms] of [['usabilityJourneys', 900_000], ['ui', 2_400_000], ['operationalLimitsInstalled', 1_020_000], ['operationalLimitsRuntime', 120_000]]) {
 test(`${group} retains its allowance in the focused process and the aggregate plan`, () => {
  const standalone = aliasPlan(group);
  assert.deepEqual(feedbackCommands(standalone).map(c => [c.kind, c.timeoutMs]), [['build', 60_000], ['focused', ms]]);
  assert.equal(feedbackBudgetMs(standalone), ms);
  for (const groups of [['unit'], integrationJourney, ['integrated','git']]) {
   const mixed = {groups: [...groups, group]}, before = feedbackCommands({groups}), after = feedbackCommands(mixed);
   assert.equal(feedbackBudgetMs(mixed), feedbackBudgetMs({groups}) + ms);
   const focused = after.find(c => c.kind === 'focused');
   assert.equal(focused.timeoutMs, before.find(c => c.kind === 'focused').timeoutMs + ms);
   assert.deepEqual(after.filter(c => c.kind !== 'focused'), before.filter(c => c.kind !== 'focused'));
   for (const file of GROUPS[group].tests) assert.equal(focused.args.filter(arg => arg === file).length, 1);
  }
 });
}

test('operational limit changes select all adapter consumers and preserve installed allowances across integration', () => {
 const source = selectChanged(['src/app/operational-limits.ts']);
 const combined = selectChanged(['src/app/operational-limits.ts', 'tools/verify-changed.mjs']);
 for (const plan of [source, combined]) {
  for (const group of ['unit', 'sdk', 'workflowAdapter', 'operationalLimitsRuntime', 'operationalLimitsInstalled'])
   assert.ok(plan.groups.includes(group), group);
  const commands = feedbackCommands(plan);
  for (const group of ['workflowAdapter', 'operationalLimitsRuntime', 'operationalLimitsInstalled'])
   for (const file of new Set(GROUPS[group].tests))
    assert.equal(commands.flatMap(command => command.args).filter(arg => arg === file).length, 1, file);
 }
 const focus = plan => feedbackCommands(plan).find(command => command.kind === 'focused');
 assert.equal(focus(source).timeoutMs, 900_000 + 480_000 + 180_000 + 1_020_000 + 120_000);
 assert.equal(focus(combined).timeoutMs, focus(source).timeoutMs + 180_000);
});

test('integrated and serial combinations keep the full unit roster and deduplicate shared terminal files', () => {
 for (const groups of [integrationJourney, ['integrated','git']]) {
  const focusedMs = groups => feedbackCommands({groups}).find(c => c.kind === 'focused').timeoutMs;
  assert.equal(focusedMs([...groups, 'unit']), focusedMs(groups) + 900_000);
 }
 const plan = selectChanged(['tools/verify-changed.mjs','src/ui/preparation-progress.ts']);
 const focused = feedbackCommands(plan).find(c => c.kind === 'focused');
 assert.equal(focused.timeoutMs, 180_000 + 900_000 + 2_400_000 + 420_000);
 const all = selectChanged(['package.json']);
 const combined = feedbackCommands(all).find(c => c.kind === 'focused');
 assert.equal(combined.timeoutMs, allFocusedMs);
 assert.ok(combined.args.includes('--test-concurrency=1'));
 for (const file of new Set([...GROUPS.ui.tests, ...GROUPS.usabilityJourneys.tests])) {
  assert.equal(combined.args.filter(arg => arg === file).length, 1, file);
 }
});

test('original integration consumer lanes remain bounded individually and together',()=>{
 const send=selectChanged(['tests/ui/integration-send.test.mjs']);assert.deepEqual(send.groups,['integrationSend']);assert.equal(feedbackBudgetMs(send),600000);
 for(const file of ['tests/ui/integration-hosted-read-fixture.mjs','tests/ui/integration-command-fixture.mjs','tests/ui/integration-read-fixture.mjs','tests/ui/integration-read-native-only.mjs'])assert.deepEqual(new Set(selectChanged([file]).groups),new Set(['integrationOwnerRecovery','integrationAlias','integrationStart','integrationTargets','integrationHostedTargets',...['tests/ui/integration-command-fixture.mjs','tests/ui/integration-read-fixture.mjs'].includes(file)?['integrationDelegation','hostedRegistrationCleanup']:[],'integrationRead','integrationSend','integrationPreparation']));
 const preparation=selectChanged(['tests/ui/integration-prepare.test.mjs']);assert.deepEqual(preparation.groups,['integrationPreparation']);assert.equal(feedbackBudgetMs(preparation),180000);
 const browser=selectChanged(['src/ui/integration-browser.ts']);assert.deepEqual(new Set(browser.groups),new Set(['integrationStatusInstalled','integrationPresentation','integrationOwnerRecovery','integrationAlias','integrationStart','integrationRead','integrationSend','integration','integrationPreparation']));assert.equal(feedbackBudgetMs(browser),2130000);const command=feedbackCommands(browser).find(c=>c.kind==='focused');for(const file of ['tests/ui/integration-send-hosted.test.mjs','tests/ui/integration-reconcile-pty.test.mjs','tests/cli/integration-discovery.test.mjs'])assert.ok(command.args.includes(file));
});


test('first-time receiver registration has its own finite native feedback lane',()=>{
 for(const file of ['tests/cli/integration-targets.test.mjs','tests/ui/integration-target-close.test.mjs']){const plan=selectChanged([file]);assert.deepEqual(plan.groups,['integrationTargets']);assert.equal(feedbackBudgetMs(plan),180000);assert.deepEqual(new Set(requirements(plan)),new Set(['git','python']));const command=feedbackCommands(plan).find(c=>c.kind==='focused');assert.ok(command.args.includes('tests/ui/integration-target-pty.test.mjs'));assert.ok(command.args.includes('tests/ui/integration-target-close.test.mjs'));}
 const shared=selectChanged(['tests/controller/integration-registry-fixture.mjs']);
 assert.ok(shared.groups.includes('integrationTargets'));
 const total = 2_490_000 + assignmentRecoveryMs;
 assert.equal(feedbackBudgetMs(shared),total);
 assert.equal(feedbackCommands(shared).find(c=>c.kind==='focused').timeoutMs,total);
});

test('owner delegation has finite feedback and shared target entry changes select both real consumers',()=>{const solo=selectChanged(['src/controller/integration-delegation.ts']);assert.deepEqual(new Set(solo.groups),new Set(['managedAgentRecoveryInstalled','ordinaryRecoveryInstalled','integrationLineageRenewal','integrationOwnerRecovery','integrationDelegation']));assert.equal(feedbackBudgetMs(solo),1140000);const shared=selectChanged(['src/ui/integration-target-browser.ts']);assert.deepEqual(new Set(shared.groups),new Set(['integrationTargets','integrationDelegation','integrationStart','integrationHostedTargets']));assert.equal(feedbackBudgetMs(shared),690000);const command=feedbackCommands(shared).find(c=>c.kind==='focused');assert.ok(command.args.includes('tests/ui/integration-target-pty.test.mjs'));assert.ok(command.args.includes('tests/ui/integration-delegation-pty.test.mjs'));});

test('first preparation selects its bounded native source and terminal consumers without unrelated suites',()=>{for(const file of ['src/ui/integration-start-browser.ts','tests/ui/integration-start.test.mjs']){const plan=selectChanged([file]);assert.deepEqual(plan.groups,['integrationStart']);assert.equal(feedbackBudgetMs(plan),240000);assert.deepEqual(new Set(requirements(plan)),new Set(['git','python']));const command=feedbackCommands(plan).find(c=>c.kind==='focused');assert.ok(command.args.includes('tests/ui/integration-start-hosted.test.mjs'));assert.ok(command.args.includes('tests/ui/integration-start-pty.test.mjs'));}const checkpoint=selectChanged(['tests/ui/integration-prepare-checkpoint.mjs']);assert.deepEqual(new Set(checkpoint.groups),new Set(['integrationOwnerRecovery','integrationStart','integrationPreparation']));assert.equal(feedbackBudgetMs(checkpoint),600000);});

test('receiver coordination selects actual allocation, send and alias consumers within finite budgets',()=>{const plan=selectChanged(['src/controller/integration-transmission.ts']);assert.deepEqual(new Set(plan.groups),new Set(['integrationOwnerRecovery','integrationAlias','integrationStart','integrationSend','sourceOwnerMetadata','sourceProposalRuntime']));assert.equal(feedbackBudgetMs(plan),1380000);const command=feedbackCommands(plan).find(c=>c.kind==='focused');for(const file of ['tests/ui/integration-start.test.mjs','tests/ui/integration-send-hosted.test.mjs','tests/ui/integration-alias.test.mjs','tests/ui/integration-alias-hosted.test.mjs'])assert.ok(command.args.includes(file));const alias=selectChanged(['tests/ui/integration-alias.test.mjs']);assert.deepEqual(alias.groups,['integrationAlias']);assert.equal(feedbackBudgetMs(alias),120000);assert.deepEqual(new Set(selectChanged(['tests/ui/integration-send-hosted-fixture.mjs']).groups),new Set(['integrationAlias','integrationSend']));});

test('receiver fixture and target identity owners select their actual alias consumers',()=>{assert.deepEqual(new Set(selectChanged(['tests/ui/integration-start-fixture.mjs']).groups),new Set(['integrationAlias','integrationStart']));assert.deepEqual(new Set(selectChanged(['tests/ui/integration-send-fixture.mjs']).groups),new Set(['hostedRegistrationCleanup','integrationAlias','integrationStart','integrationSend','integrationHostedTargets']));const target=selectChanged(['src/controller/integration-targets.ts']);assert.deepEqual(new Set(target.groups),new Set(['managedAgentRecoveryInstalled','ordinaryRecoveryInstalled','integrationLineageRenewal','integrationOwnerRecovery','integrationAlias','integrationStart','integrationTargets','integrationDelegation','sourceOwnerMetadata','sourceProposalRuntime']));assert.equal(feedbackBudgetMs(target),1920000);});

test('fresh installed integration record changes select the actual offline journey without a prepared engine bundle',()=>{const plan=selectChanged(['tests/installation/integration-records.test.mjs']);assert.deepEqual(plan.groups,['integrationInstalled']);assert.equal(feedbackBudgetMs(plan),360000);assert.deepEqual(new Set(requirements(plan)),new Set(['git','python','npmCache']));assertMissingOfflineCache(plan);const commands=feedbackCommands(plan);assert.equal(commands.filter(c=>c.kind==='build').length,1);const focused=commands.find(c=>c.kind==='focused');assert.ok(focused.args.includes('tests/installation/integration-records.test.mjs'));assert.equal(focused.timeoutMs,360000);assert.equal(commands.some(c=>c.kind==='activation'||c.kind==='workflow'),false);});

test('common native initialization has a separate bounded actual cancellation lane',()=>{
 for(const file of ['tests/ui/integration-initialization.test.mjs','tests/ui/integration-initialization-pty.test.mjs']){
  const plan=selectChanged([file]);assert.deepEqual(plan.groups,['integrationInitialization']);assert.equal(feedbackBudgetMs(plan),120000);assert.deepEqual(new Set(requirements(plan)),new Set(['git','python']));
  const command=feedbackCommands(plan).find(c=>c.kind==='focused');for(const test of ['tests/ui/integration-initialization.test.mjs','tests/ui/integration-initialization-pty.test.mjs'])assert.ok(command.args.includes(test));
 }
 for(const file of ['src/controller/effects.ts','src/effects/native-git.ts']){
  const plan=selectChanged([file]);for(const group of ['integrationInitialization','integrationTargets','integrationStart','integrationRead','integrationSend','integrationPreparation','git','sourceDispatchRuntime','sourceDispatchRaceRuntime'])assert.ok(plan.groups.includes(group));assert.equal(plan.groups.includes('integrated'),false);assert.equal(feedbackBudgetMs(plan),8_790_000 + assignmentRecoveryMs);
 }
});

test('hosted initialization selects prompt native checks and shared captured-session compatibility',()=>{
 for(const file of ['tests/ui/integration-hosted-initialization.test.mjs','tests/ui/integration-hosted-initialization-pty.test.mjs','tests/platform/native-https-initialization.test.mjs']){
  const plan=selectChanged([file]);assert.deepEqual(plan.groups,['integrationHostedInitialization']);assert.equal(feedbackBudgetMs(plan),120000);assert.deepEqual(new Set(requirements(plan)),new Set(['git','python']));
  const command=feedbackCommands(plan).find(c=>c.kind==='focused');for(const test of ['tests/ui/integration-hosted-initialization.test.mjs','tests/platform/native-https-initialization.test.mjs','tests/ui/integration-hosted-initialization-pty.test.mjs'])assert.ok(command.args.includes(test));
 }
 const fixture=selectChanged(['tests/ui/integration-initialization-fixture.mjs']);assert.deepEqual(new Set(fixture.groups),new Set(['integrationInitialization','integrationHostedInitialization','hostedRegistrationCleanup','integrationHostedTargets']));assert.equal(feedbackBudgetMs(fixture),450000);
 for(const file of ['src/controller/hostedintegration.ts','src/platform/github-publication-session.ts','src/platform/hosted-context.ts']){
  const plan=selectChanged([file]);for(const group of ['hostedNative','integrationHostedInitialization','integrationRead','integrationSend','integrationPreparation'])assert.ok(plan.groups.includes(group));assert.equal(plan.groups.includes('integrated'),false);
 }
 const shared=selectChanged(['tests/platform/acceptance-git.test.mjs']);assert.deepEqual(shared.groups,['hostedNative']);assert.equal(feedbackBudgetMs(shared),240000);
});

test('hosted registration cleanup selects original native, CLI and shared-session evidence without execution engines',()=>{
 for(const file of ['tests/ui/hosted-registration-controls.test.mjs','tests/ui/hosted-registration-cleanup.test.mjs','tests/cli/hosted-registration-cleanup.test.mjs','tests/platform/hosted-registration-cleanup.test.mjs']){
  const plan=selectChanged([file]);assert.deepEqual(plan.groups,['hostedRegistrationCleanup']);assert.equal(feedbackBudgetMs(plan),120000);assert.deepEqual(requirements(plan),['git']);
  const command=feedbackCommands(plan).find(c=>c.kind==='focused');for(const test of ['tests/ui/hosted-registration-controls.test.mjs','tests/ui/hosted-registration-cleanup.test.mjs','tests/cli/hosted-registration-cleanup.test.mjs','tests/platform/hosted-registration-cleanup.test.mjs'])assert.ok(command.args.includes(test));
 }
 for(const file of ['src/controller/effects.ts','src/platform/hosted-context.ts'])assert.ok(selectChanged([file]).groups.includes('hostedRegistrationCleanup'));
});

test('hosted cleanup shared fixtures retain existing owners and select the actual new lane',()=>{
 for(const file of ['tests/ui/integration-read-fixture.mjs','tests/ui/integration-send-fixture.mjs','tests/controller/integration-registry-fixture.mjs','tests/controller/hosted-integration-fixture.mjs','tests/platform/acceptance-git-fixture.mjs','tests/platform/acceptance-fixture.mjs','tests/cli/normal-hosted-adapter.mjs']){
  const plan=selectChanged([file]);assert.ok(plan.groups.includes('hostedRegistrationCleanup'),file);assert.equal(plan.unknown,false);assert.equal(plan.groups.includes('integrated'),false);
  const focused=feedbackCommands(plan).find(c=>c.kind==='focused');assert.ok(focused.args.includes('tests/cli/hosted-registration-cleanup.test.mjs'));assert.ok(focused.args.includes('tests/platform/hosted-registration-cleanup.test.mjs'));
 }
});


test('hosted receiver UI has a finite actual-native terminal lane and shared dependencies retain original consumers',()=>{
 for(const file of ['src/ui/integration-hosted-target-form.ts','tests/ui/integration-hosted-target.test.mjs','tests/ui/integration-hosted-target-pty.test.mjs','tests/ui/integration-hosted-target-fixture.mjs','tests/ui/integration-hosted-target-preload.mjs']){const plan=selectChanged([file]);assert.deepEqual(plan.groups,['integrationHostedTargets']);assert.equal(feedbackBudgetMs(plan),90000);assert.deepEqual(new Set(requirements(plan)),new Set(['git','python']));const command=feedbackCommands(plan).find(c=>c.kind==='focused');for(const test of ['tests/ui/integration-hosted-target.test.mjs','tests/ui/integration-hosted-target-pty.test.mjs'])assert.ok(command.args.includes(test));}
 for(const file of ['src/ui/integration-target-paths.ts','src/ui/integration-target-browser.ts','src/ui/repository-commands.ts','src/controller/effects.ts','src/controller/controller.ts','src/controller/hostedintegration.ts','tests/ui/hosted-registration-cleanup-fixture.mjs','tests/ui/integration-initialization-fixture.mjs','tests/ui/integration-send-fixture.mjs','tests/ui/integration-read-fixture.mjs','tests/ui/integration-read-native-only.mjs','tests/ui/integration-command-fixture.mjs','tests/controller/integration-registry-fixture.mjs','tests/controller/hosted-integration-fixture.mjs','tests/cli/normal-hosted-adapter.mjs']){const plan=selectChanged([file]);assert.ok(plan.groups.includes('integrationHostedTargets'),file);assert.equal(plan.unknown,false);}
 const paths=selectChanged(['src/ui/integration-target-paths.ts']);assert.deepEqual(new Set(paths.groups),new Set(['integrationTargets','integrationHostedTargets']));assert.equal(feedbackBudgetMs(paths),270000);
 const fixture=selectChanged(['tests/ui/hosted-registration-cleanup-fixture.mjs']);assert.deepEqual(new Set(fixture.groups),new Set(['hostedRegistrationCleanup','integrationHostedTargets']));assert.equal(feedbackBudgetMs(fixture),210000);
});


test('fresh hosted receiver installation has an explicit offline lane and owned backend dependency',()=>{
 const plan=selectChanged(['tests/installation/hosted-receiver.test.mjs']);assert.deepEqual(plan.groups,['hostedReceiverInstalled']);assert.equal(feedbackBudgetMs(plan),360000);assert.deepEqual(new Set(requirements(plan)),new Set(['git','python','npmCache']));assertMissingOfflineCache(plan);const commands=feedbackCommands(plan),focused=commands.find(command=>command.kind==='focused');assert.equal(focused.timeoutMs,360000);assert.ok(focused.args.includes('tests/installation/hosted-receiver.test.mjs'));assert.equal(commands.some(command=>command.kind==='activation'||command.kind==='workflow'),false);
 const backend=selectChanged(['tests/controller/hosted-integration-fixture.mjs']);
 for(const group of ['hostedReceiverInstalled','hostedNative','hostedRegistrationCleanup','integrationHostedTargets','fixtureRelocation'])
  assert.ok(backend.groups.includes(group),group);
 assert.equal(backend.unknown,false);
 const args=feedbackCommands(backend).find(command=>command.kind==='focused').args;
 for(const test of ['tests/installation/hosted-receiver.test.mjs','tests/installation/fixture-relocation.test.mjs'])
  assert.equal(args.filter(arg=>arg===test).length,1,test);
});

test('owner recovery has finite source/terminal feedback and shared owner rules retain earlier consumers',()=>{
 const own=selectChanged(['tests/ui/integration-owner-recovery.test.mjs']);assert.deepEqual(own.groups,['integrationOwnerRecovery']);assert.equal(feedbackBudgetMs(own),180000);assert.deepEqual(new Set(requirements(own)),new Set(['git','python']));assert.deepEqual(missingPrerequisites(own,{}),[]);const focused=feedbackCommands(own).find(c=>c.kind==='focused');for(const file of ['tests/ui/integration-owner-recovery.test.mjs','tests/ui/integration-owner-recovery-hosted.test.mjs','tests/ui/integration-owner-recovery-pty.test.mjs'])assert.ok(focused.args.includes(file));
 for(const [file,earlier]of [['src/controller/integration-delegation.ts','integrationDelegation'],['src/controller/integration-grant-history.ts','integrationPreparation'],['src/ui/integration-browser.ts','integration'],['tests/ui/integration-command-fixture.mjs','integrationHostedTargets'],['tests/controller/integration-registry-fixture.mjs','integrationTargets'],['tests/ui/integration-prepare-fixture.mjs','integrationPreparation'],['tests/ui/integration-delegation-native-none.mjs','integrationDelegation'],['src/controller/integration-targets.ts','integrationTargets'],['src/controller/hostedintegration.ts','hostedNative']]){const shared=selectChanged([file]);assert.ok(shared.groups.includes('integrationOwnerRecovery'),file);assert.ok(shared.groups.includes(earlier),file);assert.equal(shared.unknown,false);assert.equal(shared.groups.includes('integrated'),false);}
});


test('agent integration admission selects its real tool/transaction consumers with finite offline feedback',()=>{
 const file='tests/controller/integration-agent-admission.test.mjs',plan=selectChanged([file]);assert.deepEqual(plan.groups,['integrationAgentAdmission']);assert.deepEqual(requirements(plan),['git']);assert.equal(plan.unknown,false);assert.equal(feedbackBudgetMs(plan),120000);assert.deepEqual(missingPrerequisites(plan,{}),[]);assert.ok(feedbackCommands(plan).find(c=>c.kind==='focused').args.includes(file));
 for(const dependency of ['src/controller/effects.ts','tests/controller/integration-registry-fixture.mjs'])assert.ok(selectChanged([dependency]).groups.includes('integrationAgentAdmission'));
});


test('ordinary owner admission recovery selects its real SDK, work command and terminal consumers',()=>{
 for(const file of ['src/controller/work-recovery.ts','src/ui/work-commands.ts','tests/controller/ordinary-admission-recovery.test.mjs','tests/controller/ordinary-admission-recovery-worker.mjs']){const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.deepEqual(new Set(plan.groups),new Set(['lifecycleConvergence','unit','ordinaryAdmissionRecovery',...file==='src/controller/work-recovery.ts'?['integrationLineageRenewal','ordinaryRecoveryInstalled','assignmentRecovery','managedAgentRecoveryInstalled']:file==='src/ui/work-commands.ts'?['usabilityJourneys','ordinaryRecoveryInstalled','managedAgentRecoveryInstalled']:[]]));assert.deepEqual(new Set(requirements(plan)),new Set(['src/controller/work-recovery.ts','src/ui/work-commands.ts'].includes(file)?['git','python','engine','runtimeStorage','managedBundle','npmCache']:['python','git']));assert.equal(feedbackBudgetMs(plan),file==='src/controller/work-recovery.ts'?3_180_000 + assignmentRecoveryMs:file==='src/ui/work-commands.ts'?3960000:2400000);const command=feedbackCommands(plan).find(c=>c.kind==='focused');for(const test of ['tests/controller/ordinary-admission-recovery.test.mjs','tests/ui/work-commands.test.mjs','tests/ui/work-recovery-pty.test.mjs'])assert.ok(command.args.includes(test));}
});

test('lineage renewal selects current Pi and terminal consumers without dropping original grant-history consumers',()=>{
 for(const file of ['src/controller/integration-delegation.ts','src/controller/integration-grant-history.ts','src/ui/integration-delegation-browser.ts','tests/controller/integration-lineage-renewal.test.mjs','tests/controller/integration-lineage-renewal-worker.mjs']){const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('integrationLineageRenewal'));assert.deepEqual(new Set(requirements(plan)),new Set(plan.groups.includes('managedAgentRecoveryInstalled')?['engine','runtimeStorage','managedBundle','git','python','npmCache']:['git','python']));assert.ok(feedbackCommands(plan).find(c=>c.kind==='focused').args.includes('tests/controller/integration-lineage-renewal.test.mjs'));}
 const solo=selectChanged(['tests/controller/integration-lineage-renewal-worker.mjs']);assert.deepEqual(solo.groups,['integrationLineageRenewal','assignmentRecovery']);assert.equal(feedbackBudgetMs(solo),120_000 + assignmentRecoveryMs);
 const history=selectChanged(['src/controller/integration-grant-history.ts']);for(const group of ['integrationOwnerRecovery','integrationDelegation','integrationStart','integrationPreparation','integrationSend'])assert.ok(history.groups.includes(group));
});

test('lineage renewal dependencies select its actual new boundary without dropping existing consumers',()=>{for(const file of ['src/controller/work-recovery.ts','src/controller/integration-targets.ts','tests/controller/integration-registry-fixture.mjs','src/controller/ordinary.ts','src/controller/coordination.ts']){const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('integrationLineageRenewal'),file);assert.ok(feedbackCommands(plan).find(c=>c.kind==='focused').args.includes('tests/controller/integration-lineage-renewal.test.mjs'));}});

test('installed ordinary recovery selects a finite offline payload journey and its original dependencies',()=>{for(const file of ['tests/installation/ordinary-recovery.test.mjs','tests/installation/ordinary-recovery-driver.mjs']){const plan=selectChanged([file]);assert.deepEqual(plan.groups,['ordinaryRecoveryInstalled']);assert.equal(plan.unknown,false);assert.deepEqual(requirements(plan),['git','python','npmCache']);assertMissingOfflineCache(plan);assert.equal(feedbackBudgetMs(plan),360000);assert.ok(feedbackCommands(plan).find(c=>c.kind==='focused').args.includes('tests/installation/ordinary-recovery.test.mjs'));}for(const file of ['src/controller/work-recovery.ts','src/ui/work-commands.ts','src/controller/ordinary.ts','src/controller/integration-delegation.ts','src/controller/integration-grant-history.ts','src/ui/integration-delegation-browser.ts','src/controller/integration-targets.ts','tests/cli/fork-ui-pty.py'])assert.ok(selectChanged([file]).groups.includes('ordinaryRecoveryInstalled'),file);});

test('change guidance reaches CLI, terminal and completed assignment follow-up consumers',()=>{
 const plan=selectChanged(['src/controller/change-next-action.ts']);
 const focused=feedbackCommands(plan).find(c=>c.kind==='focused');
 for(const file of ['tests/cli/change-next-action.test.mjs','tests/ui/change-result.test.mjs','tests/ui/managed-change-commands.test.mjs','tests/controller/completed-assignment-feedback.test.mjs'])
  assert.equal(focused.args.filter(arg=>arg===file).length,1,file);
});

test('governed assignment recovery has a finite lane selected by its authority, shared fixtures and real consumers',()=>{
 const additions=['tests/controller/assignment-ordinal-history.test.mjs','tests/controller/assignment-ordinal-recovered.test.mjs','tests/controller/completed-assignment-feedback.test.mjs'];
 const roster=[...additions,'tests/controller/assignment-recovery.test.mjs','tests/controller/assignment-result-reconciliation.test.mjs','tests/controller/startup-interrupted-assignment.test.mjs'].sort();
 for(const file of [...additions,'tests/controller/assignment-recovery.test.mjs','tests/controller/assignment-recovery-worker.mjs']){
  const plan=selectChanged([file]);assert.deepEqual(plan.groups,['assignmentRecovery']);assert.deepEqual(requirements(plan),['python','git']);assert.equal(feedbackBudgetMs(plan),assignmentRecoveryMs);
  assert.deepEqual(feedbackCommands(plan).find(c=>c.kind==='focused').args.filter(a=>a.startsWith('tests/controller/')),roster);
 }
 for(const file of ['tests/controller/original-failed-wait-fixture.mjs','tests/cli/fork-ui-pty.py','tests/controller/structured-assignment-fixture.mjs','tests/controller/recorded-delegated-results-fixture.mjs','src/workflow/role-input.ts']){
  const args=feedbackCommands(selectChanged([file])).find(c=>c.kind==='focused').args;
  for(const test of additions)assert.equal(args.filter(arg=>arg===test).length,1,file);
 }
 assert.deepEqual(new Set(selectChanged(['src/controller/assignment-authority.ts']).groups),new Set(['assignmentRecovery','contextAssignmentRecovery','contextAssignmentEndpoint','contextAssignmentInstalled','contextAssignmentAbrupt','unit','managedAgentRecoveryInstalled']));
 for(const file of ['src/controller/effects.ts','src/controller/ordinary.ts','src/controller/coordination.ts','src/controller/work-recovery.ts','src/pi/coordination.ts','tests/controller/integration-lineage-renewal-worker.mjs','tests/controller/integration-registry-fixture.mjs','src/controller/controller.ts']){const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('assignmentRecovery'),file);}
 const pi=selectChanged(['src/pi/coordination.ts']);for(const group of ['sdk','runtime','integrated'])assert.ok(pi.groups.includes(group));
});


test('external qualification output is excluded while its source and shared runtime policy retain conservative coverage',()=>{
 const generated=selectChanged(['.qualification/controller-testing.js']);assert.deepEqual(generated.groups,[]);assert.equal(generated.excluded.length,1);
 for(const file of ['qualification/controller-testing.ts','src/app/runtime-requirements.js','tools/build.mjs']){const selected=selectChanged([file]);assert.equal(selected.crosscut,true);assert.equal(selected.groups.includes('integrated'),true);assert.equal(selected.groups.includes('unit'),true);}
});

test('actual local runtime consumers retain a separate explicit installed-engine lane',()=>{
 assert.equal(feedbackBudgetMs({groups:['integrated','localEvidenceRuntime']}),installedCommandsMs + 180_000 + 450_000);
 assert.equal(feedbackBudgetMs(selectChanged(['package.json'])),allCommandsMs);
 for(const file of ['tests/installation/local-runtime.test.mjs','tests/cli/local-evidence-runtime.test.mjs','tests/cli/local-evidence-runtime-journey.mjs']){
  const plan=selectChanged([file]);assert.deepEqual(plan.groups,['localEvidenceRuntime']);assert.equal(plan.unknown,false);
  const commands=feedbackCommands(plan);assert.equal(commands.filter(c=>c.kind==='build').length,1);const focused=commands.find(c=>c.kind==='focused');
  for(const consumer of ['tests/cli/local-evidence-runtime.test.mjs','tests/installation/local-runtime.test.mjs'])assert.ok(focused.args.includes(consumer));
  assert.ok(missingPrerequisites(plan,{}).some(s=>s.includes('GITJIG_RUNTIME_FIXTURE_ROOT')));assert.ok(missingPrerequisites(plan,{}).some(s=>s.includes('GITJIG_DOCKER_CONFIG_DIRECTORY')));assert.equal(feedbackBudgetMs(plan),450000);
 }
});

test('installed ordinary managed conversation keeps a separate bounded engine journey',()=>{
 const plan=selectChanged(['tests/installation/ordinary-managed-conversation.test.mjs']);
 assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['ordinaryManagedInstalled']);
 assert.deepEqual(requirements(plan),['engine','runtimeStorage','managedBundle','python','git']);
 assert.equal(feedbackBudgetMs(plan),240000);
 assert.ok(missingPrerequisites(plan,{}).some(message=>message.includes('GITJIG_CLI_FINAL_BUILD_RECEIPT')));
 const focused=feedbackCommands(plan).find(command=>command.kind==='focused');
 assert.ok(focused.args.includes('tests/installation/ordinary-managed-conversation.test.mjs'));
 assert.equal(focused.args.includes('tests/installation/managed-first-work.test.mjs'),false);
});

test('shared send review and unavailable runtime fixtures exercise both sides of each boundary',()=>{
 const send=selectChanged(['tests/installation/managed-no-launch.mjs']);
 assert.deepEqual(new Set(send.groups),new Set(['managedFirstWorkInstalled','integrationInstalled']));
 const route=selectChanged(['tests/runtime/profile.mjs']);
 for(const group of ['sdk','runtime','abruptOwnerSource','abruptOwnerInstalled','contextAssignmentAbrupt','runtimePreparation','sourceDiscoveryInstalled','sourceSaveInstalled'])assert.ok(route.groups.includes(group),group);
});

test('installed managed first work requires actual runtime and frozen current-source inputs',()=>{
 const entry=selectChanged(['src/installation/entry.ts']);for(const group of ['install','managedFirstWorkInstalled'])assert.ok(entry.groups.includes(group));
 const plan=selectChanged(['tests/installation/managed-first-work.test.mjs']);assert.deepEqual(plan.groups,['managedFirstWorkInstalled']);assert.deepEqual(selectChanged(['tests/installation/managed-owner-recovery.mjs']).groups,plan.groups);assert.deepEqual(new Set(selectChanged(['tests/installation/managed-agent-endpoint.mjs']).groups),new Set(['managedFirstWorkInstalled','ordinaryManagedInstalled','contextAdmissionInstalled','contextAssignmentInstalled','contextAssignmentAbrupt']));assert.deepEqual(selectChanged(['tests/installation/managed-interruption.mjs']).groups,plan.groups);assert.ok(requirements(plan).includes('git'));assert.equal(feedbackBudgetMs(plan),1260000);
 assert.equal(feedbackCommands(plan).find(c=>c.kind==='focused').timeoutMs,1260000);
 assert.ok(feedbackCommands(plan).find(command=>command.kind==='focused').args.includes('tests/installation/managed-first-work.test.mjs'));assert.ok(missingPrerequisites(plan,{}).some(message=>message.includes('GITJIG_CLI_FINAL_BUILD_RECEIPT')));
 for(const shared of ['tests/controller/effect-fixture.mjs','tests/pi/provider-wire-fixture.mjs']){const selected=selectChanged([shared]);for(const group of ['unit','sdk','runtime','roleEvidence','managedFirstWorkInstalled'])assert.ok(selected.groups.includes(group));assert.equal(feedbackBudgetMs(selected),allCommandsMs);}
 const terminal=selectChanged(['tests/cli/fork-ui-pty.py']);for(const group of ['ui','unit','ordinaryRecoveryInstalled','managedFirstWorkInstalled'])assert.ok(terminal.groups.includes(group));
});


test('installed agent recovery has its own bounded real-engine lane and shared fixture consumers',()=>{
 const plan=selectChanged(['tests/installation/managed-agent-recovery.test.mjs']);assert.deepEqual(plan.groups,['managedAgentRecoveryInstalled']);assert.equal(feedbackBudgetMs(plan),300000);
 assert.deepEqual(requirements(plan),['engine','runtimeStorage','managedBundle','python','git']);assert.ok(missingPrerequisites(plan,{}).some(message=>message.includes('GITJIG_CLI_FINAL_BUILD_RECEIPT')));
 assert.ok(feedbackCommands(plan).find(command=>command.kind==='focused').args.includes('tests/installation/managed-agent-recovery.test.mjs'));
 const shared=selectChanged(['tests/installation/managed-installed-fixture.mjs']);assert.deepEqual(new Set(shared.groups),new Set(['managedFirstWorkInstalled','ordinaryManagedInstalled','managedAgentRecoveryInstalled','goalEndpointInstalled','goalAnswerInstalled']));assert.equal(shared.unknown,false);assert.equal(feedbackBudgetMs(shared),2760000);
 for(const file of ['src/controller/coordination.ts','src/controller/assignment-authority.ts','src/controller/work-recovery.ts','src/controller/effects.ts','src/ui/work-commands.ts','tests/cli/fork-ui-pty.py'])assert.ok(selectChanged([file]).groups.includes('managedAgentRecoveryInstalled'),file);
});

test('installed repository governance selects its real model-free consumer without activation prerequisites',()=>{
 const plan=selectChanged(['tests/installation/repository.test.mjs']);assert.deepEqual(plan.groups,['repositoryGovernanceInstalled']);assert.equal(plan.decisions[0].owner,'repository-governance-installed');
 assert.deepEqual(requirements(plan),['python','npmCache']);assertMissingOfflineCache(plan);assert.equal(feedbackBudgetMs(plan),360000);
 const commands=feedbackCommands(plan);assert.equal(commands.filter(command=>command.kind==='build').length,1);
 const focused=commands.find(command=>command.kind==='focused');assert.ok(focused.args.includes('--test-concurrency=1'));assert.deepEqual(focused.args.filter(argument=>argument.endsWith('.test.mjs')),['tests/installation/repository.test.mjs']);assert.equal(focused.timeoutMs,360000);
 assert.equal(commands.some(command=>['activation','workflow'].includes(command.kind)),false);assert.equal(feedbackBudgetMs({groups:['integrated','repositoryGovernanceInstalled']}),installedCommandsMs + 180_000 + 360_000);
 assert.deepEqual(selectChanged(['tests/installation/activation.test.mjs']).groups,['install']);
});

test('restricted merge source selects real native and procedure consumers with explicit runtime prerequisites',()=>{
 const plan=selectChanged(['src/controller/merge.ts']);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['mergeTargetEntry','mergeCore','mergeWorkflow','mergeInstalled']);assert.equal(feedbackBudgetMs(plan),1050000);assert.deepEqual(new Set(requirements(plan)),new Set(['git','python','engine','runtimeStorage','managedBundle']));
 const focused=feedbackCommands(plan).find(command=>command.kind==='focused');for(const file of ['tests/controller/merge-owner-preparation.test.mjs','tests/platform/github-merge-native.test.mjs','tests/controller/merge-sdk.test.mjs','tests/controller/merge-admission.test.mjs','tests/cli/merge-discovery.test.mjs','tests/ui/merge-browser.test.mjs','tests/controller/normal-landing-merge.test.mjs'])assert.ok(focused.args.includes(file));assert.ok(missingPrerequisites(plan,{}).some(message=>message.includes('GITJIG_DOCKER_CONTEXT')));
});
test('ordinary startup authority selects actual SDK restart and rollback boundary',()=>{
 const plan=selectChanged(['tests/controller/ordinary-owner-activation.test.mjs']);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('ordinaryOwnerActivation'));assert.ok(feedbackCommands(plan).find(command=>command.kind==='focused').args.includes('tests/controller/ordinary-owner-activation.test.mjs'));assert.deepEqual(missingPrerequisites(plan,{}),[]);
});


test('PR target registration changes select actual owner form, terminal and CLI without requiring an engine',()=>{
 for(const file of ['src/ui/merge-start-browser.ts','tests/ui/merge-start.test.mjs','src/ui/merge-delegation-browser.ts','tests/ui/merge-delegation-pty.test.mjs','src/ui/merge-target-browser.ts','tests/ui/merge-target-preload.mjs','tests/cli/merge-target-registration.test.mjs']){const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['mergeTargetEntry']);assert.equal(feedbackBudgetMs(plan),180000);assert.deepEqual(new Set(requirements(plan)),new Set(['git','python']));const command=feedbackCommands(plan).find(command=>command.kind==='focused');for(const consumer of ['tests/ui/merge-start.test.mjs','tests/ui/merge-start-pty.test.mjs','tests/ui/merge-delegation.test.mjs','tests/ui/merge-delegation-pty.test.mjs','tests/ui/merge-target.test.mjs','tests/ui/merge-target-pty.test.mjs','tests/cli/merge-target-registration.test.mjs'])assert.ok(command.args.includes(consumer));}
});

 test('goal first-owner and installed endpoint checks declare finite independent prerequisites',()=>{
 const source=selectChanged(['tests/controller/goal-owner-entry-worker.mjs']);assert.deepEqual(new Set(source.groups),new Set(['unit','goalOwnerEntry']));assert.ok(requirements(source).includes('git'));
 const installed=selectChanged(['tests/installation/goal-endpoint.test.mjs']);assert.deepEqual(installed.groups,['goalEndpointInstalled']);assert.equal(feedbackBudgetMs(installed),540000);assert.deepEqual(new Set(requirements(installed)),new Set(['engine','runtimeStorage','managedBundle','python','git']));assert.ok(feedbackCommands(installed).find(command=>command.kind==='focused').args.includes('tests/installation/goal-endpoint.test.mjs'));
 });

test('administrator to developer local adoption remains separate from model-free repository management',()=>{
 const local=selectChanged(['tests/installation/repository-local.test.mjs']);assert.deepEqual(local.groups,['repositoryLocalInstalled']);assert.equal(feedbackBudgetMs(local),480000);assert.deepEqual(new Set(requirements(local)),new Set(['engine','runtimeStorage','python','git','npmCache']));
 const shared=selectChanged(['tests/installation/repository-journey.mjs']);assert.deepEqual(new Set(shared.groups),new Set(['repositoryGovernanceInstalled','repositoryLocalInstalled']));
 const admin=selectChanged(['tests/installation/repository.test.mjs']);assert.deepEqual(admin.groups,['repositoryGovernanceInstalled']);assert.deepEqual(requirements(admin),['python','npmCache']);
});

test('UI language changes include catalogue and original terminal consumers exactly once',()=>{
 for(const file of ['src/ui/i18n.ts','src/ui/choices.ts','src/ui/locales/en.ts','src/ui/locales/ko.ts','tests/ui/i18n.test.mjs','tests/ui/i18n-pty.test.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('ui'));
  const files=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);
  for(const consumer of ['tests/ui/i18n.test.mjs','tests/ui/i18n-pty.test.mjs'])assert.equal(files.filter(file=>file===consumer).length,1);
 }
});

test('recovery command boundaries select their maintained navigation consumer exactly once without provisioning',()=>{
 for(const file of ['src/ui/error-commands.ts','src/ui/recovery-navigation.ts','tests/ui/recovery-navigation.test.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('ui'));assert.ok(!plan.groups.includes('runtimePreparation'));
  const selected=feedbackCommands(plan).flatMap(command=>command.args);
  assert.equal(selected.filter(file=>file==='tests/ui/recovery-navigation.test.mjs').length,1);
 }
});

test('shared inspection PTY support selects every direct consumer after a rename', () => {
 for (const file of ['tests/ui/inspection-pty-observer.mjs', 'tests/ui/inspection-pty.py']) {
  const plan = selectChanged([file]);
  assert.equal(plan.unknown, false);
  assert.ok(plan.groups.includes('ui'));
  assert.ok(plan.groups.includes('roleEvidence'));
  assert.ok(plan.groups.includes('localResultRuntime'));
  const commands = feedbackCommands(plan).filter(command => command.kind === 'focused');
  for (const consumer of ['tests/ui/resume-handoff-pty.test.mjs', 'tests/ui/managed-change-runtime.test.mjs', 'tests/ui/local-check-result-runtime.test.mjs'])
   assert.equal(commands.flatMap(command => command.args).filter(argument => argument === consumer).length, 1);
 }
});


test('shared inspection text keeps formatter and refusal checks in addition to the local runtime lane', () => {
 const plan = selectChanged(['src/ui/inspection-text.ts']);
 assert.deepEqual(new Set(plan.groups), new Set(['ui', 'unit', 'localResultRuntime']));
 const commands = feedbackCommands(plan).filter(command => command.kind === 'focused');
 for (const consumer of ['tests/ui/change-result.test.mjs', 'tests/ui/local-evidence-presentation.test.mjs', 'tests/ui/repository-presentation.test.mjs', 'tests/ui/local-check-result-runtime.test.mjs'])
  assert.equal(commands.flatMap(command => command.args).filter(argument => argument === consumer).length, 1);
});

test('explicit owner assigned-task cancellation selects its original controller and project recovery consumers',()=>{
 for(const file of ['src/controller/owner-assignment-cancellation.ts','tests/controller/owner-assignment-cancellation.test.mjs','tests/controller/owner-assignment-cancellation-fixture.mjs','tests/ui/project-dependency-pty.test.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['ownerAssignmentCancellation']);
  assert.deepEqual(requirements(plan),['python']);
  const args=feedbackCommands(plan).find(command=>command.kind==='focused').args;
  for(const consumer of ['tests/controller/owner-assignment-cancellation.test.mjs','tests/ui/project-commands.test.mjs','tests/ui/project-dependency-pty.test.mjs'])assert.ok(args.includes(consumer));
 }
});

test('lifecycle convergence feedback reaches composed regressions without dropping existing shared owners',()=>{
 for(const file of ['src/controller/native-identity.ts','src/controller/effect-assignment-provenance.ts','src/controller/consumed-wait.ts','src/controller/effect-assignment-cancellation.ts','src/controller/effect-assignment-settlement.ts','src/controller/assignment-result-reconciliation.ts','tests/controller/structured-assignment-fixture.mjs','tests/controller/consumed-wait-recovery-worker.mjs','tests/ui/ordinary-task-cancellation-fixture.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('lifecycleConvergence'));
  assert.ok(!requirements(plan).includes('engine'));
  const args=feedbackCommands(plan).find(c=>c.kind==='focused').args;
  for(const consumer of ['tests/controller/effect-restart-settlement.test.mjs','tests/controller/publication-restart-settlement.test.mjs','tests/controller/structured-assignment-settlement.test.mjs','tests/controller/assignment-result-reconciliation.test.mjs','tests/controller/consumed-wait-recovery.test.mjs','tests/controller/effect-assignment-cancellation.test.mjs','tests/controller/merge-cancellation-reopen.test.mjs','tests/ui/ordinary-task-cancellation-pty.test.mjs'])assert.ok(args.includes(consumer),file+' '+consumer);
 }
 for(const file of ['src/controller/controller.ts','src/controller/ordinary.ts','src/controller/work-recovery.ts','src/controller/effects.ts','src/ui/work-commands.ts']){
  const plan=selectChanged([file]);assert.ok(plan.groups.includes('lifecycleConvergence'),file);assert.ok(plan.groups.includes('unit'),file);
 }
 assert.ok(selectChanged(['src/controller/native-identity.ts']).groups.includes('ownerAssignmentCancellation'));
 assert.ok(selectChanged(['src/controller/ordinary.ts']).groups.includes('ordinaryRecoveryInstalled'));
 assert.ok(selectChanged(['src/controller/effects.ts']).groups.includes('integrationAgentAdmission'));
});

test('request navigation and publication restart consumers remain selected by their original boundaries',()=>{
 for(const file of ['src/ui/index.ts','tests/ui/request-navigation-child.mjs']){
  const plan=selectChanged([file]);
  assert.ok(feedbackCommands(plan).filter(c=>c.kind==='focused').some(c=>c.args.includes('tests/ui/request-navigation-pty.test.mjs')));
 }
 const plan=selectChanged(['src/controller/publication.ts']);
 assert.ok(feedbackCommands(plan).filter(c=>c.kind==='focused').some(c=>c.args.includes('tests/controller/publication-restart-settlement.test.mjs')));
});

test('reset disposition and backup deletion changes retain model-free app and terminal consumers',()=>{
 for(const file of ['src/app/reset-backups.ts','tests/cli/reset-disposition.test.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['unit','ui']);
  assert.equal(requirements(plan).includes('engine'),false);
  const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  for(const test of ['tests/app/reset.test.mjs','tests/ui/reset-pty.test.mjs','tests/cli/reset-disposition.test.mjs'])assert.ok(args.includes(test));
 }
});

test('native account route drift feedback retains the actual SDK birth consumer within its model-free budget',()=>{
 for(const file of ['tests/app/bridge-account-route-drift.test.mjs','tests/app/bridge-account-route-drift-worker.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['sdk']);assert.deepEqual(requirements(plan),[]);assert.equal(feedbackBudgetMs(plan),1080000);
  const command=feedbackCommands(plan).find(command=>command.kind==='focused');
  for(const testFile of ['tests/app/bridge-account-route-drift.test.mjs','tests/pi/bridge-native-preflight.test.mjs','tests/app/bridge-native.test.mjs'])assert.equal(command.args.filter(arg=>arg===testFile).length,1);
 }
});

test('coordinator outcome feedback reaches original wait and task recovery consumers',()=>{
 const plan=selectChanged(['src/controller/coordination.ts']);
 for(const group of ['sdk','assignmentRecovery','integrationLineageRenewal','managedAgentRecoveryInstalled'])assert.ok(plan.groups.includes(group),group);
 const args=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);
 assert.equal(args.filter(arg=>arg==='tests/controller/assignment-wait-outcome.test.mjs').length,1);
});


test('goal dependency feedback reaches the original failed-wait consumer without dropping owner entry',()=>{
 for(const file of ['src/controller/goals.ts','src/controller/original-wait-outcome.ts','src/controller/ordinary.ts']){
  const plan=selectChanged([file]);
  assert.ok(plan.groups.includes('sdk'),file);
  if(file==='src/controller/goals.ts')assert.ok(plan.groups.includes('goalOwnerEntry'));
  const args=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);
  assert.equal(args.filter(arg=>arg==='tests/controller/original-failed-wait.test.mjs').length,1);
 }
});

test('repaired source, interruption, and fixture boundaries select their actual regression consumers',()=>{
 const cases = [
  [['src/pi/tools.ts','src/pi/read-range.ts'],['tests/controller/source-delivery.test.mjs','tests/controller/deferred-source-context.test.mjs']],
  [['src/controller/assignment-interruption.ts','src/controller/assignment-result-reconciliation.ts','src/controller/conversation-progress.ts','src/controller/conversation-results.ts'],['tests/controller/startup-interrupted-assignment.test.mjs','tests/controller/assignment-result-reconciliation.test.mjs']],
  [['src/controller/goals.ts','tests/ui/goal-pty.py'],['tests/controller/goal-crash.test.mjs','tests/ui/goal-pty.test.mjs']],
  [['tests/installation/fixture-relocation.test.mjs','tests/installation/normal-installed-fixtures.mjs'],['tests/installation/fixture-relocation.test.mjs']],
 ];
 for (const [files, consumers] of cases) for (const file of files) {
  const plan = selectChanged([file]);
  assert.equal(plan.unknown, false, file);
  const args = feedbackCommands(plan).flatMap(command => command.args);
  for (const consumer of consumers) assert.equal(args.filter(arg => arg === consumer).length, 1, `${file}: ${consumer}`);
 }
 assert.deepEqual(requirements(selectChanged(['tests/installation/fixture-relocation.test.mjs'])), []);
 assert.ok(requirements(selectChanged(['tests/installation/normal-installed-fixtures.mjs'])).includes('bundle'));
 assert.ok(requirements(selectChanged(['src/controller/goals.ts'])).includes('python'));
});


test('owner workflow-rule review retains managed-work recovery and reaches its model-free consumers',()=>{
 for(const file of ['src/ui/criteria-refresh.ts','src/ui/work-commands.ts','tests/controller/criteria-refresh-fixture.mjs']){
  const plan=selectChanged([file]);assert.ok(plan.groups.includes('usabilityJourneys'),file);
  if(file==='src/ui/work-commands.ts')for(const group of ['lifecycleConvergence','ordinaryRecoveryInstalled','managedAgentRecoveryInstalled'])assert.ok(plan.groups.includes(group),group);
  const args=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);
  for(const consumer of ['tests/controller/criteria-refresh-review.test.mjs','tests/ui/criteria-refresh.test.mjs','tests/ui/criteria-refresh-pty.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 }
});


test('native result paging feedback reaches scoped controller and MCP consumers',()=>{
 for(const file of ['src/pi/conversation-result.ts','tests/pi/conversation-result-pages.test.mjs','tests/pi/conversation-result-sdk.test.mjs','tests/controller/conversation-result-pages.test.mjs','src/controller/coordination.ts']){
  const plan=selectChanged([file]);assert.ok(plan.groups.includes('sdk'),file);
  const args=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);
  for(const consumer of ['tests/pi/conversation-result-pages.test.mjs','tests/pi/conversation-result-sdk.test.mjs','tests/controller/conversation-result-pages.test.mjs','tests/pi/bridge-permission-coherence.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 }
});


test('assignment envelopes and integer operands retain original composed consumers',()=>{
 for(const file of ['src/controller/assigned-work-provenance.ts','tests/controller/assignment-envelope.test.mjs']){
  const plan=selectChanged([file]);
  for(const group of ['ownerAssignmentCancellation','lifecycleConvergence','sdk'])assert.ok(plan.groups.includes(group));
  const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  for(const test of ['tests/controller/assignment-envelope.test.mjs','tests/controller/original-failed-wait.test.mjs','tests/controller/assignment-result-reconciliation.test.mjs','tests/controller/owner-assignment-cancellation.test.mjs'])assert.equal(args.filter(arg=>arg===test).length,1);
 }
 for(const file of ['src/pi/goal-tools.ts','src/pi/coordination.ts','tests/pi/coordination-integer-guards.test.mjs']){
  const plan=selectChanged([file]);assert.ok(plan.groups.includes('sdk'));
  const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  assert.equal(args.filter(arg=>arg==='tests/pi/coordination-integer-guards.test.mjs').length,1);
 }
});


test('a copied criteria fixture reaches its runtime and reviewer reconstruction consumers',()=>{
 const selected='tests/controller/selected-review-criteria-rebuild.test.mjs';
 const fixture=selectChanged(['tests/controller/criteria-refresh-fixture.mjs']);
 assert.ok(!fixture.unknown&&!fixture.crosscut);
 const args=feedbackCommands(fixture).flatMap(command=>command.args);
 for(const file of [selected,'tests/controller/development-allowance.test.mjs','tests/controller/criteria-refresh-runtime.test.mjs',
  'tests/controller/criteria-refresh-review.test.mjs','tests/controller/criteria-sharing-sdk.test.mjs','tests/controller/criteria-sharing.test.mjs',
  'tests/controller/criteria-delivery.test.mjs','tests/controller/criteria-refresh-failed-wait.test.mjs',
  'tests/controller/historical-baseline-refresh.test.mjs','tests/controller/planning-prefix.test.mjs',
  'tests/ui/criteria-refresh.test.mjs','tests/ui/criteria-refresh-pty.test.mjs'])
  assert.equal(args.filter(arg=>arg===file).length,1,file);
 assert.ok(requirements(fixture).includes('engine'));
 for(const file of [selected,'src/controller/selected-review-evidence.ts','src/controller/goal-evidence.ts']){
  const plan=selectChanged([file]);assert.ok(!plan.unknown&&!plan.crosscut);
  assert.equal(feedbackCommands(plan).find(command=>command.kind==='focused').args.filter(arg=>arg===selected).length,1);
  assert.equal(requirements(plan).includes('engine'), file!=='src/controller/goal-evidence.ts');
 }
});

test('finite verification and immutable result feedback reaches original consumers with explicit runtime prerequisites',()=>{
 for(const file of ['tests/controller/goal-owner-continuation-context.test.mjs','tests/controller/goal-explicit-wait-resume.test.mjs','src/controller/governed-detail-format.ts','src/controller/governed-result.ts','src/controller/conversation-results.ts','src/controller/goal-evidence.ts','tests/controller/governed-result-publication.test.mjs','tests/pi/conversation-result-detail.test.mjs','tests/controller/criteria-refresh-failed-wait.test.mjs']){
  const plan=selectChanged([file]);for(const group of ['unit','sdk'])assert.ok(plan.groups.includes(group),file);
  const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  for(const consumer of ['tests/controller/goal-owner-continuation-context.test.mjs','tests/controller/goal-explicit-wait-resume.test.mjs','tests/controller/governed-result-publication.test.mjs','tests/pi/conversation-result-detail.test.mjs','tests/controller/goal-linked-completion.test.mjs','tests/controller/criteria-refresh-failed-wait.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 }
 for(const file of ['tests/cli/change-http.test.mjs','tests/ui/reviewer-pty-child.mjs','tests/ui/reviewer-pty.py','tests/ui/reviewer-pty.test.mjs','tests/controller/verification-cases-consumer.test.mjs','tests/controller/typed-nit-fixture.mjs','tests/controller/verification-cases-nit.test.mjs','tests/controller/bounded-drive-nit-runtime.test.mjs','tests/workflow/mixed-verification-runtime.test.mjs','tests/workflow/mixed-verification-runtime-worker.mjs'])assert.deepEqual(selectChanged([file]).groups,['verificationRuntime']);
 const runtime=aliasPlan('verificationRuntime');
 for(const need of ['engine','runtimeStorage','mixedRuntimeStorage'])assert.ok(requirements(runtime).includes(need));
 assert.ok(missingPrerequisites(runtime,{}).some(reason=>reason.startsWith('GITJIG_MIXED_RUNTIME_ROOT:')));
 assert.equal(feedbackBudgetMs(runtime),480000);assert.equal(feedbackBudgetMs({groups:['integrated','verificationRuntime']}),installedCommandsMs + 180_000 + 480_000);
 const shared=selectChanged(['tests/workflow/current-verification-fixture.mjs']);assert.equal(shared.crosscut,true);assert.ok(shared.groups.includes('verificationRuntime'));
 const args=feedbackCommands(runtime).find(c=>c.kind==='focused').args;
 for(const consumer of ['tests/controller/verification-cases-nit.test.mjs','tests/controller/bounded-drive-nit-runtime.test.mjs','tests/workflow/mixed-verification-runtime.test.mjs','tests/workflow/core-runtime.test.mjs','tests/controller/verification-case-amendment.test.mjs','tests/controller/interaction-runtime.test.mjs','tests/controller/application-derived-native.test.mjs'])assert.ok(args.includes(consumer));
 const legacy=selectChanged(['tests/controller/legacy-assignment-outcome-fixture.mjs']);assert.ok(legacy.groups.includes('lifecycleConvergence'));assert.ok(legacy.groups.includes('sdk'));
});


test('live role input and delivery attention retain their actual SDK, engine and terminal consumers',()=>{
 for(const file of ['src/controller/input-context.ts','src/controller/interaction.ts','src/controller/captured-input-presentation.ts','tests/controller/role-input-context.test.mjs','tests/controller/role-input-context-worker.mjs']){
  const plan=selectChanged([file]);for(const group of ['unit','sdk','verificationRuntime'])assert.ok(plan.groups.includes(group));
  const args=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);
  for(const consumer of ['tests/controller/role-input-context.test.mjs','tests/controller/input-context.test.mjs','tests/ui/reviewer-pty.test.mjs','tests/controller/interaction-runtime.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
  if(file==='src/controller/captured-input-presentation.ts')for(const group of ['ui','goalAnswerInstalled'])assert.ok(plan.groups.includes(group));
 }
 for(const file of ['src/controller/input-recovery.ts','tests/controller/input-delivery-status.test.mjs','tests/ui/input-delivery-attention-pty.test.mjs']){
  const plan=selectChanged([file]);assert.ok(plan.groups.includes('unit')&&plan.groups.includes('ui'));
  const args=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);
  for(const consumer of ['tests/controller/input-delivery-status.test.mjs','tests/ui/input-delivery-attention-pty.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 }
});


test('source-branch native feedback is finite and shared transport changes preserve old consumers',()=>{
 for(const file of ['src/controller/store.ts','src/controller/source-branch-previews.ts','tests/controller/source-branch-previews.test.mjs']){
  const plan=selectChanged([file]);assert.ok(plan.groups.includes('unit'));
  const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  assert.equal(args.filter(arg=>arg==='tests/controller/source-branch-previews.test.mjs').length,1);
 }
 for(const file of ['src/effects/source-policy.ts','tests/effects/native-source-branch.test.mjs']){
  const plan=selectChanged([file]);const shared=file==='src/effects/source-policy.ts';assert.deepEqual(plan.groups,[...(shared?['sourceSaveInstalled','sourceProposalMetadata','sourceProposalRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime','sourceSaveUiRuntime','sourceInitializedNative']:[]),'sourcePreviewNative','sourceSnapshotNative','sourceBranchNative']);assert.equal(feedbackBudgetMs(plan),shared?2940000:540000);assert.deepEqual(requirements(plan),shared?['engine','runtimeStorage','git','python','npmCache']:['git']);
 }
 for(const file of ['src/effects/git-process-child.ts','src/effects/native-git.ts']){
  const plan=selectChanged([file]);for(const group of ['git','sourceBranchNative','sourcePreviewNative'])assert.ok(plan.groups.includes(group),file);
  const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  for(const consumer of ['tests/effects/native-source-branch.test.mjs','tests/effects/git-process-child.test.mjs','tests/effects/native-git.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 }
 assert.equal(feedbackBudgetMs({groups:['git','sourceBranchNative','platform']}),660000);
 assert.equal(feedbackBudgetMs({groups:['integrated','sourceBranchNative']}),installedCommandsMs + 180_000 + 240_000);
});


test('free preview ownership retains a separate finite native lane and reset boundary',()=>{
 for(const file of ['src/controller/source-branch-preview-runtime.ts','tests/controller/source-branch-preview-runtime-worker.mjs','tests/effects/native-factory-boundary.test.mjs']){
  const plan=selectChanged([file]);assert.ok(plan.groups.includes('sourcePreviewNative'));assert.deepEqual(requirements(plan),file==='src/controller/source-branch-preview-runtime.ts'?['engine','runtimeStorage','git']:['git']);
  const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  for(const consumer of ['tests/effects/native-factory-boundary.test.mjs','tests/controller/source-branch-preview-runtime.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 }
 for(const file of ['src/controller/store.ts','src/app/reset.ts','tests/app/source-preview-reset.test.mjs']){
  const args=feedbackCommands(selectChanged([file])).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  assert.equal(args.filter(arg=>arg==='tests/app/source-preview-reset.test.mjs').length,1);
 }
 assert.equal(feedbackBudgetMs({groups:['sourcePreviewNative']}),120000);
 assert.equal(feedbackBudgetMs({groups:['git','sourceBranchNative','sourcePreviewNative','platform']}),780000);
});


test('supervisor read-only probe feedback needs no Git and preserves every original transport consumer',()=>{
 for(const file of ['tests/effects/git-process-child-probe.test.mjs','tests/effects/git-process-child-probe-preload.mjs','tests/effects/git-process-child-input.test.mjs']){
  const plan=selectChanged([file]);assert.deepEqual(plan.groups,['nativeSupervisor']);assert.deepEqual(requirements(plan),[]);assert.equal(feedbackBudgetMs(plan),60000);
 }
 const plan=selectChanged(['src/effects/git-process-child.ts']),args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
 for(const consumer of ['tests/effects/git-process-child.test.mjs','tests/effects/git-process-child-probe.test.mjs','tests/effects/git-process-child-input.test.mjs','tests/effects/native-git.test.mjs','tests/effects/native-source-branch.test.mjs','tests/effects/native-factory-boundary.test.mjs','tests/controller/source-branch-preview-runtime.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 assert.equal(feedbackBudgetMs({groups:['nativeSupervisor','git','sourceBranchNative','sourcePreviewNative','platform']}),840000);
});


test('durable preview writer and owner lease retain actual native proof and bounded metadata feedback',()=>{
 for(const file of ['src/controller/ownership.ts','src/controller/source-preview-writer.ts']){
  const plan=selectChanged([file]);for(const group of ['unit','sourcePreviewNative'])assert.ok(plan.groups.includes(group));
  const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  for(const consumer of ['tests/controller/ownership.test.mjs','tests/controller/owner-lease.test.mjs','tests/controller/source-preview-writer.test.mjs','tests/controller/source-branch-previews.test.mjs','tests/controller/source-branch-preview-runtime.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 }
 for(const file of ['tests/controller/owner-lease.test.mjs','tests/controller/source-preview-writer.test.mjs']){
  const plan=selectChanged([file]);assert.deepEqual(plan.groups,['unit']);assert.deepEqual(requirements(plan),[]);
 }
});


test('source-save factual metadata stays model-free while pinned Git roster retains native ownership checks',()=>{
 for(const file of ['src/controller/source-save-basis.ts','tests/controller/source-save-input.test.mjs','tests/controller/source-save-basis.test.mjs']){
  const plan=selectChanged([file]);assert.deepEqual(plan.groups,['unit']);assert.deepEqual(requirements(plan),[]);
  const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  for(const consumer of ['tests/controller/source-save-input.test.mjs','tests/controller/source-save-basis.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 }
 const plan=selectChanged(['tests/effects/native-source-basis.test.mjs']);assert.deepEqual(plan.groups,['sourcePreviewNative']);assert.deepEqual(requirements(plan),['git']);
 const args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
 for(const consumer of ['tests/effects/native-source-basis.test.mjs','tests/effects/native-factory-boundary.test.mjs','tests/controller/source-branch-preview-runtime.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 assert.equal(feedbackBudgetMs(plan),120000);
});


test('source snapshot batches retain independent native cost and exact pure/facade consumers',()=>{
 assert.deepEqual(aliasPlan('sourceSnapshotNative').groups,['sourceSnapshotNative']);
 const pure=selectChanged(['tests/effects/source-snapshot-projection.test.mjs']);assert.deepEqual(pure.groups,['unit']);assert.deepEqual(requirements(pure),[]);
 const native=selectChanged(['tests/effects/native-source-snapshot.test.mjs']);assert.deepEqual(native.groups,['sourceSnapshotNative']);assert.deepEqual(requirements(native),['git']);assert.equal(feedbackBudgetMs(native),180000);
 for(const file of ['src/effects/source-snapshot-projection.ts','src/controller/source-branch-preview-runtime.ts','src/effects/native-git.ts','src/effects/types.ts']){
  const plan=selectChanged([file]),args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  assert.ok(plan.groups.includes('sourceSnapshotNative'),file);assert.equal(args.filter(arg=>arg==='tests/effects/native-source-snapshot.test.mjs').length,1);
  if(file==='src/effects/source-snapshot-projection.ts')assert.equal(args.filter(arg=>arg==='tests/effects/source-snapshot-projection.test.mjs').length,1);
  if(file.includes('source-branch-preview-runtime'))for(const consumer of ['tests/effects/native-factory-boundary.test.mjs','tests/controller/source-branch-preview-runtime.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1);
 }
 assert.equal(feedbackBudgetMs({groups:['sourcePreviewNative','sourceSnapshotNative']}),300000);
 assert.equal(feedbackBudgetMs({groups:['nativeSupervisor','git','sourceBranchNative','sourcePreviewNative','sourceSnapshotNative','platform']}),1020000);
});


test('source proposal custody separates metadata and explicit original-runtime qualification',()=>{
 for(const alias of ['sourceProposalMetadata','sourceProposalRuntime'])assert.deepEqual(aliasPlan(alias).groups,[alias]);
 for(const file of ['tests/controller/source-publication-reader.test.mjs','tests/controller/source-snapshot-proposals.test.mjs','tests/controller/source-git-route.test.mjs']){
  const plan=selectChanged([file]);assert.deepEqual(plan.groups,['sourceProposalMetadata']);assert.deepEqual(requirements(plan),[]);assert.equal(feedbackBudgetMs(plan),60000);
 }
 const runtime=selectChanged(['tests/controller/source-snapshot-proposals-runtime.test.mjs']);
 assert.deepEqual(runtime.groups,['sourceProposalRuntime']);assert.equal(feedbackBudgetMs(runtime),180000);assert.deepEqual(requirements(runtime),['engine','runtimeStorage','git']);
 const missing=missingPrerequisites(runtime,{}).join(' ');for(const name of ['GITJIG_DOCKER_BINARY','GITJIG_DOCKER_CONFIG_DIRECTORY','GITJIG_RUNTIME_FIXTURE_ROOT','GITJIG_RUNTIME_IMAGE'])assert.ok(missing.includes(name),name);
 for(const file of ['src/controller/source-snapshot-proposals.ts','src/controller/source-proposal-artifact.ts','src/controller/source-branch-preview-runtime.ts','src/effects/native-git.ts','src/effects/types.ts','src/effects/source-policy.ts','src/cli/main.ts']){
  const plan=selectChanged([file]),args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  for(const consumer of ['tests/controller/source-snapshot-proposals.test.mjs','tests/controller/source-git-route.test.mjs','tests/controller/source-snapshot-proposals-runtime.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1,file+': '+consumer);
  if(file==='src/cli/main.ts')for(const group of ['unit','ui'])assert.ok(plan.groups.includes(group));
 }
 const transport=selectChanged(['src/effects/git-process-child.ts']);assert.equal(transport.groups.includes('sourceProposalRuntime'),false);
 const publication=selectChanged(['src/controller/source-publication-reader.ts']);assert.deepEqual(publication.groups,['sourceProposalMetadata','sourceProposalRuntime']);assert.equal(feedbackBudgetMs(publication),240000);
 assert.equal(feedbackBudgetMs({groups:['sourceProposalMetadata','sourceProposalRuntime','sourcePreviewNative','sourceSnapshotNative']}),540000);
});


test('initialized source resume preserves existing consumers with its own finite native lane',()=>{
 const direct=selectChanged(['tests/effects/native-initialized-resume.test.mjs']);assert.deepEqual(direct.groups,['sourceInitializedNative']);assert.deepEqual(aliasPlan('sourceInitializedNative').groups,direct.groups);assert.deepEqual(requirements(direct),['git']);assert.equal(feedbackBudgetMs(direct),120000);
 const legacy=selectChanged(['tests/controller/source-snapshot-legacy-custody-fixture.mjs']);assert.deepEqual(legacy.groups,['sourceProposalRuntime']);
 for(const file of ['src/effects/native-initialized.ts','src/effects/native-git.ts','src/effects/types.ts','src/effects/source-policy.ts','src/controller/source-branch-preview-runtime.ts','src/controller/source-snapshot-proposals.ts']){
  const plan=selectChanged([file]),args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  assert.ok(plan.groups.includes('sourceInitializedNative'),file);assert.equal(args.filter(arg=>arg==='tests/effects/native-initialized-resume.test.mjs').length,1,file);
  for(const consumer of ['tests/controller/source-snapshot-proposals-runtime.test.mjs','tests/controller/source-branch-preview-runtime.test.mjs','tests/effects/native-source-snapshot.test.mjs'])assert.equal(args.filter(arg=>arg===consumer).length,1,file+': '+consumer);
 }
 assert.equal(feedbackBudgetMs({groups:['sourceInitializedNative','sourcePreviewNative','sourceSnapshotNative','sourceProposalMetadata','sourceProposalRuntime']}),660000);
 assert.equal(selectChanged(['src/effects/git-process-child.ts']).groups.includes('sourceInitializedNative'),false);
});


test('source owner records add their real boundaries without dropping earlier integration consumers',()=>{
 const direct=selectChanged(['tests/controller/source-snapshot-actions.test.mjs']);assert.deepEqual(direct.groups,['sourceOwnerMetadata']);assert.deepEqual(requirements(direct),[]);assert.equal(feedbackBudgetMs(direct),60000);assert.deepEqual(aliasPlan('sourceOwnerMetadata').groups,direct.groups);
 for(const file of ['src/controller/source-snapshot-actions.ts','src/controller/source-snapshot-records.ts','src/controller/source-snapshot-execution.ts','src/controller/source-snapshot-proposals.ts','src/controller/integration-registry.ts','src/controller/integration-targets.ts','src/controller/integration-transmission.ts','src/controller/capacity.ts']){const plan=selectChanged([file]),args=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);assert.equal(plan.unknown,false,file);for(const consumer of ['tests/controller/source-snapshot-actions.test.mjs','tests/controller/source-snapshot-proposals-runtime.test.mjs'])assert.equal(args.filter(a=>a===consumer).length,1,file+': '+consumer);}
 const capacity=selectChanged(['src/controller/capacity.ts']);for(const group of ['unit','integration','integrationRead','publication'])assert.ok(capacity.groups.includes(group),group);
});

test('shared source runtime workers retain both finite custody and charged-dispatch lanes',()=>{for(const file of ['tests/controller/source-snapshot-proposals-runtime-worker.mjs','tests/controller/source-snapshot-runtime-cases.mjs']){const plan=selectChanged([file]);assert.deepEqual(plan.groups,['sourceProposalRuntime','sourceDispatchRaceRuntime','sourceReadRuntime','sourceReadAdverseRuntime','sourceProfileRuntime','sourceOwnerLifecycleRuntime','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime','sourceSaveUiRuntime','sourceDispatchRuntime']);assert.deepEqual(requirements(plan),['engine','runtimeStorage','git','python']);assert.equal(feedbackBudgetMs(plan),2100000);}const dispatch=selectChanged(['tests/controller/source-snapshot-dispatch-runtime.test.mjs']);assert.deepEqual(dispatch.groups,['sourceDispatchRuntime']);assert.equal(feedbackBudgetMs(dispatch),240000);assert.deepEqual(aliasPlan('sourceDispatchRuntime').groups,dispatch.groups);});

test('source read records and wrappers select explicit charged read consumers',()=>{
 for(const file of ['src/controller/source-snapshot-read-records.ts','src/controller/source-snapshot-actions.ts']){const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('sourceOwnerMetadata'));assert.ok(plan.groups.includes('sourceReadRuntime'));assert.ok(plan.groups.includes('sourceReadAdverseRuntime'));}
 for(const [file,group] of [['tests/controller/source-snapshot-reconciliation-runtime.test.mjs','sourceReadRuntime'],['tests/controller/source-snapshot-reconciliation-adverse-runtime.test.mjs','sourceReadAdverseRuntime']]){const plan=selectChanged([file]);assert.deepEqual(plan.groups,[group]);assert.equal(feedbackBudgetMs(plan),group==='sourceReadRuntime'?180000:240000);assert.deepEqual(requirements(plan),['engine','runtimeStorage','git']);assert.deepEqual(aliasPlan(group).groups,plan.groups);}
});

test('retained integration presentation selects its actual bilingual browser and terminal consumers',()=>{
 for(const file of ['src/ui/integration-presentation.ts','tests/ui/integration-presentation.test.mjs','src/ui/integration-browser.ts','src/ui/repository-commands.ts']){const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('integrationPresentation'));}
 const plan=aliasPlan('integrationPresentation');assert.equal(feedbackBudgetMs(plan),90000);assert.deepEqual(requirements(plan),['python','git']);const args=feedbackCommands(plan).flatMap(command=>command.args);for(const test of ['tests/ui/integration-presentation.test.mjs','tests/ui/integration-browser.test.mjs','tests/ui/integration-browser-pty.test.mjs','tests/ui/i18n.test.mjs'])assert.equal(args.filter(arg=>arg===test).length,1);
});

test('installed status feedback requires its explicit offline cache before invoking the private installer',()=>{
 for(const file of ['tests/installation/integration-status.test.mjs','tests/installation/integration-status-guard.mjs','tests/installation/integration-status-seed.mjs']){const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['integrationStatusInstalled']);assert.equal(feedbackBudgetMs(plan),360000);assert.deepEqual(requirements(plan),['python','git','npmCache']);assert.ok(missingPrerequisites(plan,{}).some(reason=>reason.startsWith('npm_config_cache:')));assert.ok(missingPrerequisites(plan,{npm_config_cache:'relative'}).length);}
 for(const file of ['src/ui/integration-presentation.ts','src/ui/integration-browser.ts','src/ui/repository-commands.ts','src/ui/index.ts','src/ui/locales/ko.ts','tests/cli/fork-ui-pty.py'])assert.ok(selectChanged([file]).groups.includes('integrationStatusInstalled'),file);
 assert.deepEqual(aliasPlan('integrationStatusInstalled').groups,['integrationStatusInstalled']);
});

 test('source owner close boundary has a finite isolated engine lane',()=>{const plan=selectChanged(['tests/controller/source-snapshot-owner-lifecycle-runtime.test.mjs']);assert.deepEqual(plan.groups,['sourceOwnerLifecycleRuntime']);assert.deepEqual(requirements(plan),['engine','runtimeStorage','git']);assert.equal(feedbackBudgetMs(plan),300000);assert.deepEqual(aliasPlan('sourceOwnerLifecycleRuntime').groups,plan.groups);});

test('per-action source profile runtime has an explicit finite engine boundary',()=>{for(const file of ['tests/controller/source-snapshot-profile-runtime.test.mjs','tests/controller/source-snapshot-profile-case.mjs']){const plan=selectChanged([file]);assert.deepEqual(plan.groups,['sourceProfileRuntime']);assert.deepEqual(requirements(plan),['engine','runtimeStorage','git']);assert.equal(feedbackBudgetMs(plan),120000);assert.deepEqual(aliasPlan('sourceProfileRuntime').groups,plan.groups);}const helper=selectChanged(['src/controller/source-native-profile.ts']);assert.deepEqual(helper.groups,['sourceProposalMetadata','sourceProfileRuntime']);});

test('save discovery keeps the original unreadable-page controls on the terminal path',()=>{
 const consumer='tests/ui/source-save-discovery-pty.test.mjs';
 const plan=selectChanged([consumer]);
 assert.deepEqual(plan.groups,['noviceDelivery']);
 assert.deepEqual(requirements(plan),['python']);
 for(const file of ['tests/ui/readiness-no-execution.mjs','src/ui/source-save.ts','src/ui/source-save-commands.ts','src/ui/command-discovery.ts','src/ui/index.ts','src/ui/i18n.ts','src/ui/choices.ts','src/ui/locales/en.ts','src/ui/locales/ko.ts','tests/controller/change-registry-fixture.mjs','tests/cli/fork-ui-pty.py']){
  const focused=feedbackCommands(selectChanged([file])).find(c=>c.kind==='focused');
  assert.equal(focused.args.filter(arg=>arg===consumer).length,1,file);
 }
});
test('owner source UI feedback preserves private-module versus actual Native scope',()=>{const unit=selectChanged(['tests/ui/source-save.test.mjs']);assert.deepEqual(unit.groups,['sourceSaveUi']);assert.deepEqual(requirements(unit),[]);assert.equal(feedbackBudgetMs(unit),90000);for(const file of ['tests/controller/source-snapshot-ui-case.mjs','tests/controller/source-snapshot-ui-runtime.test.mjs']){const plan=selectChanged([file]);assert.deepEqual(plan.groups,['sourceSaveUiRuntime']);assert.deepEqual(requirements(plan),['engine','runtimeStorage','git']);assert.equal(feedbackBudgetMs(plan),180000);}assert.deepEqual(new Set(selectChanged(['src/ui/source-save.ts']).groups),new Set(['noviceDelivery','sourceSaveInstalled','sourceSaveUi','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime','sourceSaveUiRuntime']));});

test('registered source terminal selection requires actual engine and Python while ordinary copy checks stay focused',()=>{for(const file of ['tests/controller/source-snapshot-terminal-runtime.test.mjs','tests/controller/source-snapshot-terminal-case.mjs','tests/ui/source-save-no-provider.mjs']){const plan=selectChanged([file]);const installed=!file.endsWith('source-snapshot-terminal-runtime.test.mjs');assert.deepEqual(plan.groups,[...installed?['sourceSaveInstalled']:[],'sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime']);assert.equal(feedbackBudgetMs(plan),installed?1020000:420000);assert.deepEqual(requirements(plan),installed?['engine','runtimeStorage','git','python','npmCache']:['engine','runtimeStorage','git','python']);}assert.ok(selectChanged(['src/ui/index.ts']).groups.includes('sourceSaveTerminalRuntime'));assert.ok(!requirements(selectChanged(['src/ui/locales/en.ts'])).includes('engine'));});

test('original terminal fault observers and dropped-return controls have their own finite lane',()=>{for(const file of ['tests/controller/source-snapshot-terminal-adverse-runtime.test.mjs','tests/controller/source-save-terminal-observer.mjs','tests/ui/source-save-drop-reply.mjs']){const plan=selectChanged([file]);const installed=file.endsWith('source-save-terminal-observer.mjs');assert.deepEqual(plan.groups,installed?['sourceSaveInstalled','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime']:['sourceSaveAdverseTerminalRuntime']);assert.equal(feedbackBudgetMs(plan),installed?1020000:240000);assert.deepEqual(requirements(plan),installed?['engine','runtimeStorage','git','python','npmCache']:['engine','runtimeStorage','git','python']);}assert.ok(selectChanged(['src/ui/source-save.ts']).groups.includes('sourceSaveAdverseTerminalRuntime'));});

test('current installed source-save feedback declares offline cache, real engine and shared installer consumers',()=>{for(const file of ['tests/installation/source-save.test.mjs','tests/installation/source-save-driver.mjs','tests/installation/source-save-guard.mjs']){const plan=selectChanged([file]);assert.deepEqual(plan.groups,['sourceSaveInstalled']);assert.equal(feedbackBudgetMs(plan),600000);assert.deepEqual(requirements(plan),['engine','runtimeStorage','git','python','npmCache']);}assert.ok(missingPrerequisites(aliasPlan('sourceSaveInstalled'),{}).some(item=>item.includes('npm_config_cache')));});

test('shared source installation selects all supported consumers and declares their required offline cache before building',()=>{
 const plan=selectChanged(['tests/installation/offline-source-fixture.mjs']);
 const focused=feedbackCommands(plan).find(c=>c.kind==='focused');
 assert.ok(plan.groups.includes('unit'));
 for(const name of [
  'context-refusal','conversation-start','hosted-receiver','installer-first-conversation',
  'integration-status','local','local-runtime','operational-limits','ordinary-recovery',
  'repository','repository-local','source-discovery','source-save','source-update'
 ]){
  const entry='tests/installation/'+name+'.test.mjs';
  assert.equal(focused.args.filter(file=>file===entry).length,1,entry);
  const missing=missingPrerequisites(selectChanged([entry]),{});
  assert.ok(missing.some(item=>item.startsWith('npm_config_cache:')),entry);
 }
 assert.equal(feedbackBudgetMs(plan),9_030_000);
});

function assertMissingOfflineCache(plan) {
 for(const env of [{},{npm_config_cache:'relative-cache'}]){
  assert.deepEqual(missingPrerequisites(plan,env).map(item=>item.split(':')[0]),['npm_config_cache']);
 }
}

test('installed publication and its local receiver select the two-revision journey',()=>{
 for(const entry of ['publication-journey.test.mjs','publication-native.mjs']){
  const plan=selectChanged(['tests/installation/'+entry]);
  assert.deepEqual(plan.groups,['publicationInstalled']);
  assert.deepEqual(requirements(plan),['python','npmCache']);
  assertMissingOfflineCache(plan);
  const commands=feedbackCommands(plan);
  assert.deepEqual(commands.map(c=>c.kind),['build','focused']);
  assert.deepEqual(commands[1].args.filter(file=>file.endsWith('.test.mjs')),['tests/installation/publication-journey.test.mjs']);
  assert.equal(commands[1].timeoutMs,360_000);
 }
});

test('shared process guard ABI keeps both current installed and source terminal consumers selected',()=>{const plan=selectChanged(['tests/cli/guarded-process-method.mjs']);assert.deepEqual(new Set(plan.groups),new Set(['contextRefusalInstalled','sourceDiscoveryInstalled','sourceSaveInstalled','sourceSaveUi','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime']));assert.equal(feedbackBudgetMs(plan),2070000);assert.deepEqual(selectChanged(['tests/cli/guarded-process-method.test.mjs']).groups,['sourceSaveUi']);});

test('PTY receipt timings remain a focused Python-only check and shared helper preserves installed/source consumers',()=>{for(const file of ['tests/cli/pty-action-times.test.mjs','tests/cli/pty-no-force.test.mjs']){const plan=selectChanged([file]);assert.deepEqual(plan.groups,['ptyReceipts']);assert.deepEqual(requirements(plan),['python']);assert.equal(feedbackBudgetMs(plan),60000);}const plan=selectChanged(['tests/cli/fork-ui-pty.py']);for(const group of ['ptyReceipts','sourceSaveInstalled','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime','integrationStatusInstalled','ordinaryRecoveryInstalled'])assert.ok(plan.groups.includes(group),group);});


test('unit and adapter feedback keep their serial rosters and isolate the long-running suites',()=>{
 const unit=aliasPlan('unit'),adapter={groups:['workflowAdapter']},combined={groups:['unit','workflowAdapter']};
 assert.equal(feedbackBudgetMs(unit),2100000);assert.equal(feedbackBudgetMs(adapter),1380000);assert.equal(feedbackBudgetMs(combined),2880000);
 const focused=plan=>feedbackCommands(plan).find(command=>command.kind==='focused'),tests=command=>command.args.filter(arg=>arg.endsWith('.test.mjs'));
 for (const plan of [unit, combined]) assert.equal(focused(plan).timeoutMs, plan===unit?900_000:1_080_000);
 const expected=new Set([...tests(focused(unit)),...tests(focused(adapter))]);assert.deepEqual(new Set(tests(focused(combined))),expected);assert.equal(tests(focused(combined)).length,expected.size);
 const nativeFile = 'tests/workflow/adapter-native-format.test.mjs';
 assert.equal(expected.has(nativeFile), false);
 const baselineFile = 'tests/controller/historical-baseline-refresh.test.mjs';
 assert.equal(expected.has(baselineFile), false);
 const prefixFile = 'tests/controller/planning-prefix.test.mjs';
 assert.equal(expected.has(prefixFile), false);
 for (const plan of [unit, combined, aliasPlan('historicalPlans')]) {
  const commands = feedbackCommands(plan);
  const prefix = commands.filter(command => command.kind === 'planning-prefix');
  assert.equal(prefix.length, 1);
  assert.deepEqual(tests(prefix[0]), [prefixFile]);
  assert.equal(prefix[0].timeoutMs, 600000);
  assert.equal(commands.filter(command => command.args.includes(prefixFile)).length, 1);
 }
 for (const plan of [unit, adapter, combined]) {
  const commands=feedbackCommands(plan), baseline=commands.filter(command=>command.kind==='historical-baseline');
  assert.equal(baseline.length,1);
  assert.deepEqual(tests(baseline[0]),[baselineFile]);
  assert.equal(baseline[0].timeoutMs,600000);
  assert.equal(commands.filter(command=>command.args.includes(baselineFile)).length,1);
 }

 for (const plan of [adapter, combined, {groups:['integrated','sdk','workflowAdapter']}]) {
  const commands = feedbackCommands(plan), native = commands.filter(command=>command.kind==='native-format');
  assert.equal(native.length, 1);
  assert.deepEqual(tests(native[0]), [nativeFile]);
  assert.equal(native[0].timeoutMs, 600000);
  assert.equal(commands.filter(command=>command.args.includes(nativeFile)).length, 1);
 }
 assert.equal(feedbackBudgetMs({groups:['integrated','sdk','workflowAdapter']}),installedCommandsMs + 180_000 + 480_000 + 180_000 + 600_000 + 600_000);
 assert.ok(focused(combined).args.includes('--test-concurrency=1'));assert.deepEqual(requirements(combined),[]);assert.equal(feedbackCommands(unit).find(command=>command.kind==='build').timeoutMs,60000);
 for(const [group,budget]of [['sourceSaveInstalled',600000],['sourceSaveTerminalRuntime',180000],['sourceSaveAdverseTerminalRuntime',240000]])assert.equal(feedbackBudgetMs({groups:[group]}),budget);
});

test('reported ordinary feedback command deadlines match the actual aggregate ceiling',()=>{
 for(const group of ['unit','ui','usabilityJourneys','conversationStartInstalled']){
  const plan=aliasPlan(group),commands=feedbackCommands(plan).filter(command=>command.kind!=='build');
  assert.equal(commands.reduce((sum,command)=>sum+command.timeoutMs,0),feedbackBudgetMs(plan),group);
 }
});

test('captured source discovery selects finite SDK and actual staging joins with explicit runtime storage',()=>{
 for(const file of ['src/controller/change-files.ts','src/workflow/source-catalogue.ts','tests/controller/source-discovery-runtime.test.mjs','tests/controller/source-discovery-context-runtime.test.mjs','tests/controller/source-discovery-runtime-fixture.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('sourceDiscoveryRuntime'));
  assert.ok(requirements(plan).includes('engine'));assert.ok(requirements(plan).includes('runtimeStorage'));
  const tests=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);
  for(const name of ['tests/controller/source-discovery-runtime.test.mjs','tests/controller/source-discovery-context-runtime.test.mjs','tests/controller/source-discovery-input.test.mjs','tests/workflow/source-catalogue.test.mjs'])assert.equal(tests.filter(f=>f===name).length,1);
 }
 const existing=selectChanged(['src/controller/change-files.ts']);assert.ok(existing.groups.includes('unit'));
 const retained=feedbackCommands(existing).filter(c=>c.kind==='focused').flatMap(c=>c.args);
 assert.ok(retained.includes('tests/controller/controller-fast.test.mjs'));assert.ok(retained.includes('tests/workflow/core-fast.test.mjs'));
 assert.deepEqual(aliasPlan('sourceDiscoveryRuntime').groups,['sourceDiscoveryRuntime']);
 assert.equal(feedbackBudgetMs(aliasPlan('sourceDiscoveryRuntime')),120000);
});

test('installed source discovery and process ownership retain distinct finite prerequisites',()=>{
 const plan=selectChanged(['tests/installation/source-discovery.test.mjs']);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['sourceDiscoveryInstalled']);
 for(const requirement of ['engine','runtimeStorage','python','npmCache'])assert.ok(requirements(plan).includes(requirement));
 assert.equal(feedbackBudgetMs(aliasPlan('sourceDiscoveryInstalled')),600000);
 const unit=selectChanged(['tests/installation/offline-source-runner.test.mjs']);assert.deepEqual(unit.groups,['unit']);assert.equal(requirements(unit).length,0);
 assert.ok(feedbackCommands(unit).some(command=>command.args.includes('tests/installation/offline-source-runner.test.mjs')));
});

test('shared offline, guard and terminal fixtures retain old consumers plus installed discovery',()=>{
 const previous={
  'tests/installation/offline-source-fixture.mjs':['sourceSaveInstalled','integrationStatusInstalled','unit'],
  'tests/cli/guarded-process-method.mjs':['sourceSaveInstalled','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime','sourceSaveUi'],
  'tests/cli/fork-ui-pty.py':['ptyReceipts','sourceSaveInstalled','sourceSaveTerminalRuntime','sourceSaveAdverseTerminalRuntime','integrationStatusInstalled','ui','unit','ordinaryRecoveryInstalled','managedFirstWorkInstalled','ordinaryManagedInstalled','managedAgentRecoveryInstalled'],
 };
 for(const [file,groups]of Object.entries(previous)){
  const plan=selectChanged([file]);assert.ok(plan.groups.includes('sourceDiscoveryInstalled'));for(const group of groups)assert.ok(plan.groups.includes(group),file+' '+group);
  const tests=feedbackCommands(plan).filter(c=>c.kind==='focused').flatMap(c=>c.args);assert.equal(tests.filter(f=>f==='tests/installation/source-discovery.test.mjs').length,1);
 }
 assert.ok(feedbackCommands(selectChanged(['tests/installation/offline-source-fixture.mjs'])).some(command=>command.args.includes('tests/installation/offline-source-runner.test.mjs')));
});

test('complete context estimation keeps pure and role consumers without an engine or provider prerequisite',()=>{
 for(const file of ['src/pi/context-budget.ts','tests/pi/context-budget.test.mjs','tests/pi/context-budget-session.test.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,file.startsWith('src/')?['contextRefusalInstalled','unit','workflowAdapter']:['unit','workflowAdapter']);assert.deepEqual(requirements(plan),file.startsWith('src/')?['python','npmCache']:[]);
  const tests=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);
  assert.equal(tests.filter(file=>file==='tests/pi/context-budget-session.test.mjs').length,1);assert.equal(tests.filter(file=>file==='tests/pi/context-budget.test.mjs').length,1);assert.ok(tests.includes('tests/workflow/adapter.test.mjs'));
 }
});

test('shared role framing and assembly refusals retain actual fast consumers',()=>{
 for(const file of ['src/workflow/role-framing.ts','tests/controller/role-input-budget.test.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['unit','workflowAdapter']);assert.deepEqual(requirements(plan),[]);
  const tests=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);
  for(const expected of ['tests/controller/role-input-budget.test.mjs','tests/pi/context-budget-session.test.mjs','tests/workflow/adapter.test.mjs'])assert.equal(tests.filter(file=>file===expected).length,1);
 }
});

test('context refusal keeps fast UI and installed cold-terminal consumers with finite prerequisites',()=>{
 const installed=aliasPlan('contextRefusalInstalled');assert.deepEqual(installed.groups,['contextRefusalInstalled']);assert.deepEqual(requirements(installed),['python','npmCache']);assert.equal(feedbackBudgetMs(installed),360000);
 const fast=aliasPlan('modelContextUi');assert.deepEqual(requirements(fast),[]);assert.equal(feedbackBudgetMs(fast),60000);
 for(const file of ['src/pi/context-budget.ts','src/ui/locales/en.ts','src/ui/locales/ko.ts','src/ui/change-commands.ts','src/ui/change-result.ts','src/ui/model-context-presentation.ts','src/ui/task-presentation.ts','tests/ui/model-context.test.mjs','tests/installation/context-refusal.test.mjs','tests/installation/source-discovery-install-guard.mjs','tests/installation/offline-source-fixture.mjs','tests/cli/guarded-process-method.mjs','tests/cli/fork-ui-pty.py','src/ui/index.ts']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('contextRefusalInstalled'),file);const tests=feedbackCommands(plan).filter(command=>command.kind==='focused').flatMap(command=>command.args);assert.equal(tests.filter(file=>file==='tests/installation/context-refusal.test.mjs').length,1);
 }
 for(const file of ['src/ui/locales/en.ts','src/ui/locales/ko.ts'])for(const group of ['sourceSaveUi','integrationStatusInstalled','ui','unit'])assert.ok(selectChanged([file]).groups.includes(group));
 for(const file of ['src/ui/change-commands.ts','src/ui/change-result.ts'])for(const group of ['ui','unit'])assert.ok(selectChanged([file]).groups.includes(group));
 for(const group of ['unit','workflowAdapter'])assert.ok(selectChanged(['src/pi/context-budget.ts']).groups.includes(group));
 const guard=selectChanged(['tests/installation/source-discovery-install-guard.mjs']);assert.ok(guard.groups.includes('sourceDiscoveryInstalled'));
 const shell=selectChanged(['src/ui/index.ts']);for(const group of ['sourceDiscoveryInstalled','sourceSaveInstalled','sourceSaveAdverseTerminalRuntime','sourceSaveTerminalRuntime','sourceSaveUi','integrationStatusInstalled','ui','unit'])assert.ok(shell.groups.includes(group));
});

test('fresh author recovery retains fast guards and its separate real-engine consumer with explicit prerequisites',()=>{
 const lane=aliasPlan('unusableAuthorRuntime');assert.equal(feedbackBudgetMs(lane),120000);assert.deepEqual(requirements(lane),['engine','runtimeStorage']);assert.ok(feedbackCommands(lane).some(c=>c.args.includes('tests/controller/unusable-author-runtime.test.mjs')));
 for(const file of ['src/controller/change-core.ts','tests/controller/bounded-drive.test.mjs','tests/controller/unusable-author-runtime.test.mjs']){const plan=selectChanged([file]);assert.ok(plan.groups.includes('unit'));assert.ok(plan.groups.includes('unusableAuthorRuntime'));}
 assert.ok(feedbackCommands(aliasPlan('unit')).some(c=>c.args.includes('tests/controller/bounded-drive.test.mjs')));
});

test('native scope projection retains ordinary fast consumers and a finite actual Git/engine endpoint lane',()=>{const focused=aliasPlan('projectedScopeRuntime');assert.equal(feedbackBudgetMs(focused),120000);assert.deepEqual(requirements(focused),['engine','runtimeStorage','git']);const commands=feedbackCommands(focused).flatMap(c=>c.args);assert.ok(commands.includes('tests/controller/projected-scope-runtime.test.mjs'));assert.ok(commands.includes('tests/controller/scope-repeat-runtime.test.mjs'));for(const file of ['src/controller/scope-projection.ts','src/controller/verification-strategies.ts','src/controller/change-core.ts']){const plan=selectChanged([file]);assert.ok(plan.groups.includes('unit')&&plan.groups.includes('projectedScopeRuntime'));}});

test('source npm activation selects finite local checks separately from real installed updates', () => {
 for (const file of ['install.mjs', 'src/installation/npm-activation.ts', 'src/cli/source-entry.ts', 'tests/installation/npm-activation.test.mjs']) {
  const plan = selectChanged([file]);assert.equal(plan.unknown, false);
  assert.deepEqual(plan.groups, file==='install.mjs'?['sourceNpm','installerHandoffInstalled']:['sourceNpm']);
  assert.deepEqual(requirements(plan), file==='install.mjs'?['python','npmCache']:['python']);
  assert.equal(feedbackBudgetMs(plan), file==='install.mjs'?660000:180000);
  const args = feedbackCommands(plan).find(command => command.kind === 'focused').args;
  assert.ok(args.includes('tests/installation/npm-activation.test.mjs'));assert.ok(args.includes('tests/installation/bootstrap-interactive.test.mjs'));
  assert.ok(!args.includes('tests/installation/source-update.test.mjs'));
 }
 const installed = selectChanged(['tests/installation/source-update.test.mjs']);
 assert.deepEqual(installed.groups, ['sourceNpmInstalled']);assert.ok(requirements(installed).includes('npmCache'));assert.ok(!requirements(installed).includes('engine'));
 assert.equal(feedbackBudgetMs(installed), 780000);
 const handoff=selectChanged(['tests/installation/installer-first-conversation.test.mjs']);
 assert.deepEqual(handoff.groups,['installerHandoffInstalled']);assert.deepEqual(requirements(handoff),['python','npmCache']);
 assert.equal(feedbackBudgetMs(handoff),480000);
 assert.ok(feedbackCommands(handoff).some(command=>command.args.includes('tests/installation/installer-first-conversation.test.mjs')));
});

test('source installer ownership preserves existing consumers and mixed feedback budgets', () => {
 assert.deepEqual(new Set(selectChanged(['install.sh']).groups), new Set(['sourceNpm', 'ui', 'runtimePreparation','installerHandoffInstalled']));
 assert.deepEqual(new Set(selectChanged(['src/cli/entry.ts']).groups), new Set(['sourceNpm', 'ui', 'unit']));
 assert.deepEqual(aliasPlan('sourceNpm').groups, ['sourceNpm']);assert.deepEqual(aliasPlan('sourceNpmInstalled').groups, ['sourceNpmInstalled']);
 for (const source of ['sourceNpm', 'sourceNpmInstalled','installerHandoffInstalled']) {
  const allowance = feedbackBudgetMs({groups: [source]});
  for (const original of [['verificationRuntime'], ['runtimePreparation'], ['ui', 'unit'], ['git', 'integrationInitialization', 'integrationPreparation', 'integrationRead', 'integrationSend']])
   assert.equal(feedbackBudgetMs({groups: [...original, source]}), feedbackBudgetMs({groups: original}) + allowance);
 }
 assert.ok(feedbackBudgetMs({groups: ['integrated', 'sourceNpm']}) >= feedbackBudgetMs({groups: ['integrated']}));
});

test('installation health adds bounded source feedback while preserving its installed prerequisite', () => {
 const source = selectChanged(['src/installation/handshake.ts']);
 assert.deepEqual(new Set(source.groups), new Set(['install', 'installationHealth']));
 assert.deepEqual(requirements(source), ['bundle']);
 const fixture = selectChanged(['tests/installation/handshake-context.test.mjs']);
 assert.deepEqual(fixture.groups, ['installationHealth']);
 assert.deepEqual(requirements(fixture), []);
 for (const plan of [source, fixture]) {
  const args = feedbackCommands(plan).filter(command => command.kind === 'focused').flatMap(command => command.args);
  for (const expected of ['tests/installation/handshake-context.test.mjs','tests/pi/context-budget.test.mjs','tests/pi/context-budget-session.test.mjs'])
   assert.equal(args.filter(file => file === expected).length, 1);
 }
});

test('local startup regressions enter finite unit feedback without selecting engine or paid boundaries',()=>{
 const unit=feedbackCommands(aliasPlan('unit')).filter(c=>c.kind==='focused').flatMap(c=>c.args);
 for(const file of ['tests/app/runtime-application.test.mjs','tests/app/startup-activation.test.mjs']){
  const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.deepEqual(plan.groups,['unit']);assert.deepEqual(requirements(plan),[]);assert.equal(unit.filter(x=>x===file).length,1);
 }
 const pending='tests/workflow/planning-pending-accounting.test.mjs';assert.equal(unit.filter(x=>x===pending).length,1);assert.deepEqual(new Set(selectChanged([pending]).groups),new Set(['unit','workflowAdapter','sdk']));
});

test('extracted runtime profile retains the original scope qualification boundary',()=>{
 const before=selectChanged(['src/execution/container-scope.ts']);
 const after=selectChanged(['src/execution/runtime-profile.ts']);
 assert.deepEqual(after.groups,before.groups);
 assert.deepEqual(requirements(after),requirements(before));
 assert.ok(feedbackCommands(before).some(c => c.args.includes('tests/controller/check-output-recovery.test.mjs')));
 const storage='src/execution/scope-storage.ts';
 assert.deepEqual(selectChanged([storage]).groups,before.groups.filter(g=>g!=='checkOutputRecovery'));
 assert.deepEqual(selectChanged([storage,'src/execution/container-scope.ts']).groups,before.groups);
});

test('development episodes and qualified historical BASE retain actual core, parser and terminal feedback',()=>{
 const core=aliasPlan('developmentAllowanceCore'),consumer=aliasPlan('developmentAllowanceConsumers');
 assert.deepEqual(requirements(core),[]);assert.deepEqual(requirements(consumer),['python']);assert.equal(feedbackBudgetMs(core),720000);
 const files=feedbackCommands(core).flatMap(command=>command.args);
 for(const file of ['tests/controller/development-allowance.test.mjs','tests/controller/historical-baseline-refresh.test.mjs','tests/workflow/historical-baseline-profile.test.mjs','tests/workflow/criteria-delivery-alias.test.mjs','tests/controller/retained-baseline-reuse.test.mjs','tests/controller/role-input-budget.test.mjs'])assert.ok(files.includes(file));
 const selected=selectChanged(['src/controller/development-allowance.ts']);assert.equal(selected.unknown,false);assert.ok(selected.groups.includes('developmentAllowanceCore'));assert.ok(selected.groups.includes('developmentAllowanceConsumers'));assert.ok(selected.groups.includes('unit'));
 for(const file of ['src/workflow/historical-baseline.ts','tests/controller/historical-baseline-refresh.test.mjs','tests/workflow/historical-baseline-profile.test.mjs']){const plan=selectChanged([file]);assert.equal(plan.unknown,false);assert.ok(plan.groups.includes('developmentAllowanceCore'));}
});
test('every Pi and Claude bridge test file is selected by a feedback group',()=>{
 // A bridge or provider test that no group selects silently stops running.
 const selected=new Set(Object.values(GROUPS).flatMap(group=>group.tests));
 const files=readdirSync(new URL('../pi/',import.meta.url)).filter(name=>name.endsWith('.test.mjs')).map(name=>'tests/pi/'+name);
 assert.ok(files.length>0);
 assert.deepEqual(files.filter(file=>!selected.has(file)),[]);
});
