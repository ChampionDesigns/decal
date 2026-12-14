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

    return Object.freeze({
        async turnOffIfOn() {
            const model = await open();
            try {
                if (!(Number(model.machineValue(STEAM_SWITCH.field)) > 0)) return 'already off';
                return (await write(model, false)) ? 'off' : 'failed';
            } finally {
                model.destroy();
            }
        },

        async turnOn() {
            const model = await open();
            try {
                return await write(model, true);
            } finally {
                model.destroy();
            }
        },
    });
}
