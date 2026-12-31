import test from 'node:test';
import { bundleTimeoutMs, managedCaseMs, mergeProcedureMs } from './bundle-timeouts.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFixtureReceipts } from './fixture-receipts.mjs';
import { createHash } from 'node:crypto';
import { managedFixtureInputs, assertCurrentBuild, createManagedFixture, installedMergeRunner, prepareInstalledPreload } from './managed-installed-fixture.mjs';
import { installedQualification } from './qualification-sidecar.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Each real workflow gets its own activated home and process. The public Pi
// helper artifact root belongs to one application home for a process lifetime.
test('fresh owner installations observe a maintainer merge and refuse an incorrect candidate without sending a merge request', { timeout: managedCaseMs.ownerMerge }, async t => {
    const inputs = await managedFixtureInputs(), worlds = [], releases = [];
    for (const scenario of ['merge', 'recovery', 'refusal']) {
        const refused = scenario === 'refusal', recovery = scenario === 'recovery';
        const { root, releaseOnPass } = await createManagedFixture(t, inputs.shared, 'installed-owner-pr-merge-'),
            home = path.join(root, 'application'),
            harness = path.join(root, 'harness'),
            evidence = {
                status: 'PREPARED', root, home, refused, recovery, payloadId: inputs.built.payloadId,
                bundleReceipt: process.env.GITJIG_CLI_FINAL_BUILD_RECEIPT, sources: {}, generated: {},
                adaptations: [], runs: []
            };
        worlds.push(evidence);
        await fs.mkdir(harness, { mode: 0o700 });
        const env = {
            ...process.env, HOME: path.join(root, 'user'), TMPDIR: root, NODE_OPTIONS: '', NODE_PATH: '',
            PI_PACKAGE_DIR: '', GITJIG_RUNTIME_FIXTURE_ROOT: root, GITJIG_RETAIN_MERGE_FIXTURE: '1',
            GITJIG_OWNER_MERGE_RECOVERY: recovery ? '1' : '0',
            GITJIG_OWNER_MERGE_OUTCOME_FILE: path.join(root, 'owner-outcome.json'),
            GITJIG_OWNER_MERGE_REFUSAL_FILE: path.join(root, 'owner-refusal.json')
        };
        delete env.NODE_TEST_CONTEXT;
        await fs.mkdir(env.HOME, { mode: 0o700 });
        const run = installedMergeRunner(t, evidence, harness, env, 8 * 1024 * 1024);
        try {
            await run(path.join(inputs.built.destination, 'install'), ['activate', '--bundle', inputs.built.destination, '--home', home], 'activate', bundleTimeoutMs.activation);
            const payload = path.join(home, 'versions', inputs.built.payloadId),
                node = path.join(home, 'bootstrap/node'),
                installedURL = pathToFileURL(payload + path.sep).href,
                sidecar = installedQualification(payload);
            evidence.qualification = sidecar.record;
            assert.equal(JSON.parse(await fs.readFile(path.join(home, 'binding.json'), 'utf8')).payloadId, inputs.built.payloadId);
            const consumer = refused ? 'owner-landing-merge-refusal.test.mjs' : 'owner-landing-merge.test.mjs',
                files = [
                    'tests/controller/effect-fixture.mjs', 'tests/workflow/current-verification-fixture.mjs',
                    'tests/controller/hosted-core-fixture.mjs',
                    'tests/controller/hosted-integration-fixture.mjs', 'tests/platform/merge-fixture.mjs',
                    'tests/platform/policy-fixture.mjs', 'tests/ui/integration-command-fixture.mjs',
                    'tests/controller/' + consumer
                ];
            for (const source of files) {
                let text = await fs.readFile(source, 'utf8');
                evidence.sources[source] = sha(text);
                const edits = [];
                function replace(from, to, count = 1) {
                    assert.equal(text.split(from).length - 1, count, 'Exact owner installed adaptation ' + source + ' ' + from);
                    text = text.split(from).join(to);
                    edits.push({ from, to, count });
                }
                text = text.replace(/(['"])\.\.\/\.\.\/dist\/([^'"\n]+)\1/g, (_, quote, relative) => {
                    const target = pathToFileURL(path.join(payload, 'dist', relative)).href;
                    edits.push({ from: '../../dist/' + relative, to: target });
                    return quote + target + quote;
                });
                text = text.replace(/(['"])\.\.\/\.\.\/\.qualification\/([^'"\n]+)\1/g, (_, quote, name) => {
                    const target = sidecar.url(name);
                    edits.push({ from: '../../.qualification/' + name, to: target });
                    return quote + target + quote;
                });
                if (text.includes("'@earendil-works/pi-ai/compat'")) replace("'@earendil-works/pi-ai/compat'", JSON.stringify(pathToFileURL(path.join(payload, 'node_modules/@earendil-works/pi-ai/dist/compat.js')).href));
                if (source.endsWith('/effect-fixture.mjs')) replace("'../workflow/current-verification-fixture.mjs'", "'./current-verification-fixture.mjs'");
                if (source.endsWith('/hosted-core-fixture.mjs')) replace("home=path.join(native.root,'home')", 'home=' + JSON.stringify(home));
                if (source.endsWith('/' + consumer)) {
                    replace("'../platform/merge-fixture.mjs'", "'./merge-fixture.mjs'");
                    replace("'../ui/integration-command-fixture.mjs'", "'./integration-command-fixture.mjs'");
                }
                assert.equal(text.includes('../../dist/'), false);
                assert.equal(text.includes('../../.qualification/'), false);
                const target = path.join(harness, path.basename(source));
                await fs.writeFile(target, text, { mode: 0o600 });
                evidence.generated[path.basename(source)] = sha(text);
                evidence.adaptations.push({ source, edits });
            }
            const guard = path.join(harness, 'no-external.mjs'),
                trace = path.join(harness, 'trace.mjs');
            await fs.copyFile('tests/normal-hosted/no-external.mjs', guard);
            evidence.sources['tests/normal-hosted/no-external.mjs'] = sha(await fs.readFile(guard));
            await prepareInstalledPreload(trace, 'managed-trace.mjs', { kind: 'merge', root, payload });
            env.TMPDIR = path.join(home, 'artifacts');
            await run(node, ['--import', trace, '--import', guard, '--test', '--test-concurrency=1', path.join(harness, consumer)], refused ? 'actual-owner-refusal' : 'actual-owner-merge', mergeProcedureMs);
            const traceFiles = (await fs.readdir(root)).filter(name => name.startsWith('loaded-modules.json.'));
            evidence.trace = {
                processes: await Promise.all(traceFiles.map(async file => ({ file, ...JSON.parse(await fs.readFile(path.join(root, file), 'utf8')) })))
            };
            assert.ok(evidence.trace.processes.length);
            for (const process of evidence.trace.processes) {
                assert.equal(await fs.realpath(process.node), await fs.realpath(node));
                assert.ok(process.loaded.every(url => url.startsWith(installedURL)));
            }
            evidence.trace.loaded = [...new Set(evidence.trace.processes.flatMap(process => process.loaded))].sort();
            for (const required of [
                '/dist/controller/merge.js', '/dist/ui/merge-start-browser.js', '/dist/ui/merge-browser.js',
                '/node_modules/@earendil-works/pi-coding-agent/'
            ]) assert.ok(evidence.trace.loaded.some(url => url.includes(required)), required);
            evidence.outcome = JSON.parse(await fs.readFile(refused ? env.GITJIG_OWNER_MERGE_REFUSAL_FILE : env.GITJIG_OWNER_MERGE_OUTCOME_FILE, 'utf8'));
            assert.equal(evidence.outcome.puts, 0, 'Only the fixture maintainer merges the reviewed PR');
            if (!refused) assert.equal(evidence.outcome.recovery, recovery);
            const snapshot = path.join(harness, 'snapshot.mjs');
            await fs.writeFile(
                snapshot,
                `import{DatabaseSync}from'node:sqlite';import{createHash}from'node:crypto';const db=new DatabaseSync(${JSON.stringify(path.join(home, 'state/controller.sqlite'))},{readOnly:true});try{const tables=['works','sources','runs','budgets','effect_operations','effect_delegations','effect_receipts','check_runs','role_launches','change_state'];console.log(createHash('sha256').update(JSON.stringify(tables.map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()))).digest('hex'));}finally{db.close();}`
            );
            const before = (await run(node, [snapshot], 'before-cli-reads')).stdout.trim(),
                listed = JSON.parse((await run(path.join(home, 'gitjig'), ['merge', 'list'], 'merge-list')).stdout);
            assert.equal(listed.operations.length, refused ? 0 : 1);
            if (!refused) {
                assert.equal(listed.operations[0].operationId, evidence.outcome.original);
                assert.equal(listed.operations[0].view.phase, 'CONFIRMED');
                const observed = JSON.parse((await run(path.join(home, 'gitjig'), ['merge', 'inspect', '--operation', evidence.outcome.original], 'merge-inspect')).stdout);
                assert.equal(observed.operationId, evidence.outcome.original);
                assert.equal(observed.workId, evidence.outcome.workId);
                assert.equal(observed.transportOutcome, null);
                assert.equal(observed.observedOutcome, 'merged-candidate-matches');
                assert.equal(observed.headCommit, evidence.outcome.head);
                assert.equal(observed.ownerHandoff.tree, evidence.outcome.tree);
                assert.equal(observed.mergedCommit, evidence.outcome.actual);
                assert.ok(evidence.outcome.selectedCheckIds.length);
                assert.ok(evidence.outcome.reviewRun);
                if (recovery) {
                    assert.ok(evidence.outcome.events.some(row => row.title.startsWith('Original PR merge renewal retained')));
                    assert.ok(evidence.outcome.events.some(row => row.title.startsWith('Original PR merge reauthorization retained')));
                }
            }
            const after = (await run(node, [snapshot], 'after-cli-reads')).stdout.trim();
            assert.equal(after, before);
            evidence.publicReads = { before, after };
            await assertCurrentBuild(inputs.built);
            evidence.status = refused ? 'PASSED ACTUAL INSTALLED OWNER CHECK REFUSAL' : 'PASSED ACTUAL INSTALLED OWNER PUBLICATION AND MAINTAINER MERGE OBSERVATION' + (recovery ? ' WITH ORIGINAL EPOCH RECOVERY' : '');
            await writeFixtureReceipts(t.signal, [[path.join(root, 'receipt.json'), evidence]]);
            releases.push(releaseOnPass);
        } catch (error) {
            evidence.status = 'FAILED; preserve exact installed owner world';
            evidence.error = String(error);
            await fs.writeFile(path.join(root, 'receipt.json'), JSON.stringify(evidence, null, 2), { mode: 0o600 });
            throw error;
        }
    }
    if (process.env.GITJIG_INSTALLED_OWNER_MERGE_RECEIPT) {
        await writeFixtureReceipts(t.signal, [[process.env.GITJIG_INSTALLED_OWNER_MERGE_RECEIPT, {
            scope: 'Separate owner installations with the installed SDK, real checks, controlled model responses and HTTPS Git fixtures. Credentials and maintainer actions are local to the fixtures.',
            worlds,
        }]]);
    } else if (process.env.GITJIG_RETAIN_MERGE_FIXTURE !== '1') {
        for (const release of releases) release();
    }
});
