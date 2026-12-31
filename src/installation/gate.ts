import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ControllerError } from '../controller/types.js';
import { privateFile } from '../controller/ownership.js';
import { resetRecoveryCommand } from './reset-recovery-command.js';
const invalid = (message: string) => new ControllerError('INSTALLATION_BINDING_INVALID', message,
    'Recover the owned installation binding with its compatible installed runtime before opening state');
async function optionalJson(file: string) {
    await privateFile(file);
    try {
        const stat = await fs.lstat(file);
        if (stat.size > 64 * 1024)
            throw invalid('Installation metadata exceeds its bounded profile');
        const value = JSON.parse(await fs.readFile(file, 'utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value))
            throw invalid('Installation metadata requires an object');
        return value as Record<string, unknown>;
    }
    catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT')
            return null;
        throw e;
    }
}
export function installationState(value: unknown): 'active' | 'removed' | undefined {
    if (value === undefined)
        return undefined;
    const marker = value as { format?: unknown; state?: unknown };
    if (!marker || typeof marker !== 'object' || Array.isArray(marker) || Object.keys(marker).some(k => !['format', 'state'].includes(k)) ||
        marker.format !== 1 || marker.state !== 'active' && marker.state !== 'removed')
        throw invalid('Managed installation marker is invalid');
    return marker.state;
}
export interface InstallationBinding {
    format: 1;
    payloadId: string;
    manifestSha256: string;
    generation: number;
    previous: string | null;
}
export function assertInstallationBinding(value: unknown): asserts value is InstallationBinding {
    const binding = value as Record<string, unknown>;
    if (!binding || typeof binding !== 'object' || Array.isArray(binding))
        throw invalid('Managed state requires a retained installation binding');
    if (Object.keys(binding).some(k => !['format', 'payloadId', 'manifestSha256', 'generation', 'previous'].includes(k)) || binding.format !== 1 ||
        typeof binding.payloadId !== 'string' || !/^[a-f0-9]{64}$/.test(binding.payloadId) || typeof binding.manifestSha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(binding.manifestSha256) || !Number.isSafeInteger(binding.generation) || (binding.generation as number) < 1 ||
        binding.previous !== null && (typeof binding.previous !== 'string' || !/^[a-f0-9]{64}$/.test(binding.previous)))
        throw invalid('Installation binding is invalid');
}
/** Called under the existing owner lock BEFORE live Store open/migration.
 * Maintenance migrates only its owned clone and does not open a live Controller. */
export async function assertNoPendingActivation(home: string): Promise<void> {
    let pending = false;
    try {
        await fs.lstat(path.join(home, 'activation.json'));
        pending = true;
    }
    catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
            throw e;
    }
    if (pending)
        throw new ControllerError('ACTIVATION_PENDING', 'Owned installation activation is undecided',
            'Run explicit installation recovery under the existing owner lock before opening live controller state');
    const managed = installationState((await optionalJson(path.join(home, 'controller.json')))?.installation);
    if (managed === 'removed')
        throw new ControllerError('INSTALLATION_REMOVED', 'Installed assets were removed; durable owner state is retained',
            'Reinstall a compatible owned bundle before opening this managed state');
    const binding = await optionalJson(path.join(home, 'binding.json'));
    if (!binding) {
        if (managed !== undefined)
            throw invalid('Managed state has no active binding');
        return;
    }
    assertInstallationBinding(binding);
    const actualPayload = await fs.realpath(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'));
    if (actualPayload !== path.join(home, 'versions', binding.payloadId) ||
        await fs.realpath(process.execPath) !== path.join(home, 'bootstrap/node') || process.version !== 'v24.22.0')
        throw new ControllerError('INSTALLATION_RUNTIME_MISMATCH',
            'Actual loaded controller/runtime does not match the current owned installation binding',
            'Use this installation\'s owned launcher; completed updates cannot admit an older queued runtime');
}
/** Early read-only checks are allowed; repeat under the owner lock before maintenance writes. */
export async function assertNoPendingReset(home: string): Promise<void> {
    try {
        await fs.lstat(path.join(home, 'reset-pending.json'));
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            return;
        throw error;
    }
    throw new ControllerError('RESET_PENDING', 'Local reset is interrupted',
        `Run ${resetRecoveryCommand(home, 'recover')} before installation maintenance or reopening`);
}
