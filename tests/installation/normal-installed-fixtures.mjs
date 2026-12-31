import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installedQualificationModule } from './qualification-sidecar.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { installedSourceDigests } from './normal-installed-sources.mjs';

const checkout = fileURLToPath(new URL('../../', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

const controllerWorker = [
    'tests/normal-hosted/no-external.mjs',
    'tests/installation/normal-installed-trace.mjs',
];
const amendmentWorker = [
    ...controllerWorker,
    'tests/controller/check-amendment-fixture.mjs',
    'tests/workflow/current-verification-fixture.mjs',
];
const engineCase = [
    ...controllerWorker,
    'tests/installation/controller-case-worker.mjs',
    'tests/controller/effect-fixture.mjs',
    'tests/workflow/current-verification-fixture.mjs',
    'tests/runtime/profile.mjs',
    'tests/helpers/temporary-directory.mjs',
];

const sourceFiles = {
    'provider': new Set([
        'tests/pi/builtin-provider-profiles.test.mjs',
        'tests/controller/builtin-provider-ordinary.test.mjs',
        'tests/pi/provider-wire-fixture.mjs',
        'tests/normal-hosted/no-external.mjs',
        'tests/pi/owned-runtime-auxiliary-protocol.mjs',
        'tests/pi/claude-auxiliary-owned-child.mjs',
        'tests/pi/owned-runtime-auxiliary-eof-child.mjs',
        'tests/installation/installed-provider-guard.mjs',
    ]),
    'workflow': new Set([...amendmentWorker, 'tests/installation/workflow-worker.mjs']),
    'criteria-upgrade': new Set([...amendmentWorker, 'tests/installation/criteria-upgrade-worker.mjs']),
    'local-integration': new Set([
        ...engineCase,
        'tests/helpers/local-git.mjs',
        'tests/controller/local-integration-case.mjs',
        'tests/controller/local-integration-fixture.mjs',
        'tests/controller/assignment-steps-fixture.mjs',
    ]),
    'protection': new Set([...engineCase, 'tests/controller/protection-case.mjs']),
    'derived-reprepare': new Set([
        ...engineCase,
        'tests/controller/dirty-reprepare-case.mjs',
        'tests/platform/acceptance-fixture.mjs',
        'tests/platform/acceptance-git-fixture.mjs',
    ]),
    'contributions': new Set([...controllerWorker, 'tests/installation/contributions-worker.mjs']),
    'publication-crash': new Set([...controllerWorker, 'tests/installation/publication-crash-worker.mjs']),
    'publication': new Set([
        'tests/installation/normal-installed-ledger.mjs',
        'tests/normal-hosted/fixture.mjs',
        'tests/controller/configuration-fixture.mjs',
        'tests/normal-hosted/no-external.mjs',
        'tests/cli/no-sdk-loader.mjs',
        'tests/normal-hosted/cli-adapter.mjs',
        'tests/normal-hosted/cli.test.mjs',
        'tests/normal-hosted/agent-model.mjs',
        'tests/controller/effect-fixture.mjs',
        'tests/normal-hosted/agent.test.mjs',
        'tests/workflow/current-verification-fixture.mjs',
    ]),
    'integration': new Set([
        'tests/installation/normal-installed-ledger.mjs',
        'tests/installation/normal-installed-trace.mjs',
        'tests/cli/normal-hosted-integration.test.mjs',
        'tests/cli/normal-hosted-adapter.mjs',
        'tests/cli/normal-hosted-model.mjs',
        'tests/controller/hosted-core-fixture.mjs',
        'tests/controller/hosted-integration-fixture.mjs',
        'tests/controller/effect-fixture.mjs',
        'tests/normal-hosted/no-external.mjs',
        'tests/cli/no-sdk-loader.mjs',
        'tests/workflow/current-verification-fixture.mjs',
    ]),
    'agent-integration': new Set([
        'tests/installation/normal-installed-ledger.mjs',
        'tests/installation/normal-installed-trace.mjs',
        'tests/controller/normal-landing-agent.test.mjs',
        'tests/controller/hosted-core-fixture.mjs',
        'tests/controller/hosted-integration-fixture.mjs',
        'tests/controller/effect-fixture.mjs',
        'tests/normal-hosted/no-external.mjs',
        'tests/workflow/current-verification-fixture.mjs',
    ]),
};

export const installedFixtureLanes = Object.freeze(Object.keys(sourceFiles));

export function installedFixtureIO({ lane, root, originals, generated, substitutions }) {
    const allowed = sourceFiles[lane];
    assert.ok(allowed, 'Unknown installed fixture lane');
    return {
        sources: [...allowed],
        async read(file) {
            assert.ok(allowed.has(file), 'Fixture is not in the reviewed ' + lane + ' roster: ' + file);
            const bytes = await fs.readFile(path.join(checkout, file));
            originals[file] = sha(bytes);
            assert.equal(originals[file], installedSourceDigests[file], 'Reviewed fixture changed: ' + file);
            return bytes.toString('utf8');
        },
        async write(relative, contents) {
            const file = path.join(root, relative);
            await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
            await fs.writeFile(file, contents, { mode: 0o600 });
            generated[relative] = sha(contents);
            return file;
        },
        replace(label, contents, from, to, expected = 1) {
            const parts = contents.split(from), count = parts.length - 1;
            if (expected === null)
                assert.ok(count > 0, 'Required adaptation absent: ' + label);
            else
                assert.equal(count, expected, 'Exact adaptation count: ' + label);
            substitutions.push({ label, from, to, count });
            return parts.join(to);
        },
    };
}

/** Keep a space in the harness path to exercise quoting. The installed home owns engine input. */
export async function installedFixtureRoot() {
    const root = path.join(await temporaryDirectory('installed'), 'normal operations');
    await fs.mkdir(path.join(root, '.runtime-fixtures'), { recursive: true, mode: 0o700 });
    return root;
}

export async function readIntegrationConsumer({ read, replace }, root) {
    const text = await read('tests/cli/normal-hosted-integration.test.mjs');
    return replace('consumer private receiver directory', text,
        "import { runtimeFixtureRoot } from '../runtime/profile.mjs';",
        'const runtimeFixtureRoot = async () => ' + JSON.stringify(path.join(root, '.runtime-fixtures')) + ';');
}

export async function copyEffectFixture({ read, write, replace }, relative, sdk) {
    const text = replace('bind report producer to installed SDK', await read('tests/controller/effect-fixture.mjs'),
        "'@earendil-works/pi-ai/compat'", JSON.stringify(sdk));
    const contents = replace('bind reviewed verification fixture', text,
        "'../workflow/current-verification-fixture.mjs'", "'./current-verification-fixture.mjs'");
    const verification = await read('tests/workflow/current-verification-fixture.mjs');
    await write(path.join(path.dirname(relative), 'current-verification-fixture.mjs'), verification);
    return write(relative, contents);
}

export async function copyHostedFixtures(io, { payload, home, projectId, repository, repositoryId, repositoryNodeId }) {
    const { read, write, replace } = io;
    const url = file => pathToFileURL(path.join(payload, file)).href;
    await copyEffectFixture(io, 'effect-fixture.mjs', url('node_modules/@earendil-works/pi-ai/dist/compat.js'));

    let native = await read('tests/controller/hosted-integration-fixture.mjs');
    native = replace('native fixture uses installed effects', native, "'../../dist/effects/index.js'", JSON.stringify(url('dist/effects/index.js')));
    native = replace('native repository paths', native, 'owner/repo', 'owner/' + repository, 14);
    native = replace('native repository regex paths', native, 'owner\\/repo', 'owner\\/' + repository, 2);
    native = replace('native repository name', native, "name:'repo'", 'name:' + JSON.stringify(repository));
    native = replace('native target repository', native, "repository:'repo'", 'repository:' + JSON.stringify(repository));
    native = replace('native target repository ID', native, 'repositoryId:9', 'repositoryId:' + repositoryId);
    native = replace('native REST repository ID', native, 'id:9,', 'id:' + repositoryId + ',');
    native = replace('native repository node IDs', native, "'R9'", JSON.stringify(repositoryNodeId), 3);
    await write('hosted-integration-fixture.mjs', native);

    let subject = await read('tests/controller/hosted-core-fixture.mjs');
    subject = replace('subject uses installed Controller', subject, "'../../dist/controller/index.js'", JSON.stringify(url('dist/controller/index.js')));
    subject = replace('subject uses installed qualification sidecar', subject, "'../../.qualification/controller-testing.js'", JSON.stringify(installedQualificationModule(payload, 'controller-testing.js')));
    subject = replace('subject uses retained installed home', subject, "home=path.join(native.root,'home')", 'home=' + JSON.stringify(home));
    subject = replace('subject uses fresh project namespace', subject, "'P'", JSON.stringify(projectId), 3);
    subject = replace('subject uses exact repository', subject, "repository:'repo'", 'repository:' + JSON.stringify(repository));
    subject = replace('subject uses exact repository ID', subject, 'repositoryId:9', 'repositoryId:' + repositoryId);
    subject = replace('subject uses exact repository node ID', subject, "repositoryNodeId:'R9'", 'repositoryNodeId:' + JSON.stringify(repositoryNodeId));
    await write('hosted-core-fixture.mjs', subject);
}
