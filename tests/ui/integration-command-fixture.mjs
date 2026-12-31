import assert from 'node:assert/strict';
import {repositoryCommands} from '../../dist/ui/repository-commands.js';

// Surface the original selection or admission error if the operation ends
// before reaching the step the test intends to interrupt.
export async function waitForStep(pending, entered) {
    const reached = await Promise.race([entered.then(() => true), pending.then(() => false)]);
    assert.ok(reached, 'Operation finished before the expected step');
}

// A failed admission can leave its peer waiting at the barrier. Always let
// both operations finish before tearing down the shared controller.
export async function settleAtBarrier(tasks, entered, release) {
    let results;
    try {
        await waitForStep(Promise.race(tasks), entered);
    } finally {
        release();
        results = await Promise.allSettled(tasks);
    }
    return results;
}

export function readCommand(f,choices,inputs=[],extra={}){const {acceptReviewPages=false,...overrides}=extra,shown=[],ui=repositoryCommands({controller:f.c,isCurrent:()=>true,choose:async(title,rows)=>{const next=choices.shift();if(typeof next==='function')return next(title,rows);if(next===undefined)return;const pick=rows.find(row=>row.startsWith(next))??(['local-git','github-existing-ref'].includes(next)?rows.find(row=>row.includes(' · '+next+' · ')):undefined);assert.ok(pick,'Missing '+next+' in '+JSON.stringify(rows));return pick;},input:async()=>inputs.shift(),show:async(title,text,primary)=>{shown.push({title,text});if(acceptReviewPages===true||typeof acceptReviewPages==='function'&&acceptReviewPages(title))await primary?.run();},notice(){},...overrides});return {shown,ui,run:()=>ui.commands[0].run('',f.conversation)};}
export const pickLocalIntegration=(_title,rows)=>rows.find(row=>row.includes(' · local-git'));
export const choices=['Retained integrations','local-git','Reconcile original integration','Reconcile original receiver','Back without action','Back','Close'];
