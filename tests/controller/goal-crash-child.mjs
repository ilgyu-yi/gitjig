import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { selectControllerModel } from '../../dist/cli/selected-model.js';
import { wireResponse } from '../pi/provider-wire-fixture.mjs';
const cfg = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
const c = await openController({ installationHome: cfg.home }); process.env.TMPDIR = path.join(cfg.home, 'artifacts');
const conversation = c.createConversation(), goal = c.createGoal({
    endpoint: 'response', conversationId: conversation.conversationId, objective: 'Retain intent through a process crash',
    criteria: ['Attempt and spend are retained'], ...(cfg.review ? {turnLimit:2} : {})
});
if (cfg.automatic) {
    const { scripted } = await import('./effect-fixture.mjs');
    const capacity = c.ordinary.h.capacity, acquire = capacity.acquire.bind(capacity);
    const model = scripted(() => ({text: 'Continue to verification.'}));
    const pauses = cfg.automatic === 'missing reservation' ? 3 : cfg.automatic === 'retry' ? 1 : 0;
    let pause;
    capacity.acquire = async request => {
        const lease = await acquire(request);
        const view = c.inspectGoal(goal.goalId);
        if (view.startedAttempts < 2 || view.attempts.at(-1).runId !== request.runId) return lease;
        if (view.startedAttempts <= pauses + 1) {
            pause = c.pauseGoal({goalId: goal.goalId, expectedRevision: view.revision, reason: 'Pause before delivery'});
        } else {
            await fs.writeFile(cfg.entered, JSON.stringify(view));
            if (cfg.automatic === 'cancel in flight') {
                void c.pauseGoal({goalId: goal.goalId, expectedRevision: view.revision, cancel: true, reason: 'End the automatic turn'});
                if (c.inspectGoal(goal.goalId).state !== 'CANCELLED') throw Error('Cancellation did not commit');
            }
            process.kill(process.pid, 'SIGKILL');
        }
        return lease;
    };
    c.startGoal({goalId: goal.goalId, expectedRevision: goal.revision, model});
    let stopped = await c.waitGoal(goal.goalId);
    while (pause) {
        const paused = await pause;
        pause = undefined;
        c.startGoal({goalId: goal.goalId, expectedRevision: paused.revision, model});
        stopped = await c.waitGoal(goal.goalId);
    }
    throw Error('Expected interruption before the automatic prompt, got ' + stopped.state);
}
const replies = cfg.review ? [
    {tool:{name:'goal_progress',arguments:{disposition:'propose-completion',plan:'Inspect',nextAction:'Review',reason:'Fixture answer',resultIds:[]}}},
    {text:'Fixture answer'},
    {tool:{name:'goal_review',arguments:{verdict:'reject',reason:'Missing proof',findings:[{criterion:0,description:cfg.review}],resolvedFindingIds:[]}}}
] : [];
globalThis.fetch = async (_url, init) => {
    if (replies.length) return wireResponse('openai-completions', JSON.parse(init.body).model, replies.shift());
    await fs.writeFile(cfg.entered, JSON.stringify(c.inspectGoal(goal.goalId)));
    if (cfg.review) process.exit(73);
    return new Promise(() => {});
};
c.startGoal({ goalId: goal.goalId, expectedRevision: goal.revision, model: await selectControllerModel(cfg.profile, c) });
setInterval(() => {}, 1000);
