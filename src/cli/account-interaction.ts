import { authBrowserNotifications } from '../app/auth-browser.js';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import type { AuthInteraction, AuthEvent, AuthPrompt } from '@earendil-works/pi-ai';
import { displayLine, displayText } from '../ui/display-text.js';
import { escapeDisplayControls } from '../ui/inspection-text.js';
/**
 * Sign-in text comes from the provider's flow: it is shown cleaned of terminal sequences.
 * Addresses keep every character, with controls shown as visible escapes, so nothing is
 * silently removed from an address the owner is about to open. Display only.
 */
export function promptText(prompt: AuthPrompt): string {
    if (prompt.type === 'select')
        return displayText(prompt.message) + '\n' + prompt.options.map((option, index) =>
            `${index + 1}. ${displayLine(option.label)}${option.description ? ': ' + displayLine(option.description) : ''}`).join('\n') + '\n';
    return displayText(prompt.message);
}
export function noticeText(event: AuthEvent): string {
    if (event.type === 'auth_url')
        return `${event.instructions ? displayText(event.instructions) : 'Open this URL to sign in:'}\n${escapeDisplayControls(event.url)}\n`;
    if (event.type === 'device_code')
        return `Open ${escapeDisplayControls(event.verificationUri)}\nCode: ${displayLine(event.userCode)}\n`;
    return displayText(event.message) + '\n' + (event.type === 'info'
        ? (event.links ?? []).map(link => `${link.label ? displayLine(link.label) : 'Link'}: ${escapeDisplayControls(link.url)}\n`).join('') : '');
}
/** Terminal-only account interaction. Secrets never enter argv, history or output. */
export function terminalAccountInteraction(signal: AbortSignal): {
    interaction: AuthInteraction;
    close(): void;
} {
    if (!process.stdin.isTTY || !process.stderr.isTTY)
        throw new Error('Login requires an interactive terminal; use gitjig in a terminal');
    let hidden = false;
    const cancelled = new AbortController();
    const interactionSignal = AbortSignal.any([signal, cancelled.signal]);
    const output = new Writable({
        write(chunk, _encoding, callback) {
            if (!hidden)
                process.stderr.write(chunk);
            callback();
        }
    });
    // readline uses terminal cursor/echo handling; suppress all its secret-step
    // output, including submitted text. Do not use a persistent history file.
    const reader = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
    let closed = false;
    const close = () => {
        if (!closed) {
            closed = true;
            cancelled.abort();
            hidden = false;
            reader.close();
            output.end();
        }
    };
    reader.on('SIGINT', () => cancelled.abort());
    reader.on('close', () => cancelled.abort());
    const browser = authBrowserNotifications(interactionSignal,
        () => process.stderr.write('Browser could not open. Copy the sign-in URL above to continue.\n'));
    return {
        close, interaction: {
            signal: interactionSignal,
            async prompt(prompt) {
                const selectedSignal = prompt.signal ? AbortSignal.any([interactionSignal, prompt.signal]) : interactionSignal;
                selectedSignal.throwIfAborted();
                if (prompt.type === 'select') {
                    process.stderr.write(promptText(prompt));
                    const answer = await reader.question('Choice: ', { signal: selectedSignal });
                    const option = prompt.options[Number(answer) - 1];
                    if (!option)
                        throw new Error('Invalid account choice; start login again');
                    return option.id;
                }
                // A pasted authorization code is a credential too; the terminal UI masks it the same way.
                hidden = prompt.type === 'secret' || prompt.type === 'manual_code';
                try {
                    if (hidden)
                        process.stderr.write(promptText(prompt) + ': ');
                    return await reader.question(hidden ? '' : promptText(prompt) + ': ', { signal: selectedSignal });
                }
                finally {
                    if (hidden)
                        process.stderr.write('\n');
                    hidden = false;
                }
            },
            notify(event) {
                // The browser gets the original event; only the terminal copy is cleaned.
                browser(event);
                process.stderr.write(noticeText(event));
            },
        }
    };
}
