// A local preparation can start 75 serial processes across the fixture,
// Git supervision and projection. Allow for cold starts and teardown.
export const nativePreparationMs = 60_000;

const sessionSeconds = 60;
const driverMs = (sessionSeconds + 10) * 1000;
export const preparationTerminal = Object.freeze({
    sessionSeconds,
    driverMs,
    caseMs: 30_000 + driverMs, // Register the receiver before opening the terminal.
});

// Retain the allowance for the rest of the suite, including the hosted cases.
export function preparationGroupSeconds({ nativeCases, otherSeconds }) {
    const casesMs = nativeCases * nativePreparationMs + preparationTerminal.caseMs;
    return Math.ceil((casesMs + otherSeconds * 1000) / 60_000) * 60;
}

// A send first prepares a real receiver. After a known refusal the same
// operation can open a second terminal to prepare again and send.
export function sendCaseMs(terminals) {
    return nativePreparationMs + terminals * driverMs;
}
