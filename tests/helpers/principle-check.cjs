/** Complete inline oracle: build exact captured source in owned scratch and run
 * actual compiled product consumers. Host installation is a separate later gate. */
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const descriptor=JSON.parse(fs.readFileSync('/input/verification-cases.json','utf8'));
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'gitjig-source-check-')),build=path.join(scratch,'build');fs.mkdirSync(build);
for(const name of fs.readdirSync(process.cwd()))if(!['node_modules','dist','.qualification','.git'].includes(name))fs.cpSync(path.join(process.cwd(),name),path.join(build,name),{recursive:true,verbatimSymlinks:true});
fs.symlinkSync(path.join(process.cwd(),'node_modules'),path.join(build,'node_modules'),'dir');
const environment={...process.env,HOME:scratch,NODE_OPTIONS:'',NODE_PATH:''};
const built=spawnSync(process.execPath,['tools/build.mjs'],{cwd:build,env:environment,encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});if(built.error||built.status!==0||built.signal)throw Error(JSON.stringify({error:String(built.error??''),status:built.status,signal:built.signal,out:built.stdout,err:built.stderr}));
const hash=value=>crypto.createHash('sha256').update(value).digest('hex'),assets=[];
function inventory(relative){const file=path.join(build,relative),stat=fs.lstatSync(file);if(stat.isSymbolicLink())assets.push({path:relative,kind:'link',target:fs.readlinkSync(file)});else if(stat.isDirectory()){assets.push({path:relative,kind:'directory'});for(const name of fs.readdirSync(file).sort())inventory(path.join(relative,name));}else assets.push({path:relative,kind:'file',sha256:hash(fs.readFileSync(file))});}
const pkg=JSON.parse(fs.readFileSync(path.join(build,'package.json'),'utf8'));for(const name of ['package.json',...pkg.files])inventory(name.replace(/\/$/,''));assets.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
const baseline=descriptor.cases.every(item=>item.id==='original-false-completion'),expected=JSON.parse(descriptor.cases[0].declaration.input.literalUtf8).shipping;
if(!baseline&&(hash(JSON.stringify(assets))!==expected.sha256||assets.length!==expected.entries))throw Error('Compiled shipping assets differ from exact frozen source installation '+JSON.stringify({expected,actual:hash(JSON.stringify(assets)),entries:assets.length}));
console.error('COMPILED_PRODUCT_PROVENANCE '+JSON.stringify({compiledShippingSha256:hash(JSON.stringify(assets)),entries:assets.length,exactCurrent:!baseline,node:process.version}));
const cases=[];
for(const item of descriptor.cases){
    const literal=item.declaration.input.literalUtf8,input=JSON.parse(literal);
    const timeout=input.qualificationCaseTiming?.processMs??(input.case==='development-allowance'?65000:20000);
    const result=spawnSync(process.execPath,[path.join(build,'tests/helpers/principle-journey-consumer.mjs'),literal],{
        cwd:build,encoding:'utf8',timeout,maxBuffer:4*1024*1024,env:{...environment,GITJIG_CONSUMER_PAYLOAD:build},
    });
    try{
        if(result.error||result.status!==0||result.signal)throw result.error??Error('Consumer did not exit successfully');
        const observed={kind:'return',value:JSON.stringify(JSON.parse(result.stdout.trim()))};
        cases.push({id:item.id,inputDigest:item.inputDigest,observed});
    }catch(error){
        // An infrastructure stop is a producer failure, not a consumer's
        // expected rejection. Keep successful observations and the raw cause.
        process.exitCode=1;
        const captured={stdout:result.stdout??'',stderr:result.stderr??''};
        const streams=Object.fromEntries(Object.entries(captured).map(([channel,value])=>
            [channel,{bytes:Buffer.byteLength(value),sha256:hash(value)}]));
        console.error('QUALIFICATION_CONSUMER_UNAVAILABLE '+JSON.stringify({
            id:item.id,timeoutMs:timeout,exitCode:result.status,signal:result.signal,
            error:String(error).slice(0,500),streams,
        }));
        // Carry partial TAP and diagnostics through the existing durable check
        // transport. A host output cutoff still makes the producer unavailable.
        for(const [channel,value] of Object.entries(captured)){
            if(!value)continue;
            process.stderr.write('QUALIFICATION_CONSUMER_STREAM '+item.id+' '+channel+'\n');
            process.stderr.write(value);
            process.stderr.write('\n');
        }
    }
}
const passed=cases.length===descriptor.cases.length&&cases.every(item=>
    JSON.stringify(item.observed)===JSON.stringify(descriptor.cases.find(selected=>selected.id===item.id).declaration.expected));
console.log(JSON.stringify({version:1,assertions:[{id:'actual-product-consumers',passed}],cases}));
