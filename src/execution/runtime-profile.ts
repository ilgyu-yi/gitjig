import fs from 'node:fs/promises';
import path from 'node:path';

export interface RuntimeProfile {
    dockerBinary: string;
    dockerContext: string;
    dockerConfigDirectory?: string;
    image: string;
    uid?: number;
    gid?: number;
    memoryMiB?: number;
    cpus?: number;
    pidsLimit?: number;
    scratchMiB?: number;
    maxOutputBytes?: number;
    defaultTimeoutMs?: number;
}

export function finiteRuntimeNumber(value: number, min: number, max: number, label: string): number {
    if (!Number.isFinite(value) || value < min || value > max)
        throw new Error(`invalid ${label}`);
    return value;
}

export async function trustedDockerBinary(binary: string): Promise<string> {
    if (!binary || !path.isAbsolute(binary))
        throw new Error('absolute trusted Docker client required');
    const canonical = await fs.realpath(binary), stat = await fs.stat(canonical);
    if (!stat.isFile() || (stat.mode & 0o022) !== 0 || (stat.mode & 0o111) === 0 || (stat.uid !== 0 && stat.uid !== process.getuid?.()))
        throw new Error('Docker client must be trusted owner executable');
    return canonical;
}

export async function trustedDockerConfiguration(directory: string): Promise<string> {
    if (!path.isAbsolute(directory) || await fs.realpath(directory) !== directory)
        throw Error('Docker configuration directory must be canonical and absolute');
    const info = await fs.lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o022) !== 0 || (info.uid !== 0 && info.uid !== process.getuid?.()))
        throw Error('Docker configuration directory must be trusted');
    return directory;
}

/** Validate saved options without inserting runtime defaults into the saved profile. */
export async function resolveRuntimeProfile<T extends RuntimeProfile>(value: T) {
    const captured = { ...value };
    const dockerBinary = await trustedDockerBinary(captured.dockerBinary);
    if (typeof captured.dockerContext !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(captured.dockerContext))
        throw Error('explicit Docker context required');
    if (typeof captured.image !== 'string' || !/^(?:[^\s]+@)?sha256:[a-f0-9]{64}$/.test(captured.image))
        throw Error('immutable image ID/digest required');
    const uid = finiteRuntimeNumber(captured.uid ?? 1000, 1, 2 ** 31 - 1, 'uid');
    if (!Number.isInteger(uid))
        throw Error('uid/gid must be integers');
    const gid = finiteRuntimeNumber(captured.gid ?? 1000, 1, 2 ** 31 - 1, 'gid');
    if (!Number.isInteger(gid))
        throw Error('uid/gid must be integers');
    const limits = {
        uid, gid,
        memoryMiB: finiteRuntimeNumber(captured.memoryMiB ?? 512, 32, 65536, 'memory'),
        cpus: finiteRuntimeNumber(captured.cpus ?? 1, 0.1, 64, 'cpu'),
        pidsLimit: finiteRuntimeNumber(captured.pidsLimit ?? 128, 8, 4096, 'pids'),
        scratchMiB: finiteRuntimeNumber(captured.scratchMiB ?? 64, 1, 4096, 'scratch'),
        maxOutputBytes: finiteRuntimeNumber(captured.maxOutputBytes ?? 2 * 1024 * 1024, 1024, 32 * 1024 * 1024, 'output'),
        defaultTimeoutMs: finiteRuntimeNumber(captured.defaultTimeoutMs ?? 60000, 1, 3600000, 'timeout'),
    };
    const dockerConfigDirectory = captured.dockerConfigDirectory === undefined ? undefined : await trustedDockerConfiguration(captured.dockerConfigDirectory);
    const profile = Object.freeze({ ...captured, dockerBinary, ...(dockerConfigDirectory ? { dockerConfigDirectory } : {}) });
    return { profile, limits };
}

/** Local metadata validation only. */
export async function validateRuntimeProfile(value: RuntimeProfile): Promise<RuntimeProfile> {
    return (await resolveRuntimeProfile(value)).profile;
}
