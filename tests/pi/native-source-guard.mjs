/** This preload runs next to a private copy of the source build. */
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { registerHooks, syncBuiltinESMExports } from 'node:module';

const candidate = new URL('./candidate/', import.meta.url).href;
const trace = new URL('./trace.json', import.meta.url);
const urls = new Set();
let attempts = 0;

function deny() {
    attempts++;
    throw Error('AUX_TEST_NO_NETWORK');
}

globalThis.fetch = deny;
net.Socket.prototype.connect = deny;
for (const api of [http, https]) {
    api.request = deny;
    api.get = deny;
}
syncBuiltinESMExports();

const copied = ['/dist/pi/', '/@gitjig/pi-claude-bridge-host/', '/@anthropic-ai/claude-agent-sdk/'];
registerHooks({
    resolve(specifier, context, next) {
        const result = next(specifier, context);
        if (copied.some(part => result.url.includes(part))) {
            if (!result.url.startsWith(candidate)) throw Error('AUX_WRONG_SOURCE_RESOLUTION');
            urls.add(result.url);
        }
        return result;
    },
});

process.on('exit', () => {
    const bytes = JSON.stringify({ urls: [...urls], attempts });
    if (bytes.length > 1_048_576) process.exitCode = 1;
    else fs.writeFileSync(trace, bytes, { mode: 0o600 });
    if (attempts) process.exitCode = 1;
});
