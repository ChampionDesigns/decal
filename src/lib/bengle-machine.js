export function isBengleMachine(capabilities) {
    const answer = capabilities?.machineClass?.() ?? null;
    return answer === 'bengle';
}
