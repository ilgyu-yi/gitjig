import { openController } from '../../dist/controller/index.js';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { configuredRuntimeProfile } from '../runtime/profile.mjs';

const [home, source, milestone, workId] = process.argv.slice(2);
process.channel.ref();
process.env.TMPDIR = path.join(home, 'artifacts');
const runtimeProfile = configuredRuntimeProfile();
const controller = await openController({ installationHome: home, runtimeProfile });
await controller.registerProject({ id: 'P', sourceRoot: source });

function announce(stage) {
    const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'));
    const row = db.prepare('SELECT id,work FROM runs ORDER BY rowid DESC LIMIT 1').get();
    db.close();
    process.send({ stage, workId: row.work, runId: row.id });
}

if (milestone === 'before-commit') controller.recordModelDispatch = function() {
    announce('before-commit');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
};
let sawPrior = false;
const definition = {
    baseUrl: 'http://unused.invalid',
    apiKey: 'fixture-only',
    api: 'fixture-api',
    models: [{
        id: 'fixture',
        name: 'fixture',
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 32000,
        maxTokens: 1000
    }],
    streamSimple(model, context) {
        if (milestone !== 'resume') {
            announce('provider-entered');
            return createAssistantMessageEventStream();
        }
        sawPrior = JSON.stringify(context).includes('F1 retained owner input before hard crash');
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
            const message = {
                role: 'assistant',
                content: [{ type: 'text', text: 'resumed native context' }],
                api: model.api,
                provider: model.provider,
                model: model.id,
                usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                stopReason: 'stop',
                timestamp: Date.now()
            };
            stream.push({ type: 'done', reason: 'stop', message });
            stream.end(message);
        });
        return stream;
    }
};
if (milestone === 'resume') {
    const result = await controller.resumeWork({ workId, model: { provider: 'crash-fixture', modelId: 'fixture', definition } });
    await new Promise((resolve, reject) => process.send({ stage: 'resumed', result, sawPrior }, error => error ? reject(error) : resolve()));
    await controller.close();
    process.disconnect();
} else await controller.startConversation({
    projectId: 'P',
    message: 'F1 retained owner input before hard crash',
    model: { provider: 'crash-fixture', modelId: 'fixture', definition }
});
