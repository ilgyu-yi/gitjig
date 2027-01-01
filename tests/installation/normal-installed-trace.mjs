// Runs inside the installed CLI or coordinator process. Never remap a resolved module.
import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

export function traceInstalledModules({ installedRoot, traceFile, cli }) {
    const sdk = new Set();
    const product = new Set();
    const directories = ['/dist/controller/', '/dist/platform/', '/dist/pi/'];
    if (!cli) directories.push('/dist/effects/');
    registerHooks({
        resolve(specifier, context, next) {
            const result = next(specifier, context);
            const url = result.url;
            if (url?.includes('/node_modules/@earendil-works/')) {
                if (!url.startsWith(installedRoot)) throw Error('Checkout SDK fallback refused');
                sdk.add(url);
            }
            if (directories.some(directory => url?.includes(directory))) {
                if (!url.startsWith(installedRoot)) throw Error('Checkout product fallback refused');
                product.add(url);
            }
            return result;
        },
    });
    process.once('exit', () => {
        const node = process.execPath;
        const entry = process.argv[1];
        const sdkModules = [...sdk].sort();
        const productModules = [...product].sort();
        const row = cli
            ? { node, cliEntry: entry, command: process.argv.slice(2, 4), ...cli, sdkModules, productModules }
            : { node, entry, sdk: sdkModules, product: productModules };
        appendFileSync(traceFile, JSON.stringify(row) + '\n', { mode: 0o600 });
    });
}
