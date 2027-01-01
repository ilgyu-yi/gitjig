/** Git reserves these .git spellings under protectNTFS and protectHFS. */
export function isGitAdministrationComponent(component: string): boolean {
    const name = component.replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, '').toLowerCase();
    return /^(\.git|git~\d+)[. ]*(:|$)/.test(name);
}
