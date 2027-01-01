import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { openController } from '../../dist/controller/index.js';
import assert from 'node:assert/strict';
import { parseRoleOutput } from '../../dist/workflow/protocol.js';

const plan = {
    intent: 'Preserve requested observable result',
    requirements: [{ id: 'R1', text: 'Existing owner requirement', source: 'owner' }],
    approach: 'Selected reversible convention; not an unresolved owner decision.',
    simplerAlternative: 'Reuse existing behavior when sufficient.',
    factualSources: ['Future verification is required, not yet observed.'],
    ambiguities: [],
    verification: {
        checks: [{
            id: 'check',
            guaranteeIds: ['R1'],
            command: 'node check.cjs',
            assertions: ['behavior'],
            timeoutMs: 1000,
            fixturePaths: [],
            cases: [
                {
                    id: 'healthy',
                    kind: 'healthy',
                    guaranteeIds: ['R1'],
                    derivation: 'All-valid input',
                    consumerPaths: ['consumer.cjs'],
                    input: { literalUtf8: '[]', fixturePaths: [] },
                    expected: { kind: 'return', value: '[]' }
                },
                {
                    id: 'adverse',
                    kind: 'adverse',
                    guaranteeIds: ['R1'],
                    derivation: 'Known requirement violation',
                    consumerPaths: ['consumer.cjs'],
                    input: { literalUtf8: '[null]', fixturePaths: [] },
                    expected: { kind: 'rejection', value: 'rejected' }
                }
            ]
        }],
        requiredPaths: ['consumer.cjs'],
        reviewRoles: [{ key: 'review', kind: 'reviewer', purpose: 'Fresh independent review still required', requiredPaths: ['consumer.cjs'] }]
    }
};
const common = { version: 1, summary: 'Independent planning decision', findings: [], assessedScope: [] };

test('strict required ambiguity list preserves empty healthy plan and rejects missing/wrong types without defaults', () => {
    for (const role of ['planner', 'adjudicator']) {
        const output = role === 'planner' ? { ...common, plan } : { ...common, decisions: [], planAccepted: true, acceptedPlan: plan };
        assert.ok(parseRoleOutput(JSON.stringify(output), role).value);
        for (const bad of [null, 'none', {}, [7]]) {
            const p = { ...plan, ambiguities: bad },
                o = role === 'planner' ? { ...common, plan: p } : { ...common, decisions: [], planAccepted: true, acceptedPlan: p };
            assert.equal(parseRoleOutput(JSON.stringify(o), role).value, null);
        }
        const p = { ...plan };
        delete p.ambiguities;
        const o = role === 'planner' ? { ...common, plan: p } : { ...common, decisions: [], planAccepted: true, acceptedPlan: p };
        assert.equal(parseRoleOutput(JSON.stringify(o), role).value, null);
    }
});

test('planning validation keeps a clear convention distinct from an unresolved owner question', async t => {
    const root = await temporaryDirectory('ambiguity');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const source = path.join(root, 'project');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports = [];\n');
    const c = await openController({ installationHome: path.join(root, 'home') });
    try {
        await c.registerProject({ id: 'P', sourceRoot: source });
        const { workId } = await c.beginChange({ projectId: 'P', request: plan.requirements[0].text });
        const core = c.changeCore;
        const proposal = structuredClone(plan);
        proposal.requirements[0].source = core.work(workId).source;
        assert.doesNotThrow(() => core.planningValid(proposal, workId));
        proposal.ambiguities.push('Owner must choose materially different acceptance scope');
        assert.throws(() => core.planningValid(proposal, workId), /Owner clarification required/);
        assert.equal(c.inspectChange(workId).planVersion, null);
    } finally {
        await c.close();
    }
});
