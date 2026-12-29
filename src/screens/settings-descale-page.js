import { css, html, nothing } from 'lit';

import { UiElement } from 'src/components/base.js';
import { I18nController } from 'src/lib/i18n.js';
import { BUTTON, PROGRESS_FULL, TANK_BAR } from 'src/lib/descale.js';

import 'src/components/ui-button.js';
import 'src/components/ui-confirm-dialog.js';
import 'src/components/ui-progress-track.js';

const VARIANT = Object.freeze({ [BUTTON.MAIN]: 'primary', [BUTTON.DANGER]: 'danger', [BUTTON.LINK]: 'ghost' });

export class SettingsDescalePage extends UiElement {
    static properties = {
        store: { attribute: false },
        _version: { state: true },
        _ask: { state: true },
    };

    static styles = css`
        :host {
            display: grid;
            gap: var(--ui-space-4);
            align-content: start;
            min-inline-size: 0;
        }

        h3,
        p,
        ol,
        ul {
            margin: 0;
        }

        #descale,
        #descale-last {
            color: var(--ui-text);
            font-size: calc(var(--ui-text-lg) * 1.5);
            line-height: 1.4;
        }

        #descale-heading {
            font-size: calc(var(--ui-text-2xl) * 1.5);
            font-weight: var(--ui-weight-medium);
            line-height: 1.3;
        }

        #descale-flow {
            font-weight: var(--ui-weight-medium);
            font-variant-numeric: tabular-nums;
        }

        #descale-stage {
            color: var(--ui-muted);
            font-size: var(--ui-text-2xl);
        }

        #descale-last {
            color: var(--ui-muted);
        }

        ol,
        ul {
            display: grid;
            gap: var(--ui-space-1);
            padding-inline-start: 1.3em;
        }

        .lines {
            display: grid;
            gap: var(--ui-space-2);
            min-inline-size: 0;
        }

        li[data-mark="done"] {
            color: var(--ui-muted);
            list-style-type: "✓ ";
        }

        li[data-mark="done"]::marker {
            color: var(--ui-status-ok);
        }

        li[data-mark="now"] {
            font-weight: var(--ui-weight-medium);
        }

        #descale-tank {
            display: grid;
            gap: var(--ui-space-2);
            padding: var(--ui-space-3);
            border: var(--ui-hairline) solid var(--ui-line);
            border-radius: var(--ui-radius);
            background-color: var(--ui-surface);
        }

        #descale-tank-text {
            font-weight: var(--ui-weight-medium);
        }

        #descale-tank-bar {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto;
            align-items: center;
            column-gap: var(--ui-space-3);
            font-size: var(--ui-text-2xl);
            line-height: 1.2;
            font-variant-numeric: tabular-nums;
        }

        .scale {
            position: relative;
            overflow: clip;
        }

        .scale ui-progress-track {
            --_ui-progress-h: var(--ui-space-4);
        }

        #descale-tank[data-state="ready"] ui-progress-track {
            --_ui-progress-fill: var(--ui-status-ok);
        }

        .sweep {
            position: absolute;
            inset: 0;
            inline-size: 25%;
            background-color: var(--ui-steel);
            animation: sweep 1.6s linear infinite;
        }

        @keyframes sweep {
            from { transform: translateX(-100%); }
            to { transform: translateX(400%); }
        }

        @media (prefers-reduced-motion: reduce) {
            .sweep {
                inline-size: 100%;
                opacity: 0.4;
                animation: none;
            }
        }

        .mark {
            position: absolute;
            inset-block: 0;
            inset-inline-start: var(--_ui-descale-at);
            border-inline-start: 3px solid var(--ui-text);
        }

        #descale-tank-level {
            min-inline-size: 7ch;
            text-align: end;
        }

        #descale-tank-minimum {
            padding-inline-start: var(--_ui-descale-at);
            color: var(--ui-muted);
        }

        .buttons {
            display: flex;
            flex-wrap: wrap;
            gap: var(--ui-space-3);
        }

        #descale-ask {
            --_ui-confirm-inline: 820px;
            --_ui-confirm-detail: calc(var(--ui-text-lg) * 1.5);
            --_ui-confirm-question: calc(var(--ui-text-2xl) * 1.5);
            --_ui-confirm-press: calc(var(--ui-text-md) * 1.5);
        }

        [variant="ghost"] {
            margin-inline-start: auto;
        }

        [variant="ghost"] .press {
            text-decoration: underline;
        }

        .press {
            font-size: calc(var(--ui-text-md) * 1.5);
        }
    `;

    #i18n = new I18nController(this);
    #close = null;
    #unwatch = null;
    #opened = null;

    constructor() {
        super();
        this.store = null;
        this._version = 0;
        this._ask = null;
    }

    connectedCallback() {
        super.connectedCallback();
        this.#open();
    }

    disconnectedCallback() {
        super.disconnectedCallback?.();
        this.#shut();
    }

    willUpdate(changed) {
        super.willUpdate?.(changed);
        if (changed.has('store') && this.store !== this.#opened) this.#open();
        if (this._ask && !this.#button(this._ask.id)) this._ask = null;
    }

    updated(changed) {
        super.updated?.(changed);
        if (changed.has('_ask')) this.#opened?.asks(this._ask !== null);
    }

    #open() {
        this.#shut();
        if (!this.isConnected || !this.store) return;
        this.#opened = this.store;
        this.#unwatch = this.store.subscribe(() => { this._version += 1; });
        this.#close = this.store.open();
    }

    #shut() {
        this.#opened?.asks(false);
        this.#unwatch?.();
        this.#close?.();
        this.#unwatch = null;
        this.#close = null;
        this.#opened = null;
        this._ask = null;
    }

    #button(id) {
        return this.store?.screen().buttons.find((button) => button.id === id) ?? null;
    }

    #onPress(button) {
        if (button.ask) this._ask = button;
        else void this.store.press(button.command);
    }

    #onConfirm = () => {
        const asked = this._ask;
        this._ask = null;
        if (asked) void this.store.press(asked.command);
    };

    #line({ key, params }) {
        return html`<p class="line">${this.#i18n.t(key, params)}</p>`;
    }

    #flow({ text, note }) {
        const t = this.#i18n.t;
        return html`<p id="descale-flow">${t(text.key, text.params)}</p>
            ${note ? html`<p id="descale-flow-note">${t(note.key)}</p>` : nothing}`;
    }

    #tank({ text, state, level, fill, minimum, mark }) {
        const t = this.#i18n.t;
        const at = `--_ui-descale-at: ${mark * 100}%`;
        return html`<div id="descale-tank" data-state=${state ?? nothing}>
            <p id="descale-tank-text" aria-live="polite">${t(text.key)}</p>
            ${state === null ? nothing : html`<div id="descale-tank-bar">
                <div class="scale">
                    <ui-progress-track
                        .value=${fill}
                        .max=${1}
                        label=${t('Water level')}
                        value-text=${level}
                    ></ui-progress-track>
                    ${state === TANK_BAR.READS ? html`<span class="sweep"></span>` : nothing}
                    ${minimum === null ? nothing : html`<span class="mark" style=${at}></span>`}
                </div>
                <span id="descale-tank-level">${level}</span>
                ${minimum === null ? nothing : html`<span id="descale-tank-minimum" style=${at}>${t('minimum {level}', { level: minimum })}</span>`}
            </div>`}
        </div>`;
    }

    #last(last) {
        const t = this.#i18n.t;
        const result = [last.heading, last.text].filter(Boolean).map((key) => t(key)).join(' · ');
        return html`<p id="descale-last">${t('Last descale: {result}', { result })}</p>`;
    }

    render() {
        if (!this.store) return nothing;
        const t = this.#i18n.t;
        const screen = this.store.screen();
        const ask = this._ask?.ask ?? null;
        return html`
            <section id="descale" class="lines" data-screen=${screen.name}>
                <div class="lines" aria-live="polite">
                    ${screen.stage === null
                        ? nothing
                        : html`<p id="descale-stage">${t('Step {n} of 7', { n: screen.stage })}</p>`}
                    ${screen.heading
                        ? html`<h3 id="descale-heading">${t(screen.heading.key, screen.heading.params)}</h3>`
                        : nothing}
                </div>
                ${screen.flow ? this.#flow(screen.flow) : nothing}
                <div class="lines" aria-live="polite">
                    ${screen.lost
                        ? html`<p id="descale-lost" role="alert">${t('The connection to the machine is lost.')}</p>`
                        : nothing}
                    ${screen.alerts.map(({ key, params }) => html`<p class="line alert" role="alert">${t(key, params)}</p>`)}
                    ${screen.cause ? this.#line(screen.cause) : nothing}
                    ${screen.before.map((entry) => this.#line(entry))}
                    ${screen.steps.length === 0
                        ? nothing
                        : html`<ol>${screen.steps.map(({ key, params, mark }) => html`<li data-mark=${mark ?? nothing}>${t(key, params)}</li>`)}</ol>`}
                    ${screen.needs
                        ? html`<p>${t('You need:')}</p>
                            <ul>${screen.needs.map(({ key, params }) => html`<li>${t(key, params)}</li>`)}</ul>`
                        : nothing}
                </div>
                ${screen.tank ? this.#tank(screen.tank) : nothing}
                ${screen.after.length === 0
                    ? nothing
                    : html`<div class="lines" aria-live="polite">${screen.after.map((entry) => this.#line(entry))}</div>`}
            </section>
            ${screen.progress === null ? nothing : html`<ui-progress-track
                id="descale-progress"
                .value=${screen.progress}
                .max=${PROGRESS_FULL}
                label=${t('Descale progress')}
                value-text=${`${Math.round((screen.progress / PROGRESS_FULL) * 100)}%`}
            ></ui-progress-track>`}
            ${screen.buttons.length === 0 ? nothing : html`<div class="buttons">${screen.buttons.map((button) => html`
                <ui-button
                    tall
                    id=${`descale-${button.id}`}
                    variant=${VARIANT[button.kind] ?? nothing}
                    ?disabled=${button.waits}
                    @click=${() => this.#onPress(button)}
                ><span class="press">${t(button.label)}</span></ui-button>`)}</div>`}
            ${screen.last ? this.#last(screen.last) : nothing}
            <ui-confirm-dialog
                id="descale-ask"
                .open=${ask !== null}
                question=${ask ? t(ask.question) : ''}
                detail=${ask?.detail ? t(ask.detail) : nothing}
                confirm-label=${ask ? t(ask.confirm) : nothing}
                cancel-label=${ask ? t(ask.cancel) : nothing}
                tone=${ask?.danger === false ? 'affirmative' : 'destructive'}
                @confirm=${this.#onConfirm}
                @cancel=${() => { this._ask = null; }}
                @open-change=${(event) => { if (event?.detail?.open === false) this._ask = null; }}
            ></ui-confirm-dialog>`;
    }
}

customElements.define('settings-descale-page', SettingsDescalePage);
