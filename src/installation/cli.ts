#!/usr/bin/env node
import path from 'node:path';
import { stageBundle, StageCopyStorageError } from './transaction.js';
import { activateBundle, PinnedBootstrapMismatch, recoverActivation } from './activation.js';
import { quoteShellOperand, unsafeShellOperand } from './bound-launcher.js';
import { removeInstallation } from './removal.js';
import { installationRecovery } from './child.js';

function replacementGuidance({ home, bundle }: PinnedBootstrapMismatch): string {
    if ([home, bundle].some(unsafeShellOperand))
        return 'Use a compatible bundle or follow the offline replacement steps in the installation guide. Supply the original home and bundle paths manually.';
    const install = quoteShellOperand(path.join(bundle, 'install')), target = quoteShellOperand(home);
    return [
        'Keep using the previous installation or choose a compatible bundle. To replace the bootstrap, close gitjig and keep the external bundle.',
        'Remove owned versions, including the staged copy. Projects and settings stay in this home.',
        `${install} remove --home ${target}`,
        'Check the removal result and inspect any preserved files. After successful removal, run',
        `${install} activate --bundle ${quoteShellOperand(bundle)} --home ${target}`
    ].join('\n');
}

async function main(args: readonly string[]) {
    if (args.length === 1 && args[0] === '--help') {
        console.log('Owned offline installation: stage|activate --home ABSOLUTE --bundle CANONICAL_BUNDLE; recover|remove --home ABSOLUTE. Uses pinned bundle Node, no SDK/model needed for syntax, staging or removal. Activation performs isolated scripted SDK health. State/customization retained.');
        return;
    }
    if (process.version !== 'v24.22.0')
        throw Error('Use the bundle\'s pinned Node v24.22.0');
    const [command, ...flags] = args;
    if (!command || !['stage', 'activate', 'recover', 'remove'].includes(command))
        throw Error('Use --help for supported installation operations');
    const options = new Map<string, string>();
    for (let i = 0; i < flags.length; i += 2) {
        const key = flags[i]!, value = flags[i + 1];
        if (!['--home', '--bundle'].includes(key) || options.has(key) || !value || value.startsWith('--') || !path.isAbsolute(value))
            throw Error('Explicit distinct absolute --home/--bundle required');
        options.set(key, value);
    }
    const home = options.get('--home'), bundleRoot = options.get('--bundle');
    if (!home)
        throw Error('Required --home');
    if (['stage', 'activate'].includes(command) && !bundleRoot)
        throw Error('Required --bundle');
    if (['recover', 'remove'].includes(command) && bundleRoot)
        throw Error('This operation accepts only --home');
    const result = command === 'stage'
        ? await stageBundle({ installationHome: home, bundleRoot: bundleRoot! })
        : command === 'activate'
            ? await activateBundle({ installationHome: home, bundleRoot: bundleRoot! })
            : command === 'recover' ? await recoverActivation(home) : await removeInstallation(home);
    console.log(JSON.stringify(result, null, 2));
}
const args = process.argv.slice(2);
try {
    await main(args);
}
catch (e) {
    const recovery = e instanceof StageCopyStorageError
        ? `Free space on the filesystem containing ${e.destinationParent} and retry the same ${args[0]} command. The payload contains ${e.payloadBytes} bytes of file data, plus filesystem overhead for the copy.`
        : e instanceof PinnedBootstrapMismatch
            ? replacementGuidance(e)
            : installationRecovery(e, 'Retain owned state and activation evidence; use explicit recovery or a compatible pinned bundle');
    console.error(JSON.stringify({ error: 'INSTALLATION_UNAVAILABLE', message: (e as Error).message, recovery }));
    process.exitCode = 2;
}
