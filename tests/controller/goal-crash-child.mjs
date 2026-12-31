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
