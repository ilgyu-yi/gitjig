import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assertInstalledDependencies, installationGroupAbsent, inventory, offlineSourceInstallation } from './offline-source-fixture.mjs';
import { installedTerminalTimeout, sourceTimeoutMs } from './source-timeouts.mjs';
import { installedTerminal } from './installed-terminal.mjs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { sendReviewLayout } from './managed-no-launch.mjs';

const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";

// A held Git command starts a real descendant. Its PID file is evidence only.
// On failure release the private worker by name, never by a possibly reused PID.
function nativeHold(root, name) {
    const pids = path.join(root, name + '.pids');
    const release = path.join(root, name + '.release');
    async function identities() {
        const record = await fs.readFile(pids, 'utf8');
        const held = /^([1-9][0-9]*) ([1-9][0-9]*)\n$/.exec(record);
        assert.ok(held, 'Expected shell and worker PIDs');
        const ids = held.slice(1).map(Number);
        assert.notEqual(ids[0], ids[1]);
        assert.ok(ids.every(id => Number.isSafeInteger(id) && id > 1 && id <= 2 ** 31 - 1));
        return ids;
    }
    const worker = `
        const fs = require('node:fs');
        const release = process.argv[1];
        setInterval(() => { if (fs.existsSync(release)) process.exit(1); }, 50);
        setTimeout(() => process.exit(1), ${installedTerminalTimeout.driverMs + sourceTimeoutMs.action});
    `;
    return {
        start: `umask 077
        ${quote(process.execPath)} -e ${quote(worker)} ${quote(release)} &
        child=$!
        printf '%s %s\\n' "$$" "$child" > ${quote(pids)}`,

        async assertStopped() {
            const ids = await identities();
            for (const id of ids) {
                assert.throws(() => process.kill(id, 0), { code: 'ESRCH' }, 'Native process still live: ' + id);
            }
            assert.ok(installationGroupAbsent(ids[0]), 'Native process group still live');
        },

        async release() {
            await fs.writeFile(release, 'release', { mode: 0o600 });
            // Failure can precede the native launch. A late worker also sees the release.
            const ids = await identities().catch(error => {
                if (error.code !== 'ENOENT') throw error;
            });
            if (!ids) return;
            const until = performance.now() + 5_000;
            while (!installationGroupAbsent(ids[0])) {
                assert.ok(performance.now() < until, 'Native hold did not settle after release');
                await wait(25);
            }
        },
    };
}

// Installed consumers of explicitly synthetic procedure/UNKNOWN checkpoints.
// Real native registration, commit identity/ancestry, reads, charges and cleanup.
// No source product imports, real reviewed production, model or engine claim.
test('fresh installed original integrations preserve preparation, owner recovery, reads, exact sends and interrupted-send reconciliation', { timeout: sourceTimeoutMs.integration }, async t => {
    let pendingHold;
    const installed = await offlineSourceInstallation(t, 'integration-records', {
        stopSignal: 'SIGKILL',
        beforeCleanup: () => pendingHold?.release(),
    });
    const { root, home, command, payload, source, groups, run } = installed;
    const base = installed.env;
    const project = path.join(root, 'project'), receiver = path.join(root, 'receiver.git');
    await fs.mkdir(project, { mode: 0o700 });

    const required = [
        'dist/cli/entry.js', 'dist/controller/controller.js', 'dist/controller/effects.js',
        'dist/controller/capacity.js', 'dist/controller/integration-registry.js',
        'dist/controller/integration-targets.js', 'dist/controller/integration-recovery.js',
        'dist/controller/integration-dispatch.js', 'dist/controller/integration-start.js',
        'dist/controller/integration-transmission.js', 'dist/controller/integration-delegation.js',
        'dist/controller/integration-grant-history.js', 'dist/controller/grant-renewals.js',
        'dist/controller/change-files.js', 'dist/controller/application-model.js',
        'dist/controller/historical-grant.js', 'dist/effects/native-git.js',
        'dist/effects/git-process-child.js', 'dist/ui/integration-browser.js',
        'dist/ui/integration-target-browser.js', 'dist/ui/integration-start-browser.js',
        'dist/ui/integration-delegation-browser.js', 'dist/ui/repository-commands.js', 'MISSION.md',
        'PRINCIPLES.md', 'DESIGN.md', 'CONTRACTS.md', 'docs/integrations.md', 'LICENSE',
    ];
    for (const file of required)
        assert.deepEqual(await fs.readFile(path.join(payload, file)), await fs.readFile(path.join(source, file)), file + ' current installed bytes');
    const hook = path.join(root, 'installed-only.mjs'),
        trace = path.join(root, 'resolved-files.jsonl'),
        processTrace = path.join(root, 'native-launches.jsonl'),
        workerTrace = path.join(root, 'capture-workers.jsonl');
    await fs.writeFile(hook, `
import fs from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import net from 'node:net';import wt from 'node:worker_threads';import {fileURLToPath,pathToFileURL} from 'node:url';import {registerHooks,syncBuiltinESMExports} from 'node:module';import {DatabaseSync} from 'node:sqlite';
const payload=fs.realpathSync(process.env.GITJIG_INSTALLED_PAYLOAD),mode=process.env.GITJIG_INSTALLED_READ_MODE,trace=process.env.GITJIG_INSTALLED_TRACE,processTrace=process.env.GITJIG_INSTALLED_PROCESS_TRACE,workerTrace=process.env.GITJIG_INSTALLED_WORKER_TRACE;let forbidden=0;const deny=()=>{forbidden++;throw Error('Installed integration fixture forbids source fallback, provider, network or unowned process');};globalThis.fetch=deny;net.Socket.prototype.connect=deny;
const spawn=cp.spawn;for(const name of ['spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[name]=deny;cp.spawn=(binary,args,...rest)=>{if(!['seed','ui'].includes(mode)||binary!==process.execPath||args[0]!==path.join(payload,'dist/effects/git-process-child.js'))return deny();fs.appendFileSync(processTrace,JSON.stringify(args[0])+'\\n',{mode:0o600});return spawn(binary,args,...rest);};
const Worker=wt.Worker;wt.Worker=class extends Worker{constructor(file,options){let firstCapture=false;const checkpoint=process.env.GITJIG_INSTALLED_FIRST_CHECKPOINT??process.env.GITJIG_INSTALLED_PREPARATION_CHECKPOINT;if(mode==='ui'&&checkpoint){const pair=JSON.parse(fs.readFileSync(checkpoint,'utf8')),db=new DatabaseSync(path.join(process.env.GITJIG_HOME,'state/controller.sqlite'),{readOnly:true});try{const rows=db.prepare('SELECT id FROM effect_operations WHERE work=? AND target=?').all(pair.workId,pair.targetId),source=options?.workerData?.source,target=options?.workerData?.target;firstCapture=rows.length===1&&(!pair.operationId||rows[0].id===pair.operationId)&&typeof source==='string'&&fs.realpathSync(source)===source&&path.dirname(source)===path.join(process.env.GITJIG_HOME,'effects',rows[0].id)&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(path.basename(source))&&target===source+'.captured';}finally{db.close();}}if((mode!=='seed'&&!firstCapture)||!(file instanceof URL)||fileURLToPath(file)!==path.join(payload,'dist/controller/capture-worker.js'))deny();super(file,options);fs.appendFileSync(workerTrace,JSON.stringify(fileURLToPath(file))+'\\n',{mode:0o600});}};syncBuiltinESMExports();
// Metadata inspection shares the installed history parser. Keep other product imports of Pi and all external effects guarded.
const historyModule=pathToFileURL(path.join(payload,'dist/controller/history.js')).href;
const sdkPrefix=pathToFileURL(path.join(payload,'node_modules/@earendil-works')+path.sep).href;
registerHooks({resolve(specifier,context,next){if(mode==='inspect'&&specifier.startsWith('@earendil-works/')&&!(specifier==='@earendil-works/pi-coding-agent'&&context.parentURL===historyModule)&&!context.parentURL?.startsWith(sdkPrefix))return deny();const result=next(specifier,context);if(result.url.startsWith('file:')){const file=fs.realpathSync(fileURLToPath(result.url));if(!file.startsWith(payload+path.sep)){if(mode==='seed'&&context.parentURL===undefined&&file===process.env.GITJIG_INSTALLED_DRIVER)return result;return deny();}fs.appendFileSync(trace,JSON.stringify(file)+'\\n',{mode:0o600});}return result;}});process.on('exit',()=>{if(forbidden)process.exitCode=1;});
if(process.env.GITJIG_INSTALLED_FIRST_NO_MODEL){const {Controller}=await import(new URL('dist/controller/controller.js',new URL('file://'+payload+'/')).href),install=Controller.prototype.installApplicationModelResolver;Controller.prototype.installApplicationModelResolver=function(resolver,options){return install.call(this,{resolveRole:deny,resolveConversation:deny,...resolver.resolveBaseline?{resolveBaseline:deny}:{}},options);};}
if(process.env.GITJIG_INSTALLED_FIRST_CHECKPOINT){const {default:assert}=await import('node:assert/strict'),pair=JSON.parse(fs.readFileSync(process.env.GITJIG_INSTALLED_FIRST_CHECKPOINT,'utf8')),{Controller}=await import(new URL('dist/controller/controller.js',new URL('file://'+payload+'/')).href),prepare=Controller.prototype.prepareFirstIntegration;Controller.prototype.prepareFirstIntegration=async function(options,...rest){assert.equal(options.workId,pair.workId);assert.equal(options.targetId,pair.targetId);assert.deepEqual(options.applicationModel,{version:1,baselineRevision:pair.baseline.revision});assert.equal(options.model,undefined);assert.deepEqual(this.getWorkApplicationModelBaseline(pair.workId),pair.baseline);const state=this.inspectChange(pair.workId),candidate=this.changeCore.version(pair.evidence.versions.candidate);assert.equal(state.baseVersion,pair.evidence.versions.base);assert.equal(state.candidateVersion,candidate.id);assert.equal(candidate.hash,pair.evidence.candidateDigest);assert.equal(candidate.data.manifest.files.find(file=>file.path==='file.txt').sha256,pair.authoredSha256);const current=this.changeCore.currentEvidence,verify=this.changeCore.assertCurrentEvidence;this.changeCore.currentEvidence=async work=>{assert.equal(work,pair.workId);return structuredClone(pair.evidence);};this.changeCore.assertCurrentEvidence=value=>assert.deepEqual(value,pair.evidence);try{return await prepare.call(this,options,...rest);}finally{this.changeCore.currentEvidence=current;this.changeCore.assertCurrentEvidence=verify;}};}
if(process.env.GITJIG_INSTALLED_PREPARATION_CHECKPOINT){const {default:assert}=await import('node:assert/strict'),pair=JSON.parse(fs.readFileSync(process.env.GITJIG_INSTALLED_PREPARATION_CHECKPOINT,'utf8')),{Controller}=await import(new URL('dist/controller/controller.js',new URL('file://'+payload+'/')).href),prepare=Controller.prototype.prepareRetainedIntegration;Controller.prototype.prepareRetainedIntegration=async function(options,...rest){assert.equal(options.operationId,pair.operationId);assert.equal(options.workId,pair.workId);assert.equal(options.targetId,pair.targetId);assert.deepEqual(options.applicationModel,{version:1,baselineRevision:pair.baseline.revision});assert.equal(options.model,undefined);assert.deepEqual(this.getWorkApplicationModelBaseline(pair.workId),pair.baseline);const context=this.inspectIntegrationPreparation(pair.operationId),original=this.store.one('SELECT * FROM effect_operations WHERE id=?',pair.operationId),data=JSON.parse(original.data),state=this.inspectChange(pair.workId),candidate=this.changeCore.version(pair.evidence.versions.candidate);assert.equal(context.contextFingerprint,options.expectedContext);assert.equal(original.phase,pair.expectedPhase??'RESERVED');assert.equal(data.clientInitialized,true);assert.equal(state.baseVersion,pair.evidence.versions.base);assert.equal(state.candidateVersion,candidate.id);assert.equal(candidate.hash,pair.evidence.candidateDigest);assert.equal(candidate.data.manifest.files.find(file=>file.path==='file.txt').sha256,pair.authoredSha256);assert.deepEqual(data.evidence,pair.evidence);const current=this.changeCore.currentEvidence,verify=this.changeCore.assertCurrentEvidence;this.changeCore.currentEvidence=async work=>{assert.equal(work,pair.workId);return structuredClone(pair.evidence);};this.changeCore.assertCurrentEvidence=value=>assert.deepEqual(value,pair.evidence);try{return await prepare.call(this,options,...rest);}finally{this.changeCore.currentEvidence=current;this.changeCore.assertCurrentEvidence=verify;}};}
if(process.env.GITJIG_INSTALLED_REAUTH_CHECKPOINT){const {default:assert}=await import('node:assert/strict'),pair=JSON.parse(fs.readFileSync(process.env.GITJIG_INSTALLED_REAUTH_CHECKPOINT,'utf8')),{Controller}=await import(new URL('dist/controller/controller.js',new URL('file://'+payload+'/')).href),reauthorize=Controller.prototype.reauthorizeOwnerIntegration;Controller.prototype.reauthorizeOwnerIntegration=async function(options,...rest){assert.equal(options.operationId,pair.operationId);const context=this.inspectIntegrationReauthorization(pair.operationId),state=this.inspectChange(pair.workId),candidate=this.changeCore.version(pair.evidence.versions.candidate);assert.equal(context.fingerprint,options.expectedContext);assert.equal(context.eligible,true);assert.equal(context.workId,pair.workId);assert.equal(context.targetId,pair.targetId);assert.equal(context.delegation.workEpoch,pair.evidence.epoch);assert.equal(context.preparation.reviewed.grant.epoch,pair.grantEpoch);assert.equal(context.previous.data.grantEpoch,pair.previousGrantEpoch);assert.deepEqual(this.getWorkApplicationModelBaseline(pair.workId),pair.baseline);assert.equal(state.baseVersion,pair.evidence.versions.base);assert.equal(state.candidateVersion,candidate.id);assert.equal(candidate.hash,pair.evidence.candidateDigest);assert.equal(candidate.data.manifest.files.find(file=>file.path==='file.txt').sha256,pair.authoredSha256);const current=this.changeCore.currentEvidence,verify=this.changeCore.assertCurrentEvidence;this.changeCore.currentEvidence=async work=>{assert.equal(work,pair.workId);return structuredClone(pair.evidence);};this.changeCore.assertCurrentEvidence=value=>assert.deepEqual(value,pair.evidence);try{return await reauthorize.call(this,options,...rest);}finally{this.changeCore.currentEvidence=current;this.changeCore.assertCurrentEvidence=verify;}};}
if(process.env.GITJIG_INSTALLED_SEND_CHECKPOINT){const {default:assert}=await import('node:assert/strict'),pairs=JSON.parse(fs.readFileSync(process.env.GITJIG_INSTALLED_SEND_CHECKPOINT,'utf8')),{Controller}=await import(new URL('dist/controller/controller.js',new URL('file://'+payload+'/')).href),dispatch=Controller.prototype.dispatchRetainedIntegration;Controller.prototype.dispatchRetainedIntegration=async function(options,...rest){const pair=pairs.find(row=>row.operationId===options.operationId);assert.ok(pair,'Only enumerated synthetic send may replace procedure gate');const original=this.changeCore.assertCurrentEvidence;this.changeCore.assertCurrentEvidence=value=>assert.deepEqual(value,pair.evidence);try{return await dispatch.call(this,options,...rest);}finally{this.changeCore.assertCurrentEvidence=original;}};}

`, { mode: 0o600 });
    const env = {
        ...base,
        NODE_OPTIONS: '--import=' + pathToFileURL(hook).href,
        GITJIG_INSTALLED_PAYLOAD: payload,
        GITJIG_INSTALLED_TRACE: trace,
        GITJIG_INSTALLED_PROCESS_TRACE: processTrace,
        GITJIG_INSTALLED_WORKER_TRACE: workerTrace,
        GITJIG_INSTALLED_READ_MODE: 'ui'
    },
        pure = { ...env, GITJIG_INSTALLED_READ_MODE: 'inspect' },
        seedEnv = { ...env, GITJIG_INSTALLED_READ_MODE: 'seed' },
        url = file => pathToFileURL(path.join(payload, file)).href;
    await assertInstalledDependencies(installed, env);
    const git = await fs.realpath(process.env.GITJIG_TEST_GIT_BINARY ?? '/opt/homebrew/bin/git'),
        nativeEnv = {
            ...base,
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_AUTHOR_NAME: 'Installed Fixture',
            GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
            GIT_COMMITTER_NAME: 'Installed Fixture',
            GIT_COMMITTER_EMAIL: 'fixture@example.invalid'
        },
        native = (args, label) => run(git, args, label, { environment: nativeEnv });
    await native(['init', '--initial-branch=main', project], 'git-init');
    await fs.writeFile(path.join(project, 'file.txt'), 'Original native basis\n');
    await native(['-C', project, 'add', 'file.txt'], 'git-add');
    await native(['-C', project, '-c', 'commit.gpgsign=false', 'commit', '-m', 'Original basis'], 'git-commit');
    const basis = (await native(['-C', project, 'rev-parse', 'HEAD'], 'git-basis')).trim();
    await native(['clone', '--bare', '--template=', project, receiver], 'git-receiver');
    await native(['--git-dir=' + receiver, 'config', '--remove-section', 'remote.origin'], 'git-receiver-isolation');
    const driver = async (code, label) => {
        const file = path.join(root, label + '.mjs');
        await fs.writeFile(file, code, { mode: 0o600 });
        return run(process.execPath, [file], label, { environment: { ...seedEnv, GITJIG_INSTALLED_DRIVER: file } });
    };
    const seed = JSON.parse(await driver(`
import {openController} from ${JSON.stringify(url('dist/controller/index.js'))};const c=await openController({installationHome:${JSON.stringify(home)},effectsProfile:{gitBinary:${JSON.stringify(git)}}});try{await c.registerProject({id:'p',sourceRoot:${JSON.stringify(project)}});const target=(await c.registerLocalTarget({projectId:'p',path:${JSON.stringify(receiver)},ref:'refs/heads/main',basisCommit:${JSON.stringify(basis)},publicationInventory:['file.txt'],authorizedDeltaPaths:['file.txt']})).targetId,operations=[];
for(let i=0;i<2;i++){const work=await c.beginChange({projectId:'p',request:'Installed retained-read fixture: synthetic procedure checkpoint; no reviewed production/send claim'});if(!c.inspectChange(work.workId).baseVersion)throw Error('Actual installed capture did not complete');c.delegateIntegration({workId:work.workId,targetId:target,mode:'ordinary',operationLimit:4});const evidence={workId:work.workId,epoch:1,generation:1,versions:{base:'synthetic-base',candidate:'synthetic-candidate',plan:'synthetic-plan',verification:'synthetic-check',requirements:null,contracts:'synthetic-contracts'},candidateDigest:'synthetic',sourceChainDigest:'synthetic',selectionDigest:'synthetic',checkIds:[],reviewLaunchIds:[],dispositionDigest:'synthetic',carryDigest:null,fingerprint:'synthetic'},operationId=c.effects.allocate(work.workId,target,evidence),clientRoot=${JSON.stringify(home)}+'/effects/'+operationId+'/client',client=await c.effects.client(clientRoot);await client.close();operations.push({operationId,workId:work.workId,targetId:target,clientRoot});}console.log(JSON.stringify({operations}));}finally{await c.close();}
`, 'installed-native-registration-and-synthetic-evidence'));
    const [first, second] = seed.operations,
        tree = (await native(['--git-dir=' + receiver, 'rev-parse', basis + '^{tree}'], 'git-tree')).trim(),
        integration1 = (await native([
            '--git-dir=' + receiver, 'commit-tree', tree, '-p', basis, '-m',
            'Owned Gitjig integration\nOperation: ' + first.operationId
        ], 'git-integration1')).trim(),
        integration2 = (await native([
            '--git-dir=' + receiver, 'commit-tree', tree, '-p', integration1, '-m',
            'Owned Gitjig integration\nOperation: ' + second.operationId
        ], 'git-integration2')).trim();
    await native(['--git-dir=' + receiver, 'update-ref', 'refs/heads/main', integration1], 'git-fixture-contained-head');
    // Enumerated synthetic checkpoint fields: evidence above; phase UNKNOWN;
    // expectedBase/headCommit=basis, integrationCommit=real marker-bound commit;
    // dispatchRun=1 (not an actual send), clientRoot/clientInitialized (real clients);
    // first work DELIVERED. Capture runs, grants, allowances and native journals are real.
    await driver(`
import {openController} from ${JSON.stringify(url('dist/controller/index.js'))};const c=await openController({installationHome:${JSON.stringify(home)}},{managementOnly:true});try{for(const [index,op] of ${JSON.stringify(seed.operations)}.entries()){c.store.run("UPDATE effect_operations SET phase='UNKNOWN',data=json_set(data,'$.expectedBase',?,'$.headCommit',?,'$.integrationCommit',?,'$.dispatchRun',1,'$.clientRoot',?,'$.clientInitialized',json('true')) WHERE id=?",${JSON.stringify(basis)},${JSON.stringify(basis)},[${JSON.stringify(integration1)},${JSON.stringify(integration2)}][index],op.clientRoot,op.operationId);if(index===0)c.store.run("UPDATE works SET state='DELIVERED' WHERE id=?",op.workId);}}finally{await c.close();}
`, 'installed-synthetic-unknown-checkpoint');
    const read = callback => {
        const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
        try { return callback(db); } finally { db.close(); }
    },
        snapshot = () => read(db => JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({ name }) => [name, db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()]))),
        queries = () => read(db => db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().filter(({ name }) => ![
            'interaction_view', 'conversations', 'conversation_state', 'conversation_views',
            'conversation_relations', 'conversation_resources', 'conversation_events'
        ].includes(name)).map(({ name }) => ({
            sql: 'SELECT * FROM "' + name + '" ORDER BY rowid',
            rows: db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all().map(row => Object.values(row))
        })));
    const fileSnapshot = async directory => {
        const rows = [];
        async function visit(relative) {
            for (const entry of (await fs.readdir(path.join(directory, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
                const file = path.join(relative, entry.name);
                if (entry.isDirectory()) await visit(file); else rows.push([file, createHash('sha256').update(await fs.readFile(path.join(directory, file))).digest('hex')]);
            }
        }
        await visit('');
        return rows;
    },
        receiverBefore = await fileSnapshot(receiver),
        clientsBefore = await Promise.all(seed.operations.map(op => fileSnapshot(op.clientRoot))),
        original = read(db => seed.operations.map(op => ({
            operation: db.prepare('SELECT * FROM effect_operations WHERE id=?').get(op.operationId),
            work: db.prepare('SELECT * FROM works WHERE id=?').get(op.workId),
            grant: db.prepare('SELECT * FROM effect_delegations WHERE id=(SELECT grant_id FROM effect_operations WHERE id=?)').get(op.operationId),
            source: db.prepare('SELECT * FROM sources WHERE id=(SELECT source FROM works WHERE id=?)').get(op.workId),
            budget: db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(op.workId)
        })));
    let serial = 0;
    const cli = async (args, { expected = 0 } = {}) => JSON.parse(await run(command, args, 'cli-' + serial++, { environment: pure, expected })),
        launchCount = async () => {
            try { return (await fs.readFile(processTrace, 'utf8')).trim().split('\n').length; } catch (error) {
                if (error.code === 'ENOENT') return 0;
                throw error;
            }
        };
    await fs.mkdir(path.join(home, 'config'), { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(home, 'config/startup.json'), '{PRIVATE_INVALID_SETUP', { mode: 0o600 });
    const before = snapshot(),
        launches = await launchCount(),
        page = await cli(['effect', 'list', '--limit', '1']),
        inspected = await cli(['effect', 'inspect', '--operation', first.operationId]);
    assert.equal(page.operations[0].operationId, second.operationId);
    assert.equal(page.nextCursor, second.operationId);
    assert.equal((await cli(['effect', 'list', '--before', page.nextCursor])).operations[0].operationId, first.operationId);
    assert.equal(inspected.phase, 'UNKNOWN');
    assert.equal(inspected.transportOutcome, 'uncertain');
    assert.equal(snapshot(), before);
    assert.equal(await launchCount(), launches);
    await cli(['setup', 'clear']);
    assert.equal(snapshot(), before);
    const terminal = async (label, steps, {
        pure = false, columns, checkpoint, firstCheckpoint, preparationCheckpoint, reauthCheckpoint, firstConversation,
    } = {}) => {
        const session = { ...env };
        if (pure) session.GITJIG_INSTALLED_READ_MODE = 'pure-ui';
        if (checkpoint) session.GITJIG_INSTALLED_SEND_CHECKPOINT = checkpoint;
        if (firstConversation) session.GITJIG_INSTALLED_FIRST_NO_MODEL = '1';
        if (firstCheckpoint) session.GITJIG_INSTALLED_FIRST_CHECKPOINT = firstCheckpoint;
        if (preparationCheckpoint) session.GITJIG_INSTALLED_PREPARATION_CHECKPOINT = preparationCheckpoint;
        if (reauthCheckpoint) session.GITJIG_INSTALLED_REAUTH_CHECKPOINT = reauthCheckpoint;
        const args = firstConversation ? ['conversation', 'ui', '--conversation', firstConversation] : [];
        const text = await installedTerminal(installed, label, steps, { env: session, args, columns });
        assert.doesNotMatch(text, /PRIVATE_INVALID_SETUP/);
    };
    const readyRepository = [
        { wait: 'More settings and details', send: 'More settings and details\r' },
        { wait: 'More settings and details · current and saved configuration', send: 'Repository management\r' },
    ];
    const readyReturn = { wait: 'More settings and details · current and saved configuration', send: 'Return to request\r' };
    const catalogue = 'Retained integrations · recorded facts';
    const selectOriginal = id => ({ wait: catalogue, send: id + '\r' });
    const originalChoice = (id, choice, queries) => ({ wait: 'Original integration · ' + id, send: choice + '\r', queries });
    const backOriginal = (id, queries) => originalChoice(id, 'Back without action', queries);
    const backCatalogue = queries => ({ wait: catalogue, send: 'Back\r', queries });
    const closeRepository = { wait: 'Repository management · owner actions', send: 'Close\r' };
    const readOriginal = id => originalChoice(id, 'Reconcile original integration');
    const cancelledRead = queries(), openRead = { wait: 'Open read confirmation', queries: cancelledRead, send: '\r' };
    await terminal('installed-cancelled-read', [
        { wait: 'Model: not selected', send: 'KEEP 한국어\x07t' }, ...readyRepository,
        { wait: 'Repository management · owner actions', send: 'Retained integrations\r' }, selectOriginal(first.operationId),
        readOriginal(first.operationId), { ...openRead, send: '\x1b' },
        readOriginal(first.operationId), openRead, { wait: 'Explicit original integration read', send: 'Back without reconciliation\r' },
        readOriginal(first.operationId), openRead, { wait: 'Explicit original integration read', send: 'Reconcile original receiver\r' },
        { wait: 'Trusted Git executable for this read', send: '\x1b' }, backOriginal(first.operationId, cancelledRead),
        backCatalogue(cancelledRead), closeRepository, readyReturn, { wait: 'KEEP 한국어', assertDraft: 'KEEP 한국어', send: '\x15/quit\x1b[27u\x1b[13u' },
    ], { pure: true });
    assert.equal(await launchCount(), launches);
    // First registration for this receiver uses the actual installed public form.
    // The earlier operation cohort must retain every source/grant/allowance and client.
    const newReceiver = path.join(root, 'terminal receiver.git');
    await native(['clone', '--bare', '--template=', project, newReceiver], 'git-terminal-receiver');
    await native(['--git-dir=' + newReceiver, 'config', '--remove-section', 'remote.origin'], 'git-terminal-receiver-isolation');
    const newReceiverBefore = await fileSnapshot(newReceiver),
        registrationLedger = queries().filter(row => !['effect_targets', 'authority_observations'].some(name => row.sql.includes('"' + name + '"'))),
        oldTargets = read(db => db.prepare('SELECT * FROM effect_targets ORDER BY rowid').all()),
        oldObservations = read(db => db.prepare('SELECT * FROM authority_observations ORDER BY rowid').all()),
        registrationScopes = read(db => db.prepare('SELECT id,project FROM conversations ORDER BY rowid').all()),
        registrationProcessTrace = await fs.readFile(processTrace, 'utf8');
    await terminal('installed-register-receiver', [
        { wait: 'Model: not selected', send: '\x15/repo\x1b[27u\x1b[13u' }, { wait: 'Repository management · owner actions', send: 'Integration targets\r' }, { wait: 'Integration targets · retained observations', send: 'Register local bare receiver\r' },
        { wait: 'Local bare receiver · staged fields', send: 'Project\r' }, { wait: 'Registered source project', send: 'p · ' + project + '\r' },
        { wait: 'Local bare receiver · staged fields', send: 'Receiver path\r' }, { wait: 'Existing canonical local bare receiver path', send: newReceiver + '\r' },
        { wait: 'Local bare receiver · staged fields', send: 'Pinned basis commit\r' }, { wait: 'Exact pinned basis object ID', send: basis + '\r' },
        { wait: 'Local bare receiver · staged fields', send: 'Publication paths\r' }, { wait: 'Publication inventory · staged', send: 'Add literal path\r' }, { wait: 'Literal relative path', send: 'file.txt\r' }, { wait: 'Publication inventory · staged', send: 'Done\r' },
        { wait: 'Local bare receiver · staged fields', send: 'Authorized delta paths\r' }, { wait: 'Authorized agent delta · staged', send: 'Add literal path\r' }, { wait: 'Literal relative path', send: 'file.txt\r' }, { wait: 'Authorized agent delta · staged', send: 'Done\r' },
        { wait: 'Local bare receiver · staged fields', send: 'Review registration\r' }, { wait: 'Review exact local integration target', queries: queries(), send: '\r' },
        { wait: 'Confirm integration target registration', send: 'Back without registering\r' },
        {
            wait: 'Local bare receiver · staged fields',
            queries: queries(),
            textFiles: [{ path: processTrace, value: registrationProcessTrace }],
            send: 'Review registration\r'
        }, { wait: 'Review exact local integration target', send: '\r' },
        { wait: 'Confirm integration target registration', send: 'Register this observed local receiver\r' }, { wait: 'Trusted Git executable for target registration', send: git + '\r' },
        {
            wait: 'Integration target registered',
            queries: [{ sql: 'SELECT COUNT(*) FROM effect_targets', rows: [[oldTargets.length + 1]] }],
            send: '\x1b'
        },
        { wait: 'Integration targets · retained observations', send: 'Back\r' }, { wait: 'Repository management · owner actions', send: 'Close\r' }, { wait: 'INPUT', send: '\x15/quit\x1b[27u\x1b[13u' },
    ]);
    const addedTarget = read(db => {
        const targets = db.prepare('SELECT * FROM effect_targets ORDER BY rowid').all(),
            observations = db.prepare('SELECT * FROM authority_observations ORDER BY rowid').all();
        assert.deepEqual(targets.slice(0, oldTargets.length), oldTargets);
        assert.equal(targets.length, oldTargets.length + 1);
        assert.deepEqual(observations.slice(0, oldObservations.length), oldObservations);
        assert.equal(observations.length, oldObservations.length + 1);
        for (const query of registrationLedger) assert.deepEqual(db.prepare(query.sql).all().map(Object.values), query.rows, 'Registration preserved ' + query.sql);
        assert.deepEqual(
            db.prepare('SELECT id,project FROM conversations ORDER BY rowid').all(),
            registrationScopes,
            'Form project selection cannot retarget conversation scope'
        );
        const row = targets.at(-1), data = JSON.parse(row.data);
        const observation = observations.at(-1), observed = JSON.parse(observation.data);
        assert.equal(observation.target, row.id);
        assert.equal(observed.kind, 'owner-local-bare');
        assert.equal(observed.uid, process.getuid?.());
        assert.deepEqual(observed.target, data.target);
        assert.equal(row.project, 'p');
        assert.equal(data.target.canonicalPath, newReceiver);
        assert.equal(data.basisCommit, basis);
        assert.deepEqual(data.publicationInventory, ['file.txt']);
        assert.deepEqual(data.authorizedDeltaPaths, ['file.txt']);
        return row.id;
    });
    assert.deepEqual(await fileSnapshot(newReceiver), newReceiverBefore);
    assert.deepEqual(await fileSnapshot(receiver), receiverBefore);
    assert.deepEqual(await Promise.all(seed.operations.map(op => fileSnapshot(op.clientRoot))), clientsBefore);
    await fs.writeFile(path.join(home, 'config/startup.json'), '{PRIVATE_INVALID_SETUP', { mode: 0o600 });
    const targetsBefore = snapshot(), targetLaunches = await launchCount();
    const targetPage = await cli(['effect', 'targets']),
        targetView = await cli(['effect', 'target-inspect', '--target', addedTarget]);
    assert.equal(targetPage.targets[0].targetId, addedTarget);
    assert.equal(targetView.state, 'RETAINED');
    assert.equal(targetView.configuration.target.canonicalPath, newReceiver);
    assert.equal(snapshot(), targetsBefore);
    assert.equal(await launchCount(), targetLaunches);
    await cli(['setup', 'clear']);
    assert.equal(snapshot(), targetsBefore);
    const reconcileSteps = (op, binary) => [
        selectOriginal(op.operationId), readOriginal(op.operationId), { wait: 'Open read confirmation', send: '\r' },
        { wait: 'Explicit original integration read', send: 'Reconcile original receiver\r' },
        { wait: 'Trusted Git executable for this read', send: binary + '\r' },
    ];
    const start = [
        { wait: 'Model: not selected', send: '\x15/repo\x1b[27u\x1b[13u' },
        { wait: 'Repository management · owner actions', send: 'Retained integrations\r' }
    ];
    const finish = op => [backOriginal(op.operationId), backCatalogue(), closeRepository, { wait: 'INPUT', send: '\x15/quit\x1b[27u\x1b[13u' }];
    await terminal('installed-contained-and-missing-read', [
        ...start, ...reconcileSteps(first, git),
        {
            wait: 'Original integration reconciliation retained',
            queries: [
                { sql: 'SELECT state FROM works WHERE id=?', params: [first.workId], rows: [['DELIVERED']] },
                { sql: 'SELECT phase FROM effect_operations WHERE id=?', params: [first.operationId], rows: [['CONFIRMED']] }
            ],
            send: '\x1b'
        },
        backOriginal(first.operationId), ...reconcileSteps(second, git),
        {
            wait: 'Original integration reconciliation retained',
            queries: [{ sql: 'SELECT phase FROM effect_operations WHERE id=?', params: [second.operationId], rows: [['UNKNOWN']] }],
            send: '\x1b'
        }, ...finish(second),
    ]);
    const firstFrozen = read(db => ({
        operation: db.prepare('SELECT * FROM effect_operations WHERE id=?').get(first.operationId),
        budget: db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(first.workId)
    })),
        marker = path.join(root, 'held-read-entered'),
        binary = path.join(root, 'owned-held-git'),
        readHold = nativeHold(root, 'held-read');
    await fs.writeFile(binary, `#!/bin/sh
for arg do
    if [ "$arg" = ls-remote ]; then
        ${readHold.start}
        printf entered > ${quote(marker)}
        wait "$child"
        exit $?
    fi
done
exec ${quote(git)} "$@"
`, { mode: 0o700 });
    pendingHold = readHold;
    await terminal('installed-held-read-close', [
        ...start, ...reconcileSteps(second, binary),
        { wait: '', waitFiles: [{ path: marker, value: 'entered' }], terminate: true, send: '' }
    ]);
    await readHold.assertStopped();
    pendingHold = undefined;
    const afterClose = snapshot(), afterLaunches = await launchCount();
    assert.equal((await cli(['effect', 'inspect', '--operation', second.operationId])).phase, 'UNKNOWN');
    assert.equal(snapshot(), afterClose);
    assert.equal(await launchCount(), afterLaunches);
    await terminal('installed-pure-reopen', [
        ...start,
        { wait: 'Retained integrations · recorded facts', queries: queries(), send: second.operationId + '\r' },
        { wait: 'Original integration · ' + second.operationId, send: 'Inspect original integration facts\r' },
        { wait: 'Original integration · phase, transport and containment', queries: queries(), send: '\x1b' },
        ...finish(second)
    ], { pure: true });
    assert.equal(await launchCount(), afterLaunches);
    read(db => {
        for (const [index, op] of seed.operations.entries()) {
            const row = db.prepare('SELECT * FROM effect_operations WHERE id=?').get(op.operationId),
                data = JSON.parse(row.data),
                old = original[index],
                prior = JSON.parse(old.operation.data);
            assert.equal(row.phase, index === 0 ? 'CONFIRMED' : 'UNKNOWN');
            for (const field of ['work', 'target', 'grant_id']) assert.equal(row[field], old.operation[field]);
            for (const field of ['evidence', 'expectedBase', 'headCommit', 'integrationCommit', 'clientRoot', 'clientInitialized']) assert.deepEqual(data[field], prior[field]);
            assert.deepEqual(db.prepare('SELECT * FROM works WHERE id=?').get(op.workId), old.work);
            assert.deepEqual(db.prepare('SELECT * FROM effect_delegations WHERE id=?').get(row.grant_id), old.grant);
            assert.deepEqual(db.prepare('SELECT * FROM sources WHERE id=?').get(old.work.source), old.source);
            const budget = db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(op.workId);
            assert.equal(budget.lim, old.budget.lim);
            assert.equal(budget.consumed, old.budget.consumed + (index === 0 ? 1 : 2));
            assert.equal(budget.reserved, 0);
        }
        assert.deepEqual(db.prepare('SELECT * FROM effect_operations WHERE id=?').get(first.operationId), firstFrozen.operation);
        assert.deepEqual(db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(first.workId), firstFrozen.budget);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_operations').get().n, 2);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_delegations').get().n, 2);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").get().n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM runs WHERE phase NOT IN ('SETTLED','INTERRUPTED') OR reservation='reserved'").get().n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM capacity_leases WHERE state NOT IN ('RELEASED','CANCELLED')").get().n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM sources WHERE json_extract(origin,'$.kind')='owner-task-cancel'").get().n, 0);
        const observations = db.prepare("SELECT * FROM runs WHERE json_extract(data,'$.retainedIntegrationRead')=1 ORDER BY rowid").all();
        assert.equal(observations.length, 3);
        for (const run of observations) {
            const data = JSON.parse(run.data);
            assert.equal(run.phase, 'SETTLED');
            assert.equal(run.reservation, 'consumed');
            assert.equal(data.cleanup, 'removed');
            assert.equal(data.readPhase, 'reconcile');
            assert.equal(run.staging, path.join(home, 'effects', data.operationId, 'observations', run.id));
        }
    });
    assert.deepEqual(await fileSnapshot(receiver), receiverBefore);
    for (const [index, op] of seed.operations.entries()) assert.deepEqual(await fileSnapshot(op.clientRoot), clientsBefore[index]);
    const files = (await fs.readFile(trace, 'utf8')).trim().split('\n').map(row => JSON.parse(row));
    assert.ok(files.every(file => file.startsWith(payload + path.sep)));
    for (const file of [
        'dist/controller/integration-registry.js', 'dist/controller/integration-recovery.js',
        'dist/ui/integration-browser.js', 'dist/controller/capacity.js',
        'dist/effects/native-git.js'
    ]) assert.ok(files.includes(path.join(payload, file)), file + ' actually imported');
    const workers = (await fs.readFile(workerTrace, 'utf8')).trim().split('\n').map(row => JSON.parse(row));
    assert.equal(workers.length, 2);
    assert.ok(workers.every(file => file === path.join(payload, 'dist/controller/capture-worker.js')));
    read(db => {
        const captures = db.prepare("SELECT data FROM runs WHERE json_extract(data,'$.kind')='governed-change' ORDER BY rowid").all();
        assert.equal(captures.length, 2);
        for (const row of captures) {
            const data = JSON.parse(row.data);
            assert.equal(data.attainedCapture, true);
            assert.equal(data.error, undefined);
            const file = data.manifest.files.find(file => file.path === 'file.txt');
            assert.ok(file);
            assert.equal(file.sha256, createHash('sha256').update('Original native basis\n').digest('hex'));
        }
    });
    assert.ok((await fs.readFile(processTrace, 'utf8')).trim().split('\n').every(row => JSON.parse(row) === path.join(payload, 'dist/effects/git-process-child.js')));
    assert.equal(groups.size, 0);

    // Freeze the completed read cohort before adding independent native send worlds.
    const readRows = read(db => ['effect_operations', 'effect_delegations', 'works', 'sources', 'budgets'].map(table => [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()])),
        sendReceivers = [];
    const acceptedMarker = path.join(root, 'accepted-send'),
        pushCounter = path.join(root, 'actual-push-attempts'),
        wrapper = path.join(root, 'send-client'),
        heldBinary = path.join(wrapper, 'owned-held-send-git');
    await fs.mkdir(wrapper, { mode: 0o700 });
    const sendHold = nativeHold(root, 'held-send');
    await fs.writeFile(heldBinary, `#!/bin/sh
for arg do
    if [ "$arg" = push ]; then
        printf '%s\\n' push >> ${quote(pushCounter)}
        ${quote(git)} "$@" || exit $?
        ${sendHold.start}
        printf accepted > ${quote(acceptedMarker)}
        wait "$child"
        exit $?
    fi
done
exec ${quote(git)} "$@"
`, { mode: 0o700 });
    for (let i = 0; i < 3; i++) {
        const destination = path.join(root, 'send-receiver-' + i + '.git');
        await native(['clone', '--bare', '--template=', project, destination], 'send-receiver-' + i);
        await native(['--git-dir=' + destination, 'config', '--remove-section', 'remote.origin'], 'send-receiver-isolate-' + i);
        sendReceivers.push(destination);
    }
    const sendSeed = JSON.parse(await driver(`
import {openController} from ${JSON.stringify(url('dist/controller/index.js'))};const c=await openController({installationHome:${JSON.stringify(home)},effectsProfile:{gitBinary:${JSON.stringify(git)}}});try{const operations=[];for(const [index,receiver] of ${JSON.stringify(sendReceivers)}.entries()){const targetId=(await c.registerLocalTarget({projectId:'p',path:receiver,ref:'refs/heads/main',basisCommit:${JSON.stringify(basis)},publicationInventory:['file.txt'],authorizedDeltaPaths:['file.txt']})).targetId,work=await c.beginChange({projectId:'p',request:'Installed original conditional sender; synthetic procedure prerequisite, actual native send'});if(!c.inspectChange(work.workId).baseVersion)throw Error('Actual installed sender capture did not complete');c.delegateIntegration({workId:work.workId,targetId,mode:'ordinary',operationLimit:4});const evidence={workId:work.workId,epoch:1,generation:1,versions:{base:'synthetic-base',candidate:'synthetic-candidate',plan:'synthetic-plan',verification:'synthetic-check',requirements:null,contracts:'synthetic-contracts'},candidateDigest:'synthetic',sourceChainDigest:'synthetic',selectionDigest:'synthetic',checkIds:[],reviewLaunchIds:[],dispositionDigest:'synthetic',carryDigest:null,fingerprint:'synthetic'},operationId=c.effects.allocate(work.workId,targetId,evidence),clientRoot=${JSON.stringify(home)}+'/effects/'+operationId+'/client',gitBinary=index===2?${JSON.stringify(heldBinary)}:${JSON.stringify(git)};c.effects.h.options.effectsProfile={gitBinary};const client=await c.effects.client(clientRoot),target=JSON.parse(c.store.one('SELECT data FROM effect_targets WHERE id=?',targetId).data).target;await client.fetchLocalBasis(target,${JSON.stringify(basis)});await client.close();operations.push({operationId,workId:work.workId,targetId,clientRoot,gitBinary,evidence});}console.log(JSON.stringify({operations}));}finally{await c.close();}
`, 'installed-original-sender-registration'));
    const sendOperations = [];
    for (const [index, op] of sendSeed.operations.entries()) {
        const integration = (await native([
            '--git-dir=' + path.join(op.clientRoot, 'client.git'), 'commit-tree', tree, '-p', basis, '-m',
            'Owned Gitjig integration\nOperation: ' + op.operationId
        ], 'send-integration-' + index)).trim();
        sendOperations.push({ ...op, integration, receiver: sendReceivers[index] });
    }
    await driver(`
import {openController} from ${JSON.stringify(url('dist/controller/index.js'))};const c=await openController({installationHome:${JSON.stringify(home)}},{managementOnly:true});try{for(const op of ${JSON.stringify(sendOperations)})c.store.run("UPDATE effect_operations SET phase='RESERVED',data=json_set(data,'$.expectedBase',?,'$.headCommit',?,'$.integrationCommit',?,'$.clientRoot',?,'$.clientInitialized',json('true')) WHERE id=?",${JSON.stringify(basis)},op.integration,op.integration,op.clientRoot,op.operationId);}finally{await c.close();}
`, 'installed-exact-synthetic-send-checkpoint');
    const [refused, sent, interrupted] = sendOperations, checkpoint = path.join(root, 'exact-synthetic-procedure-pairs.json');
    await fs.writeFile(checkpoint, JSON.stringify([sent, interrupted].map(({ operationId, evidence }) => ({ operationId, evidence }))), { mode: 0o600 });
    const sendBefore = read(db => sendOperations.map(op => ({
        operation: db.prepare('SELECT * FROM effect_operations WHERE id=?').get(op.operationId),
        work: db.prepare('SELECT * FROM works WHERE id=?').get(op.workId),
        grant: db.prepare('SELECT * FROM effect_delegations WHERE id=(SELECT grant_id FROM effect_operations WHERE id=?)').get(op.operationId),
        source: db.prepare('SELECT * FROM sources WHERE id=(SELECT source FROM works WHERE id=?)').get(op.workId),
        budget: db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(op.workId)
    }))),
        sendOriginal = op => originalChoice(op.operationId, 'Review and send original prepared integration'),
        sendEnter = op => [selectOriginal(op.operationId), sendOriginal(op)];
    const reviewSend = op => ({ wait: sendReviewLayout(op.gitBinary).recorded, send: '\r' });
    const confirmSend = op => ({ wait: sendReviewLayout(op.gitBinary).executable, send: 'Send this original prepared integration\r' });
    const sendConfirm = op => [...sendEnter(op), reviewSend(op), confirmSend(op)];
    const beforeSendCancel = queries(),
        beforeSendLaunches = await launchCount(),
        sendReceiverBytes = await Promise.all(sendReceivers.map(fileSnapshot));
    await terminal('installed-send-back-and-cancel', [
        ...start, ...sendEnter(sent), { ...reviewSend(sent), send: '\x1b' },
        sendOriginal(sent), reviewSend(sent), { ...confirmSend(sent), send: 'Back without sending\r' }, ...finish(sent),
    ], { pure: true, columns: sendReviewLayout(sent.gitBinary).columns });
    // Hide only the test wrapper. An unavailable recorded executable still
    // permits cancelling the manual prompt without launching a sender.
    const heldWrapper = path.join(root, 'unavailable-send-client');
    await fs.rename(wrapper, heldWrapper);
    try {
        await terminal('installed-send-missing-git-cancel', [
            ...start, ...sendEnter(interrupted), { wait: 'Open send confirmation', send: '\r' },
            { wait: 'Confirm exact original integration write', send: 'Send this original prepared integration\r' },
            { wait: 'Trusted Git executable for this send', send: '\x1b' }, ...finish(interrupted),
        ], { pure: true });
    } finally { await fs.rename(heldWrapper, wrapper); }
    assert.equal(await launchCount(), beforeSendLaunches);
    read(db => {
        for (const check of beforeSendCancel) assert.deepEqual(db.prepare(check.sql).all().map(Object.values), check.rows, 'Cancelled sender preserved ' + check.sql);
    });
    for (const [i, directory] of sendReceivers.entries()) assert.deepEqual(await fileSnapshot(directory), sendReceiverBytes[i]);
    const outcome = (op, phase, charge) => ({
        wait: 'Original integration send outcome retained',
        queries: [
            { sql: 'SELECT phase FROM effect_operations WHERE id=?', params: [op.operationId], rows: [[phase]] },
            {
                sql: "SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",
                params: [op.workId],
                rows: [[sendBefore[sendOperations.indexOf(op)].budget.consumed + charge, 0]]
            }
        ],
        send: '\x1b'
    });
    await terminal('installed-genuine-procedure-refusal', [...start, ...sendConfirm(refused), outcome(refused, 'REFUSED', 0), ...finish(refused)], { columns: sendReviewLayout(refused.gitBinary).columns });
    assert.deepEqual(await fileSnapshot(refused.receiver), sendReceiverBytes[0]);
    await terminal('installed-exact-conditional-send', [...start, ...sendConfirm(sent), outcome(sent, 'CONFIRMED', 1), ...finish(sent)], { checkpoint, columns: sendReviewLayout(sent.gitBinary).columns });
    assert.equal((await native(['--git-dir=' + sent.receiver, 'rev-parse', 'refs/heads/main'], 'sent-actual-head')).trim(), sent.integration);
    pendingHold = sendHold;
    await terminal('installed-accepted-send-close', [
        ...start, ...sendConfirm(interrupted),
        { wait: '', waitFiles: [{ path: acceptedMarker, value: 'accepted' }], terminate: true, send: '' }
    ], { checkpoint, columns: sendReviewLayout(interrupted.gitBinary).columns });
    await sendHold.assertStopped();
    pendingHold = undefined;
    assert.equal((await native(['--git-dir=' + interrupted.receiver, 'rev-parse', 'refs/heads/main'], 'accepted-actual-head')).trim(), interrupted.integration);
    assert.equal(await fs.readFile(pushCounter, 'utf8'), 'push\n');
    const beforeReopen = snapshot(),
        launchesAfterSend = await launchCount(),
        unknown = await cli(['effect', 'inspect', '--operation', interrupted.operationId]);
    assert.equal(unknown.phase, 'UNKNOWN');
    assert.equal(unknown.transportOutcome, 'uncertain');
    assert.equal(snapshot(), beforeReopen);
    assert.equal(await launchCount(), launchesAfterSend);
    await terminal('installed-send-pure-reopen', [
        ...start,
        { wait: 'Retained integrations · recorded facts', queries: queries(), send: interrupted.operationId + '\r' },
        { wait: 'Original integration · ' + interrupted.operationId, send: 'Inspect original integration facts\r' },
        { wait: 'Original integration · phase, transport and containment', queries: queries(), send: '\x1b' },
        ...finish(interrupted)
    ], { pure: true });
    assert.equal(await launchCount(), launchesAfterSend);
    await terminal('installed-accepted-send-readback', [
        ...start, ...reconcileSteps(interrupted, heldBinary),
        {
            wait: 'Original integration reconciliation retained',
            queries: [{ sql: 'SELECT phase FROM effect_operations WHERE id=?', params: [interrupted.operationId], rows: [['CONFIRMED']] }],
            send: '\x1b'
        },
        ...finish(interrupted)
    ]);
    assert.equal(await fs.readFile(pushCounter, 'utf8'), 'push\n');
    read(db => {
        for (const [index, op] of sendOperations.entries()) {
            const old = sendBefore[index],
                row = db.prepare('SELECT * FROM effect_operations WHERE id=?').get(op.operationId),
                data = JSON.parse(row.data);
            assert.equal(row.phase, index === 0 ? 'REFUSED' : 'CONFIRMED');
            for (const field of ['work', 'target', 'grant_id']) assert.equal(row[field], old.operation[field]);
            for (const field of ['evidence', 'expectedBase', 'headCommit', 'integrationCommit', 'clientRoot', 'clientInitialized']) assert.deepEqual(data[field], JSON.parse(old.operation.data)[field]);
            assert.deepEqual(db.prepare('SELECT * FROM works WHERE id=?').get(op.workId), old.work);
            assert.deepEqual(db.prepare('SELECT * FROM effect_delegations WHERE id=?').get(row.grant_id), old.grant);
            assert.deepEqual(db.prepare('SELECT * FROM sources WHERE id=?').get(old.work.source), old.source);
            const budget = db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(op.workId);
            assert.equal(budget.consumed, old.budget.consumed + [0, 1, 2][index]);
            assert.equal(budget.reserved, 0);
            assert.equal(budget.lim, old.budget.lim);
            assert.equal(db.prepare("SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind='send'").get(op.operationId).n, index === 0 ? 0 : 1);
            const runs = db.prepare("SELECT * FROM runs WHERE work=? AND json_extract(data,'$.kind')='native-effect' ORDER BY rowid").all(op.workId);
            assert.equal(runs.length, [0, 1, 2][index]);
            for (const run of runs) {
                assert.equal(run.phase, 'SETTLED');
                assert.equal(run.reservation, 'consumed');
                assert.equal(JSON.parse(run.data).cleanup, 'removed');
            }
            if (index > 0) assert.equal(JSON.parse(runs[0].data).retainedIntegrationRead, undefined);
            if (index === 2) assert.equal(JSON.parse(runs[1].data).retainedIntegrationRead, true);
        }
        for (const [table, rows] of readRows) {
            const now = db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all();
            assert.deepEqual(now.slice(0, rows.length), rows, 'Original read cohort retained: ' + table);
        }
        assert.equal(db.prepare("SELECT COUNT(*) n FROM runs WHERE reservation='reserved' OR phase NOT IN ('SETTLED','INTERRUPTED')").get().n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM capacity_leases WHERE state NOT IN ('RELEASED','CANCELLED')").get().n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM sources WHERE json_extract(origin,'$.kind')='owner-task-cancel'").get().n, 0);
    });
    const finalUnknown = await cli(['effect', 'inspect', '--operation', interrupted.operationId]);
    assert.equal(finalUnknown.phase, 'CONFIRMED');
    assert.equal(finalUnknown.transportOutcome, 'uncertain');
    assert.equal(finalUnknown.observedOutcome, 'contains-integration');
    assert.deepEqual(await fileSnapshot(receiver), receiverBefore);
    for (const [i, op] of seed.operations.entries()) assert.deepEqual(await fileSnapshot(op.clientRoot), clientsBefore[i]);
    // An independent first-preparation cohort reuses the installed application only.
    // Capture and candidate bytes are real; author/procedure readiness is an exact fixture.
    const previousSendBytes = await Promise.all(sendOperations.map(async op => ({ receiver: await fileSnapshot(op.receiver), client: await fileSnapshot(op.clientRoot) }))),
        previousDomain = read(db => [
            'projects', 'works', 'sources', 'budgets', 'runs', 'change_state', 'effect_targets',
            'effect_delegations', 'effect_operations', 'effect_receipts', 'capacity_leases'
        ].map(table => [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()])),
        preparationProject = path.join(root, 'first preparation project'),
        preparationReceiver = path.join(root, 'first preparation receiver.git'),
        authoredText = 'Installed first authored delta 한국어\n';
    await fs.mkdir(preparationProject);
    await fs.writeFile(path.join(preparationProject, 'file.txt'), 'Original native basis\n');
    await native(['clone', '--bare', '--template=', project, preparationReceiver], 'first-preparation-receiver');
    await native(['--git-dir=' + preparationReceiver, 'config', '--remove-section', 'remote.origin'], 'first-preparation-receiver-isolation');
    const firstPreparation = JSON.parse(await driver(`
import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';import {openController} from ${JSON.stringify(url('dist/controller/index.js'))};import {freeze} from ${JSON.stringify(url('dist/controller/change-files.js'))};const c=await openController({installationHome:${JSON.stringify(home)},effectsProfile:{gitBinary:${JSON.stringify(git)}}});try{await c.registerProject({id:'first',sourceRoot:${JSON.stringify(preparationProject)}});const targetId=(await c.registerLocalTarget({projectId:'first',path:${JSON.stringify(preparationReceiver)},ref:'refs/heads/main',basisCommit:${JSON.stringify(basis)},publicationInventory:['file.txt'],authorizedDeltaPaths:['file.txt']})).targetId,baseline={version:1,revision:7,choice:{kind:'managed',provider:'openai',modelId:'captured-installed-first-subject',thinkingLevel:'off'},source:{kind:'explicit-app-entry'}},works=[];for(let index=0;index<2;index++){const work=await c.beginChange({projectId:'first',request:'Installed first preparation; candidate author and successful procedures are controlled fixtures '+index,applicationModelBaseline:baseline});if(!work.baseVersion)throw Error('Actual installed first capture unavailable');const base=c.changeCore.version(work.baseVersion),authored=${JSON.stringify(root)}+'/first-authored-'+index,artifact=${JSON.stringify(home)}+'/inputs/first-authored-'+index;await fs.cp(base.artifact,authored,{recursive:true});await fs.writeFile(path.join(authored,'file.txt'),${JSON.stringify(authoredText)});const frozen=await freeze(authored,artifact,{}),candidate=c.changeCore.newVersion(work.workId,'candidate',artifact,{manifest:frozen.manifest,producer:'explicit-synthetic-author'},frozen.digest,base.id);c.store.run("UPDATE change_state SET candidate=?,phase='CANDIDATE_CAPTURED' WHERE work=?",candidate,work.workId);const evidence={workId:work.workId,epoch:1,generation:1,versions:{base:base.id,candidate,plan:'synthetic-plan',verification:'synthetic-check',requirements:null,contracts:'synthetic-contracts'},candidateDigest:frozen.digest,sourceChainDigest:'synthetic',selectionDigest:'synthetic',checkIds:[],reviewLaunchIds:[],dispositionDigest:'synthetic',carryDigest:null,fingerprint:'synthetic'};works.push({workId:work.workId,targetId,baseline,evidence,authoredSha256:createHash('sha256').update(${JSON.stringify(authoredText)}).digest('hex')});}const conversation=await c.createApplicationConversation({projectId:'first',choice:{kind:'managed',provider:'openai',modelId:'unrelated-focused-installed',thinkingLevel:'off'}});console.log(JSON.stringify({works,conversationId:conversation.conversationId,targetId}));}finally{await c.close();}
`, 'installed-first-work-capture-and-authored-fixture'));
    const [missingProcedure, preparedFirst] = firstPreparation.works,
        firstOptions = { firstConversation: firstPreparation.conversationId },
        firstReceiverBytes = await fileSnapshot(preparationReceiver),
        firstWorkRows = read(db => firstPreparation.works.map(work => ({
            work: db.prepare('SELECT * FROM works WHERE id=?').get(work.workId),
            source: db.prepare('SELECT * FROM sources WHERE id=(SELECT source FROM works WHERE id=?)').get(work.workId),
            budget: db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(work.workId)
        }))),
        firstStart = [
            { wait: 'unrelated-focused-installed', send: '\x15KEEP FIRST 한국어\x07t' }, ...readyRepository,
            { wait: 'Repository management · owner actions', send: 'Integration targets\r' },
            { wait: 'Integration targets · retained observations', send: firstPreparation.targetId + '\r' }
        ],
        targetAgain = [{ wait: 'Integration targets · retained observations', send: firstPreparation.targetId + '\r' }],
        firstFinish = [
            { wait: 'Integration targets · retained observations', send: 'Back\r' },
            { wait: 'Repository management · owner actions', send: 'Close\r' }, readyReturn,
            { wait: 'KEEP FIRST 한국어', assertDraft: 'KEEP FIRST 한국어', send: '\x15/quit\x1b[27u\x1b[13u' }
        ],
        firstEnter = work => [
            { wait: 'Original integration target · actions', send: 'Prepare first integration for owner work\r' },
            { wait: 'First integration · select original owner work', send: work.workId + '\r' },
            { wait: 'Open preparation confirmation', send: '\r' }
        ],
        firstSelect = work => [
            { wait: 'First integration · select original owner work', send: work.workId + '\r' },
            { wait: 'Open preparation confirmation', send: '\r' }
        ],
        grantSelect = work => [
            { wait: 'Integration delegation · select original owner work', send: work.workId + '\r' },
            { wait: 'Finite integration operation limit', send: '\r' },
            { wait: 'Review exact owner integration delegation', send: '\r' }
        ],
        firstOwnedRows = () => queries().filter(check => !check.sql.includes('"sources"') && !check.sql.includes('"effect_delegations"'));
    const firstIdle = 'INPUT · Project first · Conversation idle · #' + firstPreparation.conversationId.slice(0, 8);
    const sourceGrantBefore = read(db => ({
        sources: db.prepare('SELECT * FROM sources ORDER BY rowid').all(),
        grants: db.prepare('SELECT * FROM effect_delegations ORDER BY rowid').all()
    })),
        delegationBefore = queries(),
        noGrantLaunches = await launchCount();
    await terminal('installed-first-delegation', [
        ...firstStart,
        { wait: 'Original integration target · actions', send: 'Delegate ordinary integration to owner work\r' },
        ...grantSelect(preparedFirst),
        { wait: 'Confirm exact owner delegation', queries: delegationBefore, send: 'Back without delegation\r' },
        ...grantSelect(preparedFirst),
        {
            wait: 'Confirm exact owner delegation',
            queries: delegationBefore,
            send: 'Delegate ordinary integration to this work\r'
        },
        { wait: 'Integration grant retained', queries: firstOwnedRows(), send: '\x1b' },
        ...grantSelect(missingProcedure),
        { wait: 'Confirm exact owner delegation', send: 'Delegate ordinary integration to this work\r' },
        { wait: 'Integration grant retained', send: '\x1b' },
        { wait: 'Integration delegation · select original owner work', send: 'Back\r' }, ...firstFinish
    ], { ...firstOptions, pure: true });
    assert.equal(await launchCount(), noGrantLaunches);
    const originalFirstGrants = read(db => firstPreparation.works.map(work => db.prepare('SELECT * FROM effect_delegations WHERE root=? AND target=?').get(work.workId, work.targetId)));
    read(db => {
        const sources = db.prepare('SELECT * FROM sources ORDER BY rowid').all(),
            grants = db.prepare('SELECT * FROM effect_delegations ORDER BY rowid').all();
        assert.deepEqual(sources.slice(0, sourceGrantBefore.sources.length), sourceGrantBefore.sources);
        assert.equal(sources.length, sourceGrantBefore.sources.length + 2);
        assert.deepEqual(grants.slice(0, sourceGrantBefore.grants.length), sourceGrantBefore.grants);
        assert.equal(grants.length, sourceGrantBefore.grants.length + 2);
        for (const [index, grant] of originalFirstGrants.entries()) {
            const work = firstPreparation.works[index],
                source = db.prepare('SELECT * FROM sources WHERE id=?').get(JSON.parse(grant.data).source);
            assert.deepEqual(JSON.parse(source.origin), { kind: 'owner-effect-grant', uid: process.getuid(), root: work.workId });
            assert.deepEqual(JSON.parse(source.raw), { workId: work.workId, targetId: work.targetId, operationLimit: 4, mode: 'ordinary', scope: 'work' });
        }
    });
    for (const grant of originalFirstGrants) {
        assert.ok(grant);
        assert.equal(JSON.parse(grant.data).operationLimit, 4);
        assert.equal(JSON.parse(grant.data).scope, 'work');
    }
    const cancelledFirst = queries(), cancelledFirstLaunches = await launchCount();
    await terminal('installed-first-back-and-git-cancel', [
        ...firstStart, ...firstEnter(preparedFirst),
        { wait: 'Confirm first integration preparation', queries: cancelledFirst, send: 'Back without preparation\r' },
        ...firstSelect(preparedFirst),
        { wait: 'Confirm first integration preparation', send: 'Prepare first integration for this work\r' },
        { wait: 'Trusted Git executable for this first preparation', queries: cancelledFirst, send: '\x1b' },
        { wait: 'First integration · select original owner work', send: 'Back\r' }, ...firstFinish
    ], { ...firstOptions, pure: true });
    assert.equal(await launchCount(), cancelledFirstLaunches);
    const refusedBefore = queries(), refusedLaunches = await launchCount();
    await terminal('installed-first-genuine-standing-refusal', [
        ...firstStart, ...firstEnter(missingProcedure),
        { wait: 'Confirm first integration preparation', send: 'Prepare first integration for this work\r' },
        { wait: 'Trusted Git executable for this first preparation', send: git + '\r' },
        { wait: '/error · First integration for work', queries: refusedBefore, send: '\x07e' },
        { wait: 'Error recovery · choose a next step', queries: refusedBefore, send: 'Error details · inspect\r' },
        { wait: 'Error details · inspection only', queries: refusedBefore, send: '\x1b' },
        { wait: 'Error recovery · choose a next step', queries: refusedBefore, send: '\x1b' },
        { wait: 'KEEP FIRST 한국어', assertDraft: 'KEEP FIRST 한국어', send: '\x15/quit\x1b[27u\x1b[13u' }
    ], firstOptions);
    assert.equal(await launchCount(), refusedLaunches);
    const refusalText = await fs.readFile(path.join(root, 'installed-first-genuine-standing-refusal.json.terminal'), 'utf8');
    assert.ok(refusalText.includes('standing unavailable'));
    const firstCheckpoint = path.join(root, 'exact-first-preparation-checkpoint.json');
    await fs.writeFile(firstCheckpoint, JSON.stringify(preparedFirst), { mode: 0o600 });
    const firstReserved = [
        {
            sql: "SELECT phase,json_extract(data,'$.dispatchRun') FROM effect_operations WHERE work=? AND target=?",
            params: [preparedFirst.workId, preparedFirst.targetId],
            rows: [['RESERVED', null]]
        },
        {
            sql: "SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",
            params: [preparedFirst.workId],
            rows: [[firstWorkRows[1].budget.consumed + 1, 0]]
        },
        {
            sql: "SELECT COUNT(*) FROM effect_receipts JOIN effect_operations ON effect_operations.id=effect_receipts.operation WHERE effect_operations.work=? AND effect_receipts.kind='send'",
            params: [preparedFirst.workId],
            rows: [[0]]
        },
    ];
    const firstPinnedMenu = 'Original integration · #';
    await terminal('installed-first-native-preparation', [
        ...firstStart, ...firstEnter(preparedFirst),
        { wait: 'Confirm first integration preparation', send: 'Prepare first integration for this work\r' },
        { wait: 'Trusted Git executable for this first preparation', send: git + '\r' },
        { wait: 'Review this original delivery', queries: firstReserved, send: '\r' },
        { wait: firstPinnedMenu, queries: firstReserved, send: 'Review and send original prepared integration\r' },
        { wait: 'Review exact original integration send', queries: firstReserved, send: '\x1b' },
        { wait: firstPinnedMenu, queries: firstReserved, send: 'Back without action\r' },
        { wait: 'First integration · select original owner work', queries: firstReserved, send: 'Back\r' },
        ...firstFinish,
    ], { ...firstOptions, firstCheckpoint });
    const firstOperation = read(db => {
        const rows = db.prepare('SELECT * FROM effect_operations WHERE work=? AND target=?').all(preparedFirst.workId, preparedFirst.targetId);
        assert.equal(rows.length, 1);
        return rows[0];
    }),
        firstData = JSON.parse(firstOperation.data);
    assert.equal(firstOperation.phase, 'RESERVED');
    assert.deepEqual(firstData.evidence, preparedFirst.evidence);
    assert.equal(firstData.evidence.versions.candidate, preparedFirst.evidence.versions.candidate);
    assert.equal(Object.hasOwn(firstData, 'dispatchRun'), false);
    assert.equal(
        (await native(['--git-dir=' + path.join(firstData.clientRoot, 'client.git'), 'show', firstData.integrationCommit + ':file.txt'], 'installed-first-native-authored-tree')),
        authoredText
    );
    assert.deepEqual(await fileSnapshot(preparationReceiver), firstReceiverBytes);
    const firstTerminal = await fs.readFile(path.join(root, 'installed-first-native-preparation.json.terminal'), 'utf8');
    assert.ok(firstTerminal.includes('First integration preparation retained'));
    assert.ok(firstTerminal.includes(firstPinnedMenu + firstOperation.id));
    assert.ok(!firstTerminal.includes('Confirm exact original integration write'));
    const retainedFirstRows = queries(), retainedFirstLaunches = await launchCount();
    await terminal('installed-first-original-and-grant-reopen', [
        ...firstStart,
        { wait: 'Original integration target · actions', send: 'Delegate ordinary integration to owner work\r' },
        { wait: 'Integration delegation · select original owner work', send: preparedFirst.workId + '\r' },
        { wait: 'Review exact owner integration delegation', queries: retainedFirstRows, send: '\r' },
        { wait: 'Confirm exact owner delegation', send: 'Keep this original grant\r' },
        { wait: 'Integration grant retained', queries: retainedFirstRows, send: '\x1b' },
        { wait: 'Integration delegation · select original owner work', send: 'Back\r' }, ...targetAgain,
        { wait: 'Original integration target · actions', send: 'Prepare first integration for owner work\r' },
        { wait: 'First integration · select original owner work', send: preparedFirst.workId + '\r' },
        { wait: 'Existing original integration · no new allocation', queries: retainedFirstRows, send: firstOperation.id + '\r' },
        { wait: 'Original integration · ' + firstOperation.id, send: 'Inspect original integration facts\r' },
        { wait: 'Original integration · phase, transport and containment', queries: retainedFirstRows, send: '\x1b' },
        backOriginal(firstOperation.id, retainedFirstRows),
        { wait: 'Retained integrations · recorded facts', send: 'Back\r' },
        { wait: 'First integration · select original owner work', send: 'Back\r' }, ...firstFinish
    ], { ...firstOptions, pure: true });
    assert.equal(await launchCount(), retainedFirstLaunches);
    read(db => {
        for (const [index, work] of firstPreparation.works.entries()) {
            const old = firstWorkRows[index];
            assert.deepEqual(db.prepare('SELECT * FROM works WHERE id=?').get(work.workId), old.work);
            assert.deepEqual(db.prepare('SELECT * FROM sources WHERE id=?').get(old.work.source), old.source);
            assert.deepEqual(JSON.parse(old.work.data).applicationModelBaseline, work.baseline);
            assert.deepEqual(db.prepare('SELECT * FROM effect_delegations WHERE root=? AND target=?').get(work.workId, work.targetId), originalFirstGrants[index]);
            assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_operations WHERE grant_id=?').get(originalFirstGrants[index].id).n, index === 0 ? 0 : 1);
            const budget = db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(work.workId);
            assert.equal(budget.consumed, old.budget.consumed + (index === 0 ? 0 : 1));
            assert.equal(budget.reserved, 0);
            assert.equal(budget.lim, old.budget.lim);
            const runs = db.prepare("SELECT * FROM runs WHERE work=? AND json_extract(data,'$.kind')='native-effect'").all(work.workId);
            assert.equal(runs.length, index === 0 ? 0 : 1);
            for (const run of runs) {
                assert.equal(run.phase, 'SETTLED');
                assert.equal(run.reservation, 'consumed');
                assert.equal(JSON.parse(run.data).cleanup, 'removed');
            }
            assert.equal(
                db.prepare("SELECT COUNT(*) n FROM effect_receipts JOIN effect_operations ON effect_operations.id=effect_receipts.operation WHERE effect_operations.work=? AND effect_receipts.kind='send'").get(work.workId).n,
                0
            );
        }
        for (const kind of ['projection', 'integration']) assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind=?').get(firstOperation.id, kind).n, 1);
        for (const [table, rows] of previousDomain) assert.deepEqual(db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all().slice(0, rows.length), rows, 'Earlier installed cohorts preserved ' + table);
    });
    assert.deepEqual(await fileSnapshot(preparationReceiver), firstReceiverBytes);
    assert.deepEqual(await fileSnapshot(receiver), receiverBefore);
    for (const [index, op] of seed.operations.entries()) assert.deepEqual(await fileSnapshot(op.clientRoot), clientsBefore[index]);
    assert.deepEqual(await fileSnapshot(newReceiver), newReceiverBefore);
    for (const [index, op] of sendOperations.entries()) {
        assert.deepEqual(await fileSnapshot(op.receiver), previousSendBytes[index].receiver);
        assert.deepEqual(await fileSnapshot(op.clientRoot), previousSendBytes[index].client);
    }
    // Retained-original preparation is a separate installed consumer of the same actual work/client.
    // The only successful procedure evidence below is the exact predeclared candidate fixture.
    const reprepareBefore = read(db => ({
        operation: db.prepare('SELECT * FROM effect_operations WHERE id=?').get(firstOperation.id),
        work: db.prepare('SELECT * FROM works WHERE id=?').get(preparedFirst.workId),
        source: db.prepare('SELECT * FROM sources WHERE id=(SELECT source FROM works WHERE id=?)').get(preparedFirst.workId),
        grant: db.prepare('SELECT * FROM effect_delegations WHERE id=?').get(firstOperation.grant_id),
        execution: db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(preparedFirst.workId),
        resolution: db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='resolution'").get(preparedFirst.workId),
        runs: db.prepare('SELECT * FROM runs WHERE work=? ORDER BY rowid').all(preparedFirst.workId)
    })),
        ownerFile = path.join(firstData.clientRoot, 'native-owner.json'),
        ownerBytes = await fs.readFile(ownerFile),
        ownerIdentity = await fs.stat(firstData.clientRoot),
        markerIdentity = await fs.stat(ownerFile),
        preparationTraceBefore = await fs.readFile(processTrace, 'utf8'),
        reprepareStart = [
            { wait: 'unrelated-focused-installed', send: '\x15/repo\x1b[27u\x1b[13u' },
            { wait: 'Repository management · owner actions', send: 'Retained integrations\r' }
        ],
        reprepareOriginal = [
            originalChoice(firstOperation.id, 'Review original integration preparation'),
            { wait: 'Continue to confirmation', send: '\r' }
        ],
        reprepareEnter = [selectOriginal(firstOperation.id), ...reprepareOriginal],
        reprepareFinish = finish({ operationId: firstOperation.id });
    const reprepareCancelled = queries();
    await terminal('installed-original-preparation-back-and-git-cancel', [
        ...reprepareStart, ...reprepareEnter,
        { wait: 'Confirm original integration preparation', queries: reprepareCancelled, send: 'Back without preparation\r' },
        ...reprepareOriginal,
        { wait: 'Confirm original integration preparation', send: 'Prepare this original integration\r' },
        { wait: 'Trusted Git executable for this preparation', queries: reprepareCancelled, send: '\x1b' },
        ...reprepareFinish
    ], { ...firstOptions, pure: true });
    assert.equal(await fs.readFile(processTrace, 'utf8'), preparationTraceBefore);
    const genuinePreparationBefore = queries();
    await terminal('installed-original-genuine-standing-refusal', [
        ...reprepareStart, ...reprepareEnter,
        { wait: 'Confirm original integration preparation', send: 'Prepare this original integration\r' },
        { wait: 'Trusted Git executable for this preparation', send: git + '\r' },
        { wait: '/error · Original integration ' + firstOperation.id, queries: genuinePreparationBefore, send: '\x07e' },
        { wait: 'Error recovery · choose a next step', queries: genuinePreparationBefore, send: 'Error details · inspect\r' },
        { wait: 'Error details · inspection only', queries: genuinePreparationBefore, send: '\x1b' },
        { wait: 'Error recovery · choose a next step', queries: genuinePreparationBefore, send: '\x1b' },
        { wait: firstIdle, queries: genuinePreparationBefore, send: '\x15/quit\x1b[27u\x1b[13u' }
    ], firstOptions);
    assert.equal(await fs.readFile(processTrace, 'utf8'), preparationTraceBefore);
    assert.ok((await fs.readFile(path.join(root, 'installed-original-genuine-standing-refusal.json.terminal'), 'utf8')).includes('standing unavailable'));
    const preparationCheckpoint = path.join(root, 'exact-original-preparation-checkpoint.json');
    await fs.writeFile(preparationCheckpoint, JSON.stringify({ ...preparedFirst, operationId: firstOperation.id }), { mode: 0o600 });
    await terminal('installed-original-native-repreparation', [
        ...reprepareStart, ...reprepareEnter,
        { wait: 'Confirm original integration preparation', send: 'Prepare this original integration\r' },
        { wait: 'Trusted Git executable for this preparation', send: git + '\r' },
        {
            wait: 'Original integration preparation retained',
            queries: [
                { sql: 'SELECT phase FROM effect_operations WHERE id=?', params: [firstOperation.id], rows: [['RESERVED']] },
                {
                    sql: "SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",
                    params: [preparedFirst.workId],
                    rows: [[reprepareBefore.execution.consumed + 1, 0]]
                },
                { sql: "SELECT COUNT(*) FROM effect_operations WHERE grant_id=?", params: [firstOperation.grant_id], rows: [[1]] }
            ],
            send: '\x1b'
        },
        ...reprepareFinish
    ], { ...firstOptions, preparationCheckpoint });
    const reprepared = read(db => {
        const row = db.prepare('SELECT * FROM effect_operations WHERE id=?').get(firstOperation.id), data = JSON.parse(row.data);
        assert.equal(row.phase, 'RESERVED');
        for (const field of ['id', 'work', 'target', 'grant_id']) assert.equal(row[field], reprepareBefore.operation[field]);
        for (const field of ['clientRoot', 'clientInitialized', 'evidence', 'expectedBase', 'headCommit', 'integrationCommit', 'tree']) assert.deepEqual(data[field], firstData[field]);
        assert.equal(Object.hasOwn(data, 'dispatchRun'), false);
        assert.deepEqual(db.prepare('SELECT * FROM works WHERE id=?').get(preparedFirst.workId), reprepareBefore.work);
        assert.deepEqual(db.prepare('SELECT * FROM sources WHERE id=?').get(reprepareBefore.work.source), reprepareBefore.source);
        assert.deepEqual(db.prepare('SELECT * FROM effect_delegations WHERE id=?').get(row.grant_id), reprepareBefore.grant);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_operations WHERE grant_id=?').get(row.grant_id).n, 1);
        const execution = db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='execution'").get(preparedFirst.workId);
        assert.equal(execution.consumed, reprepareBefore.execution.consumed + 1);
        assert.equal(execution.reserved, 0);
        assert.equal(execution.lim, reprepareBefore.execution.lim);
        assert.deepEqual(db.prepare("SELECT * FROM budgets WHERE lineage=? AND kind='resolution'").get(preparedFirst.workId), reprepareBefore.resolution);
        const runs = db.prepare('SELECT * FROM runs WHERE work=? ORDER BY rowid').all(preparedFirst.workId);
        assert.deepEqual(runs.slice(0, reprepareBefore.runs.length), reprepareBefore.runs);
        assert.equal(runs.length, reprepareBefore.runs.length + 1);
        const run = runs.at(-1);
        assert.equal(run.phase, 'SETTLED');
        assert.equal(run.reservation, 'consumed');
        assert.equal(JSON.parse(run.data).cleanup, 'removed');
        assert.equal(JSON.parse(run.data).clientRoot, firstData.clientRoot);
        for (const kind of ['projection', 'integration']) assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind=?').get(firstOperation.id, kind).n, 2);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind='send'").get(firstOperation.id).n, 0);
        return row;
    });
    assert.deepEqual(await fs.readFile(ownerFile), ownerBytes);
    const ownerAfter = await fs.stat(firstData.clientRoot), markerAfter = await fs.stat(ownerFile);
    assert.equal(ownerAfter.dev, ownerIdentity.dev);
    assert.equal(ownerAfter.ino, ownerIdentity.ino);
    assert.equal(markerAfter.dev, markerIdentity.dev);
    assert.equal(markerAfter.ino, markerIdentity.ino);
    assert.equal(
        await native([
            '--git-dir=' + path.join(firstData.clientRoot, 'client.git'), 'show',
            JSON.parse(reprepared.data).integrationCommit + ':file.txt'
        ], 'installed-reprepared-native-authored-tree'),
        authoredText
    );
    const reprepareReopen = queries(), reprepareReopenTrace = await fs.readFile(processTrace, 'utf8');
    await terminal('installed-original-preparation-pure-reopen', [
        ...reprepareStart,
        { wait: 'Retained integrations · recorded facts', send: firstOperation.id + '\r' },
        { wait: 'Original integration · ' + firstOperation.id, send: 'Inspect original integration facts\r' },
        { wait: 'Original integration · phase, transport and containment', queries: reprepareReopen, send: '\x1b' },
        ...reprepareFinish
    ], { ...firstOptions, pure: true });
    assert.equal(await fs.readFile(processTrace, 'utf8'), reprepareReopenTrace);
    read(db => {
        for (const [table, rows] of previousDomain) assert.deepEqual(
            db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all().slice(0, rows.length),
            rows,
            'Earlier installed cohorts survive retained preparation ' + table
        );
    });
    assert.deepEqual(await fileSnapshot(preparationReceiver), firstReceiverBytes);
    assert.deepEqual(await fileSnapshot(receiver), receiverBefore);
    for (const [index, op] of seed.operations.entries()) assert.deepEqual(await fileSnapshot(op.clientRoot), clientsBefore[index]);
    assert.deepEqual(await fileSnapshot(newReceiver), newReceiverBefore);
    for (const [index, op] of sendOperations.entries()) {
        assert.deepEqual(await fileSnapshot(op.receiver), previousSendBytes[index].receiver);
        assert.deepEqual(await fileSnapshot(op.clientRoot), previousSendBytes[index].client);
    }
    // Public same-work revival is real; its model-drive boundary is controlled.
    // New authority and current successful procedures remain separate decisions.
    const recoveryLaunches = await launchCount(),
        recoveryWorkers = await fs.readFile(workerTrace, 'utf8'),
        recoveryBefore = read(db => ({
            operation: db.prepare('SELECT * FROM effect_operations WHERE id=?').get(firstOperation.id),
            grant: db.prepare('SELECT * FROM effect_delegations WHERE id=?').get(firstOperation.grant_id),
            sources: db.prepare('SELECT * FROM sources ORDER BY rowid').all(),
            receipts: db.prepare('SELECT * FROM effect_receipts ORDER BY rowid').all(),
            runs: db.prepare('SELECT * FROM runs ORDER BY rowid').all(),
            budgets: db.prepare('SELECT * FROM budgets ORDER BY rowid').all()
        }));
    const revived = JSON.parse(await driver(`
import assert from 'node:assert/strict';import {openController} from ${JSON.stringify(url('dist/controller/index.js'))};const c=await openController({installationHome:${JSON.stringify(home)}});try{const workId=${JSON.stringify(preparedFirst.workId)},conversationId=${JSON.stringify(firstPreparation.conversationId)},before=c.store.one('SELECT * FROM works WHERE id=?',workId);c.installApplicationModelResolver({resolveRole(){throw Error('Installed recovery must not resolve a model');},resolveConversation(){throw Error('Installed recovery must not dispatch chat');}},{resumeAuthorized:false});await c.cancelWork({workId});const cancelled=c.inspectWork(workId);assert.equal(cancelled.state,'CANCELLED');const runtime=c.options.runtimeProfile,drive=c.changes.drive;c.options.runtimeProfile={dockerBinary:'/not-launched',dockerContext:'not-launched',image:'sha256:'+'0'.repeat(64)};let drives=0;c.changes.drive=async()=>{drives++;return c.inspectChange(workId);};const view=c.inspectConversation(conversationId),choice=c.getConversationModelChoice(conversationId);try{await c.resumeConversationChange({conversationId,expectedGeneration:view.generation,expectedModelRevision:choice.revision,workId,expectedEpoch:cancelled.epoch,resumeCancelled:true,maximumSteps:1});}finally{c.changes.drive=drive;c.options.runtimeProfile=runtime;}assert.equal(drives,1);const work=c.store.one('SELECT * FROM works WHERE id=?',workId),grant=c.store.one('SELECT * FROM effect_delegations WHERE id=?',${JSON.stringify(firstOperation.grant_id)});assert.equal(work.state,'ACTIVE');assert.equal(work.epoch,before.epoch+2);assert.equal(work.generation,before.generation+1);assert.equal(work.source,before.source);assert.equal(JSON.parse(grant.data).rootEpoch<work.epoch,true);console.log(JSON.stringify({work,grant,drives}));}finally{await c.close();}
`, 'installed-original-cancel-and-public-revival'));
    assert.equal(await launchCount(), recoveryLaunches);
    assert.equal(await fs.readFile(workerTrace, 'utf8'), recoveryWorkers);
    assert.deepEqual(revived.grant, { ...recoveryBefore.grant });
    for (const field of ['source', 'lineage', 'project']) assert.equal(revived.work[field], reprepareBefore.work[field]);
    assert.deepEqual(JSON.parse(revived.work.data).applicationModelBaseline, preparedFirst.baseline);
    const revivedSources = read(db => db.prepare('SELECT * FROM sources ORDER BY rowid').all());
    assert.deepEqual(revivedSources.slice(0, recoveryBefore.sources.length), recoveryBefore.sources);
    assert.equal(revivedSources.length, recoveryBefore.sources.length + 1);
    const cancellation = revivedSources.at(-1), cancellationOrigin = JSON.parse(cancellation.origin);
    assert.equal(cancellation.conversation, null);
    assert.equal(cancellationOrigin.kind, 'owner-task-cancel');
    assert.equal(cancellationOrigin.uid, process.getuid());
    assert.match(cancellationOrigin.event, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    assert.equal(cancellation.raw, 'Owner cancelled retained work');
    const recoveryWork = preparedFirst.workId,
        recoveryGrant = recoveryBefore.grant,
        recoveryOriginal = read(db => db.prepare('SELECT * FROM effect_operations WHERE id=?').get(firstOperation.id)),
        recoveryData = JSON.parse(recoveryOriginal.data),
        recoveryEvidence = { ...preparedFirst.evidence, epoch: revived.work.epoch, generation: revived.work.generation },
        recoveryOptions = { ...firstOptions },
        recoveryStart = [
            ...firstStart,
            { wait: 'Original integration target · actions', send: 'Delegate ordinary integration to owner work\r' }
        ],
        renewEnter = [
            { wait: 'Integration delegation · select original owner work', send: recoveryWork + '\r' },
            { wait: 'Original integration delegation held', send: '\x1b' },
            { wait: 'Original grant is stale', send: 'Review renewal of this original grant\r' },
            {
                wait: 'Owner reason to renew the same integration grant',
                send: 'Explicit installed owner renewal without usage reset\r'
            },
            { wait: 'Review exact original grant renewal', send: '\r' }
        ],
        recoveryFinish = [{ wait: 'Integration delegation · select original owner work', send: 'Back\r' }, ...firstFinish],
        renewalFrozen = queries();
    await terminal('installed-owner-renewal-reason-cancel', [
        ...recoveryStart, ...renewEnter.slice(0, 3),
        { wait: 'Owner reason to renew the same integration grant', queries: renewalFrozen, send: '\x1b' },
        ...recoveryFinish
    ], { ...recoveryOptions, pure: true });
    assert.equal(await launchCount(), recoveryLaunches);
    await terminal('installed-owner-renewal-back', [
        ...recoveryStart, ...renewEnter,
        { wait: 'Confirm exact original grant renewal', queries: renewalFrozen, send: 'Back without renewal\r' },
        ...recoveryFinish
    ], { ...recoveryOptions, pure: true });
    assert.equal(await launchCount(), recoveryLaunches);
    await terminal('installed-owner-same-grant-renewal', [
        ...recoveryStart, ...renewEnter,
        { wait: 'Confirm exact original grant renewal', queries: renewalFrozen, send: 'Renew this original grant\r' },
        {
            wait: 'Original integration grant renewed',
            queries: [
                { sql: 'SELECT epoch FROM effect_delegations WHERE id=?', params: [recoveryGrant.id], rows: [[recoveryGrant.epoch + 1]] },
                {
                    sql: 'SELECT * FROM effect_operations WHERE id=?',
                    params: [firstOperation.id],
                    rows: [Object.values(recoveryOriginal)]
                }
            ],
            send: '\x1b'
        },
        ...[{ wait: 'Integration delegation · select original owner work', send: 'Back\r' }, ...firstFinish]
    ], { ...recoveryOptions, pure: true });
    assert.equal(await launchCount(), recoveryLaunches);
    assert.equal(await fs.readFile(workerTrace, 'utf8'), recoveryWorkers);
    const renewed = read(db => {
        const row = db.prepare('SELECT * FROM effect_delegations WHERE id=?').get(recoveryGrant.id),
            sources = db.prepare('SELECT * FROM sources ORDER BY rowid').all(),
            prior = JSON.parse(recoveryGrant.data),
            data = JSON.parse(row.data);
        assert.equal(row.epoch, recoveryGrant.epoch + 1);
        for (const field of ['source', 'scope', 'mode', 'operationLimit', 'projectId']) assert.equal(data[field], prior[field]);
        assert.equal(data.rootEpoch, revived.work.epoch);
        assert.deepEqual(sources.slice(0, revivedSources.length), revivedSources);
        assert.equal(sources.length, revivedSources.length + 1);
        const event = sources.at(-1);
        assert.deepEqual(JSON.parse(event.origin), {
            kind: 'owner-effect-grant-renewal',
            uid: process.getuid(),
            root: recoveryWork,
            grantId: row.id,
            targetId: preparedFirst.targetId
        });
        assert.deepEqual(JSON.parse(event.raw).previous, { ...recoveryGrant });
        assert.equal(JSON.parse(event.raw).used, 1);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_operations WHERE grant_id=?').get(row.id).n, 1);
        assert.deepEqual(db.prepare('SELECT * FROM budgets ORDER BY rowid').all(), recoveryBefore.budgets);
        assert.deepEqual(db.prepare('SELECT * FROM runs ORDER BY rowid').all(), recoveryBefore.runs);
        return row;
    });
    const reauthEnter = [
        { wait: 'Retained integrations · recorded facts', send: firstOperation.id + '\r' },
        { wait: 'Original integration · ' + firstOperation.id, send: 'Review original authority reauthorization\r' },
        {
            wait: 'Owner reason to reauthorize this unsent original',
            send: 'Keep original identity and establish PREPARED only\r'
        },
        { wait: 'Review exact original authority reauthorization', send: '\r' }
    ],
        reauthFrozen = queries();
    await terminal('installed-owner-reauthorization-reason-cancel', [
        ...reprepareStart, ...reauthEnter.slice(0, 2),
        { wait: 'Owner reason to reauthorize this unsent original', queries: reauthFrozen, send: '\x1b' },
        ...reprepareFinish
    ], { ...recoveryOptions, pure: true });
    assert.equal(await launchCount(), recoveryLaunches);
    await terminal('installed-owner-reauthorization-back', [
        ...reprepareStart, ...reauthEnter,
        {
            wait: 'Confirm exact original authority reauthorization',
            queries: reauthFrozen,
            send: 'Back without reauthorization\r'
        },
        ...reprepareFinish
    ], { ...recoveryOptions, pure: true });
    assert.equal(await launchCount(), recoveryLaunches);
    await terminal('installed-owner-genuine-reauthorization-refusal', [
        ...reprepareStart, ...reauthEnter,
        { wait: 'Confirm exact original authority reauthorization', send: 'Reauthorize this unsent original\r' },
        { wait: '/error', queries: reauthFrozen, send: '\x07e' },
        { wait: 'Error recovery · choose a next step', queries: reauthFrozen, send: 'Error details · inspect\r' },
        { wait: 'Error details · inspection only', queries: reauthFrozen, send: '\x1b' },
        { wait: 'Error recovery · choose a next step', queries: reauthFrozen, send: '\x1b' },
        { wait: firstIdle, queries: reauthFrozen, send: '\x15/quit\x1b[27u\x1b[13u' }
    ], { ...recoveryOptions, pure: true });
    assert.equal(await launchCount(), recoveryLaunches);
    assert.ok((await fs.readFile(path.join(root, 'installed-owner-genuine-reauthorization-refusal.json.terminal'), 'utf8')).includes('standing unavailable'));
    const reauthCheckpoint = path.join(root, 'exact-owner-reauthorization-checkpoint.json');
    await fs.writeFile(reauthCheckpoint, JSON.stringify({
        ...preparedFirst,
        operationId: firstOperation.id,
        grantEpoch: renewed.epoch,
        previousGrantEpoch: recoveryGrant.epoch,
        evidence: recoveryEvidence
    }), { mode: 0o600 });
    await terminal('installed-owner-same-original-reauthorization', [
        ...reprepareStart, ...reauthEnter,
        {
            wait: 'Confirm exact original authority reauthorization',
            queries: reauthFrozen,
            send: 'Reauthorize this unsent original\r'
        },
        {
            wait: 'Original integration reauthorized',
            queries: [
                {
                    sql: 'SELECT phase,grant_id FROM effect_operations WHERE id=?',
                    params: [firstOperation.id],
                    rows: [['PREPARED', recoveryGrant.id]]
                },
                {
                    sql: "SELECT COUNT(*) FROM effect_receipts WHERE operation=? AND kind='owner-reauthorization'",
                    params: [firstOperation.id],
                    rows: [[1]]
                }
            ],
            send: '\x1b'
        },
        ...reprepareFinish
    ], { ...recoveryOptions, pure: true, reauthCheckpoint });
    assert.equal(await launchCount(), recoveryLaunches);
    assert.equal(await fs.readFile(workerTrace, 'utf8'), recoveryWorkers);
    read(db => {
        const row = db.prepare('SELECT * FROM effect_operations WHERE id=?').get(firstOperation.id), data = JSON.parse(row.data);
        for (const field of ['id', 'work', 'target', 'grant_id']) assert.equal(row[field], recoveryOriginal[field]);
        assert.equal(row.phase, 'PREPARED');
        assert.deepEqual(data.evidence, recoveryEvidence);
        assert.equal(data.grantEpoch, renewed.epoch);
        assert.equal(data.rootEpoch, revived.work.epoch);
        assert.equal(data.clientRoot, recoveryData.clientRoot);
        assert.equal(data.clientInitialized, true);
        for (const field of [
            'authority', 'headCommit', 'expectedBase', 'integrationCommit', 'tree', 'projectionReceipt',
            'integrationReceipt', 'dispatchRun'
        ]) assert.equal(Object.hasOwn(data, field), false, field);
        const receipts = db.prepare('SELECT * FROM effect_receipts ORDER BY rowid').all();
        assert.deepEqual(receipts.slice(0, recoveryBefore.receipts.length), recoveryBefore.receipts);
        assert.equal(receipts.length, recoveryBefore.receipts.length + 1);
        const event = JSON.parse(receipts.at(-1).data);
        assert.equal(receipts.at(-1).kind, 'owner-reauthorization');
        assert.deepEqual(event.previous, { ...recoveryOriginal, data: recoveryData });
        assert.equal(event.origin.uid, process.getuid());
        assert.deepEqual(db.prepare('SELECT * FROM budgets ORDER BY rowid').all(), recoveryBefore.budgets);
        assert.deepEqual(db.prepare('SELECT * FROM runs ORDER BY rowid').all(), recoveryBefore.runs);
        assert.deepEqual({ ...db.prepare('SELECT * FROM works WHERE id=?').get(recoveryWork) }, revived.work);
    });
    const preparedOnlyRows = queries();
    await driver(`
import assert from 'node:assert/strict';import {openController} from ${JSON.stringify(url('dist/controller/index.js'))};const c=await openController({installationHome:${JSON.stringify(home)}},{managementOnly:true});try{assert.equal(c.inspectEffect(${JSON.stringify(firstOperation.id)}).phase,'PREPARED');assert.throws(()=>c.inspectIntegrationDispatch(${JSON.stringify(firstOperation.id)}),/unsent RESERVED/);}finally{await c.close();}
`, 'installed-reauthorized-original-not-sendable');
    read(db => {
        for (const check of preparedOnlyRows) assert.deepEqual(db.prepare(check.sql).all().map(Object.values), check.rows);
    });
    assert.equal(await launchCount(), recoveryLaunches);
    const recoveredPreparationCheckpoint = path.join(root, 'exact-recovered-native-preparation-checkpoint.json');
    await fs.writeFile(recoveredPreparationCheckpoint, JSON.stringify({ ...preparedFirst, operationId: firstOperation.id, expectedPhase: 'PREPARED', evidence: recoveryEvidence }), { mode: 0o600 });
    const oldRecoveryBudget = recoveryBefore.budgets.find(row => row.lineage === recoveryWork && row.kind === 'execution');
    await terminal('installed-recovered-original-native-preparation', [
        ...reprepareStart, ...reprepareEnter,
        { wait: 'Confirm original integration preparation', send: 'Prepare this original integration\r' },
        { wait: 'Trusted Git executable for this preparation', send: git + '\r' },
        {
            wait: 'Original integration preparation retained',
            queries: [
                { sql: 'SELECT phase FROM effect_operations WHERE id=?', params: [firstOperation.id], rows: [['RESERVED']] },
                {
                    sql: "SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",
                    params: [recoveryWork],
                    rows: [[oldRecoveryBudget.consumed + 1, 0]]
                },
                { sql: 'SELECT COUNT(*) FROM effect_operations WHERE grant_id=?', params: [recoveryGrant.id], rows: [[1]] }
            ],
            send: '\x1b'
        },
        ...reprepareFinish
    ], { ...recoveryOptions, preparationCheckpoint: recoveredPreparationCheckpoint });
    const recovered = read(db => {
        const row = db.prepare('SELECT * FROM effect_operations WHERE id=?').get(firstOperation.id), data = JSON.parse(row.data);
        assert.equal(row.phase, 'RESERVED');
        for (const field of ['id', 'work', 'target', 'grant_id']) assert.equal(row[field], recoveryOriginal[field]);
        assert.deepEqual(data.evidence, recoveryEvidence);
        assert.equal(data.grantEpoch, renewed.epoch);
        assert.equal(data.rootEpoch, revived.work.epoch);
        assert.equal(data.clientRoot, recoveryData.clientRoot);
        assert.equal(data.clientInitialized, true);
        assert.equal(Object.hasOwn(data, 'dispatchRun'), false);
        assert.deepEqual(db.prepare('SELECT * FROM effect_delegations WHERE id=?').get(recoveryGrant.id), renewed);
        assert.deepEqual({ ...db.prepare('SELECT * FROM works WHERE id=?').get(recoveryWork) }, revived.work);
        const budgets = db.prepare('SELECT * FROM budgets ORDER BY rowid').all();
        assert.deepEqual(
            budgets.map(Object.values),
            recoveryBefore.budgets.map(row => Object.values(row.lineage === recoveryWork && row.kind === 'execution' ? { ...row, consumed: row.consumed + 1 } : row))
        );
        const runs = db.prepare('SELECT * FROM runs ORDER BY rowid').all();
        assert.deepEqual(runs.slice(0, recoveryBefore.runs.length), recoveryBefore.runs);
        assert.equal(runs.length, recoveryBefore.runs.length + 1);
        assert.equal(runs.at(-1).phase, 'SETTLED');
        assert.equal(runs.at(-1).reservation, 'consumed');
        assert.equal(JSON.parse(runs.at(-1).data).cleanup, 'removed');
        assert.equal(db.prepare("SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind='send'").get(firstOperation.id).n, 0);
        return data;
    });
    assert.deepEqual(await fs.readFile(ownerFile), ownerBytes);
    for (const [before, after] of [[ownerIdentity, await fs.stat(firstData.clientRoot)], [markerIdentity, await fs.stat(ownerFile)]]) {
        assert.equal(after.dev, before.dev);
        assert.equal(after.ino, before.ino);
    }
    assert.equal(
        await native(['--git-dir=' + path.join(firstData.clientRoot, 'client.git'), 'show', recovered.integrationCommit + ':file.txt'], 'installed-recovered-native-authored-tree'),
        authoredText
    );
    const recoveredReopen = queries(), recoveredTrace = await fs.readFile(processTrace, 'utf8');
    await terminal('installed-recovered-original-pure-reopen', [
        ...reprepareStart,
        { wait: 'Retained integrations · recorded facts', send: firstOperation.id + '\r' },
        { wait: 'Original integration · ' + firstOperation.id, send: 'Inspect original integration facts\r' },
        { wait: 'Original integration · phase, transport and containment', queries: recoveredReopen, send: '\x1b' },
        ...reprepareFinish
    ], { ...recoveryOptions, pure: true });
    assert.equal(await fs.readFile(processTrace, 'utf8'), recoveredTrace);
    read(db => {
        for (const [table, rows] of previousDomain) assert.deepEqual(
            db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all().slice(0, rows.length),
            rows,
            'Earlier installed cohorts survive owner recovery ' + table
        );
    });
    assert.deepEqual(await fileSnapshot(preparationReceiver), firstReceiverBytes);
    assert.deepEqual(await fileSnapshot(receiver), receiverBefore);
    for (const [index, op] of seed.operations.entries()) assert.deepEqual(await fileSnapshot(op.clientRoot), clientsBefore[index]);
    assert.deepEqual(await fileSnapshot(newReceiver), newReceiverBefore);
    for (const [index, op] of sendOperations.entries()) {
        assert.deepEqual(await fileSnapshot(op.receiver), previousSendBytes[index].receiver);
        assert.deepEqual(await fileSnapshot(op.clientRoot), previousSendBytes[index].client);
    }
    const finalWorkers = (await fs.readFile(workerTrace, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(finalWorkers.length, 12);
    assert.ok(finalWorkers.every(file => file === path.join(payload, 'dist/controller/capture-worker.js')));
    read(db => {
        const captures = db.prepare("SELECT data FROM runs WHERE json_extract(data,'$.kind')='governed-change'").all();
        assert.equal(captures.length, 7);
        for (const row of captures) {
            const data = JSON.parse(row.data);
            assert.equal(data.attainedCapture, true);
            assert.equal(data.error, undefined);
            assert.equal(data.manifest.files.find(file => file.path === 'file.txt').sha256, createHash('sha256').update('Original native basis\n').digest('hex'));
        }
    });
    assert.ok((await fs.readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse).every(file => file.startsWith(payload + path.sep)));
    assert.ok((await fs.readFile(trace, 'utf8')).includes(path.join(payload, 'dist/controller/integration-dispatch.js')));
    assert.equal(groups.size, 0);
    await installed.assertCurrent();
    assert.deepEqual(await inventory(payload), installed.payloadBefore, 'Installed program changed during the journey');
    installed.pass();
});
