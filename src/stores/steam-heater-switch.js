import { createSettingsLeafModel, COMMIT_REFUSAL } from './settings-leaf-model.js';
import { SETTINGS_ROWS } from '../lib/settings-leaves.js';

const STEAM_SWITCH = SETTINGS_ROWS.find((row) => row.id === 'machine-steam-enabled');

export function createSteamHeaterSwitch({
    settings, machine, limits = null, machineClass = null, logger = undefined,
} = {}) {
    if (!STEAM_SWITCH || !settings || !machine || typeof machine.write !== 'function') return null;

    const open = async () => {
        const model = createSettingsLeafModel({ settings, machine, limits, machineClass, logger });
        await settings.load?.(STEAM_SWITCH.zeroSwitch);
        await model.loadMachine();
        return model;
    };

    const write = async (model, on) => {
        const staged = await model.set(STEAM_SWITCH, on);
        if (!staged.ok) return false;
        const saved = await model.commit();
        return saved.ok === true || (saved.reason === COMMIT_REFUSAL.MEMORY_NOT_SAVED && saved.wrote > 0);
    };

    let writes = Promise.resolve();
    let held = false;
    let owner = null;

    const serial = (step) => {
        const next = writes.then(step);
        writes = next.catch(() => {});
        return next;
    };

    const turnOffFor = (claim) => serial(async () => {
        const model = await open();
        try {
            const raw = model.machineValue(STEAM_SWITCH.field);
            const value = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
            if (!Number.isFinite(value)) return 'failed';
            if (!(value > 0)) {
                if (!held || claim === null) return 'already off';
                owner = claim;
                return 'off';
            }
            if (!(await write(model, false))) return 'failed';
            if (claim !== null) {
                held = true;
                owner = claim;
            }
            return 'off';
        } finally {
            model.destroy();
        }
    });

    const turnOnFor = (claim) => serial(async () => {
        if (claim !== null && (!held || owner !== claim)) return true;
        const model = await open();
        try {
            const on = await write(model, true);
            if (on) {
                held = false;
                owner = null;
            }
            return on;
        } finally {
            model.destroy();
        }
    });

    return Object.freeze({
        claim() {
            const claim = {};
            return Object.freeze({
                turnOffIfOn: () => turnOffFor(claim),
                turnOn: () => turnOnFor(claim),
            });
        },

        turnOffIfOn() {
            return turnOffFor(null);
        },

        turnOn() {
            return turnOnFor(null);
        },
    });
}
