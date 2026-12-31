import { validateManifest } from './capture.js';
import { effective } from './change-files.js';
import { jsonSha256 } from '../shared/digest.js';
import { sourceCaptureLimits } from '../effects/source-snapshot-projection.js';

/** Recorded complete-capture shape only; never current quality, privacy consent or copy admission. */
export type FolderCopyCompatibility = 'supported' | 'git-administration' | 'dependency-links' | 'capture-limit' | 'unavailable';

export function folderCopyCompatibility(value: unknown, digest: unknown): FolderCopyCompatibility {
    try {
        const manifest = validateManifest(value);
        if (typeof digest !== 'string' || jsonSha256(effective(manifest)) !== digest)
            return 'unavailable';
        if (manifest.dependencyLinks?.length) return 'dependency-links';
        if ([...manifest.files, ...manifest.directories].some(row => row.path.split('/').some(part => part.toLowerCase() === '.git')))
            return 'git-administration';
        if (manifest.entries > sourceCaptureLimits.maxEntries || manifest.bytes > sourceCaptureLimits.maxBytes)
            return 'capture-limit';
        return 'supported';
    } catch { return 'unavailable'; }
}
