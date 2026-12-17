import { validateToolArguments } from '@earendil-works/pi-ai';

// Pi's agent loop prepares original arguments before its schema validator runs.
export function validatePreparedToolCall(tool, call) {
    const prepared = tool.prepareArguments ? tool.prepareArguments(call.arguments) : call.arguments;
    return validateToolArguments(tool, { ...call, arguments: prepared });
}
