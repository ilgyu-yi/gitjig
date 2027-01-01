import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { installedTerminal } from './installed-terminal.mjs';
import { checkout, inventory, offlineSourceInstallation } from './offline-source-fixture.mjs';
import { sourceTimeoutMs } from './source-timeouts.mjs';

async function prepareReceiver({ root, env, run }) {
    const project = path.join(root, 'project');
    const receiver = path.join(root, 'receiver.git');
    const git = await fs.realpath(process.env.GITJIG_TEST_GIT_BINARY ?? '/opt/homebrew/bin/git');
    const environment = {
        ...env,
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    };
    const invoke = (args, label) => run(git, args, label, { environment });
    await fs.mkdir(project, { mode: 0o700 });
    await fs.writeFile(path.join(project, 'file.txt'), 'Owned original basis');
    await invoke(['init', '--initial-branch=main', project], 'git-init');
    await invoke(['-C', project, 'add', 'file.txt'], 'git-add');
    await invoke(['-C', project, '-c', 'commit.gpgsign=false', 'commit', '-m', 'Owned fixture basis'], 'git-commit');
    const basis = (await invoke(['-C', project, 'rev-parse', 'HEAD'], 'git-head')).trim();
    await invoke(['clone', '--bare', '--template=', project, receiver], 'git-clone');
    await invoke(['--git-dir=' + receiver, 'config', '--remove-section', 'remote.origin'], 'git-config');

    async function assertUnchanged(label) {
        const refs = await invoke(['--git-dir=' + receiver, 'show-ref'], label);
        assert.equal(refs, basis + ' refs/heads/main\n');
    }
    await assertUnchanged('receiver-before');
    return { git, basis, assertUnchanged };
}

async function recoveryDriver({ root, payload, env, run }, { git, basis }) {
    const driver = path.join(root, 'driver.mjs');
    const hook = path.join(root, 'installed-only.mjs');
    const trace = path.join(root, 'resolved.jsonl');
    const launches = path.join(root, 'launches.jsonl');
    await fs.copyFile(path.join(checkout, 'tests/installation/ordinary-recovery-driver.mjs'), driver);
    await fs.copyFile(path.join(checkout, 'tests/installation/ordinary-recovery-guard.mjs'), hook);
    await fs.chmod(hook, 0o600);

    const environment = mode => ({
        ...env,
        GITJIG_INSTALLED_PAYLOAD: payload,
        GITJIG_INSTALLED_ROOT: root,
        GITJIG_INSTALLED_DRIVER: driver,
        GITJIG_INSTALLED_TRACE: trace,
        GITJIG_INSTALLED_LAUNCHES: launches,
        GITJIG_INSTALLED_BASIS: basis,
        GITJIG_TEST_GIT_BINARY: git,
        GITJIG_INSTALLED_MODE: mode,
    });
    return {
        phase: mode => run(process.execPath, ['--import', hook, driver], mode, { environment: environment(mode) }),
        ui: conversationId => ({
            env: environment('ui'),
            args: [
                '--import', hook, path.join(payload, 'dist/cli/entry.js'),
                'conversation', 'ui', '--conversation', conversationId,
            ],
            expectedInputs: 1,
        }),
        launches: () => fs.readFile(launches, 'utf8'),
        async assertInstalledImports() {
            const resolved = (await fs.readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
            assert.ok(resolved.every(file => file.startsWith(payload + path.sep)));
            for (const file of [
                'dist/controller/ordinary.js',
                'dist/controller/work-recovery.js',
                'dist/controller/ordinary-admission-recovery.js',
                'dist/controller/integration-delegation.js',
                'dist/ui/work-commands.js',
                'dist/ui/integration-delegation-browser.js',
            ]) assert.ok(resolved.includes(path.join(payload, file)), file + ' actual installed import');
        },
    };
}

function recoverySteps(original) {
    const { work, grant } = original;
    const draft = 'KEEP 한국어';
    const recoveryTitle = 'Work recovery · CANCELLED · #' + work.id;
    const workEpoch = (state, epoch) => ({
        sql: 'SELECT state,epoch FROM works WHERE id=?', params: [work.id], rows: [[state, epoch]],
    });
    const grantEpoch = epoch => ({
        sql: 'SELECT epoch FROM effect_delegations WHERE id=?', params: [grant.id], rows: [[epoch]],
    });
    const unchanged = [workEpoch('CANCELLED', work.epoch), grantEpoch(grant.epoch)];
    const sameExecution = [
        { sql: 'SELECT * FROM budgets ORDER BY rowid', rows: original.budgets.map(Object.values) },
        { sql: 'SELECT * FROM runs ORDER BY rowid', rows: original.runs.map(Object.values) },
    ];
    const recovered = [workEpoch('ACTIVE', work.epoch + 1), grantEpoch(grant.epoch), ...sameExecution];
    const workEnter = [
        { wait: recoveryTitle, send: 'Review original conversation admission\r' },
        { wait: 'Owner reason to recover original conversation admission', send: 'Keep original installed admission\r' },
        { wait: 'Review exact original conversation admission', send: '\r' },
    ];
    const renewalEnter = [
        { wait: 'Integration delegation · select original owner work', send: work.id + '\r' },
        { wait: 'Original integration delegation held', send: '\x1b' },
        { wait: 'Original grant is stale', send: 'Review renewal of this original grant\r' },
        { wait: 'Owner reason to renew the same integration grant', send: 'Keep original installed ceiling\r' },
        { wait: 'Review exact original grant renewal', send: '\r' },
    ];
    return [
        { wait: 'Model: not selected', send: draft + '\x07t' },
        { wait: 'Setup and next actions', send: 'More settings and details\r' },
        { wait: 'More settings and details · current and saved configuration', send: 'Work recovery\r' },
        { wait: 'Original work and allowances', send: work.id + '\r' },
        ...workEnter,
        { wait: 'Confirm original conversation admission recovery', queries: unchanged, send: 'Back without recovery\r' },
        { wait: recoveryTitle, send: 'Review original conversation admission\r' },
        { wait: 'Owner reason to recover original conversation admission', send: '\x1b' },
        ...workEnter,
        { wait: 'Confirm original conversation admission recovery', queries: unchanged, send: 'Recover this original conversation admission\r' },
        { wait: 'More settings and details · current and saved configuration', queries: recovered, send: 'Repository management\r' },
        { wait: 'Repository management · owner actions', send: 'Integration targets\r' },
        { wait: 'Integration targets · retained observations', send: original.targetId + '\r' },
        { wait: 'Original integration target · actions', send: 'Delegate ordinary integration to owner work\r' },
        ...renewalEnter,
        { wait: 'Confirm exact original grant renewal', queries: recovered, assertDraft: draft, send: 'Back without renewal\r' },
        ...renewalEnter.slice(0, 3),
        { wait: 'Owner reason to renew the same integration grant', send: '\x1b' },
        ...renewalEnter,
        { wait: 'Confirm exact original grant renewal', queries: recovered, assertDraft: draft, send: 'Renew this original grant\r' },
        { wait: 'Original integration grant renewed', queries: [grantEpoch(grant.epoch + 1), ...sameExecution], send: '\x1b' },
        { wait: 'Integration delegation · select original owner work', send: 'Back\r' },
        { wait: 'Integration targets · retained observations', send: 'Back\r' },
        { wait: 'Repository management · owner actions', send: 'Close\r' },
        { wait: 'More settings and details · current and saved configuration', send: 'Return to request\r' },
        { wait: draft, assertDraft: draft, send: '\x15/quit\x1b[27u\r' },
    ];
}

function records(home) {
    const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
    try {
        return [
            'works', 'sources', 'runs', 'budgets', 'effect_delegations', 'effect_operations',
            'effect_receipts', 'conversation_inputs', 'conversation_state',
        ].map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
    } finally {
        db.close();
    }
}

test('fresh installed ordinary root restores admission and separately renews its retained lineage ceiling', {
    timeout: sourceTimeoutMs.ordinaryRecovery,
}, async t => {
    const installed = await offlineSourceInstallation(t, 'ordinary-recovery');
    const { root, home, payload, groups } = installed;
    const receiver = await prepareReceiver(installed);
    const driver = await recoveryDriver(installed, receiver);

    await driver.phase('seed');
    const original = JSON.parse(await fs.readFile(path.join(root, 'original.json'), 'utf8'));
    const beforeLaunches = await driver.launches();
    await installedTerminal({ ...installed, command: process.execPath }, 'terminal',
        recoverySteps(original), driver.ui(original.conversationId));
    assert.equal(await driver.launches(), beforeLaunches);

    const before = records(home);
    await driver.phase('inspect');
    assert.deepEqual(records(home), before);
    await driver.phase('continue');
    assert.equal(await driver.launches(), beforeLaunches);
    await driver.assertInstalledImports();
    assert.equal(groups.size, 0);
    await receiver.assertUnchanged('receiver-after');
    await installed.assertCurrent();
    assert.deepEqual(await inventory(payload), installed.payloadBefore, 'Installed payload changed during ordinary recovery');
    installed.pass();
});
