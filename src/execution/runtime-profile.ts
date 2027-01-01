import fs from 'node:fs/promises';
import path from 'node:path';
import { maximumTextBytes, maximumTimerMs } from '../app/operational-limits.js';

export const runtimeDefaults = Object.freeze({
    memoryMiB: 2048, cpus: 2, pidsLimit: 1024, scratchMiB: 1024,
    maxOutputBytes: 16 * 1024 * 1024, defaultTimeoutMs: maximumTimerMs
});
export const maximumRuntimeOutputBytes = maximumTextBytes;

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

/** The Bash tool declares seconds. Retained checks use the same whole
 * milliseconds as the actual Node timer, including fractional seconds. */
export function explicitBashTimeoutMs(seconds: unknown): number {
    if (typeof seconds !== 'number')
        throw new Error('invalid bash timeout (seconds)');
    return Math.trunc(finiteRuntimeNumber(seconds * 1000, 1, maximumTimerMs, 'bash timeout (seconds)'));
}

export function bashCommandTimeoutMs(seconds: unknown, fallbackMs: number): number {
    const selected = finiteRuntimeNumber(fallbackMs, 1, maximumTimerMs, 'timeout (milliseconds)');
    return seconds === undefined ? Math.trunc(selected) : explicitBashTimeoutMs(seconds);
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

/** Validate the execution settings independently of the availability of the local client. */
export function runtimeLimits(captured: RuntimeProfile) {
    if (typeof captured.dockerContext !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(captured.dockerContext))
        throw Error('explicit Docker context required');
    if (typeof captured.image !== 'string' || !/^(?:[^\s]+@)?sha256:[a-f0-9]{64}$/.test(captured.image))
        throw Error('immutable image ID/digest required');
    // Native Linux engines keep host ownership: the controller's own user can
    // read its private staging. Elsewhere the engine maps ownership; keep 1000.
    const hostUid = process.platform === 'linux' ? process.getuid?.() : undefined;
    const hostGid = hostUid ? process.getgid?.() : undefined;
    const uid = finiteRuntimeNumber(captured.uid ?? (hostUid || 1000), 1, 2 ** 31 - 1, 'uid');
    if (!Number.isInteger(uid))
        throw Error('uid/gid must be integers');
    const gid = finiteRuntimeNumber(captured.gid ?? (hostGid || 1000), 1, 2 ** 31 - 1, 'gid');
    if (!Number.isInteger(gid))
        throw Error('uid/gid must be integers');
    return {
        uid, gid,
        memoryMiB: finiteRuntimeNumber(captured.memoryMiB ?? runtimeDefaults.memoryMiB, 32, Number.MAX_SAFE_INTEGER, 'memory'),
        cpus: finiteRuntimeNumber(captured.cpus ?? runtimeDefaults.cpus, 0.1, Number.MAX_SAFE_INTEGER, 'cpu'),
        pidsLimit: finiteRuntimeNumber(captured.pidsLimit ?? runtimeDefaults.pidsLimit, 8, maximumTimerMs, 'pids'),
        scratchMiB: finiteRuntimeNumber(captured.scratchMiB ?? runtimeDefaults.scratchMiB, 1, Number.MAX_SAFE_INTEGER, 'scratch'),
        maxOutputBytes: finiteRuntimeNumber(captured.maxOutputBytes ?? runtimeDefaults.maxOutputBytes, 1024, maximumRuntimeOutputBytes, 'output'),
        defaultTimeoutMs: finiteRuntimeNumber(captured.defaultTimeoutMs ?? runtimeDefaults.defaultTimeoutMs, 1, maximumTimerMs, 'timeout'),
    };
}

/** Validate saved options without inserting runtime defaults into the saved profile. */
export async function resolveRuntimeProfile<T extends RuntimeProfile>(value: T) {
    const captured = { ...value };
    const dockerBinary = await trustedDockerBinary(captured.dockerBinary);
    const limits = runtimeLimits(captured);
    const dockerConfigDirectory = captured.dockerConfigDirectory === undefined ? undefined : await trustedDockerConfiguration(captured.dockerConfigDirectory);
    const profile = Object.freeze({ ...captured, dockerBinary, ...(dockerConfigDirectory ? { dockerConfigDirectory } : {}) });
    return { profile, limits };
}

/** Local metadata validation only. */
export async function validateRuntimeProfile(value: RuntimeProfile): Promise<RuntimeProfile> {
    return (await resolveRuntimeProfile(value)).profile;
}
