import { lstatSync, realpathSync } from 'node:fs';
import { jsonSha256 } from './digest.js';

/** Bind one request to its directory. File contents belong to the later capture. */
export type ProjectSourceIdentity = { dev: bigint; ino: bigint };
export type ProjectDirectory = ProjectSourceIdentity & { root: string };

/** A queued request can outlive its launcher. Preserve the exact bigint identity. */
export function projectDirectoryDigest(directory: ProjectDirectory) {
    return jsonSha256([directory.root, String(directory.dev), String(directory.ino)]);
}

export class ProjectDirectoryUnavailable extends Error {
    constructor() {
        super('Project directory was replaced or is unavailable. Restore the original directory and try again.');
    }
}

export function projectDirectoryIdentity(source: string, expected?: ProjectSourceIdentity): ProjectDirectory | undefined {
    try {
        const stat = lstatSync(source, { bigint: true });
        if (stat.isDirectory() && (!expected || stat.dev === expected.dev && stat.ino === expected.ino) &&
            realpathSync.native(source) === source)
            return { root: source, dev: stat.dev, ino: stat.ino };
    } catch { /* Retained project history remains readable with the worktree offline. */ }
}

export function sameProjectDirectory(source: string, expected: ProjectSourceIdentity) {
    return !!projectDirectoryIdentity(source, expected);
}

export function requireProjectDirectory(source: string, expected?: ProjectSourceIdentity) {
    const current = projectDirectoryIdentity(source, expected);
    if (!current)
        throw new ProjectDirectoryUnavailable();
    return current;
}
