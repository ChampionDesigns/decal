import { monotonicNow } from '../lib/monotonic.js';
import { channelForPath } from './rea-ws-channels.js';

export const RECONNECT_CLASS = Object.freeze({
    CRITICAL: 'critical',
    STANDARD: 'standard',
    BACKGROUND: 'background',
});

export const RECONNECT_POLICY = Object.freeze({
    [RECONNECT_CLASS.CRITICAL]: Object.freeze({ baseMs: 2000, decay: 1.5, maxMs: 10000, jitterPercent: 30, stableAfterMs: 5000 }),
    [RECONNECT_CLASS.STANDARD]: Object.freeze({ baseMs: 3000, decay: 1.5, maxMs: 30000, jitterPercent: 30, stableAfterMs: 5000 }),
    [RECONNECT_CLASS.BACKGROUND]: Object.freeze({ baseMs: 5000, decay: 1.5, maxMs: 30000, jitterPercent: 30, stableAfterMs: 5000 }),
});

const CLASS_OF_CHANNEL = Object.freeze({
    machineSnapshot: RECONNECT_CLASS.CRITICAL,
    devices: RECONNECT_CLASS.CRITICAL,
    scaleSnapshot: RECONNECT_CLASS.STANDARD,
    shotSettings: RECONNECT_CLASS.STANDARD,
    shotState: RECONNECT_CLASS.STANDARD,
    waterLevels: RECONNECT_CLASS.STANDARD,
    display: RECONNECT_CLASS.STANDARD,
});

function pathOf(url) {
    try {
        return new URL(String(url), 'http://socket.invalid').pathname;
    } catch {
        return null;
    }
}

export function reconnectClassFor(url) {
    const channel = channelForPath(pathOf(url));
    return (channel && CLASS_OF_CHANNEL[channel.key]) || RECONNECT_CLASS.BACKGROUND;
}

export function reconnectDelay(policy, failures, random = Math.random) {
    const count = Number.isInteger(failures) && failures > 0 ? failures : 0;
    const full = Math.min(policy.baseMs * policy.decay ** count, policy.maxMs);
    const draw = Math.min(Math.max(Number(random()) || 0, 0), 1);
    return Math.round(full * (1 - (policy.jitterPercent / 100) * draw));
}

export function attachReconnectPolicy(socket, policy, { now = monotonicNow, random = Math.random } = {}) {
    let failures = 0;
    let openedAt = null;
    socket.reconnectDecay = 1;
    socket.maxReconnectInterval = policy.maxMs;
    socket.reconnectInterval = reconnectDelay(policy, 0, random);
    const onOpen = () => { openedAt = now(); };
    const onConnecting = (event) => {
        if (!event || !('code' in event)) return;
        if (openedAt !== null && now() - openedAt >= policy.stableAfterMs) failures = 0;
        openedAt = null;
        socket.reconnectInterval = reconnectDelay(policy, failures, random);
        failures += 1;
    };
    socket.addEventListener('open', onOpen);
    socket.addEventListener('connecting', onConnecting);
    return () => {
        socket.removeEventListener('open', onOpen);
        socket.removeEventListener('connecting', onConnecting);
    };
}
