import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** Keep CLI and terminal topics pinned to the same release as the invoking entry. */
export const guideTopics = [
    'index', 'installation', 'requirements', 'capabilities', 'usage', 'providers', 'startup', 'runtime-image',
    'managed-changes', 'work-recovery', 'goals', 'integrations', 'publications', 'local-development',
    'repository-inspection', 'repository-configuration', 'repository-contributions', 'limits', 'file-context',
    'keybindings', 'session-commands', 'session-preferences',
] as const;
export function isGuideTopic(topic: string): topic is typeof guideTopics[number] {
    return guideTopics.some(value => value === topic);
}
export function guideAsset(topic: string): string {
    if (!isGuideTopic(topic))
        throw Error('Unknown user guide topic');
    return 'docs/' + (topic === 'index' ? 'README' : topic) + '.md';
}

export async function readGuide(topic: string): Promise<string> {
    const file = fileURLToPath(new URL('../../' + guideAsset(topic), import.meta.url));
    try {
        if (await realpath(file) !== file)
            throw Error('Linked guide');
        const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
            const stat = await handle.stat();
            if (!stat.isFile() || stat.nlink !== 1 || stat.size > 512 * 1024)
                throw Error('Invalid guide asset');
            const data = Buffer.alloc(stat.size + 1);
            let size = 0;
            while (size < data.length) {
                const { bytesRead } = await handle.read(data, size, data.length - size, size);
                if (!bytesRead) break;
                size += bytesRead;
            }
            const markdown = new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, size));
            if (size !== stat.size || !markdown.startsWith('# ') || /[\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(markdown))
                throw Error('Invalid guide text');
            return markdown;
        }
        finally {
            await handle.close();
        }
    }
    catch {
        throw Error('User guide unavailable for ' + topic + '. Check the docs directory in this gitjig installation.');
    }
}
