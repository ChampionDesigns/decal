import { css, html, nothing } from 'lit';

import { UiElement } from 'src/components/base.js';
import { I18nController } from 'src/lib/i18n.js';
import { BUTTON, SCREEN } from 'src/lib/group-cleaning.js';

import 'src/components/ui-button.js';

const VARIANT = Object.freeze({ [BUTTON.MAIN]: 'primary', [BUTTON.DANGER]: 'danger', [BUTTON.LINK]: 'ghost' });

export class SettingsGroupCleaningPage extends UiElement {
    static properties = {
        store: { attribute: false },
        _version: { state: true },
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

        #cleaning,
        #cleaning-refused {
            color: var(--ui-text);
            font-size: calc(var(--ui-text-lg) * 1.5);
            line-height: 1.4;
        }

        #cleaning-heading {
            font-size: calc(var(--ui-text-2xl) * 1.5);
            font-weight: var(--ui-weight-medium);
            line-height: 1.3;
        }

        #cleaning-time {
            font-weight: var(--ui-weight-medium);
            font-variant-numeric: tabular-nums;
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

        .buttons {
            display: flex;
            flex-wrap: wrap;
            gap: var(--ui-space-3);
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
    }

    render() {
        if (!this.store) return nothing;
        const t = this.#i18n.t;
        const screen = this.store.screen();
        const { starting, refused } = this.store.get();
        return html`
            <section id="cleaning" class="lines" data-screen=${screen.name}>
                <div class="lines" aria-live="polite">
                    ${screen.heading ? html`<h3 id="cleaning-heading">${t(screen.heading)}</h3>` : nothing}
                </div>
                ${screen.time ? html`<p id="cleaning-time">${t('{time} left', { time: screen.time })}</p>` : nothing}
                <div class="lines" aria-live="polite">
                    ${screen.name === SCREEN.LOST
                        ? html`<p id="cleaning-lost" role="alert">${t('The connection to the machine is lost.')}</p>`
                        : nothing}
                    ${screen.alerts.map((key) => html`<p class="alert" role="alert">${t(key)}</p>`)}
                    ${screen.lines.map((key) => html`<p class="line">${t(key)}</p>`)}
                    ${screen.steps.length === 0
                        ? nothing
                        : html`<ol>${screen.steps.map((key) => html`<li>${t(key)}</li>`)}</ol>`}
                    ${screen.needs.length === 0
                        ? nothing
                        : html`<p>${t('You need:')}</p>
                            <ul>${screen.needs.map((key) => html`<li>${t(key)}</li>`)}</ul>`}
                    ${screen.after.map((key) => html`<p class="line">${t(key)}</p>`)}
                </div>
            </section>
            ${refused ? html`<p id="cleaning-refused" role="alert">${t(refused)}</p>` : nothing}
            ${screen.buttons.length === 0 ? nothing : html`<div class="buttons">${screen.buttons.map((button) => html`
                <ui-button
                    tall
                    id=${`cleaning-${button.id}`}
                    variant=${VARIANT[button.kind] ?? nothing}
                    ?disabled=${starting && button.id !== 'stop'}
                    @click=${() => { void this.store.press(button.command); }}
                ><span class="press">${t(button.label)}</span></ui-button>`)}</div>`}`;
    }
}

customElements.define('settings-group-cleaning-page', SettingsGroupCleaningPage);
