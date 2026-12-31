/** Real CLI and persisted legacy data; construction of an old C193 diagnostic
 * is controlled. The separate public Goal regression produces fresh C193. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { managementCaseMs, managementCli } from './management-cli.mjs';
import { DatabaseSync } from 'node:sqlite';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { changeBlockerText } from '../../dist/controller/change-next-action.js';

test('C193 legacy diagnostics reach compact details and inspect CLI with supported guidance and unchanged stored evidence', { timeout: managementCaseMs.scope }, async t => {
    const root = await temporaryDirectory('C193-cli-guidance'),
        home = path.join(root, 'home'),
        project = path.join(root, 'project');
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained C193 CLI evidence ' + root);
    });
    await fs.mkdir(project);
    await fs.writeFile(path.join(project, 'file.txt'), 'Original controlled source\n');
    const run = managementCli(t, root, { maxBuffer: 4 * 2 ** 20 });
    await run('project', 'register', '--id', 'P', '--root', project);
    const prepared = await run('change', 'prepare', '--project', 'P', '--message', 'Preserve original source and repair scope guidance'),
        work = prepared.workId;
    const legacy = 'Accepted source scope change requires fresh planning; resume this same work with planChange';
    for (const marker of [legacy, 'Error: ' + legacy]) {
        const original = [marker, 'Other retained diagnostic'];
        const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'));
        try {
            const row = db.prepare('SELECT data FROM change_state WHERE work=?').get(work), data = JSON.parse(row.data);
            db.prepare("UPDATE change_state SET phase='BLOCKED',data=? WHERE work=?").run(
                JSON.stringify({ ...data, blocked: original, resumeStage: 'plan', nextAction: 'planChange' }),
                work
            );
        } finally { db.close(); }
        const results = [
            await run('change', 'extend-resolution', '--work', work, '--units', '1', '--reason', 'Controlled finite CLI presentation case'),
            await run('change', 'extend-resolution', '--work', work, '--units', '1', '--reason', 'Controlled exact detailed CLI presentation case', '--details'),
            await run('change', 'inspect', '--work', work)
        ];
        assert.equal(results[0].format, 'change-status-v1');
        assert.ok(Array.isArray(results[1].launches));
        for (const value of results) {
            assert.deepEqual(value.recordedBlocked, original);
            assert.ok(value.blocked.some(reason => /source scope change.*fresh planning/.test(reason)));
            assert.ok(value.blocked.every(reason => !reason.includes('planChange')));
            assert.ok(!value.nextAction.includes('planChange'));
            assert.match(value.nextAction, new RegExp('change inspect --work ' + work));
            assert.match(value.nextAction, new RegExp('change resume --work ' + work));
            assert.match(value.nextAction, /model configuration.*execution runtime.*holds.*allowance/);
        }
        const cold = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
        try {
            const data = JSON.parse(cold.prepare('SELECT data FROM change_state WHERE work=?').get(work).data);
            assert.deepEqual(data.blocked, original);
            assert.equal(data.nextAction, 'planChange');
        } finally { cold.close(); }
    }
    for (const foreign of [legacy + ' extra', 'Foreign: ' + legacy, legacy.replace('planChange', 'otherMethod'), 'planChange']) assert.equal(changeBlockerText(foreign), foreign, 'Near matches are original evidence');
    for (const marker of [legacy, 'Error: ' + legacy]) assert.equal(changeBlockerText(changeBlockerText(marker)), changeBlockerText(marker));
    passed = true;
});
