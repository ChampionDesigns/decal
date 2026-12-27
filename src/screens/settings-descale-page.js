import { css, html, nothing } from 'lit';

import { UiElement } from 'src/components/base.js';
import { typeRoles } from 'src/components/type-roles.js';
import { I18nController } from 'src/lib/i18n.js';
import { BUTTON, PROGRESS_FULL } from 'src/lib/descale.js';

import 'src/components/ui-button.js';
import 'src/components/ui-confirm-dialog.js';
import 'src/components/ui-progress-track.js';

const VARIANT = Object.freeze({ [BUTTON.MAIN]: 'primary', [BUTTON.DANGER]: 'danger' });

export class SettingsDescalePage extends UiElement {
    static properties = {
        store: { attribute: false },
        _version: { state: true },
        _ask: { state: true },
    };

    static styles = [typeRoles, css`
        :host {
            display: grid;
            gap: var(--ui-space-4);
            align-content: start;
            min-inline-size: 0;
        }

        h3,
        p,
        ul {
            margin: 0;
        }

        p,
        ul {
            max-inline-size: var(--ui-measure);
        }

        ul {
            display: grid;
            gap: var(--ui-space-1);
            padding-inline-start: var(--ui-space-5);
        }

        .lines {
            display: grid;
            gap: var(--ui-space-2);
            min-inline-size: 0;
        }

        .buttons {
            display: flex;
            flex-wrap: wrap;
            gap: var(--ui-space-3);
        }
    `];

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

    #open() {
        this.#shut();
        if (!this.isConnected || !this.store) return;
        this.#opened = this.store;
        this.#unwatch = this.store.subscribe(() => { this._version += 1; });
        this.#close = this.store.open();
    }

    #shut() {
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

    #last(last) {
        const t = this.#i18n.t;
        const result = [last.heading, last.text].filter(Boolean).map((key) => t(key)).join(' · ');
        return html`<p id="descale-last" class="ui-caption">${t('Last descale: {result}', { result })}</p>`;
    }

    render() {
        if (!this.store) return nothing;
        const t = this.#i18n.t;
        const screen = this.store.screen();
        const ask = this._ask?.ask ?? null;
        return html`
            <section id="descale" class="lines" data-screen=${screen.name} aria-live="polite">
                ${screen.heading
                    ? html`<h3 id="descale-heading" class="ui-heading">${t(screen.heading.key, screen.heading.params)}</h3>`
                    : nothing}
                ${screen.lost
                    ? html`<p id="descale-lost" class="ui-body" role="alert">${t('The connection to the machine is lost.')}</p>`
                    : nothing}
                ${screen.lines.map(({ key, params }) => html`<p class="ui-body line">${t(key, params)}</p>`)}
                ${screen.needs
                    ? html`<p class="ui-body">${t('You need:')}</p>
                        <ul class="ui-body">${screen.needs.map((need) => html`<li>${t(need)}</li>`)}</ul>`
                    : nothing}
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
                    id=${`descale-${button.id}`}
                    variant=${VARIANT[button.kind] ?? nothing}
                    @click=${() => this.#onPress(button)}
                >${t(button.label)}</ui-button>`)}</div>`}
            ${screen.last ? this.#last(screen.last) : nothing}
            <ui-confirm-dialog
                id="descale-ask"
                .open=${ask !== null}
                question=${ask ? t(ask.question) : ''}
                detail=${ask?.detail ? t(ask.detail) : nothing}
                confirm-label=${this._ask ? t(this._ask.label) : nothing}
                tone="destructive"
                @confirm=${this.#onConfirm}
                @cancel=${() => { this._ask = null; }}
                @open-change=${(event) => { if (event?.detail?.open === false) this._ask = null; }}
            ></ui-confirm-dialog>`;
    }
}

customElements.define('settings-descale-page', SettingsDescalePage);
