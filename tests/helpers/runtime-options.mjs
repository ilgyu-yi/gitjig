// Exercise optional runtime controls through their visible entry before choosing a field/action.
export function runtimeOptions(choose) {
    return async (title, labels) => labels.includes('More runtime options')
        ? 'More runtime options' : choose(title, labels);
}
