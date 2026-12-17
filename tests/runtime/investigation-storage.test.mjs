import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fixture, until} from './start-cancellation-fixture.mjs';

test('an investigation cannot deliver a late response after its storage scope stops', {timeout: 14000}, async t => {
    const {openController} = await import('../../dist/controller/index.js');
    const {scripted} = await import('../controller/effect-fixture.mjs');
    const {createAssistantMessageEventStream} = await import('@earendil-works/pi-ai/compat');
    const f = await fixture(t, 'shell');
    const {dockerBinary, dockerContext, image, workRoot} = f.options;
    const home = path.join(f.root, 'home');
    const controller = await openController({installationHome: home, runtimeProfile: {dockerBinary, dockerContext, image}});
    const previousTemp = process.env.TMPDIR, statfs = fs.statfs;
    let depleted = false, sampled = false, requests = 0;
    const sample = t.mock.method(fs, 'statfs', async (file, options) => {
        const result = await statfs(file, options);
        if (!depleted || !file.startsWith(path.join(home, 'inputs') + path.sep)) return result;
        sampled = true;
        return {...result, bavail: 0n};
    });
    try {
        await controller.registerProject({id: 'project', sourceRoot: workRoot});
        process.env.TMPDIR = path.join(home, 'artifacts');
        const model = scripted(() => ({text: 'Late fixture response'}));
        const respond = model.definition.streamSimple.bind(model.definition);
        model.definition.streamSimple = (selected, context, options) => {
            requests++;
            depleted = true;
            const stream = createAssistantMessageEventStream();
            void (async () => {
                const message = await respond(selected, context, options).result();
                try { await until(async () => (await f.log()).some(row => row.command === 'rm')); }
                catch (error) {
                    const failed = {...message, stopReason: 'error', errorMessage: String(error)};
                    stream.push({type: 'error', reason: 'error', error: failed});
                    stream.end(failed);
                    return;
                }
                stream.push({type: 'done', reason: 'stop', message});
                stream.end(message);
            })();
            return stream;
        };
        const result = await controller.startConversation({projectId: 'project', message: 'Inspect the captured project.', model});
        assert.equal(requests, 1, result.stderr);
        assert.equal(sampled, true);
        assert.equal(result.cleanup, 'removed');
        assert.equal(result.status, 'unavailable');
        assert.match(result.stderr, /SCOPE_DISK_LIMIT/);
        assert.equal(result.stdout, '');
        const work = controller.inspectWork(result.workId);
        assert.equal(work.state, 'BLOCKED');
        assert.deepEqual([work.allowance.consumed, work.allowance.reserved], [1, 0]);
    } finally {
        sample.mock.restore();
        if (previousTemp === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previousTemp;
        await controller.close();
    }
    f.pass();
});
