/** Private offline installation of the current source, followed by actual installed
 * CLI/SDK consumers. Role decisions and the development scope are controlled. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {checkout,offlineSourceInstallation,inventory} from './offline-source-fixture.mjs';
import { sourceTimeoutMs } from './source-timeouts.mjs';

// The serial consumers include a 540-second historical refresh. Keep the installation
// and final inventories outside the consumer deadline.
test('owner limit customization and the development/result journey reach the actual private installation', {timeout: sourceTimeoutMs.limits},async t=>{
 const f=await offlineSourceInstallation(t,'operational-limits',{retain:process.env.GITJIG_RETAIN_INSTALLATION_FIXTURE==='1'});
 const harness=path.join(f.root,'installed consumers');await fs.mkdir(harness);
 await fs.cp(path.join(checkout,'tests'),path.join(harness,'tests'),{recursive:true});
 await fs.symlink(path.join(f.payload,'dist'),path.join(harness,'dist'));
 await fs.symlink(path.join(f.payload,'node_modules'),path.join(harness,'node_modules'));
 await fs.symlink(path.join(f.payload,'runtime'),path.join(harness,'runtime'));
 for(const name of ['package.json','MISSION.md','PRINCIPLES.md','DESIGN.md','CONTRACTS.md'])await fs.copyFile(path.join(f.payload,name),path.join(harness,name));
 const cases=['tests/app/operational-limits.test.mjs','tests/controller/native-history-snapshot.test.mjs','tests/controller/development-allowance.test.mjs','tests/controller/goal-native.test.mjs','tests/controller/goal-reopen.test.mjs','tests/controller/historical-baseline-refresh.test.mjs','tests/controller/governed-detail-chunks.test.mjs','tests/pi/conversation-result-detail.test.mjs'];
 const before=await inventory(path.join(harness,'tests'));
 const output=await f.run(process.execPath,['--test','--test-concurrency=1',...cases],'installed-operational-consumers',{
  // Historical BASE refresh has 540 seconds, then allow another 180 for
  // the other seven serial consumers and their process overhead.
  timeout:720_000,workdir:harness,environment:{...f.env,GITJIG_TEST_CLI_ENTRY:path.join(f.payload,'dist/cli/entry.js')},
 });
 assert.match(output,/(?:fail 0|failures 0)/);assert.match(output,/(?:cancelled 0|cancelled: 0)/);
 assert.deepEqual(await inventory(path.join(harness,'tests')),before,'Verification inputs changed');
 await f.assertCurrent();assert.deepEqual(await inventory(f.payload),f.payloadBefore,'Installed payload changed during consumption');
 const receipt={version:1,controlled:true,liveProvider:false,sourceInputs:f.inputs,payload:f.payload,command:f.command,
  installedInventorySha256:createHash('sha256').update(JSON.stringify(f.payloadBefore)).digest('hex'),cases,
  testsSha256:createHash('sha256').update(JSON.stringify(before)).digest('hex'),
  originalGroupsJoined:f.groups.size===0,checks:f.invocations.map(({label,code,signal,expired,overflow,aborted})=>({label,code,signal,expired,overflow,aborted})),
  scope:'Private installation of current whole shipping source; configured/default/retained CLI, actual source capture, large episode state, controlled implementation/checks/independent role review, public criteria-refresh planning/repair accounting, actual cold CLI completed-Goal reopening plus fresh original-Goal author/distinct review, original >64MiB publication and scoped Pi/UI pages. No live-provider or historical original Goal completion claim.'};
 await fs.writeFile(path.join(f.root,'operational-limits-acceptance.json'),JSON.stringify(receipt,null,2)+'\n',{mode:0o600});
 t.diagnostic('Installed acceptance: '+path.join(f.root,'operational-limits-acceptance.json'));f.pass();
});
