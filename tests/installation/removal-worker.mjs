import assert from 'node:assert/strict';
import { once } from 'node:events';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [mode, home, payloadId] = process.argv.slice(2);
const entry = path.join(home, 'versions', payloadId, 'dist/controller/index.js');
const { openController } = await import(pathToFileURL(entry).href);

if (mode === 'draft') {
    const controller = await openController({ installationHome: home });
    try {
        const { conversationId } = controller.createConversation();
        controller.setDraft({ conversationId, expectedRevision: 0, text: '업데이트와 제거 이후에도 남겨야 하는 초안' });
        console.log(JSON.stringify(controller.inspectConversation(conversationId)));
    } finally {
        await controller.close();
    }
} else {
    assert.equal(mode, 'preload');
    process.send('ready');
    const [request] = await once(process, 'message');
    assert.equal(request, 'attempt');
    try {
        const controller = await openController({ installationHome: home });
        await controller.close();
        process.send({ unexpected: 'admitted' });
    } catch (error) {
        process.send({ code: error.code, message: error.message });
    } finally {
        process.disconnect();
    }
}
