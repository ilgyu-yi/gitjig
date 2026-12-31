import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {configuredRuntimeProfile} from '../runtime/profile.mjs';
import {scripted} from './effect-fixture.mjs';

const [root, boundary] = process.argv.slice(2), home = path.join(root, 'home'), source = path.join(root, 'project');
process.env.TMPDIR = path.join(home, 'artifacts');
await mkdir(source);
const c = await openController({installationHome: home, runtimeProfile: configuredRuntimeProfile()});
await c.registerProject({id: 'P', sourceRoot: source});
const {conversationId} = c.createConversation({projectId: 'P'});
const model = scripted(() => ({text: 'Initial reply'}));
await c.queueConversationInput({conversationId, expectedGeneration: 0, text: 'Open the original conversation', mode: 'idle'});
const first = await c.runConversation({conversationId, model});
if (first.status !== 'delivered') throw Error('Initial conversation failed: ' + first.failure);

const stop = () => process.kill(process.pid, 'SIGKILL');
if (boundary === 'queued') c.capacity.pump = stop;
if (boundary === 'capturing') {
    const patch = c.patchRun.bind(c);
    c.patchRun = (id, phase, data) => {
        patch(id, phase, data);
        if (phase === 'CAPTURING') stop();
    };
}
if (boundary === 'running') {
    const observe = c.observeOperation.bind(c);
    c.observeOperation = (id, event) => {
        observe(id, event);
        if (event.type === 'bash_execution_update' && event.delta.includes('SHELL_ENTERED')) stop();
    };
}
await c.executeConversationBash({conversationId, expectedGeneration: 1, command: 'printf SHELL_ENTERED', excludeFromContext: true, model});
throw Error('Missed the requested shell boundary');
