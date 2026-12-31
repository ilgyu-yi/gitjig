import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openController } from '../../dist/controller/index.js';

const execute = promisify(execFile);

export function snapshot(controller) {
    const tables = controller.store.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    return JSON.stringify(tables.map(({ name }) => [name, controller.store.all('SELECT * FROM "' + name + '" ORDER BY rowid')]));
}

// Test cancellation can overtake an asynchronous start. Own the pending start
// before awaiting it and try every close, even if another service fails.
export function integrationServices(t) {
    const pending = [];
    let closing = false;
    t.after(async () => {
        closing = true;
        const opened = await Promise.allSettled(pending);
        const services = opened.filter(r => r.status === 'fulfilled').map(r => r.value);
        const closed = await Promise.allSettled(services.map(async service => service.close()));
        const failures = closed.filter(r => r.status === 'rejected').map(r => r.reason);
        if (failures.length) throw new AggregateError(failures, 'Integration service cleanup failed');
    });

    function checkOpen() {
        t.signal.throwIfAborted();
        if (closing) throw Error('Integration fixture is closing');
    }

    return async function openService(start) {
        checkOpen();
        const opening = start();
        pending.push(opening);
        const service = await opening;
        checkOpen();
        return service;
    };
}

export async function integrationWorld(t) {
    t.signal.throwIfAborted();
    const openService = integrationServices(t);
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-integration-registry-'))),
        home = path.join(root, 'home'),
        source = path.join(root, 'source'),
        receiver = path.join(root, 'receiver.git');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'file.txt'), 'Original source');
    const git = await fs.realpath(process.env.GITJIG_TEST_GIT_BINARY ?? '/opt/homebrew/bin/git'),
        env = {
            PATH: '/usr/bin:/bin',
            HOME: root,
            LANG: 'C',
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_AUTHOR_NAME: 'Fixture',
            GIT_AUTHOR_EMAIL: 'f@example.invalid',
            GIT_COMMITTER_NAME: 'Fixture',
            GIT_COMMITTER_EMAIL: 'f@example.invalid'
        };
    const options = { env, signal: t.signal };
    await execute(git, ['init', '--initial-branch=main', source], options);
    await execute(git, ['-C', source, 'add', 'file.txt'], options);
    await execute(git, ['-C', source, '-c', 'commit.gpgsign=false', 'commit', '-m', 'Original basis'], options);
    const basis = (await execute(git, ['-C', source, 'rev-parse', 'HEAD'], options)).stdout.trim();
    await execute(git, ['clone', '--bare', '--template=', source, receiver], options);
    await execute(git, ['--git-dir=' + receiver, 'config', '--remove-section', 'remote.origin'], options);
    let passed = false;
    const c = await openService(() => openController({ installationHome: home, effectsProfile: { gitBinary: git } }));
    t.after(async () => {
        if (passed) await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained integration fixture: ' + root);
    });
    await c.registerProject({ id: 'P', sourceRoot: source });
    const target = (await c.registerLocalTarget({
        projectId: 'P',
        path: receiver,
        ref: 'refs/heads/main',
        basisCommit: basis,
        publicationInventory: ['file.txt'],
        authorizedDeltaPaths: ['file.txt']
    }, { signal: t.signal })).targetId;
    const prepare = async () => {
        const work = await c.beginChange({ projectId: 'P', request: 'Retained discovery fixture; no review-ready or landing claim' });
        c.delegateIntegration({ workId: work.workId, targetId: target, mode: 'ordinary', operationLimit: 8 });
        // Native registration/grant/allocation are real. Candidate/procedure evidence is
        // deliberately synthetic: these consumers qualify historical reads, not landing.
        const evidence = {
            workId: work.workId, epoch: 1, generation: 1,
            versions: {
                base: 'synthetic-base',
                candidate: 'synthetic-candidate',
                plan: 'synthetic-plan',
                verification: 'synthetic-check',
                requirements: null,
                contracts: 'synthetic-contracts'
            },
            candidateDigest: 'synthetic', sourceChainDigest: 'synthetic', selectionDigest: 'synthetic',
            checkIds: [], reviewLaunchIds: [], dispositionDigest: 'synthetic', carryDigest: null,
            fingerprint: 'synthetic'
        };
        const operationId = c.effects.allocate(work.workId, target, evidence);
        return { operationId, workId: work.workId, targetId: target };
    };
    return { c, root, home, source, receiver, target, basis, git, env, prepare, openService, pass() { passed = true; } };
}
