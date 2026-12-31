import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { localFixtureGit } from '../helpers/local-git.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { configuredRuntimeProfile } from '../runtime/profile.mjs';
import { readInstalledTarget, assertCurrentBinding } from './normal-installed-session.mjs';
import { bundleCaseMs, bundleTimeoutMs } from './bundle-timeouts.mjs';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';

const execute = promisify(execFile);

test('installed SDK/capture work with checkout bytes denied; installed Git helper separately executes its real native boundary', {
    timeout: bundleCaseMs({ actions: 10 }),
}, async t => {
    const installed = await readInstalledTarget();
    const { home, payload } = installed;
    const { dockerBinary, dockerContext, dockerConfigDirectory, image } = configuredRuntimeProfile();
    const sourceRoot = await fs.realpath(path.resolve('.'));
    const root = await temporaryDirectory('denied-checkout'),
        source = path.join(root, 'project'),
        target = path.join(root, 'target.git');
    await fs.mkdir(source, { mode: 0o700 });
    await fs.writeFile(path.join(source, 'answer.txt'), 'actual installed capture\n');
    const profile = `(version 1) (allow default) (deny file-read-data (subpath ${JSON.stringify(sourceRoot)}))`;
    const sandbox = async (command, args) => execute('/usr/bin/sandbox-exec', ['-p', profile, command, ...args], { cwd: root, timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20 });
    // A real negative canary distinguishes denied checkout access from merely choosing installed paths.
    await assert.rejects(sandbox('/bin/cat', [path.join(sourceRoot, 'MISSION.md')]), e => e.stderr.includes('Operation not permitted'));
    const cli = async (...args) => JSON.parse((await sandbox(path.join(home, 'gitjig'), args)).stdout);
    const loaded = await cli('health', '--loaded');
    assert.equal(loaded.loaded.roles.length, 7);
    assert.equal(loaded.loaded.liveStanding, false);
    assert.equal(loaded.loaded.sdk.packageDir.startsWith(payload + path.sep), true);
    const projectId = 'installed-' + randomUUID();
    await cli('project', 'register', '--id', projectId, '--root', source);
    const runtime = [
        '--docker-binary', dockerBinary, '--docker-context', dockerContext,
        '--docker-config-directory', dockerConfigDirectory, '--image', image,
    ];
    const check = await cli(
        'local',
        'check',
        '--project',
        projectId,
        '--command',
        'test "$(cat /work/answer.txt)" = "actual installed capture" && printf INSTALLED_CAPTURE_PASSED',
        ...runtime
    );
    assert.equal(check.status, 'succeeded');
    assert.equal(check.stdout, 'INSTALLED_CAPTURE_PASSED');
    assert.equal(check.cleanup, 'removed');
    assert.ok(check.captureRef);
    assert.equal(await fs.readFile(path.join(source, 'answer.txt'), 'utf8'), 'actual installed capture\n');
    const { git: gitRun, gitBinary } = await localFixtureGit(root);
    await gitRun('init', '--initial-branch=main', source);
    await gitRun('-C', source, 'add', 'answer.txt');
    await gitRun(
        '-C',
        source,
        '-c',
        'user.name=Owned Fixture',
        '-c',
        'user.email=owned@example.invalid',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-m',
        'Owned native helper baseline'
    );
    const basis = (await gitRun('-C', source, 'rev-parse', 'HEAD')).trim();
    await gitRun('init', '--bare', '--initial-branch=main', target);
    await gitRun('-C', source, 'push', target, 'HEAD:refs/heads/main');
    // This macOS forbids exec of set-ID /bin/ps inside even an allow-default sandbox.
    // Git supervision requires real process ownership observations; test that boundary
    // outside the artificial checkout-denial profile, without weakening the product.
    const targetProfile = path.join(root, 'target.json');
    await fs.writeFile(targetProfile, JSON.stringify({
        projectId,
        path: target,
        ref: 'refs/heads/main',
        basisCommit: basis,
        publicationInventory: ['answer.txt'],
        authorizedDeltaPaths: ['answer.txt']
    }), { mode: 0o600 });
    const registered = JSON.parse((await execute(path.join(home, 'gitjig'), ['effect', 'register-target', '--target-profile', targetProfile, '--git-binary', gitBinary], { cwd: root, timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20 })).stdout);
    assert.ok(registered.targetId);
    const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
    let evidence;
    try {
        const observations = db.prepare('SELECT data FROM authority_observations WHERE target=?').all(registered.targetId);
        assert.ok(observations.length > 0);
        evidence = {
            actualNativeAuthorityObservations: observations.length,
            roleLaunches: db.prepare('SELECT COUNT(*) AS n FROM role_launches').get().n
        };
    } finally { db.close(); }
    await assertCurrentBinding(installed);
    const receipt = {
        home, payloadId: installed.payloadId,
        root,
        osDeniedCheckout: sourceRoot,
        installedSevenRoleHealth: true,
        capture: check,
        nativeTarget: registered,
        evidence,
        limits: [
            'Native Git helper tested separately without macOS checkout-denial sandbox: even allow-default sandbox cannot exec set-ID /bin/ps',
            'No conditional send authority established'
        ],
        scope: 'installed asset/dependency portability only'
    };
    if (process.env.GITJIG_PORTABILITY_RECEIPT) await fs.writeFile(process.env.GITJIG_PORTABILITY_RECEIPT, JSON.stringify(receipt, null, 2));
    t.diagnostic('Retained checkout-denied runtime ' + root);
});
