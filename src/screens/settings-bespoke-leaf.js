/**
 * <settings-bespoke-leaf> — the settings leaves that need layout no archetype covers.
 */

import { css, html, nothing, render as renderTemplate } from 'lit';

import { UiElement, selectionSurface } from 'src/components/base.js';
import { typeRoles } from 'src/components/type-roles.js';
import { I18nController, unitLabel } from 'src/lib/i18n.js';

/* THE LIBRARY, COMPOSED. Every one shipped in waves 1-4. */
import 'src/components/ui-card.js';
import 'src/components/ui-card-grid.js';
import 'src/components/ui-definition-card.js';
import 'src/components/ui-tile-grid.js';
import 'src/components/ui-wizard-column.js';
import 'src/components/ui-colour-swatch-row.js';
import 'src/components/ui-progress-track.js';
import 'src/components/ui-empty-state.js';
import 'src/components/ui-bank.js';
import 'src/components/ui-switch.js';
import 'src/components/ui-button.js';
import 'src/components/ui-stepper.js';
import 'src/components/ui-file-button.js';
import 'src/components/ui-colour-wheel.js';
import 'src/components/ui-dialog.js';

import 'src/components/ui-time-picker.js';
import 'src/components/ui-list-row.js';
import 'src/components/ui-confirm-dialog.js';
import 'src/components/ui-text-field.js';
import 'src/components/ui-notes-editor.js';
import 'src/components/ui-status-chip.js';
import 'src/components/ui-keycap.js';
import 'src/components/ui-select.js';
import 'src/components/ui-numeric-keypad.js';
import 'src/components/ui-badge.js';

import { FAN_THRESHOLD_AFTER_RESET } from 'src/lib/machine-limits.js';
import { LED_BANKS, LED_STATUS, LED_REFUSAL } from 'src/stores/led-strip-store.js';
import {
    CAL_STEP, CAL_LOAD, CAL_REFUSAL, CAL_STATUS_NONE, CAL_COMMAND, CAL_COMMAND_PHASE, isCalibrationInProgress,
} from 'src/stores/calibration-store.js';
import { KEEP_AWAKE_RANGE, PRESENCE_STATUS } from 'src/stores/presence-store.js';
import { SENSOR_LOAD, SENSOR_OUTCOME } from 'src/stores/sensor-calibration-store.js';
import {
    CORRECTION_PROBLEM, SENSOR_KIND, SENSOR_TARGETS, correctionProblem, formatCalibration, formatReading,
    previewCalibration, referenceRange, resetProblem, sensorTarget,
} from 'src/lib/sensor-calibration.js';
import { MANAGE, MANAGE_REASON, PLUGINS_STATUS, VISUALIZER_PLUGIN_ID, pluginHasSettings, settingFields } from 'src/stores/plugins-store.js';
import { ACCOUNT_STATUS } from 'src/stores/decent-account-store.js';
import { SUPPORT_STATUS, SUPPORT_REFUSAL, SEND_STATUS } from 'src/stores/decent-support-store.js';
import { FEEDBACK_STATUS, FEEDBACK_REFUSAL, FEEDBACK_TYPES } from 'src/stores/feedback-store.js';
import { SCAN_STATUS } from 'src/stores/scale-connect-store.js';
import { DEVICE_STATE, DEVICE_TYPE } from 'src/data/rea-devices.js';

import { hasReading } from 'src/data/reading.js';
import { valueOf } from 'src/stores/feed-store.js';
import { READING_FRESHNESS, freshnessOf } from 'src/lib/feed-freshness.js';
import {
    OUTCOME as PURGE_OUTCOME, PURGE_PHASE, REFUSAL_WORDS as PURGE_REFUSAL_WORDS,
    causeLabel, resultLabel, stepFraction,
} from 'src/lib/piston-purge.js';
import { refusalWords } from 'src/lib/start-refusal.js';

import { checkFirmwareImage, catalogCarriesNothingFor, IMAGE_VERDICT, FIRMWARE_HEADER_BYTES, MACHINE_CLASS_NAMES } from 'src/lib/firmware-image.js';
import { SETTINGS_ROWS, rowsForLeaf } from 'src/lib/settings-leaves.js';
import { leafFor, leafShownOn, navName, rowShownOn, shownOnMachine } from 'src/lib/settings-nav.js';
import { REQUEST_STATUS } from 'src/stores/machine-state-store.js';
import { SCREENSAVER_DEFAULT_IMAGE } from 'src/components/ui-screensaver.js';
import { SCREENSAVER_IMAGE_LIMIT } from 'src/lib/screensaver-images.js';
import { settingsImagesFor } from 'src/screens/settings-images.js';
import { MACHINE_STATE } from 'src/data/machine-state.js';
import { BINDABLE_ACTIONS, bindingsByAction, conflictFor, keyLabel, normaliseKey, withBinding } from 'src/lib/key-bindings.js';

import { shortDate, shortDateTime } from 'src/lib/short-date.js';

import { failureRefusal } from 'src/lib/history-viewer.js';

import { clockTime, clockTimeFromMinutes, normaliseClockFormat } from 'src/lib/wall-clock.js';
/* The wire's own "HH:MM" -> {h24, m}, from the module that owns that parse. A schedule's
 * `time` arrives as that string and the label above needs the pair. */
import { parseTime24 } from 'src/lib/time-picker-core.js';

import { SAVED_IMMEDIATELY_NOTE } from 'src/lib/header-commit.js';
import { WAKE_CHOICE, wakeChoice, wakeProfileOptions } from 'src/lib/wake-profile.js';
import { WAKE_PROFILE_KEY } from 'src/stores/wake-profile-store.js';
import { LIBRARY_STATUS } from 'src/stores/profile-library-store.js';
import { DESCALE_PAGE, GUIDED_DESCALE, descalePage } from 'src/lib/descale.js';
import 'src/screens/settings-descale-page.js';
import 'src/screens/settings-group-cleaning-page.js';
import { DESCALE_STEAM_MAX_C } from 'src/lib/descale-gate.js';
import { COOLDOWN, createSteamCooldown } from 'src/lib/descale-steam-cooldown.js';
import { DEFAULT_TEMP_UNIT, TEMP_UNIT_KEY, formatTemperature, normaliseUnit } from 'src/lib/temperature.js';

const AUTOMATIC_LANGUAGE = 'auto';

export const BESPOKE_NUMBER_FIELDS = Object.freeze({
    'schedule-keep-awake': Object.freeze({ heading: 'Stay awake for', range: KEEP_AWAKE_RANGE }),
});

/** The keypad reads ONE limits object with ONE key in it — the field's own. */
const bespokeLimitsFor = (id) => (BESPOKE_NUMBER_FIELDS[id]
    ? Object.freeze({ [id]: BESPOKE_NUMBER_FIELDS[id].range })
    : null);

export const LED_PRESETS = Object.freeze([
    Object.freeze({ hex: '#000000', label: 'Off' }),
    Object.freeze({ hex: '#ffaa55', label: 'Warm White' }),
    Object.freeze({ hex: '#ffd9a0', label: 'Soft White' }),
    Object.freeze({ hex: '#eaf2ff', label: 'Daylight' }),
    Object.freeze({ hex: '#ff7a00', label: 'Amber' }),
    Object.freeze({ hex: '#ff2200', label: 'Red' }),
    Object.freeze({ hex: '#0ca581', label: 'Green' }),
    Object.freeze({ hex: '#00c2d1', label: 'Cyan' }),

    Object.freeze({ hex: '#7a3ff2', label: 'Purple' }),
    Object.freeze({ hex: '#315c70', label: 'Slate Blue' }),
    Object.freeze({ hex: '#ffffff', label: 'Cool White' }),
    Object.freeze({ hex: '#ffc46b', label: 'Candle' }),
    Object.freeze({ hex: '#ff4f8b', label: 'Pink' }),
    Object.freeze({ hex: '#2b6cff', label: 'Blue' }),
    Object.freeze({ hex: '#0a6b3d', label: 'Forest' }),
    Object.freeze({ hex: '#b8b8b8', label: 'Grey' }),
]);

export function skinVersionText(version) {
    const text = typeof version === 'string' ? version.trim() : '';
    if (!text) return '';
    return /^v/i.test(text) ? text : `v${text}`;
}

const THEME_ITEMS = Object.freeze([
    Object.freeze({ value: 'dark', label: 'Dark' }),
    Object.freeze({ value: 'light', label: 'Light' }),
]);

const LED_ZONE_ITEMS = Object.freeze([
    Object.freeze({ value: 'front', label: 'Front', zones: Object.freeze(['frontStrip', 'frontSwitch']) }),
    Object.freeze({ value: 'rear', label: 'Rear', zones: Object.freeze(['backStrip']) }),
    Object.freeze({ value: 'both', label: 'Both', zones: Object.freeze(['frontStrip', 'frontSwitch', 'backStrip']) }),
]);

const LED_GRID_ZONES = Object.freeze(LED_ZONE_ITEMS.filter((item) => item.zones.length === 1
    || item.value === 'front'));

/** The wire zones one bank cell stands for, or an empty list for a name it does not have. */
function ledZonesFor(value) {
    return LED_ZONE_ITEMS.find((item) => item.value === value)?.zones ?? [];
}

/** What a group READS as: its first zone. See the table's note. */
function ledLeadZone(value) {
    return ledZonesFor(value)[0] ?? null;
}

const LED_BANK_ITEMS = Object.freeze([
    Object.freeze({ value: 'awake', label: 'Awake' }),
    Object.freeze({ value: 'sleeping', label: 'Asleep' }),
]);

const CAL_STATUS_TEXT = Object.freeze({
    ok: 'Calibrated.',
    incomplete: 'One cell is done. Move the weight to the other cell and latch again.',
    noZero: 'Zero the load cells before latching a weight.',
    notSettled: 'The reading never settled. Keep the machine still and try again.',
    badWeight: 'That weight is outside what the load cells can measure.',
    badDelta: 'That cell did not see the weight. Check it is sitting directly on one load cell, not bridging both.',
    illConditioned: 'Both weighings landed on the same cell. Move the weight to the other one.',
    outOfRange: 'The calibration that came out is more than 50% off nominal. Check the weight you entered.',
    notIsolated: 'The cup platform is still fitted, or the weight is bridging both cells.',
});

/** `ScaleCalibrationSubState`, as a phase word beside the countdown. */
const CAL_SUBSTATE_TEXT = Object.freeze({
    settling: 'Settling',
    averaging: 'Averaging',
    done: 'Done',
    error: 'Stopped',
});

const CAL_STEPS = Object.freeze(['Start', 'Zero', 'First cell', 'Second cell', 'Check']);

/** The default latch weight ReaPrime itself uses when a caller sends none. */
const CAL_DEFAULT_WEIGHT = 200;

/** What each of the five steps is called, once the machine is not mid-action. */
const CAL_STAGE_HEADING = Object.freeze({
    1: 'Calibrate the load cells',
    2: 'Zero the load cells',
    3: 'Put the weight on one cell',
    4: 'Move the weight to the other cell',
    5: 'Check the reading',
});

const CAL_SECOND_CELL_HEADING = Object.freeze({
    a: 'Move the weight to the right cell',
    b: 'Move the weight to the left cell',
});

const CAL_STAGE_BODY = Object.freeze({
    1: 'This teaches the machine what a known weight feels like on each load cell. You will need the drip tray off and a weight whose mass you know. Nothing is written to the machine until you press Zero.',
    2: 'The machine must be awake and idle. Take the cup platform and the drip tray off so nothing is on the load cells, then press Zero.',
    3: 'Leave the cup platform and the drip tray OFF, so the cells are isolated. Put the weight directly on one load cell, left or right, set its mass below, then latch it. The machine finds the cell. This takes about fifteen seconds.',
    4: 'Still with the cup platform and the drip tray OFF, move the same weight directly onto the other load cell and latch it again.',
    5: 'Leave the weight where it is. The scale should now read what you entered. Refit the drip tray and the cup platform when you are done.',
});

const LEAF_CAPABILITY = Object.freeze({
    'machine-sleep-wake-schedules': 'wakeSchedule',
    'calibration-load-cells': 'scaleCalibration',
    'accessories-lighting': 'ledStrip',
});

const SENSOR_CAPTION = Object.freeze({
    temperature: 'Put a reference thermometer in the water at the group. When both read steadily, capture the machine reading and enter what the thermometer reads. The machine adds the difference to its temperature offset.',
    pressure: 'Run water through a reference pressure gauge. When the pressure is steady, capture the machine reading and enter what the gauge reads. The machine multiplies its pressure factor by the ratio.',
});

const SENSOR_PROBLEM_TEXT = Object.freeze({
    [CORRECTION_PROBLEM.NO_CURRENT]: 'The machine did not report the stored value.',
    [CORRECTION_PROBLEM.NO_CAPTURE]: 'Capture a machine reading first.',
    [CORRECTION_PROBLEM.NO_REFERENCE]: 'Enter the reference value.',
    [CORRECTION_PROBLEM.OUT_OF_WIRE]: 'The result is outside the range that the app accepts.',
    [CORRECTION_PROBLEM.NOT_RUNNING]: 'The captured reading is zero. Run water, then capture again.',
    [CORRECTION_PROBLEM.ZERO_REFERENCE]: 'The reference value cannot be zero.',
    [CORRECTION_PROBLEM.OUT_OF_BAND]: 'The reference is too far from the machine reading. Check the reference.',
    [CORRECTION_PROBLEM.OUT_OF_MACHINE]: 'The result is outside the range that the machine stores. Check the reference.',
    [CORRECTION_PROBLEM.AT_FACTORY]: 'The stored value is the factory value.',
});

const SENSOR_RESULT_TEXT = Object.freeze({
    [SENSOR_OUTCOME.WRITTEN]: 'The machine took the new value.',
    [SENSOR_OUTCOME.REFUSED]: 'The app refused the value. Nothing changed.',
    [SENSOR_OUTCOME.FAILED]: 'The write did not finish. Read the values again before you try again.',
    [SENSOR_OUTCOME.UNSUPPORTED]: 'Sensor calibration works only on a DE1.',
    [SENSOR_OUTCOME.BUSY]: 'Another write is in progress.',
    [SENSOR_OUTCOME.INVALID]: 'Nothing was sent. The values changed. Check them again.',
});

const CHARGE_LIMIT = 'To set a charge limit, open the battery settings of the tablet.';
const MACHINE_INFO_UNITS = Object.freeze({ voltage: 'V', tankTemp: '\u00B0C' });

/** The internal capability bitmask. "Profile Mode Caps 15" answers no question a user has. */
const MACHINE_INFO_INTERNAL_KEYS = new Set(['profileModeCaps', 'ProfileModeCaps']);

const MAX_INLINE_SAVER_ISSUES = 4;
const SAVER_TILE_REASON = Object.freeze({
    unreadable: 'This file could not be opened',
    'file-too-large': 'Over the 4 MiB app limit',
    'image-too-large': 'Over the 4096 px edge limit',
    timeout: 'This file took too long to open',
    'not-saved': 'This image could not be saved',
    checking: 'Checking image…',
    capacity: 'Over the active image limit',
});
const SAVER_FILE_REASON = Object.freeze({
    ...SAVER_TILE_REASON,
    'file-too-large': 'File exceeds this app’s 4 MiB limit.',
    'image-too-large': 'Image exceeds this app’s 4096-pixel longest-edge limit.',
    'not-image': 'Not an image file',
    'not-used': 'Only one file can replace an image',
    capacity: 'Not added to the 12-image selection',
    cancelled: 'Reading was cancelled',
});
const SAVER_OPERATION_REASON = Object.freeze({
    storage: 'Image changes could not be saved. Current images are kept.',
    unconfirmed: 'Image changes could not be confirmed. Check the current images before trying again.',
    'target-gone': 'That image was removed or changed. Choose the image to replace again.',
});

export const RESET_FIELDS = Object.freeze([
    Object.freeze({ field: 'fan', value: FAN_THRESHOLD_AFTER_RESET }),
    Object.freeze({ field: 'heaterIdleTemp', value: 95 }),
    Object.freeze({ field: 'heaterPh1Flow', value: 2 }),
    Object.freeze({ field: 'heaterPh2Flow', value: 4 }),
    Object.freeze({ field: 'heaterPh2Timeout', value: 4 }),
    Object.freeze({ field: 'refillKitSetting', value: 2 }),
    Object.freeze({ field: 'steamPurgeMode', value: 0 }),
]);

function defaultsDetail(t, pages) {
    const opening = pages.length === 0
        ? t('These settings go back to the machine’s own values.')
        : (() => {
            const names = pages.map((name) => t(name));
            const list = names.length === 1
                ? names[0]
                : `${names.slice(0, -1).join(', ')} ${t('and')} ${names[names.length - 1]}`;
            return `${t('Anything you have set on the')} ${list} ${t('pages goes back to the machine’s own value.')}`;
        })();

    return `${opening} ${t('Older app versions also set the flow calibration to 1. Newer versions do not change it. The load-cell calibration does not change.')}`;
}

const PLUGIN_FIELD_COPY = Object.freeze({
    'visualizer.reaplugin': Object.freeze({
        Username: { heading: 'Username', caption: 'Your visualizer.coffee account.' },
        Password: { heading: 'Password', caption: '' },
        AutoUpload: { heading: 'Upload shots automatically', caption: 'Send every shot as it finishes.' },
        LengthThreshold: {
            heading: 'Minimum shot duration',
            caption: 'Shorter shots are not uploaded, so a flush or a mistake does not become a record. In seconds.',
        },

        BackSync: {
            heading: 'Sync edits from Visualizer',
            caption: 'Copy notes, TDS, yield and bean details you edited on Visualizer back onto your own shots.',
        },
        BackSyncIntervalSeconds: {
            heading: 'Check for edits every',
            caption: 'In seconds. The minimum is 60.',
        },
    }),
});

function pluginPage(manifest) {
    const endpoints = Array.isArray(manifest?.api) ? manifest.api : [];
    const page = endpoints.find((entry) => entry && entry.type === 'http' && entry.id === 'ui');
    return page ? page.id : null;
}

function pluginBlurb(manifest) {
    return String(manifest?.description ?? '')
        .replace(/https?:\/\/\S*\/plugins\/\S*/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

function pluginVersion(value) {
    const text = String(value ?? '').trim();
    if (text === '') return '';
    return /^v/i.test(text) ? text : `v${text}`;
}

/** The heading and help text for one plugin field: the manifest label first, then this skin's copy, then the key. */
function pluginFieldCopy(pluginId, field) {
    const found = PLUGIN_FIELD_COPY[pluginId]?.[field.key] ?? null;
    return {
        heading: field.label ?? found?.heading ?? field.key,
        ownHeading: field.label !== null && field.label !== undefined,
        caption: found?.caption ?? field.description ?? '',
    };
}

const PLUGIN_MANAGE_NOTE = Object.freeze({
    [MANAGE.UNKNOWN]: 'Checking if Decaid Lab allows plugin changes from this skin.',
    [MANAGE.REFUSED]: 'Decaid Lab requires authorization for plugin changes, so this skin only shows the values. Change them on the Plugins page of Decaid Lab.',
    [MANAGE.ORIGIN]: 'Decaid Lab does not accept plugin changes from this page address, so this skin only shows the values. Open this skin from Decaid Lab to change them here.',
    [MANAGE.UNREACHABLE]: 'Decaid Lab did not answer when this skin asked if it may change plugins, so this skin only shows the values. It asks again when the connection comes back.',
});

const PLUGIN_TOKEN_NOTE = Object.freeze({
    [MANAGE_REASON.BAD_TOKEN]: 'Decaid Lab did not accept the plugin management token, so this skin only shows the values. The token is not valid, or it was revoked. Make a new token in Decaid Lab, in Settings › Security › API tokens.',
    [MANAGE_REASON.SCOPE]: 'The plugin management token does not have permission to change plugins, so this skin only shows the values. In Decaid Lab, make a token for extensions:manage in Settings › Security › API tokens.',
});

const PLUGIN_TOKEN_HINT = 'A plugin management token can be added in Settings › Plugins.';

const SKIN_MANAGE_NOTE = Object.freeze({
    [MANAGE.UNKNOWN]: 'Checking if Decaid Lab allows skin changes from this skin.',
    [MANAGE.REFUSED]: 'Decaid Lab requires authorization for skin changes, so you cannot change skins here. Change them in Decaid Lab.',
    [MANAGE_REASON.NO_TOKEN]: 'Decaid Lab requires authorization for skin changes, so you cannot change skins here. Change them in Decaid Lab.',
    [MANAGE.ORIGIN]: 'Decaid Lab does not accept skin changes from this page address, so you cannot change skins here. Open this skin from Decaid Lab to change them here.',
    [MANAGE.UNREACHABLE]: 'Decaid Lab did not answer when this skin asked if it may change skins, so you cannot change skins here. It asks again when the connection comes back.',
    [MANAGE_REASON.BAD_TOKEN]: 'Decaid Lab did not accept the plugin management token, so you cannot change skins here. The token is not valid, or it was revoked. Make a new token in Decaid Lab, in Settings › Security › API tokens.',
    [MANAGE_REASON.SCOPE]: 'The plugin management token does not have permission to change skins, so you cannot change skins here. In Decaid Lab, make a token for extensions:manage in Settings › Security › API tokens.',
});

const LED_PRESET_COLUMNS = 4;

/** The absent mark, the same EN DASH the address layer uses. */
const MACHINE_INFO_DASH = '\u2013';

const FIRMWARE_DURATION = 'It can take up to an hour.';
const FIRMWARE_POWER = 'Do not switch the machine off while an image is being written.';
const FIRMWARE_CARE = 'Do not switch the machine off, and do not close this page, until it finishes.';
const FIRMWARE_INTERRUPTION = 'If it stops part-way nothing resumes — you start the update again from the beginning.';

const DESCALING_INSTRUCTIONS_URL = 'https://app.basecamp.com/3671212/buckets/7351439/documents/7743429669';

const EMPTY_SUPPORT_DRAFT = Object.freeze({ subject: '', body: '', attachDetails: true });

/** The Decent support thread stamps each message in UNIX SECONDS; `shortDateTime` takes
 *  milliseconds. One named conversion rather than a bare 1000 in a template. */
const MS_PER_SECOND = 1000;

const SUPPORT_REFUSAL_COPY = Object.freeze({
    [SUPPORT_REFUSAL.NO_TOKEN]: 'Messages can only be sent from a page the machine serves. Open this skin from Decaid Lab rather than from another address.',
    [SUPPORT_REFUSAL.NOT_LINKED]: 'The machine is no longer signed in to a Decent account. Sign in again in Decaid Lab.',
    [SUPPORT_REFUSAL.FORBIDDEN]: 'Decaid Lab did not allow this skin to use the Decent account. Check the account permissions in Decaid Lab.',
    [SUPPORT_REFUSAL.UPSTREAM_REFUSED]: 'Decent’s support service refused the request. Try again in a moment.',
    [SUPPORT_REFUSAL.UNREADABLE]: 'The reply from Decent could not be read, so the conversation is not shown.',
    [SUPPORT_REFUSAL.FAILED]: 'The conversation could not be reached. Check the machine’s internet connection and try again.',
});

const DEVICE_WORD = Object.freeze({
    connected: 'Connected',
    connecting: 'Connecting',
    disconnecting: 'Disconnecting',
    disconnected: 'Available',
    discovered: 'Available',
});

const LOCAL_APPROVAL_REQUIRED = 'local_approval_required';

const DEVICE_REFUSAL = Object.freeze({
    connect: 'That device could not be reached.',
    disconnect: 'That device would not disconnect.',
    forget: 'The machine would not forget that device.',
    preferred: 'That device could not be made the preferred one.',
});

export class SettingsBespokeLeaf extends UiElement {
    static properties = {
        /** The leaf id, from `settings-nav.js`. Anything not among the nine renders nothing. */
        leafId: { type: String, attribute: 'leaf-id' },

        /** `settingsBespokeFor(boot)` — the stores this cluster reads. */
        deps: { attribute: false },

        theme: { attribute: false },

        /** Internal: one beacon for every store this leaf subscribes to. */
        _version: { state: true },

        /** Internal: which LED zone and bank the user is editing. Not machine state. */
        _ledZone: { state: true },
        _ledBank: { state: true },

        /** Internal: the latch weight the user typed. Bounded by the ONE table. */
        _weight: { state: true },

        _calStarted: { state: true },
        _calZeroed: { state: true },
        _calFirstCell: { state: true },
        _calDone: { state: true },

        /** Internal: what the scale reads now, for the calibration walk's check step. */
        _scaleWeight: { state: true },

        _schedule: { state: true },

        _flashPending: { state: true },

        _flashRejected: { state: true },

        _typing: { state: true },

        /* Internal: which irreversible procedure is waiting on a confirmation, by id. */
        _confirm: { state: true },

        _sensorRef: { state: true },
        _sensorAsk: { state: true },

        _machineState: { state: true },
        _procedureSeen: { state: true },
        _steamTemperature: { state: true },
        _cooldown: { state: true },
        _cooldownNote: { state: true },
        _descaleAsked: { state: true },

        /* Internal: the reset was refused. Reported rather than swallowed. */
        _defaultsFailed: { state: true },

        _pluginSettingsFor: { state: true },

        /* Internal: the last Open press produced no window. `window.open` returning null
         * in a webview is not an exception, so without this a refused navigation was
         * silent — see `#openPluginPage`. */
        _pluginOpenFailed: { state: true },

        /* Internal: the feedback form's own draft. It is not stored anywhere — an
         * unsent feedback note is not a preference. */
        _feedback: { state: true },

        _support: { state: true },

        _supportIncomplete: { state: true },

        /* Internal: which night-mode time is open in the picker, `sleep` or `morning`. */
        _nightEdit: { state: true },

        _scheduleRefused: { state: true },
        _wakeRefused: { state: true },
        _pluginRefused: { state: true },
        _pluginFieldErrors: { state: true },
        _pluginSaving: { state: true },
        _tokenText: { state: true },
        _tokenBusy: { state: true },
        _tokenRefused: { state: true },
        _nightRefused: { state: true },

        _updateAnswered: { state: true },

        _updateRefusal: { state: true },

        /* Internal: the WiFi scale address being typed. */
        _wifiHost: { state: true },

        /* Internal: the key-binding editor. `_captureAction` is the action listening for
         * a keystroke; `_bindingConflict` is the label of the action already holding the
         * key that was just pressed. */
        _captureAction: { state: true },
        _bindingConflict: { state: true },
    };

    static styles = [typeRoles, css`

        :host {
            display: grid;
            gap: var(--ui-space-5);
            align-content: start;
            min-inline-size: 0;

            --_ui-lighting-col-min: 420px;

            /* The screen-saver thumbnail's inline size. Private, defaulted, and a
             * SIZE rather than a track minimum: a thumbnail is a fixed thing. */
            --_ui-thumb-size: 160px;

            --_ui-form-control-w: var(--ui-form-control-w);
        }

        .group {
            display: grid;
            gap: var(--ui-space-3);
            min-inline-size: 0;
        }

        .group > h3,
        .group-name > h3,
        .group-name > p {
            margin: 0;
        }

        .group-name {
            display: grid;
            gap: var(--ui-space-1);
            min-inline-size: 0;
        }

        .prose {
            margin: 0;
            max-inline-size: var(--ui-measure);
        }

        #descale-update {
            color: var(--ui-text);
            font-size: calc(var(--ui-text-lg) * 1.5);
            line-height: 1.4;
        }

        .caution {
            display: block;
            margin: 0;

            max-inline-size: var(--ui-measure);
            padding: var(--ui-space-3) var(--ui-space-4);
            border-inline-start: 3px solid var(--ui-status-danger);
            border-radius: var(--ui-radius);
            background: color-mix(in srgb, var(--ui-status-danger) 10%, transparent);
            font-size: var(--ui-text-note);
            font-weight: var(--ui-weight-medium);
            line-height: 1.5;
        }

        .fact-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: var(--ui-space-5);
            min-inline-size: 0;
        }

        .facts {
            margin: 0;
            display: grid;
            gap: var(--ui-space-3);
            min-inline-size: 0;
        }

        .fact {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto;
            align-items: baseline;
            gap: var(--ui-space-5);
            min-inline-size: 0;
        }

        .fact > dt {
            margin: 0;
            min-inline-size: 0;
        }

        .fact > dd {
            margin: 0;
            text-align: end;
        }

        .group.inline {
            grid-auto-flow: column;
            grid-template-columns: minmax(0, 1fr) auto;
            align-items: center;
        }

        #lighting {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(min(var(--_ui-lighting-col-min), 100%), 1fr));
            gap: var(--ui-space-6);
            align-items: start;
            min-inline-size: 0;
        }

        #lighting > .column {
            display: grid;
            gap: var(--ui-space-5);
            align-content: start;
            min-inline-size: 0;
        }

        #led-editing .spaced {
            margin-inline-start: var(--ui-space-2);
        }

        /* The four current colours: zone down the side, bank across the top. */
        #current {
            display: grid;
            grid-template-columns: auto repeat(2, minmax(0, 1fr));
            gap: var(--ui-space-2);
            align-items: center;
            min-inline-size: 0;
        }

        .chip {
            --_ui-chip-edge: max(var(--ui-border-w), var(--_ui-device-px, 0px));
            block-size: var(--ui-control-h);
            border-radius: var(--ui-radius);
            border: 0;
            box-shadow: inset 0 0 0 var(--_ui-chip-edge) var(--ui-line);
            background-color: var(--_ui-chip-fill, var(--ui-fascia));
            min-inline-size: 0;

            padding: 0;
            font: inherit;
            color: inherit;
            cursor: pointer;
        }

        .chip[aria-pressed="true"] {
            background-color: var(--_ui-chip-fill, var(--ui-fascia));
            border: var(--ui-border-w) solid var(--ui-line-strong);
            box-shadow: inset 0 0 0 var(--_ui-chip-edge) var(--ui-line-strong);
        }

        #status {
            min-block-size: var(--ui-cal-status-h);
            margin: 0;
            display: flex;
            align-items: start;
        }

        #wizard-surface > .prose {
            min-block-size: var(--ui-cal-body-h);
        }

        #cal-weight-slot {
            display: grid;
            align-content: start;
            min-block-size: var(--ui-control-h);
            min-inline-size: 0;
        }

        .actions {
            display: flex;
            flex-wrap: wrap;
            gap: var(--ui-space-3);
            align-items: center;
        }

        .tile {
            display: grid;
            gap: var(--ui-space-1);
            justify-items: start;
            text-align: start;
            inline-size: 100%;
            min-block-size: var(--ui-control-h);
            padding: var(--ui-space-3);
            border: var(--ui-border-w) solid var(--ui-line);
            border-radius: var(--ui-radius);
            background-color: var(--ui-fascia);
            color: inherit;
            font: inherit;
            cursor: pointer;
        }

        .tile[aria-pressed="true"] {
            border-width: var(--ui-border-w-strong);
            border-color: var(--ui-line-strong);
        }

        .tile[aria-pressed="true"] .ui-heading,
        .tile[aria-pressed="true"] .ui-caption {
            color: inherit;
        }

        .entry {
            display: flex;
            flex-wrap: wrap;
            align-items: baseline;
            gap: var(--ui-space-2) var(--ui-space-3);
            min-inline-size: 0;
        }

        .entry > .grow {
            flex: 1 1 auto;
            min-inline-size: 0;
        }

        .skin-card {
            position: relative;
        }

        /* THE WHOLE TILE IS THE TARGET. A press area smaller than the thing it looks like
         * is the class of defect a tile grid invites, so the button fills the card
         * rather than sitting inside it. */
        .skin-press {
            all: unset;
            display: block;
            cursor: pointer;
            min-inline-size: 0;
        }

        .skin-press:focus-visible {
            outline: var(--ui-focus-w) solid var(--ui-focus);
            outline-offset: var(--ui-focus-offset);
        }

        .skin-name {
            display: grid;
            gap: var(--ui-space-1);
            min-inline-size: 0;
        }

        .skin-meta {
            display: flex;
            flex-wrap: wrap;
            align-items: baseline;
            gap: var(--ui-space-3);
            min-inline-size: 0;
        }

        .skin-active {
            position: absolute;
            inset-block-start: var(--ui-space-3);
            inset-inline-end: var(--ui-space-3);
            padding: var(--ui-space-1) var(--ui-space-2);
            border-radius: var(--ui-radius-sm);
            background: var(--ui-selected-face);
            color: var(--ui-selected-ink);
        }

        :not(.tile):not(.chip):not(.day):is(
            [aria-pressed="true"],
            [aria-selected="true"],
            [aria-checked="true"],
            [aria-current="true"],
            .is-selected
        ) {
            background-color: transparent;
            color: inherit;
            font-weight: inherit;
            box-shadow: none;
            text-shadow: none;
        }

        /* A label on the left, a control on the right — the shape #29 has for a
         * primitive row, borrowed for the two rows that are not registry rows. */
        .sw-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: var(--ui-space-3);
            flex-wrap: wrap;
        }

        .sw-row > ui-text-field {
            flex: none;
            inline-size: var(--_ui-form-control-w);
        }

        .form-row {
            display: grid;
            grid-template-columns: minmax(0, 1fr) var(--_ui-form-control-w);
            align-items: center;
            gap: var(--ui-space-5);
            min-inline-size: 0;
        }

        .form-row[data-control="switch"],
        .form-row[data-control="value"] {
            grid-template-columns: minmax(0, 1fr) auto;
        }

        .read-only {
            display: grid;
            gap: var(--ui-space-1);
            justify-items: end;
            text-align: end;
        }

        .form-row > .sw-label {
            min-inline-size: 0;
        }

        .plugin-editor {
            display: grid;
            gap: var(--ui-space-5);
            min-inline-size: 0;
            container: plugin-editor / inline-size;
        }

        .plugin-editor > .group {
            gap: var(--ui-space-5);
        }

        .plugin-editor > .group + .group,
        .plugin-editor > .group + #plugin-no-settings {
            padding-block-start: var(--ui-space-5);
            border-block-start: var(--ui-border-w) solid var(--ui-line);
        }

        .plugin-row[data-control="value"] {
            grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
            align-items: start;
        }

        .plugin-row .sw-label > *,
        .plugin-row .read-only > .ui-body {
            overflow-wrap: anywhere;
        }

        .plugin-row > .plugin-field-error {
            grid-column: 1 / -1;
            margin: 0;
        }

        .plugin-unit {
            flex: none;
            margin-inline-start: var(--ui-space-2);
        }

        .plugin-dialog-body {
            display: grid;
            min-inline-size: 0;
        }

        .plugin-token-actions {
            display: flex;
            flex-wrap: wrap;
            justify-content: flex-end;
            gap: var(--ui-space-3);
        }

        .plugin-token-actions ui-button:last-child {
            --_ui-hit-room-inline-end: 0px;
        }

        .plugin-save-note {
            display: grid;
            gap: var(--ui-space-1);
            flex: 1 1 12em;
            min-inline-size: 0;
        }

        @container plugin-editor (inline-size < 560px) {
            .plugin-row {
                gap: var(--ui-space-3);
            }

            .plugin-row[data-control="field"] {
                grid-template-columns: minmax(0, 1fr);
            }
        }

        .sw-stack {
            display: grid;
            gap: var(--ui-space-1);
        }

        .sw-label {
            display: grid;
            gap: var(--ui-space-1);
            min-inline-size: 0;
        }

        /* The row's own opener fills the space the list row gives it, so the whole
         * time-and-days line is the target rather than the text's own width. */
        .sw-schedule-open {
            display: grid;
            gap: var(--ui-space-1);
            justify-items: start;
            text-align: start;
            flex: 1 1 auto;
            min-inline-size: 0;
            padding: 0;
            border: 0;
            background: none;
            color: inherit;
            font: inherit;
            cursor: pointer;
        }

        .sw-editor {
            display: grid;
            gap: var(--ui-space-5);
        }

        .sw-days {
            display: flex;
            flex-wrap: wrap;
            gap: var(--ui-space-2);
        }

        .day {
            display: grid;
            place-items: center;
            min-inline-size: var(--ui-control-h);
            block-size: var(--ui-control-h);
            padding-inline: var(--ui-space-2);
            border: var(--ui-border-w) solid var(--ui-line);
            border-radius: var(--ui-radius);
            background-color: var(--ui-fascia);
            color: inherit;
            font: inherit;
            cursor: pointer;
        }

        .day[aria-pressed="true"] {
            border-width: var(--ui-border-w-strong);
            border-color: var(--ui-line-strong);
        }

        .doc-link {
            color: var(--ui-accent-ink);
            text-decoration: underline;
            text-underline-offset: 0.15em;
            justify-self: start;
        }

        .bindings {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto auto;
            align-items: center;
            gap: var(--ui-space-3) var(--ui-space-5);
            min-inline-size: 0;
        }

        .binding {
            display: grid;
            grid-column: 1 / -1;
            grid-template-columns: subgrid;
            align-items: center;
            min-inline-size: 0;
        }

        .bindings-reset {
            justify-self: start;
        }

        .plugins {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto auto;
            align-items: center;
            gap: var(--ui-space-4) var(--ui-space-5);
            min-inline-size: 0;
        }

        .plugin {
            display: grid;
            grid-column: 1 / -1;
            grid-template-columns: subgrid;
            align-items: center;
            min-inline-size: 0;
        }

        .plugin-name {
            display: grid;
            gap: var(--ui-space-1);
            min-inline-size: 0;
        }

        .plugin-title {
            display: flex;
            align-items: baseline;
            gap: var(--ui-space-3);
            flex-wrap: wrap;
            min-inline-size: 0;
        }

        .plugin-blurb {
            display: -webkit-box;
            -webkit-box-orient: vertical;
            -webkit-line-clamp: 2;
            overflow: hidden;
        }

        .thread {
            margin: 0;
            padding: 0;
            list-style: none;
            display: grid;
            gap: var(--ui-space-5);
            max-block-size: calc(0.4 * var(--ui-app-h));
            overflow-y: auto;
            min-inline-size: 0;
        }

        .message {
            display: grid;
            gap: var(--ui-space-1);
            min-inline-size: 0;
        }

        .message-head {
            display: flex;
            align-items: baseline;
            flex-wrap: wrap;
            gap: var(--ui-space-3);
            min-inline-size: 0;
        }

        .message-body {
            margin: 0;
            max-inline-size: var(--ui-measure);
            white-space: pre-wrap;
        }

        .devices {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto auto auto;
            align-items: center;
            gap: var(--ui-space-3) var(--ui-space-5);
            min-inline-size: 0;
        }

        .device,
        .device-head {
            display: grid;
            grid-column: 1 / -1;
            grid-template-columns: subgrid;
            align-items: center;
            min-inline-size: 0;
        }

        .device-name {
            display: grid;
            gap: var(--ui-space-1);
            min-inline-size: 0;
        }

        .device-actions {
            display: flex;
            gap: var(--ui-space-3);
        }

        .resets {
            display: grid;
            grid-template-columns: auto minmax(0, 1fr) auto auto;
            align-items: baseline;
            gap: var(--ui-space-2) var(--ui-space-5);
            min-inline-size: 0;
        }

        .reset {
            display: grid;
            grid-column: 1 / -1;
            grid-template-columns: subgrid;
            align-items: baseline;
            min-inline-size: 0;
        }

        .resets-num {
            text-align: end;
        }

        .saver-tile {
            flex: 0 0 var(--_ui-thumb-size);
            inline-size: var(--_ui-thumb-size);
            min-inline-size: 0;
            overflow: hidden;
            border: var(--ui-border-w) solid var(--ui-line);
            border-radius: var(--ui-radius);
            background: var(--ui-surface);
        }
        .saver-picture { position: relative; block-size: calc(var(--_ui-thumb-size) * 0.625); }
        .saver-picture .thumb { inline-size: 100%; block-size: 100%; border: 0; border-radius: 0; }
        .saver-name { margin: 0; padding: var(--ui-space-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .saver-warning {
            position: absolute;
            inset: 0;
            display: grid;
            align-content: center;
            gap: var(--ui-space-1);
            padding: var(--ui-space-2);
            background: color-mix(in srgb, var(--ui-status-danger) 10%, var(--ui-surface));
            color: var(--ui-text);
            font-size: var(--ui-text-note);
            line-height: 1.3;
        }
        .saver-warning strong { font-weight: var(--ui-weight-medium); }
        .saver-warning span { font-size: var(--ui-text-xs); }
        .saver-warning[data-status="checking"] { background: var(--ui-key); color: var(--ui-muted); }
        .saver-actions {
            display: grid;
            grid-template-columns: minmax(0, 1fr);
            gap: var(--ui-space-1);
            padding: var(--ui-space-2);
        }
        .saver-actions > * { min-inline-size: 0; }
        .saver-details { border: var(--ui-border-w) solid var(--ui-line); border-radius: var(--ui-radius); padding: var(--ui-space-4); }
        .saver-details summary { cursor: pointer; font-size: var(--ui-text-base); }
        .saver-file-results { display: grid; gap: var(--ui-space-3); padding: 0; margin: var(--ui-space-4) 0 0; list-style: none; }
        .saver-file-results li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: var(--ui-space-4); align-items: center; font-size: var(--ui-text-note); }
        .saver-file-results span { min-inline-size: 0; overflow-wrap: anywhere; }

        .thumbs {
            display: flex;
            flex-wrap: wrap;
            gap: var(--ui-space-3);
            min-inline-size: 0;
        }

        .thumb {
            inline-size: var(--_ui-thumb-size);
            block-size: calc(var(--_ui-thumb-size) * 0.625);
            object-fit: cover;
            border-radius: var(--ui-radius);
            border: var(--ui-border-w) solid var(--ui-line);
        }

        .group[data-inert] :where(h3, p, img) {
            opacity: var(--ui-opacity-disabled);
        }

        .steps {
            margin: 0;
            padding-inline-start: var(--ui-space-5);
            display: grid;
            gap: var(--ui-space-2);
        }

        ui-empty-state .steps,
        ui-empty-state .prose {
            text-align: start;
        }

        ui-list-row {
            display: flex;
        }
    `,

    selectionSurface];

    #i18n = new I18nController(this);

    /** Every store subscription this leaf holds, so `disconnectedCallback` undoes them. */
    #unwatch = [];

    #steamCooldown = null;

    #lastUpdatePhase = null;

    #calView = null;
    #calViewSeen = null;
    #setAsideReply = null;
    #pluginTyped = 0;

    #loadKey = null;
    #saverImages = null;
    #saverTiles = new Map();
    #stopSaverImages = null;

    constructor() {
        super();
        this.leafId = '';
        this.deps = null;
        this.theme = null;
        this._version = 0;
        this._ledZone = LED_ZONE_ITEMS[0].value;
        this._ledBank = LED_BANKS[0];
        this._weight = CAL_DEFAULT_WEIGHT;
        /* THE TWO BITS OF THE WALK THE MACHINE CANNOT REPORT — see `#calStage`. */
        this._calStarted = false;
        this._calZeroed = false;
        this._calFirstCell = null;
        this._calDone = false;
        this._calFrom = 0;
        /* What the scale reads now, for the check step. Whole tenths of a gram. */
        this._scaleWeight = null;
        this._schedule = null;
        this._typing = null;
        this._confirm = null;
        this._sensorRef = {};
        this._sensorAsk = null;

        this._machineState = null;
        this._procedureSeen = null;
        this._steamTemperature = null;
        this._cooldown = COOLDOWN.IDLE;
        this._cooldownNote = null;
        this._descaleAsked = false;
        this._defaultsFailed = false;
        this._pluginSettingsFor = null;
        this._pluginOpenFailed = false;
        this._feedback = null;
        this._support = null;
        this._supportIncomplete = false;
        this._scheduleRefused = false;
        this._wakeRefused = false;
        this._pluginRefused = false;
        this._pluginFieldErrors = {};
        this._pluginSaving = false;
        this._tokenText = '';
        this._tokenBusy = false;
        this._tokenRefused = false;
        this._nightRefused = false;
        this._nightEdit = null;
        this._updateAnswered = false;
        this._updateRefusal = null;
        this._wifiHost = '';
        this._flashPending = null;
        this._flashRejected = null;
        this._captureAction = null;
        this._bindingConflict = null;
    }

    connectedCallback() {
        super.connectedCallback();
        this.#watch();
    }

    disconnectedCallback() {
        super.disconnectedCallback?.();
        this.#drop();
        this.#endSteamCooldown();

        this.#stopCapture();

        void Promise.resolve(this.deps?.led?.endPreview?.()).catch(() => {});
    }

    updated(changed) {
        super.updated?.(changed);
        if (this.#calView !== this.#calViewSeen) {
            this.#calViewSeen = this.#calView;
            if (this.#calView !== null) this.renderRoot?.getElementById?.('cal-primary')?.scrollIntoView?.({ block: 'nearest' });
        }
        if (changed.has('deps') || changed.has('theme')) this.#watch();
        if (this.leafId === 'calibration-sensors' && !changed.has('leafId') && !changed.has('deps')) this.#load();
        if (changed.has('leafId') || changed.has('deps')) {
            this.#endSteamCooldown();
            if (this.leafId !== 'display-screen-saver') this.#saverTiles.clear();
            this.#lastUpdatePhase = null;
            this.#setAsideReply = null;
            this.#calReset(false);

            this._schedule = null;
            this._confirm = null;
            this._sensorRef = {};
            this._sensorAsk = null;

            this._flashPending = null;
            this._flashRejected = null;
            this._defaultsFailed = false;

            this._pluginOpenFailed = false;
            this._feedback = null;
            this._nightEdit = null;
                this._scheduleRefused = false;
            this._pluginRefused = false;
            this._nightRefused = false;
            this._updateAnswered = false;
            this._updateRefusal = null;
            this._wifiHost = '';

            this.deps?.scaleConnect?.clearWriteError?.();

            this.deps?.calibration?.clearRefusal?.();

            void Promise.resolve(this.deps?.led?.endPreview?.()).catch(() => {});
            this.#stopCapture();
            this._captureAction = null;
            this._bindingConflict = null;
            this.#loadKey = null;
            this.#load();
        }
    }

    #drop() {
        this.#stopSaverImages?.();
        this.#stopSaverImages = null;
        for (const off of this.#unwatch) off();
        this.#unwatch = [];
    }

    #watch() {
        this.#drop();
        const bump = () => { this._version += 1; };
        if (this.leafId === 'display-screen-saver') this.#bindSaverImages();

        const scaleFeed = this.deps?.scaleFeed;
        if (scaleFeed && typeof scaleFeed.subscribe === 'function') {
            this.#unwatch.push(scaleFeed.subscribe((state) => {
                const reading = freshnessOf(state) === READING_FRESHNESS.FRESH ? valueOf(state) : null;
                const grams = reading?.ok === true && hasReading(reading.weight)
                    ? Number(reading.weight)
                    : NaN;
                const next = Number.isFinite(grams) ? Math.round(grams * 10) / 10 : null;
                if (next !== this._scaleWeight) this._scaleWeight = next;
            }));
        }

        const machineFeed = this.deps?.machineFeed;
        if (machineFeed && typeof machineFeed.subscribe === 'function') {
            this.#unwatch.push(machineFeed.subscribe((state) => {
                const snapshot = freshnessOf(state) === READING_FRESHNESS.FRESH ? valueOf(state) : null;
                const steam = snapshot?.ok === true && hasReading(snapshot.steamTemperature)
                    ? snapshot.steamTemperature
                    : null;
                if (steam !== this._steamTemperature) this._steamTemperature = steam;
                if (this.leafId === 'calibration-sensors') {
                    if (snapshot !== null) this.deps?.sensorCalibration?.observe?.(snapshot);
                    else this.deps?.sensorCalibration?.lapse?.();
                }
                this.#steamCooldown?.check();
                const name = state?.value?.state;
                const next = typeof name === 'string' && name !== '' ? name : null;
                if (next === this._machineState) return;
                if (next === MACHINE_STATE.DESCALING) this._descaleAsked = false;
                if (this._machineState === MACHINE_STATE.DESCALING && next !== null) {
                    this.#steamCooldown?.restore();
                }
                this._machineState = next;
                if (next === MACHINE_STATE.DESCALING || next === MACHINE_STATE.AIR_PURGE) {
                    this._procedureSeen = next;
                }
            }));
        }

        const updateFeed = this.deps?.appUpdate?.feed;
        if (updateFeed && typeof updateFeed.subscribe === 'function') {
            this.#unwatch.push(updateFeed.subscribe(bump));
        }
        for (const name of ['machineInfo', 'led', 'calibration', 'sensorCalibration', 'skins', 'firmware', 'appInfo', 'presence', 'plugins', 'account', 'support', 'feedback', 'scaleConnect', 'app', 'machineState', 'pistonPurge']) {
            const store = this.deps?.[name];
            if (store && typeof store.subscribe === 'function') this.#unwatch.push(store.subscribe(bump));
        }
        const library = this.deps?.library;
        if (library && typeof library.subscribe === 'function') {
            this.#unwatch.push(library.subscribe(() => {
                if (this.leafId === 'machine-sleep-wake-schedules') bump();
            }));
        }
        const settings = this.deps?.settings;
        if (settings && typeof settings.subscribe === 'function') {
            for (const key of ['theme', 'language', 'lastBrightness', 'keyboardBindings', 'screensaverImages', 'screensaverType', WAKE_PROFILE_KEY, TEMP_UNIT_KEY]) {
                try { this.#unwatch.push(settings.subscribe(key, bump)); } catch {  }
            }
        }
        const watchAllowed = this.deps?.watchAllowed;
        if (typeof watchAllowed === 'function') {
            this.#unwatch.push(watchAllowed(() => { bump(); this.#load(); }));
        }

        if (this.theme && typeof this.theme.subscribe === 'function') {
            this.#unwatch.push(this.theme.subscribe(bump));
        }
    }

    #load() {
        const deps = this.deps;
        if (!deps || !this.leafId) return;

        const capability = LEAF_CAPABILITY[this.leafId] ?? null;
        const sensors = this.leafId === 'calibration-sensors'
            ? `|${deps.sensorCalibration?.supported?.() ? 'machine' : 'none'}|${deps.sensorCalibration?.get?.()?.generation ?? 0}`
            : '';
        const key = `${this.leafId}|${capability && !this.#allowed(capability) ? 'closed' : 'open'}${sensors}`;
        if (key === this.#loadKey) return;
        this.#loadKey = key;

        const go = (promise) => Promise.resolve(promise).catch(() => {});

        switch (this.leafId) {
            case 'machine-machine-info':
                go(deps.machineInfo?.load());
                break;
            case 'display-skin':
                go(deps.skins?.load());
                go(deps.plugins?.load());
                break;
            case 'updates-skin-app':
                go(deps.skins?.load());
                go(deps.plugins?.load());

                go(deps.appInfo?.load());
                break;
            case 'units-language-select-language':
                go(deps.settings?.load('language'));
                break;
            case 'accessories-lighting':
                if (this.#allowed('ledStrip')) go(deps.led?.load());
                break;
            case 'calibration-load-cells':
                if (this.#allowed('scaleCalibration')) go(deps.calibration?.read());
                break;
            case 'calibration-sensors':
                if (deps.sensorCalibration?.supported?.()) go(deps.sensorCalibration.load());
                break;
            case 'updates-firmware-update':
                go(deps.firmware?.load());
                break;
            case 'machine-sleep-wake-schedules':
                /* GATED BEFORE THE READ, like the LED and load-cell leaves above: on a
                 * machine with no wake scheduling there is nothing to ask for. */
                if (this.#allowed('wakeSchedule')) go(deps.presence?.load());

                go(deps.settings?.load('clockFormat'));
                if (this.#allowed('wakeSchedule')) {
                    go(deps.settings?.load(WAKE_PROFILE_KEY));
                    if (deps.library?.get?.()?.status !== LIBRARY_STATUS.READY) go(deps.library?.load?.());
                }
                break;
            case 'display-screen-saver':
                this.#bindSaverImages();

                go(deps.settings?.load('screensaverImages'));
                break;
            case 'extensions-plugins':
                go(deps.plugins?.load());
                break;
            case 'extensions-visualizer':

                go(Promise.resolve(deps.plugins?.load()).then(() => deps.plugins?.loadSettings(VISUALIZER_PLUGIN_ID)));
                break;
            case 'help-talk-to-decent':

                go(Promise.resolve(deps.account?.load()).then(() => {
                    if (deps.account?.get?.()?.loggedIn === true) return deps.support?.load();
                    return null;
                }));

                go(deps.machineInfo?.load());
                go(deps.appInfo?.load());
                break;

            case 'connection-machine':
                go(deps.scaleConnect?.loadDevices());
                go(deps.scaleConnect?.loadPreferred());
                break;
            case 'connection-scale':
                go(deps.scaleConnect?.loadDevices());
                go(deps.scaleConnect?.loadPreferred());
                go(deps.scaleConnect?.loadEndpoints());
                break;
            case 'help-keyboard-shortcuts':
                go(deps.settings?.load('keyboardBindings'));
                break;
            case 'accessories-usb-charger':

                go(deps.app?.load());
                /* AND THE CLOCK FORMAT, for the same reason the schedules leaf reads it. */
                go(deps.settings?.load('clockFormat'));
                break;
            default:
                break;
        }
    }

    /** Fail-closed on ABSENT and on UNKNOWN alike. No capability store at all is UNKNOWN. */
    #allowed(capability) {
        return this.deps?.allowed?.(capability) === true;
    }

    render() {
        return html`${this.#leafBody()}${this.#numberPad()}`;
    }

    #numberPad() {
        const t = this.#i18n.t;
        const id = this._typing;
        const field = id ? this.#numberField(id) : null;

        if (!field) return nothing;
        return html`<ui-numeric-keypad
            id="number-pad"
            ?open=${true}
            heading=${field ? t(field.heading) : ''}
            .limits=${field?.limits ?? null}
            .limitKey=${field?.key ?? ''}
            .value=${field && Number.isFinite(field.value) ? String(field.value) : ''}
            unit=${field?.range?.unit ?? ''}
            .level=${field?.level ?? 1}
            @confirm=${this.#onNumberConfirm}
            @open-change=${this.#onNumberClose}
        ></ui-numeric-keypad>`;
    }

    #numberField(id) {
        if (id === 'cal-weight') {
            const limits = this.deps?.limits ?? null;
            if (!limits?.calibrationWeight) return null;
            return {
                heading: 'Calibration weight',
                limits,
                key: 'calibrationWeight',
                range: limits.calibrationWeight,
                value: this._weight,
                level: 1,
            };
        }
        const sensor = this.#sensorField(id);
        if (sensor) return sensor;
        const field = BESPOKE_NUMBER_FIELDS[id];
        if (!field) return null;
        return {
            heading: field.heading,
            limits: bespokeLimitsFor(id),
            key: id,
            range: field.range,
            value: this.#numberValue(id),
            level: id === 'schedule-keep-awake' ? 2 : 1,
        };
    }

    /** Read back through the store, every render. Never a copy taken at press time. */
    #numberValue(id) {
        switch (id) {
            case 'schedule-keep-awake': return this._schedule?.keepAwakeFor ?? null;
            default: return null;
        }
    }

    /** A stepper's number was pressed. */
    #onNumberEdit = (event) => {
        const id = event?.currentTarget?.id;
        if (typeof id === 'string' && id !== '') this._typing = id;
    };

    #onNumberConfirm = (event) => {
        const value = event?.detail?.value;
        const id = this._typing;
        this._typing = null;
        if (!Number.isFinite(value)) return;
        const detail = { detail: { value } };
        switch (id) {
            case 'schedule-keep-awake': this.#onScheduleKeepAwake(detail); break;
            case 'cal-weight': this._weight = value; break;
            default:
                if (this.#sensorField(id)) this.#setSensorRef(id.slice('sensor-'.length, -'-reference'.length), value);
                break;
        }
    };

    /* #53 announces its own close — Escape, the scrim, Cancel. Only a CLOSE is acted
     * on: `open-change` fires on open too. */
    #onNumberClose = (event) => {
        if (event?.detail?.open === false) this._typing = null;
    };

    #leafBody() {
        switch (this.leafId) {
            case 'machine-machine-info': return this.#machineInfo();
            case 'machine-sleep-wake-schedules': return this.#sleepWake();
            case 'display-skin': return this.#skin();
            case 'updates-skin-app': return this.#skinApp();
            case 'units-language-select-language': return this.#language();
            case 'calibration-load-cells': return this.#loadCells();
            case 'calibration-sensors': return this.#sensors();
            case 'display-screen-saver': return this.#screenSaver();
            case 'accessories-lighting': return this.#lighting();
            case 'updates-firmware-update': return this.#firmware();
            case 'maintenance-machine-descaling': return this.#descalePage();
            case 'maintenance-transport-mode': return this.#transportMode();
            case 'maintenance-piston-purge': return this.#pistonPurge();
            case 'maintenance-group-cleaning': return this.#groupCleaning();
            case 'extensions-plugins': return this.#plugins();
            case 'extensions-visualizer': return this.#visualizer();
            case 'help-talk-to-decent': return this.#decentAccount();
            case 'help-send-feedback': return this.#feedback();
            case 'accessories-usb-charger': return this.#usbCharger();
            case 'connection-machine': return this.#machineConnection();
            case 'connection-scale': return this.#scaleConnection();
            case 'help-keyboard-shortcuts': return this.#keyboard();
            case 'calibration-default-load-settings': return this.#defaults();

            default: return nothing;
        }
    }

    #machineInfo() {
        const t = this.#i18n.t;
        const state = this.deps?.machineInfo?.get?.() ?? null;
        const info = state?.info ?? null;

        if (!info) {
            return html`<ui-empty-state
                id="info-empty"
                heading=${t('No machine information')}
                body=${t('The machine has not answered yet. It reports its model, firmware and serial number once it is connected.')}
            ></ui-empty-state>`;
        }

        const items = [
            { term: t('Model'), value: info.model },
            { term: t('Firmware version'), value: info.version },
            { term: t('Serial number'), value: info.serialNumber },
            {
                term: t('Group head controller'),
                value: typeof info.GHC === 'boolean'
                    ? t(info.GHC ? 'Enabled' : 'Not fitted')
                    : undefined,
            },
            ...this.#machineExtras(info),
        ];

        return html`
            <section class="group" id="info">
                <div class="fact-head">
                    <h3 class="ui-heading">${t('Machine')}</h3>
                    <ui-button id="info-copy" @click=${() => this.#copyInfo(items)}
                        >${t('Copy all')}</ui-button>
                </div>
                <dl class="facts">
                    ${items.map((item) => html`<div class="fact" data-term=${item.term}>
                        <dt class="ui-body">${item.term}</dt>
                        <dd class="ui-body ui-numeric">${
                            item.value === undefined || item.value === null || item.value === ''
                                ? MACHINE_INFO_DASH
                                : item.value
                        }</dd>
                    </div>`)}
                </dl>
            </section>`;
    }

    #machineExtras(info) {
        const t = this.#i18n.t;
        const extra = info?.extra;
        if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return [];
        return Object.entries(extra)
            .filter(([key]) => !MACHINE_INFO_INTERNAL_KEYS.has(key))
            .map(([key, value]) => {
                const label = key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
                const unit = MACHINE_INFO_UNITS[key]
                    ?? MACHINE_INFO_UNITS[key.charAt(0).toLowerCase() + key.slice(1)];
                const shown = typeof value === 'boolean'
                    ? t(value ? 'Enabled' : 'Disabled')
                    : `${value}${unit ? ` ${unit}` : ''}`;
                return { term: t(label), value: shown };
            });
    }

    #copyInfo(items) {
        const text = items
            .filter((row) => row.value !== undefined && row.value !== null && row.value !== '')
            .map((row) => `${row.term}: ${row.value}`)
            .join('\n');
        try {
            void globalThis.navigator?.clipboard?.writeText?.(text)?.catch?.(() => {});
        } catch { /* no clipboard here; the card is still readable */ }
    }

    #sleepWake() {
        const t = this.#i18n.t;
        if (!this.#allowed('wakeSchedule')) return nothing;

        const presence = this.deps?.presence;
        const state = presence?.get?.() ?? null;

        if (!state || state.status === PRESENCE_STATUS.UNAVAILABLE) {
            return html`<ui-empty-state
                id="presence-unavailable"
                heading=${t('Sleep and wake settings are not available')}
                body=${t('The machine has not answered for its presence settings. They arrive once it is connected.')}
            ></ui-empty-state>
            ${this.#wakeProfile()}`;
        }

        return html`
            <section class="group" id="schedules">
                <div class="fact-head">
                    <h3 class="ui-heading">${t('Wake schedules')}</h3>
                    <ui-button id="schedule-add" variant="primary" @click=${this.#onScheduleAdd}
                        >${t('Add schedule')}</ui-button>
                </div>
                <p class="ui-caption prose"
                    >${t('A schedule wakes the machine at a set time. With no days chosen it runs every day.')}</p>
                ${state.schedules.length === 0
                    ? html`<ui-empty-state
                        id="schedules-empty"
                        heading=${t('No wake schedules')}
                        body=${t('Add one to have the machine heat up before you get to it.')}
                    ></ui-empty-state>`
                    : state.schedules.map((schedule) => this.#scheduleRow(schedule))}

                ${this._scheduleRefused && !this._schedule
                    ? this.#refusal('schedules-refusal', 'That change was not saved.',
                        state.writeError ?? null)
                    : nothing}
            </section>

            ${this.#wakeProfile()}

            ${this.#scheduleDialog()}
        `;
    }

    #wakeProfile() {
        const t = this.#i18n.t;
        const settings = this.deps?.settings ?? null;
        if (!settings) return nothing;
        const held = settings.storedValue?.(WAKE_PROFILE_KEY);
        const chosen = typeof held === 'string' ? held : '';
        const library = this.deps?.library?.get?.() ?? null;
        const listed = library?.status === LIBRARY_STATUS.READY;
        const choice = wakeChoice(chosen, library?.records ?? null, { listed });

        const options = [{ value: '', label: t('Off') }, ...wakeProfileOptions(listed ? library.listable : [])];
        if (chosen !== '' && !options.some((option) => option.value === chosen)) {
            options.push({
                value: chosen,
                label: choice.status === WAKE_CHOICE.MISSING ? t('Missing profile')
                    : library?.status === LIBRARY_STATUS.FAILED ? t('Profile list not read') : t('Loading profiles'),
            });
        }

        return html`<section class="group" id="wake-profile">
            <div class="form-row">
                <div class="sw-label">
                    <span class="ui-heading">${t('Profile on wake')}</span>
                    <span class="ui-caption">${t('When the machine wakes, it loads this profile. A profile you chose while it slept stays.')}</span>
                </div>
                <ui-select
                    id="wake-profile-select"
                    label=${t('Profile on wake')}
                    .options=${options}
                    value=${chosen}
                    @change=${(event) => this.#pickWakeProfile(event.detail?.value)}
                ></ui-select>
            </div>
            ${choice.status === WAKE_CHOICE.MISSING
                ? html`<p id="wake-profile-missing" class="ui-caption prose" role="status"
                    >${t('The chosen profile is not in the library. Nothing loads on wake until you choose another.')}</p>`
                : nothing}
            ${this._wakeRefused ? this.#refusal('wake-profile-refusal', 'That change was not saved.') : nothing}
        </section>`;
    }

    #pickWakeProfile(id) {
        if (typeof id !== 'string') return;
        const settings = this.deps?.settings;
        const write = id === '' ? settings?.remove?.(WAKE_PROFILE_KEY) : settings?.set?.(WAKE_PROFILE_KEY, id);
        void Promise.resolve(write)
            .then((result) => { this._wakeRefused = result?.ok === false; })
            .catch(() => { this._wakeRefused = true; });
    }

    /** One served schedule. The row opens the editor; the switch and Delete act at once. */
    #scheduleRow(schedule) {
        const t = this.#i18n.t;
        return html`<ui-list-row
            class="sw-schedule"
            data-schedule=${schedule.id}
        >
            <button
                class="sw-schedule-open"
                type="button"
                @click=${() => { this._schedule = draftFrom(schedule); }}
            >
                <span class="ui-heading">${this.#timeLabel(parseTime24(schedule.time))}</span>
                <span class="ui-caption">${dayWords(schedule.daysOfWeek, t)}${keepAwakeWords(schedule.keepAwakeFor, t)}</span>
            </button>
            <ui-switch
                slot="favourite"
                aria-label=${t('Schedule enabled')}
                ?checked=${schedule.enabled === true}
                @change=${(event) => this.#onScheduleEnabled(schedule.id, event)}
            ></ui-switch>

            <ui-button
                slot="favourite"
                variant="danger"
                @click=${() => this.#onScheduleDelete(schedule.id)}
            >${t('Delete')}</ui-button>
        </ui-list-row>`;
    }

    /**
     * The editor. ONE DIALOG FOR BOTH ADD AND EDIT, because the fields are the same and
     * two dialogs would be two places to add the fifth field.
     */
    #scheduleDialog() {
        const t = this.#i18n.t;
        const draft = this._schedule;
        if (!draft) return nothing;

        return html`<ui-dialog
            id="schedule-dialog"
            heading=${draft.id ? t('Edit schedule') : t('Add schedule')}
            .open=${true}
            @open-change=${this.#onScheduleDialogClose}
        >
            <div slot="body" class="sw-editor">
                <ui-time-picker
                    id="schedule-time"
                    label=${t('Wake at')}
                    value=${draft.time}
                    clock-format=${this.#clockFormat}
                    auto-advance
                    @change=${this.#onScheduleTime}
                ></ui-time-picker>
                <div class="sw-stack">
                    <span class="ui-heading">${t('Days')}</span>
                    <div class="sw-days" role="group" aria-label=${t('Days')}>
                        ${WEEKDAYS.map((day) => html`<button
                            type="button"
                            class="day"
                            data-day=${day.iso}
                            aria-pressed=${draft.days.includes(day.iso) ? 'true' : 'false'}
                            aria-label=${t(day.name)}
                            @click=${() => this.#onScheduleDay(day.iso)}
                        ><span class="ui-heading">${t(day.label)}</span></button>`)}
                    </div>
                    <span class="ui-caption">${t('Choose none to run every day.')}</span>
                </div>
                <div class="sw-row">
                    <div class="sw-label">
                        <span class="ui-heading">${t('Stay awake for')}</span>
                        <span class="ui-caption">${t('Zero lets the sleep timeout take over.')}</span>
                    </div>
                    <ui-stepper
                        id="schedule-keep-awake"
                        editable
                        .value=${draft.keepAwakeFor}
                        .min=${KEEP_AWAKE_RANGE.min}
                        .max=${KEEP_AWAKE_RANGE.max}
                        .step=${KEEP_AWAKE_RANGE.step}
                        unit=${KEEP_AWAKE_RANGE.unit}
                        @change=${this.#onScheduleKeepAwake}
                        @edit=${this.#onNumberEdit}
                    ></ui-stepper>
                </div>

                ${this._scheduleRefused
                    ? this.#refusal('schedule-refusal', 'That schedule was not saved.',
                        this.deps?.presence?.get?.()?.writeError ?? null)
                    : nothing}
            </div>
            <ui-button slot="actions" variant="ghost" @click=${this.#onScheduleCancel}>${t('Cancel')}</ui-button>
            <ui-button slot="actions" variant="primary" @click=${this.#onScheduleSave}>${t('Save')}</ui-button>
        </ui-dialog>`;
    }

    #onScheduleAdd = () => {
        this._schedule = draftFrom(null);
        this._scheduleRefused = false;
    };

    #onScheduleCancel = () => {
        this._schedule = null;
        this._scheduleRefused = false;
    };

    #onScheduleDialogClose = (event) => {
        if (event?.detail?.open !== false) return;
        this._schedule = null;
        this._scheduleRefused = false;
    };

    #onScheduleTime = (event) => {
        const value = event?.detail?.value;
        if (typeof value !== 'string' || !this._schedule) return;
        this._schedule = { ...this._schedule, time: value };
    };

    #onScheduleDay(iso) {
        const draft = this._schedule;
        if (!draft) return;
        const days = draft.days.includes(iso)
            ? draft.days.filter((day) => day !== iso)
            : [...draft.days, iso].sort((a, b) => a - b);
        this._schedule = { ...draft, days };
    }

    #onScheduleKeepAwake = (event) => {
        const value = event?.detail?.value;
        if (!Number.isFinite(value) || !this._schedule) return;
        this._schedule = { ...this._schedule, keepAwakeFor: value };
    };

    #onScheduleSave = async () => {
        const draft = this._schedule;
        const presence = this.deps?.presence;
        if (!draft || !presence) return;

        this._scheduleRefused = false;
        const ok = draft.id
            ? await presence.updateSchedule(draft.id, {
                time: draft.time, days: draft.days, keepAwakeFor: draft.keepAwakeFor,
            })
            : await presence.addSchedule({
                time: draft.time, days: draft.days, enabled: true, keepAwakeFor: draft.keepAwakeFor,
            });

        if (ok) this._schedule = null;
        this._scheduleRefused = !ok;
    };

    async #onScheduleEnabled(id, event) {
        const next = event?.detail?.checked;
        if (typeof next !== 'boolean') return;
        this._scheduleRefused = false;
        const ok = await this.deps?.presence?.updateSchedule(id, { enabled: next });
        this._scheduleRefused = !ok;
    }

    async #onScheduleDelete(id) {
        this._scheduleRefused = false;
        const ok = await this.deps?.presence?.deleteSchedule(id);
        this._scheduleRefused = !ok;
    }

    #skin() {
        const t = this.#i18n.t;
        const state = this.deps?.skins?.get?.() ?? null;
        const skins = state?.skins ?? [];

        const switching = state?.switching ?? null;
        const pending = skins.find((skin) => skin.id === state?.pending) ?? null;
        const pendingNote = pending
            ? t('{name} is now the default skin. Decaid Lab opens it when it starts its skin server again, for example after the app restarts. Until then, it serves the skin you are looking at.', { name: pending.name })
            : null;
        const failed = state?.switchError ?? null;
        const canManage = this.deps?.skins?.canManage !== false;
        const inHost = this.deps?.skins?.hostSwitch === true;
        const stalled = skins.find((skin) => skin.id === state?.hostStalled) ?? null;
        const defaultId = state?.defaultId ?? null;
        const selfId = this.deps?.skins?.selfId ?? null;
        const servedId = skins.some((skin) => skin.id === selfId) ? selfId : defaultId;
        const stalledNote = stalled
            ? t('Decaid Lab did not open {name}. It still serves the skin you are looking at.', { name: stalled.name })
            : null;

        return html`${this.#themeBank()}
        <section class="group" id="skins">
            <h3 class="ui-heading">${t('Active skin')}</h3>
            ${inHost
                ? html`<p id="skins-host" class="ui-caption prose"
                    >${t('Tap a skin to open it. Decaid Lab switches to it at once.')}</p>`
                : nothing}
            ${canManage && !inHost
                ? html`<p class="ui-caption prose">${t('Tap a skin to make it the default. Decaid Lab opens it when it starts its skin server again.')}</p>`
                : nothing}
            ${inHost ? nothing : this.#skinManageNote('skins', canManage)}
            ${stalled
                ? html`<p id="skin-host-stalled" class="ui-caption prose" role="status"
                    >${stalledNote}</p>`
                : nothing}
            ${failed && !state?.refusal
                ? html`<p id="skin-failed" class="ui-caption prose"
                    >${t('The machine refused to switch skins. It is still serving the one you are looking at.')}</p>`
                : nothing}
            ${pending
                ? html`<p id="skin-pending" class="ui-caption prose" role="status"
                    >${pendingNote}</p>`
                : nothing}
            ${skins.length === 0
                ? html`<ui-empty-state
                    id="skins-empty"
                    heading=${t('No skins to show')}
                    body=${t('The machine has not listed its installed skins.')}
                  ></ui-empty-state>`
                : html`<ui-card-grid id="skin-grid" columns="2" label=${t('Installed skins')}>
                    ${skins.map((skin) => this.#skinCard(skin, {
                        markedId: inHost ? servedId : defaultId, servedId, defaultId, switching, canSwitch: canManage || inHost,
                    }))}
                  </ui-card-grid>`}
        </section>`;
    }

    #themeBank() {
        const t = this.#i18n.t;
        const theme = this.theme ?? null;
        if (!theme || typeof theme.set !== 'function') return nothing;
        return html`<div class="group inline">
            <div class="group-name">
                <h3 class="ui-heading" id="theme-label">${t('Theme')}</h3>
                <p class="ui-caption" id="theme-note">${t(SAVED_IMMEDIATELY_NOTE)}</p>
            </div>
            <ui-bank
                id="theme-bank"
                label=${t('Theme')}
                .items=${THEME_ITEMS.map((item) => ({ value: item.value, label: t(item.label) }))}
                value=${theme.theme ?? ''}
                @change=${(event) => this.#onTheme(event)}
            ></ui-bank>
        </div>`;
    }

    #onTheme(event) {
        const chosen = event.detail?.value;
        if (!chosen) return;
        void Promise.resolve(this.theme?.set(chosen)).catch(() => {});
    }

    #skinCard(skin, { markedId, servedId, defaultId, switching, canSwitch }) {
        const t = this.#i18n.t;
        const active = skin.id === markedId;
        const tag = skin.id === servedId ? t('Active') : skin.id === defaultId ? t('Default') : null;
        const busy = switching === skin.id;
        const body = html`<span class="skin-name">
                <span class="ui-heading">${skin.name}</span>
                <span class="skin-meta">
                    <span class="ui-caption ui-numeric">${skinVersionText(skin.version)}</span>
                    <span class="ui-microcap">${t(skin.bundled ? 'Bundled' : 'Installed')}</span>
                    ${busy ? html`<span class="ui-microcap">${t('Switching')}</span>` : nothing}
                </span>
            </span>
            ${tag ? html`<span class="skin-active ui-microcap">${tag}</span>` : nothing}`;

        return active || !canSwitch
            ? html`<ui-card class="skin-card" data-skin=${skin.id} ?data-active=${active}
                >${body}</ui-card>`
            : html`<ui-card class="skin-card" data-skin=${skin.id}>
                <button
                    type="button"
                    class="skin-press"
                    ?disabled=${Boolean(switching)}
                    @click=${() => { void this.deps?.skins?.switchTo?.(skin.id); }}
                >${body}</button>
            </ui-card>`;
    }

    #skinApp() {
        const t = this.#i18n.t;
        const state = this.deps?.skins?.get?.() ?? null;
        const skins = state?.skins ?? [];
        const checked = skins.filter((skin) => skin.lastChecked !== null).length;

        const moved = new Map((state?.updated ?? []).map((entry) => [entry.id, entry]));

        const installed = skins.length === 0
            ? html`<ui-empty-state
                id="updates-empty"
                heading=${t('No skins to show')}
                body=${t('The machine has not listed its installed skins.')}
            ></ui-empty-state>`
            : this.#skinList(state, skins, checked, moved);

        return html`${this.#decaid()}${installed}`;
    }

    #skinList(state, skins, checked, moved) {
        const t = this.#i18n.t;
        const updating = state?.updating === true;
        const failed = state?.updateError ?? null;
        const ran = state?.updateRan === true;
        const canManage = this.deps?.skins?.canManage !== false;

        const checkedText = [checked, skins.length].join(' / ');

        return html`<section class="group" id="updates">
            <div class="fact-head">
                <h3 class="ui-heading">${t('Installed skins')}</h3>

                <ui-button
                    id="skins-update"
                    variant="primary"
                    ?disabled=${updating || !canManage}
                    @click=${() => { void this.deps?.skins?.updateAll?.(); }}
                >${t(updating ? 'Updating' : 'Update all skins')}</ui-button>
            </div>
            ${canManage
                ? html`<p class="ui-caption prose">${t('Downloads and installs the newest version of every skin that came from a source. Switch skins in Display › Skin.')}</p>`
                : nothing}
            ${this.#skinManageNote('updates', canManage)}

            ${ran
                ? html`<p id="updates-outcome" class="ui-caption prose"
                    >${moved.size === 0
                        ? t('Every skin was already current.')
                        : (moved.size === 1
                            ? t('One skin was updated.')
                            : t('{n} skins were updated.', { n: moved.size }))}</p>`
                : nothing}
            ${failed && !state?.refusal
                ? html`<p id="updates-failed" class="ui-caption prose"
                    >${t('The machine could not finish the update. Nothing was changed.')}</p>`
                : nothing}
            ${state?.removeError && !state?.refusal
                ? html`<p id="skin-remove-failed" class="ui-caption prose"
                    >${t('The machine could not remove the skin. It is still installed.')}</p>`
                : nothing}

            <div class="fact-head">
                <span class="ui-caption">${t('Skins the machine has checked for a newer version')}</span>
                <span class="ui-caption ui-numeric">${checkedText}</span>
            </div>

            <div class="plugins" id="update-list">
                ${skins.map((skin) => this.#skinRow(skin, state, moved.get(skin.id) ?? null))}
            </div>
        </section>`;
    }

    #skinRow(skin, state, updated) {
        const t = this.#i18n.t;
        const language = this.deps?.settings?.storedValue?.('language') ?? this.#i18n.language;
        const day = shortDate(skin.lastChecked, language);
        const when = skin.lastChecked === null
            ? t('Never checked')
            : (day === null ? MACHINE_INFO_DASH : t('Checked {day}', { day }));

        return html`<div class="plugin update-row" data-skin=${skin.id}>
            <span class="skin-name">
                <span class="ui-heading">${skin.name}</span>
                <span class="skin-meta">
                    <span class="ui-caption ui-numeric">${skinVersionText(skin.version)}</span>
                    <span class="ui-microcap">${when}</span>

                    ${updated && skinVersionText(updated.to) !== ''
                        ? html`<ui-badge class="skin-updated" variant="attention"
                            >${t('Updated to {version}', { version: skinVersionText(updated.to) })}</ui-badge>`
                        : nothing}
                </span>
            </span>
            <span></span>
            <span class="device-actions">

                ${skin.id === state?.defaultId || skin.id === this.deps?.skins?.selfId
                    || skin.bundled || this.deps?.skins?.canManage === false
                    ? nothing
                    : html`<ui-button
                        class="skin-remove"
                        variant="danger"
                        @click=${() => { void this.deps?.skins?.remove?.(skin.id); }}
                    >${t('Remove')}</ui-button>`}
            </span>
        </div>`;
    }

    #decaid() {
        const t = this.#i18n.t;
        const info = this.deps?.appInfo?.get?.()?.info ?? null;
        const feed = this.deps?.appUpdate?.feed?.get?.() ?? null;
        const frame = feed?.value ?? null;
        const dash = (value) => (typeof value === 'string' && value !== '' ? value : MACHINE_INFO_DASH);
        const replyData = feed?.errorData ?? null;
        const reply = typeof feed?.error === 'string' && feed.error !== ''
            && (replyData ?? feed.error) !== this.#setAsideReply
            ? feed.error
            : null;
        const needsApproval = reply !== null && replyData?.reason === LOCAL_APPROVAL_REQUIRED;
        const replyUrl = reply !== null && typeof replyData?.url === 'string' && replyData.url !== ''
            ? replyData.url
            : null;

        const version = info?.version ?? null;
        const build = info?.buildNumber ?? null;
        const versionText = version === null
            ? MACHINE_INFO_DASH
            : (build === null ? version : t('{version} ({build})', { version, build }));

        const phase = typeof frame?.phase === 'string' ? frame.phase : null;
        const latest = typeof frame?.latestVersion === 'string' ? frame.latestVersion : null;
        const releaseUrl = typeof frame?.releaseUrl === 'string' ? frame.releaseUrl : null;
        const installable = frame?.installable === true;
        const progress = Number.isFinite(frame?.progress) ? frame.progress : null;
        const busy = phase === 'checking' || phase === 'downloading' || phase === 'installing';
        const error = typeof frame?.error === 'string' ? frame.error : null;

        this.#noticeUpdate(phase);

        const running = typeof frame?.currentVersion === 'string' ? frame.currentVersion : null;

        const named = latest !== null;
        const upToDate = named && running !== null && latest === running;
        const available = named && !upToDate;
        const offerInstall = available && phase !== 'error';

        return html`<section class="group" id="app-info">
            <div class="fact-head">
                <h3 class="ui-heading">${t('Decaid Lab')}</h3>

                <ui-button
                    id="app-check"
                    ?disabled=${busy || !this.deps?.appUpdate}
                    @click=${this.#onCheckUpdate}
                >${t(phase === 'checking' ? 'Checking' : 'Check for updates')}</ui-button>
            </div>

            <dl class="facts">
                <div class="fact" data-term="app-version">
                    <dt class="ui-body">${t('Version')}</dt>
                    <dd class="ui-body ui-numeric">${versionText}</dd>
                </div>
                <div class="fact" data-term="app-build">
                    <dt class="ui-body">${t('Build')}</dt>
                    <dd class="ui-body ui-numeric">${dash(info?.fullVersion)}</dd>
                </div>
                <div class="fact" data-term="app-branch">
                    <dt class="ui-body">${t('Source')}</dt>
                    <dd class="ui-body">${dash(info?.branch)}</dd>
                </div>
                <div class="fact" data-term="app-commit">
                    <dt class="ui-body">${t('Commit')}</dt>
                    <dd class="ui-body ui-numeric">${dash(info?.commitShort)}</dd>
                </div>
                <div class="fact" data-term="app-store">
                    <dt class="ui-body">${t('App Store')}</dt>
                    <dd class="ui-body">${info?.appStore === null || info?.appStore === undefined
                        ? MACHINE_INFO_DASH
                        : t(info.appStore ? 'Yes' : 'No')}</dd>
                </div>
            </dl>

            <div class="fact-head">

                <span class="ui-caption" id="app-update-state"
                    >${phase === 'checking'
                        ? t('Looking for a newer build…')
                        : (phase === 'downloading' || phase === 'installing'
                            ? t('Installing the update.')
                            : (available
                                ? t('{version} is available.', { version: latest })
                                : (upToDate
                                    ? t('This is the newest build.')
                                    : (this._updateAnswered
                                        ? t('No newer build was found.')
                                        : t('Whether a newer build exists is not known.')))))}</span>
                ${available
                    ? html`<ui-badge id="app-update-badge" variant="attention"
                        >${t('Update available')}</ui-badge>`
                    : nothing}
            </div>

            ${progress === null
                ? nothing
                : html`<ui-progress-track
                    id="app-update-progress"
                    .value=${progress}
                    .max=${1}
                    label=${t('Downloading the update')}
                ></ui-progress-track>`}

            ${offerInstall && installable
                ? html`<div class="device-actions">
                    <ui-button
                        id="app-install"
                        variant="primary"
                        ?disabled=${busy}
                        @click=${this.#onInstall}
                    >${t('Install {version}', { version: latest })}</ui-button>
                </div>`
                : nothing}

            ${offerInstall && !installable
                ? html`<p id="app-install-elsewhere" class="ui-caption prose"
                    >${t('This build cannot install updates itself. Open the release page to get the new version.')}</p>`
                : nothing}

            ${latest !== null && releaseUrl !== null
                ? html`<a
                    id="app-release-notes"
                    class="ui-body doc-link"
                    href=${releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                >${t('Release notes')}</a>`
                : nothing}

            ${error
                ? html`<p id="app-update-error" class="ui-caption prose"
                    >${error}</p
                >`
                : nothing}

            ${needsApproval
                ? html`<p id="app-install-approval" class="ui-caption prose" role="status"
                    >${t('The Android device must approve this install. On that device, allow Decaid Lab to install unknown apps, or start the update in Decaid Lab there.')}</p
                >`
                : nothing}

            ${reply !== null && !needsApproval
                ? html`<p id="app-update-reply" class="ui-caption prose" role="status"
                    >${reply}${replyUrl === null
                        ? nothing
                        : html` <a
                            id="app-update-reply-link"
                            class="doc-link"
                            href=${replyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                        >${t('Open the release page')}</a>`}</p
                >`
                : nothing}

            ${this._updateRefusal
                ? html`<p id="app-check-refusal" class="ui-caption prose"
                    >${t('The update check could not be sent: {reason}', { reason: this._updateRefusal })}</p
                >`
                : nothing}
        </section>`;
    }

    #noticeUpdate(phase) {
        const was = this.#lastUpdatePhase;
        this.#lastUpdatePhase = phase;
        if (phase === 'checking') {
            if (this._updateAnswered) this._updateAnswered = false;
            return;
        }
        if (was !== 'checking') return;
        if (phase === 'idle' || phase === 'available') this._updateAnswered = true;
    }

    #setAsideShownReply() {
        const feed = this.deps?.appUpdate?.feed?.get?.() ?? null;
        this.#setAsideReply = feed?.errorData ?? feed?.error ?? null;
        this.requestUpdate();
    }

    #onInstall = () => {
        this.#setAsideShownReply();
        this.deps?.appUpdate?.install?.();
    };

    #onCheckUpdate = () => {
        this.#setAsideShownReply();
        const result = this.deps?.appUpdate?.check?.();
        const reason = result && result.ok === false
            ? (typeof result.reason === 'string' && result.reason !== '' ? result.reason : 'refused')
            : null;
        this._updateRefusal = reason;
    };

    #timeLabel(at) {
        const format = normaliseClockFormat(this.deps?.settings?.value?.('clockFormat'));
        const language = this.deps?.settings?.storedValue?.('language') ?? this.#i18n.language;
        return typeof at === 'number'
            ? clockTimeFromMinutes(at, format, language)
            : clockTime(at?.h24, at?.m, format, language);
    }

    /** The format the picker in a dialog on this leaf must agree with. One read, one rule. */
    get #clockFormat() {
        return normaliseClockFormat(this.deps?.settings?.value?.('clockFormat'));
    }

    #language() {
        const t = this.#i18n.t;
        const languages = this.deps?.languages ?? [];

        const stored = this.deps?.settings?.storedValue?.('language');
        const current = languages.some((language) => language.code === stored) ? stored : AUTOMATIC_LANGUAGE;

        const name = (language) => {
            if (!language.english || language.english === language.endonym) return language.endonym;
            return language.endonym.includes('(')
                ? `${language.endonym} · ${language.english}`
                : `${language.endonym} (${language.english})`;
        };
        const options = [{ value: AUTOMATIC_LANGUAGE, label: t('Automatic') }, ...languages.map((language) => ({
            value: language.code,
            label: `${name(language)}${language.partial ? ` · ${t('partial')}` : ''}`,
        }))];

        return html`<section class="group" id="language">
            <div class="form-row">
                <div class="sw-label">
                    <span class="ui-heading">${t('Display language')}</span>
                    <span class="ui-caption" id="language-note">${t(SAVED_IMMEDIATELY_NOTE)}</span>
                </div>
                <ui-select
                    id="language-select"
                    label=${t('Display language')}
                    .options=${options}
                    value=${current}
                    @change=${(event) => this.#pickLanguage(event.detail?.value)}
                ></ui-select>
            </div>
        </section>`;
    }

    #pickLanguage(code) {
        if (typeof code !== 'string' || code === '') return;
        const write = code === AUTOMATIC_LANGUAGE
            ? this.deps?.settings?.remove?.('language')
            : this.deps?.settings?.set?.('language', code);
        void Promise.resolve(write).catch(() => {});
    }

    #loadCells() {
        const t = this.#i18n.t;
        if (!this.#allowed('scaleCalibration')) return nothing;

        const store = this.deps?.calibration ?? null;
        const snapshot = store?.get?.() ?? null;
        const state = snapshot?.state ?? null;

        if (snapshot?.load === CAL_LOAD.UNSUPPORTED || snapshot?.load === CAL_LOAD.UNAVAILABLE) {
            return html`<ui-empty-state
                id="cal-empty"
                heading=${t('Load-cell calibration is not available')}
                body=${t('The machine did not answer with a calibration state.')}
            ></ui-empty-state>`;
        }

        this.#noticeStep(snapshot);
        const stage = this.#calStage(state);
        const button = this.#walkButton(state, stage);
        this.#calView = `${stage}:${button.label}`;
        const limits = this.deps?.limits ?? null;
        const range = limits && limits.calibrationWeight ? limits.calibrationWeight : null;

        const wantsWeight = stage >= 3 && Boolean(range);

        return html`<ui-wizard-column
            id="wizard"
            .steps=${CAL_STEPS.map((label) => t(label))}
            .current=${stage}
            label=${t('Load cell calibration steps')}
        >
            <section class="group" id="wizard-surface">
                <h3 class="ui-heading">${t(this.#walkHeading(state, stage))}</h3>
                <p class="ui-caption prose">${t(this.#walkBody(state, stage))}</p>

                <div id="cal-weight-slot">${wantsWeight
                    ? html`<ui-stepper
                        id="cal-weight"
                        editable
                        .value=${this._weight}
                        .min=${range.min}
                        .max=${range.max}
                        .step=${range.step}
                        unit=${range.unit}
                        label=${t('Calibration weight')}
                        @change=${(event) => { this._weight = event.detail?.value ?? this._weight; }}
                        @edit=${this.#onNumberEdit}
                      ></ui-stepper>`
                    : nothing}</div>

                ${stage === 5 ? this.#calCheck() : this.#calLive(stage)}

                <p id="status" class="ui-caption" role="status">${this.#walkStatus(snapshot)}</p>

                ${snapshot?.refusal && !this.#calWaiting(snapshot)
                    ? this.#calRefusalLine(snapshot)
                    : nothing}

                <div class="actions">
                    <ui-button
                        id="cal-primary"
                        variant=${button.variant}
                        @click=${() => this.#walkPress(button)}
                    >${t(button.label)}</ui-button>

                    ${stage > 1
                        ? html`<ui-button
                            id="cal-restart"
                            variant="default"
                            @click=${() => this.#walkPress({ command: 'abort', walk: 'restart' })}
                        >${t('Start over')}</ui-button>`
                        : nothing}
                </div>
            </section>
        </ui-wizard-column>`;
    }

    #sensors() {
        const t = this.#i18n.t;
        const store = this.deps?.sensorCalibration ?? null;
        if (!store || !store.supported?.()) {
            return html`<ui-empty-state
                id="sensor-empty"
                heading=${t('Sensor calibration is not available')}
                body=${t('This page works only with a DE1. The machine did not report that it is a DE1.')}
            ></ui-empty-state>`;
        }
        const snapshot = store.get();
        return html`
            <section class="group" id="sensor-intro">
                <div class="fact-head">
                    <h3 class="ui-heading">${t('Sensor calibration')}</h3>
                    <ui-button
                        id="sensor-reload"
                        ?disabled=${snapshot.writing !== null}
                        @click=${() => { Promise.resolve(store.load()).catch(() => {}); }}
                    >${t('Read again')}</ui-button>
                </div>
                <p class="ui-caption prose">${t('A write changes how the machine reads a sensor, and the machine keeps it. Use a reference instrument that you trust. Reset to factory puts the value back to what the machine shipped with.')}</p>
            </section>
            ${SENSOR_TARGETS.map((target) => this.#sensorBlock(store, snapshot, target))}
            ${this.#sensorConfirm(store, snapshot)}
        `;
    }

    #sensorBlock(store, snapshot, target) {
        const t = this.#i18n.t;
        const id = target.id;
        const entry = snapshot.targets?.[id] ?? null;
        const writing = snapshot.writing !== null;
        const live = snapshot.live?.[id] ?? null;
        const captured = entry?.captured ?? null;
        const range = Number.isFinite(captured) ? referenceRange(target, captured, entry?.current ?? null) : null;
        const measured = this.#sensorReference(target);
        const values = { current: entry?.current ?? null, reported: captured, measured };
        const problem = correctionProblem(target, values);
        const next = problem === null
            ? previewCalibration(target.kind, values.current, captured, measured)
            : null;
        const reset = resetProblem(target, { current: entry?.current ?? null, factory: entry?.factory ?? null });
        const result = snapshot.result?.target === id ? snapshot.result.outcome : null;
        const unit = unitLabel(target.unit);
        const reading = (value) => (Number.isFinite(value) ? `${formatReading(target, value)} ${unit}` : '—');
        const factor = (value) => (target.kind === SENSOR_KIND.OFFSET && Number.isFinite(value)
            ? `${formatCalibration(target.kind, value)} ${unit}`
            : formatCalibration(target.kind, value));
        const status = entry?.load === SENSOR_LOAD.LOADING ? t('Reading the machine.')
            : (entry?.load === SENSOR_LOAD.UNAVAILABLE ? t('The machine did not answer.')
                : (snapshot.writing === id ? t('Writing to the machine.') : ''));

        return html`
            <section class="group" id=${`sensor-${id}`} data-load=${entry?.load ?? SENSOR_LOAD.NOT_LOADED}>
                <div class="fact-head">
                    <h3 class="ui-heading">${t(target.heading)}</h3>
                    <ui-button
                        id=${`sensor-${id}-reset`}
                        ?disabled=${writing || reset !== null}
                        @click=${() => this.#askSensor(id, 'reset', null)}
                    >${t('Reset to factory')}</ui-button>
                </div>
                <p class="ui-caption prose">${t(SENSOR_CAPTION[id])}</p>
                <dl class="facts">
                    <div class="fact" data-term="current">
                        <dt class="ui-body">${t(target.kind === SENSOR_KIND.OFFSET ? 'Offset now' : 'Factor now')}</dt>
                        <dd class="ui-body ui-numeric" id=${`sensor-${id}-current`}>${factor(entry?.current)}</dd>
                    </div>
                    <div class="fact" data-term="factory">
                        <dt class="ui-body">${t('Factory value')}</dt>
                        <dd class="ui-body ui-numeric" id=${`sensor-${id}-factory`}>${factor(entry?.factory)}</dd>
                    </div>
                    <div class="fact" data-term="live">
                        <dt class="ui-body">${t('Machine reading')}</dt>
                        <dd class="ui-body ui-numeric" id=${`sensor-${id}-live`}>${reading(live)}</dd>
                    </div>
                    <div class="fact" data-term="captured">
                        <dt class="ui-body">${t('Captured reading')}</dt>
                        <dd class="ui-body ui-numeric" id=${`sensor-${id}-captured`}>${reading(captured)}</dd>
                    </div>
                </dl>
                ${range
                    ? html`<ui-stepper
                        id=${`sensor-${id}-reference`}
                        editable
                        .value=${measured ?? this.#sensorStart(target, captured, range)}
                        .min=${range.min}
                        .max=${range.max}
                        .step=${range.step}
                        unit=${unit}
                        label=${t('Reference value')}
                        @change=${(event) => this.#setSensorRef(id, event.detail?.value)}
                        @edit=${this.#onNumberEdit}
                      ></ui-stepper>`
                    : nothing}
                <p class="ui-caption" id=${`sensor-${id}-preview`}>${next !== null
                    ? t('{current} becomes {next}', { current: factor(values.current), next: factor(next) })
                    : t(SENSOR_PROBLEM_TEXT[problem] ?? '')}</p>
                <p class="ui-caption" id=${`sensor-${id}-status`} role="status">${result
                    ? t(SENSOR_RESULT_TEXT[result] ?? '')
                    : status}</p>
                <div class="actions">
                    <ui-button
                        id=${`sensor-${id}-capture`}
                        ?disabled=${writing || !Number.isFinite(live)}
                        @click=${() => this.#captureSensor(id)}
                    >${t('Capture reading')}</ui-button>
                    <ui-button
                        id=${`sensor-${id}-calibrate`}
                        variant="primary"
                        ?disabled=${writing || problem !== null}
                        @click=${() => this.#askSensor(id, 'correct', measured)}
                    >${t('Calibrate')}</ui-button>
                </div>
            </section>`;
    }

    #sensorReference(target) {
        const typed = this._sensorRef?.[target.id];
        return Number.isFinite(typed) ? typed : null;
    }

    #sensorStart(target, captured, range) {
        if (!range || !Number.isFinite(captured)) return null;
        const rounded = Number(formatReading(target, captured));
        return Math.min(range.max, Math.max(range.min, rounded));
    }

    #sensorField(id) {
        if (typeof id !== 'string' || !id.startsWith('sensor-') || !id.endsWith('-reference')) return null;
        const target = sensorTarget(id.slice('sensor-'.length, -'-reference'.length));
        const entry = this.deps?.sensorCalibration?.get?.()?.targets?.[target?.id] ?? null;
        const captured = entry?.captured ?? null;
        const range = target && Number.isFinite(captured) ? referenceRange(target, captured, entry?.current ?? null) : null;
        if (!range) return null;
        const key = `sensor-${target.id}`;
        return {
            heading: 'Reference value',
            limits: { [key]: range },
            key,
            range,
            value: this.#sensorReference(target) ?? this.#sensorStart(target, captured, range),
            level: 1,
        };
    }

    #setSensorRef(id, value) {
        const target = sensorTarget(id);
        if (!target || !Number.isFinite(value)) return;
        this.deps?.sensorCalibration?.clearResult?.();
        this._sensorRef = { ...this._sensorRef, [id]: value };
    }

    #captureSensor(id) {
        const store = this.deps?.sensorCalibration;
        if (!store) return;
        store.clearResult?.();
        const { [id]: _dropped, ...rest } = this._sensorRef ?? {};
        this._sensorRef = rest;
        store.capture(id);
    }

    #askSensor(id, action, measured) {
        const store = this.deps?.sensorCalibration;
        const snapshot = store?.get?.() ?? null;
        const entry = snapshot?.targets?.[id] ?? null;
        const target = sensorTarget(id);
        if (!entry || !target || snapshot.writing !== null) return;
        const problem = action === 'reset'
            ? resetProblem(target, { current: entry.current, factory: entry.factory })
            : correctionProblem(target, { current: entry.current, reported: entry.captured, measured });
        if (problem !== null) return;
        store.clearResult?.();
        this._sensorAsk = Object.freeze({
            id,
            action,
            measured,
            shown: Object.freeze({
                generation: snapshot.generation,
                current: entry.current,
                factory: entry.factory,
                captured: entry.captured,
            }),
        });
        this._confirm = 'sensor';
    }

    #sensorConfirm(store, snapshot) {
        const t = this.#i18n.t;
        const asked = this._sensorAsk;
        const ask = asked?.shown?.generation === snapshot.generation
            && (asked.action === 'reset' || snapshot.targets?.[asked.id]?.captured === asked.shown.captured)
            ? asked
            : null;
        const target = ask ? sensorTarget(ask.id) : null;
        const entry = target ? ask.shown : null;
        let question = '';
        let detail = '';
        let label = '';
        if (target && entry) {
            const unit = unitLabel(target.unit);
            const factor = (value) => (target.kind === SENSOR_KIND.OFFSET && Number.isFinite(value)
                ? `${formatCalibration(target.kind, value)} ${unit}`
                : formatCalibration(target.kind, value));
            const next = ask.action === 'reset'
                ? entry.factory
                : previewCalibration(target.kind, entry.current, entry.captured, ask.measured);
            question = ask.action === 'reset'
                ? t('Reset the {sensor} calibration to factory?', { sensor: t(target.heading) })
                : t('Write the new {sensor} calibration?', { sensor: t(target.heading) });
            detail = t('Now: {current}. After the write: {next}.', { current: factor(entry.current), next: factor(next) });
            label = ask.action === 'reset' ? t('Reset to factory') : t('Calibrate');
        }
        return html`<ui-confirm-dialog
            id="sensor-confirm"
            .open=${this._confirm === 'sensor' && target !== null}
            question=${question}
            detail=${detail}
            confirm-label=${label}
            tone="destructive"
            @confirm=${() => this.#runSensor(store)}
            @cancel=${() => { this._confirm = null; this._sensorAsk = null; }}
            @open-change=${(event) => {
                if (event?.detail?.open === false) { this._confirm = null; this._sensorAsk = null; }
            }}
        ></ui-confirm-dialog>`;
    }

    #runSensor(store) {
        const ask = this._sensorAsk;
        this._confirm = null;
        this._sensorAsk = null;
        if (!ask || !store) return;
        const run = ask.action === 'reset'
            ? store.resetToFactory(ask.id, ask.shown)
            : store.correct(ask.id, ask.measured, ask.shown);
        if (ask.action === 'correct') {
            const { [ask.id]: _dropped, ...rest } = this._sensorRef ?? {};
            this._sensorRef = rest;
        }
        Promise.resolve(run).catch(() => {});
    }

    #calStage(state) {
        if (!this._calStarted) return 1;
        if (this._calDone) return 5;
        const step = state?.step ?? CAL_STEP.IDLE;
        const command = this.deps?.calibration?.get?.()?.command ?? null;
        const latchSent = command !== null && command.name === CAL_COMMAND.LATCH && command.seq > this._calFrom;
        const latching = latchSent && (step === CAL_STEP.CAL_LATCH || step === CAL_STEP.TARING);
        if (!this._calZeroed && !latching) return 2;
        return this._calFirstCell === null ? 3 : 4;
    }

    #calReset(started) {
        this._calStarted = started;
        this._calZeroed = false;
        this._calFirstCell = null;
        this._calDone = false;
        this._calFrom = this.deps?.calibration?.get?.()?.command?.seq ?? 0;
    }

    #calWaiting(snapshot) {
        const phase = snapshot?.command?.phase;
        return phase === CAL_COMMAND_PHASE.SENDING || phase === CAL_COMMAND_PHASE.WAITING;
    }

    #calLive(stage) {
        const t = this.#i18n.t;
        if (stage < 2) return nothing;
        const live = this._scaleWeight;
        return html`
            <dl class="facts" id="cal-live">
                <div class="fact">
                    <dt class="ui-body">${t('What the scale reads')}</dt>
                    <dd class="ui-body ui-numeric">${Number.isFinite(live) ? `${live.toFixed(1)} g` : MACHINE_INFO_DASH}</dd>
                </div>
            </dl>`;
    }

    #calCheck() {
        const t = this.#i18n.t;
        const live = this._scaleWeight;
        const entered = Number(this._weight);
        const known = Number.isFinite(live) && Number.isFinite(entered);
        return html`
            <dl class="facts" id="cal-check">
                <div class="fact">
                    <dt class="ui-body">${t('Weight you entered')}</dt>
                    <dd class="ui-body ui-numeric">${Number.isFinite(entered) ? `${entered} g` : MACHINE_INFO_DASH}</dd>
                </div>
                <div class="fact">
                    <dt class="ui-body">${t('What the scale reads')}</dt>
                    <dd class="ui-body ui-numeric">${Number.isFinite(live) ? `${live.toFixed(1)} g` : MACHINE_INFO_DASH}</dd>
                </div>
                <div class="fact">
                    <dt class="ui-body">${t('Difference')}</dt>
                    <dd class="ui-body ui-numeric">${known ? `${(live - entered).toFixed(1)} g` : MACHINE_INFO_DASH}</dd>
                </div>
            </dl>`;
    }

    #noticeStep(snapshot) {
        const state = snapshot?.state ?? null;
        const step = state?.step ?? null;
        if (step === null) return;
        if (step === CAL_STEP.ERROR) {
            if (this._calStarted) this.#calReset(false);
            return;
        }
        const command = snapshot?.command ?? null;
        if (!this._calStarted || !command || command.seq <= this._calFrom
            || command.phase !== CAL_COMMAND_PHASE.STARTED || step !== CAL_STEP.COMPLETE) return;
        const status = state.status;
        if (command.name === CAL_COMMAND.ZERO && !this._calZeroed && status !== 'noZero') this._calZeroed = true;
        if (command.name !== CAL_COMMAND.LATCH) return;
        if (status === 'noZero' && this._calZeroed) this._calZeroed = false;
        if (status === 'incomplete' && this._calFirstCell !== state.detectedCell) this._calFirstCell = state.detectedCell;
        if (status === 'ok' && !this._calDone) this._calDone = true;
    }

    #walkButton(state, stage) {
        const step = state?.step ?? CAL_STEP.IDLE;
        if (isCalibrationInProgress({ step }) || step === CAL_STEP.TARING) {
            return { label: 'Stop', command: 'abort', variant: 'default' };
        }
        if (step === CAL_STEP.ERROR) {
            return { label: 'Try again', command: 'abort', walk: 'restart', variant: 'primary' };
        }
        if (stage === 1) return { label: 'Start', walk: 'start', variant: 'primary' };
        if (stage === 2) return { label: 'Zero', command: 'zero', variant: 'primary' };
        if (stage === 5) return { label: 'Finish', walk: 'finish', variant: 'primary' };
        return { label: 'Latch weight', command: 'latch', variant: 'primary' };
    }

    #walkHeading(state, stage) {
        const step = state?.step ?? CAL_STEP.IDLE;
        if (step === CAL_STEP.ERROR) return 'Calibration stopped';
        if (step === CAL_STEP.ZEROING) return 'Zeroing the load cells';
        if (step === CAL_STEP.CAL_LATCH || step === CAL_STEP.TARING) return 'Reading the weight';
        if (stage === 4) return CAL_SECOND_CELL_HEADING[this._calFirstCell] ?? CAL_STAGE_HEADING[4];
        return CAL_STAGE_HEADING[stage] ?? CAL_STAGE_HEADING[1];
    }

    #walkBody(state, stage) {
        const step = state?.step ?? CAL_STEP.IDLE;
        if (step === CAL_STEP.ERROR) return 'Nothing was written. Start again when the machine is settled.';
        if (step === CAL_STEP.ZEROING) return 'Keep everything off the platform until this finishes.';
        if (step === CAL_STEP.CAL_LATCH || step === CAL_STEP.TARING) return 'Leave the weight where it is until this finishes.';
        return CAL_STAGE_BODY[stage] ?? CAL_STAGE_BODY[1];
    }

    #walkStatus(snapshot) {
        const t = this.#i18n.t;
        const state = snapshot?.state ?? null;
        if (!state) return '';
        if (isCalibrationInProgress(state)) {
            if (snapshot.stalled) return t('No progress for 30 seconds. Press Stop, then try again.');
            const phase = t(CAL_SUBSTATE_TEXT[state.subState] ?? 'Working');
            return state.secondsRemaining > 0
                ? `${phase} · ${state.secondsRemaining} ${t('s')}`
                : phase;
        }
        if (this.#calWaiting(snapshot)) {
            return snapshot.command.name === CAL_COMMAND.ABORT
                ? t('Waiting for the machine to stop.')
                : t('Waiting for the machine to start.');
        }
        if (state.status === CAL_STATUS_NONE) return '';
        const sentence = CAL_STATUS_TEXT[state.status];
        if (!sentence) return t('The machine reported a status this version does not recognise.');
        const cell = state.detectedCell === 'a' || state.detectedCell === 'b'
            ? ` ${t('Cell')} ${state.detectedCell.toUpperCase()}.`
            : '';
        return `${t(sentence)}${cell}`;
    }

    #calRefusalLine(snapshot) {
        const { refusal, reason, command } = snapshot;
        if (refusal === CAL_REFUSAL.NOT_READY) {
            return this.#refusal('cal-refusal',
                'The machine is not ready. Wake the machine and wait until it is idle, then try again.');
        }
        if (refusal === CAL_REFUSAL.NOT_STARTED) {
            return this.#refusal('cal-refusal', command?.name === CAL_COMMAND.ABORT
                ? 'The machine did not stop. Press Stop again.'
                : 'The machine did not start that step. Wake the machine and wait until it is idle, then try again.');
        }
        return this.#refusal('cal-refusal', this.#calRefusal(refusal), reason);
    }

    #calRefusal(refusal) {
        switch (refusal) {
            case CAL_REFUSAL.REJECTED: return 'The machine would not do that now.';
            case CAL_REFUSAL.BAD_REQUEST: return 'The machine would not accept that weight.';
            case CAL_REFUSAL.UNSUPPORTED: return 'This machine does not calibrate its load cells here.';
            default: return 'That step was not sent. The machine may be busy, or not connected.';
        }
    }

    #walkPress({ command = null, walk = null } = {}) {
        if (walk === 'start' || walk === 'restart') this.#calReset(true);
        if (walk === 'finish') this.#calReset(false);

        const store = this.deps?.calibration;
        if (!store || command === null) return;
        if (command === 'latch') { void store.latch(this._weight).catch(() => {}); return; }
        if (command === 'zero') { void store.zero().catch(() => {}); return; }
        void store.abort().catch(() => {});
    }

    #lighting() {
        const t = this.#i18n.t;
        if (!this.#allowed('ledStrip')) return nothing;

        const store = this.deps?.led ?? null;
        const snapshot = store?.get?.() ?? null;

        if (!snapshot || snapshot.status !== LED_STATUS.READY) {
            return html`<ui-empty-state
                id="led-empty"
                heading=${t('The lighting is not readable')}
                body=${t('The machine has not reported its LED colours yet.')}
            ></ui-empty-state>`;
        }

        const current = store.hex(ledLeadZone(this._ledZone), this._ledBank) ?? '';
        const refusal = this.#ledRefusal(snapshot.refusal);

        const saving = snapshot.writing === true;
        const zones = ledZonesFor(this._ledZone);

        return html`<div id="lighting">
            <div class="column">
                <div class="group">
                    <h3 class="ui-heading">${t('Zone')}</h3>
                    <ui-bank
                        id="led-zone"
                        .items=${LED_ZONE_ITEMS.map((item) => ({ value: item.value, label: t(item.label) }))}
                        value=${this._ledZone}
                        label=${t('Zone')}
                        @change=${(event) => { this._ledZone = event.detail?.value ?? this._ledZone; }}
                    ></ui-bank>
                </div>

                <div class="group">
                    <h3 class="ui-heading">${t('State')}</h3>
                    <ui-bank
                        id="led-bank"
                        .items=${LED_BANK_ITEMS.map((item) => ({ value: item.value, label: t(item.label) }))}
                        value=${this._ledBank}
                        label=${t('State')}
                        @change=${(event) => { this._ledBank = event.detail?.value ?? this._ledBank; }}
                    ></ui-bank>
                </div>

                <div class="group">
                    <h3 class="ui-heading">${t('Colours')}</h3>
                    <div id="current">
                        <span></span>
                        ${LED_BANK_ITEMS.map((bank) => html`<span
                            class="ui-microcap"
                        >${t(bank.label)}</span>`)}
                        ${LED_GRID_ZONES.map((zone) => html`
                            <span class="ui-caption">${t(zone.label)}</span>
                            ${LED_BANK_ITEMS.map((bank) => html`<button
                                type="button"
                                class="chip"
                                data-zone=${zone.value}
                                data-bank=${bank.value}
                                aria-pressed=${zone.value === this._ledZone && bank.value === this._ledBank ? 'true' : 'false'}
                                aria-label=${`${t(zone.label)} · ${t(bank.label)}`}
                                style="--_ui-chip-fill: ${store.hex(ledLeadZone(zone.value), bank.value) ?? 'transparent'}"
                                @click=${() => this.#pickCell(zone.value, bank.value)}
                            ></button>`)}
                        `)}
                    </div>
                </div>

                <div class="group">
                    <h3 class="ui-heading">${t('Presets')}</h3>
                    <ui-colour-swatch-row
                        id="led-presets"
                        .swatches=${LED_PRESETS}
                        .columns=${LED_PRESET_COLUMNS}
                        value=${current}
                        label=${t('Preset colours')}
                        ?disabled=${saving}
                        @swatch-select=${this.#onSwatch}
                    ></ui-colour-swatch-row>
                </div>
            </div>

            <div class="column">

                <div class="group">
                    <p id="led-editing" class="ui-caption prose">
                        <strong>${t(LED_ZONE_ITEMS.find((z) => z.value === this._ledZone)?.label ?? '')}</strong>
                        ·
                        <strong>${t(LED_BANK_ITEMS.find((b) => b.value === this._ledBank)?.label ?? '')}</strong>
                        <span class="ui-numeric spaced">${current}</span>
                    </p>

                    <ui-colour-wheel
                        id="led-wheel"
                        size="440"
                        label=${t('Zone colour')}
                        brightness-label=${t('Brightness')}
                        off-label=${t('Off')}
                        value=${current}
                        ?disabled=${saving}
                        @colour-input=${this.#onWheel}
                        @colour-change=${this.#onWheel}
                    ></ui-colour-wheel>
                </div>

                <div class="group inline">
                    <h3 class="ui-heading" id="led-power-label">${t('Power')}</h3>
                    <ui-switch
                        id="led-power"
                        aria-labelledby="led-power-label"
                        ?checked=${store.isOn(this._ledBank, zones) === true}
                        ?disabled=${saving}
                        @change=${(event) => this.#onPower(event)}
                    ></ui-switch>
                </div>

                <div class="group">
                    <p id="led-status" class="ui-caption prose" role="status"
                        >${saving
                            ? t('Saving the colours…')
                            : (snapshot.previewing === true
                                ? t('Showing on the machine. Save keeps these colours.')
                                : t('Save keeps these colours.'))}</p
                    >

                    ${refusal
                        ? html`<p id="led-refusal" class="ui-caption prose" role="status"
                            >${refusal}</p
                        >`
                        : nothing}
                </div>

            </div>
        </div>`;
    }

    #refusal(id, sentence, said = null) {
        const t = this.#i18n.t;
        const words = typeof said === 'string' && said.trim() !== ''
            ? said.trim()
            : (said && said.ok === false
                ? (({ heading, body }) => `${heading} ${body}`)(failureRefusal(said, t))
                : '');
        return html`<p id=${id} class="ui-caption prose" role="status"
            >${t(sentence)}${words === '' ? '' : ` ${words}`}</p
        >`;
    }

    #ledRefusal(refusal) {
        const t = this.#i18n.t;
        switch (refusal) {
            case LED_REFUSAL.PREVIEW_FAILED:
                return t('The strip did not show that colour. The colour is still here — press Save to keep it.');
            case LED_REFUSAL.WRITE_FAILED:
                return t('The machine would not take those colours. It may be busy, or not connected.');
            case LED_REFUSAL.NO_STATE:
                return t('The machine has not said what its colours are, so there is nothing to change yet.');
            case LED_REFUSAL.BAD_COLOUR:
            case LED_REFUSAL.BAD_TARGET:
                return t('That colour was not sent, because the page asked for something the machine does not have.');
            default:
                return null;
        }
    }

    #onPower(event) {
        void this.deps?.led?.power(
            Boolean(event.detail?.checked), this._ledBank, ledZonesFor(this._ledZone),
        );
    }

    #pickCell(zone, bank) {
        this._ledZone = zone;
        this._ledBank = bank;
    }

    #onSwatch = (event) => {
        const hex = event.detail?.hex;
        if (typeof hex !== 'string') return;
        /* NOT AWAITED, ON PURPOSE. The paint has already happened; the store decides what
         * reaches the wire, and awaiting here would be a queue by another name. */
        void this.deps?.led?.preview(ledZonesFor(this._ledZone), this._ledBank, hex);
    };

    #onWheel = (event) => {
        const hex = event.detail?.hex;
        if (typeof hex !== 'string') return;
        /* `_ledZone` is the group a person picked; the store takes the wire zones
         * `ledZonesFor` maps it to. Passing the group straight through is refused as a
         * bad target and nothing reaches the wire. */
        void this.deps?.led?.preview(ledZonesFor(this._ledZone), this._ledBank, hex);
    };

    #firmware() {
        const t = this.#i18n.t;
        const state = this.deps?.firmware?.get?.() ?? null;
        const catalog = state?.catalog ?? null;
        const flash = state?.flash ?? null;
        const cleans = this._machineState === MACHINE_STATE.CLEANING;
        const busy = flash && flash.state !== 'idle' && flash.state !== 'done'
            && flash.state !== 'error' && flash.state !== 'refused';

        if (!catalog) {
            return html`<ui-empty-state
                id="firmware-empty"
                boxed
                heading=${t('No firmware information')}
                body=${t('The machine has not answered yet. It reports the images it carries once it is connected.')}
            ></ui-empty-state>`;
        }

        const build = catalog.machine && Number.isFinite(catalog.machine.build)
            ? String(catalog.machine.build) : null;

        const target = (catalog.artifacts ?? []).find((a) => a && a.id === catalog.recommendedArtifactId) ?? null;
        const targetName = target
            ? (typeof target.versionLabel === 'string' && target.versionLabel !== ''
                ? target.versionLabel
                : (Number.isFinite(target.build) ? String(target.build) : null))
            : null;
        const available = catalog.updateAvailable;

        const carriesNothing = catalogCarriesNothingFor(catalog);
        const headline = carriesNothing === true
            ? t('This app carries no firmware for this machine')
            : (available === true ? t('A newer image is available')
                : (available === false ? t('This machine is on the newest image it carries')
                    : t('Whether a newer image applies is not known')));

        const checking = state?.status === 'loading';
        const pending = this._flashPending ?? null;

        return html`<section class="group" id="firmware">
            <div class="fact-head">
                <h3 class="ui-heading">${t('Machine firmware')}</h3>

                <ui-button
                    id="firmware-check"
                    ?disabled=${busy || checking}
                    @click=${() => { void this.deps?.firmware?.load?.(); }}
                >${t(checking ? 'Checking' : 'Check for update')}</ui-button>
            </div>

            <dl class="facts">
                <div class="fact" data-term="build">
                    <dt class="ui-body">${t('On the machine')}</dt>
                    <dd class="ui-body ui-numeric">${build ?? MACHINE_INFO_DASH}</dd>
                </div>
                <div class="fact" data-term="model">
                    <dt class="ui-body">${t('Machine')}</dt>
                    <dd class="ui-body">${catalog.machine?.model ?? MACHINE_INFO_DASH}</dd>
                </div>
                <div class="fact" data-term="carried">
                    <dt class="ui-body">${t('Images carried')}</dt>
                    <dd class="ui-body ui-numeric">${String((catalog.artifacts ?? []).length)}</dd>
                </div>

                <div class="fact" data-term="newest">
                    <dt class="ui-body">${t('Newest carried')}</dt>
                    <dd class="ui-body ui-numeric">${targetName ?? MACHINE_INFO_DASH}</dd>
                </div>
            </dl>

            <p id="firmware-headline" class="ui-caption prose">${headline}</p>

            ${this.#firmwareProgress(flash)}

            <p id="firmware-note" class="caution"
                >${t(FIRMWARE_DURATION)} ${t(FIRMWARE_POWER)} ${t(FIRMWARE_INTERRUPTION)}</p
            >

            <div class="device-actions">

                ${catalog.recommendedArtifactId
                    ? html`<ui-button
                        id="firmware-latest"
                        variant="primary"
                        ?disabled=${busy || cleans}
                        @click=${() => { this._flashPending = { kind: 'latest' }; }}
                        >${targetName === null
                            ? t('Update to latest')
                            : t('Update to {build}', { build: targetName })}</ui-button
                    >`
                    : nothing}

                <ui-file-button
                    id="firmware-file"
                    accept=".bin,.dat,application/octet-stream"
                    ?disabled=${busy || cleans}
                    label=${t('Update from a file')}
                    @file-pick=${this.#onFirmwareFile}
                    >${t('Update from a file')}</ui-file-button
                >

                ${busy ? html`<ui-button
                    id="firmware-cancel"
                    variant="danger"
                    @click=${this.#onFirmwareCancel}
                    >${t('Cancel')}</ui-button
                >` : nothing}
            </div>

            ${this._flashRejected
                ? html`<p id="firmware-rejected" class="caution"
                    >${this.#firmwareRefusal(this._flashRejected)}</p
                >`
                : nothing}

            <ui-confirm-dialog
                id="firmware-confirm"
                .open=${Boolean(pending)}
                question=${pending?.kind === 'latest' && targetName !== null
                    ? t('Write {build} to the machine?', { build: targetName })
                    : t('Write this firmware to the machine?')}
                detail=${[t(FIRMWARE_DURATION), t(FIRMWARE_CARE), t(FIRMWARE_INTERRUPTION)].join(' ')}
                confirm-label=${t('Update firmware')}
                tone="destructive"
                @confirm=${this.#onFlashConfirm}
                @cancel=${() => { this._flashPending = null; }}
                @open-change=${(event) => { if (event?.detail?.open === false) this._flashPending = null; }}
            ></ui-confirm-dialog>
        </section>`;
    }

    async #firmwareVerdict(file) {
        const model = this.deps?.firmware?.get?.()?.catalog?.machine?.model ?? null;
        if (!file) return { ok: false, verdict: IMAGE_VERDICT.TOO_SHORT, imageClass: null, machineClass: null };
        const size = Number(file.size);
        const head = typeof file.slice === 'function'
            ? new Uint8Array(await file.slice(0, FIRMWARE_HEADER_BYTES).arrayBuffer())
            : new Uint8Array(await file.arrayBuffer());
        return checkFirmwareImage(head, model, Number.isFinite(size) ? size : head.byteLength);
    }

    #firmwareRefusal(rejected) {
        const t = this.#i18n.t;

        const name = (machineClass) => t(MACHINE_CLASS_NAMES[machineClass] ?? '');
        switch (rejected?.verdict) {
            case IMAGE_VERDICT.WRONG_MACHINE:
                return t('That is {image} firmware and this machine is a {machine}. Nothing was sent.', {
                    image: name(rejected.imageClass),
                    machine: name(rejected.machineClass),
                });
            case IMAGE_VERDICT.MACHINE_UNKNOWN:
                return t('The machine has not said which model it is, so this image cannot be matched to it. Nothing was sent.');
            case IMAGE_VERDICT.TOO_LARGE:
                return t('That file is far larger than any firmware image. Nothing was sent.');
            case IMAGE_VERDICT.TOO_SHORT:
                return t('That file is too small to be a firmware image. Nothing was sent.');
            default:
                return t('That file carries no firmware header, so there is no way to tell which machine it is for. Nothing was sent.');
        }
    }

    /** The confirmed flash — the one place either install path actually starts. */
    #onFlashConfirm = async () => {
        const pending = this._flashPending;
        this._flashPending = null;
        if (!pending) return;
        if (pending.kind === 'latest') { void this.deps?.firmware?.installLatest?.(); return; }
        if (pending.bytes) void this.deps?.firmware?.installFile?.(pending.bytes);
    };

    /** The flash, as a track and a sentence, or nothing when none has been started. */
    #firmwareProgress(flash) {
        const t = this.#i18n.t;
        if (!flash || flash.state === 'idle') return nothing;
        const say = {
            erasing: t('Erasing'),
            uploading: t('Writing'),
            done: t('Done'),
            error: t('The machine stopped the update'),
            refused: t('The machine would not start the update'),
        };
        /* THE FRACTION IS THE MACHINE'S OWN and is shown only while it sends one.
         * Erasing has no progress to report, and a bar sitting at 0 for a minute reads
         * as a stall rather than as a step. */
        const fraction = typeof flash.progress === 'number' ? flash.progress : null;
        return html`<div class="group">
            <ui-progress-track
                id="firmware-progress"
                .value=${fraction === null ? 0 : Math.round(fraction * 100)}
                .max=${100}
                label=${t('Firmware progress')}
                value-text=${fraction === null ? say[flash.state] ?? '' : `${Math.round(fraction * 100)}%`}
            ></ui-progress-track>

            <p id="firmware-state" class="ui-caption prose"
                >${say[flash.state] ?? flash.state}${flash.error ? ` — ${flash.error}` : ''}${
                    Number.isFinite(flash.detail?.status)
                        ? ` ${t('The machine answered {status}.', { status: flash.detail.status })}`
                        : ''}</p
            >
        </div>`;
    }

    #onFirmwareFile = async (event) => {
        const file = event.detail?.file;
        const store = this.deps?.firmware;
        if (!file || !store?.installFile) return;
        const verdict = await this.#firmwareVerdict(file);
        if (!verdict.ok) {
            this._flashRejected = verdict;
            return;
        }
        this._flashRejected = null;
        /* READ AS BYTES. A firmware image is not text and `file.text()` would mangle it
         * through UTF-8 before it ever reached the machine. */
        const bytes = new Uint8Array(await file.arrayBuffer());
        this._flashPending = { kind: 'file', bytes };
    };

    #onFirmwareCancel = () => {
        Promise.resolve(this.deps?.firmware?.cancel?.()).catch(() => {});
    };

    #descalePage() {
        const t = this.#i18n.t;
        switch (descalePage(this.deps?.machineClass?.() ?? null, this.#allowed(GUIDED_DESCALE))) {
            case DESCALE_PAGE.PLAIN: return this.#descaling();
            case DESCALE_PAGE.GUIDED:
                return html`<settings-descale-page id="descale-page"
                    .store=${this.deps.descale ?? null}></settings-descale-page>`;
            case DESCALE_PAGE.UPDATE:
                return html`<p id="descale-update" class="prose"
                    >${t('Update the app and the machine firmware first.')}</p>`;
            default:
                return html`<p id="descale-unanswered" class="ui-body prose"
                    >${t('The machine has not answered yet.')}</p>`;
        }
    }

    #groupCleaning() {
        return html`<settings-group-cleaning-page id="group-cleaning-page"
            .store=${this.deps?.groupCleaning ?? null}></settings-group-cleaning-page>`;
    }

    #descaling() {
        const unit = normaliseUnit(this.deps?.settings?.value?.(TEMP_UNIT_KEY)) ?? DEFAULT_TEMP_UNIT;
        const limit = formatTemperature(DESCALE_STEAM_MAX_C, unit, { decimals: 0 });
        const cooling = this._cooldown === COOLDOWN.COOLING;
        return this.#machineProcedure({
            id: 'descale',
            state: MACHINE_STATE.DESCALING,
            heading: 'Descaling cycle',

            caption: 'Takes around 20 minutes and cannot be interrupted once started. Before you begin:',
            action: 'Start',
            confirm: 'Start the descaling cycle?',

            detail: 'This cannot be stopped once it has started.',
            steps: [
                'Fill the tank with descaling solution.',
                'Remove the portafilter from the group.',
                'Empty the drip tray and put it back.',
                'Put a container under the group and the steam wand.',
            ],

            running: 'The machine is descaling.',
            done: 'The descaling cycle has finished.',
            note: this._cooldownNote === COOLDOWN.TIMEOUT
                ? Object.freeze({ text: 'The steam heater did not cool down. Try again once it is cold.' })
                : Object.freeze({
                    text: 'Start turns the steam heater off. Descaling starts when the steam heater is at {limit} or below.',
                    values: Object.freeze({ limit }),
                }),
            waiting: cooling
                ? Object.freeze({
                    text: 'Cooling the steam heater: {now} → {limit}',
                    values: Object.freeze({
                        now: formatTemperature(this._steamTemperature, unit, { decimals: 0 }),
                        limit,
                    }),
                })
                : null,
            refusedHere: this._cooldownNote === COOLDOWN.FAILED,
            asked: this._descaleAsked,
            onStart: () => { void this.#startDescaling(); },
            onStop: () => { this.#steamCooldown?.cancel(); },
            link: Object.freeze({
                href: DESCALING_INSTRUCTIONS_URL,
                label: 'Descaling Instruction',
            }),
        });
    }

    #transportMode() {
        return this.#machineProcedure({
            id: 'air-purge',
            state: MACHINE_STATE.AIR_PURGE,
            heading: 'Air purge',

            caption: 'Purges the remaining water from inside the machine. Run it before packing the machine, so it does not leak in transport or freeze in storage. Before you begin:',
            action: 'Start',
            confirm: 'Purge the water from the machine?',

            detail: this.deps?.pistonPurge?.get?.()?.supported === true
                ? 'The machine is left empty of water afterwards. The pump then needs a Piston Purge.'
                : 'The machine is left empty of water afterwards.',
            steps: [
                'Empty the water tank and put it back.',
                'Remove the portafilter from the group.',

                'Empty the drip tray and put it back.',
                'Leave the steam wand pointing into the tray.',
            ],

            running: 'Now removing water from your espresso machine.',
            done: 'You can turn your machine off once it is out of water. It will then be ready for transport.',

            blockedBy: MACHINE_STATE.NEEDS_WATER,
            blockedReason: 'Out of water',
            blockedRemedy: 'Press the stop button on the group head to override, then tap Start again.',
        });
    }

    #pistonPurge() {
        const t = this.#i18n.t;
        const store = this.deps?.pistonPurge ?? null;
        const purge = store?.get?.() ?? null;
        if (!purge || purge.supported !== true) return nothing;
        const phase = purge.phase;
        const active = phase === PURGE_PHASE.SENDING || phase === PURGE_PHASE.WAITING
            || phase === PURGE_PHASE.QUEUED || phase === PURGE_PHASE.RUNNING
            || phase === PURGE_PHASE.FINISHING;
        const stoppable = phase === PURGE_PHASE.QUEUED || phase === PURGE_PHASE.RUNNING;
        const cause = causeLabel(purge.status?.cause);
        const outcome = phase === PURGE_PHASE.FINISHED ? purge.outcome : null;
        const resultName = outcome ? (resultLabel(outcome.result) ?? outcome.result) : null;
        const step = Math.min(Math.max(purge.step + 1, 0), purge.steps);
        const status = phase === PURGE_PHASE.SENDING || phase === PURGE_PHASE.WAITING
            ? t('The machine has been asked to start. It has not reported starting yet.')
            : phase === PURGE_PHASE.QUEUED
                ? t('The machine is getting ready for the Piston Purge.')
                : phase === PURGE_PHASE.RUNNING
                    ? t('Piston Purge in progress: step {step} of {steps}.', { step, steps: purge.steps })
                    : phase === PURGE_PHASE.FINISHING
                        ? t('The Piston Purge is ending. The machine is parking the pump.')
                        : phase === PURGE_PHASE.FINISHED && !outcome
                            ? t('Reading the result of the Piston Purge.')
                            : null;
        const result = !outcome ? null
            : outcome.kind === PURGE_OUTCOME.SUCCESS
                ? t('The Piston Purge is complete. The machine is ready.')
                : outcome.kind === PURGE_OUTCOME.UNKNOWN
                    ? t('The Piston Purge ended. The machine did not report its result.')
                    : outcome.kind === PURGE_OUTCOME.SERVICE
                        ? t('The Piston Purge ended: {result}. Call service.', { result: t(resultName) })
                        : t('The Piston Purge ended: {result}.', { result: t(resultName) });

        return html`
            <section class="group" id="piston-purge">
                <div class="fact-head">
                    <h3 class="ui-heading">${t('Piston Purge')}</h3>
                    <ui-button
                        id="piston-purge-start"
                        variant="primary"
                        ?disabled=${active && !stoppable}
                        @click=${() => {
                            if (stoppable) void store.stop();
                            else this._confirm = 'piston-purge';
                        }}
                    >${stoppable ? t('Stop') : t('Start')}</ui-button>
                </div>
                <p class="ui-caption prose">${t('Moves water through both pump pistons to clear the air from the pump. Run it when the machine asks for it. It takes about 3 min. Before you begin:')}</p>
                <ol class="steps ui-caption">
                    <li>${t('Fill the water tank.')}</li>
                    <li>${t('Leave the machine idle until the purge ends.')}</li>
                </ol>
                ${purge.needed && !active
                    ? html`<span id="piston-purge-needed" class="ui-caption prose"
                        >${t('The pump needs a Piston Purge')}${cause ? html` — ${t(cause)}` : nothing}</span
                    >`
                    : nothing}
                ${phase === PURGE_PHASE.RUNNING || phase === PURGE_PHASE.FINISHING
                    ? html`<ui-progress-track
                        id="piston-purge-progress"
                        .value=${Math.round(stepFraction(purge.step) * 100)}
                        .max=${100}
                        label=${t('Piston Purge progress')}
                        value-text=${t('Step {step} of {steps}', { step, steps: purge.steps })}
                    ></ui-progress-track>`
                    : nothing}
                ${status
                    ? html`<span id="piston-purge-status" class="ui-caption prose" role="status"
                        >${status}</span
                    >`
                    : nothing}
                ${result
                    ? html`<span id="piston-purge-result" class="ui-caption prose" role="status"
                        data-outcome=${outcome.kind}
                        >${result}</span
                    >`
                    : nothing}
                ${stoppable && purge.stopFailed
                    ? html`<span id="piston-purge-stop-failed" class="ui-caption" role="alert"
                        >${t('The machine did not take Stop. Try again.')}</span
                    >`
                    : nothing}
                ${phase === PURGE_PHASE.REFUSED
                    ? html`<span id="piston-purge-refusal" class="ui-caption" role="alert"
                        data-reason=${purge.refusal ?? nothing}
                        >${t(Number.isInteger(purge.reason) ? refusalWords(purge.reason)
                            : PURGE_REFUSAL_WORDS[purge.refusal] ?? PURGE_REFUSAL_WORDS.unknown)}</span
                    >`
                    : nothing}
                ${phase === PURGE_PHASE.FAILED
                    ? html`<span id="piston-purge-refusal" class="ui-caption" role="alert"
                        >${t('The request did not reach the machine. Check the connection, then try again.')}</span
                    >`
                    : nothing}
            </section>
            <ui-confirm-dialog
                id="piston-purge-confirm"
                .open=${this._confirm === 'piston-purge'}
                question=${t('Start a Piston Purge?')}
                detail=${t('The water tank must have water. The purge takes about 3 min.')}
                confirm-label=${t('Start')}
                tone="destructive"
                @confirm=${() => {
                    this._confirm = null;
                    store.dismiss();
                    void store.start();
                }}
                @cancel=${() => { this._confirm = null; }}
                @open-change=${(event) => { if (event?.detail?.open === false) this._confirm = null; }}
            ></ui-confirm-dialog>
        `;
    }

    #machineProcedure({
        id, state, heading, caption, action, confirm, detail, steps,
        running, done, link = null,
        blockedBy = null, blockedReason = null, blockedRemedy = null,
        note = null, waiting = null, refusedHere = false, asked = false, onStart = null, onStop = null,
    }) {
        const t = this.#i18n.t;
        const store = this.deps?.machineState ?? null;
        const request = store?.get?.() ?? null;
        /* THIS PAGE'S OWN REQUEST, and only this page's. See the note above. */
        const mine = request?.requested === state;
        const refused = refusedHere || (mine && (request.status === REQUEST_STATUS.REFUSED
            || request.status === REQUEST_STATUS.FAILED));
        const sent = mine && request.status === REQUEST_STATUS.SENT;

        const machine = this._machineState;
        const isRunning = machine !== null && machine === state;

        const finished = !isRunning && this._procedureSeen === state;
        const blocked = blockedBy !== null && machine === blockedBy;
        const stoppable = waiting !== null && !isRunning;
        const shownNote = note !== null && !isRunning && !stoppable ? note : null;

        const status = isRunning ? running
            : (stoppable ? null
                : (finished ? done
                    : (sent ? 'The machine has been asked to start. It has not reported starting yet.'
                        : null)));

        return html`
            <section class="group" id=${id}>
                <div class="fact-head">
                    <h3 class="ui-heading">${t(heading)}</h3>
                    <ui-button
                        id=${`${id}-start`}
                        variant="primary"
                        ?disabled=${!store || (blocked && !stoppable) || (onStart !== null && (isRunning || asked))}
                        @click=${() => {
                            if (stoppable) onStop?.();
                            else this._confirm = id;
                        }}
                    >${stoppable ? t('Stop') : t(action)}</ui-button>
                </div>
                <p class="ui-caption prose">${t(caption)}</p>
                <ol class="steps ui-caption">
                    ${steps.map((step) => html`<li
                        >${t(step)}</li
                    >`)}
                </ol>
                ${link
                    ? html`<a
                        id=${`${id}-instructions`}
                        class="ui-body doc-link"
                        href=${link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                    >${t(link.label)}</a>`
                    : nothing}
                ${blocked
                    ? html`<span id=${`${id}-blocked`} class="ui-caption prose"
                        >${t(blockedReason)} — ${t(blockedRemedy)}</span
                    >`
                    : nothing}
                ${shownNote
                    ? html`<span id=${`${id}-note`} class="ui-caption prose"
                        >${t(shownNote.text, shownNote.values)}</span
                    >`
                    : nothing}
                ${stoppable
                    ? html`<span id=${`${id}-status`} class="ui-caption prose" role="status"
                        >${t(waiting.text, waiting.values)}</span
                    >`
                    : nothing}
                ${status
                    ? html`<span id=${`${id}-status`} class="ui-caption prose"
                        >${t(status)}</span
                    >`
                    : nothing}
                ${refused
                    ? html`<span id=${`${id}-refusal`} class="ui-caption"
                        >${t(mine && Number.isInteger(request.reason) ? refusalWords(request.reason)
                            : 'The machine refused. It may be busy, or not connected.')}</span
                    >`
                    : nothing}
            </section>
            <ui-confirm-dialog
                id=${`${id}-confirm`}
                .open=${this._confirm === id}
                question=${t(confirm)}
                detail=${detail ? t(detail) : ''}
                confirm-label=${t(action)}
                tone="destructive"
                @confirm=${() => {
                    if (onStart) {
                        this._confirm = null;
                        onStart();
                    } else {
                        this.#runProcedure(state);
                    }
                }}
                @cancel=${() => { this._confirm = null; }}
                @open-change=${(event) => { if (event?.detail?.open === false) this._confirm = null; }}
            ></ui-confirm-dialog>
        `;
    }

    #runProcedure(state) {
        this._confirm = null;

        if (this._procedureSeen === state) this._procedureSeen = null;
        Promise.resolve(this.deps?.machineState?.request?.(state)).catch(() => {});
    }

    #endSteamCooldown() {
        const cooldown = this.#steamCooldown;
        this.#steamCooldown = null;
        if (cooldown) {
            cooldown.cancel();
            cooldown.restore();
        }
        this._cooldown = COOLDOWN.IDLE;
        this._cooldownNote = null;
        this._descaleAsked = false;
    }

    async #startDescaling() {
        const state = MACHINE_STATE.DESCALING;
        if (this.#steamCooldown?.phase === COOLDOWN.COOLING || this._descaleAsked) return;
        const cooldown = this.#steamCooldown ?? createSteamCooldown({
            heater: this.deps?.steamHeater ?? null,
            reading: () => this._steamTemperature,
            onChange: (phase) => {
                if (this.#steamCooldown === cooldown) this._cooldown = phase;
            },
        });
        this.#steamCooldown = cooldown;
        this._cooldownNote = null;
        if (this._procedureSeen === state) this._procedureSeen = null;
        const store = this.deps?.machineState ?? null;
        if (store?.get?.()?.requested === state) store.clear?.();

        const outcome = await cooldown.start();
        if (this.#steamCooldown !== cooldown) {
            cooldown.restore();
            return;
        }
        if (outcome === COOLDOWN.TIMEOUT || outcome === COOLDOWN.FAILED) {
            this._cooldownNote = outcome;
            return;
        }
        if (outcome !== COOLDOWN.COOL) return;

        this._descaleAsked = true;
        try {
            await store?.request?.(state);
        } catch {  }
        const answer = store?.get?.() ?? null;
        if (this.#steamCooldown === cooldown
            && !(answer?.requested === state && answer.status === REQUEST_STATUS.SENT)) {
            this._descaleAsked = false;
            cooldown.restore();
        }
    }

    #plugins() {
        const t = this.#i18n.t;
        const store = this.deps?.plugins;
        const state = store?.get?.() ?? null;

        if (!state || state.status === PLUGINS_STATUS.UNAVAILABLE) {
            return html`<ui-empty-state
                id="plugins-unavailable"
                heading=${t('The plugin list is not available')}
                body=${t('Decaid Lab has not answered for its installed plugins.')}
            ></ui-empty-state>
            ${state ? this.#pluginTokenGroup(state) : nothing}`;
        }
        if (state.plugins.length === 0 && state.status === PLUGINS_STATUS.READY) {
            return html`<ui-empty-state
                id="plugins-empty"
                heading=${t('No plugins installed')}
                body=${t('Plugins add features such as shot upload. They are installed on the machine, not in this skin.')}
            ></ui-empty-state>
            ${this.#pluginTokenGroup(state)}`;
        }

        return html`
            <section class="group" id="plugin-list">
                <h3 class="ui-heading">${t('Installed plugins')}</h3>
                ${this.#pluginManageNote('plugins-manage-elsewhere')}

                <div class="plugins">
                    ${state.plugins.map((plugin) => this.#pluginRow(plugin))}
                </div>

                ${this._pluginRefused
                    ? this.#refusal('plugins-refusal', 'That change was not saved.',
                        this.#pluginRefusalWords())
                    : nothing}
            </section>
            ${this._pluginOpenFailed
                ? html`<p id="plugin-open-failed" class="ui-caption prose"
                    >${t('The plugin page could not be opened.')}</p>`
                : nothing}
            ${this.#pluginTokenGroup(state)}
            ${this.#pluginSettingsDialog()}
        `;
    }

    #pluginTokenGroup(state) {
        const t = this.#i18n.t;
        const saved = state?.token?.saved === true;
        const tail = saved ? state.token.tail : '';
        const typed = this._tokenText.trim();
        return html`<section class="group" id="plugin-token">
            <div class="form-row plugin-row" data-control="field">
                <span class="sw-label">
                    <span class="ui-heading">${t('Plugin management token')}</span>
                    <span class="ui-caption plugin-help">${t('Lets this skin change plugins and skins when Decaid Lab requires authorization. Make the token in Decaid Lab, in Settings › Security › API tokens.')}</span>
                    <span id="plugin-token-state" class="ui-caption" data-token=${saved ? 'saved' : 'none'}
                        >${saved
                            ? (tail ? t('A token is saved. It ends in {tail}.', { tail }) : t('A token is saved.'))
                            : t('No token is saved.')}</span>
                </span>
                <ui-text-field
                    id="plugin-token-field"
                    type="password"
                    autocomplete="off"
                    label=${t('Plugin management token')}
                    hide-label
                    placeholder=${saved ? t('Paste a new token') : t('Paste the token')}
                    .value=${this._tokenText}
                    ?disabled=${this._tokenBusy}
                    @input=${(event) => { this._tokenText = event.currentTarget.value ?? ''; }}
                ></ui-text-field>
            </div>
            <div class="sw-row plugin-token-actions">
                ${saved
                    ? html`<ui-button
                        id="plugin-token-remove"
                        variant="ghost"
                        ?disabled=${this._tokenBusy}
                        @click=${() => this.#onTokenRemove()}
                    >${t('Remove')}</ui-button>`
                    : nothing}
                <ui-button
                    id="plugin-token-save"
                    variant="primary"
                    ?disabled=${this._tokenBusy || typed === '' || /\s/.test(typed)}
                    @click=${() => this.#onTokenSave()}
                >${t('Save')}</ui-button>
            </div>
            ${this._tokenRefused
                ? html`<p id="plugin-token-refusal" class="ui-caption prose" role="status"
                    >${t('The token was not saved on this tablet.')}</p>`
                : nothing}
        </section>`;
    }

    async #onTokenSave() {
        const store = this.deps?.plugins;
        if (!store || typeof store.saveToken !== 'function' || this._tokenBusy) return;
        this._tokenBusy = true;
        this._tokenRefused = false;
        let ok = false;
        try {
            ok = (await store.saveToken(this._tokenText)) === true;
        } catch {
            ok = false;
        } finally {
            this._tokenBusy = false;
        }
        this._tokenRefused = !ok;
        if (ok) {
            this._tokenText = '';
            this._pluginRefused = false;
        }
    }

    async #onTokenRemove() {
        const store = this.deps?.plugins;
        if (!store || typeof store.removeToken !== 'function' || this._tokenBusy) return;
        this._tokenBusy = true;
        this._tokenRefused = false;
        let ok = false;
        try {
            ok = (await store.removeToken()) === true;
        } catch {
            ok = false;
        } finally {
            this._tokenBusy = false;
        }
        this._tokenRefused = !ok;
        if (ok) this._pluginRefused = false;
    }

    #pluginRow(plugin) {
        const t = this.#i18n.t;
        const page = pluginPage(plugin);
        const version = pluginVersion(plugin.version);
        const blurb = pluginBlurb(plugin);
        return html`<div class="plugin" data-plugin=${plugin.id}>
            <span class="plugin-name">
                <span class="plugin-title">
                    <span class="ui-heading">${plugin.name ?? plugin.id}</span>
                    ${version
                        ? html`<span class="ui-caption ui-numeric"
                            >${version}</span>`
                        : nothing}
                </span>
                ${blurb
                    ? html`<span class="ui-caption plugin-blurb"
                        >${blurb}</span>`
                    : nothing}
                ${plugin.author
                    ? html`<span class="ui-caption"
                        >${plugin.author}</span>`
                    : nothing}
            </span>
            <ui-switch
                aria-label=${`${t('Enable')} ${plugin.name ?? plugin.id}`}
                ?checked=${plugin.autoLoad === true}
                ?disabled=${this.deps?.plugins?.canManage === false}
                @change=${(event) => this.#onPluginEnabled(plugin.id, event)}
            ></ui-switch>
            <span class="device-actions">
                ${pluginHasSettings(plugin)
                    ? html`<ui-button
                        class="plugin-settings"
                        data-plugin-settings=${plugin.id}
                        label=${`${t('Settings for')} ${plugin.name ?? plugin.id}`}
                        @click=${() => this.#openPluginSettings(plugin.id)}
                    >${t('Settings')}</ui-button>`
                    : nothing}
                ${page
                    ? html`<ui-button
                        class="plugin-open"
                        @click=${() => this.#openPluginPage(plugin.id, page)}
                    >${t('Open')}</ui-button>`
                    : nothing}
            </span>
        </div>`;
    }

    #openPluginSettings(pluginId) {
        this._pluginSettingsFor = pluginId;
        const load = this.deps?.plugins?.loadSettings?.(pluginId);
        if (load && typeof load.catch === 'function') load.catch(() => {});
    }

    #closePluginSettings = () => {
        this._pluginSettingsFor = null;
        this._pluginFieldErrors = {};
    };

    #pluginSettingsDialog() {
        if (!this._pluginSettingsFor) return nothing;
        const t = this.#i18n.t;
        const id = this._pluginSettingsFor;
        const store = this.deps?.plugins;
        const manifest = store?.plugin?.(id) ?? null;
        const saves = store?.canManage !== false && manifest !== null && pluginHasSettings(manifest);
        const dirty = Object.keys(store?.draftFor?.(id) ?? {}).length;
        return html`<ui-dialog
            id="plugin-settings-dialog"
            open
            standard-actions
            heading=${manifest?.name ?? id}
            label=${t('Plugin settings')}
            close-label=${t('Close')}
            @open-change=${(event) => {
                if (event?.detail?.open === false) this.#closePluginSettings();
            }}
        >
            <div slot="body" class="plugin-dialog-body">
                ${this.#pluginForm(id, null, { inDialog: true })}
            </div>
            ${saves
                ? html`<span id="plugin-save-note" slot="actions" class="plugin-save-note">
                        ${dirty
                            ? html`<span class="ui-caption" data-pending
                                >${dirty} ${t(dirty === 1 ? 'change not saved' : 'changes not saved')}</span>`
                            : nothing}
                        <span class="ui-caption">${t('Saving reloads the plugin.')}</span>
                    </span>
                    <ui-button
                        id="plugin-settings-cancel"
                        slot="actions"
                        variant="ghost"
                        ?disabled=${this._pluginSaving}
                        @click=${() => this.#onPluginCancel(id)}
                    >${t('Cancel')}</ui-button>
                    <ui-button
                        id="plugin-save"
                        slot="actions"
                        variant="primary"
                        ?disabled=${dirty === 0 || this.#pluginErrorCount(id) > 0 || this._pluginSaving}
                        @click=${() => this.#onPluginSave(id, { close: true })}
                    >${t('Save')}</ui-button>`
                : html`<ui-button
                    id="plugin-settings-close"
                    slot="actions"
                    variant="primary"
                    @click=${() => this.#requestPluginClose()}
                >${t('Done')}</ui-button>`}
        </ui-dialog>`;
    }

    #requestPluginClose() {
        this.renderRoot?.getElementById?.('plugin-settings-dialog')?.requestClose?.('close');
    }

    #onPluginCancel(pluginId) {
        this.deps?.plugins?.discardDraft?.(pluginId);
        this.#setPluginError(pluginId, null, null);
        this._pluginRefused = false;
        this.#requestPluginClose();
    }

    #openPluginPage(pluginId, endpointId) {
        const base = this.deps?.plugins?.pageUrl?.(pluginId, endpointId);
        if (!base) return;
        this._pluginOpenFailed = false;
        let opened = null;
        try {
            opened = this.ownerDocument?.defaultView?.open?.(base, '_blank', 'noopener') ?? null;
        } catch {
            opened = null;
        }
        if (!opened) this._pluginOpenFailed = true;
    }

    async #onPluginEnabled(id, event) {
        const control = event?.target ?? null;
        const next = event?.detail?.checked;
        if (typeof next !== 'boolean') return;
        this._pluginRefused = false;
        if (control) control.pending = true;
        let ok = false;
        try {
            ok = (await this.deps?.plugins?.setEnabled(id, next)) === true;
        } catch {
            ok = false;
        } finally {
            if (control) control.pending = false;
        }
        this._pluginRefused = !ok;
        const stored = this.deps?.plugins?.plugin?.(id)?.autoLoad;
        if (control) control.checked = typeof stored === 'boolean' ? stored : (ok ? next : !next);
    }

    #visualizer() {
        return this.#pluginForm(VISUALIZER_PLUGIN_ID, 'Visualizer');
    }

    #pluginForm(pluginId, title, { inDialog = false } = {}) {
        const t = this.#i18n.t;
        const store = this.deps?.plugins;
        const manifest = store?.plugin?.(pluginId) ?? null;
        const values = store?.settingsFor?.(pluginId) ?? null;

        if (!manifest) {
            return html`<ui-empty-state
                id="plugin-absent"
                heading=${t('This plugin is not installed')}
                body=${t('It is installed on the machine, not in this skin. Check the Plugins page.')}
            ></ui-empty-state>`;
        }

        const fields = settingFields(manifest, values);
        const canManage = store?.canManage !== false;
        const name = manifest.name ?? pluginId;

        const draft = store?.draftFor?.(pluginId) ?? {};
        const dirty = Object.keys(draft).length;

        return html`<div class="plugin-editor" data-plugin-form=${pluginId}>
            <section class="group" id="plugin-state">
                ${title ? html`<h3
                    class="ui-heading"
                >${t(title)}</h3>` : nothing}
                ${this.#pluginManageNote('plugin-manage-elsewhere')}
                <div class="form-row plugin-row" data-control=${canManage ? 'switch' : 'value'}>
                    <div class="sw-label">
                        <span class="ui-heading">${t('Enable')} ${name}</span>
                        ${manifest.description
                            ? html`<span class="ui-caption plugin-help"
                                >${manifest.description}</span>`
                            : nothing}
                    </div>
                    ${canManage
                        ? html`<ui-switch
                            id="plugin-enabled"
                            aria-label=${`${t('Enable')} ${name}`}
                            ?checked=${manifest.autoLoad === true}
                            @change=${(event) => this.#onPluginEnabled(pluginId, event)}
                        ></ui-switch>`
                        : this.#readOnlyValue('plugin-enabled', t(manifest.autoLoad === true ? 'On' : 'Off'))}
                </div>

                ${this._pluginRefused && !dirty
                    ? this.#refusal('plugin-enable-refusal', 'That change was not saved.',
                        this.#pluginRefusalWords())
                    : nothing}
            </section>

            ${fields.length === 0
                ? html`<p id="plugin-no-settings" class="ui-caption prose"
                    >${t('This plugin has no settings.')}</p>`
                : html`<section class="group" id="plugin-settings">
                    ${inDialog ? nothing : html`<h3 class="ui-heading">${t('Settings')}</h3>`}
                    ${fields.map((field) => this.#pluginField(pluginId, field, draft, canManage))}
                    ${canManage && !inDialog ? html`<div class="sw-row plugin-save-row">
                        <span class="ui-caption">${dirty
                            ? `${dirty} ${t(dirty === 1 ? 'change not saved' : 'changes not saved')}`
                            : t('Saving reloads the plugin.')}</span>
                        <ui-button
                            id="plugin-save"
                            variant="primary"
                            ?disabled=${dirty === 0 || this.#pluginErrorCount(pluginId) > 0 || this._pluginSaving}
                            @click=${() => this.#onPluginSave(pluginId)}
                        >${t('Save')}</ui-button>
                    </div>` : nothing}

                    ${this._pluginRefused
                        ? this.#refusal('plugin-refusal', 'Those settings were not saved.',
                            this.#pluginRefusalWords())
                        : nothing}
                </section>`}
        </div>`;
    }

    #pluginRefusalWords() {
        const failure = this.deps?.plugins?.get?.()?.writeError ?? null;
        if (!failure || failure.ok !== false) return null;
        const status = Number.isFinite(failure.status) ? failure.status : null;
        const t = this.#i18n.t;
        return status === null
            ? t('Decaid Lab did not answer.')
            : t('Decaid Lab answered {status}.', { status });
    }

    #skinManageNote(id, canManage) {
        const t = this.#i18n.t;
        const store = this.deps?.skins;
        const manage = typeof store?.manage === 'function' ? store.manage() : null;
        const note = manage === MANAGE.ALLOWED ? null : SKIN_MANAGE_NOTE[manage] ?? null;
        if (!note) {
            return canManage
                ? nothing
                : html`<p id=${`${id}-manage-elsewhere`} class="ui-caption prose"
                    >${t('Manage skins and plugins in Decaid Lab. This skin cannot change them.')}</p>`;
        }
        return html`<p id=${`${id}-refused`} class="ui-caption prose" data-reason=${manage}
            >${t(note)}</p>
            ${manage === MANAGE_REASON.NO_TOKEN
                ? html`<p id=${`${id}-refused-token`} class="ui-caption prose" data-token-hint
                    >${t(PLUGIN_TOKEN_HINT)}</p>`
                : nothing}`;
    }

    #pluginManageNote(id) {
        const store = this.deps?.plugins;
        if (!store || store.canManage) return nothing;
        const state = store.get?.() ?? null;
        const manage = state?.manage;
        const reason = manage === MANAGE.REFUSED ? state?.manageReason ?? null : null;
        const note = PLUGIN_TOKEN_NOTE[reason]
            ?? PLUGIN_MANAGE_NOTE[manage] ?? PLUGIN_MANAGE_NOTE[MANAGE.UNKNOWN];
        return html`<p id=${id} class="ui-caption prose" data-manage=${manage ?? nothing}
                data-reason=${reason ?? nothing}
            >${this.#i18n.t(note)}</p>
            ${reason === MANAGE_REASON.NO_TOKEN
                ? html`<p id=${`${id}-token`} class="ui-caption prose" data-token-hint
                    >${this.#i18n.t(PLUGIN_TOKEN_HINT)}</p>`
                : nothing}`;
    }

    #readOnlyValue(id, text) {
        return html`<span class="read-only" id=${id ?? nothing} data-read-only>
            <span class="ui-body ui-numeric">${text}</span>
            <span class="ui-caption">${this.#i18n.t('Read only')}</span>
        </span>`;
    }

    #pluginValueText(field, shown) {
        const t = this.#i18n.t;
        if (field.secure) return t(field.isSet === true ? 'Hidden' : 'Not set');
        if (field.type === 'boolean') return t(shown === true ? 'On' : 'Off');
        if (shown === undefined || shown === null || shown === '') return t('Not set');
        return field.type === 'number' && field.unit ? `${shown} ${unitLabel(field.unit)}` : String(shown);
    }

    #pluginLimits(field) {
        const t = this.#i18n.t;
        const unit = field.unit ? ` ${unitLabel(field.unit)}` : '';
        if (field.min !== null && field.max !== null) {
            return {
                caption: t('From {min} to {max}.', { min: field.min, max: `${field.max}${unit}` }),
                error: t('Enter a value from {min} to {max}.', { min: field.min, max: `${field.max}${unit}` }),
            };
        }
        if (field.min !== null) {
            return {
                caption: t('{min} or more.', { min: `${field.min}${unit}` }),
                error: t('Enter {min} or more.', { min: `${field.min}${unit}` }),
            };
        }
        if (field.max !== null) {
            return {
                caption: t('{max} or less.', { max: `${field.max}${unit}` }),
                error: t('Enter {max} or less.', { max: `${field.max}${unit}` }),
            };
        }
        return null;
    }

    #pluginField(pluginId, field, draft, canManage = true) {
        const t = this.#i18n.t;
        const staged = Object.hasOwn(draft, field.key);
        const held = staged ? draft[field.key] : field.value;
        const shown = held === undefined && !field.secure ? field.fallback : held;
        const copy = pluginFieldCopy(pluginId, field);
        const heading = copy.ownHeading ? copy.heading : t(copy.heading);
        const help = copy.caption ? t(copy.caption) : '';
        const isSwitch = field.type === 'boolean';
        const isNumber = field.type === 'number' && !field.secure;
        const limits = isNumber ? this.#pluginLimits(field) : null;
        const error = this._pluginFieldErrors?.[pluginId]?.[field.key] ?? null;

        if (!field.supported) {
            return html`<div class="form-row plugin-row" data-field=${field.key} data-control="value">
                <div class="sw-label">
                    <span class="ui-heading">${heading}</span>
                    ${help ? html`<span class="ui-caption plugin-help"
                        >${help}</span>` : nothing}
                </div>
                <span class="ui-caption plugin-unsupported"
                    >${t('This plugin setting has a kind this skin cannot edit')} (${field.type ?? '?'})</span>
            </div>`;
        }

        return html`<div
            class="form-row plugin-row"
            data-field=${field.key}
            data-control=${!canManage ? 'value' : isSwitch ? 'switch' : 'field'}
        >
            <div class="sw-label">
                <span class="ui-heading">${heading}</span>
                ${help ? html`<span class="ui-caption plugin-help"
                    >${help}</span>` : nothing}
                ${limits ? html`<span class="ui-caption plugin-limits"
                    >${limits.caption}</span>` : nothing}
                ${field.secure
                    ? html`<span class="ui-caption"
                        >${field.isSet === true
                            ? (canManage ? t('A value is stored. Type a new one to replace it.') : t('A value is stored.'))
                            : t('Nothing stored yet.')}</span
                    >`
                    : nothing}
            </div>
            ${!canManage
                ? this.#readOnlyValue(null, this.#pluginValueText(field, shown))
                : isSwitch
                ? html`<ui-switch
                    aria-label=${heading}
                    ?checked=${shown === true}
                    @change=${(event) => this.#onPluginField(pluginId, field.key, event.detail?.checked)}
                ></ui-switch>`

                : html`<ui-text-field
                    label=${heading}
                    hide-label
                    ?invalid=${error !== null}
                    placeholder=${field.secure || String(shown ?? '') !== '' ? '' : t('Not set')}
                    type=${field.secure ? 'password' : isNumber ? 'number' : 'text'}
                    inputmode=${isNumber ? 'decimal' : nothing}
                    .value=${shown === undefined || shown === null ? '' : String(shown)}
                    @input=${() => { this.#pluginTyped += 1; }}
                    @change=${(event) => this.#onPluginText(pluginId, field, limits, event.target?.value,
                        event.target?.validity?.badInput === true)}
                >${isNumber && field.unit
                    ? html`<span slot="trail" class="ui-caption plugin-unit">${field.unit}</span>`
                    : nothing}</ui-text-field>`}
            ${error !== null
                ? html`<p class="ui-caption plugin-field-error" data-error=${field.key} role="status"
                    >${error}</p>`
                : nothing}
        </div>`;
    }

    #onPluginText(pluginId, field, limits, raw, badInput = false) {
        if (raw === undefined) return;
        if (field.type !== 'number' || field.secure) {
            this.#onPluginField(pluginId, field.key, raw);
            return;
        }
        const t = this.#i18n.t;
        if (badInput) {
            this.#setPluginError(pluginId, field.key, t('Enter a number.'));
            return;
        }
        const text = typeof raw === 'string' ? raw.trim() : raw;
        const value = numberOrNull(text);
        if (value === null && text !== '' && text !== null) {
            this.#setPluginError(pluginId, field.key, t('Enter a number.'));
            return;
        }
        const below = value !== null && field.min !== null && value < field.min;
        const above = value !== null && field.max !== null && value > field.max;
        if (below || above) {
            this.#setPluginError(pluginId, field.key, limits?.error ?? t('Enter a number.'));
            return;
        }
        this.#setPluginError(pluginId, field.key, null);
        this.#onPluginField(pluginId, field.key, value);
    }

    #setPluginError(pluginId, key, message) {
        if (key !== null && message !== null) this.deps?.plugins?.unstageSetting?.(pluginId, key);
        const all = { ...(this._pluginFieldErrors ?? {}) };
        const own = key === null ? {} : { ...(all[pluginId] ?? {}) };
        if (key !== null) {
            if (message === null) delete own[key];
            else own[key] = message;
        }
        if (Object.keys(own).length > 0) all[pluginId] = own;
        else delete all[pluginId];
        this._pluginFieldErrors = all;
    }

    #pluginErrorCount(pluginId) {
        return Object.keys(this._pluginFieldErrors?.[pluginId] ?? {}).length;
    }

    #onPluginField(pluginId, key, value) {
        if (value === undefined) return;
        this.deps?.plugins?.stageSetting?.(pluginId, key, value);
    }

    async #onPluginSave(pluginId, { close = false } = {}) {
        const store = this.deps?.plugins;
        if (!store?.draftFor?.(pluginId) || this._pluginSaving) return;

        this._pluginRefused = false;
        this._pluginSaving = true;
        const typed = this.#pluginTyped;
        let ok = false;
        try {
            ok = await store.commitDraft(pluginId);
        } finally {
            this._pluginSaving = false;
        }
        this._pluginRefused = !ok;
        if (ok && close && typed === this.#pluginTyped && !store.draftFor(pluginId)
            && this._pluginSettingsFor === pluginId) {
            this.#requestPluginClose();
        }
    }

    #decentAccount() {
        const t = this.#i18n.t;
        const state = this.deps?.account?.get?.() ?? null;

        if (!state || state.status === ACCOUNT_STATUS.UNAVAILABLE) {
            return html`<ui-empty-state
                id="account-unavailable"
                heading=${t('The account status is not available')}
                body=${t('Decaid Lab has not answered. The status arrives once it is reachable.')}
            ></ui-empty-state>`;
        }

        const linked = state.loggedIn === true;
        const known = state.loggedIn !== null;
        return html`<section class="group" id="account">
            <div class="fact-head">
                <h3 class="ui-heading">${t('Decent account')}</h3>
                <ui-status-chip id="account-state"
                >${!known
                    ? t('Not known')
                    : t(linked ? 'Linked' : 'Not linked')}</ui-status-chip>
            </div>
            ${linked
                ? html`<p id="account-linked" class="ui-caption prose"
                    >${t('This machine is signed in to a Decent account. Messages to support are sent from it.')}</p>
                    ${this.#supportThread()}
                    ${this.#supportCompose()}`
                : html`<ui-empty-state
                    id="account-empty"
                    boxed
                    heading=${t(known ? 'No Decent account linked' : 'Whether an account is linked is not known yet')}
                >
                    <p class="ui-caption prose"
                        >${t('Messages to support are sent from your Decent account. Signing in happens in Decaid Lab, not in this skin:')}</p>
                    <ol class="steps">
                        ${[
                            'Leave this skin and open Account in Decaid Lab.',
                            'Sign in with your Decent email and password.',

                            'Come back here — this page will show the message box.',
                        ].map((step) => html`<li class="ui-body"
                            >${t(step)}</li
                        >`)}
                    </ol>

                    <p class="ui-caption prose"
                        >${t('No account? You can still reach a human at')}
                        <a
                            id="account-support-email"
                            class="ui-body doc-link"
                            href="mailto:help@decentespresso.com"
                            rel="noopener noreferrer"
                        >help@decentespresso.com</a>
                        ${t('or on the Decent Diaspora forum.')}</p>
                </ui-empty-state>`}
        </section>`;
    }

    #supportThread() {
        const t = this.#i18n.t;
        const store = this.deps?.support ?? null;

        if (!store) return nothing;
        const state = store?.get?.() ?? null;
        const messages = Array.isArray(state?.messages) ? state.messages : [];
        const loading = state?.status === SUPPORT_STATUS.LOADING;
        const unavailable = state?.status === SUPPORT_STATUS.UNAVAILABLE;

        return html`<section class="group" id="support-thread">
            <div class="fact-head">
                <h3 class="ui-heading">${t('Conversation')}</h3>
                <ui-button
                    id="support-refresh"
                    ?disabled=${loading}
                    @click=${() => { void this.deps?.support?.refresh?.(); }}
                >${t('Refresh')}</ui-button>
            </div>
            ${unavailable
                ? html`<p id="support-thread-error" class="ui-caption prose"
                    >${t(SUPPORT_REFUSAL_COPY[state.reason] ?? SUPPORT_REFUSAL_COPY[SUPPORT_REFUSAL.FAILED])}</p>`
                : nothing}
            ${loading && messages.length === 0
                ? html`<p id="support-thread-loading" class="ui-caption prose"
                    >${t('Loading messages…')}</p>`
                : nothing}
            ${!unavailable && !loading && messages.length === 0
                ? html`<p id="support-thread-empty" class="ui-caption prose"
                    >${t('No messages yet. Send one below to start.')}</p>`
                : nothing}
            ${messages.length
                ? html`<ol id="support-messages" class="thread">
                    ${messages.map((message) => this.#supportMessage(message))}
                </ol>`
                : nothing}
        </section>`;
    }

    #supportMessage(message) {
        const t = this.#i18n.t;

        const language = this.deps?.settings?.storedValue?.('language') ?? this.#i18n.language;
        const when = message.at === null ? null : shortDateTime(message.at * MS_PER_SECOND, language);
        return html`<li class="message" data-from=${message.from === null ? 'you' : 'decent'}>
            <span class="message-head">
                <span class="ui-heading">${message.from ?? t('You')}</span>
                ${message.auto
                    ? html`<ui-badge
                        >${t('Automatic')}</ui-badge
                    >`
                    : nothing}
                ${when === null
                    ? nothing
                    : html`<span class="ui-caption ui-numeric"
                        >${when}</span
                    >`}
            </span>
            ${message.subject === null
                ? nothing
                : html`<span class="ui-caption"
                    >${message.subject}</span
                >`}
            ${message.body === null
                ? nothing
                : html`<p class="ui-body message-body"
                    >${message.body}</p
                >`}
        </li>`;
    }

    #supportCompose() {
        const t = this.#i18n.t;
        const store = this.deps?.support ?? null;
        /* AS THE THREAD ABOVE: no store is no surface, not a disabled one. A compose box
         * whose Send can never fire is three controls that exist to be refused. */
        if (!store) return nothing;
        const state = store?.get?.() ?? null;
        const draft = this._support ?? EMPTY_SUPPORT_DRAFT;
        const send = state?.send ?? null;
        const sending = send?.status === SEND_STATUS.SENDING;
        const sent = send?.status === SEND_STATUS.SENT;
        const refusal = send?.status === SEND_STATUS.REFUSED ? send.reason : null;
        const details = this.#supportDetails();

        if (store.hasToken === false) {
            return html`<section class="group" id="support-compose">
                <h3 class="ui-heading">${t('Send a message')}</h3>
                <p id="support-no-token" class="ui-caption prose"
                    >${t(SUPPORT_REFUSAL_COPY[SUPPORT_REFUSAL.NO_TOKEN])}</p>
            </section>`;
        }

        return html`<section class="group" id="support-compose">
            <h3 class="ui-heading">${t('Send a message')}</h3>
            <ui-text-field
                id="support-subject"
                label=${t('Subject')}
                placeholder=${t('What can we help you with?')}
                .value=${draft.subject}
                @change=${(event) => this.#onSupportField('subject', event.target?.value)}
                @input=${(event) => this.#onSupportField('subject', event.target?.value)}
            ></ui-text-field>
            <ui-notes-editor
                id="support-message"
                label=${t('Message')}
                placeholder=${t('Describe what is happening.')}
                .value=${draft.body}
                @notes-input=${(event) => this.#onSupportField('body', event.detail?.value)}
            ></ui-notes-editor>
            ${details === null
                ? nothing
                : html`<div class="form-row" data-control="switch">
                    <div class="sw-label">
                        <span class="ui-heading">${t('Attach machine details')}</span>

                        <span class="ui-caption">${t('Adds the model, firmware version, serial number and app version to the end of your message.')}</span>
                    </div>
                    <ui-switch
                        aria-label=${t('Attach machine details')}
                        ?checked=${draft.attachDetails}
                        @change=${(event) => this.#onSupportField('attachDetails', event.detail?.checked)}
                    ></ui-switch>
                </div>`}
            <ui-button
                id="support-send"
                variant="primary"
                ?disabled=${sending}
                @click=${this.#onSupportSend}
            >${t(sending ? 'Sending…' : 'Send message')}</ui-button>
            ${sent
                ? html`<p id="support-sent" class="ui-caption prose"
                    >${t('Message sent. Decent support will reply to the email address on your account.')}</p>`
                : nothing}
            ${refusal
                ? html`<p id="support-send-error" class="ui-caption prose"
                    >${t(SUPPORT_REFUSAL_COPY[refusal] ?? SUPPORT_REFUSAL_COPY[SUPPORT_REFUSAL.FAILED])}</p>`
                : nothing}
            ${this._supportIncomplete
                ? html`<p id="support-incomplete" class="ui-caption prose"
                    >${t('Fill in both the subject and the message before sending.')}</p>`
                : nothing}
        </section>`;
    }

    #supportDetails() {
        const info = this.deps?.machineInfo?.get?.()?.info ?? null;
        const app = this.deps?.appInfo?.get?.()?.info ?? null;
        const lines = [
            ['Model', info?.model],
            ['Firmware', info?.version],
            ['Serial', info?.serialNumber],

            ['App Version', app?.version],
        ].filter(([, value]) => typeof value === 'string' && value !== '');
        return lines.length === 0 ? null : lines;
    }

    #onSupportField(key, value) {
        if (value === undefined) return;
        const draft = this._support ?? EMPTY_SUPPORT_DRAFT;
        this._support = { ...draft, [key]: value };

        if (this._supportIncomplete) this._supportIncomplete = false;
        const status = this.deps?.support?.get?.()?.send?.status;
        if (status === SEND_STATUS.SENT || status === SEND_STATUS.REFUSED) {
            this.deps?.support?.clearSendState?.();
        }
    }

    #onSupportSend = async () => {
        const draft = this._support ?? EMPTY_SUPPORT_DRAFT;
        const subject = draft.subject.trim();
        const body = draft.body.trim();
        if (subject === '' || body === '') {
            this._supportIncomplete = true;
            return;
        }
        this._supportIncomplete = false;

        const details = draft.attachDetails ? this.#supportDetails() : null;
        const t = this.#i18n.t;
        const full = details === null
            ? body
            : [body, '', '---', t('Machine details'), ...details.map(([term, value]) => `${t(term)}: ${value}`)]
                .join('\n');

        const ok = await this.deps?.support?.send?.({ subject, body: full });
        if (ok) this._support = { ...EMPTY_SUPPORT_DRAFT, attachDetails: draft.attachDetails };
    };

    #feedback() {
        const t = this.#i18n.t;
        const state = this.deps?.feedback?.get?.() ?? null;
        const draft = this._feedback ?? { type: 'bug', description: '', includeLogs: true, includeSystemInfo: true };

        if (state?.status === FEEDBACK_STATUS.SENT) {
            const number = Number.isInteger(state.issueNumber) ? state.issueNumber : null;
            const url = typeof state.issueUrl === 'string' && state.issueUrl !== '' ? state.issueUrl : null;
            const warning = state.supportLink === 'failed' || state.warning
                ? (state.warning ?? '')
                : null;
            return html`<ui-empty-state
                id="feedback-sent"
                heading=${t('Feedback sent')}
                body=${number === null
                    ? t('Thank you. It was filed against the Decaid project.')
                    : t('Thank you. Filed as issue #{number} on the Decaid issue tracker.', { number })}
            >
                ${url === null
                    ? nothing
                    : html`<a
                        id="feedback-issue"
                        class="ui-body doc-link"
                        href=${url}
                        target="_blank"
                        rel="noopener noreferrer"
                    >${t('View the issue')}</a>`}
                ${warning === null
                    ? nothing
                    : html`<p id="feedback-support-warning" class="ui-caption prose" role="status"
                        >${t('The issue was filed, but it was not linked to Decent Support.')} <span
                            id="feedback-support-reason">${warning}</span></p>`}
                <ui-button slot="actions" @click=${this.#onFeedbackAgain}>${t('Send another')}</ui-button>
            </ui-empty-state>`;
        }

        const refusal = state?.status === FEEDBACK_STATUS.REFUSED ? state.reason : null;
        const sending = state?.status === FEEDBACK_STATUS.SENDING;

        return html`<section class="group" id="feedback">
                <h3 class="ui-heading">${t('Send feedback')}</h3>
            ${refusal === FEEDBACK_REFUSAL.NOT_CONFIGURED
                ? html`<p id="feedback-unconfigured" class="ui-caption prose"
                    >${t('Decaid Lab has no GitHub token for feedback. Add one in Decaid Lab under Advanced Settings, then submit again.')}</p>`
                : nothing}
            ${refusal === FEEDBACK_REFUSAL.ACCOUNT_REQUIRED
                ? html`<p id="feedback-account" class="ui-caption prose"
                    >${t('Sending feedback needs a Decent account. Sign in to your Decent account in Decaid Lab, then submit again.')}${state.message
                        ? html` <span id="feedback-account-reason">${state.message}</span>`
                        : nothing}</p>`
                : nothing}
            <div class="sw-stack">
                <span class="ui-heading">${t('What is this about?')}</span>
                <ui-bank
                    id="feedback-type"
                    label=${t('Feedback type')}
                    .items=${FEEDBACK_TYPES.map((entry) => ({ value: entry.value, label: t(entry.label) }))}
                    .value=${draft.type}
                    @change=${(event) => this.#onFeedbackField('type', event.detail?.value)}
                ></ui-bank>

                <span id="feedback-type-hint" class="ui-caption"
                    >${t(FEEDBACK_TYPES.find((entry) => entry.value === draft.type)?.hint ?? '')}</span>
            </div>
            <div class="sw-stack">
                <span class="ui-heading">${t('Description')}</span>
                <ui-notes-editor
                    id="feedback-description"
                    label=${t('Description')}
                    placeholder=${t('What happened, and what did you expect?')}
                    .value=${draft.description}
                    @notes-input=${(event) => this.#onFeedbackField('description', event.detail?.value)}
                ></ui-notes-editor>
                ${refusal === FEEDBACK_REFUSAL.EMPTY_DESCRIPTION
                    ? html`<span id="feedback-empty" class="ui-caption"
                        >${t('Write something first.')}</span
                    >`
                    : nothing}
            </div>
            <div class="form-row" data-control="switch">
                <div class="sw-label">
                    <span class="ui-heading">${t('Attach logs')}</span>
                    <span class="ui-caption">${t('Sends the app’s recent log with the report.')}</span>
                </div>
                <ui-switch
                    aria-label=${t('Attach logs')}
                    ?checked=${draft.includeLogs}
                    @change=${(event) => this.#onFeedbackField('includeLogs', event.detail?.checked)}
                ></ui-switch>
            </div>
            <div class="form-row" data-control="switch">
                <div class="sw-label">

                    <span class="ui-heading">${t('Attach system information')}</span>

                    <span class="ui-caption">${t('Appends the app version, build and platform to the report.')}</span>
                </div>
                <ui-switch
                    aria-label=${t('Attach system information')}
                    ?checked=${draft.includeSystemInfo}
                    @change=${(event) => this.#onFeedbackField('includeSystemInfo', event.detail?.checked)}
                ></ui-switch>
            </div>

            <p class="ui-caption prose"
                >${t('Screenshots are not sent — Decaid Lab does not read them from this route.')}</p>

            <p id="feedback-destination" class="ui-caption prose"
                >${t('Feedback is filed as an issue on Decaid’s public issue tracker. Nobody replies here; for an answer, write to help@decentespresso.com.')}</p>
            ${refusal === FEEDBACK_REFUSAL.FAILED
                ? html`<span id="feedback-failed" class="ui-caption"
                    >${state.message ?? t('Sending failed.')}</span>`
                : nothing}

            <ui-button
                id="feedback-send"
                class="bindings-reset"
                variant="primary"
                ?disabled=${sending}
                @click=${this.#onFeedbackSend}
            >${t(sending ? 'Sending' : 'Submit')}</ui-button>
        </section>`;
    }

    #onFeedbackField(key, value) {
        if (value === undefined) return;
        const draft = this._feedback ?? { type: 'bug', description: '', includeLogs: true, includeSystemInfo: true };
        this._feedback = { ...draft, [key]: value };
    }

    #onFeedbackSend = () => {
        const draft = this._feedback ?? { type: 'bug', description: '', includeLogs: true, includeSystemInfo: true };
        void this.deps?.feedback?.submit(draft);
    };

    #onFeedbackAgain = () => {
        this._feedback = null;
        this.deps?.feedback?.reset();
    };

    #usbCharger() {
        const t = this.#i18n.t;
        const document_ = this.deps?.app?.document ?? null;
        const charging = document_?.chargingState ?? null;

        const setsCharge = rowsForLeaf(this.leafId)
            .some((row) => row.id === 'accessories-usb-charger-power' && rowShownOn(row, this.deps?.machineClass?.() ?? null));
        const savingBattery = setsCharge && document_?.chargingMode !== 'disabled';
        const nightOn = savingBattery && document_?.nightModeEnabled === true;

        return html`
            ${nightOn
                ? html`<section class="group" id="night-times">
                    <h3 class="ui-heading">${t('Night mode times')}</h3>
                    <div class="form-row" data-control="switch">
                        <span class="ui-heading">${t('Sleep')}</span>
                        <ui-button id="night-sleep" @click=${() => { this._nightEdit = 'sleep'; }}
                            >${this.#timeLabel(document_?.nightModeSleepTime)}</ui-button>
                    </div>
                    <div class="form-row" data-control="switch">
                        <span class="ui-heading">${t('Morning')}</span>
                        <ui-button id="night-morning" @click=${() => { this._nightEdit = 'morning'; }}
                            >${this.#timeLabel(document_?.nightModeMorningTime)}</ui-button>
                    </div>
                </section>`
                : nothing}

            ${charging
                ? html`<section class="group" id="charging-state">
                    <h3 class="ui-heading">${t('Charging status')}</h3>
                    <dl class="facts">
                        <div class="fact" data-term="battery">
                            <dt class="ui-body">${t('Battery')}</dt>
                            <dd class="ui-body ui-numeric">${Number.isFinite(charging.batteryPercent)
                                ? `${charging.batteryPercent}%`
                                : MACHINE_INFO_DASH}${charging.isEmergency ? ` · ${t('emergency')}` : ''}</dd>
                        </div>
                        ${!setsCharge ? nothing : html`<div class="fact" data-term="phase">
                            <dt class="ui-body">${t('Phase')}</dt>
                            <dd class="ui-body">${t(CHARGING_PHASES[charging.currentPhase]
                                ?? charging.currentPhase ?? MACHINE_INFO_DASH)}</dd>
                        </div>
                        <div class="fact" data-term="output">
                            <dt class="ui-body">${t('Charger output')}</dt>
                            <dd class="ui-body">${t(charging.usbChargerOn ? 'On' : 'Off')}</dd>
                        </div>`}
                    </dl>
                </section>`
                : nothing}

            ${!setsCharge
                ? html`<p id="charge-limit" class="ui-caption prose">${t(CHARGE_LIMIT)}</p>`
                : nothing}

            ${this._nightEdit ? this.#nightDialog() : nothing}
        `;
    }

    #nightDialog() {
        const t = this.#i18n.t;
        const which = this._nightEdit;
        const document_ = this.deps?.app?.document ?? null;
        const minutes = which === 'sleep' ? document_?.nightModeSleepTime : document_?.nightModeMorningTime;

        return html`<ui-dialog
            id="night-dialog"
            heading=${t(which === 'sleep' ? 'Sleep time' : 'Morning time')}
            .open=${true}
            @open-change=${(event) => { if (event?.detail?.open === false) this._nightEdit = null; }}
        >
            <ui-time-picker
                slot="body"
                id="night-picker"
                label=${t(which === 'sleep' ? 'Sleep time' : 'Morning time')}
                value=${minutesToTime(minutes)}
                clock-format=${this.#clockFormat}
                auto-advance
                @change=${this.#onNightTime}
            ></ui-time-picker>

            ${this._nightRefused
                ? this.#refusal('night-refusal', 'That time was not saved. The machine may be busy, or not connected.')
                : nothing}
            <ui-button slot="actions" variant="primary" @click=${() => { this._nightEdit = null; }}
                >${t('Done')}</ui-button>
        </ui-dialog>`;
    }

    #onNightTime = async (event) => {
        const value = event?.detail?.value;
        const minutes = timeToMinutes(value);
        if (minutes === null || !this._nightEdit) return;
        const field = this._nightEdit === 'sleep' ? 'nightModeSleepTime' : 'nightModeMorningTime';
        this._nightRefused = false;

        let ok = false;
        try {
            ok = await this.deps?.app?.write?.({ [field]: minutes });
        } catch {
            ok = false;
        }
        this._nightRefused = !ok;
    };

    #deviceList(type) {
        const t = this.#i18n.t;
        const store = this.deps?.scaleConnect;
        const state = store?.get?.() ?? null;
        const known = (state?.known ?? []).filter((device) => device.type === type);
        const preferredId = type === DEVICE_TYPE.MACHINE
            ? (state?.preferred?.machine ?? null)
            : (state?.preferred?.scale ?? null);
        const heading = type === DEVICE_TYPE.MACHINE ? 'Machines' : 'Scales';

        const failed = state?.known === null && state?.error;
        if (state?.known === null && !failed) return nothing;

        const refusal = state?.writeError && DEVICE_REFUSAL[state.writeError.op]
            ? state.writeError
            : null;

        return html`
            <section class="group" id="devices">
                <h3 class="ui-heading">${t(heading)}</h3>
                ${failed
                    ? html`<p id="devices-error" class="ui-caption prose" role="status"
                        >${t('This machine could not be asked what it remembers.')}</p>`
                    : html`

                        <p class="ui-caption prose" id="devices-search-note"
                            >${t('Search looks for devices nearby. Nothing is connected automatically.')}</p>
                        ${known.length === 0
                            ? html`<ui-empty-state
                                id="devices-empty"
                                heading=${t('Nothing remembered yet')}
                                body=${t('Press Search to look for one. A device stays on this list once it has been connected.')}
                            ></ui-empty-state>`
                            : html`<div class="devices">

                                <div class="device-head" aria-hidden="true">
                                    <span></span>
                                    <span></span>
                                    <span class="ui-microcap">${t('Preferred')}</span>
                                    <span></span>
                                </div>
                                ${known.map((device) => this.#deviceRow(device, type, preferredId))}
                            </div>`}
                        ${refusal
                            ? html`<p id="devices-refusal" class="ui-caption prose" role="status"
                                >${t(DEVICE_REFUSAL[refusal.op])}${refusal.reason ? ` ${refusal.reason}` : ''}</p>`
                            : nothing}`}
            </section>`;
    }

    /** One device: what it is, what it is doing, and the three things you can do to it. */
    #deviceRow(device, type, preferredId) {
        const t = this.#i18n.t;
        const store = this.deps?.scaleConnect;
        const connected = device.state === DEVICE_STATE.CONNECTED;

        const word = device.available === false
            ? 'Unavailable'
            : (DEVICE_WORD[device.state] ?? 'Unknown');

        return html`<div class="device" data-device=${device.id} ?data-connected=${connected}>
            <span class="device-name">
                <span class="ui-heading">${device.name ?? device.id}</span>
                <span class="ui-caption">${device.id}</span>
            </span>

            <ui-status-chip class="device-state">${t(word)}</ui-status-chip>
            <ui-switch
                class="device-preferred"
                aria-label=${t('Preferred device')}
                ?checked=${device.id === preferredId}
                @change=${async (event) => {
                    const control = event?.currentTarget ?? null;
                    const on = event?.detail?.checked === true;
                    await store?.setPreferred(type, on ? device.id : null);
                    if (!control) return;
                    const preferred = store?.get?.()?.preferred ?? null;
                    const held = type === DEVICE_TYPE.MACHINE ? preferred?.machine : preferred?.scale;
                    control.checked = (held ?? null) === device.id;
                }}
            ></ui-switch>
            <span class="device-actions">
                ${connected
                    ? html`<ui-button
                        class="device-disconnect"
                        @click=${() => { void store?.disconnectDevice(device.id); }}
                    >${t('Disconnect')}</ui-button>`

                    : html`<ui-button
                        class="device-connect"
                        @click=${() => {
                            void (device.available === false
                                ? store?.reconnectDevice(device.id)
                                : store?.connectDevice(device.id));
                        }}
                    >${t('Reconnect')}</ui-button>`}
                ${connected
                    ? nothing
                    : html`<ui-button
                        class="device-forget"
                        variant="danger"
                        @click=${() => { void store?.forgetDevice(device.id); }}
                    >${t('Forget')}</ui-button>`}
            </span>
        </div>`;
    }

    #foundList(type) {
        const t = this.#i18n.t;
        const store = this.deps?.scaleConnect;
        const state = store?.get?.() ?? null;
        const scanning = state?.status === SCAN_STATUS.SCANNING;
        if (state?.devices === null && !scanning) return nothing;
        const remembered = new Set((state?.known ?? []).map((device) => device.id));
        const found = (state?.devices ?? [])
            .filter((device) => device.type === type && !remembered.has(device.id));

        return html`
            <section class="group" id="found">
                <h3 class="ui-heading">${t('Found by searching')}</h3>
                ${scanning
                    ? html`<p id="found-scanning" class="ui-caption prose"
                        >${t('Searching…')}</p>`
                    : found.length === 0
                        ? html`<p id="found-empty" class="ui-caption prose"
                            >${t('Nothing new. Switch the device on and put it near the machine, then search again.')}</p>`
                        : html`<div class="devices">
                            ${found.map((device) => html`<div class="device" data-found=${device.id}>
                                <span class="device-name">
                                    <span class="ui-heading">${device.name ?? device.id}</span>
                                    <span class="ui-caption">${device.id}</span>
                                </span>
                                <span></span>
                                <span></span>
                                <span class="device-actions">
                                    <ui-button
                                        class="device-connect"
                                        variant="primary"
                                        @click=${() => { void store?.connectDevice(device.id); }}
                                    >${t('Connect')}</ui-button>
                                </span>
                            </div>`)}
                        </div>`}
            </section>`;
    }

    #machineConnection() {
        return html`
            ${this.#deviceList(DEVICE_TYPE.MACHINE)}
            ${this.#foundList(DEVICE_TYPE.MACHINE)}
        `;
    }

    #scaleConnection() {
        const t = this.#i18n.t;
        const store = this.deps?.scaleConnect;
        const state = store?.get?.() ?? null;

        return html`
            ${this.#deviceList(DEVICE_TYPE.SCALE)}
            ${this.#foundList(DEVICE_TYPE.SCALE)}

            <section class="group" id="wifi">
                <h3 class="ui-heading">${t('WiFi scales')}</h3>
                <p class="ui-caption prose">${t('A WiFi scale is reached by address rather than found by scanning.')}</p>

                ${state?.endpoints === null && state?.error
                    ? html`<p id="wifi-error" class="ui-caption prose" role="status"
                        >${t('This machine could not be asked which addresses it holds.')}</p>`
                    : nothing}
                ${(state?.endpoints ?? []).map((host) => html`<ui-list-row class="endpoint" data-host=${host}>
                    <span class="ui-heading">${host}</span>
                    <ui-button
                        slot="favourite"
                        variant="ghost"
                        @click=${() => { void store?.removeEndpoint(host); }}
                    >${t('Remove')}</ui-button>
                </ui-list-row>`)}
                <div class="sw-row">
                    <ui-text-field
                        id="wifi-host"
                        label=${t('Scale address')}
                        hide-label
                        placeholder="192.168.1.50"
                        .value=${this._wifiHost ?? ''}
                        @change=${(event) => { this._wifiHost = event.target?.value ?? ''; }}
                        @input=${(event) => { this._wifiHost = event.target?.value ?? ''; }}
                    ></ui-text-field>
                    <ui-button
                        id="wifi-add"
                        variant="primary"
                        ?disabled=${!(this._wifiHost ?? '').trim()}
                        @click=${this.#onWifiAdd}
                    >${t('Add')}</ui-button>
                </div>

                ${state?.writeError?.op === 'endpoint'
                    ? html`<span id="wifi-refusal" class="ui-caption" role="status"
                        >${t('That address was refused.')}${state.writeError.reason
                            ? ` ${state.writeError.reason}`
                            : ''}</span
                    >`
                    : nothing}
            </section>
        `;
    }

    #onWifiAdd = async () => {
        const host = (this._wifiHost ?? '').trim();
        if (!host) return;
        const ok = await this.deps?.scaleConnect?.addEndpoint(host);
        if (ok) this._wifiHost = '';
    };

    #keyboard() {
        const t = this.#i18n.t;
        const stored = this.deps?.settings?.value?.('keyboardBindings') ?? null;
        const byAction = bindingsByAction(stored);
        const capturing = this._captureAction;

        return html`<section class="group" id="bindings">
            <h3 class="ui-heading">${t('Keyboard shortcuts')}</h3>

            <p class="ui-caption prose"
                >${t('Tap Rebind, then press a key on a connected USB or Bluetooth keyboard. These keys work on the Live screen, and only on a machine with no group-head controller.')}</p>

            <div class="bindings">
                ${BINDABLE_ACTIONS.map((action) => html`<div class="binding" data-action=${action.id}>
                    <span class="ui-heading">${t(action.label)}</span>
                    ${byAction[action.id]
                        ? html`<ui-keycap>${keyLabel(byAction[action.id])}</ui-keycap>`
                        : html`<span class="ui-caption"
                            >${t('Not bound')}</span
                        >`}
                    <ui-button
                        class="rebind"
                        variant=${capturing === action.id ? 'primary' : 'default'}
                        @click=${() => this.#onRebindStart(action.id)}
                    >${t(capturing === action.id ? 'Press a key' : 'Rebind')}</ui-button>
                </div>`)}
            </div>

            ${this._bindingConflict
                ? html`<span id="binding-conflict" class="ui-caption"
                    >${t('That key already runs')} ${t(this._bindingConflict)}.</span>`
                : nothing}

            <ui-button
                id="bindings-reset"
                class="bindings-reset"
                @click=${this.#onBindingsReset}
            >${t('Reset to default')}</ui-button>
        </section>`;
    }

    #onRebindStart(actionId) {
        this.#stopCapture();
        if (this._captureAction === actionId) { this._captureAction = null; return; }
        this._captureAction = actionId;
        this._bindingConflict = null;
        const doc = this.ownerDocument ?? null;
        if (!doc) return;
        this.#captureOn = doc;
        doc.addEventListener('keydown', this.#onCaptureKey, true);
    }

    #captureOn = null;

    #stopCapture() {
        if (!this.#captureOn) return;
        this.#captureOn.removeEventListener('keydown', this.#onCaptureKey, true);
        this.#captureOn = null;
    }

    #onCaptureKey = (event) => {
        const actionId = this._captureAction;
        if (!actionId) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') { this.#stopCapture(); this._captureAction = null; return; }
        const key = normaliseKey(event.key);
        if (key === null) return;

        const stored = this.deps?.settings?.value?.('keyboardBindings') ?? null;
        const clash = conflictFor(key, actionId, stored);
        if (clash) { this._bindingConflict = clash.label; return; }

        this.#stopCapture();
        this._captureAction = null;
        this._bindingConflict = null;
        Promise.resolve(this.deps?.settings?.set?.('keyboardBindings', withBinding(stored, actionId, key)))
            .catch(() => {});
    };

    #bindSaverImages() {
        const controller = settingsImagesFor(this.deps?.settings, this.ownerDocument?.defaultView);
        if (controller === this.#saverImages && this.#stopSaverImages) return;
        this.#stopSaverImages?.();
        this.#saverImages = controller;
        this.#stopSaverImages = controller?.subscribe(() => { this._version += 1; }) ?? null;
    }

    #saverFileName(file, index = 0) {
        return file.name || this.#i18n.t('Image {n}', { n: index + 1 });
    }

    #screenSaver() {
        const t = this.#i18n.t;
        const settings = this.deps?.settings;
        const state = this.#saverImages?.get() ?? { images: [], issues: [], active: 0, busy: false, checking: false, outcome: null };
        const inert = settings?.value?.('screensaverType') !== 'image';
        const pending = state.busy || state.checking;
        const full = state.active >= SCREENSAVER_IMAGE_LIMIT;
        const active = state.images.filter((image) => image.status === 'active');
        const inactive = state.images.filter((image) => image.status !== 'active');
        const failures = state.issues.filter((issue) => !issue.targetId);
        const visible = [...active, ...[...inactive, ...failures].slice(0, MAX_INLINE_SAVER_ISSUES)];
        const hasCustom = state.images.length > 0 || state.issues.length > 0;
        const visibleIds = new Set(visible.map((file) => file.id));
        for (const id of this.#saverTiles.keys()) if (!visibleIds.has(id)) this.#saverTiles.delete(id);

        return html`
            <section class="group" id="saver-images" ?data-inert=${inert} aria-busy=${pending ? 'true' : 'false'}>
                <div class="fact-head">
                    <h3 class="ui-heading">${t('Images')}</h3>
                    <div class="sw-row">
                        <ui-file-button id="saver-pick-files" multiple accept="image/*"
                            ?disabled=${inert || pending || full} @file-pick=${this.#onSaverPick}>${t('Add images')}</ui-file-button>
                        <ui-file-button id="saver-pick-folder" directory accept="image/*"
                            ?disabled=${inert || pending || full} @file-pick=${this.#onSaverPick}>${t('Add a folder')}</ui-file-button>
                        ${hasCustom || state.busy ? html`<ui-button id="saver-clear" variant="danger" ?disabled=${inert}
                            @click=${this.#onSaverClear}>${t('Use the built-in image')}</ui-button>` : nothing}
                    </div>
                </div>
                ${hasCustom ? html`<p id="saver-count" class="ui-caption prose"
                    >${t('{n} of {limit} active images', { n: state.active, limit: SCREENSAVER_IMAGE_LIMIT })}</p>` : nothing}

                ${!inert && !state.active && !state.checking ? html`<p id="saver-default-note" class="ui-caption prose"
                    >${t('Using the built-in image. Add images to use your own.')}</p>` : nothing}
                <p class="ui-caption prose" id="saver-limits">${t('App limits: 4 MiB per file and 4096 pixels on the longest edge.')}</p>
                <p class="ui-caption prose">${t('A folder is read when you pick it. Existing images are kept; use Replace to change one.')}</p>
                ${full ? html`<p id="saver-capacity" class="ui-caption prose"
                    >${t('All 12 active image slots are in use. Replace or remove an image before adding more.')}</p>` : nothing}
                ${this.#saverOutcome(state)}
                <div class="thumbs">
                    ${!active.length ? html`<div class="saver-tile saver-built-in"><div class="saver-picture"
                        ><img class="thumb" src=${SCREENSAVER_DEFAULT_IMAGE} alt=""></div
                        ><p class="saver-name ui-caption">${t('Built-in image')}</p></div>` : nothing}
                    ${visible.map((file) => this.#saverTile(file, state, inert || pending))}
                </div>
            </section>
        `;
    }

    #saverTile(file, state, disabled) {
        const t = this.#i18n.t;
        const index = state.images.findIndex((image) => image.id === file.id);
        const fullName = this.#saverFileName(file, Math.max(0, index));
        const name = fullName.split(/[\\/]/).at(-1) || fullName;
        const issue = state.issues.find((entry) => entry.targetId === file.id);
        const warning = issue?.status ?? (file.status === 'active' ? null : file.status);
        let tile = this.#saverTiles.get(file.id);
        if (!tile) { tile = this.ownerDocument.createElement('div'); tile.className = 'saver-tile'; this.#saverTiles.set(file.id, tile); }
        tile.dataset.saverId = String(file.id);
        tile.dataset.saverStatus = file.status;
        renderTemplate(html`
            <div class="saver-picture">
                ${file.url && file.status === 'active' ? html`<img class="thumb" data-thumb=${index} src=${file.url} alt="">` : nothing}
                ${warning ? html`<div class="saver-warning" data-status=${warning}>
                    <strong>${t(SAVER_TILE_REASON[warning] ?? SAVER_TILE_REASON.unreadable)}</strong>
                    <span>${t(file.status === 'active' ? 'Current image kept' : warning === 'checking' ? 'Please wait' : 'Not active')}</span>
                </div>` : nothing}
            </div>
            <p class="saver-name ui-caption" title=${fullName}>${name}</p>
            <div class="saver-actions">
                <ui-file-button class="saver-replace" accept="image/*" ?disabled=${disabled || (file.status !== 'active' && state.active >= SCREENSAVER_IMAGE_LIMIT)}
                    label=${t('Replace {name}', { name: fullName })}
                    @file-pick=${(event) => { void this.#saverImages?.replace(file.id, event.detail?.files); }}>${t('Replace')}</ui-file-button>
                <ui-button class="saver-remove" ?disabled=${disabled} label=${t('Remove {name}', { name: fullName })}
                    @click=${() => { void this.#saverImages?.remove(file.id); }}>${t('Remove')}</ui-button>
            </div>
        `, tile);
        return tile;
    }

    #onSaverPick = (event) => { void this.#saverImages?.add(event.detail?.files); };
    #onSaverClear = () => { void this.#saverImages?.clear(); };

    #saverOutcome(state) {
        const t = this.#i18n.t;
        const outcome = state.outcome;
        const files = outcome?.files ?? [];
        const added = files.filter((file) => file.status === 'added').length;
        const replaced = files.filter((file) => file.status === 'replaced').length;
        const skipped = files.filter((file) => !['added', 'replaced'].includes(file.status)).length;
        const details = [
            ...state.images.filter((image) => !['active', 'checking'].includes(image.status)).map((image, index) => ({ ...image, name: this.#saverFileName(image, state.images.indexOf(image)), removable: true })),
            ...state.issues.map((issue) => ({ ...issue, removable: true })),
            ...files.filter((file) => ['capacity', 'not-image', 'not-used', 'cancelled'].includes(file.status)),
        ];
        return html`
            ${state.busy || state.checking ? html`<p id="saver-progress" class="ui-caption prose" role="status"
                >${t(state.checking ? 'Checking stored images…' : outcome?.phase === 'reading'
                    ? 'Checking file {n} of {total}…' : outcome?.phase === 'saving' ? 'Saving image changes…' : 'Processing image changes…', { n: outcome?.reading, total: outcome?.total })}</p>` : nothing}
            ${outcome && !state.busy ? html`<p id="saver-outcome" class="ui-caption prose" role="status"
                >${outcome.failure ? t(SAVER_OPERATION_REASON[outcome.failure] ?? SAVER_OPERATION_REASON.storage)
                    : t('Last selection: {added} added, {replaced} replaced, {skipped} not added.', { added, replaced, skipped })}</p>` : nothing}
            ${details.length ? html`<details id="saver-details" class="saver-details">
                <summary>${t('Files needing attention ({n})', { n: details.length })}</summary>
                <ul class="saver-file-results">${details.map((file, index) => html`<li>
                    <span>${this.#saverFileName(file, index)}</span>
                    <span>${t(SAVER_FILE_REASON[file.status] ?? SAVER_FILE_REASON.unreadable)}</span>
                    ${file.removable ? html`<ui-button ?disabled=${state.busy || this.deps?.settings?.value?.('screensaverType') !== 'image'}
                        label=${t('Remove {name}', { name: this.#saverFileName(file, index) })}
                        @click=${() => { void this.#saverImages?.remove(file.id); }}>${t('Remove')}</ui-button>` : nothing}
                </li>`)}</ul>
            </details>` : nothing}
        `;
    }

    #defaults() {
        const t = this.#i18n.t;
        const client = this.deps?.de1Settings ?? null;
        const read = this.deps?.machineValue ?? (() => undefined);

        const machineClass = typeof this.deps?.machineClass === 'function'
            ? this.deps.machineClass()
            : null;

        const resets = RESET_FIELDS.map((row) => {
            const registryRow = SETTINGS_ROWS.find((entry) => entry.field === row.field);
            const candidate = registryRow ? leafFor(registryRow.leaf) : null;
            const reachable = candidate
                && leafShownOn(candidate, machineClass)
                && shownOnMachine(registryRow, machineClass);
            const leaf = reachable ? candidate : null;
            return { ...row, registryRow, leaf };
        });

        const pages = [...new Set(resets.map((row) => row.leaf).filter(Boolean).map(navName))];


        return html`
            <section class="group" id="defaults">
                <div class="fact-head">
                    <h3 class="ui-heading">${t('Restore default settings')}</h3>
                    <ui-button
                        id="defaults-start"
                        variant="danger"
                        ?disabled=${!client}
                        @click=${() => { this._confirm = 'defaults'; }}
                    >${t('Restore defaults')}</ui-button>
                </div>

                <p class="ui-caption prose"
                    >${t('Puts seven machine settings back to the values the machine ships with. Older app versions also set the flow calibration to 1. Newer versions do not change it. The load-cell calibration, your profiles and your shot history do not change.')}</p>

                <div class="resets" id="defaults-list">
                    <span class="ui-microcap resets-head">${t('Page')}</span>
                    <span class="ui-microcap resets-head">${t('Setting')}</span>
                    <span class="ui-microcap resets-head resets-num">${t('Now')}</span>
                    <span class="ui-microcap resets-head resets-num">${t('Default')}</span>
                    ${resets.map(({ registryRow, leaf, ...row }) => {
                        const now = read(row.field);
                        return html`<div class="reset" data-field=${row.field}>
                            <span class="ui-body">${leaf ? t(navName(leaf)) : MACHINE_INFO_DASH}</span>
                            <span class="ui-body">${t(registryRow?.heading ?? row.field)}</span>
                            <span class="ui-body ui-numeric resets-num">${
                                now === undefined || now === null ? MACHINE_INFO_DASH : String(now)
                            }</span>
                            <span class="ui-body ui-numeric resets-num">${String(row.value)}</span>
                        </div>`;
                    })}
                </div>

                ${this._defaultsFailed
                    ? html`<span id="defaults-refusal" class="ui-caption"
                        >${t('The machine refused. It may be busy, or not connected.')}</span
                    >`
                    : nothing}
            </section>
            <ui-confirm-dialog
                id="defaults-confirm"
                .open=${this._confirm === 'defaults'}
                question=${t('Restore these seven settings?')}
                detail=${defaultsDetail(t, pages)}
                confirm-label=${t('Restore defaults')}
                tone="destructive"
                @confirm=${this.#onDefaultsConfirm}
                @cancel=${() => { this._confirm = null; }}
                @open-change=${(event) => { if (event?.detail?.open === false) this._confirm = null; }}
            ></ui-confirm-dialog>
        `;
    }

    #onDefaultsConfirm = async () => {
        this._confirm = null;
        const client = this.deps?.de1Settings;
        if (!client) return;
        const result = await client.resetSettings();
        this._defaultsFailed = !result?.ok;
        if (!result?.ok) return;

        await this.deps?.reloadMachine?.();
        this._version += 1;
    };

    /** Back to the shipped map. Writing `null` clears the whole overrides object. */
    #onBindingsReset = () => {
        this.#stopCapture();
        this._captureAction = null;
        this._bindingConflict = null;
        Promise.resolve(this.deps?.settings?.set?.('keyboardBindings', null)).catch(() => {});
    };
}

export const WEEKDAYS = Object.freeze([
    Object.freeze({ iso: 1, label: 'Mo', name: 'Monday' }),
    Object.freeze({ iso: 2, label: 'Tu', name: 'Tuesday' }),
    Object.freeze({ iso: 3, label: 'We', name: 'Wednesday' }),
    Object.freeze({ iso: 4, label: 'Th', name: 'Thursday' }),
    Object.freeze({ iso: 5, label: 'Fr', name: 'Friday' }),
    Object.freeze({ iso: 6, label: 'Sa', name: 'Saturday' }),
    Object.freeze({ iso: 7, label: 'Su', name: 'Sunday' }),
]);

export function draftFrom(schedule) {
    if (!schedule) return { id: null, time: '07:00', days: [], keepAwakeFor: 0 };
    return {
        id: schedule.id,
        time: typeof schedule.time === 'string' ? schedule.time : '07:00',
        days: [...(schedule.daysOfWeek ?? [])].sort((a, b) => a - b),

        keepAwakeFor: Number.isFinite(schedule.keepAwakeFor) ? schedule.keepAwakeFor : 0,
    };
}

export function dayWords(days, t = (text) => text) {
    const list = [...(days ?? [])].sort((a, b) => a - b);
    if (list.length === 0) return t('Every day');
    if (list.length === 7) return t('Every day');
    return list
        .map((iso) => WEEKDAYS.find((day) => day.iso === iso))
        .filter(Boolean)
        .map((day) => t(day.label))
        .join(' ');
}

export function keepAwakeWords(minutes, t = (text) => text) {
    if (!Number.isFinite(minutes) || minutes < 1) return '';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours > 0 && rest > 0) return ` · ${hours} ${t('hr')} ${rest} ${t('min')}`;
    if (hours > 0) return ` · ${hours} ${t('hr')}`;
    return ` · ${rest} ${t('min')}`;
}

export const CHARGING_PHASES = Object.freeze({
    inactive: 'Inactive',
    normal: 'Normal',
    hovering: 'Hovering',
    chargingToMax: 'Charging to Max',
    sleeping: 'Sleeping',
});

export function minutesToTime(minutes) {
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1439) return '\u2014';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/** "HH:MM" -> minutes since midnight, or null. The inverse, and the only one. */
export function timeToMinutes(value) {
    if (typeof value !== 'string') return null;
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
}

export function numberOrNull(value) {
    const text = typeof value === 'string' ? value.trim() : value;
    if (text === '' || text === null || text === undefined) return null;
    const number = Number(text);
    return Number.isFinite(number) ? number : null;
}

customElements.define('settings-bespoke-leaf', SettingsBespokeLeaf);
