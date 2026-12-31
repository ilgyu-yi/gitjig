import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { configureCreatedAcceptance } from '../../.qualification/controller-acceptance.js';
import { createOwnedAcceptanceSetup } from '../../dist/platform/hosted-context.js';
import { gitFixture, command, git, createdReceiverIdentity } from '../platform/acceptance-git-fixture.mjs';
import { runtimeFixtureProfile, runtimeFixtureConfig } from '../runtime/profile.mjs';
import { scripted, withValueCases } from './effect-fixture.mjs';

const initial = '// User local choice: 10\n' + Array.from({ length: 8 }, (_, i) => '// Context ' + i + '\n').join('') + 'module.exports=2;\n';
const checker = withValueCases("console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n");

test('exact-created context drives existing governed C prime checks/review and one native TLS conditional forward under original explicit delegation', { timeout: 30000 }, async (t) => {
    const f = await gitFixture();
    let c, setup;
    t.after(() => {
        if (!t.passed) t.diagnostic('Retained receiver at ' + f.gitRoot);
        return f.close({ controller: c, setup, preserve: !t.passed });
    });
    const run = (args, input) => command(f.gitRoot, f.receiver, args, input);
    let rows = '';
    for (const [name, value] of Object.entries({ 'consumer.cjs': initial, 'check.cjs': checker })) {
        const blob = (await run(['hash-object', '-w', '--stdin'], Buffer.from(value))).toString().trim();
        rows += `100644 blob ${blob}\t${name}\n`;
    }
    const tree = (await run(['mktree'], Buffer.from(rows))).toString().trim(),
        basis = (await run(['commit-tree', tree, '-p', f.B], Buffer.from('Synthetic governed fixture basis'))).toString().trim();
    await run(['update-ref', 'refs/heads/main', basis]);
    f.state.native = { command: run };
    const home = path.join(f.gitRoot, 'controller'), source = path.join(f.gitRoot, 'source');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), initial.replace('choice: 10', 'choice: 11'));
    await fs.writeFile(path.join(source, 'check.cjs'), checker);
    process.env.TMPDIR = path.join(home, 'artifacts');
    setup = await createOwnedAcceptanceSetup({ ...f.setupOptions, ownedHttps: f.ownedHttps });
    const context = await setup.create();
    c = await openController({
        installationHome: home,
        runtimeProfile: { ...runtimeFixtureProfile(), dockerConfigDirectory: runtimeFixtureConfig() },
        effectsProfile: { gitBinary: git }
    });
    await c.registerProject({ id: 'P', sourceRoot: source });
    configureCreatedAcceptance(c, context);
    const model = scripted(),
        { workId } = await c.beginChange({
            projectId: 'P',
            request: 'Export3; publish only agent delta and preserve local owner choice in source',
            executionLimit: 64,
            resolutionLimit: 24
        }),
        ready = await c.driveChange({ workId, model });
    assert.equal(ready.reviewReady, true, JSON.stringify(ready.blocked));
    const { targetId } = await c.registerHostedIntegrationTarget({
        projectId: 'P',
        ...createdReceiverIdentity(context.target),
        ref: 'refs/heads/main',
        basisCommit: basis,
        publicationInventory: ['consumer.cjs', 'check.cjs'],
        authorizedDeltaPaths: ['consumer.cjs']
    });
    await assert.rejects(c.prepareIntegration({ workId, targetId, model }), /delegation|grant/i);
    assert.equal(f.requests.filter(x => x.path.endsWith('/git-receive-pack')).length, 0);
    c.delegateHostedIntegration({ workId, targetId, mode: 'ordinary', operationLimit: 1 });
    const prepared = await c.prepareIntegration({ workId, targetId, model });
    assert.equal(prepared.phase, 'RESERVED', JSON.stringify(prepared));
    const derived = c.inspectChange(workId);
    assert.notEqual(derived.candidateVersion, ready.candidateVersion);
    assert.ok(derived.checks.some(x => x.candidate === derived.candidateVersion && x.status === 'pass' && x.data.caseResults.complete));
    assert.ok(derived.launches.some(x => x.role === 'reviewer' && x.data.inputVersions.candidate === derived.candidateVersion));
    const sent = await c.dispatchIntegration({ operationId: prepared.operationId });
    assert.equal(sent.phase, 'CONFIRMED', JSON.stringify(sent));
    assert.equal((await run(['show', 'refs/heads/main:consumer.cjs'])).toString(), initial.replace('exports=2', 'exports=3'));
    assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), initial.replace('choice: 10', 'choice: 11'));
    assert.equal(f.requests.filter(x => x.path.endsWith('/git-receive-pack')).length, 1);
    assert.ok(f.requests.every(x => x.authorized));
    assert.equal(setup.inspect().counters.nativePushes, 1);
    assert.equal(c.inspectWork(workId).allowance.reserved, 0);
    const evidence = {
        workId,
        operationId: sent.operationId,
        candidateVersion: derived.candidateVersion,
        home,
        counters: setup.inspect().counters,
        actualPushes: 1,
        realProvider: false
    };
    const receipt = path.join(f.gitRoot, 'actual-controller-receipt.json');
    await fs.writeFile(receipt, JSON.stringify(evidence, null, 2) + '\n');
    t.diagnostic(JSON.stringify({ receipt, counters: evidence.counters }));
});
