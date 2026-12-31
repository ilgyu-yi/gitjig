// The publication checks start with an empty, freshly activated home.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { installedQualificationModule } from './qualification-sidecar.mjs';
import { copyEffectFixture } from './normal-installed-fixtures.mjs';
import { assertCurrentBinding, installedSession, readInstalledTarget, sha } from './normal-installed-session.mjs';

test('installed publication shares one home across the SDK-free owner CLI and coordinator waits', { timeout: 30000 }, async t => {
    const target = await readInstalledTarget();
    const { home, payloadId, receiptPath, payload, node } = target;
    const session = await installedSession('publication', target);
    const { root, io, url, adaptations, run, recordRuntime, readLedger, retain } = session;
    const { read, write, replace } = io;
    const { substitutions } = adaptations;
    t.diagnostic('Retained installed publication harness: ' + root);
    await fs.mkdir(path.join(root, 'cli'));
    await fs.mkdir(path.join(root, 'agent'));
    const files = {};
    const evidence = {
        status: 'PREPARED', home, payloadId, receiptPath, root, node, ...adaptations,
        scope: 'Installed normal PUBLIC A over exact owned localhost native transport; no acceptance context, account operation, paid model, B landing or P7 claim',
    };

    try {
        await recordRuntime(evidence, [
            'dist/cli/main.js', 'dist/controller/index.js', 'dist/controller/controller.js',
            'dist/controller/publication.js', 'dist/controller/configuration.js',
            'dist/platform/github-publication-session.js', 'dist/platform/github-publication.js',
            'dist/platform/github-configuration.js', 'dist/platform/github-capability.js',
            'node_modules/@earendil-works/pi-ai/dist/compat.js',
        ]);
        evidence.before = await readLedger('before', 'fresh-home-prerequisite');

        // Distinct canonical synthetic repository identities prevent independent HTTP
        // worlds from pretending to reuse the same native resource IDs in this home.
        const namespace = (label, source, repository, id, nodeId, numericResources = false) => {
            let s = replace(label + ': repository literal', source, "repository:'repo'", 'repository:' + JSON.stringify(repository));
            s = replace(label + ': canonical paths', s, 'owner/repo', 'owner/' + repository, null);
            if (s.includes('owner\\/repo')) s = replace(label + ': regex paths', s, 'owner\\/repo', 'owner\\/' + repository, null);
            s = replace(label + ': target numeric ID', s, 'repositoryId:9', 'repositoryId:' + id);
            s = replace(label + ': native numeric ID', s, 'id:9,', 'id:' + id + ',', null);
            s = replace(label + ': native node ID', s, "'R9'", JSON.stringify(nodeId), null);
            if (numericResources) {
                s = replace(label + ': native resource IDs', s, 'id=100+n', 'id=' + (id * 1000) + '+n');
                s = replace(label + ': native resource nodes', s, "node_id:'N'+n", 'node_id:' + JSON.stringify(nodeId + '-resource-') + '+n');
            }
            return s;
        };
        const fixture = await read('tests/normal-hosted/fixture.mjs'), configurationFixture = await read('tests/controller/configuration-fixture.mjs');
        const suffix = sha(root).slice(0, 10);
        files.cliFixture = await write('cli/fixture.mjs', namespace('owner-publication fixture', fixture, 'installed-a-public-' + suffix, 901, 'Installed-A-public-' + suffix, true));
        files.configurationFixture = await write('cli/configuration-fixture.mjs', namespace('owner-settings fixture', configurationFixture, 'installed-a-settings-' + suffix, 902, 'Installed-A-settings-' + suffix));
        files.agentFixture = await write('agent/fixture.mjs', namespace('agent-publication fixture', fixture, 'installed-a-agent-' + suffix, 903, 'Installed-A-agent-' + suffix, true));
        const guard = await read('tests/normal-hosted/no-external.mjs');
        files.guard = await write('no-external.mjs', guard); await write('cli/no-external.mjs', guard);
        files.noSDK = await write('no-sdk-loader.mjs', await read('tests/cli/no-sdk-loader.mjs'));
        let adapter = await read('tests/normal-hosted/cli-adapter.mjs');
        adapter = replace('CLI adapter actual installed Controller', adapter, "'../../dist/controller/controller.js'", JSON.stringify(url('dist/controller/controller.js')));
        adapter = replace('CLI adapter actual installed testing seam', adapter, "'../../.qualification/controller-testing.js'", JSON.stringify(installedQualificationModule(payload, 'controller-testing.js')));
        const cliRuntime = path.join(root, 'cli-runtime.jsonl');

        const adapterTrace = `
import { appendFileSync as recordInstalledCLI } from 'node:fs';
recordInstalledCLI(${JSON.stringify(cliRuntime)}, JSON.stringify({
    node: process.execPath,
    command: process.argv.slice(2, 4),
    controllerModule: ${JSON.stringify(url('dist/controller/controller.js'))},
    testingModule: ${JSON.stringify(installedQualificationModule(payload, 'controller-testing.js'))},
}) + '\\n', { mode: 0o600 });
`;
        substitutions.push({ label: 'CLI child actual loaded-node/module receipt', operation: 'append', from: null, to: adapterTrace, count: 1 });
        adapter += adapterTrace;
        files.adapter = await write('cli/cli-adapter.mjs', adapter);

        const ownerResult = path.join(root, 'owner-publication.json'), configResult = path.join(root, 'owner-configuration.json');
        let cli = await read('tests/normal-hosted/cli.test.mjs');
        cli = replace('CLI actual installed entry', cli, "path.resolve('dist/cli/main.js')", JSON.stringify(path.join(payload, 'dist/cli/main.js')));
        cli = replace('CLI exact SDK-free guard path', cli, "path.resolve('tests/cli/no-sdk-loader.mjs')", JSON.stringify(files.noSDK));
        cli = replace('CLI exact owned same-body transport adapter', cli, "path.resolve('tests/normal-hosted/cli-adapter.mjs')", JSON.stringify(files.adapter));
        cli = replace('CLI configuration native fixture import', cli, "'../controller/configuration-fixture.mjs'", "'./configuration-fixture.mjs'");
        cli = replace('CLI same actual installed home, no replacement home', cli, "home:path.join(root,'home')", 'home:' + JSON.stringify(home));
        cli = replace('CLI nested process strips test context and ambient preloads', cli, 'env:{...process.env,TEST_OWNED_NORMAL_ORIGIN:origin}', 'env:installedCLIEnv(origin)');
        const cliEnvHelper = `function installedCLIEnv(origin) {
    const env = {
        ...process.env, TMPDIR: ${JSON.stringify(path.join(home, 'artifacts'))},
        NODE_OPTIONS: '', NODE_PATH: '', PI_PACKAGE_DIR: '', TEST_OWNED_NORMAL_ORIGIN: origin,
    };
    delete env.NODE_TEST_CONTEXT;
    return env;
}
`;
        substitutions.push({ label: 'CLI nested process env helper', operation: 'prepend', from: null, to: cliEnvHelper, count: 1 });
        cli = cliEnvHelper + cli;
        const uncertain = "assert.equal(JSON.parse(recovered.stdout).transportOutcome,'uncertain');assert.equal(f.rows.length,1);";
        cli = replace('owner exact outcome receipt only; original assertions retained', cli, uncertain, uncertain + `
await fs.writeFile(${JSON.stringify(ownerResult)}, JSON.stringify({
    prepared: p, recovered: JSON.parse(recovered.stdout),
    postAttempts: f.requests.filter(r => r.method === 'POST').length, nativeRows: f.rows,
}));`);
        const applied = "assert.equal(f.requests.filter(r=>r.method==='PATCH').length,1);";
        cli = replace('owner configuration receipt only; original assertions retained', cli, applied, applied + `
await fs.writeFile(${JSON.stringify(configResult)}, JSON.stringify({
    planId: p.planId, applied: JSON.parse(apply.stdout), audit: JSON.parse(audit.stdout),
    nativeRepo: f.repo, nativeRules: [...f.rules.values()],
}));`);
        files.cli = await write('cli/consumer.test.mjs', cli);
        // Owner CLI runs first. All sources/logs and the live installed home remain.
        await fs.writeFile(path.join(root, 'adaptations.json'), JSON.stringify(evidence, null, 2));
        await run('owner-public-cli', ['--import', files.guard, '--test', '--test-concurrency=1', '--test-name-pattern=^SDK-free public ', files.cli]);
        evidence.ownerPublication = JSON.parse(await fs.readFile(ownerResult, 'utf8'));
        evidence.ownerConfiguration = JSON.parse(await fs.readFile(configResult, 'utf8'));
        evidence.cliRuntime = (await fs.readFile(cliRuntime, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
        assert.equal(evidence.cliRuntime.length, 9);
        assert.deepEqual(evidence.cliRuntime.map(row => row.command.join(' ')), [
            'publication register-target', 'publication prepare', 'publication dispatch', 'publication dispatch',
            'publication reconcile', 'repo register-target', 'repo preview', 'repo apply', 'repo audit',
        ]);
        for (const observed of evidence.cliRuntime) assert.equal(await fs.realpath(observed.node), await fs.realpath(node));

        let model = await read('tests/normal-hosted/agent-model.mjs');
        model = replace('actual installed official SDK in native provider', model, "'@earendil-works/pi-ai/compat'", JSON.stringify(url('node_modules/@earendil-works/pi-ai/dist/compat.js')));
        model = replace('agent model uses the reviewed shared fixture', model, "'../controller/effect-fixture.mjs'", "'./effect-fixture.mjs'");
        await write('agent/agent-model.mjs', model);
        await copyEffectFixture(io, 'agent/effect-fixture.mjs', url('node_modules/@earendil-works/pi-ai/dist/compat.js'));
        const agentResult = path.join(root, 'agent-publication.json');
        let agent = await read('tests/normal-hosted/agent.test.mjs');
        agent = replace('agent actual installed Controller', agent, "'../../dist/controller/index.js'", JSON.stringify(url('dist/controller/index.js')));
        agent = replace('agent actual installed normal profile transport seam', agent, "'../../.qualification/controller-testing.js'", JSON.stringify(installedQualificationModule(payload, 'controller-testing.js')));
        agent = replace('agent unchanged actual settlement helper import', agent, "'../controller/effect-fixture.mjs'", "'./effect-fixture.mjs'");
        agent = replace('agent same actual installed home', agent, "home=path.join(root,'home')", 'home=' + JSON.stringify(home));
        const opened = "const c=await openController({installationHome:home});";
        agent = replace('agent current empty software-state prerequisite, no reset', agent, opened,
            opened + "assert.equal(c.store.one('SELECT COUNT(*) n FROM change_state').n,0,'Publication must precede integration');");
        const settled = "'resolution').consumed,1);}";
        agent = replace('agent outcome receipt only; all original budget/J/settlement assertions retained', agent,
            settled + "}finally", settled + `
await fs.writeFile(${JSON.stringify(agentResult)}, JSON.stringify({
    parents: parents.map(p => p.conversationId), works: runs.map(r => r.workId),
    operations: c.store.all('SELECT id,work,phase FROM effect_operations WHERE work IN (?,?)', ...runs.map(r => r.workId)),
    judgments: c.store.all('SELECT id,work,role,status FROM role_launches WHERE work IN (?,?)', ...runs.map(r => r.workId)),
    postAttempts: f.requests.filter(r => r.method === 'POST').length, nativeRows: f.rows,
}));
}finally`);
        files.agent = await write('agent/consumer.test.mjs', agent);
        await fs.writeFile(path.join(root, 'adaptations.json'), JSON.stringify(evidence, null, 2));
        await run('actual-native-sdk-agent', ['--import', files.guard, '--test', files.agent]);
        evidence.agentPublication = JSON.parse(await fs.readFile(agentResult, 'utf8'));
        assert.equal(evidence.ownerPublication.postAttempts, 1);
        assert.equal(evidence.agentPublication.postAttempts, 2);
        assert.equal(evidence.agentPublication.judgments.length, 2);
        assert.ok(evidence.agentPublication.judgments.every(j => j.role === 'adjudicator' && j.status === 'COMPLETE'));

        const workIds = [
            evidence.ownerPublication.prepared.workId,
            evidence.ownerConfiguration.applied.workId,
            ...evidence.agentPublication.works,
        ];
        evidence.after = await readLedger('after', 'retained-actual-live-ledger', { workIds });
        assert.equal(evidence.after.activeRuns, 0);
        assert.equal(await fs.realpath(evidence.after.runtimeNode), await fs.realpath(node));
        await assertCurrentBinding(target);
        evidence.status = 'PASSED OWNED INSTALLED NORMAL A';
    } catch (error) {
        evidence.status = 'FAILED; retained for diagnosis, no state reset';
        evidence.error = String(error.message);
        throw error;
    } finally {
        await retain(evidence, process.env.GITJIG_INSTALLED_NORMAL_PUBLICATION_RECEIPT);
    }
});
