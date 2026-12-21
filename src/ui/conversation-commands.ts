import type { AgentSession } from '@earendil-works/pi-coding-agent';
type AgentMessage = AgentSession['messages'][number];
import type { HostCommand, HostCommandOutcome } from './host-commands.js';
import { showSessionInspection, type SessionInspectionHost } from './session-inspection.js';
/** The same last-assistant convention as Pi's public live session helper. */
export function lastAssistantText(messages: readonly AgentMessage[]): string | undefined {
    const message = [...messages].reverse().find(value => value.role === 'assistant' && !(value.stopReason === 'aborted' && value.content.length === 0));
    if (!message || message.role !== 'assistant')
        return undefined;
    return message.content.filter(value => value.type === 'text').map(value => value.text).join('').trim() || undefined;
}
interface ConversationCommands extends SessionInspectionHost {
    resume(id?: string): Promise<HostCommandOutcome>;
    fork(kind: 'fork' | 'clone', target: string): Promise<HostCommandOutcome>;
    input(title: string, value: string): Promise<string | undefined>;
    copy(text: string): Promise<void>;
    notice(text: string): void;
}
export function conversationCommands(host: ConversationCommands): HostCommand[] {
    const { controller } = host;
    return [
        {
            name: 'resume', descriptionId: 'command.description.resume', argumentHint: '[conversation-id]',
            run: async (argument) => host.resume(argument || undefined)
        },
        { name: 'fork', descriptionId: 'command.description.fork', run: async (_argument, target) => host.fork('fork', target) },
        { name: 'clone', descriptionId: 'command.description.clone', run: async (_argument, target) => host.fork('clone', target) },
        {
            name: 'name', descriptionId: 'command.description.name', argumentHint: '[name | --reset]', run: async (argument, target) => {
                const view = controller.inspectConversation(target);
                const value = argument === '--reset'
                    ? null
                    : argument || await host.input('Conversation display name · 1..120 UTF-16 code units', view.userLabel ?? '');
                if (value === undefined)
                    return 'cancelled';
                controller.setConversationName({ conversationId: target, expectedGeneration: view.generation, name: value });
                host.notice(value === null ? 'Conversation name reset; role and history kept' : 'Conversation name saved; role and history kept');
            }
        },
        {
            name: 'session', descriptionId: 'command.description.session', opensInspection: () => true, run: async (_argument, target) => {
                await showSessionInspection(host, target);
                return 'completed';
            }
        },
        {
            name: 'copy', descriptionId: 'command.description.copy', run: async (_argument, target) => {
                const before = controller.inspectConversation(target), history = await controller.getConversationHistory(target);
                const current = controller.inspectConversation(target);
                if (current.generation !== before.generation || current.historyRef !== before.historyRef ||
                    current.nativeSessionId !== before.nativeSessionId || current.deleted || current.archived)
                    throw new Error('Conversation history changed during copy; retry for the intended target');
                if (!history)
                    throw new Error('No assistant text to copy; this conversation has no native history');
                const text = lastAssistantText(history.sessionManager.buildSessionProjection().messages);
                if (!text)
                    throw new Error('No assistant text to copy in the current branch');
                if (Buffer.byteLength(text, 'utf8') > 1024 * 1024)
                    throw new Error('Assistant text exceeds the 1MiB clipboard limit');
                await host.copy(text);
                host.notice('Last assistant text copied');
            }
        },
    ];
}
