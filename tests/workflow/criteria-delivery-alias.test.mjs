import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {prepareCriteriaDelivery,resolveCriteriaDelivery,workflowCriteriaManifest,freshCriteriaDeliveryVersion,criteriaOperatingProfile} from '../../dist/workflow/criteria-delivery.js';
import {indexedJsonRecords} from '../../dist/workflow/indexed-json.js';
import {loadCriteria} from '../../dist/controller/criteria.js';
const hash=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const bound=1024*1024;
const context=view=>({stage:view.manifest.stage,workflowCriteriaInput:{version:view.version,id:view.manifest.id},workflowCriteria:view});
const input=(role='planner',stage='planning',version=4)=>({id:randomUUID(),workId:'controlled-work',epoch:1,role,stage,version,artifactRoot:'/private/tmp/criteria-alias'});
function changed(definition){const prior=structuredClone(definition);prior.id=randomUUID();prior.assets['PRINCIPLES.md'].selected+='\nAn exact retained previous rule.\n';prior.assets['PRINCIPLES.md'].sha256=hash(prior.assets['PRINCIPLES.md'].selected);prior.hash=hash(prior.assets);const prefix=prior.text.slice(0,prior.text.indexOf('\n# MISSION.md\n'));prior.text=prefix+Object.entries(prior.assets).map(([name,row])=>'\n# '+name+'\n'+row.selected).join('\n');return prior;}
function wireRows(prepared){const lines=prepared.evidence.contents.split('\n'),header=JSON.parse(lines[0]);return {header,rows:lines.slice(1,1+header.records).map(JSON.parse).sort((a,b)=>a.ordinal-b.ordinal).map(row=>JSON.parse(lines.slice(row.firstLine-1,row.lastLine).map(line=>JSON.parse(line).text).join('')))};}
function rewire(prepared,mutate){const value=structuredClone(prepared),{header,rows}=wireRows(value);mutate(rows,header,value.view);header.records=rows.length;header.indexLines=rows.length;const encoded=indexedJsonRecords(rows,row=>row.id,header);value.evidence.contents=encoded.contents;Object.assign(value.view.manifest,{records:rows.length,indexLines:rows.length,bytes:Buffer.byteLength(encoded.contents),sha256:hash(encoded.contents),arraySha256:header.arraySha256});value.view.catalogue=value.view.catalogue.map(row=>({...row,...encoded.index.find(locator=>locator.id===row.id)}));return value;}
const reject=value=>assert.throws(()=>resolveCriteriaDelivery(value.evidence.contents,value.view),/criteria delivery unavailable or corrupt/);

test('prospective alias carrier fixes actual old/current definition duplication within BOTH unchanged one MiB bounds',async()=>{
 const current={id:randomUUID(),...await loadCriteria()},prior=changed(current);
 for(const [role,stage,oldVersion]of [['planner','planning',3],['challenger','planning-challenge',3],['adjudicator','planning-adjudication',2],['adjudicator','source-fit',3],['implementer','implementation',3],['reviewer','fresh-review',3],['confirmer','exact-nit-confirmation',1]]){
  assert.equal(freshCriteriaDeliveryVersion(role,stage),4);assert.equal(criteriaOperatingProfile(role,stage,4),criteriaOperatingProfile(role,stage,oldVersion));
  const value=prepareCriteriaDelivery(current,prior,input(role,stage));assert.equal(value.view.version,4);assert.equal(value.view.manifest.version,2);assert.equal(value.view.manifest.encoding,'utf8-json-record-alias-v2');assert.ok(value.view.manifest.bytes<=bound);
  const {rows}=wireRows(value),literal=new Map(rows.filter(row=>Object.hasOwn(row,'text')).map(row=>[row.id,row])),expanded=rows.map(row=>row.textRef?{id:row.id,side:row.side,asset:row.asset,section:row.section,text:literal.get(row.textRef).text}:row);
  assert.ok(rows.some(row=>row.textRef));assert.ok(Buffer.byteLength(JSON.stringify(expanded))<=bound);assert.equal(hash(expanded),value.view.manifest.arraySha256);
  assert.deepEqual(resolveCriteriaDelivery(value.evidence.contents,value.view),{current,prior,operating:value.operating});assert.deepEqual(workflowCriteriaManifest(context(value.view)),value.view.manifest);
  for(const row of value.view.catalogue.filter(row=>row.delivery==='read'&&rows.find(wire=>wire.id===row.id)?.textRef))assert.notEqual(row.delivery,'shared-current','An alias to an omitted CURRENT section is still unread evidence');
 }
 // The old producer's bounded refusal is the reproduced defect; its meaning and
 // original artifacts remain unchanged, rather than being reinterpreted as v4.
 assert.throws(()=>prepareCriteriaDelivery(current,prior,input('planner','planning',3)),/criteria delivery unavailable or corrupt/);
});

test('alias decoder refuses undeclared transport, forward/chain/cross-section/current aliases and malformed shapes',async()=>{
 const current={id:randomUUID(),...await loadCriteria()},value=prepareCriteriaDelivery(current,changed(current),input());
 for(const mutate of [rows=>rows.find(row=>row.textRef).textRef='current:missing:missing',rows=>rows.find(row=>row.textRef).textRef=rows.find(row=>row.textRef).id,rows=>rows.find(row=>row.textRef).textRef=rows.find(row=>row.textRef).id.replace('prior:','current:')+'-other',rows=>rows.find(row=>row.textRef).text='extra',rows=>{const literal=rows.find(row=>row.side==='current');delete literal.text;literal.textRef='prior:MISSION.md:all';},rows=>{const aliases=rows.filter(row=>row.textRef);aliases[1].textRef=aliases[0].textRef;},rows=>{const alias=rows.find(row=>row.textRef),position=rows.indexOf(alias);rows.splice(position,1);rows.unshift(alias);}])reject(rewire(value,mutate));
 for(const mutate of [view=>view.version=3,view=>view.manifest.version=1,view=>view.manifest.encoding='utf8-json-chunks-v1',view=>view.prior=null,view=>view.manifest.arraySha256='0'.repeat(64)]){const altered=structuredClone(value);mutate(altered.view);reject(altered);}
 const noDeclaration=context(value.view);delete noDeclaration.workflowCriteriaInput;assert.throws(()=>workflowCriteriaManifest(noDeclaration),/unavailable or corrupt/);
});

test('wire-sized alias material cannot amplify beyond the SAME one MiB logical bound',async()=>{
 const current={id:randomUUID(),...await loadCriteria()};current.assets['PRINCIPLES.md'].selected+='\n'+'x'.repeat(100000)+'\n';current.assets['PRINCIPLES.md'].sha256=hash(current.assets['PRINCIPLES.md'].selected);current.hash=hash(current.assets);const prefix=current.text.slice(0,current.text.indexOf('\n# MISSION.md\n'));current.text=prefix+Object.entries(current.assets).map(([name,row])=>'\n# '+name+'\n'+row.selected).join('\n');
 const single=prepareCriteriaDelivery(current,null,input()),{header,rows}=wireRows(single),priorId=randomUUID(),priorRows=rows.map(row=>({id:row.id.replace('current:','prior:'),side:'prior',asset:row.asset,section:row.section,textRef:row.id})),expanded=[...rows,...rows.map(row=>({...row,id:row.id.replace('current:','prior:'),side:'prior'}))];assert.ok(Buffer.byteLength(JSON.stringify(expanded))>bound);
 const value=rewire(single,(wire,h,view)=>{wire.push(...priorRows);h.arraySha256=hash(expanded);h.definitions.prior={...h.definitions.current,id:priorId};h.presentation.delivery.push(...priorRows.map(row=>{const original=h.presentation.delivery.find(item=>item.id===row.textRef);return original.delivery==='eager'?{id:row.id,delivery:'shared-current',sharedWith:row.textRef}:{id:row.id,delivery:'read'};}));view.prior={...view.current,id:priorId};view.catalogue.push(...priorRows.map(row=>{const original=view.catalogue.find(item=>item.id===row.textRef),delivery=h.presentation.delivery.find(item=>item.id===row.id);return {...original,id:row.id,side:'prior',...delivery};}));});
 assert.ok(value.view.manifest.bytes<=bound,'Complete exact wire fits; refusal must also protect logical expansion');reject(value);
 assert.throws(()=>prepareCriteriaDelivery(current,{...current,id:priorId},input()),error=>{assert.match(error.message,/^CRITERIA_DELIVERY_LIMIT: /);const observed=JSON.parse(error.message.slice('CRITERIA_DELIVERY_LIMIT: '.length));assert.equal(observed.limit,bound);assert.ok(observed.logicalBytes>bound);assert.equal(observed.records,expanded.length);return true;});
});
