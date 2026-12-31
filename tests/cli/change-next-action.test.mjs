import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {parseInvocation} from '../../dist/cli/arguments.js';
import {changeNextAction, isRecordedChangeStageSelector} from '../../dist/controller/change-next-action.js';

test('only the exact source-fit selector becomes guidance for the original task', () => {
    const next = recorded => changeNextAction('original', 'ACTIVE', 'BLOCKED', recorded);
    assert.ok(isRecordedChangeStageSelector('source-fit'));
    assert.match(next('source-fit'), /\/result original.*owner input.*\/work original/);
    const diagnostic = 'source-fit evidence is missing. Restore the exact original record.';
    assert.equal(isRecordedChangeStageSelector(diagnostic), false);
    assert.equal(next(diagnostic), diagnostic);
    assert.match(changeNextAction('original', 'CANCELLED', 'BLOCKED', 'source-fit'), /^Work is cancelled/);
});

test('public prepared and cancelled work advertise supported original-work recovery', {timeout: 10000}, async t => {
    const root = await temporaryDirectory('cli-change-next-action'), home = path.join(root, 'home'), project = path.join(root, 'project');
    let passed = false;
    t.after(async () => {if (passed) await fs.rm(root, {recursive: true, force: true}); else t.diagnostic('Retained next-action journey: ' + root);});
    await fs.mkdir(project); await fs.writeFile(path.join(project, 'source.txt'), 'Original requested source\n');
    const execute = promisify(execFile), entry = process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js');
    const run = async (...args) => JSON.parse((await execute(process.execPath, [entry, ...args, '--home', home], {
        env: {...process.env, HOME: root, TMPDIR: root, NODE_OPTIONS: '', NODE_PATH: ''}, timeout: 5000,
    })).stdout);
    await run('project', 'register', '--id', 'P', '--root', project);
    const prepared = await run('change', 'prepare', '--project', 'P', '--message', 'Preserve this original request through cancellation');
    const id = prepared.workId;
    assert.equal(prepared.recordedNextAction, 'planChange');
    assert.match(prepared.nextAction, new RegExp('change resume --work ' + id));
    assert.match(prepared.nextAction, /model configuration and execution runtime/);
    assert.equal(parseInvocation(['change', 'resume', '--work', id]).command, 'change resume');
    // The old advertised operation really is unsupported; do not add an alias
    // that bypasses normal resume admission to make the allegation disappear.
    await assert.rejects(run('planChange'), error => error.code === 2 && /Unknown command/.test(error.stderr));
    const before = await run('work', 'inspect', '--work', id);
    await run('work', 'cancel', '--work', id);
    const cancelled = await run('change', 'inspect', '--work', id);
    assert.equal(cancelled.state, 'CANCELLED');
    assert.equal(cancelled.recordedNextAction, 'planChange');
    assert.match(cancelled.nextAction, /^Work is cancelled; execution is stopped/);
    assert.match(cancelled.nextAction, new RegExp('change resume --work ' + id));
    assert.match(cancelled.nextAction, /settlement.*holds.*model\/runtime.*allowance/);
    assert.equal(cancelled.candidateVersion, null);
    assert.deepEqual(cancelled.execution, prepared.execution);
    assert.deepEqual(cancelled.resolution, prepared.resolution);
    const after = await run('work', 'inspect', '--work', id);
    assert.deepEqual(after.source, before.source);
    assert.deepEqual(after.requirements, before.requirements);
    // A cold CLI read reports the same stop and never dispatches a role.
    assert.deepEqual(await run('change', 'inspect', '--work', id), cancelled);
    assert.deepEqual(cancelled.launches, []);
    await fs.symlink(path.join(root,'outside-capture'),path.join(project,'external-link'));
    await assert.rejects(run('change','prepare','--project','P','--message','Retain the refused capture'), error => {
        assert.equal(error.code,2);
        const refused=JSON.parse(error.stdout);
        assert.equal(refused.recordedNextAction,'capture');
        assert.equal(refused.candidateVersion,null);
        assert.match(refused.nextAction,new RegExp('change resume --work '+refused.workId));
        assert.ok(refused.blocked.length);
        return true;
    });
    passed = true;
});
