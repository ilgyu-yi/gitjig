import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {fixtureQualificationBudgets,fixtureQualificationCheckTimeout,fixtureAssertQualificationBudgets} from './current-verification-fixture.mjs';

test('owner-selected qualification deadlines cover the suite, launcher, governed check and aggregate',()=>{
 const defaults=fixtureQualificationBudgets();assert.equal(defaults.version,3);assert.equal(defaults.workerTimeoutMs,14400000);assert.equal(defaults.installedAcceptanceTimeoutMs,900000);
 assert.equal(defaults.caseSuiteTimeoutMs,120000);assert.equal(defaults.caseProcessTimeoutMs,150000);
 assert.equal(fixtureQualificationCheckTimeout(defaults,7),1200000);
 for(const value of ['1000','3600000','72000000',String(2**31-1-3270000)]){
  const selected=fixtureQualificationBudgets({GITJIG_QUALIFICATION_WORKER_TIMEOUT_MS:value});
  assert.equal(selected.workerTimeoutMs,Number(value));assert.equal(selected.aggregateTimeoutMs,Number(value)+3150000);
  assert.equal(selected.wrapperTimeoutMs,Number(value)+3270000);assert.equal(selected.installedAcceptanceWrapperMs,1020000);assert.deepEqual(fixtureAssertQualificationBudgets(selected),selected);
 }
 for(const value of ['0','999','-1','1.5','Infinity','',String(2**31-3270000),'9007199254740992'])assert.throws(()=>fixtureQualificationBudgets({GITJIG_QUALIFICATION_WORKER_TIMEOUT_MS:value}),/GITJIG_QUALIFICATION_WORKER_TIMEOUT_MS/);
 const custom=fixtureQualificationBudgets({GITJIG_QUALIFICATION_WORKER_TIMEOUT_MS:'2000',GITJIG_QUALIFICATION_INSTALLED_TIMEOUT_MS:'2400000',GITJIG_QUALIFICATION_CASE_TIMEOUT_MS:'240000'});
 assert.equal(custom.caseProcessTimeoutMs,270000);assert.equal(custom.installedAcceptanceWrapperMs,2520000);assert.equal(custom.aggregateTimeoutMs,5732000);
 assert.equal(fixtureQualificationCheckTimeout(custom,7),2040000);assert.deepEqual(fixtureAssertQualificationBudgets(custom),custom);
 for(const value of ['999','-1','1.5','',String(2**31-1)])assert.throws(()=>fixtureQualificationBudgets({GITJIG_QUALIFICATION_CASE_TIMEOUT_MS:value}),/GITJIG_QUALIFICATION_CASE_TIMEOUT_MS|case deadlines/);
 for(const value of ['0','999','-1','1.5','Infinity','',String(2**31-1),'9007199254740992'])assert.throws(()=>fixtureQualificationBudgets({GITJIG_QUALIFICATION_INSTALLED_TIMEOUT_MS:value}),/GITJIG_QUALIFICATION_INSTALLED_TIMEOUT_MS/);
 const legacy={version:1,workerTimeoutMs:3600000,aggregateTimeoutMs:4500000,wrapperTimeoutMs:4620000,postJoinMs:120000};assert.deepEqual(fixtureAssertQualificationBudgets(legacy),legacy);assert.throws(()=>fixtureAssertQualificationBudgets({...legacy,installedAcceptanceTimeoutMs:900000}),/literal/);
 const previous={version:2,workerTimeoutMs:14400000,installedAcceptanceTimeoutMs:900000,installedAcceptanceWrapperMs:1020000,aggregateTimeoutMs:16200000,wrapperTimeoutMs:16320000,postJoinMs:120000};
 assert.deepEqual(fixtureAssertQualificationBudgets(previous),previous);
 assert.equal(fixtureQualificationCheckTimeout(previous,7),180000);
 assert.throws(()=>fixtureAssertQualificationBudgets({...previous,caseProcessTimeoutMs:150000}),/coherent/);
 assert.throws(()=>fixtureAssertQualificationBudgets({...defaults,aggregateTimeoutMs:4500000}),/coherent/);
 assert.throws(()=>fixtureAssertQualificationBudgets({...defaults,caseProcessTimeoutMs:20000}),/coherent/);
});

test('actual worker rejects drift before SDK or original home access and reports the captured budget',async t=>{
 const root=await temporaryDirectory('gitjig-qualification-budgets-');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.copyFile('tests/installation/principle-journey-runtime-worker.mjs',path.join(root,'worker.mjs'));
 await fs.copyFile('tests/workflow/current-verification-fixture.mjs',path.join(root,'codec.mjs'));
 const environment={...process.env};delete environment.NODE_TEST_CONTEXT;
 const selected=fixtureQualificationBudgets({GITJIG_QUALIFICATION_WORKER_TIMEOUT_MS:'72000000'}),forbidden=path.join(root,'forbidden-home');
 for(const invalid of [false,'aggregate','installed-wrapper','case-wrapper']){
  const config=path.join(root,String(invalid)+'.json'),receipt=config+'.receipt';
  await fs.writeFile(config,JSON.stringify({home:forbidden,payload:forbidden,root:forbidden,qualificationBudgets:{...selected,...(invalid==='aggregate'?{aggregateTimeoutMs:4500000}:invalid==='installed-wrapper'?{installedAcceptanceWrapperMs:1000}:invalid==='case-wrapper'?{caseProcessTimeoutMs:20000}:{})},prepareQualificationBudgetsOnly:receipt}));
  const operation=promisify(execFile)(process.execPath,[path.join(root,'worker.mjs'),config],{env:environment,timeout:10000,maxBuffer:1048576});
  if(invalid){await assert.rejects(operation,/coherent/);await assert.rejects(fs.access(receipt),{code:'ENOENT'});}
  else{await operation;assert.deepEqual(JSON.parse(await fs.readFile(receipt)),{qualificationBudgets:selected,controllerOpened:false,providerRequests:0});}
  await assert.rejects(fs.access(forbidden),{code:'ENOENT'});
 }
});
