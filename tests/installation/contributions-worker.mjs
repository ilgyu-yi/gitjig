import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { openController } from '../../dist/controller/index.js';
import { configureOwnedContributionFixture } from '../../.qualification/controller-testing.js';

const { home, payloadId, origin, resources, parent } = JSON.parse(await fs.readFile('options.json', 'utf8'));
const controller = await openController({ installationHome: home });
try {
    configureOwnedContributionFixture(controller, { origin, token: 'fixture-only' });
    const counts = () => ({
        roles: controller.store.one('SELECT COUNT(*) n FROM role_launches').n,
        works: controller.store.one('SELECT COUNT(*) n FROM works').n,
    });
    const before = counts();
    const children = [];
    for (const resource of resources) children.push(await controller.trackRepositoryResource(resource));
    const { resourceId } = await controller.trackRepositoryResource(parent);
    for (const child of children) {
        await controller.setResourceSummaryParent({ childId: child.resourceId, parentId: resourceId, expectedRevision: 0 });
    }
    const summary = controller.prepareContributionSummary({ resourceId });
    assert.equal(summary.complete, true);
    assert.equal(summary.contributionCount, 2);
    assert.match(summary.body, /Human change1/);
    assert.match(summary.body, /Human change2/);
    assert.match(summary.body, /Preserve meaning/);
    assert.match(summary.body, /actual fixture CI/);
    assert.match(summary.body, /historical permission/);
    assert.deepEqual(counts(), before);
    await fs.writeFile('summary.json', JSON.stringify({ home, payloadId, resourceId, summary }), { flag: 'wx' });
} finally {
    await controller.close();
}
