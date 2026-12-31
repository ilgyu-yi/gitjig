import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openController } from '../../dist/controller/index.js';
import { ApplicationModels } from '../../dist/app/models.js';
import { ApplicationAccounts } from '../../dist/app/accounts.js';
import { ApplicationStartup } from '../../dist/app/startup.js';
import { configuredRuntimeProfile, runtimeFixtureHome } from '../runtime/profile.mjs';
import { nodePreloads } from '../helpers/node-preloads.mjs';
import { wireResponse } from '../pi/provider-wire-fixture.mjs';
import { assignedWireReply } from '../pi/assigned-report-fixture.mjs';

test('the original task terminal starts a restored investigation once and continues its authorized wait after reopening', async t => {
    const { root, home } = await runtimeFixtureHome(t, 'queued-investigation-');
    const runtime = configuredRuntimeProfile(), source = path.join(root, 'P');
    const provider = 'owned-investigation', modelId = 'original', api = 'openai-completions';
    const request = 'Delegate one read-only investigation.', instructions = 'Report the project marker.';
    const draft = 'Keep this separate note';
    let requests = 0;
    const release = Promise.withResolvers();
    let c, task;
    // Only the provider is simulated. The application, controller, project snapshot and PTY run locally.
    const server = http.createServer(async (req, res) => {
        try {
            assert.equal(req.method, 'POST');
            assert.equal(req.url, '/v1/chat/completions');
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            const body = JSON.parse(Buffer.concat(chunks));
            assert.equal(body.model, modelId);
            const n = ++requests;
            assert.ok(n <= 5);
            let answer;
            if (n === 1) answer = {tool: {name: 'conversation_assign', arguments: {operation: 'investigate', projectId: 'P', instructions, resultDependency: true}}};
            else if (n === 2) {
                task = c.store.one('SELECT * FROM conversation_assignments');
                answer = {tool: {name: 'conversation_wait', arguments: {resultHandles: [task.id]}}};
            } else if (n <= 4) {
                assert.ok(JSON.stringify(body.messages).includes(instructions));
                answer = assignedWireReply(body, {text: 'Investigation received.'});
            } else {
                assert.ok(JSON.stringify(body.messages).includes('Explicitly resumed authorized dependency outcomes'));
                answer = {text: 'Original coordinator completed.'};
            }
            const wire = wireResponse(api, modelId, answer);
            res.writeHead(200, Object.fromEntries(wire.headers));
            res.end((await wire.text()).replaceAll('call_owned', 'call_owner_' + n));
        } catch (error) { t.diagnostic(String(error)); res.destroy(error); }
    });
    t.after(async () => {
        release.resolve();
        await c?.close();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        if (t.passed) await fs.rm(root, {recursive:true,force:true});
        else t.diagnostic('Retained investigation terminal ' + root);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    c = await openController({installationHome: home, runtimeProfile: runtime});
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'marker'), 'approved project');
    await c.registerProject({id: 'P', sourceRoot: source});
    await ApplicationStartup.open(c).save({version: 1, runtime});
    const accounts = ApplicationAccounts.open(c);
    await accounts.configure({ providers: { [provider]: { api, apiKey: 'DUMMY_ONLY', baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
        models: [{ id: modelId, reasoning: false, contextWindow: 128000, maxTokens: 8192 }] } } });
    await accounts.setDefault(provider, modelId);
    const models = new ApplicationModels(c);
    models.install();
    const parent = (await models.newConversation({projectId:'P'})).conversationId;
    const resolve = c.ordinary.h.resolveOperation;
    // Hold automatic admission until the coordinator is durably waiting, then swap its project folder.
    const admission = t.mock.method(c.ordinary.h, 'resolveOperation', async (input, ...rest) => {
        if (input.conversationId !== parent) {
            await release.promise;
            await fs.rename(source, source + '.original');
            await fs.mkdir(source);
        }
        return resolve(input, ...rest);
    });
    await c.queueConversationInput({conversationId: parent, expectedGeneration: 0, mode:'idle', text:request});
    const first = await c.runConversation({conversationId:parent,...models.conversationOperation(parent)});
    release.resolve();
    await c.ordinary.drain();
    admission.mock.restore();
    assert.equal(first.status, 'waiting', first.failure);
    assert.equal(requests, 2);
    const target = task.target, input = JSON.parse(task.data).inputId;
    c.setConversationView({selectedId:target});
    c.setDraft({conversationId:target,expectedRevision:0,text:draft});
    await fs.rename(source, source + '.replacement');
    await fs.rename(source + '.original', source);

    const selected = { conversationId: target, expectedGeneration: c.inspectConversation(target).generation, assignmentId: task.id };
    const { fingerprint } = c.inspectQueuedInvestigationStart(selected);
    const stop = new AbortController();
    const attempt = c.startQueuedInvestigation({ ...selected, expectedFingerprint: fingerprint, signal: stop.signal });
    const reason = Error('Stop before model admission');
    stop.abort(reason);
    await assert.rejects(attempt, error => error === reason);
    assert.equal(c.inspectQueuedInvestigationStart(selected).fingerprint, fingerprint);
    assert.equal(requests, 2);
    await c.close();
    c = undefined;

    const original = [{sql: 'SELECT state,work FROM conversation_assignments', rows:[['QUEUED',null]]},
        {sql:'SELECT COUNT(*) FROM runs',rows:[[1]]}];
    const same = {assertDraft:draft,expectedSelected:target,expectedInputs:2,queries:original};
    const confirm = 'Start this investigation with the reviewed instructions?';
    const steps = [
        {wait:'/ready',...same,send:'\x07t'},
        {wait:'Review the unstarted delegated task',...same,send:'\r'},
        {wait:'Original project folder restored',...same,send:'Review original investigation\r'},
        {wait:'The waiting coordinator may continue',...same,send:'\r'},
        {wait:confirm,...same,send:'\r'},
        {wait:'Review the unstarted delegated task',...same,send:'\x1b'},
        {wait:draft,...same,send:'\x07/'},
        {wait:'Gitjig commands',...same,send:'/error\r'},
        {wait:'Review unstarted investigation',...same,send:'Review unstarted investigation\r'},
        {wait:'Original project folder restored',...same,send:'Review original investigation\r'},
        {wait:instructions,...same,send:'\r'},
        {wait:confirm,...same,send:'Start original investigation\r'},
        {wait:'Investigation received.',waitIdle:true,expectedSelected:target,assertDraft:draft,expectedInputs:3,
            queries:[{sql:"SELECT state FROM conversation_assignments",rows:[['COMPLETE']]},
                {sql:"SELECT COUNT(*) FROM runs WHERE phase='SETTLED'",rows:[[3]]}],send:'\x07q'}
    ];
    const file = path.join(root,'drive.json'), output = file+'.terminal';
    const env = {
        HOME: root, GITJIG_HOME: home, TMPDIR: root, PATH: '/usr/bin:/bin', SHELL: '/bin/sh',
        USER: 'gitjig-fixture', LOGNAME: 'gitjig-fixture', TERM: 'xterm-256color',
        LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', NODE_OPTIONS: '', NODE_PATH: ''
    };
    const cli = process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js');
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,...nodePreloads(),cli,'conversation','ui','--home',home,'--conversation',target],steps,
        database:path.join(home,'state/controller.sqlite'),env,output,timeoutSeconds:20,gracefulShutdownSeconds:4}));
    const terminal = JSON.parse((await promisify(execFile)('/usr/bin/python3',['-I','tests/cli/fork-ui-pty.py',file],{timeout:30000})).stdout);
    assert.equal(terminal.stages,steps.length);
    assert.equal(terminal.exitCode,0);
    assert.equal(terminal.terminalRestored,true);
    assert.equal(requests,5);
    c = await openController({installationHome:home,runtimeProfile:runtime});
    assert.equal(c.inspectConversation(target).draft.text,draft);
    assert.equal(c.inspectConversation(parent).workId,first.workId);
    assert.equal(c.inspectConversation(parent).state,'IDLE');
    assert.equal(c.store.one("SELECT COUNT(*) n FROM runs WHERE json_extract(data,'$.initialInputId')=?",input).n,1);
    assert.equal(c.store.one("SELECT state FROM conversation_dependencies WHERE assignment=?",task.id).state,'RESOLVED');
});
