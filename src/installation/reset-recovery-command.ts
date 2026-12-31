import { boundLauncher, quoteShellOperand, unsafeShellOperand } from './bound-launcher.js';

/** Display only. Control-bearing paths require the owner to supply the operand. */
export function resetRecoveryCommand(home: string, action: 'recover' | 'backup-recover'): string {
    if (unsafeShellOperand(home))
        return `gitjig reset ${action} with --home set to the original application home`;
    const launcher = boundLauncher(home);
    return `${launcher ? quoteShellOperand(launcher) : 'gitjig'} reset ${action} --home ${quoteShellOperand(home)}`;
}
