import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { subject } from './merge-controller-fixture.mjs';

test('interrupted merge producer recovery settles allowance, run and operation together', async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-merge-recovery-'))), home = path.join(root, 'home'), source = path.join(root, 'source');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.mkdir(source); await fs.writeFile(path.join(source, 'consumer.txt'), 'merge recovery');
    const c = await openController({ installationHome: home });
    try {
        await c.registerProject({ id: 'P', sourceRoot: source });
        const { workId } = await c.beginChange({ projectId: 'P', request: 'Merge recovery fixture' }), s = c.store, work = s.one('SELECT * FROM works WHERE id=?', workId);
        // Controlled ledger premise: a merge HTTP producer died holding one reservation while its operation was INVOKING.
        const repository = { owner: 'owner', repository: 'repo', repositoryId: 9, repositoryNodeId: 'R9', visibility: 'public' };
        const target = { ...repository, host: 'github.com', ref: 'refs/heads/main' };
        s.run('INSERT INTO effect_targets VALUES (?,?,?)', 'T', 'P', JSON.stringify({ kind: 'github-merge',
            repository, target, identity: { target: repository, baseRef: 'main' } }));
        s.run('INSERT INTO effect_delegations VALUES (?,?,?,?,?)', 'G', workId, 'T', 1, JSON.stringify({
            kind: 'github-merge', mode: 'ordinary', projectId: 'P', scope: 'work' }));
        s.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)', 'M1', workId, 'T', 'G', 'INVOKING', JSON.stringify({
            kind: 'github-merge', evidence: { workId }, headCommit: 'a'.repeat(40) }));
        s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', 'MR1', workId, work.epoch, work.generation, 'RUNNING',
            path.join(home, 'state'), 'reserved', JSON.stringify({ kind: 'merge-http', phase: 'dispatch', operationId: 'M1' }));
        s.run("UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind='execution'", work.lineage);
        const ledger = () => [s.all('SELECT kind,reserved,consumed FROM budgets WHERE lineage=? ORDER BY kind', work.lineage).map(r => ({ ...r })), { ...s.one('SELECT phase,reservation FROM runs WHERE id=?', 'MR1') }, s.one('SELECT phase FROM effect_operations WHERE id=?', 'M1').phase];
        const before = ledger(), merges = c.effects.merges, host = merges.h, patchRun = host.patchRun;
        host.patchRun = () => { throw Error('CONTROLLED_RECOVERY_WRITE_FAILURE'); };
        assert.throws(() => merges.recoverRun(s.one('SELECT * FROM runs WHERE id=?', 'MR1')), /CONTROLLED_RECOVERY_WRITE_FAILURE/);
        assert.deepEqual(ledger(), before);
        host.patchRun = patchRun;
        merges.recoverRun(s.one('SELECT * FROM runs WHERE id=?', 'MR1'));
        const [budgets, run, phase] = ledger();
        assert.equal(budgets.find(b => b.kind === 'execution').reserved, before[0].find(b => b.kind === 'execution').reserved - 1);
        assert.deepEqual(run, { phase: 'INTERRUPTED', reservation: 'consumed' }); assert.equal(phase, 'UNKNOWN');
    } finally { await c.close(); }
});

for (const damage of ['operation JSON', 'operation evidence', 'run JSON']) {
    test('restart holds an interrupted merge with unavailable ' + damage + ' and leaves unrelated work usable', async t => {
        const f = await subject(t);
        f.grant();
        const prepared = await f.c.prepareOwnerMerge(f.workId, f.targetId, f.branchOperationId);
        const s = f.c.store;
        const run = s.one("SELECT * FROM runs WHERE work=? AND json_extract(data,'$.kind')='merge-http'", f.workId);
        const original = s.one('SELECT * FROM effect_operations WHERE id=?', prepared.operationId);
        const unrelated = f.c.createConversation().conversationId;
        const data = JSON.parse(run.data);
        delete data.cleanup;
        const runData = damage === 'run JSON' ? '{' : JSON.stringify(data);
        const operationData = damage === 'operation JSON' ? '{' : damage === 'operation evidence'
            ? JSON.stringify({...JSON.parse(original.data), evidence: null}) : original.data;
        s.tx(() => {
            s.run("UPDATE runs SET phase='RUNNING',reservation='reserved',data=? WHERE id=?", runData, run.id);
            s.run('UPDATE effect_operations SET data=? WHERE id=?', operationData, original.id);
            s.run("UPDATE budgets SET consumed=consumed-1,reserved=reserved+1 WHERE lineage=? AND kind='execution'", f.workId);
        });
        const budget = {...s.one("SELECT * FROM budgets WHERE lineage=? AND kind='execution'", f.workId)};
        const requests = f.native.requests.length;
        await f.c.close();
        const reopened = await openController({ installationHome: f.home });
        t.after(() => reopened.close());
        assert.equal(reopened.inspectConversation(unrelated).conversationId, unrelated);
        assert.ok(reopened.createConversation().conversationId);
        assert.deepEqual({...reopened.store.one('SELECT phase,reservation,data FROM runs WHERE id=?', run.id)},
            { phase: 'UNKNOWN', reservation: 'reserved', data: runData });
        assert.deepEqual({...reopened.store.one('SELECT * FROM effect_operations WHERE id=?', original.id)},
            {...original, data: operationData});
        assert.deepEqual({...reopened.store.one("SELECT * FROM budgets WHERE lineage=? AND kind='execution'", f.workId)}, budget);
        assert.equal(f.native.requests.length, requests);
        assert.equal(f.native.puts(), 0);
        f.native.pass();
    });
}
