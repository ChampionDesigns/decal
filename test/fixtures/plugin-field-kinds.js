export const FIELD_KINDS_PLUGIN = Object.freeze({
    id: 'kinds.reaplugin',
    name: 'Grinder log',
    author: 'Example author',
    description: 'Keeps a record of grinder settings next to each shot.',
    version: '2.4.0',
    apiVersion: 1,
    settings: {
        Upload: {
            type: 'boolean',
            label: 'Send each grinder setting to the shot record as soon as the shot finishes',
            description: 'When this is off, the setting is kept on the tablet only.',
            default: true,
        },
        Grinder: {
            type: 'string',
            label: 'Grinder',
            description: 'The name that the shot record shows.',
        },
        Interval: {
            type: 'number',
            label: 'Check interval',
            description: 'How often the plugin reads the grinder.',
            min: 60,
            max: 3600,
            unit: 's',
            default: 300,
        },
        ApiKey: {
            type: 'string',
            label: 'Service key',
            description: 'The key from your grinder service account.',
            secure: true,
        },
    },
    api: [],
    loaded: true,
    autoLoad: true,
});

export const FIELD_KINDS_VALUES = Object.freeze({
    Upload: true,
    Grinder: 'Niche Zero with the long burr carrier and a very long name that has to wrap',
    Interval: 300,
    ApiKey: { isSet: true },
});

export const NO_SETTINGS_PLUGIN = Object.freeze({
    id: 'quiet.reaplugin',
    name: 'Quiet hours',
    author: 'Example author',
    description: 'Dims the screen at night.',
    version: '1.0.0',
    apiVersion: 1,
    settings: {},
    api: [],
    loaded: true,
    autoLoad: false,
});
