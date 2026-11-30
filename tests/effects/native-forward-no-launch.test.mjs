import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {openNativeGit, createOwnedHttpsGitFixture} from '../../dist/effects/index.js';
import {fixture as hostedReceiver} from '../controller/hosted-integration-fixture.mjs';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {createForwardNoLaunchFault} from '../helpers/forward-no-launch-fault.mjs';

const execute = promisify(execFile);
const here = fileURLToPath(import.meta.url);
const supervisor = fileURLToPath(new URL('../../dist/effects/git-process-child.js', import.meta.url));
const supervisorMonitorKey = 'gitjig-test-native-forward-supervisors';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const gitEnv = root => ({HOME: root, PATH: '/usr/bin:/bin', LANG: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Owned fixture', GIT_AUTHOR_EMAIL: 'owned@example.invalid',
    GIT_COMMITTER_NAME: 'Owned fixture', GIT_COMMITTER_EMAIL: 'owned@example.invalid'});
const gitCommand = async (git, root, repo, args) => (await execute(git, ['--git-dir=' + repo, ...args], {env: gitEnv(root), timeout: 4000})).stdout.trim();

async function worker(configFile) {
    const cfg = JSON.parse(await fs.readFile(configFile, 'utf8'));
    const stat = await fs.lstat(cfg.binary);
    const profile = {gitBinary: cfg.binary, ownedClientRoot: cfg.clientRoot, commandTimeoutMs: cfg.keepSupervisorAlive ? 1000 : 4000,
        expectedBinary: {device: String(stat.dev), inode: String(stat.ino), ownerUid: stat.uid, mode: stat.mode,
            nlink: stat.nlink, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs}};
    const client = cfg.https ? await createOwnedHttpsGitFixture(profile, cfg.https) : await openNativeGit(profile);
    let result, cleanup = 'confirmed', callsBeforeSend, launcherAliveAtResult;
    try {
        const signal = new AbortController().signal;
        const target = cfg.https ? cfg.target : await client.registerLocalTarget({targetId: 'owned-receiver', path: cfg.receiver, ref: 'refs/heads/main'}, signal);
        if (cfg.https) await client.fetchHttpsBasis(target, cfg.basis, signal);
        else await client.fetchLocalBasis(target, cfg.basis, signal);
        const repo = path.join(cfg.clientRoot, 'client.git'), operationId = 'owned-forward';
        const tree = await gitCommand(cfg.git, cfg.root, repo, ['rev-parse', cfg.basis + '^{tree}']);
        const integrationCommit = await gitCommand(cfg.git, cfg.root, repo,
            ['commit-tree', tree, '-p', cfg.basis, '-m', 'Owned Gitjig integration\nOperation: ' + operationId]);
        const input = {operationId, target, expectedBase: cfg.basis, integrationCommit};
        const prepared = cfg.https ? await client.prepareHttpsForwardSend(input, signal) : await client.prepareForwardSend(input, signal);
        callsBeforeSend = await fs.readFile(cfg.callLog, 'utf8');
        result = cfg.https ? await client.spawnPreparedHttpsForwardSend(prepared) : await client.spawnPreparedForwardSend(prepared);
        if (cfg.keepSupervisorAlive) {
            const pid = result.command.launcherPid, monitor = globalThis[Symbol.for(supervisorMonitorKey)].get(pid);
            assert.ok(monitor, 'The test observed the real prepared-send supervisor handle');
            process.kill(pid, 0);
            launcherAliveAtResult = !monitor.closed;
            assert.equal(launcherAliveAtResult, true, 'Native returned before its real supervisor closed');
            await monitor.completion;
            assert.throws(() => process.kill(pid, 0), {code: 'ESRCH'});
        }
    } finally {
        try { await client.close(); }
        catch (error) { if (error.code !== 'NATIVE_GIT_CLEANUP_UNKNOWN') throw error; cleanup = error.code; }
    }
    process.stdout.write(JSON.stringify({result, cleanup, callsBeforeSend, launcherAliveAtResult}));
}

async function keepSupervisorAlivePastFallback(fault) {
    await fs.appendFile(fault.workerPreload, `
const publish = fs.renameSync;
fs.renameSync = function(from, to) {
    publish(from, to);
    if (to === path.join(d.directory, 'terminal.json')) setTimeout(() => {}, 7500);
};\n`);
    await fs.appendFile(fault.parentPreload, `
const monitor = new Map();
globalThis[Symbol.for(${JSON.stringify(supervisorMonitorKey)})] = monitor;
const injectedSpawn = cp.spawn;
cp.spawn = function(file, args, ...rest) {
    const child = injectedSpawn.call(this, file, args, ...rest);
    if (file === process.execPath && args?.length === 2 && args[0] === launcher &&
        path.dirname(path.dirname(args[1])) === f.runs && path.basename(args[1]) === 'descriptor.json') {
        const d = JSON.parse(fs.readFileSync(args[1], 'utf8'));
        if (d.binary === f.gitBinary && d.expectedBinary && d.argv.includes('push')) {
            const observation = {closed: false};
            observation.completion = new Promise(resolve => child.once('close', () => { observation.closed = true; resolve(); }));
            monitor.set(child.pid, observation);
        }
    }
    return child;
};
syncBuiltinESMExports();\n`);
}

if (process.argv[2] === '--owned-worker') {
    await worker(process.argv[3]);
} else for (const [transport, variant] of [
    ['local', 'no-launch'], ['HTTPS', 'no-launch'], ['local', 'missing-terminal'], ['local', 'conflicting-terminal'],
    ['local', 'conflicting-descriptor-hash'], ['local', 'conflicting-git-start'], ['local', 'supervisor-still-live'],
]) test(`actual prepared ${transport} supervisor · ${variant}`, {timeout: variant === 'supervisor-still-live' ? 20000 : 35000}, async t => {
    const owned = await temporaryDirectory('forward-no-launch');
    let hosted, passed = false;
    t.after(async () => {
        await hosted?.close();
        if (passed) await fs.rm(owned, {recursive: true, force: true});
        else t.diagnostic('Retained forward-send fixture ' + owned);
    });
    const git = await fs.realpath(process.env.GITJIG_TEST_GIT_BINARY ?? '/opt/homebrew/bin/git');
    let root = owned, receiver = path.join(owned, 'receiver.git'), basis;
    if (transport === 'HTTPS') {
        hosted = await hostedReceiver({fixtureRoot: owned});
        ({root, receiver, B: basis} = hosted);
    } else {
        await execute(git, ['init', '--bare', '--template=', receiver], {env: gitEnv(root), timeout: 4000});
        const tree = await gitCommand(git, root, receiver, ['hash-object', '-t', 'tree', '-w', '/dev/null']);
        basis = await gitCommand(git, root, receiver, ['commit-tree', tree, '-m', 'Original base']);
        await gitCommand(git, root, receiver, ['update-ref', 'refs/heads/main', basis]);
    }
    const clientRoot = path.join(root, 'client'), binary = path.join(root, 'owned-git'), callLog = path.join(root, 'git-calls');
    await fs.mkdir(clientRoot, {mode: 0o700});
    await fs.writeFile(binary, `#!/bin/sh\nprintf 'called\\n' >> ${quote(callLog)}\nexec ${quote(git)} "$@"\n`, {mode: 0o700});

    const extra = ['conflicting-descriptor-hash', 'conflicting-git-start'].includes(variant);
    const keepSupervisorAlive = variant === 'supervisor-still-live';
    const fault = await createForwardNoLaunchFault(root, {gitBinary: binary, clientRoot, supervisor, mode: extra || keepSupervisorAlive ? 'no-launch' : variant});
    if (keepSupervisorAlive) await keepSupervisorAlivePastFallback(fault);
    if (extra) {
        // Keep the actual late in-place change and real no-Git receipt. Add
        // one contradictory journal fact after its normal terminal write.
        const contradiction = variant === 'conflicting-descriptor-hash' ? `
        const terminal = JSON.parse(fs.readFileSync(to, 'utf8'));
        fs.writeFileSync(to, JSON.stringify({...terminal, descriptorSha256: '0'.repeat(64)}));` : `
        fs.writeFileSync(path.join(d.directory, 'git-start.json'), '{"conflicting":true}', {mode: 0o600, flag: 'wx'});`;
        await fs.appendFile(fault.workerPreload, `
const emitJournal = fs.renameSync;
fs.renameSync = function(from, to) {
    emitJournal(from, to);
    if (to === path.join(d.directory, 'terminal.json')) {${contradiction}
    }
};\n`);
    }
    const config = path.join(root, 'native-forward.json');
    await fs.writeFile(config, JSON.stringify({root, git, binary, callLog, clientRoot, receiver, basis, keepSupervisorAlive, ...(hosted ? {
        target: hosted.target,
        https: {origin: hosted.origin, caFile: hosted.ca, token: hosted.token, credentialSessionId: 'owned-forward', execPath: hosted.execPath},
    } : {})}), {mode: 0o600});
    const execution = await execute(process.execPath, ['--import', fault.parentPreload, here, '--owned-worker', config],
        {env: gitEnv(root), timeout: keepSupervisorAlive ? 18000 : 29000, maxBuffer: 2 ** 20});
    const {result, cleanup, callsBeforeSend, launcherAliveAtResult} = JSON.parse(execution.stdout);
    const changed = JSON.parse(await fs.readFile(fault.faultMarker, 'utf8'));
    assert.notEqual(changed.originalBytes, changed.changedBytes);
    assert.equal(changed.supervisorPid, result.command.launcherPid);
    assert.equal(changed.commandId, result.command.commandId);
    assert.equal(changed.directory, result.command.journalPath);
    assert.equal(result.command.gitStarted, false);
    assert.equal(result.command.gitPid, null);
    assert.equal(result.command.cleanup, 'confirmed');
    assert.equal(result.command.settled, true);
    assert.match(callsBeforeSend, /called/u, 'Actual Native preflight used the fixture executable');
    assert.equal(await fs.readFile(callLog, 'utf8'), callsBeforeSend, 'No Git process ran after supervisor readiness');
    assert.equal(await gitCommand(git, root, receiver, ['rev-parse', 'refs/heads/main']), basis);
    if (hosted) {
        assert.ok(hosted.requests.length > 0, 'Actual TLS fetch/prepare reached the owned loopback receiver');
        assert.ok(hosted.requests.every(request => !request.path.includes('git-receive-pack')));
    }
    const journal = result.command.journalPath;
    if (variant === 'no-launch' || keepSupervisorAlive) {
        assert.equal(cleanup, 'confirmed');
        const read = file => fs.readFile(path.join(journal, file));
        const descriptorSha256 = sha(await read('descriptor.json'));
        const [lifecycle, raw, terminal] = await Promise.all(['lifecycle.json', 'result.json', 'terminal.json'].map(read));
        assert.equal(JSON.parse(lifecycle).descriptorSha256, descriptorSha256);
        assert.equal(JSON.parse(raw).identity.descriptorSha256, descriptorSha256);
        assert.equal(JSON.parse(terminal).descriptorSha256, descriptorSha256);
        await assert.rejects(read('git-start.json'), {code: 'ENOENT'});
        if (keepSupervisorAlive) {
            const ack = JSON.parse(await read('parent-closed.json'));
            assert.equal(ack.resultHash, sha(raw), 'Fallback observed the real durable result');
            assert.equal(launcherAliveAtResult, true);
            assert.equal(result.handoff, 'started');
            assert.equal(result.transport, 'uncertain');
            assert.equal(result.noLaunch, undefined);
        } else {
            assert.equal(result.handoff, 'not-started');
            assert.equal(result.transport, 'native-rejection');
            assert.deepEqual(result.noLaunch, {protocol: 'owned-forward-send-no-launch/v1', clientRoot, commandId: changed.commandId,
                launcherPid: changed.supervisorPid, descriptorSha256, resultSha256: sha(raw), terminalSha256: sha(terminal)});
        }
    } else {
        assert.equal(result.handoff, 'started');
        assert.equal(result.transport, 'uncertain');
        assert.equal(result.noLaunch, undefined);
        if (['missing-terminal', 'conflicting-terminal'].includes(variant)) assert.equal(cleanup, 'NATIVE_GIT_CLEANUP_UNKNOWN');
    }
    assert.throws(() => process.kill(changed.supervisorPid, 0), {code: 'ESRCH'});
    passed = true;
});
