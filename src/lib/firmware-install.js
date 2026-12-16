import { callRoute } from '../data/rea-routes.js';

export const INSTALL_READ_TIMEOUT_MS = 1500;

export const INSTALL_READ_MISSES = 3;

export const INSTALL_POLL_MS = Object.freeze({ running: 2000, quiet: 15000 });

function installRuns(catalog) {
    const state = catalog && typeof catalog === 'object' && catalog.operation && typeof catalog.operation === 'object'
        ? catalog.operation.state
        : null;
    return typeof state === 'string' && state !== '' && state !== 'idle';
}

function answeredNo(result) {
    const status = result && Number.isInteger(result.status) ? result.status : 0;
    return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export async function readInstallRuns(transport, { timeoutMs = INSTALL_READ_TIMEOUT_MS } = {}) {
    if (!transport || typeof transport.request !== 'function') return null;
    try {
        const result = await callRoute(transport, 'getMachineFirmware', { timeoutMs, conditional: false });
        if (result && result.ok) return installRuns(result.data);
        return answeredNo(result) ? false : null;
    } catch {
        return null;
    }
}
