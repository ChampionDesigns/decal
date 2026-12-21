const point = (pressure, flow) => Object.freeze({ pressure, flow });

export const FIRMWARE_DEFAULT_BLOCK = Object.freeze({
    version: 2,
    pump_curve: Object.freeze([
        point(1.0, 20.0),
        point(1.5, 18.5),
        point(2.0, 9.0),
        point(2.5, 7.4),
        point(4.0, 6.8),
        point(6.5, 5.8),
        point(9.0, 4.8),
        point(11.9, 3.8),
    ]),
    flow_tau: 0.7,
    flow_mode: 'both',
    pressure_tau: 0.9,
    pressure_mode: 'both',
    pressure_filter_tau: 0.8,
    pressure_ramp_tau: 1.7,
    flow_ramp_tau: 0.6,
});

export const DEFAULTS_SOURCE = Object.freeze({ MACHINE: 'machine', BUILTIN: 'builtin' });

export const BUILTIN_DEFAULTS = Object.freeze({ block: FIRMWARE_DEFAULT_BLOCK, source: DEFAULTS_SOURCE.BUILTIN });
