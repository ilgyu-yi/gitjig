import { stripTerminalSequences } from '@earendil-works/pi-tui';

/**
 * Multi-line untrusted text shown as text: terminal sequences and carriage returns are removed,
 * newline and tab kept, other controls become a space. Display only; callers keep the original
 * for history and model context.
 */
export const displayText = (text: string): string =>
    stripTerminalSequences(text).replace(/\r/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/gu, ' ');

/** Command output: a lone carriage return (progress redraw) becomes a line break before cleaning. */
export const displayOutput = (text: string): string => displayText(text.replace(/\r\n/g, '\n').replace(/\r/g, '\n'));

/** One-line untrusted label: the same cleaning with line breaks flattened, cut at `limit` characters. */
export const displayLine = (text: string, limit = 4096): string =>
    stripTerminalSequences(text).replace(/[\x00-\x1f\x7f-\x9f]/gu, ' ').slice(0, limit);
