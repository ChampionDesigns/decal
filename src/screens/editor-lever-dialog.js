/**
 * <editor-lever-dialog>, the profile editor's LEVER dialog: an instance of <ui-dialog> holding the start pressure P0, the two feel legs and the three presets.
 */

import { html, nothing } from 'lit';

import { UiElement } from 'src/components/base.js';
import { typeRoles } from 'src/components/type-roles.js';
import { I18nController } from 'src/lib/i18n.js';
import { LEVER_PRESETS, MODE_TABLE, inferLeverPreset } from 'src/lib/profile-modes.js';
import { dialogRows, resolveRange } from 'src/screens/editor-dialog-parts.js';

/* THE PARTS — every one a library component, composed. */
import 'src/components/ui-dialog.js';
import 'src/components/ui-bank.js';
import 'src/components/ui-stepper.js';
import 'src/components/ui-button.js';
import 'src/components/ui-help.js';

/** The event the lever dialog reports its one outcome as. */
export const LEVER_CHANGE = 'lever-change';

/** The event a press on one of the three numbers leaves as, for the keypad. */
export const LEVER_FIELD_EDIT = 'lever-field-edit';

/** The preset names, in `LEVER_PRESETS` declaration order. */
export const LEVER_PRESET_NAMES = Object.freeze(Object.keys(LEVER_PRESETS));

export const LEVER_PRESET_LABEL = Object.freeze({
    CLASSIC: 'Classic',
    GENTLE: 'Gentle',
    FIRM: 'Firm',
});

/** The three numbers, with the step key each one writes and the range field that bounds it. */
export const LEVER_FIELDS = Object.freeze([
    Object.freeze({ id: 'p0', key: 'pressure', rangeField: 'stepTarget', label: 'Lever P0' }),
    Object.freeze({ id: 'spring', key: 'leverSpring', rangeField: 'stepLeverSpring', label: 'Spring' }),
    Object.freeze({ id: 'give', key: 'leverGive', rangeField: 'stepLeverGive', label: 'Give' }),
]);

export const LEVER_HELP_LABEL = 'Help: {field}';

export const LEVER_HELP = Object.freeze({
    p0: 'The highest pressure of the step. The machine reaches it only at the start, before water flows. '
        + 'Spring and Give then pull the pressure down from this value, so when water flows the pressure is '
        + 'always lower. A feel preset does not change this value.',
    spring: 'How fast the pressure drops as water goes through the coffee. The value is the drop '
        + 'in bar for each 10 mL that the machine delivers. A higher value gives a faster drop.',
    give: 'How much the pressure drops when the flow goes up. The value is the drop in bar for '
        + 'each 1 mL/s of flow. A higher value lets the flow change the pressure more.',
    preset: 'A preset sets Spring and Give together, and does not change the start pressure. Classic starts strong '
        + 'and then eases. Gentle has more give, so it is more forgiving of an uneven puck. Firm has less '
        + 'give, so the pressure follows the curve more closely.',
});

export class EditorLeverDialog extends UiElement {
    static properties = {
        open: { type: Boolean, reflect: true },

        /** The lever step. READ, never mutated. */
        step: { attribute: false },

        index: { type: Number },

        /** THE ONE RANGES DOOR, injected. */
        ranges: { attribute: false },

        level: { type: Number },
    };

    static styles = [typeRoles, dialogRows];

    #i18n = new I18nController(this);

    /** The local draft: P0 in pressure, and the two feel legs. */
    #draft = null;

    constructor() {
        super();
        this.open = false;
        this.step = null;
        this.index = 0;
        this.ranges = null;
        this.level = 2;
    }

    get dialog() { return this.renderRoot?.querySelector?.('#dialog') ?? null; }

    get draft() { return this.#draft ? { ...this.#draft } : null; }

    /** The feel the draft currently expresses — the port's own inference, not a flag. */
    get preset() {
        return inferLeverPreset({ ...(this.step ?? {}), ...(this.#draft ?? {}) });
    }

    /**
     * Open, seeding the draft from the step. A draft handed back from a keypad trip is
     * resumed rather than reseeded, so the values typed before the trip survive it.
     */
    show({ invoker = null, reason = 'api', draft = null } = {}) {
        if (draft) this.#draft = { ...draft };
        else this.#seed();
        this.requestUpdate();
        const dialog = this.dialog;
        if (dialog) dialog.show({ invoker, reason });
        else this.open = true;
    }

    hide(reason = 'api') {
        const dialog = this.dialog;
        if (dialog) dialog.hide(reason);
        else this.open = false;
    }

    requestClose(reason = 'api') {
        return this.dialog?.requestClose(reason) ?? false;
    }

    #seed() {
        const step = this.step ?? {};
        const pressure = Number(step.pressure);
        const spring = Number(step.leverSpring);
        const give = Number(step.leverGive);
        this.#draft = {
            pressure: Number.isFinite(pressure) ? pressure : MODE_TABLE.lever.seed,
            leverSpring: Number.isFinite(spring) ? spring : LEVER_PRESETS.CLASSIC.leverSpring,
            leverGive: Number.isFinite(give) ? give : LEVER_PRESETS.CLASSIC.leverGive,
        };
    }

    #help(id, field) {
        const t = this.#i18n.t;
        return html`<ui-help
            id=${`help-${id}`}
            label=${t(LEVER_HELP_LABEL, { field })}
        >${t(LEVER_HELP[id])}</ui-help>`;
    }

    #number(row, draft) {
        const t = this.#i18n.t;
        const { range, refusal } = resolveRange(this.ranges, row.rangeField, { pump: 'lever' });
        const label = t(row.label);
        return html`
            <div class="row" data-row=${row.id}>
                <div class="head">
                    <span class="ui-caption" id=${`${row.id}-label`}>${label}</span>
                    ${this.#help(row.id, label)}
                </div>
                <ui-stepper
                    id=${row.id}
                    editable
                    data-field=${row.key}
                    label=${label}
                    title=${refusal ? t('Unavailable') : nothing}
                    data-refusal=${refusal || nothing}
                    ?disabled=${Boolean(refusal)}
                    .value=${draft[row.key]}
                    .min=${range ? range.min : null}
                    .max=${range ? range.max : null}
                    .step=${range ? range.step : null}
                    unit=${range?.unit ?? nothing}
                    @change=${(event) => this.#onValue(event, row.key)}
                    @edit=${(event) => this.#onEdit(event, row)}
                ></ui-stepper>
            </div>
        `;
    }

    render() {
        const t = this.#i18n.t;
        const draft = this.#draft ?? { pressure: 0, leverSpring: 0, leverGive: 0 };
        const [p0, ...feel] = LEVER_FIELDS;

        return html`
            <ui-dialog
                id="dialog"
                heading=${t('Lever feel')}
                level=${this.level}
                .open=${this.open}
                @open-change=${this.#onOpenChange}
            >
                <div id="body" class="body" slot="body">
                    ${this.#number(p0, draft)}

                    <div class="row" data-row="preset">
                        <div class="head">
                            <span class="ui-caption">${t('Feel')}</span>
                            ${this.#help('preset', t('Feel'))}
                        </div>
                        <ui-bank
                            id="preset"
                            label=${t('Feel')}
                            .items=${LEVER_PRESET_NAMES.map((name) => ({
                                value: name,
                                label: t(LEVER_PRESET_LABEL[name]),
                            }))}
                            .value=${this.preset === 'CUSTOM' ? '' : this.preset}
                            @change=${this.#onPreset}
                        ></ui-bank>
                        <p class="note ui-caption"
                            >${t('A feel preset changes Spring and Give only. P0 stays as you set it.')}</p
                        >
                    </div>

                    ${feel.map((row) => this.#number(row, draft))}
                </div>

                <ui-button id="cancel" slot="actions" @click=${this.#onCancel}
                    >${t('Cancel')}</ui-button
                >
                <ui-button id="confirm" slot="actions" variant="primary" @click=${this.#onConfirm}
                    >${t('Done')}</ui-button
                >
            </ui-dialog>
        `;
    }

    #onOpenChange(event) {
        this.open = Boolean(event?.detail?.open ?? this.dialog?.open);
    }

    /** A PRESET PICK writes the two feel legs and leaves P0 as it is. */
    #onPreset(event) {
        const name = event?.detail?.value;
        const preset = LEVER_PRESETS[name];
        if (!preset || !this.#draft) return;
        this.#draft = { ...this.#draft, leverSpring: preset.leverSpring, leverGive: preset.leverGive };
        this.requestUpdate();
    }

    #onValue(event, key) {
        event.stopPropagation();
        const value = event?.detail?.value;
        if (!Number.isFinite(value) || !this.#draft) return;
        this.#draft = { ...this.#draft, [key]: value };
        this.requestUpdate();
    }

    /** A press on a number asks for the keypad. The overlay region owns the keypad. */
    #onEdit(event, row) {
        event.stopPropagation();
        if (!this.#draft) return;
        const stepper = event.currentTarget ?? null;
        const invoker = stepper?.renderRoot?.querySelector?.('#value') ?? stepper;
        this.dispatchEvent(new CustomEvent(LEVER_FIELD_EDIT, {
            detail: {
                index: this.index,
                key: row.key,
                rangeField: row.rangeField,
                label: row.label,
                value: this.#draft[row.key],
                draft: { ...this.#draft },
                invoker,
            },
            bubbles: true,
            composed: true,
        }));
    }

    #onCancel() { this.requestClose('cancel'); }

    #onConfirm() {
        const draft = this.#draft;
        if (draft) {
            this.dispatchEvent(new CustomEvent(LEVER_CHANGE, {
                detail: {
                    index: this.index,
                    pressure: draft.pressure,
                    leverSpring: draft.leverSpring,
                    leverGive: draft.leverGive,
                },
                bubbles: true,
                composed: true,
            }));
        }
        this.hide('confirm');
    }
}

customElements.define('editor-lever-dialog', EditorLeverDialog);
