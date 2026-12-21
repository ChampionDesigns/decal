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
    #changes = null;
    #seen = new WeakSet();
    #room = 0;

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
        this.#changes?.disconnect();
        this.#watch = null;
        this.#changes = null;
    }

    firstUpdated() {
        this.#observe();
    }

    #observe() {
        this.#watch ??= new ResizeObserver(() => this.#measure());
        this.#changes ??= new MutationObserver((records) => this.#changed(records));
        this.#watch.disconnect();
        this.#changes.disconnect();
        this.#seen = new WeakSet();
        const band = this.renderRoot.querySelector('.band');
        if (band) this.#watch.observe(band);
        for (const item of this.renderRoot.querySelector('slot')?.assignedElements() ?? []) {
            this.#changes.observe(item, { childList: true, subtree: true });
            this.#walk(item);
        }
    }

    #walk(el) {
        if (this.#seen.has(el)) return;
        this.#seen.add(el);
        this.#watch.observe(el);
        if (el.shadowRoot) {
            this.#changes.observe(el.shadowRoot, { childList: true, subtree: true });
            for (const child of el.shadowRoot.children) this.#walk(child);
        }
        for (const child of el.children) this.#walk(child);
    }

    #changed(records) {
        if (!this.#watch) return;
        if (records.some((record) => record.removedNodes.length)) {
            this.#observe();
            return;
        }
        for (const record of records) {
            for (const node of record.addedNodes) if (node.nodeType === 1) this.#walk(node);
        }
        this.#measure();
    }

    #measure() {
        const band = this.renderRoot.querySelector('.band');
        if (!this.#watch || !band) return;
        const room = band.getBoundingClientRect().height;
        const resized = Math.abs(room - this.#room) > 0.01;
        this.#room = room;
        if (this.scrolls && band.scrollTop > 0 && !resized) return;
        const zoom = band.currentCSSZoom || 1;
        const kept = band.scrollTop;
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
