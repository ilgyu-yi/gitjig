import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeFixture,paginatedEvidence} from './merge-fixture.mjs';
import {createOwnedOrdinaryMergeSession, NativeMergeSourceChanged} from '../../dist/platform/github-merge-session.js';

for (const malformed of ['APPROVED','DISMISSED']) {
    test('native PR preparation refuses an array masquerading as ' + malformed, async t => {
        const f = await mergeFixture(t, {intercept({req,send,options}) {
            if (!req.url.startsWith('/repos/owner/repo/pulls/12/reviews?')) return false;
            const review = {id:1,user:{id:22},state:'APPROVED',commit_id:options.head,submitted_at:'2026-01-03T00:00:00Z'};
            send(malformed === 'APPROVED' ? [{...review,state:[malformed]}] : [
                review, {...review,id:2,user:{id:23},state:'CHANGES_REQUESTED'}, {...review,id:3,user:{id:23},state:[malformed]},
            ]);
            return true;
        }});
        const session = f.session();
        t.after(() => session.close());
        await assert.rejects(session.prepare(f.subject,()=>{}),/review state unavailable/);
        assert.equal(f.puts(),0);
        f.pass();
    });
}

for (const mode of ['many pages', 'large lists', 'late objection', 'overflow', 'oversized list', 'explicit pages', 'explicit bytes']) {
    test('PR preparation shares the operation deadline across full evidence lists — ' + mode, {timeout:30000}, async t => {
        const large = mode === 'large lists', pages = large ? 40 : mode === 'overflow' ? 101 : 100;
        const f = await mergeFixture(t, {intercept:paginatedEvidence({
            pages, statuses:large, lateObjection:mode === 'late objection',
            bodyBytes:large || mode === 'oversized list' ? 1080 : 0,
        })});
        const limits = mode === 'explicit pages' ? {pages:19} : mode === 'explicit bytes' ? {collectionBytes:75000} : {};
        const session = createOwnedOrdinaryMergeSession({origin:f.origin,token:'owned-native-merge-only',limits});
        t.after(() => session.close());
        const prepare = session.prepare(f.subject, () => {});
        if (mode === 'many pages' || large) {
            const prepared = await prepare;
            assert.equal(prepared.receipts.filter(r => r.route.includes('/reviews?')).length,pages);
            assert.equal(prepared.receipts.at(-1).route,'/repos/owner/repo/pulls/12');
            if (large) {
                assert.ok(prepared.receipts.reduce((sum,r)=>sum+r.bodyBytes,0)>8*1024**2);
                assert.ok(prepared.receipts.length<=100);
            } else assert.ok(prepared.receipts.length>100);
            assert.ok(f.ci.some(run => run.exitCode === 0));
        } else if (mode === 'late objection') {
            await assert.rejects(prepare,/change request remains unresolved/);
            assert.match(f.requests.at(-1).path,/reviews\?per_page=100&page=100$/);
        } else if (mode === 'overflow') {
            await assert.rejects(prepare,/collection exceeds supported page limit/);
            assert.match(f.requests.at(-1).path,/reviews\?per_page=100&page=100$/);
        } else if (mode === 'oversized list') {
            await assert.rejects(prepare,/collection exceeds supported size/);
            assert.match(f.requests.at(-1).path,/reviews\?/);
        } else if (mode === 'explicit pages') {
            await assert.rejects(prepare,/operation request bound/);
            assert.equal(f.requests.length,19);
        } else {
            await assert.rejects(prepare,/operation response bound/);
            assert.match(f.requests.at(-1).path,/reviews\?/);
        }
        assert.ok(f.requests.every(r => r.method === 'GET'));
        assert.equal(f.puts(),0);
        f.pass();
    });
}

test('PR handoff uses the hosted operation deadline across separately bounded requests and closes a stalled read', {timeout:15000}, async t => {
    const expired = new AbortController(), closed = Promise.withResolvers();
    const f = await mergeFixture(t, {intercept({req}) {
        req.socket.once('close', closed.resolve);
        expired.abort();
        return true;
    }});
    const session = createOwnedOrdinaryMergeSession({origin:f.origin, token:'owned-native-merge-only'});
    t.after(() => session.close());
    // Expire only the outer deadline at the first real loopback request.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    let operationMs;
    t.mock.method(AbortSignal, 'timeout', ms => {
        if (operationMs !== undefined) return timeout(ms);
        operationMs = ms;
        return expired.signal;
    });
    const timers = t.mock.method(globalThis, 'setTimeout');
    await assert.rejects(session.prepare(f.subject, () => {}), /deadline exceeded/i);
    await closed.promise;
    assert.equal(operationMs, Number(process.env.GITJIG_HOSTED_OPERATION_MS ?? 3_600_000));
    assert.ok(timers.mock.calls.some(call => call.arguments[1] === 120000));
    assert.deepEqual(f.requests.map(row=>row.method), ['GET']);
    assert.equal(f.puts(), 0);
    f.pass();
});

test('cancelling before PR handoff sends nothing and keeps the caller reason private', async t => {
    const f = await mergeFixture(t), session = f.session();
    t.after(() => session.close());
    const owner = new AbortController();
    owner.abort(new DOMException('private detail', 'TimeoutError'));
    await assert.rejects(session.prepare(f.subject, () => {}, owner.signal), {message:'GitHub read cancelled'});
    assert.equal(f.requests.length, 0);
    f.pass();
});

for (const [fault, expected] of [
    ['operation deadline', /deadline exceeded/i],
    ['request deadline', /deadline exceeded/i],
    ['owner cancellation', /cancelled/i],
    ['unavailable response', /response unavailable/i],
    ['grant drift', /grants changed during observation/i],
]) test('PR handoff distinguishes ' + fault + ' on the second capability read', {timeout:15000}, async t => {
    const owner = new AbortController(), deadline = new AbortController();
    const closed = Promise.withResolvers();
    let accounts = 0;
    const f = await mergeFixture(t, {
        scopeFlip: fault === 'grant drift',
        intercept({req, send}) {
            if (req.url !== '/user' || ++accounts !== 2 || fault === 'grant drift') return false;
            if (fault === 'unavailable response') {
                send({message:'private detail'}, 503);
                return true;
            }
            req.socket.once('close', closed.resolve);
            if (fault === 'owner cancellation') owner.abort(Error('private detail'));
            if (fault === 'operation deadline') deadline.abort(new DOMException('private detail', 'TimeoutError'));
            return true;
        }
    });
    const session = createOwnedOrdinaryMergeSession({
        origin: f.origin, token: 'owned-native-merge-only',
        limits: {requestTimeoutMs: fault === 'request deadline' ? 500 : 3000}
    });
    t.after(() => session.close());
    if (fault === 'operation deadline') {
        const timeout = AbortSignal.timeout.bind(AbortSignal);
        let outer = true;
        t.mock.method(AbortSignal, 'timeout', ms => {
            if (!outer) return timeout(ms);
            outer = false;
            return deadline.signal;
        });
    }
    await assert.rejects(session.prepare(f.subject, () => {}, owner.signal), error => {
        assert.match(error.message, expected);
        assert.doesNotMatch(error.message, /private detail/);
        if (fault !== 'grant drift') assert.doesNotMatch(error.message, /grants changed/i);
        return true;
    });
    if (fault.includes('deadline') || fault === 'owner cancellation') await closed.promise;
    assert.equal(accounts, 2);
    assert.ok(f.requests.every(request => request.method === 'GET'));
    assert.equal(f.puts(), 0);
    assert.equal(await f.head(), f.subject.expectedBase);
    f.pass();
});

/** Owned HTTP server and real Git refs. The product can observe but cannot send a merge. */
test('ordinary PR handoff checks the reviewed head and observes a maintainer merge while another branch stays writable', async t => {
    const f = await mergeFixture(t), session = f.session();
    t.after(() => session.close());
    const colleague = 'refs/heads/colleague';
    await f.native('-C', f.checkout, 'push', f.bare, f.subject.expectedBase + ':' + colleague);
    const prepared = await session.prepare(f.subject, () => {});
    assert.deepEqual(prepared.subject, f.subject);
    assert.ok(f.ci.some(run => run.exitCode === 0));
    await f.native('-C', f.checkout, 'push', f.bare, f.subject.expectedHead + ':' + colleague);
    assert.equal(await f.native('--git-dir=' + f.bare, 'rev-parse', colleague), f.subject.expectedHead);
    assert.equal(await f.head(), f.subject.expectedBase);
    assert.equal(session.send, undefined);
    assert.equal(f.puts(), 0);

    const merged = await f.mergeAsMaintainer();
    assert.equal((await session.observeMergedCandidate(f.subject)).commit, merged);
    const observed = await session.inspectMergedCandidate(f.subject, merged);
    assert.equal(observed.tree, f.subject.expectedTree);
    assert.deepEqual(observed.parents, [f.subject.expectedBase, f.subject.expectedHead]);
    assert.equal(observed.sendCausality, 'not-established-by-resource-observation');
    assert.equal(f.puts(), 0);
    f.pass();
});

for (const organization of [false, true]) test('registered writer can use a shared ' + (organization ? 'organization' : 'personal') + ' repository with their own credential', async t => {
    const f = await mergeFixture(t, {collaborator: true, organization, classicMatch: true});
    const colleague = f.session('owned-native-collaborator');
    t.after(() => colleague.close());
    const subject = {...f.subject, expectedUserId: 8};
    if (!organization) {
        const owner = f.session();
        t.after(() => owner.close());
        await owner.prepare(f.subject, () => {});
    } else {
        const ruleSet = f.options.sets[0];
        ruleSet.source_type = 'Organization';
        ruleSet.source = 'owner';
    }
    await assert.rejects(colleague.prepare(f.subject, () => {}));
    assert.deepEqual((await colleague.prepare(subject, () => {})).subject, subject);
    f.options.collaboratorCanWrite = false;
    await assert.rejects(colleague.prepare(subject, () => {}));
    f.options.collaboratorCanWrite = true;
    f.options.repoPatch.allow_merge_commit = false;
    await assert.rejects(colleague.prepare(subject, () => {}), /policy visibility/);
    f.options.repoPatch.allow_merge_commit = true;
    const commit = await f.mergeAsMaintainer();
    assert.equal((await colleague.inspectMergedCandidate(subject, commit)).mergedCommit, commit);
    assert.ok(f.requests.every(request => request.method === 'GET'));
    assert.equal(f.puts(), 0);
    f.pass();
});

for (const fault of ['non-strict', 'empty-checks', 'exempt-actor', 'extra-approval', 'same-account-approval', 'failed-ci', 'stack', 'no-merge-commit']) {
    test('PR handoff refuses ' + fault + ' without a repository write', async t => {
        const f = await mergeFixture(t), session = f.session();
        t.after(() => session.close());
        const rules = f.options.sets[0].rules;
        const checks = rules.find(rule => rule.type === 'required_status_checks');
        const reviews = rules.find(rule => rule.type === 'pull_request');
        if (fault === 'non-strict') checks.parameters.strict_required_status_checks_policy = false;
        if (fault === 'empty-checks') checks.parameters.required_status_checks = [];
        if (fault === 'exempt-actor') f.options.sets[0].current_user_can_bypass = 'exempt';
        if (fault === 'extra-approval') reviews.parameters.require_extra_approval_for_unattributed_changes = true;
        if (fault === 'same-account-approval') f.options.approver = 7;
        if (fault === 'failed-ci') f.options.badCI = true;
        if (fault === 'stack') f.options.stack = {number: 1, size: 2, position: 2};
        if (fault === 'no-merge-commit') f.options.repoPatch.allow_merge_commit = false;
        await assert.rejects(session.prepare(f.subject, () => {}));
        assert.equal(await f.head(), f.subject.expectedBase);
        assert.equal(f.puts(), 0);
        if (fault === 'failed-ci') assert.ok(f.ci.some(run => run.exitCode !== 0));
        f.pass();
    });
}

test('late PR retarget cannot produce an application write or match the original handoff', async t => {
    const f = await mergeFixture(t), session = f.session();
    t.after(() => session.close());
    await f.native('-C', f.checkout, 'push', f.bare, f.subject.expectedBase + ':refs/heads/other');
    await session.prepare(f.subject, () => {});
    f.options.baseRef = 'other';
    await assert.rejects(session.prepare(f.subject, () => {}), /original native pr identity/i);
    assert.equal(await f.head(), f.subject.expectedBase);
    assert.equal(await f.native('--git-dir=' + f.bare, 'rev-parse', 'refs/heads/other'), f.subject.expectedBase);
    assert.equal(f.puts(), 0);
    const mismatched = await f.mergeAsMaintainer();
    await assert.rejects(session.inspectMergedCandidate(f.subject, mismatched), /original native pr identity/i);
    assert.equal(await f.head(), f.subject.expectedBase);
    assert.equal(f.puts(), 0);
    f.pass();
});

test('a contradictory native comparison is not evidence that the PR source must advance', async t => {
    const f = await mergeFixture(t, {intercept({req, send, options}) {
        if (!req.url.startsWith('/repos/owner/repo/compare/')) return false;
        send({base_commit: {sha: options.base}, merge_base_commit: {sha: options.base}, status: 'behind', ahead_by: 0, behind_by: 1});
        return true;
    }}), session = f.session();
    t.after(() => session.close());
    await assert.rejects(session.prepare(f.subject, () => {}), error => !(error instanceof NativeMergeSourceChanged) &&
        /Native comparison does not correspond/.test(error.message));
    assert.equal(f.puts(), 0);
    f.pass();
});
