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
    #seen = new WeakSet();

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
        this.#seen = new WeakSet();
        this.#watchContent();
    }

    #watchContent() {
        const add = (el) => {
            if (this.#seen.has(el)) return;
            this.#seen.add(el);
            this.#watch.observe(el);
        };
        const walk = (el) => {
            add(el);
            if (el.shadowRoot) for (const child of el.shadowRoot.querySelectorAll('*')) walk(child);
            for (const child of el.children) walk(child);
        };
        const band = this.renderRoot.querySelector('.band');
        if (band) add(band);
        for (const item of this.renderRoot.querySelector('slot')?.assignedElements() ?? []) walk(item);
    }

    #measure() {
        if (!this.#watch) return;
        this.#watchContent();
        const band = this.renderRoot.querySelector('.band');
        if (!band) return;
        const zoom = band.currentCSSZoom || 1;
        const kept = band.scrollTop;
        const room = band.getBoundingClientRect().height;
        band.toggleAttribute('data-natural', true);
        const need = band.getBoundingClientRect().height;
        band.toggleAttribute('data-natural', false);
        if (band.scrollTop !== kept) band.scrollTop = kept;
        this.scrolls = (need - room) / zoom > 0.5;
    }

    render() {
        return html`<div class="band ${this.scrolls ? 'scrolls' : ''}" part="band"><slot @slotchange=${() => this.#observe()}></slot></div>`;
    }
}

customElements.define('live-foot', LiveFoot);
