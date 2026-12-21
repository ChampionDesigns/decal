/**
 * <live-foot>, the Live screen's foot band.
 */

import { css, html } from 'lit';

import { UiElement } from 'src/components/base.js';

export class LiveFoot extends UiElement {
    static styles = [css`
        :host {
            display: grid;
            grid-template-rows: minmax(0, 1fr);

            min-block-size: max(var(--ui-live-foot-min-h), var(--ui-live-foot-share));

            padding: var(--ui-space-3) var(--ui-space-4) var(--ui-space-5);
            background-color: var(--ui-fascia);
            min-inline-size: 0;
            overflow: clip;
            overflow-clip-margin: var(--ui-hit-min);
        }

        .band {
            display: grid;
            grid-template-rows: auto;

            align-content: safe end;
            gap: var(--ui-space-2);
            min-block-size: 0;
        }

        .band[data-natural] {
            block-size: max-content;
        }

        .band.scrolls {
            overflow: auto;
        }

        ::slotted(*) {
            margin: 0;
        }
    `];

    static properties = {
        scrolls: { state: true },
    };

    #watch = null;

    constructor() {
        super();
        this.scrolls = false;
    }

    connectedCallback() {
        super.connectedCallback();
        if (this.hasUpdated) this.#observe();
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this.#watch?.disconnect();
        this.#watch = null;
    }

    firstUpdated() {
        this.#observe();
    }

    #observe() {
        this.#watch ??= new ResizeObserver(() => this.#measure());
        this.#watch.disconnect();
        const band = this.renderRoot.querySelector('.band');
        this.#watch.observe(band);
        for (const item of this.renderRoot.querySelector('slot').assignedElements()) this.#watch.observe(item);
    }

    #measure() {
        const band = this.renderRoot.querySelector('.band');
        if (!band) return;
        const room = band.getBoundingClientRect().height;
        band.toggleAttribute('data-natural', true);
        const need = band.getBoundingClientRect().height;
        band.toggleAttribute('data-natural', false);
        this.scrolls = need > room + 0.5;
    }

    render() {
        return html`<div class="band ${this.scrolls ? 'scrolls' : ''}" part="band"><slot @slotchange=${() => this.#observe()}></slot></div>`;
    }
}

customElements.define('live-foot', LiveFoot);
