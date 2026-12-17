import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {uiText} from '../../dist/ui/i18n.js';
import {defaultGoalTurns} from '../../dist/controller/goal-allowance.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const execute = promisify(execFile);
const generated = 'Continue the retained goal. Plan, execute, verify and replan as needed. Use goal_status and goal_progress; do not stop at a progress-only reply. All original task/authority gates remain applicable.';
const internalLead = 'Continue the retained goal';
const paste = value => '\x1b[200~' + value + '\x1b[201~';

for (const [locale, columns] of [['en', 40], ['ko', 80]]) {
    test(`generated goal author entries use localized cards in live and cold history · ${locale} · ${columns}`, {timeout:24000}, async t => {
        const root = await temporaryDirectory('goal-generated-input');
        let passed = false;
        t.after(async () => {
            if (passed && process.env.GITJIG_RETAIN_UI_FIXTURE !== '1') await fs.rm(root, {recursive:true,force:true});
            else t.diagnostic('Retained generated goal input ' + root);
        });
        const text = (key, args) => uiText(locale, key, args);
        const prior = locale === 'ko' ? '원래 설계를 유지해 주세요' : 'Keep the prior design';
        const ordinaryReply = locale === 'ko' ? '원래 설계를 확인했습니다.' : 'I found the prior design.';
        const objective = locale === 'ko' ? '새 설계 목표 확인' : 'Check the new design';
        const question = locale === 'ko' ? '어떤 색을 확인할까요?' : 'Which color should I check?';
        const continueReply = locale === 'ko' ? '다음 선택지를 확인합니다.' : 'I will check the next choice.';
        const unsent = '  Unsent note 한글  ';
        const started = text('pane.goalStarted',{objective}), continued = text('pane.goalContinued',{objective});
        const held = [
            {sql:'SELECT state FROM goals',rows:[['WAITING_INPUT']]},
            {sql:'SELECT COUNT(*) FROM goal_attempts WHERE kind=?',params:['author'],rows:[[2]]},
            {sql:'SELECT COUNT(*) FROM runs WHERE phase=?',params:['SETTLED'],rows:[[3]]},
        ];
        const transcript = {editorFocused:true,contains:[started,continued,prior,ordinaryReply,question],excludes:[internalLead]};

        async function launch(label, steps, reopen) {
            const file = path.join(root, label + '.json');
            const receipt = path.join(root, label + '.result.json');
            const observation = file + '.frame', output = file + '.terminal';
            await fs.writeFile(file, JSON.stringify({root, locale, reopen, receipt, ordinaryReply, question, continueReply,
                command:[process.execPath,'--import','./tests/ui/inspection-pty-observer.mjs','./tests/ui/goal-generated-input-child.mjs',file],
                env:{HOME:root,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',
                    LANG:locale === 'ko' ? 'ko_KR.UTF-8' : 'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation},
                database:path.join(root,'home/state/controller.sqlite'),observation,output,steps,columns,rows:32,
                timeoutSeconds:9,noForceKill:true}), {mode:0o600});
            const {stdout} = await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:11000,maxBuffer:2**20});
            const result = JSON.parse(stdout);
            assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
            const outputText = await fs.readFile(output,'utf8');
            assert.ok(!outputText.includes(internalLead),'Generated coordination text must stay out of the terminal transcript');
            const frame = JSON.parse(await fs.readFile(output+'.frame-'+(steps.length-1)+'.json','utf8'));
            const chrome = frame.frame.slice(0,4).join('\n');
            assert.match(chrome,new RegExp(prior),'Original owner text still provides the conversation title');
            return JSON.parse(await fs.readFile(receipt,'utf8'));
        }

        const live = await launch('live',[
            {wait:'Ctrl+G',send:paste(prior)+'\r'},
            {wait:ordinaryReply,queries:[{sql:'SELECT COUNT(*) FROM runs WHERE phase=?',params:['SETTLED'],rows:[[1]]}],send:'/goal create\r'},
            {wait:text('goal.objectiveInput').split(' · ')[0],send:paste(objective)+'\r'},
            {wait:text('goal.criterionInput',{index:1}).split(' · ')[0],send:'Keep the selected design\r'},
            {wait:text('goal.saveDefault',{limit:defaultGoalTurns}),send:'\r'},
            {wait:text('goal.endpoint.choose').slice(0,16),send:text('goal.endpoint.response')+'\r'},
            {wait:text('goal.saved').split(' · ')[0],send:'/goal start\r'},
            {wait:'',queries:held,frame:{...transcript,draft:''},send:paste(unsent)},
            {wait:'',queries:held,frame:{...transcript,draft:unsent},send:'\x07q'},
        ]);
        assert.deepEqual(live.calls.map(call => call.goal),[false,true,true,true,true]);
        assert.deepEqual(live.calls[0].user,[prior]);
        assert.deepEqual(live.calls[1].user,[prior,generated]);
        assert.deepEqual(live.calls[3].user,[prior,generated,generated]);
        assert.deepEqual(live.messages.map(message => message.text),[prior,generated,generated]);
        assert.equal(new Set(live.messages.map(message => message.id)).size,3);
        assert.deepEqual(live.sources.map(row => [row.ordinal,row.state,row.text,row.raw,JSON.parse(row.origin).kind]),
            [[1,'CONSUMED',generated,generated,'goal-continuation'],[2,'CONSUMED',generated,generated,'goal-continuation']]);
        assert.equal(new Set(live.sources.map(row => row.id)).size,2);
        assert.equal(live.state,'WAITING_INPUT');
        assert.equal(live.attempts,2);
        assert.equal(live.draft.text,unsent);

        const cold = await launch('cold',[{wait:'',queries:held,frame:{...transcript,draft:unsent},send:'\x07q'}],live.id);
        assert.deepEqual(cold,{...live,calls:[]},'Read-only reopen keeps source, native history, allowance use and draft');
        passed = true;
    });
}
