import { callRoute } from '../data/rea-routes.js';
import { isNewRefusal, readRefusal } from '../lib/start-refusal.js';

const WAITS_MS = Object.freeze([0, 1000, 2000]);

export function createStartRefusalWatch({ transport, later, logger = null }) {
    async function read() {
        try {
            return readRefusal(await callRoute(transport, 'getMachineStartRefusal'));
        } catch (error) {
            if (logger && logger.warn) logger.warn(`the reason of a refused start did not read: ${error && error.message}`);
            return null;
        }
    }

    const pause = (ms) => new Promise((done) => { later(done, ms); });

    return {
        read,

        async reasonAfter(before, isCurrent) {
            if (!before) return null;
            for (const ms of WAITS_MS) {
                if (ms > 0) await pause(ms);
                if (!isCurrent()) return null;
                const after = await read();
                if (!isCurrent()) return null;
                if (isNewRefusal(before, after)) return after.reason;
            }
            return null;
        },
    };
}
