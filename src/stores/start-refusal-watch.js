import { callRoute } from '../data/rea-routes.js';
import { REQUEST_CODE, readRefusal } from '../lib/start-refusal.js';
import { readingOf } from './descale-store.js';

const WAITS_MS = Object.freeze([0, 1000, 2000]);
const STATE_REPORT_MS = 500;

export function createStartRefusalWatch({ transport, machine, later, logger = null }) {
    const log = logger && logger.scope ? logger.scope('startRefusal') : logger;
    let count = null;
    let epoch = 0;
    let watched = null;

    machine.subscribe((state) => {
        if (watched && readingOf(state).machineState === watched.reached) watched = null;
    });

    const pause = (ms) => new Promise((done) => { later(done, ms); });

    async function read() {
        const mine = epoch;
        let refusal = null;
        try {
            refusal = readRefusal(await callRoute(transport, 'getMachineStartRefusal'));
        } catch (error) {
            if (log && log.warn) log.warn(`the reason of a refused start did not read: ${error && error.message}`);
        }
        if (mine !== epoch || !refusal) return null;
        const isNew = count !== null && count !== refusal.count;
        count = refusal.count;
        return isNew ? refusal : null;
    }

    return {
        read,

        begin(request, reached = request) {
            const mine = { reached };
            watched = mine;

            async function check() {
                if (watched !== mine) return null;
                const refusal = await read();
                if (refusal?.requestedState !== REQUEST_CODE[request]) return null;
                await pause(STATE_REPORT_MS);
                return watched === mine ? refusal.reason : null;
            }

            return {
                check,
                async reason() {
                    for (const ms of WAITS_MS) {
                        if (ms > 0) await pause(ms);
                        const reason = await check();
                        if (reason !== null || count === null || watched !== mine) return reason;
                    }
                    return null;
                },
            };
        },

        end() { watched = null; },

        forget() {
            epoch += 1;
            count = null;
            watched = null;
        },
    };
}
