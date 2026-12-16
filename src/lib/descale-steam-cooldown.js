import { monotonicNow } from './monotonic.js';
import { steamCoolEnoughToDescale } from './descale-gate.js';

export const STEAM_COOLDOWN_TIMEOUT_MS = 20 * 60 * 1000;
export const STEAM_COOLDOWN_TICK_MS = 1000;

export const COOLDOWN = Object.freeze({
    IDLE: 'idle',
    COOLING: 'cooling',
    COOL: 'cool',
    TIMEOUT: 'timeout',
    FAILED: 'failed',
    CANCELLED: 'cancelled',
});

export function createSteamCooldown({
    heater,
    reading,
    onChange = () => {},
    now = monotonicNow,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (timer) => clearTimeout(timer),
    timeoutMs = STEAM_COOLDOWN_TIMEOUT_MS,
    tickMs = STEAM_COOLDOWN_TICK_MS,
} = {}) {
    const heaterClaim = typeof heater?.claim === 'function' ? heater.claim() : heater;
    let phase = COOLDOWN.IDLE;
    let turnedOff = false;
    let run = 0;
    let deadline = 0;
    let timer = null;
    let settle = null;
    let pending = null;
    let writes = Promise.resolve();

    const serial = (write) => {
        const next = writes.then(write);
        writes = next.catch(() => {});
        return next;
    };

    const announce = () => {
        try { onChange(phase); } catch {  }
    };

    const stopTimer = () => {
        if (timer !== null) clearTimer(timer);
        timer = null;
    };

    const finish = (outcome, next = outcome) => {
        stopTimer();
        phase = next;
        const done = settle;
        settle = null;
        pending = null;
        announce();
        if (done) done(outcome);
    };

    const restore = () => {
        if (!turnedOff) return;
        turnedOff = false;
        serial(() => heaterClaim?.turnOn?.())
            .then((on) => on !== false, () => false)
            .then((on) => {
                if (!on) turnedOff = true;
            });
    };

    const check = () => {
        if (phase !== COOLDOWN.COOLING || settle === null) return;
        if (steamCoolEnoughToDescale(reading())) {
            finish(COOLDOWN.COOL);
            return;
        }
        if (now() >= deadline) {
            restore();
            finish(COOLDOWN.TIMEOUT);
            return;
        }
        stopTimer();
        timer = setTimer(() => {
            timer = null;
            check();
        }, tickMs);
        announce();
    };

    const start = () => {
        if (pending !== null) return pending;
        const mine = ++run;
        phase = COOLDOWN.COOLING;
        announce();
        pending = (async () => {
            await null;
            let answer = 'already off';
            if (heaterClaim && typeof heaterClaim.turnOffIfOn === 'function') {
                try {
                    answer = await serial(() => heaterClaim.turnOffIfOn());
                } catch {
                    answer = 'failed';
                }
            }
            if (answer === 'off') turnedOff = true;
            if (mine !== run) {
                if (phase !== COOLDOWN.COOLING) restore();
                return COOLDOWN.CANCELLED;
            }
            if (answer === 'failed') {
                finish(COOLDOWN.FAILED);
                return COOLDOWN.FAILED;
            }
            deadline = now() + timeoutMs;
            return new Promise((resolve) => {
                settle = resolve;
                check();
            });
        })();
        return pending;
    };

    const cancel = () => {
        if (phase !== COOLDOWN.COOLING) return;
        run += 1;
        restore();
        finish(COOLDOWN.CANCELLED, COOLDOWN.IDLE);
    };

    return Object.freeze({
        get phase() { return phase; },
        get turnedOff() { return turnedOff; },
        start,
        check,
        cancel,
        restore,
    });
}
