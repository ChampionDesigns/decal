import { MACHINE_SUBSTATE as S } from './machine-state.js';

const row = (substate, code, name, meaning, action, powerCycle, report = true) => Object.freeze({
    substate, code, name, meaning, action, powerCycle, report,
});

const CALCULATION = 'An internal calculation failed.';
const CHECK = 'An internal check failed.';

export const MACHINE_ERRORS = Object.freeze([
    row(S.ERROR_NA_N, 200, 'Error_NaN', CALCULATION, null, true),
    row(S.ERROR_INF, 201, 'Error_Inf', CALCULATION, null, true),
    row(S.ERROR_GENERIC, 202, 'Error_Generic', 'The machine stopped with an internal error.', null, true),
    row(S.ERROR_ACC, 203, 'Error_ACC', 'An internal controller does not answer.', null, false),
    row(S.ERROR_T_SENSOR, 204, 'Error_TSensor', 'A temperature sensor is faulty.', null, false),
    row(S.ERROR_P_SENSOR, 205, 'Error_PSensor', 'The pressure sensor is faulty.', null, false),
    row(S.ERROR_W_LEVEL, 206, 'Error_WLevel', 'The water level sensor is faulty.', null, false),
    row(S.ERROR_DIP, 207, 'Error_DIP',
        'A switch setting inside the machine allows only a firmware update.',
        'Update the firmware, or ask Decent support to change the switch setting.', false),
    row(S.ERROR_ASSERTION, 208, 'Error_Assertion', CHECK, null, true),
    row(S.ERROR_UNSAFE, 209, 'Error_Unsafe', CHECK, null, false),
    row(S.ERROR_INVALID_PARAM, 210, 'Error_InvalidParm', CHECK, null, true),
    row(S.ERROR_FLASH, 211, 'Error_Flash', 'The internal storage has a fault.', null, true),
    row(S.ERROR_OOM, 212, 'Error_OOM', 'The machine ran out of memory.', null, true),
    row(S.ERROR_DEADLINE, 213, 'Error_Deadline', 'An internal timing check failed.', null, true),
    row(S.ERROR_HI_CURRENT, 214, 'Error_HiCurrent', 'The current is too high.', null, false),
    row(S.ERROR_LO_CURRENT, 215, 'Error_LoCurrent',
        'The machine does not heat up.', 'Start a drink or wake the machine to try again.', false),
    row(S.ERROR_BOOT_FILL, 216, 'Error_BootFill',
        'The start-up water test found no pressure. There may be no water, or a leak.',
        'Check that the water tank is full, and look for leaks.', false),
    row(S.ERROR_NO_AC, 217, 'Error_NoAC',
        'The heater has no power. The mains power is off or the power board does not answer.',
        'Check the mains power. The error clears by itself when the power is back.', false),
    row(S.ERROR_PUMP_ZERO, 218, 'Error_PumpZero',
        'The pump reset after a job did not complete.',
        'Put the machine to sleep and wake it. It then tries again. If this error comes back, contact Decent support.',
        false, false),
    row(S.ERROR_PUMP_NEEDS_CALIBRATION, 219, 'Error_PumpNeedsCalibration',
        'The pump needs its one-time set-up.', 'This needs a service set-up.', false),
    row(S.ERROR_FRONT_SWITCH_OFF, 220, 'Error_FrontSwitchOff', 'The front switch is off.', null, false),
    row(S.ERROR_PUMP_FAULT, 221, 'Error_PumpFault', 'The pumps do not work. No drink can start.', null, true),
    row(S.ERROR_PUMP_SILENT, 222, 'Error_PumpSilent', 'A pump board stopped answering.', null, true),
]);

export const MACHINE_ERROR_WORDS = Object.freeze({
    headline: 'Machine Error: {name} ({code})',
    unknownHeadline: 'Machine Error',
    unknownCause: 'The machine did not report a known cause.',
    powerCycle: 'Turn the machine off at the back. Wait 10 seconds. Turn it on again, then press the front switch.',
    powerCycleDe1: 'Turn the machine off and on again to clear it.',
    comesBack: 'If it comes back, contact Decent support.',
    report: 'Report this error to Decent support.',
    status: 'Machine error',
});

const BY_SUBSTATE = new Map(MACHINE_ERRORS.map((entry) => [entry.substate, entry]));

const DE1_ROWS = new Map([
    row(S.ERROR_DIP, 207, 'Error_DIP',
        'A switch setting inside the machine holds it in the error state.',
        BY_SUBSTATE.get(S.ERROR_DIP).action, false),
    row(S.ERROR_LO_CURRENT, 215, 'Error_LoCurrent', 'There is no current when a load is on.', null, false),
    row(S.ERROR_NO_AC, 217, 'Error_NoAC', 'The front button is off.', 'Turn the front button on.', false, false),
].map((entry) => [entry.substate, entry]));

export function machineErrorFor(substate, machineClass = null) {
    if (machineClass === 'de1' && DE1_ROWS.has(substate)) return DE1_ROWS.get(substate);
    return BY_SUBSTATE.get(substate) ?? null;
}
