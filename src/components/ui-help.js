/**
 * A "?" button that shows a short help text beside it. A second press, Escape or a press outside hides the text.
 */

import { css, html, nothing } from 'lit';

import { UiElement } from 'src/components/base.js';

export class UiHelp extends UiElement {
    static properties = {
        /** The accessible name of the button, for example "Help: Spring". */
        label: { type: String },
        open: { type: Boolean, reflect: true },
    };

    static styles = [css`
        :host {
            container-type: normal;
            display: inline-grid;
            flex: none;

            --_ui-help-edge: var(--ui-space-3);
            --_ui-help-gap: var(--ui-space-2);
            --_ui-help-max-inline: 360px;
        }

        .trigger {
            display: inline-grid;
            place-items: center;

            min-inline-size: var(--ui-hit-min);
            min-block-size: var(--ui-hit-min);
            padding: 0;

            border: var(--ui-border-w) solid var(--ui-line);
            border-radius: var(--ui-radius-pill);
            background-color: transparent;
            color: var(--ui-text-2);

            font-family: inherit;
            font-size: var(--ui-text-note);
            font-weight: var(--ui-weight-semibold);
            line-height: 1;

            cursor: pointer;
        }

        .trigger[aria-expanded="true"] {
            border-color: var(--ui-line-strong);
            color: var(--ui-text);
        }

        @media (hover: hover) {
            .trigger:hover {
                border-color: var(--ui-line-strong);
                background-color: var(--ui-key);
                color: var(--ui-text);
            }
        }

        .bubble {
            position: fixed;
            inset: auto;
            inset-block-start: var(--_ui-help-top, 0px);
            inset-inline-start: var(--_ui-help-left, 0px);
            margin: 0;

            box-sizing: border-box;
            inline-size: max-content;
            max-inline-size: min(var(--_ui-help-max-inline), calc(var(--ui-app-w, 100%) - 2 * var(--_ui-help-edge)));
            max-block-size: calc(var(--ui-app-h, 100%) - 2 * var(--_ui-help-edge));
            overflow-y: auto;

            padding: var(--ui-space-3);
            border: var(--ui-border-w) solid var(--ui-line);
            border-radius: var(--ui-radius-xl);
            background-color: var(--ui-surface);
            color: var(--ui-text);
            box-shadow: var(--ui-elev-2);

            font-family: var(--ui-font-family);
            font-size: var(--ui-text-note);
            font-weight: var(--ui-weight-regular);
            line-height: 1.4;
            text-align: start;
            white-space: normal;
        }
    `];

    constructor() {
        super();
        this.label = '';
        this.open = false;
    }

    get trigger() { return this.renderRoot?.querySelector?.('#trigger') ?? null; }

    get bubble() { return this.renderRoot?.querySelector?.('#bubble') ?? null; }

    focus(options) {
        const trigger = this.trigger;
        if (trigger) trigger.focus(options);
        else super.focus(options);
    }

    show() {
        if (this.open) return;
        this.open = true;
    }

    hide() {
        if (!this.open) return;
        this.open = false;
    }

    disconnectedCallback() {
        this.#unlisten();
        super.disconnectedCallback?.();
    }

    render() {
        return html`<button
                id="trigger"
                class="trigger"
                type="button"
                aria-label=${this.label}
                aria-expanded=${this.open ? 'true' : 'false'}
                aria-controls="bubble"
                aria-describedby=${this.open ? 'bubble' : nothing}
                @click=${this.#onTrigger}
                @keydown=${this.#onKeydown}
            >?</button><div
                id="bubble"
                class="bubble"
                popover="manual"
                role="note"
                @keydown=${this.#onKeydown}
            ><slot></slot></div>`;
    }

    updated(changed) {
        super.updated?.(changed);
        if (!changed.has('open')) return;
        const bubble = this.bubble;
        if (!bubble || typeof bubble.showPopover !== 'function') return;
        const shown = bubble.matches(':popover-open');
        if (this.open && !shown) {
            bubble.showPopover();
            this.#place();
            this.#listen();
        } else if (!this.open && shown) {
            bubble.hidePopover();
            this.#unlisten();
        }
    }

    #place() {
        const bubble = this.bubble;
        const trigger = this.trigger;
        if (!bubble || !trigger) return;
        const style = getComputedStyle(this);

        bubble.style.setProperty('--_ui-help-top', '0px');
        bubble.style.setProperty('--_ui-help-left', '0px');
        const origin = bubble.getBoundingClientRect();
        const toPainted = bubble.offsetWidth > 0 ? origin.width / bubble.offsetWidth : 1;
        const toLayout = toPainted > 0 ? 1 / toPainted : 1;

        bubble.style.setProperty('--_ui-help-top', '100%');
        bubble.style.setProperty('--_ui-help-left', '100%');
        const far = bubble.getBoundingClientRect();
        const view = { left: origin.left, top: origin.top, right: far.left, bottom: far.top };

        const edge = (parseFloat(style.getPropertyValue('--_ui-help-edge')) || 0) * toPainted;
        const gap = (parseFloat(style.getPropertyValue('--_ui-help-gap')) || 0) * toPainted;
        const anchor = trigger.getBoundingClientRect();
        const { width, height } = origin;

        const left = Math.min(
            Math.max(view.left + edge, anchor.left + anchor.width / 2 - width / 2),
            Math.max(view.left + edge, view.right - edge - width),
        );
        const below = anchor.bottom + gap;
        const above = anchor.top - gap - height;
        const fitsBelow = below + height <= view.bottom - edge;
        const top = fitsBelow || above < view.top + edge
            ? Math.max(view.top + edge, Math.min(below, view.bottom - edge - height))
            : above;

        bubble.style.setProperty('--_ui-help-left', `${(left - origin.left) * toLayout}px`);
        bubble.style.setProperty('--_ui-help-top', `${(top - origin.top) * toLayout}px`);
    }

    #listening = false;

    #listen() {
        if (this.#listening) return;
        document.addEventListener('pointerdown', this.#onOutside, true);
        window.addEventListener('resize', this.#onResize);
        this.#listening = true;
    }

    #unlisten() {
        if (!this.#listening) return;
        document.removeEventListener('pointerdown', this.#onOutside, true);
        window.removeEventListener('resize', this.#onResize);
        this.#listening = false;
    }

    #onResize = () => { if (this.open) this.#place(); };

    #onOutside = (event) => {
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
        if (path.includes(this)) return;
        this.hide();
    };

    #onTrigger() {
        if (this.open) this.hide();
        else this.show();
    }

    #onKeydown(event) {
        if (event.key !== 'Escape' || !this.open) return;
        event.preventDefault();
        event.stopPropagation();
        this.hide();
        this.trigger?.focus();
    }
}

customElements.define('ui-help', UiHelp);
