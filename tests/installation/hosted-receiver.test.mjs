import { inventory, offlineSourceInstallation } from './offline-source-fixture.mjs';
import { sourceTimeoutMs } from './source-timeouts.mjs';
import { installedTerminal } from './installed-terminal.mjs';
import { installedQualification } from './qualification-sidecar.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fixture, policyFixture } from '../controller/hosted-integration-fixture.mjs';

// Builtins/native-service fixtures only. All application state and product
// execution comes from a new installed payload, never checkout controllers.
test('fresh installed hosted receiver registers through reviewed UI and preserves originals through refusal, shutdown and pure reopen', { timeout: sourceTimeoutMs.hostedReceiver }, async t => {
    let native, rest;
    const installed = await offlineSourceInstallation(t, 'hosted-receiver', {
        beforeCleanup: async () => { try { await rest?.close(); } finally { await native?.close(); } },
    });
    const { root, home, env: base, command, payload, source, groups, run, payloadBefore, assertCurrent, pass } = installed;
    const project = path.join(root, 'project'), credential = path.join(root, 'credential.json');
    await fs.mkdir(project, { mode: 0o700 });
    await fs.writeFile(path.join(project, 'file.txt'), 'Original source 한국어\n');
    native = await fixture({ fixtureRoot: root });
    const response = { repoPatch: {} }, git = await fs.realpath(process.env.GITJIG_TEST_GIT_BINARY ?? '/opt/homebrew/bin/git');
    rest = await policyFixture(native, response);
    const firstRef = 'refs/heads/main', nextRef = 'refs/heads/release/next';
    const tree = (await native.command(['rev-parse', native.B + '^{tree}'])).toString().trim();
    const nextBasis = (await native.command(['commit-tree', tree, '-p', native.B], Buffer.from('Follow-up basis\n'))).toString().trim();
    await native.command(['update-ref', nextRef, nextBasis]);
    await fs.writeFile(credential, JSON.stringify({ token: native.token }), { mode: 0o600 });
    const hook = path.join(root, 'installed-only.mjs'),
        trace = path.join(root, 'resolved.jsonl'),
        launches = path.join(root, 'launchers.jsonl');
    await fs.writeFile(hook, `
import fs from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import http from 'node:http';import https from 'node:https';import net from 'node:net';import wt from 'node:worker_threads';import {registerHooks,syncBuiltinESMExports} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';
const payload=fs.realpathSync(process.env.GITJIG_INSTALLED_PAYLOAD),mode=process.env.GITJIG_INSTALLED_MODE,origin=new URL(process.env.GITJIG_OWNED_REST);let forbidden=0;const deny=()=>{forbidden++;throw Error('Installed receiver forbids source fallback, model, Worker or unowned native/network activity');};globalThis.fetch=deny;wt.Worker=class{constructor(){deny();}};
const spawn=cp.spawn;for(const key of ['spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[key]=deny;
cp.spawn=(binary,args,...rest)=>{if(mode!=='native'||binary!==process.execPath||args[0]!==path.join(payload,'dist/effects/git-process-child.js'))return deny();fs.appendFileSync(process.env.GITJIG_INSTALLED_LAUNCHES,JSON.stringify(args[0])+'\\n',{mode:0o600});return spawn(binary,args,...rest);};
const connect=net.Socket.prototype.connect;net.Socket.prototype.connect=function(...args){const value=Array.isArray(args[0])?args[0][0]:args[0],options=typeof value==='object'?value:{port:value,host:args[1]};if(mode!=='native'||options?.host!==origin.hostname||String(options.port)!==origin.port)return deny();return Reflect.apply(connect,this,args);};
const request=http.request;http.request=(url,options,...args)=>{if(mode!=='native'||!(url instanceof URL)||url.origin!==origin.origin||options?.method!=='GET')return deny();return request(url,options,...args);};
https.request=(url,options,...args)=>{if(mode!=='native'||!(url instanceof URL)||url.origin!=='https://api.github.com'||options?.method!=='GET')return deny();return request(new URL(url.pathname+url.search,origin),options,...args);};
syncBuiltinESMExports();
const {configureOwnedNormalHostedIntegrationFixture}=await import(${JSON.stringify(installedQualification(payload, root, path.join(source, '.qualification')).url('controller-testing.js'))});
registerHooks({resolve(specifier,context,next){const result=next(specifier,context);if(result.url.startsWith('file:')){const file=fs.realpathSync(fileURLToPath(result.url));if(!file.startsWith(payload+path.sep))return deny();fs.appendFileSync(process.env.GITJIG_INSTALLED_TRACE,JSON.stringify(file)+'\\n',{mode:0o600});}return result;}});
const {Controller}=await import(pathToFileURL(path.join(payload,'dist/controller/controller.js')).href);
Controller.prototype.configureHostedIntegrationCredential=function(options){if(mode!=='native')return deny();return configureOwnedNormalHostedIntegrationFixture(this,{...options,origin:origin.origin,https:JSON.parse(process.env.GITJIG_OWNED_HTTPS)});};
const install=Controller.prototype.installApplicationModelResolver;Controller.prototype.installApplicationModelResolver=function(resolver,options){return install.call(this,{resolveRole:deny,resolveConversation:deny,...resolver.resolveBaseline?{resolveBaseline:deny}:{}},options);};
process.on('exit',()=>{if(forbidden)process.exitCode=1;});
`, { mode: 0o600 });
    const env = {
        ...base,
        NODE_OPTIONS: '--import=' + pathToFileURL(hook).href,
        GITJIG_INSTALLED_PAYLOAD: payload,
        GITJIG_INSTALLED_TRACE: trace,
        GITJIG_INSTALLED_LAUNCHES: launches,
        GITJIG_INSTALLED_MODE: 'native',
        GITJIG_OWNED_REST: rest.origin,
        GITJIG_OWNED_HTTPS: JSON.stringify({ origin: native.origin, caFile: native.ca, execPath: native.execPath })
    },
        pure = { ...env, GITJIG_INSTALLED_MODE: 'pure' };
    let serial = 0;
    const cli = async (args, { expected = 0, pureRead = false } = {}) => JSON.parse(await run(command, args, 'cli-' + serial++, { environment: pureRead ? pure : env, expected }));
    await cli(['project', 'register', '--id', 'P', '--root', project]);
    const read = callback => {
        const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
        try { return callback(db); } finally { db.close(); }
    },
        tables = [
            'effect_targets', 'sources', 'works', 'budgets', 'runs', 'effect_delegations',
            'effect_operations', 'effect_receipts', 'authority_observations', 'tracked_resources',
            'summary_revisions'
        ],
        modelSql = "SELECT conversation,json_extract(data,'$.modelChoice') AS model FROM conversation_state ORDER BY conversation",
        queries = () => read(db => [
            ...tables.map(table => ({
                sql: 'SELECT * FROM ' + table + ' ORDER BY rowid',
                rows: db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all().map(Object.values)
            })),
            { sql: modelSql, rows: db.prepare(modelSql).all().map(Object.values) }
        ]),
        launchCount = async () => {
            try { return (await fs.readFile(launches, 'utf8')).trim().split('\n').length; } catch (error) {
                if (error.code === 'ENOENT') return 0;
                throw error;
            }
        },
        files = async directory => {
            const rows = [];
            async function visit(relative) {
                for (const entry of (await fs.readdir(path.join(directory, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
                    const rel = path.join(relative, entry.name);
                    if (entry.isDirectory()) await visit(rel); else rows.push([rel, createHash('sha256').update(await fs.readFile(path.join(directory, rel))).digest('hex')]);
                }
            }
            await visit('');
            return rows;
        };
    const receiverBefore = await files(native.receiver);
    const projectBefore = await files(project);
    const terminal = async (label, steps, { pureRead = false } = {}) => {
        const text = await installedTerminal(installed, label, steps, { env: pureRead ? pure : env });
        assert.equal(text.includes(native.token), false);
        return text;
    };
    const detailsTitle = 'More settings and details · current and saved configuration';
    const openRepository = [
        { wait: 'Model: not selected', send: '\x15KEEP 한국어\x07t' },
        { wait: 'Setup and next actions', send: 'More settings\r' },
        { wait: detailsTitle, send: 'Repository management\r' },
    ];
    const returnToRequest = [
        { wait: 'Repository management · owner actions', send: 'Close\r' },
        { wait: detailsTitle, send: 'Return to request\r' },
        { wait: 'KEEP 한국어', assertDraft: 'KEEP 한국어', send: '\x15/quit\x1b[27u\r' },
    ];
    await terminal('installed-repository-identity', [
        ...openRepository,
        { wait: 'Repository management · owner actions', send: 'Register repository\r' },
        { wait: 'Repository provider', send: 'github\r' }, { wait: 'Repository owner', send: 'owner\r' },
        { wait: 'Repository name', send: 'repo\r' },
        { wait: 'Private repository credential JSON file', send: credential + '\r' }, ...returnToRequest
    ]);
    // Before the first settings write even the configuration directory may be
    // absent. Preserve that distinction from an existing empty directory.
    const settingsFiles = async () => {
        const directory = path.join(home, 'config');
        try { assert.ok((await fs.lstat(directory)).isDirectory()); }
        catch (error) {
            if (error.code === 'ENOENT') return null;
            throw error;
        }
        return files(directory);
    };
    const settingsBefore = await settingsFiles(),
        original = queries(),
        conversation = read(db => db.prepare('SELECT id,project FROM conversations').get()),
        scopeBefore = read(db => db.prepare('SELECT id,project FROM conversations ORDER BY rowid').all());
    assert.equal(conversation.project, null);
    assert.equal(original[0].rows.length, 1);
    assert.equal(await launchCount(), 0);
    const start = [...openRepository, { wait: 'Repository management · owner actions', send: 'Integration targets\r' }],
        fields = (ref, basis) => [
            { wait: 'Integration targets · retained observations', send: 'Register GitHub branch receiver\r' },
            { wait: 'GitHub branch receiver · staged fields', send: 'Project\r' },
            { wait: 'Registered source project', send: 'P ·\r' },
            { wait: 'GitHub branch receiver · staged fields', send: 'Repository\r' },
            { wait: 'Registered repository identity', send: 'github · owner/repo\r' },
            { wait: 'GitHub branch receiver · staged fields', send: 'Pinned basis commit\r' },
            { wait: 'Exact pinned basis object ID', send: basis + '\r' },
            { wait: 'GitHub branch receiver · staged fields', send: 'Publication paths\r' },
            { wait: 'Publication inventory · staged', send: 'Add literal path\r' },
            { wait: 'Literal relative path', send: 'file.txt\r' },
            { wait: 'Publication inventory · staged', send: 'Done\r' },
            { wait: 'GitHub branch receiver · staged fields', send: 'Authorized delta paths\r' },
            { wait: 'Authorized agent delta · staged', send: 'Add literal path\r' },
            { wait: 'Literal relative path', send: 'file.txt\r' },
            { wait: 'Authorized agent delta · staged', send: 'Done\r' },
            { wait: 'GitHub branch receiver · staged fields', send: 'Branch ref\r' },
            { wait: 'Existing receiver branch · full refs/heads/ path', send: ref + '\r' },
            { wait: 'GitHub branch receiver · staged fields', send: 'Review registration\r' },
            { wait: 'Review exact GitHub integration target', send: '\r' }
        ],
        finish = [{ wait: 'Integration targets · retained observations', send: 'Back\r' }, ...returnToRequest],
        accept = [
            { wait: 'Confirm GitHub integration target registration', send: 'Register this observed GitHub receiver\r' },
            { wait: 'Trusted Git executable for hosted target registration', send: git + '\r' },
            { wait: 'Private repository credential JSON file', send: credential + '\r' }
        ];
    const firstFields = fields(firstRef, native.B);
    const restBefore = rest.requests.length;
    await terminal('installed-pure-cancellation', [
        ...start, ...firstFields,
        { wait: 'Confirm GitHub integration target registration', queries: original, send: 'Back without registering\r' },
        { wait: 'GitHub branch receiver · staged fields', send: 'Review registration\r' },
        { wait: 'Review exact GitHub integration target', send: '\r' },
        { wait: 'Confirm GitHub integration target registration', send: 'Register this observed GitHub receiver\r' },
        { wait: 'Trusted Git executable for hosted target registration', queries: original, send: '\x1b' },
        { wait: 'GitHub branch receiver · staged fields', send: 'Review registration\r' },
        { wait: 'Review exact GitHub integration target', send: '\r' },
        { wait: 'Confirm GitHub integration target registration', send: 'Register this observed GitHub receiver\r' },
        { wait: 'Trusted Git executable for hosted target registration', send: git + '\r' },
        { wait: 'Private repository credential JSON file', queries: original, send: '\x1b' },
        { wait: 'GitHub branch receiver · staged fields', send: 'Back without registration\r' },
        ...finish
    ], { pureRead: true });
    assert.equal(rest.requests.length, restBefore);
    assert.equal(native.requests.length, 0);
    assert.equal(await launchCount(), 0);
    assert.deepEqual(queries(), original);
    response.repoPatch = { id: 99 };
    const refusal = await terminal('installed-replaced-repository', [
        ...start, ...firstFields, ...accept,
        {
            wait: '/error · Exact native public repository or registered GitHub account identity differs',
            queries: original,
            send: '\x07e'
        },
        { wait: 'Error details', queries: original, send: '\x1b' },
        { wait: 'INPUT · Conversation idle', send: '\x15/quit\x1b[27u\r' }
    ]);
    assert.match(refusal, /identity differs/);
    const refusalIndex = refusal.indexOf('/error · Exact native public repository or registered GitHub account identity differs');
    assert.ok(refusalIndex >= 0);
    assert.equal(refusal.slice(refusalIndex).includes('Verifying GitHub receiver'), false);
    assert.equal(refusal.slice(refusalIndex).includes('Observing GitHub receiver'), false);
    assert.deepEqual(queries(), original);
    assert.equal(native.requests.length, 0);
    response.repoPatch = {};
    const quoted = value => "'" + value.replaceAll("'", "'\\''") + "'",
        held = path.join(root, 'held-installed-git'),
        marker = held + '.entered',
        pids = held + '.pids';
    await fs.writeFile(held, '#!/bin/sh\nfor arg do\n if [ "$arg" = --version ]; then\n  ' + quoted(process.execPath) + ' -e ' + quoted('setInterval(()=>{},1000)') + ' &\n  child=$!\n  printf "%s %s\\n" "$$" "$child" > ' + quoted(pids) + '\n  printf entered > ' + quoted(marker) + '\n  wait\n  exit $?\n fi\ndone\nexec ' + quoted(git) + ' "$@"\n', { mode: 0o700 });
    const restHeld = rest.requests.length;
    await terminal('installed-held-initialization', [
        ...start, ...firstFields,
        { wait: 'Confirm GitHub integration target registration', send: 'Register this observed GitHub receiver\r' },
        { wait: 'Trusted Git executable for hosted target registration', send: held + '\r' },
        { wait: 'Private repository credential JSON file', send: credential + '\r' },
        {
            wait: 'Working · Verifying GitHub receiver · "' + firstRef + '"',
            waitFiles: [{ path: marker, value: 'entered' }],
            assertDraft: 'KEEP 한국어',
            expectedSelected: conversation.id,
            send: '\x04'
        }
    ]);
    const ids = /^([1-9][0-9]*) ([1-9][0-9]*)\n$/.exec(await fs.readFile(pids, 'utf8'));
    assert.ok(ids);
    for (const pid of ids.slice(1)) assert.throws(() => process.kill(Number(pid), 0), error => error.code === 'ESRCH');
    assert.throws(() => process.kill(-Number(ids[1]), 0), error => error.code === 'ESRCH');
    assert.equal(rest.requests.length, restHeld);
    assert.deepEqual(queries(), original);
    await terminal('installed-native-registration', [
        ...start, ...firstFields, ...accept,
        {
            wait: 'GitHub integration target registered',
            queries: [
                { sql: "SELECT COUNT(*) FROM effect_targets WHERE json_extract(data,'$.kind')='github-existing-ref'", rows: [[1]] },
                {
                    sql: "SELECT COUNT(*) FROM sources WHERE json_extract(origin,'$.kind')='native-hosted-target-registration'",
                    rows: [[1]]
                }
            ],
            send: '\x1b'
        },
        ...finish
    ]);
    const first = queries(),
        target = (await cli(['effect', 'targets'], { pureRead: true })).targets.find(row => row.family === 'github-existing-ref');
    assert.ok(target);
    assert.equal(target.projectId, 'P');
    assert.equal(target.ref, firstRef);
    assert.deepEqual(target.configuration.repository, { owner: 'owner', repository: 'repo', repositoryId: 9, repositoryNodeId: 'R9', visibility: 'public' });
    assert.equal(target.configuration.expectedUserId, 7);
    assert.equal(target.configuration.basisCommit, native.B);
    assert.deepEqual(target.configuration.publicationInventory, ['file.txt']);
    assert.deepEqual(target.configuration.authorizedDeltaPaths, ['file.txt']);
    assert.equal(first[0].rows.length, original[0].rows.length + 1);
    assert.deepEqual(first[0].rows.slice(0, original[0].rows.length), original[0].rows);
    assert.equal(first[1].rows.length, original[1].rows.length + 1);
    assert.deepEqual(first[1].rows.slice(0, original[1].rows.length), original[1].rows);
    read(db => {
        const row = db.prepare("SELECT raw FROM sources WHERE json_extract(origin,'$.kind')='native-hosted-target-registration'").get(),
            observed = JSON.parse(row.raw);
        assert.equal(observed.targetId, target.targetId);
        assert.equal(observed.identity.scope, 'read-only-identity-not-write-standing');
        assert.equal(observed.identity.userId, 7);
        assert.equal(observed.identity.repositoryId, 9);
        assert.equal(observed.identity.repositoryNodeId, 'R9');
        assert.equal(observed.identity.ref, 'refs/heads/main');
        assert.equal(observed.identity.commit, native.B);
    });
    for (const query of original.filter(row => !['effect_targets', 'sources'].some(table => row.sql.startsWith('SELECT * FROM ' + table + ' ')))) assert.deepEqual(first.find(row => row.sql === query.sql), query);
    const beforeRepeatLaunches = await launchCount();
    await terminal('installed-exact-reobservation', [
        ...start, ...firstFields, ...accept,
        {
            wait: 'GitHub integration target registered',
            queries: [
                {
                    sql: "SELECT id FROM effect_targets WHERE json_extract(data,'$.kind')='github-existing-ref'",
                    rows: [[target.targetId]]
                },
                {
                    sql: "SELECT COUNT(*) FROM sources WHERE json_extract(origin,'$.kind')='native-hosted-target-observation'",
                    rows: [[1]]
                }
            ],
            send: '\x1b'
        },
        ...finish
    ]);
    assert.equal(await launchCount(), beforeRepeatLaunches);
    const reobserved = queries();
    assert.deepEqual(reobserved[0], first[0]);
    assert.equal(reobserved[1].rows.length, first[1].rows.length + 1);
    for (const row of reobserved.slice(2)) assert.deepEqual(row, first.find(query => query.sql === row.sql));
    response.ref = nextRef;
    const nextReadStart = rest.requests.length;
    await terminal('installed-next-branch-registration', [
        ...start, ...fields(nextRef, nextBasis), ...accept,
        {
            wait: 'GitHub integration target registered',
            queries: [{
                sql: "SELECT json_extract(data,'$.target.ref'),json_extract(data,'$.basisCommit') FROM effect_targets WHERE json_extract(data,'$.kind')='github-existing-ref' ORDER BY rowid",
                rows: [[firstRef, native.B], [nextRef, nextBasis]]
            }],
            send: '\x1b'
        },
        ...finish,
    ]);
    assert.ok(rest.requests.slice(nextReadStart).some(row => row.path === '/repos/owner/repo/git/ref/heads/release%2Fnext'));
    const retained = queries(), afterRegistrationLaunches = await launchCount();
    assert.deepEqual(retained[0].rows.slice(0, -1), reobserved[0].rows);
    assert.deepEqual(retained[1].rows.slice(0, -1), reobserved[1].rows);
    assert.deepEqual(retained.slice(2), reobserved.slice(2));
    assert.deepEqual(await cli(['effect', 'target-inspect', '--target', target.targetId], { pureRead: true }), target);
    assert.deepEqual(await settingsFiles(), settingsBefore);
    await assert.rejects(fs.access(path.join(home, 'config/startup.json')), { code: 'ENOENT' });
    await fs.mkdir(path.join(home, 'config'), { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(home, 'config/startup.json'), '{PRIVATE_INVALID_SETUP', { mode: 0o600 });
    const restReopen = rest.requests.length, nativeReopen = native.requests.length;
    assert.equal((await cli(['effect', 'target-inspect', '--target', target.targetId], { pureRead: true })).targetId, target.targetId);
    assert.deepEqual(queries(), retained);
    await cli(['setup', 'clear'], { pureRead: true });
    await terminal('installed-pure-reopen', [
        ...start,
        { wait: 'Integration targets · retained observations', send: firstRef + '\r' },
        { wait: 'Original integration target · actions', send: 'Inspect observed identity\r' },
        { wait: 'Original integration target · observed identity', queries: retained, send: '\x1b' },
        ...finish
    ], { pureRead: true });
    assert.equal(rest.requests.length, restReopen);
    assert.equal(native.requests.length, nativeReopen);
    assert.equal(await launchCount(), afterRegistrationLaunches);
    assert.deepEqual(queries(), retained);
    assert.deepEqual(read(db => db.prepare('SELECT id,project FROM conversations ORDER BY rowid').all()), scopeBefore);
    assert.deepEqual(await files(native.receiver), receiverBefore);
    assert.deepEqual(await files(project), projectBefore);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(home, 'config/startup.json'), 'utf8')), { version: 1 });
    assert.deepEqual((await files(path.join(home, 'config'))).filter(([file]) => file !== 'startup.json'), settingsBefore ?? []);
    const resolved = (await fs.readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.ok(resolved.every(file => file.startsWith(payload + path.sep)));
    for (const file of [
        'dist/ui/integration-hosted-target-form.js', 'dist/controller/effects.js',
        'dist/controller/hostedintegration.js', 'dist/effects/native-git.js'
    ]) assert.ok(resolved.includes(path.join(payload, file)), file + ' actually imported');
    assert.ok((await fs.readFile(launches, 'utf8')).trim().split('\n').map(JSON.parse).every(file => file === path.join(payload, 'dist/effects/git-process-child.js')));
    assert.ok(rest.requests.every(row => row.method === 'GET' && row.authorized));
    assert.ok(native.requests.length > 0 && native.requests.every(row => row.authorized && !row.path.includes('git-receive-pack')));
    async function noSecret(directory) {
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
            const file = path.join(directory, entry.name);
            if (entry.isDirectory()) await noSecret(file); else if (entry.isFile()) assert.equal((await fs.readFile(file)).includes(Buffer.from(native.token)), false, 'No retained credential in ' + file);
        }
    }
    await noSecret(home);
    assert.equal(groups.size, 0);
    await assertCurrent();
    assert.deepEqual(await inventory(payload), payloadBefore);
    pass();
});
