// Controlled readiness premise only; this does not certify verification or review.
// Capture IO, destination admission, copy confirmation and byte delivery stay real.
import assert from 'node:assert/strict';

export function installControlledCopyReadiness(target,input) {
 const methods=['captureSourceSaveInput','assertCurrentEvidenceAt','assertSourceSaveInput'];
 const originals=new Map(methods.map(name=>[name,Object.getOwnPropertyDescriptor(target,name)]));
 target.captureSourceSaveInput=async function(workId){
  assert.equal(workId,input.workId);return structuredClone(input);
 };
 target.assertCurrentEvidenceAt=function(value){
  assert.deepEqual(value,input.evidence);
  const current=this.s.one('SELECT epoch,generation FROM works WHERE id=?',input.workId);
  assert.equal(current?.epoch,input.evidence.epoch,'Original work epoch changed');
  assert.equal(current?.generation,input.evidence.generation,'Original work generation changed');
 };
 target.assertSourceSaveInput=function(value){
  assert.deepEqual(value,input);this.assertCurrentEvidence(value.evidence);
 };
 return()=>{
  for(const [name,descriptor] of originals)
   if(descriptor)Object.defineProperty(target,name,descriptor);else delete target[name];
 };
}
