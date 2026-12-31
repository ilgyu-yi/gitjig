// Actual Controller, SQLite, capture/byte IO; controlled readiness premise only.
// This fixture does not certify planning, verification or independent review.
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {freeze,delta} from '../../dist/controller/change-files.js';
import {installControlledCopyReadiness} from '../helpers/controlled-copy-readiness.mjs';
export async function folderCopyWorld(t,{controlled=true,git=false}={}) {
 const root=await temporaryDirectory('reviewed-folder-copy'),home=path.join(root,'home'),source=path.join(root,'source');let c,restoreReadiness,passed=false;
 t.after(async()=>{let closed=false;try{await c?.close();closed=true;}finally{restoreReadiness?.();if(closed&&passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained folder-copy fixture '+root);}});
 await fs.mkdir(source);await fs.mkdir(path.join(source,'empty'));await fs.mkdir(path.join(source,'nested'));
 await fs.writeFile(path.join(source,'nested','app.cjs'),'console.log("Hello 한국어")\n');await fs.writeFile(path.join(source,'start.sh'),'#!/bin/sh\nnode nested/app.cjs\n',{mode:0o700});
 await fs.writeFile(path.join(source,'binary.dat'),Buffer.from([0,1,255,4]));await fs.writeFile(path.join(source,'.env.example'),'PUBLIC_EXAMPLE=1\n');
 if(git){await fs.mkdir(path.join(source,'.git'));await fs.writeFile(path.join(source,'.git','HEAD'),'ref: refs/heads/main\n');}
 c=await openController({installationHome:home});await c.registerProject({id:'P',sourceRoot:source});
 const {workId}=await c.beginChange({projectId:'P',request:'Owner original product request 한국어'}),conversation=c.createConversation({projectId:'P'}).conversationId;
 c.setDraft({conversationId:conversation,expectedRevision:0,text:'Owner unsent product prompt 한글'});
 const candidate=await freeze(source,path.join(home,'copy-candidate'),{}),w=c.store.one('SELECT epoch,generation FROM works WHERE id=?',workId);
 // Expose an actual selected complete capture to the ordinary result reader. Quality
 // eligibility remains controlled separately below; this row grants no review standing.
 const baseRow=c.store.one('SELECT v.data FROM change_versions v JOIN change_state s ON s.base=v.id WHERE s.work=?',workId);
 const candidateVersion=c.changeCore.newVersion(workId,'candidate',path.join(home,'copy-candidate'),
  {manifest:candidate.manifest,delta:delta(JSON.parse(baseRow.data).manifest,candidate.manifest)},candidate.digest);
 c.store.run('UPDATE change_state SET candidate=? WHERE work=?',candidateVersion,workId);
 const input={scopeDigest:'controlled-readiness-only',workId,projectId:'P',projectRoot:source,sourceId:c.store.one('SELECT source FROM works WHERE id=?',workId).source,
  evidence:{workId,epoch:w.epoch,generation:w.generation,fingerprint:'c'.repeat(64),
   versions:{base:'test-base',candidate:candidateVersion,contracts:'test-contracts',plan:'test-plan',verification:'test-verification',requirements:null}},
  base:{kind:'base',versionId:'test-base',root:path.join(home,'copy-candidate'),...candidate},candidate:{kind:'candidate',versionId:candidateVersion,root:path.join(home,'copy-candidate'),...candidate}};
 if(controlled)restoreReadiness=installControlledCopyReadiness(c.changeCore,input);
 return{root,home,source,c,workId,conversation,input,destination:path.join(root,'delivered'),pass:()=>passed=true};
}
