import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { realpath } from 'node:fs/promises';
import { trustedDockerBinary, trustedDockerConfiguration } from './runtime-profile.js';
/** Explicit local metadata suggestions, never native discovery or ambient routing. */
export async function suggestRuntimePaths(options: {
    guard(): void;
    checkPath(file: string): void;
    searchPath?: string | undefined;
}, candidates: readonly string[] = [...new Set([
    ...(options.searchPath ?? '').split(delimiter).filter(isAbsolute).map(directory => join(directory, 'docker')),
    '/opt/homebrew/bin/docker', '/usr/local/bin/docker', '/usr/bin/docker',
])], configuration = join(homedir(), '.docker')) {
    const result: {
        dockerBinary?: string;
        dockerConfigDirectory?: string;
    } = {};
    for (const file of candidates) {
        options.guard();
        try {
            const value = await trustedDockerBinary(file);
            options.guard();
            options.checkPath(value);
            result.dockerBinary = value;
            break;
        }
        catch {
            options.guard();
        }
    }
    options.guard();
    try {
        const value = await trustedDockerConfiguration(await realpath(configuration));
        options.guard();
        options.checkPath(value);
        result.dockerConfigDirectory = value;
    }
    catch {
        options.guard();
    }
    options.guard();
    return result;
}
