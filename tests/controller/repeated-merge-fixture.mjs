import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {policyFixture} from './hosted-integration-fixture.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mergeFixture} from '../platform/merge-fixture.mjs';
import {scripted} from './effect-fixture.mjs';
const execute = promisify(execFile);

// Distinct retained PR identities over one actual native receiver. Policy inventory
// comes from the existing owned fixture. This adds neither real-host qualification
// nor controller procedure standing; every success below performs actual Git work.
export async function repeatedMergeFixture(t, receiver, sets) {
    const pulls = new Map(), ci = [], outcomes = [];
    let mergeRequests = 0;
    let fixture;
    fixture = await mergeFixture(t, {nativeRepository:{bare:receiver}, intercept:async({req,send,options})=>{
        const url = new URL(req.url,'https://api.github.com'), route = url.pathname;
        if(route.startsWith('/repos/owner/repo/git/ref/heads/')){const name=decodeURIComponent(route.split('/heads/')[1]);const sha=await fixture.native('--git-dir='+receiver,'rev-parse','refs/heads/'+name);send({ref:'refs/heads/'+name,node_id:'REF-'+name,url:'https://api.github.com/repos/owner/repo/git/refs/heads/'+name,object:{type:'commit',sha}});return true;}
        if(route.startsWith('/repos/owner/repo/rules/branches/')){const ref='refs/heads/'+decodeURIComponent(route.split('/branches/')[1]);send(matchingSets(options.sets,ref).flatMap(set=>set.rules.map(rule=>({...rule,ruleset_source_type:set.source_type,ruleset_source:set.source,ruleset_id:set.id}))));return true;}
        const match = /^\/repos\/owner\/repo\/pulls\/(\d+)(?:\/(reviews|merge))?$/u.exec(route);
        if (match) {
            const number = Number(match[1]), pull = pulls.get(number);
            if (!pull) {send({},404);return true;}
            const base = await fixture.native('--git-dir='+receiver,'rev-parse','refs/heads/main');
            const head = await fixture.native('--git-dir='+receiver,'rev-parse','refs/heads/'+pull.headRef);
            if (match[2] === 'reviews') {
                send(Number(url.searchParams.get('page')??1)>1?[]:[{id:300+number,node_id:'REVIEW'+number,user:{id:22},state:'APPROVED',commit_id:head,submitted_at:'2026-10-30T00:00:00Z'}]);
            } else if (match[2] === 'merge' && req.method === 'PUT') {
                mergeRequests++;
                send({message:'The application must not send a merge.'},405);
            } else {
                send({id:number*10,node_id:'PR'+number*10,number,state:pull.merged?'closed':'open',merged:!!pull.merged,draft:false,stack:null,mergeable:true,mergeable_state:'clean',merge_commit_sha:pull.merged,updated_at:'2026-10-30T00:00:00Z',title:'Export '+pull.expected,body:'Distinct original reviewed cycle',user:{id:7},base:{ref:'main',sha:base,repo:{id:9,node_id:'R9',full_name:'owner/repo'}},head:{ref:pull.headRef,sha:head,repo:{id:9,node_id:'R9',full_name:'owner/repo'}}});
            }
            return true;
        }
        const check = /^\/repos\/owner\/repo\/commits\/([a-f0-9]{40})\/check-runs$/u.exec(route);
        if (check) {
            const sha=check[1];let pull;
            for(const value of pulls.values())if(await fixture.native('--git-dir='+receiver,'rev-parse','refs/heads/'+value.headRef)===sha)pull=value;
            assert.ok(pull,'CI must correspond to an actual retained PR head');
            const source=await fixture.native('--git-dir='+receiver,'show',sha+':consumer.cjs');
            const file=path.join(fixture.root,'native-ci-'+sha+'.cjs');
            await fs.writeFile(file,source+'\nrequire("node:assert/strict").equal(module.exports,'+pull.expected+');\n');
            const result=await execute(process.execPath,[file],{timeout:10000}).then(()=>({exitCode:0}),error=>({exitCode:error.code}));
            ci.push({head:sha,number:pull.number,expected:pull.expected,...result});
            send({total_count:1,check_runs:[{id:400+pull.number,name:'native-ci',head_sha:sha,app:{id:23},status:'completed',conclusion:result.exitCode===0?'success':'failure'}]});
            return true;
        }
        return false;
    }});
    const mergeRules=structuredClone(fixture.options.sets);
    fixture.options.sets=sets;
    const mergeAsMaintainer=async number=>{
        const pull=pulls.get(number), destination='refs/heads/main';
        assert.equal(pull.merged,null);
        const base=await fixture.native('--git-dir='+receiver,'rev-parse',destination);
        const head=await fixture.native('--git-dir='+receiver,'rev-parse','refs/heads/'+pull.headRef);
        await fixture.native('--git-dir='+receiver,'merge-base','--is-ancestor',base,head);
        const tree=(await fixture.native('--git-dir='+receiver,'merge-tree','--write-tree',base,head)).split('\n')[0];
        const merged=await fixture.native('--git-dir='+receiver,'commit-tree',tree,'-p',base,'-p',head,'-m','Maintainer merges #'+number);
        await fixture.native('--git-dir='+receiver,'update-ref',destination,merged,base);
        pull.merged=merged;
        outcomes.push({number,base,head,tree,merged});
        return merged;
    };
    return {...fixture,mergeRules,ci,outcomes,mergeAsMaintainer,addPull(number,headRef,expected){assert.ok(!pulls.has(number));pulls.set(number,{number,headRef,expected,merged:null});},puts:()=>mergeRequests};
}

function matchingSets(sets,ref){return sets.filter(set=>set.enforcement==='active'&&set.target==='branch'&&(set.conditions.ref_name.include.includes('~ALL')||set.conditions.ref_name.include.includes(ref))&&!set.conditions.ref_name.exclude.includes(ref));}

// The legacy publication fixture exposes one selected ref and assumes all rules
// apply to it. Keep its owned identity/inventory transport while supplying exact
// native effective rows for the unchanged base-only policy.
export async function cyclePublicationFixture(native,sets,ref){
    const upstream=await policyFixture(native,{normalNative:true,sets,ref});
    const sockets=new Set();
    const server=http.createServer((req,res)=>{
        const url=new URL(req.url,upstream.origin);
        if(url.pathname.startsWith('/repos/owner/repo/rules/branches/')){
            assert.equal(req.headers.authorization,'Bearer '+native.token);
            const selected='refs/heads/'+decodeURIComponent(url.pathname.split('/branches/')[1]);
            const rows=matchingSets(sets,selected).flatMap(set=>set.rules.map(rule=>({...rule,ruleset_source_type:set.source_type,ruleset_source:set.source,ruleset_id:set.id})));
            res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(rows));return;
        }
        const request=http.request(url,{method:req.method,headers:req.headers},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res);});
        request.on('error',()=>res.destroy());req.pipe(request);
    });
    server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    return {origin:'http://127.0.0.1:'+server.address().port,async close(){for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));await upstream.close();}};
}

// A deterministic model authoring the distinct second request, not a synthetic
// acceptance receipt. The actual runtime executes authored code/checks, and the
// original controller separately selects/adjudicates independent role outputs.
export function cycleModel(value, ordinary) {
    assert.ok(value===3 || value===4);
    return scripted(ordinary, ({role,result})=>{
        if(value===4 && role==='planner')result.plan.intent='Export4 using the existing consumer after the first merged cycle';
    }, {expectedValue:value});
}
