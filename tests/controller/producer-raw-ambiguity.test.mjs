import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../dist/controller/store.js';
import {ChangeCore} from '../../dist/controller/change-core.js';

const finding={requirementId:'R',severity:'blocking',repair:'substantive',description:'Preserve the original observed defect',evidence:['original source']};
function collect(raw, issues) {
    const s=new Store(':memory:');
    s.run('INSERT INTO sources VALUES(?,?,?,?)','S',null,'{}','Original request');
    s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)','W',null,'S',null,'W','ACTIVE',1,1,null,'{}');
    s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','run','W',1,1,'SETTLED','none','consumed','{}');
    s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','launch','W','run','planner',1,'UNUSABLE','none','{}');
    const core=new ChangeCore({store:s,sourceImpacts:()=>[]});
    const output=core.collect('W','launch',{role:'planner',rawFinal:raw,issues,exposures:[],terminal:'complete',historyRef:null,rawFinalTruncated:false,protocol:null,events:[],providerRequests:1},false);
    const rows=s.all('SELECT * FROM finding_occurrences WHERE output=? ORDER BY ordinal',output);
    return {s,core,output,findings:rows.map(row=>JSON.parse(row.data).finding)};
}

test('source paths and unexpected JSON-looking field names cannot invent a producer ambiguity duty', () => {
    for(const issues of [
        ['UNEXPOSED_SCOPE:base:package.json:1-170'],
        ['UNEXPOSED_SCOPE:base:duplicate.ts:1-10'],
        ['PROTOCOL: Unexpected field "package.json"'],
    ]) {
        const raw=JSON.stringify({version:1,summary:'Original complete received result',findings:[finding],assessedScope:[]}), f=collect(raw,issues);
        try {
            assert.deepEqual(f.findings,[finding]);
            const output=f.s.one('SELECT * FROM role_outputs WHERE id=?',f.output);
            assert.equal(output.raw,raw);assert.equal(output.status,'unusable');
            assert.deepEqual(JSON.parse(output.data).issues,issues);
            const diagnostic=JSON.parse(f.s.one('SELECT data FROM obligations WHERE id=?','diagnostic-launch').data);
            assert.equal(diagnostic.state,'pending');assert.equal(diagnostic.rawComplete,true);
            assert.equal(f.core.pending('W').filter(row=>row.kind==='finding').length,1);
        } finally {f.s.close();}
    }
});

test('actual duplicate members and incomplete original bytes retain literal findings and strict diagnosis', () => {
    for(const raw of [
        '{"findings":['+JSON.stringify(finding)+'],"findings":[]}',
        '{"findings":['+JSON.stringify(finding)+']',
    ]) {
        const f=collect(raw,['Original parser refusal']);
        try {
            assert.equal(f.findings.length,2);
            assert.deepEqual(f.findings[0],finding);
            assert.equal(f.findings[1].requirementId,'producer-integrity');
            assert.equal(JSON.parse(f.s.one('SELECT data FROM role_outputs WHERE id=?',f.output).data).producerDiagnosisFormat,2);
            const occurrence=f.s.one('SELECT id FROM finding_occurrences WHERE output=? AND ordinal=1',f.output);
            assert.equal(f.core.collectorDiagnosis('W',occurrence.id).output.id,f.output);
            f.s.run("UPDATE role_outputs SET data=json_set(data,'$.producerDiagnosisFormat',3) WHERE id=?",f.output);
            assert.throws(()=>f.core.collectorDiagnosis('W',occurrence.id),/Unsupported original collector diagnosis format/);
        } finally {f.s.close();}
    }
});
