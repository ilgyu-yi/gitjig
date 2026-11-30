import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeFixture} from './merge-fixture.mjs';
import {NativeMergeSourceChanged} from '../../dist/platform/github-merge-session.js';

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
