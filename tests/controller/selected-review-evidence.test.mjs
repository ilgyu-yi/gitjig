/** Pure host-record controls: synthetic rows/entries, no SDK/Controller/provider/native claim. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {projectSelectedReview,boundSelectedReviews} from '../../dist/controller/selected-review-evidence.js';
const hash=s=>createHash('sha256').update(s).digest('hex');
function fixture(){
 const content='module.exports=3;\n',scope={sourceId:'candidate:consumer.cjs',startLine:1,endLine:2};
 const protocol={version:1,summary:'DISTINCTIVE COMPLETE REVIEW BODY',findings:[{requirementId:'R1',severity:'blocking',repair:'unknown',description:'DUMMY finding must remain verbatim, never turn into clear',evidence:['candidate:consumer.cjs:1']}],assessedScope:[scope],outcome:'findings'};
 const raw=JSON.stringify(protocol),tuple={contracts:'K',requirements:'R',base:'B',candidate:'C',plan:'P',verification:'V'};
 const exposure={...scope,launchId:'L',version:'C',side:'candidate',path:'consumer.cjs',sourceSha256:hash(content),rangeSha256:hash(content),producer:'prompt'};
 return {workId:'W',epoch:3,generation:1,versions:tuple,reviewKey:'behavior-review',purpose:'behavior',requiredPaths:['consumer.cjs'],
  launch:{id:'L',work:'W',run:'RUN',role:'reviewer',status:'COMPLETE',epoch:3,data:JSON.stringify({stage:'fresh-review',reviewKey:'behavior-review',purpose:'behavior',requiredPaths:['consumer.cjs'],inputVersions:tuple,cleanup:'removed',historyRef:'/synthetic/not-read',nativeSessionId:'S'})},
  run:{id:'RUN',work:'W',epoch:3,generation:1,phase:'SETTLED',reservation:'consumed',data:JSON.stringify({cleanup:'removed',historyRef:'/synthetic/not-read',nativeSessionId:'S',nativeCheckpoint:{sessionId:'S',leafId:'PREFIX',bytes:1,sha256:'a'.repeat(64)}})},
  outputs:[{id:'INTERMEDIATE',launch:'L',status:'accounted-intermediate',raw:'old partial advocacy',data:'{}'},{id:'FINAL',launch:'L',status:'usable',raw,data:JSON.stringify({terminal:'complete',rawFinalTruncated:false,omittedFindingCount:0,issues:[],nativeEntryId:'FINAL-ENTRY',historyRef:'/synthetic/not-read',protocol,exposures:[exposure]})}],
  entries:[{type:'message',id:'FINAL-ENTRY',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:raw}]}}],
  bundle:{requirements:[],contracts:'controlled fixture',sources:[{id:scope.sourceId,version:'C',side:'candidate',path:'consumer.cjs',content,sha256:hash(content),exposeInPrompt:true}],requiredScope:[scope],context:{}}};
}
const change=(x,key,fn)=>{const d=JSON.parse(x[key].data);fn(d);x[key].data=JSON.stringify(d);};
test('selected complete final preserves distinctive raw/nonempty findings/scope beside intermediate',()=>{
 const input=fixture(),out=projectSelectedReview(input);assert.equal(out.outputId,'FINAL');assert.equal(out.epoch,input.launch.epoch);assert.equal(out.generation,input.run.generation);assert.match(boundSelectedReviews('binding',[out]).semantics,/original producer provenance, not current action authority/);assert.equal(out.raw,input.outputs[1].raw);assert.equal(JSON.parse(out.raw).findings.length,1);assert.equal(JSON.parse(out.raw).outcome,'findings');assert.equal(out.rawSha256,hash(out.raw));assert.equal(out.assessedScope[0].sourceId,'candidate:consumer.cjs');assert.ok(!JSON.stringify(out).includes('/synthetic/not-read'));assert.equal(boundSelectedReviews('binding',[out]).reviews.length,1);
});
test('foreign/stale/role/roster/ambiguous/loss/malformed/native/scope guards refuse, never omit',()=>{
 const cases=[x=>x.launch.work='FOREIGN',x=>x.run.epoch++,x=>change(x,'launch',d=>d.inputVersions.candidate='STALE'),x=>x.launch.role='implementer',x=>change(x,'launch',d=>d.reviewKey='wrong'),x=>x.outputs.push({...x.outputs[1],id:'DUP'}),x=>x.outputs.splice(1,1),x=>x.entries=[],x=>x.entries[0].message.content[0].text='OTHER',x=>change(x,'run',d=>d.nativeSessionId='OTHER'),x=>x.launch.data='{malformed',x=>x.outputs[1].raw='x'.repeat(128*1024+1),x=>{const m=JSON.parse(x.outputs[1].data);m.rawFinalTruncated=true;x.outputs[1].data=JSON.stringify(m);},x=>{const m=JSON.parse(x.outputs[1].data);m.omittedFindingCount=1;x.outputs[1].data=JSON.stringify(m);},x=>{const m=JSON.parse(x.outputs[1].data);m.exposures[0].rangeSha256='WRONG';x.outputs[1].data=JSON.stringify(m);}];
 for(const mutate of cases){const input=fixture();mutate(input);assert.throws(()=>projectSelectedReview(input),/SELECTED_REVIEW_EVIDENCE_UNAVAILABLE/);}
});
test('selected review reports loss before checking the original native checkpoint', () => {
    const input = fixture();
    change(input, 'run', data => { data.nativeCheckpoint.sha256 = [data.nativeCheckpoint.sha256]; });
    change(input.outputs, 1, data => { data.rawFinalTruncated = true; });
    assert.throws(() => projectSelectedReview(input), /selected final incomplete\/known loss\/validation issues/);
    change(input.outputs, 1, data => { data.rawFinalTruncated = false; });
    assert.throws(() => projectSelectedReview(input), /native checkpoint shape unavailable/);
});

test('projection refuses serialized/reference limits without partial evidence',()=>{
 const out=projectSelectedReview(fixture());assert.throws(()=>boundSelectedReviews('binding',Array.from({length:65},()=>out)),/references exceed64/);assert.throws(()=>boundSelectedReviews('binding',[{...out,raw:'x'.repeat(128*1024)},{...out,raw:'y'.repeat(128*1024)}]),/exceeds256KiB/);
});

test('byte-small review with more than64 combined scope ranges retains every range',()=>{
 const input=fixture(),source=input.bundle.sources[0],meta=JSON.parse(input.outputs[1].data);
 const sources=Array.from({length:22},(_,i)=>({...source,id:i===0?source.id:'candidate:f'+i+'.cjs',path:i===0?source.path:'f'+i+'.cjs'}));
 const scopes=sources.map(s=>({sourceId:s.id,startLine:1,endLine:2}));
 input.bundle.sources=sources;input.bundle.requiredScope=scopes;
 meta.protocol.assessedScope=scopes;meta.exposures=scopes.map((scope,i)=>({...meta.exposures[0],...scope,path:sources[i].path}));
 input.outputs[1].raw=JSON.stringify(meta.protocol);input.outputs[1].data=JSON.stringify(meta);input.entries[0].message.content[0].text=input.outputs[1].raw;
 const out=projectSelectedReview(input),projection=boundSelectedReviews('binding',[out]);
 assert.equal(out.requiredScope.length+out.assessedScope.length+out.exposures.length,66);assert.equal(projection.reviews.length,1);assert.equal(projection.reviews[0].assessedScope.length,22);assert.ok(Buffer.byteLength(JSON.stringify(projection))<256*1024);
});

test('selected physical review binds original input policy without reinterpreting legacy reviews',async()=>{
 const {roleFraming}=await import('../../dist/workflow/role-framing.js');
 function physical(content='module.exports=3;\n',lineCount=1){
  const input=fixture(),meta=JSON.parse(input.outputs[1].data);
  Object.assign(input.bundle.sources[0],{content,sha256:hash(content)});
  Object.assign(meta.exposures[0],{sourceSha256:hash(content),rangeSha256:hash(content),endLine:content.split('\n').length});
  input.bundle.context.sourceScopeInput={version:2};input.bundle.requiredScope[0].endLine=lineCount;
  meta.protocol.assessedScope[0].endLine=lineCount;input.outputs[1].raw=JSON.stringify(meta.protocol);input.outputs[1].data=JSON.stringify(meta);
  input.entries[0].message.content[0].text=input.outputs[1].raw;
  change(input,'launch',d=>d.sourceScopeInput={version:2});
  input.entries.unshift({type:'message',id:'INPUT',message:{role:'user',content:[{type:'text',text:roleFraming('reviewer',input.bundle).prompt}]}});
  return input;
 }
 const good=physical(),out=projectSelectedReview(good);assert.equal(out.assessedScope[0].endLine,1);assert.equal(out.exposures[0].endLine,2);
 for(const mutate of [
  x=>change(x,'launch',d=>delete d.sourceScopeInput),
  x=>{change(x,'launch',d=>delete d.sourceScopeInput);delete x.bundle.context.sourceScopeInput;},
  x=>delete x.bundle.context.sourceScopeInput,
  x=>x.entries.shift(),
  x=>{x.entries[0].message.content[0].text=roleFraming('reviewer',{...x.bundle,context:{}}).prompt;}
 ]){const bad=physical();mutate(bad);assert.throws(()=>projectSelectedReview(bad),/source scope declaration/);}
 const missing=physical('one\ntwo\nthree\nfour\n',4),meta=JSON.parse(missing.outputs[1].data);
 meta.protocol.assessedScope[0].endLine=3;missing.outputs[1].raw=JSON.stringify(meta.protocol);missing.outputs[1].data=JSON.stringify(meta);
 missing.entries[1].message.content[0].text=missing.outputs[1].raw;
 assert.throws(()=>projectSelectedReview(missing),/assessed\/required scope unsupported/);
 assert.equal(projectSelectedReview(fixture()).requiredScope[0].endLine,2);
});

test('prospective selected review v2 losslessly fits the reproduced complete large proof within the original wire bound',async()=>{
 const {decodeSelectedReviewEvidence,readSelectedReviewEvidence,selectedReviewEvidenceFootprint,parseSelectedReviewEvidence}=await import('../../dist/workflow/selected-review-transport.js');
 const input=fixture(),source=input.bundle.sources[0],meta=JSON.parse(input.outputs[1].data);
 const sources=Array.from({length:244},(_,index)=>({...source,id:'candidate:'+('directory/'.repeat(3))+'source-'+index+'.cjs',path:('directory/'.repeat(3))+'source-'+index+'.cjs'}));
 const scopes=sources.map(s=>({sourceId:s.id,startLine:1,endLine:2}));input.bundle.sources=sources;input.bundle.requiredScope=scopes;input.requiredPaths=sources.map(s=>s.path);change(input,'launch',d=>d.requiredPaths=input.requiredPaths);
 meta.protocol.assessedScope=scopes;meta.exposures=Array.from({length:450},(_,index)=>({...meta.exposures[0],...scopes[index%244],path:sources[index%244].path,launchId:input.launch.id,producer:index%2?'read':'prompt',...(index%2?{toolCallId:'actual-call-'+index}:{})}));
 input.outputs[1].raw=JSON.stringify(meta.protocol);input.outputs[1].data=JSON.stringify(meta);input.entries[0].message.content[0].text=input.outputs[1].raw;
 const review=projectSelectedReview(input);review.opaque={ref:0,meaning:'Literal semantic data remains literal'};
 const canonical={version:1,semantics:'Verbatim actual current selected independent reviews; epoch/generation are original producer provenance, not current action authority, a host verdict or automatic repair authority',binding:'a'.repeat(64),reviews:[review]};
 assert.ok(Buffer.byteLength(JSON.stringify(canonical))>256*1024);assert.throws(()=>boundSelectedReviews(canonical.binding,[review]),/exceeds256KiB/);
 const wire=boundSelectedReviews(canonical.binding,[review],{version:2});assert.equal(wire.version,2);assert.ok(Buffer.byteLength(JSON.stringify(wire))<256*1024);assert.equal(wire.reviews[0].raw,review.raw);
 const decoded=decodeSelectedReviewEvidence(wire);
 assert.deepEqual(decoded,canonical);assert.deepEqual(parseSelectedReviewEvidence(JSON.stringify(wire)),canonical);assert.equal(decoded.reviews[0].exposures.length,450);
 assert.equal(JSON.stringify(decoded.reviews[0].exposures.slice(0,2)),JSON.stringify(review.exposures.slice(0,2)),'Expanded evidence retains its original serialized field order');
 const context={stage:'review-adjudication',selectedReviewEvidenceInput:{version:2},selectedReviewEvidence:wire};assert.deepEqual(readSelectedReviewEvidence('adjudicator',context),canonical);const captured=selectedReviewEvidenceFootprint('adjudicator',context);assert.match(captured,/^[a-f0-9]{64}$/);
 const {presentMetadataIdentities}=await import('../../dist/workflow/metadata-identities.js');const presented=presentMetadataIdentities('adjudicator',{...context,metadataIdentityInput:{version:2}});assert.deepEqual(readSelectedReviewEvidence('adjudicator',presented),canonical);assert.equal(selectedReviewEvidenceFootprint('adjudicator',presented),captured);
 const original=JSON.stringify(wire),bad=fn=>{const copy=JSON.parse(original);fn(copy);assert.throws(()=>decodeSelectedReviewEvidence(copy),/SELECTED_REVIEW_EVIDENCE_UNAVAILABLE/);};
 for(const mutate of [x=>x.version=3,x=>x.logicalSha256='0'.repeat(64),x=>x.reviews[0].raw+='altered',x=>x.reviews[0].exposures.rows[0][0]=-1,x=>x.reviews[0].exposures.rows[0].push('unknown'),x=>x.reviews[0].exposures.sources.push(x.reviews[0].exposures.sources[0]),x=>x.reviews[0].exposures.sources.reverse(),x=>x.reviews[0].exposures.rows[1][5]=0,x=>x.reviews[0].exposures.extra='unknown'])bad(mutate);
 const sparse=JSON.parse(original);delete sparse.reviews[0].exposures.rows[0][0];sparse.reviews[0].exposures.rows[0].extra='not an index';assert.throws(()=>decodeSelectedReviewEvidence(sparse),/SELECTED_REVIEW/);
 assert.throws(()=>parseSelectedReviewEvidence(original.replace('"version":2','"version":2,"version":2')),/duplicate/i);
 assert.throws(()=>readSelectedReviewEvidence('adjudicator',{...context,selectedReviewEvidenceInput:undefined}),/SELECTED_REVIEW/);const missing={...context};delete missing.selectedReviewEvidenceInput;assert.throws(()=>readSelectedReviewEvidence('adjudicator',missing),/SELECTED_REVIEW/);
 const amplified=JSON.parse(original),exposures=amplified.reviews[0].exposures;exposures.sources=[['candidate:large','C','candidate','x'.repeat(32768),'a'.repeat(64)]];exposures.rows=Array.from({length:300},()=>[0,1,1,'b'.repeat(64),'read',0]);assert.ok(Buffer.byteLength(JSON.stringify(amplified))<256*1024);assert.throws(()=>decodeSelectedReviewEvidence(amplified),/SELECTED_REVIEW/,'Reject >2MiB logical amplification before allocating expanded receipt rows');

 // The same complete source proofs can exceed the legacy compact limit even
 // though a fresh receiving role has enough room for the whole transport.
 const wider=Array.from({length:3},(_,index)=>{
  const launchId='distinct-review-'+index;
  return {...structuredClone(review),launchId,exposures:review.exposures.map(exposure=>({...exposure,launchId}))};
 });
 const logical={...canonical,reviews:wider},profile={version:3,maximumBytes:4*1024*1024};
 assert.throws(()=>boundSelectedReviews(canonical.binding,wider,{version:2}),/SELECTED_REVIEW/);
 const next=boundSelectedReviews(canonical.binding,wider,profile),bytes=Buffer.byteLength(JSON.stringify(next));
 assert.equal(next.version,3);assert.ok(bytes>256*1024);
 assert.deepEqual(decodeSelectedReviewEvidence(next,{version:3,maximumBytes:bytes}),logical);
 assert.throws(()=>decodeSelectedReviewEvidence(next,{version:3,maximumBytes:bytes-1}),/captured role prompt maximum/);
 assert.throws(()=>decodeSelectedReviewEvidence(next),/SELECTED_REVIEW/);
 const declared={...context,selectedReviewEvidenceInput:{version:3},rolePromptAdmission:{version:1,maximumBytes:profile.maximumBytes},selectedReviewEvidence:next};
 assert.deepEqual(readSelectedReviewEvidence('adjudicator',declared),logical);
 assert.throws(()=>readSelectedReviewEvidence('adjudicator',{...declared,rolePromptAdmission:undefined}),/role prompt resource/);
 assert.throws(()=>readSelectedReviewEvidence('adjudicator',{...declared,selectedReviewEvidenceInput:{version:2}}),/SELECTED_REVIEW/);
 assert.notEqual(selectedReviewEvidenceFootprint('adjudicator',declared),selectedReviewEvidenceFootprint('adjudicator',{...declared,rolePromptAdmission:{version:1,maximumBytes:bytes}}));
 const expanded=structuredClone(next),tuples=expanded.reviews[0].exposures;
 tuples.sources=[['candidate:large','C','candidate','x'.repeat(32768),'a'.repeat(64)]];
 tuples.rows=Array.from({length:1025},()=>[0,1,1,'b'.repeat(64),'read',0]);
 assert.ok(Buffer.byteLength(JSON.stringify(expanded))<profile.maximumBytes);
 assert.throws(()=>decodeSelectedReviewEvidence(expanded,profile),/SELECTED_REVIEW/);
});
