

/** ReaPrime's WebSocket prefix. Every row's `path` begins with it. */
export const WS_PREFIX = '/ws/v1';

/** What a message off a socket turned out to be. */
export const WS_MESSAGE = Object.freeze({
    /** A state/telemetry frame: the thing the channel exists to carry. */
    FRAME: 'frame',
    /** ReaPrime's `{"error": ...}` envelope. A signal — act on it, never plot it. */
    ERROR: 'error',
    /** The scale's `{"status": ...}` connection envelope. */
    STATUS: 'status',
    /** A reply to a command WE sent (devices connect/disconnect). */
    COMMAND_RESULT: 'commandResult',
    /** Not JSON, or JSON that is not an object. Never guessed at. */
    MALFORMED: 'malformed',
});

export const WS_CHANNELS = Object.freeze({
    machineSnapshot: Object.freeze({
        key: 'machineSnapshot',
        path: '/ws/v1/machine/snapshot',
        handlerFile: 'lib/src/services/webserver/de1handler.dart',
        handlerSymbol: 'De1Handler._handleSnapshot',
        carries: 'MachineSnapshot.toJson (machine.dart) — read it through rea-address.js',
        commands: null,
        note: 'The workhorse, ~10 Hz in a shot. The 15 Hz/66 ms figure elsewhere is the '
            + 'render budget, not the socket rate. Derived channels are OMITTED, not null. '
            + 'Survives a machine swap: _withDe1Ws re-attaches (ReaPrime 31ea7c1a), which is '
            + 'why socket-slot.js does not port.',
    }),
    scaleSnapshot: Object.freeze({
        key: 'scaleSnapshot',
        path: '/ws/v1/scale/snapshot',
        handlerFile: 'lib/src/services/webserver/scale_handler.dart',
        handlerSymbol: 'ScaleHandler._handleSnapshot',
        carries: 'WeightSnapshot (scale_controller.dart) — the ONE gravimetric source',
        commands: null,
        statusEnvelope: true,
        note: 'Interleaves {"status":"connected"|"disconnected"}. Status is a SIGNAL: it is '
            + 'the only notice that the scale left, since no further frames is otherwise '
            + 'indistinguishable from a scale that is simply not changing. The socket is '
            + 'held open across scale connect/disconnect cycles and websocket_v1.yml says '
            + 'in as many words that clients should NOT reconnect on a scale disconnect — '
            + 'so a `disconnected` status is never a reason to close this channel.',
    }),
    shotSettings: Object.freeze({
        key: 'shotSettings',
        path: '/ws/v1/machine/shotSettings',
        handlerFile: 'lib/src/services/webserver/de1handler.dart',
        handlerSymbol: 'De1Handler._handleShotSettings',
        carries: 'De1ShotSettings, re-emitted on change',
        commands: null,
        note: 'Read-back channel for the settings surfaces; pairs with '
            + 'POST /api/v1/machine/shotSettings.',
    }),
    shotState: Object.freeze({
        key: 'shotState',
        path: '/ws/v1/machine/shotState',
        handlerFile: 'lib/src/services/webserver/de1handler.dart',
        handlerSymbol: 'De1Handler._handleShotState',
        carries: 'Shot phase and decision frames from the shot sequencer',
        commands: null,
        note: 'One of the two channels the old tree opened with NO lifecycle policy at all — '
            + 'a second call leaked the first socket and doubled every frame.',
    }),
    waterLevels: Object.freeze({
        key: 'waterLevels',
        path: '/ws/v1/machine/waterLevels',
        handlerFile: 'lib/src/services/webserver/de1handler.dart',
        handlerSymbol: 'De1Handler._handleWaterLevels',
        carries: '{currentLevel, refillLevel} in MILLIMETRES',
        commands: null,
        note: 'mm->mL is skin-side (the 68-entry tank table has no ReaPrime counterpart). '
            + 'waterTank.js could not port until this module existed.',
    }),
    pistonPurge: Object.freeze({
        key: 'pistonPurge',
        path: '/ws/v1/machine/pistonPurge',
        handlerFile: 'lib/src/services/webserver/de1handler.dart',
        handlerSymbol: 'De1Handler._handlePistonPurge',
        carries: '{supported, status}, the same body as GET /machine/pistonPurge',
        commands: null,
        note: 'Sent at attach and on each status change. An unsupported machine sends one '
            + 'frame with supported false and nothing more.',
    }),
    devices: Object.freeze({
        key: 'devices',
        path: '/ws/v1/devices',
        handlerFile: 'lib/src/services/webserver/devices_handler.dart',
        handlerSymbol: 'DevicesHandler._handleDevicesSocket',
        carries: 'devices[], scanning, charging?, connectionStatus{} — read it through '
            + 'rea-devices.js',
        commands: Object.freeze(['scan', 'connect', 'disconnect']),
        commandResults: true,
        note: 'The ANSWER path: while connectionStatus.pendingAmbiguity is set, ReaPrime '
            + 'parks in a selection session and suppresses recovery until the choice arrives '
            + '(connection_manager.dart _connectImpl). Commands are serialised server-side '
            + 'through one queue (_handleDevicesSocket commandQueue).',
    }),
    display: Object.freeze({
        key: 'display',
        path: '/ws/v1/display',
        handlerFile: 'lib/src/services/webserver/display_handler.dart',
        handlerSymbol: 'DisplayHandler._handleWebSocket',
        carries: 'DisplayState frames (brightness / dim state)',
        commands: Object.freeze(['setBrightness', 'requestWakeLock', 'releaseWakeLock']),
        validateCommand(payload) {
            if (payload.command !== 'setBrightness') return null;
            const value = payload.brightness;
            if (!Number.isInteger(value) || value < 0 || value > 100) {
                return 'setBrightness needs an integer 0..100 (display_handler drops anything else silently)';
            }
            return null;
        },
        note: 'setBrightness takes an INT 0..100 and the handler drops anything else with a '
            + 'log line and no reply — validate before sending. The skin owns blanking; '
            + 'which side backs off on the wake edge is still open, and belongs '
            + 'to the screensaver component. This layer carries the command and holds no '
            + 'brightness policy of its own (the policy tangled into the '
            + 'old connectors is untangled here).',
    }),
    update: Object.freeze({
        key: 'update',
        path: '/ws/v1/update',
        handlerFile: 'lib/src/services/webserver/update_handler.dart',
        handlerSymbol: 'UpdateHandler._handleSocket',
        carries: 'UpdateState frames (check/download/install progress)',
        commands: Object.freeze(['check', 'install']),
        stateField: 'phase',
        note: 'Also how a background install is detected, compared against APP_VERSION. '
            + '`install` on an unsupported platform replies {error, url} — an error envelope '
            + 'carrying the fallback URL, which is a signal with a payload, not a frame. '
            + 'A frame with phase error also carries an error string; the phase keeps it a frame.',
    }),
    sensorSnapshot: Object.freeze({
        key: null,
        path: '/ws/v1/sensors/<id>/snapshot',
        templated: true,
        handlerFile: 'lib/src/services/webserver/sensors_handler.dart',
        handlerSymbol: 'SensorsHandler._handleSensorSnapshot',
        carries: 'one sensor\'s channel map — read it through rea-address.js',
        commands: null,
        note: 'An unknown id gets {"error":"not found"} AND THE SOCKET CLOSES. That close is '
            + 'the re-discovery trigger (rea-sensors.js): the id derives from the machine\'s '
            + 'deviceId, so a machine swap mints a new one and the old id is dead for good.',
    }),
    pluginEndpoint: Object.freeze({
        key: null,
        path: '/ws/v1/plugins/<id>/<endpoint>',
        templated: true,
        handlerFile: 'lib/src/services/webserver/plugins_handler.dart',
        handlerSymbol: 'PluginsHandler._handlePluginSocketEndpoint',
        carries: 'the plugin event payload, verbatim (data[\'payload\'])',
        commands: null,
        note: 'A plugin that is not loaded, or an endpoint that is not of websocket type, is '
            + 'answered with an HTTP 404/400 BEFORE the upgrade — so the socket never opens '
            + 'and a reconnecting client would dial it for ever. Plugin availability is a '
            + 'capability-shaped question: a missing plugin degrades to feature-absent '
            + '(rea-sockets.js `maxAttempts`), never to an error banner. The skin uses '
            + 'time-to-ready.reaplugin/timeToReady and '
            + 'decent-profile.reaplugin/profileGenerated.',
    }),
});

/** `/ws/v1/sensors/<id>/snapshot` for one sensor id. */
export function sensorSnapshotPath(sensorId) {
    if (typeof sensorId !== 'string' || sensorId === '') {
        throw new Error('sensorSnapshotPath: a sensor id is required');
    }
    return `${WS_PREFIX}/sensors/${encodeURIComponent(sensorId)}/snapshot`;
}

/** `/ws/v1/plugins/<id>/<endpoint>` for one plugin feed. */
export function pluginEndpointPath(pluginId, endpoint) {
    if (typeof pluginId !== 'string' || pluginId === '') {
        throw new Error('pluginEndpointPath: a plugin id is required');
    }
    if (typeof endpoint !== 'string' || endpoint === '') {
        throw new Error('pluginEndpointPath: an endpoint is required');
    }
    return `${WS_PREFIX}/plugins/${encodeURIComponent(pluginId)}/${encodeURIComponent(endpoint)}`;
}

/** A JSON object, and not an array. `[]` is not a frame — it has every key absent. */
export function isFrameObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** ReaPrime's refusal envelope: `{"error": …}` (`json_response.dart`). A SIGNAL, never a frame. */
export function isErrorEnvelope(value) {
    return isFrameObject(value) && typeof value.error === 'string';
}

export function isStatusEnvelope(value) {
    return isFrameObject(value) && typeof value.status === 'string' && !Object.hasOwn(value, 'timestamp');
}

export function classifyMessage(data, channel = undefined) {
    if (!isFrameObject(data)) {
        return { kind: WS_MESSAGE.MALFORMED, data };
    }
    if (channel && typeof channel.stateField === 'string' && typeof data[channel.stateField] === 'string') {
        return { kind: WS_MESSAGE.FRAME, data };
    }
    if (isErrorEnvelope(data)) {
        return { kind: WS_MESSAGE.ERROR, data, error: data.error };
    }
    if (channel && channel.commandResults && typeof data.operation === 'string') {
        return { kind: WS_MESSAGE.COMMAND_RESULT, data };
    }
    if (channel && channel.statusEnvelope && isStatusEnvelope(data)) {
        return { kind: WS_MESSAGE.STATUS, data, status: data.status };
    }
    return { kind: WS_MESSAGE.FRAME, data };
}

/** Look a channel row up by its path. Returns null for a path this table does not name. */
export function channelForPath(path) {
    if (typeof path !== 'string') return null;
    for (const channel of Object.values(WS_CHANNELS)) {
        if (channel.path === path) return channel;
        if (channel.templated && matchesTemplate(channel.path, path)) return channel;
    }
    return null;
}

function matchesTemplate(template, path) {
    const t = template.split('/');
    const p = path.split('/');
    if (t.length !== p.length) return false;
    return t.every((segment, i) => (segment.startsWith('<') && segment.endsWith('>')
        ? p[i].length > 0
        : segment === p[i]));
}
