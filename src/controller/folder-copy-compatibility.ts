import { createHash } from 'node:crypto';
import { validateManifest } from './capture.js';
import { effective } from './change-files.js';

/** Recorded complete-capture shape only; never current quality, privacy consent or copy admission. */
export type FolderCopyCompatibility = 'supported' | 'git-administration' | 'dependency-links' | 'unavailable';

export function folderCopyCompatibility(value: unknown, digest: unknown): FolderCopyCompatibility {
    try {
        const manifest = validateManifest(value);
        if (typeof digest !== 'string' || createHash('sha256').update(JSON.stringify(effective(manifest))).digest('hex') !== digest)
            return 'unavailable';
        if (manifest.dependencyLinks?.length) return 'dependency-links';
        if ([...manifest.files, ...manifest.directories].some(row => row.path.split('/').some(part => part.toLowerCase() === '.git')))
            return 'git-administration';
        return 'supported';
    } catch { return 'unavailable'; }
}
